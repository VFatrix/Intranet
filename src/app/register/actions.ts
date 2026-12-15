"use server";

import { isIP } from "node:net";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import {
  REGISTRATION_EXTRA_FIELDS,
  createRegistration,
  sourceHash,
  type RegistrationResult,
} from "@/lib/registrations";
import { TAKE_ON_FIELDS } from "@/lib/take-on";
import { selfRegistrationEnabled } from "@/lib/settings";
import { divisions } from "@/lib/users";

/**
 * Takes a registration from somebody with no account. Everything here has to
 * hold up without a signed-in user behind it, so the checks are on the values
 * themselves and nothing is trusted to be what the form said it was.
 */
export async function register(_prev: RegistrationResult, formData: FormData): Promise<RegistrationResult> {
  if (!selfRegistrationEnabled()) {
    return { errors: ["Registration is closed. Speak to HR and they will set your account up."] };
  }

  // Somebody already signed in has an account; sending them round again would
  // only create a second one.
  if (await currentUser()) redirect("/staff");

  const values: Record<string, string> = {};
  for (const field of TAKE_ON_FIELDS) values[field] = String(formData.get(field) ?? "");
  for (const field of REGISTRATION_EXTRA_FIELDS) values[field] = String(formData.get(field) ?? "");

  // The division has to be one that exists, whatever the form posted.
  const wanted = Number(formData.get("divisionId"));
  const division = divisions(true).find((d) => d.id === wanted) ?? null;

  // The deployment proxy supplies one address. Unattributed requests share a limit.
  const address = (await headers()).get("x-forwarded-for")?.trim() ?? "";

  const result = createRegistration({
    firstName: String(formData.get("first_name") ?? ""),
    lastName: String(formData.get("last_name") ?? ""),
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    confirmPassword: String(formData.get("confirm_password") ?? ""),
    divisionId: division?.id ?? null,
    declarationAccepted: formData.get("declaration") === "on",
    values,
    sourceHash: sourceHash(isIP(address) ? address : "unknown"),
  });

  if (result.errors.length > 0) return result;
  redirect("/register/sent");
}
