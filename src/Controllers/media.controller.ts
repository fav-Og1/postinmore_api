import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import {
  abortMediaUpload,
  completeMediaUpload,
  getMediaDetails,
  initiateMediaUpload,
  listMedia,
  requestMediaDeletion,
  retryMediaProcessing,
  signMediaUploadParts,
} from "../modules/media/media.service.js";

const paramsSchema = z.object({ assetId: z.string().uuid() }).strict();

export async function initiateMediaUploadController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ filename: z.string().min(1).max(255), mimeType: z.string().min(1).max(128), size: z.number().int().positive() }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.code(201).send(await initiateMediaUpload(identity.userId, getOrganizationId(request), body));
}

export async function signMediaPartsController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const body = parseBody(z.object({ partNumbers: z.array(z.number().int().positive()).min(1).max(100) }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.send(await signMediaUploadParts(identity.userId, getOrganizationId(request), assetId, body.partNumbers));
}

export async function completeMediaUploadController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const body = parseBody(z.object({
    parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(16).max(128) }).strict()).max(10_000).optional(),
  }).strict(), request.body ?? {});
  const identity = await requireIdentity(request);
  return reply.send(await completeMediaUpload(identity.userId, getOrganizationId(request), assetId, body.parts));
}

export async function abortMediaUploadController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const identity = await requireIdentity(request);
  return reply.send(await abortMediaUpload(identity.userId, getOrganizationId(request), assetId));
}

export async function listMediaController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({ q: z.string().trim().max(255).optional(), state: z.enum(["unused", "used", "processing", "all"]).default("unused"), cursor: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict(), request.query);
  const identity = await requireIdentity(request);
  return reply.send(await listMedia(identity.userId, getOrganizationId(request), {
    ...(query.q ? { query: query.q } : {}),
    ...(query.cursor ? { cursor: query.cursor } : {}),
    state: query.state,
    limit: query.limit,
  }));
}

export async function getMediaController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const identity = await requireIdentity(request);
  return reply.send(await getMediaDetails(identity.userId, getOrganizationId(request), assetId));
}

export async function getMediaThumbnailController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const identity = await requireIdentity(request);
  const media = await getMediaDetails(identity.userId, getOrganizationId(request), assetId);
  if (!media.thumbnailUrl) return reply.code(404).send({ error: { code: "THUMBNAIL_NOT_READY", message: "The media thumbnail is not ready" } });
  return reply.send({ url: media.thumbnailUrl, expiresInSeconds: 900 });
}

export async function deleteMediaController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const identity = await requireIdentity(request);
  return reply.send(await requestMediaDeletion(identity.userId, getOrganizationId(request), assetId));
}

export async function retryMediaProcessingController(request: FastifyRequest, reply: FastifyReply) {
  const { assetId } = parseBody(paramsSchema, request.params);
  const identity = await requireIdentity(request);
  return reply.send(await retryMediaProcessing(identity.userId, getOrganizationId(request), assetId));
}
