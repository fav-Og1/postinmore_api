import type { FastifyPluginAsync, FastifySchema } from "fastify";
import {
  changePasswordController,
  forgotPasswordController,
  loginController,
  logoutController,
  meController,
  refreshController,
  resendVerificationController,
  resetPasswordController,
  setAccountEmailController,
  signupController,
  updateProfileController,
  verifyEmailController,
} from "../Controllers/auth.controller.js";

const bodyObject = (properties: Record<string, object>, required: string[]): FastifySchema["body"] => ({
  type: "object",
  additionalProperties: false,
  required,
  properties,
});

const commonEmail = { type: "string", format: "email", maxLength: 320 };
const code = { type: "string", pattern: "^[0-9]{6}$" };
const password = {
  type: "string",
  minLength: 5,
  maxLength: 128,
  pattern: "^(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).+$",
};
const authTag = ["auth"];

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post("/signup", {
    config: { rateLimit: { max: 5, timeWindow: 60_000 } },
    schema: {
      tags: authTag,
      summary: "Create a user or accept an organization invitation during signup",
      body: bodyObject({
        email: commonEmail,
        password,
        displayName: { type: "string", minLength: 1, maxLength: 120 },
        organizationName: { type: "string", minLength: 1, maxLength: 160 },
        invitationToken: { type: "string", minLength: 40, maxLength: 256 },
      }, ["email", "password", "displayName"]),
    },
  }, signupController);

  app.post("/login", {
    config: { rateLimit: { max: 10, timeWindow: 60_000 } },
    schema: {
      tags: authTag,
      summary: "Authenticate and create a revocable session",
      body: bodyObject({ email: commonEmail, password: { type: "string", minLength: 1, maxLength: 128 } }, ["email", "password"]),
    },
  }, loginController);

  app.post("/refresh", {
    config: { rateLimit: { max: 20, timeWindow: 60_000 } },
    schema: {
      tags: authTag,
      summary: "Rotate a one-time refresh token",
    },
  }, refreshController);

  app.post("/logout", { schema: { tags: authTag, summary: "Revoke the current session" } }, logoutController);

  app.post("/email/verify", {
    config: { rateLimit: { max: 10, timeWindow: 60_000 } },
    schema: {
      tags: authTag,
      summary: "Verify an email address with a one-time code",
      body: bodyObject({ email: commonEmail, code }, ["email", "code"]),
    },
  }, verifyEmailController);

  app.put("/me/email", {
    config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
    schema: {
      tags: authTag,
      summary: "Add or replace an unverified account email and send a verification code",
      body: bodyObject({ email: commonEmail }, ["email"]),
    },
  }, setAccountEmailController);

  app.post("/email/resend", {
    config: { rateLimit: { max: 3, timeWindow: 15 * 60_000 } },
    schema: {
      tags: authTag,
      summary: "Resend an email verification code",
      body: bodyObject({ email: commonEmail }, ["email"]),
    },
  }, resendVerificationController);

  app.post("/password/forgot", {
    config: { rateLimit: { max: 3, timeWindow: 60 * 60_000 } },
    schema: {
      tags: authTag,
      summary: "Request password reset instructions",
      body: bodyObject({ email: commonEmail }, ["email"]),
    },
  }, forgotPasswordController);

  app.post("/password/reset", {
    config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
    schema: {
      tags: authTag,
      summary: "Reset a password with a one-time code",
      body: bodyObject({ email: commonEmail, code, newPassword: password }, ["email", "code", "newPassword"]),
    },
  }, resetPasswordController);

  app.get("/me", { schema: { tags: authTag, summary: "Get the authenticated user and active organization memberships" } }, meController);
  app.patch("/profile", {
    schema: {
      tags: authTag,
      summary: "Update the authenticated user's profile",
      body: bodyObject({ displayName: { type: "string", minLength: 1, maxLength: 120 } }, ["displayName"]),
    },
  }, updateProfileController);
  app.post("/password/change", {
    config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
    schema: {
      tags: authTag,
      summary: "Change password and revoke all active sessions",
      body: bodyObject({ currentPassword: { type: "string", minLength: 1, maxLength: 128 }, newPassword: password }, ["currentPassword", "newPassword"]),
    },
  }, changePasswordController);
};
