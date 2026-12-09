import type { FastifyPluginAsync } from "fastify";
import { getDashboardOverviewController } from "../Controllers/dashboard.controller.js";

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get("/overview", {
    schema: {
      tags: ["dashboard"],
      summary: "Get dashboard metrics, publishing momentum, today's schedule, activity, and workspace health",
      headers: { type: "object", required: ["x-organization-id"], properties: { "x-organization-id": { type: "string", format: "uuid" } } },
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: {
          date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          timeZone: { type: "string", maxLength: 64 },
          upcomingCursor: { type: "string", format: "uuid" },
          upcomingLimit: { type: "integer", minimum: 1, maximum: 100, default: 8 },
          activityCursor: { type: "string", format: "uuid" },
          activityLimit: { type: "integer", minimum: 1, maximum: 100, default: 8 },
        },
      },
    },
  }, getDashboardOverviewController);
};
