import type { FastifyRequest } from "fastify";
import { AppError } from "../Utils/errors.js";
import { prisma } from "../database/prisma.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getOrganizationId(request: FastifyRequest): string {
  const value = request.headers["x-organization-id"];
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new AppError(400, "ORGANIZATION_CONTEXT_REQUIRED", "A valid x-organization-id header is required");
  }
  return value;
}

export async function requireOrganizationMember(userId: string, organizationId: string) {
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: { organization: { select: { id: true, ownerUserId: true } } },
  });
  if (!membership || membership.status !== "ACTIVE") {
    throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
  }
  return membership;
}

export function requireRole(
  membership: { role: string; organization: { ownerUserId: string } },
  userId: string,
  roles: readonly string[],
): void {
  if (!roles.includes(membership.role) || (membership.role === "OWNER" && membership.organization.ownerUserId !== userId)) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to perform this action");
  }
}
