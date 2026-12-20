// terrain-normals.test.mjs — the terrain ribbon must be shaded by its OWN
// shape, not by a constant up-vector.
//
// buildTerrain used to push `nrm.push(0, 1, 0)` for every vertex it emitted.
// The ribbon is not flat: it tracks the road's elevation around the lap, grades
// down toward the lap's low point at its outer edge, and is carved DOWN under
// the road wherever another part of the circuit passes nearby. With one
// up-normal everywhere, all of that shaded as a level plane — an embankment, a
// banked verge and a flat runoff all took exactly the same amount of sun. That
// is the kind of defect that never throws and never shows up in a vertex count,
// which is why it survived: `tools/track/verify-track.cjs` happily reported OK.
//
// So this asserts the SHADING INPUT directly, off the built mesh. A regression
// back to a constant normal collapses the tilt spread to zero and fails here.
//
// Run: node --test tests/unit/terrain-normals.test.mjs  (npm run test:tooling-fast)

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";


const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");


// One street circuit and one open circuit: they take different paths through
// buildTerrain (lats, floor grading, how much road passes close to itself), and
// a constant-normal regression could plausibly survive in only one of them.
const TRACKS = ["monaco", "silverstone"];

// buildContext() re-evaluates the whole track engine plus all 40 circuit files,
// and Tracks.build() dresses a circuit — together several seconds. Both are
// pure w.r.t. this test, so build the context once and memoise per track;
// otherwise the four assertions below cost four full builds and this suite
// alone doubles test:tooling-fast.
let _ctx = null;
const _stats = new Map();
function terrainStats(id) {
  if (_stats.has(id)) return _stats.get(id);
  const Tracks = _ctx || (_ctx = buildContext());
  const def = Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `track "${id}" not in Tracks.LIST`);
  const track = Tracks.build(def);
  const mesh = Tracks._vmContext.TrackMesh.buildTerrain(track);
  const n = mesh.nrm.length / 3;
  assert.ok(n > 1000, `${id}: terrain has only ${n} verts — did the ribbon build?`);

  let nonUnit = 0, downward = 0, tilted = 0, sumTilt = 0;
  for (let i = 0; i < n; i++) {
    const x = mesh.nrm[i * 3], y = mesh.nrm[i * 3 + 1], z = mesh.nrm[i * 3 + 2];
    const l = Math.hypot(x, y, z);
    if (!Number.isFinite(l) || Math.abs(l - 1) > 1e-3) nonUnit++;
    if (y <= 0) downward++;
    const tilt = Math.acos(Math.max(-1, Math.min(1, y))) * 180 / Math.PI;
    if (tilt > 3) tilted++;
    sumTilt += tilt;
  }
  const out = { n, nonUnit, downward, tilted, meanTilt: sumTilt / n };
  _stats.set(id, out);
  return out;
}

for (const id of TRACKS) {
  test(`${id}: terrain normals are unit length and point up`, () => {
    const s = terrainStats(id);
    // Non-unit normals are not cosmetic: the lambert term scales with |N|, so a
    // stray length silently brightens or darkens whole patches of ground.
    assert.equal(s.nonUnit, 0, `${s.nonUnit}/${s.n} terrain normals are not unit length`);
    // Terrain is heightfield-like — nothing in the ribbon overhangs — so a
    // downward normal means a winding/sign bug, which renders as black ground.
    assert.equal(s.downward, 0, `${s.downward}/${s.n} terrain normals point down`);
  });

  test(`${id}: terrain normals follow the ribbon's shape, not a constant up-vector`, () => {
    const s = terrainStats(id);
    // A hardcoded (0,1,0) scores exactly 0 on both. The thresholds sit far below
    // what the real geometry produces (measured: monaco mean 24.9deg / 63% of
    // verts past 3deg, silverstone mean 5.2deg / 30%) so ordinary layout edits
    // do not trip them, but a collapse back to constant does.
    assert.ok(s.meanTilt > 1.5,
      `${id}: mean terrain normal tilt ${s.meanTilt.toFixed(2)}deg — the ribbon is being shaded flat`);
    assert.ok(s.tilted / s.n > 0.1,
      `${id}: only ${(100 * s.tilted / s.n).toFixed(1)}% of terrain verts tilt past 3deg — shaded flat`);
  });
}

