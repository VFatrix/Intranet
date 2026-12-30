import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import { after, before, describe, it } from "node:test";

assert.equal(Number(process.versions.node.split(".")[0]), 22, "RBAC HTTP tests require supported Node 22");
const sqliteProbe = await import("better-sqlite3");
const probe = new sqliteProbe.default(":memory:");
assert.equal((probe.prepare("SELECT 22 AS supported_node").get() as { supported_node: number }).supported_node, 22,
  "better-sqlite3 native bindings must load and execute under the selected Node 22 runtime");
probe.close();

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-rbac-http-"));
const fixtureDir = path.join(tempDir, "project");
const databasePath = path.join(tempDir, "isolated-rbac.db");
const uploadDir = path.join(tempDir, "uploads");
const sessionSecret = crypto.randomBytes(32).toString("hex");
const readinessMarker = crypto.randomBytes(32).toString("hex");
const readinessPath = `/__rbac_fixture_${readinessMarker}.txt`;
const projectRoot = process.cwd();
process.env.DATABASE_PATH = databasePath;
process.env.UPLOAD_DIR = uploadDir;
process.env.SESSION_SECRET = sessionSecret;
process.env.ALLOW_INSECURE_COOKIES = "true";
process.env.DEMO_MODE = "0";

const { db } = await import("../src/lib/db");
const { hashPassword } = await import("../src/lib/passwords");
const testRequire = createRequire(import.meta.url);
const serverOnlyPath = testRequire.resolve("server-only");
const serverOnlyModule = new (testRequire("node:module").Module)(serverOnlyPath);
serverOnlyModule.filename = serverOnlyPath;
serverOnlyModule.loaded = true;
testRequire.cache[serverOnlyPath] = serverOnlyModule;
const { saveDocument } = await import("../src/lib/documents");
let connection: ReturnType<typeof db>;
try {
  connection = db();
} catch (error) {
  fs.rmSync(tempDir, { recursive: true, force: true });
  throw error;
}
const password = "fictional-rbac-test-password";
const accounts = {
  admin: { employee: "RBAC-HTTP-ADMIN", first: "Ari", last: "Admin", email: "ari.admin@rbac.test", role: "ADMIN" },
  manager: { employee: "RBAC-HTTP-MANAGER", first: "Mina", last: "Manager", email: "mina.manager@rbac.test", role: "MANAGER" },
  staff: { employee: "RBAC-HTTP-STAFF", first: "Sam", last: "Staff", email: "sam.staff@rbac.test", role: "STAFF" },
} as const;

let server: ChildProcess | undefined;
let baseUrl = "";
let port = 0;
let serverErrors: string[] = [];
let serverSpawnError: Error | undefined;
let cleanupComplete = false;
const HTTP_TIMEOUT_MS = 10_000;
const SERVER_START_TIMEOUT_MS = 90_000;
const SERVER_STOP_TIMEOUT_MS = 10_000;
const ROUTE_WARMUP_TIMEOUT_MS = 30_000;
const ROUTE_RETRY_DELAY_MS = 250;
const GUARDED_ROUTES = ["/staff", "/admin", "/admin/settings", "/admin/staff/new", "/admin/staff/import", "/admin/attendance", "/staff/attendance"];

type SessionJar = { cookie?: string };

function cookieFrom(response: Response): string | undefined {
  const value = response.headers.get("set-cookie");
  if (!value) return undefined;
  const match = value.match(/(?:^|,\s*)avemel_session=([^;,]+)/);
  return match?.[1];
}

async function request(jar: SessionJar, route: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.method === "POST") headers.set("origin", baseUrl);
  if (jar.cookie) headers.set("cookie", `avemel_session=${jar.cookie}`);
  const response = await fetch(new URL(route, baseUrl), {
    ...init,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  const nextCookie = cookieFrom(response);
  if (nextCookie) jar.cookie = nextCookie;
  if (response.headers.get("set-cookie")?.includes("avemel_session=;")) delete jar.cookie;
  return response;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function addSyntheticSession(userId: number): SessionJar {
  const token = crypto.randomBytes(32).toString("hex");
  connection.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
    .run(hashToken(token), userId, new Date(Date.now() + 60 * 60_000).toISOString());
  return { cookie: token };
}

function assertSessionIdentity(jar: SessionJar, expected: typeof accounts[keyof typeof accounts]): number {
  assert.ok(jar.cookie, "authenticated cookie exists");
  const row = connection.prepare(
    `SELECT u.id, u.employee_number, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`,
  ).get(hashToken(jar.cookie), new Date().toISOString()) as
    | { id: number; employee_number: string; role: string }
    | undefined;
  assert.ok(row, "cookie token resolves to a live database session");
  assert.equal(row.employee_number, expected.employee);
  assert.equal(row.role, expected.role);
  return row.id;
}

function assertRenderedIdentity(body: string, role: keyof typeof accounts): void {
  const account = accounts[role];
  const label = role === "admin" ? "Administrator" : role === "manager" ? "Manager" : "Staff";
  assert.ok(body.includes(`${account.first} ${account.last}`), "rendered page identifies the authenticated account");
  assert.ok(body.includes(label), "rendered page displays the expected authenticated role");
}

function databaseSnapshot(): Record<string, string> {
  const tables = connection.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all() as { name: string }[];
  return Object.fromEntries(tables.map(({ name }) => {
    const tableName = `"${name.replaceAll('"', '""')}"`;
    const rows = connection.prepare(`SELECT * FROM ${tableName}`).all()
      .map((row) => JSON.stringify(row))
      .sort();
    return [name, JSON.stringify(rows)];
  }));
}

function uploadSnapshot(): Array<{ path: string; sha256: string }> {
  if (!fs.existsSync(uploadDir)) return [];
  const files: Array<{ path: string; sha256: string }> = [];
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else files.push({
        path: path.relative(uploadDir, fullPath),
        sha256: crypto.createHash("sha256").update(fs.readFileSync(fullPath)).digest("hex"),
      });
    }
  };
  walk(uploadDir);
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function prepareProjectFixture(): void {
  fs.mkdirSync(fixtureDir, { recursive: true });
  for (const name of ["src", "public"]) {
    fs.cpSync(path.join(projectRoot, name), path.join(fixtureDir, name), { recursive: true });
  }
  fs.writeFileSync(path.join(fixtureDir, "public", path.basename(readinessPath)), readinessMarker);
  for (const name of ["next.config.ts", "tsconfig.json", "postcss.config.mjs", "package.json"]) {
    fs.copyFileSync(path.join(projectRoot, name), path.join(fixtureDir, name));
  }
  const generatedNextEnv = path.join(projectRoot, "next-env.d.ts");
  if (fs.existsSync(generatedNextEnv)) fs.copyFileSync(generatedNextEnv, path.join(fixtureDir, "next-env.d.ts"));
  // Dependencies are shared read-only; Next's .next output and loaded config
  // live under the temporary fixture, never beside the running development app.
  fs.symlinkSync(path.join(projectRoot, "node_modules"), path.join(fixtureDir, "node_modules"), "junction");
  assert.notEqual(path.resolve(fixtureDir, ".next"), path.resolve(projectRoot, ".next"));
}

function fixtureEnvironment(): NodeJS.ProcessEnv {
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  return {
    PATH: process.env.PATH ?? "",
    ...(systemRoot ? { SystemRoot: systemRoot } : {}),
    TEMP: tempDir,
    TMP: tempDir,
    USERPROFILE: tempDir,
    HOME: tempDir,
    APPDATA: tempDir,
    LOCALAPPDATA: tempDir,
    NODE_ENV: "development",
    NODE_OPTIONS: "--conditions=react-server",
    NEXT_TELEMETRY_DISABLED: "1",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    DATABASE_PATH: databasePath,
    UPLOAD_DIR: uploadDir,
    SESSION_SECRET: sessionSecret,
    ALLOW_INSECURE_COOKIES: "true",
    DEMO_MODE: "0",
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout));
}

function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      if (!address || typeof address === "string") {
        listener.close();
        reject(new Error("Could not reserve a loopback port"));
        return;
      }
      const selected = address.port;
      listener.close((error) => error ? reject(error) : resolve(selected));
    });
  });
}

function decodeHtml(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function actionForm(html: string, containing: string): FormData {
  const forms = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/g) ?? [];
  const source = forms.find((form) => form.includes(containing));
  assert.ok(source, `server-rendered action form containing ${containing} should exist`);
  const form = new FormData();
  for (const input of source.match(/<input\b[^>]*>/g) ?? []) {
    const name = input.match(/\bname="([^"]+)"/)?.[1];
    const value = input.match(/\bvalue="([^"]*)"/)?.[1];
    if (name?.startsWith("$ACTION_")) form.append(name, decodeHtml(value ?? ""));
    if (name === "contextVersion") form.set(name, decodeHtml(value ?? ""));
  }
  const referenceName = [...form.keys()].find((key) => key.startsWith("$ACTION_REF_"));
  const idName = [...form.keys()].find((key) => key.startsWith("$ACTION_ID_"));
  assert.ok(referenceName || idName, `actual form includes an action field (${[...form.keys()].join(", ")})`);
  let actionId = idName?.slice("$ACTION_ID_".length);
  if (referenceName) {
    const descriptorName = `$ACTION_${referenceName.slice("$ACTION_REF_".length)}:0`;
    const descriptor = form.get(descriptorName);
    assert.equal(typeof descriptor, "string", "actual form includes its Server Action descriptor");
    actionId = (JSON.parse(String(descriptor)) as { id?: string }).id;
  }
  const manifestPath = path.join(fixtureDir, ".next", "server", "server-reference-manifest.json");
  assert.ok(manifestPath.startsWith(fixtureDir + path.sep), "action manifest belongs to the isolated fixture");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { node?: Record<string, unknown> };
  assert.ok(actionId && manifest.node?.[actionId], "rendered form action exists in the active Next manifest");
  return form;
}

