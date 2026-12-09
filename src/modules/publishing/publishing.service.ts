import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { hasPermission } from "../organizations/access-policy.js";
import { evaluateEntitlements, finalizeFreeAllowance, releaseFreeAllowance, reserveFreeAllowance } from "../billing/billing.service.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { decryptPlatformCredential } from "../platforms/credential-crypto.js";
import { encryptPlatformCredential } from "../platforms/credential-crypto.js";
import { env } from "../../config/env.js";
import { socialAdapters } from "../platforms/social.adapters.js";
import { OutstandMetaAdapter } from "../platforms/outstand.adapter.js";
import { ProviderOperationError, type PlatformAdapter, type ProviderPublishInput, type ProviderPublishResult } from "../platforms/provider.contract.js";
import { storageProvider } from "../media/storage.js";
import { enqueuePublishing } from "./publishing.queue.js";
import { createUserNotifications } from "../notifications/notification.service.js";

const adapters = new Map<string, PlatformAdapter>();
for (const adapter of socialAdapters) adapters.set(adapter.platform, adapter);
const outstandAdapters = new Map<string, PlatformAdapter>([["FACEBOOK", new OutstandMetaAdapter("FACEBOOK")], ["INSTAGRAM", new OutstandMetaAdapter("INSTAGRAM")]]);
function dayKey(date = new Date()) { return date.toISOString().slice(0, 10); }
function allowed(userId: string, organizationId: string, permission: "PUBLISH_NOW" | "SCHEDULE_PUBLISHING" | "VIEW_CONTENT" | "DELETE_CONTENT") {
  return requireOrganizationMember(userId, organizationId).then(async (member) => {
    const grants = await prisma.membership.findUnique({ where: { id: member.id }, include: { permissions: true, categoryRoles: true } });
    if (!grants || !hasPermission({ membershipRole: member.role, isOrganizationOwner: member.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, permission, "SOCIAL")) throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to publish this content");
    return member;
  });
}

export async function scheduleContent(userId: string, organizationId: string, contentId: string, scheduledAt: Date, idempotencyKey?: string) {
  await allowed(userId, organizationId, scheduledAt.getTime() <= Date.now() ? "PUBLISH_NOW" : "SCHEDULE_PUBLISHING");
  if (!Number.isFinite(scheduledAt.getTime())) throw new AppError(400, "INVALID_SCHEDULE_TIME", "Choose a valid publishing time");
  const entitlements = await evaluateEntitlements(userId, organizationId);
  if (!entitlements.social) throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Social publishing is not included in this subscription");
  const content = await prisma.content.findFirst({ where: { id: contentId, organizationId }, include: { destinations: { include: { platformAccount: true } }, media: { include: { mediaAsset: true }, orderBy: { position: "asc" } } } });
  if (!content) throw new AppError(404, "CONTENT_NOT_FOUND", "The content item was not found");
  if (content.status === "PUBLISHING" || content.status === "PUBLISHED") throw new AppError(409, "CONTENT_ALREADY_PUBLISHED", "This content is already publishing or published");
  if (content.approvedVersion !== content.currentVersion) throw new AppError(409, "CONTENT_APPROVAL_REQUIRED", "The current content version must be approved before publishing");
  const version = await prisma.contentVersion.findFirst({ where: { organizationId, contentId, version: content.currentVersion } });
  if (!version) throw new AppError(409, "CONTENT_VERSION_MISSING", "The current content version is missing");
  const destinationSnapshot = (version.snapshot as { destinations?: Array<{ platformAccountId: string; variantBody?: string | null }> }).destinations ?? [];
  const jobs = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const destination of content.destinations) {
      const operationKey = `publish:${contentId}:${content.currentVersion}:${destination.platformAccountId}`;
      const exists = await tx.publishingJob.findFirst({ where: { organizationId, contentId, contentVersionId: version.id, platformAccountId: destination.platformAccountId, status: { in: ["PENDING", "SCHEDULED", "PROCESSING", "AWAITING_CONFIRMATION", "PUBLISHED"] } } });
      if (exists) { created.push(exists); continue; }
      const job = await tx.publishingJob.create({ data: { organizationId, contentId, contentVersionId: version.id, platformAccountId: destination.platformAccountId, requestedById: userId, status: scheduledAt.getTime() <= Date.now() ? "PENDING" : "SCHEDULED", scheduledAt, idempotencyKey: `${idempotencyKey ?? randomUUID()}:${destination.platformAccountId}`, platformResponse: { variantBody: destinationSnapshot.find((v) => v.platformAccountId === destination.platformAccountId)?.variantBody ?? null, mediaAssetIds: content.media.map((m) => m.mediaAssetId) } } });
      created.push(job);
    }
    await tx.content.update({ where: { id: contentId }, data: { status: scheduledAt.getTime() <= Date.now() ? "PUBLISHING" : "SCHEDULED", scheduledAt } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: scheduledAt.getTime() <= Date.now() ? "CONTENT_PUBLISHING_STARTED" : "CONTENT_SCHEDULED", resourceType: "Content", resourceId: contentId, metadata: { version: content.currentVersion, destinationCount: created.length, scheduledAt: scheduledAt.toISOString() } } });
    return created;
  }, { isolationLevel: "Serializable" });
  for (const job of jobs) if (job.status === "PENDING" || job.status === "SCHEDULED") await enqueuePublishing(job.id, job.scheduledAt ?? scheduledAt);
  if (scheduledAt.getTime() > Date.now()) await createUserNotifications({ organizationId, userIds: [userId], type: "CONTENT_SCHEDULED", title: "Post scheduled", body: `Your post is scheduled for ${scheduledAt.toISOString()}.`, resourceType: "Content", resourceId: contentId, data: { contentId, scheduledAt: scheduledAt.toISOString(), jobIds: jobs.map(({ id }) => id) } });
  return { contentId, scheduledAt, jobs };
}

