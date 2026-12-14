/* mesh-detail-perf.test.mjs — MeshDetail on a 150k-triangle output: the cost the EXTREME tier pays per build.
 *
 * A 2.4k-triangle uv sphere (one uv seam, two materials) subdivided 3 Loop levels is 153.6k triangles; the same
 * output then gets crease-angle normals, a bevel of its uv seams, and a QEM simplify to 10 %. Timings are
 * printed (node:test diagnostics) and guarded by CPU-time CEILINGS sized for a busy shared box (measured at load 47 on
 * 4 cores: subdivide ~0.1 s, normals ~0.12 s, bevel ~0.55 s, simplify ~2 s; ceilings 3 / 3 / 4 / 10 s), not by the typical
 * time: the ceilings catch an accidental O(n²), they are not the budget. Correctness of each op is pinned in
 * mesh-detail.test.mjs; this file also checks the big outputs stay clean.
 *
 * Run: node --test tests/unit/mesh-detail-perf.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
const MD = new Function(readFileSync(join(ROOT, "js/render/shared/mesh-detail-subdivide.js"), "utf8") + "\n" + readFileSync(join(ROOT, "js/render/shared/mesh-detail.js"), "utf8") + "; return MeshDetail;")();

function uvSphere(nu, nv) {
  const pos = [], uv = [], idx = [], mat = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const th = Math.PI * j / nv, ph = 2 * Math.PI * (i % nu) / nu;
    const r = j === 0 || j === nv ? 0 : Math.sin(th);   // exact poles: sin(π) is 1.2e-16, not 0
    pos.push(r * Math.cos(ph), j === nv ? -1 : Math.cos(th), r * Math.sin(ph));
    uv.push(i / nu, j / nv);
    mat.push(j * 2 < nv ? 20 : 21);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
    if (j > 0) idx.push(a, b, c);
    if (j < nv - 1) idx.push(a, c, d);
  }
  return MD.mesh(pos, idx, { uv: { data: uv, size: 2 }, mat: { data: Float32Array.from(mat), size: 1, id: true } });
}

// CPU time of this process (user + system), not wall time: on a box shared by many workers the wall clock
// measures the queue (AGENTS.md rule 7). Both are printed; only CPU time is held to the ceiling.
function timed(t, name, ceilingMs, fn) {
  fn();   // warm the JIT once; the second run is the measurement
  const s = performance.now(), c0 = process.cpuUsage();
  const r = fn();
  const c = process.cpuUsage(c0), cpu = (c.user + c.system) / 1000, wall = performance.now() - s;
  t.diagnostic(`${name}: ${cpu.toFixed(0)} ms cpu (${wall.toFixed(0)} ms wall) → ${r.indices.length / 3} tris`);
  assert.ok(cpu < ceilingMs, `${name} took ${cpu.toFixed(0)} ms cpu (ceiling ${ceilingMs})`);
  return r;
}

test("150k-triangle subdivide / normals / bevel / simplify stay well inside their ceilings", (t) => {
  const base = uvSphere(40, 31);
  assert.equal(MD.stats(base).tris, 2400);
  assert.ok(MD.stats(base).watertight, "the seam welds on position: a closed sphere");
  const s = timed(t, "subdivide loop ×3", 3000, () => MD.subdivide(base, { levels: 3 }));
  assert.equal(s.indices.length / 3, 153600);
  timed(t, "subdivide butterfly ×3", 3000, () => MD.subdivide(base, { levels: 3, scheme: "butterfly" }));
  const n = timed(t, "normals (40°)", 3000, () => MD.normals(s, { creaseAngle: 40 }));
  // the uv seams as creases: the meridian (darts where it meets nothing) plus each pole's 40-edge star, where
  // the pole's 41 coincident uv copies meet: a many-crease corner fan
  const b = timed(t, "bevel uv seam", 4000, () => MD.bevel(s, { creases: MD.creaseEdges(s, 180), width: 0.004, segments: 2 }));
  const q = timed(t, "simplify → 15k", 10000, () => MD.simplify(s, { targetTris: 15360 }));
  const sn = MD.stats(n), sb = MD.stats(b), sq = MD.stats(q);
  assert.ok(sn.watertight && sn.degenerate === 0);
  assert.equal(b.bevelled, MD.creaseEdges(s, 180).count, "every uv seam edge bevelled (closed fans everywhere)");
  assert.ok(sb.watertight && sb.degenerate === 0, JSON.stringify(sb));
  assert.ok(Math.abs(sq.tris - 15360) <= 768 && sq.watertight, "simplify " + sq.tris);
});

// #11882 P1: buildEdges / findEdge at a hub vertex. The edge builders reach the test through the deps MeshDetail
// hands MeshDetailSubdivide.create (they are not exports); OLD_BUILD is the pre-#11882 builder verbatim (a linear
// rescan of the lower endpoint's bucket per corner, O(deg²)), the oracle for edge numbering and flags.
const EDGE = (() => {
  const src = readFileSync(join(ROOT, "js/render/shared/mesh-detail.js"), "utf8");
  assert.ok(src.includes("MeshDetailSubdivide.create("), "the deps handoff moved: update the hook");
  let deps = null;
  new Function("__grab", readFileSync(join(ROOT, "js/render/shared/mesh-detail-subdivide.js"), "utf8") + "\n" +
    src.replace("MeshDetailSubdivide.create(", "__grab(") + "; return MeshDetail;")((d) => { deps = d; return { subdivide: null }; });
  return deps;
})();
function OLD_BUILD(tri, nV) {
  const N = tri.length;
  const start = new Uint32Array(nV + 1);
  for (let c = 0; c < N; c++) { const a = tri[c], b = tri[c - (c % 3) + ((c % 3) + 1) % 3]; start[(a < b ? a : b) + 1]++; }
  for (let v = 0; v < nV; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nV), bucket = new Uint32Array(N);
  for (let c = 0; c < N; c++) { const a = tri[c], b = tri[c - (c % 3) + ((c % 3) + 1) % 3]; bucket[fill[a < b ? a : b]++] = c; }
  const cornerEdge = new Int32Array(N), eA = new Uint32Array(N), eB = new Uint32Array(N), eFc = new Uint32Array(N);
  const eF0 = new Int32Array(N).fill(-1), eF1 = new Int32Array(N).fill(-1), bucketEdge = new Int32Array(N);
  let ne = 0;
  for (let v = 0; v < nV; v++) for (let j = start[v]; j < start[v + 1]; j++) {
    const c = bucket[j], a = tri[c], b = tri[c - (c % 3) + ((c % 3) + 1) % 3], hi = a < b ? b : a;
    let e = -1;
    for (let q = start[v]; q < j; q++) {
      const c2 = bucket[q], a2 = tri[c2], b2 = tri[c2 - (c2 % 3) + ((c2 % 3) + 1) % 3];
      if ((a2 < b2 ? b2 : a2) === hi) { e = bucketEdge[q]; break; }
    }
    if (e < 0) { e = ne++; eA[e] = v; eB[e] = hi; }
    bucketEdge[j] = e; cornerEdge[c] = e;
    const f = (c / 3) | 0;
    if (eFc[e] === 0) eF0[e] = f; else if (eFc[e] === 1) eF1[e] = f;
    eFc[e]++;
  }
  return { count: ne, eA, eB, eFc, eF0, eF1, cornerEdge };
}
function fan(k) {   // hub 0 + a closed rim 1..k: the hub has valence k (2k corners in its bucket)
  const tri = new Uint32Array(k * 3);
  for (let i = 0; i < k; i++) { tri[i * 3] = 0; tri[i * 3 + 1] = 1 + i; tri[i * 3 + 2] = 1 + ((i + 1) % k); }
  return tri;
}
function sameEdges(name, tri, nV) {
  const n = EDGE.buildEdges(tri, nV), o = OLD_BUILD(tri, nV);
  assert.equal(n.count, o.count, name + " edge count");
  for (const f of ["eA", "eB", "eFc", "eF0", "eF1"]) assert.deepEqual(n[f].subarray(0, n.count), o[f].subarray(0, o.count), name + " " + f);
  assert.deepEqual(n.cornerEdge, o.cornerEdge, name + " cornerEdge");
  for (let e = 0; e < n.count; e++) {
    assert.equal(EDGE.findEdge(n, n.eA[e], n.eB[e]), e, name + " findEdge(a, b)");
    assert.equal(EDGE.findEdge(n, n.eB[e], n.eA[e]), e, name + " findEdge(b, a)");
  }
  return n;
}

test("buildEdges / findEdge: the old numbering and flags on the fixtures; a 5k-valence fan stays linear", (t) => {
  const sphere = uvSphere(40, 31), sub = MD.subdivide(sphere, { levels: 2 });
  for (const [name, m] of [["uv sphere", sphere], ["subdivided sphere", sub]]) {
    const geo = EDGE.geomOf(m), tg = EDGE.geomTris(EDGE.clean(m, geo.gOf).indices, geo.gOf);
    sameEdges(name + " (surface)", tg, geo.nG);
    sameEdges(name + " (index)", m.indices, EDGE.vcount(m));
  }
  const small = sameEdges("fan 64", fan(64), 65);
  assert.equal(EDGE.findEdge(small, 2, 9), -1, "rim chord is no edge");
  assert.equal(EDGE.findEdge(small, 0, 65), -1, "past the last vertex");
  const K = 5000, big = fan(K);
  sameEdges("fan 5k", big, K + 1);
  EDGE.buildEdges(big, K + 1);   // warm
  const c0 = process.cpuUsage();
  let E = null;
  for (let r = 0; r < 10; r++) E = EDGE.buildEdges(big, K + 1);
  for (let i = 1; i <= K; i++) if (EDGE.findEdge(E, 0, i) < 0) assert.fail("hub edge " + i);
  const c = process.cpuUsage(c0), cpu = (c.user + c.system) / 1000;
  t.diagnostic(`fan ${K}: 10 builds + ${K} hub lookups ${cpu.toFixed(1)} ms cpu`);
  assert.equal(E.count, 2 * K);
  // measured 6 ms here; the old O(deg²) scan took ~117 ms per build (~1.2 s for the loop)
  assert.ok(cpu < 250, `fan ${K} took ${cpu.toFixed(0)} ms cpu (ceiling 250)`);
});
