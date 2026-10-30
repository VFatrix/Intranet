/**
 * Working-day helpers. These read the public-holiday and working-Saturday
 * tables, so they are server-only; the pure date helpers they build on live in
 * date-utils.ts and are re-exported here for convenience.
 */
import { db } from "./db";
import { eachDay, fromISO, isSaturday, isSunday, isWeekend } from "./date-utils";
import { defaultRestDays, proRataWorkingDays, type RestDays } from "./rest-days";

export * from "./date-utils";

/** Five- or six-day working week. Decides whether Saturdays are worked. */
export type WorkWeek = 5 | 6;

export function toWorkWeek(value: number | null | undefined): WorkWeek {
  return value === 6 ? 6 : 5;
}

export function publicHolidays(): Map<string, string> {
  const rows = db().prepare(`SELECT date, name FROM public_holidays`).all() as {
    date: string;
    name: string;
  }[];
  return new Map(rows.map((r) => [r.date, r.name]));
}

/**
 * Saturdays the company has scheduled as working days for everyone, including
 * staff who are otherwise on a five-day week.
 */
export function workingSaturdays(): Set<string> {
  const rows = db()
    .prepare(`SELECT event_date FROM company_events WHERE counts_as_working_day = 1`)
    .all() as { event_date: string }[];
  return new Set(rows.map((r) => r.event_date));
}

export interface WorkingDayContext {
  holidays: Map<string, string>;
  extraWorkingDays: Set<string>;
}

/** Loads both lookups once, for loops that test many dates. */
export function workingDayContext(): WorkingDayContext {
  return { holidays: publicHolidays(), extraWorkingDays: workingSaturdays() };
}

/**
 * A day this employee is expected at work.
 *
 * Public holidays never count. Beyond that it is the employee's own rest days
 * that decide, because Avemel works seven days: a five-day week means five of
 * the seven, and one employee is off every Saturday while working every
 * Sunday. Passing `restDays` is how that is expressed.
 *
 * With no rest days recorded the old assumption stands in — weekends off on a
 * five-day week, Sundays off on a six-day one — so nothing changes for an
 * employee nobody has got to yet. A Saturday the company has scheduled as a
 * working day still overrides a Saturday rest day, as it always did.
 */
export function isWorkingDay(
  iso: string,
  workWeek: WorkWeek = 5,
  context?: WorkingDayContext,
  restDays?: RestDays,
): boolean {
  const { holidays, extraWorkingDays } = context ?? workingDayContext();

  if (holidays.has(iso)) return false;

  const rest = restDays && restDays.size > 0 ? restDays : defaultRestDays(workWeek);
  // Monday 0 … Sunday 6, matching the rest-day codes.
  const mondayIndex = (fromISO(iso).getDay() + 6) % 7;

  if (!rest.has(mondayIndex)) return true;
  // A rest day that the company has called in anyway is worked.
  return isSaturday(iso) && extraWorkingDays.has(iso);
}

/**
 * Working days in a leave request, for this employee's working week. Half days
 * at either end each subtract 0.5, but only when that end is a day they work.
 */
export function countWorkingDays(
  startISO: string,
  endISO: string,
  halfDayStart = false,
  halfDayEnd = false,
  workWeek: WorkWeek = 5,
  restDays?: RestDays,
  worksRoster = false,
): number {
  const context = workingDayContext();

  // On a rotating roster there is no weekday rule to apply: charge the share
  // of the calendar they work. Public holidays still come off first.
  if (worksRoster) {
    const covered = eachDay(startISO, endISO).filter((d) => !context.holidays.has(d));
    let total = proRataWorkingDays(covered.length, workWeek);
    if (startISO === endISO) return halfDayStart || halfDayEnd ? 0.5 : total;
    if (halfDayStart) total -= 0.5;
    if (halfDayEnd) total -= 0.5;
    return Math.max(0, total);
  }

  const days = eachDay(startISO, endISO).filter((d) => isWorkingDay(d, workWeek, context, restDays));

  let total = days.length;
  if (total === 0) return 0;

  if (halfDayStart && days[0] === startISO) total -= 0.5;
  if (halfDayEnd && days[days.length - 1] === endISO && startISO !== endISO) total -= 0.5;
  // A single-day request flagged as a half day is 0.5, never 0.
  if (startISO === endISO && (halfDayStart || halfDayEnd)) total = 0.5;

  return Math.max(0, total);
}

/** Days this employee is expected at work across a range. */
export function countExpectedDays(
  startISO: string,
  endISO: string,
  workWeek: WorkWeek = 5,
): number {
  const context = workingDayContext();
  return eachDay(startISO, endISO).filter((d) => isWorkingDay(d, workWeek, context)).length;
}

export { fromISO };
