import { randomUUID } from "node:crypto";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { hasPermission } from "../organizations/access-policy.js";
import { encryptPlatformCredential, decryptPlatformCredential } from "./credential-crypto.js";
import { lockMemberPlatformSlot } from "./member-connection.service.js";
import { outstandClient } from "./outstand.client.js";

type Network = "facebook" | "instagram";
type JsonRecord = Record<string, unknown>;
type Page = { id: string; name: string; profilePictureUrl: string | null; username: string | null };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function networkPlatform(network: Network) { return network === "facebook" ? "FACEBOOK" as const : "INSTAGRAM" as const; }

function assertEnabled(network: Network) {
  if (!env.OUTSTAND_ENABLED || !env.OUTSTAND_API_KEY) {
    throw new AppError(503, "OUTSTAND_PROVIDER_UNAVAILABLE", "This social account provider is not enabled");
  }
}

async function requireConnectPermission(userId: string, organizationId: string) {
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({
    where: { id: member.id },
    include: { permissions: true, categoryRoles: true },
  });
  if (!grants || !hasPermission({
    membershipRole: member.role,
    isOrganizationOwner: member.organization.ownerUserId === userId,
    permissions: grants.permissions,
    categoryRoles: grants.categoryRoles,
  }, "CONNECT_INTEGRATIONS", "SOCIAL")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to connect social accounts");
  }
  return member;
}

function callbackUrl(network: Network, attemptId: string) {
  const url = new URL(`/v1/platform-connections/outstand/${network}/callback`, env.API_BASE_URL);
  url.searchParams.set("flow", attemptId);
  return url.href;
}

export async function beginOutstandConnection(userId: string, organizationId: string, network: Network) {
  assertEnabled(network);
  await requireConnectPermission(userId, organizationId);
  const platform = networkPlatform(network);
  const attempt = await prisma.outstandConnectionAttempt.create({
    data: { organizationId, userId, platform, expiresAt: new Date(Date.now() + 30 * 60_000) },
  });
  try {
    const authorizationUrl = await outstandClient.getAuthorizationUrl(network, callbackUrl(network, attempt.id), organizationId);
    return { attemptId: attempt.id, authorizationUrl, expiresInSeconds: 1800 };
  } catch (error) {
    await prisma.outstandConnectionAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED" } });
    if (error instanceof Error && "code" in error && typeof error.code === "string") {
      throw new AppError(502, "OUTSTAND_AUTH_START_FAILED", "Outstand could not start this account connection");
    }
    throw error;
  }
}

async function findAttempt(attemptId: string, network: Network) {
  const attempt = await prisma.outstandConnectionAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.platform !== networkPlatform(network)) throw new AppError(400, "OUTSTAND_FLOW_INVALID", "The account connection attempt is invalid");
  if (attempt.expiresAt <= new Date()) {
    await prisma.outstandConnectionAttempt.updateMany({ where: { id: attempt.id, status: { in: ["STARTED", "FACEBOOK_SELECTION"] } }, data: { status: "EXPIRED" } });
    throw new AppError(410, "OUTSTAND_FLOW_EXPIRED", "The account connection attempt expired; please restart it");
  }
  return attempt;
}

