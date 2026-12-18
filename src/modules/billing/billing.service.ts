import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, type ExternalPlatform } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../Utils/errors.js";
import { requireOrganizationMember } from "../../Middlewares/organization-context.js";
import {
  PaystackApiError,
  PaystackClient,
  PaystackTransportError,
} from "../../Services/paystack-client.js";
import { decryptAuthorizationCode } from "./authorization-crypto.js";
import { getPaystackRequestedAmount, matchesPaystackAmount, toPaystackAmount } from "./paystack-amount.js";
import { hasPermission, type AccessGrant } from "../organizations/access-policy.js";

type BillingMembership = {
  role: AccessGrant["membershipRole"];
  organization: { ownerUserId: string };
  permissions: AccessGrant["permissions"];
};

export async function requireBillingManager(userId: string, organizationId: string) {
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: {
      organization: { select: { ownerUserId: true } },
      permissions: { select: { permission: true, category: true } },
    },
  });
  if (!membership || membership.status !== "ACTIVE") {
    throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
  }
  assertCanManageBilling(userId, membership);
  return membership;
}

function assertCanManageBilling(userId: string, membership: BillingMembership) {
  if (!hasPermission({
    membershipRole: membership.role,
    isOrganizationOwner: membership.organization.ownerUserId === userId,
    permissions: membership.permissions,
    categoryRoles: [],
  }, "MANAGE_SUBSCRIPTION")) {
    throw new AppError(403, "ORGANIZATION_PERMISSION_DENIED", "You do not have permission to manage billing");
  }
}

export async function listBillingPlans() {
  const plans = await prisma.billingPlan.findMany({
    where: { active: true },
    orderBy: [{ tier: "asc" }, { interval: "asc" }, { currency: "asc" }],
    select: {
      id: true,
      tier: true,
      interval: true,
      currency: true,
      minMembers: true,
      maxMembers: true,
      amountMinor: true,
      sourceNgnAmountMinor: true,
      discountBasisPoints: true,
      fxRateNgnPerUsd: true,
      name: true,
      version: true,
      paystackPlanCode: true,
    },
  });
  return plans.map(({ paystackPlanCode, amountMinor, sourceNgnAmountMinor, ...plan }) => {
    const { minMembers, maxMembers } = plan;
    return {
      ...plan,
      amountMinor: toPaystackAmount(amountMinor),
      sourceNgnAmountMinor: sourceNgnAmountMinor === null ? null : toPaystackAmount(sourceNgnAmountMinor),
      name: plan.name,
      minMembers,
      maxMembers,
      checkoutAvailable: Boolean(paystackPlanCode),
      description: plan.tier === "SOLO_1" ? "Unlimited social publishing for one member." : `Supports up to ${maxMembers} active organization members; suited to teams of ${minMembers}–${maxMembers}.`,
      benefits: plan.tier === "SOLO_1" ? [
        "Unlimited posting to connected social accounts",
        "One active organization member",
        "Community and messaging features are not included",
        "Publishing channels are not included",
      ] : [
        "Unlimited daily social publishing across connected accounts",
        "Community and messaging management, including supported WhatsApp and Instagram workflows",
        "Access to supported publishing channels",
        "Organization review and approval workflows",
        `Up to ${maxMembers} active organization members`,
      ],
      accountOwnership: "Each member connects and retains their own authorized social accounts. A connected account cannot be transferred to another member.",
    };
  });
}

export async function getOrganizationSubscription(userId: string, organizationId: string) {
  await requireOrganizationMember(userId, organizationId);
  const subscription = await prisma.organizationSubscription.upsert({
    where: { organizationId },
    update: {},
    create: { organizationId, tier: "FREE", status: "FREE", currency: env.BILLING_DEFAULT_CURRENCY },
    include: { plan: { select: { maxMembers: true } } },
  });
  return subscription;
}
function tierCapacity(
  tier: "FREE" | "SOLO_1" | "TEAM_1_4" | "TEAM_5_10" | "TEAM_11_20",
): [number, number] {
  switch (tier) {
    case "FREE":
    case "SOLO_1":
      return [1, 1];
    case "TEAM_1_4":
      return [1, 4];
    case "TEAM_5_10":
      return [5, 10];
    case "TEAM_11_20":
      return [11, 20];
  }
}

function memberCapacityFor(
  tier: "FREE" | "SOLO_1" | "TEAM_1_4" | "TEAM_5_10" | "TEAM_11_20",
  configuredMaximum?: number | null,
): number {
  return configuredMaximum ?? tierCapacity(tier)[1];
}

export function isPaidEntitlementActive(
  status: "FREE" | "PENDING_PAYMENT" | "ACTIVE" | "NON_RENEWING" | "PAST_DUE" | "ATTENTION" | "GRACE_PERIOD" | "EXPIRED" | "CANCELLED" | "INCOMPLETE",
  graceEndsAt: Date | null,
  now = new Date(),
  currentPeriodEnd: Date | null = null,
): boolean {
  if (status === "ACTIVE") return true;
  if (status === "NON_RENEWING") return currentPeriodEnd !== null && currentPeriodEnd > now;
  return status === "GRACE_PERIOD" && graceEndsAt !== null && graceEndsAt > now;
}

