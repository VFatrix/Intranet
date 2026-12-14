"use client";

import { useActionState } from "react";
import { reviewTakeOn, type TakeOnReviewState } from "@/app/admin/take-on/actions";
import { Alert, Card } from "@/components/ui";
import { IconCheck, IconX } from "@/components/icons";

export function TakeOnReview({
  userId,
  name,
  status,
  canDecide,
  canResetPassword,
}: {
  userId: number;
  name: string;
  status: string;
  canDecide: boolean;
  canResetPassword: boolean;
}) {
  const [state, action, pending] = useActionState(
    reviewTakeOn,
    {} as TakeOnReviewState,
  );

  if (state.ok) {
    return (
      <Alert tone="success">
        {state.ok}
        {state.temporaryPassword ? (
          <p className="mt-2">
            Temporary password to give {name} in person: <code className="font-mono font-bold">{state.temporaryPassword}</code>
            . They must change it at first sign-in.
          </p>
        ) : null}
      </Alert>
    );
  }

  if (!canDecide) {
    return (
      <Alert tone="info">
        {status === "VERIFIED"
          ? "This form has been checked and accepted. Reopening it is a matter for an administrator."
          : status === "NOT_STARTED"
            ? `${name} has not started their take-on form yet.`
            : `${name} is still filling this in — there is nothing to check until they submit it.`}
      </Alert>
    );
  }

  return (
    <Card title="Check this form">
      <form action={action} className="space-y-3">
        <input type="hidden" name="userId" value={userId} />

        {state.error ? <Alert tone="error">{state.error}</Alert> : null}

        <p className="text-sm text-ink-600">
          Check the identity number, the banking details and the next of kin against the documents attached. Verifying
          copies the date of birth, identity number, phone and next of kin onto {name}&rsquo;s staff record.
        </p>

        <textarea
          name="note"
          rows={2}
          className="field"
          placeholder="Optional when verifying. Required when sending it back, so they know what to fix."
        />
{canResetPassword ? (
  <label className="flex items-start gap-2.5">
    <input
      type="checkbox"
      name="setPassword"
      className="mt-0.5 h-4 w-4 accent-brand-700"
    />
    <span className="text-sm text-ink-700">
      Issue {name} a temporary password
      <span className="block text-xs text-ink-500">
        They are signed out everywhere and must choose
        a new password at next sign-in.
      </span>
    </span>
  </label>
) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" name="decision" value="verify" className="btn-primary flex-1" disabled={pending}>
            <IconCheck className="h-4 w-4" />
            {pending ? "Saving…" : "Verify"}
          </button>
          <button type="submit" name="decision" value="return" className="btn-secondary flex-1" disabled={pending}>
            <IconX className="h-4 w-4" />
            Send back for correction
          </button>
        </div>
      </form>
    </Card>
  );
}
