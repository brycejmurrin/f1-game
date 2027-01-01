/* tlx-r187-contracts.test.mjs — what TLX assumes about the vendored three.js r187 (audit W11, 2026-11-10).
 * Each test runs the REAL vendored bundle (vendor/three-0.187.0) and, where it can, the real TLX code over the
 * no-op WebGL2 context (tests/helpers/fake-webgl2.mjs). No GPU: a pass here is not evidence the WebGPU leg runs
 * on a phone (AGENTS.md §Seeing the game). Scissor warm (finding 1): tlx-hunt4b.test.mjs A-W1. Clean-refusal
 * fall-through (3): renderer-boot-timeout.test.mjs. adapter.info.isFallbackAdapter on WGX (5): webgpu-lifecycle.
 * Run: node --test tests/unit/tlx-r187-contracts.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { withTlxUtil } from "../helpers/tlx-util-vm.mjs";   // TLX files release through TLXUtil (#7334)
import { ROOT, read } from "../helpers/root.mjs";




const TLX = read("js/render/three/tlx.js");
const MIRROR_REL = read("js/render/three/tlx-mirror-release.js");   // releaseGeoMirrors since #9718 m2
const CHUNKED = read("js/render/three/tlx-chunked.js");
const code = (s) => s.replace(/^[ \t]*\/\/.*$/gm, "");

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);

function chunkedSys(ctx) {
  const sb = { window: {}, localStorage: { getItem: () => null }, Frustum: {},
    Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array, Int32Array, Math };
  vm.createContext(withTlxUtil(sb));
  vm.runInContext(CHUNKED, sb, { filename: absSrc("js/render/three/tlx-chunked.js") });
  return sb.window.TLXShaders.chunked(THREE, ctx);
}
function sharedGeos(n) {
  const attrs = {
    position: new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    normal: new THREE.BufferAttribute(new Int16Array([0, 32767, 0, 0, 32767, 0, 0, 32767, 0, 0, 32767, 0]), 4, true),
    color: new THREE.BufferAttribute(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]), 4, true),
  };
  const geos = [];
  for (let i = 0; i < n; i++) {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
    g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    geos.push(g);
  }
  return { attrs, geos };
}

// ── 2. three's own WebGL2 swap inside init() ──────────────────────────────────────────────────────────────────────
// The REAL bootRenderer + its AUTO retry + the post-init check (tlx.js, verbatim), over the real r187
// WebGPURenderer. Node has no navigator.gpu, so WebGPUBackend.init() throws exactly as it does on a device whose
// adapter or device request fails.
const BOOT = (() => {
  const a = TLX.indexOf("      let ownGL = null;\n      async function bootRenderer(forceWebGL, texAsk) {");
  const b = TLX.indexOf("      _abortRenderer = renderer;", a);
  assert.ok(a > 0 && b > a, "the bootRenderer block moved: re-pin this slice");
  return TLX.slice(a, b);
})();
// The real module: bootRenderer takes its device through TLXWarmProbe.takeDevice.
const TLXWarmProbe = vm.runInThisContext(`(() => { ${read("js/render/three/tlx-warmprobe.js")}\n return TLXWarmProbe; })()`, { filename: absSrc("js/render/three/tlx-warmprobe.js") });
async function boot(pin, { adapter = null, texMax = 0, abortAt = 0 } = {}) {
  const fg = makeFakeGL(64, 64);
  const ctxCalls = [];
  const get = fg.canvas.getContext;
  fg.canvas.getContext = (type, attrs) => { ctxCalls.push({ type, attrs: attrs || null }); return get(type, attrs); };
  const latched = [];
  const AsyncFunction = (async () => {}).constructor;
  let checks = 0;
  const checkInit = () => { if (++checks === abortAt) throw new Error("superseded"); };
  const run = new AsyncFunction("THREE", "canvas", "_glPin", "forceWebGL0", "_latchWebKitGL", "Log", "_bootAdapter", "checkInit", "TLXUtil", "_adapterTexMax", "TLXWarmProbe", `"use strict";
    let forceWebGL = forceWebGL0, _gpuErrors = 0, _gpuFirstError = null;
    const installMappedShim = () => {}, labOn = () => false, _softAdapter = false, _headless = false, GPU_ERR_LOG_CAP = 8;
    const _tier = { lite: false }, isMobile = false, isWebKit = false, pumpAnimation = () => null;
    const disposeKeepingContext = (r) => { try { const p = r && r.dispose(); if (p && p.catch) p.catch(() => {}); } catch (_) {} };
    ${BOOT}
    return { renderer, forceWebGL, ownGL, initSwapGL: _initSwapGL };`);
  const out = await run(THREE, fg.canvas, pin, pin === "1", (why) => latched.push(why), globalThis.Log, adapter, checkInit,
    { isWebGPU: (r) => !!r.backend.isWebGPUBackend }, texMax, TLXWarmProbe);
  return { ...out, ctxCalls, latched };
}

test("AUTO: a failed WebGPU init throws into TLX's own retry (three's fallback disarmed), which binds #game opaque", async (t) => {
  assert.ok(!globalThis.navigator || !globalThis.navigator.gpu, "this test needs a Node with no navigator.gpu");
  const r = await boot(null);
  t.after(() => { try { r.renderer.dispose(); } catch (_) { /* fake GL */ } });
  assert.equal(r.renderer.backend.isWebGLBackend, true);
  assert.equal(r.forceWebGL, true, "forceWebGL tells the truth: _softBlit, sceneSamplesFor and toGlx take the WebGL2 leg");
  assert.equal(r.initSwapGL, false, "TLX's retry ran, not three's swap");
  assert.ok(r.latched.some((w) => /^WebGPU init failed/.test(w)), "the WebKit latch is set");
  const gl2 = r.ctxCalls.filter((c) => c.type === "webgl2");
  assert.ok(gl2.length >= 1 && gl2[0].attrs && gl2[0].attrs.alpha === false,
    "the FIRST webgl2 context on #game is TLX's opaque one (three's own asks alpha:true and fixes it for the canvas)");
  assert.ok(r.ownGL, "bootRenderer handed three the caller-made context");
});

