/**
 * Where somebody was headed before they were asked to sign in.
 *
 * A link into the app is often the first thing a person clicks — the take-on
 * form from the dashboard, a leave request from a message. If their session
 * has lapsed by then, sending them to the sign-in page and afterwards to the
 * dashboard makes the link look broken: they clicked it, they ended up
 * somewhere else, and nothing said why. Carrying the path through the sign-in
 * and back is what makes the link do what it said it would.
 *
 * Pure and dependency-free, so the middleware and the server can share it.
 */

/** Header the middleware sets, so a server component can tell where it is. */
export const PATH_HEADER = "x-avemel-path";

/** Query parameter carrying the destination through the sign-in page. */
export const NEXT_PARAM = "next";

/** Pages that would only loop if somebody were sent back to them. */
const NEVER_RETURN_TO = ["/login", "/register", "/demo-gate", "/api/"];

/**
 * A destination is only ever a path inside this app.
 *
 * The value arrives in a URL that anybody can write, so it is checked rather
 * than trusted. Without this, `?next=https://elsewhere.example` would turn our
 * own sign-in page into a way of sending an Avemel employee somewhere else
 * that still looks like it came from us — the open redirect that phishing
 * somebody's password starts with.
 *
 * Allowed: one leading slash, then a path. Refused: another host — a browser
 * reads both `//elsewhere` and `/\elsewhere` as one — a scheme of any kind,
 * control characters, and the sign-in pages themselves.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length > 512) return null;
  if (!value.startsWith("/")) return null;
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  if (NEVER_RETURN_TO.some((prefix) => value.startsWith(prefix))) return null;
  return value;
}

/** The sign-in URL, remembering where the person was trying to get to. */
export function signInPath(from: string | null | undefined): string {
  const next = safeNext(from);
  return next ? `/login?${NEXT_PARAM}=${encodeURIComponent(next)}` : "/login";
}

/** Where to land after signing in: where they were headed, or their own home. */
export function landingPath(from: string | null | undefined, role: string): string {
  return safeNext(from) ?? (role === "STAFF" ? "/staff" : "/admin");
}
