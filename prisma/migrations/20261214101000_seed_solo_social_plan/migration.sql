ALTER TABLE "BillingPlan" DROP CONSTRAINT "BillingPlan_memberBandBounds_check";

ALTER TABLE "BillingPlan"
  ADD CONSTRAINT "BillingPlan_memberBandBounds_check" CHECK (
    ("tier" = 'FREE' AND "minMembers" = 1 AND "maxMembers" = 1)
    OR ("tier" = 'SOLO_1' AND "minMembers" = 1 AND "maxMembers" = 1)
    OR ("tier" = 'TEAM_1_4' AND "minMembers" = 1 AND "maxMembers" = 4)
    OR ("tier" = 'TEAM_5_10' AND "minMembers" = 5 AND "maxMembers" = 10)
    OR ("tier" = 'TEAM_11_20' AND "minMembers" = 11 AND "maxMembers" = 20)
    OR ("tier" = 'TEAM_21_50' AND "minMembers" = 21 AND "maxMembers" = 50)
    OR ("tier" = 'TEAM_51_100' AND "minMembers" = 51 AND "maxMembers" = 100)
  );

INSERT INTO "BillingPlan" (
  "id", "tier", "interval", "currency", "minMembers", "maxMembers", "amountMinor",
  "sourceNgnAmountMinor", "discountBasisPoints", "fxRateNgnPerUsd", "paystackPlanCode",
  "name", "entitlements", "version", "effectiveAt", "active", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), 'SOLO_1', 'MONTHLY', 'NGN', 1, 1, 1000000,
  1000000, 0, NULL, NULL,
  'Solo Social Monthly NGN',
  '{"social":true,"communityMessaging":false,"publishingPlatforms":false}'::jsonb,
  1, CURRENT_TIMESTAMP, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "BillingPlan"
  WHERE "tier" = 'SOLO_1' AND "interval" = 'MONTHLY' AND "currency" = 'NGN' AND "active" = true
);
