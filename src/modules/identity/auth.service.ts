import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { prisma } from "../../database/prisma.js";
import { AppError } from "../../Utils/errors.js";
import { sendOneTimeCode } from "./email.service.js";
import { hashPassword, verifyPassword } from "./password.service.js";
import { createSession, rotateRefreshToken, type AuthTokens } from "./token.service.js";
import { assertInvitationAllowsSignup, hashInvitationToken } from "../organizations/invitation-token.js";
import { describeMembershipAccess } from "../organizations/access-policy.js";

type ChallengeKind = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

function codeHash(userId: string, kind: ChallengeKind, code: string): string {
  return createHmac("sha256", env.OTP_HASHING_SECRET)
    .update(`${userId}:${kind}:${code}`)
    .digest("hex");
}

function createOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

async function createChallenge(userId: string, kind: ChallengeKind): Promise<{ id: string; code: string } | null> {
  const now = new Date();
  const code = createOtp();
  const expiresAt = new Date(now.getTime() + env.EMAIL_OTP_TTL_MINUTES * 60_000);
  const cooldownUntil = new Date(now.getTime() + env.EMAIL_OTP_RESEND_COOLDOWN_SECONDS * 1_000);
  try {
    const created = await prisma.$transaction(async (tx) => {
      const latest = await tx.oneTimeChallenge.findFirst({
        where: { userId, type: kind, consumedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
      });
      if (latest && latest.cooldownUntil > now) return false;
      await tx.oneTimeChallenge.updateMany({
        where: { userId, type: kind, consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.oneTimeChallenge.create({
        data: { userId, type: kind, codeHash: codeHash(userId, kind, code), expiresAt, cooldownUntil },
      });
      return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    const active = created ? await prisma.oneTimeChallenge.findFirst({
      where: { userId, type: kind, consumedAt: null, codeHash: codeHash(userId, kind, code) },
      select: { id: true },
    }) : null;
    return active ? { id: active.id, code } : null;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return null;
    throw error;
  }
}

async function deliverChallenge(
  user: { id: string; email: string | null; displayName: string },
  kind: ChallengeKind,
  recipientEmail = user.email,
): Promise<boolean> {
  if (!recipientEmail) throw new AppError(400, "EMAIL_REQUIRED", "Add an email address before requesting verification");
  const challenge = await createChallenge(user.id, kind);
  if (!challenge) return false;
  try {
    await sendOneTimeCode({
      to: recipientEmail,
      displayName: user.displayName,
      purpose: kind === "EMAIL_VERIFICATION" ? "Verify your email" : "Reset your password",
      code: challenge.code,
      expiresInMinutes: env.EMAIL_OTP_TTL_MINUTES,
    });
  } catch (error) {
    await prisma.oneTimeChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    throw error;
  }
  return true;
}

async function consumeChallenge(input: {
  userId: string;
  kind: ChallengeKind;
  code: string;
  newPasswordHash?: string;
}): Promise<void> {
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const challenge = await tx.oneTimeChallenge.findFirst({
      where: { userId: input.userId, type: input.kind, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (!challenge || challenge.expiresAt <= now || challenge.attempts >= env.EMAIL_OTP_MAX_ATTEMPTS) {
      if (challenge && !challenge.consumedAt && challenge.attempts >= env.EMAIL_OTP_MAX_ATTEMPTS) {
        await tx.oneTimeChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } });
      }
      return "invalid" as const;
    }

    const suppliedHash = codeHash(input.userId, input.kind, input.code);
    const expectedHash = Buffer.from(challenge.codeHash, "hex");
    const supplied = Buffer.from(suppliedHash, "hex");
    const isCorrect = expectedHash.length === supplied.length && timingSafeEqual(expectedHash, supplied);
    if (!isCorrect) {
      await tx.oneTimeChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, attempts: { lt: env.EMAIL_OTP_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      return "invalid" as const;
    }

    const consumed = await tx.oneTimeChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, attempts: { lt: env.EMAIL_OTP_MAX_ATTEMPTS } },
      data: { consumedAt: now },
    });
    if (consumed.count !== 1) return "invalid" as const;

    if (input.kind === "EMAIL_VERIFICATION") {
      await tx.user.update({ where: { id: input.userId }, data: { emailVerifiedAt: now } });
    } else {
      if (!input.newPasswordHash) throw new Error("New password hash is required");
      await tx.user.update({ where: { id: input.userId }, data: { passwordHash: input.newPasswordHash } });
      await tx.session.updateMany({
        where: { userId: input.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    return "ok" as const;
  });

  if (result !== "ok") {
    throw new AppError(400, "INVALID_OR_EXPIRED_CODE", "The code is invalid or expired");
  }
}

function publicUser(user: { id: string; email: string | null; displayName: string; emailVerifiedAt: Date | null; isPlatformAdmin?: boolean; mustChangePassword?: boolean }) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    emailVerified: user.emailVerifiedAt !== null,
    isPlatformAdmin: user.isPlatformAdmin ?? false,
    mustChangePassword: user.mustChangePassword ?? false,
  };
}

function authResponse(user: Parameters<typeof publicUser>[0], tokens: AuthTokens) {
  return { user: publicUser(user), ...tokens };
}

export async function signUp(input: {
  email: string;
  password: string;
  displayName: string;
  organizationName?: string | undefined;
  invitationToken?: string | undefined;
}, correlationId?: string): Promise<{ result: ReturnType<typeof authResponse>; verificationEmailSent: boolean }> {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();
  const organizationId = randomUUID();
  const invitationToken = input.invitationToken;

  try {
    if (invitationToken) {
      const { user, tokens } = await prisma.$transaction(async (tx) => {
        const now = new Date();
        const invitation = await tx.organizationInvitation.findUnique({
          where: { tokenHash: hashInvitationToken(invitationToken) },
        });
        if (!invitation) {
          throw new AppError(404, "INVITATION_NOT_FOUND", "Invitation not found");
        }
        assertInvitationAllowsSignup(invitation, email, now);

        const user = await tx.user.create({
          data: {
            id: userId,
            email,
            passwordHash,
            displayName: input.displayName.trim(),
            emailVerifiedAt: now,
          },
          select: { id: true, email: true, displayName: true, emailVerifiedAt: true, isPlatformAdmin: true, mustChangePassword: true },
        });
        await tx.membership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: user.id,
            role: invitation.role,
            status: "ACTIVE",
          },
        });
        const accepted = await tx.organizationInvitation.updateMany({
          where: { id: invitation.id, status: "PENDING", expiresAt: { gt: now } },
          data: { status: "ACCEPTED", acceptedUserId: user.id, acceptedAt: now },
        });
        if (accepted.count !== 1) {
          throw new AppError(409, "INVITATION_NOT_PENDING", "This invitation is no longer pending");
        }
        await tx.auditLog.create({
          data: {
            organizationId: invitation.organizationId,
            actorUserId: user.id,
            action: "invitation.accepted",
            resourceType: "organization_invitation",
            resourceId: invitation.id,
            metadata: { role: invitation.role, acceptedDuringSignup: true },
            ...(correlationId ? { correlationId } : {}),
          },
        });
        const tokens = await createSession(user.id, tx);
        return { user, tokens };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { result: authResponse(user, tokens), verificationEmailSent: false };
    }

    const user = await prisma.user.create({
      data: {
        id: userId,
        email,
        passwordHash,
        displayName: input.displayName.trim(),
        ownedOrganizations: {
          create: {
            id: organizationId,
            name: input.organizationName?.trim() || input.displayName.trim(),
            memberships: { create: { userId, role: "OWNER" } },
          },
        },
      },
      select: { id: true, email: true, displayName: true, emailVerifiedAt: true, isPlatformAdmin: true, mustChangePassword: true },
    });
    const tokens = await createSession(user.id);
    let verificationEmailSent = false;
    try {
      verificationEmailSent = await deliverChallenge(user, "EMAIL_VERIFICATION");
    } catch (error) {
      // Keep account creation available; the user can retry delivery using the resend endpoint.
      console.error({
        event: "email_verification_delivery_failed",
        userId: user.id,
        errorCode: error instanceof AppError ? error.code : "UNKNOWN",
      });
      verificationEmailSent = false;
    }
    return { result: authResponse(user, tokens), verificationEmailSent };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
    }
    throw error;
  }
}

export async function logIn(emailInput: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email: emailInput.trim().toLowerCase() } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }
  return authResponse(user, await createSession(user.id));
}

