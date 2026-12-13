import { randomBytes } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { PaystackApiError, PaystackClient, PaystackTransportError } from "../../Services/paystack-client.js";
import { requireBillingManager } from "./billing.service.js";

const X_CREATE_POST_USD_MICROS = 15_000;
const X_CREATE_POST_WITH_URL_USD_MICROS = 200_000;
const X_MARKUP_BPS = 300;
const X_MARKUP_MULTIPLIER = 10_000 + X_MARKUP_BPS;
const MIN_PAYSTACK_NGN_KOBO = 5_000;
const MAX_PURCHASE_QUANTITY = 1_000;

function unitPriceUsdMicros() {
  return Math.ceil(X_CREATE_POST_USD_MICROS * X_MARKUP_MULTIPLIER / 10_000);
}

function retailPriceUsdMicros(providerPrice: number) { return Math.ceil(providerPrice * X_MARKUP_MULTIPLIER / 10_000); }

function unitPriceNgnKobo(rateMinor: number) {
  return Math.ceil(unitPriceUsdMicros() * rateMinor / 1_000_000);
}

function usd(micros: number) {
  return `${Math.floor(micros / 1_000_000)}.${String(micros % 1_000_000).padStart(6, "0")}`;
}

function ngn(kobo: number) {
  return `${Math.floor(kobo / 100)}.${String(kobo % 100).padStart(2, "0")}`;
}

