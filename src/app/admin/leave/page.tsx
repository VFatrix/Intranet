import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { leaveRequests } from "@/lib/leave";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Avatar, Badge, Card, EmptyState, PageHeader, TableScroll, Td, Th } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave requests · Avemel" };

const FILTERS = [
  { value: "PENDING", label: "Awaiting decision" },
  { value: "APPROVED", label: "Approved" },
  { value: "DECLINED", label: "Declined" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "ALL", label: "Everything" },
];

export default async function AdminLeavePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireManager();
  const { status = "PENDING" } = await searchParams;
  const requests = leaveRequests({ status });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leave requests"
        subtitle="Approving a request deducts the days from the balance and writes the dates onto the attendance register."
      />

      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/leave?status=${f.value}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              status === f.value ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200 hover:bg-ink-50"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <Card padded={false}>
        {requests.length === 0 ? (
          <EmptyState title="Nothing here" hint="No leave requests match this filter." />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>Employee</Th>
                  <Th>Leave type</Th>
                  <Th>Dates</Th>
                  <Th className="text-right">Days</Th>
                  <Th>Applied</Th>
                  <Th>Status</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {requests.map((r) => (
                  <tr key={r.id} className="hover:bg-ink-50">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={`${r.first_name} ${r.last_name}`} size={32} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-900">
                            {r.first_name} {r.last_name}
                          </p>
                          <p className="truncate text-xs text-ink-500">
                            {r.employee_number} · {r.department}
                          </p>
                        </div>
                      </div>
                    </td>
                    <Td>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.leave_type_colour }} />
                        {r.leave_type_name}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {formatDate(r.start_date)} – {formatDate(r.end_date)}
                    </Td>
                    <Td className="text-right font-semibold tabular-nums">{r.working_days}</Td>
                    <Td className="whitespace-nowrap text-ink-500">{formatDateTime(r.created_at)}</Td>
                    <Td>
                      <Badge value={r.status} />
                    </Td>
                    <Td className="text-right">
                      <Link href={`/admin/leave/${r.id}`} className="text-xs font-semibold text-brand-700 hover:underline">
                        {r.status === "PENDING" ? "Review" : "Open"}
                      </Link>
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
