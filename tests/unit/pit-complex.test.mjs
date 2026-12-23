// The pit complex is ONE MODEL, and everything reads it.
//
// WHY THIS EXISTS. The pit lane used to be described five times — the ribbon
// fit in the track engine, the stop row in js/race/pit-lane.js, the painted
// boxes in the mesh builder, the garages in each circuit's scenery and the
// GARAGE screen's own frontage — with three different bay pitches and four
// copies of the team colour table between them, so the car did not stop at its
// painted box and the doors lined up with neither. TrackPit (js/track/core/
// pit.js) is now the only place a width, a pitch or a position is decided, and
// this suite is what keeps the five readers on it: the paint, the stop, the
// door and the row are the SAME numbers, on every circuit, or the build is red.
// docs/research/PIT-LANE-REDESIGN-2026-09.md carries the measurements.
//
// Pure Node: tools/lib/track-build-vm.cjs runs the real track build, no browser.

import { trisOf, surfaceY, trkAt } from "../helpers/mesh-surface.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createContext, runInContext } from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedTlxUtil } from "../helpers/tlx-util-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

// LEFT was bahrain until its start line moved onto the real pit straight
// (2026-10-04): its pits are on the RIGHT there (OSM pit-lane way) and its
// 1 km straight holds the full window. Miami is a full complex on the left
// whose window sits on the floor.
const FULL = "silverstone", CORRIDOR = "albert_park", STREET = "monaco", LEFT = "miami";

const ctxOnce = (() => { let c = null; return () => (c || (c = buildContext())); })();
const tracksOnce = () => ctxOnce().Tracks;
/** Build a def and RELEASE the VM's primitive capture.
 *
 * track-build-vm records every primitive of every build, and each record holds
 * a reference to the whole mesh buffer its emitter wrote into — not a copy of
 * its own slice — so one shared context accumulates every circuit's full
 * geometry with nothing able to reclaim it (the measurement is in that file's
 * `trim` comment: 4157 MB vs 97 MB). Every test here reads the track's own
 * fields; the ONE that wants primitives ("a tree is one object") takes its own
 * build and slices from a mark, so nothing needs the capture to outlive a
 * build. Measured on this tree before this call: the fleet loops peaked at
 * 6173 MB for the file, half again over the 4088 MB that has already
 * OOM-killed a sweep's audit child (ci.yml's prop-clipping note). */
function built(def) {
  const t = tracksOnce().build(def);
  ctxOnce().trim(0);
  return ctxOnce().release(t);
}
const buildOnce = (() => {
  const seen = new Map();
  return (id) => {
    if (!seen.has(id)) {
      const T = tracksOnce();
      seen.set(id, built(T.LIST.find((d) => d.id === id)));
    }
    return seen.get(id);
  };
})();
const wrap = (v, L) => ((v % L) + L) % L;
// Monaco with the PAINTED opt-out (`pit.mode: "narrow"`): the one lane that
// is paint on the road, kept as a def's explicit choice and the model-less path.
const narrowOnce = (() => { let t = null; return () => {
  const T = tracksOnce();
  return t || (t = built(Object.assign({}, T.LIST.find((d) => d.id === STREET), { pit: { mode: "narrow" } })));
}; })();
const keptNodes = (t) => { let n = 0; for (let k = 0; k < t.n; k++) n += t.pit.keep[k] > 0 ? 1 : 0; return n; };

const foldedArchitecture = {
  roofProfile: [[0, 12, 15.2], [0.22, 9.8, 10.4], [0.42, 10.8, 13.2],
    [0.60, 9.8, 10.4], [0.79, 11.2, 14.2], [1, 9.8, 10.4]],
  roofColor: [0.88, 0.90, 0.92], fasciaColor: [0.94, 0.93, 0.90],
  soffitColor: [0.94, 0.93, 0.90], edgeColor: [0.22, 0.24, 0.27],
};
const plainData = (value) => JSON.parse(JSON.stringify(value));

test("pit architecture accepts only bounded finite row profiles and copies author data", () => {
  const P = ctxOnce().TrackPit;
  const spec = structuredClone(foldedArchitecture);
  const a = P.resolve({ pit: { architecture: spec } }).architecture;
  assert.deepEqual(plainData(a), spec);
  spec.roofProfile[0][1] = 18;
  spec.roofColor[0] = 0;
  assert.equal(a.roofProfile[0][1], 12);
  assert.equal(a.roofColor[0], 0.88);
  assert.ok(P.resolve({ pit: { architecture: { roofProfile: [[0, 9.6, 9.6], [1, 9.6, 9.6]] } } }).architecture);
  const invalid = [
    { roofProfile: [[0, 12, 12]] },
    { roofProfile: [[0.1, 12, 12], [1, 12, 12]] },
    { roofProfile: [[0, 12, 12], [0.9, 12, 12]] },
    { roofProfile: [[0, 12, 12], [0, 13, 13], [1, 12, 12]] },
    { roofProfile: [[0, 12, 12], [0.8, 12, 12], [0.7, 12, 12], [1, 12, 12]] },
    { roofProfile: [[0, NaN, 12], [1, 12, 12]] },
    { roofProfile: [[0, 12, Infinity], [1, 12, 12]] },
    { roofProfile: [[0, 12, 12], [0.5, , 12], [1, 12, 12]] },
    { roofProfile: [[0, 9.4, 12], [1, 12, 12]] },
    { roofProfile: [[0, 9.5, 12], [1, 12, 12]] },
    { roofProfile: [[0, 12, 18.1], [1, 12, 12]] },
    { roofProfile: Array.from({ length: 8 }, (_, i) => [i / 7, 12, 12]) },
    { ...foldedArchitecture, roofColor: [1.1, 0, 0] },
    { ...foldedArchitecture, edgeColor: [0, NaN, 0] },
    { ...foldedArchitecture, roofColor: [0.8, , 0.8] },
  ];
  for (const recipe of invalid) assert.equal(P.resolve({ pit: { architecture: recipe } }).architecture, null);
  assert.equal(P.resolve({}).architecture, null);
});

test("folded pit roof preserves lane, bays, signs and lights with bounded closed geometry on either side", () => {
  const env = ctxOnce(), t = buildOnce(FULL);
  const SP = runInContext("SceneryPits", env.sandbox);
  const spline = runInContext("TrackSpline", env.sandbox);
  const curve = (s) => spline.curvature(t, s);
  const def = { ...t.def, pit: { ...(t.def.pit || {}), architecture: null } };
  const ordinary = env.TrackPit.build(t, def, curve);
  const dressed = env.TrackPit.build(t, { ...def, pit: { ...def.pit, architecture: foldedArchitecture } }, curve);
  for (const key of Object.keys(ordinary).filter((key) => key !== "architecture"))
    assert.deepEqual(dressed[key], ordinary[key], `${key} must not change with roof dressing`);
  assert.deepEqual(plainData(dressed.architecture), foldedArchitecture, "the validated recipe survives the built pit copy");
  const render = (pit) => {
    const track = { ...t, pit: { ...pit, row: { ...pit.row } } };
    const out = { pos: [], nrm: [], col: [], idx: [], mat: [] }, lamps = [];
    const result = SP.build({ track, out, rawBox: env.TrackGeom.addBox, rawEmit: env.TrackGeom.emit,
      upOf: env.TrackMesh.upOf, bankOffsetAt: env.TrackMesh.bankOffsetAt, curvature: curve,
      terrainYAt: (x, z) => env.Tracks.terrainY(track, x, z),
      registerLamp: (lamp) => { lamps.push(lamp); return true; } });
    env.trim(0);
    return { track, out, lamps, result };
  };
  const plain = render(ordinary);
  for (const side of [1, -1]) {
    const noRoof = side === 1 ? plain : render({ ...ordinary, side });
    const withRoof = render({ ...dressed, side });
    const { roof, ...counts } = withRoof.result;
    assert.deepEqual(counts, plainData(noRoof.result));
    assert.deepEqual(withRoof.lamps, noRoof.lamps, "roof must not move or add lamps");
    assert.deepEqual(withRoof.track.pitSigns, noRoof.track.pitSigns, "team decals and boards must not move");
    assert.deepEqual(withRoof.track.pitSignal, noRoof.track.pitSignal);
    assert.deepEqual(withRoof.track.pit.row.placed, noRoof.track.pit.row.placed);
    assert.ok(roof && roof.vertices <= 1400 && roof.triangles <= 500);
    assert.ok(Math.abs(roof.spanM - wrap(dressed.row.s1 - dressed.row.s0, t.total)) < 1e-6);
    const block = withRoof.out.__blocks.find((b) => b.id === "pit-architecture-roof");
    assert.ok(block && block.from && block.count === roof.vertices);
    const stage = block.from, edges = new Map();
    assert.equal(stage.mat.length, stage.pos.length / 3);
    assert.ok([...stage.pos, ...stage.nrm, ...stage.col].every(Number.isFinite));
    const point = (i) => stage.pos.slice(i * 3, i * 3 + 3);
    const key = (P) => P.map((v) => v.toFixed(8)).join(",");
    for (let i = 0; i < stage.idx.length; i += 3) {
      const indices = stage.idx.slice(i, i + 3), points = indices.map(point);
      const ab = points[1].map((v, a) => v - points[0][a]);
      const ac = points[2].map((v, a) => v - points[0][a]);
      const normal = env.TrackGeom.cross(ab, ac), area2 = Math.hypot(...normal);
      assert.ok(area2 > 1e-8, "no degenerate roof triangle");
      const stored = stage.nrm.slice(indices[0] * 3, indices[0] * 3 + 3);
      assert.ok(normal.reduce((sum, v, a) => sum + v * stored[a], 0) / area2 > 0.999,
        "triangle winding agrees with its geometric normal");
      if (stage.mat[indices[0]] === env.TrackGeom.MAT.ROOF)
        assert.ok(stored[1] > 0.5, "roof top faces upward on both pit sides");
      for (let e = 0; e < 3; e++) {
        const pair = [key(points[e]), key(points[(e + 1) % 3])].sort().join("|");
        edges.set(pair, (edges.get(pair) || 0) + 1);
      }
    }
    assert.ok([...edges.values()].every((uses) => uses === 2), "shared stations and only outer end caps close the crown");
    const expectedPoint = (s, q, y) => {
      const f = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
      spline.sample(t, s, f);
      const r = env.TrackGeom.norm(f.r), tangent = env.TrackGeom.norm(f.t);
      const u = env.TrackGeom.norm(env.TrackGeom.cross(r, tangent));
      const lat = side * (f.hw + dressed.off.workOut + q);
      const k = Math.round(s / (t.total / t.n)) % t.n;
      const height = env.TrackMesh.bankOffsetAt(t, k, lat) + y;
      return f.p.map((v, a) => v + r[a] * lat + u[a] * height);
    };
    for (const [s, q, y] of [[dressed.row.s0, 0, 12], [dressed.row.s0, dressed.bay.depth, 15.2],
      [dressed.row.s1, 0, 9.8], [dressed.row.s1, dressed.bay.depth, 10.4],
      [dressed.row.s0, 0, 9.26], [dressed.row.s1, dressed.bay.depth, 9.26]]) {
      const expected = expectedPoint(s, q, y);
      assert.ok(Array.from({ length: stage.pos.length / 3 }, (_, i) => point(i))
        .some((P) => Math.hypot(...P.map((v, a) => v - expected[a])) < 1e-6),
      "profile endpoints use the actual row and garage depth, not scenery fractions");
    }
    const twisting = env.TrackPit.resolve({ pit: { architecture: {
      roofProfile: [[0, 9.6, 18], [1, 18, 9.6]],
    } } }).architecture;
    const twisted = render({ ...dressed, side, architecture: twisting });
    assert.ok(twisted.result.roof, "an accepted twisting profile still emits its crown");
    const twistedStage = twisted.out.__blocks.find((b) => b.id === "pit-architecture-roof").from;
    assert.ok([...twistedStage.pos, ...twistedStage.nrm, ...twistedStage.col].every(Number.isFinite));
    for (let i = 0; i < twistedStage.mat.length; i++) {
      if (twistedStage.mat[i] === env.TrackGeom.MAT.ROOF)
        assert.ok(twistedStage.nrm[i * 3 + 1] > 0.5, "twisting roof top stays outward/upward on both sides");
    }
  }
  const invalid = env.TrackPit.build(t, { ...def, pit: { ...def.pit, architecture: {
    roofProfile: [[0, NaN, 12], [1, 12, 12]],
  } } }, curve);
  const fallback = render(invalid);
  for (const key of ["pos", "nrm", "col", "idx", "mat"])
    assert.deepEqual(fallback.out[key], plain.out[key], "invalid recipe preserves ordinary geometry exactly");
  assert.deepEqual(fallback.result, plain.result);
});

