import { randomUUID } from "node:crypto";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { hasPermission } from "../organizations/access-policy.js";
import { evaluateEntitlements } from "../billing/billing.service.js";

function formatBody(body: string) {
  // Store a small normalized document shape for previews and later adapter formatting.
  // Provider adapters must interpret tokens; the raw Markdown is never an API payload.
  return {
    type: "document",
    children: body.split(/\r?\n\s*\r?\n/).filter(Boolean).map((text) => ({ type: "paragraph", text })),
  };
}

async function requireContentAccess(userId: string, organizationId: string, permission: "CREATE_CONTENT" | "VIEW_CONTENT") {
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

export async function createContentDraft(
  userId: string,
  organizationId: string,
  input: { title?: string | undefined; body: string; platformAccountIds: string[] },
) {
  const membership = await requireContentAccess(userId, organizationId, "CREATE_CONTENT");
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
  if (accounts.some((account) => ["TELEGRAM", "DISCORD", "WHATSAPP", "LINE", "KAKAOTALK", "ZALO"].includes(account.platform))) {
    throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Community and messaging destinations require a paid subscription");
  }
  const publishingPlatforms = new Set(["REDDIT", "WORDPRESS", "GHOST", "DEV_COMMUNITY", "MEDIUM", "SUBSTACK", "NAVER_CAFE"]);
  if (entitlements.tier === "FREE" && accounts.some((account) => publishingPlatforms.has(account.platform))) {
    throw new AppError(403, "SUBSCRIPTION_ENTITLEMENT_REQUIRED", "Publishing platform destinations require a paid subscription");
  }
  const assignedIds = await prisma.destinationAssignment.findMany({
    where: { organizationId, membershipId: membership.id, platformAccountId: { in: uniqueAccountIds } },
    select: { platformAccountId: true },
  });
  const canAssignAny = hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: membership.permissions,
    categoryRoles: membership.categoryRoles,
  }, "ASSIGN_DESTINATIONS", "SOCIAL");
  if (!canAssignAny && assignedIds.length !== uniqueAccountIds.length) {
    throw new AppError(403, "DESTINATION_NOT_ASSIGNED", "You may only use destinations assigned to your membership");
  }

  const structuredBody = formatBody(input.body);
  const contentId = randomUUID();
  return prisma.$transaction(async (tx) => {
    const content = await tx.content.create({
      data: {
        id: contentId,
        organizationId,
        createdById: userId,
        ...(input.title ? { title: input.title } : {}),
        body: input.body,
        structuredBody,
        versions: { create: { version: 1, ...(input.title ? { title: input.title } : {}), body: input.body, structuredBody, createdById: userId } },
        destinations: { create: accounts.map(({ id }) => ({ organizationId, platformAccountId: id })) },
      },
      include: { destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } } },
    });
    await tx.auditLog.create({
      data: { organizationId, actorUserId: userId, action: "CONTENT_DRAFT_CREATED", resourceType: "Content", resourceId: content.id },
    });
    return content;
  });
}

export async function listContent(userId: string, organizationId: string, cursor?: string, limit = 25) {
  await requireContentAccess(userId, organizationId, "VIEW_CONTENT");
  const rows = await prisma.content.findMany({
    where: { organizationId },
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    take: limit + 1,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    include: { destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } } },
  });
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null };
}

export async function getContent(userId: string, organizationId: string, contentId: string) {
  await requireContentAccess(userId, organizationId, "VIEW_CONTENT");
  const content = await prisma.content.findFirst({
    where: { id: contentId, organizationId },
    include: {
      destinations: { include: { platformAccount: { select: { id: true, platform: true, displayName: true } } } },
      versions: { orderBy: { version: "desc" } },
      publishingJobs: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!content) throw new AppError(404, "CONTENT_NOT_FOUND", "The content item was not found");
  return content;
}
