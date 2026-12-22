import { audit, db } from "./db";
import { addDays, fromISO, toISO } from "./dates";
import type { Loan, LoanRepayment } from "./types";

/**
 * Share of monthly basic pay that all staff loan deductions may consume.
 * Keeps take-home pay from being eaten by repayments; raise or lower to suit
 * company policy.
 */
export const AFFORDABILITY_CEILING = 0.33;

function requireLoanAdministrator(actorId: number): void {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw new Error("Invalid administrator.");
  }

  const actor = db()
    .prepare(
      `SELECT role FROM users
       WHERE id = ? AND status = 'ACTIVE'`
    )
    .get(actorId) as { role: string } | undefined;

  if (!actor || actor.role !== "ADMIN") {
    throw new Error(
      "Only active administrators can manage employee loans."
    );
  }
}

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

  if (!Number.isSafeInteger(input.userId) || input.userId <= 0) {
    errors.push("Invalid employee.");
    return errors;
  }

  if (input.kind !== "LOAN" && input.kind !== "SALARY_ADVANCE") {
    errors.push("Select a valid request type.");
  }

  if (!Number.isFinite(input.amount) || input.amount < 0.01) {
    errors.push("Enter a valid loan amount.");
  }

  if (input.amount > 1_000_000) {
    errors.push("That amount looks wrong — check the figure.");
  }

  if (!Number.isSafeInteger(input.months) || input.months < 1) {
    errors.push("Enter a valid number of repayment months.");
  }

  if (input.months > 36) {
    errors.push("Repayment cannot be spread over more than 36 months.");
  }

  if (input.kind === "SALARY_ADVANCE" && input.months !== 1) {
    errors.push(
      "A salary advance is recovered from the next payslip, so it is a single deduction.",
    );
  }

  if (typeof input.reason !== "string" || !input.reason.trim()) {
    errors.push("Give the reason for the request.");
  }

  const open = db()
    .prepare(
      `SELECT reference FROM loans
       WHERE user_id = ? AND status = 'PENDING'`,
    )
    .get(input.userId) as { reference: string } | undefined;

  if (open) {
    errors.push(`Request ${open.reference} is still awaiting a decision.`);
  }

  return errors;
}



