import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { PaystackApiError, PaystackClient, PaystackTransportError } from "../Services/paystack-client.js";

type PlanKey = `${"SOLO_1" | "TEAM_1_4" | "TEAM_5_10" | "TEAM_11_20"}:${"MONTHLY" | "BIANNUALLY" | "ANNUALLY"}:${"NGN" | "USD"}`;
type PaystackInterval = "monthly" | "biannually" | "annually";
type Currency = "NGN" | "USD";
type PlanSpec = { key: PlanKey; name: string; interval: PaystackInterval; amount: number; currency: Currency };

const tiers = [
  { tier: "SOLO_1", label: "Solo Social", ngnMonthly: 1_000_000 },
  { tier: "TEAM_1_4", label: "Team 1-4", ngnMonthly: 2_500_000 },
  { tier: "TEAM_5_10", label: "Team 5-10", ngnMonthly: 5_000_000 },
  { tier: "TEAM_11_20", label: "Team 11-20", ngnMonthly: 10_000_000 },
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
  if (tier === "SOLO_1" && interval !== "MONTHLY") return [];
  const ngnAmount = discountedAmount(ngnMonthly, months, discountBasisPoints);
  const usdAmount = Math.round(ngnAmount / USD_NGN_MINOR_RATE);
  const priced = ([
    { key: `${tier}:${interval}:NGN`, name: `${label} ${interval === "BIANNUALLY" ? "Biannual" : interval === "ANNUALLY" ? "Annual" : "Monthly"} NGN`, interval: paystackInterval, amount: ngnAmount, currency: "NGN" },
    { key: `${tier}:${interval}:USD`, name: `${label} ${interval === "BIANNUALLY" ? "Biannual" : interval === "ANNUALLY" ? "Annual" : "Monthly"} USD`, interval: paystackInterval, amount: usdAmount, currency: "USD" },
  ] satisfies PlanSpec[]);
  return tier === "SOLO_1" ? priced.filter((plan) => plan.currency === "NGN") : priced;
}));

function formatCodes(codes: Map<PlanKey, string>): string {
  return `${JSON.stringify(Object.fromEntries([...codes.entries()].sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`;
}

function parseCodeMap(value: unknown): Map<PlanKey, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Saved plan codes are not a JSON object");
  const knownKeys = new Set(plans.map((plan) => plan.key));
  const entries = Object.entries(value);
  const unsupportedBand = (key: string) => key.startsWith("TEAM_21_50:") || key.startsWith("TEAM_51_100:");
  if (entries.some(([key, code]) => (!knownKeys.has(key as PlanKey) && !key.startsWith("TEAM_2_20:") && !unsupportedBand(key)) || typeof code !== "string" || !code.trim())) {
    throw new Error("Saved plan codes contain an unknown key or an empty code");
  }
  const supportedEntries = entries.filter(([key]) => !unsupportedBand(key));
  if (new Set(supportedEntries.map(([, code]) => code)).size !== supportedEntries.length) throw new Error("A saved Paystack plan code is assigned more than once");
  const migratedEntries = supportedEntries.map(([key, code]) => [key.startsWith("TEAM_2_20:") ? key.replace("TEAM_2_20:", "TEAM_1_4:") : key, code] as [PlanKey, string]);
  if (migratedEntries.some(([key]) => !knownKeys.has(key))) throw new Error("Saved plan codes contain an invalid tier or interval key");
  if (new Set(migratedEntries.map(([key]) => key)).size !== migratedEntries.length) throw new Error("Legacy and current maps contain duplicate tier keys");
  return new Map(migratedEntries);
}

function parseProgress(value: unknown): { codes: Map<PlanKey, string>; uncertainKeys: PlanKey[] } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Saved plan progress is not a JSON object");
  const object = value as Record<string, unknown>;
  if ("codes" in object) {
    const codes = parseCodeMap(object.codes);
    const uncertain = object.uncertainKeys;
    if (!Array.isArray(uncertain) || uncertain.some((key) => typeof key !== "string" || (!plans.some((plan) => plan.key === key) && !key.startsWith("TEAM_2_20:") && !key.startsWith("TEAM_21_50:") && !key.startsWith("TEAM_51_100:")))) {
      throw new Error("Saved plan progress has invalid uncertain keys");
    }
    const migratedUncertain = (uncertain as string[]).filter((key) => !key.startsWith("TEAM_21_50:") && !key.startsWith("TEAM_51_100:")).map((key) => key.startsWith("TEAM_2_20:") ? key.replace("TEAM_2_20:", "TEAM_1_4:") as PlanKey : key as PlanKey);
    return { codes, uncertainKeys: migratedUncertain };
  }
  return { codes: parseCodeMap(value), uncertainKeys: [] };
}

