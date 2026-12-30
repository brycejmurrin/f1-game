/* TLX round-2 fixes (TLX-01..03, 06..11). No browser, no GPU (~0.2 s): the behaviours that can run here run against
 * the real tlx-shadow.js with a permissive three/TSL stand-in over the vendored three core; the rest are source pins
 * on tlx.js / tsl-lit.js. A unit test of a backend is not evidence it runs: the follow-up is gpu-census.yml (macos).
 *   TLX-01 dead post chain retried from begin()      TLX-02 shadowStr 0 when the sun pass died
 *   TLX-03 DPR cap on mobileTier                     TLX-06 caster owns a shallow geometry clone
 *   TLX-07 releaseGeometry warm guard                TLX-08 true-LRU material eviction
 *   TLX-09 pack DataArrayTexture drops its CPU copy  TLX-10 window globals behind ?three-devtools=1
 *   TLX-11 hoisted present() closures, cached update range */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { withTlxUtil, seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";


seedTlxUtil();   // TLX files release through TLXUtil at call time (#7334): new Function slices read the global



const TLX = read("js/render/three/tlx.js");
const MATPACK = read("js/render/three/tlx-matpack.js");
const CORE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.core.min.js")).href);

const mk = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : mk()),
  apply: () => mk(), construct: () => mk(), set: () => true,
});
// Real core classes (Scene, InstancedMesh, BufferGeometry...), a permissive stand-in for everything WebGPU-only.
const THREE = new Proxy(CORE, { get: (t, k) => (k in t ? t[k] : mk()) });

function bootShadow(warming = { on: false }) {
  const rendered = [], childLists = [];
  const renderer = { backend: {}, getRenderTarget: () => null, setRenderTarget() {}, autoClear: true,
    render(scene) { rendered.push(scene); childLists.push(scene.children); } };
  const ctx = vm.createContext(withTlxUtil({ window: {}, localStorage: { getItem: () => null }, Log: { warn() {} },
    Float32Array, Math, Array, Object, WeakMap, Map, Set, Number }));
  vm.runInContext(read("js/render/three/tlx-shadow-math.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow-math.js") });
  vm.runInContext(read("js/render/three/tlx-shadow.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow.js") });
  const sys = ctx.window.TLXShaders.shadowSys(THREE, mk(), { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false, softwareGL: false,
    isWarming: () => warming.on });
  return { sys, rendered, warming, childLists };
}

