/**
 * Imports the staff roster from a CSV file.
 *
 *   npm run staff:import -- --dry-run
 *   npm run staff:import -- path/to/file.csv  # updates existing accounts only
 *   npm run staff:import -- path/to/file.csv --credentials-out /private/new.json
 *
 * The same parsing and matching runs behind Back office → Staff → Import, so
 * the two routes can never drift apart. The CSV lives outside version control
 * (data/ is gitignored) so real names, salaries and identity numbers never
 * reach the repository. See data/staff-import.example.csv for the columns.
 *
 * Re-running is safe: an employee number that already exists is updated in
 * place, keeping their attendance, leave and documents. Blank cells leave the
 * existing value alone rather than wiping it, and an existing person never has
 * their password reset by an import.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { stageCredentialExport } from "./credential-export";
import { db } from "../src/lib/db";
import { applyImport, CREDENTIAL_COLUMN_ERROR, parseCsv, previewImport } from "../src/lib/staff-import";

function readOptions() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { "dry-run": { type: "boolean" }, "credentials-out": { type: "string" } },
    });
    if (positionals.length > 1 || values["credentials-out"] === "" ||
        (values["dry-run"] && values["credentials-out"])) throw new Error();
    return { dryRun: values["dry-run"], file: path.resolve(positionals[0] ?? "data/staff-import.csv"),
      destination: values["credentials-out"] ? path.resolve(values["credentials-out"]) : undefined };
  } catch {
    console.error("Usage: staff:import [roster.csv] [--dry-run | --credentials-out private/new.json]");
    process.exit(1);
  }
}

const { dryRun, file, destination } = readOptions();

if (destination && path.extname(destination).toLowerCase() !== ".json") {
  console.error("Credential exports require a .json path.");
  process.exit(1);
}

if (!fs.existsSync(file)) {
  console.error("The roster CSV does not exist.");
  console.error("Copy data/staff-import.example.csv, fill it in, and run this again.");
  process.exit(1);
}

let csv: string;
try {
  csv = fs.readFileSync(file, "utf8");
} catch {
  console.error("Could not read the roster CSV.");
  process.exit(1);
}

let rows;
try {
  rows = parseCsv(csv, { staffOnly: true });
} catch {
  console.error(CREDENTIAL_COLUMN_ERROR);
  process.exit(1);
}
if (rows.length === 0) {
  console.error("The file has no data rows.");
  process.exit(1);
}

const preview = previewImport(rows);

if (preview.fileErrors.length > 0) {
  for (const e of preview.fileErrors) console.error(e);
  process.exit(1);
}

console.log(
  `  ${preview.creates} new, ${preview.updates} changed, ${preview.unchanged} unchanged, ${preview.skipped} skipped`,
);

if (preview.skipped > 0) {
  console.log("\nSkipped:");
  for (const r of preview.rows.filter((r) => r.action === "SKIP")) {
    console.log(`  Line ${r.line}`);
  }
}

if (dryRun) {
  const changed = preview.rows.filter((r) => r.action === "UPDATE");
  if (changed.length > 0) {
    console.log("\nWould change:");
    for (const r of changed) {
      console.log(`  Line ${r.line}: ${r.changes.map((change) => change.field).join(", ")}`);
    }
  }
  console.log("\nDry run — nothing was written.");
  process.exit(0);
}

const creationNotice = "Use --credentials-out with a new JSON path in a private directory to create accounts, or use the administrator staff import screen.";
if (preview.creates > 0 && !destination) {
  console.error(creationNotice);
  process.exit(1);
}

let result;
try {
  result = db().transaction(() => {
    const imported = applyImport(rows, null);
    if (imported.created.length === 0) return { imported };
    // Recheck against the applied rows in case the roster changed since preview.
    if (!destination) throw new Error();
    return { imported, publish: stageCredentialExport(destination, imported.created) };
  }).immediate();
} catch {
  console.error("Import did not complete. Do not use any pending file. Verify the roster before retrying with a private, unused export path.");
  if (!destination) console.error(creationNotice);
  process.exit(1);
}

if (result.publish) {
  try {
    result.publish();
  } catch {
    console.error("Roster committed, but credential publication could not be confirmed. Do not use either export path. Follow the authorised reissue procedure in DEPLOYMENT.md.");
    process.exit(1);
  }
  console.log(`\nCredentials for ${result.imported.created.length} new account(s) were published to the requested private JSON file.`);
  console.log("Use only the confirmed JSON file for in-person handoff. Remove both this run's JSON and pending file afterwards.");
}

const conn = db();
const weeks = conn
  .prepare(`SELECT work_days_per_week AS days, COUNT(*) AS n FROM users GROUP BY days`)
  .all() as { days: number; n: number }[];
console.log(`\n  working week: ${weeks.map((w) => `${w.n} on ${w.days} days`).join(", ")}`);
