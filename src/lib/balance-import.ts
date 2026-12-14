import { audit, db } from "./db";
import { addMonths, endOfMonth } from "./date-utils";
import { annualDaysOf, ceilingFor, leaveTypes, workWeekOf } from "./leave";
import { accrualFrom } from "./settings";
import type { LeaveType } from "./types";

/**
 * Loading the leave balances every employee already holds on the day the
 * system goes live.
 *
 * A fresh install starts everybody at zero and accrues from the month it was
 * installed. That is right for a new hire and wrong for everybody else: a
 * person with fifteen years' service would open the app on the first morning
 * and see no leave at all. Their real balance cannot be worked out from a
 * start date, because it depends on leave already taken, so it has to be
 * brought across from whatever HR kept before.
 *
 * These land in the ledger as OPENING entries, which `balancesFor` already
 * understands and which the monthly accrual will never touch — it refuses to
 * credit any month before the accrual floor precisely so that history is
 * never counted twice.
 *
 * Parsing, checking and applying are separate steps, as in `staff-import`, so
 * the whole file can be shown before a single row is written. Getting this
 * wrong is expensive: everybody knows their own leave balance, and being told
 * the wrong one on day one is how a new system loses the staff's trust.
 */

/** A column named `<code>_days` carries that leave type's opening balance. */
export function columnFor(type: LeaveType): string {
  return `${type.code.toLowerCase()}_days`;
}

export type RowAction = "LOAD" | "SKIP";

export interface BalanceRow {
  line: number;
  employeeNumber: string;
  /** Name from the database, not the file — the file's copy is only a comfort. */
  name: string;
  userId: number | null;
  action: RowAction;
  reason: string;
  /** One entry per leave type with a figure given, blanks omitted. */
  entries: { type: LeaveType; days: number; overCap: number | null }[];
}

export interface BalancePreview {
  /** Problems with the file as a whole; none of it is written while any stand. */
  fileErrors: string[];
  /** The as-at date every entry will be dated. */
  asAt: string;
  rows: BalanceRow[];
  loads: number;
  skipped: number;
  /** Figures above the leave type's ceiling, which need a human decision. */
  overCap: { employeeNumber: string; name: string; type: string; days: number; cap: number }[];
  /** Totals per leave type, as a sense-check against HR's own report. */
  totals: { type: string; people: number; days: number }[];
}

/**
 * The day an opening balance belongs on: the last day before accrual starts.
 *
 * Derived from the accrual floor rather than asked for, because the two have
 * to agree. If accrual begins in September, the balance brought forward is the
 * one as at 31 August; a date inside an accrued month would be counted twice,
 * and a date earlier than that would silently lose the months between.
 */
export function defaultAsAt(): string | null {
  const floor = accrualFrom();
  if (!floor) return null;
  return endOfMonth(addMonths(`${floor}-01`, -1));
}

function parseDays(raw: string): { days: number } | { error: string } {
  const text = raw.trim().replace(/\s+/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return { error: `"${raw.trim()}" is not a number of days` };
  }
  const days = Number(text);
  if (!Number.isFinite(days)) return { error: `"${raw.trim()}" is not a number of days` };
  // Half days are real; anything finer is a rounding artefact from a
  // spreadsheet and would make every balance display badly for ever.
  if (Math.round(days * 2) !== days * 2) {
    return { error: `${days} is not a whole or half day` };
  }
  return { days };
}

