-- These legacy plans were retired when the supported seat bands were reduced.
-- The preceding enum migration preserves them only to safely migrate the enum;
-- remove them now that their plan ids are confirmed to have no references.
DELETE FROM "BillingPlan"
WHERE "name" LIKE 'Retired Team 21-50 %'
   OR "name" LIKE 'Retired Team 51-100 %';