type WarmupResponse = Pick<Response, "status" | "headers" | "arrayBuffer">;
type WarmupOptions = {
  routes: string[];
  fetchRoute: (route: string, signal: AbortSignal) => Promise<WarmupResponse>;
  deadlineMs?: number;
  attemptTimeoutMs?: number;
  retryDelayMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  childState?: () => string;
};

function errorSummary(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  for (let depth = 0; current && depth < 4 && !seen.has(current); depth++) {
    seen.add(current);
    if (typeof current !== "object") {
      parts.push(String(current));
      break;
    }
    const value = current as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
    const name = typeof value.name === "string" ? value.name : "Error";
    const message = typeof value.message === "string" ? value.message : "";
    const code = typeof value.code === "string" || typeof value.code === "number" ? String(value.code) : "";
    parts.push([name, code, message].filter(Boolean).join(": "));
    current = value.cause;
  }
  return sanitizeDiagnostic(parts.join(" <- ")).slice(0, 700) || "unknown error";
}

function sanitizeDiagnostic(value: string): string {
  return value
    .replaceAll(password, "[redacted]")
    .replaceAll(sessionSecret, "[redacted]")
    .replaceAll(readinessMarker, "[redacted]")
    .replaceAll(accounts.admin.email, "[redacted]")
    .replaceAll(accounts.manager.email, "[redacted]")
    .replaceAll(accounts.staff.email, "[redacted]")
    .replace(/(?:avemel_session=)[^;\s]+/gi, "avemel_session=[redacted]")
    .replace(/[a-f0-9]{64}/gi, "[redacted]");
}

function isRetryableWarmupError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (typeof current !== "object") return false;
    const value = current as { name?: unknown; code?: unknown; cause?: unknown };
    if (value.name === "TimeoutError" || value.name === "AbortError" ||
        ["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(String(value.code))) return true;
    current = value.cause;
  }
  return false;
}

function expectedGuardedRouteResponse(response: WarmupResponse): boolean {
  if (response.status < 300 || response.status >= 400) return false;
  const location = response.headers.get("location");
  if (!location) return false;
  try {
    return new URL(location, "http://127.0.0.1").pathname === "/login";
  } catch {
    return false;
  }
}

async function warmGuardedRoutes(options: WarmupOptions): Promise<void> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const overallMs = options.deadlineMs ?? ROUTE_WARMUP_TIMEOUT_MS;
  const attemptMs = options.attemptTimeoutMs ?? HTTP_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? ROUTE_RETRY_DELAY_MS;
  for (const route of options.routes) {
    const startedAt = now();
    const deadline = startedAt + overallMs;
    let attempts = 0;
    let lastError = "no response";
    let childState = options.childState?.() ?? "running";
    while (now() < deadline) {
      childState = options.childState?.() ?? "running";
      if (!childState.startsWith("running")) {
        throw new Error(`Next dev warm-up failed: route=${route}; attempts=${attempts}; elapsed=${now() - startedAt}ms; lastError=${lastError}; child=${childState}`);
      }
      attempts++;
      const remaining = deadline - now();
      try {
        const response = await options.fetchRoute(route, AbortSignal.timeout(Math.max(1, Math.min(attemptMs, remaining))));
        await response.arrayBuffer();
        if (response.status === 404) {
          lastError = "HTTP 404 (route is still compiling)";
        } else if (response.status >= 500) {
          throw new Error(`HTTP ${response.status} from guarded route`);
        } else if (expectedGuardedRouteResponse(response)) {
          return;
        } else {
          throw new Error(`unexpected HTTP ${response.status}${response.headers.get("location") ? ` location=${response.headers.get("location")}` : ""}`);
        }
      } catch (error) {
        if (!isRetryableWarmupError(error)) {
          throw new Error(`Next dev warm-up failed: route=${route}; attempts=${attempts}; elapsed=${now() - startedAt}ms; lastError=${errorSummary(error)}; child=${options.childState?.() ?? "running"}`);
        }
        lastError = errorSummary(error);
      }
      const remainingAfterAttempt = deadline - now();
      if (remainingAfterAttempt <= 0) break;
      await sleep(Math.min(retryDelayMs, remainingAfterAttempt));
    }
    childState = options.childState?.() ?? "running";
    throw new Error(`Next dev warm-up deadline exhausted: route=${route}; attempts=${attempts}; elapsed=${now() - startedAt}ms; lastError=${lastError}; child=${childState}`);
  }
}

async function loginPage(jar: SessionJar): Promise<{ action: string; form: FormData }> {
  // The company filter has no matching fictional division, so the real manual
  // login form is rendered in HTML and can be submitted without browser JS.
  const action = "/login?company=AVE";
  const response = await request(jar, action);
  assert.equal(response.status, 200, "login page should render an actual login form");
  return { action, form: actionForm(await response.text(), 'id="email"') };
}

function loginForm(template: FormData, email: string, next: string): FormData {
  const form = new FormData();
  for (const [key, value] of template.entries()) form.append(key, value);
  form.set("email", email);
  form.set("password", password);
  form.set("next", next);
  return form;
}

function validEmployeePayload(formData: FormData, prefix: string): void {
  const employee = {
    employeeNumber: prefix,
    firstName: "Fictional",
    lastName: "Employee",
    email: prefix.toLowerCase() + "@rbac.test",
    role: "STAFF",
    divisionId: "",
    payBasis: "MONTHLY",
    workDaysPerWeek: "5",
    annualLeaveDays: "",
    ordinaryHoursPerDay: "9",
    ordinaryHoursPerWeek: "45",
    jobTitle: "",
    department: "",
    managerId: "",
    phone: "",
    dateOfBirth: "",
    idNumber: "",
    emergencyContactName: "",
    emergencyContactPhone: "",
    basicSalary: "",
    startDate: "2025-01-01",
    probationEndDate: "",
    employmentType: "PERMANENT",
    status: "ACTIVE",
    endDate: "",
  };
  for (const [name, value] of Object.entries(employee)) formData.set(name, value);
}

function validImportCsv(prefix: string): string {
  return "employee_number,first_name,last_name,email,role,start_date\n" +
    `${prefix},Robin,Probe,${prefix.toLowerCase()}@rbac.test,STAFF,2025-01-01\n`;
}

async function actualLogin(email: string, next = "/admin"): Promise<SessionJar> {
  const jar: SessionJar = {};
  const page = await loginPage(jar);
  const response = await request(jar, page.action, {
    method: "POST",
    body: loginForm(page.form, email, next),
  });
  assert.ok([303, 307].includes(response.status), "fictional user signs in through the real HTTP login form");
  assert.ok(jar.cookie, "successful login establishes an isolated cookie jar");
  const account = Object.values(accounts).find((candidate) => candidate.email === email);
  assert.ok(account, "login test uses a known fictional account");
  assertSessionIdentity(jar, account);
  return jar;
}

function addAttendanceTarget(prefix: string): number {
  const info = connection.prepare(
    `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, division_id, start_date)
     VALUES (?, 'Taylor', 'Attendance', ?, ?, 'STAFF', NULL, '2025-01-01')`,
  ).run(prefix, `${prefix.toLowerCase()}@rbac.test`, hashPassword(password));
  return Number(info.lastInsertRowid);
}

function copyFormData(source: FormData): FormData {
  const copy = new FormData();
  for (const [key, value] of source.entries()) copy.append(key, value);
  return copy;
}

function attendanceSecuritySnapshot(): { attendance: unknown[]; audits: unknown[] } {
  return {
    attendance: connection.prepare("SELECT * FROM attendance ORDER BY id").all(),
    audits: connection.prepare("SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id").all(),
  };
}

async function attendanceOverrideForm(jar: SessionJar, workDate: string, userId: number): Promise<FormData> {
  const page = await request(jar, `/admin/attendance?date=${encodeURIComponent(workDate)}`);
  assert.equal(page.status, 200, "Manager can load the synthetic attendance register");
  const form = actionForm(await page.text(), 'name="userId"');
  form.set("userId", String(userId));
  form.set("workDate", workDate);
  form.set("status", "PRESENT");
  form.set("clockIn", "08:00");
  form.set("clockOut", "16:00");
  form.set("notes", "Synthetic attendance HTTP security test");
  return form;
}