export async function assertOrganizationMemberCapacity(
  tx: Prisma.TransactionClient,
  organizationId: string,
  additionalMembers: number,
  includePendingInvitations = false,
) {
  const [subscription, activeMemberCount, pendingInvitationCount] = await Promise.all([
    tx.organizationSubscription.findUnique({
      where: { organizationId },
      select: { tier: true, status: true, graceEndsAt: true, currentPeriodEnd: true, plan: { select: { maxMembers: true } } },
    }),
    tx.membership.count({ where: { organizationId, status: "ACTIVE" } }),
    includePendingInvitations
      ? tx.organizationInvitation.count({
          where: { organizationId, status: "PENDING", expiresAt: { gt: new Date() } },
        })
      : Promise.resolve(0),
  ]);
  const paidActive = subscription
    ? isPaidEntitlementActive(subscription.status, subscription.graceEndsAt, new Date(), subscription.currentPeriodEnd)
    : false;
  // Free access limits publishing, not collaboration. Paid plans still enforce
  // their configured seat limit; free organizations can invite any number of
  // members who can help manage the workspace.
  if (!paidActive) return;
  const memberCapacity = subscription
    ? memberCapacityFor(subscription.tier, subscription.plan?.maxMembers)
    : 1;
  const requestedMembers = activeMemberCount + pendingInvitationCount + additionalMembers;
  if (requestedMembers > memberCapacity) {
    throw new AppError(409, "MEMBER_CAPACITY_EXCEEDED",
      `This subscription allows ${memberCapacity} active members; ${activeMemberCount} are currently active`);
  }
}

export async function initializeBillingCheckout(
  actorUserId: string,
  organizationId: string,
  input: { planId: string; currency: "USD" | "NGN"; billingEmail: string },
  correlationId: string,
) {
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new AppError(503, "PAYSTACK_NOT_CONFIGURED", "Paystack checkout is not configured");
  }

  const reference = `DS_${randomBytes(18).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const checkout = await prisma.$transaction(async (tx) => {
    const actor = await tx.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      include: {
        organization: { select: { ownerUserId: true } },
        permissions: { select: { permission: true, category: true } },
      },
    });
    if (!actor || actor.status !== "ACTIVE") throw new AppError(403, "ORGANIZATION_ACCESS_DENIED", "You do not have access to this organization");
    assertCanManageBilling(actorUserId, actor);

    const user = await tx.user.findUnique({ where: { id: actorUserId }, select: { emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) throw new AppError(403, "EMAIL_NOT_VERIFIED", "Email verification is required before billing operations");

    const memberCount = await tx.membership.count({ where: { organizationId, status: "ACTIVE" } });
    const plan = await tx.billingPlan.findFirst({
      where: { id: input.planId, active: true, currency: input.currency },
    });
    if (!plan) throw new AppError(404, "BILLING_PLAN_NOT_AVAILABLE", "The selected active plan and currency are not available");
    if (!plan.paystackPlanCode) {
      throw new AppError(503, "BILLING_PLAN_NOT_CONFIGURED", "This plan is not configured for Paystack checkout yet");
    }
    if (plan.tier === "FREE") throw new AppError(400, "FREE_PLAN_CHECKOUT_NOT_SUPPORTED", "The free plan cannot be purchased");
    const { maxMembers: maximum } = plan;
    if (memberCount > maximum) {
      throw new AppError(409, "MEMBER_CAPACITY_MISMATCH",
        `This plan supports up to ${maximum} members; the organization has ${memberCount}`);
    }

    const existing = await tx.organizationSubscription.findUnique({ where: { organizationId } });
    if (existing && ["ACTIVE", "NON_RENEWING", "PAST_DUE", "GRACE_PERIOD", "ATTENTION", "PENDING_PAYMENT"].includes(existing.status)) {
      throw new AppError(409, "SUBSCRIPTION_OPERATION_IN_PROGRESS", "An active or pending subscription operation already exists");
    }

    const activeAttempt = await tx.paymentTransaction.findFirst({
      where: {
        organizationId,
        status: { in: ["INITIALIZING", "PENDING", "UNKNOWN"] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (activeAttempt) {
      if (activeAttempt.status === "PENDING" && activeAttempt.authorizationUrl && activeAttempt.expiresAt > new Date()) {
        return {
          kind: "existing" as const,
          reference: activeAttempt.internalReference,
          authorizationUrl: activeAttempt.authorizationUrl,
          accessCode: activeAttempt.accessCode,
          expiresAt: activeAttempt.expiresAt,
        };
      }
      throw new AppError(
        409,
        "CHECKOUT_OUTCOME_UNRESOLVED",
        `Checkout ${activeAttempt.internalReference} is still being initialized or needs reconciliation; do not retry yet`,
        { reference: activeAttempt.internalReference },
      );
    }

    const billingEmail = input.billingEmail.trim().toLowerCase();
    const subscription = await tx.organizationSubscription.upsert({
      where: { organizationId },
      update: { pendingPlanId: plan.id, pendingPlanEffectiveAt: null },
      create: {
        organizationId,
        tier: "FREE",
        status: "FREE",
        currency: env.BILLING_DEFAULT_CURRENCY,
        pendingPlanId: plan.id,
      },
    });
    const transaction = await tx.paymentTransaction.create({
      data: {
        id: randomUUID(),
        organizationId,
        subscriptionId: subscription.id,
        planId: plan.id,
        initiatedByUserId: actorUserId,
        internalReference: reference,
        amountMinor: plan.amountMinor,
        currency: input.currency,
        status: "INITIALIZING",
        expiresAt,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "billing.checkout_initialized",
        resourceType: "payment_transaction",
        resourceId: transaction.id,
        metadata: { reference, planId: plan.id, amountMinor: plan.amountMinor.toString(), currency: plan.currency },
        correlationId,
      },
    });
    return {
      kind: "new" as const,
      transactionId: transaction.id,
      planId: plan.id,
      planCode: plan.paystackPlanCode!,
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      billingEmail,
      reference,
      expiresAt,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if (checkout.kind === "existing") return checkout;

  let initialized: unknown;
  try {
    initialized = await new PaystackClient().initializeTransaction({
      email: checkout.billingEmail,
      amount: toPaystackAmount(checkout.amountMinor),
      currency: checkout.currency,
      reference: checkout.reference,
      plan: checkout.planCode,
      callbackUrl: `${env.PAYSTACK_CALLBACK_URL}?reference=${encodeURIComponent(checkout.reference)}`,
    });
  } catch (error) {
    if (!(error instanceof PaystackApiError || error instanceof PaystackTransportError)) throw error;

    const outcomeUnknown = error instanceof PaystackTransportError || error.outcomeUnknown;
    await prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.update({
        where: { id: checkout.transactionId },
        data: { status: outcomeUnknown ? "UNKNOWN" : "FAILED" },
      });
      if (!outcomeUnknown) {
        await tx.organizationSubscription.updateMany({
          where: { organizationId, pendingPlanId: checkout.planId },
          data: { pendingPlanId: null, pendingPlanEffectiveAt: null },
        });
      }
    });

    if (outcomeUnknown) {
      throw new AppError(
        503,
        "PAYMENT_INITIALIZATION_UNKNOWN",
        `Paystack's response could not be confirmed for checkout ${checkout.reference}; verify its status before retrying`,
        { reference: checkout.reference },
      );
    }
    throw new AppError(502, "PAYSTACK_INITIALIZATION_FAILED", "Paystack rejected checkout initialization");
  }

  const initializedData = recordValue(initialized);
  const authorizationUrlValue = initializedData?.authorization_url;
  const accessCode = initializedData?.access_code;
  const initializedReference = initializedData?.reference;
  let authorizationUrl: URL | undefined;
  if (typeof authorizationUrlValue === "string") {
    try {
      authorizationUrl = new URL(authorizationUrlValue);
    } catch {
      authorizationUrl = undefined;
    }
  }
  if (
    !authorizationUrl
    || authorizationUrl.protocol !== "https:"
    || typeof accessCode !== "string"
    || accessCode.length === 0
    || initializedReference !== checkout.reference
  ) {
    await prisma.paymentTransaction.update({
      where: { id: checkout.transactionId },
      data: { status: "UNKNOWN" },
    });
    throw new AppError(
      502,
      "PAYSTACK_INITIALIZATION_INVALID",
      `Paystack returned an invalid checkout response for reference ${checkout.reference}`,
      { reference: checkout.reference },
    );
  }

  await prisma.paymentTransaction.update({
    where: { id: checkout.transactionId },
    data: {
      status: "PENDING",
      authorizationUrl: authorizationUrl.href,
      accessCode,
      providerReference: checkout.reference,
      initializedAt: new Date(),
    },
  });
  return {
    reference: checkout.reference,
    authorizationUrl: authorizationUrl.href,
    accessCode,
    expiresAt: checkout.expiresAt,
  };
}

