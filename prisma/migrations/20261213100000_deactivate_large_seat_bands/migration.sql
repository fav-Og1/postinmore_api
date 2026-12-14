-- The currently offered subscription catalog is limited to teams of 1–20.
-- Keep larger tiers and their existing subscription history in the schema,
-- but remove their plans from the active catalog and new checkout options.
UPDATE "BillingPlan"
SET "active" = false,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "tier" IN ('TEAM_21_50', 'TEAM_51_100')
  AND "active" = true;
