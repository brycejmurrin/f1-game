// Landed-placement bookkeeping (#7243 member 3, hunt #7213 rows 4+5): an
// emitter records, blocks and claims only what ships.
//   3a marshalPost / billboard read ctx.instance's landed count: a dropped
//      instance leaves no note, no blockAt and (marshalPost) no panel or lamp;
//   3c building(): a refused section after the plinth still blocks and claims
//      the footprint the plinth stands on; with nothing standing the note goes;
//   3d wall(): `alt` is part of the dedupe key, so two runs that differ only
//      in it both emit.
// (3b, tree()'s check-then-reserve, is pinned in scenery-engine-order.test.mjs.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";


function sandbox(files, globals = {}) {
  const sb = { Math, Map, Set, Object, Array, JSON, Number, Infinity, isFinite, Float32Array, Float64Array, Uint8Array, ...globals };
  sb.window = sb;
  vm.createContext(sb);
  seedLog(sb);
  const list = ["js/core/mat4.js", "js/track/core/geom.js", "js/track/scenery/guards.js", ...files];
  const modelsAt = list.indexOf("js/track/scenery/models.js");
  if (modelsAt >= 0 && !list.includes("js/track/scenery/geo-buffers.js")) list.splice(modelsAt, 0, "js/track/scenery/geo-buffers.js");
  for (const f of list)
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb;
}

function harness(over = {}) {
  const rec = { notes: [], unnoted: [], blocks: [], masses: [], instances: [] };
  const base = (TG) => ({
    out: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    glassBuf: { pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0 },
    track: {}, def: { id: "stub", street: false }, theme: "neutral", n: 100, ds: 4,
    hw: new Float32Array(100).fill(6), px: new Float32Array(100), py: new Float32Array(100),
    pz: Float32Array.from({ length: 100 }, (_, k) => k * 4),
    NIGHT: false, MAT: TG.MAT, lod: (x) => x, seat: { prism: () => {} },
    addBox: TG.addBox, addCyl: TG.addCyl, addCone: TG.addCone, addFrustum: TG.addFrustum,
    addPrism: TG.addPrism, addPyramid: TG.addPyramid, RAW: TG,
    post() {}, recordBarrier() {}, indexBarrier() {},
    groundYAt: () => 0, terrainYAt: () => 0, onTrack: () => false, overheadSpan: () => true, rejBox: () => false,
    massBlocked: () => false, treeInFootprint: () => false, reserveEmittedSolid() {},
    hash: () => 0.5, cross: TG.cross, norm: TG.norm, vadd: TG.vadd,
    anchor: (k, side, gap) => ({ c: [side * (6 + gap), 0, k * 4], r: [1, 0, 0], u: [0, 1, 0], t: [0, 0, 1] }),
    kitOf: (_key, def) => def, noteSuppressed() {}, noteSpan() {},
    note: (kind, c, sz, meta) => { const r = { kind, c, sz, meta }; rec.notes.push(r); return r; },
    unnote: (r) => rec.unnoted.push(r),
    blockAt: (...a) => rec.blocks.push(a),
    massAdd: (...a) => rec.masses.push(a),
    instance: (key, _place, build, meta) => {
      rec.instances.push({ key, meta });
      build({ mat() {}, box() {}, prism() {}, cyl() {}, frustum() {}, cone() {} });
      return 1;
    },
  });
  return { rec, ctx: (TG) => Object.assign(base(TG), typeof over === "function" ? over(rec, TG) : over) };
}

function structures(over) {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  const h = harness(over), ctx = h.ctx(sb.TrackGeom);
  return { S: sb.SceneryStructures.create(ctx), ctx, ...h.rec };
}

function city(over) {
  const sb = sandbox(["js/track/scenery/models.js", "js/track/scenery/facade.js", "js/track/scenery/city.js"],
    { TrackSceneryData: {}, TrackGraph: { NODE_COLOR: [1, 1, 1] } });
  const h = harness(over), ctx = h.ctx(sb.TrackGeom);
  return { C: sb.SceneryCity.create(ctx), ctx, ...h.rec };
}

