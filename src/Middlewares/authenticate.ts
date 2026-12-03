import type { FastifyRequest } from "fastify";
import { prisma } from "../database/prisma.js";
import { AppError } from "../Utils/errors.js";
import { authenticateAccessToken } from "../modules/identity/token.service.js";

export function requireIdentity(request: FastifyRequest) {
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
  if (!request.headers.authorization && !cookies?.access_token) {
    request.log.debug({
      event: "authentication_cookie_missing",
      hasAuthorizationHeader: false,
      cookieNames: cookies ? Object.keys(cookies) : [],
    }, "No bearer token or access_token cookie was supplied");
  }
  return authenticateAccessToken(request.headers.authorization, cookies?.access_token);
}

export async function requireVerifiedEmail(request: FastifyRequest): Promise<void> {
  const identity = await requireIdentity(request);
  const user = await prisma.user.findUnique({
    where: { id: identity.userId },
    select: { emailVerifiedAt: true },
  });
  if (!user?.emailVerifiedAt) {
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Email verification is required for this operation");
  }
}
