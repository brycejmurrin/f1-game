// The pit-stop kit mesh (CarMesh.getCrewMesh) is cached per team COLOUR, and
// a livery editor or custom team mints a new colour per edit. The cache had
// no cap and no free, so every colour ever shown kept its GPU buffers for the
// page's life. It is now FIFO-capped like getAeroFlap, and an evicted mesh is
// handed to gfx.freeMesh. Runs the real js/car/car-mesh.js in a node vm with
// a counting gfx stub and a minimal GaragePrims.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { carDrawVm, runInVm } from "../helpers/car-draw-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const RIG = fs.readFileSync(path.join(ROOT, "js/car/cockpit-rig.js"), "utf8");
const SRC = fs.readFileSync(path.join(ROOT, "js/car/car-mesh.js"), "utf8");

function load() {
  const made = [], freed = [];
  const ctx = {
    Log: { info() {}, warn() {}, error() {} },
    GaragePrims: { block(out) { out.pos.push(0, 0, 0); out.idx.push(out.idx.length); } },
  };
  vm.createContext(ctx);
  vm.runInContext(RIG, ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(SRC + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
  const gfx = {
    createMesh(d) { const m = { id: made.length, verts: d.pos.length / 3, d }; made.push(m); return m; },
    freeMesh(m) { freed.push(m); },
  };
  ctx.CarMesh.init(gfx);
  return { CarMesh: ctx.CarMesh, made, freed };
}
const colour = (i) => [(i % 100) / 100, Math.floor(i / 100) / 100, 0.5];

test("a colour is built once and reused", () => {
  const { CarMesh, made, freed } = load();
  const a = CarMesh.getCrewMesh([0.1, 0.2, 0.3]);
  assert.ok(a && a.verts > 0);
  assert.equal(a._crewPeople, CarMesh.CREW_PEOPLE, "people count is stamped on the mesh");
  assert.equal(CarMesh.CREW_PEOPLE, 6, "six figures: four gunmen + two jack ops");
  assert.equal(CarMesh.getCrewMesh([0.1, 0.2, 0.3]), a);
  // Same 0.01 key resolution as before the cap.
  assert.equal(CarMesh.getCrewMesh([0.101, 0.2, 0.3]), a);
  assert.equal(made.length, 1);
  assert.equal(freed.length, 0);
});

test("the cache is capped and frees the OLDEST colour's mesh", () => {
  const { CarMesh, made, freed } = load();
  const N = 200;
  for (let i = 0; i < N; i++) CarMesh.getCrewMesh(colour(i));
  assert.equal(made.length, N);
  const live = made.length - freed.length;
  assert.ok(live > 0 && live <= 64, `live crew meshes ${live} — the cache is not capped`);
  assert.equal(freed[0], made[0], "FIFO: the first colour is freed first");
  assert.equal(new Set(freed).size, freed.length, "a mesh was freed twice");
  // The newest colour is still resident (no rebuild).
  CarMesh.getCrewMesh(colour(N - 1));
  assert.equal(made.length, N);
  // An evicted colour is rebuilt, not returned freed.
  const again = CarMesh.getCrewMesh(colour(0));
  assert.equal(made.length, N + 1);
  assert.equal(new Set(freed).has(again), false, "the re-minted colour is live, not freed");
});

test("no GaragePrims: nothing is built or cached", () => {
  const ctx = { Log: { info() {} } };
  vm.createContext(ctx);
  vm.runInContext(RIG, ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(SRC + "\n;this.CarMesh = CarMesh;", ctx);
  let n = 0;
  ctx.CarMesh.init({ createMesh() { n++; return {}; }, freeMesh() {} });
  assert.equal(ctx.CarMesh.getCrewMesh([0.1, 0.1, 0.1]), null);
  assert.equal(n, 0);
});

// ── wheel spin blur (2026-10-01) ─────────────────────────────────────────────
test("the spin-blur disc is one shared two-sided annulus, built once, hub dark and lip light", () => {
  const { CarMesh, made } = load();
  const a = CarMesh.getSpinDisc();
  assert.equal(CarMesh.getSpinDisc(), a, "built once and reused");
  assert.equal(made.filter((m) => m === a).length, 1);
  // 24 segments x 4 vertices, in the wheel plane (x = 0), both windings so it
  // reads from either side of the wheel; inner ring darker than the outer.
  assert.equal(a.verts, 24 * 4);
  assert.equal(a.d.idx.length, 24 * 12);
  let inner = 0, outer = 0, nIn = 0, nOut = 0;
  for (let i = 0; i < a.verts; i++) {
    assert.equal(a.d.pos[i * 3], 0, "the disc lies in the wheel plane");
    const r = Math.hypot(a.d.pos[i * 3 + 1], a.d.pos[i * 3 + 2]);
    const lum = a.d.col[i * 3] + a.d.col[i * 3 + 1] + a.d.col[i * 3 + 2];
    if (r < 0.1) { inner += lum; nIn++; } else { outer += lum; nOut++; assert.ok(r < 0.34 * 0.68 + 1e-6, "inside the rim lip"); }
  }
  assert.ok(nIn > 0 && nOut > 0 && inner / nIn < outer / nOut, "hub darker than lip");
});

// ── per-frame key memos (2026-10-03, docs/plans perf §4b C-1/C-3) ────────────
// The colour / decal / flap / cockpit keys are memoised on objects that do not
// change; the string-keyed caches stay the backing store. Each memo must give
// the SAME mesh the string path gives, and a new or edited object must fall
// back to that path rather than hand out a stale mesh.
test("colour keys: a hit per array, the same mesh for an equal new array, a rebuild when the array is edited in place", () => {
  const { CarMesh, made } = load();
  const col = [0.1, 0.2, 0.3];
  const a = CarMesh.getCompoundRing(col);
  assert.equal(CarMesh.getCompoundRing(col), a, "memoised hit");
  assert.equal(CarMesh.getCompoundRing([0.1, 0.2, 0.3]), a, "a new array with the same numbers takes the string path to the same mesh");
  assert.equal(CarMesh.getCompoundRing([0.104, 0.2, 0.3]), a, "same 0.01 resolution as the toFixed key");
  assert.equal(made.length, 1);
  col[0] = 0.9;   // edited in place: the memo must notice, not return the 0.1 ring
  const b = CarMesh.getCompoundRing(col);
  assert.notEqual(b, a);
  assert.equal(b, CarMesh.getCompoundRing([0.9, 0.2, 0.3]));
  col[0] = 0.1;
  assert.equal(CarMesh.getCompoundRing(col), a, "back to the first colour: the first mesh");
  assert.equal(made.length, 2);
  // The crew kit shares the helper and its key.
  assert.equal(CarMesh.getCrewMesh(col), CarMesh.getCrewMesh([0.1, 0.2, 0.3]));
});

test("the double-sided compound stripe draws each of its 18 sectors once", () => {
  const { CarMesh } = load();
  const { idx } = CarMesh.getCompoundRing([1, 0, 0]).d;
  const faces = new Set();
  for (let i = 0; i < idx.length; i += 3) {
    faces.add(Array.from(idx.slice(i, i + 3)).sort((a, b) => a - b).join(","));
  }
  assert.equal(faces.size, 36);
  assert.equal(idx.length / 3, faces.size);
});

test("far wheels keep the full rolling radius and the two original axle widths", () => {
  const { Car3D } = loadParts();
  for (const width of [0.32, 0.38]) {
    const mesh = Car3D.buildFarWheel(width);
    let minX = Infinity, maxX = -Infinity, radius = 0;
    for (let i = 0; i < mesh.pos.length; i += 3) {
      minX = Math.min(minX, mesh.pos[i]); maxX = Math.max(maxX, mesh.pos[i]);
      radius = Math.max(radius, Math.hypot(mesh.pos[i + 1], mesh.pos[i + 2]));
    }
    assert.ok(Math.abs(radius - 0.34) < 1e-6);
    assert.ok(Math.abs(maxX - minX - width) < 1e-6);
    assert.ok(mesh.idx.length / 3 <= 100);
  }
});

// Compound sidewall stripes used to share the crew kit's colour key helper but
// NOT its FIFO cap — a tyre-parts edit session kept every band colour's GPU
// buffers for the page's life (same defect getCrewMesh already fixed).
test("compound ring cache is capped and frees the OLDEST colour's mesh", () => {
  const { CarMesh, made, freed } = load();
  const N = 200;
  for (let i = 0; i < N; i++) CarMesh.getCompoundRing(colour(i));
  assert.equal(made.length, N);
  const live = made.length - freed.length;
  assert.ok(live > 0 && live <= 64, `live compound rings ${live} — the cache is not capped`);
  assert.equal(freed[0], made[0], "FIFO: the first colour is freed first");
  assert.equal(new Set(freed).size, freed.length, "a mesh was freed twice");
  CarMesh.getCompoundRing(colour(N - 1));
  assert.equal(made.length, N, "newest colour stays resident");
  const again = CarMesh.getCompoundRing(colour(0));
  assert.equal(made.length, N + 1);
  assert.equal(new Set(freed).has(again), false, "the re-minted colour is live, not freed");
});

// Exhaust flame quads: join(",") without toFixed minted a new mesh for every
// float spelling; the fuel catalog + customs grow an uncapped object. Cap +
// colKey3 keep one mesh per 0.01 colour and free the rest.
test("exhaust flame cache reuses a 0.01-equal colour and caps + frees overflow", () => {
  const { CarMesh, made, freed } = load();
  const a = CarMesh.getExhaustFlame([2.6, 1.05, 0.25]);
  assert.equal(CarMesh.getExhaustFlame([2.601, 1.049, 0.252]), a, "colKey3 0.01 resolution");
  assert.equal(made.length, 1);
  const N = 80;
  for (let i = 0; i < N; i++) CarMesh.getExhaustFlame([(i % 100) / 100, Math.floor(i / 100) / 100, 0.4]);
  const live = made.length - freed.length;
  assert.ok(live > 0 && live <= 32, `live exhaust flames ${live} — the cache is not capped`);
  assert.ok(freed.length > 0, "overflow frees GPU meshes");
  assert.equal(freed[0], made[0], "FIFO: the first exhaust colour is freed first");
});

// Mirror fallback / glass meshes are keyed by the quads array identity from
// cockpitMirrorGlass. An uncapped Map kept every scale's GPU buffers forever.
test("mirror fallback and glass caches are capped and free evicted meshes", () => {
  const { CarMesh, made, freed, tex } = (() => {
    const made = [], freed = [], tex = [];
    const ctx = {
      Log: { info() {}, warn() {}, error() {} },
      GaragePrims: { block(out) { out.pos.push(0, 0, 0); out.idx.push(out.idx.length); } },
    };
    vm.createContext(ctx);
    vm.runInContext(RIG, ctx, { filename: absSrc("js/car/cockpit-rig.js") });
    vm.runInContext(SRC + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
    ctx.CarMesh.init({
      createMesh(d) { const m = { id: made.length, d }; made.push(m); return m; },
      createTexMesh(d) { const m = { tex: tex.length, d }; tex.push(m); return m; },
      freeMesh(m) { freed.push(m); },
    });
    return { CarMesh: ctx.CarMesh, made, freed, tex };
  })();
  const quadsOf = (i) => {
    const x = 0.5 + i * 0.01;
    return [
      [[-x, 0, 0], [-x - 0.1, 0, 0.01], [-x - 0.1, 0.1, 0.01], [-x, 0.1, 0]],
      [[x, 0, 0], [x + 0.1, 0, 0.01], [x + 0.1, 0.1, 0.01], [x, 0.1, 0]],
    ];
  };
  const N = 80;
  for (let i = 0; i < N; i++) {
    const q = quadsOf(i);
    CarMesh.getMirrorFallback(q, false);
    CarMesh.getMirrorGlass(q);
  }
  const liveMesh = made.length - freed.filter((m) => made.includes(m)).length;
  const liveTex = tex.length - freed.filter((m) => tex.includes(m)).length;
  assert.ok(liveMesh > 0 && liveMesh <= 32, `live mirror fallback meshes ${liveMesh}`);
  assert.ok(liveTex > 0 && liveTex <= 32, `live mirror glass meshes ${liveTex}`);
  assert.ok(freed.length > 0, "evicted mirror meshes are freed");
});

function loadReal(opts) {
  const P = loadParts(opts);
  const made = [], tex = [], freed = [];
  P.CarMesh.init({
    createMesh(d) { const m = { id: made.length, d }; made.push(m); return m; },
    createTexMesh(d) { const m = { tex: tex.length, d }; tex.push(m); return m; },
    freeMesh(m) { freed.push(m); },
  });
  return { ...P, made, tex, freed };
}
const factoryParts = (P, i = 0) => { const team = P.Teams.LIST[i]; return { team, parts: P.Parts.getVisualTiers(P.Parts.getFactorySetup(team), team) }; };

test("decal mesh: memoised per parts object, invalidated by every other input, and equal to the string path", () => {
  const P = loadReal({ shade: true });
  const { team, parts } = factoryParts(P);
  const lvl = P.Car3D.aeroLevelOf(parts);
  const a = P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "standard", "standard");
  assert.ok(a && P.tex.length === 1);
  assert.equal(P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "standard", "standard"), a, "memoised hit");
  // A fresh parts object with the same content has no memo: the string path must land on the same key.
  assert.equal(P.CarMesh.getCarDecalMesh(lvl, factoryParts(P).parts, false, team.id, "standard", "standard"), a, "memo key === string key");
  assert.equal(P.tex.length, 1);
  // Each input the memo compares moves the key (a livery's finShape, a GLB swap, the rounded-car switch).
  const fin = P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "shark", "standard");
  assert.notEqual(fin, a, "finShape is in the key");
  const legacy = P.CarMesh.getCarDecalMesh(lvl, parts, true, team.id, "standard", "standard");
  assert.notEqual(legacy, a, "legacyBody is in the key");
  P.CarShade.set("0");
  const flat = P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "standard", "standard");
  assert.notEqual(flat, a, "the CarShade switch (round) is in the key");
  P.CarShade.set("1");
  const built = P.tex.length;
  assert.equal(P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "standard", "standard"), a, "back: the original mesh, from the string cache");
  assert.equal(P.CarMesh.getCarDecalMesh(lvl, parts, false, team.id, "shark", "standard"), fin);
  assert.equal(P.tex.length, built, "nothing rebuilt on the way back");
});

