import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { balancesFor, leaveTypes, outstandingAccrualPeriods } from "@/lib/leave";
import { divisions, staff } from "@/lib/users";
import { accrualFrom } from "@/lib/settings";
import { Card, PageHeader, TableScroll, Td, Th } from "@/components/ui";
import { AccrualRunner } from "./runner";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave balances · Avemel" };

export default async function BalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ division?: string }>;
}) {
  const viewer = await requireManager();
  const params = await searchParams;
  const divisionId = Number(params.division) || undefined;

  const people = staff({ divisionId });
  const types = leaveTypes().filter(
    (t) => t.entitlement_days_5day > 0 || t.entitlement_days_6day > 0 || t.max_balance_5day > 0,
  );
  const outstanding = outstandingAccrualPeriods();

  const rows = people.map((p) => ({
    person: p,
    balances: balancesFor(p.id),
  }));

  const totals = types.map((t) => ({
    type: t,
    total: Math.round(rows.reduce((sum, r) => sum + (r.balances.find((b) => b.leaveType.id === t.id)?.balance ?? 0), 0) * 100) / 100,
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leave balances"
        subtitle="Every balance is the sum of its ledger: days brought forward, plus monthly accrual, less leave taken."
        action={
          <div className="flex gap-1.5">
            <Link
              href="/admin/balances"
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${!divisionId ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200"}`}
            >
              All
            </Link>
            {divisions().map((d) => (
              <Link
                key={d.id}
                href={`/admin/balances?division=${d.id}`}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${divisionId === d.id ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200"}`}
              >
                {d.code}
              </Link>
            ))}
          </div>
        }
      />

      {viewer.role === "ADMIN" ? <AccrualRunner outstanding={outstanding} /> : null}

      <Card
        title={`Balances — ${people.length} employees`}
        action={
          <span className="text-xs text-ink-500">
            Liability: {totals.map((t) => `${t.type.name} ${t.total}d`).join(" · ")}
          </span>
        }
        padded={false}
      >
        <TableScroll>
          <table className="w-full min-w-[760px]">
            <thead className="border-b border-ink-200 bg-ink-50">
              <tr>
                <Th>Employee</Th>
                <Th>Division</Th>
                <Th>Week</Th>
                {types.map((t) => (
                  <Th key={t.id} className="text-right">
                    {t.name}
                  </Th>
                ))}
                <Th>{""}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map(({ person, balances }) => (
                <tr key={person.id} className="hover:bg-ink-50">
                  <Td>
                    <p className="font-medium text-ink-900">
                      {person.first_name} {person.last_name}
                    </p>
                    <p className="text-xs text-ink-500">{person.employee_number}</p>
                  </Td>
                  <Td>
                    {person.division_code ? (
                      <span className="chip text-white" style={{ background: person.division_colour ?? "#0f766e" }}>
                        {person.division_code}
                      </span>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td>
                    <span className={`chip ${person.work_days_per_week === 6 ? "bg-amber-100 text-amber-800" : "bg-ink-100 text-ink-700"}`}>
                      {person.work_days_per_week}-day
                    </span>
                  </Td>
                  {types.map((t) => {
                    const b = balances.find((x) => x.leaveType.id === t.id);
                    return (
                      <Td key={t.id} className="text-right">
                        <span className="font-semibold tabular-nums text-ink-900">{b?.available ?? 0}</span>
                        {b && b.committed > 0 ? (
                          <span className="block text-xs text-amber-700">{b.committed} pending</span>
                        ) : null}
                      </Td>
                    );
                  })}
                  <Td className="text-right">
                    <Link href={`/admin/staff/${person.id}?tab=leave`} className="text-xs font-semibold text-brand-700 hover:underline">
                      Ledger
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </Card>

      <Card title="How accrual works">
        <ul className="space-y-2 text-sm text-ink-600">
          <li>
            <strong className="text-ink-800">Monthly accrual.</strong> Each leave type carries a rate — annual leave
            defaults to 1.25 days a month, which is 15 days a year. Running the accrual credits every active employee
            for that month.
          </li>
          <li>
            <strong className="text-ink-800">Accrual starts at go-live{accrualFrom() ? ` (${accrualFrom()})` : ""}.</strong>{" "}
            What somebody had accumulated before then is an opening balance on their record — the figure from
            payroll&rsquo;s leave report — not months re-run from their start date. Set the month under Settings.
          </li>
          <li>
            <strong className="text-ink-800">Partial months are pro-rated.</strong> Somebody who joins on the 20th gets
            the fraction of the month they were employed, not the whole thing.
          </li>
          <li>
            <strong className="text-ink-800">Ceilings are respected.</strong> A leave type with a maximum stops
            accruing once the balance reaches it, so balances cannot run away.
          </li>
          <li>
            <strong className="text-ink-800">It cannot double-credit.</strong> A month already accrued is skipped, so
            running it twice by mistake changes nothing.
          </li>
          <li>
            <strong className="text-ink-800">Leave taken is deducted on approval,</strong> not when the leave starts, so
            the balance always reflects what is genuinely still available.
          </li>
        </ul>
        <p className="mt-3 text-sm text-ink-600">
          Rates and ceilings are set per leave type under{" "}
          <Link href="/admin/settings" className="font-semibold text-brand-700 hover:underline">
            Settings
          </Link>
          . The run can also be fired from the command line with{" "}
          <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-xs">npm run leave:accrue</code>, so it can be
          put on a monthly schedule.
        </p>
      </Card>
    </div>
  );
}
