import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { Worker } from "node:worker_threads";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-documents-integrity-"));
process.env.DATABASE_PATH = path.join(tempDir, "documents.db");
process.env.UPLOAD_DIR = path.join(tempDir, "private-uploads");
process.env.DEMO_MODE = "0";

// This is a direct service test, so stub Next's server-only marker locally
// instead of enabling the react-server condition for every test worker.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
const serverOnlyModule = new (require("node:module").Module)(serverOnlyPath);
serverOnlyModule.filename = serverOnlyPath;
serverOnlyModule.loaded = true;
require.cache[serverOnlyPath] = serverOnlyModule;

const { db } = await import("../src/lib/db");
const {
  acknowledgeDocument,
  deleteDocument,
  detectOfficeOpenXml,
  documentById,
  readFile,
  safeDocumentResponseHeaders,
  saveDocument,
} = await import("../src/lib/documents");
const conn = db();

function addUser(role: "ADMIN" | "MANAGER" | "STAFF", suffix = crypto.randomUUID()): number {
  return Number(conn.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, start_date)
     VALUES (?, ?, ?, ?, 'synthetic', ?, '2024-01-01')`,
  ).run(`DOC-${suffix}`, "Synthetic", role, `${suffix}@documents.test`, role).lastInsertRowid);
}

function file(name: string, type: string, bytes: Buffer | string): File {
  return new File([bytes], name, { type });
}

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function zip(entries: Array<[string, string]>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of entries) {
    const filename = Buffer.from(name);
    const raw = Buffer.from(value);
    const deflated = deflateRawSync(raw);
    const checksum = crc32(raw);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 6);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(deflated.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(filename.length, 26);
    local.push(header, filename, deflated);

    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50, 0);
    index.writeUInt16LE(20, 4);
    index.writeUInt16LE(20, 6);
    index.writeUInt16LE(0, 8);
    index.writeUInt16LE(8, 10);
    index.writeUInt32LE(checksum, 16);
    index.writeUInt32LE(deflated.length, 20);
    index.writeUInt32LE(raw.length, 24);
    index.writeUInt16LE(filename.length, 28);
    index.writeUInt32LE(offset, 42);
    central.push(index, filename);
    offset += header.length + filename.length + deflated.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBytes, end]);
}

function officeFile(kind: "docx" | "xlsx"): Buffer {
  const root = kind === "docx" ? "word" : "xl";
  const main = kind === "docx" ? "word/document.xml" : "xl/workbook.xml";
  const contentType = kind === "docx"
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
  return zip([
    ["[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/${main}" ContentType="${contentType}"/></Types>`],
    [main, "<?xml version=\"1.0\"?><document/>"] ,
    ["_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${main}"/></Relationships>`],
    [`${root}/_rels/.rels`, "<Relationships/>"] ,
  ]);
}

async function saveFor(userId: number, uploadedBy: number, input: Partial<Parameters<typeof saveDocument>[0]> = {}) {
  return saveDocument({
    userId,
    uploadedBy,
    category: "OTHER",
    title: "Synthetic evidence",
    file: file("evidence.pdf", "application/pdf", "%PDF-1.7\nsynthetic\n%%EOF"),
    staffVisible: true,
    ...input,
  });
}

before(() => {
  fs.mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
});

after(() => {
  conn.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("document upload validation and authorization", () => {
  it("accepts verified PDF, PNG, DOCX and XLSX signatures", async () => {
    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const cases: Array<[File, string]> = [
      [file("proof.pdf", "application/pdf", "%PDF-1.7\nbody\n%%EOF"), "application/pdf"],
      [file("proof.png", "image/png", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")), "image/png"],
      [file("proof.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", officeFile("docx")), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      [file("proof.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", officeFile("xlsx")), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ];
    assert.equal(detectOfficeOpenXml(officeFile("docx")), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    assert.equal(detectOfficeOpenXml(officeFile("xlsx")), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    for (const [upload, mime] of cases) {
      const saved = await saveFor(target, admin, { file: upload });
      assert.ok("id" in saved, `expected ${upload.name} to pass signature detection: ${JSON.stringify(saved)}`);
      assert.equal(documentById(saved.id)?.mime_type, mime);
      assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR!, documentById(saved.id)!.stored_name)));
    }
  });

  it("rejects empty/spoofed MIME, mismatched extension, legacy Office and oversized files without writing", async () => {
    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const cases: File[] = [
      file("empty.pdf", "", "%PDF-1.7\nbody"),
      file("spoof.pdf", "application/pdf", "<html>active</html>"),
      file("mismatch.png", "application/pdf", "%PDF-1.7\nbody"),
      file("legacy.doc", "application/msword", Buffer.from("d0cf11e0a1b11ae1", "hex")),
      file("legacy.xls", "application/vnd.ms-excel", Buffer.from("d0cf11e0a1b11ae1", "hex")),
      file("too-large.pdf", "application/pdf", Buffer.alloc(10 * 1024 * 1024 + 1, 0x25)),
    ];
    const beforeFiles = fs.readdirSync(process.env.UPLOAD_DIR!).length;
    const beforeRows = (conn.prepare(`SELECT COUNT(*) AS n FROM documents`).get() as { n: number }).n;
    for (const upload of cases) {
      const result = await saveFor(target, admin, { file: upload });
      assert.ok("error" in result, `${upload.name} must fail validation`);
    }
    assert.equal(fs.readdirSync(process.env.UPLOAD_DIR!).length, beforeFiles);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM documents`).get() as { n: number }).n, beforeRows);
  });

  it("validates actors, categories, employee targets and related records before file persistence", async () => {
    const admin = addUser("ADMIN");
    const manager = addUser("MANAGER");
    const other = addUser("STAFF");
    const beforeFiles = fs.readdirSync(process.env.UPLOAD_DIR!).length;
    const invalid = [
      await saveFor(other, admin, { category: "NOT_A_CATEGORY" as never }),
      await saveFor(999999, admin),
      await saveFor(other, 999999),
      await saveFor(other, manager),
      await saveFor(manager, manager, { category: "DISCIPLINARY" }),
      await saveFor(other, admin, { leaveRequestId: 999999 }),
      await saveFor(other, admin, { loanId: 999999 }),
    ];
    assert.ok(invalid.every((result) => "error" in result));
    assert.equal(fs.readdirSync(process.env.UPLOAD_DIR!).length, beforeFiles);
  });

  it("rejects public upload paths and keeps traversal-shaped names opaque", async () => {
    const publicUploadPath = path.join(process.cwd(), "public", "c4-document-test");
    const script = `process.env.UPLOAD_DIR = ${JSON.stringify(publicUploadPath)}; import('./src/lib/documents.ts')`;
    const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "-e", script], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 20_000,
      windowsHide: true,
      env: { ...process.env, DATABASE_PATH: path.join(tempDir, "path-test.db"), DEMO_MODE: "0" },
    });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /UPLOAD_DIR must be outside publicly served directories/);

    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const saved = await saveFor(target, admin, { file: file("..\\..\\private\\proof.pdf", "application/pdf", "%PDF-1.7\nbody") });
    assert.ok("id" in saved);
    const storedName = documentById(saved.id)!.stored_name;
    assert.match(storedName, /^[a-f0-9]{40}\.pdf$/);
    assert.ok(readFile(documentById(saved.id)!).toString().startsWith("%PDF-1.7"));
    assert.throws(() => readFile({ ...documentById(saved.id)!, stored_name: "../secret.pdf" }), /Invalid document storage filename/);
  });
});

