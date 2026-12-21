// The painted starting-grid boxes, measured on a real track build.
//
// WHY THIS EXISTS. The grid's geometry — pole 14 m before the line, 8 m between
// slots, a lateral stagger of 40% of the local half-width capped at 3 m — lived
// only inside gridUp() in js/game.js, pinned by no test at all. The boxes are
// built in js/track/core/mesh.js, a different file in a different layer, and the two
// would have drifted apart in complete silence: the paint would still LOOK like
// a grid, just not the one the cars stand on. TrackMesh.gridSlot() is now the
// single definition and this suite is what holds the paint to it.
//
// Numbers are the real regulation, not taste: a 2.7 m box (the FIA widened it by
// 20 cm in 2023 after Ocon and Alonso were penalised for being out of position),
// front and side lines only — a grid box is OPEN at the rear, because legality is
// judged on the front tyres' contact patch being inside the front and side lines
// (Sporting Regulations art. 48.1) — plus the yellow guide line the FIA paints
// across the front of the box to help a driver who cannot see their own wheels.
//
// Pure Node: tools/lib/track-build-vm.cjs runs the real track build with no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

// monza is wide and flat, monaco is the narrowest circuit in the game — the one
// where a 2.7 m box plus a guide line has the least tarmac to fit inside.
const IDS = ["monza", "monaco"];

const BOX_W = 2.7, BOX_LEN = 5.0, PAINT_W = 0.20, GUIDE_SPAN = 3.9;
const QUADS_PER_SLOT = 4;       // front line, left side, right side, guide line

const ctxOnce = (() => {
  let c = null;
  return () => (c || (c = buildContext()));
})();

function built(id, gridSlots) {
  const { Tracks, TrackMesh } = ctxOnce();
  const def = Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `circuit "${id}" not found`);
  const track = Tracks.build(def, gridSlots ? { gridSlots } : undefined);
  const cap = track.meshes.startline && track.meshes.startline.__cap;
  assert.ok(cap && cap.pos && cap.pos.length, `${id}: startline mesh ships empty`);
  return { track, TrackMesh, pos: cap.pos };
}

