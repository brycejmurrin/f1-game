/* quali-pace-parity-vm.test.mjs — simulated qualifying tracks the DRIVEN field at every OVERALL SPEED.
 *
 * R3-RACE-INTEGRITY-1: QUALI_TRIM (js/race/quali-model.js) was fitted at PACE 1 and
 * scaled only the straight-line cap, so the modelled field (and the time-trial
 * medal pole, referencePole) drifted off the AI's driven pace as the slider moved:
 * model lap / the same car's driven lap, medians, monza 1.215 / 0.994 / 0.936 and
 * monaco 1.058 / 0.904 / 0.933 at PACE 0.44 / 1 / 1.34 — a free pole and TT gold
 * at the bottom notch, a pole 4 % beyond the field's pace at the top.
 *
 * THE ASSERTION: on each circuit the median ratio at PACE 0.44 and 1.34 sits within
 * ±3.5 % of that circuit's own PACE-1 ratio (the calibrated one). Measured the way
 * scratch/hunt3-race-integrity/quali-pace.cjs measures it — AI-only field, each
 * car's first full racing lap in sim time — on a SAMPLED field (every fourth car,
 * the rest retired before the start) so six VM races fit the time budget.
 *
 * Run: node --test tests/unit/quali-pace-parity-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const PACES = [0.44, 1, 1.34];
// 3.0 -> 3.5 % on Bryce's pick 3a (PR #14294, 2026-12-22): with the 18.25 / 1.88 grip pair (#14132) Monaco at PACE 0.44
// reads 3.3 % and Monza at 1.34 reads 3.4 %, spread over many corner exits.
const TOL = 0.035;
const KEEP = (i) => i % 4 === 0;   // the sampled field: every fourth grid slot

async function medianRatio(track, pace) {
  const g = await createGame({ pinCircuits: ["monza"], track, carMeshes: false });
  try {
    const a = g.apex, G = g.G;
    a.headless(true);
    a.setPhysics({ pace });
    await g.race(track, "day", "dry", { laps: 3 });
    a.setPhysics({ pace });
    assert.equal(G.PACE, pace, "the pace slider took");
    g.aiOnly();
    G.cars.forEach((c, i) => { if (!c.retired && !KEEP(i)) a.retire(i, "bench"); });
    // A benched car must be OUT of the world. retireCar parks it against the barrier, and on a street
    // circuit that is ON the road (#2162: a static body the AI steers round), so eight parked cars lined
    // the left of Monaco's start straight. A sampled car that brushed one stopped dead for 7 s and the
    // next two queued behind it (#5510: laps 6-9 s long from a 1 cm change of line): an obstacle course,
    // not the pace this test compares. Lift every benched car off the circuit.
    G.cars.forEach((c) => { if (c.retired) { c.x = (c.x >= 0 ? 1 : -1) * 500; c.xVis = c.x; c.parkedOnRoad = false; } });
    const cars = G.cars.filter((c) => !c.retired);
    assert.ok(cars.length >= 4, "a sampled field of " + cars.length);
    const quali = g.sandbox.Quali.create(G);
    const seen = cars.map((c) => c.lap || 0), lap = cars.map(() => null), last = cars.map(() => null);
    const DT = 1 / 60;
    let t = 0;
    for (let f = 0; f < Math.round(600 / DT) && lap.some((x) => x == null); f++) {
      g.step(1, DT); t += DT;
      cars.forEach((c, i) => {
        if ((c.lap || 0) > seen[i]) { if (last[i] != null && lap[i] == null) lap[i] = t - last[i]; last[i] = t; seen[i] = c.lap; }
      });
    }
    const rs = cars.map((c, i) => lap[i] && quali.carLap(c, G.track, G.gripMult(c)) / lap[i]).filter((r) => r > 0).sort((x, y) => x - y);
    assert.ok(rs.length >= 4, track + " @" + pace + ": " + rs.length + " timed laps");
    return { ratio: rs[(rs.length / 2) | 0], pole: quali.referencePole() };
  } finally { g.close(); }
}

// Mutation hunt 2026-11-20: QUALI_TRIM 0.92→0.80 survived the pace-parity suites.
// AI pole = QUALI_TRIM × raw top lap; the player medal pole is calibrated (no trim).
test("QUALI_TRIM pins AI pole scale vs player medal pole", { timeout: 120000 }, async () => {
  const g = await createGame({ pinCircuits: ["monza"], track: "monza", carMeshes: false });
  try {
    const G = g.G, sb = g.sandbox;
    await g.race("monza", "day", "dry", { laps: 3 });
    g.apex.headless(true);
    const quali = sb.Quali.create(G);
    const grip = typeof sb.TyreModel !== "undefined"
      ? sb.TyreModel.weatherGrip(sb.TyreModel.treadFor(G.raceWeather, G.trackWetness()), G.trackWetness())
      : G.gripMult();
    const top = { tierV: sb.Teams.TIER_V[0], skill: 1 };
    const raw = quali.carLap(top, G.track, grip, true);
    const ai = quali.referencePole();
    const medal = quali.referencePole("medal");
    assert.ok(raw > 0 && ai > 0 && medal > 0);
    assert.ok(Math.abs(ai / raw - 0.92) < 1e-12, `AI pole ${ai} / raw ${raw} = ${ai / raw}, want QUALI_TRIM 0.92`);
    // Medal pole stays on the calibrated flying lap (×0.9915), not QUALI_TRIM.
    assert.ok(Math.abs(medal - 0.9915 * quali.carLap(top, G.track, grip, false)) < 1e-9);
    assert.ok(Math.abs(ai / medal - (0.92 * raw) / medal) < 1e-12, "AI:medal ratio carries the 0.92 trim only on the AI side");
  } finally { g.close(); }
});

// A MODEL CHANGE MOVES THE TARGETS, NEVER A MEDAL ALREADY WON. The medal is decided
// once, at the line (SessionRecords.finish -> Quali.medalFor(lap, pole)), and stored
// with the ghost lap beside the pole it was measured against; Ghost.medal() reads that
// stored string. A refit of referencePole (#5783 Q1) must not take a gold away or
// hand one out: reload the class against a model whose pole is 10 % quicker and the
// held medal and its pole are the stored ones.
test("a stored time-trial medal is not recomputed when the pole model changes", { timeout: 120000 }, async () => {
  const g = await createGame({ pinCircuits: ["monza"], track: "monza", carMeshes: false });
  try {
    const G = g.G;
    G.daily.stop(); G.timeTrial = true; G.raceWeather = "dry";
    await G.startRace(); g.apex.go(); g.apex.headless(true);
    const R = G.records, Ghost = vm.runInContext("Ghost", g.ctx);
    const pole = G.referencePole("medal");
    assert.ok(pole > 0, "a medal pole");
    const lap = (t) => { Ghost.startLap(); for (let i = 0; i < 12; i++) Ghost.record(i * t / 12, i * 100, 0); };
    lap(pole * 0.999);
    assert.equal(R.finish(pole * 0.999, [], pole), true);
    assert.equal(Ghost.medal(), "gold", "a lap inside today's pole is gold");
    // The model changes: the same circuit now models a pole 10 % quicker. A slower
    // lap against it earns nothing and the gold lap stays the class best.
    const newPole = pole * 0.9;
    assert.equal(g.sandbox.Quali.medalFor(pole * 0.999, newPole), null, "against the new pole that lap would hold no medal");
    lap(pole * 1.01);
    R.finish(pole * 1.01, [], newPole);
    assert.equal(Ghost.medal(), "gold", "a later, slower lap does not re-grade the held medal");
    R.begin();   // a new session on the same class reloads the stored ghost
    assert.equal(Ghost.medal(), "gold", "the stored medal survives the reload");
    assert.equal(Ghost.meta().pole, +pole.toFixed(3), "and still names the pole it was won against");
  } finally { g.close(); }
});

for (const track of ["monza", "monaco"]) {
  test(`${track}: the modelled field's lap tracks the driven lap at every PACE`, { timeout: 240000 }, async (t) => {
    const at = {};
    for (const pace of PACES) at[pace] = await medianRatio(track, pace);
    const ref = at[1].ratio;
    const msg = PACES.map((p) => p + ":" + at[p].ratio.toFixed(3) + " (pole " + at[p].pole.toFixed(1) + " s)").join("  ");
    t.diagnostic(msg);
    for (const pace of [0.44, 1.34]) {
      const d = at[pace].ratio / ref - 1;
      assert.ok(Math.abs(d) <= TOL, `${track} PACE ${pace}: model/driven ${at[pace].ratio.toFixed(3)} is ${(d * 100).toFixed(1)} % off PACE 1's ${ref.toFixed(3)} — ${msg}`);
    }
  });
}
