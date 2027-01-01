/* TLX perf hunt 3, lane TLX-1 (2026-10-13). No browser, no GPU: three r186's REAL WebGPURenderer({ forceWebGL })
 * over a no-op WebGL2 context (tests/helpers/fake-webgl2.mjs) compiles the REAL tsl-lit material, so a test can
 * read the GLSL it generated (the hunt-1 codegen-dump method); the rest are source pins on tlx.js / tlx-post.js.
 * A unit test of a backend is not evidence it runs: the follow-up is gfx-probe + gpu-census.yml (macos).
 *   R4  no env cube target / sampler while TLX is opted out of the live env probe
 *   R3  active post chains retain the porous/road SSR receiver tag at every user tier
 *   R7  dry-day SSR gate on po.reflect (game.js, every backend, every tier: #16428)
 *   R9  the particle / rain stream wraps the producer's array instead of copying it per upload
 *   R13 the chunk-cull scratch list keeps its backing store; refuseTab is minted once per renderer
 *   R6  pooled wrappers hang off a pool root listing only this pass's draws
 *   R5  the cloud cache is tsl-sky's own 768 (the 512 A/B is retired, #15588)
 *   R1  (lane TLX-2) the field's opaque wheel layers coalesce into one attribute-instanced run per mesh and pass
 *   B14 (lane TLX-2) the lit textures in renderGroup through vendor patch §13 (apex26.tlxSharedTex)
 *   A2  (lane TLX-2) prop batches as attribute-instanced Meshes: one node graph, no UBO pad */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";


seedTlxUtil();   // TLX files release through TLXUtil at call time (#7334)
// Latch readers close over the realm that evaluated TLXUtil, not a new Function's localStorage parameter.
function latchUtil(ls) { return seedTlxUtil({ localStorage: ls }, ls); }



const TLX = read("js/render/three/tlx.js");

installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
const TSL = THREE.TSL;
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/assets.js",
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-carsurf.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js", "js/render/three/tsl-post.js", "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });

// Compile one lit mesh on a fresh renderer and return every shader source three handed GL.
async function litGLSL(ctxOver = {}, matOpts = { clearcoat: 0.8, carPaint: 1 }) {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
    ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16, ...ctxOver });
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 5); cam.updateMatrixWorld();
  const g = new THREE.BufferGeometry();
  for (const [n, k, c] of [["position", 3, 3], ["normal", 3, 3], ["color", 3, 3], ["mat", 1, 3], ["trk", 2, 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * c), k));
  const m = new THREE.Mesh(g, lit.makeMaterial(matOpts)); m.frustumCulled = false; scene.add(m);
  renderer.render(scene, cam);
  const src = fg.shaders.join("\n");
  renderer.dispose();
  return { src, lit };
}
const cubeSamplers = (src) => (src.match(/uniform\s+(?:\w+\s+)?samplerCube\s+\w+/g) || []).length;

test("lit receiver metadata survives translucent/noAlphaWrite overlays without changing their color blend", () => {
  const lit = globalThis.TLXShaders.lit(THREE, TSL, {
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), ssrTag: true, maxLights: 16,
  });
  const rows = [];
  for (const variant of [{}, { chunked: true }, { instanced: true }]) {
    // A material created while MRT is already on is born on the MRT key.
    // This loop's "before" row has to be the single-target program.
    lit.setSsrMrt(false);
    const opaque = lit.makeMaterial(variant);
    const glass = lit.makeMaterial({ ...variant, alpha: 0.4 });
    const noAW = lit.makeMaterial({ ...variant, noAlphaWrite: true });
    const glassAgain = lit.makeMaterial({ ...variant, alpha: 0.2, carPaint: 1 });
    const plainKey = opaque.customProgramCacheKey();
    lit.setSsrMrt(true);
    const write = opaque.mrtNode, keep = glass.mrtNode;
    assert.ok(write && keep);
    assert.notEqual(opaque.customProgramCacheKey(), plainKey, "arming MRT must fork the single-target program key");
    assert.notEqual(write, keep, "opaque metadata writes must not inherit the overlay's keep blend");
    assert.equal(noAW.mrtNode, keep);
    assert.equal(glassAgain.mrtNode, keep, "one keep node per graph, independent of alpha/car material values");
    assert.equal(write.get("ssrTag"), keep.get("ssrTag"), "same metadata producer graph");
    assert.equal(write.get("output"), keep.get("output"), "same real-opacity/color output graph");
    const blend = keep.getBlendMode("ssrTag");
    assert.equal(blend.blending, THREE.CustomBlending);
    assert.equal(blend.blendSrc, THREE.ZeroFactor);
    assert.equal(blend.blendDst, THREE.OneFactor);
    assert.equal(blend.blendSrcAlpha, THREE.ZeroFactor);
    assert.equal(blend.blendDstAlpha, THREE.OneFactor);
    assert.equal(blend.blendEquation, THREE.AddEquation);
    assert.equal(blend.blendEquationAlpha, THREE.AddEquation);
    assert.notEqual(write.getBlendMode("ssrTag"), blend, "opaque path still writes road/porous/car tags");
    // An attachment-specific keep must not turn the visible overlay into a no-op.
    assert.equal(glass.blending, THREE.CustomBlending);
    assert.equal(glass.blendSrc, THREE.SrcAlphaFactor);
    assert.equal(glass.blendDst, THREE.OneMinusSrcAlphaFactor);
    assert.equal(glass.userData.tlxAlpha, 0.4);
    assert.equal(noAW.blendSrc, THREE.OneFactor);
    assert.equal(noAW.blendDst, THREE.ZeroFactor);
    assert.equal(opaque.blending, THREE.NoBlending);
    assert.notEqual(opaque.customProgramCacheKey(), glass.customProgramCacheKey(), "distinct attachment blending keeps builder/pipeline cache variants separate");
    rows.push({ opaque, glass, write, keep, plainKey });
  }
  for (let frame = 0; frame < 20; frame++) {
    lit.setSsrMrt(false);
    for (const r of rows) {
      assert.equal(r.opaque.mrtNode, null, "single-target probe/canvas does not get MRT metadata");
      assert.equal(r.glass.mrtNode, null);
      assert.equal(r.opaque.customProgramCacheKey(), r.plainKey);
    }
    lit.setSsrMrt(true);
    for (const r of rows) {
      assert.equal(r.opaque.mrtNode, r.write);
      assert.equal(r.glass.mrtNode, r.keep, "repeated frame toggles reuse node identity");
    }
  }
});

test("a lit material created while scene MRT is on is born on that program key", () => {
  const lit = globalThis.TLXShaders.lit(THREE, TSL, {
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), ssrTag: true, maxLights: 16,
  });
  const early = lit.makeMaterial({});
  assert.equal(early.customProgramCacheKey(), "tlx-lit");
  assert.equal(early.mrtNode, null);
  lit.setSsrMrt(true);
  assert.equal(early.customProgramCacheKey(), "tlx-lit-mrt", "materials that already exist still move onto the MRT key");
  const born = lit.makeMaterial({});
  const glass = lit.makeMaterial({ alpha: 0.4 });
  const chunk = lit.makeMaterial({ chunked: true });
  assert.equal(born.customProgramCacheKey(), "tlx-lit-mrt");
  assert.equal(born.mrtNode, early.mrtNode, "born opaque shares the memoized write node");
  assert.equal(glass.customProgramCacheKey(), "tlx-lit-mrt-keep");
  const blend = glass.mrtNode.getBlendMode("ssrTag");
  assert.equal(blend.blendSrc, THREE.ZeroFactor);
  assert.equal(blend.blendDst, THREE.OneFactor);
  assert.equal(chunk.customProgramCacheKey(), "tlx-lit-ch-mrt");
  lit.setSsrMrt(false);
  const off = lit.makeMaterial({});
  assert.equal(off.customProgramCacheKey(), "tlx-lit");
  assert.equal(off.mrtNode, null);
  assert.equal(born.mrtNode, null, "turning MRT off clears materials born while it was on");
});

test("GGX, Smith and Schlick compile once per lit program", async () => {
  const count = (src, name, ret) => ({
    decl: (src.match(new RegExp(`\\b${ret}\\s+${name}\\s*\\(`, "g")) || []).length,
    uses: (src.match(new RegExp(`\\b${name}\\s*\\(`, "g")) || []).length,
  });
  // uses counts the declaration too: one function plus the lobe calls
  // (GGX 4, Smith 4, Schlick 6 — lamp, lamp coat, sun, sun coat, and both env Fresnels).
  const want = { apexGgx: 5, apexSmithGGX: 5, apexSchlick: 7 };
  const expectOnce = (src, label) => {
    for (const [name, ret] of [["apexGgx", "float"], ["apexSmithGGX", "float"], ["apexSchlick", "vec3"]]) {
      const c = count(src, name, ret);
      assert.equal(c.decl, 1, `${label} ${name} declarations`);
      assert.equal(c.uses, want[name], `${label} ${name} mentions`);
    }
  };
  for (const opts of [{ clearcoat: 0.8, carPaint: 1 }, { clearcoat: 0.8, carPaint: 1, finishX: 1 }]) {
    const { src } = await litGLSL({}, opts);
    expectOnce(src, opts.finishX ? "fx" : "base");
  }
});

test("switching or disabling a lamp bake releases retired texture pixels", () => {
  const textures = [];
  class ObservedTexture extends THREE.DataTexture {
    constructor(...args) {
      super(...args);
      textures.push(this);
    }
  }
  const lit = globalThis.TLXShaders.lit({ ...THREE, DataTexture: ObservedTexture }, TSL, {
    chunks: globalThis.TLXShaders.chunks(THREE, TSL), maxLights: 16,
  });
  const makeBake = () => ({ data: new Uint16Array(8), indir: new Uint16Array(4),
    atlasW: 1, atlasH: 1, tilesX: 1, tilesY: 1, T: 16, cell: 1, x0: 0, z0: 0 });
  const first = makeBake(), second = makeBake(), scale = [1, 1, 1];
  lit.setLampBake(first, scale);
  const old = textures.slice(-2);
  let disposals = 0;
  for (const t of old) t.addEventListener("dispose", () => disposals++);
  lit.setLampBake(second, scale);
  assert.equal(disposals, 2);
  assert.notEqual(old[0].image.data, first.data);
  assert.notEqual(old[1].image.data, first.indir);
  const live = textures.slice(-2);
  for (let i = 0; i < 120; i++) lit.setLampBake(null, null);
  assert.equal(live[0].image.data, second.data);
  assert.equal(live[1].image.data, second.indir);
  lit.setLampBake(null, null);
  assert.notEqual(live[0].image.data, second.data);
  assert.notEqual(live[1].image.data, second.indir);
  lit.setLampBake(first, scale);
  assert.equal(textures.at(-2).image.data, first.data);
  assert.equal(textures.at(-1).image.data, first.indir);
});