// The four quads of slot `i`, as vertex triples. The boxes are APPENDED to the
// start-line decal's own buffer, so they are the tail of it — that is the whole
// point of riding that mesh (one draw call, the existing depthBias decal
// material, the existing free path and hideMeshes toggle).
function slotQuads(pos, slots, i) {
  const perSlot = QUADS_PER_SLOT * 4 * 3;
  const base = pos.length - (slots - i) * perSlot;
  const q = [];
  for (let k = 0; k < QUADS_PER_SLOT; k++) {
    const v = [];
    for (let j = 0; j < 4; j++) {
      const o = base + k * 12 + j * 3;
      v.push([pos[o], pos[o + 1], pos[o + 2]]);
    }
    q.push(v);
  }
  return q;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (v) => [0, 1, 2].map((k) => v.reduce((s, p) => s + p[k], 0) / v.length);

test("every slot gets a box, appended to the start-line decal", () => {
  for (const id of IDS) {
    const { TrackMesh, pos } = built(id);
    const n = TrackMesh.GRID_SLOTS;
    assert.equal(n, 22, "the DEFAULT is 11 teams x 2 seats — what a build with no field gets");
    const added = n * QUADS_PER_SLOT * 4;
    assert.ok(pos.length / 3 > added,
      `${id}: startline holds ${pos.length / 3} verts, fewer than the ${added} the grid alone needs`);
    // The chequered line itself is whole squares across the road; the grid is a
    // fixed 4 quads per slot. Both are quads, so the total must stay a multiple.
    assert.equal((pos.length / 3) % 4, 0, `${id}: startline vertex count is not whole quads`);
  }
});

test("a box measures 2.7 m wide by 5.0 m long, in 0.12 m paint", () => {
  for (const id of IDS) {
    const { TrackMesh, pos } = built(id);
    for (let i = 0; i < TrackMesh.GRID_SLOTS; i++) {
      const [front, left, right] = slotQuads(pos, TrackMesh.GRID_SLOTS, i);
      // Front line: long edge is the box width, short edge is the paint stripe.
      assert.ok(Math.abs(dist(front[0], front[1]) - BOX_W) < 0.05,
        `${id} slot ${i}: box is ${dist(front[0], front[1]).toFixed(2)} m wide, want ${BOX_W}`);
      assert.ok(Math.abs(dist(front[0], front[2]) - PAINT_W) < 0.02,
        `${id} slot ${i}: front line is ${dist(front[0], front[2]).toFixed(3)} m of paint`);
      for (const [name, side] of [["left", left], ["right", right]]) {
        assert.ok(Math.abs(dist(side[0], side[2]) - BOX_LEN) < 0.08,
          `${id} slot ${i}: ${name} side runs ${dist(side[0], side[2]).toFixed(2)} m, want ${BOX_LEN}`);
        assert.ok(Math.abs(dist(side[0], side[1]) - PAINT_W) < 0.02,
          `${id} slot ${i}: ${name} side is ${dist(side[0], side[1]).toFixed(3)} m of paint`);
      }
    }
  }
});

test("the yellow guide line clears the front line instead of z-fighting it", () => {
  // Two painted quads at the same lift, overlapping, both writing depth, is the
  // definition of a z-fight — no depth buffer can separate them, at any range.
  // The guide sits BEHIND the front line with a gap, which is cheaper and safer
  // than giving it a second lift value.
  for (const id of IDS) {
    const { TrackMesh, pos } = built(id);
    for (let i = 0; i < TrackMesh.GRID_SLOTS; i++) {
      const [front, , , guide] = slotQuads(pos, TrackMesh.GRID_SLOTS, i);
      const gap = dist(mid(front), mid(guide));
      assert.ok(gap > PAINT_W,
        `${id} slot ${i}: guide line centre is ${gap.toFixed(3)} m from the front line — they overlap`);
      assert.ok(gap < 0.5,
        `${id} slot ${i}: guide line drifted ${gap.toFixed(2)} m off the front of the box`);
    }
  }
});

test("the guide line reaches wider than the box, and stays on the tarmac", () => {
  for (const id of IDS) {
    const { TrackMesh, pos } = built(id);
    for (let i = 0; i < TrackMesh.GRID_SLOTS; i++) {
      const [, , , guide] = slotQuads(pos, TrackMesh.GRID_SLOTS, i);
      const span = dist(guide[0], guide[1]);
      // Monaco is narrow enough that the clamp can bite; the guide must still be
      // wider than the box it belongs to, and never wider than the road.
      assert.ok(span > BOX_W, `${id} slot ${i}: guide spans ${span.toFixed(2)} m, no wider than the box`);
      assert.ok(span <= GUIDE_SPAN + 0.05,
        `${id} slot ${i}: guide spans ${span.toFixed(2)} m, past its ${GUIDE_SPAN} m reach`);
      for (const v of guide)
        assert.ok(v.every(Number.isFinite), `${id} slot ${i}: guide vertex is not finite`);
    }
  }
});

test("the paint sits where the cars stand — the drift guard", () => {
  // This is the assertion the whole file exists for. gridUp() places car `i` at
  // TrackMesh.gridSlot(track, i); the box for slot `i` must be drawn around that
  // same point, or the cars line up next to their boxes instead of in them.
  //
  // The front line is 2.0 m ahead of the slot so the front axle (car-local
  // z 1.7) falls inside it, as the regulation requires; the box runs 5 m back
  // from there. So the box CENTRE is 0.5 m behind the slot point.
  for (const id of IDS) {
    const { track, TrackMesh, pos } = built(id);
    for (let i = 0; i < TrackMesh.GRID_SLOTS; i++) {
      const slot = TrackMesh.gridSlot(track, i);
      const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
      ctxOnce().Tracks.sample(track, slot.s, smp);
      // Where the car actually is, in world space.
      const car = [0, 1, 2].map((k) => smp.p[k] + smp.r[k] * slot.x);
      const [front, left, right] = slotQuads(pos, TrackMesh.GRID_SLOTS, i);
      const centre = mid([...left, ...right]);
      assert.ok(dist(car, centre) < 1.0,
        `${id} slot ${i}: box centre is ${dist(car, centre).toFixed(2)} m from the car — the paint has drifted`);
      // And the car is INSIDE its own box laterally: the two side lines straddle it.
      const dl = dist(car, mid(left)), dr = dist(car, mid(right));
      assert.ok(Math.abs(dl - dr) < 0.6,
        `${id} slot ${i}: car sits ${dl.toFixed(2)} m from one side line and ${dr.toFixed(2)} m from the other`);
      assert.ok(dist(car, mid(front)) < BOX_LEN,
        `${id} slot ${i}: car is not behind its own front line`);
    }
  }
});

test("slots follow the real 8 m pitch, staggered, pole 14 m before the line", () => {
  for (const id of IDS) {
    const { track, TrackMesh } = built(id);
    const prev = TrackMesh.gridSlot(track, 0);
    assert.ok(Math.abs((track.total - prev.s) - 14) < 0.01,
      `${id}: pole sits ${(track.total - prev.s).toFixed(2)} m before the line, want 14`);
    assert.ok(prev.x < 0, `${id}: P1 starts on the left`);
    for (let i = 1; i < TrackMesh.GRID_SLOTS; i++) {
      const a = TrackMesh.gridSlot(track, i - 1), b = TrackMesh.gridSlot(track, i);
      assert.ok(Math.abs((a.s - b.s) - 8) < 0.01,
        `${id}: slots ${i - 1}->${i} are ${(a.s - b.s).toFixed(2)} m apart, want the FIA 8`);
      assert.ok(Math.sign(a.x) !== Math.sign(b.x), `${id}: slot ${i} is not staggered off ${i - 1}`);
      assert.ok(Math.abs(b.x) <= 3.0001, `${id}: slot ${i} is ${b.x.toFixed(2)} m off centre, past the 3 m cap`);
    }
  }
});

// ── THE PAINT FOLLOWS THE FIELD ──────────────────────────────────────────────
// The box count used to be a hard 22 while the FIELD was not: selecting MY TEAM
// grids 23 cars (measured 2026-09-16), so the last car lined up on bare tarmac.
// It went unnoticed because that box is behind you on the formation lap.
// js/game.js now passes the size of the field it is about to grid, and these
// pin the plumbing end to end — a count that silently ignored the option would
// leave the same car unpainted with the bug reported as fixed.

const SLOT_VERTS = QUADS_PER_SLOT * 4;

test("the painted grid is as long as the field the track was built for", () => {
  const id = IDS[0];
  const base = built(id).pos.length / 3;
  for (const n of [22, 23, 24, 26]) {
    const grown = built(id, n).pos.length / 3;
    assert.equal(grown - base, (n - 22) * SLOT_VERTS,
      `gridSlots:${n} painted ${(grown - base) / SLOT_VERTS + 22} boxes, not ${n}`);
  }
});

test("a build with no field still paints the default, so tools and sweeps are unchanged", () => {
  const id = IDS[0];
  assert.equal(built(id).pos.length, built(id, 22).pos.length,
    "omitting gridSlots must be identical to asking for the 22 default");
});

test("the extra boxes are real slots, on the grid, not degenerate quads", () => {
  // A count that grew the buffer but emitted junk would pass the length checks
  // above. Slot 22 (the 23rd) must sit one pitch further back than slot 21 and
  // be the same size as the boxes that were already there.
  const { pos } = built(IDS[0], 24);
  const q21 = slotQuads(pos, 24, 21), q22 = slotQuads(pos, 24, 22);
  const c21 = mid(q21[0]), c22 = mid(q22[0]);
  const gap = dist(c21, c22);
  assert.ok(gap > 6 && gap < 10, `slot 22 sits ${gap.toFixed(2)} m from slot 21 — the pitch is 8 m`);
  const w = (q) => dist(mid(q[1]), mid(q[2]));
  assert.ok(Math.abs(w(q22) - w(q21)) < 0.5,
    `slot 22 is ${w(q22).toFixed(2)} m wide against slot 21's ${w(q21).toFixed(2)} m`);
});

// ── EVERY SLOT ON A STRAIGHT (FLEET) ─────────────────────────────────────────
// The suites above pin the box SHAPE on two circuits; nothing asked whether the
// boxes sit on a straight. gridSlot() lays up to 24 slots over ~200 m behind the
// line, but tools/track/startline-probe.cjs only ever measured ±60 m — so
// magny_cours gridded slots 5-14 in the Lycée chicane (R≈19 m), vegas sat on
// T17 and jeddah's pole on the T27 apex, all reading "straight". This measures
// max |curvature| over every metre from the line back past the 24th box on all
// circuits, through the probe's own gridSpan(), against its GRID_K_BAR and
// GRID_CURVE_ALLOW — ONE list, each entry with its reason and a ceiling. A new
// circuit or a moved startFrac that grids in a corner fails here; so does an
// allowlisted circuit that gets >10 % worse, and an entry that measures clean
// (delete it). Re-deriving a startFrac needs a rendered lap, never this file.
test("every grid slot of every circuit sits on a straight, or is allowlisted with a reason", () => {
  const probe = require(path.join(ROOT, "tools", "track", "startline-probe.cjs"));
  const { Tracks, TrackMesh } = ctxOnce();
  const rows = [], bad = [];
  for (const def of Tracks.LIST) {
    const track = Tracks.buildCenterline(def, { line: false });
    const grid = probe.gridSpan(Tracks, track, TrackMesh);
    const line = probe.straightness(Tracks, track);
    rows.push({ id: def.id, grid });
    bad.push(...probe.allowVerdict(def.id, line, grid));
    assert.ok(grid.spanM > 195 && grid.spanM < 210,
      `${def.id}: grid span ${grid.spanM.toFixed(1)} m — 24 slots at the FIA 8 m pitch is ~201 m`);
  }
  assert.ok(rows.length >= 52, `measured ${rows.length} circuits`);
  for (const [id, entry] of Object.entries(probe.GRID_CURVE_ALLOW)) {
    assert.ok(rows.some((r) => r.id === id), `allowlist names "${id}", which is not a circuit`);
    assert.ok(entry.why && entry.why.length > 20, `${id}: an allowlist entry needs its WHY`);
  }
  rows.sort((a, b) => b.grid.max - a.grid.max);
  console.log("grid-span max |k|, worst 6: " + rows.slice(0, 6).map((r) =>
    `${r.id} ${r.grid.max.toFixed(4)} (R ${(1 / r.grid.max).toFixed(0)} m, ${r.grid.atM} m back)`).join("; "));
  assert.deepEqual(bad, [],
    "a grid slot (or the line) in a corner: fix the startFrac with a rendered lap, or allowlist it WITH a reason in startline-probe.cjs");
});

// Run the entire CLI with a tiny track provider. The real probe, metrics,
// allowlist, formatter and exit-code branch execute; no scenery build is needed.
for (const curvature of [0, 0.01]) {
  for (const asJson of [false, true]) {
    test(`startline CLI ${asJson ? "JSON" : "human"} preserves ${curvature ? "failure" : "success"} verdict`, () => {
      const tracks = {
        LIST: [{ id: "monza", points: [[0, 0], [1, 0], [1, 1]] }],
        buildCenterline: () => ({ total: 1000 }),
        curvature: () => curvature,
        _vmContext: { TrackMesh: { gridSlot: (_track, i) => ({ s: 1000 - 14 - i * 8 }) } },
      };
      const file = path.join(ROOT, "tools", "track", "startline-probe.cjs");
      const cliRequire = createRequire(file);
      const mod = { exports: {} }, output = [];
      const load = (id) => id === "./verify-track.cjs"
        ? { buildContext: () => tracks } : cliRequire(id);
      load.main = mod;
      const proc = { argv: [process.execPath, file, "monza", ...(asJson ? ["--json"] : [])],
        exit(code) { assert.fail(`CLI forced exit ${code} before stdout could drain`); } };
      vm.runInNewContext(readFileSync(file, "utf8"), {
        require: load, module: mod, __dirname: path.dirname(file), process: proc,
        console: { log: (line) => output.push(line) },
      }, { filename: absSrc(file) });
      assert.equal(proc.exitCode || 0, curvature ? 1 : 0);
      if (asJson) {
        assert.equal(output.length, 1, "JSON stdout contains only the structured report");
        const rows = JSON.parse(output[0]);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].id, "monza");
        assert.equal(rows[0].unexcused.length, curvature ? 2 : 0);
        assert.equal(rows[0].now.ok, !curvature);
        assert.equal(rows[0].now.grid.ok, !curvature);
      } else {
        assert.match(output.join("\n"), curvature ? /FAIL monza:/ : /0\/1 start lines in a corner/);
      }
    });
  }
}

