// #7932 PR B — the shared `bracket` binary search in telemetry-model.js: pin the sorted-array edges
// (before first, on a sample, between, after last, duplicates) against a linear reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = vm.createContext({});
seedLog(ctx);
for (const f of ["js/core/mat4.js", "js/data/tab-utils.js", "js/data/telemetry-model.js", "js/data/telemetry-replay.js"]) {
  vm.runInContext(readFileSync(f, "utf8"), ctx, { filename: absSrc(f) });
}
const M = vm.runInContext("DataTelemetryModel", ctx);
const R = vm.runInContext("DataTelemetryReplay", ctx);
const laneSample = R.sampleLaneAt;

const car = [0, 1, 1, 2.5, 4].map((t, i) => ({ t, date: 1000 + t * 1000 + (i === 2 ? 0 : 0) }));

test("sampleAt picks the nearest sample at every edge", () => {
  const near = (t) => car.reduce((b, r) => (Math.abs(r.t - t) < Math.abs(b.t - t) ? r : b));
  for (const t of [-1, 0, 0.4, 1, 1.7, 1.8, 2.5, 3, 4, 9]) assert.equal(M.sampleAt(car, t).t, near(t).t, "t=" + t);
  assert.equal(M.sampleAt([], 1), null);
});

test("distAtT / timeAtDist interpolate and clamp", () => {
  const cum = { t: [0, 1, 2, 4], d: [0, 10, 30, 70], endCovered: true };
  assert.equal(M.distAtT(cum, -5), 0);
  assert.equal(M.distAtT(cum, 1), 10);
  assert.equal(M.distAtT(cum, 1.5), 20);
  assert.equal(M.distAtT(cum, 3), 50);
  assert.equal(M.distAtT(cum, 9), 70);
  assert.equal(M.timeAtDist(cum, 20), 1.5);
  assert.equal(M.timeAtDist(cum, 70), 4);
  const open = { t: [0, 1, 2, 4], d: [0, 10, NaN, NaN], endCovered: true };
  assert.equal(M.timeAtDist(open, 5), 0.5);
  assert.ok(Number.isNaN(M.timeAtDist(open, 20)));
});

test("locationAtDate and locAt bracket on dates", () => {
  const loc = [{ date: 0, x: 0, y: 0 }, { date: 100, x: 10, y: 0 }, { date: 200, x: 20, y: 0 }];
  assert.equal(M.locationAtDate(loc, -1), null);
  assert.equal(M.locationAtDate(loc, 201), null);
  assert.equal(M.locationAtDate(loc, 100).x, 10);
  assert.equal(M.locationAtDate(loc, 150).x, 15);
  assert.equal(M.locationAtDate(loc, 0).x, 0);
  assert.equal(M.locationAtDate(loc, 200).x, 20);
});

// #7932 member 7 — the two telemetry `sampleAt` functions, pinned on one fixture each before the replay
// export is renamed, so the rename changes no output.
test("DataTelemetryModel.sampleAt: nearest sample by lap time on a car fixture", () => {
  const car = [0, .5, 1.25, 2, 3.5].map((t, i) => ({ t, speed: 200 + 10 * i, gear: 3 + i }));
  const got = [-2, 0, .2, .3, .9, 1.7, 3, 3.5, 10].map((t) => M.sampleAt(car, t).speed);
  assert.deepEqual(got, [200, 200, 200, 210, 220, 230, 240, 240, 240]);
  assert.equal(M.sampleAt([], 1), null);
});

test("DataTelemetryReplay lane sample: the latest native sample at most 1.5 s old on a lane fixture", () => {
  const start = Date.parse("2024-05-26T13:10:00Z");
  const lane = { lap: { dateStart: new Date(start).toISOString(), lapDuration: 20 },
    nativeCar: [1, 2, 4.5, 9].map((s, i) => ({ date: start + s * 1000, gear: 2 + i, throttle: 25 * i })) };
  const got = [0, .99, 1, 2.4, 3.6, 4, 6, 6.1, 9, 10.5, 10.6].map((t) => laneSample(lane, t)?.gear ?? null);
  assert.deepEqual(got, [null, null, 2, 3, null, null, 4, null, 5, 5, null]);
  // `car` is the fallback when no native lane exists; neither is a null.
  assert.equal(laneSample({ lap: lane.lap, car: lane.nativeCar }, 2).gear, 3);
  assert.equal(laneSample({ lap: lane.lap }, 2), null);
  assert.equal(R.sampleAt, undefined, "one telemetry sampleAt: the model's");
});
