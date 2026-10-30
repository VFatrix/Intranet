"use client";

import { useActionState, useState } from "react";
import { decideLeave } from "../actions";
import { Alert } from "@/components/ui";
import { IconCheck, IconX } from "@/components/icons";

export function DecisionPanel({ requestId, days, name }: { requestId: number; days: number; name: string }) {
  const [state, action, pending] = useActionState(decideLeave, {} as { error?: string });
  const [note, setNote] = useState("");

  return (
    <form action={action} className="card p-4">
      <input type="hidden" name="id" value={requestId} />

      <h2 className="text-sm font-semibold text-ink-800">Decide this request</h2>
      <p className="mt-1 text-xs text-ink-500">
        Approving deducts {days} day{days === 1 ? "" : "s"} from {name}&rsquo;s balance and marks the dates on the
        attendance register. Declining leaves the balance untouched.
      </p>

      {state.error ? (
        <div className="mt-3">
          <Alert tone="error">{state.error}</Alert>
        </div>
      ) : null}

      <label htmlFor="note" className="label mt-4">
        Note to the employee
      </label>
      <textarea
        id="note"
        name="note"
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="field"
        placeholder="Optional when approving. Required when declining, so they know why."
      />

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button
          type="submit"
          name="decision"
          value="approve"
          disabled={pending}
          className="btn-primary flex-1 !py-3"
        >
          <IconCheck className="h-4 w-4" />
          {pending ? "Saving…" : "Approve"}
        </button>
        <button
          type="submit"
          name="decision"
          value="decline"
          disabled={pending}
          className="btn-danger flex-1 !py-3"
        >
          <IconX className="h-4 w-4" />
          Decline
        </button>
      </div>
    </form>
  );
}
