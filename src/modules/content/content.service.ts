import { randomUUID } from "node:crypto";
import { Prisma, type ContentStatus } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { hasPermission } from "../organizations/access-policy.js";
import { evaluateEntitlements } from "../billing/billing.service.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { createUserNotifications, publishRealtimeEvent } from "../notifications/notification.service.js";
import { storageProvider } from "../media/storage.js";

function formatBody(body: string) {
  // Store a small normalized document shape for previews and later adapter formatting.
  // Provider adapters must interpret tokens; the raw Markdown is never an API payload.
  return {
    type: "document",
    children: body.split(/\r?\n\s*\r?\n/).filter(Boolean).map((text) => ({ type: "paragraph", text })),
  };
}

async function requireContentAccess(
  userId: string,
  organizationId: string,
  permission: "CREATE_CONTENT" | "VIEW_CONTENT" | "EDIT_CONTENT" | "DELETE_CONTENT" | "SUBMIT_FOR_APPROVAL" | "APPROVE_CONTENT" | "PUBLISH_NOW" | "SCHEDULE_PUBLISHING" | "MANAGE_DESTINATIONS",
) {
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: {
      organization: { select: { ownerUserId: true } },
      permissions: { select: { permission: true, category: true } },
      categoryRoles: { select: { role: true, category: true } },
    },
  });
  if (!membership || membership.status !== "ACTIVE") {
    throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
  }
  if (!hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: membership.permissions,
    categoryRoles: membership.categoryRoles,
  }, permission, "SOCIAL")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to manage social content");
  }
  return membership;
}

export async function editContent(
  userId: string,
  organizationId: string,
  contentId: string,
  input: {
    title?: string | null | undefined;
    body?: string | undefined;
    platformAccountIds?: string[] | undefined;
    mediaAssetIds?: string[] | undefined;
    variants?: Record<string, string> | undefined;
  },
) {
  const membership = await requireContentAccess(userId, organizationId, "EDIT_CONTENT");
  const current = await prisma.content.findFirst({
    where: { id: contentId, organizationId },
    include: { destinations: true, media: true, publishingJobs: { where: { status: "PROCESSING" }, select: { id: true } } },
  });
  if (!current) throw new AppError(404, "CONTENT_NOT_FOUND", "The content item was not found");
  if (current.publishingJobs.length || current.status === "PUBLISHING") throw new AppError(409, "CONTENT_PUBLISHING", "Content cannot be edited while a destination is processing");

  const accountIds = [...(input.platformAccountIds ?? current.destinations.map(({ platformAccountId }) => platformAccountId))];
  if (!accountIds.length || new Set(accountIds).size !== accountIds.length) throw new AppError(400, "INVALID_DESTINATIONS", "Select unique publishing destinations");
  const accounts = await prisma.platformAccount.findMany({ where: { organizationId, id: { in: accountIds }, status: "ACTIVE" }, select: { id: true, platform: true } });
  if (accounts.length !== accountIds.length) throw new AppError(400, "INVALID_DESTINATION", "One or more destinations are unavailable in this organization");
  const entitlements = await evaluateEntitlements(userId, organizationId);
  if (!entitlements.social) throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Social publishing is not included in this subscription");
  const assigned = await prisma.destinationAssignment.findMany({ where: { organizationId, membershipId: membership.id, platformAccountId: { in: accountIds } }, select: { platformAccountId: true } });
  const memberSlots = await prisma.memberPlatformConnection.findMany({ where: { organizationId, userId, platform: { in: accounts.map((account) => account.platform) } }, select: { platform: true, platformAccountId: true } });
  if (accounts.some((account) => memberSlots.some((slot) => slot.platform === account.platform && slot.platformAccountId !== account.id))) {
    throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "Your connected account for this platform is locked and cannot be replaced");
  }
  const allowedAccountIds = new Set([...assigned.map((item) => item.platformAccountId), ...memberSlots.map((item) => item.platformAccountId)]);
  if (!hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: membership.permissions,
    categoryRoles: membership.categoryRoles,
  }, "ASSIGN_DESTINATIONS", "SOCIAL") && accountIds.some((accountId) => !allowedAccountIds.has(accountId))) {
    throw new AppError(403, "DESTINATION_NOT_ASSIGNED", "You may only use destinations assigned to your membership");
  }

  const mediaIds = input.mediaAssetIds ?? current.media.sort((a, b) => a.position - b.position).map(({ mediaAssetId }) => mediaAssetId);
  if (new Set(mediaIds).size !== mediaIds.length) throw new AppError(400, "DUPLICATE_MEDIA", "A media asset can only be attached once");
  if (mediaIds.length) {
    const ready = await prisma.mediaAsset.count({ where: { organizationId, id: { in: mediaIds }, status: "READY", ...(membership.organization.ownerUserId === userId || membership.role === "ADMIN" ? {} : { OR: [{ uploadedById: userId }, { content: { some: { contentId, organizationId } } }] }) } });
    if (ready !== mediaIds.length) throw new AppError(400, "MEDIA_NOT_READY", "Every attached media asset must be ready and belong to this organization");
  }
  const oldVariants = new Map(current.destinations.map(({ platformAccountId, variantBody }) => [platformAccountId, variantBody]));
  const variants = input.variants ?? {};
  if (Object.keys(variants).some((accountId) => !accountIds.includes(accountId))) throw new AppError(400, "INVALID_CONTENT_VARIANT", "A platform variant references an unselected destination");
  const destinationSnapshot = accounts.map(({ id }) => ({ platformAccountId: id, variantBody: variants[id] ?? oldVariants.get(id) ?? null }));
  const nextVersion = current.currentVersion + 1;
  const body = input.body ?? current.body;
  const title = input.title === undefined ? current.title : input.title;
  const structuredBody = formatBody(body);

  await prisma.$transaction(async (tx) => {
    if (mediaIds.length) {
      const claimed = await tx.mediaAsset.updateMany({ where: { organizationId, id: { in: mediaIds }, status: "READY", ...(membership.organization.ownerUserId === userId || membership.role === "ADMIN" ? {} : { OR: [{ uploadedById: userId }, { content: { some: { contentId, organizationId } } }] }) }, data: { usedAt: new Date(), unusedExpiresAt: null } });
      if (claimed.count !== mediaIds.length) throw new AppError(409, "MEDIA_NOT_AVAILABLE", "One or more selected media assets are unavailable to this member");
    }
    const changed = await tx.content.updateMany({
      where: { id: contentId, organizationId, currentVersion: current.currentVersion, status: { not: "PUBLISHING" } },
      data: { ...(title === null ? { title: null } : title !== undefined ? { title } : {}), body, structuredBody, currentVersion: nextVersion, status: "DRAFT", approvedVersion: null, scheduledAt: null },
    });
    if (changed.count !== 1) throw new AppError(409, "CONTENT_CHANGED_CONCURRENTLY", "The content changed while you were editing it; reload and retry");
    await tx.contentVersion.create({
      data: {
        organizationId, contentId, version: nextVersion, title, body, structuredBody, createdById: userId,
        snapshot: { destinations: destinationSnapshot, mediaAssetIds: mediaIds },
      },
    });
    await tx.contentDestination.deleteMany({ where: { organizationId, contentId } });
    if (destinationSnapshot.length) await tx.contentDestination.createMany({ data: destinationSnapshot.map((destination) => ({ organizationId, contentId, ...destination })) });
    await tx.contentMedia.deleteMany({ where: { organizationId, contentId } });
    if (mediaIds.length) await tx.contentMedia.createMany({ data: mediaIds.map((mediaAssetId, position) => ({ organizationId, contentId, mediaAssetId, position })) });
    await tx.contentApproval.updateMany({ where: { organizationId, contentId, status: { in: ["PENDING", "APPROVED"] } }, data: { status: "INVALIDATED" } });
    await tx.publishingJob.updateMany({ where: { organizationId, contentId, status: { in: ["PENDING", "SCHEDULED"] } }, data: { status: "CANCELLED", completedAt: new Date(), errorCode: "CONTENT_VERSION_CHANGED" } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "CONTENT_VERSION_CREATED", resourceType: "Content", resourceId: contentId, metadata: { version: nextVersion } } });
  }, { isolationLevel: "Serializable" });
  await publishRealtimeEvent(organizationId, "content.status.changed", { contentId, status: "DRAFT", version: nextVersion });
  return getContent(userId, organizationId, contentId);
}

