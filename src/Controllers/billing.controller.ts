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
import { getXPostBilling, initializeXPostCheckout, listXPostBillingHistory, verifyXPostCheckout } from "../modules/billing/x-post-billing.service.js";

export async function listBillingPlansController(_request: FastifyRequest, reply: FastifyReply) {
  return reply.send({
    plans: await listBillingPlans(),
    freePlan: {
      tier: "FREE",
      name: "Free",
      minMembers: 1,
      maxMembers: 1,
      benefits: ["One successful daily post per social platform across the owner's connected accounts"],
      unavailable: ["Community and messaging management", "Publishing channel management"],
      checkoutAvailable: false,
    },
  });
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

export async function xPostBillingController(request: FastifyRequest, reply: FastifyReply) {
  const identity = await requireIdentity(request);
  return reply.send(await getXPostBilling(identity.userId, getOrganizationId(request)));
}

export async function initializeXPostCheckoutController(request: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(z.object({ quantity: z.coerce.number().int().min(1).max(1000), billingEmail: z.string().trim().email().max(320) }).strict(), request.body);
  const identity = await requireIdentity(request);
  return reply.code(201).send(await initializeXPostCheckout(identity.userId, getOrganizationId(request), body));
}

export async function verifyXPostCheckoutController(request: FastifyRequest, reply: FastifyReply) {
  const { reference } = parseBody(z.object({ reference: z.string().min(1).max(128) }).strict(), request.params);
  const identity = await requireIdentity(request);
  return reply.send(await verifyXPostCheckout(identity.userId, getOrganizationId(request), reference));
}

export async function xPostBillingHistoryController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).strict(), request.query);
  const identity = await requireIdentity(request);
  return reply.send(await listXPostBillingHistory(identity.userId, getOrganizationId(request), query.limit));
}
