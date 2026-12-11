// #10470 member 3: every GLX lit-shader pow() of the sun half-vector term carries TLX's max(..., 1e-4) guard
// (js/render/three/tsl-lit.js), so a zero or driver-rounded negative base never reaches pow() (undefined in GLSL).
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

test("TLX tsl-lit keeps the same guard the GLX pin mirrors", () => {
  const tlx = src("js/render/three/tsl-lit.js");
  assert.ok((tlx.match(/pow\(max\(pvNH, 1e-4\)/g) || []).length >= 4, "TLX's guard moved: re-pin both sides");
});
