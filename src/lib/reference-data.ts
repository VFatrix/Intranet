/**
 * Reference data every Avemel install needs: the group's divisions, the leave
 * types and their accrual rates, public holidays and the office sites staff
 * clock in against. Kept apart from the demo seed so a real install can be
 * bootstrapped without any invented people.
 *
 * Every insert is idempotent, so this is safe to re-run.
 */
import { db } from "./db";

export function installReferenceData(year = new Date().getFullYear()): void {
  const conn = db();

  // --- Divisions ----------------------------------------------------------
  // Avemel Group trades through more than one entity; staff belong to one.
  const divisions = [
    // Colours taken from the logos: the Avemel diamond's red, the EAN
    // swoosh's gold. These are what tell staff which company they are looking
    // at, throughout the app.
    { code: "AVE", name: "Avemel Logistics", legal: "Deep Blue Ocean Trading 787 CC", colour: "#ea2127", order: 1 },
    { code: "EAN", name: "EAN Group", legal: "EAN Group", colour: "#d59d29", order: 2 },
  ];

  const insertDivision = conn.prepare(
    `INSERT INTO divisions (code, name, legal_name, colour, sort_order)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (code) DO UPDATE SET
       name = excluded.name, legal_name = excluded.legal_name, colour = excluded.colour`,
  );
  for (const d of divisions) insertDivision.run(d.code, d.name, d.legal, d.colour, d.order);

  // --- Leave types --------------------------------------------------------
  // Entitlement is stated per working week, taken straight from the BCEA
  // rather than reasoned as a ratio. Section 20(2)(a) gives 21 *consecutive*
  // days' annual leave a cycle — three calendar weeks — which is 15 working
  // days on a five-day week and 18 on a six-day week. (The alternative in
  // s20(2)(b), one day per 17 worked, lands in the same place: 15.3 and 18.4.)
  //
  // The ceiling is two years' worth, per company policy: 30 days and 36. Days
  // accrued beyond that are paid out rather than carried.
  //
  // Sick leave runs on a rolling 36-month cycle: 36 days for a six-day week,
  // 30 for a five-day. It accrues across the cycle at the same rate as one day
  // per 26 days worked, and whatever is unused at the end of a cycle is
  // forfeited when the next one begins.
  //
  // Annual leave forfeits nothing at a cycle end — it carries over — but it is
  // not carried indefinitely: `carry` is the number of months a day may go
  // unused before it falls away. Two years for annual leave, company policy.
  const leaveTypes = [
    { code: "ANNUAL", name: "Annual leave", desc: "Paid annual leave, accrued monthly.", days5: 15, days6: 18, cap5: 30, cap6: 36, cycle: 0, carry: 24, neg: 0, doc: 0, paid: 1, colour: "#0d9488", order: 1 },
    { code: "SICK", name: "Sick leave", desc: "Paid sick leave on a rolling three-year cycle. A medical certificate is required for absences of more than two consecutive days.", days5: 10, days6: 12, cap5: 30, cap6: 36, cycle: 36, carry: 0, neg: 0, doc: 1, paid: 1, colour: "#dc2626", order: 2 },
    { code: "FAMILY", name: "Family responsibility", desc: "For the birth or illness of a child, or a death in the immediate family.", days5: 5, days6: 5, cap5: 5, cap6: 5, cycle: 12, carry: 0, neg: 0, doc: 1, paid: 1, colour: "#7c3aed", order: 3 },
    { code: "MATERNITY", name: "Maternity leave", desc: "Four consecutive months. Granted as an entitlement rather than accrued.", days5: 0, days6: 0, cap5: 0, cap6: 0, cycle: 0, carry: 0, neg: 1, doc: 1, paid: 0, colour: "#db2777", order: 4 },
    { code: "PATERNITY", name: "Parental leave", desc: "Ten consecutive days for the non-birthing parent.", days5: 0, days6: 0, cap5: 0, cap6: 0, cycle: 0, carry: 0, neg: 1, doc: 1, paid: 1, colour: "#2563eb", order: 5 },
    { code: "UNPAID", name: "Unpaid leave", desc: "Approved time off without pay.", days5: 0, days6: 0, cap5: 0, cap6: 0, cycle: 0, carry: 0, neg: 1, doc: 0, paid: 0, colour: "#64748b", order: 6 },
    { code: "STUDY", name: "Study leave", desc: "For examinations and approved study commitments.", days5: 0, days6: 0, cap5: 5, cap6: 5, cycle: 0, carry: 0, neg: 1, doc: 1, paid: 1, colour: "#ca8a04", order: 7 },
  ];

  const insertType = conn.prepare(
    `INSERT INTO leave_types (code, name, description, entitlement_days_5day, entitlement_days_6day,
                              max_balance_5day, max_balance_6day, cycle_months, carry_over_months,
                              allow_negative, requires_document, is_paid, colour, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (code) DO NOTHING`,
  );
  for (const t of leaveTypes) {
    insertType.run(
      t.code, t.name, t.desc, t.days5, t.days6, t.cap5, t.cap6, t.cycle, t.carry,
      t.neg, t.doc, t.paid, t.colour, t.order,
    );
  }

  // --- Public holidays ----------------------------------------------------
  // South African calendar. Easter-linked days move each year and are added
  // under Settings; the fixed dates are listed here.
  const holidays: [string, string][] = [
    [`${year}-01-01`, "New Year's Day"],
    [`${year}-03-21`, "Human Rights Day"],
    [`${year}-04-27`, "Freedom Day"],
    [`${year}-05-01`, "Workers' Day"],
    [`${year}-06-16`, "Youth Day"],
    [`${year}-08-09`, "National Women's Day"],
    [`${year}-09-24`, "Heritage Day"],
    [`${year}-12-16`, "Day of Reconciliation"],
    [`${year}-12-25`, "Christmas Day"],
    [`${year}-12-26`, "Day of Goodwill"],
  ];

  const insertHoliday = conn.prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`);
  for (const [date, name] of holidays) insertHoliday.run(date, name);

  // --- Office sites -------------------------------------------------------
  // Placeholder coordinates. Replace them with your real premises under
  // Back office → Settings before staff start clocking in, or every clock-in
  // will be flagged as off site.
  if ((conn.prepare(`SELECT COUNT(*) AS n FROM office_locations`).get() as { n: number }).n === 0) {
    conn
      .prepare(
        `INSERT INTO office_locations (name, address, latitude, longitude, radius_metres)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run("Avemel Head Office", "Replace with your street address", -29.8587, 31.0218, 250);
  }
}
