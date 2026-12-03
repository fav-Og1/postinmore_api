import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const { handler } = vi.hoisted(() => ({
  handler: vi.fn(async (_request, reply) => reply.code(200).send({ received: true })),
}));

vi.mock("../src/Controllers/paystack-webhook.controller.js", () => ({
  paystackWebhookController: handler,
}));

import { registerPaystackWebhookRoute, webhookRoutes } from "../src/Routes/webhook.routes.js";

describe("Paystack webhook route paths", () => {
  const apps: ReturnType<typeof Fastify>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    handler.mockClear();
  });

  it("serves both the canonical and /api-prefixed webhook paths", async () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    await app.register(webhookRoutes, { prefix: "/v1/webhooks" });
    registerPaystackWebhookRoute(app, "/api/v1/webhooks/paystack");

    const canonical = await app.inject({ method: "POST", url: "/v1/webhooks/paystack" });
    const compatibility = await app.inject({ method: "POST", url: "/api/v1/webhooks/paystack" });

    expect(canonical.statusCode).toBe(200);
    expect(compatibility.statusCode).toBe(200);
    expect(handler).toHaveBeenCalledTimes(2);
  });
});