export async function receiveOutstandCallback(network: Network, input: { flow?: string; session?: string; success?: string; account_id?: string; network_unique_id?: string; username?: string; error?: string }) {
  if (!input.flow || !/^[0-9a-f-]{36}$/i.test(input.flow)) throw new AppError(400, "OUTSTAND_FLOW_INVALID", "The account connection attempt is invalid");
  const attempt = await findAttempt(input.flow, network);
  if (attempt.status !== "STARTED") throw new AppError(409, "OUTSTAND_FLOW_ALREADY_USED", "The account connection attempt has already been used");
  if (input.error || input.success === "false") {
    await prisma.outstandConnectionAttempt.update({ where: { id: attempt.id }, data: { status: "FAILED" } });
    return { status: "denied" as const, platform: network };
  }

  if (network === "facebook") {
    if (!input.session || input.session.length > 2048) throw new AppError(400, "OUTSTAND_FACEBOOK_SESSION_MISSING", "Facebook did not return a valid connection session");
    const pending = await outstandClient.getPendingFacebookPages(input.session);
    const data = isRecord(pending.data) ? pending.data : null;
    const pagesValue = data?.availablePages;
    if (pending.success !== true || data?.network !== "facebook" || !Array.isArray(pagesValue)) {
      throw new AppError(502, "OUTSTAND_PENDING_PAGES_INVALID", "Outstand returned invalid Facebook Page information");
    }
    const pages: Page[] = [];
    for (const value of pagesValue) {
      if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") continue;
      pages.push({
        id: value.id,
        name: value.name,
        profilePictureUrl: typeof value.profilePictureUrl === "string" ? value.profilePictureUrl : null,
        username: typeof value.username === "string" ? value.username : null,
      });
    }
    if (!pages.length) throw new AppError(409, "OUTSTAND_NO_FACEBOOK_PAGES", "No eligible Facebook Pages were returned");
    await prisma.outstandConnectionAttempt.update({
      where: { id: attempt.id },
      data: { status: "FACEBOOK_SELECTION", encryptedSession: encryptPlatformCredential(input.session, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY), pendingAccounts: pages },
    });
    return { status: "select" as const, platform: network, attemptId: attempt.id };
  }

  if (input.success !== "true" || !input.account_id || !input.network_unique_id || !input.username) {
    throw new AppError(400, "OUTSTAND_INSTAGRAM_CALLBACK_INVALID", "Instagram did not return a valid connected account");
  }
  const accounts = await outstandClient.listSocialAccounts(attempt.organizationId, "instagram");
  const found = accounts.find((row) => row.id === input.account_id
    && row.network === "instagram"
    && row.tenant_id === attempt.organizationId
    && row.network_unique_id === input.network_unique_id
    && row.username === input.username);
  if (!found) throw new AppError(403, "OUTSTAND_ACCOUNT_NOT_VERIFIED", "The Instagram account could not be verified for this organization");
  await saveOutstandAccounts(attempt, "instagram", [{ row: found }]);
  return { status: "connected" as const, platform: network };
}

function accountProfile(row: JsonRecord, fallbackPage?: Page) {
  const outstandAccountId = typeof row.id === "string" ? row.id : undefined;
  const nativeId = typeof row.network_unique_id === "string" ? row.network_unique_id : fallbackPage?.id;
  const username = typeof row.username === "string" ? row.username : fallbackPage?.username;
  const displayName = typeof row.nickname === "string" && row.nickname.length ? row.nickname
    : username ? `@${username}` : fallbackPage?.name;
  if (!outstandAccountId || !nativeId || !displayName) throw new AppError(502, "OUTSTAND_ACCOUNT_INVALID", "Outstand returned incomplete connected account information");
  return { outstandAccountId, nativeId, username: username ?? null, displayName };
}

async function saveOutstandAccounts(attempt: { id: string; organizationId: string; userId: string }, network: Network, rows: Array<{ row: JsonRecord; page?: Page }>, assignFirstToInitiator = true) {
  const profiles = rows.map(({ row, page }) => accountProfile(row, page));
  const platform = networkPlatform(network);
  return prisma.$transaction(async (tx) => {
    const member = await tx.membership.findFirst({ where: { organizationId: attempt.organizationId, userId: attempt.userId, status: "ACTIVE" }, select: { id: true } });
    if (!member) throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "The member who started this connection is no longer active in the organization");
    const slot = assignFirstToInitiator ? await tx.memberPlatformConnection.findUnique({ where: { organizationId_userId_platform: { organizationId: attempt.organizationId, userId: attempt.userId, platform } } }) : null;
    let assignmentIndex = 0;
    if (slot) {
      const slotAccount = await tx.platformAccount.findUnique({ where: { organizationId_id: { organizationId: attempt.organizationId, id: slot.platformAccountId } }, select: { externalAccountId: true } });
      assignmentIndex = profiles.findIndex((profile) => profile.nativeId === slotAccount?.externalAccountId);
      if (assignmentIndex < 0) throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "You already connected a different account for this platform in this organization");
    }
    const savedAccounts: Array<{ id: string; platform: "FACEBOOK" | "INSTAGRAM"; displayName: string }> = [];
    for (const [index, account] of profiles.entries()) {
      const existing = await tx.platformAccount.findUnique({ where: { organizationId_platform_externalAccountId: { organizationId: attempt.organizationId, platform, externalAccountId: account.nativeId } } });
      const saved = existing
        ? await tx.platformAccount.update({ where: { id: existing.id }, data: { outstandAccountId: account.outstandAccountId, displayName: account.displayName, provider: "OUTSTAND", providerConnectedAt: new Date(), providerMetadata: { username: account.username }, status: "ACTIVE", connectionMode: "OAUTH", encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null }, select: { id: true } })
        : await tx.platformAccount.create({ data: { organizationId: attempt.organizationId, platform, externalAccountId: account.nativeId, outstandAccountId: account.outstandAccountId, displayName: account.displayName, provider: "OUTSTAND", providerConnectedAt: new Date(), providerMetadata: { username: account.username }, status: "ACTIVE", connectionMode: "OAUTH" }, select: { id: true } });
      if (assignFirstToInitiator && index === assignmentIndex) await lockMemberPlatformSlot(tx, { organizationId: attempt.organizationId, userId: attempt.userId, platform, platformAccountId: saved.id });
      savedAccounts.push({ id: saved.id, platform, displayName: account.displayName });
      await tx.auditLog.create({ data: { organizationId: attempt.organizationId, actorUserId: attempt.userId, action: `PLATFORM_${network.toUpperCase()}_OUTSTAND_CONNECTED`, resourceType: "PlatformAccount", resourceId: saved.id, metadata: { provider: "OUTSTAND", outstandAccountId: account.outstandAccountId, assignedToInitiator: assignFirstToInitiator && index === assignmentIndex } } });
    }
    await tx.outstandConnectionAttempt.update({ where: { id: attempt.id }, data: { status: "COMPLETED", completedAt: new Date(), encryptedSession: null } });
    return savedAccounts;
  });
}

