import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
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
  throw new Error(`Isolated Next server did not become ready: ${String(lastError ?? "timeout")}; ${serverErrors.join(" | ")}`);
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
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    server.once("error", (error) => { serverSpawnError = error; });
    server.stderr?.setEncoding("utf8");
    server.stderr?.on("data", (chunk: string) => {
      const lines = chunk.split(/\r?\n/).filter((line) => /error|exception|failed/i.test(line));
      serverErrors.push(...lines.map((line) => line
        .replaceAll(password, "[redacted]")
        .replaceAll(accounts.admin.email, "[redacted]")
        .replaceAll(accounts.manager.email, "[redacted]")
        .replace(/[a-f0-9]{64}/gi, "[redacted]")));
      serverErrors = serverErrors.slice(-12);
    });
    await waitForServer();
    // Next dev may answer its first request for a route with a transient 404
    // while compiling that route. Warm the guarded pages before asserting RBAC.
    for (const route of ["/staff", "/admin", "/admin/settings", "/admin/staff/new", "/admin/staff/import"]) {
      const routeDeadline = Date.now() + 30_000;
      let response: Response | undefined;
      while (Date.now() < routeDeadline) {
        response = await fetch(new URL(route, baseUrl), {
          redirect: "manual",
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
        await response.arrayBuffer();
        if (response.status !== 404) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      assert.ok(response && response.status !== 404, `Next dev route ${route} should finish compiling`);
    }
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
