export type BulkAbsenceActionState =
  | { kind: "idle" }
  | { kind: "complete"; workDate: string; actorId: number; contextVersion: number; updated: number; skipped: number }
  | { kind: "error"; workDate: string; actorId: number; contextVersion: number; message: string };

export type BulkAbsenceFeedbackState = Exclude<BulkAbsenceActionState, { kind: "idle" }>;

export function isCurrentBulkAbsenceFeedback(
  state: BulkAbsenceActionState,
  context: { workDate: string; actorId: number; contextVersion: number },
): state is BulkAbsenceFeedbackState {
  return state.kind !== "idle" &&
    state.workDate === context.workDate &&
    state.actorId === context.actorId &&
    state.contextVersion === context.contextVersion;
}
