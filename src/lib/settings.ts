import { audit, db } from "./db";

/**
 * Company-wide switches. Kept as key/value pairs so turning something on or
 * off never needs a schema change or a deployment.
 */

export const SETTING_KEYS = {
  /**
   * Whether clocking in captures the employee's position and compares it
   * against the company's sites.
   *
   * Off by default. Browsers only hand out a location over HTTPS, so on a
   * plain HTTP address every clock-in would silently record no position and
   * staff would be asked for a permission that could never be honoured.
   */
  attendanceLocation: "attendance.location_enabled",
  /**
   * The first month ('yyyy-mm') the accrual run is allowed to credit.
   *
   * Real start dates go back years. Without a floor, "catch up everything
   * outstanding" would accrue every month since 2008 for the longest-serving
   * staff and hand them balances no payroll has ever agreed. Instead, each
   * person is loaded with an opening balance as at go-live, and accrual runs
   * from that month on. Empty means no floor — the demonstration data and
   * the tests rely on that.
   */
  accrualFrom: "leave.accrual_from",
  /**
   * Whether the sign-in page offers a Register button, so a new starter can
   * fill in their own take-on form before they have an account.
   *
   * On by default. What they send is only ever a claim: it sits in the
   * registrations queue and creates nothing until an administrator approves
   * it and sets the terms of employment themselves. Switch it off if HR would
   * rather add everybody by hand.
   */
  selfRegistration: "registration.self_service_enabled",
} as const;

const DEFAULTS: Record<string, string> = {
  [SETTING_KEYS.attendanceLocation]: "0",
  [SETTING_KEYS.selfRegistration]: "1",
};

export function getSetting(key: string): string {
  const row = db().prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? DEFAULTS[key] ?? "";
}

export function getFlag(key: string): boolean {
  return getSetting(key) === "1";
}

export function setSetting(key: string, value: string, actorId: number | null): void {
  db()
    .prepare(
      `INSERT INTO app_settings (key, value, updated_by) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value,
         updated_at = datetime('now'), updated_by = excluded.updated_by`,
    )
    .run(key, value, actorId);
  audit(actorId, "SETTING_CHANGED", "app_settings", key, value);
}

export function setFlag(key: string, on: boolean, actorId: number | null): void {
  setSetting(key, on ? "1" : "0", actorId);
}

/** The 'yyyy-mm' accrual floor, or null when there is none. */
export function accrualFrom(): string | null {
  const value = getSetting(SETTING_KEYS.accrualFrom).trim();
  return /^\d{4}-\d{2}$/.test(value) ? value : null;
}

/** True when clock-ins should capture and check the employee's position. */
export function locationTrackingEnabled(): boolean {
  return getFlag(SETTING_KEYS.attendanceLocation);
}

/** True when new starters may register themselves for HR to approve. */
export function selfRegistrationEnabled(): boolean {
  return getFlag(SETTING_KEYS.selfRegistration);
}
