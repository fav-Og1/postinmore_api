/*
  Warnings:

  - The values [TEAM_21_50,TEAM_51_100] on the enum `SubscriptionTier` will be removed. If these variants are still used in the database, this will fail.

*/
-- AlterEnum
BEGIN;
-- This check refers to SubscriptionTier, so remove it before changing the
-- column type. PostgreSQL cannot evaluate the old enum comparison against the
-- temporary enum type used below.
ALTER TABLE "BillingPlan" DROP CONSTRAINT IF EXISTS "BillingPlan_memberBandBounds_check";

CREATE TYPE "SubscriptionTier_new" AS ENUM ('FREE', 'SOLO_1', 'TEAM_1_4', 'TEAM_5_10', 'TEAM_11_20');
ALTER TABLE "public"."OrganizationSubscription" ALTER COLUMN "tier" DROP DEFAULT;
-- Retired seat bands have no direct equivalent in the current catalog.
-- Preserve historical plan/subscription rows by moving their tier to the
-- largest currently supported band and marking those plans inactive.
UPDATE "BillingPlan"
SET "minMembers" = 11, "maxMembers" = 20, "active" = false,
    "name" = replace(replace("name", 'Team 21-50', 'Retired Team 21-50'), 'Team 51-100', 'Retired Team 51-100')
WHERE "tier"::text IN ('TEAM_21_50', 'TEAM_51_100');
WITH retired_plans AS (
  SELECT plan."id", plan."interval", plan."currency", plan."effectiveAt",
         row_number() OVER (
           PARTITION BY plan."interval", plan."currency", plan."effectiveAt"
           ORDER BY plan."tier"::text, plan."version", plan."id"
         ) AS offset
  FROM "BillingPlan" AS plan
  WHERE plan."tier"::text IN ('TEAM_21_50', 'TEAM_51_100')
), version_bases AS (
  SELECT retired."id",
         COALESCE(max(current."version"), 0) + retired.offset AS "version"
  FROM retired_plans AS retired
  LEFT JOIN "BillingPlan" AS current
    ON current."tier"::text = 'TEAM_11_20'
   AND current."interval" = retired."interval"
   AND current."currency" = retired."currency"
   AND current."effectiveAt" = retired."effectiveAt"
  GROUP BY retired."id", retired.offset
)
UPDATE "BillingPlan" AS plan
SET "version" = version_bases."version"
FROM version_bases
WHERE plan."id" = version_bases."id";
ALTER TABLE "BillingPlan" ALTER COLUMN "tier" TYPE "SubscriptionTier_new"
  USING (CASE "tier"::text
    WHEN 'TEAM_21_50' THEN 'TEAM_11_20'
    WHEN 'TEAM_51_100' THEN 'TEAM_11_20'
    ELSE "tier"::text
  END)::"SubscriptionTier_new";
ALTER TABLE "OrganizationSubscription" ALTER COLUMN "tier" TYPE "SubscriptionTier_new"
  USING (CASE "tier"::text
    WHEN 'TEAM_21_50' THEN 'TEAM_11_20'
    WHEN 'TEAM_51_100' THEN 'TEAM_11_20'
    ELSE "tier"::text
  END)::"SubscriptionTier_new";
ALTER TYPE "SubscriptionTier" RENAME TO "SubscriptionTier_old";
ALTER TYPE "SubscriptionTier_new" RENAME TO "SubscriptionTier";
DROP TYPE "public"."SubscriptionTier_old";
ALTER TABLE "OrganizationSubscription" ALTER COLUMN "tier" SET DEFAULT 'FREE';
ALTER TABLE "BillingPlan"
  ADD CONSTRAINT "BillingPlan_memberBandBounds_check" CHECK (
    ("tier" = 'FREE' AND "minMembers" = 1 AND "maxMembers" = 1)
    OR ("tier" = 'SOLO_1' AND "minMembers" = 1 AND "maxMembers" = 1)
    OR ("tier" = 'TEAM_1_4' AND "minMembers" = 1 AND "maxMembers" = 4)
    OR ("tier" = 'TEAM_5_10' AND "minMembers" = 5 AND "maxMembers" = 10)
    OR ("tier" = 'TEAM_11_20' AND "minMembers" = 11 AND "maxMembers" = 20)
  );
COMMIT;

-- AlterTable
ALTER TABLE "BillingInvoice" ALTER COLUMN "amountMinor" SET DATA TYPE BIGINT;

-- AlterTable
ALTER TABLE "BillingPlan" ALTER COLUMN "amountMinor" SET DATA TYPE BIGINT,
ALTER COLUMN "sourceNgnAmountMinor" SET DATA TYPE BIGINT;

-- AlterTable
ALTER TABLE "OrganizationSubscription" ALTER COLUMN "amountMinor" SET DATA TYPE BIGINT;

-- AlterTable
ALTER TABLE "PaymentTransaction" ALTER COLUMN "amountMinor" SET DATA TYPE BIGINT;

-- RenameIndex
ALTER INDEX "UsageReservation_organizationId_allowanceDate_platform_status_i" RENAME TO "UsageReservation_organizationId_allowanceDate_platform_stat_idx";
