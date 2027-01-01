// scenery-guards.test.mjs — the on-track guards must drop what is ON the road,
// not everything with a normal gap. Bug hunt 2026-09-02 found two guards whose
// margin was geometrically impossible to satisfy: the guardrail post test used
// a fixed 0.5 m against posts anchored at gap 0.4/0.5 (every Monaco armco post
// — 220 of them — suppressed while the driving limit was still recorded), and
// the billboard test used the panel's ALONG-track length as a radial margin
// (all 44 Qatar boards, all 7 Monaco boards dead). The counts are per-kind
// guard drops from the real build (modelDiagnostics.suppressedCounts).
//
// Run: node --test tests/unit/scenery-guards.test.mjs   (npm run test:tooling)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

function boundedScenery(maxVertices = 1000) {
  const ctx = vm.createContext({ Log: { info() {} } });
  for (const file of ['js/track/core/geom.js', 'js/track/scenery/graph.js', 'js/track/scenery/region.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: absSrc(file) });
  const api = vm.runInContext('({ geo: TrackGeom, region: TrackSceneryRegion, graph: TrackGraph })', ctx);
  const out = { pos: [], nrm: [], col: [], mat: [], idx: [] };
  const region = api.region.create({ intersects: (p, r) => Math.abs(p[0]) <= 10 + r && Math.abs(p[2]) <= 10 + r,
    maxVertices, maxIndices: 3000 }, [out], api.geo);
  return { out, region, graph: api.graph.create({ raw: api.geo }) };
}

test('bounded scenery rejects distant primitives before emission but retains intersecting objects whole', () => {
  const h = boundedScenery();
  h.region.raw.addBox(h.out, [1000, 1, 0], [2, 2, 2], [1, 1, 1]);
  assert.equal(h.out.pos.length, 0, 'remote objects allocate no geometry');
  h.region.raw.addBox(h.out, [12, 1, 0], [4, 2, 4], [1, 1, 1]);
  assert.ok(h.out.pos.some((v, i) => i % 3 === 0 && v > 10), 'admission retains the complete intersecting box');
  assert.equal(h.out.idx.length, 36); assert.equal(h.region.stats().rejected, 1);
});

test('bounded scenery admission follows packed mesh scale, rotation and translation', () => {
  const h = boundedScenery(), mesh = { pos: [0,0,0, 1,0,0, 0,1,0], nrm: [0,0,1,0,0,1,0,0,1], col: [1,1,1,1,1,1,1,1,1], idx: [0,1,2], mat: [4,4,4] };
  assert.equal(h.region.addMesh(h.out, mesh, { x: 1000, scale: 2, rotY: Math.PI / 2 }), false);
  assert.equal(h.out.idx.length, 0);
  h.region.addMesh(h.out, mesh, { x: 1, scale: 2, rotY: Math.PI / 2 });
  assert.equal(h.out.idx.length, 3); assert.equal(h.out.mat.length, 3);
  assert.ok(h.out.pos.every(Number.isFinite));
});

test('an admitted composite scenery model keeps its distant constituents and restores admission afterward', () => {
  const h = boundedScenery();
  h.region.whole({ center: [9,1,0], size: [18,2,2] }, () => {
    h.region.raw.addBox(h.out, [16,1,0], [2,2,2], [1,1,1]);
    h.region.raw.addBox(h.out, [2,1,0], [2,2,2], [1,1,1]);
  });
  assert.equal(h.out.idx.length, 72, 'both parts of the intersecting model survive');
  const size = h.out.pos.length;
  assert.throws(() => h.region.whole({ center: [0,1,0], size: [2,2,2] }, () => { throw Error('abandon'); }), /abandon/);
  h.region.raw.addBox(h.out, [1000,1,0], [2,2,2], [1,1,1]);
  assert.equal(h.out.pos.length, size, 'a throwing composite cannot disable later spatial admission');
});

test('regional graph admission reads recipes without baking unbounded canonical geometry', () => {
  const h = boundedScenery(), build = rec => rec.box([0,0,0], [2,2,2], [1,1,1]);
  const model = h.graph.model('region-box', build);
  for (const name of ['geo', 'aabb', 'verts']) Object.defineProperty(model, name, { get() { throw Error('canonical bake forbidden'); } });
  const place = x => ({ o: [x,0,0], r: [1,0,0], u: [0,1,0], t: [0,0,1] });
  let calls = 0;
  h.region.instance(h.graph, 'region-box', place(1000), build, () => { calls++; });
  assert.equal(calls, 0, 'remote graph models are rejected without geometry');
  h.region.instance(h.graph, 'region-box', place(0), build, () => { calls++; h.region.raw.addBox(h.out, [0,0,0], [2,2,2], [1,1,1]); });
  assert.equal(calls, 1); assert.equal(h.out.idx.length, 36);
});

test('bounded scenery budget remains failed even if a model emitter catches the first error', () => {
  const h = boundedScenery(3);
  assert.throws(() => h.region.raw.addBox(h.out, [0, 1, 0], [2, 2, 2], [1, 1, 1]), /budget exceeded/);
  assert.throws(() => h.region.check(), /budget exceeded/, 'a caught emitter exception cannot publish partial scenery as ready');
});

const counts = (Tracks, id) => {
  const def = Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `${id} exists`);
  const track = Tracks.build(def);
  return track.modelDiagnostics.suppressedCounts || {};
};

test("water clipping partitions mixed grids in emission order and preserves touching cells", () => {
  const file = "js/track/scenery/water.js";
  const ctx = vm.createContext({});
  vm.runInContext(read(file), ctx, { filename: absSrc(file) });
  const SceneryWater = vm.runInContext("SceneryWater", ctx);
  const px = [5], pz = [5];
  const waterBuf = { pos: [] };
  const diagnostics = { emitted: [], suppressed: [] };
  const runs = [];
  const water = SceneryWater.create({
    track: { rx: [0], rz: [0] }, n: 1, ds: 1, px, pz, hw: [0], pyMin: 10,
    waterBuf, onTrack: () => false, diagnostics,
    emit(buf, quad, color, interior) {
      buf.pos.push(...quad.flat());
      runs.push({ quad: Array.from(quad, (v) => Array.from(v)), color, interior: Array.from(interior) });
    },
  });
  const color = [0.1, 0.2, 0.3];
  const field = (cell, id) => water.waterField(0, 1, 0, 0, 1, cell, color, { id, required: true });
  assert.equal(field(4, "inner"), 1);
  assert.equal(field(12, "outer"), 4);
  assert.equal(field(6, "covered"), 0);
  assert.equal(field(6, "covered again"), 0);
  px[0] = 13;
  assert.equal(field(4, "touching"), 1);
  assert.equal(field(4, "same cell"), 0);

  const y = 10 - 0.82;
  const expected = [
    [4, 4, 8, 8], // inner
    [0, 0, 4, 12], [8, 0, 12, 12], [4, 0, 8, 4], [4, 8, 8, 12], // left, right, lower, upper
    [12, 4, 16, 8], // touches the outer grid on the right
  ];
  assert.deepEqual(runs, expected.map(([x0, z0, x1, z1]) => ({
    quad: [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]],
    color,
    interior: [(x0 + x1) / 2, y - 10, (z0 + z1) / 2],
  })));
  assert.deepEqual(structuredClone(diagnostics), {
    emitted: [
      { id: "inner", required: true, vertices: 4, water: true, runs: 1 },
      { id: "outer", required: true, vertices: 16, water: true, runs: 4 },
      { id: "touching", required: true, vertices: 4, water: true, runs: 1 },
    ],
    suppressed: ["covered", "covered again", "same cell"].map((id) => ({ id, required: true, reason: "no cell placed" })),
  });
});

