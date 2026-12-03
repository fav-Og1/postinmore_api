import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import { createContentDraft, getContent, listContent } from "../modules/content/content.service.js";

export async function createContentController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    title: z.string().trim().min(1).max(240).optional(),
    body: z.string().trim().min(1).max(100_000),
    platformAccountIds: z.array(z.string().uuid()).min(1).max(20),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.code(201).send(await createContentDraft(identity.userId, organizationId, body));
}

export async function listContentController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }).strict(), request.query);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await listContent(identity.userId, organizationId, query.cursor, query.limit));
}

export async function getContentController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await getContent(identity.userId, organizationId, params.id));
}
