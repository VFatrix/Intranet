import { audit, db } from "./db";
import { hashPassword } from "./passwords";
import { defaultHours, initialPassword, MAX_ORDINARY_HOURS_PER_WEEK } from "./users";

/**
 * Loading staff from a spreadsheet, shared by the command line and the back
 * office. Parsing, checking and applying are separate steps so the app can
 * show exactly what an upload would change before anything is written.
 */

export const IMPORT_COLUMNS = [
  "division_code", "division_name", "employee_number", "first_name", "last_name", "email", "role",
  "job_title", "department", "pay_basis", "work_days_per_week", "rest_days", "works_roster", "annual_leave_days", "ordinary_hours_per_day",
  "ordinary_hours_per_week", "basic_salary", "start_date", "end_date", "date_of_birth", "phone",
  "id_number", "manager_employee_number", "employment_type", "status",
] as const;

/** Only employee_number and first_name are actually required. */
export const REQUIRED_COLUMNS = ["employee_number", "first_name"] as const;
const STAFF_COLUMNS = new Set<string>(IMPORT_COLUMNS);
export const CREDENTIAL_COLUMN_ERROR = "Remove credential columns from the staff CSV before importing it.";

function isCredentialColumn(column: string): boolean {
  const name = column.toLowerCase().replace(/[^a-z0-9]/g, "");
  return /password|passwd|passphrase|passcode|credential|secret|token|apikey|privatekey|recoverycode|onetimecode/.test(name) ||
    /^(?:login|initial|temporary|temp|reset|user|auth|hashed)?(?:pass|pwd|pin|otp)(?:hash|digest|code)?$/.test(name);
}

export function hasCredentialColumns(rows: Record<string, string>[]): boolean {
  return rows.some((row) => Object.keys(row).some(isCredentialColumn));
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** CSV reader handling quoted fields, embedded commas and escaped quotes. */
export function parseCsv(text: string, { staffOnly = false } = {}): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  // Strip a byte-order mark, which Excel adds and which would otherwise
  // corrupt the first column name.
  const input = text.replace(/^﻿/, "");

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  const populated = rows.filter((r) => r.some((c) => c.trim() !== ""));
  const [header, ...body] = populated;
  if (!header) return [];

  const keys = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  if (staffOnly && keys.some(isCredentialColumn)) throw new Error(CREDENTIAL_COLUMN_ERROR);

  const columns = keys.map((key, index) => ({ key, index }))
    .filter(({ key }) => !staffOnly || STAFF_COLUMNS.has(key));
  return body.map((cells) => Object.fromEntries(columns.map(({ key, index }) => [key, (cells[index] ?? "").trim()])));
}

export function missingColumns(rows: Record<string, string>[]): string[] {
  if (rows.length === 0) return [...REQUIRED_COLUMNS];
  const present = new Set(Object.keys(rows[0]));
  return REQUIRED_COLUMNS.filter((c) => !present.has(c));
}

// ---------------------------------------------------------------------------
// Normalising one row
// ---------------------------------------------------------------------------

export interface NormalisedRow {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  divisionCode: string;
  divisionName: string;
  payBasis: string;
  workDaysPerWeek: number;
  restDays: string;
  worksRoster: boolean;
  annualLeaveDays: number;
  ordinaryHoursPerDay: number;
  ordinaryHoursPerWeek: number;
  jobTitle: string;
  department: string;
  phone: string;
  dateOfBirth: string | null;
  idNumber: string;
  basicSalary: number;
  startDate: string;
  /** Last day of service, for somebody who has left or is on a fixed term. */
  endDate: string | null;
  employmentType: string;
  status: string;
  managerEmployeeNumber: string;
  /** Columns actually present in the file, so a blank is never mistaken for a clearing edit. */
  supplied: Set<string>;
}

function pick<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  const upper = (value || "").toUpperCase();
  return (allowed as readonly string[]).includes(upper) ? (upper as T) : fallback;
}

