export type CalendarPeriod = "day" | "week" | "month" | "year";

export interface UtcDateRange {
  start: Date;
  endExclusive: Date;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function civilDateTimeToTimestamp(parts: LocalDateTimeParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return date.getTime();
}

function parseCalendarDate(value: string): Omit<LocalDateTimeParts, "hour" | "minute" | "second"> {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    throw new RangeError("Date must use the YYYY-MM-DD format");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = civilDateTimeToTimestamp({ year, month, day, hour: 0, minute: 0, second: 0 });
  const parsed = new Date(timestamp);

  if (
    year < 1 ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    throw new RangeError("Date must be a valid calendar date");
  }

  return { year, month, day };
}

export function isValidCalendarDate(value: string): boolean {
  try {
    parseCalendarDate(value);
    return true;
  } catch {
    return false;
  }
}

export function isValidIanaTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function getLocalDateTimeParts(date: Date, timeZone: string): LocalDateTimeParts {
  const values = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const parts = Object.fromEntries(values.map(({ type, value }) => [type, value]));

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function startOfLocalDate(date: string, timeZone: string): Date {
  if (!isValidIanaTimeZone(timeZone)) {
    throw new RangeError("Timezone must be a valid IANA timezone");
  }

  const calendarDate = parseCalendarDate(date);
  const targetTimestamp = civilDateTimeToTimestamp({
    ...calendarDate,
    hour: 0,
    minute: 0,
    second: 0,
  });
  const candidates = new Map<number, number>();
  const visited = new Set<number>();
  let candidateTimestamp = targetTimestamp;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const localParts = getLocalDateTimeParts(new Date(candidateTimestamp), timeZone);
    const localTimestamp = civilDateTimeToTimestamp(localParts);
    candidates.set(candidateTimestamp, localTimestamp);

    if (localTimestamp === targetTimestamp) {
      return new Date(candidateTimestamp);
    }

    const nextCandidate = candidateTimestamp + targetTimestamp - localTimestamp;
    if (visited.has(nextCandidate)) {
      break;
    }
    visited.add(candidateTimestamp);
    candidateTimestamp = nextCandidate;
  }

  const firstValidLocalTime = [...candidates.entries()]
    .filter(([, localTimestamp]) => localTimestamp >= targetTimestamp)
    .sort(([instantA, localA], [instantB, localB]) => localA - localB || instantA - instantB)[0];

  if (!firstValidLocalTime) {
    throw new RangeError(`Unable to resolve the start of ${date} in ${timeZone}`);
  }

  return new Date(firstValidLocalTime[0]);
}

function addCalendarDays(date: string, days: number): string {
  const parts = parseCalendarDate(date);
  const timestamp = civilDateTimeToTimestamp({ ...parts, hour: 0, minute: 0, second: 0 });
  const result = new Date(timestamp);
  result.setUTCDate(result.getUTCDate() + days);
  return [
    String(result.getUTCFullYear()).padStart(4, "0"),
    String(result.getUTCMonth() + 1).padStart(2, "0"),
    String(result.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function getPeriodDates(period: CalendarPeriod, date: string): { startDate: string; endDate: string } {
  const parts = parseCalendarDate(date);

  if (period === "day") {
    return { startDate: date, endDate: addCalendarDays(date, 1) };
  }

  if (period === "week") {
    const timestamp = civilDateTimeToTimestamp({ ...parts, hour: 0, minute: 0, second: 0 });
    const weekday = new Date(timestamp).getUTCDay();
    const daysSinceMonday = (weekday + 6) % 7;
    const startDate = addCalendarDays(date, -daysSinceMonday);
    return { startDate, endDate: addCalendarDays(startDate, 7) };
  }

  if (period === "month") {
    const startDate = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-01`;
    return { startDate, endDate: addCalendarDays(startDate, daysInMonth(parts.year, parts.month)) };
  }

  const startDate = `${String(parts.year).padStart(4, "0")}-01-01`;
  return { startDate, endDate: `${String(parts.year + 1).padStart(4, "0")}-01-01` };
}

function daysInMonth(year: number, month: number): number {
  const nextMonth = new Date(0);
  nextMonth.setUTCFullYear(year, month, 0);
  nextMonth.setUTCHours(0, 0, 0, 0);
  return nextMonth.getUTCDate();
}

export function getUtcCalendarRange(
  period: CalendarPeriod,
  date: string,
  timeZone: string,
): UtcDateRange {
  const { startDate, endDate } = getPeriodDates(period, date);
  return {
    start: startOfLocalDate(startDate, timeZone),
    endExclusive: startOfLocalDate(endDate, timeZone),
  };
}
