CREATE TEMP TABLE "_SmallTeamNewPricing" AS
SELECT plan.*,
       CASE plan."tier"
         WHEN 'TEAM_1_4' THEN 2500000
         WHEN 'TEAM_5_10' THEN 5000000
         WHEN 'TEAM_11_20' THEN 10000000
       END AS monthly_ngn,
       (SELECT COALESCE(MAX(old."version"), 0) + 1
        FROM "BillingPlan" AS old
        WHERE old."tier" = plan."tier"
          AND old."interval" = plan."interval"
          AND old."currency" = plan."currency") AS next_version,
       CASE plan."interval" WHEN 'MONTHLY' THEN 1 WHEN 'BIANNUALLY' THEN 6 WHEN 'ANNUALLY' THEN 12 END AS months,
       CASE plan."interval" WHEN 'MONTHLY' THEN 0 ELSE 500 END AS discount_bps
FROM "BillingPlan" AS plan
WHERE plan."tier" IN ('TEAM_1_4', 'TEAM_5_10', 'TEAM_11_20')
  AND plan."active" = true;

UPDATE "BillingPlan" AS old
SET "active" = false,
    "updatedAt" = CURRENT_TIMESTAMP
FROM "_SmallTeamNewPricing" AS source
WHERE old."id" = source."id";

INSERT INTO "BillingPlan" (
  "id", "tier", "interval", "currency", "minMembers", "maxMembers", "amountMinor",
  "sourceNgnAmountMinor", "discountBasisPoints", "fxRateNgnPerUsd", "paystackPlanCode",
  "name", "entitlements", "version", "effectiveAt", "active", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), source."tier", source."interval", source."currency",
  source."minMembers", source."maxMembers",
  CASE WHEN source."currency" = 'NGN' THEN priced.new_ngn_amount ELSE ROUND(priced.new_ngn_amount::NUMERIC / 1350)::INTEGER END,
  priced.new_ngn_amount, source.discount_bps,
  CASE WHEN source."currency" = 'USD' THEN 1350 ELSE NULL END,
  NULL,
  regexp_replace(source."name", ' (NGN|USD)$', '') || ' ' || source."currency",
  source."entitlements", source.next_version, CURRENT_TIMESTAMP, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "_SmallTeamNewPricing" AS source
CROSS JOIN LATERAL (
  SELECT ((source.monthly_ngn::BIGINT * source.months * (10000 - source.discount_bps) + 5000) / 10000)::INTEGER AS new_ngn_amount
) AS priced;

DROP TABLE "_SmallTeamNewPricing";
