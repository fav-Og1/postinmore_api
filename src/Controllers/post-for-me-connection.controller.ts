import type { FastifyReply, FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { getPlatformConnectionResultUrl } from "../config/platform-connection-redirect.js";
import { AppError } from "../Utils/errors.js";
import { parseBody } from "../Utils/validation.js";
import { beginPostForMeConnection, disconnectPlatformAccount, receivePostForMeCallback, receivePostForMeWebhook } from "../modules/platforms/post-for-me-connections.service.js";

async function beginConnection(request: FastifyRequest, reply: FastifyReply, network: "facebook" | "instagram" | "tiktok") {
  const identity = await requireIdentity(request);
  return reply.send(await beginPostForMeConnection(identity.userId, getOrganizationId(request), network));
}

export const beginFacebookConnectionController = (request: FastifyRequest, reply: FastifyReply) => beginConnection(request, reply, "facebook");

export const beginInstagramConnectionController = (request: FastifyRequest, reply: FastifyReply) => beginConnection(request, reply, "instagram");

export const beginTikTokPostForMeConnectionController = (request: FastifyRequest, reply: FastifyReply) => beginConnection(request, reply, "tiktok");

export async function postForMeCallbackController(request: FastifyRequest, reply: FastifyReply) {
  reply.header("cache-control", "no-store");
  reply.header("referrer-policy", "no-referrer");
  const query = parseBody(z.object({ provider: z.string().max(40).optional(), isSuccess: z.string().max(10).optional(), accountIds: z.string().max(4096).optional(), error: z.string().max(1000).optional() }).passthrough(), request.query);
  try {
    return reply.redirect(await receivePostForMeCallback({ ...(query.provider ? { provider: query.provider } : {}), ...(query.isSuccess ? { isSuccess: query.isSuccess } : {}), ...(query.accountIds ? { accountIds: query.accountIds } : {}), ...(query.error ? { error: query.error } : {}) }));
  } catch (error) {
    const provider = query.provider?.toLowerCase();
    const platform = provider === "instagram" || provider === "tiktok" ? provider : "facebook";
    return reply.redirect(getPlatformConnectionResultUrl(platform, "failed", error instanceof AppError ? error.code : "POST_FOR_ME_CONNECTION_FAILED"));
  }
}

export async function postForMeWebhookController(request: FastifyRequest, reply: FastifyReply) {
  const configuredSecret = env.POST_FOR_ME_WEBHOOK_SECRET;
  if (!configuredSecret) return reply.code(503).send({ error: "Post for Me webhook is not configured" });
  const supplied = request.headers["post-for-me-webhook-secret"];
  const suppliedSecret = Array.isArray(supplied) ? supplied[0] ?? "" : supplied ?? "";
  const expectedBuffer = Buffer.from(configuredSecret);
  const suppliedBuffer = Buffer.from(suppliedSecret);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return reply.code(401).send({ error: "Invalid webhook secret" });
  }
  const payload = z.object({ event_type: z.unknown(), data: z.unknown() }).passthrough().safeParse(request.body);
  if (!payload.success) return reply.code(400).send({ error: "Invalid Post for Me webhook payload" });
  return reply.send(await receivePostForMeWebhook({ eventType: payload.data.event_type, data: payload.data.data }));
}

export async function disconnectPlatformAccountController(request: FastifyRequest, reply: FastifyReply) {
  const { accountId } = parseBody(z.object({ accountId: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await disconnectPlatformAccount(identity.userId, getOrganizationId(request), accountId));
}
