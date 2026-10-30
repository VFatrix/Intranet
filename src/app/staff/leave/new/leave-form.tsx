"use client";

import { useActionState, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { submitLeaveRequest, type LeaveFormState } from "../actions";
import { Alert, ErrorList } from "@/components/ui";

export interface FormLeaveType {
  id: number;
  code: string;
  name: string;
  description: string;
  requiresDocument: boolean;
  available: number;
  entitlement: number;
  allowNegative: boolean;
  colour: string;
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full !py-3 sm:w-auto" disabled={pending}>
      {pending ? "Submitting…" : "Submit leave application"}
    </button>
  );
}

export function LeaveApplicationForm({
  types,
  defaultContact,
  workWeek,
  workingDayLookup,
}: {
  types: FormLeaveType[];
  defaultContact: string;
  /** The employee's working week: six-day staff work Saturdays. */
  workWeek: 5 | 6;
  /** Holidays and scheduled working Saturdays, resolved on the server. */
  workingDayLookup: { holidays: Record<string, string>; extraWorkingDays: string[] };
}) {
  const [state, action] = useActionState(submitLeaveRequest, { errors: [] } as LeaveFormState);

  const [typeId, setTypeId] = useState(state.values?.leaveTypeId ?? String(types[0]?.id ?? ""));
  const [start, setStart] = useState(state.values?.startDate ?? "");
  const [end, setEnd] = useState(state.values?.endDate ?? "");
  const [halfStart, setHalfStart] = useState(false);
  const [halfEnd, setHalfEnd] = useState(false);

  const selected = types.find((t) => String(t.id) === typeId);

  // Mirrors the server's working-day maths so the day count updates as you
  // type. Parsed as local dates, not UTC, so a timezone never shifts a day.
  const days = useMemo(() => {
    if (!start || !end) return 0;

    const toLocal = (iso: string) => {
      const [y, m, d] = iso.split("-").map(Number);
      return new Date(y, m - 1, d);
    };
    const first = toLocal(start);
    const last = toLocal(end);
    if (last < first) return 0;

    const holidays = new Set(Object.keys(workingDayLookup.holidays));
    const extra = new Set(workingDayLookup.extraWorkingDays);

    let count = 0;
    const cursor = new Date(first);
    while (cursor <= last) {
      const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(
        cursor.getDate(),
      ).padStart(2, "0")}`;
      const day = cursor.getDay();

      const worked =
        !holidays.has(iso) &&
        day !== 0 &&
        (day !== 6 || workWeek === 6 || extra.has(iso));

      if (worked) count++;
      cursor.setDate(cursor.getDate() + 1);
    }

    if (count === 0) return 0;
    if (start === end) return halfStart || halfEnd ? 0.5 : count;
    if (halfStart) count -= 0.5;
    if (halfEnd) count -= 0.5;
    return Math.max(0, count);
  }, [start, end, halfStart, halfEnd, workWeek, workingDayLookup]);

  const overBalance = selected && !selected.allowNegative && days > selected.available;
  const needsDoc = selected?.requiresDocument && (selected.code !== "SICK" || days > 2);

  return (
    <form action={action} className="space-y-5">
      <ErrorList errors={state.errors} />

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">1. What kind of leave?</h2>

        <div className="space-y-2">
          {types.map((t) => (
            <label
              key={t.id}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition ${
                String(t.id) === typeId ? "border-brand-500 bg-brand-50" : "border-ink-200 hover:bg-ink-50"
              }`}
            >
              <input
                type="radio"
                name="leaveTypeId"
                value={t.id}
                checked={String(t.id) === typeId}
                onChange={() => setTypeId(String(t.id))}
                className="mt-1 h-4 w-4 accent-brand-700"
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-semibold text-ink-900">{t.name}</span>
                  <span className="chip bg-white text-ink-600 ring-1 ring-ink-200">
                    {t.allowNegative ? "By arrangement" : `${t.available} day${t.available === 1 ? "" : "s"} available`}
                  </span>
                  {t.entitlement > 0 ? (
                    <span className="chip bg-white text-ink-500 ring-1 ring-ink-200">
                      {t.entitlement} days a year
                    </span>
                  ) : null}
                  {t.requiresDocument ? (
                    <span className="chip bg-amber-100 text-amber-800">Documentation needed</span>
                  ) : null}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-ink-500">{t.description}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">2. When?</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="startDate" className="label">
              First day of leave
            </label>
            <input
              id="startDate"
              name="startDate"
              type="date"
              required
              className="field"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (!end || e.target.value > end) setEnd(e.target.value);
              }}
            />
            <label className="mt-2 flex items-center gap-2 text-sm text-ink-600">
              <input
                type="checkbox"
                name="halfDayStart"
                checked={halfStart}
                onChange={(e) => setHalfStart(e.target.checked)}
                className="h-4 w-4 accent-brand-700"
              />
              Half day
            </label>
          </div>

          <div>
            <label htmlFor="endDate" className="label">
              Last day of leave
            </label>
            <input
              id="endDate"
              name="endDate"
              type="date"
              required
              min={start || undefined}
              className="field"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
            <label className="mt-2 flex items-center gap-2 text-sm text-ink-600">
              <input
                type="checkbox"
                name="halfDayEnd"
                checked={halfEnd}
                onChange={(e) => setHalfEnd(e.target.checked)}
                disabled={!start || start === end}
                className="h-4 w-4 accent-brand-700 disabled:opacity-40"
              />
              Half day
            </label>
          </div>
        </div>

        {days > 0 ? (
          <div className="mt-4 rounded-lg bg-ink-100 px-3.5 py-3">
            <p className="text-sm text-ink-700">
              This request is{" "}
              <strong className="text-ink-900">
                {days} working day{days === 1 ? "" : "s"}
              </strong>
              .{" "}
              {workWeek === 6
                ? "You are on a six-day week, so Saturdays count. Sundays and public holidays do not."
                : "Weekends and public holidays are not counted."}
            </p>
            {selected && !selected.allowNegative ? (
              <p className={`mt-1 text-sm ${overBalance ? "font-semibold text-red-700" : "text-ink-600"}`}>
                {overBalance
                  ? `That is more than the ${selected.available} day(s) you have available.`
                  : `You would have ${Math.round((selected.available - days) * 100) / 100} day(s) left.`}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">3. Details</h2>

        <div className="space-y-4">
          <div>
            <label htmlFor="reason" className="label">
              Reason for the leave
            </label>
            <textarea
              id="reason"
              name="reason"
              rows={3}
              required
              defaultValue={state.values?.reason}
              className="field"
              placeholder="Briefly, why you need the time off"
            />
          </div>

          <div>
            <label htmlFor="handoverNotes" className="label">
              Handover arrangements
            </label>
            <textarea
              id="handoverNotes"
              name="handoverNotes"
              rows={2}
              defaultValue={state.values?.handoverNotes}
              className="field"
              placeholder="Who is covering your work, and anything urgent that falls due while you are away"
            />
            <p className="mt-1 text-xs text-ink-500">
              Requests with cover arranged are approved faster.
            </p>
          </div>

          <div>
            <label htmlFor="contactNumber" className="label">
              Contact number while away
            </label>
            <input
              id="contactNumber"
              name="contactNumber"
              type="tel"
              defaultValue={state.values?.contactNumber ?? defaultContact}
              className="field"
              placeholder="+27 82 000 0000"
            />
          </div>
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-1 text-sm font-semibold text-ink-800">4. Supporting documents</h2>
        <p className="mb-3 text-xs text-ink-500">
          Attach a completed leave form, a medical certificate, or anything else supporting the request. PDF, Word or a
          photo, up to 10 MB each.
        </p>

        {needsDoc ? (
          <Alert tone="warn">
            {selected?.code === "SICK"
              ? "Sick leave over two consecutive days needs a medical certificate. Attach it now — the request cannot be approved without one."
              : `${selected?.name} needs supporting documentation attached.`}
          </Alert>
        ) : null}

        <input
          type="file"
          name="attachments"
          multiple
          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.webp"
          className="mt-3 w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-6 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
        />
        <p className="mt-2 text-xs text-ink-500">
          On a phone, this lets you photograph a paper sick note directly.
        </p>
      </section>

      <section className="card p-4">
        <label className="flex items-start gap-3">
          <input type="checkbox" name="declaration" className="mt-0.5 h-4 w-4 accent-brand-700" />
          <span className="text-sm leading-relaxed text-ink-700">
            I confirm the information above is true and correct, and I understand that leave is not taken until it has
            been approved.
          </span>
        </label>
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href="/staff/leave" className="btn-secondary justify-center">
          Cancel
        </Link>
        <Submit />
      </div>
    </form>
  );
}
