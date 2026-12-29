import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { canViewConfidentialEmployeeData } from "@/lib/permissions";
import { dailySummary, unmarkedStaff, attendanceForDate } from "@/lib/attendance";
import { leaveRequests, outstandingAccrualPeriods, pendingLeaveCount, whoIsOnLeaveToday } from "@/lib/leave";
import { loans } from "@/lib/loans";
import { complianceAlerts, headcount } from "@/lib/users";
import { upcomingCelebrations, calendarEntries } from "@/lib/calendar";
import { activeWarnings } from "@/lib/documents";
import { awaitingVerificationCount, expiringLicences, takeOnQueue } from "@/lib/take-on";
import { pendingRegistrationCount } from "@/lib/registrations";
import { addDays, formatDate, isWorkingDay, today } from "@/lib/dates";
import { locationTrackingEnabled } from "@/lib/settings";
import { Alert, Avatar, Badge, Card, EmptyState, Money, PageHeader, StatTile } from "@/components/ui";
import { IconAlert, IconCake, IconPin } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Back office · Avemel" };

export default async function AdminDashboard() {
 const user = await requireManager();
const canViewConfidential = canViewConfidentialEmployeeData(user.role);
  const t = today();
  const summary = dailySummary(t);
  const unmarked = unmarkedStaff(t);
  const onLeave = whoIsOnLeaveToday();
  const pendingLeave = leaveRequests({ status: "PENDING" }).slice(0, 6);
const pendingLoans = canViewConfidential ? loans({ status: "PENDING" }) : [];
  const people = headcount();
  const alerts = canViewConfidential ? complianceAlerts(45) : [];
  const celebrations = upcomingCelebrations(14);
  const outstanding = outstandingAccrualPeriods();
  const flagged = locationTrackingEnabled()
    ? attendanceForDate(t).filter((r) => r.clock_in_in_fence === 0)
    : [];
  const warnings = canViewConfidential ? activeWarnings() : [];
  const events = calendarEntries(t, addDays(t, 14), { includeLeave: false, includeBirthdays: false });
  const takeOnWaiting = canViewConfidential ? awaitingVerificationCount() : 0;
const newStarters = canViewConfidential ? pendingRegistrationCount() : 0;
const takeOnMissing = canViewConfidential
  ? takeOnQueue().filter((q) => q.status === "NOT_STARTED").length
  : 0;
const licences = canViewConfidential ? expiringLicences(60) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${user.first_name}`}
        subtitle={`${formatDate(t)}${isWorkingDay(t) ? "" : " · not a working day"}`}
      />

      {outstanding.length > 0 ? (
        <Alert tone="warn">
          <span className="flex items-start gap-2">
            <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Leave has not been accrued for {outstanding.length} month{outstanding.length === 1 ? "" : "s"} (
              {outstanding.slice(0, 4).join(", ")}
              {outstanding.length > 4 ? ", …" : ""}). Balances are behind until you run it.{" "}
              <Link href="/admin/balances" className="font-semibold underline">
                Run the monthly accrual
              </Link>
            </span>
          </span>
        </Alert>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="On site today" value={summary.present}
         hint={`${summary.remote} remote`} tone="good"
          href="/admin/attendance" />
        <StatTile
          label="Not yet marked"
          value={summary.unmarked}
          hint={`of ${summary.headcount} staff`}
          tone={summary.unmarked > 0 ? "warn" : "good"}
          href="/admin/attendance"
        />
        <StatTile
          label="Leave to approve"
          value={pendingLeaveCount()}
          tone={pendingLeaveCount() > 0 ? "warn" : "good"}
          href="/admin/leave"
        />
       {canViewConfidential ? (
  <StatTile
    label="Loans to decide"
    value={pendingLoans.length}
    tone={pendingLoans.length > 0 ? "warn" : "good"}
    href="/admin/loans"
  />
) : null}
      </div>

      {newStarters > 0 || takeOnWaiting > 0 || licences.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {newStarters > 0 ? (
            <Alert tone="warn">
              <span className="flex items-start gap-2">
                <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {newStarters} new employee{newStarters === 1 ? " has" : "s have"} registered and cannot sign in
                  until you approve them.{" "}
                  <Link href="/admin/registrations" className="font-semibold underline">
                    Check {newStarters === 1 ? "it" : "them"}
                  </Link>
                </span>
              </span>
            </Alert>
          ) : null}
          {takeOnWaiting > 0 ? (
            <Alert tone="warn">
              <span className="flex items-start gap-2">
                <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {takeOnWaiting} take-on form{takeOnWaiting === 1 ? "" : "s"} waiting to be checked
                  {takeOnMissing > 0 ? `, and ${takeOnMissing} not started` : ""}.{" "}
                  <Link href="/admin/take-on" className="font-semibold underline">
                    Open the queue
                  </Link>
                </span>
              </span>
            </Alert>
          ) : null}
          {licences.length > 0 ? (
            <Alert tone="warn">
              <span className="flex items-start gap-2">
                <IconAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {licences.length} driving licence{licences.length === 1 ? "" : "s"} or PDP
                  {licences.length === 1 ? " expires" : " expire"} within 60 days.{" "}
                  <Link href="/admin/take-on" className="font-semibold underline">
                    See who
                  </Link>
                </span>
              </span>
            </Alert>
          ) : null}
        </div>
      ) : null}

      {flagged.length > 0 ? (
        <Card title={`Clocked in away from site today (${flagged.length})`} padded={false}>
          <ul className="divide-y divide-ink-100">
            {flagged.map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar name={`${r.first_name} ${r.last_name}`} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">
                    {r.first_name} {r.last_name}
                  </p>
                  <p className="flex items-center gap-1 text-xs text-amber-700">
                    <IconPin className="h-3.5 w-3.5" />
                    {r.location_flag_note || "Off site"}
                  </p>
                </div>
                <span className="shrink-0 text-xs tabular-nums text-ink-500">{r.clock_in}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title={`Leave awaiting approval (${pendingLeave.length})`}
          action={
            <Link href="/admin/leave" className="text-xs font-semibold text-brand-700 hover:underline">
              See all
            </Link>
          }
          padded={false}
        >
          {pendingLeave.length === 0 ? (
            <EmptyState title="Nothing waiting" hint="Every leave request has been dealt with." />
          ) : (
            <ul className="divide-y divide-ink-100">
              {pendingLeave.map((r) => (
                <li key={r.id}>
                  <Link href={`/admin/leave/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                    <Avatar name={`${r.first_name} ${r.last_name}`} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {r.first_name} {r.last_name}
                      </p>
                      <p className="truncate text-xs text-ink-500">
                        {r.leave_type_name} · {formatDate(r.start_date)} – {formatDate(r.end_date)} · {r.working_days}d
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
          title={`On leave today (${onLeave.length})`}
          action={
            <Link href="/admin/calendar" className="text-xs font-semibold text-brand-700 hover:underline">
              Calendar
            </Link>
          }
          padded={false}
        >
          {onLeave.length === 0 ? (
            <EmptyState title="Everyone is in" />
          ) : (
            <ul className="divide-y divide-ink-100">
              {onLeave.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <Avatar name={`${r.first_name} ${r.last_name}`} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-900">
                      {r.first_name} {r.last_name}
                    </p>
                    <p className="text-xs text-ink-500">
                      {r.leave_type_name} · back {formatDate(addDays(r.end_date, 1))}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {unmarked.length > 0 ? (
          <Card title={`Not yet marked today (${unmarked.length})`} padded={false}>
            <ul className="divide-y divide-ink-100">
              {unmarked.slice(0, 8).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <Avatar name={`${p.first_name} ${p.last_name}`} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-900">
                      {p.first_name} {p.last_name}
                    </p>
                    <p className="truncate text-xs text-ink-500">
                      {p.job_title} · {p.department}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            {unmarked.length > 8 ? (
              <p className="border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500">
                and {unmarked.length - 8} more —{" "}
                <Link href="/admin/attendance" className="font-semibold text-brand-700 hover:underline">
                  mark them on the register
                </Link>
              </p>
            ) : null}
          </Card>
        ) : null}

        {pendingLoans.length > 0 ? (
          <Card
            title={`Loans awaiting a decision (${pendingLoans.length})`}
            action={
              <Link href="/admin/loans" className="text-xs font-semibold text-brand-700 hover:underline">
                See all
              </Link>
            }
            padded={false}
          >
            <ul className="divide-y divide-ink-100">
              {pendingLoans.map((l) => (
                <li key={l.id}>
                  <Link href={`/admin/loans/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                    <Avatar name={`${l.first_name} ${l.last_name}`} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {l.first_name} {l.last_name}
                      </p>
                      <p className="truncate text-xs text-ink-500">
                        {l.kind === "SALARY_ADVANCE" ? "Advance" : "Loan"} · <Money amount={l.amount_requested} /> over{" "}
                        {l.repayment_months} month{l.repayment_months === 1 ? "" : "s"}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {alerts.length > 0 ? (
          <Card title="Dates coming up that need action" padded={false}>
            <ul className="divide-y divide-ink-100">
              {alerts.map((a) => (
                <li key={`${a.id}-${a.reason}`} className="flex items-center gap-3 px-4 py-3">
                  <IconAlert className="h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-900">
                      {a.first_name} {a.last_name}
                    </p>
                    <p className="text-xs text-ink-500">{a.reason}</p>
                  </div>
                  <span className="shrink-0 text-xs text-ink-500">{formatDate(a.date)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card title="Company" padded={false}>
          <div className="grid grid-cols-3 divide-x divide-ink-100 border-b border-ink-100">
            <Mini label="Active staff" value={people.active} />
            <Mini label="On notice" value={people.onNotice} />
            <Mini label="Departments" value={people.departments} />
          </div>
          <ul className="divide-y divide-ink-100">
            {events.slice(0, 3).map((e, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: e.colour }} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-800">{e.title}</p>
                  <p className="text-xs text-ink-500">{e.detail}</p>
                </div>
                <span className="shrink-0 text-xs text-ink-500">{formatDate(e.date)}</span>
              </li>
            ))}
            {celebrations.slice(0, 3).map((c, i) => (
              <li key={`c${i}`} className="flex items-center gap-3 px-4 py-3">
                <IconCake className="h-4 w-4 shrink-0 text-pink-600" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-800">{c.title}</p>
                  <p className="text-xs text-ink-500">{c.detail}</p>
                </div>
                <span className="shrink-0 text-xs text-ink-500">{formatDate(c.date)}</span>
              </li>
            ))}
            {warnings.length > 0 ? (
              <li className="px-4 py-3">
                <Link href="/admin/documents?category=WARNING_LETTER" className="text-sm font-medium text-amber-700 hover:underline">
                  {warnings.length} active warning letter{warnings.length === 1 ? "" : "s"} on file
                </Link>
              </li>
            ) : null}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-3 py-3 text-center">
      <p className="text-xl font-bold tabular-nums text-ink-900">{value}</p>
      <p className="text-[11px] uppercase tracking-wide text-ink-500">{label}</p>
    </div>
  );
}