export async function refresh(refreshToken: string) {
  const tokens = await rotateRefreshToken(refreshToken);
  if (!tokens) throw new AppError(401, "INVALID_REFRESH_TOKEN", "The refresh token is invalid or expired");
  return tokens;
}

export async function resendEmailVerification(emailInput: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: emailInput.trim().toLowerCase() },
    select: { id: true, email: true, displayName: true, emailVerifiedAt: true, isPlatformAdmin: true, mustChangePassword: true },
  });
  if (!user || !user.email || user.emailVerifiedAt) return;
  await deliverChallenge(user, "EMAIL_VERIFICATION");
}

export async function setAccountEmail(userId: string, emailInput: string): Promise<{
  email: string;
  verificationEmailSent: boolean;
}> {
  const email = emailInput.trim().toLowerCase();
  let user: { id: string; email: string | null; displayName: string };

  try {
    user = await prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, emailVerifiedAt: true },
      });
      if (!current) throw new AppError(404, "USER_NOT_FOUND", "Authenticated user not found");
      if (current.emailVerifiedAt) {
        throw new AppError(409, "EMAIL_ALREADY_VERIFIED", "A verified email address is already associated with this account");
      }

      const updated = await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { email, emailVerifiedAt: null },
      });
      if (updated.count !== 1) {
        throw new AppError(409, "EMAIL_ALREADY_VERIFIED", "A verified email address is already associated with this account");
      }
      await tx.oneTimeChallenge.updateMany({
        where: { userId, type: "EMAIL_VERIFICATION", consumedAt: null },
        data: { consumedAt: new Date() },
      });
      const updatedUser = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, displayName: true },
      });
      if (!updatedUser) throw new AppError(404, "USER_NOT_FOUND", "Authenticated user not found");
      return updatedUser;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
    }
    throw error;
  }

  const verificationEmailSent = await deliverChallenge(user, "EMAIL_VERIFICATION");
  return { email, verificationEmailSent };
}

