import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import path from "node:path";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { carDrawVm } from "../helpers/car-draw-vm.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";

const MANIFEST = (await import("node:module")).createRequire(import.meta.url)("../../tools/manifest.cjs");
const P = MANIFEST.PATHS;
const CSS_SIZE_SOURCE = await readFile(path.join(ROOT, "js/render/shared/canvas-css-size.js"), "utf8");
const CHUNK_BINS_SOURCE = await readFile(path.join(ROOT, "js/render/shared/chunk-bins.js"), "utf8");
const MAT4_SOURCE = await readFile(path.join(ROOT, "js/core/mat4.js"), "utf8");   // envFaceBegin's view matrices (P6)
const DEFERRED_WEBGPU = MANIFEST.DEFERRED.webgpu;
const deferredWebgpuSources = await Promise.all(
  DEFERRED_WEBGPU.map((rel) => readFile(path.join(ROOT, rel), "utf8")),
);
// Bundle every DEFERRED.webgpu file in roster order so source-text pins and the
 // VM eval still see _buildPost / shadowBegin after the GLX-seam peel.
const WGX_BUNDLE = deferredWebgpuSources.join("\n");
const WGX_POST_SOURCE = await readFile(path.join(ROOT, P.WGX_POST), "utf8");
const WGX_SHADOW_SOURCE = await readFile(path.join(ROOT, P.WGX_SHADOW), "utf8");
const WGX_CHUNKED_SOURCE = await readFile(path.join(ROOT, P.WGX_CHUNKED), "utf8");
const WGX_MAIN_SOURCE = await readFile(path.join(ROOT, P.WGX), "utf8");
const WGX_ROADLUT_SOURCE = await readFile(path.join(ROOT, P.WGX_ROADLUT), "utf8");   // wgx.js destructures WGXRoadLut at eval
const [CHUNKS_SOURCE, POST_SOURCE, FX_SOURCE, FRUSTUM_SOURCE, WGX_SOURCE,
       LIGHT_BUDGET_SOURCE, POST_COMMON_SOURCE, KNOBS_SOURCE,
       VERTEX_PACK_SOURCE, INST_CELLS_SOURCE] = await Promise.all([
  readFile(path.join(ROOT, P.WGSL_CHUNKS), "utf8"),
  readFile(path.join(ROOT, P.WGSL_POST), "utf8"),
  readFile(path.join(ROOT, "js/render/webgpu/wgsl-fx.js"), "utf8"),
  readFile(path.join(ROOT, P.FRUSTUM), "utf8"),
  Promise.resolve(WGX_BUNDLE),
  readFile(path.join(ROOT, "js/render/shared/light-budget.js"), "utf8"),
  readFile(path.join(ROOT, "js/render/shared/post-common.js"), "utf8"),
  readFile(path.join(ROOT, "js/lighting/knobs.js"), "utf8"),
  // WGX packs its vertex buffer through the shared quantisers. The REAL module,
  // not a stub: a scale that drifted between the three backends should fail
  // here, in three seconds, rather than on somebody's GPU.
  readFile(path.join(ROOT, "js/render/shared/vertex-pack.js"), "utf8"),
  readFile(path.join(ROOT, P.INST_CELLS), "utf8"),
]);

// The light storage buffer's size, DERIVED from the same constants WGX derives
// it from rather than restated here. It was hardcoded as 2048, which stopped
// being true the moment MAX_LIGHTS went 32 -> 48 (64 B x 48 = 3072): the filter
// below matched no buffer and the god-ray test failed on the deploy branch. A
// test that names a number the source owns goes stale silently the next time
// that number moves, so read it from the source.
const LIGHT_SBO_BYTES =
  Number(/LIGHT_STRIDE_BYTES:\s*(\d+)/.exec(CHUNKS_SOURCE)[1]) *
  Number(/MAX_LIGHTS:\s*(\d+)/.exec(CHUNKS_SOURCE)[1]);

test("WGX black-output probe ignores opaque alpha and resets on RGB light in any copied row", async () => {
  // Exercise the production readback decision and half-float decoder with the
  // real 256-byte row pitch; the GPU mock cannot establish rendered pixels.
  const decoder = WGX_MAIN_SOURCE.slice(WGX_MAIN_SOURCE.indexOf("  function _f16to32("),
    WGX_MAIN_SOURCE.indexOf("  // Column-major 4×4 multiply"));
  const probe = WGX_MAIN_SOURCE.slice(WGX_MAIN_SOURCE.indexOf("    function _readOutputProbe() {"),
    WGX_MAIN_SOURCE.indexOf("    function _jsStrike("));
  const constants = WGX_MAIN_SOURCE.match(/const OUT_PROBE_MAX =[^\n]+/)[0];
  const pixels = new Uint16Array(512);
  for (let row = 0; row < 4; row++) {
    for (let pixel = 0; pixel < 4; pixel++) pixels[row * 128 + pixel * 4 + 3] = 0x3c00; // f16 alpha 1
  }
  let surrenders = 0, unmaps = 0;
  const context = vm.createContext({
    GPUMapMode: { READ: 1 },
    _outProbeBuf: {
      mapState: "unmapped", mapAsync: () => Promise.resolve(),
      getMappedRange: () => pixels.buffer, unmap: () => { unmaps++; },
    },
    _outputBlackSurrender: () => { surrenders++; },
  });
  vm.runInContext(`let _outProbePending = false, _outBlack = 0; ${constants}\n${decoder}\n${probe}`, context,
    { filename: absSrc("js/render/webgpu/wgx.js") });
  const readPatch = async () => {
    vm.runInContext("_outProbePending = true; _readOutputProbe();", context);
    await new Promise(setImmediate);
  };
  await readPatch(); await readPatch();
  assert.equal(vm.runInContext("_outBlack", context), 2, "opaque black increments the failure counter");
  assert.equal(surrenders, 0, "two dark patches do not surrender");
  pixels[3 * 128 + 3 * 4 + 2] = 0x3c00; // bright blue in the last pixel of the fourth row
  await readPatch();
  assert.equal(vm.runInContext("_outBlack", context), 0, "RGB light resets consecutive failures");
  pixels[3 * 128 + 3 * 4 + 2] = 0;
  await readPatch(); await readPatch();
  assert.equal(surrenders, 0, "a bright patch restarts the three-frame budget");
  await readPatch();
  assert.equal(surrenders, 1, "three consecutive opaque black patches trigger recovery");
  assert.equal(unmaps, 6, "every patch releases its readback mapping");
});

test("WGX deferred seams expose WGXShadow / WGXChunked / WGXPost globals", () => {
  function evalSeam(rel, source, exportName, { needsStorage = false } = {}) {
    const ctx = vm.createContext({
      window: {},
      localStorage: needsStorage
        ? { getItem: () => null, setItem() {}, removeItem() {} }
        : undefined,
    });
    seedLog(ctx);
    vm.runInContext(`${source}\n;globalThis.out = ${exportName};`, ctx, { filename: absSrc(rel) });
    assert.equal(typeof ctx.out, "object", `${exportName} must export from its deferred seam`);
    assert.ok(
      typeof ctx.out.init === "function" || typeof ctx.out.enabled === "function",
      `${exportName} must expose its init or enabled API`,
    );
  }
  evalSeam(P.WGX_SHADOW, WGX_SHADOW_SOURCE, "WGXShadow");
  evalSeam(P.WGX_CHUNKED, WGX_CHUNKED_SOURCE, "WGXChunked");
  evalSeam(P.WGX_POST, WGX_POST_SOURCE, "WGXPost");
  evalSeam(P.INST_CELLS, INST_CELLS_SOURCE, "InstCells", { needsStorage: true });
});

test("WGX constructs SGSR resources only when spatial upscaling is requested", async () => {
  const boot = isolatedPost();
  boot.post.buildPost();
  assert.ok(!boot.core.pSGSR, "buildPost must not construct SGSR pipelines");
  assert.ok(!boot.core.sgsrUBO, "buildPost must not allocate the SGSR UBO");

  const h = makeGpuHarness({ errorScopes: true });
  const gfx = await h.create();
  assert.equal(gfx.getSpatialUpscale(), false, "spatial upscale is off by default");
  h.holdPops();
  gfx.setSpatialUpscale(true);
  assert.equal(gfx.getSpatialUpscale(), true, "setSpatialUpscale records the request");
  await h.settlePops();
  assert.equal(
    gfx.getSpatialUpscaleGather(),
    true,
    "enabling spatial upscale must compile SGSR (gather on a clean mock scope)",
  );
});

// GPUTexture.destroy() is deterministic; waiting for the wrapper to be garbage
// collected after a failed view/upload needlessly holds GPU memory on phones.
test("WebGPU releases textures if decal or material-array view creation fails", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  assert.ok(gfx, "the mock backend must initialise before injecting failures");
  h.failNextView();
  const badDecal = gfx.createTexture({ width: 2, height: 2 });
  assert.equal(badDecal._phase, 4);
  assert.equal(h.textures.at(-1).destroyed, true, "failed decal upload retained its GPU texture");
  h.clearFailures();
  h.failNextView();
  const badArray = gfx.createTextureArray(1, [new Uint8Array(4)], 1);
  assert.equal(badArray, null);
  assert.equal(h.textures.at(-1).destroyed, true, "failed material-array view retained its GPU texture");
});

// opts lets a test pick a REAL WebGPU failure shape. Defaults keep the healthy
// device every existing test was written against, so these are new switches and
// never a changed baseline:
//   bornLost    — requestDevice resolves a device whose `lost` is ALREADY
//                 resolved. Per spec requestDevice ALWAYS returns a GPUDevice,
//                 even when it cannot give a valid one, so this — not a null
//                 return — is what a failed device acquisition looks like.
//   shaderError — createShaderModule reports an error through
//                 getCompilationInfo(), the way a WGSL module rejected by the
//                 driver does. Safari 26 is where this actually bites.
function makeGpuHarness(opts = {}) {
  const textures = [];
  const buffers = [];
  const writes = [];
  const textureWrites = [];   // queue.writeTexture calls: { texture, origin, bytes } (P4 pins layer order)
  const pipelines = [];
  let textureCalls = 0;
  let submitCount = 0;   // queue.submit calls (h.submitCount)
  let viewCalls = 0;
  let bindGroupCalls = 0;
  let failTextureAt = Infinity;
  let failViewAt = Infinity;
  let failBindGroupAt = Infinity;
  let now = 10_000;

  // opts.recordPass: every render-pass call lands in passCalls ([name, args]) — the draws a pass recorded.
  const passCalls = [];
  const pass = opts.recordPass ? new Proxy({}, { get: (_, k) => (...a) => { passCalls.push([k, a]); } })
    : new Proxy({}, { get: () => () => {} });
  const pipeline = { getBindGroupLayout: () => ({}) };
  const pipelineDescs = [];
  // Optional persistent/session storage backing (Maps) so the loss-escalation
  // ladder (apex26.gfxWgxLevel) and the session GLX skip can be asserted.
  const stored = opts.storage || null;
  const session = opts.session || null;
  // Optional feature negotiation. Default is the historical harness: a
  // timestamp-query-only device, which is also the tier that must DOWNGRADE
  // POST_HDR_FORMAT (rg11b10ufloat is renderable only behind its own feature).
  const asyncDescs = [];
  const adapterFeatures = opts.adapterFeatures || ["timestamp-query"];
  const deviceFeatures = opts.deviceFeatures || adapterFeatures;
  const deviceRequests = [];
  let loseDevice = null;
  let failEncoder = false;
  // Optional error scopes (opts.errorScopes): a real stack. Pops resolve clean
  // at once (create() awaits its own boot scopes) until the test calls
  // holdPops(): then each verdict waits for settlePops — a GPUError is
  // reported asynchronously, never thrown, so it must be able to arrive late.
  const scopeStack = [], pendingPops = [];
  let holdPops = false;
  const device = {
    ...(opts.errorScopes ? {
      pushErrorScope(filter) { scopeStack.push(filter); },
      popErrorScope() {
        const filter = scopeStack.pop();
        if (!filter) return Promise.reject(new Error("OperationError: empty error scope stack"));
        if (!holdPops) return Promise.resolve(null);
        return new Promise((resolve) => pendingPops.push({ filter, resolve }));
      },
    } : {}),
    // Three distinct states, because they fail differently: a healthy device
    // whose `lost` never settles, one the test can lose LATER via loseDevice()
    // (the escalation ladder), and one that arrives ALREADY lost — which is what
    // a failed requestDevice actually looks like, since the spec has it always
    // resolve a GPUDevice.
    lost: opts.bornLost
      ? Promise.resolve({ reason: "unknown", message: "injected born-lost device" })
      : new Promise((resolve) => { loseDevice = resolve; }),
    queue: {
      writeBuffer(buffer, offset, data, dataOffset = 0, size) {
        const values = Array.from(data).slice(dataOffset, size == null ? undefined : dataOffset + size);
        writes.push({ buffer, offset, values });
      },
      writeTexture(dst, bytes) { textureWrites.push({ texture: dst && dst.texture, origin: dst && dst.origin, bytes }); },
      copyExternalImageToTexture(src, dst) { textureWrites.push({ texture: dst && dst.texture, origin: dst && dst.origin, bytes: null, source: src && src.source }); },
      submit() { submitCount += 1; },
    },
    createSampler: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    // Real GPUShaderModules expose getCompilationInfo(). The old mock returned a
    // bare {}, so create()'s "check every shader module's compilation info" step
    // hit its own "a check that cannot be RUN is skipped, never fatal" rule and
    // was inert in every test — the guard that matters most on Safari.
    createShaderModule: (desc) => ({
      code: desc.code,
      getCompilationInfo: async () => {
        if (opts.beforeCompilationInfo) await opts.beforeCompilationInfo();
        return { messages: opts.shaderError
          ? [{ type: "error", message: "injected WGSL compile error", lineNum: 1, linePos: 1 }]
          : [] };
      },
    }),
    // The DESCRIPTOR is kept, not just the count: a target format or a
    // multisample count that WebGPU rejects is invisible to a harness that
    // throws the descriptor away, and both of those shipped. (The pipeline
    // half of the sampleCount guard was reading an undefined h.pipelines and
    // passing vacuously.) Two lineages grew two readers of this — the raw desc
    // for the depth-compare guards, the wrapped one for the format guards — so
    // it feeds both rather than renaming one and breaking its tests.
    createRenderPipeline: (desc) => {
      pipelineDescs.push(desc);
      pipelines.push({ desc });
      return pipeline;
    },
    // Present only when a test asks: most of this file pins the sync path.
    ...(opts.asyncPipelines ? {
      createRenderPipelineAsync: async (desc) => { asyncDescs.push(desc); return { desc, async: true, getBindGroupLayout: () => ({}) }; },
    } : {}),
    createQuerySet: () => ({ count: 2 }),
    createCommandEncoder: () => {
      if (failEncoder) throw new Error("injected encoder failure");
      return {
        // recordPass also logs each pass OPEN with its descriptor, so a test can
        // count the passes of a frame and read every attachment's load/store ops.
        beginRenderPass: (desc) => { if (opts.recordPass) passCalls.push(["beginRenderPass", [desc]]); return pass; },
        resolveQuerySet() {},
        copyBufferToBuffer() {},
        finish: () => ({}),
      };
    },
    createTexture(desc) {
      textureCalls += 1;
      if (textureCalls === failTextureAt) throw new Error("injected texture failure");
      const texture = {
        desc,
        // opts.reflectTextures: the spec's reflected attributes, so _generateMips (which reads width /
        // mipLevelCount / format off the texture) RUNS in the mock. Off by default: the historical mock
        // reflected nothing, and the failure-injection tests count views from that baseline.
        ...(opts.reflectTextures ? {
          width: Array.isArray(desc.size) ? desc.size[0] : (desc.size && desc.size.width) || 0,
          height: Array.isArray(desc.size) ? desc.size[1] : (desc.size && desc.size.height) || 0,
          mipLevelCount: desc.mipLevelCount || 1, format: desc.format,
        } : {}),
        destroyed: false,
        destroy() { this.destroyed = true; },
        createView(viewDesc) {
          viewCalls += 1;
          if (viewCalls === failViewAt) throw new Error("injected view failure");
          return { texture, viewDesc };
        },
      };
      textures.push(texture);
      return texture;
    },
    createBuffer(desc) {
      const buffer = {
        desc,
        destroyed: false,
        destroy() { this.destroyed = true; },
        getMappedRange: () => new ArrayBuffer(desc.size),
        unmap() {},
        mapState: "unmapped",
        mapAsync: async () => {},
      };
      buffers.push(buffer);
      return buffer;
    },
    createBindGroup(desc) {
      bindGroupCalls += 1;
      if (bindGroupCalls === failBindGroupAt) throw new Error("injected bind-group failure");
      // VALIDATE, the way a real implementation does. This mock used to accept
      // any descriptor at all, so a group built from resources that did not
      // exist yet passed every test and then threw on a real device. That is
      // exactly how WGX shipped an init() that bound a null matScaleUBO and
      // aborted on an iPhone with "Member GPUBufferBinding.buffer is required
      // and must be an instance of GPUBuffer" — the message below is Safari's,
      // copied verbatim so a failure here reads like the one a player gets.
      for (const e of (desc && desc.entries) || []) {
        if (e.resource == null) {
          throw new Error("Member GPUBindGroupEntry.resource is required (binding " + e.binding + ")");
        }
        if (typeof e.resource === "object" && "buffer" in e.resource && !e.resource.buffer) {
          throw new Error("Member GPUBufferBinding.buffer is required and must be an instance of GPUBuffer");
        }
      }
      return {};
    },
  };
  // setPresentViewFail(true): the swapchain view throws, so present() bails before its submit.
  let failPresentView = false;
  const canvasTexture = { createView: () => { if (failPresentView) throw new Error("injected present-view failure"); return { swapchain: true }; } };
  // A canvas is bound to ONE context type for life: once getContext("webgpu")
  // succeeds, getContext("webgl2") returns null on that element forever. That is
  // the whole reason a WGX refusal costs a page reload, and the old mock — which
  // handed back a fresh context object for any argument and recorded nothing —
  // could not express it, so no test could ever see the cost.
  const configureCalls = [];
  let claimedBy = null;
  const canvas = {
    clientWidth: 320,
    clientHeight: 180,
    width: 0,
    height: 0,
    getContext: (type) => {
      if (claimedBy && claimedBy !== type) return null;
      claimedBy = type;
      return {
        configure(desc) { configureCalls.push(desc); },
        getCurrentTexture: () => canvasTexture,
      };
    },
  };
  const windowListeners = new Map();
  const context = vm.createContext({
    console,
    Float32Array,
    Uint16Array,
    Uint32Array,
    ArrayBuffer,
    Math,
    Proxy,
    Date: { now: () => now },
    // WGX arms a stall watchdog around its boot self-test (SELFTEST_BUDGET_MS)
    // and clears it on the way out. Without timers in the sandbox the module
    // throws `setTimeout is not defined` and every test here fails before it
    // asserts anything. `unref()` so a watchdog that somehow outlives its race
    // cannot hold the test runner open.
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; },
    clearTimeout: (t) => clearTimeout(t),
    ...(opts.document ? { document: opts.document } : {}),
    window: {
      devicePixelRatio: 1,
      ...(opts.watchCss ? {
        addEventListener(type, fn) { windowListeners.set(type, fn); },
      } : {}),
    },
    localStorage: stored ? makeStorage(stored) : {
      // The storage-less harness is the DESKTOP ULTRA machine: WGX reads the
      // JSON-encoded GameStore preset at module scope (ULTRA → 4×, anything
      // else 1×, unset = HIGH = 1×), and the parity tests below want the full
      // 4× stack. Pass opts.storage (a Map) to test the other presets.
      getItem: (k) => (k === "apex26.gfxPreset" ? JSON.stringify("ultra") : null), setItem() {},
    },
    ...(session ? { sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => {
        if (opts.blockSession) throw new Error("blocked sessionStorage");
        session.set(k, String(v));
      },
      removeItem: (k) => { session.delete(k); },
    } } : {}),
    location: { reload() { if (opts.onReload) opts.onReload(); } },
    GLX: opts.glx || undefined,
    navigator: {
      userAgent: opts.ua || "",
      maxTouchPoints: 0,
      gpu: {
        requestAdapter: async () => ({
          features: { has: (name) => adapterFeatures.includes(name) },
          // Non-empty info = "hardware" for WGX's software-adapter gate.
          // Real Dawn SwiftShader often reports {}.
          info: opts.softAdapterNonEnum
            ? (() => {
                const o = {};
                Object.defineProperty(o, "vendor", { value: "google", enumerable: false });
                Object.defineProperty(o, "architecture", { value: "swiftshader", enumerable: false });
                Object.defineProperty(o, "device", { value: "", enumerable: false });
                return o;
              })()
            // Chrome 140+: the fallback flag lives on GPUAdapterInfo only (GPUAdapter.isFallbackAdapter removed).
            : (opts.softAdapter
              ? { isFallbackAdapter: true }
              : { vendor: "test", architecture: "test", device: "mock-gpu" }),
          // Pre-140 Chrome kept it on the adapter; opts.legacyFallback keeps that shape covered.
          ...(opts.legacyFallback ? { isFallbackAdapter: true } : {}),
          requestDevice: async (desc) => {
            deviceRequests.push((desc && desc.requiredFeatures) || []);
            // The DEVICE answer is deliberately separate from the adapter's:
            // an adapter may advertise a feature and hand back a device without
            // it, and WGX has to re-derive from the device it actually holds.
            device.features = { has: (name) => deviceFeatures.includes(name) };
            if (opts.beforeDevice) await opts.beforeDevice();
            return device;
          },
        }),
        getPreferredCanvasFormat: () => opts.preferredFormat || "bgra8unorm",
      },
    },
    // opts.textureUsage: a browser's own flag set (Chrome 146 adds TRANSIENT_ATTACHMENT: 32) — P6 feature-detects it.
    GPUTextureUsage: opts.textureUsage || { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4, COPY_SRC: 8 },
    // opts.assets: a stand-in for the shared Assets loader (P4's readLayerBytesAsync seam); absent = no WebGL2 readback.
    // The shared pure rules (#6822) stay the real ones; a stand-in only adds the readback seam.
    Assets: { matScale: (v) => (+v > 0 ? +v : 0), mipCount: (n) => Math.floor(Math.log2(n)) + 1, ...(opts.assets || {}) },
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2, STORAGE: 4, VERTEX: 8, INDEX: 16, QUERY_RESOLVE: 32, MAP_READ: 64, COPY_SRC: 128 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUColorWrite: { RED: 1, GREEN: 2, BLUE: 4, ALL: 15 },
    GPUMapMode: { READ: 1 },
  });
  context.window.window = context.window;
  seedLog(context);
  vm.runInContext(`${CHUNKS_SOURCE}\nwindow.WGSLChunks = WGSLChunks;`, context);
  vm.runInContext(`${POST_SOURCE}\nwindow.WGSLPost = WGSLPost;`, context);
  vm.runInContext(`${FX_SOURCE}\nwindow.WGSLFx = WGSLFx;`, context);
  vm.runInContext(`${FRUSTUM_SOURCE.replace(/^const\b/gm, "var")}\nwindow.Frustum = Frustum;`, context);
  // Shared modules WGX reads at call time (manifest FULL entries): the light
  // slot budget, the post helpers, and the knob registry their defaults come from.
  vm.runInContext(`${LIGHT_BUDGET_SOURCE.replace(/^const\b/gm, "var")}\nwindow.LightBudget = LightBudget;`, context);
  vm.runInContext(`${KNOBS_SOURCE.replace(/^const\b/gm, "var")}\nwindow.LightKnobs = LightKnobs;`, context);
  vm.runInContext(`${POST_COMMON_SOURCE.replace(/^const\b/gm, "var")}\nwindow.PostCommon = PostCommon;`, context);
  vm.runInContext(`${VERTEX_PACK_SOURCE.replace(/^const\b/gm, "var")}\nwindow.VertexPack = VertexPack;`, context);
  vm.runInContext(`${INST_CELLS_SOURCE.replace(/^const\b/gm, "var")}\nwindow.InstCells = InstCells;`, context);
  vm.runInContext(`${CSS_SIZE_SOURCE.replace(/^const\b/gm, "var")}\nwindow.CanvasCssSize = CanvasCssSize;`, context);
  vm.runInContext(`${CHUNK_BINS_SOURCE.replace(/^const\b/gm, "var")}\nwindow.ChunkBins = ChunkBins;`, context, { filename: absSrc("js/render/shared/chunk-bins.js") });
  vm.runInContext(`${MAT4_SOURCE.replace(/^const\b/gm, "var")}\nwindow.M4 = M4;`, context);
  // GLX-seam modules (must precede wgx.js). Eval as separate scripts — the
  // WGX_BUNDLE used for source-text pins would redeclare WGSLChunks/Post/Fx.
  vm.runInContext(`${WGX_SHADOW_SOURCE}\nwindow.WGXShadow = WGXShadow;`, context);
  vm.runInContext(`${WGX_CHUNKED_SOURCE}\nwindow.WGXChunked = WGXChunked;`, context);
  // opts.onPostCore(core): hand the test the live post core (its pComposite setter) — the seam is
  // frozen, so it is evaluated unfrozen here and its init wrapped before wgx.js reads it.
  const postSource = opts.onPostCore ? WGX_POST_SOURCE.replace(/^Object\.freeze\(WGXPost\);$/m, "") : WGX_POST_SOURCE;
  assert.ok(!opts.onPostCore || postSource !== WGX_POST_SOURCE, "the WGXPost freeze line moved");
  vm.runInContext(`${postSource}\nwindow.WGXPost = WGXPost;`, context);
  if (opts.onPostCore) {
    const P = context.window.WGXPost, init = P.init;
    P.init = (c) => { opts.onPostCore(c); return init(c); };
  }
  vm.runInContext(`${WGX_ROADLUT_SOURCE}\n${WGX_MAIN_SOURCE}\nwindow.WGX = WGX;`, context);

  return {
    canvas,
    device,
    textures,
    buffers,
    writes,
    textureWrites,
    passCalls,
    get submitCount() { return submitCount; },
    pipelineDescs,
    asyncDescs,
    configureCalls,
    WGX: context.window.WGX,
    pipelines,
    deviceRequests,
    create: (createOpts) => context.window.WGX.create(canvas, createOpts),
    // What the GLX fallback would find: null while the canvas is still free for
    // a webgl2 context, "webgpu" once WGX has claimed it.
    canvasClaimedBy: () => claimedBy,
    textureCount: () => textureCalls,
    failNextTexture(offset = 1) { failTextureAt = textureCalls + offset; },
    failNextView(offset = 1) { failViewAt = viewCalls + offset; },
    failNextBindGroup(offset = 1) { failBindGroupAt = bindGroupCalls + offset; },
    clearFailures() { failTextureAt = failViewAt = failBindGroupAt = Infinity; },
    advanceTime(ms) { now += ms; },
    fireWindow(type) { windowListeners.get(type)?.(); },
    loseDevice: (info) => loseDevice(info || { reason: "unknown" }),
    setEncoderFail(v) { failEncoder = !!v; },
    setPresentViewFail(v) { failPresentView = !!v; },
    scopeDepth: () => scopeStack.length,
    holdPops() { holdPops = true; },
    pendingPops: () => pendingPops.map((p) => p.filter),
    // Resolve every queued pop with errFor(filter) (null = clean), then let the
    // promise callbacks run.
    async settlePops(errFor = () => null) {
      const q = pendingPops.splice(0);
      for (const p of q) p.resolve(errFor(p.filter));
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
    // This VM's Log ring (seedLog): what a phone's COPY DIAG would carry.
    logs: (filter) => context.Log.records(filter),
    vm: context,
  };
}

test("WGX builds SSR only on the full tier and keeps the phone post chain", async () => {
  const cases = [
    { name: "desktop", opts: {}, ssr: true, post: true },
    { name: "iPhone", opts: { ua: "iPhone AppleWebKit/605.1.15 Version/26.0 Safari/604.1" }, ssr: false, post: true },
    { name: "Mac Safari", opts: { ua: "Macintosh AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15" }, ssr: false, post: true },
    { name: "forced lite", opts: { storage: new Map([["apex26.gfxWgxLevel", "1"]]) }, ssr: false, post: true },
    { name: "minimal", opts: { storage: new Map([["apex26.gfxWgxLevel", "2"]]) }, ssr: false, post: false },
  ];
  for (const c of cases) {
    const h = makeGpuHarness({ ...c.opts, recordPass: true });
    const modules = [];
    const createShader = h.device.createShaderModule;
    h.device.createShaderModule = (desc) => { modules.push(desc.code); return createShader(desc); };
    const gfx = await h.create();
    assert.ok(gfx, c.name + " must initialise");
    const post = h.vm.window.WGSLPost;
    assert.equal(modules.filter((code) => code === post.SSR).length, +c.ssr, c.name + " SSR shader");
    assert.equal(h.pipelineDescs.filter((p) => p.fragment?.module.code === post.SSR).length, +c.ssr, c.name + " SSR pipeline");
    assert.equal(h.pipelineDescs.filter((p) => p.fragment?.module.code === post.COMPOSITE).length, +c.post, c.name + " composite pipeline");
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    gfx.resize();
    assert.equal(gfx.begin({ viewProj: I, proj: I, invProj: I, invViewProj: I }), true);
    const start = h.writes.length;
    gfx.present({ reflect: 1, carReflect: 1 });
    assert.equal(h.writes.slice(start).some((w) => w.values.length === post.SSR_UNIFORM_BYTES / 4), c.ssr,
      c.name + " must only upload SSR uniforms when the pass is available");
  }
});

test("WGX phone uploads the raster and inverse depth transforms to the lit, SSAO and godray passes", async () => {
  const h = makeGpuHarness({ ua: "iPhone AppleWebKit/605.1.15 Version/26.0 Safari/604.1" });
  const gfx = await h.create();
  const post = h.vm.window.WGSLPost;
  gfx.resize();
  const viewProj = Float32Array.from({ length: 16 }, (_, i) => i - 7.5);
  const invProj = Float32Array.from({ length: 16 }, (_, i) => i * 0.25 + 1);
  const invViewProj = Float32Array.from({ length: 16 }, (_, i) => 4 - i * 0.125);
  const start = h.writes.length;
  assert.equal(gfx.begin({ viewProj, invProj, invViewProj }), true);
  gfx.present({ ssao: 1, lampVol: 1, mist: 1 });
  const writes = h.writes.slice(start);
  const raster = Array.from(viewProj, (v, i) => i % 4 === 2 ? (v + viewProj[i + 1]) / 2 : v);
  const inverse = (m) => [...m.slice(0, 8), ...m.slice(8, 12).map(v => 2 * v),
    ...m.slice(12).map((v, i) => v - m[i + 8])];
  const matrixUploaded = (length) => writes.find(w => w.values.length === length)?.values.slice(0, 16);
  assert.deepEqual(matrixUploaded(168), raster);
  assert.deepEqual(matrixUploaded(post.SSAO_UNIFORM_BYTES / 4), inverse(invProj));
  assert.deepEqual(matrixUploaded(post.GODRAY_UNIFORM_BYTES / 4), inverse(invViewProj));
});

test("WGX post construction omits the unused lite SSR uniform buffer", () => {
  for (const lite of [false, true]) {
    const h = makeGpuHarness();
    const core = { device: h.device, Post: h.vm.window.WGSLPost, WGX_LITE: lite,
      POST_HDR_FORMAT: "rgba16float", SCENE_FORMAT: "rgba16float", SSAO_FORMAT: "r8unorm",
      LDR_FORMAT: "rgba8unorm", presentFormat: "rgba8unorm", UCD: 3,
      fsPipe: () => ({ getBindGroupLayout: () => ({}) }) };
    h.vm.window.WGXPost.init(core).buildPost();
    assert.ok(core.pComposite, "post construction must complete");
    assert.equal(!!core.ssrUBO, !lite);
    assert.equal(!!core.pSSR, !lite);
    assert.ok(core.ssaoUBO && core.godrayUBO && core.compositeUBO && core.fxaaUBO);
  }
});

test("WebGPU caches canvas layout reads until a resize invalidates them", async () => {
  const h = makeGpuHarness({ watchCss: true });
  let reads = 0;
  Object.defineProperty(h.canvas, "clientWidth", {
    configurable: true, get() { reads++; return 320; },
  });
  Object.defineProperty(h.canvas, "clientHeight", {
    configurable: true, get() { reads++; return 180; },
  });
  const gfx = await h.create();
  const afterCreate = reads;

  gfx.resize();
  gfx.resize();
  assert.equal(reads, afterCreate, "unchanged frames must not force canvas layout reads");

  h.fireWindow("resize");
  gfx.resize();
  assert.equal(reads, afterCreate + 2, "a real resize refreshes width and height once");
});

test("software-present pipelines match the rgba8 attachment format", () => {
  assert.match(WGX_SOURCE, /const _presentFormat = _softGpu \? LDR_FORMAT : format/);
  assert.match(WGX_SOURCE, /targets: \[\{ format: _presentFormat \}\]/,
    "tonemap blit must target the actual currentView format");
  // FXAA pipe construction moved to wgx-post.js; it still binds the soft-present
  // attachment format via core.presentFormat (=_presentFormat from create).
  assert.match(WGX_SOURCE, /pFXAA\s*=\s*(?:core\.)?fsPipe\((?:core\.)?_?Post\.FXAA,\s*(?:core\.)?(?:_presentFormat|presentFormat)/,
    "FXAA must target the same soft-present attachment format");
});

test("post resize keeps old resources valid and cleans partial texture allocation", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const targetTextureStart = h.textures.length;
  assert.equal(gfx.begin({}), true);
  const oldTextures = h.textures.slice(targetTextureStart);

  h.canvas.clientWidth = 640;
  gfx.resize();
  const beforeAttempt = h.textures.length;
  h.failNextTexture(3);
  assert.equal(gfx.begin({}), true);

  assert.ok(oldTextures.every((resource) => !resource.destroyed), "old targets must survive failed resize");
  assert.ok(
    h.textures.slice(beforeAttempt).every((resource) => resource.destroyed),
    "every partial replacement texture must be destroyed",
  );
});

test("chunked uploads release production source channels and preserve debug sources", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const make = (debug) => {
    const quads = 1001, pos = [], nrm = [], col = [], idx = [], mat = [], trk = [];
    for (let q = 0, v = 0; q < quads; q++, v += 4) {
      const x = q * 0.1;
      pos.push(x,0,0, x+1,0,0, x+1,0,1, x,0,1);
      idx.push(v,v+1,v+2, v,v+2,v+3);
      for (let i = 0; i < 4; i++) { nrm.push(0,1,0); col.push(1,1,1); mat.push(1); trk.push(x,0,6); }
    }
    return { pos, nrm, col, idx, mat, trk, _keepPositions: true, _keepFullGeometry: debug };
  };
  const prod = make(false);
  gfx.createChunkedMesh(prod, 72);
  assert.ok(prod.pos && prod.idx, "collision/probe channels stay resident");
  for (const key of ["nrm", "col", "mat", "trk"]) assert.equal(prod[key], null);

  const debug = make(true), refs = { ...debug };
  gfx.createChunkedMesh(debug, 72);
  for (const key of ["pos", "nrm", "col", "idx", "mat", "trk"]) assert.equal(debug[key], refs[key]);
});

test("the chunked road is one vertex buffer of contiguous (first, count) ranges", async () => {
  // This is the invariant drawChunked's run merge rests on. Per-piece buffers
  // made the merge dead code (it is keyed on buffer identity), so the road
  // paid one setVertexBuffer + one draw per visible chunk in every pass that
  // drew it. Asserting the layout here makes the merge safe BY TEST rather
  // than by argument about emission order.
  const h = makeGpuHarness();
  const gfx = await h.create();
  const quads = 1001, pos = [], nrm = [], col = [], idx = [], mat = [], trk = [];
  for (let q = 0, v = 0; q < quads; q++, v += 4) {
    const x = q * 0.1;
    pos.push(x,0,0, x+1,0,0, x+1,0,1, x,0,1);
    idx.push(v,v+1,v+2, v,v+2,v+3);
    for (let i = 0; i < 4; i++) { nrm.push(0,1,0); col.push(1,1,1); mat.push(1); trk.push(x,0,6); }
  }
  const m = gfx.createChunkedMesh({ pos, nrm, col, idx, mat, trk, _keepPositions: true }, 72);
  const c = m.chunks;
  assert.ok(c && c.length > 1, "the fixture spans several chunks");
  assert.ok(c.every((k) => k.vbuf === c[0].vbuf), "one vertex buffer for the whole ribbon");
  assert.equal(c[0].first, 0, "the first chunk starts at vertex 0");
  for (let i = 1; i < c.length; i++) {
    assert.equal(c[i].first, c[i - 1].first + c[i - 1].count,
      "chunk " + i + " starts exactly where chunk " + (i - 1) + " ends");
  }
  // Head-mesh contract unchanged: a stray gfx.draw() on the chunked mesh still
  // draws what it drew before (chunk 0's range from vertex 0).
  assert.equal(m.vbuf, c[0].vbuf);
  assert.equal(m.count, c[0].count);
  assert.equal(m.first, undefined, "the head carries no first — mesh.first | 0 is 0 there");
});

test("bloom texture is cleaned when its createView allocation fails", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);

  h.canvas.clientWidth = 640;
  gfx.resize();
  const replacementStart = h.textures.length;
  h.failNextView(8);
  assert.equal(gfx.begin({}), true);

  assert.ok(
    h.textures.slice(replacementStart).every((resource) => resource.destroyed),
    "the bloom texture must be owned before createView can throw",
  );
});

test("post resize destroys replaced bloom buffers and cleans partial buffer allocation", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const targetTextureStart = h.textures.length;
  const targetBufferStart = h.buffers.length;
  assert.equal(gfx.begin({}), true);
  const oldTextures = h.textures.slice(targetTextureStart);
  const oldPostBuffers = h.buffers.slice(targetBufferStart);

  h.canvas.clientWidth = 480;
  gfx.resize();
  h.failNextBindGroup(4);
  const failedBufferStart = h.buffers.length;
  assert.equal(gfx.begin({}), true);
  assert.ok(oldPostBuffers.every((resource) => !resource.destroyed));
  assert.ok(h.buffers.slice(failedBufferStart).every((resource) => resource.destroyed));

  h.clearFailures();
  h.canvas.clientWidth = 640;
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  assert.ok(oldTextures.every((resource) => resource.destroyed), "replaced textures must be destroyed");
  assert.ok(oldPostBuffers.every((resource) => resource.destroyed), "replaced bloom UBOs must be destroyed");
});

test("persistent resize allocation failures do not recreate the scene pair every frame", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);

  h.canvas.clientWidth = 512;
  gfx.resize();
  h.failNextTexture();
  assert.equal(gfx.begin({}), true);
  const callsAfterFailure = h.textureCount();

  assert.equal(gfx.begin({}), true);
  assert.equal(h.textureCount(), callsAfterFailure, "immediate retry must keep the old transactional fallback");
});

test("a different target size bypasses the allocation retry cooldown", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);

  h.canvas.clientWidth = 512;
  gfx.resize();
  h.failNextTexture();
  assert.equal(gfx.begin({}), true);
  const callsAfterFailure = h.textureCount();

  h.clearFailures();
  h.canvas.clientWidth = 640;
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  assert.ok(h.textureCount() > callsAfterFailure, "new dimensions must retry immediately");
});

test("the same target size retries after the allocation cooldown", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);

  h.canvas.clientWidth = 512;
  gfx.resize();
  h.failNextTexture();
  assert.equal(gfx.begin({}), true);
  const callsAfterFailure = h.textureCount();

  h.clearFailures();
  h.advanceTime(1001);
  assert.equal(gfx.begin({}), true);
  assert.ok(h.textureCount() > callsAfterFailure, "same dimensions must recover after cooldown");
});

// #10217 1: a shrink frees the old set first; when the smaller set then fails to allocate, the
// frame groups (and ssrView) still named the freed textures, and the env face / mirror passes,
// which never checked sceneView, bound them. Both must refuse like begin() does.
test("a failed post-shrink allocation leaves the env face and mirror refusing, binding nothing destroyed", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true); gfx.present({});
  const t0 = h.textures.length;
  const groups = [], createBindGroup = h.device.createBindGroup;
  h.device.createBindGroup = (desc) => { groups.push(desc); return createBindGroup(desc); };
  h.canvas.clientWidth = Math.max(16, h.canvas.clientWidth >> 1);
  gfx.resize();
  h.failNextTexture();
  assert.equal(gfx.begin({}), false, "the shrink freed the old set and the new one failed");
  assert.ok(h.textures.slice(0, t0).some((t) => t.destroyed), "the shrink destroyed the old targets");
  assert.ok(!gfx.envFaceBegin(0, [0, 0, 0], {}), "envFaceBegin refuses without a live target set");
  assert.equal(gfx.mirrorBegin({}, 64, 16), false, "mirrorBegin refuses without a live target set");
  const dead = (g) => g.entries.some((e) => e.resource && e.resource.texture && e.resource.texture.destroyed);
  assert.ok(!groups.some(dead), "no bind group built after the shrink names a destroyed texture");
  h.clearFailures();
  h.canvas.clientWidth += 2;
  gfx.resize();
  assert.equal(gfx.begin({}), true, "a later allocation recovers");
  assert.ok(!groups.some(dead), "the recovered frame groups bind live views (ssrView back on its placeholder)");
  gfx.present({});
});

// #11703: the async post error scope can null pComposite after the first set was built with an SSR
// texture. The next GROW swap builds a set with no ssrTex; `next.ssrView || ssrView` kept the OLD
// view, then _destroyTargetSet(old) freed its texture under the frame bind group.
test("a grow swap after pComposite drops binds the SSR placeholder, not the destroyed view", async () => {
  let core = null;
  const h = makeGpuHarness({ onPostCore: (c) => { core = c; } });
  const gfx = await h.create();
  assert.ok(core && core.pComposite, "the post pipelines were built");
  gfx.resize();
  assert.equal(gfx.begin({}), true); gfx.present({});
  const t0 = h.textures.length;
  core.pComposite = null;   // what wgx-post's failed popErrorScope does after the first build
  const groups = [], createBindGroup = h.device.createBindGroup;
  h.device.createBindGroup = (desc) => { groups.push(desc); return createBindGroup(desc); };
  h.canvas.clientWidth += 64;
  gfx.resize();
  assert.equal(gfx.begin({}), true, "the grow swaps in a post-less set");
  assert.ok(h.textures.slice(0, t0).some((t) => t.destroyed), "the grow destroyed the old set (its ssrTex too)");
  const dead = (g) => g.entries.some((e) => e.resource && e.resource.texture && e.resource.texture.destroyed);
  const frame = groups.filter((g) => g.entries.some((e) => e.binding === 8));
  assert.ok(frame.length > 0, "the swap rebuilt the frame bind groups");
  assert.ok(!groups.some(dead), "no bind group built after the grow names the destroyed SSR view");
  gfx.present({});
});

// #10217 2: a shadow Begin whose End never ran (a throw between them) left its pass open, and the
// next Begin replaced the encoder under it: an open pass on a dropped encoder is a validation error.
test("a second shadow Begin ends the pass the first one left open", async () => {
  const h = makeGpuHarness({ recordPass: true });
  const gfx = await h.create();
  gfx.resize();
  const ends = () => h.passCalls.filter(([n]) => n === "end").length;
  gfx.shadowBegin(IDENT16);
  const e0 = ends();
  gfx.lampShadowBegin(IDENT16, 0);   // no shadowEnd: the sun pass is still open
  assert.equal(ends(), e0 + 1, "the open sun pass was ended before the encoder was replaced");
  gfx.lampShadowEnd();
  assert.equal(ends(), e0 + 2);
  assert.equal(gfx.begin({}), true); gfx.present({});
});

// #10217 3: the debug-label wrapper pushed a group, then called beginRenderPass with no guard;
// a throwing begin left the push unmatched.
test("the WGX debug-label wrapper pops its group when beginRenderPass throws", async () => {
  const sb = { window: {} };
  vm.createContext(sb);
  vm.runInContext(await readFile(path.join(ROOT, "js/render/webgpu/wgx-debug-labels.js"), "utf8") +
    "\nthis.L = WGXDebugLabels;", sb, { filename: absSrc("js/render/webgpu/wgx-debug-labels.js") });
  let depth = 0;
  const enc = {
    pushDebugGroup() { depth++; }, popDebugGroup() { depth--; },
    beginRenderPass() { throw new Error("injected begin failure"); },
  };
  const device = { createCommandEncoder: () => enc };
  sb.L.install(device, { passGroups: true });
  const wrapped = device.createCommandEncoder();
  assert.throws(() => wrapped.beginRenderPass({}), /injected begin failure/, "the error still propagates");
  assert.equal(depth, 0, "push and pop stay balanced");
});

// TARGET REALLOCATION UNDER ERROR SCOPES (2026-10-04). createTexture never
// throws on out-of-memory — it returns an invalid texture and reports a
// GPUOutOfMemoryError (W3C WebGPU §22) — so the catch above never saw memory
// pressure and the invalid set was swapped in. A resize now builds inside
// "out-of-memory" + "validation" scopes and swaps only on a clean verdict.
async function scopedResized() {
  const h = makeGpuHarness({ errorScopes: true });
  const gfx = await h.create();
  h.holdPops();
  gfx.resize();
  const start = h.textures.length;
  assert.equal(gfx.begin({}), true);
  assert.deepEqual(h.pendingPops(), [], "the FIRST build has no set to keep, so it is not deferred");
  const old = h.textures.slice(start);   // the first target set
  assert.ok(old.length > 0);
  h.canvas.clientWidth = 640;
  gfx.resize();
  const before = h.textures.length;
  assert.equal(gfx.begin({}), true, "the frame still renders, through the old set");
  const fresh = h.textures.slice(before);
  assert.ok(fresh.length > 0, "the new size was built");
  assert.deepEqual(h.pendingPops().sort(), ["out-of-memory", "validation"], "both scopes popped, verdict pending");
  assert.equal(h.scopeDepth(), 0, "no scope left pushed");
  return { h, gfx, old, fresh };
}

test("a resize's targets swap in only when both error scopes pop clean", async () => {
  const { h, gfx, old, fresh } = await scopedResized();
  const n = h.textureCount();
  assert.equal(gfx.begin({}), true);
  assert.equal(h.textureCount(), n, "no rebuild while the verdict is pending");
  assert.ok(old.every((t) => !t.destroyed) && fresh.every((t) => !t.destroyed), "nothing swapped or freed yet");
  await h.settlePops();
  assert.equal(gfx.begin({}), true);
  assert.ok(fresh.every((t) => !t.destroyed), "the clean set is live");
  assert.ok(old.every((t) => t.destroyed), "the previous target set was released");
});

test("an out-of-memory verdict keeps the old set, frees the new one and waits out the cooldown", async () => {
  const { h, gfx, old, fresh } = await scopedResized();
  await h.settlePops((f) => (f === "out-of-memory" ? { message: "injected GPUOutOfMemoryError" } : null));
  assert.equal(gfx.begin({}), true, "still rendering");
  assert.ok(fresh.every((t) => t.destroyed), "every texture of the failed set is destroyed");
  assert.ok(old.every((t) => !t.destroyed), "the previous set survives");
  const n = h.textureCount();
  assert.equal(gfx.begin({}), true);
  assert.equal(h.textureCount(), n, "same size inside the cooldown: no rebuild every frame");
  assert.ok(h.logs().some((r) => /target realloc 640x\d+ failed \(out-of-memory\)/.test(r.msg || r.message || String(r))),
    "the failure is logged for COPY DIAG");
  h.advanceTime(1001);
  assert.equal(gfx.begin({}), true);
  assert.ok(h.textureCount() > n, "after the cooldown the size is retried");
});

test("a verdict for a size the canvas already left is discarded and the current size rebuilt", async () => {
  const { h, gfx, fresh } = await scopedResized();
  h.canvas.clientWidth = 800;
  gfx.resize();
  await h.settlePops();
  const n = h.textureCount();
  assert.equal(gfx.begin({}), true);
  assert.ok(fresh.every((t) => t.destroyed), "the stale 640 set is freed, never swapped");
  assert.ok(h.textureCount() > n, "the 800 set is built at once (a moved size skips the cooldown)");
});

// #11342 R1: the shrink frees the old set first, so `!!sceneTex` read false and the smaller set was
// built unscoped: an OOM is reported, never thrown, so the invalid set was swapped in and the dark
// escalation never counted it. Every build after the first is scoped now, set alive or not.
test("a post-shrink set is scoped: an OOM verdict never swaps in and climbs to the dark escalation", async () => {
  const storage = new Map(), session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ errorScopes: true, storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  h.holdPops();
  gfx.resize();
  assert.equal(gfx.begin({}), true); gfx.present({});
  h.canvas.clientWidth = Math.max(16, h.canvas.clientWidth >> 1);
  gfx.resize();
  const before = h.textures.length;
  assert.equal(gfx.begin({}), false, "the shrink freed the old set: no frame until the verdict lands");
  const fresh = h.textures.slice(before);
  assert.ok(fresh.length > 0, "the smaller set was built");
  assert.deepEqual(h.pendingPops().sort(), ["out-of-memory", "validation"], "the post-shrink build is scoped");
  assert.equal(h.scopeDepth(), 0, "no scope left pushed");
  const oom = (f) => (f === "out-of-memory" ? { message: "injected GPUOutOfMemoryError" } : null);
  await h.settlePops(oom);
  assert.equal(gfx.begin({}), false, "the failed set is never swapped in");
  assert.ok(fresh.every((t) => t.destroyed), "the failed set is destroyed");
  assert.ok(h.logs().some((r) => /target realloc \d+x\d+ failed \(out-of-memory\)/.test(r.msg || r.message || String(r))),
    "the failure is logged for COPY DIAG");
  for (let i = 0; i < 10 && !reloads; i++) {
    h.advanceTime(60000);   // past the same-size cooldown: consume the verdict, rebuild scoped
    gfx.begin({});
    await h.settlePops(oom);
  }
  assert.equal(reloads, 1, "TARGET_DARK_MAX failed verdicts with no set escalate like a device loss");
  assert.match(storage.get("apex26.gfxWgxFail") || "", /target alloc/);
});

// #11342 R2: present()'s `!encoder` early return skipped the retire flush, so a texture retired
// between frames outlived a whole run of failed begin()s.
test("present() after a failed begin() destroys what was retired before it", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true); gfx.present({});
  const px = new Uint8Array([128, 128, 128, 255]);
  const albedo = gfx.createTextureArray(1, [px], 17), normal = gfx.createTextureArray(1, [px], 17);
  gfx.setMaterialMaps({ albedo, normal, scales: new Float32Array(17) });
  gfx.setMaterialMaps(null);
  assert.equal(albedo.texture.destroyed, false, "unload retires the owned maps");
  h.canvas.clientWidth = Math.max(16, h.canvas.clientWidth >> 1);
  gfx.resize();
  h.failNextTexture();
  assert.equal(gfx.begin({}), false, "the shrink freed the old set and the new one failed");
  gfx.present({});
  assert.equal(albedo.texture.destroyed, true, "the failed frame's present flushes the retire list");
  assert.equal(normal.texture.destroyed, true);
});

test("SGSR: the gather variant commits only on a clean scope; a failed one falls to the 4-tap", async () => {
  let h = makeGpuHarness({ errorScopes: true });
  let gfx = await h.create();
  h.holdPops();
  gfx.setSpatialUpscale(true);
  assert.equal(gfx.getSpatialUpscaleGather(), false, "not committed before its verdict");
  assert.deepEqual(h.pendingPops(), ["validation"]);
  await h.settlePops();
  assert.equal(gfx.getSpatialUpscaleGather(), true, "a clean gather pipeline is the one in use");

  h = makeGpuHarness({ errorScopes: true });
  gfx = await h.create();
  h.holdPops();
  gfx.setSpatialUpscale(true);
  await h.settlePops(() => ({ message: "injected WGSL error in textureGather" }));
  assert.ok(h.logs().some((r) => /SGSR gather variant failed/.test(r.msg || r.message || String(r))));
  assert.deepEqual(h.pendingPops(), ["validation"], "the 4-tap variant is tried next — the fallback is reachable");
  await h.settlePops();
  assert.equal(gfx.getSpatialUpscaleGather(), false, "the 4-tap pipeline committed");
  assert.ok(!h.logs().some((r) => /no variant compiled/.test(r.msg || r.message || String(r))));
});

// LAMP FLICKER vs THE BAKED TRACK SET (2026-10-04). frame-lights.js bumps
// allLightsGen every frame the shipped flicker runs (rgb only), and WGX re-sent
// the whole tn × 64 B track-light SBO each time: 144 uploads a second at
// 144 Hz for a ≤ 2.4 Hz shimmer. Values-only changes are now paced to 30 Hz on
// the frame clock; a new set uploads at once; a frozen clock is never paced.
test("flicker re-uploads the baked track set at most 30 times a second; a new set uploads at once", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const sbo = h.buffers.find((b) => b.desc.size === 1024 * 64);
  assert.ok(sbo, "the runtime-sized track-light SBO exists");
  const uploads = () => h.writes.filter((w) => w.buffer === sbo).length;
  const set = (n) => { const a = new Array(n * 15).fill(0); for (let i = 0; i < n; i++) { a[i * 15 + 3] = 1; a[i * 15 + 6] = 10; } return a; };
  let AL = set(40), gen = 0;
  const frame = (t) => { AL[3] = 1 + 0.01 * Math.sin(t * 15); gfx.begin({ perChunkLights: 1, allLights: AL, allLightsGen: ++gen, time: t }); };
  for (let i = 0; i < 144; i++) frame(i / 144);   // one second at 144 Hz, gen moving every frame
  const n144 = uploads();
  assert.ok(n144 >= 29 && n144 <= 31, `${n144} uploads in a second of 144 Hz flicker (was 144)`);
  const before = uploads();
  AL = set(41);                                   // a NEW set (re-bake / track change)
  frame(144 / 144 + 1 / 144);
  assert.equal(uploads(), before + 1, "a new set is uploaded on its first frame, never paced");
  const held = uploads();
  for (let i = 0; i < 10; i++) gfx.begin({ perChunkLights: 1, allLights: AL, allLightsGen: ++gen, time: 5 });
  assert.equal(uploads(), held + 10, "a frozen clock (renderClock hold) is never paced — a slider move must land");
});

test("a static refill of the shared track light buffer immediately updates the WebGPU records", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const sbo = h.buffers.find((buffer) => buffer.desc.size === 1024 * 64);
  const lights = new Array(15).fill(0);
  let gen = 0;
  function submit(staticGen, time, perChunkLights = 1) {
    gfx.begin({ perChunkLights, allLights: lights, allLightsGen: ++gen, allLightsStaticGen: staticGen, time });
    return h.writes.filter((write) => write.buffer === sbo);
  }
  lights[0] = 15;
  assert.equal(submit(1, 1).at(-1).values[0], 15);
  lights[0] = 42;
  lights[6] = 88;
  const replaced = submit(2, 1.001);
  assert.equal(replaced.length, 2, "static changes bypass flicker pacing");
  assert.deepEqual(replaced.at(-1).values.slice(0, 4), [42, 0, 0, 88]);
  lights.length = 0;
  assert.equal(submit(3, 1.002).length, 2);
  lights.push(...new Array(30).fill(0));
  lights[15] = 123;
  assert.equal(submit(4, 1.003, 0).length, 2);
  const grown = submit(4, 1.004);
  assert.equal(grown.at(-1).values.length, 32);
  assert.equal(grown.at(-1).values[16], 123, "the added lamp is packed when per-chunk lights resume");
});

test("WebGPU packed uniforms expose tuner defaults, offsets, and extreme uploads", async () => {
  assert.match(CHUNKS_SOURCE, /params6\s*:\s*vec4<f32>.*wetDark/);
  assert.match(CHUNKS_SOURCE, /shadowCtr\s*:\s*vec4<f32>.*off 352/);
  assert.match(CHUNKS_SOURCE, /params6\s*:\s*vec4<f32>.*off 368/);
  assert.match(CHUNKS_SOURCE, /params7\s*:\s*vec4<f32>.*off 448/);
  assert.match(CHUNKS_SOURCE, /params9\s*:\s*vec4<f32>.*ambContactDark/);
  assert.match(CHUNKS_SOURCE, /FRAME_UNIFORM_BYTES:\s*672/);   // 608 + 64: bakeA..D (BAKED LAMP POOLS tile atlas)
  assert.match(POST_SOURCE, /COMPOSITE_UNIFORM_BYTES:\s*256/);
  assert.match(POST_SOURCE, /SSR_UNIFORM_BYTES:\s*208/,
    "SsrU must keep the carGloss vec4 (192 was the pre-streak layout)");
  assert.match(POST_SOURCE, /dirtFx\s*:\s*vec4<f32>.*off 240/);

  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({ tune: {}, shadowCtr: [11, 22, 33] }), true);
  gfx.present({ tune: {} });
  const frameBuffer = h.buffers.find((buffer) => buffer.desc.size === 672);
  const compositeBuffer = h.buffers.find((buffer) => buffer.desc.size === 256);
  let frame = h.writes.filter((write) => write.buffer === frameBuffer).at(-1).values;
  assert.deepEqual(frame.slice(88, 92), [11, 22, 33, 80], "shadowCtr must occupy floats 88..91");
  // params6 = (wetDark, carShadowOn, carSparkle, fogSunCore). Car shadow is
  // unarmed in this harness (float 93 = 0); the pure-look CAR SPARKLE (1.6) and
  // FOG SUN CORE (0.6) knobs occupy floats 94/95 and are always packed.
  // (f32 rounding: 1.6/0.6 aren't exactly representable, so compare with a tol.)
  assert.equal(frame[92], 1, "wetDark in params6.x (float 92)");
  assert.equal(frame[93], 0, "car-shadow unarmed in params6.y (float 93)");
  assert.ok(Math.abs(frame[94] - 1.6) < 1e-6, "carSparkle default in params6.z (float 94)");
  assert.ok(Math.abs(frame[95] - 0.6) < 1e-6, "fogSunCore default in params6.w (float 95)");
  // params7 = (fogClip, carSunGlint, neonBoost, lampNearClamp) — GLX-parity lit
  // knobs at off 448 = floats 112..115. Defaults reproduce the shipped GLX look.
  // (f32 rounding: 0.7/12.0/0.6 aren't exactly representable, so compare with a
  // tol; lampNearClamp's 4.0 IS exact.)
  assert.ok(Math.abs(frame[112] - 0.7) < 1e-6, "fogClip default in params7.x (float 112)");
  assert.ok(Math.abs(frame[113] - 12.0) < 1e-6, "carSunGlint default in params7.y (float 113)");
  assert.ok(Math.abs(frame[114] - 0.6) < 1e-6, "neonBoost default in params7.z (float 114)");
  assert.equal(frame[115], 4.0, "lampNearClamp default in params7.w (float 115)");
  // params9 = (ambContactDark, lampWallSpill, windowSunFlash, skyRimGlow) at
  // off 544 = floats 136..139. Defaults 1.0 = shipped GLX look.
  assert.equal(frame[136], 1, "ambContactDark default in params9.x (float 136)");
  assert.equal(frame[137], 1, "lampWallSpill default in params9.y (float 137)");
  assert.equal(frame[138], 1, "windowSunFlash default in params9.z (float 138)");
  assert.equal(frame[139], 1, "skyRimGlow default in params9.w (float 139)");
  let composite = h.writes.filter((write) => write.buffer === compositeBuffer).at(-1).values;
  assert.equal(composite[31], 0.5);
  assert.ok(Math.abs(composite[32] - 0.35) < 1e-6);
  // tuneFx.y/z/w = FLARE CORE STREAK (0.5) + ACES tone-curve e (0.14) + FLARE
  // STREAK width (7.0) defaults.
  assert.ok(Math.abs(composite[33] - 0.5) < 1e-6, "flareStreak2 default in tuneFx.y (float 33)");
  assert.ok(Math.abs(composite[34] - 0.14) < 1e-6, "acesE default in tuneFx.z (float 34)");
  assert.ok(Math.abs(composite[35] - 7.0) < 1e-6, "flareStreak default in tuneFx.w (float 35)");
  assert.deepEqual(composite.slice(36, 44), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(composite.slice(44, 48), [0, 0, 0, 0], "lift RGB + wetness pad");
  assert.deepEqual(composite.slice(48, 52), [1, 1, 1, 0], "gamma RGB + reflect pad");
  // gain.w (carReflect) is 0 HERE, not its 0.05 tuner default: the R8 F5 gate
  // zeroes both SSR consume lanes whenever the SSR pass did not run this
  // frame (this harness never runs it) — otherwise the composite marches
  // LAST frame's ssrTex onto this frame's paint. The source-shape pin on
  // _ssrRan below holds the gate itself.
  assert.ok(Math.abs(composite[52] - 1) < 1e-6 && Math.abs(composite[53] - 1) < 1e-6 &&
            Math.abs(composite[54] - 1) < 1e-6 && Math.abs(composite[55]) < 1e-6,
    "gain RGB + carReflect gated to 0 in gain.w when the SSR pass skipped");
  // aces vec4 (floats 56..59) = shipped Narkowicz coefficients a,b,c,d.
  // (f32 rounding: none of these are exactly representable, so compare with a tol.)
  const ACES_DEF = [2.51, 0.03, 2.43, 0.59];
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(composite[56 + i] - ACES_DEF[i]) < 1e-6, `ACES tone-curve default float ${56 + i}`);
  }
  // dirtFx = (lensDirt, hazeU, hazeV, hazeStr) at off 240 = floats 60..63.
  // Default 0.15 reproduces the shipped GLX lens-dirt strength; haze is off.
  assert.ok(Math.abs(composite[60] - 0.15) < 1e-6, "lensDirt default in dirtFx.x (float 60)");
  assert.deepEqual(composite.slice(61, 64), [0, 0, 0], "haze defaults must be 0 (floats 61..63)");

  // Extreme upload: powers-of-two fractions (0.25/0.75/3.5 …) are exactly f32-
  // representable, so these lanes can be compared exactly. carSparkle/fogSunCore
  // live in the FRAME uniform (params6, written at begin()); flareStreak2/aces*
  // and the HDR grade live in the COMPOSITE uniform (written at present()).
  assert.equal(gfx.begin({ tune: { wetDark: -7, carSparkle: 0.25, fogSunCore: 0.75,
    fogClip: 0.5, carSunGlint: 3.5, neonBoost: 0.75, lampNearClamp: 2.5,
    ambContactDark: 0.25, lampWallSpill: 0.75, windowSunFlash: 2.5, skyRimGlow: 3.5 },
    shadowCtr: [44, 55, 66] }), true);
  gfx.present({ tune: {
    bloomKnee: 4.25, vignetteSoft: -2.5,
    flareStreak2: 1.75, flareStreak: 3.5,
    acesA: 3, acesB: 0.25, acesC: 3.5, acesD: 0.75, acesE: 0.5,
    blacks: 1, shadows: 2, midtones: 3, highlights: 4, whites: 5,
    toe: 6, shoulder: 7,
    liftR: 8, liftG: 9, liftB: 10,
    gammaR: 11, gammaG: 12, gammaB: 13,
    gainR: 14, gainG: 15, gainB: 16,
    lensDirt: 0.75,
  }, haze: { u: 0.25, v: 0.75, str: 0.5 } });
  frame = h.writes.filter((write) => write.buffer === frameBuffer).at(-1).values;
  assert.deepEqual(frame.slice(88, 92), [44, 55, 66, 80], "wetDark must not overwrite shadowCtr");
  assert.equal(frame[92], -7);
  assert.equal(frame[94], 0.25, "carSparkle must occupy params6.z (float 94)");
  assert.equal(frame[95], 0.75, "fogSunCore must occupy params6.w (float 95)");
  assert.equal(frame[112], 0.5, "fogClip must occupy params7.x (float 112)");
  assert.equal(frame[113], 3.5, "carSunGlint must occupy params7.y (float 113)");
  assert.equal(frame[114], 0.75, "neonBoost must occupy params7.z (float 114)");
  assert.equal(frame[115], 2.5, "lampNearClamp must occupy params7.w (float 115)");
  assert.equal(frame[136], 0.25, "ambContactDark must occupy params9.x (float 136)");
  assert.equal(frame[137], 0.75, "lampWallSpill must occupy params9.y (float 137)");
  assert.equal(frame[138], 2.5, "windowSunFlash must occupy params9.z (float 138)");
  assert.equal(frame[139], 3.5, "skyRimGlow must occupy params9.w (float 139)");
  composite = h.writes.filter((write) => write.buffer === compositeBuffer).at(-1).values;
  assert.equal(composite[31], 4.25);
  assert.equal(composite[32], -2.5);
  assert.equal(composite[33], 1.75, "flareStreak2 must occupy tuneFx.y (float 33)");
  assert.equal(composite[34], 0.5, "acesE must occupy tuneFx.z (float 34)");
  assert.equal(composite[35], 3.5, "flareStreak must occupy tuneFx.w (float 35)");
  assert.deepEqual(composite.slice(56, 60), [3, 0.25, 3.5, 0.75], "aces a,b,c,d must occupy floats 56..59");
  assert.equal(composite[60], 0.75, "lensDirt must occupy dirtFx.x (float 60)");
  assert.equal(composite[61], 0.25, "haze.u must occupy dirtFx.y (float 61)");
  assert.equal(composite[62], 0.75, "haze.v must occupy dirtFx.z (float 62)");
  assert.equal(composite[63], 0.5, "haze.str must occupy dirtFx.w (float 63)");
  assert.deepEqual(composite.slice(36, 40), [1, 2, 3, 4], "tone0 must occupy floats 36..39");
  assert.deepEqual(composite.slice(40, 44), [5, 6, 7, 1],
    "tone1 is whites/toe/shoulder/hdrGradeOn — off-neutral knobs must arm the gate");
  assert.deepEqual(composite.slice(44, 47), [8, 9, 10], "lift RGB must occupy floats 44..46");
  assert.equal(composite[47], 0, "lift.w is haveGR — harness present() has no godray");
  assert.deepEqual(composite.slice(48, 51), [11, 12, 13], "gamma RGB must occupy floats 48..50");
  assert.equal(composite[51], 0, "gamma.w is opts.reflect — harness present() has none");
  assert.deepEqual(composite.slice(52, 55), [14, 15, 16], "gain RGB must occupy floats 52..54");
  // 0, not the 0.05 TUNE default: this harness present() never runs the SSR
  // pass, and the R8 F5 gate zeroes gain.w whenever ssrTex was not written
  // this frame (see the pin on _ssrRan in the source-gates test).
  assert.ok(Math.abs(composite[55]) < 1e-6, "gain.w is carReflect, gated to 0 with the SSR pass skipped");
});

// The WGX half of glx-tlx-knob-defaults.test.mjs: wgx.js restates each default as a literal, so only the packed
// numbers can be compared with TUNE_DEFS. Float lanes of the frame uniform, per knob id.
const FRAME_KNOB_LANES = {
  ambientMul: [28, 29, 30, 32, 33, 34], fogDensityMul: [48], keyMul: [52], glowAmp: [53], shadowStr: [73], moonShadow: [73],
  shadowBias: [75], bounceK: [76], fogTint: [77], mistDensity: [78], mistHeight: [79], pcssPen: [80], shadowTintAmt: [81],
  specKnee: [83], cloudShadowDim: [86], mistShare: [87], shadowRange: [91], wetDark: [92], carSparkle: [94], fogSunCore: [95],
  fogClip: [112], carSunGlint: [113], neonBoost: [114], lampNearClamp: [115], matTexMix: [135], ambContactDark: [136],
  lampWallSpill: [137], windowSunFlash: [138], skyRimGlow: [139], puddles: [141], windDir: [142, 143], windSpeed: [150],
};

test("WGX packs every shared lit knob at its own lanes, and its TUNE_DEFS def when frame.tune lacks it", async () => {
  const DEFS = Object.fromEntries(vm.runInNewContext(`${KNOBS_SOURCE}\n;LightKnobs`, {}, { filename: absSrc("js/lighting/knobs.js") }).TUNE_DEFS.map((d) => [d.id, d.def]));
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const pack = () => gfx.createTextureArray(1, [new Uint8Array([128, 128, 128, 255])], 17);
  gfx.setMaterialMaps({ albedo: pack(), normal: pack(), scales: new Float32Array(17).fill(2) });
  // Unit amounts under the multipliers and a full key light; MOON SHADOWS shows on a dim clear night instead.
  const day = { ambientSky: [1, 1, 1], ambientGround: [1, 1, 1], fogDensity: 1, groundMist: 1, sunColor: [1, 1, 1] };
  const night = { ...day, sunColor: [0, 0, 0], moonGate: 1 };
  const packed = (frame) => {
    assert.equal(gfx.begin(frame), true);
    gfx.present({});
    return h.writes.filter((w) => w.buffer.desc.size === 672).at(-1).values;
  };
  const rad = Math.PI / 180;
  const lanesFor = {
    moonShadow: (v) => [DEFS.shadowStr * v],
    windDir: (v) => [Math.cos(v * rad), Math.sin(v * rad)],
  };
  const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  for (const [id, lanes] of Object.entries(FRAME_KNOB_LANES)) {
    const frame = id === "moonShadow" ? night : day;
    const want = lanesFor[id] || ((v) => lanes.map(() => v));
    const probe = DEFS[id] * 0.5 + 0.2;
    const base = packed({ ...frame, tune: {} }), moved = packed({ ...frame, tune: { [id]: probe } });
    for (const [got, v, what] of [[base, DEFS[id], "no tune"], [moved, probe, `tune.${id} = ${probe}`]])
      want(v).forEach((w, i) => assert.ok(near(got[lanes[i]], w), `WGX ${id}, ${what}: float ${lanes[i]} is ${got[lanes[i]]}, expected ${w}`));
    const changed = moved.map((v, i) => (near(v, base[i]) ? -1 : i)).filter((i) => i >= 0);
    assert.deepEqual(changed, lanes, `WGX: ${id} moves another knob's lane`);
  }
  // With no pack bound the baked mix is 0 whatever the knob says (GLX: matAlbedoTex ? mix : 0).
  gfx.setMaterialMaps(null);
  assert.equal(packed({ ...day, tune: { matTexMix: 0.75 } })[135], 0, "no albedo array, no baked mix");
});

test("WebGPU SkyU packs GLX-parity sky knobs at the expected lanes", async () => {
  // SkyU grew from 224 → 240 (mat4 64 + 11 vec4 176) for the p5 cloudDef lane.
  assert.match(CHUNKS_SOURCE, /SKY_UNIFORM_BYTES:\s*240/);
  assert.match(CHUNKS_SOURCE, /p3\s*:\s*vec4<f32>.*starSize, starTwinkle, moonDiscSize/);
  assert.match(CHUNKS_SOURCE, /p4\s*:\s*vec4<f32>.*moonHalo, sunCorona, sunSquash, cityGlowReach/);
  assert.match(CHUNKS_SOURCE, /p5\s*:\s*vec4<f32>.*cloudDef/);

  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const skyBuffer = h.buffers.find((buffer) => buffer.desc.size === 240);
  assert.ok(skyBuffer, "a 240-byte SkyU buffer must be allocated");

  // Defaults: every parity knob resolves to 1.0 (= as-shipped GLX look). p3.x is
  // DAY SKY BLUE; p3.yzw + p4 are the seven size/halo knobs; p5.x is cloudDef.
  assert.equal(gfx.begin({}), true);
  gfx.drawSky({});
  let sky = h.writes.filter((write) => write.buffer === skyBuffer).at(-1).values;
  assert.equal(sky[48], 1, "daySkyBlue default in p3.x (float 48)");
  assert.equal(sky[49], 1, "starSize default in p3.y (float 49)");
  assert.equal(sky[50], 1, "starTwinkle default in p3.z (float 50)");
  assert.equal(sky[51], 1, "moonDiscSize default in p3.w (float 51)");
  assert.equal(sky[52], 1, "moonHalo default in p4.x (float 52)");
  assert.equal(sky[53], 1, "sunCorona default in p4.y (float 53)");
  assert.equal(sky[54], 1, "sunSquash default in p4.z (float 54)");
  assert.equal(sky[55], 1, "cityGlowReach default in p4.w (float 55)");
  assert.equal(sky[56], 1, "cloudDef default in p5.x (float 56)");

  // Extreme upload: exactly-f32-representable fractions so lanes compare exactly.
  gfx.drawSky({ starSize: 0.25, starTwinkle: 0.75, moonDiscSize: 3.5, moonHalo: 0.5,
    sunCorona: 2.5, sunSquash: 0.125, cityGlowReach: 4.25, cloudDef: 2.25 });
  sky = h.writes.filter((write) => write.buffer === skyBuffer).at(-1).values;
  assert.equal(sky[49], 0.25, "starSize must occupy p3.y (float 49)");
  assert.equal(sky[50], 0.75, "starTwinkle must occupy p3.z (float 50)");
  assert.equal(sky[51], 3.5, "moonDiscSize must occupy p3.w (float 51)");
  assert.equal(sky[52], 0.5, "moonHalo must occupy p4.x (float 52)");
  assert.equal(sky[53], 2.5, "sunCorona must occupy p4.y (float 53)");
  assert.equal(sky[54], 0.125, "sunSquash must occupy p4.z (float 54)");
  assert.equal(sky[55], 4.25, "cityGlowReach must occupy p4.w (float 55)");
  assert.equal(sky[56], 2.25, "cloudDef must occupy p5.x (float 56)");
});

test("WGSL sky consumes the GLX-parity knob lanes", () => {
  assert.match(CHUNKS_SOURCE, /pow\(sd, 300\.0\) \* 0\.95 \* sunCorona/, "SUN CORONA RING knob");
  assert.match(CHUNKS_SOURCE, /mix\(1\.0, mix\(1\.0, 1\.6, golden\), sunSquash\)/, "SUN HORIZON SQUASH knob");
  assert.match(CHUNKS_SOURCE, /0\.20 \* starTwinkle \* sin/, "STAR TWINKLE knob");
  assert.match(CHUNKS_SOURCE, /mix\(0\.0016, 0\.0028, giant\) \* starSize/, "STAR SIZE knob");
  const ascendingSkyDiscs =
    CHUNKS_SOURCE.includes("(1.0 - smoothstep(0.010 * moonDiscSize, max(0.025 * moonDiscSize, 1e-5), moonPerp))")
    && CHUNKS_SOURCE.includes("(1.0 - smoothstep(0.006 * sunDiscSize, max(mix(0.018, 0.028, golden) * sunDiscSize, 1e-5), perp))")
    && CHUNKS_SOURCE.includes("(1.0 - smoothstep(srad * 0.35, max(srad, 1e-5), dstar))");
  assert.ok(ascendingSkyDiscs, "sun, star and moon discs use ascending smoothstep edges (#16219 U3)");
  assert.match(CHUNKS_SOURCE, /140\.0 \/ moonHaloK\)\) \* 0\.28 \* moonHaloK/, "MOON HALO knob");
  assert.match(CHUNKS_SOURCE, /3\.0 \* cityGlowReach/, "CITY GLOW REACH knob");
  assert.match(CHUNKS_SOURCE, /0\.85 \* cloudDef/, "CLOUD DEFINITION billow mix");
  assert.match(CHUNKS_SOURCE, /moonDisc \* 1\.10 \+ moonHalo\) \* \(1\.0 - covRay\)/, "moon sits behind the cloud deck");
});

test("WGSL consumes wet darkening, bloom knee, and vignette softness uniforms", () => {
  assert.match(
    CHUNKS_SOURCE,
    /clamp\(1\.0\s*-\s*0\.58\s*\*\s*F\.params6\.x,\s*0\.0,\s*1\.0\)/,
    "wetDark must mirror the GLSL clamp so high tuner values cannot make albedo negative",
  );
  assert.match(POST_SOURCE, /bloomKnee\s*=\s*U\.imgFx\.w/);
  assert.match(POST_SOURCE, /vignetteSoft\s*=\s*U\.tuneFx\.x/);
  assert.doesNotMatch(POST_SOURCE, /smoothstep\(0\.95,\s*0\.35,\s*vr\)/);
});

test("WGSL flake basis guards degenerate normals before normalization", () => {
  assert.match(CHUNKS_SOURCE, /var nN = vec3<f32>\(0\.0,\s*1\.0,\s*0\.0\);\s*if \(length\(Ngeo\) > 1e-4\) \{\s*nN = normalize\(Ngeo\);\s*\}/s);
  assert.match(CHUNKS_SOURCE, /cross\(nN,\s*vec3<f32>\(0\.0,\s*1\.0,\s*0\.001\)\)/);
  assert.match(CHUNKS_SOURCE, /normalize\(nN\s*\+/);
});

test("composite header describes implemented image effects", () => {
  assert.doesNotMatch(POST_SOURCE, /SSR \/ speed-blur \/ chromatic-aberration DEFERRED/);
});

test("WGX publishes the GLX-parity surface instead of undefined stubs", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  assert.equal(typeof gfx.gpuTimer, "function");
  assert.equal(typeof gfx.gpuMs, "function");
  assert.equal(typeof gfx.createTextureArray, "function");
  assert.equal(typeof gfx.setMaterialMaps, "function");
  assert.equal(typeof gfx.materialMapState, "function");
  assert.equal(typeof gfx.lampShadowBegin, "function");
  assert.equal(typeof gfx.lampShadowEnd, "function");
  assert.equal(typeof gfx.createInstancedBatch, "function");
  assert.equal(typeof gfx.cullInstances, "function");
  assert.equal(typeof gfx.drawInstanced, "function");
  assert.equal(typeof gfx.freeInstancedBatch, "function");
  assert.equal(typeof gfx.castShadowInstanced, "function");
  assert.equal(typeof gfx.drawParticles, "function");
  const timer = gfx.gpuTimer();
  assert.equal(timer.supported, true);
  assert.equal(timer.on, false);
  assert.equal(gfx.gpuMs(), -1);
  gfx.gpuTimer(true);
  assert.equal(gfx.gpuTimer().on, true);
  assert.equal(gfx.msaa(), 4);
  const maps = gfx.materialMapState();
  assert.equal(maps.albedo, false);
  assert.equal(maps.layers, 0);
});

test("WGX timer ignores late readbacks and waits for a timed pass after enabling", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const buffer = h.buffers.find((b) => b.desc.size === 16 && b.desc.usage === (2 | 64));
  assert.ok(buffer, "timestamp read buffer exists");
  const pending = [];
  let unmapped = 0;
  buffer.getMappedRange = () => new BigUint64Array([1000000n, 7000000n]).buffer;
  buffer.mapAsync = () => {
    buffer.mapState = "pending";
    return new Promise((resolve) => pending.push(() => { buffer.mapState = "mapped"; resolve(); }));
  };
  buffer.unmap = () => { buffer.mapState = "unmapped"; unmapped++; };
  const present = () => { assert.equal(gfx.begin({}), true); gfx.present({}); };
  gfx.gpuTimer(true);
  present();
  assert.equal(pending.length, 1);
  gfx.gpuTimer(false);
  pending.shift()(); await Promise.resolve();
  assert.equal(gfx.gpuMs(), -1, "a late sample cannot revive a disabled timer");
  assert.equal(unmapped, 1, "discarded samples still release the mapped buffer");
  gfx.gpuTimer(true);
  present();
  gfx.gpuTimer(false); gfx.gpuTimer(true);
  pending.shift()(); await Promise.resolve();
  assert.equal(gfx.gpuMs(), -1, "a previous timing session cannot populate a new one");
  gfx.gpuTimer(false);
  assert.equal(gfx.begin({}), true);
  gfx.gpuTimer(true);
  gfx.present({});
  assert.equal(pending.length, 0, "an untimed pass must not resolve stale timestamp slots");
  present();
  gfx.gpuTimer(true); // an idempotent enable preserves the in-flight sample
  pending.shift()(); await Promise.resolve();
  assert.equal(gfx.gpuMs(), 6);
  assert.equal(gfx.gpuTimer().scope, "lit-pass");
  assert.equal(gfx.gpuTimer().samples, 1);
  assert.equal(gfx.gpuTimer().sampleAgeMs, 0);
  h.advanceTime(25);
  assert.equal(gfx.gpuTimer().sampleAgeMs, 25);
  gfx.gpuTimer(false);
  assert.equal(gfx.gpuTimer().samples, 0);
  assert.equal(gfx.gpuTimer().sampleAgeMs, -1);
  assert.equal(buffer.mapState, "unmapped");
});

test("frame UBO PCF texel (float 74) is 1 / the size of the depth map the sun pass rasterised", async () => {
  // Behaviour, not a source line: wgx-shadow-size-source used to includes() the
  // `d[74] = 1 / SHD.SHADOW_SIZE` statement, which stays true when a later
  // assignment overrides it. Read the shadow pass's own attachment instead.
  const h = makeGpuHarness({ recordPass: true });
  const gfx = await h.create();
  gfx.resize();
  const frameBuffer = h.buffers.find((buffer) => buffer.desc.size === 672);
  const id = new Float32Array(16); id[0] = id[5] = id[10] = id[15] = 1;
  const mark = h.passCalls.length;
  gfx.shadowBegin(id);
  const open = h.passCalls.slice(mark).find(([n]) => n === "beginRenderPass");
  assert.ok(open, "shadowBegin opens a render pass");
  const tex = open[1][0].depthStencilAttachment.view.texture;
  const [w, hgt] = tex.desc.size;
  assert.equal(w, hgt, "the sun depth map is square");
  assert.ok(w >= 1024, `sun depth map is a real map, not a 1x1 stand-in (${w})`);
  gfx.shadowEnd();
  assert.equal(gfx.begin({}), true);
  const frame = h.writes.filter((write) => write.buffer === frameBuffer).at(-1).values;
  assert.equal(frame[72], 1, "shadows armed after a rendered sun map (params2.x)");
  assert.equal(frame[74], Math.fround(1 / w), `params2.z must be the texel of the ${w}px map that was rendered`);
  gfx.present({});
});

test("lamp shadow arm does not leak into the next frame", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const frameBuffer = h.buffers.find((buffer) => buffer.desc.size === 672);
  gfx.lampShadowBegin(new Float32Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]), 2);
  gfx.lampShadowEnd();
  assert.equal(gfx.begin({}), true);
  let frame = h.writes.filter((write) => write.buffer === frameBuffer).at(-1).values;
  assert.equal(frame[133], 1, "params8.y armed after lampShadowEnd");
  assert.equal(frame[134], 2, "params8.z = lamp idx");
  gfx.present({});
  assert.equal(gfx.begin({}), true);
  frame = h.writes.filter((write) => write.buffer === frameBuffer).at(-1).values;
  assert.equal(frame[133], 0, "params8.y must clear after present");
});

// A stride-15 record per [x, y, z] (radius 10): enough for the slot / baked-position matches.
const lampRecs = (...pos) => { const a = []; for (const p of pos) a.push(p[0], p[1], p[2], 1, 1, 1, 10, 0, -1, 0, 0.9, 0.8, 0, 0, 0); return a; };
const IDENT16 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// 1b-F3 (hunt 3): SHD.lampIdx is a slot of the FORWARD frame.lights; the mirror re-ranks its own list
// (FrameLights.viewLights), so the slot names another lamp there. GLX gated it in #1281; WGX did not.
test("the WGX mirror pass runs with the lamp shadow off; the main pass after it re-arms (1b-F3)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const fb = h.buffers.find((buffer) => buffer.desc.size === 672);
  const last = () => h.writes.filter((write) => write.buffer === fb).at(-1).values;
  const allLights = lampRecs([0, 5, 0], [10, 5, 0], [20, 5, 0], [30, 5, 0]);
  const fwd = { lights: lampRecs([30, 5, 0], [0, 5, 0], [20, 5, 0]), allLights, allLightsGen: 1, perChunkLights: 0 };
  const mir = { lights: lampRecs([10, 5, 0], [0, 5, 0], [30, 5, 0]), allLights, allLightsGen: 1, perChunkLights: 0 };
  gfx.lampShadowBegin(IDENT16, 2);   // the forward slot 2 = the lamp at x 20
  gfx.lampShadowEnd();
  assert.equal(gfx.mirrorBegin(mir, 64, 16), true);
  let d = last();
  assert.equal(d[133], 0, "params8.y: no lamp shadow in the mirror — its slot 2 is the lamp at x 30");
  assert.equal(d[140], -1, "params10.x: no per-chunk shadow lamp in the mirror either");
  gfx.mirrorEnd();
  assert.equal(gfx.begin(fwd), true);
  d = last();
  assert.equal(d[133], 1, "the forward pass keeps its lamp shadow");
  assert.equal(d[134], 2);
  assert.equal(d[140], 2, "the caster's absolute index in the baked set (x 20)");
  gfx.present({});
});

// #4219 (perf hunt 7): quit-to-menu frees the mirror's colour + depth textures, and no bind group the next
// frame builds may name them (WebKit holds a destroyed texture while one does). mirrorBegin re-allocates.
test("WGX releaseMirror destroys the mirror textures, drops their bind groups, is idempotent, and re-allocates lazily", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const groups = [], createBindGroup = h.device.createBindGroup;
  h.device.createBindGroup = (desc) => { groups.push(desc); return createBindGroup(desc); };
  const t0 = h.textures.length;
  assert.equal(gfx.mirrorBegin({}, 64, 16), true);
  const mir = h.textures.slice(t0);
  assert.equal(mir.length, 2, "colour + depth");
  assert.equal(gfx.releaseMirror(), false, "never while the mirror pass records");
  gfx.mirrorEnd();
  gfx.mirrorRect([0.1, 0.1, 0.3, 0.1]);
  assert.equal(gfx.begin({}), true); gfx.present({});
  const names = (g) => g.entries.some((e) => e.resource && mir.includes(e.resource.texture));
  assert.ok(groups.some(names), "the composite's group names the mirror view");
  assert.equal(gfx.releaseMirror(), true);
  assert.ok(mir.every((t) => t.destroyed), "both textures destroyed");
  const st = gfx.mirrorState();
  assert.deepEqual([st.ready, st.w, st.h, st.dead], [false, 0, 0, false]);
  assert.equal(gfx.releaseMirror(), true, "a second release is safe");
  groups.length = 0;
  assert.equal(gfx.begin({}), true); gfx.present({});
  assert.ok(!groups.some(names), "no bind group built after the release names a freed texture");
  const t1 = h.textures.length;
  assert.equal(gfx.mirrorBegin({}, 64, 16), true, "the next mirror pass re-allocates");
  gfx.mirrorEnd();
  assert.equal(h.textures.length - t1, 2);
  assert.equal(gfx.mirrorState().w, 64);
  gfx.begin({}); gfx.present({});
  assert.ok(groups.some((g) => g.entries.some((e) => e.resource && e.resource.texture === h.textures[t1])), "a fresh composite group on the new view");
});

// 1b-F4 (hunt 3): frame.allLights is ONE buffer refilled in place (frame-lights.js), so a rebuild:true
// tuner edit (LAMP DENSITY / POOL RADIUS) re-orders it under the same identity while the caster keeps
// Night + mirror (the phone's onboard default): the mirror packs its own re-ranked lamp list and the forward
// pass packs the frame's, and both compared against ONE shared snapshot, so the lamp-mask generation moved twice
// a frame and drawChunked re-ran visibleChunks x nL AABB tests in both passes, every frame.
test("WGX per-chunk lamp masks stay cached across a mirror pass with its own lamp list", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const quads = 1001, pos = [], nrm = [], col = [], idx = [], mat = [], trk = [];
  for (let q = 0, v = 0; q < quads; q++, v += 4) {
    const x = q * 0.1;
    pos.push(x,0,0, x+1,0,0, x+1,0,1, x,0,1);
    idx.push(v,v+1,v+2, v,v+2,v+3);
    for (let i = 0; i < 4; i++) { nrm.push(0,1,0); col.push(1,1,1); mat.push(1); trk.push(x,0,6); }
  }
  const m = gfx.createChunkedMesh({ pos, nrm, col, idx, mat, trk }, 72);
  assert.ok(m.chunks.length > 1);
  const lamps = (n, dx) => lampRecs(...Array.from({ length: n }, (_, i) => [i * 9 + dx, 5, 0]));
  const vp = new Float32Array([0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 1]);   // everything in frustum
  const mir = { viewProj: vp, lights: lamps(12, 3) }, fwd = { viewProj: vp, lights: lamps(20, 0) };
  const F = h.vm.Frustum;   // frozen: swap the global for a counting copy
  let tests = 0;
  h.vm.Frustum = { ...F, aabbDist2: (...a) => { tests++; return F.aabbDist2(...a); } };
  const frame = () => {
    assert.equal(gfx.mirrorBegin(mir, 64, 16), true);
    gfx.drawChunked(m, IDENT16, {});
    gfx.mirrorEnd();
    assert.equal(gfx.begin(fwd), true);
    gfx.drawChunked(m, IDENT16, {});
    gfx.present({});
  };
  frame();
  assert.ok(tests > 0, "the first frame builds both passes' masks");
  tests = 0;
  frame(); frame();
  assert.equal(tests, 0, "unchanged lamp lists: every chunk mask is a cache hit in both passes");
  // A real move still invalidates: only the pass whose list moved recomputes.
  fwd.lights = lamps(20, 1);
  tests = 0;
  frame();
  assert.equal(tests, m.chunks.length * 20, "the forward pass re-tests each chunk against its 20 lamps; the mirror hits");
});

// its position. The memo keyed on identity + position returned the caster's OLD index.
test("the WGX shadow-lamp absolute index follows an in-place refill of the baked set (1b-F4)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const fb = h.buffers.find((buffer) => buffer.desc.size === 672);
  const last = () => h.writes.filter((write) => write.buffer === fb).at(-1).values;
  const allLights = lampRecs([0, 5, 0], [10, 5, 0], [20, 5, 0], [30, 5, 0]);
  const frame = { lights: lampRecs([30, 5, 0], [20, 5, 0]), allLights, allLightsGen: 1, perChunkLights: 0 };
  const frameOn = () => { gfx.lampShadowBegin(IDENT16, 1); gfx.lampShadowEnd(); assert.equal(gfx.begin(frame), true); const d = last(); gfx.present({}); return d; };
  assert.equal(frameOn()[140], 2, "x 20 is record 2");
  assert.equal(frameOn()[140], 2, "a memo hit");
  // The density edit: same array, new order, the caster (x 20) now record 0 and record 2 a different lamp.
  allLights.length = 0;
  allLights.push(...lampRecs([20, 5, 0], [5, 5, 0], [15, 5, 0]));
  frame.allLightsGen = 2;
  assert.equal(frameOn()[140], 0, "the caster's NEW index, not the memoised one");
  // A caster absent from the set (-1) is re-looked-up once the set's values move.
  allLights.length = 0;
  allLights.push(...lampRecs([0, 5, 0]));
  frame.allLightsGen = 3;
  assert.equal(frameOn()[140], -1, "not in the set");
  allLights.length = 0;
  allLights.push(...lampRecs([0, 5, 0], [20, 5, 0]));
  frame.allLightsGen = 4;
  assert.equal(frameOn()[140], 1, "the refill that brings it in is seen");
});

test("a shadow caster missing from the track set stays cached across RGB updates and mirror passes", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const fb = h.buffers.find((buffer) => buffer.desc.size === 672);
  const records = lampRecs(...Array.from({ length: 64 }, (_, i) => [i, 5, 0]));
  let reads = 0;
  const allLights = new Proxy(records, { get(target, key) {
    if (typeof key === "string" && /^\d+$/.test(key)) reads++;
    return target[key];
  } });
  const frame = { lights: lampRecs([100, 5, 0]), allLights, allLightsGen: 1, allLightsStaticGen: 1 };
  const render = () => {
    gfx.lampShadowBegin(IDENT16, 0); gfx.lampShadowEnd();
    assert.equal(gfx.mirrorBegin(frame, 64, 16), true); gfx.mirrorEnd();
    assert.equal(gfx.begin(frame), true);
    const index = h.writes.filter((w) => w.buffer === fb).at(-1).values[140];
    gfx.present({});
    return index;
  };
  assert.equal(render(), -1);
  assert.ok(reads >= 64);
  reads = 0;
  for (let i = 0; i < 8; i++) { frame.allLightsGen++; assert.equal(render(), -1); }
  assert.equal(reads, 0, "unchanged lamp positions never rescan the track");
  records[15] = 100;
  frame.allLightsStaticGen++; frame.allLightsGen++;
  assert.equal(render(), 1, "a static refill retries the missing caster");
});

test("god-ray uploads nearest lamps and remaps the shadowed index", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const lights = new Float32Array(45);
  lights[0] = 100; lights[6] = 10;
  lights[15] = 1; lights[21] = 10;
  lights[30] = 50; lights[36] = 10;
  const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  gfx.lampShadowBegin(ident, 0);
  gfx.lampShadowEnd();
  assert.equal(gfx.begin({ eye: [0, 0, 0], lights, invViewProj: ident }), true);
  gfx.present({ lampVol: 1, mist: 1 });
  const lightBufs = h.buffers.filter((buffer) => buffer.desc.size === LIGHT_SBO_BYTES);
  const gr = h.writes.filter((write) => lightBufs.includes(write.buffer)).at(-1);
  assert.ok(gr, "god-ray must write a nearest-N light buffer");
  assert.equal(gr.values[0], 1, "nearest lamp (1,0,0) must be slot 0");
  assert.equal(gr.values[16], 50, "next-nearest lamp must be slot 1");
  const godrayBuf = h.buffers.find((buffer) => buffer.desc.size === 288);
  const gu = h.writes.filter((write) => write.buffer === godrayBuf).at(-1).values;
  assert.equal(gu[68], 3, "numLights is the nearest-N count");
  assert.equal(gu[69], 2, "lampShadowIdx remaps frame index 0 onto nearest-N slot 2");
});

test("WGX requests timestamp-query when the adapter exposes it", async () => {
  assert.match(WGX_SOURCE, /requiredFeatures/);
  assert.match(WGX_SOURCE, /timestamp-query/);
  assert.match(WGX_SOURCE, /timestampWrites/);
});

test("depth-testing pipelines never use compare 'always' (skyLate erased the world)", async () => {
  // PerfTry.skyLate ships ON, so game.js draws the sky AFTER the opaque world
  // on every backend. GLX's sky sits at depth 1.0 under LEQUAL and is rejected
  // where the world already wrote; WGX's sky pipeline declared
  // depthCompare:"always", so the late fullscreen sky triangle overwrote every
  // world pixel — WebGPU rendered with no road, terrain, or props (only
  // cars/FX drawn after the sky survived). The invariant that pins the fix:
  // any pipeline that reads depth without writing it (sky, glow, skid, decal,
  // particles) exists to be occluded by the world, so "always" is never right
  // there. (The MS depth-resolve pass legitimately uses "always" — it WRITES
  // depth via @builtin(frag_depth) — hence the depthWriteEnabled filter.)
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  gfx.drawSky({});
  const readOnlyDepth = h.pipelineDescs.filter(
    (d) => d && d.depthStencil && !d.depthStencil.depthWriteEnabled);
  assert.ok(readOnlyDepth.length >= 1, "the sky pipeline must be among the recorded descriptors");
  for (const d of readOnlyDepth) {
    assert.notEqual(d.depthStencil.depthCompare, "always",
      "a depth-test-only pipeline must respect the world's depth (GLX LEQUAL parity)");
  }
});

test("GL depthBias [factor, units] maps to WebGPU slope scale / constant, not swapped", async () => {
  // gfx.js's contract is GL polygonOffset order: depthBias = [factor, units].
  //   GL:     offset = factor * DZ + units * r
  //   WebGPU: offset = depthBiasSlopeScale * maxSlope + depthBias * r
  // so factor -> depthBiasSlopeScale and units -> depthBias (integer), 1:1 —
  // the same mapping three's WebGPU backend uses for TLX's polygonOffset. WGX
  // once wrote factor into depthBias and units into the slope scale, so the
  // floor [4, 8], buried terrain, start line [-12, -24] and fx decals all drew
  // with the wrong constant/slope mix. Asymmetric pairs make a swap visible.
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  const mesh = gfx.createMesh({
    pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2],
  });
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const biased = () => h.pipelineDescs.filter((d) => d && d.depthStencil &&
    d.depthStencil.depthBias !== undefined && d.depthStencil.depthBias !== 0);
  const cases = [
    { bias: [-12, -24], constant: -24, slope: -12 },   // game.js _startBias
    { bias: [3, 7], constant: 7, slope: 3 },
    { bias: [-1.5, -2], constant: -2, slope: -1.5 },    // slope scale is a float: kept exact
  ];
  for (const c of cases) {
    const before = biased().length;
    gfx.draw(mesh, model, { depthBias: c.bias });
    const made = biased().slice(before);
    assert.equal(made.length, 1, "depthBias " + JSON.stringify(c.bias) + " builds one biased pipeline");
    const ds = made[0].depthStencil;
    assert.equal(ds.depthBias, c.constant, "GL units -> WebGPU depthBias (constant term)");
    assert.ok(Number.isInteger(ds.depthBias), "GPUDepthBias is an integer");
    assert.equal(ds.depthBiasSlopeScale, c.slope, "GL factor -> WebGPU depthBiasSlopeScale");
    assert.equal(ds.depthBiasClamp, 0);
  }
  // buryRibbon (the floor/terrain) takes its caller's explicit bias — game.js
  // gives terrain [2, 10] and the floor [4, 16] so the two never tie (at a
  // shared _BIAS_BURY they fought) — and falls back to WGX's _BIAS_BURY
  // [5, 10] without one: units 10 the constant, factor 5 the slope.
  let before = biased().length;
  gfx.draw(mesh, model, { buryRibbon: true, depthBias: [4, 16] });
  const own = biased().slice(before);
  assert.equal(own.length, 1);
  assert.equal(own[0].depthStencil.depthBias, 16);
  assert.equal(own[0].depthStencil.depthBiasSlopeScale, 4);
  before = biased().length;
  gfx.draw(mesh, model, { buryRibbon: true });
  const bury = biased().slice(before);
  assert.equal(bury.length, 1);
  assert.equal(bury[0].depthStencil.depthBias, 10);
  assert.equal(bury[0].depthStencil.depthBiasSlopeScale, 5);
  // The road (surfaceId 16) deliberately draws unbiased on WGX.
  const n = h.pipelineDescs.length;
  gfx.draw(mesh, model, { surfaceId: 16, depthBias: [-8, -16], doubleSided: true });
  for (const d of h.pipelineDescs.slice(n)) {
    assert.ok(!d.depthStencil || !d.depthStencil.depthBias, "road pipeline carries no depth bias");
  }
});

test("the lit-variant warm compiles through createRenderPipelineAsync, and first use still works without it", async () => {
  // The boot warm used to be eight (sixteen with MSAA) synchronous Dawn compiles
  // in one timer task. With the async API it blocks nothing, and a variant it
  // settled is the one a later draw uses — no second, synchronous compile.
  const h = makeGpuHarness({ asyncPipelines: true });
  const gfx = await h.create();
  gfx.resize();
  await new Promise((r) => setTimeout(r, 20));   // the warm's setTimeout(0), then its promises
  // Lit variants only (pos + instance buffers): FX and post pipelines now compile async at boot too.
  const warmed = h.asyncDescs.filter((d) => d.vertex && d.vertex.entryPoint === "vs_main" && d.vertex.buffers && d.vertex.buffers.length === 2);
  assert.ok(warmed.length >= 8, "every warm variant went through the async API (got " + warmed.length + ")");
  const blended = () => h.pipelineDescs.filter((d) => d && d.vertex && d.vertex.entryPoint === "vs_main" && d.fragment?.targets?.[0]?.blend);
  const syncBefore = blended().length;
  assert.equal(gfx.begin({}), true);
  const mesh = gfx.createMesh({
    pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2],
  });
  gfx.draw(mesh, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), { alpha: 0.5 });
  assert.equal(blended().length, syncBefore, "the alpha draw used the warmed variant: nothing compiled synchronously");
  assert.ok(gfx.litPipelineStats().count >= warmed.length, "the settled variants are counted like minted ones");
  // Without the API (older Chrome/Safari) the warm stays synchronous, as before.
  const s = makeGpuHarness();
  await s.create();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.asyncDescs.length, 0);
  assert.ok(s.pipelineDescs.filter((d) => d && d.vertex && d.vertex.entryPoint === "vs_main" && d.fragment?.targets?.[0]?.blend).length >= 2);
});

// The boot warm had drifted from the draws a race frame makes: floor / terrain / start-line biases and the car
// FX, ring and glass flag sets were all missing, so the first race frame minted 12 lit pipelines synchronously
// (6 keys x mirror samples 1 + main samples 4) plus the mirror's SCENE_FORMAT mip pipeline. A sync
// createRenderPipeline returns at once and the GPU process compiles it ahead of that frame's submit: on the
// macOS census the race-start frame waited ~4.9 s with the main thread idle.
test("a race-like frame after the boot warm compiles no pipeline synchronously (mirror + main)", async () => {
  const GAME = await readFile(path.join(ROOT, "js/game.js"), "utf8");
  const bias = (re) => { const m = GAME.match(re); assert.ok(m, "game.js still declares " + re); return [+m[1], +m[2]]; };
  const floor = bias(/_wmFloorD = \{[^}]*depthBias: \[(-?\d+), (-?\d+)\]/);
  const terrain = bias(/const _terrainBias = \[(-?\d+), (-?\d+)\]/);
  const start = bias(/const _startBias = \[(-?\d+), (-?\d+)\]/);
  const h = makeGpuHarness({ asyncPipelines: true, reflectTextures: true });
  const gfx = await h.create();
  gfx.resize();
  await new Promise((r) => setTimeout(r, 30));   // the warm's setTimeout(0), then its promises
  const mesh = gfx.createMesh({ pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] });
  const M = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const RACE = [
    { depthBias: floor, buryRibbon: true }, { depthBias: terrain, buryRibbon: true }, { depthBias: start, detail: 0 },
    { surfaceId: 16 }, { detail: 0.5 }, { buryRibbon: true }, {},
    { alpha: 1, noAlphaWrite: true },                                  // car-draw wheel rings, car-mesh FX quads
    { doubleSided: true, noAlphaWrite: true },                         // car-draw _rigFx
    { alpha: 0.16, doubleSided: true, noAlphaWrite: true },            // car-draw cockpit glass
    { alpha: 0.35 },                                                   // ghost / fading cars
  ];
  const before = h.pipelineDescs.length;
  assert.equal(gfx.mirrorBegin({}, 256, 128), true);
  for (const o of RACE) gfx.draw(mesh, M, o);
  gfx.mirrorEnd();
  assert.equal(gfx.begin({}), true);
  for (const o of RACE) gfx.draw(mesh, M, o);
  gfx.present({});
  const minted = h.pipelineDescs.slice(before).map((d) => (d.fragment && d.fragment.entryPoint) + (d.depthStencil ? " bias " + d.depthStencil.depthBias + "/" + d.depthStencil.depthBiasSlopeScale : "") + " x" + (d.multisample ? d.multisample.count : 1));
  assert.deepEqual(minted, [], "the race frame compiled synchronously: " + minted.join(", "));
  // No duplicate warm requests: blend implies noAlphaWrite, so { alpha, noAlphaWrite } is the { alpha } key.
  const keys = h.asyncDescs.filter((d) => d.vertex && d.vertex.entryPoint === "vs_main" && d.vertex.buffers && d.vertex.buffers.length === 2).map((d) => JSON.stringify([d.depthStencil, d.fragment.targets, d.primitive, d.multisample]));
  assert.equal(new Set(keys).size, keys.length, "every warm entry is a distinct pipeline");
});

// #13707 row 2: the test above replays a HAND-written RACE list, so it drifts with the warm it guards. This one
// records the opts the product hands gfx.draw: the real car-draw VM's race prime (the race's first frame) and
// mirror pass, day and night, plus every hoisted draw-opts literal a race draw site passes (game.js world meshes in
// all their day / night / wet variants, the car FX bags). An `alpha` field is animated (pulses, fades), so a
// literal that carries one is also replayed blended. Every recorded bag, drawn after the boot warm in the mirror
// (samples 1) and main (MSAA) passes, must hit a warmed lit variant: a new flag set or bias fails here, not mid-race.
test("every lit key a race requests (car-draw VM day + night, hoisted draw opts) is in the boot warm list", async () => {
  const LIT = ["alpha", "doubleSided", "noAlphaWrite", "depthBias", "decal", "noDepthTest", "depthCompare"];
  const recorded = new Map();   // lit-relevant JSON -> opts
  const keep = (o, from) => {
    const bag = o || {};
    const k = JSON.stringify(LIT.map((f) => (f === "alpha" ? (bag.alpha !== undefined && bag.alpha < 1) : bag[f] ?? null)));
    if (!recorded.has(k)) recorded.set(k, { opts: { ...bag }, from });
  };
  // 1. VM race frames: the race prime and the mirror pass, day and night, chase and cockpit.
  for (const cam of ["chase", "cockpit"]) for (const night of [false, true]) {
    const v = carDrawVm({ cam, casters: true });
    const { ctx, G } = v;
    ctx.CockpitOpts = Object.assign({}, ctx.CockpitOpts, { wheel: () => "f1", wheelHasScreen: () => true, interior: () => "team" });
    if (!ctx.Car3D.mirrorLightAnchors) ctx.Car3D.mirrorLightAnchors = () => [];
    if (!ctx.Car3D.bodyStyleKey) ctx.Car3D.bodyStyleKey = () => "standard";
    Object.assign(G, { raceTimeOfDay: night ? "night" : "day", track: { total: 5000, def: {} }, dashKph: (sp) => sp * 3.6, raceT: 0 });
    G.gfx.draw = (_mesh, _m, o) => keep(o, "car-draw " + cam + (night ? " night" : " day"));
    v.field((_c, i) => 1000 + i * 8);
    v.carDraw.warmCarAssets();
    assert.ok(v.carDraw.primeRace({ roughness: 0.3, carFinish: true }, night) > 0, "the race prime drew (" + cam + ")");
    v.draw(v.mirror(), night);
  }
  const vmKeys = recorded.size;
  // 2. Hoisted draw-opts literals in the race draw files (one-line `const _x = { … }` carrying a lit flag).
  // game.js reads through gameSource(): the union with its carved modules, so a draw site that moves stays covered.
  for (const rel of [GAME_REL, "js/car/car-draw.js", "js/car/car-mesh.js", "js/car/car-wheels.js", "js/car/cockpit-rig.js", "js/physics/debris-draw.js"]) {
    const src = rel === GAME_REL ? gameSource() : await readFile(path.join(ROOT, rel), "utf8");
    const sandbox = vm.createContext({});
    const at = { filename: absSrc(rel) };
    for (const m of src.matchAll(/(?:const|let)\s+(_\w+Bias)\s*=\s*(\[[^\]\n]*\])/g)) vm.runInContext(`var ${m[1]} = ${m[2]};`, sandbox, at);
    for (const m of src.matchAll(/(?:\bconst\b|\blet\b|,)\s*(_\w+)\s*=\s*(\{[^{}\n]*\})/g)) {
      const [, name, lit] = m;
      if (!LIT.some((f) => lit.includes(f))) continue;
      // Read at a draw site: game.js picks some through a local (`const m = night ? _wmTerrainN : …`).
      if ((src.match(new RegExp(`\\b${name}\\b`, "g")) || []).length < 2) continue;
      const o = vm.runInContext(`(${lit})`, sandbox, at);
      keep(o, rel + " " + name);
      if (o.alpha !== undefined) keep({ ...o, alpha: 0.5 }, rel + " " + name + " (animated alpha)");
    }
  }
  assert.ok(vmKeys >= 3, "the VM frames requested several flag sets (got " + vmKeys + ")");
  assert.ok(recorded.size > vmKeys, "the hoisted literals added the world-mesh biases");
  // 3. Replay every recorded bag after the boot warm, mirror then main pass.
  const h = makeGpuHarness({ asyncPipelines: true, reflectTextures: true });
  const gfx = await h.create();
  gfx.resize();
  await new Promise((r) => setTimeout(r, 30));   // the warm's setTimeout(0), then its promises
  const mesh = gfx.createMesh({ pos: [0, 0, 0, 1, 0, 0, 0, 0, 1], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0],
    col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] });
  const M = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const misses = [];
  const replay = (pass) => {
    for (const { opts, from } of recorded.values()) {
      const n = h.pipelineDescs.length;
      gfx.draw(mesh, M, opts);
      if (h.pipelineDescs.slice(n).some((d) => d && d.vertex && d.vertex.entryPoint === "vs_main")) misses.push(pass + ": " + from + " " + JSON.stringify(opts));
    }
  };
  assert.equal(gfx.mirrorBegin({}, 256, 128), true);
  replay("mirror");
  gfx.mirrorEnd();
  assert.equal(gfx.begin({}), true);
  replay("main");
  gfx.present({});
  assert.deepEqual(misses, [], "lit keys missing from the boot warm list (wgx.js warm[]):\n" + misses.join("\n"));
});

test("WGX source keeps the proven parity fixes", () => {
  assert.match(WGX_SOURCE, /SHD\.lampArmed = false/);
  assert.match(WGX_SOURCE, /mapState === "unmapped"/);
  assert.match(WGX_SOURCE, /pParticleAdd/);
  assert.match(WGX_SOURCE, /_grKeepNearest/);
  assert.doesNotMatch(WGX_SOURCE, /colors\[i \* 3\] \|\| 1/);
});

// PerfTry.skyLate (default ON) draws sky after the opaque world. Sky VS puts
// the FS-tri at depth 1.0; with less-equal + depthWrite off that only fills
// far-plane holes (GLX LEQUAL parity). depthCompare "always" was correct for
// sky-FIRST and catastrophic for skyLate: late sky overwrote the lit buffer
// (hall-of-mirrors / melted scenery; cars still visible because they draw after).

test("WGX R8 correctness gates hold (overflow sentinel, per-chunk hoist, SSR consume, mist)", () => {
  // F2: a per-chunk lamp table overflow is REMEMBERED (base -1 sentinel) so
  // the warn fires once per table, not 60x/s, and the write is not re-tried
  // every frame until the bake regenerates.
  assert.match(WGX_SOURCE, /seg = \{ base: -1, table \};/);
  assert.match(WGX_SOURCE, /if \(seg\.base >= 0\)/);
  // F12: the per-chunk lamp branch sits ABOVE the !cull fast path (a frame
  // without a viewProj still lights per-chunk — it just draws every chunk),
  // and a freed mesh drops its segment.
  assert.match(WGX_SOURCE, /This branch sits ABOVE the !cull fast path/);
  assert.match(WGX_SOURCE, /if \(m\.chunks\) _ciSeg\.delete\(m\.chunks\);/);
  // F5: the composite's SSR consume lanes are gated on the SSR pass having
  // RUN this frame — a skipped pass leaves last frame's ssrTex bound.
  assert.match(WGX_SOURCE, /const _ssrRan = !!\(_ssrReady && ssrBG && frameHaveProj/);
  assert.match(WGX_SOURCE, /s\[51\] = _ssrRan && o\.reflect != null \? o\.reflect : 0/);
  assert.match(WGX_SOURCE, /s\[55\] = _ssrRan \? \(o\.carReflect != null/);
  // C-7: lampVol requires mist > 0 (GLX lampVolPre / TLX lampVol parity) at
  // BOTH the early depth-need predicate and the godray arm.
  const mistGates = WGX_SOURCE.match(/\(\(o\.mist \|\| 0\) > 0 && o\.lampVol != null\)/g) || [];
  assert.ok(mistGates.length >= 2, `expected the mist gate at _lampVolEarly AND the godray arm — found ${mistGates.length}`);
});

test("WGX R8 perf changes hold (SSR depth stride, pooled merge-run, lamp-mask cache)", () => {
  // F4: the finite-difference normal strides march depthTex (FULL res), so
  // the shader takes the full-res texel through the gloss.yz pad lanes — the
  // half-res OUTPUT texel doubled the stride that edgeGrad (0.35/0.9) and the
  // hN self-hit reject were tuned at.
  assert.match(POST_SOURCE, /let dTexel = select\(texel, U\.gloss\.yz/);
  assert.match(POST_SOURCE, /let nT = dTexel \* 3\.0;/);
  assert.match(WGX_SOURCE, /s\[49\] = 1 \/ tw; s\[50\] = 1 \/ th;/);
  assert.match(WGX_SOURCE, /s\[51\] = o\.ssrQuality === 2 \? 2 : o\.ssrQuality === 1 \? 1 : 0;/,
    "the former pad lane must be written every frame so a reduced budget cannot leak into full quality");
  // F8: drawChunked's flush closure + per-state-change run object are hoisted
  // to module scope and pooled (the file's own _instDrawOpts / _litOptsBag
  // doctrine) — they were allocated per call, hundreds of times per frame.
  assert.match(WGX_SOURCE, /const _mrRun = \{/);
  assert.match(WGX_SOURCE, /function _mrFlush\(\) \{/);
  assert.doesNotMatch(WGX_SOURCE, /const flush = \(\) => \{/,
    "the per-call flush closure must stay hoisted");
  // F10: per-chunk lamp masks are cached on a generation that only advances
  // when a ranked light's position or radius moves, instead of re-running
  // visibleChunks x nL AABB tests every frame.
  // (Behaviour, not source: "WGX per-chunk lamp masks stay cached across a mirror pass" counts the AABB tests.)
  assert.match(WGX_SOURCE, /const _lmCache = new WeakMap\(\);/);
  // F7-lite: the dead DRAW_FLOATS const is gone (it looked like the stride but
  // nothing read it); the deferral doctrine stays written down.
  assert.doesNotMatch(WGX_SOURCE, /const DRAW_FLOATS\b/);
  assert.match(WGX_SOURCE, /DOCTRINE \(F7, deferred\)/);
});

test("WGX ground mist matches GLX band/strength", async () => {
  // lit.js: exp(-lowH * (0.09 / mh)), no *0.5, clamp 0.45 — not exp(-lowH/(mh*20)).
  assert.match(CHUNKS_SOURCE, /exp\(-lowH \* \(0\.09 \/ mh\)\)/);
  assert.doesNotMatch(CHUNKS_SOURCE, /mh \* 20\.0/);
  // Heavy-mist fill (fog weather, 2026-10-21): the 0.45 ceiling lifts by 0.2 x the
  // same smoothstep(1.1, 1.5) gate GLX uses, so light mist keeps exactly 0.45.
  assert.match(CHUNKS_SOURCE, /clamp\(mistAmt, 0\.0, 0\.45 \+ 0\.2 \* mistFill\)/);
  assert.match(CHUNKS_SOURCE, /let mistFill = smoothstep\(1\.1, 1\.5, mistK\);/);
  const glx = await readFile(path.join(ROOT, "js/render/glx/shaders/glsl-lit.js"), "utf8");
  assert.match(glx, /float mistFill = smoothstep\(1\.1, 1\.5, uGroundMist\);/);
  assert.match(glx, /clamp\(mist, 0\.0, 0\.45 \+ 0\.2 \* mistFill\)/);
});

test("WGX full parity batch is wired", () => {
  assert.match(CHUNKS_SOURCE, /0\.90, 0\.96, 1\.12/);
  assert.match(CHUNKS_SOURCE, /biasTerm \* F\.params6\.y/);
  assert.match(CHUNKS_SOURCE, /baseRefl = mix\(0\.14, 0\.72/);
  assert.match(CHUNKS_SOURCE, /bankThresh/);
  assert.match(CHUNKS_SOURCE, /U\.p5\.y/);
  assert.match(POST_SOURCE, /loadCompDepth/);
  assert.match(POST_SOURCE, /shaftDecay/);
  assert.match(POST_SOURCE, /carReflect = U\.upVS\.w/);
  assert.match(WGX_SOURCE, /maxAnisotropy: 4/);
  assert.match(WGX_SOURCE, /depthStencil\.depthBias = dbC/);   // dbC = GL units (see the depthBias mapping test)
  assert.match(WGX_SOURCE, /carBoxScale/);
  assert.match(WGX_SOURCE, /binding: 7, resource: next\.depthSampleView/);
  assert.match(WGX_SOURCE, /sunShaftDecay/);
  assert.match(WGX_SOURCE, /f\.lightning/);
});

test("WGX LIT keeps high-severity GLX parity sites", () => {
  // Clearcoat sun lobe must take KEY LIGHT (lit.js uKeyMul).
  assert.match(CHUNKS_SOURCE, /shadow \* keyMul \* clearcoat/);
  // Static shadow bias tracks SHADOW DISTANCE (lit.js biasTerm * range/80).
  assert.match(CHUNKS_SOURCE, /biasTerm \* \(shRange \/ 80\.0\)/);
  // FOG TINT asymmetric warm/cool (not the linear ±0.16 shortcut).
  assert.match(CHUNKS_SOURCE, /max\(fTint, 0\.0\) \* 0\.25/);
  // Road micro-normal footprint fade (grazing crawl guard).
  assert.match(CHUNKS_SOURCE, /mnFpAbs/);
  // Detail grain before roadMarkings so paint stays crisp.
  const grain = CHUNKS_SOURCE.indexOf("patchM = svnoise(wp * 0.055");
  const marks = CHUNKS_SOURCE.indexOf("roadMarkings(&albedo");
  assert.ok(grain > 0 && marks > grain, "grain must precede roadMarkings");
  assert.match(CHUNKS_SOURCE, /patchM = svnoise\(wp \* 0\.055/,
    "LIT grain must use surface-family svnoise (GLX surfaceNoise), not sky vnoise");
  // Sparse asphalt cracks ported from GLX lit.js (were dropped in WGX Block 1b).
  assert.match(CHUNKS_SOURCE, /Sparse cracks \(GLX lit\.js\)/);
  assert.match(CHUNKS_SOURCE, /crAA = max\(0\.075, 0\.015 \+ max\(fwWpos\.x, fwWpos\.z\) \* 0\.9\)/);
  // Baked MAT samples use footprint LOD — locked LOD 0 made distant tarmac bare.
  assert.match(CHUNKS_SOURCE, /fn matTexLod\(/);
  assert.match(CHUNKS_SOURCE, /textureSampleLevel\(matAlbedoTex, matSamp, tuv, matTexSlot\(mid\), matTexLod/);
  // max(ddx,ddy) LOD is the grazing smear; GLX aniso needs a geometric mean.
  assert.match(CHUNKS_SOURCE, /log2\(sqrt\(sx \* sy\)\)/);
  assert.doesNotMatch(
    CHUNKS_SOURCE,
    /fn matTexLod\([\s\S]{0,200}?let fp = max\(fwUv\.x, fwUv\.y\)/,
    "matTexLod must not key off max(fwUv) alone (grazing mip mush)",
  );
  // Phone WGX: markings mip must NOT key off the clamped AA width (mip→0 at 0.30).
  assert.match(CHUNKS_SOURCE, /let fwX = max\(fwTrk\.y, 1e-4\);/);
  assert.match(CHUNKS_SOURCE, /let mip = clamp\(1\.0 - \(fwX - 0\.10\) \/ 0\.55, 0\.0, 1\.0\);/);
  // The MAT pack sample (ONE dynamic-layer textureSample since the 30-sample
  // hoist was collapsed — WGSL allows non-uniform layer/UV expressions, only
  // the CALL must sit in uniform CF) keeps implicit LOD + anisotropy — GLX
  // texture() parity. Must sit BEFORE the front_facing branch (non-uniform).
  const packSample = CHUNKS_SOURCE.indexOf("textureSample(matAlbedoTex, matSamp, uvSel, matTexSlot(midClamp))");
  const ffBranch = CHUNKS_SOURCE.indexOf("if (!ff && !isRoadDraw) { N = -N; }");
  assert.ok(packSample > 0 && ffBranch > packSample,
    "MAT pack textureSample must be hoisted before the front_facing branch");
  assert.match(CHUNKS_SOURCE, /albedo \* litPack\.rgb \* 2\.0/);
  // The normal-pack sample rides the same UV/layer selection (walls included).
  const packNrmSample = CHUNKS_SOURCE.indexOf("textureSample(matNormalTex, matSamp, uvSel, matTexSlot(midClamp))");
  assert.ok(packNrmSample > 0 && ffBranch > packNrmSample,
    "normal pack textureSample must be hoisted before the front_facing branch");
  assert.doesNotMatch(
    CHUNKS_SOURCE,
    /let aaX = clamp\(fwTrk\.y, 1e-4, 0\.30\);\s*[\s\S]{0,400}?let mip = clamp\(1\.0 - \(aaX/,
    "markings mip must not reuse the clamped aaX (phone bare-ribbon death)",
  );
});

test("WGX god-ray and env probe match GLX gates", () => {
  // Volumetric shafts must not require sun.onScreen (GLX post.js).
  assert.doesNotMatch(WGX_SOURCE, /grStr > 0 && sun && sun\.onScreen && sun\.shaft/);
  assert.match(WGX_SOURCE, /const sunGR = !!SHD\.shadowView && grStr > 0/);
  assert.match(WGX_SOURCE, /!f\.noEnv/);
  // Env probe always applies the 150 m radial cap (baked ON).
  assert.match(WGX_SOURCE, /Math\.min\(svCull, ENV_CULL_M\)/);
  assert.match(WGX_SOURCE, /\bENV_CULL_M = 150\b/);
  assert.doesNotMatch(WGX_SOURCE, /_perfWgsl|typeof PerfTry|PerfTry\./);
  assert.doesNotMatch(CHUNKS_SOURCE, /OPT_LAMPFOGGATE/);
  assert.match(CHUNKS_SOURCE, /if \(F\.params8\.x > 0\.0\)/);
  assert.doesNotMatch(POST_SOURCE, /OPT_FLAREGATE/);
  assert.match(POST_SOURCE, /flareStr > 0\.0 && sunUV\.x >= 0\.0 && sunUV\.x <= 1\.0/);
});

test("WGX sky pipelines use less-equal depth (skyLate-safe)", () => {
  assert.match(
    WGX_SOURCE,
    /skyPipeline = device\.createRenderPipeline\(\{[\s\S]{0,500}?depthCompare: "less-equal"/,
    "skyPipeline must depth-test less-equal",
  );
  assert.match(
    WGX_SOURCE,
    /skyPipelineMS = device\.createRenderPipeline\(\{[\s\S]{0,500}?depthCompare: "less-equal"/,
    "skyPipelineMS must depth-test less-equal",
  );
  assert.doesNotMatch(
    WGX_SOURCE,
    /skyPipeline(?:MS)? = device\.createRenderPipeline\(\{[\s\S]{0,500}?depthCompare: "always"/,
    "sky pipelines must not use always (breaks skyLate)",
  );
});

test("WGSL closes the documented GLX look gaps", () => {
  assert.match(CHUNKS_SOURCE, /texture_2d_array/);
  assert.match(CHUNKS_SOURCE, /fn applyMaterial\(/);
  assert.match(CHUNKS_SOURCE, /fn applyMaterialNormal\(/);
  assert.match(CHUNKS_SOURCE, /surfaceId <= 90/);
  // Every livery-finish surface must exist in WGSL too — a finish implemented
  // on GLX alone is invisible on WebGPU and nothing else would catch it.
  for (const id of [28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44])
    assert.match(CHUNKS_SOURCE, new RegExp("surfaceId == " + id), "WGX is missing surface " + id);
  assert.match(CHUNKS_SOURCE, /wetSheen/);
  assert.match(CHUNKS_SOURCE, /fn roadMarkings\(/);
  assert.match(CHUNKS_SOURCE, /-0\.94201624/);
  assert.match(CHUNKS_SOURCE, /lampShadowTex/);
  assert.match(CHUNKS_SOURCE, /aInst0/);
  assert.match(CHUNKS_SOURCE, /matTrkArr/);
  assert.match(CHUNKS_SOURCE, /@builtin\(vertex_index\) vid/);
  assert.doesNotMatch(CHUNKS_SOURCE, /packedRoad/);
  assert.match(CHUNKS_SOURCE, /D\.mat2\.z/);
  assert.match(WGX_SOURCE, /o\.surfaceId/);
  assert.doesNotMatch(CHUNKS_SOURCE, /@location\(3\) aMatTrk/);
  assert.match(CHUNKS_SOURCE, /No 4th vertex attribute/);
  assert.match(CHUNKS_SOURCE, /fn trkFromWorld/);
  assert.match(CHUNKS_SOURCE, /12345/);
  assert.match(WGX_SOURCE, /_makeRoadLUT/);
  assert.match(WGX_SOURCE, /_roadLutBG/);
  assert.match(WGX_SOURCE, /out\[0\] = 12345/);
  // The world vertex buffer is PACKED — 28 bytes, not the 36 three float32x3s
  // cost. What must hold is the Dawn constraint, which is about the NUMBER of
  // attributes, not their width: this adapter zeroes a fourth attribute (and
  // breaks the position fetch with it), so mat and trk live in the group-2
  // storage buffer. Widening an existing attribute is fine and is what the
  // packing does — WebGPU lets a 4-component format feed a vec3 shader input.
  assert.match(WGX_SOURCE, /VERTEX_STRIDE = 28/);
  assert.match(WGX_SOURCE, /shaderLocation: 0, offset: 0,\s+format: "float32x3"/,
    "position must stay full float32 — world coordinates run to ~7 km");
  assert.match(WGX_SOURCE, /shaderLocation: 1, offset: 12, format: "snorm16x4"/);
  assert.match(WGX_SOURCE, /shaderLocation: 2, offset: 20, format: "float16x4"/,
    "colour must be half float, not a unorm byte — emissive reaches 3.4");
  assert.doesNotMatch(WGX_SOURCE, /shaderLocation: 3, offset: 36/);
  {
    // Exactly three attributes in the world layout, counted rather than
    // asserted by absence: a fourth added anywhere in that object is the
    // regression this whole storage-buffer detour exists to prevent.
    const lay = WGX_SOURCE.slice(WGX_SOURCE.indexOf("const VERTEX_POS_LAYOUT"),
                                 WGX_SOURCE.indexOf("const INSTANCE_STRIDE"));
    assert.equal((lay.match(/shaderLocation:/g) || []).length, 3,
      "the world vertex layout must carry exactly three attributes");
  }
  assert.match(WGX_SOURCE, /_expandPull/);
  assert.match(WGX_SOURCE, /hasTrk/);
  // PIECE still bounds each staged piece, but NOT the draw shape any more: on
  // the chunked road the run merge submits contiguous pieces as one large
  // non-indexed draw. That is safe because the road binds the magic-12345 LUT,
  // so its WGSL reads trkFromWorld(wpos) and never matTrkArr[vid] — and the
  // merge refuses when no LUT is bound. Evidence for the draw shapes on this
  // container's stacks: docs/archive/tools/gfx/wgx-vid-repro.mjs (30/30 OK incl. firstVertex
  // and whole draw(N) to 24576, three runs).
  assert.match(WGX_SOURCE, /const PIECE = 4095/);
  assert.match(WGX_SOURCE, /const vidDead = indexed \|\| !!(?:_roadLutBG|core\.roadLutBG);/,
    "the non-indexed merge is gated on vertex_index being provably dead");
  assert.match(WGX_SOURCE, /&& contig && vidDead && nightOK\) \{/,
    "and on contiguity, and on the night stand-down");
  assert.match(WGX_SOURCE, /const nightOK = indexed \|\| !maskL \|\| \(run\.m0 === _lm0 && run\.m1 === _lm1\);/,
    "an equal night mask still merges; a wider road mask does not; indexed meshes keep merging");
  assert.match(WGX_SOURCE, /hasTrk roads are (?:core\.)?createMesh pieces/,
    "hasTrk roads stay on createMesh pieces (chunks=null)");
  assert.match(WGX_SOURCE, /g2Layout/);
  assert.match(WGX_SOURCE, /read-only-storage/);
  // LUT-first priority survives the redundant-state cache in _bindLitVerts.
  assert.match(WGX_SOURCE, /const bg2 = _roadLutBG \|\| attrBG \|\| zeroAttrBG;/);
  assert.match(WGX_SOURCE, /pass\.setBindGroup\(2, bg2\)/);
  assert.match(WGX_SOURCE, /pieces.push\(_meshFromPull\(vert, attr, n, b.indexFormat\)\)/);
  assert.match(CHUNKS_SOURCE, /else if \(D\.mat2\.z > 15\.5 && D\.mat2\.z < 16\.5\)/);
  assert.match(WGX_SOURCE, /roadLutReady/);
  assert.match(WGX_SOURCE, /function _litOpts/);
  assert.match(WGX_SOURCE, /o\.surfaceId === 16/);
  assert.match(WGX_SOURCE, /dbl = true;/);   // road forces doubleSided in _litOpts (pooled bag)
  assert.match(WGX_SOURCE, /dbl = true;\s*\n\s*bias = null;/);   // road: doubleSided, NO bias (pooled _litOpts)
  assert.match(WGX_SOURCE, /o\.buryRibbon\) bias = o\.depthBias \|\| _BIAS_BURY/);   // bury keeps a push-back; an explicit bias (terrain/floor) wins (pooled _litOpts)
  assert.match(WGX_SOURCE, /_BIAS_BURY = \[5, 10\]/);
  assert.match(WGX_SOURCE, /Raw RGB\. Packing MAT into col\.x/);
  assert.match(WGX_SOURCE, /const GW = 32, GH = 32, SLOT = 16/);
  assert.match(WGX_SOURCE, /const MAX_S = 2000/);
  assert.match(CHUNKS_SOURCE, /let s = best\.z \+ ds;/);
  assert.match(WGX_SOURCE, /function holdSoftPresent/);
  assert.match(WGX_SOURCE, /apex26\.wgxHoldPresent/);
  assert.match(CHUNKS_SOURCE, /o\.trk = pulled\.yzw/);
  assert.match(CHUNKS_SOURCE, /@location\(3\)       trk : vec3<f32>/);
  assert.doesNotMatch(CHUNKS_SOURCE, /@interpolate\(linear\) trk/);
  assert.match(CHUNKS_SOURCE, /let useWorldTrk = fromWorld\.w > 0\.5;/);
  assert.match(CHUNKS_SOURCE, /vTrk = select\(select\(vec3<f32>\(0\.0\), in\.trk, !isRoadDraw\), fromWorld\.xyz, useWorldTrk\)/);
  assert.match(CHUNKS_SOURCE, /dpdx\(in\.trk\)/);
  assert.match(CHUNKS_SOURCE, /let vsMat = in\.matId/);
  assert.doesNotMatch(CHUNKS_SOURCE, /useVsTrk = isRoadDraw && in\.matTrk\.w > 0\.5/);
  assert.match(CHUNKS_SOURCE, /dpdx\(fromWorld\.xyz\)/);
  assert.match(CHUNKS_SOURCE, /isRoadDraw \|\| classified > 0\.5/);
  assert.doesNotMatch(WGX_SOURCE, /extra\.decal = true/);
  assert.match(WGX_SOURCE, /depthCompare: decal \? "always"/);
  assert.match(WGX_SOURCE, /const cull = !!(?:frameViewProj|core\.frameViewProj);/);
  assert.doesNotMatch(WGX_SOURCE, /o\.surfaceId !== 16/);
  assert.doesNotMatch(WGX_SOURCE, /if \(o\.buryRibbon\) return;/);
  assert.match(CHUNKS_SOURCE, /if \(!ff && !isRoadDraw\) \{ N = -N; \}/);
  assert.match(CHUNKS_SOURCE, /if \(isRoadDraw && N\.y < 0\.0\) \{ N = -N; \}/);
  assert.doesNotMatch(CHUNKS_SOURCE, /wp\.y = wp\.y \+ 0\.08/);
  assert.match(WGX_SOURCE, /const flip = \(i % 3 === 1\) \? 1 : \(i % 3 === 2\) \? -1 : 0;/);
  // Unconditional like GLX/TLX (hw-gated inside): the vMatId == 16 gate this
  // pinned never reached the edge lines (surface-id-parity.test.mjs).
  assert.doesNotMatch(CHUNKS_SOURCE, /if \(i32\(vMatId \+ 0\.5\) == 16\) \{\s*roadMarkings/);
  assert.match(CHUNKS_SOURCE, /let onRibbon = select\(dCenter <= hw \+ 0\.8, abs\(x\) <= hw \+ 0\.55, tangOk\)/);
  assert.match(CHUNKS_SOURCE, /if \(bury && !isRoadDraw && fromWorld\.w > 0\.5\) \{\s*discard;/);
  assert.doesNotMatch(CHUNKS_SOURCE, /let slab = max\(fwWpos/);
  assert.match(WGX_SOURCE, /data\.trk && data\.trk\.length >= vCount \* 3/);
  assert.match(WGX_SOURCE, /d\[base \+ 27\] = o\.buryRibbon \? 1 : 0;/);
  assert.match(FRUSTUM_SOURCE, /m3\+m2, m7\+m6, m11\+m10, m15\+m14\); \/\/ near  \(GL clip w\+z >= 0\)/);
  assert.match(WGX_SOURCE, /Frustum\.extractPlanes/);
  assert.doesNotMatch(CHUNKS_SOURCE, /1\.0, 0\.0, 1\.0/);
  assert.doesNotMatch(WGX_SOURCE, /__wgxDbg/);
  assert.match(CHUNKS_SOURCE, /trkFromWorld\(wp\.xyz\)/);
  // fs_main reaches the LUT through the uniform gate (road / buryRibbon draws
  // only — every other lit fragment used to pay the 16-iteration search for a
  // value select()ed away; 2026-09-01). The gate helper takes no derivative.
  assert.match(CHUNKS_SOURCE, /let fromWorld = trkFromWorldIf\(in\.wpos, isRoadDraw \|\| D\.mat2\.w > 0\.5\);/);
  assert.match(CHUNKS_SOURCE, /fn trkFromWorldIf\(wp: vec3<f32>, need: bool\) -> vec4<f32> \{\s*var r = vec4<f32>\(0\.0\);\s*if \(need\) \{ r = trkFromWorld\(wp\); \}/);
  assert.match(CHUNKS_SOURCE, /0\.12 \* F\.params9\.x/, "AMBIENT CONTACT DARK");
  assert.match(CHUNKS_SOURCE, /0\.16, 0\.30, wetSheen\) \* F\.params9\.y/, "LAMP WALL SPILL");
  assert.match(CHUNKS_SOURCE, /0\.6 \* F\.params9\.z/, "WINDOW SUN FLASH");
  assert.match(CHUNKS_SOURCE, /0\.18 \* F\.params9\.w/, "SKY RIM GLOW");
  assert.doesNotMatch(CHUNKS_SOURCE, /STILL DEFERRED vs GLX: uAmbContactDark/);
  assert.doesNotMatch(WGX_SOURCE, /depthResolveTex/);
  assert.doesNotMatch(WGX_SOURCE, /shadowPipelineInst/);
  assert.match(POST_SOURCE, /li < 6/, "god-ray lamp loop matches GLX GODRAY_FS consumer cap");
  assert.match(WGX_SOURCE, /_grKeepNearest\(total, 6\)/);
  assert.match(POST_SOURCE, /texture_depth_2d/);
  assert.match(POST_SOURCE, /uLampStr|lampStr/);
  assert.match(POST_SOURCE, /hazeStr|uHazeStr/);
  assert.match(POST_SOURCE, /1\.3846153846/, "SSAO/god-ray separable blur kernel");
  assert.match(FX_SOURCE, /fn vs_main[\s\S]*aCorner/, "particle shader");
});

// ── Failure shapes the old harness could not express ─────────────────────────
// Every test above runs against a device that cannot fail. These three assert
// what happens when it does, which is the only thing that matters on Safari 26:
// WebGPU there is documented to lose the device mid-pipeline-setup
// (github.com/ocornut/imgui/issues/9103, open, macOS 26 + iOS 26) and to render
// black with nothing on the console. A refusal is FINE — WGX is opt-in and GLX
// is the floor. What is not fine is refusing in a way the fallback cannot use.

test("a device that arrives already lost is refused", async () => {
  const h = makeGpuHarness({ bornLost: true });
  const gfx = await h.create();
  // `if (!device)` can never catch this: requestDevice ALWAYS returns a
  // GPUDevice, and an invalid one is signalled by `lost` being pre-resolved.
  assert.equal(gfx, null, "a born-lost device must not be accepted as a backend");
});

test("a shader that fails to compile is refused", async () => {
  const h = makeGpuHarness({ shaderError: true });
  const gfx = await h.create();
  assert.equal(gfx, null,
    "WebGPU does not throw on a bad module — createShaderModule returns a " +
    "live-looking object and the draw is silently dropped. getCompilationInfo " +
    "is the only signal, so an error there must refuse.");
});

test("a refusal leaves the canvas free for the WebGL2 fallback", async () => {
  const h = makeGpuHarness({ bornLost: true });
  const gfx = await h.create();
  assert.equal(gfx, null, "precondition: this harness refuses");
  // The cost of getting this wrong is not cosmetic. game.js can only recover a
  // claimed canvas by clearing the opt-in and RELOADING the page, so every
  // refusal a player hits becomes a reload — on exactly the platform where
  // refusal is most likely.
  assert.equal(h.canvasClaimedBy(), null,
    "WGX must prove itself BEFORE calling getContext('webgpu') on the real " +
    "canvas — a canvas is bound to one context type for life, so claiming it " +
    "and then refusing forces a page reload instead of a seamless GLX fallback");
});

test("Safari/compat: depth is textureLoad, adapter retries, lite stack skips timestamp", () => {
  // texture_depth_2d + a non-comparison sampler is a pipeline-create reject on
  // Safari 26 / compatibility mode. That used to fail the whole WGX.create().
  assert.match(CHUNKS_SOURCE, /fn loadDepth[\s\S]{0,200}textureLoad\(depthTex/);
  assert.doesNotMatch(CHUNKS_SOURCE, /textureSampleLevel\(depthTex,\s*depthSamp/);
  assert.match(POST_SOURCE, /fn ssaoDepth[\s\S]{0,200}textureLoad\(depthTex/);
  assert.match(POST_SOURCE, /fn ssrDepth[\s\S]{0,200}textureLoad\(depthTex/);
  assert.doesNotMatch(POST_SOURCE, /textureSampleLevel\(depthTex,\s*depthSamp/);
  // Slim gate is WGX_LITE (phone OR WebKit OR a prior device.lost), not
  // IS_MOBILE alone. Safari Mac is not a phone; GLX still runs the desktop
  // stack there. WGX cannot: timestamp-query + multisampled rgba16float is what
  // painted one frame then lost the device. Phone ULTRA also matches GLX
  // here — js/render/glx/post.js keys MSAA on IS_MOBILE.
  // sampleCount must be 1 or 4 in WebGPU (not GLX's 2×).
  assert.match(WGX_SOURCE, /WGX_LITE = !!\(IS_MOBILE \|\| IS_WEBKIT \|\| _litePref\)/);
  assert.match(WGX_SOURCE, /WGX_LITE \? "low-power" : "high-performance"/);
  assert.match(WGX_SOURCE, /if \(!adapter\) adapter = await navigator\.gpu\.requestAdapter\(\)/);
  // The adapter probe is shared with rg11b10ufloat-renderable now, so this
  // pins the GATE (lite skips the timer) rather than the probe's spelling.
  assert.match(WGX_SOURCE, /_canTimestamp = !WGX_LITE && _has\("timestamp-query"\)/);
  assert.match(WGX_SOURCE, /adapter\.features\.has\(name\)/);
  assert.match(WGX_SOURCE, /MSAA_COUNT = WGX_LITE \? 1 : \(_wgxMsaa4 \? 4 : 1\)/);
  assert.match(WGX_SOURCE, /apex26\.gfxWgxFail/);
});

test("desktop harness still takes the full WGX stack (GLX-parity)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  assert.equal(gfx.msaa(), 4, "desktop keeps MSAA; 4 because WebGPU permits only 1 or 4");
  assert.equal(gfx.gpuTimer().supported, true, "timestamp-query stays on the non-lite path");
  assert.equal(gfx.carShadowState().enabled, true);
  assert.equal(gfx.lampShadowState().enabled, true);
});

test("WGX MSAA follows the JSON-encoded gfxPreset: ULTRA 4×, HIGH 1×, unset 1×", async () => {
  // GameStore stores the preset JSON-encoded ('"ultra"' with the quotes);
  // 0a31155 compared the raw string and no desktop ever matched ULTRA.
  // WebGPU has no 2×, so every non-ULTRA preset — and a never-stored one,
  // the desktop default HIGH — runs 1×, mirroring GLX's HIGH cap.
  const msaaFor = async (entries) => {
    const h = makeGpuHarness({ storage: new Map(entries) });
    const gfx = await h.create();
    return gfx.msaa();
  };
  assert.equal(await msaaFor([["apex26.gfxPreset", JSON.stringify("ultra")]]), 4, "ULTRA as GameStore stores it");
  assert.equal(await msaaFor([["apex26.gfxPreset", JSON.stringify("high")]]), 1, "HIGH has no 2× on WebGPU");
  assert.equal(await msaaFor([["apex26.gfxPreset", "ultra"]]), 4, "a raw 'ultra' (probe --ls) still counts");
  assert.equal(await msaaFor([]), 1, "unset = desktop default HIGH");
  assert.equal(await msaaFor([["apex26.gfxHigh", "1"]]), 4, "legacy phone key only when the preset was never stored");
});

test("software / empty-info adapter boots WGX (soft-present, MSAA 1)", async () => {
  const h = makeGpuHarness({ softAdapter: true });
  const gfx = await h.create();
  assert.ok(gfx, "SETTINGS ▸ WEBGPU must stay on WGX on software adapters");
  assert.equal(gfx.msaa(), 1, "software path forces MSAA 1");
  assert.equal(gfx.softPresent(), true, "adapter.info.isFallbackAdapter (Chrome 140 shape) marks it software");
  assert.equal(h.WGX.lastFailure(), null);
  const legacy = makeGpuHarness({ legacyFallback: true });
  const g2 = await legacy.create();
  assert.equal(g2.softPresent(), true, "the pre-140 GPUAdapter.isFallbackAdapter still counts");
  const hw = makeGpuHarness({});
  assert.equal((await hw.create()).softPresent(), false, "a hardware adapter is not soft");
});

test("a soft readback that never settles is abandoned at the hold bound; its late settle cannot release the newer read (#11828)", async () => {
  // A document makes the soft path real: #game becomes the 2D display canvas and
  // WGX renders on an offscreen node, so present() encodes the staging copy.
  const offscreen = {
    clientWidth: 320, clientHeight: 180, width: 0, height: 0, style: {}, setAttribute() {},
    getContext: (type) => (type === "webgpu" ? { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) } : null),
  };
  const document = {
    hidden: false, body: { appendChild() {} },
    createElement: () => offscreen, addEventListener() {}, removeEventListener() {},
  };
  const h = makeGpuHarness({ softAdapter: true, document });
  const gfx = await h.create();
  assert.ok(gfx && gfx.softPresent(), "soft-present boots");
  let copies = 0;
  const makeEncoder = h.device.createCommandEncoder;
  h.device.createCommandEncoder = () => ({ ...makeEncoder(), copyTextureToBuffer() { copies++; } });
  // The GPU never drains: onSubmittedWorkDone stays pending until the test settles it.
  const drains = [];
  h.device.queue.onSubmittedWorkDone = () => new Promise((resolve) => drains.push(resolve));
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const frame = () => { if (!gfx.begin({ viewProj: I, proj: I, invProj: I, invViewProj: I })) return false; gfx.present({}); return true; };
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  gfx.resize();
  assert.equal(frame(), true);
  assert.equal(copies, 1, "the first present encodes one staging copy");
  assert.equal(gfx.softPresentState().pending, true);
  const epoch0 = gfx.softPresentState().epoch;
  h.advanceTime(10_000);
  assert.equal(frame(), false, "inside the 20 s bound begin() holds the frame");
  assert.equal(copies, 1);
  h.advanceTime(10_001);
  assert.equal(frame(), true, "past the bound one frame goes through");
  assert.equal(copies, 2, "and its present() encodes a fresh readback: #game-soft is not frozen");
  const st = gfx.softPresentState();
  assert.equal(st.pending, true, "the new read holds the gate");
  assert.equal(st.epoch, epoch0 + 1, "the abandoned read's epoch is retired");
  assert.equal(st.seq, 2);
  assert.ok(!h.buffers.filter((b) => b.desc.usage & 64)[0].destroyed, "the in-flight MAP_READ buffer is never destroyed");
  // The abandoned read settles late: it must not clear the newer read's pending flag.
  drains[0]();
  await flush();
  assert.equal(gfx.softPresentState().pending, true, "a late settle of the abandoned read leaves the new read pending");
  assert.equal(frame(), false, "so the loop stays held behind the new read");
  assert.equal(copies, 2);
  // The new read settles: the gate opens and the next frame reads back again.
  drains[1]();
  await flush();
  assert.equal(gfx.softPresentState().pending, false, "the newest read releases the gate");
  assert.equal(frame(), true);
  assert.equal(copies, 3);
});

test("non-enumerable GPUAdapterInfo (Lavapipe Xvfb) still counts as software", async () => {
  // Chrome Lavapipe headed: adapter.info stringifies as "{}" but .architecture is
  // "swiftshader". Missing this misclassified hardware and skipped soft-present.
  const h = makeGpuHarness({ softAdapterNonEnum: true });
  const gfx = await h.create();
  assert.ok(gfx, "non-enumerable swiftshader arch must still boot WGX");
  assert.equal(gfx.msaa(), 1);
  assert.match(WGX_SOURCE, /infoBlob = \[dev, ven, arch, desc\]/,
    "adapter sniff must read GPUAdapterInfo fields directly, not JSON.stringify only");
});

test("soft-present uses ephemeral staging buffers for visible 2D blit", () => {
  assert.match(WGX_SOURCE, /localStorage.getItem\("apex26.wgxCapture"\)/);
  assert.match(WGX_SOURCE, /_capPref === "0" \? false/);
  assert.match(WGX_SOURCE, /softPresent: \(\) => !!_softGpu/);
  assert.match(WGX_SOURCE, /function awaitSoftPresent\(/);
  assert.match(WGX_SOURCE, /function _softDisplayEncode\(/);
  assert.match(WGX_SOURCE, /function _softDisplayFinish\(/);
  assert.match(WGX_SOURCE, /onSubmittedWorkDone\(\)\.then\(finish/);
  assert.match(WGX_SOURCE, /maxPx >= 8[\s\S]{0,200}_softBlitNotify\(/);
  assert.match(WGX_SOURCE, /if \(_softHold \|\| _softDisplayPending\) return null/,
    "hold + one in-flight map — menu/pits must not consume the only reliable SwiftShader map");
  assert.match(WGX_SOURCE, /function _softDisplayAbort\(/);
  assert.match(WGX_SOURCE, /seq: _softBlitSeq/);
  assert.match(WGX_SOURCE, /sceneGen: _softSceneGen/);
  assert.match(WGX_SOURCE, /function invalidateSoftPresent\(/);
  assert.match(WGX_SOURCE, /Do NOT destroy the in-flight MAP_READ buffer/);
  assert.match(WGX_SOURCE, /const needGen = _softSceneGen/,
    "awaitSoftPresent waits for a blit at the snapCam scene generation, not a later encode");
  assert.match(WGX_SOURCE, /_softShownGen >= needGen \|\| \(shown0 === 0 && seq > 0\)/);
  assert.match(WGX_SOURCE, /function _capFinish\(cap\)/);
  assert.match(WGX_SOURCE, /function _capFinish\(cap\)[\s\S]*onSubmittedWorkDone\(\)\.then\(finish/);
  assert.doesNotMatch(
    WGX_SOURCE.replace(/^[ \t]*\/\/.*$/gm, ""),
    /function _queueSoftPresent\(/,
    "persistent soft-present queue removed — use ephemeral _softDisplayEncode",
  );
  assert.doesNotMatch(
    WGX_SOURCE.replace(/^[ \t]*\/\/.*$/gm, ""),
    /if \(_softGpu && _softBusy\) return false/,
    "begin() must not drop frames while soft-present readback is in flight",
  );
  assert.match(WGX_SOURCE, /function _bootFail\(reason\)/,
    "post-soft boot refusals must tear down the soft GPU canvas + device");
  assert.match(WGX_SOURCE, /_gpuCanvas\.parentNode\.removeChild\(_gpuCanvas\)/,
    "failed soft WGX boot must detach the offscreen canvas before GLX fallback");
  assert.match(WGX_SOURCE, /_webdriverSoft/,
    "navigator.webdriver must arm soft-present like GLX without classifying content soft");
  assert.match(WGX_SOURCE, /_softAdapter \|\| _blitForced \|\| _webdriverSoft/,
    "_softGpu must OR the webdriver presentation latch");
  // Soft-present: configure the offscreen webgpu canvas BEFORE claiming #game
  // as 2D — otherwise a configure fail locks #game and same-page GLX dies.
  const claim = WGX_SOURCE.slice(
    WGX_SOURCE.indexOf("ctx = canvas.getContext(\"webgpu\")"),
    WGX_SOURCE.indexOf("const PRESENT_TEST_MS"));
  assert.match(claim, /_configureCanvas\(\)[\s\S]{0,200}?_displayCanvas\.getContext\("2d"/,
    "2D on #game must follow a successful offscreen configure");
  assert.doesNotMatch(claim, /_displayCanvas\.getContext\("2d"[\s\S]{0,200}?_configureCanvas\(\)/,
    "claiming #game 2D before configure re-locks same-page GLX fallback");
});

test("Safari UA downgrades rgba16float swapchain to bgra8unorm", async () => {
  const h = makeGpuHarness({
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
    glx: { isMobile: true, mobileTier: true },
    preferredFormat: "rgba16float",
  });
  const gfx = await h.create();
  assert.ok(gfx, "iPhone-class WebGPU must still boot when preferred format is float");
  assert.equal(gfx.msaa(), 1);
  assert.ok(h.configureCalls.length > 0, "canvas must be configured");
  assert.equal(h.configureCalls[0].format, "bgra8unorm",
    "visible swapchain must downgrade rgba16float on WGX_LITE");
});

test("Safari UA takes the slim WGX stack (msaa 1, no timestamp)", async () => {
  const h = makeGpuHarness({
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  });
  const gfx = await h.create();
  assert.equal(gfx.msaa(), 1);
  assert.equal(gfx.gpuTimer().supported, false);
  assert.equal(gfx.carShadowState().enabled, false);
  assert.equal(gfx.lampShadowState().enabled, false);
});

test("device.lost climbs the ladder: full -> lite (level 1 persisted, reload)", async () => {
  const storage = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, onReload: () => { reloads += 1; } });
  await h.create();
  h.loseDevice({ reason: "unknown" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(storage.get("apex26.gfxWgxLevel"), "1", "first desktop loss lands on the lite rung");
  assert.equal(storage.get("apex26.gfxWgxLite"), "1", "legacy flag kept in step");
  assert.equal(reloads, 1, "the rung retry is a reload, not a GLX surrender");
});

test("WGX escalation reloads (rung retry, then GLX skip) arm the Graphics reset notice (#3513)", async () => {
  for (const level of [null, "2"]) {
    const storage = new Map(level ? [["apex26.gfxWgxLevel", level]] : []);
    const session = new Map();
    const atReload = [];
    const h = makeGpuHarness({ storage, session, onReload: () => { atReload.push(session.get("apex26.ctxLostNotice") || null); } });
    await h.create();
    h.loseDevice({ reason: "unknown" });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(atReload, ["1"], (level ? "GLX skip" : "rung retry") + ": the notice is stashed before the reload");
  }
});

// SETTINGS ▸ DISPLAY ▸ SCREENSHOTS NATIVE ("0") / 2D BLIT ("1") set _outProbeOff,
// which mutes the black-output probe and its escalation. It must not mute a
// dead device: the visible device.lost branch escalates through _wgxEscalate
// alone, and the flag's early return there left a frozen canvas with no rung,
// no reload and no WebGL2 fallback. A saved-only "1" on hardware is "ignored"
// for presentation but still set the flag, so it froze the same way.
for (const [label, lane, val] of [
  ["NATIVE (local 0)", "local", "0"],
  ["saved 2D BLIT on hardware (local 1)", "local", "1"],
  ["2D BLIT this tab (session 1)", "session", "1"],
]) {
  test(`device.lost escalates in SCREENSHOTS capture mode: ${label}`, async () => {
    const storage = new Map(lane === "local" ? [["apex26.wgxCapture", val]] : []);
    const session = new Map(lane === "session" ? [["apex26.wgxCapture", val]] : []);
    let reloads = 0;
    const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
    const gfx = await h.create();
    gfx.resize();
    gfx.begin({});
    gfx.present({});
    h.loseDevice({ reason: "unknown" });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(storage.get("apex26.gfxWgxLevel"), "1", "a visible loss climbs to the lite rung in capture mode too");
    assert.match(storage.get("apex26.gfxWgxFail") || "", /device lost \(unknown/, "reason recorded for COPY DIAG");
    assert.equal(reloads, 1, "the rung retry reloads — a lost device cannot be revived in place");
    assert.equal(gfx.backendState().lost, true, "every entry point must see the dead device");
    assert.equal(h.logs({ ns: "gfx" }).filter((r) => /suppressed escalate/.test(r.msg)).length, 0,
      "device.lost is not the output probe: nothing about it is suppressed");
  });
}

test("capture mode still mutes the GPU-error flood ladder, and says so ONCE", async () => {
  // What _outProbeOff IS for: a capture session on a software/odd adapter must
  // not climb the ladder on its own validation noise. But the old early return
  // left _lost false, so every error after the cap re-entered _wgxEscalate and
  // logged a warn per error — the per-draw flood GPU_ERR_LOG_CAP exists to stop.
  const storage = new Map([["apex26.wgxCapture", "0"]]);
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  gfx.resize();
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 10; i++) h.device.onuncapturederror({ error: { message: "flood " + f + "." + i } });
    gfx.begin({}); gfx.present({});
  }
  assert.equal(storage.get("apex26.gfxWgxLevel"), undefined, "capture mode: no rung for a GPU-error flood");
  assert.equal(session.get("apex26.gfxClaimFail"), undefined);
  assert.equal(reloads, 0);
  assert.equal(gfx.backendState().lost, false, "the device is not lost; capture keeps presenting");
  assert.equal(h.logs({ ns: "gfx" }).filter((r) => /suppressed escalate/.test(r.msg)).length, 1,
    "the suppression is announced once, not once per GPU error");
});

test("device.lost on the lite rung climbs to minimal (level 2), not GLX", async () => {
  const storage = new Map();
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    storage, session, onReload: () => { reloads += 1; },
  });
  await h.create();
  h.loseDevice({ reason: "unknown" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(storage.get("apex26.gfxWgxLevel"), "2", "a lite loss must retry minimal before surrendering");
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "no session skip while rungs remain");
  assert.equal(reloads, 1);
});

test("minimal rung: no post targets, no env probe, and a loss there exits to GLX", async () => {
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  assert.equal(gfx.msaa(), 1, "minimal implies the lite MSAA 1");
  assert.equal(gfx.envFaceBegin(0, [0, 0, 0], {}), null, "env probe refused on minimal");
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  // 320x180 canvas -> the post chain's half-res aux targets would be 160x90.
  // Minimal leaves pComposite unbuilt, so none may exist.
  const halfRes = h.textures.filter((t) => Array.isArray(t.desc.size) &&
    t.desc.size[0] === 160 && t.desc.size[1] === 90);
  assert.equal(halfRes.length, 0, "minimal must not allocate the half-res post targets");
  gfx.present({});   // blit path must not throw with post unbuilt
  assert.equal(storage.get("apex26.gfxWgxOk"), "1", "a presented frame counts one clean session");
  h.loseDevice({ reason: "unknown" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(storage.get("apex26.gfxWgxOk"), "0", "a loss zeroes the heal streak");
  assert.equal(storage.get("apex26.gfxWgxLevel"), "2", "no rung above minimal");
  assert.equal(session.get("apex26.gfxClaimFail"), "1", "minimal loss surrenders the tab to GLX");
  assert.equal(session.get("apex26.gfxBound"), "webgl2", "the RENDERER label must say (WEBGL2)");
  assert.equal(reloads, 1, "the surrender reload boots GLX in this tab");
});

test("a JS throw in begin() strikes out to GLX only at the cap, not on frame one", async () => {
  const storage = new Map();
  const session = new Map();
  let reloads = 0, notice = null;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; notice = session.get("apex26.ctxLostNotice") || null; } });
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true, "healthy begin");
  h.setEncoderFail(true);
  assert.equal(gfx.begin({}), false);   // strike 1
  assert.equal(gfx.begin({}), false);   // strike 2
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "two strikes must not surrender");
  assert.equal(reloads, 0);
  assert.equal(gfx.begin({}), false);   // strike 3 = cap
  assert.equal(session.get("apex26.gfxClaimFail"), "1", "the cap surrenders the tab to GLX");
  assert.equal(session.get("apex26.gfxBound"), "webgl2", "the RENDERER label must say (WEBGL2)");
  assert.match(storage.get("apex26.gfxWgxFail") || "", /begin threw/, "reason recorded");
  assert.equal(reloads, 1);
  assert.equal(notice, "1", "the strike-out reload explains itself on the menu (#3513)");
  h.setEncoderFail(false);
  assert.equal(gfx.begin({}), false, "after the cap the backend stays down for this tab");
});

test("a minimal loss with blocked sessionStorage arms the boot canary and reloads into WebGL2 (#9038)", async () => {
  // Without the reload the tab sat on a lost WGX: a race in progress kept a
  // dead canvas. The armed canary makes the reload safe: renderer-boot boots
  // WebGL2 for a load that finds it (no reload loop).
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  const session = new Map();
  let reloads = 0, probeAtReload = null;
  const h = makeGpuHarness({ storage, session, blockSession: true,
    onReload: () => { reloads += 1; probeAtReload = storage.get("apex26.gfxBackendProbe"); } });
  const gfx = await h.create();
  gfx.resize();
  gfx.begin({});
  gfx.present({});
  h.loseDevice({ reason: "unknown" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "skip write must not stick");
  assert.equal(probeAtReload, "webgpu", "the canary is armed BEFORE the reload, so the next load boots WebGL2");
  assert.equal(reloads, 1, "the canary hands the tab to GLX instead of leaving a dead canvas");
});

test("with both stores blocked a minimal loss does not reload (no way to stop a loop)", async () => {
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, blockSession: true, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  gfx.resize();
  gfx.begin({});
  gfx.present({});
  h.vm.localStorage.setItem = () => { throw new Error("blocked localStorage"); };
  h.loseDevice({ reason: "unknown" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reloads, 0);
});

test("a first target set that cannot allocate escalates instead of a black canvas for ever (#9038)", async () => {
  // No previous set to keep: begin() returned false before every strike/heal
  // path, and after TARGET_RETRY_MAX the retry latched off. Now a few failures
  // with no set climb the ladder like a device loss (default rung: slim reload).
  const storage = new Map();
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  gfx.resize();
  h.device.createTexture = () => { throw new Error("injected target alloc failure"); };
  for (let i = 0; i < 10 && !reloads; i++) {
    assert.equal(gfx.begin({}), false, "no set, no frame");
    h.advanceTime(60000);   // past every same-size cooldown
  }
  assert.equal(reloads, 1, "the dead first set must escalate to a reload");
  assert.equal(storage.get("apex26.gfxWgxLevel"), "1", "climbs to the slim rung, as a device loss does");
  assert.match(storage.get("apex26.gfxWgxFail") || "", /target alloc/);
});

test("clean sessions heal the ladder: minimal steps back to lite after a streak", async () => {
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  for (let boot = 1; boot <= 5; boot++) {
    const h = makeGpuHarness({ storage });
    const gfx = await h.create();
    gfx.resize();
    assert.equal(gfx.begin({}), true);
    gfx.present({});   // first presented frame of the boot = one clean session
    if (boot < 5) {
      assert.equal(storage.get("apex26.gfxWgxLevel"), "2", `rung must hold until the streak (boot ${boot})`);
      assert.equal(storage.get("apex26.gfxWgxOk"), String(boot));
    }
  }
  assert.equal(storage.get("apex26.gfxWgxLevel"), "1", "five clean sessions step minimal down to lite");
  assert.equal(storage.get("apex26.gfxWgxOk"), "0", "streak restarts for the next rung");
});

test("phone WGX matches GLX: no MSAA on a phone (mobileTier is isMobile, #6519)", async () => {
  // GLX: msaaSamples = IS_MOBILE ? 0 : min(4, …) (js/render/glx/post.js). WGX used to
  // key MSAA on a separate tier flag, so GRAPHICS: ULTRA on a phone took multisampled
  // rgba16float and lost the device after one frame. The two flags are now one (#6519).
  const h = makeGpuHarness({ glx: { isMobile: true, mobileTier: true } });
  const gfx = await h.create();
  assert.equal(gfx.isMobile, true);
  assert.equal(gfx.mobileTier, true);
  assert.equal(gfx.msaa(), 1);
  assert.equal(gfx.gpuTimer().supported, false);
  assert.equal(gfx.carShadowState().enabled, false);
});

test("every sampleCount WGX requests is one WebGPU actually allows (1 or 4)", async () => {
  // The spec (w3.org/TR/webgpu) permits sampleCount 1 or 4 and nothing else.
  // WGX shipped 2 — mirroring GLX's 2× WebGL MSAA — and every real device
  // answered "Multisample count (2) is not supported" for each MS pipeline,
  // then cascaded Invalid RenderPipeline / Invalid BindGroupLayout off it.
  // The old assertions read msaa() === 2 and passed: they never asked a GPU.
  // This one checks the descriptors, so a future retune cannot pick 2 or 8.
  const LEGAL = new Set([1, 4]);
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  gfx.begin({});
  gfx.present({});
  assert.ok(LEGAL.has(gfx.msaa()), `msaa() must be 1 or 4, got ${gfx.msaa()}`);
  const texBad = h.textures.filter((t) => t.desc.sampleCount != null && !LEGAL.has(t.desc.sampleCount));
  assert.deepEqual(texBad.map((t) => t.desc.sampleCount), [], "illegal texture sampleCount");
  assert.ok(h.pipelines.length > 0, "harness must record pipeline descriptors");
  const pipeBad = h.pipelines.filter((p) =>
    p.desc && p.desc.multisample && p.desc.multisample.count != null
      && !LEGAL.has(p.desc.multisample.count));
  assert.deepEqual(pipeBad.map((p) => p.desc.multisample.count), [], "illegal pipeline multisample count");
  assert.ok(h.textures.some((t) => t.desc.sampleCount === 4), "desktop must still allocate MS targets");
  assert.match(CHUNKS_SOURCE, /textureLoad\(src,\s*c,\s*3\)/,
    "DEPTH_RESOLVE must min all four 4× samples, not just 0 and 1");
});

test("rg11b10ufloat is only rendered into when the device grants the feature", async () => {
  // Fourth defect of the same family, and the one that survived fixing the
  // other three: rg11b10ufloat carries TEXTURE_BINDING and the copy usages in
  // core WebGPU, but RENDER_ATTACHMENT needs the OPTIONAL
  // "rg11b10ufloat-renderable" feature. WGX allocated the bloom/godray targets
  // in it unconditionally to mirror GLX's R11F_G11F_B10F, and a live device
  // answered "Color format (TextureFormat::RG11B10Ufloat) is not color
  // renderable" per target, then "WGX unavailable" — a silent GLX fallback.
  const RENDERABLE = 1;  // GPUTextureUsage.RENDER_ATTACHMENT in this harness
  // WGX runs inside a vm context, so its arrays carry THAT realm's prototype
  // and deepStrictEqual rejects them on identity alone. Copy before comparing.
  const asked = (h) => h.deviceRequests.map((f) => Array.from(f));

  // WITHOUT the feature: nothing may be rendered into that format.
  const plain = makeGpuHarness();
  const gplain = await plain.create();
  gplain.resize(); gplain.begin({}); gplain.present({});
  assert.deepEqual(asked(plain), [["timestamp-query"]],
    "must not ask for a feature the adapter never advertised");
  const illegal = plain.textures.filter((t) =>
    t.desc.format === "rg11b10ufloat" && (t.desc.usage & RENDERABLE));
  assert.equal(illegal.length, 0, "rg11b10ufloat render target without the feature");
  const pipeIllegal = plain.pipelines.filter((p) =>
    (((p.desc || {}).fragment || {}).targets || []).some((t) => t && t.format === "rg11b10ufloat"));
  assert.equal(pipeIllegal.length, 0, "pipeline writes rg11b10ufloat without the feature");
  // The post chain must still EXIST — downgraded, not dropped.
  assert.ok(plain.textures.some((t) => t.desc.format === "rgba16float" && (t.desc.usage & RENDERABLE)),
    "bloom/godray must downgrade to the HDR scene format, not disappear");

  // WITH the feature: ask for it, and use it.
  const rich = makeGpuHarness({ adapterFeatures: ["timestamp-query", "rg11b10ufloat-renderable"] });
  const grich = await rich.create();
  grich.resize(); grich.begin({}); grich.present({});
  assert.deepEqual(asked(rich), [["timestamp-query", "rg11b10ufloat-renderable"]]);
  assert.ok(rich.textures.some((t) => t.desc.format === "rg11b10ufloat" && (t.desc.usage & RENDERABLE)),
    "the granted feature must actually be used (half the bytes per post pixel)");
  // Bloom pipelines must write the SAME format as those targets. Godray/blur
  // already did; bloom down/up shipped on SCENE_FORMAT (rgba16float) and
  // every bloom draw was a color-format mismatch once the feature was granted.
  assert.match(WGX_SOURCE, /pBloomDown\s*=\s*(?:core\.)?fsPipe\([^,]+,\s*(?:core\.)?POST_HDR_FORMAT/);
  assert.match(WGX_SOURCE, /pBloomUp\s*=\s*(?:core\.)?fsPipe\([^,]+,\s*(?:core\.)?POST_HDR_FORMAT/);
  const bloomPipeWrong = rich.pipelines.filter((p) =>
    (((p.desc || {}).fragment || {}).targets || []).some((t) => t && t.format === "rgba16float")
    && /BLOOM/i.test(JSON.stringify(p.desc || {})));
  // Source invariant is the net; the harness may not label pipelines BLOOM.
  assert.ok(rich.pipelines.some((p) =>
    (((p.desc || {}).fragment || {}).targets || []).some((t) => t && t.format === "rg11b10ufloat")),
    "at least one post pipeline must target the granted rg11b10ufloat format");

  // Adapter advertises, device withholds — the case a device-side re-derive
  // exists for. Reading the adapter's answer here would allocate the illegal
  // format again.
  const liar = makeGpuHarness({
    adapterFeatures: ["timestamp-query", "rg11b10ufloat-renderable"],
    deviceFeatures: ["timestamp-query"],
  });
  const gliar = await liar.create();
  gliar.resize(); gliar.begin({}); gliar.present({});
  const liarBad = liar.textures.filter((t) =>
    t.desc.format === "rg11b10ufloat" && (t.desc.usage & RENDERABLE));
  assert.equal(liarBad.length, 0, "must re-derive the format from the DEVICE, not the adapter");
});

test("no WGSL derivative sits where control flow can be non-uniform", () => {
  // 'dpdx must only be called from uniform control flow' is a COMPILE error that
  // invalidates the whole lit pipeline; WGX then refuses and the game falls back
  // to WebGL2 with only a console warning. It shipped that way — the material
  // helpers took fwidth behind material-id branches and early returns, and a
  // callee that returns early non-uniformly poisons its CALLER too, so the fix
  // is structural: derivatives at the fs_main entry, footprint passed down.
  // No g flag: a global regex reused with .test() keeps lastIndex, so the body
  // after a matching one was searched from that offset (a dpdx at the top of
  // SHADOW's vs_main, right after LIT's long fs_main, slipped through).
  // matchAll below takes a fresh global copy.
  const DERIV = /\b(dpdx|dpdy|fwidth)\s*\(/;
  const DERIV_ALL = new RegExp(DERIV.source, "g");
  // Structural, not an allow-list of spellings: two sessions fixed this in
  // parallel and picked different names, and a list of exact lines would have
  // called the other one's correct code a regression. The invariant is about
  // POSITION. Walk every `fn` in the module and require that any body taking a
  // derivative is an entry point — a helper that takes one is reachable from a
  // material branch by construction, and a wrapper is the worst case because
  // the call site then looks like ordinary arithmetic (that is exactly how the
  // original fw1 shipped, and how it survived the first fix as dead code).
  const stripped = CHUNKS_SOURCE.replace(/^[ \t]*\/\/.*$/gm, "");
  const fns = [];
  for (const m of stripped.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    let i = stripped.indexOf("{", m.index);
    if (i < 0) continue;
    let depth = 0;
    let end = i;
    for (; end < stripped.length; end++) {
      if (stripped[end] === "{") depth++;
      else if (stripped[end] === "}" && --depth === 0) break;
    }
    fns.push({ name: m[1], body: stripped.slice(i, end + 1) });
  }
  assert.ok(fns.length > 20, `expected the WGSL module's functions, found ${fns.length}`);
  const offenders = fns
    .filter((f) => DERIV.test(f.body) && !/^fs_main/.test(f.name))
    .map((f) => f.name);
  assert.deepEqual(offenders, [],
    "a derivative (or a wrapper around one) lives outside a fragment entry point");

  // Same walk on the post chain — SSAO already hoists; a helper-side dpdx
  // there would slip through a CHUNKS_SOURCE-only ratchet.
  const postStripped = POST_SOURCE.replace(/^[ \t]*\/\/.*$/gm, "");
  const postFns = [];
  for (const m of postStripped.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    let i = postStripped.indexOf("{", m.index);
    if (i < 0) continue;
    let depth = 0, end = i;
    for (; end < postStripped.length; end++) {
      if (postStripped[end] === "{") depth++;
      else if (postStripped[end] === "}" && --depth === 0) break;
    }
    postFns.push({ name: m[1], body: postStripped.slice(i, end + 1) });
  }
  const postOff = postFns
    .filter((f) => DERIV.test(f.body) && !/^fs_main/.test(f.name))
    .map((f) => f.name);
  assert.deepEqual(postOff, [],
    "wgsl-post.js: a derivative lives outside a fragment entry point: " + postOff.join(","));

  // Uniform means before the FIRST branch, not merely inside fs_main: an early
  // `return` or an `if` above the derivative poisons everything after it.
  for (const f of fns.filter((f) => /^fs_main/.test(f.name) && DERIV.test(f.body))) {
    const firstBranch = f.body.search(/\b(if|for|while|loop|switch|return|discard)\b/);
    for (const d of f.body.matchAll(DERIV_ALL)) {
      assert.ok(firstBranch === -1 || d.index < firstBranch,
        `${f.name}: ${d[1]} at ${d.index} sits after the first branch at ${firstBranch}`);
    }
  }

  // …and the footprint must reach every consumer as a parameter.
  // World-position derivatives also drive the hammered cotangent frame.
  // Pin their inputs and reuse explicitly; the control-flow walk above still
  // requires every derivative to precede the first branch in fs_main.
  for (const re of [/let hmDP1 = dpdx\(in\.wpos\);/,
                    /let hmDP2 = dpdy\(in\.wpos\);/,
                    /let fwWpos = abs\(hmDP1\) \+ abs\(hmDP2\);/,
                    /let fwTrkAttr = abs\(dpdx\(in\.trk\)\) \+ abs\(dpdy\(in\.trk\)\);/,
                    /applyMaterialNormal\(i32\(vMatId \+ 0\.5\), &N, vDist, in\.wpos, fwWpos\);/,
                    /applyMaterialTexNormal\(i32\(vMatId \+ 0\.5\), &N, vDist, in\.wpos, fwWpos, litNrm, packOn, NmatPre\);/,
                    // F, not U. This pin was written against the shipped text and so
                    // FROZE a compile error: `U` is the SKY program's binding, and this
                    // call sits in LIT, which binds `F : FrameU`. Dawn rejected the whole
                    // lit shader — "unresolved value 'U'" — and this assertion was holding
                    // the defect in place. A pin copied from the source proves only that
                    // nobody changed it. tests/unit/wgsl-bindings.test.mjs now checks the
                    // property instead: no program may name another program's binding.
                    /roadMarkings\(&albedo, &rough, vTrk, fwTrk, F\.pitLane, F\.pitBox\);/,
                    // The one the first fix missed: this sits behind `if (detail
                    // > 0.001)`, so it must READ the hoisted footprint.
                    /let mnFpAbs = max\(fwWpos\.x, fwWpos\.z\);/]) {
    assert.match(CHUNKS_SOURCE, re, `footprint plumbing changed: ${re}`);
  }
});

test("MAT array upload is byte-exact like GLX texSubImage3D, not sRGB-converted", () => {
  // copyExternalImageToTexture into rgba8unorm linearises sRGB. The pack is
  // mean-normalised to 128 so albedo*tex*2 is a no-op — a linearised 128
  // (~0.22) crushes tarmac vs WebGL2. writeTexture of the straight bytes from
  // Assets.readLayerBytes (scratch WebGL2, never a premultiplied 2D canvas)
  // matches GLX's raw RGBA8 upload.
  assert.match(WGX_SOURCE, /function _matLayerBytes\(/);
  assert.match(WGX_SOURCE, /device\.queue\.writeTexture\(\{ texture: tex, origin: \[0, 0, i\] \}/);
  assert.match(WGX_SOURCE, /placePx\[i \* bpr\] = placePx\[i \* bpr \+ 1\] = placePx\[i \* bpr \+ 2\] = 128/);
  assert.match(WGX_SOURCE, /const _presentFormat = _softGpu \? LDR_FORMAT : format/);
  assert.match(WGX_SOURCE, /pFXAA\s*=\s*(?:core\.)?fsPipe\((?:core\.)?_?Post\.FXAA,\s*(?:core\.)?(?:_presentFormat|presentFormat)/);
});

test("MAT/env mip blit UVs cover the full parent mip, not the top-left quadrant", () => {
  // _generateMips used pos.xy / textureDimensions(src). pos is DEST pixels;
  // src dim is the parent mip — that UV range is 0..0.5 and every generated
  // mip was a zoomed corner. GLX generateMipmap box-filters the whole image.
  assert.match(WGX_SOURCE, /let dstSize = max\(floor\(srcSize \* 0\.5\), vec2<f32>\(1\.0\)\)/);
  assert.match(WGX_SOURCE, /textureSampleLevel\(src, samp, pos\.xy \/ dstSize, 0\.0\)/);
  assert.doesNotMatch(
    WGX_SOURCE,
    /let dim = vec2<f32>\(textureDimensions\(src\)\);\s*return textureSampleLevel\(src, samp, pos\.xy \/ dim/,
    "mip blit must not divide dest pixels by the parent mip size",
  );
});

test("the MAT array sampler asks for anisotropy, like GLX and TLX", () => {
  // GLX caps the MAT array at aniso 4 and TLX sets anisotropy = 4; WGX asked for
  // none, so tarmac went to mip mush at grazing angles on the WebGPU backend
  // alone. WebGPU only allows maxAnisotropy > 1 when all three filters are
  // "linear", and a rejecting driver must fall back rather than fail create().
  assert.match(WGX_SOURCE, /maxAnisotropy:\s*4/);
  const desc = /const _matSampDesc = \{[\s\S]*?\};/.exec(WGX_SOURCE);
  assert.ok(desc, "the MAT sampler descriptor moved");
  for (const f of ["magFilter", "minFilter", "mipmapFilter"]) {
    assert.match(desc[0], new RegExp(`${f}:\\s*"linear"`), `${f} must be linear for maxAnisotropy`);
  }
  assert.match(WGX_SOURCE, /catch \(_\) \{\s*matArraySamp = device\.createSampler\(_matSampDesc\);/);
});

test("setMaterialMaps owns pack textures and destroys them on unload/replace", async () => {
  // GLX deletes prior arrays in setMaterialMaps; WGX used to orphan GPUTexture
  // objects on unload/tier-swap and left materialMapState stale only via flags
  // (views still bound). Observe destruction the way the audit remediation asks.
  const h = makeGpuHarness();
  const gfx = await h.create();
  const placeholders = h.textures.filter((t) =>
    Array.isArray(t.desc.size) && t.desc.size[0] === 1 && t.desc.size[1] === 1
      && t.desc.size[2] === 17 && t.desc.mipLevelCount == null);
  assert.ok(placeholders.length >= 1, "init must allocate the 1×1×17 placeholder");

  const px = new Uint8Array([128, 128, 128, 255]);
  const images = [px];
  const albedo = gfx.createTextureArray(1, images, 17);
  const normal = gfx.createTextureArray(1, images, 17);
  assert.ok(albedo && albedo.texture && normal && normal.texture);
  const scales = new Float32Array(17);
  scales[1] = 4;
  gfx.setMaterialMaps({ albedo, normal, scales });
  let st = gfx.materialMapState();
  assert.equal(st.albedo, true);
  assert.equal(st.normal, true);
  assert.equal(st.layers, 1);
  assert.equal(albedo.texture.destroyed, false);

  gfx.setMaterialMaps(null);
  // Retired, not destroyed in-frame: a draw recorded earlier this frame may
  // still reference the view, so the texture rides _retiredBufs to the
  // frame's submit (the same list the VBO growth paths use).
  assert.equal(albedo.texture.destroyed, false, "unload retires the owned albedo until the frame's submit");
  assert.equal(gfx.begin({}), true);
  gfx.present({});
  assert.equal(albedo.texture.destroyed, true, "unload must destroy owned albedo after the frame submit");
  assert.equal(normal.texture.destroyed, true, "unload must destroy owned normal after the frame submit");
  for (const p of placeholders) {
    assert.equal(p.destroyed, false, "placeholder must survive unload");
  }
  st = gfx.materialMapState();
  assert.equal(st.albedo, false);
  assert.equal(st.normal, false);
  assert.equal(st.layers, 0);

  const a2 = gfx.createTextureArray(1, images, 17);
  const n2 = gfx.createTextureArray(1, images, 17);
  gfx.setMaterialMaps({ albedo: a2, normal: n2, scales });
  const a3 = gfx.createTextureArray(1, images, 17);
  const n3 = gfx.createTextureArray(1, images, 17);
  gfx.setMaterialMaps({ albedo: a3, normal: n3, scales });
  assert.equal(gfx.begin({}), true);
  gfx.present({});
  assert.equal(a2.texture.destroyed, true, "replace must destroy previous albedo (after the frame submit)");
  assert.equal(n2.texture.destroyed, true, "replace must destroy previous normal (after the frame submit)");
  assert.equal(a3.texture.destroyed, false);
  gfx.setMaterialMaps(null);
  assert.equal(gfx.begin({}), true);
  gfx.present({});
  assert.equal(a3.texture.destroyed, true);
  assert.equal(n3.texture.destroyed, true);
});

test("WGSL derivative uniform control flow: fw1 is gone for good", () => {
  // Two sessions fixed this independently and picked different names — fwWpos/
  // fwTrk on the deploy lineage, fwW/fwT here (via the fw2/fw3 wrappers, so the
  // hoist is one call rather than four dpdx). The naming is arbitrary; what is
  // NOT arbitrary is that no scalar fw1 wrapper exists to be called from a
  // material branch. That was the original bug, and it survived the first fix as
  // dead code. The plumbing itself is asserted by "no WGSL derivative sits where
  // control flow can be non-uniform" above; this pins the deletion.
  assert.doesNotMatch(CHUNKS_SOURCE, /fn\s+fw1\s*\(/, "fn fw1 must not come back — a wrapper hides the derivative");
  assert.doesNotMatch(CHUNKS_SOURCE.replace(/^[ \t]*\/\/.*$/gm, ""), /\bfw1\s*\(/, "no calls to fw1 may remain");
});

test("derivatives stay OUT of the material helper bodies (the WGSL NaN-white road)", () => {
  // The mechanism the hoist above fixes, pinned per-helper: these functions
  // all early-return on per-fragment values (roadMarkings on trk.z > 0.5 — the
  // road surface itself), so a derivative INSIDE any of them either
  // invalidates the whole lit pipeline (enforcing Dawn: WGX silently fell back
  // to GLX) or executes UNDEFINED values exactly where the returns diverge
  // (warning-mode Dawn: the entire road + shoulders rendered NaN-white on
  // phones while grass, walls and cars — hw 0, early return before any
  // derivative — looked fine). Widths are computed at fs_main top and threaded
  // in; every pattern width is linear in them, so the chain-rule scaling is
  // exact. Verified against a real Dawn device by tools/gfx/wgx-validate.mjs.
  const helpers = ["matBumpHeight", "matTexUV", "applyMaterialTexNormal",
                   "applyMaterialNormal", "applyMaterial", "roadMarkings"];
  for (const name of helpers) {
    const m = CHUNKS_SOURCE.match(new RegExp("fn " + name + "\\([^)]*\\)[^{]*\\{[\\s\\S]*?\\n\\}", ""));
    assert.ok(m, "helper fn " + name + " exists in wgsl-chunks.js");
    assert.doesNotMatch(m[0], /dpdx|dpdy|fwidth|fw1\(/,
      "fn " + name + " must not take screen-space derivatives — hoist to fs_main top and pass widths in");
  }
});

test("_mkBuffer uses writeBuffer (not mappedAtCreation)", () => {
  // Dawn's mappable pool exhausts on the ~35 MB chunked scenery buffer and then
  // fails even 208-byte meshes (measured 2026-08-17; white world with HUD only).
  // Strip line comments first — the writeBuffer rationale still names the old flag.
  const code = WGX_SOURCE.replace(/^[ \t]*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /mappedAtCreation\s*:\s*true/,
    "_mkBuffer must use queue.writeBuffer, not mappedAtCreation");
  assert.match(WGX_SOURCE, /queue\.writeBuffer\(buf/, "_mkBuffer must writeBuffer the payload");
});

test("WGX.gpuErrors and WGX.isSupported report clean error diagnostics", async () => {
  const h = makeGpuHarness();
  assert.equal(typeof h.WGX.isSupported, "function");
  assert.equal(typeof h.WGX.isSupported(), "boolean");
  assert.equal(typeof h.WGX.gpuErrors, "function");
  const initialErrors = h.WGX.gpuErrors();

  await h.create();
  assert.equal(typeof h.device.onuncapturederror, "function", "device.onuncapturederror must be wired");

  h.device.onuncapturederror({ error: { message: "synthetic validation error" } });
  assert.equal(h.WGX.gpuErrors(), initialErrors + 1, "WGX.gpuErrors() must increment on uncaptured error");
});

// #5699 row 23: _gpuErrors/_gpuFirstMsg are module-scope (a failed create's post-mortem), and a second create kept the
// first device's count: past GPU_ERR_LOG_CAP its errors never logged, and gpuFirstError named the old device's.
test("a second WGX.create starts its GPU-error account clean (#5699 row 23)", async () => {
  const h = makeGpuHarness();
  const g1 = await h.create();
  for (let i = 0; i < 9; i++) h.device.onuncapturederror({ error: { message: "first device " + i } });
  assert.equal(h.WGX.gpuErrors(), 9);
  try { g1.destroy && g1.destroy(); } catch (_) { /* harness */ }
  const g2 = await h.create();
  assert.equal(h.WGX.gpuErrors(), 0, "the new device starts at 0");
  h.device.onuncapturederror({ error: { message: "second device" } });
  assert.equal(h.WGX.gpuErrors(), 1);
  assert.equal(g2.gpuFirstError(), "second device", "the first error named is the new device's");
});

test("runtime uncaptured GPU errors escalate to GLX at the log cap", async () => {
  // Same ladder as device.lost: a default-rung boot climbs slim/minimal first.
  // Start on the minimal rung so the cap's destination is GLX, not a reload.
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  gfx.resize();
  // The cap spans FRAMES. An invalid bind errors once per draw, so eight
  // arrive inside ONE frame from one freed decal texture — and the ladder
  // used to reload the phone a rung down for a defect gone by the next
  // frame. Eight errors in one frame: counted, logged, no surrender.
  for (let i = 0; i < 8; i++) {
    h.device.onuncapturederror({ error: { message: "synthetic validation error " + i } });
  }
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "eight GPU errors in ONE frame must not surrender");
  assert.equal(reloads, 0);
  // A flood that persists across three presented frames is a dead backend.
  assert.equal(gfx.begin({}), true); gfx.present({});
  h.device.onuncapturederror({ error: { message: "synthetic validation error frame 2" } });
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "two frames of errors must not surrender");
  assert.equal(gfx.begin({}), true); gfx.present({});
  h.device.onuncapturederror({ error: { message: "synthetic validation error frame 3" } });
  assert.equal(session.get("apex26.gfxClaimFail"), "1", "eight-plus GPU errors over three frames surrender the tab to GLX");
  assert.equal(session.get("apex26.gfxBound"), "webgl2");
  assert.match(storage.get("apex26.gfxWgxFail") || "", /runtime GPU errors \(\d+ over 3 frames\)/);
  assert.equal(reloads, 1);
});

test("GPU errors spread across a session are not a flood", async () => {
  // 2026-09-24: the counters were lifetime totals, so eight one-off errors in
  // three frames HOURS apart reloaded the tab a rung down. Quiet frames reset
  // the run; a real flood (errors every frame) still escalates.
  const storage = new Map([["apex26.gfxWgxLevel", "2"]]);
  const session = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ storage, session, onReload: () => { reloads += 1; } });
  const gfx = await h.create();
  gfx.resize();
  const quiet = (n) => { for (let i = 0; i < n; i++) { gfx.begin({}); gfx.present({}); } };
  for (let k = 0; k < 6; k++) {
    for (let i = 0; i < 3; i++) h.device.onuncapturederror({ error: { message: "sporadic " + k } });
    quiet(5);
  }
  assert.equal(h.WGX.gpuErrors() >= 18, true, "every error is still counted for WGX.gpuErrors()");
  assert.equal(session.get("apex26.gfxClaimFail"), undefined, "sporadic errors separated by quiet frames never surrender");
  assert.equal(reloads, 0);
  for (let f = 0; f < 3; f++) {
    for (let i = 0; i < 3; i++) h.device.onuncapturederror({ error: { message: "flood " + f } });
    quiet(1);
  }
  assert.equal(session.get("apex26.gfxClaimFail"), "1", "a flood across consecutive frames still escalates");
});

test("pipelines that share a shader module never use layout:'auto'", async () => {
  // Two `layout:"auto"` pipelines are NEVER bind-group compatible, even when
  // byte-identical — and a pair built from ONE module exists precisely to be
  // used interchangeably with ONE bind group (sky + skyMS, particle alpha +
  // additive). Both pairs shipped that way: every MSAA-4 sky draw and every
  // additive spark draw raised "created with a default layout, and is not
  // compatible" and dropped the whole frame's command buffer. Invisible in
  // this container (software adapters force MSAA 1; the mock validates
  // nothing) — found 2026-08-17 by the first real pixel capture
  // (tools/gfx/wgx-capture.mjs / gfx-probe.mjs on software adapters).
  // This test pins the structural rule the fixes follow, using only the
  // descriptors the harness already records.
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize(); gfx.begin({}); gfx.present({});
  const byModule = new Map();
  for (const p of h.pipelines) {
    const mod = p.desc && p.desc.vertex && p.desc.vertex.module;
    if (!mod) continue;
    if (!byModule.has(mod)) byModule.set(mod, []);
    byModule.get(mod).push(p.desc);
  }
  const shared = [...byModule.values()].filter((g) => g.length > 1);
  assert.ok(shared.length >= 2, "expected shared-module pipeline groups (lit variants, sky pair)");
  for (const group of shared) {
    const autos = group.filter((d) => d.layout === "auto");
    assert.equal(autos.length, 0,
      `${group.length} pipelines share one shader module and ${autos.length} use layout:"auto" — ` +
      `give the group one explicit createPipelineLayout so a single bind group is valid with all of them`);
  }
});

test("bloom pipelines target POST_HDR_FORMAT, the bloom mips' own format", () => {
  // The bloom mip textures are POST_HDR_FORMAT (rg11b10ufloat when granted);
  // the pipelines were SCENE_FORMAT for months. The mismatch only exists when
  // the feature is granted AND the perf tier lets bloom run — no container
  // run reaches that pair (software forces MSAA 1 and low tiers), so this is
  // pinned at the source. Real-device confirmation lives in wgx-capture runs.
  assert.match(WGX_SOURCE, /fsPipe\((?:core\.)?_?Post\.BLOOM_DOWN,\s*(?:core\.)?POST_HDR_FORMAT/,
    "pBloomDown must target POST_HDR_FORMAT (the bloom mip texture format)");
  assert.match(WGX_SOURCE, /fsPipe\((?:core\.)?_?Post\.BLOOM_UP,\s*(?:core\.)?POST_HDR_FORMAT/,
    "pBloomUp must target POST_HDR_FORMAT (the bloom mip texture format)");
});

// WGX POST PARITY (2026-10-04): four places WGX's post chain diverged from the
// GLX/TLX references (glsl-post.js, tsl-post.js). Source pins plus the uploads.
test("WGX post parity: SSAO normal, haze plume space, bloom order, mirror tone curve", async () => {
  const post = POST_SOURCE.replace(/^[ \t]*\/\/.*$/gm, "");
  const glsl = await readFile(path.join(ROOT, "js/render/glx/shaders/glsl-post.js"), "utf8");
  // 1. WGSL dpdy steps DOWN the framebuffer, GL dFdy UP (three maps dFdy to
  //    "- dpdy"): un-negated, the reconstructed normal faced away from the eye.
  assert.match(glsl, /vec3 crN = cross\(dFdx\(P\), dFdy\(P\)\);/, "the GLX reference");
  assert.match(post, /let crN = cross\(dpdx\(P\), -dpdy\(P\)\);/);
  const bareDpdy = [...post.matchAll(/(\S)\s*dpdy\(/g)].filter((m) => m[1] !== "-").map((m) => m[0]);
  assert.deepEqual(bareDpdy, [], "every dpdy in the post chain is negated (y-down window coords)");
  // 2. The plume anchor (dirtFx.yz) is uploaded GL-space (y-up): test + scroll
  //    in GL uv, the warp's y flipped back to texture space.
  assert.match(glsl, /vec2 hd = \(vLogUV - uHazeUV - vec2\(0\.0, 0\.08\)\) \* vec2\(3\.2, 1\.0\);/, "the GLX reference");
  assert.match(post, /let gUV = vec2<f32>\(in\.uv\.x, 1\.0 - in\.uv\.y\);\s*let hd = \(gUV - U\.dirtFx\.yz - vec2<f32>\(0\.0, 0\.08\)\) \* vec2<f32>\(3\.2, 1\.0\);/);
  assert.match(post, /let hp = gUV\.y \* 90\.0 - U\.fx\.z \* 11\.0;/);
  assert.match(post, /sceneUV = in\.uv \+ vec2<f32>\(hw\.x, -hw\.y\);/, "the shimmer rises");
  assert.doesNotMatch(post, /in\.uv - U\.dirtFx\.yz/, "y-down uv against a y-up anchor");
  // 3. Bloom: bright pass FIRST (one bilinear tap, GLX BRIGHT_FS knee), Karis
  //    on the first downsample of it — never Karis over the full-res scene.
  const down = /const BLOOM_DOWN = `([\s\S]*?)`;/.exec(POST_SOURCE)[1];
  const iBright = down.indexOf("if (U.mode > 1.5)"), iKaris = down.indexOf("if (U.mode > 0.5)");
  assert.ok(iBright > 0 && iBright < iKaris && iKaris < down.indexOf("let w0 = 0.125"), "bright pass, then Karis");
  const bright = down.slice(iBright, down.indexOf("let t  = U.texel"));
  assert.equal((bright.match(/textureSampleLevel/g) || []).length, 1, "one bilinear tap (a 2x2 box at half res)");
  assert.match(glsl, /float knee = uThreshold \* 0\.5 \+ 1e-4;/);
  assert.match(bright, /let knee = U\.threshold \* 0\.5 \+ 1e-4;/, "GLX BRIGHT_FS knee");
  assert.match(bright, /return vec4<f32>\(c \* \(max\(soft, lum - U\.threshold\) \/ max\(lum, 1e-4\)\), 1\.0\);/);
  assert.doesNotMatch(bright, /\bw0\b|1\.0 \+ max/, "no Karis on the bright pass");
  assert.doesNotMatch(down, /U\.threshold > 0\.0/, "the mode lane picks the pass, not the threshold");
  assert.match(WGX_SOURCE, /s\[2\] = i === 0 \? threshold : 0; s\[3\] = i === 0 \? 2 : i === 1 \? 1 : 0;/);
  assert.match(WGX_SOURCE, /s\[4\] = o\.exposure != null \? o\.exposure : 1\.0; s\[5\] = s\[6\] = s\[7\] = 0;/,
    "the bright pass tests EXPOSED luminance (GLX BRIGHT_FS uExposure)");
  // 4. The mirror takes the frame's white point + five ACES knobs (GLX
  //    MIRROR_FS, TLX mirror) AND, when the post chain graded the frame, its
  //    colour grade + dither (params.w); the fallback blit + smoke tests the stand-in.
  assert.match(glsl, /c \*= uExposure;\s*if \(uHdrGradeOn > 0\.5\) c = applyHdrGrade\(c\);\s*c = ditherLSB\(colourGrade\(acesTonemap\(c \/ uWhitePoint\)\)\);/,
    "the GLX reference (exposure, HDR grade, curve; #7673)");
  assert.match(CHUNKS_SOURCE, /struct BlitU \{ params : vec4<f32>, aces : vec4<f32>, tone : vec4<f32>,\s*grade : vec4<f32>, shadowStr : vec4<f32>, hiLift : vec4<f32> \};/);
  assert.match(CHUNKS_SOURCE, /acesTonemap\(hdr \/ max\(B\.tone\.y, 1e-3\), B\.aces\.x, B\.aces\.y, B\.aces\.z, B\.aces\.w, B\.tone\.x\)/);
  assert.doesNotMatch(CHUNKS_SOURCE, /acesTonemap\(hdr, 2\.51/, "hard-coded coefficients");
  assert.match(CHUNKS_SOURCE, /BLIT_UNIFORM_BYTES:\s*96/);
  assert.match(WGX_SOURCE, /_mirrorComposite\(exposure, _postReady \? o\.tune : _TONE_STANDIN, _postReady \? o : null\);/);
  assert.match(WGX_SOURCE, /_tonemapBlit\(exposure\);\s*_mirrorComposite\(exposure, _TONE_STANDIN\);/);
  assert.equal((WGX_SOURCE.match(/writeBuffer\(blitUBO, 0, _blitParams\([^)]*\), 1, _TONE_STANDIN\)\)/g) || []).length, 2,
    "both boot smoke tests write the whole BlitU (zero tone lanes = a 0/0 curve = 'rendered black')");

  // The uploads, through the mock device.
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  gfx.mirrorRect([0.4, 0.1, 0.2, 0.06]);
  assert.equal(gfx.mirrorBegin({}, 64, 16), true);
  gfx.mirrorEnd();
  assert.equal(gfx.begin({}), true);
  const mark = h.writes.length;
  gfx.present({ exposure: 2, threshold: 0.875, bloom: 0.5, tune: { bloomSpread: 0.5,
    whitePoint: 1.25, acesA: 3, acesB: 0.25, acesC: 3.5, acesD: 0.75, acesE: 0.5 } });
  const ws = h.writes.slice(mark);
  const i0 = ws.findIndex((w) => w.values.length === 8 && w.values[2] === 0.875);
  assert.ok(i0 >= 0, "the bloom level-0 upload");
  assert.equal(ws[i0].values[4], 2, "level 0 carries the exposure (threshold in exposed units)");
  const modes = [];
  for (let i = i0; i < ws.length && ws[i].values.length === 8 && (i === i0 || ws[i].values[2] === 0); i++) modes.push(ws[i].values[3]);
  assert.ok(modes.length >= 3, `a 3+ level chain at 320x180, got ${modes.length}`);
  assert.deepEqual(modes, [2, 1, ...modes.slice(2).map(() => 0)], "bright pass, Karis, then plain");
  const mir = ws.filter((w) => w.buffer.desc.size === 96 && w.values[1] === 1).at(-1);
  assert.ok(mir, "the mirror composite's BlitU upload (flip = 1)");
  assert.equal(mir.values[0], 2, "exposure");
  assert.deepEqual(mir.values.slice(4, 10), [3, 0.25, 3.5, 0.75, 0.5, 1.25], "aces a..e + whitePoint from the tune");
  assert.equal(mir.values[3], 1, "the graded frame grades its mirror inset too");
  assert.ok(mir.values[12] > 0 && mir.values[14] > 0, "contrast / saturation knobs reach the inset (TUNE_DEFS defaults)");
});

test("WGX resolves MSAA depth for the flare only when the composite samples it", async () => {
  const h = makeGpuHarness({ recordPass: true });
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.msaa(), 4);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const vp = identity.slice();
  vp[11] = 1; // Sun direction's clip w equals its z.
  function depthPasses(sunDir, opts) {
    assert.equal(gfx.begin({ viewProj: vp, invProj: identity, sunDir }), true);
    const start = h.passCalls.length;
    gfx.present({ reflect: 0, carReflect: 0, ...opts });
    return h.passCalls.slice(start).filter(([name, [desc]]) =>
      name === "beginRenderPass" && !desc.colorAttachments.length && desc.depthStencilAttachment).length;
  }
  assert.equal(depthPasses([0, 0.5, 1]), 1, "bright on-screen sun");
  assert.equal(depthPasses([0, 0.5, -1]), 0, "behind the camera");
  assert.equal(depthPasses([3, 0.5, 1]), 0, "off the screen");
  assert.equal(depthPasses([0, 0.5, 1], { flareMul: 0 }), 0, "disabled flare");
  assert.equal(depthPasses([1 + 2 ** -25, 0.5, 1]), 1, "the uploaded f32 x rounds onto the edge");
  assert.equal(depthPasses([3, 0.5, 1], { ssao: 0.5 }), 1, "SSAO still samples depth");
});

test("shadow model UBO flushes once per pass (not per cast)", () => {
  // Lit draws already batch via _flushDrawUBO. Shadow used to upload 16
  // floats per castShadow* (sun + car + lamp). WebGPU Fundamentals:
  // fill one typed array, one writeBuffer, dynamic offsets at setBindGroup.
  assert.match(WGX_SOURCE, /function _flushShadowModelUBO/,
    "one flush must exist, matching the lit _flushDrawUBO shape");
  assert.match(WGX_SOURCE, /shadowModelRing/,
    "CPU ring must exist (SHADOW_SLOTS × 64 floats)");
  assert.match(WGX_SOURCE, /const SHADOW_SLOTS = MAX_DRAWS;/,
    "shadow capacity must cover dense static graph batches");
  assert.match(WGX_SOURCE, /shadow caster ring overflow/,
    "future capacity regressions must be diagnosed");
  for (const name of ["shadowEnd", "carShadowEnd", "lampShadowEnd"]) {
    const idx = WGX_SOURCE.indexOf("function " + name + "(");
    assert.ok(idx >= 0, name + " exists");
    const body = WGX_SOURCE.slice(idx, idx + 900);
    assert.match(body, /_flushShadowModelUBO\(\)/, name + " must flush the shadow model ring");
    // Deferred-submit shape: the End flushes its ring REGION, then stashes the
    // shared encoder for the frame submit (writeBuffer is queue-ordered, so
    // the flush still lands before the submit that consumes it). A raw
    // queue.submit here would resurrect the 3-extra-submits-per-frame shape.
    const flushAt = body.indexOf("_flushShadowModelUBO()");
    const stashAt = body.indexOf("_pendingShadowEnc = shadowEncoder");
    assert.ok(flushAt >= 0 && stashAt > flushAt, name + " must flush before stashing the encoder");
    assert.doesNotMatch(body, /queue\.submit/, name + " must not submit — the frame submit carries it");
  }
  // The frame submit must put the shadow encoder AHEAD of the main encoder,
  // and the region watermark must reset with the slot counter.
  assert.match(WGX_SOURCE, /\[sh\.finish\(\), mainEnc\.finish\(\)\]/,
    "frame submit orders shadow work before the main encoder");
  assert.match(WGX_SOURCE, /_shadowFlushed \* SHADOW_MODEL_STRIDE/,
    "shadow flush must be a region write at the watermark offset");
  const set = WGX_SOURCE.match(/function _shadowSetModel\([\s\S]*?\n    \}/);
  assert.ok(set, "_shadowSetModel exists");
  assert.doesNotMatch(set[0], /setBindGroup\([^)]*\[slot/,
    "_shadowSetModel must not allocate a fresh offset array per cast");
});

test("quad FX and decal UBOs flush once per lit pass (not per stamp)", () => {
  // Blob shadows (~field size) and car decals used per-slot writeBuffer into
  // already-dynamic-offset rings. Same leftover shape as the shadow model
  // flush: fill a CPU ring, one upload before litPass.end().
  const write = WGX_SOURCE.match(/function _writeQuadFx\([\s\S]*?\n    \}/);
  assert.ok(write, "_writeQuadFx exists");
  assert.doesNotMatch(write[0], /writeBuffer/,
    "_writeQuadFx must only fill quadFxRing — no per-stamp queue upload");
  const withoutFlush = WGX_SOURCE
    .replace(/function _flushQuadFxUBO\([\s\S]*?\n    \}/, "")
    .replace(/function _flushDecalUBO\([\s\S]*?\n    \}/, "");
  assert.doesNotMatch(withoutFlush, /writeBuffer\(quadFxUBO/,
    "quadFxUBO must be written only from _flushQuadFxUBO");
  assert.doesNotMatch(withoutFlush, /writeBuffer\(decalUBO/,
    "decalUBO must be written only from _flushDecalUBO");
  assert.match(WGX_SOURCE, /function _flushLitRings/,
    "draw + quad + decal rings must flush together so an End site cannot forget one");
  for (const name of ["envFaceEnd", "present"]) {
    const idx = WGX_SOURCE.indexOf("function " + name + "(");
    assert.ok(idx >= 0, name + " exists");
    const body = WGX_SOURCE.slice(idx, idx + 1400);
    assert.match(body, /_flushLitRings\(\)/, name + " must flush all lit rings");
    const flushAt = body.indexOf("_flushLitRings()");
    const endAt = body.indexOf("litPass.end()");
    assert.ok(flushAt >= 0 && endAt > flushAt, name + " must flush before litPass.end()");
  }
  const stamp = WGX_SOURCE.match(/function _drawQuadStamp\([\s\S]*?\n    \}/);
  assert.ok(stamp, "_drawQuadStamp exists");
  assert.doesNotMatch(stamp[0], /setBindGroup\([^)]*\[slot/,
    "_drawQuadStamp must not allocate a fresh offset array per stamp");
});

test("blur separable passes use a dynamic-offset UBO ring (not one shared write)", () => {
  // H then V (and times>1) into one uniform region before submit left every
  // pass seeing the last writeBuffer — SSAO/god-ray axes collapsed.
  assert.match(WGX_SOURCE, /hasDynamicOffset:\s*true/,
    "blur bind group layout must advertise dynamic offsets");
  assert.match(WGX_SOURCE, /_blurWriteSlot/,
    "each H/V pass must allocate a distinct blurUBO slot");
  assert.match(WGX_SOURCE, /setBindGroup\(0,\s*\w+,\s*\[off\]\)/,
    "blur draws must pass the slot offset to setBindGroup");
});

test("drawParticles never destroys the VBO mid-frame (retire, flush after submit)", () => {
  // game.js calls drawParticles twice per frame (alpha smoke, then additive
  // sparks). Growth between the two used to destroy a buffer the frame's pass
  // had already recorded: "used in submit while destroyed", one invalid
  // command buffer, the whole frame dropped. The old buffer must be RETIRED
  // and destroyed only after the frame's submit. Dual ping-pong slots
  // (particleVBO[i]) also keep smoke/sparks from sharing one writeBuffer target.
  const draw = WGX_SOURCE.match(/function drawParticles\([\s\S]*?\n    \}/);
  assert.ok(draw, "drawParticles exists");
  assert.doesNotMatch(draw[0], /particleVBO(?:\[\w+\])?\.destroy\(\)/,
    "drawParticles must not destroy the old VBO in-frame — push it to _retiredBufs");
  assert.match(draw[0], /_retiredBufs\.push\(particleVBO/,
    "grown-over VBO must be retired for the post-submit flush");
  assert.match(draw[0], /const i = stream === 2 \? 2 : additive \? 1 : 0;/,
    "smoke, rain (#13905) and sparks must own distinct VBO/UBO slots before submit");
  assert.match(WGX_SOURCE, /_retireFlush\(\)/,
    "present must flush retired buffers after submit");
});

test("every lit-ring flush clamps its slot counter to the ring capacity", () => {
  // The slot counters keep counting past the ring on overflow frames (the
  // draws beyond the cap are skipped, not recorded) — an unclamped
  // writeBuffer length then reads past the ring and throws a synchronous
  // OperationError inside present(), which the strike ladder reads as a
  // dying device. The quad flush carried the clamp; the draw and decal
  // flushes are its siblings.
  const draw = WGX_SOURCE.match(/function _flushDrawUBO\(\)[\s\S]*?\n    \}/);
  const quad = WGX_SOURCE.match(/function _flushQuadFxUBO\(\)[\s\S]*?\n    \}/);
  const decal = WGX_SOURCE.match(/function _flushDecalUBO\(\)[\s\S]*?\n    \}/);
  assert.ok(draw && quad && decal, "all three flushes exist");
  assert.match(draw[0], /Math\.min\(_drawSlot, MAX_DRAWS\)/, "draw flush clamps");
  assert.match(quad[0], /Math\.min\(_fxQuadSlot, FX_QUAD_SLOTS\)/, "quad flush clamps");
  assert.match(decal[0], /Math\.min\(_fxDecalSlot, FX_DECAL_SLOTS\)/, "decal flush clamps");
});

test("freeMesh owns the road-LUT storage buffer and clears the global bind group", () => {
  // On the createMesh road path the LUT sbuf was referenced only through the
  // global _roadLutBG — every track rebuild leaked ~262 KB on exactly the
  // memory-constrained tier that takes this path. The mesh now carries
  // ownership, and freeing the owner must also drop the global bind group or
  // the next draw binds a destroyed buffer.
  const free = WGX_SOURCE.match(/function freeMesh\(m\)[\s\S]*?\n    \}/);
  assert.ok(free, "freeMesh exists");
  assert.match(free[0], /m\.lutSbuf/, "freeMesh destroys the owned LUT sbuf");
  assert.match(free[0], /_roadLutBG = null/, "freeMesh clears the global LUT bind group when it owned it");
  assert.match(WGX_SOURCE, /lutSbuf: lut && lut\.sbuf/, "createMesh attaches LUT ownership to the returned mesh");
});

test("freeChunkedMesh clears the road-LUT bind group its own core.freeBuf(m.sbuf) invalidates", () => {
  // The chunked twin of the test above, and it was MISSED when that one landed.
  // createChunkedMesh's road path calls rememberRoadLut(lut) and then returns
  // `sbuf: lut.sbuf, attrBG: lut.attrBG` — so the chunked mesh OWNS the buffer
  // the global bind group is built over. freeChunkedMesh destroys m.sbuf, and
  // without a matching clear draw()'s roadLutBG || attrBG || zeroAttrBG
  // keeps binding a bind group whose buffer is gone: a per-draw validation
  // error, plus `vidDead` in the shadow path silently flipping meaning.
  //
  // Reachable on EVERY track switch — game.js frees track.meshes.roadChunked on
  // teardown and the replacement build is async, so frames render in the gap;
  // and a next road that never produces a LUT never overwrites the stale value.
  // After the GLX-seam peel the clear goes through core.setRoadLutBG(null).
  const free = WGX_CHUNKED_SOURCE.match(/function freeChunkedMesh\(m\)[\s\S]*?\n    \}/);
  assert.ok(free, "freeChunkedMesh exists");
  // core.freeBuf destroys at once outside a frame and retires through
  // _retiredBufs while an encoder is live (wgx-free-retire.test.mjs).
  assert.match(free[0], /core\.freeBuf\(m\.sbuf\)/, "it frees the shared storage buffer");
  assert.match(free[0], /(?:_roadLutBG = null|setRoadLutBG\(null\))/,
    "and must drop the global bind group built over that buffer");
  assert.match(free[0], /(?:_roadLutReady = false|setRoadLutReady\(false\))/,
    "and the ready flag with it, or the road path believes a dead LUT is live");
  // The clear must precede the destroy in source order for the same reason
  // freeMesh does it that way: nothing may observe the global between the two.
  // ORDER CHECKS RUN ON COMMENT-STRIPPED SOURCE. The comment above the clear
  // names the free in prose, so a raw indexOf finds the PROSE first and
  // reports the wrong order — this assertion failed that way on its first run.
  const body = free[0].replace(/^[ \t]*\/\/.*$/gm, "");
  const clearAt = Math.max(body.indexOf("_roadLutBG = null"), body.indexOf("setRoadLutBG(null)"));
  assert.ok(clearAt >= 0 && clearAt < body.indexOf("core.freeBuf(m.sbuf)"),
    "clear the global before destroying the buffer it points at");
  assert.match(WGX_CHUNKED_SOURCE, /sbuf: lut\.sbuf, attrBG: lut\.attrBG/,
    "createChunkedMesh really does hand the LUT buffer to the mesh");
});

test("zero-count meshes never reach the queue as draws", () => {
  // Dawn warns "Draw with an index count of 0 is unusual" — measured on a
  // clean boot via the live probe. A count-0 mesh (alloc-fail stub, empty
  // piece head) must be rejected before recording, and a decal must not burn
  // a ring slot on a dead draw.
  const geom = WGX_SOURCE.match(/function _drawGeom\(pass, mesh, instCount\)[\s\S]*?\n    \}/);
  assert.ok(geom, "_drawGeom exists");
  assert.match(geom[0], /if \(!mesh \|\| !mesh\.count\) return;/, "_drawGeom rejects zero-count meshes");
  // The road's chunks are (first, count) ranges into ONE shared buffer, so the
  // non-indexed draw MUST carry the range's first vertex. Reading it off the
  // record (not a new parameter) is what fixes castShadow's unculled chunk
  // loop too — that path draws every chunk with no run merge, and without a
  // first-vertex it would stamp chunk 0's vertices N times.
  assert.match(geom[0], /pass\.draw\(mesh\.count, 1, mesh\.first \| 0\)/,
    "_drawGeom passes the chunk's first vertex on the non-indexed path");
  assert.match(geom[0], /pass\.draw\(mesh\.count, instCount, mesh\.first \| 0\)/,
    "the instanced non-indexed draw carries it too");
  const decal = WGX_SOURCE.match(/function drawDecal\(mesh, model, tex, opts\)[\s\S]*?\n      const slot/);
  assert.ok(decal, "drawDecal head found");
  assert.match(decal[0], /!mesh\.count/, "drawDecal rejects zero-count meshes before taking a slot");
});

test("per-chunk lamps: buffers, bindings, and the runtime-sized track set", () => {
  // The WGX per-chunk port keeps the per-frame set at binding 1 and adds the
  // FULL baked track set + the LampChunks concat index table as read-only
  // storage at group-0 bindings 15/16. trackLights must stay RUNTIME-sized
  // (array<Light> with no literal bound) so the buffer's 1024-light capacity
  // is not baked into the WGSL, and DrawU grows exactly one vec4 (lampRange)
  // with all three coupled size sites moving through the one constant.
  assert.match(CHUNKS_SOURCE, /DRAW_UNIFORM_BYTES:\s*144/, "DrawU used bytes incl. lampRange");
  assert.match(CHUNKS_SOURCE, /lampRange : vec4<f32>/, "DrawU carries the lamp range");
  assert.match(CHUNKS_SOURCE, /params10\s*:\s*vec4<f32>/, "FrameU carries the absolute shadow index lane");
  assert.match(CHUNKS_SOURCE, /@binding\(15\) var<storage, read> trackLights : array<Light>;/,
    "trackLights is runtime-sized read-only storage at binding 15");
  assert.match(CHUNKS_SOURCE, /@binding\(16\) var<storage, read> chunkLampIdx : array<u32>;/,
    "chunkLampIdx at binding 16");
  assert.match(WGX_SOURCE, /binding: 15,[\s\S]{0,120}read-only-storage/, "g0Layout declares binding 15");
  assert.match(WGX_SOURCE, /binding: 16,[\s\S]{0,120}read-only-storage/, "g0Layout declares binding 16");
  assert.match(WGX_SOURCE, /TRACK_LIGHT_CAP = 1024/, "track-light capacity above the bake ceiling");
});

test("per-chunk lamps: the chunked loop uses absolute shadow indices and zeroed slot lanes", () => {
  // The per-chunk shadow gate compares the baked ABSOLUTE index
  // (F.params10.x) — the structural fix for GLX's per-chunk slot remap — and
  // the global loop keeps its slot semantics untouched. drawRing slots are
  // reused across frames, so _writeDraw must zero the lampRange lanes for
  // EVERY draw or a stale chunked range leaks into unrelated draws.
  assert.match(CHUNKS_SOURCE, /i32\(idx\) == sIdx/, "chunked loop compares absolute indices");
  assert.match(CHUNKS_SOURCE, /i == i32\(F\.params8\.z\)/, "global loop keeps slot semantics");
  assert.match(CHUNKS_SOURCE, /D\.lampRange\.z > 0\.5/, "per-chunk mode is the draw's own flag");
  const wd = WGX_SOURCE.match(/function _writeDraw\(slot, model, opts\)[\s\S]*?\n    \}/);
  assert.ok(wd, "_writeDraw exists");
  // lampRange moved to lanes 32-34 on the deploy union (lanes 28-29 became
  // the chunk-AABB lamp masks); the zero-every-draw contract is unchanged.
  assert.match(wd[0], /d\[base \+ 32\] = 0; d\[base \+ 33\] = 0; d\[base \+ 34\] = 0;/,
    "_writeDraw zeroes the lampRange lanes for every draw");
  assert.match(wd[0], /d\[base \+ 28\] = LAMP_MASK_ALL; d\[base \+ 29\] = LAMP_MASK_ALL;/,
    "_writeDraw defaults the lamp masks to all-ones for every draw");
});

test("per-chunk lamps: a device loss while visible writes the crash latch", () => {
  // Mirrors GLX webglcontextlost (glx.js) and TLX onDeviceLost: a real WGX
  // device loss while the tab is visible must disarm the per-chunk opt-in so
  // the next boot does not repeat the configuration that killed the device.
  const lost = WGX_SOURCE.match(/device\.lost\.then\(function \(info\) \{\n[\s\S]*?\n    \}\);/);
  assert.ok(lost, "device.lost handler exists");
  assert.match(lost[0], /apex26\.perChunkOff/, "device.lost writes the perChunkOff latch");
  assert.match(lost[0], /document\.hidden/, "the latch keeps the visibility guard");
});

test("WGX cullInstances keys on the surviving cell set, and updateInstances clears both snapshots", async () => {
  // The GLX contract (gfx-backend-canary "updateInstances clears the cull
  // snapshots it did not produce"), now on WGX: a second cull whose frustum
  // differs but whose surviving CELLS match is a hit — no repack, no
  // writeBuffer — and a caller-packed set invalidates both memos so the next
  // cull cannot claim bytes no frustum produced. Ported 2026-09-02 (audit).
  const h = makeGpuHarness();
  const gfx = await h.create();
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const mats = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1]);
  const batch = gfx.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  assert.ok(batch && batch.cells && batch.cells.length === 2, "two cells 100 m apart");
  const planes = (d) => Array.from({ length: 6 }, () => [0, 0, 0, d]);
  const uploads = () => h.writes.filter((w) => w.buffer === batch.instBuf).length;
  const before = uploads();
  assert.equal(gfx.cullInstances(batch, planes(1e6)), 2);
  assert.equal(uploads() - before, 1, "a fresh frustum packs and uploads");
  assert.equal(gfx.cullInstances(batch, planes(2e6)), 2);
  assert.equal(uploads() - before, 1, "a DIFFERENT frustum with the same surviving cells is a hit: no re-upload");
  assert.equal(batch._cellKeyN, 2);
  assert.equal(gfx.updateInstances(batch, new Float32Array(32), 1), 1);
  assert.equal(batch.visible, 1);
  assert.equal(batch._cullPlanes, null, "updateInstances must invalidate the frustum snapshot");
  assert.equal(batch._cellKeyN, -1, "updateInstances must invalidate the cell-set snapshot");
  assert.equal(uploads() - before, 2, "one caller-packed instance uploaded");
  assert.equal(gfx.cullInstances(batch, planes(1e6)), 2);
  assert.equal(uploads() - before, 3, "…so the next cull with the old frustum re-uploads instead of claiming the debris bytes");
});

test("a capture NEVER reconfigures the swapchain inside an encoded frame", async () => {
  // _capEncode runs after the whole frame is recorded and one statement before
  // device.queue.submit(). ctx.configure() replaces the drawing buffer and
  // EXPIRES the current texture, so reconfiguring there submitted a command
  // buffer referencing a destroyed texture: a dropped frame plus a phantom
  // GPU error in the GOV row and COPY DIAG — from inside the screenshot path,
  // poisoning the one instrument a phone has. The reconfigure belongs at the
  // top of begin(), before any view is acquired.
  const src = await readFile(new URL("../../js/render/webgpu/wgx.js", import.meta.url), "utf8");
  const capFn = src.slice(src.indexOf("function _capEncode()"), src.indexOf("function _capFinish"));
  assert.ok(capFn.length > 200, "could not slice _capEncode");
  assert.doesNotMatch(capFn, /_configureCanvas\(\)/,
    "_capEncode must not reconfigure — it runs after the frame is encoded");
  assert.match(capFn, /_wantCopyable = true; return null;/,
    "_capEncode asks begin() for a copyable swapchain and skips this frame");
  const beginFn = src.slice(src.indexOf("function begin(frame)"), src.indexOf("function begin(frame)") + 2000);
  assert.match(beginFn, /_wantCopyable && !_swapCopyable && !_softGpu[\s\S]{0,520}_configureCanvas\(\)/,
    "begin() honours the pending capture before anything is encoded");
  const cfgAt = beginFn.indexOf("_configureCanvas()");
  const encAt = beginFn.indexOf("createCommandEncoder");
  assert.ok(cfgAt >= 0 && encAt > cfgAt, "the reconfigure must precede this frame's encoder");
});

test("WGX shadow casts with an unchanged model reuse the bound ring slot", async () => {
  // castShadowInstanced passes one identity model and most track/prop casts pass MAT_IDENT: every cast used to take
  // a new ring slot, copy the same 16 floats and re-bind group 1 at a new offset. Group 1 is bound only there and a
  // pass is new per Begin, so an equal model in the same pass is an exact hit.
  const h = makeGpuHarness({ recordPass: true });
  const gfx = await h.create();
  gfx.resize();
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const mesh = gfx.createMesh(tri);
  const id = new Float32Array(16); id[0] = id[5] = id[10] = id[15] = 1;
  const moved = new Float32Array(id); moved[12] = 5;
  const g1 = () => h.passCalls.filter(([n, a]) => n === "setBindGroup" && a[0] === 1).length;
  gfx.shadowBegin(id);
  const n0 = g1();
  for (let i = 0; i < 5; i++) gfx.castShadow(mesh, id);
  assert.equal(g1() - n0, 1, "five identical-model casts bind group 1 once");
  gfx.castShadow(mesh, moved);
  assert.equal(g1() - n0, 2, "a different model takes a new slot and binds again");
  gfx.castShadow(mesh, id);
  assert.equal(g1() - n0, 3, "going back to the first model is not a hit: the binding now points at the moved slot");
  gfx.shadowEnd();
  gfx.shadowBegin(id);
  const n1 = g1();
  gfx.castShadow(mesh, id); gfx.castShadow(mesh, id);
  assert.equal(g1() - n1, 1, "a new pass binds afresh, then dedupes");

});

test("WGX mirror frame records its mip ladder into the mirror's own submit", async () => {
  // _generateMips opened a second command encoder and a second queue.submit after every mirror pass. Level 0 is
  // written by the mirror pass and each mip pass reads the level above in a separate pass of the same encoder, so
  // one encoder / one submit is enough.
  const h = makeGpuHarness({ recordPass: true, reflectTextures: true });
  const gfx = await h.create();
  gfx.resize();
  const submits0 = h.submitCount, passes0 = h.passCalls.filter(([n]) => n === "beginRenderPass").length;
  assert.equal(gfx.mirrorBegin({}, 64, 16), true);
  gfx.mirrorEnd();
  const passes = h.passCalls.filter(([n]) => n === "beginRenderPass").length - passes0;
  assert.equal(h.submitCount - submits0, 1, "one submit for the mirror pass AND its mips");
  assert.equal(passes, gfx.mirrorState().mips, `the mirror pass plus its (mips - 1)-pass ladder (${passes} passes)`);
});

test("perf hunt 6: WGX sizes the mirror chain to the levels its taps read (inset lod, bounded glass, full when unbounded)", async () => {
  // Hunt 5 F1's TLX rule on WGX: the inset's textureSampleLevel at lod reads floor(lod)..floor(lod)+1, the glass's
  // implicit LOD (PostCommon.mipFootprintLod, session max) up to ceil(lod + 0.25) + 1; two unbounded frames in a
  // row latch the full chain. The old code built all 9 levels of a 256x64 target (8 ladder passes) every frame.
  const h = makeGpuHarness({ recordPass: true, reflectTextures: true });
  const gfx = await h.create();
  gfx.resize();
  const opens = () => h.passCalls.filter(([n]) => n === "beginRenderPass").length;
  const mirrorFrame = () => {
    const p0 = opens();
    assert.equal(gfx.mirrorBegin({}, 256, 64), true);
    gfx.mirrorEnd();
    return opens() - p0 - 1;   // ladder passes: all but the mirror's own
  };
  const mesh = gfx.createTexMesh({ pos: [-1, -1, -1, 1, -1, 1, 1, 1, 1, -1, 1, -1], nrm: Array(12).fill(0),
    uv: [0.4, 0.22, 1, 0.22, 1, 0.78, 0.4, 0.78], idx: [0, 1, 2, 0, 2, 3] });
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const glassFrame = (viewProj) => {
    assert.equal(gfx.begin({ viewProj }), true);
    assert.equal(gfx.drawMirrorGlass(mesh, model, null), true);
    gfx.present({});
  };
  gfx.mirrorRect([0.4, 0.1, 0.2, 0.06]);
  assert.equal(gfx.mirrorState().mips || 0, 0, "nothing allocated yet");
  const first = mirrorFrame();
  const lod = Math.max(256 / Math.round(0.2 * 320), 64 / Math.round(0.06 * 180));
  const inset = Math.floor(Math.log2(lod)) + 2;
  assert.ok(inset < 9, `the bounded inset count (${inset})`);
  assert.equal(first, inset - 1, "the ladder is the bounded count, sized from the rect on the first frame");
  assert.equal(gfx.mirrorState().mips, inset, `inset only: levels 0..floor(lod)+1 (lod ${Math.log2(lod).toFixed(2)})`);
  assert.equal(mirrorFrame(), inset - 1, "and stays there");
  // A small, distant glass (x/y scaled 0.05, flat w = 1): a bounded LOD above the inset's.
  const far = new Float32Array([0.05, 0, 0, 0, 0, 0.05, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 1]);
  glassFrame(far);
  const gl = gfx.mirrorState().glassLod;
  assert.ok(Number.isFinite(gl), `a bounded glass LOD (${gl})`);
  const glass = Math.min(9, Math.ceil(gl + 0.25) + 1);
  assert.ok(glass > inset && glass < 9, `the glass needs more than the inset and less than the full chain (${glass})`);
  assert.equal(mirrorFrame(), glass - 1, "grown to the glass's count on the next mirrorBegin");
  assert.equal(gfx.mirrorState().mips, glass);
  // A zero viewProj (no frame camera yet) is no bound: nothing changes.
  glassFrame(new Float32Array(16));
  assert.equal(gfx.mirrorState().glassLod, gl, "a zero viewProj is skipped");
  // w = z: the quad straddles the eye plane, so the bound is unbounded. One frame does not latch; two in a row do.
  const straddle = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0]);
  glassFrame(straddle);
  assert.equal(mirrorFrame(), glass - 1, "one unbounded frame does not latch");
  glassFrame(far);
  glassFrame(straddle);
  glassFrame(straddle);
  assert.equal(gfx.mirrorState().glassLod, Infinity, "two unbounded frames in a row latch");
  assert.equal(mirrorFrame(), 8, "the full 9-level chain (8 ladder passes) from then on");
});

test("perf hunt 5 W1/W3: a full env cube builds 4 levels (18 ladder passes, not 36) inside the face-5 submit", async () => {
  // Every envCube tap is textureSampleLevel(.., rough * 2.5) with rough <= 1, so level 3 is the highest a trilinear
  // tap reads; the census's 64x64/rgba16float wide-frame rows were the 7-level ladder (6 faces x 6 levels).
  const h = makeGpuHarness({ recordPass: true, reflectTextures: true });
  const gfx = await h.create();
  gfx.resize();
  const opens = () => h.passCalls.filter(([k]) => k === "beginRenderPass").map(([, a]) => a[0]);
  const sampled = [];
  const makeGroup = h.device.createBindGroup;
  h.device.createBindGroup = desc => {
    const view = desc.entries.find(e => e.binding === 0)?.resource;
    if (view?.viewDesc?.mipLevelCount === 1) sampled.push(view);
    return makeGroup(desc);
  };
  const perFace = [];
  for (let f = 0; f < 6; f++) {
    const s0 = h.submitCount, p0 = opens().length;
    assert.ok(gfx.envFaceBegin(f, [0, 0, 0], {}), `face ${f} opens`);
    gfx.envFaceEnd(f);
    perFace.push({ submits: h.submitCount - s0, passes: opens().length - p0 });
  }
  const cube = h.textures.find((t) => t.desc.size && t.desc.size[2] === 6 && t.desc.dimension === "2d" && t.desc.size[0] === 64);
  assert.ok(cube, "the env cube texture");
  assert.equal(cube.desc.mipLevelCount, 4, "64 px cube: levels 0-3, the ones an LOD <= 2.5 tap reads");
  assert.deepEqual(perFace.slice(0, 5).map((r) => r.passes), [1, 1, 1, 1, 1], "faces 0-4: the face pass alone");
  assert.equal(perFace[5].passes, 1 + 6 * 3, "face 5: its pass plus 6 layers x 3 levels");
  assert.deepEqual(perFace.map((r) => r.submits), [1, 1, 1, 1, 1, 1], "the ladder rides face 5's own submit");
  const stages = () => opens().filter(pass => {
    const view = pass.colorAttachments[0]?.view;
    return view?.texture === cube && view.viewDesc?.baseMipLevel > 0;
  });
  const first = stages();
  const inputs = sampled.filter(view => view.texture === cube);
  assert.equal(inputs.length, 18);
  for (let i = 0; i < first.length; i++) {
    const src = inputs[i], dst = first[i].colorAttachments[0].view;
    assert.equal(src.viewDesc.baseArrayLayer, Math.floor(i / 3));
    assert.equal(dst.viewDesc.baseArrayLayer, src.viewDesc.baseArrayLayer);
    assert.equal(dst.viewDesc.baseMipLevel, src.viewDesc.baseMipLevel + 1);
  }
  assert.equal(new Set([...inputs, ...first.map(s => s.colorAttachments[0].view)]).size, 24,
    "one GPU view per face and mip level");
  for (let f = 0; f < 6; f++) {
    gfx.envFaceBegin(f, [0, 0, 0], {});
    gfx.envFaceEnd(f);
  }
  const second = stages().slice(first.length);
  assert.equal(second.length, first.length);
  for (let i = 0; i < first.length; i++) assert.equal(second[i], first[i], "reuse that subresource's pass descriptor");
});

test("WGX mirror-pass cull gets its own pack, buffer and cell-set key: main and mirror no longer evict each other", async () => {
  // Measured live (Monza, 20 frames): the rear-view pass and the main pass cull the same prop batches with
  // different frustums into ONE instBuf under ONE cell-set key, so every cull missed and rewrote the buffer
  // (43 queue.writeBuffer + repacks per frame). Inside mirrorBegin..mirrorEnd the cull targets batch._mir.
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const mats = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1]);
  const batch = gfx.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  const all = (d) => Array.from({ length: 6 }, () => [0, 0, 0, d]);
  // plane (-1,0,0,60): x <= 60 survives, so only the first cell
  const one = [[-1, 0, 0, 60], ...Array.from({ length: 5 }, () => [0, 0, 0, 1e6])];
  const w0 = h.writes.filter((w) => w.buffer === batch.instBuf).length;   // the creation upload, if the mock counts it
  const mainWrites = () => h.writes.filter((w) => w.buffer === batch.instBuf).length - w0;
  assert.equal(gfx.cullInstances(batch, all(1e6)), 2, "main cull sees both cells");
  assert.equal(mainWrites(), 1);
  assert.equal(gfx.mirrorBegin({}, 64, 16), true);
  assert.equal(gfx.cullInstances(batch, one), 1, "mirror frustum keeps one cell");
  assert.ok(batch._mir && batch._mir.instBuf && batch._mir.instBuf !== batch.instBuf, "the mirror pack has its own buffer");
  const mirBuf0 = batch._mir.instBuf;
  const mirWrites = () => h.writes.filter((w) => w.buffer === mirBuf0).length - 1;   // minus the creation upload
  assert.equal(mirWrites(), 1, "one upload into the mirror buffer");
  assert.equal(mainWrites(), 1, "the mirror cull did not touch the main instBuf");
  assert.equal(batch._cellKeyN, 2, "…nor the main cell-set key");
  // Pixel A/B (Monaco, mirror on) caught a black band: a colourless batch never rewrites the tint lanes, so a zeroed mirror pack drew black.
  assert.deepEqual(Array.from(batch._mir._instPacked.slice(16, 19)), [1, 1, 1], "the first mirrored instance keeps the 1,1,1 tint lanes");
  gfx.mirrorEnd();
  const mirBuf = batch._mir.instBuf;
  for (let f = 0; f < 3; f++) {
    assert.equal(gfx.cullInstances(batch, all(2e6 + f)), 2, "main cull again");
    assert.equal(gfx.mirrorBegin({}, 64, 16), true);
    assert.equal(gfx.cullInstances(batch, one), 1);
    gfx.mirrorEnd();
  }
  assert.equal(mainWrites(), 1, "three more frames: every main cull is a cache hit");
  assert.equal(mirWrites(), 1, "…and every mirror cull too");
  assert.equal(batch._mir.instBuf, mirBuf, "the mirror buffer is reused, not re-minted");
});

test("WGX post UBOs that depend only on size/knobs are not re-uploaded every frame", async () => {
  // Bloom mip steps, blur taps and FXAA/SGSR texel sizes were written every present (about a dozen
  // queue.writeBuffer calls of identical bytes). They are shadowed per (buffer, offset) now; a resize
  // builds fresh buffers, so the first write after it always lands.
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  const frameWrites = () => {
    const n0 = h.writes.length;
    assert.equal(gfx.begin({}), true);
    gfx.present({ bloom: 0.55 });
    return h.writes.slice(n0);
  };
  const f1 = frameWrites(), f2 = frameWrites(), f2b = frameWrites();
  assert.equal(f2b.length, f2.length, "steady state");
  const bufs2 = new Set(f2.map((w) => w.buffer));
  const dropped = [...new Set(f1.map((w) => w.buffer))].filter((b) => !bufs2.has(b));
  assert.ok(f2.length < f1.length, `second identical present writes less (${f1.length} -> ${f2.length})`);
  assert.ok(dropped.length >= 3, `fxaa/bloom/blur UBOs drop out of the steady-state frame (dropped ${dropped.length})`);
  for (const b of dropped) assert.ok(b.desc.size <= 256, "only the small post UBOs are skipped");
  gfx.setRenderScale(0.75);
  gfx.resize();
  const f3 = frameWrites();
  assert.ok(f3.length > f2.length, `a resize re-uploads the size-derived UBOs (${f2.length} -> ${f3.length})`);
});

test("WGX shadow cull packs into the batch's OWN buffer and leaves the camera pack alone", async () => {
  // Bug hunt 2026-09-02: the shadow encoder rides the FRAME submit while the
  // camera cull's writeBuffer is queue-ordered before it, so a shared instBuf
  // made every shadow pass draw the camera's pack. The shadow cull
  // (upload:false) now goes to shadowInstBuf; instBuf, the camera count and
  // both cull memos are untouched, so the camera cache can still hit.
  const h = makeGpuHarness();
  const gfx = await h.create();
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const mats = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1]);
  const batch = gfx.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  const planes = (d) => Array.from({ length: 6 }, () => [0, 0, 0, d]);
  const instWrites = () => h.writes.filter((w) => w.buffer === batch.instBuf).length;
  assert.equal(gfx.cullInstances(batch, planes(1e6)), 2, "camera cull");
  const camWrites = instWrites(), camKeyN = batch._cellKeyN, camVisible = batch.visible;
  assert.equal(gfx.cullInstances(batch, planes(1e6), { upload: false }), 2, "shadow cull returns its count");
  assert.ok(batch.shadowInstBuf, "the shadow cull minted the batch's own instance buffer");
  assert.notEqual(batch.shadowInstBuf, batch.instBuf);
  assert.equal(batch._shadowN, 2);
  assert.equal(h.writes.filter((w) => w.buffer === batch.shadowInstBuf).length, 1, "one upload into the shadow buffer");
  assert.equal(instWrites(), camWrites, "instBuf was NOT written by the shadow cull");
  assert.equal(batch._cellKeyN, camKeyN, "the camera cell-set memo survives the shadow cull");
  assert.equal(batch.visible, camVisible, "the camera count survives the shadow cull");
  assert.equal(gfx.cullInstances(batch, planes(2e6)), 2);
  assert.equal(instWrites(), camWrites, "…so the next camera cull with the same cells is still a cache hit");
});

// C-P1 (perf hunt 4): WGX's lamp shadow map ignored the lamp's reach — castShadowChunked dropped shadow-pass.js's
// third argument and the cullInstances shadow branch had no opts.reach test (hunt 2 G5 was ported to GLX only;
// hunter C's VM count at vegas night: 2076 instances per rebuild without the reach, 531 with it). Both now take
// the GLX rule, and this drives the REAL WGX and the REAL GLX (tests/helpers/glx-mock.mjs) over the same data.
test("C-P1: the WGX lamp shadow pass drops instanced cells and chunks beyond the lamp reach, exactly as GLX does", async () => {
  const h = makeGpuHarness({ recordPass: true });
  const gfx = await h.create();
  const g = bootGlx();
  const N = 12, mats = new Float32Array(N * 16);
  for (let i = 0; i < N; i++) { const o = i * 16; mats[o] = mats[o + 5] = mats[o + 10] = mats[o + 15] = 1; mats[o + 12] = i * 30; }
  const tri = { pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] };
  const wb = gfx.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  const gb = g.GLX.createInstancedBatch(tri, mats, null, { cellSize: 50 });
  const all = Array.from({ length: 6 }, () => [0, 0, 0, 1e6]);
  const xs = (pack, stride, n) => Array.from({ length: n }, (_, i) => pack[i * stride + 12]).sort((a, b) => a - b);
  // The rule itself (Frustum.aabbDist2 against the cell box): which instances a reach keeps.
  const want = (reach) => { const r = []; for (const c of wb.cells) {
    const d = [0, 1, 2].map((a) => Math.max(c.mn[a] - reach[a], 0, reach[a] - c.mx[a]));
    if (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] <= reach[3] * reach[3]) for (const i of c.idx) r.push(i * 30); }
    return r.sort((a, b) => a - b); };
  const shWrites = () => h.writes.filter((w) => w.buffer === wb.shadowInstBuf).length;
  for (const reach of [[0, 0, 0, 40], [150, 0, 0, 40], [150, 0, 0, 100], [2000, 0, 0, 40]]) {
    const o = { upload: false, reach };
    const nw = gfx.cullInstances(wb, all, o), ng = g.GLX.cullInstances(gb, all, o);
    assert.equal(nw, ng, `reach ${reach}: WGX keeps as many instances as GLX`);
    assert.deepEqual(xs(wb._shadowPacked, 20, nw), xs(gb._shadowPacked, 16, ng), `reach ${reach}: the same instances`);
    assert.deepEqual(xs(wb._shadowPacked, 20, nw), want(reach), `reach ${reach}: exactly the cells within the reach`);
    assert.ok(nw < N, `reach ${reach}: some cells are beyond it`);
  }
  assert.equal(gfx.cullInstances(wb, all, { upload: false, reach: [150, 0, 0, 0] }), N, "reach radius 0 = no reach (the GLX guard)");
  assert.equal(gfx.cullInstances(wb, all, { upload: false }), N, "the sun / car culls (no reach) keep every cell");
  // The shadow pack's own cell-set key (GLX parity): an unchanged surviving set re-uses shadowInstBuf as written.
  const lamp = { upload: false, reach: [150, 0, 0, 40] };
  const n1 = gfx.cullInstances(wb, all, lamp), w1 = shWrites();
  assert.equal(gfx.cullInstances(wb, all, lamp), n1, "same set, same count");
  assert.equal(shWrites(), w1, "same surviving cell set: no repack, no writeBuffer");
  // A full-set cast (count undefined) packs shadowInstBuf in source order, so the key must miss after it.
  const VP = new Float32Array(16); VP[0] = VP[5] = VP[10] = 1 / 4000; VP[15] = 1;
  gfx.lampShadowBegin(VP, 0);
  gfx.castShadowInstanced(wb);
  gfx.lampShadowEnd();
  assert.equal(wb._shKeyN, -1, "castShadowInstanced's full-set pack invalidates the shadow key");
  const w2 = shWrites();
  assert.equal(gfx.cullInstances(wb, all, lamp), n1);
  assert.equal(shWrites(), w2 + 1, "…so the next reach cull repacks instead of drawing the source-order bytes");

  // Chunks: a 3000-triangle strip along x in 72 m cells, cast into the lamp map with and without the reach.
  const strip = () => { const pos = [], nrm = [], col = [], idx = [];
    for (let q = 0, v = 0; q < 1500; q++, v += 4) { const x = q * 0.4;
      pos.push(x, 0, 0, x + 0.3, 0, 0, x + 0.3, 0, 1, x, 0, 1); idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      for (let k = 0; k < 4; k++) { nrm.push(0, 1, 0); col.push(1, 1, 1); } }
    return { pos, nrm, col, idx }; };
  const wm = gfx.createChunkedMesh(strip(), 72), gm = g.GLX.createChunkedMesh(strip(), 72);
  assert.ok(wm.chunks && wm.chunks.length > 4 && gm.chunks && gm.chunks.length > 4, "the strip spans several chunks");
  const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const wgxIdx = (reach) => {
    h.passCalls.length = 0;
    gfx.lampShadowBegin(VP, 0); gfx.castShadowChunked(wm, IDENT, reach); gfx.lampShadowEnd();
    return h.passCalls.filter(([k]) => k === "drawIndexed" || k === "draw").reduce((t, [, a]) => t + a[0], 0);
  };
  const glxIdx = (reach) => {
    g.GLX.lampShadowBegin(VP, 0); g.reset(); g.GLX.castShadowChunked(gm, IDENT, reach);
    const n = g.calls.filter(([k]) => k === "drawElements").reduce((t, [, a]) => t + a[1], 0);
    g.GLX.lampShadowEnd(); return n;
  };
  const full = wgxIdx(undefined);
  assert.equal(full, 3000 * 3, "no reach: every chunk");
  assert.equal(glxIdx(undefined), full, "GLX: every chunk");
  for (const reach of [[0, 0, 0, 40], [300, 0, 0, 60], [590, 0, 0, 30], [5000, 0, 0, 40]]) {
    const w = wgxIdx(reach), gl = glxIdx(reach);
    const keep = wm.chunks.filter((c) => { const d = [0, 1, 2].map((a) => Math.max(c.min[a] - reach[a], 0, reach[a] - c.max[a]));
      return d[0] * d[0] + d[1] * d[1] + d[2] * d[2] <= reach[3] * reach[3]; }).reduce((t, c) => t + c.count, 0);
    assert.equal(w, keep, `reach ${reach}: WGX casts exactly the chunks within the reach`);
    assert.equal(w, gl, `reach ${reach}: the GLX count`);
    assert.ok(w < full, `reach ${reach}: chunks beyond it are dropped`);
  }
  assert.ok(wgxIdx([300, 0, 0, 60]) > 0, "a chunk inside the reach is kept");
});

test("the lamp bake light map is freed after ~2 s of bake-off frames (GLX _bakeOffN parity)", async () => {
  // WGX used to free the bake only on replacement, so a night race followed by
  // a day one kept ~9.6 MB of RGBA16F alive. It now rebinds the placeholder and
  // retires the texture after 120 consecutive bake-off frames.
  const h = makeGpuHarness();
  const gfx = await h.create();
  // A 2 x 1-tile grid with one kept tile: atlas 34 x (2 * 34), indirection 2 x 1.
  const lb = { x0: 0, z0: 0, cell: 1, T: 32, tilesX: 2, tilesY: 1, atlasW: 34, atlasH: 34,
    data: new Uint16Array(34 * 34 * 8), indir: new Uint16Array(2 * 4) };
  const isBake = (t) => Array.isArray(t.desc.size) && t.desc.size[0] === 34 && t.desc.size[1] === 68
    && t.desc.format === "rgba16float";
  const isIdx = (t) => Array.isArray(t.desc.size) && t.desc.size[0] === 2 && t.desc.size[1] === 1
    && t.desc.format === "rgba16float";
  assert.equal(gfx.begin({ lampBake: lb, lampBakeScale: [1, 1, 1] }), true);
  gfx.present({});
  const bakes = h.textures.filter(isBake), idxs = h.textures.filter(isIdx);
  assert.equal(bakes.length, 1, "the bake uploads one atlasW x 2 atlasH texture");
  assert.equal(idxs.length, 1, "and one tilesX x tilesY indirection");
  const fb = h.buffers.find((buffer) => buffer.desc.size === 672);
  const fv = h.writes.filter((write) => write.buffer === fb).at(-1).values;
  assert.deepEqual(Array.from(fv.slice(152, 156)), [0, 0, 64, 32], "bakeA: origin + grid extent tilesXY * T * cell");
  assert.equal(fv[163], 32, "bakeC.w = T");
  assert.deepEqual(Array.from(fv.slice(164, 168)), [2, 1, 34, 68], "bakeD: tiles + atlas texture size");
  for (let i = 0; i < 120; i++) { assert.equal(gfx.begin({}), true); gfx.present({}); }
  assert.equal(bakes[0].destroyed, false, "a short bake-off gap keeps the map");
  assert.equal(gfx.begin({}), true);
  assert.equal(bakes[0].destroyed, false, "retired, not destroyed before the frame's submit");
  gfx.present({});
  assert.equal(bakes[0].destroyed, true, "the 121st bake-off frame frees the map after its submit");
  assert.equal(idxs[0].destroyed, true, "and its indirection");
  assert.equal(gfx.begin({ lampBake: lb, lampBakeScale: [1, 1, 1] }), true);
  gfx.present({});
  assert.equal(h.textures.filter(isBake).length, 2, "the same bake re-uploads once it returns");
});

// A failed replacement must preserve the published bake and retire only candidates.
for (const failure of ["texture-1", "texture-2", "upload-1", "upload-2", "view-1", "view-2", "group-1", "group-2"]) {
  test(`lamp bake replacement rolls back ${failure} and can retry`, async () => {
    const h = makeGpuHarness(), gfx = await h.create();
    const bake = () => ({ x0: 0, z0: 0, cell: 1, T: 32, tilesX: 2, tilesY: 1, atlasW: 34, atlasH: 34,
      data: new Uint16Array(34 * 34 * 8), indir: new Uint16Array(8) });
    const old = bake(), next = bake();
    const frame = lb => ({ lampBake: lb, lampBakeScale: [1, 1, 1] });
    assert.equal(gfx.begin(frame(old)), true); gfx.present({});
    const published = h.textures.filter(t => t.desc.format === "rgba16float" &&
      Array.isArray(t.desc.size) && ((t.desc.size[0] === 34 && t.desc.size[1] === 68) ||
      (t.desc.size[0] === 2 && t.desc.size[1] === 1)));
    assert.equal(published.length, 2, "a complete old atlas/indirection pair is live");
    const before = h.textures.length, [kind, count] = failure.split("-");
    const offset = Number(count), write = h.device.queue.writeTexture;
    if (kind === "texture") h.failNextTexture(offset);
    if (kind === "view") h.failNextView(offset);
    if (kind === "group") h.failNextBindGroup(offset);
    if (kind === "upload") {
      let calls = 0;
      h.device.queue.writeTexture = (...args) => {
        if (++calls === offset) throw new Error("injected lamp upload failure");
        return write(...args);
      };
    }
    assert.equal(gfx.begin(frame(next)), false, "failure follows the existing begin recovery path");
    const candidates = h.textures.slice(before);
    assert.equal(candidates.length, kind === "texture" ? offset - 1 : kind === "upload" ? offset : 2);
    assert.ok(candidates.every(t => t.destroyed), "every uncommitted texture is destroyed");
    assert.ok(published.every(t => !t.destroyed), "the previous bake survives failure");
    h.clearFailures(); h.device.queue.writeTexture = write;
    const afterFailure = h.textures.length;
    assert.equal(gfx.begin(frame(old)), true); gfx.present({});
    assert.equal(h.textures.length, afterFailure, "previous source identity and views remain usable without upload");
    assert.equal(gfx.begin(frame(next)), true, "the same failed source can retry");
    assert.ok(published.every(t => !t.destroyed), "old textures wait for the replacement frame's submission");
    gfx.present({});
    assert.ok(published.every(t => t.destroyed), "successful replacement retires old textures after submit");
    assert.ok(h.textures.slice(afterFailure).every(t => !t.destroyed), "the committed replacement stays live");
  });
}

function roadMeshData(triangles = 3000) {
  const pos = [], nrm = [], col = [], trk = [], mat = [], idx = [];
  for (let t = 0; t < triangles; t++) {
    const x = (t % 60) * 2, z = Math.floor(t / 60) * 2, v = pos.length / 3;
    pos.push(x, 0, z, x + 1, 0, z, x, 0, z + 1);
    for (let k = 0; k < 3; k++) { nrm.push(0, 1, 0); col.push(1, 1, 1); trk.push(z, 0, 7); mat.push(16); }
    idx.push(v, v + 1, v + 2);
  }
  return { pos, nrm, col, trk, mat, idx };
}

test("createMesh road-LUT failure returns an inert mesh, frees the buffer and permits a retry", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const road = roadMeshData(1);
  const start = h.buffers.length;
  h.failNextBindGroup();
  const failed = gfx.createMesh(road);
  assert.equal(failed.count, 0);
  assert.equal(failed.vbuf, null);
  const made = h.buffers.slice(start);
  assert.equal(made.length, 1, "failure was in the LUT, before the vertex upload");
  assert.equal(made[0].destroyed, true);
  const retried = gfx.createMesh(road);
  assert.equal(retried.count, road.idx.length);
  assert.equal(retried.lutSbuf.destroyed, false);
});

for (const failures of [1, 2]) {
  test(`createChunkedMesh recovers from ${failures} road-LUT bind failures without dropping the source`, async () => {
    const h = makeGpuHarness();
    const gfx = await h.create();
    const road = roadMeshData();
    const { idx, trk } = road;
    road._keepFullGeometry = false;
    const createBindGroup = h.device.createBindGroup;
    let remaining = failures;
    h.device.createBindGroup = (...args) => {
      if (remaining > 0) {
        remaining--;
        h.failNextBindGroup();
      }
      return createBindGroup(...args);
    };
    const start = h.buffers.length;
    const fallback = gfx.createChunkedMesh(road, 72);
    assert.equal(remaining, 0);
    assert.equal(fallback.chunks, null);
    if (failures === 1) {
      assert.equal(fallback.pieces.reduce((sum, piece) => sum + piece.count, 0), idx.length);
    } else {
      assert.equal(fallback.count, 0);
      assert.equal(fallback.vbuf, null);
    }
    assert.equal(road.idx, idx);
    assert.equal(road.trk, trk);
    const failedBuffers = h.buffers.slice(start, start + failures);
    assert.equal(failedBuffers.length, failures);
    assert.ok(failedBuffers.every((buffer) => buffer.destroyed));

    const retried = gfx.createChunkedMesh(road, 72);
    assert.ok(retried.chunks.length > 1);
    assert.equal(retried.chunks.reduce((sum, chunk) => sum + chunk.count, 0), idx.length);
    assert.equal(retried.sbuf.destroyed, false);
    assert.equal(road.idx, null);
    assert.equal(road.trk, null);
  });
}

// A road split into pieces allocates several buffers before a later piece
// can fail. Free all of them and keep the currently installed LUT usable.
test("createMesh road-piece OOM destroys every piece already uploaded and preserves the live LUT", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(gfx.begin({}), true);
  const live = gfx.createMesh(roadMeshData(1));
  assert.ok(live.lutSbuf);
  const start = h.buffers.length;
  // Bind groups in order: the road LUT, piece 0, piece 1 <- fail here.
  h.failNextBindGroup(3);
  const mesh = gfx.createMesh(roadMeshData());
  h.clearFailures();
  assert.equal(mesh.count, 0, "failed upload degrades to an inert mesh");
  const made = h.buffers.slice(start);
  assert.ok(made.length >= 4, `fixture reached the pieces (made ${made.length} buffers)`);
  const leaked = made.filter((b) => !b.destroyed);
  assert.equal(leaked.length, 0, `${leaked.length} of ${made.length} buffers leaked on the failed createMesh`);
  assert.equal(live.lutSbuf.destroyed, false);
  const props = roadMeshData(1);
  delete props.trk;
  assert.equal(gfx.createMesh(props).sbuf, null, "the existing road LUT still serves non-road meshes");
});

// THE COCKPIT'S LIVE MIRROR GLASS on WGX (drawMirrorGlass): DECAL's module
// with fs_glass, built EAGERLY beside pDecal and at the lit pass's sample
// count; the mirror target bound through a group that is dropped with the
// target (a resize must not leave it naming a destroyed view); and refused —
// the caller lays its fallback — whenever there is nothing safe to sample.
test("WGX live mirror glass: pGlass carries _fxMS, the group dies with the target, and every refusal", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  gfx.resize();
  assert.equal(typeof gfx.drawMirrorGlass, "function");
  const glassDesc = h.pipelineDescs.find((d) => d && d.fragment && d.fragment.entryPoint === "fs_glass");
  assert.ok(glassDesc, "pGlass is built at init, where wgx-validate's Dawn pass sees it");
  const decalDesc = h.pipelineDescs.find((d) => d && d.fragment && d.fragment.module === glassDesc.fragment.module && d.fragment.entryPoint === "fs_main");
  assert.ok(decalDesc, "the same module as pDecal (DECAL's vs_main)");
  assert.equal(glassDesc.vertex.entryPoint, "vs_main");
  assert.deepEqual(glassDesc.vertex.buffers, decalDesc.vertex.buffers, "createTexMesh's stride-32 pos/nrm/uv layout");
  assert.deepEqual(glassDesc.multisample, decalDesc.multisample, "the _fxMS spread: the lit pass's sample count");
  assert.equal(glassDesc.multisample && glassDesc.multisample.count, 4, "this harness is the 4x desktop stack");
  const t = glassDesc.fragment.targets[0];
  assert.equal(t.blend, undefined, "opaque");
  assert.equal(t.writeMask, 15, "alpha written: the SSR not-car-paint tag");
  assert.equal(glassDesc.depthStencil.depthWriteEnabled, true);
  assert.equal(glassDesc.depthStencil.depthCompare, "less-equal");
  assert.equal(glassDesc.primitive.cullMode, "none");

  const groups = [];
  const createBindGroup = h.device.createBindGroup;
  h.device.createBindGroup = (desc) => { groups.push(desc); return createBindGroup(desc); };
  const mesh = gfx.createTexMesh({ pos: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], nrm: [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1],
    uv: [0.4, 0.22, 1, 0.22, 1, 0.78, 0.4, 0.78], idx: [0, 1, 2, 0, 2, 3] });
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const rect = [0.4, 0.1, 0.2, 0.06];
  gfx.mirrorRect(rect);
  // No image yet: refused.
  assert.equal(gfx.begin({}), true);
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), false, "no mirror image yet");
  gfx.present({});
  // The mirror pass, then a draw INSIDE it: the target is that pass's attachment.
  assert.equal(gfx.mirrorBegin({}, 64, 16), true);
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), false, "an open mirror pass");
  gfx.mirrorEnd();
  // No main pass open: refused.
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), false, "no lit pass");
  assert.equal(gfx.begin({}), true);
  const before = groups.length;
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), true);
  const g1 = groups.slice(before).filter((d) => d.entries[1] && d.entries[1].resource && d.entries[1].resource.texture);
  assert.equal(g1.length, 1, "one group for the glass");
  const view1 = g1[0].entries[1].resource;
  assert.equal(view1.texture.desc.mipLevelCount > 1, true, "the whole mip chain (mirSampleView), not the level-0 attachment");
  assert.equal(view1.viewDesc, undefined, "mirSampleView: the default full view");
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), true);
  assert.equal(groups.length, before + 1, "the group is cached while the target lives");
  assert.equal(gfx.mirrorState().glass, 2);
  // The uniform slot reads (u, 1 - v): BLIT's convention, row 0 the image top.
  gfx.present({});
  const decalUBO = h.buffers.find((b) => b.desc.size === 128 * 256);
  const ring = h.writes.filter((w) => w.buffer === decalUBO).at(-1).values;
  assert.deepEqual(ring.slice(48, 52), [0, 1, 1, -1], "uvRect (0, 1, 1, -1)");
  assert.deepEqual(ring.slice(52, 55), [1, 1, 1], "tint 1");

  // flip false = the broadcast PiP owns the target: refused.
  assert.equal(gfx.begin({}), true);
  gfx.mirrorRect(rect, false);
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), false, "never on the PiP");
  gfx.mirrorRect(rect);
  gfx.present({});

  // A resize frees the target: the group goes with it, and the next glass binds the NEW view.
  assert.equal(gfx.mirrorBegin({}, 128, 32), true);
  gfx.mirrorEnd();
  assert.equal(view1.texture.destroyed, true, "the old target is gone");
  assert.equal(gfx.begin({}), true);
  const b2 = groups.length;
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), true);
  const g2 = groups.slice(b2);
  assert.equal(g2.length, 1, "a fresh group after the resize");
  assert.notEqual(g2[0].entries[1].resource, view1);
  assert.equal(g2[0].entries[1].resource.texture.destroyed, false, "never a destroyed view");
  gfx.present({});

  // A dead target (its allocation failed at a new size): refused for good.
  h.failNextTexture();
  assert.equal(gfx.mirrorBegin({}, 256, 64), false);
  assert.equal(gfx.mirrorState().dead, true);
  assert.equal(gfx.begin({}), true);
  assert.equal(gfx.drawMirrorGlass(mesh, model, null), false, "a dead target");
  assert.equal(gfx.mirrorState().glass, 3);
  gfx.present({});
  assert.match(WGX_SOURCE, /mirTex = mirView = mirSampleView = mirDepthTex = mirDepthView = null; _mirBG = null; _mirGlassBG = null;/,
    "_mirrorFree drops the glass group with the views");
});

test("WGX car decals: premultiplied atlas + blend, and the lit frame group as group 1 (sun shadow, lamp pools)", () => {
  // L4-c 2026-10-04 (GLX glsl-fx.js DECAL_FS parity). The decal module reads the
  // lit pass's own FrameU + bindings 2/3/5/17/18, so its pipeline layout carries
  // g0Layout as group 1 and drawDecal binds _activeFrameBG there.
  assert.match(WGX_SOURCE, /bindGroupLayouts: \[fxDecalLayout, g0Layout\]/);
  assert.match(WGX_SOURCE, /entryPoint: "fs_main", targets: \[\{\s*format: SCENE_FORMAT, blend: PREMUL_BLEND,/);
  assert.match(WGX_SOURCE, /color: \{ srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" \}/);
  assert.match(WGX_SOURCE, /litPass\.setBindGroup\(1, _activeFrameBG\);/);
  assert.match(WGX_SOURCE, /\{ texture: tex, premultipliedAlpha: true \}/, "canvas atlases copy premultiplied");
  assert.match(FX_SOURCE, /const DECAL = FRAME_U \+ `/, "the decal reads the lit FrameU, not a copy");
  assert.match(CHUNKS_SOURCE, /const LIT = `\$\{FRAME_U\}/);
  for (const re of [/@group\(1\) @binding\(2\) var shadowTex  : texture_depth_2d;/, /@group\(1\) @binding\(17\) var lampBakeTex/,
    /fn decalShadow\(/, /fn decalPool\(/, /textureSampleCompareLevel\(shadowTex, shadowSamp/,
    /let lit = base \* \(amb \+ U\.sunColor\.xyz \* \(ndl \* sh\) \+ decalPool\(in\.wpos, N\)\) \+ base \* U\.tint\.w;/])
    assert.match(FX_SOURCE, re);
});

test("WGX PCSS blocker: r32float, the full 16-texel footprint min, read with textureLoad", () => {
  // L4-d 2026-10-04 (GLX shadow.js / BLOCKER_FS parity). r32float is not
  // filterable in core WebGPU: binding 7 is unfilterable-float and the lit
  // pass textureLoads it (NEAREST — what GLX's blocker sampler does).
  const SH = WGX_SHADOW_SOURCE;
  assert.match(SH, /size: \[512, 512\], format: "r32float"/);
  assert.match(SH, /targets: \[\{ format: "r32float" \}\]/);
  assert.match(WGX_SOURCE, /binding: 7, visibility: GPUShaderStage\.FRAGMENT,\s*texture: \{ sampleType: "unfilterable-float" \}/);
  assert.match(CHUNKS_SOURCE, /return textureLoad\(blockerTex, px, 0\)\.r;/);
  assert.doesNotMatch(CHUNKS_SOURCE, /textureSampleLevel\(blockerTex/, "a filtering sample of an r32float map is a validation error");
  const blk = /BLOCKER = `([\s\S]*?)`;/.exec(CHUNKS_SOURCE)[1];
  assert.match(blk, /for \(var y = 0; y < 4; y\+\+\)[\s\S]*for \(var x = 0; x < 4; x\+\+\)/);
  assert.match(blk, /m = min\(m, textureLoad\(depthTex, min\(base \+ vec2<i32>\(x, y\), dims - vec2<i32>\(1\)\), 0\)\);/);
});

// 08-F2: the per-chunk lamp table cursor only ever advanced. wgx.js resets it when the lamp SET moves, but
// frame.allLights is one reused buffer, so every night track build appended ~2.6-3.4k entries (measured on
// vegas/singapore/monaco/bahrain/jeddah: 13.0k-15.0k after five builds) until the 16384-entry buffer overflowed and
// terrain/road/props fell back to the nearest-48 global set. Freeing the last mesh that holds a segment rewinds it.
test("WGX per-chunk lamp table: freeing a track's meshes rewinds the allocator instead of leaking it (08-F2)", async () => {
  const ctx = vm.createContext({ window: {}, Float32Array, Uint32Array, Float64Array, Math, WeakMap, Map, Array, Object, Number,
    GPUBufferUsage: {} });
  seedLog(ctx);
  const run = (src, tail) => vm.runInContext(`${src.replace(/^const\b/gm, "var")}\n${tail || ""}`, ctx);
  run(LIGHT_BUDGET_SOURCE); run(FRUSTUM_SOURCE);
  run(await readFile(path.join(ROOT, "js/render/shared/lamp-chunks.js"), "utf8"));
  run(WGX_CHUNKED_SOURCE);
  const writes = [];
  const core = {
    litPass: { setBindGroup() {} }, litOpts: () => ({ surfaceId: 0 }), allocDrawSlot: () => 0, writeDraw() {}, setPipe() {},
    litPipeline: () => null, setBG0() {}, activeFrameBG: null, dynOff: [0], DRAW_STRIDE: 256, DRAW_F32_STRIDE: 64,
    drawBindGroup: null, drawRing: new Float32Array(64 * 8), identInstanceBuf: null, bindLitVerts() {}, drawGeom() {},
    frameViewProj: null, frameNL: 0, frameLights: null, fcPlanes: [], framePerChunk: 1, frameRoadChunkLamps: 1,
    CHUNK_IDX_CAP: 16384, chunkIdxSBO: {}, device: { queue: { writeBuffer: (...a) => writes.push(a) } },
    // freeChunkedMesh routes GPU buffers through core.freeBuf (retire-while-
    // recording); this suite only asserts the lamp-table cursor rewind.
    freeBuf() {},
  };
  // 400 lamps along a line; each "mesh" is 120 chunks of 20 m cells beside it, so every chunk binds a few lamps.
  const lamps = new Float32Array(400 * 15);
  for (let i = 0; i < 400; i++) { const o = i * 15; lamps[o] = i * 18; lamps[o + 1] = 6; lamps[o + 2] = 0; lamps[o + 6] = 30; }
  core.frameAllLights = lamps;
  const chunkSet = () => Array.from({ length: 120 }, (_, i) => ({ min: [i * 60, 0, -10], max: [i * 60 + 60, 4, 10], count: 3, firstIndex: 0 }));
  const API = vm.runInContext("WGXChunked", ctx).init(core);
  const track = () => Array.from({ length: 4 }, () => ({ vbuf: {}, chunks: chunkSet() }));   // props, terrain, road, glass
  const drawAll = (t) => t.forEach((m) => API.drawChunked(m, new Float32Array(16), {}));
  const freeAll = (t) => t.forEach((m) => API.freeChunkedMesh(Object.assign(m, { vbuf: null })));
  const t1 = track();
  drawAll(t1);
  const one = API.ciCursor;
  assert.ok(one > 1000, "a night track appends a real table (got " + one + ")");
  // Another mesh still live: a partial free must not rewind under it.
  const keep = t1.slice(2), drop = t1.slice(0, 2);
  freeAll(drop);
  assert.equal(API.ciCursor, one, "frees while meshes are still live keep their regions");
  freeAll(keep);
  assert.equal(API.ciCursor, 0, "the last free rewinds");
  for (let i = 0; i < 12; i++) { const t = track(); drawAll(t); freeAll(t); }
  assert.equal(API.ciCursor, 0);
  const t2 = track(); drawAll(t2);
  assert.equal(API.ciCursor, one, "the next track starts from zero, not from the sum of its predecessors");
  assert.ok(API.ciCursor < core.CHUNK_IDX_CAP, "no table ever overflowed");
});

// #11642: the pooled merge run (_mrRun) was closed only on drawChunked's normal exit. A throw from bindLitVerts in
// the middle of a mesh left it open, and the next drawChunked flushed the PREVIOUS mesh's run into its own pass.
test("WGX drawChunked: a bindLitVerts throw does not leak the open merge run into the next mesh (#11642)", () => {
  const ctx = vm.createContext({ window: {}, Float32Array, Uint32Array, Float64Array, Math, WeakMap, Map, Array, Object, Number,
    GPUBufferUsage: {} });
  seedLog(ctx);
  vm.runInContext(FRUSTUM_SOURCE.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/render/shared/frustum.js") });
  vm.runInContext(WGX_CHUNKED_SOURCE.replace(/^const\b/gm, "var"), ctx, { filename: absSrc(P.WGX_CHUNKED) });
  const bound = [];
  let throwOnce = true;
  const core = {
    litPass: { setBindGroup() {} }, litOpts: () => ({ surfaceId: 0 }), allocDrawSlot: () => 0, writeDraw() {}, setPipe() {},
    litPipeline: () => null, setBG0() {}, activeFrameBG: null, dynOff: [0], DRAW_STRIDE: 256, DRAW_F32_STRIDE: 64,
    drawBindGroup: null, drawRing: new Float32Array(64 * 8), identInstanceBuf: null, drawGeom() {},
    bindLitVerts(_pass, vbuf) {
      if (throwOnce) { throwOnce = false; throw new Error("injected bindLitVerts failure"); }
      bound.push(vbuf);
    },
    // Identity view-projection: every chunk inside the unit cube is visible, so the merge-run path runs.
    frameViewProj: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    fcPlanes: Array.from({ length: 6 }, () => new Float32Array(4)), fcPlanesIsFrame: false,
    frameCullDist: 0, frameCullFog: null, frameEye: [0, 0, 0], frameNL: 0, frameLights: null, framePerChunk: 0,
    LAMP_MASK_ALL: 0xffffff, freeBuf() {},
  };
  const API = vm.runInContext("WGXChunked", ctx).init(core);
  const box = { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
  const ibuf = {};
  // Two chunks on different vertex buffers: the second flushes the first's run, and that flush throws.
  const a0 = { vbuf: { id: "a0" } }, a1 = { vbuf: { id: "a1" } };
  const meshA = { vbuf: a0.vbuf, ibuf, chunks: [
    { ...box, vbuf: a0.vbuf, count: 3, firstIndex: 0 },
    { ...box, vbuf: a1.vbuf, count: 3, firstIndex: 3 },
  ] };
  assert.throws(() => API.drawChunked(meshA, new Float32Array(16), {}), /injected/);
  const b = { vbuf: { id: "b" } };
  const meshB = { vbuf: b.vbuf, ibuf, chunks: [{ ...box, vbuf: b.vbuf, count: 3, firstIndex: 0 }] };
  API.drawChunked(meshB, new Float32Array(16), {});
  assert.deepEqual(bound.map((v) => v.id), ["b"], "the next drawChunked draws only its own chunks");
});

// ── PERF-HUNT-4 lane WGX (hunter C's P2 / P4 / P6) ─────────────────────────────

// P2: the mirror inset used to open a SECOND render pass on the drawable with loadOp "load" after the FXAA /
// SGSR pass had stored it — a full-drawable load + store per frame (7.4 MB at 1280×720, 16.6 MB at 1080p),
// the WGX twin of hunt-2 G12. It now rides the final pass: the same four calls (viewport, pipeline, bind
// group, draw) in the same order into the same target, before that pass's end(). apex26.wgxInsetInPass=0
// restores the second pass (the A/B handle). Pixel truth is wgx-capture before/after (MAD 0.000 expected).
test("P2: the WGX mirror inset is drawn inside the frame's final pass — one render pass fewer, same draw sequence", async () => {
  const frame = async (storage) => {
    const h = makeGpuHarness({ recordPass: true, storage });
    const gfx = await h.create();
    gfx.resize();
    gfx.mirrorRect([0.4, 0.1, 0.2, 0.06]);
    assert.equal(gfx.mirrorBegin({}, 64, 16), true);
    gfx.mirrorEnd();
    assert.equal(gfx.begin({}), true);
    h.passCalls.length = 0;
    gfx.present({ exposure: 1, tune: {} });
    const calls = h.passCalls.map(([k, a]) => k === "beginRenderPass" ? ["begin", a[0]] : [k, a]);
    const opens = calls.filter(([k]) => k === "begin");
    // The inset is the only draw with a sub-target viewport: find it and what surrounds it.
    const vp = calls.findIndex(([k]) => k === "setViewport");
    assert.ok(vp >= 0, "the inset's viewport call");
    const inset = calls.slice(vp, vp + 4).map(([k]) => k);
    assert.deepEqual(inset, ["setViewport", "setPipeline", "setBindGroup", "draw"], "viewport, pipeline, bind group, draw — in that order");
    // The pass the inset landed in: the last "begin" before it.
    let passAt = vp; while (passAt >= 0 && calls[passAt][0] !== "begin") passAt--;
    const st = gfx.mirrorState();
    return { opens: opens.length, inset, passDesc: calls[passAt][1], draws: calls.filter(([k]) => k === "draw" || k === "drawIndexed").length,
      insetLast: calls.slice(vp + 4).every(([k]) => k === "end" || k === "begin" || k === "setPipeline" || k === "setBindGroup" || k === "draw" || k === "setViewport"),
      composites: st.composites, inPass: st.inPass };
  };
  const on = await frame(null);                                                  // default: in-pass
  const off = await frame(new Map([["apex26.gfxPreset", JSON.stringify("ultra")], ["apex26.wgxInsetInPass", "0"]]));
  assert.equal(on.composites, 1, "the inset composited once (knob on)");
  assert.equal(off.composites, 1, "…and once with the knob off");
  assert.equal(on.inPass, 1, "knob on: it rode the final pass");
  assert.equal(off.inPass, 0, "knob off: it opened its own pass, as before");
  assert.equal(on.opens, off.opens - 1, `one render pass fewer per frame with the inset in-pass (${on.opens} vs ${off.opens})`);
  assert.equal(on.draws, off.draws, "the same number of draws either way");
  assert.deepEqual(on.inset, off.inset, "the same four inset calls in the same order");
  // Knob off: the inset's pass is the old one — loadOp "load" on the drawable. Knob on: it is inside a pass that
  // CLEARS the drawable (FXAA / SGSR / the fallback blit), so no load of the previous contents happens at all.
  assert.equal(off.passDesc.colorAttachments[0].loadOp, "load", "knob off: the second pass reloads the drawable");
  assert.equal(on.passDesc.colorAttachments[0].loadOp, "clear", "knob on: the inset sits in the pass that wrote the drawable");
  assert.ok(on.passDesc.colorAttachments[0].view && on.passDesc.colorAttachments[0].view.swapchain, "…which targets the swapchain view");
  // The source: both final passes and the fallback blit take the inset before end(); the after-pass call stays as the
  // knob-off path, and a post-chain throw re-arms the inset for the blit that redraws the drawable.
  assert.match(WGX_SOURCE, /if \(!useUpscale\) _mirrorComposite\(exposure, o\.tune, o, p\);[^\n]*\n\s*p\.end\(\);/, "FXAA → drawable: inset before end()");
  assert.match(WGX_SOURCE, /_mirrorComposite\(exposure, o\.tune, o, p2\);[^\n]*\n\s*p2\.end\(\);/, "SGSR → drawable: inset before end()");
  assert.match(WGX_SOURCE, /_mirrorComposite\(exposure, _TONE_STANDIN, null, bp\);[^\n]*\n\s*bp\.end\(\);/, "the fallback blit: inset before end()");
  assert.match(WGX_SOURCE, /_mirDone = false;[^\n]*\n\s*_tonemapBlit\(exposure\);/, "a post-chain throw re-arms the inset for the blit");
  assert.match(WGX_SOURCE, /if \(pass && !_insetInPass\) return;\s*if \(_mirDone\) return;/, "knob off = in-pass call is a no-op; drawn once per frame");
});

// P6: on ULTRA (MSAA 4) the MSAA colour target, the mirror depth and the env depth are pass-local — clear in, discard
// out, never sampled, never a resolve target — so where the browser has GPUTextureUsage.TRANSIENT_ATTACHMENT
// (WebGPU spec §6.1.2; Chrome 146) they carry it and can live in tile memory (66 MB of MSAA colour at 1080p on
// Apple / tile GPUs). The spec's rules: usage EXACTLY RENDER|TRANSIENT, 2d, one mip, one layer, loadOp clear +
// storeOp discard, not a resolveTarget. The MSAA depth is sampled by the depth resolve and stays plain.
test("P6: WGX marks the MSAA colour, mirror depth and env depth TRANSIENT_ATTACHMENT when the browser has the flag", async () => {
  const USAGE = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4, COPY_SRC: 8, TRANSIENT_ATTACHMENT: 32 };
  const boot = async (opts) => {
    const h = makeGpuHarness({ recordPass: true, ...opts });
    const gfx = await h.create();
    gfx.resize();
    assert.equal(gfx.msaa(), 4, "ULTRA: the MSAA colour target exists");
    gfx.mirrorRect([0.4, 0.1, 0.2, 0.06]);
    // The mirror and env depth textures are whatever THOSE passes bind as depth: read them off the pass descriptors.
    const passAt = () => h.passCalls.filter(([k]) => k === "beginRenderPass").length;
    const m0 = passAt(); assert.equal(gfx.mirrorBegin({}, 64, 16), true); gfx.mirrorEnd();
    const e0 = passAt(); assert.ok(gfx.envFaceBegin(0, [0, 0, 0], {}), "the env face pass opens"); gfx.envFaceEnd();
    assert.equal(gfx.begin({}), true); gfx.present({});
    const opens = h.passCalls.filter(([k]) => k === "beginRenderPass").map(([, a]) => a[0]);
    const by = (pred) => h.textures.filter((t) => pred(t.desc));
    const msColor = by((d) => d.sampleCount === 4 && !/depth/.test(d.format));
    const msDepth = by((d) => d.sampleCount === 4 && /depth/.test(d.format));
    const mirDepth = [opens[m0].depthStencilAttachment.view.texture], envDepth = [opens[e0].depthStencilAttachment.view.texture];
    assert.equal(msColor.length, 1, "one MSAA colour target"); assert.equal(msDepth.length, 1);
    assert.deepEqual([...mirDepth[0].desc.size], [64, 16], "the mirror pass's depth is the mirror depth");   // spread: the vm realm's Array
    assert.ok(/depth/.test(envDepth[0].desc.format) && envDepth[0] !== mirDepth[0], "the env face pass's depth is the env depth");
    // Every pass on a transient target clears in and discards out (the spec's rule), and the MSAA colour resolves
    // into a NON-transient texture.
    const onView = (tex) => opens.flatMap((d) => [...(d.colorAttachments || []), d.depthStencilAttachment].filter((a) => a && a.view && a.view.texture === tex));
    for (const [name, tex] of [["MSAA colour", msColor[0]], ["mirror depth", mirDepth[0]], ["env depth", envDepth[0]]]) {
      const atts = onView(tex);
      assert.ok(atts.length >= 1, `${name}: bound by a pass this frame`);
      for (const a of atts) {
        assert.equal(a.loadOp || a.depthLoadOp, "clear", `${name}: loadOp clear`);
        assert.equal(a.storeOp || a.depthStoreOp, "discard", `${name}: storeOp discard`);
        if (a.resolveTarget) assert.equal(a.resolveTarget.texture.desc.usage & USAGE.TRANSIENT_ATTACHMENT, 0, `${name}: the resolve target is not transient`);
      }
    }
    return { msColor: msColor[0].desc, msDepth: msDepth[0].desc, mirDepth: mirDepth[0].desc, envDepth: envDepth[0].desc };
  };
  const T = USAGE.RENDER_ATTACHMENT | USAGE.TRANSIENT_ATTACHMENT;
  const withFlag = await boot({ textureUsage: USAGE });
  for (const [k, d] of Object.entries(withFlag)) {
    if (k === "msDepth") { assert.equal(d.usage & USAGE.TRANSIENT_ATTACHMENT, 0, "the MSAA depth is sampled by the depth resolve: never transient"); continue; }
    assert.equal(d.usage, T, `${k}: usage is EXACTLY RENDER_ATTACHMENT | TRANSIENT_ATTACHMENT`);
    assert.ok(!d.mipLevelCount || d.mipLevelCount === 1, `${k}: one mip`);
    assert.ok(!Array.isArray(d.size) || d.size.length === 2 || d.size[2] === 1, `${k}: one layer`);
    assert.ok(!d.viewFormats, `${k}: no viewFormats`);
  }
  const noFlag = await boot({});   // the harness default flag set has no TRANSIENT_ATTACHMENT (every browser before Chrome 146)
  for (const [k, d] of Object.entries(noFlag)) assert.equal(d.usage & ~USAGE.TRANSIENT_ATTACHMENT, d.usage, `${k}: no stray bit without the flag`);
  assert.equal(noFlag.msColor.usage, USAGE.RENDER_ATTACHMENT, "no flag: the MSAA colour keeps RENDER_ATTACHMENT only");
  assert.equal(noFlag.mirDepth.usage, USAGE.RENDER_ATTACHMENT); assert.equal(noFlag.envDepth.usage, USAGE.RENDER_ATTACHMENT);
  const knobOff = await boot({ textureUsage: USAGE, storage: new Map([["apex26.gfxPreset", JSON.stringify("ultra")], ["apex26.wgxTransient", "0"]]) });
  assert.equal(knobOff.msColor.usage, USAGE.RENDER_ATTACHMENT, "apex26.wgxTransient=0: the old usage even where the flag exists");
  assert.equal(knobOff.mirDepth.usage, USAGE.RENDER_ATTACHMENT); assert.equal(knobOff.envDepth.usage, USAGE.RENDER_ATTACHMENT);
  assert.match(WGX_SOURCE, /"TRANSIENT_ATTACHMENT" in GPUTextureUsage/, "feature-detected the way the Chrome sample does");
});

// P4: the pack's 34 layers came back through 34 synchronous scratch-WebGL2 readPixels — "finish + round trip"
// each, 126 ms on the main thread mid-race on the macOS census. With apex26.wgxPackAsync on, createTextureArray
// hands the bytes to Assets.readLayerBytesAsync (a PIXEL_PACK_BUFFER + fenceSync readback; the byte-equality
// proof is in assets-pack.test.mjs), returns its token at once with `pending` + `ready`, writes each layer as its
// bytes land, and builds the mips when all have. setMaterialMaps holds a pending token back; a superseding bind
// or a freeTexture in flight drops the rest. The knob off restores the synchronous path.
test("P4: WGX fills the material array as the async readback lands, and never binds a half-filled array", async () => {
  const size = 2, page = size * size * 4, n = 17;
  const makeAssets = () => {
    const calls = { async: 0, sync: 0 };
    let release = null;
    const releases = [];
    const assets = {
      readLayerBytes(sz, images, nn, data) { calls.sync++; const done = []; for (let i = 0; i < nn; i++) if (images[i]) { data.fill(10 + i, i * page, (i + 1) * page); done.push(i); } return done; },
      readLayerBytesAsync(sz, images, nn, data, onLayer) {
        calls.async++;
        for (let i = 0; i < nn; i++) if (images[i] && images[i].bad) onLayer(i, null);   // refused at enqueue time: the caller's fallback, image alive
        return new Promise((resolve) => {
          release = () => {
            const done = [];
            for (let i = 0; i < nn; i++) if (images[i] && !images[i].bad) {
              data.fill(10 + i, i * page, (i + 1) * page); done.push(i); onLayer(i, data.subarray(i * page, (i + 1) * page));
            }
            resolve(done);
          };
          releases.push(release);
        });
      },
      release: () => release && release(),
      releases,
      calls,
    };
    return assets;
  };
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const images = []; images[1] = { fill: 1 }; images[4] = { fill: 4 }; images[7] = { bad: true }; images[16] = { fill: 16 };
  const scales = new Float32Array(n); scales[1] = 4; scales[4] = 2; scales[16] = 1;

  // 1. The async path: token at once, nothing written, bind held back, then layers in order + mips + bound.
  {
    const assets = makeAssets();
    const h = makeGpuHarness({ assets, reflectTextures: true, recordPass: true });
    const gfx = await h.create();
    const w0 = h.textureWrites.length;
    const albedo = gfx.createTextureArray(size, images, n);
    assert.ok(albedo && albedo.texture && albedo.view, "the token returns synchronously");
    assert.equal(albedo.pending, true); assert.ok(albedo.ready && typeof albedo.ready.then === "function", "…with a ready promise");
    assert.equal(assets.calls.async, 1); assert.equal(assets.calls.sync, 0, "the sync readback never ran");
    assert.equal(h.textureWrites.length - w0, 1, "only the refused layer's own fallback upload ran synchronously (image alive)");
    assert.equal(h.textureWrites[w0].origin[2], 7); assert.equal(h.textureWrites[w0].bytes, null, "…via copyExternalImageToTexture");
    const submitsBefore = h.textures.filter((t) => t.destroyed).length;
    gfx.setMaterialMaps({ albedo, normal: null, scales });
    let st = gfx.materialMapState();
    assert.equal(st.albedo, false, "a pending array is NOT bound");
    assert.equal(st.layers, 0); assert.equal(st.pending, 2, "one array filling + one bind held back");
    assets.release();
    assert.equal(await albedo.ready, true, "every readable layer landed");
    await settle();
    const ws = h.textureWrites.slice(w0 + 1);
    assert.deepEqual(ws.map((w) => w.origin[2]), [1, 4, 16], "writeTexture per layer, in layer order, as the bytes land");
    for (const w of ws) { assert.equal(w.bytes.length, page); assert.equal(w.bytes[0], 10 + w.origin[2], "the bytes the readback delivered, not a copy"); }
    assert.equal(albedo.pending, false);
    st = gfx.materialMapState();
    assert.equal(st.albedo, true, "bound once ready"); assert.equal(st.layers, 3); assert.equal(st.pending, 0);
    assert.equal(h.textures.filter((t) => t.destroyed).length, submitsBefore, "nothing destroyed");
    const mipPasses = h.passCalls.filter(([name, args]) => name === "beginRenderPass" &&
      args[0].colorAttachments[0]?.view.texture === albedo.texture);
    assert.deepEqual(mipPasses.map(([, [pass]]) => pass.colorAttachments[0].view.viewDesc.baseArrayLayer),
      Array.from({ length: n }, (_, i) => i), "all array layers received their mip pass");
    assert.equal(albedo.texture.__wgxMipLadder, undefined, "one-shot uploads release their mip ladder");
  }
  // Re-adopting a pending token transfers the wait, not ownership of its destruction.
  for (const replacement of ["same", "partial", "different", "unload"]) {
    const assets = makeAssets();
    const h = makeGpuHarness({ assets });
    const gfx = await h.create();
    // Separate deferred fills let the older completion run before the latest normal finishes.
    const a = gfx.createTextureArray(size, images, n), normal = gfx.createTextureArray(size, images, n), other = gfx.createTextureArray(size, images, n);
    const destroys = new Map();
    for (const t of [a, normal, other]) {
      const destroy = t.texture.destroy.bind(t.texture);
      t.texture.destroy = () => { destroys.set(t, (destroys.get(t) || 0) + 1); destroy(); };
    }
    gfx.setMaterialMaps({ albedo: a, normal, scales });
    const latest = replacement === "unload" ? null : { albedo: replacement === "different" ? other : a, normal: replacement === "same" ? normal : other, scales };
    gfx.setMaterialMaps(latest);
    assets.releases[0](); assets.releases[1]();
    await Promise.all([a.ready, normal.ready]); await settle();
    assets.releases[2](); await other.ready; await settle();
    assert.equal(gfx.materialMapState().albedo, !!latest, replacement);
    for (const t of new Set([a, normal])) assert.equal(t.texture.destroyed, !latest || (t !== latest.albedo && t !== latest.normal), replacement);
    if (latest) for (const t of new Set([latest.albedo, latest.normal])) assert.equal(t.texture.destroyed, false, "latest tokens remain alive");
    gfx.setMaterialMaps(null);
    assert.equal(gfx.begin({}), true); gfx.present({});
    assert.equal(a.texture.destroyed, true);
    assert.equal(normal.texture.destroyed, true);
    assert.equal(destroys.get(a), 1, "albedo freed exactly once");
    assert.equal(destroys.get(normal), 1, "normal freed exactly once");
    if (latest && (latest.albedo === other || latest.normal === other)) assert.equal(destroys.get(other), 1, "aliased replacement freed once");
  }
  // 2. Freed in flight (a superseded load): the remaining writes are dropped and the texture retires.
  {
    const assets = makeAssets();
    const h = makeGpuHarness({ assets });
    const gfx = await h.create();
    const albedo = gfx.createTextureArray(size, images, n);
    const w0 = h.textureWrites.length;
    gfx.freeTexture(albedo);
    assets.release();
    assert.equal(await albedo.ready, false, "freed before the bytes landed: never ready");
    assert.equal(h.textureWrites.length, w0, "no writeTexture after the free");
    assert.equal(gfx.begin({}), true); gfx.present({});
    assert.equal(albedo.texture.destroyed, true, "the texture retired with the frame's submit");
  }
  // 3. A superseding bind (unload) while the first is held back: the pending token is retired, never bound.
  {
    const assets = makeAssets();
    const h = makeGpuHarness({ assets });
    const gfx = await h.create();
    const albedo = gfx.createTextureArray(size, images, n);
    gfx.setMaterialMaps({ albedo, normal: null, scales });
    gfx.setMaterialMaps(null);   // Assets.unload() — the player turned the pack off before it landed
    assets.release(); await albedo.ready; await settle();
    assert.equal(gfx.materialMapState().albedo, false, "the superseded bind never happened");
    assert.equal(gfx.begin({}), true); gfx.present({});
    assert.equal(albedo.texture.destroyed, true, "…and its never-owned texture was retired, not leaked");
  }
  // 4. Nothing fills (every layer refused by the readback AND no image to fall back on): ready false, texture retired, nothing bound.
  {
    const assets = makeAssets();
    assets.readLayerBytesAsync = (sz, imgs, nn, data, onLayer) => Promise.resolve([]);
    const h = makeGpuHarness({ assets });
    const gfx = await h.create();
    const albedo = gfx.createTextureArray(size, images, n);
    gfx.setMaterialMaps({ albedo, normal: null, scales });
    assert.equal(await albedo.ready, false, "no layer landed");
    await settle();
    assert.equal(gfx.materialMapState().albedo, false);
    assert.equal(gfx.begin({}), true); gfx.present({});
    assert.equal(albedo.texture.destroyed, true, "an empty array is retired");
  }
  // 4b. A readback that resolves only a prefix is also a failed pack.  The
  // GPU texture must be retired so Assets.load() can clear its promise and
  // retry after the device/readback recovers.
  {
    const assets = makeAssets();
    assets.readLayerBytesAsync = (sz, imgs, nn, data, onLayer) => {
      onLayer(1, new Uint8Array(page));
      return Promise.resolve([1]);
    };
    const h = makeGpuHarness({ assets });
    const gfx = await h.create();
    const partialImages = []; partialImages[1] = { fill: 1 }; partialImages[4] = { fill: 4 };
    const albedo = gfx.createTextureArray(size, partialImages, n);
    gfx.setMaterialMaps({ albedo, normal: null, scales });
    assert.equal(await albedo.ready, false, "a partial readback never becomes ready");
    await settle();
    assert.equal(gfx.materialMapState().albedo, false, "a partial array is never bound");
    assert.equal(gfx.begin({}), true); gfx.present({});
    assert.equal(albedo.texture.destroyed, true, "a partial array is retired for retry");
  }
  // 5. Knob off, or a loader without the async seam (null = "take the sync path now, the images are alive"): the old path.
  for (const [label, opts] of [["apex26.wgxPackAsync=0", { storage: new Map([["apex26.gfxPreset", JSON.stringify("ultra")], ["apex26.wgxPackAsync", "0"]]) }], ["readLayerBytesAsync → null", { nullAsync: true }]]) {
    const assets = makeAssets();
    if (opts.nullAsync) assets.readLayerBytesAsync = () => null;
    const h = makeGpuHarness({ assets, storage: opts.storage });
    const gfx = await h.create();
    const w0 = h.textureWrites.length;
    const albedo = gfx.createTextureArray(size, images, n);
    assert.ok(albedo && !albedo.pending && !albedo.ready, `${label}: a plain token`);
    assert.equal(assets.calls.sync, 1, `${label}: the sync readback ran`);
    assert.deepEqual(h.textureWrites.slice(w0).map((w) => w.origin[2]), [1, 4, 7, 16], `${label}: every layer written before return`);
    gfx.setMaterialMaps({ albedo, normal: null, scales });
    assert.equal(gfx.materialMapState().albedo, true, `${label}: bound at once`);
  }
  assert.match(WGX_SOURCE, /_packAsync && typeof Assets !== "undefined" && Assets\.readLayerBytesAsync/, "the knob gates the seam");
});

// #2154: particles.js passes dirty=false when the pool did not change (held rain, an idle pool). GLX skips the
// upload then; WGX re-wrote the VBO every frame. Slots ping-pong by call order, so the skip keys per slot.
test("drawParticles(…, dirty=false) skips the VBO upload when its slot holds the same batch (#2154)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const A = new Float32Array(400).fill(1), B = new Float32Array(200).fill(2);
  const vbo = () => new Set(h.buffers.filter((b) => b.desc.usage === (8 | 2) /* VERTEX|COPY_DST in the mock */ && b.desc.size === 2560 * 4));
  const frame = (calls) => {
    assert.equal(gfx.begin({}), true);
    const w0 = h.writes.length;
    for (const c of calls) gfx.drawParticles(...c);
    const set = vbo();
    const n = h.writes.slice(w0).filter((w) => set.has(w.buffer)).length;
    gfx.present({});
    return n;
  };
  assert.equal(frame([[A, 400, false, true], [B, 200, true, true]]), 2, "a dirty frame uploads both slots");
  assert.equal(frame([[A, 400, false, false], [B, 200, true, false]]), 0, "a clean frame uploads nothing");
  assert.equal(frame([[A, 400, false, false], [B, 200, true, false]]), 0, "…and stays clean");
  assert.equal(frame([[A, 400, false, true], [B, 200, true, false]]), 1, "dirty=true still uploads its slot");
  assert.equal(frame([[A, 390, false, false], [B, 200, true, false]]), 1, "a changed count uploads");
  assert.equal(frame([[B, 200, true, false]]), 0, "a group drawn alone keeps its stream's slot: clean (#13905)");
  assert.equal(frame([[A, 400, false, false], [A, 400, false, false, 2]]), 2, "the rain stream owns a third slot (slot 0 last held 390 floats)");
  assert.equal(frame([[A, 400, false, false], [A, 400, false, false, 2]]), 0, "…then it is clean again on that slot");
});

// #5777 R10: the particles' sun term is KEY LIGHT-scaled, as the decals and TLX (tsl-fx updateFrame).
test("drawParticles uploads sunColor * keyMul, not the raw sun (#5777 R10)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const A = new Float32Array(400).fill(1);
  const sunOf = (tune) => {
    assert.equal(gfx.begin({ sunColor: [1, 0.8, 0.6], tune }), true);
    const w0 = h.writes.length;
    gfx.drawParticles(A, 400, false, true);
    const ubo = h.writes.slice(w0).filter((w) => w.buffer && w.buffer.desc && w.buffer.desc.size === 144);
    gfx.present({});
    assert.ok(ubo.length >= 1, "a particle uniform write");
    return ubo[ubo.length - 1].values.slice(20, 23);
  };
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(near(sunOf(null), [1, 0.8, 0.6]), "no tune: the frame sun");
  assert.ok(near(sunOf({ keyMul: 0.29 }), [0.29, 0.232, 0.174]), "night keyMul 0.29 scales the particle sun");
  assert.ok(near(sunOf({ keyMul: 1 }), [1, 0.8, 0.6]), "…and a later keyMul 1 frame is not left scaled");
});

// #2156: freeTexture retired unconditionally, and _retireFlush ran only after a submit — so a texture freed
// outside a frame (title screen, a track switch) stayed resident until the next fully presented frame.
test("freeTexture destroys at once outside a frame, after the submit inside one; a present that bails flushes (#2156)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  const px = new Uint8Array([128, 128, 128, 255]);
  const idle = gfx.createTextureArray(1, [px], 17);
  gfx.freeTexture(idle);
  assert.equal(idle.texture.destroyed, true, "no frame recording: destroyed synchronously");

  const inFrame = gfx.createTextureArray(1, [px], 17);
  assert.equal(gfx.begin({}), true);
  gfx.freeTexture(inFrame);
  assert.equal(inFrame.texture.destroyed, false, "a draw recorded this frame may still reference it");
  gfx.present({});
  assert.equal(inFrame.texture.destroyed, true, "destroyed after the frame's submit");

  const bailed = gfx.createTextureArray(1, [px], 17);
  assert.equal(gfx.begin({}), true);
  gfx.freeTexture(bailed);
  h.setPresentViewFail(true);
  gfx.present({});
  h.setPresentViewFail(false);
  assert.equal(bailed.texture.destroyed, true, "a present with no view submitted nothing, so it flushes the retire list");
});

for (const softAdapter of [false, true]) {
  const route = softAdapter ? "soft target allocation failure" : "native view throw";
  test(`WGX present-view recovery is bounded after a ${route} (#9775)`, async () => {
    const storage = new Map(), session = new Map();
    let reloads = 0;
    const h = makeGpuHarness({ softAdapter, storage, session, onReload: () => { reloads++; } });
    const gfx = await h.create();
    assert.equal(gfx.softPresent(), softAdapter);
    assert.equal(gfx.begin({}), true);
    gfx.present({});
    const submits = h.submitCount;

    if (softAdapter) {
      const createTexture = h.device.createTexture;
      const { RENDER_ATTACHMENT, TEXTURE_BINDING, COPY_SRC } = h.vm.GPUTextureUsage;
      h.device.createTexture = (desc) => {
        if (desc.format === "rgba8unorm" && desc.usage === (RENDER_ATTACHMENT | TEXTURE_BINDING | COPY_SRC)) {
          throw new Error("injected soft target allocation failure");
        }
        return createTexture(desc);
      };
      gfx.setRenderScale(0.7); // The cached soft output must be replaced at the smaller size.
    } else {
      h.setPresentViewFail(true);
    }

    const capture = assert.rejects(gfx.capturePixels(), /renderer unavailable/);
    for (let i = 0; i < 2; i++) {
      assert.equal(gfx.begin({}), true);
      gfx.present({});
      assert.equal(gfx.ctxLost(), false);
      assert.equal(reloads, 0);
      await assert.rejects(gfx.capturePixels(), /already pending/);
    }
    assert.equal(gfx.begin({}), true);
    gfx.present({});
    assert.equal(gfx.ctxLost(), true);
    await capture;
    assert.equal(h.submitCount, submits, "an incomplete frame must not submit");
    assert.equal(session.get("apex26.gfxClaimFail"), "1");
    assert.equal(session.get("apex26.gfxBound"), "webgl2");
    assert.match(storage.get("apex26.gfxWgxFail"), softAdapter
      ? /present view threw: no present view/
      : /present view threw: injected present-view failure/);
    assert.equal(gfx.begin({}), false);
    gfx.present({});
    assert.equal(reloads, 1);
  });
}

test("WGX present-view recovery keeps capture and shadow work after a transient failure (#9775)", async () => {
  const h = makeGpuHarness();
  const gfx = await h.create();
  // Supply the readback methods after boot so only the runtime capture uses them.
  const createEncoder = h.device.createCommandEncoder;
  h.device.createCommandEncoder = () => ({ ...createEncoder(), copyTextureToBuffer() {} });
  Object.assign(h.canvas.getContext("webgpu").getCurrentTexture(), { width: 8, height: 4 });
  const mesh = gfx.createMesh(roadMeshData(1));
  const shadowBuffer = mesh.vbuf;
  gfx.shadowBegin();
  gfx.castShadow(mesh);
  gfx.shadowEnd();
  gfx.freeMesh(mesh);

  const capture = gfx.capturePixels();
  const submits = h.submitCount;
  const present = (fail) => {
    h.setPresentViewFail(fail);
    assert.equal(gfx.begin({}), true);
    gfx.present({});
    assert.equal(gfx.ctxLost(), false);
  };
  present(true);
  await assert.rejects(gfx.capturePixels(), /already pending/);
  assert.equal(shadowBuffer.destroyed, false, "the pending shadow encoder still names the buffer");
  assert.equal(h.submitCount, submits);
  present(false);
  assert.equal(shadowBuffer.destroyed, true, "the recovered frame submits the shadow work before retiring its buffer");
  const pixels = await capture;
  assert.deepEqual([pixels.width, pixels.height], [8, 4]);

  // A successful submission clears the whole streak, even after two drops.
  for (const fail of [true, true, false, true, true, false]) present(fail);
  assert.equal(h.submitCount, submits + 3);
});

for (const info of [{ reason: "unknown" }, { reason: "out-of-memory" }]) {
  test(`queued capture settles on device loss ${info.reason}`, async () => {
    const h = makeGpuHarness(); const gfx = await h.create();
    const capture = gfx.capturePixels();
    const rejection = assert.rejects(capture, /renderer unavailable/);
    h.loseDevice(info); await rejection;
    await assert.rejects(gfx.capturePixels(), /device lost/);
  });
}

test("a stale timeout preserves the next queued capture", async () => {
  const h = makeGpuHarness(); const gfx = await h.create();
  const owner = {}, stale = {};
  const pending = gfx.capturePixels(owner);
  const rejection = assert.rejects(pending, /current timeout/);
  gfx.cancelCapture("old timeout", stale);
  await assert.rejects(gfx.capturePixels(), /already pending/);
  gfx.cancelCapture("current timeout", owner);
  await rejection;
});

test("queued capture settles at the JS-error strike cap", async () => {
  const h = makeGpuHarness(); const gfx = await h.create();
  const rejection = assert.rejects(gfx.capturePixels(), /renderer unavailable/);
  h.setEncoderFail(true);
  for (let i = 0; i < 3; i++) gfx.begin({});
  await rejection;
});

function isolatedPost(options = {}) {
  const owned = []; let allocations = 0;
  const ctx = vm.createContext({ GPUShaderStage: { FRAGMENT: 2 }, localStorage: { getItem: () => null } });
  seedLog(ctx); vm.runInContext(WGX_POST_SOURCE + "\n;globalThis.PostFactory = WGXPost;", ctx);
  const core = {
    Post: { BLOOM_DOWN: "down", BLOOM_UP: "up", SSAO: "ao", SSR: "ssr", GODRAY: "gr", BLUR: "blur", COMPOSITE: "comp", FXAA: "aa", SGSR: "tap", SGSR_GATHER: "gather", SGSR_UNIFORM_BYTES: 64 },
    UCD: 3, fsPipe: () => ({}), presentFormat: "rgba8unorm", LDR_FORMAT: "rgba8unorm",
    device: {
      createSampler: () => ({}), createBindGroupLayout: () => ({}), createShaderModule: () => ({}),
      createPipelineLayout: () => ({}), createRenderPipeline: () => ({}),
      createBuffer() {
        if (++allocations === options.throwAt) throw new Error("allocation " + allocations);
        const buffer = { destroys: 0, destroy() { this.destroys++; } }; owned.push(buffer); return buffer;
      },
    },
  };
  return { core, owned, post: ctx.PostFactory.init(core) };
}

for (let throwAt = 1; throwAt <= 6; throwAt++) test(`optional post rolls back allocation ${throwAt}`, () => {
  const h = isolatedPost({ throwAt }); h.post.buildPost();
  assert.equal(h.core.pComposite, null);
  assert.equal(h.owned.length, throwAt - 1);
  assert.ok(h.owned.every((b) => b.destroys === 1));
  for (const key of ["ssaoUBO", "blurUBO", "godrayUBO", "compositeUBO", "fxaaUBO", "ssrUBO"]) assert.equal(h.core[key], undefined);
});

test("optional post publishes the complete successful buffer set", () => {
  const h = isolatedPost(); h.post.buildPost();
  assert.equal(h.owned.length, 6); assert.ok(h.owned.every((b) => b.destroys === 0));
  assert.ok(h.core.pComposite); assert.equal(h.core.ssrUBO, h.owned[5]);
});

test("SSAO and god-ray blur pipelines share one shader module", () => {
  const h = isolatedPost();
  h.core.SSAO_FORMAT = "r8unorm";
  h.core.POST_HDR_FORMAT = "rgba16float";
  const byCode = new Map();
  const pipelines = [];
  const origMod = h.core.device.createShaderModule;
  const origPipe = h.core.device.createRenderPipeline;
  h.core.device.createShaderModule = (desc) => {
    const mod = origMod(desc);
    const list = byCode.get(desc && desc.code) || [];
    list.push(mod);
    byCode.set(desc && desc.code, list);
    return mod;
  };
  h.core.device.createRenderPipeline = (desc) => { pipelines.push(desc); return origPipe(desc); };
  h.post.buildPost();
  const blurMods = byCode.get("blur") || [];
  assert.equal(blurMods.length, 1, "BLUR is compiled once");
  const blur = blurMods[0];
  const blurPipes = pipelines.filter((p) => p.fragment && p.fragment.module === blur);
  assert.equal(blurPipes.length, 2, "r8 and hdr blur stay two pipelines");
  assert.equal(blurPipes[0].vertex.module, blur);
  assert.equal(blurPipes[1].vertex.module, blur);
  assert.notEqual(blurPipes[0].fragment.targets[0].format, blurPipes[1].fragment.targets[0].format);
});

for (const scoped of [false, true]) test(`exhausted spatial variants retire the UBO (scoped=${scoped})`, async () => {
  const h = isolatedPost(); h.core.fsPipe = () => { throw new Error("invalid shader"); };
  if (scoped) { h.core.device.pushErrorScope = () => {}; h.core.device.popErrorScope = async () => ({ message: "invalid" }); }
  h.post.ensureSpatial();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(h.owned[0].destroys, 1); assert.equal(h.core.sgsrUBO, null); assert.equal(h.core.pSGSR, null);
  h.post.ensureSpatial(); assert.equal(h.owned[0].destroys, 1);
});

test("spatial variant fallback retains its successful UBO", async () => {
  const h = isolatedPost(); let pops = 0;
  h.core.device.pushErrorScope = () => {}; h.core.device.popErrorScope = async () => ++pops === 1 ? { message: "gather unsupported" } : null;
  h.post.ensureSpatial(); for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(h.owned[0].destroys, 0); assert.equal(h.core.sgsrUBO, h.owned[0]); assert.ok(h.core.pSGSR); assert.equal(h.core._sgsrGather, false);
});

for (const hidden of [true, false]) test(`queued capture settles on ${hidden ? "hidden" : "recent-visible"} loss`, async () => {
  const document = Object.assign(new EventTarget(), { hidden });
  let reloads = 0;
  const storage = new Map(), session = new Map(), timers = [];
  const h = makeGpuHarness({ document, storage, session, onReload() { reloads++; } }); const gfx = await h.create();
  h.vm.setTimeout = (fn) => timers.push(fn);
  if (!hidden) { document.dispatchEvent(new Event("visibilitychange")); h.advanceTime(1000); }
  const rejection = assert.rejects(gfx.capturePixels(), /renderer unavailable/);
  h.loseDevice({ reason: "unknown" }); await rejection;
  await assert.rejects(gfx.capturePixels(), /device lost/);
  if (hidden) {
    assert.equal(reloads, 0);
    document.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(reloads, 1, "a live backend recovers only once when the tab is shown");
  } else {
    for (const fn of timers.splice(0)) fn();
    assert.equal(reloads, 1, "iOS reports a background loss late: the page reloads once (#15223)");
  }
  for (const key of ["gfxWgxLevel", "gfxWgxFail", "envProbeOff", "perChunkOff"]) {
    assert.equal(storage.get("apex26." + key), undefined, `a background loss stores no ${key}`);
  }
  assert.equal(session.size, 0, "no reload count, no notice");
});

test("a WGX loss 4 s after becoming visible escalates and turns both heavy features off (#15223)", async () => {
  const document = Object.assign(new EventTarget(), { hidden: false }), storage = new Map();
  let reloads = 0;
  const h = makeGpuHarness({ document, storage, onReload() { reloads++; } }); await h.create();
  document.dispatchEvent(new Event("visibilitychange"));
  h.advanceTime(4000);
  h.loseDevice({ reason: "unknown" });
  await new Promise(setImmediate);
  assert.equal(storage.get("apex26.gfxWgxLevel"), "1", "a crash climbs the ladder");
  assert.equal(storage.get("apex26.envProbeOff"), "1");
  assert.equal(storage.get("apex26.perChunkOff"), "1");
  assert.equal(reloads, 1);
});

for (const when of ["during boot", "after refusal"]) {
  test(`abandoned WGX cannot reload its WebGL2 successor after loss ${when}`, async () => {
    const document = Object.assign(new EventTarget(), { hidden: true });
    let releaseCompile, enterCompile, reloads = 0;
    const compiling = new Promise((resolve) => { enterCompile = resolve; });
    const finishCompile = new Promise((resolve) => { releaseCompile = resolve; });
    const h = makeGpuHarness({
      document, watchCss: true, shaderError: true,
      beforeCompilationInfo() { enterCompile(); return finishCompile; },
      onReload() { reloads++; },
    });
    const pending = h.create();
    await compiling;
    if (when === "during boot") {
      h.loseDevice({ reason: "unknown" });
      await new Promise(setImmediate);
    }
    releaseCompile();
    assert.equal(await pending, null);
    assert.ok(h.canvas.getContext("webgl2"), "WebGL2 can take the unclaimed canvas");
    if (when === "after refusal") {
      h.loseDevice({ reason: "unknown" });
      await new Promise(setImmediate);
    }
    const pendingListeners = getEventListeners(document, "visibilitychange").length;
    document.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(reloads, 0, "the abandoned device must not reload the fallback page");
    assert.equal(pendingListeners, 0, "the refused boot must release its listeners");
  });
}

test("spatial async completion cannot publish onto a replaced device", async () => {
  const h = isolatedPost(); let settle;
  h.core.device.pushErrorScope = () => {}; h.core.device.popErrorScope = () => new Promise((r) => { settle = r; });
  h.post.ensureSpatial(); const retired = h.owned[0]; h.core.device = {};
  settle(null); for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(retired.destroys, 1); assert.equal(h.core.sgsrUBO, null); assert.equal(h.core.pSGSR, null);
});

test("cancelled WGX init destroys a late device and never claims the canvas", async () => {
  let finish, destroys=0;
  const h=makeGpuHarness({beforeDevice:()=>new Promise(resolve=>{finish=resolve;})});
  h.device.destroy=()=>{destroys++;};
  const owner={active:true};const pending=h.create({initOwner:owner});
  for(let i=0;i<5;i++)await Promise.resolve();assert.ok(finish);
  owner.active=false;finish();assert.equal(await pending,null);
  assert.equal(destroys,1);assert.equal(h.canvasClaimedBy(),null);assert.equal(h.textureCount(),0);
});

test("revoked WGX late successful self-test preserves successor failure and bound markers", async () => {
  let finish,destroys=0;
  const barrier=new Promise(resolve=>{finish=resolve;});
  const storage=new Map(),session=new Map();
  const h=makeGpuHarness({storage,session,beforeCompilationInfo:()=>barrier});
  h.device.destroy=()=>{destroys++;};
  const owner={active:true};const pending=h.create({initOwner:owner});
  for(let i=0;i<20;i++)await Promise.resolve();
  owner.active=false;storage.set("apex26.gfxWgxFail","successor-failure");session.set("apex26.gfxBound","webgl2");
  finish();assert.equal(await pending,null);
  assert.equal(storage.get("apex26.gfxWgxFail"),"successor-failure");
  assert.equal(session.get("apex26.gfxBound"),"webgl2");assert.equal(h.canvasClaimedBy(),null);assert.equal(destroys,1);
});

// Exercise the actual capture helpers and both submit handoffs, including the
// shadow encoder's finish order, without booting a browser or a GPU allocator.
for (const fullPost of [false, true]) test(`capture submission releases readbacks (full post=${fullPost})`, async () => {
  const between = (source, start, end) => {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert.ok(a >= 0 && b > a, start);
    return source.slice(a, b);
  };
  const helpers = between(WGX_MAIN_SOURCE, "    function capturePixels(owner) {", "    // Destroy buffers AND textures") +
    between(WGX_MAIN_SOURCE, "    // Before submission the encoded readback", "    //    (SSAO -> godray");
  const shadow = between(WGX_SHADOW_SOURCE, "    function _frameSubmitList(mainEnc) {", "    // Same-model dedupe.");
  const declaration = fullPost ? "      const _cap = _capEncode();" : "        const cap = _capEncode();";
  const handoff = between(WGX_MAIN_SOURCE, declaration, "_softDisplayFinish(disp);") + "_softDisplayFinish(disp);";
  const outerCatch = between(WGX_MAIN_SOURCE, '        _jsStrike("present", e);', "      }\n    }\n\n    // Runs BEFORE");
  // "range" / "map-throw" (#9038): a throw INSIDE the map success handler, or from
  // the sync mapAsync call, must still reject the request and free the buffer.
  for (const failure of ["success", "main", "shadow", "submit", "submit-destroy", "copy", "map", "range", "map-throw", "work-reject", "work-throw", "no-request", "deferred"]) {
    let injected = failure;
    const original = new Error(failure);
    const buffers = [];
    const state = { rejects: 0, resolves: 0, aborts: 0, finishes: 0, strike: null };
    const encoder = {
      copyTextureToBuffer() { if (injected === "copy") throw original; },
      finish() { if (injected === "main") throw original; return {}; },
    };
    const device = {
      createBuffer({ size }) {
        const b = { destroys: 0, destroy() { this.destroys++; if (injected === "submit-destroy") throw new Error("destroy failed"); }, unmap() {},
          mapAsync: () => { if (injected === "map-throw") throw original; return injected === "map" ? Promise.reject(original) : Promise.resolve(); },
          getMappedRange: () => { if (injected === "range") throw original; return new ArrayBuffer(size); } };
        buffers.push(b); return b;
      },
      queue: {
        submit() { if (["submit", "submit-destroy", "no-request", "deferred"].includes(injected)) throw original; },
        onSubmittedWorkDone() {
          if (injected === "work-throw") throw original;
          return injected === "work-reject" ? Promise.reject(original) : Promise.resolve();
        },
      },
    };
    const context = vm.createContext({ device, encoder, state, original,
      GPUBufferUsage: { COPY_DST: 1, MAP_READ: 2 }, GPUMapMode: { READ: 1 },
      _softDisplayAbort() { state.aborts++; }, _softDisplayFinish() { state.finishes++; },
      _retireFlush() {}, _jsStrike(where, error) { state.strike = error; }, disp: {},
    });
    vm.runInContext(`let _lost=false, _capReq=null, _softGpu=${failure !== "deferred"}, _swapCopyable=false, _wantCopyable=false;
      const softPresentTex={width:3,height:2}, ctx={getCurrentTexture:()=>softPresentTex}, format='bgra8unorm';
      let _pendingShadowEnc=${failure === "shadow" ? '{finish(){throw original;}}' : 'null'}, _shadowSlot=0, _shadowFlushed=0, _shadowOverflow=0;
      ${helpers}\n${shadow}\nconst SHD={frameSubmitList:_frameSubmitList};`, context);
    const request = () => vm.runInContext(`capturePixels().then(v=>{state.resolves++;return v;},e=>{state.rejects++;state.error=e;});`, context);
    const run = () => vm.runInContext(`try { ${handoff} } catch(e) { ${outerCatch} }`, context);
    const pending = failure === "no-request" ? null : request();
    run(); await pending;
    const succeeds = ["success", "work-reject", "work-throw"].includes(failure);
    assert.equal(state.resolves, succeeds ? 1 : 0, failure);
    assert.equal(state.rejects, succeeds || failure === "no-request" ? 0 : 1, failure);
    assert.ok(buffers.every(b => b.destroys === 1), failure + ": destroy exactly once");
    assert.equal(buffers.length, ["no-request", "deferred"].includes(failure) ? 0 : 1, failure);
    assert.equal(vm.runInContext("_capReq", context), null, failure);
    if (state.rejects) assert.equal(state.error, original, "original rejection survives cleanup");
    const submitFailed = ["main", "shadow", "submit", "submit-destroy", "no-request", "deferred"].includes(failure);
    assert.equal(state.aborts, submitFailed ? 1 : 0, failure);
    assert.equal(state.finishes, submitFailed ? 0 : 1, failure);
    if (submitFailed) assert.equal(state.strike, original);
    // A following request must be usable after every failure, including deferred COPY_SRC.
    injected = "success";
    vm.runInContext("_softGpu=true;", context);
    const next = request(); run(); await next;
    assert.equal(state.resolves, succeeds ? 2 : 1, failure + ": next capture resolves");
    assert.ok(buffers.every(b => b.destroys === 1), failure + ": no double destruction");
  }
});

// Validation errors never throw: creation returns invalid objects and the GPUError goes to the scope.
// The post chain and the shadow blocker build must fail closed on a non-null pop.
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function scopedDevice(popResult, extra = {}) {
  return {
    pushErrorScope() {}, popErrorScope: async () => popResult,
    createSampler: () => ({}), createBindGroupLayout: () => ({}), createShaderModule: () => ({}),
    createPipelineLayout: () => ({}), createRenderPipeline: () => ({ invalid: true }),
    createBindGroup: () => ({}), createBuffer: () => ({ destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    queue: { writeBuffer() {} }, ...extra,
  };
}

for (const err of [null, { message: "invalid pipeline" }]) test(`post chain fails closed on a scoped validation error (err=${!!err})`, async () => {
  const destroyed = [];
  const h = isolatedPost();
  const dev = scopedDevice(err);
  const baseCreate = dev.createBuffer.bind(dev);
  h.core.device = Object.assign(dev, {
    createBuffer: (desc) => {
      const b = baseCreate(desc);
      const d = b.destroy.bind(b);
      b.destroy = () => { destroyed.push(desc?.size || 0); d(); };
      return b;
    },
  });
  h.core.fsPipe = () => ({ invalid: true });
  h.post.buildPost(); await flush();
  if (err) {
    assert.equal(h.core.pComposite, null);
    assert.ok(destroyed.length > 0, "async validation failure must destroy uniform buffers (#11008 G324)");
  } else assert.ok(h.core.pComposite);
});

for (const err of [null, { message: "invalid pipeline" }]) test(`shadow blocker pipeline fails closed on a scoped validation error (err=${!!err})`, async () => {
  const ctx = vm.createContext({ GPUTextureUsage: {}, GPUBufferUsage: {}, GPUShaderStage: {} });
  seedLog(ctx);
  vm.runInContext(`var WGSLChunks = { SHADOW_LVP_BYTES: 64, SHADOW_MODEL_BYTES: 64, SHADOW: "s", BLOCKER: "b" };\n${WGX_SHADOW_SOURCE}\nglobalThis.SF = WGXShadow;`, ctx, { filename: absSrc(P.WGX_SHADOW) });
  let rebinds = 0, viewAtRebind = null; let shd = null;
  const core = new Proxy({ onBlockerFallback: () => { rebinds++; viewAtRebind = shd.blockerView; }, device: scopedDevice(err), SHADOW_SLOTS: 4, DEPTH_FORMAT: "depth32float", SCENE_FORMAT: "rgba16float", IDENT: new Float32Array(16) },
    { get: (t, k) => (k in t ? t[k] : undefined) });
  shd = ctx.SF.init(core); const before = shd.blockerView; await flush();
  assert.ok(shd.blockerView);
  assert.equal(rebinds, err ? 1 : 0);
  if (err) { assert.notEqual(viewAtRebind, before); assert.equal(viewAtRebind, shd.blockerView); } else assert.equal(shd.blockerView, before);
  if (err) assert.equal(shd.blockerPipeline, null); else assert.ok(shd.blockerPipeline);
});

// #11008 (WGX R10 lifecycle): mock-device / source pins (no real WebGPU).
test("#11008 G318: swap builds frame bind groups from live SSR views, not next.frameGroups", () => {
  assert.doesNotMatch(WGX_MAIN_SOURCE, /next\.frameGroups\s*=/);
  assert.match(WGX_MAIN_SOURCE, /function _applySwapFrameBGs\(/);
});
test("#11008 G319/G322: env rebuild and envFaceEnd pins", async () => {
  const { fnSource } = await import("../helpers/fn-source.mjs");
  const rebuild = fnSource(WGX_MAIN_SOURCE, "function _rebuildFrameBG()");
  assert.match(rebuild, /const prevEnvBG = _envFrameBG/);
  assert.match(rebuild, /_activeFrameBG === prevEnvBG/);
  const end = fnSource(WGX_MAIN_SOURCE, "function envFaceEnd(face)");
  assert.match(end, /try\s*\{/);
  assert.match(end, /finally\s*\{/);
});
test("#11008 G325: blocker-only validation scope in wgx-shadow", async () => {
  const { fnSource } = await import("../helpers/fn-source.mjs");
  const setup = fnSource(WGX_SHADOW_SOURCE, "function setup()");
  const scopeAt = setup.indexOf('dev.pushErrorScope("validation")');
  const shadowPipe = setup.indexOf("shadowPipeline = ");
  const blockerTry = setup.indexOf("blockerG0Layout = ");
  assert.ok(scopeAt > shadowPipe && scopeAt < blockerTry);
});
test("#11008 G320: TAA velocity reject uses lessThanEqual so NaN does not pass", async () => {
  const tslAa = await readFile(path.join(ROOT, "js/render/three/tsl-aa.js"), "utf8");
  assert.doesNotMatch(tslAa, /objPx\.greaterThan\(float\(VEL_MAX_PX\)\)/);
  assert.match(tslAa, /objPx\.lessThanEqual\(float\(VEL_MAX_PX\)\)\.not\(\)/);
});
test("#11008 G323: GLX checks godray and SSR FBOs when attached", async () => {
  const { fnSource } = await import("../helpers/fn-source.mjs");
  const glxPost = await readFile(path.join(ROOT, "js/render/glx/post.js"), "utf8");
  assert.match(glxPost, /function _fboIncomplete\(/);
  const create = fnSource(glxPost, "function createTargets(");
  // #11643 R3: each god-ray FBO is checked right after its own attach, and godrayFBO
  // is never re-bound after the blur attach (the old re-attach was redundant).
  const godrayAttach = create.indexOf("godrayTex, 0)");
  const godrayCheck = create.indexOf("if (_fboIncomplete()) return;", godrayAttach);
  const blurAttach = create.indexOf("godrayBlurTex, 0)");
  const blurCheck = create.indexOf("if (_fboIncomplete()) return;", blurAttach);
  assert.ok(godrayAttach > 0 && godrayCheck > godrayAttach && godrayCheck < godrayAttach + 120 &&
    godrayCheck < create.indexOf("gl.bindFramebuffer(gl.FRAMEBUFFER, godrayBlurFBO)", godrayAttach) &&
    blurAttach > 0 && blurCheck > blurAttach && blurCheck < blurAttach + 120 &&
    create.indexOf("gl.bindFramebuffer(gl.FRAMEBUFFER, godrayFBO)", blurAttach) === -1);
  const ssrAttach = create.indexOf("ssrTex, 0)");
  const ssrCheck = create.indexOf("if (_fboIncomplete()) return;", ssrAttach);
  assert.ok(ssrAttach > 0 && ssrCheck > ssrAttach && ssrCheck < ssrAttach + 120);
});