test("every circuit gets a complex; a street circuit gets the STREET one, built between its walls", () => {
  const T = tracksOnce(), full = buildOnce(FULL), street = buildOnce(STREET);
  assert.ok(full.pit, `${FULL} must carry track.pit`);
  assert.equal(full.pit.mode, "full");
  assert.ok(full.pit.hasWall && full.pit.hasBays, "a permanent circuit has the wall and the garages");
  assert.equal(full.pit.limitKph, 80);
  // A street circuit builds the STREET set: a lane beside the road behind a
  // real pit wall, sized for the room between temporary barriers
  // (docs/research/STREET-PIT-LANES-PLAN-2026-09.md).
  assert.ok(street.pit, `${STREET} must carry track.pit too`);
  assert.equal(street.pit.mode, "street", `${STREET} builds the STREET complex`);
  assert.equal(street.pit.painted, false, "a street lane is built beside the road, not painted on it");
  assert.equal(street.pit.hasWall, true, "…behind a real pit wall");
  assert.equal(street.pit.hasBays, true, "…with garages where the window holds them");
  assert.equal(street.pit.limitKph, 60, "Monaco's lane is 60 km/h (authored; the STREET default is 80)");
  const b = street.pit.bands;
  assert.ok(street.pit.off.workOut <= 11 && b.platform >= 1.5 && b.fast <= 3.5 && b.corridor >= 1,
    `the STREET set: ${street.pit.off.workOut} m wall-to-garage, platform ${b.platform}, fast ${b.fast}, corridor ${b.corridor}`);
  assert.ok(keptNodes(street) > 0, "a street complex keeps its ground");
  assert.ok(T.pitLaneAt(street, wrap(street.pit.sIn + 10, street.total)), "a ribbon on the street lane");
  // NARROW stays as the explicit opt-out: painted on the racing surface, and
  // keeping NOTHING out — Monaco's walls stand where they stood.
  const narrow = narrowOnce();
  assert.equal(narrow.pit.mode, "narrow");
  assert.equal(narrow.pit.painted, true, "a narrow lane is painted on the racing surface");
  assert.equal(narrow.pit.hasWall, false, "no platform between street walls");
  assert.equal(narrow.pit.hasBays, false, "no garages on a painted lane");
  assert.equal(narrow.pit.limitKph, 60, "the painted street lane keeps 60");
  assert.equal(keptNodes(narrow), 0, "a painted lane must not cull scenery for a lane that is paint");
  assert.equal(T.pitLaneAt(narrow, wrap(narrow.pit.sIn + 10, narrow.total)), null, "no ribbon on a painted lane");
});

test("a street complex owns its side: no engine street barrier on the lane, the boundary open, Jeddah's row painted without bays", () => {
  // The lap-long instanced street panel (tracks.js, `def.barrierGap`) is
  // guarded, so it was culled only past 2.5 m: at Baku it stood ON the entry
  // road's tarmac and at Monaco/Singapore/Vegas in the platform band 15-40 cm
  // from the complex's own wall. The pit side now skips every node the
  // keep-out covers, and TrackPit.openBoundary owns the driving limit there.
  const T = tracksOnce(), P = ctxOnce().TrackPit;
  for (const id of ["monaco", "singapore", "vegas", "baku", "jeddah"]) {
    const t = buildOnce(id), p = t.pit;
    assert.equal(p.mode, "street", id);
    assert.equal(p.painted, false, id);
    const nodes = (t.graph && t.graph.nodes) || [];
    let panels = 0, onLane = 0;
    for (const nd of nodes) {
      const m = nd.meta;
      if (!m || m.kind !== "streetBarrier") continue;
      panels++;
      if (m.side === p.side && p.keep[m.k] > 0) onLane++;
    }
    assert.ok(panels > 0, `${id}: the street barrier is still instanced round the lap`);
    assert.equal(onLane, 0, `${id}: ${onLane} street panel(s) stand on the pit lane`);
    const bar = p.side > 0 ? t.barR : t.barL;
    for (let k = 0; k < t.n; k++) {
      if (!(p.keep[k] > 0)) continue;
      // The LANE's edge, not the footprint's: it is the garage line where the
      // bays are and the fast lane's far side elsewhere (TrackPit.outerAt).
      const edge = t.hw[k] + ctxOnce().TrackPit.outerAt(p, k) - 0.9;
      assert.ok(bar[k] >= edge - 1e-6, `${id}: node ${k} boundary ${bar[k].toFixed(2)} inside the lane (${edge.toFixed(2)})`);
    }
  }
  // Jeddah's 190 m window (its trace's corners sit against the line) compresses
  // the row's pitch under a bay's width: the boxes are painted, no bay stands.
  const j = buildOnce("jeddah").pit;
  assert.equal(j.hasBays, false, "no garages on a row a bay cannot fit");
  assert.ok(j.row.pitch <= P.PITCH, `pitch ${j.row.pitch.toFixed(2)} <= ${P.PITCH}`);
  assert.ok(j.row.painted && j.row.painted.length === 12, "…but its twelve boxes are still painted");
  assert.equal(j.row.placed.length, 0, "…and none placed");
  const def = T.LIST.find((d) => d.id === "jeddah");
  assert.equal(built(def).pit.hasBays, false, "explicit bays:false even when the window fits a full row (#2201 start move)");
  const syn = built(Object.assign({}, def, { pit: { mode: "street", side: -1 } }));
  assert.equal(syn.pit.hasBays, true, "without bays:false a fitting window allows the row (#2201: ~342 m window)");
});

test("the bands are the regulation's: >= 12 m wall-to-garage, a <= 3.5 m fast lane, a >= 1 m corridor", () => {
  const p = buildOnce(FULL).pit, b = p.bands;
  assert.ok(b.fast <= 3.5, `fast lane ${b.fast} m — F1 SR: no more than 3.5 m`);
  assert.ok(b.corridor >= 1.0, `corridor ${b.corridor} m — FIM §9.1: at least 1 m`);
  assert.ok(p.off.workOut - b.verge >= 12, `${(p.off.workOut - b.verge).toFixed(1)} m from the wall to the garages — Appendix O: at least 12 m`);
  assert.ok(b.platform >= 1.5, "FIM §9.2: a signalling platform of at least 1.5 m");
});

test("the road never moves — hw is untouched by the complex", () => {
  const T = tracksOnce();
  for (const id of [FULL, CORRIDOR, STREET]) {
    const raw = T.buildCenterline(T.LIST.find((d) => d.id === id));
    const t = buildOnce(id);
    assert.equal(t.n, raw.n);
    for (let k = 0; k < raw.n; k++) assert.equal(t.hw[k], raw.hw[k], `${id}: hw moved at node ${k}`);
  }
});

test("the entry road eases the lane off the racing surface and the exit road eases it back", () => {
  const t = buildOnce(FULL), p = t.pit, n = t.n, L = t.total, ds = L / n;
  const kOf = (s) => Math.round(wrap(s, L) / ds) % n;
  // Zero outside the complex.
  let outside = 0;
  for (let k = 0; k < n; k++) {
    const s = k * ds;
    const inside = wrap(s - p.sA, L) <= wrap(p.sB - p.sA, L);
    if (!inside) { assert.equal(p.w[k], 0, `node ${k} carries lane outside the complex`); outside++; }
  }
  assert.ok(outside > n / 2, "most of the lap has no pit lane");
  // Monotone up the entry road, full through the window, monotone down the exit road.
  let prev = -1;
  for (let s = p.sA; wrap(s - p.sA, L) <= p.entryRoadM; s += ds) {
    const w = p.w[kOf(s)];
    assert.ok(w >= prev - 1e-6, `entry road: lane narrowed at s=${s.toFixed(0)}`);
    prev = w;
  }
  for (let s = p.sIn; wrap(s - p.sIn, L) <= p.lenM; s += ds) {
    const k = kOf(s);
    assert.equal(p.w[k], 1, `window: node ${k} is not the full lane`);
  }
  prev = 2;
  for (let s = p.sOut; wrap(s - p.sOut, L) <= p.exitRoadM; s += ds) {
    const w = p.w[kOf(s)];
    assert.ok(w <= prev + 1e-6, `exit road: lane widened at s=${s.toFixed(0)}`);
    prev = w;
  }
  // The wall grows AFTER the lane has left the road, and is gone before the
  // lane rejoins it: nowhere is there a wall between a car and a lane it is
  // supposed to be entering.
  for (let k = 0; k < n; k++) assert.ok(p.v[k] <= p.w[k] + 1e-6, `node ${k}: wall ahead of the lane`);
  const kA = kOf(p.sA + 1), kB = kOf(p.sB - 1);
  assert.equal(p.v[kA], 0, "no wall at the peel");
  assert.equal(p.v[kB], 0, "no wall at the blend");
  assert.equal(p.v[kOf(p.sIn + 1)], 1, "the wall stands at the entry line");
});

