import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyLegacyPaystackSignature } from "../src/modules/billing/webhook-signature.js";

describe("legacy Paystack webhook signatures", () => {
  it("verifies the raw body with HMAC SHA-512", () => {
    const body = Buffer.from('{"event":"charge.success"}');
    const signature = createHmac("sha512", "test-webhook-secret").update(body).digest("hex");
    expect(verifyLegacyPaystackSignature(body, signature, "test-webhook-secret")).toBe(true);
    expect(verifyLegacyPaystackSignature(Buffer.from(`${body.toString()} `), signature, "test-webhook-secret")).toBe(false);
  });

  it("rejects absent, malformed and incorrectly sized signatures", () => {
    const body = Buffer.from("{}");
    expect(verifyLegacyPaystackSignature(body, undefined, "secret")).toBe(false);
    expect(verifyLegacyPaystackSignature(body, "abc", "secret")).toBe(false);
    expect(verifyLegacyPaystackSignature(body, "f".repeat(128), "")).toBe(false);
  });
});