// THE ROAD, TOO, ON A BANK. buildRoad offset every banked vertex along u by
// bankOffsetAt (a linear tilt across the tarmac, ramping in and out along the
// lap) but pushed the unbanked u as its normal, so Zandvoort's 19° bowl,
// Madrid's 13.5° and Indianapolis' 15° lit like flat road.
// The measure: each running-surface vertex normal against the area-weighted
// normal of the two faces either side of it along its column, MINUS the same
// angle on the same circuit built without its bank — the mesh's own faceting
// (Spa reads 10.6° flat at its sharpest kink) is not the bank's to fix. Before
// the fix the bank added 19° / 13.5° / 14.7°; after it 1.0° / 0.7° / 3.2°, the
// last on Indianapolis T1's inner rail, where the bank ramps 0.4 m a node over
// a 0.55 m sliver of road.
const BANKED = ["zandvoort", "madrid", "indianapolis"];
function surfaceNormalErrors(tr) {
  const Tracks = _ctx;
  const g = Tracks._vmContext.TrackMesh.buildRoad(tr), V = 14, P = g.pos, N = g.nrm, out = [];
  const face = (k, v) => {                  // un-normalised: the cross product's length is the area
    const a = k * V + v, b = a + 1, c = (k + 1) * V + v;
    const e1 = [0, 1, 2].map((i) => P[b * 3 + i] - P[a * 3 + i]), e2 = [0, 1, 2].map((i) => P[c * 3 + i] - P[a * 3 + i]);
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return f[1] < 0 ? f.map((x) => -x) : f;
  };
  for (let k = 1; k < tr.n - 1; k++) for (let v = 3; v < 10; v++) {   // running surface, off the edge line
    const f1 = face(k - 1, v), f2 = face(k, v), f = [f1[0] + f2[0], f1[1] + f2[1], f1[2] + f2[2]];
    const a = k * V + v, vn = [N[a * 3], N[a * 3 + 1], N[a * 3 + 2]];
    const cos = (f[0] * vn[0] + f[1] * vn[1] + f[2] * vn[2]) / (Math.hypot(...f) * Math.hypot(...vn));
    out.push(Math.acos(Math.min(1, cos)) * 180 / Math.PI);
  }
  return out;
}
function bankShadingExcess(id) {
  const Tracks = _ctx || (_ctx = buildContext());
  const def = Tracks.LIST.find((d) => d.id === id);
  const banked = Tracks.buildCenterline(def, { line: false });
  const flat = Tracks.buildCenterline(def, { line: false });
  flat.bankP = null;
  const eb = surfaceNormalErrors(banked), ef = surfaceNormalErrors(flat);
  let worst = 0, at = 0, sum = 0, cnt = 0;
  for (let i = 0; i < eb.length; i++) {
    const k = 1 + Math.floor(i / 7);
    if (!(banked.bankP.lift[k] > 0)) continue;
    const d = eb[i] - ef[i];
    sum += d; cnt++;
    if (d > worst) { worst = d; at = k / banked.n; }
  }
  return { worst, at, mean: cnt ? sum / cnt : 0, cnt };
}

for (const id of BANKED) {
  test(`${id}: banked road vertex normals follow the bank`, () => {
    const r = bankShadingExcess(id);
    assert.ok(r.cnt > 100, `premise: ${id} carries a bank profile (${r.cnt} banked vertices)`);
    assert.ok(r.worst < 4, `${id}: the bank adds ${r.worst.toFixed(2)}° of normal error at lap ${r.at.toFixed(3)}`);
    assert.ok(r.mean < 0.5, `${id}: mean added normal error ${r.mean.toFixed(2)}° over banked vertices`);
  });
}

