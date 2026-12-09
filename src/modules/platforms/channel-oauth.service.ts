import { createHash, randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import { encryptPlatformCredential, decryptPlatformCredential } from "./credential-crypto.js";
import { lockMemberPlatformSlot } from "./member-connection.service.js";
import { CHANNEL_OAUTH_SCOPES } from "./channel-scopes.js";

type ChannelPlatform = "TIKTOK" | "YOUTUBE" | "LINKEDIN" | "X";
type TokenResponse = Record<string, unknown>;

function base64url(value: Buffer) { return value.toString("base64url"); }
function hashState(state: string) { return createHash("sha256").update(state).digest("hex"); }

function platformEnum(platform: ChannelPlatform) {
  return platform === "YOUTUBE" ? "YOUTUBE" : platform;
}

function tokenData(payload: TokenResponse): TokenResponse {
  const nested = payload.data;
  return typeof nested === "object" && nested !== null && !Array.isArray(nested) ? nested as TokenResponse : payload;
}

function providerErrorReason(payload: TokenResponse): string | undefined {
  if (typeof payload.error === "string") return payload.error.slice(0, 100);
  if (typeof payload.error !== "object" || payload.error === null || Array.isArray(payload.error)) return undefined;
  const error = payload.error as Record<string, unknown>;
  const errors = error.errors;
  const firstError = Array.isArray(errors) ? errors[0] : undefined;
  if (typeof firstError === "object" && firstError !== null && "reason" in firstError && typeof firstError.reason === "string") {
    return firstError.reason.slice(0, 100);
  }
  return undefined;
}

async function requestJson(url: string, init: RequestInit): Promise<{ response: Response; body: TokenResponse }> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const payload = await response.json().catch(() => ({})) as TokenResponse;
  if (!response.ok) {
    const endpoint = new URL(url);
    const providerReason = providerErrorReason(payload);
    throw new AppError(502, "CHANNEL_PROVIDER_AUTH_FAILED", "The platform rejected channel authorization", {
      providerEndpoint: `${endpoint.hostname}${endpoint.pathname}`,
      providerStatus: String(response.status),
      ...(providerReason ? { providerReason } : {}),
    });
  }
  return { response, body: payload };
}

function authorizationUrl(platform: ChannelPlatform, state: string, verifier?: string): string {
  if (platform === "TIKTOK") {
    if (!env.TIKTOK_CLIENT_KEY) throw new AppError(503, "CHANNEL_OAUTH_NOT_CONFIGURED", "TikTok channel OAuth is not configured");
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
    url.search = new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, redirect_uri: env.TIKTOK_CHANNEL_OAUTH_REDIRECT_URI, response_type: "code", scope: CHANNEL_OAUTH_SCOPES.TIKTOK.join(","), state }).toString();
    return url.href;
  }
  if (platform === "YOUTUBE") {
    if (!env.GOOGLE_CLIENT_ID) throw new AppError(503, "CHANNEL_OAUTH_NOT_CONFIGURED", "Google channel OAuth is not configured");
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: env.GOOGLE_CHANNEL_OAUTH_REDIRECT_URI, response_type: "code", scope: CHANNEL_OAUTH_SCOPES.YOUTUBE.join(" "), access_type: "offline", include_granted_scopes: "true", prompt: "consent", state }).toString();
    return url.href;
  }
  if (platform === "LINKEDIN") {
    if (!env.LINKEDIN_CLIENT_ID) throw new AppError(503, "CHANNEL_OAUTH_NOT_CONFIGURED", "LinkedIn channel OAuth is not configured");
    const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
    url.search = new URLSearchParams({ response_type: "code", client_id: env.LINKEDIN_CLIENT_ID, redirect_uri: env.LINKEDIN_CHANNEL_OAUTH_REDIRECT_URI, state, scope: CHANNEL_OAUTH_SCOPES.LINKEDIN.join(" ") }).toString();
    return url.href;
  }
  if (!env.X_OAUTH_CLIENT_ID || !verifier) throw new AppError(503, "CHANNEL_OAUTH_NOT_CONFIGURED", "X channel OAuth is not configured");
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const url = new URL("https://twitter.com/i/oauth2/authorize");
  url.search = new URLSearchParams({ response_type: "code", client_id: env.X_OAUTH_CLIENT_ID, redirect_uri: env.X_CHANNEL_OAUTH_REDIRECT_URI, scope: CHANNEL_OAUTH_SCOPES.X.join(" "), state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
  return url.href;
}

export async function beginChannelOAuth(userId: string, organizationId: string, platform: ChannelPlatform) {
  await requireOrganizationMember(userId, organizationId);
  const state = randomBytes(32).toString("base64url");
  const verifier = platform === "X" ? randomBytes(32).toString("base64url") : undefined;
  await prisma.integrationOAuthState.create({
    data: {
      organizationId,
      userId,
      platform: platformEnum(platform),
      stateHash: hashState(state),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      ...(verifier ? { encryptedCodeVerifier: encryptPlatformCredential(verifier, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY) } : {}),
    },
  });
  return { authorizationUrl: authorizationUrl(platform, state, verifier), expiresInSeconds: 1200 };
}

async function exchangeCode(platform: ChannelPlatform, code: string, redirectUri: string, verifier?: string): Promise<TokenResponse> {
  if (platform === "TIKTOK") {
    const result = await requestJson("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
    });
    return tokenData(result.body);
  }
  if (platform === "YOUTUBE") {
    const result = await requestJson("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
    });
    return tokenData(result.body);
  }
  if (platform === "LINKEDIN") {
    const result = await requestJson("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: redirectUri }),
    });
    return tokenData(result.body);
  }
  if (!verifier) throw new AppError(400, "CHANNEL_OAUTH_STATE_INVALID", "The OAuth PKCE verifier is missing");
  const fields = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
  if (!env.X_OAUTH_CLIENT_SECRET) fields.set("client_id", env.X_OAUTH_CLIENT_ID);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (env.X_OAUTH_CLIENT_SECRET) headers.authorization = `Basic ${Buffer.from(`${env.X_OAUTH_CLIENT_ID}:${env.X_OAUTH_CLIENT_SECRET}`).toString("base64")}`;
  const result = await requestJson("https://api.x.com/2/oauth2/token", { method: "POST", headers, body: fields });
  return tokenData(result.body);
}

