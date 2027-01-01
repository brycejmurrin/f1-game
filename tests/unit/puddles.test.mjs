// puddles — the standing-water mask is ONE piece of math in three shading
// languages. js/render/shared/puddles.js is the reference (constants K and
// mask()); GLX glsl-lit.js, TLX tsl-lit.js and WGX wgsl-chunks.js hand-port it.
// This file pins (1) the reference's behaviour and sample values, and (2) every
// constant of it in each backend's wet block, plus the PUDDLES knob plumbing.
// A constant that drifts on one backend is a different wet race there and
// nothing else notices (docs/ARCHITECTURE.md §Cross-backend parity).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import * as THREE from "../../vendor/three-0.187.0/three.webgpu.min.js";

function loadPuddles() {
  const ctx = {};
  vm.runInNewContext(read("js/core/mat4.js") + "\n" + read("js/render/shared/puddles.js") + "\nthis.Puddles = Puddles;", ctx);
  return ctx.Puddles;
}
const P = loadPuddles();
const K = P.K;

test("GLX key GGX follows the final ripple normal while diffuse keeps its original normal", () => {
  const src = read("js/render/glx/shaders/glsl-lit.js").replace(/\/\/[^\n]*/g, "");
  const ripple = src.indexOf("N = normalize(N + vec3(rg.x");
  const key = src.indexOf("float keySpecNoL =");
  assert.ok(ripple > 0 && key > ripple, "key incidence is evaluated after ripple perturbation");
  assert.ok(src.indexOf("float NoL =") < ripple, "diffuse incidence remains before ripple perturbation");
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const normalize = (v) => v.map((x) => x / Math.hypot(...v));
  const evalScalar = (name, values) => {
    const expr = src.match(new RegExp(`float ${name} = ([^;]+);`))?.[1];
    assert.ok(expr, `shader declares ${name}`);
    return new Function(...Object.keys(values), "dot", "max", `return ${expr};`)
      (...Object.values(values), dot, Math.max);
  };
  const keyBlock = src.slice(src.indexOf("if (keySpecNoL > 0.0)"), src.indexOf("float ccSaaVar ="));
  // Evaluate the shipped key-light expressions with recording stubs: GGX terms take the
  // ripple-normal inputs, and both lit paths scale by keySpecNoL/NoL * shadow * uKeyMul.
  const evalDecl = (block, decl, values) => {
    const expr = block.match(new RegExp(`${decl} = ([^;]+);`))?.[1];
    assert.ok(expr, `shader declares ${decl}`);
    return new Function(...Object.keys(values), `return ${expr};`)(...Object.values(values));
  };
  const args = (...a) => a;
  assert.deepEqual(evalDecl(keyBlock, "float D", { D_GGX: args, keySpecNoH: "H", a: "a" }), ["H", "a"]);
  assert.deepEqual(evalDecl(keyBlock, "float Vis", { V_SmithGGX: args, keySpecNoV: "V", keySpecNoL: "L", a: "a" }), ["V", "L", "a"]);
  const lit = { shadow: 0.4, uKeyMul: 3 };
  assert.equal(evalDecl(keyBlock, "vec3 specCol", { D: 1, Vis: 1, F: 1, uSunColor: 1, keySpecNoL: 0.5, ...lit }), 0.5 * 0.4 * 3);
  assert.equal(evalDecl(src, "float litNoL", { NoL: 0.5, ...lit }), 0.5 * 0.4 * 3);
  const L = [0, 1, 0], V = normalize([0.2, 1, 0]), H = normalize(L.map((x, i) => x + V[i]));
  const flat = { N: L, L, V, H }, rippled = { ...flat, N: normalize([0.05, 1, 0]) };
  for (const name of ["keySpecNoL", "keySpecNoH", "keySpecNoV"]) {
    assert.notEqual(evalScalar(name, flat), evalScalar(name, rippled), `${name} responds to the ripple normal`);
  }
  // A dry surface retains the previous key inputs exactly.
  assert.equal(evalScalar("keySpecNoL", flat), evalScalar("NoL", flat));
  assert.equal(evalScalar("keySpecNoV", flat), evalScalar("NoV", flat));
});

// GLSL/WGSL spell a float with a decimal point; "1.0" not "1".
const fl = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

