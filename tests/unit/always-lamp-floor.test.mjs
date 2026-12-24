// always-lamp-floor — day lampLevel 0 must not crush always-on tunnel lamps.
//
// frame-lights.js applies max(scale, alwaysLampFloor) only when srcSet is the
// always-on baked list (game.js hasAlwaysLamps path). Street masts use the main
// set without srcSet and stay at lampLevel 0.
//
// Run: node --test tests/unit/always-lamp-floor.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function load(lt, clock = { ms: 1000 }) {
  const ctx = {
    performance: { now: () => clock.ms },
    Math, Float32Array, Uint32Array, Array, Object,
    LightKnobs: { LT: { lampWarmup: 0, lampFlicker: 0, ...lt } },
    PerfGov: { tier: () => 0 },
  };
  vm.createContext(ctx);
  vm.runInContext(read("js/render/shared/light-budget.js") + "\n;globalThis.LightBudget = LightBudget;", ctx, { filename: absSrc("js/render/shared/light-budget.js") });
  vm.runInContext(read("js/lighting/frame-lights.js") + "\n;globalThis.FrameLights = FrameLights;", ctx, { filename: absSrc("js/lighting/frame-lights.js") });
  return ctx.FrameLights;
}

const oneLamp = [0, 8, 0, 2, 1.8, 1.4, 24, 0, -1, 0, -1, 0, 0, 0, 1];

test("always-on srcSet uses alwaysLampFloor when lampLevel is 0", () => {
  const FL = load({ lampLevel: 0, alwaysLampFloor: 0.13 });
  const always = oneLamp.slice();
  const track = { _lights: always, _alwaysLights: always };
  const frame = {};
  FL.setFrameLights(frame, track, [], [0, 1.2, 0], 0, [0, 0, 1], 0, always);
  assert.equal(frame.lights[3], 2 * 0.13);
  assert.equal(frame.lights[4], 1.8 * 0.13);
});

test("main lamp set ignores alwaysLampFloor at day lampLevel 0", () => {
  const FL = load({ lampLevel: 0, alwaysLampFloor: 0.13 });
  const track = { _lights: oneLamp.slice() };
  const frame = {};
  FL.setFrameLights(frame, track, [], [0, 1.2, 0], 0, [0, 0, 1], 0);
  assert.equal(frame.lights[3], 0);
});

test("night always-on keeps lampLevel when above floor", () => {
  const FL = load({ lampLevel: 0.26, alwaysLampFloor: 0 });
  const always = oneLamp.slice();
  const track = { _lights: always, _alwaysLights: always };
  const frame = {};
  FL.setFrameLights(frame, track, [], [0, 1.2, 0], 0.26, [0, 0, 1], 0, always);
  assert.equal(frame.lights[3], 2 * 0.26);
});

test("day frames with always-on lamps still let the day-to-night switch-on warm up (#11164 m3)", () => {
  const clock = { ms: 1000 };
  const FL = load({ lampLevel: 1, alwaysLampFloor: 0.13, lampWarmup: 1, lampWarmupDim: 0.3 }, clock);
  const always = oneLamp.slice(), mast = [40, ...oneLamp.slice(1)];   // the tunnel lamp itself stays warm (#14720)
  const track = { _lights: [...mast, ...always], _alwaysLights: always };
  const frame = {};
  for (let i = 0; i < 600; i++, clock.ms += 1000 / 60)   // 10 s of day: only the tunnel set
    FL.setFrameLights(frame, track, [], [0, 1.2, 0], 1, [0, 0, 1], 0, always);
  FL.setFrameLights(frame, track, [], [0, 1.2, 0], 1, [0, 0, 1], 0);   // night: the floods switch on
  assert.equal(frame.lights[0], 40, "record 0 is the mast");
  const first = frame.lights[3];
  for (let i = 0; i < 900; i++) {   // 15 s on: past the 8 s ramp
    clock.ms += 1000 / 60;
    FL.setFrameLights(frame, track, [], [0, 1.2, 0], 1, [0, 0, 1], 0);
  }
  const settled = frame.lights[3];
  assert.ok(settled > 0, `floods lit (${settled})`);
  assert.ok(first < settled * 0.9, `the switch-on frame runs dim, then ramps (${first} -> ${settled})`);
});
