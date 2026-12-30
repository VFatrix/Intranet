import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { fileTypeFromBuffer } from "file-type";
import { audit, db } from "./db";
import type { DocumentCategory, StaffDocument, User } from "./types";
import { documentAccess } from "./document-access";

const UPLOAD_DIR = resolveUploadDirectory(process.env.UPLOAD_DIR ?? "data/uploads");
const MAX_BYTES = 10 * 1024 * 1024;

const ALLOWED_FILE_TYPES: Readonly<Record<string, readonly string[]>> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/heic": [".heic"],
  "image/webp": [".webp"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
};

const PRIVILEGED_CATEGORIES = new Set<DocumentCategory>([
  "CONTRACT", "EMPLOYMENT_LETTER", "PAYSLIP", "WARNING_LETTER", "AOD", "POLICY", "DISCIPLINARY",
]);

function resolveUploadDirectory(value: string): string {
  const directory = path.resolve(value);
  const publicDirectories = [path.resolve("public"), path.resolve(".next/static")];
  for (const publicDirectory of publicDirectories) {
    const relative = path.relative(publicDirectory, directory);
    if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
      throw new Error("UPLOAD_DIR must be outside publicly served directories.");
    }
  }
  return directory;
}

function assertUploadDirectoryPrivate(): void {
  if (!fs.existsSync(UPLOAD_DIR)) return;
  const actual = fs.realpathSync(UPLOAD_DIR);
  for (const candidate of [path.resolve("public"), path.resolve(".next/static")]) {
    if (!fs.existsSync(candidate)) continue;
    const publicRoot = fs.realpathSync(candidate);
    const relative = path.relative(publicRoot, actual);
    if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
      throw new Error("UPLOAD_DIR resolves inside a publicly served directory.");
    }
  }
}

function resolveDocumentPath(storedName: string): string {
  if (!/^[a-f0-9]{40}(?:\.[a-zA-Z0-9.]{0,9})?$/.test(storedName)) {
    throw new Error("Invalid document storage filename.");
  }
  const resolvedPath = path.resolve(UPLOAD_DIR, storedName);
  if (path.dirname(resolvedPath) !== UPLOAD_DIR) throw new Error("Invalid document storage path.");
  return resolvedPath;
}

