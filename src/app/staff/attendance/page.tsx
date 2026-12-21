import { requireUser } from "@/lib/auth";
import { attendanceForUser, attendanceStats } from "@/lib/attendance";
import { addDays, businessToday, formatDate } from "@/lib/dates";
import { formatDistance } from "@/lib/geo";
import { locationTrackingEnabled } from "@/lib/settings";
import { Badge, Card, EmptyState, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconPin } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "My attendance · Avemel" };

export default async function StaffAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const user = await requireUser();
  const { days } = await searchParams;
  const window = Number(days) === 90 ? 90 : Number(days) === 7 ? 7 : 30;

  const trackLocation = locationTrackingEnabled();
  const now = new Date();
  const to = businessToday(now);
  const stats = attendanceStats(user.id, window, now);
  const rows = attendanceForUser(user.id, addDays(to, -window), to);

  return (
    <div className="space-y-5">
      <PageHeader
        title="My attendance"
        subtitle={`Your register from ${formatDate(stats.from)} to ${formatDate(stats.to)}.`}
        action={
          <div className="flex gap-1 rounded-lg border border-ink-200 bg-white p-1">
            {[7, 30, 90].map((n) => (
              <a
                key={n}
                href={`/staff/attendance?days=${n}`}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  window === n ? "bg-brand-700 text-white" : "text-ink-600 hover:bg-ink-100"
                }`}
              >
                {n} days
              </a>
            ))}
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Attendance rate" value={`${stats.attendanceRate}%`} hint={`${stats.workingDays} working days`} tone="brand" />
        <StatTile label="Days present" value={stats.present + stats.remote} hint={`${stats.remote} remote`} />
        <StatTile label="Hours worked" value={stats.hoursWorked} />
        <StatTile label="Absent" value={stats.absent} tone={stats.absent > 0 ? "warn" : "good"} hint={`${stats.sick} sick`} />
      </div>

      <Card title="Daily register" padded={false}>
        {rows.length === 0 ? (
          <EmptyState title="Nothing recorded in this period" hint="Clock in from the home screen to start your register." />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[620px]">
              <thead className="border-b border-ink-200">
                <tr>
                  <Th>Date</Th>
                  <Th>Status</Th>
                  <Th>In</Th>
                  <Th>Out</Th>
                  <Th className="text-right">Hours</Th>
                  {trackLocation ? <Th>Location</Th> : null}
                  <Th>Note</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <Td className="whitespace-nowrap font-medium text-ink-900">{formatDate(r.work_date)}</Td>
                    <Td>
                      <Badge value={r.status} />
                    </Td>
                    <Td className="tabular-nums">{r.clock_in ?? "—"}</Td>
                    <Td className="tabular-nums">{r.clock_out ?? "—"}</Td>
                    <Td className="text-right tabular-nums">{r.hours_worked ? r.hours_worked.toFixed(1) : "—"}</Td>
                    {trackLocation ? (
                    <Td>
                      {r.clock_in_in_fence === 1 ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                          <IconPin className="h-3.5 w-3.5" />
                          {r.location_name ?? "On site"}
                        </span>
                      ) : r.clock_in_in_fence === 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                          <IconPin className="h-3.5 w-3.5" />
                          {formatDistance(r.clock_in_distance)} away
                        </span>
                      ) : (
                        <span className="text-xs text-ink-400">—</span>
                      )}
                    </Td>
                    ) : null}
                    <Td className="max-w-[220px] truncate text-ink-500">{r.notes || r.location_flag_note || "—"}</Td>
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
