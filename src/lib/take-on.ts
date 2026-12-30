import { audit, db } from "./db";
import { hashPassword, temporaryPassword } from "./passwords";
import type { User } from "./types";

/**
 * The employee take-on form: the details a new starter provides for
 * themselves. They own it until they submit it, HR then verifies it or returns
 * it for correction, and the verified answers flow onto their profile.
 */

export type TakeOnStatus = "NOT_STARTED" | "DRAFT" | "SUBMITTED" | "VERIFIED" | "RETURNED";

export interface EmployeeDetails {
  user_id: number;
  full_names: string;
  preferred_name: string;
  id_type: "SA_ID" | "PASSPORT" | "ASYLUM" | "OTHER";
  id_number: string;
  passport_country: string;
  date_of_birth: string | null;
  gender: string;
  nationality: string;
  marital_status: string;
  home_language: string;
  cell_number: string;
  alternate_number: string;
  personal_email: string;
  physical_address: string;
  postal_address: string;
  kin_name: string;
  kin_relationship: string;
  kin_phone: string;
  kin_alternate_phone: string;
  tax_number: string;
  uif_reference: string;
  medical_aid_scheme: string;
  medical_aid_number: string;
  medical_aid_main_member: string;
  provident_fund_number: string;
  bank_name: string;
  bank_branch_code: string;
  bank_account_number: string;
  bank_account_type: string;
  bank_account_holder: string;
  drivers_licence_code: string;
  drivers_licence_expiry: string | null;
  pdp_expiry: string | null;
  highest_qualification: string;
  other_skills: string;
  status: "DRAFT" | "SUBMITTED" | "VERIFIED" | "RETURNED";
  declaration_accepted: number;
  submitted_at: string | null;
  verified_at: string | null;
  verified_by: number | null;
  review_note: string;
  updated_at: string;
}

/** Every field the employee fills in, in the order the form asks for them. */
export const TAKE_ON_FIELDS = [
  "full_names", "preferred_name", "id_type", "id_number", "passport_country", "date_of_birth",
  "gender", "nationality", "marital_status", "home_language",
  "cell_number", "alternate_number", "personal_email", "physical_address", "postal_address",
  "kin_name", "kin_relationship", "kin_phone", "kin_alternate_phone",
  "tax_number", "uif_reference", "medical_aid_scheme", "medical_aid_number",
  "medical_aid_main_member", "provident_fund_number",
  "bank_name", "bank_branch_code", "bank_account_number", "bank_account_type", "bank_account_holder",
  "drivers_licence_code", "drivers_licence_expiry", "pdp_expiry",
  "highest_qualification", "other_skills",
] as const;

export type TakeOnField = (typeof TAKE_ON_FIELDS)[number];

export function detailsFor(userId: number): EmployeeDetails | undefined {
  return db().prepare(`SELECT * FROM employee_details WHERE user_id = ?`).get(userId) as
    | EmployeeDetails
    | undefined;
}

export function takeOnStatus(userId: number): TakeOnStatus {
  return detailsFor(userId)?.status ?? "NOT_STARTED";
}

/** Sections the employee works through, used for the progress indicator. */
export const SECTIONS: { key: string; title: string; fields: TakeOnField[] }[] = [
  {
    key: "identity",
    title: "Your details",
    // id_type is a dropdown that always has a value, so it is not counted as
    // an answer the employee still owes.
    fields: ["full_names", "id_number", "date_of_birth"],
  },
  {
    key: "contact",
    title: "Contact",
    fields: ["cell_number", "physical_address"],
  },
  {
    key: "kin",
    title: "Next of kin",
    fields: ["kin_name", "kin_relationship", "kin_phone"],
  },
  {
    key: "statutory",
    title: "Tax and funds",
    fields: ["tax_number"],
  },
  {
    key: "banking",
    title: "Where your salary is paid",
    fields: ["bank_name", "bank_account_number", "bank_branch_code", "bank_account_holder"],
  },
];

/** The fields that must be answered before the form can be submitted. */
export const REQUIRED_FIELDS: TakeOnField[] = SECTIONS.flatMap((s) => s.fields);

const FIELD_LABELS: Partial<Record<TakeOnField, string>> = {
  full_names: "Full names as they appear on your ID",
  id_number: "Identity or passport number",
  date_of_birth: "Date of birth",
  cell_number: "Cellphone number",
  physical_address: "Home address",
  kin_name: "Next of kin",
  kin_relationship: "Their relationship to you",
  kin_phone: "Their phone number",
  tax_number: "Tax reference number",
  bank_name: "Bank",
  bank_account_number: "Account number",
  bank_branch_code: "Branch code",
  bank_account_holder: "Account holder",
};

export function labelFor(field: TakeOnField): string {
  return FIELD_LABELS[field] ?? field.replace(/_/g, " ");
}