function quote(quantity = 1) {
  const rateMinor = Math.round(env.X_API_USD_NGN_RATE * 100);
  const unitUsd = unitPriceUsdMicros();
  const unitNgn = unitPriceNgnKobo(rateMinor);
  return {
    provider: "X",
    providerOperation: "POST /2/tweets",
    providerUnitPriceUsd: "0.015000",
    postingPrices: [
      { operation: "Post: Create", endpoint: "POST /2/tweets", providerUnitPriceUsd: "0.015000", appUnitPriceUsd: usd(unitPriceUsdMicros()), appUnitPriceNgn: ngn(unitPriceNgnKobo(rateMinor)), note: "Post without a URL" },
      { operation: "Post: Create (with URL)", endpoint: "POST /2/tweets", providerUnitPriceUsd: "0.200000", appUnitPriceUsd: usd(retailPriceUsdMicros(X_CREATE_POST_WITH_URL_USD_MICROS)), appUnitPriceNgn: ngn(Math.ceil(retailPriceUsdMicros(X_CREATE_POST_WITH_URL_USD_MICROS) * rateMinor / 1_000_000)), note: "Post containing a URL" },
      { operation: "Post: Create (summoned)", endpoint: "POST /2/tweets", providerUnitPriceUsd: "0.010000", appUnitPriceUsd: usd(retailPriceUsdMicros(10_000)), appUnitPriceNgn: ngn(Math.ceil(retailPriceUsdMicros(10_000) * rateMinor / 1_000_000)), note: "Summoned post, when applicable" },
    ],
    markupPercent: 3,
    unitPriceUsd: usd(unitUsd),
    unitPriceNgn: ngn(unitNgn),
    quantity,
    totalUsd: usd(unitUsd * quantity),
    totalNgn: ngn(unitNgn * quantity),
    amountNgnMinor: unitNgn * quantity,
    currency: "NGN",
    fxRateNgnPerUsd: (rateMinor / 100).toFixed(2),
    fxRateSource: "X_API_USD_NGN_RATE configuration",
    minimumPurchaseQuantity: Math.ceil(MIN_PAYSTACK_NGN_KOBO / unitNgn),
    minimumCheckoutNgn: ngn(MIN_PAYSTACK_NGN_KOBO),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function getXPostBilling(userId: string, organizationId: string) {
  await requireBillingManager(userId, organizationId);
  const wallet = await prisma.xPostWallet.findUnique({ where: { organizationId } });
  return { pricing: quote(), availableCreditsUsd: usd(wallet?.availableCredits ?? 0) };
}

export async function initializeXPostCheckout(
  userId: string,
  organizationId: string,
  input: { quantity: number; billingEmail: string },
) {
  await requireBillingManager(userId, organizationId);
  if (!env.PAYSTACK_SECRET_KEY) throw new AppError(503, "PAYSTACK_NOT_CONFIGURED", "Paystack checkout is not configured");
  if (input.quantity > MAX_PURCHASE_QUANTITY) throw new AppError(400, "X_POST_PURCHASE_TOO_LARGE", `Buy no more than ${MAX_PURCHASE_QUANTITY} X post credits at a time`);
  const pricing = quote(input.quantity);
  if (input.quantity < pricing.minimumPurchaseQuantity) {
    throw new AppError(400, "X_POST_PURCHASE_BELOW_GATEWAY_MINIMUM", `Paystack requires at least ${pricing.minimumPurchaseQuantity} X post credits per checkout`, { minimumPurchaseQuantity: String(pricing.minimumPurchaseQuantity), minimumCheckoutNgn: pricing.minimumCheckoutNgn });
  }

  const actor = await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  if (!actor?.emailVerifiedAt) throw new AppError(403, "EMAIL_NOT_VERIFIED", "Email verification is required before billing operations");
  const reference = `XPOST_${randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const purchase = await prisma.xPostPurchase.create({ data: {
    organizationId,
    initiatedByUserId: userId,
    reference,
    quantity: input.quantity,
    amountMinor: pricing.amountNgnMinor,
    unitPriceUsdMicros: unitPriceUsdMicros(),
    fxRateNgnPerUsdMinor: Math.round(env.X_API_USD_NGN_RATE * 100),
    status: "INITIALIZING",
    expiresAt,
  } });

  try {
    const initialized = await new PaystackClient().initializeTransaction({
      email: input.billingEmail.trim().toLowerCase(),
      amount: purchase.amountMinor,
      currency: "NGN",
      reference,
      callbackUrl: env.PAYSTACK_CALLBACK_URL,
    });
    await prisma.xPostPurchase.update({ where: { id: purchase.id }, data: { status: "PENDING", authorizationUrl: initialized.authorization_url, accessCode: initialized.access_code } });
    return { reference, status: "PENDING", quantity: purchase.quantity, amountNgn: ngn(purchase.amountMinor), amountNgnMinor: purchase.amountMinor, itemizedCost: { lineItems: [{ description: "X API Post: Create credits", quantity: purchase.quantity, providerUnitPriceUsd: "0.015000", markupPercent: X_MARKUP_BPS / 100, unitPriceUsd: usd(unitPriceUsdMicros()), totalUsd: usd(unitPriceUsdMicros() * purchase.quantity) }], fxRateNgnPerUsd: pricing.fxRateNgnPerUsd, totalNgn: ngn(purchase.amountMinor), currency: "NGN", note: "This purchase funds the shared organization wallet. URL and summoned posts draw down the wallet at their listed rates." }, authorizationUrl: initialized.authorization_url, accessCode: initialized.access_code, expiresAt };
  } catch (error) {
    const unknown = error instanceof PaystackTransportError || (error instanceof PaystackApiError && error.outcomeUnknown);
    await prisma.xPostPurchase.update({ where: { id: purchase.id }, data: { status: unknown ? "UNKNOWN" : "FAILED" } });
    throw new AppError(unknown ? 503 : 502, unknown ? "X_POST_CHECKOUT_OUTCOME_UNKNOWN" : "X_POST_CHECKOUT_INITIALIZATION_FAILED", unknown ? "Payment initialization outcome is unknown; check the purchase status before retrying" : "Paystack could not initialize the X post credit checkout", { reference });
  }
}

async function creditPurchase(reference: string, organizationId?: string) {
  const purchase = await prisma.xPostPurchase.findUnique({ where: { reference } });
  if (!purchase || (organizationId && purchase.organizationId !== organizationId)) throw new AppError(404, "X_POST_CHECKOUT_NOT_FOUND", "The X post credit checkout was not found");
  const verified = record(await new PaystackClient().verifyTransaction(reference));
  const expectedAmount = verified?.amount;
  const expectedCurrency = verified?.currency;
  const expectedReference = verified?.reference;
  if (verified?.status !== "success") {
    if (verified?.status === "failed" || verified?.status === "abandoned") {
      await prisma.xPostPurchase.updateMany({ where: { id: purchase.id, status: { in: ["INITIALIZING", "PENDING", "UNKNOWN"] } }, data: { status: "FAILED" } });
      return { reference, status: "failed", credited: false };
    }
    return { reference, status: "pending", credited: false };
  }
  if (expectedAmount !== purchase.amountMinor || expectedCurrency !== "NGN" || expectedReference !== reference) {
    await prisma.xPostPurchase.updateMany({ where: { id: purchase.id, status: { in: ["INITIALIZING", "PENDING", "UNKNOWN"] } }, data: { status: "UNKNOWN" } });
    throw new AppError(409, "X_POST_PAYMENT_DETAILS_MISMATCH", "Paystack's payment details do not match this X post credit checkout");
  }
  const paidAtValue = verified?.paid_at;
  const paidAt = typeof paidAtValue === "string" && !Number.isNaN(Date.parse(paidAtValue)) ? new Date(paidAtValue) : new Date();
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.xPostPurchase.findUnique({ where: { id: purchase.id } });
    if (!current || current.status === "SUCCESS") return "already_credited";
    if (!["INITIALIZING", "PENDING", "UNKNOWN"].includes(current.status)) throw new AppError(409, "X_POST_CHECKOUT_ALREADY_FINALIZED", "This checkout has already been finalized");
    await tx.xPostPurchase.update({ where: { id: current.id }, data: { status: "SUCCESS", paidAt } });
    const creditValueUsdMicros = current.quantity * current.unitPriceUsdMicros;
    await tx.xPostWallet.upsert({ where: { organizationId: current.organizationId }, create: { organizationId: current.organizationId, availableCredits: creditValueUsdMicros }, update: { availableCredits: { increment: creditValueUsdMicros } } });
    await tx.auditLog.create({ data: { organizationId: current.organizationId, actorUserId: current.initiatedByUserId, action: "billing.x_post_credits_purchased", resourceType: "x_post_purchase", resourceId: current.id, metadata: { reference, quantity: current.quantity, amountNgnMinor: current.amountMinor, unitPriceUsdMicros: current.unitPriceUsdMicros, fxRateNgnPerUsdMinor: current.fxRateNgnPerUsdMinor } } });
    return "credited";
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return { reference, status: "success", credited: result === "credited", quantity: purchase.quantity };
}

export async function verifyXPostCheckout(userId: string, organizationId: string, reference: string) {
  await requireBillingManager(userId, organizationId);
  return creditPurchase(reference, organizationId);
}

export async function processXPostBillingWebhook(reference: string) {
  if (!reference.startsWith("XPOST_")) return false;
  const purchase = await prisma.xPostPurchase.findUnique({ where: { reference }, select: { id: true } });
  if (!purchase) return false;
  await creditPurchase(reference);
  return true;
}

export async function reserveXPostCredit(tx: Prisma.TransactionClient, organizationId: string, publishingJobId: string, text: string) {
  const withUrl = /(?:https?:\/\/|www\.)\S+/i.test(text);
  const amountUsdMicros = withUrl ? retailPriceUsdMicros(X_CREATE_POST_WITH_URL_USD_MICROS) : unitPriceUsdMicros();
  const operation = withUrl ? "POST_WITH_URL" : "POST_WITHOUT_URL";
  const wallet = await tx.xPostWallet.updateMany({ where: { organizationId, availableCredits: { gte: amountUsdMicros } }, data: { availableCredits: { decrement: amountUsdMicros } } });
  if (!wallet.count) throw new AppError(402, "X_POST_PREPAYMENT_REQUIRED", "Buy X post credits before scheduling content for X", { pricingEndpoint: "/v1/billing/x/pricing", checkoutEndpoint: "/v1/billing/x/checkout", requiredCreditsUsd: usd(amountUsdMicros), operation });
  await tx.xPostCharge.create({ data: { organizationId, publishingJobId, status: "RESERVED", amountUsdMicros, operation } });
}

export async function consumeXPostCredit(publishingJobId: string) {
  await prisma.xPostCharge.updateMany({ where: { publishingJobId, status: "RESERVED" }, data: { status: "CONSUMED" } });
}

export async function releaseXPostCredit(tx: Prisma.TransactionClient, publishingJobId: string) {
  const charge = await tx.xPostCharge.findUnique({ where: { publishingJobId } });
  if (!charge || charge.status !== "RESERVED") return false;
  const changed = await tx.xPostCharge.updateMany({ where: { id: charge.id, status: "RESERVED" }, data: { status: "RELEASED" } });
  if (changed.count) await tx.xPostWallet.update({ where: { organizationId: charge.organizationId }, data: { availableCredits: { increment: charge.amountUsdMicros } } });
  return Boolean(changed.count);
}

export async function releaseXPostCreditByJob(publishingJobId: string) {
  return prisma.$transaction((tx) => releaseXPostCredit(tx, publishingJobId));
}

export async function listXPostBillingHistory(userId: string, organizationId: string, limit = 50) {
  await requireBillingManager(userId, organizationId);
  const [wallet, purchases, charges] = await Promise.all([
    prisma.xPostWallet.findUnique({ where: { organizationId }, select: { availableCredits: true } }),
    prisma.xPostPurchase.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: limit, select: { reference: true, quantity: true, amountMinor: true, unitPriceUsdMicros: true, fxRateNgnPerUsdMinor: true, status: true, paidAt: true, createdAt: true } }),
    prisma.xPostCharge.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: limit, include: { publishingJob: { select: { contentId: true, platformAccount: { select: { displayName: true } } } } } }),
  ]);
  return { availableCreditsUsd: usd(wallet?.availableCredits ?? 0), purchases, charges };
}
