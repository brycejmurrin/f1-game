/* shadow-pass-depth — the SUN shadow map's depth span must hold a 250 m prop.
 *
 * WHY THIS EXISTS. ShadowPass.sunPass built its light camera 150 m up the sun
 * axis from the anchor with near 1 / far 320, so anything more than ~149 m
 * toward the sun was clipped by the near plane and cast NO shadow — the tops of
 * Singapore's towers (to 250 m), Baku, Vegas and Jeddah. This drives the REAL
 * sunPass (js/render/shared/shadow-pass.js with the real M4) against a stub
 * renderer, captures the light VP it hands gfx.shadowBegin, and projects points
 * through it: a 250 m prop top at the anchor must land inside the depth range at
 * every sun elevation, and the receiver side (ground well below the anchor,
 * away from the sun) must not have lost the 170 m it had. No browser (~0.1 s). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

function sunVP(sunDir, ctr = [0, 0, 0], propTop) {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, carShadow: false, moonShadow: 0, lampShadow: false } };
    var PerfGov = { tier: () => 0 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/render/shared/shadow-pass.js") });
  let vp = null;
  const noop = () => {};
  const G = {
    track: { propTop, meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {} } },
    gfx: {
      shadowBegin: m => { vp = Float32Array.from(m); },
      shadowEnd: noop, castShadow: noop, castShadowChunked: noop,
    },
    camEye: [ctr[0], ctr[1] + 3, ctr[2] - 8], camTgt: ctr.slice(), player: null, state: "race",
  };
  const sp = ctx.ShadowPass.create(G, { vStd: v => v, teamMesh: noop });
  const l = Math.hypot(...sunDir);
  sp.sunPass({ sunDir: sunDir.map(v => v / l), sunColor: [1, 1, 1] }, 0, false);
  assert.ok(vp, "sunPass never began the sun map");
  return vp;
}

/** NDC z of a world point through a column-major VP (ortho: w = 1). */
function ndcZ(m, p) {
  return m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
}

const ELEVATIONS_DEG = [25, 40, 55, 70, 85];

test("the shadow pass drives the sun map without publishing the caster count", () => {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, carShadow: false, moonShadow: 0, lampShadow: false } };
    var PerfGov = { tier: () => 0 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/render/shared/shadow-pass.js") });
  let began = 0;
  const G = {
    track: { meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {} } },
    gfx: { shadowBegin: () => { began++; }, shadowEnd() {}, castShadow() {}, castShadowChunked() {} },
    camEye: [0, 3, -8], camTgt: [0, 0, 0], player: null, state: "race",
  };
  const sp = ctx.ShadowPass.create(G, { vStd: (v) => v, teamMesh() {} });
  sp.sunPass({ sunDir: [0.6, 0.8, 0.3], sunColor: [1, 1, 1] }, 0, false);
  assert.equal(began, 1, "sunPass still opens the sun map");
  assert.equal(Object.hasOwn(sp, "count"), false);
});

test("a 250 m prop at the anchor lies inside the sun map's depth range", () => {
  for (const e of ELEVATIONS_DEG) {
    const r = e * Math.PI / 180;
    const sd = [Math.cos(r) * 0.6, Math.sin(r), Math.cos(r) * 0.8];
    const vp = sunVP(sd);
    // The prop's top directly over the anchor, and one leaning 40 m toward the
    // sun's azimuth (still well inside the ±80 m box footprint).
    for (const top of [[0, 250, 0], [0.6 * 40, 250, 0.8 * 40]]) {
      const z = ndcZ(vp, top);
      assert.ok(z >= -1 && z <= 1,
        `elev ${e}°: prop top ${JSON.stringify(top)} clipped (ndc z ${z.toFixed(3)}) — near plane too close`);
    }
  }
});

test("the receiver side keeps its 170 m below the anchor", () => {
  for (const e of ELEVATIONS_DEG) {
    const r = e * Math.PI / 180;
    const sd = [Math.cos(r), Math.sin(r), 0];
    const vp = sunVP(sd);
    // A point 165 m along -sunDir from the anchor (terrain dropping away from
    // the sun): inside before the change, must stay inside.
    const p = sd.map(v => -v * 165);
    const z = ndcZ(vp, p);
    assert.ok(z >= -1 && z <= 1, `elev ${e}°: receiver 165 m down-sun clipped (ndc z ${z.toFixed(3)})`);
  }
});

