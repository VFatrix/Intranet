"use client";

import Link from "next/link";
import { useActionState } from "react";
import { applyStaffImport, discardStaffImport, type ApplyState } from "../actions";
import { Alert, Card, TableScroll, Td, Th } from "@/components/ui";

export function ApplyPanel({
  batchId,
  canApply,
  creates,
  updates,
  skipped,
}: {
  batchId: number;
  canApply: boolean;
  creates: number;
  updates: number;
  skipped: number;
}) {
  const [state, action, pending] = useActionState(applyStaffImport, {} as ApplyState);

  if (state.created || state.updated !== undefined) {
    return (
      <div className="space-y-5">
        <Alert tone="success">
          Imported: {state.created?.length ?? 0} created, {state.updated ?? 0} updated
          {state.skipped?.length ? `, ${state.skipped.length} left out` : ""}.
        </Alert>

        {state.created && state.created.length > 0 ? (
          <Card title={`Temporary passwords (${state.created.length})`} padded={false}>
            <div className="border-b border-ink-100 px-4 py-3">
              <Alert tone="warn">
                Give the employee their sign-in identifier and temporary password in person. They must choose a new
                password at first sign-in. If a password is lost or disclosed, an administrator can reset it from the
                employee’s staff record.
              </Alert>
            </div>
            <TableScroll>
              <table className="w-full min-w-[520px]">
                <thead className="border-b border-ink-200 bg-ink-50">
                  <tr>
                    <Th>Employee</Th>
                    <Th>Signs in with</Th>
                    <Th>Temporary password</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {state.created.map((c) => (
                    <tr key={c.employeeNumber}>
                      <Td className="font-medium text-ink-900">
                        {c.name}
                        <span className="ml-1.5 text-xs text-ink-500">{c.employeeNumber}</span>
                      </Td>
                      <Td className="font-mono text-xs">{c.signInWith}</Td>
                      <Td>
                        <div>
                          <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-sm font-bold">
                            {c.password}
                          </code>
                          <p className="mt-1 text-xs text-ink-500">Must be changed on first sign-in.</p>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </Card>
        ) : null}

        <Link href="/admin/staff" className="btn-primary">
          Open the staff directory
        </Link>
      </div>
    );
  }

  if (!canApply) return state.error ? <Alert tone="error">{state.error}</Alert> : null;
  const nothingToDo = creates === 0 && updates === 0;

  return (
    <Card title="Apply this import">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <p className="text-sm text-ink-600">
        {nothingToDo
          ? "There is nothing to write. You can discard this upload."
          : `This will create ${creates} employee${creates === 1 ? "" : "s"} and change ${updates} existing record${
              updates === 1 ? "" : "s"
            }.${skipped > 0 ? ` ${skipped} row${skipped === 1 ? "" : "s"} will be left out.` : ""}`}
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <form action={action} className="flex-1">
          <input type="hidden" name="batchId" value={batchId} />
          <button type="submit" className="btn-primary w-full !py-3" disabled={pending || nothingToDo}>
            {pending ? "Importing…" : "Apply the import"}
          </button>
        </form>

        <form action={discardStaffImport}>
          <input type="hidden" name="batchId" value={batchId} />
          <button type="submit" className="btn-secondary w-full sm:w-auto">
            Discard
          </button>
        </form>
      </div>
    </Card>
  );
}
