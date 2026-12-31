/* ai-pits-vm.test.mjs — the AI field makes its own pit stops, in the Node VM (tools/lib/game-vm.cjs).
 *
 * Tracker #14976 R24-R26: deleting the only `pits.think(c)` call, dropping the pit-lane limit for an AI, or fitting
 * the fallback compound instead of the plan's all stayed green, because every other test arms the stop, or calls
 * think(), by hand. Here nothing is armed by hand: 22 AI cars race 10 laps of Bahrain with TYRE WEAR on until the
 * whole field has stopped once, and the tests read what they did.
 *
 * R33 runs a second race with a safety car out before the planned stops.
 *
 * Run: node --test tests/unit/ai-pits-vm.test.mjs   (~30 s, two races)
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const SC_LAP = 3, SC_FRAC = 0.6;   // R33: the safety car comes out with the leader here, a lap before the first planned stops
const LAPS = 10, CAP_S = 760;   // the last planned stop is served near 680 s
const CODE = { soft: "S", medium: "M", hard: "H" }, CLASS = { S: "soft", M: "medium", H: "hard" };
let rows = [], limit = 0;

/** What AiStrategy.compoundFor would fit with no plan (the last lines of aiClassFor in js/race/pit-strategy.js). */
function fallbackFor(G, c, TyreModel, AiStrategy) {
  const left = Math.max(1, LAPS - c.lap + 1 - c.s / G.track.total);
  const dry = AiStrategy.compoundFor(left, (cls) => G.tyres.planLaps(TyreModel.AI_CLASS[cls].life, LAPS));
  return CLASS[c.tyre.code] === dry ? (dry === "medium" ? "hard" : "medium") : dry;
}

before(async () => {
  const g = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } });
  try {
    await g.race("bahrain", "day", "dry", { laps: LAPS });
    const { apex: a, G } = g;
    const { TyreModel, AiStrategy } = vm.runInContext("({ TyreModel, AiStrategy })", g.ctx);
    a.headless(true);
    a.carRole(G.cars.findIndex((c) => c.isPlayer), { human: false });   // a parked player ends the race early
    a.go();
    limit = G.pits.limit();
    rows = G.cars.filter((c) => c.pitPlan && c.pitPlan.stops > 0).map((c) => {
      c.dnfAt = null;   // no reliability retirements: every planned stop should happen
      return { c, code: c.code, grid: c.pitPlan.lapsAt[0], arm: null, boxed: false, done: false, laneTicks: 0, laneMax: 0, fitted: null };
    });
    for (let i = 0; i < CAP_S * 60 && rows.some((r) => !r.done); i++) {
      a.step(1 / 60, 1);
      for (const r of rows) {
        if (r.done) continue;
        const c = r.c;
        if (c.pitArmed && !r.arm) {
          r.arm = { lap: c.lap, why: c.pitWhy, due: c.pitPlan.lapsAt[0], planned: c.pitPlan.seq[1], next: c.pitNext && c.pitNext.code,
            fallback: fallbackFor(G, c, TyreModel, AiStrategy) };
        }
        if (c.pitState === "box") r.boxed = true;
        if (G.pits.inLane(c)) { r.laneTicks++; r.laneMax = Math.max(r.laneMax, c.speed); }
        else if (r.boxed) { r.done = true; r.fitted = c.tyre.code; }
      }
    }
  } finally { g.close(); }
});

const show = (list) => list.map((r) => `${r.code} ${JSON.stringify({ ...r, c: undefined })}`).join("\n");

test("#14976 R24: every AI with a planned stop calls it on its planned lap and is served", () => {
  assert.ok(rows.length >= 20, `control: a field with planned stops (${rows.length})`);
  const missed = rows.filter((r) => !r.arm || !r.done);
  assert.equal(missed.length, 0, `never boxed:\n${show(missed)}`);
  const planned = rows.filter((r) => r.arm.why === "plan");
  assert.ok(planned.length > rows.length / 2, `${planned.length} of ${rows.length} stops are "plan" calls`);
  const wrongLap = planned.filter((r) => r.arm.lap !== r.arm.due || r.arm.due < 2);
  assert.equal(wrongLap.length, 0, `called off the planned lap:\n${show(wrongLap)}`);
  assert.ok(planned.some((r) => r.arm.due === r.grid), "control: some car kept the stop lap it was given on the grid");
});