test("aero flap mesh: the memoised key per record is the string key, and colour / finish edits rebuild", () => {
  const P = loadReal();
  const { parts } = factoryParts(P);
  const st = P.Car3D.aeroStyleOf(parts), lvl = P.Car3D.aeroLevelOf(parts);
  const flaps = P.Car3D.aeroFlaps(lvl, st);
  assert.ok(flaps.length > 0 && flaps[0].cacheKey, "records carry their cacheKey");
  assert.equal(P.Car3D.aeroFlaps(lvl, st), flaps, "per-style front cache: the same records");
  assert.equal(P.Car3D.aeroFlaps(lvl, Object.assign({}, st)), flaps, "an equal recipe object reaches the same solve through the string key");
  const col = [0.3, 0.4, 0.5];
  const a = P.CarMesh.getAeroFlap(lvl, col, 0, st, flaps[0], null);
  assert.equal(P.CarMesh.getAeroFlap(lvl, col, 0, st, flaps[0], null), a);
  assert.equal(P.CarMesh.getAeroFlap(lvl, [0.3, 0.4, 0.5], 0, st, flaps[0], ""), a, "an equal colour array and a null/'' finish share the key");
  assert.equal(P.CarMesh.getAeroFlap(lvl, col, 0, st), a, "no el: the same record from the solve");
  const n = P.made.length;
  assert.notEqual(P.CarMesh.getAeroFlap(lvl, col, 0, st, flaps[0], "chrome"), a, "finish is in the key");
  col[1] = 0.9;
  assert.notEqual(P.CarMesh.getAeroFlap(lvl, col, 0, st, flaps[0], null), a, "an in-place colour edit is noticed");
  assert.equal(P.made.length, n + 2);
});

