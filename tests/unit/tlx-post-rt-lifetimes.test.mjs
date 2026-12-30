/* #7229 (#7219 R5/R6/R7): TLX post render-target lifetimes. Source-shape canaries, plus the REAL chain over a stub
 * renderer for the capture-RT and TAA-history sheds and the phys-mode capture blit (#13513); the live gate is CI's
 * gfx-probe --tlx-webgpu --lavapipe (gpuErrors 0), not this file. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const post = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-post.js"), "utf8");
const aa = fs.readFileSync(path.join(ROOT, "js/render/three/tsl-aa.js"), "utf8");

function body(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker), b = src.indexOf(endMarker, a);
  assert.ok(a >= 0 && b > a, "markers found: " + startMarker);
  return src.slice(a, b);
}

// #10403 G3: every way a slice of JS source can mint a closure per call — an arrow, a `function` literal (named or
// not; the slice starts AFTER its own `function cinemaPost(` header), a `.bind(` — plus the `next(` continuation.
const CLOSURE_SOURCES = [[/=>/, "arrow literal"], [/\bfunction\b\s*\*?\s*\w*\s*\(/, "function literal"], [/\.bind\s*\(/, ".bind() call"], [/\bnext\s*\(/, "next() continuation"]];
const closuresIn = (src) => CLOSURE_SOURCES.filter(([re]) => re.test(src)).map(([, what]) => what);

test("R6: cinemaPost's live path allocates no closure", () => {
  const fn = body(post, "function cinemaPost(", "// have* is this frame's gate");
  const inner = fn.slice("function cinemaPost(".length);
  assert.deepEqual(closuresIn(inner), [], "no closure source in cinemaPost");
  assert.equal((fn.match(/cur === cineA \? cineB : cineA/g) || []).length, 2);
});

test("#10403 G3: the closure predicate rejects each closure source, not only arrows", () => {
  for (const [frag, what] of [
    ["runPass(m, rt, function () { return cur; });", "function literal"],
    ["const f = function step(x) { return x; };", "function literal"],
    ["list.forEach(function* () {});", "function literal"],
    ["const g = draw.bind(null, cur);", ".bind() call"],
    ["const h = (rt) => rt;", "arrow literal"],
  ]) assert.ok(closuresIn(frag).includes(what), `${what} caught in: ${frag}`);
  assert.deepEqual(closuresIn("runPass(m, cur === cineA ? cineB : cineA); const functional = binder; next = 1;"), [],
    "identifiers that merely contain function/bind are not closures");
});

/* #13513: the REAL tlx-post chain (tlx-post + tsl-post + tsl-aa, real three r187 node graphs) over a stub renderer that
 * draws nothing. Every shed, capture and pass below runs the shipped code; only the GPU and the clock are stand-ins. */
