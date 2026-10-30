/**
 * Runs the monthly leave accrual from the command line, so it can be put on a
 * schedule (cron, Task Scheduler) rather than remembered by hand.
 *
 *   npm run leave:accrue              # every month still outstanding
 *   npm run leave:accrue -- 2026 8    # one specific month
 *
 * Safe to run repeatedly: a month already accrued is skipped.
 */
import { outstandingAccrualPeriods, runMonthlyAccrual } from "../src/lib/leave";

const [yearArg, monthArg] = process.argv.slice(2);

if (yearArg && monthArg) {
  const result = runMonthlyAccrual(Number(yearArg), Number(monthArg), null);
  console.log(`${result.period}: ${result.created} credited, ${result.skipped} skipped`);
  for (const line of result.lines) console.log(`  ${line}`);
  process.exit(0);
}

const outstanding = outstandingAccrualPeriods();

if (outstanding.length === 0) {
  console.log("Every month up to now has been accrued. Nothing to do.");
  process.exit(0);
}

console.log(`Accruing ${outstanding.length} outstanding month(s): ${outstanding.join(", ")}`);

for (const period of outstanding) {
  const [year, month] = period.split("-").map(Number);
  const result = runMonthlyAccrual(year, month, null);
  console.log(`  ${result.period}: ${result.created} credited, ${result.skipped} skipped`);
}
