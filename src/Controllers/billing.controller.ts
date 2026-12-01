import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import {
  evaluateEntitlements,
  getOrganizationSubscription,
  initializeBillingCheckout,
  listBillingPlans,
} from "../modules/billing/billing.service.js";

export async function listBillingPlansController(_request: FastifyRequest, reply: FastifyReply) {
  return reply.send({ plans: await listBillingPlans() });
}

export async function getSubscriptionController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  const subscription = await getOrganizationSubscription(identity.userId, organizationId);
  const entitlements = await evaluateEntitlements(identity.userId, organizationId);
  return reply.send({ subscription, entitlements });
}

export async function initializeCheckoutController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({
    planId: z.string().uuid(),
    currency: z.enum(["USD", "NGN"]),
    billingEmail: z.string().trim().email().max(320),
  }).strict(), request.body);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.code(201).send(await initializeBillingCheckout(
    identity.userId,
    organizationId,
    body,
    request.id,
  ));
}
