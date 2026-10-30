"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { setAttendance } from "@/lib/attendance";
import type { AttendanceStatus } from "@/lib/types";

const STATUSES: AttendanceStatus[] = ["PRESENT", "REMOTE", "LEAVE", "SICK", "ABSENT", "PUBLIC_HOLIDAY"];

/** Correct one person's day on the register. */
export async function overrideAttendance(formData: FormData) {
  const admin = await requireManager();

  const userId = Number(formData.get("userId"));
  const workDate = String(formData.get("workDate") ?? "");
  const status = String(formData.get("status") ?? "") as AttendanceStatus;

  if (!userId || !workDate || !STATUSES.includes(status)) return;

  setAttendance(
    admin.id,
    userId,
    workDate,
    status,
    String(formData.get("clockIn") ?? "") || null,
    String(formData.get("clockOut") ?? "") || null,
    String(formData.get("notes") ?? ""),
  );

  revalidatePath("/admin/attendance");
}

/** Mark everyone who has not clocked in — the end-of-day tidy-up. */
export async function markRemainingAbsent(formData: FormData) {
  const admin = await requireManager();
  const workDate = String(formData.get("workDate") ?? "");
  const ids = String(formData.get("userIds") ?? "")
    .split(",")
    .map(Number)
    .filter(Boolean);

  for (const id of ids) {
    setAttendance(admin.id, id, workDate, "ABSENT", null, null, "Marked absent on the daily register");
  }

  revalidatePath("/admin/attendance");
}
