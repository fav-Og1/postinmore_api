import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { getUtcCalendarRange, isValidIanaTimeZone, isValidCalendarDate } from "../../Utils/date-time.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";

function dateInZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(date: string, amount: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export async function getDashboardOverview(userId: string, organizationId: string, requestedDate?: string, requestedTimeZone?: string, pagination: { upcomingCursor?: string; upcomingLimit: number; activityCursor?: string; activityLimit: number } = { upcomingLimit: 8, activityLimit: 8 }) {
  // This endpoint contains only the current member's own work. Membership is
  // sufficient; requiring VIEW_CONTENT would incorrectly block personal progress.
  await requireOrganizationMember(userId, organizationId);
  const dashboardOrganization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, timezone: true } });
  const timezone = requestedTimeZone ?? dashboardOrganization?.timezone ?? "UTC";
  if (!isValidIanaTimeZone(timezone)) throw new AppError(400, "INVALID_TIME_ZONE", "Choose a valid IANA timezone");
  const today = requestedDate ?? dateInZone(new Date(), timezone);
  if (!isValidCalendarDate(today)) throw new AppError(400, "INVALID_DASHBOARD_DATE", "Date must be a valid YYYY-MM-DD calendar date");
  const todayRange = getUtcCalendarRange("day", today, timezone);
  const graphStartDate = shiftDate(today, -13);
  const graphRange = getUtcCalendarRange("day", graphStartDate, timezone);
  const periodStartDate = shiftDate(today, -29);
  const periodRange = getUtcCalendarRange("day", periodStartDate, timezone);
  const now = new Date();

  const upcomingWhere: Prisma.PublishingJobWhereInput = { organizationId, requestedById: userId, status: { in: ["PENDING", "SCHEDULED"] }, scheduledAt: { gte: todayRange.start, lt: todayRange.endExclusive } };
  const activityWhere = { organizationId, actorUserId: userId };
  const [viewer, publishedJobs, failedJobs, scheduledCount, pendingApprovals, todayJobs, upcomingTotal, activity, activityTotal, momentumJobs] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, displayName: true } }),
    prisma.publishingJob.count({ where: { organizationId, requestedById: userId, status: "PUBLISHED", publishedAt: { gte: periodRange.start, lt: todayRange.endExclusive } } }),
    prisma.publishingJob.count({ where: { organizationId, requestedById: userId, status: "FAILED", completedAt: { gte: periodRange.start, lt: todayRange.endExclusive } } }),
    prisma.publishingJob.count({ where: { organizationId, requestedById: userId, status: "SCHEDULED", scheduledAt: { gte: now } } }),
    prisma.contentApproval.count({ where: { organizationId, submittedById: userId, status: "PENDING" } }),
    prisma.publishingJob.findMany({
      where: upcomingWhere,
      ...(pagination.upcomingCursor ? { skip: 1, cursor: { id: pagination.upcomingCursor } } : {}),
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: pagination.upcomingLimit + 1,
      include: { content: { select: { id: true, title: true, body: true } }, platformAccount: { select: { id: true, platform: true, displayName: true } } },
    }),
    prisma.publishingJob.count({ where: upcomingWhere }),
    prisma.auditLog.findMany({ where: activityWhere, ...(pagination.activityCursor ? { skip: 1, cursor: { id: pagination.activityCursor } } : {}), orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pagination.activityLimit + 1, include: { actor: { select: { id: true, displayName: true } } } }),
    prisma.auditLog.count({ where: activityWhere }),
    prisma.publishingJob.findMany({ where: { organizationId, requestedById: userId, status: "PUBLISHED", publishedAt: { gte: graphRange.start, lt: todayRange.endExclusive } }, select: { publishedAt: true } }),
  ]);

  const successfulOrFailed = publishedJobs + failedJobs;
  const successRate = successfulOrFailed ? Math.round((publishedJobs / successfulOrFailed) * 1000) / 10 : null;
  const momentum = Array.from({ length: 14 }, (_, index) => {
    const day = shiftDate(graphStartDate, index);
    const range = getUtcCalendarRange("day", day, timezone);
    return { date: day, count: momentumJobs.filter((job) => job.publishedAt && job.publishedAt >= range.start && job.publishedAt < range.endExclusive).length };
  });
  const hasMoreUpcoming = todayJobs.length > pagination.upcomingLimit;
  const upcomingItems = todayJobs.slice(0, pagination.upcomingLimit);
  const hasMoreActivity = activity.length > pagination.activityLimit;
  const activityItems = activity.slice(0, pagination.activityLimit);
  return {
    generatedAt: now.toISOString(),
    organization: { name: dashboardOrganization?.name ?? "", timeZone: timezone, date: today },
    greeting: { displayName: viewer?.displayName ?? "" },
    period: { from: periodStartDate, through: today, days: 30 },
    summary: {
      published: publishedJobs,
      scheduled: scheduledCount,
      pendingApproval: pendingApprovals,
      successRate,
      successRateSampleSize: successfulOrFailed,
    },
    publishingMomentum: momentum,
    upcomingToday: upcomingItems.map((job) => ({
      jobId: job.id, contentId: job.content.id, title: job.content.title,
      excerpt: job.content.body.slice(0, 180), status: job.status,
      scheduledAt: job.scheduledAt, platformAccount: job.platformAccount,
    })),
    recentActivity: activityItems.map((event) => ({
      id: event.id, action: event.action, resourceType: event.resourceType,
      resourceId: event.resourceId, actor: event.actor, createdAt: event.createdAt,
    })),
    pagination: {
      upcomingToday: { limit: pagination.upcomingLimit, total: upcomingTotal, nextCursor: hasMoreUpcoming ? upcomingItems.at(-1)?.id ?? null : null },
      recentActivity: { limit: pagination.activityLimit, total: activityTotal, nextCursor: hasMoreActivity ? activityItems.at(-1)?.id ?? null : null },
    },
    viewer: { userId, scope: "PERSONAL" },
  };
}
