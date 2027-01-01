// frame-lights-always-on — SUNSET → NIGHT flood hold (#14647): while the floodlights
// wait for the switch-on, exactly the always-on lamps burn, and no mast does.
//
// Run: node --test tests/unit/frame-lights-always-on.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { fakeG } from "../helpers/fake-g.mjs";

const require = createRequire(import.meta.url);
const { loadJs } = require("../../tools/lib/game-vm.cjs");
const { buildContext } = require("../../tools/lib/track-build-vm.cjs");

const lamp = (x) => [x, 8, 0, 2, 1.8, 1.4, 24, 0, -1, 0, -1, 0, 0, 0, 1];
const ALWAYS = [...lamp(10), ...lamp(20)];
const FULL = [...lamp(0), ...ALWAYS, ...lamp(30)];

function load(TrackLights, clock = { ms: 1000 }, lt = {}, both = false) {
  const ctx = vm.createContext({
    performance: { now: () => clock.ms },
    LightKnobs: { LT: { lampWarmup: 0, lampFlicker: 0, lampLevel: 1, alwaysLampFloor: 0, ...lt } },
    PerfGov: { tier: () => 0 }, TrackLights,
  });
  for (const [f, n] of [["js/render/shared/light-budget.js", "LightBudget"], ["js/render/shared/frustum.js", "Frustum"],
    ["js/render/shared/lamp-chunks.js", "LampChunks"], ["js/lighting/frame-lights.js", "FrameLights"]])
    vm.runInContext(readFileSync(absSrc(f), "utf8") + `\n;globalThis.${n} = ${n};`, ctx, { filename: absSrc(f) });
  return both ? ctx : ctx.FrameLights;
}

function draw({ hold, always = ALWAYS, perChunk = 0 }) {
  const builds = [], rgb = [];
  const FL = load({ buildTrackLights: (t, only) => { builds.push(only); return always.slice(); } });
  const frame = { floodHold: hold, perChunkLights: perChunk };
  const track = { _lights: FULL.slice(), hasAlwaysLamps: !!always };
  for (let i = 0; i < 2; i++) {   // two frames: the subset is built once; game.js rewrites the scale each frame
    rgb.splice(0, 3, 0.5, 0.4, 0.3);
    FL.setFrameLights(frame, track, [], [0, 1.2, 0], rgb, [0, 0, 1], 0);   // the flood branch's call: no srcSet
  }
  return { frame, rgb, builds };
}
const xs = (L) => { const out = []; for (let i = 0; i < L.length; i += 15) out.push(L[i]); return out.sort((a, b) => a - b); };

test("flood hold: exactly the always-on lamps are lit, at the session's lamp level, and the mast pools are dark", () => {
  const { frame, rgb, builds } = draw({ hold: true });
  assert.ok(frame.lights, "the always-on lamps are lit");
  assert.deepEqual(xs(frame.lights), [10, 20]);
  assert.deepEqual(Array.from(frame.lights.slice(3, 6)), [2 * 0.5, 1.8 * 0.4, 1.4 * 0.3]);
  assert.deepEqual(rgb, [0, 0, 0], "lampBakeScale (_floodRGB) is zeroed");
  assert.deepEqual(builds, [true], "only the always-on subset is built, once");
});

test("flood hold: the per-chunk set carries no mast either", () => {
  const { frame } = draw({ hold: true, perChunk: 0.3 });
  assert.deepEqual(xs(frame.allLights), [10, 20]);
});

test("after the switch-on every lamp burns and the pools are scaled again", () => {
  const { frame, rgb, builds } = draw({ hold: false });
  assert.deepEqual(xs(frame.lights), [0, 10, 20, 30]);
  assert.deepEqual(rgb, [0.5, 0.4, 0.3]);
  assert.deepEqual(builds, [], "the full set needs no subset build");
});

test("flood hold with no always-on lamp, or an empty subset, stays fully dark", () => {
  for (const always of [null, []]) {
    const { frame, rgb } = draw({ hold: true, always });
    assert.equal(frame.lights, null);
    assert.deepEqual(rgb, [0, 0, 0]);
  }
});

