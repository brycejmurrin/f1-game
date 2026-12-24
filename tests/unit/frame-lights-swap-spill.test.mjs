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
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const FILE = "js/lighting/frame-lights.js";

function load(lt = {}) {
  const clock = { now: 0 };
  const ctx = vm.createContext({
    performance: { now: () => clock.now },
    LightKnobs: { LT: { lampWarmup: 0, lampFlicker: 0, lampCull: 40, lampBehindBias: 5.25, lampCullFade: 0.35, lampReach: 1,
      tailLightMul: 1, brakeGlowMul: 1, ...lt } },
    Tracks: { sample: (_t, s, o) => { o.p[0] = 0; o.p[1] = 0; o.p[2] = s; } },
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

// Hunt #12531 H1: paint mode rewrote the whole lit set into the glow buffer on
// every call. A steady set (flicker 0, ranks reused, entry ramp settled) now
// leaves _tlGlowBuf untouched; a set that moves rewrites what moved. H2: tailStart is one integer write.
test("paint mode: the glow copy runs only when the lit set changed", () => {
  const { FL, clock } = load();
  const track = { _lights: street(12), total: 6000 }, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  const player = { s: 500, x: 0 }, cars = [player, { s: 520, x: 1 }, { s: 540, x: -1 }];
  const frame = {};
  const step = (e) => {
    clock.now += 16;
    FL.setFrameLights(frame, track, cars, e, 1, fwd, 0);
    const lamps = frame.lights.slice();
    FL.appendCarTailLights(frame, track, cars, player, false, null, null);
    return lamps;
  };
  for (let f = 0; f < 90; f++) step(eye);               // ramp settles
  // Trap every lamp slot of the glow buffer: a setter call is a write.
  let writes = 0;
  const g0 = frame.glowLights, nLamp = frame.tailStart * 15;
  for (let i = 0; i < nLamp; i++) {
    let v = g0[i];
    Object.defineProperty(g0, i, { get: () => v, set: (x) => { writes++; v = x; }, configurable: true, enumerable: true });
  }
  for (let f = 0; f < 10; f++) {
    const lamps = step(eye);
    const g = frame.glowLights;
    assert.notEqual(g, frame.lights, "paint mode draws the glow from its own copy");
    assert.deepEqual(g.slice(0, lamps.length), lamps, "the glow copy's lamp prefix matches this frame's set");
    assert.equal(g.length, lamps.length + 3 * 15, "lamps + three tail records, no stale tails");
    assert.equal(frame.tailStart, lamps.length / 15);
    assert.ok(Number.isInteger(frame.tailStart));
  }
  assert.equal(g0, frame.glowLights, "one reused buffer");
  assert.equal(writes, 0, "an unchanged lit set writes nothing into the glow buffer");
  const moved = step([0, 1.2, 800]);                    // a rank rebuild moves the set
  assert.ok(writes > 0, "a changed set is written");
  assert.deepEqual(frame.glowLights.slice(0, moved.length), moved);
});

test("emit mode: tailStart names the first tail record, as an integer", () => {
  const { FL, clock } = load({ tailLightEmit: 1 });
  const track = { _lights: street(12), total: 6000 }, eye = [0, 1.2, 500], fwd = [0, 0, 1];
  const player = { s: 500, x: 0 }, cars = [player, { s: 520, x: 1 }];
  const frame = {};
  clock.now = 16;
  FL.setFrameLights(frame, track, cars, eye, 1, fwd, 0);
  FL.appendCarTailLights(frame, track, cars, player, false, null, null);
  assert.equal(frame.glowLights, frame.lights);
  assert.equal(frame.tailCount, 2);
  assert.ok(Number.isInteger(frame.tailStart));
  assert.equal(frame.tailStart, frame.lights.length / 15 - 2);
  assert.equal(frame.lights[frame.tailStart * 15 + 2], 500 - 2.4, "the first tail record is the player's");
});

// Issue #12850 R1 (#12688): frame.glowLights is written only by
// appendCarTailLights on the flood path. `frame` outlives a night->day flip, so
// the per-frame reset in renderLightingPrep must clear it too, or the
// hasAlwaysLamps branch halos and the plain-else branch road-spills the stale
// night set in daylight. Runs game.js's own lamp-branch region in a VM.
test("glowLights is cleared when the frame leaves the flood path (#12850)", async () => {
  const { symbolSource, GAME_REL } = await import("../helpers/game-source.mjs");
  const fn = symbolSource("function renderLightingPrep(");
  const a = fn.indexOf("const _floodActive = isFloodActiveSession();"), b = fn.indexOf("// Studio rig override");
  assert.ok(a > 0 && b > a, "lamp-branch region found in renderLightingPrep");
  const lamp = [0, 8, 0, 1, 1, 1, 40, 0, -1, 0, -1, 0, 0, 0, 1];
  const ctx = vm.createContext({
    Math, flood: true, lit: [1],
    frame: { sunColor: [0.1, 0.1, 0.1], sunDir: [0, -1, 0] },
    LT: { floodDay: 0, lampLevel: 1, lampTemp: 0, perChunkLights: 0, lampBake: 1, tailLightEmit: 0 },
    gfx: { hasLampBake: true }, GfxQuality: { feature: () => false }, PerfGov: { autoTier: () => 0, autoShed: () => 0 },
    player: { s: 0 }, _studioRig: false, _perChunkOff: false, raceTimeOfDay: "night",
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    track: { _lights: lamp, _alwaysLights: lamp, hasAlwaysLamps: false },
    buildTrackLights: () => lamp, LampBake: { forTrack: () => ({ bake: 1 }), budget: () => 0 },
    _floodRGB: [0, 0, 0], _alRGB: [0, 0, 0], _lightFwd: [0, 0, 1], camTgt: [0, 0, 1], camEye: [0, 0, 0],
  });
  vm.runInContext(`
    function isFloodActiveSession() { return flood; }
    function setFrameLights() { frame.lights = lit; }
    function appendCarTailLights() { frame.glowLights = frame.lights && frame.lights.concat([2]); frame.tailCount = 1; }
    function lampRegion() {\n${fn.slice(a, b)}\n}`, ctx, { filename: absSrc(GAME_REL) });
  const run = (isFlood, always) => { ctx.flood = isFlood; ctx.track.hasAlwaysLamps = always; vm.runInContext("lampRegion()", ctx); };
  run(true, false);
  assert.ok(Array.isArray(ctx.frame.glowLights), "the flood path sets glowLights (tail halos)");
  assert.ok(ctx.frame.lampBake, "the flood path sets the baked lamp pools");
  run(false, true);
  assert.equal(ctx.frame.glowLights, null, "hasAlwaysLamps branch: no stale night glow set");
  assert.equal(ctx.frame.lampBake, null, "hasAlwaysLamps branch: no stale lamp bake");
  run(true, false);
  assert.ok(ctx.frame.glowLights, "flood again");
  run(false, false);
  assert.equal(ctx.frame.glowLights, null, "plain-else branch: no stale night glow set");
  assert.equal(ctx.frame.lampBake, null, "plain-else branch: no stale lamp bake");
  assert.equal(ctx.frame.lights, null);
  // SUNSET → NIGHT hold (#14647): the bake carves baked lamps' road light, so it stays off while the always-on set burns.
  ctx.frame.floodHold = true;
  run(true, true);
  assert.equal(ctx.frame.lampBake, null, "held, always-on lamps lit: no bake");
  ctx.lit = null;
  run(true, false);
  assert.ok(ctx.frame.lampBake, "held with nothing lit: the bake stays bound (scaled to 0)");
  ctx.frame.floodHold = false; ctx.lit = [1];
  run(true, true);
  assert.ok(ctx.frame.lampBake, "released: the bake is back");
});