test("the depth span is PER CIRCUIT: a circuit without tall props keeps the old 150/320 (and its bias in metres)", () => {
  // An ortho maps [near, far] to [-1, 1]: dNDC/dz = 2 / (far - near). The lit
  // shaders' bias is in normalised depth, so the span IS the bias's world size.
  const r = 30 * Math.PI / 180, sd = [Math.cos(r) * 0.6, Math.sin(r), Math.cos(r) * 0.8];
  const span = (top) => {
    const vp = sunVP(sd, [0, 0, 0], top);
    const a = ndcZ(vp, [0, 0, 0]), b = ndcZ(vp, [sd[0], sd[1], sd[2]]);   // 1 m up the sun axis
    return 2 / Math.abs(a - b);
  };
  assert.ok(Math.abs(span(40) - 319) < 0.5, `a 40 m circuit: span ${span(40).toFixed(1)} m, the old 319`);
  const tall = span(250);
  assert.ok(tall > 319 && tall <= 569 + 0.5, `a 250 m tower circuit: ${tall.toFixed(1)} m, grown only as far as it needs`);
  assert.ok(Math.abs(span(undefined) - 569) < 0.5, "unknown prop height: the full 400/570");
  // …and the tall circuit's own tower still lands inside the map.
  const vp = sunVP(sd, [0, 0, 0], 250);
  for (const top of [[0, 250, 0], [0.6 * 80, 250, 0.8 * 80]]) {
    const z = ndcZ(vp, top);
    assert.ok(z > -1 && z < 1, `250 m top at ${top} -> ndc z ${z.toFixed(3)}`);
  }
});

test("Tracks measures the tallest prop above its OWN ground, before the upload", () => {
  // The measure lives in core/terrain-query.js since #7927; Tracks.build still calls it before the upload.
  assert.match(read("js/track/tracks.js"), /track\.propTop = TrackTerrainQuery\.propTop\(track, propsGeo\);/);
  assert.match(read("js/track/core/terrain-query.js"), /const g = terrainY\(track, p\[i\], p\[i \+ 2\]\);/, "height above the prop's own terrain, not the lowest road point");
});

// Every real backend has createInstancedBatch, so TrackGraph WITHHOLDS the
// instanced placements' triangles from propsGeo (city masses, walls, crowd
// risers) and they cast from track.meshes.propBatches instead. propTop read
// propsGeo alone, so in a browser it came out short: zolder 15.6 m against
// 36.6 m fused, anderstorp 17.3 against 35.1, watkins_glen 27.6 against 44.2
// (VM sweep, 2026-09-27). Build the same circuit both ways in the node VM:
// the instanced build must now measure what the fused build measures, and the
// fused (headless) number must be the unchanged propsGeo scan.
test("propTop counts the instanced placements a real backend withholds from propsGeo", async () => {
  const { createRequire } = await import("node:module");
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const top = (instancing, id) => {
    const T = buildContext(null, { instancing, quiet: true });
    return T.build(T.LIST.find(d => d.id === id)).propTop;
  };
  const fused = top(false, "zolder"), inst = top(true, "zolder");
  assert.ok(fused > 30, `zolder's fused prop top ${fused.toFixed(2)} m — the fixture moved; re-measure`);
  assert.ok(Math.abs(inst - fused) < 1, `instanced build ${inst.toFixed(2)} m vs fused ${fused.toFixed(2)} m`);
});

// #2180: reset() (every track load) must also forget the car map. The cadence
// keep on an odd, speed-0 frame re-armed whatever the map held — the previous
// session's cars — because only a pass ever wrote _carMapEmpty.
test("reset() stops the cadence keep re-arming the previous session's car map", () => {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, carShadow: true, moonShadow: 0, lampShadow: false } };
    var PerfGov = { tier: () => 0 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/render/shared/shadow-pass.js") });
  const noop = () => {};
  const calls = { begin: 0, keep: 0 };
  const G = {
    track: { meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {} } },
    gfx: {
      shadowBegin: noop, shadowEnd: noop, castShadow: noop, castShadowChunked: noop,
      carShadowBegin: () => { calls.begin++; }, carShadowEnd: noop, carShadowKeep: () => { calls.keep++; },
    },
    camEye: [0, 3, -8], camTgt: [0, 0, 0], player: { speed: 0, head: 0, team: 0 }, state: "race",
  };
  const sp = ctx.ShadowPass.create(G, { vStd: v => v, teamMesh: () => ({}) });
  const frame = { sunDir: [0, 0.8, 0.6], sunColor: [1, 1, 1] };
  sp.sunPass(frame, 0, true);                 // even frame: the player is drawn into the car map
  assert.equal(calls.begin, 1, "the even frame ran the car pass");
  sp.sunPass(frame, 1, true);                 // odd, parked: keep the still-valid map
  assert.equal(calls.keep, 1, "same session: the cadence keep re-arms the map");
  sp.reset();                                 // track load
  sp.sunPass(frame, 3, true);                 // odd, speed 0: first frame of the new session
  assert.equal(calls.keep, 1, "after reset() the old map is never re-armed");
  sp.sunPass(frame, 4, true);
  sp.sunPass(frame, 5, true);
  assert.equal(calls.keep, 2, "a pass of the new session re-enables the keep");
});

