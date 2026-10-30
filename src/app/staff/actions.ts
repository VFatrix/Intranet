"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { clockIn, clockOut } from "@/lib/attendance";
import type { Fix } from "@/lib/geo";

function parseFix(formData: FormData): Fix | null {
  const lat = Number(formData.get("latitude"));
  const lng = Number(formData.get("longitude"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  const accuracy = Number(formData.get("accuracy"));
  return { latitude: lat, longitude: lng, accuracy: Number.isFinite(accuracy) ? accuracy : null };
}

export async function markAttendance(_prev: unknown, formData: FormData) {
  const user = await requireUser();
  const action = String(formData.get("action") ?? "");

  if (action === "clock-out") {
    const result = clockOut(user.id, parseFix(formData));
    revalidatePath("/staff");
    revalidatePath("/staff/attendance");
    return result;
  }

  const status = String(formData.get("status") ?? "PRESENT") as "PRESENT" | "REMOTE" | "ABSENT" | "SICK";
  const result = clockIn(user.id, status, parseFix(formData), String(formData.get("notes") ?? ""));

  revalidatePath("/staff");
  revalidatePath("/staff/attendance");
  return result;
}
