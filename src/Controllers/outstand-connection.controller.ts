import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { getPlatformConnectionResultUrl } from "../config/platform-connection-redirect.js";
import { AppError } from "../Utils/errors.js";
import { parseBody } from "../Utils/validation.js";
import { beginOutstandConnection, disconnectPlatformAccount, finalizeFacebookConnection, getPendingFacebookPages, receiveOutstandCallback, type OutstandNetwork } from "../modules/platforms/outstand-connections.service.js";

function params(request: FastifyRequest) {
  return parseBody(z.object({ network: z.enum(["facebook", "instagram"]) }).strict(), request.params);
}

export async function beginOutstandConnectionController(request: FastifyRequest, reply: FastifyReply) {
  const { network } = params(request);
  const identity = await requireIdentity(request);
  const result = await beginOutstandConnection(identity.userId, getOrganizationId(request), network);
  return reply.send(result);
}

export async function outstandConnectionCallbackController(request: FastifyRequest, reply: FastifyReply) {
  const { network } = params(request);
  const slug = network as OutstandNetwork;
  reply.header("cache-control", "no-store");
  reply.header("referrer-policy", "no-referrer");
  try {
    const query = parseBody(z.object({
      flow: z.string().uuid().optional(), session: z.string().max(2048).optional(),
      success: z.string().optional(), account_id: z.string().max(255).optional(),
      network_unique_id: z.string().max(255).optional(), username: z.string().max(255).optional(), error: z.string().max(512).optional(),
    }).passthrough(), request.query);
    const result = await receiveOutstandCallback(slug, {
      ...(query.flow ? { flow: query.flow } : {}), ...(query.session ? { session: query.session } : {}),
      ...(query.success ? { success: query.success } : {}), ...(query.account_id ? { account_id: query.account_id } : {}),
      ...(query.network_unique_id ? { network_unique_id: query.network_unique_id } : {}), ...(query.username ? { username: query.username } : {}),
      ...(query.error ? { error: query.error } : {}),
    });
    return reply.redirect(getPlatformConnectionResultUrl(slug, result.status, undefined, "attemptId" in result ? result.attemptId : undefined));
  } catch (error) {
    const code = error instanceof AppError ? error.code : "OUTSTAND_CONNECTION_FAILED";
    return reply.redirect(getPlatformConnectionResultUrl(slug, "failed", code));
  }
}

export async function getPendingFacebookPagesController(request: FastifyRequest, reply: FastifyReply) {
  const { attemptId } = parseBody(z.object({ attemptId: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await getPendingFacebookPages(identity.userId, getOrganizationId(request), attemptId));
}

export async function finalizeFacebookConnectionController(request: FastifyRequest, reply: FastifyReply) {
  const { attemptId } = parseBody(z.object({ attemptId: z.string().uuid() }).strict(), request.params);
  const body = parseBody(z.object({ selectedPageIds: z.array(z.string().min(1).max(255)).min(1).max(50) }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await finalizeFacebookConnection(identity.userId, getOrganizationId(request), attemptId, body.selectedPageIds));
}

export async function disconnectPlatformAccountController(request: FastifyRequest, reply: FastifyReply) {
  const { accountId } = parseBody(z.object({ accountId: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await disconnectPlatformAccount(identity.userId, getOrganizationId(request), accountId));
}

