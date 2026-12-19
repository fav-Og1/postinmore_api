import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { hasPermission } from "../organizations/access-policy.js";
import { lockMemberPlatformSlot } from "./member-connection.service.js";
import { postForMeClient } from "./post-for-me.client.js";
import { getPlatformConnectionResultUrl } from "../../config/platform-connection-redirect.js";
import { publishRealtimeEvent } from "../notifications/notification.service.js";

type Network = "facebook" | "instagram" | "tiktok";
type ProviderAccount = Record<string, unknown>;
const platformFor = (network: Network) => network === "facebook" ? "FACEBOOK" as const : network === "instagram" ? "INSTAGRAM" as const : "TIKTOK" as const;
const asText = (value: unknown) => typeof value === "string" ? value : "";

export async function beginPostForMeConnection(userId: string, organizationId: string, network: Network) {
  if (!env.POST_FOR_ME_API_KEY) throw new AppError(503, "POST_FOR_ME_UNAVAILABLE", "Social account connections through Post for Me are temporarily unavailable");
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: member.id }, include: { permissions: true, categoryRoles: true } });
  if (!grants || !hasPermission({ membershipRole: member.role, isOrganizationOwner: member.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, "CONNECT_INTEGRATIONS", "SOCIAL")) throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to connect social accounts");
  const attempt = await prisma.postForMeConnectionAttempt.create({ data: { organizationId, userId, platform: platformFor(network), expiresAt: new Date(Date.now() + 30 * 60_000) } });
  try { return { attemptId: attempt.id, authorizationUrl: await postForMeClient.getAuthorizationUrl(network, attempt.id), expiresInSeconds: 1800 }; }
  catch (error) { await prisma.postForMeConnectionAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED" } }); throw error; }
}

export async function receivePostForMeCallback(input: { provider?: string; isSuccess?: string; accountIds?: string; error?: string }) {
  const network = input.provider?.toLowerCase();
  if (network !== "facebook" && network !== "instagram" && network !== "tiktok") return getPlatformConnectionResultUrl("facebook", "failed", "Invalid provider");
  const platform = platformFor(network);
  const accountIds = (input.accountIds ?? "").split(",").filter((id) => /^[A-Za-z0-9_-]{1,255}$/.test(id)).slice(0, 20);
  if (input.isSuccess !== "true" || !accountIds.length) return getPlatformConnectionResultUrl(network, "failed", input.error ?? "Account authorization failed");
  const rows = await postForMeClient.getSocialAccounts(accountIds);
  const matching = rows.filter((row) => row.platform === network && typeof row.external_id === "string" && /^[0-9a-f-]{36}$/i.test(row.external_id));
  const attemptIds = [...new Set(matching.map((row) => asText(row.external_id)))];
  if (attemptIds.length !== 1) return getPlatformConnectionResultUrl(network, "failed", "The connected account could not be matched to this request");
  const attempt = await prisma.postForMeConnectionAttempt.findUnique({ where: { id: attemptIds[0]! } });
  if (!attempt || attempt.platform !== platform || attempt.expiresAt <= new Date()) return getPlatformConnectionResultUrl(network, "failed", "The account connection request expired");
  if (attempt.status === "COMPLETED") return getPlatformConnectionResultUrl(network, "connected", undefined, attempt.id);
  if (attempt.status !== "STARTED") return getPlatformConnectionResultUrl(network, "failed", "The account connection request has already been used", attempt.id);
  const claimed = await prisma.postForMeConnectionAttempt.updateMany({ where: { id: attempt.id, status: "STARTED", expiresAt: { gt: new Date() } }, data: { status: "PROCESSING" } });
  if (claimed.count !== 1) return getPlatformConnectionResultUrl(network, "failed", "The account connection request has already been used", attempt.id);
  try {
    await persistConnectedAccounts(attempt, network, matching);
    return getPlatformConnectionResultUrl(network, "connected", undefined, attempt.id);
  } catch (error) {
    await prisma.postForMeConnectionAttempt.updateMany({ where: { id: attempt.id, status: "PROCESSING" }, data: { status: "FAILED" } });
    return getPlatformConnectionResultUrl(network, "failed", error instanceof AppError ? error.message : "The account could not be saved", attempt.id);
  }
}

async function persistConnectedAccounts(
  attempt: NonNullable<Awaited<ReturnType<typeof prisma.postForMeConnectionAttempt.findUnique>>>,
  network: Network,
  providerAccounts: ProviderAccount[],
) {
  const platform = platformFor(network);
  const savedIds: string[] = [];
  for (const account of providerAccounts) {
    const nativeId = asText(account.user_id);
    const providerId = asText(account.id);
    const username = asText(account.username);
    if (!nativeId || !providerId || account.status !== "connected") continue;
    const saved = await prisma.$transaction(async (tx) => {
      const existing = await tx.platformAccount.findFirst({ where: { organizationId: attempt.organizationId, platform, externalAccountId: nativeId }, select: { id: true } });
      const data = { displayName: username || `${network} account`, status: "ACTIVE" as const, provider: "POST_FOR_ME" as const, providerAccountId: providerId, providerConnectedAt: new Date(), providerMetadata: account.metadata as object ?? undefined, connectionMode: "OAUTH" as const, encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null, tokenUpdatedAt: new Date() };
      const result = existing
        ? await tx.platformAccount.update({ where: { id: existing.id }, data, select: { id: true } })
        : await tx.platformAccount.create({ data: { organizationId: attempt.organizationId, platform, externalAccountId: nativeId, ...data }, select: { id: true } });
      const slot = await tx.memberPlatformConnection.findUnique({ where: { organizationId_userId_platform: { organizationId: attempt.organizationId, userId: attempt.userId, platform } }, select: { platformAccountId: true } });
      if (!slot) await lockMemberPlatformSlot(tx, { organizationId: attempt.organizationId, userId: attempt.userId, platform, platformAccountId: result.id });
      await tx.auditLog.create({ data: { organizationId: attempt.organizationId, actorUserId: attempt.userId, action: `PLATFORM_${network.toUpperCase()}_POST_FOR_ME_CONNECTED`, resourceType: "PlatformAccount", resourceId: result.id, metadata: { provider: "POST_FOR_ME", accountId: providerId } } });
      return result;
    });
    savedIds.push(saved.id);
  }
  if (!savedIds.length) throw new AppError(502, "POST_FOR_ME_ACCOUNT_INVALID", "Post for Me did not return a usable connected account");
  await prisma.postForMeConnectionAttempt.update({ where: { id: attempt.id }, data: { status: "COMPLETED", completedAt: new Date() } });
  const accounts = await prisma.platformAccount.findMany({
    where: { id: { in: savedIds }, organizationId: attempt.organizationId },
    select: { id: true, platform: true, provider: true, externalAccountId: true, displayName: true, status: true },
  });
  await publishRealtimeEvent(attempt.organizationId, "platform.connection.succeeded", { attemptId: attempt.id, userId: attempt.userId, accounts });
}

export async function receivePostForMeWebhook(input: { eventType: unknown; data: unknown }) {
  if (input.eventType !== "social.account.created" || !input.data || typeof input.data !== "object") return { received: true, ignored: true };
  const account = input.data as ProviderAccount;
  const network = typeof account.platform === "string" ? account.platform.toLowerCase() : "";
  if (network !== "facebook" && network !== "instagram" && network !== "tiktok") return { received: true, ignored: true };
  const attemptId = asText(account.external_id);
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) return { received: true, ignored: true };
  const attempt = await prisma.postForMeConnectionAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.platform !== platformFor(network) || attempt.expiresAt <= new Date()) return { received: true, ignored: true };
  if (attempt.status === "COMPLETED") return { received: true, duplicate: true };
  const claimed = await prisma.postForMeConnectionAttempt.updateMany({ where: { id: attempt.id, status: "STARTED", expiresAt: { gt: new Date() } }, data: { status: "PROCESSING" } });
  if (claimed.count !== 1) return { received: true, duplicate: true };
  try {
    await persistConnectedAccounts(attempt, network, [account]);
    return { received: true, processed: true };
  } catch {
    await prisma.postForMeConnectionAttempt.updateMany({ where: { id: attempt.id, status: "PROCESSING" }, data: { status: "FAILED" } });
    throw new AppError(500, "POST_FOR_ME_WEBHOOK_PROCESSING_FAILED", "The Post for Me account event could not be processed");
  }
}

