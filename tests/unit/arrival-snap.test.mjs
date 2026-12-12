// arrival-snap.test.mjs — step and snap maths of tools/garage/arrival-snap.mjs, plus one real VM sample.
import { test } from "node:test";
import assert from "node:assert/strict";
import { steps, snapStats } from "../../tools/garage/arrival-snap.mjs";
import { loadArrival, sample } from "../../tools/garage/arrival-poses.mjs";

const fr = (t, x) => ({ t, x, z: 0, yaw: 0, eye: [x, 1, 0] });

test("steps measures car, yaw and eye motion between frames", () => {
  const s = steps([fr(0, 0), fr(0.1, 0.3)]);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].car - 0.3) < 1e-9 && Math.abs(s[0].eye - 0.3) < 1e-9);
});

test("a smooth ease is clean; a visible final jump over the ratio is a snap", () => {
  const smooth = Array.from({ length: 61 }, (_, i) => fr(i / 60, 1 - (1 - i / 60) ** 3));
  assert.equal(snapStats(smooth, 60).flagged, false);
  const snapped = Array.from({ length: 60 }, (_, i) => fr(i / 60, i * 0.001)).concat([fr(1, 0.5)]);
  assert.equal(snapStats(snapped, 60).flagged, true);
  const tiny = Array.from({ length: 60 }, (_, i) => fr(i / 60, i * 0.0001)).concat([fr(1, 0.0059 + 0.0059)]);
  assert.equal(snapStats(tiny, 60).flagged, false, "an invisible millimetre step is never a snap, whatever its ratio");
});

test("the shipped arrival-in clip parks without a final snap (VM load, no browser)", () => {
  const { Arrival } = loadArrival();
  const clip = sample(Arrival, { dir: "in", angle: "cut", fps: 60 });
  assert.equal(snapStats(clip.frames, 60).flagged, false);
});

test("loadArrival() carries the authored entrance the game plays, not the analytic fallback (#11492)", () => {
  const { EntranceMotion } = loadArrival();
  assert.ok(EntranceMotion, "the VM context defines GarageEntranceMotion");
  assert.equal(EntranceMotion.available(), true, "its baked data loaded (js/data/garage-entrance-motion.js)");
});
