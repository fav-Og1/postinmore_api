import { describe, expect, it } from "vitest";
import { getPaystackRequestedAmount } from "../src/modules/billing/paystack-amount.js";

describe("Paystack requested transaction amount", () => {
  it("uses the requested price when Paystack adds fees to the charged amount", () => {
    expect(getPaystackRequestedAmount({
      amount: 2_548_224,
      requested_amount: 2_500_000,
      fees: 48_224,
    })).toBe(2_500_000);
  });

  it("falls back to amount for responses without a requested amount", () => {
    expect(getPaystackRequestedAmount({ amount: 2_500_000 })).toBe(2_500_000);
    expect(getPaystackRequestedAmount({ amount: 2_500_000, requested_amount: null })).toBe(2_500_000);
  });

  it("rejects malformed or unsafe provider amounts", () => {
    expect(getPaystackRequestedAmount({ amount: 2_500_000, requested_amount: "2500000" })).toBeNull();
    expect(getPaystackRequestedAmount({ amount: Number.MAX_SAFE_INTEGER + 1 })).toBeNull();
  });
});
