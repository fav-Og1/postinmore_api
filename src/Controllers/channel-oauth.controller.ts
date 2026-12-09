import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { AppError } from "../Utils/errors.js";
import { parseBody } from "../Utils/validation.js";
import { beginChannelOAuth, completeChannelOAuth, type ChannelPlatform } from "../modules/platforms/channel-oauth.service.js";
import { getPlatformConnectionResultUrl, type PlatformConnectionSlug } from "../config/platform-connection-redirect.js";

function platformParam(request: FastifyRequest): ChannelPlatform {
  const { platform } = parseBody(z.object({ platform: z.enum(["tiktok", "youtube", "google", "linkedin", "x"]) }).strict(), request.params);
  return platform === "tiktok" ? "TIKTOK" : platform === "youtube" || platform === "google" ? "YOUTUBE" : platform === "linkedin" ? "LINKEDIN" : "X";
}

export async function beginChannelOAuthController(request: FastifyRequest, reply: FastifyReply) {
  const platform = platformParam(request);
  const identity = await requireIdentity(request);
  const result = await beginChannelOAuth(identity.userId, getOrganizationId(request), platform);
  return reply.send(result);
}

export async function completeChannelOAuthController(request: FastifyRequest, reply: FastifyReply) {
  const platform = platformParam(request);
  const slug: PlatformConnectionSlug = platform === "TIKTOK" ? "tiktok" : platform === "YOUTUBE" ? "youtube" : platform === "LINKEDIN" ? "linkedin" : "x";
  try {
    const query = parseBody(z.object({ code: z.string().min(1).max(4096).optional(), state: z.string().min(32).max(256).optional(), error: z.string().optional() }).passthrough(), request.query);
    if (query.error) return reply.redirect(getPlatformConnectionResultUrl(slug, "denied", "CHANNEL_OAUTH_DENIED"));
    if (!query.code || !query.state) throw new AppError(400, "CHANNEL_OAUTH_CALLBACK_INVALID", "The platform did not return a valid authorization response");
    await completeChannelOAuth(platform, query.code, query.state);
    return reply.redirect(getPlatformConnectionResultUrl(slug, "connected"));
  } catch (error) {
    const code = error instanceof AppError ? error.code : "CHANNEL_OAUTH_FAILED";
    return reply.redirect(getPlatformConnectionResultUrl(slug, "failed", code));
  }
}
