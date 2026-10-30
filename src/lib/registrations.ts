import crypto from "node:crypto";
import { audit, db } from "./db";
import { hashPassword, temporaryPassword } from "./passwords";
import { REQUIRED_FIELDS, TAKE_ON_FIELDS, labelFor, type TakeOnField } from "./take-on";
import { createStaff, defaultHours, nextEmployeeNumber, validateStaff, type StaffInput } from "./users";

/**
 * Self-registration: the take-on form filled in by somebody who does not have
 * an account yet, and the administrator's approval that turns it into one.
 *
 * The rule that shapes all of this: a registration is a claim, not a fact.
 * Anybody who can reach the sign-in page can send one, so nothing an applicant
 * types is allowed to decide anything about their employment. Their answers
 * sit in `registrations` — a table no other part of the app reads — until an
 * administrator approves them. The employee number, division, role, working
 * week, hours and pay are all set by the administrator at that moment. The
 * applicant chooses only their own password, and even that does nothing until
 * the account exists.
 */

export type RegistrationStatus = "PENDING" | "APPROVED" | "DECLINED";

/** The account fields the applicant supplies, beyond the take-on answers. */
export const REGISTRATION_EXTRA_FIELDS = [
  "claimed_job_title",
  "claimed_department",
  "claimed_start_date",
  "message",
] as const;

export interface Registration extends Record<string, unknown> {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  password_hash: string;
  division_id: number | null;
  claimed_job_title: string;
  claimed_department: string;
  claimed_start_date: string | null;
  message: string;
  full_names: string;
  id_type: string;
  id_number: string;
  date_of_birth: string | null;
  cell_number: string;
  personal_email: string;
  physical_address: string;
  kin_name: string;
  kin_relationship: string;
  kin_phone: string;
  tax_number: string;
  bank_name: string;
  bank_account_number: string;
  bank_branch_code: string;
  bank_account_holder: string;
  drivers_licence_code: string;
  drivers_licence_expiry: string | null;
  pdp_expiry: string | null;
  declaration_accepted: number;
  status: RegistrationStatus;
  review_note: string;
  reviewed_by: number | null;
  reviewed_at: string | null;
  user_id: number | null;
  source_hash: string;
  created_at: string;
}

export interface RegistrationRow extends Registration {
  division_name: string | null;
  division_code: string | null;
  reviewer_name: string | null;
}

const ROW_SELECT = `
  SELECT r.*, d.name AS division_name, d.code AS division_code,
         rev.first_name || ' ' || rev.last_name AS reviewer_name
  FROM registrations r
  LEFT JOIN divisions d ON d.id = r.division_id
  LEFT JOIN users rev ON rev.id = r.reviewed_by
`;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function registrationById(id: number): RegistrationRow | undefined {
  return db().prepare(`${ROW_SELECT} WHERE r.id = ?`).get(id) as RegistrationRow | undefined;
}

export function registrations(status?: RegistrationStatus): RegistrationRow[] {
  const where = status ? `WHERE r.status = ?` : "";
  const params = status ? [status] : [];
  return db()
    .prepare(
      `${ROW_SELECT} ${where}
       ORDER BY CASE r.status WHEN 'PENDING' THEN 0 WHEN 'DECLINED' THEN 1 ELSE 2 END,
                r.created_at DESC`,
    )
    .all(...params) as RegistrationRow[];
}

export function pendingRegistrationCount(): number {
  return (db().prepare(`SELECT COUNT(*) AS n FROM registrations WHERE status = 'PENDING'`).get() as {
    n: number;
  }).n;
}

/**
 * Staff who might already be this person. An applicant who is on the roster
 * already — a driver registering a second time because they forgot their
 * password — would otherwise become a duplicate employee, with a duplicate
 * leave balance to match. Shown to the administrator before they approve.
 */
