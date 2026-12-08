/* load-tail-smoothstep-pin.test.mjs — bit-equality pins for #9279 m1.
 *
 * Two pure re-points must not move a single bit:
 *  (a) js/physics/player-forces.js low-yaw blend weight: the inline
 *      `t = clamp(x, 0, 1); w = t*t*(3-2t)` became M4.smoothstep(x).
 *  (b) js/physics/tyre-model.js humanLoad / aiLoad share one finishing tail
 *      `Math.min(LOAD_MAX_N, clamped / REF + (offroad ? W_OFF_N : 0))`.
 * The load table's digest was recorded at the pre-refactor tip (e2d5c439)
 * through the public update() path (c._tyreLoad), so it catches any drift in
 * either load path, the fuel factor included.
 *
 * Run: node --test tests/unit/load-tail-smoothstep-pin.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
                   "js/car/parts.js", "js/physics/tyre-model.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { T: vm.runInContext("TyreModel", ctx), M4: vm.runInContext("M4", ctx) };
}
const { T, M4 } = load();

const XS = [NaN, -Infinity, Infinity, -0, 0, -1e-300, 1e-300, -2, -1, -0.5, -1e-9,
  1 - 1e-12, 1, 1 + 1e-12, 1.5, 2, 1e9];
for (let i = 0; i <= 64; i++) XS.push(i / 64);
for (let i = 0; i < 40; i++) XS.push(Math.sin(i * 12.9898) * 1.7 + 0.5);

test("(a) M4.smoothstep(x) is bit-identical to the old inline clamp + Hermite at every input the blend can see", () => {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  for (const x of XS) {
    const t = clamp(x, 0, 1);
    const old = t * t * (3 - 2 * t);
    assert.ok(Object.is(M4.smoothstep(x), old), `x=${x}: ${M4.smoothstep(x)} vs ${old}`);
  }
  // The player-forces argument is (LOW_YAW_V - vAbs) / LOW_YAW_V; sweep vAbs.
  for (const LOW_YAW_V of [3, 4, 5, 6.5]) {
    for (let v = -2; v <= 10; v += 0.0625) {
      const x = (LOW_YAW_V - v) / LOW_YAW_V, t = clamp(x, 0, 1);
      assert.ok(Object.is(M4.smoothstep(x), t * t * (3 - 2 * t)), `LOW_YAW_V=${LOW_YAW_V} v=${v}`);
    }
  }
});

function loadTable() {
  const out = [];
  for (const human of [true, false]) {
    for (const offroad of [false, true]) {
      for (const onKerb of [false, true]) {
        for (const k of [0, 1, 2, 3, 4, 5, 6]) {
          const s = T.create({ lapsTarget: 10, track: { total: 5000, def: {} }, LAT_MAX: 22,
            aTop: () => 7, vTop: () => 60, raceWeather: "dry" });
          s.setLevel("real");
          const c = { human, offroad, onKerb, lap: k % 4, speed: 20 + 9 * k,
            yawRateCur: [0, 0.1, 0.3, 0.6, 1.2, -0.4, 2][k], axFrac: [0, 0.2, 0.5, 1, 1.4, -0.3, 0.7][k],
            skidIntensity: [0, 0.1, 0.5, 1, 2, 0.3, 0][k], consistency: [0, 0.3, 0.6, 0.75, 0.9, 1, 1.4][k],
            tyreCare: [-1.5, -1, -0.3, 0, 0.4, 1, 2][k], corridorAccel: [-30, -8, 0, 3, 7, 12, 40][k], accSm: 2 };
          s.fit(c, { id: "t", code: "M", life: 0.74, off: 0, tread: 0, colour: [1, 1, 1] });
          s.update(c, 0.5);
          out.push(c._tyreLoad);
        }
      }
    }
  }
  return out;
}

test("(b) humanLoad / aiLoad: the shared finishing tail keeps every load bit-identical (digest from e2d5c439)", () => {
  const vals = loadTable();
  assert.equal(vals.length, 56);
  for (const v of vals) assert.ok(Number.isFinite(v), `load ${v}`);
  const digest = createHash("sha256").update(Buffer.from(new Float64Array(vals).buffer)).digest("hex");
  assert.equal(digest, "59c39c0e7ae614c8a10d603bcf60e5e0cdd45f1f92912959f7f347f2427a8bbc");
});