export async function getPendingFacebookPages(userId: string, organizationId: string, attemptId: string) {
  await requireOrganizationMember(userId, organizationId);
  const attempt = await findAttempt(attemptId, "facebook");
  if (attempt.organizationId !== organizationId || attempt.userId !== userId || attempt.status !== "FACEBOOK_SELECTION") throw new AppError(404, "OUTSTAND_PENDING_CONNECTION_NOT_FOUND", "The pending Facebook connection was not found");
  return { attemptId, pages: Array.isArray(attempt.pendingAccounts) ? attempt.pendingAccounts : [], expiresAt: attempt.expiresAt };
}

export async function finalizeFacebookConnection(userId: string, organizationId: string, attemptId: string, selectedPageIds: string[]) {
  await requireConnectPermission(userId, organizationId);
  const attempt = await findAttempt(attemptId, "facebook");
  if (attempt.organizationId !== organizationId || attempt.userId !== userId || attempt.status !== "FACEBOOK_SELECTION" || !attempt.encryptedSession) throw new AppError(404, "OUTSTAND_PENDING_CONNECTION_NOT_FOUND", "The pending Facebook connection was not found");
  const pages = Array.isArray(attempt.pendingAccounts) ? attempt.pendingAccounts.filter((item): item is Page => isRecord(item) && typeof item.id === "string" && typeof item.name === "string") : [];
  if (!selectedPageIds.length || new Set(selectedPageIds).size !== selectedPageIds.length || selectedPageIds.some((id) => !pages.some((page) => page.id === id))) {
    throw new AppError(400, "OUTSTAND_FACEBOOK_SELECTION_INVALID", "Select one or more Pages from this pending connection");
  }
  const claimed = await prisma.outstandConnectionAttempt.updateMany({ where: { id: attempt.id, organizationId, userId, status: "FACEBOOK_SELECTION", expiresAt: { gt: new Date() } }, data: { status: "STARTED" } });
  if (claimed.count !== 1) throw new AppError(409, "OUTSTAND_FLOW_ALREADY_USED", "This Facebook connection is already being finalized");
  let externalFinalizeStarted = false;
  try {
    const session = decryptPlatformCredential(attempt.encryptedSession, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY);
    externalFinalizeStarted = true;
    const result = await outstandClient.finalizeFacebookConnection(session, selectedPageIds);
    const connected = Array.isArray(result.connectedAccounts) ? result.connectedAccounts.filter(isRecord) : [];
    const selectedPages = selectedPageIds.map((id) => pages.find((page) => page.id === id)).filter((page): page is Page => Boolean(page));
    if (result.success !== true || connected.length !== selectedPageIds.length) throw new AppError(502, "OUTSTAND_FINALIZE_RESPONSE_INVALID", "Outstand did not confirm all selected Facebook Pages");
    const accounts = await outstandClient.listSocialAccounts(organizationId, "facebook");
    const toSave = connected.map((row) => {
      const id = typeof row.id === "string" ? row.id : "";
      const listed = accounts.find((account) => account.id === id && account.network === "facebook" && account.tenant_id === organizationId);
      const nativeId = typeof listed?.network_unique_id === "string" ? listed.network_unique_id : undefined;
      const page = selectedPages.find((item) => item.id === nativeId);
      if (!listed || !page) throw new AppError(403, "OUTSTAND_ACCOUNT_NOT_VERIFIED", "A finalized Facebook Page could not be verified for this organization");
      return { listed, page };
    });
    const savedAccounts = await saveOutstandAccounts(attempt, "facebook", toSave.map(({ listed, page }) => ({ row: listed, page })));
    return { connected: true, accounts: savedAccounts };
  } catch (error) {
    await prisma.outstandConnectionAttempt.updateMany({
      where: { id: attempt.id, status: "STARTED" },
      data: externalFinalizeStarted ? { status: "FAILED", encryptedSession: null } : { status: "FACEBOOK_SELECTION" },
    });
    throw error;
  }
}

