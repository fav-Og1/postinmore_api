import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { AppError } from "../../Utils/errors.js";
import { getUtcCalendarRange } from "../../Utils/date-time.js";
import { hasPermission } from "../organizations/access-policy.js";

async function calculatePublishingAnalytics(userId: string, organizationId: string, input: { from: string; to: string; timeZone: string; groupBy: "day" | "week" | "month"; platformAccountId?: string }, personal: boolean) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const access = await prisma.membership.findUnique({ where: { id: membership.id }, include: { permissions: true, categoryRoles: true } });
  if (!access) throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "An active organization membership is required");
  if (input.from > input.to) throw new AppError(400, "INVALID_DATE_RANGE", "from must be on or before to");
  const from = getUtcCalendarRange("day", input.from, input.timeZone).start;
  const toExclusive = getUtcCalendarRange("day", input.to, input.timeZone).endExclusive;
  if (toExclusive.getTime() - from.getTime() > 368 * 86_400_000) throw new AppError(400, "DATE_RANGE_TOO_LARGE", "Analytics date ranges may not exceed 368 days");
  const base = { organizationId, ...(personal ? { requestedById: userId } : {}), ...(input.platformAccountId ? { platformAccountId: input.platformAccountId } : {}) };
  const inPeriod = { gte: from, lt: toExclusive };
  const jobsWhere: Prisma.PublishingJobWhereInput = { ...base, OR: [
    { publishedAt: inPeriod }, { completedAt: inPeriod }, { scheduledAt: inPeriod }, { createdAt: inPeriod },
  ] };
  const [groupedJobs, accounts, approvals, pendingApprovals, topGroups, published, failed, scheduled, inProgress, dailyRows] = await Promise.all([
    prisma.publishingJob.groupBy({ by: ["platformAccountId", "status"], where: jobsWhere, _count: { _all: true } }),
    prisma.platformAccount.findMany({ where: { organizationId, ...(input.platformAccountId ? { id: input.platformAccountId } : {}) }, select: { id: true, platform: true, displayName: true } }),
    prisma.contentApproval.groupBy({ by: ["status"], where: { organizationId, ...(personal ? { submittedById: userId } : {}), submittedAt: inPeriod }, _count: { _all: true } }),
    prisma.contentApproval.count({ where: { organizationId, ...(personal ? { submittedById: userId } : {}), status: "PENDING" } }),
    prisma.publishingJob.groupBy({ by: ["contentId", "status"], where: { ...base, status: { in: ["PUBLISHED", "FAILED", "REQUIRES_MANUAL_ACTION"] }, OR: [{ publishedAt: inPeriod }, { completedAt: inPeriod }] }, _count: { _all: true } }),
    prisma.publishingJob.count({ where: { ...base, status: "PUBLISHED", publishedAt: inPeriod } }),
    prisma.publishingJob.count({ where: { ...base, status: { in: ["FAILED", "REQUIRES_MANUAL_ACTION"] }, completedAt: inPeriod } }),
    prisma.publishingJob.count({ where: { ...base, status: "SCHEDULED", scheduledAt: inPeriod } }),
    prisma.publishingJob.count({ where: { ...base, status: { in: ["PENDING", "PROCESSING", "AWAITING_CONFIRMATION"] }, createdAt: inPeriod } }),
    prisma.$queryRaw<Array<{ bucket: string; count: bigint }>>(Prisma.sql`
      SELECT to_char(date_trunc(${input.groupBy}, "publishedAt" AT TIME ZONE ${input.timeZone}), 'YYYY-MM-DD') AS bucket, count(*)::bigint AS count
      FROM "PublishingJob"
      WHERE "organizationId" = ${organizationId}::uuid AND "status" = 'PUBLISHED'::"PublishingJobStatus"
        ${personal ? Prisma.sql`AND "requestedById" = ${userId}::uuid` : Prisma.empty}
        AND "publishedAt" >= ${from} AND "publishedAt" < ${toExclusive}
        ${input.platformAccountId ? Prisma.sql`AND "platformAccountId" = ${input.platformAccountId}::uuid` : Prisma.empty}
      GROUP BY 1 ORDER BY 1
    `),
  ]);
  const statusCounts = Object.fromEntries(groupedJobs.reduce((rows, row) => {
    rows.set(row.status, (rows.get(row.status) ?? 0) + row._count._all); return rows;
  }, new Map<string, number>()));
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const platformRows = new Map<string, { platformAccountId: string; platform: string; displayName: string; published: number; failed: number; scheduled: number; pending: number }>();
  for (const row of groupedJobs) {
    const account = accountById.get(row.platformAccountId);
    if (!account) continue;
    const target = platformRows.get(account.id) ?? { platformAccountId: account.id, platform: account.platform, displayName: account.displayName, published: 0, failed: 0, scheduled: 0, pending: 0 };
    if (row.status === "PUBLISHED") target.published += row._count._all;
    else if (row.status === "FAILED" || row.status === "REQUIRES_MANUAL_ACTION") target.failed += row._count._all;
    else if (row.status === "SCHEDULED") target.scheduled += row._count._all;
    else target.pending += row._count._all;
    platformRows.set(account.id, target);
  }
  const topCounts = new Map<string, number>();
  for (const row of topGroups) if (row.status === "PUBLISHED") topCounts.set(row.contentId, (topCounts.get(row.contentId) ?? 0) + row._count._all);
  const topContentIds = [...topCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const contentRows = topContentIds.length ? await prisma.content.findMany({ where: { organizationId, id: { in: topContentIds.map(([id]) => id) } }, select: { id: true, title: true, createdAt: true } }) : [];
  const contentById = new Map(contentRows.map((row) => [row.id, row]));
  const approvalCounts = Object.fromEntries(approvals.map((row) => [row.status, row._count._all]));
  const completed = published + failed;
  return {
    period: { from: input.from, through: input.to, timeZone: input.timeZone, groupBy: input.groupBy },
    summary: { published, failed, scheduled, inProgress, successRate: completed ? Math.round(published / completed * 1000) / 10 : null, completedSampleSize: completed },
    publishingByStatus: statusCounts,
    publishingByPlatform: [...platformRows.values()].sort((a, b) => a.platform.localeCompare(b.platform) || a.displayName.localeCompare(b.displayName)),
    publishingTrend: dailyRows.map((row) => ({ period: row.bucket, published: Number(row.count) })),
    approvals: { submitted: Object.values(approvalCounts).reduce((sum, count) => sum + count, 0), approved: approvalCounts.APPROVED ?? 0, rejected: approvalCounts.REJECTED ?? 0, pendingInPeriod: approvalCounts.PENDING ?? 0, pendingNow: pendingApprovals },
    topContent: topContentIds.map(([id, count]) => ({ ...(contentById.get(id) ?? { id, title: null, createdAt: null }), publishedDestinations: count })),
    dataAvailable: ["publishing outcomes", "publishing schedules", "approval decisions"],
    dataNotAvailable: ["impressions", "reach", "engagement", "clicks", "follower growth"],
  };
}

export async function getPublishingAnalytics(userId: string, organizationId: string, input: { from: string; to: string; timeZone: string; groupBy: "day" | "week" | "month"; platformAccountId?: string }) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const access = await prisma.membership.findUnique({ where: { id: membership.id }, include: { permissions: true, categoryRoles: true } });
  const canViewOrganization = Boolean(access && hasPermission({ membershipRole: membership.role, isOrganizationOwner: membership.organization.ownerUserId === userId, permissions: access.permissions, categoryRoles: access.categoryRoles }, "VIEW_ANALYTICS", "GLOBAL"));
  const personal = await calculatePublishingAnalytics(userId, organizationId, input, true);
  const organization = canViewOrganization ? await calculatePublishingAnalytics(userId, organizationId, input, false) : null;
  return { personal, organization, permissions: { canViewOrganizationAnalytics: canViewOrganization } };
}
