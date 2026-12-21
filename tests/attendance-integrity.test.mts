import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-attendance-integrity-"));
process.env.DATABASE_PATH = path.join(tempDir, "attendance.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");

const { db } = await import("../src/lib/db");
const { clockIn, clockOut, isSelfServiceAttendanceAction, markRemainingAbsent, setAttendance, unmarkedStaff } = await import("../src/lib/attendance");
const { businessDateTime, businessToday, calendarDateOrBusinessToday, isCalendarDate } = await import("../src/lib/dates");
const { currentMonthRange } = await import("../src/lib/attendance");
const { runBulkAbsenceAction } = await import("../src/app/admin/attendance/bulk-absence-state");
const { isCurrentBulkAbsenceFeedback } = await import("../src/app/admin/attendance/bulk-absence-feedback");
const conn = db();
const require = createRequire(import.meta.url);


class AttendanceWorker {
  readonly worker: Worker;
  readonly exit: Promise<number>;
  private messages: unknown[] = [];
  private waiters: Array<{ resolve: (value: unknown) => void; reject: (error: Error) => void }> = [];
  private failure: Error | null = null;

  constructor(source: string, workerData: Record<string, unknown>, private readonly barrier?: SharedArrayBuffer) {
    this.worker = new Worker(source, { eval: true, workerData });
    this.exit = new Promise((resolve) => {
      this.worker.on("message", (message: unknown) => {
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(message);
        else this.messages.push(message);
      });
      this.worker.on("error", (error) => {
        this.failure = error;
        for (const waiter of this.waiters.splice(0)) waiter.reject(error);
      });
      this.worker.on("exit", (code) => {
        if (code !== 0 && !this.failure) this.failure = new Error(`Attendance worker exited ${code}`);
        for (const waiter of this.waiters.splice(0)) waiter.reject(this.failure ?? new Error("Attendance worker exited early"));
        resolve(code);
      });
    });
  }

  async message(type: string, timeoutMs = 10_000): Promise<Record<string, unknown>> {
    const index = this.messages.findIndex((value) => typeof value === "object" && value !== null && "type" in value && value.type === type);
    const value = index >= 0 ? this.messages.splice(index, 1)[0] : await new Promise<unknown>((resolve, reject) => {
      if (this.failure) return reject(this.failure);
      const waiter = { resolve, reject };
      this.waiters.push(waiter);
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((pending) => pending !== waiter);
        reject(new Error(`Timed out waiting for attendance worker message: ${type}`));
      }, timeoutMs);
      waiter.resolve = (message) => { clearTimeout(timer); resolve(message); };
      waiter.reject = (error) => { clearTimeout(timer); reject(error); };
    });
    if (typeof value !== "object" || value === null || !("type" in value) || value.type !== type) {
      throw new Error(`Attendance worker returned an invalid ${type} message`);
    }
    if (value.ok === false) throw new Error(String(value.error));
    return value as Record<string, unknown>;
  }

  async waitForExit(timeoutMs = 10_000): Promise<number> {
    let timer: ReturnType<typeof setTimeout>;
    try {
      return await Promise.race([
        this.exit,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Timed out waiting for attendance worker exit")), timeoutMs); }),
      ]);
    } finally {
      clearTimeout(timer!);
    }
  }

  async cleanup(): Promise<void> {
    if (this.barrier) {
      const start = new Int32Array(this.barrier);
      Atomics.store(start, 0, 1);
      Atomics.notify(start, 0);
    }
    this.worker.postMessage("abort");
    let timer: ReturnType<typeof setTimeout>;
    const exited = await Promise.race([
      this.exit.then(() => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 10_000); }),
    ]);
    clearTimeout(timer!);
    if (!exited) {
      const terminatedCode = await this.worker.terminate();
      assert.equal(await this.waitForExit(), terminatedCode);
    }
  }
}

const attendanceWorkerSource = `
  const { parentPort, workerData } = require('node:worker_threads');
  require(workerData.tsxRegister);
  process.env.DATABASE_PATH = workerData.databasePath;
  process.env.UPLOAD_DIR = workerData.uploadDir;
  const { db } = require(workerData.dbModulePath);
  let connection;
  let transactionOpen = false;
  let outcome;
  (async () => {
  try {
    connection = db();
    if (workerData.mode === 'lock') {
      connection.exec('BEGIN IMMEDIATE');
      transactionOpen = true;
      connection.prepare("INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by) VALUES (?, ?, 'PRESENT', '08:30', 'Concurrent clock-in', 'SELF', ?)").run(workerData.userId, workerData.workDate, workerData.userId);
      parentPort.postMessage({ type: 'locked', ok: true });
      const command = await new Promise((resolve) => parentPort.once('message', resolve));
      if (command !== 'commit') throw new Error('Worker transaction aborted');
      connection.exec('COMMIT');
      transactionOpen = false;
      outcome = { type: 'result', ok: true };
    } else {
      const { markRemainingAbsent } = require(workerData.attendancePath);
      if (workerData.barrier) {
        parentPort.postMessage({ type: 'ready', ok: true });
        const barrier = new Int32Array(workerData.barrier);
        while (Atomics.load(barrier, 0) === 0) Atomics.wait(barrier, 0, 0);
      } else {
        parentPort.postMessage({ type: 'started', ok: true });
      }
      if (workerData.mode === 'clock-in') {
        const { clockIn } = require(workerData.attendancePath);
        const value = clockIn(workerData.userId, workerData.status, null, workerData.notes);
        outcome = { type: 'result', ok: true, value, status: workerData.status, notes: workerData.notes };
      } else if (workerData.mode === 'clock-out') {
        const { clockOut } = require(workerData.attendancePath);
        const value = clockOut(workerData.userId, null, new Date(workerData.now));
        outcome = { type: 'result', ok: true, value, now: workerData.now };
      } else {
        const value = markRemainingAbsent(workerData.adminId, workerData.workDate, [workerData.userId]);
        outcome = { type: 'result', ok: true, value };
      }
    }
  } catch (error) {
    if (transactionOpen) {
      try { connection.exec('ROLLBACK'); } catch {}
      transactionOpen = false;
    }
    outcome = { type: 'result', ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    try { connection?.close(); }
    catch (error) { outcome = { type: 'result', ok: false, error: 'Failed to close worker database: ' + (error instanceof Error ? error.message : String(error)) }; }
  }
  parentPort.postMessage(outcome);
  })();
`;

