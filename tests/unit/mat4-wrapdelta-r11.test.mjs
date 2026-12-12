/* #11003 G301 — M4.wrapDelta / wrapAngle fold into one period via round.
 * Run: node --test tests/unit/mat4-wrapdelta-r11.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { withM4 } from "../helpers/mat4-vm.mjs";
import vm from "node:vm";

const M4 = vm.runInContext("M4", withM4(vm.createContext({})));
const PI = Math.PI, TAU = PI * 2;

test("#11003 G301: wrapDelta(7π, 2π) lands in [-π, π]", () => {
  const d = M4.wrapDelta(7 * PI, TAU);
  assert.ok(d >= -PI && d <= PI, `got ${d}`);
  assert.ok(Math.abs(d - (-PI)) < 1e-9 || Math.abs(d - PI) < 1e-9, `expected ±π, got ${d}`);
});

test("M4.wrapAngle folds large multiples the same way as wrapDelta", () => {
  for (const k of [-7, -3, 0, 3, 7]) {
    const a = k * PI;
    assert.equal(M4.wrapAngle(a), M4.wrapDelta(a, TAU), `k=${k}`);
  }
});