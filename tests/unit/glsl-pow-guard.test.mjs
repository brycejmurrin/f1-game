// #10470 member 3, #12689: every GLX and WGX lit-shader pow() of a car-finish term that can reach 0 carries TLX's
// max(..., 1e-4) guard (js/render/three/tsl-lit.js), so a zero or driver-rounded negative base never reaches pow()
// (undefined in GLSL/WGSL; NaN on mobile GPUs, 0 on SwiftShader, hence a text pin).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("GLX glsl-lit: each pow(pvNH ...) site is guarded like TLX", () => {
  const glx = src("js/render/glx/shaders/glsl-lit.js");
  const guarded = glx.match(/pow\(max\(pvNH, 1e-4\), /g) || [];
  assert.ok(guarded.length >= 4, `expected the 4 guarded pvNH pow sites, found ${guarded.length}`);
  assert.deepEqual(glx.match(/pow\(pvNH\b/g), null, "an unguarded pow(pvNH, n) remains");
});

test("GLX glsl-lit: bNH is floored at its definition and pvHue's pow is guarded (#12689 R1)", () => {
  const glx = src("js/render/glx/shaders/glsl-lit.js");
  assert.match(glx, /float bNH = max\(pvNH, 1e-4\);/, "bNH must be floored where it is defined");
  assert.deepEqual(glx.match(/float bNH = pvNH;/g), null, "bNH aliases the unguarded pvNH");
  assert.deepEqual(glx.match(/pow\(pvHue\b/g), null, "an unguarded pow(pvHue, ..) remains");
  assert.ok(/pow\(max\(pvHue, vec3\(1e-4\)\), /.test(glx), "expected the guarded pvHue pow site");
});

test("WGX wgsl-chunks: pvNH, bNH and pvHue pow sites are guarded (#12689 R2)", () => {
  const wgx = src("js/render/webgpu/wgsl-chunks.js");
  assert.deepEqual(wgx.match(/pow\(pvNH\b/g), null, "an unguarded pow(pvNH, n) remains");
  assert.ok((wgx.match(/pow\(max\(pvNH, 1e-4\), /g) || []).length >= 4, "expected the 4 guarded pvNH pow sites");
  assert.match(wgx, /let bNH = max\(pvNH, 1e-4\);/, "bNH must be floored where it is defined");
  assert.deepEqual(wgx.match(/let bNH = pvNH;/g), null, "bNH aliases the unguarded pvNH");
  assert.deepEqual(wgx.match(/pow\(pvHue\b/g), null, "an unguarded pow(pvHue, ..) remains");
  assert.ok(/pow\(max\(pvHue, vec3<f32>\(1e-4\)\), /.test(wgx), "expected the guarded pvHue pow site");
});

test("TLX tsl-lit keeps the same guard the GLX pin mirrors", () => {
  const tlx = src("js/render/three/tsl-lit.js");
  assert.ok((tlx.match(/pow\(max\(pvNH, 1e-4\)/g) || []).length >= 4, "TLX's guard moved: re-pin both sides");
});

test("GLX and WGX truematte pvLit pow floors its base like TLX (#12826)", () => {
  for (const p of ["js/render/glx/shaders/glsl-lit.js", "js/render/webgpu/wgsl-chunks.js"]) {
    const s = src(p);
    assert.deepEqual(s.match(/pow\(min\(/g), null, `${p}: an unguarded pow(min(..)) remains (base can reach 0)`);
    assert.deepEqual(s.match(/pow\(pvLit\b/g), null, `${p}: an unguarded pow(pvLit, n) remains`);
    assert.ok(s.includes("pow(clamp(pvLit, 1e-4, 0.85), 0.55)"), `${p}: expected the floored truematte pow site`);
  }
  const tlx = src("js/render/three/tsl-lit.js");
  assert.ok(tlx.includes("pow(max(min(pvLit, 0.85), 1e-4), 0.55)"), "TLX's truematte guard moved: re-pin both sides");
});

test("GLX cited shaders rewrite descending smoothstep and guard horizon pow (#16219 U2)", () => {
  const lit = src("js/render/glx/shaders/glsl-lit.js");
  const sky = src("js/render/glx/shaders/glsl-sky.js");
  const fx = src("js/render/glx/shaders/glsl-fx.js");
  const leftover = [];
  if (/smoothstep\([^,\n]+,\s*0\.0,/.test(lit)) leftover.push("glsl-lit descending smoothstep(..., 0.0, ...)");
  if (lit.indexOf("1.0 - smoothstep(0.0, 0.05, abs(fract(y / 1.25) - 0.5) - 0.46)") === -1) leftover.push("glsl-lit concrete seam");
  if (sky.indexOf("mix(horizonO, zenithO, pow(up, uSkyGrad))") !== -1) leftover.push("glsl-sky unguarded pow(up, uSkyGrad)");
  if (sky.indexOf("pow(max(up, 1e-4), uSkyGrad)") === -1) leftover.push("glsl-sky missing horizon pow guard");
  if (sky.indexOf("smoothstep(srad, srad * 0.35, d)") !== -1) leftover.push("glsl-sky descending star disc");
  if (sky.indexOf("1.0 - smoothstep(srad * 0.35, max(srad, 1e-5), d)") === -1) leftover.push("glsl-sky missing ascending star disc");
  if (fx.indexOf("smoothstep(1.0, 0.4, abs(vUV.x))") !== -1) leftover.push("glsl-fx descending MARK_FS x");
  if (fx.indexOf("1.0 - smoothstep(0.4, max(1.0, 1e-5), abs(vUV.x))") === -1) leftover.push("glsl-fx missing ascending MARK_FS x");
  if (fx.indexOf("1.0 - smoothstep(0.3, max(1.0, 1e-5), abs(vUV.y))") === -1) leftover.push("glsl-fx missing ascending MARK_FS y");
  assert.deepEqual(leftover, []);
});
