/**
 * Pure date helpers with no database access, so client components can import
 * them without dragging the SQLite driver into the browser bundle. Anything
 * that needs public holidays or the working-day calendar lives in dates.ts.
 */
/** Today as an ISO yyyy-mm-dd string in local time. */
export function today(): string {
  return toISO(new Date());
}

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parse an ISO date as local midnight (not UTC, which shifts the day). */
export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso: string, n: number): string {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function eachDay(startISO: string, endISO: string): string[] {
  const out: string[] = [];
  let cur = startISO;
  // Guard against an inverted range producing an unbounded loop.
  if (fromISO(endISO) < fromISO(startISO)) return out;
  while (fromISO(cur) <= fromISO(endISO)) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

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
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** 'yyyy-mm' period key used to make accrual runs idempotent. */
export function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** Format for display, e.g. "04 Sep 2026". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = fromISO(iso.slice(0, 10));
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getDate()).padStart(2, "0")} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const iso = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatDate(value.slice(0, 10));
  return `${formatDate(toISO(d))} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * How long somebody has been employed, as whole years and leftover months.
 *
 * Counted the way a person counts it: a year is up on the anniversary of the
 * start date, so somebody who started on 1 June 2009 has seventeen years on
 * 1 June 2026 and sixteen years eleven months on 31 May 2026. Returns null for
 * a start date in the future, which is what a new starter's record looks like
 * between HR approving them and their first day.
 */
export function serviceOn(startISO: string, onISO: string = today()): { years: number; months: number } | null {
  const start = fromISO(startISO);
  const on = fromISO(onISO);
  if (on < start) return null;

  const months =
    (on.getFullYear() - start.getFullYear()) * 12 +
    (on.getMonth() - start.getMonth()) -
    (on.getDate() < start.getDate() ? 1 : 0);

  return { years: Math.floor(months / 12), months: months % 12 };
}

/** "17 years", "3 years 4 months", "5 months", "Starts 1 Jun 2026". */
export function serviceLabel(startISO: string, onISO: string = today()): string {
  const s = serviceOn(startISO, onISO);
  if (!s) return `Starts ${formatDate(startISO)}`;

  const y = s.years === 1 ? "1 year" : `${s.years} years`;
  const m = s.months === 1 ? "1 month" : `${s.months} months`;
  if (s.years === 0 && s.months === 0) return "Less than a month";
  if (s.years === 0) return m;
  if (s.months === 0) return y;
  return `${y} ${m}`;
}

/** The last day of the month this date falls in. */
export function endOfMonth(iso: string): string {
  const d = fromISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/**
 * The same date shifted by whole months, clamped to the end of a short month.
 *
 * Clamping is what stops 31 January plus one month from becoming 3 March, and
 * 29 February plus twelve months from becoming 1 March.
 */
export function addMonths(iso: string, n: number): string {
  const d = fromISO(iso);
  const day = d.getDate();
  const shifted = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  shifted.setDate(Math.min(day, last));
  return toISO(shifted);
}
