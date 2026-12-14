ALTER TABLE "UsageReservation"
  ADD COLUMN "platform" "ExternalPlatform";

ALTER TABLE "UsageRecord"
  ADD COLUMN "platform" "ExternalPlatform";

UPDATE "UsageReservation" AS reservation
SET "platform" = account."platform"
FROM "PublishingJob" AS job
JOIN "PlatformAccount" AS account
  ON account."organizationId" = job."organizationId"
 AND account."id" = job."platformAccountId"
WHERE reservation."organizationId" = job."organizationId"
  AND reservation."operationKey" = 'publishing:' || job."id"::text;

UPDATE "UsageRecord" AS usage
SET "platform" = account."platform"
FROM "PublishingJob" AS job
JOIN "PlatformAccount" AS account
  ON account."organizationId" = job."organizationId"
 AND account."id" = job."platformAccountId"
WHERE usage."organizationId" = job."organizationId"
  AND usage."action" = 'SOCIAL_PUBLISH'
  AND usage."metadata"->>'jobId' = job."id"::text;

DROP INDEX "UsageReservation_organizationId_allowanceDate_status_idx";
CREATE INDEX "UsageReservation_organizationId_allowanceDate_platform_status_idx"
  ON "UsageReservation"("organizationId", "allowanceDate", "platform", "status");

DROP INDEX "UsageRecord_organizationId_allowanceDate_createdAt_idx";
CREATE INDEX "UsageRecord_organizationId_allowanceDate_platform_createdAt_idx"
  ON "UsageRecord"("organizationId", "allowanceDate", "platform", "createdAt");
