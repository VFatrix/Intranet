import { requireUser } from "@/lib/auth";
import { calendarEntries, monthBounds } from "@/lib/calendar";
import { addDays, today } from "@/lib/dates";
import { Card, PageHeader } from "@/components/ui";
import { AgendaList, MonthCalendar } from "@/components/month-calendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company calendar · Avemel" };

export default async function StaffCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  await requireUser();
  const params = await searchParams;
  const now = new Date();
  const year = Number(params.year) || now.getFullYear();
  const month = Number(params.month) || now.getMonth() + 1;

  const { from, to } = monthBounds(year, month);
  const entries = calendarEntries(from, to);
  const upcoming = calendarEntries(today(), addDays(today(), 45)).filter(
    (e) => e.kind !== "LEAVE" || e.detail.includes("awaiting") === false,
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company calendar"
        subtitle="Who is on leave, public holidays, working Saturdays, company events and birthdays."
      />

      <MonthCalendar year={year} month={month} entries={entries} basePath="/staff/calendar" />

      <Card title="Next 45 days" padded={false}>
        <AgendaList entries={upcoming} emptyText="Nothing scheduled in the next 45 days." />
      </Card>
    </div>
  );
}
