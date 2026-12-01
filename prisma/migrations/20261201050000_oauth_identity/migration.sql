CREATE TYPE "AuthProvider" AS ENUM ('GOOGLE', 'FACEBOOK', 'TIKTOK');

CREATE TABLE "OAuthIdentity" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "provider" "AuthProvider" NOT NULL,
  "providerUserId" VARCHAR(255) NOT NULL,
  "providerEmail" VARCHAR(320),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OAuthIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OAuthIdentity_provider_providerUserId_key" ON "OAuthIdentity"("provider", "providerUserId");
CREATE INDEX "OAuthIdentity_userId_provider_idx" ON "OAuthIdentity"("userId", "provider");
CREATE INDEX "OAuthIdentity_providerEmail_idx" ON "OAuthIdentity"("providerEmail");

ALTER TABLE "OAuthIdentity"
  ADD CONSTRAINT "OAuthIdentity_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