/** How much of the form is answered, for the progress bar. */
export function completeness(details: EmployeeDetails | undefined): {
  answered: number;
  total: number;
  percent: number;
  missing: TakeOnField[];
} {
  const total = REQUIRED_FIELDS.length;
  if (!details) return { answered: 0, total, percent: 0, missing: [...REQUIRED_FIELDS] };

  const missing = REQUIRED_FIELDS.filter((f) => {
    const value = details[f as keyof EmployeeDetails];
    return value === null || value === undefined || String(value).trim() === "";
  });

  const answered = total - missing.length;
  return { answered, total, percent: Math.round((answered / total) * 100), missing };
}

export interface SaveResult {
  errors: string[];
  status?: TakeOnStatus;
  attachmentWarnings?: string[];
}

/**
 * Saves the employee's answers. `submit` runs the completeness check; saving a
 * draft never does, so nobody is trapped part-way through a long form.
 */
export function saveTakeOn(
  userId: number,
  values: Record<string, string>,
  submit: boolean,
  declarationAccepted: boolean,
): SaveResult {
  const conn = db();
  const errors: string[] = [];

  const existing = detailsFor(userId);
  if (existing && (existing.status === "SUBMITTED" || existing.status === "VERIFIED")) {
    return { errors: ["Your form has already been submitted. Ask HR if something needs changing."] };
  }

  const idType = ["SA_ID", "PASSPORT", "ASYLUM", "OTHER"].includes(values.id_type)
    ? values.id_type
    : "SA_ID";

  if (submit) {
    const merged = { ...(existing ?? {}), ...values, id_type: idType } as unknown as EmployeeDetails;
    const { missing } = completeness(merged);
    for (const field of missing) errors.push(`${labelFor(field)} is needed.`);

    if (!declarationAccepted) {
      errors.push("Tick the declaration to confirm your answers are correct.");
    }

    // A South African ID number is thirteen digits; a passport is free-form.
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
    ] as const) {
      const value = values[field];
      if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errors.push(`${label} is not a valid date.`);
    }

    if (errors.length > 0) return { errors };
  }

  const status = submit ? "SUBMITTED" : "DRAFT";
  const columns = TAKE_ON_FIELDS.map((f) => f);
  const assignments = columns.map((c) => `${c} = ?`).join(", ");

  const params = columns.map((c) => {
    if (c === "id_type") return idType;
    const value = (values[c] ?? "").trim();
    // Date columns are nullable; an empty string would fail a date comparison.
    if (c.endsWith("_expiry") || c === "date_of_birth") return value || null;
    return value;
  });

  if (existing) {
    conn
      .prepare(
        `UPDATE employee_details SET ${assignments}, status = ?, declaration_accepted = ?,
           submitted_at = ?, review_note = '', updated_at = datetime('now')
         WHERE user_id = ?`,
      )
      .run(
        ...params, status, declarationAccepted ? 1 : 0,
        submit ? new Date().toISOString() : existing.submitted_at, userId,
      );
  } else {
    conn
      .prepare(
        `INSERT INTO employee_details (user_id, ${columns.join(", ")}, status, declaration_accepted, submitted_at)
         VALUES (?, ${columns.map(() => "?").join(", ")}, ?, ?, ?)`,
      )
      .run(
        userId, ...params, status, declarationAccepted ? 1 : 0,
        submit ? new Date().toISOString() : null,
      );
  }

  audit(userId, submit ? "TAKE_ON_SUBMITTED" : "TAKE_ON_SAVED", "employee_details", userId);
  return { errors: [], status };
}

/**
 * HR accepts the form. The answers that also live on the staff record are
 * copied across, so the directory and the take-on form cannot disagree.
 */