// Mobile renderers retain the Begin hooks for API parity, but allocate no car/lamp
// map. Drive the real producer: these paths must not resolve a silhouette or cull
// prop batches just to feed a renderer no-op. Capability getters remain live so a
// backend/target change is observed immediately, without debug-snapshot allocations.
function dynamicShadowFixture(matrixProbe = false) {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, shadowStr: 1, carShadow: 1, moonShadow: 0, lampShadow: 1 } };
    var PerfGov = { tier: () => 1 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/shadow-pass.js") });
  const calls = { sun: 0, car: 0, lamp: 0, keep: 0, mesh: 0, cull: 0, cockpit: 0, view: 0, projection: 0, multiply: 0 };
  const realM4 = ctx.M4, vps = [];
  if (matrixProbe) ctx.M4 = { ...realM4,
    lookAtTo: (...a) => { calls.view++; return realM4.lookAtTo(...a); },
    perspectiveTo: (...a) => { calls.projection++; return realM4.perspectiveTo(...a); },
    mulTo: (...a) => { calls.multiply++; return realM4.mulTo(...a); },
  };
  const enabled = { car: false, lamp: false };
  const noop = () => {};
  const G = {
    track: { propTop: 30, meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {}, propBatches: [{}, {}] } },
    camEye: [0, 3, -8], camTgt: [0, 0, 0], player: { speed: 20, head: 0, team: 0 }, state: "race",
    gfx: {
      get carShadowEnabled() { return enabled.car; }, get lampShadowEnabled() { return enabled.lamp; },
      shadowBegin: () => calls.sun++, shadowEnd: noop, castShadow: noop, castShadowChunked: noop,
      carShadowBegin: () => calls.car++, carShadowEnd: noop, carShadowKeep: () => calls.keep++,
      lampShadowBegin: m => { calls.lamp++; if (matrixProbe) vps.push(Float32Array.from(m)); }, lampShadowEnd: noop, lampShadowKeep: noop,
      makeFrustumPlanes: () => [], shadowCullVP: [],
      cullInstances: () => { calls.cull++; return 0; }, castShadowInstanced: noop,
    },
  };
  const shafts = { on: true, shed: false };
  ctx.PostFxOpts = { godraysOn: () => shafts.on, lookPostOff: () => shafts.shed };
  const sp = ctx.ShadowPass.create(G, { vStd: v => v, teamMesh: () => { calls.mesh++; return {}; },
    cockpitCaster: () => { calls.cockpit++; return {}; } });
  const lights = [0, 10, 0, 10, 10, 10, 50, 0, -1, 0, 0.9, 0.7, 0, 0, 0];
  const frame = (night = false) => ({ sunDir: [0, 0.8, 0.6], sunColor: night ? [0.1, 0.1, 0.1] : [1, 1, 1], lights, lampLum: [10], tailCount: 0 });
  return { sp, calls, enabled, shafts, frame, G, LT: ctx.LightTune.LT, gov: ctx.PerfGov, M4: ctx.M4, realM4, vps };
}

test("the cached sun depth follows live shadow range and circuit height changes", () => {
  const { sp, G, LT, frame } = dynamicShadowFixture();
  let vp;
  G.gfx.shadowBegin = matrix => { vp = Float32Array.from(matrix); };
  const day = frame();
  for (const [i, [height, range]] of [[35, 80], [35, 230], [250, 230], [undefined, 80]].entries()) {
    G.track.propTop = height;
    LT.shadowRange = range;
    G.camEye[0] += 180;   // cross a snap cell to exercise the new projection
    sp.sunPass(day, i, false);
    const span = 2 / Math.abs(ndcZ(vp, day.sunDir) - ndcZ(vp, [0, 0, 0]));
    const back = height == null ? 400 : Math.min(400, Math.max(150, Math.ceil(Math.hypot(height, range)) + 10));
    assert.ok(Math.abs(span - (back + 169)) < 0.5);
  }
});

