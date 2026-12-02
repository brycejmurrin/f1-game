/* test-helper-ratchets.test.mjs — shrink-only counts for the shared unit-test helpers of #7925 (#8023 step 2).
 *
 * Each helper replaced copies of the same scaffold; a count here keeps a new copy from coming back. A count that
 * drops below its ceiling fails too, so the migration that lowered it also lowers the number (shrink only).
 *   - tests/helpers/drill-boot.mjs (m6): the LEARN drill VM helpers boot and write refs through it.
 * (gitIn/initRepo/commitAll's count lives beside their tests in git-fixture-env.test.mjs; mkTmpDir's in
 * tmpdir-ratchet.test.mjs.)
 *
 * Run: node --test tests/unit/test-helper-ratchets.test.mjs   (static source scans plus one temp-file write; < 1 s)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { REFS, writeRefs } from "../helpers/drill-boot.mjs";

const HELPERS = path.join(ROOT, "tests", "helpers");
const read = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const count = (src, re) => (src.match(re) || []).length;

// Built from pieces so this file does not match itself.
const DRILL_COPIES = [
  new RegExp("require\\(ROOT \\+ \"tools/lib/game-vm" + "\\.cjs\"\\)", "g"),   // its own createGame
  new RegExp("JSON\\.parse\\(readFileSync\\(REFS" + ", ", "g"),                // its own refs read-modify-write
  new RegExp("apex\\.drillLaunch" + "\\(", "g"),                                // its own launch + staging loop
];
const DRILL_CEILING = 0;

test("drill VM helpers boot and write through drill-boot.mjs, not a copy (#7925 m6)", () => {
  const files = fs.readdirSync(HELPERS).filter((f) => /-drill-vm\.mjs$/.test(f)).sort();
  assert.ok(files.length >= 9, `found ${files.length} drill helpers; the scan has gone blind`);
  const hits = files.flatMap((f) => DRILL_COPIES.map((re) => [f, count(read(HELPERS, f), re)]).filter(([, n]) => n));
  const n = hits.reduce((s, [, k]) => s + k, 0);
  assert.ok(n <= DRILL_CEILING, `copied drill scaffold (use bootDrill/bootLazy/writeRefs): ${hits.map(([f, k]) => `${f} ×${k}`).join(", ")}`);
  assert.equal(n, DRILL_CEILING, `migrated — lower DRILL_CEILING to ${n}`);
  for (const f of files) assert.match(read(HELPERS, f), /from "\.\/drill-boot\.mjs"/, `${f} imports drill-boot.mjs`);
});

test("writeRefs rewrites tests/data/learn-drill-refs.json byte for byte (#7925 m6 pin)", () => {
  const before = fs.readFileSync(REFS);
  const copy = path.join(mkTmpDir("drill-refs-"), "learn-drill-refs.json");
  fs.writeFileSync(copy, before);
  const keys = Object.keys(JSON.parse(before.toString("utf8")));
  assert.ok(keys.length >= 9, `refs carry ${keys.length} drills`);
  for (const k of keys) writeRefs(k, JSON.parse(fs.readFileSync(copy, "utf8"))[k], copy);
  assert.ok(fs.readFileSync(copy).equals(before), "same key order, two-space indent, trailing newline");
  assert.ok(fs.readFileSync(REFS).equals(before), "the default target was not touched");
});