test("decal bake reads stay behind the enabled/extent and occupied-tile gates in WGSL and GLSL", () => {
  // Compile the production pool graph with the vendored builders. This checks
  // generated control flow, not source indentation; no GPU timing is implied.
  for (const live of [false, true]) for (const language of ["wgsl", "glsl"]) {
    const lit = globalThis.TLXShaders.lit(THREE, TSL, {
      chunks: globalThis.TLXShaders.chunks(THREE, TSL), maxLights: 16,
    });
    if (live) lit.setLampBake({
      data: new Uint16Array(8), indir: new Uint16Array(4),
      atlasW: 1, atlasH: 1, tilesX: 1, tilesY: 1, T: 16, cell: 1, x0: 0, z0: 0,
    }, [1, 1, 1]);
    const renderer = {
      debug: { diagnostics: {} },
      backend: { isWebGPUBackend: language === "wgsl", utils: { getTextureSampleData: () => ({ primarySamples: 1 }) } },
      coordinateSystem: language === "wgsl" ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem,
      getRenderTarget: () => null, getMRT: () => null, getOutputRenderTarget: () => null,
      library: new THREE.StandardNodeLibrary(), hasFeature: () => false,
    };
    const Builder = language === "wgsl" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const builder = new Builder(null, renderer);
    builder.shaderStage = "fragment";
    const flow = builder.flowStagesNode(lit.decalLight.pool(TSL.vec3(0.5), TSL.vec3(0, 1, 0)), "vec3");
    const depths = [];
    let depth = 0;
    for (const line of flow.code.split("\n")) {
      depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      if (/\b(?:textureLoad|textureSampleLevel|textureLod)\s*\(/.test(line)) depths.push(depth);
    }
    assert.deepEqual(depths, [1, 2], `${language}, live=${live}: inactive/outside bake reads nothing; empty tile reads only indirection`);
    assert.doesNotMatch(flow.code, /\b(?:textureSample|texture)\s*\(/,
      "nonuniform tile branches must use explicit LOD, without implicit derivatives");
  }
});

test("R4: the lit program built with envCube null declares no cube sampler and taps none", async () => {
  const off = await litGLSL({ envCube: null });
  assert.equal(cubeSamplers(off.src), 0, "opted out: the cube binding is compiled out");
  const env = new THREE.CubeRenderTarget(1, { type: THREE.HalfFloatType });
  const on = await litGLSL({ envCube: env.texture });
  assert.equal(cubeSamplers(on.src), 1, "control: an envCube still compiles its one sampler (the opt-in path is intact)");
  const taps = (s) => (s.match(/\btexture(?:Lod)?\s*\(/g) || []).length;
  assert.ok(taps(on.src) > taps(off.src), "the probe taps exist only with a cube");
  env.dispose();
});

test("R4: tlx.js reads the env opt-out before allocating, and allocates no cube target when opted out", () => {
  const optAt = TLX.indexOf("_envOptOut = !RendererPicker.envProbeOn(softwareGL);");
  const allocAt = TLX.indexOf("envRT = new THREE.CubeRenderTarget(ENV_SIZE");
  const litAt = TLX.indexOf("const litCtx = {");   // the context every TLXShaders.lit(...) call is built from
  assert.ok(optAt > 0 && allocAt > 0 && litAt > 0, "needles moved — check this test, not the code");
  assert.ok(optAt < allocAt, "the opt-out is read before the env target is allocated");
  assert.match(TLX.slice(optAt, allocAt), /if \(!_envOptOut\) try \{/, "the allocation is gated on the opt-out");
  assert.match(TLX.slice(litAt, litAt + 400), /envCube:\s*envRT \? envRT\.texture : null/, "lit gets null with no target");
  assert.equal((TLX.match(/let _envOptOut\b/g) || []).length, 1, "one declaration");
  // Enabling a garage-only capture may reserve the shared cube. It must not
  // opt the race into six-face world renders. Exercise the actual boot decision.
  const declaration = TLX.indexOf("let _envOptOut = true;");
  const gate = TLX.indexOf("if (!_envOptOut) try {", optAt);
  const decide = new Function("race", "garage", "isMobile", "webgpu", "softwareGL", `
    const RendererPicker = { envProbeOn: () => race }, _gfxx = () => garage, isWebGPU = () => webgpu, softContent = () => softwareGL;
    ${TLX.slice(declaration, gate)}
    return [!_envOptOut, raceProbeOff, garageProbeRequested];
  `);
  assert.deepEqual(decide(false, false, false, true, false), [false, true, false]);
  assert.deepEqual(decide(true, false, false, true, false), [true, false, false]);
  assert.deepEqual(decide(false, true, false, true, false), [true, true, true]);
  assert.deepEqual(decide(false, true, true, true, false), [true, true, true]);
  assert.deepEqual(decide(false, true, false, false, false), [false, true, false]);
  assert.deepEqual(decide(false, true, false, true, true), [false, true, false]);
  const optOutBody = TLX.match(/get envProbeOptOut\(\) \{([^}]+)\}/)[1];
  const optedOut = new Function("raceProbeOff", "envRT", "_envGaveUp", optOutBody);
  assert.equal(optedOut(true, {}, false), true, "garage-only cube leaves racing opted out");
  assert.equal(optedOut(false, null, false), true, "missing target disables capture");
  assert.equal(optedOut(false, {}, true), true, "failed backend disables capture");
  assert.equal(optedOut(false, {}, false), false, "healthy race cube remains available");
  // envFaceBegin stays the producer-side early return (an opted-in session still probes).
  assert.match(TLX, /envFaceBegin\(face, eye, frame\) \{\s*if \(_envOptOut\) return null;/);
});

// The REAL post chain (tlx-post + tsl-post) over the fake GL; warm() compiles every pass the frame would run.
async function postChain(ssrTag) {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const post = globalThis.TLXShaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true, chunks: globalThis.TLXShaders.chunks(THREE, TSL),
    shadow: null, viz: null, ssrTag, softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0 });
  post.resize(320, 180);
  const I = new THREE.Matrix4().toArray();
  const n0 = fg.shaders.length;
  await post.warm({ reflect: 0, carReflect: 0, bloom: 0.5, ssao: 0.5, godray: 0, exposure: 1 },
    { proj: I, invProj: I, invVP: I, viewProj: I, time: 0, sunVS: [0, 0, -1] });
  const samplers = fg.shaders.slice(n0).map((s) => (s.match(/uniform\s+(?:\w+\s+)?sampler2D\s+\w+/g) || []).length);
  const out = { tagOn: post.tagOn(), attachments: post.state().attachments, textures: post.sceneTarget().textures.length,
    maxSamplers: Math.max(...samplers) };
  post.dispose(); renderer.dispose();
  return out;
}

test("R3: ssrTag false builds a one-attachment scene target; the composite keeps a DISTINCT tag sampler (lesson 4)", async () => {
  const on = await postChain(undefined), off = await postChain(false);
  assert.equal(on.tagOn, true, "default keeps the tag (desktop, HIGH/ULTRA phones)");
  assert.equal(on.textures, 2); assert.equal(on.attachments, 2);
  assert.equal(off.tagOn, false);
  assert.equal(off.textures, 1, "no ssrTag colour attachment"); assert.equal(off.attachments, 1);
  // The composite is the pass with the most samplers. Had the tag slot fallen back to sceneRT.texture (or any
  // texture another slot holds) three would merge the two nodes into ONE sampler and this count would drop.
  assert.equal(off.maxSamplers, on.maxSamplers, "the tag slot is its own sampler in the tag-less composite");
});

test("R3: tlx.js sets the ssrTag MRT only on a tagged chain (present + warm), and swaps the chain when the rule moves", () => {
  const wantTagSource = fnSource(TLX, "function _wantTag() {");
  const wantTag = (tier, mobileTier, knob = "") => new Function("PerfGov", "mobileTier", "_tagLessKnob",
    `${wantTagSource}; return _wantTag();`)({ userTier: () => tier }, mobileTier, knob);
  for (const mobileTier of [false, true]) {
    for (const knob of ["", "0", "1"]) {
      for (let tier = 0; tier <= 4; tier++) {
        assert.equal(wantTag(tier, mobileTier, knob), true,
          `tier ${tier}: wet-road SSR still needs receiver metadata, including LOW and legacy tag-less overrides`);
      }
    }
  }
  const roadPolicySource = fnSource(read("js/render/shared/post-common.js"), "function roadReflection(opts, wetness, strength, tier, autoTier, transition, nowMs, emergency) {");
  const roadPolicy = new Function(`${roadPolicySource}; return roadReflection;`)();
  const low = {};
  roadPolicy(low, 1, 0.8, 4, 0);
  assert.ok(low.reflect > 0, "user LOW retains wet-road SSR under the integrated quality policy");
  assert.equal(wantTag(4, true), true, "that LOW mirror must receive material eligibility");
  const tagSwapSource = fnSource(TLX, "function _tagSwap() {");
  assert.doesNotThrow(() => new Function("post", "_wantTag", `${tagSwapSource}; return _tagSwap();`)
    (null, () => { throw new Error("absent post chain must return before querying/rebuilding metadata"); }));
  assert.match(TLX, /viz: vizMode, ssrTag: _wantTag\(\),/, "buildPost passes the rule to the chain");
  const at = TLX.indexOf("const _tag = !post.tagOn || post.tagOn();");
  assert.ok(at > 0, "present() reads the chain's tag state");
  assert.match(TLX.slice(at, at + 800),
    /if \(_tag && lit && lit\.setSsrMrt\) lit\.setSsrMrt\(true\);[\s\S]*if \(_tag && fx && fx\.setSsrMrt\) fx\.setSsrMrt\(true\);[\s\S]*_hadMrt = _tag && /);
  const warm = TLX.slice(TLX.indexOf("function startProgramWarm(opts) {"), TLX.indexOf("const ENV_PROBE_TRIES"));
  assert.match(warm, /const useTag = usePost && \(!post\.tagOn \|\| post\.tagOn\(\)\);/);
  assert.doesNotMatch(warm, /setSsrMrt\(usePost\)|usePost \? _ssrMrtNode\(\)/, "the warm compiles the MRT variant present() will use");
  assert.match(TLX, /function _tagSwap\(\) \{\s*if \(!post \|\| !post\.tagOn \|\| _warmPending \|\| post\.tagOn\(\) === _wantTag\(\)\) return;[\s\S]{0,200}post = buildPost\(\); if \(post\) post\.resize\(W, H, presentW, presentH\);/,
    "a GRAPHICS change that moves the rule rebuilds the chain");
  const b = TLX.indexOf("        begin(frame) {");
  assert.match(TLX.slice(b, b + 1200), /_tagSwap\(\);/, "begin() runs the swap before the scene records");
});

// The SHIPPED strength for a circuit's session: the LT knob default under the preset layers.
const _ssrLt = (() => {
  const c = vm.createContext({ console }); c.window = c;
  vm.runInContext(read("js/lighting/presets.js"), c, { filename: absSrc("js/lighting/presets.js") });
  return (track, tod, wx, id, def) => c.LightPresets[`${track}|${tod}|${wx}`]?.[id] ?? c.LightPresets["*"]?.[id] ?? def;
})();
test("R7 (#16428): a dry day whose road reflection cannot reach 1/64 skips the march at every tier", () => {
  const G = gameSource();
  const m = G.match(/^ {2}const _ssrPo = (.+);$/m);
  assert.ok(m, "the gated po.reflect input moved — check this test, not the code");
  const gateT = new Function("frame", "_ssr", "PerfGov", `"use strict"; return ${m[1]};`);
  const gate = (frame, ssr, tier = 0) => gateT(frame, ssr, { tier: () => tier });
  const day = { lights: false, wetness: 0 }, night = { lights: true, wetness: 0 }, wet = { lights: false, wetness: 0.4 };
  const monza = _ssrLt("monza", "day", "dry", "ssrDryDay", 0.07), baku = _ssrLt("baku", "day", "dry", "ssrDryDay", 0.07);
  const monaco = _ssrLt("monaco", "day", "dry", "ssrDryDay", 0.07);
  assert.ok(monza > 0 && monza < 0.0765, `monza's shipped dry-day sheen ${monza} is positive and under the threshold`);
  assert.equal(gate(day, monza), 0, "Monza, dry day, tier 0: off");
  assert.equal(gate(day, baku), baku, "Baku, dry day: on");
  assert.equal(gate(day, monaco), monaco, "Monaco, dry day: on");
  assert.ok(baku > 0 && monaco > 0);
  assert.equal(gate(night, 0.08), 0.08, "dry night neon sheen untouched");
  assert.equal(gate(night, 0.014), 0.014, "a faint dry-night sheen is not a dry day");
  assert.equal(gate(wet, 0.05), 0.05, "a wet road never gates at tier 0");
  // Tier >= 2 (phone MEDIUM): a near-dry wet frame whose blend weight cannot reach 1/64 skips the march.
  assert.equal(gate({ lights: false, wetness: 0.02 }, 0.02 * 1.28, 2), 0, "drying road at tier 2: invisible, skipped");
  assert.equal(gate(wet, 0.4 * 1.28, 2), 0.4 * 1.28, "a properly wet road keeps its mirror at tier 2");
  assert.match(G, /PostCommon\.roadReflection\(po, frame\.wetness \|\| 0, _ssrPo, PerfGov\.tier\(\), PerfGov\.autoTier\(\),\s*_roadReflectionTransition,/, "the shared policy consumes the gated strength for every backend");
  assert.doesNotMatch(G, /po\.carReflect = [^;]*_ssrPo/, "car-paint SSR is not gated");
});

// R9: the particle stream (rain rides in the alpha group) wraps the producer's array instead of copying it.
// Lifts the REAL setRange0 / ensureStream / wrapStream / uploadStream / drawParticles from tlx.js over real
// three core classes; pushRec and the FX materials are stubs.
function bootParticles() {
  const fnText = (decl) => fnSource(TLX, decl);
  const dpAt = TLX.indexOf("        drawParticles(data, floatCount, additive, dirty, stream) {");
  const dpEnd = TLX.indexOf("\n        },", dpAt);
  assert.ok(dpAt > 0 && dpEnd > dpAt, "drawParticles moved — check this test, not the code");
  const disposed = [], recs = [];
  const body = `"use strict";
    ${H1_USAGE}
    ${fnText("function setRange0(attr, count) {")}
    ${fnText("function ensureStream(slot, verts) {")}
    ${fnText("function wrapStream(slot, arr) {")}
    ${fnText("function uploadStream(slot, floats) {")}
    ${TLX.slice(TLX.indexOf("      const _partEpochs ="), TLX.indexOf("      const partStreams ="))}
    const PART_ATTRS = [["fxCorner", 2, 0], ["position", 3, 2], ["fxColor", 3, 5], ["fxSize", 1, 8], ["fxAlpha", 1, 9]];
    const partStreams = [
      { geo: null, ib: null, cap: 0, min: 256 * 6, stride: 10, attrs: PART_ATTRS },
      { geo: null, ib: null, cap: 0, min: 256 * 6, stride: 10, attrs: PART_ATTRS },
    ];
    const fx = { particleMats: ["matA", "matB"] }, frameEye = [0, 0, 0], _fxFrame = { particles: 0 };
    const api = { ${TLX.slice(dpAt, dpEnd).trim()} } };
    return { api, partStreams };`;
  const out = new Function("THREE", "disposeGeometry", "pushRec", body)(
    THREE, (g) => disposed.push(g), (geo, m, mat) => recs.push([geo, mat]));
  return { ...out, disposed, recs };
}

// #16330 D2: skid-mark and driving-line draw records (lifts drawSkidBatch / drawDrivingLine like R9).
function bootRibbons() {
  const fnText = (decl) => fnSource(TLX, decl);
  const streamAt = TLX.indexOf("      const skidStream = {");
  const glowAt = TLX.indexOf("      const glowStream = { geo: null, ib: null, cap: 0 };");
  const skidAt = TLX.indexOf("        drawSkidBatch(verts, vertCount, dirty) {");
  const skidEnd = TLX.indexOf("\n        },", skidAt);
  const lineAt = TLX.indexOf("        drawDrivingLine(verts, vertCount, dirty, opts) {");
  const lineEnd = TLX.indexOf("\n        },", lineAt);
  assert.ok(streamAt > 0 && glowAt > streamAt && skidAt > 0 && lineAt > skidAt, "ribbon FX block moved — check this test");
  const disposed = [], recs = [];
  const body = `"use strict";
    ${H1_USAGE}
    ${fnText("function setRange0(attr, count) {")}
    ${fnText("function ensureStream(slot, verts) {")}
    ${fnText("function uploadStream(slot, floats) {")}
    ${TLX.slice(streamAt, glowAt)}
    const LINE_COLS_F1 = [0.10, 0.95, 0.35, 1.00, 0.72, 0.10, 1.00, 0.12, 0.10];
    function lineIndex(_stream) {}
    const _fxFrame = { skidVerts: 0, lineVerts: 0 };
    const fx = {
      skidMat: "skidMat", lineMat: "lineMat",
      lineSpeed: { value: 0 }, lineCorners: { value: 0 }, lineStr: { value: 0 },
      lineOnPace: { value: { set() {} } }, lineLift: { value: { set() {} } }, lineBrake: { value: { set() {} } },
      lineOpacity: { value: 1 },
    };
    const api = {
      ${TLX.slice(skidAt, skidEnd).trim()} },
      ${TLX.slice(lineAt, lineEnd).trim()} }
    };
    return { api, skidStream, lineStream };`;
  const out = new Function("THREE", "disposeGeometry", "pushRec", body)(
    THREE, (g) => disposed.push(g), (geo, m, mat) => recs.push([geo, mat]));
  return { ...out, disposed, recs };
}

test("#16330 D1: drawParticles pushRec records normal and additive particle draws", () => {
  const P = bootParticles();
  const vert = new Float32Array(60);
  P.recs.length = 0;
  P.api.drawParticles(vert, 60, false, true);
  P.api.drawParticles(vert, 60, true, true);
  assert.deepEqual(P.recs, [[P.partStreams[0].geo, "matA"], [P.partStreams[1].geo, "matB"]]);
});

test("#16330 D2: drawSkidBatch and drawDrivingLine pushRec record their stream draws", () => {
  const R = bootRibbons();
  const skid = new Float32Array(30);
  const line = new Float32Array(28);
  R.recs.length = 0;
  assert.equal(R.api.drawSkidBatch(skid, 6, true), true);
  assert.equal(R.api.drawDrivingLine(line, 4, true, { speed: 40 }), true);
  assert.deepEqual(R.recs, [[R.skidStream.geo, "skidMat"], [R.lineStream.geo, "lineMat"]]);
});

test("R9: drawParticles wraps the producer's Float32Array (no per-frame copy), re-wraps on reallocation, copies otherwise", () => {
  const P = bootParticles();
  const vertA = new Float32Array(600 * 10);
  for (let i = 0; i < 360; i++) vertA[i] = i + 0.5;
  P.api.drawParticles(vertA, 360, false, true);
  const s = P.partStreams[0];
  assert.equal(s.ib.array, vertA, "the InterleavedBuffer IS the caller's array: nothing to copy");
  assert.deepEqual(s.ib.updateRanges.map((r) => [r.start, r.count]), [[0, 360]], "upload range = the payload");
  assert.equal(s.geo.drawRange.count, 36);
  assert.equal(s.geo.getAttribute("fxAlpha").getX(35), vertA[359], "attributes read the caller's floats");
  const geo0 = s.geo;
  vertA[0] = 42; P.api.drawParticles(vertA, 400, false, true);
  assert.equal(s.geo, geo0, "same array: same geometry, no rebuild");
  assert.equal(s.ib.updateRanges[0].count, 400);
  const uploaded = s.ib.version;
  P.api.drawParticles(vertA, 400, false, false);
  assert.equal(s.ib.version, uploaded, "a clean same-epoch re-issue skips the GPU upload");
  assert.equal(s.geo, geo0, "a clean re-issue keeps the stream");
  P.api.drawParticles(vertA, 400, true, true);
  P.api.drawParticles(vertA, 400, false, false);
  assert.ok(s.ib.version > uploaded, "a dirty upload through another blend invalidates the alpha stream epoch");
  const vertA2 = new Float32Array(900 * 10);   // particles.js rainSeed grew the shower
  P.api.drawParticles(vertA2, 600, false, true);
  assert.equal(s.ib.array, vertA2, "re-wrapped");
  assert.deepEqual(P.disposed, [geo0], "the old stream geometry is disposed exactly once");
  // Not wrappable (not a whole number of vertices): the copy path, as before.
  const odd = new Float32Array(16).fill(3);
  P.api.drawParticles(odd, 10, true, true);
  const b = P.partStreams[1];
  assert.notEqual(b.ib.array, odd); assert.equal(b.ib.array[9], 3);
});

test("R13: chunk cull never shrinks its scratch list; refuseTab is minted once per renderer, not per present()", () => {
  const CH = read("js/render/three/tlx-chunked.js");
  const cull = fnSource(CH, "function cull(");
  assert.doesNotMatch(cull, /_visList\.length\s*=/, "length = 0 / = n frees V8's backing store; the returned n is the contract");
  assert.match(cull, /_visList\[n\+\+\] = ch;/);
  assert.match(fnSource(CH, "function free(mesh, freedGeos) {"), /_visList\.length = 0;/, "a freed world still leaves module scratch");
  // Present and the mirror both draw through _drawChunked. Its fallback walks
  // visList to the returned n; mergeVisible does the same on the shared list.
  // The shadow caster is the other reader and still loops i < n.
  assert.equal((TLX.match(/_drawChunked\(rec, i,/g) || []).length, 2, "present and the mirror both draw through the one reader");
  const present = TLX.indexOf("        present(opts) {");
  const rt = TLX.indexOf("const refuseTab = () => {");
  assert.ok(rt > 0 && rt < present, "refuseTab is hoisted out of present()");
  assert.equal((TLX.match(/const refuseTab = /g) || []).length, 1);
});

// Hunt 6 lead 1 (REFUTED): particles.js keeps _vertA / _vertB across frames, so the wrapped stream is built ONCE and
// each dirty frame is one ranged upload of the payload, never a new buffer. Driven the way particles.js draw() calls it.
// streams(P): memState().churn.streamNew's sum over these slots (slot.builds).
const streams = (P) => P.partStreams.reduce((n, s) => n + (s.builds | 0), 0);
test("hunt 6: 600 particle frames on stable arrays build each stream once; only a reallocation re-wraps (churn.streamNew)", () => {
  const P = bootParticles();
  const vertA = new Float32Array(256 * 60), vertB = new Float32Array((256 + 72) * 60);
  let uploadsA = 0, uploadsB = 0;
  for (let f = 0; f < 600; f++) {
    const dirtyA = f % 3 === 0, pb = 60 * (1 + (f % 7));
    const vA = P.partStreams[0].ib ? P.partStreams[0].ib.version : -1, vB = P.partStreams[1].ib ? P.partStreams[1].ib.version : -1;
    P.api.drawParticles(vertA, 1200, false, dirtyA);
    P.api.drawParticles(vertB, pb, true, true);
    if (P.partStreams[0].ib.version !== vA) uploadsA++;
    if (P.partStreams[1].ib.version !== vB) uploadsB++;
    assert.equal(P.partStreams[1].ib.updateRanges[0].count, pb, "the additive upload is the payload, not the array");
  }
  assert.equal(streams(P), 2, "one wrap per blend group for the whole run");
  assert.deepEqual(P.disposed, [], "no stream geometry freed");
  assert.equal(uploadsA, 200, "alpha: one upload per dirty frame only");
  assert.equal(uploadsB, 600);
  P.api.drawParticles(new Float32Array((256 + 400) * 60), 1200, false, true);   // rainSeed grew _vertA
  assert.equal(streams(P), 3, "a reallocation is the one re-wrap");
  assert.equal(P.disposed.length, 1);
});
// Hunt 6 lead 2: the REAL acquireMesh / prunePool. A wrapper is minted per (geo, mat, occurrence) once and reused, so
// churn.poolNew moves only on a new peak; a pruned wrapper is re-minted (a new three RenderObject) when drawn again.
test("hunt 6: acquireMesh mints a wrapper once per (geo, mat, occurrence); prune + re-draw is counted (churn.poolNew/poolPruned)", () => {
  const pruneAt = TLX.indexOf("      const PRUNE_EVERY_MS =");
  const IDLE = +TLX.slice(pruneAt, TLX.indexOf("\n", pruneAt)).match(/PRUNE_IDLE_MS = (\d+)/)[1], LAST = 600 * 16;   // last draw of the idle three
  const mk = new Function("THREE", `"use strict";
    const meshPool = [], meshByGeo = new Map(), scene = new THREE.Scene(), dropped = [];
    let _poolBatch = 0, _poolNow = 0, _pruneLast = -Infinity, _pinArmed = true, _kidBatch = -1, _kids = null, _kidN = 0;
    const fallbackMat = () => null, dropWrapper = (m) => dropped.push(m), poolRoot = new THREE.Object3D();
    ${TLX.slice(pruneAt, TLX.indexOf("\n", pruneAt))}
    ${fnSource(TLX, "function prunePool(now) {")}
    ${fnSource(TLX, "function acquireMesh(geo, matrixArr, material, rec) {")}
    return { frame(now, draws) { _poolBatch++; _poolNow = now; prunePool(now); return draws.map(([g, m, model]) => acquireMesh(g, model, m, null)); },
      acquireMesh, prunePool, dropped };`);
  const P = mk(THREE);
  const geos = [0, 1, 2].map(() => new THREE.BufferGeometry());
  const mats = [new THREE.MeshBasicNodeMaterial(), new THREE.MeshBasicNodeMaterial()];
  const draws = [[geos[0], mats[0]], [geos[0], mats[0]], [geos[1], mats[0]], [geos[1], mats[1]], [geos[2], mats[1]]];
  const first = P.frame(0, draws);
  assert.equal((P.acquireMesh.n | 0), 5, "one wrapper per occurrence");
  for (let f = 1; f <= 600; f++) {
    const got = P.frame(f * 16, f % 2 ? draws : draws.slice(0, 3));   // a draw set that varies frame to frame
    got.forEach((m, i) => assert.equal(m, first[i], "the same wrapper for the same (geo, mat, occurrence)"));
  }
  assert.equal((P.acquireMesh.n | 0), 5, "600 frames, no new wrapper");
  assert.equal((P.prunePool.n | 0), 0);
  P.frame(LAST + IDLE - 10000, draws.slice(0, 2));   // under PRUNE_IDLE_MS idle: nothing goes
  assert.equal((P.prunePool.n | 0), 0);
  P.frame(LAST + IDLE + 1400, draws.slice(0, 2));   // past PRUNE_IDLE_MS: the three wrappers not drawn since ~9.6 s idle out
  assert.equal((P.prunePool.n | 0), 3);
  assert.equal(P.dropped.length, 3);
  P.frame(LAST + IDLE + 1416, draws);
  assert.equal((P.acquireMesh.n | 0), 8, "drawn again after a prune: re-minted, and counted");
  const model = new Float32Array(new THREE.Matrix4().makeTranslation(6, 7, 8).elements);
  const entry = [[geos[0], mats[0], model]];
  const [moving] = P.frame(LAST + IDLE + 1432, entry);
  const copyWorld = moving.matrixWorld.copy.bind(moving.matrixWorld);
  let writes = 0;
  moving.matrixWorld.copy = (matrix) => { writes++; return copyWorld(matrix); };
  const checkModel = (time, expectedWrites) => {
    assert.equal(P.frame(time, entry)[0], moving);
    assert.deepEqual(moving.matrixWorld.elements, Array.from(entry[0][2] || new THREE.Matrix4().elements));
    assert.deepEqual(moving.matrix.elements, moving.matrixWorld.elements);
    assert.equal(writes, expectedWrites);
  };
  checkModel(LAST + IDLE + 1448, 0);
  model[13] = -2;   // caller reuses its input array for a moving car
  checkModel(LAST + IDLE + 1464, 1);
  entry[0][2] = null;
  checkModel(LAST + IDLE + 1480, 1);
  entry[0][2] = model;
  checkModel(LAST + IDLE + 1496, 2);
});
// R6: the REAL pool-root functions (_kidsBegin / _poolShow) and acquireMesh's parenting, driven the way
// present() / mirrorEnd() drive them, rendered by three r186 over the fake GL: three draws exactly the
// acquired wrappers and walks nothing else.
test("R6: the pool root's children are exactly this pass's acquired wrappers; three draws those and only those", async (t) => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());   // a failed assert must not leave three's frame loop holding the process
  const scene = new THREE.Scene(); scene.matrixWorldAutoUpdate = false;
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 5); cam.updateMatrixWorld();
  const decl = TLX.slice(TLX.indexOf("      const poolRoot = new THREE.Object3D();"), TLX.indexOf("      const _tmpMat4 = new THREE.Matrix4()"));
  assert.match(decl, /function _poolShow\(\)/, "the R6 block moved — check this test, not the code");
  const acq = fnSource(TLX, "function acquireMesh(geo, matrixArr, material, rec) {");
  const parenting = acq.slice(acq.indexOf("        if (m.parent !== poolRoot) {"), acq.indexOf("        return m;"));
  const mk = new Function("THREE", "scene", `"use strict";
    const meshPool = []; let _poolBatch = 0;
    ${decl}
    function acquire(m) { m.visible = true; ${parenting} return m; }
    return { poolRoot, begin(kind) { _poolBatch++; _kidsBegin(kind === "mir" ? _kidsMir : _kidsMain); },
      acquire, show: _poolShow, meshPool };`);
  const P = mk(THREE, scene);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
  const mat = new THREE.MeshBasicNodeMaterial();
  const wrappers = Array.from({ length: 12 }, () => { const m = new THREE.Mesh(g, mat); m.frustumCulled = false; P.meshPool.push(m); return m; });
  const raw = () => { fg.reset(); renderer.render(scene, cam); return fg.counts.drawArrays || 0; };
  const base = raw();   // three draws its own background quad
  const draws = () => raw() - base;
  P.begin("main"); for (const m of wrappers) P.acquire(m); P.show();
  assert.equal(P.poolRoot.parent, scene);
  assert.equal(P.poolRoot.children.length, 12); assert.equal(draws(), 12);
  P.begin("mir"); for (const m of wrappers.slice(0, 3)) P.acquire(m); P.show();
  assert.deepEqual(P.poolRoot.children, wrappers.slice(0, 3), "the mirror pass lists its 3 — the other 9 are not walked");
  assert.equal(draws(), 3);
  assert.ok(wrappers.every((m) => m.parent === P.poolRoot), "parent set once, never re-added");
  assert.equal(scene.children.length, 1, "no wrapper sits in the scene itself");
  P.begin("main"); for (const m of wrappers.slice(4, 9)) P.acquire(m); P.show();
  assert.equal(draws(), 5, "the main list is rebuilt per pass, in acquisition order");
  assert.deepEqual(P.poolRoot.children, wrappers.slice(4, 9));
  P.begin("main"); P.show();
  assert.equal(draws(), 0, "a pass that acquired nothing draws nothing from the pool");
  // A wrapper dropped while listed (dropWrapper: parent.remove) leaves the list.
  P.begin("main"); for (const m of wrappers) P.acquire(m); P.show();
  P.poolRoot.remove(wrappers[0]);
  assert.equal(draws(), 11);
});

test("R6: every acquire site opens its kid list after its _poolBatch++ and closes it with _poolShow()", () => {
  const sites = [["env face", "          _poolBatch++;\n          _kidsBegin(_kidsEnv);"], ["mirror", "            _poolBatch++;\n            _kidsBegin(_kidsMir);"],
    ["main", "          _poolBatch++;\n          _kidsBegin(_kidsMain);"]];
  for (const [what, needle] of sites) assert.equal(TLX.split(needle).length - 1, 1, what);
  assert.equal((TLX.match(/acquireMesh\(/g) || []).length - 1, (TLX.match(/acquireMesh\([^)]*\)\.renderOrder = /g) || []).length,
    "acquireMesh is only called from the three pass loops");
  assert.equal((TLX.match(/_poolShow\(\);/g) || []).length, 3, "each pass loop ends in _poolShow()");
  assert.equal((TLX.match(/pm\.__tlxBatch !== _poolBatch\) pm\.visible = false;/g) || []).length, 0, "no hide loop: an unlisted wrapper is never walked");
});

test("R5: tlx.js passes no cloud-cache size, and the sky factory then builds its own 768", () => {
  assert.match(TLX, /TLXShaders\.sky\(THREE, TSL, \{ weatherStyle: true, chunks, cache: _skyCacheOn, vp: vport, sceneView \}\)/);
  // The real sky factory honours the size (its NUMBERS block derives W and the texel from S).
  vm.runInThisContext(read("js/render/three/tsl-sky.js"), { filename: absSrc("js/render/three/tsl-sky.js") });
  for (const [cacheSize, want] of [[undefined, 768], [512, 512], [0, 768]]) {
    const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache: true, cacheSize });
    assert.equal(sky.cacheState().size, want);
    sky.dispose();
  }
});