test("tier 2 redraws the car map on even frames only and keeps it on the odd frame", () => {
  const { sp, calls, enabled, frame, G, gov } = dynamicShadowFixture();
  enabled.car = true;
  gov.tier = () => 2;
  G.player.speed = 30;
  const day = frame(false);
  sp.sunPass(day, 0, true);
  const began = calls.car;
  assert.ok(began >= 1, "the even frame draws the car map");
  sp.sunPass(day, 1, true);
  assert.equal(calls.car, began, "the odd frame does not redraw");
  assert.ok(calls.keep >= 1, "the kept map stays armed");
  sp.sunPass(day, 2, true);
  assert.equal(calls.car, began + 1, "the next even frame redraws");
});

test("cockpit casters follow live knobs, governor tiers, capabilities and consumer hooks", () => {
  const { sp, calls, enabled, G, LT, gov } = dynamicShadowFixture();
  enabled.car = enabled.lamp = true;
  const resolve = () => sp.resolvePlayer({}, 0);
  resolve(); assert.equal(calls.cockpit, 1);
  LT.carShadow = LT.lampShadow = 0;
  for (let f = 0; f < 60; f++) resolve();
  assert.equal(calls.cockpit, 1, "no pass consumes a caster with both knobs off");
  LT.lampShadow = 1;
  gov.tier = () => 2;
  resolve(); assert.equal(calls.cockpit, 1, "lamp shed begins at tier 2");
  LT.carShadow = 1;
  resolve(); assert.equal(calls.cockpit, 2, "car shadows still consume at tier 2");
  gov.tier = () => 3;
  resolve(); assert.equal(calls.cockpit, 2, "all dynamic maps shed at tier 3");
  gov.tier = () => 1;
  enabled.car = false; enabled.lamp = false;
  resolve(); assert.equal(calls.cockpit, 2);
  enabled.lamp = true;
  G._studioRig = {};
  resolve(); assert.equal(calls.cockpit, 2, "studio suppresses lamp shadows");
  G._studioRig = null;
  resolve(); assert.equal(calls.cockpit, 3, "live restoration resolves immediately");
  LT.lampShadow = 0; enabled.car = true; LT.shadowStr = 0;
  resolve(); assert.equal(calls.cockpit, 3, "zero directional strength suppresses car shadows");
  LT.shadowStr = 1;
  const begin = G.gfx.carShadowBegin;
  G.gfx.carShadowBegin = null;
  resolve(); assert.equal(calls.cockpit, 3, "a missing consumer hook cannot use a silhouette");
  G.gfx.carShadowBegin = begin;
  resolve(); assert.equal(calls.cockpit, 4);
  G.state = "menu";
  resolve(); assert.equal(calls.cockpit, 4);
});

test("moving casters reuse byte-identical lamp VP until any camera input changes or reset", () => {
  const { sp, calls, enabled, frame, realM4, vps } = dynamicShadowFixture(true);
  enabled.lamp = true;
  const f = frame(true);
  const expectedVP = () => {
    const L = f.lights, view = new Float32Array(16), proj = new Float32Array(16), vp = new Float32Array(16);
    const fov = Math.min(2.6, 2 * Math.acos(realM4.clamp(L[11], -0.999, 0.999)) * 1.1 + 0.15);
    realM4.lookAtTo(view, L.slice(0, 3), [L[0] + L[7], L[1] + L[8], L[2] + L[9]], Math.abs(L[8]) > 0.95 ? [1, 0, 0] : [0, 1, 0]);
    realM4.perspectiveTo(proj, fov, 1, 2.5, Math.max(L[6], 10));
    realM4.mulTo(vp, proj, view);
    return Buffer.from(vp.buffer);
  };
  for (let n = 0; n < 60; n++) {
    sp.livePlayerMat[12] = (n % 20) * 0.5;
    sp.lampPass(f, n * 2, true);
    assert.deepEqual(Buffer.from(vps.at(-1).buffer), expectedVP());
  }
  assert.equal(calls.lamp, 60, "the changing car key still refreshes depth every eligible frame");
  assert.deepEqual([calls.view, calls.projection, calls.multiply], [1, 1, 1]);
  for (const lane of [0, 1, 2, 6, 7, 8, 9, 11]) {
    f.lights[lane] += 0.01;
    sp.lampPass(f, 120, true);
    assert.deepEqual(Buffer.from(vps.at(-1).buffer), expectedVP(), `camera lane ${lane}`);
  }
  assert.deepEqual([calls.view, calls.projection, calls.multiply], [9, 9, 9]);
  sp.reset(); sp.lampPass(f, 122, true);
  assert.deepEqual([calls.view, calls.projection, calls.multiply], [10, 10, 10]);
});

