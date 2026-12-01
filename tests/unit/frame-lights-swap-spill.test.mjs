/* frame-lights-swap-spill — two lamp pops from issue #7684 (#7493 Q2).
 *
 * 1. A LAMPS rebuild knob nulls track._lights, so setFrameLights sees a new
 *    source array with the same lamps. The entry ramp reallocated its levels on
 *    any new array, so every lamp of a truncated set faded up from black.
 * 2. With tail-light emit off (paint mode, the default) brake spill trimmed
 *    the two farthest lamps off a full set the frame the discs got hot. Bryce's
 *    Q2=A: lampCap reserves the two slots up front while the feature is on.
 *
 * Run: node --test tests/unit/frame-lights-swap-spill.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FILE = "js/lighting/frame-lights.js";

function load() {
  const clock = { now: 0 };
  const ctx = vm.createContext({
    performance: { now: () => clock.now },
    LightKnobs: { LT: { lampWarmup: 0, lampFlicker: 0, lampCull: 40, lampBehindBias: 5.25, lampCullFade: 0.35, lampReach: 1 } },
    LightBudget: { MAX: 48, MOBILE: 24, TAIL_RESERVE: 5, slots: () => 48 },
    PerfGov: { tier: () => 0 },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, FILE), "utf8") + "\n;globalThis.FrameLights = FrameLights;", ctx,
    { filename: absSrc(FILE) });
  return { FL: ctx.FrameLights, clock };
}

function street(spacing) {
  const L = [];
  for (let z = 0; z < 6000; z += spacing) for (const x of [-9, 9]) L.push(x, 8, z, 1, 0.9, 0.7, 40, 0, -1, 0, -1, 0, 0, 0, 1);
  return L;
}
const maxR = (lights) => { let m = 0; for (let o = 0; o < lights.length; o += 15) m = Math.max(m, lights[o + 3]); return m; };

test("a value-only source swap keeps the entry-ramp levels (no fade from black)", () => {
  const { FL, clock } = load();
  const track = { _lights: street(12) }, cars = [{}], frame = {}, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  for (let f = 0; f < 90; f++) { clock.now = f * 16; FL.setFrameLights(frame, track, cars, eye, 1, fwd, 0); }
  const before = maxR(frame.lights);
  assert.ok(before > 0.5, `steady set is lit (${before})`);
  track._lights = track._lights.slice();               // what a LAMP DENSITY / POOL knob rebuild hands over
  clock.now += 16;
  FL.setFrameLights(frame, track, cars, eye, 1, fwd, 0);
  const after = maxR(frame.lights);
  assert.ok(after > before * 0.5, `lamps keep their level across the swap (${before} -> ${after})`);
});

test("a swap to a set of a different size still ramps in", () => {
  const { FL, clock } = load();
  const track = { _lights: street(12) }, cars = [{}], frame = {}, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  for (let f = 0; f < 90; f++) { clock.now = f * 16; FL.setFrameLights(frame, track, cars, eye, 1, fwd, 0); }
  track._lights = street(10);
  clock.now += 16;
  FL.setFrameLights(frame, track, cars, eye, 1, fwd, 0);
  assert.ok(maxR(frame.lights) < 0.5, "indices name other lamps: the ramp restarts");
});

test("Q2=A: the spill's two slots are reserved up front, so hot brakes pop no lamp", () => {
  const { FL, clock } = load();
  const track = { _lights: street(12), total: 5000 }, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  const wheels = [{ front: true, x: 0.8, y: 0.3, z: 1.6 }, { front: true, x: -0.8, y: 0.3, z: 1.6 }];
  const groundPose = (_p, m) => { m.fill(0); m[0] = m[5] = m[10] = m[15] = 1; return m; };
  const player = { s: 0, brakeHeat: 0 };
  const lampsAt = (heat) => {
    player.brakeHeat = heat; clock.now += 16;
    const f = { brakeSpillEnabled: 1 };
    FL.setFrameLights(f, track, [{}], eye, 1, fwd, 0);
    const lit = f.lights.slice();
    FL.appendCarTailLights(f, track, [], player, false, groundPose, wheels);
    return { f, lit };
  };
  const cold = lampsAt(0), hot = lampsAt(1);
  assert.equal(cold.f.brakeSpillCount, 0);
  assert.equal(hot.f.brakeSpillCount, 2, "hot discs still light the spill");
  assert.equal(cold.f.tailStart, hot.f.tailStart, "same lamp count cold and hot");
  assert.deepEqual(hot.f.lights.slice(0, hot.lit.length), hot.lit, "no lamp trimmed for the spill");
  assert.ok(hot.f.lights.length / 15 <= 48, "inside the slot budget");
});

test("paint mode: a full hand-made set (no reserve) is never trimmed for the spill", () => {
  const { FL } = load();
  const lamps = street(12).slice(0, 48 * 15);
  const frame = { lights: lamps.slice(), brakeSpillEnabled: 1 };
  const wheels = [{ front: true, x: 0.8, y: 0.3, z: 1.6 }, { front: true, x: -0.8, y: 0.3, z: 1.6 }];
  const groundPose = (_p, m) => { m.fill(0); m[0] = m[5] = m[10] = m[15] = 1; return m; };
  FL.appendCarTailLights(frame, { _lights: lamps, total: 5000 }, [], { s: 0, brakeHeat: 1 }, false, groundPose, wheels);
  assert.deepEqual(frame.lights, lamps, "all 48 lamps kept");
  assert.equal(frame.brakeSpillCount, 0);
});

test("paint mode: brake spill with free slots appends both emitters", () => {
  const { FL } = load();
  const lamps = street(12).slice(0, 30 * 15);
  const frame = { lights: lamps.slice(), brakeSpillEnabled: 1 };
  const wheels = [{ front: true, x: 0.8, y: 0.3, z: 1.6 }, { front: true, x: -0.8, y: 0.3, z: 1.6 }];
  const groundPose = (_p, m) => { m.fill(0); m[0] = m[5] = m[10] = m[15] = 1; return m; };
  FL.appendCarTailLights(frame, { _lights: lamps, total: 5000 }, [], { s: 0, brakeHeat: 1 }, false, groundPose, wheels);
  assert.equal(frame.lights.length, 32 * 15);
  assert.deepEqual(frame.lights.slice(0, 30 * 15), lamps);
  assert.equal(frame.brakeSpillCount, 2);
});

test("the spill reserve is latched: an autoTier flicker of brakeSpillEnabled pops no lamp", () => {
  const { FL, clock } = load();
  const track = { _lights: street(12) }, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  const lv = (en) => {
    clock.now += 16; const f = { brakeSpillEnabled: en };
    FL.setFrameLights(f, track, [{}], eye, 1, fwd, 0);
    const m = new Map(); for (let o = 0; o < f.lights.length; o += 15) m.set(f.lights[o] + "," + f.lights[o + 2], f.lights[o + 3]);
    return m;
  };
  for (let i = 0; i < 90; i++) lv(1);
  let prev = lv(1);
  assert.equal(prev.size, 46, "reserve held");
  for (const en of [0, 0, 1, 0, 1]) {
    const cur = lv(en);
    assert.equal(cur.size, 46, `cap stays 46 at brakeSpillEnabled ${en}`);
    for (const [k, v] of prev) assert.ok((cur.get(k) ?? 0) >= v - 0.05, `lamp ${k} holds its level (${v} -> ${cur.get(k)})`);
    prev = cur;
  }
});
