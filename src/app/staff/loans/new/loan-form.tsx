"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { submitLoanRequest, type LoanFormState } from "../actions";
import { Alert, ErrorList } from "@/components/ui";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full !py-3 sm:w-auto" disabled={pending}>
      {pending ? "Sending…" : "Send request to management"}
    </button>
  );
}

export function LoanRequestForm({
  basicSalary,
  existingMonthly,
  ceilingPct,
}: {
  basicSalary: number;
  existingMonthly: number;
  ceilingPct: number;
}) {
  const [state, action] = useActionState(submitLoanRequest, { errors: [] } as LoanFormState);
  const [kind, setKind] = useState<"LOAN" | "SALARY_ADVANCE">("LOAN");
  const [amount, setAmount] = useState(state.values?.amount ?? "");
  const [months, setMonths] = useState(state.values?.months ?? "6");

  const term = kind === "SALARY_ADVANCE" ? 1 : Math.max(1, Number(months) || 1);
  const value = Number(amount) || 0;

  const instalment = useMemo(() => (value > 0 ? Math.round((value / term) * 100) / 100 : 0), [value, term]);
  const ceiling = Math.round(basicSalary * ceilingPct * 100) / 100;
  const combined = Math.round((existingMonthly + instalment) * 100) / 100;
  const overCeiling = basicSalary > 0 && combined > ceiling;

  const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <form action={action} className="space-y-5">
      <ErrorList errors={state.errors} />

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">1. What are you asking for?</h2>

        <div className="grid gap-2 sm:grid-cols-2">
          {[
            {
              value: "LOAN" as const,
              title: "Staff loan",
              detail: "A larger amount, repaid over several months by payroll deduction.",
            },
            {
              value: "SALARY_ADVANCE" as const,
              title: "Salary advance",
              detail: "An amount against pay you have already earned, recovered from your next payslip.",
            },
          ].map((option) => (
            <label
              key={option.value}
              className={`cursor-pointer rounded-lg border p-3 transition ${
                kind === option.value ? "border-brand-500 bg-brand-50" : "border-ink-200 hover:bg-ink-50"
              }`}
            >
              <span className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="kind"
                  value={option.value}
                  checked={kind === option.value}
                  onChange={() => setKind(option.value)}
                  className="mt-0.5 h-4 w-4 accent-brand-700"
                />
                <span>
                  <span className="block text-sm font-semibold text-ink-900">{option.title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{option.detail}</span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">2. How much, and over how long?</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="amount" className="label">
              Amount needed
            </label>
            <input
              id="amount"
              name="amount"
              type="number"
              min="1"
              max="1000000"
              step="0.01"
              required
              className="field"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>

          <div>
            <label htmlFor="months" className="label">
              Repaid over
            </label>
            <select
              id="months"
              name="months"
              className="field"
              value={term}
              disabled={kind === "SALARY_ADVANCE"}
              onChange={(e) => setMonths(e.target.value)}
            >
              {[1, 2, 3, 4, 5, 6, 9, 12, 18, 24].map((m) => (
                <option key={m} value={m}>
                  {m} month{m === 1 ? "" : "s"}
                </option>
              ))}
           </select>

{kind === "SALARY_ADVANCE" ? (
  <input type="hidden" name="months" value="1" />
) : null}

{kind === "SALARY_ADVANCE" ? (
              <p className="mt-1 text-xs text-ink-500">An advance is recovered in full from your next payslip.</p>
            ) : null}
          </div>
        </div>

        {value > 0 ? (
          <div className={`mt-4 rounded-lg px-3.5 py-3 ${overCeiling ? "bg-amber-50" : "bg-ink-100"}`}>
            <p className="text-sm text-ink-700">
              That is about <strong className="text-ink-900">{money(instalment)}</strong> a month for {term} month
              {term === 1 ? "" : "s"}.
            </p>
            {basicSalary > 0 ? (
              <p className={`mt-1 text-sm ${overCeiling ? "font-semibold text-amber-800" : "text-ink-600"}`}>
                {existingMonthly > 0 ? `With your existing ${money(existingMonthly)} of deductions, that is ` : "That is "}
                {money(combined)} a month against a limit of {money(ceiling)}.
                {overCeiling ? " Management may reduce the amount or extend the term." : ""}
              </p>
            ) : null}
            <p className="mt-1 text-xs text-ink-500">
              Final terms, including any interest, are set by management when they approve the request.
            </p>
          </div>
        ) : null}
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">3. Reason</h2>

        <label htmlFor="reason" className="label">
          Why do you need it?
        </label>
        <textarea
          id="reason"
          name="reason"
          rows={4}
          required
          defaultValue={state.values?.reason}
          className="field"
          placeholder="Management use this to decide, so be specific."
        />

        <label htmlFor="supporting" className="label mt-4">
          Supporting document (optional)
        </label>
        <input
          id="supporting"
          type="file"
          name="supporting"
          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.webp"
          className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-4 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
        />
        <p className="mt-1 text-xs text-ink-500">A quote, invoice or account statement supporting the request.</p>
      </section>

      <section className="card p-4">
        <Alert tone="info">
          If approved, you will be asked to sign an acknowledgement of debt, and the instalments will be deducted from
          your salary on the dates shown in your repayment schedule.
        </Alert>

        <label className="mt-3 flex items-start gap-3">
         <input
  type="checkbox"
  name="declaration"
  required
  className="mt-0.5 h-4 w-4 accent-brand-700"
/> <span className="text-sm leading-relaxed text-ink-700">
            I confirm the information above is correct, and I authorise Avemel to recover the approved amount from my
            salary in accordance with the repayment schedule.
          </span>
        </label>
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href="/staff/loans" className="btn-secondary justify-center">
          Cancel
        </Link>
        <Submit />
      </div>
    </form>
  );
}
