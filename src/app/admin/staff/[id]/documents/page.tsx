import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import { userById } from "@/lib/users";
import { CATEGORY_LABELS, documentsFor, formatBytes } from "@/lib/documents";
import { formatDateTime, MONTH_NAMES } from "@/lib/dates";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { FileDocumentForm } from "./file-form";
import { removeDocument } from "../../actions";

export const dynamic = "force-dynamic";

export default async function StaffDocumentsAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireManager();
  const { id } = await params;

  const person = userById(Number(id));
  if (!person) notFound();

  const docs = documentsFor(person.id);
  const name = `${person.first_name} ${person.last_name}`;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader
        title={`Documents — ${name}`}
        subtitle={`${person.employee_number} · ${docs.length} on file`}
        action={
          <Link href={`/admin/staff/${person.id}`} className="btn-secondary">
            Back to record
          </Link>
        }
      />

      <FileDocumentForm userId={person.id} name={person.first_name} />

      <Card title={`On file (${docs.length})`} padded={false}>
        {docs.length === 0 ? (
          <EmptyState title="Nothing filed yet" />
        ) : (
          <ul className="divide-y divide-ink-100">
            {docs.map((doc) => (
              <li key={doc.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink-800">{doc.title}</p>
                    <p className="mt-0.5 text-xs text-ink-500">
                      {CATEGORY_LABELS[doc.category]}
                      {doc.period_year && doc.period_month
                        ? ` · ${MONTH_NAMES[doc.period_month - 1]} ${doc.period_year}`
                        : ""}{" "}
                      · {formatBytes(doc.size_bytes)} · filed {formatDateTime(doc.uploaded_at)}
                      {doc.uploaded_by_name ? ` by ${doc.uploaded_by_name}` : ""}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {doc.staff_visible === 0 ? (
                        <span className="chip bg-ink-200 text-ink-700">Back office only</span>
                      ) : null}
                      {doc.requires_acknowledgement === 1 ? (
                        doc.acknowledged_at ? (
                          <span className="chip bg-emerald-100 text-emerald-800">
                            Acknowledged {formatDateTime(doc.acknowledged_at)}
                          </span>
                        ) : (
                          <span className="chip bg-amber-100 text-amber-800">Awaiting acknowledgement</span>
                        )
                      ) : null}
                      {doc.valid_until ? (
                        <span className="chip bg-ink-100 text-ink-700">Valid until {doc.valid_until}</span>
                      ) : null}
                    </div>
                    {doc.notes ? <p className="mt-1.5 whitespace-pre-wrap text-xs text-ink-600">{doc.notes}</p> : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <a
                      href={`/api/documents/${doc.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary !px-3 !py-1.5 !text-xs"
                    >
                      <IconDownload className="h-3.5 w-3.5" />
                      Open
                    </a>
                    {viewer.role === "ADMIN" ? (
                      <form action={removeDocument}>
                        <input type="hidden" name="documentId" value={doc.id} />
                        <input type="hidden" name="userId" value={person.id} />
                        <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">
                          Delete
                        </button>
                      </form>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
