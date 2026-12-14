import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { verifyPassword } from "./passwords";
import { PATH_HEADER, signInPath } from "./next-path";
import { passwordChangeRedirect } from "./password-policy";
import type { Role, User } from "./types";

export { hashPassword, temporaryPassword, verifyPassword } from "./passwords";

const COOKIE = "avemel_session";
const SESSION_DAYS = 7;

function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * A `secure` cookie is only ever sent back over HTTPS, so serving the app on a
 * plain HTTP address in production would leave nobody able to sign in — with
 * no error to explain why, just a login page that forgets you every time.
 *
 * The default stays secure. ALLOW_INSECURE_COOKIES exists for an internal
 * HTTP-only address on a trusted network, and is deliberately awkward to set
 * by accident: this app carries identity numbers, salaries and bank details,
 * and over plain HTTP every one of them crosses the network in the clear.
 */
function useSecureCookie(): boolean {
  if (process.env.ALLOW_INSECURE_COOKIES === "true") return false;
  return process.env.NODE_ENV === "production";
}

// --------------------------------------------------------------------------
// Sessions
// --------------------------------------------------------------------------

export async function createSession(userId: number): Promise<void> {
  const id = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const now = new Date().toISOString();

  const jar = await cookies();
  const previousToken = jar.get(COOKIE)?.value;
  const conn = db();

  conn.transaction(() => {
    // Remove expired sessions.
    conn.prepare(
      `DELETE FROM sessions WHERE expires_at <= ?`
    ).run(now);

    // Invalidate the previous session in this browser.
    if (previousToken) {
      conn.prepare(
        `DELETE FROM sessions WHERE id = ?`
      ).run(hashSessionToken(previousToken));
    }

    // Store the new hashed session token.
    conn.prepare(
      `INSERT INTO sessions (id, user_id, expires_at)
       VALUES (?, ?, ?)`
    ).run(hashSessionToken(id), userId, expires.toISOString());
  })();

  jar.set(COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: useSecureCookie(),
    path: "/",
    expires,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;

  if (id) {
    db()
      .prepare(`DELETE FROM sessions WHERE id = ?`)
      .run(hashSessionToken(id));
  }

  jar.delete(COOKIE);
}

/** The signed-in user, or null. Also clears sessions that have lapsed. */
async function sessionUser(): Promise<User | null> {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;

  if (!id) return null;

  const tokenHash = hashSessionToken(id);

  const row = db()
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ? 
       AND s.expires_at > ? 
       AND u.status != 'TERMINATED'`,
    )
    .get(tokenHash, new Date().toISOString()) as
    | (User & { password_hash: string })
    | undefined;

  if (!row) {
    db()
      .prepare(`DELETE FROM sessions WHERE id = ?`)
      .run(tokenHash);

    return null;
  }

  const { password_hash: _ignored, ...user } = row;
  void _ignored;

  return user as User;
}

/** A forced password change keeps protected APIs signed out until completion. */
export async function currentUser(): Promise<User | null> {
  const user = await sessionUser();
  return user?.must_change_password ? null : user;
}

/** The path being served, as the middleware saw it. */
export async function requestedPath(): Promise<string | null> {
  return (await headers()).get(PATH_HEADER);
}

export async function requireUser(): Promise<User> {
  const user = await sessionUser();
  // Send them to sign in, but remember what they clicked: landing on the
  // dashboard instead of the page they asked for reads as a broken link.
  if (!user) redirect(signInPath(await requestedPath()));
  const passwordRedirect = passwordChangeRedirect(user, await requestedPath());
  if (passwordRedirect) redirect(passwordRedirect);
  return user;
}

/** Admin and Manager both reach the back office; only Admin gets HR settings. */
export async function requireManager(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "ADMIN" && user.role !== "MANAGER") redirect("/staff");
  return user;
}

export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "ADMIN") redirect("/staff");
  return user;
}

export function isBackOffice(role: Role): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function fullName(u: { first_name: string; last_name: string }): string {
  return `${u.first_name} ${u.last_name}`;
}

/**
 * Sign in with either a work email address or an employee number. Wage staff
 * often have no company mailbox, so the employee number on their payslip is
 * the identifier they actually know.
 */

export function authenticate(identifier: string, password: string): User | null {
  const normalized = identifier.trim();

  if (!normalized || !password) return null;

  const matches = db()
    .prepare(
      `SELECT * FROM users
       WHERE (
         lower(email) = lower(?)
         OR upper(employee_number) = upper(?)
         OR (
           length(?) = 13
           AND ? NOT GLOB '*[^0-9]*'
           AND REPLACE(id_number, ' ', '') = ?
         )
       )
       AND status != 'TERMINATED'
       LIMIT 2`,
    )
    .all(
      normalized,
      normalized,
      normalized,
      normalized,
      normalized,
    ) as (User & { password_hash: string })[];

  // Reject missing or ambiguous identities.
  if (matches.length !== 1) return null;

  const row = matches[0];

  if (!verifyPassword(password, row.password_hash)) return null;

  const { password_hash: _ignored, ...user } = row;
  void _ignored;

  return user as User;
}
