CREATE TYPE "PlatformConnectionMode" AS ENUM ('MANUAL_TOKEN', 'OAUTH');
CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'AWAITING_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHING', 'PARTIALLY_PUBLISHED', 'PUBLISHED', 'FAILED', 'CANCELLED');
CREATE TYPE "PublishingJobStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PROCESSING', 'PUBLISHED', 'FAILED', 'CANCELLED', 'REQUIRES_MANUAL_ACTION', 'AWAITING_CONFIRMATION');

ALTER TABLE "PlatformAccount"
  ADD COLUMN "connectionMode" "PlatformConnectionMode",
  ADD COLUMN "encryptedAccessToken" TEXT,
  ADD COLUMN "encryptedRefreshToken" TEXT,
  ADD COLUMN "tokenExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN "grantedScopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "tokenUpdatedAt" TIMESTAMPTZ(3);

CREATE TABLE "Content" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "title" VARCHAR(240),
  "body" TEXT NOT NULL,
  "structuredBody" JSONB NOT NULL,
  "status" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
  "currentVersion" INTEGER NOT NULL DEFAULT 1,
  "scheduledAt" TIMESTAMPTZ(3),
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "publishedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Content_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Content_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Content_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Content_organizationId_id_key" ON "Content"("organizationId", "id");
CREATE INDEX "Content_organizationId_status_scheduledAt_idx" ON "Content"("organizationId", "status", "scheduledAt");
CREATE INDEX "Content_organizationId_updatedAt_idx" ON "Content"("organizationId", "updatedAt");

CREATE TABLE "ContentVersion" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "title" VARCHAR(240),
  "body" TEXT NOT NULL,
  "structuredBody" JSONB NOT NULL,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContentVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ContentVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentVersion_content_fkey" FOREIGN KEY ("organizationId", "contentId") REFERENCES "Content"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContentVersion_contentId_version_key" ON "ContentVersion"("contentId", "version");
CREATE UNIQUE INDEX "ContentVersion_organizationId_id_key" ON "ContentVersion"("organizationId", "id");
CREATE INDEX "ContentVersion_organizationId_contentId_createdAt_idx" ON "ContentVersion"("organizationId", "contentId", "createdAt");

CREATE TABLE "ContentDestination" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentId" UUID NOT NULL,
  "platformAccountId" UUID NOT NULL,
  "variantBody" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContentDestination_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ContentDestination_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentDestination_content_fkey" FOREIGN KEY ("organizationId", "contentId") REFERENCES "Content"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentDestination_platformAccount_fkey" FOREIGN KEY ("organizationId", "platformAccountId") REFERENCES "PlatformAccount"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContentDestination_contentId_platformAccountId_key" ON "ContentDestination"("contentId", "platformAccountId");
CREATE INDEX "ContentDestination_organizationId_contentId_idx" ON "ContentDestination"("organizationId", "contentId");

CREATE TABLE "PublishingJob" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentId" UUID NOT NULL,
  "contentVersionId" UUID NOT NULL,
  "platformAccountId" UUID NOT NULL,
  "status" "PublishingJobStatus" NOT NULL DEFAULT 'PENDING',
  "scheduledAt" TIMESTAMPTZ(3),
  "startedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "publishedAt" TIMESTAMPTZ(3),
  "externalPostId" VARCHAR(512),
  "externalPostUrl" VARCHAR(2048),
  "idempotencyKey" VARCHAR(255) NOT NULL,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(128),
  "errorMessage" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PublishingJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PublishingJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PublishingJob_content_fkey" FOREIGN KEY ("organizationId", "contentId") REFERENCES "Content"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PublishingJob_contentVersion_fkey" FOREIGN KEY ("organizationId", "contentVersionId") REFERENCES "ContentVersion"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PublishingJob_platformAccount_fkey" FOREIGN KEY ("organizationId", "platformAccountId") REFERENCES "PlatformAccount"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PublishingJob_organizationId_idempotencyKey_key" ON "PublishingJob"("organizationId", "idempotencyKey");
CREATE INDEX "PublishingJob_organizationId_status_scheduledAt_idx" ON "PublishingJob"("organizationId", "status", "scheduledAt");
CREATE INDEX "PublishingJob_organizationId_contentId_createdAt_idx" ON "PublishingJob"("organizationId", "contentId", "createdAt");
