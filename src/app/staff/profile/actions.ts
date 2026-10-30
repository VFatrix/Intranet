"use server";

import { requireUser, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { setPassword } from "@/lib/users";

export async function changePassword(_prev: { error?: string; ok?: boolean }, formData: FormData) {
  const user = await requireUser();

  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  const row = db().prepare(`SELECT password_hash FROM users WHERE id = ?`).get(user.id) as
    | { password_hash: string }
    | undefined;

  if (!row || !verifyPassword(current, row.password_hash)) {
    return { error: "Your current password is not correct." };
  }
  if (next.length < 8) return { error: "Your new password must be at least 8 characters." };
  if (next !== confirm) return { error: "The two new passwords do not match." };
  if (next === current) return { error: "Choose a password different from your current one." };

  setPassword(user.id, user.id, next);
  return { ok: true };
}