test("cockpit wheel and cabin: the same livery object is an early hit; a new object takes the string path", () => {
  const P = loadReal();
  const liv = { c1: [0.8, 0.1, 0.1], c2: [0.9, 0.9, 0.9], accent: [0.1, 0.1, 0.8] };
  const w = P.CarMesh.getCockpitWheel(liv, "f1"), c = P.CarMesh.getCockpitCabin("team", liv);
  const n = P.made.length;
  assert.equal(P.CarMesh.getCockpitWheel(liv, "f1"), w);
  assert.equal(P.CarMesh.getCockpitCabin("team", liv), c);
  // A copy (a store rev, a draft) has the same colours: same key, no rebuild.
  const copy = JSON.parse(JSON.stringify(liv));
  assert.equal(P.CarMesh.getCockpitWheel(copy, "f1"), w);
  assert.equal(P.CarMesh.getCockpitCabin("team", copy), c);
  assert.equal(P.made.length, n, "nothing rebuilt for an equal livery");
  // A real edit is a new object: the string path frees and rebuilds.
  const edit = { ...liv, c1: [0.1, 0.8, 0.1] };
  assert.notEqual(P.CarMesh.getCockpitWheel(edit, "f1"), w);
  assert.notEqual(P.CarMesh.getCockpitCabin("team", edit), c);
  assert.ok(P.freed.includes(w) && P.freed.includes(c), "the old rig meshes are freed");
  assert.notEqual(P.CarMesh.getCockpitWheel(edit, "round"), P.CarMesh.getCockpitWheel(edit, "f1"), "style is in the key");
});

