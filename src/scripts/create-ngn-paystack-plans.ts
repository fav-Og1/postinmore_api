import { access, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { PaystackApiError, PaystackClient, PaystackTransportError } from "../Services/paystack-client.js";

type PlanKey = `${string}:${string}:NGN`;
type PaystackInterval = "monthly" | "biannually" | "annually";

type PlanSpec = {
  key: PlanKey;
  name: string;
  interval: PaystackInterval;
  amount: number;
};

type PaystackPlan = {
  plan_code: string;
  name: string;
  interval: string;
  amount: number;
  currency: string;
};

const plans: PlanSpec[] = [
  { key: "TEAM_2_20:MONTHLY:NGN", name: "Team 2-20 Monthly NGN", interval: "monthly", amount: 2500000 },
  { key: "TEAM_2_20:BIANNUALLY:NGN", name: "Team 2-20 Biannual NGN", interval: "biannually", amount: 14250000 },
  { key: "TEAM_2_20:ANNUALLY:NGN", name: "Team 2-20 Annual NGN", interval: "annually", amount: 28500000 },
  { key: "TEAM_21_50:MONTHLY:NGN", name: "Team 21-50 Monthly NGN", interval: "monthly", amount: 6000000 },
  { key: "TEAM_21_50:BIANNUALLY:NGN", name: "Team 21-50 Biannual NGN", interval: "biannually", amount: 34200000 },
  { key: "TEAM_21_50:ANNUALLY:NGN", name: "Team 21-50 Annual NGN", interval: "annually", amount: 68400000 },
  { key: "TEAM_51_100:MONTHLY:NGN", name: "Team 51-100 Monthly NGN", interval: "monthly", amount: 10000000 },
  { key: "TEAM_51_100:BIANNUALLY:NGN", name: "Team 51-100 Biannual NGN", interval: "biannually", amount: 57000000 },
  { key: "TEAM_51_100:ANNUALLY:NGN", name: "Team 51-100 Annual NGN", interval: "annually", amount: 114000000 },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseListedPlan(value: unknown): PaystackPlan | undefined {
  if (
    !isRecord(value)
    || typeof value.plan_code !== "string"
    || typeof value.name !== "string"
    || typeof value.interval !== "string"
    || typeof value.amount !== "number"
    || typeof value.currency !== "string"
  ) {
    return undefined;
  }
  return {
    plan_code: value.plan_code,
    name: value.name,
    interval: value.interval,
    amount: value.amount,
    currency: value.currency,
  };
}

function assertPlanMatches(actual: PaystackPlan, expected: PlanSpec): void {
  if (
    actual.plan_code.trim() === ""
    || actual.name !== expected.name
    || actual.interval !== expected.interval
    || actual.amount !== expected.amount
    || actual.currency !== "NGN"
  ) {
    throw new Error(`Paystack plan ${expected.key} does not match the catalog name, amount, currency, and interval`);
  }
}

async function saveCodes(path: string, codes: Map<PlanKey, string>): Promise<void> {
  const data = Object.fromEntries([...codes.entries()].sort(([left], [right]) => left.localeCompare(right)));
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, { flag: "w" });
}

function describeFailure(error: unknown): string {
  if (error instanceof PaystackTransportError) {
    const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
    return `outcome unknown${cause}; reconcile this plan in Paystack before retrying`;
  }
  if (error instanceof PaystackApiError) {
    return error.outcomeUnknown
      ? `HTTP ${error.httpStatus}; outcome unknown; reconcile this plan in Paystack before retrying`
      : `HTTP ${error.httpStatus}: ${error.message}`;
  }
  return error instanceof Error ? error.message : "unknown error";
}

async function main(): Promise<void> {
  if (!env.PAYSTACK_SECRET_KEY.startsWith("sk_test_")) {
    throw new Error("NGN plan provisioning is restricted to a Paystack test secret key");
  }
  if (env.PAYSTACK_BASE_URL !== "https://api.paystack.co") {
    throw new Error("NGN plan provisioning requires PAYSTACK_BASE_URL=https://api.paystack.co");
  }

  const outputPath = resolve(process.cwd(), ".paystack-plan-codes.generated.json");
  try {
    await access(outputPath);
    throw new Error(`Refusing to create plans because ${outputPath} already exists; reconcile it before retrying`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Refusing to create plans")) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const client = new PaystackClient();
  const listed = await client.request<unknown>("GET", "/plan?perPage=100&page=1");
  if (!Array.isArray(listed)) {
    throw new Error("Paystack plan listing returned an invalid response; refusing to create duplicate plans");
  }

  const codes = new Map<PlanKey, string>();
  for (const plan of plans) {
    const matching = listed.filter((value) => isRecord(value) && value.name === plan.name);
    if (matching.length > 1) {
      throw new Error(`Multiple Paystack plans use the catalog name ${plan.name}; reconcile them before provisioning`);
    }
    if (matching.length === 1) {
      const existing = parseListedPlan(matching[0]);
      if (!existing) throw new Error(`Paystack returned incomplete details for ${plan.name}`);
      assertPlanMatches(existing, plan);
      codes.set(plan.key, existing.plan_code);
    }
  }

  await saveCodes(outputPath, codes);
  let writeQueue = Promise.resolve();
  const persistCodes = () => {
    writeQueue = writeQueue.then(() => saveCodes(outputPath, codes));
    return writeQueue;
  };

  const plansToCreate = plans.filter((plan) => !codes.has(plan.key));
  const results = await Promise.all(plansToCreate.map(async (plan) => {
    try {
      const created = await client.createPlan({
        name: plan.name,
        interval: plan.interval,
        amount: plan.amount,
        currency: "NGN",
      });
      codes.set(plan.key, created.plan_code);
      await persistCodes();
      assertPlanMatches(created, plan);
      return { plan, error: undefined };
    } catch (error) {
      return { plan, error };
    }
  }));

  const failures = results.filter((result) => result.error !== undefined);
  await persistCodes();
  if (failures.length > 0) {
    const details = failures
      .map(({ plan, error }) => `${plan.key}: ${describeFailure(error)}`)
      .join("; ");
    throw new Error(`Created ${results.length - failures.length} of ${plansToCreate.length} NGN plans. Codes saved to ${outputPath}. ${details}`);
  }

  console.info(`Created and verified ${plansToCreate.length} NGN Paystack plans. All plan codes saved to ${outputPath}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "NGN Paystack plan provisioning failed");
  process.exitCode = 1;
});
