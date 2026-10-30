import { audit, db } from "./db";
import { formatRestDays, parseRestDays, validateRestDays } from "./rest-days";
import { hashPassword, temporaryPassword } from "./passwords";
import type { Division, User } from "./types";

export interface StaffRow extends User {
  manager_name: string | null;
  division_name: string | null;
  division_code: string | null;
  division_colour: string | null;
}

export function divisions(includeInactive = false): Division[] {
  return db()
    .prepare(`SELECT * FROM divisions ${includeInactive ? "" : "WHERE active = 1"} ORDER BY sort_order, name`)
    .all() as Division[];
}

export function divisionById(id: number): Division | undefined {
  return db().prepare(`SELECT * FROM divisions WHERE id = ?`).get(id) as Division | undefined;
}

const STAFF_SELECT = `
  SELECT u.*, m.first_name || ' ' || m.last_name AS manager_name,
         d.name AS division_name, d.code AS division_code, d.colour AS division_colour
  FROM users u
  LEFT JOIN users m ON m.id = u.manager_id
  LEFT JOIN divisions d ON d.id = u.division_id
`;

export function staff(
  opts: { includeTerminated?: boolean; search?: string; department?: string; divisionId?: number } = {},
): StaffRow[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!opts.includeTerminated) where.push("u.status != 'TERMINATED'");
  if (opts.search) {
    where.push("(u.first_name || ' ' || u.last_name || ' ' || u.email || ' ' || u.employee_number) LIKE ?");
    params.push(`%${opts.search}%`);
  }
  if (opts.department) {
    where.push("u.department = ?");
    params.push(opts.department);
  }
  if (opts.divisionId) {
    where.push("u.division_id = ?");
    params.push(opts.divisionId);
  }
  return db()
    .prepare(
      `${STAFF_SELECT}
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY u.first_name, u.last_name`,
    )
    .all(...params) as StaffRow[];
}

export function userById(id: number): StaffRow | undefined {
  return db().prepare(`${STAFF_SELECT} WHERE u.id = ?`).get(id) as StaffRow | undefined;
}

/**
 * The names shown on the sign-in page for one company, so staff can pick
 * themselves rather than remember an employee number. Nothing else about them
 * is exposed: no number, no title, no contact detail.
 */
export function signInRoster(divisionCode?: string) {
  const byCompany = Boolean(divisionCode);
  return db()
    .prepare(
      `SELECT u.employee_number, u.first_name, u.last_name
       FROM users u LEFT JOIN divisions d ON d.id = u.division_id
       WHERE u.status != 'TERMINATED' ${byCompany ? "AND d.code = ?" : ""}
       ORDER BY u.first_name, u.last_name`,
    )
    .all(...(byCompany ? [String(divisionCode).toUpperCase()] : [])) as {
    employee_number: string; first_name: string; last_name: string;
  }[];
}

export function departments(): string[] {
  return (db()
    .prepare(`SELECT DISTINCT department FROM users WHERE department != '' ORDER BY department`)
    .all() as { department: string }[]).map((r) => r.department);
}

export function nextEmployeeNumber(): string {
  const row = db().prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number };
  return `AVM-${String(row.n + 1).padStart(3, "0")}`;
}

export interface StaffInput {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  role: "STAFF" | "MANAGER" | "ADMIN";
  divisionId: number | null;
  payBasis: "MONTHLY" | "WEEKLY" | "HOURLY";
  workDaysPerWeek: 5 | 6;
  /** Days of the week they are off, e.g. "SUN" or "SAT,SUN". Blank = not recorded. */
  restDays: string;
  /** True for staff on hours and shifts, who have no set days off. */
  worksRoster: boolean;
  /** Annual leave days a year agreed personally; 0 = the standard for their week. */
  annualLeaveDays: number;
  ordinaryHoursPerDay: number;
  ordinaryHoursPerWeek: number;
  jobTitle: string;
  department: string;
  managerId: number | null;
  phone: string;
  dateOfBirth: string | null;
  idNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  basicSalary: number;
  startDate: string;
  probationEndDate: string | null;
  employmentType: string;
  status: "ACTIVE" | "ON_NOTICE" | "TERMINATED";
  endDate: string | null;
}

/**
 * Hours of work the BCEA treats as ordinary: 45 a week, and 9 a day for a
 * five-day week or 8 for anyone working more days than that.
 */
export const MAX_ORDINARY_HOURS_PER_WEEK = 45;

export function defaultHours(workDaysPerWeek: number): { perDay: number; perWeek: number } {
  return workDaysPerWeek === 6 ? { perDay: 8, perWeek: 45 } : { perDay: 9, perWeek: 45 };
}

