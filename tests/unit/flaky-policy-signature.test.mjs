// #10386 m1: a quarantine signature must name a failure of ITS test. A signature that
// matches a generic first error line (a bare or locator matcher, an Object.is suffix, a
// default-budget timeout, an empty or lookahead-only form) exempts nearly every failure
// of the test, so the row is refused. Pure, < 0.1 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { bareMatcherSignature, genericSignature, QUARANTINE, signatureOk } from "../helpers/flaky-policy.mjs";

const universal = {
  "bare toBe": "^expect\\(received\\)\\.toBe\\(expected\\)",
  "any received matcher": "^expect\\(received\\)",
  "Object.is suffix": "^expect\\(received\\)\\.toBe\\(expected\\) // Object\\.is equality",
  "any locator matcher": "^expect\\(locator\\)",
  "one locator matcher": "^expect\\(locator\\)\\.toBeVisible\\(expected\\) failed",
  "locator wait timeout": "^Timed out \\d+ms waiting for expect\\(locator\\)",
  "any page matcher": "^expect\\(page\\)",
  "any test timeout": "^Test timeout of \\d+ms exceeded",
  "default test timeout": "^Test timeout of 30000ms exceeded\\.$",
  "any action timeout": "^\\w+\\.\\w+: Timeout \\d+ms exceeded",
  "empty": "^",
  "dot-star": "^.*",
  "lookahead only": "^(?!expect\\(received)",
  "negative lookahead on locator": "^(?!expect\\(locator\\))",
  "any TypeError": "^TypeError:",
};

test("each universal signature shape is refused", () => {
  for (const [name, signature] of Object.entries(universal)) {
    assert.ok(signatureOk({ signature }), `${name}: the probe set must see a compiling, anchored signature`);
    assert.ok(bareMatcherSignature({ signature }), `${name} (${signature}) must be refused as generic`);
  }
  assert.equal(genericSignature, bareMatcherSignature, "one predicate, two names");
});

test("a signature specific to its test is accepted", () => {
  for (const signature of [
    "^pending START FROM: __tdPendingResult stayed true",
    "^monotonic HUD SIZE \\d+ -> \\d+ \\{",
    "^Test timeout of 900000ms exceeded\\.$",
    "^HUD gap pill shows after lap 1",
    "^boost pipelines minted on press 2: expected 0",
  ]) assert.ok(!bareMatcherSignature({ signature }), `${signature} names its own failure and must be accepted`);
  // A row with no signature, or a broken one, is the other checks' business.
  assert.equal(bareMatcherSignature({}), false);
  assert.equal(bareMatcherSignature({ signature: "unanchored" }), false);
});

test("the live quarantine file still validates under the wider probe set", () => {
  const rows = JSON.parse(fs.readFileSync(QUARANTINE, "utf8")).quarantine;
  for (const row of rows) {
    if (row.signature === undefined) continue;
    assert.ok(signatureOk(row), `${row.title}: signature compiles and is anchored`);
    assert.ok(!bareMatcherSignature(row), `${row.title}: live signature ${row.signature} is refused as generic`);
  }
});
