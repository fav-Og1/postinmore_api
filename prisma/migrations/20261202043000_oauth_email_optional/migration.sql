ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;

UPDATE "User"
SET "email" = NULL, "emailVerifiedAt" = NULL
WHERE "email" LIKE '%@oauth.digital-saturation.local';
