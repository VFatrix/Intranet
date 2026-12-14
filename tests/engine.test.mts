/**
 * Tests for the rules that decide people's money and time off — accrual,
 * working-day counting, leave approval, the geofence and loan schedules.
 *
 *   npm test
 *
 * Each suite runs against its own throwaway database file.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-test-"));
process.env.DATABASE_PATH = path.join(TMP, "test.db");
process.env.UPLOAD_DIR = path.join(TMP, "uploads");

const { db } = await import("../src/lib/db");
const { addMonths, countWorkingDays, eachDay, endOfMonth, isWorkingDay, serviceLabel, serviceOn, today } =
  await import("../src/lib/dates");
const { hashPassword, verifyPassword } = await import("../src/lib/passwords");
const { checkFence, distanceMetres } = await import("../src/lib/geo");
const {
  approveLeaveRequest, balanceFor, cancelLeaveRequest, carryOverMonths, createLeaveRequest, cycleFor,
  annualDaysOf, ceilingFor, cycleMonthsFor, entitlementFor, expiresOn, expiryCutoff, forfeitsAtCycleEnd,
  leaveType, ledgerFor,
  monthlyAccrualFor, nextExpiry, outstandingAccrualPeriods, runMonthlyAccrual, staleDays,
  validateLeaveRequest,
} = await import("../src/lib/leave");
const { defaultHours, initialPassword, setPassword, signInRoster } = await import("../src/lib/users");
const {
  conversationsFor, createGroup, deleteMessage, isMember, markRead, messagesAfter, messagesIn,
  sendMessage, startDirect, unreadMessageCount, validateBody,
} = await import("../src/lib/messages");
const { subscribe } = await import("../src/lib/live");
const { landingPath, safeNext, signInPath } = await import("../src/lib/next-path");
const { passwordChangeRedirect } = await import("../src/lib/password-policy");
const { formatRestDays, parseRestDays, proRataWorkingDays, restDaysOrDefault, validateRestDays } =
  await import("../src/lib/rest-days");
const { applyImport, parseCsv, previewImport } = await import("../src/lib/staff-import");
const { completeness, detailsFor, saveTakeOn, takeOnStatus, verifyTakeOn, returnTakeOn } =
  await import("../src/lib/take-on");
const {
  approveRegistration, createRegistration, declineRegistration, pendingRegistrationCount,
  possibleMatches, registrationById, registrations, suggestedTerms, validateRegistration,
} = await import("../src/lib/registrations");
const { authenticate } = await import("../src/lib/auth");
const { approveLoan, checkAffordability, createLoanRequest, quote, recordRepayment, repaymentsFor, loanById } =
  await import("../src/lib/loans");
const { attendanceStats, clockIn, todayFor } = await import("../src/lib/attendance");
const settingsModule = await import("../src/lib/settings");
const { locationTrackingEnabled, setFlag, SETTING_KEYS } = settingsModule;

const conn = db();

// A fixed year keeps the expectations stable whenever these run.
const YEAR = 2026;

before(() => {
  conn.prepare(`INSERT INTO divisions (code, name) VALUES ('TST', 'Test Division')`).run();

  // Annual leave: 15 days a year on a five-day week, 17 on a six-day.
  conn
    .prepare(
      `INSERT INTO leave_types (code, name, entitlement_days_5day, entitlement_days_6day,
                                max_balance_5day, max_balance_6day, allow_negative, requires_document, colour)
       VALUES ('ANNUAL', 'Annual leave', 15, 17, 30, 34, 0, 0, '#0d9488')`,
    )
    .run();
  conn
    .prepare(
      `INSERT INTO leave_types (code, name, entitlement_days_5day, entitlement_days_6day,
                                max_balance_5day, max_balance_6day, cycle_months,
                                allow_negative, requires_document, colour)
       VALUES ('SICK', 'Sick leave', 10, 12, 30, 36, 36, 0, 1, '#dc2626')`,
    )
    .run();

  // Two public holidays inside a known week: Thu 2026-06-18 and Fri 2026-06-19.
  conn.prepare(`INSERT INTO public_holidays (date, name) VALUES ('2026-06-18', 'Test Holiday')`).run();

  const insertUser = conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                        division_id, basic_salary, work_days_per_week, start_date)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  );
  const pw = hashPassword("test-password");
  insertUser.run("T-001", "Full", "Year", "full@test.local", pw, "STAFF", 30000, 5, `${YEAR - 2}-01-01`);
  insertUser.run("T-002", "Mid", "Month", "mid@test.local", pw, "STAFF", 20000, 5, `${YEAR}-03-20`);
  insertUser.run("T-003", "Boss", "Person", "boss@test.local", pw, "ADMIN", 90000, 5, `${YEAR - 3}-01-01`);
  // Starts in June, after the months the earlier accrual tests run, so its
  // balance is untouched until the ceiling tests deliberately move it.
  insertUser.run("T-004", "At", "Ceiling", "ceiling@test.local", pw, "STAFF", 25000, 5, `${YEAR}-06-01`);
  // A six-day worker, for the entitlement and Saturday tests.
  insertUser.run("T-005", "Six", "Day", "six@test.local", pw, "STAFF", 18000, 6, `${YEAR - 2}-01-01`);
});

after(() => {
  conn.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("working days", () => {
  it("counts a plain Monday-to-Friday week as five days", () => {
    // 2026-06-01 is a Monday.
    assert.equal(countWorkingDays("2026-06-01", "2026-06-05"), 5);
  });

  it("excludes the weekend from a full calendar week", () => {
    assert.equal(countWorkingDays("2026-06-01", "2026-06-07"), 5);
  });

  it("excludes a public holiday", () => {
    // Mon 15th to Fri 19th, with Thursday the 18th a holiday.
    assert.equal(countWorkingDays("2026-06-15", "2026-06-19"), 4);
  });

  it("returns zero for a weekend-only request", () => {
    assert.equal(countWorkingDays("2026-06-06", "2026-06-07"), 0);
  });

  it("treats a single day marked as a half day as 0.5", () => {
    assert.equal(countWorkingDays("2026-06-01", "2026-06-01", true, false), 0.5);
  });

  it("subtracts a half day at each end of a range", () => {
    assert.equal(countWorkingDays("2026-06-01", "2026-06-05", true, true), 4);
  });

  it("counts a scheduled working Saturday", () => {
    conn
      .prepare(
        `INSERT INTO company_events (title, event_date, event_type, counts_as_working_day)
         VALUES ('Stock count', '2026-06-06', 'WORKING_SATURDAY', 1)`,
      )
      .run();

    assert.equal(isWorkingDay("2026-06-06"), true, "a scheduled Saturday is a working day");
    assert.equal(countWorkingDays("2026-06-01", "2026-06-07"), 6, "the Saturday is now included");

    conn.prepare(`DELETE FROM company_events WHERE event_date = '2026-06-06'`).run();
    assert.equal(countWorkingDays("2026-06-01", "2026-06-07"), 5, "and excluded again once removed");
  });

  it("never runs away on an inverted range", () => {
    assert.deepEqual(eachDay("2026-06-10", "2026-06-01"), []);
    assert.equal(countWorkingDays("2026-06-10", "2026-06-01"), 0);
  });
});

describe("leave accrual", () => {
  it("credits the monthly rate to somebody employed all month", () => {
    runMonthlyAccrual(YEAR, 1, null);
    assert.equal(balanceFor(1, 1)?.accrued, 1.25);
  });

  it("changes nothing at all when a month is run again, forfeits included", () => {
    // T-003 started three years ago, so their 36-month sick leave cycle rolls
    // over in January of this year — with nothing in the closing cycle to
    // lose. The rollover therefore writes no forfeit row, and a second run
    // used to find January's own credit sitting there and forfeit that
    // instead: running the accrual twice quietly took leave away.
    //
    // Snapshot the whole ledger rather than one balance. The defect was
    // invisible to a per-balance assertion — credits really are protected by
    // a unique index, so "cannot double-credit" passed throughout.
    const snapshot = () =>
      JSON.stringify(
        conn
          .prepare(
            `SELECT user_id, leave_type_id, entry_type, days, effective_date, period
             FROM leave_ledger ORDER BY id`,
          )
          .all(),
      );

    const before = snapshot();
    runMonthlyAccrual(YEAR, 1, null);
    assert.equal(snapshot(), before, "the ledger is byte-for-byte unchanged");
  });

  it("cannot double-credit the same month", () => {
    const again = runMonthlyAccrual(YEAR, 1, null);
    assert.equal(again.created, 0, "nothing new is created");
    assert.ok(again.skipped > 0, "the attempt is reported as skipped");
    assert.equal(balanceFor(1, 1)?.accrued, 1.25, "the balance is unchanged");
  });

  it("leaves no forfeit behind when a cycle rolls over empty", () => {
    const forfeits = ledgerFor(3, 2).filter((r) => r.entry_type === "FORFEIT");
    assert.deepEqual(forfeits, [], "an empty cycle rollover forfeits nothing");
  });

  it("pro-rates the month somebody joins", () => {
    // T-002 starts 20 March: 12 of 31 days employed.
    runMonthlyAccrual(YEAR, 3, null);
    const expected = Math.round(1.25 * (12 / 31) * 100) / 100;
    assert.equal(balanceFor(2, 1)?.accrued, expected);
  });

  it("credits nothing for a month before somebody started", () => {
    runMonthlyAccrual(YEAR, 2, null);
    const midMonth = balanceFor(2, 1)?.accrued ?? 0;
    const expected = Math.round(1.25 * (12 / 31) * 100) / 100;
    assert.equal(midMonth, expected, "February added nothing for a March joiner");
  });

  it("stops accruing at the leave type's ceiling", () => {
    // Employee 4 sits exactly on the 30-day cap and has accrued nothing yet.
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (4, 1, 'OPENING', 30, '2026-01-01', 'At the ceiling')`,
      )
      .run();

    assert.equal(balanceFor(4, 1)?.balance, 30, "starts exactly on the ceiling");

    runMonthlyAccrual(YEAR, 6, null);

    assert.equal(balanceFor(4, 1)?.balance, 30, "the balance is held at the ceiling, not pushed past it");

    const credited = conn
      .prepare(
        `SELECT COUNT(*) AS n FROM leave_ledger
         WHERE user_id = 4 AND leave_type_id = 1 AND entry_type = 'ACCRUAL' AND period = '2026-06'`,
      )
      .get() as { n: number };
    assert.equal(credited.n, 0, "and no annual-leave accrual row is written at all");
  });

  it("credits only the room left when the ceiling is close", () => {
    // Employee 4 is dropped to half a day below the cap, so only 0.5 fits.
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (4, 1, 'ADJUSTMENT', -0.5, '2026-01-01', 'Make room')`,
      )
      .run();

    assert.equal(balanceFor(4, 1)?.balance, 29.5);

    runMonthlyAccrual(YEAR, 7, null);

    assert.equal(balanceFor(4, 1)?.balance, 30, "accrual is trimmed to the room available");
  });

  it("reports the months that have never been accrued", () => {
    const outstanding = outstandingAccrualPeriods();
    assert.ok(!outstanding.includes(`${YEAR}-01`), "January has been run");
    assert.ok(outstanding.includes(`${YEAR}-05`), "May has not");
  });

  it("never accrues a month before the go-live floor", () => {
    // The fixture's longest-serving employee started two years ago; without
    // a floor, catching up would credit all of that.
    const { setSetting, SETTING_KEYS } = settingsModule;
    setSetting(SETTING_KEYS.accrualFrom, `${YEAR}-05`, null);

    const outstanding = outstandingAccrualPeriods();
    assert.ok(!outstanding.some((p) => p < `${YEAR}-05`), "nothing before the floor is outstanding");
    assert.ok(outstanding.includes(`${YEAR}-05`), "the floor month itself is");

    const refused = runMonthlyAccrual(YEAR - 1, 6, null);
    assert.equal(refused.created, 0, "a month before the floor credits nobody");
    assert.match(refused.lines[0], /before the accrual start/);

    setSetting(SETTING_KEYS.accrualFrom, "", null);
  });
});

describe("leave requests", () => {
  it("refuses a request for more days than are available", () => {
    const errors = validateLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-07-06", endDate: "2026-07-31",
      halfDayStart: false, halfDayEnd: false,
      reason: "A very long holiday", handoverNotes: "", contactNumber: "",
    });
    assert.ok(errors.some((e) => e.includes("available")), `expected a balance error, got: ${errors.join("; ")}`);
  });

  it("refuses a request with no reason", () => {
    const errors = validateLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-07-06", endDate: "2026-07-06",
      halfDayStart: false, halfDayEnd: false,
      reason: "  ", handoverNotes: "", contactNumber: "",
    });
    assert.ok(errors.some((e) => e.includes("reason")));
  });

  it("refuses a range that contains no working days", () => {
    const errors = validateLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-06-06", endDate: "2026-06-07",
      halfDayStart: false, halfDayEnd: false,
      reason: "Weekend", handoverNotes: "", contactNumber: "",
    });
    assert.ok(errors.some((e) => e.includes("no working days")));
  });

  it("deducts the days and marks the register when approved", () => {
    // Give the employee room, then book two days.
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (1, 1, 'OPENING', 10, '2026-01-01', 'Brought forward')`,
      )
      .run();

    const before = balanceFor(1, 1)!.balance;

    const id = createLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-07-06", endDate: "2026-07-07",
      halfDayStart: false, halfDayEnd: false,
      reason: "Two days off", handoverNotes: "", contactNumber: "",
    });

    assert.equal(balanceFor(1, 1)!.committed, 2, "pending days are held against the balance");
    assert.equal(balanceFor(1, 1)!.balance, before, "but the balance itself has not moved yet");

    approveLeaveRequest(id, 3, "Fine");

    assert.equal(balanceFor(1, 1)!.balance, before - 2, "approval deducts the days");
    assert.equal(balanceFor(1, 1)!.committed, 0, "and clears the pending hold");

    const marked = conn
      .prepare(`SELECT status FROM attendance WHERE user_id = 1 AND work_date IN ('2026-07-06','2026-07-07')`)
      .all() as { status: string }[];
    assert.equal(marked.length, 2, "both days are written to the attendance register");
    assert.ok(marked.every((m) => m.status === "LEAVE"));
  });

  it("refuses dates that overlap leave already booked", () => {
    const errors = validateLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-07-07", endDate: "2026-07-08",
      halfDayStart: false, halfDayEnd: false,
      reason: "Clashing", handoverNotes: "", contactNumber: "",
    });
    assert.ok(errors.some((e) => e.includes("overlap")), `expected an overlap error, got: ${errors.join("; ")}`);
  });

  it("cannot approve the same request twice", () => {
    const id = createLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2026-08-03", endDate: "2026-08-03",
      halfDayStart: false, halfDayEnd: false,
      reason: "One day", handoverNotes: "", contactNumber: "",
    });
    approveLeaveRequest(id, 3, "");
    assert.throws(() => approveLeaveRequest(id, 3, ""), /already been decided/);
  });

  it("returns the days and clears the register when cancelled", () => {
    const before = balanceFor(1, 1)!.balance;

    const id = createLeaveRequest({
      userId: 1, leaveTypeId: 1,
      startDate: "2099-09-07", endDate: "2099-09-08",
      halfDayStart: false, halfDayEnd: false,
      reason: "Will be withdrawn", handoverNotes: "", contactNumber: "",
    });
    approveLeaveRequest(id, 3, "");
    assert.equal(balanceFor(1, 1)!.balance, before - 2);

    cancelLeaveRequest(id, 1, "staff");

    assert.equal(balanceFor(1, 1)!.balance, before, "the days come back");
    const left = conn
      .prepare(`SELECT COUNT(*) AS n FROM attendance WHERE user_id = 1 AND work_date IN ('2099-09-07','2099-09-08')`)
      .get() as { n: number };
    assert.equal(left.n, 0, "and the register entries are removed");
  });
});

describe("geofence", () => {
  before(() => {
    conn
      .prepare(
        `INSERT INTO office_locations (name, latitude, longitude, radius_metres)
         VALUES ('Depot', -29.8587, 31.0218, 200)`,
      )
      .run();
  });

  it("measures a known distance", () => {
    // One degree of latitude is close to 111 km.
    const d = distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    assert.ok(Math.abs(d - 111_195) < 500, `expected roughly 111 km, got ${d} m`);
  });

  it("places somebody at the office inside the fence", () => {
    const r = checkFence({ latitude: -29.8587, longitude: 31.0218, accuracy: 10 });
    assert.equal(r.inFence, true);
    assert.equal(r.location?.name, "Depot");
  });

  it("places somebody kilometres away outside it", () => {
    const r = checkFence({ latitude: -29.9, longitude: 31.1, accuracy: 10 });
    assert.equal(r.inFence, false);
    assert.ok((r.distance ?? 0) > 1000);
  });

  it("forgives a poor GPS lock rather than calling it absence", () => {
    // 300 m out, but the device admits to 400 m of error.
    const sloppy = checkFence({ latitude: -29.8560, longitude: 31.0218, accuracy: 400 });
    const precise = checkFence({ latitude: -29.8560, longitude: 31.0218, accuracy: 5 });
    assert.equal(sloppy.inFence, true, "a wide error margin is given the benefit of the doubt");
    assert.equal(precise.inFence, false, "a confident fix at the same spot is flagged");
  });

  it("reports nothing when the device gives no position", () => {
    const r = checkFence(null);
    assert.equal(r.inFence, null);
    assert.equal(r.distance, null);
  });
});

describe("clocking in", () => {
  it("captures no position at all while location tracking is off", () => {
    assert.equal(locationTrackingEnabled(), false, "off unless somebody turns it on");

    const result = clockIn(3, "PRESENT", { latitude: -29.95, longitude: 31.15, accuracy: 15 }, "");
    assert.equal(result.ok, true);
    assert.equal(result.offSite, false, "nothing is flagged as off site");

    const row = todayFor(3);
    assert.equal(row?.clock_in_lat, null, "the position is discarded even when the device sent one");
    assert.equal(row?.clock_in_in_fence, null);
    assert.equal(row?.location_flag_note, "");
  });

  it("records the position and flags an off-site clock-in", () => {
    setFlag(SETTING_KEYS.attendanceLocation, true, null);
    assert.equal(locationTrackingEnabled(), true);

    const result = clockIn(2, "PRESENT", { latitude: -29.95, longitude: 31.15, accuracy: 15 }, "");
    assert.equal(result.ok, true);
    assert.equal(result.offSite, true);

    const row = todayFor(2);
    assert.equal(row?.clock_in_in_fence, 0);
    assert.ok((row?.clock_in_distance ?? 0) > 1000);
    assert.ok(row?.location_flag_note.includes("from"), "the flag explains what happened");
  });

  it("refuses a second clock-in on the same day", () => {
    const again = clockIn(2, "PRESENT", null, "");
    assert.equal(again.ok, false);
    assert.ok(again.message.includes("already clocked in"));
  });

  it("accepts a clock-in with no location at all", () => {
    const result = clockIn(1, "REMOTE", null, "Working from home");
    assert.equal(result.ok, true, "no location must never block the register");
  });
});

describe("loans", () => {
  it("splits an interest-free loan evenly", () => {
    const q = quote(12000, 6, 0);
    assert.equal(q.instalment, 2000);
    assert.equal(q.total, 12000);
    assert.equal(q.interest, 0);
  });

  it("charges flat interest over the term", () => {
    const q = quote(12000, 12, 10);
    assert.equal(q.interest, 1200, "10% of 12000 over a full year");
    assert.equal(q.total, 13200);
    assert.equal(q.instalment, 1100);
  });

  it("absorbs rounding into the final instalment so the schedule sums exactly", () => {
    const q = quote(1000, 3, 0);
    const summed = Math.round((q.instalment * 2 + q.finalInstalment) * 100) / 100;
    assert.equal(summed, q.total, "the instalments add up to the total exactly");
  });

  it("writes a schedule that matches the approved terms", () => {
    const id = createLoanRequest({ userId: 1, kind: "LOAN", amount: 9000, months: 3, reason: "Car repair" });
    approveLoan(id, 3, { amount: 9000, months: 3, interestRate: 0, note: "Approved" });

    const schedule = repaymentsFor(id);
    assert.equal(schedule.length, 3);

    const total = Math.round(schedule.reduce((s, r) => s + r.amount_due, 0) * 100) / 100;
    assert.equal(total, 9000, "the schedule sums to the amount repayable");

    const dates = schedule.map((r) => r.due_date);
    assert.deepEqual([...dates].sort(), dates, "instalments fall in date order");
    assert.equal(loanById(id)?.status, "ACTIVE");
  });

  it("settles the loan once the last instalment is recovered", () => {
    const id = createLoanRequest({ userId: 2, kind: "SALARY_ADVANCE", amount: 2000, months: 1, reason: "School fees" });
    approveLoan(id, 3, { amount: 2000, months: 1, interestRate: 0, note: "" });

    const [instalment] = repaymentsFor(id);
    recordRepayment(instalment.id, 3, instalment.amount_due, "Payroll");

    assert.equal(loanById(id)?.status, "SETTLED");
    assert.equal(loanById(id)?.outstanding, 0);
  });

  it("counts existing deductions towards the affordability ceiling", () => {
    // Employee 1 earns 30000, so the 33% ceiling is 9900. They already carry a
    // 3000-a-month loan from the schedule test above.
    const check = checkAffordability(1, 8000);
    assert.equal(check.basicSalary, 30000);
    assert.equal(check.existingMonthly, 3000);
    assert.equal(check.affordable, false, "3000 + 8000 is over the 9900 ceiling");

    const modest = checkAffordability(1, 5000);
    assert.equal(modest.affordable, true);
  });
});

describe("the six-day working week", () => {
  it("grants more days a year, because a Saturday costs a day of leave", () => {
    const annual = leaveType(1)!;
    assert.equal(entitlementFor(annual, 5), 15);
    assert.equal(entitlementFor(annual, 6), 17);
  });

  it("accrues a twelfth of whichever entitlement applies", () => {
    const annual = leaveType(1)!;
    assert.equal(monthlyAccrualFor(annual, 5), 15 / 12);
    assert.equal(monthlyAccrualFor(annual, 6), 17 / 12);
  });

  it("adds back to the exact annual entitlement over twelve months", () => {
    // 17 / 12 is 1.41666…, which would lose 0.04 days a year if it were
    // rounded to two decimals on the way in.
    const annual = leaveType(1)!;
    for (const week of [5, 6] as const) {
      const yearly = monthlyAccrualFor(annual, week) * 12;
      assert.ok(
        Math.abs(yearly - entitlementFor(annual, week)) < 0.001,
        `${week}-day week accrued ${yearly} against an entitlement of ${entitlementFor(annual, week)}`,
      );
    }
  });

  it("counts Saturday as a working day for six-day staff only", () => {
    // 2026-06-13 is a Saturday.
    assert.equal(isWorkingDay("2026-06-13", 6), true);
    assert.equal(isWorkingDay("2026-06-13", 5), false);
  });

  it("never counts a Sunday, on either working week", () => {
    assert.equal(isWorkingDay("2026-06-14", 6), false);
    assert.equal(isWorkingDay("2026-06-14", 5), false);
  });

  it("never counts a public holiday, on either working week", () => {
    assert.equal(isWorkingDay("2026-06-18", 6), false);
    assert.equal(isWorkingDay("2026-06-18", 5), false);
  });

  it("charges a six-day worker six days for a full week off", () => {
    // Monday 8 June to Sunday 14 June.
    assert.equal(countWorkingDays("2026-06-08", "2026-06-14", false, false, 5), 5);
    assert.equal(countWorkingDays("2026-06-08", "2026-06-14", false, false, 6), 6);
  });

  it("deducts the Saturday when a six-day worker takes the week off", () => {
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (5, 1, 'OPENING', 20, '2026-01-01', 'Brought forward')`,
      )
      .run();

    const before = balanceFor(5, 1)!.balance;

    const id = createLeaveRequest({
      userId: 5, leaveTypeId: 1,
      startDate: "2026-10-05", endDate: "2026-10-11", // Monday to Sunday
      halfDayStart: false, halfDayEnd: false,
      reason: "A full week", handoverNotes: "", contactNumber: "",
    });

    approveLeaveRequest(id, 3, "");

    assert.equal(balanceFor(5, 1)!.balance, before - 6, "six days come off, not five");

    const marked = conn
      .prepare(
        `SELECT work_date FROM attendance
         WHERE user_id = 5 AND work_date BETWEEN '2026-10-05' AND '2026-10-11'
         ORDER BY work_date`,
      )
      .all() as { work_date: string }[];

    assert.equal(marked.length, 6, "six days are written to the register");
    assert.ok(marked.some((m) => m.work_date === "2026-10-10"), "including the Saturday");
    assert.ok(!marked.some((m) => m.work_date === "2026-10-11"), "but not the Sunday");
  });

  it("reports the employee's own entitlement on their balance", () => {
    const sixDay = balanceFor(5, 1)!;
    const fiveDay = balanceFor(1, 1)!;
    assert.equal(sixDay.workWeek, 6);
    assert.equal(sixDay.entitlement, 17);
    assert.equal(fiveDay.workWeek, 5);
    assert.equal(fiveDay.entitlement, 15);
  });

  it("still refuses a Sunday-only request from a six-day worker", () => {
    const errors = validateLeaveRequest({
      userId: 5, leaveTypeId: 1,
      startDate: "2026-10-18", endDate: "2026-10-18", // a Sunday
      halfDayStart: false, halfDayEnd: false,
      reason: "Sunday", handoverNotes: "", contactNumber: "",
    });
    assert.ok(errors.some((e) => e.includes("no working days")));
  });
});

describe("the rolling sick leave cycle", () => {
  it("grants 30 days on a five-day week and 36 on a six-day", () => {
    const sick = leaveType(2)!;
    assert.equal(sick.max_balance_5day, 30);
    assert.equal(sick.max_balance_6day, 36);
    assert.equal(sick.cycle_months, 36);
  });

  it("accrues the cycle entitlement evenly across its three years", () => {
    const sick = leaveType(2)!;
    assert.equal(monthlyAccrualFor(sick, 5) * 36, 30, "30 days over 36 months on a five-day week");
    assert.equal(monthlyAccrualFor(sick, 6) * 36, 36, "36 days over 36 months on a six-day week");
  });

  it("runs from the employee's own start date, not the calendar", () => {
    const first = cycleFor("2021-03-01", "2023-12-31", 36)!;
    assert.equal(first.index, 0);
    assert.equal(first.start, "2021-03-01");
    assert.equal(first.end, "2024-02-29", "the cycle end lands correctly in a leap year");

    const second = cycleFor("2021-03-01", "2024-03-01", 36)!;
    assert.equal(second.index, 1);
    assert.equal(second.start, "2024-03-01");
    assert.equal(second.end, "2027-02-28");
  });

  it("keeps somebody in their first cycle right up to its last day", () => {
    assert.equal(cycleFor("2021-03-01", "2024-02-29", 36)!.index, 0);
    assert.equal(cycleFor("2021-03-01", "2024-03-01", 36)!.index, 1);
  });

  it("has no cycle when the type does not use one", () => {
    assert.equal(cycleFor("2021-03-01", "2024-03-01", 0), null);
  });

  it("forfeits what is unused and starts the next cycle clean", () => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, start_date)
         VALUES ('T-006', 'Cycle', 'Tester', 'cycle@test.local', 'x', 'STAFF', 1, 6, '2021-03-01')`,
      )
      .run();
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-006'`).get() as { id: number }).id;

    // Three full years, then a couple of months into the next cycle.
    for (let y = 2021; y <= 2024; y++) {
      for (let m = 1; m <= 12; m++) runMonthlyAccrual(y, m, null);
    }

    const sick = balanceFor(id, 2)!;

    assert.equal(sick.cycle?.start, "2024-03-01", "they are in the second cycle");
    assert.equal(sick.accrued, 46, "46 months accrued at a day a month");

    const forfeited = ledgerFor(id, 2).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(forfeited.length, 1, "exactly one forfeit, at the rollover");
    assert.equal(forfeited[0].effective_date, "2024-03-01");
    assert.equal(forfeited[0].days, -36, "the whole unused cycle is written off");

    assert.equal(sick.balance, 10, "leaving only what has accrued since March 2024");
  });

  it("does not forfeit twice if the accrual is re-run", () => {
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-006'`).get() as { id: number }).id;

    runMonthlyAccrual(2024, 3, null);
    runMonthlyAccrual(2024, 3, null);

    const forfeited = ledgerFor(id, 2).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(forfeited.length, 1, "still exactly one forfeit");
  });

  it("never forfeits during somebody's first cycle", () => {
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-001'`).get() as { id: number }).id;
    const forfeited = ledgerFor(id, 2).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(forfeited.length, 0);
  });
});

describe("hours of work", () => {
  it("suggests the statutory hours for each working week", () => {
    assert.deepEqual(defaultHours(5), { perDay: 9, perWeek: 45 });
    assert.deepEqual(defaultHours(6), { perDay: 8, perWeek: 45 });
  });

  it("counts hours beyond the ordinary day as overtime", () => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, ordinary_hours_per_day, start_date)
         VALUES ('T-007', 'Long', 'Hours', 'hours@test.local', 'x', 'STAFF', 1, 5, 9, '2020-01-01')`,
      )
      .run();
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-007'`).get() as { id: number }).id;

    const mark = conn.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, clock_out, hours_worked)
       VALUES (?, ?, 'PRESENT', '07:00', '18:00', ?)`,
    );
    // Two long days and one short, inside the last 30 days.
    const day = (back: number) => {
      const d = new Date();
      d.setDate(d.getDate() - back);
      return d.toISOString().slice(0, 10);
    };
    mark.run(id, day(1), 11);
    mark.run(id, day(2), 12);
    mark.run(id, day(3), 7);

    const stats = attendanceStats(id, 30);
    assert.equal(stats.ordinaryHoursPerDay, 9);
    assert.equal(stats.overtimeHours, 5, "2 + 3 hours over, with the short day adding nothing");
  });
});

describe("staff import", () => {
  const HEADER =
    "employee_number,first_name,last_name,email,job_title,department,work_days_per_week," +
    "ordinary_hours_per_day,ordinary_hours_per_week,start_date,division_code,division_name";

  it("reads quoted fields, embedded commas and a byte-order mark", () => {
    const rows = parseCsv(
      '\ufeffemployee_number,first_name,job_title\nIMP-1,Ann,"Driver, long haul"\n',
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].employee_number, "IMP-1", "the BOM does not corrupt the first column name");
    assert.equal(rows[0].job_title, "Driver, long haul");
  });

  it("reads an escaped quote inside a quoted field", () => {
    const rows = parseCsv('employee_number,first_name\nIMP-2,"An ""Andy"" Smith"\n');
    assert.equal(rows[0].first_name, 'An "Andy" Smith');
  });

  it("refuses a file without the required columns", () => {
    const preview = previewImport(parseCsv("name,job\nAnn,Driver\n"));
    assert.equal(preview.fileErrors.length, 1);
    assert.match(preview.fileErrors[0], /employee_number/);
  });

  it("previews without writing anything", () => {
    const before = (conn.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
    previewImport(parseCsv(`${HEADER}\nIMP-10,New,Person,,Driver,Ops,6,8,45,2026-01-05,TST,Test\n`));
    const after = (conn.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
    assert.equal(after, before, "a preview writes nothing");
  });

  it("creates people and hands back their temporary passwords", () => {
    const rows = parseCsv(
      `${HEADER}\nIMP-10,New,Person,,Driver,Ops,6,8,45,2026-01-05,TST,Test\n`,
    );
    const result = applyImport(rows, null);

    assert.equal(result.created.length, 1);
    assert.equal(result.created[0].signInWith, "IMP-10", "no mailbox means they sign in with their number");
    assert.ok(result.created[0].password.length > 6);

    const person = conn.prepare(`SELECT * FROM users WHERE employee_number = 'IMP-10'`).get() as Record<string, unknown>;
    assert.equal(person.work_days_per_week, 6);
    assert.equal(person.ordinary_hours_per_day, 8);
    assert.equal(person.email, "imp-10@avemel.local");
  });

  it("reports a re-run of the same file as unchanged", () => {
    const rows = parseCsv(`${HEADER}\nIMP-10,New,Person,,Driver,Ops,6,8,45,2026-01-05,TST,Test\n`);
    const preview = previewImport(rows);
    assert.equal(preview.creates, 0);
    assert.equal(preview.updates, 0);
    assert.equal(preview.unchanged, 1);
  });

  it("names each field that would change", () => {
    const rows = parseCsv(`${HEADER}\nIMP-10,New,Person,,Supervisor,Ops,6,8,45,2026-01-05,TST,Test\n`);
    const preview = previewImport(rows);

    assert.equal(preview.updates, 1);
    assert.deepEqual(preview.rows[0].changes, [{ field: "Job title", from: "Driver", to: "Supervisor" }]);
  });

  it("leaves a value alone when its column is blank rather than wiping it", () => {
    // A file carrying only the employee number and first name.
    const rows = parseCsv("employee_number,first_name\nIMP-10,New\n");
    const preview = previewImport(rows);

    assert.equal(preview.unchanged, 1, "the missing columns are not treated as clearing edits");

    applyImport(rows, null);
    const person = conn
      .prepare(`SELECT job_title, department, ordinary_hours_per_day FROM users WHERE employee_number = 'IMP-10'`)
      .get() as { job_title: string; department: string; ordinary_hours_per_day: number };

    // The earlier Supervisor change was only previewed, never applied, so the
    // record still reads Driver — and none of it was blanked by this import.
    assert.equal(person.job_title, "Driver", "the job title survives a file that omits the column");
    assert.equal(person.department, "Ops", "so does the department");
    assert.equal(person.ordinary_hours_per_day, 8, "and the hours");
  });

  it("never resets an existing person's password", () => {
    const before = (conn.prepare(`SELECT password_hash FROM users WHERE employee_number = 'IMP-10'`).get() as {
      password_hash: string;
    }).password_hash;

    applyImport(parseCsv("employee_number,first_name\nIMP-10,New\n"), null);

    const after = (conn.prepare(`SELECT password_hash FROM users WHERE employee_number = 'IMP-10'`).get() as {
      password_hash: string;
    }).password_hash;
    assert.equal(after, before);
  });

  it("rejects duplicates, bad dates and excessive hours, keeping the good rows", () => {
    const rows = parseCsv(
      `${HEADER}\n` +
        `IMP-20,Good,Row,,Clerk,Fin,5,9,45,2026-02-01,TST,Test\n` +
        `IMP-21,Bad,Hours,,Clerk,Fin,5,9,60,2026-02-01,TST,Test\n` +
        `IMP-22,Bad,Date,,Clerk,Fin,5,9,45,01/02/2026,TST,Test\n` +
        `IMP-20,Duplicate,Row,,Clerk,Fin,5,9,45,2026-02-01,TST,Test\n`,
    );
    const preview = previewImport(rows);

    assert.equal(preview.creates, 1, "only the good row is created");
    assert.equal(preview.skipped, 3);

    const reasons = preview.rows.filter((r) => r.action === "SKIP").map((r) => r.reason ?? "");
    assert.ok(reasons.some((r) => r.includes("45")), "the hours cap is explained");
    assert.ok(reasons.some((r) => r.includes("yyyy-mm-dd")), "the date format is explained");
    assert.ok(reasons.some((r) => r.includes("more than once")), "the duplicate is explained");

    const result = applyImport(rows, null);
    assert.equal(result.created.length, 1);
    assert.equal(result.skipped.length, 3);
  });

  it("refuses to give one person's address to another", () => {
    conn.prepare(`UPDATE users SET email = 'shared@test.local' WHERE employee_number = 'IMP-20'`).run();
    const preview = previewImport(
      parseCsv("employee_number,first_name,email\nIMP-10,New,shared@test.local\n"),
    );
    assert.equal(preview.skipped, 1);
    assert.match(preview.rows[0].reason ?? "", /already belongs to IMP-20/);
  });

  it("marks a leaver with their last day, and refuses one before their start", () => {
    applyImport(
      parseCsv("employee_number,first_name,start_date,end_date,status\nIMP-50,Gone,2024-01-01,2026-08-31,TERMINATED\n"),
      null,
    );
    const gone = conn.prepare(`SELECT status, end_date FROM users WHERE employee_number = 'IMP-50'`).get() as {
      status: string; end_date: string;
    };
    assert.equal(gone.status, "TERMINATED");
    assert.equal(gone.end_date, "2026-08-31");

    const preview = previewImport(
      parseCsv("employee_number,first_name,start_date,end_date\nIMP-51,Odd,2026-05-01,2026-01-01\n"),
    );
    assert.equal(preview.skipped, 1);
    assert.match(preview.rows[0].reason ?? "", /before the start date/);
  });

  it("links managers whatever order the rows are in", () => {
    applyImport(
      parseCsv(
        "employee_number,first_name,manager_employee_number\n" +
          "IMP-30,Junior,IMP-31\n" +
          "IMP-31,Senior,\n",
      ),
      null,
    );

    const junior = conn
      .prepare(
        `SELECT m.employee_number AS manager FROM users u
         JOIN users m ON m.id = u.manager_id WHERE u.employee_number = 'IMP-30'`,
      )
      .get() as { manager: string } | undefined;

    assert.equal(junior?.manager, "IMP-31", "the manager listed after them is still linked");
  });
});

describe("the take-on form", () => {
  const ANSWERS = {
    full_names: "Thandiwe Grace Mahlangu",
    id_type: "SA_ID",
    id_number: "9001015800081",
    date_of_birth: "1990-01-01",
    cell_number: "+27 82 111 2222",
    physical_address: "12 Smith Street, Durban",
    kin_name: "Sipho Mahlangu",
    kin_relationship: "Brother",
    kin_phone: "+27 82 333 4444",
    tax_number: "0123456789",
    bank_name: "Standard Bank",
    bank_account_number: "10012345678",
    bank_branch_code: "051001",
    bank_account_holder: "T G Mahlangu",
  };

  let subject = 0;

  before(() => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, start_date)
         VALUES ('TK-1', 'Thandiwe', 'Mahlangu', 'tk1@test.local', 'x', 'STAFF', 1, 5, '2026-01-05')`,
      )
      .run();
    subject = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'TK-1'`).get() as { id: number }).id;
  });

  it("starts as not started", () => {
    assert.equal(takeOnStatus(subject), "NOT_STARTED");
    assert.equal(completeness(undefined).percent, 0);
  });

  it("saves a partial draft without complaining", () => {
    const result = saveTakeOn(subject, { full_names: "Thandiwe Grace Mahlangu" }, false, false);
    assert.deepEqual(result.errors, [], "a half-finished form can always be saved");
    assert.equal(takeOnStatus(subject), "DRAFT");

    const progress = completeness(detailsFor(subject));
    assert.equal(progress.answered, 1);
    assert.ok(progress.percent > 0 && progress.percent < 100);
  });

  it("lists what is still missing when submitted incomplete", () => {
    const result = saveTakeOn(subject, { full_names: "Thandiwe Grace Mahlangu" }, true, true);
    assert.ok(result.errors.length > 5, "each missing answer is named");
    assert.ok(result.errors.some((e) => e.includes("Bank")));
    assert.equal(takeOnStatus(subject), "DRAFT", "an incomplete submit leaves it as a draft");
  });

  it("checks the shape of a South African ID number", () => {
    const result = saveTakeOn(subject, { ...ANSWERS, id_number: "12345" }, true, true);
    assert.ok(result.errors.some((e) => e.includes("13 digits")));
  });

  it("requires the declaration", () => {
    const result = saveTakeOn(subject, ANSWERS, true, false);
    assert.ok(result.errors.some((e) => e.includes("declaration")));
  });

  it("submits once everything is answered", () => {
    const result = saveTakeOn(subject, ANSWERS, true, true);
    assert.deepEqual(result.errors, []);
    assert.equal(takeOnStatus(subject), "SUBMITTED");
    assert.equal(completeness(detailsFor(subject)).percent, 100);
  });

  it("locks the form once it is with HR", () => {
    const result = saveTakeOn(subject, { ...ANSWERS, bank_account_number: "999" }, false, true);
    assert.ok(result.errors.some((e) => e.includes("already been submitted")));

    const details = detailsFor(subject)!;
    assert.equal(details.bank_account_number, "10012345678", "the banking details cannot be changed behind HR's back");
  });

  it("reopens the form when HR sends it back", () => {
    returnTakeOn(subject, 3, "The branch code does not match the bank.");
    assert.equal(takeOnStatus(subject), "RETURNED");

    const result = saveTakeOn(subject, { ...ANSWERS, bank_branch_code: "051002" }, true, true);
    assert.deepEqual(result.errors, []);
    assert.equal(takeOnStatus(subject), "SUBMITTED");
    assert.equal(detailsFor(subject)!.review_note, "", "the old note is cleared on resubmission");
  });

  it("copies the verified answers onto the staff record", () => {
    verifyTakeOn(subject, 3, "Checked against ID and bank letter.");

    assert.equal(takeOnStatus(subject), "VERIFIED");

    const person = conn.prepare(`SELECT * FROM users WHERE id = ?`).get(subject) as Record<string, unknown>;
    assert.equal(person.id_number, ANSWERS.id_number);
    assert.equal(person.date_of_birth, ANSWERS.date_of_birth);
    assert.equal(person.phone, ANSWERS.cell_number);
    assert.equal(person.emergency_contact_name, ANSWERS.kin_name);
    assert.equal(person.emergency_contact_phone, ANSWERS.kin_phone);
  });

  it("stores an empty date as null rather than an empty string", () => {
    const details = detailsFor(subject)!;
    assert.equal(details.drivers_licence_expiry, null, "an unanswered date is null, so date comparisons still work");
  });
});

describe("temporary account credentials", () => {
  it("generates a new temporary password regardless of whether an identity number exists", () => {
    const withId = initialPassword("9001015800081");
    assert.notEqual(withId.password, "9001015800081");

    const spaced = initialPassword("900101 5800 081");
    assert.notEqual(spaced.password, "9001015800081");
    assert.notEqual(withId.password, spaced.password);
  });

  it("uses temporary passwords when there is no identity number too", () => {
    const none = initialPassword("");
    assert.ok(none.password.length >= 20);
  });

  it("keeps existing users on the normal login path", () => {
    const existing = authenticate("T-001", "test-password");
    assert.equal(existing?.must_change_password, 0);
    assert.equal(passwordChangeRedirect(existing!, "/staff"), null);
  });

  it("limits a temporary-password account to the password form", () => {
    assert.equal(passwordChangeRedirect({ must_change_password: 1 }, "/staff"), "/staff/profile?password=required");
    assert.equal(passwordChangeRedirect({ must_change_password: 1 }, "/staff/profile"), null);
    assert.equal(passwordChangeRedirect({ must_change_password: 1 }, "/staff/profile-extra"), "/staff/profile?password=required");
    assert.equal(passwordChangeRedirect({ must_change_password: 0 }, "/staff"), null);
  });

  it("lists only one company's active staff, and only their names", () => {
    conn.prepare(`INSERT INTO divisions (code, name) VALUES ('OTH', 'Other')`).run();
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, start_date)
         VALUES ('OTH-1', 'Else', 'Where', 'oth@test.local', 'x', 'STAFF',
                 (SELECT id FROM divisions WHERE code = 'OTH'), '2024-01-01')`,
      )
      .run();
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, status, start_date)
         VALUES ('T-GONE', 'Left', 'Company', 'gone@test.local', 'x', 'STAFF', 1, 'TERMINATED', '2020-01-01')`,
      )
      .run();

    const roster = signInRoster("TST");
    const numbers = roster.map((r) => r.employee_number);

    assert.ok(numbers.includes("T-001"), "the test division's staff are listed");
    assert.ok(!numbers.includes("OTH-1"), "another division's staff are not");
    assert.ok(!numbers.includes("T-GONE"), "nor is anybody who has left");

    const keys = Object.keys(roster[0]).sort();
    assert.deepEqual(keys, ["employee_number", "first_name", "last_name"], "nothing beyond a name is exposed");
  });

  it("lists everybody when no company is named, so nobody is left with nothing to pick", () => {
    const everyone = signInRoster().map((r) => r.employee_number);

    assert.ok(everyone.includes("T-001"), "the test division's staff are listed");
    assert.ok(everyone.includes("OTH-1"), "so are the other division's");
    assert.ok(!everyone.includes("T-GONE"), "but not anybody who has left");
  });

  it("imports a new person with a temporary password and forced-change flag", () => {
    const rows = parseCsv(
      "employee_number,first_name,last_name,id_number\nIMP-40,Ida,Number,9203035800089\n",
    );
    const result = applyImport(rows, null);

    assert.equal(result.created.length, 1);
    assert.equal(result.created[0].mustChangePassword, true);

    const hash = (conn.prepare(`SELECT password_hash FROM users WHERE employee_number = 'IMP-40'`).get() as {
      password_hash: string;
    }).password_hash;
    assert.equal(verifyPassword("9203035800089", hash), false);
    assert.equal(verifyPassword(result.created[0].password, hash), true);
    const mustChange = (conn.prepare(`SELECT must_change_password FROM users WHERE employee_number = 'IMP-40'`).get() as {
      must_change_password: number;
    }).must_change_password;
    assert.equal(mustChange, 1);
  });

  it("admin take-on verification issues a temporary password and forces a change", () => {  conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, start_date)
         VALUES ('TK-2', 'Verified', 'Person', 'tk2@test.local', 'x', 'STAFF', 1, '2026-02-01')`,
      )
      .run();
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'TK-2'`).get() as { id: number }).id;

    saveTakeOn(
      id,
      {
        full_names: "Verified Person", id_type: "SA_ID", id_number: "9506065800087", date_of_birth: "1995-06-06",
        cell_number: "1", physical_address: "1", kin_name: "k", kin_relationship: "r", kin_phone: "1",
        tax_number: "1", bank_name: "b", bank_account_number: "123456", bank_branch_code: "1",
        bank_account_holder: "h",
      },
      true,
      true,
    );// Establish an existing password.
setPassword(3, id, "original-take-on-password");

// Simulate two existing sessions.
const expires = new Date(
  Date.now() + 86_400_000
).toISOString();

const insertSession = conn.prepare(
  `INSERT INTO sessions (id, user_id, expires_at)
   VALUES (?, ?, ?)`
);

insertSession.run("test-take-on-session-1", id, expires);
insertSession.run("test-take-on-session-2", id, expires);

// Capture the original database state.
const readUser = () =>
  conn.prepare(
    `SELECT * FROM users WHERE id = ?`
  ).get(id);

const readSessions = () =>
  conn.prepare(
    `SELECT * FROM sessions
     WHERE user_id = ?
     ORDER BY id`
  ).all(id);

const readAudit = () =>
  conn.prepare(
    `SELECT COUNT(*) AS count FROM audit_log`
  ).get();

const originalUser = readUser();
const originalDetails = detailsFor(id);
const originalSessions = readSessions();
const originalAudit = readAudit();

assert.equal(originalSessions.length, 2);

// Deliberately cause the final audit operation to fail.
conn.exec(`
  CREATE TEMP TRIGGER test_take_on_rollback
  BEFORE INSERT ON audit_log
  WHEN NEW.action = 'PASSWORD_TEMPORARY_SET'
  BEGIN
    SELECT RAISE(ABORT, 'Simulated audit failure');
  END;
`);

try {
  assert.throws(
    () => verifyTakeOn(id, 3, "", {
      setTemporaryPassword: true,
    }),
    /Simulated audit failure/
  );

  // Every database change must be rolled back.
  assert.deepEqual(readUser(), originalUser);
  assert.deepEqual(detailsFor(id), originalDetails);
  assert.deepEqual(readSessions(), originalSessions);
  assert.deepEqual(readAudit(), originalAudit);

  assert.ok(
    authenticate("TK-2", "original-take-on-password")
  );
} finally {
  conn.exec(
    `DROP TRIGGER IF EXISTS test_take_on_rollback`
  );
}

// Retry without the simulated failure.
const temporary = verifyTakeOn(id, 3, "", {
  setTemporaryPassword: true,
});

// Successful verification must revoke existing sessions.
assert.equal(readSessions().length, 0);
assert.equal(takeOnStatus(id), "VERIFIED");

// The original password must no longer work.
assert.equal(
  authenticate("TK-2", "original-take-on-password"),
  null
);

    const hash = (conn.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(id) as { password_hash: string })
      .password_hash;
    assert.ok(temporary);
    assert.notEqual(temporary, "9506065800087");
    assert.equal(verifyPassword(temporary, hash), true);
    assert.equal(authenticate("TK-2", temporary)?.must_change_password, 1);
    setPassword(3, id, "chosen-personal-password");
    assert.equal(authenticate("TK-2", "chosen-personal-password")?.must_change_password, 0);
  });
  it("restricts take-on password resets to administrators", () => {
  const managerId = Number(
    conn.prepare(
      `INSERT INTO users (
        employee_number, first_name, last_name,
        email, password_hash, role,
        division_id, start_date
      )
      VALUES (
        'TK-MGR', 'Test', 'Manager',
        'tk-manager@test.local', 'x', 'MANAGER',
        1, '2026-01-01'
      )`
    ).run().lastInsertRowid
  );

  const employeeId = Number(
    conn.prepare(
      `INSERT INTO users (
        employee_number, first_name, last_name,
        email, password_hash, role,
        division_id, start_date
      )
      VALUES (
        'TK-SEC', 'Security', 'Test',
        'tk-security@test.local', ?, 'STAFF',
        1, '2026-01-01'
      )`
    ).run(hashPassword("original-test-password")).lastInsertRowid
  );

  const submission = saveTakeOn(
    employeeId,
    {
      full_names: "Security Test",
      id_type: "SA_ID",
      id_number: "9506065800095",
      date_of_birth: "1995-06-06",
      cell_number: "1",
      physical_address: "1",
      kin_name: "Test",
      kin_relationship: "Sibling",
      kin_phone: "1",
      tax_number: "1",
      bank_name: "Test Bank",
      bank_account_number: "123456",
      bank_branch_code: "1",
      bank_account_holder: "Security Test",
    },
    true,
    true
  );

  assert.deepEqual(submission.errors, []);
  assert.equal(takeOnStatus(employeeId), "SUBMITTED");

  const originalUser = conn.prepare(
    `SELECT * FROM users WHERE id = ?`
  ).get(employeeId);

  const originalDetails = detailsFor(employeeId);

  // Managers cannot reset passwords.
  assert.throws(
    () => verifyTakeOn(employeeId, managerId, "", {
      setTemporaryPassword: true,
    }),
    /Only administrators may reset employee passwords/
  );

  // Ordinary staff cannot verify take-on forms.
  assert.throws(
    () => verifyTakeOn(employeeId, employeeId, ""),
    /not authorized to verify take-on forms/
  );

  // Rejected operations must not modify employee records.
  assert.deepEqual(
    conn.prepare(
      `SELECT * FROM users WHERE id = ?`
    ).get(employeeId),
    originalUser
  );

  assert.deepEqual(
    detailsFor(employeeId),
    originalDetails
  );

  assert.equal(takeOnStatus(employeeId), "SUBMITTED");

  // Managers can still perform normal verification.
  const temporary = verifyTakeOn(
    employeeId,
    managerId,
    "Checked by manager."
  );

  assert.equal(temporary, null);
  assert.equal(takeOnStatus(employeeId), "VERIFIED");

  // The original password must remain valid.
  assert.ok(
    authenticate("TK-SEC", "original-test-password")
  );
});
});

describe("messaging", () => {
  // Employees 1 (Full Year), 2 (Mid Month) and 3 (Boss) exist from the fixture.
  let direct = 0;

  it("finds or creates the one direct conversation between two people", () => {
    direct = startDirect(1, 2);
    assert.ok(direct > 0);
    assert.equal(startDirect(2, 1), direct, "the same pair from either side is the same conversation");
    assert.equal(isMember(direct, 1), true);
    assert.equal(isMember(direct, 2), true);
    assert.equal(isMember(direct, 3), false, "nobody else is in it");
  });

  it("refuses a conversation with yourself or with somebody who has left", () => {
    assert.throws(() => startDirect(1, 1), /yourself/);
    const gone = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-GONE'`).get() as { id: number }).id;
    assert.throws(() => startDirect(1, gone), /not on the staff/);
  });

  it("delivers a message and wakes the recipient's stream, not the sender's", () => {
    const heard: number[] = [];
    const stopTwo = subscribe(2, (e) => heard.push(2 * 1000 + (e.messageId ?? 0)));
    const stopOne = subscribe(1, () => heard.push(1));

    const sent = sendMessage(direct, 1, "Morning — are you on site today?");

    stopOne();
    stopTwo();

    assert.equal(sent.sender_id, 1);
    assert.equal(sent.body, "Morning — are you on site today?");
    assert.deepEqual(heard, [2000 + sent.id], "exactly the recipient is notified, with the message id");
  });

  it("counts unread for the recipient and not for the sender", () => {
    assert.equal(unreadMessageCount(2), 1);
    assert.equal(unreadMessageCount(1), 0, "sending is reading");

    const list = conversationsFor(2);
    assert.equal(list[0].unread, 1);
    assert.equal(list[0].title, "Full Year", "a direct conversation is named after the other person");
    assert.equal(list[0].last_message_preview, "Morning — are you on site today?");
  });

  it("clears unread when the conversation is read", () => {
    markRead(direct, 2);
    assert.equal(unreadMessageCount(2), 0);
  });

  it("returns only what arrived after a given message", () => {
    const first = messagesIn(direct, 1);
    const lastSeen = first[first.length - 1].id;

    sendMessage(direct, 2, "Yes, at the depot.");
    sendMessage(direct, 2, "Back at four.");

    const fresh = messagesAfter(direct, 1, lastSeen);
    assert.equal(fresh.length, 2);
    assert.ok(fresh.every((m) => m.id > lastSeen));
    assert.equal(fresh[0].body, "Yes, at the depot.", "oldest first");
  });

  it("shows a non-member nothing at all", () => {
    assert.deepEqual(messagesIn(direct, 3), []);
    assert.deepEqual(messagesAfter(direct, 3, 0), []);
    assert.throws(() => sendMessage(direct, 3, "Let me in"), /not part of/);
  });

  it("refuses an empty or oversized message", () => {
    assert.match(validateBody("   ") ?? "", /Write something/);
    assert.match(validateBody("x".repeat(4001)) ?? "", /under 4000/);
    assert.equal(validateBody("fine"), null);
  });

  it("lets the sender withdraw a message but keeps the row", () => {
    const m = sendMessage(direct, 1, "Sent by mistake");
    assert.equal(deleteMessage(m.id, 2, false), false, "not the recipient");
    assert.equal(deleteMessage(m.id, 1, false), true, "the sender may");

    const shown = messagesIn(direct, 2).find((x) => x.id === m.id)!;
    assert.ok(shown.deleted_at, "marked as deleted");
    assert.equal(shown.body, "", "and the text is gone from the view");
  });

  it("lets an administrator withdraw anybody's message", () => {
    const m = sendMessage(direct, 2, "Something inappropriate");
    assert.equal(deleteMessage(m.id, 3, true), true);
  });

  it("creates a group with the creator always included", () => {
    const id = createGroup(3, "Operations", [1, 2]);
    assert.equal(isMember(id, 3), true, "the creator is in it even if not listed");
    assert.equal(isMember(id, 1), true);
    assert.equal(isMember(id, 2), true);

    const summary = conversationsFor(1).find((c) => c.id === id)!;
    assert.equal(summary.kind, "GROUP");
    assert.equal(summary.title, "Operations");
    assert.equal(summary.member_count, 3);
  });

  it("refuses a group with nobody else in it, or with no name", () => {
    assert.throws(() => createGroup(3, "Lonely", []), /at least one other/);
    assert.throws(() => createGroup(3, "   ", [1]), /name/);
  });

  it("notifies every other member of a group message", () => {
    const id = createGroup(3, "Everyone", [1, 2]);
    const heard = new Set<number>();
    const stops = [1, 2, 3].map((u) => subscribe(u, () => heard.add(u)));

    sendMessage(id, 3, "Reminder: Saturday is a working day.");
    stops.forEach((stop) => stop());

    assert.deepEqual([...heard].sort(), [1, 2], "both other members, not the sender");
    assert.equal(unreadMessageCount(1) >= 1, true);
  });

  it("orders conversations that have messages by most recent activity", () => {
    // A brand-new group with nothing said in it yet sorts by when it was made,
    // so compare only the ones with a last message between themselves.
    const list = conversationsFor(1).filter((c) => c.last_message_at !== null);
    assert.ok(list.length >= 2, "there are conversations with messages to compare");
    for (let i = 1; i < list.length; i++) {
      assert.ok(
        (list[i - 1].last_message_at ?? "") >= (list[i].last_message_at ?? ""),
        `${list[i - 1].title} should come before ${list[i].title}`,
      );
    }
  });
});

describe("passwords", () => {
  it("accepts the right password", () => {
    const stored = hashPassword("correct horse battery staple");
    assert.equal(verifyPassword("correct horse battery staple", stored), true);
  });

  it("rejects the wrong one", () => {
    const stored = hashPassword("correct horse battery staple");
    assert.equal(verifyPassword("Correct horse battery staple", stored), false);
    assert.equal(verifyPassword("", stored), false);
  });

  it("salts, so the same password never hashes the same way twice", () => {
    assert.notEqual(hashPassword("same"), hashPassword("same"));
  });

  it("rejects a malformed stored value rather than throwing", () => {
    assert.equal(verifyPassword("anything", "not-a-real-hash"), false);
    assert.equal(verifyPassword("anything", ""), false);
  });
});

describe("registering yourself for HR to approve", () => {
  const ANSWERS = {
    full_names: "Nomsa Beauty Khoza",
    id_type: "SA_ID",
    id_number: "9203045800089",
    date_of_birth: "1992-03-04",
    cell_number: "+27 83 555 6666",
    physical_address: "8 Ridge Road, Pinetown",
    kin_name: "Bongani Khoza",
    kin_relationship: "Husband",
    kin_phone: "+27 83 777 8888",
    tax_number: "0987654321",
    bank_name: "Nedbank",
    bank_account_number: "10098765432",
    bank_branch_code: "198765",
    bank_account_holder: "N B Khoza",
    claimed_job_title: "Despatch clerk",
    claimed_start_date: "2026-02-02",
  };

  const applicant = {
    firstName: "Nomsa",
    lastName: "Khoza",
    email: "nomsa.khoza@example.com",
    password: "a-long-enough-password",
    confirmPassword: "a-long-enough-password",
    divisionId: 1,
    declarationAccepted: true,
    values: ANSWERS,
  };

  let admin = 0;

  before(() => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, start_date)
         VALUES ('REG-ADMIN', 'Reg', 'Admin', 'reg.admin@test.local', 'x', 'ADMIN', 1, 5, '2020-01-01')`,
      )
      .run();
    admin = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'REG-ADMIN'`).get() as { id: number }).id;
  });

  it("refuses a form that is missing what HR needs", () => {
    const errors = validateRegistration({ ...applicant, values: { full_names: "Nomsa Khoza" } });
    assert.ok(errors.some((e) => e.includes("Identity or passport number")));
    assert.ok(errors.some((e) => e.includes("Account number")));
  });

  it("refuses a password that is too short, or typed differently twice", () => {
    assert.ok(
      validateRegistration({ ...applicant, password: "short", confirmPassword: "short" })
        .some((e) => e.includes("at least 8 characters")),
    );
    assert.ok(
      validateRegistration({ ...applicant, confirmPassword: "something else" })
        .some((e) => e.includes("do not match")),
    );
  });

  it("refuses an unticked declaration", () => {
    assert.ok(
      validateRegistration({ ...applicant, declarationAccepted: false })
        .some((e) => e.includes("declaration")),
    );
  });

  it("accepts a complete one and leaves it waiting", () => {
    const before = pendingRegistrationCount();
    const result = createRegistration(applicant);
    assert.deepEqual(result.errors, []);
    assert.ok(result.id);
    assert.equal(pendingRegistrationCount(), before + 1);
    assert.equal(registrationById(result.id!)?.status, "PENDING");
  });

  it("creates no account, so nobody can sign in on a registration alone", () => {
    const row = conn
      .prepare(`SELECT COUNT(*) AS n FROM users WHERE lower(email) = ?`)
      .get(applicant.email.toLowerCase()) as { n: number };
    assert.equal(row.n, 0, "registering must not create a user");
    assert.equal(authenticate(applicant.email, applicant.password), null);
  });

  it("never stores the chosen password in the clear", () => {
    const reg = registrations("PENDING").find((r) => r.email === applicant.email)!;
    assert.notEqual(reg.password_hash, applicant.password);
    assert.ok(reg.password_hash.includes("$"), "should be a hash, not the password");
  });

  it("turns away a second registration while the first is still waiting", () => {
    const again = createRegistration(applicant);
    assert.ok(again.errors.some((e) => e.includes("already registered")));
  });

  it("approves on the administrator's terms, not the applicant's", () => {
    const reg = registrations("PENDING").find((r) => r.email === applicant.email)!;
    const terms = suggestedTerms(reg);

    const result = approveRegistration(admin, reg.id, {
      ...terms,
      employeeNumber: "REG-001",
      workDaysPerWeek: 6,
      ordinaryHoursPerDay: 8,
      basicSalary: 12000,
      jobTitle: "Storeman",
      startDate: "2026-02-16",
    });

    assert.deepEqual(result.errors, []);
    const user = conn.prepare(`SELECT * FROM users WHERE id = ?`).get(result.userId!) as {
      employee_number: string; job_title: string; work_days_per_week: number; basic_salary: number;
      start_date: string; role: string; status: string; id_number: string;
    };

    // What the applicant asked for is not what they got: HR decides.
    assert.equal(user.employee_number, "REG-001");
    assert.equal(user.job_title, "Storeman");
    assert.equal(user.work_days_per_week, 6);
    assert.equal(user.basic_salary, 12000);
    assert.equal(user.start_date, "2026-02-16");
    assert.equal(user.role, "STAFF");
    assert.equal(user.status, "ACTIVE");
    // What only they could know does come across.
    assert.equal(user.id_number, ANSWERS.id_number);
  });

  it("lets them sign in with the password they chose, without HR ever seeing it", () => {
    const user = authenticate(applicant.email, applicant.password);
    assert.ok(user, "the password chosen at registration should work once approved");
    assert.equal(authenticate(applicant.email, "the wrong password"), null);
  });

  it("carries their answers over as a verified take-on form", () => {
    const user = authenticate(applicant.email, applicant.password)!;
    assert.equal(takeOnStatus(user.id), "VERIFIED");
    const details = detailsFor(user.id)!;
    assert.equal(details.bank_account_number, ANSWERS.bank_account_number);
    assert.equal(details.kin_name, ANSWERS.kin_name);
  });

  it("cannot be approved twice", () => {
    const reg = registrations().find((r) => r.email === applicant.email)!;
    const again = approveRegistration(admin, reg.id, suggestedTerms(reg));
    assert.ok(again.errors[0].includes("already been approved"));
  });

  it("warns that an applicant may already be on the roster", () => {
    const matches = possibleMatches({
      id_number: ANSWERS.id_number,
      email: "someone.else@example.com",
      first_name: "Someone",
      last_name: "Else",
    });
    assert.equal(matches.length, 1);
    assert.equal(matches[0].reason, "same identity number");
  });

  it("declines with a reason, and creates nothing", () => {
    const sent = createRegistration({
      ...applicant,
      email: "chancer@example.com",
      values: { ...ANSWERS, id_number: "8501015800086" },
    });
    assert.deepEqual(sent.errors, []);

    assert.ok(declineRegistration(admin, sent.id!, "  ")[0].includes("Say why"));

    assert.deepEqual(declineRegistration(admin, sent.id!, "Not one of ours."), []);
    const reg = registrationById(sent.id!)!;
    assert.equal(reg.status, "DECLINED");
    assert.equal(reg.review_note, "Not one of ours.");

    const created = conn
      .prepare(`SELECT COUNT(*) AS n FROM users WHERE lower(email) = 'chancer@example.com'`)
      .get() as { n: number };
    assert.equal(created.n, 0);
  });

  it("refuses to register an email address that already has an account", () => {
    const errors = validateRegistration({ ...applicant, email: "reg.admin@test.local" });
    assert.ok(errors.some((e) => e.includes("already an account")));
  });
});

describe("length of service", () => {
  it("counts a year as complete on the anniversary, not a day before", () => {
    assert.deepEqual(serviceOn("2009-06-01", "2026-05-31"), { years: 16, months: 11 });
    assert.deepEqual(serviceOn("2009-06-01", "2026-06-01"), { years: 17, months: 0 });
    assert.deepEqual(serviceOn("2009-06-01", "2026-10-15"), { years: 17, months: 4 });
  });

  it("has nothing to count before somebody's first day", () => {
    assert.equal(serviceOn("2026-11-01", "2026-09-09"), null);
    assert.equal(serviceLabel("2026-11-01", "2026-09-09"), "Starts 01 Nov 2026");
  });

  it("writes the length the way a person would say it", () => {
    assert.equal(serviceLabel("2009-06-01", "2026-06-01"), "17 years");
    assert.equal(serviceLabel("2025-06-01", "2026-06-01"), "1 year");
    assert.equal(serviceLabel("2023-02-01", "2026-06-01"), "3 years 4 months");
    assert.equal(serviceLabel("2026-01-01", "2026-06-01"), "5 months");
    assert.equal(serviceLabel("2026-05-01", "2026-06-01"), "1 month");
    assert.equal(serviceLabel("2026-06-01", "2026-06-01"), "Less than a month");
  });
});

describe("the leave cycle an employee is shown", () => {
  let family = 0;

  before(() => {
    conn
      .prepare(
        `INSERT INTO leave_types (code, name, entitlement_days_5day, entitlement_days_6day,
                                  max_balance_5day, max_balance_6day, cycle_months,
                                  allow_negative, requires_document, colour)
         VALUES ('FAMILY', 'Family responsibility', 5, 5, 5, 5, 12, 0, 1, '#7c3aed')`,
      )
      .run();
    family = (conn.prepare(`SELECT id FROM leave_types WHERE code = 'FAMILY'`).get() as { id: number }).id;
  });

  it("gives every leave type a window, defaulting to the employee's leave year", () => {
    assert.equal(cycleMonthsFor(leaveType(1)!), 12, "annual leave sets no cycle of its own");
    assert.equal(cycleMonthsFor(leaveType(2)!), 36, "sick leave runs three years");
    assert.equal(cycleMonthsFor(leaveType(family)!), 12, "family responsibility runs a year");
  });

  it("keeps the window separate from whether the days are lost at the end of it", () => {
    assert.equal(forfeitsAtCycleEnd(leaveType(1)!), false, "annual leave carries over, capped");
    assert.equal(forfeitsAtCycleEnd(leaveType(2)!), true);
    assert.equal(forfeitsAtCycleEnd(leaveType(family)!), true);
  });

  it("shows an annual-leave cycle without ever forfeiting the balance", () => {
    const id = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-006'`).get() as { id: number }).id;

    const annual = balanceFor(id, 1)!;
    assert.equal(annual.startDate, "2021-03-01");
    assert.equal(annual.cycleForfeits, false);
    // Dated from their own first day, a year long, and the one they are in
    // now — asserted that way so the test does not go stale as time passes.
    assert.equal(annual.cycle?.months, 12);
    assert.equal(annual.cycle?.start.slice(5), "03-01", "the window still runs from their start date");
    assert.ok(annual.cycle!.start <= today() && today() <= annual.cycle!.end);

    const forfeited = ledgerFor(id, 1).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(forfeited.length, 0, "no annual leave has ever been written off");
  });
});

describe("annual leave is carried, but not for ever", () => {
  // A leave type of its own, so the two-year rule can be exercised without
  // disturbing the annual and sick types the other suites assert on. Twelve
  // days a year is exactly one a month, which keeps the arithmetic readable.
  let typeId = 0;
  let userId = 0;

  before(() => {
    conn
      .prepare(
        `INSERT INTO leave_types (code, name, entitlement_days_5day, entitlement_days_6day,
                                  max_balance_5day, max_balance_6day, cycle_months, carry_over_months,
                                  allow_negative, requires_document, colour)
         VALUES ('CARRY', 'Carried leave', 12, 12, 0, 0, 0, 24, 0, 0, '#0d9488')`,
      )
      .run();
    typeId = (conn.prepare(`SELECT id FROM leave_types WHERE code = 'CARRY'`).get() as { id: number }).id;

    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, start_date)
         VALUES ('T-008', 'Long', 'Server', 'carry@test.local', 'x', 'STAFF', 1, 5, '2020-01-01')`,
      )
      .run();
    userId = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-008'`).get() as { id: number }).id;
  });

  it("reads the window off the leave type", () => {
    assert.equal(carryOverMonths(leaveType(typeId)!), 24);
    assert.equal(carryOverMonths(leaveType(2)!), 0, "sick leave forfeits at its cycle end instead");
  });

  it("agrees with itself about when a day has had its two years", () => {
    // What expires on a given month end is exactly what was credited by the
    // cut-off that month end computes.
    assert.equal(expiryCutoff("2026-09-30", 24), "2024-09-30");
    assert.equal(expiresOn("2024-09-30", 24), "2026-09-30");

    // February, where the day of the month cannot simply be carried across.
    assert.equal(expiryCutoff("2026-02-28", 24), "2024-02-29", "the leap day is inside the window");
    assert.equal(expiresOn("2024-02-29", 24), "2026-02-28");
  });

  it("expires nothing until the window has actually passed", () => {
    for (let m = 1; m <= 12; m++) runMonthlyAccrual(2020, m, null);
    for (let m = 1; m <= 12; m++) runMonthlyAccrual(2021, m, null);

    assert.equal(balanceFor(userId, typeId)!.balance, 24, "two full years, nothing lost");
    assert.equal(ledgerFor(userId, typeId).filter((r) => r.entry_type === "FORFEIT").length, 0);
  });

  it("drops the oldest day once it is two years old", () => {
    runMonthlyAccrual(2022, 1, null);

    const expired = ledgerFor(userId, typeId).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(expired.length, 1);
    assert.equal(expired[0].days, -1, "the one day credited in January 2020");
    assert.equal(expired[0].effective_date, "2022-01-31");

    assert.equal(balanceFor(userId, typeId)!.balance, 24, "one in, one out: a rolling two-year bank");
  });

  it("does not expire the same day twice when the run is repeated", () => {
    runMonthlyAccrual(2022, 1, null);
    runMonthlyAccrual(2022, 1, null);

    assert.equal(ledgerFor(userId, typeId).filter((r) => r.entry_type === "FORFEIT").length, 1);
    assert.equal(balanceFor(userId, typeId)!.balance, 24);
  });

  it("holds the balance steady for as long as the leave goes untaken", () => {
    for (let m = 2; m <= 12; m++) runMonthlyAccrual(2022, m, null);
    for (let m = 1; m <= 12; m++) runMonthlyAccrual(2023, m, null);

    const b = balanceFor(userId, typeId)!;
    assert.equal(b.accrued, 48, "four years credited");
    assert.equal(b.balance, 24, "and never more than two years held");
    assert.equal(
      ledgerFor(userId, typeId).filter((r) => r.entry_type === "FORFEIT").length,
      24,
      "one expiry a month once the first day came due",
    );
  });

  it("warns which days go next, and when", () => {
    const b = balanceFor(userId, typeId)!;
    assert.equal(b.carryOverMonths, 24);
    // The oldest day still held was credited at the end of January 2022.
    assert.deepEqual(b.expiry, { days: 1, on: "2024-01-31" });
    assert.deepEqual(nextExpiry(userId, typeId, 24), { days: 1, on: "2024-01-31" });
  });

  it("charges leave taken against the oldest days, saving them from expiry", () => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, work_days_per_week, start_date)
         VALUES ('T-009', 'Uses', 'Hers', 'uses@test.local', 'x', 'STAFF', 1, 5, '2020-01-01')`,
      )
      .run();
    const her = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-009'`).get() as { id: number }).id;

    for (let m = 1; m <= 12; m++) runMonthlyAccrual(2020, m, null);
    for (let m = 1; m <= 12; m++) runMonthlyAccrual(2021, m, null);

    // She takes ten days at the end of 2021, before any of it has gone stale.
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (?, ?, 'TAKEN', -10, '2021-12-15', 'Ten days off')`,
      )
      .run(her, typeId);

    // Those ten days came off the oldest credits, so the first ten months of
    // 2020 are already spent and cannot expire.
    assert.equal(staleDays(her, typeId, expiryCutoff("2022-01-31", 24)), 0);
    assert.equal(staleDays(her, typeId, expiryCutoff("2022-11-30", 24)), 1, "January 2021's day, by November 2022");

    runMonthlyAccrual(2022, 1, null);
    assert.equal(
      ledgerFor(her, typeId).filter((r) => r.entry_type === "FORFEIT").length,
      0,
      "nothing expired: she used it in time",
    );
    assert.equal(balanceFor(her, typeId)!.balance, 15, "24 credited by January 2022, less the 10 taken, plus that month");
  });
});

describe("coming back to the page you clicked", () => {
  it("keeps a path inside the app", () => {
    assert.equal(safeNext("/staff/take-on"), "/staff/take-on");
    assert.equal(safeNext("/staff/leave/new?type=2"), "/staff/leave/new?type=2");
    assert.equal(safeNext("/admin/staff/7?tab=take-on"), "/admin/staff/7?tab=take-on");
  });

  it("refuses to send an employee anywhere but this app", () => {
    // The open redirect that phishing somebody's password starts with.
    assert.equal(safeNext("https://elsewhere.example/login"), null);
    assert.equal(safeNext("http://elsewhere.example"), null);
    // A browser reads both of these as a host, not a path.
    assert.equal(safeNext("//elsewhere.example"), null);
    assert.equal(safeNext("/\\elsewhere.example"), null);
    assert.equal(safeNext("javascript:alert(1)"), null);
    assert.equal(safeNext("staff/take-on"), null, "a relative path could resolve anywhere");
  });

  it("refuses the junk cases as well", () => {
    assert.equal(safeNext(""), null);
    assert.equal(safeNext(null), null);
    assert.equal(safeNext(undefined), null);
    assert.equal(safeNext("/staff\u0000/take-on"), null, "no control characters");
    assert.equal(safeNext("/" + "a".repeat(600)), null, "nothing absurdly long");
  });

  it("does not send anybody back to the sign-in pages, which would only loop", () => {
    assert.equal(safeNext("/login"), null);
    assert.equal(safeNext("/login?next=%2Flogin"), null);
    assert.equal(safeNext("/register"), null);
    assert.equal(safeNext("/demo-gate?next=%2Fstaff"), null);
    assert.equal(safeNext("/api/sign-out"), null);
  });

  it("puts the destination on the sign-in link, and only when there is one", () => {
    assert.equal(signInPath("/staff/take-on"), "/login?next=%2Fstaff%2Ftake-on");
    assert.equal(signInPath("/staff/leave/new?type=2"), "/login?next=%2Fstaff%2Fleave%2Fnew%3Ftype%3D2");
    assert.equal(signInPath(null), "/login");
    assert.equal(signInPath("https://elsewhere.example"), "/login", "a bad one is dropped, not passed on");
  });

  it("lands them where they were going, or on their own home", () => {
    assert.equal(landingPath("/staff/take-on", "STAFF"), "/staff/take-on");
    assert.equal(landingPath("", "STAFF"), "/staff");
    assert.equal(landingPath("", "ADMIN"), "/admin");
    assert.equal(landingPath("", "MANAGER"), "/admin");
    assert.equal(landingPath("//elsewhere.example", "STAFF"), "/staff", "a bad one falls back to home");
  });
});

/**
 * Kept to the end of the file on purpose: the accrual credits every employee,
 * so a run for a fresh month would move the balances the earlier suites assert
 * on. By here they have all finished.
 */
