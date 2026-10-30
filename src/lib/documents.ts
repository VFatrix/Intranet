import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { audit, db } from "./db";
import type { DocumentCategory, StaffDocument, User } from "./types";

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "data/uploads");
const MAX_BYTES = 10 * 1024 * 1024;

const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

export const CATEGORY_LABELS: Record<DocumentCategory, string> = {
  CONTRACT: "Employment contract",
  TAKE_ON_FORM: "Signed take-on form",
  EMPLOYMENT_LETTER: "Letter of employment",
  PAYSLIP: "Payslip",
  ID_DOCUMENT: "Identity document",
  CERTIFICATE: "Certificate / qualification",
  SICK_NOTE: "Sick note",
  LEAVE_FORM: "Leave form",
  WARNING_LETTER: "Warning letter",
  AOD: "Acknowledgement of debt",
  POLICY: "Policy / handbook",
  DISCIPLINARY: "Disciplinary record",
  OTHER: "Other",
};

/** Categories the employee is expected to sign off on when filed. */
export const ACKNOWLEDGEMENT_CATEGORIES: DocumentCategory[] = ["WARNING_LETTER", "AOD", "POLICY"];

/** Categories only the back office may file. */
export const ADMIN_ONLY_CATEGORIES: DocumentCategory[] = [
  "CONTRACT", "EMPLOYMENT_LETTER", "PAYSLIP", "WARNING_LETTER", "AOD", "POLICY", "DISCIPLINARY",
];

/** Categories staff may upload for themselves. */
export const STAFF_UPLOAD_CATEGORIES: DocumentCategory[] = [
  "SICK_NOTE", "LEAVE_FORM", "ID_DOCUMENT", "CERTIFICATE", "TAKE_ON_FORM", "OTHER",
];

export interface SaveDocumentInput {
  userId: number;
  category: DocumentCategory;
  title: string;
  file: File;
  periodYear?: number | null;
  periodMonth?: number | null;
  leaveRequestId?: number | null;
  loanId?: number | null;
  staffVisible?: boolean;
  requiresAcknowledgement?: boolean;
  notes?: string;
  validUntil?: string | null;
  uploadedBy: number;
}

export async function saveDocument(input: SaveDocumentInput): Promise<{ id: number } | { error: string }> {
  const file = input.file;
  if (!file || file.size === 0) return { error: "Choose a file to upload." };
  if (file.size > MAX_BYTES) return { error: "Files must be 10 MB or smaller." };
  if (file.type && !ALLOWED_MIME.has(file.type)) {
    return { error: "Only PDF, Word, Excel and image files can be uploaded." };
  }

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });

  // Store under an opaque name so the original filename can never be used to
  // traverse the filesystem or guess another employee's document.
  const ext = path.extname(file.name).slice(0, 10).replace(/[^a-zA-Z0-9.]/g, "");
  const storedName = `${crypto.randomBytes(20).toString("hex")}${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(path.join(UPLOAD_DIR, storedName), buffer);

  const requiresAck =
    input.requiresAcknowledgement ?? ACKNOWLEDGEMENT_CATEGORIES.includes(input.category);

  const info = db()
    .prepare(
      `INSERT INTO documents
        (user_id, category, title, original_name, stored_name, mime_type, size_bytes,
         period_year, period_month, leave_request_id, loan_id, staff_visible,
         requires_acknowledgement, notes, valid_until, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.userId,
      input.category,
      input.title.trim() || file.name,
      file.name,
      storedName,
      file.type || "application/octet-stream",
      file.size,
      input.periodYear ?? null,
      input.periodMonth ?? null,
      input.leaveRequestId ?? null,
      input.loanId ?? null,
      input.staffVisible === false ? 0 : 1,
      requiresAck ? 1 : 0,
      input.notes ?? "",
      input.validUntil || null,
      input.uploadedBy,
    );

  audit(input.uploadedBy, "DOCUMENT_UPLOADED", "documents", info.lastInsertRowid, `${input.category} for user ${input.userId}`);
  return { id: Number(info.lastInsertRowid) };
}

