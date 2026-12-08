// guards-record-seed — the floor seeds the pre-commit guards cache (friction retro 2026-12-08 r2 row 7).
//
// "guards: cache miss" right after a green floor: a --changed floor rarely ran the whole test:guards roster, and the
// floor's receipt route (APEX_FLOOR_GUARD_LOG) is read only when a caller sets it. tooling-fast now tops a local
// --changed selection up with the roster (guardsTopUp) and, after a green run on an unchanged tree in which every
// roster file passed in full, writes the hook's cache for that tree (guardsSeedTree). The brief's pointer,
// tools/ci/lib/guards-record.mjs, is CI's annotation record, not this cache.
import test from "node:test";
import assert from "node:assert/strict";
import { guardsSeedTree, guardsTopUp, routeLines, lastReport } from "../../tools/ci/tooling-fast.mjs";

// Fixture paths are built from a prefix so docs-integrity's source-path scan does not read them as dead pointers.
const U = "tests/unit/";

const ROSTER = [U + "g1.test.mjs", U + "g2.test.mjs"];
const GREEN = { ok: true, startTree: "abc", endTree: "abc", roster: ROSTER, fullPasses: ROSTER, notStarted: 0 };

test("a green run on an unchanged tree with the whole roster passed seeds that tree", () => {
  assert.equal(guardsSeedTree(GREEN), "abc");
  // No guard runtime needed, as for the hook's own write: cloud containers always set NODE_OPTIONS.
  assert.equal(guardsSeedTree({ ...GREEN, runtime: null }), "abc");
});

test("every gap refuses the seed", () => {
  for (const [why, over] of [
    ["red", { ok: false }],
    ["files not started", { notStarted: 2 }],
    ["tree moved during the run", { endTree: "def" }],
    ["no start tree", { startTree: null }],
    ["a roster file did not pass in full", { fullPasses: [ROSTER[0]] }],
    ["empty roster", { roster: [] }],
  ]) assert.equal(guardsSeedTree({ ...GREEN, ...over }), null, why);
  assert.equal(guardsSeedTree(), null);
});

test("guardsTopUp adds the roster files the selection lacks, never for an empty or docs-only diff", () => {
  assert.deepEqual(guardsTopUp([ROSTER[0], U + "x.test.mjs"], ROSTER, { reason: "matched" }), [ROSTER[1]]);
  assert.deepEqual(guardsTopUp(ROSTER, ROSTER, { reason: "run-all-path" }), []);
  assert.deepEqual(guardsTopUp([], ROSTER, { reason: "empty" }), []);
  assert.deepEqual(guardsTopUp([], ROSTER, { reason: "docs-only" }), []);
  assert.deepEqual(guardsTopUp([], ROSTER, null), []);
});

test("--last keeps the guards-seed, routed and coupled lines", () => {
  const log = [
    "[tooling-fast] routed (not widened): tests/helpers/fake-g.mjs -> 17 importing test(s)",
    "[tooling-fast] coupled: +1 test(s) no changed path names (a.test.mjs): names G.trackFrom",
    "[tooling-fast] guards-seed: abc - commit this exact tree",
    `[tooling-fast] PASS ${U}x.test.mjs`,
    "= tooling-fast passed",
  ].join("\n");
  const r = lastReport(log);
  assert.equal(r.code, 0);
  for (const want of ["routed (not widened)", "coupled: +1", "guards-seed: abc"]) assert.ok(r.lines.some((l) => l.includes(want)), want);
  assert.ok(!r.lines.some((l) => l.includes("PASS ")));
});

test("routeLines names routes, coupled tests and a skipped member", () => {
  const lines = routeLines({ routes: ["tests/groups.json rows -> its readers"],
    coupled: [{ file: U + "a.test.mjs", why: "names G.trackFrom" }],
    coupledSkipped: [{ member: "track", tests: 40 }] });
  assert.equal(lines.length, 3);
  assert.deepEqual(lines, [
    "[tooling-fast] routed (not widened): tests/groups.json rows -> its readers",
    "[tooling-fast] coupled: +1 test(s) no changed path names (a.test.mjs): names G.trackFrom",
    "[tooling-fast] coupled: track is named by 40 tests (over the cap); CI's full tiers judge them",
  ]);
  assert.deepEqual(routeLines(null), []);
  assert.deepEqual(routeLines({}), []);
});
