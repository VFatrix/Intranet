/**
 * Seeds the demonstration company into the local database.
 *
 *   npm run db:seed        (or npm run db:reset to start clean)
 */
import { DEMO_PASSWORD, demoAccounts, seedDemoCompany } from "../src/lib/demo-seed";

if (!seedDemoCompany()) {
  console.log("Database already contains staff — nothing seeded.");
  console.log("Run `npm run db:reset` to wipe it and start again.");
  process.exit(0);
}

console.log("Seeded the demonstration company.");
console.log("");
console.log("  Sign in with any of these — the password is the same for all:");
for (const account of demoAccounts()) {
  console.log(`    ${account.email.padEnd(30)} ${account.role.padEnd(45)} ${DEMO_PASSWORD}`);
}
console.log("");