export function normaliseRow(row: Record<string, string>): NormalisedRow {
  const employeeNumber = (row["employee_number"] || "").trim().toUpperCase();
  const workDaysPerWeek = Number(row["work_days_per_week"]) === 6 ? 6 : 5;
  // Which days they are off, e.g. "SUN" or "SAT,SUN". Blank keeps the old
  // weekend assumption rather than guessing.
  const restDays = String(row["rest_days"] ?? "").trim();
  // Staff on hours and shifts: "yes", "y", "1" or "true" all read as a roster.
  const worksRoster = /^(y|yes|1|true|roster)$/i.test(String(row["works_roster"] ?? "").trim());
  // Blank means the standard figure for their working week.
  const annualLeaveDays = Number(String(row["annual_leave_days"] ?? "").trim()) || 0;
  const fallbackHours = defaultHours(workDaysPerWeek);

  const perDay = Number(row["ordinary_hours_per_day"]) || fallbackHours.perDay;
  const perWeek =
    Number(row["ordinary_hours_per_week"]) ||
    Math.min(MAX_ORDINARY_HOURS_PER_WEEK, perDay * workDaysPerWeek);

  const supplied = new Set(
    Object.entries(row)
      .filter(([, v]) => (v ?? "").trim() !== "")
      .map(([k]) => k),
  );

  return {
    employeeNumber,
    firstName: (row["first_name"] || "").trim(),
    lastName: (row["last_name"] || "").trim(),
    // No mailbox means an obviously unusable address; they sign in with their number.
    email: (row["email"] || "").trim() || `${employeeNumber.toLowerCase()}@avemel.local`,
    role: pick(row["role"], ["STAFF", "MANAGER", "ADMIN"] as const, "STAFF"),
    divisionCode: (row["division_code"] || "").trim().toUpperCase(),
    divisionName: (row["division_name"] || "").trim(),
    payBasis: pick(row["pay_basis"], ["MONTHLY", "WEEKLY", "HOURLY"] as const, "MONTHLY"),
    workDaysPerWeek,
    restDays,
    worksRoster,
    annualLeaveDays,
    ordinaryHoursPerDay: perDay,
    ordinaryHoursPerWeek: perWeek,
    jobTitle: (row["job_title"] || "").trim(),
    department: (row["department"] || "").trim(),
    phone: (row["phone"] || "").trim(),
    dateOfBirth: (row["date_of_birth"] || "").trim() || null,
    idNumber: (row["id_number"] || "").trim(),
    basicSalary: Number((row["basic_salary"] || "0").replace(/[^0-9.]/g, "")) || 0,
    startDate: (row["start_date"] || "").trim() || new Date().toISOString().slice(0, 10),
    endDate: (row["end_date"] || "").trim() || null,
    employmentType: pick(
      row["employment_type"],
      ["PERMANENT", "FIXED_TERM", "PART_TIME", "CONTRACTOR", "INTERN"] as const,
      "PERMANENT",
    ),
    status: pick(row["status"], ["ACTIVE", "ON_NOTICE", "TERMINATED"] as const, "ACTIVE"),
    managerEmployeeNumber: (row["manager_employee_number"] || "").trim().toUpperCase(),
    supplied,
  };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

export interface RowPreview {
  line: number;
  employeeNumber: string;
  name: string;
  action: "CREATE" | "UPDATE" | "UNCHANGED" | "SKIP";
  reason?: string;
  changes: FieldChange[];
}

export interface ImportPreview {
  rows: RowPreview[];
  creates: number;
  updates: number;
  unchanged: number;
  skipped: number;
  fileErrors: string[];
}

const COMPARED: [column: keyof NormalisedRow, dbColumn: string, label: string][] = [
  ["firstName", "first_name", "First name"],
  ["lastName", "last_name", "Last name"],
  ["email", "email", "Email"],
  ["role", "role", "Access level"],
  ["payBasis", "pay_basis", "Pay basis"],
  ["workDaysPerWeek", "work_days_per_week", "Working days"],
  ["restDays", "rest_days", "Days off"],
  ["worksRoster", "works_roster", "Rotating roster"],
  ["annualLeaveDays", "annual_leave_days", "Annual leave days a year"],
  ["ordinaryHoursPerDay", "ordinary_hours_per_day", "Hours a day"],
  ["ordinaryHoursPerWeek", "ordinary_hours_per_week", "Hours a week"],
  ["jobTitle", "job_title", "Job title"],
  ["department", "department", "Department"],
  ["phone", "phone", "Phone"],
  ["dateOfBirth", "date_of_birth", "Date of birth"],
  ["idNumber", "id_number", "Identity number"],
  ["basicSalary", "basic_salary", "Basic pay"],
  ["startDate", "start_date", "Start date"],
  ["endDate", "end_date", "Last day"],
  ["employmentType", "employment_type", "Employment type"],
  ["status", "status", "Status"],
];

/** Works out what an upload would do, without writing anything. */
export function previewImport(rawRows: Record<string, string>[]): ImportPreview {
  const conn = db();
  const preview: ImportPreview = {
    rows: [], creates: 0, updates: 0, unchanged: 0, skipped: 0, fileErrors: [],
  };

  const missing = missingColumns(rawRows);
  if (missing.length > 0) {
    preview.fileErrors.push(
      `The file is missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
    );
    return preview;
  }

  const seen = new Set<string>();
  const find = conn.prepare(`SELECT * FROM users WHERE employee_number = ?`);
  const emailClash = conn.prepare(
    `SELECT employee_number FROM users WHERE lower(email) = lower(?) AND employee_number != ?`,
  );

  rawRows.forEach((raw, index) => {
    const line = index + 2; // row 1 is the header
    const row = normaliseRow(raw);

    const reject = (reason: string) => {
      preview.rows.push({
        line, employeeNumber: row.employeeNumber || "—",
        name: `${row.firstName} ${row.lastName}`.trim() || "—",
        action: "SKIP", reason, changes: [],
      });
      preview.skipped++;
    };

    if (!row.employeeNumber || !row.firstName) {
      reject("An employee number and a first name are both required.");
      return;
    }
    if (seen.has(row.employeeNumber)) {
      reject(`${row.employeeNumber} appears more than once in this file.`);
      return;
    }
    seen.add(row.employeeNumber);

    if (row.ordinaryHoursPerWeek > MAX_ORDINARY_HOURS_PER_WEEK) {
      reject(`${row.ordinaryHoursPerWeek} ordinary hours a week exceeds the statutory ${MAX_ORDINARY_HOURS_PER_WEEK}.`);
      return;
    }
    if (row.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(row.dateOfBirth)) {
      reject(`Date of birth "${row.dateOfBirth}" is not in yyyy-mm-dd form.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.startDate)) {
      reject(`Start date "${row.startDate}" is not in yyyy-mm-dd form.`);
      return;
    }
    if (row.endDate && !/^\d{4}-\d{2}-\d{2}$/.test(row.endDate)) {
      reject(`Last day "${row.endDate}" is not in yyyy-mm-dd form.`);
      return;
    }
    if (row.endDate && row.endDate < row.startDate) {
      reject(`Last day ${row.endDate} falls before the start date ${row.startDate}.`);
      return;
    }

    const clash = emailClash.get(row.email, row.employeeNumber) as { employee_number: string } | undefined;
    if (clash) {
      reject(`The address ${row.email} already belongs to ${clash.employee_number}.`);
      return;
    }

    const existing = find.get(row.employeeNumber) as Record<string, unknown> | undefined;
    const name = `${row.firstName} ${row.lastName}`.trim();

    if (!existing) {
      preview.rows.push({ line, employeeNumber: row.employeeNumber, name, action: "CREATE", changes: [] });
      preview.creates++;
      return;
    }

    const changes: FieldChange[] = [];
    for (const [key, dbColumn, label] of COMPARED) {
      // A blank cell leaves the existing value alone rather than wiping it.
      const columnInFile = dbColumnToFileColumn(dbColumn);
      if (columnInFile && !row.supplied.has(columnInFile)) continue;

      const next = String(row[key] ?? "");
      const current = String(existing[dbColumn] ?? "");
      if (next !== current) changes.push({ field: label, from: current || "—", to: next || "—" });
    }

    if (changes.length === 0) {
      preview.rows.push({ line, employeeNumber: row.employeeNumber, name, action: "UNCHANGED", changes: [] });
      preview.unchanged++;
    } else {
      preview.rows.push({ line, employeeNumber: row.employeeNumber, name, action: "UPDATE", changes });
      preview.updates++;
    }
  });

  return preview;
}