// R1 (lane TLX-2): the REAL coalescing block of tlx.js (runs, attribute instancing, the sentinel), driven over
// the REAL tsl-lit material and three r186 on the fake GL, against the per-record draws it replaces.
const R1 = TLX.slice(TLX.indexOf("      let _coOn = true;"), TLX.indexOf("      function ensureStream(slot, verts) {"));
// The hunt-4 A-H1 usage knob the runs read (_coRun's ib.setUsage(_instUsage)), from tlx.js too.
// The release helper _coDrop frees each run through (#2150), verbatim.
const DROP = TLX.slice(TLX.indexOf("      const _dropQueue = [];"), TLX.indexOf("      // Caller frees are ownership boundaries"));
const H1_USAGE = TLX.slice(TLX.indexOf("      const _instUsage = THREE.StreamDrawUsage;"), TLX.indexOf("      function _instColorAttr(imesh, cap) {"));
async function r1Rig(t, ls = {}) {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
    ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
  const scene = new THREE.Scene(); scene.matrixWorldAutoUpdate = false;
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 0, 5); camera.updateMatrixWorld();
  const env = { soft: false };
  assert.match(R1, /function _coAppend\(geo, w, opts\)/, "the R1 block moved — check this test, not the code");
  assert.match(H1_USAGE, /^      const _instUsage = THREE\.StreamDrawUsage;/, "the A-H1 knob moved — check this test, not the code");
  const mk = new Function("THREE", "TSL", "scene", "renderer", "camera", "localStorage", "lit", "env", "TLXUtil", `"use strict";
    const _instRegistry = [], drawList = []; drawList.n = 0;
    const _instRootOn = false, instRoot = null, _instAdd = (m) => scene.add(m), _instRemove = (m) => scene.remove(m), _instShow = () => {};   // #3104 F3 helpers: the scene.add arm
    const unlitMat = new THREE.MeshBasicNodeMaterial(), _drawMatMode = 0, vizMat = null;
    const skipBatches = () => env.soft, drawEm = (o) => (o && o.emissive !== undefined ? o.emissive : 0);
    function setRange0(attr, count) { attr.updateRanges.length = 0; attr.updateRanges.push({ start: 0, count }); }
    function pushRec(geo, m, mat, em, al, lg, chunked, instanced) {
      const r = drawList[drawList.n] || (drawList[drawList.n] = {}); drawList.n++;
      Object.assign(r, { geo, m, mat, em, al, lg, chunked, instanced });
    }
    function resetRecs() { for (let i = 0; i < drawList.n; i++) drawList[i].instanced = null; drawList.n = 0; }
    const cache = new Map();
    const fxFor = (geo, opts) => !!(opts && opts.carFinish && geo && geo.userData.tlxFx);
    const matKeyFor = (o, chunked, instanced) => JSON.stringify(o.fade ? Object.assign({}, o, { emissive: 0, alpha: 0 }) : o) + instanced;   // the key materialFor below caches by (a fade run's two are per instance)
    let _mfN = 0;
    function materialFor(o, chunked, instanced) {
      _mfN++;
      const k = matKeyFor(o, chunked, instanced);
      if (!cache.has(k)) { const m = lit.makeMaterial(instanced ? Object.assign({ instanced: true }, o) : o); if (instanced === 2) _attrInst(m); cache.set(k, m); }
      return cache.get(k);
    }
    function buildGeometry() { return new THREE.BoxGeometry(); }
    let _warmPending = null, _presentN = 0; const _sceneRenders = 0;
    const post = { velocityOn: () => !!env.vel };   // #14446
    ${DROP}
    ${H1_USAGE}
    ${R1}
    return { prev: _coPrev, presented(n = 1) { _presentN += n; }, mfCalls: () => _mfN, warming(value) { _warmPending = value; }, flush: flushDropped, append: _coAppend, drop: _coDrop, runs: _coRuns, stat: _coStat, drawList, resetRecs, materialFor, _instRegistry,
      aiMesh: _aiMesh, aiOf: _aiOf, unlitMat, warm: _coWarm,
      show() { for (let i = 0; i < drawList.n; i++) { const r = drawList[i]; if (!r.instanced) continue;
        const b = r.instanced; b.imesh.count = b.visible; b.imesh.material = r.mat; b.imesh.userData.tlxEmissive = r.em; b.imesh.visible = true; } } };`);
  const lsObj = { getItem: (k) => (k in ls ? ls[k] : null) };
  const R = mk(THREE, TSL, scene, renderer, camera, lsObj, lit, env, latchUtil(lsObj));
  return { fg, renderer, scene, camera, R, env, lit };
}
// A wheel-like geometry and car-basis matrices: game.js basisMat is a reflection (det -1).
function r1Geo() {
  const g = new THREE.BufferGeometry();
  for (const [n, k, c] of [["position", 3, 4], ["normal", 3, 4], ["color", 3, 4], ["mat", 1, 4], ["trk", 3, 4]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * c).fill(0.5), k));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  return g;
}
function carWheel(i) {
  const W = new THREE.Matrix4().makeRotationY(0.3 * i).multiply(new THREE.Matrix4().makeScale(-1, 1, 1))
    .multiply(new THREE.Matrix4().makeRotationX(0.7 + i)).setPosition(812.25 + i * 3.1, 4.5, -1290.75 + i);
  return Float32Array.from(W.elements);
}

