import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptsDemoPasscode, demoGateToken } from "../src/lib/demo-gate";

describe("demo passcode gate", () => {
  it("rejects a missing configured passcode", () => {
    assert.equal(acceptsDemoPasscode(undefined, "anything"), false);
    assert.equal(acceptsDemoPasscode("", "anything"), false);
  });

  it("rejects an incorrect passcode", () => {
    assert.equal(acceptsDemoPasscode("configured-secret", "wrong"), false);
  });

  it("accepts the configured passcode and stores only a derived cookie token", async () => {
    assert.equal(acceptsDemoPasscode("configured-secret", "configured-secret"), true);
    const token = await demoGateToken("configured-secret");
    assert.notEqual(token, "configured-secret");
    assert.equal(token, await demoGateToken("configured-secret"));
  });
});
