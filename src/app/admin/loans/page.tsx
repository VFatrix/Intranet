import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { deductionSchedule, loans } from "@/lib/loans";
import { businessToday } from "@/lib/date-utils";
import { formatDate, formatDateTime, monthLabel } from "@/lib/dates";
import { Avatar, Badge, Card, EmptyState, Money, PageHeader, TableScroll, Td, Th } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Loans and advances · Avemel" };

const FILTERS = [
  { value: "PENDING", label: "Awaiting decision" },
  { value: "ACTIVE", label: "Being repaid" },
  { value: "SETTLED", label: "Settled" },
  { value: "DECLINED", label: "Declined" },
  { value: "ALL", label: "Everything" },
];

export default async function AdminLoansPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireManager();
  const { status = "PENDING" } = await searchParams;
  const list = loans({ status });

  const [year, month] = businessToday().split("-").map(Number);
  const deductions = deductionSchedule(year, month);
  const deductionTotal = deductions.reduce((sum, d) => sum + d.amount_due, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Loans and advances"
        subtitle="Requests from staff, the terms you granted, and what payroll must recover each month."
      />

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/loans?status=${f.value}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              status === f.value ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200 hover:bg-ink-50"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <Card padded={false}>
        {list.length === 0 ? (
          <EmptyState title="Nothing here" hint="No requests match this filter." />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>Employee</Th>
                  <Th>Type</Th>
                  <Th className="text-right">Requested</Th>
                  <Th className="text-right">Approved</Th>
                  <Th className="text-right">Per month</Th>
                  <Th className="text-right">Outstanding</Th>
                  <Th>Status</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {list.map((l) => (
                  <tr key={l.id} className="hover:bg-ink-50">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={`${l.first_name} ${l.last_name}`} size={32} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-900">
                            {l.first_name} {l.last_name}
                          </p>
                          <p className="truncate text-xs text-ink-500">
                            {l.reference} · {formatDateTime(l.created_at)}
                          </p>
                        </div>
                      </div>
                    </td>
                    <Td>{l.kind === "SALARY_ADVANCE" ? "Advance" : "Loan"}</Td>
                    <Td className="text-right">
                      <Money amount={l.amount_requested} />
                    </Td>
                    <Td className="text-right">{l.amount_approved === null ? "—" : <Money amount={l.amount_approved} />}</Td>
                    <Td className="text-right">{l.monthly_instalment === null ? "—" : <Money amount={l.monthly_instalment} />}</Td>
                    <Td className="text-right font-semibold">
                      {l.status === "ACTIVE" ? <Money amount={l.outstanding} /> : "—"}
                    </Td>
                    <Td>
                      <Badge value={l.status} />
                    </Td>
                    <Td className="text-right">
                      <Link href={`/admin/loans/${l.id}`} className="text-xs font-semibold text-brand-700 hover:underline">
                        {l.status === "PENDING" ? "Review" : "Open"}
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>

      <Card
        title={`Payroll deductions due — ${monthLabel(year, month)}`}
        action={<span className="text-sm font-bold text-ink-900">{deductionTotal.toFixed(2)}</span>}
        padded={false}
      >
        {deductions.length === 0 ? (
          <EmptyState title="No deductions due this month" />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[620px]">
              <thead className="border-b border-ink-200">
                <tr>
                  <Th>Employee</Th>
                  <Th>Reference</Th>
                  <Th>Due</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {deductions.map((d) => (
                  <tr key={d.id}>
                    <Td className="font-medium text-ink-900">
                      {d.first_name} {d.last_name}
                      <span className="ml-1.5 text-xs text-ink-500">{d.employee_number}</span>
                    </Td>
                    <Td className="text-ink-500">
                      {d.reference} · instalment {d.instalment_no}
                    </Td>
                    <Td className="whitespace-nowrap">{formatDate(d.due_date)}</Td>
                    <Td className="text-right">
                      <Money amount={d.amount_due} />
                    </Td>
                    <Td>
                      <Badge value={d.status} />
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