export async function cancelPublishingJob(userId: string, organizationId: string, jobId: string) {
  await allowed(userId, organizationId, "DELETE_CONTENT");
  const changed = await prisma.publishingJob.updateMany({ where: { id: jobId, organizationId, status: { in: ["PENDING", "SCHEDULED"] } }, data: { status: "CANCELLED", completedAt: new Date() } });
  if (!changed.count) throw new AppError(409, "PUBLISHING_JOB_NOT_CANCELLABLE", "The publishing job has started or is already complete");
  return { id: jobId, status: "CANCELLED" };
}

function safeResponse(value: ProviderPublishResult["platformResponse"]): Prisma.InputJsonValue | undefined {
  if (!value) return undefined;
  return JSON.parse(JSON.stringify(value).slice(0, 8000));
}

async function execute(jobId: string) {
  const job = await prisma.publishingJob.findUnique({ where: { id: jobId }, include: { content: { include: { media: { include: { mediaAsset: true }, orderBy: { position: "asc" } } } }, contentVersion: true, platformAccount: true } });
  if (!job || !["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"].includes(job.status)) return;
  if (job.platformAccount.status !== "ACTIVE") {
    await prisma.publishingJob.updateMany({ where: { id: job.id, status: { in: ["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"] } }, data: { status: "CANCELLED", completedAt: new Date(), errorCode: "PLATFORM_ACCOUNT_DISCONNECTED", errorMessage: "The connected account is unavailable" } });
    await aggregateContent(job.contentId, job.organizationId);
    return;
  }
  if (job.scheduledAt && job.scheduledAt > new Date()) { await enqueuePublishing(job.id, job.scheduledAt); return; }
  const entitlements = await evaluateEntitlements(job.requestedById, job.organizationId);
  if (!entitlements.social) { await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "REQUIRES_MANUAL_ACTION", errorCode: "SUBSCRIPTION_INACTIVE", errorMessage: "Subscription must be active before publishing", completedAt: new Date() } }); await aggregateContent(job.contentId, job.organizationId); return; }
  const currentContent = await prisma.content.findFirst({ where: { id: job.contentId, organizationId: job.organizationId }, select: { currentVersion: true, approvedVersion: true, status: true } });
  if (!currentContent || currentContent.currentVersion !== job.contentVersion.version || currentContent.approvedVersion !== job.contentVersion.version) {
    await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "CANCELLED", completedAt: new Date(), errorCode: "APPROVAL_OR_VERSION_INVALIDATED", errorMessage: "The approved content version changed before publishing" } });
    await aggregateContent(job.contentId, job.organizationId);
    return;
  }
  const adapter = job.platformAccount.provider === "OUTSTAND"
    ? outstandAdapters.get(job.platformAccount.platform)
    : adapters.get(job.platformAccount.platform);
  if (!adapter) { await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "REQUIRES_MANUAL_ACTION", errorCode: "PROVIDER_NOT_IMPLEMENTED", errorMessage: "This provider is not ready to publish", completedAt: new Date() } }); await aggregateContent(job.contentId, job.organizationId); return; }
  const operationKey = `publishing:${job.id}`;
  const allowanceDate = dayKey();
  let reserved = false;
  if (entitlements.freeDailyPublishingAllowed) {
    const allowance = await reserveFreeAllowance(job.organizationId, operationKey, allowanceDate);
    if (!allowance.allowed) { await prisma.publishingJob.update({ where: { id: job.id }, data: { status: "REQUIRES_MANUAL_ACTION", errorCode: "FREE_PUBLISHING_LIMIT_REACHED", errorMessage: "The free daily publishing allowance has been used", completedAt: new Date() } }); await aggregateContent(job.contentId, job.organizationId); return; }
    reserved = Boolean(allowance.reservationId);
  }
  const claim = await prisma.publishingJob.updateMany({ where: { id: job.id, status: { in: ["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"] } }, data: { status: "PROCESSING", startedAt: job.startedAt ?? new Date(), attemptCount: { increment: 1 }, lastAttemptAt: new Date() } });
  if (!claim.count) { if (reserved) await releaseFreeAllowance(job.organizationId, operationKey); return; }
  const attemptNumber = job.attemptCount + 1;
  const attempt = await prisma.publishingAttempt.create({ data: { organizationId: job.organizationId, publishingJobId: job.id, attemptNumber, status: "PROCESSING" } });
  const response = typeof job.platformResponse === "object" && job.platformResponse !== null ? job.platformResponse as Record<string, unknown> : {};
  const mediaIds = Array.isArray(response.mediaAssetIds) ? response.mediaAssetIds.filter((v): v is string => typeof v === "string") : [];
  try {
    const media = await Promise.all(job.content.media.filter((m) => mediaIds.includes(m.mediaAssetId)).map(async ({ mediaAsset }) => ({ id: mediaAsset.id, filename: mediaAsset.originalFilename, mimeType: mediaAsset.mimeType, fileSize: Number(mediaAsset.fileSize), storageBucket: mediaAsset.storageBucket, storageKey: mediaAsset.storageKey, accessUrl: await storageProvider.createAccessUrl(mediaAsset.storageBucket, mediaAsset.storageKey, 3600) })));
    const variantBody = typeof response.variantBody === "string" ? response.variantBody : job.contentVersion.body;
    const accessToken = job.platformAccount.provider === "OUTSTAND" ? "" : await getUsableAccessToken(job.platformAccount);
    const externalAccountId = job.platformAccount.provider === "OUTSTAND" ? job.platformAccount.outstandAccountId : job.platformAccount.externalAccountId;
    if (!externalAccountId) throw new ProviderOperationError("PROVIDER_ACCOUNT_ID_MISSING", "The connected account is missing its provider account identifier", false);
    const input: ProviderPublishInput = { platform: job.platformAccount.platform, provider: job.platformAccount.provider, platformAccountId: job.platformAccountId, externalAccountId, accessToken, text: variantBody, media, ...(job.externalMediaId ? { externalMediaId: job.externalMediaId } : {}), ...(job.providerPostId ? { providerPostId: job.providerPostId } : {}) };
    const result = job.status === "AWAITING_CONFIRMATION" && adapter.reconcile ? await adapter.reconcile(input) : await adapter.publish(input);
    await prisma.$transaction(async (tx) => {
      const providerResponse = safeResponse(result.platformResponse);
      await tx.publishingJob.update({ where: { id: job.id }, data: { status: result.status, externalPostId: result.externalPostId ?? job.externalPostId, providerPostId: result.providerPostId ?? job.providerPostId, externalMediaId: result.externalMediaId ?? job.externalMediaId, externalPostUrl: result.externalPostUrl ?? job.externalPostUrl, linkStatus: result.linkStatus, ...(providerResponse === undefined ? {} : { platformResponse: providerResponse }), nextStatusCheckAt: result.nextStatusCheckAt ?? null, publishedAt: result.status === "PUBLISHED" ? new Date() : null, completedAt: result.status === "PUBLISHED" ? new Date() : null, errorCode: null, errorMessage: null } });
      await tx.publishingAttempt.update({ where: { id: attempt.id }, data: { status: result.status, completedAt: new Date(), ...(providerResponse === undefined ? {} : { providerResponse }) } });
      await tx.auditLog.create({ data: { organizationId: job.organizationId, actorUserId: job.requestedById, action: result.status === "PUBLISHED" ? "CONTENT_DESTINATION_PUBLISHED" : "CONTENT_DESTINATION_AWAITING_CONFIRMATION", resourceType: "PublishingJob", resourceId: job.id, metadata: { platform: job.platformAccount.platform, externalPostId: result.externalPostId ?? null } } });
    });
    if (result.status === "PUBLISHED" && reserved) await finalizeFreeAllowance(job.organizationId, operationKey, allowanceDate, "SOCIAL_PUBLISH", { jobId: job.id });
    if (result.status === "PUBLISHED") await createUserNotifications({ organizationId: job.organizationId, userIds: [job.requestedById], type: "PUBLISH_SUCCEEDED", title: "Post published", body: `${job.platformAccount.displayName} published your post successfully.`, resourceType: "PublishingJob", resourceId: job.id, data: { jobId: job.id, contentId: job.contentId, platform: job.platformAccount.platform, externalPostUrl: result.externalPostUrl ?? null } });
    if (result.status === "AWAITING_CONFIRMATION") await enqueuePublishing(job.id, result.nextStatusCheckAt ?? new Date(Date.now() + 30_000));
  } catch (error) {
    const providerError = error instanceof ProviderOperationError ? error : new ProviderOperationError("PUBLISHING_INTERNAL_ERROR", "The publishing attempt failed unexpectedly", true);
    if (reserved && !providerError.uncertain) await releaseFreeAllowance(job.organizationId, operationKey);
    const terminal = !providerError.retryable || attemptNumber >= job.maxAttempts || providerError.uncertain;
    const status = terminal ? (providerError.uncertain ? "REQUIRES_MANUAL_ACTION" : "FAILED") : "PENDING";
    await prisma.$transaction(async (tx) => {
      const providerResponse = providerError.safeResponse ? safeResponse(providerError.safeResponse) : undefined;
      await tx.publishingJob.update({ where: { id: job.id }, data: { status, errorCode: providerError.code.slice(0, 128), errorMessage: providerError.message.slice(0, 2000), ...(providerResponse === undefined ? {} : { platformResponse: providerResponse }), completedAt: terminal ? new Date() : null } });
      await tx.publishingAttempt.update({ where: { id: attempt.id }, data: { status, errorCode: providerError.code.slice(0, 128), errorMessage: providerError.message.slice(0, 2000), completedAt: new Date() } });
    });
    if (terminal) await createUserNotifications({ organizationId: job.organizationId, userIds: [job.requestedById], type: status === "FAILED" ? "PUBLISH_FAILED" : "PUBLISH_REQUIRES_ACTION", title: status === "FAILED" ? "Publishing failed" : "Publishing needs attention", body: `${job.platformAccount.displayName}: ${providerError.message.slice(0, 850)}`, resourceType: "PublishingJob", resourceId: job.id, data: { jobId: job.id, contentId: job.contentId, platform: job.platformAccount.platform, errorCode: providerError.code } });
    if (!terminal) await enqueuePublishing(job.id, new Date(Date.now() + Math.min(60_000, 2 ** attemptNumber * 1000)));
  }
  await aggregateContent(job.contentId, job.organizationId);
}