async function identifyAccount(platform: ChannelPlatform, accessToken: string) {
  if (platform === "TIKTOK") {
    const { body } = await requestJson("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", { headers: { authorization: `Bearer ${accessToken}` } });
    const data = tokenData(body);
    const user = data.user as Record<string, unknown> | undefined;
    if (typeof user?.open_id !== "string") throw new AppError(502, "CHANNEL_PROFILE_INVALID", "TikTok did not return an account ID");
    return { id: user.open_id, name: typeof user.display_name === "string" ? user.display_name : "TikTok account" };
  }
  if (platform === "YOUTUBE") {
    const { body } = await requestJson("https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true", { headers: { authorization: `Bearer ${accessToken}` } });
    const items = body.items as Array<{ id?: string; snippet?: { title?: string } }> | undefined;
    const channel = items?.[0];
    if (!channel?.id) throw new AppError(409, "YOUTUBE_CHANNEL_NOT_FOUND", "The authorized Google account has no accessible YouTube channel");
    return { id: channel.id, name: channel.snippet?.title ?? "YouTube channel" };
  }
  if (platform === "LINKEDIN") {
    const { body } = await requestJson("https://api.linkedin.com/v2/userinfo", { headers: { authorization: `Bearer ${accessToken}` } });
    if (typeof body.sub !== "string") throw new AppError(502, "CHANNEL_PROFILE_INVALID", "LinkedIn did not return an account ID");
    return { id: body.sub, name: typeof body.name === "string" ? body.name : "LinkedIn member" };
  }
  const { body } = await requestJson("https://api.x.com/2/users/me", { headers: { authorization: `Bearer ${accessToken}` } });
  const user = body.data as { id?: string; name?: string; username?: string } | undefined;
  if (!user?.id) throw new AppError(502, "CHANNEL_PROFILE_INVALID", "X did not return an account ID");
  return { id: user.id, name: user.name ?? user.username ?? "X account" };
}

