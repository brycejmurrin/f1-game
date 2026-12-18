// train-replay (#13308) — the Step 0 table and the policy replay on a hand-built window in the `fetch --save` shape:
// train rows from REST shapes, culprit heads, the stats table, and the simulated queue (fixed 8 vs risk packing,
// eject and continue, stacking). Pure functions plus one offline CLI run; under a second.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { trainRow, culpritHeads, windowStats, renderStats, arrivals, simulate, replay, renderReplay } from "../../tools/ci/train-replay.mjs";
import { renderManifest } from "../../tools/ci/merge-train.mjs";

const sha = (n) => String(n).padStart(40, "a");
const at = (min) => new Date(Date.parse("2026-12-16T00:00:00Z") + min * 60_000).toISOString();

/** A window: car 2 is a culprit at head 2 (red train #102 of cars 1,2; car 2 never merged at that head). */
function window() {
  const train = (pr, cars, open, close, outcome) => ({ pr, created: at(open), closed: at(close), outcome, cars: cars.map((c) => ({ pr: c, head: sha(c) })) });
  return {
    since: at(0), fetched: at(300),
    trains: [train(101, [3, 4], 10, 50, "merged"), train(102, [1, 2], 60, 100, "red"), train(103, [1], 110, 150, "merged"), train(104, [5], 160, 200, "merged")],
    cars: {
      1: { pr: 1, lines: 40, files: ["docs/DECISIONS.md"], lands: [at(55)], merged: at(150), mergedHead: sha(1) },
      2: { pr: 2, lines: 400, files: ["js/render/gfx.js"], lands: [at(56)], merged: null, mergedHead: null },
      3: { pr: 3, lines: 10, files: ["tools/ci/train-size.mjs"], lands: [at(5)], merged: at(50), mergedHead: sha(3) },
      4: { pr: 4, lines: 10, files: ["tests/unit/train-size.test.mjs"], lands: [at(6)], merged: at(50), mergedHead: sha(4) },
      5: { pr: 5, lines: 10, files: ["js/render/gfx.js"], lands: [at(150)], merged: at(200), mergedHead: sha(5) },
    },
  };
}

test("trainRow: a closed train/ PR with a manifest → a row; anything else → null", () => {
  const body = renderManifest({ base: sha(9), cars: [{ pr: 7, head: sha(7), ref: "a" }] });
  const p = { number: 77, head: { ref: "train/20261217T1800-7" }, created_at: at(0), closed_at: at(40), merged_at: at(40), body };
  assert.deepEqual(trainRow(p), { pr: 77, created: at(0), closed: at(40), outcome: "merged", cars: [{ pr: 7, head: sha(7) }] });
  assert.equal(trainRow({ ...p, merged_at: null }).outcome, "closed");
  assert.equal(trainRow({ ...p, head: { ref: "claude/x" } }), null);
  assert.equal(trainRow({ ...p, body: "no manifest" }), null);
  assert.equal(trainRow({ ...p, closed_at: null }), null);
});

test("culpritHeads and the Step 0 table", () => {
  const d = window();
  assert.deepEqual([...culpritHeads(d)], [`2@${sha(2)}`], "car 1 rode the red train but merged unchanged: innocent");
  const s = windowStats(d);
  assert.equal(s.trains.total, 4);
  assert.equal(s.trains.merged, 3);
  assert.equal(s.trains.carRed, 1);
  assert.equal(s.mergedCars, 4);
  assert.deepEqual(s.classes.js, { heads: 2, red: 1, rate: 0.5, medianLines: 10 });
  assert.equal(s.classes.prose.red, 0);
  assert.equal(s.redToNextMin.p50, 10, "red #102 closed at 100, #103 opened at 110");
  assert.equal(s.cycleMin.p50, 40);
  assert.equal(renderStats(s).split("\n")[0], "| measure | value |");
});

test("arrivals: one per car head, at its land, culprit flagged", () => {
  const a = arrivals(window());
  assert.deepEqual(a.map((c) => [c.pr, c.bad]), [[3, false], [4, false], [1, false], [2, true], [5, false]]);
  assert.equal(a[2].at, Date.parse(at(55)));
});

test("simulate: eject lands the innocents in the red train's own rebuild; a red without eject bisects", () => {
  const car = (pr, bad = false) => ({ pr, at: 0, files: ["js/render/gfx.js"], lines: 100, bad });
  const cars = [car(1), car(2, true), car(3), car(4)];
  const cycleMs = 60 * 60_000;
  const plain = simulate(cars, { pack: "fixed", max: 4, cycleMs });
  const eject = simulate(cars, { pack: "fixed", max: 4, cycleMs, eject: true, rerunShare: 0.5 });
  assert.equal(plain.landed, 3);
  assert.equal(eject.landed, 3);
  assert.equal(eject.ejected, 1);
  assert.equal(eject.ttlMin.p50, 90, "one cycle, then half a cycle for the rebuild");
  assert.ok(plain.ttlMin.p50 > eject.ttlMin.p50, "the bisect costs whole cycles");
  const green = simulate([car(1), car(2), car(3)], { pack: "fixed", max: 1, cycleMs, depth: 3 });
  assert.equal(green.ttlMin.p90, 60, "three stacked trains run their cycles side by side");
  assert.equal(simulate([car(1), car(2), car(3)], { pack: "fixed", max: 1, cycleMs }).ttlMin.p90, 180);
});

test("replay over the window and the offline CLI", () => {
  const r = replay(window());
  assert.equal(r.cars, 5);
  assert.equal(r.bad, 1);
  assert.equal(r.actual.landed, 4);
  assert.ok(Object.keys(r.policies).length >= 4);
  assert.equal(renderReplay(r).split("\n")[1], "| policy | landed | merges/h | time-to-land p50 (min) | p90 | mean |");
  const dir = fs.mkdtempSync(path.join("artifacts", "train-replay-test-"));
  try {
    const f = path.join(dir, "w.json");
    fs.writeFileSync(f, JSON.stringify(window()));
    const out = spawnSync(process.execPath, ["tools/ci/train-replay.mjs", "stats", "--from", f, "--json"], { encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(JSON.parse(out.stdout).trains.total, 4);
    assert.equal(spawnSync(process.execPath, ["tools/ci/train-replay.mjs", "bogus"], { encoding: "utf8" }).status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
