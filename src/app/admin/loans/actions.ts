"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { approveLoan, cancelLoan, declineLoan, loanById, recordRepayment } from "@/lib/loans";

export async function decideLoan(_prev: { error?: string }, formData: FormData) {
  const manager = await requireAdmin();

  const id = Number(formData.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) {
  return { error: "Invalid loan request." };
}
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();

  const loan = loanById(id);
  if (!loan) return { error: "That request no longer exists." };

  // Nobody signs off their own money.
  if (loan.user_id === manager.id) {
    return { error: "You cannot decide your own loan request. Ask another administrator." };
  }

  try {
    if (decision === "approve") {

    const amount = Number(formData.get("amount"));
const months = Number(formData.get("months"));
const interestRate = Number(formData.get("interestRate") ?? 0);
const firstDeduction = String(formData.get("firstDeduction") ?? "");

if (!Number.isFinite(amount) || amount <= 0) {
  return { error: "Enter a valid approval amount." };
}

if (!Number.isSafeInteger(months) || months < 1) {
  return { error: "Enter a valid whole number of repayment months." };
}

if (
  !Number.isFinite(interestRate) ||
  interestRate < 0 ||
  interestRate > 100
) {
  return { error: "Enter a valid interest rate between 0 and 100." };
}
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
  const manager = await requireAdmin();
  const repaymentId = Number(formData.get("repaymentId"));
  const amount = Number(formData.get("amount"));if (
  !Number.isSafeInteger(repaymentId) ||
  repaymentId <= 0 ||
  !Number.isFinite(amount) ||
  amount <= 0
) {
  return;
}
  recordRepayment(repaymentId, manager.id, amount, String(formData.get("note") ?? "Recovered on payroll"));

  revalidatePath(`/admin/loans/${formData.get("loanId")}`);
  revalidatePath("/admin/loans");
}
