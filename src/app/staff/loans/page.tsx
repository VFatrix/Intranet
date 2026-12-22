import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loans, repaymentsFor } from "@/lib/loans";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Badge, Card, EmptyState, Money, PageHeader, TableScroll, Td, Th } from "@/components/ui";
import { IconPlus } from "@/components/icons";
import { withdrawLoan } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Loans and advances · Avemel" };

export default async function StaffLoansPage({
  searchParams,
}: {
 searchParams: Promise<{
  submitted?: string;
  withdrawn?: string;
  withdrawalError?: string;
}>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const mine = loans({ userId: user.id });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Loans and advances"
        subtitle="Requests you have sent to management, and what you still owe."
        action={
          <Link href="/staff/loans/new" className="btn-primary">
            <IconPlus className="h-4 w-4" />
            New request
          </Link>
        }
      />

      {params.submitted ? (
        <Alert tone="success">
          Your request has been sent to management. You will see the decision on this page.
        </Alert>
      ) : null}
      {params.withdrawalError === "1" ? (
  <Alert tone="error">
    Your request could not be withdrawn. Only pending loan
    requests can be withdrawn. Please refresh the page and
    try again.
  </Alert>
) : params.withdrawn === "1" ? (
  <Alert tone="success">
    Your request has been withdrawn.
  </Alert>
) : null}
      {mine.length === 0 ? (
        <Card>
          <EmptyState
            title="No requests yet"
            hint="Ask for a staff loan or an advance against your salary. The request goes straight to management."
            action={
              <Link href="/staff/loans/new" className="btn-primary">
                Request a loan or advance
              </Link>
            }
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {mine.map((loan) => {
            const schedule = repaymentsFor(loan.id);
            return (
              <Card
                key={loan.id}
                title={
                  <span className="flex items-center gap-2">
                    {loan.kind === "SALARY_ADVANCE" ? "Salary advance" : "Staff loan"}
                    <span className="font-normal text-ink-400">{loan.reference}</span>
                  </span>
                }
                action={<Badge value={loan.status} />}
                padded={false}
              >
                <div className="grid gap-x-6 gap-y-3 border-b border-ink-100 p-4 sm:grid-cols-3">
                  <Detail label="Requested">
                    <Money amount={loan.amount_requested} />
                  </Detail>
                  <Detail label="Approved">
                    {loan.amount_approved === null ? "—" : <Money amount={loan.amount_approved} />}
                  </Detail>
                  <Detail label="Repaid over">
                    {loan.status === "PENDING" ? `${loan.repayment_months} month(s) requested` : `${loan.repayment_months} month(s)`}
                  </Detail>
                  {loan.status !== "PENDING" && loan.status !== "DECLINED" && loan.status !== "CANCELLED" ? (
                    <>
                      <Detail label="Monthly deduction">
                        <Money amount={loan.monthly_instalment} />
                      </Detail>
                      <Detail label="Total repayable">
                        <Money amount={loan.total_repayable} />
                        {loan.interest_rate > 0 ? (
                          <span className="text-ink-500"> · {loan.interest_rate}% flat</span>
                        ) : (
                          <span className="text-ink-500"> · interest free</span>
                        )}
                      </Detail>
                      <Detail label="Still outstanding">
                        <strong className="text-ink-900">
                          <Money amount={loan.outstanding} />
                        </strong>
                      </Detail>
                    </>
                  ) : null}
                  <Detail label="Reason" wide>
                    {loan.reason}
                  </Detail>
                  {loan.decided_at ? (
                    <Detail label="Decision" wide>
                      {loan.status === "DECLINED" ? "Declined" : "Approved"} by {loan.decided_by_name} on{" "}
                      {formatDateTime(loan.decided_at)}
                      {loan.decision_note ? ` — “${loan.decision_note}”` : ""}
                    </Detail>
                  ) : null}
                </div>

                {schedule.length > 0 ? (
                  <div className="p-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Repayment schedule</p>
                    <TableScroll>
                      <table className="w-full min-w-[460px]">
                        <thead className="border-b border-ink-200">
                          <tr>
                            <Th>#</Th>
                            <Th>Deduction date</Th>
                            <Th className="text-right">Amount</Th>
                            <Th className="text-right">Paid</Th>
                            <Th>Status</Th>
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
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableScroll>
                  </div>
                ) : null}

                {loan.status === "PENDING" ? (
                  <div className="border-t border-ink-100 p-4">
                    <form action={withdrawLoan}>
                      <input type="hidden" name="id" value={loan.id} />
                      <button type="submit" className="btn-secondary">
                        Withdraw this request
                      </button>
                    </form>
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Detail({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-3" : ""}>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink-800">{children}</dd>
    </div>
  );
}
