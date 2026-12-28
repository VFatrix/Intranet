import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { after, before, describe, it } from "node:test";

const require = createRequire(import.meta.url);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-loan-integrity-"));
process.env.DATABASE_PATH = path.join(tempDir, "loans.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");

const { db } = await import("../src/lib/db");
const { businessToday } = await import("../src/lib/date-utils");
const {
  approveLoan, cancelLoan, checkAffordability, createLoanRequest, declineLoan, loanById, quote,
  recordRepayment, repaymentsFor, validateLoan,
} = await import("../src/lib/loans");
const conn = db();
let adminId = 0;
let userSequence = 0;

const workerSource = `
  const { parentPort, workerData } = require('node:worker_threads');
  require(workerData.tsxRegister);
  process.env.DATABASE_PATH = workerData.databasePath;
  process.env.UPLOAD_DIR = workerData.uploadDir;
  const { db } = require(workerData.dbPath);
  const loans = require(workerData.loansPath);
  const connection = db();
  const barrier = new Int32Array(workerData.barrier);
  parentPort.postMessage({ type: 'ready' });
  while (Atomics.load(barrier, 0) === 0) Atomics.wait(barrier, 0, 0);
  let result;
  try {
    if (workerData.operation === 'create') {
      result = { ok: true, id: loans.createLoanRequest(workerData.input) };
    } else if (workerData.operation === 'approve') {
      loans.approveLoan(workerData.loanId, workerData.actorId, workerData.options);
      result = { ok: true };
    } else if (workerData.operation === 'decline') {
      loans.declineLoan(workerData.loanId, workerData.actorId, 'Synthetic decline');
      result = { ok: true };
    } else {
      result = { ok: true, value: loans.recordRepayment(workerData.repaymentId, workerData.actorId,
        workerData.amount, 'Synthetic payroll', workerData.operationId) };
    }
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    connection.close();
  }
  parentPort.postMessage(result);
`;

async function runWorkers(calls: Array<Record<string, unknown>>) {
  const barrier = new SharedArrayBuffer(4);
  const workers = calls.map((data) => new Worker(workerSource, {
    eval: true,
    workerData: {
      ...data,
      barrier,
      databasePath: process.env.DATABASE_PATH,
      uploadDir: process.env.UPLOAD_DIR,
      dbPath: path.resolve("src/lib/db.ts"),
      loansPath: path.resolve("src/lib/loans.ts"),
      tsxRegister: require.resolve("tsx/cjs"),
    },
  }));
  const outcomes = workers.map((worker) => new Promise<Record<string, unknown>>((resolve, reject) => {
    let result: Record<string, unknown> | undefined;
    worker.on("message", (message) => {
      if (message?.type === "ready") return;
      result = message;
    });
    worker.on("error", reject);
    worker.on("exit", (code) => code === 0 && result ? resolve(result) : reject(new Error(`loan worker exit=${code}`)));
  }));
  await Promise.all(workers.map((worker) => new Promise<void>((resolve, reject) => {
    const ready = (message: { type?: string }) => {
      if (message.type === "ready") { worker.off("message", ready); resolve(); }
    };
    worker.on("message", ready);
    worker.on("error", reject);
  })));
  Atomics.store(new Int32Array(barrier), 0, 1);
  Atomics.notify(new Int32Array(barrier), 0, workers.length);
  return Promise.all(outcomes);
}

function createTestUser(basicSalary: number | null = 20_000) {
  userSequence += 1;
  return Number(conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, basic_salary, work_days_per_week, start_date)
     VALUES (?, 'Test', 'Borrower', ?, 'synthetic', 'STAFF', 1, ?, 5, '2020-01-01')`,
  ).run(`LOAN-${userSequence}`, `loan-${userSequence}@test.local`, basicSalary).lastInsertRowid);
}

function freshLoan(userId = createTestUser(), kind: "LOAN" | "SALARY_ADVANCE" = "LOAN", amount = 100, months = 1) {
  return createLoanRequest({ userId, kind, amount, months, reason: "Synthetic test request" });
}

function approve(id: number, actorId = adminId, overrides: Partial<{ amount: number; months: number; interestRate: number; firstDeduction: string; note: string }> = {}) {
  approveLoan(id, actorId, {
    amount: 100,
    months: 1,
    interestRate: 0,
    firstDeduction: businessToday(),
    note: "Synthetic approval",
    ...overrides,
  });
}

before(() => {
  conn.prepare(`INSERT INTO divisions (code, name) VALUES ('LOAN-TEST', 'Loan test')`).run();
  adminId = Number(conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, basic_salary, work_days_per_week, start_date)
     VALUES ('LOAN-ADMIN', 'Loan', 'Admin', 'loan-admin@test.local', 'synthetic', 'ADMIN', 1, 30_000, 5, '2020-01-01')`,
  ).run().lastInsertRowid);
});

