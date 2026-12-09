CREATE TYPE "MediaAssetStatus" AS ENUM ('PENDING_UPLOAD', 'UPLOADED', 'PROCESSING', 'READY', 'PROCESSING_FAILED', 'DELETE_PENDING', 'DELETED');
CREATE TYPE "MediaResourceType" AS ENUM ('IMAGE', 'VIDEO');

CREATE TABLE "MediaAsset" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "uploadedById" UUID NOT NULL,
  "storageProvider" VARCHAR(32) NOT NULL DEFAULT 'S3',
  "storageBucket" VARCHAR(255) NOT NULL,
  "storageKey" VARCHAR(1024) NOT NULL,
  "originalFilename" VARCHAR(255) NOT NULL,
  "mimeType" VARCHAR(128) NOT NULL,
  "resourceType" "MediaResourceType" NOT NULL,
  "fileSize" BIGINT NOT NULL,
  "checksum" VARCHAR(128),
  "width" INTEGER,
  "height" INTEGER,
  "durationSeconds" DOUBLE PRECISION,
  "metadata" JSONB,
  "status" "MediaAssetStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
  "uploadExpiresAt" TIMESTAMPTZ(3),
  "multipartUploadId" VARCHAR(512),
  "processingError" TEXT,
  "deletedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MediaAsset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MediaAsset_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MediaAsset_organizationId_id_key" ON "MediaAsset"("organizationId", "id");
CREATE UNIQUE INDEX "MediaAsset_storageBucket_storageKey_key" ON "MediaAsset"("storageBucket", "storageKey");
CREATE INDEX "MediaAsset_organizationId_status_createdAt_idx" ON "MediaAsset"("organizationId", "status", "createdAt");

CREATE TABLE "MediaVariant" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "mediaAssetId" UUID NOT NULL,
  "variantType" VARCHAR(32) NOT NULL,
  "storageBucket" VARCHAR(255) NOT NULL,
  "storageKey" VARCHAR(1024) NOT NULL,
  "mimeType" VARCHAR(128) NOT NULL,
  "fileSize" BIGINT NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MediaVariant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MediaVariant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MediaVariant_mediaAsset_fkey" FOREIGN KEY ("organizationId", "mediaAssetId") REFERENCES "MediaAsset"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MediaVariant_mediaAssetId_variantType_key" ON "MediaVariant"("mediaAssetId", "variantType");
CREATE INDEX "MediaVariant_organizationId_mediaAssetId_idx" ON "MediaVariant"("organizationId", "mediaAssetId");

CREATE TABLE "ContentMedia" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contentId" UUID NOT NULL,
  "mediaAssetId" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "mediaRole" VARCHAR(32) NOT NULL DEFAULT 'ATTACHMENT',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContentMedia_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ContentMedia_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentMedia_content_fkey" FOREIGN KEY ("organizationId", "contentId") REFERENCES "Content"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ContentMedia_media_fkey" FOREIGN KEY ("organizationId", "mediaAssetId") REFERENCES "MediaAsset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContentMedia_contentId_mediaAssetId_key" ON "ContentMedia"("contentId", "mediaAssetId");
CREATE UNIQUE INDEX "ContentMedia_contentId_position_key" ON "ContentMedia"("contentId", "position");
CREATE INDEX "ContentMedia_organizationId_mediaAssetId_idx" ON "ContentMedia"("organizationId", "mediaAssetId");