export function previewBalances(
  rows: Record<string, string>[],
  options: { asAt?: string; replace?: boolean } = {},
): BalancePreview {
  const fileErrors: string[] = [];
  const types = leaveTypes();
  const asAt = options.asAt ?? defaultAsAt() ?? "";

  if (!asAt) {
    fileErrors.push(
      "No as-at date. Either pass --as-at=YYYY-MM-DD or set the accrual start under Settings first, " +
        "so the opening balance and the first accrued month cannot overlap.",
    );
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(asAt)) {
    fileErrors.push(`As-at date "${asAt}" is not a date of the form YYYY-MM-DD.`);
  } else {
    const floor = accrualFrom();
    // An opening balance dated inside a month the accrual will credit would be
    // counted twice — once brought forward, once accrued.
    if (floor && asAt >= `${floor}-01`) {
      fileErrors.push(
        `As-at date ${asAt} is not before the accrual start of ${floor}. ` +
          `Opening balances must stop where accrual begins, or the months in between are counted twice. ` +
          `Expected ${defaultAsAt()}.`,
      );
    }
  }

  if (rows.length === 0) fileErrors.push("The file has no data rows.");

  // Which leave types the file actually carries a column for.
  const present = types.filter((t) => rows.some((r) => columnFor(t) in r));
  if (rows.length > 0 && present.length === 0) {
    fileErrors.push(
      `No balance columns found. Expected at least one of: ${types
        .filter((t) => t.entitlement_days_5day > 0 || t.entitlement_days_6day > 0)
        .map(columnFor)
        .join(", ")}.`,
    );
  }
  if (rows.length > 0 && !("employee_number" in rows[0])) {
    fileErrors.push("No employee_number column, so rows cannot be matched to people.");
  }

  const conn = db();
  const findUser = conn.prepare(
    `SELECT id, first_name, last_name, start_date, status FROM users WHERE employee_number = ?`,
  );
  const existingOpening = conn.prepare(
    `SELECT COUNT(*) AS n FROM leave_ledger
     WHERE user_id = ? AND leave_type_id = ? AND entry_type = 'OPENING'`,
  );

  const seen = new Set<string>();
  const out: BalanceRow[] = [];
  const overCap: BalancePreview["overCap"] = [];

  rows.forEach((raw, i) => {
    const line = i + 2; // +1 for the header, +1 because people count from one
    const employeeNumber = (raw.employee_number ?? "").trim();
    const row: BalanceRow = {
      line, employeeNumber, name: "", userId: null, action: "SKIP", reason: "", entries: [],
    };

    if (!employeeNumber) {
      row.reason = "no employee number";
      out.push(row);
      return;
    }
    if (seen.has(employeeNumber)) {
      row.reason = "employee number appears more than once in this file";
      out.push(row);
      return;
    }
    seen.add(employeeNumber);

    const user = findUser.get(employeeNumber) as
      | { id: number; first_name: string; last_name: string; start_date: string; status: string }
      | undefined;

    if (!user) {
      row.reason = "no such employee number — import the roster first";
      out.push(row);
      return;
    }

    row.userId = user.id;
    row.name = `${user.first_name} ${user.last_name}`.trim();

    // Somebody who had not started yet cannot have brought a balance with them.
    if (asAt && user.start_date && user.start_date > asAt) {
      row.reason = `started ${user.start_date}, after the as-at date — nothing to bring forward`;
      out.push(row);
      return;
    }

    const week = workWeekOf(user.id);
    // Their own agreed annual figure, so somebody on better terms is not
    // refused for exceeding a ceiling set for the standard entitlement.
    const personalAnnual = annualDaysOf(user.id);
    const rowErrors: string[] = [];

    for (const type of present) {
      const cell = (raw[columnFor(type)] ?? "").trim();
      // Blank means "not supplied" and writes nothing. An explicit 0 means
      // "confirmed nil", which is worth recording: it is what makes a second
      // run able to tell a loaded zero from a balance nobody has sent yet.
      if (cell === "") continue;

      const parsed = parseDays(cell);
      if ("error" in parsed) {
        rowErrors.push(`${columnFor(type)}: ${parsed.error}`);
        continue;
      }

      const already = (existingOpening.get(user.id, type.id) as { n: number }).n > 0;
      if (already && !options.replace) {
        rowErrors.push(`${type.name} already has an opening balance — use --replace to overwrite`);
        continue;
      }

      const cap = ceilingFor(type, week, personalAnnual);
      const over = cap > 0 && parsed.days > cap ? cap : null;
      if (over !== null) {
        overCap.push({
          employeeNumber, name: row.name, type: type.name, days: parsed.days, cap,
        });
      }
      row.entries.push({ type, days: parsed.days, overCap: over });
    }

    if (rowErrors.length > 0) {
      row.reason = rowErrors.join("; ");
    } else if (row.entries.length === 0) {
      row.reason = "no figures given";
    } else {
      row.action = "LOAD";
    }
    out.push(row);
  });

  const loads = out.filter((r) => r.action === "LOAD").length;

  const totals = present
    .map((t) => {
      const rowsFor = out.filter((r) => r.action === "LOAD" && r.entries.some((e) => e.type.id === t.id));
      return {
        type: t.name,
        people: rowsFor.length,
        days: Math.round(
          rowsFor.reduce((sum, r) => sum + (r.entries.find((e) => e.type.id === t.id)?.days ?? 0), 0) * 2,
        ) / 2,
      };
    })
    .filter((t) => t.people > 0);

  return { fileErrors, asAt, rows: out, loads, skipped: out.length - loads, overCap, totals };
}

