import Link from "next/link";
import { monthGrid } from "@/lib/calendar";
import { MONTH_NAMES, today } from "@/lib/dates";
import type { CalendarEntry } from "@/lib/types";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * One month, with everything that falls in it: leave, public holidays, company
 * events, birthdays and anniversaries. Scrolls sideways on a narrow screen
 * rather than squashing the columns.
 */
export function MonthCalendar({
  year,
  month,
  entries,
  basePath,
  extraQuery = "",
}: {
  year: number;
  month: number;
  entries: CalendarEntry[];
  basePath: string;
  extraQuery?: string;
}) {
  const weeks = monthGrid(year, month);
  const byDate = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
  }

  const prev = month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  const link = (y: number, m: number) => `${basePath}?year=${y}&month=${m}${extraQuery}`;
  const now = today();

  return (
    <div className="card overflow-hidden">
      <header className="flex items-center justify-between gap-3 border-b border-ink-200 px-4 py-3">
        <Link href={link(prev.y, prev.m)} className="btn-secondary !px-3 !py-1.5 !text-xs" aria-label="Previous month">
          ←
        </Link>
        <h2 className="text-sm font-bold text-ink-900">
          {MONTH_NAMES[month - 1]} {year}
        </h2>
        <Link href={link(next.y, next.m)} className="btn-secondary !px-3 !py-1.5 !text-xs" aria-label="Next month">
          →
        </Link>
      </header>

      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-7 border-b border-ink-200 bg-ink-50">
            {WEEKDAYS.map((d) => (
              <div key={d} className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                {d}
              </div>
            ))}
          </div>

          {weeks.map((week, wi) => (
            <div key={wi} className="grid grid-cols-7 border-b border-ink-100 last:border-b-0">
              {week.map((date, di) => {
                const items = date ? (byDate.get(date) ?? []) : [];
                const isToday = date === now;
                const weekend = di >= 5;
                const holiday = items.find((i) => i.kind === "HOLIDAY");

                return (
                  <div
                    key={di}
                    className={`min-h-24 border-r border-ink-100 p-1.5 last:border-r-0 ${
                      !date ? "bg-ink-50/60" : weekend ? "bg-ink-50/40" : ""
                    } ${holiday ? "bg-red-50/60" : ""}`}
                  >
                    {date ? (
                      <>
                        <div className="mb-1 flex items-center justify-between">
                          <span
                            className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold ${
                              isToday ? "bg-brand-700 text-white" : "text-ink-500"
                            }`}
                          >
                            {Number(date.slice(8, 10))}
                          </span>
                        </div>

                        <div className="space-y-0.5">
                          {items.slice(0, 4).map((item, ii) => (
                            <div
                              key={ii}
                              title={`${item.title} — ${item.detail}`}
                              className="truncate rounded px-1 py-0.5 text-[10px] font-medium leading-tight text-white"
                              style={{ background: item.colour }}
                            >
                              {item.kind === "BIRTHDAY" ? "🎂 " : item.kind === "ANNIVERSARY" ? "★ " : ""}
                              {item.title}
                            </div>
                          ))}
                          {items.length > 4 ? (
                            <div className="px-1 text-[10px] font-medium text-ink-500">+{items.length - 4} more</div>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <footer className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-ink-200 px-4 py-2.5 text-[11px] text-ink-600">
        <Legend colour="#0d9488" label="Approved leave" />
        <Legend colour="#94a3b8" label="Leave awaiting approval" />
        <Legend colour="#dc2626" label="Public holiday" />
        <Legend colour="#b45309" label="Working Saturday" />
        <Legend colour="#7c3aed" label="Company event" />
        <Legend colour="#db2777" label="Birthday" />
        <Legend colour="#0d9488" label="Work anniversary" />
      </footer>
    </div>
  );
}

function Legend({ colour, label }: { colour: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colour }} />
      {label}
    </span>
  );
}

/** Vertical agenda — easier to read than a grid on a phone. */
export function AgendaList({ entries, emptyText }: { entries: CalendarEntry[]; emptyText: string }) {
  if (entries.length === 0) return <p className="px-4 py-5 text-sm text-ink-500">{emptyText}</p>;

  const byDate = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
  }

  return (
    <ul className="divide-y divide-ink-100">
      {[...byDate.entries()].map(([date, items]) => (
        <li key={date} className="flex gap-3 px-4 py-3">
          <div className="w-12 shrink-0 text-center">
            <div className="text-[10px] font-semibold uppercase text-ink-400">
              {new Date(date).toLocaleDateString(undefined, { weekday: "short" })}
            </div>
            <div className="text-lg font-bold leading-tight text-ink-900">{Number(date.slice(8, 10))}</div>
            <div className="text-[10px] uppercase text-ink-400">{MONTH_NAMES[Number(date.slice(5, 7)) - 1].slice(0, 3)}</div>
          </div>
          <ul className="min-w-0 flex-1 space-y-1.5">
            {items.map((item, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: item.colour }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink-800">
                    {item.kind === "BIRTHDAY" ? "🎂 " : ""}
                    {item.title}
                  </span>
                  <span className="block text-xs text-ink-500">{item.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
