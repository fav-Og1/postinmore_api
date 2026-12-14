import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { getPlatformConnectionResultUrl } from "../config/platform-connection-redirect.js";
import { AppError } from "../Utils/errors.js";
import { parseBody } from "../Utils/validation.js";
import { beginPostForMeConnection, disconnectPlatformAccount, receivePostForMeCallback } from "../modules/platforms/post-for-me-connections.service.js";

async function beginConnection(request: FastifyRequest, reply: FastifyReply, network: "facebook" | "instagram") {
  const identity = await requireIdentity(request);
  return reply.send(await beginPostForMeConnection(identity.userId, getOrganizationId(request), network));
}

export const beginFacebookConnectionController = (request: FastifyRequest, reply: FastifyReply) => beginConnection(request, reply, "facebook");
export const beginInstagramConnectionController = (request: FastifyRequest, reply: FastifyReply) => beginConnection(request, reply, "instagram");

export async function postForMeCallbackController(request: FastifyRequest, reply: FastifyReply) {
  reply.header("cache-control", "no-store");
  reply.header("referrer-policy", "no-referrer");
  const query = parseBody(z.object({ provider: z.string().max(40).optional(), isSuccess: z.string().max(10).optional(), accountIds: z.string().max(4096).optional(), error: z.string().max(1000).optional() }).passthrough(), request.query);
  try {
    return reply.redirect(await receivePostForMeCallback({ ...(query.provider ? { provider: query.provider } : {}), ...(query.isSuccess ? { isSuccess: query.isSuccess } : {}), ...(query.accountIds ? { accountIds: query.accountIds } : {}), ...(query.error ? { error: query.error } : {}) }));
  } catch (error) {
    const platform = query.provider?.toLowerCase() === "instagram" ? "instagram" : "facebook";
    return reply.redirect(getPlatformConnectionResultUrl(platform, "failed", error instanceof AppError ? error.code : "POST_FOR_ME_CONNECTION_FAILED"));
  }
}

export async function disconnectPlatformAccountController(request: FastifyRequest, reply: FastifyReply) {
  const { accountId } = parseBody(z.object({ accountId: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await disconnectPlatformAccount(identity.userId, getOrganizationId(request), accountId));
}
