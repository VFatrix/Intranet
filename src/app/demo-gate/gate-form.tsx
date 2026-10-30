"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { unlock } from "./actions";
import { Alert } from "@/components/ui";

export function GateForm({ next }: { next: string }) {
  const [state, action] = useActionState(unlock, {} as { error?: string });

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <div>
        <label htmlFor="passcode" className="label">Passcode</label>
        <input
          id="passcode"
          name="passcode"
          type="password"
          autoComplete="off"
          autoFocus
          required
          className="field"
        />
      </div>

      <Unlock />
    </form>
  );
}

function Unlock() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full justify-center !py-3" disabled={pending}>
      {pending ? "Checking…" : "Show me the demonstration"}
    </button>
  );
}
