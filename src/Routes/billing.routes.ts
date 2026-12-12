import type { FastifyPluginAsync } from "fastify";
import { requireVerifiedEmail } from "../Middlewares/authenticate.js";
import {
  getSubscriptionController,
  initializeCheckoutController,
  listBillingPlansController,
  cancelSubscriptionController,
  billingHistoryController,
  verifyCheckoutController,
  xPostBillingController,
  initializeXPostCheckoutController,
  verifyXPostCheckoutController,
  xPostBillingHistoryController,
} from "../Controllers/billing.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};

export const billingRoutes: FastifyPluginAsync = async (app) => {
  app.get("/x/pricing", { schema: { tags: ["billing"], summary: "Get X post prices, NGN conversion and prepaid balance", headers: organizationHeader } }, xPostBillingController);
  app.get("/x/history", { schema: { tags: ["billing"], summary: "Get X post credit purchases and usage", headers: organizationHeader, querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 100, default: 50 } } } } }, xPostBillingHistoryController);
  app.post("/x/checkout", { schema: { tags: ["billing"], summary: "Prepay for X post credits through Paystack", headers: organizationHeader, body: { type: "object", additionalProperties: false, required: ["quantity", "billingEmail"], properties: { quantity: { type: "integer", minimum: 1, maximum: 1000 }, billingEmail: { type: "string", format: "email", maxLength: 320 } } } } }, initializeXPostCheckoutController);
  app.get("/x/checkout/:reference/status", { schema: { tags: ["billing"], summary: "Verify an X post credit payment", headers: organizationHeader, params: { type: "object", required: ["reference"], properties: { reference: { type: "string", minLength: 1, maxLength: 128 } } } } }, verifyXPostCheckoutController);

  app.get("/plans", {
    schema: { tags: ["billing"], summary: "List active subscription plans and checkout availability" },
  }, listBillingPlansController);

  app.get("/overview", {
    schema: { tags: ["billing"], summary: "Get organization billing, usage and entitlements", headers: organizationHeader },
  }, getSubscriptionController);

  app.get("/subscription", {
    schema: { tags: ["billing"], summary: "Get organization subscription and entitlements", headers: organizationHeader },
  }, getSubscriptionController);

  app.get("/history", {
    schema: {
      tags: ["billing"],
      summary: "List organization payment transactions and invoices",
      headers: organizationHeader,
      querystring: {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
      },
    },
  }, billingHistoryController);

  app.post("/subscription/cancel", {
    preHandler: requireVerifiedEmail,
    schema: {
      tags: ["billing"],
      summary: "Stop subscription renewal while preserving paid access through period end",
      headers: organizationHeader,
    },
  }, cancelSubscriptionController);

  app.post("/checkout/initialize", {
    preHandler: requireVerifiedEmail,
    schema: {
      tags: ["billing"],
      summary: "Initialize a Paystack subscription checkout",
      headers: organizationHeader,
      body: {
        type: "object",
        additionalProperties: false,
        required: ["planId", "currency", "billingEmail"],
        properties: {
          planId: { type: "string", format: "uuid" },
          currency: { type: "string", enum: ["USD", "NGN"] },
          billingEmail: { type: "string", format: "email", maxLength: 320 },
        },
      },
    },
  }, initializeCheckoutController);

  app.get("/checkout/callback", {
    schema: {
      tags: ["billing"],
      summary: "Paystack browser callback reference acknowledgement",
    },
  }, async (request) => {
    const reference = typeof (request.query as { reference?: unknown }).reference === "string"
      ? (request.query as { reference: string }).reference
      : null;
    return { status: "received", reference, fulfilled: false };
  });

  app.get("/checkout/:reference/status", {
    schema: {
      tags: ["billing"],
      summary: "Verify a checkout reference with Paystack",
      headers: organizationHeader,
      params: {
        type: "object",
        required: ["reference"],
        properties: { reference: { type: "string", minLength: 1, maxLength: 128 } },
      },
    },
  }, verifyCheckoutController);
};