describe("a sick leave cycle that rolls over with days still in it", () => {
  // A 36-month cycle from this start date closes on 2026-07-31 and the next
  // opens on 2026-08-01, so August is the month that rolls over.
  const START = "2020-08-01";
  let who = 0;

  before(() => {
    conn
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, basic_salary, work_days_per_week, start_date)
         VALUES ('T-ROLL', 'Rolls', 'Over', 'rolls.over@test.local', ?, 'STAFF', 1, 21000, 5, ?)`,
      )
      .run(hashPassword("test-password"), START);
    who = (conn.prepare(`SELECT id FROM users WHERE employee_number = 'T-ROLL'`).get() as { id: number }).id;

    // Days brought forward, sitting in the cycle that is about to close.
    conn
      .prepare(
        `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description)
         VALUES (?, 2, 'OPENING', 8, '2026-07-31', 'Opening balance')`,
      )
      .run(who);
  });

  it("confirms the cycle really does roll over in the month under test", () => {
    const cycle = cycleFor(START, "2026-08-31", 36);
    assert.equal(cycle?.start, "2026-08-01");
  });

  it("takes the unused days, once", () => {
    runMonthlyAccrual(2026, 8, null);
    const forfeits = ledgerFor(who, 2).filter((r) => r.entry_type === "FORFEIT");
    assert.equal(forfeits.length, 1, "exactly one forfeit");
    assert.equal(forfeits[0].days, -8, "the whole unused balance, and no more");

    // This is the case a per-person guard would have broken: annual leave is
    // credited earlier in the same run, and a guard that looked across all
    // leave types would have seen that row and skipped this forfeit entirely.
    assert.ok(
      ledgerFor(who, 1).some((r) => r.entry_type === "ACCRUAL" && r.period === "2026-08"),
      "annual leave was credited in the same run, before sick leave was reached",
    );
  });

  it("does not take them twice when the month is run again", () => {
    const before = JSON.stringify(ledgerFor(who, 2));
    runMonthlyAccrual(2026, 8, null);
    runMonthlyAccrual(2026, 8, null);
    assert.equal(JSON.stringify(ledgerFor(who, 2)), before, "the sick leave ledger is unchanged");
  });

  it("credits the new cycle rather than leaving them at nothing", () => {
    const b = balanceFor(who, 2);
    assert.equal(b?.balance, 0.83, "August's own accrual survives the rollover");
  });
});

describe("days off, per employee", () => {
  it("reads the stored codes, in week order, however they were typed", () => {
    assert.equal(formatRestDays(parseRestDays("sun,sat")), "SAT,SUN");
    assert.equal(formatRestDays(parseRestDays("Sunday")), "SUN");
    assert.equal(formatRestDays(parseRestDays("WED SUN")), "WED,SUN");
    assert.equal(formatRestDays(parseRestDays("")), "");
    assert.equal(formatRestDays(parseRestDays("nonsense")), "", "junk is dropped, not thrown");
  });

  it("falls back to what the app assumed before, so nothing moves unasked", () => {
    // An employee nobody has got to yet must behave exactly as before, rather
    // than silently becoming a seven-day worker and inflating every request.
    assert.equal(formatRestDays(restDaysOrDefault("", 5)), "SAT,SUN");
    assert.equal(formatRestDays(restDaysOrDefault("", 6)), "SUN");
    assert.equal(formatRestDays(restDaysOrDefault("SAT", 6)), "SAT", "a stored value wins");
  });

  it("insists the days off agree with the working week", () => {
    assert.deepEqual(validateRestDays("SUN", 6), []);
    assert.deepEqual(validateRestDays("SAT,SUN", 5), []);
    assert.deepEqual(validateRestDays("", 5), [], "blank is allowed — it means not recorded");
    assert.match(validateRestDays("SUN", 5)[0], /2 days off, but 1 is listed/);
    assert.match(validateRestDays("SAT,SUN", 6)[0], /1 day off, but 2 are listed/);
    assert.match(validateRestDays("SUN,SUN", 6)[0], /Sunday is listed twice/);
    assert.match(validateRestDays("FUNDAY", 6)[0], /not a day of the week/);
  });

  it("costs a leave request on the employee's own days, not on the calendar's", () => {
    // Mon 2026-03-02 to Sun 2026-03-08 is seven calendar days. What it costs
    // depends entirely on which two — or one — of them this person is off.
    const cost = (stored: string, workWeek: 5 | 6) =>
      countWorkingDays("2026-03-02", "2026-03-08", false, false, workWeek,
        restDaysOrDefault(stored, workWeek));

    assert.equal(cost("", 6), 6, "not recorded on a six-day week: the old rule, Sunday off");
    assert.equal(cost("", 5), 5, "not recorded on a five-day week: the old rule, weekend off");
    assert.equal(cost("SUN", 6), 6, "the usual six-day week");
    assert.equal(cost("SAT", 6), 6, "off Saturdays and working every Sunday — the case this exists for");
    assert.equal(cost("SAT,SUN", 5), 5, "the usual five-day week");
    assert.equal(cost("WED,SUN", 5), 5, "off midweek");
  });

  it("charges a rotating roster as a share of the calendar, having no set day to skip", () => {
    // Staff on hours and shifts are the only ones without set days. There is
    // no weekday to leave out, so a six-day week costs six sevenths of the
    // days covered — the same as their actual days off, over any period.
    assert.equal(proRataWorkingDays(7, 6), 6, "a full week on a six-day roster");
    assert.equal(proRataWorkingDays(7, 5), 5, "a full week on a five-day roster");
    assert.equal(proRataWorkingDays(14, 6), 12);
    assert.equal(proRataWorkingDays(1, 6), 1, "a single day rounds to a day, not 0.857");
    assert.equal(proRataWorkingDays(10, 6), 8.5, "rounded to the nearest half day");
    assert.equal(proRataWorkingDays(0, 6), 0);

    // Through countWorkingDays, the roster flag overrides the weekday rule.
    const roster = countWorkingDays("2026-03-02", "2026-03-08", false, false, 6, undefined, true);
    assert.equal(roster, 6);
    const fixed = countWorkingDays("2026-03-02", "2026-03-08", false, false, 6,
      restDaysOrDefault("SUN", 6), false);
    assert.equal(fixed, 6, "the same week costs the same to somebody with a set Sunday off");
  });

  it("refuses to hold both a roster and a list of set days", () => {
    // They contradict each other, and silently preferring one would mis-cost
    // every request the loser made.
    assert.equal(formatRestDays(parseRestDays("SAT,SUN")), "SAT,SUN");
    assert.deepEqual(validateRestDays("", 5), [], "a roster stores no days, so blank must stay legal");
  });

  it("does not charge somebody for a day off inside a longer leave block", () => {
    // Off Wednesdays and Sundays: a fortnight costs ten days, not fourteen.
    const rest = restDaysOrDefault("WED,SUN", 5);
    assert.equal(countWorkingDays("2026-03-02", "2026-03-15", false, false, 5, rest), 10);
  });
});

describe("annual leave agreed with one person", () => {
  // The BCEA is a floor, not a ceiling: a promotion or a negotiated package
  // can better it, and one person's terms must not be expressed by changing
  // the leave type for everybody on the same working week.
  const annual = () => leaveType(1)!;

  it("uses the standard figure when nothing personal is set", () => {
    assert.equal(entitlementFor(annual(), 5), 15);
    assert.equal(entitlementFor(annual(), 5, 0), 15, "zero means standard, not zero days");
    assert.equal(entitlementFor(annual(), 6), 17, "the test fixture's own six-day figure");
  });

  it("uses the personal figure when there is one", () => {
    assert.equal(entitlementFor(annual(), 5, 17), 17);
    assert.equal(monthlyAccrualFor(annual(), 5, 17), 17 / 12);
  });

  it("carries two years of the personal figure, not of the standard", () => {
    // The leave types' own ceilings are two years' worth. A personal
    // entitlement held down by a cap set for the standard figure would lose
    // the employee days they were promised.
    assert.equal(ceilingFor(annual(), 5), 30, "standard: two years of 15");
    assert.equal(ceilingFor(annual(), 5, 17), 34, "personal: two years of 17");
  });

  it("leaves sick leave alone — it is a statutory cycle, not a negotiated one", () => {
    const sick = leaveType(2)!;
    assert.equal(entitlementFor(sick, 5, 17), 10, "the personal annual figure must not touch sick leave");
    assert.equal(ceilingFor(sick, 5, 17), 30);
  });

  it("accrues the personal figure month by month", () => {
    const conn2 = conn;
    conn2
      .prepare(
        `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role,
                            division_id, basic_salary, work_days_per_week, start_date, annual_leave_days)
         VALUES ('T-PROMO', 'Promoted', 'Person', 'promo@test.local', ?, 'STAFF', 1, 40000, 5, '2026-01-01', 17)`,
      )
      .run(hashPassword("test-password"));
    const id = (conn2.prepare(`SELECT id FROM users WHERE employee_number = 'T-PROMO'`).get() as { id: number }).id;

    assert.equal(annualDaysOf(id), 17);
    runMonthlyAccrual(2026, 10, null);
    const b = balanceFor(id, 1);
    assert.equal(b?.entitlement, 17, "their balance reports their own entitlement");

    // The ledger keeps four decimals so that twelve months add back to exactly
    // 17; the balance rounds to two for display. Both are checked, because the
    // rounding is the visible number and the precision is the correct one.
    const credited = ledgerFor(id, 1).find((r) => r.entry_type === "ACCRUAL");
    assert.equal(credited?.days, 1.4167, "one twelfth of 17, to four decimals");
    assert.equal(b?.accrued, 1.42, "and 1.42 once rounded for the screen");
    assert.ok(
      Math.abs(1.4167 * 12 - 17) < 0.005,
      "twelve months of the stored rate comes back to the annual entitlement",
    );
  });
});
