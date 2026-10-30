"use client";

import { useActionState } from "react";
import { changePassword } from "./actions";
import { Alert } from "@/components/ui";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePassword, {} as { error?: string; ok?: boolean });

  if (state.ok) {
    return (
      <Alert tone="success">
        Your password has been changed. You have been signed out everywhere else — sign in again on your other devices.
      </Alert>
    );
  }

  return (
    <form action={action} className="space-y-4">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <div>
        <label htmlFor="current" className="label">
          Current password
        </label>
        <input id="current" name="current" type="password" required autoComplete="current-password" className="field" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="next" className="label">
            New password
          </label>
          <input id="next" name="next" type="password" required autoComplete="new-password" minLength={8} className="field" />
        </div>
        <div>
          <label htmlFor="confirm" className="label">
            Confirm new password
          </label>
          <input id="confirm" name="confirm" type="password" required autoComplete="new-password" className="field" />
        </div>
      </div>

      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}
