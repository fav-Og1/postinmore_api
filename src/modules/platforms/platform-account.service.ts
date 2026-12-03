import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { hasPermission } from "../organizations/access-policy.js";
import { encryptPlatformCredential } from "./credential-crypto.js";

export async function saveManualMetaToken(
  userId: string,
  organizationId: string,
  platformAccountId: string,
  accessToken: string,
  expiresAt?: Date,
) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({
    where: { id: membership.id },
    include: { permissions: true, categoryRoles: true },
  });
  if (!grants || !hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: grants.permissions,
    categoryRoles: grants.categoryRoles,
  }, "CONNECT_INTEGRATIONS", "SOCIAL")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to connect social accounts");
  }
  const account = await prisma.platformAccount.findFirst({
    where: { id: platformAccountId, organizationId, platform: { in: ["FACEBOOK", "INSTAGRAM"] } },
    select: { id: true, platform: true, externalAccountId: true },
  });
  if (!account) throw new AppError(404, "META_ACCOUNT_NOT_FOUND", "The Facebook or Instagram account was not found in this organization");

  const encryptedAccessToken = encryptPlatformCredential(accessToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY);
  const saved = await prisma.$transaction(async (tx) => {
    const updated = await tx.platformAccount.update({
      where: { id: account.id },
      data: {
        connectionMode: "MANUAL_TOKEN",
        encryptedAccessToken,
        encryptedRefreshToken: null,
        tokenExpiresAt: expiresAt ?? null,
        tokenUpdatedAt: new Date(),
        status: "ACTIVE",
      },
      select: { id: true, platform: true, externalAccountId: true, displayName: true, connectionMode: true, tokenExpiresAt: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "PLATFORM_MANUAL_TOKEN_CONNECTED",
        resourceType: "PlatformAccount",
        resourceId: account.id,
        metadata: { platform: account.platform, tokenConfigured: true },
      },
    });
    return updated;
  });
  return { ...saved, credentialConfigured: true };
}