test("water occupancy uses world footprints across Montreal's 8 m and 12 m grids", () => {
  const Tracks = buildContext(null, { quiet: true });
  Tracks.setKeepGeometry(true);
  const track = Tracks.build(Tracks.LIST.find((d) => d.id === "montreal"));
  const pos = track.waterGeo.pos, rectangles = [];
  const sheetY = Math.min(...track.py) - 0.82;
  for (let i = 0; i < pos.length; i += 12) {
    if (![pos[i + 1], pos[i + 4], pos[i + 7], pos[i + 10]].every((y) => Math.abs(y - sheetY) < 1e-5)) continue;
    const xs = [pos[i], pos[i + 3], pos[i + 6], pos[i + 9]];
    const zs = [pos[i + 2], pos[i + 5], pos[i + 8], pos[i + 11]];
    rectangles.push([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]);
  }
  assert.ok(rectangles.length > 0, "the production basin and shoreline emit water");
  // Equal integer keys (-2|-75 and -1|-74) formerly let remote 12 m
  // basin cells suppress these 8 m shore cells almost 300 m away.
  for (const [x, z] of [[-12, -596], [-4, -588]])
    assert.ok(rectangles.some((r) => r[0] <= x && x <= r[2] && r[1] <= z && z <= r[3]),
      `shore water at ${x},${z} must survive an unrelated grid key`);
  // Qualifying a key by cell width alone leaves two grids' overlapping
  // rectangles coplanar. The final uploaded water must have no shared area.
  for (let i = 0; i < rectangles.length; i++) for (let j = 0; j < i; j++) {
    const a = rectangles[i], b = rectangles[j];
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const d = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    assert.ok(!(w > 1e-6 && d > 1e-6), `coplanar water overlap: ${a} / ${b}`);
  }
});