test("a failed lamp camera build does not publish a reusable matrix key", () => {
  const { sp, calls, enabled, frame, M4 } = dynamicShadowFixture(true);
  enabled.lamp = true;
  const realView = M4.lookAtTo;
  M4.lookAtTo = () => { throw new Error("camera build failed"); };
  assert.throws(() => sp.lampPass(frame(true), 0, true), /camera build failed/);
  M4.lookAtTo = realView;
  sp.lampPass(frame(true), 2, true);
  assert.equal(calls.lamp, 1);
  assert.equal(calls.view, 1, "the same lamp retries the camera build");
});

test("disabled car maps do not resolve casters; live capability restoration and legacy hooks work", () => {
  const { sp, calls, enabled, frame, G } = dynamicShadowFixture();
  for (let n = 0; n < 60; n++) sp.sunPass(frame(), n, true);
  assert.equal(calls.car, 0);
  assert.equal(calls.mesh, 0, "no silhouettes built for an absent mobile map");
  enabled.car = true;
  sp.sunPass(frame(), 60, true);
  assert.equal(calls.car, 1);
  assert.equal(calls.mesh, 1);
  enabled.car = false; G.player.speed = 0;
  sp.sunPass(frame(), 61, true);
  assert.equal(calls.keep, 0, "a disabled map must not be cadence-armed");
  // Older consumers may omit capability metadata; a hook alone remains supported.
  Object.defineProperty(G.gfx, "carShadowEnabled", { value: undefined });
  sp.sunPass(frame(), 62, true);
  assert.equal(calls.car, 2);
});

test("disabled lamp maps skip lamp caster resolution and prop packing, and resume when enabled", () => {
  const { sp, calls, enabled, frame } = dynamicShadowFixture();
  for (let n = 0; n < 60; n++) {
    sp.livePlayerMat[12] = n * 0.5;
    sp.lampPass(frame(true), n, true);
  }
  assert.equal(calls.lamp, 0);
  assert.equal(calls.mesh, 0);
  assert.equal(calls.cull, 0, "no prop batches packed for a renderer no-op");
  enabled.lamp = true;
  sp.lampPass(frame(true), 60, true);
  assert.equal(calls.lamp, 1);
  assert.equal(calls.mesh, 1);
  assert.equal(calls.cull, 2);
});

test("zero shadow darkness stops only the car map, preserving sun-map readers and restoration", () => {
  const { sp, calls, enabled, frame, LT } = dynamicShadowFixture();
  enabled.car = true;
  LT.shadowStr = 0;
  for (let n = 0; n < 60; n++) sp.sunPass(frame(), n, true);
  assert.equal(calls.car, 0);
  assert.equal(calls.mesh, 0);
  assert.equal(calls.sun, 1, "the static sun map still supplies god-rays");
  LT.shadowStr = 1;
  sp.sunPass(frame(), 60, true);
  assert.equal(calls.car, 1);
  assert.equal(calls.mesh, 1);
  LT.shadowStr = 0;
  sp.sunPass(frame(), 61, true);
  assert.equal(calls.keep, 0, "zero strength must not keep a stale car map armed");
});

test("static sun depth follows its readers and refreshes on restoration in the same snap cell", () => {
  const { sp, calls, shafts, frame, G, LT } = dynamicShadowFixture();
  const day = frame();
  sp.sunPass(day, 0, false);
  assert.equal(calls.sun, 1);
  LT.shadowStr = 0;
  shafts.on = false;
  for (let i = 1; i <= 10; i++) {
    G.camEye[0] = G.camTgt[0] = i * 40;
    sp.sunPass(day, i, false);
  }
  assert.equal(calls.sun, 1, "crossing snap cells with neither reader submits no shadow work");
  shafts.on = true;
  sp.sunPass(day, 11, false);
  assert.equal(calls.sun, 2, "shafts alone refresh the map");
  shafts.shed = true;
  sp.sunPass(day, 12, false);
  shafts.shed = false;
  sp.sunPass(day, 13, false);
  assert.equal(calls.sun, 3, "restoring shafts refreshes without camera motion");
  shafts.on = false;
  sp.sunPass(day, 14, false);
  LT.shadowStr = 1;
  sp.sunPass(day, 15, false);
  assert.equal(calls.sun, 4, "lighting alone refreshes without camera motion");
});

