import { randomUUID } from "node:crypto";
import { audit, db } from "./db";
import { businessToday, isCalendarDate } from "./date-utils";
import type { Loan, LoanRepayment } from "./types";

/**
 * Share of monthly basic pay that all staff loan deductions may consume.
 * Keeps take-home pay from being eaten by repayments; raise or lower to suit
 * company policy.
 */
export const AFFORDABILITY_CEILING = 0.33;

function nextLoanReference(conn: ReturnType<typeof db>, year: number): string {
  const prefix = `LN-${year}-`;
  const row = conn.prepare(
    `SELECT COALESCE(MAX(CAST(SUBSTR(reference, ?) AS INTEGER)), 0) AS n
     FROM loans WHERE reference LIKE ?`,
  ).get(prefix.length + 1, `${prefix}%`) as { n: number };
  return `${prefix}${String(row.n + 1).padStart(4, "0")}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Flat-rate repayment maths: interest is charged on the full principal for the
 * life of the loan, then principal plus interest is split evenly across the
 * instalments. An interest-free loan simply divides the principal.
 */
export function quote(principal: number, months: number, annualRatePct: number) {
  if (!isMoney(principal) || !Number.isSafeInteger(months) || months < 1 || months > 36 ||
      !Number.isFinite(annualRatePct) || annualRatePct < 0 || annualRatePct > 100) {
    throw new Error("The loan terms are invalid.");
  }
  const term = months;
  const principalCents = toCents(principal);
  const interestCents = Math.round(principalCents * (annualRatePct / 100) * (term / 12));
  const totalCents = principalCents + interestCents;
  const instalmentCents = Math.round(totalCents / term);
  const interest = interestCents / 100;
  const total = totalCents / 100;
  const instalment = instalmentCents / 100;
  // Absorb rounding drift into the final instalment so the schedule sums exactly.
  return { term, interest, total, instalment, finalInstalment: (totalCents - instalmentCents * (term - 1)) / 100 };
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function isMoney(amount: number): boolean {
  return Number.isFinite(amount) && amount > 0 && amount <= 1_000_000 &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7;
}

export interface AffordabilityCheck {
  basicSalary: number;
  existingMonthly: number;
  proposedMonthly: number;
  ceiling: number;
  affordable: boolean;
  message: string;
}

/** Compares a proposed instalment against pay and existing commitments. */
export function checkAffordability(userId: number, proposedMonthly: number): AffordabilityCheck {
  const user = db().prepare(`SELECT basic_salary FROM users WHERE id = ?`).get(userId) as
    | { basic_salary: number }
    | undefined;
  const basicSalary = user?.basic_salary ?? 0;

  const existing = (db()
    .prepare(
      `SELECT COALESCE(SUM(monthly_instalment), 0) AS total FROM loans
       WHERE user_id = ? AND status = 'ACTIVE'`,
    )
    .get(userId) as { total: number }).total;

  const ceiling = round2(basicSalary * AFFORDABILITY_CEILING);
  const combined = round2(existing + proposedMonthly);

  if (!Number.isFinite(basicSalary) || basicSalary <= 0) {
    return {
      basicSalary, existingMonthly: existing, proposedMonthly, ceiling,
      affordable: false,
      message: "A valid basic salary is required before this request can be approved.",
    };
  }

  return {
    basicSalary,
    existingMonthly: existing,
    proposedMonthly,
    ceiling,
    affordable: combined <= ceiling,
    message:
      combined <= ceiling
        ? `Deductions would be ${combined.toFixed(2)} a month, within the ${(AFFORDABILITY_CEILING * 100).toFixed(0)}% ceiling of ${ceiling.toFixed(2)}.`
        : `Deductions would be ${combined.toFixed(2)} a month, above the ${(AFFORDABILITY_CEILING * 100).toFixed(0)}% ceiling of ${ceiling.toFixed(2)}.`,
  };
}

export interface LoanInput {
  userId: number;
  kind: "LOAN" | "SALARY_ADVANCE";
  amount: number;
  months: number;
  reason: string;
}

export function validateLoan(input: LoanInput): string[] {
  const errors: string[] = [];
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0) errors.push("The employee account is invalid.");
  if (!Number.isFinite(input.amount) || input.amount <= 0) errors.push("Enter a valid amount.");
  else if (input.amount > 1_000_000) errors.push("The maximum request is R1,000,000.");
  else if (Math.abs(input.amount * 100 - Math.round(input.amount * 100)) >= 1e-7) errors.push("Enter an amount in whole cents.");
  if (!Number.isSafeInteger(input.months) || input.months < 1) errors.push("Repayment must run over a whole number of months.");
  else if (input.months > 36) errors.push("Repayment cannot be spread over more than 36 months.");
  if (input.kind !== "LOAN" && input.kind !== "SALARY_ADVANCE") errors.push("Choose a valid request type.");
  if (input.kind === "SALARY_ADVANCE" && input.months > 1) {
    errors.push("A salary advance is recovered from the next payslip, so it is a single deduction.");
  }
  if (!input.reason.trim()) errors.push("Give the reason for the request.");

  const open = db()
    .prepare(`SELECT reference FROM loans WHERE user_id = ? AND status = 'PENDING'`)
    .get(input.userId) as { reference: string } | undefined;
  if (open) errors.push(`Request ${open.reference} is still awaiting a decision.`);

  return errors;
}

export function createLoanRequest(input: LoanInput): number {
  const conn = db();
  return conn.transaction(() => {
    const errors = validateLoan(input);
    if (errors.length) throw new Error(errors.join(" "));
    const reference = nextLoanReference(conn, Number(businessToday().slice(0, 4)));
    const info = conn.prepare(
      `INSERT INTO loans (reference, user_id, kind, amount_requested, reason, repayment_months, status)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
    ).run(reference, input.userId, input.kind, toCents(input.amount) / 100, input.reason.trim(), input.months);
    audit(input.userId, "LOAN_REQUESTED", "loans", info.lastInsertRowid, `${reference}, ${input.amount}`);
    return Number(info.lastInsertRowid);
  }).immediate();
}

