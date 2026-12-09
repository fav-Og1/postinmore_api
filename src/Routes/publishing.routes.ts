import type { FastifyPluginAsync } from "fastify";
import { cancelPublishingController, scheduleContentController } from "../Controllers/publishing.controller.js";
const headers = { type: "object", required: ["x-organization-id"], properties: { "x-organization-id": { type: "string", format: "uuid" } } };
export const publishingRoutes: FastifyPluginAsync = async (app) => {
  app.post("/:id/publish", { schema: { tags: ["publishing"], headers, params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } } }, scheduleContentController);
  app.post("/jobs/:jobId/cancel", { schema: { tags: ["publishing"], headers, params: { type: "object", required: ["jobId"], properties: { jobId: { type: "string", format: "uuid" } } } } }, cancelPublishingController);
};
