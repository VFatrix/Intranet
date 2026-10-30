"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { audit, db } from "@/lib/db";
import { SETTING_KEYS, setFlag, setSetting } from "@/lib/settings";

type Result = { error?: string; ok?: string };

/** The first month the accrual run may credit. */
export async function setAccrualFrom(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();
  const value = String(formData.get("accrualFrom") ?? "").trim();
  if (value && !/^\d{4}-\d{2}$/.test(value)) return { error: "Choose a month." };

  setSetting(SETTING_KEYS.accrualFrom, value, admin.id);
  revalidatePath("/admin/settings");
  revalidatePath("/admin/balances");
  revalidatePath("/admin");
  return { ok: value ? `Accrual runs from ${value} onwards.` : "No floor: accrual may run for any month." };
}

/** Turns clock-in location capture on or off for the whole company. */
/**
 * Turns the Register button on the sign-in page on or off. What arrives
 * through it still creates nothing by itself — every registration waits for an
 * administrator — so this is about whether HR wants the queue at all.
 */
export async function setSelfRegistration(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();
  const on = formData.get("enabled") === "on";

  setFlag(SETTING_KEYS.selfRegistration, on, admin.id);

  revalidatePath("/admin/settings");
  revalidatePath("/admin/registrations");
  revalidatePath("/login");
  revalidatePath("/register");

  return {
    ok: on
      ? "New starters can register themselves. Their forms wait for you under New registrations."
      : "The Register button is hidden. Add new employees from the staff directory instead.",
  };
}

export async function setLocationTracking(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();
  const on = formData.get("enabled") === "on";

  if (on) {
    const sites = (db().prepare(`SELECT COUNT(*) AS n FROM office_locations WHERE active = 1`).get() as { n: number }).n;
    if (sites === 0) {
      return { error: "Add at least one clock-in site first, or every clock-in will be flagged as off site." };
    }
  }

  setFlag(SETTING_KEYS.attendanceLocation, on, admin.id);

  revalidatePath("/admin/settings");
  revalidatePath("/admin/attendance");
  revalidatePath("/staff");

  return {
    ok: on
      ? "Location capture is on. Staff will be asked for permission the next time they clock in."
      : "Location capture is off. Staff clock in without being asked for their position.",
  };
}

/** Accrual rate, ceiling and rules for one leave type. */
export async function saveLeaveType(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();

  const id = Number(formData.get("id"));
  const entitlement5 = Number(formData.get("entitlement5"));
  const entitlement6 = Number(formData.get("entitlement6"));
  const maxBalance5 = Number(formData.get("maxBalance5"));
  const maxBalance6 = Number(formData.get("maxBalance6"));
  const cycleMonths = [0, 12, 36].includes(Number(formData.get("cycleMonths")))
    ? Number(formData.get("cycleMonths"))
    : 0;
  const carryOverMonths = [0, 12, 24, 36].includes(Number(formData.get("carryOverMonths")))
    ? Number(formData.get("carryOverMonths"))
    : 0;

  for (const [label, value] of [
    ["five-day entitlement", entitlement5],
    ["six-day entitlement", entitlement6],
  ] as const) {
    if (!Number.isFinite(value) || value < 0 || value > 120) {
      return { error: `The ${label} must be between 0 and 120 days a year.` };
    }
  }
  if (!Number.isFinite(maxBalance5) || maxBalance5 < 0 || !Number.isFinite(maxBalance6) || maxBalance6 < 0) {
    return { error: "A ceiling cannot be negative." };
  }
  // A ceiling below the annual entitlement would stop accrual part-way
  // through every year, which is almost never what is meant.
  if (maxBalance5 > 0 && maxBalance5 < entitlement5) {
    return { error: "The five-day ceiling is below its own annual entitlement, so accrual would stall mid-year." };
  }
  if (maxBalance6 > 0 && maxBalance6 < entitlement6) {
    return { error: "The six-day ceiling is below its own annual entitlement, so accrual would stall mid-year." };
  }

  db()
    .prepare(
      `UPDATE leave_types SET
         name = ?, description = ?, entitlement_days_5day = ?, entitlement_days_6day = ?,
         max_balance_5day = ?, max_balance_6day = ?, cycle_months = ?, carry_over_months = ?,
         requires_document = ?, allow_negative = ?, active = ?
       WHERE id = ?`,
    )
    .run(
      String(formData.get("name") ?? ""),
      String(formData.get("description") ?? ""),
      entitlement5,
      entitlement6,
      maxBalance5,
      maxBalance6,
      cycleMonths,
      carryOverMonths,
      formData.get("requiresDocument") === "on" ? 1 : 0,
      formData.get("allowNegative") === "on" ? 1 : 0,
      formData.get("active") === "on" ? 1 : 0,
      id,
    );

  audit(
    admin.id, "LEAVE_TYPE_UPDATED", "leave_types", id,
    `${entitlement5}d/yr five-day, ${entitlement6}d/yr six-day` +
      (carryOverMonths > 0 ? `, carried ${carryOverMonths} months` : ""),
  );
  revalidatePath("/admin/settings");
  return { ok: "Saved. It applies from the next accrual run onwards." };
}