/** Maps a users column back to the spreadsheet column that supplies it. */
function dbColumnToFileColumn(dbColumn: string): string | null {
  const map: Record<string, string> = {
    first_name: "first_name", last_name: "last_name", email: "email", role: "role",
    pay_basis: "pay_basis", work_days_per_week: "work_days_per_week", rest_days: "rest_days", works_roster: "works_roster", annual_leave_days: "annual_leave_days",
    ordinary_hours_per_day: "ordinary_hours_per_day",
    ordinary_hours_per_week: "ordinary_hours_per_week",
    job_title: "job_title", department: "department", phone: "phone",
    date_of_birth: "date_of_birth", id_number: "id_number", basic_salary: "basic_salary",
    start_date: "start_date", end_date: "end_date", employment_type: "employment_type", status: "status",
  };
  return map[dbColumn] ?? null;
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

export interface CreatedAccount {
  employeeNumber: string;
  name: string;
  signInWith: string;
  password: string;
  mustChangePassword: boolean;
}

export interface ImportResult {
  created: CreatedAccount[];
  updated: string[];
  skipped: string[];
}

/**
 * Writes an upload to the database. Matching on employee number means a
 * re-run updates people in place, leaving their attendance, leave and
 * documents untouched, and never resets an existing password.
 */
export function applyImport(rawRows: Record<string, string>[], actorId: number | null): ImportResult {
  const conn = db();
  const result: ImportResult = { created: [], updated: [], skipped: [] };

  const preview = previewImport(rawRows);
  const verdict = new Map(preview.rows.map((r) => [r.line, r]));

  const divisionCache = new Map<string, number>();
  function divisionId(code: string, name: string): number | null {
    const key = code.trim().toUpperCase();
    if (!key) return null;
    if (divisionCache.has(key)) return divisionCache.get(key)!;

    const existing = conn.prepare(`SELECT id FROM divisions WHERE code = ?`).get(key) as { id: number } | undefined;
    if (existing) {
      divisionCache.set(key, existing.id);
      return existing.id;
    }
    const info = conn
      .prepare(`INSERT INTO divisions (code, name, sort_order) VALUES (?, ?, ?)`)
      .run(key, name || key, divisionCache.size + 1);
    divisionCache.set(key, Number(info.lastInsertRowid));
    return Number(info.lastInsertRowid);
  }

  const insert = conn.prepare(
    `INSERT INTO users
       (employee_number, first_name, last_name, email, password_hash, role, division_id, pay_basis,
        work_days_per_week, rest_days, works_roster, annual_leave_days,
        ordinary_hours_per_day, ordinary_hours_per_week,
        job_title, department, phone, date_of_birth, id_number, basic_salary,
        start_date, end_date, employment_type, status, must_change_password)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  /**
   * Updates only the columns the file actually carried. Writing every column
   * would let a file listing just employee_number and first_name silently
   * blank out everybody's job title, phone and salary — the preview says
   * "unchanged", so the damage would go unnoticed.
   */
  function updateSupplied(row: NormalisedRow, division: number | null): boolean {
    const candidates: [fileColumn: string, dbColumn: string, value: unknown][] = [
      ["first_name", "first_name", row.firstName],
      ["last_name", "last_name", row.lastName],
      ["email", "email", row.email],
      ["role", "role", row.role],
      ["pay_basis", "pay_basis", row.payBasis],
      ["work_days_per_week", "work_days_per_week", row.workDaysPerWeek],
      ["rest_days", "rest_days", row.restDays],
      ["works_roster", "works_roster", row.worksRoster ? 1 : 0],
      ["annual_leave_days", "annual_leave_days", row.annualLeaveDays],
      ["ordinary_hours_per_day", "ordinary_hours_per_day", row.ordinaryHoursPerDay],
      ["ordinary_hours_per_week", "ordinary_hours_per_week", row.ordinaryHoursPerWeek],
      ["job_title", "job_title", row.jobTitle],
      ["department", "department", row.department],
      ["phone", "phone", row.phone],
      ["date_of_birth", "date_of_birth", row.dateOfBirth],
      ["id_number", "id_number", row.idNumber],
      ["basic_salary", "basic_salary", row.basicSalary],
      ["start_date", "start_date", row.startDate],
      ["end_date", "end_date", row.endDate],
      ["employment_type", "employment_type", row.employmentType],
      ["status", "status", row.status],
    ];

    const sets: string[] = [];
    const params: unknown[] = [];

    for (const [fileColumn, dbColumn, value] of candidates) {
      if (!row.supplied.has(fileColumn)) continue;
      sets.push(`${dbColumn} = ?`);
      params.push(value);
    }

    // Hours follow from the working week when the file gives the week but not
    // the hours, so a five-day worker moved to six is not left on nine hours.
    if (row.supplied.has("work_days_per_week") && !row.supplied.has("ordinary_hours_per_day")) {
      sets.push("ordinary_hours_per_day = ?", "ordinary_hours_per_week = ?");
      params.push(row.ordinaryHoursPerDay, row.ordinaryHoursPerWeek);
    }

    if (division !== null && row.supplied.has("division_code")) {
      sets.push("division_id = ?");
      params.push(division);
    }

    if (sets.length === 0) return false;

    params.push(row.employeeNumber);
    conn.prepare(`UPDATE users SET ${sets.join(", ")} WHERE employee_number = ?`).run(...params);
    return true;
  }

  const managerLinks: [string, string][] = [];

  conn.transaction(() => {
    rawRows.forEach((raw, index) => {
      const line = index + 2;
      const outcome = verdict.get(line);

      if (!outcome || outcome.action === "SKIP") {
        if (outcome?.reason) result.skipped.push(`${outcome.employeeNumber} — ${outcome.reason}`);
        return;
      }

      const row = normaliseRow(raw);
      const division = divisionId(row.divisionCode, row.divisionName);

      if (outcome.action === "CREATE") {
        const { password } = initialPassword(row.idNumber);
        insert.run(
          row.employeeNumber, row.firstName, row.lastName, row.email, hashPassword(password),
          row.role, division, row.payBasis, row.workDaysPerWeek, row.restDays,
          row.worksRoster ? 1 : 0, row.annualLeaveDays, row.ordinaryHoursPerDay,
          row.ordinaryHoursPerWeek, row.jobTitle, row.department, row.phone, row.dateOfBirth,
          row.idNumber, row.basicSalary, row.startDate, row.endDate, row.employmentType, row.status, 1,
        );
        result.created.push({
          employeeNumber: row.employeeNumber,
          name: `${row.firstName} ${row.lastName}`.trim(),
          signInWith: row.email.endsWith("@avemel.local") ? row.employeeNumber : row.email,
          password,
          mustChangePassword: true,
        });
      } else {
        updateSupplied(row, division);
        if (outcome.action === "UPDATE") {
          result.updated.push(`${row.employeeNumber} ${row.firstName} ${row.lastName}`.trim());
        }
      }

      if (row.managerEmployeeNumber) managerLinks.push([row.employeeNumber, row.managerEmployeeNumber]);
    });

    // Managers are linked afterwards so the order of rows never matters.
    const link = conn.prepare(
      `UPDATE users SET manager_id = (SELECT id FROM users WHERE employee_number = ?)
       WHERE employee_number = ?`,
    );
    for (const [employee, manager] of managerLinks) link.run(manager, employee);
  })();

  audit(
    actorId, "STAFF_IMPORTED", "users", "",
    `${result.created.length} created, ${result.updated.length} updated, ${result.skipped.length} skipped`,
  );

  return result;
}