export interface BalanceResult {
  loaded: number;
  entries: number;
  replaced: number;
}

/**
 * Writes the opening balances. Everything happens in one transaction: a file
 * that fails halfway would otherwise leave some people with a balance and some
 * without, which is worse than having loaded none of it.
 */
export function applyBalances(
  rows: Record<string, string>[],
  actorId: number | null,
  options: { asAt?: string; replace?: boolean } = {},
): BalanceResult {
  const preview = previewBalances(rows, options);
  if (preview.fileErrors.length > 0) {
    throw new Error(preview.fileErrors.join("\n"));
  }

  const conn = db();
  const clear = conn.prepare(
    `DELETE FROM leave_ledger WHERE user_id = ? AND leave_type_id = ? AND entry_type = 'OPENING'`,
  );
  const hasAllocatedOpeningCredit = conn.prepare(
    `SELECT 1 FROM leave_ledger credit
     WHERE credit.user_id = ? AND credit.leave_type_id = ? AND credit.entry_type = 'OPENING'
       AND (
         EXISTS (SELECT 1 FROM leave_ledger_allocations a WHERE a.credit_ledger_id = credit.id)
         OR EXISTS (
           SELECT 1 FROM leave_ledger debit
           WHERE debit.user_id = credit.user_id AND debit.leave_type_id = credit.leave_type_id
             AND debit.days < 0
             AND NOT EXISTS (
               SELECT 1 FROM leave_ledger_allocation_batches b WHERE b.debit_ledger_id = debit.id
             )
         )
       )
     LIMIT 1`,
  );
  const insert = conn.prepare(
    `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, period, description, created_by)
     VALUES (?, ?, 'OPENING', ?, ?, NULL, ?, ?)`,
  );

  const result: BalanceResult = { loaded: 0, entries: 0, replaced: 0 };

  const apply = conn.transaction(() => {
    for (const row of preview.rows) {
      if (row.action !== "LOAD" || row.userId === null) continue;
      for (const entry of row.entries) {
        if (options.replace) {
          if (hasAllocatedOpeningCredit.get(row.userId, entry.type.id)) {
            throw new Error(
              `Cannot replace the opening ${entry.type.name} balance for ${row.employeeNumber}: it has already been used by leave or expiry entries. Preserve the ledger history and reconcile the new figure as an adjustment.`,
            );
          }
          result.replaced += clear.run(row.userId, entry.type.id).changes;
        }
        insert.run(
          row.userId,
          entry.type.id,
          entry.days,
          preview.asAt,
          `Opening balance as at ${preview.asAt}, brought forward from HR records`,
          actorId,
        );
        result.entries++;
      }
      result.loaded++;
    }
    audit(
      actorId,
      "leave.opening_balances_loaded",
      "leave_ledger",
      "",
      `${result.entries} entries for ${result.loaded} employees as at ${preview.asAt}`,
    );
  });
  apply.immediate();

  return result;
}
