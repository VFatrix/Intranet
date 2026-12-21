"use client";

import { useActionState, useEffect, useState } from "react";
import { markRemainingAbsent } from "./actions";
import { isCurrentBulkAbsenceFeedback, type BulkAbsenceActionState } from "./bulk-absence-feedback";

export function BulkAbsenceForm({ workDate, userIds, actorId }: { workDate: string; userIds: number[]; actorId: number }) {
  const [navigationVersion, setNavigationVersion] = useState(0);

  useEffect(() => {
    setNavigationVersion((version) => version + 1);
    const resetFeedback = () => setNavigationVersion((version) => version + 1);
    window.addEventListener("popstate", resetFeedback);
    window.addEventListener("pageshow", resetFeedback);
    return () => {
      window.removeEventListener("popstate", resetFeedback);
      window.removeEventListener("pageshow", resetFeedback);
    };
  }, []);

  return (
    <BulkAbsenceActionForm
      key={`${workDate}:${actorId}:${navigationVersion}`}
      workDate={workDate}
      userIds={userIds}
      actorId={actorId}
      contextVersion={navigationVersion}
    />
  );
}

function BulkAbsenceActionForm({
  workDate,
  userIds,
  actorId,
  contextVersion,
}: {
  workDate: string;
  userIds: number[];
  actorId: number;
  contextVersion: number;
}) {
  const initialState: BulkAbsenceActionState = { kind: "idle" };
  const [state, action, pending] = useActionState(markRemainingAbsent, initialState);
  const feedback = !pending && isCurrentBulkAbsenceFeedback(state, { workDate, actorId, contextVersion })
    ? state
    : null;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <form action={action}>
        <input type="hidden" name="workDate" value={workDate} />
        <input type="hidden" name="userIds" value={userIds.join(",")} />
        <input type="hidden" name="contextVersion" value={contextVersion} />
        <button type="submit" disabled={pending} className="btn-secondary !px-3 !py-1.5 !text-xs">
          {pending ? "Marking…" : "Mark all absent"}
        </button>
      </form>
      {feedback?.kind === "complete" ? (
        <p role="status" aria-live="polite" className="text-right text-xs text-ink-600">
          {feedback.updated > 0
            ? `Marked ${feedback.updated} absent. Skipped ${feedback.skipped} already marked or no longer eligible.`
            : `No attendance rows changed. Skipped ${feedback.skipped} already marked or no longer eligible.`}
        </p>
      ) : null}
      {feedback?.kind === "error" ? (
        <p role="alert" className="text-right text-xs text-red-700">
          {feedback.message}
        </p>
      ) : null}
    </div>
  );
}