export function addBillingPeriod(start: Date, interval: "MONTHLY" | "BIANNUALLY" | "ANNUALLY"): Date {
  const months = interval === "MONTHLY" ? 1 : interval === "BIANNUALLY" ? 6 : 12;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

async function verifyCheckoutReference(
  organizationId: string,
  reference: string,
) {
  const payment = await prisma.paymentTransaction.findFirst({
    where: { organizationId, internalReference: reference },
    include: { plan: true },
  });
  if (!payment) throw new AppError(404, "CHECKOUT_NOT_FOUND", "Checkout reference was not found");
  if (payment.status === "SUCCESS") {
    return { reference, status: "success", verified: true };
  }
  if (["FAILED", "ABANDONED", "REVERSED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status)) {
    return { reference, status: payment.status.toLowerCase(), verified: false };
  }
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new AppError(503, "PAYSTACK_NOT_CONFIGURED", "Paystack verification is not configured");
  }

  let verified: Record<string, unknown>;
  try {
    verified = await new PaystackClient().verifyTransaction(reference);
  } catch (error) {
    if (!(error instanceof PaystackApiError || error instanceof PaystackTransportError)) throw error;
    throw new AppError(502, "PAYSTACK_VERIFICATION_FAILED", "Paystack could not verify this checkout reference");
  }

  const providerStatus = verified.status;
  if (providerStatus === "failed" || providerStatus === "abandoned") {
    const finalStatus = providerStatus === "failed" ? "FAILED" : "ABANDONED";
    await prisma.$transaction(async (tx) => {
      await tx.paymentTransaction.updateMany({
        where: { id: payment.id, status: { in: ["INITIALIZING", "PENDING", "UNKNOWN"] } },
        data: { status: finalStatus, verifiedAt: new Date() },
      });
      await tx.organizationSubscription.updateMany({
        where: { organizationId, pendingPlanId: payment.planId },
        data: { pendingPlanId: null, pendingPlanEffectiveAt: null },
      });
    });
    return { reference, status: providerStatus, verified: true };
  }
  if (providerStatus !== "success") {
    return { reference, status: "pending", verified: false };
  }

  const providerReference = verified.reference;
  const amount = getPaystackRequestedAmount(verified);
  const currency = verified.currency;
  const providerId = verified.id;
  if (
    providerReference !== payment.internalReference
    || !matchesPaystackAmount(amount, payment.amountMinor)
    || currency !== payment.currency
    || (typeof providerId !== "number" && typeof providerId !== "string")
  ) {
    await prisma.paymentTransaction.updateMany({
      where: { id: payment.id, status: { in: ["INITIALIZING", "PENDING", "UNKNOWN"] } },
      data: { status: "UNKNOWN", verifiedAt: new Date() },
    });
    throw new AppError(
      409,
      "PAYMENT_DETAILS_MISMATCH",
      "Paystack's verified payment details do not match this checkout",
      { reference: payment.internalReference },
    );
  }

  const paidAtValue = verified.paid_at;
  const paidAt = typeof paidAtValue === "string" && !Number.isNaN(Date.parse(paidAtValue))
    ? new Date(paidAtValue)
    : new Date();
  const customer = recordValue(verified.customer);
  const result = await prisma.$transaction(async (tx) => {
    const currentPayment = await tx.paymentTransaction.findUnique({ where: { id: payment.id } });
    if (!currentPayment || currentPayment.status === "SUCCESS") return "already_processed";
    if (!["INITIALIZING", "PENDING", "UNKNOWN"].includes(currentPayment.status)) {
      throw new AppError(409, "CHECKOUT_ALREADY_FINALIZED", "This checkout has already been finalized");
    }
    const subscription = await tx.organizationSubscription.findUnique({
      where: { organizationId },
    });
    if (!subscription || subscription.pendingPlanId !== payment.planId) {
      await tx.paymentTransaction.update({
        where: { id: payment.id },
        data: { status: "UNKNOWN", verifiedAt: new Date() },
      });
      return "plan_mismatch";
    }

    const customerCode = typeof customer?.customer_code === "string" ? customer.customer_code : null;
    const customerEmail = typeof customer?.email === "string" ? customer.email : null;
    let billingCustomerId = subscription.billingCustomerId;
    if (customerCode && customerEmail) {
      const billingCustomer = await tx.billingCustomer.upsert({
        where: { organizationId },
        update: {
          billingEmail: customerEmail,
          providerCustomerCode: customerCode,
          providerCustomerId: customer?.id === undefined ? null : String(customer.id),
        },
        create: {
          organizationId,
          billingEmail: customerEmail,
          providerCustomerCode: customerCode,
          providerCustomerId: customer?.id === undefined ? null : String(customer.id),
        },
      });
      billingCustomerId = billingCustomer.id;
    }

    await tx.paymentTransaction.update({
      where: { id: payment.id },
      data: {
        status: "SUCCESS",
        billingCustomerId,
        providerReference: payment.internalReference,
        providerTransactionId: String(providerId),
        channel: typeof verified.channel === "string" ? verified.channel : null,
        verifiedAt: new Date(),
        paidAt,
      },
    });
    await tx.organizationSubscription.update({
      where: { id: subscription.id },
      data: {
        planId: payment.planId,
        pendingPlanId: null,
        pendingPlanEffectiveAt: null,
        tier: payment.plan.tier,
        status: "ACTIVE",
        interval: payment.plan.interval,
        currency: payment.plan.currency,
        amountMinor: payment.amountMinor,
        billingCustomerId,
        providerPlanCode: payment.plan.paystackPlanCode,
        providerCustomerCode: customerCode ?? subscription.providerCustomerCode,
        currentPeriodStart: paidAt,
        currentPeriodEnd: addBillingPeriod(paidAt, payment.plan.interval),
        nextPaymentAt: addBillingPeriod(paidAt, payment.plan.interval),
        graceEndsAt: null,
        renews: true,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        lastSyncedAt: new Date(),
      },
    });
    await tx.billingInvoice.upsert({
      where: { paymentTransactionId: payment.id },
      update: { status: "PAID", paidAt, periodStart: paidAt, periodEnd: addBillingPeriod(paidAt, payment.plan.interval) },
      create: {
        organizationId,
        subscriptionId: subscription.id,
        paymentTransactionId: payment.id,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        status: "PAID",
        paidAt,
        periodStart: paidAt,
        periodEnd: addBillingPeriod(paidAt, payment.plan.interval),
      },
    });
    return "fulfilled";
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  if (result === "plan_mismatch") {
    throw new AppError(409, "SUBSCRIPTION_PLAN_MISMATCH", "The pending subscription plan no longer matches this checkout");
  }
  return { reference, status: "success", verified: true };
}

async function processRecurringCharge(
  organizationId: string,
  subscriptionId: string,
  reference: string,
) {
  const subscription = await prisma.organizationSubscription.findUnique({
    where: { id: subscriptionId },
    include: { plan: true, organization: { select: { ownerUserId: true } } },
  });
  if (!subscription || !subscription.plan || !subscription.planId || !subscription.billingCustomerId
    || !subscription.providerCustomerCode || subscription.amountMinor === null) {
    throw new AppError(503, "RECURRING_SUBSCRIPTION_INCOMPLETE", "The recurring subscription is missing payment details");
  }
  const planId = subscription.planId;
  const billingCustomerId = subscription.billingCustomerId;
  const amountMinor = subscription.amountMinor;
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new AppError(503, "PAYSTACK_NOT_CONFIGURED", "Paystack verification is not configured");
  }

  let verified: Record<string, unknown>;
  try {
    verified = await new PaystackClient().verifyTransaction(reference);
  } catch (error) {
    if (!(error instanceof PaystackApiError || error instanceof PaystackTransportError)) throw error;
    throw new AppError(503, "PAYSTACK_VERIFICATION_FAILED", "Paystack could not verify the recurring charge");
  }

  const customer = recordValue(verified.customer);
  const providerId = verified.id;
  if (
    verified.status !== "success"
    || verified.reference !== reference
    || !matchesPaystackAmount(getPaystackRequestedAmount(verified), subscription.amountMinor)
    || verified.currency !== subscription.currency
    || customer?.customer_code !== subscription.providerCustomerCode
    || (typeof providerId !== "number" && typeof providerId !== "string")
  ) {
    await prisma.organizationSubscription.update({
      where: { id: subscription.id },
      data: { status: "ATTENTION", providerStatus: "payment_details_mismatch", lastSyncedAt: new Date() },
    });
    throw new AppError(409, "RECURRING_PAYMENT_DETAILS_MISMATCH", "Paystack's recurring charge does not match the subscription");
  }

  const existing = await prisma.paymentTransaction.findFirst({
    where: {
      OR: [
        { providerReference: reference },
        { providerTransactionId: String(providerId) },
      ],
    },
    select: { id: true },
  });
  if (existing) return;

  const paidAtValue = verified.paid_at;
  const paidAt = typeof paidAtValue === "string" && !Number.isNaN(Date.parse(paidAtValue))
    ? new Date(paidAtValue)
    : new Date();
  const periodStart = subscription.currentPeriodEnd && subscription.currentPeriodEnd > paidAt
    ? subscription.currentPeriodEnd
    : paidAt;
  const periodEnd = addBillingPeriod(periodStart, subscription.plan.interval);
  const remainsNonRenewing = subscription.status === "NON_RENEWING" || subscription.cancelAtPeriodEnd;
  const internalReference = reference.length <= 125
    ? `PS_${reference}`
    : `PS_${createHash("sha256").update(reference).digest("hex")}`;

  await prisma.$transaction(async (tx) => {
    const alreadyRecorded = await tx.paymentTransaction.findFirst({
      where: {
        OR: [
          { providerReference: reference },
          { providerTransactionId: String(providerId) },
        ],
      },
      select: { id: true },
    });
    if (alreadyRecorded) return;

    const payment = await tx.paymentTransaction.create({
      data: {
        organizationId,
        subscriptionId: subscription.id,
        billingCustomerId,
        planId,
        initiatedByUserId: subscription.organization.ownerUserId,
        internalReference,
        providerReference: reference,
        providerTransactionId: String(providerId),
        amountMinor,
        currency: subscription.currency,
        status: "SUCCESS",
        channel: typeof verified.channel === "string" ? verified.channel : null,
        expiresAt: paidAt,
        verifiedAt: new Date(),
        paidAt,
      },
    });
    await tx.billingInvoice.create({
      data: {
        organizationId,
        subscriptionId: subscription.id,
        paymentTransactionId: payment.id,
        amountMinor,
        currency: subscription.currency,
        status: "PAID",
        paidAt,
        periodStart,
        periodEnd,
      },
    });
    await tx.organizationSubscription.update({
      where: { id: subscription.id },
      data: {
        status: remainsNonRenewing ? "NON_RENEWING" : "ACTIVE",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        nextPaymentAt: periodEnd,
        graceEndsAt: null,
        renews: !remainsNonRenewing,
        cancelAtPeriodEnd: remainsNonRenewing,
        cancelledAt: remainsNonRenewing ? subscription.cancelledAt : null,
        providerStatus: remainsNonRenewing ? "disabled" : "active",
        lastSyncedAt: new Date(),
      },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function verifyBillingCheckout(
  userId: string,
  organizationId: string,
  reference: string,
) {
  await requireBillingManager(userId, organizationId);
  return verifyCheckoutReference(organizationId, reference);
}

export async function processBillingWebhookEvent(eventId: string) {
  const webhookEvent = await prisma.paymentWebhookEvent.findUnique({ where: { id: eventId } });
  if (!webhookEvent) throw new AppError(404, "WEBHOOK_EVENT_NOT_FOUND", "The stored webhook event was not found");
  if (webhookEvent.processingStatus === "PROCESSED") return;

  await prisma.paymentWebhookEvent.update({
    where: { id: eventId },
    data: { processingStatus: "PROCESSING", attempts: { increment: 1 }, lastError: null },
  });

  try {
    const payload = recordValue(webhookEvent.payload);
    const data = recordValue(payload?.data);
    const reference = typeof data?.reference === "string" ? data.reference : null;
    if (webhookEvent.eventType === "charge.success" && reference) {
      const { processXPostBillingWebhook } = await import("./x-post-billing.service.js");
      const xPostHandled = await processXPostBillingWebhook(reference);
      if (!xPostHandled) {
      const payment = await prisma.paymentTransaction.findFirst({
        where: { internalReference: reference },
        select: { organizationId: true, status: true, amountMinor: true, currency: true },
      });
      if (payment) {
        // A provider success event can arrive after initialization was rejected locally.
        // Detect a definitive mismatch from the signed event rather than retrying a
        // transaction that is already terminal (and silently skipping verification).
        const eventAmount = typeof data?.amount === "number" ? data.amount : null;
        const eventCurrency = data?.currency;
        if (payment.status === "FAILED" || payment.status === "ABANDONED") {
          if (!matchesPaystackAmount(eventAmount, payment.amountMinor) || eventCurrency !== payment.currency) {
            throw new AppError(
              409,
              "PAYMENT_EVENT_DETAILS_MISMATCH",
              "Paystack reported a successful charge that does not match the stored checkout",
            );
          }
          throw new AppError(
            409,
            "PAYMENT_EVENT_CONFLICT",
            "Paystack reported a successful charge for a checkout already marked unsuccessful",
          );
        }
        const verification = await verifyCheckoutReference(payment.organizationId, reference);
        if (verification.status !== "success") {
          throw new AppError(503, "PAYMENT_NOT_FINALIZED", "Paystack has not finalized this charge yet");
        }

        const authorization = recordValue(data?.authorization);
        const storedAuthorization = recordValue(payload?.billingAuthorization);
        const encryptedAuthorizationCode = storedAuthorization?.encryptedAuthorizationCode;
        const authorizationSignature = typeof authorization?.signature === "string"
          ? authorization.signature
          : null;
        if (
          typeof encryptedAuthorizationCode === "string"
          && authorization?.reusable === true
          && authorizationSignature
        ) {
          const customer = await prisma.billingCustomer.findUnique({ where: { organizationId: payment.organizationId } });
          const email = recordValue(data?.customer)?.email;
          if (customer && typeof email === "string") {
            await prisma.$transaction(async (tx) => {
              const savedAuthorization = await tx.paymentAuthorization.upsert({
                where: {
                  billingCustomerId_authorizationSignature: {
                    billingCustomerId: customer.id,
                    authorizationSignature,
                  },
                },
                update: {
                  encryptedAuthorizationCode,
                  reusable: true,
                  cardType: typeof authorization?.card_type === "string" ? authorization.card_type : null,
                  last4: typeof authorization?.last4 === "string" ? authorization.last4 : null,
                  expiryMonth: typeof authorization?.exp_month === "string" ? authorization.exp_month : null,
                  expiryYear: typeof authorization?.exp_year === "string" ? authorization.exp_year : null,
                  bank: typeof authorization?.bank === "string" ? authorization.bank : null,
                  countryCode: typeof authorization?.country_code === "string" ? authorization.country_code : null,
                  originalAuthorizationEmail: email,
                  isActive: true,
                },
                create: {
                  billingCustomerId: customer.id,
                  authorizationSignature,
                  encryptedAuthorizationCode,
                  reusable: true,
                  cardType: typeof authorization?.card_type === "string" ? authorization.card_type : null,
                  last4: typeof authorization?.last4 === "string" ? authorization.last4 : null,
                  expiryMonth: typeof authorization?.exp_month === "string" ? authorization.exp_month : null,
                  expiryYear: typeof authorization?.exp_year === "string" ? authorization.exp_year : null,
                  bank: typeof authorization?.bank === "string" ? authorization.bank : null,
                  countryCode: typeof authorization?.country_code === "string" ? authorization.country_code : null,
                  originalAuthorizationEmail: email,
                },
              });
              await tx.organizationSubscription.updateMany({
                where: { organizationId: payment.organizationId, billingCustomerId: customer.id },
                data: { paymentAuthorizationId: savedAuthorization.id },
              });
            });
          }
        }
      } else {
        const customer = recordValue(data?.customer);
        const customerCode = typeof customer?.customer_code === "string" ? customer.customer_code : null;
        if (customerCode) {
          const subscription = await prisma.organizationSubscription.findFirst({
            where: { providerCustomerCode: customerCode },
            select: { id: true, organizationId: true },
          });
          if (subscription) {
            await processRecurringCharge(subscription.organizationId, subscription.id, reference);
          }
        }
      }
      }
    }
    if (webhookEvent.eventType === "invoice.payment_failed") {
      const customer = recordValue(data?.customer);
      const customerCode = typeof customer?.customer_code === "string" ? customer.customer_code : null;
      if (customerCode) {
        const subscription = await prisma.organizationSubscription.findFirst({
          where: { providerCustomerCode: customerCode },
          select: { id: true, organizationId: true, currentPeriodEnd: true, renews: true, cancelAtPeriodEnd: true },
        });
        if (subscription && subscription.renews && !subscription.cancelAtPeriodEnd) {
          const now = new Date();
          const graceDeadline = new Date(now.getTime() + env.BILLING_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
          const graceEndsAt = subscription.currentPeriodEnd && subscription.currentPeriodEnd > graceDeadline
            ? subscription.currentPeriodEnd
            : graceDeadline;
          await prisma.organizationSubscription.update({
            where: { id: subscription.id },
            data: {
              status: "GRACE_PERIOD",
              providerStatus: "attention",
              graceEndsAt,
              lastSyncedAt: now,
            },
          });

          const invoiceCode = typeof data?.invoice_code === "string" ? data.invoice_code : null;
          const amount = typeof data?.amount === "number" ? data.amount : null;
          const currency = data?.currency === "NGN" || data?.currency === "USD" ? data.currency : null;
          if (invoiceCode && amount !== null && currency) {
            await prisma.billingInvoice.upsert({
              where: { providerInvoiceCode: invoiceCode },
              update: { status: "FAILED" },
              create: {
                organizationId: subscription.organizationId,
                subscriptionId: subscription.id,
                providerInvoiceCode: invoiceCode,
                amountMinor: amount,
                currency,
                status: "FAILED",
              },
            });
          }
        }
      }
    }
    if (webhookEvent.eventType === "subscription.create") {
      const customer = recordValue(data?.customer);
      const plan = recordValue(data?.plan);
      const customerCode = typeof customer?.customer_code === "string"
        ? customer.customer_code
        : typeof data?.customer === "string" ? data.customer : null;
      const planCode = typeof plan?.plan_code === "string"
        ? plan.plan_code
        : typeof data?.plan === "string" ? data.plan : null;
      const subscriptionCode = typeof data?.subscription_code === "string" ? data.subscription_code : null;
      const storedToken = recordValue(payload?.billingSubscriptionToken);
      const encryptedToken = storedToken?.encryptedSubscriptionToken;
      if (!customerCode || !planCode || !subscriptionCode) {
        throw new AppError(503, "SUBSCRIPTION_EVENT_INCOMPLETE", "Paystack subscription event is missing required details");
      }
      const localSubscription = await prisma.organizationSubscription.findFirst({
        where: { providerCustomerCode: customerCode, providerPlanCode: planCode },
        select: { id: true },
      });
      if (!localSubscription) {
        throw new AppError(503, "SUBSCRIPTION_NOT_SYNCHRONIZED", "The matching local subscription is not ready yet");
      }
      const nextPaymentValue = data?.next_payment_date;
      const nextPaymentAt = typeof nextPaymentValue === "string" && !Number.isNaN(Date.parse(nextPaymentValue))
        ? new Date(nextPaymentValue)
        : null;
      await prisma.organizationSubscription.update({
        where: { id: localSubscription.id },
        data: {
          providerSubscriptionCode: subscriptionCode,
          ...(typeof encryptedToken === "string" ? { providerSubscriptionTokenEncrypted: encryptedToken } : {}),
          providerStatus: typeof data?.status === "string" ? data.status : null,
          nextPaymentAt,
          lastSyncedAt: new Date(),
        },
      });
    }
    if (webhookEvent.eventType === "subscription.disable" || webhookEvent.eventType === "subscription.not_renew") {
      const subscriptionCode = typeof data?.subscription_code === "string" ? data.subscription_code : null;
      if (subscriptionCode) {
        const subscription = await prisma.organizationSubscription.findFirst({
          where: { providerSubscriptionCode: subscriptionCode },
          select: { id: true, currentPeriodEnd: true },
        });
        if (subscription) {
          const stillPaid = subscription.currentPeriodEnd !== null && subscription.currentPeriodEnd > new Date();
          await prisma.organizationSubscription.update({
            where: { id: subscription.id },
            data: {
              status: stillPaid ? "NON_RENEWING" : "EXPIRED",
              providerStatus: typeof data?.status === "string" ? data.status : "disabled",
              renews: false,
              cancelAtPeriodEnd: true,
              cancelledAt: new Date(),
              lastSyncedAt: new Date(),
            },
          });
        }
      }
    }

    const sanitizedPayload = { ...(payload ?? {}) };
    delete sanitizedPayload.billingAuthorization;
    delete sanitizedPayload.billingSubscriptionToken;
    await prisma.paymentWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: "PROCESSED",
        processedAt: new Date(),
        payload: sanitizedPayload as Prisma.InputJsonObject,
      },
    });
  } catch (error) {
    await prisma.paymentWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: "FAILED",
        lastError: error instanceof AppError
          ? error.code
          : error instanceof Error ? error.name : "WEBHOOK_PROCESSING_ERROR",
      },
    });
    throw error;
  }
}

export async function reserveFreeAllowance(
  organizationId: string,
  operationKey: string,
  allowanceDate: string,
  platform: ExternalPlatform,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const existingUsage = await tx.usageRecord.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } });
      if (existingUsage) return { allowed: true, reservationId: null, allowanceDate: existingUsage.allowanceDate, retry: true };

      const existingReservation = await tx.usageReservation.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } });
      if (existingReservation?.status === "RESERVED") {
        // A publish reconciliation is the same operation, even if it runs on
        // a later calendar day. Keep the date on which its allowance was held.
        if (existingReservation.platform !== platform) {
          await tx.usageReservation.update({ where: { id: existingReservation.id }, data: { platform } });
        }
        return { allowed: true, reservationId: existingReservation.id, allowanceDate: existingReservation.allowanceDate, retry: true };
      }

      const [reservations, finalizedUsage] = await Promise.all([
        tx.usageReservation.count({ where: { organizationId, allowanceDate, platform, status: "RESERVED", expiresAt: { gt: new Date() } } }),
        tx.usageRecord.count({ where: { organizationId, allowanceDate, platform, action: "SOCIAL_PUBLISH" } }),
      ]);
      if (reservations + finalizedUsage >= 1) return { allowed: false, reservationId: null, allowanceDate, retry: false };

      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      if (existingReservation) {
        const reservation = await tx.usageReservation.update({
          where: { id: existingReservation.id },
          data: { allowanceDate, platform, status: "RESERVED", expiresAt, finalizedAt: null },
        });
        return { allowed: true, reservationId: reservation.id, allowanceDate: reservation.allowanceDate, retry: false };
      }

      const reservation = await tx.usageReservation.create({
        data: { organizationId, operationKey, allowanceDate, platform, status: "RESERVED", expiresAt },
      });
      return { allowed: true, reservationId: reservation.id, allowanceDate: reservation.allowanceDate, retry: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    // Concurrent retries of the same publishing job can race between lookup
    // and insert. Resolve the unique-key winner instead of failing the queue job.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const [usage, reservation] = await Promise.all([
      prisma.usageRecord.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } }),
      prisma.usageReservation.findUnique({ where: { organizationId_operationKey: { organizationId, operationKey } } }),
    ]);
    if (usage) return { allowed: true, reservationId: null, allowanceDate: usage.allowanceDate, retry: true };
    if (reservation?.status === "RESERVED") return { allowed: true, reservationId: reservation.id, allowanceDate: reservation.allowanceDate, retry: true };
    throw error;
  }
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
      data: { organizationId, operationKey, allowanceDate, action, platform: reservation.platform, metadata },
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
  const ownedOrganizationCount = await prisma.organization.count({ where: { ownerUserId: userId } });
  const paidActive = isPaidEntitlementActive(subscription.status, subscription.graceEndsAt, new Date(), subscription.currentPeriodEnd);
  const memberCapacity = paidActive ? memberCapacityFor(subscription.tier, subscription.plan?.maxMembers) : null;
  const soloPlan = paidActive && subscription.tier === "SOLO_1";
  if (membership.role === "OWNER" && organization.ownerUserId === userId && !paidActive && ownedOrganizationCount === 1) {
    return {
      tier: paidActive ? subscription.tier : "FREE",
      memberCapacity,
      social: true,
      communityMessaging: paidActive && !soloPlan,
      publishingPlatforms: paidActive && !soloPlan,
      freeDailyPublishingAllowed: true,
    };
  }
  return {
    tier: paidActive ? subscription.tier : "FREE",
    memberCapacity,
    social: paidActive,
    communityMessaging: paidActive && !soloPlan,
    publishingPlatforms: paidActive && !soloPlan,
    freeDailyPublishingAllowed: false,
  };
}

