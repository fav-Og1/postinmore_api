import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { eventFindUnique, eventCreate, enqueue } = vi.hoisted(() => ({
  eventFindUnique: vi.fn(),
  eventCreate: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock("../src/config/env.js", () => ({
  env: {
    PAYSTACK_SECRET_KEY: "test-webhook-secret",
    PAYMENT_AUTHORIZATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  },
}));
vi.mock("../src/database/prisma.js", () => ({
  prisma: { paymentWebhookEvent: { findUnique: eventFindUnique, create: eventCreate } },
}));
vi.mock("../src/modules/billing/billing.queue.js", () => ({
  enqueueBillingWebhook: enqueue,
}));

import { paystackWebhookController } from "../src/Controllers/paystack-webhook.controller.js";

describe("Paystack webhook endpoint", () => {
  beforeEach(() => {
    eventFindUnique.mockReset().mockResolvedValue(null);
    eventCreate.mockReset().mockResolvedValue({ id: "event-id" });
    enqueue.mockReset().mockResolvedValue(undefined);
  });

  it("persists deduplicated events without plaintext authorization codes", async () => {
    const body = {
      event: "charge.success",
      data: {
        reference: "DS_test-reference",
        authorization: {
          authorization_code: "AUTH_sensitive",
          reusable: true,
          signature: "SIG_card",
        },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const signature = createHmac("sha512", "test-webhook-secret").update(rawBody).digest("hex");
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() };

    await paystackWebhookController({
      rawBody,
      headers: { "x-paystack-signature": signature },
      body,
    } as never, reply as never);

    const stored = eventCreate.mock.calls[0]?.[0].data.payload;
    expect(stored.data.authorization).not.toHaveProperty("authorization_code");
    expect(stored.billingAuthorization.encryptedAuthorizationCode).not.toContain("AUTH_sensitive");
    expect(eventCreate.mock.calls[0]?.[0].data.providerReference).toBe("DS_test-reference");
    expect(enqueue).toHaveBeenCalledWith("event-id");
    expect(reply.code).toHaveBeenCalledWith(200);
  });

  it("rejects invalid signatures before writing or enqueuing", async () => {
    const body = { event: "charge.success", data: { reference: "DS_test-reference" } };
    const rawBody = Buffer.from(JSON.stringify(body));
    const reply = { code: vi.fn().mockReturnThis(), send: vi.fn() };

    await expect(paystackWebhookController({
      rawBody,
      headers: { "x-paystack-signature": "0".repeat(128) },
      body,
    } as never, reply as never)).rejects.toMatchObject({ code: "INVALID_WEBHOOK_SIGNATURE" });
    expect(eventCreate).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