// M1 (docs/notes/MEM-M1-2026-10-18.md): the garage livery editor mints a new wing colour or finish per edit,
// and the flap caches' FIFO caps (64 sets, 128 elements) are sized for a race grid that draws every set every
// frame. 60 edits kept 60 dead flap sets resident, each with a hidden coalesced TLX run. A draw stamps its
// mesh; releaseIdleFlaps(ms) — the garage calls it on every livery/parts edit (setup-camera.js spMeshBust) —
// frees every flap mesh not drawn for `ms`.
function clockOf(P) {
  // The VM realm's own global (loadParts gives no handle): its Function constructor runs there.
  const g = P.CarMesh.init.constructor("return globalThis")();
  let t = 1;
  g.performance = { now: () => t };
  return { advance: (ms) => { t += ms; }, now: () => t };
}

test("aero flap sets: N garage edits leave one paint job resident, not N; a set drawn every frame stays", () => {
  const P = loadReal(), clk = clockOf(P);
  const set = (col, open) => P.CarMesh.getAeroFlapSet(2, col, null, null, open);
  const rival = set([0.9, 0.1, 0.1], false);   // a car still on screen (drawn every frame)
  const edits = [];
  for (let i = 0; i < 60; i++) {
    edits.push(set([i / 100, 0.5, 0.5], false));   // edit i: the turntable's wings in the new colour
    for (let f = 0; f < 3; f++) { clk.advance(1000); set([i / 100, 0.5, 0.5], false); assert.equal(set([0.9, 0.1, 0.1], false), rival); }
    P.CarMesh.releaseIdleFlaps(2000);   // the next edit busts the preview
  }
  const live = edits.filter((m) => !P.freed.includes(m)).length;
  assert.equal(live, 1, `${live} of 60 edits' flap sets still resident (the FIFO alone kept 60)`);
  assert.ok(!P.freed.includes(edits[59]), "the current paint job is drawn, so never idle");
  assert.ok(!P.freed.includes(rival), "a set drawn every frame is never idle");
  assert.equal(set([0.9, 0.1, 0.1], false), rival, "the memo never hands back a freed mesh");
  const back = set([0.0, 0.5, 0.5], false);
  assert.ok(!P.freed.includes(back) && back !== edits[0], "a freed paint job is rebuilt on demand");
});

