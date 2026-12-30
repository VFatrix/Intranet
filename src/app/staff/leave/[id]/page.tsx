import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { leaveRequestById, leaveType } from "@/lib/leave";
import { documentsForLeaveRequest, formatBytes } from "@/lib/documents";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { withdrawLeaveRequest } from "../actions";
import { AttachDocument } from "./attach";

export const dynamic = "force-dynamic";

export default async function LeaveDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ submitted?: string; attachmentWarning?: string }>;
}) {
  const user = await requireUser();
  const { id } = await params;
  const { submitted, attachmentWarning } = await searchParams;

  const request = leaveRequestById(Number(id));
  if (!request || request.user_id !== user.id) notFound();

  const type = leaveType(request.leave_type_id);
  const attachments = documentsForLeaveRequest(request.id, user);
  const canWithdraw = request.status === "PENDING" || (request.status === "APPROVED" && request.start_date > new Date().toISOString().slice(0, 10));

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader
        title={request.leave_type_name}
        subtitle={`${request.reference} · applied ${formatDateTime(request.created_at)}`}
        action={<Badge value={request.status} />}
      />

      {submitted ? (
        <Alert tone="success">
          Your application has been submitted. Your manager will see it straight away, and you will see the outcome here.
        </Alert>
      ) : null}

      {attachmentWarning ? (
        <Alert tone="warn">Your leave request was submitted, but one or more supporting files could not be saved. Contact your manager to confirm the evidence before approval.</Alert>
      ) : null}

      {request.status === "APPROVED" ? (
        <Alert tone="success">
          Approved by {request.decided_by_name} on {formatDate(request.decided_at?.slice(0, 10))}.
          {request.decision_note ? ` “${request.decision_note}”` : ""}
        </Alert>
      ) : null}

      {request.status === "DECLINED" ? (
        <Alert tone="error">
          Declined by {request.decided_by_name} on {formatDate(request.decided_at?.slice(0, 10))}.
          {request.decision_note ? ` “${request.decision_note}”` : ""}
        </Alert>
      ) : null}

      {request.status === "PENDING" && type?.requires_document === 1 && attachments.length === 0 ? (
        <Alert tone="warn">
          This request still needs supporting documentation before it can be approved. Attach it below.
        </Alert>
      ) : null}

      <Card title="The request">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <Field label="Dates">
            {formatDate(request.start_date)} – {formatDate(request.end_date)}
          </Field>
          <Field label="Working days">
            {request.working_days}
            {request.half_day_start || request.half_day_end ? " (includes a half day)" : ""}
          </Field>
          <Field label="Reason" wide>
            {request.reason}
          </Field>
          {request.handover_notes ? (
            <Field label="Handover arrangements" wide>
              {request.handover_notes}
            </Field>
          ) : null}
          {request.contact_number ? <Field label="Contact while away">{request.contact_number}</Field> : null}
        </dl>
      </Card>

      <Card title="Supporting documents" padded={false}>
        {attachments.length > 0 ? (
          <ul className="divide-y divide-ink-100">
            {attachments.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink-800">{doc.original_name}</p>
                  <p className="text-xs text-ink-500">
                    {formatBytes(doc.size_bytes)} · uploaded {formatDateTime(doc.uploaded_at)}
                  </p>
                </div>
                <a href={`/api/documents/${doc.id}`} className="btn-secondary !px-3 !py-1.5 !text-xs" target="_blank" rel="noreferrer">
                  <IconDownload className="h-3.5 w-3.5" />
                  Open
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-4 text-sm text-ink-500">Nothing attached to this request.</p>
        )}

        {request.status === "PENDING" ? (
          <div className="border-t border-ink-100 p-4">
            <AttachDocument requestId={request.id} />
          </div>
        ) : null}
      </Card>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Link href="/staff/leave" className="btn-secondary justify-center">
          Back to my leave
        </Link>

        {canWithdraw ? (
          <form action={withdrawLeaveRequest}>
            <input type="hidden" name="id" value={request.id} />
            <button type="submit" className="btn-danger w-full sm:w-auto">
              Withdraw this request
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-sm text-ink-800">{children}</dd>
    </div>
  );
}
