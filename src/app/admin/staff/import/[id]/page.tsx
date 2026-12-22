import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { previewImport } from "@/lib/staff-import";
import { formatDateTime } from "@/lib/dates";
import { Alert, Card, PageHeader, StatTile } from "@/components/ui";
import { ApplyPanel } from "./apply-panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review import · Avemel" };

export default async function ImportPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;

  const batch = db().prepare(`SELECT * FROM staff_import_batches WHERE id = ?`).get(Number(id)) as
    | {
        id: number; filename: string; uploaded_at: string; row_count: number;
        payload: string; status: string; summary: string;
      }
    | undefined;

  if (!batch) notFound();

  const rows = JSON.parse(batch.payload) as Record<string, string>[];
  const preview = previewImport(rows);

  const creates = preview.rows.filter((r) => r.action === "CREATE");
  const updates = preview.rows.filter((r) => r.action === "UPDATE");
  const skips = preview.rows.filter((r) => r.action === "SKIP");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Review this import"
        subtitle={`${batch.filename} · uploaded ${formatDateTime(batch.uploaded_at)} · ${batch.row_count} rows`}
        action={
          <Link href="/admin/staff/import" className="btn-secondary">
            Back
          </Link>
        }
      />

      {batch.status !== "PENDING" ? (
        <Alert tone={batch.status === "APPLIED" ? "success" : "info"}>
          This upload has already been {batch.status.toLowerCase()}.{batch.summary ? ` ${batch.summary}.` : ""} The
          comparison below is against the records as they stand now.
          {batch.status === "APPLIED" ? " If a temporary password was lost, reset it from the employee’s staff record." : null}
        </Alert>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="New employees" value={preview.creates} tone={preview.creates > 0 ? "brand" : "default"} />
        <StatTile label="Records changed" value={preview.updates} tone={preview.updates > 0 ? "warn" : "default"} />
        <StatTile label="Unchanged" value={preview.unchanged} />
        <StatTile label="Cannot import" value={preview.skipped} tone={preview.skipped > 0 ? "bad" : "good"} />
      </div>

      {skips.length > 0 ? (
        <Card title={`Rows that cannot be imported (${skips.length})`} padded={false}>
          <p className="border-b border-ink-100 px-4 py-3 text-sm text-ink-600">
            These are left out. Everything else can still go ahead — fix these in the spreadsheet and upload again.
          </p>
          <ul className="divide-y divide-ink-100">
            {skips.map((r) => (
              <li key={r.line} className="px-4 py-3">
                <p className="text-sm font-medium text-ink-900">
                  Line {r.line} · {r.employeeNumber} {r.name !== "—" ? r.name : ""}
                </p>
                <p className="mt-0.5 text-sm text-red-700">{r.reason}</p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {creates.length > 0 ? (
        <Card title={`New employees to be created (${creates.length})`} padded={false}>
          <ul className="divide-y divide-ink-100">
            {creates.map((r) => (
              <li key={r.line} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="text-sm font-medium text-ink-900">{r.name}</span>
                <span className="text-xs text-ink-500">{r.employeeNumber}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {updates.length > 0 ? (
        <Card title={`Existing records that would change (${updates.length})`} padded={false}>
          <ul className="divide-y divide-ink-100">
            {updates.map((r) => (
              <li key={r.line} className="px-4 py-3">
                <p className="text-sm font-medium text-ink-900">
                  {r.name} <span className="font-normal text-ink-400">{r.employeeNumber}</span>
                </p>
                <ul className="mt-1.5 space-y-1">
                  {r.changes.map((c) => (
                    <li key={c.field} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                      <span className="w-32 shrink-0 text-ink-500">{c.field}</span>
                      <span className="text-ink-500 line-through">{c.from}</span>
                      <span className="text-ink-400">→</span>
                      <span className="font-semibold text-ink-900">{c.to}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {preview.unchanged > 0 && preview.creates === 0 && preview.updates === 0 ? (
        <Alert tone="info">
          Every row in this file already matches what is on record. There is nothing to apply.
        </Alert>
      ) : null}

      <ApplyPanel
        key={batch.id}
        batchId={batch.id}
        canApply={batch.status === "PENDING"}
        creates={preview.creates}
        updates={preview.updates}
        skipped={preview.skipped}
      />
    </div>
  );
}
