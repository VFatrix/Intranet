import { audit, db } from "./db";
import { addDays, fromISO, toISO } from "./dates";
import type { Loan, LoanRepayment } from "./types";

/**
 * Share of monthly basic pay that all staff loan deductions may consume.
 * Keeps take-home pay from being eaten by repayments; raise or lower to suit
 * company policy.
 */
export const AFFORDABILITY_CEILING = 0.33;

export function nextLoanReference(): string {
  const year = new Date().getFullYear();
  const row = db()
    .prepare(`SELECT COUNT(*) AS n FROM loans WHERE reference LIKE ?`)
    .get(`LN-${year}-%`) as { n: number };
  return `LN-${year}-${String(row.n + 1).padStart(4, "0")}`;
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
  const term = Math.max(1, Math.round(months));
  const interest = round2(principal * (annualRatePct / 100) * (term / 12));
  const total = round2(principal + interest);
  const instalment = round2(total / term);
  // Absorb rounding drift into the final instalment so the schedule sums exactly.
  const final = round2(total - instalment * (term - 1));
  return { term, interest, total, instalment, finalInstalment: final };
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

  if (basicSalary <= 0) {
    return {
      basicSalary, existingMonthly: existing, proposedMonthly, ceiling,
      affordable: true,
      message: "No salary on record, so affordability could not be checked automatically.",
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
  if (!(input.amount > 0)) errors.push("Enter the amount you need.");
  if (input.amount > 1_000_000) errors.push("That amount looks wrong — check the figure.");
  if (!(input.months >= 1)) errors.push("Repayment must run over at least one month.");
  if (input.months > 36) errors.push("Repayment cannot be spread over more than 36 months.");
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
  const reference = nextLoanReference();
  const info = db()
    .prepare(
      `INSERT INTO loans (reference, user_id, kind, amount_requested, reason, repayment_months, status)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
    )
    .run(reference, input.userId, input.kind, round2(input.amount), input.reason.trim(), input.months);

  audit(input.userId, "LOAN_REQUESTED", "loans", info.lastInsertRowid, `${reference}, ${input.amount}`);
  return Number(info.lastInsertRowid);
}

/** First deduction defaults to the last day of the month after approval. */
function defaultFirstDeduction(): string {
  const d = new Date();
  return toISO(new Date(d.getFullYear(), d.getMonth() + 2, 0));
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
  const loan = conn.prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
  if (!loan) throw new Error("Loan request not found.");
  if (loan.status !== "PENDING") throw new Error("That request has already been decided.");

  const q = quote(opts.amount, opts.months, opts.interestRate);
  const start = opts.firstDeduction || defaultFirstDeduction();

  conn.transaction(() => {
    conn
      .prepare(
        `UPDATE loans SET
           amount_approved = ?, repayment_months = ?, interest_rate = ?,
           monthly_instalment = ?, total_repayable = ?, first_deduction_date = ?,
           status = 'ACTIVE', decided_by = ?, decided_at = datetime('now'), decision_note = ?
         WHERE id = ?`,
      )
      .run(round2(opts.amount), q.term, opts.interestRate, q.instalment, q.total, start, approverId, opts.note, loanId);

    const insert = conn.prepare(
      `INSERT INTO loan_repayments (loan_id, instalment_no, due_date, amount_due) VALUES (?, ?, ?, ?)`,
    );
    const first = fromISO(start);
    for (let i = 0; i < q.term; i++) {
      // Each deduction falls on the last day of its month, matching payroll.
      const due = toISO(new Date(first.getFullYear(), first.getMonth() + i + 1, 0));
      insert.run(loanId, i + 1, due, i === q.term - 1 ? q.finalInstalment : q.instalment);
    }
  })();

  audit(approverId, "LOAN_APPROVED", "loans", loanId, `${loan.reference}, ${opts.amount} over ${q.term} month(s)`);
}

export function declineLoan(loanId: number, approverId: number, note: string): void {
  const loan = db().prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
  if (!loan) throw new Error("Loan request not found.");
  if (loan.status !== "PENDING") throw new Error("That request has already been decided.");

  db()
    .prepare(
      `UPDATE loans SET status = 'DECLINED', decided_by = ?, decided_at = datetime('now'), decision_note = ?
       WHERE id = ?`,
    )
    .run(approverId, note, loanId);

  audit(approverId, "LOAN_DECLINED", "loans", loanId, loan.reference);
}

export function cancelLoan(loanId: number, actorId: number): void {
  const loan = db().prepare(`SELECT * FROM loans WHERE id = ?`).get(loanId) as Loan | undefined;
  if (!loan || loan.status !== "PENDING") return;
  db().prepare(`UPDATE loans SET status = 'CANCELLED' WHERE id = ?`).run(loanId);
  audit(actorId, "LOAN_CANCELLED", "loans", loanId, loan.reference);
}

/** Marks an instalment recovered, and settles the loan once nothing is left. */
export function recordRepayment(repaymentId: number, actorId: number, amount: number, note: string): void {
  const conn = db();
  const row = conn.prepare(`SELECT * FROM loan_repayments WHERE id = ?`).get(repaymentId) as
    | LoanRepayment
    | undefined;
  if (!row) throw new Error("Instalment not found.");

  const paid = round2(row.amount_paid + amount);
  const status = paid >= row.amount_due - 0.01 ? "PAID" : paid > 0 ? "PARTIAL" : "SCHEDULED";

  conn.transaction(() => {
    conn
      .prepare(
        `UPDATE loan_repayments SET amount_paid = ?, status = ?, paid_at = datetime('now'), note = ?, recorded_by = ?
         WHERE id = ?`,
      )
      .run(paid, status, note, actorId, repaymentId);

    const outstanding = (conn
      .prepare(
        `SELECT COUNT(*) AS n FROM loan_repayments
         WHERE loan_id = ? AND status NOT IN ('PAID', 'WAIVED')`,
      )
      .get(row.loan_id) as { n: number }).n;

    if (outstanding === 0) {
      conn.prepare(`UPDATE loans SET status = 'SETTLED' WHERE id = ?`).run(row.loan_id);
    }
  })();

  audit(actorId, "LOAN_REPAYMENT", "loan_repayments", repaymentId, `${amount}`);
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
         ROUND(COALESCE(l.total_repayable, 0)
               - COALESCE((SELECT SUM(amount_paid) FROM loan_repayments r WHERE r.loan_id = l.id), 0), 2) AS outstanding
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
  const to = addDays(toISO(new Date(year, month, 1)), -1);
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
