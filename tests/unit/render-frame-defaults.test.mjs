// #7141 (#6479 rows 2+4): one frame-defaults table and one software-renderer classifier for GLX and TLX/TSL.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { bootGlx } from "../helpers/glx-mock.mjs";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const ctx = vm.createContext({ window: undefined, console, Log: { warn() {} } });
for (const f of ["js/lighting/knobs.js", "js/render/shared/post-common.js"])
  vm.runInContext(read(f) + "\n;", ctx, { filename: absSrc(f) });
const P = vm.runInContext("PostCommon", ctx);

test("software-renderer classifier: the union verdict over the named software renderers", () => {
  const soft = ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)",
    "Mesa lavapipe", "Google SwiftShader Subzero", "Microsoft Basic Render Driver", "GDI Generic", "softpipe", "Software Rasterizer"];
  for (const n of soft) assert.equal(P.isSoftwareRenderer(n), true, n);
  // a bare "soft" (Microsoft's real D3D12 adapters, Apple GPUs) is hardware
  for (const n of ["ANGLE (Microsoft, NVIDIA GeForce RTX 4070 Direct3D11)", "Apple GPU", "Adreno (TM) 740", "", null, undefined])
    assert.equal(P.isSoftwareRenderer(n), false, String(n));
});

test("frame defaults: fogColor is the TLX value; a present field, even 0, wins", () => {
  assert.deepEqual([...P.FRAME_DEFAULTS.fogColor], [0.04, 0.04, 0.06]);
  assert.deepEqual([...P.frameDefault({}, "fogColor")], [0.04, 0.04, 0.06]);
  assert.deepEqual([...P.frameDefault(null, "skyZenith")], [0.18, 0.40, 0.78]);
  assert.equal(P.frameDefault({ cloud: 0 }, "cloud"), 0);
  assert.equal(P.frameDefault({ cloudSpeed: 0 }, "cloudSpeed"), 0);
  assert.equal(P.frameDefault({}, "cloudSpeed"), 1);
  assert.deepEqual([...P.frameDefault({ fogColor: [1, 0, 0] }, "fogColor")], [1, 0, 0]);
});

test("every frame field the backends default is produced by game.js's frame builder or atmosphere.js", () => {
  const game = read("js/game.js");
  const a = game.indexOf("  frame = {\n    trackId: def.id");
  assert.ok(a > 0, "the game.js frame builder moved");
  const literal = game.slice(a, game.indexOf("\n  };", a));
  const atmo = read("js/lighting/atmosphere.js");
  for (const k of Object.keys(P.FRAME_DEFAULTS)) {
    const made = new RegExp("\\b" + k + "\\s*:").test(literal) || new RegExp("frame\\." + k + "\\s*=[^=]").test(game + atmo);
    assert.ok(made, k + " has a producer in the frame builder");
  }
  for (const v of Object.values(P.FRAME_DEFAULTS)) if (typeof v === "object") assert.ok(Object.isFrozen(v), "shared default arrays are frozen");
});

// Each backend answers alone: a scan of the three files joined together lets one backend's read stand for all.
const LIT_UNIFORM = { fogColor: "uFogColor", ambientSky: "uAmbSky", ambientGround: "uAmbGround", skyZenith: "uSkyZenith",
  skyHorizon: "uSkyHorizon", cloud: "uCloudCover", cloudSpeed: "uCloudSpeed" };
const DEFAULTS = Object.fromEntries(Object.entries(P.FRAME_DEFAULTS).map(([k, v]) => [k, typeof v === "number" ? [v] : [...v]]));
const MISSING = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, undefined]));
// Unlike every default, so a value left over from this frame cannot pass for one.
const OTHER = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, v.length === 1 ? 0.5 : [0.9, 0.8, 0.7]]));