test("WebGPU pin: three's in-init swap is detected and the WebGL2-leg flags are corrected", async (t) => {
  const r = await boot("0");
  t.after(() => { try { r.renderer.dispose(); } catch (_) { /* fake GL */ } });
  assert.equal(r.renderer.backend.isWebGLBackend, true, "r187 swapped in its WebGLBackend (getFallback)");
  assert.equal(r.initSwapGL, true, "backendState().initSwapGL reports it");
  assert.equal(r.forceWebGL, true, "and forceWebGL follows the backend that actually bound");
  assert.ok(r.latched.some((w) => /fell back inside three/.test(w)), "reported (the real latch ignores a pin)");
});

test("r187 still arms getFallback on a non-forceWebGL WebGPURenderer (the disarm's premise)", () => {
  const r = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas });
  assert.equal(typeof r._getFallback, "function", "if this fails, three renamed _getFallback: re-derive the disarm in bootRenderer");
  const gl = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas, forceWebGL: true });
  assert.equal(gl._getFallback, null);
});

// ── 2b. one adapter, one device (#16427) ─────────────────────────────────────────────────────────────────────────
const inVendor = (() => {
  const s = read("vendor/three-0.187.0/three.webgpu.min.js"), i = s.indexOf('{CoreFeaturesAndLimits:"');
  return [...s.slice(i, s.indexOf("}", i)).matchAll(/:"([^"]+)"/g)].map((m) => m[1]);
})();
// A navigator.gpu that counts. `refuse(n)` says whether the n-th device ask is refused; `lost` hands back dead devices.
function fakeGpu(t, { refuse = () => false, bornLost = () => false, features = ["core-features-and-limits", "shader-f16", "not-a-three-feature"] } = {}) {
  const log = { adapters: [], devices: [], destroyed: 0 };
  const adapter = () => ({ features: new Set(features), limits: {}, async requestDevice(desc) {
    log.devices.push(desc);
    const n = log.devices.length;
    if (refuse(n)) throw new Error("refused");
    return { n, features: new Set(desc.requiredFeatures), limits: {}, queue: {}, addEventListener() {},
      lost: bornLost(n) ? Promise.resolve({ reason: "unknown" }) : new Promise(() => {}), destroy() { log.destroyed++; } };
  } });
  const gpu = { async requestAdapter(o) { log.adapters.push(o); return adapter(); } };
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "node", gpu } });
  t.after(() => { if (had) Object.defineProperty(globalThis, "navigator", had); else delete globalThis.navigator; });
  return { log, gpu };
}

test("#16427: a launch makes one adapter request and one device request, asking for what three would", async (t) => {
  const { log, gpu } = fakeGpu(t);
  const r = await boot(null, { adapter: await gpu.requestAdapter(), texMax: 48 });
  assert.equal(r.renderer.backend.isWebGPUBackend, true);
  assert.equal(r.forceWebGL, false);
  assert.deepEqual([log.adapters.length, log.devices.length], [1, 1]);
  assert.deepEqual(log.devices[0], { requiredFeatures: ["core-features-and-limits", "shader-f16"], requiredLimits: { maxSampledTexturesPerShaderStage: 48 } });
  assert.equal(r.renderer.backend.device.n, 1, "three renders on the device the boot adapter gave");
  await r.renderer.backend.dispose();
  assert.equal(log.destroyed, 1, "a dispose still destroys it, as it did three's own");
});

test("#16427: what the hand-off asks for is what the vendored three asks for itself", async (t) => {
  const { log } = fakeGpu(t, { features: [...inVendor, "not-a-three-feature"] });
  await boot(null, { texMax: 48 });   // no boot adapter: three asks
  const own = log.devices[0];
  const again = fakeGpu(t, { features: [...inVendor, "not-a-three-feature"] });
  await boot(null, { adapter: await again.gpu.requestAdapter(), texMax: 48 });
  assert.ok(own.requiredFeatures.length >= 20, "the vendored list was read");
  assert.deepEqual({ f: [...again.log.devices[0].requiredFeatures].sort(), l: again.log.devices[0].requiredLimits },
    { f: [...own.requiredFeatures].sort(), l: own.requiredLimits });
});

test("#16427: a refused or dead boot device leaves three to ask, and refusing that too reaches WebGL2", async (t) => {
  for (const [why, o] of [["refused", { refuse: (n) => n === 1 }], ["born lost", { bornLost: (n) => n === 1 }]]) {
    const { log, gpu } = fakeGpu(t, o);
    const r = await boot(null, { adapter: await gpu.requestAdapter() });
    assert.equal(r.renderer.backend.isWebGPUBackend, true, why + ": still WebGPU");
    assert.deepEqual([log.adapters.length, log.devices.length], [2, 2], why);
  }
  const { gpu } = fakeGpu(t, { refuse: () => true });
  const r = await boot(null, { adapter: await gpu.requestAdapter(), texMax: 48 });
  t.after(() => { try { r.renderer.dispose(); } catch (_) { /* fake GL */ } });
  assert.equal(r.renderer.backend.isWebGLBackend, true, "every ask refused: WebGL2");
  assert.equal(r.forceWebGL, true);
  assert.ok(r.ownGL, "on TLX's own opaque context");
});

test("#16427: an init superseded during or after the device request destroys the device", async (t) => {
  for (const abortAt of [2, 3]) {   // 2: just after the device; 3: just after renderer.init()
    const { log, gpu } = fakeGpu(t);
    await assert.rejects(boot("0", { adapter: await gpu.requestAdapter(), abortAt }), /superseded/);
    assert.ok(log.destroyed >= 1, "abort at check " + abortAt);
  }
});

