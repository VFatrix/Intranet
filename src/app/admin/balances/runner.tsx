"use client";

import { useActionState, useState } from "react";
import { runAccrual, type AccrualState } from "./actions";
import { Alert, Card } from "@/components/ui";
import { MONTH_NAMES } from "@/lib/date-utils";

export function AccrualRunner({ outstanding }: { outstanding: string[] }) {
  const [state, action, pending] = useActionState(runAccrual, {} as AccrualState);
  const [expanded, setExpanded] = useState(false);

  const now = new Date();
  const years = [now.getFullYear(), now.getFullYear() - 1];

  return (
    <Card title="Monthly leave accrual">
      {outstanding.length > 0 ? (
        <Alert tone="warn">
          {outstanding.length} month{outstanding.length === 1 ? " has" : "s have"} never been accrued (
          {outstanding.slice(0, 6).join(", ")}
          {outstanding.length > 6 ? ", …" : ""}). Balances are behind until you catch up.
        </Alert>
      ) : (
        <Alert tone="success">Every month up to now has been accrued. Balances are current.</Alert>
      )}

      {state.error ? (
        <div className="mt-3">
          <Alert tone="error">{state.error}</Alert>
        </div>
      ) : null}

      {state.ran ? (
        <div className="mt-3 space-y-2">
          {state.ran.map((r) => (
            <Alert key={r.period} tone={r.created > 0 ? "success" : "info"}>
              <strong>{r.period}</strong> — {r.created} credited, {r.skipped} skipped
              {r.created === 0 && r.skipped > 0 ? " (already accrued, nothing changed)" : ""}
            </Alert>
          ))}
          {state.ran.some((r) => r.lines.length > 0) ? (
            <button onClick={() => setExpanded(!expanded)} className="text-xs font-semibold text-brand-700 hover:underline">
              {expanded ? "Hide" : "Show"} the detail
            </button>
          ) : null}
          {expanded ? (
            <div className="max-h-64 overflow-y-auto rounded-lg bg-ink-100 p-3 text-xs text-ink-700">
              {state.ran.flatMap((r) => r.lines).map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <form action={action} className="rounded-lg border border-ink-200 p-3">
          <input type="hidden" name="mode" value="single" />
          <p className="mb-2 text-sm font-semibold text-ink-800">Accrue one month</p>
          <div className="flex gap-2">
            <select name="month" defaultValue={now.getMonth() + 1} className="field !py-2">
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select name="year" defaultValue={now.getFullYear()} className="field !w-28 !py-2">
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-primary mt-3 w-full" disabled={pending}>
            {pending ? "Running…" : "Run accrual"}
          </button>
        </form>

        <form action={action} className="rounded-lg border border-ink-200 p-3">
          <input type="hidden" name="mode" value="catch-up" />
          <input type="hidden" name="periods" value={outstanding.join(",")} />
          <p className="mb-2 text-sm font-semibold text-ink-800">Catch up everything outstanding</p>
          <p className="text-xs text-ink-500">
            Runs every month that has never been accrued, oldest first. Months already done are left alone.
          </p>
          <button
            type="submit"
            className="btn-secondary mt-3 w-full"
            disabled={pending || outstanding.length === 0}
          >
            {outstanding.length === 0
              ? "Nothing outstanding"
              : pending
                ? "Running…"
                : `Catch up ${outstanding.length} month${outstanding.length === 1 ? "" : "s"}`}
          </button>
        </form>
      </div>
    </Card>
  );
}
