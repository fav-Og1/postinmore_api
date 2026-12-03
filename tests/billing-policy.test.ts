import { describe, expect, it } from "vitest";
import { addBillingPeriod, isPaidEntitlementActive } from "../src/modules/billing/billing.service.js";

describe("billing entitlement policy", () => {
  it("keeps paid entitlements active for active and non-renewing subscriptions", () => {
    expect(isPaidEntitlementActive("ACTIVE", null)).toBe(true);
    const now = new Date("2026-12-01T00:00:00Z");
    expect(isPaidEntitlementActive("NON_RENEWING", null, now, new Date("2026-12-08T00:00:00Z"))).toBe(true);
    expect(isPaidEntitlementActive("NON_RENEWING", null, now, new Date("2026-11-30T00:00:00Z"))).toBe(false);
  });

  it("preserves paid entitlements only during grace", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(isPaidEntitlementActive("GRACE_PERIOD", new Date("2026-12-08T00:00:00Z"), now)).toBe(true);
    expect(isPaidEntitlementActive("GRACE_PERIOD", new Date("2026-11-30T00:00:00Z"), now)).toBe(false);
  });

  it("does not grant paid entitlements for incomplete or free states", () => {
    expect(isPaidEntitlementActive("FREE", null)).toBe(false);
    expect(isPaidEntitlementActive("INCOMPLETE", null)).toBe(false);
    expect(isPaidEntitlementActive("PAST_DUE", null)).toBe(false);
  });

  it("calculates billing periods without overflowing month-end dates", () => {
    expect(addBillingPeriod(new Date("2024-01-31T12:00:00Z"), "MONTHLY"))
      .toEqual(new Date("2024-02-29T12:00:00Z"));
    expect(addBillingPeriod(new Date("2024-08-31T00:00:00Z"), "BIANNUALLY"))
      .toEqual(new Date("2025-02-28T00:00:00Z"));
    expect(addBillingPeriod(new Date("2024-02-29T00:00:00Z"), "ANNUALLY"))
      .toEqual(new Date("2025-02-28T00:00:00Z"));
  });
});
