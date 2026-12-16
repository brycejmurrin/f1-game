/* field-lod — the rival-car distance LOD (js/car/field-lod.js) and the three
 * consumers that take its cuts on every backend:
 *   - the TABLE: which parts a rival draws at a camera distance (lite past 50 m
 *     keeps fixed disc/caliper + compound stripe, drops spin discs; far past
 *     120 m is rotating wheels only; MOVING flaps within 80 m; exhaust flame
 *     within 60 m), the player never reduced, and apex26.fieldLod = 0 returning
 *     every legacy gate;
 *   - the FLAP SET: past 80 m (and at rest anywhere) the REAL game.js
 *     drawAeroFlaps draws the whole moveable set as ONE static CarMesh mesh at
 *     the nearer rest pose — the same surfaces the per-element path draws —
 *     instead of nothing (a far rival's rear wing was its main plane only);
 *   - the SHADOW gate (js/render/shared/shadow-pass.js, driven for real): a
 *     rival pushed with cast=false keeps its blob but is never a sun-map
 *     caster; an omitted flag (the fieldLod=0 path) still casts; and game.js
 *     pushes the caster AFTER the side-frustum test under FieldLod;
 *   - the MIRROR cap (js/render/shared/mirror-pass.js, driven for real): the
 *     nearest 6 rivals, nothing outside the mirror's cone, every car with the
 *     LOD off;
 *   - the WARM: TLX compiles the flame / ERS lit variants during the lights
 *     (their material keys equal the ones game.js draws with), and
 *     warmCarAssets builds the :sh caster, up to mirrorCap() whole-car meshes,
 *     the field wheels and the flame quad (skipped when headless).
 * No browser (~0.1 s). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

function loadLod(stored) {
  const ctx = vm.createContext({ Math, Object, Infinity });
  vm.runInContext(read("js/car/field-lod.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/car/field-lod.js") });
  if (stored !== undefined) ctx.FieldLod.init({ get: (k, d) => (k === "fieldLod" ? stored : d) });
  return ctx;
}
const at = (m) => m * m;

// Execute the real render loop through its pose-preparation boundary. Track
// projection is counted: an invisible world car must never reach that work.
function carPoseRig() {
  const render = symbolSource("function render(dt)");
  const start = render.indexOf("for (const c of cars)", render.indexOf("const _fxCullR2"));
  const end = render.indexOf("let bankC;", start);
  const headingStart = render.indexOf("let _camFwdX");
  const headingEnd = render.indexOf("const paint = carPaintMat", headingStart);
  assert.ok(headingStart >= 0 && headingEnd > headingStart && headingEnd < start, "camera heading is prepared before the car loop");
  const heading = render.slice(headingStart, headingEnd);
  assert.ok(start > 0 && end > start, "render car-pose boundary exists");
  const projected = [], prepared = [];
  const ctx = vm.createContext({
    Math, cars: [], player: { s: 100 }, track: { total: 5000 },
    state: "race", dbgCam: null, renderAlpha: 1,
    camEye: [0, 1, 0], camTgt: [0, 1, 10],
    _mProj: { 0: 1, 5: 1.5, 8: 0, 9: 0 },
    _plOk: false, _plCS: 100, _plCX: 0,
    _rp: {}, _pa: {},
    lerpS: (prev, cur, alpha) => prev === undefined ? cur : prev + (cur - prev) * alpha,
    trackFrom: (x, z, s) => { projected.push({ x, z, s }); return { s, x }; },
    loadingScreen: { active: () => false }, photoStudio: null,
    prepared,
  });
  vm.runInContext([symbolSource("function renderPosOf(c)"), symbolSource("function outsideFieldRange(c, dx, dz)"), symbolSource("function playerAnchor(c)")].join("\n"), ctx, { filename: absSrc("js/game.js") });
  const run = vm.runInContext(`(function () { ${heading} ${render.slice(start, end)}
    prepared.push({ car: c, x: rp.x, z: rp.z, world: rp.world, cS, cX }); } })`, ctx, { filename: absSrc("js/game.js") });
  return { ctx, projected, prepared, run };
}

test("behind-eye world rivals skip road projection, including interpolated and remote poses", () => {
  const r = carPoseRig();
  r.ctx.renderAlpha = 0.5;
  const car = (id, pose) => ({ id, s: 100, x: 0, speed: 40, ...pose });
  r.ctx.cars = [
    car("behind", { px: 0, pz: -7 }),
    car("remote-behind", { human: true, px: 2, pz: -20 }),
    car("interpolated-behind", { px: 0, pz: 10, rPrevPx: 0, rPrevPz: -24 }),
    car("grace-boundary", { px: 0, pz: -6 }),
    car("alongside", { px: 40, pz: 0 }),
    car("interpolated-ahead", { px: 0, pz: -20, rPrevPx: 0, rPrevPz: 30 }),
    car("no-world", {}),
    car("player", { isPlayer: true, px: 0, pz: -30 }),
  ];
  r.run();
  assert.deepEqual(r.prepared.map(p => p.car.id),
    ["grace-boundary", "alongside", "interpolated-ahead", "no-world", "player"]);
  assert.equal(r.projected.length, 4, "three culled world cars do not project; the arc-only fallback does not need projection");
  const interpolated = r.prepared.find(p => p.car.id === "interpolated-ahead");
  assert.equal(interpolated.z, 5, "the visible pose uses interpolation rather than the latest physics position");
  assert.equal(r.prepared.find(p => p.car.id === "no-world").world, false, "arc-only cars retain the later sampled cull");
});

test("the early car gate follows the current camera and preserves player, menu and distance guards", () => {
  const r = carPoseRig();
  r.ctx.camEye = [10, 2, 20]; r.ctx.camTgt = [0, 2, 20];
  r.ctx.cars = [
    { id: "behind-x", s: 100, px: 17, pz: 20 },
    { id: "boundary-x", s: 100, px: 16, pz: 20 },
    { id: "ahead-x", s: 100, px: 0, pz: 20 },
    { id: "far-arc", s: 800, px: -600, pz: 20 },
    { id: "upper-deck", s: 2519, px: -51, pz: 24 },
    { id: "player", isPlayer: true, s: 100, px: 50, pz: 20 },
  ];
  r.ctx._plOk = true;
  r.run();
  assert.deepEqual(r.prepared.map(p => p.car.id), ["boundary-x", "ahead-x", "upper-deck", "player"]);
  assert.equal(r.projected.length, 3, "the player still reuses the frame anchor");
  r.ctx.dbgCam = {}; r.projected.length = r.prepared.length = 0;
  r.run();
  assert.ok(r.prepared.some(p => p.car.id === "far-arc"), "camera overrides still bypass the player-arc distance gate");
  r.ctx.state = "menu"; r.projected.length = r.prepared.length = 0;
  r.run();
  assert.equal(r.projected.length, 0, "an inactive menu never projects the old grid");
  assert.equal(r.prepared.length, 0);
});

test("wide overhead view keeps a visible rival behind the eye's horizontal heading", () => {
  const r = carPoseRig();
  // Stationary overhead rig, on a flat straight, with the supported +35° FOV.
  r.ctx.camEye = [0, 34, -9]; r.ctx.camTgt = [0, 0, 8];
  const halfFov = 81 * Math.PI / 360;
  r.ctx._mProj = { 0: 1 / Math.tan(halfFov), 5: 1 / Math.tan(halfFov), 8: 0, 9: 0 };
  r.ctx.cars = [{ id: "rival", s: 84, px: 0, pz: -16 }];
  const aimPitch = Math.atan2(34, 17), rivalPitch = Math.atan2(34, -7);
  assert.ok(rivalPitch - aimPitch < halfFov, "the rival is inside the actual vertical FOV");
  r.run();
  assert.equal(r.prepared.length, 1);
});

test("FieldLod.T and the car-draw cuts equal LodLadder.car and the old literals", () => {
  const OLD = [50, 80, 60, 120, 250, 50, 6];
  const { FieldLod: alone } = loadLod();
  const row = (L) => [L.T.WHEEL_EXTRAS_M, L.T.FLAPS_M, L.T.FLAME_M, L.T.NO_DECAL_M, L.T.FAR_BODY_M, L.T.SHADOW_CAST_M, L.T.MIRROR_CARS];
  assert.deepEqual(row(alone), OLD, "no ladder in the realm: the old literals");
  assert.equal(alone.T.LEGACY_FLAPS_M, 150);
  assert.equal(alone.m2("flame"), 60 * 60);
  assert.equal(alone.m2("decal"), 120 * 120);
  assert.equal(alone.m2("ring"), 40 * 40);
  assert.equal(alone.m2("flare"), 240 * 240);
  const ctx = vm.createContext({ Math, Object, Infinity });
  vm.runInContext(read("js/perf/quality-preset.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/quality-preset.js") });
  vm.runInContext(read("js/car/field-lod.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/car/field-lod.js") });
  const car = ctx.GfxQuality.LodLadder.car;
  const derived = ctx.FieldLod;
  assert.deepEqual(row(derived), OLD, "sourced from the ladder, still the old literals");
  assert.equal(derived.T.WHEEL_EXTRAS_M, car.wheel);
  assert.equal(derived.T.FLAPS_M, car.flaps);
  assert.equal(derived.T.FLAME_M, car.flame);
  assert.equal(derived.T.NO_DECAL_M, car.decal);
  assert.equal(derived.T.FAR_BODY_M, car.far);
  assert.equal(derived.T.SHADOW_CAST_M, car.shadow);
  assert.equal(derived.T.MIRROR_CARS, car.mirror);
  assert.equal(derived.m2("flame"), car.flame * car.flame);
  assert.equal(derived.m2("decal"), car.decal * car.decal);
  assert.equal(derived.m2("ring"), car.ring * car.ring);
  assert.equal(derived.m2("flare"), car.flare * car.flare);
  const { Parts } = loadParts();
  const rows = [
    ["spin_disc", "decal", 120],
    ["compound", "flame", 60],
    ["brake_ring", "ring", 40],
    ["brake_flare", "flare", 240],
  ];
  for (const [id, drop, metres] of rows) {
    assert.equal(Parts.LOD[id].id, id);
    assert.equal(Parts.LOD[id].lodDrop, drop, id);
    assert.equal(car[drop], metres, id + " lodDrop is the old literal");
    assert.ok(Object.isFrozen(Parts.LOD[id]));
  }
  // The wheel drop table moved with drawPlayerWheels into CarWheels.createRaceWheels (#9284 m3).
  const cd = read("js/car/car-draw.js") + read("js/car/car-wheels.js");
  assert.match(cd, /Parts\.LOD\[id\]\.lodDrop[\s\S]*drop\("compound", "flame"\)[\s\S]*drop\("brake_flare", "flare"\)/);
  assert.equal(/camD2 < 60 \* 60|camD2 < 120 \* 120|40 \* 40|240 \* 240/.test(cd), false);
});

test("the table: a rival's cuts by camera distance; the player is never reduced", () => {
  const { FieldLod: L } = loadLod();
  assert.ok(Object.isFrozen(L.T), "one frozen thresholds table");
  assert.deepEqual([L.T.WHEEL_EXTRAS_M, L.T.FLAPS_M, L.T.FLAME_M, L.T.NO_DECAL_M, L.T.SHADOW_CAST_M, L.T.MIRROR_CARS],
    [50, 80, 60, 120, 50, 6]);
  const row = (m) => [L.tier(at(m)), L.wheelsLite(at(m)), at(m) < at(L.flapsM()), L.flame(at(m)), L.castsShadow(at(m)), L.farBody(at(m))];
  assert.deepEqual(row(30), [0, false, true, true, true, false], "30 m: everything (the near look unchanged)");
  assert.deepEqual(row(55), [1, true, true, true, false, false], "55 m lite: spin disc off, no map caster");
  assert.deepEqual(row(70), [1, true, true, false, false, false], "70 m: flaps yes, flame no");
  assert.deepEqual(row(100), [1, true, false, false, false, false], "100 m: flap set STATIC");
  assert.deepEqual(row(130), [2, true, false, false, false, false], "130 m: no decal, shared body");
  assert.deepEqual(row(260), [2, true, false, false, false, true], "260 m: the decimated silhouette");
  assert.equal(L.d2([3, 4, 0], [0, 0, 0], false), 25);
  assert.equal(L.d2([300, 0, 0], [0, 0, 0], true), 0, "the player is always at distance 0");
});

// The REAL wheel draw (CarWheels.createRaceWheels through CarDraw, tests/helpers/car-draw-vm.mjs) for one rival
// at `m` metres straight ahead of the camera: the kinds of the meshes it submits. The car's tier is judged
// first, as game.js's per-car loop does before drawPlayerWheels.
function wheelKinds(v, c, m) {
  delete c._lodTier;
  v.ctx.FieldLod.tier(at(m), undefined, c);
  const base = new Float32Array(16);
  base[0] = base[5] = base[10] = base[15] = 1; base[13] = 1; base[14] = m;
  v.rec.draws.length = 0;
  v.carDraw.drawPlayerWheels(c, base, 0.016, {});
  const kinds = v.rec.draws.map((d) => d.kind || d.carMesh);
  return { tier: c._lodTier, fixed: kinds.filter((k) => k === "wheelFixed").length,
    compound: kinds.filter((k) => k === "getCompoundRing").length, spin: kinds.filter((k) => k === "getSpinDisc").length };
}
function wheelRival(v) {
  const c = v.field((_c, i) => 1000 - i).find((x) => !x.isPlayer);
  c.tyre = { colour: [1, 0, 0] };
  return c;
}

test("lite LOD keeps the fixed wheel layer and compound stripe (open-rim fill past WHEEL_EXTRAS_M), the real wheel draw", () => {
  const v = carDrawVm(), c = wheelRival(v);
  assert.deepEqual(wheelKinds(v, c, 30), { tier: 0, fixed: 4, compound: 4, spin: 4 }, "30 m: everything");
  for (const m of [55, 60, 80, 100, 119]) {
    assert.deepEqual(wheelKinds(v, c, m), { tier: 1, fixed: 4, compound: 4, spin: 0 },
      m + " m lite: fixed disc/caliper + compound stay, spin disc dropped");
  }
  assert.deepEqual(wheelKinds(v, c, 130), { tier: 2, fixed: 0, compound: 0, spin: 0 }, "far tier drops fixed + compound again");
});

// #11839 A1: at 1440p the adaptive model budget (modelK2) stretches tier 0 past FLAME_M; the compound stripe
// gated on the lens alone dropped out between that and lite, then came back at lite.
test("1440p model budget: a tier-0 rival keeps its compound stripe (no pop between near and lite)", () => {
  const v = carDrawVm(), c = wheelRival(v), L = v.ctx.FieldLod;
  v.ctx.GfxQuality = { detail: () => 1, option: (k, d) => (k === "rivalLod" ? true : d), feature: (k) => k === "adaptiveModels" };
  L.init(v.G.store);
  const gov = { fpsEMA: () => 10, floorMs: () => 1000 / 60, gpuMs: () => -1, autoTier: () => false, extrasShed: () => false };
  for (let i = 0; i < 100; i++) L.updateModelBudget(50, 1440, gov);   // 5 s of spare frames at 1440p
  assert.ok(Math.abs(L.viewK2() - L.lensK2() / 2.25) < 1e-12, "the 1.5x model reach is on");
  for (const m of [65, 125, 140]) {
    const w = wheelKinds(v, c, m);
    assert.equal(w.tier, 0, m + " m is tier 0 under the 1440p budget");
    assert.equal(w.compound, 4, m + " m tier 0 keeps tyreCol (the compound stripe)");
  }
  const lite = wheelKinds(v, c, 160);
  assert.deepEqual([lite.tier, lite.compound], [1, 4], "lite keeps it too");
});

test("untiered rival (apex26.fieldLod = 0): the compound stripe takes the main view's FLAME_M gate", () => {
  const v = carDrawVm(), c = wheelRival(v);
  v.ctx.FieldLod.init({ get: (k, d) => (k === "fieldLod" ? 0 : d) });
  const kinds = (m) => {
    delete c._lodTier;
    const base = new Float32Array(16);
    base[0] = base[5] = base[10] = base[15] = 1; base[13] = 1; base[14] = m;
    v.rec.draws.length = 0;
    v.carDraw.drawPlayerWheels(c, base, 0.016, {});
    return v.rec.draws.filter((d) => d.carMesh === "getCompoundRing").length;
  };
  assert.equal(kinds(55), 4, "55 m: inside FLAME_M");
  assert.equal(kinds(65), 0, "65 m: past it (the legacy gate)");
});


test("apex26.fieldLod = 0 returns every legacy gate; unset or 1 is on", () => {
  for (const off of [0, "0", false]) {
    const { FieldLod: L } = loadLod(off);
    assert.equal(L.on, false, JSON.stringify(off));
    assert.equal(L.tier(at(500)), 0);
    assert.equal(L.farBody(at(500)), false);
    assert.equal(L.farVerdict({}, at(500)), false);
    assert.equal(L.wheelsLite(at(500)), false);
    assert.equal(L.flapsM(), 150, "the old 150 m flap gate");
    assert.equal(L.flame(at(500)), true, "the flame was ungated");
    assert.equal(L.castsShadow(at(500)), true);
    assert.equal(L.mirrorCap(), Infinity);
  }
  for (const on of [1, undefined, "1"]) assert.equal(loadLod(on === undefined ? 1 : on).FieldLod.on, true);
  assert.equal(loadLod().FieldLod.on, true, "default on");
});

test("nearest(): keeps the cap smallest, the forced index always", () => {
  const { FieldLod: L } = loadLod();
  const d = [90, 10, 50, 70, 20, 30, 80, 40, 60, 100], keep = [];
  assert.equal(L.nearest(d, d.length, 6, keep, -1), 6);
  assert.deepEqual(d.filter((_, i) => keep[i]).sort((a, b) => a - b), [10, 20, 30, 40, 50, 60]);
  assert.equal(L.nearest(d, d.length, 6, keep, 9), 6);
  assert.equal(keep[9], 1, "the PiP subject is kept even when farthest");
  assert.deepEqual(d.filter((_, i) => keep[i]).sort((a, b) => a - b), [10, 20, 30, 40, 50, 100]);
  assert.equal(L.nearest(d, 3, Infinity, keep, -1), 3, "no cap: everything");
});

// ── shadow gate ─────────────────────────────────────────────────────────────
function shadowRig() {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, carShadow: true, moonShadow: 0, lampShadow: false } };
    var PerfGov = { tier: () => 0 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/shadow-pass.js") });
  const cast = [], blobs = [];
  const noop = () => {};
  const player = { isPlayer: true, speed: 30, team: "P" };
  const G = {
    track: { propTop: 20, meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {} } },
    gfx: { shadowBegin: noop, shadowEnd: noop, castShadow: (m) => cast.push(m), castShadowChunked: noop,
      carShadowBegin: noop, carShadowEnd: noop, carShadowKeep: noop, drawShadow: (m) => blobs.push(m[12]) },
    camEye: [0, 3, -8], camTgt: [0, 0, 0], player, state: "race",
  };
  const sp = ctx.ShadowPass.create(G, { vStd: (v) => v, teamMesh: (team, car, sil) => team + (sil ? ":sh" : "") });
  const mat = (x) => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; m[12] = x; return m; };
  return { sp, cast, blobs, mat, player, run: () => sp.sunPass({ sunDir: [0.3, 0.9, 0.3], sunColor: [1, 1, 1] }, 0, false) };
}

test("shadow gate: cast=false keeps the blob but is never a sun-map caster; an omitted flag casts", () => {
  const r = shadowRig();
  r.sp.beginFrame();
  r.sp.pushCaster(r.mat(0), "P", r.player, true);
  r.sp.pushCaster(r.mat(10), "near", { team: "near" }, true);
  r.sp.pushCaster(r.mat(70), "far", { team: "far" }, false);   // inside the map's reach, beyond 50 m of the camera
  r.sp.pushCaster(r.mat(20), "legacy", { team: "legacy" });    // apex26.fieldLod=0: no flag
  r.sp.flushBlobs();
  assert.deepEqual(r.blobs, [0, 10, 70, 20], "every pushed car keeps its blob");
  r.sp.beginFrame();   // next frame's casters come from this frame's pool: re-push
  r.sp.pushCaster(r.mat(0), "P", r.player, true);
  r.sp.pushCaster(r.mat(10), "near", { team: "near" }, true);
  r.sp.pushCaster(r.mat(70), "far", { team: "far" }, false);
  r.sp.pushCaster(r.mat(20), "legacy", { team: "legacy" });
  r.run();
  assert.deepEqual(r.cast.filter((m) => typeof m === "string"), ["near:sh", "legacy:sh"], "the far rival is not rasterised into the car map (the player casts from its live matrix)");
});

test("shadow gate: the lamp map skips a non-casting rival in its key AND its cast loop", () => {
  const src = read("js/render/shared/shadow-pass.js");
  assert.equal((src.match(/!_shadowCast\[i\]/g) || []).length, 3, "sun cast loop, lamp key loop, lamp cast loop");
});

test("game.js: under FieldLod the caster is pushed AFTER the side-frustum test, gated at 50 m", () => {
  const g = read("js/game.js");
  const legacy = g.indexOf("if (!FieldLod.on) shadowPass.pushCaster(_groundMat, c.team, c);");
  const cull = g.indexOf("if (_out) continue;", legacy);
  const lod = g.indexOf("if (FieldLod.on) shadowPass.pushCaster(_groundMat, c.team, c, FieldLod.castsShadow(_lodD2, fovY));");
  assert.ok(legacy > 0 && cull > legacy && lod > cull, "legacy push before the frustum test, the LOD push after it");
  assert.match(g, /const body = carDraw\.modelBuf \? null/, "every procedural rival keeps its body mesh (no whole-car swap)");
  assert.match(g, /if \(_lod < 2\) queueCarDecals\(pt, tmpMat/, "and no decal for a rival past 120 m");
  // Past FieldLod.flapsM() the flaps go STILL (the static set), they are never skipped.
  assert.match(g, /drawAeroFlaps\(pt, aSt\.val, c\.aeroX \|\| 0, tmpMat, paint, aSt\.aero, null,\s*!c\.isPlayer && fdx \* fdx \+ fdy \* fdy \+ fdz \* fdz >= FieldLod\.flapsM\(\) \*\* 2\);/,
    "flaps gate from the table: past it `still`, the player never");
  assert.doesNotMatch(g, /\bdrawFlaps\b/, "no flag that skips the flap draw");
  assert.equal(g.split("drawAeroFlaps(pt, aSt.val").length - 1, 1, "one race call site");
  assert.match(g, /carDraw\.drawExhaustFx\(c, tmpMat, [^\n]*FieldLod\.flame\(_lodD2, fovY\)\)/, "flame gate from the table");
  const cd = read("js/car/car-wheels.js");   // drawPlayerWheels: CarWheels.createRaceWheels (#9284 m3)
  // BARE (the mirror / PiP, drawMirrorCar) is lite at any distance.
  assert.match(cd, /const lite = bare \|\| \(!c\.isPlayer && \(haveTier \? lodT >= 1 : FieldLod\.wheelsLite\(camD2, G\.lens && G\.lens\.fovY\)\)\)/);
  // Far / bare drop fixed+compound; lite (tier 1) keeps them (open-rim fill).
  assert.match(cd, /const dropFixed = bare \|\| \(!c\.isPlayer && haveTier && lodT >= 2\);/);
  // dropFixed: the rotating wheel draw, then only the far brake flare (a Particles
  // flare outside the pool, 40-240 m) before the wheel's other layers are skipped.
  assert.match(cd, /if \(dropFixed\) \{[\s\S]{0,600}?farFlare\([\s\S]{0,200}?continue;/,
    "far/bare: the rotating wheel, the far flare, then nothing else for that wheel");
});

// ── the lens and the hysteresis (2026-10-04) ───────────────────────────────
// The thresholds are reference-lens (60°) metres. A trackside / TV camera at
// FOV 18° sees a rival 130 m away as big as one 36 m away at 60°; it used to
// strip that car's livery (past 120 m) while it filled the frame.
const DEG = Math.PI / 180;

test("the LOD scales by the lens: a long lens keeps the livery, a wide one cuts sooner", () => {
  const { FieldLod: L } = loadLod();
  assert.equal(L.lensK2(60 * DEG), 1, "the reference lens is the table");
  assert.equal(L.lensK2(undefined), 1, "no fov: the plain table");
  assert.equal(L.tier(at(130)), 2, "130 m with no lens: no decal (unchanged)");
  assert.equal(L.tier(at(130), 18 * DEG), 0, "130 m at 18°: full detail — it projects like ~36 m at 60°");
  assert.equal(L.tier(at(130), 60 * DEG), 2, "130 m at 60°: the table");
  const k = Math.tan(18 * DEG / 2) / Math.tan(30 * DEG);
  assert.equal(L.tier(at(119 / k), 18 * DEG), 1, "just inside 120 reference metres at 18°: the decal stays");
  assert.equal(L.tier(at(121 / k), 18 * DEG), 2, "just past it: gone");
  assert.equal(L.tier(at(100), 90 * DEG), 2, "a 90° lens shrinks a car at 100 m below the decal cut");
  assert.ok(!L.wheelsLite(at(130), 18 * DEG) && L.wheelsLite(at(130)), "the wheel extras take the same lens");
});

// Clean-room fix 51: the shadow and flame cut-offs used raw metres, so a car at
// full detail under the trackside lens was drawn with no shadow and no flame.
test("the shadow and flame cut-offs take the same lens as the detail tier", () => {
  const { FieldLod: L } = loadLod();
  for (const m of [70, 100, 150]) {
    assert.equal(L.tier(at(m), 18 * DEG), 0, m + " m at 18°: full detail");
    assert.equal(L.castsShadow(at(m), 18 * DEG), true, m + " m at 18°: casts a shadow");
    assert.equal(L.flame(at(m), 18 * DEG), true, m + " m at 18°: keeps the flame");
    assert.equal(L.castsShadow(at(m)), false, m + " m with no lens: the table (unchanged)");
    assert.equal(L.flame(at(m)), false, m + " m with no lens: the table (unchanged)");
  }
});

test("hysteresis: a car hovering at a threshold does not flicker between tiers", () => {
  const { FieldLod: L } = loadLod();
  const c = {};
  const walk = (ms) => ms.map((m) => L.tier(at(m), undefined, c));
  // First look, then wobble ±5 m around 120 m: ±4 %, inside the ±10 % band.
  assert.deepEqual(walk([118, 122, 117, 123, 119, 121]), [1, 1, 1, 1, 1, 1], "stays with its decal on the way out");
  assert.deepEqual(walk([133, 125, 115, 110]), [2, 2, 2, 2], "out past +10 %, then held until -10 %");
  assert.deepEqual(walk([107, 112]), [1, 1], "back inside -10 %, and it holds there");
  assert.deepEqual(walk([56, 46, 44, 30]), [1, 1, 0, 0], "the 50 m boundary has its own band");
  assert.equal(c._lodTier, 0, "the last tier lives on the car");
  const LO = loadLod(0).FieldLod;
  assert.equal(LO.tier(at(400), 18 * DEG, {}), 0, "apex26.fieldLod = 0 still turns every cut off");
});

// ── the flap set ────────────────────────────────────────────────────────────
// game.js's REAL drawAeroFlaps over the REAL Car3D solve and CarMesh caches, on
// a recording gfx. The car sits yawed and lifted, so a pose error cannot hide.
let _flapM = null;   // one loadParts (the hinge solve is memoised inside it)
function flapRig() {
  const M = _flapM || (_flapM = loadParts());
  const made = [], draws = [], freed = [];
  const gfx = {
    createMesh: (d) => { const m = { id: made.length, d }; made.push(m); return m; },
    freeMesh: (m) => freed.push(m),
    draw: (mesh, mat, opts) => draws.push({ mesh, mat: Array.from(mat), opts }),
  };
  M.CarMesh.init(gfx);
  const st = { col: [0.8, 0.1, 0.1], finish: null }, calls = { resolves: 0 };
  // The helpers as CustomLiveries ships them: wingColorOf resolves the livery itself, wingColorOfLivery takes one.
  const resolveLivery = () => { calls.resolves++; return { finish: st.finish, wingFinish: st.wingFinish }; };
  const draw = new Function("wingColorOf", "wingColorOfLivery", "clamp", "resolveLivery", "Car3D", "CarMesh", "gfx", "_flapWorld", "CarMaterials",
    symbolSource("function drawAeroFlaps(") + "\nreturn drawAeroFlaps;")(
    (team) => (resolveLivery(team), st.col), () => st.col, (v, a, b) => Math.min(b, Math.max(a, v)), resolveLivery,
    M.Car3D, M.CarMesh, gfx, new Float32Array(16), M.CarMaterials);
  return { M, made, draws, freed, draw, st, calls };
}
const FLAP_TEAM = { id: "t" }, FLAP_PAINT = { paint: 1 }, FLAP_LVL = 2;
const yaw = 0.7, FLAP_MAT = new Float32Array([Math.cos(yaw), 0, -Math.sin(yaw), 0, 0, 1, 0, 0,
  Math.sin(yaw), 0, Math.cos(yaw), 0, 10, 2, -5, 1]);
// Every drawn vertex (and normal) in WORLD space, in draw order.
function world(draws) {
  const P = [], N = [];
  for (const { mesh, mat: m } of draws) {
    const p = mesh.d.pos, n = mesh.d.nrm;
    for (let i = 0; i < p.length; i += 3) {
      P.push(m[0] * p[i] + m[4] * p[i + 1] + m[8] * p[i + 2] + m[12],
             m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13],
             m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14]);
      N.push(m[0] * n[i] + m[4] * n[i + 1] + m[8] * n[i + 2],
             m[1] * n[i] + m[5] * n[i + 1] + m[9] * n[i + 2],
             m[2] * n[i] + m[6] * n[i + 1] + m[10] * n[i + 2]);
    }
  }
  return { P, N };
}
const maxDiff = (a, b) => { assert.equal(a.length, b.length, "vertex count"); let d = 0; for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i])); return d; };

// The straight-mode TE strip (CarMesh.drawAeroEdge) is a separate overlay on
// existing emissive opts, not a flap element. LOD still merges the flaps.
const flapDraws = (r) => r.draws.filter((d) => d.opts === FLAP_PAINT);
const edgeDraws = (r) => r.draws.filter((d) => d.opts !== FLAP_PAINT);

test("drawAeroFlaps: moving = one draw per element; `still` or at rest = ONE draw of the whole set", () => {
  const r = flapRig(), els = r.M.Car3D.aeroFlaps(FLAP_LVL, null);
  assert.deepEqual(["front", "rear"].map((w) => els.filter((e) => e.wing === w).length >= 2), [true, true],
    "level 2 moves two elements on each wing (the case worth merging)");
  r.draw(FLAP_TEAM, FLAP_LVL, 0.4, FLAP_MAT, FLAP_PAINT, null);
  assert.equal(flapDraws(r).length, els.length, "moving, inside the gate: the animated per-element path");
  assert.equal(edgeDraws(r).length, 0, "TE strip is off unless apex26.aeroEdge");
  for (const [blend, still, why] of [[0.4, true, "a rival past FieldLod.flapsM() / the mirror / the PiP"],
    [0, false, "closed, at rest"], [1, false, "open, at rest"], [0.7, true, "still, mid-travel"]]) {
    r.draws.length = 0;
    r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null, null, still);
    const flaps = flapDraws(r);
    assert.equal(flaps.length, 1, why + ": ONE flap-set draw");
    assert.equal(flaps[0].opts, FLAP_PAINT, why + ": the flaps' own draw options (one material on every backend)");
    assert.deepEqual(flaps[0].mat, Array.from(FLAP_MAT), why + ": on the car's own matrix");
    const verts = els.reduce((n, e) => n + r.M.Car3D.buildFlapGeom(e, r.st.col, null).pos.length, 0);
    assert.equal(flaps[0].mesh.d.pos.length, verts, why + ": every element of both wings");
    assert.equal(edgeDraws(r).length, 0, why + ": TE strip stays off by default");
  }
});

test("the static set is the per-element draw, baked: same vertices and normals at each rest pose", () => {
  const r = flapRig();
  for (const [blend, near, pose] of [[0.2, 1e-9, "closed (Z-mode)"], [0.5, 1 - 1e-9, "open (X-mode)"]]) {
    r.draws.length = 0;
    r.draw(FLAP_TEAM, FLAP_LVL, near, FLAP_MAT, FLAP_PAINT, null);   // the animated path, a hair off the pose
    const moving = world(flapDraws(r));
    r.draws.length = 0;
    r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null, null, true);   // the nearer rest pose
    const still = world(flapDraws(r));
    assert.ok(maxDiff(moving.P, still.P) < 1e-5, pose + ": positions");
    assert.ok(maxDiff(moving.N, still.N) < 1e-5, pose + ": normals");
    assert.deepEqual(r.draws[0].mesh.d.mat, r.M.Car3D.aeroFlaps(FLAP_LVL, null)
      .flatMap((e) => r.M.Car3D.buildFlapGeom(e, r.st.col, null).mat), pose + ": surfaces");
  }
  // `only` (the cockpit's front wing) bakes that wing alone.
  r.draws.length = 0;
  r.draw(FLAP_TEAM, FLAP_LVL, 0, FLAP_MAT, FLAP_PAINT, null, "front");
  const front = r.M.Car3D.aeroFlaps(FLAP_LVL, null).filter((e) => e.wing === "front");
  assert.equal(r.draws[0].mesh.d.pos.length, front.reduce((n, e) => n + r.M.Car3D.buildFlapGeom(e, r.st.col, null).pos.length, 0));
});

test("the static set is cached per (solve, colour, finish, pose, wing) and FIFO-freed", () => {
  const r = flapRig();
  const set = (blend, only) => { r.draws.length = 0; r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null, only, true); return r.draws[0].mesh; };
  r.st.col = [0.31, 0.32, 0.33];
  const closed = set(0.1), n = r.made.length;
  assert.equal(set(0.4), closed, "a hit: no build");
  assert.equal(r.made.length, n);
  assert.notEqual(set(0.6), closed, "the open pose is its own mesh");
  assert.notEqual(set(0.1, "front"), closed, "so is one wing");
  r.st.finish = "satin";
  assert.notEqual(set(0.1), closed, "and a finish (the flap material)");
  r.st.finish = null;
  const before = r.freed.length;
  for (let i = 0; i < 70; i++) { r.st.col = [i / 100, 0.5, 0.5]; set(0); }
  assert.ok(r.freed.length > before, "a colour per edit evicts — and frees — the oldest sets");
});

// ── mirror cap ──────────────────────────────────────────────────────────────
function mirrorRig(lodOn) {
  const ctx = vm.createContext({
    Math, Float32Array, Array, Object, Number, Infinity, innerWidth: 1280,
    setTimeout: () => 1, clearTimeout: () => {},
    document: {
      getElementById: (id) => (id === "hud-mirror" ? { hidden: true, style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" },
        addEventListener() {}, getBoundingClientRect: () => ({ left: 440, top: 70, width: 400, height: 114, right: 840, bottom: 184 }) }
        : id === "game" ? { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) } : null),
      body: { classList: { contains: () => false, toggle() {} }, style: { setProperty() {} } },
    },
    Input: { consumeMirror: () => false, lookingBack: () => false },
    PerfGov: { tier: () => 0 },
    performance: { now: () => 0 },
    CamModes: { CAM_MODES: [{ id: "chase" }, { id: "far" }, { id: "drift" }, { id: "cockpit" }] },
    Tracks: {
      sample: (_t, s, out) => { out.p[0] = 0; out.p[1] = 0; out.p[2] = s; out.t[0] = 0; out.t[1] = 0; out.t[2] = 1;
        out.r[0] = -1; out.r[1] = 0; out.r[2] = 0; return out; },
      banking: () => null,
    },
  });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(read("js/car/field-lod.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/car/field-lod.js") });
  ctx.FieldLod.setEnabled(lodOn);
  vm.runInContext(read("js/render/shared/canvas-css-size.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/canvas-css-size.js") });
  vm.runInContext(read("js/render/shared/mirror-pass.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/mirror-pass.js") });
  const draws = [], posed = [];
  const gfx = { width: 1280, height: 720, softPresent: () => false, mirrorBegin: () => true, mirrorEnd: () => {}, mirrorRect: () => {},
    mirrorState: () => ({ dead: false, ready: true }), draw: (mesh) => draws.push(mesh), drawSky: () => {} };
  const player = { isPlayer: true, s: 100, x: 0, team: "me" };
  const cars = [player];
  for (let i = 1; i <= 10; i++) cars.push({ s: 100 - 5 * i, x: 0, team: "r" + i });   // 5..50 m straight back
  cars.push({ s: 97, x: 40, team: "wide" });   // 3 m back, 40 m to the side: outside a 56° mirror
  const G = { gfx, state: "race", player, cars, track: { total: 5000 }, camMode: 0, dbgCam: null, hideMeshes: {}, frozen: false,
    store: { get: (k, d) => (k === "hudMirror" ? "on" : d), set() {} } };
  const mp = ctx.MirrorPass.create(G, {
    drawWorldMeshes: () => {}, drawCar: (c) => gfx.draw(c.team),
    renderPosOf: (c) => ({ world: true, x: -c.x, z: c.s }), playerAnchor: (c) => { posed.push(c.team); return { cS: c.s, cX: c.x }; },
    yawVisInterp: () => 0,
    basisMat: (r, u, f, p, out) => { out.set([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, f[0], f[1], f[2], 0, p[0], p[1], p[2], 1]); return out; },
    carPaint: () => ({}),
  });
  const frame = { viewProj: new Float32Array(16), proj: null, invProj: null, invViewProj: new Float32Array(16), eye: [0, 5, 90], cullDist: 0, tune: {} };
  mp.render(frame, { invViewProj: frame.invViewProj }, false, false, 0);
  return { draws, mp, posed };
}

test("mirror: the nearest 6 rivals behind, nothing outside its cone; every car with apex26.fieldLod=0", () => {
  const on = mirrorRig(true);
  assert.deepEqual(on.draws, ["r1", "r2", "r3", "r4", "r5", "r6"]);
  assert.equal(on.mp.state().cars, 6);
  // Hunt 2 F6: ranked on renderPosOf, so only the kept six are posed (playerAnchor + sample + banking each).
  assert.deepEqual(on.posed.filter((t) => t !== "me"), ["r1", "r2", "r3", "r4", "r5", "r6"], "only the drawn rivals are posed (the player poses the mirror eye)");
  const off = mirrorRig(false);
  assert.deepEqual(off.draws, ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10", "wide"], "legacy: uncapped, no cone");
});

// ── warm-up ─────────────────────────────────────────────────────────────────
function literal(src, re) {
  const m = src.match(re);
  assert.ok(m, "missing " + re);
  return vm.runInNewContext("(" + m[1] + ")");
}
test("warm: TLX compiles the flame / ERS lit keys during the lights", () => {
  const tlx = read("js/render/three/tlx.js"), game = read("js/car/car-draw.js");   // the flame / ERS draw lives in drawExhaustFx
  const fn = tlx.match(/function buildMatKey\(o, chunked, instanced\) \{[\s\S]*?\n {6}\}/);
  assert.ok(fn, "buildMatKey");
  const key = vm.runInNewContext("(" + fn[0] + ")");
  const lateFx = literal(tlx, /const _LATE_FX = (\[[\s\S]*?\]);/);
  const warmed = new Set(lateFx.map((o) => key(o, false, false)));
  const flame = literal(game, /const _flameOpts = (\{[^}]*\});/);
  const ers = literal(game, /const _ersLightOpts = (\{[^}]*\});/);
  // drawExhaustFx draws the flame at alpha (0.30 + 0.55 fl) * pop < 1, the ERS strip at 1 or 0.6.
  for (const [o, alpha] of [[flame, 0.4], [ers, 1], [ers, 0.6]]) {
    const k = key(Object.assign({}, o, { alpha }), false, false);
    assert.ok(warmed.has(k), "not warmed: " + k);
  }
  assert.match(tlx, /if \(_lateFxOn\(\)\) for \(const o of _LATE_FX\) materialFor\(o, false, false\);/, "minted before the MRT stamp");
  assert.match(tlx, /await warmLateLit\(\);/);
});

test("game.js swaps rivals to the one shared body mesh past tier 2", () => {
  // Behaviour, not source shape: run the production body-selection lines.
  const source = gameSource();
  const start = source.indexOf("    const sharedBody = FieldLod.on");
  const end = source.indexOf("    if (body) {", start);
  assert.ok(start >= 0 && end > start, "body selection remains bounded before submission");
  const select = new Function("FieldLod", "c", "_lod", "carDraw", "playerBodyMesh", "teamBodyMesh", "_lodD2", "fovY",
    source.slice(start, end) + "return body;");
  for (const [on, isPlayer, lod, modelBuf, expected] of [
    [true, false, 2, null, "shared"], [true, false, 3, null, "shared"],
    [false, false, 2, null, "team"], [true, false, 1, null, "team"],
    [true, true, 2, null, "player"], [true, false, 2, {}, null],
  ]) {
    const car = { isPlayer, team: 7 };
    let farCalls = 0;
    const actual = select({ on, farBody(d2, fov, c) {
      farCalls++; assert.equal(d2, 90000); assert.equal(fov, 1); assert.equal(c, car); return true;
    } }, car, lod, { modelBuf, sharedRivalBodyMesh(far) { assert.equal(far, true); return "shared"; } },
    (team, c) => { assert.equal(team, 7); assert.equal(c, car); return "player"; },
    (team, c) => { assert.equal(team, 7); assert.equal(c, car); return "team"; }, 90000, 1);
    assert.equal(actual, expected);
    assert.equal(farCalls, expected === "shared" ? 1 : 0, "only the shared branch evaluates far LOD");
  }
});

test("warm: warmCarAssets builds the caster silhouette, the field wheels and the flame (not a whole-car mesh per rival)", () => {
  const cd = read("js/car/car-draw.js");
  const body = cd.slice(cd.indexOf("function warmCarAssets()"), cd.indexOf("async function prepareMenuCarAssets"));
  assert.match(body, /teamMesh\(c\.team, c, true\)/, ":sh silhouette");
  assert.match(body, /if \(!c\.isPlayer\) getFieldWheelMeshes\(c\.team, c\)/, "field wheels");
  // NOT the whole-car teamMesh per rival: ~240 ms of CPU each, it doubled the
  // game-vm track build (4 s -> 9 s) and failed "boot and track build do not hang".
  assert.doesNotMatch(body, /teamMesh\(c\.team, c\);/, "no per-rival whole-car pre-build");
  // Visual-only warm: skipped headless / on an inert gfx (game-vm), where there
  // is no launch hitch to hide.
  assert.match(body, /const lodWarm = FieldLod\.on && !V\.headlessMode/, "headless skips the FieldLod warm");
  assert.match(body, /CarMesh\.getExhaustFlame\(c\.fuelVisual && c\.fuelVisual\.fxFlame\)/, "flame quad (same key the draw uses)");
  assert.match(cd, /FieldLod\.init\(G\.store\)/, "the off-switch is read once at boot");
});

// The wheel extras take the tier game.js keeps on the car (FieldLod's 10 %
// hysteresis); the stateless wheelsLite() flipped the fixed layers every frame
// for a rival jittering +-1.2 m around 50 m.
test("drawPlayerWheels' lite gate follows c._lodTier (hysteresis), wheelsLite only without a tier", () => {
  const cd = read("js/car/car-wheels.js");   // drawPlayerWheels: CarWheels.createRaceWheels (#9284 m3)
  const decl = cd.match(/const lodT = c\._lodTier, haveTier = [^\n]*\n\s*(const lite = [^\n]*;)/);
  assert.ok(decl, "the lite gate is present");
  const run = (ctx, c, camD2, bare = false) => vm.runInContext(
    `(function (c, camD2, bare, G) { const lodT = c._lodTier, haveTier = ${cd.match(/haveTier = ([^\n]*);/)[1]}; ${decl[1]} return lite; })`, ctx)
    (c, camD2, bare, { lens: null });
  const flips = (useTier) => {
    const ctx = loadLod(), L = ctx.FieldLod, car = { isPlayer: false };
    let n = 0, prev = null;
    for (let f = 0; f < 200; f++) {
      const d2 = at(f % 2 ? 51.2 : 48.8);
      if (useTier) L.tier(d2, undefined, car);
      const lite = run(ctx, car, d2);
      if (prev !== null && lite !== prev) n++;
      prev = lite;
    }
    return n;
  };
  assert.equal(flips(true), 0, "with the game.js tier: no flicker around 50 m");
  assert.equal(flips(false), 199, "no tier on the car: the plain table (what every test and FieldLod-off path sees)");
  const ctx = loadLod(), L = ctx.FieldLod;
  const car = { isPlayer: false };
  L.tier(at(30), undefined, car);
  assert.equal(run(ctx, car, at(52)), false, "tier 0 holds to +10 %");
  L.tier(at(56), undefined, car);
  assert.equal(run(ctx, car, at(56)), true, "tier 1 past it");
  assert.equal(run(ctx, { isPlayer: true, _lodTier: 2 }, at(900)), false, "the player is never lite");
  assert.equal(run(ctx, { isPlayer: false, _lodTier: 0 }, at(9), true), true, "bare (mirror / PiP) is always lite");
  const off = loadLod(0);
  assert.equal(run(off, { isPlayer: false, _lodTier: 2 }, at(500)), false, "FieldLod off ignores a stale tier");
});


test("moving and resting flap draws use the regional wing finish over the body finish", () => {
  const r = flapRig(); r.st.finish = "matte"; r.st.wingFinish = "chrome";
  for (const blend of [0, 0.5, 1]) {
    r.draws.length = 0; r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null);
    assert.ok(r.draws.length > 0);
    for (const draw of r.draws) {
      assert.ok(draw.mesh.d.mat.includes(r.M.CarMaterials.FINISH_SURFACE.chrome));
      assert.ok(!draw.mesh.d.mat.includes(r.M.CarMaterials.FINISH_SURFACE.matte));
    }
  }
});

test("cockpit flap finish overrides reach moving and static front wings without changing exterior livery", () => {
  const r = flapRig(); r.st.finish = "satin"; r.st.wingFinish = "chrome";
  const source = JSON.stringify(r.st), viewLivery = Object.freeze({ finish: "gloss", wingFinish: "matte" });
  const matte = r.M.CarMaterials.FINISH_SURFACE.matte, chrome = r.M.CarMaterials.FINISH_SURFACE.chrome;
  for (const [blend, still] of [[0, false], [0.4, false], [1, false], [0.4, true]]) {
    r.draws.length = 0;
    r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null, "front", still, viewLivery);
    const cockpit = flapDraws(r);
    assert.ok(cockpit.length > 0, "front-wing override produces actual meshes");
    assert.equal(cockpit.length, still || blend === 0 || blend === 1 ? 1 : r.M.Car3D.aeroFlaps(FLAP_LVL, null).filter(e => e.wing === "front").length);
    for (const { mesh, opts } of cockpit) {
      assert.ok(mesh.d.mat.includes(matte), `blend ${blend}, still ${still}: cockpit-selected finish reaches the mesh`);
      assert.ok(!mesh.d.mat.includes(chrome), "the original wing finish does not leak into the cockpit override");
      assert.equal(opts, FLAP_PAINT, "view-specific finish retains the normal draw options");
    }
    assert.equal(JSON.stringify(r.st), source, "the fitted exterior livery was not rewritten");
    r.draws.length = 0;
    r.draw(FLAP_TEAM, FLAP_LVL, blend, FLAP_MAT, FLAP_PAINT, null, "front", still);
    assert.ok(flapDraws(r).length > 0);
    for (const { mesh } of flapDraws(r)) {
      assert.ok(mesh.d.mat.includes(chrome), "an ordinary draw still uses the fitted exterior finish");
      assert.ok(!mesh.d.mat.includes(matte), "a prior cockpit override does not leak into another draw");
    }
  }
});

test("farBody: the decimated silhouette body past FAR_BODY_M, sticky, never when the LOD is off", () => {
  const { FieldLod: L } = loadLod();
  assert.equal(L.T.FAR_BODY_M, 250);
  assert.equal(L.farBody(at(200), 1.05), false);
  assert.equal(L.farBody(at(300), 1.05), true);
  const car = {};
  assert.equal(L.farBody(at(260), 1.05, car), true, "no history yet: the plain table");
  assert.equal(L.farBody(at(240), 1.05, car), true, "inside the band: stays far (hysteresis)");
  assert.equal(L.farBody(at(220), 1.05, car), false, "below -10 %: back to the full shared body");
  assert.equal(L.farBody(at(260), 1.05, car), false, "inside the band the other way: stays near");
  assert.equal(L.farBody(at(280), 1.05, car), true, "past +10 %: far again");
  // a 18 deg tele lens makes the same camera distance look nearer: 300 m there is ~100 m at the reference lens
  assert.equal(L.farBody(at(300), 18 * Math.PI / 180), false);
  assert.equal(loadLod(0).FieldLod.farBody(at(900), 1.05), false, "apex26.fieldLod = 0 restores the legacy draw");
});

// ---- perf hunt 9 (#4270 §7 survey): one livery resolve and no key string per drawn car -------------------------
test("drawAeroFlaps resolves the livery once per car, and a warm flap-set hit builds no `finish|surface` key string", () => {
  const r = flapRig();
  r.draw(FLAP_TEAM, FLAP_LVL, 0, FLAP_MAT, FLAP_PAINT, null, null, true);   // warm: the set and its keys are built
  r.calls.resolves = 0;
  const RealmMap = new (r.M.Car3D.aeroFlaps.constructor)("return Map.prototype")();
  const get = RealmMap.get;
  let finKeys = 0;
  // Counts lookups by the bare `finish|surface` key form (the memoised base and rear keys carry more fields).
  RealmMap.get = function (k) { if (typeof k === "string" && /^[^|]*\|(paint|carbon)$/.test(k)) finKeys++; return get.call(this, k); };
  try { for (let i = 0; i < 100; i++) r.draw(FLAP_TEAM, FLAP_LVL, 0, FLAP_MAT, FLAP_PAINT, null, null, true); }
  finally { RealmMap.get = get; }
  assert.equal(r.calls.resolves, 100, "one resolveLivery per draw (was 2: wingColorOf resolved it again)");
  assert.equal(finKeys, 0, "no per-call `finish|surface` lookup key (was 2 per draw: base and rear-paint keys)");
});

// DESKTOP ULTRA: every cut sits twice as far out; any other preset, and a phone, keep the table.
test("GRAPHICS: ULTRA on a desktop doubles the rival LOD reach; HIGH and a phone ULTRA do not", () => {
  const boot = (preset, mobile) => {
    const store = { get: (k, d) => (k === "gfxPreset" ? preset : d), raw: () => null };
    const ctx = vm.createContext({ Math, Object, Infinity, GLX: { isMobile: !!mobile }, GameStore: { store }, Log: { info() {} } });
    vm.runInContext(read("js/perf/quality-preset.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/quality-preset.js") });
    vm.runInContext(read("js/car/field-lod.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/car/field-lod.js") });
    ctx.FieldLod.init(store);
    return ctx.FieldLod;
  };
  const hi = boot("high"), ul = boot("ultra"), ph = boot("ultra", true);
  assert.equal(boot("extreme").mirrorCap(), 12, "EXTREME keeps the ULTRA reach");
  assert.equal(ph.mirrorCap(), 6, "a phone never takes the desktop detail set");
  assert.equal(ph.tier(80 * 80), 1);
  const at = (m) => m * m;
  assert.equal(hi.tier(at(80)), 1);
  assert.equal(ul.tier(at(80)), 0, "50 m lite-wheel cut moved to 100 m");
  assert.equal(ul.tier(at(110)), 1);
  assert.equal(hi.tier(at(200)), 2);
  assert.equal(ul.tier(at(200)), 1, "120 m decal cut moved to 240 m");
  assert.equal(ul.tier(at(250)), 2);
  assert.equal(hi.farBody(at(400)), true);
  assert.equal(ul.farBody(at(400)), false, "250 m far body moved to 500 m");
  assert.equal(hi.castsShadow(at(80)), false);
  assert.equal(ul.castsShadow(at(80)), true);
  assert.equal(ul.flame(at(100)), true);
  assert.equal(ul.flapsM(), 160);
  assert.equal(hi.mirrorCap(), 6);
  assert.equal(ul.mirrorCap(), 12);
});

test("adaptive models reward sustained headroom and projected size while keeping the existing draw budgets", () => {
  const { FieldLod, GfxQuality } = adaptiveLod();
  const gov = { fpsEMA: () => 16.7, floorMs: () => 16.67, gpuMs: () => 8, tier: () => 4, autoTier: () => 0, extrasShed: () => 0 };
  const feed = (ms, h = 1080) => { for (let t = 0; t < ms; t += 20) FieldLod.updateModelBudget(20, h, gov); };
  const lens = Math.PI / 3;
  assert.equal(FieldLod.tier(at(145), lens), 2);
  feed(3500);
  assert.equal(FieldLod.tier(at(145), lens), 2);
  feed(500);
  assert.equal(FieldLod.tier(at(145), lens), 1);
  assert.equal(FieldLod.tier(at(145), Math.PI / 2), 2, "a wide lens makes the same car smaller");
  assert.equal(FieldLod.farBody(at(300), lens), false);
  assert.equal(FieldLod.wheelsLite(at(60), lens), false);
  assert.equal(FieldLod.castsShadow(at(60), lens), false);
  assert.equal(FieldLod.mirrorCap(), FieldLod.T.MIRROR_CARS);
  gov.gpuMs = () => 13; // the dead band: do not oscillate at the promotion boundary
  feed(1000); assert.equal(FieldLod.tier(at(145), lens), 1);
  gov.gpuMs = () => 16; feed(500);
  assert.equal(FieldLod.tier(at(145), lens), 2);
  gov.gpuMs = () => -1; feed(4000, 720);
  assert.equal(FieldLod.tier(at(145), lens), 2);
  feed(4000); assert.equal(FieldLod.tier(at(145), lens), 1, "frame cadence can trial higher detail without GPU timestamps");
  gov.extrasShed = () => 1; feed(500);
  assert.equal(FieldLod.tier(at(145), lens), 2);
  assert.equal(GfxQuality.detail(), 0);
  gov.extrasShed = () => 0; gov.autoTier = () => 1;
  feed(5000); assert.equal(FieldLod.tier(at(145), lens), 2, "the measured governor floor prevents promotion");
});

function adaptiveLod({ mobile = false, allowed = true, enabled = true } = {}) {
  const ctx = loadLod();
  ctx.GLX = { isMobile: mobile };
  ctx.GfxQuality = { detail: () => 0, feature: name => name === "adaptiveModels" && enabled,
    option: (_, fallback) => allowed ? fallback : false };
  ctx.FieldLod.init();
  return ctx;
}

test("adaptive models leave mobile, disabled preferences, and the master LOD override alone", () => {
  for (const opts of [{ mobile: true }, { allowed: false }, { enabled: false }, { masterOff: true }]) {
    const { FieldLod } = adaptiveLod(opts);
    if (opts.masterOff) FieldLod.setEnabled(false);
    for (let i = 0; i < 250; i++) FieldLod.updateModelBudget(20, 2160, null);
    assert.equal(FieldLod.tier(at(145)), opts.masterOff ? 0 : 2);
  }
});

// #12462 H7: a read before the ladder exists returns the fallback without pinning it.
test("m2 read before a LodLadder exists does not cache the fallback; the ladder value wins once installed", () => {
  const ctx = loadLod();
  assert.equal(ctx.FieldLod.m2("ring"), 40 * 40, "no ladder yet: the literal");
  ctx.GfxQuality = { LodLadder: { car: { ring: 55 } } };
  assert.equal(ctx.FieldLod.m2("ring"), 55 * 55, "the installed ladder's value, not the cached fallback");
  ctx.GfxQuality = { LodLadder: { car: { ring: 70 } } };
  assert.equal(ctx.FieldLod.m2("ring"), 55 * 55, "a ladder value is cached (frozen once read)");
});

// #12462 H14a: setEnabled is a test seam that refreshes the reach the way init does.
test("setEnabled re-reads the GRAPHICS reach: disable, change the tier, re-enable", () => {
  const ctx = loadLod();
  let detail = 0;
  ctx.GfxQuality = { detail: () => detail };
  ctx.FieldLod.init({ get: (_k, d) => d });
  assert.equal(ctx.FieldLod.mirrorCap(), 6);
  assert.equal(ctx.FieldLod.tier(at(80)), 1);
  ctx.FieldLod.setEnabled(false);
  detail = 1;
  ctx.FieldLod.setEnabled(true);
  assert.equal(ctx.FieldLod.mirrorCap(), 12, "the new tier's 2x reach");
  assert.equal(ctx.FieldLod.tier(at(80)), 0, "50 m lite-wheel cut moved to 100 m");
  assert.equal(ctx.FieldLod.lensK2(), 0.25);
});
