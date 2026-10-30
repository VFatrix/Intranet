"use client";

import { useActionState, useEffect, useState } from "react";
import { markAttendance } from "@/app/staff/actions";
import { Alert } from "./ui";
import { IconClock, IconPin } from "./icons";

type Geo = { latitude: number; longitude: number; accuracy: number } | null;
type GeoState = "idle" | "asking" | "ready" | "denied" | "unavailable";

export interface ClockState {
  status: string | null;
  clockIn: string | null;
  clockOut: string | null;
  locationName: string | null;
  inFence: number | null;
  distance: number | null;
  onApprovedLeave: boolean;
  isWorkingDay: boolean;
  dateLabel: string;
}

/**
 * The single most-used control in the app: mark yourself present, with the
 * position the device reports attached to the record.
 *
 * Location is requested up front so the coordinates are already in hand when
 * the button is pressed — asking at submit time makes the button feel broken
 * while the permission prompt sits open.
 */
export function ClockCard({ state, trackLocation }: { state: ClockState; trackLocation: boolean }) {
  const [geo, setGeo] = useState<Geo>(null);
  const [geoState, setGeoState] = useState<GeoState>("idle");
  const [result, action, pending] = useActionState(markAttendance, null as Awaited<ReturnType<typeof markAttendance>> | null);

  useEffect(() => {
    // With location off, never ask. A permission prompt the company has no
    // use for is the fastest way to lose staff's trust in the app.
    if (!trackLocation) return;
    if (!("geolocation" in navigator)) {
      setGeoState("unavailable");
      return;
    }
    setGeoState("asking");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
        setGeoState("ready");
      },
      () => setGeoState("denied"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, [trackLocation]);

  const alreadyIn = Boolean(state.clockIn);
  const done = Boolean(state.clockOut);

  return (
    <section className="card overflow-hidden">
      <div className="bg-gradient-to-br from-brand-700 to-brand-900 px-4 py-5 text-white">
        <p className="text-xs font-medium uppercase tracking-wide text-brand-100">{state.dateLabel}</p>
        <div className="mt-1 flex items-center gap-2.5">
          <IconClock className="h-7 w-7" />
          <span className="text-2xl font-bold">
            {done
              ? `${state.clockIn} – ${state.clockOut}`
              : alreadyIn
                ? `On the clock since ${state.clockIn}`
                : "Not clocked in"}
          </span>
        </div>
        {trackLocation && state.locationName && alreadyIn ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-brand-100">
            <IconPin className="h-4 w-4" />
            {state.inFence === 0
              ? `Off site — ${state.distance} m from ${state.locationName}`
              : `On site at ${state.locationName}`}
          </p>
        ) : null}
      </div>

      <div className="space-y-3 p-4">
        {state.onApprovedLeave ? (
          <Alert tone="info">You are on approved leave today. There is nothing to mark.</Alert>
        ) : !state.isWorkingDay ? (
          <Alert tone="info">
            Today is not a working day. You can still clock in if you are working — it will be recorded.
          </Alert>
        ) : null}

        {trackLocation ? <GeoNotice state={geoState} geo={geo} /> : null}

        {result ? <Alert tone={result.ok ? (result.offSite ? "warn" : "success") : "error"}>{result.message}</Alert> : null}

        {done ? (
          <Alert tone="success">You are clocked out for today. Have a good evening.</Alert>
        ) : (
          <form action={action} className="space-y-3">
            {trackLocation ? (
              <>
                <input type="hidden" name="latitude" value={geo?.latitude ?? ""} />
                <input type="hidden" name="longitude" value={geo?.longitude ?? ""} />
                <input type="hidden" name="accuracy" value={geo?.accuracy ?? ""} />
              </>
            ) : null}

            {alreadyIn ? (
              <button
                type="submit"
                name="action"
                value="clock-out"
                disabled={pending}
                className="btn-primary w-full !py-3.5 !text-base"
              >
                {pending ? "Recording…" : "Clock out"}
              </button>
            ) : (
              <>
                <label htmlFor="notes" className="sr-only">
                  Note
                </label>
                <input
                  id="notes"
                  name="notes"
                  className="field"
                  placeholder="Add a note (optional) — e.g. on site at the depot"
                />

                <button
                  type="submit"
                  name="status"
                  value="PRESENT"
                  disabled={pending}
                  className="btn-primary w-full !py-3.5 !text-base"
                >
                  {pending ? "Recording…" : "Clock in — present at work"}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button type="submit" name="status" value="REMOTE" disabled={pending} className="btn-secondary">
                    Working remotely
                  </button>
                  <button type="submit" name="status" value="ABSENT" disabled={pending} className="btn-secondary">
                    Mark me absent
                  </button>
                </div>
                <p className="text-center text-xs text-ink-500">
                  Absent without approved leave is unpaid. If you are ill, apply for sick leave and attach your
                  sick note.
                </p>
              </>
            )}
          </form>
        )}
      </div>
    </section>
  );
}

function GeoNotice({ state, geo }: { state: GeoState; geo: Geo }) {
  if (state === "ready" && geo) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-ink-500">
        <IconPin className="h-3.5 w-3.5 text-emerald-600" />
        Location found, accurate to about {Math.round(geo.accuracy)} m.
      </p>
    );
  }
  if (state === "asking") {
    return <p className="text-xs text-ink-500">Finding your location…</p>;
  }
  if (state === "denied") {
    return (
      <Alert tone="warn">
        Location is switched off for this app, so your clock-in will be recorded without one. To turn it back on,
        allow location for this site in your browser settings.
      </Alert>
    );
  }
  if (state === "unavailable") {
    return <Alert tone="warn">This device cannot provide a location. Your clock-in will be recorded without one.</Alert>;
  }
  return null;
}