// #2501: startline-probe candidate and calibration validation.
test("startline-probe --frac takes only <id>=<frac in [0,1)>, and --calibrate can fail", async () => {
  const { spawnSync } = await import("node:child_process");
  const { parseCandidates, calibration, KNOWN_T1 } = require(path.join(ROOT, "tools", "track", "startline-probe.cjs"));
  const ok = parseCandidates(["monza", "--frac", "spa=0.25", "monza=0", "--json", "--frac=imola=0.5"]);
  assert.deepEqual(ok.candidates, { spa: 0.25, monza: 0, imola: 0.5 });
  assert.deepEqual([...ok.fracTok].sort(), [2, 3, 5]);
  assert.equal(parseCandidates(["monza"]).candidates, null);
  for (const bad of [["--frac", "spa="], ["--frac", "spa=0.4x"], ["--frac", "spa=1"], ["--frac", "spa=-0.1"],
    ["--frac", "spa"], ["--frac=spa=NaN"], ["--frac"], ["--frac", "--json"]]) {
    assert.throws(() => parseCandidates(bad), /--frac/, bad.join(" "));
  }
  const row = (id, hand) => ({ id, now: { apex: { hand, k: 0.01, distM: 100 } } });
  const [a, b] = Object.entries(KNOWN_T1);
  assert.equal(calibration([row(a[0], a[1]), row(b[0], b[1])]).ok, true);
  const flipped = calibration([row(a[0], a[1] === "LEFT" ? "RIGHT" : "LEFT"), row(b[0], b[1])]);
  assert.deepEqual([flipped.ok, flipped.hit, flipped.seen], [false, 1, 2]);
  const none = calibration([row("not_a_calibration_circuit", "LEFT")]);
  assert.deepEqual([none.ok, none.seen], [false, 0], "a sweep with no calibration circuit has calibrated nothing");
  // The CLIs refuse before building a circuit.
  const run = (f, args) => spawnSync(process.execPath, [path.join(ROOT, "tools", "track", f), ...args], { encoding: "utf8", timeout: 20000 });
  const r1 = run("startline-probe.cjs", ["--frac", "monza=abc"]);
  assert.equal(r1.status, 2, r1.stderr); assert.match(r1.stderr, /--frac monza=abc/);
  const r2 = run("startline-snap.cjs", ["--json", "monzza"]);
  assert.equal(r2.status, 2, r2.stderr); assert.equal(r2.stdout, "", "no JSON for a circuit nobody checked");
  assert.match(r2.stderr, /no located start line for monzza/);
});

