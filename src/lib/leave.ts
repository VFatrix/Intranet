import { audit, db } from "./db";
import { businessToday } from "./date-utils";
import { accrualFrom } from "./settings";
import { describeRestDays, restDaysOrDefault, type RestDays } from "./rest-days";
import {
  addMonths, countWorkingDays, daysInMonth, eachDay, endOfMonth, fromISO, isWorkingDay,
  periodKey, toISO, toWorkWeek, today, workingDayContext, type WorkWeek,
} from "./dates";
import type { LeaveBalance, LeaveRequest, LeaveType } from "./types";

export function leaveTypes(includeInactive = false): LeaveType[] {
  return db()
    .prepare(
      `SELECT * FROM leave_types ${includeInactive ? "" : "WHERE active = 1"}
       ORDER BY sort_order, name`,
    )
    .all() as LeaveType[];
}

export function leaveType(id: number): LeaveType | undefined {
  return db().prepare(`SELECT * FROM leave_types WHERE id = ?`).get(id) as LeaveType | undefined;
}

/** The employee's working week, defaulting to five days. */
export function workWeekOf(userId: number): WorkWeek {
  const row = db().prepare(`SELECT work_days_per_week FROM users WHERE id = ?`).get(userId) as
    | { work_days_per_week: number }
    | undefined;
  return toWorkWeek(row?.work_days_per_week);
}

/**
 * The days of the week this employee is off.
 *
 * Read alongside the working week rather than derived from it: Avemel works
 * seven days, so a five-day week says how many days somebody works, not which.
 * Falls back to the old weekend assumption when nobody has recorded theirs.
 */
export function restDaysOf(userId: number): RestDays {
  const row = db().prepare(`SELECT rest_days, work_days_per_week FROM users WHERE id = ?`).get(userId) as
    | { rest_days: string | null; work_days_per_week: number }
    | undefined;
  return restDaysOrDefault(row?.rest_days, row?.work_days_per_week ?? 5);
}

/**his employee works a rotating roster rather than set days.
 *
 * Whether t
 * Only staff on hours and shifts do. Everybody else has fixed days, so for
 * them the rest days above are the answer and this is false.
 */
export function worksRosterOf(userId: number): boolean {
  const row = db().prepare(`SELECT works_roster FROM users WHERE id = ?`).get(userId) as
    | { works_roster: number }
    | undefined;
  return (row?.works_roster ?? 0) === 1;
}

/**
 * Annual leave days a year agreed with this employee personally, or 0 when
 * they are on the standard figure for their working week.
 *
 * The BCEA sets a floor, not a ceiling, so a contract can be better than the
 * statute — a promotion, a negotiated package — and one employee's terms must
 * not be expressed by changing the leave type for everybody on the same
 * working week.
 *
 * Annual leave only. Sick leave is a statutory cycle that in practice is not
 * enhanced; if it ever is, this belongs in a table keyed by leave type rather
 * than a column here.
 */
export function annualDaysOf(userId: number): number {
  const row = db().prepare(`SELECT annual_leave_days FROM users WHERE id = ?`).get(userId) as
    | { annual_leave_days: number }
    | undefined;
  return row?.annual_leave_days ?? 0;
}

/**
 * Days a year this leave type grants somebody on the given working week.
 *
 * `personalAnnualDays` is that employee's own agreed annual figure, and
 * applies to annual leave alone.
 */
export function entitlementFor(type: LeaveType, workWeek: WorkWeek, personalAnnualDays = 0): number {
  if (type.code === "ANNUAL" && personalAnnualDays > 0) return personalAnnualDays;
  return workWeek === 6 ? type.entitlement_days_6day : type.entitlement_days_5day;
}

/**
 * The most somebody may hold of this leave type.
 *
 * The leave types' own ceilings are two years' entitlement — 30 against 15 a
 * year, 36 against 18 — so a personal entitlement carries the same two years
 * rather than being held down by a cap set for the standard figure.
 */
export function ceilingFor(type: LeaveType, workWeek: WorkWeek, personalAnnualDays = 0): number {
  if (type.code === "ANNUAL" && personalAnnualDays > 0) return personalAnnualDays * 2;
  return workWeek === 6 ? type.max_balance_6day : type.max_balance_5day;
}

// ---------------------------------------------------------------------------
// Entitlement cycles
// ---------------------------------------------------------------------------

export interface EntitlementCycle {
  /** First day of the cycle the employee is currently in. */
  start: string;
  /** Last day of it. */
  end: string;
  /** 0 for the first cycle of employment, 1 for the next, and so on. */
  index: number;
  months: number;
}

/**
 * Which cycle an employee is in on a given date.
 *
 * Sick leave runs on a rolling 36-month cycle measured from the employee's own
 * start date, not the calendar — so somebody who joined in March is on a
 * March-to-March cycle. At the end of one, whatever is unused is forfeited and
 * a fresh entitlement begins.
 */
export function cycleFor(startDate: string, onDate: string, cycleMonths: number): EntitlementCycle | null {
  if (cycleMonths <= 0) return null;

  const start = fromISO(startDate);
  const on = fromISO(onDate);
  if (on < start) return null;

  const monthsElapsed =
    (on.getFullYear() - start.getFullYear()) * 12 +
    (on.getMonth() - start.getMonth()) -
    (on.getDate() < start.getDate() ? 1 : 0);

  const index = Math.floor(monthsElapsed / cycleMonths);

  const cycleStart = new Date(start);
  cycleStart.setMonth(cycleStart.getMonth() + index * cycleMonths);

  const cycleEnd = new Date(cycleStart);
  cycleEnd.setMonth(cycleEnd.getMonth() + cycleMonths);
  cycleEnd.setDate(cycleEnd.getDate() - 1);

  return { start: toISO(cycleStart), end: toISO(cycleEnd), index, months: cycleMonths };
}

/**
 * How long this leave type's cycle runs, for showing an employee the window
 * they are in.
 *
 * Every kind of leave runs on a cycle measured from the employee's own start
 * date: twelve months for annual and family responsibility, thirty-six for
 * sick. A type that sets no cycle of its own still has an annual one — the
 * employee's leave year — so `cycle_months` of 0 means twelve here.
 */
