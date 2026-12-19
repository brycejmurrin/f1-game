// #8033 (umbrella G12, TLX GPU A): the shader cuts of #7939 m1-m2, #7940 m1-m2 and #7941 m2, pinned on the WGSL
// three r187 generates over the fake WebGL2 context. No GPU here: this proves which reads each program carries and
// where, not what they cost or how the frame looks (that is the #7149 device row).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";




installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js",
  "js/render/shared/assets.js", "js/core/mat4.js", "js/render/shared/puddles.js", "js/render/three/tsl-chunks.js", "js/render/three/tsl-gi.js",
  "js/render/three/tsl-post.js", "js/render/three/tsl-aa.js", "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js",
  "js/render/three/tsl-surface.js", "js/render/three/tsl-viewport.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });
const PUDDLES_K = vm.runInThisContext("Puddles.K");

function gfxFeatures() {
  const store = { get: (k, d) => (k === "gfxPreset" ? "high" : d), raw: () => null, set() {}, rawSet() {} };
  const ctx = vm.createContext({ GameStore: { store }, Log: globalThis.Log });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return ctx.GfxQuality.FEATURES;
}
const FEATURES = gfxFeatures();

function fragWgsl(renderer, mesh) {
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const b = new THREE.WGSLNodeBuilder(mesh, renderer);
  b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
  return b.fragmentShader;
}

// The post chain (the tsl-gi.test.mjs rig): `features` forced on by name, contactSS picks the long contact march.
async function postWgsl(features, contactSS = false, search = "") {
  const fg = makeFakeGL(320, 180);
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
  await renderer.init();
  const T = globalThis.TLXShaders, orig = T.post;
  let P = null;
  T.post = (...a) => (P = orig(...a));
  const on = new Set(features);
  globalThis.GfxQuality = { detail: () => 0, FEATURES, feature: (n) => on.has(n) };
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { search } });
  const identity = new THREE.Matrix4().elements;
  let post;
  try {
    post = T.postChain(THREE, THREE.TSL, { renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: false, chunks: T.chunks(THREE, THREE.TSL), contactSS,
      shadow: { sunTex: new THREE.DepthTexture(1, 1), S: { enabled: true, lightVP: identity, lampLightVP: identity, lampArmed: false, lampIdx: -1 } },
      viz: null, ssrTag: true, softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [320, 180], sceneSamples: 0 });
  } finally {
    T.post = orig;
    if (had) Object.defineProperty(globalThis, "localStorage", had); else delete globalThis.localStorage;
    if (location) Object.defineProperty(globalThis, "location", location); else delete globalThis.location;
    delete globalThis.GfxQuality;
  }
  const q = (mat) => fragWgsl(renderer, new THREE.QuadMesh(mat));
  const out = { base: q(P.composite.matBase || P.composite.mat), ssao: q(P.ssao.mat), godray: q(P.godray.mat) };
  if (P.composite.matHi) out.hi = q(P.composite.matHi);
  if (P.gi && P.gi.gtao) out.gtao = q(P.gi.gtao.mat);
  if (P.gi && P.gi.dof) out.dof = q(P.gi.dof.mat);
  post.dispose(); renderer.dispose();
  return out;
}

// The text of the `{ ... }` block opening at `at` (the index of its `{`).
function block(src, at) {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(at, i + 1);
  }
  throw new Error("unbalanced block");
}

