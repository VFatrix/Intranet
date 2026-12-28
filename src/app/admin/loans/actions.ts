"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { approveLoan, cancelLoan, declineLoan, loanById, recordRepayment } from "@/lib/loans";

export async function decideLoan(_prev: { error?: string }, formData: FormData) {
  const manager = await requireManager();

  const rawId = formData.get("id");
  const id = typeof rawId === "string" ? Number(rawId) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "That request no longer exists." };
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
      const rawAmount = formData.get("amount");
      const rawMonths = formData.get("months");
      const rawInterest = formData.get("interestRate");
      const amount = typeof rawAmount === "string" ? Number(rawAmount) : NaN;
      const months = typeof rawMonths === "string" ? Number(rawMonths) : NaN;
      const interestRate = rawInterest === null || rawInterest === "" ? 0 : typeof rawInterest === "string" ? Number(rawInterest) : NaN;
      const rawFirstDeduction = formData.get("firstDeduction");
      const firstDeduction = typeof rawFirstDeduction === "string" ? rawFirstDeduction : "";
      if (rawFirstDeduction !== null && typeof rawFirstDeduction !== "string") {
        return { error: "Enter a valid first deduction date." };
      }

      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 || Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-7) {
        return { error: "Enter a valid amount in whole cents, up to R1,000,000." };
      }
      if (!Number.isSafeInteger(months) || months < 1 || months > 36) return { error: "Enter a whole repayment term from 1 to 36 months." };
      if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 100) return { error: "The interest rate looks wrong." };
      if (loan.kind === "SALARY_ADVANCE" && months !== 1) return { error: "A salary advance must be recovered in one deduction." };

      approveLoan(id, manager.id, { amount, months, interestRate, firstDeduction, note });
    } else if (decision === "decline") {
      if (!note) return { error: "Give a reason when declining, so the employee knows why." };
      declineLoan(id, manager.id, note);
    } else if (decision === "cancel") {
      if (!cancelLoan(id, manager.id)) return { error: "That request has already been decided." };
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
  const rawRepaymentId = formData.get("repaymentId");
  const rawLoanId = formData.get("loanId");
  const rawAmount = formData.get("amount");
  const rawOperationId = formData.get("operationId");
  const repaymentId = typeof rawRepaymentId === "string" ? Number(rawRepaymentId) : NaN;
  const loanId = typeof rawLoanId === "string" ? Number(rawLoanId) : NaN;
  const amount = typeof rawAmount === "string" ? Number(rawAmount) : NaN;
  if (!Number.isSafeInteger(repaymentId) || repaymentId <= 0 || !Number.isSafeInteger(loanId) || loanId <= 0 ||
      !Number.isFinite(amount) || amount <= 0 || typeof rawOperationId !== "string") return;

  recordRepayment(repaymentId, manager.id, amount,
    String(formData.get("note") ?? "Recovered on payroll"), rawOperationId);

  revalidatePath(`/admin/loans/${loanId}`);
  revalidatePath("/admin/loans");
}