export function cycleMonthsFor(type: LeaveType): number {
  return type.cycle_months > 0 ? type.cycle_months : 12;
}

/**
 * Whether reaching the end of the cycle wipes what is left of the balance.
 *
 * This is the reason the length above and this answer are two separate
 * questions. Sick and family responsibility leave forfeit: the new cycle starts
 * at nothing. Annual leave does not — it carries over, held down by the
 * maximum balance the leave type sets — so its cycle is a window to show, not
 * a deadline to lose days by.
 */
export function forfeitsAtCycleEnd(type: LeaveType): boolean {
  return type.cycle_months > 0;
}

// ---------------------------------------------------------------------------
// Carry-over and expiry
// ---------------------------------------------------------------------------

/**
 * How many months a day of this leave may sit unused before it falls away.
 * 0 means it is carried indefinitely.
 *
 * This is the other half of the carry-over answer. Annual leave forfeits
 * nothing when a cycle rolls over, but company policy is that it is not banked
 * for ever either: a day unused for two years expires. Leave is taken oldest
 * first, so the days that go are always the oldest ones.
 */
export function carryOverMonths(type: LeaveType): number {
  return type.carry_over_months > 0 ? type.carry_over_months : 0;
}

/**
 * The last day whose credits have gone stale by the given date.
 *
 * Expiry runs with the monthly accrual, so it lands on month ends: on
 * 30 September 2026, with a two-year window, everything credited up to
 * 30 September 2024 has had its two years.
 */
export function expiryCutoff(onISO: string, months: number): string {
  return endOfMonth(addMonths(onISO, -months));
}

/** The month end on which a day credited on this date falls away. */
export function expiresOn(creditISO: string, months: number): string {
  return endOfMonth(addMonths(creditISO, months));
}

/** One credit still standing after everything taken has been worked off it. */
interface SurvivingCredit {
  id: number;
  date: string;
  days: number;
}

interface PlannedCreditAllocation {
  creditLedgerId: number;
  days: number;
}

interface DebitAllocationPlan {
  allocations: PlannedCreditAllocation[];
  unallocatedDays: number;
}

const ATTENDANCE_FIELDS = [
  "id", "user_id", "work_date", "status", "clock_in", "clock_out", "hours_worked", "notes", "source",
  "clock_in_lat", "clock_in_lng", "clock_in_accuracy", "clock_in_location_id", "clock_in_distance",
  "clock_in_in_fence", "clock_out_lat", "clock_out_lng", "clock_out_accuracy", "clock_out_distance",
  "clock_out_in_fence", "location_flag_note", "marked_by", "created_at", "updated_at",
] as const;

type AttendanceSnapshot = Record<(typeof ATTENDANCE_FIELDS)[number], unknown>;

function attendanceSnapshot(row: Record<string, unknown>): AttendanceSnapshot {
  return Object.fromEntries(ATTENDANCE_FIELDS.map((field) => [field, row[field]])) as AttendanceSnapshot;
}

/**
 * What is left of the ledger's credits once every day taken has been charged
 * against the oldest of them first.
 *
 * Everything that adds days — the opening balance, monthly accrual, an upward
 * adjustment — is a credit with a date. Everything that removes them — leave
 * taken, a forfeit, a downward adjustment — is charged against those credits
 * oldest first. What survives is what the employee still holds, and how long
 * each of those days has been held.
 */
function survivingCredits(userId: number, leaveTypeId: number): SurvivingCredit[] {
  const conn = db();
  const rows = conn
    .prepare(
      `SELECT id, entry_type, days, effective_date FROM leave_ledger
       WHERE user_id = ? AND leave_type_id = ?
       ORDER BY effective_date, id`,
    )
    .all(userId, leaveTypeId) as {
      id: number; entry_type: string; days: number; effective_date: string;
    }[];

  const reversals = conn
    .prepare(
      `SELECT r.reversal_ledger_id, r.original_ledger_id
       FROM leave_ledger_reversals r
       JOIN leave_ledger original ON original.id = r.original_ledger_id
       WHERE original.user_id = ? AND original.leave_type_id = ?`,
    )
    .all(userId, leaveTypeId) as { reversal_ledger_id: number; original_ledger_id: number }[];
  const reversedOriginals = new Set(reversals.map((r) => r.original_ledger_id));
  const reversalRows = new Set(reversals.map((r) => r.reversal_ledger_id));

  const batches = conn
    .prepare(
      `SELECT b.debit_ledger_id, b.unallocated_days
       FROM leave_ledger_allocation_batches b
       JOIN leave_ledger debit ON debit.id = b.debit_ledger_id
       WHERE debit.user_id = ? AND debit.leave_type_id = ?`,
    )
    .all(userId, leaveTypeId) as { debit_ledger_id: number; unallocated_days: number }[];
  const batchByDebit = new Map(batches.map((b) => [b.debit_ledger_id, b.unallocated_days]));
  const allocationRows = conn
    .prepare(
      `SELECT a.debit_ledger_id, a.credit_ledger_id, a.days
       FROM leave_ledger_allocations a
       JOIN leave_ledger debit ON debit.id = a.debit_ledger_id
       WHERE debit.user_id = ? AND debit.leave_type_id = ?`,
    )
    .all(userId, leaveTypeId) as { debit_ledger_id: number; credit_ledger_id: number; days: number }[];

  const credits = rows.filter((r) => r.days > 0 && !reversalRows.has(r.id));
  const remaining = new Map(credits.map((r) => [r.id, r.days]));

  // Old ledger debits have no lot-allocation record. Retain their established
  // FIFO treatment without attempting to manufacture historical allocations.
  let legacyOwed = 0;
  for (const r of rows) {
    if (r.days < 0 && !reversedOriginals.has(r.id) && !batchByDebit.has(r.id)) {
      legacyOwed += -r.days;
    }
  }

  const consumeFIFO = (days: number) => {
    let owed = days;
    for (const credit of credits) {
      if (owed <= 0) break;
      const available = remaining.get(credit.id) ?? 0;
      const used = Math.min(available, owed);
      remaining.set(credit.id, available - used);
      owed -= used;
    }
    return owed;
  };
  consumeFIFO(legacyOwed);

  let unallocatedOwed = 0;
  for (const batch of batches) {
    if (reversedOriginals.has(batch.debit_ledger_id)) continue;
    unallocatedOwed += batch.unallocated_days;
  }
  for (const allocation of allocationRows) {
    if (reversedOriginals.has(allocation.debit_ledger_id)) continue;
    const available = remaining.get(allocation.credit_ledger_id) ?? 0;
    remaining.set(allocation.credit_ledger_id, Math.max(0, available - allocation.days));
  }
  consumeFIFO(unallocatedOwed);

  const out: SurvivingCredit[] = [];
  for (const r of rows) {
    // Reversal ledger rows restore the balance but are not new credits: the
    // original TAKEN movement is removed from the expiry calculation instead.
    if (r.days <= 0 || reversalRows.has(r.id)) continue;
    const available = remaining.get(r.id) ?? 0;
    if (available > 0) out.push({ id: r.id, date: r.effective_date, days: available });
  }
  return out;
}

