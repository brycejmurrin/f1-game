// Desktop DETAIL levels in the track build (js/track/scenery/detail.js, docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md).
//
//  * Detail 0 is today's world: a build at detail 2 with every flag OFF is byte-identical to the default build
//    (every geometry channel hashed), so each extra is gated by its own flag and nothing else moved.
//  * Detail 2 (EXTREME) never touches what physics reads: track.roadGeo (the debris trimesh), terrainGeo
//    (Tracks.terrainY), the kerb flags, the barrier rails and floorY hash the same as at detail 0.
//  * Detail 2 builds finite geometry; its triangle totals are pinned in tests/data/track-detail-tris.json with the
//    props-tri ratchet's band (grow > 0.5 % fails, under 99 % is stale). Re-measure:
//      node tests/unit/track-detail.test.mjs --write
//  * 2026-11-21 (#6037): monza detail2 props 567361 -> 575591 — treesHi stamps the rebaked pine/tree LOD0 crowns
//    (lod0 tris 36->42 / 40->48); measured, not widened.
//  * 2026-11-30 (#7704): monaco detail0 props 255754 -> 293917, detail2 457557 -> 739583 — the lap-long 3.5 m
//    debris fence (def.barrier.fence; its detail-2 form adds cables, overhang and crank per span) and the 1.1 m
//    wrapped Armco; measured on the tip with #7636, not widened. #7768: detail0 293917 -> 268739, the detail-0 fence
//    walks a 5/10/15 m curvature stride with 3-facet posts (detail 2 unchanged).
//  * 2026-12-02 (#8104): monaco detail0 props 268739 -> 267605, detail2 739583 -> 647718 — the debris fence is
//    mounted on the street wall's top (no base plates, posts from the cap); measured, not widened.
//  * 2026-12-02 (#8189): monaco detail0 props 267605 -> 263064 — the detail-0 wall-top fence fuses its sheets into
//    the soup and stands a post every >= 20 m (lod-census red on #8183); measured, not widened.
//  * 2026-12-09 (#9650, #9560 option A): monza road 51394 -> 51538 / 55882 -> 56314, monaco 31334 -> 31592 /
//    37882 -> 38656 (detail0 / detail2) — the painted kerb now lays quads k0..k1 inclusive, the nodes markKerb masks
//    (painted == masked: monza 342, monaco 506; +21 / +39 end quads, flat ribbon at detail 0 and profiled at 2). Kerb
//    flags hash the same; only track.roadGeo (render-only debris collider, never a car) gains the quads. The props
//    pins re-measured with them are the tip's (identical with the base mesh.js); measured, not widened.
//  * 2026-12-21 (#14130): monza road 51742 -> 51836 / 56926 -> 57276, props 287887 -> 287853 / 559508 -> 558796
//    (detail0 / detail2) — the Lesmo 2 R=65 m fillet is 10 path vertices at 10 m where the trace had 6, so the
//    road tessellates finer there; props follow the same change (track-build-vm-release STRIP). Measured, not widened.
//  * 2026-12-30 (#15322): monza props 287853 -> 278892 / 558796 -> 548079, monaco 263064 -> 262480 / 647984 -> 650838
//    (detail0 / detail2) — barrier panels are as long as their run, overlapping ones are not laid twice and no rail
//    stands in the pit complex. Monaco's rise is older drift inside the band: with the base structures.js it measures
//    263418 / 650816, so this change is -938 / +22 there. Measured, not widened.
//  * Detail 2 adds no zero-area triangle; its drawn road (with the profiled kerbs) is what a later re-chunk draws
//    (track.roadDrawGeo), crowd3d seats figures, treesHi stamps the pack's LOD0 trees, and Monaco's street panels
//    wear the W-beam face (propsHi). The TLX crowd vertex stage: tests/unit/tlx-crowd-anim.test.mjs.
//  * The pieces in isolation: normalize(), the crowd figure's triangle budget, the kerb profile's peak, and the
//    far-terrain ring's seam (on floorY within D0 and at the rim, never below it).
//  * #9055 shortcuts stay byte-exact: farTerrain's neighbour-bound shortcut against the same source with it cut out
//    (the brute-force scan), and the centreline's per-def road-height memo (tracks.js heightMemo) against a fresh def,
//    an in-place def.elevations edit included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";



const require = createRequire(import.meta.url);
const DATA = path.join(ROOT, "tests/data/track-detail-tris.json");
const IDS = ["monza", "monaco"];

