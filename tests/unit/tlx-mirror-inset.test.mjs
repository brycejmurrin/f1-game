// Compile the actual post graph. This guards derivative safety/control flow;
// rendered pixel parity and device performance still need browser evidence.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";

installThreeGlobals();
for (const file of [
  "js/render/three/tsl-chunks.js", "js/render/three/tsl-post.js", "js/render/three/tsl-aa.js",
  "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js",
]) {
  vm.runInThisContext(fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), { filename: absSrc(file) });
}

for (const language of ["WGSL", "GLSL"]) test(`folded mirror: ${language} samples only the exact inset with explicit gradients`, async () => {
  const fake = makeFakeGL(192, 96);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const materials = [], targets = [];
  try {
    await renderer.init();
    // WGSL compilation only; the fake GL backend has no WebGPU sample query.
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    const tex = () => {
      const rt = new THREE.RenderTarget(256, 128, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      targets.push(rt); return rt.texture;
    };
    const p = window.TLXShaders.post(THREE, THREE.TSL, {
      chunks: window.TLXShaders.chunks(THREE, THREE.TSL), blackTex: tex(), whiteTex: tex(),
      sceneTex: tex(), sceneDepthTex: tex(), trackMaterial: m => materials.push(m),
    });
    const slots = [p.fxaa.mirTex, p.fxaa.bendTex, p.fxaa.lightTex, p.fxaa.waterTex];
    assert.equal(new Set(slots.map(node => node.value.uuid)).size, 4,
      "warmed with optics off, mirror, bend, light and wet field keep independent sampler uniforms");
    p.fxaa.mirTex.value = tex();
    const Builder = language === "WGSL" ? THREE.WGSLNodeBuilder : THREE.GLSLNodeBuilder;
    const builder = new Builder(new THREE.QuadMesh(p.fxaa.mat), renderer);
    builder.camera = new THREE.PerspectiveCamera(); builder.scene = new THREE.Scene(); builder.build();
    const shader = builder.fragmentShader;
    const grad = language === "WGSL" ? "textureSampleGrad" : "textureGrad";
    assert.equal((shader.match(new RegExp(`\\b${grad}\\(`, "g")) || []).length, 1);
    assert.doesNotMatch(shader, /\b(?:dpdx|dpdy|dFdx|dFdy)\s*\(/, "no lazy derivatives within a varying branch");
    const insetGuards = shader.split("\n").filter(line => /\bif\s*\(/.test(line) && />=/.test(line) && /\.w/.test(line) && /\.z/.test(line));
    assert.equal(insetGuards.length, 1, "one inset guard: the mirror sample and its overwrite, FXAA in its else");
    assert.equal((insetGuards[0].match(/>=/g) || []).length, 2, "inclusive left/top");
    assert.equal((insetGuards[0].match(/<(?![=])/g) || []).length, 2, "exclusive right/bottom");
    assert.equal((insetGuards[0].match(/> 0\.5/g) || []).length, 1, "mirror-off remains gated by exactly one test");
    const branchStart = shader.indexOf(insetGuards[0]);
    let end = shader.indexOf("{", branchStart) + 1, depth = 1;
    for (; depth > 0 && end < shader.length; end++) {
      if (shader[end] === "{") depth++;
      if (shader[end] === "}") depth--;
    }
    assert.equal(depth, 0);
    const branch = shader.slice(branchStart, end);
    assert.doesNotMatch(branch, /\b(?:textureSample|texture)\s*\(/, "no implicit sample in the inset branch");
    const rest = shader.slice(end);
    assert.match(rest, /^\s*else\s*\{/, "FXAA runs only outside the inset (else of the same guard)");
    // Compile the same wet-surface function through every final presentation route.
    window.TLXAA.taa(THREE, THREE.TSL, { ldrTex: tex(), depthTex: tex(), waterUV: p.fxaa.waterUV,
      trackMaterial: m => materials.push(m), runPass() {}, ownRT: rt => { targets.push(rt); return rt; } });
    for (const material of [p.sgsr.mat, materials.find(m => m.name === "tlx-post-traa-out")]) {
      const wetBuilder = new Builder(new THREE.QuadMesh(material), renderer);
      wetBuilder.camera = new THREE.PerspectiveCamera(); wetBuilder.scene = new THREE.Scene(); wetBuilder.build();
      const wetNodes = Array.from(wetBuilder.nodes).filter(node => node.isTextureNode && node.uvNode && node.value === p.fxaa.waterTex.value);
      assert.ok(wetNodes.length > 0, "final resolve binds the shared production water texture");
      assert.ok(wetNodes.every(node => node.levelNode?.value === 0), "water samples explicitly select mip zero");
    }
    const sampler = branch.match(new RegExp(`${grad}\\(\\s*(\\w+)`))[1];   // throws unless the gradient call is in the branch
    assert.doesNotMatch(shader, new RegExp(`\\b(?:textureSample|texture)\\(\\s*${sampler}\\b`), "no additional fullscreen mirror sample");
  } finally {
    for (const m of materials) m.dispose();
    for (const rt of targets) rt.dispose();
    renderer.dispose();
  }
});

test("production mirror fallback declares its gradient sampler through cold/off/on/off transitions", async () => {
  const fake = makeFakeGL(192, 96);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const original = window.TLXShaders.post;
  let graph, context, chain;
  window.TLXShaders.post = (T, tsl, ctx) => { context = ctx; return graph = original(T, tsl, ctx); };
  const mirror = new THREE.RenderTarget(128, 64, { type: THREE.HalfFloatType,
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  try {
    await renderer.init();
    renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
    // Drive actual present-time bindings, then compile only WGSL: one graph
    // cannot first cache GLSL helper functions and then switch backends.
    renderer.render = () => {};
    chain = window.TLXShaders.postChain(THREE, THREE.TSL, {
      renderer, isWebGPU: () => !!renderer.backend?.isWebGPUBackend, isMobile: true, chunks: window.TLXShaders.chunks(THREE, THREE.TSL), shadow: null,
      softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [192, 96], sceneSamples: 0,
    });
    assert.equal(context.blackTex.minFilter, THREE.LinearFilter);
    assert.equal(context.blackTex.magFilter, THREE.LinearFilter);
    assert.ok(context.blackTex.version > 0, "fallback is marked for initial upload");
    assert.deepEqual(Array.from(context.blackTex.image.data), [0, 0, 0, 255], "same constant 1x1 fallback");
    chain.resize(192, 96);
    const I = new THREE.Matrix4().toArray();
    const frame = { proj: I, invProj: I, invVP: I, viewProj: I, time: 0,
      sunVS: [0, 0, -1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], upVS: [0, 1, 0] };
    const build = () => {
      const b = new THREE.WGSLNodeBuilder(new THREE.QuadMesh(graph.fxaa.mat), renderer);
      b.camera = new THREE.PerspectiveCamera(); b.scene = new THREE.Scene(); b.build();
      return b.fragmentShader;
    };
    const declared = shader => {
      const sampler = /textureSampleGrad\(\s*\w+\s*,\s*(\w+)/.exec(shader)?.[1];
      assert.ok(sampler, "actual mirror gradient call emitted");
      return new RegExp(`var\\s+${sampler}\\s*:\\s*sampler\\b`).test(shader);
    };
    for (const on of [false, true, false, true]) {
      chain.setMirror(on ? mirror.texture : null, [17, 13, 63, 29], true, true);
      chain.present({ bloom: 0, ssao: 0, godray: 0, reflect: 0 }, frame);
      assert.equal(graph.fxaa.U.mir.value, on ? 1 : 0);
      // #7813: the fold samples the graded inset (mirror.grade's own target), which the grade pass reads off the mirror.
      assert.equal(graph.fxaa.mirTex.value.name, on ? "TLXPostMirrorGrade" : context.blackTex.name);
      if (!on) assert.equal(graph.fxaa.mirTex.value, context.blackTex);
      else assert.equal(graph.mirror.grade.tex.value, mirror.texture);
      assert.ok(declared(build()), `mirror ${on}: every gradient sample references a declared sampler`);
    }
    // #4219: quit-to-menu disposes the mirror target, so neither texture node may keep naming it.
    graph.mirror.tex.value = mirror.texture;   // the SGSR path's own pass holds it the same way
    chain.releaseMirror();
    assert.equal(graph.mirror.tex.value, context.blackTex, "the inset pass drops the freed target");
    assert.equal(graph.fxaa.mirTex.value, context.blackTex, "and so does the FXAA fold");
    assert.equal(graph.mirror.grade.tex.value, context.blackTex, "and the fold's grade pre-pass");
    chain.present({ bloom: 0, ssao: 0, godray: 0, reflect: 0 }, frame);
    assert.equal(graph.fxaa.U.mir.value, 0, "no inset until setMirror names a live target again");
    // Former negative control: on r186 the old Nearest DataTexture placeholder emitted textureSampleGrad against an
    // undeclared sampler (the startup defect). r187 (#35169, grad() with unfilterable textures) no longer does; the
    // Linear placeholder above stays, and the old one must not regress to an undeclared sampler either.
    chain.setMirror(null, [17, 13, 63, 29], true, true);
    chain.present({ bloom: 0, ssao: 0, godray: 0, reflect: 0 }, frame);
    context.blackTex.minFilter = context.blackTex.magFilter = THREE.NearestFilter;
    const nearest = build(), gradSampler = /textureSampleGrad\(\s*\w+\s*,\s*(\w+)/.exec(nearest)?.[1];
    assert.ok(!gradSampler || new RegExp(`var\\s+${gradSampler}\\s*:\\s*sampler\\b`).test(nearest),
      "r187: the nearest placeholder references no undeclared sampler");
  } finally {
    window.TLXShaders.post = original;
    if (chain) chain.dispose();
    mirror.dispose(); renderer.dispose();
  }
});

for (const { hdrPeak, traa, fold, upscale, resolve, type } of [
  { hdrPeak: 2.5, traa: false, fold: true, upscale: false, resolve: "fxaa", type: THREE.HalfFloatType },
  { hdrPeak: 2.5, traa: true, fold: true, upscale: false, resolve: "traa-out", type: THREE.HalfFloatType },
  { hdrPeak: 1, traa: false, fold: true, upscale: false, resolve: "fxaa", type: THREE.UnsignedByteType },
  { hdrPeak: 2.5, traa: true, fold: false, upscale: false, resolve: "traa-out", type: THREE.HalfFloatType },
  { hdrPeak: 2.5, traa: true, fold: true, upscale: true, resolve: "sgsr", type: THREE.HalfFloatType },
]) test(`mirror grade format: peak ${hdrPeak}, ${resolve}, fold ${fold}`, async (t) => {
  const fake = makeFakeGL(192, 96);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  const mirror = new THREE.RenderTarget(128, 64, { type: THREE.HalfFloatType });
  const mirrorGrade = "tlx-post-mirror-grade", mirrorOverlay = "tlx-post-mirror";
  const draws = [], compiles = [];
  const record = (quad) => ({ pass: quad.material.name || quad.material.customProgramCacheKey(), target: renderer.getRenderTarget() });
  t.mock.method(renderer, "render", (quad) => draws.push(record(quad)));
  t.mock.method(renderer, "compileAsync", async (quad) => { compiles.push(record(quad)); });
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key) => key === "apex26.tlxMirFold" ? (fold ? "1" : "0") : null } });
  let chain;
  try {
    await renderer.init();
    // Exercise the production WebGPU post decisions and record target types with no GPU submissions.
    chain = window.TLXShaders.postChain(THREE, THREE.TSL, {
      renderer, isWebGPU: () => true, isMobile: false, chunks: window.TLXShaders.chunks(THREE, THREE.TSL),
      hdrPeak, traa, wantSpatialUpscale: () => upscale,
    });
    chain.resize(192, 96);
    const I = new THREE.Matrix4().toArray();
    const frame = { proj: I, invProj: I, invVP: I, viewProj: I, eye: [0, 0, 0], time: 0,
      sunVS: [0, 0, -1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], upVS: [0, 1, 0] };
    const opts = { bloom: 0, ssao: 0, godray: 0, reflect: 0 };
    chain.present(opts, frame);
    assert.ok(!draws.some(({ pass }) => pass === mirrorGrade || pass === mirrorOverlay), "no mirror pass without an inset");
    draws.length = 0;

    await chain.warmMirror(mirror.texture);
    const warmedGrade = compiles.find(({ pass }) => pass === mirrorGrade);
    assert.equal(warmedGrade?.target?.texture.type, fold ? type : undefined, "warmup uses the output format when it compiles the fold");
    chain.setMirror(mirror.texture, [17, 13, 63, 29], true, true);
    chain.present(opts, frame);
    assert.equal(draws.find(({ pass }) => pass === "tlx-post-comp")?.target?.texture.type, type);
    const resolveIndex = draws.findIndex(({ pass }) => pass === `tlx-post-${resolve}`);
    assert.ok(resolveIndex >= 0, "the expected resolve ran");
    const graded = draws.find(({ pass }) => pass === mirrorGrade);
    const direct = draws.find(({ pass }) => pass === mirrorOverlay);
    if (fold && !upscale) {
      assert.equal(graded?.target?.texture.type, type, "folded mirror preserves the composite's dynamic range");
      assert.equal(graded.target, warmedGrade.target, "the live fold reuses the target warmed for this format");
      assert.ok(draws.indexOf(graded) < resolveIndex);
      assert.equal(direct, undefined);
    } else {
      assert.equal(graded, undefined, "direct mirror skips the grade intermediate");
      assert.equal(direct?.target, null);
      assert.ok(draws.indexOf(direct) > resolveIndex);
    }
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else delete globalThis.localStorage;
    if (chain) chain.dispose();
    mirror.dispose();
    renderer.dispose();
  }
});

// #10218: TLX post target bookkeeping on the real chain (fake WebGL2, no GPU claim): the mirror-grade target
// resizes through the rtResizes ledger and is shed when idle; bloom levels that fall out of the chain on a shrink
// drop their old allocation.
const I10218 = new THREE.Matrix4().toArray();
const FRAME = { proj: I10218, invProj: I10218, invVP: I10218, viewProj: I10218, time: 0,
  sunVS: [0, 0, -1], sunDir: [0, 1, 0], sunColor: [1, 1, 1], upVS: [0, 1, 0] };

async function rig(t) {
  const fake = makeFakeGL(512, 256);
  const renderer = new THREE.WebGPURenderer({ canvas: fake.canvas, context: fake.gl, forceWebGL: true });
  await renderer.init();
  renderer.render = () => {};
  const original = window.TLXShaders.post;
  let graph, context;
  window.TLXShaders.post = (T, tsl, ctx) => { context = ctx; return graph = original(T, tsl, ctx); };
  let chain;
  try {
    chain = window.TLXShaders.postChain(THREE, THREE.TSL, {
      renderer, isWebGPU: () => false, isMobile: true, chunks: window.TLXShaders.chunks(THREE, THREE.TSL), shadow: null,
      softDest: () => null, wantSpatialUpscale: () => false, getPresentSize: () => [512, 256], sceneSamples: 0,
    });
  } finally {
    window.TLXShaders.post = original;
  }
  const mirror = new THREE.RenderTarget(128, 64, { type: THREE.HalfFloatType });
  t.after(() => { chain.dispose(); mirror.dispose(); renderer.dispose(); });
  return { chain, graph, context, mirror };
}

test("the mirror-grade target resizes through the ledger and is shed after the idle window", async (t) => {
  const { chain, graph, context, mirror } = await rig(t);
  chain.resize(512, 256);
  const off = { bloom: 0, ssao: 0, godray: 0, reflect: 0 };
  chain.setMirror(mirror.texture, [10, 10, 64, 32], true, true);
  chain.present(off, FRAME);
  assert.equal(chain.state().held.mirGrade, true, "a graded frame makes the target");
  const before = chain.state().rtResizes;
  chain.setMirror(mirror.texture, [10, 10, 96, 40], true, true);
  chain.present(off, FRAME);
  assert.equal(chain.state().rtResizes, before + 1, "a mirror-size change is a ledgered reallocation");
  chain.present(off, FRAME);
  assert.equal(chain.state().rtResizes, before + 1, "same size: no reallocation");
  chain.setMirror(null, [10, 10, 96, 40], true, true);
  for (let i = 0; i < 7; i++) chain.present(off, FRAME);
  assert.equal(chain.state().held.mirGrade, true, "held through the idle grace window");
  chain.present(off, FRAME);
  assert.equal(chain.state().held.mirGrade, false, "the eighth ungraded frame sheds it");
  assert.equal(graph.fxaa.mirTex.value, context.blackTex, "no texture node names the freed target");
  chain.setMirror(mirror.texture, [10, 10, 96, 40], true, true);
  chain.present(off, FRAME);
  assert.equal(chain.state().held.mirGrade, true, "the next graded frame rebuilds it");
  assert.equal(graph.fxaa.mirTex.value.name, "TLXPostMirrorGrade");
});

test("bloom levels that drop out of the chain on a shrink hold no large allocation", async (t) => {
  const { chain } = await rig(t);
  const on = { bloom: 0.5, ssao: 0, godray: 0, reflect: 0 };
  chain.resize(512, 256);
  chain.present(on, FRAME);
  const big = chain.state().bloomAlloc;
  assert.ok(big && big.length > 1, "bloom levels exist");
  const liveBig = big.filter(([w, h]) => w >= 8 && h >= 8).length;
  chain.resize(48, 24);
  chain.present(on, FRAME);
  const small = chain.state().bloomAlloc;
  const live = small.filter(([w, h]) => w >= 8 && h >= 8).length;
  assert.ok(live < liveBig, `the shrink drops levels from the chain (${liveBig} -> ${live})`);
  for (let i = live; i < small.length; i++) {
    assert.deepEqual(small[i], [1, 1], `level ${i} (out of the chain) keeps no stale allocation (was ${big[i]})`);
  }
});
