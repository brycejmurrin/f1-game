/* XR cockpit HUD texture mapping, XR-only activation, vignette curve, default-off toggle. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function fakeCanvas() {
  const ctx2d = {
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    clearRect() {},
    fillRect() {},
    fillText() {},
    createRadialGradient() { return { addColorStop() {} }; },
  };
  return { width: 0, height: 0, getContext() { return ctx2d; } };
}

function bootHud(lsSeed, opts) {
  const ls = makeStorage(lsSeed || {});
  const withCanvas = !!(opts && opts.canvas);
  const ctx = vm.createContext({
    console, Math, Float32Array, performance: { now: () => 1000 },
    localStorage: ls,
    document: withCanvas ? { createElement: () => fakeCanvas() } : undefined,
  });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/xr/xr-plan.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-plan.js") });
  vm.runInContext(read("js/xr/xr-rig.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-rig.js") });
  vm.runInContext(read("js/xr/xr-opts.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-opts.js") });
  vm.runInContext(read("js/xr/xr-hud.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-hud.js") });
  ctx.XrBoot = { comfort: () => false };
  ctx.AppearanceOpts = { units: () => "kmh" };
  return { ctx, ls };
}

test("HUD texture data mapping: gear, speed, position, lap delta, ERS", () => {
  const { ctx } = bootHud();
  const row = ctx.XrHud.mapHud({
    gear: 6,
    speedKph: 287.4,
    units: "kmh",
    rank: 3,
    field: 20,
    energy: 0.62,
    lapDelta: -0.184,
  });
  assert.equal(row.gear, "6");
  assert.equal(row.speed, 287);
  assert.equal(row.unit, "KPH");
  assert.equal(row.pos, "3/20");
  assert.equal(row.delta, "-0.184");
  assert.equal(row.deltaSign, "fast");
  assert.equal(row.ersPct, 62);

  const mph = ctx.XrHud.mapHud({ gear: 0, speedKph: 160.9344, units: "mph", retired: true, energy: 1.4, lapDelta: 0.2 });
  assert.equal(mph.gear, "N");
  assert.equal(mph.speed, 100);
  assert.equal(mph.unit, "MPH");
  assert.equal(mph.pos, "DNF");
  assert.equal(mph.delta, "+0.200");
  assert.equal(mph.deltaSign, "slow");
  assert.equal(mph.ers, 1);

  const empty = ctx.XrHud.mapHud({});
  assert.equal(empty.delta, "—");
  assert.equal(empty.pos, "—");
});

test("XR-only activation: drawCockpit is a no-op unless presenting", () => {
  const { ctx } = bootHud();
  const draws = [];
  const gfx = {
    createTexMesh() { draws.push("mesh"); return { id: "m" }; },
    createTexture() { draws.push("tex"); return { id: "t" }; },
    drawDecal() { draws.push("decal"); },
  };
  ctx.XrBoot = { comfort: () => false };
  assert.equal(ctx.XrHud.presenting(), false);
  assert.equal(ctx.XrHud.drawCockpit(gfx, { gear: 4, speed: 40 }, ctx.M4.ident(), ctx.M4.ident(), 0.016, { cars: [{}, {}] }), false);
  assert.deepEqual(draws, []);

  ctx.XrBoot = { comfort: () => true };
  assert.equal(ctx.XrHud.presenting(), true);
  // No canvas in this VM: GPU setup fails closed, still no throw, still XR-gated.
  assert.equal(ctx.XrHud.drawCockpit(gfx, { gear: 4, speed: 40 }, ctx.M4.ident(), ctx.M4.ident(), 0.016, { cars: [{}, {}] }), false);
});

test("XR presenting draws wheel and dash HUD on the cockpit, vignette head-locked", () => {
  const { ctx } = bootHud({}, { canvas: true });
  const draws = [];
  const gfx = {
    createTexMesh(m) { return { z: m.pos[2], nz: m.nrm[2] }; },
    createTexture() { return { id: "t" }; },
    drawDecal(mesh, mat) { draws.push({ mesh, x: mat[12], y: mat[13], z: mat[14] }); },
  };
  // Head 1.2 m up, 3 m along +X: view = inverse of that translation.
  const view = ctx.M4.ident(); view[12] = -3; view[13] = -1.2;
  ctx.XrBoot = { comfort: () => true, headView: () => view };
  ctx.XROpts._test.setComfortVignette(true);
  const ident = ctx.M4.ident();
  assert.equal(ctx.XrHud.drawCockpit(gfx, { gear: 4, speed: 40, yawRateCur: 1.2 }, ident, ident, 0.016, { cars: [{}, {}] }), true);
  const lay = ctx.XrHud._test.cockpitLayout();
  const dash = ctx.XrHud._test.dashOffset(lay);
  assert.ok(dash.y > 0.6, "dash HUD sits on the bulkhead, not the tub floor");
  assert.ok(draws.find((d) => Math.abs(d.y - dash.y) < 1e-6 && Math.abs(d.z - dash.z) < 1e-6), "dash decal uses cockpit dash offset");
  const vig = draws.find((d) => d.mesh.nz === 1);
  assert.ok(vig, "vignette drawn while braking/yawing with the toggle ON");
  assert.ok(vig.mesh.z < 0, "vignette quad sits ahead of the eye (view looks down -Z)");
  assert.ok(Math.abs(vig.x - 3) < 1e-5 && Math.abs(vig.y - 1.2) < 1e-5 && Math.abs(vig.z) < 1e-5, "vignette rides the head pose, not the car");
  assert.equal(draws.length, 3, "wheel + dash + vignette");
});

test("no wheel matrix (car-studio model, wheel NONE): dash plate only; no head pose: no vignette", () => {
  const { ctx } = bootHud({}, { canvas: true });
  const draws = [];
  const gfx = {
    createTexMesh(m) { return { z: m.pos[2], nz: m.nrm[2] }; },
    createTexture() { return { id: "t" }; },
    drawDecal(mesh) { draws.push(mesh); },
  };
  ctx.XrBoot = { comfort: () => true, headView: () => null };
  ctx.XROpts._test.setComfortVignette(true);
  assert.equal(ctx.XrHud.drawCockpit(gfx, { gear: 4, speed: 40, yawRateCur: 1.2 }, ctx.M4.ident(), null, 0.016, { cars: [{}, {}] }), true);
  assert.equal(draws.length, 1, "dash plate only");
  assert.equal(draws[0].z, 0, "the dash mesh, not the wheel (-0.036) or vignette quad");
});

// The game's own gate: drawCockpitRigHud (js/car/car-draw.js) calls drawCockpit only while XrBoot.comfort(), so
// nothing inside drawCockpit runs on a flat frame. Exercise that function, not a direct flat-frame call (#14809).
test("leaving XR at speed and returning slower draws no vignette on the first frame back", () => {
  const { ctx } = bootHud({}, { canvas: true });
  let presenting = true, now = 1000;
  const draws = [];
  ctx.performance = { now: () => now };
  ctx.XrBoot = { comfort: () => presenting, headView: () => ctx.M4.ident() };
  ctx.XROpts._test.setComfortVignette(true);
  ctx.V = { gfx: { createTexMesh: (m) => ({ nz: m.nrm[2] }), createTexture: () => ({}), drawDecal: (mesh) => draws.push(mesh) } };
  ctx.G = { cars: [{}, {}] };
  vm.runInContext("var _rigWhl = false, _rigB = null; function drawCockpitRig() {}\n" + fnSource(read("js/car/car-draw.js"), "function drawCockpitRigHud("), ctx, { filename: absSrc("js/car/car-draw.js") });
  const DT = 1 / 72;
  const frame = (speed, ms = 1000 * DT) => {
    now += ms; draws.length = 0;
    ctx.drawCockpitRigHud({ gear: 4, speed, yawRateCur: 0 }, ctx.M4.ident(), DT, null);
    return draws.some((m) => m.nz === 1);
  };
  frame(80);
  assert.equal(frame(79.7), true, "braking in VR draws the vignette");
  frame(80);
  presenting = false;
  for (let v = 80; v > 10; v -= 1) frame(v);   // flat frames while the car slows
  presenting = true;
  assert.equal(frame(10), false, "first frame back: the speed from before the exit is not a braking force");
  assert.equal(frame(9.7), true, "the next braking frame counts again");
  // Leaving from a camera with no cockpit rig: no flat frame reaches the HUD at all.
  frame(80);
  assert.equal(frame(10, 5000), false, "a gap with no rig frames drops the history too");
});

test("vignette intensity curve grows with deceleration and yaw, zero when off", () => {
  const { ctx } = bootHud();
  const v = ctx.XrHud.vignetteIntensity;
  assert.equal(v({ on: false, decel: 18, yawRate: 1.2 }), 0);
  assert.equal(v({ on: true, decel: 0, yawRate: 0 }), 0);
  const brake = v({ on: true, decel: 9, yawRate: 0 });
  const brakeHard = v({ on: true, decel: 18, yawRate: 0 });
  const yaw = v({ on: true, decel: 0, yawRate: 0.6 });
  const both = v({ on: true, decel: 18, yawRate: 1.2 });
  assert.ok(brake > 0 && brake < brakeHard, "harder braking raises intensity");
  assert.ok(yaw > 0, "yaw alone raises intensity");
  assert.ok(both > brakeHard && both > yaw, "combined braking and yaw is stronger");
  assert.ok(both <= ctx.XrHud._test.VIG_MAX);
  assert.equal(v({ on: true, decel: 40, yawRate: 4 }), ctx.XrHud._test.VIG_MAX);
  assert.equal(v({ on: true, decel: -5, yawRate: -0.3 }), v({ on: true, decel: 0, yawRate: 0.3 }), "accel is ignored; yaw is absolute");
});

test("comfort vignette toggle defaults off", () => {
  const { ctx, ls } = bootHud();
  assert.equal(ctx.XROpts.comfortVignette(), false);
  assert.equal(ctx.XrHud.vignetteOn(), false);
  ctx.XROpts._test.setComfortVignette(true);
  assert.equal(ls.getItem("apex26.xrComfortVignette"), "1");
  assert.equal(ctx.XrHud.vignetteOn(), true);
});

test("xr-hud.js is LAZY_XR and draws with drawDecal, not XR layers", () => {
  const src = read("js/xr/xr-hud.js");
  assert.equal(src.includes("drawDecal"), true);
  assert.equal(src.includes("XRQuadLayer"), false);
  assert.equal(read("tools/manifest.cjs").includes("js/xr/xr-hud.js"), true);
});