export function documentsFor(userId: number, opts: { staffView?: boolean; category?: DocumentCategory } = {}) {
  const where = ["d.user_id = ?"];
  const params: unknown[] = [userId];
  if (opts.staffView) where.push("d.staff_visible = 1");
  if (opts.category) {
    where.push("d.category = ?");
    params.push(opts.category);
  }
  return db()
    .prepare(
      `SELECT d.*, u.first_name || ' ' || u.last_name AS uploaded_by_name
       FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE ${where.join(" AND ")}
       ORDER BY COALESCE(d.period_year, 9999) DESC, COALESCE(d.period_month, 99) DESC, d.uploaded_at DESC`,
    )
    .all(...params) as (StaffDocument & { uploaded_by_name: string | null })[];
}

export function documentById(id: number): StaffDocument | undefined {
  return db().prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as StaffDocument | undefined;
}

export function documentsForLeaveRequest(leaveRequestId: number) {
  return db()
    .prepare(`SELECT * FROM documents WHERE leave_request_id = ? ORDER BY uploaded_at`)
    .all(leaveRequestId) as StaffDocument[];
}

/** A document is readable by its owner (if visible to staff) or by the back office. */
export function canRead(doc: StaffDocument, viewer: User): boolean {
  if (viewer.role === "ADMIN") return true;
  if (viewer.role === "MANAGER") return true;
  return doc.user_id === viewer.id && doc.staff_visible === 1;
}

export function readFile(doc: StaffDocument): Buffer {
  // Re-derive the path from the stored name only; never trust user input here.
  const safe = path.basename(doc.stored_name);
  return fs.readFileSync(path.join(UPLOAD_DIR, safe));
}

export function deleteDocument(actorId: number, id: number): void {
  const doc = documentById(id);
  if (!doc) return;
  const file = path.join(UPLOAD_DIR, path.basename(doc.stored_name));
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db().prepare(`DELETE FROM documents WHERE id = ?`).run(id);
  audit(actorId, "DOCUMENT_DELETED", "documents", id, doc.title);
}

/** Employee signs off that they have seen a warning letter, AOD or policy. */
export function acknowledgeDocument(userId: number, id: number, note: string): boolean {
  const doc = documentById(id);
  if (!doc || doc.user_id !== userId || doc.acknowledged_at) return false;
  db()
    .prepare(`UPDATE documents SET acknowledged_at = datetime('now'), acknowledgement_note = ? WHERE id = ?`)
    .run(note, id);
  audit(userId, "DOCUMENT_ACKNOWLEDGED", "documents", id, doc.title);
  return true;
}

export function pendingAcknowledgements(userId: number) {
  return db()
    .prepare(
      `SELECT * FROM documents
       WHERE user_id = ? AND requires_acknowledgement = 1 AND acknowledged_at IS NULL AND staff_visible = 1
       ORDER BY uploaded_at DESC`,
    )
    .all(userId) as StaffDocument[];
}

/** Active (not lapsed) warning letters — what a disciplinary escalation rests on. */
export function activeWarnings(userId?: number) {
  const where = ["d.category = 'WARNING_LETTER'", "(d.valid_until IS NULL OR d.valid_until >= date('now'))"];
  const params: unknown[] = [];
  if (userId) {
    where.push("d.user_id = ?");
    params.push(userId);
  }
  return db()
    .prepare(
      `SELECT d.*, u.first_name, u.last_name, u.employee_number
       FROM documents d JOIN users u ON u.id = d.user_id
       WHERE ${where.join(" AND ")} ORDER BY d.uploaded_at DESC`,
    )
    .all(...params) as (StaffDocument & { first_name: string; last_name: string; employee_number: string })[];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