// Monaco's own switch-on values: SWITCH_ON_SUN_Y 0.04, twilight ramp 6, LAMP LEVEL 0.26, shipped warm-up and flicker 0.
const RAMP = 1 - 0.04 * 6, LVL = (0.05 + 0.95 * RAMP) * 0.26;
const SCALE = [LVL * (1 + (1 - RAMP) * 0.14), LVL, LVL * (1 - (1 - RAMP) * 0.22)];
const WARM = { lampWarmup: 1, lampWarmupDim: 0.3, lampWarmupWarm: 1 };

function step(FL, frame, track) {
  const rgb = SCALE.slice();
  FL.setFrameLights(frame, track, [], [0, 1.2, 0], rgb, [0, 0, 1], 0);
  return rgb;   // game.js hands this array on as frame.lampBakeScale
}

test("the switch-on: the road's baked pool takes over at the level the tunnel lamps had, with no step", () => {
  const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => ALWAYS.slice() }, clock, WARM);
  const frame = { floodHold: true, perChunkLights: 0.3 }, track = { _lights: FULL.slice(), hasAlwaysLamps: true };
  for (let i = 0; i < 300; i++, clock.ms += 1000 / 60) step(FL, frame, track);
  const before = Array.from(frame.lights.slice(3, 6));   // live, no bake: what the road shows
  frame.floodHold = false;
  const bake = step(FL, frame, track);                   // baked: base colour x lampBakeScale
  assert.deepEqual([2, 1.8, 1.4].map((c, k) => c * bake[k]), before);
  assert.ok(Math.min(...bake) > 0.18, `the pools do not return near 0 (${bake})`);
});

// The held frames, then the release frame, then `more` frames after it.
function release({ always = ALWAYS, full = FULL, lt = {}, cars = [], more = 0, onFrame, onDraw }) {
  const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => always.slice() }, clock, { ...WARM, ...lt });
  const frame = { floodHold: true, perChunkLights: 0.3 }, track = { _lights: full.slice(), hasAlwaysLamps: true };
  const draw = () => { FL.setFrameLights(frame, track, cars, [0, 1.2, 0], SCALE.slice(), [0, 0, 1], 0); onDraw?.(FL, frame); };
  for (let i = 0; i < 300; i++, clock.ms += 1000 / 60) draw();
  const held = { lights: byX(frame.lights), all: byX(frame.allLights) };
  frame.floodHold = false;
  for (let i = 0; i <= more; i++, clock.ms += 1000 / 60) { draw(); onFrame?.(i, frame, track, held); }
  return held;
}
const byX = (L) => { const m = new Map(); for (let i = 0; i < L.length; i += 15) m.set(L[i], Array.from(L.slice(i + 3, i + 6))); return m; };
const near = (a, b, why) => a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-9, `${why}: ${a} vs ${b}`));
const COLD = [0.7 * 1.22, 0.7 * 0.9, 0.7 * 0.62];   // lampWarmupDim 0.3, lampWarmupWarm 1

test("the switch-on: a lamp that burned keeps its level, every mast starts at the warm-up level (#14698)", () => {
  release({ more: 60, onFrame(i, frame, track, held) {
    for (const set of ["lights", "all"]) {
      const now = byX(set === "all" ? frame.allLights : frame.lights);
      for (const x of [10, 20]) near(now.get(x), held[set].get(x), `frame ${i} ${set} lamp ${x}`);
      if (i === 0) for (const x of [0, 30]) near(now.get(x), [2, 1.8, 1.4].map((c, k) => c * SCALE[k] * COLD[k]), `${set} mast ${x}`);
    }
  } });
});

test("the switch-on: a lamp-set rebuild during the warm-up keeps the burned lamps warm", () => {
  release({ more: 2, onFrame(i, frame, track, held) {
    if (i === 0) { track._lights = [...lamp(-5), ...FULL]; track._alwaysLights = null; return; }
    const now = byX(frame.lights);
    for (const x of [10, 20]) near(now.get(x), held.lights.get(x), `lamp ${x}`);
    assert.ok(now.get(0)[1] < held.lights.get(10)[1] * 0.7, "the masts still warm up");
  } });
});

