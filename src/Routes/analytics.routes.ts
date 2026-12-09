import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { isValidCalendarDate, isValidIanaTimeZone } from "../Utils/date-time.js";
import { getPublishingAnalytics } from "../modules/analytics/analytics.service.js";

export const analyticsRoutes: FastifyPluginAsync = async (app) => {
  app.get("/", { schema: { tags: ["analytics"], summary: "Get personal analytics and organization analytics when permitted", headers: { type: "object", required: ["x-organization-id"], properties: { "x-organization-id": { type: "string", format: "uuid" } } }, querystring: { type: "object", required: ["from", "to"], additionalProperties: false, properties: { from: { type: "string", format: "date" }, to: { type: "string", format: "date" }, timeZone: { type: "string", default: "UTC" }, groupBy: { type: "string", enum: ["day", "week", "month"], default: "day" }, platformAccountId: { type: "string", format: "uuid" } } } } }, async (request, reply) => {
    const query = z.object({ from: z.string().refine(isValidCalendarDate), to: z.string().refine(isValidCalendarDate), timeZone: z.string().refine(isValidIanaTimeZone).default("UTC"), groupBy: z.enum(["day", "week", "month"]).default("day"), platformAccountId: z.string().uuid().optional() }).strict().parse(request.query);
    const identity = await requireIdentity(request);
    return reply.send(await getPublishingAnalytics(identity.userId, getOrganizationId(request), { from: query.from, to: query.to, timeZone: query.timeZone, groupBy: query.groupBy, ...(query.platformAccountId ? { platformAccountId: query.platformAccountId } : {}) }));
  });
};
