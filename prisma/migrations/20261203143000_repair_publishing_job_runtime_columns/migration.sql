-- Repair two columns that were present in the source migration after it had
-- already been recorded as applied on some development databases.
ALTER TABLE "PublishingJob"
  ADD COLUMN IF NOT EXISTS "nextStatusCheckAt" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "requestedById" UUID;

UPDATE "PublishingJob" AS job
SET "requestedById" = content."createdById"
FROM "Content" AS content
WHERE job."contentId" = content."id"
  AND job."requestedById" IS NULL;

ALTER TABLE "PublishingJob"
  ALTER COLUMN "requestedById" SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PublishingJob_requestedById_fkey') THEN
    ALTER TABLE "PublishingJob"
      ADD CONSTRAINT "PublishingJob_requestedById_fkey"
      FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "PublishingJob_status_nextStatusCheckAt_idx"
  ON "PublishingJob"("status", "nextStatusCheckAt");
