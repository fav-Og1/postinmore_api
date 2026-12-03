import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { paystackWebhookController } from "../Controllers/paystack-webhook.controller.js";

export function registerPaystackWebhookRoute(app: FastifyInstance, path: string): void {
  app.post(path, {
    config: { captureRawBody: true },
    schema: {
      tags: ["billing"],
      summary: "Receive and enqueue a signed Paystack webhook event",
    },
  }, paystackWebhookController);
}

export const webhookRoutes: FastifyPluginAsync = async (app) => {
  registerPaystackWebhookRoute(app, "/paystack");
};
