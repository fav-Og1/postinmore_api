import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import { saveManualMetaToken } from "../modules/platforms/platform-account.service.js";

export async function saveManualMetaTokenController(request: FastifyRequest, reply: FastifyReply) {
  const params = parseBody(z.object({ accountId: z.string().uuid() }).strict(), request.params);
  const body = parseBody(z.object({
    accessToken: z.string().trim().min(10).max(8192),
    expiresAt: z.string().datetime({ offset: true }).optional(),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  const result = await saveManualMetaToken(
    identity.userId,
    organizationId,
    params.accountId,
    body.accessToken,
    body.expiresAt ? new Date(body.expiresAt) : undefined,
  );
  return reply.send(result);
}