test("3a: a marshalPost whose instance lands 0 leaves no note, block or panel vertices", () => {
  const dropped = structures({ instance: () => 0 });
  dropped.S.marshalPost(10, 1, 4);
  assert.equal(dropped.notes.length, 1, "noted before the instance");
  assert.deepEqual(dropped.unnoted, dropped.notes, "the dropped post's note is taken back");
  assert.equal(dropped.blocks.length, 0, "no blockAt in front of empty ground");
  assert.equal(dropped.ctx.out.pos.length, 0, "no flag panel or lamp vertices");

  const landed = structures();
  landed.S.marshalPost(10, 1, 4);
  assert.equal(landed.unnoted.length, 0, "a landed post keeps its note");
  assert.equal(landed.blocks.length, 1, "and blocks the car");
  assert.ok(landed.ctx.out.pos.length > 0, "and emits its panel");
});

test("3a: a billboard with nothing landed leaves no note or block", () => {
  const dropped = city({ instance: () => 0 });
  dropped.C.billboard(10, 1, 4, 8, 3, [0.9, 0.8, 0.2], { style: "panel" });
  assert.equal(dropped.notes.length, 1);
  assert.deepEqual(dropped.unnoted, dropped.notes, "the dropped board's note is taken back");
  assert.equal(dropped.blocks.length, 0, "no blockAt for a board that is not there");

  const landed = city();
  landed.C.billboard(10, 1, 4, 8, 3, [0.9, 0.8, 0.2], { style: "panel" });
  assert.equal(landed.unnoted.length, 0);
  assert.equal(landed.blocks.length, 1);
});

test("3c: a refused first section still blocks and claims the plinth that ships", () => {
  const massOnly = (land) => () => ({
    instance: (_key, _place, build, meta) => (meta && meta.kind === "buildingMass" ? land : 1),
  });
  const plinth = city(massOnly(0)());
  plinth.C.building(10, 1, 20, 12, 24, 10, { arch: "flat" });
  assert.ok(plinth.ctx.out.pos.length > 0, "the plinth shipped");
  assert.equal(plinth.blocks.length, 1, "a car stops at the plinth");
  assert.equal(plinth.masses.length, 1, "later masses yield to its footprint");
  assert.equal(plinth.unnoted.length, 0, "the building record stays: something stands");

  const nothing = city({ instance: () => 0, addBox: () => false });
  nothing.C.building(10, 1, 20, 12, 24, 10, { arch: "flat" });
  assert.equal(nothing.blocks.length + nothing.masses.length, 0, "nothing stands, nothing blocks");
  assert.deepEqual(nothing.unnoted, nothing.notes, "and the record goes back");

  // setback: the lower storey landed, the upper one refused → still solid.
  let calls = 0;
  const upper = city({ instance: (_k, _p, _b, meta) => (meta && meta.kind === "buildingMass" ? (calls++ ? 0 : 1) : 1) });
  upper.C.building(10, 1, 20, 12, 60, 10, { arch: "setback" });
  assert.equal(upper.blocks.length, 1, "a landed lower storey blocks");
  assert.equal(upper.masses.length, 1);

  const whole = city();
  whole.C.building(10, 1, 20, 12, 24, 10, { arch: "flat" });
  assert.equal(whole.blocks.length, 1, "a standing building blocks once");
  assert.equal(whole.masses.length, 1);
});

test("#9486 m1: a motorhome whose first box is refused un-notes its record", () => {
  const refused = city({ addBox: () => false });
  refused.C.motorhome(10, 1, 4, 6, 4, 14, { wall: [0.8, 0.8, 0.8] });
  assert.equal(refused.notes.length, 1, "noted before the first box");
  assert.deepEqual(refused.unnoted, refused.notes, "nothing stands: the record goes back");

  const landed = city();
  landed.C.motorhome(10, 1, 4, 6, 4, 14, { wall: [0.8, 0.8, 0.8] });
  assert.equal(landed.unnoted.length, 0, "a standing motorhome keeps its record");
});

