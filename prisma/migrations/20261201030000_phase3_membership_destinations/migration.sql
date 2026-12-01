CREATE TYPE "ExternalPlatform" AS ENUM (
  'FACEBOOK', 'INSTAGRAM', 'TIKTOK', 'X', 'LINKEDIN', 'THREADS', 'PINTEREST',
  'YOUTUBE', 'BLUESKY', 'MASTODON', 'TUMBLR', 'VK', 'ODNOKLASSNIKI', 'WECHAT',
  'DOUYIN', 'WHATSAPP', 'TELEGRAM', 'DISCORD', 'LINE', 'KAKAOTALK', 'ZALO',
  'REDDIT', 'WORDPRESS', 'GHOST', 'DEV_COMMUNITY', 'MEDIUM', 'SUBSTACK', 'NAVER_CAFE'
);

CREATE TYPE "PlatformAccountStatus" AS ENUM ('ACTIVE', 'DISCONNECTED');

CREATE TABLE "PlatformAccount" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "externalAccountId" VARCHAR(255) NOT NULL,
  "displayName" VARCHAR(160) NOT NULL,
  "status" "PlatformAccountStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PlatformAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DestinationAssignment" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "membershipId" UUID NOT NULL,
  "platformAccountId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "assignedByUserId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DestinationAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformAccount_organizationId_id_key" ON "PlatformAccount"("organizationId", "id");
CREATE UNIQUE INDEX "PlatformAccount_organizationId_platform_externalAccountId_key" ON "PlatformAccount"("organizationId", "platform", "externalAccountId");
CREATE INDEX "PlatformAccount_organizationId_status_platform_idx" ON "PlatformAccount"("organizationId", "status", "platform");

CREATE UNIQUE INDEX "DestinationAssignment_organizationId_membershipId_platform_key" ON "DestinationAssignment"("organizationId", "membershipId", "platform");
CREATE UNIQUE INDEX "DestinationAssignment_organizationId_platformAccountId_key" ON "DestinationAssignment"("organizationId", "platformAccountId");
CREATE INDEX "DestinationAssignment_organizationId_membershipId_idx" ON "DestinationAssignment"("organizationId", "membershipId");
CREATE INDEX "DestinationAssignment_organizationId_platform_idx" ON "DestinationAssignment"("organizationId", "platform");

ALTER TABLE "PlatformAccount"
  ADD CONSTRAINT "PlatformAccount_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DestinationAssignment"
  ADD CONSTRAINT "DestinationAssignment_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DestinationAssignment"
  ADD CONSTRAINT "DestinationAssignment_organizationId_membershipId_fkey"
  FOREIGN KEY ("organizationId", "membershipId") REFERENCES "Membership"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DestinationAssignment"
  ADD CONSTRAINT "DestinationAssignment_organizationId_platformAccountId_fkey"
  FOREIGN KEY ("organizationId", "platformAccountId") REFERENCES "PlatformAccount"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DestinationAssignment"
  ADD CONSTRAINT "DestinationAssignment_assignedByUserId_fkey"
  FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