export async function disconnectPlatformAccount(userId: string, organizationId: string, accountId: string) {
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: member.id }, include: { permissions: true, categoryRoles: true } });
  if (!grants || !hasPermission({ membershipRole: member.role, isOrganizationOwner: member.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, "MANAGE_DESTINATIONS", "SOCIAL")) throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to disconnect social accounts");
  const account = await prisma.platformAccount.findFirst({ where: { id: accountId, organizationId, status: "ACTIVE" } });
  if (!account) throw new AppError(404, "PLATFORM_ACCOUNT_NOT_FOUND", "The connected platform account was not found");
  if (account.provider === "POST_FOR_ME" && account.providerAccountId) {
    try { await postForMeClient.disconnectAccount(account.providerAccountId); }
    catch { throw new AppError(502, "POST_FOR_ME_DISCONNECT_FAILED", "Post for Me could not disconnect this account; the Postinmore connection remains active"); }
  }
  const pending = { organizationId, platformAccountId: account.id, status: { in: ["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"] as ("PENDING" | "SCHEDULED" | "AWAITING_CONFIRMATION")[] } };
  const affected = await prisma.publishingJob.findMany({ where: pending, select: { contentId: true } });
  await prisma.$transaction(async (tx) => {
    await tx.publishingJob.updateMany({ where: pending, data: { status: "CANCELLED", completedAt: new Date(), nextStatusCheckAt: null, errorCode: "PLATFORM_ACCOUNT_DISCONNECTED", errorMessage: "The connected account was disconnected before publication" } });
    await tx.destinationAssignment.deleteMany({ where: { organizationId, platformAccountId: account.id } });
    await tx.memberPlatformConnection.deleteMany({ where: { organizationId, platformAccountId: account.id } });
    await tx.platformAccount.update({ where: { id: account.id }, data: { status: "DISCONNECTED", encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "PLATFORM_ACCOUNT_DISCONNECTED", resourceType: "PlatformAccount", resourceId: account.id, metadata: { platform: account.platform, provider: account.provider } } });
  });
  for (const contentId of new Set(affected.map(({ contentId }) => contentId))) {
    const jobs = await prisma.publishingJob.findMany({ where: { organizationId, contentId }, select: { status: true } });
    const complete = jobs.every((job) => ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"].includes(job.status));
    const succeeded = jobs.filter((job) => job.status === "PUBLISHED").length;
    const status = !complete ? (jobs.some((job) => ["PROCESSING", "AWAITING_CONFIRMATION"].includes(job.status)) ? "PUBLISHING" : "SCHEDULED") : succeeded === jobs.length ? "PUBLISHED" : succeeded ? "PARTIALLY_PUBLISHED" : "FAILED";
    await prisma.content.update({ where: { id: contentId }, data: { status } });
  }
  return { id: account.id, platform: account.platform, status: "DISCONNECTED" as const };
}