test("the switch-on on a grid over the lamp budget: no lamp fades in from dark, forward or mirror", () => {
  const masts = []; for (let i = 0; i < 120; i++) masts.push(...lamp(100 + i));
  const near60 = []; for (let i = 0; i < 60; i++) near60.push(...lamp(41 + i * 0.5));
  for (const more of [[], near60]) {   // the held set fits the budget (dense), and it does not (ranked)
    const always = [...ALWAYS, ...more], view = [];
    release({ always, full: [...lamp(1), ...masts, ...always], lt: { lampCullFade: 0.01 }, onDraw(FL, frame) {
      const v = FL.viewLights(frame, [0, 1.2, 0], [0, 0, 1]);
      view.push(byX(v ? v.lights : frame.lights));
    }, onFrame(i, frame, track, held) {
      for (const [set, was] of [[byX(frame.lights), held.lights], [view.at(-1), view.at(-2)]]) {
        for (const x of [10, 20]) near(set.get(x), was.get(x), `lamp ${x} of ${always.length / 15}`);
        near(set.get(1), [2, 1.8, 1.4].map((c, k) => c * SCALE[k] * COLD[k]), "the near mast");
      }
    } });
  }
});

test("after the release the masts match a session that was never held, and every lamp does once warm", () => {
  const run = (held) => {
    const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => ALWAYS.slice() }, clock, WARM);
    const frame = { floodHold: true, perChunkLights: 0.3 }, track = { _lights: FULL.slice(), hasAlwaysLamps: true };
    for (let i = 0; i < 300; i++, clock.ms += 1000 / 60) if (held) step(FL, frame, track);
    frame.floodHold = false;
    const out = [];
    for (let i = 0; i < 600; i++, clock.ms += 1000 / 60) {
      const bake = step(FL, frame, track);
      const s = { bake, lights: Array.from(frame.lights), all: Array.from(frame.allLights), lum: Array.from(frame.lampLum) };
      if (i < 490) for (const x of [10, 20]) {   // up to 8 s: the lamps that burned skip the warm-up (#14698)
        const k = s.lights.indexOf(x);
        s.lights.fill(0, k + 3, k + 6); s.lum[k / 15] = 0; s.all.fill(0, s.all.indexOf(x) + 3, s.all.indexOf(x) + 6);
      }
      if (i % 60 === 0) out.push(s);
    }
    return out;
  };
  assert.deepEqual(run(true), run(false));
});

// #14720 row 1: the full set reaches the renderer on the first held frame, so the switch-on bakes no table.
function chunkRig(hasAlwaysLamps) {
  const clock = { ms: 1000 };
  const { FrameLights: FL, LampChunks: LC } = load({ buildTrackLights: () => (hasAlwaysLamps ? ALWAYS.slice() : []) }, clock, WARM, true);
  // Five chunk arrays, as GLX binds them (props, glass, terrain, road, ...): more than the content cache holds.
  const sets = [0, 1, 2, 3, 4].map((k) => [{ min: [-5, k, -5], max: [35, k + 1, 5], gx: 0, gz: 0 }]);
  const frame = { floodHold: true, lampPrime: true, perChunkLights: 0.3 }, track = { _lights: FULL.slice(), hasAlwaysLamps };
  const draw = () => {
    frame.allLights = null;   // game.js clears it every frame
    FL.setFrameLights(frame, track, [], [0, 1.2, 0], SCALE.slice(), [0, 0, 1], 0);
    clock.ms += 1000 / 60;
    return frame.allLights ? sets.map((c) => LC.resolve(frame.allLights, c, 1)) : null;   // a bake mints a new table object
  };
  return { frame, track, draw };
}

for (const always of [true, false]) test(`the switch-on frame bakes no per-chunk table (${always ? "with" : "no"} always-on lamps, #14720)`, () => {
  const { frame, draw } = chunkRig(always);
  const first = draw();
  assert.deepEqual(first.map((t) => t.lists[0].length), [4, 4, 4, 4, 4], "the first held frame bakes the full set's tables");
  assert.equal(frame.lampPrime, false, "once per settings apply");
  const lit = byX(frame.allLights);
  for (const x of [0, 30]) assert.deepEqual(lit.get(x), [0, 0, 0], "no mast shows in the hold");
  for (const x of [10, 20]) near(lit.get(x), always ? [2, 1.8, 1.4].map((c, k) => c * SCALE[k]) : [0, 0, 0], `lamp ${x}`);
  for (let i = 0; i < 90; i++) draw();
  if (always) assert.deepEqual(xs(frame.allLights), [10, 20]); else assert.equal(frame.allLights, null);
  frame.floodHold = false;
  const on = draw();
  assert.deepEqual(on.map((t, k) => t === first[k]), [true, true, true, true, true], "the switch-on finds every table cached");
  assert.ok(byX(frame.allLights).get(0)[0] > 0, "and the masts are lit");
});

