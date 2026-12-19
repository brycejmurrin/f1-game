// sw-stamped-crlf.test.mjs — bump-cache keys sw.js's STAMPED_LAZY block on an LF and a CRLF checkout alike.
// The weekly Windows desktop pack-smoke (windows-latest, CRLF) failed "no STAMPED_LAZY block to key" from 2026-12-15.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { stampedLazyEntries } from "../../tools/lib/sw-stamped.mjs";

const sw = fs.readFileSync(new URL("../../sw.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the repo sw.js parses, and its CRLF copy gives the same entries", () => {
  const lf = stampedLazyEntries(sw);
  assert.ok(lf.length > 0 && lf.every((p) => typeof p === "string"));
  assert.deepEqual(stampedLazyEntries(sw.replace(/\n/g, "\r\n")), lf);
});

test("a missing block still throws", () => {
  assert.throws(() => stampedLazyEntries("const OTHER = [];\r\n"), /no STAMPED_LAZY block/);
});
