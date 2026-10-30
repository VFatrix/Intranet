/**
 * Prepares an empty database for a real Avemel install: divisions, leave
 * types, public holidays and a placeholder office site — and nothing else.
 *
 *   npm run db:bootstrap
 *
 * Follow it with `npm run staff:import` to load the roster from CSV.
 */
import { db } from "../src/lib/db";
import { SETTING_KEYS, getSetting, setSetting } from "../src/lib/settings";
import { installReferenceData } from "../src/lib/reference-data";

installReferenceData();

// Accrual starts from the month of go-live. Balances before that are loaded
// as opening figures per person, so years of history are never re-credited.
if (!getSetting(SETTING_KEYS.accrualFrom)) {
  const now = new Date();
  setSetting(SETTING_KEYS.accrualFrom, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, null);
}

const conn = db();
const staff = (conn.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;

console.log("Reference data installed:");
console.log(`  ${(conn.prepare(`SELECT COUNT(*) AS n FROM divisions`).get() as { n: number }).n} divisions`);
console.log(`  ${(conn.prepare(`SELECT COUNT(*) AS n FROM leave_types`).get() as { n: number }).n} leave types`);
console.log(`  ${(conn.prepare(`SELECT COUNT(*) AS n FROM public_holidays`).get() as { n: number }).n} public holidays`);
console.log(`  ${(conn.prepare(`SELECT COUNT(*) AS n FROM office_locations`).get() as { n: number }).n} office site(s)`);
console.log(`  leave accrual starts from ${getSetting(SETTING_KEYS.accrualFrom)} — load opening balances for earlier service`);
console.log("");

if (staff === 0) {
  console.log("Next: put your roster in data/staff-import.csv and run");
  console.log("  npm run staff:import");
} else {
  console.log(`${staff} employees already on file.`);
}