function batchOf(n = 4) {
  const geo = new CORE.BufferGeometry();
  geo.setAttribute("position", new CORE.Float32BufferAttribute(new Float32Array(9), 3));
  geo.setAttribute("instanceTint", new CORE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
  const srcMatrices = new Float32Array(n * 16);
  return { geo, instances: n, srcMatrices };
}
// A caster: the attribute-instanced Mesh (A-H4), drawing a clone of the batch geometry.
const casters = (rendered) => rendered[rendered.length - 1].children.filter((o) => !!(o.geometry && o.geometry.userData.casterOf));
function castOnce(h, batch) {
  h.rendered.length = 0;
  h.sys.shadowBegin(new Float32Array(16));
  h.sys.castInstanced(batch, batch.instances);
  h.sys.shadowEnd();
  return casters(h.rendered);
}

test("TLX-06: the instanced caster draws its own shallow geometry, one caster mesh per geometry", () => {
  const h = bootShadow();
  const b = batchOf();
  const [m] = castOnce(h, b);
  assert.ok(m, "a caster was minted");
  assert.notEqual(m.geometry, b.geo, "not the lit batch's geometry");
  assert.equal(m.geometry.getAttribute("position"), b.geo.getAttribute("position"), "vertex data is shared, not copied");
  assert.equal(m.geometry.getAttribute("instanceTint"), undefined, "depth never reads the lit pass's tint");
  const identity = new CORE.Matrix4();
  let resets = 0;
  for (const matrix of [m.matrix, m.matrixWorld]) {
    matrix.identity = function () { resets++; return CORE.Matrix4.prototype.identity.call(this); };
  }
  assert.equal(castOnce(h, b)[0], m, "the same caster is reused while the geometry is unchanged");
  assert.equal(resets, 0, "moving instance rows needs no object transform reset");
  assert.ok(m.matrix.equals(identity) && m.matrixWorld.equals(identity));
  assert.deepEqual([...h.childLists.at(-1)], [null], "the reused render list releases its caster references after the draw, and keeps its length (#15221)");
  let disposed = 0;
  m.geometry.addEventListener("dispose", () => disposed++);
  h.sys.freeInstanced(b);
  assert.equal(disposed, 1, "freeing the batch disposes the clone, which releases the caster's instanceMatrix buffer");
});

test("TLX-06: a batch that swapped geometry re-mints a caster and disposes the old clone", () => {
  const h = bootShadow();
  const b = batchOf();
  const [m1] = castOnce(h, b);
  let disposed = 0;
  m1.geometry.addEventListener("dispose", () => disposed++);
  b.geo = batchOf().geo;
  const list = castOnce(h, b);
  assert.equal(list.length, 1, "exactly one caster per batch");
  assert.notEqual(list[0], m1);
  assert.equal(disposed, 1);
});

test("TLX-07: releaseGeometry parks idle slots at once, but queues the park while a warm is in flight", () => {
  const h = bootShadow();
  const geo = batchOf().geo;
  const mesh = { geo, count: 3 };
  const park = () => {
    h.rendered.length = 0;
    h.sys.shadowBegin(new Float32Array(16));
    h.sys.castShadow(mesh, null);
    h.sys.shadowEnd();
    return h.rendered[h.rendered.length - 1].children.filter((o) => o.isMesh && !o.isInstancedMesh && o.geometry === geo);
  };
  let [slot] = park();
  assert.ok(slot, "a pooled slot holds the geometry");
  h.warming.on = true;
  let events = 0; slot.addEventListener("dispose", () => events++);
  h.sys.releaseGeometry(geo);
  assert.equal(slot.geometry, geo, "mid-warm the slot keeps its geometry (the compile still holds it)");
  assert.equal(events, 0);
  h.sys.flushDropped();
  assert.equal(slot.geometry, geo, "flush is a no-op while the warm is still running");
  h.warming.on = false;
  h.sys.flushDropped();
  assert.notEqual(slot.geometry, geo, "after the warm the slot is parked");
  assert.equal(events, 1, "and its render object is dropped");
  // a slot re-used for another geometry before the flush is left alone
  h.warming.on = true;
  const geo2 = batchOf().geo;
  [slot] = park();
  h.sys.releaseGeometry(geo);
  slot.geometry = geo2;
  h.warming.on = false;
  h.sys.flushDropped();
  assert.equal(slot.geometry, geo2, "the flush never parks a slot that has since been re-used");
});

test("TLX-08: eviction picks the least recently DRAWN material, never one used this frame", () => {
  const i = TLX.indexOf("function lruVictim");
  assert.notEqual(i, -1, "lruVictim moved — update this test, do not delete it");
  const lruVictim = new Function(`"use strict";${TLX.slice(i, TLX.indexOf("\n      }\n", i) + 8)};return lruVictim;`)();
  const cache = new Map([["road", { __tlxFrame: 7 }], ["old", { __tlxFrame: 2 }], ["mid", { __tlxFrame: 5 }],
    ["cur", { __tlxFrame: 9 }]]);
  assert.equal(lruVictim(cache, 9), "old", "insertion order would have evicted the hot, long-lived 'road' first");
  assert.equal(lruVictim(new Map([["a", { __tlxFrame: 4 }]]), 4), undefined, "everything in use: nothing is evictable");
  assert.equal(lruVictim(new Map([["n", null], ["a", { __tlxFrame: 1 }]]), 4), "n", "a null entry is the oldest");
  assert.match(TLX, /const k = lruVictim\(matCache, _matFrame\);/, "the miss path uses it");
});

test("TLX-01: begin() retries a dead post chain on a 2 s timer, 3-strike cap and truthful health kept", () => {
  const stateStart=TLX.indexOf("      let _postStrikes ="), stateEnd=TLX.indexOf("      const ENV_SIZE",stateStart);
  const deathStart=TLX.indexOf("          if (!painted && post) {",TLX.indexOf("// Post-only death:"));
  const deathEnd=TLX.indexOf("          if (!painted) {",deathStart);
  const bi=TLX.indexOf("        begin(frame) {"), retryStart=TLX.indexOf("          if (_postRebuild && !post && !_warmPending",bi);
  const retryEnd=TLX.indexOf("          _tagSwap();",retryStart);
  assert.ok(stateStart>0&&stateEnd>stateStart&&deathStart>0&&deathEnd>deathStart&&retryStart>bi&&retryEnd>retryStart,"post lifecycle extraction anchors remain production-owned");
  let now=100, builds=0, resizes=0, disposals=0, direct=0;
  const candidate=()=>({dispose(){disposals++;},resize(w,h){assert.equal(w,640);assert.equal(h,360);resizes++;}});
  const c=vm.createContext(withTlxUtil({post:candidate(),opts:{visorFolded:2},painted:false,_warmPending:null,W:640,H:360,presentW:640,presentH:360,
    performance:{now:()=>now},_cancelSoftBlits(){},paintCanvas(){direct++;},persistFail(){},buildPost(){builds++;return candidate();}}));
  vm.runInContext(TLX.slice(stateStart,stateEnd)+";globalThis.status=()=>({strikes:_postStrikes,rebuild:_postRebuild,retryAt:_postRetryAt,health:_postHealth});",c);
  for(let strike=1;strike<=4;strike++){
    c.post=candidate();c.painted=false;
    vm.runInContext(TLX.slice(deathStart,deathEnd),c);
    assert.equal(c.opts.visorFolded,false,"direct fallback releases visor composition");
    const state=c.status();assert.equal(state.strikes,strike);assert.equal(state.rebuild,strike<=3);
    assert.equal(state.retryAt,now+2000,"each post death arms the exact 2 s deadline");
    assert.equal(state.health.state,strike<=3?"recovering":"degraded");
    assert.equal(disposals,strike,"each failed chain retires exactly once");assert.equal(direct,strike,"direct presentation continues after post failure");
    const previousBuilds=builds;
    now=state.retryAt-1;vm.runInContext(TLX.slice(retryStart,retryEnd),c);assert.equal(builds,previousBuilds,"not before deadline");
    now=state.retryAt;c._warmPending=true;vm.runInContext(TLX.slice(retryStart,retryEnd),c);assert.equal(builds,previousBuilds,"never during shared program warm");
    c._warmPending=null;vm.runInContext(TLX.slice(retryStart,retryEnd),c);
    assert.equal(builds,previousBuilds+(strike<=3?1:0));assert.equal(resizes,builds,"successful retry sizes the replacement");
    vm.runInContext(TLX.slice(retryStart,retryEnd),c);assert.equal(builds,previousBuilds+(strike<=3?1:0),"one rebuild per armed death");
  }
});

test("TLX-02: a dead sun pass zeroes the lit shadow strength every frame", () => {
  assert.match(read("js/render/three/tsl-lit.js"), /U\.shadowStr\.value = SHD\.S\.enabled \? PostCommon\.sunShadowStrength\(frame, _tuneT\) : 0;/);
});

test("TLX-03: the DPR cap follows mobileTier (1.5 phone, 2 desktop); only RESOLUTION MAX lifts it (#5222)", () => {
  // The B8 lab (?lab=tlxLite) takes its own cap first; the full table is in render-effective-res.test.mjs.
  const ctx = vm.createContext(withTlxUtil({ location: { search: "" }, URLSearchParams, WeakSet, WeakMap, Math, Object, Number, String }));
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/render/three/tlx-util.js"), "utf8"), ctx, { filename: absSrc("js/render/three/tlx-util.js") });
  vm.runInContext(TLX.replace(/^const TLX = /m, "var TLX = "), ctx, { filename: absSrc("js/render/three/tlx.js") });
  const f = ctx.TLX.dprCapFor;
  assert.deepEqual([f(null, true, 0, 0), f(null, false, 0, 0), f(null, true, 3, 0), f({ dprCap: 1.25 }, true, 0, 0)], [1.5, 2, 3, 1.25]);
});

test("TLX-09: the pack DataArrayTexture drops its CPU copy after the first upload", () => {
  const TLX = MATPACK;   // createTextureArray moved to tlx-matpack.js (#7875 PR B2)
  const i = TLX.indexOf("t.onUpdate = (tex) => { tex.onUpdate = null; tex.image = { data: null");
  assert.notEqual(i, -1);
  const t = new CORE.DataArrayTexture(new Uint8Array(2 * 2 * 4 * 3), 2, 2, 3);
  const size = 2, n = 3;
  new Function("t", "size", "n", `"use strict";${TLX.slice(i, TLX.indexOf("\n", i))}`)(t, size, n);
  t.onUpdate(t);
  assert.equal(t.image.data, null);
  assert.deepEqual([t.image.width, t.image.height, t.image.depth], [2, 2, 3], "dimensions survive");
  assert.equal(t.onUpdate, null, "one-shot");
});

test("TLX-10: window.scene/camera/renderer/THREE only behind ?three-devtools=1", () => {
  const i = TLX.indexOf("window.scene = scene;");
  const guard = TLX.slice(TLX.lastIndexOf("try {", i), i);
  assert.match(guard, /DevFlags\.get\("three-devtools"\)/, "the assignment sits under DevFlags");
  assert.match(read("tests/specs/track-switch-memory.spec.js"), /goto\("\/\?three-devtools=1"\)/, "the spec that reads window.renderer sets it");
});

// The real tsl-lit factory over the permissive stand-in, with uniform()/uniformArray() kept as plain
// { value } holders so updateFrame's uploads can be read back. The shadow subsystem is a lamp-armed stub.
function bootLit({ lampIdx = 2, extras = false } = {}) {
  const ctx = vm.createContext(withTlxUtil({ window: {}, Log: { warn() {} }, Float32Array, Math, Array, Object, Number }));
  for (const f of ["js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/assets.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext(read("js/render/three/tsl-road-marks.js"), ctx, { filename: absSrc("js/render/three/tsl-road-marks.js") });
  vm.runInContext(read("js/render/three/tsl-pbr.js"), ctx, { filename: absSrc("js/render/three/tsl-pbr.js") });
  vm.runInContext(read("js/render/three/tsl-lit.js"), ctx, { filename: absSrc("js/render/three/tsl-lit.js") });
  const holder = (value) => ({ value, setGroup() { return this; } });
  const TSL = new Proxy({}, { get: (t, k) => (k === "uniform" || k === "uniformArray" ? holder : mk()) });
  const S = { enabled: true, carEnabled: false, lampEnabled: true, lampArmed: true, lampIdx, pcssEnabled: false,
    lightVP: new Float32Array(16), carLightVP: new Float32Array(16), lampLightVP: new Float32Array(16) };
  const shadow = { S, sunTex: {}, lampTex: {}, sunSize: 2048, lampSize: 512 };
  if (extras) {
    S.carEnabled = true;
    shadow.carTex = {};
    S.csm = { on: false, valid: [false, false], half: [240, 600], biasK: [1, 1], vp: [new Float32Array(16), new Float32Array(16)] };
    S.lampX = { on: false, slots: [0, 1].map(idx => ({ idx, armed: false, lightVP: new Float32Array(16) })) };
    shadow.x = { csmN: 2, csmTex: [{}, {}], lampN: 2, lampTex: [{}, {}] };
  }
  const lit = ctx.window.TLXShaders.lit(THREE, TSL, { chunks: { hash21: mk(), vnoise: mk(), ignoise: mk() }, shadow, maxLights: 16 });
  return { lit, U: lit.uniforms, S };
}
const litFrame = () => ({ sunDir: [0, 1, 0], sunColor: [1, 1, 1], lights: new Array(15 * 3).fill(0), tune: null });

// 1b-F3 (hunt 3): SHD.S.lampIdx is a slot of the FORWARD frame.lights; the mirror re-ranks its own list
// (FrameLights.viewLights), so it names another lamp there. GLX gated it in #1281 (glx.js _lampOn); TLX did not.
test("1b-F3: the TLX mirror pass uploads the lamp shadow OFF; the main pass after it re-arms", () => {
  const { lit, U } = bootLit({ lampIdx: 2 });
  lit.updateFrame(litFrame(), true);   // tlx.js mirrorBegin
  assert.equal(U.lampShadowOn.value, 0, "no forward-slot lamp shadow in the mirror's re-ranked list");
  lit.updateFrame(litFrame());         // tlx.js begin (the main pass)
  assert.equal(U.lampShadowOn.value, 1);
  assert.equal(U.lampShadowIdx.value, 2);
  const mb = TLX.slice(TLX.indexOf("mirrorBegin(frame, w, h, rearView) {"), TLX.indexOf("mirrorEnd() {"));
  assert.match(mb, /lit\.updateFrame\(frame, true\)/, "mirrorBegin passes the mirror flag");
});

test("shadow uniforms copy only matrices sampled by the pass and refresh immediately on reactivation", () => {
  const { lit, U, S } = bootLit({ extras: true });
  const frame = litFrame(), slots = S.lampX.slots;
  const matrices = {
    lightVP: S.lightVP, carLightVP: S.carLightVP, csmVP0: S.csm.vp[0], csmVP1: S.csm.vp[1],
    lampShadowVP: S.lampLightVP, lampXVP0: slots[0].lightVP, lampXVP1: slots[1].lightVP,
  };
  const copied = [];
  for (const [key, src] of Object.entries(matrices)) {
    const m = U[key].value, copy = m.fromArray.bind(m);
    m.fromArray = (a) => { copied.push(key); assert.equal(a, src); return copy(a); };
  }
  function pass(expected, mirror = false) {
    copied.length = 0;
    for (const m of Object.values(matrices)) m[12] += 7;
    lit.updateFrame(frame, mirror);
    assert.deepEqual(copied.sort(), expected.sort());
    for (const key of copied) assert.deepEqual(U[key].value.elements, Array.from(matrices[key]));
  }
  S.enabled = false;
  pass([], true);
  pass(["lampShadowVP"]);
  S.enabled = S.carArmed = S.csm.on = S.lampX.on = true;
  S.csm.valid[1] = slots[0].armed = true;
  pass(["lightVP", "carLightVP", "csmVP1", "lampShadowVP", "lampXVP0"]);
  S.csm.valid[0] = slots[1].armed = true;
  pass(["lightVP", "carLightVP", "csmVP0", "csmVP1"], true);
  frame.sunColor = [0, 0, 0];
  pass(["lampShadowVP", "lampXVP0", "lampXVP1"]);
  frame.sunColor = [1, 1, 1];
  pass(Object.keys(matrices));
});

// 5-F5 (hunt 3): game.js calls gfx.resize() every rendered frame and begin()'s resizeNow() then cancels the
// rAF it scheduled — one requestAnimationFrame + cancelAnimationFrame per frame for nothing.
test("5-F5: while begin() drives the frame, resize() schedules no rAF; with no begin() it still does", () => {
  const fnBody = (name) => {
    const m = TLX.match(new RegExp(`function\\s+${name}\\s*\\(\\)\\s*\\{`));
    let i = m.index + m[0].length, depth = 1;
    const start = i;
    for (; depth; i++) { if (TLX[i] === "{") depth++; else if (TLX[i] === "}") depth--; }
    return TLX.slice(start, i - 1);
  };
  const decl = TLX.match(/let _resizeRaf = 0, _resizeNow = false[^;]*;/);
  assert.ok(decl, "resize state moved");
  const bi = TLX.indexOf("        begin(frame) {");
  const beginHead = TLX.slice(bi, TLX.indexOf("\n", TLX.indexOf("resizeNow();", bi) + 13));
  assert.match(beginHead, /resizeNow\(\);/);
  const tail = beginHead.slice(beginHead.indexOf("resizeNow();"));
  const sim = new Function("requestAnimationFrame", "cancelAnimationFrame", `"use strict";
    ${decl[0]}
    let _warmPending = null, applied = 0;
    const cssSizeCache = { markDirty() {} };
    function applyResize() { applied++; }
    function resize() {${fnBody("resize")}}
    function resizeNow() {${fnBody("resizeNow")}}
    const begin = () => { ${tail.replace(/\/\/.*$/gm, "")} };
    return { resize, begin, applied: () => applied };`);
  const rafs = new Map(); let next = 0, scheduled = 0, cancelled = 0;
  const t = sim((fn) => { scheduled++; rafs.set(++next, fn); return next; }, (id) => { cancelled++; rafs.delete(id); });
  for (let f = 0; f < 10; f++) { t.resize(); t.begin(); }   // game.js render(): gfx.resize(), then gfx.begin()
  assert.ok(scheduled <= 1, `rAFs scheduled over 10 drawn frames: ${scheduled}`);
  assert.equal(t.applied(), 10, "begin() still applies the size every frame");
  t.resize(); t.resize();                                     // a menu: no begin() any more
  assert.equal(scheduled - cancelled, 1, "a resize with no begin() to own it still schedules one rAF");
  for (const fn of rafs.values()) fn();
  assert.equal(t.applied(), 11);
});

test("TLX-11: present()'s failure-ladder closures are hoisted; update ranges reuse one object per attribute", () => {
  const pi = TLX.indexOf("present(opts) {");
  const present = TLX.slice(pi, TLX.indexOf("__tlx: TLXDebug.create(", pi))   // the __tlx block moved to tlx-debug.js (#6821);
  for (const n of ["persistFail", "paintCanvas", "dropTo"]) {
    assert.ok(!new RegExp("const " + n + " = ").test(present), n + " is no longer re-created per present()");
    assert.ok(new RegExp("const " + n + " = ").test(TLX), n + " exists once, hoisted");
  }
  assert.match(present, /paintCanvas\(this\)/);
  // behaviour of the shared range helper
  const hi = TLX.indexOf("function setRange0");
  const setRange0 = new Function(`"use strict";${TLX.slice(hi, TLX.indexOf("\n  }\n", hi) + 4)};return setRange0;`)();
  const attr = new CORE.InstancedBufferAttribute(new Float32Array(64), 16);
  setRange0(attr, 32); const first = attr.updateRanges[0];
  attr.clearUpdateRanges();                      // what three does after an upload
  setRange0(attr, 48);
  assert.equal(attr.updateRanges.length, 1);
  assert.equal(attr.updateRanges[0], first, "no new {start,count} object per frame");
  assert.deepEqual({ ...attr.updateRanges[0] }, { start: 0, count: 48 });
  assert.ok(!/addUpdateRange\(0, n \* 16\)/.test(read("js/render/three/tlx-shadow.js")));
});

test("setRange0 rewrites the same range without length=0 between same-frame calls", () => {
  // _blobAppend / _decalAppend / _coAppend call setRange0 once per instance
  // before three's clearUpdateRanges. length=0 drops V8's backing store and
  // the following push allocates a new one (~150 B) on every call.
  const hi = TLX.indexOf("function setRange0");
  const setRange0 = new Function(`"use strict";${TLX.slice(hi, TLX.indexOf("\n  }\n", hi) + 4)};return setRange0;`)();
  const attr = { updateRanges: [] };
  let pushes = 0;
  const ur = attr.updateRanges;
  const push = ur.push.bind(ur);
  ur.push = (x) => { pushes++; return push(x); };
  setRange0(attr, 16);
  setRange0(attr, 32);
  assert.equal(pushes, 1, "a second write before three clears must not push again");
  assert.equal(attr.updateRanges.length, 1);
  assert.equal(attr.updateRanges[0].count, 32);
  assert.equal(attr.updateRanges[0].start, 0);
});

test("createTexMesh uses Uint16 indices at or under 65535 verts and Uint32 above", () => {
  const m = TLX.match(/createTexMesh\(data\) \{/);
  assert.ok(m, "createTexMesh moved");
  let depth = 1, i = m.index + m[0].length;
  for (; i < TLX.length && depth; i++) {
    if (TLX[i] === "{") depth++;
    else if (TLX[i] === "}") depth--;
  }
  const body = TLX.slice(m.index + m[0].length, i - 1);
  const THREE = CORE;
  const _meshMade = { tex: 0 };
  const noopMesh = () => ({ noop: true });
  const _regGeo = (g) => g;
  const ChunkBins = { indexWidth: (n) => (n > 65535 ? 4 : 2) };   // chunk-bins.js is its own unit (chunk-bins-index-width-7926)
  const createTexMesh = eval("(function(data){" + body + "})");
  const mesh = (vCount) => createTexMesh({
    pos: new Float32Array(vCount * 3),
    nrm: new Float32Array(vCount * 3),
    uv: new Float32Array(vCount * 2),
    idx: [0, 1, 2],
  });
  assert.ok(mesh(3).geo.index.array instanceof Uint16Array, "a decal fits in 16-bit indices");
  assert.ok(mesh(65535).geo.index.array instanceof Uint16Array, "65535 verts is still Uint16");
  assert.ok(mesh(65536).geo.index.array instanceof Uint32Array, "65536 verts needs Uint32");
  assert.equal(mesh(3).geo.index.array[2], 2);
});

test("pruneGeoRegistry's cold walk visits each geometry without requesting an iterator", () => {
  const m = TLX.match(/function pruneGeoRegistry\(now\) \{/);
  assert.ok(m, "pruneGeoRegistry moved");
  let depth = 1, i = m.index + m[0].length;
  for (; i < TLX.length && depth; i++) {
    if (TLX[i] === "{") depth++;
    else if (TLX[i] === "}") depth--;
  }
  const body = TLX.slice(m.index + m[0].length, i - 1);
  const _geoReg = [];
  let visited = 0;
  for (let n = 0; n < 4000; n++) _geoReg.push({ deref() { visited++; return this; } });
  // A whole-process heap delta also counts unrelated V8 compilation/GC work.
  // Trap the actual regression (for-of's iterator protocol) deterministically,
  // and count dereferences so a no-op prune cannot satisfy the guard.
  _geoReg[Symbol.iterator] = () => { throw new Error("cold prune requested an iterator"); };
  let _geoPruneAt = -Infinity;
  const prune = eval("(function(now){" + body + "})");
  prune(0);
  assert.equal(_geoReg.length, 4000, "live refs stay");
  assert.equal(visited, 4000, "every registered geometry is visited");
});

// Batched decal runs own a render object and instance buffer separately from
// their source geometry. Exercise the actual backend functions and vendored
// Three classes: disposing geometry alone cannot release that second owner.
function tlxFunction(name) {
  const start = TLX.indexOf('      function ' + name + '(');
  assert.ok(start >= 0, name + ' exists');
  const next = TLX.indexOf('\n      function ', start + 1);
  return TLX.slice(start, next);
}
function decalRunHarness() {
  const start = TLX.indexOf('      const _decalRuns = new Map();');
  const end = TLX.indexOf('      // R1 (perf hunt 3)', start);
  const dropStart = TLX.indexOf('      const _dropQueue = [];');
  const dropEnd = TLX.indexOf('      // (geometry, material, OCCURRENCE)', dropStart);
  return new Function('THREE', `
    const scene = new THREE.Scene(), _instRegistry = [], meshPool = [], meshByGeo = new Map();
    const _instRootOn = false, instRoot = null, _instAdd = (m) => scene.add(m), _instRemove = (m) => scene.remove(m), _instShow = () => {};   // #3104 F3 helpers: the scene.add arm
    const shadowSys = null, BLOB_CAP = 8, window = {}, renderer = {};
    let _warmPending = false, _sceneRenders = 0;
    const skipBatches = () => false, _coDrop = () => {};
    const drawList = []; drawList.n = 0;
    const setRange0 = () => {}, pushRec = () => { drawList.n++; };
    ${tlxFunction('disposeInstancedObject')}
    ${TLX.slice(start, end)}
    ${TLX.slice(dropStart, dropEnd)}
    return { append: _decalAppend, free: disposeGeometry, scene, registry: _instRegistry,
      size: () => _decalRuns.size, warm: on => { _warmPending = on; },
      flush: flushDropped };
  `)(CORE);
}
for (const warming of [false, true]) {
  test(`freed batched decal geometries leave no runs or instance buffers, warming=${warming}`, () => {
    const h = decalRunHarness(), mat = new CORE.MeshBasicMaterial(), matrix = new CORE.Matrix4().elements;
    let disposed = 0;
    const meshes = [];
    for (let i = 0; i < 40; i++) {
      const geo = new CORE.BufferGeometry();
      assert.equal(h.append(geo, matrix, mat), true);
      const mesh = h.registry.at(-1); meshes.push(mesh);
      mesh.addEventListener('dispose', () => disposed++);
      h.warm(warming); h.free(geo);
      if (warming) assert.equal(mesh.geometry, geo, 'compile keeps its inputs until settled');
      h.warm(false); h.flush();
    }
    assert.equal(h.size(), 0, '40 freed source geometries must leave no strong geometry -> run entries');
    assert.equal(h.registry.length, 0, 'hidden runs must leave the per-frame registry');
    assert.equal(h.scene.children.length, 0);
    for (const mesh of meshes) { assert.equal(mesh.geometry, null); assert.equal(mesh.material, null); }
    assert.equal(disposed, 40, 'each instance buffer/render object released once');
  });
}

// #5699 row 10: a drop during a warm is queued once per mesh through a flag (it was _dropQueue.some(), O(n^2) over a
// warm's drops); the flag clears when the queue flushes, so a later warm can queue the mesh again.
test("warm drops queue each mesh once by flag, and the flush clears it (#5699 row 10)", () => {
  const dropStart = TLX.indexOf('      const _dropQueue = [];');
  const dropEnd = TLX.indexOf('      // (geometry, material, OCCURRENCE)', dropStart);
  const h = new Function('THREE', `
    const scene = new THREE.Scene(), _instRegistry = [], meshPool = [], meshByGeo = new Map();
    const _instRootOn = false, instRoot = null, _instRemove = (m) => scene.remove(m);
    const window = {}, renderer = {};
    let _warmPending = false, _sceneRenders = 0;
    ${TLX.slice(dropStart, dropEnd)}
    return { drop: dropWrapper, flush: flushDropped, queue: _dropQueue, warm: (on) => { _warmPending = on; }, scene };
  `)(CORE);
  const meshes = [];
  for (let i = 0; i < 50; i++) { const m = new CORE.Mesh(new CORE.BufferGeometry(), new CORE.MeshBasicMaterial()); h.scene.add(m); meshes.push(m); }
  let disposed = 0;
  for (const m of meshes) m.addEventListener('dispose', () => disposed++);
  h.warm(true);
  for (let r = 0; r < 3; r++) for (const m of meshes) h.drop(m);
  assert.equal(h.queue.length, 50, 'three drops of 50 meshes queue 50 entries');
  assert.ok(meshes.every((m) => m.__tlxQueued === true));
  assert.equal(disposed, 0, 'nothing is released while the warm holds its inputs');
  h.warm(false); h.flush();
  assert.equal(h.queue.length, 0);
  assert.equal(disposed, 50, 'each queued mesh drops exactly once at the flush');
  assert.ok(meshes.every((m) => m.__tlxQueued === false), 'the flush clears the flag');
  h.warm(true); h.drop(meshes[0]);
  assert.equal(h.queue.length, 1, 'a later warm can queue the mesh again');
});

// #5699 row 12: capturePixels on GL reads what the canvas holds. Under the spatial upscale without fixed targets the
// canvas is presentW x presentH while the render size W x H is smaller, and reading W x H cropped Photo/Screenshot.
test("GL capturePixels reads the drawing buffer's size, not the render size (#5699 row 12)", async () => {
  const a = TLX.indexOf('        capturePixels() {'), b = TLX.indexOf('        awaitSoftPresent(timeoutMs) {', a);
  assert.ok(a > 0 && b > a, 'capturePixels moved — update this test');
  const mk = new Function('ownGL', 'fixed', 'W', 'H', 'presentW', 'presentH', `"use strict";
    const renderer = {}, reads = [];
    const fixedActive = () => fixed;
    const readGlCapture = async (gl, w, h) => { reads.push([w, h]); return { width: w, height: h }; };
    const _captureRT = () => null, _readLdr = null;
    const api = { ${TLX.slice(a, b)} };
    return { api, reads };`);
  // renderScale 0.7 under the upscale: render 591x273, canvas 844x390.
  const up = mk({ readPixels() {}, drawingBufferWidth: 844, drawingBufferHeight: 390 }, false, 591, 273, 844, 390);
  assert.deepEqual(await up.api.capturePixels(), { width: 844, height: 390 });
  // No drawing-buffer size reported (a stub GL): the old choice stands.
  const plain = mk({ readPixels() {} }, false, 591, 273, 844, 390);
  assert.deepEqual(await plain.api.capturePixels(), { width: 591, height: 273 });
  const fixed = mk({ readPixels() {} }, true, 591, 273, 844, 390);
  assert.deepEqual(await fixed.api.capturePixels(), { width: 844, height: 390 });
});

// #5699 row 15: a near-black soft-blit read is held back (a warming RT), but a scene that really is black must present:
// the third dark read in a row is shown and notifies awaitSoftPresent instead of letting it wait out 15 s.
test("soft blit: three dark reads in a row present and notify; a bright read presents at once (#5699 row 15)", async () => {
  const SOFT = read("js/render/three/tlx-softblit.js");
  const a = SOFT.indexOf('function _startSoftBlitRead(req) {');
  const b = SOFT.indexOf('const SOFT_READ_STALE_MS', a);
  assert.ok(a > 0 && b > a, '_startSoftBlitRead moved — update this test');
  const h = new Function(`"use strict";
    let _softReadPending = false, _softReadSince = 0, _softReadEpoch = 0, _softShownGen = 0, _softDarkRun = 0;
    let _softReadLastMs = 0, _softReadFails = 0, _softReadLastErr = null, _softImg = null, maxPx = 0, notes = 0, puts = 0;
    const _displayCanvas = { width: 4, height: 2 };
    const _displayCtx = { createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData() { puts++; } };
    const renderer = { readRenderTargetPixelsAsync: () => Promise.resolve(new Uint8Array(32)) };
    const _unstrideIntoSoft = () => maxPx;
    const _softBlitNotify = () => { notes++; };
    const _finishSoftBlitRead = () => { _softReadPending = false; };
    ${SOFT.slice(a, b)}
    return { read: (gen) => { _startSoftBlitRead({ rt: {}, w: 4, h: 2, gen, epoch: 0 }); return new Promise((r) => setTimeout(r, 0)); },
      set: (v) => { maxPx = v; }, st: () => ({ notes, puts, shown: _softShownGen }) };`)();
  h.set(0);
  await h.read(1); await h.read(2);
  assert.deepEqual(h.st(), { notes: 0, puts: 0, shown: 0 }, 'two dark reads are held back');
  await h.read(3);
  assert.deepEqual(h.st(), { notes: 1, puts: 1, shown: 3 }, 'the third dark read in a row presents');
  await h.read(4);
  assert.deepEqual(h.st(), { notes: 1, puts: 1, shown: 3 }, 'the run restarts after a present');
  h.set(200);
  await h.read(5);
  assert.deepEqual(h.st(), { notes: 2, puts: 2, shown: 5 }, 'a bright read presents at once');
});

test("TLX direct soft present matches the overlay during garage and post recovery (#9692)", async () => {
  const blitSize = TLX.indexOf("      function _blitAsked(");
  const blitEnd = TLX.indexOf("      // three pads copyTextureToBuffer", blitSize);
  const paint = TLX.indexOf("      const paintCanvas =");
  const paintEnd = TLX.indexOf("      const dropTo =", paint);
  const present = TLX.indexOf("          let painted = false;", paintEnd);
  const presentEnd = TLX.indexOf("          if (!painted) {", present);
  assert.ok(blitSize > 0 && blitEnd > blitSize && paint > 0 && paintEnd > paint && present > 0 && presentEnd > present);

  const shown = [], reads = [], frames = [], errors = [];
  const display = {
    width: 100, height: 50, setAttribute() {},
    getContext: () => ({
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (img) => shown.push([img.width, img.height, img.data[0]]),
    }),
  };
  let target = null, postDisposed = 0;
  const renderer = {
    setRenderTarget(rt) { target = rt; },
    readRenderTargetPixelsAsync(_rt, _x, _y, w, h) {
      return new Promise((finish) => reads.push({ w, h, finish }));
    },
  };
  const harness = new Function("THREE", "renderer", "document", "draw", "errors", "TLXUtil", `
    ${read("js/render/shared/soft-waiters.js")}
    ${read("js/render/three/tlx-softblit.js")}
    const W = 72, H = 36, _xr = { paint: () => false }, scene = {}, camera = {};
    const TSL = {}, lit = null, fx = null, pinSkyMaterial = () => {}, skyCacheStep = () => {}, skyMesh = null;
    const _renderTimed = draw, _soft = TLXSoftBlit.create({ renderer });
    const _queueSoftBlit = (rt) => _soft.queue(rt), _cancelSoftBlits = () => _soft.cancel();
    _soft.setEnabled(true);
    const _displayCanvas = _soft.mount({ parentNode: { insertBefore() {} } });
    const nullMirrorSkip = () => false, persistFail = (e) => errors.push(e.message), postFailure = () => {};
    let _blitRT, _blitIdle, _blitT, _gpuLastOperation, _captureSource, _postRetryAt, _postRebuild, _postStrikes = 0, _postCleanN = 0;
    const postClean = () => {};   // the strike reset (gap-tlx F4): render-final-contracts runs the real one
    let _softBlit = true, _captureDraw = false, post = null;
    const baySmooth = () => false;   // #15769: a soft blit is never a smoothed bay frame (paintBay below)
    ${TLX.slice(blitSize, blitEnd)}
    ${TLX.slice(paint, paintEnd)}
    function frame(noEnv) {
      const opts = {}, _postF = { proj: true, noEnv }, photoFocus = false;
      ${TLX.slice(present, presentEnd)}
      return painted;
    }
    return {
      frame, soft: _soft,
      setPost: (p) => { post = p; },
      setCaptureOnly: (on) => { _softBlit = false; _captureDraw = on; },
    };
  `)(CORE, renderer, { createElement: () => display }, () => frames.push(target), errors, TLXUtil);
  const complete = async (index, red) => {
    const { w, h, finish } = reads[index];
    finish(new Uint8Array(256 * Math.ceil(w * 4 / 256) * h).fill(red));
    await new Promise((resolve) => setImmediate(resolve));
  };

  harness.soft.queue({ width: 72, height: 36 });
  await complete(0, 200);
  assert.deepEqual(shown, [], "a mismatched bright read never reaches the overlay");

  assert.equal(harness.frame(true), true);
  await complete(1, 180);
  assert.deepEqual(shown, [[100, 50, 180]], "the garage paints the present-sized overlay");

  harness.frame(true);
  harness.soft.cancel();
  // Two backing size changes can give the old read the right dimensions again.
  Object.assign(display, { width: 72, height: 36 });
  Object.assign(display, { width: 100, height: 50 });
  harness.setPost({
    tagOn: () => false, sceneTarget: () => ({ width: 72, height: 36 }),
    present() { throw new Error("post failed"); },
    dispose() { postDisposed++; },
  });
  assert.equal(harness.frame(false), true);
  assert.deepEqual(errors, ["post failed"]);
  assert.equal(postDisposed, 1);
  assert.equal(harness.soft.pending(), true);
  await complete(2, 160);
  assert.deepEqual(shown, [[100, 50, 180]], "invalidated read cannot repaint after resize");
  assert.equal(harness.soft.pending(), true, "the obsolete completion does not release the new read's gate");
  await complete(3, 220);
  assert.deepEqual(shown, [[100, 50, 180], [100, 50, 220]], "the same-frame post fallback paints before the next resize");
  assert.equal(harness.soft.state(true).shownGen, 4);

  harness.setCaptureOnly(true);
  harness.frame(true);
  assert.deepEqual([frames.at(-1).width, frames.at(-1).height], [72, 36], "capture-only keeps render dimensions");
  assert.equal(reads.length, 4);
  harness.setCaptureOnly(false);
  harness.frame(true);
  assert.equal(frames.at(-1), null, "native direct presentation draws to the canvas");
});

test("#11341 R3: a throwing PCSS blocker setup disposes its render target and material", () => {
  const rts = [], mats = [];
  class RT extends CORE.RenderTarget { constructor(...a) { super(...a); this.disposed = 0; rts.push(this); } dispose() { this.disposed++; super.dispose(); } }
  class BMat { constructor() { this.disposed = 0; mats.push(this); } dispose() { this.disposed++; } }
  const T = new Proxy(CORE, { get: (t, k) => k === "RenderTarget" ? RT : k === "MeshBasicNodeMaterial" ? BMat
    : k === "QuadMesh" ? class { constructor() { throw new Error("no QuadMesh"); } } : (k in t ? t[k] : mk()) });
  const renderer = { backend: {}, getRenderTarget: () => null, setRenderTarget() {}, autoClear: true, render() {} };
  const ctx = vm.createContext(withTlxUtil({ window: {}, localStorage: { getItem: () => null }, Log: { warn() {} },
    Float32Array, Math, Array, Object, WeakMap, Map, Set, Number }));
  vm.runInContext(read("js/render/three/tlx-shadow-math.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow-math.js") });
  vm.runInContext(read("js/render/three/tlx-shadow.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow.js") });
  ctx.window.TLXShaders.shadowSys(T, mk(), { renderer, isWebGPU: () => false, isMobile: false, softwareGL: false, isWarming: () => false });
  const blocker = rts.filter((rt) => rt.texture?.name === "TLXSunBlocker");
  assert.equal(blocker.length, 1, "the colour-PCSS leg built the blocker target before the throw");
  assert.equal(blocker[0].disposed, 1, "the catch disposed it");
  const bmat = mats.filter((m) => typeof m.customProgramCacheKey === "function" && m.customProgramCacheKey() === "tlx-blocker-gl");
  assert.equal(bmat.length, 1);
  assert.equal(bmat[0].disposed, 1, "and the blocker material");
});

/* #15769: which frames baySmooth() / paintCanvas() (tlx.js, run here over a stub renderer) end in resolveBay(). A phone's
 * canvas has no MSAA and its garage (noEnv) frames skip the post chain, so the car's edges had no smoothing at all. */
const bayAt = TLX.indexOf("      const baySmooth = "), bayEnd = TLX.indexOf("      const dropTo =", bayAt);
assert.ok(bayAt > 0 && bayEnd > bayAt, "the baySmooth / paintCanvas needles moved: check this test, not the code");

/** One paintCanvas() on a phone garage frame, with `over` changing single facts. */
function paintBay(over = {}) {
  const f = { mobile: true, noEnv: true, softAdapter: false, softBlit: false, softwareGL: false, xr: false, viz: null, post: true, capture: false, throws: false, ...over };
  const log = [];
  const rt = { width: 1704, height: 786 };
  const post = f.post ? { resolveBay: (t) => { if (f.throws) throw new Error("resolve"); log.push(["fxaa", t]); } } : null;
  const run = new Function("f", "post", "log", "rt", `
    const _tier = { mobile: f.mobile }, _postF = { noEnv: f.noEnv, proj: true }, softwareGL = f.softwareGL, _xrActive = f.xr, vizMat = f.viz;
    const softGpu = () => f.softAdapter || f.softBlit, _softBlit = f.softBlit, _displayCanvas = null, _captureDraw = f.capture;
    const scene = {}, camera = {}, W = 852, H = 393, _xr = { paint: () => f.xr }, pinSkyMaterial = () => {}, _rearmRuns = () => {}, _queueSoftBlit = () => log.push(["softblit"]);
    let _gpuLastOperation = "", _captureSource = "stale", target = "unset";
    const renderer = { domElement: { width: rt.width, height: rt.height }, setRenderTarget(t) { target = t; } };
    const _ensureBlitRT = (w, h) => { log.push(["rt", w, h]); return rt; };
    const _renderTimed = () => log.push(["scene", target]);
    ${TLX.slice(bayAt, bayEnd)}
    paintCanvas({});
    return _captureSource;
  `);
  return { source: run(f, post, log, rt), log, rt };
}

test("#15769: a phone garage frame draws the scene once into a canvas-sized target, then one FXAA pass", () => {
  const { source, log, rt } = paintBay();
  assert.deepEqual(log, [["rt", 1704, 786], ["scene", rt], ["fxaa", rt]], "canvas-sized, not the 852x393 render size");
  assert.equal(source, "post", "a screenshot replays the resolve, so a saved photo is the smoothed picture");
  assert.equal(paintBay({ capture: true }).source, "post", "the same for a capture draw");
});

test("#15769: every other direct frame keeps the canvas path", () => {
  for (const [name, over] of [["desktop (its canvas has MSAA)", { mobile: false }], ["a world frame after post failed", { noEnv: false }],
    ["software GL (its garage stays direct)", { softwareGL: true }], ["the ?viz= bisect", { viz: {} }], ["no post chain", { post: false }]]) {
    const { source, log } = paintBay(over);
    assert.deepEqual(log, [["scene", null]], name);
    assert.equal(source, "canvas", name);
  }
  assert.deepEqual(paintBay({ softBlit: true }).log.map((x) => x[0]), ["rt", "scene", "softblit"], "the soft blit keeps its own readback");
  assert.deepEqual(paintBay({ softAdapter: true }).log, [["scene", null]], "a software adapter without the blit");
  assert.deepEqual(paintBay({ xr: true }).log, [], "XR paints its own layer");
});

test("#15769: a throwing resolve reaches present()'s ladder, which repaints with post gone", () => {
  assert.throws(() => paintBay({ throws: true }), /resolve/);
  assert.deepEqual(paintBay({ post: false }).log, [["scene", null]]);
});

test("#15769: the garage warm compiles against the smoothed frame's own target and program", async () => {
  const from = TLX.indexOf("        if (garageSceneOnly) {"), to = TLX.indexOf("        pinSkyMaterial();\n        mintLateLit();", from);
  assert.ok(from > 0 && to > from, "the garage warm needles moved: check this test, not the code");
  const warm = async (bay) => {
    const log = [];
    await new Function("log", "bay", `return (async () => {
      const garageSceneOnly = true, lit = null, fx = null, scene = {}, camera = {}; let _gpuLastOperation = "", target;
      const renderer = { setMRT() {}, setRenderTarget(t) { target = t; }, async compileAsync() { log.push(target); } };
      const baySmooth = () => bay, bayTarget = () => "bay", softOutRT = () => "soft", warmShowSky = () => {}, _coWarm = async () => {};
      const post = { async warmBay() { log.push("fxaa"); } };
      ${TLX.slice(from, to)}
    })()`)(log, bay);
    return log;
  };
  assert.deepEqual(await warm(true), ["bay", "fxaa"]);
  assert.deepEqual(await warm(false), ["soft"], "the soft path warms as before");
});
