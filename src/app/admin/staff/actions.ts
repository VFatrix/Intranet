"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireManager } from "@/lib/auth";
import { temporaryPassword } from "@/lib/passwords";
import {
  createStaff, initialPassword, setPassword, updateStaff, validateStaff,
  type StaffInput,
} from "@/lib/users";
import { CATEGORY_LABELS, deleteDocument, saveDocument } from "@/lib/documents";
import { recordLeaveAdjustment } from "@/lib/leave";
import type { DocumentCategory } from "@/lib/types";

function readStaffForm(formData: FormData): StaffInput {
  return {
    employeeNumber: String(formData.get("employeeNumber") ?? ""),
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    email: String(formData.get("email") ?? ""),
    role: (String(formData.get("role") ?? "STAFF") as StaffInput["role"]) ?? "STAFF",
    divisionId: Number(formData.get("divisionId")) || null,
    payBasis: (String(formData.get("payBasis") ?? "MONTHLY") as StaffInput["payBasis"]) ?? "MONTHLY",
    workDaysPerWeek: Number(formData.get("workDaysPerWeek")) === 6 ? 6 : 5,
    // One checkbox per weekday, so the form says which days rather than only
    // how many. Avemel works seven days; see lib/rest-days.
    restDays: formData.getAll("restDays").map(String).join(","),
    worksRoster: formData.get("worksRoster") === "on",
    annualLeaveDays: Number(formData.get("annualLeaveDays")) || 0,
    ordinaryHoursPerDay: Number(formData.get("ordinaryHoursPerDay")) || 0,
    ordinaryHoursPerWeek: Number(formData.get("ordinaryHoursPerWeek")) || 0,
    jobTitle: String(formData.get("jobTitle") ?? ""),
    department: String(formData.get("department") ?? ""),
    managerId: Number(formData.get("managerId")) || null,
    phone: String(formData.get("phone") ?? ""),
    dateOfBirth: String(formData.get("dateOfBirth") ?? "") || null,
    idNumber: String(formData.get("idNumber") ?? ""),
    emergencyContactName: String(formData.get("emergencyContactName") ?? ""),
    emergencyContactPhone: String(formData.get("emergencyContactPhone") ?? ""),
    basicSalary: Number(formData.get("basicSalary")) || 0,
    startDate: String(formData.get("startDate") ?? ""),
    probationEndDate: String(formData.get("probationEndDate") ?? "") || null,
    employmentType: String(formData.get("employmentType") ?? "PERMANENT"),
    status: (String(formData.get("status") ?? "ACTIVE") as StaffInput["status"]) ?? "ACTIVE",
    endDate: String(formData.get("endDate") ?? "") || null,
  };
}

export interface StaffFormState {
  errors: string[];
  temporaryPassword?: string;
  createdUserId?: number;
}

export async function createEmployee(_prev: StaffFormState, formData: FormData): Promise<StaffFormState> {
  const admin = await requireAdmin();
  const input = readStaffForm(formData);

  const errors = validateStaff(input);
  if (errors.length > 0) return { errors };

  const { password } = initialPassword(input.idNumber);
  const id = createStaff(admin.id, input, password, true);

  revalidatePath("/admin/staff");
  return { errors: [], temporaryPassword: password, createdUserId: id };
}

export async function saveEmployee(_prev: StaffFormState, formData: FormData): Promise<StaffFormState> {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const input = readStaffForm(formData);

  const errors = validateStaff(input, id);
  if (errors.length > 0) return { errors };

  updateStaff(admin.id, id, input);

  revalidatePath("/admin/staff");
  revalidatePath(`/admin/staff/${id}`);
  return { errors: [] };
}

export async function resetStaffPassword(
  _prev: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));

  if (!Number.isSafeInteger(id) || id <= 0) {
    return { errors: ["Invalid employee account."] };
  }

  const password = temporaryPassword();

  try {
    setPassword(admin.id, id, password, true);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "User account not found."
    ) {
      return { errors: ["Employee account not found."] };
    }

    throw error;
  }

  revalidatePath(`/admin/staff/${id}`);

  return {
    errors: [],
    temporaryPassword: password,
  };
}

// ---------------------------------------------------------------------------
// Documents filed against an employee
// ---------------------------------------------------------------------------

export async function fileDocument(_prev: { error?: string; ok?: string }, formData: FormData) {
  const manager = await requireManager();

  const userId = Number(formData.get("userId"));
  const category = String(formData.get("category") ?? "OTHER") as DocumentCategory;
  const file = formData.get("file");

  if (!Number.isSafeInteger(userId) || userId <= 0) return { error: "Choose a valid employee record." };
  if (!Object.hasOwn(CATEGORY_LABELS, category)) return { error: "Choose a valid document category." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };

  const periodYear = Number(formData.get("periodYear")) || null;
  const periodMonth = Number(formData.get("periodMonth")) || null;

  if (category === "PAYSLIP" && (!Number.isInteger(periodYear) || !Number.isInteger(periodMonth) || periodMonth! < 1 || periodMonth! > 12)) {
    return { error: "A payslip needs the month and year it covers." };
  }

  let saved: Awaited<ReturnType<typeof saveDocument>>;
  try {
    saved = await saveDocument({
      userId,
      category,
      title: String(formData.get("title") ?? ""),
      file,
      periodYear,
      periodMonth,
      staffVisible: formData.get("staffVisible") === "on",
      requiresAcknowledgement: formData.get("requiresAcknowledgement") === "on",
      notes: String(formData.get("notes") ?? ""),
      validUntil: String(formData.get("validUntil") ?? "") || null,
      uploadedBy: manager.id,
    });
  } catch (error) {
    console.error("Document upload did not complete cleanly", error);
    return { error: "The upload could not be confirmed. Contact an administrator before retrying." };
  }

  if ("error" in saved) return { error: saved.error };

  revalidatePath(`/admin/staff/${userId}`);
  revalidatePath(`/admin/staff/${userId}/documents`);
  revalidatePath("/admin/documents");
  return { ok: "Filed against the employee's record." };
}

export async function removeDocument(_prev: { error?: string; ok?: string }, formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("documentId"));
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "Choose a valid document." };

  let result: ReturnType<typeof deleteDocument>;
  try {
    result = deleteDocument(admin.id, id);
  } catch (error) {
    console.error("Document deletion did not complete cleanly", error);
    return { error: "The deletion could not be confirmed. The existing document record was retained; contact an administrator." };
  }
  if (!result.deleted) return { error: "That document was not found." };

  revalidatePath("/admin/staff");
  revalidatePath("/admin/documents");
  return {
    ok: result.cleanupPending
      ? "Document access was removed and audited. Secure file cleanup is pending and will retry on the next document operation."
      : "Document deleted.",
  };
}

/** Adjust a leave balance by hand, with the reason recorded on the ledger. */
export async function adjustLeaveBalance(_prev: { error?: string; ok?: string }, formData: FormData) {
  const admin = await requireAdmin();

  const userId = Number(formData.get("userId"));
  const leaveTypeId = Number(formData.get("leaveTypeId"));
  const days = Number(formData.get("days"));
  const reason = String(formData.get("reason") ?? "").trim();

  if (!Number.isFinite(days) || days === 0) return { error: "Enter the number of days to add or take away." };
  if (!reason) return { error: "Give a reason — this is written to the employee's leave record." };

  recordLeaveAdjustment(userId, leaveTypeId, days, reason, admin.id);

  revalidatePath(`/admin/staff/${userId}`);
  revalidatePath("/admin/balances");
  return { ok: `Adjusted by ${days > 0 ? "+" : ""}${days} day(s).` };
}