export function possibleMatches(reg: {
  id_number: string;
  email: string;
  first_name: string;
  last_name: string;
}): { id: number; employee_number: string; first_name: string; last_name: string; email: string; reason: string }[] {
  const idNumber = (reg.id_number ?? "").replace(/\s/g, "");
  const rows = db()
    .prepare(
      `SELECT id, employee_number, first_name, last_name, email, id_number
       FROM users
       WHERE (? != '' AND REPLACE(id_number, ' ', '') = ?)
          OR lower(email) = lower(?)
          OR (lower(first_name) = lower(?) AND lower(last_name) = lower(?))
       ORDER BY first_name, last_name`,
    )
    .all(idNumber, idNumber, reg.email, reg.first_name, reg.last_name) as {
    id: number; employee_number: string; first_name: string; last_name: string;
    email: string; id_number: string;
  }[];

  return rows.map((r) => ({
    id: r.id,
    employee_number: r.employee_number,
    first_name: r.first_name,
    last_name: r.last_name,
    email: r.email,
    reason:
      idNumber && r.id_number.replace(/\s/g, "") === idNumber
        ? "same identity number"
        : r.email.toLowerCase() === reg.email.toLowerCase()
          ? "same email address"
          : "same name",
  }));
}

/**
 * How many registrations have come from one sender in the last hour. The
 * sign-in page is reachable by anyone who can reach the app, so this keeps a
 * single source from filling HR's queue faster than they can clear it.
 */
export function recentFromSource(sourceHash: string, hours = 1): number {
  if (!sourceHash) return 0;
  return (db()
    .prepare(
      `SELECT COUNT(*) AS n FROM registrations
       WHERE source_hash = ? AND created_at > datetime('now', ?)`,
    )
    .get(sourceHash, `-${hours} hours`) as { n: number }).n;
}

export const MAX_PER_SOURCE_PER_HOUR = 5;

/** A one-way, salted hash of the sender's address. Never displayed or reversed. */
export function sourceHash(address: string): string {
  if (!address) return "";
  const salt = process.env.SESSION_SECRET ?? "avemel-registration";
  return crypto.createHash("sha256").update(`${salt}:${address}`).digest("hex").slice(0, 32);
}

// ---------------------------------------------------------------------------
// Registering
// ---------------------------------------------------------------------------

export interface RegistrationInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword: string;
  divisionId: number | null;
  declarationAccepted: boolean;
  /** The take-on answers plus the claimed employment fields, by column name. */
  values: Record<string, string>;
  sourceHash?: string;
}

export const MIN_PASSWORD_LENGTH = 8;

