"use client";

import { useActionState } from "react";
import { adjustLeaveBalance, resetStaffPassword, type StaffFormState } from "../actions";
import { Alert, Card } from "@/components/ui";

export function BalanceAdjuster({
  userId,
  types,
}: {
  userId: number;
  types: { id: number; name: string; balance: number }[];
}) {
  const [state, action, pending] = useActionState(adjustLeaveBalance, {} as { error?: string; ok?: string });

  return (
    <Card title="Adjust a leave balance">
      <p className="mb-3 text-sm text-ink-600">
        Corrects a balance by hand — leave brought over from a previous system, days bought back, or an error being put
        right. The adjustment and your reason are written to the employee&rsquo;s leave ledger.
      </p>

      <form action={action} className="space-y-3">
        <input type="hidden" name="userId" value={userId} />

        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="leaveTypeId" className="label">
              Leave type
            </label>
            <select id="leaveTypeId" name="leaveTypeId" className="field">
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (currently {t.balance})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="days" className="label">
              Days to add or take away
            </label>
            <input
              id="days"
              name="days"
              type="number"
              step="0.5"
              required
              className="field"
              placeholder="e.g. 2.5 or -1"
            />
          </div>
        </div>

        <div>
          <label htmlFor="reason" className="label">
            Reason
          </label>
          <input id="reason" name="reason" required className="field" placeholder="Why the balance is being changed" />
        </div>

        <button type="submit" className="btn-secondary w-full sm:w-auto" disabled={pending}>
          {pending ? "Saving…" : "Apply the adjustment"}
        </button>
      </form>
    </Card>
  );
}

export function PasswordReset({
  userId,
}: {
  userId: number;
}) {
  const [state, action, pending] = useActionState(resetStaffPassword, { errors: [] } as StaffFormState);

  return (
    <Card title="Reset password">
      <p className="mb-3 text-sm text-ink-600">A reset issues a secure temporary password. The employee must choose a new password at next sign-in.</p>

      {state.temporaryPassword ? (
        <Alert tone="success">
          Temporary password:{" "}
          <code className="rounded bg-white/70 px-1.5 py-0.5 font-mono font-bold">{state.temporaryPassword}</code>
          {" — "}hand it over in person.
        </Alert>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <form action={action}>
          <input type="hidden" name="id" value={userId} />
          <button type="submit" className="btn-secondary" disabled={pending}>
            Reset password
          </button>
        </form>
      </div>
    </Card>
  );
}
