ALTER TYPE "SubscriptionTier" RENAME VALUE 'TEAM_2_20' TO 'TEAM_11_20';
ALTER TYPE "SubscriptionTier" ADD VALUE 'TEAM_1_4' BEFORE 'TEAM_11_20';
ALTER TYPE "SubscriptionTier" ADD VALUE 'TEAM_5_10' BEFORE 'TEAM_11_20';

ALTER TABLE "BillingPlan"
  ADD COLUMN "minMembers" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "maxMembers" INTEGER NOT NULL DEFAULT 1;

UPDATE "BillingPlan"
SET "minMembers" = CASE "tier"
      WHEN 'TEAM_11_20' THEN 11
      WHEN 'TEAM_21_50' THEN 21
      WHEN 'TEAM_51_100' THEN 51
      ELSE 1
    END,
    "maxMembers" = CASE "tier"
      WHEN 'TEAM_11_20' THEN 20
      WHEN 'TEAM_21_50' THEN 50
      WHEN 'TEAM_51_100' THEN 100
      ELSE 1
    END;

ALTER TABLE "BillingPlan"
  ALTER COLUMN "minMembers" DROP DEFAULT,
  ALTER COLUMN "maxMembers" DROP DEFAULT;

-- Existing 2–20 subscriptions retain their original 20-member capacity.
UPDATE "BillingPlan"
SET "paystackPlanCode" = NULL,
    "name" = replace("name", 'Team 2-20', 'Team 11-20');