export function verifyTakeOn(
  userId: number,
  verifierId: number,
  note: string,
  opts: { setTemporaryPassword?: boolean } = {},
): string | null {
  const conn = db();

  const credential = opts.setTemporaryPassword
    ? temporaryPassword()
    : null;

  const passwordHash = credential
    ? hashPassword(credential)
    : null;

  conn.transaction(() => {
    // Verify the reviewer's permissions.
    const verifier = conn
      .prepare(
        `SELECT role FROM users
         WHERE id = ?
         AND status != 'TERMINATED'`
      )
      .get(verifierId) as
      | { role: string }
      | undefined;

    if (
      !verifier ||
      !["ADMIN", "MANAGER"].includes(verifier.role)
    ) {
      throw new Error("You are not authorized to verify take-on forms.");
    }

    if (credential && verifier.role !== "ADMIN") {
      throw new Error(
        "Only administrators may reset employee passwords."
      );
    }

    const details = detailsFor(userId);

    if (!details) {
      throw new Error(
        "There is no take-on form for that employee."
      );
    }

    // Mark the take-on form as verified.
    conn.prepare(
      `UPDATE employee_details
       SET status = 'VERIFIED',
           verified_at = datetime('now'),
           verified_by = ?,
           review_note = ?
       WHERE user_id = ?`
    ).run(verifierId, note, userId);

    // Update the employee's personal information.
    const result = conn.prepare(
      `UPDATE users SET
         date_of_birth = COALESCE(NULLIF(?, ''), date_of_birth),
         id_number = COALESCE(NULLIF(?, ''), id_number),
         phone = COALESCE(NULLIF(?, ''), phone),
         emergency_contact_name = COALESCE(NULLIF(?, ''), emergency_contact_name),
         emergency_contact_phone = COALESCE(NULLIF(?, ''), emergency_contact_phone)
       WHERE id = ?`
    ).run(
      details.date_of_birth ?? "",
      details.id_number,
      details.cell_number,
      details.kin_name,
      details.kin_phone,
      userId
    );

    if (result.changes !== 1) {
      throw new Error("Employee account not found.");
    }

    audit(
      verifierId,
      "TAKE_ON_VERIFIED",
      "employee_details",
      userId
    );

    // Apply the optional temporary password.
    if (passwordHash) {
      conn.prepare(
        `UPDATE users
         SET password_hash = ?,
             must_change_password = 1
         WHERE id = ?`
      ).run(passwordHash, userId);

      // Revoke all existing employee sessions.
      conn.prepare(
        `DELETE FROM sessions WHERE user_id = ?`
      ).run(userId);

      audit(
        verifierId,
        "PASSWORD_TEMPORARY_SET",
        "users",
        userId,
        "on take-on verification"
      );
    }
  })();

  return credential;
}

/** Sends the form back for correction, with a note saying what is wrong. */
export function returnTakeOn(userId: number, reviewerId: number, note: string): void {
  db()
    .prepare(`UPDATE employee_details SET status = 'RETURNED', review_note = ? WHERE user_id = ?`)
    .run(note, userId);
  audit(reviewerId, "TAKE_ON_RETURNED", "employee_details", userId, note);
}

export interface TakeOnQueueRow {
  user_id: number;
  first_name: string;
  last_name: string;
  employee_number: string;
  department: string;
  start_date: string;
  division_name: string | null;
  status: TakeOnStatus;
  submitted_at: string | null;
}

/** Everyone's take-on position, including those who have not started. */
export function takeOnQueue(): TakeOnQueueRow[] {
  return db()
    .prepare(
      `SELECT u.id AS user_id, u.first_name, u.last_name, u.employee_number, u.department,
              u.start_date, d.name AS division_name,
              COALESCE(e.status, 'NOT_STARTED') AS status, e.submitted_at
       FROM users u
       LEFT JOIN employee_details e ON e.user_id = u.id
       LEFT JOIN divisions d ON d.id = u.division_id
       WHERE u.status != 'TERMINATED'
       ORDER BY
         CASE COALESCE(e.status, 'NOT_STARTED')
           WHEN 'SUBMITTED' THEN 0 WHEN 'RETURNED' THEN 1
           WHEN 'NOT_STARTED' THEN 2 WHEN 'DRAFT' THEN 3 ELSE 4 END,
         u.start_date DESC`,
    )
    .all() as TakeOnQueueRow[];
}

export function awaitingVerificationCount(): number {
  return (db()
    .prepare(`SELECT COUNT(*) AS n FROM employee_details WHERE status = 'SUBMITTED'`)
    .get() as { n: number }).n;
}

/** Licences expiring soon — the alert a logistics business actually needs. */
export function expiringLicences(withinDays = 60) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + withinDays);
  const to = cutoff.toISOString().slice(0, 10);

  return db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.employee_number,
              e.drivers_licence_expiry, e.pdp_expiry, e.drivers_licence_code
       FROM employee_details e JOIN users u ON u.id = e.user_id
       WHERE u.status != 'TERMINATED'
         AND ((e.drivers_licence_expiry IS NOT NULL AND e.drivers_licence_expiry <= ?)
           OR (e.pdp_expiry IS NOT NULL AND e.pdp_expiry <= ?))
       ORDER BY MIN(COALESCE(e.drivers_licence_expiry, '9999'), COALESCE(e.pdp_expiry, '9999'))`,
    )
    .all(to, to) as {
    id: number; first_name: string; last_name: string; employee_number: string;
    drivers_licence_expiry: string | null; pdp_expiry: string | null; drivers_licence_code: string;
  }[];
}

export function canEdit(details: EmployeeDetails | undefined, viewer: User): boolean {
  if (viewer.role === "ADMIN") return true;
  if (!details) return true;
  return details.status === "DRAFT" || details.status === "RETURNED";
}
