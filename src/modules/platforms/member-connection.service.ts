import type { ExternalPlatform, Prisma } from "../../generated/prisma/client.js";
import { AppError } from "../../Utils/errors.js";

export async function lockMemberPlatformSlot(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; userId: string; platform: ExternalPlatform; platformAccountId: string },
) {
  const account = await tx.platformAccount.findFirst({ where: { id: input.platformAccountId, organizationId: input.organizationId }, select: { id: true, platform: true } });
  if (!account || account.platform !== input.platform) throw new AppError(404, "PLATFORM_ACCOUNT_NOT_FOUND", "The selected platform account was not found in this organization");
  const slot = await tx.memberPlatformConnection.findUnique({ where: { organizationId_userId_platform: { organizationId: input.organizationId, userId: input.userId, platform: input.platform } } });
  if (slot && slot.platformAccountId !== account.id) throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "You already connected a different account for this platform in this organization");
  if (slot) return slot;
  const membership = await tx.membership.findFirst({ where: { organizationId: input.organizationId, userId: input.userId, status: "ACTIVE" }, select: { id: true } });
  if (!membership) throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "An active organization membership is required to connect this platform");
  const assigned = await tx.destinationAssignment.findFirst({ where: { organizationId: input.organizationId, membershipId: membership.id, platform: input.platform }, select: { platformAccountId: true } });
  if (assigned && assigned.platformAccountId !== account.id) throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "Your existing destination assignment already locks this platform to a different account");
  return tx.memberPlatformConnection.create({ data: { organizationId: input.organizationId, userId: input.userId, platform: input.platform, platformAccountId: account.id } });
}
