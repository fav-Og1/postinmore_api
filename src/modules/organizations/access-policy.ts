import type { CategoryRoleType, MembershipRole, OrganizationPermission, PublishingCategory } from "../../generated/prisma/client.js";

export type AccessGrant = {
  membershipRole: MembershipRole;
  isOrganizationOwner: boolean;
  permissions: Array<{ permission: OrganizationPermission; category: PublishingCategory }>;
  categoryRoles: Array<{ role: CategoryRoleType; category: PublishingCategory }>;
};

export function describeMembershipAccess(grant: AccessGrant, membershipId: string, organizationId: string, userId: string) {
  const permissions = ["VIEW_CONTENT", "CREATE_CONTENT", "EDIT_CONTENT", "DELETE_CONTENT", "SUBMIT_FOR_APPROVAL", "APPROVE_CONTENT", "REJECT_CONTENT", "PUBLISH_NOW", "SCHEDULE_PUBLISHING", "MANAGE_DESTINATIONS", "CONNECT_INTEGRATIONS", "ASSIGN_DESTINATIONS", "MANAGE_MEMBERS", "MANAGE_INVITATIONS", "MANAGE_SUBSCRIPTION", "VIEW_ANALYTICS", "VIEW_AUDIT_LOGS"] as const;
  const categories = ["SOCIAL", "COMMUNITY_MESSAGING", "PUBLISHING_PLATFORMS"] as const;
  return {
    membershipId,
    organizationId,
    userId,
    role: grant.membershipRole,
    isOwner: grant.membershipRole === "OWNER" && grant.isOrganizationOwner,
    isAdmin: grant.membershipRole === "ADMIN" || (grant.membershipRole === "OWNER" && grant.isOrganizationOwner),
    permissions: grant.permissions,
    categoryRoles: grant.categoryRoles,
    capabilities: Object.fromEntries(permissions.map((permission) => [permission, hasPermission(grant, permission)])),
    categoryCapabilities: Object.fromEntries(categories.map((category) => [category, Object.fromEntries(permissions.map((permission) => [permission, hasPermission(grant, permission, category)]))])),
  };
}

const REVIEWER_PERMISSIONS = new Set<OrganizationPermission>(["VIEW_CONTENT", "APPROVE_CONTENT", "REJECT_CONTENT"]);

export function hasPermission(
  grant: AccessGrant,
  permission: OrganizationPermission,
  category: PublishingCategory = "GLOBAL",
): boolean {
  if (grant.membershipRole === "OWNER") return grant.isOrganizationOwner;
  if (grant.membershipRole === "ADMIN") return true;

  // Active members can work with their own content by default. Organization-wide
  // visibility and publishing controls still require explicit grants.
  if (grant.membershipRole === "MEMBER" && (permission === "CREATE_CONTENT" || permission === "VIEW_CONTENT")) return true;

  if (grant.permissions.some((item) => item.permission === permission && (item.category === "GLOBAL" || item.category === category))) {
    return true;
  }

  return grant.categoryRoles.some((item) =>
    (item.category === category || item.category === "GLOBAL") &&
    (item.role === "ADMIN" || (item.role === "REVIEWER" && REVIEWER_PERMISSIONS.has(permission))),
  );
}

export function canRevokeMembership(actorRole: MembershipRole, targetRole: MembershipRole): boolean {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  return actorRole === "ADMIN" && targetRole === "MEMBER";
}

export function canTransferOwnership(actorRole: MembershipRole, targetRole: MembershipRole): boolean {
  return actorRole === "OWNER" && targetRole !== "OWNER";
}

export function hasOneAccountPerPlatform<T extends { platform: string }>(accounts: T[]): boolean {
  return new Set(accounts.map((account) => account.platform)).size === accounts.length;
}
