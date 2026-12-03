import { z } from "zod";
import { isValidCalendarDate, isValidIanaTimeZone } from "../../Utils/date-time.js";

const calendarDateSchema = z.string().refine(isValidCalendarDate, "Date must be a valid YYYY-MM-DD calendar date");
const timeZoneSchema = z.string().min(1).max(64).refine(isValidIanaTimeZone, "Timezone must be a valid IANA timezone");

export const calendarQuerySchema = z.object({
  view: z.enum(["month", "week", "day"]).default("month"),
  date: calendarDateSchema,
  timeZone: timeZoneSchema.optional(),
}).strict();

export const overviewQuerySchema = z.object({
  period: z.enum(["day", "week", "month", "year"]).default("month"),
  date: calendarDateSchema,
  timeZone: timeZoneSchema.optional(),
}).strict();

export type CalendarQuery = z.infer<typeof calendarQuerySchema>;
export type OverviewQuery = z.infer<typeof overviewQuerySchema>;