test("startline-snap: Brands Hatch and Donington snap onto their committed startFrac (#7920)", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "track", "startline-snap.cjs"), "--json", "brands_hatch", "donington"], { encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  const rows = JSON.parse(r.stdout);
  assert.deepEqual(rows.map((x) => [x.id, x.error, x.startFrac, x.current]), [
    ["brands_hatch", undefined, 0.2736, 0.2736],
    ["donington", undefined, 0.2551, 0.2551],
  ]);
  for (const x of rows) assert.ok(x.snapM < 5, `${x.id} lands ${x.snapM} m off the trace`);
});

test("circuit headers carry no 'curated FIA-aligned' wording (#7920)", () => {
  const dir = path.join(ROOT, "js", "circuits");
  const hits = readdirSync(dir).filter((f) => f.endsWith(".js") && /curated FIA-aligned/.test(readFileSync(path.join(dir, f), "utf8")));
  assert.deepEqual(hits, []);
});

// ---- characterization pin: grid + pit paint (#7151 row, #6484 row 5) -------
//
// The grid boxes, the pit-lane ribbon, the pit marks, the hatch and the painted
// pit boxes move out of js/track/core/mesh.js with NO behaviour change. These
// hashes are the exact float64 bits every builder appends to a fresh buffer, plus
// gridSlot(0..21), on monza (a bay circuit: boxes in the working lane) and jeddah
// (bay-less: boxes painted across the fast lane). They are recorded, not reasoned
// about: a deliberate geometry change re-records them and says so.
// Every number of a buffer, as its exact float64 bits; keys in a fixed order.
function paintDigest(value) {
  const h = createHash("sha256");
  const walk = (v) => {
    if (v == null) { h.update("~"); return; }
    if (typeof v === "number") { const b = new Float64Array([v]); h.update(new Uint8Array(b.buffer)); return; }
    if (typeof v === "string" || typeof v === "boolean") { h.update(JSON.stringify(v)); return; }
    if (Array.isArray(v) || ArrayBuffer.isView(v)) { h.update("[" + v.length); for (const x of v) walk(x); h.update("]"); return; }
    if (typeof v === "object") { for (const k of Object.keys(v).sort()) { h.update(k + ":"); walk(v[k]); } return; }
    h.update(typeof v);
  };
  walk(value);
  return h.digest("hex").slice(0, 16);
}