test("priming waits for a frame that reads per-chunk lamps", () => {
  const { frame, draw } = chunkRig(false);
  frame.perChunkLights = 0; draw();
  assert.equal(frame.lampPrime, true);
  frame.perChunkLights = 0.3;
  assert.equal(draw()[0].lists[0].length, 4);
});

// #14720 row 2: no hold here. game.js passes the always-on subset by day, then the whole set at the flip.
test("a live day-to-night change: the tunnel lamps already lit skip the warm-up, the masts do not", () => {
  const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => ALWAYS.slice() }, clock, WARM);
  const frame = { time: 0, perChunkLights: 0.3 }, track = { _lights: FULL.slice(), _alwaysLights: ALWAYS.slice(), hasAlwaysLamps: true };
  const draw = (sub) => { FL.setFrameLights(frame, track, [], [0, 1.2, 0], SCALE.slice(), [0, 0, 1], 0, sub); clock.ms += 1000 / 60; frame.time += 1 / 60; };
  for (let i = 0; i < 300; i++) draw(track._alwaysLights);
  const day = byX(frame.lights);
  for (let i = 0; i < 60; i++) {
    draw();
    for (const set of [frame.lights, frame.allLights]) {
      const now = byX(set);
      for (const x of [10, 20]) near(now.get(x), day.get(x), `frame ${i} lamp ${x}`);
      if (i === 0) for (const x of [0, 30]) near(now.get(x), [2, 1.8, 1.4].map((c, k) => c * SCALE[k] * COLD[k]), `mast ${x}`);
    }
  }
});

test("a settings apply back in the hold during the warm-up: the mirror keeps every burned lamp at its level (#14720, #14730)", () => {
  const always = []; for (let i = 0; i < 60; i++) always.push(...lamp(10 + i));
  const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => always.slice() }, clock, WARM);
  const frame = { floodHold: true, perChunkLights: 0.3 }, track = { _lights: [...lamp(200), ...always],   // a mast first: lamp i of one set is not lamp i of the other
     hasAlwaysLamps: true };
  const both = () => { step(FL, frame, track); clock.ms += 1000 / 60; return FL.viewLights(frame, [0, 1.2, 0], [0, 0, 1]); };
  for (let i = 0; i < 90; i++) both();
  frame.floodHold = false; both();
  frame.floodHold = true; frame.lampPrime = true;
  const view = both();
  assert.equal(frame.lampPrime, false);
  assert.ok(view.lights.length > 0 && view.lights.every(Number.isFinite));
  const fwd = byX(frame.lights);   // same eye, aim and cap: the mirror shows the forward set's levels
  for (const [x, c] of byX(view.lights)) near(c, fwd.get(x), `mirror lamp ${x}`);
});

