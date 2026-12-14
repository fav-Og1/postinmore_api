import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("../src/database/prisma.js", () => ({
  prisma: { billingPlan: { findMany } },
}));

import { listBillingPlans } from "../src/modules/billing/billing.service.js";

describe("billing plan catalog", () => {
  beforeEach(() => findMany.mockReset());

  it("lists active database plans without exposing provider plan codes", async () => {
    findMany.mockResolvedValue([{
      id: "plan-id",
      tier: "TEAM_11_20",
      interval: "MONTHLY",
      currency: "NGN",
      amountMinor: 2_500_000,
      sourceNgnAmountMinor: 2_500_000,
      discountBasisPoints: 0,
      fxRateNgnPerUsd: null,
      name: "Team 11-20 Monthly NGN",
      version: 1,
      paystackPlanCode: "PLN_private",
    }, {
      id: "plan-without-code",
      tier: "TEAM_11_20",
      interval: "MONTHLY",
      currency: "USD",
      amountMinor: 1_852,
      sourceNgnAmountMinor: 2_500_000,
      discountBasisPoints: 0,
      fxRateNgnPerUsd: 1_350,
      name: "Team 11-20 Monthly USD",
      version: 1,
      paystackPlanCode: null,
    }]);

    await expect(listBillingPlans()).resolves.toEqual([
      expect.objectContaining({ id: "plan-id", checkoutAvailable: true, minMembers: 11, maxMembers: 20 }),
      expect.objectContaining({ id: "plan-without-code", checkoutAvailable: false, minMembers: 11, maxMembers: 20 }),
    ]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { active: true },
      select: expect.objectContaining({ paystackPlanCode: true }),
    }));
    const listed = await listBillingPlans();
    expect(listed[0]).not.toHaveProperty("paystackPlanCode");
  });
});
