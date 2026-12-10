/* curvature-contract-vm.test.mjs — "the arc must not reach the driver"
 * (AGENTS.md §Physics, docs/PHYSICS.md §Curvature channels) as BEHAVIOUR.
 *
 * curvature-channels.test.mjs counts `.curvature(` call sites per file: it is
 * bookkeeping, and it passed with three deliberate violations injected into
 * game.js (audit 2026-11-09). This file drives the real game headless instead.
 *
 * With assists off (ROAD_FOLLOW 0, raceLineAssist 0), the player is put on a
 * straight and at the three tightest corners of three circuits, alone (every
 * AI car retired), and one fixed input is held for 40 steps. Then the SAME
 * trial is re-run from the same snapshot with every runtime curvature,
 * racing-line and attack-zone table replaced by a different one: track.curv
 * (what Tracks.curvature reads), lineRoadK, lineK (what TrackLine.pathK
 * reads, #10399), the line LUTs (line / lineIn / lineOut / lineW), and the
 * baked attack zones (attackQ, toTurnIn). The
 * road's geometry, grade, banking and surface are untouched, so anything
 * legitimately local stays equal. The world-frame heading change, distance
 * travelled and yaw rate must be bit-identical: a difference means something
 * derived from the arc, the racing line or an attack zone moved the player.
 * Comparing a straight with a corner directly cannot be exact — grade,
 * banking, kerbs and the wind's world direction differ by location and are
 * allowed to — so the counterfactual holds the place and changes only the
 * arc. Sanity: a trial differs from its counterfactual when ROAD_FOLLOW is
 * on (the assist is meant to read the arc), so the swap is seen at all.
 * A further test keeps the AI field alive (not retired), parks it half a lap
 * from the player so a 40-step window cannot touch, and swaps the same tables
 * (#7931 m4 / #7397 P6): the field's step runs, and the player still must not
 * move with the arc. The last test runs the same guard with LEARN's Racing
 * Lines drill active (#6559 step 10).
 * Run: node --test tests/unit/curvature-contract-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const CIRCUITS = ["monza", "monaco", "suzuka"];
const DT = 1 / 60, STEPS = 40;
const GRIP_LEVELS = [1, 5, 10];   // GRIP STEER: OFF, mid, full (#7928 member 6: the contract holds at every level)
const INPUTS = [{ steer: 0.3, throttle: true, brake: false }, { steer: -0.6, throttle: false, brake: true }];
let g = null;
before(async () => { g = await createGame({ storage: { trackId: CIRCUITS[0] } }); });
after(() => { if (g) g.close(); });

const isPlain = (v) => v && typeof v === "object" &&
  (Array.isArray(v) || ArrayBuffer.isView(v) || Object.getPrototypeOf(v) === Object.prototype);
const copy = (v, d = 0) => {
  if (!isPlain(v) || d > 4) return v;
  if (ArrayBuffer.isView(v)) return v.slice();
  if (Array.isArray(v)) return v.map((x) => copy(x, d + 1));
  const o = {}; for (const k of Object.keys(v)) o[k] = copy(v[k], d + 1); return o;
};

async function setup(id, opts = {}) {
  await g.race(id);
  const A = g.apex, G = g.G;
  A.headless(true); A.go();
  // The solo trials retire the field. The alive trial leaves every AI car
  // running; the test parks them half a lap away before each compared window.
  if (!opts.alive) G.cars.forEach((c, i) => { if (!c.isPlayer) A.retire(i, "bench"); });
  assert.equal(G.ROAD_FOLLOW, 0, "ROAD_FOLLOW ships at 0");
  for (const bad of [-1, NaN, Infinity, "1", null]) { G.ROAD_FOLLOW = bad; assert.equal(G.ROAD_FOLLOW, 0, "the setter rejects " + String(bad)); }
  assert.equal(G.raceLineAssist, 0, "raceLineAssist ships at 0");
  const p = G.player, tr = G.track;
  const snap = () => { const o = {}; for (const k of Object.keys(p)) o[k] = copy(p[k]); return { o, raceT: G.raceT }; };
  const restore = (s) => {
    for (const k of Object.keys(p)) if (!(k in s.o)) delete p[k];
    for (const k of Object.keys(s.o)) p[k] = copy(s.o[k]);
    G.raceT = s.raceT;
  };
  // Every runtime table derived from the arc, the racing line or the attack zones, swapped in place.
  const TABLES = ["curv", "lineRoadK", "lineK", "line", "lineIn", "lineOut", "lineW", "attackQ", "toTurnIn"].filter((k) => ArrayBuffer.isView(tr[k]));
  const swap = () => {
    const saved = TABLES.map((k) => tr[k].slice());
    for (const k of TABLES) {
      const a = tr[k];
      for (let i = 0; i < a.length; i++) a[i] = k === "curv" || k === "lineRoadK" || k === "lineK" ? -3 * a[i] + 0.02 * Math.sin(i * 0.37) : k === "lineW" ? a[i] * 0.5 + 1 : -a[i] + 1.5 * Math.sin(i * 0.11);
    }
    return () => TABLES.forEach((k, j) => tr[k].set(saved[j]));
  };
  const trial = (input) => {
    const h0 = p.head; let dist = 0, px = p.px, pz = p.pz; const yaw = [];
    for (let i = 0; i < STEPS; i++) {
      A.act(input, DT, 1);
      dist += Math.hypot(p.px - px, p.pz - pz); px = p.px; pz = p.pz; yaw.push(p.yawRateCur);
    }
    return { dHead: p.head - h0, dist, yaw };
  };
  // Straight = the lowest |k| s; corners = the three highest, 80 m apart.
  const ks = [];
  for (let s = 0; s < tr.total; s += 2) ks.push({ s, k: Math.abs(g.sandbox.Tracks.curvature(tr, s)) });
  const byK = ks.slice().sort((a, b) => b.k - a.k), corners = [];
  for (const c of byK) { if (corners.every((o) => Math.min(Math.abs(o.s - c.s), tr.total - Math.abs(o.s - c.s)) > 80)) corners.push(c); if (corners.length === 3) break; }
  const straight = ks.slice().sort((a, b) => a.k - b.k)[0];
  return { A, G, p, tr, snap, restore, swap, trial, TABLES, places: [{ name: "straight", ...straight }, ...corners.map((c, i) => ({ name: "corner" + (i + 1), ...c }))] };
}

function placeAt(r, s, speed) {
  r.A.jump(s / r.tr.total, speed, 0);
  r.A.act({ steer: 0, throttle: true, brake: false }, DT, 2);   // settle the teleport
}

for (const id of CIRCUITS) {
  test(`${id}: with assists off, swapping the arc and the racing line changes nothing the player does`, async () => {
    const r = await setup(id);
    assert.deepEqual(["curv", "lineK", "line", "attackQ", "toTurnIn"].filter((t) => !r.TABLES.includes(t)), [], `tables missing from the track (has ${r.TABLES})`);
    const GS = g.sandbox.GripSteer;
    assert.ok(GS && GS.setLevel, "GripSteer is loaded");
    try {
    for (const level of GRIP_LEVELS) {
    GS.setLevel(level);
    for (const pl of r.places) {
      for (const input of INPUTS) {
        for (const speed of [20, 55]) {
          placeAt(r, pl.s, speed);
          const s0 = r.snap();
          const real = r.trial(input);
          r.restore(s0);
          const unswap = r.swap();
          let alt;
          try { alt = r.trial(input); } finally { unswap(); }
          const where = `${id} grip=${level} ${pl.name} s=${pl.s} |k|=${pl.k.toFixed(4)} v=${speed} steer=${input.steer}`;
          assert.equal(alt.dHead, real.dHead, `${where}: heading change moved with the arc`);
          assert.equal(alt.dist, real.dist, `${where}: distance moved with the arc`);
          assert.deepEqual(alt.yaw, real.yaw, `${where}: yaw rate moved with the arc`);
        }
      }
    }
    }
    } finally { GS.setLevel(1); }
  });
}

// Half a lap of road, then a few car lengths, so the running field cannot reach the player
// in 40 steps (55 m/s × 40/60 s ≈ 37 m) and cannot stack on one station.
function parkField(r, playerS) {
  const L = r.tr.total;
  let n = 0;
  r.G.cars.forEach((c, i) => {
    if (c.isPlayer || c.retired) return;
    const s = (playerS + L * 0.5 + n * 18) % L;
    assert.ok(r.A.aiPlace(i, s / L, 30, ((n % 5) - 2) * 1.5), `aiPlace ${i} on ${r.tr.id || "?"}`);
    n++;
  });
  assert.ok(n >= 10, `parked ${n} AI cars — the field is not alive`);
}

test("with the AI field alive, swapping the arc, the racing line and the attack zones changes nothing the player does", async () => {
  for (const id of CIRCUITS) {
    const r = await setup(id, { alive: true });
    const running = r.G.cars.filter((c) => !c.isPlayer && !c.retired);
    assert.ok(running.length >= 10, `${id}: the AI field is alive (${running.length})`);
    assert.deepEqual(["curv", "lineK", "line", "attackQ", "toTurnIn"].filter((t) => !r.TABLES.includes(t)), [], `${id}: tables missing (has ${r.TABLES})`);
    for (const pl of r.places) {
      for (const input of INPUTS) {
        for (const speed of [20, 55]) {
          placeAt(r, pl.s, speed);
          parkField(r, pl.s);
          const s0 = r.snap();
          const real = r.trial(input);
          r.restore(s0);
          parkField(r, pl.s);
          const unswap = r.swap();
          let alt;
          try { alt = r.trial(input); } finally { unswap(); }
          const where = `${id} AI-alive ${pl.name} s=${pl.s} |k|=${pl.k.toFixed(4)} v=${speed} steer=${input.steer}`;
          assert.equal(alt.dHead, real.dHead, `${where}: heading change moved with the arc`);
          assert.equal(alt.dist, real.dist, `${where}: distance moved with the arc`);
          assert.deepEqual(alt.yaw, real.yaw, `${where}: yaw rate moved with the arc`);
        }
      }
    }
  }
});

test("the swap is visible: with ROAD_FOLLOW on (an assist that reads the arc) the trial does change", async () => {
  const r = await setup(CIRCUITS[0]);
  const corner = r.places[1];
  r.G.ROAD_FOLLOW = 1;
  try {
    placeAt(r, corner.s, 40);
    const s0 = r.snap();
    const real = r.trial(INPUTS[0]);
    r.restore(s0);
    const unswap = r.swap();
    let alt;
    try { alt = r.trial(INPUTS[0]); } finally { unswap(); }
    assert.notEqual(alt.dHead, real.dHead, "ROAD_FOLLOW reads the arc, so the swap must show — the harness is blind otherwise");
  } finally { r.G.ROAD_FOLLOW = 0; }
});

// THE RACING LINES DRILL (js/learn-drills/lines.js, #6559 step 10, #6551 §3) shows the racing line's lesson and scores
// against cones; neither may reach the car. From the drill's own begin() checkpoint, one LATE run by the helper's
// pursuit driver (no curvature, no racing line in it) is driven three ways: with the drill's host sampling and its
// widget drawing every frame, with neither run at all, and with the host and widget on while every arc and
// racing-line table is swapped. The car's trace must be bit-identical all three times, and the swapped run must
// score exactly what the real one did (the cones come from turn metadata and width, never from the arc).
test("the Racing Lines drill: its host and widget on or off, and the arc swapped under it, the car does the same", async () => {
  const { linesDrill } = await import("../helpers/lines-drill-vm.mjs");
  const run = await linesDrill();
  try {
    const G = run.G, tr = G.track;
    assert.equal(G.ROAD_FOLLOW, 0, "ROAD_FOLLOW ships at 0");
    assert.equal(G.raceLineAssist, 0, "raceLineAssist ships at 0");
    const TABLES = ["curv", "lineRoadK", "lineK", "line", "lineIn", "lineOut", "lineW", "attackQ", "toTurnIn"].filter((k) => ArrayBuffer.isView(tr[k]));
    assert.deepEqual(["curv", "lineK", "line", "attackQ", "toTurnIn"].filter((t) => !TABLES.includes(t)), [], `tables missing from the track (has ${TABLES})`);
    const STEPS = 60 * 30;
    // Every compared run starts from a RETRY: the launch's first run is a warm-up (its drill goal is armed by begin(),
    // not by the checkpoint restore, so it finishes one frame later with the same trace).
    run.drive("late", { steps: STEPS });
    assert.ok(run.retry());
    const on = run.drive("late", { steps: STEPS });
    assert.ok(on.result && on.result.clean, "the drill scored a counted LATE run: " + (on.result && on.result.reason));
    const score = (r) => JSON.parse(JSON.stringify({ value: r.value, gateS: r.gateS, metrics: r.metrics }));
    assert.ok(run.retry());
    const off = run.drive("late", { tick: false, guide: false, steps: on.trace.length });
    assert.deepEqual(off.trace, on.trace, "the drill's host and widget moved the car");
    assert.ok(run.retry());
    const saved = TABLES.map((k) => tr[k].slice());
    for (const k of TABLES) {
      const a = tr[k];
      for (let i = 0; i < a.length; i++) a[i] = k === "curv" || k === "lineRoadK" || k === "lineK" ? -3 * a[i] + 0.02 * Math.sin(i * 0.37) : k === "lineW" ? a[i] * 0.5 + 1 : -a[i] + 1.5 * Math.sin(i * 0.11);
    }
    let swapped;
    try { swapped = run.drive("late", { steps: STEPS }); } finally { TABLES.forEach((k, j) => tr[k].set(saved[j])); }
    assert.deepEqual(swapped.trace, on.trace, "the arc or the racing line reached the car through the drill");
    assert.ok(swapped.result, "the swapped run finished");
    assert.deepEqual(score(swapped.result), score(on.result), "the drill's score moved with the arc");
  } finally { run.close(); }
});