export function validateStaff(input: StaffInput, existingId?: number): string[] {
  const errors: string[] = [];
  if (!input.firstName.trim()) errors.push("First name is required.");
  if (!input.lastName.trim()) errors.push("Last name is required.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim())) errors.push("Enter a valid email address.");
  if (!input.startDate) errors.push("A start date is required.");

  if (!(input.ordinaryHoursPerDay > 0) || input.ordinaryHoursPerDay > 24) {
    errors.push("Ordinary hours a day must be between 0 and 24.");
  }
  if (!(input.ordinaryHoursPerWeek > 0) || input.ordinaryHoursPerWeek > 168) {
    errors.push("Ordinary hours a week must be between 0 and 168.");
  }
  if (input.ordinaryHoursPerWeek > MAX_ORDINARY_HOURS_PER_WEEK) {
    errors.push(
      `Ordinary hours a week cannot exceed ${MAX_ORDINARY_HOURS_PER_WEEK} — anything beyond that is overtime.`,
    );
  }

  // A personal annual entitlement may better the statute but never undercut
  // it: the BCEA is a floor. 15 working days on a five-day week, 18 on a
  // six-day, both being 21 consecutive days.
  if (input.annualLeaveDays > 0) {
    const floor = input.workDaysPerWeek === 6 ? 18 : 15;
    if (input.annualLeaveDays < floor) {
      errors.push(
        `Annual leave of ${input.annualLeaveDays} days is below the ${floor} the BCEA requires on a ` +
          `${input.workDaysPerWeek}-day week. Leave it blank to use the standard figure.`,
      );
    }
    if (input.annualLeaveDays > 60) errors.push("Annual leave of more than 60 days a year looks like a typing mistake.");
  }

  // A roster has no set days, so a list of them would only contradict it.
  if (input.worksRoster && parseRestDays(input.restDays).size > 0) {
    errors.push("Somebody on a rotating roster has no set days off — untick one or the other.");
  } else if (!input.worksRoster) {
    errors.push(...validateRestDays(input.restDays, input.workDaysPerWeek));
  }

  const clash = db()
    .prepare(`SELECT id FROM users WHERE (lower(email) = lower(?) OR employee_number = ?) AND id != ?`)
    .get(input.email.trim(), input.employeeNumber.trim(), existingId ?? -1);
  if (clash) errors.push("That email address or employee number is already in use.");

  return errors;
}

export function createStaff(actorId: number, input: StaffInput, temporaryPassword: string): number {
  const info = db()
    .prepare(
      `INSERT INTO users
        (employee_number, first_name, last_name, email, password_hash, role, division_id, pay_basis,
         work_days_per_week, rest_days, works_roster, annual_leave_days,
         ordinary_hours_per_day, ordinary_hours_per_week,
         job_title, department, manager_id, phone, date_of_birth, id_number,
         emergency_contact_name, emergency_contact_phone, basic_salary, probation_end_date,
         start_date, end_date, employment_type, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.employeeNumber.trim(), input.firstName.trim(), input.lastName.trim(),
      input.email.trim().toLowerCase(), hashPassword(temporaryPassword), input.role,
      input.divisionId, input.payBasis, input.workDaysPerWeek,
      input.worksRoster ? "" : formatRestDays(parseRestDays(input.restDays)),
      input.worksRoster ? 1 : 0, input.annualLeaveDays || 0,
      input.ordinaryHoursPerDay, input.ordinaryHoursPerWeek,
      input.jobTitle.trim(), input.department.trim(), input.managerId, input.phone.trim(),
      input.dateOfBirth || null, input.idNumber.trim(), input.emergencyContactName.trim(),
      input.emergencyContactPhone.trim(), input.basicSalary, input.probationEndDate || null,
      input.startDate, input.endDate || null, input.employmentType, input.status,
    );

  audit(actorId, "STAFF_CREATED", "users", info.lastInsertRowid, `${input.firstName} ${input.lastName}`);
  return Number(info.lastInsertRowid);
}

export function updateStaff(actorId: number, id: number, input: StaffInput): void {
  db()
    .prepare(
      `UPDATE users SET
         employee_number = ?, first_name = ?, last_name = ?, email = ?, role = ?, division_id = ?,
         pay_basis = ?, work_days_per_week = ?, rest_days = ?, works_roster = ?,
         annual_leave_days = ?, ordinary_hours_per_day = ?,
         ordinary_hours_per_week = ?, job_title = ?, department = ?, manager_id = ?, phone = ?, date_of_birth = ?, id_number = ?,
         emergency_contact_name = ?, emergency_contact_phone = ?, basic_salary = ?,
         probation_end_date = ?, start_date = ?, end_date = ?, employment_type = ?, status = ?
       WHERE id = ?`,
    )
    .run(
      input.employeeNumber.trim(), input.firstName.trim(), input.lastName.trim(),
      input.email.trim().toLowerCase(), input.role, input.divisionId, input.payBasis,
      input.workDaysPerWeek,
      input.worksRoster ? "" : formatRestDays(parseRestDays(input.restDays)),
      input.worksRoster ? 1 : 0, input.annualLeaveDays || 0,
      input.ordinaryHoursPerDay, input.ordinaryHoursPerWeek,
      input.jobTitle.trim(), input.department.trim(),
      input.managerId, input.phone.trim(), input.dateOfBirth || null, input.idNumber.trim(),
      input.emergencyContactName.trim(), input.emergencyContactPhone.trim(), input.basicSalary,
      input.probationEndDate || null, input.startDate, input.endDate || null,
      input.employmentType, input.status, id,
    );

  audit(actorId, "STAFF_UPDATED", "users", id, `${input.firstName} ${input.lastName}`);
}

/**
 * Company policy: a staff member's password is their identity number. This
 * sets it, and returns false when there is no identity number on record yet
 * — in which case a temporary password has to do until there is.
 */
export function setPasswordToIdNumber(actorId: number, userId: number): boolean {
  const row = db().prepare(`SELECT id_number FROM users WHERE id = ?`).get(userId) as
    | { id_number: string }
    | undefined;
  const idNumber = (row?.id_number ?? "").replace(/\s/g, "");
  if (!idNumber) return false;

  db().prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(idNumber), userId);
  db().prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  audit(actorId, "PASSWORD_SET_TO_ID", "users", userId);
  return true;
}

/** What a newly created account's password should be, per company policy. */
export function initialPassword(idNumber: string): { password: string; fromId: boolean } {
  const cleaned = (idNumber ?? "").replace(/\s/g, "");
  if (cleaned) return { password: cleaned, fromId: true };
  return { password: temporaryPassword(), fromId: false };
}

export function setPassword(actorId: number, userId: number, password: string): void {
  db().prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(password), userId);
  // Force a fresh sign-in everywhere after a password change.
  db().prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  audit(actorId, "PASSWORD_CHANGED", "users", userId);
}

/**
 * Dates the back office should not miss: probation ending and fixed-term
 * contracts running out. Both need action before they lapse.
 */
export function complianceAlerts(withinDays = 45) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + withinDays);
  const to = cutoff.toISOString().slice(0, 10);

  const probation = db()
    .prepare(
      `SELECT id, first_name, last_name, probation_end_date AS date, 'Probation ends' AS reason
       FROM users WHERE status = 'ACTIVE' AND probation_end_date IS NOT NULL
         AND probation_end_date BETWEEN date('now') AND ?`,
    )
    .all(to) as { id: number; first_name: string; last_name: string; date: string; reason: string }[];

  const contracts = db()
    .prepare(
      `SELECT id, first_name, last_name, end_date AS date, 'Contract ends' AS reason
       FROM users WHERE status != 'TERMINATED' AND end_date IS NOT NULL
         AND end_date BETWEEN date('now') AND ?`,
    )
    .all(to) as { id: number; first_name: string; last_name: string; date: string; reason: string }[];

  return [...probation, ...contracts].sort((a, b) => a.date.localeCompare(b.date));
}

export function headcount(divisionId?: number) {
  const conn = db();
  const filter = divisionId ? " AND division_id = ?" : "";
  const params = divisionId ? [divisionId] : [];
  return {
    active: (conn.prepare(`SELECT COUNT(*) AS n FROM users WHERE status = 'ACTIVE'${filter}`).get(...params) as { n: number }).n,
    onNotice: (conn.prepare(`SELECT COUNT(*) AS n FROM users WHERE status = 'ON_NOTICE'${filter}`).get(...params) as { n: number }).n,
    departments: departments().length,
  };
}

/** Headcount per division, for the group-level view. */
export function headcountByDivision() {
  return db()
    .prepare(
      `SELECT d.id, d.code, d.name, d.colour,
              COUNT(u.id) FILTER (WHERE u.status != 'TERMINATED') AS headcount
       FROM divisions d LEFT JOIN users u ON u.division_id = d.id
       WHERE d.active = 1
       GROUP BY d.id ORDER BY d.sort_order, d.name`,
    )
    .all() as { id: number; code: string; name: string; colour: string; headcount: number }[];
}
