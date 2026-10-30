import { requireUser } from "@/lib/auth";
import { CATEGORY_LABELS, documentsFor, formatBytes, pendingAcknowledgements } from "@/lib/documents";
import { formatDate, formatDateTime, MONTH_NAMES } from "@/lib/dates";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui";
import { IconAlert, IconDownload } from "@/components/icons";
import { AcknowledgeForm, UploadOwnDocument } from "./forms";
import type { StaffDocument } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "My documents · Avemel" };

export default async function StaffDocumentsPage() {
  const user = await requireUser();
  const all = documentsFor(user.id, { staffView: true });
  const toSign = pendingAcknowledgements(user.id);

  const payslips = all.filter((d) => d.category === "PAYSLIP");
  const employment = all.filter((d) => d.category === "CONTRACT" || d.category === "EMPLOYMENT_LETTER");
  const hrForms = all.filter((d) => ["WARNING_LETTER", "AOD", "POLICY", "DISCIPLINARY"].includes(d.category));
  const other = all.filter(
    (d) => !["PAYSLIP", "CONTRACT", "EMPLOYMENT_LETTER", "WARNING_LETTER", "AOD", "POLICY", "DISCIPLINARY"].includes(d.category),
  );

  const payslipYears = [...new Set(payslips.map((p) => p.period_year ?? 0))].sort((a, b) => b - a);

  return (
    <div className="space-y-5">
      <PageHeader
        title="My documents"
        subtitle="Your contract, letters, payslips and anything HR has filed against your name."
      />

      {toSign.length > 0 ? (
        <Card title={`Waiting for your acknowledgement (${toSign.length})`}>
          <Alert tone="warn">
            <span className="flex items-start gap-2">
              <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Read each document and confirm you have seen it. HR can see who has signed and who has not.</span>
            </span>
          </Alert>
          <div className="mt-4 space-y-4">
            {toSign.map((doc) => (
              <AcknowledgeForm
                key={doc.id}
                id={doc.id}
                title={doc.title}
                category={CATEGORY_LABELS[doc.category]}
                notes={doc.notes}
                uploadedAt={formatDateTime(doc.uploaded_at)}
              />
            ))}
          </div>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Employment documents" padded={false}>
          <DocList docs={employment} empty="Your contract and letter of employment will appear here once HR files them." />
        </Card>

        <Card title="HR records" padded={false}>
          <DocList
            docs={hrForms}
            empty="Nothing on file. Warning letters, acknowledgements of debt and signed policies appear here."
          />
        </Card>
      </div>

      <Card title="Payslips" padded={false}>
        {payslips.length === 0 ? (
          <EmptyState title="No payslips yet" hint="Payroll files your payslip here each month." />
        ) : (
          <div className="divide-y divide-ink-100">
            {payslipYears.map((year) => (
              <div key={year} className="px-4 py-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">{year || "Undated"}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {payslips
                    .filter((p) => (p.period_year ?? 0) === year)
                    .sort((a, b) => (b.period_month ?? 0) - (a.period_month ?? 0))
                    .map((p) => (
                      <a
                        key={p.id}
                        href={`/api/documents/${p.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-2 rounded-lg border border-ink-200 px-3 py-2.5 text-sm font-medium text-ink-700 transition hover:border-brand-300 hover:bg-brand-50"
                      >
                        <IconDownload className="h-4 w-4 shrink-0 text-ink-400" />
                        <span className="truncate">
                          {p.period_month ? MONTH_NAMES[p.period_month - 1] : p.title}
                        </span>
                      </a>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Everything else" padded={false}>
        <DocList docs={other} empty="Nothing filed yet." />
      </Card>

      <Card title="Upload a document">
        <p className="mb-4 text-sm text-ink-600">
          Send HR a sick note, a completed leave form, a qualification or a copy of your ID. Contracts, payslips and HR
          records are filed by HR, not by you.
        </p>
        <UploadOwnDocument />
      </Card>
    </div>
  );
}

function DocList({ docs, empty }: { docs: (StaffDocument & { uploaded_by_name?: string | null })[]; empty: string }) {
  if (docs.length === 0) return <p className="px-4 py-5 text-sm text-ink-500">{empty}</p>;

  return (
    <ul className="divide-y divide-ink-100">
      {docs.map((doc) => (
        <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink-800">{doc.title}</p>
            <p className="mt-0.5 text-xs text-ink-500">
              {CATEGORY_LABELS[doc.category]} · {formatBytes(doc.size_bytes)} · {formatDate(doc.uploaded_at.slice(0, 10))}
              {doc.acknowledged_at ? ` · acknowledged ${formatDate(doc.acknowledged_at.slice(0, 10))}` : ""}
              {doc.valid_until ? ` · valid until ${formatDate(doc.valid_until)}` : ""}
            </p>
          </div>
          <a
            href={`/api/documents/${doc.id}`}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary shrink-0 !px-3 !py-1.5 !text-xs"
          >
            <IconDownload className="h-3.5 w-3.5" />
            Open
          </a>
        </li>
      ))}
    </ul>
  );
}