/** First deduction defaults to the last day of the month after approval. */
function defaultFirstDeduction(approvalDate: string): string {
  const [year, month] = approvalDate.split("-").map(Number);
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

/**
 * Approval sets the final terms and writes the full repayment schedule, so the
 * deduction due each month is known from day one rather than worked out later.
 */
export function approveLoan(
  loanId: number,
  approverId: number,
  opts: { amount: number; months: number; interestRate: number; firstDeduction?: string; note: string },
): void {
  const conn = db();
  const approvalDate = businessToday();
  conn.transaction(() => {
    const loan = conn.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
    if (!loan) throw new Error("Loan request not found.");
    if (loan.status !== "PENDING") throw new Error("That request has already been decided.");
    if (loan.user_id === approverId) throw new Error("You cannot decide your own loan request.");
    if (!isMoney(opts.amount) || !Number.isSafeInteger(opts.months) || opts.months < 1 || opts.months > 36 ||
        !Number.isFinite(opts.interestRate) || opts.interestRate < 0 || opts.interestRate > 100) {
      throw new Error("The approval terms are invalid.");
    }
    if (loan.kind === "SALARY_ADVANCE" && opts.months !== 1) {
      throw new Error("A salary advance must be recovered in one deduction.");
    }
    const salary = conn.prepare(`SELECT basic_salary FROM users WHERE id = ?`).get(loan.user_id) as
      | { basic_salary: number | null }
      | undefined;
    if (!salary || !Number.isFinite(salary.basic_salary) || (salary.basic_salary ?? 0) <= 0) {
      throw new Error("A valid basic salary is required before this request can be approved.");
    }
    const q = quote(opts.amount, opts.months, opts.interestRate);
    const start = opts.firstDeduction || defaultFirstDeduction(approvalDate);
    if (!isCalendarDate(start) || start < approvalDate) {
      throw new Error("The first deduction date must be valid and cannot be before today.");
    }
    const update = conn
      .prepare(
        `UPDATE loans SET
           amount_approved = ?, repayment_months = ?, interest_rate = ?,
           monthly_instalment = ?, total_repayable = ?, first_deduction_date = ?,
           status = 'ACTIVE', decided_by = ?, decided_at = datetime('now'), decision_note = ?
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(toCents(opts.amount) / 100, q.term, opts.interestRate, q.instalment, q.total, start, approverId, opts.note.trim(), loanId);
    if (update.changes !== 1) throw new Error("That request has already been decided.");

    const insert = conn.prepare(
      `INSERT INTO loan_repayments (loan_id, instalment_no, due_date, amount_due) VALUES (?, ?, ?, ?)`,
    );
    const [firstYear, firstMonth] = start.split("-").map(Number);
    for (let i = 0; i < q.term; i++) {
      // Each deduction falls on the last day of its month, matching payroll.
      const due = new Date(Date.UTC(firstYear, firstMonth + i, 0)).toISOString().slice(0, 10);
      insert.run(loanId, i + 1, due, i === q.term - 1 ? q.finalInstalment : q.instalment);
    }
    audit(approverId, "LOAN_APPROVED", "loans", loanId, `${loan.reference}, ${opts.amount} over ${q.term} month(s)`);
  }).immediate();
}

export function declineLoan(loanId: number, approverId: number, note: string): void {
  const conn = db();
  conn.transaction(() => {
    const loan = conn.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
    if (!loan) throw new Error("Loan request not found.");
    if (loan.status !== "PENDING") throw new Error("That request has already been decided.");
    if (loan.user_id === approverId) throw new Error("You cannot decide your own loan request.");
    if (!note.trim()) throw new Error("Give a reason when declining the request.");
    const update = conn.prepare(
      `UPDATE loans SET status = 'DECLINED', decided_by = ?, decided_at = datetime('now'), decision_note = ?
       WHERE id = ? AND status = 'PENDING'`,
    ).run(approverId, note.trim(), loanId);
    if (update.changes !== 1) throw new Error("That request has already been decided.");
    audit(approverId, "LOAN_DECLINED", "loans", loanId, loan.reference);
  }).immediate();
}

export function cancelLoan(loanId: number, actorId: number): boolean {
  const conn = db();
  return conn.transaction(() => {
    const loan = conn.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
    if (!loan || loan.status !== "PENDING") return false;
    const update = conn.prepare(`UPDATE loans SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING'`).run(loanId);
    if (update.changes !== 1) return false;
    audit(actorId, "LOAN_CANCELLED", "loans", loanId, loan.reference);
    return true;
  }).immediate();
}

/** Marks an instalment recovered, and settles the loan once nothing is left. */
export function recordRepayment(
  repaymentId: number,
  actorId: number,
  amount: number,
  note: string,
  operationId: string = randomUUID(),
): { replayed: boolean } {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) {
    throw new Error("The repayment submission could not be verified. Refresh and try again.");
  }
  if (!Number.isFinite(amount) || amount <= 0 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-7) {
    throw new Error("Enter a valid repayment amount in whole cents.");
  }
  const conn = db();
  return conn.transaction(() => {
    const tokenPattern = `operation:${operationId};%`;
    const prior = conn.prepare(
      `SELECT id FROM audit_log WHERE action = 'LOAN_REPAYMENT' AND actor_id = ?
       AND entity_id = ? AND detail LIKE ? LIMIT 1`,
    ).get(actorId, String(repaymentId), tokenPattern);
    if (prior) return { replayed: true };
    const reused = conn.prepare(
      `SELECT id FROM audit_log WHERE action = 'LOAN_REPAYMENT' AND detail LIKE ? LIMIT 1`,
    ).get(tokenPattern);
    if (reused) throw new Error("That repayment submission key has already been used.");

    const row = conn.prepare(`SELECT * FROM loan_repayments WHERE id = ?`).get(repaymentId) as
      | LoanRepayment
      | undefined;
    if (!row) throw new Error("Instalment not found.");
    const loan = conn.prepare(`SELECT status FROM loans WHERE id = ?`).get(row.loan_id) as { status: string } | undefined;
    if (!loan || loan.status !== "ACTIVE") throw new Error("This loan cannot accept another repayment.");
    if (row.status === "PAID" || row.status === "WAIVED") throw new Error("This instalment is already closed.");

    const dueCents = toCents(row.amount_due);
    const paidCents = toCents(row.amount_paid);
    const amountCents = toCents(amount);
    const remainingCents = dueCents - paidCents;
    if (remainingCents <= 0) throw new Error("This instalment has no payable balance.");
    if (amountCents > remainingCents) throw new Error("The repayment cannot exceed the remaining instalment balance.");
    const nextPaidCents = paidCents + amountCents;
    const status = nextPaidCents === dueCents ? "PAID" : "PARTIAL";
    const update = conn.prepare(
      `UPDATE loan_repayments SET amount_paid = ?, status = ?, paid_at = datetime('now'), note = ?, recorded_by = ?
       WHERE id = ? AND amount_paid = ? AND status NOT IN ('PAID', 'WAIVED')`,
    ).run(nextPaidCents / 100, status, note.trim(), actorId, repaymentId, row.amount_paid);
    if (update.changes !== 1) throw new Error("The instalment changed during this repayment. Refresh and try again.");

    const payableCents = Math.round(((conn.prepare(
      `SELECT COALESCE(SUM(amount_due - amount_paid), 0) AS remaining
       FROM loan_repayments WHERE loan_id = ? AND status NOT IN ('PAID', 'WAIVED')`,
    ).get(row.loan_id) as { remaining: number }).remaining) * 100);
    if (payableCents === 0) {
      conn.prepare(`UPDATE loans SET status = 'SETTLED' WHERE id = ? AND status = 'ACTIVE'`).run(row.loan_id);
    }

    audit(actorId, "LOAN_REPAYMENT", "loan_repayments", repaymentId,
      `operation:${operationId}; amount:${(amountCents / 100).toFixed(2)}`);
    return { replayed: false };
  }).immediate();
}

export interface LoanView extends Loan {
  first_name: string;
  last_name: string;
  employee_number: string;
  department: string;
  basic_salary: number;
  decided_by_name: string | null;
  paid_to_date: number;
  outstanding: number;
}

const LOAN_VIEW_SQL = `
  SELECT l.*, u.first_name, u.last_name, u.employee_number, u.department, u.basic_salary,
         d.first_name || ' ' || d.last_name AS decided_by_name,
         COALESCE((SELECT SUM(amount_paid) FROM loan_repayments r WHERE r.loan_id = l.id), 0) AS paid_to_date,
         ROUND(COALESCE((SELECT SUM(r.amount_due - r.amount_paid) FROM loan_repayments r
               WHERE r.loan_id = l.id AND r.status NOT IN ('PAID', 'WAIVED')), 0), 2) AS outstanding
  FROM loans l
  JOIN users u ON u.id = l.user_id
  LEFT JOIN users d ON d.id = l.decided_by
`;

export function loans(filter: { status?: string; userId?: number } = {}): LoanView[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status && filter.status !== "ALL") {
    where.push("l.status = ?");
    params.push(filter.status);
  }
  if (filter.userId) {
    where.push("l.user_id = ?");
    params.push(filter.userId);
  }
  return db()
    .prepare(
      `${LOAN_VIEW_SQL} ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY CASE l.status WHEN 'PENDING' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END, l.created_at DESC`,
    )
    .all(...params) as LoanView[];
}