async function waitForServer(): Promise<void> {
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (serverSpawnError) throw new Error(`Could not spawn isolated Next server: ${serverSpawnError.message}`);
    if (server && serverHasExited(server)) {
      throw new Error(`Isolated Next server exited during startup (${server.exitCode ?? server.signalCode})`);
    }
    try {
      const response = await fetch(`${baseUrl}${readinessPath}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(HTTP_TIMEOUT_MS, Math.max(1, deadline - Date.now()))),
      });
      const body = await response.text();
      if (isFixtureReady(response.status, body, readinessMarker)) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Isolated Next server did not become ready: lastError=${lastError ? errorSummary(lastError) : "timeout"}; child=${server ? `${server.exitCode ?? "running"}/${server.signalCode ?? "no-signal"}` : "not-started"}; logs=${serverErrors.join(" | ") || "none"}`);
}

function isFixtureReady(status: number, body: string, expectedMarker: string): boolean {
  return status === 200 && body.includes(expectedMarker);
}

function serverHasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

it("does not accept an unrelated listener as the launched fixture", () => {
  assert.equal(isFixtureReady(200, '{"message":"unrelated listener"}', readinessMarker), false);
  assert.equal(isFixtureReady(404, "not found", readinessMarker), false);
  assert.equal(isFixtureReady(200, JSON.stringify({ marker: readinessMarker }), readinessMarker), true);
});

function warmupResponse(status: number, location?: string): WarmupResponse {
  const headers = new Headers(location ? { location } : undefined);
  return { status, headers, arrayBuffer: async () => new ArrayBuffer(0) };
}

describe("guarded route warm-up retry policy", { concurrency: false }, () => {
  it("retries an attempt timeout and accepts the guarded login redirect", async () => {
    let attempts = 0;
    await warmGuardedRoutes({ routes: ["/staff"], deadlineMs: 100, attemptTimeoutMs: 20, retryDelayMs: 0,
      fetchRoute: async () => {
        if (++attempts === 1) throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
        return warmupResponse(307, "/login?next=%2Fstaff");
      } });
    assert.equal(attempts, 2);
  });

  it("retries a transient socket failure and a compiling 404", async () => {
    let attempts = 0;
    await warmGuardedRoutes({ routes: ["/admin"], deadlineMs: 100, retryDelayMs: 0,
      fetchRoute: async () => {
        attempts++;
        if (attempts === 1) throw Object.assign(new Error("socket closed"), { code: "ECONNRESET" });
        if (attempts === 2) return warmupResponse(404);
        return warmupResponse(307, "/login?next=%2Fadmin");
      } });
    assert.equal(attempts, 3);
  });

  it("fails with route diagnostics when the overall deadline expires", async () => {
    let now = 1_000;
    let attempts = 0;
    await assert.rejects(warmGuardedRoutes({ routes: ["/staff"], deadlineMs: 10, retryDelayMs: 0,
      now: () => now,
      fetchRoute: async () => { attempts++; now += 11; throw Object.assign(new Error("late"), { name: "TimeoutError" }); } }),
    /deadline exhausted: route=\/staff; attempts=1; elapsed=11ms; lastError=TimeoutError/);
    assert.equal(attempts, 1);
  });

  it("rejects 5xx and unexpected responses without retrying", async () => {
    for (const [status, location, expected] of [[503, undefined, "HTTP 503"], [302, "/admin", "unexpected HTTP 302"], [200, undefined, "unexpected HTTP 200"]] as const) {
      let attempts = 0;
      await assert.rejects(warmGuardedRoutes({ routes: ["/admin/attendance"], deadlineMs: 100,
        fetchRoute: async () => { attempts++; return warmupResponse(status, location); } }), expected);
      assert.equal(attempts, 1);
    }
  });

  it("fails immediately when the child exits before a route is ready", async () => {
    await assert.rejects(warmGuardedRoutes({ routes: ["/staff"], childState: () => "exited:1",
      fetchRoute: async () => warmupResponse(200) }), /route=\/staff; attempts=0;.*child=exited:1/);
  });

  it("includes EADDRINUSE in bounded child failure diagnostics", async () => {
    const error = Object.assign(new Error("listen EADDRINUSE: address already in use"), { code: "EADDRINUSE" });
    const summary = errorSummary(error);
    await assert.rejects(warmGuardedRoutes({ routes: ["/staff"], childState: () => `spawn-error:${summary}`,
      fetchRoute: async () => warmupResponse(307, "/login") }), /EADDRINUSE/);
  });

  it("includes attendance register and staff attendance routes", () => {
    assert.ok(GUARDED_ROUTES.includes("/admin/attendance"));
    assert.ok(GUARDED_ROUTES.includes("/staff/attendance"));
  });
});

async function stopServer(): Promise<void> {
  if (!server || !server.pid || serverHasExited(server)) return;
  const exited = once(server, "exit").then(() => undefined);
  if (process.platform === "win32") {
    // Terminate only the process returned directly by spawn and its descendants.
    spawnSync("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
      timeout: SERVER_STOP_TIMEOUT_MS,
    });
    if (!serverHasExited(server)) server.kill("SIGTERM");
  } else {
    try {
      process.kill(-server.pid!, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
  try {
    if (!serverHasExited(server)) await withTimeout(exited, SERVER_STOP_TIMEOUT_MS, "isolated Next server shutdown");
  } catch (error) {
    if (process.platform === "win32" && server.pid && !serverHasExited(server)) {
      spawnSync("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
        timeout: SERVER_STOP_TIMEOUT_MS,
      });
      if (!serverHasExited(server)) server.kill("SIGKILL");
    } else if (!serverHasExited(server)) {
      server.kill("SIGKILL");
    }
    if (!serverHasExited(server)) {
      try {
        await withTimeout(exited, SERVER_STOP_TIMEOUT_MS, "forced isolated Next server shutdown");
      } catch {
        // Cleanup below keeps files in place if the owned process is still alive.
      }
    }
    throw error;
  }
}

async function cleanup(): Promise<void> {
  if (cleanupComplete) return;
  try {
    await stopServer();
  } finally {
    try {
      connection.close();
    } finally {
      if (!server || serverHasExited(server)) fs.rmSync(tempDir, { recursive: true, force: true });
      cleanupComplete = true;
    }
  }
}

before(async () => {
  try {
    prepareProjectFixture();
    const hashedPassword = hashPassword(password);
    const insert = connection.prepare(
      `INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, division_id, start_date)
       VALUES (?, ?, ?, ?, ?, ?, NULL, '2025-01-01')`,
    );
    for (const account of Object.values(accounts)) {
      insert.run(account.employee, account.first, account.last, account.email, hashedPassword, account.role);
    }

    port = await reserveLoopbackPort();
    baseUrl = `http://127.0.0.1:${port}`;
    const nextBin = path.join(projectRoot, "node_modules", "next", "dist", "bin", "next");
    server = spawn(process.execPath, [nextBin, "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: fixtureDir,
      env: fixtureEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    server.once("error", (error) => { serverSpawnError = error; });
    for (const [streamName, stream] of [["stdout", server.stdout], ["stderr", server.stderr]] as const) {
      stream?.setEncoding("utf8");
      stream?.on("data", (chunk: string) => {
        const lines = chunk.split(/\r?\n/).filter((line) => line.trim());
        serverErrors.push(...lines.map((line) => `${streamName}: ${sanitizeDiagnostic(line).slice(0, 500)}`));
        serverErrors = serverErrors.slice(-20);
      });
    }
    server.once("exit", (code, signal) => {
      serverErrors.push(`child exit: code=${code ?? "null"}; signal=${signal ?? "none"}`);
      serverErrors = serverErrors.slice(-20);
    });
    await waitForServer();
    await warmGuardedRoutes({
      routes: GUARDED_ROUTES,
      fetchRoute: (route, signal) => fetch(new URL(route, baseUrl), { redirect: "manual", signal }),
      childState: () => {
        const state = serverSpawnError ? `spawn-error:${errorSummary(serverSpawnError)}` : serverHasExited(server!) ? `exited:${server!.exitCode ?? server!.signalCode}` : "running";
        return `${state}; logs=${serverErrors.join(" | ") || "none"}`.slice(0, 2_000);
      },
    });
    const fixtureNext = fs.realpathSync(path.join(fixtureDir, ".next"));
    assert.ok(fixtureNext.startsWith(fs.realpathSync(fixtureDir) + path.sep), "Next output resolves inside the temporary fixture");
    const fixtureManifest = fs.realpathSync(path.join(fixtureDir, ".next", "server", "server-reference-manifest.json"));
    const rootManifest = path.join(projectRoot, ".next", "server", "server-reference-manifest.json");
    assert.ok(!fs.existsSync(rootManifest) || fixtureManifest !== fs.realpathSync(rootManifest),
      "test server manifest is not shared with the developer's app");
  } catch (error) {
    await cleanup();
    throw error;
  }
});

after(async () => {
  try {
    await cleanup();
  } finally {
    assert.equal(fs.existsSync(tempDir), false, "isolated project, database, uploads and build output are removed");
  }
});

const roleRouteCases = [
  { route: "/staff", admin: true, manager: true, staff: true, marker: "Good ", deniedMarker: "" },
  { route: "/admin", admin: true, manager: true, staff: false, marker: "Good ", deniedMarker: "Leave awaiting approval" },
  { route: "/admin/settings", admin: true, manager: false, staff: false, marker: "Leave types and accrual", deniedMarker: "Leave types and accrual" },
  { route: "/admin/staff/new", admin: true, manager: false, staff: false, marker: "Add an employee", deniedMarker: "Creates their account and starts their leave accrual" },
  { route: "/admin/staff/import", admin: true, manager: false, staff: false, marker: "Upload and preview", deniedMarker: "Upload and preview" },
] as const;

describe("RBAC-01 HTTP authentication regression (synthetic session route matrix)", { concurrency: false }, () => {
  for (const role of ["admin", "manager", "staff"] as const) {
    for (const testCase of roleRouteCases) {
      const allowed = testCase[role];
      it(`${role.toUpperCase()} ${allowed ? "can access" : "is denied"} ${testCase.route}`, async () => {
        const account = accounts[role];
        const user = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
          .get(account.employee) as { id: number };
        const jar = addSyntheticSession(user.id);
        assert.equal(assertSessionIdentity(jar, account), user.id, "test cookie resolves to the intended synthetic identity");
        const response = await request(jar, testCase.route);
        const body = await response.text();

        if (allowed) {
          assert.equal(response.status, 200, `${testCase.route} response; server: ${serverErrors.join(" | ")}`);
          assert.ok(body.includes(testCase.marker), `expected authorized route content for ${testCase.route}`);
          assertRenderedIdentity(body, role);
        } else {
          assert.ok([307, 303].includes(response.status), `unexpected denial status ${response.status}`);
          assert.equal(new URL(response.headers.get("location")!, baseUrl).pathname, "/staff");
          if (testCase.deniedMarker) assert.ok(!body.includes(testCase.deniedMarker), "restricted page content must not be present");
        }
      });
    }
  }
});

describe("RBAC-01 unauthenticated access to restricted routes", { concurrency: false }, () => {
  for (const testCase of roleRouteCases.filter((item) => item.route === "/staff" || item.route === "/admin" || item.route.startsWith("/admin/"))) {
    it(`redirects an unauthenticated request for ${testCase.route} to sign in`, async () => {
      const response = await request({}, testCase.route);
      assert.ok([303, 307].includes(response.status));
      const location = new URL(response.headers.get("location")!, baseUrl);
      assert.equal(location.pathname, "/login");
      assert.equal(location.searchParams.get("next"), testCase.route);
      const body = await response.text();
      const restrictedMarker = testCase.deniedMarker || testCase.marker;
      assert.ok(!body.includes(restrictedMarker), "unauthenticated response must not contain protected route content");
    });
  }
});

describe("attendance bulk result feedback", { concurrency: false }, () => {
  it("ignores forged result parameters and denies another actor access to the register feedback", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const forged = await request(managerJar, "/admin/attendance?date=2025-01-01&updated=999&skipped=0");
    assert.equal(forged.status, 200);
    assert.ok(!(await forged.text()).includes("Marked 999 absent"));

    const staffJar = await actualLogin(accounts.staff.email);
    const denied = await request(staffJar, "/admin/attendance?date=2025-01-01&updated=1&skipped=0");
    assert.ok([303, 307].includes(denied.status));
    assert.equal(new URL(denied.headers.get("location")!, baseUrl).pathname, "/staff");

    const managerPage = await request(managerJar, "/admin/attendance?date=2025-01-01");
    const forgedAction = actionForm(await managerPage.text(), "Mark all absent");
    forgedAction.set("workDate", "2025-01-01");
    forgedAction.set("userIds", "999999");
    const before = connection.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n;
    const actionResponse = await request(staffJar, "/admin/attendance", { method: "POST", body: forgedAction });
    assert.ok([303, 307].includes(actionResponse.status));
    assert.equal(new URL(actionResponse.headers.get("location")!, baseUrl).pathname, "/staff");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM attendance").get()?.n, before,
      "an unauthorized actor cannot invoke the operation or retrieve its feedback");
  });

  it("shows committed counts and reports a repeated submission as no change", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const markedId = addAttendanceTarget("RBAC-ATTENDANCE-MARKED-01");
    const alreadyMarkedId = addAttendanceTarget("RBAC-ATTENDANCE-SKIPPED-01");
    connection.prepare(
      `INSERT INTO attendance (user_id, work_date, status, clock_in, source)
       VALUES (?, '2025-01-01', 'PRESENT', '08:00', 'ADMIN')`,
    ).run(alreadyMarkedId);

    const page = await request(managerJar, "/admin/attendance?date=2025-01-01");
    assert.equal(page.status, 200);
    const form = actionForm(await page.text(), "Mark all absent");
    assert.equal(form.get("contextVersion"), "0", "context version is extracted from the server-rendered action form");
    form.set("workDate", "2025-01-01");
    form.set("userIds", `${markedId},${alreadyMarkedId}`);

    const registerUrl = "/admin/attendance?date=2025-01-01";
    const first = await request(managerJar, registerUrl, { method: "POST", body: copyFormData(form) });
    assert.equal(first.status, 200);
    const firstBody = await first.text();
    assert.ok(firstBody.includes("Marked 1 absent. Skipped 1 already marked or no longer eligible."), JSON.stringify({
      contentType: first.headers.get("content-type"),
      actionFields: [...form.keys()],
      markers: ["Marked", "No attendance", "Attendance could", "Not yet marked"].filter((marker) => firstBody.includes(marker)),
      serverErrors,
    }));
    assert.equal(connection.prepare("SELECT status FROM attendance WHERE user_id = ? AND work_date = '2025-01-01'")
      .get(markedId)?.status, "ABSENT");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = '2025-01-01'")
      .get(assertSessionIdentity(managerJar, accounts.manager))?.n, 1);

    const repeated = await request(managerJar, registerUrl, { method: "POST", body: copyFormData(form) });
    assert.equal(repeated.status, 200);
    const repeatedBody = await repeated.text();
    assert.ok(repeatedBody.includes("No attendance rows changed. Skipped 2 already marked or no longer eligible."));
    assert.ok(!repeatedBody.includes("Marked 1 absent."));
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ATTENDANCE_BULK_ABSENT' AND entity_id = '2025-01-01'")
      .get()?.n, 1, "no-op repeat creates no mutation audit");
  });

  it("does not display success when the attendance and audit transaction rolls back", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-ROLLBACK-01");
    const beforeBulkAudits = connection.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ATTENDANCE_BULK_ABSENT'",
    ).get()?.n;
    connection.exec(`CREATE TRIGGER fail_attendance_bulk_feedback_audit
      BEFORE INSERT ON audit_log WHEN NEW.action = 'ATTENDANCE_BULK_ABSENT'
      BEGIN SELECT RAISE(ABORT, 'synthetic attendance audit failure'); END`);

    try {
      const page = await request(managerJar, "/admin/attendance?date=2025-01-01");
      const form = actionForm(await page.text(), "Mark all absent");
      form.set("workDate", "2025-01-01");
      form.set("userIds", String(targetId));
      const response = await request(managerJar, "/admin/attendance?date=2025-01-01", { method: "POST", body: form });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.ok(body.includes("Attendance could not be updated. No successful result was recorded."), body);
      assert.ok(!body.includes("Marked 1 absent."));
      assert.ok(!body.includes("No attendance rows changed."));
      assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date = '2025-01-01'")
        .get(targetId)?.n, 0, `attendance insert rolled back with the failed audit insert for ${targetId}`);
      assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'ATTENDANCE_BULK_ABSENT'")
        .get()?.n, beforeBulkAudits, "failed operation leaves the audit history unchanged");
    } finally {
      connection.exec("DROP TRIGGER IF EXISTS fail_attendance_bulk_feedback_audit");
    }
  });
});

