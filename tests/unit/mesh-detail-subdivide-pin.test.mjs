/* mesh-detail-subdivide-pin.test.mjs — MeshDetail.subdivide output pinned before the move to
 * js/render/shared/mesh-detail-subdivide.js (tip f43a1452). A cube and an open fan, Loop and
 * Butterfly, levels 1 and 2, plain and with creaseEdges(30) plus every vertex listed as a corner.
 * nv / ni are vertex and index counts; sum is FNV-1a over the Float32 position bits.
 *
 * Run: node --test tests/unit/mesh-detail-subdivide-pin.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = vm.createContext({
  Float32Array, Float64Array, Uint32Array, Uint8Array, Int32Array,
  Map, Math, Object, Array, Error, Infinity, isFinite, Number,
});
vm.runInContext(readFileSync(absSrc("js/render/shared/mesh-detail-subdivide.js"), "utf8"), ctx, { filename: absSrc("js/render/shared/mesh-detail-subdivide.js") });
vm.runInContext(readFileSync(absSrc("js/render/shared/mesh-detail.js"), "utf8"), ctx, { filename: absSrc("js/render/shared/mesh-detail.js") });
const MD = vm.runInContext("MeshDetail", ctx);

const QUADS = [
  [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
  [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
  [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
  [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
  [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
  [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
];
function cube() {
  const pos = [], idx = [];
  const key = new Map();
  for (const q of QUADS) {
    const ids = q.map((p) => {
      const k3 = p.join(",");
      if (key.has(k3)) return key.get(k3);
      const id = pos.length / 3;
      pos.push(p[0] * 0.5, p[1] * 0.5, p[2] * 0.5);
      key.set(k3, id);
      return id;
    });
    idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return MD.mesh(pos, idx);
}

function openFan() {
  const pos = [0, 0.2, 0];
  const rim = 6;
  for (let i = 0; i < rim; i++) {
    const a = (i / (rim + 1)) * Math.PI * 2;
    pos.push(Math.cos(a), 0, Math.sin(a));
  }
  const idx = [];
  for (let i = 0; i < rim - 1; i++) idx.push(0, i + 1, i + 2);
  return MD.mesh(pos, idx);
}

function checksum(P) {
  const u = new Uint32Array(P.buffer, P.byteOffset, P.length);
  let h = 2166136261;
  for (let i = 0; i < u.length; i++) {
    h ^= u[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Recorded by scratch/pin-subdivide.mjs on mesh-detail.js before the carve.
const PIN = {
  "cube-loop-L1-plain": { nv: 26, ni: 144, sum: 2377138189 },
  "cube-loop-L1-marked": { nv: 26, ni: 144, sum: 342606653 },
  "cube-loop-L2-plain": { nv: 98, ni: 576, sum: 3885086017 },
  "cube-loop-L2-marked": { nv: 98, ni: 576, sum: 3002412573 },
  "cube-butterfly-L1-plain": { nv: 26, ni: 144, sum: 1597211687 },
  "cube-butterfly-L1-marked": { nv: 26, ni: 144, sum: 342606653 },
  "cube-butterfly-L2-plain": { nv: 98, ni: 576, sum: 2999900493 },
  "cube-butterfly-L2-marked": { nv: 98, ni: 576, sum: 3002412573 },
  "fan-loop-L1-plain": { nv: 18, ni: 60, sum: 3042566525 },
  "fan-loop-L1-marked": { nv: 18, ni: 60, sum: 3675417436 },
  "fan-loop-L2-plain": { nv: 55, ni: 240, sum: 1672769070 },
  "fan-loop-L2-marked": { nv: 55, ni: 240, sum: 2851180991 },
  "fan-butterfly-L1-plain": { nv: 18, ni: 60, sum: 1510767091 },
  "fan-butterfly-L1-marked": { nv: 18, ni: 60, sum: 1302062833 },
  "fan-butterfly-L2-plain": { nv: 55, ni: 240, sum: 3856795101 },
  "fan-butterfly-L2-marked": { nv: 55, ni: 240, sum: 3408595620 },
};

test("MeshDetail.subdivide matches the pre-move position hashes", () => {
  const shapes = { cube: cube(), fan: openFan() };
  const got = {};
  for (const shape of ["cube", "fan"]) {
    const m = shapes[shape];
    const creases = MD.creaseEdges(m, 30);
    const corners = [];
    for (let i = 0; i < m.positions.length / 3; i++) corners.push(i);
    for (const scheme of ["loop", "butterfly"]) {
      for (const levels of [1, 2]) {
        for (const marked of [false, true]) {
          const opts = { scheme, levels };
          if (marked) { opts.creases = creases; opts.corners = corners; }
          const s = MD.subdivide(m, opts);
          const key = `${shape}-${scheme}-L${levels}-${marked ? "marked" : "plain"}`;
          got[key] = { nv: s.positions.length / 3, ni: s.indices.length, sum: checksum(s.positions) };
        }
      }
    }
  }
  assert.deepEqual(got, PIN);
});