// ── 2c. a warm probe is drawn, not only compiled (#16427) ────────────────────────────────────────────────────────
test("#16427: the real three draws each probe once, alone, under a 1x1 scissor, and can compile it again after", async (t) => {
  const fg = makeFakeGL(64, 64);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  t.after(() => { try { renderer.dispose(); } catch (_) { /* fake GL */ } });
  await renderer.init();
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), target = new THREE.RenderTarget(8, 8);
  camera.position.set(0, 0, 5); camera.updateMatrixWorld();
  const geo = () => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(18), 3)); return g; };
  scene.add(new THREE.Mesh(geo(), new THREE.MeshBasicNodeMaterial()));
  const h = TLXWarmProbe.create({ THREE, renderer: () => renderer, camera, scene });
  const seen = [], direct = renderer.renderObject.bind(renderer);
  renderer.renderObject = (o, ...a) => { seen.push(o); return direct(o, ...a); };
  const idle = geo(), lone = geo(), mat = new THREE.MeshBasicNodeMaterial();
  idle.setDrawRange(0, 0);   // a stream between uploads: it must still draw
  renderer.setRenderTarget(target);
  await h.compileWarmProbe(idle, mat, 1, true); await h.compileWarmProbe(idle, mat, -1, true); await h.compileWarmProbe(lone, mat);
  seen.length = 0;
  const gl = () => (fg.counts.drawArrays || 0) + (fg.counts.drawElements || 0), g0 = gl();
  assert.equal(h.drawWarmProbes(target), 2);
  assert.deepEqual(seen.map((o) => [o.geometry === idle, o.scale.x]), [[true, 1], [true, -1]], "the two asked for; not the world, nor a probe that is only compiled");
  assert.equal(gl() - g0, 2, "real GL draws");
  assert.deepEqual([scene.children.length, camera.layers.mask, target.scissorTest, idle.drawRange.count, renderer.autoClear], [1, 1, false, 0, true], "state restored");
  seen.length = 0;
  await h.compileWarmProbe(idle, mat, 1, true);   // the next race: another context may need a new program
  assert.equal(seen.length, 1, "a probe already drawn still compiles");
});

// ── 3b. a failed pipeline's shader report (#16190) ───────────────────────────────────────────────
// Chrome left getCompilationInfo() open after a failed pipeline. three awaits it inside the promise compileAsync waits
// on, so the shader warm, and the next race behind it, never ended. The real vendored backend, booted by bootRenderer.
async function failedPipeline(be, getCompilationInfo) {
  Object.assign(be.device, {
    pushErrorScope() {}, popErrorScope: async () => ({ message: "validation detail" }), createPipelineLayout: () => ({}),
    createComputePipelineAsync: async () => ({}),
  });
  const program = { stage: "compute", code: "sample line" }, pipeline = { computeProgram: program }, builds = [];
  be.get(program).module = { module: { getCompilationInfo } };
  be.pipelineUtils.createComputePipeline(pipeline, [], builds);
  const settled = await Promise.race([Promise.all(builds).then(() => true), new Promise((r) => setTimeout(r, 50, false))]);
  return { settled, failed: be.get(pipeline).error === true };
}
async function quietly(fn) {
  const lines = [], { error } = console;
  console.error = (...a) => lines.push(a.join(" "));
  try { return { ...(await fn()), lines }; } finally { console.error = error; }
}
test("a compilation info that never settles does not hold a failed pipeline's build open (#16190)", async () => {
  const backend = () => { const be = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas }).backend; be.device = {}; return be; };
  const never = () => new Promise(() => {});
  const raw = await quietly(() => failedPipeline(backend(), never));
  assert.deepEqual([raw.settled, raw.failed], [false, true], "vendor alone hangs: if this fails, three fixed it and the detach can go");

  const be = backend(), warned = [];
  class Renderer { constructor() { this.backend = be; } async init() {} dispose() {} setPixelRatio() {} setSize() {} }
  const AsyncFunction = (async () => {}).constructor;
  await new AsyncFunction("THREE", "canvas", "Log", "TLXUtil", `"use strict";
    let forceWebGL = false, _gpuErrors = 0, _gpuFirstError = null, _presentN = 0, _gpuErrLastPresent = -1, _gpuErrFrames = 0;
    const _glPin = null, _latchWebKitGL = () => {}, checkInit = () => {}, _tier = { lite: false }, isMobile = false, isWebKit = false, _adapterTexMax = 0;
    let _bootAdapter = null;
    const pumpAnimation = () => null, disposeKeepingContext = () => {}, installMappedShim = () => {}, _softAdapter = false, _headless = false, labOn = () => false;
    ${BOOT}
    return renderer;`)({ ...THREE, WebGPURenderer: Renderer }, makeFakeGL(64, 64).canvas, { ...globalThis.Log, warn: (ns, m) => warned.push(m) }, { isWebGPU: () => true });
  const held = await quietly(() => failedPipeline(be, never));
  assert.deepEqual([held.settled, held.failed], [true, true], "the build settles, and the pipeline stays marked failed");
  const told = await quietly(() => failedPipeline(be, async () => ({ messages: [{ type: "error", lineNum: 1, linePos: 1, message: "WGSL detail" }] })));
  assert.ok(told.lines.some((l) => l.includes("WGSL detail")), "the shader text still prints");
  await quietly(() => failedPipeline(be, async () => { throw new Error("no info"); }));
  assert.ok(warned.some((m) => m.includes("no info")), "a refused report is handled and says why");
});

