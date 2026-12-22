import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import { hashPassword } from "../src/lib/passwords.ts";

const loopback = "127.0.0.1";
const standalone = ".next/standalone/server.js";
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", HOSTNAME: loopback };

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  server.listen(0, loopback);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "avemel-security-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function start(
  command: string,
  args: string[],
  port: number,
  options: { cwd?: string; env: NodeJS.ProcessEnv },
  readyPath = "/api/health",
) {
  const child = spawn(command, args, options);
  await once(child, "spawn");
  const closed = once(child, "close");
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => { output += chunk.toString(); });
  }
  const base = `http://${loopback}:${port}`;
  const stop = async () => {
    child.kill();
    await closed;
  };
  try {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && child.exitCode === null) {
      const response = await fetch(base + readyPath, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (response) {
        await response.arrayBuffer();
        if (readyPath === "/api/health") assert.equal(response.status, 200, output);
        return { base, stop };
      }
      await delay(150);
    }
    assert.fail(`Server did not start:\n${output}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

for (const [name, args] of [
  ["standalone / Docker command", [standalone]],
  ["npm start script", ["scripts/start.mjs"]],
  ["Next production CLI", ["node_modules/next/dist/bin/next", "start", "-H", loopback]],
] as const) {
  test(`${name} exits nonzero for insecure production configuration`, async () => {
    const result = spawnSync(process.execPath, args, {
      env: { ...env, NODE_ENV: "production", PORT: String(await freePort()), ALLOW_INSECURE_COOKIES: "true" },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /Production requires secure cookies/);
  });
}

async function postForm(base: string, path: string, values: Record<string, string>) {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  const html = await response.text();
  const form = new FormData();
  for (const [tag, name] of html.matchAll(/<input[^>]+name="(\$ACTION_[^"]+)"[^>]*>/g)) {
    const value = tag.match(/\bvalue="([^"]*)"/)?.[1] ?? "";
    form.set(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  }
  assert.ok([...form.keys()].length, "Expected a server action form");
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return fetch(base + path, { method: "POST", body: form, headers: { Origin: base }, redirect: "manual" });
}

function setCookie(response: Response, name: string, secure: boolean): string {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  assert.ok(cookie, `Missing ${name} on response ${response.status}`);
  assert.equal(/;\s*Secure(?:;|$)/i.test(cookie), secure);
  assert.match(cookie, /;\s*SameSite=Lax(?:;|$)/i);
  return cookie;
}

for (const dev of [false, true]) {
  test(dev ? "localhost HTTP development signs in and uses the session" : "production issues Secure session and company cookies", async (t) => {
    const dir = scratch(t);
    const databasePath = join(dir, "fixture.db");
    const password = randomBytes(24).toString("hex");
    const db = new Database(databasePath);
    try {
      db.exec(readFileSync("src/lib/schema.sql", "utf8"));
      db.prepare(`INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, start_date)
                  VALUES ('FIXTURE', 'Test', 'Employee', 'fixture@example.test', ?, 'STAFF', '2025-01-01')`).run(hashPassword(password));
    } finally {
      db.close();
    }

    if (dev) {
      for (const file of ["src", "public", "package.json", "tsconfig.json", "next.config.ts", "postcss.config.mjs"]) {
        cpSync(file, join(dir, file), { recursive: true });
      }
      symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "junction");
    }
    const port = await freePort();
    const args = dev ? ["-e", `require('next/dist/server/lib/start-server').startServer({dir:process.cwd(), hostname:'${loopback}', port:Number(process.env.PORT), isDev:true}).catch(error => { console.error(error); process.exit(1); })`] : [standalone];
    const server = await start(process.execPath, args, port, {
      cwd: dev ? dir : undefined,
      env: { ...env, NODE_ENV: dev ? "development" : "production", PORT: String(port), DATABASE_PATH: databasePath,
        UPLOAD_DIR: join(dir, "uploads"), DEMO_MODE: "0", ALLOW_INSECURE_COOKIES: "false" },
    });
    try {
      const response = await postForm(server.base, "/login?company=AVE", { email: "fixture@example.test", password, company: "AVE", next: "" });
      assert.equal(response.status, 303);
      const session = setCookie(response, "avemel_session", !dev);
      assert.match(session, /;\s*HttpOnly(?:;|$)/i);
      assert.match(setCookie(response, "avemel_company", !dev), /^avemel_company=AVE;/);
      if (dev) {
        const page = await fetch(server.base + "/staff", { headers: { Cookie: session.split(";")[0] }, redirect: "manual" });
        assert.equal(page.status, 200);
        await page.arrayBuffer();
      }
    } finally {
      await server.stop();
    }
  });
}

test("production issues a Secure demo gate cookie", async (t) => {
  const dir = scratch(t);
  const port = await freePort();
  const passcode = randomBytes(24).toString("hex");
  const server = await start(process.execPath, [standalone], port, {
    env: { ...env, PORT: String(port), DEMO_MODE: "1", DEMO_PASSCODE: passcode,
      DATABASE_PATH: join(dir, "demo.db"), UPLOAD_DIR: join(dir, "uploads"), ALLOW_INSECURE_COOKIES: "false" },
  }, "/demo-gate");
  try {
    const response = await postForm(server.base, "/demo-gate", { passcode, next: "/" });
    assert.equal(response.status, 303);
    assert.match(setCookie(response, "avemel_demo_gate", true), /;\s*HttpOnly(?:;|$)/i);
  } finally {
    await server.stop();
  }
});

test("plain staff import displays credentials once and rejects a repeated apply", async (t) => {
  const dir = scratch(t);
  const databasePath = join(dir, "handoff.db");
  const token = randomBytes(32).toString("hex");
  const cookie = `avemel_session=${token}`;
  const db = new Database(databasePath);
  try {
    db.exec(readFileSync("src/lib/schema.sql", "utf8"));
    db.exec(`INSERT INTO users (employee_number, first_name, last_name, email, password_hash, role, start_date)
             VALUES ('ADMIN', 'Test', 'Administrator', 'admin@example.test', 'fixture', 'ADMIN', '2025-01-01')`);
    db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, 1, '2099-01-01')")
      .run(createHash("sha256").update(token).digest("hex"));
    db.prepare("INSERT INTO staff_import_batches (filename, uploaded_by, row_count, payload, status) VALUES ('synthetic.csv', 1, 1, ?, 'PENDING')")
      .run(JSON.stringify([{ employee_number: "0007", first_name: "Fixture" }]));
  } finally {
    db.close();
  }
  const port = await freePort();
  const server = await start(process.execPath, [standalone], port, {
    env: { ...env, PORT: String(port), DATABASE_PATH: databasePath, UPLOAD_DIR: join(dir, "uploads"), DEMO_MODE: "0" },
  });
  const page = `${server.base}/admin/staff/import/1`;
  try {
    const preview = await fetch(page, { headers: { Cookie: cookie } });
    assert.equal(preview.status, 200);
    const html = await preview.text();
    const applyForm = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].find(([text]) => text.includes("Apply the import"))?.[0];
    assert.ok(applyForm);
    const form = new FormData();
    for (const [tag, name] of applyForm.matchAll(/<input[^>]+name="(\$ACTION_[^"]+)"[^>]*>/g)) {
      const value = tag.match(/\bvalue="([^"]*)"/)?.[1] ?? "";
      form.set(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    }
    assert.ok([...form.keys()].length);
    form.set("batchId", "1");
    const submit = () => fetch(page, { method: "POST", headers: { Cookie: cookie, Origin: server.base }, body: form, redirect: "manual" });
    const applied = await submit();
    assert.equal(applied.status, 200);
    assert.match(applied.headers.get("cache-control") ?? "", /no-store/);
    const rendered = (await applied.text()).split("<script>")[0];
    assert.ok(rendered.includes("Temporary passwords"), "Handoff table must be in the plain HTML response");
    const password = rendered.match(/Avemel-[a-zA-Z0-9_-]{16}/)?.[0];
    assert.ok(password, "Expected a temporary password in the authenticated handoff only");
    assert.ok(![...applied.headers.values()].some((value) => value.includes(password)));
    const reread = await fetch(page, { headers: { Cookie: cookie } });
    assert.ok(!(await reread.text()).includes(password));
    const repeat = await submit();
    assert.ok(!(await repeat.text()).includes(password));
    const snapshot = new Database(databasePath, { readonly: true });
    try {
      assert.deepEqual(snapshot.prepare("SELECT count(*) AS n FROM users WHERE employee_number = '0007'").get(), { n: 1 });
      assert.deepEqual(snapshot.prepare("SELECT status FROM staff_import_batches WHERE id = 1").get(), { status: "APPLIED" });
      assert.deepEqual(snapshot.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'STAFF_IMPORTED'").get(), { n: 1 });
      assert.ok(!JSON.stringify(snapshot.prepare("SELECT detail FROM audit_log").all()).includes(password));
    } finally {
      snapshot.close();
    }
  } finally {
    await server.stop();
  }
});

test("the tunnel proxy rejects other peers and replaces untrusted identity headers", async (t) => {
  const dir = scratch(t);
  const upstream = createServer((req, res) => res.end(JSON.stringify(req.headers)));
  const upstreamPort = await listen(upstream);
  try {
    for (const trusted of [false, true]) {
      const port = await freePort();
      const proxy = await start(process.env.CADDY_BIN ?? "caddy", ["run", "--config", resolve("Caddyfile.tunnel"), "--adapter", "caddyfile"], port, {
        env: { ...env, AVEMEL_DOMAIN: loopback, AVEMEL_TUNNEL_PORT: String(port),
          AVEMEL_TUNNEL_CONNECTOR_IP: trusted ? loopback : "192.0.2.5", AVEMEL_UPSTREAM: `${loopback}:${upstreamPort}`,
          AVEMEL_ACCESS_LOG: join(dir, "access.log").replaceAll("\\", "/") },
      }, "/");
      try {
        const headers = { "CF-Connecting-IP": "2001:db8::42", "X-Forwarded-For": "192.0.2.99, 198.51.100.4",
          "X-Forwarded-Host": "untrusted.example", "X-Forwarded-Port": "81", "X-Forwarded-Proto": "https",
          "X-Real-IP": "192.0.2.99", "Forwarded": "for=192.0.2.99", "True-Client-IP": "192.0.2.99" };
        const response = await fetch(proxy.base, { headers });
        assert.equal(response.status, trusted ? 200 : 403);
        if (!trusted) { await response.arrayBuffer(); continue; }
        const forwarded = await response.json();
        assert.equal(forwarded["x-forwarded-for"], "2001:db8::42");
        assert.equal(forwarded["x-forwarded-host"], loopback);
        assert.equal(forwarded["x-forwarded-proto"], "https");
        for (const name of ["cf-connecting-ip", "true-client-ip", "x-real-ip", "forwarded", "x-forwarded-port"]) {
          assert.equal(forwarded[name], undefined, name);
        }
        for (const invalid of [{ "X-Forwarded-Proto": "https" }, { "X-Forwarded-Proto": "https", "CF-Connecting-IP": "invalid" },
          { ...headers, "X-Forwarded-Proto": "http" }]) {
          const rejected = await fetch(proxy.base, { headers: invalid });
          assert.equal(rejected.status, 403);
          await rejected.arrayBuffer();
        }
      } finally {
        await proxy.stop();
      }
    }
  } finally {
    await new Promise<void>((done) => upstream.close(() => done()));
  }
});