const freshPaint = () => ({ pos: [], nrm: [], col: [], idx: [], mat: [], uv: [] });

function measurePaint(id) {
  const { Tracks, TrackMesh } = ctxOnce();
  const def = Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `circuit "${id}" not found`);
  const track = Tracks.build(def);
  const run = (fn) => paintDigest(fn(freshPaint()));
  const slots = [];
  for (let i = 0; i < TrackMesh.GRID_SLOTS; i++) { const s = TrackMesh.gridSlot(track, i); slots.push(s.s, s.x); }
  return {
    gridSlots: TrackMesh.GRID_SLOTS,
    gridSlot: paintDigest(slots),
    gridBoxes: run((o) => TrackMesh.buildGridBoxes(track, o)),
    gridBoxes24: run((o) => TrackMesh.buildGridBoxes(track, o, 24)),
    pitLane: run((o) => TrackMesh.buildPitLane(track, o)),
    pitMarks: run((o) => TrackMesh.buildPitMarks(track, o)),
    pitHatch: paintDigest(TrackMesh.pitHatch(track)),
    pitHatchMesh: run((o) => TrackMesh.buildPitHatch(track, o)),
    pitBoxes: run((o) => TrackMesh.buildPitBoxes(track, o)),
    painted: paintDigest(track.pit && track.pit.row ? track.pit.row.painted : null),
  };
}