test("aero flap elements (the opening wings): idle colours are released too", () => {
  const P = loadReal(), clk = clockOf(P);
  const { parts } = factoryParts(P);
  const st = P.Car3D.aeroStyleOf(parts), lvl = P.Car3D.aeroLevelOf(parts);
  const flaps = P.Car3D.aeroFlaps(lvl, st);
  const firsts = [];
  for (let i = 0; i < 40; i++) {
    for (let k = 0; k < flaps.length; k++) {
      const m = P.CarMesh.getAeroFlap(lvl, [i / 100, 0.2, 0.2], k, st, flaps[k], null);
      if (k === 0) firsts.push(m);
    }
    clk.advance(3000);
    P.CarMesh.releaseIdleFlaps(2000);
  }
  assert.equal(firsts.slice(0, -1).filter((m) => !P.freed.includes(m)).length, 0);
  assert.ok(!P.freed.includes(firsts[firsts.length - 1]), "the colour drawn last is the live one");
});

test("a frame longer than the idle window never frees the set it just drew (no relink on a part pick)", () => {
  const P = loadReal(), clk = clockOf(P);
  const set = (col) => P.CarMesh.getAeroFlapSet(2, col, null, null, false);
  const live = set([0.4, 0.4, 0.4]);
  clk.advance(3000);   // one SwiftShader garage frame
  assert.equal(P.CarMesh.releaseIdleFlaps(2000), 0, "drawn on the last frame, so not idle");
  assert.ok(!P.freed.includes(live));
  const old = live, next = set([0.5, 0.4, 0.4]);   // the edit's new paint job, drawn on the next frames
  clk.advance(3000); set([0.5, 0.4, 0.4]);
  P.CarMesh.releaseIdleFlaps(2000);
  assert.ok(P.freed.includes(old) && !P.freed.includes(next), "the old paint job goes once a newer draw is 2 s past it");
});

test("the race path never releases: without a releaseIdleFlaps call (or without a clock) the FIFO cap alone applies", () => {
  const P = loadReal(), clk = clockOf(P);
  const a = P.CarMesh.getAeroFlapSet(2, [0.1, 0.1, 0.1], null, null, false);
  for (let i = 0; i < 40; i++) { clk.advance(10000); P.CarMesh.getAeroFlapSet(2, [i / 100, 0.3, 0.3], null, null, false); }
  assert.ok(!P.freed.includes(a), "idle, but nobody asked: kept until the 64 cap");
  const Q = loadReal();
  Q.CarMesh.getAeroFlapSet(2, [0.2, 0.2, 0.2], null, null, false);
  assert.equal(Q.CarMesh.releaseIdleFlaps(0), 0, "no clock in a bare VM: nothing is idle");
});

// The garage's order (setup-camera.js): an edit stamps _flapBustAt; the NEXT garage frame draws the new
// paint job's wings, then releases every set not drawn since the bust. Released AT the bust instead, the old
// job (drawn a frame earlier) survived unless frames had stalled 2 s, so garage-livery-churn.spec.js read
// 1 or 2 sets by frame timing (2/5 red with --retries=0, B·C1 2026-10-20).
test("release-since-bust leaves exactly the drawn paint job, whatever the frame gap", () => {
  const run = (gap, atBust) => {
    const P = loadReal(), clk = clockOf(P);
    const set = (i) => P.CarMesh.getAeroFlapSet(2, [i / 100, 0.5, 0.5], null, null, false);
    let shown = set(0);
    for (let i = 1; i <= 8; i++) {
      clk.advance(gap); set(i - 1);                                  // the old job, drawn up to the edit
      clk.advance(1); const bustAt = clk.now();                      // the edit (an input event after that frame)
      if (atBust) P.CarMesh.releaseIdleFlaps(2000);                  // the old order: release at the bust
      clk.advance(gap); shown = set(i);                              // the next garage frame draws the new job
      if (!atBust) P.CarMesh.releaseIdleFlaps(clk.now() - bustAt);   // then releases what was not drawn since
    }
    return { sets: P.CarMesh.flapState().sets, shownFreed: P.freed.includes(shown) };
  };
  for (const gap of [16, 900, 2500, 6000]) {
    const r = run(gap, false);
    assert.equal(r.sets, 1, `frame gap ${gap} ms: one paint job resident`);
    assert.ok(!r.shownFreed, `frame gap ${gap} ms: the drawn job is never freed`);
  }
  const ctl = run(16, true).sets;
  assert.ok(ctl > 1, `control: released at the bust, old jobs survive at a normal frame gap (${ctl} sets)`);
});

