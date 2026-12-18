import type { FastifyPluginAsync } from "fastify";
import { commitContentActionController, createContentController, decideContentApprovalController, editContentController, getContentController, listContentController, submitContentForApprovalController } from "../Controllers/content.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};

export const contentRoutes: FastifyPluginAsync = async (app) => {
  app.post("/actions", {
    schema: { tags: ["content"], summary: "Commit a composed post as a draft, publish-now action, or scheduled post", headers: organizationHeader },
  }, commitContentActionController);

  app.post("/", {
    schema: {
      tags: ["content"],
      summary: "Create an organization-scoped social content draft",
      headers: organizationHeader,
    },
  }, createContentController);

  app.get("/", {
    schema: {
      tags: ["content"],
      summary: "List organization content",
      headers: organizationHeader,
      querystring: {
        type: "object",
        properties: {
          cursor: { type: "string", format: "uuid" },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
          view: { type: "string", enum: ["library", "calendar", "approvals", "scheduled", "publishing-history"], default: "library" },
          scope: { type: "string", enum: ["ORGANIZATION"] },
          status: { type: "string", enum: ["DRAFT", "AWAITING_REVIEW", "APPROVED", "SCHEDULED", "PUBLISHING", "PARTIALLY_PUBLISHED", "PUBLISHED", "FAILED", "CANCELLED"] },
          from: { type: "string", format: "date" }, to: { type: "string", format: "date" }, timeZone: { type: "string", default: "UTC" },
        },
      },
    },
  }, listContentController);

  app.get("/:id", {
    schema: {
      tags: ["content"],
      summary: "Get an organization-scoped content item and its history",
      headers: organizationHeader,
      params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
    },
  }, getContentController);

  app.patch("/:id", {
    schema: {
      tags: ["content"],
      summary: "Create a new content version and invalidate prior approval and pending jobs",
      headers: organizationHeader,
      params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
    },
  }, editContentController);

  app.post("/:id/submit-for-approval", {
    schema: { tags: ["content"], summary: "Submit the current exact content version for review", headers: organizationHeader, params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } } },
  }, submitContentForApprovalController);

  app.post("/:id/approval-decision", {
    schema: {
      tags: ["content"],
      summary: "Approve or reject the current pending content version",
      headers: organizationHeader,
      params: { type: "object", required: ["id"], properties: { id: { type: "string", format: "uuid" } } },
    },
  }, decideContentApprovalController);
};
