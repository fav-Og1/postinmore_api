CREATE TYPE "SocialConnectionProvider" AS ENUM ('NATIVE', 'OUTSTAND');
CREATE TYPE "OutstandConnectionStatus" AS ENUM ('STARTED', 'FACEBOOK_SELECTION', 'COMPLETED', 'FAILED', 'EXPIRED');

ALTER TABLE "PlatformAccount"
  ADD COLUMN "provider" "SocialConnectionProvider" NOT NULL DEFAULT 'NATIVE',
  ADD COLUMN "outstandAccountId" VARCHAR(255),
  ADD COLUMN "providerConnectedAt" TIMESTAMPTZ(3),
  ADD COLUMN "providerMetadata" JSONB;
CREATE UNIQUE INDEX "PlatformAccount_outstandAccountId_key" ON "PlatformAccount"("outstandAccountId");

ALTER TABLE "PublishingJob" ADD COLUMN "providerPostId" VARCHAR(512);
CREATE INDEX "PublishingJob_providerPostId_idx" ON "PublishingJob"("providerPostId");

CREATE TABLE "OutstandConnectionAttempt" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "status" "OutstandConnectionStatus" NOT NULL DEFAULT 'STARTED',
  "encryptedSession" TEXT,
  "pendingAccounts" JSONB,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OutstandConnectionAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OutstandConnectionAttempt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "OutstandConnectionAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "OutstandConnectionAttempt_org_user_platform_status_expires_idx" ON "OutstandConnectionAttempt"("organizationId", "userId", "platform", "status", "expiresAt");
CREATE INDEX "OutstandConnectionAttempt_expires_status_idx" ON "OutstandConnectionAttempt"("expiresAt", "status");

CREATE TABLE "OutstandWebhookReceipt" (
  "id" UUID NOT NULL,
  "bodyDigest" CHAR(64) NOT NULL,
  "event" VARCHAR(100) NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMPTZ(3),
  CONSTRAINT "OutstandWebhookReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OutstandWebhookReceipt_bodyDigest_key" ON "OutstandWebhookReceipt"("bodyDigest");
