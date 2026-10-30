import { audit, db } from "./db";
import { addDays, countExpectedDays, isWorkingDay, today, toISO, toWorkWeek, workingDayContext } from "./dates";
import { checkFence, type Fix } from "./geo";
import { locationTrackingEnabled } from "./settings";
import type { AttendanceRow, AttendanceStatus } from "./types";

export interface AttendanceView extends AttendanceRow {
  first_name: string;
  last_name: string;
  work_days_per_week: number;
  ordinary_hours_per_day: number;
  employee_number: string;
  department: string;
  job_title: string;
  clock_in_distance: number | null;
  clock_in_in_fence: number | null;
  clock_out_distance: number | null;
  clock_out_in_fence: number | null;
  location_flag_note: string;
  source: string;
  location_name: string | null;
}

const VIEW_SQL = `
  SELECT a.*, u.first_name, u.last_name, u.employee_number, u.department, u.job_title,
         o.name AS location_name
  FROM attendance a
  JOIN users u ON u.id = a.user_id
  LEFT JOIN office_locations o ON o.id = a.clock_in_location_id
`;

export function attendanceForDate(workDate: string): AttendanceView[] {
  return db()
    .prepare(`${VIEW_SQL} WHERE a.work_date = ? ORDER BY u.first_name, u.last_name`)
    .all(workDate) as AttendanceView[];
}

export function attendanceForUser(userId: number, from: string, to: string): AttendanceView[] {
  return db()
    .prepare(`${VIEW_SQL} WHERE a.user_id = ? AND a.work_date BETWEEN ? AND ? ORDER BY a.work_date DESC`)
    .all(userId, from, to) as AttendanceView[];
}

export function todayFor(userId: number): AttendanceView | undefined {
  return db().prepare(`${VIEW_SQL} WHERE a.user_id = ? AND a.work_date = ?`).get(userId, today()) as
    | AttendanceView
    | undefined;
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function hoursBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const mins = eh * 60 + em - (sh * 60 + sm);
  return Math.round((mins / 60) * 100) / 100;
}

export interface ClockResult {
  ok: boolean;
  message: string;
  offSite?: boolean;
  distance?: number | null;
  locationName?: string | null;
}

/**
 * Employee marks themselves present for today, with the position their device
 * reported. Off-site clock-ins are accepted and flagged rather than refused —
 * blocking them outright strands anyone on legitimate field work.
 */
