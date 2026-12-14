"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { returnTakeOn, verifyTakeOn } from "@/lib/take-on";

export interface TakeOnReviewState {
  error?: string;
  ok?: string;
  temporaryPassword?: string;
}

export async function reviewTakeOn(_prev: TakeOnReviewState, formData: FormData): Promise<TakeOnReviewState> {
  const reviewer = await requireManager();

  const userId = Number(formData.get("userId"));
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();


  if (!Number.isSafeInteger(userId) || userId <= 0) {
  return { error: "Invalid employee account." };
}

if (
  decision === "verify" &&
  formData.get("setPassword") === "on" &&
  reviewer.role !== "ADMIN"
) {
  return {
    error: "Only administrators may reset employee passwords.",
  };
}

  let temporaryPassword: string | null = null;
  try {
    if (decision === "verify") {
      temporaryPassword = verifyTakeOn(userId, reviewer.id, note, {
        setTemporaryPassword: formData.get("setPassword") === "on",
      });
    } else if (decision === "return") {
      if (!note) return { error: "Say what needs correcting, so they know what to fix." };
      returnTakeOn(userId, reviewer.id, note);
    } else {
      return { error: "Unknown decision." };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That could not be saved." };
  }

  revalidatePath("/admin/take-on");
  revalidatePath(`/admin/staff/${userId}`);
  revalidatePath("/staff/take-on");

  return {
    ok: decision === "verify" ? "Verified and copied onto their record." : "Sent back for correction.",
    ...(temporaryPassword ? { temporaryPassword } : {}),
  };
}
