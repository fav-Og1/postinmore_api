CREATE TABLE "MemberPlatformConnection" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "platform" "ExternalPlatform" NOT NULL,
  "platformAccountId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MemberPlatformConnection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MemberPlatformConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MemberPlatformConnection_user_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MemberPlatformConnection_account_fkey" FOREIGN KEY ("organizationId", "platformAccountId") REFERENCES "PlatformAccount"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MemberPlatformConnection_org_user_platform_key"
  ON "MemberPlatformConnection"("organizationId", "userId", "platform");
CREATE UNIQUE INDEX "MemberPlatformConnection_org_user_account_key"
  ON "MemberPlatformConnection"("organizationId", "userId", "platformAccountId");
CREATE INDEX "MemberPlatformConnection_organizationId_platformAccountId_idx"
  ON "MemberPlatformConnection"("organizationId", "platformAccountId");

-- Preserve existing member assignments as their current member-platform slot.
INSERT INTO "MemberPlatformConnection" ("id", "organizationId", "userId", "platform", "platformAccountId")
SELECT gen_random_uuid(), assignment."organizationId", membership."userId", assignment."platform", assignment."platformAccountId"
FROM "DestinationAssignment" AS assignment
JOIN "Membership" AS membership
  ON membership."organizationId" = assignment."organizationId"
 AND membership."id" = assignment."membershipId"
JOIN "PlatformAccount" AS account
  ON account."organizationId" = assignment."organizationId"
 AND account."id" = assignment."platformAccountId"
 AND account."platform" = assignment."platform"
ON CONFLICT ("organizationId", "userId", "platform") DO NOTHING;