export async function createContentDraft(
  userId: string,
  organizationId: string,
  input: { title?: string | undefined; body: string; platformAccountIds: string[]; mediaAssetIds?: string[] | undefined; commitKey?: string; commitAction?: "DRAFT" | "PUBLISH_NOW" | "SCHEDULE"; scheduledAt?: Date },
) {
  const membership = await requireContentAccess(userId, organizationId, "CREATE_CONTENT");
  if (input.commitKey) {
    const existing = await prisma.content.findFirst({ where: { organizationId, createdById: userId, commitKey: input.commitKey }, select: { id: true, commitAction: true } });
    if (existing) {
      if (existing.commitAction !== input.commitAction) throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different content action");
      return prisma.content.findFirstOrThrow({ where: { id: existing.id, organizationId }, include: {
        destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
        media: { orderBy: { position: "asc" }, include: { mediaAsset: { select: { id: true, originalFilename: true, mimeType: true, status: true, width: true, height: true, durationSeconds: true } } } },
      } });
    }
  }
  const entitlements = await evaluateEntitlements(userId, organizationId);
  if (!entitlements.social) throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Social publishing is not included in this subscription");
  if (input.platformAccountIds.length < 1) throw new AppError(400, "DESTINATION_REQUIRED", "Select at least one publishing destination");

  const uniqueAccountIds = [...new Set(input.platformAccountIds)];
  if (uniqueAccountIds.length !== input.platformAccountIds.length) {
    throw new AppError(400, "DUPLICATE_DESTINATION", "A destination can only be selected once");
  }
  const accounts = await prisma.platformAccount.findMany({
    where: { organizationId, id: { in: uniqueAccountIds }, status: "ACTIVE" },
    select: { id: true, platform: true },
  });
  if (accounts.length !== uniqueAccountIds.length) {
    throw new AppError(400, "INVALID_DESTINATION", "One or more publishing destinations are unavailable in this organization");
  }
  const communityPlatforms = new Set(["TELEGRAM", "DISCORD", "WHATSAPP", "LINE", "KAKAOTALK", "ZALO"]);
  if (!entitlements.communityMessaging && accounts.some((account) => communityPlatforms.has(account.platform))) {
    throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Community and messaging destinations require a paid subscription");
  }
  const publishingPlatforms = new Set(["REDDIT", "WORDPRESS", "GHOST", "DEV_COMMUNITY", "MEDIUM", "SUBSTACK", "NAVER_CAFE"]);
  if (!entitlements.publishingPlatforms && accounts.some((account) => publishingPlatforms.has(account.platform))) {
    throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Publishing platform destinations require a paid subscription");
  }
  const assignedIds = await prisma.destinationAssignment.findMany({
    where: { organizationId, membershipId: membership.id, platformAccountId: { in: uniqueAccountIds } },
    select: { platformAccountId: true },
  });
  const memberSlots = await prisma.memberPlatformConnection.findMany({ where: { organizationId, userId, platform: { in: accounts.map((account) => account.platform) } }, select: { platform: true, platformAccountId: true } });
  if (accounts.some((account) => memberSlots.some((slot) => slot.platform === account.platform && slot.platformAccountId !== account.id))) {
    throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "Your connected account for this platform is locked and cannot be replaced");
  }
  const allowedAccountIds = new Set([...assignedIds.map((item) => item.platformAccountId), ...memberSlots.map((item) => item.platformAccountId)]);
  const canAssignAny = hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: membership.permissions,
    categoryRoles: membership.categoryRoles,
  }, "ASSIGN_DESTINATIONS", "SOCIAL");
  if (!canAssignAny && uniqueAccountIds.some((accountId) => !allowedAccountIds.has(accountId))) {
    throw new AppError(403, "DESTINATION_NOT_ASSIGNED", "You may only use destinations assigned to your membership");
  }

  const mediaIds = [...new Set(input.mediaAssetIds ?? [])];
  if (mediaIds.length !== (input.mediaAssetIds ?? []).length) throw new AppError(400, "DUPLICATE_MEDIA", "A media asset can only be attached once");
  const readyMedia = mediaIds.length ? await prisma.mediaAsset.findMany({ where: { organizationId, id: { in: mediaIds }, status: "READY", ...(membership.organization.ownerUserId === userId || membership.role === "ADMIN" ? {} : { uploadedById: userId }) }, select: { id: true } }) : [];
  if (readyMedia.length !== mediaIds.length) throw new AppError(400, "MEDIA_NOT_READY", "Every attached media asset must be ready and belong to this organization");

  const structuredBody = formatBody(input.body);
  const contentId = randomUUID();
  const create = () => prisma.$transaction(async (tx) => {
    if (mediaIds.length) {
      const claimed = await tx.mediaAsset.updateMany({ where: { organizationId, id: { in: mediaIds }, status: "READY", ...(membership.organization.ownerUserId === userId || membership.role === "ADMIN" ? {} : { uploadedById: userId }) }, data: { usedAt: new Date(), unusedExpiresAt: null } });
      if (claimed.count !== mediaIds.length) throw new AppError(409, "MEDIA_NOT_AVAILABLE", "One or more selected media assets are unavailable to this member");
    }
    const content = await tx.content.create({
      data: {
        id: contentId,
        organization: { connect: { id: organizationId } },
        createdBy: { connect: { id: userId } },
        ...(input.title ? { title: input.title } : {}),
        body: input.body,
        structuredBody,
        ...(input.commitKey ? { commitKey: input.commitKey, commitAction: input.commitAction ?? "DRAFT" } : {}),
        ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
        versions: { create: {
          version: 1,
          ...(input.title ? { title: input.title } : {}),
          body: input.body,
          structuredBody,
          snapshot: { destinations: accounts.map(({ id }) => ({ platformAccountId: id, variantBody: null })), mediaAssetIds: mediaIds },
          organization: { connect: { id: organizationId } },
          createdBy: { connect: { id: userId } },
        } },
        destinations: { create: accounts.map(({ id }) => ({
          organization: { connect: { id: organizationId } },
          platformAccount: { connect: { id } },
        })) },
        media: { create: mediaIds.map((mediaAssetId, position) => ({
          organization: { connect: { id: organizationId } },
          mediaAsset: { connect: { id: mediaAssetId } },
          position,
        })) },
      },
      include: {
        destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
        media: { orderBy: { position: "asc" }, include: { mediaAsset: { select: { id: true, originalFilename: true, mimeType: true, status: true, width: true, height: true, durationSeconds: true } } } },
      },
    });
    await tx.auditLog.create({
      data: { organizationId, actorUserId: userId, action: "CONTENT_DRAFT_CREATED", resourceType: "Content", resourceId: content.id },
    });
    return content;
  });
  try {
    const content = await create();
    await publishRealtimeEvent(organizationId, "content.status.changed", { contentId: content.id, status: content.status, version: content.currentVersion });
    return content;
  } catch (error) {
    if (input.commitKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.content.findFirst({ where: { organizationId, createdById: userId, commitKey: input.commitKey }, select: { id: true, commitAction: true } });
      if (existing) {
        if (existing.commitAction !== input.commitAction) throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different content action");
        return prisma.content.findFirstOrThrow({ where: { id: existing.id, organizationId }, include: {
          destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
          media: { orderBy: { position: "asc" }, include: { mediaAsset: { select: { id: true, originalFilename: true, mimeType: true, status: true, width: true, height: true, durationSeconds: true } } } },
        } });
      }
    }
    throw error;
  }
}

