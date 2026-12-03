import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../Utils/errors.js";
import { parseBody } from "../Utils/validation.js";
import { requireIdentity } from "../Middlewares/authenticate.js";
import {
  changePassword,
  getCurrentUser,
  logIn,
  refresh,
  requestPasswordReset,
  resendEmailVerification,
  resetPassword,
  setAccountEmail,
  signUp,
  updateProfile,
  verifyEmail,
} from "../modules/identity/auth.service.js";
import { revokeSession } from "../modules/identity/token.service.js";
import { z } from "zod";

const emailSchema = z.string().trim().email().max(320);
const passwordSchema = z.string()
  .min(5)
  .max(128)
  .regex(/[A-Z]/, "Password must contain at least one capital letter")
  .regex(/[0-9]/, "Password must contain at least one number")
  .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character");

function cookieOptions(maxAge: number) {
  const secureFromEnv = process.env.COOKIE_SECURE?.trim().toLowerCase();
  const secure = secureFromEnv === "true"
    ? true
    : secureFromEnv === "false"
      ? false
      : process.env.NODE_ENV === "production";
  const sameSite = process.env.COOKIE_SAME_SITE === "none"
    ? "none" as const
    : process.env.COOKIE_SAME_SITE === "strict"
      ? "strict" as const
      : process.env.NODE_ENV === "production"
        ? "none" as const
        : "lax" as const;
  const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure,
    sameSite,
    ...(domain ? { domain } : {}),
    path: "/",
    maxAge,
  };
}

function setAuthCookies(reply: FastifyReply, tokens: { accessToken: string; refreshToken: string; expiresInSeconds: number }) {
  reply.setCookie("access_token", tokens.accessToken, cookieOptions(tokens.expiresInSeconds));
  reply.clearCookie("refresh_token", { path: "/" });
  reply.setCookie("refresh_token", tokens.refreshToken, {
    ...cookieOptions(30 * 24 * 60 * 60),
    path: "/v1/auth/refresh",
  });
}

function clearAuthCookies(reply: FastifyReply) {
  reply.clearCookie("access_token", { path: "/" });
  reply.clearCookie("refresh_token", { path: "/" });
  reply.clearCookie("refresh_token", { path: "/v1/auth/refresh" });
}

export async function signupController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    email: emailSchema,
    password: passwordSchema,
    displayName: z.string().trim().min(1).max(120),
    organizationName: z.string().trim().min(1).max(160).optional(),
    invitationToken: z.string().min(40).max(256).optional(),
  }).strict(), request.body);
  const { result, verificationEmailSent } = await signUp(body, request.id);
  setAuthCookies(reply, result);
  return reply.code(201).send({
    authenticated: true,
    emailVerified: result.user.emailVerified,
    verificationEmailSent,
  });
}

export async function loginController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict(), request.body);
  const result = await logIn(body.email, body.password);
  setAuthCookies(reply, result);
  request.log.info({
    event: "login_succeeded",
    cookieNames: ["access_token", "refresh_token"],
  }, "Login succeeded and authentication cookies were attached");
  return reply.send({ authenticated: true });
}

export async function refreshController(request: FastifyRequest, reply: FastifyReply) {
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
  const refreshToken = cookies?.refresh_token;
  if (!refreshToken) throw new AppError(401, "REFRESH_TOKEN_REQUIRED", "A refresh token cookie is required");
  const result = await refresh(refreshToken);
  setAuthCookies(reply, result);
  return reply.send({ refreshed: true });
}

export async function logoutController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  await revokeSession(identity.sessionId);
  clearAuthCookies(reply);
  return reply.code(204).send();
}

export async function resendVerificationController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema }).strict(), request.body);
  try {
    await resendEmailVerification(body.email);
  } catch (error) {
    request.log.warn({ err: error instanceof AppError ? error.code : "EMAIL_SEND_FAILED" }, "Verification email delivery did not complete");
  }
  return reply.code(202).send({ message: "If the account needs verification, an email will be sent shortly" });
}

export async function verifyEmailController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }).strict(), request.body);
  await verifyEmail(body.email, body.code);
  return reply.send({ emailVerified: true });
}

export async function setAccountEmailController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema }).strict(), request.body);
  const identity = await requireIdentity(request);
  const result = await setAccountEmail(identity.userId, body.email);
  return reply.code(202).send(result);
}

export async function forgotPasswordController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema }).strict(), request.body);
  try {
    await requestPasswordReset(body.email);
  } catch (error) {
    request.log.warn({ err: error instanceof AppError ? error.code : "RESET_EMAIL_SEND_FAILED" }, "Password reset email delivery did not complete");
  }
  return reply.code(202).send({ message: "If an account exists, password reset instructions will be sent shortly" });
}

export async function resetPasswordController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    email: emailSchema,
    code: z.string().regex(/^\d{6}$/),
    newPassword: passwordSchema,
  }).strict(), request.body);
  await resetPassword(body.email, body.code, body.newPassword);
  return reply.code(204).send();
}

export async function meController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send(await getCurrentUser(identity.userId));
}

export async function updateProfileController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ displayName: z.string().trim().min(1).max(120) }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await updateProfile(identity.userId, body.displayName));
}

export async function changePasswordController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  await changePassword(identity.userId, body.currentPassword, body.newPassword);
  return reply.code(204).send();
}