export function detectOfficeOpenXml(buffer: Buffer): string | undefined {
  const searchStart = Math.max(0, buffer.length - 65_557);
  let endOffset = -1;
  for (let offset = buffer.length - 22; offset >= searchStart; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) return undefined;
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const centralSize = buffer.readUInt32LE(endOffset + 12);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  if (entryCount < 3 || entryCount > 10_000 || centralOffset + centralSize > endOffset) return undefined;

  const entries = new Map<string, { method: number; compressedSize: number; size: number; localOffset: number }>();
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) return undefined;
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const entryEnd = nameStart + nameLength + extraLength + commentLength;
    if (entryEnd > buffer.length || nameLength === 0) return undefined;
    const name = buffer.toString("utf8", nameStart, nameStart + nameLength);
    if (entries.has(name)) return undefined;
    entries.set(name, { method, compressedSize, size, localOffset });
    cursor = entryEnd;
  }

  const contentTypes = entries.get("[Content_Types].xml");
  const relationships = entries.get("_rels/.rels");
  if (!contentTypes || !relationships || contentTypes.size > 65_536 || relationships.size > 65_536) return undefined;
  if (![0, 8].includes(contentTypes.method) || ![0, 8].includes(relationships.method)) return undefined;
  const readEntry = (entry: { method: number; compressedSize: number; size: number; localOffset: number }): string | undefined => {
    if (entry.compressedSize > 65_536 || entry.size > 65_536 || entry.localOffset + 30 > buffer.length) return undefined;
    const offset = entry.localOffset;
    if (buffer.readUInt32LE(offset) !== 0x04034b50) return undefined;
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buffer.length) return undefined;
    const compressed = buffer.subarray(dataStart, dataEnd);
    let raw: Buffer;
    try {
      raw = entry.method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: 65_536 });
    } catch {
      return undefined;
    }
    return raw.length === entry.size ? raw.toString("utf8") : undefined;
  };
  const typesXml = readEntry(contentTypes);
  const relsXml = readEntry(relationships);
  if (!typesXml || !relsXml || !/officeDocument\/2006\/relationships\/officeDocument/.test(relsXml)) return undefined;

  for (const [mainPath, mime] of [
    ["word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ] as const) {
    const expected = mainPath.startsWith("word/")
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    if (entries.has(mainPath) && typesXml.includes(`PartName="/${mainPath}"`) && typesXml.includes(`ContentType="${expected}"`) && relsXml.includes(`Target="${mainPath}"`)) {
      return mime;
    }
  }
  return undefined;
}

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
  const mimeType = file.type.trim().toLowerCase();
  const extension = path.extname(file.name).toLowerCase();
  const allowedExtensions = ALLOWED_FILE_TYPES[mimeType];
  if (!allowedExtensions) {
    return { error: "Only verified PDF, Word, Excel and image files can be uploaded." };
  }
  if (!allowedExtensions.includes(extension)) {
    return { error: "The file extension does not match the declared file type." };
  }

  const conn = db();
  const actor = conn.prepare(`SELECT id, role FROM users WHERE id = ?`).get(input.uploadedBy) as
    | { id: number; role: User["role"] }
    | undefined;
  const target = conn.prepare(`SELECT id FROM users WHERE id = ?`).get(input.userId) as { id: number } | undefined;
  if (!actor || !target) return { error: "The employee or uploading account could not be verified." };
  if (!Object.hasOwn(CATEGORY_LABELS, input.category)) return { error: "Choose a valid document category." };
  if (actor.role !== "ADMIN" && (input.userId !== actor.id || input.staffVisible === false || PRIVILEGED_CATEGORIES.has(input.category))) {
    return { error: "You may only upload staff-visible documents to your own record." };
  }

  if (input.leaveRequestId != null) {
    const leaveRequest = conn.prepare(`SELECT user_id FROM leave_requests WHERE id = ?`).get(input.leaveRequestId) as
      | { user_id: number }
      | undefined;
    if (!leaveRequest || leaveRequest.user_id !== input.userId) return { error: "The leave request could not be verified." };
  }
  if (input.loanId != null) {
    const loan = conn.prepare(`SELECT user_id FROM loans WHERE id = ?`).get(input.loanId) as { user_id: number } | undefined;
    if (!loan || loan.user_id !== input.userId) return { error: "The loan request could not be verified." };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return { error: "The uploaded file could not be read." };
  }
  if (buffer.byteLength !== file.size) return { error: "The uploaded file could not be read completely." };

  let detected: Awaited<ReturnType<typeof fileTypeFromBuffer>>;
  try {
    detected = await fileTypeFromBuffer(buffer);
  } catch {
    return { error: "The uploaded file is invalid or corrupted." };
  }
  const detectedMime = detected?.mime === "application/zip" ? detectOfficeOpenXml(buffer) : detected?.mime;
  if (detectedMime !== mimeType) {
    return { error: "The file content does not match the declared file type." };
  }

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  assertUploadDirectoryPrivate();
  const pendingRecovery = recoverDocumentDeletionStages(conn);
  if (pendingRecovery.length > 0) {
    return { error: `Document storage recovery is pending for ${pendingRecovery.length} staged file(s).` };
  }
  const storedName = `${crypto.randomBytes(20).toString("hex")}${extension}`;
  const filePath = resolveDocumentPath(storedName);
  try {
    fs.writeFileSync(filePath, buffer, { flag: "wx" });
  } catch (error) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (cleanupError) {
      throw new Error(`Upload file creation failed and temporary cleanup failed: ${String(cleanupError)}`, { cause: error });
    }
    throw error;
  }

  const requiresAck =
    input.requiresAcknowledgement ?? ACKNOWLEDGEMENT_CATEGORIES.includes(input.category);

  try {
    const insert = conn.transaction(() => {
      const info = conn.prepare(
        `INSERT INTO documents
          (user_id, category, title, original_name, stored_name, mime_type, size_bytes,
           period_year, period_month, leave_request_id, loan_id, staff_visible,
           requires_acknowledgement, notes, valid_until, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.userId, input.category, input.title.trim() || file.name, file.name, storedName, mimeType, file.size,
        input.periodYear ?? null, input.periodMonth ?? null, input.leaveRequestId ?? null, input.loanId ?? null,
        input.staffVisible === false ? 0 : 1, requiresAck ? 1 : 0, input.notes ?? "", input.validUntil || null,
        input.uploadedBy,
      );
      audit(input.uploadedBy, "DOCUMENT_UPLOADED", "documents", info.lastInsertRowid, `${input.category} for user ${input.userId}`);
      return Number(info.lastInsertRowid);
    });
    const id = insert.immediate();
    return { id };
  } catch (error) {
    try {
      fs.unlinkSync(filePath);
    } catch (cleanupError) {
      throw new Error(`Document metadata was rolled back, but uploaded file cleanup failed at ${storedName}.`, { cause: cleanupError });
    }
    throw error;
  }
}

export function documentsFor(
  userId: number,
  viewer: Pick<User, "id" | "role">,
  opts: { category?: DocumentCategory } = {},
) {
  if (viewer.role !== "ADMIN" && userId !== viewer.id) return [];
  const where = ["d.user_id = ?"];
  const params: unknown[] = [userId];
  if (viewer.role !== "ADMIN") where.push("d.staff_visible = 1");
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

export function documentsForLeaveRequest(leaveRequestId: number, viewer: Pick<User, "id" | "role">) {
  const where = ["d.leave_request_id = ?"];
  const params: unknown[] = [leaveRequestId];
  if (viewer.role !== "ADMIN") {
    where.push("d.user_id = ?", "d.staff_visible = 1");
    params.push(viewer.id);
  }
  return db()
    .prepare(`SELECT * FROM documents d WHERE ${where.join(" AND ")} ORDER BY d.uploaded_at`)
    .all(...params) as StaffDocument[];
}

/** A document is readable by its owner (if visible to staff) or by the back office. */
export function canRead(doc: StaffDocument, viewer: User): boolean {
  return documentAccess(viewer, doc) === "allowed";
}

export function readFile(doc: StaffDocument): Buffer {
  // Re-derive the path from the stored name only; never trust user input here.
  assertUploadDirectoryPrivate();
  recoverDocumentDeletionStages();
  return fs.readFileSync(resolveDocumentPath(doc.stored_name));
}

export async function safeDocumentResponseHeaders(doc: StaffDocument, body: Buffer): Promise<Headers> {
  const detected = await fileTypeFromBuffer(body).catch(() => undefined);
  const detectedMime = detected?.mime === "application/zip" ? detectOfficeOpenXml(body) : detected?.mime;
  const verified = detectedMime === doc.mime_type;
  const previewableImage = verified && ["image/jpeg", "image/png", "image/webp"].includes(doc.mime_type);
  const name = doc.original_name
    .replace(/[\\/\r\n\u0000-\u001f\u007f"']/g, "_")
    .trim()
    .slice(0, 160) || "document";
  const asciiName = name.replace(/[^\x20-\x7e]/g, "_");
  const encodedName = encodeURIComponent(name).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const headers = new Headers({
    "Content-Type": verified ? doc.mime_type : "application/octet-stream",
    "Content-Disposition": `${previewableImage ? "inline" : "attachment"}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; sandbox; base-uri 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  return headers;
}

const DELETE_STAGE_PREFIX = ".document-delete-";

function recoverDocumentDeletionStages(conn = db()): string[] {
  if (!fs.existsSync(UPLOAD_DIR)) return [];
  const pending: string[] = [];
  for (const name of fs.readdirSync(UPLOAD_DIR)) {
    const match = /^\.document-delete-([1-9]\d*)-([a-f0-9]{40}(?:\.[a-zA-Z0-9.]{0,9})?)$/.exec(name);
    if (!match) continue;
    const id = Number(match[1]);
    const storedName = match[2];
    const stagedPath = path.join(UPLOAD_DIR, name);
    const row = conn.prepare(`SELECT stored_name FROM documents WHERE id = ?`).get(id) as { stored_name: string } | undefined;
    try {
      if (row?.stored_name === storedName) {
        const originalPath = resolveDocumentPath(storedName);
        if (fs.existsSync(originalPath)) {
          pending.push(name);
          continue;
        }
        fs.renameSync(stagedPath, originalPath);
      } else {
        fs.unlinkSync(stagedPath);
      }
    } catch {
      pending.push(name);
    }
  }
  return pending;
}

export function deleteDocument(actorId: number, id: number): { deleted: boolean; cleanupPending: boolean } {
  const conn = db();
  const actor = conn.prepare(`SELECT role FROM users WHERE id = ?`).get(actorId) as { role: User["role"] } | undefined;
  if (actor?.role !== "ADMIN") throw new Error("Only an administrator may delete employee documents.");
  assertUploadDirectoryPrivate();
  const pendingRecovery = recoverDocumentDeletionStages(conn);
  if (pendingRecovery.length > 0) {
    throw new Error(`Document deletion recovery is pending for ${pendingRecovery.length} staged file(s).`);
  }

  let stageName: string | undefined;
  const remove = conn.transaction(() => {
    const doc = conn.prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as StaffDocument | undefined;
    if (!doc) return false;
    const originalPath = resolveDocumentPath(doc.stored_name);
    if (!fs.existsSync(originalPath)) throw new Error("The document file is missing; metadata was retained.");
    stageName = `${DELETE_STAGE_PREFIX}${id}-${doc.stored_name}`;
    fs.renameSync(originalPath, path.join(UPLOAD_DIR, stageName));
    const result = conn.prepare(`DELETE FROM documents WHERE id = ? AND stored_name = ?`).run(id, doc.stored_name);
    if (result.changes !== 1) throw new Error("The document changed while deletion was in progress.");
    audit(actorId, "DOCUMENT_DELETED", "documents", id, doc.title);
    return true;
  });

  let deleted: boolean;
  try {
    deleted = remove.immediate();
  } catch (error) {
    if (stageName) {
      try {
        const originalPath = resolveDocumentPath(stageName.slice(`${DELETE_STAGE_PREFIX}${id}-`.length));
        const stagedPath = path.join(UPLOAD_DIR, stageName);
        if (fs.existsSync(stagedPath) && !fs.existsSync(originalPath)) fs.renameSync(stagedPath, originalPath);
      } catch (restoreError) {
        throw new Error(`Deletion did not commit and the staged file could not be restored: ${stageName}.`, { cause: restoreError });
      }
    }
    throw error;
  }
  if (!deleted || !stageName) return { deleted: false, cleanupPending: false };

  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, stageName));
    return { deleted: true, cleanupPending: false };
  } catch {
    return { deleted: true, cleanupPending: true };
  }
}