export async function disconnectPlatformAccount(userId: string, organizationId: string, accountId: string) {
  const member = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: member.id }, include: { permissions: true, categoryRoles: true } });
  if (!grants || !hasPermission({ membershipRole: member.role, isOrganizationOwner: member.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, "MANAGE_DESTINATIONS", "SOCIAL")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to disconnect social accounts");
  }
  const account = await prisma.platformAccount.findFirst({ where: { id: accountId, organizationId, status: "ACTIVE" } });
  if (!account) throw new AppError(404, "PLATFORM_ACCOUNT_NOT_FOUND", "The connected platform account was not found");
  if (account.provider === "OUTSTAND" && account.outstandAccountId) {
    try { await outstandClient.deleteSocialAccount(account.outstandAccountId); }
    catch { throw new AppError(502, "OUTSTAND_DISCONNECT_FAILED", "Outstand could not disconnect this account; the Postinmore connection remains active"); }
  }
  const affected = await prisma.publishingJob.findMany({ where: { organizationId, platformAccountId: account.id, status: { in: ["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"] } }, select: { contentId: true } });
  await prisma.$transaction(async (tx) => {
    await tx.publishingJob.updateMany({ where: { organizationId, platformAccountId: account.id, status: { in: ["PENDING", "SCHEDULED", "AWAITING_CONFIRMATION"] } }, data: { status: "CANCELLED", completedAt: new Date(), nextStatusCheckAt: null, errorCode: "PLATFORM_ACCOUNT_DISCONNECTED", errorMessage: "The connected account was disconnected before publication" } });
    await tx.destinationAssignment.deleteMany({ where: { organizationId, platformAccountId: account.id } });
    await tx.memberPlatformConnection.deleteMany({ where: { organizationId, platformAccountId: account.id } });
    await tx.platformAccount.update({ where: { id: account.id }, data: { status: "DISCONNECTED", encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null } });
    await tx.auditLog.create({ data: { organizationId, actorUserId: userId, action: "PLATFORM_ACCOUNT_DISCONNECTED", resourceType: "PlatformAccount", resourceId: account.id, metadata: { platform: account.platform, provider: account.provider } } });
  });
  for (const contentId of new Set(affected.map((job) => job.contentId))) {
    const jobs = await prisma.publishingJob.findMany({ where: { organizationId, contentId }, select: { status: true, publishedAt: true } });
    const complete = jobs.every((job) => ["PUBLISHED", "FAILED", "CANCELLED", "REQUIRES_MANUAL_ACTION"].includes(job.status));
    const succeeded = jobs.filter((job) => job.status === "PUBLISHED").length;
    const status = !complete ? (jobs.some((job) => ["PROCESSING", "AWAITING_CONFIRMATION"].includes(job.status)) ? "PUBLISHING" : "SCHEDULED") : succeeded === jobs.length ? "PUBLISHED" : succeeded ? "PARTIALLY_PUBLISHED" : "FAILED";
    await prisma.content.update({ where: { id: contentId }, data: { status } });
  }
  return { id: account.id, platform: account.platform, status: "DISCONNECTED" as const };
}

export { type Network as OutstandNetwork };
