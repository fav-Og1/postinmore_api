import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import {
  getBillingOverview,
  getBillingHistory,
  initializeBillingCheckout,
  listBillingPlans,
  cancelBillingSubscription,
  verifyBillingCheckout,
} from "../modules/billing/billing.service.js";

export async function listBillingPlansController(_request: FastifyRequest, reply: FastifyReply) {
  return reply.send({ plans: await listBillingPlans() });
}

export async function getSubscriptionController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await getBillingOverview(identity.userId, organizationId));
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

export async function verifyCheckoutController(request: FastifyRequest, reply: FastifyReply) {
  const { reference } = parseBody(z.object({
    reference: z.string().min(1).max(128),
  }).strict(), request.params);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await verifyBillingCheckout(identity.userId, organizationId, reference));
}

export async function cancelSubscriptionController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await cancelBillingSubscription(identity.userId, organizationId, request.id));
}

export async function billingHistoryController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }).strict(), request.query);
  const identity = await requireIdentity(request);
  const organizationId = getOrganizationId(request);
  return reply.send(await getBillingHistory(identity.userId, organizationId, query.limit));
}