// ── 4. data-engine label ──────────────────────────────────────────────────────────────────────────────────────────
test("#game data-engine names the vendored revision, not a hand-kept r185", () => {
  const engineLabel = new Function(`${fnSource(TLX, "function engineLabel(")}; return engineLabel;`)();
  assert.equal(engineLabel(THREE, "webgpu"), "three.js r187 webgpu");
  assert.equal(engineLabel({ REVISION: "188" }, "webgl2"), "three.js r188 webgl2");
  assert.doesNotMatch(code(TLX), /"three\.js r18\d/, "no literal revision left in code");
});

// ── 5. adapter.info.isFallbackAdapter (TLX sniff) ─────────────────────────────────────────────────────────────────
test("TLX's software-adapter sniff reads GPUAdapterInfo.isFallbackAdapter first (Chrome 140 removed the adapter's)", () => {
  // The REAL sniff (tlx.js, verbatim from `const info = ad.info` to the _softAdapter verdict).
  const a = TLX.indexOf("            const info = ad.info || null;");
  const b = TLX.indexOf("\n", TLX.indexOf("_softAdapter = !_phoneHw", a));
  assert.ok(a > 0 && b > a, "the adapter sniff moved: re-pin this slice");
  const pcCtx = vm.createContext(withTlxUtil({ console, Log: { warn() {} } }));
  for (const f of ["js/lighting/knobs.js", "js/render/shared/post-common.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), pcCtx, { filename: absSrc(f) });
  const PostCommon = vm.runInContext("PostCommon", pcCtx);
  const soft = (ad, phone = false) => new Function("ad", "_phoneHw", "PostCommon", `"use strict"; let _softAdapter = false, _adapterTexMax = 0; ${TLX.slice(a, b)} return _softAdapter;`)(ad, phone, PostCommon);
  const hw = { vendor: "apple", architecture: "metal-3", device: "", description: "" }, big = { maxTextureDimension2D: 16384, maxBufferSize: 4294967296 };
  assert.equal(soft({ info: { ...hw, isFallbackAdapter: true }, limits: big }), true, "Chrome 140 shape: the flag on GPUAdapterInfo");
  assert.equal(soft({ info: hw, isFallbackAdapter: true, limits: big }), true, "pre-140 shape still counts");
  assert.equal(soft({ info: hw, limits: big }), false, "hardware stays hardware");
  assert.equal(soft({ info: { ...hw, isFallbackAdapter: true }, limits: big }, true), false, "never on a phone");
});

// ── 6. mirror release vs r187's vertex-layout key ─────────────────────────────────────────────────────────────────
test("r187's WebGPU vertex-layout key reads every attribute's array; a released chunk mirror is kept on WebGPU", () => {
  const be = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas }).backend;
  assert.equal(be.isWebGPUBackend, true);
  const layout = (g) => be.attributeUtils.getVertexBufferLayoutCacheKey({ getAttributes: () => Object.values(g.attributes) });
  // The library fact the fix rests on: a nulled array throws in the key a new RenderObject builds.
  const probe = sharedGeos(2);
  const key = layout(probe.geos[1]);
  for (const a of Object.values(probe.attrs)) a.array = null;
  assert.throws(() => layout(probe.geos[1]), TypeError, "r187 getVertexBufferLayout: array.BYTES_PER_ELEMENT of null");

  // WebGPU: releaseMirrors keeps the arrays, so a never-seen chunk's first pipeline resolves.
  const gpu = sharedGeos(3), sys = chunkedSys({ isWebGPU: () => true });
  const mesh = { chunks: gpu.geos.map((geo) => ({ geo })) };
  sys.releaseMirrors(mesh);
  assert.equal(mesh._mirrorsFreed, true, "decided once (the caller stops queueing it)");
  assert.equal(mesh._mirrorsKept, true);
  assert.equal(layout(gpu.geos[2]), key, "a chunk that enters the frustum after the release builds its layout key");
  for (const a of Object.values(gpu.attrs)) assert.ok(a.array && a.array.length, "mirror kept");

  // WebGL2: unchanged (its createAttribute is the only reader, and every shared attribute has passed it).
  const gl = sharedGeos(2), sysGL = chunkedSys({ isWebGPU: () => false });
  sysGL.releaseMirrors({ chunks: gl.geos.map((geo) => ({ geo })) });
  for (const a of Object.values(gl.attrs)) assert.equal(a.array, null, "WebGL2 still frees the CPU mirror");
});

test("releaseGeoMirrors keeps the arrays on the WebGPU backend, before it touches any of them", () => {
  const body = code(fnSource(MIRROR_REL, "function releaseGeoMirrors(g) {"));
  const gate = body.indexOf("isWebGPU()");   // tlx.js's one bound-backend spelling (#7926 member 2)
  assert.ok(gate > 0, "the WebGPU gate is gone");
  assert.ok(gate < body.indexOf("computeBoundingSphere()") && gate < body.indexOf("a.array = null"));
});

// ── 7. renderer.samples is getter-only ────────────────────────────────────────────────────────────────────────────
test("r187's renderer.samples has no setter, and TLX no longer assigns it", () => {
  let p = THREE.WebGPURenderer.prototype, d = null;
  while (p && !(d = Object.getOwnPropertyDescriptor(p, "samples"))) p = Object.getPrototypeOf(p);
  assert.ok(d && typeof d.get === "function" && d.set === undefined, "samples is getter-only in r187");
  assert.doesNotMatch(code(TLX), /renderer\.samples\s*=/, "an assignment throws in strict mode and was swallowed");
});

// ── 8. batched chunk free destroys the shared vertex buffers ──────────────────────────────────────────────────────
// Real r187 WebGPURenderer({ forceWebGL }) over the fake WebGL2: a mesh drawn ONLY through a merge slot (the
// merged draw), then freed. Before: the slot's attributes were stripped before its dispose and the never-drawn
// chunk had no dispose listener, so only the index buffer was deleted.
async function drawnMesh(t) {
  const fg = makeFakeGL(32, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const { attrs, geos } = sharedGeos(2);
  const [slot, chunk] = geos;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 0, 3); cam.updateMatrixWorld();
  const m = new THREE.Mesh(slot, new THREE.MeshBasicNodeMaterial()); m.frustumCulled = false; scene.add(m);
  renderer.render(scene, cam);
  const be = renderer.backend;
  assert.ok(be.get(attrs.position).bufferGPU, "the slot's draw uploaded the shared position buffer");
  scene.remove(m);
  // tlx.js releaseGeometry drops the geometry's pool wrappers FIRST (dropWrapper: the object's "dispose", which
  // disposes its RenderObject). With a live RenderObject, r187's onGeometryDispose would delete the stripped
  // attributes itself (deleteNodeAttributes); production never reaches the geometry dispose with one left.
  const releaseGeometry = (g) => { if (m.geometry === g) m.dispatchEvent({ type: "dispose" }); };
  return { fg, attrs, slot, chunk, be, releaseGeometry };
}

test("unbatched free(): the shared vertex buffers are destroyed, not only the index", async (t) => {
  const h = await drawnMesh(t);
  const sys = chunkedSys({ isWebGPU: () => false, releaseGeometry: h.releaseGeometry });
  const d0 = h.fg.counts.deleteBuffer || 0;
  sys.free({ chunks: [{ geo: h.chunk }], _tlxMv: [{ geo: h.slot }] });
  const deleted = (h.fg.counts.deleteBuffer || 0) - d0;
  assert.ok(deleted >= 2, `position AND the slot's index buffer deleted (${deleted})`);
  assert.equal(h.be.get(h.attrs.position).bufferGPU, undefined, "three's attribute record is gone");
  assert.deepEqual(Object.keys(h.slot.attributes), [], "the CPU arrays are still released (attributes stripped)");
});

test("batched flush: disposeShared destroys each shared attribute once, then disposes the stripped geometries", async (t) => {
  const h = await drawnMesh(t);
  const sys = chunkedSys({ isWebGPU: () => false, releaseGeometry: h.releaseGeometry });
  const batch = new Set();
  sys.free({ chunks: [{ geo: h.chunk }], _tlxMv: [{ geo: h.slot }] }, batch);   // releaseGeometry drops the wrapper
  assert.equal(batch.size, 2);
  const d0 = h.fg.counts.deleteBuffer || 0;
  assert.equal(sys.disposeShared(batch), 3, "three shared attributes, deduplicated across the two geometries");
  assert.ok((h.fg.counts.deleteBuffer || 0) - d0 >= 2, "position and the index buffer deleted");
});

// ── LP-01 / #4900: the post-race "Graphics reset" reload ─────────────────────────────────────────────────────────
// Live play (headless Chromium, software WebGPU, 9 of 9): sweepCarShadowMirrors → releaseGeoMirrors nulled the
// car casters' uploaded arrays; seconds after the finish the next render-state change re-resolved a pipeline,
// getVertexBufferLayout read null.BYTES_PER_ELEMENT, both fallback rungs threw the same, and refuseTab() reloaded
// the tab out of the results screen. The REAL releaseGeoMirrors + sweepCarShadowMirrors (tlx.js, verbatim) and the
// REAL mirrorLedger / isNullMirrorError run here against r187's real WebGPU vertex-layout key.
let _ledger = null;   // lazy: a tree without the ledger fails only the tests that need it
const LEDGER = new Proxy({}, { get: (_, k) => (_ledger || (_ledger = new Function(`${fnSource(TLX, "function mirrorLedger() {")}; ${fnSource(TLX, "function isNullMirrorError(e) {")}; return { mirrorLedger, isNullMirrorError };`)()))[k] });
function sweepRig(renderer) {
  const run = new Function("THREE", "renderer", "_mirrorLedger", `"use strict";
    const _mirrorStat = { sweeps: 0, geos: 0, freedMB: 0, drains: 0, chunks: 0, carSh: 0 };
    let _carMirrorAt = 0; const _carShReg = [];
    ${fnSource(TLX, "function isWebGPU() {")}
    ${fnSource(MIRROR_REL, "function releaseGeoMirrors(g) {")}
    ${fnSource(TLX, "function sweepCarShadowMirrors(now) {")}
    return { sweep: sweepCarShadowMirrors, reg: (g) => _carShReg.push(new WeakRef(g)), stat: _mirrorStat };`);
  const ledger = TLX.includes("function mirrorLedger() {") ? LEDGER.mirrorLedger() : { note() {}, repair: () => 0 };
  return { ...run(THREE, renderer, ledger), ledger };
}
function carCaster(be) {
  const { attrs, geos: [g] } = sharedGeos(1);
  g.__tlxDrawnBatch = 0;   // drawn once (the sweep's precondition)
  for (const a of Object.values(attrs)) be.get(a).buffer = {};   // uploaded: what releaseGeoMirrors' uploaded() reads
  return { g, attrs };
}

test("LP-01: on the WebGPU backend the car-caster sweep leaves every array, so a pipeline re-resolve after the race does not throw", () => {
  const renderer = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas });
  const be = renderer.backend;
  const layout = (g) => be.attributeUtils.getVertexBufferLayoutCacheKey({ getAttributes: () => Object.values(g.attributes) });
  const rig = sweepRig(renderer), { g, attrs } = carCaster(be);
  const key = layout(g);
  rig.reg(g);
  rig.sweep(5000);
  for (const a of Object.values(attrs)) assert.ok(a.array && a.array.length, "the sweep kept the mirror on WebGPU");
  assert.equal(rig.stat.carSh, 0, "nothing counted as freed");
  assert.equal(layout(g), key, "the re-resolve (getRenderCacheKey → getVertexBufferLayout) builds the same key");
});

