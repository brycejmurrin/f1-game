// light-cap-parity — the lit-shader light cap agrees across LightBudget, WGSL and GLSL (#10701).
//
// LightBudget.MAX (js/render/shared/light-budget.js) is the ONE source for the
// point-light slot count. The WGX table (wgsl-chunks.js MAX_LIGHTS and the
// `lights : array<Light, N>` storage binding) and the GLX lit shader
// (glsl-lit.js `const int MAX_LIGHTS = N;`) restate it as literals. Each must
// equal LightBudget.MAX; a drift names the file. Pure: LightBudget in a VM, the
// shader constants read from source.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const BUDGET = "js/render/shared/light-budget.js";
const WGSL = "js/render/webgpu/wgsl-chunks.js";
const GLSL = "js/render/glx/shaders/glsl-lit.js";
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function budgetMax() {
  const ctx = { Math, Object };
  vm.createContext(ctx);
  vm.runInContext(read(BUDGET) + "\n;globalThis.LightBudget = LightBudget;", ctx, { filename: absSrc(BUDGET) });
  const max = ctx.LightBudget.MAX;
  assert.ok(Number.isInteger(max) && max > 0, `${BUDGET}: LightBudget.MAX is not a positive integer (${max})`);
  return max;
}

function one(file, re, what) {
  const hits = [...read(file).matchAll(re)];
  assert.equal(hits.length, 1, `${file}: expected exactly one ${what}, found ${hits.length}`);
  return Number(hits[0][1]);
}

test("WGSL MAX_LIGHTS equals LightBudget.MAX", () => {
  const max = budgetMax();
  const n = one(WGSL, /^\s*MAX_LIGHTS:\s*(\d+)\s*,/gm, "MAX_LIGHTS table entry");
  assert.equal(n, max, `${WGSL}: MAX_LIGHTS is ${n} but LightBudget.MAX is ${max}: ${WGSL} drifted`);
});

test("WGSL lights storage array length equals LightBudget.MAX", () => {
  const max = budgetMax();
  const n = one(WGSL, /var<storage,\s*read>\s+lights\s*:\s*array<Light,\s*(\d+)>/g, "`lights : array<Light, N>` binding");
  assert.equal(n, max, `${WGSL}: lights array<Light, ${n}> but LightBudget.MAX is ${max}: ${WGSL} drifted`);
});

test("GLSL MAX_LIGHTS equals LightBudget.MAX", () => {
  const max = budgetMax();
  const n = one(GLSL, /const\s+int\s+MAX_LIGHTS\s*=\s*(\d+)\s*;/g, "`const int MAX_LIGHTS`");
  assert.equal(n, max, `${GLSL}: MAX_LIGHTS is ${n} but LightBudget.MAX is ${max}: ${GLSL} drifted`);
});
