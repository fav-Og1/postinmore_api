CREATE TYPE "PublicationLinkStatus" AS ENUM ('PENDING', 'AVAILABLE', 'UNAVAILABLE');

CREATE TABLE "IntegrationOAuthState" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "stateHash" CHAR(64) NOT NULL,
  "encryptedCodeVerifier" TEXT,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "consumedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IntegrationOAuthState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationOAuthState_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "IntegrationOAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "IntegrationOAuthState_stateHash_key" ON "IntegrationOAuthState"("stateHash");
CREATE INDEX "IntegrationOAuthState_organizationId_platform_expiresAt_idx" ON "IntegrationOAuthState"("organizationId", "platform", "expiresAt");
CREATE INDEX "IntegrationOAuthState_expiresAt_consumedAt_idx" ON "IntegrationOAuthState"("expiresAt", "consumedAt");

ALTER TABLE "PublishingJob"
  ADD COLUMN "externalMediaId" VARCHAR(512),
  ADD COLUMN "platformResponse" JSONB,
  ADD COLUMN "linkStatus" "PublicationLinkStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "lastAttemptAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "PublishingJob_organizationId_id_key" ON "PublishingJob"("organizationId", "id");

ALTER TABLE "PublishingJob"
  ADD COLUMN "requestedById" UUID,
  ADD COLUMN "nextStatusCheckAt" TIMESTAMPTZ(3);
UPDATE "PublishingJob" AS job SET "requestedById" = content."createdById" FROM "Content" AS content WHERE job."contentId" = content."id";
ALTER TABLE "PublishingJob" ALTER COLUMN "requestedById" SET NOT NULL;
ALTER TABLE "PublishingJob" ADD CONSTRAINT "PublishingJob_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "PublishingJob_status_nextStatusCheckAt_idx" ON "PublishingJob"("status", "nextStatusCheckAt");
CREATE TABLE "PublishingAttempt" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "publishingJobId" UUID NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "status" "PublishingJobStatus" NOT NULL DEFAULT 'PROCESSING',
  "errorCode" VARCHAR(128),
  "errorMessage" TEXT,
  "providerResponse" JSONB,
  CONSTRAINT "PublishingAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PublishingAttempt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PublishingAttempt_job_fkey" FOREIGN KEY ("organizationId", "publishingJobId") REFERENCES "PublishingJob"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PublishingAttempt_publishingJobId_attemptNumber_key" ON "PublishingAttempt"("publishingJobId", "attemptNumber");
CREATE INDEX "PublishingAttempt_organizationId_publishingJobId_startedAt_idx" ON "PublishingAttempt"("organizationId", "publishingJobId", "startedAt");