export async function commitContentAction(
  userId: string,
  organizationId: string,
  input: { action: "DRAFT" | "PUBLISH_NOW" | "SCHEDULE"; idempotencyKey: string; title?: string; body: string; platformAccountIds: string[]; mediaAssetIds?: string[]; scheduledAt?: Date },
) {
  const publishPermission = input.action === "SCHEDULE" ? "SCHEDULE_PUBLISHING" : "PUBLISH_NOW";
  if (input.action === "DRAFT") {
    const content = await createContentDraft(userId, organizationId, { ...input, commitKey: input.idempotencyKey, commitAction: input.action });
    return { action: input.action, contentId: content.id, contentStatus: content.status, stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "SAVED_AS_DRAFT" }, { name: "PUBLISHING", status: "NOT_STARTED" }], jobs: [] };
  }
  await requireContentAccess(userId, organizationId, publishPermission);
  const requestedAt = input.action === "SCHEDULE" ? input.scheduledAt : new Date();
  if (!requestedAt || !Number.isFinite(requestedAt.getTime())) throw new AppError(400, "SCHEDULE_TIME_REQUIRED", "Choose a valid date and time to schedule this post");
  const existingCommit = await prisma.content.findFirst({ where: { organizationId, createdById: userId, commitKey: input.idempotencyKey }, select: { commitAction: true } });
  if (existingCommit && existingCommit.commitAction !== input.action) throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different content action");
  if (!existingCommit && input.action === "SCHEDULE" && requestedAt <= new Date()) throw new AppError(400, "SCHEDULE_TIME_MUST_BE_FUTURE", "Scheduled publishing time must be in the future");
  const content = await createContentDraft(userId, organizationId, { ...input, commitKey: input.idempotencyKey, commitAction: input.action, scheduledAt: requestedAt });
  const scheduledAt = content.scheduledAt ?? requestedAt;
  if (content.status === "PUBLISHED" || content.status === "PARTIALLY_PUBLISHED" || content.status === "FAILED" || content.status === "CANCELLED") {
    const jobs = await prisma.publishingJob.findMany({ where: { organizationId, contentId: content.id }, orderBy: { createdAt: "asc" } });
    return { action: input.action, contentId: content.id, contentStatus: content.status, stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "COMMITTED" }, { name: "PUBLISHING", status: content.status }], jobs };
  }
  let contentStatus: string = content.status;
  if (contentStatus === "DRAFT") {
    const approval = await submitContentForApproval(userId, organizationId, content.id);
    contentStatus = approval.status;
    if (approval.status === "AWAITING_REVIEW") {
      return { action: input.action, contentId: content.id, contentStatus: "AWAITING_REVIEW", approvalStatus: approval.status, stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "COMMITTED" }, { name: "APPROVAL", status: "AWAITING_REVIEW" }, { name: "PUBLISHING", status: "WAITING_FOR_APPROVAL" }], jobs: [] };
    }
  }
  if (contentStatus === "AWAITING_REVIEW") {
    return { action: input.action, contentId: content.id, contentStatus, approvalStatus: contentStatus, stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "COMMITTED" }, { name: "APPROVAL", status: "AWAITING_REVIEW" }, { name: "PUBLISHING", status: "WAITING_FOR_APPROVAL" }], jobs: [] };
  }
  if (contentStatus === "APPROVED") {
    const { scheduleContent } = await import("../publishing/publishing.service.js");
    const scheduled = await scheduleContent(userId, organizationId, content.id, scheduledAt, input.idempotencyKey);
    return { action: input.action, contentId: content.id, contentStatus: input.action === "SCHEDULE" ? "SCHEDULED" : "PUBLISHING", stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "COMMITTED" }, { name: "APPROVAL", status: "APPROVED" }, { name: "PUBLISHING", status: input.action === "SCHEDULE" ? "SCHEDULED" : "QUEUED" }], jobs: scheduled.jobs };
  }
  const jobs = await prisma.publishingJob.findMany({ where: { organizationId, contentId: content.id }, orderBy: { createdAt: "asc" } });
  return { action: input.action, contentId: content.id, contentStatus, stages: [{ name: "MEDIA", status: input.mediaAssetIds?.length ? "READY" : "SKIPPED" }, { name: "CONTENT", status: "COMMITTED" }, { name: "PUBLISHING", status: contentStatus }], jobs };
}