test("Hugenholtz asphalt and paint coordinates follow the progressive bank across every lane", () => {
  const Tracks = _ctx || (_ctx = buildContext());
  const def = Tracks.LIST.find(d => d.id === "zandvoort"), tr = Tracks.buildCenterline(def);
  const M = Tracks._vmContext.TrackMesh, road = M.buildRoad(tr);
  const k = Math.round(def.turns[2] * tr.n), s = k * tr.total / tr.n;
  const w = tr.hw[k], up = M.upOf(tr, k);
  const point = x => [tr.px[k] + tr.rx[k] * x, tr.py[k] + tr.ry[k] * x + 0.02, tr.pz[k] + tr.rz[k] * x];
  const nodes = [], bands = [];
  for (let v = 2; v <= 11; v++) {
    const i = k * 14 + v, x = road.trk[3 * i + 1];
    // #13588: the id rounds to ASPHALT and its fraction is 0.4 x the racing-line band (mesh.js wearF: full within
    // 1.2 m of tr.line, gone by 4 m), so the TLX road can rescale the baked rubber per lap.
    assert.equal(Math.round(road.mat[i]), Tracks._vmContext.TrackGeom.MAT.ASPHALT);
    const d = Math.abs(x - tr.line[k]), band = d < 1.2 ? 1 : d > 4.0 ? 0 : (4.0 - d) / 2.8;
    assert.ok(Math.abs(road.mat[i] - 16 - 0.4 * band) < 1e-9, `v${v}: id ${road.mat[i]} vs band ${band}`);
    bands.push(band);
    assert.equal(road.trk[3 * i + 2], w);
    const base = point(x);
    const height = up.reduce((h, u, j) => h + u * (road.pos[3 * i + j] - base[j]), 0);
    nodes.push({ x, height });
    assert.ok(Math.abs(height - Tracks.banking(tr, s, x).dy) < 1e-5);
  }
  assert.deepEqual([Math.max(...bands), Math.min(...bands)], [1, 0], "the node spans the full band and clean asphalt");
  assert.equal(nodes[0].x, -w);
  assert.equal(nodes.at(-1).x, w);
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i], mid = (a.x + b.x) / 2;
    assert.ok(b.x > a.x);
    assert.ok(Math.abs((a.height + b.height) / 2 - Tracks.banking(tr, s, mid).dy) < 0.01);
    assert.ok(Math.abs(Tracks.banking(tr, s, mid).roll - Tracks.bankAngle(tr, s, mid)) < 1e-8);
  }
});

test("the shoulders retain the asphalt edge lift and shed its crossfall", () => {
  const Tracks = _ctx || (_ctx = buildContext());
  const def = Tracks.LIST.find(d => d.id === "zandvoort");
  const tr = Tracks.buildCenterline(def);
  const M = Tracks._vmContext.TrackMesh;
  const banked = M.buildRoad(tr), flat = M.buildRoad({ ...tr, bankP: null });
  const k = Math.round(def.turns[2] * tr.n), s = k * tr.total / tr.n;
  const up = M.upOf(tr, k);
  for (const side of [-1, 1]) {
    const edgeX = side * tr.hw[k];
    const edge = Tracks.banking(tr, s, edgeX);
    const expectedDeg = side < 0 ? 4.5 : 19;
    assert.ok(Math.abs(edge.roll * 180 / Math.PI - expectedDeg) < 0.01);
    assert.equal(Tracks.bankAngle(tr, s, edgeX), edge.roll);
    for (const col of side < 0 ? [0, 1] : [12, 13]) {
      const i = 3 * (k * 14 + col);
      const x = banked.trk[i + 1];
      assert.ok(side * (x - edgeX) > 0);
      // Subtract the unbanked mesh to isolate camber from the verge's own drainage slope.
      const lift = up.reduce((h, u, j) => h + u * (banked.pos[i + j] - flat.pos[i + j]), 0);
      assert.ok(Math.abs(lift - edge.dy) < 1e-5);
      for (const smooth of [false, true]) {
        const shoulder = Tracks.banking(tr, s, x, {}, smooth);
        assert.ok(Math.abs(shoulder.dy - lift) < 1e-5);
        assert.equal(shoulder.roll, 0);
      }
      assert.equal(Tracks.bankAngle(tr, s, x), 0);
    }
  }
});

