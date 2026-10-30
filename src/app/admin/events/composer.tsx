"use client";

import { useActionState, useState } from "react";
import { addEvent, type EventState } from "./actions";
import { Alert, Card, ErrorList } from "@/components/ui";

const TYPES = [
  { value: "WORKING_SATURDAY", label: "Working Saturday", hint: "Counts as a working day: expected on the attendance register, and leave taken on it is deducted." },
  { value: "COMPANY_EVENT", label: "Company event", hint: "Year-end functions, briefings, anything social." },
  { value: "TRAINING", label: "Training", hint: "Courses and refreshers." },
  { value: "DEADLINE", label: "Deadline", hint: "Payroll cut-offs and submission dates." },
  { value: "SHUTDOWN", label: "Shutdown", hint: "Offices closed. Use the end date for a period." },
  { value: "OTHER", label: "Other", hint: "" },
];

export function EventComposer({ departments }: { departments: string[] }) {
  const [state, action, pending] = useActionState(addEvent, { errors: [] } as EventState);
  const [type, setType] = useState("WORKING_SATURDAY");
  const [open, setOpen] = useState(false);

  const selected = TYPES.find((t) => t.value === type)!;

  if (!open) {
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink-800">Add to the calendar</p>
            <p className="mt-0.5 text-sm text-ink-500">
              A working Saturday, a training day, a shutdown or a deadline.
            </p>
          </div>
          <button onClick={() => setOpen(true)} className="btn-primary">
            Add an event
          </button>
        </div>
        {state.ok ? (
          <div className="mt-3">
            <Alert tone="success">Added. It is now on everyone&rsquo;s calendar.</Alert>
          </div>
        ) : null}
      </Card>
    );
  }

  return (
    <Card title="New calendar entry">
      <form action={action} className="space-y-4">
        <ErrorList errors={state.errors} />

        <div>
          <label htmlFor="eventType" className="label">
            What kind of entry?
          </label>
          <select id="eventType" name="eventType" className="field" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {selected.hint ? <p className="mt-1 text-xs text-ink-500">{selected.hint}</p> : null}
        </div>

        <div>
          <label htmlFor="title" className="label">
            Title
          </label>
          <input
            id="title"
            name="title"
            required
            className="field"
            placeholder={type === "WORKING_SATURDAY" ? "Working Saturday — month-end stock count" : "What is happening?"}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="eventDate" className="label">
              Date
            </label>
            <input id="eventDate" name="eventDate" type="date" required className="field" />
          </div>
          <div>
            <label htmlFor="endDate" className="label">
              End date (for a period)
            </label>
            <input id="endDate" name="endDate" type="date" className="field" />
          </div>
          <div>
            <label htmlFor="startTime" className="label">
              Starts at
            </label>
            <input id="startTime" name="startTime" type="time" className="field" />
          </div>
          <div>
            <label htmlFor="endTime" className="label">
              Ends at
            </label>
            <input id="endTime" name="endTime" type="time" className="field" />
          </div>
        </div>

        <div>
          <label htmlFor="department" className="label">
            Who does it apply to?
          </label>
          <input id="department" name="department" list="event-departments" className="field" placeholder="Leave blank for everyone" />
          <datalist id="event-departments">
            {departments.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </div>

        <div>
          <label htmlFor="description" className="label">
            Detail
          </label>
          <textarea id="description" name="description" rows={3} className="field" placeholder="What staff need to know." />
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => setOpen(false)} className="btn-secondary justify-center">
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Adding…" : "Add to the calendar"}
          </button>
        </div>
      </form>
    </Card>
  );
}