export type ContentListView = "library" | "calendar" | "approvals" | "scheduled" | "publishing-history";

type LibraryContentListItem = {
  id: string; title: string | null; status: ContentStatus; createdAt: Date; updatedAt: Date; scheduledAt: Date | null; publishedAt: Date | null;
  createdBy: { id: string; displayName: string };
  destinations: Array<{ platformAccountId: string; platformAccount: { id: string; platform: string; displayName: string } }>;
  media: Array<{ id: string; mediaAssetId: string; position: number; mediaAsset: { mimeType: string; variants: Array<{ storageBucket: string; storageKey: string }> } }>;
  publishingJobs: Array<{ id: string; platformAccountId: string; status: string; externalPostUrl: string | null; linkStatus: string; updatedAt: Date }>;
};

function exposeDestinationPostUrls<T extends {
  destinations: Array<{ platformAccountId: string }>;
  publishingJobs: Array<{ platformAccountId: string; status: string; externalPostUrl: string | null; publishedAt: Date | null; createdAt: Date; linkStatus: string }>;
}>(content: T) {
  return {
    ...content,
    destinations: content.destinations.map((destination) => {
      const jobs = content.publishingJobs.filter((job) => job.platformAccountId === destination.platformAccountId);
      const latestPublished = jobs.filter((job) => job.status === "PUBLISHED").sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))[0];
      const latest = jobs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      return {
        ...destination,
        latestPostUrl: latest?.externalPostUrl ?? null,
        latestPublishedPostUrl: latestPublished?.externalPostUrl ?? null,
        publicationLinkStatus: latest?.linkStatus ?? null,
      };
    }),
  };
}

async function exposeMediaThumbnailUrls<T extends {
  media: Array<{ mediaAsset: { variants: Array<{ storageBucket: string; storageKey: string }> } }>;
}>(content: T) {
  return {
    ...content,
    media: await Promise.all(content.media.map(async (item) => {
      const { variants, ...safeMediaAsset } = item.mediaAsset;
      const thumbnail = variants[0];
      return {
        ...item,
        mediaAsset: {
          ...safeMediaAsset,
          thumbnailUrl: thumbnail
            ? await storageProvider.createAccessUrl(thumbnail.storageBucket, thumbnail.storageKey, 900)
            : null,
        },
      };
    })),
  };
}

async function exposeContentUrls<T extends {
  destinations: Array<{ platformAccountId: string }>;
  publishingJobs: Array<{ platformAccountId: string; status: string; externalPostUrl: string | null; publishedAt: Date | null; createdAt: Date; linkStatus: string }>;
  media: Array<{ mediaAsset: { variants: Array<{ storageBucket: string; storageKey: string }> } }>;
}>(content: T) {
  return exposeDestinationPostUrls(await exposeMediaThumbnailUrls(content));
}

