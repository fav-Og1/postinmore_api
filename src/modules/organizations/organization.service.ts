import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember, requireRole } from "../../Middlewares/organization-context.js";
import { env } from "../../config/env.js";
import { assertOrganizationMemberCapacity, isPaidEntitlementActive } from "../billing/billing.service.js";
import { sendOrganizationInvitation } from "../identity/email.service.js";
import { canTransferOwnership, canRevokeMembership, hasOneAccountPerPlatform, describeMembershipAccess } from "./access-policy.js";
import { hashInvitationToken } from "./invitation-token.js";
import { lockMemberPlatformSlot } from "../platforms/member-connection.service.js";

function validateTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw new AppError(400, "INVALID_TIMEZONE", "Timezone must be a valid IANA timezone");
  }
}

export async function listOrganizations(userId: string) {
  const memberships = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE" },
    orderBy: { joinedAt: "asc" },
    select: {
      id: true,
      role: true,
      permissions: true,
      categoryRoles: true,
      userId: true,
      organization: { select: { id: true, name: true, timezone: true, createdAt: true, ownerUserId: true } },
    },
  });
  return memberships.map(({ id: membershipId, role, permissions, categoryRoles, userId: memberUserId, organization }) => ({
    id: organization.id,
    name: organization.name,
    timezone: organization.timezone,
    createdAt: organization.createdAt,
    membershipId,
    role,
    membership: describeMembershipAccess({ membershipRole: role, isOrganizationOwner: organization.ownerUserId === userId, permissions, categoryRoles }, membershipId, organization.id, memberUserId),
  }));
}

export async function createOrganization(
  actorUserId: string,
  input: { name: string; timezone: string },
  correlationId: string,
) {
  validateTimezone(input.timezone);
  const organizationId = randomUUID();
  return prisma.$transaction(async (tx) => {
    const owned = await tx.organization.findMany({ where: { ownerUserId: actorUserId }, select: { id: true } });
    const subscriptions = owned.length ? await tx.organizationSubscription.findMany({ where: { organizationId: { in: owned.map(({ id }) => id) } }, select: { organizationId: true, status: true, graceEndsAt: true, currentPeriodEnd: true } }) : [];
    const subscriptionsByOrganization = new Map(subscriptions.map((subscription) => [subscription.organizationId, subscription]));
    if (owned.some(({ id }) => {
      const subscription = subscriptionsByOrganization.get(id);
      return !subscription || !isPaidEntitlementActive(subscription.status, subscription.graceEndsAt, new Date(), subscription.currentPeriodEnd);
    })) {
      throw new AppError(402, "PAID_SUBSCRIPTION_REQUIRED_FOR_ORGANIZATION", "Subscribe to your existing organization before creating another organization");
    }
    const organization = await tx.organization.create({
      data: {
        id: organizationId,
        name: input.name.trim(),
        timezone: input.timezone,
        ownerUserId: actorUserId,
        memberships: { create: { userId: actorUserId, role: "OWNER" } },
      },
      select: { id: true, name: true, timezone: true, ownerUserId: true, createdAt: true },
    });
    await tx.organizationSubscription.create({ data: { organizationId, tier: "FREE", status: "FREE", currency: env.BILLING_DEFAULT_CURRENCY } });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "organization.created",
        resourceType: "organization",
        resourceId: organizationId,
        metadata: { name: organization.name, timezone: organization.timezone },
        correlationId,
      },
    });
    return { id: organization.id, name: organization.name, timezone: organization.timezone, createdAt: organization.createdAt };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getOrganization(userId: string, organizationId: string) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const grants = await prisma.membership.findUnique({ where: { id: membership.id }, include: { permissions: true, categoryRoles: true } });
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, timezone: true, createdAt: true },
  });
  if (!organization) throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Organization not found");
  if (!grants) throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
  const access = describeMembershipAccess({ membershipRole: membership.role, isOrganizationOwner: membership.organization.ownerUserId === userId, permissions: grants.permissions, categoryRoles: grants.categoryRoles }, membership.id, organizationId, userId);
  return { ...organization, membershipId: membership.id, role: membership.role, membership: access };
}

