/* M4.wrapMod (#7882 member 3, #7347 R1, Bryce's `decision: carve R1`): the floor-mod into [0, n) that
 * pit-geom.js (zoneOf wrap, inSpan, throughM) and race-control.js (lapPlace) carried inline. The table pins
 * negative and past-the-end lap distances, and every value is Object.is the old inline `((v % n) + n) % n`.
 * Run: node --test tests/unit/m4-wrapmod.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

const M4 = vm.runInContext("M4", withM4(vm.createContext({})));
const old = (v, n) => ((v % n) + n) % n;

test("M4.wrapMod truth table: negatives wrap up from the end, n wraps to 0, no rounding", () => {
  const rows = [
    [-1, 10, 9], [-10, 10, 0], [-11, 10, 9], [-0.5, 10, 9.5], [-2500, 5000, 2500], [-7499, 5000, 2501],
    [0, 10, 0], [3.25, 10, 3.25], [9.999, 10, 9.999], [10, 10, 0], [25, 10, 5], [5000, 5000, 0],
  ];
  for (const [v, n, want] of rows) {
    const got = M4.wrapMod(v, n);
    assert.ok(Math.abs(got - want) < 1e-9, `wrapMod(${v}, ${n}) = ${got}, want ${want}`);
    assert.ok(got >= 0 && got < n, `wrapMod(${v}, ${n}) in [0, n)`);
  }
});

test("M4.wrapAngle (#7114): Object.is the replay-buf while-loop through ±3π", () => {
  const TAU = Math.PI * 2;
  const loop = (a) => {
    let d = a;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    return d;
  };
  for (const v of [-Math.PI * 3, -Math.PI, 0, Math.PI, Math.PI * 3, NaN]) {
    assert.ok(Object.is(M4.wrapAngle(v), loop(v)), `wrapAngle(${v})`);
  }
});

test("M4.wrapMod is Object.is the inline floor-mod it replaced (-0, NaN, Infinity included)", () => {
  for (const n of [1, 10, 5793.25]) {
    for (const v of [-1e7, -n - 0.25, -n, -1, -0, 0, 0.5, n - 1e-9, n, 2 * n + 3, NaN, Infinity, -Infinity]) {
      assert.ok(Object.is(M4.wrapMod(v, n), old(v, n)), `wrapMod(${Object.is(v, -0) ? "-0" : v}, ${n})`);
    }
  }
});

test("editor (#8338 row 9): TrackShape.wrapI is M4.wrapMod; arc seam s===L and negatives unchanged", () => {
  const ctx = vm.createContext({ console, Math, Object, Array, Number });
  vm.runInContext(readFileSync(join(root, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(root, "js/editor/shape.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/shape.js") });
  assert.strictEqual(ctx.TrackShape.wrapI, ctx.M4.wrapMod);
  assert.deepEqual([1.25, -0.25, 1, -1].map((v) => ctx.M4.wrapMod(v, 1)), [0.25, 0.75, 0, 0]);
  const L = 400;
  assert.equal(ctx.M4.wrapMod(L / L, 1), 0);
});
