import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";

const accessKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresInSeconds: number;
};

function durationMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match?.[1] || !match[2]) throw new Error("Invalid token duration configuration");
  const unitMs: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const duration = Number(match[1]) * unitMs[match[2]]!;
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error("Invalid token duration configuration");
  return duration;
}

function refreshHash(token: string): string {
  return createHmac("sha256", env.JWT_REFRESH_SECRET).update(token).digest("hex");
}

function hashesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function signAccessToken(userId: string, sessionId: string): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_TTL)
    .sign(accessKey);
}

export async function createSession(
  userId: string,
  sessionClient: Pick<Prisma.TransactionClient, "session"> = prisma,
): Promise<AuthTokens> {
  const id = randomUUID();
  const refreshToken = `${id}.${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + durationMs(env.JWT_REFRESH_TTL));
  const refreshTokenHash = refreshHash(refreshToken);
  await sessionClient.session.create({ data: { id, userId, refreshTokenHash, expiresAt } });
  return {
    accessToken: await signAccessToken(userId, id),
    refreshToken,
    tokenType: "Bearer",
    expiresInSeconds: Math.floor(durationMs(env.JWT_ACCESS_TTL) / 1_000),
  };
}

export async function rotateRefreshToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresInSeconds: number;
} | null> {
  const [sessionId, secret, extra] = refreshToken.split(".");
  if (!sessionId || !secret || extra !== undefined || !/^[0-9a-f-]{36}$/i.test(sessionId)) return null;

  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;

  const suppliedHash = refreshHash(refreshToken);
  if (!hashesMatch(suppliedHash, session.refreshTokenHash)) {
    // Reuse of a rotated token invalidates this session family.
    await prisma.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  const nextRefreshToken = `${session.id}.${randomBytes(32).toString("base64url")}`;
  const nextHash = refreshHash(nextRefreshToken);
  const expiresAt = new Date(Date.now() + durationMs(env.JWT_REFRESH_TTL));
  const rotated = await prisma.session.updateMany({
    where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { refreshTokenHash: nextHash, lastUsedAt: new Date(), expiresAt },
  });
  if (rotated.count !== 1) return null;

  return {
    accessToken: await signAccessToken(session.userId, session.id),
    refreshToken: nextRefreshToken,
    tokenType: "Bearer",
    expiresInSeconds: Math.floor(durationMs(env.JWT_ACCESS_TTL) / 1_000),
  };
}

export async function authenticateAccessToken(authorization: string | undefined, accessTokenCookie?: string): Promise<{
  userId: string;
  sessionId: string;
}> {
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : accessTokenCookie;
  if (!token) {
    throw new AppError(401, "AUTHENTICATION_REQUIRED", "A valid access token is required");
  }

  try {
    const { payload } = await jwtVerify(token, accessKey, { algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") throw new Error("Invalid claims");
    const session = await prisma.session.findFirst({
      where: { id: payload.sid, userId: payload.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!session) throw new Error("Session is no longer active");
    return { userId: payload.sub, sessionId: payload.sid };
  } catch {
    throw new AppError(401, "INVALID_ACCESS_TOKEN", "The access token is invalid or expired");
  }
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}