describe("attendance HTTP authorization and server-action validation", { concurrency: false }, () => {
  it("blocks direct self-service clock-in on approved LEAVE and SICK attendance while allowing eligible clock-in", async () => {
    const managerId = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.manager.employee)?.id as number;
    const leaveEmployeeId = addAttendanceTarget("RBAC-ATTENDANCE-APPROVED-LEAVE-01");
    const sickEmployeeId = addAttendanceTarget("RBAC-ATTENDANCE-APPROVED-SICK-01");
    const ordinaryEmployeeId = addAttendanceTarget("RBAC-ATTENDANCE-ELIGIBLE-CLOCK-IN-01");
    const todayParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const today = `${todayParts.find((part) => part.type === "year")!.value}-${todayParts.find((part) => part.type === "month")!.value}-${todayParts.find((part) => part.type === "day")!.value}`;
    connection.prepare(`INSERT INTO leave_types (code, name) VALUES ('HTTP-ATTENDANCE-ANNUAL', 'HTTP synthetic annual')` ).run();
    connection.prepare(`INSERT INTO leave_types (code, name) VALUES ('HTTP-ATTENDANCE-SICK', 'HTTP synthetic sick')` ).run();
    const leaveTypeIds = connection.prepare(
      `SELECT code, id FROM leave_types WHERE code IN ('HTTP-ATTENDANCE-ANNUAL', 'HTTP-ATTENDANCE-SICK') ORDER BY code`,
    ).all() as Array<{ code: string; id: number }>;
    const annualTypeId = leaveTypeIds.find((type) => type.code === "HTTP-ATTENDANCE-ANNUAL")!.id;
    const sickTypeId = leaveTypeIds.find((type) => type.code === "HTTP-ATTENDANCE-SICK")!.id;

    connection.prepare(
      `INSERT INTO attendance (user_id, work_date, status, notes, source, marked_by)
       VALUES (?, ?, 'LEAVE', 'Approved annual leave', 'SYSTEM', ?),
              (?, ?, 'SICK', 'Approved sick leave', 'SYSTEM', ?)`,
    ).run(leaveEmployeeId, today, managerId, sickEmployeeId, today, managerId);
    connection.prepare(
      `INSERT INTO leave_requests (reference, user_id, leave_type_id, start_date, end_date, working_days, status, decided_by)
       VALUES ('HTTP-ATTENDANCE-LEAVE-APPROVED', ?, ?, ?, ?, 1, 'APPROVED', ?),
              ('HTTP-ATTENDANCE-SICK-APPROVED', ?, ?, ?, ?, 1, 'APPROVED', ?)`,
    ).run(leaveEmployeeId, annualTypeId, today, today, managerId, sickEmployeeId, sickTypeId, today, today, managerId);

    const ordinaryJar = addSyntheticSession(ordinaryEmployeeId);
    const ordinaryPage = await request(ordinaryJar, "/staff");
    assert.equal(ordinaryPage.status, 200);
    const clockInForm = actionForm(await ordinaryPage.text(), 'name="notes"');
    clockInForm.set("status", "PRESENT");
    clockInForm.set("notes", "eligible clock-in from authenticated HTTP session");

    const beforeAttendance = connection.prepare(
      `SELECT * FROM attendance WHERE user_id IN (?, ?) AND work_date = ? ORDER BY user_id`,
    ).all(leaveEmployeeId, sickEmployeeId, today);
    const beforeLeave = connection.prepare(
      `SELECT * FROM leave_requests WHERE user_id IN (?, ?) ORDER BY id`,
    ).all(leaveEmployeeId, sickEmployeeId);
    const beforeAudits = connection.prepare(
      `SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`,
    ).all();

    for (const [employeeId, expectedStatus] of [[leaveEmployeeId, "LEAVE"], [sickEmployeeId, "SICK"]] as const) {
      const employeeJar = addSyntheticSession(employeeId);
      const response = await request(employeeJar, "/staff", {
        method: "POST",
        body: copyFormData(clockInForm),
      });
      assert.equal(response.status, 200, `${expectedStatus} action invocation returns safely`);
      assert.deepEqual(connection.prepare(
        `SELECT * FROM attendance WHERE user_id IN (?, ?) AND work_date = ? ORDER BY user_id`,
      ).all(leaveEmployeeId, sickEmployeeId, today), beforeAttendance,
      `${expectedStatus} clock-in leaves approved attendance unchanged`);
      assert.deepEqual(connection.prepare(
        `SELECT * FROM leave_requests WHERE user_id IN (?, ?) ORDER BY id`,
      ).all(leaveEmployeeId, sickEmployeeId), beforeLeave,
      `${expectedStatus} clock-in leaves the approved leave record unchanged`);
      assert.deepEqual(connection.prepare(
        `SELECT * FROM audit_log WHERE action GLOB 'ATTENDANCE_*' ORDER BY id`,
      ).all(), beforeAudits, `${expectedStatus} rejection creates no successful attendance audit`);
      assert.equal(connection.prepare(
        `SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date = ? AND status = ?`,
      ).get(employeeId, today, expectedStatus)?.n, 1);
    }

    const ordinaryResponse = await request(ordinaryJar, "/staff", {
      method: "POST",
      body: copyFormData(clockInForm),
    });
    assert.equal(ordinaryResponse.status, 200);
    assert.equal(connection.prepare(
      `SELECT status FROM attendance WHERE user_id = ? AND work_date = ?`,
    ).get(ordinaryEmployeeId, today)?.status, "PRESENT");
    assert.equal(connection.prepare(
      `SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?`,
    ).get(ordinaryEmployeeId, today)?.n, 1);
    assert.deepEqual(connection.prepare(
      `SELECT * FROM leave_requests WHERE user_id IN (?, ?) ORDER BY id`,
    ).all(leaveEmployeeId, sickEmployeeId), beforeLeave,
    "eligible clock-in does not alter other employees' leave records");
  });

  it("denies unauthenticated register access and direct attendance actions without writes or audits", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-UNAUTH-01");
    const workDate = "2099-05-01";
    const page = await request(managerJar, `/admin/attendance?date=${workDate}`);
    const overrideForm = await attendanceOverrideForm(managerJar, workDate, targetId);
    const bulkForm = actionForm(await page.text(), "Mark all absent");
    bulkForm.set("workDate", workDate);
    bulkForm.set("userIds", String(targetId));
    const before = attendanceSecuritySnapshot();

    const register = await request({}, "/admin/attendance");
    assert.ok([303, 307].includes(register.status));
    assert.equal(new URL(register.headers.get("location")!, baseUrl).pathname, "/login");

    for (const [name, form] of [["overrideAttendance", overrideForm], ["markRemainingAbsent", bulkForm]] as const) {
      const response = await request({}, `/admin/attendance?date=${workDate}`, {
        method: "POST",
        body: copyFormData(form),
      });
      assert.ok([303, 307].includes(response.status), `${name} rejects an unauthenticated direct invocation`);
      assert.equal(new URL(response.headers.get("location")!, baseUrl).pathname, "/login");
      assert.deepEqual(attendanceSecuritySnapshot(), before, `${name} leaves attendance rows and mutation audits unchanged`);
    }
  });

  it("denies Staff direct invocation of overrideAttendance without mutation or audit", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const staffId = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.staff.employee)?.id as number;
    const staffJar = addSyntheticSession(staffId);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-OVERRIDE-DENIED-01");
    const workDate = "2099-05-04";
    const form = await attendanceOverrideForm(managerJar, workDate, targetId);
    const before = attendanceSecuritySnapshot();

    const response = await request(staffJar, `/admin/attendance?date=${workDate}`, { method: "POST", body: form });
    assert.ok([303, 307].includes(response.status));
    assert.equal(new URL(response.headers.get("location")!, baseUrl).pathname, "/staff");
    assert.deepEqual(attendanceSecuritySnapshot(), before,
      "Staff cannot change another employee's attendance or create an override audit");
  });

  it("uses the authenticated employee for clock-in and clock-out despite forged userId fields", async () => {
    const staffId = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.staff.employee)?.id as number;
    const staffJar = addSyntheticSession(staffId);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-IDENTITY-TARGET-01");
    const todayParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const today = `${todayParts.find((part) => part.type === "year")!.value}-${todayParts.find((part) => part.type === "month")!.value}-${todayParts.find((part) => part.type === "day")!.value}`;

    const clockInPage = await request(staffJar, "/staff");
    assert.equal(clockInPage.status, 200);
    const clockInForm = actionForm(await clockInPage.text(), 'name="notes"');
    clockInForm.set("status", "PRESENT");
    clockInForm.set("notes", "authenticated identity regression");
    clockInForm.set("userId", String(targetId));
    const clockInResponse = await request(staffJar, "/staff", { method: "POST", body: clockInForm });
    assert.equal(clockInResponse.status, 200);

    const employeeClockIn = connection.prepare(
      "SELECT status, notes FROM attendance WHERE user_id = ? AND work_date = ?",
    ).get(staffId, today) as { status: string; notes: string } | undefined;
    assert.deepEqual(employeeClockIn, { status: "PRESENT", notes: "authenticated identity regression" });
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date = ?")
      .get(targetId, today)?.n, 0, "forged userId does not create a target employee row");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?")
      .get(staffId, today)?.n, 1);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_MARKED' AND entity_id = ?")
      .get(targetId, today)?.n, 0, "clock-in audit actor remains the authenticated employee");

    const clockOutPage = await request(staffJar, "/staff");
    assert.equal(clockOutPage.status, 200);
    const clockOutForm = actionForm(await clockOutPage.text(), "Clock out");
    clockOutForm.set("action", "clock-out");
    clockOutForm.set("userId", String(targetId));
    const clockOutResponse = await request(staffJar, "/staff", { method: "POST", body: clockOutForm });
    assert.equal(clockOutResponse.status, 200);

    const employeeClockOut = connection.prepare(
      "SELECT clock_out FROM attendance WHERE user_id = ? AND work_date = ?",
    ).get(staffId, today) as { clock_out: string | null } | undefined;
    assert.ok(employeeClockOut?.clock_out, "clock-out updates the authenticated employee's row");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM attendance WHERE user_id = ? AND work_date = ?")
      .get(targetId, today)?.n, 0, "forged userId does not clock out the target employee");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?")
      .get(staffId, today)?.n, 1);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_CLOCK_OUT' AND entity_id = ?")
      .get(targetId, today)?.n, 0, "clock-out audit actor remains the authenticated employee");
  });

  it("rejects malformed or missing required override fields without changing rows or audits", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-INVALID-OVERRIDE-01");
    const workDate = "2099-05-04";
    const template = await attendanceOverrideForm(managerJar, workDate, targetId);
    const cases: Array<[string, (form: FormData) => void]> = [
      ["missing date", (form) => form.delete("workDate")],
      ["malformed date", (form) => form.set("workDate", "2099-02-30")],
      ["missing employee id", (form) => form.delete("userId")],
      ["malformed employee id", (form) => form.set("userId", "12employee")],
      ["missing status", (form) => form.delete("status")],
      ["malformed status", (form) => form.set("status", "ON_LEAVE")],
      ["malformed clock-in time", (form) => form.set("clockIn", "24:00")],
      ["malformed clock-out time", (form) => form.set("clockOut", "16:90")],
    ];

    for (const [description, mutate] of cases) {
      const form = copyFormData(template);
      mutate(form);
      const before = attendanceSecuritySnapshot();
      const response = await request(managerJar, `/admin/attendance?date=${workDate}`, { method: "POST", body: form });
      assert.equal(response.status, 200, `${description} is safely rejected by the server action`);
      assert.deepEqual(attendanceSecuritySnapshot(), before, `${description} cannot mutate attendance or create an audit`);
    }

    // Clock times are intentionally optional for status-only register corrections.
    const statusOnly = copyFormData(template);
    statusOnly.set("status", "ABSENT");
    statusOnly.delete("clockIn");
    statusOnly.delete("clockOut");
    const accepted = await request(managerJar, `/admin/attendance?date=${workDate}`, { method: "POST", body: statusOnly });
    assert.equal(accepted.status, 200);
    assert.equal(connection.prepare("SELECT status FROM attendance WHERE user_id = ? AND work_date = ?")
      .get(targetId, workDate)?.status, "ABSENT");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE actor_id = ? AND action = 'ATTENDANCE_OVERRIDE' AND entity_id = ?")
      .get(assertSessionIdentity(managerJar, accounts.manager), `${targetId}:${workDate}`)?.n, 1,
    "valid status-only correction writes exactly one audit despite omitted optional times");
  });

  it("rejects invalid bulk dates and IDs on direct action requests without rows or audits", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const targetId = addAttendanceTarget("RBAC-ATTENDANCE-INVALID-BULK-01");
    const workDate = "2099-05-04";
    const page = await request(managerJar, `/admin/attendance?date=${workDate}`);
    assert.equal(page.status, 200);
    const template = actionForm(await page.text(), "Mark all absent");
    const cases: Array<[string, (form: FormData) => void]> = [
      ["missing date", (form) => form.delete("workDate")],
      ["malformed date", (form) => form.set("workDate", "2099-02-30")],
      ["missing IDs", (form) => form.delete("userIds")],
      ["malformed ID list", (form) => form.set("userIds", `${targetId},not-an-id`)],
      ["nonpositive ID", (form) => form.set("userIds", "0")],
      ["unsafe numeric ID", (form) => form.set("userIds", "9007199254740992")],
    ];

    for (const [description, mutate] of cases) {
      const form = copyFormData(template);
      form.set("workDate", workDate);
      form.set("userIds", String(targetId));
      mutate(form);
      const before = attendanceSecuritySnapshot();
      const response = await request(managerJar, `/admin/attendance?date=${workDate}`, { method: "POST", body: form });
      assert.equal(response.status, 200, `${description} returns controlled action feedback`);
      assert.ok((await response.text()).includes("The attendance submission was invalid. No changes were made."));
      assert.deepEqual(attendanceSecuritySnapshot(), before, `${description} cannot mutate attendance or create an audit`);
    }
  });
});