test("the garage releases flaps on the first frame after a livery or parts edit busts the preview", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/garage/setup-camera.js"), "utf8");
  assert.match(src, /function spMeshBust\(\) \{[^}]*_flapBustAt = [^;]*performance\.now\(\)[\s\S]*drawAeroFlaps\([^;]*;\s*if \(_flapBustAt[^{]*\{\s*CarMesh\.releaseIdleFlaps\(Math\.max\(0, performance\.now\(\) - _flapBustAt\)\);/);
});

// #11789 A1: CarMesh.getMirrorGlass cached whatever gfx.createTexMesh returned, a lost-context null included, so
// the cockpit mirror stayed on the sky-tint fallback until the quads changed identity. It now caches only a mesh,
// as getCarDecalMesh does (#11029).
const QUADS = [[[-0.5, 0.75, 0.9], [-0.7, 0.75, 0.9], [-0.7, 0.8, 0.9], [-0.5, 0.8, 0.9]]];

function loadGlass(createTexMesh) {
  const ctx = { Log: { info() {}, warn() {}, error() {} } };
  vm.createContext(ctx);
  vm.runInContext(RIG, ctx, { filename: absSrc("js/car/cockpit-rig.js") });
  vm.runInContext(SRC + "\n;this.CarMesh = CarMesh;", ctx, { filename: absSrc("js/car/car-mesh.js") });
  ctx.CarMesh.init({ createMesh: (d) => ({ d }), freeMesh() {}, createTexMesh });
  return ctx.CarMesh;
}

test("a lost-context null is not cached: the next call builds the mesh", () => {
  let calls = 0;
  const mesh = { glass: true };
  const CarMesh = loadGlass(() => (++calls === 1 ? null : mesh));
  assert.equal(CarMesh.getMirrorGlass(QUADS), null, "the failed upload reports null");
  assert.equal(CarMesh.getMirrorGlass(QUADS), mesh, "the second call retries and returns the mesh");
  assert.equal(CarMesh.getMirrorGlass(QUADS), mesh, "a real mesh is cached");
  assert.equal(calls, 2);
});

test("a backend without createTexMesh still answers null without building", () => {
  const CarMesh = loadGlass(undefined);
  assert.equal(CarMesh.getMirrorGlass(QUADS), null);
  assert.equal(CarMesh.getMirrorGlass(QUADS), null);
});

// #12479 R5: a lost-context null from createMesh/createTexMesh was never a cache
// hit, so getMirrorFallback (every frame) and getCockpitDecalMesh rebuilt their
// CPU geometry on every call. Now no build runs while ctxLost() reads true, a
// null while it reads false is never held (#13098 m1: GLX's createMesh sees
// gl.isContextLost() before ctxLost() flips, and a held false outlived the
// restore), and the first call after a restore returns the new mesh.
function lossGfx() {
  const st = { lost: false, nullMesh: false, built: 0, tex: 0 };
  const gfx = {
    ctxLost: () => st.lost,
    createMesh(d) { st.built++; return st.lost || st.nullMesh ? null : { d }; },
    createTexMesh(d) { st.tex++; return st.lost || st.nullMesh ? null : { d }; },
    freeMesh() {},
  };
  return { st, gfx };
}
const Q1 = [[[-0.5, 0, 0], [-0.6, 0, 0.01], [-0.6, 0.1, 0.01], [-0.5, 0.1, 0]]];

test("mirror fallback: no CPU build while lost, one per window, mesh after restore (#12479)", () => {
  const { CarMesh } = load();
  const { st, gfx } = lossGfx();
  CarMesh.init(gfx);
  st.lost = true;
  for (let i = 0; i < 50; i++) assert.equal(CarMesh.getMirrorFallback(Q1, false), null);
  assert.equal(st.built, 0, "no build while the context is lost");
  st.lost = false; st.nullMesh = false;
  const m = CarMesh.getMirrorFallback(Q1, false);
  assert.ok(m, "the getter returns the mesh once createMesh does");
  assert.equal(st.built, 1);
  for (let i = 0; i < 10; i++) assert.equal(CarMesh.getMirrorFallback(Q1, false), m);
  assert.equal(st.built, 1, "the mesh is a cache hit");
});

test("cockpit decal: no CPU build while lost, one per window, mesh after restore (#12479)", () => {
  const P = loadReal({ shade: true });
  const { team, parts } = factoryParts(P);
  const { st, gfx } = lossGfx();
  P.CarMesh.init(gfx);
  st.lost = true;
  for (let i = 0; i < 50; i++) assert.equal(P.CarMesh.getCockpitDecalMesh(parts, team.id), null);
  assert.equal(st.tex, 0, "no build while the context is lost");
  st.lost = false; st.nullMesh = false;
  const m = P.CarMesh.getCockpitDecalMesh(parts, team.id);
  assert.ok(m, "the getter returns the mesh once createTexMesh does");
  assert.equal(P.CarMesh.getCockpitDecalMesh(parts, team.id), m);
  assert.equal(st.tex, 1);
});

// #13098 m1: a null while ctxLost() still reads false (GLX's createMesh tests gl.isContextLost() first) was held
// as `false`, and `false === _lostNow()` answered the cached null forever if no getter ran during the loss.
test("cockpit decal: a repeat is the same mesh; another team or body frees it and builds its own (#15551)", () => {
  const P = loadReal(), { team, parts } = factoryParts(P), other = P.Teams.LIST[1].id;
  const get = (id, body) => P.CarMesh.getCockpitDecalMesh(parts, id, body);
  let prev = get(team.id);
  assert.equal(get(team.id), prev);
  for (const [id, body] of [[other], [team.id], [team.id, other], [team.id]]) {
    const next = get(id, body);
    assert.notEqual(next, prev, `${id}/${body}: its own mesh`);
    assert.equal(P.freed.at(-1), prev, "the old mesh is the one freed");
    assert.equal(get(id, body), next, "and is the hit from then on");
    prev = next;
  }
});

test("mirror fallback and cockpit decal: a not-lost null is retried, not held (#13098 m1)", () => {
  const { CarMesh } = load();
  const { st, gfx } = lossGfx();
  CarMesh.init(gfx);
  st.nullMesh = true;
  assert.equal(CarMesh.getMirrorFallback(Q1, true), null, "createMesh returns null once, not lost");
  st.nullMesh = false;
  const m = CarMesh.getMirrorFallback(Q1, true);
  assert.ok(m, "the second call returns the mesh");
  assert.equal(st.built, 2);
  assert.equal(CarMesh.getMirrorFallback(Q1, true), m, "then a cache hit");
  assert.equal(st.built, 2);

  const P = loadReal({ shade: true });
  const { team, parts } = factoryParts(P);
  const L = lossGfx();
  P.CarMesh.init(L.gfx);
  L.st.nullMesh = true;
  assert.equal(P.CarMesh.getCockpitDecalMesh(parts, team.id), null);
  L.st.nullMesh = false;
  const d = P.CarMesh.getCockpitDecalMesh(parts, team.id);
  assert.ok(d, "the decal's second call returns the mesh");
  assert.equal(P.CarMesh.getCockpitDecalMesh(parts, team.id), d);
  assert.equal(L.st.tex, 2);
});

test("CarMesh no longer re-exports CockpitRig.wheelFinishPass (#12479 R12)", () => {
  const { CarMesh } = load();
  assert.equal(CarMesh.wheelFinishPass, undefined);
});

// #14482: a pit stop's first-use uploads belong to the race warm. The real CarDraw and CarWheels over the real
// CarMesh getters: after the warm and primeRace, the draw a stop makes must create no mesh.
function primedRace(wearOn = true, coalesce = false) {
  const { CarMesh, made } = load();
  const v = carDrawVm({ carMesh: { getCrewMesh: CarMesh.getCrewMesh, getCompoundRing: CarMesh.getCompoundRing } });
  const { ctx, G, carDraw } = v;
  runInVm(ctx, "js/physics/tyre-model.js");
  Object.assign(ctx.CockpitOpts, { wheel: () => "f1", wheelHasScreen: () => true });
  ctx.Car3D.mirrorLightAnchors = () => [];
  ctx.Car3D.bodyStyleKey = () => "standard";
  // Outside a career every tyre row is owned: PitLane.choices is optionRecord over the catalogue.
  const sets = loadParts().Parts.CATALOG.find((c) => c.id === "tyres").options.map((o) => ctx.TyreModel.optionRecord(o));
  G.tyres = { on: () => wearOn };
  G.pits = { choices: (c) => (c === G.player ? sets : []), stopAnim: () => null };
  v.field((_c, i) => 1000 - 8 * i);
  for (const c of G.cars) c.tyre = ctx.TyreModel.classRecord("medium");
  const primed = [], pinned = [];
  G.gfx.pinMesh = (m) => { pinned.push(m); };
  G.gfx.coalesce = coalesce;
  G.gfx.draw = (mesh, m) => { primed.push({ mesh, m: Array.from(m) }); };
  carDraw.warmCarAssets();
  const warmed = made.length;
  assert.ok(carDraw.primeRace({ roughness: 0.3 }, false) > 0, "primed");
  return { v, G, carDraw, made, primed, pinned, sets, warmed };
}
const mirrored = (w) => w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]) < 0;
const BASE = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 4, 1]);