test("Monaco's armco keeps its posts: the guardrail guard margin stays below the gap", () => {
  const Tracks = buildContext();
  const c = counts(Tracks, "monaco");
  assert.equal(c.guardrail || 0, 0, `monaco guardrail suppressed=${c.guardrail}`);
});

test("billboards with a normal gap are built: Qatar and Monaco lose none to the guard", () => {
  const Tracks = buildContext();
  for (const id of ["qatar", "monaco"]) {
    const c = counts(Tracks, id);
    assert.equal(c.billboard || 0, 0, `${id} billboard suppressed=${c.billboard}`);
  }
});

test("bakedModel rides the scenery transform like the fallback it replaces", () => {
  // A baked asset stands in for a WRAPPED procedural call at the same (k, side),
  // so it must take the same origin shift and reverse flip; unwrapped it stood
  // 2/3 of a lap away on every shifted circuit that ships one.
  //
  // But it CANNOT ride the (k, side) list, which remaps argument 0: bakedModel's
  // argument 0 is the model ID. It sat in that list from the day it was written,
  // so RK() was handed a string and the real k was read as the side — see the
  // behavioural test below for what that cost. This guard now pins the shape the
  // signature actually needs: out of the list, and its own wrapper.
  const src = fs.readFileSync(path.join(ROOT, "js/track/scenery/api-wrap.js"), "utf8");
  const i = src.indexOf("function transformSceneryApi(");
  assert.ok(i >= 0);
  const kSide = src.slice(i).match(/for \(const name of \[([^\]]*)\]\) \{\s*const f = api\[name\]; if \(f\) w\[name\] = \(k, side, \.\.\.r\)/);
  assert.ok(kSide, "the (k, side) wrapper list exists");
  assert.doesNotMatch(kSide[1], /"bakedModel"/,
    "bakedModel takes (id, k, side, …): in the (k, side) list its ID is remapped as a node");
  assert.match(src.slice(i), /w\.bakedModel = \(id, k, side, \.\.\.r\) => api\.bakedModel\(id, RK\(k\), SIDE\(side\), \.\.\.r\)/,
    "bakedModel still needs the shift and the reverse flip — on its own k, not on its id");
});

test("every bakedModel call reaches Assets with the model id it asked for", () => {
  // The source guard above is the mechanism; this is the consequence, measured
  // on the real circuits. Before the dedicated wrapper, all 152 calls across the
  // five circuits that ship baked props arrived at Assets.modelSync as NaN — or,
  // on a source-space def like monaco, as a node number coerced out of the id.
  // modelSync matched nothing, bakedModel returned false every time, and the
  // whole baked pack was dead on every circuit that asks for one. It was
  // invisible because the documented `if (!bakedModel(…)) procedural(…)` shape
  // quietly drew the fallback — and the sweeps cannot see it either, since no
  // node harness defines Assets at all, so this test defines one.
  const { buildContext: vmContext } = require("../../tools/lib/track-build-vm.cjs");
  const ctx = vmContext();
  const seen = [];
  ctx.sandbox.Assets = { modelSync: (id) => { seen.push(id); return null; } };
  const bad = [];
  for (const id of ["vegas", "monaco", "spa", "monza", "silverstone"]) {
    const from = seen.length, mark = ctx.mark();
    ctx.Tracks.build(ctx.Tracks.LIST.find((d) => d.id === id), 1200);
    ctx.trim(mark);
    const mine = seen.slice(from);
    assert.ok(mine.length > 0, `${id} ships baked props — it must reach Assets at all`);
    for (const got of mine) if (typeof got !== "string") bad.push(`${id}: ${String(got)}`);
  }
  assert.deepEqual(bad.slice(0, 8), [],
    `${bad.length} bakedModel calls reached Assets.modelSync with something other than a model id`);
});

