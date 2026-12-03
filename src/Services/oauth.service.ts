import { randomBytes, randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { prisma } from "../database/prisma.js";
import { AppError } from "../Utils/errors.js";
import { hashPassword } from "../modules/identity/password.service.js";
import { createSession, type AuthTokens } from "../modules/identity/token.service.js";
import { normalizeOAuthEmail } from "../modules/identity/oauth-email.js";

export type OAuthProvider = "GOOGLE" | "FACEBOOK" | "TIKTOK";

async function postForm(url: string, fields: Record<string, string>) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "The OAuth provider rejected the request");
  return payload;
}

export function oauthAuthorizationUrl(provider: "google" | "facebook" | "tiktok", state: string): string {
  if (provider === "google") {
    if (!env.GOOGLE_CLIENT_ID) throw new AppError(503, "OAUTH_NOT_CONFIGURED", "Google login is not configured");
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: env.GOOGLE_OAUTH_REDIRECT_URI,
      response_type: "code",
      scope: "openid email profile",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }
  if (provider === "facebook") {
    if (!env.FACEBOOK_APP_ID) throw new AppError(503, "OAUTH_NOT_CONFIGURED", "Facebook login is not configured");
    const params = new URLSearchParams({
      client_id: env.FACEBOOK_APP_ID,
      redirect_uri: env.FACEBOOK_OAUTH_REDIRECT_URI,
      response_type: "code",
      scope: "email,public_profile",
      state,
    });
    return `https://www.facebook.com/v20.0/dialog/oauth?${params}`;
  }
  if (!env.TIKTOK_CLIENT_KEY) throw new AppError(503, "OAUTH_NOT_CONFIGURED", "TikTok login is not configured");
  const params = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    redirect_uri: env.TIKTOK_OAUTH_REDIRECT_URI,
    response_type: "code",
    scope: "user.info.basic",
    state,
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${params}`;
}

async function googleProfile(code: string) {
  const token = await postForm("https://oauth2.googleapis.com/token", {
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_OAUTH_REDIRECT_URI,
    grant_type: "authorization_code",
  });
  const accessToken = token.access_token;
  if (typeof accessToken !== "string") throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Google did not return an access token");
  const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Google profile request failed");
  const profile = await response.json() as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!profile.sub) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Google profile did not include a user ID");
  return {
    providerUserId: profile.sub,
    ...normalizeOAuthEmail(profile.email, profile.email_verified === true),
    displayName: profile.name?.trim() || "Google User",
  };
}

async function facebookProfile(code: string) {
  const token = await postForm("https://graph.facebook.com/v20.0/oauth/access_token", {
    code,
    client_id: env.FACEBOOK_APP_ID,
    client_secret: env.FACEBOOK_APP_SECRET,
    redirect_uri: env.FACEBOOK_OAUTH_REDIRECT_URI,
  });
  const accessToken = token.access_token;
  if (typeof accessToken !== "string") throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Facebook did not return an access token");
  const response = await fetch(`https://graph.facebook.com/v20.0/me?fields=id,name,email&access_token=${encodeURIComponent(accessToken)}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Facebook profile request failed");
  const profile = await response.json() as { id?: string; email?: string; name?: string };
  if (!profile.id) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "Facebook profile did not include a user ID");
  return {
    providerUserId: profile.id,
    ...normalizeOAuthEmail(profile.email, false),
    displayName: profile.name?.trim() || "Facebook User",
  };
}

async function tiktokProfile(code: string) {
  const token = await postForm("https://open.tiktokapis.com/v2/oauth/token/", {
    code,
    client_key: env.TIKTOK_CLIENT_KEY,
    client_secret: env.TIKTOK_CLIENT_SECRET,
    redirect_uri: env.TIKTOK_OAUTH_REDIRECT_URI,
    grant_type: "authorization_code",
  });
  const accessToken = token.access_token;
  const openId = token.open_id;
  if (typeof accessToken !== "string" || typeof openId !== "string") {
    throw new AppError(502, "OAUTH_PROVIDER_ERROR", "TikTok did not return valid identity data");
  }
  const response = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AppError(502, "OAUTH_PROVIDER_ERROR", "TikTok profile request failed");
  const payload = await response.json() as { data?: { user?: { display_name?: string } } };
  return {
    providerUserId: openId,
    ...normalizeOAuthEmail(undefined, false),
    displayName: payload.data?.user?.display_name?.trim() || "TikTok User",
  };
}

export async function completeOAuthLogin(provider: OAuthProvider, code: string): Promise<AuthTokens> {
  const profile = provider === "GOOGLE"
    ? await googleProfile(code)
    : provider === "FACEBOOK"
      ? await facebookProfile(code)
      : await tiktokProfile(code);

  const identity = await prisma.oAuthIdentity.findUnique({
    where: { provider_providerUserId: { provider, providerUserId: profile.providerUserId } },
    include: { user: true },
  });
  if (identity) {
    if (
      profile.email
      && profile.verified
      && identity.user.email === profile.email
      && !identity.user.emailVerifiedAt
    ) {
      await prisma.user.updateMany({
        where: { id: identity.userId, email: profile.email, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
    }
    return createSession(identity.userId);
  }

  let user = profile.email
    ? await prisma.user.findUnique({ where: { email: profile.email } })
    : null;
  if (user && !profile.verified) {
    throw new AppError(409, "OAUTH_EMAIL_LINK_REQUIRED", "Sign in to your existing account before connecting this provider");
  }

  if (user && profile.verified && !user.emailVerifiedAt) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
    });
  }

  if (!user) {
    const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));
    const userId = randomUUID();
    const organizationId = randomUUID();
    user = await prisma.user.create({
      data: {
        id: userId,
        email: profile.email,
        passwordHash,
        displayName: profile.displayName,
        emailVerifiedAt: profile.verified ? new Date() : null,
        ownedOrganizations: {
          create: {
            id: organizationId,
            name: `${profile.displayName}'s Organization`,
            memberships: { create: { userId, role: "OWNER" } },
          },
        },
      },
    });
  }
  await prisma.oAuthIdentity.create({
    data: {
      userId: user.id,
      provider,
      providerUserId: profile.providerUserId,
      providerEmail: profile.email ?? null,
    },
  });
  return createSession(user.id);
}
