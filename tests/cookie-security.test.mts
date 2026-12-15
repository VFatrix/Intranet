import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { secureCookies } from "../src/lib/cookie-security";

describe("cookie security configuration", () => {
  it("requires secure cookies by default and with an explicit safe production setting", () => {
    assert.equal(secureCookies({ NODE_ENV: "production" }), true);
    assert.equal(secureCookies({ NODE_ENV: "production", ALLOW_INSECURE_COOKIES: "" }), true);
    assert.equal(secureCookies({ NODE_ENV: "production", ALLOW_INSECURE_COOKIES: "false" }), true);
  });

  it("rejects the legacy opt-out and unsupported non-empty values in production", () => {
    for (const value of ["true", "1", "TRUE"]) {
      assert.throws(
        () => secureCookies({ NODE_ENV: "production", ALLOW_INSECURE_COOKIES: value }),
        /Production requires secure cookies/,
      );
    }
  });

  it("allows browser cookies on localhost HTTP during development", () => {
    assert.equal(secureCookies({ NODE_ENV: "development" }), false);
  });
});
