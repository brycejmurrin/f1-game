/* XR cockpit HUD texture mapping, XR-only activation, vignette curve, default-off toggle. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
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
    console, Math, Float32Array,
    localStorage: ls,
    document: withCanvas ? { createElement: () => fakeCanvas() } : undefined,
  });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/xr/xr-plan.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/xr/xr-plan.js") });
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

test("XR presenting draws wheel and dash HUD on the cockpit, vignette at the eye", () => {
  const { ctx } = bootHud({}, { canvas: true });
  const mats = [];
  const gfx = {
    createTexMesh() { return { id: "m" }; },
    createTexture() { return { id: "t" }; },
    drawDecal(_mesh, mat) { mats.push({ y: mat[13], z: mat[14] }); },
  };
  ctx.XrBoot = { comfort: () => true };
  ctx.XROpts._test.setComfortVignette(true);
  const ident = ctx.M4.ident();
  assert.equal(ctx.XrHud.drawCockpit(gfx, { gear: 4, speed: 40, yawRateCur: 1.2 }, ident, ident, 0.016, { cars: [{}, {}] }), true);
  assert.ok(mats.length >= 2, "wheel + dash HUD");
  const lay = ctx.XrHud._test.cockpitLayout();
  const dash = ctx.XrHud._test.dashOffset(lay);
  const vig = ctx.XrHud._test.vigOffset(lay);
  assert.ok(dash.y > 0.6, "dash HUD sits on the bulkhead, not the tub floor");
  assert.ok(vig.y > 0.7, "vignette sits at eye height");
  const dashDraw = mats.find((m) => Math.abs(m.y - dash.y) < 1e-6 && Math.abs(m.z - dash.z) < 1e-6);
  const vigDraw = mats.find((m) => Math.abs(m.y - vig.y) < 1e-6 && Math.abs(m.z - vig.z) < 1e-6);
  assert.ok(dashDraw, "dash decal uses cockpit dash offset");
  assert.ok(vigDraw, "vignette decal uses eye offset");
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
