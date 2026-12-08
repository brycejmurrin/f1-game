// pick-tests-coupled — the tests a change reaches that no changed path names (friction retro 2026-12-08 r2 row 2).
//
// A G member removed from types/game-ctx.d.ts left mechanics-race-vm stubbing it (734e4ee1 removed `trackFrom`), and
// a tools/manifest.cjs roster change moved the load-step count drill-aero-golden-vm pins. coupledTests routes both:
// the tests that name a removed member, and the goldens that pin a `steps: N,` row. The X.create( route the note
// proposed was refuted: the moved file's path already pinned the suite (it sat in the opt-in --with-vm list).
import test from "node:test";
import assert from "node:assert/strict";
import { removedGMembers, coupledTests, G_CONTRACT, ROSTER_MANIFEST, COUPLED_MAX_PER_MEMBER } from "../../tools/ci/pick-tests.mjs";
import { selectToolingFastChanged } from "../../tools/ci/tooling-fast-select.mjs";

// Fixture paths are built from a prefix so docs-integrity's source-path scan does not read them as dead pointers.
const U = "tests/unit/";

const TRACK_FROM_DIFF = [
  "--- a/types/game-ctx.d.ts",
  "+++ b/types/game-ctx.d.ts",
  "@@ -40,3 +40,2 @@",
  "-  readonly trackFrom: (id: string) => object;",
  "-  lap?: number;",
  "-  readonly moved(x: number): void;",
  "+  readonly moved(x: number, y: number): void;",
].join("\n");

test("removedGMembers names a member the d.ts diff removes, not one it re-adds or a short name", () => {
  assert.deepEqual(removedGMembers(TRACK_FROM_DIFF), ["trackFrom"]);
  assert.deepEqual(removedGMembers(""), []);
  assert.deepEqual(removedGMembers(undefined), []);
});

test("a removed G member routes the tests that name it, word-bounded", () => {
  const sources = new Map([
    ["tests/unit/mechanics-race-vm.test.mjs", "G.trackFrom = () => track;"],
    [U + "other.test.mjs", "G.trackFromX = 1; // a longer name is not the member"],
    ["tests/unit/drill-aero-golden-vm.test.mjs", "steps: 41,"],
  ]);
  const rows = coupledTests({ changed: [G_CONTRACT], diffs: { [G_CONTRACT]: TRACK_FROM_DIFF }, sources });
  assert.deepEqual(rows.map((r) => r.file), ["tests/unit/mechanics-race-vm.test.mjs"]);
  assert.equal(rows[0].why, `names G.trackFrom, which ${G_CONTRACT} removes`);
  assert.deepEqual(rows.skipped, []);
});

test("a manifest roster change routes the step-pinned goldens only", () => {
  const sources = new Map([
    ["tests/unit/drill-aero-golden-vm.test.mjs", "const want = {\n  steps: 41,\n};"],
    [U + "car-golden.test.mjs", "no step row here"],
    [U + "steps-vm.test.mjs", "  steps: 3,"],
  ]);
  const rows = coupledTests({ changed: [ROSTER_MANIFEST], sources });
  assert.deepEqual(rows.map((r) => r.file), ["tests/unit/drill-aero-golden-vm.test.mjs"]);
  assert.equal(rows[0].why, `pins a load-step count, which a ${ROSTER_MANIFEST} roster change moves`);
});

test("a member named by more tests than the cap is reported as skipped, not routed", () => {
  const files = Array.from({ length: COUPLED_MAX_PER_MEMBER + 1 }, (_, i) => `tests/unit/t${i}.test.mjs`);
  const rows = coupledTests({ changed: [G_CONTRACT], diffs: { [G_CONTRACT]: TRACK_FROM_DIFF },
    sources: { files, read: () => "G.trackFrom()" } });
  assert.deepEqual(rows.map((r) => r.file), []);
  assert.deepEqual(rows.skipped, [{ member: "trackFrom", tests: COUPLED_MAX_PER_MEMBER + 1 }]);
});

test("no contract or manifest in the diff: nothing is coupled", () => {
  const rows = coupledTests({ changed: ["js/core/log.js"], diffs: { [G_CONTRACT]: TRACK_FROM_DIFF },
    sources: new Map([[U + "a.test.mjs", "G.trackFrom"]]) });
  assert.deepEqual(rows.map((r) => r.file), []);
});

test("the floor's --changed selection promotes a coupled test into files, out of the opt-in VM list", () => {
  const allFiles = [U + "a.test.mjs", "tests/unit/mechanics-race-vm.test.mjs"];
  const coupled = Object.assign([{ file: "tests/unit/mechanics-race-vm.test.mjs", why: "names G.trackFrom" }], { skipped: [] });
  const pinIndex = new Map([[G_CONTRACT, [U + "a.test.mjs"]]]);
  const sel = selectToolingFastChanged([G_CONTRACT], { allFiles, vmFiles: ["tests/unit/mechanics-race-vm.test.mjs"],
    pinIndex, coupled, topicalFiles: [], rosterReaders: [], cssScanners: [] });
  assert.deepEqual(sel.files, allFiles, JSON.stringify(sel));
  assert.deepEqual(sel.coupled.map((r) => r.file), ["tests/unit/mechanics-race-vm.test.mjs"]);
  assert.deepEqual(sel.vm || [], [], "promoted out of the opt-in VM list");
});