test("TLX key GGX follows the final ripple normal like GLX: keySpec terms after the ripple, gate and lit scale match (#7672)", () => {
  const src = read("js/render/three/tsl-lit.js").replace(/\/\/[^\n]*/g, "");
  const ripple = src.indexOf("N.assign(normalize(N.add(vec3(rg.x");
  const key = src.indexOf("const keySpecNoL = max(dot(N, L), 0.0)");
  assert.ok(ripple > 0 && key > ripple, "TLX key incidence is evaluated after the ripple perturbation");
  assert.ok(src.indexOf("const NoL = max(dot(N, L), 0.0)") < ripple, "diffuse incidence remains before the ripple");
  // The sun shadow gate keeps the taps alive for a fragment the ripple tilts toward the sun (GLX: NoL || keySpecNoL || clearcoat).
  assert.match(src, /If\(NoL\.greaterThan\(0\.0\)\.or\(keySpecNoL\.greaterThan\(0\.0\)\)\.or\(clearcoat\.greaterThan\(0\.001\)\), \(\) => \{\s*if \(!sampleShadow\)/, "TLX shadow gate");
  const i = src.indexOf("If(keySpecNoL.greaterThan(0.0), () => {");
  assert.ok(i > key, "the sun spec block is gated on keySpecNoL");
  const block = src.slice(i, src.indexOf("const ccSaaVar", i));
  // One ordered pin: NoH/NoV recomputed from the final N feed D, Vis and the lit scale (GLX specCol).
  assert.match(block, /keySpecNoH = max\(dot\(N, H\), 0\.0\);\s*const keySpecNoV = max\(dot\(N, V\), 1e-4\);\s*const D = D_GGX\(keySpecNoH, a\);\s*const Vis = V_SmithGGX\(keySpecNoV, keySpecNoL, a, smithViewRoot\(keySpecNoV, a\)\);[\s\S]*?\.mul\(keySpecNoL\.mul\(shadow\)\.mul\(U\.keyMul\)\)/);
  assert.doesNotMatch(block, /\b(?:NoH|NoV|NoL|litNoL)\b(?!\s*:)/, "no pre-ripple sun term reaches the sun spec");
});

test("WET_ON is tied to the tyre model: puddles show before standing water bites, and are full where aquaplaning depth is (#7672)", () => {
  // The intent: what the driver SEES must warn ahead of what the tyres FEEL. Puddles start
  // growing at WET_ON, below TyreModel.AQUA_WET (the wetness where aquaplaning depth starts,
  // = RAIN, the full-wet tread line) and above WET_ROAD (a merely wet road shows no pools);
  // they are fully grown at WET_FULL = 1, where aquaDepth is 1. Moving either constant on
  // one side without the other fails here.
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  ctx.Log = { info() {}, warn() {}, error() {}, debug() {}, scope: () => ctx.Log };
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/physics/tyre-model.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const T = vm.runInContext("TyreModel", ctx);
  assert.equal(T._t.AQUA_WET, T.RAIN, "standing water starts on the full-wet line");
  assert.ok(K.WET_ON > T._t.WET_ROAD, `WET_ON ${K.WET_ON} sits above the wet-road line ${T._t.WET_ROAD}`);
  assert.ok(K.WET_ON < T._t.AQUA_WET, `WET_ON ${K.WET_ON} leads the aquaplaning line ${T._t.AQUA_WET}`);
  assert.equal(K.WET_FULL, 1, "puddles fully grown where aquaDepth reaches 1");
  // At the aquaplaning onset the pools are already visible somewhere on the ribbon edge.
  let seen = 0;
  for (let i = 0; i < 400; i++) seen = Math.max(seen, P.mask(i * 3.7 - 600, i * -2.3 + 140, { wetness: T._t.AQUA_WET, lat: 1, downhill: 0.2 }));
  assert.ok(seen > 0, "puddles are visible at AQUA_WET");
});

test("SSR receivers: porous ground keeps damp shading without borrowing the road mirror", () => {
  const glx = read("js/render/glx/shaders/glsl-lit.js");
  const post = read("js/render/glx/shaders/glsl-post.js");
  // Evaluate the shader's actual scalar expressions, not a second tag encoder.
  const porousExpr = glx.match(/float porous = ([^;]+);/)[1];
  const receiverExpr = glx.match(/float receiverTag = ([^;]+);/)[1];
  const carExpr = glx.match(/outColor = vec4\(color, (carPaint[^;]+)\);/)[1];
  const porous = new Function("wmid", `return ${porousExpr};`);
  const receiver = new Function("porous", "uAlpha", `return ${receiverExpr};`);
  const tag = (id, alpha = 1, carPaint = 0) => new Function("carPaint", "uAlpha", "receiverTag", `return ${carExpr};`)
    (carPaint, alpha, receiver(porous(id), alpha));
  const smoothstep = (lo, hi, x) => { const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
  const roadExpr = post.match(/float roadPx = ([^;]+);/)[1].replace(/scn\.a/g, "tag");
  const road = new Function("tag", "smoothstep", `return ${roadExpr};`);
  for (let id = 0; id <= 16; id++) {
    const excluded = [6, 8, 9, 10, 11].includes(id);
    assert.equal(tag(id), excluded ? 0.75 : 1, `material ${id} opaque tag`);
    assert.equal(road(tag(id), smoothstep), excluded ? 0 : 1, `material ${id} road receiver`);
    assert.equal(tag(id, 0.4), 0.4, "fractional alpha is not replaced by receiver metadata");
  }
  assert.equal(tag(20, 1, 1), 0.35, "car-paint metadata is unchanged");
  assert.equal(road(tag(20, 1, 1), smoothstep), 0, "car paint uses the CAR slider, not the road term");
  assert.equal(road(0.8125, smoothstep), 0, "one eligible MSAA sample among three porous samples cannot polish the edge");
  assert.equal(road(0.75, smoothstep), 0, "fully porous pixels remain excluded after filtering");

  // TLX attachment/opacity behavior is exercised with real material objects in
  // tlx-hunt3.test.mjs. Backend compilation and actual captures cover shader wiring.
});

test("reference: no puddles below road wetness 0.6, and none with the knob at 0", () => {
  for (let i = 0; i < 400; i++) {
    const x = i * 3.7 - 600, z = i * -2.3 + 140;
    for (const lat of [null, 0, 0.6, -1, 1])
      assert.equal(P.mask(x, z, { wetness: 0.6, lat, downhill: 0.2 }), 0, `wetness 0.6 at ${x},${z}`);
    assert.equal(P.mask(x, z, { wetness: 1, amount: 0, lat: 1 }), 0);
  }
});

test("reference: puddles grow with wetness and shrink back to their deepest spots when drying", () => {
  const pts = [];
  for (let i = 0; i < 3000; i++) pts.push([(i % 60) * 1.9 - 50, Math.floor(i / 60) * 2.1 - 40]);
  const cover = (w) => pts.filter(([x, z]) => P.mask(x, z, { wetness: w, lat: 0.9 }) > 0.05).length / pts.length;
  const c = [0.65, 0.75, 0.85, 1.0].map(cover);
  for (let i = 1; i < c.length; i++) assert.ok(c[i] > c[i - 1], `coverage grows with wetness: ${c.join(", ")}`);
  assert.ok(c[3] > 0.15 && c[3] < 0.75, `a soaked gutter is pooled, not a lake: ${c[3]}`);
  // monotone per point: drying never adds water anywhere
  for (const [x, z] of pts.slice(0, 500)) {
    let prev = 1;
    for (const w of [1, 0.9, 0.8, 0.7, 0.62]) {
      const m = P.mask(x, z, { wetness: w, lat: 0.9 });
      assert.ok(m <= prev + 1e-12, `drying grew a puddle at ${x},${z}`); prev = m;
    }
  }
  // the spots still wet at 0.7 are the deepest: they were full at 1.0
  const late = pts.filter(([x, z]) => P.mask(x, z, { wetness: 0.7, lat: 0.9 }) > 0.01);
  assert.ok(late.length > 0, "something is still wet at 0.7");
  for (const [x, z] of late) assert.ok(P.mask(x, z, { wetness: 1, lat: 0.9 }) > 0.9, "a late puddle is a deep spot");
});

test("reference: the crown drains, the gutter and the low side of a camber hold water", () => {
  const pts = [];
  for (let i = 0; i < 4000; i++) pts.push([(i % 80) * 1.3, Math.floor(i / 80) * 1.7]);
  const sum = (o) => pts.reduce((a, [x, z]) => a + P.mask(x, z, Object.assign({ wetness: 1 }, o)), 0);
  const crown = sum({ lat: 0 }), edge = sum({ lat: 0.95 });
  assert.ok(edge > crown * 4, `edge ${edge.toFixed(1)} vs crown ${crown.toFixed(1)}`);
  // downhill > 0: the +x side lies lower
  assert.ok(sum({ lat: 0.9, downhill: 0.1 }) > sum({ lat: -0.9, downhill: 0.1 }), "the low side pools");
  assert.equal(P.pool(null, 0.3), 1, "off the ribbon the field is unweighted");
});

test("reference: pinned sample values (a change here is a look change on all three backends)", () => {
  // Recorded from the reference on 2026-10-14. Regenerate only for an intended
  // look change, and port that change to all three shaders with it.
  // [x, z, lat (null = off the ribbon), wetness, mask]
  const PINS = [
    [-122.49, 36.07, 0.95, 1, 0.9347306],
    [-44.98, -7.86, null, 0.9, 0.07105629],
    [-41.61, -9.77, -0.9, 0.8, 0.25133344],
    [-14.65, -25.05, 0.7, 1, 0.15258625],
    [-11.28, -26.96, 1, 0.9, 0.65792155],
    [15.68, -42.24, 0.95, 0.8, 0.47567537],
    [0, 0, 0, 1, 0],
  ];
  for (const [x, z, lat, w, want] of PINS) {
    const got = P.mask(x, z, { wetness: w, lat });
    assert.ok(Math.abs(got - want) < 1e-6, `mask(${x}, ${z}, lat ${lat}, w ${w}) = ${got}, pinned ${want}`);
  }
  assert.equal(P.hash21(1, 0), 0.2799530029296875, "the f32-emulated surface hash");
  for (let i = 0; i < 200; i++) { const v = P.field(i * 5.3, i * -7.1); assert.ok(v >= 0 && v <= 1, `field in range: ${v}`); }
});

// The puddle segment of each backend's wet block.
const seg = (file, start, end) => {
  const src = read(file); const i = src.indexOf(start);
  assert.ok(i >= 0, `${file}: ${start}`); const j = src.indexOf(end, i);
  assert.ok(j > i, `${file}: ${end} after ${start}`); return src.slice(i, j);
};
const GLX = seg("js/render/glx/shaders/glsl-lit.js", "STANDING-WATER PUDDLES (2026-10-14)", "RAIN RIPPLES");
const TLX = seg("js/render/three/tsl-lit.js", "STANDING-WATER PUDDLES (2026-10-14)", "RAIN RIPPLES");
const WGX = seg("js/render/webgpu/wgsl-chunks.js", "STANDING-WATER PUDDLES (2026-10-14)", "RAIN RIPPLES");

test("parity: the mask's field, road weight and growth carry the reference constants on GLX, TLX and WGX", () => {
  const f = fl;
  assert.ok(GLX.includes(`vnoise(vWorldPos.xz * ${K.F1} + ${K.O1}) * ${K.W1.toFixed(2)} + vnoise(vWorldPos.xz * ${K.F2} + ${K.O2}) * ${K.W2.toFixed(2)}`), "GLX field");
  assert.ok(WGX.includes(`svnoise(in.wpos.xz * ${K.F1} + vec2<f32>(${K.O1})) * ${K.W1.toFixed(2)} + svnoise(in.wpos.xz * ${K.F2} + vec2<f32>(${K.O2})) * ${K.W2.toFixed(2)}`), "WGX field");
  assert.ok(TLX.includes(`vnoise(wp.xz.mul(${K.F1}).add(${K.O1})).mul(${K.W1.toFixed(2)}).add(vnoise(wp.xz.mul(${K.F2}).add(${K.O2})).mul(${K.W2.toFixed(2)}))`), "TLX field");
  const weight = `mix(${K.POOL_C}, ${K.POOL_E}, smoothstep(${K.EDGE_LO}, ${K.EDGE_HI}, abs(lat))) * clamp(1.0 + downhill * lat * ${f(K.CAMBER)}, ${K.CAMBER_LO}, ${K.CAMBER_HI})`;
  assert.ok(GLX.includes(weight), "GLX road weight"); assert.ok(WGX.includes(weight), "WGX road weight");
  assert.ok(TLX.includes(`mix(float(${K.POOL_C}), float(${K.POOL_E}), smoothstep(${K.EDGE_LO}, ${K.EDGE_HI}, abs(lat))).mul(clamp(float(1.0).add(downhill.mul(lat).mul(${f(K.CAMBER)})), ${K.CAMBER_LO}, ${K.CAMBER_HI}))`), "TLX road weight");
  assert.ok(GLX.includes(`clamp(smoothstep(${K.WET_ON}, ${f(K.WET_FULL)}, uWetness) * uPuddles, 0.0, 1.0)`), "GLX growth");
  assert.ok(WGX.includes(`clamp(smoothstep(${K.WET_ON}, ${f(K.WET_FULL)}, wetness) * F.params10.y, 0.0, 1.0)`), "WGX growth");
  // TLX grows on wL, the per-sector road wetness at the fragment (#6909 phase 2); GLX/WGX keep the global value.
  assert.ok(TLX.includes(`clamp(smoothstep(${K.WET_ON}, ${f(K.WET_FULL)}, wL).mul(U.puddles), 0.0, 1.0)`), "TLX growth");
  assert.ok(GLX.includes(`float plo = ${f(K.THR)} - ${K.THR_GROW} * pg;`), "GLX threshold");
  assert.ok(WGX.includes(`let plo = ${f(K.THR)} - ${K.THR_GROW} * pg;`), "WGX threshold");
  assert.equal(K.THR, 1, "TLX writes the threshold as pg.mul(THR_GROW).oneMinus(), which assumes THR = 1");
  assert.ok(TLX.includes(`pg.mul(${K.THR_GROW}).oneMinus()`), "TLX threshold");
  assert.ok(GLX.includes(`smoothstep(plo, plo + ${K.SOFT.toFixed(2)}, pn * pool) * pg * upFace`), "GLX mask");
  assert.ok(WGX.includes(`smoothstep(plo, plo + ${K.SOFT.toFixed(2)}, pn * pool) * pg * upFace * (1.0 - porous)`), "WGX mask");
  assert.ok(TLX.includes(`smoothstep(plo, plo.add(${K.SOFT.toFixed(2)}), pn.mul(pool)).mul(pg).mul(upFace).mul(porous.oneMinus())`), "TLX mask");
  // GLX gates porous ground (and zero weights) around the whole block since perf hunt 4: porous is 0|1,
  // so `porous < 0.5` is the old `puddle *= 1.0 - porous`.
  assert.match(read("js/render/glx/shaders/glsl-lit.js"), /if \(pg > 0\.0 && upFace > 0\.0 && porous < 0\.5\) \{/);
});

test("parity: inside a puddle — near-zero roughness, darker albedo, a stronger mirror — on all three", () => {
  const glx = read("js/render/glx/shaders/glsl-lit.js"), tlx = read("js/render/three/tsl-lit.js"), wgx = read("js/render/webgpu/wgsl-chunks.js");
  const d = K.DARK.toFixed(2), r = K.ROUGH.toFixed(2), e = K.ENV.toFixed(2);
  assert.ok(glx.includes(`albedo *= mix(1.0, ${d}, puddle);`), "GLX dark");
  assert.ok(wgx.includes(`albedo = albedo * mix(1.0, ${d}, puddle);`), "WGX dark");
  assert.ok(tlx.includes(`albedo.mulAssign(mix(float(1.0), float(${d}), puddle));`), "TLX dark");
  assert.ok(glx.includes(`rough = mix(rough, ${r}, puddle);`), "GLX rough");
  assert.ok(wgx.includes(`rough = mix(rough, ${r}, puddle);`), "WGX rough");
  assert.ok(tlx.includes(`rough.assign(mix(rough, ${r}, puddle));`), "TLX rough");
  assert.ok(glx.includes(`envBlend = max(envBlend, max(wetSheen * 0.55, puddle * ${e}));`), "GLX env floor");
  assert.ok(wgx.includes(`envBlend = max(envBlend, max(wetSheen * 0.55, puddle * ${e}));`), "WGX env floor");
  assert.ok(tlx.includes(`envBlend.assign(max(envBlend, max(wetSheen.mul(0.55), puddle.mul(${e}))));`), "TLX env floor");
  const k = K.ENV_KEEP;
  assert.ok(glx.includes(`envColor * (1.0 - wetSheen * 0.45 * (1.0 - puddle * ${k}))`), "GLX sky keep");
  assert.ok(wgx.includes(`envColor * (1.0 - wetSheen * 0.45 * (1.0 - puddle * ${k}))`), "WGX sky keep");
  assert.ok(tlx.includes(`envColor.mul(wetSheen.mul(0.45).mul(puddle.mul(${k}).oneMinus()).oneMinus())`), "TLX sky keep");
  // the old single-octave, wetness-scaled mask is gone everywhere
  for (const [n, s] of [["GLX", glx], ["TLX", tlx], ["WGX", wgx]]) {
    assert.ok(!/0\.48, 0\.88/.test(s), `${n} still carries the pre-2026-10-14 threshold`);
    assert.ok(!/mix\(rough, 0\.06, puddle\)|mix\(rough, 0\.06, puddle\)\)/.test(s), `${n} still uses the old 0.06 puddle roughness`);
  }
  // WGX hoists puddle so the env mirror (outside the wet block) can read it
  assert.match(wgx, /var puddle = 0\.0;/);
  // dry frames pay nothing: the whole mask sits under the wetness gate
  assert.ok(glx.indexOf("if (uWetness > 0.001 && !classifiedCar)") < glx.indexOf("STANDING-WATER PUDDLES (2026-10-14)"));
  assert.ok(wgx.indexOf("if (wetness > 0.001 && !classifiedCar)") < wgx.indexOf("STANDING-WATER PUDDLES (2026-10-14)"));
  // TLX gates on wetMax (the global and every sector slot, #6909 phase 2): still uniform, still 0 on a dry lap.
  assert.ok(tlx.indexOf("If(U.wetMax.greaterThan(0.001).and(classifiedCar.not())") < tlx.indexOf("STANDING-WATER PUDDLES (2026-10-14)"));
});

test("parity: the reference hash is the surface hash the three shaders sample", () => {
  const ref = read("js/render/shared/puddles.js");
  for (const c of ["123.34", "456.21", "45.32"]) assert.ok(ref.includes(c), `reference hash carries ${c}`);
  assert.match(read("js/render/glx/shaders/glsl-chunks.js"), /float hash21\(vec2 p\) \{\s*p = fract\(p \* vec2\(123\.34, 456\.21\)\);\s*p \+= dot\(p, p \+ 45\.32\);/);
  assert.match(read("js/render/webgpu/wgsl-chunks.js"), /fn hash21\(p_in: vec2<f32>\) -> f32 \{\s*var p = fract\(p_in \* vec2<f32>\(123\.34, 456\.21\)\);\s*p = p \+ dot\(p, p \+ 45\.32\);/);
  assert.match(read("js/render/three/tsl-chunks.js"), /fract\(p2\.mul\(vec2\(123\.34, 456\.21\)\)\)\.toVar\(\);\s*p\.addAssign\(dot\(p, p\.add\(45\.32\)\)\);/);
});

test("the PUDDLES knob reaches every backend", () => {
  const src = read("js/lighting/knobs.js");
  const m = src.match(/\{ id: "puddles",[^\n]*\}/);
  assert.ok(m, "TUNE_DEFS has a puddles row");
  assert.match(m[0], /def: 1\.0/); assert.match(m[0], /u: "uPuddles"/); assert.match(m[0], /min: 0, max: 2/);
  const glx = read("js/render/glx/glx.js");
  assert.match(glx, /"uWetDark", "uPuddles"/, "GLX looks the uniform up");
  assert.match(glx, /uf1\(litU\.uPuddles,\s*_litUf,\s*"puddles",\s*PostCommon\.knob\(T, "puddles"\)\)/, "GLX uploads uPuddles (TUNE_DEFS def 1, #6499)");
  assert.match(read("js/render/glx/shaders/glsl-lit.js"), /uniform float uPuddles;/);
  const tlx = read("js/render/three/tsl-lit.js");
  assert.match(tlx, /puddles:\s+uniform\(1\.0\)/); assert.match(tlx, /uf1\(U\.puddles, k\("puddles"\)\)/, "TLX updates U.puddles");
  assert.match(read("js/render/webgpu/wgx.js"), /d\[141\] = \(T && T\.puddles != null\) \? T\.puddles : 1\.0;/, "WGX packs params10.y");
  assert.match(read("js/render/webgpu/wgsl-chunks.js"), /params10\s*:\s*vec4<f32>,.*\n.*y PUDDLES knob/, "FrameU documents params10.y");
});

// #5777 R24 (batch #7919): the wet road material (game.js _wmRoadWetD, rough 0.14 / spec 0.85) also draws the
// verge and gravel columns (GLX + TLX; WGX frozen by D-049). Tarmac lifts to the film's 0.30, porous ground does not, so the ungated env base made
// the verge mirror the sky MORE than the road (0.737 vs 0.55). Evaluates the shipped GLX lines on both columns.
test("wet porous verge keeps no analytic sky mirror; the wet road keeps its 0.55 floor (#5777 R24)", async () => {
  const { gameSource } = await import("../helpers/game-source.mjs");
  const [, r0, spec] = gameSource().match(/const _wmRoadWetD = \{ roughness: ([\d.]+), specular: ([\d.]+)/);
  const glx = read("js/render/glx/shaders/glsl-lit.js").replace(/\/\/[^\n]*/g, "");
  const base = glx.match(/float envBlend = ([^;]+);/)[1], lift = glx.match(/envBlend = (max\(envBlend, [^;]+);/)[1];
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const envBlend = (wetness, porous) => {
    const wetSheen = wetness * (1 - porous), porousWet = wetness > 0.001 ? porous : 0;
    const v = { rough: +r0 + (0.30 - +r0) * wetSheen, specular: +spec, porousWet, wetSheen, puddle: 0 };
    const b = new Function(...Object.keys(v), "clamp", `return ${base};`)(...Object.values(v), clamp);
    return new Function("envBlend", ...Object.keys(v), "max", `return ${lift};`)(b, ...Object.values(v), Math.max);
  };
  assert.ok(Math.abs(envBlend(1, 0) - 0.55) < 1e-9, "wet road: the film floor");
  assert.equal(envBlend(1, 1), 0, "wet verge: no sky mirror (was 0.737)");
  assert.equal(envBlend(0, 1), clamp((0.40 - r0) / 0.30, 0, 1) * spec, "dry: the gate is wet-only");
  assert.match(glx, /wetSheen = wet \* \(1\.0 - porous\);\s*porousWet = porous;/, "GLX sets porousWet in the wet world block only");
  assert.ok(read("js/render/three/tsl-lit.js").includes(".mul(specular).mul(select(offCar(U.wetMax.greaterThan(0.001)), porous.oneMinus(), float(1.0)))"), "TLX gate");
});

// ── WET-NIGHT LAMP STREAKS (#13587) ─────────────────────────────────────────
// js/render/shared/lamp-streak.js is the reference, TLX tsl-lit.js draws it; fed by frame-lights and these puddles.
// Pins: the fade against SSR strength (0 at a full march, so desktop ULTRA is unchanged), the light selection
// limit, the wetness / puddle modulation, a dry road unaffected, and the lit program's streak uniform NODES (TSL
// renames uniforms when it compiles, so the contract is checked on lit().uniforms, not by grepping the shader).
installThreeGlobals();
globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
for (const f of ["js/core/mat4.js", "js/render/shared/lamp-streak.js",
  "js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/three/tsl-chunks.js",
  "js/render/three/tsl-carsurf.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
  vm.runInThisContext(read(f), { filename: absSrc(f) });
const LS = vm.runInThisContext("LampStreak");
const LSK = LS.K;

// A stride-15 light record (js/lighting/frame-lights.js): pos, rgb, radius, then aim/cone fields.
const rec = (x, y, z, r, g, b, rad = 40, glareW = 1) => [x, y, z, r, g, b, rad, 0, -1, 0, 0.8, 0.5, 0, 0, glareW];
const gov = (tier, autoTier = tier, floor = 0) => ({ tier: () => tier, autoTier: () => autoTier, tierFloor: () => floor });

test("fade vs SSR strength: full wet march → 0 (desktop ULTRA unchanged); shed budgets → streaks", () => {
  const full = LS.ssrStrength({ wetness: 1, tier: 0 });
  assert.equal(LS.fade(full), 0, "tier 0 desktop: no streak");
  const med = LS.ssrStrength({ wetness: 1, tier: 2 }), low = LS.ssrStrength({ wetness: 1, tier: 3 });
  assert.ok(LS.fade(med) > 0 && LS.fade(low) > LS.fade(med), "the streak grows as the march is shed");
  assert.equal(LS.ssrStrength({ wetness: 1, tier: 0, mobile: true }), low, "the phone LOW road budget = the tier-3 budget");
  assert.equal(LS.fade(LS.ssrStrength({ wetness: 1, tier: 1, autoTier: 4 })), 1, "overload drop: SSR off, full streak");
  assert.equal(LS.fade(LS.ssrStrength({ wetness: 1, tier: 1, emergency: true })), 1);
  assert.equal(LS.fade(LS.ssrStrength({ wetness: 1, tier: 0, knob: 0 })), 1, "WET MIRROR 0: no SSR (knobScale turns the streak off too, below)");
  let prev = -1;
  for (let s = 1; s >= 0; s -= 0.05) { const f = LS.fade(s); assert.ok(f >= prev - 1e-12); prev = f; }
});

test("streak term: exact 0 at full SSR, on a dry road and with no water film or pool", () => {
  const base = { lat: 0, vert: 0, rough: 0.1, nov: 0.1, dist: 20 };
  assert.equal(LS.streak({ ...base, wetSheen: 1, puddle: 0, ssr: 1 }), 0, "full SSR");
  assert.equal(LS.streak({ ...base, wetSheen: 0, puddle: 0, ssr: 0 }), 0, "dry road");
  assert.ok(LS.streak({ ...base, wetSheen: 1, puddle: 0, ssr: 0 }) > 0, "wet film, SSR shed");
});

test("wetness / puddle modulation: the mask is max(film, pool) and the pools follow Puddles growth", () => {
  const base = { lat: 0, vert: 0, rough: 0.05, nov: 0.15, dist: 10, ssr: 0 };
  const film = LS.streak({ ...base, wetSheen: 0.4, puddle: 0 });
  assert.ok(LS.streak({ ...base, wetSheen: 0.4, puddle: 0.9 }) > film, "a pool brightens the streak over the film alone");
  assert.ok(Math.abs(LS.streak({ ...base, wetSheen: 0.8, puddle: 0 }) / film - 2) < 1e-9, "linear in the film");
  for (let x = 0; x < 40; x += 3.1) assert.equal(P.mask(x, x * 0.7, { wetness: 0.5 }), 0, "a damp road has no pool term");
  assert.equal(LS.wetMask(0, 0), 0);
});

test("shape: tight across the view, long along it; roughness widens both", () => {
  assert.ok(LS.lobe(0, 0.08, 0.1) > LS.lobe(0.08, 0, 0.1) * 5, "the vertical stretch");
  assert.ok(LS.lobe(0.05, 0, 0.6) > LS.lobe(0.05, 0, 0.05), "rough water smears wider");
  assert.equal(LS.lobe(0, 0, 0.1), 1);
});

test("rain broadens the reflection and softens its peak without adding energy", () => {
  // Sample a fixed angular patch on an independent grid, well beyond both skirts.
  const energy = (rain, pool) => {
    let e = 0;
    for (let x = -60; x <= 60; x++) for (let y = -60; y <= 60; y++)
      e += LS.lobe(x * 0.002, y * 0.02, 0.04, rain, pool);
    return e;
  };
  const dryFilm = energy(0, 0);
  for (const pool of [0, 0.6, 1]) {
    let peak = 1, side = 0;
    for (const rain of [0, 0.25, 0.5, 1]) {
      assert.ok(Math.abs(energy(rain, pool) / dryFilm - 1) < 1e-5);
      const centre = LS.lobe(0, 0, 0.04, rain, pool);
      const edge = LS.lobe(0.035, 0, 0.04, rain, pool);
      assert.ok(centre <= peak && edge > side);
      assert.equal(edge, LS.lobe(-0.035, 0, 0.04, rain, pool));
      peak = centre;
      side = edge;
    }
  }
  assert.ok(LS.lobe(0, 0.17, 0.04, 0) > LS.lobe(0, 0.17, 0.04, 1));
  assert.ok(LS.lobe(0, 0.17, 0.04, 0.5) > LS.lobe(0, 0.17, 0.04, 1), "wet retains a longer streak than rain");
  assert.equal(LS.lobe(0, 0, 0.04, 2), LS.lobe(0, 0, 0.04, 1));
});

const lampSet = () => { const a = []; for (let i = 0; i < 12; i++) a.push(...rec(i * 5, 8, 30, 0.5 + i * 0.1, 0.5, 0.4)); return a; };
const tailRecs = (k) => { const a = []; for (let i = 0; i < k; i++) a.push(...rec(0, 0.6, 5 + i * 10, 2, 0.1, 0.1, 6)); return a; };
const spillRecs = () => [...rec(0, 0.3, 1, 4, 0.8, 0.1, 2.6), ...rec(0.5, 0.3, 1, 4, 0.8, 0.1, 2.6)];

test("selection: at most LAMPS brightest lamps plus TAILS nearest tail-lights (emit mode), MAX slots", () => {
  const L = [...lampSet(), ...tailRecs(5)];
  const out = new Float32Array(LSK.MAX * 8);
  const n = LS.select({ lights: L, glowLights: L, tailStart: 12, tailCount: 5 }, [0, 1, 0], LSK.LAMPS_MOBILE, LSK.TAILS, out);
  assert.equal(LSK.LAMPS_MOBILE, 4, "N = 4 on phone (the issue's v1 scope)");
  assert.equal(n, LSK.LAMPS_MOBILE + LSK.TAILS);
  assert.ok(n <= LSK.MAX);
  assert.deepEqual([out[(n - 2) * 8 + 2], out[(n - 1) * 8 + 2]], [5, 15], "the two nearest tails, after the lamps");
  for (let k = 0; k < LSK.LAMPS_MOBILE; k++) assert.equal(out[k * 8 + 1], 8, "lamps come from before tailStart");
  assert.equal(LS.select({ lights: rec(0, 8, 0, 0.001, 0.001, 0.001) }, [0, 0, 0], 4, 2, out), 0, "dim records skipped");
});

test("pick: lamp streaks skip glareW 0 (no visible lamp); a dimmer real lamp and tail-lights still pick", () => {
  const out = new Float32Array(LSK.MAX * 8);
  const fill = rec(0, 8, 25, 100, 50, 40, 40, 0);
  const real = rec(5, 8, 30, 0.5, 0.5, 0.4, 40, 0.8);
  const tails = [0, 1].flatMap((i) => rec(0, 0.6, 5 + i * 10, 2, 0.1, 0.1, 6, 0));
  const L = [...fill, ...real, ...tails];
  const n = LS.select({ lights: L, glowLights: L, tailStart: 2, tailCount: 2 }, [0, 1, 0], LSK.LAMPS_MOBILE, LSK.TAILS, out);
  assert.equal(n, 1 + LSK.TAILS, "one real lamp and both tails; the bright fill is not a lamp streak");
  assert.equal(out[0], 5, "the picked lamp is the real post, not the fill");
  assert.deepEqual([out[8 + 2], out[16 + 2]], [5, 15], "tail-lights with glareW 0 still streak");
});

test("selection: the player's brake spill is never a tail streak; paint-mode tails still streak", () => {
  const out = new Float32Array(LSK.MAX * 8);
  const L = [...lampSet(), ...tailRecs(1), ...spillRecs()];
  const n = LS.select({ lights: L, glowLights: L, tailStart: 12, tailCount: 3, brakeSpillCount: 2 }, [0, 1, 0], 4, 2, out);
  assert.equal(n, 5, "4 lamps + the one real tail; the two spill records are skipped");
  assert.equal(out[4 * 8 + 2], 5);
  // paint mode: tailCount 0, the tails live in the glow copy, the spill went to lights
  const lamps = lampSet(), lights = [...lamps, ...spillRecs()], glow = [...lamps, ...tailRecs(3)];
  const m = LS.select({ lights, glowLights: glow, tailStart: 12, tailCount: 0, brakeSpillCount: 2 }, [0, 1, 0], 4, 2, out);
  assert.equal(m, 6);
  assert.deepEqual([out[4 * 8 + 2], out[5 * 8 + 2]], [5, 15]);
  for (let k = 0; k < 4; k++) assert.equal(out[k * 8 + 1], 8, "no spill record among the lamps");
});

// ── #14361: the streaks were blown out and jumped while driving ──
const M4 = vm.runInThisContext("M4");
/** The camera's invViewProj at (0, 1.5, z), looking along +z. */
const lookAlong = (e, d) => {
  const [p, v, vp, inv] = [0, 0, 0, 0].map(() => M4.ident());
  M4.perspectiveTo(p, 1.1, 2.1, 0.3, 900); M4.lookAtTo(v, e, [e[0] + d[0], e[1] + d[1], e[2] + d[2]], [0, 1, 0]);
  M4.mulTo(vp, p, v); M4.invertTo(inv, vp);
  return inv;
};
const lookZ = (z) => lookAlong([0, 1.5, z], [0, 0, 1]);
const LAMP_L = 2500;   // a real lamp record's max channel (ePhys, track-lights.js; measured 2300-3900 on Singapore wet night)
/** Drive a wet phone frame loop; returns the packed level (red) per light, keyed by x|z. */
function driver(lights, more = {}) {
  const st = LS.state();
  return (z, t) => {
    LS.update(st, { lights, eye: [0, 1.5, z], invViewProj: lookZ(z), wetness: 0.9, time: t, ...more }, true, gov(0));
    const m = new Map();
    for (let i = 0; i < st.n; i++) m.set(st.buf[i * 8] + "|" + st.buf[i * 8 + 2], st.buf[i * 8 + 4]);
    return m;
  };
}

test("pick continuity: at 80 m/s past a lamp row, no lamp's level jumps when the picked set changes", () => {
  const lights = [];
  for (let i = 0; i < 40; i++) lights.push(...rec(i % 2 ? 9 : -9, 8, i * 22, LAMP_L * (1 + 0.5 * (i % 3)), 2000, 1800));
  const at = driver(lights), V = 80, DT = 1 / 60;
  let prev = at(0, 0), worst = 0, peak = 0, swaps = 0;
  for (let t = DT; t < 8; t += DT) {
    const now = at(V * t, t);
    for (const k of new Set([...prev.keys(), ...now.keys()])) {
      worst = Math.max(worst, Math.abs((now.get(k) || 0) - (prev.get(k) || 0)));
      if (prev.has(k) !== now.has(k)) swaps++;
    }
    for (const v of now.values()) peak = Math.max(peak, v);
    prev = now;
  }
  assert.ok(swaps > 10, "the run does change the picked set");
  assert.ok(peak > 0, "lamps are drawn");
  assert.ok(worst < 0.25 * peak, `largest one-frame step is ${(worst / peak).toFixed(3)} of the peak level`);
});

test("pick: near-equal lamps do not trade slots, a camera cut and a held clock snap", () => {
  const five = [0, 1, 2, 3, 4].flatMap((i) => rec(i * 4 - 8, 8, 40, LAMP_L, 1, 1));
  const at = driver(five), first = [...at(0, 0).keys()].sort();
  for (let i = 1; i < 60; i++) { five[4 * 15 + 3] = LAMP_L * (i % 2 ? 1.1 : 0.9); assert.deepEqual([...at(0, i / 60).keys()].sort(), first); }
  const two = [...rec(0, 8, 40, LAMP_L, 1, 1), ...rec(0, 8, 540, LAMP_L, 1, 1)], cut = driver(two);
  cut(0, 0);
  assert.equal(cut(500, 1 / 60).get("0|540"), Math.fround(Math.fround(LAMP_L) * (LS.lampLevel(LAMP_L) / LAMP_L)), "full level on the frame after a cut");
  // __apex.renderClock holds frame.time: a moved camera must not keep the old view's lamps.
  const held = driver([...rec(3, 8, 20, LAMP_L, 1, 1), ...rec(3, 8, 60, LAMP_L, 1, 1)]); held(0, 0);
  assert.deepEqual([...held(25, 0).keys()], ["3|60"]);
  assert.ok(held(25, 0).get("3|60") > 0);
  const st = LS.state(), side = rec(60, 8, 5, LAMP_L, 1, 1), f = { lights: [...side, ...rec(-3, 8, 60, LAMP_L, 1, 1)], eye: [0, 1.5, 0], invViewProj: lookZ(0), wetness: 0.9, time: 0 };
  LS.update(st, f, true, gov(0));
  LS.update(st, { ...f, invViewProj: lookAlong([0, 1.5, 0], [1, 0, 0]) }, true, gov(0));
  assert.ok(st.n === 1 && st.buf[0] === 60 && st.buf[4] > 0, "a held clock snaps on a turn too");
});

test("pick: lamps behind the camera take no slot, and the one just passed fades out", () => {
  const lights = [...[-5, -10, -15, -20].flatMap((z) => rec(3, 8, z, LAMP_L * 2, 1, 1)), ...rec(3, 8, 60, LAMP_L, 1, 1)];
  assert.deepEqual([...driver(lights)(0, 0).keys()], ["3|60"], "only the lamp ahead");
  const at = driver(rec(3, 8, 40, LAMP_L, 1, 1)), lv = [20, 35, 38, 41].map((z, i) => at(z, i / 60).get("3|40") || 0);
  assert.ok(lv[0] > lv[1] && lv[1] > lv[2] && lv[2] > 0, "a lone lamp fades as the camera reaches it");
  assert.ok(!(at(42, 1).get("3|40") > 0), "and is gone once passed");
});

test("tail-lights: a moving car keeps its slot; a car leaving the pick fades", () => {
  const tail = (z) => rec(0, 0.6, z, 4.5, 0.1, 0.1, 8), lamp = rec(9, 8, 400, LAMP_L, 1, 1);
  const st = LS.state();
  const step = (zs, t) => { const glow = [...lamp, ...zs.flatMap(tail)];
    LS.update(st, { lights: lamp, glowLights: glow, tailStart: 1, tailCount: 0, eye: [0, 1.5, 80 * t], invViewProj: lookZ(80 * t), wetness: 0.9, time: t }, true, gov(0));
    return [...Array(st.n)].map((_, i) => [st.buf[i * 8 + 2], st.buf[i * 8 + 4]]).filter((r) => r[0] < 390); };
  for (let i = 0; i < 30; i++) { const t = i / 60, r = step([80 * t + 20, 80 * t + 32], t); assert.equal(r.length, 2); assert.ok(r.every((x) => x[1] > 4.49), "full level every frame"); }
  const gone = step([80 * 0.5 + 20], 0.5).map((r) => r[1]).sort((a, b) => a - b);
  assert.ok(gone.length === 2 && gone[0] > 2 && gone[0] < 4.4, "no pop");
});

// ── #15221: the per-frame pick made 6 to 11 KB of garbage ──
/** The module in its own context: untouched pick list, and type feedback no other test's inputs shaped. */
const freshLS = () => {
  const ctx = vm.createContext({});
  for (const f of ["js/core/mat4.js", "js/render/shared/lamp-streak.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("LampStreak", ctx);
};
test("update: a settled wet frame with 32 lamps and 8 tails allocates under 1 KB", async () => {
  const v8 = await import("node:v8");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc");
  const lamps = Array.from({ length: 32 }, (_, i) => rec(i % 2 ? 9.3 : -9.3, 8.1, 10.7 + i * 6.3, LAMP_L + i * 10.5, 2000.5, 1500.5)).flat();
  const lights = [...lamps, ...tailRecs(8)], F = freshLS(), st = F.state(), g = gov(0);
  const f = { lights, glowLights: lights, tailStart: 32, tailCount: 8, eye: [0, 1.5, 0], invViewProj: lookZ(0), wetness: 0.9, time: 0 };
  const run = (n) => { for (let i = 0; i < n; i++) { f.time += 1 / 60; F.update(st, f, true, g); } };
  run(5000);
  assert.equal(st.n, LSK.MAX, "every slot is in use");
  // Short chunks, each after a full collection: a scavenge inside a long run would hide the garbage.
  const grew = [];
  for (let c = 0; c < 15; c++) { gc(); const h0 = process.memoryUsage().heapUsed; run(20); grew.push((process.memoryUsage().heapUsed - h0) / 20); }
  const mid = grew.sort((a, b) => a - b)[7];
  assert.ok(mid < 1024, `${mid.toFixed(0)} bytes per frame`);
});
test("pick: 40 lights then 2 picks what a fresh module picks from the 2 (no stale entry)", () => {
  const many = Array.from({ length: 40 }, (_, i) => rec(i, 8, 30 + i, LAMP_L * 4, 1, 1)).flat();
  const two = [...rec(-9, 8, 330, 600, 500, 400), ...rec(9, 8, 340, 700, 500, 400)];
  const at = (lights, z) => ({ lights, eye: [0, 1.5, z], invViewProj: lookZ(z), wetness: 0.9, time: 1 });
  const st = LS.state();
  LS.update(st, at(many, 0), true, gov(0));
  assert.equal(st.n, LSK.LAMPS_MOBILE);
  LS.update(st, at(two, 300), true, gov(0));   // 300 m on: a camera cut, so no slot fades out
  const F = freshLS(), fresh = F.state();
  F.update(fresh, at(two, 300), true, gov(0));
  assert.equal(st.n, 2); assert.equal(fresh.n, 2);
  assert.deepEqual([...st.buf.subarray(0, 16)], [...fresh.buf.subarray(0, 16)]);
});

test("LampStreak: zero 3-arg Math.hypot, probeFace EYE_TOL boundary, single _setView per wet update (#16248)", () => {
  const ctx = vm.createContext({});
  for (const f of ["js/core/mat4.js", "js/render/shared/lamp-streak.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const F = vm.runInContext("LampStreak", ctx), M = vm.runInContext("Math", ctx);
  let calls3 = 0;
  const orig = M.hypot;
  M.hypot = (...a) => { if (a.length >= 3) calls3++; return orig.apply(M, a); };
  const inv = lookZ(0), st = F.state(), g = gov(0);
  const lights = [...rec(4, 8, 30, LAMP_L, 2000, 1800), ...rec(-4, 8, 50, LAMP_L, 2000, 1800)];
  assert.equal(F.probeFace({ eye: [0, 1.5, 0], invViewProj: inv }), false, "matching eye is not a probe face");
  assert.equal(F.probeFace({ eye: [0, 1.5, LSK.EYE_TOL * 0.5], invViewProj: inv }), false, "within EYE_TOL");
  assert.equal(F.probeFace({ eye: [0, 1.5, LSK.EYE_TOL * 1.5], invViewProj: inv }), true, "past EYE_TOL");
  let wReads = 0;
  const trackedInv = new Proxy(inv, { get(t, k) { if (k === "15") wReads++; return t[k]; } });
  F.update(st, { lights, eye: [0, 1.5, 0], invViewProj: trackedInv, wetness: 0, time: 0 }, true, g);
  assert.equal(wReads, 0, "dry frame skips _setView");
  F.update(st, { lights, eye: [0, 1.5, 0], invViewProj: trackedInv, wetness: 0.9, time: 1 / 60 }, true, g);
  assert.equal(st.n, 2);
  assert.equal(wReads, 2, "wet frame runs _setView once (2 reads of m[15]), not twice via select()");
  const out = new Float32Array(LSK.MAX * 8);
  assert.equal(F.select({ lights, invViewProj: inv }, [0, 1.5, 0], 4, 2, out), 2, "standalone select() still computes view");
  assert.equal(calls3, 0, "zero 3-arg Math.hypot calls across probeFace, update, and select");
});

test("behind lamp: the node's e = Ld - R miss cannot see it, facing() removes it", () => {
  // Fragment at the origin, view ray along +z at grazing angle: R = (0, s, c). A lamp the same height behind it.
  const a = 0.05, R = [0, Math.sin(a), Math.cos(a)], B = [0, Math.cos(a), -Math.sin(a)];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (z) => { const h = Math.hypot(8, z), Ld = [0, 8 / h, z / h];
    return LS.streak({ lat: 0, vert: dot(Ld, B), facing: dot(Ld, R), rough: 0.3, nov: 0.05, dist: h, wetSheen: 1, ssr: 0 }); };
  assert.ok(at(60) > 0, "ahead: drawn");
  assert.equal(at(-60), 0, "behind: none");
  let prev = LS.facing(-1);
  for (let c = -1; c <= 1; c += 0.01) { const f = LS.facing(c); assert.ok(f >= prev && f - prev < 0.06, "smooth, monotone"); prev = f; }
});

test("WET MIRROR scales the streak monotonically and 0 turns it off, in every SSR budget", () => {
  const lights = rec(0, 8, 20, LAMP_L, 2000, 1800);
  for (const g of [gov(0), gov(3), gov(1, 4)]) {
    let prev = -1;
    for (const knob of [0, 0.13, 0.34, 1, 1.4, 2.4]) {
      const st = LS.state();
      LS.update(st, { lights, eye: [0, 1, 0], wetness: 0.9, time: 0 }, true, g, knob);
      assert.ok(st.fade > prev, `knob ${knob}`); prev = st.fade;
      if (knob === 0) { assert.equal(st.fade, 0); assert.equal(st.n, 0); }
    }
  }
  const o = { lat: 0, vert: 0, rough: 0.1, nov: 0.1, dist: 20, wetSheen: 1, ssr: 0.25 };
  assert.equal(LS.streak({ ...o, knob: 0 }), 0);
  assert.ok(LS.streak({ ...o, knob: 0.5 }) < LS.streak({ ...o, knob: 1 }));
  assert.equal(LS.streak({ ...o, knob: 1 }), LS.streak(o), "the def is the shipped look");
});

test("no blow-out: a lamp's packed level is bounded for real records, DAYTIME LAMPS 3.329 × POOL ENERGY 1.082 included", () => {
  const lvl = (lum) => { const out = new Float32Array(LSK.MAX * 8);
    LS.select({ lights: rec(0, 8, 20, lum, lum / 2, 1) }, [0, 1, 0], 4, 2, out);
    assert.ok(Math.abs(out[5] / out[4] - 0.5) < 1e-6, "hue kept"); return out[4]; };
  const night = lvl(LAMP_L), day = lvl(LAMP_L * 3.329 * 1.082 / 0.55), bank = lvl(20000);
  assert.ok(night > LSK.LAMP_MAX * 0.6, "a default night lamp still shows");
  assert.ok(day > night && bank > day, "brighter lamps still read brighter");
  assert.ok(lvl(1e7) <= LSK.LAMP_MAX * (1 + 1e-6), "bounded for any record");
  assert.ok(day < night * 1.5, "those sliders cannot blow the streak out (the raw record grows 6.5x)");
});

test("update: a dry or day frame packs nothing; a wet night on a phone fades in; a wet sector counts", () => {
  const st = LS.state();
  const lights = rec(0, 8, 20, 1, 0.9, 0.7);
  const wet = { lights, glowLights: lights, tailStart: 1, tailCount: 0, eye: [0, 1, 0], wetness: 0.9, time: 0 };
  LS.update(st, { ...wet, wetness: 0 }, true, gov(0));
  assert.equal(st.n, 0); assert.equal(st.fade, 0);
  LS.update(st, { ...wet, lights: null }, true, gov(0));
  assert.equal(st.n, 0, "no frame lights (day): nothing");
  for (let t = 0; t <= 1; t += 0.05) LS.update(st, { ...wet, time: t }, true, gov(0));
  assert.equal(st.n, 1);
  assert.ok(Math.abs(st.fade - LS.fade(LSK.SSR_Q[2])) < 1e-9, "phone settles at the LOW budget's fade");
  const desk = LS.state();
  for (let t = 0; t <= 1; t += 0.05) LS.update(desk, { ...wet, time: t }, false, gov(0));
  assert.equal(desk.fade, 0, "desktop tier 0: full SSR, no streak");
  assert.equal(desk.n, 0);
  const seg = LS.state();
  for (let t = 0; t <= 1; t += 0.05) LS.update(seg, { ...wet, wetness: 0, wetnessSegs: [0, 0.8, 0], time: t }, true, gov(0));
  assert.ok(seg.fade > 0 && seg.n === 1, "dry global, wet sector ahead: streaks on (tsl-lit's wetMax)");
});

/** A numeric stand-in for the few TSL calls node() makes: v is a number, or a 3 / 4 array. */
class Num {
  constructor(v) { this.v = v; }
  get value() { return this.v; } set value(v) { this.v = v; }
  get xyz() { return new Num([this.v.x, this.v.y, this.v.z]); }
  op(b, f) { const a = this.v, c = b instanceof Num ? b.v : b; return new Num(Array.isArray(a) ? a.map((x, i) => f(x, Array.isArray(c) ? c[i] : c)) : Array.isArray(c) ? c.map((y) => f(a, y)) : f(a, c)); }
  add(b) { return this.op(b, (x, y) => x + y); } sub(b) { return this.op(b, (x, y) => x - y); }
  mul(b) { return this.op(b, (x, y) => x * y); } div(b) { return this.op(b, (x, y) => x / y); }
  negate() { return this.mul(-1); } oneMinus() { return new Num(1 - this.v); } toVar() { return new Num(this.v); }
  addAssign(b) { this.v = this.add(b).v; } mulAssign(b) { this.v = this.mul(b).v; }
  greaterThan(b) { return new Num(this.v > b); } greaterThanEqual(b) { return new Num(this.v >= b.v); } and(b) { return new Num(this.v && b.v); }
}
const num = (x) => x instanceof Num ? x : new Num(x), STOP = {};
const dotN = (a, b) => a.v[0] * b.v[0] + a.v[1] * b.v[1] + a.v[2] * b.v[2];
const numTSL = {
  uniform: num, uniformArray: (a) => ({ element: (i) => new Num(a[i.v]) }), float: num, int: num, vec3: (x, y = x, z = x) => new Num([x, y, z]),
  If: (c, f) => { if (c.v) f(); }, Break: () => { throw STOP; },
  Loop: (o, f) => { try { for (let i = o.start.v; i < o.end.v; i++) f({ i: num(i) }); } catch (e) { if (e !== STOP) throw e; } },
  dot: (a, b) => num(dotN(a, b)), length: (a) => num(Math.sqrt(dotN(a, a))), normalize: (a) => a.div(Math.sqrt(dotN(a, a))),
  cross: ({ v: a }, { v: b }) => num([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]),
  reflect: (i, n) => i.sub(n.mul(2 * dotN(i, n))), select: (c, a, b) => c.v ? a : b, exp: (a) => num(Math.exp(a.v)), sqrt: (a) => num(Math.sqrt(a.v)),
  max: (a, b) => num(Math.max(num(a).v, num(b).v)), clamp: (a, lo, hi) => num(Math.min(hi, Math.max(lo, a.v))),
  smoothstep: (a, b, x) => { const t = Math.min(1, Math.max(0, (x.v - a) / (b - a))); return num(t * t * (3 - 2 * t)); },
};

test("node(): run on numbers, a lamp ahead adds what streak() says and one behind the fragment adds nothing", () => {
  const c = Math.cos(0.12), s = Math.sin(0.12), D = 40;
  const lit = (z) => {
    const U = {}, bind = LS.tslBind({ Vector4: class { set(...a) { [this.x, this.y, this.z, this.w] = a; } } }, numTSL, U, true);
    const frame = { lights: rec(0, D * s, z, LAMP_L, LAMP_L, LAMP_L), eye: [0, 1, 0], wetness: 0.9, time: 0 };
    for (let t = 0; t <= 1; t += 0.05) { frame.time = t; bind.sync(frame); }
    const out = bind.node({ V: num([0, s, -c]), N: num([0, 1, 0]), NoV: num(s), wp: num([0, 0, 0]), rough: num(0.1), wetSheen: num(0.8), puddle: num(0) }).v[0];
    return { out, packed: bind.state.buf[4], fade: bind.state.fade };
  };
  const front = lit(D * c), back = lit(-D * c);
  const want = front.packed * LS.streak({ lat: 0, vert: 0, rough: 0.1, nov: s, dist: D, wetSheen: 0.8, puddle: 0, ssr: 1 - front.fade });
  assert.ok(want > 0 && Math.abs(front.out / want - 1) < 1e-5, `node ${front.out} vs streak() ${want}`);
  assert.ok(back.packed > 0, "the lamp behind is packed (no view matrix here), so facing() decides");
  assert.equal(back.out, 0);
});

test("the numeric TSL core and skirt track the reference off axis as rain starts and stops", () => {
  const U = { rain: num(0) }, bind = LS.tslBind(THREE, numTSL, U, true);
  const c = Math.cos(0.12), s = Math.sin(0.12), D = 30;
  const lat = 0.027, vert = 0.095, facing = Math.sqrt(1 - lat * lat - vert * vert);
  const lights = rec(-D * lat, D * (s * facing + c * vert), D * (c * facing - s * vert), LAMP_L, LAMP_L, LAMP_L);
  bind.sync({ lights, eye: [0, 1, 0], wetness: 1, time: 0 });
  for (const rain of [0, 0.35, 1, 0]) for (const puddle of [0, 0.8]) {
    U.rain.value = rain;
    const out = bind.node({ V: num([0, s, -c]), N: num([0, 1, 0]), NoV: num(s), wp: num([0, 0, 0]),
      rough: num(0.06), wetSheen: num(0.7), puddle: num(puddle) }).v[0];
    const want = bind.state.buf[4] * LS.streak({ lat, vert, facing, rough: 0.06, nov: s, dist: D, wetSheen: 0.7,
      rain, puddle, ssr: 1 - bind.state.fade });
    assert.ok(want > 0 && Math.abs(out / want - 1) < 1e-5, `rain ${rain} pool ${puddle}: ${out} vs ${want}`);
  }
});

test("TLX lit: the streak uniform nodes are registered, follow the wet-night input, skip a mirror frame, and the program builds", async () => {
  const fg = makeFakeGL();
  const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true });
  await renderer.init();
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL), maxLights: 16, isMobile: true });
  const U = lit.uniforms;
  assert.ok(U.streakL && U.streakN && U.streakW, "streak uniforms on the material's node set");
  assert.equal(U.streakL.array.length, LSK.MAX * 2);
  const lights = [...rec(0, 8, 20, 1, 0.9, 0.7), ...rec(10, 8, 40, 0.8, 0.8, 0.8)];
  const frame = { lights, glowLights: lights, tailStart: 2, tailCount: 0, eye: [0, 1, 0], wetness: 0.9, time: 0,
    sunDir: [0, 1, 0], sunColor: [0.1, 0.1, 0.1] };
  for (let t = 0; t <= 1; t += 0.05) { frame.time = t; lit.updateFrame(frame); }
  assert.equal(U.streakN.value, 2);
  assert.ok(U.streakW.value > 0.5, "phone wet night: streaks on");
  assert.equal(U.streakL.array[0].z, 20);
  lit.updateFrame({ ...frame, lights: rec(99, 8, 99, 5, 5, 5), glowLights: null, tailStart: 1, time: 1.05 }, true);
  assert.equal(U.streakN.value, 2, "a mirror frame leaves the main view's streaks alone");
  assert.equal(U.streakL.array[0].z, 20);
  // Rear-view mirror on: tlx.js mirrorBegin runs updateFrame(frame, true), then begin() runs updateView(frame, false) alone.
  const wm = { ...frame, glowLights: null, wetness: 0.9 };
  for (let t = 1.1; t <= 2; t += 0.05) { wm.time = t; wm.lights = rec(5, 8, 33, 1, 1, 1); wm.tailStart = 1; lit.updateFrame(wm, true); lit.updateView(wm, false); }
  assert.equal(U.streakN.value, 1, "mirror on: the streaks still follow the main view");
  assert.equal(U.streakL.array[0].z, 33);
  wm.tune = { ssrWetMul: 0 };
  for (let t = 2; t <= 3; t += 0.05) { wm.time = t; lit.updateFrame(wm, true); lit.updateView(wm, false); }
  assert.equal(U.streakW.value, 0, "mirror on: WET MIRROR 0 still turns them off");
  // An env-probe face (tlx.js envFaceBegin) swaps viewProj and eye, keeps invViewProj: it must not pick, nor use up the dt.
  const inv = lookZ(0), vp = M4.ident(); M4.invertTo(vp, inv);
  const main = { ...wm, tune: null, eye: [0, 1.5, 0], viewProj: vp, invViewProj: inv, lights: rec(0, 8, 30, 1, 1, 1) };
  for (let t = 3.1; t <= 4; t += 0.05) { main.time = t; lit.updateFrame(main); }
  assert.equal(U.streakN.value, 1, "the camera's own viewProj / invViewProj pair is not taken for a face");
  const level = U.streakL.array[1].x; assert.ok(level > 0);
  for (const [i, z] of [[1, 31], [2, -30], [3, 500]]) {   // looking back, or a TV camera 500 m away
    main.time = 4 + i / 60;
    lit.updateFrame({ ...main, eye: [0, 1, z], viewProj: (() => { const m = M4.ident(); M4.invertTo(m, lookZ(z)); return m; })() });
    assert.equal(U.streakL.array[1].x, level);
    lit.updateFrame(main);
    assert.equal(U.streakL.array[1].x, level, "no flicker on a probe frame");
  }
  // VR (xr-boot.js): viewProj is the union cull frustum of both eyes, not the inverse of eye 0's invViewProj.
  const union = Float32Array.from(vp); union[0] *= 0.7; union[8] += 0.3;
  for (let t = 5; t <= 6; t += 0.05) lit.updateFrame({ ...main, time: t, viewProj: union, lights: rec(0, 8, 45, 1, 1, 1) });
  assert.equal(U.streakL.array[0].z, 45, "a VR frame is not taken for a probe face");
  frame.wetness = 0;
  for (let t = 1; t <= 2; t += 0.05) { frame.time = t; lit.updateFrame(frame); }
  assert.equal(U.streakN.value, 0); assert.equal(U.streakW.value, 0, "dry: the block's uniform gate is shut");
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  const g = new THREE.BufferGeometry();
  for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3], ["instanceTint", 3]])
    g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
  const m = new THREE.Mesh(g, lit.makeMaterial({})); m.frustumCulled = false; scene.add(m);
  renderer.backend.utils.getTextureSampleData = () => ({ primarySamples: 1 });
  const b = new THREE.WGSLNodeBuilder(m, renderer);
  b.scene = scene; b.camera = cam; b.build();
  assert.ok(b.fragmentShader.length > 0);
  g.dispose(); m.material.dispose(); renderer.dispose();
});
