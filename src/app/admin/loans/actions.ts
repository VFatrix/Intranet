"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { approveLoan, cancelLoan, declineLoan, loanById, recordRepayment } from "@/lib/loans";

export async function decideLoan(_prev: { error?: string }, formData: FormData) {
  const manager = await requireManager();

  const id = Number(formData.get("id"));
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();

  const loan = loanById(id);
  if (!loan) return { error: "That request no longer exists." };

  // Nobody signs off their own money.
  if (loan.user_id === manager.id) {
    return { error: "You cannot decide your own loan request. Ask another manager." };
  }

  try {
    if (decision === "approve") {
      const amount = Number(formData.get("amount"));
      const months = Number(formData.get("months"));
      const interestRate = Number(formData.get("interestRate")) || 0;
      const firstDeduction = String(formData.get("firstDeduction") ?? "");

      if (!(amount > 0)) return { error: "Enter the amount you are approving." };
      if (!(months >= 1)) return { error: "Enter how many months it is repaid over." };
      if (interestRate < 0 || interestRate > 100) return { error: "The interest rate looks wrong." };

      approveLoan(id, manager.id, { amount, months, interestRate, firstDeduction, note });
    } else if (decision === "decline") {
      if (!note) return { error: "Give a reason when declining, so the employee knows why." };
      declineLoan(id, manager.id, note);
    } else if (decision === "cancel") {
      cancelLoan(id, manager.id);
    } else {
      return { error: "Unknown decision." };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That could not be saved." };
  }

  revalidatePath("/admin/loans");
  revalidatePath(`/admin/loans/${id}`);
  revalidatePath("/admin");
  return {};
}

export async function markRepaymentPaid(formData: FormData) {
  const manager = await requireManager();
  const repaymentId = Number(formData.get("repaymentId"));
  const amount = Number(formData.get("amount"));
  if (!repaymentId || !(amount > 0)) return;

  recordRepayment(repaymentId, manager.id, amount, String(formData.get("note") ?? "Recovered on payroll"));

  revalidatePath(`/admin/loans/${formData.get("loanId")}`);
  revalidatePath("/admin/loans");
}