async function getUsableAccessToken(account: { id: string; organizationId: string; platform: string; encryptedAccessToken: string | null; encryptedRefreshToken: string | null; tokenExpiresAt: Date | null }) {
  if (!account.encryptedAccessToken) throw new ProviderOperationError("CHANNEL_TOKEN_MISSING", "The publishing channel has no access token", false);
  if (!account.tokenExpiresAt || account.tokenExpiresAt.getTime() > Date.now() + 60_000) return decryptPlatformCredential(account.encryptedAccessToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY);
  if (!account.encryptedRefreshToken) throw new ProviderOperationError("CHANNEL_REAUTHORIZATION_REQUIRED", "The channel access token expired; reconnect this account", false);
  const refreshToken = decryptPlatformCredential(account.encryptedRefreshToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY);
  const fields = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken });
  let url: string;
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (account.platform === "YOUTUBE") {
    url = "https://oauth2.googleapis.com/token";
    fields.set("client_id", env.GOOGLE_CLIENT_ID); fields.set("client_secret", env.GOOGLE_CLIENT_SECRET);
  } else if (account.platform === "TIKTOK") {
    url = "https://open.tiktokapis.com/v2/oauth/token/";
    fields.set("client_key", env.TIKTOK_CLIENT_KEY); fields.set("client_secret", env.TIKTOK_CLIENT_SECRET);
  } else if (account.platform === "LINKEDIN") {
    url = "https://www.linkedin.com/oauth/v2/accessToken";
    fields.set("client_id", env.LINKEDIN_CLIENT_ID); fields.set("client_secret", env.LINKEDIN_CLIENT_SECRET);
  } else if (account.platform === "X") {
    url = "https://api.x.com/2/oauth2/token";
    fields.set("client_id", env.X_OAUTH_CLIENT_ID);
    if (env.X_OAUTH_CLIENT_SECRET) headers.authorization = `Basic ${Buffer.from(`${env.X_OAUTH_CLIENT_ID}:${env.X_OAUTH_CLIENT_SECRET}`).toString("base64")}`;
  } else throw new ProviderOperationError("CHANNEL_REAUTHORIZATION_REQUIRED", "This channel cannot refresh tokens automatically", false);
  let response: Response;
  try { response = await fetch(url, { method: "POST", headers, body: fields, signal: AbortSignal.timeout(20_000) }); }
  catch { throw new ProviderOperationError("CHANNEL_TOKEN_REFRESH_UNCERTAIN", "The channel token could not be refreshed", true); }
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  const nested = typeof payload.data === "object" && payload.data !== null ? payload.data as Record<string, unknown> : payload;
  if (!response.ok || typeof nested.access_token !== "string") throw new ProviderOperationError("CHANNEL_REAUTHORIZATION_REQUIRED", "The channel refresh token is no longer valid; reconnect this account", false, false, { httpStatus: response.status });
  const expiresIn = typeof nested.expires_in === "number" ? nested.expires_in : 3600;
  const rotatedRefreshToken = typeof nested.refresh_token === "string" ? nested.refresh_token : refreshToken;
  await prisma.platformAccount.update({ where: { id: account.id }, data: { encryptedAccessToken: encryptPlatformCredential(nested.access_token, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY), encryptedRefreshToken: encryptPlatformCredential(rotatedRefreshToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY), tokenExpiresAt: new Date(Date.now() + expiresIn * 1000), tokenUpdatedAt: new Date(), status: "ACTIVE" } });
  return nested.access_token;
}