export async function listContent(
  userId: string,
  organizationId: string,
  options: { cursor?: string; limit: number; view: ContentListView; status?: ContentStatus; from?: Date; toExclusive?: Date },
) {
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } }, include: { permissions: true, categoryRoles: true } });
  const canViewOrganization = member.role === "OWNER" || member.role === "ADMIN" || Boolean(grants?.permissions.some((item) => item.permission === "VIEW_CONTENT" && (item.category === "GLOBAL" || item.category === "SOCIAL"))) || Boolean(grants?.categoryRoles.some((item) => item.role === "ADMIN" && (item.category === "GLOBAL" || item.category === "SOCIAL")));
  let canReviewApprovals = false;
  if (options.view === "approvals") {
    canReviewApprovals = Boolean(grants && hasPermission({ membershipRole: member.role, isOrganizationOwner: member.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, "APPROVE_CONTENT", "SOCIAL"));
  } else {
    await requireContentAccess(userId, organizationId, "VIEW_CONTENT");
  }
  // The library and its summary are personal views. Other views can widen to
  // organization scope for owners/admins and members with explicit visibility.
  const personalScope: Prisma.ContentWhereInput = options.view === "library" || !canViewOrganization
    ? { createdById: userId }
    : {};
  const where: Prisma.ContentWhereInput = { organizationId, ...personalScope };
  if (options.status) where.status = options.status;
  if (options.view === "approvals") where.approvals = { some: { status: "PENDING", ...(canReviewApprovals ? {} : { submittedById: userId }) } };
  if (options.view === "scheduled") where.publishingJobs = { some: { status: { in: ["PENDING", "SCHEDULED", "PROCESSING", "AWAITING_CONFIRMATION"] } } };
  if (options.view === "publishing-history") where.publishingJobs = { some: { status: { in: ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"] } } };
  if (options.view === "calendar" && options.from && options.toExclusive) {
    where.OR = [
      { scheduledAt: { gte: options.from, lt: options.toExclusive } },
      { publishingJobs: { some: { scheduledAt: { gte: options.from, lt: options.toExclusive } } } },
    ];
  }
  if (options.view === "scheduled" && options.from && options.toExclusive) {
    where.publishingJobs = { some: { status: { in: ["PENDING", "SCHEDULED", "PROCESSING", "AWAITING_CONFIRMATION"] }, scheduledAt: { gte: options.from, lt: options.toExclusive } } };
  }
  if (options.view === "approvals" && options.from && options.toExclusive) {
    where.approvals = { some: { status: "PENDING", ...(canReviewApprovals ? {} : { submittedById: userId }), submittedAt: { gte: options.from, lt: options.toExclusive } } };
  }
  if (options.view === "publishing-history" && options.from && options.toExclusive) {
    where.publishingJobs = { some: { status: { in: ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"] }, OR: [
      { publishedAt: { gte: options.from, lt: options.toExclusive } },
      { completedAt: { gte: options.from, lt: options.toExclusive } },
    ] } };
  }
  const [rows, total, grouped, attentionContent] = await Promise.all([
    options.view === "library"
      ? prisma.content.findMany({
        where,
        ...(options.cursor ? { skip: 1, cursor: { id: options.cursor } } : {}),
        take: options.limit + 1,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        select: {
          id: true, title: true, status: true, createdAt: true, updatedAt: true, scheduledAt: true, publishedAt: true,
          createdBy: { select: { id: true, displayName: true } },
          destinations: { select: { platformAccountId: true, platformAccount: { select: { id: true, platform: true, displayName: true } } } },
          media: { orderBy: { position: "asc" }, select: { id: true, mediaAssetId: true, position: true, mediaAsset: { select: { id: true, mimeType: true, variants: { where: { variantType: "THUMBNAIL" }, take: 1, select: { storageBucket: true, storageKey: true } } } } } },
          publishingJobs: { orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }], select: { id: true, platformAccountId: true, status: true, externalPostId: true, externalPostUrl: true, errorCode: true, errorMessage: true, linkStatus: true, updatedAt: true } },
        },
      })
      : prisma.content.findMany({
        where,
        ...(options.cursor ? { skip: 1, cursor: { id: options.cursor } } : {}),
        take: options.limit + 1,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        include: {
          destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
          media: { orderBy: { position: "asc" }, include: { mediaAsset: { select: { id: true, originalFilename: true, mimeType: true, status: true, processingStatus: true, processingError: true, width: true, height: true, durationSeconds: true, variants: { where: { variantType: "THUMBNAIL" }, take: 1, select: { storageBucket: true, storageKey: true } } } } } },
          publishingJobs: { orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }], include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
          approvals: { orderBy: { submittedAt: "desc" }, take: 1, select: { id: true, status: true, submittedAt: true, decidedAt: true, decisionComment: true } },
        },
      }),
    prisma.content.count({ where }),
    options.view === "approvals" ? Promise.resolve([] as Array<{ status: ContentStatus; _count: { _all: number } }>) : prisma.content.groupBy({ by: ["status"], where: { organizationId, ...personalScope }, _count: { _all: true } }),
    options.view === "approvals" ? Promise.resolve(0) : prisma.content.count({
      where: {
        organizationId,
        ...personalScope,
        OR: [
          { status: { in: ["FAILED", "PARTIALLY_PUBLISHED"] } },
          { publishingJobs: { some: { status: "REQUIRES_MANUAL_ACTION" } } },
        ],
      },
    }),
  ]);
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);
  const counts = Object.fromEntries(grouped.map((row) => [row.status, row._count._all]));
  const responseItems = options.view === "library"
    ? await Promise.all((items as unknown as LibraryContentListItem[]).map(async (item) => {
      const media = await Promise.all(item.media.map(async (attachment) => {
        const thumbnail = attachment.mediaAsset.variants[0];
        return {
          id: attachment.id,
          mediaAssetId: attachment.mediaAssetId,
          position: attachment.position,
          mimeType: attachment.mediaAsset.mimeType,
          thumbnailUrl: thumbnail ? await storageProvider.createAccessUrl(thumbnail.storageBucket, thumbnail.storageKey, 900) : null,
        };
      }));
      const destinations = item.destinations.map((destination) => {
        const jobs = item.publishingJobs.filter((job) => job.platformAccountId === destination.platformAccountId);
        const latestPublished = jobs.filter((job) => job.status === "PUBLISHED").sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
        const latest = jobs.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
        return {
          platformAccountId: destination.platformAccountId,
          platform: destination.platformAccount.platform,
          displayName: destination.platformAccount.displayName,
          postUrl: latest?.externalPostUrl ?? null,
          latestPublishedPostUrl: latestPublished?.externalPostUrl ?? null,
          publicationLinkStatus: latest?.linkStatus ?? null,
        };
      });
      return {
        id: item.id,
        title: item.title,
        status: item.status,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        scheduledAt: item.scheduledAt,
        publishedAt: item.publishedAt,
        createdBy: item.createdBy,
        thumbnailUrl: media.find((attachment) => attachment.thumbnailUrl)?.thumbnailUrl ?? null,
        media,
        destinations,
        publishingJobs: item.publishingJobs.map(({ id, platformAccountId, status }) => ({ id, platformAccountId, status })),
      };
    }))
    : await Promise.all(items.map((item) => exposeContentUrls(item as never)));
  return {
    view: options.view,
    items: responseItems,
    nextCursor: hasMore ? items.at(-1)?.id ?? null : null,
    total,
    page: { limit: options.limit, total, nextCursor: hasMore ? items.at(-1)?.id ?? null : null },
    summary: {
      totalContent: options.view === "approvals" ? total : Object.values(counts).reduce((sum, count) => sum + count, 0),
      drafts: counts.DRAFT ?? 0,
      pendingApproval: options.view === "approvals" ? total : counts.AWAITING_REVIEW ?? 0,
      scheduled: counts.SCHEDULED ?? 0,
      published: counts.PUBLISHED ?? 0,
      failed: counts.FAILED ?? 0,
      needsAttention: attentionContent,
    },
  };
}