describe("document file, metadata and audit integrity", () => {
  it("rolls back metadata and cleans the new file when upload audit fails", async () => {
    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const beforeFiles = fs.readdirSync(process.env.UPLOAD_DIR!).sort();
    const beforeRows = (conn.prepare(`SELECT COUNT(*) AS n FROM documents WHERE user_id = ?`).get(target) as { n: number }).n;
    conn.exec(`CREATE TRIGGER fail_document_upload_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'DOCUMENT_UPLOADED' BEGIN SELECT RAISE(ABORT, 'synthetic document audit failure'); END`);
    try {
      await assert.rejects(saveFor(target, admin), /synthetic document audit failure/);
    } finally {
      conn.exec(`DROP TRIGGER fail_document_upload_audit`);
    }
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM documents WHERE user_id = ?`).get(target) as { n: number }).n, beforeRows);
    assert.deepEqual(fs.readdirSync(process.env.UPLOAD_DIR!).sort(), beforeFiles);
  });

  it("restores the file and row when delete audit fails, then retries safely", async () => {
    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const created = await saveFor(target, admin);
    assert.ok("id" in created);
    const doc = documentById(created.id)!;
    const originalPath = path.join(process.env.UPLOAD_DIR!, doc.stored_name);
    conn.exec(`CREATE TRIGGER fail_document_delete_audit BEFORE INSERT ON audit_log
      WHEN NEW.action = 'DOCUMENT_DELETED' BEGIN SELECT RAISE(ABORT, 'synthetic delete audit failure'); END`);
    try {
      assert.throws(() => deleteDocument(admin, created.id), /synthetic delete audit failure/);
    } finally {
      conn.exec(`DROP TRIGGER fail_document_delete_audit`);
    }
    assert.ok(documentById(created.id));
    assert.ok(fs.existsSync(originalPath));
    assert.equal(deleteDocument(admin, created.id).deleted, true);
    assert.equal(documentById(created.id), undefined);
    assert.equal(fs.existsSync(originalPath), false);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'DOCUMENT_DELETED' AND entity_id = ?`).get(String(created.id)) as { n: number }).n, 1);
  });

  it("reports post-commit cleanup failure and recovers the staged file on retry", async () => {
    const admin = addUser("ADMIN");
    const target = addUser("STAFF");
    const created = await saveFor(target, admin);
    assert.ok("id" in created);
    const originalUnlink = fs.unlinkSync;
    (fs as unknown as { unlinkSync: typeof fs.unlinkSync }).unlinkSync = ((targetPath: fs.PathLike) => {
      if (String(targetPath).includes(".document-delete-")) throw new Error("synthetic unlink failure");
      return originalUnlink(targetPath);
    }) as typeof fs.unlinkSync;
    let result: { deleted: boolean; cleanupPending: boolean };
    try {
      result = deleteDocument(admin, created.id);
    } finally {
      (fs as unknown as { unlinkSync: typeof fs.unlinkSync }).unlinkSync = originalUnlink;
    }
    assert.deepEqual(result!, { deleted: true, cleanupPending: true });
    assert.equal(documentById(created.id), undefined);
    assert.ok(fs.readdirSync(process.env.UPLOAD_DIR!).some((name) => name.startsWith(`.document-delete-${created.id}-`)));
    assert.equal(deleteDocument(admin, created.id).deleted, false);
    assert.equal(fs.readdirSync(process.env.UPLOAD_DIR!).some((name) => name.startsWith(`.document-delete-${created.id}-`)), false);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'DOCUMENT_DELETED' AND entity_id = ?`).get(String(created.id)) as { n: number }).n, 1);
  });

  it("serves attachments by default and previews only signature-verified raster images", async () => {
    const admin = addUser("ADMIN");
    const imageDoc = {
      id: 1, user_id: 1, category: "OTHER", leave_request_id: null, loan_id: null, title: "x",
      original_name: "bad\r\nname.png", stored_name: `${"a".repeat(40)}.png`, mime_type: "image/png", size_bytes: 8,
      period_year: null, period_month: null, staff_visible: 1, requires_acknowledgement: 0, acknowledged_at: null,
      acknowledgement_note: "", notes: "", valid_until: null, uploaded_by: admin, uploaded_at: "2025-01-01",
    } as const;
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const imageHeaders = await safeDocumentResponseHeaders(imageDoc as never, png);
    assert.match(imageHeaders.get("content-disposition")!, /^inline;/);
    assert.equal(imageHeaders.get("x-content-type-options"), "nosniff");
    assert.equal(imageHeaders.get("cache-control"), "private, no-store");
    assert.ok(!imageHeaders.get("content-disposition")!.includes("\r"));
    const pdfDoc = { ...imageDoc, original_name: "payroll.pdf", mime_type: "application/pdf" };
    const pdfHeaders = await safeDocumentResponseHeaders(pdfDoc as never, Buffer.from("%PDF-1.7\n"));
    assert.match(pdfHeaders.get("content-disposition")!, /^attachment;/);
  });
});

describe("document acknowledgment concurrency", () => {
  it("commits one acknowledgment and one audit across independent workers", async () => {
    const admin = addUser("ADMIN");
    const staff = addUser("STAFF");
    const created = await saveFor(staff, admin, { requiresAcknowledgement: true });
    assert.ok("id" in created);
    const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const workerSource = `
      const { parentPort, workerData } = require('node:worker_threads');
      require(workerData.tsxRegister);
      process.env.DATABASE_PATH = workerData.databasePath;
      process.env.UPLOAD_DIR = workerData.uploadDir;
      process.env.DEMO_MODE = '0';
      const documents = require(workerData.documentsPath);
      const database = require(workerData.databaseModulePath);
      parentPort.postMessage({ ready: true });
      Atomics.wait(new Int32Array(workerData.barrier), 0, 0, 10000);
      const result = documents.acknowledgeDocument(workerData.staffId, workerData.documentId, 'Synthetic acknowledgment');
      database.db().close();
      parentPort.postMessage({ result });
    `;
    const workerData = {
      tsxRegister: require.resolve("tsx/cjs"),
      databasePath: process.env.DATABASE_PATH,
      uploadDir: process.env.UPLOAD_DIR,
      databaseModulePath: path.resolve("src/lib/db.ts"),
      documentsPath: path.resolve("src/lib/documents.ts"),
      barrier,
      staffId: staff,
      documentId: created.id,
    };
    const workerOptions = { eval: true, execArgv: ["--conditions=react-server"], workerData };
    const workers = [new Worker(workerSource, workerOptions), new Worker(workerSource, workerOptions)];
    const ready = workers.map((worker) => new Promise<void>((resolve, reject) => {
      worker.once("error", reject);
      worker.on("message", (message) => { if (message?.ready) resolve(); });
    }));
    const responses = workers.map((worker) => new Promise<boolean>((resolve, reject) => {
      worker.once("error", reject);
      worker.on("message", (message) => { if (typeof message?.result === "boolean") resolve(message.result); });
    }));
    try {
      await Promise.all(ready);
      Atomics.store(new Int32Array(barrier), 0, 1);
      Atomics.notify(new Int32Array(barrier), 0, workers.length);
      assert.deepEqual((await Promise.all(responses)).sort(), [false, true]);
      await Promise.all(workers.map((worker) => new Promise<void>((resolve, reject) => {
        worker.once("error", reject);
        worker.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ack worker exited ${code}`)));
      })));
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate().catch(() => 0)));
    }
    assert.ok(documentById(created.id)?.acknowledged_at);
    assert.equal((conn.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'DOCUMENT_ACKNOWLEDGED' AND entity_id = ?`).get(String(created.id)) as { n: number }).n, 1);
  });

  it("rejects acknowledgments for hidden or non-acknowledgment documents", async () => {
    const admin = addUser("ADMIN");
    const staff = addUser("STAFF");
    const hidden = await saveFor(staff, admin, { staffVisible: false, requiresAcknowledgement: true });
    const ordinary = await saveFor(staff, admin, { requiresAcknowledgement: false });
    assert.ok("id" in hidden && "id" in ordinary);
    assert.equal(acknowledgeDocument(staff, hidden.id, "no"), false);
    assert.equal(acknowledgeDocument(staff, ordinary.id, "no"), false);
  });
});
