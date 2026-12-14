import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Worker } from "node:worker_threads";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-leave-integrity-"));
process.env.DATABASE_PATH = path.join(tempDir, "leave.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");

const { db } = await import("../src/lib/db");
const {
  approveLeaveRequest,
  balanceFor,
  cancelLeaveRequest,
  createLeaveRequest,
  declineLeaveRequest,
  nextExpiry,
  recordLeaveAdjustment,
  runMonthlyAccrual,
  staleDays,
} = await import("../src/lib/leave");
const { applyBalances } = await import("../src/lib/balance-import");
const { businessToday } = await import("../src/lib/date-utils");
const conn = db();
const require = createRequire(import.meta.url);

describe("Johannesburg business date", () => {
  it("uses the new Johannesburg date when UTC still shows the previous day", () => {
    const instant = new Date("2026-11-20T22:01:00.000Z");

    assert.equal(
      businessToday(instant),
      "2026-11-21"
    );
  });

  it("does not advance the business date before Johannesburg midnight", () => {
    const instant = new Date("2026-11-20T21:59:00.000Z");

    assert.equal(
      businessToday(instant),
      "2026-11-20"
    );
  });
});


before(() => {
  conn.prepare(`INSERT INTO divisions (code, name) VALUES ('LIT', 'Leave integrity tests')`).run();
  conn.prepare(
    `INSERT INTO leave_types
       (code, name, entitlement_days_5day, entitlement_days_6day,
        max_balance_5day, max_balance_6day, carry_over_months, allow_negative)
     VALUES ('ANNUAL', 'Annual leave', 15, 17, 30, 34, 24, 1)`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-STAFF', 'Synthetic', 'Staff', 'staff@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-MANAGER', 'Synthetic', 'Manager', 'manager@leave.test', 'x', 'MANAGER', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-SECOND', 'Synthetic', 'Second', 'second@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-THIRD', 'Synthetic', 'Third', 'third@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-FOURTH', 'Synthetic', 'Fourth', 'fourth@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-FIFTH', 'Synthetic', 'Fifth', 'fifth@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, start_date)
     VALUES ('LIT-SIXTH', 'Synthetic', 'Sixth', 'sixth@leave.test', 'x', 'STAFF', 1, '2020-01-01')`,
  ).run();
});

after(() => {
  conn.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function request(startDate: string, endDate = startDate, halfDayStart = false, userId = 1): number {
  return createLeaveRequest({
    userId,
    leaveTypeId: 1,
    startDate,
    endDate,
    halfDayStart,
    halfDayEnd: false,
    reason: "Synthetic regression fixture",
    handoverNotes: "",
    contactNumber: "",
  });
}

function addCredit(days: number, date: string, entryType: "OPENING" | "ACCRUAL" = "OPENING", userId = 1) {
  conn.prepare(
    `INSERT INTO leave_ledger
       (user_id, leave_type_id, entry_type, days, effective_date, period, description)
     VALUES (?, 1, ?, ?, ?, NULL, 'Synthetic credit')`,
  ).run(userId, entryType, days, date);
}

function runWorker<T>(
  workerSource: string,
  workerData: Record<string, unknown>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerSource, { eval: true, workerData });
    let result: unknown;
    let receivedResult = false;
    let workerError: Error | null = null;

    worker.on("message", (message: unknown) => {
      if (receivedResult) {
        workerError ??= new Error("Worker sent more than one result");
        return;
      }
      receivedResult = true;
      result = message;
    });
    worker.on("error", (error) => {
      workerError ??= error;
    });
    worker.once("exit", (code) => {
      if (workerError) {
        reject(workerError);
      } else if (code !== 0) {
        reject(new Error(`Worker exited with code ${code}`));
      } else if (!receivedResult) {
        reject(new Error("Worker exited without a result"));
      } else if (
        typeof result !== "object" ||
        result === null ||
        !("ok" in result)
      ) {
        reject(new Error("Worker returned an invalid result"));
      } else if (result.ok === false) {
        reject(new Error(String(result.error)));
      } else if (result.ok === true && "value" in result) {
        resolve(result.value as T);
      } else {
        reject(new Error("Worker returned an invalid result"));
      }
    });
  });
}

function concurrentCancel(requestId: number, userId: number): Promise<void> {
  const workerSource = `
    const { parentPort, workerData } = require('node:worker_threads');
    let connection;
    let result;
    try {
      process.geteuid = () => 1000;
      require(workerData.tsxRegister);
      process.env.DATABASE_PATH = workerData.databasePath;
      const { db } = require(workerData.dbModulePath);
      connection = db();
      const { cancelLeaveRequest } = require(workerData.leavePath);
      cancelLeaveRequest(workerData.requestId, workerData.userId, 'staff');
      result = { ok: true, value: null };
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      try {
        connection?.close();
      } catch (error) {
        result = {
          ok: false,
          error: "Failed to close worker database: " +
            (error instanceof Error ? error.message : String(error)),
        };
      }
    }
    parentPort.postMessage(result);
  `;

  return runWorker<void>(workerSource, {
    databasePath: process.env.DATABASE_PATH,
    dbModulePath: path.resolve("src/lib/db.ts"),
    leavePath: path.resolve("src/lib/leave.ts"),
    requestId,
    tsxRegister: require.resolve("tsx/cjs"),
    userId,
  });
}

function concurrentCreate(
  userId: number,
  startDate: string,
  endDate: string,
): Promise<string | null> {
  const workerSource = `
    const { parentPort, workerData } = require("node:worker_threads");
    let connection;
    let result;
    try {
      require(workerData.tsxRegister);
      process.env.DATABASE_PATH = workerData.databasePath;
      const { db } = require(workerData.dbModulePath);
      connection = db();
      const { createLeaveRequest } = require(workerData.leavePath);
      try {
        createLeaveRequest({
          userId: workerData.userId,
          leaveTypeId: 1,
          startDate: workerData.startDate,
          endDate: workerData.endDate,
          halfDayStart: false,
          halfDayEnd: false,
          reason: "Concurrent overlap regression test",
          handoverNotes: "",
          contactNumber: "",
        });
        result = { ok: true, value: null };
      } catch (error) {
        result = {
          ok: true,
          value: error instanceof Error ? error.message : String(error),
        };
      }
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      try {
        connection?.close();
      } catch (error) {
        result = {
          ok: false,
          error: "Failed to close worker database: " +
            (error instanceof Error ? error.message : String(error)),
        };
      }
    }
    parentPort.postMessage(result);
  `;

  return runWorker<string | null>(workerSource, {
    databasePath: process.env.DATABASE_PATH,
    dbModulePath: path.resolve("src/lib/db.ts"),
    leavePath: path.resolve("src/lib/leave.ts"),
    tsxRegister: require.resolve("tsx/cjs"),
    userId,
    startDate,
    endDate,
  });
}

describe("leave request overlap integrity", () => {
  it("rejects overlapping creation without inserting another request", () => {
    const staffId = 6;

    addCredit(10, "2098-01-31", "OPENING", staffId);

    const firstId = request(
      "2099-08-03",
      "2099-08-05",
      false,
      staffId,
    );

    const countBefore = (
      conn.prepare(
        `SELECT COUNT(*) AS n
         FROM leave_requests
         WHERE user_id = ?`,
      ).get(staffId) as { n: number }
    ).n;

    const balanceBefore = balanceFor(staffId, 1)!.balance;

    assert.throws(
      () => request("2099-08-04", "2099-08-06", false, staffId),
      /overlap leave request/,
    );

    const countAfter = (
      conn.prepare(
        `SELECT COUNT(*) AS n
         FROM leave_requests
         WHERE user_id = ?`,
      ).get(staffId) as { n: number }
    ).n;

    assert.equal(countAfter, countBefore);
    assert.equal(balanceFor(staffId, 1)!.balance, balanceBefore);

    assert.equal(
      (
        conn.prepare(
          `SELECT status FROM leave_requests WHERE id = ?`,
        ).get(firstId) as { status: string }
      ).status,
      "PENDING",
    );
  });

      it("serializes concurrent overlapping creation across SQLite connections", async () => {
    const staffId = (
  conn.prepare(
    `SELECT id FROM users WHERE employee_number = 'LIT-SIXTH'`,
  ).get() as { id: number }
).id;

    addCredit(10, "2098-01-31", "OPENING", staffId);

    const results = await Promise.all([
      concurrentCreate(staffId, "2099-10-05", "2099-10-07"),
      concurrentCreate(staffId, "2099-10-06", "2099-10-08"),
    ]);

    const successes = results.filter((result) => result === null);
    const failures = results.filter((result) => result !== null);

    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.match(failures[0]!, /overlap leave request/);

    const requestCount = (
      conn.prepare(
        `SELECT COUNT(*) AS n
         FROM leave_requests
         WHERE user_id = ?`,
      ).get(staffId) as { n: number }
    ).n;

    assert.equal(requestCount, 1);

    const ledgerCount = (
      conn.prepare(
        `SELECT COUNT(*) AS n
         FROM leave_ledger
         WHERE user_id = ? AND entry_type = 'TAKEN'`,
      ).get(staffId) as { n: number }
    ).n;

    assert.equal(ledgerCount, 0);
  });

  
  it("rejects overlapping legacy approvals without double deduction", () => {
    const staffId = 7;

    addCredit(10, "2098-01-31", "OPENING", staffId);

    const firstId = request(
      "2099-09-07",
      "2099-09-09",
      false,
      staffId,
    );

    // Simulate a legacy pending request that bypassed validation.
    const first = conn.prepare(
      `SELECT * FROM leave_requests WHERE id = ?`,
    ).get(firstId) as {
      reference: string;
      leave_type_id: number;
      working_days: number;
    };

    const secondReference = `LEGACY-OVERLAP-${firstId}`;

    const secondResult = conn.prepare(
      `INSERT INTO leave_requests
       (reference, user_id, leave_type_id, start_date, end_date,
        half_day_start, half_day_end, working_days, reason,
        handover_notes, contact_number, status)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, '', '', 'PENDING')`,
    ).run(
      secondReference,
      staffId,
      first.leave_type_id,
      "2099-09-08",
      "2099-09-10",
      first.working_days,
      "Synthetic legacy overlap",
    );

    const secondId = Number(secondResult.lastInsertRowid);

    const balanceBefore = balanceFor(staffId, 1)!.balance;

    approveLeaveRequest(firstId, 2, "Approved first request");

    const balanceAfterFirst = balanceFor(staffId, 1)!.balance;

    assert.ok(
      balanceAfterFirst < balanceBefore,
      "The first approval must deduct leave",
    );

    assert.throws(
      () => approveLeaveRequest(secondId, 2, "Attempted second approval"),
      /overlaps approved leave/,
    );

    assert.equal(
      (
        conn.prepare(
          `SELECT status FROM leave_requests WHERE id = ?`,
        ).get(secondId) as { status: string }
      ).status,
      "PENDING",
    );

    assert.equal(balanceFor(staffId, 1)!.balance, balanceAfterFirst);

    const secondLedgerCount = (
      conn.prepare(
        `SELECT COUNT(*) AS n
         FROM leave_ledger
         WHERE leave_request_id = ?`,
      ).get(secondId) as { n: number }
    ).n;

    assert.equal(secondLedgerCount, 0);
  });

});

describe("leave ledger and attendance integrity", () => {
  it("withdraws pending requests without a deduction and keeps decline terminal", () => {
    const pending = request("2099-04-06");
    assert.throws(() => cancelLeaveRequest(pending, 3, "staff"), /own leave request/);
    assert.throws(() => cancelLeaveRequest(pending, 3, "manager"), /Only a manager/);
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(pending) as { status: string }).status, "PENDING");
    cancelLeaveRequest(pending, 1, "staff");
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(pending) as { status: string }).status, "CANCELLED");
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger WHERE leave_request_id = ?`).get(pending) as { n: number }).n, 0);

    const declined = request("2099-04-07");
    declineLeaveRequest(declined, 2, "Not approved");
    assert.throws(() => cancelLeaveRequest(declined, 2, "manager"), /declined/);
  });

  it("retains the TAKEN row and restores the original credit dates exactly once", () => {
    addCredit(4, "2024-01-31");
    addCredit(2, "2025-03-31", "ACCRUAL");
    const before = balanceFor(1, 1)!.balance;
    const id = request("2099-04-06");
    approveLeaveRequest(id, 2, "Approved");
    assert.equal(balanceFor(1, 1)!.balance, before - 1);

    cancelLeaveRequest(id, 1, "staff");
    cancelLeaveRequest(id, 1, "staff");
    assert.equal(balanceFor(1, 1)!.balance, before);
    assert.deepEqual(nextExpiry(1, 1, 24), { days: 4, on: "2026-01-31" });
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger WHERE leave_request_id = ? AND entry_type = 'TAKEN'`).get(id) as { n: number }).n, 1);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger_reversals r JOIN leave_ledger l ON l.id = r.reversal_ledger_id WHERE l.leave_request_id = ?`).get(id) as { n: number }).n, 1);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ? AND action = 'LEAVE_CANCELLED'`).get(String(id)) as { n: number }).n, 1);
  });

  it("reverses the credit lots used by this request when several accrual periods exist", () => {
    const staffId = 5;
    addCredit(4, "2024-01-31", "OPENING", staffId);
    addCredit(4, "2024-02-29", "ACCRUAL", staffId);
    const first = request("2099-07-06", "2099-07-09", false, staffId);
    const second = request("2099-07-13", "2099-07-14", false, staffId);
    approveLeaveRequest(first, 2, "First lot consumed");
    approveLeaveRequest(second, 2, "Second lot consumed");

    cancelLeaveRequest(second, staffId, "staff");

    assert.equal(balanceFor(staffId, 1)!.balance, 4);
    assert.deepEqual(nextExpiry(staffId, 1, 24), { days: 4, on: "2026-02-28" });
    const secondAllocation = conn
      .prepare(
        `SELECT credit.effective_date FROM leave_ledger_allocations a
         JOIN leave_ledger credit ON credit.id = a.credit_ledger_id
         JOIN leave_ledger debit ON debit.id = a.debit_ledger_id
         WHERE debit.leave_request_id = ?`,
      )
      .get(second) as { effective_date: string };
    assert.equal(secondAllocation.effective_date, "2024-02-29");
  });

  it("restores the taken lot at its original expiry and lets later accrual forfeit it once", () => {
    const staffId = 3;
    addCredit(10, "2024-01-31", "OPENING", staffId);
    const id = request("2099-04-06", "2099-04-10", false, staffId);
    approveLeaveRequest(id, 2, "Five working days");
    conn.prepare(
      `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
       VALUES (?, 1, 'FORFEIT', -5, '2026-01-31', 'Synthetic expiry of the other five days')`,
    ).run(staffId);
    assert.equal(balanceFor(staffId, 1)!.balance, 0);

    cancelLeaveRequest(id, staffId, "staff");
    assert.equal(balanceFor(staffId, 1)!.balance, 5);
    assert.equal(staleDays(staffId, 1, "2024-01-31"), 5);
    assert.deepEqual(nextExpiry(staffId, 1, 24), { days: 5, on: "2026-01-31" });

    runMonthlyAccrual(2026, 11, 2);
    assert.equal(balanceFor(staffId, 1)!.balance, 1.25, "the stale restored lot expires and only the new accrual remains");
  });

  it("applies the same half-day reversal and supports a negative balance", () => {
    conn.prepare(
      `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
       VALUES (1, 1, 'ADJUSTMENT', -100, '2026-01-01', 'Synthetic negative-balance fixture')`,
    ).run();
    const before = balanceFor(1, 1)!.balance;
    const half = request("2099-04-08", "2099-04-08", true);
    approveLeaveRequest(half, 2, "Half day");
    assert.equal(balanceFor(1, 1)!.balance, before - 0.5);
    cancelLeaveRequest(half, 1, "staff");
    assert.equal(balanceFor(1, 1)!.balance, before);
    assert.ok(before < 0, "the synthetic account is below zero before this request");
  });

  it("allocates manual deductions to the oldest dated credit", () => {
    const staffId = 7;
    addCredit(3, "2024-01-31", "OPENING", staffId);
    addCredit(2, "2025-02-28", "ACCRUAL", staffId);
    const before = balanceFor(staffId, 1)!.balance;
    recordLeaveAdjustment(staffId, 1, -2, "Synthetic HR correction", 2);
    assert.equal(balanceFor(staffId, 1)!.balance, before - 2);
    assert.deepEqual(nextExpiry(staffId, 1, 24), { days: 1, on: "2026-01-31" });
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger_allocation_batches b JOIN leave_ledger l ON l.id = b.debit_ledger_id WHERE l.user_id = ? AND l.entry_type = 'ADJUSTMENT'`).get(staffId) as { n: number }).n, 1);
    assert.throws(
      () => applyBalances(
        [{ employee_number: "LIT-SIXTH", annual_days: "4" }],
        2,
        { asAt: "2023-12-31", replace: true },
      ),
      /already been used by leave or expiry entries/,
    );
    assert.equal(balanceFor(staffId, 1)!.balance, before - 2, "replacement failure preserves the existing ledger");
  });

