import { describe, expect, it } from "vitest";
import { applyDiscount, convertNgnMinorToUsdMinor } from "../src/modules/billing/pricing.js";

describe("billing price arithmetic", () => {
  it("applies the 5% longer-term discount using integer minor units", () => {
    expect(applyDiscount(2_500_000, 0)).toBe(2_500_000);
    expect(applyDiscount(2_500_000 * 6, 500)).toBe(14_250_000);
    expect(applyDiscount(2_500_000 * 12, 500)).toBe(28_500_000);
  });

  it("converts NGN minor units to USD cents at the configured fixed rate", () => {
    expect(convertNgnMinorToUsdMinor(2_500_000, 1_350)).toBe(1_852);
    expect(convertNgnMinorToUsdMinor(14_250_000, 1_350)).toBe(10_556);
    expect(convertNgnMinorToUsdMinor(28_500_000, 1_350)).toBe(21_111);
  });

  it("rejects invalid monetary inputs", () => {
    expect(() => applyDiscount(0, 500)).toThrow(RangeError);
    expect(() => applyDiscount(100, 10_001)).toThrow(RangeError);
    expect(() => convertNgnMinorToUsdMinor(100, 0)).toThrow(RangeError);
  });
});
