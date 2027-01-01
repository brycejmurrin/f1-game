/* settings-default-per-key — #7923 m18 (#6545 P5): one default per settings key.
 *
 * tests/data/settings-default-per-key.json is the golden table: every SettingsExport.SPEC key and
 * the shipped default SettingsExport reports for it (defaultOf, js/ui/settings-export-body.js:
 * js/data/settings-defaults.js first, else the row's `def`; a function `def` depends on the device
 * and reads "(device)"). Three checks hold it:
 *   - the table equals what SPEC + SettingsDefaults give today, key for key, in SPEC order;
 *   - Bryce's live export (tests/data/settings-live-export-2026-11-26.json `defaults`) reads the same
 *     for every key it records that is not "(device)";
 *   - every call-site fallback literal for a SPEC key (`store.get(key, literal)`, through a
 *     `const K_X = "key"` too, and the `mixGain`/`shipped` helpers) equals the table, except the
 *     rows the table lists under `literalExceptions` with their reason.
 * A changed default edits the table in the same PR, so it is a reviewed line in a diff.
 *
 * Run: node --test tests/unit/settings-default-per-key.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import cp from "node:child_process";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const GOLDEN = JSON.parse(read("tests/data/settings-default-per-key.json"));
const LIVE = JSON.parse(read("tests/data/settings-live-export-2026-11-26.json"));
const DEVICE = "(device)";

function load() {
  const ctx = vm.createContext({ console });
  for (const rel of ["js/core/mat4.js", "js/career/save-migrate.js", "js/core/save-schema-registry.js", "js/data/settings-defaults.js", "js/data/garage-defaults.js", "js/ui/settings-export.js"]) {
    vm.runInContext(read(rel), ctx, { filename: absSrc(rel) });
  }
  return vm.runInContext("({ spec: SettingsExport.SPEC, sd: SettingsDefaults })", ctx);
}
const { spec, sd } = load();
const byKey = new Map(spec.map((r) => [r.k, r]));
// JSON round trip: values from the vm realm carry its prototypes.
const plain = (v) => (v === undefined ? "(undefined)" : JSON.parse(JSON.stringify(v)));
const defaultOf = (r) => (sd.has(r.k) ? plain(sd.get(r.k)) : typeof r.def === "function" ? DEVICE : plain(r.def));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

test("the golden table is every SPEC key's shipped default, in SPEC order", () => {
  const now = Object.fromEntries(spec.map((r) => [r.k, defaultOf(r)]));
  assert.deepEqual(Object.keys(GOLDEN.defaults), Object.keys(now), "the table lists every SPEC key once, in SPEC order");
  assert.deepEqual(GOLDEN.defaults, now, "a shipped default changed: update tests/data/settings-default-per-key.json in this PR");
});

test("SettingsDefaults and the SPEC row agree wherever both name a default", () => {
  for (const k of sd.keys()) {
    const r = byKey.get(k);
    assert.ok(r, k + " is a SPEC key");
    if (typeof r.def !== "function") assert.deepEqual(plain(r.def), plain(sd.get(k)), k + ": one default, not two");
  }
});

test("Bryce's live export reads the same defaults", () => {
  let n = 0;
  for (const [group, rows] of Object.entries(LIVE.defaults)) {
    for (const [k, v] of Object.entries(rows)) {
      assert.ok(k in GOLDEN.defaults, k + " (" + group + ") is a SPEC key");
      if (GOLDEN.defaults[k] === DEVICE) continue;
      assert.deepEqual(GOLDEN.defaults[k], v, k + ": the export's default and the table differ");
      n++;
    }
  }
  assert.ok(n >= 50, "the export records most of its changed keys' defaults (" + n + ")");
});

test("call-site fallback literals equal the one default per key", () => {
  const files = cp.execFileSync("git", ["ls-files", "js"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((f) => f.endsWith(".js"));
  const CALL = /\b(?:(?:store|GameStore|S|st)\.(?:get|raw|rawGet)|mixGain|shipped)\(\s*("\w+"|K_\w+)\s*,\s*("[^"]*"|-?\d+(?:\.\d+)?|true|false)\s*\)/g;
  const found = [], seen = new Set();
  for (const file of files) {
    const text = read(file);
    const consts = new Map([...text.matchAll(/\bconst (K_\w+) = "(\w+)"/g)].map((m) => [m[1], m[2]]));
    for (const m of text.matchAll(CALL)) {
      const k = m[1].startsWith('"') ? JSON.parse(m[1]) : consts.get(m[1]), r = byKey.get(k);
      if (!r || GOLDEN.defaults[k] === DEVICE) continue;
      seen.add(k);
      const literal = JSON.parse(m[2]), d = GOLDEN.defaults[k];
      if (same(literal, d) || (r.lane === "raw" && String(literal) === String(d))) continue;
      found.push({ file, key: k, literal });
    }
  }
  const known = GOLDEN.literalExceptions.map(({ file, key, literal }) => ({ file, key, literal }));
  assert.deepEqual(found, known, "a call-site literal disagrees with the table: use the table's default, or record why in literalExceptions");
  for (const k of ["textSize", "focusRing", "volMusic"]) assert.ok(seen.has(k), k + ": the scan reaches its call-site literal");
});