test("LP-01: a nulled mirror's throw is recognised and repaired to a zero-length view of its own class", () => {
  const be = new THREE.WebGPURenderer({ canvas: makeFakeGL().canvas }).backend;
  const layout = (g) => be.attributeUtils.getVertexBufferLayoutCacheKey({ getAttributes: () => Object.values(g.attributes) });
  const { g, attrs } = carCaster(be);
  const key = layout(g), ledger = LEDGER.mirrorLedger();
  for (const a of Object.values(attrs)) { ledger.note(a); a.array = null; }   // what a WebGL2-leg release does
  let err = null;
  try { layout(g); } catch (e) { err = e; }
  assert.ok(err, "r187 throws on the nulled mirror");
  assert.equal(LEDGER.isNullMirrorError(err), true, `recognised: ${err && err.message}`);
  assert.equal(LEDGER.isNullMirrorError(Object.assign(new TypeError("null is not an object (evaluating 'e.array.BYTES_PER_ELEMENT')"))), true, "WebKit's wording");
  assert.equal(LEDGER.isNullMirrorError(new Error("GPU device lost")), false, "a device loss is not this");
  assert.equal(LEDGER.isNullMirrorError(new TypeError("undefined is not a function")), false);
  assert.equal(ledger.repair(), 3, "every nulled attribute repaired");
  assert.equal(layout(g), key, "the same layout key: same class, so same stride and format");
  assert.equal(attrs.normal.array.constructor, Int16Array, "its own class, not a guess");
  assert.equal(attrs.normal.array.length, 0, "the CPU copy stays released");
  assert.equal(ledger.repair(), 0, "idempotent");
});