export async function updateOrganization(
  actorUserId: string,
  organizationId: string,
  input: { name?: string | undefined; timezone?: string | undefined },
  correlationId: string,
) {
  if (input.timezone) validateTimezone(input.timezone);
  return prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!membership || membership.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(membership, actorUserId, ["OWNER"]);

    const before = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, timezone: true } });
    if (!before) throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Organization not found");
    const organization = await tx.organization.update({
      where: { id: organizationId },
      data: {
        ...(input.name === undefined ? {} : { name: input.name.trim() }),
        ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
      },
      select: { id: true, name: true, timezone: true, createdAt: true },
    });
    const metadata: Prisma.InputJsonObject = {
      before: { name: before.name, timezone: before.timezone },
      after: { name: organization.name, timezone: organization.timezone },
    };
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "organization.updated",
        resourceType: "organization",
        resourceId: organizationId,
        metadata,
        correlationId,
      },
    });
    return organization;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listOrganizationMembers(userId: string, organizationId: string, cursor?: string, limit = 25) {
  await requireOrganizationMember(userId, organizationId);
  const where = { organizationId, status: "ACTIVE" as const };
  const [rows, total] = await Promise.all([prisma.membership.findMany({
    where: { organizationId, status: "ACTIVE" },
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    take: limit + 1,
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      role: true,
      joinedAt: true,
      user: { select: { id: true, email: true, displayName: true, emailVerifiedAt: true } },
    },
  }), prisma.membership.count({ where })]);
  const hasMore = rows.length > limit;
  const memberships = rows.slice(0, limit);
  const members = memberships.map(({ user, ...membership }) => {
    const { emailVerifiedAt, ...safeUser } = user;
    return { ...membership, user: { ...safeUser, emailVerified: emailVerifiedAt !== null } };
  });
  return { members, total, nextCursor: hasMore ? memberships.at(-1)?.id ?? null : null };
}

export async function updateMemberAccess(
  actorUserId: string,
  organizationId: string,
  membershipId: string,
  input: {
    permissions: Array<{ permission: import("../../generated/prisma/client.js").OrganizationPermission; category: import("../../generated/prisma/client.js").PublishingCategory }>;
    categoryRoles: Array<{ role: import("../../generated/prisma/client.js").CategoryRoleType; category: import("../../generated/prisma/client.js").PublishingCategory }>;
  },
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    const target = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: "ACTIVE" },
      select: { id: true, role: true, userId: true },
    });
    if (!target) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Active organization membership not found");
    if (target.role === "OWNER") throw new AppError(400, "OWNER_ACCESS_IMMUTABLE", "The organization owner's access cannot be changed here");

    await tx.membershipPermission.deleteMany({ where: { organizationId, membershipId } });
    await tx.membershipCategoryRole.deleteMany({ where: { organizationId, membershipId } });
    if (input.permissions.length) {
      await tx.membershipPermission.createMany({ data: input.permissions.map((item) => ({ ...item, organizationId, membershipId, grantedByUserId: actorUserId })) });
    }
    if (input.categoryRoles.length) {
      await tx.membershipCategoryRole.createMany({ data: input.categoryRoles.map((item) => ({ ...item, organizationId, membershipId, grantedByUserId: actorUserId })) });
    }
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "membership.access_updated",
        resourceType: "membership",
        resourceId: membershipId,
        metadata: { targetUserId: target.userId, permissions: input.permissions, categoryRoles: input.categoryRoles },
        correlationId,
      },
    });
    return { membershipId, permissions: input.permissions, categoryRoles: input.categoryRoles };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createOrganizationInvitation(
  actorUserId: string,
  organizationId: string,
  emailInput: string,
  role: "ADMIN" | "MEMBER",
  correlationId: string,
) {
  const email = emailInput.trim().toLowerCase();
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: {
        organization: { select: { id: true, name: true, ownerUserId: true } },
        user: { select: { displayName: true } },
      },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    await tx.organizationInvitation.updateMany({
      where: { organizationId, email, status: "PENDING", expiresAt: { lte: new Date() } },
      data: { status: "EXPIRED" },
    });

    const existingUser = await tx.user.findUnique({ where: { email } });
    if (existingUser) {
      const membership = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId: existingUser.id } },
      });
      if (membership?.status === "ACTIVE") {
        throw new AppError(409, "ALREADY_MEMBER", "This user is already an active member");
      }
    }

    const existing = await tx.organizationInvitation.findFirst({
      where: { organizationId, email, status: "PENDING", expiresAt: { gt: new Date() } },
    });
    if (existing) throw new AppError(409, "INVITATION_ALREADY_PENDING", "A pending invitation already exists for this email");
    await assertOrganizationMemberCapacity(tx, organizationId, 1, true);

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await tx.organizationInvitation.create({
      data: {
        organizationId,
        email,
        role,
        tokenHash: hashInvitationToken(token),
        invitedByUserId: actorUserId,
        expiresAt,
      },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "invitation.created",
        resourceType: "organization_invitation",
        resourceId: invitation.id,
        metadata: { email, role },
        correlationId,
      },
    });

    const inviteUrl = `${env.APP_BASE_URL.replace(/\/$/, "")}/accept-invitation?token=${encodeURIComponent(token)}`;
    await sendOrganizationInvitation({
      to: email,
      organizationName: actor.organization.name,
      invitedByName: actor.user.displayName,
      inviteUrl,
      expiresInHours: 168,
    });
    return { ...invitation, token };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listOrganizationInvitations(
  actorUserId: string,
  organizationId: string,
) {
  const membership = await requireOrganizationMember(actorUserId, organizationId);
  requireRole(membership, actorUserId, ["OWNER", "ADMIN"]);
  return prisma.organizationInvitation.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
      expiresAt: true,
      acceptedAt: true,
      cancelledAt: true,
      createdAt: true,
    },
  });
}

