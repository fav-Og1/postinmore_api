import { access, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { PaystackApiError, PaystackClient, PaystackTransportError } from "../Services/paystack-client.js";

type PlanKey = `${string}:${string}:${string}`;
type PaystackInterval = "monthly" | "biannually" | "annually";

type PlanSpec = {
  key: PlanKey;
  name: string;
  interval: PaystackInterval;
  amount: number;
};

const usdPlans: PlanSpec[] = [
  { key: "TEAM_2_20:MONTHLY:USD", name: "Team 2-20 Monthly USD", interval: "monthly", amount: 1852 },
  { key: "TEAM_2_20:BIANNUALLY:USD", name: "Team 2-20 Biannual USD", interval: "biannually", amount: 10556 },
  { key: "TEAM_2_20:ANNUALLY:USD", name: "Team 2-20 Annual USD", interval: "annually", amount: 21111 },
  { key: "TEAM_21_50:MONTHLY:USD", name: "Team 21-50 Monthly USD", interval: "monthly", amount: 4444 },
  { key: "TEAM_21_50:BIANNUALLY:USD", name: "Team 21-50 Biannual USD", interval: "biannually", amount: 25333 },
  { key: "TEAM_21_50:ANNUALLY:USD", name: "Team 21-50 Annual USD", interval: "annually", amount: 50667 },
  { key: "TEAM_51_100:MONTHLY:USD", name: "Team 51-100 Monthly USD", interval: "monthly", amount: 7407 },
  { key: "TEAM_51_100:BIANNUALLY:USD", name: "Team 51-100 Biannual USD", interval: "biannually", amount: 42222 },
  { key: "TEAM_51_100:ANNUALLY:USD", name: "Team 51-100 Annual USD", interval: "annually", amount: 84444 },
];

const ngnKeys = [
  "TEAM_2_20:MONTHLY:NGN",
  "TEAM_2_20:BIANNUALLY:NGN",
  "TEAM_2_20:ANNUALLY:NGN",
  "TEAM_21_50:MONTHLY:NGN",
  "TEAM_21_50:BIANNUALLY:NGN",
  "TEAM_21_50:ANNUALLY:NGN",
  "TEAM_51_100:MONTHLY:NGN",
  "TEAM_51_100:BIANNUALLY:NGN",
  "TEAM_51_100:ANNUALLY:NGN",
];

function parseConfiguredCodes(value: string | undefined): Map<PlanKey, string> {
  if (!value) {
    throw new Error("Set PAYSTACK_PLAN_CODES_JSON with the existing NGN plan-code mappings before provisioning USD plans");
  }
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("PAYSTACK_PLAN_CODES_JSON must be a JSON object");
  }

  const entries = Object.entries(parsed);
  const knownKeys = new Set([...ngnKeys, ...usdPlans.map((plan) => plan.key)]);
  if (
    entries.some(([key, code]) => !knownKeys.has(key) || typeof code !== "string" || !code.trim())
    || ngnKeys.some((key) => !entries.some(([entryKey]) => entryKey === key))
  ) {
    throw new Error("PAYSTACK_PLAN_CODES_JSON must contain all nine valid NGN mappings and only known plan keys");
  }
  if (new Set(entries.map(([, code]) => code)).size !== entries.length) {
    throw new Error("A Paystack plan code cannot be assigned to more than one billing plan");
  }
  return new Map(entries as [PlanKey, string][]);
}

function assertPlanMatches(
  actual: Awaited<ReturnType<PaystackClient["fetchPlan"]>>,
  expected: PlanSpec,
): void {
  if (
    actual.plan_code.trim() === ""
    || actual.name !== expected.name
    || actual.interval !== expected.interval
    || actual.amount !== expected.amount
    || actual.currency !== "USD"
  ) {
    throw new Error(`Paystack plan ${expected.key} did not match the requested name, amount, currency, and interval`);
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
    throw new Error("USD plan provisioning is restricted to a Paystack test secret key");
  }
  if (env.PAYSTACK_BASE_URL !== "https://api.paystack.co") {
    throw new Error("USD plan provisioning requires PAYSTACK_BASE_URL=https://api.paystack.co");
  }

  const outputPath = resolve(process.cwd(), ".paystack-plan-codes.generated.json");
  try {
    await access(outputPath);
    throw new Error(`Refusing to create plans because ${outputPath} already exists; reconcile it before retrying`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Refusing to create plans")) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const codes = parseConfiguredCodes(process.env.PAYSTACK_PLAN_CODES_JSON);
  const client = new PaystackClient();
  for (const plan of usdPlans) {
    const existingCode = codes.get(plan.key);
    if (existingCode) {
      const actual = await client.fetchPlan(existingCode);
      assertPlanMatches(actual, plan);
    }
  }

  await saveCodes(outputPath, codes);
  let writeQueue = Promise.resolve();
  const persistCodes = () => {
    writeQueue = writeQueue.then(() => saveCodes(outputPath, codes));
    return writeQueue;
  };

  const plansToCreate = usdPlans.filter((plan) => !codes.has(plan.key));
  const results = await Promise.all(plansToCreate.map(async (plan) => {
    try {
      const created = await client.createPlan({
        name: plan.name,
        interval: plan.interval,
        amount: plan.amount,
        currency: "USD",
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
    throw new Error(`Created ${results.length - failures.length} of ${plansToCreate.length} USD plans. Codes saved to ${outputPath}. ${details}`);
  }

  console.info(`Created and verified ${plansToCreate.length} USD Paystack plans. All plan codes saved to ${outputPath}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "USD Paystack plan provisioning failed");
  process.exitCode = 1;
});
