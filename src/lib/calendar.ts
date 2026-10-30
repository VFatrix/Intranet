import { audit, db } from "./db";
import { eachDay, fromISO, toISO } from "./dates";
import type { CalendarEntry, CompanyEvent } from "./types";

export const EVENT_COLOURS: Record<string, string> = {
  WORKING_SATURDAY: "#b45309",
  COMPANY_EVENT: "#7c3aed",
  TRAINING: "#0369a1",
  DEADLINE: "#be123c",
  SHUTDOWN: "#475569",
  OTHER: "#525252",
};

export const EVENT_LABELS: Record<string, string> = {
  WORKING_SATURDAY: "Working Saturday",
  COMPANY_EVENT: "Company event",
  TRAINING: "Training",
  DEADLINE: "Deadline",
  SHUTDOWN: "Shutdown",
  OTHER: "Other",
};

export function companyEvents(from?: string, to?: string): CompanyEvent[] {
  if (from && to) {
    return db()
      .prepare(
        `SELECT * FROM company_events
         WHERE event_date <= ? AND COALESCE(end_date, event_date) >= ?
         ORDER BY event_date, start_time`,
      )
      .all(to, from) as CompanyEvent[];
  }
  return db().prepare(`SELECT * FROM company_events ORDER BY event_date`).all() as CompanyEvent[];
}

