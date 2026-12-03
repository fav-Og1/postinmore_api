import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { completeOAuthLogin, oauthAuthorizationUrl } from "../Services/oauth.service.js";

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
const cookieOptions = {
  httpOnly: true,
  secure,
  sameSite,
  ...(process.env.COOKIE_DOMAIN?.trim()
    ? { domain: process.env.COOKIE_DOMAIN.trim() }
    : {}),
  path: "/",
  maxAge: 10 * 60,
};

function authCookies(reply: FastifyReply, tokens: Awaited<ReturnType<typeof completeOAuthLogin>>) {
  reply.setCookie("access_token", tokens.accessToken, { ...cookieOptions, maxAge: tokens.expiresInSeconds });
  reply.clearCookie("refresh_token", { path: "/" });
  reply.setCookie("refresh_token", tokens.refreshToken, {
    ...cookieOptions,
    maxAge: 30 * 24 * 60 * 60,
    path: "/v1/auth/refresh",
  });
}

export const oauthRoutes: FastifyPluginAsync = async (app) => {
  app.get("/:provider/start", {
    config: { rateLimit: { max: 10, timeWindow: 60_000 } },
  }, async (request, reply) => {
    const provider = (request.params as { provider: string }).provider;
    if (!["google", "facebook", "tiktok"].includes(provider)) {
      return reply.code(404).send({ error: { code: "OAUTH_PROVIDER_NOT_FOUND", message: "OAuth provider not found" } });
    }
    const canonicalApiUrl = new URL(env.API_BASE_URL);
    if (request.headers.host?.toLowerCase() !== canonicalApiUrl.host.toLowerCase()) {
      canonicalApiUrl.pathname = `/v1/auth/oauth/${provider}/start`;
      canonicalApiUrl.search = "";
      canonicalApiUrl.hash = "";
      return reply.redirect(canonicalApiUrl.toString());
    }

    const state = randomBytes(32).toString("base64url");
    reply.setCookie("oauth_state", state, cookieOptions);
    return reply.redirect(oauthAuthorizationUrl(provider as "google" | "facebook" | "tiktok", state));
  });

  app.get("/:provider/callback", {
    config: { rateLimit: { max: 20, timeWindow: 60_000 } },
  }, async (request, reply) => {
    const params = request.params as { provider: string };
    const query = request.query as { code?: string; state?: string };
    const cookies = (request as typeof request & { cookies?: Record<string, string | undefined> }).cookies;
    if (!query.code || !query.state || !cookies?.oauth_state || query.state !== cookies.oauth_state) {
      return reply.code(400).send({ error: { code: "INVALID_OAUTH_STATE", message: "OAuth state is missing or invalid" } });
    }
    const provider = params.provider === "google" ? "GOOGLE" : params.provider === "facebook" ? "FACEBOOK" : params.provider === "tiktok" ? "TIKTOK" : null;
    if (!provider) return reply.code(404).send({ error: { code: "OAUTH_PROVIDER_NOT_FOUND", message: "OAuth provider not found" } });
    const tokens = await completeOAuthLogin(provider, query.code);
    reply.clearCookie("oauth_state", { path: "/" });
    authCookies(reply, tokens);
    return reply.redirect(`${process.env.APP_BASE_URL || "http://localhost:8443"}/dashboard`);
  });
};
