import type { FastifyPluginAsync } from "fastify";
import { createContentController, getContentController, listContentController } from "../Controllers/content.controller.js";

const organizationHeader = {
  type: "object",
  required: ["x-organization-id"],
  properties: { "x-organization-id": { type: "string", format: "uuid" } },
};

export const contentRoutes: FastifyPluginAsync = async (app) => {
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
};
