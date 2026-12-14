import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { documentAccess } from "../src/lib/document-access";

const visibleDocument = { user_id: 11, staff_visible: 1 };

describe("sensitive document authorization", () => {
  it("rejects unauthenticated access", () => {
    assert.equal(documentAccess(null, visibleDocument), "unauthenticated");
  });

  it("denies staff access to another employee's document", () => {
    assert.equal(documentAccess({ id: 12, role: "STAFF" }, visibleDocument), "forbidden");
  });

  it("allows staff to read their own visible documents only", () => {
    assert.equal(documentAccess({ id: 11, role: "STAFF" }, visibleDocument), "allowed");
    assert.equal(documentAccess({ id: 11, role: "STAFF" }, { ...visibleDocument, staff_visible: 0 }), "forbidden");
  });

  it("preserves Manager and Admin access", () => {
    assert.equal(documentAccess({ id: 12, role: "MANAGER" }, visibleDocument), "allowed");
    assert.equal(documentAccess({ id: 12, role: "ADMIN" }, visibleDocument), "allowed");
  });
});