async function aggregateContent(contentId: string, organizationId: string) {
  const jobs = await prisma.publishingJob.findMany({ where: { contentId, organizationId }, select: { status: true, publishedAt: true } });
  if (!jobs.length) return;
  const allDone = jobs.every((j) => ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"].includes(j.status));
  const published = jobs.filter((j) => j.status === "PUBLISHED").length;
  const status = !allDone ? (jobs.some((j) => ["PROCESSING", "AWAITING_CONFIRMATION"].includes(j.status)) ? "PUBLISHING" : "SCHEDULED") : published === jobs.length ? "PUBLISHED" : published ? "PARTIALLY_PUBLISHED" : "FAILED";
  await prisma.content.update({ where: { id: contentId }, data: { status, ...(published === jobs.length && jobs.every((j) => j.publishedAt) ? { publishedAt: jobs.reduce((latest, j) => j.publishedAt! > latest ? j.publishedAt! : latest, jobs[0]!.publishedAt!) } : {}) } });
}

export async function processPublishingJob(jobId: string) { return execute(jobId); }
export async function reconcilePublishingJobs() {
  const jobs = await prisma.publishingJob.findMany({ where: { OR: [{ status: { in: ["PENDING", "SCHEDULED"] }, scheduledAt: { lte: new Date() } }, { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } }, { status: "AWAITING_CONFIRMATION", nextStatusCheckAt: { lte: new Date() } }] }, select: { id: true } });
  for (const job of jobs) {
    await prisma.publishingJob.updateMany({ where: { id: job.id, status: "PROCESSING" }, data: { status: "PENDING", errorCode: "STALE_PROCESSING_RECOVERED" } });
    await enqueuePublishing(job.id, new Date());
  }
}
