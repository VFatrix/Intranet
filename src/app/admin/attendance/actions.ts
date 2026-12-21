"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { isAttendanceStatus, setAttendance } from "@/lib/attendance";
import { isCalendarDate } from "@/lib/date-utils";
import type { AttendanceStatus } from "@/lib/types";
import { runBulkAbsenceAction } from "./bulk-absence-state";
import type { BulkAbsenceActionState } from "./bulk-absence-feedback";

const STATUSES: AttendanceStatus[] = ["PRESENT", "REMOTE", "LEAVE", "SICK", "ABSENT", "PUBLIC_HOLIDAY"];

/** Correct one person's day on the register. */
export async function overrideAttendance(formData: FormData) {
  const admin = await requireManager();

  const rawUserId = formData.get("userId");
  const rawWorkDate = formData.get("workDate");
  const rawStatus = formData.get("status");
  const rawClockIn = formData.get("clockIn");
  const rawClockOut = formData.get("clockOut");
  const rawNotes = formData.get("notes");
  if ([rawUserId, rawWorkDate, rawStatus, rawClockIn, rawClockOut, rawNotes].some((value) => value !== null && typeof value !== "string")) return;

  const userId = Number(rawUserId);
  const workDate = typeof rawWorkDate === "string" ? rawWorkDate : "";
  const status = rawStatus;

  if (!Number.isSafeInteger(userId) || userId <= 0 || !isCalendarDate(workDate) ||
      !isAttendanceStatus(status) || !STATUSES.includes(status)) return;

  const clockIn = typeof rawClockIn === "string" ? rawClockIn : "";
  const clockOut = typeof rawClockOut === "string" ? rawClockOut : "";
  const notes = typeof rawNotes === "string" ? rawNotes : "";
  if ((clockIn !== "" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clockIn)) ||
      (clockOut !== "" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clockOut))) return;

  setAttendance(
    admin.id,
    userId,
    workDate,
    status,
    clockIn || null,
    clockOut || null,
    notes,
  );

  revalidatePath("/admin/attendance");
}

/** Mark everyone who has not clocked in — the end-of-day tidy-up. */
export async function markRemainingAbsent(
  previousState: BulkAbsenceActionState,
  formData: FormData,
): Promise<BulkAbsenceActionState> {
  const admin = await requireManager();
  const result = await runBulkAbsenceAction(admin.id, previousState, formData);
  if (result.kind === "complete") {
    revalidatePath("/admin/attendance");
  }
  return result;
}
