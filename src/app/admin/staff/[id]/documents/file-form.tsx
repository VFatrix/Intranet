"use client";

import { useActionState, useState } from "react";
import { fileDocument, removeDocument } from "../../actions";
import { Alert, Card } from "@/components/ui";

const CATEGORIES = [
  { value: "CONTRACT", label: "Employment contract", staffVisible: true, ack: true, note: "The signed contract of employment." },
  { value: "EMPLOYMENT_LETTER", label: "Letter of employment", staffVisible: true, ack: false, note: "Confirmation of employment, for banks and landlords." },
  { value: "PAYSLIP", label: "Payslip", staffVisible: true, ack: false, note: "Filed by pay period so it lands in the right month." },
  { value: "WARNING_LETTER", label: "Warning letter", staffVisible: true, ack: true, note: "Verbal, written or final. Set a lapse date so it expires on its own." },
  { value: "AOD", label: "Acknowledgement of debt", staffVisible: true, ack: true, note: "Signed acknowledgement supporting a payroll deduction." },
  { value: "POLICY", label: "Policy or handbook", staffVisible: true, ack: true, note: "Anything the employee must confirm they have read." },
  { value: "DISCIPLINARY", label: "Disciplinary record", staffVisible: false, ack: false, note: "Minutes, findings and internal notes. Not shown to the employee." },
  { value: "SICK_NOTE", label: "Sick note", staffVisible: true, ack: false, note: "" },
  { value: "LEAVE_FORM", label: "Leave form", staffVisible: true, ack: false, note: "" },
  { value: "ID_DOCUMENT", label: "Identity document", staffVisible: true, ack: false, note: "" },
  { value: "CERTIFICATE", label: "Certificate or qualification", staffVisible: true, ack: false, note: "" },
  { value: "OTHER", label: "Something else", staffVisible: true, ack: false, note: "" },
];

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export function FileDocumentForm({ userId, name }: { userId: number; name: string }) {
  const [state, action, pending] = useActionState(fileDocument, {} as { error?: string; ok?: string });
  const [category, setCategory] = useState("CONTRACT");

  const selected = CATEGORIES.find((c) => c.value === category)!;
  const now = new Date();
  const years = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];

  return (
    <Card title="File a document">
      <form action={action} className="space-y-4">
        <input type="hidden" name="userId" value={userId} />

        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="category" className="label">
              What kind of document?
            </label>
            <select
              id="category"
              name="category"
              className="field"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            {selected.note ? <p className="mt-1 text-xs text-ink-500">{selected.note}</p> : null}
          </div>

          <div>
            <label htmlFor="title" className="label">
              Title
            </label>
            <input id="title" name="title" className="field" placeholder={`e.g. ${selected.label} — ${name}`} />
          </div>
        </div>

        {category === "PAYSLIP" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="periodMonth" className="label">
                Pay month
              </label>
              <select id="periodMonth" name="periodMonth" className="field" defaultValue={now.getMonth() + 1}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="periodYear" className="label">
                Year
              </label>
              <select id="periodYear" name="periodYear" className="field" defaultValue={now.getFullYear()}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : null}

        {category === "WARNING_LETTER" ? (
          <div>
            <label htmlFor="validUntil" className="label">
              Warning lapses on
            </label>
            <input id="validUntil" name="validUntil" type="date" className="field sm:w-56" />
            <p className="mt-1 text-xs text-ink-500">
              After this date the warning stops counting towards an escalation. Six months is common for a written
              warning, twelve for a final.
            </p>
          </div>
        ) : null}

        <div>
          <label htmlFor="notes" className="label">
            Context
          </label>
          <textarea
            id="notes"
            name="notes"
            rows={2}
            className="field"
            placeholder={
              category === "WARNING_LETTER"
                ? "What the warning is about, and what was agreed."
                : category === "AOD"
                  ? "The amount acknowledged and the repayment terms."
                  : "Anything worth recording alongside the file."
            }
          />
          {selected.ack ? (
            <p className="mt-1 text-xs text-ink-500">This is shown to the employee when they acknowledge the document.</p>
          ) : null}
        </div>

        <div>
          <label htmlFor="file" className="label">
            The file
          </label>
          <input
            id="file"
            type="file"
            name="file"
            required
            accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png,.heic,.webp"
            className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-4 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
          />
          <p className="mt-1 text-xs text-ink-500">PDF, Word, Excel or an image, up to 10 MB.</p>
        </div>

        <div className="space-y-2 rounded-lg bg-ink-100 px-3.5 py-3">
          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              name="staffVisible"
              defaultChecked={selected.staffVisible}
              key={`${category}-visible`}
              className="mt-0.5 h-4 w-4 accent-brand-700"
            />
            <span className="text-sm text-ink-700">
              {name} can see this on their own documents page
              <span className="block text-xs text-ink-500">
                Untick for internal papers such as disciplinary minutes.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              name="requiresAcknowledgement"
              defaultChecked={selected.ack}
              key={`${category}-ack`}
              className="mt-0.5 h-4 w-4 accent-brand-700"
            />
            <span className="text-sm text-ink-700">
              Ask {name} to acknowledge it
              <span className="block text-xs text-ink-500">
                They are prompted until they sign, and the date is recorded — the proof of service you need for a
                warning letter or an AOD.
              </span>
            </span>
          </label>
        </div>

        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>
          {pending ? "Filing…" : "File the document"}
        </button>
      </form>
    </Card>
  );
}

export function DeleteDocumentForm({ documentId }: { documentId: number }) {
  const [state, action, pending] = useActionState(removeDocument, {} as { error?: string; ok?: string });
  return (
    <form action={action}>
      <input type="hidden" name="documentId" value={documentId} />
      {state.error ? <span className="mr-2 text-xs text-red-600">{state.error}</span> : null}
      {state.ok ? <span className="mr-2 text-xs text-emerald-700">{state.ok}</span> : null}
      <button type="submit" disabled={pending} className="text-xs font-semibold text-red-600 hover:underline">
        {pending ? "Deleting…" : "Delete"}
      </button>
    </form>
  );
}
