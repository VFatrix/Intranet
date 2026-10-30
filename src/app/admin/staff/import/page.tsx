import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { IMPORT_COLUMNS, REQUIRED_COLUMNS } from "@/lib/staff-import";
import { formatDateTime } from "@/lib/dates";
import { Badge, Card, EmptyState, PageHeader, TableScroll, Td, Th } from "@/components/ui";
import { UploadForm } from "./upload-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Import staff · Avemel" };

export default async function StaffImportPage() {
  await requireAdmin();

  const batches = db()
    .prepare(
      `SELECT b.*, u.first_name || ' ' || u.last_name AS uploaded_by_name
       FROM staff_import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
       ORDER BY b.uploaded_at DESC LIMIT 25`,
    )
    .all() as {
    id: number; filename: string; uploaded_at: string; row_count: number;
    status: string; summary: string; uploaded_by_name: string | null;
  }[];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Import staff"
        subtitle="Load a spreadsheet of staff into the app. Nothing is written until you have seen exactly what it would change."
        action={
          <Link href="/admin/staff" className="btn-secondary">
            Back to directory
          </Link>
        }
      />

      <UploadForm />

      <Card title="What the file should contain">
        <p className="text-sm text-ink-600">
          One row per employee, with a header row naming the columns. Only two columns are required —{" "}
          {REQUIRED_COLUMNS.map((c) => (
            <code key={c} className="mx-0.5 rounded bg-ink-100 px-1 py-0.5 font-mono text-xs">
              {c}
            </code>
          ))}
          — and everything else is optional.
        </p>

        <p className="mt-3 text-sm text-ink-600">
          <strong className="text-ink-800">A blank cell leaves the existing value alone</strong> rather than wiping it,
          so a file with only the columns you want to change is a safe way to update in bulk. Matching is on employee
          number, so re-uploading updates people in place and never touches their attendance, leave, documents or
          password.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {IMPORT_COLUMNS.map((c) => (
            <code
              key={c}
              className={`rounded px-1.5 py-1 font-mono text-xs ${
                (REQUIRED_COLUMNS as readonly string[]).includes(c)
                  ? "bg-brand-100 font-semibold text-brand-800"
                  : "bg-ink-100 text-ink-600"
              }`}
            >
              {c}
            </code>
          ))}
        </div>

        <div className="mt-4 space-y-1.5 rounded-lg bg-ink-100 px-3.5 py-3 text-xs text-ink-600">
          <p>
            <strong className="text-ink-800">Dates</strong> must be written as yyyy-mm-dd, for example 2026-03-15.
          </p>
          <p>
            <strong className="text-ink-800">work_days_per_week</strong> is 5 or 6. Blank means five.
          </p>
          <p>
            <strong className="text-ink-800">Ordinary hours</strong> left blank follow from the working week — 9 a day
            over five days, 8 over six — capped at 45 a week.
          </p>
          <p>
            <strong className="text-ink-800">No company email?</strong> Leave it blank. They will sign in with their
            employee number instead.
          </p>
        </div>
      </Card>

      <Card title="Previous uploads" padded={false}>
        {batches.length === 0 ? (
          <EmptyState title="Nothing uploaded yet" />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>File</Th>
                  <Th>Uploaded</Th>
                  <Th>By</Th>
                  <Th className="text-right">Rows</Th>
                  <Th>Status</Th>
                  <Th>Outcome</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-ink-50">
                    <Td className="font-medium text-ink-900">{b.filename}</Td>
                    <Td className="whitespace-nowrap text-ink-500">{formatDateTime(b.uploaded_at)}</Td>
                    <Td className="text-ink-500">{b.uploaded_by_name ?? "—"}</Td>
                    <Td className="text-right tabular-nums">{b.row_count}</Td>
                    <Td>
                      <Badge
                        value={b.status === "APPLIED" ? "APPROVED" : b.status === "PENDING" ? "PENDING" : "CANCELLED"}
                        label={b.status.toLowerCase()}
                      />
                    </Td>
                    <Td className="text-ink-500">{b.summary || "—"}</Td>
                    <Td className="text-right">
                      {b.status === "PENDING" ? (
                        <Link
                          href={`/admin/staff/import/${b.id}`}
                          className="text-xs font-semibold text-brand-700 hover:underline"
                        >
                          Review
                        </Link>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>
    </div>
  );
}
