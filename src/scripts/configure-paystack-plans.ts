import { prisma } from "../database/prisma.js";
import { PaystackApiError, PaystackClient } from "../Services/paystack-client.js";
import { matchesPaystackAmount } from "../modules/billing/paystack-amount.js";

type PlanKey = `${string}:${string}:${string}`;

function parsePlanCodes(value: string | undefined): Map<PlanKey, string> {
  if (!value) {
    throw new Error("Set PAYSTACK_PLAN_CODES_JSON to a JSON object mapping tier:interval:currency keys to Paystack plan codes");
  }
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("PAYSTACK_PLAN_CODES_JSON must be a JSON object");
  }
  const entries = Object.entries(parsed);
  if (entries.length === 0 || entries.some(([key, code]) => !key || typeof code !== "string" || !code.trim())) {
    throw new Error("PAYSTACK_PLAN_CODES_JSON must contain non-empty plan keys and codes");
  }
  return new Map(entries as [PlanKey, string][]);
}

async function main() {
  const codes = parsePlanCodes(process.env.PAYSTACK_PLAN_CODES_JSON);
  const plans = await prisma.billingPlan.findMany({
    where: { active: true },
    select: { id: true, tier: true, interval: true, currency: true, amountMinor: true },
    orderBy: [{ tier: "asc" }, { interval: "asc" }, { currency: "asc" }],
  });
  const expectedKeys = new Set(plans.map((plan) => `${plan.tier}:${plan.interval}:${plan.currency}`));
  if ([...codes.keys()].some((key) => !expectedKeys.has(key))) {
    throw new Error("PAYSTACK_PLAN_CODES_JSON contains a key that is not an active billing plan");
  }

  let plansToConfigure = plans;
  if (codes.size !== plans.length) {
    const currencies = [...new Set(plans.map((plan) => plan.currency))];
    const matchingCurrency = currencies.find((currency) => {
      const currencyPlans = plans.filter((plan) => plan.currency === currency);
      const currencyKeys = new Set(currencyPlans.map((plan) => `${plan.tier}:${plan.interval}:${plan.currency}`));
      return codes.size === currencyPlans.length && [...codes.keys()].every((key) => currencyKeys.has(key));
    });
    if (!matchingCurrency) {
      throw new Error(`Provide codes for all ${plans.length} active plans or for every active plan in exactly one currency`);
    }
    plansToConfigure = plans.filter((plan) => plan.currency === matchingCurrency);
  }
  if (new Set(codes.values()).size !== codes.size) {
    throw new Error("A Paystack plan code cannot be assigned to more than one billing plan");
  }

  const client = new PaystackClient();
  for (const plan of plansToConfigure) {
    const key = `${plan.tier}:${plan.interval}:${plan.currency}` as PlanKey;
    const code = codes.get(key);
    if (!code) throw new Error(`Missing Paystack plan code for ${key}`);
    console.info(`[Paystack plan check] GET ${process.env.PAYSTACK_BASE_URL || "https://api.paystack.co"}/plan/${code} for ${key}`);
    let providerPlan;
    try {
      providerPlan = await client.fetchPlan(code);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown request error";
      const status = error instanceof PaystackApiError ? ` HTTP ${error.httpStatus}.` : "";
      throw new Error(`Plan lookup failed for ${key} (code ${code}).${status} ${detail}`);
    }
    const expectedInterval = plan.interval.toLowerCase();
    if (
      providerPlan.plan_code !== code
      || !matchesPaystackAmount(providerPlan.amount, plan.amountMinor)
      || providerPlan.currency !== plan.currency
      || providerPlan.interval !== expectedInterval
    ) {
      throw new Error(`Plan details mismatch for ${key} (code ${code}). Expected: amount=${plan.amountMinor}, currency=${plan.currency}, interval=${expectedInterval}, plan_code=${code}. Paystack returned: amount=${providerPlan.amount}, currency=${providerPlan.currency}, interval=${providerPlan.interval}, plan_code=${providerPlan.plan_code}. No billing plans were updated.`);
    }
    console.info(`[Paystack plan check] OK ${key}: amount=${providerPlan.amount}, currency=${providerPlan.currency}, interval=${providerPlan.interval}`);
  }

  const planIds = plansToConfigure.map((plan) => plan.id);
  const codeValues = [...codes.values()];
  const conflicts = await prisma.billingPlan.findMany({
    where: { paystackPlanCode: { in: codeValues }, id: { notIn: planIds } },
    select: { id: true },
  });
  if (conflicts.length > 0) {
    throw new Error("A Paystack plan code is already assigned to a different billing plan");
  }

  await prisma.$transaction(async (tx) => {
    await tx.billingPlan.updateMany({
      where: { id: { in: planIds } },
      data: { paystackPlanCode: null },
    });
    for (const plan of plansToConfigure) {
      const key = `${plan.tier}:${plan.interval}:${plan.currency}` as PlanKey;
      const code = codes.get(key);
      if (!code) throw new Error(`Missing Paystack plan code for ${key}`);
      await tx.billingPlan.update({ where: { id: plan.id }, data: { paystackPlanCode: code } });
    }
  });

  console.info(`Configured and verified ${plansToConfigure.length} Paystack billing plans.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Paystack plan configuration failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
