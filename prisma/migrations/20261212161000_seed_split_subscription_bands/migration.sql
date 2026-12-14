-- The former 1Ã¢â‚¬â€œ20 prices and entitlements are retained for 1Ã¢â‚¬â€œ4, 5Ã¢â‚¬â€œ10, and 11Ã¢â‚¬â€œ20.
INSERT INTO "BillingPlan" (
  "id", "tier", "interval", "currency", "minMembers", "maxMembers", "amountMinor", "sourceNgnAmountMinor",
  "discountBasisPoints", "fxRateNgnPerUsd", "paystackPlanCode", "name",
  "entitlements", "version", "effectiveAt", "active", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), band.tier::"SubscriptionTier", plan."interval", plan."currency",
  band.min_members, band.max_members,
  plan."amountMinor", plan."sourceNgnAmountMinor", plan."discountBasisPoints",
  plan."fxRateNgnPerUsd", NULL, replace(plan."name", 'Team 11-20', band.label),
  plan."entitlements", plan."version", plan."effectiveAt", plan."active",
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "BillingPlan" plan
CROSS JOIN (VALUES ('TEAM_1_4', 'Team 1-4', 1, 4), ('TEAM_5_10', 'Team 5-10', 5, 10)) AS band(tier, label, min_members, max_members)
WHERE plan."tier" = 'TEAM_11_20'::"SubscriptionTier"
  AND plan."active" = true
  AND NOT EXISTS (
    SELECT 1 FROM "BillingPlan" existing
    WHERE existing."tier" = band.tier::"SubscriptionTier"
      AND existing."interval" = plan."interval"
      AND existing."currency" = plan."currency"
      AND existing."version" = plan."version"
      AND existing."effectiveAt" = plan."effectiveAt"
  );

-- Move existing subscriptions into the band matching their current active headcount.
-- Prices and entitlements are copied, so this changes the enforced seat cap only.
WITH active_seats AS (
  SELECT org_sub."organizationId", count(membership."id")::INTEGER AS member_count
  FROM "OrganizationSubscription" AS org_sub
  LEFT JOIN "Membership" AS membership
    ON membership."organizationId" = org_sub."organizationId"
   AND membership."status" = 'ACTIVE'
  WHERE org_sub."tier" = 'TEAM_11_20'::"SubscriptionTier"
  GROUP BY org_sub."organizationId"
), seat_updates AS (
  SELECT org_sub."organizationId",
    CASE
      WHEN active_seats.member_count <= 4 THEN 'TEAM_1_4'::"SubscriptionTier"
      WHEN active_seats.member_count <= 10 THEN 'TEAM_5_10'::"SubscriptionTier"
      ELSE 'TEAM_11_20'::"SubscriptionTier"
    END AS target_tier,
    replacement."id" AS target_plan_id
  FROM "OrganizationSubscription" AS org_sub
  JOIN active_seats USING ("organizationId")
  LEFT JOIN LATERAL (
    SELECT plan."id"
    FROM "BillingPlan" AS plan
    WHERE plan."tier" = CASE
        WHEN active_seats.member_count <= 4 THEN 'TEAM_1_4'::"SubscriptionTier"
        WHEN active_seats.member_count <= 10 THEN 'TEAM_5_10'::"SubscriptionTier"
        ELSE 'TEAM_11_20'::"SubscriptionTier"
      END
      AND plan."interval" = org_sub."interval"
      AND plan."currency" = org_sub."currency"
      AND plan."active" = true
    ORDER BY plan."version" DESC, plan."effectiveAt" DESC
    LIMIT 1
  ) AS replacement ON true
  WHERE org_sub."tier" = 'TEAM_11_20'::"SubscriptionTier"
)
UPDATE "OrganizationSubscription" AS org_sub
SET "tier" = seat_updates.target_tier,
    "planId" = COALESCE(seat_updates.target_plan_id, org_sub."planId")
FROM seat_updates
WHERE org_sub."organizationId" = seat_updates."organizationId";
ALTER TABLE "BillingPlan"
  ADD CONSTRAINT "BillingPlan_memberBandBounds_check" CHECK (
    ("tier" = 'FREE' AND "minMembers" = 1 AND "maxMembers" = 1)
    OR ("tier" = 'TEAM_1_4' AND "minMembers" = 1 AND "maxMembers" = 4)
    OR ("tier" = 'TEAM_5_10' AND "minMembers" = 5 AND "maxMembers" = 10)
    OR ("tier" = 'TEAM_11_20' AND "minMembers" = 11 AND "maxMembers" = 20)
    OR ("tier" = 'TEAM_21_50' AND "minMembers" = 21 AND "maxMembers" = 50)
    OR ("tier" = 'TEAM_51_100' AND "minMembers" = 51 AND "maxMembers" = 100)
  );