after(() => {
  if (conn.open) conn.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("loan input and exact-cent rules", () => {
  it("requires finite cents, integer terms and valid request types within the limits", () => {
    const valid = { userId: 1, kind: "LOAN" as const, amount: 100.01, months: 36, reason: "Repair" };
    assert.deepEqual(validateLoan(valid), []);
    assert.ok(validateLoan({ ...valid, amount: 1_000_000.01 }).length > 0);
    assert.ok(validateLoan({ ...valid, amount: 1.001 }).some((error) => error.includes("whole cents")));
    assert.ok(validateLoan({ ...valid, amount: Number.POSITIVE_INFINITY }).length > 0);
    assert.ok(validateLoan({ ...valid, months: 1.5 }).length > 0);
    assert.ok(validateLoan({ ...valid, months: 37 }).length > 0);
    assert.ok(validateLoan({ ...valid, kind: "SALARY_ADVANCE", months: 2 }).length > 0);
    assert.throws(() => quote(100, 1.5, 0), /terms are invalid/);
    const q = quote(100.01, 3, 0);
    assert.equal(Math.round((q.instalment * 2 + q.finalInstalment) * 100), 10_001);
  });

  it("blocks approval without valid salary and enforces first deduction business date", () => {
    const noSalaryUser = createTestUser(0);
    assert.equal(checkAffordability(noSalaryUser, 0).affordable, false);
    const noSalary = freshLoan(noSalaryUser);
    assert.throws(() => approve(noSalary), /valid basic salary/);
    assert.equal(loanById(noSalary)?.status, "PENDING");

    const invalidDate = freshLoan();
    assert.throws(() => approve(invalidDate, adminId, { firstDeduction: "2025-02-30" }), /first deduction date/);
    assert.throws(() => approve(freshLoan(), adminId, { amount: 1_000_000.01 }), /approval terms/);
    assert.throws(() => approve(freshLoan(), adminId, { months: 1.5 }), /approval terms/);
    const pastDate = freshLoan();
    assert.throws(() => approve(pastDate, adminId, { firstDeduction: "2020-01-01" }), /cannot be before today/);
    assert.throws(() => approve(freshLoan(createTestUser(), "SALARY_ADVANCE"), adminId, { months: 2 }), /one deduction/);
    const ownRequestUser = createTestUser();
    assert.throws(() => approve(freshLoan(ownRequestUser), ownRequestUser), /own loan request/);
  });
});

describe("loan transaction and audit integrity", () => {
  it("rolls back a request when its audit insertion fails and prevents duplicate pending applications", () => {
    const applicantId = createTestUser();
    conn.exec(`CREATE TRIGGER fail_loan_request_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'LOAN_REQUESTED' BEGIN SELECT RAISE(ABORT, 'synthetic loan audit failure'); END`);
    try {
      assert.throws(() => freshLoan(applicantId), /synthetic loan audit failure/);
      assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM loans WHERE user_id = ?`).get(applicantId)?.n, 0);
    } finally {
      conn.exec(`DROP TRIGGER fail_loan_request_audit`);
    }
    const id = freshLoan(applicantId);
    assert.throws(() => freshLoan(applicantId), /still awaiting a decision/);
    assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM loans WHERE user_id = ?`).get(applicantId)?.n, 1);
    assert.match(loanById(id)!.reference, new RegExp(`^LN-${businessToday().slice(0, 4)}-\\d{4}$`));
  });

  it("rolls back approval, decline, cancellation and repayment when audit insertion fails", () => {
    const approveId = freshLoan();
    conn.exec(`CREATE TRIGGER fail_loan_approve_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'LOAN_APPROVED' BEGIN SELECT RAISE(ABORT, 'synthetic approval audit failure'); END`);
    try { assert.throws(() => approve(approveId), /synthetic approval audit failure/); }
    finally { conn.exec(`DROP TRIGGER fail_loan_approve_audit`); }
    assert.equal(loanById(approveId)?.status, "PENDING");
    assert.equal(repaymentsFor(approveId).length, 0);

    const declineId = freshLoan();
    conn.exec(`CREATE TRIGGER fail_loan_decline_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'LOAN_DECLINED' BEGIN SELECT RAISE(ABORT, 'synthetic decline audit failure'); END`);
    try { assert.throws(() => declineLoan(declineId, adminId, "Declined"), /synthetic decline audit failure/); }
    finally { conn.exec(`DROP TRIGGER fail_loan_decline_audit`); }
    assert.equal(loanById(declineId)?.status, "PENDING");

    const cancelId = freshLoan();
    conn.exec(`CREATE TRIGGER fail_loan_cancel_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'LOAN_CANCELLED' BEGIN SELECT RAISE(ABORT, 'synthetic cancel audit failure'); END`);
    try { assert.throws(() => cancelLoan(cancelId, adminId), /synthetic cancel audit failure/); }
    finally { conn.exec(`DROP TRIGGER fail_loan_cancel_audit`); }
    assert.equal(loanById(cancelId)?.status, "PENDING");

    const repayId = freshLoan();
    approve(repayId);
    const repayment = repaymentsFor(repayId)[0];
    conn.exec(`CREATE TRIGGER fail_loan_repay_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'LOAN_REPAYMENT' BEGIN SELECT RAISE(ABORT, 'synthetic repayment audit failure'); END`);
    try { assert.throws(() => recordRepayment(repayment.id, adminId, 25, "Payroll", "40eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1"), /synthetic repayment audit failure/); }
    finally { conn.exec(`DROP TRIGGER fail_loan_repay_audit`); }
    assert.equal(repaymentsFor(repayId)[0].amount_paid, 0);
    assert.equal(loanById(repayId)?.status, "ACTIVE");
  });

  it("uses the approved business date and writes month-end deductions that sum exactly", () => {
    const id = freshLoan(createTestUser(), "LOAN", 100.01, 3);
    approve(id, adminId, { amount: 100.01, months: 3, firstDeduction: businessToday() });
    const rows = repaymentsFor(id);
    assert.equal(rows.length, 3);
    assert.equal(Math.round(rows.reduce((sum, row) => sum + row.amount_due, 0) * 100), 10_001);
    const [year, month] = businessToday().split("-").map(Number);
    assert.equal(rows[0].due_date, new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
    assert.ok(rows.every((row) => row.due_date.slice(-2) === "28" || row.due_date.slice(-2) === "29" ||
      row.due_date.slice(-2) === "30" || row.due_date.slice(-2) === "31"));

    const defaultDateLoan = freshLoan(createTestUser(), "LOAN", 50, 1);
    approve(defaultDateLoan, adminId, { amount: 50, firstDeduction: "" });
    const [businessYear, businessMonth] = businessToday().split("-").map(Number);
    const expectedDefault = new Date(Date.UTC(businessYear, businessMonth + 1, 0)).toISOString().slice(0, 10);
    assert.equal(loanById(defaultDateLoan)?.first_deduction_date, expectedDefault);
    assert.equal(repaymentsFor(defaultDateLoan)[0].due_date, expectedDefault);
  });
});

describe("loan concurrency and replay protection", () => {
  it("serializes concurrent duplicate applications to one pending request", async () => {
    const input = { userId: createTestUser(), kind: "LOAN", amount: 250, months: 1, reason: "Concurrent application" };
    const results = await runWorkers([
      { operation: "create", input },
      { operation: "create", input },
    ]);
    assert.equal(results.filter((result) => result.ok === true).length, 1);
    assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM loans WHERE user_id = ? AND status = 'PENDING'`).get(input.userId)?.n, 1);
  });

  it("deduplicates concurrent and repeated repayment submissions and settles only at exact cents", async () => {
    const id = freshLoan(createTestUser(), "LOAN", 100.01, 1);
    approve(id, adminId, { amount: 100.01 });
    const repayment = repaymentsFor(id)[0];
    const operationId = "11eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1";
    const results = await runWorkers([
      { operation: "repay", repaymentId: repayment.id, actorId: adminId, amount: 40, operationId },
      { operation: "repay", repaymentId: repayment.id, actorId: adminId, amount: 40, operationId },
    ]);
    assert.equal(results.filter((result) => result.ok === true).length, 2);
    assert.equal(conn.prepare(`SELECT amount_paid FROM loan_repayments WHERE id = ?`).get(repayment.id)?.amount_paid, 40);
    assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'LOAN_REPAYMENT' AND entity_id = ?`).get(String(repayment.id))?.n, 1);
    assert.equal(recordRepayment(repayment.id, adminId, 40, "Replay", operationId).replayed, true);
    assert.throws(() => recordRepayment(repayment.id, adminId, 60.02, "Too much", "22eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1"), /cannot exceed/);
    recordRepayment(repayment.id, adminId, 60, "One cent remains", "33eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1");
    assert.equal(loanById(id)?.status, "ACTIVE");
    assert.equal(loanById(id)?.outstanding, 0.01);
    recordRepayment(repayment.id, adminId, 0.01, "Exact final cent", "34eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1");
    assert.equal(loanById(id)?.status, "SETTLED");
    assert.equal(loanById(id)?.outstanding, 0);
    assert.equal(conn.prepare(`SELECT amount_paid FROM loan_repayments WHERE id = ?`).get(repayment.id)?.amount_paid, 100.01);
  });

  it("does not accept repayment against a waived instalment", () => {
    const id = freshLoan(createTestUser(), "LOAN", 75, 1);
    approve(id, adminId, { amount: 75 });
    const repayment = repaymentsFor(id)[0];
    conn.prepare(`UPDATE loan_repayments SET status = 'WAIVED' WHERE id = ?`).run(repayment.id);
    assert.throws(() => recordRepayment(repayment.id, adminId, 1, "Must remain waived", "62eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1"), /already closed/);
    assert.equal(conn.prepare(`SELECT status, amount_paid FROM loan_repayments WHERE id = ?`).get(repayment.id)?.status, "WAIVED");
  });

  it("serializes distinct concurrent partial payments without losing cents", async () => {
    const id = freshLoan(createTestUser(), "LOAN", 100, 1);
    approve(id);
    const repayment = repaymentsFor(id)[0];
    const results = await runWorkers([
      { operation: "repay", repaymentId: repayment.id, actorId: adminId, amount: 20, operationId: "41eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1" },
      { operation: "repay", repaymentId: repayment.id, actorId: adminId, amount: 30, operationId: "51eb3ef1-ad34-4a1b-a6a6-c2b7cd71c9a1" },
    ]);
    assert.equal(results.filter((result) => result.ok === true).length, 2);
    assert.equal(conn.prepare(`SELECT amount_paid FROM loan_repayments WHERE id = ?`).get(repayment.id)?.amount_paid, 50);
    assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'LOAN_REPAYMENT' AND entity_id = ?`).get(String(repayment.id))?.n, 2);
  });

  it("permits only one concurrent approval or decline transition", async () => {
    const id = freshLoan(createTestUser());
    const results = await runWorkers([
      { operation: "approve", loanId: id, actorId: adminId, options: { amount: 100, months: 1, interestRate: 0, firstDeduction: businessToday(), note: "Approved" } },
      { operation: "decline", loanId: id, actorId: createTestUser() },
    ]);
    assert.equal(results.filter((result) => result.ok === true).length, 1);
    const current = loanById(id)!;
    assert.ok(current.status === "ACTIVE" || current.status === "DECLINED");
    assert.equal(repaymentsFor(id).length, current.status === "ACTIVE" ? 1 : 0);
    assert.equal(conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'loans' AND entity_id = ? AND action IN ('LOAN_APPROVED','LOAN_DECLINED')`).get(String(id))?.n, 1);
  });
});
