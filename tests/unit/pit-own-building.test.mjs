// def.pit.building — a circuit's OWN pit building stands in for the generic garage shell.
//
// WHY THIS EXISTS. Six circuits register a required hero landmark that IS the pit building (mosport, okayama,
// dijon, portimao, estoril, korea) and none of them shipped: the complex's keep-out reaches 30 m behind the road
// edge along the garage row, so the model was recorded "superseded by the pit complex" and a generic shell stood
// where the real building belongs. `pit.building: "<modelGroup id>"` hands the row behind the garage line to that
// one group. What must hold, and what each test below pins:
//   - the SHELL goes (back wall, roof, hospitality storey, end caps) and everything on the lane side of the
//     garage line stays, with the lane, the row, the wall and the driving bounds byte-identical;
//   - only the NAMED group is let onto the row; any other model there is still superseded;
//   - the named group is still refused on the lane itself (off.outer + its kerb);
//   - an opt-in whose group did not ship, or does not cover every bay, keeps the generic shell and is a hard
//     `invalid` (verify-track fails on it), so a bay never stands in the open;
//   - a circuit that does not opt in builds exactly as before.
//
// Run: node --test tests/unit/pit-own-building.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { runInContext } from "node:vm";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

// Korea: pits on the RIGHT (side 1, per OpenStreetMap), a flat row with 2 cm of sagitta, so one straight box can stand along it.
const BASE = "korea", OWN = "test-pit-building";
const env = (() => { let c = null; return () => (c || (c = buildContext())); })();
const wrap = (v, L) => ((v % L) + L) % L;
const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (ArrayBuffer.isView(x) ? Array.from(x) : x)));

// One box per group, along the built row. `front` is the box's lane-side face in metres beyond the garage line,
// `len` its share of the row's length (centred), `depth` how far it runs back.
const scenery = (groups) => (api) => {
  const { track, anchor, modelGroup, addBox, vadd, n } = api;
  const p = track.pit, L = track.total, span = wrap(p.row.s1 - p.row.s0, L);
  const k = Math.round(wrap(p.row.s0 + span / 2, L) / (L / n));
  for (const g of groups) {
    const depth = g.depth || 16, len = span * (g.len || 1) + 1;
    const a = anchor(k, p.side, p.off.workOut + g.front + depth / 2), b = [a.r, a.u, a.t];
    const box = { center: vadd(a.c, a.u, 4), size: [depth, 8, len], basis: b };
    modelGroup(g.id, box, (stage) => { addBox(stage, box.center, box.size, [0.9, 0.9, 0.9], b); }, { required: !!g.required });
  }
};
/** Build BASE with `pit` merged over its own and `groups` as its whole scenery; the VM's capture is released. */
function build(pit, groups) {
  const e = env(), base = e.Tracks.LIST.find((d) => d.id === BASE);
  // Start from Korea's pit WITHOUT its own opt-in keys, so "generic" stays generic once Korea adopts pit.building.
  const { building, raceControl, ...own } = base.pit || {};
  const t = e.Tracks.build(Object.assign({}, base, { pit: Object.assign(own, pit), scenery: scenery(groups) }));
  const md = t.modelDiagnostics;
  const r = { pit: t.pit, built: t.pitBuilt, verts: t.meshes.props.verts, signs: plain(t.pitSigns), lamps: plain(t.lampPosts),
    bar: plain([t.barL, t.barR]), emitted: plain(md.emitted), suppressed: plain(md.suppressed), invalid: plain(md.invalid) };
  e.trim(0); e.release(t);
  return r;
}
const once = (fn) => { let v; return () => (v || (v = fn())); };
const COVER = { id: OWN, front: 0.6, required: true };
const opted = once(() => build({ building: OWN }, [COVER]));
const generic = once(() => build({}, [COVER]));

