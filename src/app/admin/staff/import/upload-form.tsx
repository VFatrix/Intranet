"use client";

import { useActionState } from "react";
import { uploadStaffFile, type UploadState } from "./actions";
import { Card, ErrorList } from "@/components/ui";

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadStaffFile, { errors: [] } as UploadState);

  return (
    <Card title="Upload a file">
      <form action={action} className="space-y-4">
        <ErrorList errors={state.errors} />

        <input
          type="file"
          name="file"
          required
          accept=".csv,text/csv,text/plain"
          className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-8 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white"
        />

        <p className="text-xs text-ink-500">
          CSV, up to 5 MB. Working from Excel? Use <strong>File → Save As</strong> and choose{" "}
          <strong>CSV (Comma delimited)</strong>.
        </p>

        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>
          {pending ? "Reading the file…" : "Upload and preview"}
        </button>
      </form>
    </Card>
  );
}