test("LP-01: present() repairs and skips the frame before the ladder; a device loss or another error still reloads", () => {
  const src = code(TLX);
  // Wiring: the main present catch tries the repair before the post-only / unlit / raw rungs, and the last rung
  // tries it again before refuseTab (one pin: both sites, in order).
  assert.match(src, /\} catch \(e\) \{\s*if \(!nullMirrorSkip\(e\)\) persistFail\(e\);\s*else painted = true;\s*\}[\s\S]*?dropTo\(2, rawUnlitMat\);[\s\S]*?catch \(e\) \{ if \(nullMirrorSkip\(e\)\) painted = true; else \{ persistFail\(e\); refuseTab\(\); \} \}/);
  // The REAL nullMirrorSkip (tlx.js, verbatim) over the real ledger.
  const at = TLX.indexOf("      let _nullMirrorLogged = false;"), end = TLX.indexOf("      const refuseTab = () => {", at);
  const mk = (deviceLost) => {
    const ledger = LEDGER.mirrorLedger(), stat = { repaired: 0 }, warned = [];
    const skip = new Function("_deviceLost", "isNullMirrorError", "_mirrorLedger", "_mirrorStat", "Log",
      `"use strict"; ${TLX.slice(at, end)} return nullMirrorSkip;`)(deviceLost, LEDGER.isNullMirrorError, ledger, stat, { warn: (...a) => warned.push(a) });
    return { skip, ledger, stat, warned };
  };
  const nullErr = new TypeError("Cannot read properties of null (reading 'BYTES_PER_ELEMENT')");
  const nulled = (ledger) => { const a = new THREE.BufferAttribute(new Int16Array(6), 3); ledger.note(a); a.array = null; return a; };
  const ok = mk(false), a = nulled(ok.ledger);
  assert.equal(ok.skip(nullErr), true, "repaired: the frame is skipped, the ladder never runs");
  assert.equal(a.array.constructor, Int16Array);
  assert.equal(ok.stat.repaired, 1, "memState().mirror.repaired counts it");
  assert.equal(ok.skip(nullErr), false, "nothing left to repair: the ladder runs as before");
  assert.equal(ok.warned.length, 1, "logged once");
  const lost = mk(true); nulled(lost.ledger);
  assert.equal(lost.skip(nullErr), false, "a device loss still takes the ladder and refuseTab");
  const other = mk(false); nulled(other.ledger);
  assert.equal(other.skip(new Error("GPU validation error")), false, "any other error still takes the ladder");
});

test("LP-01: both release sites record what they null (WebGL2 leg), so the repair can find them", () => {
  // releaseGeoMirrors, through the real car-caster sweep, on a non-WebGPU backend with uploaded attributes.
  const data = new Map(), backend = { isWebGPUBackend: false, get: (a) => (data.has(a) ? data.get(a) : (data.set(a, {}), data.get(a))) };
  const rig = sweepRig({ backend });
  const { g, attrs } = carCaster(backend);
  rig.reg(g); rig.sweep(5000);
  for (const at of Object.values(attrs)) assert.equal(at.array, null, "WebGL2 still frees the CPU mirror");
  assert.equal(rig.ledger.repair(), 3, "and the ledger knows every one");
  // The chunked release.
  const noted = [], gl = sharedGeos(2);
  chunkedSys({ isWebGPU: () => false, noteNulled: (x) => noted.push(x) }).releaseMirrors({ chunks: gl.geos.map((geo) => ({ geo })) });
  assert.deepEqual(noted, Object.values(gl.attrs), "the chunked release notes each shared attribute before nulling it");
});

// ── #7435 (hunt #5777 R17c, R22) ──────────────────────────────────────────────────────────────────────────────
test("#7435 R17c: the discard FBO checks walk the framebuffers with no per-call array", () => {
  const post = read("js/render/three/tlx-post-discard.js");
  assert.doesNotMatch(code(post), /Object\.values\(d\.framebuffers\)/, "no array built per discard");
  const ownsFb = new Function(`"use strict"; ${fnSource(post, "function ownsFb(fbs, fb) {")}; return ownsFb;`)();
  const a = {}, b = {}, fbs = { 0: a, 7: b };
  assert.equal(ownsFb(fbs, a), true);
  assert.equal(ownsFb(fbs, b), true);
  assert.equal(ownsFb(fbs, {}), false, "a foreign FBO is not ours");
  assert.equal(ownsFb(fbs, null), false, "nothing bound");
  assert.equal(ownsFb(undefined, a), false, "no framebuffers yet");
});

test("#7435 R22: releaseGeoMirrors keeps a Stream attribute's array and still frees a static one", () => {
  const data = new Map();
  const backend = { isWebGPUBackend: false, get: (a) => (data.has(a) ? data.get(a) : (data.set(a, { buffer: {} }), data.get(a))) };
  const release = new Function("THREE", "renderer", "_mirrorLedger", `"use strict";
    ${fnSource(TLX, "function isWebGPU() {")}
    ${fnSource(MIRROR_REL, "function releaseGeoMirrors(g) {")}
    return releaseGeoMirrors;`)(THREE, { backend }, { note() {} });
  const g = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
  const stream = new THREE.BufferAttribute(new Float32Array(9), 3).setUsage(THREE.StreamDrawUsage);
  const dyn = new THREE.BufferAttribute(new Float32Array(9), 3).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("position", pos); g.setAttribute("iOffset", stream); g.setAttribute("iDyn", dyn);
  release(g);
  assert.equal(pos.array, null, "a static uploaded attribute is still freed");
  assert.ok(stream.array && stream.array.length === 9, "the Stream attribute keeps its array: its writes bump the version");
  assert.ok(dyn.array && dyn.array.length === 9, "Dynamic is kept, as before");
});

// #9436: mirrorLedger noted a WeakRef per nulled attribute and dropped them only in repair(), reached only from a
// null-mirror catch, so the list grew for the renderer's lifetime. note() now prunes collected refs past a limit.
// GC is forced through v8.setFlagsFromString, so no runner flag is needed.
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
// A WeakRef's target stays alive until the job that created it ends, so yield before and after the collection.
const tick = () => new Promise((r) => setImmediate(r));
const attr = () => ({ array: new Float32Array(4) });

test("note() drops collected refs: the ledger stays bounded on the normal (no repair) path (#9436)", async () => {
  const L = LEDGER.mirrorLedger();
  const live = Array.from({ length: 10 }, attr);
  for (const a of live) L.note(a);
  (() => { for (let i = 0; i < 4086; i++) L.note(attr()); })();   // 4096 notes: the limit has grown to 4096
  assert.equal(L.size(), 4096, "nothing is dropped while every target is alive");
  await tick(); gc(); await tick(); gc();
  L.note(attr());   // at the limit: prunes before it pushes
  assert.ok(L.size() <= 64, `the dead refs are gone (size ${L.size()}, was 4097 before #9436)`);
  assert.ok(L.size() >= live.length + 1, "the live attributes and the new note are kept");
  for (const a of live) a.array = null;   // a null-mirror throw: repair() still finds every live nulled attribute
  assert.equal(L.repair(), live.length, "repair() restores the kept attributes");
  for (const a of live) assert.ok(a.array instanceof Float32Array && a.array.length === 0, "a zero-length view of the noted class");
});

