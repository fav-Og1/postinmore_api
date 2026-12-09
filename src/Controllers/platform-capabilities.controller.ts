import type { FastifyReply, FastifyRequest } from "fastify";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { listPublishingCapabilities } from "../modules/platforms/capabilities.service.js";

export async function listPublishingCapabilitiesController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send(await listPublishingCapabilities(identity.userId, getOrganizationId(request)));
}
