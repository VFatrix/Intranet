import crypto from "node:crypto";
import { db } from "./db";

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const FAILURE_LIMIT = 5;
const MAX_TRACKED_IDENTIFIERS = 5000;

type ThrottleRow = {
  failures: number;
  window_started: number;
  locked_until: number | null;
};

function identifierKey(identifier: string): string {
  const normalized = identifier.trim().toLowerCase().slice(0, 320);

  const matches = db()
    .prepare(
      `SELECT id FROM users
       WHERE lower(email) = ?
          OR upper(employee_number) = upper(?)
          OR (
            length(?) = 13
            AND ? NOT GLOB '*[^0-9]*'
            AND REPLACE(id_number, ' ', '') = ?
          )
       LIMIT 2`,
    )
    .all(
      normalized,
      normalized,
      normalized,
      normalized,
      normalized,
    ) as { id: number }[];

  // Only uniquely resolved accounts share an account-level throttle.
  if (matches.length === 1) {
    return `user:${matches[0].id}`;
  }

  // Unknown or ambiguous identifiers receive their own hashed key.
  return `unknown:${crypto
    .createHash("sha256")
    .update(normalized)
    .digest("hex")}`;
}

function removeExpiredEntries(now: number): void {
  db()
    .prepare(`DELETE FROM login_throttle WHERE window_started <= ? AND (locked_until IS NULL OR locked_until <= ?)`)
    .run(now - WINDOW_MS, now);
}

export function loginAllowed(identifier: string, now = Date.now()): boolean {
  const key = identifierKey(identifier);
  removeExpiredEntries(now);

  const row = db().prepare(`SELECT locked_until FROM login_throttle WHERE identifier_key = ?`).get(key) as
    | Pick<ThrottleRow, "locked_until">
    | undefined;
  if (row?.locked_until !== null && row?.locked_until !== undefined && row.locked_until > now) return false;

  if (!row) {
    const count = db().prepare(`SELECT COUNT(*) AS count FROM login_throttle`).get() as { count: number };
    if (count.count >= MAX_TRACKED_IDENTIFIERS) return false;
  }
  return true;
}

/** Returns true only for the failure that first reaches the lock threshold. */
export function recordLoginFailure(identifier: string, now = Date.now()): boolean {
  const key = identifierKey(identifier);
  return db().transaction(() => {
    removeExpiredEntries(now);
    const row = db().prepare(`SELECT * FROM login_throttle WHERE identifier_key = ?`).get(key) as
      | ThrottleRow
      | undefined;

    if (row?.locked_until && row.locked_until > now) return false;
    if (!row) {
      const count = db().prepare(`SELECT COUNT(*) AS count FROM login_throttle`).get() as { count: number };
      if (count.count >= MAX_TRACKED_IDENTIFIERS) return false;
    }

    const failures = row && now - row.window_started < WINDOW_MS ? row.failures + 1 : 1;
    const lockedUntil = failures >= FAILURE_LIMIT ? now + LOCK_MS : null;
    db()
      .prepare(
        `INSERT INTO login_throttle (identifier_key, failures, window_started, locked_until, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(identifier_key) DO UPDATE SET
           failures = excluded.failures,
           window_started = excluded.window_started,
           locked_until = excluded.locked_until,
           updated_at = excluded.updated_at`,
      )
      .run(key, failures, failures === 1 ? now : row!.window_started, lockedUntil, now);
    return lockedUntil !== null;
  })();
}

export function clearLoginFailures(identifier: string): void {
  db().prepare(`DELETE FROM login_throttle WHERE identifier_key = ?`).run(identifierKey(identifier));
}