async function withPostGraph(check) {
  const fake = makeFakeGL(64, 32);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const targets = [], textures = [], materials = [], viewports = [];
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  try {
    await renderer.init();
    const T = window.TLXShaders;
    const target = () => {
      const rt = new THREE.RenderTarget(64, 32);
      targets.push(rt);
      return rt.texture;
    };
    const build = (search, { webgpu = true, fixed = false, hdrPeak = 1, agx = false } = {}) => {
      Object.defineProperty(globalThis, "location", { configurable: true, value: { search } });
      const depth = new THREE.DepthTexture(64, 32);
      textures.push(depth);
      const vp = fixed ? T.viewport(THREE, THREE.TSL, { enabled: true }).scope() : null;
      if (vp) viewports.push(vp);
      return T.post(THREE, THREE.TSL, {
        chunks: T.chunks(THREE, THREE.TSL), blackTex: target(), whiteTex: target(), sceneTex: target(),
        sceneDepthTex: depth, webgpu, vp, hdrPeak, agx,
        ownTexture: (tex) => textures.push(tex), trackMaterial: (mat) => materials.push(mat),
      });
    };
    check(build, (mat) => fragWgsl(renderer, new THREE.QuadMesh(mat)));
  } finally {
    if (previousLocation) Object.defineProperty(globalThis, "location", previousLocation);
    else delete globalThis.location;
    for (const vp of viewports) vp.dispose();
    for (const mat of materials) mat.dispose();
    for (const t of [...textures, ...targets]) t.dispose();
    renderer.dispose();
  }
}