// #14730 row 1: the real apply path (LightStore, Atmosphere, SunsetProgress, buildTrackLights) in the hold.
function heldRace() {
  const clock = { ms: 1000 }, saved = new Map([["sunsetArc", true]]);
  const ctx = vm.createContext({ console, performance: { now: () => clock.ms }, PerfGov: { tier: () => 0 }, Assets: { env: () => null },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, window: {}, document: { getElementById: () => null } });
  const run = (f, n) => loadJs(ctx, f, { tail: `\n;globalThis.${n} = ${n};` });
  for (const [f, n] of [["js/core/log.js", "Log"], ["js/core/mat4.js", "M4"], ["js/lighting/knobs.js", "LightKnobs"], ["js/lighting/track-lights.js", "TrackLights"]]) run(f, n);
  vm.runInContext("LightTune = { LT: LightKnobs.LT, TUNE_DEFS: LightKnobs.TUNE_DEFS, buildTrackLights: TrackLights.buildTrackLights };", ctx);
  for (const [f, n] of [["js/lighting/presets.js", "window"], ["js/lighting/atmosphere.js", "Atmosphere"], ["js/lighting/sunset-progress.js", "SunsetProgress"],
    ["js/lighting/profiles.js", "LightStore"], ["js/render/shared/light-budget.js", "LightBudget"], ["js/render/shared/frustum.js", "Frustum"], ["js/lighting/frame-lights.js", "FrameLights"]]) run(f, n);
  const n = 400, col = (f) => Float32Array.from({ length: n }, (_, k) => f(k / n * 2 * Math.PI));
  const lampPosts = Array.from({ length: 40 }, (_, i) => {   // a mast first, then a tunnel lamp every fourth post
    const k = i * 10, a = k / n * 2 * Math.PI, always = i % 4 === 1;
    return { k, side: 1, kind: always ? "fluor" : "halide", x: 310 * Math.cos(a), y: 9, z: 310 * Math.sin(a), ...(always && { always, custom: true }) };
  });
  const track = { n, total: 1885, hasAlwaysLamps: true, lampPosts, px: col((a) => 300 * Math.cos(a)), py: new Float32Array(n), pz: col((a) => 300 * Math.sin(a)),
    rx: col(Math.cos), rz: col(Math.sin), hw: new Float32Array(n).fill(6),
    def: { id: "monaco", night: false, theme: "street", palette: { sunDir: [0.4, 0.7, 0.3], sunColor: [1, 0.95, 0.9], sun: [1, 0.95, 0.9],
      ambientSky: [0.26, 0.33, 0.5], ambientGround: [0.24, 0.19, 0.12], zenith: [0.1, 0.3, 0.8], horizon: [0.7, 0.8, 0.9], fog: [0.66, 0.74, 0.88], fogDensity: 0.0012, cloud: 0.4 } } };
  const G = fakeG({
    _cloudBase: undefined, _lastFloodEmit: undefined, _ltBase: undefined, _ltFlash: undefined, _ltNextT: undefined,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)), satAdjust: (c) => c, _nightAmbientBand() {}, isFloodActiveSession: () => true,
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set() {} }, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle() {} },
    applyLightTune: (f, o) => store.apply(f, o), applyRaceSettings: (b) => atmo.applyRaceSettings(b),
    frame: { time: 0, ambientSky: [0.3, 0.3, 0.3], ambientGround: [0.1, 0.1, 0.1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], fogColor: [0.5, 0.5, 0.5] },
    frameSky: { zenith: [0.1, 0.2, 0.5], horizon: [0.6, 0.7, 0.8], sunDir: [0, 1, 0], sunColor: [1, 1, 1] },
    gfx: null, flow: "gp", state: "race", session: "race", raceTimeOfDay: "dusk", raceWeather: "dry", lapsTarget: 30, player: { prog: 0 }, track,
  });
  const store = vm.runInContext("LightStore", ctx).create(G), atmo = vm.runInContext("Atmosphere", ctx).create(G), LT = ctx.LightKnobs.LT;
  const draw = () => {   // game.js's flood branch
    const f = G.frame;
    f.allLights = null; f.perChunkLights = LT.perChunkLights;
    if (!track._lights?.length) track._lights = ctx.TrackLights.buildTrackLights(track);
    ctx.FrameLights.setFrameLights(f, track, [], [300, 1.2, 0], [LT.lampLevel, LT.lampLevel, LT.lampLevel], [0, 0, 1], 0);
    atmo.tick(1 / 60); clock.ms += 1000 / 60; f.time += 1 / 60;
    return { near: byX(f.lights), all: byX(f.allLights) };
  };
  return { G, LT, store, atmo, draw };
}