function attendanceWorker(
  mode: "lock" | "bulk" | "clock-in" | "clock-out",
  userId: number,
  workDate: string,
  adminId = managerId,
  options: { barrier?: SharedArrayBuffer; status?: "PRESENT" | "REMOTE"; notes?: string; now?: string } = {},
): AttendanceWorker {
  return new AttendanceWorker(attendanceWorkerSource, {
    mode,
    databasePath: process.env.DATABASE_PATH,
    uploadDir: process.env.UPLOAD_DIR,
    dbModulePath: path.resolve("src/lib/db.ts"),
    attendancePath: path.resolve("src/lib/attendance.ts"),
    tsxRegister: require.resolve("tsx/cjs"),
    adminId,
    userId,
    workDate,
    barrier: options.barrier,
    status: options.status ?? "PRESENT",
    notes: options.notes ?? "worker clock-in",
    now: options.now,
  }, options.barrier);
}

async function startAttendanceWorkersTogether(barrier: SharedArrayBuffer, workers: AttendanceWorker[]) {
  await Promise.all(workers.map((worker) => worker.message("ready")));
  const start = new Int32Array(barrier);
  Atomics.store(start, 0, 1);
  Atomics.notify(start, 0, workers.length);
}

function addUser(number: string, role = "STAFF") {
  conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, basic_salary, start_date)
     VALUES (?, ?, 'Test', ?, 'hash', ?, 1, 1000, '2020-01-01')`,
  ).run(number, number, `${number}@test.local`, role);
  return (conn.prepare(`SELECT id FROM users WHERE employee_number = ?`).get(number) as { id: number }).id;
}

function withTrigger(name: string, definition: string, run: () => void) {
  conn.exec(`CREATE TRIGGER ${name} ${definition}`);
  try {
    run();
  } finally {
    conn.exec(`DROP TRIGGER IF EXISTS ${name}`);
  }
}

let staffId: number;
let managerId: number;

before(() => {
  conn.prepare(`INSERT INTO divisions (code, name) VALUES ('TST', 'Test')`).run();
  conn.prepare(`INSERT INTO leave_types (code, name) VALUES ('ANNUAL', 'Annual leave')`).run();
  staffId = addUser("ATT-001");
  managerId = addUser("ATT-002", "ADMIN");
});

after(() => {
  conn.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("attendance integrity", () => {
  it("accepts only the self-service statuses offered by the clock card", () => {
    assert.equal(clockIn(staffId, "REMOTE", null, "home").ok, true);
    const presentId = addUser("ATT-PRESENT");
    assert.equal(clockIn(presentId, "PRESENT", null, "").ok, true);
    const absentId = addUser("ATT-ABSENT");
    assert.equal(clockIn(absentId, "ABSENT", null, "").ok, true);
  });

  it("rejects missing, malformed, and escalated self-service statuses without writing", () => {
    const id = addUser("ATT-INVALID");
    for (const status of [undefined, "LEAVE", "PUBLIC_HOLIDAY", "SICK", "present", "", 7]) {
      const beforeRows = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).all(id, businessToday());
      const result = clockIn(id, status as never, null, "attack");
      assert.equal(result.ok, false);
      assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).all(id, businessToday()), beforeRows);
    }
  });

  it("accepts only clock-card actions and real calendar dates", () => {
    assert.equal(isSelfServiceAttendanceAction(null), true); // Clock-in buttons submit status without an action field.
    assert.equal(isSelfServiceAttendanceAction("clock-in"), true);
    assert.equal(isSelfServiceAttendanceAction("clock-out"), true);
    for (const action of ["", "anything", 7, new File(["clock-out"], "action")]) {
      assert.equal(isSelfServiceAttendanceAction(action), false);
    }
    assert.equal(isCalendarDate("2024-02-29"), true);
    for (const date of ["2025-02-29", "2026-04-31", "2099-13-01", "2026-01-01x", null]) {
      assert.equal(isCalendarDate(date), false);
    }
  });

  it("uses Johannesburg time across midnight, month-end, and year-end boundaries", () => {
    const cases = [
      {
        instant: "2026-01-31T21:59:00.000Z",
        dateTime: { date: "2026-01-31", time: "23:59" },
        month: { from: "2026-01-01", to: "2026-01-31" },
      },
      {
        instant: "2026-01-31T22:00:00.000Z",
        dateTime: { date: "2026-02-01", time: "00:00" },
        month: { from: "2026-02-01", to: "2026-02-01" },
      },
      {
        instant: "2026-12-31T21:59:00.000Z",
        dateTime: { date: "2026-12-31", time: "23:59" },
        month: { from: "2026-12-01", to: "2026-12-31" },
      },
      {
        instant: "2026-12-31T22:00:00.000Z",
        dateTime: { date: "2027-01-01", time: "00:00" },
        month: { from: "2027-01-01", to: "2027-01-01" },
      },
    ];

    for (const testCase of cases) {
      const instant = new Date(testCase.instant);
      assert.deepEqual(businessDateTime(instant), testCase.dateTime);
      assert.deepEqual(currentMonthRange(instant), testCase.month);
    }
    assert.equal(calendarDateOrBusinessToday(undefined, new Date(cases[2].instant)), "2026-12-31");
    assert.equal(calendarDateOrBusinessToday("2025-02-14", new Date(cases[2].instant)), "2025-02-14");
    assert.equal(calendarDateOrBusinessToday("2026-02-30", new Date(cases[2].instant)), "2026-12-31");
  });

  it("returns identical Johannesburg attendance dates and month ranges under process timezones", () => {
    const script = [
      "const { businessDateTime } = require('./src/lib/date-utils.ts');",
      "const { currentMonthRange, clockIn } = require('./src/lib/attendance.ts');",
      "const { db } = require('./src/lib/db.ts');",
      "const connection = db();",
      "connection.prepare(\"INSERT INTO divisions (code, name) VALUES ('TZT', 'Timezone Test')\").run();",
      "const addUser = (index) => { const employee = 'TZ-' + index; connection.prepare(\"INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, division_id, basic_salary, start_date) VALUES (?, 'Timezone', 'Test', ?, 'hash', 'STAFF', 1, 1000, '2020-01-01')\").run(employee, employee + '@timezone.test'); return connection.prepare('SELECT id FROM users WHERE employee_number = ?').get(employee).id; };",
      "const instants = ['2026-01-31T21:59:00.000Z', '2026-01-31T22:00:00.000Z', '2026-12-31T21:59:00.000Z', '2026-12-31T22:00:00.000Z'];",
      "const result = instants.map((value, index) => { const now = new Date(value); const id = addUser(index); const outcome = clockIn(id, 'PRESENT', null, 'timezone fixture', now); return { ok: outcome.ok, ...businessDateTime(now), range: currentMonthRange(now), attendance: connection.prepare('SELECT work_date, status, clock_in, notes FROM attendance WHERE user_id = ?').get(id), audit: connection.prepare(\"SELECT entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED'\").get(id) }; });",
      "process.stdout.write(JSON.stringify(result)); connection.close();",
    ].join(" ");
    const timeZones = ["UTC", "Africa/Johannesburg", "America/New_York"];
    const outputs = timeZones.map((timeZone) => {
      const isolatedDb = path.join(tempDir, `timezone-${timeZone.replaceAll("/", "-")}.db`);
      const result = spawnSync(process.execPath, ["-r", require.resolve("tsx/cjs"), "-e", script], {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: 20_000,
        windowsHide: true,
        env: {
          ...process.env,
          TZ: timeZone,
          DATABASE_PATH: isolatedDb,
          UPLOAD_DIR: path.join(tempDir, `timezone-${timeZone.replaceAll("/", "-")}-uploads`),
          DEMO_MODE: "0",
        },
      });
      assert.equal(result.status, 0, `${timeZone} subprocess failed: ${result.stderr}`);
      return result.stdout;
    });

    assert.equal(outputs[1], outputs[0]);
    assert.equal(outputs[2], outputs[0]);
    assert.deepEqual(JSON.parse(outputs[0]!), [
      {
        ok: true, date: "2026-01-31", time: "23:59", range: { from: "2026-01-01", to: "2026-01-31" },
        attendance: { work_date: "2026-01-31", status: "PRESENT", clock_in: "23:59", notes: "timezone fixture" },
        audit: { entity_id: "2026-01-31", detail: "PRESENT" },
      },
      {
        ok: true, date: "2026-02-01", time: "00:00", range: { from: "2026-02-01", to: "2026-02-01" },
        attendance: { work_date: "2026-02-01", status: "PRESENT", clock_in: "00:00", notes: "timezone fixture" },
        audit: { entity_id: "2026-02-01", detail: "PRESENT" },
      },
      {
        ok: true, date: "2026-12-31", time: "23:59", range: { from: "2026-12-01", to: "2026-12-31" },
        attendance: { work_date: "2026-12-31", status: "PRESENT", clock_in: "23:59", notes: "timezone fixture" },
        audit: { entity_id: "2026-12-31", detail: "PRESENT" },
      },
      {
        ok: true, date: "2027-01-01", time: "00:00", range: { from: "2027-01-01", to: "2027-01-01" },
        attendance: { work_date: "2027-01-01", status: "PRESENT", clock_in: "00:00", notes: "timezone fixture" },
        audit: { entity_id: "2027-01-01", detail: "PRESENT" },
      },
    ]);
  });

  it("stores clock date, clock time, and audit date from one Johannesburg instant", () => {
    const beforeMidnightId = addUser("ATT-JHB-BEFORE-MIDNIGHT");
    const beforeInstant = new Date("2026-12-31T21:59:00.000Z");
    assert.equal(clockIn(beforeMidnightId, "PRESENT", null, "before local midnight", beforeInstant).ok, true);
    assert.deepEqual(conn.prepare(`SELECT work_date, clock_in FROM attendance WHERE user_id = ?`)
      .get(beforeMidnightId), { work_date: "2026-12-31", clock_in: "23:59" });
    assert.deepEqual(conn.prepare(
      `SELECT entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED'`,
    ).get(beforeMidnightId), { entity_id: "2026-12-31", detail: "PRESENT" });

    const afterMidnightId = addUser("ATT-JHB-AFTER-MIDNIGHT");
    const afterInstant = new Date("2026-12-31T22:00:00.000Z");
    assert.equal(clockIn(afterMidnightId, "PRESENT", null, "after local midnight", afterInstant).ok, true);
    assert.deepEqual(conn.prepare(`SELECT work_date, clock_in FROM attendance WHERE user_id = ?`)
      .get(afterMidnightId), { work_date: "2027-01-01", clock_in: "00:00" });
    assert.deepEqual(conn.prepare(
      `SELECT entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED'`,
    ).get(afterMidnightId), { entity_id: "2027-01-01", detail: "PRESENT" });

    const clockOutInstant = new Date("2027-01-01T06:07:00.000Z");
    assert.equal(clockOut(afterMidnightId, null, clockOutInstant).ok, true);
    assert.deepEqual(conn.prepare(`SELECT work_date, clock_in, clock_out FROM attendance WHERE user_id = ?`)
      .get(afterMidnightId), { work_date: "2027-01-01", clock_in: "00:00", clock_out: "08:07" });
    assert.deepEqual(conn.prepare(
      `SELECT entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT'`,
    ).get(afterMidnightId), { entity_id: "2027-01-01", detail: "08:07" });
  });

  it("uses the register business date for bulk absence and preserves explicit HR dates", () => {
    const instant = new Date("2026-12-31T21:59:00.000Z");
    const registerDate = calendarDateOrBusinessToday(undefined, instant);
    assert.equal(registerDate, "2026-12-31");
    const absentId = addUser("ATT-JHB-BULK-DATE");
    const result = markRemainingAbsent(managerId, registerDate, [absentId]);
    assert.deepEqual(result, { updated: 1, skipped: 0 });
    assert.deepEqual(conn.prepare(`SELECT work_date, status FROM attendance WHERE user_id = ?`)
      .get(absentId), { work_date: registerDate, status: "ABSENT" });
    assert.deepEqual(conn.prepare(
      `SELECT entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = ?`,
    ).get(managerId, registerDate), { entity_id: registerDate, detail: "1 marked absent" });

    const correctionId = addUser("ATT-JHB-EXPLICIT-HR-DATE");
    const selectedDate = "2025-02-14";
    setAttendance(managerId, correctionId, selectedDate, "REMOTE", "08:00", "16:00", "Explicit HR date");
    assert.deepEqual(conn.prepare(`SELECT work_date, status FROM attendance WHERE user_id = ?`)
      .get(correctionId), { work_date: selectedDate, status: "REMOTE" });
    assert.equal(calendarDateOrBusinessToday(selectedDate, instant), selectedDate);
  });

  it("keeps HR corrections functional and protects approved attendance from bulk marking", () => {
    const date = "2099-01-05";
    setAttendance(managerId, staffId, date, "REMOTE", "08:00", "16:00", "Corrected by HR");
    const before = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date);
    const result = markRemainingAbsent(managerId, date, [staffId]);
    assert.deepEqual(result, { updated: 0, skipped: 1 });
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date), before);
  });

  it("rejects invalid HR corrections without changing attendance or audit records", () => {
    const date = "2099-02-04";
    setAttendance(managerId, staffId, date, "PRESENT", "08:00", "16:00", "Original");
    const attendanceBefore = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date);
    const auditQuery = `SELECT * FROM audit_log WHERE entity = 'attendance' AND entity_id = ? ORDER BY id`;
    const auditBefore = conn.prepare(auditQuery).all(`${staffId}:${date}`);
    const invalid: Array<[unknown, unknown, unknown, unknown, unknown, unknown, unknown]> = [
      [managerId, staffId, date, "NOT_A_STATUS", "09:00", null, "Bad status"],
      [managerId, staffId, "2025-02-29", "PRESENT", "09:00", null, "Impossible date"],
      [managerId, staffId, date, "PRESENT", "24:00", null, "Invalid clock-in"],
      [managerId, staffId, date, "PRESENT", null, "12:60", "Invalid clock-out"],
      [managerId, "2", date, "PRESENT", null, null, "Malformed user id"],
      ["2", staffId, date, "PRESENT", null, null, "Malformed admin id"],
      [0, staffId, date, "PRESENT", null, null, "Nonpositive admin id"],
    ];
    for (const [admin, user, workDate, status, clockInTime, clockOutTime, notes] of invalid) {
      assert.throws(
        () => setAttendance(admin as number, user as number, workDate as string, status as never,
          clockInTime as string | null, clockOutTime as string | null, notes as string),
        /Invalid attendance correction/,
      );
      assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date), attendanceBefore);
      assert.deepEqual(conn.prepare(auditQuery).all(`${staffId}:${date}`), auditBefore);
    }
  });

  it("commits clock-in, clock-out, and HR correction with their existing audit metadata", () => {
    const id = addUser("ATT-ATOMIC-SUCCESS");
    const date = businessToday();

    const inResult = clockIn(id, "REMOTE", null, "remote shift");
    assert.equal(inResult.ok, true);
    const inRow = conn.prepare(`SELECT status, clock_in, notes FROM attendance WHERE user_id = ? AND work_date = ?`)
      .get(id, date) as { status: string; clock_in: string | null; notes: string };
    assert.deepEqual(inRow, { status: "REMOTE", clock_in: inRow.clock_in, notes: "remote shift" });
    assert.ok(inRow.clock_in);
    assert.deepEqual(conn.prepare(
      `SELECT actor_id, action, entity, entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
    ).get(id, date), {
      actor_id: id, action: "ATTENDANCE_MARKED", entity: "attendance", entity_id: date, detail: "REMOTE",
    });

    const outResult = clockOut(id, null);
    assert.equal(outResult.ok, true);
    const outRow = conn.prepare(`SELECT clock_out FROM attendance WHERE user_id = ? AND work_date = ?`)
      .get(id, date) as { clock_out: string | null };
    assert.ok(outRow.clock_out);
    assert.deepEqual(conn.prepare(
      `SELECT actor_id, action, entity, entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`,
    ).get(id, date), {
      actor_id: id, action: "ATTENDANCE_CLOCK_OUT", entity: "attendance", entity_id: date, detail: outRow.clock_out,
    });

    const correctionDate = "2099-03-02";
    setAttendance(managerId, id, correctionDate, "SICK", null, null, "Approved sick leave");
    const correction = conn.prepare(
      `SELECT actor_id, action, entity, entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_OVERRIDE' AND entity_id = ?`,
    ).get(managerId, `${id}:${correctionDate}`);
    assert.deepEqual(correction, {
      actor_id: managerId, action: "ATTENDANCE_OVERRIDE", entity: "attendance",
      entity_id: `${id}:${correctionDate}`, detail: "SICK",
    });
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`)
      .get(id, correctionDate) as { status: string }).status, "SICK");
  });

  it("rolls back each attendance write when its audit insert fails", () => {
    const clockInId = addUser("ATT-ATOMIC-IN-AUDIT-FAIL");
    const date = businessToday();
    withTrigger(
      "fail_attendance_marked_audit",
      `BEFORE INSERT ON audit_log WHEN NEW.action = 'ATTENDANCE_MARKED'
       BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END`,
      () => assert.throws(() => clockIn(clockInId, "PRESENT", null, "test"), /forced audit failure/),
    );
    assert.equal(conn.prepare(`SELECT 1 FROM attendance WHERE user_id = ? AND work_date = ?`).get(clockInId, date), undefined);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`)
      .get(clockInId, date) as { n: number }).n, 0);

    const clockOutId = addUser("ATT-ATOMIC-OUT-AUDIT-FAIL");
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
       VALUES (?, ?, 'PRESENT', '08:00', 'Before failed clock-out', 'SELF', ?)`,
    ).run(clockOutId, date, clockOutId);
    const beforeClockOut = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(clockOutId, date);
    withTrigger(
      "fail_attendance_clock_out_audit",
      `BEFORE INSERT ON audit_log WHEN NEW.action = 'ATTENDANCE_CLOCK_OUT'
       BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END`,
      () => assert.throws(() => clockOut(clockOutId, null), /forced audit failure/),
    );
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(clockOutId, date), beforeClockOut);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`)
      .get(clockOutId, date) as { n: number }).n, 0);

    const correctionId = addUser("ATT-ATOMIC-HR-AUDIT-FAIL");
    const correctionDate = "2099-03-03";
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
       VALUES (?, ?, 'PRESENT', '08:15', 'Original register row', 'SELF', ?)`,
    ).run(correctionId, correctionDate, correctionId);
    const beforeCorrection = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
      .get(correctionId, correctionDate);
    withTrigger(
      "fail_attendance_override_audit",
      `BEFORE INSERT ON audit_log WHEN NEW.action = 'ATTENDANCE_OVERRIDE'
       BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END`,
      () => assert.throws(
        () => setAttendance(managerId, correctionId, correctionDate, "SICK", null, null, "Failed correction"),
        /forced audit failure/,
      ),
    );
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`)
      .get(correctionId, correctionDate), beforeCorrection);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_OVERRIDE' AND entity_id = ?`)
      .get(managerId, `${correctionId}:${correctionDate}`) as { n: number }).n, 0);
  });

  it("does not write mutation audits when attendance writes fail", () => {
    const clockInId = addUser("ATT-ATOMIC-IN-WRITE-FAIL");
    const date = businessToday();
    withTrigger(
      "fail_attendance_marked_write",
      `BEFORE INSERT ON attendance WHEN NEW.user_id = ${clockInId}
       BEGIN SELECT RAISE(ABORT, 'forced attendance failure'); END`,
      () => assert.throws(() => clockIn(clockInId, "PRESENT", null, "test"), /forced attendance failure/),
    );
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`)
      .get(clockInId, date) as { n: number }).n, 0);

    const clockOutId = addUser("ATT-ATOMIC-OUT-WRITE-FAIL");
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
       VALUES (?, ?, 'PRESENT', '08:00', 'Before failed clock-out', 'SELF', ?)`,
    ).run(clockOutId, date, clockOutId);
    withTrigger(
      "fail_attendance_clock_out_write",
      `BEFORE UPDATE ON attendance WHEN OLD.user_id = ${clockOutId}
       BEGIN SELECT RAISE(ABORT, 'forced attendance failure'); END`,
      () => assert.throws(() => clockOut(clockOutId, null), /forced attendance failure/),
    );
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`)
      .get(clockOutId, date) as { n: number }).n, 0);

    const correctionId = addUser("ATT-ATOMIC-HR-WRITE-FAIL");
    const correctionDate = "2099-03-04";
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
       VALUES (?, ?, 'PRESENT', '08:15', 'Original register row', 'SELF', ?)`,
    ).run(correctionId, correctionDate, correctionId);
    withTrigger(
      "fail_attendance_override_write",
      `BEFORE UPDATE ON attendance WHEN OLD.user_id = ${correctionId}
       BEGIN SELECT RAISE(ABORT, 'forced attendance failure'); END`,
      () => assert.throws(
        () => setAttendance(managerId, correctionId, correctionDate, "SICK", null, null, "Failed correction"),
        /forced attendance failure/,
      ),
    );
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_OVERRIDE' AND entity_id = ?`)
      .get(managerId, `${correctionId}:${correctionDate}`) as { n: number }).n, 0);
  });

  it("does not create mutation audits for rejected clock-in, clock-out, or HR requests", () => {
    const id = addUser("ATT-ATOMIC-REJECTED");
    const auditCount = (conn.prepare(`SELECT COUNT(*) AS n FROM audit_log`).get() as { n: number }).n;

    assert.equal(clockIn(id, "SICK" as never, null, "invalid self-service status").ok, false);
    assert.equal(clockOut(id, null).ok, false);
    assert.throws(
      () => setAttendance(managerId, id, "2025-02-29", "PRESENT", null, null, "invalid date"),
      /Invalid attendance correction/,
    );

    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log`).get() as { n: number }).n, auditCount);
    assert.equal(conn.prepare(`SELECT 1 FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, businessToday()), undefined);
  });

  it("does not overwrite a clock-in recorded after the register list was loaded", () => {
    const date = businessToday();
    const id = addUser("ATT-STALE");
    const response = clockIn(id, "PRESENT", null, "clocked in after page load");
    assert.equal(response.ok, true);
    const before = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date);
    const result = markRemainingAbsent(managerId, date, [id]);
    assert.deepEqual(result, { updated: 0, skipped: 1 });
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date), before);
  });

  it("rechecks stale bulk candidates after a separate SQLite connection records attendance", () => {
    const date = "2099-01-08";
    assert.ok(unmarkedStaff(date).some((person) => person.id === staffId));
    const otherConnection = new Database(process.env.DATABASE_PATH!);
    try {
      otherConnection.pragma("foreign_keys = ON");
      otherConnection.prepare(
        `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
         VALUES (?, ?, 'PRESENT', '08:15', 'Recorded from another connection', 'SELF', ?)` ,
      ).run(staffId, date, staffId);
    } finally {
      otherConnection.close();
    }
    const before = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date);
    assert.deepEqual(markRemainingAbsent(managerId, date, [staffId]), { updated: 0, skipped: 1 });
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date), before);
  });

  it("serializes actual simultaneous clockIn calls from independent SQLite connections", async () => {
    const date = businessToday();
    const id = addUser("ATT-SIMULTANEOUS");
    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const first = attendanceWorker("clock-in", id, date, managerId, {
      barrier, status: "PRESENT", notes: "first simultaneous request",
    });
    const second = attendanceWorker("clock-in", id, date, managerId, {
      barrier, status: "REMOTE", notes: "second simultaneous request",
    });
    try {
      await startAttendanceWorkersTogether(barrier, [first, second]);
      const [firstResult, secondResult] = await Promise.all([first.message("result"), second.message("result")]);
      assert.equal(await first.waitForExit(), 0);
      assert.equal(await second.waitForExit(), 0);

      const results = [firstResult, secondResult];
      const successes = results.filter((result) => (result.value as { ok: boolean }).ok);
      const rejected = results.filter((result) => !(result.value as { ok: boolean }).ok);
      assert.equal(successes.length, 1);
      assert.equal(rejected.length, 1);
      assert.match((rejected[0].value as { message: string }).message, /already clocked in today/);

      const original = successes[0];
      const rowBeforeRetry = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date);
      assert.equal((rowBeforeRetry as { status: string }).status, original.status);
      assert.equal((rowBeforeRetry as { notes: string }).notes, original.notes);
      const auditBeforeRetry = (conn.prepare(
        `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
      ).get(id, date) as { n: number }).n;
      assert.equal(auditBeforeRetry, 1);

      const repeated = clockIn(id, original.status as "PRESENT" | "REMOTE", null, "later duplicate request");
      assert.equal(repeated.ok, false);
      assert.match(repeated.message, /already clocked in today/);
      assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date), rowBeforeRetry);
      assert.equal((conn.prepare(
        `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
      ).get(id, date) as { n: number }).n, auditBeforeRetry);
    } finally {
      await Promise.all([first.cleanup(), second.cleanup()]);
    }
  });

  it("serializes simultaneous clock-outs and preserves the winning time across repeated requests", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const id = addUser(`ATT-SIMULTANEOUS-CLOCK-OUT-${attempt}`);
      const date = `2099-03-0${attempt}`;
      const firstNow = `${date}T08:41:00.000Z`;
      const secondNow = `${date}T10:16:00.000Z`;
      conn.prepare(
        `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
         VALUES (?, ?, 'PRESENT', '08:00', 'Seeded open shift', 'SELF', ?)`,
      ).run(id, date, id);

      const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
      const first = attendanceWorker("clock-out", id, date, managerId, { barrier, now: firstNow });
      const second = attendanceWorker("clock-out", id, date, managerId, { barrier, now: secondNow });
      let results: Record<string, unknown>[];
      try {
        await startAttendanceWorkersTogether(barrier, [first, second]);
        results = await Promise.all([first.message("result"), second.message("result")]);
        assert.equal(await first.waitForExit(), 0);
        assert.equal(await second.waitForExit(), 0);
      } finally {
        await Promise.all([first.cleanup(), second.cleanup()]);
      }

      const successful = results.filter((result) => (result.value as { ok: boolean }).ok);
      const rejected = results.filter((result) => !(result.value as { ok: boolean }).ok);
      assert.equal(successful.length, 1, `attempt ${attempt} has one committed clock-out`);
      assert.equal(rejected.length, 1, `attempt ${attempt} rejects the losing request`);
      assert.match((rejected[0].value as { message: string }).message, /already clocked out/);

      const winner = successful[0];
      const expectedTime = winner.now === firstNow ? "10:41" : "12:16";
      const expectedHours = winner.now === firstNow ? 2.68 : 4.27;
      const rowBeforeRepeat = conn.prepare(
        `SELECT clock_out, hours_worked FROM attendance WHERE user_id = ? AND work_date = ?`,
      ).get(id, date) as { clock_out: string | null; hours_worked: number };
      assert.deepEqual(rowBeforeRepeat, { clock_out: expectedTime, hours_worked: expectedHours });
      const auditsBeforeRepeat = conn.prepare(
        `SELECT actor_id, action, entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`,
      ).all(id, date) as Array<{ actor_id: number; action: string; entity_id: string; detail: string }>;
      assert.deepEqual(auditsBeforeRepeat, [{
        actor_id: id, action: "ATTENDANCE_CLOCK_OUT", entity_id: date, detail: expectedTime,
      }]);

      const repeated = clockOut(id, null, new Date(winner.now as string));
      assert.equal(repeated.ok, false);
      assert.match(repeated.message, /already clocked out/);
      assert.deepEqual(conn.prepare(
        `SELECT clock_out, hours_worked FROM attendance WHERE user_id = ? AND work_date = ?`,
      ).get(id, date), rowBeforeRepeat);
      assert.deepEqual(conn.prepare(
        `SELECT actor_id, action, entity_id, detail FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`,
      ).all(id, date), auditsBeforeRepeat);
    }
  });

  it("allows simultaneous clock-outs for different employees to commit independently", async () => {
    const date = "2099-03-10";
    const firstId = addUser("ATT-DIFFERENT-CLOCK-OUT-1");
    const secondId = addUser("ATT-DIFFERENT-CLOCK-OUT-2");
    for (const id of [firstId, secondId]) {
      conn.prepare(
        `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
         VALUES (?, ?, 'PRESENT', '08:00', 'Seeded open shift', 'SELF', ?)`,
      ).run(id, date, id);
    }

    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const first = attendanceWorker("clock-out", firstId, date, managerId, {
      barrier, now: `${date}T08:41:00.000Z`,
    });
    const second = attendanceWorker("clock-out", secondId, date, managerId, {
      barrier, now: `${date}T10:16:00.000Z`,
    });
    try {
      await startAttendanceWorkersTogether(barrier, [first, second]);
      const [firstResult, secondResult] = await Promise.all([first.message("result"), second.message("result")]);
      assert.equal(await first.waitForExit(), 0);
      assert.equal(await second.waitForExit(), 0);
      assert.equal((firstResult.value as { ok: boolean }).ok, true);
      assert.equal((secondResult.value as { ok: boolean }).ok, true);
    } finally {
      await Promise.all([first.cleanup(), second.cleanup()]);
    }

    assert.deepEqual(conn.prepare(
      `SELECT clock_out, hours_worked FROM attendance WHERE user_id = ? AND work_date = ?`,
    ).get(firstId, date), { clock_out: "10:41", hours_worked: 2.68 });
    assert.deepEqual(conn.prepare(
      `SELECT clock_out, hours_worked FROM attendance WHERE user_id = ? AND work_date = ?`,
    ).get(secondId, date), { clock_out: "12:16", hours_worked: 4.27 });
    for (const id of [firstId, secondId]) {
      assert.equal((conn.prepare(
        `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?`,
      ).get(id, date) as { n: number }).n, 1);
    }
  });

  it("serializes a simultaneous clockIn against bulk absence marking", async () => {
    const date = businessToday();
    const id = addUser("ATT-CONCURRENT");
    assert.ok(unmarkedStaff(date).some((person) => person.id === id));
    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const clockInWorker = attendanceWorker("clock-in", id, date, managerId, {
      barrier, status: "PRESENT", notes: "simultaneous self clock-in",
    });
    const bulkWorker = attendanceWorker("bulk", id, date, managerId, { barrier });
    try {
      await startAttendanceWorkersTogether(barrier, [clockInWorker, bulkWorker]);
      const [clockInResult, bulkResult] = await Promise.all([
        clockInWorker.message("result"), bulkWorker.message("result"),
      ]);
      assert.equal(await clockInWorker.waitForExit(), 0);
      assert.equal(await bulkWorker.waitForExit(), 0);
      assert.equal((clockInResult.value as { ok: boolean }).ok, true);
      assert.ok([
        { updated: 0, skipped: 1 },
        { updated: 1, skipped: 0 },
      ].some((expected) => JSON.stringify(expected) === JSON.stringify(bulkResult.value)));
    } finally {
      await Promise.all([clockInWorker.cleanup(), bulkWorker.cleanup()]);
    }
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date) as { status: string }).status, "PRESENT");
    assert.equal((conn.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
    ).get(id, businessToday()) as { n: number }).n, 1);
  });

  it("allows simultaneous clock-ins for different employees", async () => {
    const date = businessToday();
    const firstId = addUser("ATT-DIFFERENT-1");
    const secondId = addUser("ATT-DIFFERENT-2");
    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const first = attendanceWorker("clock-in", firstId, date, managerId, {
      barrier, status: "PRESENT", notes: "first employee clock-in",
    });
    const second = attendanceWorker("clock-in", secondId, date, managerId, {
      barrier, status: "REMOTE", notes: "second employee clock-in",
    });
    try {
      await startAttendanceWorkersTogether(barrier, [first, second]);
      const [firstResult, secondResult] = await Promise.all([first.message("result"), second.message("result")]);
      assert.equal(await first.waitForExit(), 0);
      assert.equal(await second.waitForExit(), 0);
      assert.equal((firstResult.value as { ok: boolean }).ok, true);
      assert.equal((secondResult.value as { ok: boolean }).ok, true);
    } finally {
      await Promise.all([first.cleanup(), second.cleanup()]);
    }
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`).get(firstId, date) as { status: string }).status, "PRESENT");
    assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`).get(secondId, date) as { status: string }).status, "REMOTE");
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`)
      .get(firstId, date) as { n: number }).n, 1);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`)
      .get(secondId, date) as { n: number }).n, 1);
  });

  it("preserves pre-existing leave rows and safely handles repeated submissions", () => {
    const leaveDate = "2099-01-06";
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, notes, source, marked_by)
       VALUES (?, ?, 'LEAVE', 'Approved leave', 'SYSTEM', ?)` ,
    ).run(staffId, leaveDate, managerId);
    const leaveBefore = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, leaveDate);
    const leaveResult = markRemainingAbsent(managerId, leaveDate, [staffId]);
    assert.deepEqual(leaveResult, { updated: 0, skipped: 1 });
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, leaveDate), leaveBefore);

    const leaveOnlyDate = "2099-01-11";
    conn.prepare(
      `INSERT INTO leave_requests (reference, user_id, leave_type_id, start_date, end_date, working_days, status)
       VALUES ('TEST-LEAVE-ATTENDANCE', ?, 1, ?, ?, 1, 'APPROVED')`,
    ).run(staffId, leaveOnlyDate, leaveOnlyDate);
    assert.deepEqual(markRemainingAbsent(managerId, leaveOnlyDate, [staffId]), { updated: 0, skipped: 1 });
    assert.equal(conn.prepare(`SELECT 1 FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, leaveOnlyDate), undefined);

    const date = "2099-01-07";
    const first = markRemainingAbsent(managerId, date, [staffId]);
    const second = markRemainingAbsent(managerId, date, [staffId]);
    assert.deepEqual(first, { updated: 1, skipped: 0 });
    assert.deepEqual(second, { updated: 0, skipped: 1 });
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date = ?`).get(staffId, date) as { n: number }).n, 1);
  });

  it("blocks self-service clock-in against approved LEAVE and SICK rows without changing records", () => {
    const date = "2099-03-12";
    const leaveId = addUser("ATT-CLOCK-IN-APPROVED-LEAVE");
    const sickId = addUser("ATT-CLOCK-IN-APPROVED-SICK");
    const leaveTypeId = (conn.prepare(`SELECT id FROM leave_types ORDER BY id LIMIT 1`).get() as { id: number }).id;
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, notes, source, marked_by)
       VALUES (?, ?, 'LEAVE', 'Approved annual leave', 'SYSTEM', ?)`,
    ).run(leaveId, date, managerId);
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, notes, source, marked_by)
       VALUES (?, ?, 'SICK', 'Approved sick leave', 'SYSTEM', ?)`,
    ).run(sickId, date, managerId);
    conn.prepare(
      `INSERT INTO leave_requests (reference, user_id, leave_type_id, start_date, end_date, working_days, status, decided_by)
       VALUES ('TEST-ATTENDANCE-CLOCK-IN-LEAVE', ?, ?, ?, ?, 1, 'APPROVED', ?),
              ('TEST-ATTENDANCE-CLOCK-IN-SICK', ?, ?, ?, ?, 1, 'APPROVED', ?)`,
    ).run(leaveId, leaveTypeId, date, date, managerId, sickId, leaveTypeId, date, date, managerId);

    const attendanceBefore = conn.prepare(
      `SELECT * FROM attendance WHERE user_id IN (?, ?) AND work_date = ? ORDER BY user_id`,
    ).all(leaveId, sickId, date);
    const leaveBefore = conn.prepare(
      `SELECT * FROM leave_requests WHERE user_id IN (?, ?) ORDER BY id`,
    ).all(leaveId, sickId);
    const attendanceAuditsBefore = conn.prepare(
      `SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`,
    ).all();

    for (const id of [leaveId, sickId]) {
      const result = clockIn(id, "PRESENT", null, "attempted self-service attendance", new Date(`${date}T08:15:00.000Z`));
      assert.equal(result.ok, false);
      assert.match(result.message, /booked on approved leave/);
    }

    assert.deepEqual(conn.prepare(
      `SELECT * FROM attendance WHERE user_id IN (?, ?) AND work_date = ? ORDER BY user_id`,
    ).all(leaveId, sickId, date), attendanceBefore);
    assert.deepEqual(conn.prepare(
      `SELECT * FROM leave_requests WHERE user_id IN (?, ?) ORDER BY id`,
    ).all(leaveId, sickId), leaveBefore);
    assert.deepEqual(conn.prepare(
      `SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`,
    ).all(), attendanceAuditsBefore);

    const ordinaryId = addUser("ATT-CLOCK-IN-ELIGIBLE");
    const ordinary = clockIn(ordinaryId, "PRESENT", null, "eligible self-service clock-in", new Date(`${date}T08:15:00.000Z`));
    assert.equal(ordinary.ok, true);
    assert.deepEqual(conn.prepare(
      `SELECT status, clock_in FROM attendance WHERE user_id = ? AND work_date = ?`,
    ).get(ordinaryId, date), { status: "PRESENT", clock_in: "10:15" });
    assert.equal((conn.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
    ).get(ordinaryId, date) as { n: number }).n, 1);
  });

  it("marks only eligible employees in a mixed bulk submission and remains safe to repeat", () => {
    const date = "2099-01-07";
    const firstId = addUser("ATT-BULK-1");
    const secondId = addUser("ATT-BULK-2");
    const existingId = addUser("ATT-BULK-EXISTING");
    const leaveId = addUser("ATT-BULK-LEAVE");
    conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, notes, source, marked_by)
       VALUES (?, ?, 'REMOTE', NULL, 'Protected existing row', 'ADMIN', ?)`,
    ).run(existingId, date, managerId);
    conn.prepare(
      `INSERT INTO leave_requests (reference, user_id, leave_type_id, start_date, end_date, working_days, status)
       VALUES ('TEST-BULK-APPROVED-LEAVE', ?, 1, ?, ?, 1, 'APPROVED')`,
    ).run(leaveId, date, date);
    const existingBefore = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(existingId, date);
    const leaveBefore = conn.prepare(`SELECT * FROM leave_requests WHERE user_id = ? AND start_date = ?`).get(leaveId, date);
    const bulkAuditBefore = (conn.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = ?`,
    ).get(date) as { n: number }).n;
    const ids = [firstId, firstId, secondId, existingId, leaveId];

    assert.deepEqual(markRemainingAbsent(managerId, date, ids), { updated: 2, skipped: 2 });
    for (const id of [firstId, secondId]) {
      assert.equal((conn.prepare(`SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date) as { status: string }).status, "ABSENT");
    }
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(existingId, date), existingBefore);
    assert.deepEqual(conn.prepare(`SELECT * FROM leave_requests WHERE user_id = ? AND start_date = ?`).get(leaveId, date), leaveBefore);
    assert.equal(conn.prepare(`SELECT 1 FROM attendance WHERE user_id = ? AND work_date = ?`).get(leaveId, date), undefined);
    assert.deepEqual(markRemainingAbsent(managerId, date, ids), { updated: 0, skipped: 4 });
    assert.equal((conn.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = ?`,
    ).get(date) as { n: number }).n, bulkAuditBefore + 1);
  });

  it("builds bulk feedback from the authenticated actor and latest committed result, ignoring prior state", async () => {
    const date = "2099-03-12";
    const id = addUser("ATT-BULK-FEEDBACK-STATE");
    const form = new FormData();
    form.set("workDate", date);
    form.set("userIds", String(id));
    form.set("contextVersion", "3");
    const forgedPriorState = {
      kind: "complete", workDate: "2099-01-01", actorId: 999999, contextVersion: 999,
      updated: 999, skipped: 0,
    };

    const first = await runBulkAbsenceAction(managerId, forgedPriorState, form);
    assert.deepEqual(first, {
      kind: "complete", workDate: date, actorId: managerId, contextVersion: 3, updated: 1, skipped: 0,
    });
    assert.equal((conn.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = ?`,
    ).get(managerId, date) as { n: number }).n, 1);

    const repeated = await runBulkAbsenceAction(managerId, first, form);
    assert.deepEqual(repeated, {
      kind: "complete", workDate: date, actorId: managerId, contextVersion: 3, updated: 0, skipped: 1,
    }, "repeated submission replaces prior feedback with the actual latest committed result");

    const invalid = new FormData();
    invalid.set("workDate", "2099-02-30");
    invalid.set("userIds", String(id));
    invalid.set("contextVersion", "3");
    const attendanceBefore = conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date);
    const auditsBefore = conn.prepare(`SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`).all();
    const rejected = await runBulkAbsenceAction(managerId, forgedPriorState, invalid);
    assert.deepEqual(rejected, {
      kind: "error", workDate: "2099-02-30", actorId: managerId, contextVersion: 3,
      message: "The attendance submission was invalid. No changes were made.",
    });
    assert.deepEqual(conn.prepare(`SELECT * FROM attendance WHERE user_id = ? AND work_date = ?`).get(id, date), attendanceBefore);
    assert.deepEqual(conn.prepare(`SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`).all(), auditsBefore);
  });

  it("filters success and error feedback by active date, actor, and navigation version", () => {
    const success = {
      kind: "complete" as const, workDate: "2099-03-12", actorId: managerId, contextVersion: 4,
      updated: 1, skipped: 0,
    };
    const error = {
      kind: "error" as const, workDate: "2099-03-12", actorId: managerId, contextVersion: 4,
      message: "Attendance could not be updated. No successful result was recorded.",
    };
    const originalContext = { workDate: "2099-03-12", actorId: managerId, contextVersion: 4 };
    assert.equal(isCurrentBulkAbsenceFeedback(success, originalContext), true);
    assert.equal(isCurrentBulkAbsenceFeedback(error, originalContext), true);

    for (const staleContext of [
      { ...originalContext, workDate: "2099-03-13" },
      { ...originalContext, actorId: managerId + 1 },
      { ...originalContext, contextVersion: 5 },
    ]) {
      assert.equal(isCurrentBulkAbsenceFeedback(success, staleContext), false);
      assert.equal(isCurrentBulkAbsenceFeedback(error, staleContext), false);
    }
    assert.equal(isCurrentBulkAbsenceFeedback({ kind: "idle" }, originalContext), false);
  });
});
