ALTER TABLE "MediaAsset"
  ADD COLUMN "unusedExpiresAt" TIMESTAMPTZ(3),
  ADD COLUMN "usedAt" TIMESTAMPTZ(3);

CREATE INDEX "MediaAsset_status_unusedExpiresAt_idx"
  ON "MediaAsset"("status", "unusedExpiresAt");

UPDATE "MediaAsset" AS asset
SET "usedAt" = refs."firstUsedAt", "unusedExpiresAt" = NULL
FROM (
  SELECT "mediaAssetId", MIN("createdAt") AS "firstUsedAt"
  FROM "ContentMedia"
  GROUP BY "mediaAssetId"
) AS refs
WHERE refs."mediaAssetId" = asset."id";

UPDATE "MediaAsset"
SET "unusedExpiresAt" = "createdAt" + INTERVAL '24 hours'
WHERE "usedAt" IS NULL
  AND "status" IN ('PENDING_UPLOAD', 'UPLOADED', 'PROCESSING', 'PROCESSING_FAILED', 'READY');