export function createLoanRequest(input: LoanInput): number {
  const conn = db();

  return conn.transaction(() => {
    if (!Number.isSafeInteger(input.userId) || input.userId <= 0) {
      throw new Error("Invalid employee.");
    }

    const employee = conn
      .prepare(
        `SELECT id FROM users
         WHERE id = ? AND status = 'ACTIVE'`,
      )
      .get(input.userId);

    if (!employee) {
      throw new Error("Only active employees can request loans.");
    }

    const errors = validateLoan(input);

    if (errors.length > 0) {
      throw new Error(errors.join(" "));
    }

    const reference = nextLoanReference();

    const info = conn
      .prepare(
        `INSERT INTO loans (
           reference,
           user_id,
           kind,
           amount_requested,
           reason,
           repayment_months,
           status
         )
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING')`,
      )
      .run(
        reference,
        input.userId,
        input.kind,
        round2(input.amount),
        input.reason.trim(),
        input.months,
      );

    audit(
      input.userId,
      "LOAN_REQUESTED",
      "loans",
      info.lastInsertRowid,
      `${reference}, ${input.amount}`,
    );

    return Number(info.lastInsertRowid);
  }).immediate();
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
  opts: {
    amount: number;
    months: number;
    interestRate: number;
    firstDeduction?: string;
    note: string;
  },
): void {
  if (!Number.isSafeInteger(loanId) || loanId <= 0) {
    throw new Error("Invalid loan request.");
  }

  if (
    !Number.isFinite(opts.amount) ||
    opts.amount < 0.01 ||
    opts.amount > 1_000_000
  ) {
    throw new Error("Invalid approved amount.");
  }

  if (
    !Number.isSafeInteger(opts.months) ||
    opts.months < 1 ||
    opts.months > 36
  ) {
    throw new Error("Repayment must be between 1 and 36 months.");
  }

  if (
    !Number.isFinite(opts.interestRate) ||
    opts.interestRate < 0 ||
    opts.interestRate > 100
  ) {
    throw new Error("Invalid interest rate.");
  }

  const requestedStart =
    opts.firstDeduction || defaultFirstDeduction();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedStart)) {
    throw new Error("Invalid first deduction date.");
  }

  const first = fromISO(requestedStart);

  if (
    !Number.isFinite(first.getTime()) ||
    toISO(first) !== requestedStart
  ) {
    throw new Error("Invalid first deduction date.");
  }

  const start = toISO(
    new Date(first.getFullYear(), first.getMonth() + 1, 0),
  );

  const conn = db();

  conn.transaction(() => {
    requireLoanAdministrator(approverId);

    const loan = conn
      .prepare(`SELECT * FROM loans WHERE id = ?`)
      .get(loanId) as Loan | undefined;

    if (!loan) {
      throw new Error("Loan request not found.");
    }

    if (loan.user_id === approverId) {
      throw new Error("You cannot approve your own loan request.");
    }

    if (loan.status !== "PENDING") {
      throw new Error("That request has already been decided.");
    }

    if (loan.kind === "SALARY_ADVANCE" && opts.months !== 1) {
      throw new Error("Salary advances require a single deduction.");
    }

    const employee = conn
      .prepare(
        `SELECT id FROM users
         WHERE id = ? AND status = 'ACTIVE'`,
      )
      .get(loan.user_id);

    if (!employee) {
      throw new Error("The employee is no longer active.");
    }

    const approvedAmount = round2(opts.amount);

    const q = quote(
      approvedAmount,
      opts.months,
      opts.interestRate,
    );

    if (
      !Number.isFinite(q.total) ||
      q.instalment <= 0 ||
      q.finalInstalment <= 0
    ) {
      throw new Error(
        "The amount is too small for the selected repayment period.",
      );
    }

    const result = conn
      .prepare(
        `UPDATE loans SET
           amount_approved = ?,
           repayment_months = ?,
           interest_rate = ?,
           monthly_instalment = ?,
           total_repayable = ?,
           first_deduction_date = ?,
           status = 'ACTIVE',
           decided_by = ?,
           decided_at = datetime('now'),
           decision_note = ?
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(
        approvedAmount,
        q.term,
        opts.interestRate,
        q.instalment,
        q.total,
        start,
        approverId,
        opts.note,
        loanId,
      );

    if (result.changes !== 1) {
      throw new Error("The loan could not be approved.");
    }

    const insert = conn.prepare(
      `INSERT INTO loan_repayments
       (loan_id, instalment_no, due_date, amount_due)
       VALUES (?, ?, ?, ?)`,
    );

    for (let i = 0; i < q.term; i++) {
      const due = toISO(
        new Date(
          first.getFullYear(),
          first.getMonth() + i + 1,
          0,
        ),
      );

      insert.run(
        loanId,
        i + 1,
        due,
        i === q.term - 1
          ? q.finalInstalment
          : q.instalment,
      );
    }

    audit(
      approverId,
      "LOAN_APPROVED",
      "loans",
      loanId,
      `${loan.reference}, ${approvedAmount} over ${q.term} month(s)`,
    );
  }).immediate();
}




export function declineLoan(
  loanId: number,
  approverId: number,
  note: string,
): void {
  if (!Number.isSafeInteger(loanId) || loanId <= 0) {
    throw new Error("Invalid loan request.");
  }

  if (typeof note !== "string" || !note.trim()) {
    throw new Error("Give a reason for declining the request.");
  }

  const conn = db();

  conn.transaction(() => {
    requireLoanAdministrator(approverId);

    const loan = conn
      .prepare(`SELECT * FROM loans WHERE id = ?`)
      .get(loanId) as Loan | undefined;

    if (!loan) {
      throw new Error("Loan request not found.");
    }

    if (loan.user_id === approverId) {
      throw new Error("You cannot decline your own loan request.");
    }

    if (loan.status !== "PENDING") {
      throw new Error("That request has already been decided.");
    }

    const result = conn
      .prepare(
        `UPDATE loans SET
           status = 'DECLINED',
           decided_by = ?,
           decided_at = datetime('now'),
           decision_note = ?
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(approverId, note.trim(), loanId);

    if (result.changes !== 1) {
      throw new Error("The loan could not be declined.");
    }

    audit(
      approverId,
      "LOAN_DECLINED",
      "loans",
      loanId,
      loan.reference,
    );
  }).immediate();
}