/** Add or update a site staff may clock in from. */
export async function saveLocation(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();

  const id = Number(formData.get("id")) || null;
  const name = String(formData.get("name") ?? "").trim();
  const latitude = Number(formData.get("latitude"));
  const longitude = Number(formData.get("longitude"));
  const radius = Number(formData.get("radius"));

  if (!name) return { error: "Give the site a name." };
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { error: "Latitude must be between -90 and 90." };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { error: "Longitude must be between -180 and 180." };
  }
  if (!Number.isFinite(radius) || radius < 20 || radius > 20000) {
    return { error: "The radius must be between 20 m and 20 km." };
  }

  if (id) {
    db()
      .prepare(
        `UPDATE office_locations SET name = ?, address = ?, latitude = ?, longitude = ?, radius_metres = ?, active = ?
         WHERE id = ?`,
      )
      .run(name, String(formData.get("address") ?? ""), latitude, longitude, radius,
           formData.get("active") === "on" ? 1 : 0, id);
    audit(admin.id, "LOCATION_UPDATED", "office_locations", id, name);
  } else {
    db()
      .prepare(
        `INSERT INTO office_locations (name, address, latitude, longitude, radius_metres) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(name, String(formData.get("address") ?? ""), latitude, longitude, radius);
    audit(admin.id, "LOCATION_CREATED", "office_locations", "", name);
  }

  revalidatePath("/admin/settings");
  revalidatePath("/admin/attendance");
  return { ok: `Saved. Clock-ins within ${radius} m of ${name} now count as on site.` };
}

export async function deleteLocation(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  db().prepare(`DELETE FROM office_locations WHERE id = ?`).run(id);
  audit(admin.id, "LOCATION_DELETED", "office_locations", id);
  revalidatePath("/admin/settings");
}

export async function addHoliday(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();

  const date = String(formData.get("date") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!date || !name) return { error: "Both a date and a name are required." };

  const info = db().prepare(`INSERT OR IGNORE INTO public_holidays (date, name) VALUES (?, ?)`).run(date, name);
  if (info.changes === 0) return { error: "That date is already a public holiday." };

  audit(admin.id, "HOLIDAY_ADDED", "public_holidays", date, name);
  revalidatePath("/admin/settings");
  revalidatePath("/admin/calendar");
  revalidatePath("/staff/calendar");
  return { ok: `${name} added. It is now excluded from leave and the attendance register.` };
}

export async function deleteHoliday(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  db().prepare(`DELETE FROM public_holidays WHERE id = ?`).run(id);
  audit(admin.id, "HOLIDAY_DELETED", "public_holidays", id);
  revalidatePath("/admin/settings");
  revalidatePath("/admin/calendar");
}

export async function saveDivision(_prev: Result, formData: FormData): Promise<Result> {
  const admin = await requireAdmin();

  const id = Number(formData.get("id")) || null;
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  const name = String(formData.get("name") ?? "").trim();

  if (!code || !name) return { error: "A code and a name are both required." };
  if (!/^[A-Z0-9]{2,6}$/.test(code)) return { error: "The code should be 2 to 6 letters or digits, e.g. AVE." };

  if (id) {
    db()
      .prepare(`UPDATE divisions SET code = ?, name = ?, legal_name = ?, colour = ?, active = ? WHERE id = ?`)
      .run(code, name, String(formData.get("legalName") ?? ""), String(formData.get("colour") ?? "#0f766e"),
           formData.get("active") === "on" ? 1 : 0, id);
    audit(admin.id, "DIVISION_UPDATED", "divisions", id, name);
  } else {
    try {
      db()
        .prepare(`INSERT INTO divisions (code, name, legal_name, colour) VALUES (?, ?, ?, ?)`)
        .run(code, name, String(formData.get("legalName") ?? ""), String(formData.get("colour") ?? "#0f766e"));
    } catch {
      return { error: `A division with the code ${code} already exists.` };
    }
    audit(admin.id, "DIVISION_CREATED", "divisions", "", name);
  }

  revalidatePath("/admin/settings");
  revalidatePath("/admin/staff");
  return { ok: "Saved." };
}
