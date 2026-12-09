/* test-helper-ratchets.test.mjs — shrink-only counts for the shared unit-test helpers of #7925 (#8023 step 2).
 *
 * Each helper replaced copies of the same scaffold; a count here keeps a new copy from coming back. A count that
 * drops below its ceiling fails too, so the migration that lowered it also lowers the number (shrink only).
 *   - tests/helpers/drill-boot.mjs (m6): the LEARN drill VM helpers boot and write refs through it.
 *   - tests/helpers/node-run.mjs (m10): `nodeRun(file, args, env, opts)` instead of an inline spawnSync(process.execPath …) wrapper.
 *   - tests/helpers/canvas-ctx.mjs (m10): `canvasCtx({ log })` instead of a copied Proxy no-op recorder.
 *   - tests/helpers/fixtures.js `bootApex` (m1, #8024): specs boot through it, not a raw wait on window.__apex.
 * (gitIn/initRepo/commitAll's count lives beside their tests in git-fixture-env.test.mjs; mkTmpDir's in
 * tmpdir-ratchet.test.mjs.)
 *
 * Run: node --test tests/unit/test-helper-ratchets.test.mjs   (static source scans plus one temp-file write; < 1 s)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { REFS, writeRefs } from "../helpers/drill-boot.mjs";

const HELPERS = path.join(ROOT, "tests", "helpers");
const UNIT = path.join(ROOT, "tests", "unit");
const SELF = path.basename(fileURLToPath(import.meta.url));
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

// Garage spec helpers (#8024, #7925 m2): `reveal(page, sel)` lives in tests/helpers/garage-ui.js and `ensureLive` in
// tests/helpers/fixtures.js (shared-page.js re-exports it). A copy of either in a spec or helper fails here.
test("garage reveal and ensureLive have one home each (#7925 m2)", () => {
  const dirs = [path.join(ROOT, "tests", "specs"), HELPERS];
  const files = dirs.flatMap((d) => fs.readdirSync(d, { recursive: true }).filter((f) => /\.(mjs|cjs|js|ts)$/.test(f)).map((f) => path.join(d, f)));
  assert.ok(files.length >= 150, `found ${files.length} spec/helper files; the scan has gone blind`);
  const defs = (re) => files.filter((f) => re.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
  assert.deepEqual(defs(/^(?:export )?async function reveal\(page, sel\)/m), ["tests/helpers/garage-ui.js"]);
  assert.deepEqual(defs(/^(?:export )?async function ensureLive\(/m), ["tests/helpers/fixtures.js"]);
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

// Shrink-only tree counts over tests/specs (#8024, #7925 m7): page errors go through `collectPageErrors(page, { tag,
// whole })` or the `pageErrors` fixture (tests/helpers/fixtures.js). Left: vr-emulated's String(e && e.message || e)
// and telemetry-compare's detached onPageError. A migration lowers the ceiling in the same change.
const SPEC_DIR = path.join(ROOT, "tests", "specs");
const PAGEERROR_COPIES = [
  { what: "raw pageerror listener in a spec (use collectPageErrors from tests/helpers/fixtures.js)", ceiling: 2,
    re: /\.on\(\s*["']pageerror["']/g },
];

for (const { what, ceiling, re } of PAGEERROR_COPIES) {
  test(`${what}: only shrinks (ceiling ${ceiling})`, () => {
    const files = fs.readdirSync(SPEC_DIR, { recursive: true }).filter((f) => /\.(mjs|cjs|js|ts)$/.test(f));
    assert.ok(files.length >= 100, `found ${files.length} spec files; the scan has gone blind`);
    let n = 0;
    for (const f of files) n += count(read(SPEC_DIR, f), re);
    assert.ok(n <= ceiling, `${n} > ${ceiling}: ${what}`);
    assert.equal(n, ceiling, `migrated — lower the ceiling to ${n}`);
  });
}

// Shrink-only tree counts over tests/unit (m10): a migration lowers the ceiling in the same change.
const UNIT_COPIES = [
  // #9290 m2: ten loaders moved to loadJs (tools/lib/game-vm.cjs); the inline ones shrink from here.
  { what: "inline vm.runInContext loader arrow (use loadJs from tools/lib/game-vm.cjs)", ceiling: 156,
    re: new RegExp("=>\\s*\\{?\\s*vm\\.runIn(?:New)?Con" + "text\\(", "g") },
  { what: "inline node CLI wrapper (use nodeRun from tests/helpers/node-run.mjs)", ceiling: 47,
    re: new RegExp("=>\\s*(?:cp\\.)?spawnSync\\(process\\.exec" + "Path,", "g") },
  { what: "copied Proxy canvas recorder (use canvasCtx from tests/helpers/canvas-ctx.mjs)", ceiling: 8,
    re: new RegExp("\\bk in (\\w+) \\? \\1\\[k\\] : \\(\\) => " + "\\{\\}", "g") },
  // #9290 m3: every plain copy uses makeStorage (tests/helpers/storage-faults.mjs); the copies left add write faults,
  // counters or no-op writes, and shrink from here.
  { what: "inline Map-backed Storage fake (use makeStorage from tests/helpers/storage-faults.mjs)", ceiling: 27,
    re: new RegExp("getItem(?:: \\(k\\) =>|\\(k\\) \\{) \\(?(?:return )?\\w+\\.ha" + "s\\(k\\)", "g") },
];

for (const { what, ceiling, re } of UNIT_COPIES) {
  test(`${what}: only shrinks (ceiling ${ceiling})`, () => {
    let n = 0;
    for (const f of fs.readdirSync(UNIT)) if (/\.(mjs|cjs|js)$/.test(f) && f !== SELF) n += count(read(UNIT, f), re);
    assert.ok(n <= ceiling, `${n} > ${ceiling}: ${what}`);
    assert.equal(n, ceiling, `migrated — lower the ceiling to ${n}`);
  });
}

// Shrink-only tree counts over tests/specs (#8024, #7925 m1): boot through `bootApex(page, { url, pre, timeout })`
// or the `racePage` fixture (tests/helpers/fixtures.js), not a raw wait on window.__apex. A migration lowers the
// ceiling in the same change.
const SPECS = path.join(ROOT, "tests", "specs");
const SPEC_COPIES = [
  { what: "raw waitForFunction on window.__apex in a spec (use bootApex from tests/helpers/fixtures.js)", ceiling: 301,
    re: /waitForFunction\(\s*\(\)\s*=>\s*window\.__apex/g },
];

for (const { what, ceiling, re } of SPEC_COPIES) {
  test(`${what}: only shrinks (ceiling ${ceiling})`, () => {
    const files = fs.readdirSync(SPECS, { recursive: true }).filter((f) => /\.(mjs|cjs|js|ts)$/.test(f));
    assert.ok(files.length >= 100, `found ${files.length} spec files; the scan has gone blind`);
    let n = 0;
    for (const f of files) n += count(read(SPECS, f), re);
    assert.ok(n <= ceiling, `${n} > ${ceiling}: ${what}`);
    assert.equal(n, ceiling, `migrated — lower the ceiling to ${n}`);
  });
}