test("pitLaneAt reads the model: inner edge on the road at the peel, at the wall in the window", () => {
  const T = tracksOnce(), t = buildOnce(FULL), p = t.pit, L = t.total, sd = p.side;
  const peel = T.pitLaneAt(t, wrap(p.sA + 2, L));
  assert.ok(peel, "the lane exists just past the peel");
  // TrackPit.at lerps between nodes (#10718), so the road edge is lerped too.
  const hwAt = (s) => { const fi = wrap(s, L) / (L / t.n), k = Math.floor(fi) % t.n, f = fi - Math.floor(fi);
    return t.hw[k] + (t.hw[(k + 1) % t.n] - t.hw[k]) * f; };
  const h0 = hwAt(p.sA + 2);
  assert.ok(Math.abs(peel.inner - sd * h0) < 0.05, `at the peel the lane starts at the road edge, got ${peel.inner.toFixed(2)} vs ${(sd * h0).toFixed(2)}`);
  const mid = T.pitLaneAt(t, wrap(p.sIn + p.lenM / 2, L));
  const hm = hwAt(p.sIn + p.lenM / 2);
  assert.ok(Math.abs(mid.inner - sd * (hm + p.off.fastIn)) < 1e-6, "in the window the inner edge is the wall line");
  assert.ok(Math.abs(mid.outer - sd * (hm + p.off.workOut)) < 1e-6, "…and the outer edge is the garage line");
  assert.ok(Math.abs(mid.width - (p.off.workOut - p.off.fastIn)) < 1e-6);
  assert.ok(T.inPitLane(t, wrap(p.sIn + p.lenM / 2, L), mid.workCentre), "the working lane is in the lane");
  assert.equal(T.inPitLane(t, wrap(p.sIn + p.lenM / 2, L), 0), false, "the racing line is not");
  assert.equal(T.pitLaneAt(t, wrap(p.sB + 50, L)), null, "nothing past the blend");
});

test("#10718 TrackPit.at lerps between nodes: mid-node edges on the entry taper match the drawn ribbon", () => {
  const { TrackPit: P } = ctxOnce(), t = buildOnce(FULL), p = t.pit, n = t.n, ds = t.total / n;
  // The entry-taper node pair where w changes fastest, both inside the lane.
  let k = -1, best = 0;
  for (let s = p.sA; s < p.sIn; s += ds) {
    const i = Math.floor(wrap(s, t.total) / ds) % n, j = (i + 1) % n;
    if (p.w[i] > 0.01 && p.w[j] > 0.01 && Math.abs(p.w[j] - p.w[i]) > best) { best = Math.abs(p.w[j] - p.w[i]); k = i; }
  }
  assert.ok(k >= 0, "the entry taper has a node pair inside the lane");
  // pit-mesh paintBand's rule: the band at each node, lerped along the arc.
  const a = P.at(t, k * ds), b = P.at(t, ((k + 1) % n) * ds), f = 0.5;
  const at = P.at(t, (k + f) * ds);
  assert.ok(Math.abs(b.outer - a.outer) > 0.02, `the pair is a real taper (step ${(b.outer - a.outer).toFixed(3)} m)`);
  for (const key of ["inner", "outer", "fastOut"]) {
    const ribbon = a[key] + (b[key] - a[key]) * f;
    assert.ok(Math.abs(at[key] - ribbon) < 0.01, `${key} ${at[key].toFixed(4)} vs ribbon ${ribbon.toFixed(4)}`);
  }
});

test("#10718 TrackPit.at fills an out scratch; Tracks.inPitLane passes one", () => {
  const { TrackPit: P } = ctxOnce(), t = buildOnce(FULL), p = t.pit;
  for (const s of [wrap(p.sA + 3.3, t.total), wrap(p.sIn + p.lenM / 2 + 0.4, t.total)]) {
    const out = {}, got = P.at(t, s, out);
    assert.equal(got, out, "returns the scratch it was given");
    assert.deepEqual(plainData(out), plainData(P.at(t, s)), "the same fields as the allocating call");
  }
  assert.equal(P.at(t, wrap(p.sB + 50, t.total), {}), null, "null outside the complex, scratch or not");
  // inPitLane hands TrackPit.at one module scratch, the same object every call.
  // TrackPit is frozen, so the stub is a whole stand-in global for two calls.
  const env = ctxOnce(), T = tracksOnce(), outs = [];
  const stub = Object.assign({}, P, { at: (track, s, out) => { outs.push(out); return P.at(track, s, out); } });
  env.sandbox.__pitStub = stub;
  runInContext("var __pitReal = TrackPit; TrackPit = __pitStub;", env.sandbox);
  try {
    const s = wrap(p.sIn + p.lenM / 2, t.total), x = P.at(t, s).workCentre;
    assert.equal(T.inPitLane(t, s, x), true);
    assert.equal(T.inPitLane(t, wrap(s + 1.7, t.total), x), true);
  } finally { runInContext("TrackPit = __pitReal;", env.sandbox); }
  assert.equal(runInContext("TrackPit", env.sandbox), P, "the real TrackPit is back");
  assert.equal(outs.length, 2);
  assert.ok(outs[0] && typeof outs[0] === "object" && outs[0] === outs[1], "one scratch, reused");
});

test("the driving boundary is opened across the complex, on the pit side only", () => {
  const t = buildOnce(FULL), p = t.pit;
  const bar = p.side > 0 ? t.barR : t.barL, other = p.side > 0 ? t.barL : t.barR;
  const T = tracksOnce();
  const raw = T.buildCenterline(T.LIST.find((d) => d.id === FULL));
  const P = ctxOnce().TrackPit;
  for (let k = 0; k < t.n; k++) {
    if (!(p.keep[k] > 0)) continue;
    // …to 0.9 m short of THE LANE'S OWN EDGE for the car's centre: its side
    // reaches the line, where the OUTER WALL stands wherever a bay does not.
    // That edge is the garage line only where the bays are — on the entry
    // road, the exit road and the stretches between, the lane is the fast lane
    // and the wall comes in with it, so the boundary must come in too or a car
    // drives through a wall into the apron behind it.
    const edge = t.hw[k] + P.outerAt(p, k) - 0.9;
    assert.ok(bar[k] >= edge - 1e-6,
      `node ${k}: boundary ${bar[k].toFixed(2)} inside the lane's edge ${edge.toFixed(2)}`);
  }
  // …and NOT out to the old full width where no bay stands: an entrance you
  // can drive 6.5 m of working lane down is the width this change removed.
  let narrowed = 0;
  for (let k = 0; k < t.n; k++) {
    if (p.w[k] > 0.98 && p.b[k] < 0.02) narrowed++;
  }
  assert.ok(narrowed > 10, `the window carries a fast-lane-only stretch (${narrowed} nodes)`);
  void other; void raw;
});

test("…and never PAST the outer wall: where the lane is wider than the car, the wall is the limit", () => {
  // The other half of the bound above (ff0867010 + 5776e36b4). openBoundary
  // once only RAISED the limit, so wherever the entry or exit road narrows the
  // default run-off (hw + 9) stood past the outer wall and cars drove through
  // it on 51 of 52 circuits. Where the lane is more than 1.2 m past the road
  // edge its wall line is the limit exactly; the taper (a lane centimetres
  // wide) is the one place it may stay at the run-off.
  const P = ctxOnce().TrackPit;
  for (const id of [FULL, CORRIDOR, LEFT, STREET]) {
    const t = buildOnce(id), p = t.pit;
    if (!p) continue;
    const bar = p.side > 0 ? t.barR : t.barL;
    let walled = 0;
    for (let k = 0; k < t.n; k++) {
      if (!(p.keep[k] > 0)) continue;
      const lim = t.hw[k] + P.outerAt(p, k) - 0.9;
      if (!(lim > t.hw[k] + 1.2)) continue;
      walled++;
      assert.ok(bar[k] <= lim + 1e-6,
        `${id} node ${k}: boundary ${bar[k].toFixed(2)} is past the outer wall line ${lim.toFixed(2)}`);
    }
    assert.ok(walled > 20, `${id}: the lane has a walled stretch to check (${walled} nodes)`);
  }
});

test("paint, stop and door are the SAME positions — one row, from the grid, plus MY TEAM", () => {
  const ctx = ctxOnce();
  const Teams = ctx.Tracks && typeof ctx.TrackPit !== "undefined" ? null : null;
  void Teams;
  const t = buildOnce(FULL), p = t.pit, L = t.total;
  const boxes = p.row.boxes;
  assert.equal(boxes.length, 12, "eleven teams and the MY TEAM bay");
  const ids = boxes.map((b) => b.team);
  assert.equal(new Set(ids).size, 12, "no team appears twice");
  assert.ok(ids.includes("mercedes") && ids.includes("cadillac") && ids.includes("custom"),
    `the row is the grid's: ${ids.join(",")}`);
  // Pitch is the bay's, and the row lies between the entry line and the exit line.
  for (let i = 1; i < boxes.length; i++) {
    assert.ok(Math.abs((boxes[i].through - boxes[i - 1].through) - p.row.pitch) < 1e-6, "boxes are one bay pitch apart");
  }
  assert.ok(boxes[0].through > p.grow, "the first box is past the wall's growth");
  assert.ok(boxes[boxes.length - 1].through < p.lenM, "the last box is short of the exit line");
  // The PAINT (TrackMesh.buildPitBoxes) and the DOORS (SceneryPits) recorded
  // where they went; both must be exactly the row.
  assert.deepEqual(p.row.painted, boxes.map((b) => b.s), "the painted boxes are not on the row");
  assert.deepEqual(p.row.placed, boxes.map((b) => b.s), "the garages are not on the row");
  for (const b of boxes) assert.ok(Math.abs(wrap(b.s - p.sIn, L) - b.through) < 1e-6, "through-metres and arc position disagree");
});

test("the boxes' colours are the grid's, and no source keeps its own copy of the team table", () => {
  const t = buildOnce(FULL), boxes = t.pit.row.boxes;
  const mer = boxes.find((b) => b.team === "mercedes");
  assert.ok(mer && mer.col.length === 3, "a box carries its team's colour");
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full); else if (e.name.endsWith(".js")) files.push(full);
    }
  };
  walk(path.join(ROOT, "js"));
  const offenders = files.filter((f) => /PIT_TEAMS\b|AP_TEAMS\b|PIT_TEAM_COL\b|Teams\.ORDER\b/.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders.map((f) => path.relative(ROOT, f)), [], "a second team colour table survives");
});

test("a circuit chooses its side, and the complex follows it", () => {
  const T = tracksOnce();
  const left = buildOnce(LEFT), right = buildOnce(FULL);
  assert.equal(left.pit.side, -1, `${LEFT} authors its pits on the left`);
  assert.equal(right.pit.side, 1);
  const L = left.total;
  const at = T.pitLaneAt(left, wrap(left.pit.sIn + left.pit.lenM / 2, L));
  assert.ok(at.inner < 0 && at.outer < at.inner, "on the left the lane's laterals are negative and grow outward");
});