export function validateRegistration(input: RegistrationInput): string[] {
  const errors: string[] = [];
  const values = input.values;

  if (!input.firstName.trim()) errors.push("Enter your first name.");
  if (!input.lastName.trim()) errors.push("Enter your surname.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email.trim())) {
    errors.push("Enter an email address we can reach you on.");
  }
  if (!input.divisionId) errors.push("Choose which company you work for.");

  if (input.password.length < MIN_PASSWORD_LENGTH) {
    errors.push(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (input.password !== input.confirmPassword) errors.push("The two passwords do not match.");

  // The same take-on answers HR needs from anybody joining.
  for (const field of REQUIRED_FIELDS) {
    if (!String(values[field] ?? "").trim()) errors.push(`${labelFor(field)} is needed.`);
  }

  const idType = values.id_type ?? "SA_ID";
  if (idType === "SA_ID" && values.id_number && !/^\d{13}$/.test(values.id_number.replace(/\s/g, ""))) {
    errors.push("A South African ID number is 13 digits. Choose Passport above if that is what you have.");
  }
  if (values.bank_account_number && !/^[0-9\s-]{6,20}$/.test(values.bank_account_number)) {
    errors.push("The account number should be digits only.");
  }
  for (const [field, label] of [
    ["date_of_birth", "Date of birth"],
    ["drivers_licence_expiry", "Licence expiry"],
    ["pdp_expiry", "PDP expiry"],
    ["claimed_start_date", "The date you started"],
  ] as const) {
    const value = values[field];
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errors.push(`${label} is not a valid date.`);
  }

  if (!input.declarationAccepted) {
    errors.push("Tick the declaration to confirm your answers are correct.");
  }

  const email = input.email.trim();
  if (email) {
    const taken = db()
      .prepare(`SELECT id FROM users WHERE lower(email) = lower(?)`)
      .get(email);
    if (taken) {
      errors.push(
        "There is already an account for that email address. Sign in instead, or speak to HR if you cannot get in.",
      );
    }
    const waiting = db()
      .prepare(`SELECT id FROM registrations WHERE lower(email) = lower(?) AND status = 'PENDING'`)
      .get(email);
    if (waiting) {
      errors.push("You have already registered and HR is still checking it. They will be in touch.");
    }
  }

  return errors;
}

export interface RegistrationResult {
  errors: string[];
  id?: number;
}

export function createRegistration(input: RegistrationInput): RegistrationResult {
  const errors = validateRegistration(input);
  if (errors.length > 0) return { errors };

  if (recentFromSource(input.sourceHash ?? "") >= MAX_PER_SOURCE_PER_HOUR) {
    return {
      errors: ["Too many registrations have been sent from this device. Try again later, or speak to HR."],
    };
  }

  const takeOnColumns = [...TAKE_ON_FIELDS];
  const extraColumns = [...REGISTRATION_EXTRA_FIELDS];
  const columns = [
    "first_name", "last_name", "email", "password_hash", "division_id",
    ...extraColumns, ...takeOnColumns, "declaration_accepted", "source_hash",
  ];

  const params: unknown[] = [
    input.firstName.trim(),
    input.lastName.trim(),
    input.email.trim().toLowerCase(),
    hashPassword(input.password),
    input.divisionId,
  ];

  for (const column of extraColumns) {
    const value = String(input.values[column] ?? "").trim();
    params.push(column === "claimed_start_date" ? value || null : value);
  }
  for (const column of takeOnColumns) {
    const value = String(input.values[column] ?? "").trim();
    if (column === "id_type") {
      params.push(["SA_ID", "PASSPORT", "ASYLUM", "OTHER"].includes(value) ? value : "SA_ID");
    } else if (column.endsWith("_expiry") || column === "date_of_birth") {
      params.push(value || null);
    } else {
      params.push(value);
    }
  }
  params.push(input.declarationAccepted ? 1 : 0, input.sourceHash ?? "");

  const info = db()
    .prepare(
      `INSERT INTO registrations (${columns.join(", ")})
       VALUES (${columns.map(() => "?").join(", ")})`,
    )
    .run(...params);

  // No actor: nobody is signed in. The trail still records that it happened.
  audit(null, "REGISTRATION_RECEIVED", "registrations", info.lastInsertRowid, `${input.firstName} ${input.lastName}`);
  return { errors: [], id: Number(info.lastInsertRowid) };
}

// ---------------------------------------------------------------------------
// Approving
// ---------------------------------------------------------------------------

/**
 * The terms of employment, which only the administrator sets. Deliberately
 * separate from what the applicant sent: nothing in here can be self-asserted.
 */
export interface ApprovalTerms {
  employeeNumber: string;
  email: string;
  role: "STAFF" | "MANAGER" | "ADMIN";
  divisionId: number | null;
  payBasis: "MONTHLY" | "WEEKLY" | "HOURLY";
  workDaysPerWeek: 5 | 6;
  ordinaryHoursPerDay: number;
  ordinaryHoursPerWeek: number;
  jobTitle: string;
  department: string;
  managerId: number | null;
  basicSalary: number;
  startDate: string;
  probationEndDate: string | null;
  employmentType: string;
}

/** The terms an administrator is offered to start from, before they adjust them. */
export function suggestedTerms(reg: RegistrationRow): ApprovalTerms {
  const hours = defaultHours(5);
  return {
    employeeNumber: nextEmployeeNumber(),
    email: reg.email,
    role: "STAFF",
    divisionId: reg.division_id,
    payBasis: "MONTHLY",
    workDaysPerWeek: 5,
    ordinaryHoursPerDay: hours.perDay,
    ordinaryHoursPerWeek: hours.perWeek,
    jobTitle: reg.claimed_job_title,
    department: reg.claimed_department,
    managerId: null,
    basicSalary: 0,
    startDate: reg.claimed_start_date ?? new Date().toISOString().slice(0, 10),
    probationEndDate: null,
    employmentType: "PERMANENT",
  };
}

export interface ApprovalResult {
  errors: string[];
  userId?: number;
}

/**
 * Approve a registration: create the account on the administrator's terms,
 * and carry the applicant's answers over as their verified take-on form.
 *
 * The password they chose at registration comes across as it was hashed, so
 * their first sign-in works without anybody having to send them a password.
 */
export function approveRegistration(
  actorId: number,
  registrationId: number,
  terms: ApprovalTerms,
): ApprovalResult {
  const conn = db();
  const reg = registrationById(registrationId);
  if (!reg) return { errors: ["That registration no longer exists."] };
  if (reg.status !== "PENDING") {
    return { errors: [`This registration has already been ${reg.status.toLowerCase()}.`] };
  }

  const staffInput: StaffInput = {
    employeeNumber: terms.employeeNumber,
    firstName: reg.first_name,
    lastName: reg.last_name,
    email: terms.email,
    role: terms.role,
    divisionId: terms.divisionId,
    payBasis: terms.payBasis,
    workDaysPerWeek: terms.workDaysPerWeek,
    // Left blank on approval: a new starter's actual days off are settled with
    // their manager, and blank falls back to the old weekend assumption rather
    // than guessing wrong and mis-costing their first leave request.
    restDays: "",
    worksRoster: false,
    // A new starter is on the standard figure until somebody agrees otherwise.
    annualLeaveDays: 0,
    ordinaryHoursPerDay: terms.ordinaryHoursPerDay,
    ordinaryHoursPerWeek: terms.ordinaryHoursPerWeek,
    jobTitle: terms.jobTitle,
    department: terms.department,
    managerId: terms.managerId,
    phone: reg.cell_number,
    dateOfBirth: reg.date_of_birth,
    idNumber: reg.id_number,
    emergencyContactName: reg.kin_name,
    emergencyContactPhone: reg.kin_phone,
    basicSalary: terms.basicSalary,
    startDate: terms.startDate,
    probationEndDate: terms.probationEndDate,
    employmentType: terms.employmentType,
    status: "ACTIVE",
    endDate: null,
  };

  const errors = validateStaff(staffInput);
  if (errors.length > 0) return { errors };

  let userId = 0;

  conn.transaction(() => {
    // createStaff hashes whatever password it is given; the throwaway it hashes
    // here is replaced immediately by the one the applicant chose.
    userId = createStaff(actorId, staffInput, temporaryPassword());
    conn.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(reg.password_hash, userId);

    const columns = [...TAKE_ON_FIELDS];
    const values = columns.map((column) => reg[column as keyof RegistrationRow] ?? "");

    conn
      .prepare(
        `INSERT INTO employee_details (user_id, ${columns.join(", ")}, status, declaration_accepted,
           submitted_at, verified_at, verified_by, review_note)
         VALUES (?, ${columns.map(() => "?").join(", ")}, 'VERIFIED', ?, ?, datetime('now'), ?, ?)`,
      )
      .run(
        userId, ...values, reg.declaration_accepted, reg.created_at, actorId,
        "Registered by the employee and approved by HR.",
      );

    conn
      .prepare(
        `UPDATE registrations
         SET status = 'APPROVED', reviewed_by = ?, reviewed_at = datetime('now'), user_id = ?, review_note = ''
         WHERE id = ?`,
      )
      .run(actorId, userId, registrationId);
  })();

  audit(actorId, "REGISTRATION_APPROVED", "registrations", registrationId, `${reg.first_name} ${reg.last_name}`);
  return { errors: [], userId };
}

/** Turn a registration down, with a reason the applicant can be told. */
export function declineRegistration(actorId: number, registrationId: number, note: string): string[] {
  const reg = registrationById(registrationId);
  if (!reg) return ["That registration no longer exists."];
  if (reg.status !== "PENDING") return [`This registration has already been ${reg.status.toLowerCase()}.`];
  if (!note.trim()) return ["Say why, so there is a record of the decision."];

  db()
    .prepare(
      `UPDATE registrations
       SET status = 'DECLINED', reviewed_by = ?, reviewed_at = datetime('now'), review_note = ?
       WHERE id = ?`,
    )
    .run(actorId, note.trim(), registrationId);

  audit(actorId, "REGISTRATION_DECLINED", "registrations", registrationId, note.trim());
  return [];
}

const ID_TYPE_LABELS: Record<string, string> = {
  SA_ID: "South African ID",
  PASSPORT: "Passport",
  ASYLUM: "Asylum or refugee permit",
  OTHER: "Other document",
};

/** The answers as label and value pairs, for the administrator's review screen. */
export function answersFor(reg: RegistrationRow): { label: string; value: string }[] {
  const show = (field: TakeOnField) => String(reg[field as keyof RegistrationRow] ?? "");
  return TAKE_ON_FIELDS.filter((f) => show(f).trim() !== "").map((field) => ({
    label: field === "id_type" ? "Identity document" : labelFor(field),
    value: field === "id_type" ? (ID_TYPE_LABELS[show(field)] ?? show(field)) : show(field),
  }));
}
