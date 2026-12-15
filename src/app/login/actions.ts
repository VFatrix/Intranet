"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authenticate, createSession, destroySession } from "@/lib/auth";
import { COMPANY_COOKIE, brandFor } from "@/lib/brand";
import { secureCookies } from "@/lib/cookie-security";
import { audit } from "@/lib/db";
import { DEMO_MODE } from "@/lib/demo";
import { DEMO_PASSWORD } from "@/lib/demo-seed";
import { clearLoginFailures, loginAllowed, recordLoginFailure } from "@/lib/login-throttle";
import { landingPath, NEXT_PARAM } from "@/lib/next-path";

export async function signIn(_prev: { error?: string }, formData: FormData) {
  const identifier = String(formData.get("email") ?? "").trim();
const password = String(formData.get("password") ?? "");

const failure = { error: "Those details and password do not match." };

if (
  !identifier ||
  !password ||
  identifier.length > 254 ||
  password.length > 1024
) {
  return failure;
}

  if (!loginAllowed(identifier)) return failure;

  const user = authenticate(identifier, password);
  if (!user) {
    if (recordLoginFailure(identifier)) {
      audit(null, "LOGIN_THROTTLED", "authentication", "", "Repeated failed sign-in attempts temporarily throttled");
    }
    return failure;
  }

  clearLoginFailures(identifier);
  await createSession(user.id);
  audit(user.id, "SIGN_IN", "users", user.id);

  if (user.must_change_password) redirect("/staff/profile?password=required");

  // Remember which company they came in through, so the back office opens on
  // that division. It only affects what is shown first, never what they may
  // see — that is decided by their role.
  const brand = brandFor(String(formData.get("company") ?? ""));
  if (brand) {
    const jar = await cookies();
    jar.set(COMPANY_COOKIE, brand.code, {
      sameSite: "lax",
      secure: secureCookies(),
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  // Back to whatever they were trying to reach, if anything.
  redirect(landingPath(String(formData.get(NEXT_PARAM) ?? ""), user.role));
}

/**
 * Sign-in without a password, on the demonstration copy only.
 *
 * Everybody in the demonstration shares one password, and nobody in it has an
 * identity number — the roster it is built from deliberately carries none. So
 * asking for either is asking somebody to guess, and the point of a
 * demonstration is to be looked at.
 *
 * The safety is in the two conditions, not in the password: it refuses
 * outright unless the app is running as a demonstration, and it will only sign
 * in somebody who is already on that demonstration's roster. On a real install
 * it does nothing at all.
 */
export async function signInAsDemo(formData: FormData) {
  if (!DEMO_MODE) redirect("/login");

  const identifier = String(formData.get("email") ?? "").trim();
  if (!identifier) redirect("/login");

  const user = authenticate(identifier, DEMO_PASSWORD);
  if (!user) redirect("/login");

  await createSession(user.id);
  audit(user.id, "SIGN_IN", "users", user.id, "demonstration sign-in without a password");
  redirect(landingPath(String(formData.get(NEXT_PARAM) ?? ""), user.role));
}

export async function signOut() {
  await destroySession();
  redirect("/login");
}