// The AI brake planner reads Tracks.bankAngle; the executor reads banking().
// They must be one channel: on Zandvoort the planner saw 0 while the executor
// applied a 19° bowl's grip.
test("Tracks.bankAngle is banking()'s roll at every node (zandvoort)", () => {
  const Tracks = _ctx || (_ctx = buildContext());
  const tr = Tracks.buildCenterline(Tracks.LIST.find((d) => d.id === "zandvoort"), { line: false });
  let maxDeg = 0, off = 0;
  for (let k = 0; k < tr.n; k++) {
    const s = (k + 0.37) * tr.total / tr.n;               // between nodes: the lerp must match too
    const b = Tracks.banking(tr, s, 0, {});
    const want = b ? b.roll : 0, got = Tracks.bankAngle(tr, s);
    if (got !== want) off++;
    maxDeg = Math.max(maxDeg, Math.abs(got) * 180 / Math.PI);
  }
  assert.equal(off, 0, "bankAngle and banking().roll disagree");
  assert.ok(maxDeg > 15, `the planner sees Zandvoort's bowl (max ${maxDeg.toFixed(1)}°)`);
});

// bankAngle used to wrap banking() (scratch write + smooth branch + atan2 on
// every flat node). pushLook calls it ~200×/physics step; routing through
// banking() was measurable waste (~10–13 % of step wall time in the game-vm).
// The fast path must stay independent of banking() and still match its roll
// (test above). A revert that re-wraps banking() fails this call-count pin.
test("Tracks.bankAngle does not call banking() (AI look hot path)", () => {
  const Tracks = _ctx || (_ctx = buildContext());
  // bankAngle calls TrackMesh's own closure banking(), which a spy on Tracks.banking
  // cannot see (reviewer mutation: a re-wrap still passed). So pin the function body.
  const body = Tracks.bankAngle.toString();
  assert.doesNotMatch(body, /\bbanking\s*\(/, "bankAngle body must not call banking()");
  assert.doesNotMatch(body, /\batan2\b[\s\S]*\bbanking\b/, "no banking reference");
  // and still the same value on both a banked and a flat circuit (behaviour, not just text)
  for (const id of ["monza", "zandvoort"]) {
    const tr = Tracks.buildCenterline(Tracks.LIST.find((d) => d.id === id), { line: false });
    for (let k = 0; k < tr.n; k += 7) {
      const s = (k + 0.37) * tr.total / tr.n, b = Tracks.banking(tr, s, 0, {});
      assert.equal(Tracks.bankAngle(tr, s), b ? b.roll : 0, `${id} k=${k}`);
    }
  }
});

// Source pin for the updateCar grip path: bankAngle === banking().roll, so the
// executor must not pay for a second lookup. A Math.max(..., bankAngle(...))
// re-introduction is the regression this catches.
test("updateCar bank grip does not re-read bankAngle", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const bankMu = src.indexOf("const bankMu = Math.cos(bankRoll)");
  assert.ok(bankMu >= 0, "bankMu site present");
  const window = src.slice(Math.max(0, bankMu - 400), bankMu + 80);
  assert.match(window, /bankPhys\s*\?\s*bankPhys\.roll/, "bankRoll from banking() scratch");
  assert.doesNotMatch(window, /Tracks\.bankAngle\s*\(/, "no second bankAngle lookup next to bankMu");
});