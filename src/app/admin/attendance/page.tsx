import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { attendanceForDate, dailySummary, unmarkedStaff } from "@/lib/attendance";
import { addDays, formatDate, isWorkingDay, today } from "@/lib/dates";
import { formatDistance } from "@/lib/geo";
import { locationTrackingEnabled } from "@/lib/settings";
import { Alert, Avatar, Badge, Card, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconPin } from "@/components/icons";
import { markRemainingAbsent } from "./actions";
import { AttendanceRow } from "./row";

export const dynamic = "force-dynamic";
export const metadata = { title: "Attendance register · Avemel" };

export default async function AdminAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  await requireManager();
  const params = await searchParams;
  const date = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today();

  const trackLocation = locationTrackingEnabled();
  const rows = attendanceForDate(date);
  const summary = dailySummary(date);
  const unmarked = unmarkedStaff(date);
  const flagged = trackLocation ? rows.filter((r) => r.clock_in_in_fence === 0) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Daily attendance register"
        subtitle={`${formatDate(date)}${isWorkingDay(date) ? "" : " · not a working day"}`}
        action={
          <form method="get" className="flex items-center gap-2">
            <Link href={`/admin/attendance?date=${addDays(date, -1)}`} className="btn-secondary !px-3 !py-2">
              ←
            </Link>
            <input type="date" name="date" defaultValue={date} className="field !w-auto !py-2" />
            <button type="submit" className="btn-secondary !px-3 !py-2">
              Go
            </button>
            <Link href={`/admin/attendance?date=${addDays(date, 1)}`} className="btn-secondary !px-3 !py-2">
              →
            </Link>
          </form>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Present" value={summary.present} tone="good" />
        <StatTile label="Remote" value={summary.remote} />
        <StatTile label="On leave" value={summary.onLeave} />
        <StatTile label="Sick" value={summary.sick} tone={summary.sick > 0 ? "warn" : "default"} />
        <StatTile label="Absent" value={summary.absent} tone={summary.absent > 0 ? "bad" : "default"} />
        <StatTile label="Not marked" value={summary.unmarked} tone={summary.unmarked > 0 ? "warn" : "good"} />
      </div>

      {flagged.length > 0 ? (
        <Alert tone="warn">
          {flagged.length} clock-in{flagged.length === 1 ? " was" : "s were"} recorded away from a company site. Check the
          location column below.
        </Alert>
      ) : null}

      <Card title={`Register — ${rows.length} marked`} padded={false}>
        <TableScroll>
          <table className="w-full min-w-[840px]">
            <thead className="border-b border-ink-200 bg-ink-50">
              <tr>
                <Th>Employee</Th>
                <Th>Status</Th>
                <Th>In</Th>
                <Th>Out</Th>
                <Th className="text-right">Hours</Th>
                {trackLocation ? <Th>Location</Th> : null}
                <Th>Note</Th>
                <Th>{""}</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {rows.map((r) => (
                <AttendanceRow
                  key={r.id}
                  showLocation={trackLocation}
                  userId={r.user_id}
                  workDate={date}
                  name={`${r.first_name} ${r.last_name}`}
                  meta={`${r.employee_number} · ${r.department}`}
                  status={r.status}
                  clockIn={r.clock_in}
                  clockOut={r.clock_out}
                  hours={r.hours_worked}
                  notes={r.notes}
                  source={r.source}
                  locationLabel={
                    r.clock_in_in_fence === 1
                      ? (r.location_name ?? "On site")
                      : r.clock_in_in_fence === 0
                        ? `${formatDistance(r.clock_in_distance)} away`
                        : null
                  }
                  offSite={r.clock_in_in_fence === 0}
                />
              ))}
              {rows.length === 0 ? (
                <tr>
                  <Td className="py-6 text-center text-ink-500">Nobody has been marked for this date yet.</Td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </TableScroll>
      </Card>

      {unmarked.length > 0 ? (
        <Card
          title={`Not yet marked (${unmarked.length})`}
          action={
            <form action={markRemainingAbsent}>
              <input type="hidden" name="workDate" value={date} />
              <input type="hidden" name="userIds" value={unmarked.map((u) => u.id).join(",")} />
              <button type="submit" className="btn-secondary !px-3 !py-1.5 !text-xs">
                Mark all absent
              </button>
            </form>
          }
          padded={false}
        >
          <ul className="divide-y divide-ink-100">
            {unmarked.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Avatar name={`${p.first_name} ${p.last_name}`} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">
                    {p.first_name} {p.last_name}
                  </p>
                  <p className="truncate text-xs text-ink-500">
                    {p.job_title} · {p.department}
                  </p>
                </div>
                <AttendanceRow
                  inline
                  showLocation={trackLocation}
                  userId={p.id}
                  workDate={date}
                  name={`${p.first_name} ${p.last_name}`}
                  meta=""
                  status={null}
                  clockIn={null}
                  clockOut={null}
                  hours={0}
                  notes=""
                  source=""
                  locationLabel={null}
                  offSite={false}
                />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {trackLocation ? (
        <p className="flex items-center gap-1.5 text-xs text-ink-500">
          <IconPin className="h-3.5 w-3.5" />
          Location is captured when staff clock in on their phone. A distance is shown when the position falls outside
          the radius of every configured site — set your sites under Settings.
        </p>
      ) : (
        <p className="text-xs text-ink-500">
          Location is not being recorded. Staff mark themselves present and nothing about where they are is captured.
          Turn it on under Settings once the app is served over HTTPS.
        </p>
      )}

      <div className="text-xs text-ink-500">
        Badges: <Badge value="PRESENT" /> marked by the employee · rows marked by an administrator show “edited”.
      </div>
    </div>
  );
}
