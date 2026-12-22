import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import { stageCredentialExport } from "../scripts/credential-export";
import { verifyPassword } from "../src/lib/passwords";
import { CREDENTIAL_COLUMN_ERROR, hasCredentialColumns, parseCsv } from "../src/lib/staff-import";

const windows = process.platform === "win32";

function powershell(script: string, target: string): string {
  const executable = path.join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = spawnSync(executable, ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; ${script}`], {
    encoding: "utf8", env: { ...process.env, AVEMEL_ACL_TEST_PATH: target }, windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t: TestContext) {
  // Some Windows test runners share TEMP with other identities. Use a private
  // profile ancestor on Windows so the success cases meet the export policy.
  const base = windows ? process.env.LOCALAPPDATA ?? os.tmpdir() : os.tmpdir();
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(base, "avemel-delivery-test-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const database = path.join(root, "fixture.db");
  const source = path.join(root, "roster.csv");
  fs.writeFileSync(source, 'employee_number,first_name,last_name,email,id_number\n0007,Test,"Example, Jr",,9999999999999\n');

  function run(...args: string[]) {
    return runWithFault(undefined, ...args);
  }

  function runWithFault(fault: string | undefined, ...args: string[]) {
    const preload = fault ? writeFault(root, fault) : undefined;
    const result = spawnSync(process.execPath, [...(preload ? ["--require", preload] : []), "--import", "tsx", "scripts/import-staff.ts", source, ...args], {
      encoding: "utf8", timeout: 60_000, env: { ...process.env, DEMO_MODE: "0", DATABASE_PATH: database },
    });
    assert.ifError(result.error);
    return result;
  }

  function records() {
    const conn = new Database(database, { readonly: true });
    try {
      return {
        users: conn.prepare("SELECT employee_number, first_name, email, id_number, password_hash, must_change_password FROM users").all() as {
          employee_number: string; first_name: string; email: string; id_number: string; password_hash: string; must_change_password: number;
        }[],
        audit: conn.prepare("SELECT action, detail FROM audit_log").all(),
      };
    } finally {
      conn.close();
    }
  }

  return { root, database, source, run, runWithFault, records };
}

function privateDirectory(root: string): string {
  const directory = path.join(root, "private");
  fs.mkdirSync(directory, { mode: 0o700 });
  if (windows) {
    powershell(String.raw`
      $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
      $acl = [Security.AccessControl.DirectorySecurity]::new()
      $acl.SetOwner($sid)
      $acl.SetAccessRuleProtection($true, $false)
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
      Set-Acl -LiteralPath $env:AVEMEL_ACL_TEST_PATH -AclObject $acl
    `, directory);
  }
  return directory;
}

function writeFault(root: string, mode: string): string {
  const preload = path.join(root, "synthetic-fault.cjs");
  fs.writeFileSync(preload, `const mode = ${JSON.stringify(mode)};\n` + String.raw`
const fs = require('node:fs');
const cp = require('node:child_process');
const { createRequire, syncBuiltinESMExports } = require('node:module');
const Database = createRequire(require('node:path').resolve('package.json'))('better-sqlite3');
if (mode === 'commit error' || mode === 'before commit') {
  const original = Database.prototype.transaction;
  Database.prototype.transaction = function (fn) {
    const db = this;
    return original.call(db, function (...args) {
      const result = fn.apply(this, args);
      if (result?.publish) {
        if (mode === 'before commit') process.exit(86);
        db.exec('CREATE TABLE delivery_probe (user_id INTEGER REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED); INSERT INTO delivery_probe VALUES (-1);');
      }
      return result;
    });
  };
} else if (mode === 'collision' || mode === 'after commit') {
  const original = fs.linkSync;
  fs.linkSync = function (source, target) {
    if (mode === 'after commit') process.exit(87);
    fs.writeFileSync(target, 'existing synthetic file', { flag: 'wx' });
    return original(source, target);
  };
} else if (process.platform === 'win32') {
  const original = cp.spawnSync;
  cp.spawnSync = function (command, args, options) {
    if (!options?.input || !options?.env?.AVEMEL_CREDENTIAL_EXPORT_PATH) return original(command, args, options);
    const index = args.indexOf('-EncodedCommand') + 1;
    const program = Buffer.from(args[index], 'base64').toString('utf16le');
    const modified = [...args];
    const change = program.replace('[Console]::OpenStandardInput().CopyTo($stream)', '$stream.WriteByte(123); $stream.Flush($true); [Environment]::Exit(88)');
    if (change === program) throw new Error('Write fault hook missing');
    modified[index] = Buffer.from(change, 'utf16le').toString('base64');
    return original(command, modified, options);
  };
  syncBuiltinESMExports();
} else {
  const original = fs.writeFileSync;
  fs.writeFileSync = function (target, ...args) {
    if (typeof target !== 'number') return original(target, ...args);
    fs.writeSync(target, '{');
    throw new Error('Synthetic partial write');
  };
}
`);
  return preload;
}

test("staff CSV parsing rejects credential columns and retains genuine identifiers", () => {
  for (const name of ["Temporary Password", "password_hash", "loginPwd", "pass-code", "API Key", "AccessToken", " PIN ", "OTP", "PIN Code", "pwd_hash", "Recovery Code"]) {
    assert.throws(() => parseCsv(`employee_number,first_name,${name}`, { staffOnly: true }), { message: CREDENTIAL_COLUMN_ERROR });
  }
  const csv = "employee_number,first_name,email,id_number,manager_employee_number,unused\n0007,Test,staff@example.test,9999999999999,0001,ignored";
  assert.deepEqual(parseCsv(csv, { staffOnly: true }), [{
    employee_number: "0007", first_name: "Test", email: "staff@example.test", id_number: "9999999999999", manager_employee_number: "0001",
  }]);
  assert.equal(hasCredentialColumns([{ temporary_password: "test value" }]), true);
  assert.equal(hasCredentialColumns(parseCsv(csv, { staffOnly: true })), false);
});

test("CLI rejects a credential-bearing roster before opening the database", (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.source, "employee_number,first_name,passphrase\n0007,Test,synthetic-input-marker\n");
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Remove credential columns/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-input-marker/);
  assert.equal(fs.existsSync(f.database), false);
});

test("default CLI import cannot create accounts or export credentials", (t) => {
  const f = fixture(t);
  const preview = f.run("--dry-run");
  assert.equal(preview.status, 0, preview.stderr);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--credentials-out/);
  assert.deepEqual(f.records(), { users: [], audit: [] });
  assert.ok(!fs.readdirSync(f.root).some((name) => name.endsWith(".json") || name.endsWith(".pending")));
});

test("only a JSON export extension is supported", (t) => {
  const f = fixture(t);
  const result = f.run("--credentials-out", path.join(f.root, "credentials.csv"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /require a \.json path/);
  assert.equal(fs.existsSync(f.database), false);
});

test("insecure and linked export directories fail closed", (t) => {
  const f = fixture(t);
  const shared = path.join(f.root, "shared");
  fs.mkdirSync(shared, { mode: 0o755 });
  if (windows) {
    powershell(String.raw`
      $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
      $everyone = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
      $acl = [Security.AccessControl.DirectorySecurity]::new()
      $acl.SetOwner($sid)
      $acl.SetAccessRuleProtection($true, $false)
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($everyone, 'Read', 'Allow'))
      Set-Acl -LiteralPath $env:AVEMEL_ACL_TEST_PATH -AclObject $acl
    `, shared);
  } else fs.chmodSync(shared, 0o755);
  const privatePath = privateDirectory(f.root);
  const linked = path.join(f.root, "linked");
  fs.symlinkSync(privatePath, linked, "junction");
  for (const directory of [shared, linked]) {
    const destination = path.join(directory, "credentials.json");
    const result = f.run("--credentials-out", destination);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Import did not complete/);
    assert.equal(fs.existsSync(destination), false);
    assert.equal(fs.existsSync(`${destination}.pending`), false);
    assert.deepEqual(f.records(), { users: [], audit: [] });
  }
});

test("explicit export is private, exclusive, and keeps credential material out of logs and audit", (t) => {
  const f = fixture(t);
  const directory = privateDirectory(f.root);
  const destination = path.join(directory, "credentials.json");
  fs.writeFileSync(destination, "leave this file alone");
  const collision = f.run("--credentials-out", destination);
  assert.equal(collision.status, 1);
  assert.equal(fs.readFileSync(destination, "utf8"), "leave this file alone");
  assert.deepEqual(f.records(), { users: [], audit: [] });

  const output = path.join(directory, "new.json");
  fs.writeFileSync(`${output}.pending`, "existing pending file");
  const pendingCollision = f.run("--credentials-out", output);
  assert.equal(pendingCollision.status, 1);
  assert.equal(fs.readFileSync(`${output}.pending`, "utf8"), "existing pending file");
  assert.equal(fs.existsSync(output), false);
  assert.deepEqual(f.records(), { users: [], audit: [] });
  fs.unlinkSync(`${output}.pending`);
  const result = f.run("--credentials-out", output);
  assert.equal(result.status, 0, result.stderr);
  const { accounts: [entry] } = JSON.parse(fs.readFileSync(output, "utf8"));
  const { users: [user], audit } = f.records();
  assert.equal(entry.employeeNumber, "0007");
  assert.equal(entry.signInWith, "0007");
  assert.equal(entry.name, "Test Example, Jr");
  assert.equal(user.id_number, "9999999999999");
  assert.equal(user.must_change_password, 1);
  assert.ok(verifyPassword(entry.password, user.password_hash));
  assert.ok(!(result.stdout + result.stderr + JSON.stringify(audit)).includes(entry.password));
  assert.equal(fs.statSync(output, { bigint: true }).ino, fs.statSync(`${output}.pending`, { bigint: true }).ino);
  if (windows) {
    assert.equal(powershell(String.raw`
      $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
      $acl = Get-Acl -LiteralPath $env:AVEMEL_ACL_TEST_PATH
      $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
      if ($acl.AreAccessRulesProtected -and $rules.Count -eq 1 -and $rules[0].IdentityReference -eq $sid) { 'owner only' }
    `, output), "owner only");
  } else {
    assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  }

  fs.writeFileSync(f.source, "employee_number,first_name\n0007,Updated\n");
  const update = f.run();
  assert.equal(update.status, 0, update.stderr);
  const [updated] = f.records().users;
  assert.equal(updated.first_name, "Updated");
  assert.ok(updated.password_hash === user.password_hash);
  assert.deepEqual(fs.readdirSync(directory).sort(), ["credentials.json", "new.json", "new.json.pending"]);
});

test("JSON preserves exact values and publication refuses a substituted pending file", (t) => {
  const f = fixture(t);
  const directory = privateDirectory(f.root);
  const account = { employeeNumber: "0007", signInWith: "0007", name: '=1+1, "Test"', password: "synthetic-!", mustChangePassword: true };
  const destination = path.join(directory, "delivery.json");
  const publish = stageCredentialExport(destination, [account]);
  const pending = `${destination}.pending`;
  assert.equal(fs.existsSync(destination), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(pending, "utf8")), { accounts: [account] });
  fs.renameSync(pending, path.join(directory, "original.pending"));
  fs.writeFileSync(pending, "substituted synthetic file", { flag: "wx", mode: 0o600 });
  assert.throws(publish);
  assert.equal(fs.existsSync(destination), false);
  assert.equal(fs.readFileSync(pending, "utf8"), "substituted synthetic file");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "original.pending"), "utf8")), { accounts: [account] });
});

for (const fault of ["partial write", "commit error", "before commit", "after commit", "collision"]) {
  test(`${fault} never publishes an uncommitted credential export`, (t) => {
    const f = fixture(t);
    const destination = path.join(privateDirectory(f.root), "handoff.json");
    const result = f.runWithFault(fault, "--credentials-out", destination);
    const committed = fault === "after commit" || fault === "collision";
    assert.equal(result.status, fault === "before commit" ? 86 : fault === "after commit" ? 87 : 1, result.stderr);
    const { users, audit } = f.records();
    assert.equal(users.length, committed ? 1 : 0);
    assert.equal(audit.length, committed ? 1 : 0);
    assert.equal(fs.existsSync(`${destination}.pending`), true);
    if (fault === "partial write") {
      assert.equal(fs.readFileSync(`${destination}.pending`, "utf8"), "{");
    } else {
      const { accounts: [entry] } = JSON.parse(fs.readFileSync(`${destination}.pending`, "utf8"));
      assert.equal(entry.employeeNumber, "0007");
      assert.ok(!(result.stdout + result.stderr).includes(entry.password));
    }
    if (fault === "collision") {
      assert.equal(fs.readFileSync(destination, "utf8"), "existing synthetic file");
      assert.match(result.stderr, /Roster committed, but credential publication could not be confirmed/);
    } else assert.equal(fs.existsSync(destination), false);
  });
}
