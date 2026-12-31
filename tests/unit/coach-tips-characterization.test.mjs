/* coach-tips-characterization.test.mjs — #9577 m3: the coach's tip classifier (which tip a car state earns, the
 * braking-effort scalar and the "loaded" / "following" gates) pinned as a RECORDED TABLE before it moved out of the
 * DrivingCoachBody create() closure. Every row was recorded on the pre-carve code (tip f1d469e6) and must read the
 * same after it: a row that changes is a behaviour change, never a re-record.
 *
 * Driven only through the body's public surface (advice(c) → the tip's text, status() → brakeUse) and loaded in
 * manifest order, so the same file proves both sides of the carve.
 *
 * Run: node --test tests/unit/coach-tips-characterization.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const MANIFEST = require("../../tools/manifest.cjs");
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
// The coach body and whatever leaf of it the manifest loads ahead of it, in LAZY_RACE_SESSION order.
const COACH_FILES = MANIFEST.LAZY_RACE_SESSION.filter((f) => f === "js/race/driving-coach.js" || f.startsWith("js/race/coach-"));

function fixture(extra = {}) {
  const base = { speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1, s: 100, x: 0 };
  const G = Object.assign({ player: base, cars: [], track: { total: 1000, def: { turns: [0.1, 0.5] } },
    state: "race", raceT: 0, paused: false, vTop: () => 100, LAT_MAX: 30, trackWetness: () => 0, cautionLevel: () => 0,
    store: { get: (k, d) => d, set() {} }, $: () => null, timeTrial: false, practice: false,
    daily: { isActive: () => false }, netPlay: { active: () => false }, records: { invalidate() {}, config: () => ({}) },
    tyres: { on: () => false }, pits: { ownedTyres: () => [], choices: () => [], estimate: () => null }, announce: () => true }, extra);
  const ins = { update() {}, reset() {}, summary: () => ({}), journal: () => [], forecast: () => null, network: () => null,
    startDrill: () => true, attempts: () => [], mastery: () => null };
  const ctx = vm.createContext({
    RaceInsights: { create: () => ins }, MasteryStore: { DRILLS: { free: "Free practice" } },
    SettingRow: { paint() {}, disable() {}, wire() {} }, Ghost: { timeAt: () => null, bestTime: () => 60 },
    PhysicsConsts: { BRAKE: 22, REVISION: "test" }, DrivingCoach: { GOALS: [] },
  });
  for (const f of ["js/core/mat4.js", "js/physics/tyre-model.js"]) vm.runInContext(read(f), Object.assign(ctx, { window: ctx }), { filename: absSrc(f) });
  for (const f of COACH_FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const coach = vm.runInContext("DrivingCoachBody", ctx).create(G);
  return { coach, G, base };
}

// Tip text → id, so a row reads as the classifier's verdict and not as copy.
const ID_OF = {
  "OFF TRACK — SLOW DOWN AND REJOIN GENTLY": "recovery", "EASE THE BRAKE AS YOU TURN": "trail",
  "REAR SLIDING — EASE THE THROTTLE": "power", "REAR SLIDING — EASE THE BRAKE GENTLY": "rearBrake",
  "REAR SLIDING — KEEP INPUTS SMOOTH": "rearCoast", "WAKE COSTING FRONT GRIP — LEAVE ROOM ON EXIT": "wake",
  "FRONTS SLIDING — UNWIND SOME STEERING": "front", "CLOSE THE WING — STRAIGHT MODE LOSES GRIP IN CORNERS": "xmode",
  "COASTING ON THE STRAIGHT — CHECK YOUR THROTTLE": "coasting", "": "",
};
const rear = { rearUtil: 0.97, frontUtil: 0.6, slipRear: 0.12 };
const wake = { brakeDemand: 0, throttleDemand: 0.5, wake: 0.8, _dirtyAirMul: 0.9, aeroX: 0, frontUtil: 0.95, slipFront: 0.1, steerAngle: 0.05 };
const coast = { speed: 60, brakeDemand: 0, throttleDemand: 0, steerAngle: 0, lateralAccel: 0 };

// [name, car fields over the fixture's car, expected tip id] — recorded on f1d469e6.
const TIP_TABLE = [
  ["no car fields beyond the default: driving", {}, ""],
  ["finished", { finished: true, offroad: true }, ""],
  ["retired", { retired: true, offroad: true }, ""],
  ["in the pit lane", { pitState: "entry", offroad: true }, ""],
  ["pitState none is not the pits", { pitState: "none", offroad: true }, "recovery"],
  ["stopped", { speed: 0, offroad: true }, ""],
  ["reversing", { speed: -3, offroad: true }, ""],
  ["off-road at walking pace", { speed: 1, offroad: true }, "recovery"],
  ["below 20% of vTop", { speed: 19, ...rear }, ""],
  ["at 20% of vTop", { speed: 20, ...rear, throttleDemand: 1 }, "power"],
  ["rear slide under brake", { ...rear, brakeDemand: 0.5 }, "rearBrake"],
  ["rear slide on throttle", { ...rear, brakeDemand: 0, throttleDemand: 0.5 }, "power"],
  ["rear slide coasting", { ...rear, brakeDemand: 0, throttleDemand: 0 }, "rearCoast"],
  ["rear util high, no slip", { rearUtil: 0.99, frontUtil: 0.6, slipRear: 0.01 }, ""],
  ["rear and front both loaded", { rearUtil: 0.95, frontUtil: 0.9, slipRear: 0.12 }, ""],
  ["full trail brake (dry plateau)", { brakeDemand: 1, axEstSm: -21.7, steerAngle: 0.1 }, "trail"],
  ["trail at a third of the ceiling", { brakeDemand: 1, axEstSm: -8, steerAngle: 0.1 }, ""],
  ["hard brake, straight wheel", { brakeDemand: 1, axEstSm: -21.7, steerAngle: 0.01 }, ""],
  ["decel without the pedal", { brakeDemand: 0, throttleDemand: 0.4, axEstSm: -21.7, steerAngle: 0.1 }, ""],
  ["wake costing the fronts", { ...wake }, "wake"],
  ["wake, assisted lock", { ...wake, _coachAssisted: true }, "front"],
  ["wake, incident lap", { ...wake, incidentInvalidLap: true }, "front"],
  ["wake, DNS", { ...wake, dnf: "dns" }, "front"],
  ["wake, flaps open", { ...wake, aeroX: 0.2 }, "front"],
  ["wake, no dirty-air loss", { ...wake, _dirtyAirMul: 1 }, "front"],
  ["wake, dirty-air mul unknown", { ...wake, _dirtyAirMul: undefined }, "front"],
  ["front slide", { frontUtil: 0.97, slipFront: 0.12, steerAngle: 0.1 }, "front"],
  ["front util, no steer", { frontUtil: 0.97, slipFront: 0.12, steerAngle: 0.01 }, ""],
  ["straight mode while cornering", { aeroX: 0.8, lateralAccel: 8, speed: 60 }, "xmode"],
  ["straight mode, slow", { aeroX: 0.8, lateralAccel: 8, speed: 39 }, ""],
  ["straight mode, light lateral", { aeroX: 0.8, lateralAccel: 5, speed: 60 }, ""],
  ["coasting on a clear straight", { ...coast }, "coasting"],
  ["coasting, slow", { ...coast, speed: 39 }, ""],
  ["coasting while steering", { ...coast, steerAngle: 0.03 }, ""],
  ["coasting, lateral under 15% of LAT_MAX", { ...coast, lateralAccel: 4.4 }, "coasting"],
  ["coasting, lateral over 15% of LAT_MAX", { ...coast, lateralAccel: 4.6 }, ""],
  ["lift with a dab of brake", { ...coast, brakeDemand: 0.02 }, "coasting"],
];

test("tip table: the classifier's verdict per car state is unchanged", () => {
  const { coach, base } = fixture();
  const got = TIP_TABLE.map(([name, fields]) => [name, ID_OF[coach.advice({ ...base, ...fields })]]);
  assert.deepEqual(got, TIP_TABLE.map(([name, , id]) => [name, id]));
});

test("following: a car just ahead on the same line suppresses a coasting tip", () => {
  const rows = [
    // [name, rival fields, expected]
    ["no rival", null, "coasting"],
    ["rival 20 m ahead, same line", { s: 120, x: 1 }, ""],
    ["rival 20 m ahead, other side", { s: 120, x: 4 }, "coasting"],
    ["rival beyond max(10, speed) m", { s: 170, x: 0 }, "coasting"],
    ["rival behind", { s: 90, x: 0 }, "coasting"],
    ["rival ahead across the line", { s: 30, x: 0, carS: 990 }, ""],
    ["rival retired", { s: 120, x: 0, retired: true }, "coasting"],
    ["rival in the pits", { s: 120, x: 0, pitState: "box" }, "coasting"],
    ["rival pitState none", { s: 120, x: 0, pitState: "none" }, ""],
  ];
  const got = rows.map(([name, rival]) => {
    const { coach, G, base } = fixture();
    const car = { ...base, ...coast, s: rival && rival.carS != null ? rival.carS : 100 };
    G.cars = rival ? [car, { speed: 60, ...rival }] : [car];
    return [name, ID_OF[coach.advice(car)]];
  });
  assert.deepEqual(got, rows.map(([name, , id]) => [name, id]));
  const { coach, G, base } = fixture({ track: { total: 0 } });
  G.cars = [base, { s: 120, x: 0, speed: 60 }];
  assert.equal(ID_OF[coach.advice({ ...base, ...coast })], "coasting", "no lap length: nobody is followed");
});

test("brakeUse: braking effort against the brake ceiling, clamped 0..1", () => {
  const rows = [[undefined, 0], [0, 0], [5, 0], [-11, 0.5], [-22, 1], [-40, 1]];
  const got = rows.map(([ax]) => {
    const { coach, G, base } = fixture();
    G.player = { ...base, axEstSm: ax };
    return [ax, coach.status().brakeUse];
  });
  assert.deepEqual(got, rows);
});

test("the trail tip reads braking effort against the wet road's brakes (#15851); dry is the table above", () => {
  const c = { brakeDemand: 1, axEstSm: -16, steerAngle: 0.1 };   // full pedal on a full wet: 22 x 0.75
  const tip = (wetness, grip) => {
    const { coach, G, base } = fixture({ trackWetness: () => wetness, gripMult: () => grip });
    return ID_OF[coach.advice({ ...base, ...c }, G)];
  };
  assert.equal(tip(1, 0.75), "trail", "all the wet tyre holds is full effort");
  assert.equal(tip(0, 1), "", "the same deceleration in the dry is not");
});

test("the Charge drill's name and guide are true for every class: energy is only asked of an F1 car (#15498)", () => {
  const ctx = vm.createContext({});
  for (const f of ["js/race/mastery-store.js", "js/race/coach-tips.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const name = vm.runInContext("MasteryStore.DRILLS.charge", ctx);
  const guide = vm.runInContext("CoachTips.drillGuide", ctx)("charge", { tries: [], brakingRef: () => "", fmtTime: String });
  const energy = /store|energy|DEPLOY|BOOST/i;
  assert.deepEqual([name, ...guide.split(/(?<=\.) /)].filter((s) => energy.test(s) && !s.startsWith("In an F1 car")), []);
});
