CREATE TABLE "MetaTokenDiscovery" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "membershipId" UUID NOT NULL,
  "encryptedChoices" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "consumedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MetaTokenDiscovery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MetaTokenDiscovery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MetaTokenDiscovery_membership_fkey" FOREIGN KEY ("organizationId", "membershipId") REFERENCES "Membership"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MetaTokenDiscovery_organizationId_membershipId_expiresAt_idx"
  ON "MetaTokenDiscovery"("organizationId", "membershipId", "expiresAt");
CREATE INDEX "MetaTokenDiscovery_expiresAt_consumedAt_idx"
  ON "MetaTokenDiscovery"("expiresAt", "consumedAt");
