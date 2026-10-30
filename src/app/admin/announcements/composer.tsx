"use client";

import { useActionState, useState } from "react";
import { postAnnouncement, type AnnouncementState } from "./actions";
import { Alert, Card, ErrorList } from "@/components/ui";

const CATEGORIES = [
  { value: "GENERAL", label: "General" },
  { value: "HR", label: "HR" },
  { value: "POLICY", label: "Policy" },
  { value: "EVENT", label: "Event" },
  { value: "URGENT", label: "Urgent" },
  { value: "IT", label: "IT" },
];

export function AnnouncementComposer() {
  const [state, action, pending] = useActionState(postAnnouncement, { errors: [] } as AnnouncementState);
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink-800">Post an announcement</p>
            <p className="mt-0.5 text-sm text-ink-500">
              It appears in every employee&rsquo;s app straight away, with an unread marker until they open it.
            </p>
          </div>
          <button onClick={() => setOpen(true)} className="btn-primary">
            Write one
          </button>
        </div>
        {state.ok ? (
          <div className="mt-3">
            <Alert tone="success">Posted. Staff will see it the next time they open the app.</Alert>
          </div>
        ) : null}
      </Card>
    );
  }

  return (
    <Card title="New announcement">
      <form action={action} className="space-y-4">
        <ErrorList errors={state.errors} />

        <div>
          <label htmlFor="title" className="label">
            Title
          </label>
          <input id="title" name="title" required className="field" placeholder="What is this about?" />
        </div>

        <div>
          <label htmlFor="body" className="label">
            The announcement
          </label>
          <textarea
            id="body"
            name="body"
            rows={7}
            required
            className="field"
            placeholder={"Write in plain language.\n\nLeave a blank line between paragraphs — they are kept when staff read it."}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="category" className="label">
              Category
            </label>
            <select id="category" name="category" className="field">
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="expiresAt" className="label">
              Hide it after (optional)
            </label>
            <input id="expiresAt" name="expiresAt" type="date" className="field" />
          </div>
        </div>

        <label className="flex items-center gap-2.5">
          <input type="checkbox" name="pinned" className="h-4 w-4 accent-brand-700" />
          <span className="text-sm text-ink-700">Pin it to the top until it is unpinned</span>
        </label>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => setOpen(false)} className="btn-secondary justify-center">
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Posting…" : "Post to all staff"}
          </button>
        </div>
      </form>
    </Card>
  );
}

export function ReadReceipts({ read, total, unread }: { read: number; total: number; unread: string[] }) {
  const [open, setOpen] = useState(false);
  const pct = total === 0 ? 0 : Math.round((read / total) * 100);

  return (
    <div className="mt-3 border-t border-ink-100 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="h-1.5 w-32 overflow-hidden rounded-full bg-ink-200">
          <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xs text-ink-600">
          Opened by {read} of {total} ({pct}%)
        </span>
        {unread.length > 0 ? (
          <button onClick={() => setOpen(!open)} className="text-xs font-semibold text-brand-700 hover:underline">
            {open ? "Hide" : "Who has not"}
          </button>
        ) : null}
      </div>
      {open ? <p className="mt-2 text-xs leading-relaxed text-ink-500">{unread.join(", ")}</p> : null}
    </div>
  );
}
