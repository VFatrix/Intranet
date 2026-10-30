/**
 * The demonstration company: Avemel's own roster, a month of attendance, leave
 * in every state, loans, announcements and a company calendar, so every screen
 * has something recognisable in it.
 *
 * It lives in the library rather than in a script because a throwaway
 * deployment has to be able to build it, on a machine with no command line and
 * a database that starts empty.
 *
 * WHAT IS REAL AND WHAT IS NOT. The people are real — name, employee number,
 * division, working week and start date, from `demo-roster.csv` — because the
 * whole point is that Avemel can see who is who. Nothing else about them is:
 * the salaries, attendance, leave, loans and contact details are all invented
 * by this file, and their sign-in addresses are on a demonstration domain of
 * their own so no real work address is ever published beside a password
 * everybody knows.
 *
 * Because it carries real names, the demonstration copy is expected to sit
 * behind the passcode gate — see `middleware.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import { db } from "./db";
import { installReferenceData } from "./reference-data";
import { hashPassword } from "./passwords";
import { addDays, toISO, today } from "./dates";
import { approveLeaveRequest, createLeaveRequest, runMonthlyAccrual } from "./leave";
import { approveLoan, createLoanRequest } from "./loans";
import { SETTING_KEYS, setSetting } from "./settings";

export const DEMO_PASSWORD = "avemel2026";

const DEMO_DOMAIN = "avemel-demo.com";

export interface RosterPerson {
  divisionCode: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  role: "STAFF" | "MANAGER" | "ADMIN";
  workDaysPerWeek: 5 | 6;
  startDate: string;
  email: string;
}

/** A sign-in address that cannot collide and is never a real mailbox. */
export function demoEmail(first: string, last: string, employeeNumber: string): string {
  const slug = (value: string) =>
    value.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug(first)}.${slug(last)}.${slug(employeeNumber)}@${DEMO_DOMAIN}`;
}

/**
 * The roster, as shipped. Read from disk rather than compiled in, so the file
 * that carries the names is one obvious thing to look at, and to remove.
 */
export function demoRoster(): RosterPerson[] {
  const candidates = [
    path.join(process.cwd(), "demo-roster.csv"),
    path.join(process.cwd(), "..", "demo-roster.csv"),
  ];
  const file = candidates.find((candidate) => fs.existsSync(candidate));
  if (!file) return [];

  const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const headers = lines[0].split(",").map((h) => h.trim());

  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.trim());
    const value = (name: string) => cells[headers.indexOf(name)] ?? "";
    const first = value("first_name");
    const last = value("last_name");
    const number = value("employee_number");
    const role = value("role");
    return {
      divisionCode: value("division_code") || "AVE",
      employeeNumber: number,
      firstName: first,
      lastName: last,
      role: role === "ADMIN" || role === "MANAGER" ? role : "STAFF",
      workDaysPerWeek: value("work_days_per_week") === "6" ? 6 : 5,
      startDate: value("start_date") || `${new Date().getFullYear()}-01-01`,
      email: demoEmail(first, last, number),
    } satisfies RosterPerson;
  }).filter((person) => person.firstName && person.lastName);
}

export interface DemoAccountSummary {
  email: string;
  name: string;
  role: string;
}

/**
 * The handful of people offered as one-click sign-ins. Chosen by what each one
 * demonstrates rather than by rank: somebody who sees the whole back office,
 * and one from each division and each length of working week.
 */
export function demoAccounts(): DemoAccountSummary[] {
  const roster = demoRoster();
  if (roster.length === 0) return [];

  const picks: { person: RosterPerson | undefined; role: string }[] = [
    { person: roster.find((p) => p.role === "ADMIN"), role: "Administrator — the whole back office" },
    {
      person: roster.find((p) => p.role === "STAFF" && p.divisionCode === "AVE" && p.workDaysPerWeek === 6),
      role: "Avemel Logistics — six-day week",
    },
    {
      person: roster.find((p) => p.role === "STAFF" && p.divisionCode === "AVE" && p.workDaysPerWeek === 5),
      role: "Avemel Logistics — five-day week",
    },
    {
      person: roster.find((p) => p.role === "STAFF" && p.divisionCode === "EAN" && p.workDaysPerWeek === 6),
      role: "EAN Group — six-day week",
    },
    {
      person: roster.find((p) => p.role === "STAFF" && p.divisionCode === "EAN" && p.workDaysPerWeek === 5),
      role: "EAN Group — five-day week",
    },
  ];

  return picks
    .filter((pick): pick is { person: RosterPerson; role: string } => Boolean(pick.person))
    .map((pick) => ({
      email: pick.person.email,
      name: `${pick.person.firstName} ${pick.person.lastName}`,
      role: pick.role,
    }));
}

export function seedDemoCompany(): boolean {
  const conn = db();

  if ((conn.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n > 0) return false;

  const pw = hashPassword(DEMO_PASSWORD);
  const thisYear = new Date().getFullYear();

  installReferenceData(thisYear);

  // ---------------------------------------------------------------------------
  // People — Avemel's own roster, so the app is recognisable.
  //
  // Real: name, employee number, division, working week, start date.
  // Invented here: salary, job title, department, contact numbers, date of
  // birth. None of those come from the roster file and none of them are true.
  // ---------------------------------------------------------------------------

  const divisionIds = Object.fromEntries(
    (conn.prepare(`SELECT id, code FROM divisions`).all() as { id: number; code: string }[]).map((d) => [d.code, d.id]),
  ) as Record<string, number>;

  const roster = demoRoster();
  if (roster.length === 0) throw new Error("demo-roster.csv is missing — there is nobody to build the demonstration from.");

  // Invented, so that loans have something to check affordability against and
  // the leave liability totals are not all zero. Spread by working week only.
  const inventedSalary = (person: RosterPerson, index: number) =>
    person.role === "ADMIN" ? 0 : (person.workDaysPerWeek === 6 ? 18000 : 24000) + (index % 7) * 1500;

  const insertUser = conn.prepare(
    `INSERT INTO users
      (employee_number, first_name, last_name, email, password_hash, role, division_id, pay_basis,
       work_days_per_week, ordinary_hours_per_day, ordinary_hours_per_week,
       job_title, department, manager_id, phone, date_of_birth, id_number,
       emergency_contact_name, emergency_contact_phone, basic_salary, probation_end_date, start_date,
       employment_type, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
  );

  roster.forEach((person, i) => {
    insertUser.run(
      person.employeeNumber, person.firstName, person.lastName, person.email, pw, person.role,
      divisionIds[person.divisionCode] ?? divisionIds.AVE,
      person.workDaysPerWeek === 6 ? "WEEKLY" : "MONTHLY", person.workDaysPerWeek,
      person.workDaysPerWeek === 6 ? 8 : 9, 45,
      "", "", null,
      `+27 82 ${100 + i} ${4000 + i * 7}`, null, "", "",
      "", inventedSalary(person, i), null, person.startDate,
      "PERMANENT",
    );
  });

  // Everybody's row id, in the order they were inserted, so the invented
  // activity below can be hung on real people without hard-coded numbers.
  const ids = (conn.prepare(`SELECT id FROM users ORDER BY id`).all() as { id: number }[]).map((r) => r.id);
  const staffIds = (conn
    .prepare(`SELECT id FROM users WHERE role = 'STAFF' ORDER BY id`)
    .all() as { id: number }[]).map((r) => r.id);
  const adminId = (conn.prepare(`SELECT id FROM users WHERE role IN ('ADMIN','MANAGER') ORDER BY id LIMIT 1`)
    .get() as { id: number } | undefined)?.id ?? ids[0];

  /** The nth staff member, wrapping round, so a short roster still works. */
  const someone = (n: number) => staffIds[n % staffIds.length] ?? ids[0];

  // ---------------------------------------------------------------------------
  // Company calendar
  // ---------------------------------------------------------------------------

  function nextSaturday(weeksAhead: number): string {
    const d = new Date();
    d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7) + weeksAhead * 7);
    return toISO(d);
  }

  const events = [
    { title: "Working Saturday — month-end stock count", type: "WORKING_SATURDAY", date: nextSaturday(1), working: 1, dept: "Operations", start: "08:00", end: "13:00", desc: "All Operations staff on site for the month-end count." },
    { title: "Working Saturday — quarter close", type: "WORKING_SATURDAY", date: nextSaturday(5), working: 1, dept: "", start: "08:00", end: "13:00", desc: "Company-wide working Saturday for quarter close." },
    { title: "Health and safety refresher training", type: "TRAINING", date: addDays(today(), 12), working: 0, dept: "", start: "09:00", end: "12:00", desc: "Annual refresher. Attendance is compulsory." },
    { title: "Year-end function", type: "COMPANY_EVENT", date: `${thisYear}-12-12`, working: 0, dept: "", start: "18:00", end: "", desc: "Venue and transport details to follow." },
    { title: "December shutdown", type: "SHUTDOWN", date: `${thisYear}-12-19`, working: 0, dept: "", start: "", end: "", desc: "Offices closed. Reopening in the new year." },
    { title: "Payroll cut-off", type: "DEADLINE", date: addDays(today(), 6), working: 0, dept: "Finance", start: "", end: "", desc: "All timesheets and claims must be in by close of business." },
  ];

  const insertEvent = conn.prepare(
    `INSERT INTO company_events (title, description, event_date, end_date, start_time, end_time,
                                 event_type, counts_as_working_day, department, colour, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${adminId})`,
  );
  const eventColours: Record<string, string> = {
    WORKING_SATURDAY: "#b45309", COMPANY_EVENT: "#7c3aed", TRAINING: "#0369a1",
    DEADLINE: "#be123c", SHUTDOWN: "#475569",
  };
  for (const e of events) {
    const end = e.type === "SHUTDOWN" ? `${thisYear}-12-31` : null;
    insertEvent.run(e.title, e.desc, e.date, end, e.start, e.end, e.type, e.working, e.dept, eventColours[e.type]);
  }

  // ---------------------------------------------------------------------------
  // Opening leave balances, then a full accrual history to date.
  // ---------------------------------------------------------------------------

  const annual = conn.prepare(`SELECT id FROM leave_types WHERE code = 'ANNUAL'`).get() as { id: number };
  const openingRow = conn.prepare(
    `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description, created_by)
     VALUES (?, ?, 'OPENING', ?, ?, 'Balance brought forward at go-live', ${adminId})`,
  );
  ids.forEach((id, i) => {
    // The newest few start with nothing brought forward, as a real go-live has.
    const opening = i >= ids.length - 3 ? 0 : Math.round((3 + (i % 4) * 1.5) * 2) / 2;
    if (opening > 0) openingRow.run(id, annual.id, opening, `${thisYear}-01-01`);
  })

  // The demo company went live on 1 January: balances before that are the
  // opening figures above, so accrual only ever runs from January onwards.
  setSetting(SETTING_KEYS.accrualFrom, `${thisYear}-01`, adminId);

  // Accrue every month of this year up to and including the current one.
  const currentMonth = new Date().getMonth() + 1;
  for (let m = 1; m <= currentMonth; m++) runMonthlyAccrual(thisYear, m, adminId);

  // ---------------------------------------------------------------------------
  // Leave requests, in a mix of states so every filter has something to show.
  // ---------------------------------------------------------------------------

  const sick = conn.prepare(`SELECT id FROM leave_types WHERE code = 'SICK'`).get() as { id: number };
  const family = conn.prepare(`SELECT id FROM leave_types WHERE code = 'FAMILY'`).get() as { id: number };

  const approved1 = createLeaveRequest({
    userId: someone(1), leaveTypeId: annual.id, startDate: addDays(today(), -14), endDate: addDays(today(), -10),
    halfDayStart: false, halfDayEnd: false, reason: "Family visit to the Eastern Cape.",
    handoverNotes: "Nadia to cover creditor payments.", contactNumber: "+27 82 106 4042",
  });
  approveLeaveRequest(approved1, adminId, "Approved — cover arranged.");

  const approved2 = createLeaveRequest({
    userId: someone(2), leaveTypeId: sick.id, startDate: addDays(today(), -3), endDate: addDays(today(), -2),
    halfDayStart: false, halfDayEnd: false, reason: "Flu. Medical certificate attached.",
    handoverNotes: "Jobs reassigned to Thabo.", contactNumber: "+27 82 107 4049",
  });
  approveLeaveRequest(approved2, adminId, "Sick note received and filed.");

  createLeaveRequest({
    userId: someone(3), leaveTypeId: annual.id, startDate: addDays(today(), 21), endDate: addDays(today(), 25),
    halfDayStart: false, halfDayEnd: false, reason: "Pre-booked holiday.",
    handoverNotes: "Jason acting supervisor for the week.", contactNumber: "+27 82 105 4035",
  });

  createLeaveRequest({
    userId: someone(4), leaveTypeId: family.id, startDate: addDays(today(), 4), endDate: addDays(today(), 4),
    halfDayStart: false, halfDayEnd: false, reason: "Child's school hearing.",
    handoverNotes: "Deliveries moved to the following day.", contactNumber: "+27 82 109 4063",
  });

  createLeaveRequest({
    userId: someone(5), leaveTypeId: annual.id, startDate: addDays(today(), 40), endDate: addDays(today(), 44),
    halfDayStart: false, halfDayEnd: false, reason: "Wedding out of town.",
    handoverNotes: "Reception cover by Lerato.", contactNumber: "+27 82 108 4056",
  });

  // ---------------------------------------------------------------------------
  // Attendance for the last three weeks, so the register is not empty.
  // ---------------------------------------------------------------------------

  const markAttendance = conn.prepare(
    `INSERT OR IGNORE INTO attendance
       (user_id, work_date, status, clock_in, clock_out, hours_worked, notes, source,
        clock_in_lat, clock_in_lng, clock_in_accuracy, clock_in_location_id,
        clock_in_distance, clock_in_in_fence, location_flag_note, marked_by)
     VALUES (?, ?, ?, ?, ?, ?, '', 'SELF', ?, ?, ?, 1, ?, ?, ?, ?)`,
  );

  const holidaySet = new Set(
    (conn.prepare(`SELECT date FROM public_holidays`).all() as { date: string }[]).map((r) => r.date),
  );
  for (let back = 1; back <= 21; back++) {
    const date = addDays(today(), -back);
    const dow = new Date(date).getDay();
    if (dow === 0 || dow === 6 || holidaySet.has(date)) continue;

    for (const userId of ids) {
      const seed = (userId * 31 + back * 17) % 100;
      if (seed < 6) continue; // nobody marked — shows up on the chase list
      const remote = seed >= 88;
      const offSite = seed === 42 || seed === 71;

      const status = remote ? "REMOTE" : "PRESENT";
      const inTime = `0${7 + (seed % 2)}:${String((seed * 7) % 60).padStart(2, "0")}`;
      const outTime = `1${6 + (seed % 2)}:${String((seed * 3) % 60).padStart(2, "0")}`;
      const distance = offSite ? 3200 + seed : 40 + (seed % 120);

      markAttendance.run(
        userId, date, status, inTime, outTime, 8.5 + ((seed % 10) - 5) / 10,
        -29.8587 + (offSite ? 0.03 : 0.0002), 31.0218 + (offSite ? 0.02 : 0.0002),
        12 + (seed % 20), distance, offSite ? 0 : 1,
        offSite ? `Clocked in ${distance} m from Avemel Head Office` : "", userId,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Loans and advances
  // ---------------------------------------------------------------------------

  const loan1 = createLoanRequest({
    userId: someone(2), kind: "LOAN", amount: 12000, months: 6,
    reason: "Replacement of a vehicle gearbox needed to get to site.",
  });
  approveLoan(loan1, adminId, { amount: 12000, months: 6, interestRate: 0, note: "Approved interest-free over six months.", firstDeduction: undefined });

  const loan2 = createLoanRequest({
    userId: someone(4), kind: "SALARY_ADVANCE", amount: 3500, months: 1,
    reason: "School fees due before payday.",
  });
  approveLoan(loan2, adminId, { amount: 3500, months: 1, interestRate: 0, note: "Approved. Recovered from the next payslip." });

  createLoanRequest({
    userId: someone(1), kind: "LOAN", amount: 20000, months: 12,
    reason: "Deposit on a rental property closer to the office.",
  });

  // Show the first instalment of the technician's loan already recovered.
  const firstInstalment = conn
    .prepare(`SELECT id FROM loan_repayments WHERE loan_id = ? ORDER BY instalment_no LIMIT 1`)
    .get(loan1) as { id: number } | undefined;
  if (firstInstalment) {
    conn
      .prepare(
        `UPDATE loan_repayments SET amount_paid = amount_due, status = 'PAID',
                paid_at = datetime('now'), note = 'Recovered on payroll', recorded_by = ${adminId}
         WHERE id = ?`,
      )
      .run(firstInstalment.id);
  }

  // ---------------------------------------------------------------------------
  // Announcements
  // ---------------------------------------------------------------------------

  const insertAnnouncement = conn.prepare(
    `INSERT INTO announcements (title, body, category, pinned, author_id, published_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  insertAnnouncement.run(
    "Clocking in has moved to the intranet",
    "From Monday, everyone marks themselves present in the app rather than on the paper register at reception.\n\nOpen the app on your phone, tap Clock in, and allow location access when your phone asks. Your position is checked against the office so the register reflects who is actually on site. If you are on legitimate field work and the app flags you as off site, add a note — HR will see it and clear it.\n\nIf your phone will not give a location, mark yourself anyway and tell your manager.",
    "HR", 1, adminId, addDays(today(), -2),
  );
  insertAnnouncement.run(
    "Leave applications: use the form in the app",
    "All leave now goes through the app. Complete the leave form, attach a sick note where one is required, and your manager will see it straight away.\n\nSick leave of more than two consecutive days needs a medical certificate uploaded with the application — without it the request cannot be approved.\n\nYour running balance is shown on the leave page and updates as leave accrues each month.",
    "POLICY", 1, adminId, addDays(today(), -5),
  );
  insertAnnouncement.run(
    "Working Saturday: month-end stock count",
    "Operations staff are on site this coming Saturday from 08:00 to 13:00 for the month-end count.\n\nThe day counts as a working day, so clock in as you would on a weekday. Time back can be arranged with your supervisor.",
    "GENERAL", 0, adminId, addDays(today(), -1),
  );
  insertAnnouncement.run(
    "Staff loans and advances now go through the app",
    "Requests for a loan or a salary advance are made in the app and go straight to management. You will see the decision, and if approved, the full repayment schedule with each deduction and its date.\n\nDeductions run through payroll on the last day of the month.",
    "HR", 0, adminId, addDays(today(), -8),
  );
  insertAnnouncement.run(
    "Health and safety refresher — attendance compulsory",
    "The annual refresher runs in a fortnight, 09:00 to 12:00 in the boardroom. It is on the company calendar.\n\nEveryone must attend. Speak to your manager if you are rostered on site that morning.",
    "URGENT", 0, adminId, addDays(today(), -3),
  );

  // A couple of read receipts, so the receipts view is not empty.
  const markRead = conn.prepare(`INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?, ?)`);
  for (const announcementId of [1, 2]) {
    for (const userId of ids.slice(0, 6)) markRead.run(announcementId, userId);
  }

  return true;
}
