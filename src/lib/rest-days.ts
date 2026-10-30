/**
 * The days of the week an employee is normally off.
 *
 * Avemel works seven days. "A five-day week" means five of the seven, not
 * Monday to Friday — one employee is off every Saturday and works every
 * Sunday, and two rotate. So which days somebody is off is a property of that
 * person, not of the calendar, and the leave engine cannot infer it from a
 * count alone.
 *
 * Stored per employee as a comma-separated list of three-letter codes, e.g.
 * "SUN" or "SAT,SUN". Empty means nobody has said yet, and the old assumption
 * stands in — see `restDaysOrDefault` — so adding this column changes no
 * balance until somebody fills it in.
 *
 * Pure and dependency-free: the engine, the importer and the back office all
 * share it.
 */

/** Monday is 0, to match `Date.prototype.getDay()` shifted to a Monday week. */
export const WEEKDAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export const WEEKDAY_NAMES: Record<WeekdayCode, string> = {
  MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday",
  FRI: "Friday", SAT: "Saturday", SUN: "Sunday",
};

/** Indexes 0–6 with Monday first, the same basis as `Date#getDay()-1`. */
export type RestDays = ReadonlySet<number>;

/**
 * Reads the stored value. Anything unrecognised is dropped rather than
 * throwing: a typo in one imported cell must not stop a leave request being
 * costed, and `validateRestDays` is where a person is told about it.
 */
export function parseRestDays(value: string | null | undefined): RestDays {
  const out = new Set<number>();
  for (const part of String(value ?? "").split(/[,;\s]+/)) {
    const i = WEEKDAY_CODES.indexOf(part.trim().toUpperCase().slice(0, 3) as WeekdayCode);
    if (i >= 0) out.add(i);
  }
  return out;
}

export function formatRestDays(days: RestDays): string {
  return WEEKDAY_CODES.filter((_, i) => days.has(i)).join(",");
}

/** For a screen: "Saturday and Sunday", or "not set". */
export function describeRestDays(days: RestDays): string {
  const names = WEEKDAY_CODES.filter((_, i) => days.has(i)).map((c) => WEEKDAY_NAMES[c]);
  if (names.length === 0) return "not set";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * What the app assumed before rest days existed: a five-day week is off at the
 * weekend, a six-day week is off on Sunday.
 *
 * Kept as the fallback so an employee whose rest days nobody has recorded
 * behaves exactly as they did before, rather than silently becoming a
 * seven-day worker — which would quietly inflate every leave request.
 */
export function defaultRestDays(workDaysPerWeek: number): RestDays {
  return workDaysPerWeek === 6 ? new Set([6]) : new Set([5, 6]);
}

export function restDaysOrDefault(
  stored: string | null | undefined,
  workDaysPerWeek: number,
): RestDays {
  const parsed = parseRestDays(stored);
  return parsed.size > 0 ? parsed : defaultRestDays(workDaysPerWeek);
}

/**
 * Checked against the working week, because the two have to agree: somebody on
 * a five-day week is off two days, and being told so at the point of entry is
 * cheaper than finding every one of their leave requests mis-costed later.
 */
export function validateRestDays(value: string | null | undefined, workDaysPerWeek: number): string[] {
  const errors: string[] = [];
  const raw = String(value ?? "").trim();
  if (!raw) return errors;

  const seen = new Set<string>();
  for (const part of raw.split(/[,;\s]+/).filter(Boolean)) {
    const code = part.trim().toUpperCase().slice(0, 3);
    if (!WEEKDAY_CODES.includes(code as WeekdayCode)) {
      errors.push(`"${part}" is not a day of the week. Use ${WEEKDAY_CODES.join(", ")}.`);
    } else if (seen.has(code)) {
      errors.push(`${WEEKDAY_NAMES[code as WeekdayCode]} is listed twice.`);
    } else seen.add(code);
  }
  if (errors.length > 0) return errors;

  const expected = 7 - workDaysPerWeek;
  if (seen.size !== expected) {
    errors.push(
      `A ${workDaysPerWeek}-day week means ${expected} day${expected === 1 ? "" : "s"} off, ` +
        `but ${seen.size} ${seen.size === 1 ? "is" : "are"} listed.`,
    );
  }
  return errors;
}

/** True when this weekday (Monday 0 … Sunday 6) is one of their days off. */
export function isRestDay(days: RestDays, mondayIndex: number): boolean {
  return days.has(mondayIndex);
}

/**
 * Leave for somebody on a rotating roster.
 *
 * Staff on hours and shifts have no set days: the day off moves with the
 * roster, so there is no weekday rule that can cost their leave. What is known
 * is the proportion — a six-day week is six days of every seven, whichever
 * seven — so a stretch of leave costs that share of the calendar days it
 * covers. Over any period it comes to the same as charging their actual days
 * off, without pretending to know which day that was.
 *
 * Rounded to the nearest half day, because that is the smallest unit the rest
 * of the app records and displays.
 */
export function proRataWorkingDays(calendarDays: number, workDaysPerWeek: number): number {
  if (calendarDays <= 0) return 0;
  const share = Math.min(7, Math.max(1, workDaysPerWeek)) / 7;
  return Math.round(calendarDays * share * 2) / 2;
}