test("R1: N same-mesh opaque draws are ONE instanced draw; R x W per instance rebuilds W exactly; front face as per record", async (t) => {
  const { fg, renderer, scene, camera, R } = await r1Rig(t);
  const geo = r1Geo(), opts = { roughness: 0.55, metalness: 0.3, specular: 0.45, emissive: 0.12, doubleSided: true, coalesce: true };
  const mats = [0, 1, 2, 3, 4].map(carWheel);
  for (const w of mats) assert.equal(R.append(geo, w, opts), true);
  assert.equal(R.drawList.n, 1, "five draws, one record");
  const b = R.drawList[0].instanced;
  assert.equal(b.visible, 5);
  assert.ok(b.imesh.matrixWorld.determinant() < 0, "a det < 0 run carries the reflection as its matrixWorld");
  const a = b.ib.array;
  for (let i = 0; i < 5; i++) {
    const inst = new THREE.Matrix4().fromArray(a, i * 19), got = b.imesh.matrixWorld.clone().multiply(inst).elements;
    for (let k = 0; k < 16; k++) assert.equal(Math.fround(got[k]), mats[i][k], `instance ${i} element ${k}: R x (R x W) == W bit for bit`);
    assert.deepEqual([...a.subarray(i * 19 + 16, i * 19 + 19)], [1, 1, 1], "white tint");
    assert.ok(inst.determinant() > 0, "the instance itself is a proper transform");
  }
  R.show();
  const front = []; fg.gl.frontFace = (m) => front.push(m);
  fg.reset(); renderer.render(scene, camera);
  assert.equal(fg.counts.drawElementsInstanced || 0, 1, "one instanced draw");
  assert.equal(fg.counts.drawElements || 0, 0);
  const vs = fg.shaders.find((s) => /\biM0\b/.test(s) && /gl_Position/.test(s));
  assert.ok(vs, "the vertex stage reads the named instance stream");
  assert.match(vs, /inverse\(/, "normals through the true inverse-transpose (r186 transformNormal)");
  // The per-record control: the same five through plain meshes at W (what TLX drew before).
  const scene2 = new THREE.Scene(); scene2.matrixWorldAutoUpdate = false;
  const plain = R.materialFor({ roughness: 0.55, metalness: 0.3, specular: 0.45, doubleSided: true }, false, false);
  for (const w of mats) {
    const m = new THREE.Mesh(geo, plain); m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
    m.matrixWorld.fromArray(w); scene2.add(m);
  }
  const front2 = []; fg.gl.frontFace = (m) => front2.push(m);
  fg.reset(); renderer.render(scene2, camera);
  assert.equal(fg.counts.drawElements || 0, 5, "control: five per-record draws");
  assert.ok(front.length > 0 && front2.length > 0, "both renders set a front face");
  assert.equal(front[front.length - 1], front2[front2.length - 1], "the run rasterises with the per-record front face (CW for the reflected basis)");
});

test("#14446: a run carries last frame's matrices only with the velocity attachment, and never a stale one as valid", async (t) => {
  const { R, env, camera } = await r1Rig(t);
  const opts = { roughness: 0.55, doubleSided: true, coalesce: true };
  const off = r1Geo();
  R.append(off, carWheel(0), opts);
  const plain = R.drawList[0].instanced;
  assert.equal(plain.pb, null, "no velocity attachment: no second buffer to upload");
  assert.equal(plain.hist, null);
  assert.deepEqual(Object.keys(plain.imesh.geometry.attributes).filter((k) => /^iP/.test(k)), [], "no extra attribute, so no new program key");
  R.resetRecs();
  env.vel = true;
  const geo = r1Geo();
  const step = (ms, wait = 1) => {   // one present: append, resolve the history, count it
    R.resetRecs(); for (const m of ms) R.append(geo, m, opts);
    const b = R.drawList[0].instanced; R.prev(b); R.presented(wait);
    return b;
  };
  const moved = (m, along, side = 0) => {   // along: in the wheel's own plane; side: along its axle
    const o = Float32Array.from(m);
    for (let k = 0; k < 3; k++) o[12 + k] += m[8 + k] * along + m[k] * side;
    return o;
  };
  const cur = (b, i) => [...b.ib.array.subarray(i * 19, i * 19 + 12), ...b.ib.array.subarray(i * 19 + 12, i * 19 + 15)];
  const prev = (b, i) => [...b.pb.array.subarray(i * 16, i * 16 + 15)];
  // Rejected: the previous position leaves the frame by far more than VEL_MAX_PX, whatever the prototype vertex.
  const rejected = (b, i) => {
    const m = prev(b, i);
    assert.ok(m.slice(0, 12).every((x) => x === 0), "every vertex collapses to one point");
    const p = new THREE.Vector4(m[12], m[13], m[14], 1).applyMatrix4(b.imesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    assert.ok(Math.abs(p.x / p.w) > 100, `ndc x ${p.x / p.w} is off the screen by far`);
  };
  const A = [carWheel(0), carWheel(1)];
  let b = step(A);
  assert.ok(b.pb && ["iP0", "iP1", "iP2", "iP3"].every((k) => b.imesh.geometry.getAttribute(k)), "the velocity tier's run has the stream");
  assert.deepEqual(b.pb.updateRanges, [{ start: 0, count: 32 }], "only the live slots upload");
  rejected(b, 0); rejected(b, 1);   // new
  const was = [cur(b, 0), cur(b, 1)];
  const B = A.map((m) => moved(m, 1.3));
  b = step(B);
  assert.deepEqual([prev(b, 0), prev(b, 1)], was, "a moving wheel: exactly last frame's matrices");
  b = step([B[0]]); rejected(b, 0);                       // the count changed: slots may have shifted
  b = step([B[0]], 2); assert.deepEqual(prev(b, 0), cur(b, 0), "a still wheel: no motion");
  b = step([B[0]]); rejected(b, 0);                       // it sat out a present
  b = step([moved(B[0], 0, 2)]); rejected(b, 0);          // the car alongside took the slot
  b = step([moved(B[0], 8, 2)]); rejected(b, 0);          // the car ahead took it
});

test("R1: the sentinel, the fallbacks and the kill switch", async (t) => {
  const { R, env } = await r1Rig(t);
  const geo = r1Geo(), o = { roughness: 0.55, doubleSided: true, coalesce: true, emissive: 0 };
  assert.equal(R.append(geo, carWheel(0), o), true);
  assert.equal(R.append(geo, carWheel(1), Object.assign({}, o, { emissive: 0.5 })), false, "a second emissive in one run draws per record");
  assert.equal(R.append(geo, carWheel(1), Object.assign({}, o, { roughness: 0.9 })), false, "so does a second material");
  assert.equal(R.append(geo, carWheel(2), Object.assign({}, o, { alpha: 0.5 })), false, "alpha < 1 never joins");
  const pos = Float32Array.from(new THREE.Matrix4().setPosition(1, 2, 3).elements);
  assert.equal(R.append(geo, pos, o), true, "a det > 0 draw takes the other run of the same mesh");
  assert.equal(R.drawList.n, 2);
  assert.equal(R.runs.get(geo)[0].imesh.matrixWorld.determinant(), 1);
  R.resetRecs();
  assert.equal(R.append(geo, carWheel(3), o), true);
  assert.equal(R.drawList.n, 1, "after the pass reset the run re-opens at the new list's slot (A6's sentinel)");
  assert.equal(R.runs.get(geo)[1].visible, 1);
  for (let i = 1; i < 128; i++) assert.equal(R.append(geo, carWheel(i & 7), o), true);
  assert.equal(R.append(geo, carWheel(0), o), false, "past CO_CAP the rest draw per record");
  assert.equal(R.stat.fall, 3);
  env.soft = true;
  R.resetRecs();
  assert.equal(R.append(geo, carWheel(0), o), false, "software WebGPU (skipBatches) keeps the per-record path");
  const reg = R._instRegistry.length;
  R.drop(geo);
  assert.equal(R.runs.has(geo), false); assert.equal(R._instRegistry.length, reg - 2, "a freed source takes both runs");
  const off = await r1Rig(t, { "apex26.tlxCoalesce": "0" });
  assert.equal(off.R.append(geo, carWheel(0), o), false, "apex26.tlxCoalesce=0: per record");
});

test("#7420 row 9 (#7601): a live run's reused draws skip materialFor; a new key still resolves its own", async (t) => {
  const { R } = await r1Rig(t);
  const geo = r1Geo(), o = { roughness: 0.55, doubleSided: true, coalesce: true, emissive: 0 };
  for (let i = 0; i < 4; i++) assert.equal(R.append(geo, carWheel(i), o), true);
  assert.equal(R.drawList.n, 1, "four wheels, one run");
  assert.equal(R.mfCalls(), 1, "only the draw that opens the run looks the material up (base: one per wheel)");
  assert.equal(R.append(geo, carWheel(5), Object.assign({}, o, { roughness: 0.9 })), false, "a second material still falls back");
  assert.equal(R.mfCalls(), 2, "a different key pays the lookup it needs to compare");
  R.resetRecs();
  assert.equal(R.append(geo, carWheel(6), o), true);
  assert.equal(R.mfCalls(), 3, "a new pass re-opens the run through materialFor");
  assert.equal(R.drawList[0].mat, R.materialFor(o, false, 2), "the reopened record holds the cached material");
});

// #15701 member 1: a derived teammate's body is its base in every stream but colour, so both seats are one draw.
function pairGeos() {
  const base = r1Geo(), alt = r1Geo();
  alt.attributes.color.array.fill(0.25);
  const bag = { roughness: 0.3, specular: 0.8, carFinish: true, carPaint: 1, doubleSided: true, coalesce: true, pairBase: { geo: base }, pairAlt: { geo: alt } };
  return { base, alt, bag };
}
const litVs = (fg, re) => fg.shaders.find((s) => re.test(s) && /gl_Position/.test(s));
test("#15701: two teammates' bodies are one draw, each seat picks its own colours, and no vertex data is copied", async (t) => {
  globalThis.GfxQuality = { feature: (k) => k === "carSurf" }; t.after(() => { delete globalThis.GfxQuality; });   // EXTREME's car surface: it reads the car's axes
  const { fg, renderer, scene, camera, R } = await r1Rig(t);
  const { base, alt, bag } = pairGeos();
  // The alternate first: the run still sits on the base's buffers.
  assert.equal(R.append(alt, carWheel(0), bag), true); assert.equal(R.append(base, carWheel(1), bag), true);
  assert.equal(R.drawList.n, 1, "two bodies, one record");
  const b = R.drawList[0].instanced, v = b.imesh.geometry;
  assert.deepEqual([b.ib.array[16], b.ib.array[19 + 16]], [Math.fround(0.999), 1], "tint.x names the seat");
  for (const k of Object.keys(base.attributes)) assert.equal(v.attributes[k], base.attributes[k], k + ": the base's own buffer");
  assert.equal(v.index, base.index); assert.equal(v.attributes.color2, alt.attributes.color, "the teammate's own colour buffer");
  assert.ok(b.ib.array.length <= 8 * 19, "a pair holds a few instances, not CO_CAP");
  R.show(); fg.reset(); renderer.render(scene, camera);
  assert.equal(fg.counts.drawElementsInstanced, 1);
  assert.match(litVs(fg, /\bcolor2\b/), /instanceTint\.x < 1\.0/, "the vertex stage picks a stream; it never blends them");
  const pair = R.materialFor(bag, false, 2), plain = R.materialFor({ carFinish: true, carPaint: 1 }, false, false), inst = R.materialFor({ carFinish: true, carPaint: 1 }, false, 2);
  assert.equal(new Set([pair, plain, inst].map((m) => m.customProgramCacheKey())).size, 3, "a program of its own");
  assert.ok(new Set(Object.values(v.attributes).map((a) => a.data || a)).size <= 7, "7 vertex buffers: the velocity stream makes 8, WebGPU's default limit");
  // The fragment is the plain body's: it keeps the car-surface prologue the instanced one drops.
  const fsOf = (list) => list.filter((x) => !/gl_Position/.test(x)).sort((x, y) => y.length - x.length)[0];
  const fPair = fsOf(fg.shaders), fg0 = { shaders: fg.shaders.slice() };
  fg.shaders.length = 0;
  const s2 = new THREE.Scene(), one = new THREE.Mesh(r1Geo(), plain); one.frustumCulled = false; s2.add(one); renderer.render(s2, camera);
  const fPlain = fsOf(fg.shaders), dfdx = (x) => (x.match(/dFdx/g) || []).length;
  assert.ok(dfdx(fPlain) > 0); assert.equal(dfdx(fPair), dfdx(fPlain), "every derivative the plain body takes");
  // carSurf's axes are the CAR's. The run's mesh matrix is only the reflection: the car's rotation is in iM0..2.
  const unit = (x, v) => (x.match(new RegExp("normalize\\( \\( \\w+ \\* vec4\\( " + v + ", 0\\.0 \\) \\)\\.xyz \\)")) || []).index;
  const fromInst = (x) => [...x.matchAll(/(\w+) = normalize\( \( \w+ \* vec4\( (?:v_\w+|nodeVarying\d+)(?:\.xyz)?, 0\.0 \) \)\.xyz \);/g)].map((m) => m[1]);
  for (const v of ["1\\.0, 0\\.0, 0\\.0", "0\\.0, 1\\.0, 0\\.0", "0\\.0, 0\\.0, 1\\.0"]) assert.ok(unit(fPlain, v) > 0, "the plain body reads its axes from the mesh matrix");
  assert.equal(fromInst(fPlain).length, 0);
  assert.equal(new Set(fromInst(fPair)).size, 3, "a paired body reads all three from its own instance");
  const vsPair = litVs(fg0, /\bcolor2\b/);
  for (const k of [0, 1, 2]) assert.match(vsPair, new RegExp("nodeVarying\\d+ = iM" + k + "\\b"));
  assert.ok((vsPair.match(/^out /gm) || []).length <= 15, "inside the 16 inter-stage variables WebGPU grants (one is the clip position's)");
});

test("#15701: freeing either seat ends the pair run and leaves the survivor's GPU buffers alone", async (t) => {
  for (const which of ["base", "alt"]) {
    const { fg, renderer, scene, camera, R } = await r1Rig(t), p = pairGeos(), live = which === "base" ? p.alt : p.base;
    R.append(p.base, carWheel(0), p.bag); R.append(p.alt, carWheel(1), p.bag);
    R.show(); renderer.render(scene, camera);
    const has = (g) => [g.index, ...Object.values(g.attributes)].filter((a) => renderer._attributes.has(a)).length, n0 = has(live);
    assert.ok(n0 >= 1, "the survivor has buffers up");
    const gone = [], del = renderer._attributes.delete; renderer._attributes.delete = function (a) { if (this.has(a)) gone.push(a); return del.call(this, a); };
    const stream = R.runs.get(p.base)[3].ib;
    R.drop(p[which]);
    assert.equal(R.runs.size, 0, which + ": the run is gone");
    assert.equal(has(live), n0, which + ": the survivor keeps every buffer");
    assert.ok(gone.length === 1 && gone[0] === stream, which + ": the only vertex stream deleted is the run's own");
    R.resetRecs();
    assert.equal(R.append(live, carWheel(2), { roughness: 0.3, doubleSided: true, coalesce: true }), true, "the survivor still draws");
    R.show(); renderer.render(scene, camera);
    // A body drawn only in pairs: three never listed it, so TLX's own free is what gives its buffers back.
    const free = new Function("renderer", "_coDrop", `"use strict"; const meshByGeo = new Map(), meshPool = [], shadowSys = null, _ownershipFreeDepth = 0, _decalDrop = () => {};
      ${fnSource(TLX, "function releaseAttribute(attr) {")}\n${fnSource(TLX, "function releaseGeometry(geo) {")}\nreturn releaseGeometry;`)(renderer, R.drop);
    const kept = has(live);
    assert.ok(has(p[which]) >= 1, which + ": the freed seat's buffers outlive its run");
    free(p[which]);
    assert.equal(has(p[which]), 0, which + ": and its own free gives every one back");
    assert.equal(has(live), kept, which + ": never the survivor's");
  }
});

test("#15701: a new partner replaces the pair run; a finish body and a full run fall back to records", async (t) => {
  const { R } = await r1Rig(t), p = pairGeos(), next = r1Geo();
  R.append(p.base, carWheel(0), p.bag);
  const old = R.runs.get(p.base)[3], bag2 = Object.assign({}, p.bag, { pairAlt: { geo: next } });
  R.resetRecs();
  assert.equal(R.append(next, carWheel(0), bag2), true);
  assert.notEqual(R.runs.get(p.base)[3], old); assert.equal(R._instRegistry.includes(old.imesh), false);
  p.base.userData.tlxFx = true;
  assert.equal(R.append(p.base, carWheel(1), bag2), false, "an fx finish keeps its own material path");
  delete p.base.userData.tlxFx;
  for (let i = 1; i < 8; i++) assert.equal(R.append(p.base, carWheel(i), bag2), true);
  assert.equal(R.append(p.base, carWheel(0), bag2), false, "past the pair's room: per record");
});

// #15701 member 2: rings and discs blend, and each wheel has its own heat, so both ride the instance.
test("#15701: a fade run carries each instance's emissive and alpha, alpha 1 included, on the blended plain fragment", async (t) => {
  const { fg, renderer, scene, camera, R } = await r1Rig(t);
  const geo = r1Geo(), bag = { coalesce: true, fade: true, emissive: 0, roughness: 0.9, specular: 0, alpha: 1, noAlphaWrite: true };
  const heat = [[1, 1], [0.48, 0.43], [0, 0.72]];
  heat.forEach(([em, al], i) => { bag.emissive = em; bag.alpha = al; assert.equal(R.append(geo, carWheel(i), bag), true); });
  assert.equal(R.drawList.n, 1);
  const b = R.drawList[0].instanced;
  heat.forEach(([em, al], i) => assert.deepEqual([...b.ib.array.subarray(i * 19 + 16, i * 19 + 18)], [Math.fround(em), Math.fround(al)]));
  const m = R.drawList[0].mat, one = R.materialFor({ emissive: 0.5, roughness: 0.9, specular: 0, alpha: 0.5, noAlphaWrite: true }, false, false);
  for (const k of ["transparent", "depthWrite", "depthTest", "side", "blending", "blendSrc", "blendDst", "blendSrcAlpha", "blendDstAlpha"]) assert.equal(m[k], one[k], k + ": the per-record ring's");
  R.show(); fg.reset(); renderer.render(scene, camera);
  assert.equal(fg.counts.drawElementsInstanced, 1);
  assert.ok(fg.shaders.some((s) => /gl_Position/.test(s) && /instanceTint/.test(s)), "the instance feeds emissive and alpha");
});

test("R1: shared body transforms, finish fallback and warm remain bounded", async (t) => {
  const { R, renderer } = await r1Rig(t);
  const geo = r1Geo(), paint = { carFinish: true, carPaint: 1, doubleSided: true, coalesce: true };
  const w = new THREE.Matrix4().makeRotationY(0.7).multiply(new THREE.Matrix4().makeScale(-2, 0.6, 1.3));
  w.elements[4] += 0.17; // shear: exercise more than a rigid car basis
  w.setPosition(123, 4, -83);
  const model = Float32Array.from(w.elements);
  assert.equal(R.append(geo, model, paint), true);
  const run = R.drawList[0].instanced;
  const instance = new THREE.Matrix4().fromArray(run.ib.array);
  const composed = run.imesh.matrixWorld.clone().multiply(instance);
  assert.deepEqual(composed.elements.map(Math.fround), Array.from(model));
  const expectedNormal = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().fromArray(model));
  const instanceNormal = new THREE.Matrix3().getNormalMatrix(instance);
  const objectNormal = new THREE.Matrix3().getNormalMatrix(run.imesh.matrixWorld);
  for (const n of [[1, 2, 3], [-2, 1, 0.7], [0.3, -0.5, 1]]) {
    const expected = new THREE.Vector3(...n).applyMatrix3(expectedNormal).normalize();
    const actual = new THREE.Vector3(...n).applyMatrix3(instanceNormal).normalize().applyMatrix3(objectNormal).normalize();
    assert.ok(expected.distanceTo(actual) < 1e-12, "inverse-transpose composition preserves the normal direction");
  }
  geo.userData.tlxFx = true;
  assert.equal(R.append(geo, model, paint), false, "finish geometry keeps its ordinary material path");
  delete geo.userData.tlxFx;
  R.show();
  const warm = [];
  renderer.compileAsync = async (m) => warm.push({ side: m.material.side, sign: Math.sign(m.matrixWorld.determinant()), na: m.material.blending === THREE.CustomBlending });
  await R.warm();
  assert.deepEqual(warm, [{ side: THREE.DoubleSide, sign: -1, na: false }, { side: THREE.FrontSide, sign: -1, na: true },
    { side: THREE.DoubleSide, sign: -1, na: false }, { side: THREE.FrontSide, sign: -1, na: true }, { side: THREE.FrontSide, sign: -1, na: true }],
    "visible runs cannot skip the reflected paint warm; the rear-light run's pipeline is warmed too (#14441); then the pair run and the ring and disc runs (#15701)");
  assert.equal(run.imesh.visible, true, "warm never hides a submitted body");
  const probes = [...R.runs.keys()].filter(g => g !== geo);
  assert.equal(probes.length, 5);
  for (const p of probes) for (const b of R.runs.get(p)) if (b) assert.equal(b.imesh.visible, false);
  const pairs = probes.filter((p) => R.runs.get(p)[3]);
  assert.equal(pairs.length, 1); assert.notEqual(R.runs.get(pairs[0])[3].alt, pairs[0], "the pair probe has the race's vertex layout: a second geometry's colours, not its own twice");
  await R.warm();
  assert.equal(R.runs.size, 6, "re-entry reuses the warm geometry");
  warm.length = 0;
  await R.warm(true);
  assert.deepEqual(warm, [{ side: THREE.FrontSide, sign: 1, na: false }], "#14451: the garage crew's run is single-sided and not reflected");
  assert.equal(R.runs.size, 6, "on the same probe geometry");
  assert.equal(R.runs.get(probes[0])[0].imesh.visible, false, "hidden again after its warm");
  R.resetRecs();
  assert.equal(R.append(geo, model, paint), true);
  assert.equal(run.visible, 1, "new pass does not retain old instances");
  R.drop(geo);
  assert.equal(R.runs.has(geo), false);
  assert.equal(R._instRegistry.includes(run.imesh), false);
});

test("R1: the AI material is the lit instanced fragment on its own program key; tlx.js wires draw, warm, release and the capability", async (t) => {
  const { R } = await r1Rig(t);
  const ai = R.materialFor({ roughness: 0.55 }, false, 2), inst = R.materialFor({ roughness: 0.55 }, false, true);
  assert.equal(ai.colorNode, inst.colorNode, "the same shared instanced fragment graph");
  assert.equal(ai.customProgramCacheKey(), "ai-" + inst.customProgramCacheKey());
  assert.match(TLX, /draw\(mesh, model, opts\) \{\s*if \(opts && opts\.coalesce && mesh && mesh\.geo && _coAppend\(mesh\.geo, model, opts\)\) return;/);
  assert.match(fnSource(TLX, "async function warmFxPrograms() {"), /await _coWarm\(\);/);
  assert.match(fnSource(TLX, "function releaseGeometry(geo) {"), /_coDrop\(geo, !_ownershipFreeDepth\);/);
  assert.match(TLX, /get coalesce\(\) \{ return _coOn && !skipBatches\(\); \}/);
  assert.match(TLX, /\(instanced === 2 \? "\|ai" : instanced \? "\|in" : ""\)/, "the material key separates the three modes");
  assert.match(TLX, /if \(instanced === 2 && m\) _attrInst\(m\);/);
  assert.match(TLX, /if \(im\.isInstancedMesh\) im\.material = instMat;\s*else if \(mode >= 2\) im\.visible = false;\s*else im\.material = _aiOf\(unlitInstancedMat\);/,
    "a fallback rung never puts an InstancedMesh material on a run (three's instancing does not reach a plain Mesh)");
});

test("R1: car-draw.js sends only the OPAQUE wheel layers through a coalescing sibling bag, and only to a backend that asks", () => {
  // coOpt and drawPlayerWheels live in CarWheels.createRaceWheels (#9284 m3) and draw through V, car-draw's render view.
  const cd = read("js/car/car-wheels.js");
  const fn = cd.slice(cd.indexOf("    const _coSib = new WeakMap();"), cd.indexOf("    // Player wheel meshes, keyed"));
  assert.match(fn, /function coOpt\(o, per\)/, "coOpt moved — check this test, not the code");
  const mk = (gfx) => new Function("V", `"use strict"; ${fn} return coOpt;`)({ gfx });
  const o = { roughness: 0.55, emissive: 0 };
  assert.equal(mk({})(o), o, "GLX / WGX: the caller's own bag, untouched");
  const co = mk({ coalesce: true });
  const s = co(o);
  assert.notEqual(s, o); assert.equal(s.coalesce, true); assert.equal(o.coalesce, undefined, "the caller's bag is never mutated");
  o.emissive = 0.12;
  assert.equal(co(o), s, "one sibling per bag"); assert.equal(s.emissive, 0.12, "refreshed per call");
  o.doubleSided = true; assert.equal(co(o).doubleSided, true, "a field the caller adds later shows too");
  assert.deepEqual(o, { roughness: 0.55, emissive: 0.12, doubleSided: true }, "the caller's bag is never modified");
  // #15551: the refresh is a fixed list of names, so it must hold every field TLX reads off a draw's options, and the
  // sibling must OWN them: materialFor mints a material from Object.assign({ instanced: true }, o).
  assert.ok(Object.hasOwn(s, "roughness"));
  const lit = read("js/render/three/tsl-lit.js"), reads = new Set(["surfaceId"]);
  const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a > 0 && b > a, `${from} moved`); return src.slice(a, b); };
  for (const src of [cut(TLX, "      const drawEm = (o)", "      // THE KEY IS REBUILT"), cut(TLX, "      function buildMatKey(", "      // instanced: falsy"),
    cut(TLX, "      function matKeyFor(", "\n      }\n"), cut(lit, "    function makeMaterial(", "\n    }\n"),
    cut(TLX, "      function _coAppend(", "\n      }\n"), cut(TLX, "        draw(mesh, model, opts) {", "\n        },\n")])
    for (const m of src.matchAll(/\b(?:o|opts)\.(\w+)/g)) reads.add(m[1]);
  for (const own of ["chunked", "instanced", "finishX", "crowd", "coalesce", "fade", "pairBase", "pairAlt"]) reads.delete(own);   // set by materialFor, coOpt, bodyOpt or _ringRun, never by a caller
  assert.ok(reads.size >= 15, `read ${[...reads]}`);
  const bag = { carFinish: true }, sib = co(bag);   // a paint bag: clearcoat, carPaint and sparkle go by name, not through the keyed fallback
  for (const k of reads) {
    bag[k] = k === "alpha" ? 1 : k === "depthBias" ? [1, 2] : 0.25;
    assert.equal(co(bag)[k], bag[k], `coOpt does not refresh ${k}, which TLX reads`);
  }
  assert.equal(co(bag), sib);
  const plain = { roughness: 0.5, clearcoat: 0.2 }; co(plain); plain.clearcoat = 0.6;
  assert.equal(co(plain).clearcoat, 0.6, "a bag with a paint field and no carFinish still follows");
  const ring = { alpha: 0.5 };
  assert.equal(co(ring), ring, "alpha < 1 stays per record");
  const body = fnSource(cd, "    function drawPlayerWheels(c, base, dt, opt, frontsOnly, fwdOffset, wScale, bare) {");
  assert.match(body, /const wo = coOpt\(opt\);/);
  assert.match(body, /V\.gfx\.draw\(wd\.rear \? wm\.R : wm\.F, _wheelWorld, wo\);/);
  assert.match(body, /V\.gfx\.draw\(_wqMesh\[i\], _wq\[i\], wo\);/);
  assert.match(body, /V\.gfx\.draw\(compoundRing, _cq\[i\], wo\);/);
  assert.match(fnSource(cd, "    function flushRings() {"), /ro = run \? _ringRun : _ringOpts;[\s\S]*V\.gfx\.draw\(_rqMesh\[i\] \|\| getBrakeRing\(\), _rq\[i\], ro\);/, "rings and discs: the blended bag, or its run");
});

