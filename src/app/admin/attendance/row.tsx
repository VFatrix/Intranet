"use client";

import { useState } from "react";
import { overrideAttendance } from "./actions";
import { Badge } from "@/components/ui";
import { IconPin } from "@/components/icons";

const STATUSES = ["PRESENT", "REMOTE", "LEAVE", "SICK", "ABSENT", "PUBLIC_HOLIDAY"];

export function AttendanceRow(props: {
  userId: number;
  workDate: string;
  name: string;
  meta: string;
  status: string | null;
  clockIn: string | null;
  clockOut: string | null;
  hours: number;
  notes: string;
  source: string;
  locationLabel: string | null;
  offSite: boolean;
  showLocation: boolean;
  inline?: boolean;
}) {
  const [editing, setEditing] = useState(false);

  const form = (
    <form action={overrideAttendance} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={props.userId} />
      <input type="hidden" name="workDate" value={props.workDate} />

      <select name="status" defaultValue={props.status ?? "PRESENT"} className="field !w-auto !py-1.5 !text-xs">
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {s.replace("_", " ").toLowerCase()}
          </option>
        ))}
      </select>
      <input type="time" name="clockIn" defaultValue={props.clockIn ?? ""} className="field !w-auto !py-1.5 !text-xs" />
      <input type="time" name="clockOut" defaultValue={props.clockOut ?? ""} className="field !w-auto !py-1.5 !text-xs" />
      <input
        name="notes"
        defaultValue={props.notes}
        placeholder="Reason for the change"
        className="field !w-40 !py-1.5 !text-xs"
      />
      <button type="submit" className="btn-primary !px-3 !py-1.5 !text-xs">
        Save
      </button>
      {!props.inline ? (
        <button type="button" onClick={() => setEditing(false)} className="btn-secondary !px-3 !py-1.5 !text-xs">
          Cancel
        </button>
      ) : null}
    </form>
  );

  if (props.inline) return form;

  if (editing) {
    return (
      <tr className="bg-brand-50/40">
        <td colSpan={props.showLocation ? 8 : 7} className="px-3 py-3">
          <p className="mb-2 text-xs font-semibold text-ink-700">Correcting {props.name}</p>
          {form}
        </td>
      </tr>
    );
  }

  return (
    <tr className="hover:bg-ink-50">
      <td className="px-3 py-2.5">
        <p className="text-sm font-medium text-ink-900">{props.name}</p>
        <p className="text-xs text-ink-500">{props.meta}</p>
      </td>
      <td className="px-3 py-2.5">
        <Badge value={props.status ?? "ABSENT"} />
      </td>
      <td className="px-3 py-2.5 text-sm tabular-nums text-ink-700">{props.clockIn ?? "—"}</td>
      <td className="px-3 py-2.5 text-sm tabular-nums text-ink-700">{props.clockOut ?? "—"}</td>
      <td className="px-3 py-2.5 text-right text-sm tabular-nums text-ink-700">
        {props.hours ? props.hours.toFixed(1) : "—"}
      </td>
      {props.showLocation ? (
        <td className="px-3 py-2.5">
          {props.locationLabel ? (
            <span className={`inline-flex items-center gap-1 text-xs ${props.offSite ? "text-amber-700" : "text-emerald-700"}`}>
              <IconPin className="h-3.5 w-3.5" />
              {props.locationLabel}
            </span>
          ) : (
            <span className="text-xs text-ink-400">—</span>
          )}
        </td>
      ) : null}
      <td className="max-w-[200px] truncate px-3 py-2.5 text-sm text-ink-500">
        {props.notes || "—"}
        {props.source === "ADMIN" ? <span className="ml-1 text-xs text-ink-400">(edited)</span> : null}
      </td>
      <td className="px-3 py-2.5 text-right">
        <button onClick={() => setEditing(true)} className="text-xs font-semibold text-brand-700 hover:underline">
          Edit
        </button>
      </td>
    </tr>
  );
}