test("the terrain is level under the complex and the apron does not float", () => {
  const t = buildOnce(FULL), p = t.pit, s = t.surface;
  const k = p.row.boxes[5].k;
  const road = s.heightAt(k, 0, p.side);
  const apron = s.heightAt(k, p.off.workOut, p.side);
  const garage = s.heightAt(k, p.off.workOut + p.bay.depth, p.side);
  assert.ok(Math.abs(apron - road) < 0.05, `apron ${apron.toFixed(2)} vs road ${road.toFixed(2)}`);
  assert.ok(Math.abs(garage - road) < 0.05, `garage floor ${garage.toFixed(2)} vs road ${road.toFixed(2)}`);
  const other = s.heightAt(k, p.off.workOut + p.bay.depth, -p.side);
  assert.ok(other < road - 0.15, `the other side keeps the normal profile (${other.toFixed(2)} vs road ${road.toFixed(2)})`);
});

test("the garages are the setup screen's bay, and the build says so", () => {
  const t = buildOnce(FULL);
  assert.ok(t.pit.row.placed && t.pit.row.placed.length === 12, "twelve bays placed");
  const G = ctxOnce().GarageScene;
  assert.ok(G && typeof G.buildStatic === "function", "GarageScene.buildStatic is in the VM roster");
  const bay = G.buildStatic({ c1: [0.9, 0.4, 0.1], c2: [0.1, 0.1, 0.1] });
  assert.ok(bay.pos.length / 3 > 1500 && bay.pos.length / 3 < 6000, `a static bay is ${bay.pos.length / 3} verts`);
  assert.equal(bay.mat.length, bay.pos.length / 3, "one material id per vertex, as the garage suite demands");
  // The TRACKSIDE bay (`props: "lite"`, what SceneryPits places): the furniture
  // that reads from the lane, including two tyre stacks OUT on the apron past
  // the door plane. Bounded: twelve of these ride every circuit's static buffer.
  const lite = G.buildStatic({ c1: [0.9, 0.4, 0.1], c2: [0.1, 0.1, 0.1] }, { props: "lite" });
  const nLite = lite.pos.length / 3;
  assert.ok(nLite > bay.pos.length / 3 + 1500 && nLite < 12000, `a lite bay is ${nLite} verts (bare ${bay.pos.length / 3})`);
  assert.equal(lite.mat.length, nLite);
  let zMax = -Infinity;
  for (let i = 2; i < lite.pos.length; i += 3) zMax = Math.max(zMax, lite.pos[i]);
  const Z_DOOR = ctxOnce().TrackPit.BAY.depth / 2;
  assert.ok(zMax > Z_DOOR + 0.5 && zMax < Z_DOOR + 1.2, `the apron stacks stand past the door plane (z max ${zMax.toFixed(2)}, door ${Z_DOOR})`);
});

test("neither end of the complex lies in a corner: the exit closes before the first turn-in", () => {
  // Six circuits turn in within 90 m of the line (Mosport 24 m, Nürburgring
  // 84 m). The first build closed every exit 130 m after the line and blended
  // the exit road back over the 90 m after that, which put the Nürburgring's
  // last garages, its race control and its whole exit road in Turn 1.
  const T = tracksOnce(), P = ctxOnce().TrackPit;
  {
    const t = buildOnce("nurburgring"), p = t.pit;
    assert.ok(p.exitM < P.EXIT_M && p.exitM >= P.EXIT_MIN, `exitM ${p.exitM}`);
    // From the line to the end of the WALL'S FADE, not a node is cornering.
    // The exit road's blend runs on past it (its floor is EXIT_ROAD_MIN — a
    // 30 m blend was undrivable at the limit) and may reach the turn-in.
    for (let s = 0; s < p.sOut + p.grow; s += 4)
      assert.ok(Math.abs(T.curvature(t, s)) <= P.PIT_K, `nurburgring: cornering at s=${s | 0} (sOut ${p.sOut | 0} + grow ${p.grow})`);
    assert.ok(p.exitRoadM >= P.EXIT_ROAD_MIN, `the exit road is at least ${P.EXIT_ROAD_MIN} m (${p.exitRoadM})`);
  }
  // Where the straight cannot hold even the minimum (Mosport 24 m; Jerez was 48 m
  // until #5078 moved its line onto the real start straight)
  // the exit sits on the floor, not at 130. (The ENTRY is clamped to
  // ENTRY_MIN the same way and may still open in a corner on such a circuit.)
  for (const id of ["mosport"]) assert.equal(buildOnce(id).pit.exitM, P.EXIT_MIN, id);
  // A long straight keeps the full exit — the rule only bites where a corner does.
  assert.equal(buildOnce("monza").pit.exitM, P.EXIT_M);
  // An authored `pit.exitM` wins (vegas, #6922): it slides the row past T17, which runs to ~10 m
  // before the line, so the row, and the bays' fronts, stand on the straight.
  {
    const t = buildOnce("vegas"), p = t.pit;
    assert.equal(p.exitM, 145, "vegas pit.exitM is authored");
    assert.ok(p.hasBays, "vegas keeps its garage bays");
    const b0 = p.row.boxes[0];
    for (let s = b0.s - p.row.pitch / 2; s < b0.s + p.row.pitch / 2; s += 2)
      assert.ok(Math.abs(T.curvature(t, s)) <= P.PIT_K, `vegas: first bay in a bend at s=${s | 0}`);
  }
});

test("the entry road's MOUTH stands on the straight wherever the straight allows: the window leaves the road and a run-out after the corner", () => {
  // The window opened as far back as the straight ran, and the 70 m entry
  // road before it then peeled off INSIDE the last corner on 21 of 52
  // circuits (Abu Dhabi's mouth on a 23 m radius, Sochi's on 20 m; surveyed
  // 2026-09-16 — "the pit entrance is right off a turn"). Now the window
  // opens ENTRY_ROAD + MOUTH_RUN short of where the straight ends, so from
  // MOUTH_RUN before the mouth to the entry line not a node is cornering —
  // on every circuit whose straight can hold the floor plus the road.
  const T = tracksOnce(), P = ctxOnce().TrackPit;
  const need = P.ENTRY_MIN + P.ENTRY_ROAD + P.MOUTH_RUN;
  let held = 0;
  for (const def of T.LIST) {
    const t = buildOnce(def.id), p = t.pit, L = t.total;
    if (!p || p.painted) continue;
    let back = 0;
    while (back < 700 && Math.abs(T.curvature(t, ((-back - 2) % L + L) % L)) <= P.PIT_K) back += 4;
    if (back < need) continue;                      // the floor's circuits: not this rule's
    held++;
    assert.equal(p.entryRoadM, P.ENTRY_ROAD, `${def.id}: the road is the full ${P.ENTRY_ROAD} m (${p.entryRoadM})`);
    // From MOUTH_RUN before the mouth (less the model's own 8 m sample step) to the line.
    for (let d = -P.MOUTH_RUN + 8; d < p.entryRoadM; d += 4) {
      const s = ((p.sA + d) % L + L) % L;
      assert.ok(Math.abs(T.curvature(t, s)) <= P.PIT_K, `${def.id}: cornering ${d} m from the mouth (entryM ${p.entryM})`);
    }
  }
  assert.ok(held >= 30, `the rule was exercised on ${held} circuits`);
  // The shapes the survey named: a long straight keeps the full window; a
  // straight that ends just before the old 260 gives the road its room.
  assert.equal(buildOnce("monza").pit.entryM, P.ENTRY_MAX, "Monza's straight holds everything");
  for (const id of ["abudhabi", "sochi", "spa"]) {
    const p = buildOnce(id).pit;
    assert.ok(p.entryM < P.ENTRY_MAX && p.entryM >= P.ENTRY_MIN, `${id}: the window gave the road its straight (entryM ${p.entryM})`);
  }
  // LEFT's (miami's) window is on the floor: a corner bends inside it.
  assert.equal(buildOnce(LEFT).pit.entryM, P.ENTRY_MIN);
});

