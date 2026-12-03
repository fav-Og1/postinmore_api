import { afterEach, describe, expect, it, vi } from "vitest";
import { PaystackClient } from "../src/Services/paystack-client.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PaystackClient plan creation", () => {
  it("creates a plan with the supplied amount, currency, and interval", async () => {
    const responseData = {
      plan_code: "PLN_test",
      name: "Team 2-20 Monthly USD",
      interval: "monthly",
      amount: 1852,
      currency: "USD",
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(JSON.stringify({
        name: "Team 2-20 Monthly USD",
        interval: "monthly",
        amount: 1852,
        currency: "USD",
      }));
      return new Response(JSON.stringify({ status: true, message: "Plan created", data: responseData }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(new PaystackClient("sk_test_example").createPlan({
      name: "Team 2-20 Monthly USD",
      interval: "monthly",
      amount: 1852,
      currency: "USD",
    })).resolves.toEqual(responseData);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("rejects a successful API response without a plan code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: true,
      message: "Plan created",
      data: { name: "Team 2-20 Monthly USD", interval: "monthly", amount: 1852, currency: "USD" },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })));

    await expect(new PaystackClient("sk_test_example").createPlan({
      name: "Team 2-20 Monthly USD",
      interval: "monthly",
      amount: 1852,
      currency: "USD",
    })).rejects.toThrow("invalid plan creation response");
  });

  it("surfaces provider rejection details without marking a known failure as unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      status: false,
      message: "Plan currency is not enabled",
    }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })));

    await expect(new PaystackClient("sk_test_example").createPlan({
      name: "Team 2-20 Monthly USD",
      interval: "monthly",
      amount: 1852,
      currency: "USD",
    })).rejects.toMatchObject({
      message: "Paystack request rejected: Plan currency is not enabled",
      httpStatus: 400,
      outcomeUnknown: false,
    });
  });
});
