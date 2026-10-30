"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireManager } from "@/lib/auth";
import { temporaryPassword } from "@/lib/passwords";
import {
  createStaff, initialPassword, setPassword, setPasswordToIdNumber, updateStaff, validateStaff,
  type StaffInput,
} from "@/lib/users";
import { deleteDocument, saveDocument } from "@/lib/documents";
import { db } from "@/lib/db";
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
}

export async function createEmployee(_prev: StaffFormState, formData: FormData): Promise<StaffFormState> {
  const admin = await requireAdmin();
  const input = readStaffForm(formData);

  const errors = validateStaff(input);
  if (errors.length > 0) return { errors };

  const { password, fromId } = initialPassword(input.idNumber);
  const id = createStaff(admin.id, input, password);

  revalidatePath("/admin/staff");
  redirect(`/admin/staff/${id}?created=${fromId ? "id" : encodeURIComponent(password)}`);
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

export async function resetStaffPassword(_prev: StaffFormState, formData: FormData): Promise<StaffFormState> {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));

  // Company policy first: the password is the identity number. Only when
  // there is none on record does a temporary password stand in.
  if (formData.get("mode") !== "temporary" && setPasswordToIdNumber(admin.id, id)) {
    revalidatePath(`/admin/staff/${id}`);
    return { errors: [], temporaryPassword: "ID" };
  }

  const password = temporaryPassword();
  setPassword(admin.id, id, password);

  revalidatePath(`/admin/staff/${id}`);
  return { errors: [], temporaryPassword: password };
}

// ---------------------------------------------------------------------------
// Documents filed against an employee
// ---------------------------------------------------------------------------

export async function fileDocument(_prev: { error?: string; ok?: string }, formData: FormData) {
  const manager = await requireManager();

  const userId = Number(formData.get("userId"));
  const category = String(formData.get("category") ?? "OTHER") as DocumentCategory;
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };

  const periodYear = Number(formData.get("periodYear")) || null;
  const periodMonth = Number(formData.get("periodMonth")) || null;

  if (category === "PAYSLIP" && (!periodYear || !periodMonth)) {
    return { error: "A payslip needs the month and year it covers." };
  }

  const saved = await saveDocument({
    userId,
    category,
    title: String(formData.get("title") ?? ""),
    file,
    periodYear,
    periodMonth,
    // Disciplinary papers stay in the back office; everything else the
    // employee is entitled to see on their own documents page.
    staffVisible: formData.get("staffVisible") === "on",
    requiresAcknowledgement: formData.get("requiresAcknowledgement") === "on",
    notes: String(formData.get("notes") ?? ""),
    validUntil: String(formData.get("validUntil") ?? "") || null,
    uploadedBy: manager.id,
  });

  if ("error" in saved) return { error: saved.error };

  revalidatePath(`/admin/staff/${userId}`);
  revalidatePath(`/admin/staff/${userId}/documents`);
  revalidatePath("/admin/documents");
  return { ok: "Filed against the employee's record." };
}

export async function removeDocument(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("documentId"));
  const userId = Number(formData.get("userId"));

  deleteDocument(admin.id, id);

  revalidatePath(`/admin/staff/${userId}/documents`);
  revalidatePath("/admin/documents");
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

  db()
    .prepare(
      `INSERT INTO leave_ledger (user_id, leave_type_id, entry_type, days, effective_date, description, created_by)
       VALUES (?, ?, 'ADJUSTMENT', ?, date('now'), ?, ?)`,
    )
    .run(userId, leaveTypeId, days, reason, admin.id);

  revalidatePath(`/admin/staff/${userId}`);
  revalidatePath("/admin/balances");
  return { ok: `Adjusted by ${days > 0 ? "+" : ""}${days} day(s).` };
}