describe("loan HTTP authorization and truthful attachment feedback", { concurrency: false }, () => {
  it("requires an authenticated staff applicant and denies Staff direct loan approval", async () => {
    const staffJar = await actualLogin(accounts.staff.email, "/staff/loans/new");
    const staffId = assertSessionIdentity(staffJar, accounts.staff);
    const page = await request(staffJar, "/staff/loans/new");
    assert.equal(page.status, 200);
    const form = actionForm(await page.text(), 'name="amount"');
    form.set("kind", "LOAN");
    form.set("amount", "100.00");
    form.set("months", "1");
    form.set("reason", "Synthetic HTTP loan authorization request");
    form.set("declaration", "on");
    const beforeCount = connection.prepare("SELECT COUNT(*) AS n FROM loans").get()?.n;
    const beforeAudits = connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'LOAN_%'").get()?.n;

    const unauthenticated = await request({}, "/staff/loans/new", { method: "POST", body: copyFormData(form) });
    assert.ok([303, 307].includes(unauthenticated.status));
    assert.equal(new URL(unauthenticated.headers.get("location")!, baseUrl).pathname, "/login");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM loans").get()?.n, beforeCount);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'LOAN_%'").get()?.n, beforeAudits);

    const applied = await request(staffJar, "/staff/loans/new", { method: "POST", body: copyFormData(form) });
    assert.ok([303, 307].includes(applied.status));
    assert.equal(new URL(applied.headers.get("location")!, baseUrl).pathname, "/staff/loans");
    const loanId = connection.prepare("SELECT id FROM loans WHERE user_id = ? AND status = 'PENDING'").get(staffId)?.id as number;
    assert.ok(loanId > 0, "authenticated staff request creates a pending loan for the session owner");
    const managerJar = await actualLogin(accounts.manager.email);
    const detail = await request(managerJar, `/admin/loans/${loanId}`);
    assert.equal(detail.status, 200);
    const decisionForm = actionForm(await detail.text(), 'name="amount"');
    decisionForm.set("id", String(loanId));
    decisionForm.set("decision", "approve");
    decisionForm.set("amount", "100.00");
    decisionForm.set("months", "1");
    decisionForm.set("interestRate", "0");
    decisionForm.set("firstDeduction", "");
    decisionForm.set("note", "Unauthorized test decision");
    const denied = await request(staffJar, `/admin/loans/${loanId}`, { method: "POST", body: decisionForm });
    assert.ok([303, 307].includes(denied.status));
    assert.equal(connection.prepare("SELECT status FROM loans WHERE id = ?").get(loanId)?.status, "PENDING");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'LOAN_APPROVED' AND entity_id = ?")
      .get(String(loanId))?.n, 0);
  });

  it("reports that a request committed when its optional attachment is rejected", async () => {
    const staffId = addAttendanceTarget("RBAC-LOAN-ATTACHMENT-FAILURE-01");
    const staffJar = addSyntheticSession(staffId);
    const page = await request(staffJar, "/staff/loans/new");
    assert.equal(page.status, 200);
    const form = actionForm(await page.text(), 'name="amount"');
    form.set("kind", "LOAN");
    form.set("amount", "125.50");
    form.set("months", "1");
    form.set("reason", "Synthetic attachment feedback request");
    form.set("declaration", "on");
    form.set("supporting", new File(["not a supported attachment"], "unsupported.txt", { type: "text/plain" }));

    const response = await request(staffJar, "/staff/loans/new", { method: "POST", body: form });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(body.includes("Your request was submitted, but the supporting document could not be confirmed"), body);
    assert.ok(body.includes("Only verified PDF, Word, Excel and image files can be uploaded."), body);
    const loan = connection.prepare("SELECT id, status FROM loans WHERE user_id = ? AND reason = ?")
      .get(staffId, "Synthetic attachment feedback request") as { id: number; status: string } | undefined;
    assert.ok(loan && loan.id > 0);
    assert.equal(loan.status, "PENDING");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM documents WHERE loan_id = ?").get(loan.id)?.n, 0);
  });
});

