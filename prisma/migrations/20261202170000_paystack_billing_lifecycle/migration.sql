ALTER TYPE "PaymentTransactionStatus" ADD VALUE 'REVERSED';
ALTER TYPE "PaymentTransactionStatus" ADD VALUE 'REFUNDED';
ALTER TYPE "PaymentTransactionStatus" ADD VALUE 'PARTIALLY_REFUNDED';

CREATE TYPE "BillingInvoiceStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'VOID');
CREATE TYPE "PaymentWebhookStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED');
CREATE TYPE "SubscriptionChangeType" AS ENUM ('UPGRADE', 'DOWNGRADE');
CREATE TYPE "SubscriptionChangeStatus" AS ENUM ('PENDING', 'AWAITING_PAYMENT', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

ALTER TABLE "BillingPlan"
  ALTER COLUMN "paystackPlanCode" DROP NOT NULL,
  ADD COLUMN "sourceNgnAmountMinor" INTEGER,
  ADD COLUMN "discountBasisPoints" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "fxRateNgnPerUsd" INTEGER;

CREATE UNIQUE INDEX "BillingPlan_paystackPlanCode_key" ON "BillingPlan"("paystackPlanCode");

ALTER TABLE "OrganizationSubscription"
  ALTER COLUMN "currency" SET DEFAULT 'NGN',
  ADD COLUMN "pendingPlanId" UUID,
  ADD COLUMN "amountMinor" INTEGER,
  ADD COLUMN "billingCustomerId" UUID,
  ADD COLUMN "paymentAuthorizationId" UUID,
  ADD COLUMN "providerSubscriptionTokenEncrypted" TEXT,
  ADD COLUMN "pendingPlanEffectiveAt" TIMESTAMPTZ(3),
  ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "PaymentTransaction"
  ADD COLUMN "billingCustomerId" UUID,
  ADD COLUMN "provider" VARCHAR(32) NOT NULL DEFAULT 'PAYSTACK',
  ADD COLUMN "providerReference" VARCHAR(128),
  ADD COLUMN "channel" VARCHAR(64),
  ADD COLUMN "metadata" JSONB,
  ADD COLUMN "initializedAt" TIMESTAMPTZ(3),
  ADD COLUMN "paidAt" TIMESTAMPTZ(3);

CREATE INDEX "PaymentTransaction_providerReference_idx" ON "PaymentTransaction"("providerReference");

CREATE TABLE "PaymentAuthorization" (
  "id" UUID NOT NULL,
  "billingCustomerId" UUID NOT NULL,
  "encryptedAuthorizationCode" TEXT NOT NULL,
  "authorizationSignature" VARCHAR(255),
  "reusable" BOOLEAN NOT NULL DEFAULT false,
  "cardType" VARCHAR(64),
  "last4" CHAR(4),
  "expiryMonth" VARCHAR(2),
  "expiryYear" VARCHAR(4),
  "bank" VARCHAR(120),
  "countryCode" CHAR(2),
  "originalAuthorizationEmail" VARCHAR(320) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PaymentAuthorization_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PaymentAuthorization_billingCustomerId_isActive_reusable_idx"
  ON "PaymentAuthorization"("billingCustomerId", "isActive", "reusable");

CREATE UNIQUE INDEX "PaymentAuthorization_billingCustomerId_authorizationSignature_key"
  ON "PaymentAuthorization"("billingCustomerId", "authorizationSignature");

CREATE TABLE "BillingInvoice" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "subscriptionId" UUID,
  "paymentTransactionId" UUID,
  "providerInvoiceCode" VARCHAR(255),
  "amountMinor" INTEGER NOT NULL,
  "currency" "BillingCurrency" NOT NULL,
  "periodStart" TIMESTAMPTZ(3),
  "periodEnd" TIMESTAMPTZ(3),
  "status" "BillingInvoiceStatus" NOT NULL DEFAULT 'PENDING',
  "paidAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BillingInvoice_paymentTransactionId_key" ON "BillingInvoice"("paymentTransactionId");
CREATE UNIQUE INDEX "BillingInvoice_providerInvoiceCode_key" ON "BillingInvoice"("providerInvoiceCode");
CREATE INDEX "BillingInvoice_organizationId_createdAt_idx" ON "BillingInvoice"("organizationId", "createdAt");
CREATE INDEX "BillingInvoice_subscriptionId_status_idx" ON "BillingInvoice"("subscriptionId", "status");

CREATE TABLE "PaymentWebhookEvent" (
  "id" UUID NOT NULL,
  "eventType" VARCHAR(128) NOT NULL,
  "deduplicationKey" VARCHAR(255) NOT NULL,
  "providerReference" VARCHAR(128),
  "payload" JSONB NOT NULL,
  "processingStatus" "PaymentWebhookStatus" NOT NULL DEFAULT 'RECEIVED',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMPTZ(3),
  "lastError" TEXT,
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentWebhookEvent_deduplicationKey_key" ON "PaymentWebhookEvent"("deduplicationKey");
CREATE INDEX "PaymentWebhookEvent_processingStatus_receivedAt_idx" ON "PaymentWebhookEvent"("processingStatus", "receivedAt");
CREATE INDEX "PaymentWebhookEvent_providerReference_idx" ON "PaymentWebhookEvent"("providerReference");

CREATE TABLE "SubscriptionChange" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "subscriptionId" UUID,
  "targetPlanId" UUID NOT NULL,
  "paymentTransactionId" UUID,
  "changeType" "SubscriptionChangeType" NOT NULL,
  "status" "SubscriptionChangeStatus" NOT NULL DEFAULT 'PENDING',
  "effectiveAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SubscriptionChange_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionChange_paymentTransactionId_key" ON "SubscriptionChange"("paymentTransactionId");
CREATE INDEX "SubscriptionChange_organizationId_status_effectiveAt_idx"
  ON "SubscriptionChange"("organizationId", "status", "effectiveAt");

CREATE UNIQUE INDEX "PaymentTransaction_provider_providerReference_key"
  ON "PaymentTransaction"("provider", "providerReference");

ALTER TABLE "OrganizationSubscription"
  ADD CONSTRAINT "OrganizationSubscription_pendingPlanId_fkey"
    FOREIGN KEY ("pendingPlanId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OrganizationSubscription_billingCustomerId_fkey"
    FOREIGN KEY ("billingCustomerId") REFERENCES "BillingCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "OrganizationSubscription_paymentAuthorizationId_fkey"
    FOREIGN KEY ("paymentAuthorizationId") REFERENCES "PaymentAuthorization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentTransaction"
  ADD CONSTRAINT "PaymentTransaction_billingCustomerId_fkey"
    FOREIGN KEY ("billingCustomerId") REFERENCES "BillingCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentAuthorization"
  ADD CONSTRAINT "PaymentAuthorization_billingCustomerId_fkey"
    FOREIGN KEY ("billingCustomerId") REFERENCES "BillingCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BillingInvoice"
  ADD CONSTRAINT "BillingInvoice_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BillingInvoice_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "OrganizationSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BillingInvoice_paymentTransactionId_fkey"
    FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SubscriptionChange"
  ADD CONSTRAINT "SubscriptionChange_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SubscriptionChange_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "OrganizationSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "SubscriptionChange_targetPlanId_fkey"
    FOREIGN KEY ("targetPlanId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "SubscriptionChange_paymentTransactionId_fkey"
    FOREIGN KEY ("paymentTransactionId") REFERENCES "PaymentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

WITH approved_plans(tier, billing_interval, currency, amount_minor, source_ngn_minor, discount_bps, fx_rate, plan_name) AS (
  VALUES
    ('TEAM_2_20', 'MONTHLY', 'NGN', 2500000, 2500000, 0, NULL, 'Team 2-20 Monthly NGN'),
    ('TEAM_2_20', 'BIANNUALLY', 'NGN', 14250000, 14250000, 500, NULL, 'Team 2-20 Biannual NGN'),
    ('TEAM_2_20', 'ANNUALLY', 'NGN', 28500000, 28500000, 500, NULL, 'Team 2-20 Annual NGN'),
    ('TEAM_21_50', 'MONTHLY', 'NGN', 6000000, 6000000, 0, NULL, 'Team 21-50 Monthly NGN'),
    ('TEAM_21_50', 'BIANNUALLY', 'NGN', 34200000, 34200000, 500, NULL, 'Team 21-50 Biannual NGN'),
    ('TEAM_21_50', 'ANNUALLY', 'NGN', 68400000, 68400000, 500, NULL, 'Team 21-50 Annual NGN'),
    ('TEAM_51_100', 'MONTHLY', 'NGN', 10000000, 10000000, 0, NULL, 'Team 51-100 Monthly NGN'),
    ('TEAM_51_100', 'BIANNUALLY', 'NGN', 57000000, 57000000, 500, NULL, 'Team 51-100 Biannual NGN'),
    ('TEAM_51_100', 'ANNUALLY', 'NGN', 114000000, 114000000, 500, NULL, 'Team 51-100 Annual NGN'),
    ('TEAM_2_20', 'MONTHLY', 'USD', 1852, 2500000, 0, 1350, 'Team 2-20 Monthly USD'),
    ('TEAM_2_20', 'BIANNUALLY', 'USD', 10556, 14250000, 500, 1350, 'Team 2-20 Biannual USD'),
    ('TEAM_2_20', 'ANNUALLY', 'USD', 21111, 28500000, 500, 1350, 'Team 2-20 Annual USD'),
    ('TEAM_21_50', 'MONTHLY', 'USD', 4444, 6000000, 0, 1350, 'Team 21-50 Monthly USD'),
    ('TEAM_21_50', 'BIANNUALLY', 'USD', 25333, 34200000, 500, 1350, 'Team 21-50 Biannual USD'),
    ('TEAM_21_50', 'ANNUALLY', 'USD', 50667, 68400000, 500, 1350, 'Team 21-50 Annual USD'),
    ('TEAM_51_100', 'MONTHLY', 'USD', 7407, 10000000, 0, 1350, 'Team 51-100 Monthly USD'),
    ('TEAM_51_100', 'BIANNUALLY', 'USD', 42222, 57000000, 500, 1350, 'Team 51-100 Biannual USD'),
    ('TEAM_51_100', 'ANNUALLY', 'USD', 84444, 114000000, 500, 1350, 'Team 51-100 Annual USD')
)
INSERT INTO "BillingPlan" (
  "id", "tier", "interval", "currency", "amountMinor", "sourceNgnAmountMinor",
  "discountBasisPoints", "fxRateNgnPerUsd", "paystackPlanCode", "name",
  "entitlements", "version", "effectiveAt", "active", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), p.tier::"SubscriptionTier", p.billing_interval::"BillingInterval",
  p.currency::"BillingCurrency", p.amount_minor, p.source_ngn_minor,
  p.discount_bps, p.fx_rate, NULL, p.plan_name,
  '{"social":true,"communityMessaging":true,"publishingPlatforms":true}'::jsonb,
  1, CURRENT_TIMESTAMP, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM approved_plans p
WHERE NOT EXISTS (
  SELECT 1 FROM "BillingPlan" existing
  WHERE existing."tier" = p.tier::"SubscriptionTier"
    AND existing."interval" = p.billing_interval::"BillingInterval"
    AND existing."currency" = p.currency::"BillingCurrency"
    AND existing."version" = 1
);
