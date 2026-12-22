
"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  cancelLoan,
  createLoanRequest,
  loanById,
  validateLoan,
} from "@/lib/loans";
import { saveDocument } from "@/lib/documents";

export interface LoanFormState {
  errors: string[];
  values?: Record<string, string>;
}

export async function submitLoanRequest(
  _prev: LoanFormState,
  formData: FormData,
): Promise<LoanFormState> {
  const user = await requireUser();

  const kind = String(formData.get("kind") ?? "");
  const amount = String(formData.get("amount") ?? "");
  const months = String(formData.get("months") ?? "");
  const reason = String(formData.get("reason") ?? "");

  const values = {
    kind,
    amount,
    months,
    reason,
  };

  if (kind !== "LOAN" && kind !== "SALARY_ADVANCE") {
    return {
      errors: ["Select a valid request type."],
      values,
    };
  }

  const input = {
    userId: user.id,
    kind: kind as "LOAN" | "SALARY_ADVANCE",
    amount: Number(amount),
    months: Number(months),
    reason: reason.trim(),
  };

  const errors = validateLoan(input);

  if (formData.get("declaration") !== "on") {
    errors.push(
      "Tick the declaration to confirm you accept the payroll deduction.",
    );
  }

  if (errors.length > 0) {
    return { errors, values };
  }

  let loanId: number;

  try {
    loanId = createLoanRequest(input);
  } catch {
    return {
      errors: [
        "Your request could not be submitted. Please refresh the page and try again.",
      ],
      values,
    };
  }

  const file = formData.get("supporting");

  if (file instanceof File && file.size > 0) {
    const saved = await saveDocument({
      userId: user.id,
      category: "OTHER",
      title: "Supporting document — loan request",
      file,
      loanId,
      uploadedBy: user.id,
      staffVisible: true,
      requiresAcknowledgement: false,
    });

    if ("error" in saved) {
      return { errors: [saved.error], values };
    }
  }

  revalidatePath("/staff/loans");
  revalidatePath("/staff");
  revalidatePath("/admin/loans");
  revalidatePath("/admin");

  redirect("/staff/loans?submitted=1");
}

export async function withdrawLoan(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));

  if (!Number.isSafeInteger(id) || id <= 0) {
    redirect("/staff/loans?withdrawalError=1");
  }

  try {
    const loan = loanById(id);

    if (!loan || loan.user_id !== user.id) {
      throw new Error("Loan request unavailable.");
    }

    cancelLoan(id, user.id);
  } catch {
    redirect("/staff/loans?withdrawalError=1");
  }

  revalidatePath("/staff/loans");
  revalidatePath("/staff");
  revalidatePath("/admin/loans");
  revalidatePath("/admin");

  redirect("/staff/loans?withdrawn=1");
}