export async function getContent(userId: string, organizationId: string, contentId: string) {
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: member.id }, include: { permissions: true, categoryRoles: true } });
  const canViewAll = member.role === "OWNER" || member.role === "ADMIN" || Boolean(grants?.permissions.some((item) => item.permission === "VIEW_CONTENT" && (item.category === "GLOBAL" || item.category === "SOCIAL"))) || Boolean(grants?.categoryRoles.some((item) => item.role === "ADMIN" && (item.category === "GLOBAL" || item.category === "SOCIAL")));
  const content = await prisma.content.findFirst({
    where: { id: contentId, organizationId, ...(!canViewAll ? { OR: [{ createdById: userId }, { approvals: { some: { submittedById: userId } } }] } : {}) },
    include: {
      destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
      media: { orderBy: { position: "asc" }, include: { mediaAsset: { select: { id: true, originalFilename: true, mimeType: true, status: true, processingStatus: true, processingError: true, width: true, height: true, durationSeconds: true, variants: { where: { variantType: "THUMBNAIL" }, take: 1, select: { storageBucket: true, storageKey: true } } } } } },
      versions: { orderBy: { version: "desc" } },
      publishingJobs: { orderBy: { createdAt: "desc" }, include: { contentVersion: { select: { id: true, version: true } } } },
      approvals: { include: { decisions: { orderBy: { createdAt: "desc" } } }, orderBy: { submittedAt: "desc" } },
    },
  });
  if (!content) throw new AppError(404, "CONTENT_NOT_FOUND", "The content item was not found");
  const exposed = await exposeContentUrls(content);
  return {
    ...exposed,
    versionState: {
      currentVersion: content.currentVersion,
      approvedVersion: content.approvedVersion,
      isCurrentVersionApproved: content.approvedVersion === content.currentVersion,
    },
    publishingJobs: exposed.publishingJobs.map((job) => ({
      ...job,
      version: job.contentVersion.version,
      isCurrentVersion: job.contentVersion.version === content.currentVersion,
      isApprovedVersion: job.contentVersion.version === content.approvedVersion,
    })),
  };
}

type ApprovalRule = { submitterMembershipIds: string[]; categories: string[]; platformAccountIds: string[]; required: boolean; reviewerMembershipIds: string[] };
const COMMUNITY_PLATFORMS = new Set(["TELEGRAM", "DISCORD", "WHATSAPP", "LINE", "KAKAOTALK", "ZALO"]);
const PUBLISHING_PLATFORMS = new Set(["REDDIT", "WORDPRESS", "GHOST", "DEV_COMMUNITY", "MEDIUM", "SUBSTACK", "NAVER_CAFE"]);
function contentCategories(platforms: string[]): string[] {
  return [...new Set(platforms.map((platform) => COMMUNITY_PLATFORMS.has(platform) ? "COMMUNITY_MESSAGING" : PUBLISHING_PLATFORMS.has(platform) ? "PUBLISHING_PLATFORMS" : "SOCIAL"))];
}

export async function getApprovalPolicy(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const policy = await prisma.approvalPolicy.findUnique({ where: { organizationId }, include: { reviewers: { select: { membershipId: true } } } });
  return policy ? {
    enabled: policy.enabled,
    defaultRequired: policy.defaultRequired,
    reviewerMembershipIds: policy.reviewers.map(({ membershipId }) => membershipId),
    rules: policy.rules as ApprovalRule[],
  } : { enabled: false, defaultRequired: true, reviewerMembershipIds: [], rules: [] as ApprovalRule[] };
}