test("two entrance lamps stand on the wall corners either side of the entry line, the lane's middle between them", () => {
  // Asked: one lamp on each WALL CORNER either side of the entrance, with the
  // middle of the lane between them. That pair of corners exists at exactly
  // one arc — the ENTRY LINE. Down the entry road the peel is a wedge off the
  // road edge with tarmac on its track side and only the OUTER wall beside it
  // (scratch/pit-mouth-walls.cjs: Abu Dhabi's outer wall opens at sA+6 and the
  // platform wall's nose is 70 m later), so a gate cannot stand at the mouth.
  // At `sIn` the platform wall's nose is at 10.0 m and the outer wall at 22.0,
  // the fast lane's middle between them at 13.8. Each carries the exit
  // signal's head with a RED aspect and a light record AT it (a halo needs a
  // fixture within 1 m — lamp-fixture-anchor). Tagged `entry`, so the canopy's
  // count of six stays its own. docs/research/PIT-ENTRY-LAMPS-PLAN-2026-09.md.
  //
  // TWO RULES HERE ARE THE BUG THAT SHIPPED IN THE FIRST CUT, and both are
  // measured, not described. (1) The aim must land on the LANE: it pointed at
  // the lane's full width 15 m past the mouth, where the road has opened to
  // `w` 0.26 and nothing is paved yet, so it lit 4.8 m of bare verge.
  // (2) The radius must be the throw and no more: the pool window is a sphere
  // around the lens, so a 24 m radius on a post 8.5 m off the centreline
  // washed 16 m of racing line (abudhabi, bahrain, monza — a night shot).
  const P = ctxOnce().TrackPit;
  for (const id of [FULL, LEFT, "abudhabi"]) {
    const t = buildOnce(id), p = t.pit, sd = p.side, L = t.total;
    const lamps = (t.lampPosts || []).filter((l) => l.entry);
    assert.equal(lamps.length, 2, `${id}: two entrance lamps`);
    const latOf = (l) => ((l.x - t.px[l.k]) * t.rx[l.k] + (l.z - t.pz[l.k]) * t.rz[l.k]) * sd - t.hw[l.k];
    const arcOf = (l) => ((l.k * L / t.n - p.sA) % L + L) % L;
    const lats = lamps.map(latOf).sort((a, b) => a - b), arcs = lamps.map(arcOf);
    // ONE AT EACH WALL: beside the platform wall (which spans verge →
    // verge + 0.25) and beside the outer wall on the garage line (workOut +
    // 0.02 → + 0.32). BESIDE, not on top: a post standing on a wall's top has
    // only swept geometry under it and reads as a floating cluster
    // (scenery-grounding caught exactly that on five circuits). Both posts
    // rise from the LANE FLOOR (y=0): the 0.35 m platform is a sweep the
    // ground-audit support BFS cannot see, so a platform foot left suzuka/
    // mexico entry lamps unsupported (2026-10-07).
    assert.ok(Math.abs(lats[0] - (p.bands.verge + 0.55)) < 0.2,
              `${id}: the track-side lamp is at the platform wall (${lats[0].toFixed(2)} vs ${(p.bands.verge + 0.55).toFixed(2)} m out)`);
    assert.ok(Math.abs(lats[1] - (p.off.workOut - 0.45)) < 0.2,
              `${id}: the far lamp is at the outer wall (${lats[1].toFixed(2)} vs ${(p.off.workOut - 0.45).toFixed(2)} m out)`);
    assert.ok(lats[0] > p.bands.verge + 0.25 && lats[1] < p.off.workOut + 0.02,
              `${id}: neither post stands inside its wall`);
    // THE LANE'S MIDDLE IS BETWEEN THEM, and both stand at the same arc, so
    // the pair reads as one gate rather than two posts down the road.
    assert.equal(lamps[0].k, lamps[1].k, `${id}: the pair stands at one arc`);
    const mid = (lats[0] + lats[1]) / 2, fastMid = (p.off.fastIn + p.off.fastOut) / 2;
    assert.ok(mid > p.off.fastIn && mid < p.off.workOut,
              `${id}: the lane runs between the lamps (midpoint ${mid.toFixed(1)} m out)`);
    assert.ok(mid > fastMid, `${id}: …and the fast lane's middle is inside the gate`);
    const nodeAt = (pt) => {                       // the centreline node the aim stands next to
      let best = 0, bd = Infinity;
      for (let i = 0; i < t.n; i++) {
        const d = Math.hypot(t.px[i] - pt[0], t.pz[i] - pt[2]);
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    };
    for (const l of lamps) {
      assert.equal(l.kind, "signal"); assert.equal(l.side, sd); assert.equal(l.pit, true);
      // Head height is measured from the LANE floor, and each post is only as
      // long as its own wall is short — the two heads finish level.
      const h = l.y - t.py[l.k];
      assert.ok(h > 2.1 && h < 3.1, `${id}: the aspect is head-high over the wall (${h.toFixed(2)} m)`);
      assert.ok(l.aimAt && l.aimAt[1] < l.y - 1.5, `${id}: the lamp throws at the ground`);
      // (1) ON THE LANE, between the two posts: at the aim's own node the
      // complex is open, so the surface runs from fastIn out to workOut.
      const kA = nodeAt(l.aimAt);
      const aimLat = ((l.aimAt[0] - t.px[kA]) * t.rx[kA] + (l.aimAt[2] - t.pz[kA]) * t.rz[kA]) * sd - t.hw[kA];
      assert.ok(p.w[kA] > 0.98 && p.v[kA] > 0.98, `${id}: the aim is inside the lane (w ${p.w[kA].toFixed(2)})`);
      assert.ok(aimLat > p.off.fastIn - 0.2 && aimLat < p.off.fastOut + 0.2,
                `${id}: the aim is the fast lane's middle (${aimLat.toFixed(2)} m out)`);
      // (2) THE POOL IS THE THROW: r ≥ |lens→aim| or it lights nothing, and no
      // more than a couple of metres over or it spills where it is not aimed.
      const throwM = Math.hypot(l.x - l.aimAt[0], l.y - l.aimAt[1], l.z - l.aimAt[2]);
      assert.ok(throwM < 22, `${id}: the lamp throws at the lane beside it (${throwM.toFixed(1)} m)`);
      assert.ok(l.radius >= throwM && l.radius <= throwM + 2.5,
                `${id}: the radius is the throw (r ${l.radius} vs ${throwM.toFixed(1)} m)`);
    }
    // THE GATE IS AT THE ENTRY LINE — where the lane legally begins, the limit
    // starts and the "PIT LANE <limit>" board already stands on the platform.
    const fromSA = arcs.map((a) => (a > L / 2 ? a - L : a));
    for (const a of fromSA) {
      assert.ok(Math.abs(a - p.entryRoadM) < 8,
                `${id}: the gate stands at the entry line (${a.toFixed(0)} vs ${p.entryRoadM.toFixed(0)} m from sA)`);
    }
    // The GREEN aspect's decal: one quad per lamp, in its own buffer, on the
    // atlas's GREEN signal cell, facing the oncoming driver. Red is what the
    // props mesh paints; green is laid over it only while this car is called in.
    const sig = t.pitSignal;
    assert.ok(sig && sig.quads.length === 2, `${id}: two green aspects`);
    assert.equal(sig.idx.length, 12); assert.equal(sig.pos.length, 24);
    const S = P.SIGN, u0 = sig.uv[0], v0 = sig.uv[1];
    assert.ok(u0 >= -1e-6 && u0 <= S.signalPx / S.w + 1e-6, `${id}: the GREEN cell (u ${u0.toFixed(3)})`);
    assert.ok(v0 <= 1 - S.signalY / S.h + 1e-6, `${id}: …in the signal row (v ${v0.toFixed(3)})`);
    const k0 = sig.quads[0].k;
    assert.ok(sig.nrm[0] * t.tx[k0] + sig.nrm[2] * t.tz[k0] < -0.9, `${id}: the aspect faces the oncoming driver`);
  }
  // A WALLED lane has the gate wherever its entry line is — a street circuit's
  // compressed complex included (Jeddah, Monaco). A PAINTED lane has neither
  // wall, so it has neither lamp.
  for (const id of ["jeddah", "monaco"]) {
    const t = buildOnce(id), walled = !t.pit.painted && t.pit.hasWall;
    assert.equal((t.lampPosts || []).filter((l) => l.entry).length, walled ? 2 : 0, `${id}: the gate follows the wall`);
    assert.equal(t.pitSignal ? t.pitSignal.quads.length : 0, walled ? 2 : 0, `${id}: …and so does its green aspect`);
  }
});

test("race control stands past the last bay, inside the row's keep-out, on a bending straight too", () => {
  // Placed 14.5 m of arc past the last bay at the garage line, the Nürburgring's
  // race control (whose row ran into T1) stood 7 m inside the last bay: on a
  // bend, arc at the garage line is a shorter step in the world. It is now
  // offset along the last bay's own tangent, and the keep-out's ROW_TAIL keeps
  // trees out of it (Mugello and Portimão grew canopies through it).
  const P = ctxOnce().TrackPit;
  for (const id of ["nurburgring", FULL, "mugello"]) {
    const t = buildOnce(id), p = t.pit, L = t.total, ds = L / t.n;
    const kEnd = Math.round(((p.row.s1 + P.ROW_TAIL - 1 + L) % L) / ds) % t.n;
    const kPast = Math.round(((p.row.s1 + P.ROW_TAIL + 8) % L) / ds) % t.n;
    assert.ok(p.keep[kEnd] > p.off.outer + P.BAY.depth, `${id}: the tail is kept out (${p.keep[kEnd].toFixed(1)})`);
    assert.ok(p.keep[kPast] < p.off.outer + 1, `${id}: past the tail only the lane is (${p.keep[kPast].toFixed(1)})`);
  }
});

test("a RAW landform yields to the complex chord by chord, and says so", () => {
  // RAW emitters never pass the footprint guard, so a landform laid through the
  // garages used to stand in them. They now ask `inPit` per chord and record the
  // drop as superseded, not as a guard suppression. The fixture was Portimão's
  // T3 cutting, which only reached the pits under its bogus sceneryStartFrac
  // (DEFECT-LEDGER, "sceneryStartFrac audit"); Hungaroring's hand-placed pit
  // wall runs down the lane itself, 21 chords each, with or without its shift.
  const t = buildOnce("hungaroring");
  const d = t.modelDiagnostics;
  const cut = d.suppressed.filter((e) => /^hungaroring-pit-wall/.test(e.id));
  assert.ok(cut.length >= 1, "a cut is recorded");
  for (const e of cut) {
    assert.equal(e.required, false);
    assert.match(e.reason, /superseded by the pit complex/);
  }
  assert.ok((d.supersededByPit.groundedSegments || 0) > 0, "counted on the pit's own counter");
  assert.equal(d.suppressedCounts.groundedSegments, undefined, "not on the guard's");
});

test("a tree is one object: a crown that would reach the complex takes its trunk with it", () => {
  // The keep-out tested every primitive of a tree on its own: the wide middle
  // tier of a crown standing just outside the complex reached in and was
  // dropped, the narrower top tier cleared, and the float sweep reported the
  // top tier on thirty circuits; then the crown exemption let Monza's poplars
  // behind the garages grow through the bay roofs. Now a tree is decided
  // WHOLE at its base — the crown's radius from the complex — and a footing
  // the complex keeps out ends the object. The worked example is the poplar
  // 45 m out at the end of Monza's row (frac ~0.002): trunk 16 m, four tiers
  // to 42 m, the lowest 16 m wide. Its crown reached the service road, so
  // none of it stands; and no tier anywhere reaches over the bays.
  const env = ctxOnce();
  // env.prims is the VM's whole capture — every circuit this file has built
  // so far — so take only what THIS build emits.
  const first = env.prims.length;
  const T = env.Tracks, t = T.build(T.LIST.find((d) => d.id === "monza"));
  const prims = env.prims.slice(first);          // NOT built(): this one wants the capture
  env.trim(first);                               // …and is the only reader of it
  const p = t.pit, L = t.total, n = t.n, ds = L / n;
  const x = 536.5, z = -217.5;
  const there = prims.filter((q) => q.minX - 3 <= x && q.maxX + 3 >= x && q.minZ - 3 <= z && q.maxZ + 3 >= z && q.maxY - q.minY > 3);
  assert.equal(there.filter((q) => q.name === "addCone").length, 0, "the poplar's crown is gone");
  assert.equal(there.filter((q) => q.name === "addCyl").length, 0, "…and so is its trunk: no orphan either way");
  const inArc = (s, a, b) => (a <= b ? (s >= a && s <= b) : (s >= a || s <= b));
  let over = 0, tiers = 0;
  for (const q of prims) {
    if ((q.name !== "addCone" && q.name !== "addFrustum") || q.minY > 10) continue;
    const cx = (q.minX + q.maxX) / 2, cz = (q.minZ + q.maxZ) / 2;
    let k = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = (t.px[i] - cx) ** 2 + (t.pz[i] - cz) ** 2; if (d < bd) { bd = d; k = i; } }
    if (!inArc(k * ds, p.row.s0, p.row.s1)) continue;
    tiers++;
    const lat = ((cx - t.px[k]) * t.rx[k] + (cz - t.pz[k]) * t.rz[k]) * p.side - t.hw[k], r = (q.maxX - q.minX) / 2;
    if (lat - r < p.off.outer + p.bay.depth && lat + r > p.off.outer) over++;
  }
  assert.ok(tiers > 0, "there are crown tiers along the row to test");
  assert.equal(over, 0, `${over} crown tier(s) reach over the bays`);
});

