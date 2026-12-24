/* TrackGraph unit tests — the scenery model library + node graph.
 *
 * Run: node --test tests/unit/track-graph.test.mjs   (also in `npm run test:tooling`)
 *
 * The whole-track parity gate lives in tools/track/graph-parity.cjs (it needs a
 * baseline checkout to diff against). This file pins the contract that gate
 * assumes: that a model is recorded once and replayed faithfully, that replay
 * goes through the caller's GUARDED emitters, and that bake() reconstructs the
 * scene from the graph alone.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

// graph.js and geom.js are bare IIFEs assigning one global each — load them the
// same way tools/track/verify-track.cjs does, so this test exercises the shipped file.
function load() {
  const sandbox = { Math, Array, Object, JSON, Number, Infinity, isFinite, console };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  seedLog(ctx);
  for (const rel of ["js/track/core/geom.js", "js/track/scenery/graph.js", "js/track/scenery/geo-buffers.js", "js/track/scenery/models.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(src, ctx, { filename: absSrc(rel) });
  }
  return ctx;
}

const { TrackGraph, TrackGeom, TrackModels } = load();
// Arrays built inside the VM realm are not reference-equal to host literals, so
// deepEqual against a literal needs the value copied back across the boundary.
const plain = (v) => JSON.parse(JSON.stringify(v));
const RAW = TrackGeom;
const buf = () => ({ pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 });
// Identity placement: origin at world zero, axes the world axes.
const AT = (o) => ({ o, r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] });
// A guarded-emitter stand-in that accepts everything and records what it saw.
// Honours out._dryRun / out._absorbOnly the way tracks.js GUARDED emitters do
// for the S3 prefer-instance path (dry = no write; absorbOnly = no write here
// since this stand-in has no terrain absorb).
function emitter(log) {
  const wrap = (name, fn) => (out, ...args) => {
    if (log) log.push([name, ...args]);
    if (out && (out._dryRun || out._absorbOnly)) return true;
    fn(out, ...args); return true;
  };
  return {
    addBox: wrap("box", RAW.addBox), addPrism: wrap("prism", RAW.addPrism),
    addPyramid: wrap("pyramid", RAW.addPyramid), addCyl: wrap("cyl", RAW.addCyl),
    addCone: wrap("cone", RAW.addCone), addFrustum: wrap("frustum", RAW.addFrustum),
  };
}

test("a model is recorded once and reused by every node placing it", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  let builds = 0;
  const build = (rec) => { builds++; rec.box([0, 1, 0], [2, 2, 2], [1, 1, 1]); };
  for (let i = 0; i < 5; i++) g.instance("hut", AT([i * 10, 0, 0]), build, { kind: "hut" }, emitter(), out);

  assert.equal(builds, 1, "build() must run once per KEY, not once per placement");
  const s = g.stats();
  assert.equal(s.nodes, 5);
  assert.equal(s.models, 1);
  assert.equal(s.reuse, 5);
  assert.equal(s.fusedVerts, s.uniqueVerts * 5);
  // and the soup still got all five
  assert.equal(out.pos.length / 3, 24 * 5);
});

test("nodes carry the placement, so the same model lands in different places", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const build = (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]);
  g.instance("b", AT([10, 0, 0]), build, null, emitter(), out);
  g.instance("b", AT([-4, 2, 7]), build, null, emitter(), out);

  const xs = [], ys = [], zs = [];
  for (let i = 0; i < out.pos.length; i += 3) { xs.push(out.pos[i]); ys.push(out.pos[i + 1]); zs.push(out.pos[i + 2]); }
  assert.equal(Math.min(...xs), -4.5);
  assert.equal(Math.max(...xs), 10.5);
  assert.equal(Math.max(...zs), 7.5);
  assert.deepEqual(plain(g.nodes.map((n) => n.o)), [[10, 0, 0], [-4, 2, 7]]);
});

test("replay goes through the caller's guarded emitters, so suppression still applies", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  // A guard that rejects everything — stands in for a prop over the racing line.
  const rejectAll = {
    addBox: () => false, addPrism: () => false, addPyramid: () => false,
    addCyl: () => false, addCone: () => false, addFrustum: () => false,
  };
  const landed = g.instance("t", AT([0, 0, 0]), (rec) => {
    rec.cyl([0, 0, 0], 1, 3, [1, 1, 1], 6);
    rec.cone([0, 3, 0], 2, 2, [0, 1, 0], 7);
  }, { kind: "tree" }, rejectAll, out);

  assert.equal(landed, 0, "a fully suppressed placement reports zero primitives");
  assert.equal(out.pos.length, 0, "and emits no geometry");
  assert.equal(g.stats().nodes, 0, "a suppressed placement is NOT recorded as a node");
});

test("out._mat is stamped when the model sets it and inherited when it does not", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  out._mat = 9;   // a material left in the register by an earlier emitter
  g.instance("untagged", AT([0, 0, 0]), (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]),
             null, emitter(), out);
  assert.ok(out.mat.every((m) => m === 9), "an untagged model must inherit the live register");

  const out2 = buf();
  out2._mat = 9;
  g.instance("tagged", AT([0, 0, 0]), (rec) => { rec.mat(4); rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]); },
             null, emitter(), out2);
  assert.ok(out2.mat.every((m) => m === 4), "a tagged model stamps its own material");
});

test("per-node scale sizes a shared model without minting a new one", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const build = (rec) => rec.box([0, 1, 0], [2, 2, 2], [1, 1, 1]);
  const place = Object.assign(AT([0, 0, 0]), { s: [1, 3, 1] });
  g.instance("post", place, build, null, emitter(), out);

  let maxY = -Infinity;
  for (let i = 1; i < out.pos.length; i += 3) maxY = Math.max(maxY, out.pos[i]);
  assert.equal(maxY, 6, "local centre y=1 and height 2 scale to centre 3, top 6");
  assert.equal(g.stats().models, 1);
});

test("radial ops take the larger XZ scale so a guard footprint is never under-estimated", () => {
  const g = TrackGraph.create({ raw: RAW });
  const seen = [];
  g.instance("mast", Object.assign(AT([0, 0, 0]), { s: [1, 1, 4] }),
             (rec) => rec.cyl([0, 0, 0], 1, 2, [1, 1, 1], 6), null, emitter(seen), buf());
  const [, , rad] = seen[0];
  assert.equal(rad, 4, "radius follows max(|sx|,|sz|), not sx");
});

test("bake() rebuilds the scene from the graph alone", () => {
  const g = TrackGraph.create({ raw: RAW });
  const live = buf();
  const build = (rec) => { rec.mat(2); rec.box([0, 1, 0], [2, 3, 2], [0.5, 0.5, 0.5]); rec.cyl([1, 0, 0], 0.4, 5, [1, 0, 0], 6); };
  for (let i = 0; i < 3; i++) g.instance("kit", AT([i * 7, 0, i]), build, { kind: "kit" }, emitter(), live);

  const rebuilt = buf();
  g.bake(emitter(), rebuilt);

  assert.equal(rebuilt.pos.length, live.pos.length);
  assert.deepEqual(rebuilt.pos, live.pos, "positions must match the live emission exactly");
  assert.deepEqual(rebuilt.idx, live.idx);
  assert.deepEqual(rebuilt.mat, live.mat);
});

test("the canonical mesh is the model at origin — what an instanced renderer uploads", () => {
  const g = TrackGraph.create({ raw: RAW });
  g.instance("b", AT([100, 0, 100]), (rec) => rec.box([0, 0, 0], [2, 2, 2], [1, 1, 1]),
             null, emitter(), buf());
  const m = g.models.get("b");
  assert.equal(m.verts, 24);
  assert.deepEqual(plain(m.aabb.mn), [-1, -1, -1], "canonical geometry is at the ORIGIN, not the placement");
  assert.deepEqual(plain(m.aabb.mx), [1, 1, 1]);
});

test("stats().byKind separates instanceable emitters from continuous ones", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  // fixed dimensions -> one model serves every placement
  for (let i = 0; i < 4; i++)
    g.instance("post|1", AT([i, 0, 0]), (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]),
               { kind: "post" }, emitter(), out);
  // continuous height -> a model per placement
  for (let i = 0; i < 4; i++) {
    const h = 3 + i * 0.137;
    g.instance(`tree|${h}`, AT([i, 0, 9]), (rec) => rec.cyl([0, 0, 0], 0.5, h, [1, 1, 1], 6),
               { kind: "tree" }, emitter(), out);
  }
  const { byKind } = g.stats();
  assert.equal(byKind.post.models, 1);
  assert.equal(byKind.post.reuse, 4);
  assert.equal(byKind.tree.models, 4);
  assert.equal(byKind.tree.reuse, 1);
});

test("NODE_COLOR takes the tint from the node, so tint-only variants share a model", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const build = (rec) => rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR);
  const tints = [[1, 0, 0], [0, 1, 0], [0.25, 0.5, 0.75]];
  tints.forEach((col, i) => g.instance("pane", Object.assign(AT([i * 3, 0, 0]), { col }),
                                      build, { kind: "pane" }, emitter(), out));

  assert.equal(g.stats().models, 1, "three tints must NOT mint three models");
  assert.equal(g.stats().byKind.pane.reuse, 3);
  // 24 verts per box, each carrying its own node's colour
  tints.forEach((col, i) => {
    const base = i * 24 * 3;
    assert.deepEqual(plain(out.col.slice(base, base + 3)), col);
    assert.deepEqual(plain(out.col.slice(base + 69, base + 72)), col, "…on the last vertex too");
  });
});

test("the canonical mesh bakes NODE_COLOR as white — colour lives on the node", () => {
  const g = TrackGraph.create({ raw: RAW });
  g.instance("pane", Object.assign(AT([0, 0, 0]), { col: [1, 0, 0] }),
             (rec) => rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR), null, emitter(), buf());
  const m = g.models.get("pane");
  assert.ok(m.geo.col.every((c) => c === 1), "the shared model carries no tint of its own");
});

test("a node without a colour falls back to white rather than emitting NaN", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  g.instance("pane", AT([0, 0, 0]),
             (rec) => rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR), null, emitter(), out);
  assert.ok(out.col.every((c) => c === 1));
  assert.ok(out.pos.every(Number.isFinite));
});

// --- batches(): the instanced-draw handoff -------------------------------
// The contract that matters is EQUIVALENCE: transforming a model's canonical
// mesh by its instance matrix must land where replay() put the geometry. If
// that ever drifts, an instanced backend renders a different world from the
// baked one and no parity gate would catch it.
const applyMat4 = (m, i, p) => {
  const b = i * 16;
  return [
    m[b] * p[0] + m[b + 4] * p[1] + m[b + 8] * p[2] + m[b + 12],
    m[b + 1] * p[0] + m[b + 5] * p[1] + m[b + 9] * p[2] + m[b + 13],
    m[b + 2] * p[0] + m[b + 6] * p[1] + m[b + 10] * p[2] + m[b + 14],
  ];
};

test("an instance matrix reproduces exactly what replay() emitted", () => {
  const g = TrackGraph.create({ raw: RAW });
  const live = buf();
  const build = (rec) => { rec.box([0, 1, 0], [2, 3, 2], [0.4, 0.5, 0.6]); };
  // A rotated, translated, non-uniformly scaled basis — nothing axis-aligned.
  const r = [0.6, 0, 0.8], u = [0, 1, 0], t = [-0.8, 0, 0.6];
  const places = [
    { o: [10, 2, -4], r, u, t },
    { o: [-30, 0, 12], r, u, t, s: [1, 2.5, 1] },
  ];
  for (const p of places) g.instance("kit", p, build, { kind: "kit" }, emitter(), live);

  const { batches, bakeOnly } = g.batches();
  assert.equal(bakeOnly.length, 0, "nothing here should be un-instanceable");
  assert.equal(batches.length, 1);
  const [batch] = batches;
  assert.equal(batch.count, 2);

  // Transform the canonical mesh by each instance matrix and compare against
  // the vertices replay() actually wrote, in emission order.
  const canon = batch.geo.pos;
  for (let i = 0; i < batch.count; i++) {
    for (let v = 0; v < canon.length / 3; v++) {
      const p = applyMat4(batch.matrices, i, [canon[v * 3], canon[v * 3 + 1], canon[v * 3 + 2]]);
      const base = (i * canon.length / 3 + v) * 3;
      for (let a = 0; a < 3; a++)
        assert.ok(Math.abs(p[a] - live.pos[base + a]) < 1e-6,
          `instance ${i} vertex ${v} axis ${a}: ${p[a]} vs replayed ${live.pos[base + a]}`);
    }
  }
});

const matDet3 = (m, i = 0) => {
  const b = i * 16;
  const rx = m[b], ry = m[b + 1], rz = m[b + 2];
  const ux = m[b + 4], uy = m[b + 5], uz = m[b + 6];
  const tx = m[b + 8], ty = m[b + 9], tz = m[b + 10];
  return rx * (uy * tz - uz * ty) - ry * (ux * tz - uz * tx) + rz * (ux * ty - uy * tx);
};

test("asymmetric models share a key across both handed frames without moving guarded geometry", () => {
  const g = TrackGraph.create({ raw: RAW });
  const build = (rec) => {
    rec.box([1, 2, 3], [2, 3, 4], [0.5, 0.6, 0.7]);
    rec.cone([-2, 1, -3], 1.3, 4, [0.2, 0.5, 0.3], 7);
  };
  const r = [0.6, 0, 0.8], u = [0, 1, 0];
  const places = [
    { o: [10, 2, -4], r, u, t: [0.8, 0, -0.6] },
    { o: [-30, 0, 12], r, u, t: [-0.8, 0, 0.6] },
  ];
  for (const place of places) {
    const out = buf(); out._preferInstance = true;
    g.instance("asymmetric", place, build, null, emitter(), out);
    assert.equal(out.pos.length, 0, "the runtime draws these through batches");
  }
  const { batches } = g.batches({ instancedOnly: true });
  assert.equal(batches.length, 2, "each handed frame needs its own canonical winding");
  const keys = (values) => {
    const out = [];
    for (let i = 0; i < values.length; i += 3)
      out.push(values.slice(i, i + 3).map((v) => Math.round(v * 1e4)).join(","));
    return out.sort();
  };
  for (const batch of batches) {
    assert.ok(matDet3(batch.matrices) > 0, "backend face culling keeps a positive determinant");
    const place = places.find((p) => p.o[0] === batch.matrices[12]);
    const expected = buf();
    g.replay(g.models.get("asymmetric"), place, emitter(), expected);
    const actual = [], normals = [], m = batch.matrices, geo = batch.geo;
    for (let i = 0; i < geo.pos.length; i += 3) {
      actual.push(...applyMat4(m, 0, geo.pos.slice(i, i + 3)));
      const p = geo.nrm.slice(i, i + 3);
      normals.push(m[0] * p[0] + m[4] * p[1] + m[8] * p[2],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2]);
    }
    assert.deepEqual(keys(actual), keys(expected.pos), "batch vertices occupy exactly the guarded replay sites");
    assert.deepEqual(keys(normals), keys(expected.nrm), "reflected canonical normals retain the replay lighting");
    for (let i = 0; i < geo.idx.length; i += 3) {
      const [a, b, c] = geo.idx.slice(i, i + 3).map((v) => v * 3);
      const ab = actual.slice(b, b + 3).map((v, j) => v - actual[a + j]);
      const ac = actual.slice(c, c + 3).map((v, j) => v - actual[a + j]);
      const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      assert.ok(cross.reduce((sum, v, j) => sum + v * normals[a + j], 0) > 0,
        "triangle winding agrees with its outward normal");
    }
  }
});

test("an instanced UNIT_BOX on a left-handed basis gets a right-handed matrix", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const build = (rec) => rec.box([0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5]);
  // Track frame is left-handed (r×u = -t). Same test addBox uses in geom.js.
  const r = [0.6, 0, 0.8], u = [0, 1, 0], t = [0.8, 0, -0.6];
  const cr = [
    r[1] * u[2] - r[2] * u[1],
    r[2] * u[0] - r[0] * u[2],
    r[0] * u[1] - r[1] * u[0],
  ];
  assert.ok(cr[0] * t[0] + cr[1] * t[1] + cr[2] * t[2] < 0, "fixture must be LH");
  g.instance("unit-box", { o: [10, 2, -4], r, u, t, s: [14, 40, 22] },
             build, { kind: "buildingMass" }, emitter(), out);

  const { batches } = g.batches();
  assert.equal(batches.length, 1);
  const det = matDet3(batches[0].matrices, 0);
  assert.ok(det > 0, `LH UNIT_BOX instance det must be +, got ${det}`);
  // Canonical first triangle is CCW-outward. After the RH restore it must
  // still face away from the instance origin (the box centre).
  const idx = batches[0].geo.idx;
  const pos = batches[0].geo.pos;
  const tri = [0, 1, 2].map((k) => applyMat4(batches[0].matrices, 0, [
    pos[idx[k] * 3], pos[idx[k] * 3 + 1], pos[idx[k] * 3 + 2],
  ]));
  const e1 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]];
  const e2 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
  const nrm = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const mid = [
    (tri[0][0] + tri[1][0] + tri[2][0]) / 3 - 10,
    (tri[0][1] + tri[1][1] + tri[2][1]) / 3 - 2,
    (tri[0][2] + tri[1][2] + tri[2][2]) / 3 + 4,
  ];
  assert.ok(nrm[0] * mid[0] + nrm[1] * mid[1] + nrm[2] * mid[2] > 0,
    "first triangle must face outward from the box centre");
});

test("a right-handed instance matrix is left unchanged", () => {
  const g = TrackGraph.create({ raw: RAW });
  const r = [0.6, 0, 0.8], u = [0, 1, 0], t = [-0.8, 0, 0.6];
  g.instance("unit-box", { o: [0, 0, 0], r, u, t },
             (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]),
             { kind: "buildingMass" }, emitter(), buf());
  const m = g.batches().batches[0].matrices;
  assert.ok(matDet3(m) > 0);
  const col = (c) => [m[c], m[c + 1], m[c + 2]];
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(near(col(0), r), "RH r column must be unchanged");
  assert.ok(near(col(4), u), "RH u column must be unchanged");
  assert.ok(near(col(8), t), "RH t column must be unchanged");
});

test("a partially suppressed placement is NOT instanced", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  // Reject only the second primitive: the placement ships half a model, so the
  // whole-mesh instance would put the dropped half back.
  let seen = 0;
  const half = Object.assign({}, emitter(), {
    addBox: (o, ...a) => { seen++; if (seen === 2) return false; RAW.addBox(o, ...a); return true; },
  });
  g.instance("two", AT([0, 0, 0]), (rec) => {
    rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]);
    rec.box([5, 0, 0], [1, 1, 1], [1, 1, 1]);
  }, { kind: "two" }, half, out);

  const { batches, bakeOnly } = g.batches();
  assert.equal(batches.length, 0, "a partial placement must not become an instance");
  assert.equal(bakeOnly.length, 1, "it must be handed back for baking instead");
});

test("radial geometry under a non-uniform XZ scale is NOT instanced", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const mast = (rec) => rec.cyl([0, 0, 0], 1, 4, [1, 1, 1], 6);
  // sx !== sz: replay makes this round via max(|sx|,|sz|); an instance matrix
  // would make it elliptical, so the two paths would disagree.
  g.instance("mast", Object.assign(AT([0, 0, 0]), { s: [1, 1, 3] }), mast, { kind: "m" }, emitter(), out);
  // sx === sz is fine — uniform in the round plane.
  g.instance("mast", Object.assign(AT([9, 0, 0]), { s: [2, 5, 2] }), mast, { kind: "m" }, emitter(), out);

  const { batches, bakeOnly } = g.batches();
  assert.equal(bakeOnly.length, 1, "the elliptical case must fall back to baking");
  assert.equal(batches.length, 1);
  assert.equal(batches[0].count, 1, "only the uniformly-scaled placement instances");
});

test("per-instance colours ride the batch, and only when the model needs them", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const tints = [[1, 0, 0], [0, 0.5, 1]];
  tints.forEach((col, i) => g.instance("pane", Object.assign(AT([i * 4, 0, 0]), { col }),
    (rec) => rec.box([0, 0, 0], [1, 1, 1], TrackGraph.NODE_COLOR), null, emitter(), out));
  g.instance("solid", AT([0, 0, 9]), (rec) => rec.box([0, 0, 0], [1, 1, 1], [0.2, 0.2, 0.2]),
    null, emitter(), out);

  const { batches } = g.batches();
  const pane = batches.find((b) => b.model === "pane");
  const solid = batches.find((b) => b.model === "solid");
  assert.deepEqual(Array.from(pane.colors), [1, 0, 0, 0, 0.5, 1]);
  assert.equal(solid.colors, null, "a model with its own colours needs no per-instance array");
});

test("batch order is deterministic", () => {
  const mk = () => {
    const g = TrackGraph.create({ raw: RAW });
    const out = buf();
    for (const key of ["zebra", "alpha", "mid"])
      g.instance(key, AT([0, 0, 0]), (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]),
        null, emitter(), out);
    return g.batches().batches.map((b) => b.model);
  };
  assert.deepEqual(plain(mk()), plain(mk()));
  assert.deepEqual(plain(mk()), ["alpha", "mid", "zebra"]);
});

// #6547 step 5. A kind with no ctx.lod list is one batch and grows no `band`
// field (every circuit today). A list of two bands is two batches of the same
// placements, ordered by band name after the model.
test("a declared lod kind groups one model into one batch per band", () => {
  const box = (rec) => rec.box([0, 0.5, 0], [1, 1, 1], [1, 1, 1]);
  const place = (g) => {
    g.instance("pine", AT([0, 0, 0]), box, { kind: "tree", lod: "pine" }, emitter(), buf());
    g.instance("pine", AT([8, 0, 0]), box, { kind: "tree", lod: "pine" }, emitter(), buf());
  };
  const undeclared = TrackGraph.create({ raw: RAW });
  place(undeclared);
  const one = undeclared.batches();
  assert.equal(one.bakeOnly.length, 0);
  assert.equal(one.batches.length, 1);
  assert.equal(one.batches[0].count, 2);
  assert.equal("band" in one.batches[0], false);

  const g = TrackGraph.create({ raw: RAW, lod: { pine: ["near", "far"] } });
  place(g);
  const { batches, bakeOnly } = g.batches();
  assert.equal(bakeOnly.length, 0);
  assert.equal(batches.length, 2);
  assert.deepEqual(plain(batches.map((b) => [b.model, b.band, b.count])), [["pine", "far", 2], ["pine", "near", 2]]);
  assert.equal(batches[0].matrices[12], 0);
  assert.equal(batches[0].matrices[28], 8);
  assert.equal(batches[1].matrices[12], batches[0].matrices[12]);
  assert.equal(batches[1].matrices[28], batches[0].matrices[28]);
});

// S3 skip-fuse: when out._preferInstance is set, full nodes leave no soup verts
// (the GPU batch draws them). bakeOnly / partials still fuse.
test("_preferInstance skips fuse for full instancable nodes", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  out._preferInstance = true;
  const emit = emitter();
  // Two full placements of the same box model — should skip fuse entirely.
  g.instance("box", AT([0, 0, 0]), (rec) => rec.box([0, 0.5, 0], [1, 1, 1], [1, 1, 1]),
    { kind: "box" }, emit, out);
  g.instance("box", AT([4, 0, 0]), (rec) => rec.box([0, 0.5, 0], [1, 1, 1], [1, 1, 1]),
    { kind: "box" }, emit, out);
  assert.equal(out.pos.length, 0, "full nodes must not write the props soup");
  const { batches, bakeOnly } = g.batches();
  assert.equal(bakeOnly.length, 0);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].count, 2);
});

// batches() plain is a CAPABILITY report — every test above depends on that, and
// so does tools/track/graph-parity.cjs. A caller that UPLOADS it needs the
// narrower set, or a placement already fused into some other buffer ships twice.
// scenery/city.js is that caller's problem case: unlit window panes go to
// `glassBuf`, which never carries _preferInstance, so their triangles are in the
// glass mesh AND came back as an instanced unit-box batch (56,048 instances /
// 1.35 M verts roster-wide; on ten circuits the duplicate is the whole glass
// mesh vertex for vertex).
test("batches({instancedOnly}) drops placements whose triangles were already fused", () => {
  const g = TrackGraph.create({ raw: RAW });
  const props = buf(), glass = buf();
  props._preferInstance = true;                 // the default props soup
  const box = (rec) => rec.box([0, 0.5, 0], [1, 1, 1], [1, 1, 1]);
  const emit = emitter();
  g.instance("box", AT([0, 0, 0]), box, { kind: "box" }, emit, props);
  g.instance("box", AT([4, 0, 0]), box, { kind: "box" }, emit, props);
  // Same model, routed to a SECOND buffer that never opts into instancing:
  // replay() writes its triangles there, so an instanced draw would duplicate.
  g.instance("box", AT([8, 0, 0]), box, { kind: "box" }, emit, glass);
  assert.equal(props.pos.length, 0, "the instanced pair leaves no soup verts");
  assert.ok(glass.pos.length > 0, "the fused placement DID write its own buffer");

  const plainB = g.batches();
  assert.equal(plainB.batches[0].count, 3, "plain batches() still reports all three");

  const narrow = g.batches({ instancedOnly: true });
  assert.equal(narrow.batches.length, 1);
  assert.equal(narrow.batches[0].count, 2, "only the placements whose triangles were withheld");
  assert.equal(narrow.bakeOnly.length, 0,
    "a fused placement is not bakeOnly either — it is already in a buffer");
});

test("a malformed placement is dropped, not emitted as NaN geometry", () => {
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const landed = g.instance("x", { o: [NaN, 0, 0], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] },
                            (rec) => rec.box([0, 0, 0], [1, 1, 1], [1, 1, 1]), null, emitter(), out);
  assert.equal(landed, 0);
  assert.equal(out.pos.length, 0);
  assert.equal(g.stats().dropped, 1);
});

// ── wind-sway weight (2026-10-01) ────────────────────────────────────────────
// A FOLIAGE vertex may carry a per-vertex height weight in its id's FRACTION
// (TrackGeom.swayMatAt / rec.mat(id, [y0, y1])); the lit vertex shaders read
// fract(mat) / SWAY_FRAC. Three things must hold or trees break silently: the
// weight stays below the 0.5 the fragment side rounds at, the recorder's replay
// and canonical bake stamp the SAME weights (graph parity), and the callback
// never outlives its emitter (the track record is structured-cloned by the
// build worker).
test("swayMatAt: weight 0 at the crown foot, 1 at the tip, never past SWAY_FRAC", () => {
  const F = TrackGeom.SWAY_FRAC;
  assert.ok(F > 0 && F < 0.5, `SWAY_FRAC ${F} must stay below the 0.5 rounding threshold`);
  const out = buf();
  out._mat = 6;
  out._matAt = TrackGeom.swayMatAt(6, [3, 1, -2], [0, 1, 0], 2, 10);
  RAW.addCone(out, [3, 3, -2], 1.5, 8, [0, 1, 0], 6);      // rim at height 2 (w 0), apex at 10 (w 1)
  let saw0 = false, saw1 = false;
  for (let i = 0; i < out.mat.length; i++) {
    const m = out.mat[i], y = out.pos[i * 3 + 1] - 1;
    assert.equal(Math.round(m), 6, "still FOLIAGE after rounding");
    const w = (m - 6) / F, want = Math.min(1, Math.max(0, (y - 2) / 8));
    assert.ok(Math.abs(w - want) < 1e-9, `vertex at height ${y}: weight ${w} != ${want}`);
    if (want === 0) saw0 = true; if (want === 1) saw1 = true;
  }
  assert.ok(saw0 && saw1, "the cone spans both ends of the ramp");
  out._matAt = null;
  RAW.addBox(out, [0, 0, 0], [1, 1, 1], [1, 1, 1]);
  assert.ok(out.mat.slice(-24).every((m) => m === 6), "without the callback the register id is stamped exactly");
});

test("rec.mat(id, [y0, y1]) stamps the same sway weights on replay and on the canonical bake", () => {
  assert.equal(TrackGraph.SWAY_FRAC, TrackGeom.SWAY_FRAC, "graph.js mirrors geom.js's constant");
  const g = TrackGraph.create({ raw: RAW });
  const build = (rec) => {
    rec.mat(5);
    rec.cyl([0, 0, 0], 0.3, 4, [1, 1, 1], 6);
    rec.mat(6, [4, 12]);
    rec.cone([0, 4, 0], 2, 8, [0, 1, 0], 7);
  };
  const out = buf();
  const place = Object.assign(AT([10, 5, -3]), { s: [1, 2, 1] });   // up-scale 2: the ramp is 8..24 m
  g.instance("pine", place, build, null, RAW, out);
  const F = TrackGeom.SWAY_FRAC;
  let leaves = 0;
  for (let i = 0; i < out.mat.length; i++) {
    const m = out.mat[i], y = out.pos[i * 3 + 1] - 5;
    if (Math.round(m) === 5) { assert.equal(m, 5, "WOOD carries no weight"); continue; }
    assert.equal(Math.round(m), 6);
    leaves++;
    const want = Math.min(1, Math.max(0, (y - 8) / 16));
    assert.ok(Math.abs((m - 6) / F - want) < 1e-9, `replayed vertex at ${y}: ${(m - 6) / F} != ${want}`);
  }
  assert.ok(leaves > 0, "the crown emitted");
  assert.equal(out._matAt, null, "the callback is cleared after replay (the record must structured-clone)");
  assert.equal(out._mat, 6, "out._mat itself is still the register (CPU audits read it)");

  const geo = g.models.get("pine").geo;   // canonical bake, unscaled: ramp 4..12
  let cn = 0;
  for (let i = 0; i < geo.mat.length; i++) {
    const m = geo.mat[i], y = geo.pos[i * 3 + 1];
    if (Math.round(m) !== 6) continue;
    cn++;
    const want = Math.min(1, Math.max(0, (y - 4) / 8));
    assert.ok(Math.abs((m - 6) / F - want) < 1e-9, `canonical vertex at ${y}: ${(m - 6) / F} != ${want}`);
  }
  assert.equal(cn, leaves, "bake and replay emit the same crown");
  assert.equal(geo._matAt, null);
});

test("the lit vertex shaders decode the weight with the same SWAY_FRAC", () => {
  const F = String(TrackGeom.SWAY_FRAC);
  for (const rel of ["js/render/glx/shaders/glsl-lit.js", "js/render/three/tsl-lit.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(src.includes(`/ ${F}`) || src.includes(`div(${F})`), `${rel} divides the fraction by ${F}`);
  }
});

// ── crown rounding (2026-10-01) ──────────────────────────────────────────────
// Flat per-face normals light a cone-stack crown as a faceted lantern.
// TrackGeom.roundNormals blends the normals emitted since v0 toward the radial
// direction from the crown axis; swayOff() runs it on inline crowns and the
// graph runs it for a swaying op on replay AND on the canonical bake, so an
// instanced pine and a baked one shade the same.
test("roundNormals: unit normals, pulled toward the axis-radial, nothing else touched", () => {
  const out = buf();
  out._mat = 6;
  RAW.addCone(out, [3, 3, -2], 1.5, 8, [0, 1, 0], 7);
  const before = { pos: out.pos.slice(), nrm: out.nrm.slice(), col: out.col.slice(), idx: out.idx.slice(), mat: out.mat.slice() };
  TrackGeom.roundNormals(out, 0, [3, 1, -2], [0, 1, 0]);
  assert.deepEqual(out.pos, before.pos); assert.deepEqual(out.col, before.col);
  assert.deepEqual(out.idx, before.idx); assert.deepEqual(out.mat, before.mat);
  let moved = 0;
  for (let i = 0; i < out.nrm.length / 3; i++) {
    const nx = out.nrm[i * 3], ny = out.nrm[i * 3 + 1], nz = out.nrm[i * 3 + 2];
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-6, `vertex ${i}: normal not unit`);
    const rx = out.pos[i * 3] - 3, rz = out.pos[i * 3 + 2] + 2, rl = Math.hypot(rx, rz);
    if (rl < 1e-4) continue;   // the apex sits on the axis and keeps its face normal
    const b = before.nrm, dotB = (b[i * 3] * rx + b[i * 3 + 2] * rz) / rl, dotA = (nx * rx + nz * rz) / rl;
    assert.ok(dotA >= dotB - 1e-9, `vertex ${i}: the normal moved AWAY from the radial`);
    if (dotA > dotB + 1e-6) moved++;
  }
  assert.ok(moved > 0, "no normal moved — the blend is a no-op");
  assert.ok(TrackGeom.ROUND_K > 0 && TrackGeom.ROUND_K < 1, "ROUND_K is a blend, not a replacement");
});

test("a swaying op's crown is rounded identically on replay and on the canonical bake", () => {
  const g = TrackGraph.create({ raw: RAW });
  const build = (rec) => {
    rec.mat(5);
    rec.cyl([0, 0, 0], 0.3, 4, [1, 1, 1], 6);
    rec.mat(6, [4, 12]);
    rec.cone([0, 4, 0], 2, 8, [0, 1, 0], 7);
  };
  const out = buf();
  const place = AT([10, 5, -3]);
  g.instance("pine-round", place, build, null, RAW, out);
  // replay: the trunk (WOOD) keeps flat normals, the crown is radial-blended
  const plain = buf();
  plain._mat = 6; RAW.addCone(plain, [10, 9, -3], 2, 8, [0, 1, 0], 7);
  const crownStart = out.mat.findIndex((m) => Math.round(m) === 6), cn = plain.nrm.length / 3;
  assert.ok(crownStart > 0, "the crown follows the trunk");
  let differ = 0;
  for (let i = 0; i < cn; i++) {
    const o = (crownStart + i) * 3;
    assert.ok(Math.abs(Math.hypot(out.nrm[o], out.nrm[o + 1], out.nrm[o + 2]) - 1) < 1e-6);
    if (Math.abs(out.nrm[o] - plain.nrm[i * 3]) > 1e-6 || Math.abs(out.nrm[o + 2] - plain.nrm[i * 3 + 2]) > 1e-6) differ++;
  }
  assert.ok(differ > cn / 2, `only ${differ}/${cn} crown normals differ from a flat cone — replay did not round`);
  for (let i = 0; i < crownStart; i++) {
    const o = i * 3;
    assert.ok(Math.abs(Math.hypot(out.nrm[o], out.nrm[o + 1], out.nrm[o + 2]) - 1) < 1e-6, "trunk normals stay unit");
  }
  // bake: the canonical model's crown normals equal the replayed ones (place is a pure translation)
  const model = g.models.get("pine-round");
  assert.ok(model && model.geo, "the canonical bake exists");
  for (let i = 0; i < model.geo.nrm.length; i++)
    assert.ok(Math.abs(model.geo.nrm[i] - out.nrm[i]) < 1e-6, `bake/replay normal ${i} differ: ${model.geo.nrm[i]} vs ${out.nrm[i]}`);
});

// #2178: a whole-or-nothing model (a pine, or meta.whole — the lobed tree) that
// passed its dry run already holds every verdict, so the road guard runs once
// per op, not twice. The emitter below mirrors build-props' guarded protocol
// (_recVerdicts / _replayVerdicts / _dryRun / _absorbOnly) and counts guard calls.
function guardedCounter(reject = () => false) {
  const n = { guard: 0 };
  const wrap = (name) => (o, ...args) => {
    const tv = o._replayVerdicts;
    if (tv) { if (tv[o._vIdx++] !== 1) return false; }
    else {
      n.guard++;
      if (reject(name, args)) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; return false; }
      if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
      if (o._dryRun) return true;
    }
    if (o._absorbOnly) return true;
    RAW[name](o, ...args); return true;
  };
  const emit = {};
  for (const name of ["addBox", "addCyl", "addCone", "addFrustum", "addPrism", "addPyramid"]) emit[name] = wrap(name);
  return { emit, n };
}
const pineBuild = (rec) => {
  rec.cyl([0, 0, 0], 0.3, 4, [1, 1, 1], 6);
  rec.cone([0, 3, 0], 2, 4, [0, 1, 0], 7);
  rec.frustum([0, 6, 0], 1.5, 0.5, 3, [0, 1, 0], 7);
};

test("a passing whole model pays one road-guard pass, not two (#2178)", () => {
  for (const prefer of [true, false]) for (const meta of [{ kind: "pine" }, { kind: "tree", whole: true }]) {
    const g = TrackGraph.create({ raw: RAW });
    const { emit, n } = guardedCounter();
    const out = buf(); out._preferInstance = prefer;
    const landed = g.instance("w", AT([0, 0, 0]), pineBuild, meta, emit, out);
    const ops = g.models.get("w").ops.length;
    assert.equal(landed, ops);
    assert.equal(n.guard, ops, `prefer=${prefer} ${meta.kind}: guard calls`);
    // Same buffers as a plain (non-whole) instance that guards on its own.
    const g2 = TrackGraph.create({ raw: RAW });
    const ref = guardedCounter();
    const out2 = buf(); out2._preferInstance = prefer;
    g2.instance("w", AT([0, 0, 0]), pineBuild, { kind: "plain" }, ref.emit, out2);
    assert.deepEqual(plain(out.pos), plain(out2.pos));
    assert.deepEqual(plain(out.idx), plain(out2.idx));
    assert.deepEqual(plain(g.batches()), plain(g2.batches()));
  }
});

test("a whole model with one culled op plants nothing (#2178)", () => {
  for (const prefer of [true, false]) {
    const g = TrackGraph.create({ raw: RAW });
    const { emit } = guardedCounter((name) => name === "addCone");
    const out = buf(); out._preferInstance = prefer;
    assert.equal(g.instance("w", AT([0, 0, 0]), pineBuild, { kind: "tree", whole: true }, emit, out), 0);
    assert.equal(out.pos.length, 0);
    assert.equal(g.stats().nodes, 0);
    assert.equal(g.stats().dropped, 1);
  }
});

test("stats().matInherit counts nodes whose inline replay inherited a non-zero out._mat", () => {
  // The instanced canonical mesh bakes an unstamped op as mat 0; inline it takes
  // the register. graph-parity.cjs fails a circuit with any such node.
  const g = TrackGraph.create({ raw: RAW });
  const out = buf();
  const place = { o: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] };
  const bare = (rec) => rec.box([0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5]);
  const stamped = (rec) => { rec.mat(3); bare(rec); };
  out._mat = 0;
  g.instance("bare", place, bare, { kind: "a" }, emitter(), out);       // register 0: agrees
  assert.equal(g.stats().matInherit.nodes, 0);
  out._mat = 2;
  g.instance("bare", place, bare, { kind: "a" }, emitter(), out);       // inherits 2: mismatch
  g.instance("stamped", place, stamped, { kind: "b" }, emitter(), out); // stamps 3: agrees
  const mi = plain(g.stats().matInherit);
  assert.equal(mi.nodes, 1);
  assert.deepEqual(mi.byModel, { bare: 1 });
});

test("visor world obstruction uses exact rotated solid boxes and finite source segments", () => {
  const records=[], b=buf(), c=Math.SQRT1_2;
  TrackGeom.lightBox(records,b,[0,2,10],[8,4,1],[[c,0,c],[0,1,0],[-c,0,c]]);
  const track={_lightOccluders:TrackGeom.lightIndex(records)};
  assert.equal(TrackGeom.lightBlocked(track,[0,2,0],0,0,1,Infinity),true);
  assert.equal(TrackGeom.lightBlocked(track,[0,2,0],0,0,5,1),false,"lamp before wall remains visible");
  assert.equal(TrackGeom.lightBlocked(track,[0,2,0],0,0,20,1),true);
  assert.equal(TrackGeom.lightBlocked(track,[3,2,7],0,0,-1,Infinity),false,"empty corner of rotated AABB remains sky");
  assert.equal(TrackGeom.lightBlocked(track,[0,10,10],0,-1,0,Infinity),true,"vertical rays query the containing cell");
  assert.equal(TrackGeom.lightBlocked(track,[0,10,10],0,1,0,Infinity),false);
  assert.equal(TrackGeom.lightBlocked(null,[0,0,0],0,0,1,Infinity),false);
  const transfer=structuredClone(track);
  assert.equal(TrackGeom.lightBlocked(transfer,[0,2,0],0,0,20,1),true,"worker-transfer data keeps the same index");
});

test("visor world index skips glass, vegetation, cloth, tiny decoration and dry-run guard probes", () => {
  const records=[];
  for(const mat of [TrackGeom.MAT.GLASS,TrackGeom.MAT.FOLIAGE,TrackGeom.MAT.FLAG,TrackGeom.MAT.FABRIC])
    TrackGeom.lightBox(records,{_mat:mat},[0,2,10],[8,4,1]);
  TrackGeom.lightBox(records,{_dryRun:true},[0,2,10],[8,4,1]);
  TrackGeom.lightBox(records,{},[0,2,10],[0.2,0.2,0.2]);
  assert.equal(records.length,0);
  TrackGeom.lightBox(records,{_mat:TrackGeom.MAT.ROOF},[0,4,10],[8,0.2,8]);
  assert.equal(TrackGeom.lightBlocked({_lightOccluders:TrackGeom.lightIndex(records)},[0,2,10],0,1,0,Infinity),true);
});

test("visor world spatial queries do not visit distant architecture or duplicate spanning boxes", () => {
  const records=[];
  for(let i=0;i<1000;i++)TrackGeom.lightBox(records,{},[200+i*10,3,10],[4,6,4]);
  TrackGeom.lightBox(records,{},[0,3,100],[4,6,150]);
  const index=TrackGeom.lightIndex(records), track={_lightOccluders:index};
  assert.equal(TrackGeom.lightBlocked(track,[0,3,0],0,0,1,200),true);
  assert.equal(index.tests,1,"only the crossed cell's actual blocker is tested");
  assert.equal(TrackGeom.lightBlocked(track,[0,8,0],0,0,1,200),false);
  assert.equal(index.tests,1,"vertical broad bounds reject above-roof rays");
});

test("published world blockers match fused and instanced boxes without prism hulls or rejected stages", async () => {
  const { createRequire } = await import("node:module");
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const summaries=[];
  for(const instancing of [false,true]){
    const Tracks=buildContext(undefined,{instancing}), def={...Tracks.LIST.find(d=>d.id==='monaco')};
    def.scenery=api=>{
      const emit={addBox:api.addBox,addPrism:api.addPrism,addPyramid:api.addPyramid};
      api.out._preferInstance=instancing;
      for(const [i,kind] of ['box','prism','pyramid'].entries())
        api.track.graph.instance('visor-'+kind,AT([10000+i*20,20,10000]),rec=>rec[kind]([0,0,0],[8,8,8],[.3,.3,.3]),{},emit,api.out);
      api.out._preferInstance=false;
      for(const [i,accept] of [[3,false],[4,true]]){
        const center=[10000+i*20,20,10000];
        api.modelGroup('visor-stage-'+i,{center,size:[8,8,8]},stage=>{api.addBox(stage,center,[8,8,8],[.3,.3,.3]);return accept;});
      }
    };
    const track=Tracks.build(def), geom=Tracks._vmContext.TrackGeom, index=track._lightOccluders;
    for(const i of [0,1,2,3,4]){
      const blocked=geom.lightBlocked(track,[10000+i*20,23,9980],0,0,1,40);
      assert.equal(blocked,i===0||i===4,`${instancing?'instanced':'fused'} primitive ${i}: only published exact boxes block`);
    }
    const selected=[];for(let n=0;n<index.boxes.length;n+=18)if(index.boxes[n]>9000)selected.push(Array.from(index.boxes.slice(n,n+18)));
    assert.equal(selected.length,2,"only the emitted box and accepted staged box were retained");
    summaries.push(selected);
  }
  assert.deepEqual(summaries[0],summaries[1]);
});

test("visor tree surfaces block crowns but preserve sky gaps and finite light segments", () => {
  const records = [], foliage = { _mat: TrackGeom.MAT.FOLIAGE };
  TrackModels.lightPrimitive(records, foliage, "cone", [[0, 2, 10], 3, 6, [.2, .4, .1], 7]);
  const track = { _lightOccluders: TrackGeom.lightIndex(records) };
  const hit = (eye, dx, dy, dz, max = Infinity) => TrackGeom.lightBlocked(track, eye, dx, dy, dz, max);
  assert.equal(hit([0, 4, 0], 0, 0, 1), true, "opaque crown hides the source");
  assert.equal(hit([2.5, 7, 0], 0, 0, 1), false, "empty corner inside crown bounds remains sky");
  assert.equal(hit([0, 1, 0], 0, 0, 1), false, "gap below the crown stays open");
  assert.equal(hit([0, 4, 0], 0, 0, 5, 1), false, "a lamp before the tree stays visible");
  assert.equal(hit([0, 4, 0], 0, 0, 20, 1), true, "a lamp behind the tree is blocked");
  assert.equal(TrackGeom.lightBlocked(structuredClone(track), [0, 4, 0], 0, 0, 1, Infinity), true);
  const ignored = [];
  TrackModels.lightPrimitive(ignored, { ...foliage, _dryRun: true }, "cone", [[0, 2, 10], 3, 6, [.2, .4, .1], 7]);
  assert.equal(ignored.length, 0, "rejected placement probes retain no silhouette");
});

test("tree blocker publication agrees for fused, instanced and staged crowns", async () => {
  const { createRequire } = await import("node:module");
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const summaries = [];
  for (const instancing of [false, true]) {
    const Tracks = buildContext(undefined, { instancing });
    const def = { ...Tracks.LIST.find(d => d.id === "monaco") };
    def.scenery = api => {
      api.out._preferInstance = instancing;
      const emit = { addCone: api.addCone };
      api.track.graph.instance("visor-crown", AT([10000, 20, 10000]), rec => {
        rec.mat(TrackGeom.MAT.FOLIAGE, [0, 6]);
        rec.cone([0, 0, 0], 3, 6, [.2, .4, .1], 7);
      }, {}, emit, api.out);
      api.out._preferInstance = false;
      for (const [i, accept] of [[1, false], [2, true]]) {
        const center = [10000 + i * 20, 23, 10000];
        api.modelGroup("visor-tree-stage-" + i, { center, size: [6, 6, 6] }, stage => {
          stage._mat = TrackGeom.MAT.FOLIAGE;
          api.addCone(stage, [center[0], 20, center[2]], 3, 6, [.2, .4, .1], 7);
          return accept;
        });
      }
    };
    const track = Tracks.build(def), geom = Tracks._vmContext.TrackGeom;
    for (const i of [0, 1, 2]) {
      assert.equal(geom.lightBlocked(track, [10000 + i * 20, 22, 9980], 0, 0, 1, 40), i !== 1,
        `${instancing ? "instanced" : "fused"} crown ${i}: only accepted surfaces block`);
    }
    const data = track._lightOccluders.boxes, selected = [];
    for (let n = 0; n < data.length; n += 18) if (data[n] > 9000) selected.push(Array.from(data.slice(n, n + 18)));
    summaries.push(selected);
  }
  assert.deepEqual(summaries[0], summaries[1]);
});


test("dense forests build across multiple steps and keep distant triangles out of a local visor ray", () => {
  const records = [], foliage = { _mat: TrackGeom.MAT.FOLIAGE };
  for (let i = 0; i < 1000; i++)
    TrackModels.lightPrimitive(records, foliage, "cone", [[500 + i * 10, 2, 100], 3, 6, [.2, .4, .1], 7]);
  TrackModels.lightPrimitive(records, foliage, "cone", [[0, 2, 10], 3, 6, [.2, .4, .1], 7]);
  const steps = TrackGeom.lightIndexSteps(records);
  let yields = 0, result = steps.next();
  while (!result.done) {
    yields++;
    result = steps.next();
  }
  assert.ok(yields > 1, "a dense index yields before all records are published");
  const index = result.value;
  assert.equal(index.boxes.length, records.length);
  assert.equal(TrackGeom.lightBlocked({ _lightOccluders: index }, [0, 4, 0], 0, 0, 1, Infinity), true);
  assert.ok(index.tests <= 7, "only the local crown's triangles enter the narrow phase");
});


test("baked tree blockers use the rendered mesh placement transform", () => {
  const mesh = buf();
  TrackGeom.addCone(mesh, [2, 0, 0], 2, 6, [.2, .4, .1], 7);
  const records = [];
  TrackModels.lightMesh(records, mesh, { x: 10, y: 3, z: 20, rotY: Math.PI / 2, scale: 2 });
  const track = { _lightOccluders: TrackGeom.lightIndex(records) };
  assert.equal(TrackGeom.lightBlocked(track, [10, 5, 0], 0, 0, 1, Infinity), true);
  assert.equal(TrackGeom.lightBlocked(track, [13.5, 14, 0], 0, 0, 1, Infinity), false, "transformed crown corner remains transparent");
});

// #7385 S4: every backend multiplies each instanced vertex by the instance
// colour (tsl-lit.js albedoIn = color * instanceTint, glsl-lit.js vCol = aCol *
// aInstCol, the WGX lit chunk the same), so this is the colour a GPU draws.
// For a model that mixes fixed-colour and NODE_COLOR ops it must equal what
// replay() fuses: the fixed parts keep their own colour, only NODE_COLOR ops
// take the placement's.
const instancedVerts = (batches) => {
  const out = [];
  for (const b of batches) for (let i = 0; i < b.count; i++) {
    const tint = b.colors ? [b.colors[i * 3], b.colors[i * 3 + 1], b.colors[i * 3 + 2]] : [1, 1, 1];
    for (let v = 0; v < b.geo.pos.length / 3; v++) {
      const p = applyMat4(b.matrices, i, [b.geo.pos[v * 3], b.geo.pos[v * 3 + 1], b.geo.pos[v * 3 + 2]]);
      out.push([...p, b.geo.col[v * 3] * tint[0], b.geo.col[v * 3 + 1] * tint[1], b.geo.col[v * 3 + 2] * tint[2]]);
    }
  }
  return out;
};
const fusedVerts = (buf) => {
  const out = [];
  for (let v = 0; v < buf.pos.length / 3; v++)
    out.push([buf.pos[v * 3], buf.pos[v * 3 + 1], buf.pos[v * 3 + 2], buf.col[v * 3], buf.col[v * 3 + 1], buf.col[v * 3 + 2]]);
  return out;
};
const vertKeys = (vs) => vs.map((v) => v.map((x) => Math.round(x * 1e4)).join(",")).sort();

test("a mixed-colour model draws its fixed parts untinted when instanced, exactly as fused (#7385 S4)", () => {
  const TRUNK = [0.30, 0.22, 0.13];
  const pine = (rec) => {
    rec.cyl([0, 0, 0], 0.6, 5, TRUNK, 6);
    rec.cone([0, 4, 0], 2.5, 4, TrackGraph.NODE_COLOR, 7);
  };
  const pineB = (rec) => {               // another variant, same trunk op
    rec.cyl([0, 0, 0], 0.6, 5, TRUNK, 6);
    rec.cone([0.5, 4.5, 0], 2.0, 3, TrackGraph.NODE_COLOR, 7);
  };
  const g = TrackGraph.create({ raw: RAW });
  const fused = buf();
  const r = [0.6, 0, 0.8], u = [0, 1, 0], t = [-0.8, 0, 0.6];
  const places = [
    ["pineA", pine, { o: [10, 0, 4], r, u, t, s: [1.2, 1.2, 1.2], col: [0.08, 0.26, 0.12] }],
    ["pineA", pine, { o: [-6, 1, 9], r, u, t: [0.8, 0, -0.6], col: [0.15, 0.30, 0.10] }],   // the other handedness
    ["pineB", pineB, { o: [3, 0, -12], r, u, t, col: [0.10, 0.20, 0.10] }],
  ];
  for (const [key, build, p] of places) g.instance(key, p, build, { kind: "pine" }, emitter(), fused);
  const { batches } = g.batches();
  const plainBatches = batches;
  assert.deepEqual(vertKeys(instancedVerts(plainBatches)), vertKeys(fusedVerts(fused)),
    "instanced position+colour must equal the fused buffer, vertex for vertex");

  // One shared, untinted trunk batch per handedness for both models; each crown keeps its key and colours.
  const trunks = plainBatches.filter((b) => b.model.startsWith("pineA|fixed|"));
  assert.equal(trunks.length, 2, `the two pine models share their identical trunk: ${plain(batches.map((b) => b.model))}`);
  for (const b of trunks) {
    assert.equal(b.colors, null, "a fixed-colour part takes no instance tint");
    for (let v = 0; v < b.geo.col.length; v += 3)
      assert.deepEqual(plain(Array.from(b.geo.col.slice(v, v + 3))), TRUNK);
  }
  assert.equal(trunks.reduce((n, b) => n + b.count, 0), 3, "every placement draws its trunk once");
  for (const key of ["pineA", "pineB"]) {
    const crowns = plainBatches.filter((b) => b.model === key);
    assert.ok(crowns.length && crowns.every((b) => b.colors), `${key} crown batch carries the per-instance colours`);
  }
});

test("a single-colour-kind model is not split (#7385 S4)", () => {
  const g = TrackGraph.create({ raw: RAW });
  for (const [key, col] of [["tinted", TrackGraph.NODE_COLOR], ["fixed", [0.4, 0.4, 0.4]]])
    g.instance(key, { ...AT([0, 0, 0]), col: [0.2, 0.3, 0.4] }, (rec) => { rec.box([0, 1, 0], [1, 2, 1], col); }, null, emitter(), buf());
  assert.deepEqual(plain(g.batches().batches.map((b) => [b.model, !!b.colors])), [["fixed", false], ["tinted", true]]);
});

// #11422 T1: a NaN makes `d > tol` false, so the gate printed "parity exact" for a NaN vertex.
test("graph-parity compareGeo flags a NaN in the head buffer, in positions and in attributes", async () => {
  const { createRequire } = await import("node:module");
  const { compareGeo } = createRequire(import.meta.url)("../../tools/track/graph-parity.cjs");
  const base = { pos: [0, 1, 2], nrm: [0, 1, 0] };
  assert.deepEqual(compareGeo("propsGeo", base, { pos: [0, 1, 2], nrm: [0, 1, 0] }).problems, [], "finite and equal is exact");
  const both = compareGeo("propsGeo", base, { pos: [0, NaN, 2], nrm: [NaN, 1, 0] });
  assert.equal(both.problems.length, 2, both.problems.join("; "));
  assert.equal(both.maxPos, Infinity);
  assert.deepEqual(both.metrics.changes.map((c) => [c.field, c.metric]), [["pos", "max_delta"], ["nrm", "slot_delta"]]);
  assert.equal(both.metrics.changes[1].differingSlots, 1);
  assert.equal(compareGeo("propsGeo", base, { pos: [0, 1, 2], nrm: [0, NaN, 0] }).problems.length, 1, "an attribute NaN alone fails");
});

test("graph-parity compares baysGeo so a rooms-only change is visible (#14598)", async () => {
  const fs = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { main, compareGeo } = createRequire(import.meta.url)("../../tools/track/graph-parity.cjs");
  const same = { propsGeo: { pos: [0, 0, 0] }, glassGeo: { pos: [] }, waterGeo: { pos: [] }, roadGeo: { pos: [] }, terrainGeo: { pos: [] } };
  const baseGeo = { ...same, baysGeo: { pos: [0, 0, 0] } };
  const headGeo = { ...same, baysGeo: { pos: [0, 0, 0, 1, 1, 1] } };
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(ROOT, "scratch", "graph-parity-bays-"));
  const out = [], log = console.log, error = console.error;
  console.log = (line) => out.push(line);
  console.error = (line) => out.push(line);
  let exit;
  try {
    exit = main({
      args: ["--json", "old"], baseRef: "fixture", explicitBase: true,
      runGit: (cmd, argv) => (argv[0] === "status" ? "" : "c".repeat(40) + "\n"),
      materialise: () => fs.mkdtempSync(path.join(scratch, "base-")),
      loadContext: (root) => ({
        LIST: [{ id: "old" }], setKeepGeometry() {},
        build: () => (root === ROOT ? headGeo : baseGeo),
      }),
    });
  } finally {
    console.log = log; console.error = error;
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  assert.equal(exit, 1, out.join("\n"));
  const report = JSON.parse(out.at(-1));
  assert.equal(report.verdict, "different");
  const bays = report.tracks[0].buffers.find((b) => b.name === "baysGeo");
  assert.ok(bays, "the compared buffers include baysGeo");
  assert.equal(bays.baselineVertices, 1);
  assert.equal(bays.currentVertices, 2);
  assert.deepEqual(compareGeo("baysGeo", null, null).problems, [], "two missing rooms buffers are equal");
});

// #11422 T2: a circuit only the head LIST has threw "no such track" on the baseline arm and failed the run.
test("graph-parity reports a circuit the tree adds as `added` and exits 0", async () => {
  const fs = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { main } = createRequire(import.meta.url)("../../tools/track/graph-parity.cjs");
  const geo = { propsGeo: { pos: [0, 0, 0] }, baysGeo: { pos: [] }, glassGeo: { pos: [] }, waterGeo: { pos: [] }, roadGeo: { pos: [] }, terrainGeo: { pos: [] } };
  const ctx = (ids) => ({ LIST: ids.map((id) => ({ id })), setKeepGeometry() {}, build: () => geo });
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(ROOT, "scratch", "graph-parity-added-"));
  const out = [], log = console.log, error = console.error;
  console.log = (line) => out.push(line);
  console.error = (line) => out.push(line);
  let exit;
  try {
    exit = main({
      args: ["--json", "--all"], baseRef: "fixture", explicitBase: true,
      runGit: (cmd, argv) => (argv[0] === "status" ? "" : "c".repeat(40) + "\n"),
      materialise: () => fs.mkdtempSync(path.join(scratch, "base-")),
      loadContext: (root) => ctx(root === ROOT ? ["old", "fresh"] : ["old"]),
    });
  } finally {
    console.log = log; console.error = error;
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  assert.equal(exit, 0, out.join("\n"));
  const report = JSON.parse(out.at(-1));
  assert.equal(report.ok, true);
  assert.equal(report.verdict, "equal");
  assert.deepEqual(report.tracks.map((t) => [t.id, t.verdict]), [["old", "equal"]], "tracks holds comparisons only");
  assert.deepEqual(report.added, [{ id: "fresh", verdict: "added" }]);
  assert.deepEqual(report.summary, { total: 1, equal: 1, different: 0, failed: 0, added: 1 });
  const { completedGraphParity } = await import("../../tools/mcp/graph-parity-receipt.mjs");
  assert.equal(completedGraphParity(report, exit), true, "the MCP receipt accepts a run that adds a circuit");
});
