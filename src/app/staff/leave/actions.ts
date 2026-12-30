"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { cancelLeaveRequest, createLeaveRequest, leaveRequestById, leaveType, validateLeaveRequest } from "@/lib/leave";
import { saveDocument } from "@/lib/documents";
import { countWorkingDays } from "@/lib/dates";
import { businessToday } from "@/lib/date-utils";

export interface LeaveFormState {
  errors: string[];
  values?: Record<string, string>;
}

export async function submitLeaveRequest(_prev: LeaveFormState, formData: FormData): Promise<LeaveFormState> {
  const user = await requireUser();

  const input = {
    userId: user.id,
    leaveTypeId: Number(formData.get("leaveTypeId")),
    startDate: String(formData.get("startDate") ?? ""),
    endDate: String(formData.get("endDate") ?? ""),
    halfDayStart: formData.get("halfDayStart") === "on",
    halfDayEnd: formData.get("halfDayEnd") === "on",
    reason: String(formData.get("reason") ?? ""),
    handoverNotes: String(formData.get("handoverNotes") ?? ""),
    contactNumber: String(formData.get("contactNumber") ?? ""),
  };

  const values: Record<string, string> = {
    leaveTypeId: String(input.leaveTypeId || ""),
    startDate: input.startDate,
    endDate: input.endDate,
    reason: input.reason,
    handoverNotes: input.handoverNotes,
    contactNumber: input.contactNumber,
  };

  const errors = validateLeaveRequest(input);

  if (formData.get("declaration") !== "on") {
    errors.push("Tick the declaration to confirm the information is correct.");
  }

  // A leave type that needs supporting paperwork cannot be submitted without it.
  const type = leaveType(input.leaveTypeId);
  const files = formData.getAll("attachments").filter((f): f is File => f instanceof File && f.size > 0);
  const days = input.startDate && input.endDate
    ? countWorkingDays(input.startDate, input.endDate, input.halfDayStart, input.halfDayEnd)
    : 0;

  // Sick leave only needs a certificate past two consecutive days, matching
  // the usual rule; every other document-bearing type needs one every time.
  const needsDocument =
    type?.requires_document === 1 && (type.code !== "SICK" || days > 2);

  if (needsDocument && files.length === 0) {
    errors.push(
      type?.code === "SICK"
        ? "Sick leave of more than two days needs a medical certificate attached."
        : `${type?.name} needs supporting documentation attached.`,
    );
  }

  if (errors.length > 0) return { errors, values };

  const requestId = createLeaveRequest(input);

  let savedCount = 0;
  let attachmentFailed = false;
  for (const file of files) {
    const category = type?.code === "SICK" ? "SICK_NOTE" : "LEAVE_FORM";
    try {
      const saved = await saveDocument({
      userId: user.id,
      category,
      title: `${type?.name ?? "Leave"} — ${file.name}`,
      file,
      leaveRequestId: requestId,
      uploadedBy: user.id,
      requiresAcknowledgement: false,
      notes: `Attached to leave request for ${input.startDate} to ${input.endDate}`,
      });
      if ("error" in saved) attachmentFailed = true;
      else savedCount += 1;
    } catch {
      attachmentFailed = true;
    }
  }

  if (needsDocument && savedCount === 0) {
    cancelLeaveRequest(requestId, user.id, "staff");
    return {
      errors: ["Your leave request was not submitted because the required supporting document could not be saved. Please check the file and try again."],
      values,
    };
  }

  revalidatePath("/staff/leave");
  revalidatePath("/admin/leave");
  redirect(`/staff/leave/${requestId}?submitted=1${attachmentFailed ? "&attachmentWarning=1" : ""}`);
}

export async function withdrawLeaveRequest(formData: FormData) {
  const user = await requireUser();

  const rawId = formData.get("id");
  const id =
    typeof rawId === "string" && rawId.trim() !== ""
      ? Number(rawId)
      : NaN;

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("Invalid leave request.");
  }

  const request = leaveRequestById(id);

  // Staff may only withdraw their own requests.
  if (!request || request.user_id !== user.id) {
    redirect("/staff/leave");
  }

 // Use the Johannesburg business date, not UTC or server-local time.
const todayISO = businessToday();

const canWithdraw =
  request.status === "PENDING" ||
  (request.status === "APPROVED" && request.start_date > todayISO);

if (!canWithdraw) {
  throw new Error(
    "This leave request can no longer be withdrawn. Please contact your manager."
  );
}

  cancelLeaveRequest(id, user.id, "staff");

  revalidatePath("/staff/leave");
  revalidatePath("/admin/leave");

  redirect("/staff/leave?withdrawn=1");
}

/** Attach a sick note to a request already submitted. */
export async function attachToLeaveRequest(_prev: { error?: string; ok?: boolean }, formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const request = leaveRequestById(id);
  if (!request || request.user_id !== user.id) return { error: "Request not found." };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };

  const type = leaveType(request.leave_type_id);
  let saved: Awaited<ReturnType<typeof saveDocument>>;
  try {
    saved = await saveDocument({
    userId: user.id,
    category: type?.code === "SICK" ? "SICK_NOTE" : "LEAVE_FORM",
    title: `${request.reference} — ${file.name}`,
    file,
    leaveRequestId: id,
    uploadedBy: user.id,
    requiresAcknowledgement: false,
    });
  } catch (error) {
    console.error("Leave attachment upload did not complete cleanly", error);
    return { error: "The attachment could not be confirmed. Contact an administrator before retrying." };
  }

  if ("error" in saved) return { error: saved.error };

  revalidatePath(`/staff/leave/${id}`);
  revalidatePath(`/admin/leave/${id}`);
  return { ok: true };
}
