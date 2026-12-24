// frame-lights-always-on — SUNSET → NIGHT flood hold (#14647): while the floodlights
// wait for the switch-on, exactly the always-on lamps burn, and no mast does.
//
// Run: node --test tests/unit/frame-lights-always-on.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const lamp = (x) => [x, 8, 0, 2, 1.8, 1.4, 24, 0, -1, 0, -1, 0, 0, 0, 1];
const ALWAYS = [...lamp(10), ...lamp(20)];
const FULL = [...lamp(0), ...ALWAYS, ...lamp(30)];

function load(TrackLights, clock = { ms: 1000 }, lt = {}) {
  const ctx = vm.createContext({
    performance: { now: () => clock.ms },
    LightKnobs: { LT: { lampWarmup: 0, lampFlicker: 0, lampLevel: 1, alwaysLampFloor: 0, ...lt } },
    PerfGov: { tier: () => 0 }, TrackLights,
  });
  for (const [f, n] of [["js/render/shared/light-budget.js", "LightBudget"], ["js/lighting/frame-lights.js", "FrameLights"]])
    vm.runInContext(readFileSync(absSrc(f), "utf8") + `\n;globalThis.${n} = ${n};`, ctx, { filename: absSrc(f) });
  return ctx.FrameLights;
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

test("after the release the frame matches a session that was never held", () => {
  const run = (held) => {
    const clock = { ms: 1000 }, FL = load({ buildTrackLights: () => ALWAYS.slice() }, clock, WARM);
    const frame = { floodHold: true, perChunkLights: 0.3 }, track = { _lights: FULL.slice(), hasAlwaysLamps: true };
    for (let i = 0; i < 300; i++, clock.ms += 1000 / 60) if (held) step(FL, frame, track);
    frame.floodHold = false;
    const out = [];
    for (let i = 0; i < 600; i++, clock.ms += 1000 / 60) {
      const bake = step(FL, frame, track);
      if (i % 60 === 0) out.push({ bake, lights: Array.from(frame.lights), all: Array.from(frame.allLights), lum: Array.from(frame.lampLum) });
    }
    return out;
  };
  assert.deepEqual(run(true), run(false));
});
