"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { cancelLoan, createLoanRequest, loanById, validateLoan } from "@/lib/loans";
import { saveDocument } from "@/lib/documents";

export interface LoanFormState {
  errors: string[];
  values?: Record<string, string>;
  notice?: { tone: "warn"; message: string };
}

export async function submitLoanRequest(_prev: LoanFormState, formData: FormData): Promise<LoanFormState> {
  const user = await requireUser();

  const rawKind = formData.get("kind");
  const rawMonths = formData.get("months");
  const kind: "LOAN" | "SALARY_ADVANCE" = rawKind === "SALARY_ADVANCE" ? "SALARY_ADVANCE" : "LOAN";
  const input = {
    userId: user.id,
    kind,
    amount: Number(formData.get("amount")),
    months: rawKind === "SALARY_ADVANCE" ? 1 : Number(rawMonths),
    reason: String(formData.get("reason") ?? ""),
  };

  const values = {
    kind: input.kind,
    amount: String(formData.get("amount") ?? ""),
    months: String(input.months),
    reason: input.reason,
  };

  const errors = validateLoan(input);
  if (rawKind !== null && rawKind !== "LOAN" && rawKind !== "SALARY_ADVANCE") errors.push("Choose a valid request type.");
  if (rawKind === "SALARY_ADVANCE" && rawMonths !== null && rawMonths !== "1") {
    errors.push("A salary advance must be recovered in one deduction.");
  }
  if (formData.get("declaration") !== "on") {
    errors.push("Tick the declaration to confirm you accept the payroll deduction.");
  }
  if (errors.length > 0) return { errors, values };

  const loanId = createLoanRequest(input);

  const file = formData.get("supporting");
  if (file instanceof File && file.size > 0) {
    let attachmentError: string | undefined;
    try {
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
      if ("error" in saved) attachmentError = saved.error;
    } catch {
      attachmentError = "the upload did not finish cleanly";
    }
    if (attachmentError) {
      return {
        errors: [],
        values,
        notice: {
          tone: "warn",
          message: `Your request was submitted, but the supporting document could not be confirmed: ${attachmentError}. Contact management to confirm its status before retrying.`,
        },
      };
    }
  }

  revalidatePath("/staff/loans");
  revalidatePath("/admin/loans");
  redirect(`/staff/loans?submitted=1`);
}

export async function withdrawLoan(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) redirect("/staff/loans");
  const loan = loanById(id);
  if (!loan || loan.user_id !== user.id) redirect("/staff/loans");

  if (!cancelLoan(id, user.id)) redirect("/staff/loans?withdrawal=unchanged");
  revalidatePath("/staff/loans");
  redirect("/staff/loans?withdrawn=1");
}