// B14 / R2 (lane TLX-2): the lit textures in three's renderGroup through vendor patch §13, on the REAL
// tsl-lit with its material arrays and lamp grid, three r186 WebGL2 over the fake GL. Plain, InstancedMesh
// and attribute-instanced (R1) programs share one fragment graph, so this is where a key without the
// binding NAME would hand one program another's sampler names.
async function b14Rig(t, sharedTex) {
  const fg = makeFakeGL();
  const progOf = new Map(), srcOf = new Map(), locs = [], unit = new Map(), bound = [];
  const gl = fg.gl;
  gl.createShader = () => ({ sh: true }); gl.createProgram = () => ({ prog: true, sh: [] });
  gl.shaderSource = (sh, src) => { srcOf.set(sh, src); fg.shaders.push(src); };
  gl.attachShader = (p, sh) => p.sh.push(sh);
  gl.getUniformLocation = (p, name) => { const loc = { p, name }; locs.push(loc); return loc; };
  gl.uniform1i = (loc, i) => { if (loc) unit.set(loc, i); };
  gl.createTexture = () => ({ tex: true }); gl.bindTexture = (target, tex) => bound.push(tex);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const f32 = (n) => new Float32Array(n);
  const dt = (data, w, h, fmt) => { const x = new THREE.DataTexture(data, w, h, fmt, THREE.FloatType); x.needsUpdate = true; return x; };
  const lampGrid = { lampTex: dt(f32(64), 4, 4, THREE.RGBAFormat), idxTex: dt(f32(80), 4, 5, THREE.RGBAFormat), gridTex: dt(f32(32), 4, 4, THREE.RGFormat), LAMPS: 4, IDXW: 4, G: 4 };
  const arr = () => { const a = new THREE.DataArrayTexture(new Uint8Array(17 * 4), 1, 1, 17); a.needsUpdate = true; return a; };
  const matMaps = { albedo: arr(), normal: arr() };
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => (k === "apex26.tlxSharedTex" && !sharedTex ? "0" : null) };
  let lit;
  try {
    lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
      ssrTag: false, envCube: null, matMaps, lampGrid, sharedUniforms: true, maxLights: 16 });
  } finally { if (prevLS === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLS; }
  const attrInst = new Function("THREE", "TSL", "localStorage", `${R1.slice(0, R1.indexOf("      function _coRun("))}; return _attrInst;`)(THREE, TSL, { getItem: () => null });
  const scene = new THREE.Scene(); scene.matrixWorldAutoUpdate = false;
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 0, 5); cam.updateMatrixWorld();
  const plain = lit.makeMaterial({ roughness: 0.55 });
  for (let i = 0; i < 20; i++) { const m = new THREE.Mesh(r1Geo(), plain); m.frustumCulled = false; scene.add(m); }
  const ig = r1Geo(); ig.setAttribute("instanceTint", new THREE.InstancedBufferAttribute(new Float32Array(3 * 2000).fill(1), 3));
  const im = new THREE.InstancedMesh(ig, lit.makeMaterial({ instanced: true }), 2000); im.count = 2; im.frustumCulled = false; scene.add(im);
  const ag = r1Geo(), ib = new THREE.InstancedInterleavedBuffer(new Float32Array(19 * 2), 19, 1);
  for (let c = 0; c < 4; c++) ag.setAttribute("iM" + c, new THREE.InterleavedBufferAttribute(ib, 4, c * 4));
  ag.setAttribute("instanceTint", new THREE.InterleavedBufferAttribute(ib, 3, 16));
  const am = new THREE.Mesh(ag, attrInst(lit.makeMaterial({ instanced: true }))); am.count = 2; am.frustumCulled = false; scene.add(am);
  let texGets = 0;
  const tg = renderer._textures.get.bind(renderer._textures);
  renderer._textures.get = (x) => { texGets++; return tg(x); };
  const frame = () => { texGets = 0; bound.length = 0; renderer.render(scene, cam); return texGets; };
  frame();
  return { fg, renderer, lit, matMaps, frame, locs, unit, srcOf, bound, progOf };
}

test("B14: the lit textures share renderGroup — walked once per render(), not per object; per-object with tlxSharedTex=0", async (t) => {
  const on = await b14Rig(t, true), off = await b14Rig(t, false);
  const a = on.frame(), b = off.frame();
  // 20 plain objects x 7 textures (bake x2, lamp grid x3, material arrays x2) + 2 instanced x 4, against one
  // walk per shared bind group per render: the plain, InstancedMesh and AI programs.
  t.diagnostic(`texture walks per render: per-object ${b}, shared ${a}`);
  assert.ok(b >= 20 * 7 + 2 * 4, `per-object: ${b} texture walks for 22 objects`);
  // (measured 154 -> 21: the shared count no longer scales with the object count)
  assert.ok(a * 5 < b && a <= 24, `shared: ${a} texture walks per render (one per bind group)`);
});

test("B14: every program's sampler units are set by names its OWN GLSL declares (the §13 key carries the binding name)", async (t) => {
  const { locs, unit, srcOf } = await b14Rig(t, true);
  const samplerNames = (p) => new Set(p.sh.flatMap((sh) => [...(srcOf.get(sh) || "").matchAll(/uniform\s+\w*sampler\w*\s+(\w+)\s*;/g)].map((m) => m[1])));
  const progs = new Set(locs.map((l) => l.p));
  assert.ok(progs.size >= 3, `three lit programs linked (${progs.size})`);
  let n = 0;
  for (const l of locs) {
    if (!unit.has(l)) continue;
    n++;
    assert.ok(samplerNames(l.p).has(l.name), `a sampler unit set for ${l.name}, which this program does not declare`);
  }
  for (const p of progs) t.diagnostic(`program: ${[...samplerNames(p)].join(" ")} | set: ${locs.filter((l) => l.p === p && unit.has(l)).map((l) => l.name + "=" + unit.get(l)).join(" ")}`);
  // plain: bake x2 + lamp grid x3 + material arrays x2; both instanced programs take no per-chunk lamps (4 each).
  assert.ok(n >= 7 + 4 + 4, `${n} sampler units set`);
});

test("B14: a texture .value swapped between render() calls is the one bound by the next render", async (t) => {
  const { lit, frame, bound, fg } = await b14Rig(t, true);
  frame();
  const before = new Set(bound);
  const next = new THREE.DataArrayTexture(new Uint8Array(17 * 4), 1, 1, 17); next.needsUpdate = true;
  lit.setMaterialMaps({ albedo: next });
  frame();
  const afterAlbedo = new Set(bound);
  const freshA = bound.filter((x) => !before.has(x));
  assert.ok(freshA.length >= 1, "the swapped albedo array is bound in the next render");
  const nextN = new THREE.DataArrayTexture(new Uint8Array(17 * 4), 1, 1, 17); nextN.needsUpdate = true;
  lit.setMaterialMaps({ normal: nextN });
  frame();
  const freshN = bound.filter((x) => !afterAlbedo.has(x));
  assert.ok(freshN.length >= 1, "the swapped normal array is bound in the next render");
  assert.ok(fg.counts.texImage3D || fg.counts.texStorage3D || fg.counts.texSubImage3D, "and uploaded");
});

