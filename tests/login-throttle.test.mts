import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "avemel-login-test-"));
process.env.DATABASE_PATH = path.join(tempDir, "login-test.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");

const { db } = await import("../src/lib/db");
const { authenticate } = await import("../src/lib/auth");
const { hashPassword } = await import("../src/lib/passwords");
const { clearLoginFailures, loginAllowed, recordLoginFailure } = await import("../src/lib/login-throttle");
const connection = db();
const accounts = [
  {
    employeeNumber: "THROTTLE-1",
    email: "throttle-one@test.local",
    idNumber: "9001015009087",
    password: "synthetic-password-one",
  },
  {
    employeeNumber: "THROTTLE-2",
    email: "throttle-two@test.local",
    idNumber: "9202025009084",
    password: "synthetic-password-two",
  },
];

before(() => {
  connection.prepare(`INSERT INTO divisions (code, name) VALUES ('THR', 'Synthetic test division')`).run();
  const insert = connection.prepare(
  `INSERT INTO users (
     employee_number,
     first_name,
     last_name,
     email,
     id_number,
     password_hash,
     role,
     division_id,
     start_date
   )
   VALUES (?, 'Synthetic', 'Test', ?, ?, ?, 'STAFF', 1, '2025-01-01')`,
);

for (const account of accounts) {
  insert.run(
    account.employeeNumber,
    account.email,
    account.idNumber,
    hashPassword(account.password),
  );
}
});

after(() => {
  connection.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("persistent login throttling", () => {
  const windowStart = 1_800_000_000_000;

  it("allows valid email and employee-number login and clears prior failures", () => {
    const account = accounts[0];
    recordLoginFailure(account.email, windowStart);
    assert.ok(loginAllowed(account.email, windowStart + 1));
    assert.equal(authenticate(account.email, account.password)?.employee_number, account.employeeNumber);
    assert.equal(authenticate(account.employeeNumber, account.password)?.employee_number, account.employeeNumber);
    clearLoginFailures(account.email);
    assert.ok(loginAllowed(account.email, windowStart + 2));
  });

  it("records an incorrect password without exposing account details", () => {
    const account = accounts[0];
    assert.equal(authenticate(account.email, "wrong-password"), null);
    assert.equal(recordLoginFailure(account.email, windowStart + 100), false);
    assert.ok(loginAllowed(account.email, windowStart + 101));
  });

  it("temporarily blocks the account at the configured failure threshold", () => {
    const account = accounts[0];
    clearLoginFailures(account.email);
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.equal(recordLoginFailure(account.email, windowStart + attempt), attempt === 5);
    }
    assert.equal(loginAllowed(account.email, windowStart + 6), false);
  });

  it("recovers after the lock expires", () => {
    const account = accounts[0];
    clearLoginFailures(account.email);
    for (let attempt = 1; attempt <= 5; attempt++) recordLoginFailure(account.email, windowStart + attempt);
    assert.ok(loginAllowed(account.email, windowStart + 15 * 60 * 1000 + 7));
  });

  it("tracks accounts independently", () => {
    const first = accounts[0];
    const second = accounts[1];
    clearLoginFailures(first.email);
    clearLoginFailures(second.email);
    for (let attempt = 1; attempt <= 5; attempt++) recordLoginFailure(first.email, windowStart + attempt);
    assert.equal(loginAllowed(first.email, windowStart + 6), false);
    assert.equal(loginAllowed(second.email, windowStart + 6), true);
  });
it("shares failed attempts across email, employee number and ID number", () => {
  const account = accounts[0];
  const now = 1_800_100_000_000;

  clearLoginFailures(account.email);

  assert.equal(recordLoginFailure(account.email, now), false);
  assert.equal(recordLoginFailure(account.employeeNumber, now + 1), false);
  assert.equal(recordLoginFailure(account.idNumber, now + 2), false);
  assert.equal(recordLoginFailure(account.email, now + 3), false);

  // Fifth failed attempt must lock the same account.
  assert.equal(recordLoginFailure(account.idNumber, now + 4), true);

  assert.equal(loginAllowed(account.email, now + 5), false);
  assert.equal(loginAllowed(account.employeeNumber, now + 5), false);
  assert.equal(loginAllowed(account.idNumber, now + 5), false);

  clearLoginFailures(account.email);
});

});

describe("South African ID-number authentication", () => {
  it("authenticates using a registered ID number and correct password", () => {
    const account = accounts[0];

    const user = authenticate(account.idNumber, account.password);

    assert.ok(user);
    assert.equal(user.employee_number, account.employeeNumber);
  });

  it("rejects an incorrect password for an ID-number login", () => {
    const account = accounts[0];

    assert.equal(
      authenticate(account.idNumber, "incorrect-password"),
      null,
    );
  });

  it("preserves email and employee-number authentication", () => {
    const account = accounts[1];

    assert.equal(
      authenticate(account.email, account.password)?.employee_number,
      account.employeeNumber,
    );

    assert.equal(
      authenticate(account.employeeNumber, account.password)?.employee_number,
      account.employeeNumber,
    );
  });

  it("rejects an unknown ID number", () => {
    assert.equal(
      authenticate("9901015009085", accounts[0].password),
      null,
    );
  });

  it("rejects authentication for terminated employees", () => {
    const account = accounts[1];

    connection.prepare(
      `UPDATE users SET status = 'TERMINATED'
       WHERE employee_number = ?`,
    ).run(account.employeeNumber);

    try {
      assert.equal(
        authenticate(account.idNumber, account.password),
        null,
      );
    } finally {
      connection.prepare(
        `UPDATE users SET status = 'ACTIVE'
         WHERE employee_number = ?`,
      ).run(account.employeeNumber);
    }
  });
it("rejects duplicate ID numbers rather than choosing an arbitrary account", () => {
  const first = accounts[0];
  const second = accounts[1];

  connection.prepare(
    `UPDATE users SET id_number = ?
     WHERE employee_number = ?`,
  ).run(first.idNumber, second.employeeNumber);

  try {
    assert.equal(
      authenticate(first.idNumber, first.password),
      null,
    );
  } finally {
    connection.prepare(
      `UPDATE users SET id_number = ?
       WHERE employee_number = ?`,
    ).run(second.idNumber, second.employeeNumber);
  }
});

it("rejects an ID number that collides with another employee number", () => {
  const first = accounts[0];
  const second = accounts[1];

  connection.prepare(
    `UPDATE users SET employee_number = ?
     WHERE employee_number = ?`,
  ).run(first.idNumber, second.employeeNumber);

  try {
    assert.equal(
      authenticate(first.idNumber, first.password),
      null,
    );
  } finally {
    connection.prepare(
      `UPDATE users SET employee_number = ?
       WHERE id_number = ?`,
    ).run(second.employeeNumber, second.idNumber);
  }
});

});