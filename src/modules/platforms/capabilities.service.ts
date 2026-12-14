import { prisma } from "../../database/prisma.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { getPlatformCapabilities, getUnconnectedCapabilities } from "./capabilities.js";

export async function listPublishingCapabilities(userId: string, organizationId: string) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const memberConnections = await prisma.memberPlatformConnection.findMany({ where: { organizationId, userId, platform: { in: ["FACEBOOK", "INSTAGRAM", "TIKTOK", "X", "LINKEDIN", "YOUTUBE"] } }, select: { platform: true, platformAccountId: true, createdAt: true } });
  const selectedIds = new Set(memberConnections.map((connection) => connection.platformAccountId));
  const organizationWide = membership.organization.ownerUserId === userId || membership.role === "ADMIN";
  const assignments = organizationWide ? [] : await prisma.destinationAssignment.findMany({ where: { organizationId, membershipId: membership.id }, select: { platformAccountId: true } });
  const visibleIds = [...new Set([...selectedIds, ...assignments.map(({ platformAccountId }) => platformAccountId)])];
  const accounts = await prisma.platformAccount.findMany({
    where: { organizationId, ...(organizationWide ? {} : { id: { in: visibleIds } }) },
    select: { id: true, platform: true, status: true, connectionMode: true, encryptedAccessToken: true, encryptedRefreshToken: true, tokenExpiresAt: true, grantedScopes: true, externalAccountId: true, displayName: true, provider: true, providerAccountId: true },
    orderBy: [{ platform: "asc" }, { displayName: "asc" }],
  });
  return {
    connectionProviders: { FACEBOOK: "POST_FOR_ME", INSTAGRAM: "POST_FOR_ME" },
    accounts: accounts.map((account) => ({ id: account.id, platform: account.platform, provider: account.provider, externalAccountId: account.externalAccountId, displayName: account.displayName, selectedForCurrentMember: selectedIds.has(account.id), ...getPlatformCapabilities(account) })),
    memberConnections,
    availableToConnectPlatforms: (["FACEBOOK", "INSTAGRAM", "TIKTOK", "X", "LINKEDIN", "YOUTUBE"] as const).filter((platform) => !memberConnections.some((connection) => connection.platform === platform)),
    unconnectedPlatforms: (["FACEBOOK", "INSTAGRAM", "TIKTOK", "X", "LINKEDIN", "YOUTUBE"] as const)
      .filter((platform) => !memberConnections.some((connection) => connection.platform === platform))
      .map((platform) => ({ platform, ...getUnconnectedCapabilities(platform) })),
  };
}