export function loanById(id: number): LoanView | undefined {
  return db().prepare(`${LOAN_VIEW_SQL} WHERE l.id = ?`).get(id) as LoanView | undefined;
}

export function repaymentsFor(loanId: number): LoanRepayment[] {
  return db()
    .prepare(`SELECT * FROM loan_repayments WHERE loan_id = ? ORDER BY instalment_no`)
    .all(loanId) as LoanRepayment[];
}

export function pendingLoanCount(): number {
  return (db().prepare(`SELECT COUNT(*) AS n FROM loans WHERE status = 'PENDING'`).get() as { n: number }).n;
}

/**
 * The payroll deduction run for a month: every instalment falling due, so
 * finance has one list to work from.
 */
export function deductionSchedule(year: number, month: number) {
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return db()
    .prepare(
      `SELECT r.*, l.reference, l.kind, u.id AS user_id, u.first_name, u.last_name, u.employee_number
       FROM loan_repayments r
       JOIN loans l ON l.id = r.loan_id
       JOIN users u ON u.id = l.user_id
       WHERE r.due_date BETWEEN ? AND ?
       ORDER BY u.first_name`,
    )
    .all(from, to) as (LoanRepayment & {
    reference: string;
    kind: string;
    user_id: number;
    first_name: string;
    last_name: string;
    employee_number: string;
  })[];
}
