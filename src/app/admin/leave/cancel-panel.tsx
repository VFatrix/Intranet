"use client";

import { useActionState, useState } from "react";
import { decideLeave } from "@/app/admin/leave/actions";
import { Alert } from "@/components/ui";

export function CancelPanel({
  requestId,
  name,
}: {
  requestId: number;
  name: string;
}) {
  const [state, action, pending] = useActionState(
    decideLeave,
    {} as { error?: string },
  );

  const [confirmed, setConfirmed] = useState(false);

  return (
    <form action={action} className="card p-4">
      <input type="hidden" name="id" value={requestId} />
      <input type="hidden" name="decision" value="cancel" />

      <h2 className="text-sm font-semibold text-ink-800">
        Cancel approved leave
      </h2>

      <p className="mt-2 text-sm text-ink-600">
        Cancelling this approved request will reverse its leave
        deduction and restore the applicable attendance records
        where the original data can be safely restored.
      </p>

      <p className="mt-2 text-xs text-ink-500">
        Employee: {name}
      </p>

      {state.error ? (
        <div className="mt-3">
          <Alert tone="error">{state.error}</Alert>
        </div>
      ) : null}

      <label className="mt-4 flex items-start gap-2 text-sm text-ink-700">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          disabled={pending}
          className="mt-1"
        />

        <span>
          I confirm that this approved leave request should
          be cancelled.
        </span>
      </label>

      <button
        type="submit"
        disabled={!confirmed || pending}
        className="btn-danger mt-4 w-full !py-3"
      >
        {pending ? "Cancelling..." : "Cancel approved leave"}
      </button>
    </form>
  );
}