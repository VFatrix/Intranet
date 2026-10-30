"use client";

import { useActionState } from "react";
import { attachToLeaveRequest } from "../actions";
import { Alert } from "@/components/ui";

export function AttachDocument({ requestId }: { requestId: number }) {
  const [state, action, pending] = useActionState(attachToLeaveRequest, {} as { error?: string; ok?: boolean });

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={requestId} />

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">Uploaded and attached to this request.</Alert> : null}

      <label htmlFor="file" className="label">
        Attach a sick note or leave form
      </label>
      <input
        id="file"
        type="file"
        name="file"
        required
        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.webp"
        className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-4 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
      />
      <button type="submit" className="btn-secondary w-full" disabled={pending}>
        {pending ? "Uploading…" : "Upload"}
      </button>
    </form>
  );
}