// Recorded on the pre-carve tree. #9717 re-recorded pitLane and pitMarks after fitting limiter lines and chevrons to the lane.
// #14130 re-recorded monza (PIT_MESH_PIN_PRINT=1): the Lesmo 2 R=65 m fillet shortens the lap 4.3 m and monza's
// real elevation is sampled by arc fraction, so grid and pit paint heights shift slightly; slot count unchanged.
const PAINT_PINNED = {
  monza: { gridSlots: 22, gridSlot: "e1063779346871e0", gridBoxes: "a37f0cf93db544a9", gridBoxes24: "0cdb60d6143935db",
    pitLane: "025304f5a0471693", pitMarks: "08e42fb36405bc00", pitHatch: "b1075bfbb9666cbf", pitHatchMesh: "4c5101f92571cce7",
    pitBoxes: "c17cfae0a70ceea3", painted: "dbd8e2a1fc96f54e" },
  jeddah: { gridSlots: 22, gridSlot: "f5a33cefc0fbae76", gridBoxes: "d39ba989ba127cf6", gridBoxes24: "a9e97075bc9e9978",
    pitLane: "45e7fc476e75e330", pitMarks: "73631f5b483d9c73", pitHatch: "7308a74babb3380d", pitHatchMesh: "91c3489a10a1a2bd",
    pitBoxes: "b606252171fc919b", painted: "1dfae9ceb60397ef" },
};

for (const id of Object.keys(PAINT_PINNED)) {
  test(`${id}: grid + pit paint buffers are bit-identical to the recorded hashes`, () => {
    const got = measurePaint(id);
    if (process.env.PIT_MESH_PIN_PRINT) console.log(id, JSON.stringify(got));
    assert.deepEqual(got, PAINT_PINNED[id]);
  });
}

