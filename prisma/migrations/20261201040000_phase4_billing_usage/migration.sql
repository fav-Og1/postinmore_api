CREATE TYPE "SubscriptionTier" AS ENUM ('FREE', 'TEAM_2_20', 'TEAM_21_50', 'TEAM_51_100');
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'BIANNUALLY', 'ANNUALLY');
CREATE TYPE "BillingCurrency" AS ENUM ('USD', 'NGN');
CREATE TYPE "LocalSubscriptionStatus" AS ENUM ('FREE', 'PENDING_PAYMENT', 'ACTIVE', 'NON_RENEWING', 'PAST_DUE', 'ATTENTION', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'INCOMPLETE');
CREATE TYPE "PaymentTransactionStatus" AS ENUM ('INITIALIZING', 'PENDING', 'SUCCESS', 'FAILED', 'ABANDONED', 'UNKNOWN');
CREATE TYPE "UsageReservationStatus" AS ENUM ('RESERVED', 'FINALIZED', 'RELEASED', 'EXPIRED');

CREATE TABLE "BillingPlan" (
  "id" UUID NOT NULL,
  "tier" "SubscriptionTier" NOT NULL,
  "interval" "BillingInterval" NOT NULL,
  "currency" "BillingCurrency" NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "paystackPlanCode" VARCHAR(255) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "entitlements" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "effectiveAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "BillingPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrganizationSubscription" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "planId" UUID,
  "tier" "SubscriptionTier" NOT NULL DEFAULT 'FREE',
  "status" "LocalSubscriptionStatus" NOT NULL DEFAULT 'FREE',
  "interval" "BillingInterval",
  "currency" "BillingCurrency" NOT NULL DEFAULT 'USD',
  "providerCustomerCode" VARCHAR(255),
  "providerSubscriptionCode" VARCHAR(255),
  "providerPlanCode" VARCHAR(255),
  "providerStatus" VARCHAR(64),
  "currentPeriodStart" TIMESTAMPTZ(3),
  "currentPeriodEnd" TIMESTAMPTZ(3),
  "nextPaymentAt" TIMESTAMPTZ(3),
  "graceEndsAt" TIMESTAMPTZ(3),
  "renews" BOOLEAN NOT NULL DEFAULT true,
  "cancelledAt" TIMESTAMPTZ(3),
  "lastSyncedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OrganizationSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BillingCustomer" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "billingEmail" VARCHAR(320) NOT NULL,
  "providerCustomerCode" VARCHAR(255) NOT NULL,
  "providerCustomerId" VARCHAR(255),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "BillingCustomer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PaymentTransaction" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "subscriptionId" UUID,
  "planId" UUID NOT NULL,
  "initiatedByUserId" UUID NOT NULL,
  "internalReference" VARCHAR(128) NOT NULL,
  "providerTransactionId" VARCHAR(255),
  "amountMinor" INTEGER NOT NULL,
  "currency" "BillingCurrency" NOT NULL,
  "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'INITIALIZING',
  "authorizationUrl" VARCHAR(2048),
  "accessCode" VARCHAR(255),
  "providerResponse" JSONB,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "verifiedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UsageReservation" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "operationKey" VARCHAR(255) NOT NULL,
  "allowanceDate" CHAR(10) NOT NULL,
  "status" "UsageReservationStatus" NOT NULL DEFAULT 'RESERVED',
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "finalizedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "UsageReservation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UsageRecord" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "operationKey" VARCHAR(255) NOT NULL,
  "action" VARCHAR(100) NOT NULL,
  "allowanceDate" CHAR(10) NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UsageRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BillingPlan_tier_interval_currency_version_effectiveAt_key"
  ON "BillingPlan"("tier", "interval", "currency", "version", "effectiveAt");
CREATE INDEX "BillingPlan_active_tier_interval_currency_idx"
  ON "BillingPlan"("active", "tier", "interval", "currency");
CREATE UNIQUE INDEX "OrganizationSubscription_organizationId_key" ON "OrganizationSubscription"("organizationId");
CREATE INDEX "OrganizationSubscription_status_tier_idx" ON "OrganizationSubscription"("status", "tier");
CREATE INDEX "OrganizationSubscription_providerSubscriptionCode_idx" ON "OrganizationSubscription"("providerSubscriptionCode");
CREATE UNIQUE INDEX "BillingCustomer_organizationId_key" ON "BillingCustomer"("organizationId");
CREATE UNIQUE INDEX "BillingCustomer_providerCustomerCode_key" ON "BillingCustomer"("providerCustomerCode");
CREATE INDEX "BillingCustomer_billingEmail_idx" ON "BillingCustomer"("billingEmail");
CREATE UNIQUE INDEX "PaymentTransaction_internalReference_key" ON "PaymentTransaction"("internalReference");
CREATE UNIQUE INDEX "PaymentTransaction_providerTransactionId_key" ON "PaymentTransaction"("providerTransactionId");
CREATE INDEX "PaymentTransaction_organizationId_status_createdAt_idx" ON "PaymentTransaction"("organizationId", "status", "createdAt");
CREATE INDEX "PaymentTransaction_expiresAt_status_idx" ON "PaymentTransaction"("expiresAt", "status");
CREATE UNIQUE INDEX "UsageReservation_organizationId_operationKey_key" ON "UsageReservation"("organizationId", "operationKey");
CREATE INDEX "UsageReservation_organizationId_allowanceDate_status_idx" ON "UsageReservation"("organizationId", "allowanceDate", "status");
CREATE INDEX "UsageReservation_expiresAt_status_idx" ON "UsageReservation"("expiresAt", "status");
CREATE UNIQUE INDEX "UsageRecord_organizationId_operationKey_key" ON "UsageRecord"("organizationId", "operationKey");
CREATE INDEX "UsageRecord_organizationId_allowanceDate_createdAt_idx" ON "UsageRecord"("organizationId", "allowanceDate", "createdAt");
CREATE INDEX "UsageRecord_organizationId_action_createdAt_idx" ON "UsageRecord"("organizationId", "action", "createdAt");

ALTER TABLE "OrganizationSubscription"
  ADD CONSTRAINT "OrganizationSubscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OrganizationSubscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingCustomer"
  ADD CONSTRAINT "BillingCustomer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentTransaction"
  ADD CONSTRAINT "PaymentTransaction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentTransaction_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "OrganizationSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentTransaction_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentTransaction_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageReservation"
  ADD CONSTRAINT "UsageReservation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UsageRecord"
  ADD CONSTRAINT "UsageRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
