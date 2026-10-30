"use client";

import { useActionState } from "react";
import { acknowledge, uploadOwnDocument } from "./actions";
import { Alert } from "@/components/ui";
import { IconDownload } from "@/components/icons";

export function AcknowledgeForm({
  id,
  title,
  category,
  notes,
  uploadedAt,
}: {
  id: number;
  title: string;
  category: string;
  notes: string;
  uploadedAt: string;
}) {
  const [state, action, pending] = useActionState(acknowledge, {} as { error?: string; ok?: boolean });

  if (state.ok) {
    return <Alert tone="success">Thank you — your acknowledgement of “{title}” has been recorded.</Alert>;
  }

  return (
    <form action={action} className="rounded-lg border border-amber-200 bg-amber-50/60 p-4">
      <input type="hidden" name="id" value={id} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink-900">{title}</p>
          <p className="mt-0.5 text-xs text-ink-600">
            {category} · filed {uploadedAt}
          </p>
        </div>
        <a href={`/api/documents/${id}`} target="_blank" rel="noreferrer" className="btn-secondary !px-3 !py-1.5 !text-xs">
          <IconDownload className="h-3.5 w-3.5" />
          Read it
        </a>
      </div>

      {notes ? <p className="mt-3 whitespace-pre-wrap text-sm text-ink-700">{notes}</p> : null}

      {state.error ? (
        <div className="mt-3">
          <Alert tone="error">{state.error}</Alert>
        </div>
      ) : null}

      <label className="mt-3 flex items-start gap-2.5">
        <input type="checkbox" name="confirm" className="mt-0.5 h-4 w-4 accent-brand-700" />
        <span className="text-sm leading-relaxed text-ink-700">
          I confirm I have read and understood this document. Acknowledging it does not necessarily mean I agree with
          its contents.
        </span>
      </label>

      <input name="note" className="field mt-3" placeholder="Add a comment (optional)" />

      <button type="submit" className="btn-primary mt-3 w-full sm:w-auto" disabled={pending}>
        {pending ? "Recording…" : "Acknowledge"}
      </button>
    </form>
  );
}

export function UploadOwnDocument() {
  const [state, action, pending] = useActionState(uploadOwnDocument, {} as { error?: string; ok?: boolean });

  return (
    <form action={action} className="space-y-3">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">Uploaded. HR can now see it against your record.</Alert> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="category" className="label">
            What is it?
          </label>
          <select id="category" name="category" className="field">
            <option value="SICK_NOTE">Sick note / medical certificate</option>
            <option value="LEAVE_FORM">Completed leave form</option>
            <option value="CERTIFICATE">Certificate or qualification</option>
            <option value="ID_DOCUMENT">Identity document</option>
            <option value="OTHER">Something else</option>
          </select>
        </div>
        <div>
          <label htmlFor="title" className="label">
            Give it a name
          </label>
          <input id="title" name="title" className="field" placeholder="e.g. Sick note — 12 March" />
        </div>
      </div>

      <input
        type="file"
        name="file"
        required
        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.webp"
        className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-4 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
      />

      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>
        {pending ? "Uploading…" : "Upload document"}
      </button>
    </form>
  );
}
