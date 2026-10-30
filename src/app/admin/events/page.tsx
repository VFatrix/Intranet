import { requireManager } from "@/lib/auth";
import { companyEvents, EVENT_LABELS, upcomingCelebrations } from "@/lib/calendar";
import { departments } from "@/lib/users";
import { formatDate, today } from "@/lib/dates";
import { Card, EmptyState, PageHeader, TableScroll, Td, Th } from "@/components/ui";
import { IconCake } from "@/components/icons";
import { EventComposer } from "./composer";
import { removeEvent } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company calendar · Avemel" };

export default async function EventsPage() {
  await requireManager();
  const events = companyEvents();
  const t = today();
  const upcoming = events.filter((e) => (e.end_date ?? e.event_date) >= t);
  const past = events.filter((e) => (e.end_date ?? e.event_date) < t);
  const celebrations = upcomingCelebrations(60);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company calendar"
        subtitle="Working Saturdays, events, training and deadlines. Everything here shows on every employee's calendar."
      />

      <EventComposer departments={departments()} />

      <Card title={`Coming up (${upcoming.length})`} padded={false}>
        {upcoming.length === 0 ? (
          <EmptyState title="Nothing scheduled" hint="Add a working Saturday, a training day or a company event." />
        ) : (
          <EventTable events={upcoming} />
        )}
      </Card>

      <Card title="Birthdays and work anniversaries — next 60 days" padded={false}>
        {celebrations.length === 0 ? (
          <EmptyState
            title="Nothing in the next 60 days"
            hint="Birthdays come from each employee's date of birth on their record, so nothing needs adding here."
          />
        ) : (
          <ul className="divide-y divide-ink-100">
            {celebrations.map((c, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <IconCake className={`h-4 w-4 shrink-0 ${c.kind === "BIRTHDAY" ? "text-pink-600" : "text-brand-600"}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{c.title}</p>
                  <p className="text-xs text-ink-500">{c.detail}</p>
                </div>
                <span className="shrink-0 text-xs text-ink-500">{formatDate(c.date)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {past.length > 0 ? (
        <Card title={`Past events (${past.length})`} padded={false}>
          <EventTable events={past} />
        </Card>
      ) : null}
    </div>
  );
}

function EventTable({ events }: { events: Awaited<ReturnType<typeof companyEvents>> }) {
  return (
    <TableScroll>
      <table className="w-full min-w-[720px]">
        <thead className="border-b border-ink-200 bg-ink-50">
          <tr>
            <Th>Date</Th>
            <Th>Event</Th>
            <Th>Type</Th>
            <Th>Time</Th>
            <Th>Applies to</Th>
            <Th>{""}</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {events.map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap font-medium text-ink-900">
                {formatDate(e.event_date)}
                {e.end_date ? ` – ${formatDate(e.end_date)}` : ""}
              </Td>
              <Td>
                <p className="font-medium text-ink-800">{e.title}</p>
                {e.description ? <p className="mt-0.5 text-xs text-ink-500">{e.description}</p> : null}
              </Td>
              <Td>
                <span className="chip text-white" style={{ background: e.colour }}>
                  {EVENT_LABELS[e.event_type]}
                </span>
                {e.counts_as_working_day === 1 ? (
                  <span className="ml-1.5 chip bg-amber-100 text-amber-800">Counts as a working day</span>
                ) : null}
              </Td>
              <Td className="whitespace-nowrap">{e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ""}` : "—"}</Td>
              <Td>{e.department || "Everyone"}</Td>
              <Td className="text-right">
                <form action={removeEvent}>
                  <input type="hidden" name="id" value={e.id} />
                  <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">
                    Delete
                  </button>
                </form>
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