describe("document HTTP authorization and confidential metadata", { concurrency: false }, () => {
  it("filters document listings and download bytes for Staff, Manager and Admin", async () => {
    const staffJar = await actualLogin(accounts.staff.email);
    const managerJar = await actualLogin(accounts.manager.email);
    const adminJar = await actualLogin(accounts.admin.email);
    const userId = (role: keyof typeof accounts) => connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts[role].employee)?.id as number;
    const staffId = userId("staff");
    const managerId = userId("manager");
    const adminId = userId("admin");
    const upload = (owner: number, actor: number, title: string, visible: boolean) => saveDocument({
      userId: owner,
      uploadedBy: actor,
      category: visible ? "OTHER" : "DISCIPLINARY",
      title,
      file: new File(["%PDF-1.7\nSynthetic test file\n%%EOF"], `${title}.pdf`, { type: "application/pdf" }),
      staffVisible: visible,
      requiresAcknowledgement: false,
    });
    const staffVisible = await upload(staffId, adminId, "Visible synthetic staff file", true);
    const staffConfidential = await upload(staffId, adminId, "Confidential synthetic staff file", false);
    const managerVisible = await upload(managerId, managerId, "Manager own synthetic file", true);
    assert.ok("id" in staffVisible && "id" in staffConfidential && "id" in managerVisible);

    const unauthenticated = await request({}, `/api/documents/${staffVisible.id}`);
    assert.equal(unauthenticated.status, 401);
    const staffOwn = await request(staffJar, `/api/documents/${staffVisible.id}`);
    assert.equal(staffOwn.status, 200);
    assert.equal(staffOwn.headers.get("x-content-type-options"), "nosniff");
    assert.equal(staffOwn.headers.get("cache-control"), "private, no-store");
    assert.match(staffOwn.headers.get("content-disposition") ?? "", /^attachment;/);
    assert.equal((await request(staffJar, `/api/documents/${staffConfidential.id}`)).status, 404);
    assert.equal((await request(managerJar, `/api/documents/${staffVisible.id}`)).status, 404);
    assert.equal((await request(managerJar, `/api/documents/${staffConfidential.id}`)).status, 404);
    assert.equal((await request(managerJar, `/api/documents/${managerVisible.id}`)).status, 200);
    assert.equal((await request(adminJar, `/api/documents/${staffConfidential.id}`)).status, 200);
    assert.equal((await request(adminJar, "/api/documents/0")).status, 404);
    assert.equal((await request(adminJar, "/api/documents/9007199254740992")).status, 404);

    const managerDirectory = await request(managerJar, "/admin/documents");
    assert.equal(managerDirectory.status, 200);
    const managerHtml = await managerDirectory.text();
    assert.ok(managerHtml.includes("Manager own synthetic file"));
    assert.ok(!managerHtml.includes("Visible synthetic staff file"));
    assert.ok(!managerHtml.includes("Confidential synthetic staff file"));
    const adminDirectory = await request(adminJar, "/admin/documents");
    assert.equal(adminDirectory.status, 200);
    assert.ok((await adminDirectory.text()).includes("Confidential synthetic staff file"));

    const deniedDetail = await request(managerJar, `/admin/staff/${staffId}/documents`);
    assert.ok([404, 307, 303].includes(deniedDetail.status));
    assert.ok(!(await deniedDetail.text()).includes("Confidential synthetic staff file"));
  });

  it("rejects direct Manager upload attempts against another employee", async () => {
    const managerJar = await actualLogin(accounts.manager.email);
    const managerId = connection.prepare("SELECT id FROM users WHERE employee_number = ?").get(accounts.manager.employee)?.id as number;
    const targetId = connection.prepare("SELECT id FROM users WHERE employee_number = ?").get(accounts.staff.employee)?.id as number;
    const page = await request(managerJar, `/admin/staff/${managerId}/documents`);
    assert.equal(page.status, 200);
    const form = actionForm(await page.text(), 'name="file"');
    form.set("userId", String(targetId));
    form.set("category", "OTHER");
    form.set("title", "Forged manager target document");
    form.set("file", new File(["%PDF-1.7\nSynthetic\n%%EOF"], "forged.pdf", { type: "application/pdf" }));
    const before = connection.prepare("SELECT COUNT(*) AS n FROM documents WHERE user_id = ?").get(targetId)?.n;
    const response = await request(managerJar, `/admin/staff/${managerId}/documents`, { method: "POST", body: form });
    assert.equal(response.status, 200);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM documents WHERE user_id = ?").get(targetId)?.n, before);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM documents WHERE title = 'Forged manager target document'").get()?.n, 0);
  });

  it("keeps leave and take-on submissions truthful when attachment persistence fails", async () => {
    const leaveTypeId = Number(connection.prepare(
      `INSERT INTO leave_types (code, name, requires_document, is_paid, allow_negative)
       VALUES (?, 'Synthetic evidence-required leave', 1, 0, 1)`,
    ).run(`HTTP-DOC-${crypto.randomBytes(5).toString("hex")}`).lastInsertRowid);
    const staffId = addAttendanceTarget("RBAC-DOCUMENT-WORKFLOW-FAILURE");
    const staffJar = addSyntheticSession(staffId);

    const leavePage = await request(staffJar, "/staff/leave/new");
    assert.equal(leavePage.status, 200);
    const leaveForm = actionForm(await leavePage.text(), 'name="attachments"');
    leaveForm.set("leaveTypeId", String(leaveTypeId));
    leaveForm.set("startDate", "2099-05-04");
    leaveForm.set("endDate", "2099-05-04");
    leaveForm.set("reason", "Synthetic required evidence test");
    leaveForm.set("declaration", "on");
    leaveForm.set("attachments", new File(["not an accepted file"], "evidence.txt", { type: "text/plain" }));
    const leaveResponse = await request(staffJar, "/staff/leave/new", { method: "POST", body: leaveForm });
    assert.equal(leaveResponse.status, 200);
    const leaveBody = await leaveResponse.text();
    assert.ok(leaveBody.includes("Your leave request was not submitted because the required supporting document could not be saved."), leaveBody);
    const leave = connection.prepare(
      `SELECT id, status FROM leave_requests WHERE user_id = ? AND reason = 'Synthetic required evidence test'`,
    ).get(staffId) as { id: number; status: string } | undefined;
    assert.equal(leave?.status, "CANCELLED");
    assert.ok(leave);
    const adminId = connection.prepare("SELECT id FROM users WHERE employee_number = ?").get(accounts.admin.employee)?.id as number;
    const managerJar = await actualLogin(accounts.manager.email);
    const adminJar = await actualLogin(accounts.admin.email);
    const leaveDocument = await saveDocument({
      userId: staffId,
      uploadedBy: adminId,
      category: "SICK_NOTE",
      title: "Hidden synthetic leave evidence",
      file: new File(["%PDF-1.7\nSynthetic\n%%EOF"], "private-leave.pdf", { type: "application/pdf" }),
      leaveRequestId: leave.id,
      staffVisible: false,
    });
    assert.ok("id" in leaveDocument);
    const managerLeaveDetail = await request(managerJar, `/admin/leave/${leave.id}`);
    assert.equal(managerLeaveDetail.status, 200);
    assert.ok(!(await managerLeaveDetail.text()).includes("Hidden synthetic leave evidence"));
    const adminLeaveDetail = await request(adminJar, `/admin/leave/${leave.id}`);
    assert.equal(adminLeaveDetail.status, 200);
    assert.ok((await adminLeaveDetail.text()).includes("private-leave.pdf"));

    const { createLoanRequest } = await import("../src/lib/loans");
    const loanId = createLoanRequest({ userId: staffId, kind: "LOAN", amount: 100, months: 1, reason: "Synthetic document access test" });
    const loanDocument = await saveDocument({
      userId: staffId,
      uploadedBy: adminId,
      category: "OTHER",
      title: "Hidden synthetic loan evidence",
      file: new File(["%PDF-1.7\nSynthetic\n%%EOF"], "private-loan.pdf", { type: "application/pdf" }),
      loanId,
      staffVisible: false,
    });
    assert.ok("id" in loanDocument);
    const managerLoanDetail = await request(managerJar, `/admin/loans/${loanId}`);
    assert.equal(managerLoanDetail.status, 200);
    assert.ok(!(await managerLoanDetail.text()).includes("Hidden synthetic loan evidence"));
    const adminLoanDetail = await request(adminJar, `/admin/loans/${loanId}`);
    assert.equal(adminLoanDetail.status, 200);
    assert.ok((await adminLoanDetail.text()).includes("private-loan.pdf"));

    const takeOnPage = await request(staffJar, "/staff/take-on");
    assert.equal(takeOnPage.status, 200);
    const takeOnForm = actionForm(await takeOnPage.text(), 'name="id_copy"');
    takeOnForm.set("intent", "draft");
    takeOnForm.set("id_copy", new File(["not an accepted file"], "identity.txt", { type: "text/plain" }));
    const takeOnResponse = await request(staffJar, "/staff/take-on", { method: "POST", body: takeOnForm });
    assert.equal(takeOnResponse.status, 200);
    const takeOnBody = await takeOnResponse.text();
    assert.ok(takeOnBody.includes("Your take-on information was saved, but these attachments could not be confirmed"), takeOnBody);
    assert.equal(connection.prepare("SELECT status FROM employee_details WHERE user_id = ?").get(staffId)?.status, "DRAFT");
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM documents WHERE user_id = ? AND original_name = 'identity.txt'").get(staffId)?.n, 0);
  });
});