test("#9486 m2: a neonTower whose second section is refused still blocks once and resets _mat", () => {
  const w = 10, d = 10;
  const t = city((_rec, TG) => ({
    // podium: the wide base lands, the slender tower above (w*0.7) is refused.
    addBox: (o, c, sz, ...rest) => (Math.abs(sz[0] - w * 0.7) < 1e-6 && Math.abs(sz[2] - d * 0.7) < 1e-6 ? false : TG.addBox(o, c, sz, ...rest)),
  }));
  const stood = t.C.neonTower(10, 1, 20, w, 60, d, [1, 0, 1], "podium", null, 0);
  assert.equal(stood, true, "the podium shipped");
  assert.ok(t.ctx.out.idx.length > 0);
  assert.equal(t.blocks.length, 1, "a car stops at the standing podium");
  assert.equal(t.ctx.out._mat, 0, "METAL does not leak onto the next emitter");

  const whole = city();
  whole.C.neonTower(10, 1, 20, w, 60, d, [1, 0, 1], "podium", null, 0);
  assert.equal(whole.blocks.length, 1, "a whole tower blocks once");
  assert.equal(whole.ctx.out._mat, 0);

  const none = city({ addBox: () => false });
  assert.equal(none.C.neonTower(10, 1, 20, w, 60, d, [1, 0, 1], "podium", null, 0), false);
  assert.equal(none.blocks.length, 0, "nothing stands, nothing blocks");
});

test("3d: two wall() runs that differ only in alt both emit", () => {
  const h = structures();
  h.S.wall(0.1, 0.2, 1, 3, 1, null, 0.5);
  const first = h.instances.length;
  assert.ok(first > 0, "the first wall emits");
  h.S.wall(0.1, 0.2, 1, 3, 1, null, 0.5);
  assert.equal(h.instances.length, first, "an identical re-cover is still dropped");
  h.S.wall(0.1, 0.2, 1, 3, 1, null, 0.5, 0.06);
  assert.ok(h.instances.length > first, "the alt run is a different wall and emits");
  assert.ok(h.instances.slice(first).some((i) => i.key.startsWith("wall|0.56|")), "with its thicker alternate slabs");
});

// #12422: a dependent piece is emitted only once the guard that decides its
// parent has passed (D1 bowl roof, D2 marshalPost-hi, D3 fence run start).
test("#12422 D1: a tieredBowl whose every tier is refused builds no roof", () => {
  const boxes = [];
  const h = structures((_rec, TG) => ({
    // Refuse every riser (tierDepth 5.6 * 0.93 wide); let anything else through,
    // so the roof's own independent rejBox would pass.
    rejBox: (_c, sz) => Math.abs(sz[0] - 5.6 * 0.93) < 1e-6, indexSolid() {},
    addBox: (o, c, sz, ...rest) => { boxes.push(sz.slice()); return TG.addBox(o, c, sz, ...rest); },
  }));
  h.S.tieredBowl(0.2, 0.3, 1, 6, { tiers: 3, roof: true });
  assert.equal(boxes.filter((sz) => Math.abs(sz[0] - 5.6 * 1.3) < 1e-6).length, 0, "no roof over no seating");
  assert.equal(boxes.length, 0, "and nothing else either");

  const roofBoxes = [];
  const landed = structures((_rec, TG) => ({
    indexSolid() {},
    addBox: (o, c, sz, ...rest) => { roofBoxes.push(sz.slice()); return TG.addBox(o, c, sz, ...rest); },
  }));
  landed.S.tieredBowl(0.2, 0.3, 1, 6, { tiers: 3, roof: true });
  assert.ok(roofBoxes.some((sz) => Math.abs(sz[0] - 5.6 * 1.3) < 1e-6), "a bowl with seating keeps its roof");
});

function structuresHi(over) {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"],
    { TrackModels: { propsHi: () => true } });
  const h = harness(over), ctx = h.ctx(sb.TrackGeom);
  return { S: sb.SceneryStructures.create(ctx), ctx, ...h.rec };
}

test("#12422 D2: a marshalPost whose hut is refused under HI ships no marshalPost-hi", () => {
  const dropped = structuresHi((rec) => ({
    instance: (key, _place, _build, meta) => { rec.instances.push({ key, meta }); return key.startsWith("marshalPost|") ? 0 : 1; },
  }));
  dropped.S.marshalPost(10, 1, 4);
  assert.equal(dropped.instances.filter((i) => i.key.startsWith("marshalPost-hi|")).length, 0, "no HI extras for a dropped hut");
  assert.deepEqual(dropped.unnoted, dropped.notes, "and the record goes back");

  const landed = structuresHi();
  landed.S.marshalPost(10, 1, 4);
  assert.equal(landed.instances.filter((i) => i.key.startsWith("marshalPost-hi|")).length, 1, "a landed hut keeps its HI extras");
});

