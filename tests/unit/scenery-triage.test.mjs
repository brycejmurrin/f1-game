// scenery-triage.test.mjs — report parsing of tools/track/scenery-triage.cjs (no audit run).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { failingChecks, sourceRefs, snippet } = createRequire(import.meta.url)("../../tools/track/scenery-triage.cjs");

test("failingChecks names only the checks with ok:false", () => {
  assert.deepEqual(failingChecks({ checks: { verify: { ok: true }, float: { ok: false }, ground: { ok: false } } }), ["float", "ground"]);
  assert.deepEqual(failingChecks(null), []);
});

test("sourceRefs dedupes js/ locations and puts the circuit's own scenery file first", () => {
  const text = "WARN x neonTowerBody@track/scenery/city.js:669\n worst megaYacht@circuits/scenery/monaco.js:1389 X megaYacht@circuits/scenery/monaco.js:1389\n";
  const refs = sourceRefs(text);
  assert.deepEqual(refs.map((r) => `${r.file}:${r.line}`), ["circuits/scenery/monaco.js:1389", "track/scenery/city.js:669"]);
  assert.equal(refs[0].hits, 2);
});

test("snippet marks the target line and clips at the file edges", () => {
  const s = snippet("a\nb\nc\nd", 1, 2).split("\n");
  assert.equal(s.length, 3);
  assert.deepEqual(s, [">    1| a", "     2| b", "     3| c"]);
});
