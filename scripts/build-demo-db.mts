/**
 * Builds the demonstration database as a file, at build time.
 *
 *   npm run demo:db
 *
 * A serverless host gives each instance a scratch directory and nothing else,
 * so the demonstration copy has to arrive with its database already made.
 * Building it here rather than on the first request keeps the first visitor
 * off a cold start that has to create ten people, a month of attendance and a
 * year of accrual before it can answer them.
 */
import fs from "node:fs";
import path from "node:path";

const target = path.resolve("demo/avemel-demo.db");

fs.mkdirSync(path.dirname(target), { recursive: true });
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(target + suffix, { force: true });

// Set before the database module is loaded: it reads the path once, on import.
process.env.DATABASE_PATH = target;
delete process.env.DEMO_MODE;

const { db } = await import("../src/lib/db");
const { seedDemoCompany } = await import("../src/lib/demo-seed");

seedDemoCompany();

// Fold the write-ahead log back into the file itself, so the one file that
// ships is the whole database.
const conn = db();
conn.pragma("wal_checkpoint(TRUNCATE)");
conn.pragma("journal_mode = DELETE");
conn.close();

const size = fs.statSync(target).size;
console.log(`Built ${path.relative(process.cwd(), target)} (${Math.round(size / 1024)} KB).`);
