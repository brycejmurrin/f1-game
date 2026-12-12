// lap-grade.test.mjs — the pure parts of tools/track/lap-grade.cjs (grade maths, window, top-N, overRoad scan).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { gradePct, parseWindow, steepest, worstOverRoad } = createRequire(import.meta.url)("../../tools/track/lap-grade.cjs");

test("gradePct turns trackProfile's sine slope into a percent grade, sign kept", () => {
  assert.equal(gradePct(0), 0);
  assert.equal(gradePct(0.1), 10.1);
  assert.equal(gradePct(-0.1), -10.1);
  assert.ok(Number.isFinite(gradePct(1)), "a vertical slope is clamped, never Infinity");
});

test("parseWindow: whole lap by default, f0-f1 parsed, bad or inverted windows refused", () => {
  assert.deepEqual(parseWindow(null), [0, 1]);
  assert.deepEqual(parseWindow("0.13-0.18"), [0.13, 0.18]);
  assert.throws(() => parseWindow("0.5-0.2"));
  assert.throws(() => parseWindow("spa"));
});

test("steepest keeps the window and ranks by |grade|", () => {
  const prof = [{ frac: 0.1, slope: 0.02 }, { frac: 0.2, slope: -0.08 }, { frac: 0.3, slope: 0.05 }, { frac: 0.9, slope: 0.2 }];
  const top = steepest(prof, 1000, [0, 0.5], 2);
  assert.deepEqual(top.map((t) => t.frac), [0.2, 0.3]);
  assert.equal(top[0].m, 200);
  assert.ok(top[0].pct < 0, "downhill stays negative");
});

test("worstOverRoad picks the highest overRoad, skips null samples, honours explicit lats", () => {
  const seen = [];
  const ground = (f, lat) => { seen.push(lat); return f > 0.45 && f < 0.55 && lat === 6 ? { overRoad: 0.4 } : (lat === 0 ? { overRoad: null } : { overRoad: -1 }); };
  const w = worstOverRoad(ground, () => 6, [0, 1], 20, null);
  assert.deepEqual([w.latM, w.overRoad], [6, 0.4]);
  assert.deepEqual([...new Set(seen)].sort((x, y) => x - y), [-6, 0, 6], "default lats are -hw, 0, +hw");
  assert.equal(worstOverRoad(() => null, () => 6, [0, 1], 10, [0]), null);
});
