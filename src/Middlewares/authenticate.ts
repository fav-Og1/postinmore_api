import type { FastifyRequest } from "fastify";
import { authenticateAccessToken } from "../modules/identity/token.service.js";

export function requireIdentity(request: FastifyRequest) {
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> }).cookies;
  return authenticateAccessToken(request.headers.authorization, cookies?.access_token);
}