test("#12422 D3: a fence whose first node is on the road records no run-start end on an interior node", () => {
  // A street-style strided fence line (one strideAt, so one fence tag): 20 m
  // strides before k=30, 4 m from there. Run B starts at k=30, which is on the
  // road; its first SURVIVING node is the interior k=31. Run C then ends at
  // k=29 and its end sheet reaches up to 5 nodes ahead, trimming against the
  // first run-start (`back`) end it finds there. B started nowhere, so C's last
  // sheet must be as long as with no B at all.
  const strideAt = (k) => (k < 30 ? 20 : 4);
  const lastSheet = (withB) => {
    let road = false;
    const h = structures((rec) => ({
      onTrack: (_x, z) => road && Math.abs(z - 30 * 4) < 1e-6,
      instance: (key, place, _build, meta) => { rec.instances.push({ key, place, meta }); return 1; },
    }));
    if (withB) { road = true; h.S.fence(0.30, 0.40, 1, 3, 2, null, { strideAt }); road = false; }
    const before = h.instances.length;
    h.S.fence(0.19, 0.29, 1, 3, 2, null, { strideAt });
    const sheets = h.instances.slice(before).filter((i) => i.key.startsWith("fence-mesh|"));
    return sheets[sheets.length - 1];
  };
  const alone = lastSheet(false), afterRefused = lastSheet(true);
  assert.equal(afterRefused.meta.k, 29);
  assert.equal(afterRefused.place.s[2], alone.place.s[2], "C's end sheet is not trimmed against B's interior node");
});

// #12627 A1: ONE full-lap predicate. along() and fence() read
// SceneryStructures.fullLap; build-props' scanBarrier/indexSolid read it too.
// Their old |s1-s0| >= 1-1e-9 form called 0 → 0.9996 (n=1000) a one-node span
// while along() laid n-1 nodes of wall: a lap of barrier with no driving limit.
test("A1: fullLap is the one full-lap predicate (rounds to one node, > half a lap apart)", () => {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  const { fullLap } = sb.SceneryStructures;
  assert.equal(fullLap(0, 1, 1000), true);
  assert.equal(fullLap(0, 0.9996, 1000), true, "rounds to node 1000 ≡ 0, a whole lap of wall");
  assert.equal(fullLap(-0.0002, 0.9998, 1000), true);
  assert.equal(fullLap(0.2, 0.2001, 1000), false, "a sub-node span is not a surprise full lap");
  assert.equal(fullLap(0.2, 0.7, 1000), false);
});

test("A1: recordBarrier(0, 1-ε) tightens the same nodes as recordBarrier(0, 1) on a built circuit", async () => {
  const { createRequire } = await import("node:module");
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const lim = (s1) => {
    const Tracks = buildContext();
    const def = Tracks.LIST.find((d) => d.id === "montreal");   // a full-lap-barrier circuit, pinned
    let changed = null, n = 0;
    def.scenery = (api) => {
      n = api.n;
      const bar = api.track.barR, before = Float32Array.from(bar);
      bar.fill(1e3);                    // open limit: every node the scan reaches tightens
      // Engine-frame call, like models.js / stands.js make: with the start-line
      // shift in place the api would wrap 1-ε to a sub-node span on its own.
      const shift = def._sceneryShift;
      def._sceneryShift = 0;
      try { api.recordBarrier(0, s1(n), 1, 4); } finally { def._sceneryShift = shift; }
      changed = [...bar].map((v) => v !== 1e3);
      bar.set(before);
    };
    Tracks.build(def);
    return { changed, n };
  };
  const whole = lim(() => 1);
  const short = lim((n) => 1 - 0.4 / n);   // rounds to node n ≡ 0: the same full lap
  assert.ok(whole.changed.filter(Boolean).length > whole.n / 2, "a lap-long barrier tightens most of the lap");
  assert.deepEqual(short.changed, whole.changed);
});

