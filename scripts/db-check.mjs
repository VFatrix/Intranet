/**
 * Verifies a database file and reports what is in it.
 *
 *   node scripts/db-check.mjs FILE.db
 *
 * Exits non-zero if the file is missing, unreadable or fails SQLite's own
 * integrity check — so a restore can refuse a damaged archive before it
 * replaces anything that currently works.
 */
import Database from "better-sqlite3";

const [file] = process.argv.slice(2);

if (!file) {
  console.error("Usage: node scripts/db-check.mjs FILE.db");
  process.exit(1);
}

let db;
try {
  db = new Database(file, { readonly: true, fileMustExist: true });
} catch (error) {
  console.error(`Cannot open ${file}: ${error.message}`);
  process.exit(1);
}

const integrity = db.pragma("integrity_check", { simple: true });
if (integrity !== "ok") {
  console.error(`Integrity check failed: ${integrity}`);
  process.exit(1);
}

const staff = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
const documents = db.prepare("SELECT COUNT(*) AS n FROM documents").get().n;
db.close();

console.log(`${staff} ${documents}`);