export async function listPendingOrganizationInvitations(actorUserId: string) {
  const user = await prisma.user.findUnique({
    where: { id: actorUserId },
    select: { email: true, emailVerifiedAt: true },
  });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "Authenticated user not found");
  if (!user.email || !user.emailVerifiedAt) return [];

  const now = new Date();
  await prisma.organizationInvitation.updateMany({
    where: {
      email: user.email.toLowerCase(),
      status: "PENDING",
      expiresAt: { lte: now },
    },
    data: { status: "EXPIRED" },
  });

  return prisma.organizationInvitation.findMany({
    where: {
      email: user.email.toLowerCase(),
      status: "PENDING",
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      organizationId: true,
      role: true,
      expiresAt: true,
      createdAt: true,
      organization: {
        select: { id: true, name: true, timezone: true },
      },
      invitedBy: {
        select: { id: true, displayName: true },
      },
    },
  }).then((invitations) => invitations.map((invitation) => ({
    id: invitation.id,
    organizationId: invitation.organizationId,
    organizationName: invitation.organization.name,
    organizationTimezone: invitation.organization.timezone,
    role: invitation.role,
    invitedBy: invitation.invitedBy,
    expiresAt: invitation.expiresAt,
    createdAt: invitation.createdAt,
  })));
}

export async function cancelOrganizationInvitation(
  actorUserId: string,
  organizationId: string,
  invitationId: string,
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    const invitation = await tx.organizationInvitation.findFirst({
      where: { id: invitationId, organizationId },
    });
    if (!invitation) throw new AppError(404, "INVITATION_NOT_FOUND", "Invitation not found");
    if (invitation.status !== "PENDING") throw new AppError(409, "INVITATION_NOT_PENDING", "Only pending invitations can be cancelled");

    await tx.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "invitation.cancelled",
        resourceType: "organization_invitation",
        resourceId: invitation.id,
        metadata: { email: invitation.email },
        correlationId,
      },
    });
    return { id: invitation.id, status: "CANCELLED" };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function acceptOrganizationInvitation(
  actorUserId: string,
  token: string,
  correlationId: string,
) {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: actorUserId } });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Authenticated user not found");
    if (!user.email || !user.emailVerifiedAt) {
      throw new AppError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify an email address before accepting an invitation");
    }

    const invitation = await tx.organizationInvitation.findUnique({
      where: { tokenHash: hashInvitationToken(token) },
    });
    if (!invitation) throw new AppError(404, "INVITATION_NOT_FOUND", "Invitation not found");
    if (invitation.status !== "PENDING") throw new AppError(409, "INVITATION_NOT_PENDING", "This invitation is no longer pending");
    if (invitation.expiresAt <= now) {
      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: "EXPIRED" },
      });
      throw new AppError(410, "INVITATION_EXPIRED", "This invitation has expired");
    }
    if (invitation.email !== user.email.toLowerCase()) {
      throw new AppError(403, "INVITATION_EMAIL_MISMATCH", "This invitation belongs to a different email address");
    }

    const existing = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId: actorUserId } },
    });
    if (existing?.status === "ACTIVE") {
      throw new AppError(409, "ALREADY_MEMBER", "You are already an active member");
    }
    await assertOrganizationMemberCapacity(tx, invitation.organizationId, 1);
    if (existing) {
      await tx.membership.update({
        where: { id: existing.id },
        data: { role: invitation.role, status: "ACTIVE" },
      });
    } else {
      await tx.membership.create({
        data: {
          organizationId: invitation.organizationId,
          userId: actorUserId,
          role: invitation.role,
          status: "ACTIVE",
        },
      });
    }
    await tx.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: "ACCEPTED", acceptedUserId: actorUserId, acceptedAt: now },
    });
    await tx.auditLog.create({
      data: {
        organizationId: invitation.organizationId,
        actorUserId,
        action: "invitation.accepted",
        resourceType: "organization_invitation",
        resourceId: invitation.id,
        metadata: { role: invitation.role },
        correlationId,
      },
    });
    return { organizationId: invitation.organizationId, role: invitation.role };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function acceptOrganizationInvitationById(
  actorUserId: string,
  invitationId: string,
  correlationId: string,
) {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: actorUserId } });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Authenticated user not found");
    if (!user.email || !user.emailVerifiedAt) {
      throw new AppError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify an email address before accepting an invitation");
    }

    const invitation = await tx.organizationInvitation.findUnique({
      where: { id: invitationId },
    });
    if (!invitation) throw new AppError(404, "INVITATION_NOT_FOUND", "Invitation not found");
    if (invitation.status !== "PENDING") throw new AppError(409, "INVITATION_NOT_PENDING", "This invitation is no longer pending");
    if (invitation.expiresAt <= now) {
      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: "EXPIRED" },
      });
      throw new AppError(410, "INVITATION_EXPIRED", "This invitation has expired");
    }
    if (invitation.email !== user.email.toLowerCase()) {
      throw new AppError(403, "INVITATION_EMAIL_MISMATCH", "This invitation belongs to a different email address");
    }

    const existing = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId: actorUserId } },
    });
    if (existing?.status === "ACTIVE") {
      throw new AppError(409, "ALREADY_MEMBER", "You are already an active member");
    }
    await assertOrganizationMemberCapacity(tx, invitation.organizationId, 1);
    if (existing) {
      await tx.membership.update({
        where: { id: existing.id },
        data: { role: invitation.role, status: "ACTIVE" },
      });
    } else {
      await tx.membership.create({
        data: {
          organizationId: invitation.organizationId,
          userId: actorUserId,
          role: invitation.role,
          status: "ACTIVE",
        },
      });
    }
    await tx.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: "ACCEPTED", acceptedUserId: actorUserId, acceptedAt: now },
    });
    await tx.auditLog.create({
      data: {
        organizationId: invitation.organizationId,
        actorUserId,
        action: "invitation.accepted",
        resourceType: "organization_invitation",
        resourceId: invitation.id,
        metadata: { role: invitation.role },
        correlationId,
      },
    });
    return { organizationId: invitation.organizationId, role: invitation.role };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createPlatformAccount(
  actorUserId: string,
  organizationId: string,
  input: {
    platform: import("../../generated/prisma/client.js").ExternalPlatform;
    externalAccountId: string;
    displayName: string;
  },
  correlationId: string,
) {
  if (input.platform === "FACEBOOK" || input.platform === "INSTAGRAM") {
    throw new AppError(409, "PROVIDER_CONNECTION_REQUIRED", "Connect Facebook and Instagram through the managed provider connection flow");
  }
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    const slot = await tx.memberPlatformConnection.findUnique({
      where: { organizationId_userId_platform: { organizationId, userId: actorUserId, platform: input.platform } },
    });
    if (slot) {
      const selected = await tx.platformAccount.findUnique({ where: { organizationId_id: { organizationId, id: slot.platformAccountId } }, select: { externalAccountId: true } });
      if (selected?.externalAccountId !== input.externalAccountId) throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "You already connected a different account for this platform in this organization");
    }

    const existing = await tx.platformAccount.findUnique({
      where: {
        organizationId_platform_externalAccountId: {
          organizationId,
          platform: input.platform,
          externalAccountId: input.externalAccountId,
        },
      },
      select: { id: true, platform: true, externalAccountId: true, displayName: true, status: true, createdAt: true },
    });
    if (existing?.status === "DISCONNECTED") throw new AppError(409, "PLATFORM_ACCOUNT_DISCONNECTED", "Reconnect this platform account through its provider connection flow");
    const account = existing ?? await tx.platformAccount.create({
      data: {
        organizationId,
        platform: input.platform,
        externalAccountId: input.externalAccountId,
        displayName: input.displayName,
      },
      select: { id: true, platform: true, externalAccountId: true, displayName: true, status: true, createdAt: true },
    });
    await lockMemberPlatformSlot(tx, { organizationId, userId: actorUserId, platform: input.platform, platformAccountId: account.id });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "platform_account.registered",
        resourceType: "platform_account",
        resourceId: account.id,
        metadata: { platform: account.platform, externalAccountId: account.externalAccountId, displayName: account.displayName, memberBindingCreated: !slot },
        correlationId,
      },
    });
    return account;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listPlatformAccounts(actorUserId: string, organizationId: string) {
  const membership = await requireOrganizationMember(actorUserId, organizationId);
  if (membership.organization.ownerUserId !== actorUserId && membership.role !== "ADMIN") {
    const [slots, assignments] = await Promise.all([
      prisma.memberPlatformConnection.findMany({ where: { organizationId, userId: actorUserId }, select: { platformAccountId: true } }),
      prisma.destinationAssignment.findMany({ where: { organizationId, membershipId: membership.id }, select: { platformAccountId: true } }),
    ]);
    const ids = [...new Set([...slots, ...assignments].map((row) => row.platformAccountId))];
    return prisma.platformAccount.findMany({ where: { organizationId, status: "ACTIVE", id: { in: ids } }, orderBy: [{ platform: "asc" }, { displayName: "asc" }], select: { id: true, platform: true, externalAccountId: true, displayName: true, status: true, createdAt: true } });
  }
  return prisma.platformAccount.findMany({
    where: { organizationId, status: "ACTIVE" },
    orderBy: [{ platform: "asc" }, { displayName: "asc" }],
    select: { id: true, platform: true, externalAccountId: true, displayName: true, status: true, createdAt: true },
  });
}