test("#14976 R25: an AI holds the pit-lane limit from the entry line to the exit line", () => {
  assert.ok(limit > 10, `control: a real limit (${limit} m/s)`);
  const inLane = rows.filter((r) => r.laneTicks > 60);
  assert.ok(inLane.length >= 20, `control: ${inLane.length} cars were timed in the lane`);
  assert.ok(inLane.some((r) => r.laneMax > limit * 0.98), "control: the limit is what holds the cars, not something slower");
  const over = inLane.filter((r) => r.laneMax > limit + 0.1);
  assert.equal(over.length, 0, `over the ${limit.toFixed(2)} m/s limit:\n${show(over)}`);
});

test("#14976 R26: an AI fits its plan's compound, also where the no-plan rule would fit another", () => {
  const served = rows.filter((r) => r.arm && r.fitted);
  const differs = served.filter((r) => r.arm.planned !== r.arm.fallback);
  assert.ok(differs.length >= 3, `control: ${differs.length} cars planned a compound the fallback would not pick`);
  const wrong = served.filter((r) => r.arm.next !== CODE[r.arm.planned] || r.fitted !== CODE[r.arm.planned]);
  assert.equal(wrong.length, 0, `not the planned compound:\n${show(wrong)}`);
});

test("#14976 R33: a safety car brings an AI in before its planned lap, and that stop is served", async () => {
  const g = await createGame({ track: "bahrain", carMeshes: false, storage: { tyreWear: "real" } });
  try {
    await g.race("bahrain", "day", "dry", { laps: LAPS });
    const { apex: a, G } = g;
    a.headless(true);
    a.carRole(G.cars.findIndex((c) => c.isPlayer), { human: false });
    a.go();
    const cars = G.cars.filter((c) => c.pitPlan && c.pitPlan.stops > 0);
    for (const c of cars) c.dnfAt = null;
    const calls = new Map();
    const watch = () => {
      for (const c of cars) {
        if (c.pitArmed && !calls.has(c)) {
          calls.set(c, { code: c.code, lap: c.lap, due: c.pitPlan.lapsAt[0], why: c.pitWhy, from: c.tyre.code, planned: CODE[c.pitPlan.seq[1]], boxed: false, out: false });
        }
        const r = calls.get(c);
        if (!r || r.out) continue;
        if (r.inLap == null && G.pits.inLane(c)) r.inLap = c.lap;
        if (c.pitState === "box") r.boxed = true;
        else if (r.boxed && !G.pits.inLane(c)) { r.out = true; r.fitted = c.tyre.code; r.stops = c.pitStops; }
      }
    };
    for (let i = 0; i < 400 * 60 && !cars.some((c) => c.lap >= SC_LAP && c.s > SC_FRAC * G.track.total); i++) { a.step(1 / 60, 1); watch(); }
    assert.equal(calls.size, 0, `control: nobody was called in on green: ${show([...calls.values()])}`);
    G.holdCaution(3, "SAFETY CAR");
    const early = () => [...calls.values()].filter((r) => r.why === "caution" && r.lap < r.due);
    for (let i = 0; i < 180 * 60 && !(early().length && early().every((r) => r.out)); i++) { a.step(1 / 60, 1); watch(); }
    assert.equal(G.cautionLevel(), 3, "control: the safety car is still out");
    assert.ok(early().length >= 3, `${early().length} cars were called in early by the safety car:\n${show([...calls.values()])}`);
    const unserved = early().filter((r) => !r.out || !(r.inLap < r.due) || r.stops !== 1 || r.fitted !== r.planned || r.fitted === r.from);
    assert.equal(unserved.length, 0, `called in early but not served as planned:\n${show(unserved)}`);
  } finally { g.close(); }
});