test("the backdrop guard RECORDS its drops — it was the one emitter that did not", () => {
  // Every other suppression site calls ctx.noteSuppressed, which lands the drop
  // in modelDiagnostics.suppressedCounts. `backdrop` called a bare Log.info, so
  // its drops reached no test, no tool and no __apex hook: verify-track cannot
  // fail on a diagnostic it never receives, and this very file could not have
  // caught them. The moment it was given a counter it reported 539 suppressed
  // backdrops fleet-wide — 295 at redbull alone, 43 % of that circuit's calls.
  //
  // This asserts the WIRING, not the margin. The margin is separately suspect
  // (it uses the box's along-track length as a radial margin, the same shape
  // this file's header describes for billboards) and is left alone on purpose —
  // an oriented test suppresses MORE, not fewer. Numbers: PERF-FINDINGS 2u.
  //
  // The canary was redbull (295 drops). Its scenery file now asks the same
  // onTrack question BEFORE calling backdrop() (js/circuits/scenery/redbull.js,
  // also silverstone / shanghai / monaco), so it drops none; spa still asks for
  // backdrops the guard refuses and stands in.
  const Tracks = buildContext();
  const c = counts(Tracks, "spa");
  assert.ok(c.backdrop > 0,
    "spa drops backdrops and the count must be visible — a bare Log.info " +
    "makes the drop unobservable, which is how 539 of them went unnoticed");
  // Ratchet: this number moving means the guard's behaviour moved. That is
  // allowed, but it must be a deliberate edit with a rendered look behind it,
  // not a side effect. Raise or lower it in the same commit that changes it.
  // (A drop the pit complex causes is counted on `supersededByPit`, not
  // here — this counter is the guard MARGIN's alone.)
  // 53 → 47 (2026-10-01): transformSceneryApi now hands every() authored-frame
  // k (same as along). Spa's every(64) backdrop pass no longer double-shifts,
  // so six calls land where onTrack already clears them and the guard never
  // sees them. Guard margin unchanged — placement frame only.
  // 47 → 24 (2026-10-04, spa elevation fix): scenery/spa.js now skips a
  // backdrop whose spot lies on another leg's hillside above its top (it
  // would be wholly buried; ground-audit buried 30 → 12), and 23 of those
  // calls were ones the guard dropped anyway. Guard margin unchanged.
  // The corrected Eau Rouge profile and mound footprint check skip nine more
  // buried placements before they reach the guard.
  assert.equal(c.backdrop, 15,
    `spa backdrop drops = ${c.backdrop}, expected 15 — if you changed the ` +
    `guard, re-measure and update this with the reason`);
  // And the pre-check must not have changed what redbull SHIPS: it skips the
  // 295 calls the engine refused, and only those (graph-parity proved it).
  assert.equal(counts(Tracks, "redbull").backdrop || 0, 0,
    "redbull pre-checks its backdrops; a drop here means the circuit-side test drifted from backdrop()'s margin");
});

// --- Coincident-geometry guards (2026-09-22) ------------------------------
//
// Four shared emitters used to produce BYTE-IDENTICAL primitives — same
// centre, same size, same basis — which is the one defect no depth buffer can
// resolve: both faces write the same depth, so they flicker at every distance
// and on every GPU. Each guard below is the fix, and each is a one-line thing
// to delete by accident, so each is pinned here rather than only by the
// coplanar baseline (which is a slow sweeps gate and only catches GROWTH).
// Measured before/after across the fleet: 653 -> 541 coplanar spots.