export async function setApprovalPolicy(userId: string, organizationId: string, input: { enabled: boolean; defaultRequired: boolean; reviewerMembershipIds: string[]; rules: ApprovalRule[] }) {
  const membership = await requireOrganizationMember(userId, organizationId);
  if (!(["OWNER", "ADMIN"].includes(membership.role)) || (membership.role === "OWNER" && membership.organization.ownerUserId !== userId)) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "Only organization owners and administrators can update approval settings");
  }
  const reviewers = [...new Set(input.reviewerMembershipIds)];
  const rules = input.rules.map((rule) => ({ ...rule,
    submitterMembershipIds: [...new Set(rule.submitterMembershipIds)], categories: [...new Set(rule.categories)],
    platformAccountIds: [...new Set(rule.platformAccountIds)], reviewerMembershipIds: [...new Set(rule.reviewerMembershipIds)],
  }));
  if (input.enabled && input.defaultRequired && !reviewers.length) throw new AppError(400, "APPROVAL_REVIEWERS_REQUIRED", "Choose default reviewers when approval is required by default");
  if (input.enabled && !input.defaultRequired && !rules.some((rule) => rule.required)) throw new AppError(400, "APPROVAL_RULES_REQUIRED", "Add at least one rule that requires approval");
  if (input.enabled && rules.some((rule) => rule.required && !rule.reviewerMembershipIds.length)) throw new AppError(400, "APPROVAL_REVIEWERS_REQUIRED", "Every approval-required rule must have at least one reviewer");
  const allMembershipIds = [...new Set([...reviewers, ...rules.flatMap((rule) => [...rule.submitterMembershipIds, ...rule.reviewerMembershipIds])])];
  const validMembershipCount = allMembershipIds.length ? await prisma.membership.count({ where: { organizationId, id: { in: allMembershipIds }, status: "ACTIVE" } }) : 0;
  if (validMembershipCount !== allMembershipIds.length) throw new AppError(400, "INVALID_APPROVAL_MEMBER", "Every submitter and reviewer must be an active member of this organization");
  const accountIds = [...new Set(rules.flatMap((rule) => rule.platformAccountIds))];
  const validAccountCount = accountIds.length ? await prisma.platformAccount.count({ where: { organizationId, id: { in: accountIds }, status: "ACTIVE" } }) : 0;
  if (validAccountCount !== accountIds.length) throw new AppError(400, "INVALID_APPROVAL_DESTINATION", "Every approval destination must be active in this organization");
  return prisma.$transaction(async (tx) => {
    const policy = await tx.approvalPolicy.upsert({
      where: { organizationId },
      update: { enabled: input.enabled, defaultRequired: input.defaultRequired, rules: rules as never },
      create: { organizationId, enabled: input.enabled, defaultRequired: input.defaultRequired, rules: rules as never },
    });
    await tx.approvalReviewer.deleteMany({ where: { organizationId, policyId: policy.id } });
    if (reviewers.length) await tx.approvalReviewer.createMany({ data: reviewers.map((membershipId) => ({ organizationId, policyId: policy.id, membershipId })) });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "APPROVAL_POLICY_UPDATED", resourceType: "ApprovalPolicy", resourceId: policy.id, metadata: { enabled: input.enabled, reviewerCount: reviewers.length } } });
    return { enabled: policy.enabled, defaultRequired: policy.defaultRequired, reviewerMembershipIds: reviewers, rules };
  });
}

export async function submitContentForApproval(userId: string, organizationId: string, contentId: string) {
  await requireContentAccess(userId, organizationId, "SUBMIT_FOR_APPROVAL");
  const content = await prisma.content.findFirst({ where: { id: contentId, organizationId } });
  if (!content) throw new AppError(404, "CONTENT_NOT_FOUND", "The content item was not found");
  if (content.status === "PUBLISHING") throw new AppError(409, "CONTENT_PUBLISHING", "Content is currently being published");
  const currentVersion = await prisma.contentVersion.findFirst({ where: { organizationId, contentId, version: content.currentVersion }, select: { id: true } });
  if (!currentVersion) throw new AppError(409, "CONTENT_VERSION_MISSING", "The current content version is missing");
  const policy = await prisma.approvalPolicy.findUnique({ where: { organizationId }, include: { reviewers: true } });
  const submitter = await prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } }, select: { id: true } });
  const destinationIds = (await prisma.contentDestination.findMany({ where: { organizationId, contentId }, select: { platformAccountId: true, platformAccount: { select: { platform: true } } } }));
  const categories = contentCategories(destinationIds.map(({ platformAccount }) => platformAccount.platform));
  const rules = (policy?.rules ?? []) as ApprovalRule[];
  const matchingRules = rules.filter((rule) =>
    (!rule.submitterMembershipIds.length || rule.submitterMembershipIds.includes(submitter?.id ?? "")) &&
    (!rule.categories.length || rule.categories.includes("GLOBAL") || rule.categories.some((category) => categories.includes(category))) &&
    (!rule.platformAccountIds.length || rule.platformAccountIds.some((id) => destinationIds.some((destination) => destination.platformAccountId === id))),
  );
  const requiredRules = matchingRules.filter((rule) => rule.required);
  const reviewRequired = Boolean(policy?.enabled && (matchingRules.length ? requiredRules.length > 0 : policy.defaultRequired));
  const allowedReviewerIds = new Set(requiredRules.flatMap((rule) => rule.reviewerMembershipIds));
  if (!matchingRules.length && policy?.defaultRequired) for (const reviewer of policy.reviewers) allowedReviewerIds.add(reviewer.membershipId);
  if (policy?.enabled && reviewRequired && !allowedReviewerIds.size) throw new AppError(409, "APPROVAL_POLICY_INCOMPLETE", "No reviewers are assigned to the matching approval policy");

  if (!reviewRequired) {
    await prisma.$transaction(async (tx) => {
      await tx.content.update({ where: { id: contentId }, data: { status: "APPROVED", approvedVersion: content.currentVersion } });
      await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "CONTENT_APPROVED_NO_REVIEW_REQUIRED", resourceType: "Content", resourceId: contentId, metadata: { version: content.currentVersion } } });
    });
    await publishRealtimeEvent(organizationId, "content.status.changed", { contentId, status: "APPROVED", version: content.currentVersion });
    return { status: "APPROVED", approvedVersion: content.currentVersion };
  }

  const approval = await prisma.$transaction(async (tx) => {
    const request = await tx.contentApproval.upsert({
      where: { contentVersionId: currentVersion.id },
      update: { status: "PENDING", submittedById: userId, decidedById: null, decisionComment: null, submittedAt: new Date(), decidedAt: null },
      create: { organizationId, contentId, contentVersionId: currentVersion.id, submittedById: userId },
    });
    await tx.content.update({ where: { id: contentId }, data: { status: "AWAITING_REVIEW", approvedVersion: null } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "CONTENT_SUBMITTED_FOR_APPROVAL", resourceType: "Content", resourceId: contentId, metadata: { version: content.currentVersion, approvalId: request.id } } });
    return request;
  });
  const reviewerUsers = await prisma.membership.findMany({ where: { organizationId, id: { in: [...allowedReviewerIds] }, status: "ACTIVE" }, select: { userId: true } });
  await createUserNotifications({
    organizationId,
    userIds: reviewerUsers.map(({ userId: recipientId }) => recipientId),
    type: "CONTENT_NEEDS_APPROVAL",
    title: "Content needs approval",
    body: content.title ?? "A content post is waiting for review.",
    resourceType: "Content",
    resourceId: contentId,
    data: { contentId, approvalId: approval.id, version: content.currentVersion },
  });
  await publishRealtimeEvent(organizationId, "content.status.changed", { contentId, status: "AWAITING_REVIEW", approvalId: approval.id, version: content.currentVersion });
  await publishRealtimeEvent(organizationId, "approval.status.changed", { contentId, approvalId: approval.id, status: "PENDING", version: content.currentVersion });
  return { status: "AWAITING_REVIEW", approvalId: approval.id, version: content.currentVersion };
}

