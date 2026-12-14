-- These jobs were created for the previous Facebook/Instagram provider and
-- cannot be reconciled or safely resubmitted using the new provider IDs.
UPDATE "PublishingJob" AS job
SET "status" = 'REQUIRES_MANUAL_ACTION',
    "nextStatusCheckAt" = NULL,
    "completedAt" = CURRENT_TIMESTAMP,
    "errorCode" = 'PROVIDER_MIGRATION_RECONNECT_REQUIRED',
    "errorMessage" = 'Reconnect this destination and review the post before creating a new publishing job'
FROM "PlatformAccount" AS account
WHERE job."platformAccountId" = account."id"
  AND account."provider" = 'POST_FOR_ME'
  AND account."providerAccountId" IS NULL
  AND account."platform" IN ('FACEBOOK', 'INSTAGRAM')
  AND job."status" IN ('PENDING', 'SCHEDULED', 'PROCESSING', 'AWAITING_CONFIRMATION');