test("a linear run is not re-laid over a span it already covers", () => {
  const src = read("js/track/scenery/structures.js");
  assert.match(src, /const alreadyLaid = \(kind, s0, s1, side, gap, style\)/,
    "structures.js must carry the containment guard for linear runs");
  // Every span emitter must consult it: okayama laid a full-lap armco and then
  // four more armco runs at the same gap, 759 coincident primitives.
  for (const [fn, needle] of [
    ["guardrail", /alreadyLaid\("guardrail", s0, s1, side, gap/],
    ["wall", /alreadyLaid\("wall", s0, s1, side, gap/],
    ["fence", /alreadyLaid\("fence", s0, s1, side, gap/],
    ["tyreWall", /alreadyLaid\("tyreWall", s0, s1, side, gap/],
  ]) assert.match(src, needle, `${fn}() must return early on a re-laid span`);
});

test("a run that wraps the start line is not read as contained in an earlier run", () => {
  // alreadyLaid compared a wrapping [0.98, 0.06] span raw against [0.48, 0.88]:
  // 0.98 >= 0.48 and 0.06 <= 0.88, so it was "contained" and dropped with its
  // barrier. Madrid lays scenery in racing fractions, so k / n is the span.
  const Tracks = buildContext(null, { quiet: true });
  const base = Tracks.LIST.find((d) => d.id === "madrid");
  const def = Object.assign({}, base, {
    scenery(api) {
      for (const side of [-1, 1]) {
        api.guardrail(0.48, 0.88, side, 4.8);
        api.guardrail(0.98, 0.06, side, 4.8);
      }
    },
  });
  const t = Tracks.build(def), pit = t.pit;
  let checked = 0;
  const open = [];
  for (let k = 0; k < t.n; k++) {
    const f = k / t.n;
    if (!(f > 0.985 || f < 0.055)) continue;
    for (const side of [1, -1]) {
      if (pit && pit.keep && pit.keep[k] > 0 && pit.side === side) continue;   // the pit wall owns it
      checked++;
      const bar = side > 0 ? t.barR[k] : t.barL[k];
      if (!(bar < t.hw[k] + 8.99)) open.push(`k${k} side ${side}`);
    }
  }
  assert.ok(checked > 50, `only ${checked} node sides checked`);
  assert.deepEqual(open, [], "every non-pit node side inside the wrapping guardrail has a barrier");
});

test("one tree per spot", () => {
  // Planted, not grepped: the old pin counted two `if (spotTaken(..)) return;`
  // lines and stayed green with spotTaken() answering false — every repeat
  // planting then drew a second tree into the first. Both pine() and tree()
  // must refuse a spot either of them already holds, and still plant elsewhere.
  const { buildContext: vmContext } = require("../../tools/lib/track-build-vm.cjs");
  const env = vmContext();
  const base = env.Tracks.LIST.find((d) => d.id === "bahrain");
  const emitted = {};
  const FOL = [0.2, 0.4, 0.2];
  const def = Object.assign({}, base, {
    scenery(api) {
      const k = Math.round(api.n * 0.3), kB = (k + 40) % api.n, kC = (k + 80) % api.n;
      const run = (what, fn) => { const from = env.mark(); fn(); emitted[what] = env.prims.length - from; };
      run("tree A", () => api.tree(k, 1, 30, 12, FOL));
      run("tree A again", () => api.tree(k, 1, 30, 12, FOL));
      run("pine on A", () => api.pine(k, 1, 30, 12, FOL));
      run("tree B", () => api.tree(kB, 1, 30, 12, FOL));
      run("pine C", () => api.pine(kC, 1, 30, 12, FOL));
      run("tree on C", () => api.tree(kC, 1, 30, 12, FOL));
      run("pine on C again", () => api.pine(kC, 1, 30, 12, FOL));
    },
  });
  env.release(env.Tracks.build(def, {}));
  for (const first of ["tree A", "tree B", "pine C"])
    assert.ok(emitted[first] > 0, `${first} on an empty spot must plant (${emitted[first]} prims)`);
  for (const repeat of ["tree A again", "pine on A", "tree on C", "pine on C again"])
    assert.equal(emitted[repeat], 0, `${repeat}: a second tree on a planted spot is one tree drawn twice`);
});

test("a pine the guards refuse holds no spot: a neighbour 0.5 m away still stands (#5699 row 18)", () => {
  // pine() reserved its TREE_GAP spot BEFORE the onTrack crown guard returned, so a suppressed pine blocked every
  // neighbour within 1 m. A 40 m pine 5 m off the edge (its 9 m crown reaches the road) is refused; a 4 m pine
  // 0.5 m further out must plant exactly as it does on an empty stretch.
  const { buildContext: vmContext } = require("../../tools/lib/track-build-vm.cjs");
  const env = vmContext();
  const base = env.Tracks.LIST.find((d) => d.id === "bahrain");
  const emitted = {};
  const FOL = [0.2, 0.4, 0.2];
  const def = Object.assign({}, base, {
    scenery(api) {
      const k = Math.round(api.n * 0.3);
      const run = (what, fn) => { const from = env.mark(); fn(); emitted[what] = env.prims.length - from; };
      run("tall", () => api.pine(k, 1, 5, 40, FOL));
      run("short", () => api.pine(k, 1, 5.5, 4, FOL));
      run("short again", () => api.pine(k, 1, 5.5, 4, FOL));
      run("control", () => api.pine((k + 60) % api.n, 1, 5.5, 4, FOL));
    },
  });
  env.release(env.Tracks.build(def, {}));
  assert.equal(emitted.tall, 0, "the 40 m crown reaches the road: suppressed");
  assert.equal(emitted.short, emitted.control, "the neighbour plants as on an empty stretch");
  assert.ok(emitted.short > 0);
  assert.equal(emitted["short again"], 0, "a pine that LANDED does reserve its spot");
});

test("a facade draws no rail on its bottom face", () => {
  // The rail at i=0 sits exactly on the section's base, so on every stacked
  // massing it lands in the plane of the rail on the section below.
  assert.match(read("js/track/scenery/facade.js"), /if \(!simple\) for \(let i = 2; i <= rowN; i \+= 2\)/,
    "the facade rail loop must start at 2, not 0");
});

test("a ferris wheel staggers its members either side of the wheel plane", () => {
  // A flat wheel puts all 32 members on one plane: every joint fights.
  for (const p of ["js/track/scenery/structures.js", "js/circuits/scenery/vegas.js"])
    assert.match(read(p), /i % 2 \? 0\.06 : -0\.06/, `${p} must alternate its strut axis offset`);
});

test("layered spectator banks cannot coincide", () => {
  // The separation is a per-CALL slot, not a hash of opts.h. The hash looked
  // stable and was a chaotic map: okayama's 6.0/2.8 clayCut pair landed 1.6 mm
  // apart on it while its 6.5/3.0 pair landed 18 mm apart. Both axes must move
  // — the gap alone leaves two identical ladders' END CAPS on one plane, which
  // is where 400 of okayama's coplanar pairs lived (2026-09-22).
  const src = read("js/track/scenery/stands.js");   // spectatorHill moved from nature.js (#9286 m1)
  assert.match(src, /const slot = hillSeq\+\+ % 5, SEP = TrackGeom\.MIN_SEP;/,
    "spectatorHill must take a deterministic per-call slot");
  assert.match(src, /gap \+= 0\.017 \+ slot \* SEP;/,
    "the slot must nudge the bank OUTWARD across the road");
  assert.match(src, /const sShift = 0\.007 \+ \(\(slot \* 2\) % 5\) \* SEP;/,
    "and ALONG the road, on a different permutation of the same positions");
});

test("abutting runs do not emit their seam node twice", () => {
  // along() is closed at both ends, so a wall painted as a chain of coloured
  // blocks emits the shared node once per block — byte-identical panels, the
  // purest z-fight. jeddah's six-block canyon measured 73 same-facing coplanar
  // pairs that way (2026-09-22). The tag is the emitter's geometric identity;
  // every along-based emitter in structures.js passes one, and concreteCanyon
  // passes one that deliberately omits the stripe colour (the plain slab
  // underneath is what duplicates).
  const src = read("js/track/scenery/structures.js");
  const stands = read("js/track/scenery/stands.js");
  assert.match(src, /const along = \(s0, s1, stepM, fn, tag\) =>/,
    "along must take a seam tag");
  assert.match(src, /if \(seen\.has\(k\)\) continue;/,
    "and skip a node it has already walked under that tag");
  const tagged = (src + "\n" + stands).match(/^ {6}\}, `[a-zA-Z]+\|/gm) || [];
  assert.ok(tagged.length >= 9,
    `every along-based emitter must pass a tag — found ${tagged.length}`);
  assert.match(read("js/track/scenery/identity.js"), /\}, `canyon\|\$\{side\}\|\$\{gap\}/,
    "concreteCanyon must pass a seam tag");
});

test("along + wrapped helpers stay on the authored span (imola / spa)", () => {
  // BUGS.md S1: transformSceneryApi remapped along via sceneryRange(+shift), then
  // handed engine-frame k to the callback while wrapped anchor/tree/place applied
  // sceneryNode(+shift) again. Mid-span displacement was ~1.8 km (imola) / ~277 m
  // (spa). Authored-frame k to the callback keeps mid within tens of metres of
  // K((s0+s1)/2) — a curved span average, not a double-shift lap away.
  const Tracks = buildContext();
  for (const [id, s0, s1, maxM] of [
    ["imola", 0.30, 0.38, 120],
    ["spa", 0.015, 0.028, 40],
  ]) {
    const base = Tracks.LIST.find((d) => d.id === id);
    assert.ok(base, id);
    let dist = Infinity;
    const def = Object.assign({}, base, {
      scenery(api) {
        const mid = (s0 + s1) / 2;
        const auth = api.anchor(api.K(mid), 1, 15);
        let n = 0, sx = 0, sz = 0;
        api.along(s0, s1, 40, (k) => {
          const a = api.anchor(k, 1, 15);
          sx += a.c[0]; sz += a.c[2]; n++;
        });
        assert.ok(n > 0, `${id} along walked nodes`);
        dist = Math.hypot(sx / n - auth.c[0], sz / n - auth.c[2]);
      },
    });
    Tracks.build(def);
    assert.ok(dist < maxM,
      `${id} along mid vs K(mid) dist=${dist.toFixed(1)} m (old double-shift was hundreds–thousands)`);
  }
});

test("transformSceneryApi along hands authored-frame k via sceneryNodeToAuthored", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/track/scenery/api-wrap.js"), "utf8");
  const i = src.indexOf("function transformSceneryApi(");
  assert.ok(i >= 0);
  const end = src.indexOf("\n  function ", i + 1);
  const chunk = src.slice(i, end > i ? end : i + 8000);
  assert.match(chunk, /w\.along = \(s0, s1, stepM, fn, tag\) =>/,
    "along must be wrapped");
  assert.match(chunk, /TrackSpace\.sceneryNodeToAuthored\(def, kEng, n\)/,
    "callback k must be converted back to authored frame before helpers see it");
  assert.match(chunk, /w\.every = \(m, fn\) =>/,
    "every must be wrapped the same way as along");
  assert.match(chunk, /api\.every\(m, \(kEng\) => fn\(TrackSpace\.sceneryNodeToAuthored\(def, kEng, n\)\)\)/,
    "every's callback k must be authored-frame before pine/marshalPost shift again");
});

test("tyreWall tecpro/airfence model keys carry the colours their bodies are drawn in", () => {
  // The tecpro/airfence body is painted `cap`, its top strip `tyre`; the stack key
  // named only `tyre` and the cap key only `cap`, so the first wall paint was
  // reused by every later wall of the circuit (Austin red, yellow and blue walls
  // all drew red).
  const Tracks = buildContext();
  const keys = (id) => [...Tracks.build(Tracks.LIST.find((d) => d.id === id)).graph.models.keys()]
    .filter((k) => k.startsWith("tyre-"));
  for (const [id, style, caps] of [["cota", "tecpro", 3], ["abudhabi", "airfence", 3], ["qatar", "airfence", 2]]) {
    const k = keys(id).filter((x) => x.includes(`|${style}|`) || x.endsWith(`|${style}`));
    const stacks = k.filter((x) => x.startsWith("tyre-stack|")), tops = k.filter((x) => x.startsWith("tyre-cap|"));
    assert.equal(stacks.length, caps, `${id}: one ${style} body per cap colour: ${stacks.join(" ; ")}`);
    // The strip is one box in one colour, so it takes the tint from the node (#7386): one model whatever the colour.
    assert.equal(tops.length, 1, `${id}: one shared top strip: ${tops.join(" ; ")}`);
    assert.ok(stacks.every((x) => x.split("|").length === 4), `${id}: the body key names tyre AND cap`);
  }
});

test("abudhabi Yas hotel bridges are pale steel, not near-black (#2258)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/abudhabi.js"), "utf8");
  const rows = [...src.matchAll(/id: "(yas-hotel-bridge-[a-z]+)"[\s\S]*?col: \[([^\]]+)\]/g)];
  assert.equal(rows.length, 2, "main + forward bridge rows");
  for (const [, id, col] of rows) {
    const rgb = col.split(",").map(Number);
    const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
    assert.ok(mean >= 0.4 && mean <= 0.65, `${id} albedo ${mean.toFixed(2)} should be pale steel (0.4-0.65)`);
  }
});

