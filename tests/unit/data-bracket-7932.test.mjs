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
for (const f of ["js/core/mat4.js", "js/data/tab-utils.js", "js/data/telemetry-model.js"]) {
  vm.runInContext(readFileSync(f, "utf8"), ctx, { filename: absSrc(f) });
}
const M = vm.runInContext("DataTelemetryModel", ctx);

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