test("#8112: four bloom taps only on native WebGPU, unpadded targets and exact unit spread", async () => {
  await withPostGraph((build, wgsl) => {
    const lab = "?lab=hdrPeakEarly,bloomUpPairs";
    const base = build("");
    const candidate = build(lab);
    const gl = build(lab, { webgpu: false });
    const fixed = build(lab, { fixed: true });
    const fixedBase = build("", { fixed: true });
    const taps = (s) => [s.match(/\btextureSample\(/g)?.length || 0, s.match(/\btextureSampleLevel\(/g)?.length || 0];
    const program = (p, select) => wgsl(select(p).mat);
    for (const select of [(p) => p.upAdd, (p) => p.upFinal, (p) => p.upAddFixed[0], (p) => p.upFinalFixed]) {
      const legacyMat = select(base).mat, activeMat = select(candidate).mat;
      assert.equal(activeMat.customProgramCacheKey(), legacyMat.customProgramCacheKey() + "+bloom-up-pairs");
      assert.equal(activeMat.blending, legacyMat.blending);
      assert.equal(activeMat.blendSrc, legacyMat.blendSrc);
      assert.equal(activeMat.blendDst, legacyMat.blendDst);
      const active = wgsl(activeMat);
      const unitSpread = /if \([^{}\n]*== 1\.0[^{}\n]*\) \{/.exec(active);
      assert.ok(unitSpread, "unit spread comparison is exact");
      const paired = block(active, active.indexOf("{", unitSpread.index));
      assert.deepEqual(taps(paired), [0, 4], "unit spread uses four level-0 samples");
      const otherwise = active.indexOf("else", unitSpread.index + unitSpread[0].length - 1 + paired.length);
      assert.ok(otherwise > 0);
      assert.deepEqual(taps(block(active, active.indexOf("{", otherwise))), [9, 0], "other values keep the nine-tap tent");
      assert.deepEqual(taps(wgsl(legacyMat)), [9, 0]);
      assert.ok(program(base, select) === program(gl, select), "WebGL2 material stays on the shipped graph");
      assert.ok(program(fixedBase, select) === program(fixed, select), "physical targets keep their viewport-mapped graph");
      assert.equal(select(gl).mat.customProgramCacheKey(), legacyMat.customProgramCacheKey());
      assert.equal(select(fixed).mat.customProgramCacheKey(), legacyMat.customProgramCacheKey());
    }
    assert.equal(candidate.upAdd.mat.blending, THREE.CustomBlending);
    assert.equal(candidate.upFinal.mat.blending, THREE.NoBlending);
  });
});

test("HDR peak lab guards the shoulder assignment in the ACES and AgX post and mirror shaders", async () => {
  await withPostGraph((build, wgsl) => {
    const entry = (mat) => {
      const s = wgsl(mat);
      return s.slice(s.indexOf("@fragment"));
    };
    const shoulder = (line) => line.includes("smoothstep(") && /0\.7(?!\d)/.test(line);
    for (const agx of [false, true]) {
      const lab = "?lab=hdrPeakEarly";
      const hdr = build("", { hdrPeak: 2.5, agx });
      const candidate = build(lab, { hdrPeak: 2.5, agx });
      const sdr = build("", { agx });
      const sdrWithLab = build(lab, { agx });
      for (const select of [(p) => p.composite.mat, (p) => p.mirror.mat, (p) => p.mirror.grade.mat]) {
        const base = select(hdr), active = select(candidate);
        assert.equal(active.customProgramCacheKey(), base.customProgramCacheKey() + "+hdr-peak-early");
        assert.equal(select(sdrWithLab).customProgramCacheKey(), select(sdr).customProgramCacheKey());
        assert.ok(entry(select(sdr)) === entry(select(sdrWithLab)), "the SDR fragment entry stays identical");
        const activeSrc = entry(active);
        const guard = activeSrc.split("\n").find((line) => line.includes("if") && (line.match(/<= 0\.7/g)?.length || 0) === 3);
        assert.ok(guard, "gate tests the SDR shoulder threshold in all three channels");
        const gatedStretch = block(activeSrc, activeSrc.indexOf("{", activeSrc.indexOf(guard))).split("\n").find(shoulder);
        const baseStretch = entry(base).split("\n").find(shoulder);
        assert.ok(baseStretch && gatedStretch);
        assert.equal(gatedStretch.search(/\S/), baseStretch.search(/\S/) + 1, "the whole stretched tone curve runs inside the guard");
      }
    }
  });
});

const post = await postWgsl(["ssrHi", "gtao", "dof", "ssaoHi"]);
const postLong = await postWgsl(["gtao"], true);
const postReceiverEarly = await postWgsl(["ssrHi", "gtao", "dof", "ssaoHi"], false, "?lab=postSubmit,ssrReceiverEarly");

test("#7939 m1: the SSR receiver depth is read once, behind the free gates, and reused for the view position", () => {
  for (const [name, src] of [["base", post.base], ["hi", post.hi], ["lab base", postReceiverEarly.base], ["lab hi", postReceiverEarly.hi]]) {
    assert.ok(src, `${name} composite built`);
    const gate = src.match(/if \( \( (nodeVar\d+) < 0\.9999 \) \) \{/);
    assert.ok(gate, `${name}: the sky gate tests a depth var`);
    const D = gate[1], gateAt = gate.index;
    const initAt = src.lastIndexOf(`${D} = 1.0;`, gateAt);
    assert.ok(initAt > 0, `${name}: the receiver depth starts at 1.0 (rejected pixels never read it)`);
    // Between the 1.0 init and the sky gate: one load, inside the eligibility If (rejected pixels skip it).
    const pre = src.slice(initAt, gateAt);
    const loads = [...pre.matchAll(/textureLoad\( (nodeUniform\d+), [^;]*?vec2<f32>\( (nodeVar\d+)\.x, \( 1\.0 - \2\.y \) \)/g)];
    assert.equal(loads.length, 1, `${name}: exactly one receiver depth read before the sky gate`);
    const [, depthU, R] = loads[0];
    assert.ok(pre.indexOf("if (") < loads[0].index, `${name}: the read sits inside the eligibility If`);
    // Eligible sky: the gate fails, nothing more. Eligible geometry: P comes from the read value, no second read.
    const body = block(src, src.indexOf("{", gateAt));
    const march = body.indexOf("for ( ");
    const head = body.slice(0, march > 0 ? march : undefined);
    const again = new RegExp(`textureLoad\\( ${depthU}, [^;]*?vec2<f32>\\( ${R}\\.x, \\( 1\\.0 - ${R}\\.y \\) \\)`);
    assert.doesNotMatch(head, again, `${name}: no second receiver read before the march`);
    assert.match(head, new RegExp(`\\( \\( ${D} \\* 2\\.0 \\) - 1\\.0 \\)`), `${name}: P reconstructs from the read depth`);
    // The two neighbour taps for the normal stay (2 reads at shifted uvs).
    assert.equal((head.match(new RegExp(`textureLoad\\( ${depthU},`, "g")) || []).length, 2, `${name}: the dpx/dpy neighbour taps`);
  }
});

test("SSR receiver lab moves the exact-zero road and car tests ahead of the normal taps", () => {
  for (const variant of ["base", "hi"]) {
    const beforeNormal = (src) => {
      const sky = src.match(/if \( \( nodeVar\d+ < 0\.9999 \) \) \{/);
      assert.ok(sky, `${variant}: sky gate exists`);
      const body = block(src, src.indexOf("{", sky.index));
      const firstTap = body.indexOf("textureLoad(");
      assert.ok(firstTap > 0, `${variant}: normal depth taps exist`);
      assert.match(body.slice(firstTap), /if \( \( nodeVar\d+ > 0\.001 \) \) \{[\s\S]*?for \(/,
        `${variant}: the full mask threshold still protects the march`);
      return body.slice(0, firstTap);
    };
    const baseline = beforeNormal(post[variant]);
    const lab = beforeNormal(postReceiverEarly[variant]);
    const roadFade = /smoothstep\( \( object\.nodeUniform\d+ \* 2\.8 \)/;
    const carFade = /smoothstep\( -3\.0, -1\.0, /;
    const gates = [baseline, lab].map((shader) => [roadFade.test(shader), carFade.test(shader)]);
    assert.deepEqual(gates, [[false, false], [true, true]], `${variant}: the lab guards both near fades`);
    assert.equal((lab.match(/nodeVar\d+ > 0\.0 \)/g) || []).length, 2,
      `${variant}: both road and car tag weights must be nonzero`);
  }
});

test("#7939 m2: every contact march (short, long, AO, GTAO, god-ray) gates on sunVS.z < 0, where its fade starts", () => {
  // The fade both marches blend by, clamp(-z * 6, 0, 1), is 0 for every z >= 0, so z < 0 is the exact gate.
  const front = (z) => Math.min(Math.max(-z * 6, 0), 1);
  for (const z of [0, 1e-6, 0.01, 0.049, 0.05]) assert.equal(front(z), 0, `fade at z=${z}`);
  assert.ok(front(-1e-6) > 0, "any z < 0 blends");
  for (const [name, wgsl] of [["ssao", post.ssao], ["gtao", post.gtao], ["godray", post.godray],
    ["ssao long", postLong.ssao], ["gtao long", postLong.gtao], ["godray long", postLong.godray]]) {
    assert.ok(wgsl, `${name} built`);
    const gates = wgsl.match(/if \( \( \( object\.nodeUniform\d+ > 0\.0 \) && \( object\.nodeUniform\d+\.z < [\d.]+ \) \) \) \{/g) || [];
    assert.ok(gates.length >= 1, `${name}: the contact gate is in the program`);
    for (const g of gates) assert.match(g, /\.z < 0\.0 \)/, `${name}: ${g}`);
  }
  assert.notEqual(post.ssao, postLong.ssao, "the long march is a different program");
});

test("#7941 m2: each bokeh colour tap is read only when its weight is positive; depth taps and the centre stay", () => {
  const src = post.dof;
  assert.ok(src, "DoF built");
  const counts = {};
  for (const m of src.matchAll(/textureLoad\( (nodeUniform\d+),/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  const taps = globalThis.TLXShaders.gi.BUDGET.dofTaps;
  const both = Object.keys(counts).filter((k) => counts[k] === taps + 1);
  assert.equal(both.length, 2, `colour and depth each read at the centre + ${taps} taps: ${JSON.stringify(counts)}`);
  const guarded = (u) => [...src.matchAll(new RegExp(`if \\( \\( nodeVar\\d+ > 0\\.0 \\) \\) \\{\\s*(?:\\S[^\\n]*\\n\\s*)?\\S*? = textureLoad\\( ${u},`, "g"))].length;
  const colour = both.find((u) => guarded(u) === taps), depth = both.find((u) => u !== colour);
  assert.ok(colour, "one texture's 24 taps each sit directly under a w > 0 branch");
  assert.equal(guarded(depth), 0, "depth taps are never behind the weight (it decides w)");
});

// The lit program (the tlx-mat-detail.test.mjs rig).
async function litWgsl(ctxExtra) {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  const arr = () => {
    const t = new THREE.DataArrayTexture(new Uint8Array(17 * 4), 1, 1, 17);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  };
  const cube = new THREE.CubeRenderTarget(4, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, Object.assign({ chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL),
    maxLights: 16, matMaps: { albedo: arr(), normal: arr() }, envCube: cube.texture }, ctxExtra));
  const scene = new THREE.Scene();
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3], ["instanceTint", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const m = new THREE.Mesh(g, lit.makeMaterial({})); m.frustumCulled = false; scene.add(m);
  const src = fragWgsl(renderer, m);
  g.dispose(); m.material.dispose(); renderer.dispose();
  return src;
}

test("#7940 m1: the puddle-basis derivatives run only when PUDDLES is on and some road is past WET_ON", async () => {
  // wetMax is the max over the global wetness and every sector slot (a soaked sector ahead of a dry camera opens the
  // guard); its threshold is the puddle onset, below which pg = smoothstep(WET_ON, WET_FULL, wL) * PUDDLES is 0.
  const wgsl = await litWgsl({});
  const g = wgsl.match(/if \( \( \( render\.nodeUniform\d+ > ([\d.]+) \) && \( render\.nodeUniform\d+ > 0\.0 \) \) \) \{\s*\n\s*nodeVar\d+ = \( \( dpdx\(/);
  assert.ok(g, "the derivative basis is emitted under the two-uniform guard");
  assert.equal(+g[1], PUDDLES_K.WET_ON, "the guard opens at the shared puddle onset");
  const pg = wgsl.match(/smoothstep\( ([\d.]+), ([\d.]+), nodeVar\d+ \) \* render\.nodeUniform\d+ \), 0\.0, 1\.0 \)/);
  assert.ok(pg, "the pg ramp");
  assert.deepEqual([+pg[1], +pg[2]], [PUDDLES_K.WET_ON, PUDDLES_K.WET_FULL], "pg ramps over WET_ON..WET_FULL");
});

test("#7940 m2: gravel relief reuses the POM march's selected normal RG; relief off keeps one plain tap", async () => {
  const on = await litWgsl({ detail: { matDetail: true } });
  const off = await litWgsl({ detail: { matDetail: true, gravelRelief: false } });
  // Relief on: the RG starts at the -1 sentinel, every POM step writes its tap's RG, and the base normal taps only
  // when no step did (a non-gravel pixel).
  const init = on.match(/(nodeVar\d+) = vec2<f32>\( -1\.0, -1\.0 \);/);
  assert.ok(init, "the RG sentinel");
  const steps = on.match(new RegExp(`${init[1]} = nodeVar\\d+\\.xy;`, "g")) || [];
  assert.equal(steps.length, 6, "each of the 6 POM steps keeps its RG");
  // #13669: the layer clamp, then its array slot (matTexSlot), then the tap.
  const reuse = on.match(/(nodeVar\d+) = nodeVar\d+\.zw;\s*\n\s*if \( \( \1\.x < 0\.0 \) \) \{\s*\n[^\n]*clamp\([^\n]*\n[^\n]*step\( 3\.5, [^\n]*step\( 15\.5, [^\n]*\n\s*nodeVar\d+ = textureSampleGrad\(/);
  assert.ok(reuse, "the base normal's tap sits behind the no-RG branch");
  // Relief off: no sentinel, so no reuse branch (its program is byte-identical to the base tree's, checked at build).
  assert.doesNotMatch(off, /vec2<f32>\( -1\.0, -1\.0 \)/);
});