export async function getBillingOverview(userId: string, organizationId: string) {
  await requireBillingManager(userId, organizationId);
  const [subscription, entitlements, activeMemberCount] = await Promise.all([
    getOrganizationSubscription(userId, organizationId),
    evaluateEntitlements(userId, organizationId),
    prisma.membership.count({ where: { organizationId, status: "ACTIVE" } }),
  ]);
  return {
    subscription: {
      ...subscription,
      amountMinor: subscription.amountMinor === null ? null : toPaystackAmount(subscription.amountMinor),
    },
    entitlements,
    usage: {
      activeMemberCount,
      memberCapacity: entitlements.memberCapacity,
      availableMemberSlots: entitlements.memberCapacity === null
        ? null
        : Math.max(0, entitlements.memberCapacity - activeMemberCount),
    },
  };
}

export async function cancelBillingSubscription(userId: string, organizationId: string, correlationId: string) {
  await requireBillingManager(userId, organizationId);
  const subscription = await prisma.organizationSubscription.findUnique({ where: { organizationId } });
  if (!subscription || !["ACTIVE", "NON_RENEWING"].includes(subscription.status)) {
    throw new AppError(409, "SUBSCRIPTION_NOT_CANCELLABLE", "There is no active paid subscription to cancel");
  }
  if (subscription.status === "NON_RENEWING" && subscription.cancelAtPeriodEnd) {
    return {
      status: subscription.status,
      renews: false,
      currentPeriodEnd: subscription.currentPeriodEnd,
    };
  }
  if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd <= new Date()) {
    throw new AppError(409, "SUBSCRIPTION_PERIOD_ENDED", "The current paid period has already ended");
  }
  if (!subscription.providerSubscriptionCode || !subscription.providerSubscriptionTokenEncrypted) {
    throw new AppError(409, "SUBSCRIPTION_MANAGEMENT_NOT_READY", "Paystack subscription management details are not available yet");
  }
  if (!env.PAYSTACK_SECRET_KEY || !env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY) {
    throw new AppError(503, "SUBSCRIPTION_MANAGEMENT_NOT_CONFIGURED", "Paystack subscription management is not configured");
  }

  const token = decryptAuthorizationCode(
    subscription.providerSubscriptionTokenEncrypted,
    env.PAYMENT_AUTHORIZATION_ENCRYPTION_KEY,
  );
  await prisma.organizationSubscription.update({
    where: { id: subscription.id },
    data: { cancelAtPeriodEnd: true, renews: false, cancelledAt: new Date() },
  });

  try {
    await new PaystackClient().disableSubscription({
      code: subscription.providerSubscriptionCode,
      token,
    });
  } catch (error) {
    if (!(error instanceof PaystackApiError || error instanceof PaystackTransportError)) throw error;
    const outcomeUnknown = error instanceof PaystackTransportError || error.outcomeUnknown;
    if (outcomeUnknown) {
      throw new AppError(503, "SUBSCRIPTION_CANCELLATION_UNKNOWN", "Paystack's cancellation result could not be confirmed");
    }
    await prisma.organizationSubscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: false, renews: true, cancelledAt: null },
    });
    throw new AppError(502, "SUBSCRIPTION_CANCELLATION_FAILED", "Paystack rejected the cancellation request");
  }

  const updated = await prisma.organizationSubscription.update({
    where: { id: subscription.id },
    data: {
      status: "NON_RENEWING",
      providerStatus: "non-renewing",
      cancelAtPeriodEnd: true,
      renews: false,
      cancelledAt: subscription.cancelledAt ?? new Date(),
      lastSyncedAt: new Date(),
    },
  });
  await prisma.auditLog.create({
    data: {
      organizationId,
      actorUserId: userId,
      action: "billing.subscription_cancelled",
      resourceType: "organization_subscription",
      resourceId: subscription.id,
      metadata: { effectiveAt: subscription.currentPeriodEnd.toISOString() },
      correlationId,
    },
  });
  return {
    status: updated.status,
    renews: updated.renews,
    currentPeriodEnd: updated.currentPeriodEnd,
  };
}

