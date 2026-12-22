import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentAccess } from "../src/lib/document-access";

const visibleDocument = {
  user_id: 11,
  staff_visible: 1,
};

const hiddenDocument = {
  user_id: 11,
  staff_visible: 0,
};

describe("sensitive document authorization", () => {
  it("rejects unauthenticated access", () => {
    assert.equal(
      documentAccess(null, visibleDocument),
      "unauthenticated"
    );
  });

  it("rejects access to a missing document", () => {
    assert.equal(
      documentAccess({ id: 12, role: "ADMIN" }, null),
      "forbidden"
    );
  });

  it("denies staff access to another employee's document", () => {
    assert.equal(
      documentAccess({ id: 12, role: "STAFF" }, visibleDocument),
      "forbidden"
    );
  });

  it("allows staff to read their own visible documents", () => {
    assert.equal(
      documentAccess({ id: 11, role: "STAFF" }, visibleDocument),
      "allowed"
    );
  });

  it("denies staff access to their own hidden documents", () => {
    assert.equal(
      documentAccess({ id: 11, role: "STAFF" }, hiddenDocument),
      "forbidden"
    );
  });

  it("denies managers access to other employees' documents", () => {
    assert.equal(
      documentAccess({ id: 12, role: "MANAGER" }, visibleDocument),
      "forbidden"
    );

    assert.equal(
      documentAccess({ id: 12, role: "MANAGER" }, hiddenDocument),
      "forbidden"
    );
  });

  it("allows managers to read their own visible documents", () => {
    assert.equal(
      documentAccess({ id: 11, role: "MANAGER" }, visibleDocument),
      "allowed"
    );
  });

  it("denies managers access to their own hidden documents", () => {
    assert.equal(
      documentAccess({ id: 11, role: "MANAGER" }, hiddenDocument),
      "forbidden"
    );
  });

  it("allows administrators to access all employee documents", () => {
    assert.equal(
      documentAccess({ id: 12, role: "ADMIN" }, visibleDocument),
      "allowed"
    );

    assert.equal(
      documentAccess({ id: 12, role: "ADMIN" }, hiddenDocument),
      "allowed"
    );
  });
});