export async function decideContentApproval(
  userId: string,
  organizationId: string,
  contentId: string,
  decision: "APPROVED" | "REJECTED",
  comment?: string,
) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: membership.id }, include: { permissions: true, categoryRoles: true } });
  const approval = await prisma.contentApproval.findFirst({
    where: { organizationId, contentId, status: "PENDING" },
    include: { content: { select: { id: true, currentVersion: true, scheduledAt: true } } },
  });
  if (!approval) throw new AppError(404, "PENDING_APPROVAL_NOT_FOUND", "There is no pending approval for this content");
  const policy = await prisma.approvalPolicy.findUnique({ where: { organizationId }, include: { reviewers: true } });
  const matchingContent = await prisma.content.findFirst({ where: { id: contentId, organizationId }, include: { destinations: { select: { platformAccountId: true, platformAccount: { select: { platform: true } } } } } });
  const submitterMembership = await prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId: approval.submittedById } }, select: { id: true } });
  const decisionRules = ((policy?.rules ?? []) as ApprovalRule[]).filter((rule) =>
    (!rule.submitterMembershipIds.length || rule.submitterMembershipIds.includes(submitterMembership?.id ?? "")) &&
    (!rule.categories.length || rule.categories.includes("GLOBAL") || rule.categories.some((category) => contentCategories(matchingContent?.destinations.map((destination) => destination.platformAccount.platform) ?? []).includes(category))) &&
    (!rule.platformAccountIds.length || rule.platformAccountIds.some((id) => matchingContent?.destinations.some((destination) => destination.platformAccountId === id))),
  ).filter((rule) => rule.required);
  const scopedReviewerIds = new Set(decisionRules.flatMap((rule) => rule.reviewerMembershipIds));
  const specificallyAssigned = scopedReviewerIds.size ? scopedReviewerIds.has(membership.id) : (policy?.reviewers.some((reviewer) => reviewer.membershipId === membership.id) ?? false);
  const roleCanReview = ["OWNER", "ADMIN"].includes(membership.role) || Boolean(grants && hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: grants.permissions,
    categoryRoles: grants.categoryRoles,
  }, "APPROVE_CONTENT", "SOCIAL"));
  if (!specificallyAssigned && (policy?.enabled || !roleCanReview)) throw new AppError(403, "APPROVAL_REVIEWER_REQUIRED", "You are not assigned to review this content");
  const exactVersion = await prisma.contentVersion.findFirst({ where: { id: approval.contentVersionId, organizationId, contentId, version: approval.content.currentVersion }, select: { version: true } });
  if (!exactVersion) throw new AppError(409, "APPROVAL_VERSION_STALE", "This approval is for an outdated content version");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const changed = await tx.contentApproval.updateMany({
      where: { id: approval.id, organizationId, status: "PENDING", contentVersionId: approval.contentVersionId },
      data: { status: decision, decidedById: userId, decisionComment: comment ?? null, decidedAt: now },
    });
    if (changed.count !== 1) throw new AppError(409, "APPROVAL_ALREADY_DECIDED", "Another reviewer has already decided this content");
    await tx.approvalDecision.create({ data: { organizationId, contentApprovalId: approval.id, membershipId: membership.id, userId, decision, comment: comment ?? null } });
    await tx.content.update({ where: { id: contentId }, data: decision === "APPROVED"
      ? { status: "APPROVED", approvedVersion: exactVersion.version }
      : { status: "DRAFT", approvedVersion: null, scheduledAt: null } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: decision === "APPROVED" ? "CONTENT_APPROVED" : "CONTENT_REJECTED", resourceType: "Content", resourceId: contentId, metadata: { version: exactVersion.version, comment: comment ?? null } } });
  });
  await createUserNotifications({
    organizationId,
    userIds: [approval.submittedById],
    type: "APPROVAL_DECIDED",
    title: decision === "APPROVED" ? "Content approved" : "Content needs changes",
    body: comment ?? (decision === "APPROVED" ? "Your content was approved." : "Your content was rejected and needs updates."),
    resourceType: "Content",
    resourceId: contentId,
    data: { contentId, decision, version: exactVersion.version },
  });
  await publishRealtimeEvent(organizationId, "approval.status.changed", { contentId, approvalId: approval.id, status: decision, version: exactVersion.version, decidedAt: now.toISOString() });
  await publishRealtimeEvent(organizationId, "content.status.changed", { contentId, status: decision === "APPROVED" ? "APPROVED" : "DRAFT" });
  const publishing = decision === "APPROVED" && approval.content.scheduledAt
    ? await (await import("../publishing/publishing.service.js")).scheduleContent(approval.submittedById, organizationId, contentId, approval.content.scheduledAt, `approval:${approval.id}`)
    : undefined;
  return { status: decision, version: exactVersion.version, ...(publishing ? { publishing } : {}) };
}