test("conifer, kerb strips and bowl walls forced onto the road are counted, not dropped silently (#7243 member 2)", () => {
  const { buildContext: vmContext } = require("../../tools/lib/track-build-vm.cjs");
  const env = vmContext();
  const base = env.Tracks.LIST.find((d) => d.id === "bahrain");
  const def = Object.assign({}, base, {
    scenery(api) {
      const k = Math.round(api.n * 0.3), k2 = Math.round(api.n * 0.5);
      api.conifer(k, 1, -2, 10, [0.1, 0.3, 0.1]);          // lateral -2: the trunk stands in the carriageway
      api.bankedKerbStrip(k2, k2 + 6, 1, { saferGap: -3 }); // safer strip 3 m inside the road
      api.bowlSeatWall(k, k + 6, 1, -2, {});               // seating mass over the tarmac
    },
  });
  const track = env.Tracks.build(def, {});
  const c = { ...track.modelDiagnostics.suppressedCounts };
  env.release(track);
  assert.ok(c.conifer >= 1, `conifer on the road is counted (${JSON.stringify(c)})`);
  assert.ok(c.saferStrip >= 1, `safer strip on the road is counted (${JSON.stringify(c)})`);
  assert.ok(c.bowlSeatWall >= 1, `bowl wall on the road is counted (${JSON.stringify(c)})`);
});