describe("RBAC-01 real HTTP login and logout flows", { concurrency: false }, () => {
  it("logs Admin in, logs out, then denies Manager the requested Admin-only destination", async () => {
    const jar: SessionJar = {};
    const adminPage = await loginPage(jar);
    const login = await request(jar, adminPage.action, {
      method: "POST",
      body: loginForm(adminPage.form, accounts.admin.email, "/admin"),
    });
    assert.ok([303, 307].includes(login.status), `Admin login did not redirect (${login.status}); server: ${serverErrors.join(" | ")}`);
    assert.equal(new URL(login.headers.get("location")!, baseUrl).pathname, "/admin");
    assert.ok(jar.cookie, "actual login should issue a session cookie");
    const preLogoutToken = jar.cookie;
    assertSessionIdentity(jar, accounts.admin);
    const dashboard = await request(jar, "/admin");
    assert.equal(dashboard.status, 200);
    assertRenderedIdentity(await dashboard.text(), "admin");

    const logout = await request(jar, "/api/sign-out", { method: "POST" });
    assert.equal(logout.status, 303);
    assert.equal(new URL(logout.headers.get("location")!, baseUrl).pathname, "/login");
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ?")
      .get(hashToken(preLogoutToken))?.count, 0, "logout deletes the hashed pre-logout session row");
    const staleAdmin = await request({ cookie: preLogoutToken }, "/admin");
    assert.ok([303, 307].includes(staleAdmin.status));
    assert.equal(new URL(staleAdmin.headers.get("location")!, baseUrl).pathname, "/login");
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ?")
      .get(hashToken(preLogoutToken))?.count, 0, "replayed logged-out token remains absent from the session table");

    const managerPage = await loginPage(jar);
    const managerLogin = await request(jar, managerPage.action, {
      method: "POST",
      body: loginForm(managerPage.form, accounts.manager.email, "/admin/settings"),
    });
    assert.ok([303, 307].includes(managerLogin.status), `Manager login did not redirect (${managerLogin.status})`);
    assert.equal(new URL(managerLogin.headers.get("location")!, baseUrl).pathname, "/admin/settings");
    assert.ok(jar.cookie, "Manager login should establish a new session");
    assertSessionIdentity(jar, accounts.manager);
    const restrictedRoutes = [
      { route: "/admin/settings", marker: "Leave types and accrual" },
      { route: "/admin/staff/new", marker: "Creates their account and starts their leave accrual" },
      { route: "/admin/staff/import", marker: "Upload and preview" },
    ];
    for (const testCase of restrictedRoutes) {
      const restricted = await request(jar, testCase.route);
      assert.ok([303, 307].includes(restricted.status), `${testCase.route} must be denied`);
      assert.equal(new URL(restricted.headers.get("location")!, baseUrl).pathname, "/staff");
      assert.ok(!(await restricted.text()).includes(testCase.marker), `${testCase.route} content is absent`);
    }
    const ownIdentity = await request(jar, "/admin");
    assert.equal(ownIdentity.status, 200);
    assertRenderedIdentity(await ownIdentity.text(), "manager");
    assert.ok(!jar.cookie?.includes(password), "session cookie must not contain credentials");
  });

  it("replaces a same-browser session and invalidates the replaced session on logout", async () => {
    const jar: SessionJar = {};
    const page = await loginPage(jar);
    const signIn = async (email: string) => request(jar, page.action, {
      method: "POST",
      body: loginForm(page.form, email, "/admin"),
    });
    await signIn(accounts.admin.email);
    const oldAdminToken = jar.cookie;
    assert.ok(oldAdminToken);
    assertSessionIdentity(jar, accounts.admin);
    await signIn(accounts.manager.email);
    assert.ok(jar.cookie && jar.cookie !== oldAdminToken, "second login replaces the browser token");
    const managerUserId = assertSessionIdentity(jar, accounts.manager);
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ?")
      .get(hashToken(oldAdminToken))?.count, 0, "replacement deletes the old hashed Admin session row");
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ? AND user_id = ?")
      .get(hashToken(jar.cookie), managerUserId)?.count, 1, "new hashed session row belongs to the Manager");
    const oldBrowser: SessionJar = { cookie: oldAdminToken };
    const oldResponse = await request(oldBrowser, "/admin");
    assert.ok([303, 307].includes(oldResponse.status), "replaced Admin session is invalidated");
    assert.equal(new URL(oldResponse.headers.get("location")!, baseUrl).pathname, "/login");
    const managerHome = await request(jar, "/admin");
    assert.equal(managerHome.status, 200);
    assertRenderedIdentity(await managerHome.text(), "manager");
    const preLogoutToken = jar.cookie;
    await request(jar, "/api/sign-out", { method: "POST" });
    assert.ok(preLogoutToken);
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM sessions WHERE id = ?")
      .get(hashToken(preLogoutToken))?.count, 0, "logout deletes the replaced Manager's hashed session row");
    const loggedOut = await request({ cookie: preLogoutToken }, "/admin");
    assert.ok([303, 307].includes(loggedOut.status), "logout invalidates the active session");
    assert.equal(new URL(loggedOut.headers.get("location")!, baseUrl).pathname, "/login");
  });

  it("keeps concurrent Admin and Manager HTTP cookie jars isolated", async () => {
    const login = (email: string) => {
      const jar: SessionJar = {};
      return loginPage(jar).then(({ action, form }) => request(jar, action, {
        method: "POST",
        body: loginForm(form, email, "/admin"),
      })).then(() => jar);
    };
    const [adminJar, managerJar] = await Promise.all([login(accounts.admin.email), login(accounts.manager.email)]);
    assert.ok(adminJar.cookie && managerJar.cookie && adminJar.cookie !== managerJar.cookie);
    const [admin, manager] = await Promise.all([request(adminJar, "/admin"), request(managerJar, "/admin")]);
    assert.equal(admin.status, 200);
    assert.equal(manager.status, 200);
    const [adminBody, managerBody] = await Promise.all([admin.text(), manager.text()]);
    assert.match(adminBody, new RegExp(`Good (morning|afternoon|evening), ${accounts.admin.first}`));
    assert.match(managerBody, new RegExp(`Good (morning|afternoon|evening), ${accounts.manager.first}`));
    const adminSettings = await request(adminJar, "/admin/settings");
    const managerSettings = await request(managerJar, "/admin/settings");
    assert.equal(adminSettings.status, 200);
    assert.ok([303, 307].includes(managerSettings.status));
    assert.ok(!((await managerSettings.text()).includes("Leave types and accrual")));
  });

  it("allows Admin to change a company setting with the same payload denied to Manager", async () => {
    const jar = await actualLogin(accounts.admin.email);
    const adminId = assertSessionIdentity(jar, accounts.admin);
    const page = await request(jar, "/admin/settings");
    assert.equal(page.status, 200);
    assertRenderedIdentity(await page.clone().text(), "admin");
    const formData = actionForm(await page.text(), 'name="enabled"');
    formData.set("enabled", "on");
    const before = connection.prepare("SELECT COUNT(*) AS count FROM app_settings WHERE key = ?")
      .get("registration.self_service_enabled")?.count;
    assert.equal(before, 0, "isolated fixture has no prior company setting row");

    const response = await request(jar, "/admin/settings", { method: "POST", body: formData });
    assert.equal(response.status, 200, "Admin Server Action completes successfully");
    const setting = connection.prepare("SELECT value, updated_by FROM app_settings WHERE key = ?")
      .get("registration.self_service_enabled") as { value: string; updated_by: number } | undefined;
    assert.deepEqual(setting, { value: "1", updated_by: adminId });
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE actor_id = ? AND action = ?")
      .get(adminId, "SETTING_CHANGED")?.count, 1);
  });

  it("allows Admin to create an employee with the same valid payload denied to Manager", async () => {
    const jar = await actualLogin(accounts.admin.email);
    const adminId = assertSessionIdentity(jar, accounts.admin);
    const page = await request(jar, "/admin/staff/new");
    assert.equal(page.status, 200);
    assertRenderedIdentity(await page.clone().text(), "admin");
    const formData = actionForm(await page.text(), 'name="employeeNumber"');
    validEmployeePayload(formData, "RBAC-ADMIN-CREATE-01");
    const beforeUsers = connection.prepare("SELECT COUNT(*) AS count FROM users").get()?.count;
    const beforeUploads = uploadSnapshot();

    const response = await request(jar, "/admin/staff/new", { method: "POST", body: formData });
    assert.equal(response.status, 200, "Admin createEmployee Server Action completes");
    const created = connection.prepare(
      "SELECT first_name, last_name, role, must_change_password FROM users WHERE employee_number = ?",
    ).get("RBAC-ADMIN-CREATE-01") as
      | { first_name: string; last_name: string; role: string; must_change_password: number }
      | undefined;
    assert.deepEqual(created, { first_name: "Fictional", last_name: "Employee", role: "STAFF", must_change_password: 1 });
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM users").get()?.count, Number(beforeUsers) + 1);
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE actor_id = ? AND action = ?")
      .get(adminId, "STAFF_CREATED")?.count, 1);
    assert.deepEqual(uploadSnapshot(), beforeUploads);
  });

  it("allows Admin to create a pending CSV batch with the same valid file denied to Manager", async () => {
    const jar = await actualLogin(accounts.admin.email);
    const adminId = assertSessionIdentity(jar, accounts.admin);
    const page = await request(jar, "/admin/staff/import");
    assert.equal(page.status, 200);
    assertRenderedIdentity(await page.clone().text(), "admin");
    const formData = actionForm(await page.text(), 'name="file"');
    const csv = validImportCsv("RBAC-ADMIN-IMPORT-01");
    formData.set("file", new File([csv], "rbac-admin-import.csv", { type: "text/csv" }));
    const beforeUploads = uploadSnapshot();

    const response = await request(jar, "/admin/staff/import", { method: "POST", body: formData });
    assert.ok([303, 307].includes(response.status), "Admin uploadStaffFile action redirects to its import preview");
    const location = new URL(response.headers.get("location")!, baseUrl);
    assert.equal(location.pathname, "/admin/staff/import/1");
    const batch = connection.prepare("SELECT uploaded_by, row_count, payload, status FROM staff_import_batches WHERE id = 1")
      .get() as { uploaded_by: number; row_count: number; payload: string; status: string } | undefined;
    assert.ok(batch);
    assert.equal(batch.uploaded_by, adminId);
    assert.equal(batch.row_count, 1);
    assert.equal(batch.status, "PENDING");
    assert.equal(JSON.parse(batch.payload)[0].employee_number, "RBAC-ADMIN-IMPORT-01");
    assert.deepEqual(uploadSnapshot(), beforeUploads, "CSV import stores its pending batch without writing upload files");
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM users WHERE employee_number = ?")
      .get("RBAC-ADMIN-IMPORT-01")?.count, 0, "preview does not create the employee before approval");
  });

  it("rejects a Manager on an Admin-only Server Action without changing the isolated database", async () => {
    const jar = await actualLogin(accounts.manager.email);
    const admin = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.admin.employee) as { id: number };
    const adminJar = addSyntheticSession(admin.id);
    const settingsPage = await request(adminJar, "/admin/settings");
    assert.equal(settingsPage.status, 200);
    const formData = actionForm(await settingsPage.text(), 'name="enabled"');
    formData.set("enabled", "on");
    const beforeDatabase = databaseSnapshot();
    const beforeUploads = uploadSnapshot();
    const restrictedAction = await request(jar, "/admin/settings", {
      method: "POST",
      body: formData,
    });
    assert.ok([303, 307].includes(restrictedAction.status));
    assert.equal(new URL(restrictedAction.headers.get("location")!, baseUrl).pathname, "/staff");
    assert.deepEqual(databaseSnapshot(), beforeDatabase);
    assert.deepEqual(uploadSnapshot(), beforeUploads);
  });

  it("rejects a Manager's valid staff creation action before validation or database writes", async () => {
    const jar = await actualLogin(accounts.manager.email);
    const admin = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.admin.employee) as { id: number };
    const adminPage = await request(addSyntheticSession(admin.id), "/admin/staff/new");
    assert.equal(adminPage.status, 200);
    const formData = actionForm(await adminPage.text(), 'name="employeeNumber"');
    validEmployeePayload(formData, "RBAC-DENIED-CREATE-01");
    const beforeDatabase = databaseSnapshot();
    const beforeUploads = uploadSnapshot();
    const response = await request(jar, "/admin/staff/new", { method: "POST", body: formData });
    assert.ok([303, 307].includes(response.status));
    assert.equal(new URL(response.headers.get("location")!, baseUrl).pathname, "/staff");
    assert.deepEqual(databaseSnapshot(), beforeDatabase);
    assert.deepEqual(uploadSnapshot(), beforeUploads);
    assert.equal(
      connection.prepare("SELECT COUNT(*) AS count FROM users WHERE employee_number = ?")
        .get("RBAC-DENIED-CREATE-01")?.count,
      0,
    );
  });

  it("rejects a Manager's valid CSV import action before creating a batch or upload", async () => {
    const jar = await actualLogin(accounts.manager.email);
    const admin = connection.prepare("SELECT id FROM users WHERE employee_number = ?")
      .get(accounts.admin.employee) as { id: number };
    const adminPage = await request(addSyntheticSession(admin.id), "/admin/staff/import");
    assert.equal(adminPage.status, 200);
    const formData = actionForm(await adminPage.text(), 'name="file"');
    formData.set("file", new File([validImportCsv("RBAC-DENIED-IMPORT-01")], "rbac-valid-import.csv", { type: "text/csv" }));
    const beforeDatabase = databaseSnapshot();
    const beforeUploads = uploadSnapshot();
    const beforeBatches = connection.prepare("SELECT COUNT(*) AS count FROM staff_import_batches").get()?.count;
    const response = await request(jar, "/admin/staff/import", { method: "POST", body: formData });
    assert.ok([303, 307].includes(response.status));
    assert.equal(new URL(response.headers.get("location")!, baseUrl).pathname, "/staff");
    assert.deepEqual(databaseSnapshot(), beforeDatabase);
    assert.deepEqual(uploadSnapshot(), beforeUploads);
    assert.equal(connection.prepare("SELECT COUNT(*) AS count FROM staff_import_batches").get()?.count, beforeBatches);
  });
});
