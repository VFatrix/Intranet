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

export function verifyPassword(
  password: string,
  stored: string
): boolean {
  const parts = stored.split("$");

  if (parts.length !== 3) return false;

  const [scheme, saltHex, hashHex] = parts;

  if (scheme !== "scrypt") return false;

  if (!/^[a-fA-F0-9]{32}$/.test(saltHex)) {
    return false;
  }

  if (!/^[a-fA-F0-9]{128}$/.test(hashHex)) {
    return false;
  }

  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");

  const actual = crypto.scryptSync(
    password,
    salt,
    expected.length
  );

  return crypto.timingSafeEqual(expected, actual);
}

/** A one-time password for a new joiner with 72 random bits of entropy. */
export function temporaryPassword(): string {
  return `Avemel-${crypto.randomBytes(12).toString("base64url")}`;
}
