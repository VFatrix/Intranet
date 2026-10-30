"use client";

import { useActionState, useMemo, useState } from "react";
import { decideLoan } from "../actions";
import { Alert } from "@/components/ui";
import { IconCheck, IconX } from "@/components/icons";

export function LoanDecisionPanel({
  loanId,
  defaultAmount,
  defaultMonths,
  kind,
}: {
  loanId: number;
  defaultAmount: number;
  defaultMonths: number;
  kind: "LOAN" | "SALARY_ADVANCE";
}) {
  const [state, action, pending] = useActionState(decideLoan, {} as { error?: string });
  const [amount, setAmount] = useState(String(defaultAmount));
  const [months, setMonths] = useState(String(kind === "SALARY_ADVANCE" ? 1 : defaultMonths));
  const [rate, setRate] = useState("0");

  // Mirrors the flat-rate maths on the server so the terms are visible first.
  const quote = useMemo(() => {
    const principal = Number(amount) || 0;
    const term = Math.max(1, Number(months) || 1);
    const interest = Math.round(principal * ((Number(rate) || 0) / 100) * (term / 12) * 100) / 100;
    const total = Math.round((principal + interest) * 100) / 100;
    return { term, interest, total, instalment: Math.round((total / term) * 100) / 100 };
  }, [amount, months, rate]);

  const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <form action={action} className="card p-4">
      <input type="hidden" name="id" value={loanId} />

      <h2 className="text-sm font-semibold text-ink-800">Decide this request</h2>
      <p className="mt-1 text-xs text-ink-500">
        Approving writes the full repayment schedule, so every deduction and its date is fixed from the start. You can
        approve a different amount or term from the one requested.
      </p>

      {state.error ? (
        <div className="mt-3">
          <Alert tone="error">{state.error}</Alert>
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="amount" className="label">
            Amount to approve
          </label>
          <input
            id="amount"
            name="amount"
            type="number"
            min="1"
            step="0.01"
            required
            className="field"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="months" className="label">
            Repaid over
          </label>
          <select id="months" name="months" className="field" value={months} onChange={(e) => setMonths(e.target.value)}>
            {[1, 2, 3, 4, 5, 6, 9, 12, 18, 24, 36].map((m) => (
              <option key={m} value={m}>
                {m} month{m === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="interestRate" className="label">
            Interest (% a year)
          </label>
          <input
            id="interestRate"
            name="interestRate"
            type="number"
            min="0"
            max="100"
            step="0.1"
            className="field"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="firstDeduction" className="label mt-4">
          First deduction date
        </label>
        <input id="firstDeduction" name="firstDeduction" type="date" className="field sm:w-56" />
        <p className="mt-1 text-xs text-ink-500">
          Leave blank to start on the last day of next month. Deductions then fall on the last day of each month.
        </p>
      </div>

      {Number(amount) > 0 ? (
        <div className="mt-4 rounded-lg bg-ink-100 px-3.5 py-3 text-sm text-ink-700">
          <strong className="text-ink-900">{money(quote.instalment)}</strong> a month for {quote.term} month
          {quote.term === 1 ? "" : "s"} — {money(quote.total)} in total
          {quote.interest > 0 ? `, including ${money(quote.interest)} of interest` : ", interest free"}.
        </div>
      ) : null}

      <label htmlFor="note" className="label mt-4">
        Note to the employee
      </label>
      <textarea
        id="note"
        name="note"
        rows={3}
        className="field"
        placeholder="Optional when approving. Required when declining, so they know why."
      />

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button type="submit" name="decision" value="approve" disabled={pending} className="btn-primary flex-1 !py-3">
          <IconCheck className="h-4 w-4" />
          {pending ? "Saving…" : "Approve on these terms"}
        </button>
        <button type="submit" name="decision" value="decline" disabled={pending} className="btn-danger flex-1 !py-3">
          <IconX className="h-4 w-4" />
          Decline
        </button>
      </div>
    </form>
  );
}
