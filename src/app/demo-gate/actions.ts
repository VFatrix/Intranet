"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/next-path";
import { GATE_COOKIE } from "@/middleware";
import { DEMO_MODE } from "@/lib/demo";

/**
 * Checks the shared passcode for the demonstration copy and, if it is right,
 * remembers it for a week. It is a gate, not a sign-in: getting past it shows
 * you the demonstration's front door, nothing more.
 */
export async function unlock(_prev: { error?: string }, formData: FormData) {
  const expected = process.env.DEMO_PASSCODE ?? "";
  if (!DEMO_MODE || !expected) redirect("/");

  const given = String(formData.get("passcode") ?? "").trim();
  if (given !== expected) return { error: "That is not the passcode. Ask whoever sent you the link." };

  const jar = await cookies();
  jar.set(GATE_COOKIE, expected, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.ALLOW_INSECURE_COOKIES !== "true",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });

  // Only ever back into this app, never to an address somebody put in the URL.
  redirect(safeNext(String(formData.get("next") ?? "")) ?? "/");
}