export function clockIn(
  userId: number,
  status: Extract<AttendanceStatus, "PRESENT" | "REMOTE" | "ABSENT" | "SICK">,
  fix: Fix | null,
  notes: string,
): ClockResult {
  const date = today();
  const existing = db()
    .prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
    .get(userId, date) as AttendanceRow | undefined;

  if (existing && existing.clock_in) {
    return { ok: false, message: `You already clocked in today at ${existing.clock_in}.` };
  }
  if (existing && (existing.status === "LEAVE" || existing.status === "SICK") && existing.marked_by) {
    return { ok: false, message: "You are booked on approved leave today, so there is nothing to mark." };
  }

  // With location tracking off, nothing is captured and nothing is flagged —
  // the register is simply who marked themselves present.
  const trackLocation = locationTrackingEnabled();
  const position = trackLocation ? fix : null;
  const fence = trackLocation ? checkFence(fix) : { location: null, distance: null, inFence: null };

  // Only on-premises presence is geofenced; remote and absent are location-agnostic.
  const geoRelevant = trackLocation && status === "PRESENT";
  const flag =
    geoRelevant && fence.inFence === false
      ? `Clocked in ${fence.distance} m from ${fence.location?.name ?? "the nearest site"}`
      : geoRelevant && fence.inFence === null && fix === null
        ? "No location supplied by the device"
        : "";

  const time = status === "ABSENT" ? null : nowTime();

  db()
    .prepare(
      `INSERT INTO attendance
         (user_id, work_date, status, clock_in, notes, source,
          clock_in_lat, clock_in_lng, clock_in_accuracy, clock_in_location_id,
          clock_in_distance, clock_in_in_fence, location_flag_note, marked_by)
       VALUES (?, ?, ?, ?, ?, 'SELF', ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, work_date) DO UPDATE SET
         status = excluded.status,
         clock_in = excluded.clock_in,
         notes = excluded.notes,
         source = 'SELF',
         clock_in_lat = excluded.clock_in_lat,
         clock_in_lng = excluded.clock_in_lng,
         clock_in_accuracy = excluded.clock_in_accuracy,
         clock_in_location_id = excluded.clock_in_location_id,
         clock_in_distance = excluded.clock_in_distance,
         clock_in_in_fence = excluded.clock_in_in_fence,
         location_flag_note = excluded.location_flag_note,
         updated_at = datetime('now')`,
    )
    .run(
      userId, date, status, time, notes.trim(),
      position?.latitude ?? null, position?.longitude ?? null, position?.accuracy ?? null,
      geoRelevant ? (fence.location?.id ?? null) : null,
      geoRelevant ? fence.distance : null,
      geoRelevant && fence.inFence !== null ? (fence.inFence ? 1 : 0) : null,
      flag, userId,
    );

  audit(userId, "ATTENDANCE_MARKED", "attendance", date, `${status}${flag ? ` — ${flag}` : ""}`);

  if (status === "ABSENT") return { ok: true, message: "Recorded as absent for today." };

  return {
    ok: true,
    message: flag
      ? `Clocked in at ${time}. ${flag} — this has been flagged for HR.`
      : `Clocked in at ${time}${fence.location ? ` at ${fence.location.name}` : ""}.`,
    offSite: fence.inFence === false,
    distance: fence.distance,
    locationName: fence.location?.name ?? null,
  };
}

export function clockOut(userId: number, fix: Fix | null): ClockResult {
  const date = today();
  const row = db()
    .prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
    .get(userId, date) as AttendanceRow | undefined;

  if (!row || !row.clock_in) return { ok: false, message: "Clock in first." };
  if (row.clock_out) return { ok: false, message: `You already clocked out at ${row.clock_out}.` };

  const time = nowTime();
  const trackLocation = locationTrackingEnabled();
  const position = trackLocation ? fix : null;
  const fence = trackLocation ? checkFence(fix) : { location: null, distance: null, inFence: null };

  db()
    .prepare(
      `UPDATE attendance
       SET clock_out = ?, hours_worked = ?, clock_out_lat = ?, clock_out_lng = ?,
           clock_out_accuracy = ?, clock_out_distance = ?, clock_out_in_fence = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(
      time, Math.max(0, hoursBetween(row.clock_in, time)),
      position?.latitude ?? null, position?.longitude ?? null, position?.accuracy ?? null,
      fence.distance, fence.inFence === null ? null : fence.inFence ? 1 : 0,
      row.id,
    );

  audit(userId, "ATTENDANCE_CLOCK_OUT", "attendance", date, time);
  return { ok: true, message: `Clocked out at ${time}.` };
}

/** Admin override — corrects the register and keeps who changed it. */
export function setAttendance(
  adminId: number,
  userId: number,
  workDate: string,
  status: AttendanceStatus,
  clockInTime: string | null,
  clockOutTime: string | null,
  notes: string,
): void {
  const hours = clockInTime && clockOutTime ? Math.max(0, hoursBetween(clockInTime, clockOutTime)) : 0;

  db()
    .prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, clock_out, hours_worked, notes, source, marked_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ADMIN', ?)
       ON CONFLICT (user_id, work_date) DO UPDATE SET
         status = excluded.status, clock_in = excluded.clock_in, clock_out = excluded.clock_out,
         hours_worked = excluded.hours_worked, notes = excluded.notes,
         source = 'ADMIN', marked_by = excluded.marked_by, updated_at = datetime('now')`,
    )
    .run(userId, workDate, status, clockInTime, clockOutTime, hours, notes, adminId);

  audit(adminId, "ATTENDANCE_OVERRIDE", "attendance", `${userId}:${workDate}`, status);
}

