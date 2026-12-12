import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { paystackWebhookController } from "../Controllers/paystack-webhook.controller.js";
import { outstandWebhookController } from "../Controllers/outstand-webhook.controller.js";
import { tiktokWebhookController } from "../Controllers/tiktok-webhook.controller.js";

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
  app.post("/outstand", { config: { captureRawBody: true }, schema: { tags: ["webhooks"], summary: "Receive a signed Outstand publishing event" } }, outstandWebhookController);
  app.post("/tiktok", { config: { captureRawBody: true }, schema: { tags: ["webhooks"], summary: "Receive a signed TikTok Content Posting status event" } }, tiktokWebhookController);
};