test("the car-map keep stops once the car pass stops being wanted (#7890)", () => {
  const { sp, calls, enabled, frame, G, gov } = dynamicShadowFixture();
  enabled.car = true;
  gov.tier = () => 2;
  G.player.speed = 30;
  const day = frame(false);
  sp.sunPass(day, 0, true);
  sp.sunPass(day, 1, true);
  assert.ok(calls.keep >= 1, "keep runs while the pass is wanted");
  gov.tier = () => 3;   // shed: the pass stops for real, the backend disarms
  sp.sunPass(day, 2, true);
  gov.tier = () => 2;
  const kept = calls.keep;
  sp.sunPass(day, 3, true);
  assert.equal(calls.keep, kept, "an odd frame after a stop must not re-arm the stale map");
});

// #11257 m2: sunPass stamped the snap keys before the build; a throw inside it left the keys matching, so the rest
// of the 20 m cell skipped the rebuild and held a half-built map. A failed build now clears them and retries.
test("a sun-shadow build that throws once is rebuilt on the next sunPass (#11257 m2)", () => {
  const ctx = vm.createContext({ Math, Float32Array, Array, Object, Number, Infinity });
  seedLog(ctx);
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(`var LightTune = { LT: { shadowRange: 80, carShadow: false, moonShadow: 0, lampShadow: false } };
    var PerfGov = { tier: () => 0 };`, ctx);
  vm.runInContext(read("js/render/shared/shadow-pass.js").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/render/shared/shadow-pass.js") });
  let began = 0, ended = 0, fail = 1;
  const G = {
    track: { meshes: { terrainChunked: null, roadChunked: null, terrain: {}, road: {}, props: {} } },
    gfx: {
      shadowBegin: () => { began++; }, shadowEnd: () => { ended++; }, castShadow() {},
      castShadowChunked: () => { if (fail > 0) { fail--; throw new Error("cast boom"); } },
    },
    camEye: [0, 3, -8], camTgt: [0, 0, 0], player: null, state: "race",
  };
  const sp = ctx.ShadowPass.create(G, { vStd: (v) => v, teamMesh() {} });
  const frame = () => ({ sunDir: [0.6, 0.8, 0], sunColor: [1, 1, 1] });
  assert.throws(() => sp.sunPass(frame(), 0, false), /cast boom/);
  assert.equal(began, 1); assert.equal(ended, 1, "the begun pass is closed before the error propagates");
  sp.sunPass(frame(), 0, false);
  assert.equal(began, 2, "the same cell and sun rebuild after the failed build");
  assert.equal(ended, 2, "and this time the map is finished");
  sp.sunPass(frame(), 0, false);
  assert.equal(began, 2, "a finished map is cached for the cell again");
});

test("car-map culling uses the padded light box for both live and pooled cars", () => {
  const { sp, G, calls, enabled, frame } = dynamicShadowFixture();
  enabled.car = true;
  // Eye at zero, heading +Z: the gliding anchor is 20 m ahead.
  G.camEye = [0, 3, 0];
  const day = frame();
  day.sunDir = [0, 1, 0];
  const push = (z) => {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    m[14] = z;
    sp.pushCaster(m, 1, {}, true);
  };
  sp.livePlayerMat[14] = -40;
  push(-39);
  sp.sunPass(day, 0, true);
  assert.equal(calls.car, 0, "a horizontal radius admits these cars but neither reaches the map");
  assert.equal(calls.mesh, 0);
  push(-29);
  sp.sunPass(day, 2, true);
  assert.equal(calls.mesh, 1, "a center within the 8 m margin can still cast");
  sp.beginFrame();
  push(-120);
  day.sunDir = [0, 0.1, Math.sqrt(0.99)];
  sp.sunPass(day, 4, true);
  assert.equal(calls.mesh, 3, "both cars reach the map along a grazing sun axis");
});