export interface DailySummary {
  date: string;
  headcount: number;
  present: number;
  remote: number;
  onLeave: number;
  sick: number;
  absent: number;
  unmarked: number;
  offSiteFlags: number;
}

export function dailySummary(workDate: string): DailySummary {
  const conn = db();
  const headcount = (conn.prepare(`SELECT COUNT(*) AS n FROM users WHERE status != 'TERMINATED'`).get() as { n: number }).n;
  const rows = attendanceForDate(workDate);
  const count = (s: AttendanceStatus) => rows.filter((r) => r.status === s).length;

  return {
    date: workDate,
    headcount,
    present: count("PRESENT"),
    remote: count("REMOTE"),
    onLeave: count("LEAVE"),
    sick: count("SICK"),
    absent: count("ABSENT"),
    unmarked: Math.max(0, headcount - rows.length),
    offSiteFlags: rows.filter((r) => r.clock_in_in_fence === 0).length,
  };
}

/** Staff who have not marked themselves on a working day — the chase list. */
export function unmarkedStaff(workDate: string) {
  const context = workingDayContext();

  // Nobody is expected on a Sunday or a public holiday.
  if (!isWorkingDay(workDate, 6, context)) return [];

  const rows = db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.employee_number, u.department, u.job_title,
              u.work_days_per_week
       FROM users u
       WHERE u.status != 'TERMINATED' AND u.start_date <= ?
         AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.user_id = u.id AND a.work_date = ?)
       ORDER BY u.first_name`,
    )
    .all(workDate, workDate) as {
    id: number;
    first_name: string;
    last_name: string;
    employee_number: string;
    department: string;
    job_title: string;
    work_days_per_week: number;
  }[];

  // On a Saturday this leaves only six-day staff, unless the company has
  // scheduled that Saturday as a working day for everyone.
  return rows.filter((r) => isWorkingDay(workDate, toWorkWeek(r.work_days_per_week), context));
}

/** Rolling attendance stats for one employee, used on their profile. */
export function attendanceStats(userId: number, days = 30) {
  const to = today();
  const from = addDays(to, -days);
  const rows = attendanceForUser(userId, from, to);

  const person = db()
    .prepare(`SELECT work_days_per_week, ordinary_hours_per_day FROM users WHERE id = ?`)
    .get(userId) as { work_days_per_week: number; ordinary_hours_per_day: number } | undefined;

  const workWeek = toWorkWeek(person?.work_days_per_week);
  const ordinaryPerDay = person?.ordinary_hours_per_day ?? 9;
  const workingDays = countExpectedDays(from, to, workWeek);

  const by = (s: AttendanceStatus) => rows.filter((r) => r.status === s).length;
  const hours = rows.reduce((sum, r) => sum + (r.hours_worked ?? 0), 0);

  // Hours beyond the ordinary day, summed only over days that ran long.
  const overtime = rows.reduce(
    (sum, r) => sum + Math.max(0, (r.hours_worked ?? 0) - ordinaryPerDay),
    0,
  );

  return {
    from,
    to,
    workingDays,
    present: by("PRESENT"),
    remote: by("REMOTE"),
    onLeave: by("LEAVE"),
    sick: by("SICK"),
    absent: by("ABSENT"),
    offSite: rows.filter((r) => r.clock_in_in_fence === 0).length,
    hoursWorked: Math.round(hours * 10) / 10,
    ordinaryHoursPerDay: ordinaryPerDay,
    ordinaryHoursExpected: Math.round(workingDays * ordinaryPerDay * 10) / 10,
    overtimeHours: Math.round(overtime * 10) / 10,
    attendanceRate: workingDays === 0 ? 0 : Math.round(((by("PRESENT") + by("REMOTE")) / workingDays) * 100),
  };
}

export function currentMonthRange(): { from: string; to: string } {
  const d = new Date();
  return { from: toISO(new Date(d.getFullYear(), d.getMonth(), 1)), to: today() };
}
