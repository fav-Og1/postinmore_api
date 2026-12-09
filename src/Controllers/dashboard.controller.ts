import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireIdentity } from "../Middlewares/authenticate.js";
import { getOrganizationId } from "../Middlewares/organization-context.js";
import { parseBody } from "../Utils/validation.js";
import { isValidCalendarDate, isValidIanaTimeZone } from "../Utils/date-time.js";
import { getDashboardOverview } from "../modules/dashboard/dashboard.service.js";

export async function getDashboardOverviewController(request: FastifyRequest, reply: FastifyReply) {
  const query = parseBody(z.object({
    date: z.string().optional().refine((value) => value === undefined || isValidCalendarDate(value), "Date must be a valid YYYY-MM-DD date"),
    timeZone: z.string().optional().refine((value) => value === undefined || isValidIanaTimeZone(value), "Timezone must be a valid IANA timezone"),
    upcomingCursor: z.string().uuid().optional(),
    upcomingLimit: z.coerce.number().int().min(1).max(100).default(8),
    activityCursor: z.string().uuid().optional(),
    activityLimit: z.coerce.number().int().min(1).max(100).default(8),
  }).strict(), request.query);
  const identity = await requireIdentity(request);
  return reply.send(await getDashboardOverview(identity.userId, getOrganizationId(request), query.date, query.timeZone, { upcomingLimit: query.upcomingLimit, activityLimit: query.activityLimit, ...(query.upcomingCursor ? { upcomingCursor: query.upcomingCursor } : {}), ...(query.activityCursor ? { activityCursor: query.activityCursor } : {}) }));
}