export function cancelLoan(loanId: number, actorId: number): void {
  if (!Number.isSafeInteger(loanId) || loanId <= 0) {
    throw new Error("Invalid loan request.");
  }

  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw new Error("Invalid user.");
  }

  const conn = db();

  conn.transaction(() => {
    const actor = conn
      .prepare(
        `SELECT role FROM users
         WHERE id = ? AND status = 'ACTIVE'`,
      )
      .get(actorId) as { role: string } | undefined;

    if (!actor) {
      throw new Error("You are not authorized to cancel loans.");
    }

    const loan = conn
      .prepare(`SELECT * FROM loans WHERE id = ?`)
      .get(loanId) as Loan | undefined;

    if (!loan) {
      throw new Error("Loan request not found.");
    }

    if (actor.role !== "ADMIN" && loan.user_id !== actorId) {
      throw new Error("You cannot cancel another employee's loan.");
    }

    if (loan.status !== "PENDING") {
      throw new Error("Only pending loan requests can be cancelled.");
    }

    const result = conn
      .prepare(
        `UPDATE loans
         SET status = 'CANCELLED'
         WHERE id = ? AND status = 'PENDING'`,
      )
      .run(loanId);

    if (result.changes !== 1) {
      throw new Error("The loan could not be cancelled.");
    }

    audit(
      actorId,
      "LOAN_CANCELLED",
      "loans",
      loanId,
      loan.reference,
    );
  }).immediate();
}


/** Marks an instalment recovered, and settles the loan once nothing is left. */

export function recordRepayment(
  repaymentId: number,
  actorId: number,
  amount: number,
  note: string,
): void {
  if (!Number.isSafeInteger(repaymentId) || repaymentId <= 0) {
    throw new Error("Invalid instalment.");
  }

  if (!Number.isFinite(amount) || amount < 0.01) {
    throw new Error("Enter a valid repayment amount.");
  }

  const paymentCents = Math.round(amount * 100);

  if (
    !Number.isSafeInteger(paymentCents) ||
    paymentCents <= 0 ||
    Math.abs(amount - paymentCents / 100) > 0.0000001
  ) {
    throw new Error("Enter a valid amount in rands and cents.");
  }

  const conn = db();

  conn.transaction(() => {
    requireLoanAdministrator(actorId);

    const row = conn
      .prepare(
        `SELECT * FROM loan_repayments WHERE id = ?`,
      )
      .get(repaymentId) as LoanRepayment | undefined;

    if (!row) {
      throw new Error("Instalment not found.");
    }

    const loan = conn
      .prepare(`SELECT * FROM loans WHERE id = ?`)
      .get(row.loan_id) as Loan | undefined;

    if (!loan || loan.status !== "ACTIVE") {
      throw new Error("Repayments require an active loan.");
    }

    if (
      row.status !== "SCHEDULED" &&
      row.status !== "PARTIAL" &&
      row.status !== "MISSED"
    ) {
      throw new Error("This instalment cannot accept further payments.");
    }

    const dueCents = Math.round(row.amount_due * 100);
    const alreadyPaidCents = Math.round(row.amount_paid * 100);

    if (
      !Number.isSafeInteger(dueCents) ||
      !Number.isSafeInteger(alreadyPaidCents) ||
      dueCents <= 0 ||
      alreadyPaidCents < 0 ||
      alreadyPaidCents > dueCents
    ) {
      throw new Error("The instalment balance is invalid.");
    }

    const remainingCents = dueCents - alreadyPaidCents;

    if (paymentCents > remainingCents) {
      throw new Error(
        "The repayment exceeds the outstanding instalment amount.",
      );
    }

    const paidCents = alreadyPaidCents + paymentCents;
    const paid = paidCents / 100;

    const status =
      paidCents === dueCents ? "PAID" : "PARTIAL";

    const result = conn
      .prepare(
        `UPDATE loan_repayments SET
           amount_paid = ?,
           status = ?,
           paid_at = datetime('now'),
           note = ?,
           recorded_by = ?
         WHERE id = ?
           AND status IN ('SCHEDULED', 'PARTIAL', 'MISSED')`,
      )
      .run(paid, status, note, actorId, repaymentId);

    if (result.changes !== 1) {
      throw new Error("The repayment could not be recorded.");
    }

    const outstanding = (
      conn
        .prepare(
          `SELECT COUNT(*) AS n FROM loan_repayments
           WHERE loan_id = ?
             AND status NOT IN ('PAID', 'WAIVED')`,
        )
        .get(row.loan_id) as { n: number }
    ).n;

    if (outstanding === 0) {
      const settled = conn
        .prepare(
          `UPDATE loans SET status = 'SETTLED'
           WHERE id = ? AND status = 'ACTIVE'`,
        )
        .run(row.loan_id);

      if (settled.changes !== 1) {
        throw new Error("The loan could not be settled.");
      }
    }

    audit(
      actorId,
      "LOAN_REPAYMENT",
      "loan_repayments",
      repaymentId,
      `${paymentCents / 100}`,
    );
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
