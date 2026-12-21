import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { todayFor, attendanceStats } from "@/lib/attendance";
import { balancesFor, leaveRequests } from "@/lib/leave";
import { announcements } from "@/lib/announcements";
import { pendingAcknowledgements, CATEGORY_LABELS } from "@/lib/documents";
import { completeness, detailsFor, takeOnStatus } from "@/lib/take-on";
import { unreadMessageCount } from "@/lib/messages";
import { loans } from "@/lib/loans";
import { calendarEntries, upcomingCelebrations } from "@/lib/calendar";
import { addDays, businessToday, formatDate, isWorkingDay, today } from "@/lib/dates";
import { locationTrackingEnabled } from "@/lib/settings";
import { ClockCard } from "@/components/clock-card";
import { Alert, Badge, Card, EmptyState, Money, StatTile } from "@/components/ui";
import { IconAlert, IconCake } from "@/components/icons";

export const dynamic = "force-dynamic";

export default async function StaffHome() {
  const user = await requireUser();
  const now = new Date();
  const attendanceDate = businessToday(now);
  const calendarDate = today();
  const attendance = todayFor(user.id, now);
  const stats = attendanceStats(user.id, 30, now);
  const balances = balancesFor(user.id).filter((b) => b.balance !== 0 || b.entitlement > 0);
  const myLeave = leaveRequests({ userId: user.id }).slice(0, 4);
  const toSign = pendingAcknowledgements(user.id);
  const news = announcements(user.id).slice(0, 3);
  const myLoans = loans({ userId: user.id }).filter((l) => l.status === "ACTIVE" || l.status === "PENDING");
  const celebrations = upcomingCelebrations(21);
  const upcomingEvents = calendarEntries(calendarDate, addDays(calendarDate, 21), { includeLeave: false, includeBirthdays: false })
    .filter((e) => e.kind === "EVENT")
    .slice(0, 3);

  const annual = balances.find((b) => b.leaveType.code === "ANNUAL");

  const takeOn = takeOnStatus(user.id);
  const takeOnProgress = completeness(detailsFor(user.id));
  const needsTakeOn = takeOn === "NOT_STARTED" || takeOn === "DRAFT" || takeOn === "RETURNED";
  const unreadMessages = unreadMessageCount(user.id);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-ink-900 sm:text-2xl">
          {greeting()}, {user.first_name}
        </h1>
        <p className="mt-0.5 text-sm text-ink-500">{formatDate(attendanceDate)}</p>
      </div>

      {unreadMessages > 0 ? (
        <Link
          href="/staff/messages"
          className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm transition hover:bg-brand-100"
        >
          <span className="font-semibold text-ink-900">
            {unreadMessages} unread message{unreadMessages === 1 ? "" : "s"}
          </span>
          <span className="text-ink-500">Open →</span>
        </Link>
      ) : null}

      {needsTakeOn ? (
        <Alert tone={takeOn === "RETURNED" ? "warn" : "info"}>
          <div className="flex items-start gap-2">
            <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                {takeOn === "RETURNED"
                  ? "HR has sent your take-on form back"
                  : takeOn === "DRAFT"
                    ? "Your take-on form is unfinished"
                    : "Please complete your take-on form"}
              </p>
              <p className="mt-0.5">
                {takeOn === "RETURNED"
                  ? "Something needs correcting before HR can accept it."
                  : takeOn === "DRAFT"
                    ? `${takeOnProgress.answered} of ${takeOnProgress.total} answers done. It takes a few minutes to finish.`
                    : "Avemel needs your details to put you on payroll and pay your salary into the right account."}{" "}
                <Link href="/staff/take-on" className="font-semibold underline">
                  {takeOn === "NOT_STARTED" ? "Start it now" : "Pick up where you left off"}
                </Link>
              </p>
            </div>
          </div>
        </Alert>
      ) : null}

      {toSign.length > 0 ? (
        <Alert tone="warn">
          <div className="flex items-start gap-2">
            <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                {toSign.length} document{toSign.length === 1 ? "" : "s"} need{toSign.length === 1 ? "s" : ""} your
                acknowledgement
              </p>
              <p className="mt-0.5">
                {toSign.map((d) => CATEGORY_LABELS[d.category]).join(", ")}.{" "}
                <Link href="/staff/documents" className="font-semibold underline">
                  Review and sign
                </Link>
              </p>
            </div>
          </div>
        </Alert>
      ) : null}

      <ClockCard
        trackLocation={locationTrackingEnabled()}
        state={{
          status: attendance?.status ?? null,
          clockIn: attendance?.clock_in ?? null,
          clockOut: attendance?.clock_out ?? null,
          locationName: attendance?.location_name ?? null,
          inFence: attendance?.clock_in_in_fence ?? null,
          distance: attendance?.clock_in_distance ?? null,
          onApprovedLeave: attendance?.status === "LEAVE" || (attendance?.status === "SICK" && attendance.source === "SYSTEM"),
          isWorkingDay: isWorkingDay(attendanceDate),
          dateLabel: formatDate(attendanceDate),
        }}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Annual leave"
          value={annual ? annual.available : "—"}
          hint={annual ? `${annual.balance} accrued, ${annual.committed} awaiting approval` : undefined}
          tone="brand"
          href="/staff/leave"
        />
        <StatTile label="Attendance" value={`${stats.attendanceRate}%`} hint="Last 30 days" href="/staff/attendance" />
        <StatTile label="Hours worked" value={stats.hoursWorked} hint="Last 30 days" href="/staff/attendance" />
        <StatTile
          label="Days absent"
          value={stats.absent}
          hint="Last 30 days"
          tone={stats.absent > 2 ? "bad" : "default"}
          href="/staff/attendance"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="My leave balances"
          action={
            <Link href="/staff/leave/new" className="text-xs font-semibold text-brand-700 hover:underline">
              Apply for leave
            </Link>
          }
          padded={false}
        >
          <ul className="divide-y divide-ink-100">
            {balances.map((b) => (
              <li key={b.leaveType.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium text-ink-800">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: b.leaveType.colour }} />
                    {b.leaveType.name}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-500">
                    {b.accrued} accrued · {b.taken} taken
                    {b.committed > 0 ? ` · ${b.committed} awaiting approval` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-lg font-bold tabular-nums text-ink-900">{b.available}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card
          title="My leave requests"
          action={
            <Link href="/staff/leave" className="text-xs font-semibold text-brand-700 hover:underline">
              See all
            </Link>
          }
          padded={false}
        >
          {myLeave.length === 0 ? (
            <EmptyState
              title="No leave requests yet"
              hint="Complete the leave form and it goes straight to your manager."
              action={
                <Link href="/staff/leave/new" className="btn-primary">
                  Apply for leave
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {myLeave.map((r) => (
                <li key={r.id}>
                  <Link href={`/staff/leave/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-ink-50">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-800">{r.leave_type_name}</p>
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
          title="Announcements"
          action={
            <Link href="/staff/announcements" className="text-xs font-semibold text-brand-700 hover:underline">
              See all
            </Link>
          }
          padded={false}
        >
          {news.length === 0 ? (
            <EmptyState title="Nothing posted yet" />
          ) : (
            <ul className="divide-y divide-ink-100">
              {news.map((a) => (
                <li key={a.id}>
                  <Link href={`/staff/announcements#a${a.id}`} className="block px-4 py-3 hover:bg-ink-50">
                    <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
                      {a.has_read ? null : <span className="h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                      {a.title}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-ink-500">{a.body}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          {myLoans.length > 0 ? (
            <Card
              title="Loans and advances"
              action={
                <Link href="/staff/loans" className="text-xs font-semibold text-brand-700 hover:underline">
                  Details
                </Link>
              }
              padded={false}
            >
              <ul className="divide-y divide-ink-100">
                {myLoans.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-ink-800">
                        {l.kind === "SALARY_ADVANCE" ? "Salary advance" : "Staff loan"} · {l.reference}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-500">
                        {l.status === "PENDING" ? (
                          <>Requested <Money amount={l.amount_requested} /></>
                        ) : (
                          <>
                            <Money amount={l.outstanding} /> outstanding of <Money amount={l.total_repayable} />
                          </>
                        )}
                      </p>
                    </div>
                    <Badge value={l.status} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card title="Loans and advances">
              <p className="text-sm text-ink-600">
                Need a staff loan or an advance on your salary? Send the request to management from here.
              </p>
              <Link href="/staff/loans/new" className="btn-secondary mt-3 w-full">
                Request a loan or advance
              </Link>
            </Card>
          )}

          {celebrations.length > 0 || upcomingEvents.length > 0 ? (
            <Card
              title="Coming up"
              action={
                <Link href="/staff/calendar" className="text-xs font-semibold text-brand-700 hover:underline">
                  Calendar
                </Link>
              }
              padded={false}
            >
              <ul className="divide-y divide-ink-100">
                {upcomingEvents.map((e) => (
                  <li key={`${e.date}-${e.title}`} className="flex items-center gap-3 px-4 py-3">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: e.colour }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-800">{e.title}</p>
                      <p className="text-xs text-ink-500">{e.detail}</p>
                    </div>
                    <span className="shrink-0 text-xs text-ink-500">{formatDate(e.date)}</span>
                  </li>
                ))}
                {celebrations.slice(0, 4).map((c) => (
                  <li key={`${c.date}-${c.title}-${c.kind}`} className="flex items-center gap-3 px-4 py-3">
                    <IconCake className="h-4 w-4 shrink-0 text-pink-600" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-800">{c.title}</p>
                      <p className="text-xs text-ink-500">{c.detail}</p>
                    </div>
                    <span className="shrink-0 text-xs text-ink-500">{formatDate(c.date)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}
