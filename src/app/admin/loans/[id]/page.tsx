import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import { AFFORDABILITY_CEILING, checkAffordability, loanById, repaymentsFor } from "@/lib/loans";
import { documentsFor, formatBytes } from "@/lib/documents";
import { userById } from "@/lib/users";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, Money, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { LoanDecisionPanel } from "./decision";
import { markRepaymentPaid } from "../actions";

export const dynamic = "force-dynamic";

export default async function AdminLoanDetail({ params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  const { id } = await params;

  const loan = loanById(Number(id));
  if (!loan) notFound();

  const employee = userById(loan.user_id);
  const schedule = repaymentsFor(loan.id);
  const canViewAttachments = manager.role === "ADMIN" || loan.user_id === manager.id;
  const attachments = canViewAttachments ? documentsFor(loan.user_id, manager).filter((d) => d.loan_id === loan.id) : [];
  const isOwn = loan.user_id === manager.id;

  // What the requested terms would cost, before the manager changes anything.
  const proposed = loan.amount_requested / Math.max(1, loan.repayment_months);
  const affordability = checkAffordability(loan.user_id, Math.round(proposed * 100) / 100);

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${loan.first_name} ${loan.last_name} — ${loan.kind === "SALARY_ADVANCE" ? "salary advance" : "staff loan"}`}
        subtitle={`${loan.reference} · requested ${formatDateTime(loan.created_at)}`}
        action={
          <div className="flex items-center gap-2">
            <Badge value={loan.status} />
            <Link href="/admin/loans" className="btn-secondary">
              Back
            </Link>
          </div>
        }
      />

      {isOwn ? <Alert tone="warn">This is your own request. Another manager has to decide it.</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="The request">
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
              <Field label="Amount requested">
                <strong className="text-base">
                  <Money amount={loan.amount_requested} />
                </strong>
              </Field>
              <Field label="Over">
                {loan.repayment_months} month{loan.repayment_months === 1 ? "" : "s"}
              </Field>
              <Field label="Works out at">
                <Money amount={Math.round(proposed * 100) / 100} /> a month
              </Field>
              <Field label="Reason" wide>
                {loan.reason}
              </Field>
            </dl>
          </Card>

          <Card title="Affordability">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="Basic salary" value={affordability.basicSalary ? affordability.basicSalary.toFixed(0) : "—"} />
              <StatTile label="Existing deductions" value={affordability.existingMonthly.toFixed(0)} />
              <StatTile label="This request" value={affordability.proposedMonthly.toFixed(0)} />
              <StatTile
                label={`Ceiling (${(AFFORDABILITY_CEILING * 100).toFixed(0)}%)`}
                value={affordability.ceiling.toFixed(0)}
                tone={affordability.affordable ? "good" : "bad"}
              />
            </div>
            <div className="mt-3">
              <Alert tone={affordability.affordable ? "success" : "warn"}>{affordability.message}</Alert>
            </div>
            {employee?.pay_basis !== "MONTHLY" ? (
              <p className="mt-2 text-xs text-ink-500">
                This employee is paid {employee?.pay_basis.toLowerCase()}, so the monthly figures above are indicative
                only.
              </p>
            ) : null}
          </Card>

          {canViewAttachments && attachments.length > 0 ? (
            <Card title="Supporting documents" padded={false}>
              <ul className="divide-y divide-ink-100">
                {attachments.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-800">{doc.original_name}</p>
                      <p className="text-xs text-ink-500">{formatBytes(doc.size_bytes)}</p>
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
            </Card>
          ) : null}

          {loan.status === "PENDING" && !isOwn ? (
            <LoanDecisionPanel
              loanId={loan.id}
              defaultAmount={loan.amount_requested}
              defaultMonths={loan.repayment_months}
              kind={loan.kind}
            />
          ) : null}

          {schedule.length > 0 ? (
            <Card title="Repayment schedule" padded={false}>
              <TableScroll>
                <table className="w-full min-w-[640px]">
                  <thead className="border-b border-ink-200 bg-ink-50">
                    <tr>
                      <Th>#</Th>
                      <Th>Deduction date</Th>
                      <Th className="text-right">Due</Th>
                      <Th className="text-right">Paid</Th>
                      <Th>Status</Th>
                      <Th>{""}</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {schedule.map((r) => (
                      <tr key={r.id}>
                        <Td className="tabular-nums text-ink-500">{r.instalment_no}</Td>
                        <Td className="whitespace-nowrap">{formatDate(r.due_date)}</Td>
                        <Td className="text-right">
                          <Money amount={r.amount_due} />
                        </Td>
                        <Td className="text-right">
                          <Money amount={r.amount_paid} />
                        </Td>
                        <Td>
                          <Badge value={r.status} />
                        </Td>
                        <Td className="text-right">
                          {r.status !== "PAID" && r.status !== "WAIVED" ? (
                            <form action={markRepaymentPaid}>
                              <input type="hidden" name="repaymentId" value={r.id} />
                              <input type="hidden" name="loanId" value={loan.id} />
                              <input type="hidden" name="operationId" value={randomUUID()} />
                              <input type="hidden" name="amount" value={r.amount_due - r.amount_paid} />
                              <button type="submit" className="text-xs font-semibold text-brand-700 hover:underline">
                                Mark recovered
                              </button>
                            </form>
                          ) : (
                            <span className="text-xs text-ink-400">{r.paid_at ? formatDate(r.paid_at.slice(0, 10)) : ""}</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Card>
          ) : null}

          {loan.decided_at ? (
            <Card title="Decision">
              <p className="text-sm text-ink-700">
                {loan.status === "DECLINED" ? "Declined" : "Approved"} by <strong>{loan.decided_by_name}</strong> on{" "}
                {formatDateTime(loan.decided_at)}.
              </p>
              {loan.decision_note ? (
                <p className="mt-2 whitespace-pre-wrap rounded-lg bg-ink-100 px-3.5 py-3 text-sm text-ink-700">
                  {loan.decision_note}
                </p>
              ) : null}
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card title="Employee">
            <div className="flex items-center gap-3">
              <Avatar name={`${loan.first_name} ${loan.last_name}`} size={48} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink-900">
                  {loan.first_name} {loan.last_name}
                </p>
                <p className="truncate text-xs text-ink-500">{employee?.job_title || loan.employee_number}</p>
                {employee?.division_name ? (
                  <span className="mt-1 chip text-white" style={{ background: employee.division_colour ?? "#0f766e" }}>
                    {employee.division_name}
                  </span>
                ) : null}
              </div>
            </div>

            <dl className="mt-4 space-y-2 border-t border-ink-100 pt-3 text-sm">
              <Row label="Employee number" value={loan.employee_number} />
              <Row label="Department" value={loan.department || "—"} />
              <Row label="Started" value={formatDate(employee?.start_date)} />
              <Row label="Pay basis" value={employee?.pay_basis.toLowerCase() ?? "—"} />
            </dl>

            <Link href={`/admin/staff/${loan.user_id}`} className="btn-secondary mt-4 w-full">
              Open full record
            </Link>
          </Card>

          {loan.status === "ACTIVE" || loan.status === "SETTLED" ? (
            <Card title="Terms granted">
              <dl className="space-y-2 text-sm">
                <Row label="Approved" value={loan.amount_approved?.toFixed(2) ?? "—"} />
                <Row label="Interest" value={loan.interest_rate > 0 ? `${loan.interest_rate}% flat` : "Interest free"} />
                <Row label="Total repayable" value={loan.total_repayable?.toFixed(2) ?? "—"} />
                <Row label="Monthly" value={loan.monthly_instalment?.toFixed(2) ?? "—"} />
                <Row label="Recovered so far" value={loan.paid_to_date.toFixed(2)} />
                <Row label="Outstanding" value={loan.outstanding.toFixed(2)} />
              </dl>
            </Card>
          ) : null}

          <Card title="Acknowledgement of debt">
            <p className="text-sm text-ink-600">
              Once approved, file the signed AOD against this employee&rsquo;s record so the deduction is supported in
              writing.
            </p>
            <Link href={`/admin/staff/${loan.user_id}/documents`} className="btn-secondary mt-3 w-full">
              File an AOD
            </Link>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-3" : ""}>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-sm text-ink-800">{children}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-500">{label}</dt>
      <dd className="text-right font-medium tabular-nums text-ink-800">{value}</dd>
    </div>
  );
}
