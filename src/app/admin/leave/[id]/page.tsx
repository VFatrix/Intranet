import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import { balanceFor, leaveRequestById, leaveRequests, leaveType } from "@/lib/leave";
import { documentsForLeaveRequest, formatBytes } from "@/lib/documents";
import { attendanceStats } from "@/lib/attendance";
import { userById } from "@/lib/users";
import { addDays, formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, PageHeader, StatTile } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { DecisionPanel } from "./decision";

export const dynamic = "force-dynamic";

export default async function AdminLeaveDetail({ params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  const { id } = await params;

  const request = leaveRequestById(Number(id));
  if (!request) notFound();

  const employee = userById(request.user_id);
  const type = leaveType(request.leave_type_id);
  const balance = balanceFor(request.user_id, request.leave_type_id);
  const canViewAttachments = manager.role === "ADMIN" || request.user_id === manager.id;
  const attachments = canViewAttachments ? documentsForLeaveRequest(request.id, manager) : [];
  const stats = attendanceStats(request.user_id, 90);

  // Anyone else off over the same dates — the clash check a manager needs.
  const overlapping = leaveRequests({ from: request.start_date, to: request.end_date }).filter(
    (r) => r.id !== request.id && r.status !== "DECLINED" && r.status !== "CANCELLED",
  );

  const needsDocument = type?.requires_document === 1 && (type.code !== "SICK" || request.working_days > 2);
  const isOwn = request.user_id === manager.id;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${request.first_name} ${request.last_name} — ${request.leave_type_name}`}
        subtitle={`${request.reference} · applied ${formatDateTime(request.created_at)}`}
        action={
          <div className="flex items-center gap-2">
            <Badge value={request.status} />
            <Link href="/admin/leave" className="btn-secondary">
              Back
            </Link>
          </div>
        }
      />

      {isOwn ? (
        <Alert tone="warn">
          This is your own leave request. Another manager has to decide it.
        </Alert>
      ) : null}

      {canViewAttachments && needsDocument && attachments.length === 0 ? (
        <Alert tone="warn">
          {type?.code === "SICK"
            ? "This is more than two consecutive days of sick leave and no medical certificate has been attached."
            : `${type?.name} requires supporting documentation, and none has been attached.`}
        </Alert>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="The request">
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Field label="Dates">
                {formatDate(request.start_date)} – {formatDate(request.end_date)}
              </Field>
              <Field label="Working days">
                <strong className="text-base">{request.working_days}</strong>
                {request.half_day_start || request.half_day_end ? " (includes a half day)" : ""}
              </Field>
              <Field label="Back at work">{formatDate(addDays(request.end_date, 1))}</Field>
              <Field label="Contact while away">{request.contact_number || "—"}</Field>
              <Field label="Reason" wide>
                {request.reason}
              </Field>
              <Field label="Handover arrangements" wide>
                {request.handover_notes || "None given."}
              </Field>
            </dl>
          </Card>

          {canViewAttachments ? <Card title={`Supporting documents (${attachments.length})`} padded={false}>
            {attachments.length === 0 ? (
              <p className="px-4 py-4 text-sm text-ink-500">Nothing attached.</p>
            ) : (
              <ul className="divide-y divide-ink-100">
                {attachments.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-800">{doc.original_name}</p>
                      <p className="text-xs text-ink-500">
                        {formatBytes(doc.size_bytes)} · uploaded {formatDateTime(doc.uploaded_at)}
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
            )}
          </Card> : null}

          {overlapping.length > 0 ? (
            <Card title={`Also away over these dates (${overlapping.length})`} padded={false}>
              <ul className="divide-y divide-ink-100">
                {overlapping.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                    <Avatar name={`${r.first_name} ${r.last_name}`} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {r.first_name} {r.last_name}
                        {r.department === request.department ? (
                          <span className="ml-1.5 chip bg-amber-100 text-amber-800">Same department</span>
                        ) : null}
                      </p>
                      <p className="truncate text-xs text-ink-500">
                        {r.leave_type_name} · {formatDate(r.start_date)} – {formatDate(r.end_date)}
                      </p>
                    </div>
                    <Badge value={r.status} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {request.status === "PENDING" && !isOwn ? (
            <DecisionPanel requestId={request.id} days={request.working_days} name={request.first_name} />
          ) : null}

          {request.decided_at ? (
            <Card title="Decision">
              <p className="text-sm text-ink-700">
                {request.status === "APPROVED" ? "Approved" : request.status === "DECLINED" ? "Declined" : "Cancelled"} by{" "}
                <strong>{request.decided_by_name}</strong> on {formatDateTime(request.decided_at)}.
              </p>
              {request.decision_note ? (
                <p className="mt-2 whitespace-pre-wrap rounded-lg bg-ink-100 px-3.5 py-3 text-sm text-ink-700">
                  {request.decision_note}
                </p>
              ) : null}
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card title="Employee">
            <div className="flex items-center gap-3">
              <Avatar name={`${request.first_name} ${request.last_name}`} size={48} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-900">
                  {request.first_name} {request.last_name}
                </p>
                <p className="truncate text-xs text-ink-500">{employee?.job_title}</p>
                {employee?.division_name ? (
                  <span
                    className="mt-1 chip text-white"
                    style={{ background: employee.division_colour ?? "#0f766e" }}
                  >
                    {employee.division_name}
                  </span>
                ) : null}
              </div>
            </div>

            <dl className="mt-4 space-y-2 border-t border-ink-100 pt-3 text-sm">
              <Row label="Employee number" value={request.employee_number} />
              <Row label="Department" value={request.department || "—"} />
              <Row label="Reports to" value={employee?.manager_name ?? "—"} />
              <Row label="Started" value={formatDate(employee?.start_date)} />
            </dl>

            <Link href={`/admin/staff/${request.user_id}`} className="btn-secondary mt-4 w-full">
              Open full record
            </Link>
          </Card>

          {balance ? (
            <Card title={`${balance.leaveType.name} balance`}>
              <div className="grid grid-cols-2 gap-3">
                <StatTile label="Available now" value={balance.available} tone="brand" />
                <StatTile
                  label="After this"
                  value={Math.round((balance.available - (request.status === "PENDING" ? 0 : request.working_days)) * 100) / 100}
                  tone={balance.available - request.working_days < 0 ? "bad" : "default"}
                />
              </div>
              <dl className="mt-3 space-y-1.5 border-t border-ink-100 pt-3 text-sm">
                <Row label="Brought forward" value={String(balance.opening)} />
                <Row label="Accrued" value={String(balance.accrued)} />
                <Row label="Taken" value={String(balance.taken)} />
                <Row label="Awaiting approval" value={String(balance.committed)} />
              </dl>
              {balance.available < request.working_days && !type?.allow_negative ? (
                <div className="mt-3">
                  <Alert tone="warn">
                    This request is for more days than the employee has available.
                  </Alert>
                </div>
              ) : null}
            </Card>
          ) : null}

          <Card title="Attendance, last 90 days">
            <div className="grid grid-cols-2 gap-3">
              <StatTile label="Attendance" value={`${stats.attendanceRate}%`} />
              <StatTile label="Days absent" value={stats.absent} tone={stats.absent > 3 ? "bad" : "default"} />
              <StatTile label="Sick days" value={stats.sick} tone={stats.sick > 5 ? "warn" : "default"} />
              <StatTile label="Off-site clock-ins" value={stats.offSite} />
            </div>
          </Card>
        </div>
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

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-500">{label}</dt>
      <dd className="text-right font-medium text-ink-800">{value}</dd>
    </div>
  );
}
