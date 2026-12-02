// skidmarks-quad-cache.test.mjs — the batched skid trail caches each mark's
// world-space quad per ring slot and still draws the SAME bytes (#7943 m3).
//
// WHY THIS EXISTS. rebuild() re-derived all 6 corners of every live mark each
// time the trail was dirty or the eye moved 16 m. A laid mark never changes, so
// js/fx/skidmarks.js packs it once into a per-slot cache that travels with the
// mark when stampFor() shifts the ring. A stale cache entry would draw a mark
// where an older one lay. This drives the cached module and an always-repack
// twin (the same source with the cache check removed) through one seeded run —
// culling, ring wrap, rival insertion past AI_CAP, reset and eye moves — and
// requires identical batch bytes at every draw. A second test pins the packing
// against the pre-cache formula, and a third reports CPU time and cache size.
// Run: node --test tests/unit/skidmarks-quad-cache.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeRng } from "../helpers/seeded-fuzz.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = fs.readFileSync(path.join(ROOT, "js/fx/skidmarks.js"), "utf8");
const CACHE_CHECK = "if (!packed[s]) { pack(M, quads[s]); packed[s] = 1; }";
const UNCACHED_SRC = SRC.replace(CACHE_CHECK, "pack(M, quads[s]);");

const rngFn = (seed) => { const r = makeRng(seed); return () => r.unit(); };
function make(src) {
  const ctx = vm.createContext({ Float32Array, Float64Array, Uint8Array, Array, Math });
  seedLog(ctx);
  return vm.runInContext(src + ";SkidMarks", ctx).create();
}
function batch(skids, eye) {
  let got = null, rebuilt = false;
  skids.draw({ drawSkidBatch: (verts, n, rb) => { got = new Uint8Array(Float32Array.from(verts.subarray(0, n * 5)).buffer); rebuilt = rb; return true; } }, eye);
  return { got, rebuilt };
}
function randMat(rng, cx, cz, spread) {
  const yaw = rng() * Math.PI * 2, c = Math.cos(yaw), s = Math.sin(yaw);
  const m = new Float32Array(16);
  m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c; m[15] = 1;
  m[12] = cx + (rng() - 0.5) * spread; m[13] = rng() * 2; m[14] = cz + (rng() - 0.5) * spread;
  return m;
}

test("the uncached twin is a real twin (the cache check is where the test expects it)", () => {
  assert.ok(SRC.includes(CACHE_CHECK), "js/fx/skidmarks.js rebuild() no longer has the per-slot cache check this test patches out");
  assert.notEqual(UNCACHED_SRC, SRC);
});

test("cached batch bytes equal an always-repack twin through wrap, rival shifts, reset and eye moves", () => {
  const ops = rngFn(0x7943), A = make(SRC), B = make(UNCACHED_SRC);
  const tA = Array.from({ length: 6 }, () => ({ t: 0 })), tB = tA.map(() => ({ t: 0 }));
  let eye = [0, 0, 0], compared = 0, culled = 0, maxLive = 0;
  for (let step = 0; step < 8000; step++) {
    const r = ops();
    if (r < 0.45) { const m = randMat(ops, eye[0], eye[2], 400); A.stamp(m, true, 0.1); B.stamp(m, true, 0.1); }
    else if (r < 0.85) { const k = (ops() * tA.length) | 0, m = randMat(ops, eye[0], eye[2], 400); A.stampFor(tA[k], m, true, 0.1); B.stampFor(tB[k], m, true, 0.1); }
    else if (r < 0.95) eye = [eye[0] + (ops() - 0.5) * 60, 0, eye[2] + (ops() - 0.5) * 60];
    else if (r < 0.952) { A.reset(); B.reset(); }
    maxLive = Math.max(maxLive, A.count);
    if (step % 5 !== 0) continue;
    const a = batch(A, eye), b = batch(B, eye);
    assert.equal(a.rebuilt, b.rebuilt, `step ${step}: rebuild flag`);
    assert.deepEqual(a.got, b.got, `step ${step}: batch bytes`);
    if (a.got.length / 120 < A.count) culled++;
    compared++;
  }
  assert.equal(A.otherCount, B.otherCount);
  assert.ok(compared > 1000 && culled > 100 && maxLive === 120, `coverage: ${compared} draws, ${culled} culled, max live ${maxLive}`);
});

test("a packed quad matches the pre-cache corner formula", () => {
  // Frozen from rebuild() before #7943 m3, written straight into a Float32 batch.
  const W = 0.6, L = 2.2, C = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5];
  const rng = rngFn(0x3), skids = make(SRC);
  const m = randMat(rng, 5, -7, 20);
  skids.stamp(m, true, 0.1);
  const { got } = batch(skids, [0, 0, 0]);
  const want = new Float32Array(30);
  let o = 0;
  for (let v = 0; v < 6; v++) {
    const ax = C[v * 2], ay = C[v * 2 + 1], lx = ax * W, lz = ay * L;
    want[o++] = m[0] * lx + m[4] * 0.02 + m[8] * lz + m[12];
    want[o++] = m[1] * lx + m[5] * 0.02 + m[9] * lz + m[13];
    want[o++] = m[2] * lx + m[6] * 0.02 + m[10] * lz + m[14];
    want[o++] = ax * 2;
    want[o++] = ay * 2;
  }
  assert.deepEqual(got, new Uint8Array(want.buffer));
});

test("eye-move rebuild CPU time, cached vs repack (reported, not asserted)", (t) => {
  const run = (src) => {
    const rng = rngFn(0x11), s = make(src);
    for (let i = 0; i < 200; i++) s.stamp(randMat(rng, 0, 0, 200), true, 0.1);
    const gfx = { drawSkidBatch: () => true };
    let x = 0;
    for (let i = 0; i < 2000; i++) s.draw(gfx, [(x += 17), 0, 0]);   // warm-up
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) s.draw(gfx, [(x = (x + 17) % 340), 0, 0]);   // every draw rebuilds
    return (performance.now() - t0) / 20000 * 1000;
  };
  const cached = run(SRC), repack = run(UNCACHED_SRC);
  t.diagnostic(`rebuild per eye move (120 live marks): cached ${cached.toFixed(2)} us, repack ${repack.toFixed(2)} us; cache 120 x 30 floats = 14400 B`);
  assert.ok(cached > 0 && repack > 0);
});
