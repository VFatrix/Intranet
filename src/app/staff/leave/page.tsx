import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { balancesFor, leaveRequests, ledgerFor } from "@/lib/leave";
import { addDays, formatDate, today } from "@/lib/dates";
import type { LeaveBalance } from "@/lib/types";
import { Badge, Card, EmptyState, PageHeader, TableScroll, Td, Th, Alert } from "@/components/ui";
import { IconPlus } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "My leave · Avemel" };

export default async function StaffLeavePage({
  searchParams,
}: {
  searchParams: Promise<{ withdrawn?: string }>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const balances = balancesFor(user.id);
  const requests = leaveRequests({ userId: user.id });
  const ledger = ledgerFor(user.id).slice(0, 40);

  return (
    <div className="space-y-5">
      <PageHeader
        title="My leave"
        subtitle="Your balances, your applications, and every movement behind them."
        action={
          <Link href="/staff/leave/new" className="btn-primary">
            <IconPlus className="h-4 w-4" />
            Apply for leave
          </Link>
        }
      />

      {params.withdrawn ? <Alert tone="success">Your leave request has been withdrawn and the days returned.</Alert> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {balances
          .filter((b) => b.balance !== 0 || b.accrued !== 0 || b.entitlement > 0)
          .map((b) => (
            <div key={b.leaveType.id} className="card p-4">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: b.leaveType.colour }} />
                <span className="truncate text-xs font-medium text-ink-600">{b.leaveType.name}</span>
              </div>
              <p className="mt-1.5 text-2xl font-bold tabular-nums text-ink-900">{b.available}</p>
              <p className="mt-0.5 text-xs text-ink-500">
                days available
                {b.committed > 0 ? ` · ${b.committed} pending` : ""}
              </p>
              {b.entitlement > 0 ? (
                <p className="mt-0.5 text-xs text-ink-400">{b.entitlement} a year</p>
              ) : null}
              {b.cycle ? (
                <div className="mt-1.5 border-t border-ink-100 pt-1.5 text-xs leading-relaxed">
                  <p className="text-ink-400">
                    <span className="block">
                      {formatDate(b.cycle.start)} – {formatDate(b.cycle.end)}
                    </span>
                    <span className="block">{carryRule(b)}</span>
                  </p>
                  {b.expiry ? (
                    <p className={`mt-1 font-medium ${soon(b.expiry.on) ? "text-amber-700" : "text-ink-500"}`}>
                      {b.expiry.days} day{b.expiry.days === 1 ? "" : "s"} expire on {formatDate(b.expiry.on)}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
      </div>

      <Card title="My applications" padded={false}>
        {requests.length === 0 ? (
          <EmptyState
            title="You have not applied for leave yet"
            hint="Complete the leave form and it goes straight to your manager for approval."
            action={
              <Link href="/staff/leave/new" className="btn-primary">
                Apply for leave
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-ink-100">
            {requests.map((r) => (
              <li key={r.id}>
                <Link href={`/staff/leave/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-ink-50">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-ink-900">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.leave_type_colour }} />
                      {r.leave_type_name}
                      <span className="font-normal text-ink-400">{r.reference}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-ink-500">
                      {formatDate(r.start_date)} – {formatDate(r.end_date)} · {r.working_days} day
                      {r.working_days === 1 ? "" : "s"}
                    </p>
                  </div>
                  <Badge value={r.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="How your balance was worked out"
        padded={false}
      >
        {ledger.length === 0 ? (
          <EmptyState title="No movements yet" hint="Leave accrues at the end of every month." />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[560px]">
              <thead className="border-b border-ink-200">
                <tr>
                  <Th>Date</Th>
                  <Th>Leave type</Th>
                  <Th>Movement</Th>
                  <Th className="text-right">Days</Th>
                  <Th>Description</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {ledger.map((row) => (
                  <tr key={row.id}>
                    <Td className="whitespace-nowrap">{formatDate(row.effective_date)}</Td>
                    <Td>{row.leave_type_name}</Td>
                    <Td>
                      <span className="chip bg-ink-100 text-ink-700">{label(row.entry_type)}</span>
                    </Td>
                    <Td className={`text-right font-semibold tabular-nums ${row.days < 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {row.days > 0 ? "+" : ""}
                      {row.days}
                    </Td>
                    <Td className="text-ink-500">{row.description}</Td>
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

/** The one-line rule for what happens to days this employee does not use. */
function carryRule(b: LeaveBalance): string {
  if (b.cycleForfeits) return `Unused days fall away on ${formatDate(b.cycle!.end)}`;
  if (b.carryOverMonths > 0) {
    const years = b.carryOverMonths / 12;
    const window =
      b.carryOverMonths % 12 === 0
        ? `${years} year${years === 1 ? "" : "s"}`
        : `${b.carryOverMonths} months`;
    return `Carries over, but only for ${window}`;
  }
  return "Carries over";
}

/** Close enough that the employee should be booking leave about it. */
function soon(iso: string): boolean {
  return iso <= addDays(today(), 90);
}

function label(entryType: string): string {
  return (
    {
      OPENING: "Brought forward",
      ACCRUAL: "Accrued",
      TAKEN: "Leave taken",
      ADJUSTMENT: "Adjustment",
      FORFEIT: "Forfeited",
    }[entryType] ?? entryType
  );
}
