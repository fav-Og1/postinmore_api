import { createHash } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../database/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../Utils/errors.js";
import { encryptAuthorizationCode } from "../modules/billing/authorization-crypto.js";
import { verifyLegacyPaystackSignature } from "../modules/billing/webhook-signature.js";
import { enqueueBillingWebhook } from "../modules/billing/billing.queue.js";

type JsonRecord = Record<string, unknown>;

const sensitivePayloadKeys = new Set([
  "authorization_code",
  "email_token",
  "token",
  "secret",
  "card_number",
  "cvv",
  "pin",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeProviderPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeProviderPayload);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !sensitivePayloadKeys.has(key.toLowerCase()))
      .map(([key, child]) => [key, sanitizeProviderPayload(child)]),
  );
}

export async function paystackWebhookController(request: FastifyRequest, reply: FastifyReply) {
  const rawBody = request.rawBody;
  const signature = request.headers["x-paystack-signature"];
  if (!rawBody || typeof signature !== "string") {
    throw new AppError(400, "INVALID_WEBHOOK_REQUEST", "The Paystack webhook request is incomplete");
  }
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new AppError(503, "PAYSTACK_WEBHOOK_NOT_CONFIGURED", "Paystack webhooks are not configured");
  }
  if (!verifyLegacyPaystackSignature(rawBody, signature, env.PAYSTACK_SECRET_KEY)) {
    throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "The Paystack webhook signature is invalid");
  }

  const body = request.body;
  if (!isRecord(body) || typeof body.event !== "string" || !isRecord(body.data)) {
    throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The Paystack webhook payload is invalid");
  }
  const event = body.event;
  const data = body.data;

  const authorization = isRecord(data.authorization) ? data.authorization : null;
  let encryptedAuthorizationCode: string | null = null;
  let encryptedSubscriptionToken: string | null = null;
  if (authorization && typeof authorization.authorization_code === "string") {
    const reusable = authorization.reusable === true;
    if (reusable && !env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY) {
      throw new AppError(503, "PAYMENT_ENCRYPTION_NOT_CONFIGURED", "Payment authorization storage is not configured");
    }
    if (reusable) {
      encryptedAuthorizationCode = encryptAuthorizationCode(
        authorization.authorization_code,
        env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY,
      );
    }
  }

  if (typeof data.email_token === "string" && event.startsWith("subscription.")) {
    if (!env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY) {
      throw new AppError(503, "PAYMENT_ENCRYPTION_NOT_CONFIGURED", "Subscription management storage is not configured");
    }
    encryptedSubscriptionToken = encryptAuthorizationCode(
      data.email_token,
      env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY,
    );
  }

  const reference = typeof data.reference === "string" ? data.reference : null;
  const eventIdentity = reference
    ?? (typeof data.subscription_code === "string" ? data.subscription_code : null)
    ?? (typeof data.invoice_code === "string" ? data.invoice_code : null);
  const deduplicationKey = createHash("sha256")
    .update(eventIdentity ? `${event}:${eventIdentity}` : rawBody)
    .digest("hex");
  const safePayload = sanitizeProviderPayload(body);
  if (!isRecord(safePayload)) throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "The Paystack webhook payload is invalid");
  const storedPayload: JsonRecord = { ...safePayload };
  if (encryptedAuthorizationCode) {
    storedPayload.billingAuthorization = { encryptedAuthorizationCode };
  }
  if (encryptedSubscriptionToken) {
    storedPayload.billingSubscriptionToken = { encryptedSubscriptionToken };
  }
  let webhookEvent = await prisma.paymentWebhookEvent.findUnique({ where: { deduplicationKey } });
  if (!webhookEvent) {
    try {
      webhookEvent = await prisma.paymentWebhookEvent.create({
        data: {
          eventType: event,
          deduplicationKey,
          providerReference: reference,
          payload: storedPayload as Prisma.InputJsonObject,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      webhookEvent = await prisma.paymentWebhookEvent.findUnique({ where: { deduplicationKey } });
      if (!webhookEvent) throw error;
    }
  }

  await enqueueBillingWebhook(webhookEvent.id);
  return reply.code(200).send({ received: true });
}