function postRig(opts = {}) {
  const clock = { now: 0 };
  const ctx = { Log: { info() {}, warn: opts.warn || (() => {}), error() {}, debug() {} }, localStorage: { getItem() { return null; } },
    performance: { now: () => clock.now }, URLSearchParams, location: { search: "" } };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ["js/render/three/tlx-util.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/three/tsl-viewport.js",
    "js/render/three/tsl-chunks.js", "js/render/three/tsl-gi.js", "js/render/three/tsl-aa.js", "js/render/three/tsl-post.js",
    "js/render/three/tlx-post-discard.js", "js/render/three/tlx-post.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const fixed = opts.fixedTargets !== false;
  const VP = fixed ? ctx.TLXShaders.viewport(THREE, THREE.TSL, { enabled: true }) : null;
  let target = null;
  const draws = [];   // { mat, rt, V } per stub draw: V is the blit's output size at draw time
  const renderer = { backend: { isWebGPUBackend: true, device: { features: new Set() } }, autoClear: true,
    domElement: { width: 844, height: 390 },
    setRenderTarget(t) { target = t; }, getRenderTarget() { return target; },
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, getMRT: () => null, setMRT() {} };
  let graph;
  const makeGraph = ctx.TLXShaders.post;
  ctx.TLXShaders.post = (...args) => (graph = makeGraph(...args));
  renderer.render = (q) => draws.push({ mat: q.material, rt: target, V: graph.blit.V ? graph.blit.V.size.value.toArray() : null });
  const post = ctx.TLXShaders.postChain(THREE, THREE.TSL, { renderer, isWebGPU: () => true, isMobile: fixed,
    chunks: ctx.TLXShaders.chunks(THREE, THREE.TSL), fixedTargets: fixed, vp: VP, shadow: null,
    wantSpatialUpscale: () => false, ...opts });
  const I = new THREE.Matrix4().toArray();
  const frame = { proj: I, invProj: I, invVP: I, viewProj: I, sunDir: [0, 1, 0], sunColor: [1, 1, 1], upVS: [0, 1, 0], eye: [0, 0, 0] };
  const quiet = { bloom: 0, carReflect: 0, reflect: 0, flareMul: 0 };
  const present = (o = quiet, f = {}) => { clock.now += 16; post.present(o, { ...frame, ...f }); };
  const SHED_FRAMES = Number(/const SHED_FRAMES = (\d+)/.exec(read("js/render/three/tlx-post.js"))[1]);
  const CAP_HOLD_MS = Number(/const CAP_HOLD_MS = (\d+)/.exec(read("js/render/three/tlx-post.js"))[1]);
  return { post, graph: () => graph, draws, clock, present, renderer, SHED_FRAMES, CAP_HOLD_MS };
}
const disposed = (rt) => { const s = { hit: false }; rt.addEventListener("dispose", () => { s.hit = true; }); return s; };

test("#13513 m3: the real capture shed drops cap8RT after SHED_FRAMES presents past CAP_HOLD_MS; a per-frame requester keeps it", () => {
  const r = postRig({ fixedTargets: false, vp: null, isMobile: false, hdrPeak: 2 });
  try {
    r.post.resize(320, 180);
    r.present();
    const cap = r.post.ldrTarget();
    assert.equal(cap.texture.name, "TLXPostCap8", "a half-float LDR is copied into the 8-bit capture target");
    const gone = disposed(cap);
    for (let i = 0; i < r.SHED_FRAMES + 2; i++) r.present();
    assert.equal(gone.hit, false, "inside CAP_HOLD_MS a pending read may still name it: held");
    r.clock.now += r.CAP_HOLD_MS;
    for (let i = 0; i < r.SHED_FRAMES; i++) r.present();
    assert.equal(gone.hit, true, "the one-off capture target is disposed");
    assert.notEqual(r.post.ldrTarget(), cap, "the next request allocates a fresh target");
    // The soft present asks every frame: the count never reaches SHED_FRAMES, whatever the clock says.
    const soft = r.post.ldrTarget(), kept = disposed(soft);
    for (let i = 0; i < 3 * r.SHED_FRAMES; i++) { r.clock.now += r.CAP_HOLD_MS; r.present(); assert.equal(r.post.ldrTarget(), soft); }
    assert.equal(kept.hit, false, "a per-frame requester keeps cap8RT");
  } finally { r.post.dispose(); }
});

test("#13513 m3: the real capture shed drops fxaaCaptureRT the same way after a direct-to-canvas capture", () => {
  const r = postRig({ fixedTargets: false, vp: null, isMobile: false });
  try {
    r.post.resize(320, 180);
    r.present();
    const cap = r.post.captureTarget();
    assert.equal(cap.texture.name, "TLXPostFXAACapture", "a direct FXAA present replays into the capture target");
    const gone = disposed(cap);
    for (let i = 0; i < r.SHED_FRAMES + 2; i++) r.present();
    assert.equal(gone.hit, false, "held inside CAP_HOLD_MS");
    r.clock.now += r.CAP_HOLD_MS;
    for (let i = 0; i < r.SHED_FRAMES; i++) r.present();
    assert.equal(gone.hit, true, "disposed after SHED_FRAMES presents past CAP_HOLD_MS");
    const soft = r.post.captureTarget(), kept = disposed(soft);
    for (let i = 0; i < 3 * r.SHED_FRAMES; i++) { r.clock.now += r.CAP_HOLD_MS; r.present(); assert.equal(r.post.captureTarget(), soft); }
    assert.equal(kept.hit, false, "a per-frame requester keeps it");
  } finally { r.post.dispose(); }
});

test("#15222: garage photo-focus presents, and direct garage frames, shed the capture target", () => {
  const r = postRig({ fixedTargets: false, vp: null, isMobile: false });
  try {
    r.post.resize(320, 180);
    assert.ok(r.post.photoFocusAvailable(), "the garage depth-focus path is live in this rig");
    const garage = () => r.present({ photoFocus: 0.5 }, { noEnv: true });
    const shoot = () => { garage(); const cap = r.post.captureTarget(); assert.equal(cap.texture.name, "TLXPostFXAACapture"); return [cap, disposed(cap)]; };
    for (const [name, frame] of [["photo focus", garage], ["direct", () => { r.clock.now += 16; r.post.shedCaptures(); }]]) {
      const [cap, gone] = shoot();
      for (let i = 0; i < r.SHED_FRAMES + 2; i++) frame();
      assert.equal(gone.hit, false, `${name}: held inside CAP_HOLD_MS`);
      assert.equal(r.post.captureTarget(), cap);
      r.clock.now += r.CAP_HOLD_MS;
      for (let i = 0; i < r.SHED_FRAMES - 1; i++) frame();
      assert.equal(gone.hit, false, `${name}: 8 presents, not only the hold`);
      frame();
      assert.equal(gone.hit, true, `${name}: disposed after SHED_FRAMES presents past CAP_HOLD_MS`);
    }
  } finally { r.post.dispose(); }
});

test("#15769: resolveBay is one FXAA draw to the canvas from the 8-bit bay target, and a capture replays it", () => {
  for (const fixedTargets of [false, true]) {
    const r = postRig({ fixedTargets, isMobile: true, ...(fixedTargets ? {} : { vp: null }) });
    const rt = new THREE.RenderTarget(844, 390, { type: THREE.UnsignedByteType });
    try {
      r.post.resize(422, 195, 844, 390);
      const mirror = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      r.post.setMirror(mirror, [20, 10, 80, 48], false, true);
      r.present();   // a race frame first: its smaller size must not leak into the bay's resolve
      const P = r.graph(), scene = r.post.sceneTarget();
      P.fxaa.U.bend.value.x = P.fxaa.U.lightBlend.value = P.fxaa.water.value.x = 0.5;   // a cockpit race frame's visor left on
      r.draws.length = 0;
      r.renderer.autoClear = "outer";
      r.post.resolveBay(rt);
      assert.deepEqual(r.draws.map((d) => [d.mat, d.rt]), [[P.fxaa.mat, null]], "one full-screen draw");
      assert.equal(P.fxaa.tex.value, rt.texture);
      assert.notEqual(rt.texture.type, scene.texture.type, "not the float scene target");
      assert.deepEqual(P.fxaa.U.texel.value.toArray(), [1 / 844, 1 / 390]);
      if (fixedTargets) assert.deepEqual(P.fxaa.V.size.value.toArray(), [844, 390]);
      assert.deepEqual([P.fxaa.U.mir.value, P.fxaa.U.bend.value.x, P.fxaa.U.lightBlend.value, P.fxaa.water.value.x], [0, 0, 0, 0], "no mirror, no visor");
      assert.equal(r.renderer.autoClear, "outer", "restored");
      assert.equal(r.post.captureTarget().texture.name, "TLXPostFXAACapture");
      assert.equal(r.draws.at(-1).mat, P.fxaa.mat, "the race's mirror inset is not drawn over the bay");
      assert.equal(P.fxaa.tex.value, rt.texture, "the replay reads the bay frame");
    } finally { rt.dispose(); r.post.dispose(); }
  }
});

test("#13513 m2: the real chain sheds the TAA history after SHED_FRAMES presents with TAA off", () => {
  let upscale = false;
  const warns = [];
  const r = postRig({ fixedTargets: false, vp: null, isMobile: false, hdrPeak: 2, traa: true, wantSpatialUpscale: () => upscale, warn: (...a) => warns.push(a.join(" ")) });
  try {
    r.post.resize(320, 180);
    assert.deepEqual(warns, [], "the TRAA controller built");
    assert.equal(r.post.state().aa.traa, true);
    for (let i = 0; i < 3; i++) r.present();
    assert.equal(r.post.state().aa.taa, true, "TAA presented");
    assert.equal(r.post.state().aa.state.held, true, "the history pair is held while TAA presents");
    upscale = true;   // spatial upscale claims the final pass: TAA off
    for (let i = 0; i < r.SHED_FRAMES - 1; i++) r.present();
    assert.equal(r.post.state().aa.taa, false);
    assert.equal(r.post.state().aa.state.held, true, "a spell under SHED_FRAMES keeps the pair");
    r.present();
    assert.equal(r.post.state().aa.state.held, false, "the SHED_FRAMES-th TAA-off present frees the history");
    upscale = false; r.present();
    assert.equal(r.post.state().aa.state.held, true, "the next TAA present re-allocates it");
  } finally { r.post.dispose(); }
});

test("#13513 m1: in phys mode cap8 blits the logical rect with B.V set to the cap8RT size, then restores B.V", () => {
  const r = postRig({ hdrPeak: 2 });
  try {
    r.post.resize(422, 194, 844, 390);
    r.present();
    const B = r.graph().blit;
    B.V.size.value.set(7, 9);   // a stale size from an earlier blit
    r.draws.length = 0;
    const cap = r.post.ldrTarget();
    assert.equal(cap.texture.name, "TLXPostCap8");
    assert.deepEqual([cap.width, cap.height], [422, 194], "sized to the logical rect, not the 844x390 allocation");
    const pass = r.draws.filter((d) => d.rt === cap);
    assert.equal(pass.length, 1, "one cap8 pass");
    assert.equal(pass[0].mat, B.mat);
    assert.deepEqual(pass[0].V, [cap.width, cap.height], "B.V equals the cap8RT size during the cap8 pass");
    assert.deepEqual(B.V.size.value.toArray(), [7, 9], "B.V restored after the pass");
  } finally { r.post.dispose(); }
});

test("R7: TAA history resize goes through ctx.rtSetSize so rtResizes counts it", () => {
  assert.match(post, /ownRT, rtSetSize, trackMaterial/);
  assert.match(aa, /ctx\.rtSetSize\(hist\[0\], w, h\); ctx\.rtSetSize\(hist\[1\], w, h\)/);
});

/* #7420: the bloom up-passes keep their additive blend under the scene's ssrTag MRT. present() runs the post chain
 * with the MRT still set; three's WebGPU pipeline takes each attachment's blend from MRTNode.getBlendMode(texture.name)
 * and only "output" maps to the material blend. The live A/B is the GPU census. */
const tsl = fs.readFileSync(path.join(ROOT, "vendor/three-0.187.0/three.tsl.min.js"), "utf8");
const gpu = fs.readFileSync(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js"), "utf8");
test("every bloom level target is named \"output\" before it joins bloomLv", () => {
  const fn = body(post, "function ensureBloom()", "return nLv > 0;");
  const name = fn.indexOf('rt.texture.name = "output"'), push = fn.indexOf("bloomLv.push({ rt");
  assert.ok(name > 0, "ensureBloom names the level texture");
  assert.ok(push > name, "named before it is pushed (every level, both formats)");
  assert.match(fn, /const rt = bloom11 \?[^\n]*\n[\s\S]*rt\.texture\.name = "output"/, "the name follows the one makeRT line");
});

test("the up-passes that need the blend still draw into bloomLv targets", () => {
  assert.match(post, /runPass\(up\.mat, bloomLv\[i - 1\]\.rt, i > 1\)/);
});

test("vendor three: MRT keeps material blend only for the \"output\" name", () => {
  // MRTNode constructor: blendModes = { output: <MaterialBlending mode> }; getBlendMode(name) falls back to NoBlending.
  assert.match(tsl, /this\.blendModes=\{output:(\w+)\}/, "default blend map keys \"output\" only");
  assert.match(tsl, /getBlendMode\(e\)\{return this\.blendModes\[e\]\|\|\w+\}/, "lookup by attachment name with a fallback");
  // WebGPU pipeline: scene MRT remains the fallback, keyed by the attachment texture's name (patch 22 prefers material.mrtNode first).
  assert.match(gpu, /getBlendMode\(\w+\.name\)/, "pipeline keys blend by the attachment texture's name");
});
