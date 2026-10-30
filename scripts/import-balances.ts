/**
 * Loads the leave balances employees already hold, on the day the system goes
 * live.
 *
 *   npm run balances:import -- path/to/balances.csv --dry-run
 *   npm run balances:import -- path/to/balances.csv
 *   npm run balances:import -- path/to/balances.csv --as-at=2026-08-31
 *   npm run balances:import -- path/to/balances.csv --replace
 *
 * Columns: employee_number, then one per leave type — annual_days, sick_days,
 * family_days. A blank cell writes nothing; an explicit 0 records a confirmed
 * nil. Anything else in the file (names, divisions) is ignored, so a report
 * exported from payroll can be fed in with its extra columns left alone.
 *
 * The as-at date defaults to the last day before accrual starts, so the
 * balance brought forward and the first accrued month cannot overlap.
 *
 * Run it with --dry-run first and check the totals against the payroll report
 * they came from. Everybody knows their own leave balance; being told the
 * wrong one on the first morning is how a new system loses the staff's trust.
 */
import fs from "node:fs";
import path from "node:path";
import { applyBalances, defaultAsAt, previewBalances } from "../src/lib/balance-import";
import { parseCsv } from "../src/lib/staff-import";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const replace = args.includes("--replace");
const allowOverCap = args.includes("--allow-over-cap");
const asAtArg = args.find((a) => a.startsWith("--as-at="))?.slice("--as-at=".length);
const file = path.resolve(args.find((a) => !a.startsWith("--")) ?? "data/opening-balances.csv");

if (!fs.existsSync(file)) {
  console.error(`No such file: ${file}`);
  console.error("Expected columns: employee_number, annual_days, sick_days, family_days");
  process.exit(1);
}

const rows = parseCsv(fs.readFileSync(file, "utf8"));
const options = { asAt: asAtArg, replace };
const preview = previewBalances(rows, options);

if (preview.fileErrors.length > 0) {
  for (const e of preview.fileErrors) console.error(e);
  process.exit(1);
}

console.log(file);
console.log(`  as at ${preview.asAt}${asAtArg ? "" : `  (derived from the accrual start)`}`);
console.log(`  ${preview.loads} to load, ${preview.skipped} skipped`);

if (preview.totals.length > 0) {
  console.log("\n  Totals — check these against the report they came from:");
  for (const t of preview.totals) {
    console.log(`    ${t.type.padEnd(24)} ${String(t.days).padStart(8)} days across ${t.people} people`);
  }
}

const skipped = preview.rows.filter((r) => r.action === "SKIP");
if (skipped.length > 0) {
  console.log("\nSkipped:");
  for (const r of skipped) {
    console.log(`  line ${r.line}: ${r.employeeNumber || "(blank)"} — ${r.reason}`);
  }
}

// A figure above the ceiling is a policy question, not a typing mistake, so it
// stops the import rather than being quietly truncated. Somebody has to decide
// whether the cap or the payroll figure wins, and it is not this script.
if (preview.overCap.length > 0) {
  console.log(`\n${preview.overCap.length} figure(s) above the policy ceiling:`);
  for (const o of preview.overCap) {
    console.log(`  ${o.employeeNumber} ${o.name}: ${o.days} days of ${o.type}, ceiling is ${o.cap}`);
  }
  if (!allowOverCap) {
    console.error(
      "\nRefusing to load. Either correct the figures, raise the ceiling on the leave type,\n" +
        "or re-run with --allow-over-cap to load them as they stand — a deliberate decision,\n" +
        "because the balance will then sit above what policy allows until it is taken.",
    );
    process.exit(1);
  }
  console.log("\n  --allow-over-cap given; loading them as they stand.");
}

if (dryRun) {
  console.log("\nDry run — nothing was written.");
  process.exit(0);
}

const result = applyBalances(rows, null, options);
console.log(
  `\nLoaded ${result.entries} opening balance(s) for ${result.loaded} employee(s)` +
    (result.replaced > 0 ? `, replacing ${result.replaced} previous entry(ies)` : "") +
    ".",
);
console.log(`Accrual will continue from the month after ${preview.asAt}; history is never re-credited.`);
if (!asAtArg && !defaultAsAt()) console.log("Note: no accrual start is set, so check Settings.");
