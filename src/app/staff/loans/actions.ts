"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { cancelLoan, createLoanRequest, loanById, validateLoan } from "@/lib/loans";
import { saveDocument } from "@/lib/documents";

export interface LoanFormState {
  errors: string[];
  values?: Record<string, string>;
}

export async function submitLoanRequest(_prev: LoanFormState, formData: FormData): Promise<LoanFormState> {
  const user = await requireUser();

  const input = {
    userId: user.id,
    kind: (String(formData.get("kind") ?? "LOAN") === "SALARY_ADVANCE" ? "SALARY_ADVANCE" : "LOAN") as
      | "LOAN"
      | "SALARY_ADVANCE",
    amount: Number(formData.get("amount")),
    months: Number(formData.get("months")) || 1,
    reason: String(formData.get("reason") ?? ""),
  };

  const values = {
    kind: input.kind,
    amount: String(formData.get("amount") ?? ""),
    months: String(input.months),
    reason: input.reason,
  };

  const errors = validateLoan(input);
  if (formData.get("declaration") !== "on") {
    errors.push("Tick the declaration to confirm you accept the payroll deduction.");
  }
  if (errors.length > 0) return { errors, values };

  const loanId = createLoanRequest(input);

  const file = formData.get("supporting");
  if (file instanceof File && file.size > 0) {
    const saved = await saveDocument({
      userId: user.id,
      category: "OTHER",
      title: `Supporting document — loan request`,
      file,
      loanId,
      uploadedBy: user.id,
      staffVisible: true,
      requiresAcknowledgement: false,
    });
    if ("error" in saved) return { errors: [saved.error], values };
  }

  revalidatePath("/staff/loans");
  revalidatePath("/admin/loans");
  redirect(`/staff/loans?submitted=1`);
}

export async function withdrawLoan(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const loan = loanById(id);
  if (!loan || loan.user_id !== user.id) redirect("/staff/loans");

  cancelLoan(id, user.id);
  revalidatePath("/staff/loans");
  redirect("/staff/loans?withdrawn=1");
}