test("silverstone's control-tower cab glass faces outward (#16452)", () => {
  // The cab walls lean out as they rise. A facing reference on the ground turned all of them inward, so the
  // near glass was culled and the cab read as an open shell.
  const { buildContext: vmContext } = require("../../tools/lib/track-build-vm.cjs");
  const env = vmContext(), orig = env.sandbox.TrackScenery.silverstone, walls = [];
  env.sandbox.TrackScenery.silverstone = (api) => orig({ ...api, modelGroup: (id, bounds, draw, opts) =>
    api.modelGroup(id, bounds, (stage) => {
      const from = stage.pos.length;
      draw(stage);
      if (id !== "silverstone-control-tower") return;
      const { center: c, basis: [r, u, t] } = bounds;
      const dot = (v, w) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
      for (let i = from; i < stage.pos.length; i += 3) {
        const p = [0, 1, 2].map((j) => stage.pos[i + j] - c[j]), n = [0, 1, 2].map((j) => stage.nrm[i + j]);
        const h = dot(p, u) + bounds.size[1] / 2, tilt = dot(n, u);
        if (h < 24.6 || h > 27.9 || Math.abs(Math.abs(tilt) - 0.153) > 0.01) continue;   // only the leaning walls
        walls.push(dot(p, r) * dot(n, r) + dot(p, t) * dot(n, t));
      }
    }, opts) });
  env.release(env.Tracks.build(env.Tracks.LIST.find((d) => d.id === "silverstone"), {}));
  assert.ok(walls.length >= 4 * 4 * 4, `four walls of glass and mullions are measured (${walls.length} vertices)`);
  assert.equal(walls.filter((out) => out <= 0).length, 0, "every cab wall faces away from the tower's axis");
});
