import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { calendarEntries, monthBounds } from "@/lib/calendar";
import { whoIsOnLeaveToday } from "@/lib/leave";
import { addDays, formatDate, today } from "@/lib/dates";
import { Avatar, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { AgendaList, MonthCalendar } from "@/components/month-calendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave calendar · Avemel" };

export default async function AdminCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  await requireManager();
  const params = await searchParams;
  const now = new Date();
  const year = Number(params.year) || now.getFullYear();
  const month = Number(params.month) || now.getMonth() + 1;

  const { from, to } = monthBounds(year, month);
  const entries = calendarEntries(from, to);
  const onLeave = whoIsOnLeaveToday();
  const nextTwoWeeks = calendarEntries(today(), addDays(today(), 14));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leave calendar"
        subtitle="Approved and pending leave against public holidays, working Saturdays, company events and birthdays."
        action={
          <Link href="/admin/events" className="btn-secondary">
            Manage events
          </Link>
        }
      />

      <MonthCalendar year={year} month={month} entries={entries} basePath="/admin/calendar" />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={`On leave today (${onLeave.length})`} padded={false}>
          {onLeave.length === 0 ? (
            <EmptyState title="Everybody is in" />
          ) : (
            <ul className="divide-y divide-ink-100">
              {onLeave.map((r) => (
                <li key={r.id}>
                  <Link href={`/admin/leave/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                    <Avatar name={`${r.first_name} ${r.last_name}`} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {r.first_name} {r.last_name}
                      </p>
                      <p className="truncate text-xs text-ink-500">
                        {r.leave_type_name} · back {formatDate(addDays(r.end_date, 1))}
                      </p>
                    </div>
                    <Badge value={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Next fortnight" padded={false}>
          <AgendaList entries={nextTwoWeeks} emptyText="Nothing scheduled in the next two weeks." />
        </Card>
      </div>
    </div>
  );
}
