"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { audit, db } from "@/lib/db";
import { applyImport, CREDENTIAL_COLUMN_ERROR, hasCredentialColumns, parseCsv, previewImport, type CreatedAccount } from "@/lib/staff-import";

const MAX_BYTES = 5 * 1024 * 1024;

export interface UploadState {
  errors: string[];
}

/**
 * Parses the upload and holds it as a pending batch. Nothing is written to
 * anybody's record until the preview has been looked at and confirmed.
 */
export async function uploadStaffFile(_prev: UploadState, formData: FormData): Promise<UploadState> {
  const admin = await requireAdmin();
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) return { errors: ["Choose a file to upload."] };
  if (file.size > MAX_BYTES) return { errors: ["The file must be 5 MB or smaller."] };

  const name = file.name.toLowerCase();
  if (!name.endsWith(".csv") && !name.endsWith(".txt")) {
    return {
      errors: [
        "Upload a CSV file. In Excel, use File → Save As and choose “CSV (Comma delimited)”.",
      ],
    };
  }

  const csv = await file.text();
  let rows;
  try {
    rows = parseCsv(csv, { staffOnly: true });
  } catch {
    return { errors: [CREDENTIAL_COLUMN_ERROR] };
  }
  if (rows.length === 0) return { errors: ["That file has a header but no rows of staff."] };

  const preview = previewImport(rows);
  if (preview.fileErrors.length > 0) return { errors: preview.fileErrors };

  const info = db()
    .prepare(
      `INSERT INTO staff_import_batches (filename, uploaded_by, row_count, payload, status)
       VALUES (?, ?, ?, ?, 'PENDING')`,
    )
    .run(file.name, admin.id, rows.length, JSON.stringify(rows));

  audit(admin.id, "STAFF_IMPORT_UPLOADED", "staff_import_batches", info.lastInsertRowid, `${rows.length} rows`);

  redirect(`/admin/staff/import/${info.lastInsertRowid}`);
}

export interface ApplyState {
  error?: string;
  created?: CreatedAccount[];
  updated?: number;
  skipped?: string[];
}

export async function applyStaffImport(_prev: ApplyState, formData: FormData): Promise<ApplyState> {
  const admin = await requireAdmin();
  const batchId = Number(formData.get("batchId"));
  const connection = db();

  const state = connection.transaction((): ApplyState => {
    const batch = connection.prepare(`SELECT payload, status FROM staff_import_batches WHERE id = ?`).get(batchId) as
      | { payload: string; status: string }
      | undefined;

    if (!batch) return { error: "That upload no longer exists." };
    if (batch.status !== "PENDING") return { error: "That upload has already been dealt with." };

    const rows = JSON.parse(batch.payload) as Record<string, string>[];
    if (hasCredentialColumns(rows)) return { error: CREDENTIAL_COLUMN_ERROR };
    const result = applyImport(rows, admin.id);

    connection.prepare(
      `UPDATE staff_import_batches
       SET status = 'APPLIED', applied_at = datetime('now'), applied_by = ?, summary = ?
       WHERE id = ?`,
    ).run(admin.id, `${result.created.length} created, ${result.updated.length} updated, ${result.skipped.length} skipped`, batchId);

    return { created: result.created, updated: result.updated.length, skipped: result.skipped };
  }).immediate();
  if (state.error) return state;

  revalidatePath("/admin/staff");
  revalidatePath("/admin/staff/import");
  revalidatePath(`/admin/staff/import/${batchId}`);

  return state;
}

export async function discardStaffImport(formData: FormData) {
  const admin = await requireAdmin();
  const batchId = Number(formData.get("batchId"));

  db()
    .prepare(`UPDATE staff_import_batches SET status = 'DISCARDED' WHERE id = ? AND status = 'PENDING'`)
    .run(batchId);

  audit(admin.id, "STAFF_IMPORT_DISCARDED", "staff_import_batches", batchId);
  redirect("/admin/staff/import");
}