test("the complex lights its row: six canopy luminaires over the working lane, registered as lamps", () => {
  // The row of twelve bays was the darkest thing on a night pit straight: the
  // generic verge masts are kept out of the complex, the circuits' own pit
  // lighting is decoration without a light record, and the far side's masts
  // are 14-28 m away. SceneryPits now hangs an LED luminaire under the
  // canopy at every second party line — one per 22 m, the engine's own pool
  // stride — and registers it at the lens (`pit: true` on track.lampPosts),
  // throwing at the working lane's centre. docs/research/PIT-LIGHTING-PLAN-2026-09.md.
  const inArc = (s, a, b) => (a <= b ? (s >= a && s <= b) : (s >= a || s <= b));
  for (const id of [FULL, LEFT]) {
    const t = buildOnce(id), p = t.pit, sd = p.side, L = t.total, ds = L / t.n;
    const pit = (t.lampPosts || []).filter((l) => l.pit && !l.entry);   // the canopy's; the entrance pair is its own test
    assert.equal(pit.length, 6, `${id}: six luminaires, one per 22 m of row`);
    for (const l of pit) {
      assert.equal(l.kind, "led", `${id}: a canopy batten is an LED`);
      assert.equal(l.side, sd, `${id}: on the pit side`);
      const k = l.k;
      const lat = ((l.x - t.px[k]) * t.rx[k] + (l.z - t.pz[k]) * t.rz[k]) * sd - t.hw[k];
      assert.ok(lat >= p.off.workOut - 3 && lat <= p.off.workOut,
        `${id}: lens ${lat.toFixed(2)} m beyond the edge; the canopy spans [${p.off.workOut - 3}, ${p.off.workOut}]`);
      const h = l.y - t.py[k];
      assert.ok(h >= 5.0 && h <= 6.0, `${id}: lens ${h.toFixed(2)} m up, the soffit is at 5.3`);
      assert.ok(inArc(k * ds, p.row.s0, p.row.s1), `${id}: lamp at node ${k} is off the row`);
      assert.ok(l.aimAt && Math.hypot(l.aimAt[0] - l.x, l.aimAt[2] - l.z) < 3 && l.aimAt[1] < l.y - 4,
        `${id}: the luminaire throws at the lane under it`);
    }
  }
  assert.equal((buildOnce(STREET).lampPosts || []).filter((l) => l.pit && !l.entry).length, 6, "the street complex lights its row too");
  assert.equal((narrowOnce().lampPosts || []).filter((l) => l.pit).length, 0, "a painted lane hangs no canopy, and no entrance lamps");
});

/* THE SAME DEFECT, SECOND TIME, BY A DIFFERENT DOOR. The test below was written
 * when MY TEAM got seated twice and built a 13-bay row 11 m long. On 2026-09-18
 * js/career/custom-team.js began appending a SECOND runtime entry — `legends` —
 * beside `custom`, and TrackPit.row seated that too: 13 bays again, the whole
 * complex moved, and a car entering Monza's lane wedged against the wall with
 * the throttle open (tests/specs/pit-lane.spec.js, bisected to 7b2d56b).
 *
 * LEGENDS IS NOT A THIRTEENTH GARAGE. It is the player's own entry wearing a
 * historic livery — gridTeams() lets only one of {custom, legends} race — so a
 * bay for it is a bay for a car that cannot be on the grid. The defect was in
 * the geometry and invisible to every node suite, because the only thing that
 * measures it is a browser spec no local gate runs. This is the node-side
 * guard that should have existed the first time. */
test("a LEGENDS entry beside custom seats no thirteenth bay, and the row does not move", () => {
  const env = ctxOnce(), T = env.Tracks;
  const def = T.LIST.find((d) => d.id === FULL);
  const bare = buildOnce(FULL);
  const eleven = ["mercedes", "ferrari", "mclaren", "redbull", "alpine", "racingbulls", "haas", "williams", "audi", "astonmartin", "cadillac"]
    .map((id) => ({ id, name: id, color: [0.5, 0.5, 0.5] }));
  const custom = { id: "custom", name: "MY TEAM", short: "MY", color: [0.55, 0.55, 0.6] };
  const legends = { id: "legends", legends: true, name: "LEGENDS", short: "LGD", color: [0.7, 0.6, 0.2] };
  try {
    env.sandbox.Teams = { LIST: eleven.concat([custom, legends]), DEFAULT_CUSTOM: custom };
    const t = built(def);
    const teams = t.pit.row.boxes.map((b) => b.team);
    assert.ok(!teams.includes("legends"), `LEGENDS must get no bay of its own (${teams.join(",")})`);
    assert.equal(teams.length, 12, `twelve bays, not ${teams.length} (${teams.join(",")})`);
    assert.equal(t.pit.row.count, 12);
    assert.equal(teams[11], "custom", "MY TEAM's bay is still the last");
    // THE ONE THAT MATTERS: an extra bay lengthens the row and drags the whole
    // complex with it. Same anchor as the VM's twelve, or the lane has moved.
    assert.equal(t.pit.row.s0, bare.pit.row.s0, "the row stands where the VM's twelve unnamed bays stand");
  } finally {
    delete env.sandbox.Teams;
  }
});

test("the row seats the custom team ONCE when the roster already carries it, as the game's does", () => {
  // js/career/custom-team.js pushes the custom team INTO Teams.LIST, so in the
  // game the list TrackPit.row reads already ends with it; appending MY TEAM
  // again built a 13-bay row with "custom" twice — 11 m longer than the twelve
  // every VM-side test measures — and its head superseded Yas Marina's
  // hotel leg (abudhabi-foundation.spec, 2026-09-16). The VM has no Teams at
  // all, so this is the one place the game's roster reaches the geometry.
  const env = ctxOnce(), T = env.Tracks;
  const def = T.LIST.find((d) => d.id === FULL);
  const bare = buildOnce(FULL);                     // no Teams: twelve unnamed bays
  const eleven = ["mercedes", "ferrari", "mclaren", "redbull", "alpine", "racingbulls", "haas", "williams", "audi", "astonmartin", "cadillac"]
    .map((id) => ({ id, name: id, color: [0.5, 0.5, 0.5] }));
  const custom = { id: "custom", name: "MY TEAM", short: "MY", color: [0.55, 0.55, 0.6] };
  try {
    env.sandbox.Teams = { LIST: eleven.concat([custom]), DEFAULT_CUSTOM: custom };   // as the career module leaves it
    const inList = T.build(def);
    env.sandbox.Teams = { LIST: eleven, DEFAULT_CUSTOM: custom };                    // a bare roster: appended once
    const appended = T.build(def);
    for (const [name, t] of [["custom in LIST", inList], ["custom appended", appended]]) {
      const teams = t.pit.row.boxes.map((b) => b.team);
      assert.equal(teams.length, 12, `${name}: twelve bays, not ${teams.length} (${teams.join(",")})`);
      assert.equal(new Set(teams).size, 12, `${name}: no team seated twice (${teams.join(",")})`);
      assert.equal(teams[11], "custom", `${name}: MY TEAM's bay is the last`);
      assert.equal(t.pit.row.count, 12);
      assert.equal(t.pit.row.s0, bare.pit.row.s0, `${name}: the row stands where the VM's twelve unnamed bays stand`);
    }
  } finally {
    delete env.sandbox.Teams;
  }
});

test("the entry hatch is paint inside the road edge, from the road's start to where the wall grows", () => {
  // TrackMesh.pitHatch: the FIA no-go fill on the road side of the peel line,
  // one stripe every 2 m, 1.2 m in from the edge, ending where the wall's
  // fade begins (v reaching 0.5). Pure numbers, because the painted buffer
  // cannot tell a stripe from a chevron.
  const ctx = ctxOnce(), TM = ctx.TrackMesh;
  assert.equal(typeof TM.pitHatch, "function");
  for (const id of [FULL, LEFT, CORRIDOR]) {
    const t = buildOnce(id), p = t.pit, L = t.total, n = t.n;
    const hatch = TM.pitHatch(t);
    assert.ok(hatch.length >= 5, `${id}: ${hatch.length} stripes on a ${p.entryRoadM} m entry road`);
    let prev = null;
    for (const h of hatch) {
      const k = Math.round(h.s / L * n) % n;
      assert.ok(h.x1 <= t.hw[k] && h.x0 >= t.hw[k] - 1.25, `${id}: a stripe at ${h.x0.toFixed(2)}..${h.x1.toFixed(2)} on a ${t.hw[k].toFixed(2)} m half-width`);
      assert.ok(p.v[k] < 0.5, `${id}: a stripe where the wall has grown (v ${p.v[k].toFixed(2)})`);
      const d = ((h.s - p.sA) % L + L) % L;
      assert.ok(d > 0 && d < p.entryRoadM, `${id}: a stripe ${d.toFixed(0)} m into a ${p.entryRoadM} m road`);
      if (prev != null) assert.ok(Math.abs((((h.s - prev) % L) + L) % L - 2) < 1e-6, `${id}: stripes are 2 m apart`);
      prev = h.s;
    }
  }
  assert.equal(TM.pitHatch(narrowOnce()).length, 0, "a painted lane has no entry road to hatch");   // .length: the array is the VM realm's
});

// PAINT STANDS CLEAR OF WHAT IT IS PAINTED ON. The entry/exit lines, the
// chevrons and the boxes ride the lane ribbon's own mesh and depth bias, so
// geometry is all that separates them from it — and they were flat planes at
// the ribbon's own lift off one spline sample: on Monza 140 of the 240 box
// vertices sat BELOW the lane (-6.5..+8.4 mm), Bahrain 144 (-8.1..+6.9), Spa
// +-29 mm, the chevrons to -16 mm, and the paint z-fought the tarmac. The
// hatch, in the road's own (unbiased) buffer, stood 5.1 mm over Spa's road.
// Measured against the RIBBON'S AND THE ROAD'S REAL TRIANGLES (never the
// helper that laid the paint), at every vertex and a barycentric grid inside
// every paint triangle. And every paint triangle faces UP: the decal mesh is
// drawn single-sided, and four of the five box quads were wound down —
// culled on all three backends, so only the team's front bar ever showed.
const MIN_PAINT_GAP = 0.010;
function clearance(paint, under, N = 6) {
  let min = Infinity, n = 0, missed = 0, down = 0;
  for (const [a, b, c] of paint) {
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (Math.abs(ny) < 1e-9) continue;            // the chevron head's degenerate half
    if (ny < 0) down++;
    for (let i = 0; i <= N; i++) for (let j = 0; i + j <= N; j++) {
      const u = i / N, v = j / N, w = 1 - u - v;
      const P = [0, 1, 2].map((q) => w * a[q] + u * b[q] + v * c[q]);
      const y = under(P[0], P[2]);
      if (y === null) { missed++; continue; }
      n++;
      if (P[1] - y < min) min = P[1] - y;
    }
  }
  return { min, n, missed, down };
}

