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
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

function setAuthCookies(reply: FastifyReply, tokens: { accessToken: string; refreshToken: string; expiresInSeconds: number }) {
  reply.setCookie("access_token", tokens.accessToken, cookieOptions(tokens.expiresInSeconds));
  reply.setCookie("refresh_token", tokens.refreshToken, cookieOptions(30 * 24 * 60 * 60));
}

function clearAuthCookies(reply: FastifyReply) {
  reply.clearCookie("access_token", { path: "/" });
  reply.clearCookie("refresh_token", { path: "/" });
}

export async function signupController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    email: emailSchema,
    password: passwordSchema,
    displayName: z.string().trim().min(1).max(120),
    organizationName: z.string().trim().min(1).max(160).optional(),
  }).strict(), request.body);
  const { result, verificationEmailSent } = await signUp(body);
  setAuthCookies(reply, result);
  return reply.code(201).send({ verificationEmailSent });
}

export async function loginController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict(), request.body);
  const result = await logIn(body.email, body.password);
  setAuthCookies(reply, result);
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
