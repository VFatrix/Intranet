import crypto from "node:crypto";

/**
 * Password hashing with scrypt from the Node standard library — no native
 * dependency to build. Kept apart from auth.ts so command-line scripts (the
 * seeder) can hash a password without pulling in the request-scoped session
 * machinery.
 *
 * Stored as "scrypt$<salt-hex>$<hash-hex>".
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  // Constant-time compare so a wrong password can't be found byte by byte.
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** A readable one-time password for a new joiner, e.g. "Avemel-4821". */
export function temporaryPassword(): string {
  return `Avemel-${crypto.randomInt(1000, 9999)}`;
}