test("pit paint stands >= 10 mm clear of the lane (and the hatch of the road), every triangle facing up", () => {
  const TM = ctxOnce().TrackMesh, fresh = () => ({ pos: [], nrm: [], col: [], idx: [] });
  assert.equal(typeof TM.buildPitMarks, "function", "the lane's paint is its own builder, so the ribbon can be measured alone");
  for (const id of ["monza", LEFT, "spa"]) {
    const t = buildOnce(id);
    const lane = TM.buildPitLane(t, fresh()), marks = TM.buildPitMarks(t, fresh());
    const ribbon = surfaceY(trisOf(lane, 0, lane.idx.length - marks.idx.length));
    for (const [what, buf] of [["entry/exit lines + chevrons", marks], ["boxes", TM.buildPitBoxes(t, fresh())]]) {
      const c = clearance(trisOf(buf), ribbon);
      assert.ok(c.n > 100 && c.missed === 0, `${id} ${what}: ${c.n} samples over the ribbon, ${c.missed} off it`);
      assert.ok(c.min >= MIN_PAINT_GAP, `${id} ${what}: ${(c.min * 1000).toFixed(1)} mm over the lane at the lowest (>= 10 mm)`);
      assert.equal(c.down, 0, `${id} ${what}: ${c.down} triangles wound DOWN — culled, the decal mesh is single-sided`);
    }
    const road = TM.buildRoad(t), hatch = TM.buildPitHatch(t, Object.assign(fresh(), { mat: [], trk: [] }));
    const c = clearance(trisOf(hatch), surfaceY(trisOf(road, 0, t.n * 13 * 6)));   // the 13 surface quads per node row
    assert.ok(c.n > 100 && c.missed === 0, `${id} hatch: ${c.n} samples over the road, ${c.missed} off it`);
    assert.ok(c.min >= MIN_PAINT_GAP, `${id} hatch: ${(c.min * 1000).toFixed(1)} mm over the road at the lowest (>= 10 mm)`);
    assert.equal(c.down, 0, `${id} hatch: ${c.down} triangles wound down`);
  }
});

test("pit marks span and center on drivable bands at right, left and bayless tapers", () => {
  const { Tracks: T, TrackMesh: TM, TrackPit: P } = ctxOnce();
  const makeTrack = (id) => {
    const def = T.LIST.find((d) => d.id === id);
    const t = T.buildCenterline(def);
    t.pit = P.build(t, def, T.curvature);
    return t;
  };
  const checkPaint = (t) => {
    const p = t.pit, ds = t.total / t.n;
    const marks = TM.buildPitMarks(t, { pos: [], nrm: [], col: [], idx: [] });
    const weightsAt = (s) => {
      const node = wrap(s, t.total) / ds, k = Math.floor(node), f = node - k, next = (k + 1) % t.n;
      const lerp = (a, b) => a * (1 - f) + b * f;
      const hw = lerp(t.hw[k], t.hw[next]);
      return {
        inner: hw + p.off.fastIn * lerp(p.v[k], p.v[next]),
        fast: hw + p.off.fastOut * lerp(p.w[k], p.w[next]),
        outer: hw + lerp(P.outerAt(p, k), P.outerAt(p, next)),
      };
    };
    const smp = { p: [], t: [], r: [], hw: 0 };
    let vertex = 0, limiterCount = 0, chevronCount = 0, narrowHeads = 0;
    const checkQuad = (start, end, checkRow) => {
      // The emitted strip cuts at longitudinal mesh rings. Match both rows
      // of each quad to those stations and project its real vertices laterally.
      const rows = [start];
      for (let s = (Math.floor(start / ds) + 1) * ds; s < end - 1e-4; s += ds)
        if (s > start + 1e-4) rows.push(s);
      rows.push(end);
      for (let i = 1; i < rows.length; i++) for (const s of [rows[i - 1], rows[i]]) {
        T.sample(t, s, smp);
        const { p: centre, r } = smp;
        const r2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2];
        const lats = [];
        for (let pair = 0; pair < 2; pair++, vertex += 3)
          lats.push(p.side * r.reduce((sum, x, j) => sum + x * (marks.pos[vertex + j] - centre[j]), 0) / r2);
        checkRow(s, lats.sort((a, b) => a - b), weightsAt(s));
      }
    };
    const close = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 0.002,
      `${t.def.id} ${what}: ${actual} m vs ${expected} m`);
    const active = (s, min) => p.w[Math.round(wrap(s, t.total) / ds) % t.n] > min;
    for (const s of [p.sIn, p.sOut]) {
      if (!active(s, 0.5)) continue;
      checkQuad(s - 0.05, s + 0.05, (_s, [lo, hi], { inner, outer }) => {
        close(lo, inner + 0.05, "stripe inner edge");
        close(hi, outer - 0.05, "stripe outer edge");
      });
      limiterCount++;
    }
    for (let d = 10; d < p.entryRoadM - 4; d += 12) {
      const s = wrap(p.sA + d, t.total);
      if (!active(s, 0.25)) continue;
      const checkChevron = (_s, [lo, hi], { inner, fast }) => {
        close((lo + hi) * 0.5, (inner + fast) * 0.5, "fast lane centre");
        assert.ok(lo >= inner - 0.002 && hi <= fast + 0.002, `${t.def.id}: chevron leaves the fast lane`);
      };
      checkQuad(s - 1.2, s + 0.5, checkChevron);
      checkQuad(s + 0.3, s + 1.4, (rowS, [lo, hi], band) => {
        checkChevron(rowS, [lo, hi], band);
        if (Math.abs(rowS - s - 0.3) < 1e-4 && band.fast - band.inner < 1.4) {
          close(hi - lo, band.fast - band.inner, "scaled narrow chevron head");
          narrowHeads++;
        }
      });
      chevronCount++;
    }
    assert.equal(vertex, marks.pos.length, `${t.def.id}: every emitted paint vertex checked`);
    return { limiterCount, chevronCount, narrowHeads };
  };
  for (const [id, side, hasBays] of [["monza", 1, true], ["singapore", -1, true], ["jeddah", -1, false]]) {
    const t = makeTrack(id);
    assert.equal(t.pit.side, side, id);
    assert.equal(t.pit.hasBays, hasBays, id);
    const result = checkPaint(t);
    assert.equal(result.limiterCount, 2, id);
    assert.ok(result.chevronCount > 0, id);
  }
  const sliver = makeTrack("monza");
  sliver.pit = { ...sliver.pit, sA: 0, entryRoadM: 16, off: { ...sliver.pit.off, fastOut: 3.5 } };
  sliver.pit.w.fill(0.26);
  sliver.pit.v.fill(0);
  sliver.pit.b.fill(0);
  assert.deepEqual(checkPaint(sliver), { limiterCount: 0, chevronCount: 1, narrowHeads: 1 });
});

test("the ENTRY road has a drivable floor: no circuit's peel is squeezed into a 30 m road (#5089)", () => {
  // silverstone, suzuka and magny_cours got a 30 m entry road (ROAD_MIN), so
  // the armed AI's line moved 7.35 m sideways in 15 m — ~7 g at the 80 km/h
  // limit. The entry road now has its own floor, as the exit has had.
  const T = tracksOnce(), P = ctxOnce().TrackPit;
  assert.ok(P.ENTRY_ROAD_MIN >= 60 && P.ENTRY_ROAD_MIN <= P.ENTRY_ROAD, `ENTRY_ROAD_MIN ${P.ENTRY_ROAD_MIN}`);
  const short = [];
  for (const def of T.LIST) {
    const p = buildOnce(def.id).pit, L = buildOnce(def.id).total;
    if (!p || p.painted) continue;
    const road = ((p.sIn - p.sA) % L + L) % L;
    if (road < P.ENTRY_ROAD_MIN - 0.01) short.push(`${def.id} ${road.toFixed(0)}`);
  }
  assert.deepEqual(short, [], `entry roads under ${P.ENTRY_ROAD_MIN} m: ${short.join(", ")}`);
  for (const id of ["silverstone", "suzuka", "magny_cours"]) {
    const p = buildOnce(id).pit;
    // The peel's ramp (the road less the wall's fade) keeps the lateral under ~2 g.
    assert.ok(p.entryRoadM - p.grow >= 30, `${id}: peel ramp ${p.entryRoadM - p.grow} m`);
  }
});

// #10472: a PAINTED pit kept nominal edge width on every node of the lap, skipping the fold-clamped shoulder
// stripe (#9731) track-wide; and brands_hatch / mont_tremblant fed ridge() atan2(dx, dz), the angle from +z,
// while ridge() reads its angle from +x (#9486), so their ridges ran mirrored across x = z.
test("a painted pit keeps nominal edge width only inside its own span (#10472)", () => {
  // fuji (#9731) has fold-clamped shoulders outside its pit span.
  const base = ctxOnce().Tracks.LIST.find((d) => d.id === "fuji");
  const t = ctxOnce().Tracks.build(Object.assign({}, base, { pit: { mode: "narrow" } }));
  ctxOnce().trim(0);
  assert.ok(t.pit.painted && t.pit.lenM > 0, "the narrow model is the painted lane");
  const road = ctxOnce().TrackMesh.buildRoad(t);
  const L = t.total, ds = L / t.n;
  let inside = 0, outside = 0, clamped = 0;
  for (let k = 0; k < t.n; k++) {
    const inSpan = ((k * ds - t.pit.sIn) % L + L) % L <= t.pit.lenM;
    for (const v of [2, 11]) {
      const r = trkAt(road, k, v);
      if (inSpan) {
        inside++;
        assert.ok(Math.abs(r.hw - t.hw[k]) < 1e-4, `node ${k} col ${v} in the lane keeps nominal width`);
      } else {
        outside++;
        // edgeW is the (possibly clamped) shoulder offset itself: -offs[2] left, offs[11] right.
        assert.ok(Math.abs(r.hw - Math.abs(r.x)) < 1e-4, `node ${k} col ${v} outside the lane gets edgeW`);
        if (Math.abs(r.hw - t.hw[k]) > 1e-3) clamped++;
      }
    }
  }
  assert.ok(inside > 0 && outside > 0, "both regions sampled");
  assert.ok(clamped > 0, "a clamped shoulder outside the lane carries its clamped width");
});