test("after the race warm, no rival's first boxed draw builds its crew mesh, on any team", () => {
  const { G, carDraw, made, primed, pinned, warmed } = primedRace();
  const crews = made.filter((m) => m._crewPeople);
  assert.equal(crews.length, new Set(G.cars.map((c) => c.team)).size, "one crew per team");
  assert.ok(crews.every((m) => m.id < warmed), "built by the warm, not on the prime's rendered frame");
  // #14543: a stop draws the crew through the car's reflected basis, and three keys a pipeline on the determinant
  // sign. TLX prunes a wrapper idle for 600 s, so a late first stop needs the prime's one pinned.
  for (const m of crews) {
    const p = primed.filter((x) => x.mesh === m);
    assert.equal(p.length, 1, "each primed once");
    assert.ok(mirrored(p[0].m), "at a negative-determinant matrix");
    assert.equal(pinned.filter((x) => x === m).length, 1, "and pinned, once, against the idle prune");
  }
  const before = made.length;
  for (const c of G.cars) {
    if (c.isPlayer) continue;
    c.pitState = "box";
    assert.equal(carDraw.drawPitCrew(c, BASE, {}), true, c.team.id + ": the crew draws");
  }
  assert.equal(made.length, before, "no createMesh on a rival's stop");
});

test("after primeRace, fitting any catalogue tyre set builds no stripe", () => {
  const { v, G, carDraw, made, sets } = primedRace();
  const ai = new Set(Object.values(v.ctx.TyreModel.AI_CLASS).map((r) => String(r.colour)));
  assert.ok(sets.filter((r) => !ai.has(String(r.colour))).length > 5, "the catalogue holds colours no AI class wears");
  const before = made.length;
  let stripes = 0;
  G.gfx.draw = (mesh) => { if (made.includes(mesh)) stripes++; };
  for (const r of sets) { G.player.tyre = r; carDraw.drawPlayerWheels(G.player, BASE, 1 / 60, {}); }
  assert.equal(stripes, sets.length * 4, "a stripe on each wheel, every set");
  assert.equal(made.length, before, "no createMesh after the fit");
});

