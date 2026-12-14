import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { DEMO_MODE } from "./demo";

const DB_PATH = path.resolve(
  process.env.DATABASE_PATH ?? (DEMO_MODE ? "/tmp/avemel-demo/avemel.db" : "data/avemel.db"),
);

let instance: Database.Database | null = null;

/**
 * The schema lives beside the source in development, but a production build is
 * a standalone bundle that does not carry `src/`, so the Dockerfile copies the
 * file next to the server instead. Look in both places rather than assuming
 * one, and fail with a message that says what to do about it.
 */
function readSchema(): string {
  const candidates = [
    path.join(process.cwd(), "src/lib/schema.sql"),
    path.join(process.cwd(), "schema.sql"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return fs.readFileSync(candidate, "utf8");
  }

  throw new Error(
    `Could not find schema.sql. Looked in:\n  ${candidates.join("\n  ")}\n` +
      "In a container it must be copied next to the server; see DEPLOYMENT.md.",
  );
}

/**
 * Single shared connection. Next.js reloads modules in development, so the
 * handle is cached on globalThis to avoid opening a new file handle per reload.
 */

//to enfore relationships with db records

export function db(): Database.Database {
  const cache = globalThis as { __avemelDb?: Database.Database };
  if (cache.__avemelDb) return cache.__avemelDb;
  if (instance) return instance;

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  if (DEMO_MODE) installPackagedDemoDatabase();
  const conn = new Database(DB_PATH);
  conn.pragma("journal_mode = WAL");
  conn.pragma("foreign_keys = ON");

  conn.exec(readSchema());
  migrate(conn);

  // Cached before anything else runs against it: the demonstration seed calls
  // back into db() through the leave and loan libraries, and must find this
  // connection rather than open a second one.
  instance = conn;
  cache.__avemelDb = conn;

  if (DEMO_MODE) seedDemoCompanyOnce(conn);

  return conn;
}

/**
 * Puts the demonstration database in place before it is opened.
 *
 * It is built during the build and ships as a file, so a cold start copies it
 * into the scratch directory rather than creating ten people, a month of
 * attendance and a year of accrual while somebody waits for the first page.
 */
function installPackagedDemoDatabase(): void {
  if (fs.existsSync(DB_PATH)) return;

  const packaged = [
    path.join(process.cwd(), "demo/avemel-demo.db"),
    path.join(process.cwd(), "avemel-demo.db"),
  ].find((candidate) => fs.existsSync(candidate));

  if (packaged) fs.copyFileSync(packaged, DB_PATH);
}

/**
 * Fills an empty demonstration database, for a demo running somewhere the
 * packaged file did not reach. Building it here costs the first visitor a
 * slow page, so it is the fallback rather than the plan.
 */
function seedDemoCompanyOnce(conn: Database.Database): void {
  const people = (conn.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
  if (people > 0) return;

  // Required here rather than imported at the top: the seed imports this
  // module back, and by now the connection above is cached for it to find.
  const { seedDemoCompany } = require("./demo-seed") as { seedDemoCompany: () => boolean };
  seedDemoCompany();
}

/**
 * `CREATE TABLE IF NOT EXISTS` leaves an existing table alone, so a column
 * added to the schema after a database was created would never appear. Each
 * entry here adds one if it is missing, which keeps an install that predates
 * the change working without a separate migration tool.
 */
const ADDED_COLUMNS: [table: string, column: string, definition: string][] = [
  ["users", "must_change_password", "INTEGER NOT NULL DEFAULT 0"],
  ["users", "work_days_per_week", "INTEGER NOT NULL DEFAULT 5"],
  ["users", "ordinary_hours_per_day", "REAL NOT NULL DEFAULT 9"],
  ["users", "ordinary_hours_per_week", "REAL NOT NULL DEFAULT 45"],
  ["leave_types", "cycle_months", "INTEGER NOT NULL DEFAULT 0"],
  ["leave_types", "entitlement_days_5day", "REAL NOT NULL DEFAULT 0"],
  ["leave_types", "entitlement_days_6day", "REAL NOT NULL DEFAULT 0"],
  ["leave_types", "max_balance_5day", "REAL NOT NULL DEFAULT 0"],
  ["leave_types", "max_balance_6day", "REAL NOT NULL DEFAULT 0"],
  ["leave_types", "carry_over_months", "INTEGER NOT NULL DEFAULT 0"],
  // Which days of the week each employee is off. Avemel works seven days, so
  // "five-day week" does not imply Monday to Friday. Empty falls back to the
  // old assumption, so no balance moves until somebody fills it in.
  ["users", "rest_days", "TEXT NOT NULL DEFAULT ''"],
  // Staff on hours and shifts have no set days — the day off moves with the
  // roster — so their leave is costed as a share of the calendar instead.
  ["users", "works_roster", "INTEGER NOT NULL DEFAULT 0"],
  // Annual leave days a year agreed with one employee personally, above the
  // standard figure for their working week. 0 means the standard applies.
  ["users", "annual_leave_days", "REAL NOT NULL DEFAULT 0"],
];

function migrate(conn: Database.Database): void {
  const added = new Set<string>();
  for (const [table, column, definition] of ADDED_COLUMNS) {
    const columns = conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (columns.some((c) => c.name === column)) continue;
    conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    added.add(`${table}.${column}`);
  }

  // The two-year limit on carrying annual leave, applied once to a database
  // that predates the column. Only on the run that adds it, so an administrator
  // who later sets a different window — or none — keeps their choice.
  if (added.has("leave_types.carry_over_months")) {
    conn.prepare(`UPDATE leave_types SET carry_over_months = 24 WHERE code = 'ANNUAL'`).run();
  }

  // Carry a pre-existing monthly rate over to the new annual entitlement.
  const leaveTypeColumns = conn.prepare(`PRAGMA table_info(leave_types)`).all() as { name: string }[];
  if (leaveTypeColumns.some((c) => c.name === "accrual_days_per_month")) {
    conn.exec(
      `UPDATE leave_types
       SET entitlement_days_5day = ROUND(accrual_days_per_month * 12, 2),
           entitlement_days_6day = ROUND(accrual_days_per_month * 12, 2),
           max_balance_5day = max_balance,
           max_balance_6day = max_balance
       WHERE entitlement_days_5day = 0 AND accrual_days_per_month > 0`,
    );
  }
}

/** Record an action against the audit trail. */
export function audit(
  actorId: number | null,
  action: string,
  entity: string,
  entityId: string | number | bigint = "",
  detail = "",
): void {
  db()
    .prepare(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, detail)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(actorId, action, entity, String(entityId), detail);
}