const hash = (g) => {
  if (!g) return "none";
  const h = createHash("sha1");
  for (const k of ["pos", "nrm", "col", "mat", "uv", "trk", "idx"]) {
    const a = g[k];
    if (!a) continue;
    h.update(k);
    h.update(Buffer.from(new Float64Array(Array.from(a)).buffer));
  }
  return h.digest("hex");
};
const cap = (m) => (m && m.__cap) || null;
const tris = (g) => (g && g.idx ? g.idx.length / 3 : 0);
function channels(tr) {
  const m = tr.meshes;
  return {
    road: hash(tr.roadGeo), roadDrawn: hash(cap(m.road) || cap(m.roadChunked)), terrain: hash(tr.terrainGeo),
    props: hash(tr.propsGeo), bays: hash(tr.baysGeo), floor: hash(cap(m.floor)), glass: hash(cap(m.glass)), water: hash(cap(m.water)),
    kerbL: hash({ idx: tr.kerbL }), kerbR: hash({ idx: tr.kerbR }), barL: hash({ idx: tr.barL }), barR: hash({ idx: tr.barR }),
    floorY: tr.surface.floorY,
  };
}
// The pit garages' rooms are their own mesh (#14456): `props` counts both, the content the pins were measured on.
function totals(tr) {
  const m = tr.meshes;
  return { road: tris(cap(m.road) || cap(m.roadChunked)), props: tris(tr.propsGeo) + tris(tr.baysGeo), glass: tris(cap(m.glass)), floor: tris(cap(m.floor)) };
}
const finite = (g) => { for (let i = 0; i < g.pos.length; i++) if (!Number.isFinite(g.pos[i])) return false; return true; };
// Zero-area triangles (cross product under 1e-10 m^2): detail 2 may not add any.
const degenerate = (g) => {
  if (!g || !g.idx) return 0;
  const p = g.pos, I = g.idx;
  let n = 0;
  for (let t = 0; t + 2 < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-10) n++;
  }
  return n;
};
// The drawn road as the harness captures it (pos / nrm / idx).
const drawnOf = (tr) => cap(tr.meshes.road) || cap(tr.meshes.roadChunked);
const degs = (tr) => ({ props: degenerate(tr.propsGeo) + degenerate(tr.baysGeo), road: degenerate(drawnOf(tr)), floor: degenerate(cap(tr.meshes.floor)) });
const modelKinds = (tr) => new Set(((tr.graph && tr.graph.nodes) || []).map((nd) => String(nd.model).split("|")[0]));
const lod0 = (tr) => Object.entries(tr.modelInstances || {}).filter(([k]) => /_lod0$/.test(k)).reduce((o, [k, v]) => (o[k] = v.n, o), {});

let _env = null;
const env = () => (_env || (_env = require(path.join(ROOT, "tools/lib/track-build-vm.cjs")).buildContext({ compact: true })));
const build = (id, extra) => env().Tracks.build(env().Tracks.LIST.find((d) => d.id === id), Object.assign({ night: false }, extra));
const ALL_OFF = { crowd3d: false, treesHi: false, kerbProfile: false, farTerrain: false, density: false, propsHi: false };

function measure() {
  const out = {};
  for (const id of IDS) {
    const d0 = build(id);
    const c0 = channels(d0), t0 = totals(d0);
    const off = channels(build(id, { detail: 2, detailFeatures: ALL_OFF }));
    const d2 = build(id, { detail: 2 });
    out[id] = { c0, off, c2: channels(d2), t0, t2: totals(d2),
      finite: [d2.roadGeo, d2.propsGeo, d2.baysGeo, cap(d2.meshes.floor), drawnOf(d2)].every((g) => g && finite(g)),
      deg0: degs(d0), deg2: degs(d2), kinds0: modelKinds(d0), kinds2: modelKinds(d2), lod0_0: lod0(d0), lod0_2: lod0(d2),
      drawGeo0: d0.roadDrawGeo, drawGeo2: d2.roadDrawGeo && hash({ pos: d2.roadDrawGeo.pos, nrm: d2.roadDrawGeo.nrm, idx: d2.roadDrawGeo.idx }), chunked2: d2.meshes.roadChunked };
  }
  return out;
}

