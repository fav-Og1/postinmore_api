import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { PaystackApiError, PaystackClient, PaystackTransportError } from "../Services/paystack-client.js";

type PlanKey = `${"TEAM_2_20" | "TEAM_21_50" | "TEAM_51_100"}:${"MONTHLY" | "BIANNUALLY" | "ANNUALLY"}:${"NGN" | "USD"}`;
type PaystackInterval = "monthly" | "biannually" | "annually";
type Currency = "NGN" | "USD";
type PlanSpec = { key: PlanKey; name: string; interval: PaystackInterval; amount: number; currency: Currency };

const tiers = [
  { tier: "TEAM_2_20", label: "Solo & Team 1-20", ngnMonthly: 2_500_000 },
  { tier: "TEAM_21_50", label: "Team 21-50", ngnMonthly: 6_000_000 },
  { tier: "TEAM_51_100", label: "Team 51-100", ngnMonthly: 10_000_000 },
] as const;
const intervals = [
  { interval: "MONTHLY", paystackInterval: "monthly", months: 1, discountBasisPoints: 0 },
  { interval: "BIANNUALLY", paystackInterval: "biannually", months: 6, discountBasisPoints: 500 },
  { interval: "ANNUALLY", paystackInterval: "annually", months: 12, discountBasisPoints: 500 },
] as const;
const USD_NGN_MINOR_RATE = 1_350;

function discountedAmount(monthlyAmount: number, months: number, discountBasisPoints: number): number {
  const gross = BigInt(monthlyAmount) * BigInt(months);
  const net = (gross * BigInt(10_000 - discountBasisPoints) + 5_000n) / 10_000n;
  const amount = Number(net);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Calculated plan amount is invalid");
  return amount;
}

const plans: PlanSpec[] = tiers.flatMap(({ tier, label, ngnMonthly }) => intervals.flatMap(({ interval, paystackInterval, months, discountBasisPoints }) => {
  const ngnAmount = discountedAmount(ngnMonthly, months, discountBasisPoints);
  const usdAmount = Math.round(ngnAmount / USD_NGN_MINOR_RATE);
  return ([
    { key: `${tier}:${interval}:NGN`, name: `${label} ${interval === "BIANNUALLY" ? "Biannual" : interval === "ANNUALLY" ? "Annual" : "Monthly"} NGN`, interval: paystackInterval, amount: ngnAmount, currency: "NGN" },
    { key: `${tier}:${interval}:USD`, name: `${label} ${interval === "BIANNUALLY" ? "Biannual" : interval === "ANNUALLY" ? "Annual" : "Monthly"} USD`, interval: paystackInterval, amount: usdAmount, currency: "USD" },
  ] satisfies PlanSpec[]);
}));

function formatCodes(codes: Map<PlanKey, string>): string {
  return `${JSON.stringify(Object.fromEntries([...codes.entries()].sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`;
}

async function pathExists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function failureDetail(error: unknown): string {
  if (error instanceof PaystackTransportError) return "request outcome is unknown; reconcile this plan in Paystack before retrying";
  if (error instanceof PaystackApiError) return error.outcomeUnknown
    ? `Paystack returned HTTP ${error.httpStatus} with an unknown outcome; reconcile this plan before retrying`
    : `Paystack rejected the request (HTTP ${error.httpStatus}): ${error.message}`;
  return error instanceof Error ? error.message : "unknown error";
}

async function main(): Promise<void> {
  if (!env.PAYSTACK_SECRET_KEY.startsWith("sk_test_")) {
    throw new Error("Plan creation is restricted to a Paystack test secret key");
  }
  if (env.PAYSTACK_BASE_URL !== "https://api.paystack.co") {
    throw new Error("Plan creation requires PAYSTACK_BASE_URL=https://api.paystack.co");
  }

  const outputPath = resolve(process.cwd(), ".paystack-plan-codes.generated.json");
  const partialPath = resolve(process.cwd(), ".paystack-plan-codes.partial.json");
  const tempPath = `${outputPath}.tmp`;
  if (await pathExists(partialPath)) {
    throw new Error(`A partial run already exists at ${partialPath}. Reconcile those plans in Paystack before creating more.`);
  }
  if (await pathExists(outputPath)) {
    const existing = JSON.parse(await readFile(outputPath, "utf8")) as unknown;
    if (typeof existing !== "object" || existing === null || Array.isArray(existing)) {
      throw new Error(`The existing output ${outputPath} is not a plan-code map; move it aside before running.`);
    }
    if (Object.keys(existing).length === plans.length) {
      throw new Error(`The output already contains all ${plans.length} plan mappings. Move it aside only if you intend to create another full set.`);
    }
  }

  console.info("Creating 18 Paystack plans (nine NGN and nine USD). Confirm obsolete plans have been removed first.");
  const client = new PaystackClient();
  const codes = new Map<PlanKey, string>();
  for (const plan of plans) {
    let created;
    try {
      created = await client.createPlan({ name: plan.name, interval: plan.interval, amount: plan.amount, currency: plan.currency });
    } catch (error) {
      await writeFile(partialPath, formatCodes(codes), { flag: "w" });
      throw new Error(`Stopped at ${plan.key} after creating ${codes.size}/${plans.length} plans. Partial codes: ${partialPath}. ${failureDetail(error)}`);
    }
    codes.set(plan.key, created.plan_code);
    await writeFile(partialPath, formatCodes(codes), { flag: "w" });
    if (created.name !== plan.name || created.interval !== plan.interval || created.amount !== plan.amount || created.currency !== plan.currency) {
      throw new Error(`Paystack created ${plan.key} but returned mismatching plan details. Its code is preserved in ${partialPath}; reconcile before continuing.`);
    }
    console.info(`Created ${plan.key}`);
  }

  await writeFile(tempPath, formatCodes(codes), { flag: "w" });
  await rename(tempPath, outputPath);
  await rm(partialPath, { force: true });
  console.info(`Created all ${plans.length} plans. Plan codes saved to ${outputPath}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Paystack plan creation failed");
  process.exitCode = 1;
});
