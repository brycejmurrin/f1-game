import { test } from "node:test";
import assert from "node:assert/strict";
import { floorState, stateLines } from "../../tools/ci/check-state.mjs";

test("floorState takes the newest tooling-fast log and marks it stale before HEAD", () => {
  const logs = [{ log: "artifacts/logs/tooling-fast-1.log", mtimeMs: 5, verdict: "passed" },
    { log: "artifacts/logs/tooling-fast-2.log", mtimeMs: 9, verdict: "failed 1" }, { log: "artifacts/logs/other.log", mtimeMs: 50, verdict: "x" }];
  assert.deepEqual(floorState(logs, 8), { log: "artifacts/logs/tooling-fast-2.log", verdict: "failed 1", fresh: true });
  assert.equal(floorState(logs, 10).fresh, false);
  assert.equal(floorState([], 0), null);
});

test("stateLines prints the floor and the not-run groups", () => {
  const [f, n] = stateLines({ floor: { log: "l", verdict: "passed", fresh: false }, groups: ["smoke", "ui"], sha: "abc" });
  assert.equal(f, "floor: passed (l, STALE: older than abc)");
  assert.equal(n, "not run: smoke, ui (browser groups; CI runs them on the PR)");
  assert.equal(stateLines({ floor: null, groups: [], sha: "a" })[0], "floor: none (run node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await)");
});
