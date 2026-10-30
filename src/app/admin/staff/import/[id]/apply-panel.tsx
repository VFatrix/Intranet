"use client";

import Link from "next/link";
import { useActionState } from "react";
import { applyStaffImport, discardStaffImport, type ApplyState } from "../actions";
import { Alert, Card, TableScroll, Td, Th } from "@/components/ui";

export function ApplyPanel({
  batchId,
  creates,
  updates,
  skipped,
}: {
  batchId: number;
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
          {skipped > 0 ? `, ${skipped} left out` : ""}.
        </Alert>

        {state.created && state.created.length > 0 ? (
          <Card title={`Temporary passwords (${state.created.length})`} padded={false}>
            <div className="border-b border-ink-100 px-4 py-3">
              <Alert tone="warn">
                Anyone whose identity number was in the file signs in with it — that is their password, per company
                policy. The rest have a temporary password shown here once; copy it now and hand it over in person.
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
                        {c.passwordIsIdNumber ? (
                          <span className="text-sm text-ink-600">Their ID number</span>
                        ) : (
                          <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-sm font-bold">
                            {c.password}
                          </code>
                        )}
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