test("note() ignores an attribute without an array and records its class (#9436 keeps LP-01)", () => {
  const L = LEDGER.mirrorLedger();
  L.note(null); L.note({ array: null });
  assert.equal(L.size(), 0);
  const a = { array: new Uint16Array(3) };
  L.note(a);
  assert.equal(a.__tlxArrayCtor, Uint16Array);
  a.array = null;
  assert.equal(L.repair(), 1);
  assert.ok(a.array instanceof Uint16Array);
  assert.equal(L.size(), 0, "a repaired attribute leaves the ledger");
});

// ── #14446: the attribute instance step moves LAST frame's position too ───────────────────────────────────────────
// VelocityNode reads positionPrevious, a varying of the raw position apart from positionLocal. An instance step that
// moves only positionLocal leaves the prototype's position as last frame's: false motion on every instanced prop.
test("#14446: tlx.js's instance step writes positionPrevious under a velocity MRT, and only there", async (t) => {
  const { TSL } = THREE;
  const at = TLX.indexOf("const _aiInstance = TSL.Fn("), end = TLX.indexOf('}, "void");', at);
  assert.ok(at > 0 && end > at, "the instance step is found in tlx.js");
  const attrInst = new Function("TSL", `${TLX.slice(at, end)}}, "void");\n${fnSource(TLX, "function _attrInst(m) {")}\nreturn _attrInst;`)(TSL);
  const vertexOf = async (velocity, run) => {
    const fg = makeFakeGL(32, 32);
    const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
    await renderer.init();
    t.after(() => renderer.dispose());
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(32), 16, 1);
    for (let c = 0; c < 4; c++) geo.setAttribute("iM" + c, new THREE.InterleavedBufferAttribute(ib, 4, c * 4));
    if (run) for (let c = 0; c < 4; c++) geo.setAttribute("iP" + c, new THREE.InterleavedBufferAttribute(new THREE.InstancedInterleavedBuffer(new Float32Array(32), 16, 1), 4, c * 4));
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.customProgramCacheKey = () => "t14446";   // _attrInst calls the key unbound: every TLX material sets its own
    const mesh = new THREE.Mesh(geo, attrInst(mat));
    mesh.count = 2; mesh.frustumCulled = false;
    const scene = new THREE.Scene(); scene.add(mesh);
    const rt = new THREE.RenderTarget(8, 8, { count: velocity ? 2 : 1 });
    rt.textures[0].name = "output";
    if (velocity) { rt.textures[1].name = "velocity"; renderer.setMRT(TSL.mrt({ output: TSL.output, velocity: TSL.velocity })); }
    renderer.setRenderTarget(rt);
    renderer.render(scene, new THREE.PerspectiveCamera());
    const vs = fg.shaders.find((s) => /\biM0\b/.test(s) && /gl_Position/.test(s));
    assert.ok(vs, "the instanced program was built");
    return vs;
  };
  const vs = await vertexOf(true);
  const writes = (name) => vs.split("\n").filter((l) => new RegExp(`\\b${name} = `).test(l));
  assert.ok(writes("positionLocal").some((l) => /\* vec4\( positionLocal/.test(l)), "this frame's position is instanced");
  assert.ok(writes("positionPrevious").some((l) => /\* vec4\( positionPrevious/.test(l)), "last frame's position is instanced");
  assert.doesNotMatch(vs, /\biP0\b/, "a prop batch is static: one matrix for both");
  assert.match(await vertexOf(true, true), /\biP0\b/, "a run with last frame's matrices reads them");
  assert.doesNotMatch(await vertexOf(false), /positionPrevious/, "no velocity output: the program is unchanged");
});

// ── #14504: FX keep of ssrTag / velocity is the blend that reaches each attachment ─────────────────────────────
// three r187 takes per-attachment MRT blending from the SCENE pass MRT (renderer.setMRT), never from the
// material's mrtNode. A test on velocityMrt.merge(fx.mrtNode).getBlendMode would pass while the draw still
// wrote NoBlending. This records OES_draw_buffers_indexed.blendFuncSeparateiOES on the real tsl-fx materials.
test("#14504: glow and both particle materials keep dest ssrTag and velocity on the attachment blend", async (t) => {
  const { TSL } = THREE;
  for (const f of ["js/render/three/tsl-chunks.js", "js/render/three/tsl-fx.js", "js/render/three/tsl-aa.js"]) {
    if (f.endsWith("tsl-fx.js") && globalThis.TLXShaders && globalThis.TLXShaders.fx) continue;
    if (f.endsWith("tsl-aa.js") && globalThis.TLXAA && globalThis.TLXAA.velocityMrt) continue;
    if (f.endsWith("tsl-chunks.js") && globalThis.TLXShaders && globalThis.TLXShaders.chunks) continue;
    vm.runInThisContext(read(f), { filename: absSrc(f) });
  }
  const fx = globalThis.TLXShaders.fx(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL) });
  fx.setSsrMrt(true);
  const sceneMrt = globalThis.TLXAA.velocityMrt(THREE, TSL, new THREE.Matrix4());
  assert.ok(sceneMrt, "velocityMrt builds on this bundle");
  assert.equal(sceneMrt.getBlendMode("velocity").blending, THREE.NoBlending, "opaque scene MRT still writes velocity with NoBlending");
  assert.equal(sceneMrt.getBlendMode("ssrTag").blending, THREE.NoBlending, "opaque scene MRT still writes ssrTag with NoBlending");

  const fg = makeFakeGL(32, 32);
  const indexed = [];
  const origGet = fg.gl.getExtension.bind(fg.gl);
  fg.gl.getExtension = (n) => {
    const ext = origGet(n);
    if (!ext || n !== "OES_draw_buffers_indexed") return ext;
    return new Proxy(ext, {
      get(target, prop) {
        const v = target[prop];
        if (prop === "blendFuncSeparateiOES") {
          return (i, src, dst, srcA, dstA) => { indexed[i] = [src, dst, srcA, dstA]; return v.call(target, i, src, dst, srcA, dstA); };
        }
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  };
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const gl = fg.gl;
  const keep = [gl.ZERO, gl.ONE, gl.ZERO, gl.ONE];
  const replace = [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO];

  const rt = new THREE.RenderTarget(8, 8, { count: 3 });
  rt.textures[0].name = "output";
  rt.textures[1].name = "ssrTag";
  rt.textures[2].name = "velocity";
  renderer.setMRT(sceneMrt);
  renderer.setRenderTarget(rt);
  const cam = new THREE.PerspectiveCamera();
  cam.position.z = 2;

  const quad = (attrs) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setAttribute("fxCorner", new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), 2));
    for (const [name, size, fill] of attrs) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(6 * size).fill(fill), size));
    return geo;
  };
  const draw = (mat, geo) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    indexed.length = 0;
    renderer.render(scene, cam);
    return indexed.slice();
  };

  const glowGeo = quad([["fxCenter", 3, 0], ["fxColor", 3, 1], ["fxRadius", 1, 0.25]]);
  const partGeo = quad([["fxColor", 3, 1], ["fxSize", 1, 0.2], ["fxAlpha", 1, 1]]);
  for (const [label, mat, geo] of [
    ["glow", fx.glowMat, glowGeo],
    ["particle alpha", fx.particleMats[0], partGeo],
    ["particle additive", fx.particleMats[1], partGeo],
  ]) {
    const blends = draw(mat, geo);
    assert.deepEqual(blends[1], keep, `${label}: ssrTag attachment keeps dest (Zero/One), not NoBlending`);
    assert.deepEqual(blends[2], keep, `${label}: velocity attachment keeps dest (Zero/One), not NoBlending`);
  }

  const opaque = new THREE.MeshBasicNodeMaterial();
  const opaqueGeo = new THREE.BufferGeometry();
  opaqueGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3));
  const opaqueBlends = draw(opaque, opaqueGeo);
  assert.deepEqual(opaqueBlends[2], replace, "opaque scene draw still writes velocity with NoBlending");
  assert.deepEqual(opaqueBlends[1], replace, "opaque scene draw still writes ssrTag with NoBlending");
});

