
/**
 * Pure date helpers with no database access, so client components can import
 * them without dragging the SQLite driver into the browser bundle.
 *
 * Anything that needs public holidays or the working-day calendar
 * lives in dates.ts.
 */

export const BUSINESS_TIME_ZONE = "Africa/Johannesburg";

/**
 * Today as an ISO yyyy-mm-dd string in the device/server's local timezone.
 *
 * Retained for compatibility with existing application behaviour.
 * For HR business-date rules, use businessToday() instead.
 */
export function today(): string {
  return toISO(new Date());
}

/**
 * Convert a Date to yyyy-mm-dd using the device/server's local timezone.
 */
export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");

  return `${y}-${m}-${day}`;
}

/** True only for a real calendar date written as yyyy-mm-dd. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Returns the business date in South Africa as yyyy-mm-dd.
 *
 * Uses Africa/Johannesburg regardless of the device/server timezone.
 *
 * The optional Date argument allows deterministic testing around
 * Johannesburg midnight.
 *
 * Examples:
 *
 * businessToday(new Date("2026-11-20T21:59:00Z"))
 * // "2026-11-20"
 *
 * businessToday(new Date("2026-11-20T22:01:00Z"))
 * // "2026-11-21"
 */
export function businessToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const get = (type: string): string => {
    const value = parts.find((part) => part.type === type)?.value;

    if (!value) {
      throw new Error(`Missing ${type} in business date.`);
    }

    return value;
  };

  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Johannesburg wall-clock time as HH:mm, independent of the process timezone. */
export function businessTime(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = parts.find((part) => part.type === "hour")?.value;
  const minute = parts.find((part) => part.type === "minute")?.value;
  if (!hour || !minute) throw new Error("Missing clock time in business date.");
  return `${hour}:${minute}`;
}

/** Calendar date and clock time derived from one supplied instant. */
export function businessDateTime(now: Date = new Date()): { date: string; time: string } {
  return { date: businessToday(now), time: businessTime(now) };
}

/** Keep a valid selected calendar date; otherwise default to Johannesburg today. */
export function calendarDateOrBusinessToday(value: unknown, now: Date = new Date()): string {
  return isCalendarDate(value) ? value : businessToday(now);
}

/**
 * Parse an ISO date as local midnight.
 *
 * Avoids parsing yyyy-mm-dd as UTC, which can shift calendar dates.
 */
export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);

  return new Date(y, m - 1, d);
}

/**
 * Add a number of calendar days to an ISO date.
 */
export function addDays(iso: string, n: number): string {
  const d = fromISO(iso);

  d.setDate(d.getDate() + n);

  return toISO(d);
}

/**
 * Return each calendar date in an inclusive range.
 */
export function eachDay(startISO: string, endISO: string): string[] {
  const out: string[] = [];
  let cur = startISO;

  // Guard against an inverted range producing an unbounded loop.
  if (fromISO(endISO) < fromISO(startISO)) {
    return out;
  }

  while (fromISO(cur) <= fromISO(endISO)) {
    out.push(cur);
    cur = addDays(cur, 1);
  }

  return out;
}

/**
 * Check whether an ISO date falls on Saturday or Sunday.
 */
export function isWeekend(iso: string): boolean {
  const day = fromISO(iso).getDay();

  return day === 0 || day === 6;
}

export function isSaturday(iso: string): boolean {
  return fromISO(iso).getDay() === 6;
}

export function isSunday(iso: string): boolean {
  return fromISO(iso).getDay() === 0;
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Format a year and month as a readable label.
 *
 * Example: monthLabel(2026, 11) -> "November 2026"
 */
export function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/**
 * yyyy-mm period key used to make accrual runs idempotent.
 */
export function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Return the number of days in a calendar month.
 */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Format a date-only value for display.
 *
 * Example: "2026-09-04" -> "04 Sep 2026"
 */
export function formatDate(
  iso: string | null | undefined
): string {
  if (!iso) {
    return "—";
  }

  const d = fromISO(iso.slice(0, 10));

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  return `${String(d.getDate()).padStart(2, "0")} ${
    months[d.getMonth()]
  } ${d.getFullYear()}`;
}

/**
 * Format a timestamp for display in Johannesburg time.
 *
 * Assumes timestamps without a timezone suffix are UTC,
 * preserving the previous function's interpretation.
 *
 * Examples:
 * - "2026-11-20T22:01:00Z"
 * - "2026-11-20 22:01:00"
 *
 * Both display as 21 Nov 2026 00:01.
 */
export function formatDateTime(
  value: string | null | undefined
): string {
  if (!value) {
    return "—";
  }

  const iso = value.includes("T")
    ? value
    : value.replace(" ", "T") + "Z";

  const d = new Date(iso);

  if (Number.isNaN(d.getTime())) {
    return formatDate(value.slice(0, 10));
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);

  const get = (type: string): string => {
    const part = parts.find((item) => item.type === type);

    if (!part) {
      throw new Error(`Missing ${type} in formatted date/time.`);
    }

    return part.value;
  };

  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time = `${get("hour")}:${get("minute")}`;

  return `${formatDate(date)} ${time}`;
}

/**
 * How long somebody has been employed, as whole years and leftover months.
 *
 * Counted using employment anniversaries.
 *
 * Example:
 * A person starting on 1 June 2009 has seventeen years of service
 * on 1 June 2026, and sixteen years eleven months on 31 May 2026.
 *
 * Returns null for a start date in the future.
 *
 * The default remains today() for compatibility.
 */
export function serviceOn(
  startISO: string,
  onISO: string = today()
): { years: number; months: number } | null {
  const start = fromISO(startISO);
  const on = fromISO(onISO);

  if (on < start) {
    return null;
  }

  const months =
    (on.getFullYear() - start.getFullYear()) * 12 +
    (on.getMonth() - start.getMonth()) -
    (on.getDate() < start.getDate() ? 1 : 0);

  return {
    years: Math.floor(months / 12),
    months: months % 12,
  };
}

/**
 * Format employee service duration.
 *
 * Examples:
 * - "17 years"
 * - "3 years 4 months"
 * - "5 months"
 * - "Starts 1 Jun 2026"
 */
export function serviceLabel(
  startISO: string,
  onISO: string = today()
): string {
  const s = serviceOn(startISO, onISO);

  if (!s) {
    return `Starts ${formatDate(startISO)}`;
  }

  const y =
    s.years === 1 ? "1 year" : `${s.years} years`;

  const m =
    s.months === 1 ? "1 month" : `${s.months} months`;

  if (s.years === 0 && s.months === 0) {
    return "Less than a month";
  }

  if (s.years === 0) {
    return m;
  }

  if (s.months === 0) {
    return y;
  }

  return `${y} ${m}`;
}

/**
 * Return the final calendar day of the month containing an ISO date.
 */
export function endOfMonth(iso: string): string {
  const d = fromISO(iso);

  return toISO(
    new Date(d.getFullYear(), d.getMonth() + 1, 0)
  );
}

/**
 * Shift an ISO date by whole months, clamping to the last
 * valid day of shorter months.
 *
 * Examples:
 * - 31 January + 1 month -> 28 February (non-leap year)
 * - 29 February + 12 months -> 28 February
 */
export function addMonths(iso: string, n: number): string {
  const d = fromISO(iso);
  const day = d.getDate();

  const shifted = new Date(
    d.getFullYear(),
    d.getMonth() + n,
    1
  );

  const last = new Date(
    shifted.getFullYear(),
    shifted.getMonth() + 1,
    0
  ).getDate();

  shifted.setDate(Math.min(day, last));

  return toISO(shifted);
}