test("a def that does not opt in builds the generic complex: the shell the opt-in drops still stands", () => {
  const g = generic();
  assert.equal(g.built.building, undefined, "the generic complex reports no own building");
  assert.ok(g.verts - opted().verts >= 40 * 24, "the generic shell is tens of boxes the opted build does not carry");
  assert.deepEqual(g.suppressed.find((d) => d.id === OWN), { id: OWN, required: false, reason: "superseded by the pit complex" },
    "without the opt-in the same box on the row is superseded, as it always was");
  assert.deepEqual(g.invalid, []);
});

test("the opt-in drops the shell and keeps the lane, the row, the bays, the signs, the lamps and the driving bounds", () => {
  const o = opted(), g = generic();
  assert.equal(o.built.building, OWN, "the complex reports whose building stands on the row");
  const { building, ...counts } = o.built;
  assert.deepEqual(counts, plain(g.built), "bays, wall, lamps, signs, boards, panels and crests are all still built");
  for (const key of Object.keys(g.pit))
    assert.deepEqual(plain(o.pit[key]), plain(g.pit[key]), `track.pit.${key} must not change with the opt-in`);
  assert.deepEqual(o.bar, g.bar, "the driving boundary is the same");
  assert.deepEqual(o.signs, g.signs, "team fascias, boards, panels and crests do not move");
  assert.deepEqual(o.lamps, g.lamps, "the canopy luminaires do not move");

  // The shell itself, counted where SceneryPits emits it: every raw box whose centre stands behind the garage line.
  const e = env(), t0 = e.Tracks.build(Object.assign({}, e.Tracks.LIST.find((d) => d.id === BASE), { scenery: () => {} }));
  const SP = runInContext("SceneryPits", e.sandbox), spline = runInContext("TrackSpline", e.sandbox);
  const render = (extra) => {
    const track = { ...t0, pit: { ...t0.pit, row: { ...t0.pit.row }, ...(extra.pit || {}) } }, boxes = [];
    const p = track.pit, out = { pos: [], nrm: [], col: [], idx: [], mat: [] };
    const result = SP.build({ track, out, rawEmit: e.TrackGeom.emit, upOf: e.TrackMesh.upOf, bankOffsetAt: e.TrackMesh.bankOffsetAt,
      curvature: (s) => spline.curvature(track, s), terrainYAt: (x, z) => e.Tracks.terrainY(track, x, z), registerLamp: () => true,
      rawBox: (buf, c, size, col, basis) => {
        // Lateral of the box centre beyond the road edge at its nearest node, on the pit side.
        let best = 0, bd = Infinity;
        for (let k = 0; k < track.n; k++) { const d = (c[0] - track.px[k]) ** 2 + (c[2] - track.pz[k]) ** 2; if (d < bd) { bd = d; best = k; } }
        const lat = p.side * ((c[0] - track.px[best]) * track.rx[best] + (c[2] - track.pz[best]) * track.rz[best]) - track.hw[best];
        boxes.push({ behind: lat > p.off.workOut + 0.05, size: Array.from(size) });
        return e.TrackGeom.addBox(buf, c, size, col, basis);
      }, ...(extra.ctx || {}) });
    e.trim(0);
    return { result, boxes, behind: boxes.filter((b) => b.behind).length, lane: boxes.filter((b) => !b.behind) };
  };
  const whole = { x: 0, z: 0, r: [1, 0], f: [0, 1], hr: 1e6, hf: 1e6 };   // a footprint that covers everything
  const shell = render({}), bare = render({ ctx: { own: OWN, building: whole, diagnostics: { invalid: [] } } });
  e.release(t0);
  assert.ok(shell.behind >= 12 * 4, `the generic row stands on ${shell.behind} boxes behind the garage line`);
  assert.equal(bare.behind, 3, "with its own building only race control (3 boxes, past the last bay) is left behind the line");
  assert.deepEqual(bare.lane, shell.lane, "every box on the lane side of the garage line is emitted exactly as before");
  assert.equal(bare.result.bays, shell.result.bays);
});