test("B14: tsl-lit groups the shadow, bake, lamp-grid, material-array and env-cube base nodes; the vendor key and clone pins", () => {
  const src = read("js/render/three/tsl-lit.js");
  assert.match(src, /function texGroup\(n\) \{ if \(n\) n\.setUpdateMatrix\(false\); return SHARED_TEX && n \? n\.setGroup\(renderGroup\) : n; \}/);
  assert.match(src, /const SHARED_TEX = !\(ctx && ctx\.sharedUniforms === false\) && /, "rides SHARED_UNIFORMS' ctx switch");
  for (const re of [/const shadowMapNode = \(tex\) => texGroup\(/, /const envCubeNode = ENV_CUBE \? texGroup\(/, /const BAKE_NODE = texGroup\(/,
    /const BAKE_IDX_NODE = texGroup\(/, /const matAlbedoNode = [^\n]*texGroup\(/, /const matNormalNode = [^\n]*texGroup\(/])
    assert.match(src, re);
  assert.doesNotMatch(src, /textureLoad\(LGRID\./, "the lamp-grid taps are clones of the grouped base nodes");
  const ids = THREE_PATCH_IDS();
  assert.ok(ids.includes(13));
});
function THREE_PATCH_IDS() { return JSON.parse(read("vendor/three-0.187.0/MANIFEST.json")).patches; }

test("#14462: a lit draw never rebuilds a texture's uv matrix (shadow, PCSS blocker, lamp grid, bake, material arrays)", async (t) => {
  const fg = makeFakeGL(), bound = new Set();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  t.after(() => renderer.dispose());
  const dt = (n, fmt) => { const x = new THREE.DataTexture(new Float32Array(n), 4, 4, fmt, THREE.FloatType); x.needsUpdate = true; return x; };
  const arr = () => { const a = new THREE.DataArrayTexture(new Uint8Array(14 * 4), 1, 1, 14); a.needsUpdate = true; return a; };
  const depth = () => { const d = new THREE.DepthTexture(4, 4); d.compareFunction = THREE.LessEqualCompare; return d; };
  const named = { sun: depth(), blocker: dt(64, THREE.RGBAFormat), lamp: dt(64, THREE.RGBAFormat), idx: dt(64, THREE.RGBAFormat),
    grid: dt(32, THREE.RGFormat), albedo: arr(), normal: arr() };
  const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), ssrTag: false, envCube: null,
    matMaps: { albedo: named.albedo, normal: named.normal }, sharedUniforms: true, maxLights: 16,
    lampGrid: { lampTex: named.lamp, idxTex: named.idx, gridTex: named.grid, LAMPS: 4, IDXW: 4, G: 4 },
    shadow: { S: { enabled: true, carEnabled: false, lampEnabled: false, lampArmed: false, lampIdx: -1, pcssEnabled: true,
      lightVP: new Float32Array(16), carLightVP: new Float32Array(16), lampLightVP: new Float32Array(16) },
      sunTex: named.sun, blockerTex: named.blocker, blockerSize: 4, lampTex: null, sunSize: 4, lampSize: 4 } });
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  for (const m of [lit.makeMaterial({}), lit.makeMaterial({ chunked: true })])
    for (let i = 0; i < 4; i++) { const mesh = new THREE.Mesh(r1Geo(), m); mesh.frustumCulled = false; scene.add(mesh); }
  const get = renderer._textures.get.bind(renderer._textures);
  renderer._textures.get = (x) => { bound.add(x); return get(x); };
  const calls = new Map(), orig = THREE.Texture.prototype.updateMatrix;
  THREE.Texture.prototype.updateMatrix = function () { calls.set(this, (calls.get(this) || 0) + 1); return orig.call(this); };
  try { for (let i = 0; i < 3; i++) renderer.render(scene, cam); } finally { THREE.Texture.prototype.updateMatrix = orig; }
  for (const [k, tex] of Object.entries(named)) assert.ok(bound.has(tex), `${k} is bound by the lit draws`);
  assert.deepEqual(Object.entries(named).filter(([, tex]) => calls.has(tex)).map(([k, tex]) => `${k} x${calls.get(tex)}`), []);
  assert.equal([...calls.values()].reduce((a, b) => a + b, 0), 0, "nor for the bake pair the factory owns");
});

// R8 / A2 (lane TLX-2): the prop batches as attribute-instanced plain Meshes (tlx.js _aiMesh), on the REAL
// R1 instance step and lit material, three r186 WebGL2 over the fake GL.
test("A2: two batches on their own geometry each draw their own instance stream at their real count", async (t) => {
  const { fg, renderer, scene, camera, R } = await r1Rig(t);
  const mat = R.materialFor({ roughness: 0.6 }, false, 2);
  const mk = (n) => {
    const g = r1Geo(), m = R.aiMesh(g, mat, n);
    g.setAttribute("instanceTint", new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3));   // _instColorAttr's shape
    const im = m.instanceMatrix;
    assert.equal(im.count, n, "instanceMatrix.count is the instance count (the cap the readers size by)");
    assert.equal(im.array.length, n * 16, "no pad past the UBO limit");
    for (let i = 0; i < n; i++) im.array.set(carWheel(i), i * 16);
    im.updateRanges.push({ start: 0, count: n * 16 }); im.needsUpdate = true;
    m.setUsageOk = typeof im.setUsage === "function";
    m.frustumCulled = false; scene.add(m);
    return m;
  };
  const a = mk(2), b = mk(3);
  assert.ok(a.setUsageOk && !a.isInstancedMesh, "a plain Mesh with the InstancedBufferAttribute surface");
  fg.reset(); renderer.render(scene, camera);
  assert.equal(fg.counts.drawElementsInstanced || 0, 2, "one instanced draw per batch");
  for (const m of [a, b]) assert.ok(renderer.backend.get(m.instanceMatrix).bufferGPU, "each batch's OWN stream reached the GPU (attributes are read by name per geometry)");
  assert.notEqual(renderer.backend.get(a.instanceMatrix).bufferGPU, renderer.backend.get(b.instanceMatrix).bufferGPU);
});

test("A2: under tlx.js's own node-builder key, N attribute batches build ONE node graph; N padded InstancedMeshes build N", async (t) => {
  const at = TLX.indexOf("        renderer._nodes.getForRenderCacheKey = function (ro) {");
  const end = TLX.indexOf("\n        };\n", at);
  assert.ok(at > 0 && end > at, "the key override moved — check this test, not the code");
  const install = new Function("renderer", "attachKey", TLX.slice(at, end + "\n        };".length));
  const builds = async (kind) => {
    const { fg, renderer, scene, camera, R } = await r1Rig(t);
    install(renderer, () => "1");
    const cnb = renderer.backend.createNodeBuilder.bind(renderer.backend);
    let n = 0; renderer.backend.createNodeBuilder = (...a) => { n++; return cnb(...a); };
    const mat = kind === "ai" ? R.materialFor({ roughness: 0.6 }, false, 2) : R.materialFor({ roughness: 0.6 }, false, true);
    for (let i = 0; i < 5; i++) {
      const g = r1Geo(), k = 3 + i;
      g.setAttribute("instanceTint", new THREE.InstancedBufferAttribute(new Float32Array(k * 3).fill(1), 3));
      const m = kind === "ai" ? R.aiMesh(g, mat, k) : new THREE.InstancedMesh(g, mat, 2000);
      m.count = k; m.frustumCulled = false; scene.add(m);
    }
    fg.reset(); renderer.render(scene, camera);
    assert.equal(fg.counts.drawElementsInstanced || 0, 5);
    return n;
  };
  const ai = await builds("ai"), im = await builds("im");
  t.diagnostic(`node builds for 5 batches: attribute ${ai}, padded InstancedMesh ${im}`);
  assert.ok(im >= ai + 4, `padded InstancedMesh: one build per batch (${im} vs ${ai})`);
});

test("A2: the fallback / viz rungs get an instance-step copy that keeps the rung's program key", async (t) => {
  const { fg, renderer, scene, camera, R } = await r1Rig(t);
  const u = new THREE.MeshBasicNodeMaterial();
  u.colorNode = TSL.attribute("color", "vec3").mul(TSL.attribute("instanceTint", "vec3"));
  u.lights = false; u.customProgramCacheKey = () => "tlx-unlit-instanced";
  const ai = R.aiOf(u);
  assert.equal(R.aiOf(u), ai, "one copy per rung");
  assert.notEqual(ai, u, "the InstancedMesh rung itself is untouched");
  assert.equal(ai.customProgramCacheKey(), "ai-tlx-unlit-instanced");
  const g = r1Geo(); g.setAttribute("instanceTint", new THREE.InstancedBufferAttribute(new Float32Array(6).fill(1), 3));
  const m = R.aiMesh(g, ai, 2); m.frustumCulled = false; scene.add(m);
  fg.reset(); renderer.render(scene, camera);
  assert.ok(fg.shaders.some((s) => /\biM0\b/.test(s) && /gl_Position/.test(s)), "the unlit copy compiles the instance step");
});

test("A2: tlx.js builds batches, mirror views and their materials on the attribute path; no batch or caster is an InstancedMesh", () => {
  const cib = fnSource(TLX, "      function createInstancedBatch(data, matrices, colors, opts) {");
  assert.match(cib, /const imesh = _aiMesh\(geo, unlitMat, n\);/, "no UBO pad: the real count");
  assert.doesNotMatch(cib.slice(0, cib.indexOf("function cellDroppedHead(")), /new THREE\.InstancedMesh\(|uboInstCap/);
  assert.match(fnSource(TLX, "      function drawInstanced(batch, opts) {"), /materialFor\(opts, false, 2, false, /);
  const mir = fnSource(TLX, "      function _mirOf(batch) {");
  assert.match(mir, /k !== "instanceTint" && !_AI_ATTR\.test\(k\)/, "the mirror view takes its own stream, never the main one's");
  assert.match(mir, /const im = _aiMesh\(g, main\.material \|\| unlitMat, main\.instanceMatrix\.count\);/);
  assert.match(fnSource(TLX, "      function fallbackMat(instanced) {"), /if \(instanced === 2\) return _drawMatMode >= 2 \? null : _aiOf\(unlitInstancedMat\);/);
  assert.match(TLX, /if \(vizMat\) return instanced === 2 \? _aiOf\(vizMat\) : vizMat;/);
  // The node-builder key keeps "I" + id for a real InstancedMesh only, so every A2 batch shares one state.
  assert.match(TLX, /const inst = ro\.object && ro\.object\.isInstancedMesh\s*\? "I" \+ ro\.object\.id : "M";/);
  const sh = read("js/render/three/tlx-shadow.js");
  assert.match(sh, /if \(k !== "instanceTint" && !\/\^iM\[0-3\]\$\/\.test\(k\)\) g\.setAttribute\(k, src\.attributes\[k\]\);/, "casterGeo drops the lit stream");
  assert.match(sh, /m = attrCaster\(casterGeo\(batch\.geo\), Math\.max\(1, batch\.instances \| 0\)\);/, "the caster is attribute-instanced too (A-H4)");
  assert.match(sh, /batch\.imesh && batch\.imesh\.instanceMatrix[\s\S]{0,200}batch\.imesh\.instanceMatrix\.array/, "its copy reads the batch's instanceMatrix alias");
});


test("R1: owned run retirement uses the real warm-aware wrapper queue and preserves source geometry", async (t) => {
  const { R, scene } = await r1Rig(t);
  const geo=r1Geo();let sourceDisposals=0;geo.addEventListener("dispose",()=>{sourceDisposals++;});
  assert.equal(R.append(geo,carWheel(0),{roughness:0.55,doubleSided:true,coalesce:true,emissive:0}),true);
  const views=R.runs.get(geo).filter(Boolean).map(b=>({mesh:b.imesh,geometry:b.imesh.geometry,objects:0,geometries:0}));
  for(const v of views){v.mesh.addEventListener("dispose",()=>{v.objects++;});v.geometry.addEventListener("dispose",()=>{v.geometries++;});}
  R.warming(true);R.drop(geo);R.flush();
  assert.equal(R.runs.has(geo),false);assert.equal(R._instRegistry.length,0);
  for(const v of views){assert.equal(v.mesh.parent,null);assert.equal(v.mesh.geometry,v.geometry);assert.equal(v.objects,0);assert.equal(v.geometries,0);}
  R.warming(false);R.flush();R.flush();R.drop(geo);
  for(const v of views){assert.equal(v.objects,1);assert.equal(v.geometries,1);assert.equal(v.mesh.geometry,null);assert.equal(v.mesh.material,null);}
  assert.equal(sourceDisposals,0,"the source geometry is borrowed; only each owned run view retires");
});

test("shared bind groups: last-owner eviction, context isolation and robust keys", async (t) => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  t.after(() => renderer.dispose());
  const manager = renderer._bindings;
  const uniforms = (...ids) => [{ isNodeUniformsGroup: true, uniforms: ids.map(id => ({ nodeUniform: { node: { id } } })) }];
  // r187: getSharedBindGroup(bindGroup, renderContext) takes the builder's BindGroup (name + bindings).
  const shared = (bindings) => manager.getSharedBindGroup({ name: "render", bindings });
  assert.notEqual(shared(uniforms(1, 23)), shared(uniforms(12, 3)), "uniform IDs have delimiters");
  assert.notEqual(shared([{nodeUniform: {id: 123}}]), shared(uniforms(123)), "standalone uniforms have their own prefix");
  const tex = name => [{ isSampler: true, isSampledTexture: true, texture: null, textureNode: {id: 7}, name, release() {} }];
  assert.notEqual(shared(tex("a")), shared(tex("b")), "sampler names distinguish program layouts without nodeUniform");
  assert.notEqual(shared(tex("a")), shared([{ ...tex("a")[0], isSampler: false }]), "texture and sampler keys differ");
  const binding = tex("lifecycle");
  binding[0].texture = new THREE.Texture();
  const group = shared(binding);
  const context = renderer;
  let creates = 0, destroys = 0, releases = 0;
  binding[0].release = () => { releases++; };
  const oldCreate = renderer.backend.createBindings, oldDelete = renderer.backend.deleteBindGroupData;
  renderer.backend.createBindings = () => { creates++; };
  renderer.backend.deleteBindGroupData = () => { destroys++; };
  t.after(() => { renderer.backend.createBindings = oldCreate; renderer.backend.deleteBindGroupData = oldDelete; });
  manager._createBindings([group]); manager._createBindings([group]);
  assert.equal(manager.get(group).usedTimes, 2);
  binding[0].texture = null; // texture disposal may clear this before its group retires
  manager._destroyBindings([group]);
  assert.equal(shared(tex("lifecycle")), group, "first owner leaves shared group usable");
  assert.equal(destroys, 0); assert.equal(releases, 0);
  const key = manager.get(group).cacheKey;
  manager._destroyBindings([group]);
  assert.equal(manager._sharedBindGroups.get(context).has(key), false, "null texture cannot prevent eviction");
  assert.equal(manager.has(group), false);
  assert.equal(creates, 1); assert.equal(destroys, 1); assert.equal(releases, 1);
  const fresh = shared(tex("lifecycle"));
  assert.notEqual(fresh, group, "same key creates fresh bindings after last release");
  renderer._currentRenderContext = {};
  const renderBinding = tex("lifecycle");
  renderBinding[0].texture = new THREE.Texture();
  const renderGroup = shared(renderBinding);
  assert.notEqual(renderGroup, fresh, "render and compute fallback contexts are isolated");
  manager._createBindings([renderGroup]); renderBinding[0].texture = null; manager._destroyBindings([renderGroup]);
  assert.equal(manager._sharedBindGroups.get(renderer._currentRenderContext).size, 0);
  renderer._currentRenderContext = null;
  assert.equal(shared(tex("lifecycle")), fresh);
  let uboCreates = 0, uboDestroys = 0, uboReleases = 0;
  const oldUboCreate = renderer.backend.createUniformBuffer, oldUboDestroy = renderer.backend.destroyUniformBuffer;
  renderer.backend.createUniformBuffer = () => { uboCreates++; };
  renderer.backend.destroyUniformBuffer = () => { uboDestroys++; };
  t.after(() => { renderer.backend.createUniformBuffer = oldUboCreate; renderer.backend.destroyUniformBuffer = oldUboDestroy; });
  const uboCount = renderer.info.memory.uniformBuffers;
  const ubo = shared([{isUniformBuffer: true, nodeUniform: {id: 999}, byteLength: 16, release() { uboReleases++; }}]);
  manager._createBindings([ubo]); manager._createBindings([ubo]);
  assert.equal(renderer.info.memory.uniformBuffers, uboCount + 1);
  manager._destroyBindings([ubo]);
  assert.equal(uboDestroys, 0);
  manager._destroyBindings([ubo]);
  assert.deepEqual([uboCreates, uboDestroys, uboReleases], [1, 1, 1]);
  assert.equal(renderer.info.memory.uniformBuffers, uboCount);
  const builder = new THREE.GLSLNodeBuilder(null, {});
  const unshared = [{groupNode: {shared: false}}];
  assert.notEqual(builder._getBindGroup("object", unshared), builder._getBindGroup("object", unshared));
  const eligible = [{groupNode: {shared: true}}];
  assert.notEqual(builder._getBindGroup("render", eligible), builder._getBindGroup("render", eligible), "lightweight renderer fallback is uncached");
});

test("memState reports the renderer's primitive resource counts and byte sizes", () => {
  const DBG = read("js/render/three/tlx-debug.js");   // __tlx.memState lives in tlx-debug.js (#6821): outer names read through S
  const start = DBG.indexOf("const inf = S.renderer && S.renderer.info;", DBG.indexOf("memState()"));
  const end = DBG.indexOf("if (inf.render)", start);
  assert.ok(start >= 0 && end > start);
  const report3 = new Function("S", "o", DBG.slice(start, end) + "} return o;");
  const report = (renderer, o) => report3({ renderer }, o);
  const memory = { programs: 7, textures: 3, texturesSize: 4097, attributes: 9, attributesSize: 17,
    uniformBuffers: 2, uniformBuffersSize: 1024, total: 5138, unusedObject: {} };
  const result = report({info: {memory, programs: new Array(99)}}, {});
  assert.equal(result.progs, 7);
  assert.equal(result.resources.texturesSize, 4097, "bytes stay exact, without KB rounding");
  assert.equal(result.resources.attributes, 9);
  assert.equal(result.resources.total, 5138);
  assert.equal(result.resources.uniformBuffersSize, 1024);
  assert.equal("unusedObject" in result.resources, false);
  assert.equal("readbackBuffers" in result.resources, false, "missing telemetry is absent, rather than a fabricated zero");
  assert.equal(report({info: {}}, {}).progs, null);
});

test("carFinish rides the material's packB.w and its cache key (finish 60-85 block on car paint only)", async () => {
  // garage-perf-2026-10-20 finding 2: the per-draw uniform that gates the finish AA inputs + tint switch.
  const { lit } = await litGLSL();
  assert.equal(lit.makeMaterial({ carPaint: 1, carFinish: true }).userData.tlxPackB.w, 1, "a car-paint material sets packB.w");
  assert.equal(lit.makeMaterial({ carPaint: 1 }).userData.tlxPackB.w, 0, "anything else leaves it 0");
  const key = vm.runInNewContext("(" + fnSource(TLX, "function buildMatKey(") + ")", {});
  assert.notEqual(key({ carPaint: 1, carFinish: true }, false, 2), key({ carPaint: 1 }, false, 2),
    "matCache never hands a car-paint draw a material minted without the flag");
});

test("R1: production body coalescing selects only distant procedural shared rivals", () => {
  const source = gameSource();
  const start = source.indexOf('    const sharedBody = FieldLod.on && !c.isPlayer && _lod >= 2;');
  assert.ok(start >= 0);
  const end = source.indexOf('      if (_lod < 2) queueCarDecals', start);
  const submit = new Function('FieldLod', 'c', '_lod', 'carDraw', 'playerBodyMesh', 'teamBodyMesh', 'gfx', 'tmpMat', 'paint',
    `const _lodD2 = 100000, fovY = 1; ${source.slice(start, end)} }`);
  const paint = {}, coPaint = { coalesce: true }, matrix = new Float32Array(16);
  for (const [on, player, lod, glb, expected] of [[true, false, 2, false, 'shared'], [true, false, 3, false, 'shared'],
    [true, true, 2, false, 'player'], [true, false, 1, false, 'team'], [false, false, 2, false, 'team'], [true, false, 2, true, null]]) {
    const calls = [];
    submit({ on, farBody: () => true }, { isPlayer: player }, lod,
      { modelBuf: glb, sharedRivalBodyMesh: () => 'shared', coOpt: o => { assert.equal(o, paint); return coPaint; }, bodyOpt: (body, o) => { assert.equal(body, 'team' === body ? 'team' : 'player'); return o; } },
      () => 'player', () => 'team', { draw: (...args) => calls.push(args) }, matrix, paint);
    assert.deepEqual(calls, expected ? [[expected, matrix, expected === 'shared' ? coPaint : paint]] : []);
  }
});

test("#3115 F8/F9: the per-frame sky update/derive and lit updateFrame mint no closure or array per call", () => {
  const body = (src, head) => {
    const i = src.indexOf(head);
    assert.ok(i >= 0, head);
    let d = 0, j = src.indexOf("{", i);
    for (let k = j; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}" && --d === 0) return src.slice(j, k + 1); }
    throw new Error("unbalanced " + head);
  };
  const sky = read("js/render/three/tsl-sky.js"), lit = read("js/render/three/tsl-lit.js");
  for (const [src, head] of [[sky, "function derive()"], [sky, "function update(sky)"], [lit, "function updateFrame(frame, mirror)"]])
    assert.doesNotMatch(body(src, head), /=>/, head + " defines an arrow closure per call");
  // updateFrame's `|| [..]` defaults only mint when a frame field is absent; the sky path has none at all.
  for (const head of ["function derive()", "function update(sky)"])
    assert.doesNotMatch(body(sky, head), /(?:=|\|\|)\s*\[\s*[-\d]/, head + " mints a literal array per call");
});

// Perf hunt 6 (TLX-L1, cars F3/F4): exact-zero gates as REAL control flow in the compiled lit fragment, each body
// free of derivatives and implicit-LOD samples (WebKit rejects them in non-uniform flow). Bit-identity is by
// construction (weight 0 / multiplier 0); pixels still need gfx-probe + gpu-census.yml.
for (const language of ["WGSL", "GLSL"]) test(`hunt 6: sun-disc and weave gates wrap their work in ${language}`, async () => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow: null,
      ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
    const g = new THREE.BufferGeometry();
    for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
      g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
    const B = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const b = new B(new THREE.Mesh(g, lit.makeMaterial({ clearcoat: 0.8, carPaint: 1 })), renderer);
    b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
    const lines = b.fragmentShader.split("\n"), stacks = [], stack = [];
    for (const [i, l] of lines.entries()) {   // the enclosing block headers of every line
      for (const _ of l.match(/\}/g) || []) stack.pop();
      stacks.push(stack.slice());
      for (const _ of l.match(/\{/g) || []) stack.push(i);
    }
    const at = (re) => { const i = lines.findIndex(l => re.test(l)); assert.ok(i >= 0, `${language}: ${re}`); return i; };
    const gate = (i, re) => {
      const h = stacks[i].find(j => re.test(lines[j]));
      assert.ok(h !== undefined, `${language}: ${lines[i].trim().slice(0, 90)} sits under ${re}`);
      return h;
    };
    const clean = (h) => {
      const body = lines.filter((_, k) => stacks[k].includes(h));
      assert.ok(body.length > 0, `${language}: ${lines[h].trim()} has a body`);
      const deriv = /\b(?:dpdx|dpdy|fwidth|dFdx|dFdy|textureSample|texture)\s*\(/;
      assert.deepEqual(body.filter(l => deriv.test(l)), [], `${language}: derivative inside ${lines[h].trim()}`);
    };
    // L1: the painted pit lane is gone (#15586), so its blue and tarmac colours reach no program; the white paint stays.
    for (const c of ["0.1, 0.36, 0.86", "0.15, 0.16, 0.19"])
      assert.equal(lines.findIndex(l => l.includes(`( ${c} )`)), -1, `${language}: painted-lane colour ${c}`);
    at(/vec3(?:<f32>)?\( 0\.95, 0\.95, 0\.97 \)/);
    // F4: the clearcoat sun disc runs only when its uniform multiplier is non-zero.
    const discI = at(/pow\( max\( dot\(.*32\.0 \)/);
    const glRe = /^\s*if \( \( ([\w.]+) != 0\.0 \) \)\s*\{?$/;
    const glH = gate(discI, glRe), glint = lines[glH].match(glRe)[1];
    assert.equal(lines.findIndex(l => l.trim().startsWith(`${glint} =`)), -1, "the disc gate reads a uniform (uniform control flow)");
    assert.ok(lines[discI].includes(glint), "the gate is the disc's own multiplier");
    clean(glH);
    // F3: the carbon weave's sin/cos run only where its distance fade is above 0.
    const fadeRe = /^\s*if \( \( (nodeVar\d+) > 0\.0 \) \)/;
    const wvH = gate(at(/190\.0/), fadeRe), fade = lines[wvH].match(fadeRe)[1];
    at(new RegExp(`${fade} = clamp\\( \\( 1\\.0 - \\( \\( \\w+ - 10\\.0 \\) / 10\\.0`));   // the weave gate is wvFade
    clean(wvH);
  } finally { renderer.dispose(); }
});

// GPU hunt 3 (#4272 item 5): the hunt-1 exact-zero gates as REAL control flow in every backend's compiled shader.
//   S1  cloudShadow's FBM runs only where the sun-shadow factor it multiplies is > 0 (0 * x == 0, x >= 0).
//   S2  the car-map taps run only where the static PCF result is > 0 (min(0, csh) == 0, csh >= 0).
//   P5-3 the lens-dirt fetch runs only when its value is read: bloom on (else bloomSample == 0), or the flare
//        branch can run (uniform flareStr > 0 and sunUV on screen).
// `headersAt` returns the block headers enclosing a source offset (comments blanked), so a single-line `if (..) { }`
// counts too. Pixels still need the parent's Dawn run, gfx-probe and gpu-census.yml.
function headersAt(src, idx) {
  const s = src.replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length)), stack = [];
  let start = 0;
  for (let i = 0; i < idx; i++) {
    const ch = s[i];
    if (ch === "{") { stack.push(s.slice(start, i).trim()); start = i + 1; }
    else if (ch === "}") { stack.pop(); start = i + 1; }
    else if (ch === ";") start = i + 1;
  }
  return stack;
}
const sitesOf = (src, re) => [...src.matchAll(new RegExp(re.source, "g"))].map((m) => m.index);
function assertGated(label, src, re, headerRe, n) {
  const at = sitesOf(src, re);
  assert.equal(at.length, n, `${label}: ${n} ${re} sites`);
  for (const i of at) assert.ok(headersAt(src, i).some((h) => headerRe.test(h)), `${label}: ${re} at ${i} sits under ${headerRe}`);
}

test("GPU hunt 3: GLX and WGX gate cloudShadow, the car taps and the lens-dirt fetch on their exact-zero factor", async () => {
  const { extractGlsl, extractWgsl } = await import("../../tools/check/shader-validate.mjs");
  const src = Object.fromEntries([...extractGlsl(), ...extractWgsl()].map((s) => [s.id, s.source]));
  const lit = (id, call, car) => {
    assertGated(id, src[id], call, /^if \(shadow > 0\.0\)$/, 1);
    assertGated(id, src[id], car, /^if \((?:uCarShadowOn|F\.params6\.y) > 0\.5 && sh > 0\.0\)$/, 4);
  };
  lit("LIT_FS", /cloudShadow\(vWorldPos\)/, /texture\(uCarShadowMap,/);
  lit("WGSLChunks.LIT", /cloudShadow\(in\.wpos\)/, /textureSampleCompareLevel\(carShadowTex,/);
  assertGated("COMPOSITE_FS", src.COMPOSITE_FS, /texture\(uDirt,/,
    /^if \(uLensDirt > 0\.001 && \(uBloomAmt > 0\.001 \|\| \(uFlareStr > 0\.0 && uSunUV\.x >= 0\.0/, 1);
  assertGated("WGSLPost.COMPOSITE", src["WGSLPost.COMPOSITE"], /textureSampleLevel\(dirtTex,/,
    /^if \(lensDirt > 0\.001 && \(bloomAmt > 0\.001 \|\| \(flareStr > 0\.0 && sunUV\.x >= 0\.0/, 1);
});

for (const language of ["WGSL", "GLSL"]) test(`GPU hunt 3: TLX gates cloudShadow and the car taps on their exact-zero factor in ${language}`, async () => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const dt = () => { const t = new THREE.DepthTexture(4, 4); t.compareFunction = THREE.LessEqualCompare; return t; };
    const shadow = { S: { enabled: true, carEnabled: true, lampEnabled: false }, sunTex: dt(), carTex: dt(), sunSize: 4, carSize: 4 };
    const lit = globalThis.TLXShaders.lit(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), shadow,
      ssrTag: false, envCube: null, matMaps: null, lampGrid: null, sharedUniforms: true, maxLights: 16 });
    const g = new THREE.BufferGeometry();
    for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
      g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
    const B = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const b = new B(new THREE.Mesh(g, lit.makeMaterial({ clearcoat: 0.8, carPaint: 1 })), renderer);
    b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
    const src = b.fragmentShader;
    // S1: the cloud deck projection (* 0.0052) sits under `if (V > 0.0)` where V is the factor the cloud term multiplies.
    const gatedBy = (v) => new RegExp(`${v} = \\( ${v} \\* \\( 1\\.0 - `).test(src);
    assertGated(`${language} S1`, src, /vec2(?:<f32>)?\( 0\.0052 \)/, {
      test: (h) => { const m = h.match(/^if \( \( (nodeVar\d+) > 0\.0 \) \)$/); return !!m && gatedBy(m[1]); } }, 1);
    // S2: the 4 car taps (the 4-tap compare sampler; the sun map has 8) sit under `carShadowOn > 0.5 && sh > 0.0`,
    // sh being the static map's 8-tap mean.
    const tapRe = language === "WGSL" ? /textureSampleCompare\( (\w+),/g : /texture\( (\w+), vec3\(/g;
    const taps = {};
    for (const m of src.matchAll(tapRe)) (taps[m[1]] = taps[m[1]] || []).push(m.index);
    assert.deepEqual(Object.values(taps).map((a) => a.length).sort(), [4, 8], `${language}: one sun (8) and one car (4) compare sampler`);
    const shRe = /^if \( \( \( [\w.]+ > 0\.5 \) && \( (nodeVar\d+) > 0\.0 \) \) \)$/;
    const isSh = (h) => { const m = h.match(shRe); return !!m && new RegExp(`${m[1]} = \\( nodeVar\\d+ \\* 0\\.125 \\)`).test(src); };
    for (const i of Object.values(taps).find((a) => a.length === 4))
      assert.ok(headersAt(src, i).some(isSh), `${language}: car tap at ${i} sits under the static-sh gate`);
  } finally { renderer.dispose(); }
});

test("GPU hunt 3 (TLX-P5-3): the TLX composite fetches lens dirt only under lensDirt && (bloom || on-screen flare)", async () => {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const post = globalThis.TLXShaders.postChain(THREE, TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true, chunks: globalThis.TLXShaders.chunks(THREE, TSL),
    shadow: null, viz: null, ssrTag: false, softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0 });
  try {
    post.resize(320, 180);
    const I = new THREE.Matrix4().toArray(), n0 = fg.shaders.length;
    await post.warm({ reflect: 0, carReflect: 0, bloom: 0.5, ssao: 0.5, godray: 0, exposure: 1 },
      { proj: I, invProj: I, invVP: I, viewProj: I, time: 0, sunVS: [0, 0, -1] });
    const gateRe = /^if \( \( \( [\w.]+ > 0\.001 \) && \( \( [\w.]+ > 0\.001 \) \|\| \( \( \( \( \( [\w.]+ > 0\.0 \) && \( ([\w.]+)\.x >= 0\.0 \)/;
    const comps = fg.shaders.slice(n0).filter((s) => sitesOf(s, /vec3\( 2\.2 \)/).length);
    assert.equal(comps.length, 1, "one composite carries the dirt veil");
    const src = comps[0];
    const veil = sitesOf(src, /vec3\( 2\.2 \)/);
    assert.equal(veil.length, 1, "one veil add");
    const H = headersAt(src, veil[0]).find((h) => gateRe.test(h));
    assert.ok(H, "the veil add sits under lensDirt > 0.001 && (bloomAmt > 0.001 || flareStr > 0 && sunUV on screen)");
    // The fetch feeding the veil sits in that same block: the one texture() whose sampler is read nowhere else.
    const taps = [...src.matchAll(/texture\( (\w+),/g)];
    const dirt = taps.filter((m) => headersAt(src, m.index).includes(H));
    assert.equal(dirt.length, 1, "exactly one fetch under the dirt gate");
    assert.equal(taps.filter((m) => m[1] === dirt[0][1]).length, 1, "the dirt sampler is fetched nowhere else (no ungated twin)");
  } finally { post.dispose(); renderer.dispose(); }
});

// #5699 row 8: smoothstep(edge0, edge1, x) with edge0 > edge1 is UNDEFINED in GLSL ES 3.00 (TLX's WebGL2 leg). Every
// descending call goes through smoothstepDown(hi, lo, x) = smoothstep(lo, hi, x).oneMinus(); this scan refuses a raw
// builtin call whose second edge is a literal below its first (a literal pair, or any edge falling to 0.0).
test("TSL: no raw smoothstep with a descending literal edge pair (#5699 row 8)", () => {
  const num = (a) => { const m = /^\s*(?:float\()?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/.exec(a); return m ? Number(m[1]) : null; };
  const bad = [];
  for (const rel of ["js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js", "js/render/three/tsl-sky.js", "js/render/three/tsl-fx.js", "js/render/three/tsl-surface.js"]) {
    const src = read(rel).split("\n");
    src.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "");
      for (const m of code.matchAll(/(?<![\w.])smoothstep\(/g)) {
        // the first two top-level arguments
        let depth = 0, j = m.index + m[0].length, cur = "", args = [];
        for (; j < code.length && args.length < 2; j++) {
          const ch = code[j];
          if (ch === "(") depth++;
          if (ch === ")") { if (depth === 0) break; depth--; }
          if (ch === "," && depth === 0) { args.push(cur); cur = ""; } else cur += ch;
        }
        if (args.length < 2) continue;
        const a = num(args[0]), b = num(args[1]);
        if ((a !== null && b !== null && a > b) || (b === 0 && a !== 0)) bad.push(`${rel}:${i + 1} ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(bad, [], "write a descending edge as smoothstepDown(hi, lo, x)");
});

// #11887 D1: tsl-surface reads the ONE smoothstepDown from tsl-chunks (via its chunks arg), never a local copy.
test("tsl-surface: no local descending-smoothstep helper; smoothstepDown comes from chunks (#11887)", () => {
  const src = read("js/render/three/tsl-surface.js").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /\b(?:const|let|function)\s+(?:down|smoothstepDown)\b\s*=?/, "no local down/smoothstepDown declaration");
  assert.match(src, /const\s*\{[^}]*\bsmoothstepDown\b[^}]*\}\s*=\s*chunks\b/, "smoothstepDown is destructured from chunks");
});

test("smoothstepDown equals the descending smoothstep formula exactly where that is defined (#5699 row 8)", () => {
  const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const down = (hi, lo, x) => 1 - ss(lo, hi, x);
  for (const [hi, lo] of [[0.05, 0], [1, 0.4], [3, 1.5], [0.028, 0.006]])
    for (let k = -2; k <= 12; k++) {
      const x = lo + (hi - lo) * k / 10;
      assert.ok(Math.abs(down(hi, lo, x) - ss(hi, lo, x)) < 1e-12, `hi=${hi} lo=${lo} x=${x}`);
    }
});

test("cloud bank misses skip the procedural four-octave noise above the horizon band", async () => {
  vm.runInThisContext(read("js/render/three/tsl-sky.js"), { filename: absSrc("js/render/three/tsl-sky.js") });
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  try {
    for (const cache of [false, true]) for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
      const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache, cacheSize: 64 });
      const geo = new THREE.PlaneGeometry(), material = new THREE.MeshBasicNodeMaterial();
      material.fragmentNode = sky.node;
      try {
        const builder = new Builder(new THREE.Mesh(geo, material), renderer);
        builder.camera = new THREE.PerspectiveCamera(); builder.scene = new THREE.Scene(); builder.build();
        assertGated("bank coordinate", builder.fragmentShader, /vec2(?:<f32>)?\( 0\.16 \)/, /< 0\.26/, 1);
        const calls = sitesOf(builder.fragmentShader, /apexSkyFbm\(/);
        assert.equal(calls.filter((i) => headersAt(builder.fragmentShader, i).some((h) => h.includes("< 0.26"))).length, 1);
      } finally { geo.dispose(); material.dispose(); sky.dispose(); }
    }
  } finally { renderer.dispose(); }
});

// #5777 R11: two exact-zero gates GLX SKY_FS already has (glsl-sky.js `up < 0.51`, `cov > 0.0`). The azimuth
// atan + vnoise multiplies c by 1.0 once up >= 0.5; with cov == 0 the thickness FBM and the cloud lighting stack
// feed only mix(c, lit, 0) = c and a cityThick every consumer multiplies by cityCov = 0. Identical pixels by
// construction; the gain and the pixels still need gfx-probe + gpu-census.yml on a real GPU.
test("TLX sky gates the azimuth noise on up < 0.51 and the cloud lighting on cov > 0 (#5777 R11)", async () => {
  vm.runInThisContext(read("js/render/three/tsl-sky.js"), { filename: absSrc("js/render/three/tsl-sky.js") });
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const COV = /^if \( \( nodeVar\d+ > 0\.0 \) \)$/;
  try {
    for (const cache of [false, true]) for (const Builder of [THREE.WGSLNodeBuilder, THREE.GLSLNodeBuilder]) {
      const sky = globalThis.TLXShaders.sky(THREE, TSL, { chunks: globalThis.TLXShaders.chunks(THREE, TSL), cache, cacheSize: 64 });
      const geo = new THREE.PlaneGeometry(), material = new THREE.MeshBasicNodeMaterial();
      material.fragmentNode = sky.node;
      try {
        const builder = new Builder(new THREE.Mesh(geo, material), renderer);
        builder.camera = new THREE.PerspectiveCamera(); builder.scene = new THREE.Scene(); builder.build();
        const src = builder.fragmentShader, tag = `${Builder.name} cache=${cache}`;
        assertGated(tag + " azimuth", src, /atan\(/, /< 0\.51/, 1);
        assertGated(tag + " thickness FBM", src, /apexSkyFbm\( \( \( [^;]*\* vec2(?:<f32>)?\( 0\.55 \) \)/, COV, 1);
        assertGated(tag + " cloud tops", src, /vec3(?:<f32>)?\( 0\.58, 0\.62, 0\.7 \)/, COV, 1);
      } finally { geo.dispose(); material.dispose(); sky.dispose(); }
    }
  } finally { renderer.dispose(); }
});

/* batch #7438 (render hunt #7437 rows 1, 5, 6, 7): three failure-path guards that leave
 * every healthy frame pixel-identical. Each test runs the SHIPPED source text (extracted, not re-typed) in a VM and
 * fails on the base:
 *   1. tsl-post bright pass: an Inf or NaN scene texel must not come out NaN (Inf/Inf) and seed the bloom chain;
 *      the reflection fresnel base is clamped to [0, 1] (pow of a negative base is undefined in WGSL).
 *   2. tlx present(): a throw from post.setMirror must not leave the SSR MRT bound (or lit armed) for paintCanvas.
 *   3. tlx-shadow freeCasterGeo: freeing a caster deletes only its own instance attributes, never the lit
 *      batch's shared index / vertex attributes (three r187 deletes what is ON the geometry at dispose). */
const POST = read("js/render/three/tsl-post.js");
const SHADOW = read("js/render/three/tlx-shadow.js");

// ---- 1. bright pass -------------------------------------------------------------------------------------------
// A scalar stand-in for the TSL ops the bright Fn uses, with WGSL's worst case for a NaN: Math.max/min propagate
// it (WGSL leaves max/min of a NaN to the implementation) and a comparison with a NaN is false.
class S {
  constructor(a) { this.a = a; }
  static of(x) { return x instanceof S ? x : new S([x]); }
  map2(o, f) { const b = S.of(o).a; const n = Math.max(this.a.length, b.length); return new S(Array.from({ length: n }, (_, i) => f(this.a[i % this.a.length], b[i % b.length]))); }
  add(o) { return this.map2(o, (x, y) => x + y); }
  sub(o) { return this.map2(o, (x, y) => x - y); }
  mul(o) { return this.map2(o, (x, y) => x * y); }
  div(o) { return this.map2(o, (x, y) => x / y); }
  oneMinus() { return new S(this.a.map((x) => 1 - x)); }
  greaterThanEqual(o) { return this.map2(o, (x, y) => x >= y); }
  toVar() { return new S(this.a.slice()); }
  assign(o) { this.a = S.of(o).a.slice(); return this; }
  get x() { return new S([this.a[0]]); } get y() { return new S([this.a[1]]); }
  get r() { return new S([this.a[0]]); } get g() { return new S([this.a[1]]); } get b() { return new S([this.a[2]]); }
  get rgb() { return new S(this.a.slice(0, 3)); }
}
const vec = (...xs) => new S(xs.flatMap((x) => S.of(x).a));
const ops = {
  vec2: vec, vec3: vec, vec4: vec, float: (x) => S.of(x),
  max: (a, b) => S.of(a).map2(b, Math.max), min: (a, b) => S.of(a).map2(b, Math.min),
  clamp: (x, lo, hi) => S.of(x).map2(lo, Math.max).map2(hi, Math.min),
  select: (c, a, b) => { const cc = S.of(c).a, aa = S.of(a).a, bb = S.of(b).a; return new S(cc.map((t, i) => (t ? aa[i % aa.length] : bb[i % bb.length]))); },
  TL: (uv) => uv, VP: { uv: () => vec(0.5, 0.5) }, brightV: {},
  brightU: { threshold: S.of(0.75), exposure: S.of(1.0) },
};
function brightPass() {
  const at = POST.indexOf("const bright = {");
  const from = POST.indexOf("mat: passMaterial(Fn(", at) + "mat: passMaterial(Fn(".length;
  const to = POST.indexOf(')(), "tlx-post-bright")', from);
  assert.ok(at > 0 && from > at && to > from, "the bright pass Fn is where the test reads it");
  const body = POST.slice(from, to);
  return (rgb) => {
    const sceneT = { sample: () => vec(...rgb, 1) };
    const fn = new Function(...Object.keys(ops), "sceneT", `return (${body});`)(...Object.values(ops), sceneT);
    return fn().a;
  };
}

test("#7438 row 1: the bloom bright pass returns finite values for an Inf or NaN scene texel", () => {
  const bright = brightPass();
  for (const rgb of [[Infinity, 0.2, 0.1], [NaN, 0.5, 0.5], [NaN, NaN, NaN], [-Infinity, 2, 1], [Infinity, Infinity, Infinity]]) {
    const out = bright(rgb);
    assert.ok(out.every(Number.isFinite), `${rgb} -> ${out}`);
  }
});

test("#7438 row 1: every finite texel at or below 65024 is unchanged by the guard (pixel-identical)", () => {
  const bright = brightPass();
  // The base maths, verbatim from before the guard, on the same shim.
  const base = (c) => {
    const l = Math.max(c[0], c[1], c[2]);
    const knee = 0.75 * 0.5 + 1e-4;
    let soft = Math.min(Math.max(l - 0.75 + knee, 0), knee * 2);
    soft = soft * soft / (knee * 4);
    const k = Math.max(soft, l - 0.75) / Math.max(l, 1e-4);
    return [c[0] * k, c[1] * k, c[2] * k, 1];
  };
  for (const rgb of [[0, 0, 0], [0.5, 0.6, 0.7], [0.8, 0.1, 0.1], [3, 2, 1], [65024, 1, 0], [120, 0.25, 4096], [-0.01, 1.2, 0.3]]) {
    assert.deepEqual(bright(rgb), base(rgb), String(rgb));
  }
  assert.ok(bright([1e6, 0, 0]).every(Number.isFinite), "past the rg11b10 max clamps, still finite");
});

test("#7438 row 7: the SSR fresnel stays finite when dot(Nr, V) rounds past 1", () => {
  const m = /const fres = (pow\([^\n]*?)\.toVar\(\);/.exec(POST);
  assert.ok(m, "the fresnel line is where the test reads it");
  // pow as WGSL defines it, exp2(y * log2(x)): undefined (NaN here) for a negative base.
  const pow = (x, y) => S.of(x).map2(y, (a, b) => 2 ** (b * Math.log2(a)));
  const dot = () => S.of(1 + 2 ** -23);   // two unit vectors, rounded one ulp past 1
  const fres = new Function("pow", "clamp", "max", "dot", "Nr", "V", `return ${m[1]};`)(pow, ops.clamp, ops.max, dot, {}, {});
  assert.ok(fres.a.every(Number.isFinite), `fresnel ${fres.a}`);
});

// ---- 2. present() SSR MRT restore -----------------------------------------------------------------------------
test("#7438 row 5: a throw from post.setMirror leaves no MRT bound and the lit/fx MRT disarmed", () => {
  const from = TLX.indexOf("const _tag = !post.tagOn || post.tagOn();");
  const endMark = "if (_softBlit && post.presentedTarget) _queueSoftBlit(post.presentedTarget());";
  const to = TLX.indexOf(endMark, from);
  assert.ok(from > 0 && to > from, "present()'s post branch is where the test reads it");
  const block = TLX.slice(from, to + endMark.length);
  const calls = [];
  let mrt = null;
  const env = {
    post: {
      tagOn: () => true, sceneTarget: () => "sceneRT", present() {}, discardHintOff() {},
      setMirror() { throw new Error("setMirror boom"); },
    },
    lit: { setSsrMrt: (on) => calls.push(["lit", on]) },
    fx: { setSsrMrt: (on) => calls.push(["fx", on]) },
    TSL: { mrt: () => ({}) },
    renderer: { setMRT: (n) => { mrt = n; }, getMRT: () => mrt, setRenderTarget() {} },
    _ssrMrtNode: () => "SSR_MRT", wantSpatialUpscale: () => false,
    _postF: { noEnv: false }, _mirRect: [0, 0, 1, 1], mirRT: { texture: { type: 1 } }, _mirReady: true, _mirDead: false,
    _mirPx: () => [1, 1], presentW: 8, presentH: 8, W: 8, H: 8, THREE: { UnsignedByteType: 1009 }, _mirFlip: true,
    _gpuLastOperation: "", opts: {}, _renderTimed() {}, scene: {}, camera: {}, _captureSource: "",
    _postHealth: { state: "healthy", attempts: 0 }, _postStrikes: 0, _softBlit: false, _queueSoftBlit() {},
    postClean() {},   // the strike reset after a clean present (gap-tlx F4; render-final-contracts runs the real one)
  };
  // Sloppy-mode `with` so the block's free names (and its assignments) resolve to env, as in present()'s closure.
  const run = new Function("env", `with (env) { ${block} }`);
  // What paintCanvas would see: the state right after the throw reaches present()'s outer catch.
  let threw = null;
  try { run(env); } catch (e) { threw = e; }
  assert.equal(threw && threw.message, "setMirror boom");
  assert.equal(mrt, null, "renderer.getMRT() is null before paintCanvas");
  assert.deepEqual(calls.filter((c) => c[0] === "lit").at(-1), ["lit", false], "lit.setSsrMrt(false) ran");
  assert.deepEqual(calls.filter((c) => c[0] === "fx").at(-1), ["fx", false], "fx.setSsrMrt(false) ran");

  // And a healthy frame still arms, renders, and restores the previous MRT.
  calls.length = 0; mrt = "PREV";
  env.post.setMirror = () => {};
  let seen = null;
  env._renderTimed = () => { seen = mrt; };
  run(env);
  assert.equal(seen, "SSR_MRT", "the scene renders with the SSR MRT bound");
  assert.equal(mrt, "PREV", "the finally puts the previous MRT back");
});

// ---- 3. shadow caster free ------------------------------------------------------------------------------------
test("#7438 row 6: the stub below is three r187's geometry dispose (index + every attribute on the geometry)", () => {
  const w = read("vendor/three-0.187.0/three.webgpu.min.js");
  assert.ok(w.includes("const r=e.index;null!==r&&this.attributes.delete(r);for(const t of Object.values(e.attributes))this.attributes.delete(this.backend.getBufferAttribute(t))"),
    "vendored Geometries onDispose reads index and attributes at dispose time");
});

test("#7438 row 6: freeing a caster deletes only its own instance attributes, never the lit batch's", () => {
    const src = [fnSource(SHADOW, "function attrCaster(geo, n) {"), fnSource(SHADOW, "function casterGeo(src) {"),
    fnSource(SHADOW, "function freeCasterGeo(m) {")].join("\n");
  const make = new Function("THREE", "attrDepthMat", `${src}; return { attrCaster, casterGeo, freeCasterGeo };`);
  const { attrCaster, casterGeo, freeCasterGeo } = make(THREE, () => new THREE.MeshBasicMaterial());

  const batch = new THREE.BufferGeometry();
  batch.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  batch.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
  batch.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(9), 3));
  batch.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(6), 2));
  batch.setAttribute("instanceTint", new THREE.InstancedBufferAttribute(new Float32Array(3), 3));
  const shared = new Set([batch.index, ...Object.values(batch.attributes)]);

  // three r187 Geometries.initGeometry's dispose handler, with a counting backend (getBufferAttribute: the
  // interleaved data for an InterleavedBufferAttribute, the attribute itself otherwise).
  const backend = (a) => (a.isInterleavedBufferAttribute ? a.data : a);
  function track(geo, deleted) {
    geo.addEventListener("dispose", () => {
      if (geo.index !== null) deleted.push(geo.index);
      for (const t of Object.values(geo.attributes)) deleted.push(backend(t));
    });
  }

  // A-H4 attribute caster: its own iM0..3 stream lives on the clone.
  const del1 = [];
  const a = attrCaster(casterGeo(batch), 4);
  track(a.geometry, del1);
  freeCasterGeo(a);
  assert.ok(del1.length > 0 && del1.every((x) => x === a.instanceMatrix), `only the caster's own stream: ${del1.length}`);
  assert.ok(!del1.some((x) => shared.has(x)), "no shared batch buffer deleted (attribute caster)");

  // InstancedMesh caster: nothing on the geometry is its own (instanceMatrix rides on the mesh).
  const del2 = [];
  const m = new THREE.InstancedMesh(casterGeo(batch), new THREE.MeshBasicMaterial(), 4);
  track(m.geometry, del2);
  freeCasterGeo(m);
  assert.equal(del2.filter((x) => shared.has(x)).length, 0, "no shared batch buffer deleted (instanced caster)");

  assert.ok(batch.index && batch.attributes.position && batch.attributes.normal, "the lit batch keeps its buffers");
});

// ── #10214 TLX env probe and LDR readback (appended here so the suite stays registered; bodies run the REAL
// functions read out of tlx.js with fnSource against stub closure state) ──
function unstrideHarness() {
  // sizes: the length of every pixel array the function allocates.
  const sizes = [];
  class Counted extends Uint8ClampedArray { constructor(n) { super(n); sizes.push(n); } }
  const unstride = new Function("Uint8ClampedArray", `${fnSource(TLX, "function _unstrideRgba(src, w, h) {")}\nreturn _unstrideRgba;`)(Counted);
  return Object.assign(unstride, { sizes });
}

test("1: a short readback zero-fills, and each read returns its own buffer (#15222)", () => {
  const unstride = unstrideHarness();
  const w = 3, h = 2, need = w * h * 4;
  const full = new Uint8Array(256 * 2).fill(200);
  const first = unstride(full, w, h);
  assert.equal(first[0], 200, "a full strided source is copied");
  const second = unstride(new Uint8Array(5).fill(7), w, h);   // shorter than even a tight pack
  for (let i = 0; i < need; i++) assert.equal(second[i], i % 4 === 3 ? 255 : 0, `byte ${i} is not stale`);
  assert.notEqual(first.buffer, second.buffer, "two reads, two buffers");
  assert.equal(first[0], 200, "the first read keeps its pixels");
  assert.deepEqual(unstride.sizes, [need, need], "one full-size buffer a read");
});

test("1: a tight-packed source and an unpadded (bpr === row) source both copy every pixel", () => {
  const unstride = unstrideHarness();
  const tight = Uint8Array.from({ length: 3 * 2 * 4 }, (_, i) => i);
  const t = unstride(tight, 3, 2);
  for (let i = 0; i < tight.length; i++) if (i % 4 !== 3) assert.equal(t[i], tight[i]);
  const w = 64, h = 3;   // w*4 = 256: rows are unpadded
  const src = Uint8Array.from({ length: w * h * 4 }, (_, i) => i & 0xff);
  const out = unstride(src, w, h);
  for (let i = 0; i < src.length; i++) if (i % 4 !== 3) assert.equal(out[i], src[i]);
});

function envHarness(updateFrame, camThrows = false) {
  const begin = fnSource(TLX, "envFaceBegin(face, eye, frame) {");
  return new Function("THREE", `
    let _envOptOut = false, raceProbeOff = false, _envGaveUp = false, _envActive = false, _envBegins = 0;
    let _envFrame = null, _envSvVP = null, _envSvEye = null, _envSvCull = 0;
    const ENV_CULL_M = 400, envRT = {}, eye = null;
    const mat = () => ({ multiplyMatrices() { return this; }, copy() { return this; }, invert() { return this; }, toArray() {} });
    const _envVP = mat(), _envInvVP = mat(), _envVPArr = new Float32Array(16), _envInvArr = new Float32Array(16);
    const faceCam = { updateWorldMatrix() { if (${camThrows}) throw new Error('cam'); }, projectionMatrix: {}, matrixWorldInverse: {} };
    const envCubeCam = { position: { set() {} }, children: [faceCam, faceCam, faceCam, faceCam, faceCam, faceCam] };
    const lit = { updateFrame: ${updateFrame} };
    function ensureEnvCam() {}
    function leaveGarageProbe() {}
    ${fnSource(TLX, "function _restoreEnvFrame() {")}
    const api = { ${begin} };
    return { api, state: () => ({ _envActive, _envFrame, _envBegins }) };
  `)();
}

test("2: a throwing lit.updateFrame leaves _envActive false and the frame restored", () => {
  const { api, state } = envHarness("() => { throw new Error('boom'); }");
  const vp = new Float32Array(16).fill(1), fEye = [1, 2, 3];
  const frame = { viewProj: vp, eye: fEye, cullDist: 900 };
  assert.throws(() => api.envFaceBegin(0, [0, 0, 0], frame), /boom/);
  const s = state();
  assert.equal(s._envActive, false);
  assert.equal(s._envFrame, null);
  assert.equal(frame.viewProj, vp);
  assert.equal(frame.eye, fEye);
  assert.equal(frame.cullDist, 900);
  assert.equal(s._envBegins, 0);
});

test("2: a throw before the frame swap (face camera update) also un-latches _envActive", () => {
  const { api, state } = envHarness("() => {}", true);
  const vp = new Float32Array(16), frame = { viewProj: vp, eye: [0, 0, 0], cullDist: 900 };
  assert.throws(() => api.envFaceBegin(0, [0, 0, 0], frame), /cam/);
  assert.equal(state()._envActive, false);
  assert.equal(frame.viewProj, vp);
});

test("2: a normal begin still latches and swaps the frame", () => {
  const { api, state } = envHarness("() => {}");
  const vp = new Float32Array(16), frame = { viewProj: vp, eye: [0, 0, 0], cullDist: 900 };
  assert.ok(api.envFaceBegin(0, [0, 0, 0], frame));
  assert.equal(state()._envActive, true);
  assert.notEqual(frame.viewProj, vp);
  assert.equal(frame.cullDist, 400);
});

test("3: envProbeReset clears the diagnostic cube so readEnvCube re-reads", async () => {
  const readSrc = fnSource(TLX, "readEnvCube() {");
  const reset = fnSource(TLX, "envProbeReset() {");
  const h = new Function(`
    let _envCube = null, _envCubeRead = false, _envCubeGen = 0, garageProbeFace = 0, envFacesMask = 0, envReady = true;
    let _envBlank = false, _envFailN = 0, _envFailMsg = "", _envFailStack = "", _envErrBase = -1, _envBadProbes = 0, _envGaveUp = false;
    const envRT = {}, ENV_SIZE = 1, post = null;
    let reads = 0, value = 0.5;
    const renderer = { readRenderTargetPixelsAsync: async () => { reads++; const v = Math.round(value * 255); return new Uint8Array([v, v, v, 255]); } };
    const api = { ${readSrc}, ${reset} };
    return { api, cube: () => _envCube, reads: () => reads, setValue: (v) => { value = v; } };
  `)();
  const settle = () => new Promise((r) => setTimeout(r, 0));
  h.api.readEnvCube(); await settle();
  assert.equal(h.reads(), 6);
  assert.equal(h.cube().mean, 0.502);
  h.api.readEnvCube(); await settle();
  assert.equal(h.reads(), 6, "a second read without a reset stays latched");
  h.api.envProbeReset();
  assert.equal(h.cube(), null, "reset drops the stale cube");
  h.setValue(1); h.api.readEnvCube(); await settle();
  assert.equal(h.reads(), 12, "the read after a reset reads again");
  assert.equal(h.cube().mean, 1);
  // A reset while a read is in flight drops that read's result.
  h.api.envProbeReset(); h.api.readEnvCube(); h.api.envProbeReset();
  await settle();
  assert.equal(h.cube(), null);
});

// #11884 B3: fxMaterial reads _ssrOn/_ssrTagNode at birth; their `let`s must sit above it so no earlier call hits the TDZ.
test("tsl-fx declares the SSR tag state before fxMaterial", () => {
  const src = fs.readFileSync(new URL("../../js/render/three/tsl-fx.js", import.meta.url), "utf8");
  const fn = src.indexOf("function fxMaterial(");
  assert.ok(fn > 0, "fxMaterial defined");
  for (const d of ["let _ssrOn", "let _ssrTagNode"]) {
    const i = src.indexOf(d);
    assert.ok(i >= 0 && i < fn, d + " precedes fxMaterial");
  }
});

// #11839 A2: the sun caster picks a far rival's body with the main draw's own farBody verdict (lens, model
// budget, ±10 % hysteresis: FieldLod.farVerdict), not the raw-distance table. The REAL FieldLod and the REAL
// csmMath.fieldCars; only castsShadow is opened so a 260 m rival reaches the far pick (CSM.CAR_M keeps it out
// of the cascade at reach 1, and the far flag is what is under test).
test("A2 (#11839): the caster's far flag matches farBody(d2, fov, car) at 260 m with fov 0.31", () => {
  const ctx = vm.createContext({ Math, Float32Array, Float64Array, Int32Array, Array, Object, Number, Infinity, NaN, WeakMap });
  ctx.window = ctx;
  ctx.Log = { warn() {}, info() {}, error() {}, debug() {}, once() {} };
  seedTlxUtil(ctx);
  for (const f of ["js/core/mat4.js", "js/car/field-lod.js"]) {
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(read("js/render/three/tlx-shadow-math.js"), ctx, { filename: absSrc("js/render/three/tlx-shadow-math.js") });
  const real = ctx.FieldLod;
  ctx.FieldLod = Object.freeze(Object.assign({}, real, { castsShadow: () => true, farVerdict: real.farVerdict, farBody: real.farBody }));
  const CM = ctx.TLXShaders.csmMath;
  const at = (z) => { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; m[14] = z; return m; };
  const tele = {}, wide = {}, cast = [];
  const f = { n: 2, eye: [0, 0, 0], player: {}, mats: [at(260), at(200)], cars: [tele, wide], ok: [true, true],
    pm: () => at(0), castP() {}, castR: (j, far) => cast.push(far) };
  // The main loop judges first (game.js render: farBody(_lodD2, fovY, c)): a TV lens at 260 m, a wide lens at 200 m.
  const mainTele = real.farBody(260 * 260, 0.31, tele), mainWide = real.farBody(200 * 200, 1.6, wide);
  assert.deepEqual([mainTele, mainWide], [false, true], "the main view: the 0.31 lens keeps detail, 1.6 rad goes far");
  assert.equal(CM.fieldCars(f, false, [0, 0, 0], 1e9, false, true), 2);
  assert.deepEqual(cast, [mainTele, mainWide], "the caster takes the body draw's verdicts");
  assert.equal(real.farBody(260 * 260), true, "the raw table (the old caster rule) said far at 260 m");
  // Hysteresis: the main loop's sticky verdict holds inside +10 % and the caster follows it.
  const sticky = {};
  real.farBody(300 * 300, undefined, sticky);
  real.farBody(240 * 240, undefined, sticky);   // inside 250 m but outside -10 %: still far
  cast.length = 0;
  f.n = 1; f.cars = [sticky]; f.mats = [at(240)];
  CM.fieldCars(f, false, [0, 0, 0], 1e9, false, true);
  assert.deepEqual(cast, [true], "240 m after 300 m: sticky far, as the body");
  // A camera cut brings the same car to 40 m: the main loop judges its tier (0) but not farBody (tier 2 only),
  // so the stored far verdict is stale; the tier wins and the caster takes the near body.
  real.tier(40 * 40, undefined, sticky);
  cast.length = 0; f.mats = [at(40)];
  CM.fieldCars(f, false, [0, 0, 0], 1e9, false, true);
  assert.deepEqual(cast, [false], "a tier-0 car never casts the decimated body on a stale verdict");
  // A car the main loop never judged: the stateless table, and the verdict is not written.
  const fresh = {};
  cast.length = 0; f.cars = [fresh]; f.mats = [at(260)];
  CM.fieldCars(f, false, [0, 0, 0], 1e9, false, true);
  assert.deepEqual(cast, [true]);
  assert.equal(real.farVerdict(fresh, 0), false, "no verdict stored for an unjudged car");
});
