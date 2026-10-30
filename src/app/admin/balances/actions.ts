"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { runMonthlyAccrual } from "@/lib/leave";

export interface AccrualState {
  error?: string;
  ran?: { period: string; created: number; skipped: number; lines: string[] }[];
}

/**
 * Runs the monthly accrual for one month, or for every month still
 * outstanding. The run is idempotent, so a mistaken second click cannot
 * double-credit anybody.
 */
export async function runAccrual(_prev: AccrualState, formData: FormData): Promise<AccrualState> {
  const admin = await requireAdmin();
  const mode = String(formData.get("mode") ?? "single");

  if (mode === "catch-up") {
    const periods = String(formData.get("periods") ?? "").split(",").filter(Boolean);
    if (periods.length === 0) return { error: "Nothing outstanding to run." };

    const ran = periods.map((p) => {
      const [year, month] = p.split("-").map(Number);
      return runMonthlyAccrual(year, month, admin.id);
    });

    revalidatePath("/admin/balances");
    revalidatePath("/admin");
    return { ran };
  }

  const year = Number(formData.get("year"));
  const month = Number(formData.get("month"));
  if (!year || !month || month < 1 || month > 12) return { error: "Choose a month to accrue." };

  const result = runMonthlyAccrual(year, month, admin.id);

  revalidatePath("/admin/balances");
  revalidatePath("/admin");
  return { ran: [result] };
}
