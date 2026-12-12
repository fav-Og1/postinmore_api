CREATE TYPE "MediaProcessingStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');

ALTER TABLE "MediaAsset"
ADD COLUMN "processingStatus" "MediaProcessingStatus";

UPDATE "MediaAsset"
SET "processingStatus" = CASE
  WHEN "status" = 'PROCESSING_FAILED' THEN 'FAILED'::"MediaProcessingStatus"
  WHEN "status" = 'READY' THEN 'READY'::"MediaProcessingStatus"
  WHEN "status" IN ('UPLOADED', 'PROCESSING') THEN 'QUEUED'::"MediaProcessingStatus"
  ELSE NULL
END,
"status" = CASE
  WHEN "status" IN ('UPLOADED', 'PROCESSING', 'PROCESSING_FAILED') THEN 'READY'::"MediaAssetStatus"
  ELSE "status"
END;