function planDebitAllocation(credits: SurvivingCredit[], debitDays: number): DebitAllocationPlan {
  let unallocatedDays = debitDays;
  const allocations: PlannedCreditAllocation[] = [];
  for (const credit of credits) {
    if (unallocatedDays <= 0) break;
    const days = Math.min(credit.days, unallocatedDays);
    if (days > 0) allocations.push({ creditLedgerId: credit.id, days });
    unallocatedDays -= days;
  }
  return { allocations, unallocatedDays: Math.max(0, unallocatedDays) };
}

function planDebitFor(userId: number, leaveTypeId: number, debitDays: number): DebitAllocationPlan {
  return planDebitAllocation(survivingCredits(userId, leaveTypeId), debitDays);
}

function saveDebitAllocation(
  conn: ReturnType<typeof db>,
  debitLedgerId: number | bigint,
  plan: DebitAllocationPlan,
): void {
  conn
    .prepare(`INSERT INTO leave_ledger_allocation_batches (debit_ledger_id, unallocated_days) VALUES (?, ?)`)
    .run(debitLedgerId, plan.unallocatedDays);
  const insert = conn.prepare(
    `INSERT INTO leave_ledger_allocations (debit_ledger_id, credit_ledger_id, days) VALUES (?, ?, ?)`,
  );
  for (const allocation of plan.allocations) {
    insert.run(debitLedgerId, allocation.creditLedgerId, allocation.days);
  }
}

/** Record an admin balance adjustment and allocate deductions to dated credits. */
export function recordLeaveAdjustment(
  userId: number,
  leaveTypeId: number,
  days: number,
  reason: string,
  actorId: number,
): void {
  const conn = db();
  const adjust = conn.transaction(() => {
    const allocationPlan = days < 0 ? planDebitFor(userId, leaveTypeId, -days) : null;
    const result = conn
      .prepare(
        `INSERT INTO leave_ledger
           (user_id, leave_type_id, entry_type, days, effective_date, description, created_by)
         VALUES (?, ?, 'ADJUSTMENT', ?, date('now'), ?, ?)`,
      )
      .run(userId, leaveTypeId, days, reason, actorId);
    if (allocationPlan) saveDebitAllocation(conn, result.lastInsertRowid, allocationPlan);
    audit(actorId, "LEAVE_BALANCE_ADJUSTED", "leave_ledger", result.lastInsertRowid, `${days} day(s): ${reason}`);
  });
  adjust.immediate();
}

/**
 * Days still held that were credited on or before the cut-off: what expires.
 */
export function staleDays(userId: number, leaveTypeId: number, cutoffISO: string): number {
  const stale = survivingCredits(userId, leaveTypeId)
    .filter((c) => c.date <= cutoffISO)
    .reduce((n, c) => n + c.days, 0);
  return round(stale);
}

/**
 * The next batch of days to fall away, for warning an employee before it does.
 *
 * Only the oldest surviving credit date is reported. Telling somebody they have
 * three days going at the end of March is useful; listing every month's expiry
 * for the next two years is not.
 */
export function nextExpiry(
  userId: number,
  leaveTypeId: number,
  months: number,
): { days: number; on: string } | null {
  if (months <= 0) return null;
  const surviving = survivingCredits(userId, leaveTypeId);
  if (surviving.length === 0) return null;

  const oldest = surviving[0].date;
  const days = round(
    surviving.filter((c) => c.date === oldest).reduce((n, c) => n + c.days, 0),
  );
  if (days <= 0) return null;

  return { days, on: expiresOn(oldest, months) };
}

/**
 * A twelfth of the annual entitlement, credited for each completed month.
 *
 * Deliberately not rounded: 17 days a year is 1.41666… a month, and rounding
 * that to two decimals would leave the employee 0.04 days short over a year.
 * Balances are rounded only when they are displayed.
 */