test("a settings apply and a weather change in the hold: no tunnel lamp blinks, on any frame (#14730)", () => {
  const { G, LT, store, atmo, draw } = heldRace();
  atmo.applyRaceSettings();
  assert.equal(G.frame.floodHold, true);
  assert.ok(LT.perChunkLights > 0 && LT.lampFlicker > 0, "the shipped dusk look: per-chunk lamps, with flicker");
  const check = (why) => {
    const primed = G.frame.lampPrime, { near: lit, all } = draw();
    assert.equal(lit.size, 10, why);
    for (const [x, c] of lit) {
      assert.ok(Math.min(...c) > 0, `${why}: lamp ${x} is lit`);
      // the flicker hash is a double on first use, a float32 after: 1e-6 of the level
      if (primed) all.get(x).forEach((v, k) => assert.ok(Math.abs(v / c[k] - 1) < 1e-6, `${why}: lamp ${x}, primed ${all.get(x)} vs ${c}`)); else assert.ok(Math.min(...all.get(x)) > 0, `${why}: lamp ${x} per chunk`);
    }
    for (const [x, c] of all) if (!lit.has(x)) assert.deepEqual(c, [0, 0, 0], `${why}: mast ${x} is dark`);
    if (primed) assert.ok(all.size > lit.size, `${why}: the full set was primed`);
  };
  const frames = (n, why) => { for (let i = 0; i < n; i++) check(`${why}, frame ${i}`); };
  frames(30, "race start");
  store.set("poolEnergy", 0.8); atmo.applyRaceSettings();   // a rebuild knob: both lamp sets are new arrays
  assert.equal(G.frame.lampPrime, true);
  frames(30, "settings apply");
  G.raceWeather = "rain"; atmo.applyRaceSettings(true);     // the live change: a blend, the rebuild knobs at its end
  assert.equal(G.frame.lampPrime, true);
  frames(1600, "weather change");
  assert.equal(atmo.wxBlend(), null, "the blend ran out");
});

// #16450 m3: ten circuits have the pits on the left (pit.side -1); pit-canopy-cull.test.mjs covers the right-hand ones.
test("Interlagos, pits on the left: every canopy lamp within 28 m of a car in the lane is lit at 24 and 16 slots", () => {
  const env = buildContext(), T = env.Tracks;
  const track = env.release(T.build(T.LIST.find((d) => d.id === "interlagos"), { night: true }));
  env.trim(0);
  assert.equal(track.pit.side, -1);
  const clock = { ms: 1000 }, TL = {}, ctx = load(TL, clock, {}, true);
  loadJs(ctx, "js/core/log.js", { tail: "\n;globalThis.Log = Log;" });
  ctx.Tracks = { sample: (...a) => env.sandbox.TrackSpline.sample(...a) };
  const lit = vm.createContext({ console, Math, Log: ctx.Log, Tracks: ctx.Tracks });
  for (const [f, n] of [["js/lighting/knobs.js", "LightKnobs"], ["js/lighting/track-lights.js", "TrackLights"]]) loadJs(lit, f, { tail: `\n;globalThis.${n} = ${n};` });
  Object.assign(ctx.LightKnobs.LT, lit.LightKnobs.LT, { lampFlicker: 0, lampWarmup: 0, tailLightEmit: 1 });
  track._lights = lit.TrackLights.buildTrackLights(track);
  const canopy = track.lampPosts.filter((p) => p.pit && !p.entry), smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
  assert.equal(canopy.length, 6);
  for (const [slots, mobile] of [[48, true], [16, false]]) for (const box of track.pit.row.boxes) {
    env.sandbox.TrackSpline.sample(track, box.s, smp);
    const lat = track.pit.side * (smp.hw + (track.pit.off.corrOut + track.pit.off.workOut) / 2);
    const eye = [smp.p[0] + smp.r[0] * lat, smp.p[1] + 1.6, smp.p[2] + smp.r[2] * lat], frame = { perChunkLights: 0, time: clock.ms / 1000 };
    const cars = [{ s: box.s, x: 0, brakeHeat: 0 }];   // traffic ahead: tail lights take slots too
    for (let i = 1; i < 8; i++) cars.push({ s: (box.s + i * 14) % track.total, x: i % 2 ? 2 : -2, brakeHeat: 0.2 });
    ctx.LightBudget.setSlots(slots); ctx.FrameLights.release(); clock.ms += 1000;
    ctx.FrameLights.setFrameLights(frame, track, cars, eye, 0.26, [smp.t[0], 0, smp.t[2]], mobile, null);
    ctx.FrameLights.appendCarTailLights(frame, track, cars, cars[0], mobile);
    const on = new Set(); for (let i = 0; i < frame.lights.length; i += 15) on.add(`${frame.lights[i]},${frame.lights[i + 2]}`);
    const close = canopy.filter((p) => Math.hypot(eye[0] - p.x, eye[1] - p.y, eye[2] - p.z) <= 28);
    assert.ok(close.length > 0);
    assert.equal(close.filter((p) => !on.has(`${p.x},${p.z}`)).length, 0, `${mobile ? 24 : slots} slots, s ${box.s.toFixed(0)}: dark canopy lamps of ${close.length}`);
  }
});