test("GLX uploads each frame default to its lit uniform, and clears to the fog default", () => {
  assert.deepEqual(Object.keys(LIT_UNIFORM).sort(), Object.keys(DEFAULTS).sort(), "every frame default has a lit uniform here");
  // GLX's lit pass takes the ambient pair from the frame as is: only its decal and particle light has the default,
  // and begin() throws without the pair. No frame gets that far without it, so the pair stays present here.
  const ambient = { ambientSky: OTHER.ambientSky, ambientGround: OTHER.ambientGround };
  const h = bootGlx();
  h.GLX.begin(h.frame(OTHER));
  h.reset();
  h.GLX.begin(h.frame({ ...MISSING, ...ambient }));
  for (const [k, u] of Object.entries(LIT_UNIFORM).filter(([k]) => !(k in ambient))) {
    const sent = h.calls.filter(([name, a]) => /^uniform\d/.test(name) && a[0] && a[0].name === u).map(([, a]) => (a[1].length ? [...a[1]] : a.slice(1)));
    assert.deepEqual(sent, [DEFAULTS[k]], `GLX ${u} for a frame without ${k}`);
  }
  const clears = h.calls.filter(([name]) => name === "clearColor").map(([, a]) => a.slice(0, 3));
  assert.ok(clears.length > 0, "begin() clears");
  for (const c of clears) assert.deepEqual(c, DEFAULTS.fogColor, "GLX clear colour for a frame without fogColor");
});

test("TLX uploads each frame default to its lit uniform, and its background falls back to the fog default", async () => {
  installThreeGlobals();
  globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
  const THREE = await import(new URL("../../vendor/three-0.187.0/three.webgpu.min.js", import.meta.url).href);
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/assets.js",
    "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
    vm.runInThisContext(read(f), { filename: absSrc(f) });
  const S = globalThis.TLXShaders;
  const lit = S.lit(THREE, THREE.TSL, { chunks: S.chunks(THREE, THREE.TSL), maxLights: 16 });
  lit.updateFrame(OTHER);
  lit.updateFrame(MISSING);
  for (const [k, u] of Object.entries(LIT_UNIFORM)) {
    const v = lit.uniforms[u[1].toLowerCase() + u.slice(2)].value;
    assert.deepEqual(typeof v === "number" ? [v] : v.toArray(), DEFAULTS[k], `TLX ${u} for a frame without ${k}`);
  }
  // begin() needs a real three renderer, so only its background block runs: the statements down to setRGB, verbatim.
  const tlx = read("js/render/three/tlx.js");
  const a = tlx.indexOf("const z = frame && frame.skyZenith;"), end = "scene.background.setRGB(f[0], f[1], f[2]);";
  const b = tlx.indexOf(end, a);
  assert.ok(a > 0 && b > a && b - a < 400, "tlx.js begin(): the background block moved; re-pin this slice");
  const background = (frame) => {
    let rgb = null;
    vm.runInNewContext(tlx.slice(a, b + end.length), { frame, PostCommon: P, scene: { background: { setRGB: (...c) => { rgb = c; } } } },
      { filename: absSrc("js/render/three/tlx.js") });
    return rgb;
  };
  assert.deepEqual(background(OTHER), OTHER.skyZenith, "TLX background is the frame's skyZenith");
  assert.deepEqual(background({ fogColor: OTHER.fogColor }), OTHER.fogColor, "TLX background without skyZenith is the frame's fog");
  assert.deepEqual(background(MISSING), DEFAULTS.fogColor, "TLX background without either is the fog default");
});

test("GLX, TLX and TSL read PostCommon, not their own copies; WGX stays frozen with its own fogColor", () => {
  for (const f of ["js/render/glx/glx.js", "js/render/three/tlx.js", "js/render/three/tsl-lit.js"]) {
    const s = read(f);
    assert.ok(!/swiftshader\|llvmpipe/.test(s), f + ": classifier regex pasted");
    assert.ok(!/\[0\.04, 0\.04, 0\.06\]/.test(s), f + ": fogColor default pasted");
  }
  assert.match(read("js/render/glx/glx.js"), /PostCommon\.isSoftwareRenderer/);
  assert.match(read("js/render/three/tlx.js"), /PostCommon\.isSoftwareRenderer/);
  assert.match(read("js/render/webgpu/wgx.js"), /\|\| \[0\.5,0\.6,0\.7\]/);   // D-049: the pin records the difference
});
