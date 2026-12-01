import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember, requireRole } from "../../Middlewares/organization-context.js";
import { PaystackClient } from "../../Services/paystack-client.js";

type CatalogEntry = {
  tier: "TEAM_2_20" | "TEAM_21_50" | "TEAM_51_100";
  interval: "MONTHLY" | "BIANNUALLY" | "ANNUALLY";
  currency: "USD" | "NGN";
  amountMinor: number;
  paystackPlanCode: string;
  name: string;
  active?: boolean;
  version?: number;
};

function catalog(): CatalogEntry[] {
  if (!env.BILLING_PLAN_CATALOG_JSON.trim()) return [];
  try {
    const parsed = JSON.parse(env.BILLING_PLAN_CATALOG_JSON) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as CatalogEntry[];
  } catch {
    throw new AppError(500, "BILLING_PLAN_CATALOG_INVALID", "BILLING_PLAN_CATALOG_JSON is invalid");
  }
}

export async function syncBillingPlans() {
  const entries = catalog();
  if (!entries.length) return [];
  return prisma.$transaction(async (tx) => {
    const saved = [];
    for (const entry of entries) {
      if (!entry.paystackPlanCode || !Number.isSafeInteger(entry.amountMinor) || entry.amountMinor <= 0) {
        throw new AppError(500, "BILLING_PLAN_CATALOG_INVALID", "Plan amount and Paystack plan code are required");
      }
      const existing = await tx.billingPlan.findFirst({
        where: {
          tier: entry.tier,
          interval: entry.interval,
          currency: entry.currency,
          version: entry.version ?? 1,
        },
      });
      if (existing) {
        saved.push(await tx.billingPlan.update({
          where: { id: existing.id },
          data: {
            amountMinor: entry.amountMinor,
            paystackPlanCode: entry.paystackPlanCode,
            name: entry.name,
            active: entry.active !== false,
            entitlements: {
              social: true,
              communityMessaging: true,
              publishingPlatforms: true,
            } satisfies Prisma.InputJsonObject,
          },
        }));
      } else {
        saved.push(await tx.billingPlan.create({
          data: {
            tier: entry.tier,
            interval: entry.interval,
            currency: entry.currency,
            amountMinor: entry.amountMinor,
            paystackPlanCode: entry.paystackPlanCode,
            name: entry.name,
            active: entry.active !== false,
            version: entry.version ?? 1,
            entitlements: {
              social: true,
              communityMessaging: true,
              publishingPlatforms: true,
            } satisfies Prisma.InputJsonObject,
          },
        }));
      }
    }
    return saved;
  });
}

export async function listBillingPlans() {
  await syncBillingPlans();
  return prisma.billingPlan.findMany({
    where: { active: true },
    orderBy: [{ tier: "asc" }, { interval: "asc" }, { currency: "asc" }],
    select: { id: true, tier: true, interval: true, currency: true, amountMinor: true, name: true, version: true, active: true },
  });
}

export async function getOrganizationSubscription(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const subscription = await prisma.organizationSubscription.upsert({
    where: { organizationId },
    update: {},
    create: { organizationId, tier: "FREE", status: "FREE", currency: env.BILLING_DEFAULT_CURRENCY },
  });
  return subscription;
}

function tierCapacity(tier: "TEAM_2_20" | "TEAM_21_50" | "TEAM_51_100"): [number, number] {
  if (tier === "TEAM_2_20") return [2, 20];
  if (tier === "TEAM_21_50") return [21, 50];
  return [51, 100];
}

export function isPaidEntitlementActive(
  status: "FREE" | "PENDING_PAYMENT" | "ACTIVE" | "NON_RENEWING" | "PAST_DUE" | "ATTENTION" | "GRACE_PERIOD" | "EXPIRED" | "CANCELLED" | "INCOMPLETE",
  graceEndsAt: Date | null,
  now = new Date(),
): boolean {
  if (status === "ACTIVE" || status === "NON_RENEWING") return true;
  return status === "GRACE_PERIOD" && graceEndsAt !== null && graceEndsAt > now;
}

