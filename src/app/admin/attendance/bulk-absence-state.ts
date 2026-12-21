import { markRemainingAbsent as markRemainingAbsentForDate } from "../../../lib/attendance";
import { isCalendarDate } from "../../../lib/date-utils";
import type { BulkAbsenceActionState } from "./bulk-absence-feedback";

function submittedContext(formData: FormData, actorId: number) {
  const rawDate = formData.get("workDate");
  const rawVersion = formData.get("contextVersion");
  const contextVersion = typeof rawVersion === "string" && /^\d+$/.test(rawVersion) && Number.isSafeInteger(Number(rawVersion))
    ? Number(rawVersion)
    : -1;
  return {
    workDate: typeof rawDate === "string" ? rawDate : "",
    actorId,
    contextVersion,
  };
}

/**
 * Build feedback only from the authenticated actor and this request's
 * validated context. The prior useActionState value is client supplied and is
 * deliberately ignored.
 */
export async function runBulkAbsenceAction(
  actorId: number,
  _previousState: unknown,
  formData: FormData,
): Promise<BulkAbsenceActionState> {
  const context = submittedContext(formData, actorId);
  const rawIds = formData.get("userIds");
  const invalid = () => ({
    kind: "error" as const,
    ...context,
    message: "The attendance submission was invalid. No changes were made.",
  });

  if (!Number.isSafeInteger(actorId) || actorId <= 0 || typeof rawIds !== "string" || !isCalendarDate(context.workDate)) {
    return invalid();
  }
  const parts = rawIds === "" ? [] : rawIds.split(",");
  if (parts.some((part) => !/^\d+$/.test(part))) return invalid();
  const ids = parts.map(Number);
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return invalid();

  try {
    const result = markRemainingAbsentForDate(actorId, context.workDate, ids);
    return { kind: "complete", ...context, ...result };
  } catch {
    return {
      kind: "error",
      ...context,
      message: "Attendance could not be updated. No successful result was recorded.",
    };
  }
}