export async function getBillingHistory(userId: string, organizationId: string, limit = 50) {
  await requireBillingManager(userId, organizationId);
  const [transactions, invoices] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        internalReference: true,
        amountMinor: true,
        currency: true,
        status: true,
        channel: true,
        paidAt: true,
        createdAt: true,
        plan: { select: { name: true, tier: true, interval: true } },
      },
    }),
    prisma.billingInvoice.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        status: true,
        periodStart: true,
        periodEnd: true,
        paidAt: true,
        createdAt: true,
      },
    }),
  ]);
  return { transactions, invoices };
}

export async function reconcileLocalBillingLifecycle() {
  const now = new Date();
  const activeRenewalsDue = await prisma.organizationSubscription.updateMany({
    where: { status: "ACTIVE", currentPeriodEnd: { lte: now } },
    data: {
      status: "GRACE_PERIOD",
      providerStatus: "renewal_pending",
      graceEndsAt: new Date(now.getTime() + env.BILLING_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000),
      lastSyncedAt: now,
    },
  });
  const [expiredNonRenewing, expiredGrace] = await Promise.all([
    prisma.organizationSubscription.updateMany({
      where: { status: "NON_RENEWING", currentPeriodEnd: { lte: now } },
      data: { status: "EXPIRED", lastSyncedAt: now },
    }),
    prisma.organizationSubscription.updateMany({
      where: { status: "GRACE_PERIOD", graceEndsAt: { lte: now } },
      data: { status: "EXPIRED", lastSyncedAt: now },
    }),
  ]);
  return {
    activeRenewalsDue: activeRenewalsDue.count,
    expiredNonRenewing: expiredNonRenewing.count,
    expiredGrace: expiredGrace.count,
  };
}
