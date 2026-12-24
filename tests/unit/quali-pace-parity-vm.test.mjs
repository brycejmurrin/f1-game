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
 * ±3 % of that circuit's own PACE-1 ratio (the calibrated one). The driven side is what
 * the model predicts: a solo AI flying lap from the production qualifying start
 * (quali-calibrate.mjs flyingLap, as in quali-absolute-parity-vm), for every fourth car.
 * Until #14433 it was the first RACING lap off the grid, whose standing start the model
 * does not cover, and the model had no battery and no run-up: Monza and Bahrain ran
 * 5.0 and 3.9 % slow at 1.34 against that flying lap.
 *
 * Run: node --test tests/unit/quali-pace-parity-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { flyingLap, METHOD } from "../../tools/check/quali-calibrate.mjs";
import { handling } from "../../car-studio/handling.mjs";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const PACES = [0.44, 1, 1.34];
const TOL = 0.03;
const KEEP = (i) => i % 4 === 0;   // the sampled field: every fourth grid slot

async function medianRatio(track, pace) {
  const g = await createGame({ track, carMeshes: false });   // the live circuit, which CALIB is measured on
  try {
    const a = g.apex, G = g.G;
    a.headless(true);
    a.setPhysics({ pace });
    await g.race(track, "day", "dry", { laps: 3 });
    a.setPhysics({ pace });
    assert.equal(G.PACE, pace, "the pace slider took");
    const cars = G.cars.filter((c, i) => !c.isPlayer && KEEP(i));
    assert.ok(cars.length >= 4, "a sampled field of " + cars.length);
    // The model first: every flyingLap() starts a new session, with a new field.
    const quali = g.sandbox.Quali.create(G), pole = quali.referencePole();
    const model = cars.map((c) => quali.carLap(c, G.track, G.gripMult(c)));
    const rs = [];
    for (const [i, c] of cars.entries()) rs.push(model[i] / (await flyingLap(g, track, c) / METHOD.hz));
    assert.equal(G.PACE, pace, "the pace slider held through the qualifying starts");
    rs.sort((x, y) => x - y);
    assert.ok(rs.length >= 4, track + " @" + pace + ": " + rs.length + " timed laps");
    return { ratio: rs[(rs.length / 2) | 0], pole };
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

// #14433: a racing class (F2 / F3 / GT) has no battery: game.js never deploys for one. Its simulated lap is the same
// rolling lap without the push. Carried over by an F1 car's battery gain instead, Bahrain read 3.9 % quick at PACE 1
// and 4.7 % at 1.34; before #14433 it read 2.7 % quick at the shipped PACE. With top speed as a hard cap it read 4 %
// slow at 0.44, where a car keeps the speed it had when X-mode closes.
test("bahrain: a class car's modelled lap tracks its driven lap at every PACE, with no battery in it", { timeout: 120000 }, async () => {
  const g = await createGame({ track: "bahrain", carMeshes: false }), step = g.step;
  try {
    const G = g.G, drive = handling.F2;
    g.apex.headless(true);
    await g.race("bahrain", "day", "dry", { laps: 3 });
    const q = g.sandbox.Quali.create(G, { classDrive: () => drive });
    const c = G.cars.find((x) => !x.isPlayer), grip = G.gripMult(c), lap = (o, raw) => q.carLap({ ...c, ...o }, G.track, grip, raw);
    assert.equal(lap({ ersDeploy: 0, ersRegen: 0 }), lap({ ersDeploy: 1, ersRegen: 1 }), "a class car has no battery");
    // flyingLap() stages an F1 car: give it the class drive before its first step, as tyreBaseModsFor() does.
    g.step = (n, dt) => { const m = G.player.tyreBaseMods; if (!m.drive) drive.fit(m); return step.call(g, n, dt); };
    for (const pace of [METHOD.pace, ...PACES]) {
      g.apex.setPhysics({ pace });
      const model = lap(), ratio = model / (await flyingLap(g, "bahrain", c) / METHOD.hz);
      assert.equal(G.PACE, pace, "the pace slider held");
      assert.equal(G.player.tyreBaseMods.drive, drive, "the driven car was the class car");
      assert.ok(Math.abs(ratio - 1) < 0.02, "F2 @" + pace + ": model/driven " + ratio.toFixed(3));
    }
  } finally { g.step = step; g.close(); }
});

// The garage's ERS part must not buy a human seat a simulated grid place.
test("an AI car's ERS build is worth lap time; a human seat's own build does not move its simulated lap", { timeout: 120000 }, async () => {
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const G = g.G;
    await g.race("monza", "day", "dry", { laps: 3 });
    const q = g.sandbox.Quali.create(G), c = G.cars.find((x) => !x.isPlayer), grip = G.gripMult(c);
    const lap = (o) => q.carLap({ ...c, ...o }, G.track, grip), weak = { ersDeploy: 0, ersRegen: 0 }, strong = { ersDeploy: 1, ersRegen: 1 };
    assert.ok(lap(strong) < lap(weak), "an AI car's ERS build is worth time");
    assert.equal(lap({ ...weak, human: true }), lap({ ...strong, human: true }), "a human seat reads the AI's build");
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

for (const track of ["monza", "monaco", "spa", "bahrain", "suzuka"]) {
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