if (process.argv.includes("--write")) {
  const m = measure(), pins = {};
  for (const id of IDS) pins[id] = { detail0: m[id].t0, detail2: m[id].t2 };
  writeFileSync(DATA, JSON.stringify({ _doc: "Triangle totals per circuit at detail 0 and 2 (EXTREME): drawn road, props, glass, floor. tests/unit/track-detail.test.mjs.", circuits: pins }, null, 2) + "\n");
  process.stdout.write("wrote " + DATA + "\n");
} else {
  const m = measure();
  const pins = JSON.parse(readFileSync(DATA, "utf8")).circuits;
  for (const id of IDS) {
    test(`${id}: detail 2 with every flag off builds today's world byte for byte`, () => {
      assert.deepEqual(m[id].off, m[id].c0);
    });
    test(`${id}: detail 2 leaves every physics channel (road collider, terrain, kerb flags, rails, floorY) alone`, () => {
      const { c0, c2 } = m[id];
      for (const k of ["road", "terrain", "kerbL", "kerbR", "barL", "barR", "floorY"]) assert.equal(c2[k], c0[k], k);
      assert.notEqual(c2.props, c0.props, "the EXTREME props differ");
      assert.notEqual(c2.roadDrawn, c0.roadDrawn, "the drawn road carries the profiled kerbs");
    });
    test(`${id}: detail 2 is finite and its triangle totals match the pins`, () => {
      assert.ok(m[id].finite);
      for (const lv of ["detail0", "detail2"]) {
        const got = lv === "detail0" ? m[id].t0 : m[id].t2, want = pins[id][lv];
        for (const k of Object.keys(want)) {
          assert.ok(got[k] <= want[k] * 1.005, `${id} ${lv} ${k} grew: ${got[k]} > ${want[k]} +0.5 % (re-measure with --write, say why)`);
          assert.ok(got[k] >= want[k] * 0.99, `${id} ${lv} ${k} stale: ${got[k]} < 99 % of ${want[k]} (re-measure with --write)`);
        }
      }
      assert.ok(m[id].t2.road > m[id].t0.road);
    });
    test(`${id}: detail 2 adds no degenerate triangle (props, drawn road, floor)`, () => {
      for (const k of ["props", "road", "floor"]) assert.ok(m[id].deg2[k] <= m[id].deg0[k], `${k}: ${m[id].deg2[k]} > ${m[id].deg0[k]}`);
    });
    test(`${id}: a later re-chunk draws the profiled kerbs (roadDrawGeo), the collider keeps the flat road`, () => {
      assert.equal(m[id].drawGeo0, undefined, "detail 0 carries no second road");
      if (m[id].chunked2 === undefined) assert.equal(m[id].drawGeo2, m[id].c2.roadDrawn, "the unchunked drawn road is what game.js re-chunks");
      assert.notEqual(m[id].drawGeo2, m[id].c2.road);
    });
    test(`${id}: crowd3d seats figures; treesHi stamps baked LOD0 trees 1:1, none at detail 0`, () => {
      assert.ok(m[id].kinds2.has("crowd-fig") && !m[id].kinds0.has("crowd-fig"));
      assert.deepEqual(m[id].lod0_0, {});
      assert.ok(Object.keys(m[id].lod0_2).length > 0, JSON.stringify(m[id].lod0_2));
    });
  }
  test("monaco: propsHi gives the street barriers the W-beam face (street-barrier-hi), none at detail 0", () => {
    assert.ok(m.monaco.kinds2.has("street-barrier-hi") && !m.monaco.kinds0.has("street-barrier-hi"));
    assert.ok(m.monaco.t2.props > m.monaco.t0.props);
    assert.ok(m.monaco.lod0_2.palm_lod0 > 0, "monaco's palms near the road are the baked palm");
  });
}

// ---- the pieces, in a bare VM ---------------------------------------------------------------------------------
function bare(src) {
  const sb = { Math, Number, Array, Object, Float32Array, Float64Array, Uint8Array, String, Infinity, Log: { info() {}, warn() {} } };
  vm.createContext(sb);
  vm.runInContext((src || readFileSync(path.join(ROOT, "js/track/scenery/detail.js"), "utf8")) + "\nthis.TrackDetail = TrackDetail;", sb);
  return sb.TrackDetail;
}

test("normalize: level 0 ignores every flag; level 2 without flags turns them all on; GfxQuality absent is 0", () => {
  const TD = bare();
  assert.equal(TD.normalize(0, { crowd3d: true }).features.crowd3d, false);
  assert.equal(TD.normalize(2).features.farTerrain, true);
  assert.equal(TD.normalize(2, { treesHi: true }).features.density, false);
  assert.equal(TD.resolve({}, {}).level, 0);
  assert.equal(TD.resolve({}, { trackDetail: { detail: 2, detailFeatures: { kerbProfile: true } } }).features.kerbProfile, true);
  assert.deepEqual([...TD.NAMES].sort(), ["crowd3d", "density", "farTerrain", "kerbProfile", "propsHi", "treesHi"]);
});

