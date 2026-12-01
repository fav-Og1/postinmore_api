import type { FastifyPluginAsync } from "fastify";
import {
  getSubscriptionController,
  initializeCheckoutController,
  listBillingPlansController,
} from "../Controllers/billing.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};

export const billingRoutes: FastifyPluginAsync = async (app) => {
  app.get("/plans", {
    schema: { tags: ["billing"], summary: "List configured active billing plans" },
  }, listBillingPlansController);

  app.get("/subscription", {
    schema: { tags: ["billing"], summary: "Get organization subscription and entitlements", headers: organizationHeader },
  }, getSubscriptionController);

  app.post("/checkout/initialize", {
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
};
