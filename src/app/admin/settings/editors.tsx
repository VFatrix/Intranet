"use client";

import { useActionState, useState } from "react";
import { addHoliday, deleteLocation, saveDivision, saveLeaveType, saveLocation, setAccrualFrom, setLocationTracking, setSelfRegistration } from "./actions";
import { Alert } from "@/components/ui";
import type { Division, LeaveType, OfficeLocation } from "@/lib/types";

type Result = { error?: string; ok?: string };

export function LeaveTypeEditor({ types }: { types: LeaveType[] }) {
  const [state, action, pending] = useActionState(saveLeaveType, {} as Result);
  const [editing, setEditing] = useState<number | null>(null);

  return (
    <div className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {types.map((t) =>
          editing === t.id ? (
            <li key={t.id} className="bg-brand-50/40 p-3.5">
              <form action={action} className="space-y-3">
                <input type="hidden" name="id" value={t.id} />

                <Field label="Name" name="name" defaultValue={t.name} />

                <div>
                  <label className="label">Description</label>
                  <input name="description" defaultValue={t.description} className="field" />
                </div>

                <div className="rounded-lg bg-white p-3 ring-1 ring-ink-200">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
                    Entitlement, days a year
                  </p>
                  <p className="mb-3 text-xs text-ink-500">
                    Stated separately for the two working weeks. Somebody on a six-day week spends a day of leave on
                    a Saturday, so they need more days to be off for the same length of time. Each employee accrues a
                    twelfth of whichever figure applies to them.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Five-day week"
                      name="entitlement5"
                      type="number"
                      step="0.5"
                      defaultValue={String(t.entitlement_days_5day)}
                    />
                    <Field
                      label="Six-day week"
                      name="entitlement6"
                      type="number"
                      step="0.5"
                      defaultValue={String(t.entitlement_days_6day)}
                    />
                    <Field
                      label="Ceiling, five-day (0 for none)"
                      name="maxBalance5"
                      type="number"
                      step="0.5"
                      defaultValue={String(t.max_balance_5day)}
                    />
                    <Field
                      label="Ceiling, six-day (0 for none)"
                      name="maxBalance6"
                      type="number"
                      step="0.5"
                      defaultValue={String(t.max_balance_6day)}
                    />
                  </div>

                  <div className="mt-3">
                    <label htmlFor="cycleMonths" className="label">
                      Entitlement cycle
                    </label>
                    <select id="cycleMonths" name="cycleMonths" defaultValue={String(t.cycle_months)} className="field">
                      <option value="0">None — the balance simply carries on</option>
                      <option value="12">Twelve months — resets every year</option>
                      <option value="36">Thirty-six months — a rolling three-year cycle</option>
                    </select>
                    <p className="mt-1 text-xs text-ink-500">
                      Measured from each employee&rsquo;s own start date, not the calendar. At the end of a cycle
                      whatever is unused is forfeited and a fresh entitlement begins.
                    </p>
                  </div>

                  <div className="mt-3">
                    <label htmlFor="carryOverMonths" className="label">
                      How long a day may be carried
                    </label>
                    <select
                      id="carryOverMonths"
                      name="carryOverMonths"
                      defaultValue={String(t.carry_over_months)}
                      className="field"
                    >
                      <option value="0">Indefinitely</option>
                      <option value="12">One year</option>
                      <option value="24">Two years</option>
                      <option value="36">Three years</option>
                    </select>
                    <p className="mt-1 text-xs text-ink-500">
                      For leave that carries over rather than resetting. A day left unused for longer than this
                      expires at the next monthly run. Leave is always taken oldest first, so it is the oldest days
                      that go.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4">
                  <Check name="requiresDocument" label="Needs supporting documentation" defaultChecked={t.requires_document === 1} />
                  <Check name="allowNegative" label="May go below zero" defaultChecked={t.allow_negative === 1} />
                  <Check name="active" label="Available to staff" defaultChecked={t.active === 1} />
                </div>

                <div className="flex gap-2">
                  <button type="submit" className="btn-primary !py-2 !text-xs" disabled={pending}>
                    {pending ? "Saving…" : "Save"}
                  </button>
                  <button type="button" onClick={() => setEditing(null)} className="btn-secondary !py-2 !text-xs">
                    Cancel
                  </button>
                </div>
              </form>
            </li>
          ) : (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium text-ink-900">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.colour }} />
                  {t.name}
                  {t.active === 0 ? <span className="chip bg-ink-200 text-ink-600">Not in use</span> : null}
                </p>
                <p className="mt-0.5 text-xs text-ink-500">
                  {t.entitlement_days_5day > 0 || t.entitlement_days_6day > 0
                    ? `${t.entitlement_days_5day} days a year on a five-day week, ${t.entitlement_days_6day} on a six-day`
                    : "Does not accrue"}
                  {t.max_balance_5day > 0 ? ` · ceiling ${t.max_balance_5day} / ${t.max_balance_6day}` : ""}
                  {t.cycle_months > 0
                    ? ` · ${t.cycle_months === 12 ? "resets yearly" : `rolling ${t.cycle_months}-month cycle`}`
                    : ""}
                  {t.cycle_months === 0 && t.carry_over_months > 0
                    ? ` · carried for ${t.carry_over_months / 12} year${t.carry_over_months === 12 ? "" : "s"}`
                    : ""}
                  {t.requires_document === 1 ? " · documentation required" : ""}
                </p>
              </div>
              <button onClick={() => setEditing(t.id)} className="text-xs font-semibold text-brand-700 hover:underline">
                Edit
              </button>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

export function AccrualFromEditor({ value }: { value: string }) {
  const [state, action, pending] = useActionState(setAccrualFrom, {} as Result);

  return (
    <form action={action} className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="accrualFrom" className="label">
            Accrual starts from
          </label>
          <input id="accrualFrom" name="accrualFrom" type="month" defaultValue={value} className="field !w-auto" />
        </div>
        <button type="submit" className="btn-secondary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="text-xs text-ink-500">
        Months before this are never accrued, however far back somebody&rsquo;s start date goes. Their leave up to
        go-live is entered as an opening balance on their record instead — the figure payroll has on the books.
      </p>
    </form>
  );
}

export function LocationTrackingToggle({ enabled, siteCount }: { enabled: boolean; siteCount: number }) {
  const [state, action, pending] = useActionState(setLocationTracking, {} as Result);

  return (
    <div className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <Alert tone={enabled ? "success" : "info"}>
        {enabled ? (
          <>
            <strong>Location is being recorded.</strong> Each clock-in is matched against your sites, and one taken
            away from them is flagged for HR — never refused.
          </>
        ) : (
          <>
            <strong>Location is not being recorded.</strong> Staff mark themselves present and nothing about where
            they are is captured. Nobody is asked for permission.
          </>
        )}
      </Alert>

      {!enabled ? (
        <p className="text-sm text-ink-600">
          Browsers only hand out a location over HTTPS. Until the app is served over a proper certificate, switching
          this on would ask staff for a permission that could never be honoured, and every clock-in would record no
          position anyway. Turn it on once the app has HTTPS and your real sites are set below.
        </p>
      ) : null}

      <form action={action}>
        <label className="flex items-center gap-2.5">
          <input type="checkbox" name="enabled" defaultChecked={enabled} className="h-4 w-4 accent-brand-700" />
          <span className="text-sm text-ink-700">
            Record where staff are when they clock in
            {siteCount === 0 ? (
              <span className="block text-xs text-amber-700">Add a site below before turning this on.</span>
            ) : null}
          </span>
        </label>
        <button type="submit" className="btn-secondary mt-3" disabled={pending}>
          {pending ? "Saving…" : "Save this setting"}
        </button>
      </form>
    </div>
  );
}

export function SelfRegistrationToggle({ enabled }: { enabled: boolean }) {
  const [state, action, pending] = useActionState(setSelfRegistration, {} as Result);

  return (
    <div className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <Alert tone={enabled ? "success" : "info"}>
        {enabled ? (
          <>
            <strong>The sign-in page offers a Register button.</strong> A new starter fills in the take-on form
            themselves and it waits for you under New registrations.
          </>
        ) : (
          <>
            <strong>The Register button is hidden.</strong> New employees are added from the staff directory, and
            they fill in their take-on form once they can sign in.
          </>
        )}
      </Alert>

      <p className="text-sm text-ink-600">
        Registering creates nothing on its own. No account exists, nobody can sign in, and nothing reaches the staff
        directory or payroll until an administrator approves it and sets the employee number, working week and pay.
      </p>

      <form action={action}>
        <label className="flex items-center gap-2.5">
          <input type="checkbox" name="enabled" defaultChecked={enabled} className="h-4 w-4 accent-brand-700" />
          <span className="text-sm text-ink-700">Let new starters register themselves for approval</span>
        </label>
        <button type="submit" className="btn-secondary mt-3" disabled={pending}>
          {pending ? "Saving…" : "Save this setting"}
        </button>
      </form>
    </div>
  );
}

export function LocationEditor({ sites }: { sites: OfficeLocation[] }) {
  const [state, action, pending] = useActionState(saveLocation, {} as Result);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [coords, setCoords] = useState<{ lat: string; lng: string } | null>(null);

  function useMyLocation() {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setCoords({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }),
      () => setCoords(null),
      { enableHighAccuracy: true },
    );
  }

  const site = typeof editing === "number" ? sites.find((s) => s.id === editing) : undefined;

  return (
    <div className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {sites.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink-900">
                {s.name}
                {s.active === 0 ? <span className="ml-2 chip bg-ink-200 text-ink-600">Not in use</span> : null}
              </p>
              <p className="mt-0.5 text-xs text-ink-500">
                {s.address ? `${s.address} · ` : ""}
                {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)} · {s.radius_metres} m radius
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => setEditing(s.id)} className="text-xs font-semibold text-brand-700 hover:underline">
                Edit
              </button>
              <form action={deleteLocation}>
                <input type="hidden" name="id" value={s.id} />
                <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">
                  Remove
                </button>
              </form>
            </div>
          </li>
        ))}
        {sites.length === 0 ? (
          <li className="px-3.5 py-3 text-sm text-ink-500">
            No sites yet. Without one, clock-ins are recorded but never judged as on or off site.
          </li>
        ) : null}
      </ul>

      {editing === null ? (
        <button onClick={() => setEditing("new")} className="btn-secondary">
          Add a site
        </button>
      ) : (
        <form action={action} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3.5">
          {site ? <input type="hidden" name="id" value={site.id} /> : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Site name" name="name" defaultValue={site?.name ?? ""} />
            <Field label="Street address" name="address" defaultValue={site?.address ?? ""} />
            <Field
              label="Latitude"
              name="latitude"
              type="number"
              step="0.000001"
              key={`lat-${coords?.lat}`}
              defaultValue={coords?.lat ?? (site ? String(site.latitude) : "")}
            />
            <Field
              label="Longitude"
              name="longitude"
              type="number"
              step="0.000001"
              key={`lng-${coords?.lng}`}
              defaultValue={coords?.lng ?? (site ? String(site.longitude) : "")}
            />
            <Field
              label="Radius in metres"
              name="radius"
              type="number"
              defaultValue={String(site?.radius_metres ?? 250)}
            />
            <div className="flex items-end">
              <Check name="active" label="In use" defaultChecked={site ? site.active === 1 : true} />
            </div>
          </div>

          <p className="text-xs text-ink-500">
            Stand at the premises and tap below to fill the coordinates from this device — far easier than looking them
            up. A radius of 150–300 m suits most sites; a yard or depot may need more.
          </p>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={useMyLocation} className="btn-secondary !py-2 !text-xs">
              Use my current location
            </button>
            <button type="submit" className="btn-primary !py-2 !text-xs" disabled={pending}>
              {pending ? "Saving…" : "Save the site"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setCoords(null);
              }}
              className="btn-secondary !py-2 !text-xs"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function HolidayEditor() {
  const [state, action, pending] = useActionState(addHoliday, {} as Result);

  return (
    <form action={action} className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <div className="flex flex-wrap gap-2">
        <input type="date" name="date" required className="field !w-auto" />
        <input name="name" required placeholder="Name of the holiday" className="field min-w-48 flex-1" />
        <button type="submit" className="btn-secondary" disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </button>
      </div>
    </form>
  );
}

export function DivisionEditor({ divisions }: { divisions: (Division & { headcount: number })[] }) {
  const [state, action, pending] = useActionState(saveDivision, {} as Result);
  const [editing, setEditing] = useState<number | "new" | null>(null);

  const division = typeof editing === "number" ? divisions.find((d) => d.id === editing) : undefined;

  return (
    <div className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {divisions.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-ink-900">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: d.colour }} />
                {d.name}
                <span className="chip bg-ink-100 text-ink-600">{d.code}</span>
                {d.active === 0 ? <span className="chip bg-ink-200 text-ink-600">Not in use</span> : null}
              </p>
              <p className="mt-0.5 text-xs text-ink-500">
                {d.legal_name ? `${d.legal_name} · ` : ""}
                {d.headcount} employee{d.headcount === 1 ? "" : "s"}
              </p>
            </div>
            <button onClick={() => setEditing(d.id)} className="text-xs font-semibold text-brand-700 hover:underline">
              Edit
            </button>
          </li>
        ))}
      </ul>

      {editing === null ? (
        <button onClick={() => setEditing("new")} className="btn-secondary">
          Add a division
        </button>
      ) : (
        <form action={action} className="space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3.5">
          {division ? <input type="hidden" name="id" value={division.id} /> : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Code" name="code" defaultValue={division?.code ?? ""} />
            <Field label="Trading name" name="name" defaultValue={division?.name ?? ""} />
            <Field label="Registered entity" name="legalName" defaultValue={division?.legal_name ?? ""} />
            <div>
              <label className="label">Colour</label>
              <input type="color" name="colour" defaultValue={division?.colour ?? "#0f766e"} className="field !h-11 !py-1" />
            </div>
          </div>

          <Check name="active" label="In use" defaultChecked={division ? division.active === 1 : true} />

          <div className="flex gap-2">
            <button type="submit" className="btn-primary !py-2 !text-xs" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary !py-2 !text-xs">
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Field({
  label,
  name,
  defaultValue,
  type = "text",
  step,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  type?: string;
  step?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <input id={name} name={name} type={type} step={step} defaultValue={defaultValue} className="field" />
    </div>
  );
}

function Check({ name, label, defaultChecked }: { name: string; label: string; defaultChecked?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm text-ink-700">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="h-4 w-4 accent-brand-700" />
      {label}
    </label>
  );
}