test("TYRE WEAR off: no stop can change the set, so the catalogue stripes are not primed", () => {
  assert.ok(primedRace(false).made.length < primedRace().made.length);
});

// TLX coalesces the stripes into one run per (mesh, determinant sign); a zero matrix built the run no wheel uses.
test("a coalescing backend primes each stripe with the handedness the wheels draw it at", () => {
  const { G, carDraw, made, primed, sets } = primedRace(true, true);
  const seen = new Set(primed.filter((p) => mirrored(p.m)).map((p) => p.mesh));
  const car = Float32Array.from(BASE); car[0] = -1;   // the car basis is a reflection (det -1)
  let stripes = 0;
  G.gfx.draw = (mesh, m) => {
    if (!made.includes(mesh)) return;
    stripes++;
    assert.ok(mirrored(m) && seen.has(mesh), "the run this stripe draws from was primed");
  };
  for (const r of sets) { G.player.tyre = r; carDraw.drawPlayerWheels(G.player, car, 1 / 60, {}); }
  assert.equal(stripes, sets.length * 4);
});

// #14543: TLX holds CO_CAP instances per run; past it the frame's own wheels fall back to one draw each.
test("the prime and the whole field's wheels fit one coalesced run per stripe", () => {
  const cap = 128;   // js/render/three/tlx.js CO_CAP
  const { G, carDraw, made, primed } = primedRace(true, true);
  const count = new Map();
  const add = (mesh) => count.set(mesh, (count.get(mesh) || 0) + 1);
  for (const p of primed) add(p.mesh);
  const field = new Map();
  G.gfx.draw = (mesh) => { if (made.includes(mesh)) { add(mesh); field.set(mesh, (field.get(mesh) || 0) + 1); } };
  for (const c of G.cars) carDraw.drawPlayerWheels(c, BASE, 1 / 60, {});   // every car on mediums: the fullest run
  assert.equal(Math.max(...field.values()), G.cars.length * 4, "one stripe carries the field");
  for (const [mesh] of field) assert.ok(count.get(mesh) <= cap, count.get(mesh) + " instances in a run of " + cap);
});

const wheelLayer = (m) => m && (m.kind === "wheel" || m.kind === "wheelFixed" || m.far);

// #14593: TLX keys coalesced wheel runs on determinant sign; a zero-matrix prime built the run no rival wheel used.
test("a coalescing backend primes each field and far wheel layer with the handedness the rivals draw at", () => {
  const cap = 128;
  const { G, carDraw, primed } = primedRace(true, true);
  const mirroredWheels = primed.filter((p) => wheelLayer(p.mesh) && mirrored(p.m));
  assert.ok(mirroredWheels.length >= 4, "F, R, FFixed, RFixed at a mirrored matrix");
  const seen = new Set(mirroredWheels.map((p) => p.mesh));
  assert.ok(mirroredWheels.some((p) => p.mesh.far), "the shared far wheel pair");
  const count = new Map();
  const add = (mesh) => count.set(mesh, (count.get(mesh) || 0) + 1);
  for (const p of mirroredWheels) add(p.mesh);
  const car = Float32Array.from(BASE);
  car[0] = -1;
  G.gfx.draw = (mesh, m) => {
    if (!wheelLayer(mesh)) return;
    add(mesh);
    assert.ok(mirrored(m) && seen.has(mesh), "the run this wheel draws from was primed mirrored");
  };
  const wo = { roughness: 0.55, metalness: 0.30, specular: 0.45, emissive: 0, doubleSided: true };
  for (const c of G.cars) {
    if (c.isPlayer) continue;   // field layers only; the player's wheels are not in the race prime
    carDraw.drawPlayerWheels(c, car, 1 / 60, wo);
  }
  for (const n of count.values()) assert.ok(n <= cap, n + " instances in a run of " + cap);
});

test("with coalesce off, field wheel primes stay at the zero matrix", () => {
  const { primed } = primedRace(true, false);
  const wheels = primed.filter((p) => wheelLayer(p.mesh));
  assert.ok(wheels.length > 0);
  assert.ok(wheels.every((p) => p.m.every((x) => x === 0)), "unchanged zero-matrix prime");
});