export async function replaceDestinationAssignments(
  actorUserId: string,
  organizationId: string,
  membershipId: string,
  platformAccountIds: string[],
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    const target = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: "ACTIVE" },
      select: { id: true, role: true, userId: true },
    });
    if (!target) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Active organization membership not found");
    const uniqueIds = [...new Set(platformAccountIds)];
    const accounts = uniqueIds.length
      ? await tx.platformAccount.findMany({
          where: { id: { in: uniqueIds }, organizationId, status: "ACTIVE" },
        })
      : [];
    if (accounts.length !== uniqueIds.length) {
      throw new AppError(400, "INVALID_PLATFORM_ACCOUNT", "One or more platform accounts are not active in this organization");
    }

    const lockedSlots = await tx.memberPlatformConnection.findMany({ where: { organizationId, userId: target.userId, platform: { in: accounts.map((account) => account.platform) } }, select: { platform: true, platformAccountId: true } });
    if (accounts.some((account) => lockedSlots.some((slot) => slot.platform === account.platform && slot.platformAccountId !== account.id))) {
      throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "A member's connected account for this platform cannot be reassigned");
    }

    if (!hasOneAccountPerPlatform(accounts)) {
      throw new AppError(400, "ONE_ACCOUNT_PER_PLATFORM", "Only one account per platform can be assigned to a member");
    }

    const conflicting = await tx.destinationAssignment.findMany({
      where: {
        organizationId,
        platformAccountId: { in: uniqueIds },
        membershipId: { not: membershipId },
      },
      select: { platformAccountId: true },
    });
    if (conflicting.length) {
      throw new AppError(409, "DESTINATION_ALREADY_ASSIGNED", "An external account is already assigned to another member");
    }

    await tx.destinationAssignment.deleteMany({ where: { organizationId, membershipId } });
    if (accounts.length) {
      await tx.destinationAssignment.createMany({
        data: accounts.map((account) => ({
          organizationId,
          membershipId,
          platformAccountId: account.id,
          platform: account.platform,
          assignedByUserId: actorUserId,
        })),
      });
    }
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "membership.destinations_replaced",
        resourceType: "membership",
        resourceId: membershipId,
        metadata: {
          targetUserId: target.userId,
          platformAccountIds: accounts.map((account) => account.id),
        },
        correlationId,
      },
    });
    return {
      membershipId,
      assignments: accounts.map((account) => ({
        platformAccountId: account.id,
        platform: account.platform,
        externalAccountId: account.externalAccountId,
        displayName: account.displayName,
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function listDestinationAssignments(
  actorUserId: string,
  organizationId: string,
  membershipId: string,
) {
  await requireOrganizationMember(actorUserId, organizationId);
  const target = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true },
  });
  if (!target) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Organization membership not found");
  return prisma.destinationAssignment.findMany({
    where: { organizationId, membershipId },
    orderBy: { platform: "asc" },
    select: {
      id: true,
      platform: true,
      platformAccountId: true,
      createdAt: true,
      platformAccount: { select: { externalAccountId: true, displayName: true, status: true } },
    },
  });
}

export async function revokeOrganizationMembership(
  actorUserId: string,
  organizationId: string,
  membershipId: string,
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    const target = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: { in: ["ACTIVE", "SUSPENDED"] } },
      select: { id: true, role: true, userId: true },
    });
    if (!target) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Active organization membership not found");
    if (target.role === "OWNER") throw new AppError(400, "OWNER_CANNOT_BE_REVOKED", "Transfer ownership before revoking the owner");
    if (!canRevokeMembership(actor.role, target.role)) {
      throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "Only the owner can revoke an administrator");
    }

    await tx.destinationAssignment.deleteMany({ where: { organizationId, membershipId } });
    await tx.membershipPermission.deleteMany({ where: { organizationId, membershipId } });
    await tx.membershipCategoryRole.deleteMany({ where: { organizationId, membershipId } });
    await tx.membership.update({
      where: { id: target.id },
      data: { role: "MEMBER", status: "REVOKED", updatedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "membership.revoked",
        resourceType: "membership",
        resourceId: membershipId,
        metadata: { targetUserId: target.userId, previousRole: target.role },
        correlationId,
      },
    });
    return { membershipId, status: "REVOKED" };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function transferOrganizationOwnership(
  actorUserId: string,
  organizationId: string,
  membershipId: string,
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { id: true, ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") {
      throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    }
    requireRole(actor, actorUserId, ["OWNER"]);

    const target = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: "ACTIVE" },
      select: { id: true, role: true, userId: true },
    });
    if (!target) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Active organization membership not found");
    if (!canTransferOwnership(actor.role, target.role)) {
      throw new AppError(target.role === "OWNER" ? 409 : 403,
        target.role === "OWNER" ? "ALREADY_OWNER" : "ORGANIZATION_PERMISSION_DENIED",
        target.role === "OWNER" ? "This member is already the owner" : "Only the owner can transfer ownership");
    }

    const oldOwner = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
    });
    if (!oldOwner) throw new AppError(404, "MEMBERSHIP_NOT_FOUND", "Current owner membership not found");

    await tx.membershipPermission.deleteMany({ where: { organizationId, membershipId: oldOwner.id } });
    await tx.membershipCategoryRole.deleteMany({ where: { organizationId, membershipId: oldOwner.id } });
    await tx.membership.update({
      where: { id: oldOwner.id },
      data: { role: "MEMBER", updatedAt: new Date() },
    });
    await tx.membership.update({
      where: { id: target.id },
      data: { role: "OWNER", updatedAt: new Date() },
    });
    await tx.organization.update({
      where: { id: organizationId },
      data: { ownerUserId: target.userId },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "organization.ownership_transferred",
        resourceType: "organization",
        resourceId: organizationId,
        metadata: { previousOwnerUserId: actorUserId, newOwnerUserId: target.userId, newOwnerMembershipId: target.id },
        correlationId,
      },
    });
    return { ownerUserId: target.userId, membershipId: target.id };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
