/* frame-hotpath-alloc — pins the race-loop GC/CPU trims from perf(frame).
 *
 * Source-level pins (no browser):
 *   - TLX cullInstances uses an indexed for over c.idx (not for…of iterators)
 *   - TLX poolModelMat returns null for an identity model matrix
 *   - GLX shadow cull does not allocate/upload shadowCbo / _shadowColors
 *   - GLX begin caches uTime via uf1
 * Measured in a child process (this file again, CAR_DRAW_ALLOC_CHILD=1): the car-drawing cache hits
 * of #15551 make no garbage once warm.
 */
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const CHILD = !!process.env.CAR_DRAW_ALLOC_CHILD, test = CHILD ? () => {} : nodeTest;   // the census child registers no test

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

function lift(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} moved`);
  let depth = 0, i = src.indexOf("{", start);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

test("TLX cullInstances does not for…of over c.idx", () => {
  const body = lift(read("js/render/three/tlx.js"), "cullInstances");
  assert.equal(/for\s*\(\s*const\s+\w+\s+of\s+c\.idx\s*\)/.test(body), false);
  assert.match(body, /const idx = c\.idx/);
  assert.match(body, /for\s*\(\s*let j = 0/);
});

test("TLX poolModelMat short-circuits identity to null", () => {
  const body = lift(read("js/render/three/tlx.js"), "poolModelMat");
  assert.match(body, /return null/);
  assert.match(body, /model\[0\] === 1/);
  assert.match(body, /model\[15\] === 1/);
});

test("GLX shadow cull skips colour pack/upload", () => {
  const glx = read("js/render/glx/glx.js");
  const pack = lift(glx, "_shadowPackFor");
  // Strip comments — the intentional "skip shadowCbo" note must not fail the pin.
  const packCode = pack.replace(/\/\/.*$/gm, "");
  assert.equal(packCode.includes("_shadowColors"), false);
  assert.equal(packCode.includes("shadowCbo"), false);
  assert.equal(/bufferData\([^)]*Colors/.test(packCode), false);
  const cull = lift(glx, "cullInstances");
  assert.match(cull, /const dc = shadow \? null : batch\.packColors/);
  assert.equal(/shadowCbo/.test(cull.replace(/\/\/.*$/gm, "")), false);
});

test("GLX begin caches uTime", () => {
  const glx = read("js/render/glx/glx.js");
  assert.match(glx, /uf1\(litU\.uTime,\s*_litUf,\s*"time"/);
});

test("countdown setGridIdle reuses a pooled opts bag", () => {
  const g = gameSource();
  assert.match(g, /const _gridIdleOpts = \{ soundOn: false, wet: false, step: true \}/);
  assert.match(g, /GameAudio\.setGridIdle\(player, _gridIdleOpts\)/);
  assert.equal(/GameAudio\.setGridIdle\(player, \{\s*soundOn/.test(g), false);
});

test("race present sheds bloom mips + godray blur pair at MEDIUM/LOW", () => {
  const g = gameSource();
  assert.ok(g.includes("po.bloomLevels ="), "bloomLevels truncation wiring");
  assert.match(g, /po\.grLite\s*=/);
  assert.match(g, /userTier\(\)/);
  // Env probe cadence also reacts to autoShed (not only renderScale).
  assert.match(g, /autoShed\(\)\s*>\s*0/);
});

test("race present sheds look post via lookPostShed (LOW or measured tier 4)", () => {
  // GRAPHICS: LOW must not keep bloom/SSAO/god-rays on a healthy phone
  // (autoTier alone left that stack live while tier() was already 4).
  // Behaviour pins live in perf-governor.test.mjs (lookPostShed); this is the
  // game.js wiring check without growing the assert.match ratchet (#1682).
  const g = gameSource();
  assert.ok(g.includes("PostFxOpts.applyLookShed(po,"), "present path must apply lookPostShed strengths");
  const pfx = read("js/ui/post-fx-opts.js");
  assert.ok(pfx.includes("PerfGov.lookPostShed"), "applyLookShed must read lookPostShed");
  for (const key of ["bloom", "ssao", "godray", "contact", "lampVol"]) {
    assert.ok(pfx.includes(`po.${key} = off ? 0 : v.${key}`), `${key} must zero when look post is shed`);
  }
  // Wet-road SSR still keys off autoTier (5th arg).
  const rr = g.indexOf("PostCommon.roadReflection(");
  assert.ok(rr >= 0);
  assert.ok(g.slice(rr, rr + 220).includes("PerfGov.autoTier()"),
    "roadReflection 5th arg stays autoTier");
});

test("TLX/GLX/WGX honour opts.bloomLevels truncation", () => {
  const tlx = read("js/render/three/tlx-post.js");
  const glx = read("js/render/glx/post.js");
  const wgx = read("js/render/webgpu/wgx.js");
  assert.match(tlx, /o\.bloomLevels\s*>\s*0/);
  assert.match(glx, /opts\.bloomLevels\s*>\s*0/);
  assert.match(wgx, /o\.bloomLevels\s*>\s*0/);
  assert.match(tlx, /useLv/);
  assert.match(glx, /useLv/);
  assert.match(wgx, /useLv/);
});

test("TLX rtSetSize does not dispose RT textures after setSize (r186)", () => {
  // setSize already calls RenderTarget.dispose(); disposing the Texture
  // objects afterwards orphans them while the RT still holds them.
  const tlx = read("js/render/three/tlx-post.js");
  const body = tlx.slice(tlx.indexOf("function rtSetSize"), tlx.indexOf("function place("));
  assert.ok(body.includes("rt.setSize(w, h)"), "rtSetSize must call setSize");
  assert.equal(body.includes(".dispose()"), false,
    "rtSetSize must not dispose textures after setSize on r185+");
});

test("WGX frees the larger target set before allocating a shrink", () => {
  const wgx = read("js/render/webgpu/wgx.js");
  const body = wgx.slice(wgx.indexOf("function ensureTargets()"), wgx.indexOf("function _swapTargets("));
  assert.ok(body.includes("_texW * _texH > width * height"), "shrink detects larger prior set");
  // Destroy must precede the next createTexture in this function.
  const freeAt = body.indexOf("_destroyTargetSet(old)");
  const allocAt = body.indexOf("next.sceneTex = device.createTexture");
  assert.ok(freeAt >= 0 && allocAt > freeAt, "shrink free must run before the new sceneTex alloc");
});

test("GLX setPolyOffset caches bias and draw() passes depthBias without a literal", () => {
  const glx = read("js/render/glx/glx.js");
  const setPoly = lift(glx, "setPolyOffset");
  assert.match(setPoly, /_polyOn/);
  assert.match(setPoly, /_polyF/);
  const draw = lift(glx, "draw");
  assert.match(draw, /setPolyOffset\(_db\)/);
  assert.equal(/setPolyOffset\(\[_db/.test(draw), false);
  assert.match(glx, /function uf2\(/);
  assert.match(glx, /uf2\(litU\.uBakeOrigin/);
});

// ---- bug-hunt 2026-10-09 4.2 (W5 game) --------------------------------------------------------
test("CarMesh.aeroEdgeOn is memoised and tested AFTER the blend: no localStorage read per car per frame", () => {
  const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap, Date };
  let reads = 0, on = "0";
  ctx.localStorage = { getItem: (k) => { if (k === "apex26.aeroEdge") reads++; return on; } };
  ctx.Log = { info() {}, warn() {}, error() {}, debug() {} };
  ctx.Car3D = { aeroFlaps: () => [] };
  vm.createContext(ctx);
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js"), ctx, { filename: absSrc("js/car/car-mesh.js") });
  const CarMesh = vm.runInContext("CarMesh", ctx);
  CarMesh.init({ createMesh: () => ({}), draw() {}, freeMesh() {} });
  const mat = new Float32Array(16);
  for (let i = 0; i < 2000; i++) CarMesh.drawAeroEdge(mat, 2, null, 0.2);   // Z-mode cars: most of a lap
  assert.equal(reads, 0, "a car below the blend gate never reads the latch");
  for (let i = 0; i < 2000; i++) CarMesh.drawAeroEdge(mat, 2, null, 0.9);   // X-mode cars on a straight
  assert.ok(reads <= 1, `${reads} localStorage reads for 2000 X-mode draws (was one per draw)`);
});

test("CarMesh.getAeroFlapSet: a (record, pose) memo returns the same baked mesh and never hands back an evicted one", () => {
  const M = loadParts();
  const made = [], freed = [];
  M.CarMesh.init({ createMesh: (d) => { const m = { id: made.length, d }; made.push(m); return m; }, freeMesh: (m) => freed.push(m), draw() {} });
  const set = (col, open, only) => M.CarMesh.getAeroFlapSet(2, col, null, null, open, only);
  const a = set([0.1, 0.2, 0.3], false), n = made.length;
  assert.ok(a, "level 2 has flaps");
  assert.equal(set([0.1, 0.2, 0.3], false), a, "a hit is the same mesh");
  assert.equal(made.length, n, "…and builds nothing");
  const poses = [set([0.1, 0.2, 0.3], true), set([0.1, 0.2, 0.3], false, "front"), set([0.1, 0.2, 0.3], false, "rear"), set([0.1, 0.2, 0.3], true, "front")];
  assert.equal(new Set([a, ...poses]).size, 5, "closed / open / front / rear / open-front are five meshes, not one");
  assert.equal(set([0.1, 0.2, 0.3], true), poses[0]);
  assert.equal(set([0.1, 0.2, 0.3], false, "rear"), poses[2]);
  for (let i = 0; i < 80; i++) set([i / 100, 0.5, 0.5], false);   // past FLAP_SET_MAX (64): the oldest is evicted and freed
  assert.ok(freed.includes(a), "the first set was evicted");
  const again = set([0.1, 0.2, 0.3], false);
  assert.ok(!freed.includes(again), "the memo does not hand back a freed mesh");
  assert.notEqual(again, a, "it is rebuilt");
});

// #13098 m3: getExhaustFlame's no-fxFlame default was a fresh [2.6, 1.05, 0.25] per call, and colKey3 memoises on
// array identity (a WeakMap entry per array), so every exhaust-pop frame missed it and left an entry behind.
test("CarMesh.getExhaustFlame: the default colour is one frozen array, so colKey3 hits its memo (#13098 m3)", () => {
  let sets = 0;
  class CountingWeakMap extends WeakMap { set(k, v) { sets++; return super.set(k, v); } }
  const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap: CountingWeakMap, Date };
  ctx.Log = { info() {}, warn() {}, error() {}, debug() {} };
  vm.createContext(ctx);
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js"), ctx, { filename: absSrc("js/car/car-mesh.js") });
  const CarMesh = vm.runInContext("CarMesh", ctx);
  let made = 0;
  CarMesh.init({ createMesh: () => ({ id: ++made }), draw() {}, freeMesh() {} });
  const m = CarMesh.getExhaustFlame(), before = sets;
  for (let i = 0; i < 100; i++) assert.equal(CarMesh.getExhaustFlame(), m);
  assert.equal(sets - before, 0, `${sets - before} colKey3 WeakMap entries for 100 default exhaust frames (was one per call)`);
  assert.equal(made, 1, "one mesh for the default colour");
  const body = lift(read("js/car/car-mesh.js"), "getExhaustFlame");
  assert.ok(!/\[\s*2\.6\s*,/.test(body), "no per-call default colour literal in getExhaustFlame");
});

test("CockpitRig instrument getters test their cache before building a _memoMesh closure (#13098 m2)", () => {
  const rig = read("js/car/cockpit-rig.js");
  const pins = { getCockpitGlass: "_glassMeshes[kind] ||", getLedStrip: "_ledMeshes[key] ||", getGearDigit: "_gearMeshes[g] ||",
    getSpeedDigit: "_spdMeshes[d] ||", getErsBar: "_oneMeshes.ers ||", getAeroBar: "_oneMeshes[key] ||", _retroDigit: "_retroDigits[n] ||",
    getWheelStatus: "_wheelStatus[unit] ||", getOtLamp: "_oneMeshes[key] ||" };
  for (const [name, guard] of Object.entries(pins))
    assert.ok(lift(rig, name).includes(guard + " _memoMesh("), `${name}: a hit returns before the build closure is allocated`);
});

// ---- perf hunt 2 F2 (2026-10-13) -----------------------------------------------------------------
test("CarMesh.drawRearLights / drawMirrorLights: one draw per car, the old per-light offsets baked into the vertices", () => {
  const M = loadParts();
  const made = [], draws = [];
  M.CarMesh.init({ createMesh: (d) => { const m = { id: made.length, d }; made.push(m); return m; }, freeMesh() {},
    draw: (mesh, mat, opts) => draws.push({ mesh, mat: Float32Array.from(mat), em: opts.emissive }) });
  const mat = new Float32Array([0.8, 0, -0.6, 0,  0, 1, 0, 0,  0.6, 0, 0.8, 0,  120.5, 3.25, -840.75, 1]);
  M.CarMesh.drawRearLights(mat, 0.7);
  M.CarMesh.drawRearLights(mat, 1);
  assert.equal(draws.length, 2, "one draw per call (was three)");
  assert.equal(draws[0].mesh, draws[1].mesh, "the set is built once");
  assert.deepEqual([draws[0].em, draws[1].em], [0.7, 1]);
  // The old path: quad (half-extents w,h at the origin) drawn through mat * T(o). The baked mesh at mat must land
  // on the same world points.
  const xf = (m, x, y, z) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);
  const { ris: R, endplate: E } = M.CarMesh.REAR_LIGHTS, d = draws[0].mesh.d;
  const quad = (w, h) => [[-w, -h], [w, -h], [w, h], [-w, h]];
  const want = [];
  for (const [o, w, h] of [[R, 0.068, 0.082], [[-E[0], E[1], E[2]], 0.030, 0.038], [E, 0.030, 0.038]])
    for (const [x, y] of quad(w, h)) want.push(xf(mat, x + o[0], y + o[1], o[2]));
  assert.equal(d.pos.length, want.length * 3);
  for (let v = 0; v < want.length; v++) {
    const got = xf(mat, d.pos[v * 3], d.pos[v * 3 + 1], d.pos[v * 3 + 2]);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[v][k]) < 1e-6, `vertex ${v}`);
  }
  assert.equal(d.idx.length, 36, "three both-wound quads");
  assert.ok(d.idx.every((i) => i < 12));
  // Mirror lamps: one mesh per anchors RESULT (frozen, cached per team+scale in Car3D), both sides in one draw.
  const a = M.Car3D.mirrorLightAnchors("ferrari", 1), b = M.Car3D.mirrorLightAnchors("mercedes", 1);
  draws.length = 0;
  M.CarMesh.drawMirrorLights(mat, a); M.CarMesh.drawMirrorLights(mat, a); M.CarMesh.drawMirrorLights(mat, b);
  assert.equal(draws.length, 3, "one draw per car (was two)");
  assert.equal(draws[0].mesh, draws[1].mesh, "same anchors, same mesh");
  assert.notEqual(draws[0].mesh, draws[2].mesh);
  const md = draws[0].mesh.d;
  assert.equal(md.pos.length, 24);
  for (let s = 0; s < 2; s++) assert.ok(Math.abs(md.pos[s * 12] - a[s].x) < 1e-12 && Math.abs(md.pos[s * 12 + 1] - (a[s].y - 0.018)) < 1e-12, `side ${s} sits at its anchor`);
});

// ---- #15679 member 3 ---------------------------------------------------------------------------
test("CarMesh.queueMirrorLights: the field's lamps are one shared quad per side, at today's world points (#15679)", () => {
  const M = loadParts();
  const made = [], draws = [];
  const gfx = { createMesh: (d) => { const m = { id: made.length, d }; made.push(m); return m; }, freeMesh() {}, coalesce: true,
    draw: (mesh, mat, opts) => draws.push({ mesh, mat: Float32Array.from(mat), em: opts.emissive, co: opts.coalesce, na: opts.noAlphaWrite }) };
  M.CarMesh.init(gfx);
  const xf = (m, x, y, z) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);
  const mats = [new Float32Array([-0.8, 0, 0.6, 0,  0, 1, 0, 0,  0.6, 0, 0.8, 0,  120.5, 3.25, -840.75, 1]),
    new Float32Array([-1, 0, 0, 0,  0, 0.96, 0.28, 0,  0, -0.28, 0.96, 0,  -30, 1.5, 44, 1])];
  // Two DIFFERENT anchor sets: another team's mirror and a scaled one.
  const sets = [M.Car3D.mirrorLightAnchors("ferrari", 1), M.Car3D.mirrorLightAnchors("mercedes", 1.15)];
  assert.notDeepEqual(sets[0], sets[1], "the two anchor sets differ");
  // Today's world corners: the per-anchors mesh (drawMirrorLights on a backend without runs) through the car matrix.
  gfx.coalesce = false;
  const want = [];
  sets.forEach((a, c) => {
    draws.length = 0; M.CarMesh.queueMirrorLights(mats[c], a);
    assert.equal(draws.length, 1, "no coalesce: the per-anchors mesh, drawn at once (GLX / WGX unchanged)");
    assert.equal(draws[0].co, undefined);
    const d = draws[0].mesh.d;
    for (let v = 0; v < d.pos.length / 3; v++) want.push(xf(mats[c], d.pos[v * 3], d.pos[v * 3 + 1], d.pos[v * 3 + 2]));
  });
  gfx.coalesce = true; draws.length = 0;
  const before = made.length;
  sets.forEach((a, c) => M.CarMesh.queueMirrorLights(mats[c], a));
  assert.equal(draws.length, 0, "queued, not drawn inside the car loop");
  M.CarMesh.flushMirrorLights();
  assert.equal(draws.length, 4, "one record per side per car");
  assert.equal(made.length - before, 1, "ONE shared quad for every anchor set");
  assert.equal(new Set(draws.map((d) => d.mesh)).size, 1, "every record is the same mesh: one run");
  assert.equal(draws.every((d) => d.co === true && d.em === 1 && d.na === true), true, "the rear-light run's material, coalesced");
  const q = draws[0].mesh.d, got = [];
  assert.equal(q.pos.length, 12, "one quad");
  assert.deepEqual([Math.max(...q.pos.filter((_, i) => i % 3 === 1)), Math.max(...q.pos.filter((_, i) => i % 3 === 2))], [0.018, 0.030], "lamp half-height and half-depth");
  assert.deepEqual(Array.from(q.col.slice(0, 3)), [2.3, 1.25, 0.12], "amber, as the per-anchors mesh");
  for (const d of draws) for (let v = 0; v < 4; v++) got.push(xf(d.mat, q.pos[v * 3], q.pos[v * 3 + 1], q.pos[v * 3 + 2]));
  assert.equal(got.length, want.length);
  for (let i = 0; i < want.length; i++) for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[i][k] - want[i][k]) < 1e-4, `corner ${i} axis ${k}: ${got[i][k]} vs ${want[i][k]}`);
  draws.length = 0; M.CarMesh.flushMirrorLights();
  assert.equal(draws.length, 0, "the queue empties at the flush");
});

// ---- perf hunt 2 F3 (2026-10-13) -----------------------------------------------------------------
function tailGlowVm(gfxExtra) {
  const ctx = { console, Math, Object, Array, Float32Array, Uint16Array, Uint32Array, JSON, Number, String, Boolean, isFinite, isNaN, Map, Set, WeakMap, Date };
  ctx.Log = { info() {}, warn() {}, error() {}, debug() {} };
  const g2d = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: "" };
  ctx.document = { createElement: () => ({ width: 0, height: 0, getContext: () => g2d }) };
  vm.createContext(ctx);
  vm.runInContext(read("js/car/cockpit-rig.js"), ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(read("js/car/car-mesh.js"), ctx, { filename: absSrc("js/car/car-mesh.js") });
  const CarMesh = vm.runInContext("CarMesh", ctx);
  const decals = [];
  CarMesh.init(Object.assign({ createMesh: () => ({}), createTexMesh: (d) => ({ geo: d }), createTexture: () => ({ tex: 1 }), draw() {},
    drawDecal: (mesh, m, tex, opts) => decals.push({ mesh, m: Array.from(m), batch: !!opts.batch, glow: opts.glow }) }, gfxExtra));
  return { CarMesh, decals };
}
test("CarMesh tail glows: a decalRuns backend gets the field back to back after the car loop, same matrices, same order", () => {
  const ground = (x) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0.5, 2 * x, 1]);
  const amts = [1, 0.4, 2.5];
  const now = tailGlowVm({});   // GLX / WGX: no decalRuns, drawn at once
  for (let i = 0; i < amts.length; i++) now.CarMesh.drawTailGlow(ground(i * 10), amts[i]);
  assert.equal(now.decals.length, 3, "drawn as they come");
  now.CarMesh.flushTailGlows();
  assert.equal(now.decals.length, 3, "nothing queued");
  const q = tailGlowVm({ decalRuns: true });   // TLX
  for (let i = 0; i < amts.length; i++) q.CarMesh.drawTailGlow(ground(i * 10), amts[i]);
  assert.equal(q.decals.length, 0, "queued, not drawn inside the car loop");
  q.CarMesh.flushTailGlows();
  assert.equal(q.decals.length, 3);
  assert.deepEqual(q.decals.map((d) => d.m), now.decals.map((d) => d.m), "the same matrices in the same order");
  assert.ok(q.decals.every((d) => d.batch && d.glow === 1.6 && d.mesh === q.decals[0].mesh), "one mesh, one opts bag, marked batchable");
  q.CarMesh.flushTailGlows();
  assert.equal(q.decals.length, 3, "a flush empties the queue");
});
test("TLX decal runs: A6's live-record guard, one material per run, and the normal carried in the planar quad's Y column", () => {
  const tlx = read("js/render/three/tlx.js");
  const body = lift(tlx, "_decalAppend");
  assert.match(body, /b\.rec >= 0 && b\.rec < drawList\.n && drawList\[b\.rec\]\.instanced === b/, "the record sentinel guard (A6 fix)");
  assert.match(body, /b\.rec !== drawList\.n - 1 \|\| b\.visible >= BLOB_CAP \|\| drawList\[b\.rec\]\.mat !== mat/, "contiguous, capped, one material");
  assert.match(body, /if \(skipBatches\(\)\) return false;/);
  // Y column := Z x X (columns X = w[0..2], Z = w[8..10]).
  assert.match(body, /nx = w\[9\] \* w\[2\] - w\[10\] \* w\[1\], ny = w\[10\] \* w\[0\] - w\[8\] \* w\[2\], nz = w\[8\] \* w\[1\] - w\[9\] \* w\[0\]/);
  assert.match(body, /a\[o \+ 4\] = nx; a\[o \+ 5\] = ny; a\[o \+ 6\] = nz; a\[o \+ 7\] = 0;/);
  assert.match(tlx, /if \(opts && opts\.batch && _decalAppend\(mesh\.geo, modelMat, mat\)\) return;/, "only batch-marked decals (livery atlases stay per record)");
  assert.match(tlx, /for \(const run of \[_blob, \.\.\._decalRuns\.values\(\)(?:\]\)|, _sheet && )/, "a hidden run is warmed like A6's blob, and so is the rivals' sheet");
  assert.match(gameSource(), /CarMesh\.flushRearLights\(\); CarMesh\.flushTailGlows\(\);[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*carDraw\.flushDecals\(night\);/, "flushed after the car loop, before the livery decals (their old relative order)");
});

test("the field's rear lights: a coalescing backend gets one contiguous run after the car loop; others draw at once (#14441)", () => {
  const field = (gfxExtra) => {
    const M = loadParts(), draws = [];
    M.CarMesh.init(Object.assign({ createMesh: (d) => ({ d }), freeMesh() {},
      draw: (mesh, mat, opts) => draws.push({ mesh, mat: Array.from(mat), opts: { ...opts } }) }, gfxExtra));
    const mat = new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);   // one reused scratch, as tmpMat
    const frame = (em) => {
      draws.length = 0;
      for (let i = 0; i < 22; i++) { draws.push({ body: i }); mat[12] = i * 8; M.CarMesh.queueRearLights(mat, em(i)); }
      M.CarMesh.flushRearLights();
      return draws.slice();
    };
    return { frame, M, draws };
  };
  const tlx = field({ coalesce: true }), run = tlx.frame(() => 1);
  assert.equal(run.length, 44);
  assert.ok(run.slice(0, 22).every((d) => "body" in d), "every body first");
  const lights = run.slice(22);
  assert.ok(lights.every((d) => d.mesh === lights[0].mesh && d.opts.coalesce === true && d.opts.noAlphaWrite === true && d.opts.emissive === 1), "one mesh, one bag");
  assert.deepEqual(lights.map((d) => d.mat[12]), Array.from({ length: 22 }, (_, i) => i * 8), "each car's own matrix, copied");
  tlx.draws.length = 0; tlx.M.CarMesh.flushRearLights();
  assert.equal(tlx.draws.length, 0, "a flush empties the queue");
  assert.deepEqual(tlx.frame((i) => i / 22).slice(22).map((d) => d.opts.emissive), Array.from({ length: 22 }, (_, i) => i / 22), "night: each car's own brightness");
  const plain = field({}).frame(() => 1);
  assert.ok(plain.every((d, i) => i % 2 ? !("coalesce" in d.opts) : "body" in d), "GLX / WGX: right after its body, the plain bag");
});

test("blueWatch.tick gets the pooled _blueCtx, never a per-step literal (issue #1649)", () => {
  const g = gameSource();
  assert.match(g, /const _blueCtx = \{ total: 0, vRef: 0, caution: 0, owed: 0, race: true \}/);
  assert.match(g, /blueWatch\.tick\(player, ranked, _blueCtx, dt\)/);
  assert.equal(/blueWatch\.tick\([^)]*\{/.test(g), false, "a literal is back in the race step");
});

test("car loop: a world-posed rival behind the eye is culled before playerAnchor and sampleAt (perf plan C-10)", () => {
  const code = lift(gameSource(), "render").replace(/\/\/.*$/gm, "").replace(/\s+/g, "");
  const pose = code.indexOf("constrp=renderPosOf(c);");
  const gate = code.indexOf("if(!c.isPlayer&&rp.world)", pose);
  const early = code.indexOf("if(_useHorizontalCull&&dx*_camFwdX+dz*_camFwdZ<-6)continue;", gate);
  const anchor = code.indexOf("playerAnchor(c)", pose);
  const sample = code.indexOf("sampleAt(cS,smp2);", pose);
  assert.ok(pose >= 0 && gate > pose && early > gate, "the cull must use the interpolated world pose, exempt players, and keep the 6 m grace");
  assert.ok(anchor > early, "reject the rival before playerAnchor projects onto the track");
  assert.ok(sample > anchor, "track sampling follows the surviving rival's anchor");
  // Same predicate as the full cull it front-runs (tmpP x/z ARE rp.x/rp.z for a world pose).
  assert.ok(code.includes("if(!rp.world){if(_useHorizontalCull&&dx*_camFwdX+dz*_camFwdZ<-6)continue;"));
});

test("stormFx.step and PostFxOpts.applyLookShed get one refilled bag each, right every frame (#16431)", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const steps = [], looks = [], near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);
  const g = await createGame({ track: "monza", carMeshes: false, onEval(rel, ctx) {
    if (rel === "js/race/storm-flash.js") {
      const mod = ctx.StormFlash;
      ctx.StormFlash = { create() {
        const fx = mod.create(), step = fx.step;
        fx.step = (dt, env) => { steps.push({ bag: env, seen: { ...env } }); return step(dt, env); };
        return fx;
      } };
    } else if (rel === "js/ui/post-fx-opts.js") {
      const mod = ctx.PostFxOpts;
      ctx.PostFxOpts = { ...mod, applyLookShed(po, v) { looks.push({ bag: v, seen: { ...v } }); return mod.applyLookShed(po, v); } };
    }
  } });
  try {
    g.G.gfx.makeFrustumPlanes = () => Array.from({ length: 6 }, () => [0, 0, 0, 1e9]);
    let clock = g.sandbox.performance.now();
    const frame = () => { g.step(1); g.pumpFrame(clock += 1000 / 60); return [steps.at(-1), looks.at(-1)]; };
    steps.length = looks.length = 0;
    const [s1, l1] = frame(), LT = s1.seen.LT;
    LT.bloomMul *= 0.5; LT.flareMul = 0.37; LT.aoStr = 0.4; LT.contactStr = 0.6; LT.grMul *= 0.25;
    const [s2, l2] = frame();
    assert.ok(steps.length >= 2 && looks.length >= 2, "both frames reached both calls");
    assert.ok(steps.every((c) => c.bag === s1.bag), "a fresh stormFx.step bag");
    assert.ok(looks.every((c) => c.bag === l1.bag), "a fresh applyLookShed bag");
    assert.deepEqual(Object.keys(s2.seen).sort(),
      ["LT", "audio", "clamp", "frame", "raceT", "raining", "reduced", "seed", "skyT", "state", "weather"]);
    assert.equal(s2.seen.frame, g.G.frame);
    assert.equal(s2.seen.state, g.G.state);
    assert.equal(s2.seen.weather, "dry");
    assert.equal(s2.seen.raining, false);
    assert.equal(s2.seen.reduced, false);
    assert.equal(s2.seen.clamp(5, 0, 1), 1);
    assert.ok(Number.isFinite(s2.seen.seed));
    assert.equal(s2.seen.raceT, g.G.raceT);
    assert.ok(s2.seen.audio && s2.seen.audio === g.sandbox.GameAudio, "thunder needs the real GameAudio");
    assert.ok(s2.seen.skyT > s1.seen.skyT, "the clock is refilled, not the first frame's");
    assert.deepEqual(Object.keys(l2.seen).sort(), ["bloom", "contact", "flareMul", "godray", "lampVol", "ssao"]);
    assert.ok(l1.seen.bloom > 0 && Math.abs(l2.seen.bloom / l1.seen.bloom - 0.5) < 0.01, `bloom follows BLOOM: ${l1.seen.bloom} -> ${l2.seen.bloom}`);
    assert.equal(l2.seen.flareMul, 0.37);
    near(l2.seen.ssao, 0.95 * 0.4, "ssao"); near(l2.seen.contact, 0.5 * 0.6, "contact");
    assert.ok(l1.seen.godray > 0 && Math.abs(l2.seen.godray / l1.seen.godray - 0.25) < 0.01, `godray: ${l1.seen.godray} -> ${l2.seen.godray}`);
    assert.equal(l2.seen.lampVol, 0, "no lamp beams by day");
    g.G.raceWeather = "rain";
    const [s3] = frame();
    assert.ok(s3.bag === s1.bag && s3.seen.weather === "rain" && s3.seen.raining === true, `the weather is refilled: ${s3.seen.weather} ${s3.seen.raining}`);
  } finally { g.close(); }
});

test("render() calls no Math.hypot: 72 B a call on V8, Math.sqrt none (#16431)", () => {
  const code = lift(gameSource(), "render").replace(/\/\/.*$/gm, "");
  assert.ok(code.length > 20000, "lifted the whole function");
  assert.equal(code.split("Math.hypot").length - 1, 0);
});

test("Collide relaxation stops after a pass that reached no contact (hunt-2 P6)", () => {
  const src = read("js/physics/collide.js");
  const body = lift(src, "resolveCollisions");
  assert.match(body, /if \(pass > 0 && !_colTouched\) break;/);
  assert.match(lift(src, "_colResolvePair"), /if \(!ct\) return;\s*_colTouched = true;/);
});

/* #15551. Bytes per warm call of the cache hits on the car-drawing path. As camera-alloc-7678's census: the
 * optimiser is on, a 64 MB new space holds a whole window, and the lowest of 5 windows drops a late compile.
 * Whole-number clock and colours: a real performance.now() returns one boxed double (16 B) that no caller can
 * avoid, and the interpreter boxes fractional colours. Run optimised AND with --no-opt: the flap set's per-entry
 * closure context (72 B) is only visible before the optimiser removes it, which is how a race starts.
 * Before (2026-12-30, Node 22), B a call, optimised / --no-opt: wheel bag 64 / 64, paint bag 112 / 112,
 * flap set 0 / 72, anchors 880 / 1112, cockpit decal 1008 / 1240. After: 0 everywhere but coOpt under --no-opt
 * (unchanged: the interpreter boxes a fractional number to read it at all), so those rows are held in --opt only. */
function carDrawCensus() {
  const M = loadParts(), res = {};
  const g = M.CarMesh.init.constructor("return globalThis")();   // the VM realm's own global: loadParts gives no handle
  const clock = new Int32Array([1000]);
  g.performance = { now: () => (clock[0] += 1) };
  let made = 0;
  const mesh = () => ({ id: made++ });
  M.CarMesh.init({ createMesh: mesh, createTexMesh: mesh, freeMesh() {} });
  const team = M.Teams.LIST[0], parts = M.Parts.getVisualTiers(M.Parts.getFactorySetup(team), team);
  const style = M.Car3D.aeroStyleOf(parts), lvl = M.Car3D.aeroLevelOf(parts), col = [1, 0, 0], rear = [0, 1, 0];
  const v = carDrawVm(), coOpt = v.carDraw.coOpt;
  v.G.gfx.coalesce = true;
  const wheelBag = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0.12, doubleSided: true };
  const paintBag = { roughness: 0.3, metalness: 0.1, specular: 0.5, clearcoat: 0.4, emissive: 0.3, carPaint: 0.7, sparkle: 0.9, carFinish: true, doubleSided: true };
  const sink = [null];
  const calls = {
    "coOpt wheel bag": () => { sink[0] = coOpt(wheelBag); },
    "coOpt paint bag": () => { sink[0] = coOpt(paintBag); },
    "coOpt both bags": () => { sink[0] = coOpt(wheelBag); sink[0] = coOpt(paintBag); },
    "getAeroFlapSet hit": () => { sink[0] = M.CarMesh.getAeroFlapSet(lvl, col, style, "satin", false, undefined, "paint", rear); },
    "bodyAnchors hit": () => { sink[0] = M.Car3D.bodyAnchors(parts, team.id); },
    "getCockpitDecalMesh hit": () => { sink[0] = M.CarMesh.getCockpitDecalMesh(parts, team.id); },
  };
  for (const [name, call] of Object.entries(calls)) {
    // One shared coOpt, both bag shapes: measured apart, each inlines into its own loop and hides its boxes.
    const run = (n) => { for (let i = 0; i < n; i++) call(); };
    for (let w = 0; w < 4; w++) run(20000);
    const built = made;
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      globalThis.gc();
      const h0 = process.memoryUsage().heapUsed;
      run(20000);
      best = Math.min(best, (process.memoryUsage().heapUsed - h0) / 20000);
    }
    assert.ok(sink[0] && made === built, `${name}: a hit, nothing rebuilt`);
    res[name] = Math.round(best * 10) / 10;
  }
  process.stdout.write(JSON.stringify(res) + "\n");
}
if (CHILD) carDrawCensus();

for (const mode of ["--opt", "--no-opt"]) test(`#15551: the warm car-drawing cache hits (coOpt, flap set, anchors, cockpit decal) allocate nothing (${mode})`, () => {
  const r = spawnSync(process.execPath, [mode, "--expose-gc", "--min-semi-space-size=64", "--max-semi-space-size=64", fileURLToPath(import.meta.url)],
    { env: cleanEnv({ CAR_DRAW_ALLOC_CHILD: "1" }), encoding: "utf8", timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const bytes = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(Object.keys(bytes).length, 6);
  // Under one object a call: V8's smallest is 12-16 B; the census itself (memoryUsage) costs < 1 B a call.
  for (const [name, b] of Object.entries(bytes)) if (mode === "--opt" || !name.startsWith("coOpt")) assert.ok(b < 4, `${name}: ${b} B a call (${JSON.stringify(bytes)})`);
});