test("crowd figure: 60-120 triangles in every pose, inside the crowd-body envelope", () => {
  const TD = bare();
  for (let pose = 0; pose < TD.POSES; pose++) {
    let t = 0, maxY = -Infinity, minY = Infinity, maxX = 0, maxZ = 0;
    const box = (c, sz) => { t += 12; maxY = Math.max(maxY, c[1] + sz[1] / 2); minY = Math.min(minY, c[1] - sz[1] / 2);
      maxX = Math.max(maxX, Math.abs(c[0]) + sz[0] / 2); maxZ = Math.max(maxZ, Math.abs(c[2]) + sz[2] / 2); };
    const rec = { mat() {}, box, cyl: (c, r, h, col, seg) => { t += seg * 3; maxY = Math.max(maxY, c[1] + h); } };
    TD.crowdFigure(rec, 0, pose, pose, 1, false, "@node");
    assert.ok(t >= 60 && t <= 120, `pose ${pose}: ${t} triangles`);
    assert.ok(minY >= -0.5 && maxY <= 0.52 && maxX <= 0.4 && maxZ <= 0.3, `pose ${pose} envelope`);
  }
});

function straight(n, hw) {
  const T = { n, total: n * 4, hw: Array(n).fill(hw), px: [], py: Array(n).fill(0), pz: [],
    rx: Array(n).fill(1), ry: Array(n).fill(0), rz: Array(n).fill(0), tx: Array(n).fill(0), ty: Array(n).fill(0), tz: Array(n).fill(1) };
  for (let k = 0; k < n; k++) { T.px.push(0); T.pz.push(k * 4); }
  return T;
}

test("kerb profile: 4 rails, crowned, never above the flat ribbon's height; rumble gets a sawtooth", () => {
  const TD = bare();
  for (const style of [undefined, "sausage", "rumble"]) {
    const T = straight(12, 6), out = { pos: [], nrm: [], col: [], mat: [], trk: [], idx: [] };
    const KH0 = style === "sausage" ? 0.09 : style === "rumble" ? 0.07 : 0.06;
    TD.kerbRibbon(T, 2, 8, 1, out, { KW: 0.9, KH0, style, ka: [1, 0, 0], kb: [1, 1, 1], ds: 4, STRIPE_M: 1.6,
      upOf: () => [0, 1, 0], bankOffsetAt: () => 0, MAT: { FLAT: 9 } });
    let peak = -Infinity;
    for (let i = 1; i < out.pos.length; i += 3) peak = Math.max(peak, out.pos[i]);
    assert.ok(peak <= 0.03 + KH0 + 1e-9, `${style}: peak ${peak}`);
    assert.equal(out.pos.length / 3 % 4, 0);
    assert.ok(out.idx.length > 0 && out.idx.every((v) => v < out.pos.length / 3));
    // the crown sits above the road-edge lip
    assert.ok(out.pos[4 + 3] > out.pos[1], `${style}: crowned`);
  }
});

test("far terrain: on floorY within D0 of the road and at the rim, hills beyond, null on a street circuit", () => {
  const TD = bare();
  const T = straight(100, 6);
  T.def = { id: "fixture" };
  T.surface = { outerW: 120, floorY: -1 };
  const floor = { pos: [-3000, -1, -3000, 3000, -1, -3000, 3000, -1, 3400, -3000, -1, 3400], col: [0.3, 0.3, 0.2], mat: [4] };
  const g = TD.farTerrain(T, floor, []);
  assert.ok(g && g.idx.length > 0);
  let top = -Infinity;
  for (let i = 0; i < g.pos.length; i += 3) {
    const x = g.pos[i], y = g.pos[i + 1], z = g.pos[i + 2];
    assert.ok(y >= -1 - 1e-9, "never below floorY");
    const d = Math.hypot(x, Math.max(0, z - 392, -z));   // every 2nd node: the last sampled one is z = 392
    if (d <= 120 + TD.FAR.D0_EXTRA) assert.equal(y, -1, `near the road at ${x},${z}`);
    if (Math.abs(x) === 3000 || z === -3000 || z === 3400) assert.equal(y, -1, "rim");
    top = Math.max(top, y);
  }
  assert.ok(top > 10, "hills rise beyond the ramp");
  // anything placed out there keeps flat ground under it
  const occupied = TD.farTerrain(T, floor, [{ xz: [2000, 1500] }]);
  let near = -Infinity;
  for (let i = 0; i < occupied.pos.length; i += 3)
    if (Math.abs(occupied.pos[i] - 2000) < 60 && Math.abs(occupied.pos[i + 2] - 1500) < 60) near = Math.max(near, occupied.pos[i + 1]);
  assert.equal(near, -1);
  T.def.street = true;
  assert.equal(TD.farTerrain(T, floor, []), null);
});

