BEGIN;

-- Keep organization account IDs and foreign-key relationships. Retire only legacy native
-- Meta connections; any still-open jobs stay in history but require explicit user action.
UPDATE "PublishingJob" AS job
SET "status" = 'REQUIRES_MANUAL_ACTION',
    "errorCode" = 'LEGACY_META_PROVIDER_REMOVED',
    "errorMessage" = 'Reconnect this Facebook or Instagram account through Outstand before publishing.',
    "completedAt" = COALESCE(job."completedAt", CURRENT_TIMESTAMP),
    "nextStatusCheckAt" = NULL
FROM "PlatformAccount" AS account
WHERE job."platformAccountId" = account."id"
  AND account."platform" IN ('FACEBOOK', 'INSTAGRAM')
  AND account."provider" <> 'OUTSTAND'
  AND job."status" IN ('PENDING', 'SCHEDULED', 'PROCESSING', 'AWAITING_CONFIRMATION');

UPDATE "PlatformAccount"
SET "status" = 'DISCONNECTED',
    "encryptedAccessToken" = NULL,
    "encryptedRefreshToken" = NULL,
    "tokenExpiresAt" = NULL,
    "grantedScopes" = ARRAY[]::TEXT[],
    "connectionMode" = NULL,
    "tokenUpdatedAt" = NULL
WHERE "platform" IN ('FACEBOOK', 'INSTAGRAM')
  AND "provider" <> 'OUTSTAND';

-- Recompute aggregate state for content affected by retired queued jobs without deleting
-- destination or publishing history.
WITH affected AS (
  SELECT DISTINCT job."contentId", job."organizationId"
  FROM "PublishingJob" AS job
  WHERE job."errorCode" = 'LEGACY_META_PROVIDER_REMOVED'
), aggregate_status AS (
  SELECT job."contentId", job."organizationId",
         BOOL_AND(job."status" IN ('PUBLISHED', 'FAILED', 'CANCELLED', 'REQUIRES_MANUAL_ACTION')) AS all_done,
         COUNT(*) FILTER (WHERE job."status" = 'PUBLISHED') AS published_count,
         COUNT(*) AS job_count,
         BOOL_OR(job."status" IN ('PROCESSING', 'AWAITING_CONFIRMATION')) AS in_progress
  FROM "PublishingJob" AS job
  JOIN affected USING ("contentId", "organizationId")
  GROUP BY job."contentId", job."organizationId"
)
UPDATE "Content" AS content
SET "status" = CASE
  WHEN aggregate_status.all_done AND aggregate_status.published_count = aggregate_status.job_count THEN 'PUBLISHED'::"ContentStatus"
  WHEN aggregate_status.all_done AND aggregate_status.published_count > 0 THEN 'PARTIALLY_PUBLISHED'::"ContentStatus"
  WHEN aggregate_status.all_done THEN 'FAILED'::"ContentStatus"
  WHEN aggregate_status.in_progress THEN 'PUBLISHING'::"ContentStatus"
  ELSE 'SCHEDULED'::"ContentStatus"
END
FROM aggregate_status
WHERE content."id" = aggregate_status."contentId"
  AND content."organizationId" = aggregate_status."organizationId";

DROP TABLE IF EXISTS "MetaTokenDiscovery";
DROP TABLE IF EXISTS "InstagramTesterRequest";
DROP TYPE IF EXISTS "InstagramTesterStatus";

-- MANUAL_TOKEN existed only for the removed Facebook/Instagram BYO token flow.
ALTER TABLE "PlatformAccount" ALTER COLUMN "connectionMode" TYPE TEXT USING "connectionMode"::TEXT;
UPDATE "PlatformAccount" SET "connectionMode" = NULL WHERE "connectionMode" = 'MANUAL_TOKEN';
DROP TYPE "PlatformConnectionMode";
CREATE TYPE "PlatformConnectionMode" AS ENUM ('OAUTH');
ALTER TABLE "PlatformAccount"
  ALTER COLUMN "connectionMode" TYPE "PlatformConnectionMode"
  USING "connectionMode"::"PlatformConnectionMode";

ALTER TABLE "PlatformAccount"
  DROP COLUMN "authenticationProvider",
  DROP COLUMN "tokenType",
  DROP COLUMN "lastVerifiedAt";

COMMIT;
