import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentAccess } from "../src/lib/document-access";

const visibleDocument = { user_id: 11, staff_visible: 1 };
const hiddenDocument = { user_id: 11, staff_visible: 0 };

describe("sensitive document authorization", () => {
  it("rejects unauthenticated access and missing documents", () => {
    assert.equal(documentAccess(null, visibleDocument), "unauthenticated");
    assert.equal(documentAccess({ id: 12, role: "ADMIN" }, null), "forbidden");
  });

  it("allows staff to access only their own staff-visible documents", () => {
    assert.equal(documentAccess({ id: 11, role: "STAFF" }, visibleDocument), "allowed");
    assert.equal(documentAccess({ id: 12, role: "STAFF" }, visibleDocument), "forbidden");
    assert.equal(documentAccess({ id: 11, role: "STAFF" }, hiddenDocument), "forbidden");
  });

  it("allows managers to access only their own staff-visible documents", () => {
    assert.equal(documentAccess({ id: 11, role: "MANAGER" }, visibleDocument), "allowed");
    assert.equal(documentAccess({ id: 12, role: "MANAGER" }, visibleDocument), "forbidden");
    assert.equal(documentAccess({ id: 11, role: "MANAGER" }, hiddenDocument), "forbidden");
  });

  it("allows administrators to access visible and confidential documents", () => {
    assert.equal(documentAccess({ id: 12, role: "ADMIN" }, visibleDocument), "allowed");
    assert.equal(documentAccess({ id: 12, role: "ADMIN" }, hiddenDocument), "allowed");
  });
});
