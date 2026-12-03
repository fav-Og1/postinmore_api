import { describe, expect, it } from "vitest";
import { calendarQuerySchema, overviewQuerySchema } from "../src/modules/calendar/calendar.contracts.js";
import { getUtcCalendarRange } from "../src/Utils/date-time.js";

describe("calendar query contracts", () => {
  it("applies default views and periods while requiring an explicit calendar date", () => {
    expect(calendarQuerySchema.parse({ date: "2026-12-01" })).toEqual({
      view: "month",
      date: "2026-12-01",
    });
    expect(overviewQuerySchema.parse({ date: "2026-12-01" })).toEqual({
      period: "month",
      date: "2026-12-01",
    });
  });

  it("rejects invalid dates and time zones", () => {
    expect(calendarQuerySchema.safeParse({ date: "2026-02-30" }).success).toBe(false);
    expect(overviewQuerySchema.safeParse({
      date: "2026-12-01",
      timeZone: "Mars/Olympus",
    }).success).toBe(false);
  });
});

describe("timezone-aware calendar ranges", () => {
  it("uses Monday as the start of a week and includes the end exclusively", () => {
    const range = getUtcCalendarRange("week", "2024-01-03", "UTC");
    expect(range.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(range.endExclusive.toISOString()).toBe("2024-01-08T00:00:00.000Z");
  });

  it("covers leap days in month and year periods", () => {
    const month = getUtcCalendarRange("month", "2024-02-29", "UTC");
    const year = getUtcCalendarRange("year", "2024-02-29", "UTC");
    expect(month.endExclusive.toISOString()).toBe("2024-03-01T00:00:00.000Z");
    expect(year.endExclusive.toISOString()).toBe("2025-01-01T00:00:00.000Z");
    expect(year.endExclusive.getTime() - year.start.getTime()).toBe(366 * 24 * 60 * 60 * 1000);
  });

  it("accounts for daylight-saving transitions instead of assuming 24-hour days", () => {
    const springForward = getUtcCalendarRange("day", "2024-03-10", "America/Los_Angeles");
    const fallBack = getUtcCalendarRange("day", "2024-11-03", "America/Los_Angeles");
    expect(springForward.endExclusive.getTime() - springForward.start.getTime()).toBe(23 * 60 * 60 * 1000);
    expect(fallBack.endExclusive.getTime() - fallBack.start.getTime()).toBe(25 * 60 * 60 * 1000);
  });

  it("starts a local day at the first valid time when midnight is skipped", () => {
    const range = getUtcCalendarRange("day", "2018-11-04", "America/Sao_Paulo");
    expect(range.start.toISOString()).toBe("2018-11-04T03:00:00.000Z");
  });
});