export function monthlyAccrualFor(type: LeaveType, workWeek: WorkWeek, personalAnnualDays = 0): number {
  return entitlementFor(type, workWeek, personalAnnualDays) / 12;
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

/**
 * A balance is never stored — it is always derived from the ledger, so the
 * number on screen can be traced back to the rows that produced it.
 */
export function balancesFor(userId: number): LeaveBalance[] {
  const types = leaveTypes();
  const workWeek = workWeekOf(userId);

  const person = db()
    .prepare(`SELECT start_date, annual_leave_days FROM users WHERE id = ?`)
    .get(userId) as { start_date: string; annual_leave_days: number } | undefined;
  const personalAnnual = person?.annual_leave_days ?? 0;

  const ledger = db()
    .prepare(
      `SELECT leave_type_id, entry_type, SUM(days) AS total
       FROM leave_ledger WHERE user_id = ?
       GROUP BY leave_type_id, entry_type`,
    )
    .all(userId) as { leave_type_id: number; entry_type: string; total: number }[];

  const pending = db()
    .prepare(
      `SELECT leave_type_id, SUM(working_days) AS total
       FROM leave_requests WHERE user_id = ? AND status = 'PENDING'
       GROUP BY leave_type_id`,
    )
    .all(userId) as { leave_type_id: number; total: number }[];

  return types.map((lt) => {
    const pick = (kind: string) =>
      ledger.find((r) => r.leave_type_id === lt.id && r.entry_type === kind)?.total ?? 0;

    const opening = pick("OPENING");
    const accrued = pick("ACCRUAL");
    // TAKEN and FORFEIT are stored as negative days.
    const taken = -pick("TAKEN");
    const forfeited = -pick("FORFEIT");
    const adjustments = pick("ADJUSTMENT");
    const committed = pending.find((p) => p.leave_type_id === lt.id)?.total ?? 0;
    const balance = round(opening + accrued - taken - forfeited + adjustments);

    // Every type gets its window, annual leave included; only some forfeit.
    const cycle = person ? cycleFor(person.start_date, today(), cycleMonthsFor(lt)) : null;

    // What is carried is not carried for ever. Only worth working out when the
    // employee actually holds something.
    const carryMonths = carryOverMonths(lt);
    const expiry = balance > 0 ? nextExpiry(userId, lt.id, carryMonths) : null;

    return {
      leaveType: lt,
      workWeek,
      entitlement: entitlementFor(lt, workWeek, personalAnnual),
      cycle,
      cycleForfeits: forfeitsAtCycleEnd(lt),
      carryOverMonths: carryMonths,
      expiry,
      startDate: person?.start_date ?? null,
      opening: round(opening),
      accrued: round(accrued),
      taken: round(taken),
      adjustments: round(adjustments - forfeited),
      committed: round(committed),
      balance,
      available: round(balance - committed),
    };
  });
}

export function balanceFor(userId: number, leaveTypeId: number): LeaveBalance | undefined {
  return balancesFor(userId).find((b) => b.leaveType.id === leaveTypeId);
}

export function ledgerFor(userId: number, leaveTypeId?: number) {
  const sql = `SELECT l.*, t.name AS leave_type_name, t.code AS leave_type_code
     FROM leave_ledger l JOIN leave_types t ON t.id = l.leave_type_id
     WHERE l.user_id = ? ${leaveTypeId ? "AND l.leave_type_id = ?" : ""}
     ORDER BY l.effective_date DESC, l.id DESC`;
  const params = leaveTypeId ? [userId, leaveTypeId] : [userId];
  return db().prepare(sql).all(...params) as (Record<string, unknown> & {
    id: number;
    entry_type: string;
    days: number;
    effective_date: string;
    description: string;
    leave_type_name: string;
  })[];
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// Monthly accrual
// ---------------------------------------------------------------------------

export interface AccrualResult {
  period: string;
  created: number;
  skipped: number;
  lines: string[];
}

/**
 * Adds one month of accrual for every active employee.
 *
 * Accrual principles applied:
 *  - Days accrue for each completed month of service, at the leave type's rate.
 *  - A month is pro-rated when someone joins or leaves part-way through it.
 *  - Accrual stops at the leave type's ceiling, so balances cannot run away.
 *  - The run is idempotent: a unique index on (user, type, period) means firing
 *    it twice for the same month cannot double-credit anybody.
 */
export function runMonthlyAccrual(year: number, month: number, actorId: number | null): AccrualResult {
  const conn = db();
  const period = periodKey(year, month);

  // Never credit a month before go-live: those balances come from the opening
  // figures loaded per person, not from re-running history.
  const floor = accrualFrom();
  if (floor && period < floor) {
    return {
      period, created: 0, skipped: 0,
      lines: [`${period} is before the accrual start of ${floor}; balances before go-live are opening balances, not accrual.`],
    };
  }
  const monthEnd = `${period}-${String(daysInMonth(year, month)).padStart(2, "0")}`;
  const monthStart = `${period}-01`;
  const totalDays = daysInMonth(year, month);

  const staff = conn
    .prepare(`SELECT * FROM users WHERE status != 'TERMINATED' OR end_date >= ? ORDER BY first_name`)
    .all(monthStart) as {
    id: number; first_name: string; last_name: string; start_date: string;
    end_date: string | null; work_days_per_week: number; annual_leave_days: number;
  }[];

  const forfeit = conn.prepare(
    `INSERT INTO leave_ledger
       (user_id, leave_type_id, entry_type, days, effective_date, period, description, created_by)
     VALUES (?, ?, 'FORFEIT', ?, ?, ?, ?, ?)`,
  );

  const alreadyForfeited = conn.prepare(
    `SELECT 1 FROM leave_ledger
     WHERE user_id = ? AND leave_type_id = ? AND entry_type = 'FORFEIT' AND effective_date = ?`,
  );

  /**
   * Whether this leave type has already been accrued for this person in this
   * month, which is what says a cycle rollover was already dealt with.
   *
   * The forfeit above cannot be guarded on its own row alone. A cycle that
   * rolls over with nothing left in it has nothing to forfeit, so no row is
   * written — and a second run of the same month would then find the days the
   * first run had just credited and forfeit those instead. That is how a
   * repeated run used to take leave away rather than change nothing.
   *
   * The forfeit and the credit are decided together inside one transaction, so
   * an ACCRUAL row for this person, this type and this period proves the
   * rollover was already considered.
   *
   * It must be per leave type, not per person: the types are walked in order
   * within a single run, so a check across all of them would see the row this
   * very run wrote for an earlier type and skip a forfeit that genuinely had
   * to happen.
   */
  const alreadyAccrued = conn.prepare(
    `SELECT 1 FROM leave_ledger
     WHERE user_id = ? AND leave_type_id = ? AND period = ? AND entry_type = 'ACCRUAL'`,
  );

  // A type that grants nothing on either working week never accrues.
  const types = leaveTypes().filter((t) => t.entitlement_days_5day > 0 || t.entitlement_days_6day > 0);

  const insert = conn.prepare(
    `INSERT OR IGNORE INTO leave_ledger
       (user_id, leave_type_id, entry_type, days, effective_date, period, description, created_by)
     VALUES (?, ?, 'ACCRUAL', ?, ?, ?, ?, ?)`,
  );

  const result: AccrualResult = { period, created: 0, skipped: 0, lines: [] };

  const run = conn.transaction(() => {
    for (const person of staff) {
      // Not employed yet during this month.
      if (person.start_date > monthEnd) continue;
      if (person.end_date && person.end_date < monthStart) continue;

      // Pro-rate a partial first or final month by calendar days employed.
      const from = person.start_date > monthStart ? person.start_date : monthStart;
      const to = person.end_date && person.end_date < monthEnd ? person.end_date : monthEnd;
      const employedDays = eachDay(from, to).length;
      const fraction = employedDays / totalDays;

      const workWeek = toWorkWeek(person.work_days_per_week);

      for (const lt of types) {
        // A cycle-based type (sick leave) starts again every so many months.
        // When the month being accrued contains that rollover, whatever is
        // left of the old cycle is forfeited before the new one is credited.
        if (lt.cycle_months > 0) {
          const cycle = cycleFor(person.start_date, monthEnd, lt.cycle_months);

          const rollsOverThisMonth =
            cycle !== null && cycle.index > 0 && cycle.start >= monthStart && cycle.start <= monthEnd;

          const rolloverHandled =
            cycle !== null &&
            (alreadyForfeited.get(person.id, lt.id, cycle.start) !== undefined ||
              alreadyAccrued.get(person.id, lt.id, period) !== undefined);

          if (rollsOverThisMonth && !rolloverHandled) {
            const remaining = balanceFor(person.id, lt.id)?.balance ?? 0;
            if (remaining > 0) {
              const allocationPlan = planDebitFor(person.id, lt.id, remaining);
              const forfeiture = forfeit.run(
                person.id, lt.id, -remaining, cycle.start, null,
                `Unused days forfeited at the end of the ${lt.cycle_months}-month ${lt.name.toLowerCase()} cycle`,
                actorId,
              );
              saveDebitAllocation(conn, forfeiture.lastInsertRowid, allocationPlan);
              result.lines.push(
                `${person.first_name} ${person.last_name} — ${lt.name}: ${round(remaining)} day(s) forfeited, new cycle from ${cycle.start}`,
              );
            }
          }
        }

        // Days carried longer than the leave type allows fall away. Run before
        // this month is credited, so the ceiling below sees the room freed up.
        const carryMonths = carryOverMonths(lt);
        if (carryMonths > 0) {
          const cutoff = expiryCutoff(monthEnd, carryMonths);
          const staleCredits = survivingCredits(person.id, lt.id).filter((credit) => credit.date <= cutoff);
          const stale = round(staleCredits.reduce((sum, credit) => sum + credit.days, 0));
          if (stale > 0) {
            const allocationPlan = planDebitAllocation(staleCredits, stale);
            const forfeiture = forfeit.run(
              person.id, lt.id, -stale, monthEnd, period,
              `${lt.name} unused for ${carryMonths} months and expired`,
              actorId,
            );
            saveDebitAllocation(conn, forfeiture.lastInsertRowid, allocationPlan);
            result.lines.push(
              `${person.first_name} ${person.last_name} — ${lt.name}: ${stale} day(s) expired, carried longer than ${carryMonths} months`,
            );
          }
        }

        // Stored to four decimals: enough that twelve months add back to the
        // exact annual entitlement, without an unreadable number on the ledger.
        let days =
          Math.round(monthlyAccrualFor(lt, workWeek, person.annual_leave_days) * fraction * 10_000) / 10_000;
        if (days <= 0) continue;

        // Respect the ceiling on the balance, if the leave type sets one.
        const ceiling = ceilingFor(lt, workWeek, person.annual_leave_days);
        if (ceiling > 0) {
          const current = balanceFor(person.id, lt.id)?.balance ?? 0;
          const room = round(ceiling - current);
          if (room <= 0) {
            result.skipped++;
            result.lines.push(
              `${person.first_name} ${person.last_name} — ${lt.name}: at ceiling (${ceiling} days), nothing accrued`,
            );
            continue;
          }
          if (days > room) days = room;
        }

        const note =
          fraction < 1
            ? `Monthly accrual (pro-rated ${employedDays}/${totalDays} days, ${workWeek}-day week)`
            : `Monthly accrual (${workWeek}-day week)`;
        const info = insert.run(person.id, lt.id, days, monthEnd, period, note, actorId);

        if (info.changes > 0) {
          result.created++;
          result.lines.push(
            `${person.first_name} ${person.last_name} — ${lt.name}: +${round(days)} days`,
          );
        } else {
          result.skipped++;
        }
      }
    }
    audit(actorId, "LEAVE_ACCRUAL_RUN", "leave_ledger", period, `${result.created} credited, ${result.skipped} skipped`);
  });

  run();
  return result;
}

/** Months since the employee's start date that have never been accrued. */
export function outstandingAccrualPeriods(): string[] {
  const conn = db();
  const earliest = conn.prepare(`SELECT MIN(start_date) AS d FROM users WHERE status != 'TERMINATED'`).get() as { d: string | null };
  if (!earliest?.d) return [];

  const done = new Set(
    (conn.prepare(`SELECT DISTINCT period FROM leave_ledger WHERE entry_type = 'ACCRUAL'`).all() as { period: string }[])
      .map((r) => r.period),
  );

  const out: string[] = [];
  const now = new Date();

  // Start from whichever is later: the earliest start date, or the go-live
  // floor. Anything earlier is covered by opening balances.
  const start = fromISO(earliest.d);
  const floor = accrualFrom();
  const floorDate = floor ? new Date(Number(floor.slice(0, 4)), Number(floor.slice(5, 7)) - 1, 1) : null;
  const from = floorDate && floorDate > start ? floorDate : start;
  const cursor = new Date(from.getFullYear(), from.getMonth(), 1);

  while (cursor <= now) {
    const key = periodKey(cursor.getFullYear(), cursor.getMonth() + 1);
    if (!done.has(key)) out.push(key);
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export function nextReference(): string {
  const year = new Date().getFullYear();
  const row = db()
    .prepare(`SELECT COUNT(*) AS n FROM leave_requests WHERE reference LIKE ?`)
    .get(`LR-${year}-%`) as { n: number };
  return `LR-${year}-${String(row.n + 1).padStart(4, "0")}`;
}

export interface LeaveRequestInput {
  userId: number;
  leaveTypeId: number;
  startDate: string;
  endDate: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  reason: string;
  handoverNotes: string;
  contactNumber: string;
}

/** Returns a list of human-readable problems; empty means the form is good. */
export function validateLeaveRequest(input: LeaveRequestInput, ignoreRequestId?: number): string[] {
  const errors: string[] = [];
  const type = leaveType(input.leaveTypeId);

  if (!type) errors.push("Choose a leave type.");
  if (!input.startDate || !input.endDate) errors.push("Both a start and an end date are required.");

  if (input.startDate && input.endDate) {
    if (fromISO(input.endDate) < fromISO(input.startDate)) {
      errors.push("The end date cannot fall before the start date.");
    }
    const workWeek = workWeekOf(input.userId);
    const rest = restDaysOf(input.userId);
    const roster = worksRosterOf(input.userId);
    const days = countWorkingDays(
      input.startDate, input.endDate, input.halfDayStart, input.halfDayEnd, workWeek, rest, roster,
    );
    if (days <= 0) {
      // Name their own days off rather than "the weekend": somebody off on a
      // Tuesday and Wednesday would otherwise be told something untrue, and
      // somebody on a roster has no set days to name at all.
      errors.push(
        roster
          ? "That range contains no working days — it falls entirely on public holidays."
          : `That range contains no working days for you — it falls on a public holiday, ` +
            `or on your days off (${describeRestDays(rest)}).`,
      );
    }

    // Anything already booked over the same dates.
    const clash = db()
      .prepare(
        `SELECT reference, start_date, end_date FROM leave_requests
         WHERE user_id = ? AND status IN ('PENDING', 'APPROVED')
           AND id != ? AND start_date <= ? AND end_date >= ?`,
      )
      .get(input.userId, ignoreRequestId ?? -1, input.endDate, input.startDate) as
      | { reference: string }
      | undefined;
    if (clash) errors.push(`These dates overlap leave request ${clash.reference}.`);

    if (type) {
      const balance = balanceFor(input.userId, type.id);
      if (balance && !type.allow_negative && days > balance.available) {
        errors.push(
          `Only ${balance.available} day(s) of ${type.name} are available (${balance.committed} awaiting approval); this request needs ${days}.`,
        );
      }
    }
  }

  if (!input.reason.trim()) errors.push("Give a reason for the leave.");

  return errors;
}


export function createLeaveRequest(input: LeaveRequestInput): number {
  const conn = db();

  const create = conn.transaction(() => {
    // Validate inside the write transaction so another request cannot
    // be inserted between the overlap check and this insert.
    const errors = validateLeaveRequest(input);

    if (errors.length > 0) {
      throw new Error(errors.join(" "));
    }

    const days = countWorkingDays(
      input.startDate,
      input.endDate,
      input.halfDayStart,
      input.halfDayEnd,
      workWeekOf(input.userId),
      restDaysOf(input.userId),
      worksRosterOf(input.userId),
    );

    const reference = nextReference();

    const info = conn
      .prepare(
        `INSERT INTO leave_requests
          (reference, user_id, leave_type_id, start_date, end_date,
           half_day_start, half_day_end, working_days, reason,
           handover_notes, contact_number, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      )
      .run(
        reference,
        input.userId,
        input.leaveTypeId,
        input.startDate,
        input.endDate,
        input.halfDayStart ? 1 : 0,
        input.halfDayEnd ? 1 : 0,
        days,
        input.reason.trim(),
        input.handoverNotes.trim(),
        input.contactNumber.trim(),
      );

    audit(
      input.userId,
      "LEAVE_REQUESTED",
      "leave_requests",
      info.lastInsertRowid,
      `${reference}, ${days} day(s)`,
    );

    return Number(info.lastInsertRowid);
  });

  return create.immediate();
}


/**
 * Approving does three things at once: stamps the decision, deducts the days
 * from the ledger, and writes the dates onto the attendance register so the
 * register and the leave calendar can never disagree.
 */
export function approveLeaveRequest(
  requestId: number,
  approverId: number,
  note: string,
): void {
  const conn = db();

  const approve = conn.transaction(() => {
    const req = conn
      .prepare(`SELECT * FROM leave_requests WHERE id = ?`)
      .get(requestId) as LeaveRequest | undefined;

    if (!req) {
      throw new Error("Leave request not found.");
    }

    if (req.status !== "PENDING") {
      throw new Error("That request has already been decided.");
    }

    if (req.user_id === approverId) {
      throw new Error("You cannot approve your own leave.");
    }


    // Approval must independently enforce the no-overlap rule.
    // A pending request may have been inserted by an older code path,
    // an import, or a concurrent operation.
    const overlappingApproval = conn
      .prepare(
        `SELECT id, reference
         FROM leave_requests
         WHERE user_id = ?
           AND status = 'APPROVED'
           AND id != ?
           AND start_date <= ?
           AND end_date >= ?
         LIMIT 1`,
      )
      .get(
        req.user_id,
        req.id,
        req.end_date,
        req.start_date,
      ) as { id: number; reference: string } | undefined;

    if (overlappingApproval) {
      throw new Error(
        `This request overlaps approved leave ${overlappingApproval.reference}.`,
      );
    }



    const type = leaveType(req.leave_type_id);
    const workWeek = workWeekOf(req.user_id);
    const context = workingDayContext();
    const allocationPlan = planDebitFor(req.user_id, req.leave_type_id, req.working_days);

    const result = conn
      .prepare(
        `UPDATE leave_requests
         SET status = 'APPROVED',
             decided_by = ?,
             decided_at = datetime('now'),
             decision_note = ?
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(approverId, note, requestId);

    if (result.changes !== 1) {
      throw new Error("That request has already been decided.");
    }

    const taken = conn
      .prepare(
        `INSERT INTO leave_ledger
           (user_id, leave_type_id, entry_type, days,
            effective_date, description, leave_request_id, created_by)
         VALUES (?, ?, 'TAKEN', ?, ?, ?, ?, ?)`,
      )
      .run(
        req.user_id,
        req.leave_type_id,
        -req.working_days,
        req.start_date,
        `${type?.name ?? "Leave"} — ${req.reference}`,
        req.id,
        approverId,
      );
    saveDebitAllocation(conn, taken.lastInsertRowid, allocationPlan);

    const status = type?.code === "SICK" ? "SICK" : "LEAVE";

    const mark = conn.prepare(
      `INSERT INTO attendance
         (user_id, work_date, status, notes, source, marked_by)
       VALUES (?, ?, ?, ?, 'SYSTEM', ?)
       ON CONFLICT (user_id, work_date) DO UPDATE SET
         status = excluded.status,
         notes = excluded.notes,
         source = 'SYSTEM',
         marked_by = excluded.marked_by,
         updated_at = datetime('now')`,
    );

    const saveSnapshot = conn.prepare(
      `INSERT INTO leave_attendance_snapshots
         (leave_request_id, work_date, original_row, applied_row)
       VALUES (?, ?, ?, ?)`,
    );

    for (const day of eachDay(req.start_date, req.end_date)) {
      if (!isWorkingDay(day, workWeek, context)) continue;

      const original = conn
        .prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
        .get(req.user_id, day) as Record<string, unknown> | undefined;

      mark.run(
        req.user_id,
        day,
        status,
        `Approved leave ${req.reference}`,
        approverId,
      );

      const applied = conn
        .prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
        .get(req.user_id, day) as Record<string, unknown>;
      saveSnapshot.run(
        req.id,
        day,
        original ? JSON.stringify(attendanceSnapshot(original)) : null,
        JSON.stringify(attendanceSnapshot(applied)),
      );
    }

    conn
      .prepare(
        `INSERT INTO audit_log
           (actor_id, action, entity, entity_id, detail)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        approverId,
        "LEAVE_APPROVED",
        "leave_requests",
        String(requestId),
        req.reference,
      );
  });
  approve.immediate();
}

export function declineLeaveRequest(
  requestId: number,
  approverId: number,
  note: string,
): void {
  const conn = db();

  if (!note.trim()) {
    throw new Error("A reason is required when declining leave.");
  }

  const decline = conn.transaction(() => {
    const req = conn
      .prepare(`SELECT * FROM leave_requests WHERE id = ?`)
      .get(requestId) as LeaveRequest | undefined;

    if (!req) {
      throw new Error("Leave request not found.");
    }

    if (req.status !== "PENDING") {
      throw new Error("That request has already been decided.");
    }

    if (req.user_id === approverId) {
      throw new Error("You cannot decide your own leave.");
    }

    const result = conn
      .prepare(
        `UPDATE leave_requests
         SET status = 'DECLINED',
             decided_by = ?,
             decided_at = datetime('now'),
             decision_note = ?
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(approverId, note.trim(), requestId);

    if (result.changes !== 1) {
      throw new Error("That request has already been decided.");
    }

    conn
      .prepare(
        `INSERT INTO audit_log
           (actor_id, action, entity, entity_id, detail)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        approverId,
        "LEAVE_DECLINED",
        "leave_requests",
        String(requestId),
        req.reference,
      );
  });
  decline.immediate();
}

/** Cancel a request without erasing its ledger or prior attendance history. */
export function cancelLeaveRequest(
  requestId: number,
  actorId: number,
  authority: "staff" | "manager",
  now: Date = new Date(),
): void {
  const conn = db();

  const cancel = conn.transaction(() => {
    const req = conn
      .prepare(`SELECT * FROM leave_requests WHERE id = ?`)
      .get(requestId) as LeaveRequest | undefined;

    if (!req) {
      throw new Error("Leave request not found.");
    }

    if (req.status === "CANCELLED") {
      return;
    }

    if (req.status === "DECLINED") {
      throw new Error("A declined request cannot be cancelled.");
    }

    if (req.status !== "PENDING" && req.status !== "APPROVED") {
      throw new Error("This leave request cannot be cancelled.");
    }

    const actor = conn
      .prepare(`SELECT role FROM users WHERE id = ?`)
      .get(actorId) as { role: string } | undefined;
    if (!actor) throw new Error("The person cancelling this request no longer exists.");

    if (authority === "manager" && actor.role !== "MANAGER" && actor.role !== "ADMIN") {
      throw new Error("Only a manager can cancel this leave request.");
    }

   if (authority === "staff") {
  if (req.user_id !== actorId) {
    throw new Error("You can only withdraw your own leave request.");
  }

  const todayISO = businessToday(now);

  const eligible =
    req.status === "PENDING" ||
    (req.status === "APPROVED" && req.start_date > todayISO);

  if (!eligible) {
    throw new Error(
      "This leave request can no longer be withdrawn. Please contact your manager."
    );
  }
}

    const takenRows = conn
      .prepare(`SELECT * FROM leave_ledger WHERE leave_request_id = ? AND entry_type = 'TAKEN' ORDER BY id`)
      .all(requestId) as {
        id: number; user_id: number; leave_type_id: number; days: number; effective_date: string;
      }[];

    if (req.status === "APPROVED" && takenRows.length === 0) {
      throw new Error("This approved request has no linked leave deduction, so it cannot be safely cancelled.");
    }
    if (req.status === "APPROVED") {
      const hasUnallocatedHistory = takenRows.some((taken) =>
        conn.prepare(`SELECT 1 FROM leave_ledger_allocation_batches WHERE debit_ledger_id = ?`).get(taken.id) === undefined,
      );
      if (hasUnallocatedHistory) {
        throw new Error(
          "This approved request predates credit-allocation history and cannot be safely cancelled automatically. Please contact an administrator.",
        );
      }
    }
    if (req.status === "PENDING" && takenRows.length > 0) {
      throw new Error("This pending request has an unexpected leave deduction and cannot be safely cancelled.");
    }

    const result = conn
      .prepare(
        `UPDATE leave_requests
         SET status = 'CANCELLED'
         WHERE id = ?
           AND status = ?`,
      )
      .run(requestId, req.status);

    if (result.changes !== 1) {
      throw new Error("This leave request has already been changed.");
    }

    const insertReversal = conn.prepare(
      `INSERT INTO leave_ledger
         (user_id, leave_type_id, entry_type, days, effective_date, description, leave_request_id, created_by)
       VALUES (?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?)`,
    );
    const linkReversal = conn.prepare(
      `INSERT INTO leave_ledger_reversals (reversal_ledger_id, original_ledger_id) VALUES (?, ?)`,
    );

    for (const taken of takenRows) {
      if (taken.days >= 0) {
        throw new Error("The linked leave deduction is invalid; cancellation was not applied.");
      }
      const alreadyReversed = conn
        .prepare(`SELECT 1 FROM leave_ledger_reversals WHERE original_ledger_id = ?`)
        .get(taken.id);
      if (alreadyReversed) {
        throw new Error("This leave deduction has already been reversed; cancellation was not applied.");
      }

      const reversal = insertReversal.run(
        taken.user_id,
        taken.leave_type_id,
        -taken.days,
        taken.effective_date,
        `Cancellation reversal for ${req.reference}`,
        req.id,
        actorId,
      );
      linkReversal.run(Number(reversal.lastInsertRowid), taken.id);
    }

    const snapshots = conn
      .prepare(
        `SELECT work_date, original_row, applied_row
         FROM leave_attendance_snapshots WHERE leave_request_id = ?`,
      )
      .all(requestId) as { work_date: string; original_row: string | null; applied_row: string }[];

    const updateAttendance = conn.prepare(
      `UPDATE attendance SET
         status = ?, clock_in = ?, clock_out = ?, hours_worked = ?, notes = ?, source = ?,
         clock_in_lat = ?, clock_in_lng = ?, clock_in_accuracy = ?, clock_in_location_id = ?,
         clock_in_distance = ?, clock_in_in_fence = ?, clock_out_lat = ?, clock_out_lng = ?,
         clock_out_accuracy = ?, clock_out_distance = ?, clock_out_in_fence = ?,
         location_flag_note = ?, marked_by = ?, created_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ? AND work_date = ?`,
    );
    const deleteAttendance = conn.prepare(
      `DELETE FROM attendance WHERE id = ? AND user_id = ? AND work_date = ?`,
    );

    for (const snapshot of snapshots) {
      const current = conn
        .prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
        .get(req.user_id, snapshot.work_date) as Record<string, unknown> | undefined;
      if (!current || JSON.stringify(attendanceSnapshot(current)) !== snapshot.applied_row) continue;

      if (snapshot.original_row === null) {
        deleteAttendance.run(current.id, req.user_id, snapshot.work_date);
        continue;
      }

      const original = JSON.parse(snapshot.original_row) as AttendanceSnapshot;
      updateAttendance.run(
        original.status, original.clock_in, original.clock_out, original.hours_worked, original.notes,
        original.source, original.clock_in_lat, original.clock_in_lng, original.clock_in_accuracy,
        original.clock_in_location_id, original.clock_in_distance, original.clock_in_in_fence,
        original.clock_out_lat, original.clock_out_lng, original.clock_out_accuracy,
        original.clock_out_distance, original.clock_out_in_fence, original.location_flag_note,
        original.marked_by, original.created_at, original.updated_at, current.id, req.user_id,
        snapshot.work_date,
      );
    }

    conn
      .prepare(
        `INSERT INTO audit_log
           (actor_id, action, entity, entity_id, detail)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        actorId,
        "LEAVE_CANCELLED",
        "leave_requests",
        String(requestId),
        req.reference,
      );
  });
  cancel.immediate();
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface LeaveRequestView extends LeaveRequest {
  first_name: string;
  last_name: string;
  employee_number: string;
  department: string;
  leave_type_name: string;
  leave_type_colour: string;
  decided_by_name: string | null;
}

const REQUEST_VIEW_SQL = `
  SELECT r.*, u.first_name, u.last_name, u.employee_number, u.department,
         t.name AS leave_type_name, t.colour AS leave_type_colour,
         d.first_name || ' ' || d.last_name AS decided_by_name
  FROM leave_requests r
  JOIN users u ON u.id = r.user_id
  JOIN leave_types t ON t.id = r.leave_type_id
  LEFT JOIN users d ON d.id = r.decided_by
`;

export function leaveRequests(filter: { status?: string; userId?: number; from?: string; to?: string } = {}): LeaveRequestView[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status && filter.status !== "ALL") {
    where.push("r.status = ?");
    params.push(filter.status);
  }
  if (filter.userId) {
    where.push("r.user_id = ?");
    params.push(filter.userId);
  }
  if (filter.from && filter.to) {
    where.push("r.start_date <= ? AND r.end_date >= ?");
    params.push(filter.to, filter.from);
  }
  const sql = `${REQUEST_VIEW_SQL} ${where.length ? "WHERE " + where.join(" AND ") : ""}
               ORDER BY CASE r.status WHEN 'PENDING' THEN 0 ELSE 1 END, r.start_date DESC`;
  return db().prepare(sql).all(...params) as LeaveRequestView[];
}

export function leaveRequestById(id: number): LeaveRequestView | undefined {
  return db().prepare(`${REQUEST_VIEW_SQL} WHERE r.id = ?`).get(id) as LeaveRequestView | undefined;
}

export function pendingLeaveCount(): number {
  return (db().prepare(`SELECT COUNT(*) AS n FROM leave_requests WHERE status = 'PENDING'`).get() as { n: number }).n;
}

export function whoIsOnLeaveToday(): LeaveRequestView[] {
  const t = today();
  return db()
    .prepare(`${REQUEST_VIEW_SQL} WHERE r.status = 'APPROVED' AND r.start_date <= ? AND r.end_date >= ?
              ORDER BY u.first_name`)
    .all(t, t) as LeaveRequestView[];
}
