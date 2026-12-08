import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, jsFiles } from "../helpers/store-key-scan.mjs";

// AGENTS.md: localStorage keys are prefixed `apex26.` — a rule stated for the
// whole tree and, until round 6, enforced nowhere (a census found all ~185
// call sites compliant BY LUCK). This scan pins it: every STRING-LITERAL key
// handed to localStorage/sessionStorage get/set/remove must carry the prefix.
// Keys routed through GameStore.store are exempt by construction (store.js
// prefixes on both read and write — cam-tune's "camTune" and season-cal's
// "seasonCfg" are that shape and never reach the raw API), so only direct
// literal calls are in scope, which is exactly where a wrong key can land.

// Allowlist: repo-relative file -> { key -> reason }. A new entry REQUIRES a
// reason string; an empty reason fails the test.
const ALLOW = {
  "js/car/ghost.js": {
    "apex_ghost_v1": "pre-convention key, READ+REMOVED once by the one-shot migrateKey(); new writes go to apex26.ghost.v1",
  },
};

test("every literal localStorage/sessionStorage key is apex26.-prefixed (or allowlisted with a reason)", () => {
  const bad = [];
  for (const rel of jsFiles()) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const m of src.matchAll(
      /(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem|removeItem)\s*\(\s*["']([^"']+)["']/g)) {
      const key = m[1];
      if (key.startsWith("apex26.")) continue;
      const reason = ALLOW[rel] && ALLOW[rel][key];
      if (reason && reason.length > 10) continue;
      const line = src.slice(0, m.index).split("\n").length;
      bad.push(`${rel}:${line} "${key}"`);
    }
  }
  assert.deepEqual(bad, [],
    "un-prefixed storage keys — prefix with apex26., route through GameStore.store, " +
    "or allowlist WITH a reason: " + bad.join(", "));
});

test("the allowlist does not hold entries the tree no longer needs", () => {
  for (const [rel, keys] of Object.entries(ALLOW)) {
    const p = path.join(ROOT, rel);
    assert.ok(fs.existsSync(p), `allowlist names ${rel}, which does not exist`);
    const src = fs.readFileSync(p, "utf8");
    for (const key of Object.keys(keys)) {
      assert.ok(src.includes(`"${key}"`) || src.includes(`'${key}'`),
        `allowlist carries ${rel} "${key}" but the file no longer uses it — drop the entry`);
    }
  }
});

// RAW-STORAGE RATCHET (#9288 m1, #6454 row 7, #7151). Storage has owners (GameStore in js/core/store.js,
// LoopHealth.gfxLatch for the lighter-renderer latch, each module's key table), yet a raw
// `localStorage.getItem/setItem/removeItem(…)` or `localStorage[…]` call is still the easy path, and every new one
// is a key with no owner, no schema row and no RESET story. A shrink-only count of the LINES under js/ that make
// such a call, seeded at the measured 272 lines in 69 files on tip 912d964f (2026-12-08). A new raw call fails
// here: route it through the module that owns the key. A PR that removes some lowers RAW_CEILING in the same PR.
// Inline, not a tests/data/ratchets.json `tree` row: a new tree metric needs a TREE_METRICS line in the PROTECTED
// tools/check/ratchets.mjs (orchestrator decision B on #9288, 2026-12-08 06:36Z).
const RAW_CEILING = 272;   // shrink-only: never raise it to absorb a new call
const RAW_LOOSE = 20;      // a ceiling this far above the count has stopped ratcheting
const RAW = /\blocalStorage\s*(?:\.\s*(?:getItem|setItem|removeItem)\b|\[)/;

test("raw-storage pattern: get/set/remove calls and bracket access, not the owners' own APIs", () => {
  assert.equal(RAW.test('localStorage.getItem("apex26.x")'), true);
  assert.equal(RAW.test('try { localStorage.setItem(K, "1"); } catch (_) {}'), true);
  assert.equal(RAW.test("localStorage . removeItem(k)"), true);
  assert.equal(RAW.test('localStorage["apex26.x"] = "1"'), true);
  assert.equal(RAW.test('window.localStorage.getItem("apex26.x")'), true);
  assert.equal(RAW.test('GameStore.store.rawSet("apex26.x", "1")'), false);
  assert.equal(RAW.test('LoopHealth.gfxLatch.hold("envProbeOff")'), false);
  assert.equal(RAW.test('typeof localStorage !== "undefined"'), false);
  assert.equal(RAW.test("myLocalStorage.getItem(k)"), false);
});

test(`raw localStorage call lines under js/ stay at or below ${RAW_CEILING} (shrink-only)`, () => {
  const byFile = {};
  let lines = 0;
  for (const rel of jsFiles()) {
    const n = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n").filter((l) => RAW.test(l)).length;
    if (n) { byFile[rel] = n; lines += n; }
  }
  const top = Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([f, n]) => `  ${n}  ${f}`).join("\n");
  assert.ok(lines <= RAW_CEILING,
    `${lines} lines under js/ make a raw localStorage call (ceiling ${RAW_CEILING}). Route the new call through the ` +
    `module that owns the key (GameStore, LoopHealth.gfxLatch, the module's key table) instead of raising RAW_CEILING.\nLargest:\n${top}`);
  assert.ok(RAW_CEILING - lines <= RAW_LOOSE,
    `only ${lines} raw localStorage lines remain: lower RAW_CEILING in tests/unit/storage-key-prefix.test.mjs from ${RAW_CEILING} to ${lines}`);
});