export async function completeChannelOAuth(platform: ChannelPlatform, code: string, state: string) {
  if (state.length < 32 || state.length > 256) throw new AppError(400, "CHANNEL_OAUTH_STATE_INVALID", "The OAuth state is invalid");
  const integrationState = await prisma.integrationOAuthState.findFirst({
    where: { stateHash: hashState(state), platform: platformEnum(platform), consumedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!integrationState) throw new AppError(400, "CHANNEL_OAUTH_STATE_INVALID", "The OAuth state expired or was already used");
  const consumed = await prisma.integrationOAuthState.updateMany({ where: { id: integrationState.id, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
  if (consumed.count !== 1) throw new AppError(400, "CHANNEL_OAUTH_STATE_INVALID", "The OAuth state has already been used");
  const verifier = integrationState.encryptedCodeVerifier
    ? decryptPlatformCredential(integrationState.encryptedCodeVerifier, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY)
    : undefined;
  const redirectUri = platform === "TIKTOK" ? env.TIKTOK_CHANNEL_OAUTH_REDIRECT_URI
    : platform === "YOUTUBE" ? env.GOOGLE_CHANNEL_OAUTH_REDIRECT_URI
      : platform === "LINKEDIN" ? env.LINKEDIN_CHANNEL_OAUTH_REDIRECT_URI
        : env.X_CHANNEL_OAUTH_REDIRECT_URI;
  const token = await exchangeCode(platform, code, redirectUri, verifier);
  const accessToken = token.access_token;
  if (typeof accessToken !== "string") throw new AppError(502, "CHANNEL_TOKEN_INVALID", "The platform did not return an access token");
  const account = await identifyAccount(platform, accessToken);
  const refreshToken = typeof token.refresh_token === "string" ? token.refresh_token : null;
  const expiresIn = typeof token.expires_in === "number" ? token.expires_in : null;
  const scopes = typeof token.scope === "string" ? token.scope.split(/[ ,]+/).filter(Boolean) : [...CHANNEL_OAUTH_SCOPES[platform]];
  const saved = await prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findFirst({ where: { organizationId: integrationState.organizationId, userId: integrationState.userId, status: "ACTIVE" }, select: { id: true } });
    if (!membership) throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "The member who started this connection is no longer active in the organization");
    const selectedSlot = await tx.memberPlatformConnection.findUnique({ where: { organizationId_userId_platform: { organizationId: integrationState.organizationId, userId: integrationState.userId, platform: platformEnum(platform) } } });
    if (selectedSlot) {
      const selectedAccount = await tx.platformAccount.findUnique({ where: { organizationId_id: { organizationId: integrationState.organizationId, id: selectedSlot.platformAccountId } }, select: { externalAccountId: true } });
      if (!selectedAccount || selectedAccount.externalAccountId !== account.id) throw new AppError(409, "PLATFORM_ACCOUNT_LOCKED", "You already connected a different account for this platform in this organization");
    }
    const existing = await tx.platformAccount.findUnique({ where: { organizationId_platform_externalAccountId: { organizationId: integrationState.organizationId, platform: platformEnum(platform), externalAccountId: account.id } } });
    const mayRefreshSharedCredential = Boolean(selectedSlot && selectedSlot.platformAccountId === existing?.id) || !existing?.encryptedAccessToken;
    const credentials = mayRefreshSharedCredential ? {
      encryptedAccessToken: encryptPlatformCredential(accessToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY),
      encryptedRefreshToken: refreshToken ? encryptPlatformCredential(refreshToken, env.PLATFORM_CREDENTIAL_ENCRYPTION_KEY) : null,
      tokenExpiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
      grantedScopes: scopes,
      tokenUpdatedAt: new Date(),
    } : {};
    const result = existing
      ? await tx.platformAccount.update({ where: { id: existing.id }, data: { displayName: account.name, status: "ACTIVE", connectionMode: "OAUTH", ...credentials }, select: { id: true, platform: true, externalAccountId: true, displayName: true, connectionMode: true, tokenExpiresAt: true, grantedScopes: true } })
      : await tx.platformAccount.create({ data: { organizationId: integrationState.organizationId, platform: platformEnum(platform), externalAccountId: account.id, displayName: account.name, status: "ACTIVE", connectionMode: "OAUTH", ...credentials }, select: { id: true, platform: true, externalAccountId: true, displayName: true, connectionMode: true, tokenExpiresAt: true, grantedScopes: true } });
    await lockMemberPlatformSlot(tx, { organizationId: integrationState.organizationId, userId: integrationState.userId, platform: platformEnum(platform), platformAccountId: result.id });
    await tx.auditLog.create({ data: { organizationId: integrationState.organizationId, actorUserId: integrationState.userId, action: "PLATFORM_ACCOUNT_OAUTH_CONNECTED", resourceType: "PlatformAccount", resourceId: result.id, metadata: { platform, grantedScopes: scopes, memberBound: true } } });
    return result;
  });
  return saved;
}

export type { ChannelPlatform };
