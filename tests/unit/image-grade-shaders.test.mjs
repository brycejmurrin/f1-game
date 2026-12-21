import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const P = (await import("node:module")).createRequire(import.meta.url)("../../tools/manifest.cjs").PATHS;
const GLSL = readFileSync(new URL(`../../${P.GLX_SHADERS_POST}`, import.meta.url), "utf8");
const WGSL = readFileSync(new URL(`../../${P.WGSL_POST}`, import.meta.url), "utf8");
const LUMA = [0.2126, 0.7152, 0.0722];
const luma = (c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ── The numbers the grade runs on, READ from each backend's source ────────────
// (comments stripped, so a value only mentioned in a comment does not count). The JS
// oracle below is driven by the GLSL set and the first test asserts WGSL and the TLX
// node graph (the default backend, js/render/three/tsl-post.js) carry the same set.
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const TSL = stripComments(readFileSync(new URL("../../js/render/three/tsl-post.js", import.meta.url), "utf8"));
const GLSL_C = stripComments(GLSL), WGSL_C = stripComments(WGSL);
const nums = (m, n) => { assert.ok(m, "grade constant statement not found — the shader maths moved"); return m.slice(1, n + 1).map(Number); };
const edgePairs = (text) => [...text.matchAll(/smoothstep\((-?[\d.]+), (-?[\d.]+), z\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
function contract(which) {
  if (which === "glsl") {
    const zones = /void gradeZoneWeights[\s\S]*?\n}/.exec(GLSL_C)[0];
    return { edges: edgePairs(zones),
      toneGain: nums(/vec4 toneGain = uTone0 \* vec4\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)/.exec(GLSL_C), 4),
      lowLift: nums(/c \+= w0\.x \* uTone0\.x \* ([\d.]+) \+ w0\.y \* uTone0\.y \* ([\d.]+)/.exec(GLSL_C), 2),
      pivot: nums(/float z = log2\(max\(y, 1e-6\) \/ ([\d.]+)\)/.exec(zones), 1)[0] };
  }
  if (which === "wgsl") {
    const zones = /fn gradeZoneWeights[\s\S]*?\n}/.exec(WGSL_C)[0];
    return { edges: edgePairs(zones),
      toneGain: nums(/U\.tone0 \* vec4<f32>\(([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)/.exec(WGSL_C), 4),
      lowLift: nums(/weights\.tone0\.x \* U\.tone0\.x \* ([\d.]+) \+ weights\.tone0\.y \* U\.tone0\.y \* ([\d.]+)/.exec(WGSL_C), 2),
      pivot: nums(/let z = log2\(max\(y, 1e-6\) \/ ([\d.]+)\)/.exec(zones), 1)[0] };
  }
  const block = /const lift = vec3\(C\.lift\)[\s\S]*?c\.assign\(max\(c\.mul\(newY/.exec(TSL)[0];
  const tg = nums(/C\.tone0\.x\.mul\(([\d.]+)\)\)\.add\(w0y\.mul\(C\.tone0\.y\.mul\(([\d.]+)\)\)\)\s*\.add\(w0z\.mul\(C\.tone0\.z\)\)\.add\(w0w\.mul\(C\.tone0\.w\)\)/.exec(block), 2);
  return { edges: edgePairs(block), toneGain: [tg[0], tg[1], 1, 1],
    lowLift: nums(/w0x\.mul\(C\.tone0\.x\)\.mul\(([\d.]+)\)\.add\(w0y\.mul\(C\.tone0\.y\)\.mul\(([\d.]+)\)\)/.exec(block), 2),
    pivot: nums(/const z = log2\(y\.div\(([\d.]+)\)\)/.exec(block), 1)[0] };
}
const CONTRACT = contract("glsl");

function zoneWeights(y) {
  const z = Math.log2(Math.max(y, 1e-6) / CONTRACT.pivot);
  const E = CONTRACT.edges.map(([a, b]) => (x) => smooth(a, b, x));
  return [
    1 - E[0](z),
    E[1](z) * (1 - E[2](z)),
    E[3](z) * (1 - E[4](z)),
    E[5](z) * (1 - E[6](z)),
    E[7](z),
  ];
}

function applyToeShoulder(c, toe, shoulder) {
  const positive = c.map((v) => Math.max(v, 0));
  const oldY = Math.max(luma(positive), 1e-6);
  const pivot = 0.18;
  const exponent = oldY < pivot
    ? 2 ** clamp(toe, -1, 1)
    : 2 ** clamp(-shoulder, -1, 1);
  const newY = pivot * (oldY / pivot) ** exponent;
  const scale = newY / Math.max(oldY, 1e-6);
  return positive.map((v) => v * scale);
}

function hdrGrade(c, p = {}) {
  const lift = p.lift ?? [0, 0, 0];
  const gamma = p.gamma ?? [1, 1, 1];
  const gain = p.gain ?? [1, 1, 1];
  let out = c.map((v, i) => {
    const safeGain = Math.max(gain[i], 1e-3);
    const invGamma = 1 / Math.max(gamma[i], 1e-3);
    return lift[i] + (safeGain - lift[i]) * Math.max(v, 0) ** invGamma;
  });

  const weights = zoneWeights(Math.max(luma(out.map((v) => Math.max(v, 0))), 1e-6));
  const tones = p.tones ?? [0, 0, 0, 0, 0];
  // Blacks/shadows get a wider swing (toneGain), then a small additive low-end lift.
  const gain4 = CONTRACT.toneGain;
  const stops = clamp(weights.slice(0, 4).reduce((sum, w, i) => sum + w * tones[i] * gain4[i], 0) + weights[4] * tones[4], -4, 4);
  out = out.map((v) => v * 2 ** stops);
  const lift4 = weights[0] * tones[0] * CONTRACT.lowLift[0] + weights[1] * tones[1] * CONTRACT.lowLift[1];
  out = out.map((v) => Math.max(v + lift4, 0));
  out = applyToeShoulder(out, p.toe ?? 0, p.shoulder ?? 0);
  return out.map((v) => Math.max(v, 0));
}

test("GLSL, WGSL and the TLX node graph run the SAME grade numbers (zone edges, tone gains, low-end lift, pivot)", () => {
  const g = contract("glsl");
  assert.equal(g.edges.length, 8, "five masks = 8 smoothstep edges");
  assert.deepEqual(g.toneGain, [3, 2, 1, 1], "blacks x3, shadows x2");
  assert.deepEqual(g.lowLift, [0.05, 0.025]);
  assert.equal(g.pivot, 0.18);
  for (const which of ["wgsl", "tsl"]) assert.deepEqual(contract(which), g, which + " drifted from the GLX grade");
});

test("BLACKS / SHADOWS bite: a positive blacks tone brightens near-black more than a mid grey", () => {
  const dark = [0.004, 0.004, 0.004], mid = [0.18, 0.18, 0.18];
  const gainDark = hdrGrade(dark, { tones: [1, 0, 0, 0, 0] })[0] / dark[0];
  const gainMid = hdrGrade(mid, { tones: [1, 0, 0, 0, 0] })[0] / mid[0];
  assert.ok(gainDark > 3 * gainMid, `blacks lift near-black (${gainDark.toFixed(2)}x) far more than mid (${gainMid.toFixed(2)}x)`);
  assert.ok(hdrGrade([0, 0, 0], { tones: [1, 0, 0, 0, 0] })[0] > 0, "the additive lift reveals true black, which a multiply cannot");
  assert.equal(hdrGrade([0, 0, 0], { tones: [-1, -1, 0, 0, 0] })[0], 0, "a negative lift stays clamped at black");
});

test("tonal masks target ordered luminance ranges", () => {
  const dark = zoneWeights(0.01);
  const mid = zoneWeights(0.18);
  const bright = zoneWeights(4);
  assert.ok(dark[0] > dark[4]);
  assert.ok(mid[2] > mid[0] && mid[2] > mid[4]);
  assert.ok(bright[4] > bright[0]);
});

test("GLSL exposes the exact safe packed HDR grade contract", () => {
  assert.match(GLSL, /uniform vec4 uTone0/);
  assert.match(GLSL, /uniform vec4 uTone1/);
  for (const name of ["uLift", "uGamma", "uGain"])
    assert.match(GLSL, new RegExp(`uniform vec3 ${name}`));
  assert.match(GLSL, /applyHdrGrade/);
  assert.match(GLSL, /float z = log2\(max\(y, 1e-6\) \/ 0\.18\)/);
  assert.match(GLSL, /w0\.x = 1\.0 - smoothstep\(-4\.0, -0\.75, z\)/);
  assert.match(GLSL, /w0\.y = smoothstep\(-4\.0, -1\.5, z\) \* \(1\.0 - smoothstep\(-1\.0, 0\.75, z\)\)/);
  assert.match(GLSL, /w0\.z = smoothstep\(-2\.5, -0\.5, z\) \* \(1\.0 - smoothstep\(0\.5, 2\.5, z\)\)/);
  assert.match(GLSL, /w0\.w = smoothstep\(0\.0, 1\.5, z\) \* \(1\.0 - smoothstep\(3\.0, 5\.0, z\)\)/);
  assert.match(GLSL, /wWhite = smoothstep\(2\.5, 5\.0, z\)/);
  assert.match(GLSL, /vec3 gain = max\(uGain, vec3\(1e-3\)\)/);
  assert.match(GLSL, /vec3 invGamma = 1\.0 \/ max\(uGamma, vec3\(1e-3\)\)/);
  assert.match(GLSL, /pow\(max\(c, vec3\(0\.0\)\), invGamma\)/);
  assert.match(GLSL, /exp2\(clamp\(stops, -4\.0, 4\.0\)\)/);
  assert.match(GLSL, /dot\(c, vec3\(0\.2126, 0\.7152, 0\.0722\)\)/);
  assert.match(GLSL, /exp2\(clamp\(toe, -1\.0, 1\.0\)\)/);
  assert.match(GLSL, /exp2\(clamp\(-shoulder, -1\.0, 1\.0\)\)/);
  assert.match(GLSL, /newY \/ max\(oldY, 1e-6\)/);
  assert.match(GLSL, /return max\(c, vec3\(0\.0\)\)/);
});

test("WGSL mirrors exact HDR masks, safety guards, and composite order", () => {
  assert.match(WGSL, /fn gradeZoneWeights\(/);
  assert.match(WGSL, /fn applyToeShoulder\(/);
  assert.match(WGSL, /fn applyHdrGrade\(/);
  assert.match(WGSL, /let z = log2\(max\(y, 1e-6\) \/ 0\.18\)/);
  assert.match(WGSL, /1\.0 - smoothstep\(-4\.0, -0\.75, z\)/);
  assert.match(WGSL, /smoothstep\(-4\.0, -1\.5, z\) \* \(1\.0 - smoothstep\(-1\.0, 0\.75, z\)\)/);
  assert.match(WGSL, /smoothstep\(-2\.5, -0\.5, z\) \* \(1\.0 - smoothstep\(0\.5, 2\.5, z\)\)/);
  assert.match(WGSL, /smoothstep\(0\.0, 1\.5, z\) \* \(1\.0 - smoothstep\(3\.0, 5\.0, z\)\)/);
  assert.match(WGSL, /smoothstep\(2\.5, 5\.0, z\)/);
  assert.match(WGSL, /max\(U\.gain\.xyz, vec3<f32>\(1e-3\)\)/);
  assert.match(WGSL, /1\.0 \/ max\(U\.gamma\.xyz, vec3<f32>\(1e-3\)\)/);
  assert.match(WGSL, /pow\(max\(c_in, vec3<f32>\(0\.0\)\)/);
  assert.match(WGSL, /exp2\(clamp\(stops, -4\.0, 4\.0\)\)/);
  assert.match(WGSL, /dot\(c, vec3<f32>\(0\.2126, 0\.7152, 0\.0722\)\)/);
  assert.match(WGSL, /exp2\(clamp\(toe, -1\.0, 1\.0\)\)/);
  assert.match(WGSL, /exp2\(clamp\(-shoulder, -1\.0, 1\.0\)\)/);
  assert.match(WGSL, /newY \/ max\(oldY, 1e-6\)/);
  assert.match(WGSL, /return max\(c, vec3<f32>\(0\.0\)\)/);
  assert.match(
    WGSL,
    /c = c \+ bloomSample[\s\S]*?c = applyHdrGrade\(c\);[\s\S]*?c = acesTonemap\(/,
    "HDR grade must run after bloom composition and before ACES",
  );
});

test("neutral HDR grade preserves representative linear samples", () => {
  const samples = [
    [0, 0, 0],
    [0.005, 0.01, 0.02],
    [0.18, 0.18, 0.18],
    [1, 2, 4],
    [16, 8, 2],
  ];
  for (const sample of samples) {
    const actual = hdrGrade(sample);
    actual.forEach((v, i) => assert.ok(Math.abs(v - sample[i]) <= 1e-6));
  }
});

test("every control min/max combination stays finite", () => {
  const bounds = [
    [-1, 1], [-1, 1], [-1, 1], [-1, 1], [-1, 1], // tonal zones
    [-1, 1], [-1, 1],                               // toe, shoulder
    [-0.15, 0.15], [-0.15, 0.15], [-0.15, 0.15],   // lift
    [0.5, 2], [0.5, 2], [0.5, 2],                  // gamma
    [0.5, 1.5], [0.5, 1.5], [0.5, 1.5],           // gain
  ];
  const samples = [[0, 0, 0], [0.01, 0.18, 1], [2, 8, 32]];
  for (let mask = 0; mask < 2 ** bounds.length; mask++) {
    const values = bounds.map((pair, i) => pair[(mask >> i) & 1]);
    const p = {
      tones: values.slice(0, 5),
      toe: values[5],
      shoulder: values[6],
      lift: values.slice(7, 10),
      gamma: values.slice(10, 13),
      gain: values.slice(13, 16),
    };
    for (const sample of samples)
      assert.ok(hdrGrade(sample, p).every(Number.isFinite), `non-finite at mask ${mask}`);
  }
});

test("lift and gain primarily affect their matching channel", () => {
  const sample = [0.25, 0.25, 0.25];
  const neutral = hdrGrade(sample);
  for (const field of ["lift", "gain"]) {
    for (let channel = 0; channel < 3; channel++) {
      const values = field === "lift" ? [0, 0, 0] : [1, 1, 1];
      values[channel] += 0.1;
      const changed = hdrGrade(sample, { [field]: values });
      const delta = changed.map((v, i) => Math.abs(v - neutral[i]));
      assert.ok(delta[channel] > delta[(channel + 1) % 3] + delta[(channel + 2) % 3]);
    }
  }
});

// ── L4-d (2026-10-04): bloom threshold in EXPOSED units; the mirror / PiP inset
// takes the frame's colour grade + dither. ─────────────────────────────────────
const ROOT_URL = new URL("../../", import.meta.url);
const src = (p) => readFileSync(new URL(p, ROOT_URL), "utf8");
const TSL_POST = src("js/render/three/tsl-post.js");
const CHUNKS = src(P.WGSL_CHUNKS);

// BRIGHT_FS's quadratic soft knee, verbatim (half-width = threshold / 2).
function brightK(l, t) {
  const knee = t * 0.5 + 1e-4;
  let soft = clamp(l - t + knee, 0, 2 * knee);
  soft = soft * soft / (4 * knee);
  return Math.max(soft, l - t) / Math.max(l, 1e-4);
}

test("the bright pass tests EXPOSED luminance on all three backends, output scene-referred", () => {
  const bright = /const BRIGHT_FS = `([\s\S]*?)`;/.exec(GLSL)[1];
  assert.match(bright, /uniform float uExposure;/);
  assert.match(bright, /float l = max\(max\(c\.r, c\.g\), c\.b\) \* uExposure;/, "GLX: luminance x exposure");
  assert.match(bright, /outColor = vec4\(c \* k, 1\.0\);/, "the output stays scene-referred (the composite exposes bloom)");
  const down = /const BLOOM_DOWN = `([\s\S]*?)`;/.exec(WGSL)[1];
  assert.match(down, /exposure\s*: f32,/, "WGX BloomDownU carries the exposure");
  assert.match(down, /let lum = max\(max\(c\.r, c\.g\), c\.b\) \* U\.exposure;/);
  assert.match(WGSL, /BLOOM_DOWN_UNIFORM_BYTES: 32,/, "BloomDownU grew to 32 B (vec2 + 6 f32, 16-aligned)");
  assert.match(TSL_POST, /const l = max\(max\(c\.r, c\.g\), c\.b\)\.mul\(brightU\.exposure\)\.toVar\(\);/, "TLX");
  assert.match(src("js/render/three/tlx-post.js"), /P\.bright\.U\.exposure\.value = o\.exposure/, "TLX uploads it");
  assert.match(src("js/render/glx/post.js"), /gl\.uniform1f\(brightU\.uExposure, opts && opts\.exposure !== undefined \? opts\.exposure : 1\.0\);/);
  assert.match(src("js/render/webgpu/wgx.js"), /s\[4\] = o\.exposure != null \? o\.exposure : 1\.0;/, "WGX uploads it");
});

test("exposed-units threshold keeps the shipped bloom at default knobs, and EXPOSURE now moves it", () => {
  // game.js passes threshold x the time-of-day exposure; at exposureMul 1 the
  // composite exposure IS that value, and the knee is scale-invariant:
  // k(l*E; T*E) == k(l; T) for every l — the shipped look, unchanged.
  for (const E of [0.86, 0.9, 1.0, 1.08]) {
    for (const T of [0.78, 0.82, 0.97]) {
      for (const l of [0, 0.2, 0.5, 0.7, 0.8, 0.9, 1.0, 1.5, 4, 40]) {
        assert.ok(Math.abs(brightK(l * E, T * E) - brightK(l, T)) < 2e-4, `E ${E} T ${T} l ${l}`);
      }
    }
  }
  // EXPOSURE x1.25 (exposureMul) now blooms more of the frame it brightens.
  assert.ok(brightK(0.7 * 1.25, 0.82) > brightK(0.7, 0.82));
  const game = src("js/game.js");
  assert.match(game, /po\.threshold = clamp\(_thresh \+ LT\.threshOff, 0\.4, 1\.2\) \* frame\.exposure;/,
    "game.js scales the per-TOD threshold by the TOD exposure (not by the EXPOSURE knob)");
  assert.match(src("js/garage/setup-camera.js"), /const threshold = \(t < 0\.4 \? 0\.4 : t > 1\.2 \? 1\.2 : t\) \* SP_EXPOSURE;/,
    "the garage present keeps its bloom in exposed units, matching the race clamp");
});

test("the mirror / PiP inset takes the composite's colour grade and dither on all three backends", () => {
  // GLX: one COLOUR_GRADE / DITHER_LSB string in both programs.
  const comp = /const COMPOSITE_FS = `([\s\S]*?)`;\n/.exec(GLSL)[1];
  const mir = /const MIRROR_FS = `([\s\S]*?)`;/.exec(GLSL)[1];
  for (const s of [comp, mir]) {
    assert.match(s, /\$\{COLOUR_GRADE\}/);
    assert.match(s, /\$\{DITHER_LSB\}/);
  }
  assert.match(comp, /c = colourGrade\(c\);/);
  assert.match(comp, /c = ditherLSB\(c\);/);
  assert.match(mir, /if \(uHdr > 0\.5\) \{\s*c \*= uExposure;\s*if \(uHdrGradeOn > 0\.5\) c = applyHdrGrade\(c\);\s*c = ditherLSB\(colourGrade\(acesTonemap\(c \/ uWhitePoint\)\)\);\s*\}/,
    "graded only on the HDR path (post off = the frame is ungraded too)");
  const post = src("js/render/glx/post.js");
  for (const u of ["uGradeShadow", "uGradeHi", "uGradeStr", "uContrast", "uVibrance", "uSaturation", "uTint", "uBlackLift", "uGrainTime"])
    assert.ok(new RegExp(`mirU = locs\\(mirProg, \\[[^\\]]*"${u}"`).test(post), `GLX mirror locates ${u}`);
  // WGX: the shared leaves, gated by BlitU.params.w (the plain tonemap blit stays ungraded).
  assert.match(CHUNKS, /fn colourGradeP\(/);
  assert.match(CHUNKS, /fn ditherLSB\(/);
  assert.match(WGSL, /\$\{colourGradeLeaf\}/, "the WGX composite uses the same leaf");
  assert.match(WGSL, /c = ditherLSB\(c, in\.pos\.xy, U\.fx\.z\);/);
  assert.match(CHUNKS, /return vec4<f32>\(select\(c, graded, B\.params\.w > 0\.5\), 1\.0\);/);
  const wgx = src("js/render/webgpu/wgx.js");
  assert.match(wgx, /_mirrorComposite\(exposure, _postReady \? o\.tune : _TONE_STANDIN, _postReady \? o : null\);/);
  assert.match(wgx, /_mirData\[3\] = 1; _mirData\[10\] = frameTime;/);
  // TLX: the composite's grade/dither builders on the mirror's tone-mapped colour.
  const tmir = TSL_POST.slice(TSL_POST.indexOf("const mirror = {"));
  assert.match(tmir, /colourGradeT\(t\);\s*ditherT\(t, vec2\(screenCoordinate\.xy\)\);/);
  assert.match(TSL_POST, /colourGradeT\(c\);/, "the composite calls the same builder");
});

// #7673: the inset must run the composite's grade STAGES in the composite's order — exposure, the HDR grade behind
// the same gate, the curve, the colour grade, the dither — on TLX (both mirror source types) and GLX. Each list is
// read from the program text, so a stage dropped from (or added to) one side fails here.
test("mirror-vs-main grade parity: the inset runs the composite's grade stages in order (TLX and GLX, #7673)", () => {
  // Each stage call with its first two arguments, in source order: the mirror must list the composite's stages, in
  // the composite's order, keyed on its OWN target type (mirrorU.hdr where the composite reads C.sceneHdr).
  const calls = (text, names) => [...text.matchAll(new RegExp(`\\b(${names.join("|")})\\((?=([^,()]*)(?:, ([\\w.]+))?)`, "g"))]
    .map((m) => [m[1], m[3] || ""].join(" ").trim());
  const raw = readFileSync(new URL("../../js/render/three/tsl-post.js", import.meta.url), "utf8");
  const compStart = raw.indexOf("function compositeFrag(hi)");
  const comp = raw.slice(raw.indexOf("c.mulAssign(C.exposure);", compStart), raw.indexOf("return vec4(c, ", compStart));   // #14265: the alpha is outA (the MB car tag)
  const tone = /function mirrorTone\(c\) \{([\s\S]*?)\n    \}/.exec(raw)[1];
  const TS = ["hdrGradeT", "toneOutT", "colourGradeT", "ditherT"];
  const tlx = { comp: calls(comp, TS), mir: calls(tone, TS).map((x) => x.replace("mirrorU.hdr", "C.sceneHdr")) };
  assert.deepEqual(tlx, { comp: ["hdrGradeT", "toneOutT C.sceneHdr", "colourGradeT", "ditherT fragXY"],
    mir: ["hdrGradeT", "toneOutT C.sceneHdr", "colourGradeT", "ditherT vec2"] }, "TLX mirror = composite stages");
  assert.match(tone, /^\s*const t = vec3\(c\.mul\(C\.exposure\)\)\.toVar\(\);[\s\S]*?If\(C\.hdrGradeOn\.greaterThan\(0\.5\)\.and\(mirrorU\.hdr\.greaterThan\(0\.5\)\)\.and\(C\.sceneHdr\.greaterThan\(0\.5\)\),[\s\S]*return t;\s*$/,
    "the composite's exposure and HDR-grade gate (on the mirror's target type); graded on BOTH types, no raw passthrough");
  // GLX: COMPOSITE_FS main from the grade up to the flare vs MIRROR_FS main (nested calls read innermost first).
  const glComp = /const COMPOSITE_FS = `([\s\S]*?)`;\n/.exec(GLSL)[1];
  const glMir = /const MIRROR_FS = `([\s\S]*?)`;/.exec(GLSL)[1];
  const GS = ["applyHdrGrade", "acesTonemap", "colourGrade", "ditherLSB"];
  const cMain = glComp.slice(glComp.indexOf("void main()"));
  const compOrder = [...new Set(calls(cMain, GS).map((x) => x.split(" ")[0]))];
  const mirOrder = calls(glMir.slice(glMir.indexOf("void main()")), GS).map((x) => x.split(" ")[0]);
  assert.deepEqual([mirOrder[0], ...mirOrder.slice(1).reverse()], compOrder, "GLX mirror = composite stages");
  // Every HDR-grade input the shared HDR_GRADE reads is declared, located and uploaded for the mirror program.
  const glPost = src("js/render/glx/post.js");
  const locList = /mirU = locs\(mirProg, \[([^\]]*)\]/.exec(glPost)[1];
  const missing = ["uTone0", "uTone1", "uLift", "uGamma", "uGain", "uHdrGradeOn"].filter((u) =>
    !glMir.includes(` ${u};`) || !locList.includes(`"${u}"`) || !glPost.includes(`(mirU.${u}, `));
  assert.deepEqual({ missing, shared: [glComp, glMir].map((x) => x.includes("${HDR_GRADE}")) }, { missing: [], shared: [true, true] });
  // The streak uniforms carry the knob only: flareStr is the shed's one gain (uFlareStreak is a tightness).
  assert.doesNotMatch(glPost, /"flareStreak2?", [^\n]*swFlareK/, "no swFlareK on the streak uniforms");
});

// CPU execution of the actual TSL snippets; GPU shader/image validation remains separate.
test("post identity gates skip only exact-neutral work and preserve active sample arithmetic", () => {
class N {
 constructor(v){this.v=Array.isArray(v)?v.slice():[v];}
 op(b,f){b=b instanceof N?b:new N(b);const n=Math.max(this.v.length,b.v.length);return new N(Array.from({length:n},(_,i)=>f(this.v[i%this.v.length],b.v[i%b.v.length])));}
 get x(){return new N(this.v[0]);}get y(){return new N(this.v[1]);}get z(){return new N(this.v[2]);}get r(){return this.x;}get g(){return this.y;}get b(){return this.z;}get rgb(){return new N(this.v.slice(0,3));}
 add(b){return this.op(b,(a,b)=>a+b);}sub(b){return this.op(b,(a,b)=>a-b);}mul(b){return this.op(b,(a,b)=>a*b);}div(b){return this.op(b,(a,b)=>a/b);}negate(){return this.mul(-1);}oneMinus(){return new N(1).sub(this);}equal(b){return this.op(b,(a,b)=>a===b);}notEqual(b){return this.op(b,(a,b)=>a!==b);}lessThan(b){return this.op(b,(a,b)=>a<b);}and(b){return this.op(b,(a,b)=>a&&b);}or(b){return this.op(b,(a,b)=>a||b);}toVar(){return new N(this.v);}assign(b){this.v=b.v.slice();}
}
const vector=(...args)=>new N(args.flatMap(x=>x instanceof N?x.v:[x]));
const support={vec2:vector,vec3:vector,dot:(a,b)=>new N(a.mul(b).v.reduce((a,b)=>a+b)),luma601:(c)=>new N(c.mul(vector(.299,.587,.114)).v.reduce((a,b)=>a+b)),luma709:(c)=>new N(c.mul(vector(.2126,.7152,.0722)).v.reduce((a,b)=>a+b)),max:(a,b)=>a.op(b,Math.max),clamp:(a,lo,hi)=>a.op(lo,Math.max).op(hi,Math.min),exp2:a=>new N(a.v.map(x=>2**x)),select:(cond,a,b)=>cond.v[0]?a:b,If:(cond,yes)=>{if(cond.v[0])yes();return{Else(no){if(!cond.v[0])no();}};}};
const src=readFileSync(new URL("../../js/render/three/tsl-post.js", import.meta.url), "utf8");
const ca=src.slice(src.indexOf('    const caScene ='),src.indexOf('\n\n    // The post-ACES'));
for(const strength of [0,1e-8,.001,.2])for(const uv of [[0,0],[.5,.5],[.97,.33]]){
 let taps=0;const sample=u=>{taps++;return new N([u.v[0],u.v[1],u.v[0]+u.v[1]]);};
 const scope={...support,C:{chromAb:new N(strength)},TL:u=>new N([u.v[0],1-u.v[1]]),sceneT:{sample},uv:new N(uv)};
 const out=vm.runInNewContext(ca+';caScene(uv).v',scope,{filename:absSrc('js/render/three/tsl-post.js')});
 const dd=uv.map(x=>x-.5),a=strength*.004*dd.reduce((a,b)=>a+b*b,0);
 const expected=[uv[0]+dd[0]*a,1-uv[1],(uv[0]-dd[0]*a)+(1-(uv[1]-dd[1]*a))];
 assert.deepEqual(Array.from(out),expected);assert.equal(taps,strength===0?1:3);
}
let powers=0;const pow=(a,b)=>{powers+=a.v.length;return a.op(b,Math.pow);};
const grade=src.slice(src.indexOf('      const lift ='),src.indexOf('      // five overlapping'));
for(const gamma of [[1,1,1],[1,1,1.000001],[.5,1,2],[0,1,1]])for(const rgb of [[-1,0,1e-8],[.01,.18,4],[16,8,2]]){
 powers=0;const lift=[.1,-.1,0],gain=[.9,1.1,.0001],c=new N(rgb);
 vm.runInNewContext(grade,{...support,pow,c,C:{lift:new N(lift),gain:new N(gain),gamma:new N(gamma)}},{filename:absSrc('js/render/three/tsl-post.js')});
 assert.deepEqual(c.v,rgb.map((x,i)=>lift[i]+(Math.max(gain[i],.001)-lift[i])*Math.max(x,0)**(1/Math.max(gamma[i],.001))));
 assert.equal(powers,gamma.every(x=>x===1)?0:3);
}
const toeStart=src.indexOf('      If(C.tone1.y.notEqual');
const toe=src.slice(toeStart,src.indexOf('\n    }\n',toeStart));
for(const controls of [[0,0],[1e-8,0],[0,1e-8],[-1,1]])for(const rgb of [[0,0,0],[1e-8,2e-8,0],[.01,.18,4],[16,8,2]]){
 powers=0;const c=new N(rgb);vm.runInNewContext(toe,{...support,pow,c,C:{tone1:new N([0,...controls])}},{filename:absSrc('js/render/three/tsl-post.js')});
 assert.equal(powers,controls.every(x=>x===0)?0:1);
 assert.ok(c.v.every(Number.isFinite));
 const expected=applyToeShoulder(rgb,...controls);
 c.v.forEach((v,i)=>assert.ok(Math.abs(v-expected[i]) <= 1e-12*Math.max(1,Math.abs(expected[i]))));
}


});
