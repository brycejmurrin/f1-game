import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { floorState, stateLines, browserGroups, stubTarget } from "../../tools/ci/check-state.mjs";
import { parseVerdict } from "../../tools/ci/session-status.mjs";

const GROUP_DEFS = JSON.parse(fs.readFileSync(new URL("../../tests/groups.json", import.meta.url), "utf8")).groups;
const FLOOR = "artifacts/logs/floor-claude-x-1.log";
// The real loop-step-3 shapes (2026-12-14): the floor log loop step 3 writes, and the 173-byte `--await` wrapper stub
// a `> artifacts/logs/tooling-fast-sync.log` redirect leaves, whose only lines point at the floor log.
const FLOOR_TEXT = "[tooling-fast] --bg start at=2026-12-14T18:43:52.442Z progress=170a20d1 argv=--changed --jobs=3 --quiet\n"
  + "[tooling-fast] --changed reason=sync-merge changed=117 files=2 shards=2/4,4/4\n"
  + "[tooling-fast] = run passed (48 passed, 0 failed)\n= tooling-fast passed (48 files, 0 failed)\n= bg exit 0\n";
const STUB_TEXT = "[tooling-fast] --changed reason=sync-merge changed=117 files=2 shards=2/4,4/4\n"
  + `[tooling-fast] --await pid=3777 log=${FLOOR}\n`;
const entry = (log, mtimeMs, text) => ({ log, mtimeMs, verdict: parseVerdict(text), pointsTo: stubTarget(text) });

test("floorState reads the branch's floor log, never the newer --await wrapper stub that points at it", () => {
  const logs = [entry(FLOOR, 5, FLOOR_TEXT), entry("artifacts/logs/tooling-fast-sync.log", 9, STUB_TEXT),
    entry("artifacts/logs/floor-other-branch.log", 20, FLOOR_TEXT), entry("artifacts/logs/other.log", 50, FLOOR_TEXT)];
  assert.equal(stubTarget(STUB_TEXT), FLOOR);
  assert.deepEqual(floorState(logs, 4, FLOOR), { log: FLOOR, verdict: "passed (48 passed, 0 failed)", fresh: true });
  assert.equal(floorState(logs, 6, FLOOR).fresh, false);
  assert.equal(floorState(logs, 0, "artifacts/logs/floor-none.log"), null);
  assert.equal(floorState([], 0, FLOOR), null);
});

test("floorState takes a hand-named tooling-fast log newer than the floor log", () => {
  const logs = [entry(FLOOR, 5, FLOOR_TEXT), { log: "artifacts/logs/tooling-fast-2.log", mtimeMs: 9, verdict: "failed 1", pointsTo: null }];
  assert.deepEqual(floorState(logs, 8, FLOOR), { log: "artifacts/logs/tooling-fast-2.log", verdict: "failed 1", fresh: true });
});

test("browserGroups keeps the browser group names from pick-tests --json's real groups shape", () => {
  const picked = [{ group: "agent-contract", script: "test:agent-contract", because: "the __apex contract and the agent view" },
    { group: "hooks", script: "test:hooks", because: "the __apex contract and the agent view" },
    { group: "tiny", script: "test:tiny", because: "any source edit: does the page still boot" },
    { group: "tooling-fast", script: "test:tooling-fast", because: "load order, docs integrity, api contracts" }];
  assert.deepEqual(browserGroups(picked, GROUP_DEFS), ["hooks", "tiny"]);
  assert.deepEqual(browserGroups(undefined, GROUP_DEFS), []);
  const [, n] = stateLines({ floor: null, groups: browserGroups(picked, GROUP_DEFS), sha: "a" });
  assert.equal(n, "not run: hooks, tiny (browser groups; CI runs them on the PR)");
});

test("stateLines prints the floor and the not-run groups", () => {
  const [f, n] = stateLines({ floor: { log: "l", verdict: "passed", fresh: false }, groups: ["smoke", "ui"], sha: "abc" });
  assert.equal(f, "floor: passed (l, STALE: older than abc)");
  assert.equal(n, "not run: smoke, ui (browser groups; CI runs them on the PR)");
  assert.equal(stateLines({ floor: null, groups: [], sha: "a" })[0], "floor: none (run node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await)");
  assert.equal(stateLines({ floor: null, groups: [], sha: "a" })[1], "not run: none (no browser group selected)");
});