export async function verifyEmail(emailInput: string, code: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email: emailInput.trim().toLowerCase() }, select: { id: true } });
  if (!user) throw new AppError(400, "INVALID_OR_EXPIRED_CODE", "The code is invalid or expired");
  await consumeChallenge({ userId: user.id, kind: "EMAIL_VERIFICATION", code });
}

export async function requestPasswordReset(emailInput: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: emailInput.trim().toLowerCase() },
    select: { id: true, email: true, displayName: true },
  });
  if (!user?.email) return;
  await deliverChallenge(user, "PASSWORD_RESET");
}

export async function resetPassword(emailInput: string, code: string, newPassword: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email: emailInput.trim().toLowerCase() }, select: { id: true } });
  if (!user) throw new AppError(400, "INVALID_OR_EXPIRED_CODE", "The code is invalid or expired");
  const newPasswordHash = await hashPassword(newPassword);
  await consumeChallenge({ userId: user.id, kind: "PASSWORD_RESET", code, newPasswordHash });
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      displayName: true,
      emailVerifiedAt: true,
      isPlatformAdmin: true,
      mustChangePassword: true,
      memberships: {
        where: { status: "ACTIVE" },
        select: {
          id: true,
          role: true,
          permissions: true,
          categoryRoles: true,
          userId: true,
          organization: { select: { id: true, name: true, timezone: true, ownerUserId: true } },
        },
      },
    },
  });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "The user no longer exists");
  return {
    ...publicUser(user),
    organizations: user.memberships.map(({ id: membershipId, role, permissions, categoryRoles, userId: memberUserId, organization }) => ({
      id: organization.id,
      name: organization.name,
      timezone: organization.timezone,
      membershipId,
      role,
      membership: describeMembershipAccess({ membershipRole: role, isOrganizationOwner: organization.ownerUserId === userId, permissions, categoryRoles }, membershipId, organization.id, memberUserId),
    })),
  };
}

export async function updateProfile(userId: string, displayName: string) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: { displayName: displayName.trim() },
    select: { id: true, email: true, displayName: true, emailVerifiedAt: true, isPlatformAdmin: true, mustChangePassword: true },
  });
  return publicUser(user);
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError(400, "CURRENT_PASSWORD_INVALID", "Current password is incorrect");
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false } }),
    prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
}
