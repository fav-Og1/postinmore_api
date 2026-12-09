import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import { cancelPublishingJob, scheduleContent } from "../modules/publishing/publishing.service.js";

export async function scheduleContentController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ id: z.string().uuid() }).strict(), request.params);
  const body = parseBody(z.object({ scheduledAt: z.string().datetime({ offset: true }), idempotencyKey: z.string().min(8).max(255).optional() }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.code(202).send(await scheduleContent(identity.userId, getOrganizationId(request), params.id, new Date(body.scheduledAt), body.idempotencyKey));
}

export async function cancelPublishingController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ jobId: z.string().uuid() }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await cancelPublishingJob(identity.userId, getOrganizationId(request), params.jobId));
}