// #12687: the four walks that kept the old |s1-s0| >= 1-1e-9 form now read the
// one predicate (SceneryStructures.fullLap in the scenery bundle, TrackSpace.fullLap
// in the boot band for core/). Each case: a 0.9996-lap span (n=1000) is the whole
// lap, as a true 0 → 1 lap is.
test("#12687: TrackSpace.fullLap matches SceneryStructures.fullLap; sceneryRange(…, n) widens a node-rounded lap", () => {
  const sb = sandbox(["js/track/core/space.js", "js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  const cases = [[0, 1], [0, 0.9996], [-0.0002, 0.9998], [0.2, 0.2001], [0.2, 0.7], [0.9996, 0], [0.3, 0.2996]];
  for (const [a, b] of cases)
    assert.equal(sb.TrackSpace.fullLap(a, b, 1000), sb.SceneryStructures.fullLap(a, b, 1000), `${a}→${b}`);
  const def = { id: "stub" };
  assert.deepEqual({ ...sb.TrackSpace.sceneryRange(def, 0, 0.9996, 1000) }, { s0: 0, s1: 1 }, "with n: the whole lap");
  assert.deepEqual({ ...sb.TrackSpace.sceneryRange(def, 0, 1) }, { s0: 0, s1: 1 }, "an exact lap needs no n");
  assert.notDeepEqual({ ...sb.TrackSpace.sceneryRange(def, 0.2, 0.7, 1000) }, { s0: 0, s1: 1 });
});

test("#12687: guards lapRuns(n).mark(0, 0.9996) covers every node, as mark(0, 1) does", () => {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js"]);
  const n = 1000;
  for (const s1 of [1, 0.9996]) {
    const runs = sb.SceneryGuards.lapRuns(n);
    runs.mark(0, s1, 1);
    let lit = 0;
    for (let k = 0; k < n; k++) if (runs.covered(k, 0, 1)) lit++;
    assert.equal(lit, n, `mark(0, ${s1}) covers the whole lap`);
  }
  const short = sb.SceneryGuards.lapRuns(n);
  short.mark(0.2, 0.2001, 1);
  assert.equal(short.covered(500, 0, 1), false, "a sub-node run stays one node");
});

test("#12687: waterBand(0, 0.9996) rasterises the same lap band as waterBand(0, 1)", () => {
  const sb = sandbox(["js/track/scenery/data.js", "js/track/scenery/stands.js", "js/track/scenery/structures.js", "js/track/scenery/water.js"]);
  const n = 1000, R = 1000 / Math.PI;   // a 2 km circle, ds ≈ 2 m
  const px = new Float64Array(n), pz = new Float64Array(n), rx = new Float64Array(n), rz = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n;
    px[k] = R * Math.cos(a); pz[k] = R * Math.sin(a); rx[k] = Math.cos(a); rz[k] = Math.sin(a);
  }
  const band = (s1) => {
    let quads = 0;
    const W = sb.SceneryWater.create({
      track: { rx, rz }, n, ds: 2, px, py: new Float64Array(n), pz, hw: new Float64Array(n).fill(6), pyMin: 0,
      waterBuf: { pos: [] }, emit: (buf) => { quads++; buf.pos.push(0, 0, 0); },
      onTrack: () => false, waterLevelY: () => 0, finiteVec: () => true, models: {},
      diagnostics: { emitted: [], suppressed: [], invalid: [] },
    });
    W.waterBand(0, s1, 1, 4, 20, 12, [0, 0.2, 0.4]);
    return quads;
  };
  const whole = band(1);
  assert.ok(whole > 100, `a lap band emits ${whole} quads`);
  assert.equal(band(0.9996), whole);
});

test("#12687: a def.kerbStrips span of 1-ε marks the same nodes as 0 → 1 on a built circuit", async () => {
  const { createRequire } = await import("node:module");
  const { buildContext } = createRequire(import.meta.url)("../../tools/track/verify-track.cjs");
  const Tracks = buildContext(null, { quiet: true });
  const base = Tracks.LIST.find((d) => d.id === "montreal");   // a start-line shift: the wrap lands mid-lap
  const n = Tracks.build(Object.assign({}, base, { kerbStrips: [] })).n;
  const mask = (s1) => [...Tracks.build(Object.assign({}, base, { kerbStrips: [[0, s1, 1]] })).kerbStripR];
  const whole = mask(1), short = mask(1 - 0.4 / n);
  assert.ok(whole.every(Boolean), "a lap strip marks every node");
  assert.deepEqual(short, whole);
});