test("road heights: a rebuild reuses them exactly, and an edited def.elevations is not served stale", () => {
  const { Tracks } = env();
  const def = Tracks.LIST.find((d) => d.id === "spa");
  assert.ok(def && def.elevations && def.elevations.length, "spa carries elevation windows");
  const heights = (d) => Array.from(Tracks.buildCenterline(d).py);
  const first = heights(def), again = heights(def), fresh = heights(Object.assign({}, def));
  assert.deepEqual(again, first, "the memo hit is the first build's heights");
  assert.deepEqual(fresh, first, "a fresh def object (memo miss) builds the same heights");
  const saved = def.elevations;
  try {
    def.elevations = saved.map((e, i) => (i === 0 ? Object.assign({}, e, { rise: e.rise + 3 }) : e));
    const edited = heights(def);
    assert.notDeepEqual(edited, first, "the edit reaches the road");
    assert.deepEqual(edited, heights(Object.assign({}, def)), "and matches a fresh build of the edited def");
  } finally { def.elevations = saved; }
  assert.deepEqual(heights(def), first, "restoring the def restores its heights");
});

test("far terrain: the neighbour-bound shortcut emits the brute-force scan's floor byte for byte", () => {
  const src = readFileSync(path.join(ROOT, "js/track/scenery/detail.js"), "utf8");
  const SHORTCUT = "if (l > FARD || h < NEAR)";
  assert.equal(src.split(SHORTCUT).length, 2, "the shortcut line this test cuts out moved: update SHORTCUT");
  const fast = bare(src), brute = bare(src.replace(SHORTCUT, "if (false)"));
  // A wobbly closed loop off-centre in its floor: near, ramp and saturated vertices on every side.
  const n = 900, T = { n, total: 0, px: [], py: [], pz: [], hw: [] };
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2, r = 900 + 260 * Math.sin(3 * a) + 90 * Math.cos(7 * a);
    T.px.push(400 + r * Math.cos(a)); T.pz.push(-250 + 0.7 * r * Math.sin(a)); T.py.push(0); T.hw.push(6);
  }
  T.def = { id: "memo-fixture" };
  T.surface = { outerW: 120, floorY: -1 };
  const floor = { pos: [-3200, -1, -3000, 3600, -1, -3000, 3600, -1, 3300, -3200, -1, 3300], col: [0.3, 0.3, 0.2], mat: [4] };
  for (const sources of [[], [{ xz: [2400, 1800, -2500, -2200] }]]) {
    const a = fast.farTerrain(T, floor, sources), b = brute.farTerrain(T, floor, sources);
    assert.ok(a && b);
    for (const k of ["pos", "nrm", "col", "mat", "idx"]) assert.deepEqual(Array.from(a[k]), Array.from(b[k]), k);
    let hills = 0;
    for (let i = 1; i < a.pos.length; i += 3) if (a.pos[i] > -1) hills++;
    assert.ok(hills > 100, "the fixture reaches the ramp and beyond");
  }
});

// #16098 D2: Circuit Details names the Grand Prix by the picker's rule: SeasonCal.gpName in a Season, the circuit's own name elsewhere.
test("Circuit Details' GP name matches the picker in and out of a Season (#16098 D2)", () => {
  const panel = readFileSync(path.join(ROOT, "js/ui/circuit-details-panel.js"), "utf8");
  const fn = panel.match(/^function gpLabel\(t\) \{.*\}$/m);
  if (!fn) throw new Error("circuit-details-panel.js lost its gpLabel rule");
  const real = { sepang: "Bahrain GP", catalunya: "Barcelona-Catalunya GP" };
  const SeasonCal = { gpName: (t) => real[t.id] || t.gp || "" };
  const tracks = [{ id: "catalunya", gp: "Spanish GP" }, { id: "sepang", gp: "Malaysian GP" }, { id: "monza", gp: "Italian GP" }];
  for (const flow of ["season", "gp"]) {
    const ctx = vm.createContext({ G: { flow }, SeasonCal });
    vm.runInContext(fn[0] + "\nglobalThis.gpLabel = gpLabel;", ctx, { filename: path.join(ROOT, "js/ui/circuit-details-panel.js") });
    for (const t of tracks) assert.equal(ctx.gpLabel(t), flow === "season" ? SeasonCal.gpName(t) : t.gp, flow + " " + t.id);
  }
});