export async function initializeBillingCheckout(
  actorUserId: string,
  organizationId: string,
  input: { planId: string; currency: "USD" | "NGN"; billingEmail: string },
  correlationId: string,
) {
  return prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: { organization: { select: { ownerUserId: true } } },
    });
    if (!actor || actor.status !== "ACTIVE") throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    requireRole(actor, actorUserId, ["OWNER", "ADMIN"]);

    const user = await tx.user.findUnique({ where: { id: actorUserId }, select: { emailVerifiedAt: true, displayName: true } });
    if (!user?.emailVerifiedAt) throw new AppError(403, "EMAIL_NOT_VERIFIED", "Email verification is required before billing operations");

    const memberCount = await tx.membership.count({ where: { organizationId, status: "ACTIVE" } });
    const plan = await tx.billingPlan.findFirst({
      where: { id: input.planId, active: true, currency: input.currency },
    });
    if (!plan) throw new AppError(404, "BILLING_PLAN_NOT_AVAILABLE", "The selected active plan and currency are not available");
    if (plan.tier === "FREE") throw new AppError(400, "FREE_PLAN_CHECKOUT_NOT_SUPPORTED", "The free plan cannot be purchased");
    const [minimum, maximum] = tierCapacity(plan.tier);
    if (memberCount < minimum || memberCount > maximum) {
      throw new AppError(409, "MEMBER_CAPACITY_MISMATCH",
        `This plan supports ${minimum} to ${maximum} members; the organization has ${memberCount}`);
    }

    const existing = await tx.organizationSubscription.findUnique({ where: { organizationId } });
    if (existing?.status === "ACTIVE" || existing?.status === "PENDING_PAYMENT") {
      throw new AppError(409, "SUBSCRIPTION_OPERATION_IN_PROGRESS", "An active or pending subscription operation already exists");
    }

    const billingEmail = input.billingEmail.trim().toLowerCase();
    let billingCustomer = await tx.billingCustomer.findUnique({ where: { organizationId } });
    const paystack = new PaystackClient();
    if (!billingCustomer || billingCustomer.billingEmail !== billingEmail) {
      if (!billingCustomer) {
        const created = await paystack.createCustomer({
          email: billingEmail,
          first_name: user.displayName.slice(0, 50),
        });
        billingCustomer = await tx.billingCustomer.create({
          data: {
            organizationId,
            billingEmail,
            providerCustomerCode: created.customer_code,
            providerCustomerId: String(created.id),
          },
        });
      }
    }

    const reference = `DS_${randomBytes(18).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const transaction = await tx.paymentTransaction.create({
      data: {
        id: randomUUID(),
        organizationId,
        planId: plan.id,
        initiatedByUserId: actorUserId,
        internalReference: reference,
        amountMinor: plan.amountMinor,
        currency: input.currency,
        status: "INITIALIZING",
        expiresAt,
      },
    });

    let initialized;
    try {
      initialized = await paystack.initializeTransaction({
        email: billingEmail,
        amount: plan.amountMinor,
        currency: input.currency,
        reference,
        plan: plan.paystackPlanCode,
        callbackUrl: `${env.PAYSTACK_CALLBACK_URL}?reference=${encodeURIComponent(reference)}`,
      });
    } catch (error) {
      await tx.paymentTransaction.update({
        where: { id: transaction.id },
        data: { status: "FAILED", providerResponse: { error: error instanceof Error ? error.message : "Paystack initialization failed" } satisfies Prisma.InputJsonObject },
      });
      throw new AppError(502, "PAYSTACK_INITIALIZATION_FAILED", "Could not initialize Paystack checkout");
    }

    await tx.paymentTransaction.update({
      where: { id: transaction.id },
      data: {
        status: "PENDING",
        authorizationUrl: initialized.authorization_url,
        accessCode: initialized.access_code,
        providerResponse: { initializedReference: initialized.reference } satisfies Prisma.InputJsonObject,
      },
    });
    await tx.organizationSubscription.upsert({
      where: { organizationId },
      update: { status: "PENDING_PAYMENT", tier: plan.tier, planId: plan.id, interval: plan.interval, currency: plan.currency },
      create: { organizationId, status: "PENDING_PAYMENT", tier: plan.tier, planId: plan.id, interval: plan.interval, currency: plan.currency },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "billing.checkout_initialized",
        resourceType: "payment_transaction",
        resourceId: transaction.id,
        metadata: { reference, planId: plan.id, amountMinor: plan.amountMinor, currency: plan.currency },
        correlationId,
      },
    });
    return { reference, authorizationUrl: initialized.authorization_url, accessCode: initialized.access_code, expiresAt };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reserveFreeAllowance(
  organizationId: string,
  operationKey: string,
  allowanceDate: string,
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.usageRecord.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } });
    if (existing) return { allowed: true, reservationId: null, retry: true };

    const reservations = await tx.usageReservation.count({
      where: { organizationId, allowanceDate, status: "RESERVED" },
    });
    if (reservations >= 1) return { allowed: false, reservationId: null, retry: false };

    const reservation = await tx.usageReservation.create({
      data: {
        organizationId,
        operationKey,
        allowanceDate,
        status: "RESERVED",
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });
    return { allowed: true, reservationId: reservation.id, retry: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function finalizeFreeAllowance(
  organizationId: string,
  operationKey: string,
  allowanceDate: string,
  action: string,
  metadata: Prisma.InputJsonObject = {},
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.usageRecord.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } });
    if (existing) return existing;
    const reservation = await tx.usageReservation.findUnique({
      where: { organizationId_operationKey: { organizationId, operationKey } },
    });
    if (!reservation || reservation.status !== "RESERVED" || reservation.allowanceDate !== allowanceDate) {
      throw new AppError(409, "USAGE_RESERVATION_NOT_FOUND", "A matching usage reservation was not found");
    }
    await tx.usageReservation.update({
      where: { id: reservation.id },
      data: { status: "FINALIZED", finalizedAt: new Date() },
    });
    return tx.usageRecord.create({
      data: { organizationId, operationKey, allowanceDate, action, metadata },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function releaseFreeAllowance(organizationId: string, operationKey: string) {
  await prisma.usageReservation.updateMany({
    where: { organizationId, operationKey, status: "RESERVED" },
    data: { status: "RELEASED" },
  });
}

export async function evaluateEntitlements(userId: string, organizationId: string) {
  const membership = await requireOrganizationMember(userId, organizationId);
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { ownerUserId: true },
  });
  if (!organization) throw new AppError(404, "ORGANIZATION_NOT_FOUND", "Organization not found");
  const subscription = await getOrganizationSubscription(userId, organizationId);
  const memberCount = await prisma.membership.count({ where: { organizationId, status: "ACTIVE" } });
  const paidActive = isPaidEntitlementActive(subscription.status, subscription.graceEndsAt);
  if (membership.role === "OWNER" && organization.ownerUserId === userId && memberCount === 1) {
    return {
      tier: paidActive ? subscription.tier : "FREE",
      memberCapacity: paidActive ? (subscription.tier === "TEAM_2_20" ? 20 : subscription.tier === "TEAM_21_50" ? 50 : subscription.tier === "TEAM_51_100" ? 100 : 1) : 1,
      social: true,
      communityMessaging: paidActive,
      publishingPlatforms: paidActive,
      freeDailyPublishingAllowed: !paidActive,
    };
  }
  return {
    tier: paidActive ? subscription.tier : "FREE",
    memberCapacity: paidActive ? (subscription.tier === "TEAM_2_20" ? 20 : subscription.tier === "TEAM_21_50" ? 50 : subscription.tier === "TEAM_51_100" ? 100 : 1) : 1,
    social: paidActive,
    communityMessaging: paidActive,
    publishingPlatforms: paidActive,
    freeDailyPublishingAllowed: false,
  };
}
