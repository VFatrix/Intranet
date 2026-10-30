"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { approveRegistration, declineRegistration, type ApprovalTerms } from "@/lib/registrations";

export interface ReviewState {
  errors?: string[];
  ok?: string;
}

/**
 * Approval creates a real employee, so it is an administrator's decision
 * alone — a manager may see the queue but not act on it.
 */
export async function approve(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const admin = await requireAdmin();
  const id = Number(formData.get("registrationId"));

  const workDays = Number(formData.get("workDaysPerWeek")) === 6 ? 6 : 5;
  const role = String(formData.get("role") ?? "STAFF");
  const payBasis = String(formData.get("payBasis") ?? "MONTHLY");

  const terms: ApprovalTerms = {
    employeeNumber: String(formData.get("employeeNumber") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    role: role === "MANAGER" || role === "ADMIN" ? role : "STAFF",
    divisionId: Number(formData.get("divisionId")) || null,
    payBasis: payBasis === "WEEKLY" || payBasis === "HOURLY" ? payBasis : "MONTHLY",
    workDaysPerWeek: workDays,
    ordinaryHoursPerDay: Number(formData.get("ordinaryHoursPerDay")) || 0,
    ordinaryHoursPerWeek: Number(formData.get("ordinaryHoursPerWeek")) || 0,
    jobTitle: String(formData.get("jobTitle") ?? ""),
    department: String(formData.get("department") ?? ""),
    managerId: Number(formData.get("managerId")) || null,
    basicSalary: Number(formData.get("basicSalary")) || 0,
    startDate: String(formData.get("startDate") ?? ""),
    probationEndDate: String(formData.get("probationEndDate") ?? "") || null,
    employmentType: String(formData.get("employmentType") ?? "PERMANENT"),
  };

  const result = approveRegistration(admin.id, id, terms);
  if (result.errors.length > 0) return { errors: result.errors };

  revalidatePath("/admin/registrations");
  revalidatePath("/admin/staff");
  revalidatePath("/admin/take-on");
  redirect(`/admin/staff/${result.userId}?welcome=1`);
}

export async function decline(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const admin = await requireAdmin();
  const id = Number(formData.get("registrationId"));
  const note = String(formData.get("note") ?? "");

  const errors = declineRegistration(admin.id, id, note);
  if (errors.length > 0) return { errors };

  revalidatePath("/admin/registrations");
  return { ok: "Declined. Nothing was created." };
}