export function createEvent(
  actorId: number,
  e: Omit<CompanyEvent, "id" | "created_by" | "created_at" | "colour"> & { colour?: string },
): number {
  const info = db()
    .prepare(
      `INSERT INTO company_events
        (title, description, event_date, end_date, start_time, end_time, event_type,
         counts_as_working_day, department, colour, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      e.title, e.description, e.event_date, e.end_date || null, e.start_time, e.end_time,
      e.event_type, e.counts_as_working_day, e.department,
      e.colour || EVENT_COLOURS[e.event_type] || "#7c3aed", actorId,
    );
  audit(actorId, "EVENT_CREATED", "company_events", info.lastInsertRowid, e.title);
  return Number(info.lastInsertRowid);
}

export function deleteEvent(actorId: number, id: number): void {
  db().prepare(`DELETE FROM company_events WHERE id = ?`).run(id);
  audit(actorId, "EVENT_DELETED", "company_events", id);
}

/**
 * Everything happening between two dates, from every source, in one list:
 * approved leave, public holidays, company events, birthdays and work
 * anniversaries. Birthdays and anniversaries are projected onto the requested
 * years rather than stored, so they never need maintaining.
 */
export function calendarEntries(
  from: string,
  to: string,
  opts: { includeLeave?: boolean; includeBirthdays?: boolean; userId?: number } = {},
): CalendarEntry[] {
  const { includeLeave = true, includeBirthdays = true } = opts;
  const out: CalendarEntry[] = [];

  for (const h of db()
    .prepare(`SELECT date, name FROM public_holidays WHERE date BETWEEN ? AND ?`)
    .all(from, to) as { date: string; name: string }[]) {
    out.push({ date: h.date, kind: "HOLIDAY", title: h.name, detail: "Public holiday", colour: "#dc2626" });
  }

  for (const e of companyEvents(from, to)) {
    const span = eachDay(e.event_date, e.end_date || e.event_date);
    for (const day of span) {
      if (day < from || day > to) continue;
      out.push({
        date: day,
        kind: "EVENT",
        title: e.title,
        detail: [EVENT_LABELS[e.event_type], e.start_time && `from ${e.start_time}`, e.department]
          .filter(Boolean)
          .join(" · "),
        colour: e.colour,
      });
    }
  }

  if (includeLeave) {
    const params: unknown[] = [to, from];
    let sql = `SELECT r.id, r.start_date, r.end_date, r.status, r.working_days, u.id AS user_id,
                      u.first_name, u.last_name, u.department, t.name AS type_name, t.colour
               FROM leave_requests r
               JOIN users u ON u.id = r.user_id
               JOIN leave_types t ON t.id = r.leave_type_id
               WHERE r.status IN ('APPROVED', 'PENDING')
                 AND r.start_date <= ? AND r.end_date >= ?`;
    if (opts.userId) {
      sql += ` AND r.user_id = ?`;
      params.push(opts.userId);
    }

    for (const l of db().prepare(sql).all(...params) as {
      id: number; start_date: string; end_date: string; status: string; user_id: number;
      first_name: string; last_name: string; department: string; type_name: string; colour: string;
    }[]) {
      for (const day of eachDay(l.start_date, l.end_date)) {
        if (day < from || day > to) continue;
        out.push({
          date: day,
          kind: "LEAVE",
          title: `${l.first_name} ${l.last_name}`,
          detail: `${l.type_name}${l.status === "PENDING" ? " (awaiting approval)" : ""}`,
          colour: l.status === "PENDING" ? "#94a3b8" : l.colour,
          userId: l.user_id,
          href: `/admin/leave/${l.id}`,
        });
      }
    }
  }

  if (includeBirthdays) {
    const staff = db()
      .prepare(
        `SELECT id, first_name, last_name, date_of_birth, start_date, department
         FROM users WHERE status != 'TERMINATED'`,
      )
      .all() as {
      id: number; first_name: string; last_name: string;
      date_of_birth: string | null; start_date: string; department: string;
    }[];

    const years = yearsBetween(from, to);

    for (const p of staff) {
      if (p.date_of_birth) {
        for (const y of years) {
          const d = projectToYear(p.date_of_birth, y);
          if (d && d >= from && d <= to) {
            out.push({
              date: d,
              kind: "BIRTHDAY",
              title: `${p.first_name} ${p.last_name}`,
              detail: "Birthday",
              colour: "#db2777",
              userId: p.id,
            });
          }
        }
      }
      for (const y of years) {
        const d = projectToYear(p.start_date, y);
        const years_of_service = y - Number(p.start_date.slice(0, 4));
        if (d && d >= from && d <= to && years_of_service >= 1) {
          out.push({
            date: d,
            kind: "ANNIVERSARY",
            title: `${p.first_name} ${p.last_name}`,
            detail: `${years_of_service} year${years_of_service === 1 ? "" : "s"} with Avemel`,
            colour: "#0d9488",
            userId: p.id,
          });
        }
      }
    }
  }

  return out.sort((a, b) => (a.date === b.date ? a.kind.localeCompare(b.kind) : a.date.localeCompare(b.date)));
}

function yearsBetween(from: string, to: string): number[] {
  const start = Number(from.slice(0, 4));
  const end = Number(to.slice(0, 4));
  const out: number[] = [];
  for (let y = start; y <= end; y++) out.push(y);
  return out;
}

/** Move a historic date onto the given year, handling 29 February. */
function projectToYear(iso: string, year: number): string | null {
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!m || !d) return null;
  const candidate = new Date(year, m - 1, d);
  // 29 Feb in a non-leap year rolls into March; pull it back to the 28th.
  if (candidate.getMonth() !== m - 1) return toISO(new Date(year, m - 1, 0));
  return toISO(candidate);
}

export function groupByDate(entries: CalendarEntry[]): Map<string, CalendarEntry[]> {
  const map = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    const list = map.get(e.date);
    if (list) list.push(e);
    else map.set(e.date, [e]);
  }
  return map;
}

/** Birthdays and anniversaries in the next `days` days, for the dashboards. */
export function upcomingCelebrations(days = 30): CalendarEntry[] {
  const start = new Date();
  const end = new Date();
  end.setDate(end.getDate() + days);
  return calendarEntries(toISO(start), toISO(end), { includeLeave: false }).filter(
    (e) => e.kind === "BIRTHDAY" || e.kind === "ANNIVERSARY",
  );
}

/** Grid of weeks for rendering a month, padded to whole weeks (Mon start). */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const lead = (first.getDay() + 6) % 7; // Monday = 0

  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= last.getDate(); d++) cells.push(toISO(new Date(year, month - 1, d)));
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function monthBounds(year: number, month: number): { from: string; to: string } {
  return {
    from: toISO(new Date(year, month - 1, 1)),
    to: toISO(new Date(year, month, 0)),
  };
}

export { fromISO };