it("enforces approved leave withdrawal at Johannesburg midnight", () => {
  // These are the same leave start date, viewed at two different instants.
  const beforeMidnight = new Date("2026-11-20T21:59:00.000Z");
  const afterMidnight = new Date("2026-11-20T22:01:00.000Z");
  const leaveStart = "2026-11-21";

  assert.equal(businessToday(beforeMidnight), "2026-11-20");
  assert.equal(businessToday(afterMidnight), "2026-11-21");

  // Saturday is not a working day for this synthetic five-day employee,
  // so include Monday to make this a valid leave request.
  const id = request(leaveStart, "2026-11-23");

  addCredit(3, "2026-10-31");
  approveLeaveRequest(id, 2, "Approved");

  const status = () =>
    (
      conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`)
        .get(id) as { status: string }
    ).status;

  const ledger = () =>
    conn.prepare(
      `SELECT * FROM leave_ledger WHERE leave_request_id = ? ORDER BY id`
    ).all(id);

  const attendance = () =>
    conn.prepare(
      `SELECT * FROM attendance WHERE user_id = 1 AND work_date BETWEEN ? AND ? ORDER BY work_date`
    ).all(leaveStart, "2026-11-23");

  const balanceBefore = balanceFor(1, 1)!.balance;
  const ledgerBefore = ledger();
  const attendanceBefore = attendance();

  // At 00:01 Johannesburg time, the leave start date has begun.
  // Staff withdrawal must fail without modifying the database.
  assert.throws(
    () => cancelLeaveRequest(id, 1, "staff", afterMidnight),
    /can no longer be withdrawn/
  );

  assert.equal(status(), "APPROVED");
  assert.equal(balanceFor(1, 1)!.balance, balanceBefore);
  assert.deepEqual(ledger(), ledgerBefore);
  assert.deepEqual(attendance(), attendanceBefore);

  // At 23:59 Johannesburg time on the previous day,
  // withdrawal is still permitted.
  cancelLeaveRequest(id, 1, "staff", beforeMidnight);

  assert.equal(status(), "CANCELLED");
  assert.equal(balanceFor(1, 1)!.balance, balanceBefore + 1);

  // A manager uses the separate authority path.
  // Existing tests cover manager cancellation of an old approval.
});

  it("rejects ineligible staff withdrawal atomically but allows manager cancellation", () => {
    addCredit(3, "2024-02-29");
    const past = request("2020-09-07");
    approveLeaveRequest(past, 2, "Approved");
    assert.throws(() => cancelLeaveRequest(past, 1, "staff"), /can no longer be withdrawn/);
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(past) as { status: string }).status, "APPROVED");
    cancelLeaveRequest(past, 2, "manager");
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(past) as { status: string }).status, "CANCELLED");
  });

  it("restores the complete pre-existing attendance row, including clock and location fields", () => {
    const workDate = "2099-05-04";
    conn.prepare(
      `INSERT INTO attendance
         (user_id, work_date, status, clock_in, clock_out, hours_worked, notes, source,
          clock_in_lat, clock_in_lng, clock_in_accuracy, clock_in_distance,
          clock_in_in_fence, location_flag_note, marked_by)
       VALUES (1, ?, 'PRESENT', '08:01', '17:02', 9.02, 'Original notes', 'ADMIN',
               -26.2, 28.0, 7.5, 20, 1, 'Original location note', 2)`,
    ).run(workDate);
    const before = conn.prepare(`SELECT * FROM attendance WHERE user_id = 1 AND work_date = ?`).get(workDate);
    const id = request(workDate);
    approveLeaveRequest(id, 2, "Approved");
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = 1 AND work_date = ?`).get(workDate) as { status: string }).status, "LEAVE");
    cancelLeaveRequest(id, 1, "staff");
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = 1 AND work_date = ?`).get(workDate), before);
  });

  it("removes only unchanged leave-created attendance and preserves later HR edits", () => {
    const createdDate = "2099-05-05";
    const created = request(createdDate);
    approveLeaveRequest(created, 2, "Approved");
    cancelLeaveRequest(created, 1, "staff");
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM attendance WHERE user_id = 1 AND work_date = ?`).get(createdDate) as { n: number }).n, 0);

    const editedDate = "2099-05-06";
    const edited = request(editedDate);
    approveLeaveRequest(edited, 2, "Approved");
    conn.prepare(`UPDATE attendance SET notes = 'Later HR correction', source = 'ADMIN' WHERE user_id = 1 AND work_date = ?`).run(editedDate);
    cancelLeaveRequest(edited, 1, "staff");
    assert.equal((conn.prepare(`SELECT notes FROM attendance WHERE user_id = 1 AND work_date = ?`).get(editedDate) as { notes: string }).notes, "Later HR correction");
  });

  it("keeps attendance untouched for legacy approvals with no saved snapshot", () => {
    addCredit(150, "2024-03-31");
    const id = request("2099-05-07");
    approveLeaveRequest(id, 2, "Approved");
    conn.prepare(`DELETE FROM leave_attendance_snapshots WHERE leave_request_id = ?`).run(id);
    cancelLeaveRequest(id, 1, "staff");
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = 1 AND work_date = '2099-05-07'`).get() as { status: string }).status, "LEAVE");
    assert.ok(staleDays(1, 1, "2024-03-31") > 0, "the restored amount retains its old credit date");
  });

  it("refuses to guess the expiry lot for a legacy TAKEN entry without allocation history", () => {
    addCredit(2, "2024-06-30");
    const id = request("2099-05-11");
    approveLeaveRequest(id, 2, "Approved");
    conn.prepare(
      `DELETE FROM leave_ledger_allocation_batches
       WHERE debit_ledger_id IN (SELECT id FROM leave_ledger WHERE leave_request_id = ? AND entry_type = 'TAKEN')`,
    ).run(id);
    const balanceBefore = balanceFor(1, 1)!.balance;

    assert.throws(() => cancelLeaveRequest(id, 1, "staff"), /predates credit-allocation history/);
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(id) as { status: string }).status, "APPROVED");
    assert.equal(balanceFor(1, 1)!.balance, balanceBefore);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger_reversals r JOIN leave_ledger l ON l.id = r.reversal_ledger_id WHERE l.leave_request_id = ?`).get(id) as { n: number }).n, 0);
  });

  it("rolls back status and reversal if the cancellation audit insert fails", () => {
    addCredit(1, "2024-04-30");
    const id = request("2099-05-08");
    approveLeaveRequest(id, 2, "Approved");
    conn.exec(`CREATE TRIGGER fail_leave_cancel_audit BEFORE INSERT ON audit_log
               WHEN NEW.action = 'LEAVE_CANCELLED' BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END`);
    assert.throws(() => cancelLeaveRequest(id, 1, "staff"), /synthetic audit failure/);
    conn.exec(`DROP TRIGGER fail_leave_cancel_audit`);
    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(id) as { status: string }).status, "APPROVED");
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger_reversals r JOIN leave_ledger l ON l.id = r.reversal_ledger_id WHERE l.leave_request_id = ?`).get(id) as { n: number }).n, 0);
  });

  it("serializes concurrent staff withdrawal from independent SQLite connections", async () => {
    const staffId = 4;
    addCredit(2, "2024-05-31", "OPENING", staffId);
    const id = request("2099-06-01", "2099-06-01", false, staffId);
    approveLeaveRequest(id, 2, "Approved");

    await Promise.all([concurrentCancel(id, staffId), concurrentCancel(id, staffId)]);

    assert.equal((conn.prepare(`SELECT status FROM leave_requests WHERE id = ?`).get(id) as { status: string }).status, "CANCELLED");
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM leave_ledger_reversals r JOIN leave_ledger l ON l.id = r.reversal_ledger_id WHERE l.leave_request_id = ?`).get(id) as { n: number }).n, 1);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ? AND action = 'LEAVE_CANCELLED'`).get(String(id)) as { n: number }).n, 1);
  });
});