// #9519 m2: on a BANKED grid the tarmac at offset o sits bankOffsetAt above the centreline's plane. The paint
// once rode that plane (one sample per slot, no bank), buried up to 35 mm at Indianapolis and lifted 10 mm
// off it at Okayama. Every vertex must sit GRID_LIFT above the banked surface under it, within 1 mm: the
// surface is the road's own node lerp, P + r·o + u·bankOffsetAt, between the two nodes around the vertex.
const GRID_LIFT = 0.05;
for (const id of ["indianapolis", "okayama", "miami"]) {
  test(`${id}: grid-box paint sits GRID_LIFT above the banked tarmac`, () => {
    const { track, TrackMesh, pos } = built(id);
    const { n, px, py, pz, rx, ry, rz, tx, ty, tz } = track;
    const nv = TrackMesh.GRID_SLOTS * QUADS_PER_SLOT * 4;
    const surf = (j, o) => {
      const u = TrackMesh.upOf(track, j), b = TrackMesh.bankOffsetAt(track, j, o);
      return { p: [px[j] + rx[j] * o + u[0] * b, py[j] + ry[j] * o + u[1] * b, pz[j] + rz[j] * o + u[2] * b], u };
    };
    let lo = Infinity, hi = -Infinity, banked = 0;
    for (let v = pos.length / 3 - nv; v < pos.length / 3; v++) {
      const V = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      let k = 0, bd = Infinity;
      for (let j = 0; j < n; j++) { const d = (V[0] - px[j]) ** 2 + (V[2] - pz[j]) ** 2; if (d < bd) { bd = d; k = j; } }
      const along = (j) => (V[0] - px[j]) * tx[j] + (V[1] - py[j]) * ty[j] + (V[2] - pz[j]) * tz[j];
      if (along(k) < 0) k = (k - 1 + n) % n;
      const k1 = (k + 1) % n, f = along(k) / Math.hypot(px[k1] - px[k], py[k1] - py[k], pz[k1] - pz[k]);
      const o = (V[0] - px[k]) * rx[k] + (V[1] - py[k]) * ry[k] + (V[2] - pz[k]) * rz[k];
      const A = surf(k, o), B = surf(k1, o);
      if (TrackMesh.bankOffsetAt(track, k, o) !== 0) banked++;
      let h = 0;
      for (let c = 0; c < 3; c++) h += (V[c] - (A.p[c] + (B.p[c] - A.p[c]) * f)) * (A.u[c] + (B.u[c] - A.u[c]) * f);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    assert.ok(banked >= 16, `${id}: the grid is banked (${banked} of ${nv} vertices)`);
    assert.ok(lo >= GRID_LIFT - 0.001, `${id}: paint ${(lo * 1000).toFixed(1)} mm above the tarmac, want ≥ ${GRID_LIFT * 1000 - 1}`);
    assert.ok(hi <= GRID_LIFT + 0.001, `${id}: paint ${(hi * 1000).toFixed(1)} mm above the tarmac, want ≤ ${GRID_LIFT * 1000 + 1}`);
  });
}

// #9574: the grid and pit paint builders live in the LAZY js/track/core/pit-mesh.js (TrackPitMesh), reached
// through TrackMesh's call-time forwarders (the hashes above run through them). The title never evaluates the
// file (not FULL); a track build carries it (LAZY_TRACK_BUILD, TRACK_VM). The garage exterior paints through the
// same forwarders: its one entry (game.js prepareExterior) awaits ensureScenery beside ensureGarageExterior.
test("pit-mesh.js is lazy, rides the track build, and its builders load in the track VM", () => {
  const manifest = require(path.join(ROOT, "tools", "manifest.cjs")), F = "js/track/core/pit-mesh.js";
  const where = ["FULL", "LAZY_TRACK_BUILD", "TRACK_VM"].map((k) => manifest[k].indexOf(F) >= 0);
  assert.deepEqual(where, [false, true, true], "pit-mesh.js: off the eager shell, on the track build and the track VM");
  const TrackPitMesh = vm.runInContext("TrackPitMesh", ctxOnce().sandbox);
  for (const k of ["buildGridBoxes", "buildPitLane", "buildPitLaneSteps", "buildPitMarks", "buildPitBoxes"]) {
    assert.equal(typeof TrackPitMesh[k], "function", `TrackPitMesh.${k}`);
  }
});
