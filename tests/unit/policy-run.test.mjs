// policy-run.test.mjs — the CAP starter policy, the run tally and the sim-time default of tools/shot/policy-run.mjs,
// plus one short VM run (2 s of sim) that pins the JSON's `seconds` and `sectors` keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { capPolicy, capTicksFromSeconds, createTally, defaultSeconds, nextStepTicks } from "../../tools/shot/policy-run.mjs";
import { nodeRun } from "../helpers/node-run.mjs";

const ego = (o) => ({ lateralM: 0, halfWidthM: 6, headingErrDeg: 0, speed: 20, speedKph: 72, lap: 0, onTrack: true, s: 0, frac: 0, ...o });

test("capPolicy brakes over the cap, throttles under it, never brakes near a standstill", () => {
  assert.deepEqual([capPolicy({ ego: ego({ speed: 40 }) }, 33).brake, capPolicy({ ego: ego({ speed: 40 }) }, 33).throttle], [true, false]);
  assert.equal(capPolicy({ ego: ego({ speed: 20 }) }, 33).throttle, true);
  const hot = { ego: ego({ speed: 2 }), nextCorner: { apexSpeedKph: 0, distM: 1, suggestBrakeM: 10 } };
  assert.equal(capPolicy(hot, 33).brake, false, "below 3 m/s brake reverses: gated");
});

test("capPolicy steers back toward the centre and crawls off-track", () => {
  assert.ok(capPolicy({ ego: ego({ lateralM: 2 }) }).steer < 0, "right of centre steers left (-)");
  const off = capPolicy({ ego: ego({ lateralM: 9, speed: 20 }) });
  assert.deepEqual([off.throttle, off.brake], [false, false]);
  assert.ok(Math.abs(capPolicy({ ego: ego({ lateralM: 500 }) }).steer) <= 1, "steer is clamped");
});

test("the tally treats the run up to the first line crossing as an out-lap and counts off-track entries", () => {
  const t = createTally();
  t.sample(ego({ lap: 0 }), 0.1);
  t.sample(ego({ lap: 1 }), 0.1);
  assert.equal(t.lapsDone(), 0, "the first crossing starts lap 1, it completes nothing");
  t.sample(ego({ lap: 1, onTrack: false, s: 300 }), 0.1);
  t.sample(ego({ lap: 1, onTrack: false }), 0.1);
  t.sample(ego({ lap: 2 }), 0.1);
  const r = t.report();
  assert.deepEqual([r.lapsDone, r.offTrackEntries, r.firstOff.s], [1, 1, 300]);
});

test("capTicks and nextStepTicks clip to the sim-time cap without float overrun", () => {
  assert.equal(capTicksFromSeconds(1), 60);
  assert.deepEqual(
    [nextStepTicks(0, 60, 6), nextStepTicks(54, 60, 6), nextStepTicks(60, 60, 6), nextStepTicks(0, 60, 120)],
    [6, 6, 0, 60],
  );
});

test("defaultSeconds fits the run-in plus the laps asked for (Monza: info().total 5777.579 m, cap-33 lap 192.6 s)", () => {
  // The old flat 180 s default stopped this run at simS 180.1 with lapsDone 0; the lap plus run-in needs ~200 s.
  assert.equal(defaultSeconds(5777.579, 1), 482);
  assert.equal(defaultSeconds(5777.579, 2), 867);
  assert.deepEqual([defaultSeconds(5777.579, 0), defaultSeconds(undefined, 1), defaultSeconds(1000, 1)], [180, 180, 180]);
});

test("the CLI honors --seconds without advancing past the cap (Node VM)", () => {
  const one = nodeRun("tools/shot/policy-run.mjs", ["monza", "--laps", "0", "--seconds", "1", "--json"], { APEX_SUBAGENT: "1" }, { timeout: 60000 });
  assert.equal(one.status, 0, one.stderr);
  assert.deepEqual([JSON.parse(one.stdout).seconds, JSON.parse(one.stdout).simS], [1, 1]);
  const coarse = nodeRun("tools/shot/policy-run.mjs", ["monza", "--laps", "0", "--seconds", "1", "--every", "120", "--json"], { APEX_SUBAGENT: "1" }, { timeout: 60000 });
  assert.equal(coarse.status, 0, coarse.stderr);
  assert.deepEqual([JSON.parse(coarse.stdout).seconds, JSON.parse(coarse.stdout).simS], [1, 1]);
});

test("the CLI JSON carries the sim-time cap and sectorState() (Node VM, 2 s of sim)", () => {
  const r = nodeRun("tools/shot/policy-run.mjs", ["monza", "--laps", "0", "--seconds", "2", "--json"], { APEX_SUBAGENT: "1" }, { timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.seconds, out.simS, out.lapsDone, out.best], [2, 2, 0, null]);
  assert.deepEqual(Object.keys(out.sectors), ["idx", "elapsed", "bests", "last", "fieldBest"]);
  assert.deepEqual([out.sectors.bests.length, out.sectors.last.length, out.sectors.fieldBest.length], [3, 3, 3]);
});
