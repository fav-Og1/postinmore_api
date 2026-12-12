import type { FastifyPluginAsync } from "fastify";
import {
  abortMediaUploadController,
  completeMediaUploadController,
  deleteMediaController,
  getMediaController,
  getMediaThumbnailController,
  initiateMediaUploadController,
  listMediaController,
  signMediaPartsController,
  retryMediaProcessingController,
} from "../Controllers/media.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};
const assetParams = { type: "object", required: ["assetId"], properties: { assetId: { type: "string", format: "uuid" } } };

export const mediaRoutes: FastifyPluginAsync = async (app) => {
  app.post("/upload/initiate", { schema: { tags: ["media"], summary: "Authorize a direct private S3 upload", headers: organizationHeader } }, initiateMediaUploadController);

  app.post("/upload/:assetId/parts/sign", { schema: { tags: ["media"], summary: "Sign multipart S3 upload part URLs", headers: organizationHeader, params: assetParams } }, signMediaPartsController);

  app.post("/upload/:assetId/complete", { schema: { tags: ["media"], summary: "Verify and complete a direct or multipart upload", headers: organizationHeader, params: assetParams } }, completeMediaUploadController);

  app.post("/upload/:assetId/abort", { schema: { tags: ["media"], summary: "Abort a pending multipart upload", headers: organizationHeader, params: assetParams } }, abortMediaUploadController);

  app.get("/", { schema: { tags: ["media"], summary: "Search the organization's media library using thumbnails", headers: organizationHeader } }, listMediaController);

  app.get("/:assetId", { schema: { tags: ["media"], summary: "Get media metadata and a signed thumbnail URL", headers: organizationHeader, params: assetParams } }, getMediaController);

  app.get("/:assetId/thumbnail", { schema: { tags: ["media"], summary: "Get a short-lived thumbnail URL", headers: organizationHeader, params: assetParams } }, getMediaThumbnailController);

  app.post("/:assetId/retry-processing", { schema: { tags: ["media"], summary: "Retry failed media metadata and thumbnail processing", headers: organizationHeader, params: assetParams } }, retryMediaProcessingController);
  
  app.delete("/:assetId", { schema: { tags: ["media"], summary: "Queue safe media deletion after reference checks", headers: organizationHeader, params: assetParams } }, deleteMediaController);
};
