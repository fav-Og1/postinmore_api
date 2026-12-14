-- Existing legacy provider account IDs cannot be used with Post for Me. Keep the
-- Postinmore account and publication history, but require those accounts to
-- reconnect through the new provider.
UPDATE "PlatformAccount"
SET "status" = 'DISCONNECTED',
    "outstandAccountId" = NULL,
    "encryptedAccessToken" = NULL,
    "encryptedRefreshToken" = NULL,
    "tokenExpiresAt" = NULL,
    "providerConnectedAt" = NULL
WHERE "provider" = 'OUTSTAND';

ALTER TYPE "SocialConnectionProvider" RENAME VALUE 'OUTSTAND' TO 'POST_FOR_ME';
ALTER TABLE "PlatformAccount" RENAME COLUMN "outstandAccountId" TO "providerAccountId";
ALTER INDEX "PlatformAccount_outstandAccountId_key" RENAME TO "PlatformAccount_providerAccountId_key";

DROP TABLE "OutstandWebhookReceipt";
DROP TABLE "OutstandConnectionAttempt";
DROP TYPE "OutstandConnectionStatus";

CREATE TABLE "PostForMeConnectionAttempt" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'STARTED',
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PostForMeConnectionAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PostForMeConnectionAttempt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PostForMeConnectionAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PostForMeConnectionAttempt_org_user_platform_status_expires_idx"
  ON "PostForMeConnectionAttempt"("organizationId", "userId", "platform", "status", "expiresAt");
CREATE INDEX "PostForMeConnectionAttempt_expires_status_idx"
  ON "PostForMeConnectionAttempt"("expiresAt", "status");