function formatProgress(codes: Map<PlanKey, string>, uncertainKeys: PlanKey[] = []): string {
  const sortedCodes = Object.fromEntries([...codes.entries()].sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({ codes: sortedCodes, uncertainKeys: [...new Set(uncertainKeys)].sort() }, null, 2) + "\n";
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
  if (!env.PAYSTACK_SECRET_KEY) throw new Error("No Paystack secret key is configured");
  if (env.PAYSTACK_BASE_URL !== "https://api.paystack.co") {
    throw new Error("Plan creation requires PAYSTACK_BASE_URL=https://api.paystack.co");
  }

  const outputPath = resolve(process.cwd(), ".paystack-plan-codes.generated.json");
  const partialPath = resolve(process.cwd(), ".paystack-plan-codes.partial.json");
  const tempPath = outputPath + ".tmp";
  const client = new PaystackClient();
  let codes = new Map<PlanKey, string>();
  let uncertainKeys: PlanKey[] = [];

  if (await pathExists(partialPath)) {
    const progress = parseProgress(JSON.parse(await readFile(partialPath, "utf8")) as unknown);
    codes = progress.codes;
    uncertainKeys = progress.uncertainKeys;
  } else if (await pathExists(outputPath)) {
    codes = parseCodeMap(JSON.parse(await readFile(outputPath, "utf8")) as unknown);
  }
  if (codes.size === plans.length) throw new Error("All " + plans.length + " plans already have saved codes; refusing to create duplicates.");
  if (uncertainKeys.length) {
    throw new Error("Reconcile these uncertain requests before retrying: " + uncertainKeys.join(", ") + ". Correct " + partialPath + " after checking Paystack.");
  }

  console.info("Resuming plan creation. Confirm obsolete plans have been removed first.");
  for (const plan of plans.filter((candidate) => codes.has(candidate.key))) {
    let existing;
    try {
      existing = await client.fetchPlan(codes.get(plan.key)!);
    } catch (error) {
      if (error instanceof PaystackApiError && error.httpStatus === 404) {
        codes.delete(plan.key);
        await writeFile(partialPath, formatProgress(codes), { flag: "w" });
        console.info("Saved plan " + plan.key + " was deleted from Paystack; it will be recreated.");
        continue;
      }
      throw error;
    }
    const legacySmallBandName = plan.key.startsWith("TEAM_1_4:") && (existing.name.includes("1-20") || existing.name.includes("2-20"));
    if ((!legacySmallBandName && existing.name !== plan.name) || existing.interval !== plan.interval || existing.amount !== plan.amount || existing.currency !== plan.currency) {
      codes.delete(plan.key);
      await writeFile(partialPath, formatProgress(codes), { flag: "w" });
      console.info("Saved plan " + plan.key + " has outdated details; its code was removed from the local map and it will be recreated at the current price.");
      continue;
    }
    console.info("Verified and skipped " + plan.key);
  }

  const failures: string[] = [];
  for (const plan of plans) {
    if (codes.has(plan.key)) continue;
    let created;
    try {
      created = await client.createPlan({ name: plan.name, interval: plan.interval, amount: plan.amount, currency: plan.currency });
    } catch (error) {
      const message = failureDetail(error);
      if (error instanceof PaystackTransportError || (error instanceof PaystackApiError && error.outcomeUnknown)) {
        uncertainKeys.push(plan.key);
        await writeFile(partialPath, formatProgress(codes, uncertainKeys), { flag: "w" });
        throw new Error("Stopped at " + plan.key + " because its outcome is uncertain. Progress saved to " + partialPath + ". " + message);
      }
      failures.push(plan.key + ": " + message);
      await writeFile(partialPath, formatProgress(codes), { flag: "w" });
      console.error("Could not create " + plan.key + ": " + message);
      continue;
    }
    codes.set(plan.key, created.plan_code);
    await writeFile(partialPath, formatProgress(codes), { flag: "w" });
    if (created.name !== plan.name || created.interval !== plan.interval || created.amount !== plan.amount || created.currency !== plan.currency) {
      throw new Error("Paystack created " + plan.key + " but returned mismatching details. Its code is preserved in " + partialPath + "; reconcile before continuing.");
    }
    console.info("Created " + plan.key);
  }

  if (failures.length) {
    throw new Error(failures.length + " plan(s) were rejected. " + codes.size + "/" + plans.length + " successful codes are saved in " + partialPath + ". Fix the Paystack issue and rerun; saved plans will be verified and skipped.");
  }

  await writeFile(tempPath, formatCodes(codes), { flag: "w" });
  await rename(tempPath, outputPath);
  await rm(partialPath, { force: true });
  console.info("Created all " + plans.length + " plans. Plan codes saved to " + outputPath + ".");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Paystack plan creation failed");
  process.exitCode = 1;
});
