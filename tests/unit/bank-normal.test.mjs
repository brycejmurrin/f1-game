// bank-normal — the banked road's per-vertex normal (bankNormalAt, js/track/core/mesh.js).
//
// #9519 m3 made bankNormalAt scalar (it ran per road vertex and allocated a closure and four arrays a call,
// with a 3-arg Math.hypot against #7478). The rewrite must not move a single shipped normal: this suite
// rebuilds every road vertex's normal with the ORIGINAL allocating formula, from the vertex's own (s, o)
// in `trk`, and requires the uploaded Float32 value to match exactly on the two most banked circuits.
//
// Run: node --test tests/unit/bank-normal.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));
const { Tracks, TrackMesh } = buildContext();

const V = 14;   // buildRoad's columns per node

/** The pre-#9519 bankNormalAt, verbatim but for names. */
function refNormal(track, k, o, u, r) {
  const bp = track.bankP;
  if (!bp) return u;
  const n = track.n, kp = (k - 1 + n) % n, kn = (k + 1) % n, lift = bp.lift;
  if (!(lift[k] > 0) && !(lift[kp] > 0) && !(lift[kn] > 0)) return u;
  const w = track.hw[k];
  const g = (lift[k] > 0 && w > 0 && Math.abs(o) <= w) ? lift[k] / (2 * w) * (bp.bsign[k] + (bp.varying ? bp.varying[k] * o / w : 0)) : 0;
  const { px, py, pz, rx, ry, rz } = track;
  const at = (j) => {
    const uj = TrackMesh.upOf(track, j), b = TrackMesh.bankOffsetAt(track, j, o);
    return [px[j] + rx[j] * o + uj[0] * b, py[j] + ry[j] * o + uj[1] * b, pz[j] + rz[j] * o + uj[2] * b];
  };
  const A = at(kp), B = at(kn);
  const L = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  const X = [r[0] + u[0] * g, r[1] + u[1] * g, r[2] + u[2] * g];
  const nx = X[1] * L[2] - X[2] * L[1], ny = X[2] * L[0] - X[0] * L[2], nz = X[0] * L[1] - X[1] * L[0];
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-9)) return u;
  const sg = (nx * u[0] + ny * u[1] + nz * u[2]) < 0 ? -1 / len : 1 / len;
  return [nx * sg, ny * sg, nz * sg];
}

for (const id of ["indianapolis", "zandvoort"]) {
  test(`${id}: every road normal equals the original bankNormalAt in Float32`, () => {
    const def = Tracks.LIST.find((d) => d.id === id);
    assert.ok(def, id);
    const track = Tracks.build(def);
    const g = track.roadGeo, n = track.n, ds = track.total / n;
    let banked = 0, diff = 0, first = "";
    for (let k = 0; k < n; k++) {
      const u = TrackMesh.upOf(track, k), r = [track.rx[k], track.ry[k], track.rz[k]];
      for (let v = 0; v < V; v++) {
        const i = k * V + v;
        assert.equal(g.trk[i * 3], k * ds, `vertex ${i} is road node ${k}`);
        const ref = refNormal(track, k, g.trk[i * 3 + 1], u, r);
        if (ref !== u) banked++;
        for (let c = 0; c < 3; c++) {
          if (Math.fround(g.nrm[i * 3 + c]) !== Math.fround(ref[c])) { diff++; first = first || `k ${k} v ${v}`; }
        }
      }
    }
    assert.ok(banked > 100, `${id} has banked road vertices (${banked})`);
    assert.equal(diff, 0, `${diff} normal components moved (first ${first})`);
  });
}

test("bankNormalAt calls no 3-arg hypot and allocates no closure (#7478)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/track/core/mesh.js"), "utf8");
  const body = src.slice(src.indexOf("function bankNormalAt("), src.indexOf("function* buildKerbSteps("));
  assert.ok(body.length > 200, "bankNormalAt found");
  assert.doesNotMatch(body, /hypot\([^)]*,[^)]*,/, "3-arg hypot");
  assert.doesNotMatch(body, /=>/, "closure");
});