for (const id of ["brands_hatch", "mont_tremblant"]) {
  test(`${id}: ridge() headings run from +x along the road (#9486, #10472)`, () => {
    const base = ctxOnce().Tracks.LIST.find((d) => d.id === id);
    const orig = ctxOnce().sandbox.TrackScenery[id];
    assert.equal(typeof orig, "function", `${id} scenery is resident`);
    const errs = [];
    let lastT = null;
    const def = Object.assign({}, base, {
      scenery(api, ...rest) {
        const spy = new Proxy(api, {
          get(o, key) {
            const v = o[key];
            if (key === "anchor") return function (...a) { const r = v.apply(this, a); lastT = r.t; return r; };
            if (key !== "ridge") return v;
            return function (x, z, y, ang, ...more) {
              // Angle between the ridge's long axis [cos a, sin a] and the latest anchor's road tangent.
              const sin = Math.abs(Math.cos(ang) * lastT[2] - Math.sin(ang) * lastT[0]) / Math.hypot(lastT[0], lastT[2]);
              errs.push(Math.asin(Math.min(1, sin)) * 180 / Math.PI);
              return v.call(this, x, z, y, ang, ...more);
            };
          },
        });
        return orig.call(this, spy, ...rest);
      },
    });
    ctxOnce().Tracks.build(def);
    ctxOnce().trim(0);
    assert.ok(errs.length > 0, `${id} lays ridges`);
    const worst = Math.max(...errs);
    // The 8-node chord heading leaves a few degrees on bends; the mirrored convention misses by up to 90.
    const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
    assert.ok(worst < 25, `${id}: every ridge runs with the road (worst ${worst.toFixed(1)} deg)`);
    assert.ok(mean < 10, `${id}: ridges follow the road on average (mean ${mean.toFixed(1)} deg)`);
  });
}

// #11011 G347: a window shorter than `lo` + ROW_END floors the pitch at
// BOX_LEN + 1, and the row then ran past the exit line (every synthetic lap
// under ~520 m placed its last box at 134 m through). The pitch is refitted
// so each box keeps its own place inside the window it stands in.
test("a short pit window keeps every box short of the exit line (#11011 G347)", () => {
  const ctx = ctxOnce();
  for (const L of [200, 300, 400, 600]) {
    const n = L / 4;
    const track = { n, total: L, hw: new Float32Array(n).fill(7),
                    px: new Float32Array(n), py: new Float32Array(n), pz: new Float32Array(n) };
    const pit = ctx.TrackPit.build(track, { id: "short-window" }, () => 0);
    assert.ok(pit, `L ${L}: a model`);
    const boxes = pit.row.boxes;
    for (const b of boxes) {
      assert.ok(b.through >= 0 && b.through < pit.lenM, `L ${L}: box ${b.team} at ${b.through} m of a ${pit.lenM} m window`);
      assert.ok(b.k >= 0 && b.k < n, `L ${L}: box node ${b.k}`);
    }
    // The row is refitted, not stacked: every box keeps its own place.
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].through > boxes[i - 1].through, `L ${L}: box ${i} shares a place`);
    assert.ok(pit.row.first + (boxes.length - 1) * pit.row.pitch < pit.lenM, `L ${L}: the row's span fits the window`);
  }
});

// ── The garages' rooms are their own mesh (#14456) ─────────────────────────
// The triangles behind the door planes (~39k a circuit) are drawn only when a view can see into one, so: props +
// rooms are exactly the triangles the props held, and the shadow maps (cached, so not the camera's business) cast
// them from every eye. The draw itself: env-probe-world-draw.test.mjs (this sweep suite must not read game.js).
const player = buildContext({ compact: true });
const buildRooms = (C) => C.Tracks.build(C.Tracks.LIST.find((d) => d.id === "okayama"), {});
const split = buildRooms(player);                 // what a player's build uploads
const whole = buildRooms(buildContext({}));       // the audit harness: one props buffer
const DOOR = split.pitBays.door;

/** Every triangle as its corners' position, normal, colour and material, counted in `into`. */
function triangles(geo, into = new Map(), step = 1) {
  const vert = (v) => [geo.pos.slice(v * 3, v * 3 + 3), geo.nrm.slice(v * 3, v * 3 + 3), geo.col.slice(v * 3, v * 3 + 3)]
    .map((a) => Array.from(a, Math.fround).join()).join("|") + "|" + (geo.mat ? geo.mat[v] : "");
  for (let i = 0; i < geo.idx.length; i += 3) {
    const k = vert(geo.idx[i]) + ";" + vert(geo.idx[i + 1]) + ";" + vert(geo.idx[i + 2]);
    into.set(k, (into.get(k) || 0) + step);
  }
  return into;
}

/** An eye `m` metres out of the middle bay's door (+ = the lane side). */
function eyeAt(m) {
  const i = (DOOR.length / 8 | 0) * 4;
  return [DOOR[i] + DOOR[i + 2] * m, split.py[0] + 3, DOOR[i + 1] + DOOR[i + 3] * m];
}
const EYES = { "far behind the row": eyeAt(-600), "on the lane": eyeAt(8), "near, behind the row": eyeAt(-40) };

test("pit rooms: props + rooms hold exactly the triangles the props held", () => {
  assert.equal(whole.baysGeo, null, "the audit harness keeps one buffer");
  assert.ok(split.baysGeo.idx.length / 3 > 30000, `${split.baysGeo.idx.length / 3} room triangles`);
  assert.equal(split.propsGeo.idx.length + split.baysGeo.idx.length, whole.propsGeo.idx.length);
  const left = triangles(whole.propsGeo);
  triangles(split.propsGeo, left, -1);
  triangles(split.baysGeo, left, -1);
  assert.equal([...left.values()].filter((n) => n !== 0).length, 0, "no triangle lost, added or changed");
});

test("pit rooms: the rooms hold every bay, and nothing in front of its door", () => {
  const g = split.baysGeo, n = DOOR.length / 4, seen = new Array(n).fill(0);
  let front = 0;
  for (let i = 0; i < g.idx.length; i += 3) {
    let best = -1, bd = Infinity, out = 0;
    const v = g.idx[i] * 3;
    for (let b = 0; b < n; b++) {
      const x = g.pos[v] - DOOR[b * 4], z = g.pos[v + 2] - DOOR[b * 4 + 1], nx = DOOR[b * 4 + 2], nz = DOOR[b * 4 + 3];
      const d = Math.abs(x * nz - z * nx);
      if (d < bd) { bd = d; best = b; out = x * nx + z * nz; }
    }
    seen[best]++;
    if (out > 0.01) front++;
  }
  assert.ok(n > 1 && seen.every((t) => t > 1000), `triangles per bay: ${seen}`);
  assert.equal(front, 0);
});

test("pit rooms: the sun, lamp and EXTREME shadow maps cast the rooms with the props from every eye", () => {
  for (const [name, eye] of Object.entries(EYES)) {
    const ctx = createContext({ Math, Float32Array, Float64Array, Int32Array, Array, Object, Number, Infinity, NaN });
    seedLog(ctx);
    runInContext("var PerfGov = { tier: () => 0 }, LightTune = { LT: { shadowRange: 80, carShadow: false, moonShadow: 0, lampShadow: true, shadowStr: 1 } };", ctx);
    for (const f of ["js/core/mat4.js", "js/render/shared/gfx-hi.js", "js/render/shared/shadow-pass.js"])
      runInContext(readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
    const cast = {}, noop = () => {}, on = () => true;
    let map = null;
    const begin = (m) => () => { map = m; cast[m] = cast[m] || []; return true; };
    const gfx = {
      shadowBegin: begin("sun"), shadowEnd: noop, lampShadowBegin: begin("lamp"), lampShadowEnd: noop, lampShadowKeep: on,
      castShadow: noop, castShadowChunked: (m) => cast[map].push(m.tag),
      shadowX: { csmOn: true, lampOn: true, reset: noop, csmSkip: noop,
        csmPass: (i) => { begin("cascade")(); i.cast(0); }, lampPass: (i) => { begin("extra lamp")(); i.castProps([0, 0, 0, 40]); } },
    };
    const G = { gfx, state: "race", player: { team: 0, head: 0, speed: 0 }, camEye: eye, camTgt: [eye[0], eye[1], eye[2] + 9],
      track: { propTop: 20, meshes: { terrain: {}, road: {}, props: { tag: "props" }, bays: { tag: "bays" } } } };
    const sp = ctx.ShadowPass.create(G, { vStd: (v) => v, teamMesh: () => ({}) });
    sp.sunPass({ sunDir: [0.42, 0.85, 0.32], sunColor: [1, 1, 1] }, 0, false);
    sp.lampPass({ sunDir: [0, 1, 0], sunColor: [0.1, 0.1, 0.1], tailCount: 0,
      lights: [eye[0], 10, eye[2], 1, 0.9, 0.7, 40, 0, -1, 0, 0, 0.5, 0, 0, 1] }, 0, false);
    const both = ["props", "bays"];
    assert.deepEqual(cast, { sun: both, cascade: both, lamp: both, "extra lamp": both }, name);
  }
});

// TLX lights the world from one lamp list per 72 m props cell, picked by the cell's box. Without the rooms two okayama
// boxes shrank by up to 4 m and one lost a lamp, in every view (#14567). The first draw decision grows them back.
test("pit rooms: the props' lamp cells keep the boxes they had with the rooms in them", () => {
  const ctx = createContext({ window: {}, localStorage: { getItem: () => null } });
  seedLog(ctx);
  seedTlxUtil(ctx, ctx.localStorage);
  for (const f of ["js/render/shared/frustum.js", "js/render/shared/chunk-bins.js", "js/render/three/tlx-chunked.js",
    "js/track/scenery/pit-bays.js"])
    runInContext(readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const S = ctx.window.TLXShaders;
  const cellsOf = (list) => Array.from(list, (c) => [c.gx, c.gz, ...c.min, ...c.max].join()).sort();
  for (const merge of [1, 3]) {
    const handle = (geo) => S.prepareChunks({ ...geo }, 72, { ...S.chunkPrepareConfig(), merge }, false);
    const want = cellsOf((({ lampCells, chunks }) => lampCells || chunks)(handle(whole.propsGeo)));
    const meshes = { props: handle(split.propsGeo), bays: handle(split.baysGeo) };
    assert.notDeepEqual(cellsOf(meshes.props.lampCells || meshes.props.chunks), want, "the split alone moves a cell");
    for (const eye of [EYES["far behind the row"], EYES["on the lane"]]) {
      ctx.SceneryPitBays.shown({ pitBays: split.pitBays, meshes }, eye);
      assert.deepEqual(cellsOf(meshes.props.lampCells), want, `merge ${merge}`);
      assert.equal(meshes.bays.lampCells.length, 0, "the rooms add no cells of their own");
    }
  }
});

test("pit rooms: Tracks.free releases the rooms on both renderer kinds", () => {
  for (const kind of ["freeChunkedMesh", "freeMesh"]) {
    const freed = [], gfx = { freeMesh: (m) => m && freed.push(m) };
    if (kind === "freeChunkedMesh") gfx.freeChunkedMesh = (m) => freed.push(m);
    const bays = {};
    player.Tracks.free({ meshes: { props: {}, bays } }, gfx);
    assert.equal(freed.filter((m) => m === bays).length, 1, kind);
  }
});
