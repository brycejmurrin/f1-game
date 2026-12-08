// #9283 m2 (#7151): ONE frustum "same pack" check, ONE env-probe cap and ONE lamp-halo per-lamp step for GLX + TLX.
// InstCells.samePlanes / InstCells.ENV_CULL_M / PostCommon.glowLamp; WGX is frozen (D-049) and keeps its copies.
// Characterization: each helper is checked against the inline code both backends carried before the carve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (p) => readFileSync(join(ROOT, p), "utf8");
function load(path, globals = {}) {
  const ctx = vm.createContext({ ...globals });
  vm.runInContext(read(path), ctx, { filename: absSrc(path) });
  return ctx;
}
let seed = 9283;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

// The pre-carve inline plane loop (glx.js / tlx.js cullInstances).
function refSamePlanes(cullPlanes, planes) {
  let samePack = true, po = 0;
  for (let pi = 0; pi < 6 && samePack; pi++) {
    const p = planes[pi];
    for (let k = 0; k < 4; k++, po++) { if (cullPlanes[po] !== p[k]) { samePack = false; break; } }
  }
  return samePack;
}

test("InstCells.samePlanes matches the inline plane loop; ENV_CULL_M is 150", () => {
  const IC = vm.runInContext("InstCells", load("js/render/shared/inst-cells.js", { localStorage: { getItem: () => null } }));
  assert.equal(IC.ENV_CULL_M, 150);
  const planes = Array.from({ length: 6 }, () => Array.from({ length: 4 }, () => rnd() * 200 - 100));
  const snap = new Float32Array(24);
  planes.forEach((p, i) => p.forEach((v, k) => { snap[i * 4 + k] = v; }));
  const exact = new Float64Array(planes.flat());
  for (const cull of [snap, exact]) {
    assert.equal(IC.samePlanes({ _cullPlanes: cull }, planes), refSamePlanes(cull, planes));
  }
  assert.equal(IC.samePlanes({ _cullPlanes: exact }, planes), true);
  for (let i = 0; i < 24; i++) {
    const c = exact.slice(); c[i] += 1e-9;
    assert.equal(IC.samePlanes({ _cullPlanes: c }, planes), false, `plane float ${i}`);
    assert.equal(refSamePlanes(c, planes), false);
  }
});

// The pre-carve inline per-lamp math (glx.js / tlx.js drawGlow).
function refLamp(lights, o, ex, ey, ez) {
  const glareW = lights[o + 14];
  if (!(glareW > 0)) return null;
  const cx = lights[o], cy = lights[o + 1], cz = lights[o + 2];
  const dxE = cx - ex, dyE = cy - ey, dzE = cz - ez;
  const dEye = Math.sqrt(dxE * dxE + dyE * dyE + dzE * dzE);
  const fade = Math.min(1, Math.max(0, (170 - dEye) / 110));
  if (fade <= 0) return null;
  let r = lights[o + 3], g = lights[o + 4], b = lights[o + 5];
  const rad = lights[o + 6];
  const cm = Math.max(r, g, b) || 1;
  const csc = Math.min(1, 3.2 / cm) * (0.5 + 0.5 * Math.min(1, cm / 40)) * fade * glareW;
  r *= csc; g *= csc; b *= csc;
  const brad = Math.min(2.2, rad * 0.10) * (0.7 + 0.6 * Math.min(glareW, 2));
  return [cx, cy, cz, r, g, b, brad];
}

test("PostCommon.glowLamp is bit-identical to the inline per-lamp halo math", () => {
  const glowLamp = vm.runInContext("PostCommon.glowLamp", load("js/render/shared/post-common.js"));
  const n = 400, lights = new Float32Array(n * 15);
  for (let i = 0; i < n; i++) {
    const o = i * 15;
    for (let k = 0; k < 3; k++) lights[o + k] = rnd() * 400 - 200;
    for (let k = 3; k < 6; k++) lights[o + k] = i % 17 === 0 ? 0 : rnd() * (i % 3 ? 600 : 20);
    lights[o + 6] = rnd() * 40;
    lights[o + 14] = [0, -1, NaN, 0.4, 1, 2.5][i % 6];
  }
  const out = new Float64Array(7);
  let drawn = 0, skipped = 0;
  for (const eye of [[0, 0, 0], [60, 5, -30]]) {
    for (let i = 0; i < n; i++) {
      const want = refLamp(lights, i * 15, ...eye);
      out.fill(-7);
      const got = glowLamp(lights, i * 15, ...eye, out);
      assert.equal(got, want !== null, `lamp ${i}`);
      if (want) { assert.deepEqual(Array.from(out), want, `lamp ${i}`); drawn++; } else skipped++;
    }
  }
  assert.ok(drawn > 50 && skipped > 50, `both branches exercised: ${drawn} drawn, ${skipped} skipped`);
});

// The drawGlow delegation is behaviour-checked by tlx-6577a / tlx-glow-instancing, whose harnesses run each backend's
// drawGlow against PostCommon. cullInstances has no VM harness, so its fast path is read from source.
test("GLX and TLX cullInstances read InstCells.samePlanes and the shared probe cap", () => {
  for (const [name, src] of [["glx.js", read("js/render/glx/glx.js")], ["tlx.js", read("js/render/three/tlx.js")]]) {
    assert.match(src, /InstCells\.sameRadial\(batch, eye, cd, fog\)\s+&& InstCells\.samePlanes\(batch, planes\)/, name);
    assert.match(src, /InstCells\.ENV_CULL_M\b/, `${name} reads the shared probe cap`);
  }
});
