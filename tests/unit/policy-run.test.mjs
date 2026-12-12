// policy-run.test.mjs — the CAP starter policy and the run tally of tools/shot/policy-run.mjs (no VM boot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { capPolicy, createTally } from "../../tools/shot/policy-run.mjs";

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
