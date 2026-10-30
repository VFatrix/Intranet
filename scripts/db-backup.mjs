/**
 * Copies the database safely while the app is still writing to it, then
 * proves the copy is sound.
 *
 *   node scripts/db-backup.mjs SOURCE.db DESTINATION.db
 *
 * Uses SQLite's online-backup API rather than a file copy. Copying the file
 * directly under a live writer can capture a half-written page and produce a
 * backup that restores to a corrupt database — which you would only discover
 * on the day you needed it.
 *
 * Prints the staff count so the caller can refuse an empty backup.
 */
import Database from "better-sqlite3";

const [source, destination] = process.argv.slice(2);

if (!source || !destination) {
  console.error("Usage: node scripts/db-backup.mjs SOURCE.db DESTINATION.db");
  process.exit(1);
}

const db = new Database(source, { readonly: true, fileMustExist: true });

try {
  await db.backup(destination);
} catch (error) {
  console.error(`Backup failed: ${error.message}`);
  process.exit(1);
}

db.close();

// Read the copy back and check it, rather than trusting that it was written.
const copy = new Database(destination, { readonly: true, fileMustExist: true });
const integrity = copy.pragma("integrity_check", { simple: true });

if (integrity !== "ok") {
  console.error(`The copy failed its integrity check: ${integrity}`);
  process.exit(1);
}

const staff = copy.prepare("SELECT COUNT(*) AS n FROM users").get().n;
const documents = copy.prepare("SELECT COUNT(*) AS n FROM documents").get().n;
copy.close();

console.log(`${staff} ${documents}`);
