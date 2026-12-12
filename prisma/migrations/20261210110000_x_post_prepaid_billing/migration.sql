CREATE TYPE "XPostChargeStatus" AS ENUM ('RESERVED', 'CONSUMED', 'RELEASED');

CREATE TABLE "XPostWallet" (
    "organizationId" UUID NOT NULL,
    "availableCredits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "XPostWallet_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "XPostPurchase" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "initiatedByUserId" UUID NOT NULL,
    "reference" VARCHAR(128) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" "BillingCurrency" NOT NULL DEFAULT 'NGN',
    "unitPriceUsdMicros" INTEGER NOT NULL,
    "fxRateNgnPerUsdMinor" INTEGER NOT NULL,
    "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'INITIALIZING',
    "authorizationUrl" VARCHAR(2048),
    "accessCode" VARCHAR(255),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "paidAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "XPostPurchase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "XPostCharge" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "publishingJobId" UUID NOT NULL,
    "status" "XPostChargeStatus" NOT NULL DEFAULT 'RESERVED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "XPostCharge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "XPostPurchase_reference_key" ON "XPostPurchase"("reference");
CREATE INDEX "XPostPurchase_organizationId_createdAt_idx" ON "XPostPurchase"("organizationId", "createdAt");
CREATE INDEX "XPostPurchase_status_expiresAt_idx" ON "XPostPurchase"("status", "expiresAt");
CREATE UNIQUE INDEX "XPostCharge_publishingJobId_key" ON "XPostCharge"("publishingJobId");
CREATE INDEX "XPostCharge_organizationId_status_idx" ON "XPostCharge"("organizationId", "status");

ALTER TABLE "XPostWallet" ADD CONSTRAINT "XPostWallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "XPostPurchase" ADD CONSTRAINT "XPostPurchase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "XPostPurchase" ADD CONSTRAINT "XPostPurchase_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "XPostCharge" ADD CONSTRAINT "XPostCharge_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "XPostCharge" ADD CONSTRAINT "XPostCharge_publishingJobId_fkey" FOREIGN KEY ("publishingJobId") REFERENCES "PublishingJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
