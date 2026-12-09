// #7604 (#7437 row 3, Bryce's D2 A): the GGX denominator guard max(PI*d*d, 1e-6)
// engaged below a = 0.02375 (roughness 0.154) and there made smoother surfaces
// DIMMER: a puddle (roughness 0.02) peaked at D = 0.16 instead of rising. Each
// backend now floors a inside D_GGX, at the same value, high enough that the
// guard never engages. Pixel change decided by #7437 D2 A.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

// The D_GGX body of each backend, up to its closing brace / setLayout.
const BODIES = {
  tlx: src("js/render/three/tsl-pbr.js").match(/const D_GGX = Fn\(\(\[NoH, (\w+)\]\) => \{([\s\S]*?)\}\)\.setLayout/),
  glx: src("js/render/glx/shaders/glsl-lit.js").match(/float D_GGX\(float NoH, float (\w+)\) \{([\s\S]*?)\n\}/),
  wgx: src("js/render/webgpu/wgsl-chunks.js").match(/fn D_GGX\(NoH: f32, (\w+): f32\) -> f32 \{([\s\S]*?)\n\}/),
};
const FLOOR_RE = {
  tlx: (p) => new RegExp(`const a = max\\(${p}, ([0-9.]+)\\);`),
  glx: (p) => new RegExp(`float a = max\\(${p}, ([0-9.]+)\\);`),
  wgx: (p) => new RegExp(`let a = max\\(${p}, ([0-9.]+)\\);`),
};
const GUARD = 1e-6;

const floorOf = (k) => {
  const m = BODIES[k];
  assert.ok(m, `${k}: D_GGX not found`);
  const f = m[2].match(FLOOR_RE[k](m[1]));
  assert.ok(f, `${k}: D_GGX has no roughness floor on its alpha parameter`);
  // the floored alpha must be the one squared
  assert.match(m[2], /a2 = a \* a|a2 = a\.mul\(a\)/, `${k}: a2 must square the floored a`);
  return { floor: Number(f[1]), guard: Number(m[2].match(/,\s*(1e-\d+)\)+;/)?.[1]) };
};

// The shaders' formula, in f64 (the shape of every backend's body).
const D = (NoH, aIn, floor) => {
  const a = Math.max(aIn, floor), a2 = a * a;
  const d = NoH * NoH * (a2 - 1) + 1;
  return a2 / Math.max(Math.PI * d * d, GUARD);
};

test("GLX, TLX and WGX floor GGX alpha at the same value", () => {
  const f = Object.keys(BODIES).map(floorOf);
  assert.ok(f.every((x) => x.floor === f[0].floor), JSON.stringify(f));
  assert.ok(f.every((x) => x.guard === GUARD), `denominator guard stays ${GUARD}: ${JSON.stringify(f)}`);
});

test("the floor sits above where the 1e-6 guard engages, so every a >= floor is unchanged", () => {
  const { floor } = floorOf("glx");
  const engage = (GUARD / Math.PI) ** 0.25;   // PI * a^4 = guard at NoH = 1
  assert.ok(floor >= engage, `floor ${floor} < guard engage point ${engage}`);
  assert.ok(floor < 0.03, `floor ${floor} reaches roughness the shipped look relies on (clearcoat a 0.03)`);
});

test("peak glint never dims as a surface gets smoother (puddle roughness 0.02)", () => {
  const { floor } = floorOf("tlx");
  let prev = 0;
  for (let r = 1; r >= 0.005; r -= 0.005) {
    const peak = D(1, r * r, floor);
    assert.ok(peak >= prev * (1 - 1e-12), `peak fell at roughness ${r.toFixed(3)}: ${peak} < ${prev}`);
    prev = peak;
  }
  const puddle = D(1, 0.02 * 0.02, floor);
  assert.ok(puddle > 500, `puddle peak ${puddle} (base gave 0.16)`);
});