// ── #15645: the per-draw MRT blend key allocates nothing while the modes are unchanged ─────────────────────────
// Runs the vendored WebGPUBackend's own needsRenderUpdate / getRenderCacheKey. A rebuild of the key text has to
// stringify every mode field, so a field with a counting toString() counts the rebuilds.
async function blendKeyRig() {
  const THREE = await import("../../vendor/three-0.187.0/three.webgpu.min.js");
  const constant = () => 0;
  const datas = new Map();
  const backend = Object.assign(Object.create(THREE.WebGPUBackend.prototype), {
    get: (o) => { if (!datas.has(o)) datas.set(o, {}); return datas.get(o); },
    utils: {
      getSampleCountRenderContext: constant, getCurrentColorSpace: constant, getCurrentColorFormat: constant,
      getCurrentDepthStencilFormat: constant, getPrimitiveTopology: constant, getStripIndexFormat: constant,
    },
    attributeUtils: { getVertexBufferLayoutCacheKey: () => "layout" },
  });
  const material = new THREE.MeshBasicNodeMaterial();
  const geometry = new THREE.BufferGeometry();
  const ro = { object: new THREE.Mesh(geometry, material), material, geometry, context: {}, geometryVersion: 0, clippingContextCacheKey: "" };
  let built = 0;
  const mode = (blending) => ({
    blending: { toString() { built++; return String(blending); } },
    blendSrc: 200, blendDst: 201, blendSrcAlpha: 200, blendDstAlpha: 201, blendEquation: 100, blendEquationAlpha: 100,
  });
  return { THREE, backend, material, ro, mode, builds: () => built };
}

test("#15645: an unchanged material never rebuilds its MRT blend key", async () => {
  const { THREE, backend, material, ro, mode, builds } = await blendKeyRig();
  material.mrtNode = THREE.TSL.mrt({ ssrTag: THREE.TSL.float(1) }).setBlendMode("ssrTag", mode(5));
  assert.equal(backend.needsRenderUpdate(ro), true, "the first draw records the state");
  const first = builds();
  assert.ok(first > 0, "the first draw built the text (the counter works)");
  for (let i = 0; i < 500; i++) assert.equal(backend.needsRenderUpdate(ro), false);
  assert.equal(builds(), first, "500 unchanged draws rebuilt the key");
  const node = material.mrtNode;
  material.mrtNode = null;
  assert.equal(backend.needsRenderUpdate(ro), true, "leaving the MRT pass is a change");
  material.mrtNode = node;
  assert.equal(backend.needsRenderUpdate(ro), true, "and so is coming back");
  assert.equal(builds(), first, "the per-present null/node toggle reuses the text");
});

test("#15645: a changed blend mode still gives a new pipeline key, new object and in place", async () => {
  const { THREE, backend, material, ro, mode } = await blendKeyRig();
  const node = () => THREE.TSL.mrt({ ssrTag: THREE.TSL.float(1), velocity: THREE.TSL.float(1) });
  const keys = [];
  const changed = (label) => {
    assert.equal(backend.needsRenderUpdate(ro), true, `${label}: needsRenderUpdate missed it`);
    assert.equal(backend.needsRenderUpdate(ro), false, `${label}: settles after one update`);
    keys.push(backend.getRenderCacheKey(ro));
    assert.equal(new Set(keys).size, keys.length, `${label}: the pipeline key did not change`);
  };
  changed("no material MRT");
  material.mrtNode = node().setBlendMode("ssrTag", mode(5));
  changed("first modes");
  assert.equal(keys[1].split(";").at(-2), "ssrTag:5,200,201,200,201,100,100", "the key text keeps its #14504 form");
  material.mrtNode = node().setBlendMode("ssrTag", mode(1));
  changed("new node");
  material.mrtNode.setBlendMode("ssrTag", mode(2));
  changed("in place: setBlendMode replaces a mode");
  material.mrtNode.setBlendMode("velocity", mode(2));
  changed("in place: setBlendMode adds a name");
  for (const [i, f] of ["blendSrc", "blendDst", "blendSrcAlpha", "blendDstAlpha", "blendEquation", "blendEquationAlpha"].entries()) {
    material.mrtNode.blendModes.velocity[f] = 300 + i;
    changed(`in place: ${f} written into the mode`);
  }
  delete material.mrtNode.blendModes.velocity;
  assert.equal(backend.needsRenderUpdate(ro), true, "in place: a removed name");
});