test("only the named group may stand on the row: another model in the same spot is still superseded", () => {
  const t = build({ building: OWN }, [COVER, { id: "test-other-hall", front: 2, depth: 10, len: 0.5, required: true }]);
  assert.ok(t.emitted.find((d) => d.id === OWN && d.required), "the named building ships as a required model");
  assert.equal(t.emitted.find((d) => d.id === "test-other-hall"), undefined);
  assert.deepEqual(t.suppressed.find((d) => d.id === "test-other-hall"),
    { id: "test-other-hall", required: false, reason: "superseded by the pit complex" });
  assert.equal(t.built.building, OWN);
  assert.deepEqual(t.invalid, []);
});

test("the named group ships behind the garage line and is refused the moment it reaches into the lane", () => {
  assert.ok(opted().emitted.find((d) => d.id === OWN && d.required), "0.6 m behind the garage line: ships");
  assert.deepEqual(opted().invalid, []);
  const t = build({ building: OWN }, [{ id: OWN, front: -1, required: true }]);   // 1 m onto the working lane
  assert.equal(t.emitted.find((d) => d.id === OWN), undefined, "a building on the working lane never ships");
  assert.equal(t.suppressed.find((d) => d.id === OWN).reason, "superseded by the pit complex");
  assert.equal(t.built.building, undefined, "and the generic shell stands in its place");
  assert.equal(t.verts, generic().verts, "the whole generic complex, vertex for vertex");
  assert.deepEqual(t.invalid, [{ id: OWN, required: true, reason: "pit.building did not ship" }]);
});

test("an opt-in whose group is missing or does not cover the bay row is flagged and keeps the generic shell", () => {
  const missing = build({ building: "test-no-such-group" }, [COVER]);
  assert.deepEqual(missing.invalid, [{ id: "test-no-such-group", required: true, reason: "pit.building did not ship" }]);
  assert.equal(missing.built.building, undefined);
  assert.equal(missing.verts, generic().verts, "the generic complex stands whole");

  const half = build({ building: OWN }, [{ id: OWN, front: 0.6, len: 0.5, required: true }]);
  assert.ok(half.emitted.find((d) => d.id === OWN), "the short building itself ships");
  assert.deepEqual(half.invalid, [{ id: OWN, required: true, reason: "pit.building does not cover bay 0" }]);
  assert.equal(half.built.building, undefined, "no bay is left in the open: the shell stays on the whole row");

  const shallow = build({ building: OWN }, [{ id: OWN, front: 0.6, depth: 8, required: true }]);
  assert.deepEqual(shallow.invalid, [{ id: OWN, required: true, reason: "pit.building does not cover bay 0" }],
    "a building shallower than a bay's 12.8 m leaves its back in the open");
});

test("pit.raceControl: false omits the generic block and nothing else", () => {
  const on = generic(), off = build({ raceControl: false }, [COVER]);
  assert.deepEqual(plain(off.built), plain(on.built));
  assert.equal(on.verts - off.verts, 3 * 24, "three boxes fewer: the block, its glazing and its roof");
  assert.deepEqual(off.lamps, on.lamps);
});

test("estoril, the pilot: the 30-box terrace ships as the pit building and no generic shell is built", () => {
  const e = env(), t = e.Tracks.build(e.Tracks.LIST.find((d) => d.id === "estoril")), md = t.modelDiagnostics;
  const r = { built: plain(t.pitBuilt), emitted: plain(md.emitted), invalid: plain(md.invalid),
    suppressed: plain(md.suppressed) };
  e.trim(0); e.release(t);
  assert.ok(r.emitted.find((d) => d.id === "estoril-pit-terrace" && d.required));
  assert.equal(r.built.building, "estoril-pit-terrace");
  assert.equal(r.built.bays, 12);
  assert.deepEqual(r.invalid, []);
  assert.equal(r.suppressed.find((d) => d.id === "estoril-pit-terrace"), undefined);
});

test("a building on a circuit with no garage row is flagged, never a silent no-op", () => {
  const r = build({ bays: false, building: OWN }, [COVER]);
  assert.deepEqual(r.invalid.filter((d) => d.id === OWN),
    [{ id: OWN, required: true, reason: "pit.building set but this circuit builds no garage row" }]);
});