/** Employee signs off that they have seen a warning letter, AOD or policy. */
export function acknowledgeDocument(userId: number, id: number, note: string): boolean {
  const conn = db();
  const acknowledge = conn.transaction(() => {
    const doc = conn.prepare(
      `SELECT id, title FROM documents
       WHERE id = ? AND user_id = ? AND staff_visible = 1
         AND requires_acknowledgement = 1 AND acknowledged_at IS NULL`,
    ).get(id, userId) as { id: number; title: string } | undefined;
    if (!doc) return false;
    const updated = conn.prepare(
      `UPDATE documents SET acknowledged_at = datetime('now'), acknowledgement_note = ?
       WHERE id = ? AND user_id = ? AND staff_visible = 1
         AND requires_acknowledgement = 1 AND acknowledged_at IS NULL`,
    ).run(note, id, userId);
    if (updated.changes !== 1) return false;
    audit(userId, "DOCUMENT_ACKNOWLEDGED", "documents", id, doc.title);
    return true;
  });
  return acknowledge.immediate();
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
export function activeWarnings(viewer: Pick<User, "id" | "role">, userId?: number) {
  const where = ["d.category = 'WARNING_LETTER'", "(d.valid_until IS NULL OR d.valid_until >= date('now'))"];
  const params: unknown[] = [];
  if (viewer.role !== "ADMIN") {
    where.push("d.user_id = ?", "d.staff_visible = 1");
    params.push(viewer.id);
  }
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
