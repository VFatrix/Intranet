/**
 * Imports the staff roster from a CSV file.
 *
 *   npm run staff:import                     # reads data/staff-import.csv
 *   npm run staff:import -- path/to/file.csv
 *   npm run staff:import -- --dry-run        # show what would change, write nothing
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
import { db } from "../src/lib/db";
import { applyImport, parseCsv, previewImport } from "../src/lib/staff-import";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const file = path.resolve(args.find((a) => !a.startsWith("--")) ?? "data/staff-import.csv");

if (!fs.existsSync(file)) {
  console.error(`No such file: ${file}`);
  console.error("Copy data/staff-import.example.csv, fill it in, and run this again.");
  process.exit(1);
}

const rows = parseCsv(fs.readFileSync(file, "utf8"));
if (rows.length === 0) {
  console.error("The file has no data rows.");
  process.exit(1);
}

const preview = previewImport(rows);

if (preview.fileErrors.length > 0) {
  for (const e of preview.fileErrors) console.error(e);
  process.exit(1);
}

console.log(`${file}`);
console.log(
  `  ${preview.creates} new, ${preview.updates} changed, ${preview.unchanged} unchanged, ${preview.skipped} skipped`,
);

if (preview.skipped > 0) {
  console.log("\nSkipped:");
  for (const r of preview.rows.filter((r) => r.action === "SKIP")) {
    console.log(`  line ${r.line}: ${r.employeeNumber} — ${r.reason}`);
  }
}

if (dryRun) {
  const changed = preview.rows.filter((r) => r.action === "UPDATE");
  if (changed.length > 0) {
    console.log("\nWould change:");
    for (const r of changed) {
      console.log(`  ${r.employeeNumber} ${r.name}`);
      for (const c of r.changes) console.log(`      ${c.field}: ${c.from} → ${c.to}`);
    }
  }
  console.log("\nDry run — nothing was written.");
  process.exit(0);
}

const result = applyImport(rows, null);

const conn = db();
const weeks = conn
  .prepare(`SELECT work_days_per_week AS days, COUNT(*) AS n FROM users GROUP BY days`)
  .all() as { days: number; n: number }[];
console.log(`\n  working week: ${weeks.map((w) => `${w.n} on ${w.days} days`).join(", ")}`);

const byId = result.created.filter((c) => c.passwordIsIdNumber);
const temporary = result.created.filter((c) => !c.passwordIsIdNumber);

if (byId.length > 0) {
  console.log(`\n${byId.length} new account(s) sign in with their identity number, per company policy.`);
}

if (temporary.length > 0) {
  const out = path.join(path.dirname(file), "temporary-passwords.csv");
  fs.writeFileSync(
    out,
    "employee_number,name,sign_in_with,temporary_password\n" +
      temporary
        .map((c) => `${c.employeeNumber},"${c.name}",${c.signInWith},${c.password}`)
        .join("\n") + "\n",
  );
  console.log(`\n${temporary.length} new account(s) had no identity number in the file, so a temporary password stands in.`);
  console.log(`Written to: ${out}`);
  console.log("Hand these out, then delete the file. Set their password to their ID once it is on record.");
}
