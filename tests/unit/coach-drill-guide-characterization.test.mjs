/* coach-drill-guide-characterization.test.mjs — #9661 m1: the practice drill guide (the `#pm-drill-status` line the
 * coach's paint() writes: the drill's instructions, the last attempt, this session's tally and the saved best, each
 * score in its drill's own unit) pinned as a RECORDED TABLE before the text moved out of the DrivingCoachBody
 * create() closure. Every row was recorded on the pre-carve code (tip bfe33c83) and must read the same after it: a row
 * that changes is a behaviour change, never a re-record.
 *
 * Driven only through the body's public surface (setPracticeGoal(mode) → paint() → the node's text) and loaded in
 * manifest order, so the same file proves both sides of the carve.
 *
 * Run: node --test tests/unit/coach-drill-guide-characterization.test.mjs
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

// Every drill the guide knows, plus one it does not ("mystery": the catalogue has it, the guide has no row).
const MODES = ["free", "sector", "corner", "lap", "braking", "trail", "grip", "taper", "harvest", "torque", "cooling",
  "groove", "charge", "thermal", "slalom", "launch", "start", "slipstream", "overtake", "defend", "backmarkers", "apex", "mystery"];

function fixture() {
  const node = { textContent: "" };
  const G = { player: { speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1, s: 100, x: 0 }, cars: [],
    track: { total: 1000, def: { turns: [0.1, 0.5] } }, state: "race", raceT: 0, paused: false, vTop: () => 100, LAT_MAX: 30,
    trackWetness: () => 0, cautionLevel: () => 0, store: { get: (k, d) => d, set() {} },
    $: (id) => (id === "pm-drill-status" ? node : null), timeTrial: true, practice: true,
    fmtTime: (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2); },
    daily: { isActive: () => false }, netPlay: { active: () => false }, records: { invalidate() {}, config: () => ({}) },
    tyres: { on: () => false }, pits: { ownedTyres: () => [], choices: () => [], estimate: () => null }, announce: () => true };
  const state = { summary: {}, attempts: [], mastery: null };
  const ins = { update() {}, reset() {}, summary: () => state.summary, journal: () => [], forecast: () => null, network: () => null,
    startDrill: () => true, attempts: () => state.attempts, mastery: () => state.mastery, brakingRef: () => "100 km/h" };
  const ctx = vm.createContext({
    RaceInsights: { create: () => ins }, MasteryStore: { DRILLS: Object.fromEntries(MODES.map((m) => [m, m])) },
    SettingRow: { paint() {}, disable() {}, wire() {} }, Ghost: { timeAt: () => null, bestTime: () => 60 },
    PhysicsConsts: { BRAKE: 22, REVISION: "test" }, DrivingCoach: { GOALS: [] },
  });
  for (const f of COACH_FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const coach = vm.runInContext("DrivingCoachBody", ctx).create(G);
  const guide = (mode, { summary = {}, attempts = [], mastery = null } = {}) => {
    Object.assign(state, { summary, attempts, mastery });
    assert.equal(coach.setPracticeGoal(mode), true, mode);
    return node.textContent;
  };
  return { guide };
}

// The session shapes each drill is painted under.
const SHAPES = {
  bare: {},
  // A clean last attempt of this drill, three tries (two clean), a saved best over four runs.
  full: (mode) => ({ summary: { lastDrill: { mode, clean: true, text: "done well" } },
    attempts: [{ clean: true, score: 2.25 }, { clean: false, score: 1 }, { clean: true, score: -3 }], mastery: { best: -1, completed: 4 } }),
  // A retry-suggested last attempt, one unclean try (singular, no best), a saved best over ONE run.
  retry: (mode) => ({ summary: { lastDrill: { mode, clean: false, reason: "left the track" } },
    attempts: [{ clean: false, score: 5 }], mastery: { best: 72.5, completed: 1 } }),
  // The last attempt was a DIFFERENT drill: it is not quoted. One clean try.
  other: () => ({ summary: { lastDrill: { mode: "elsewhere", clean: true, text: "x" } }, attempts: [{ clean: true, score: 1 }] }),
};

// [mode, shape] → recorded text, on bfe33c83.
const TABLE = {
  "free|bare": "Repeat any section at your own pace.",
  "free|full": "Repeat any section at your own pace. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "free|retry": "Repeat any section at your own pace. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "free|other": "Repeat any section at your own pace. This session: 1 attempt, 1 clean, best 1.0s.",
  "sector|bare": "Finish the next sector without contact or leaving the track.",
  "sector|full": "Finish the next sector without contact or leaving the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "sector|retry": "Finish the next sector without contact or leaving the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "sector|other": "Finish the next sector without contact or leaving the track. This session: 1 attempt, 1 clean, best 1.0s.",
  "corner|bare": "Drive through the next corner and out the other side. The result shows your time, minimum speed and exit speed.",
  "corner|full": "Drive through the next corner and out the other side. The result shows your time, minimum speed and exit speed. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "corner|retry": "Drive through the next corner and out the other side. The result shows your time, minimum speed and exit speed. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "corner|other": "Drive through the next corner and out the other side. The result shows your time, minimum speed and exit speed. This session: 1 attempt, 1 clean, best 1.0s.",
  "lap|bare": "Cross the start line to begin timing, then complete one full lap without contact or leaving the track. Practice laps are not saved, so this is how to time one.",
  "lap|full": "Cross the start line to begin timing, then complete one full lap without contact or leaving the track. Practice laps are not saved, so this is how to time one. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -1:57.00. Saved best: -1:59.00 over 4 clean runs.",
  "lap|retry": "Cross the start line to begin timing, then complete one full lap without contact or leaving the track. Practice laps are not saved, so this is how to time one. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 1:12.50 over 1 clean run.",
  "lap|other": "Cross the start line to begin timing, then complete one full lap without contact or leaving the track. Practice laps are not saved, so this is how to time one. This session: 1 attempt, 1 clean, best 0:01.00.",
  "braking|bare": "Build speed before saving, then brake firmly and keep braking until the car stops. Coasting to a stop does not count.",
  "braking|full": "Build speed before saving, then brake firmly and keep braking until the car stops. Coasting to a stop does not count. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3 m from 100 km/h. Saved best: -1 m from 100 km/h over 4 clean runs.",
  "braking|retry": "Build speed before saving, then brake firmly and keep braking until the car stops. Coasting to a stop does not count. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 73 m from 100 km/h over 1 clean run.",
  "braking|other": "Build speed before saving, then brake firmly and keep braking until the car stops. Coasting to a stop does not count. This session: 1 attempt, 1 clean, best 1 m from 100 km/h.",
  "trail|bare": "Build speed before saving. Brake firmly, keep some brake on as the car turns in, then release it while the car is still turning.",
  "trail|full": "Build speed before saving. Brake firmly, keep some brake on as the car turns in, then release it while the car is still turning. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "trail|retry": "Build speed before saving. Brake firmly, keep some brake on as the car turns in, then release it while the car is still turning. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "trail|other": "Build speed before saving. Brake firmly, keep some brake on as the car turns in, then release it while the car is still turning. This session: 1 attempt, 1 clean, best 1.0s.",
  "grip|bare": "Build speed before saving. Brake firmly for the next turn and turn in while you bleed the brake off; the run ends 150 m past the turn.",
  "grip|full": "Build speed before saving. Brake firmly for the next turn and turn in while you bleed the brake off; the run ends 150 m past the turn. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "grip|retry": "Build speed before saving. Brake firmly for the next turn and turn in while you bleed the brake off; the run ends 150 m past the turn. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "grip|other": "Build speed before saving. Brake firmly for the next turn and turn in while you bleed the brake off; the run ends 150 m past the turn. This session: 1 attempt, 1 clean, best 1.0s.",
  "taper|bare": "Save on a straight, then stay flat out for 400 m. Press BOOST once and see where the push lands: it is strongest at low speed.",
  "taper|full": "Save on a straight, then stay flat out for 400 m. Press BOOST once and see where the push lands: it is strongest at low speed. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "taper|retry": "Save on a straight, then stay flat out for 400 m. Press BOOST once and see where the push lands: it is strongest at low speed. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "taper|other": "Save on a straight, then stay flat out for 400 m. Press BOOST once and see where the push lands: it is strongest at low speed. This session: 1 attempt, 1 clean, best 1.0s.",
  "harvest|bare": "Brake firmly to a stop on the marker. The motor harvests until the store is full; then the discs do it all.",
  "harvest|full": "Brake firmly to a stop on the marker. The motor harvests until the store is full; then the discs do it all. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "harvest|retry": "Brake firmly to a stop on the marker. The motor harvests until the store is full; then the discs do it all. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "harvest|other": "Brake firmly to a stop on the marker. The motor harvests until the store is full; then the discs do it all. This session: 1 attempt, 1 clean, best 1.0s.",
  "torque|bare": "Save on a straight, then stay flat out from a slow exit. Press BOOST as you pick up the throttle: the timer stops where the taper begins.",
  "torque|full": "Save on a straight, then stay flat out from a slow exit. Press BOOST as you pick up the throttle: the timer stops where the taper begins. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "torque|retry": "Save on a straight, then stay flat out from a slow exit. Press BOOST as you pick up the throttle: the timer stops where the taper begins. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "torque|other": "Save on a straight, then stay flat out from a slow exit. Press BOOST as you pick up the throttle: the timer stops where the taper begins. This session: 1 attempt, 1 clean, best 1.0s.",
  "cooling|bare": "Tyre wear must be enabled. Save, then complete one clean lap from the line on the same set in stable weather. Shows measured grain and grip changes, without a recovery promise.",
  "cooling|full": "Tyre wear must be enabled. Save, then complete one clean lap from the line on the same set in stable weather. Shows measured grain and grip changes, without a recovery promise. Last attempt: completed · done well. This session: 3 attempts, 2 clean. Saved best: -1.0s over 4 clean runs.",
  "cooling|retry": "Tyre wear must be enabled. Save, then complete one clean lap from the line on the same set in stable weather. Shows measured grain and grip changes, without a recovery promise. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "cooling|other": "Tyre wear must be enabled. Save, then complete one clean lap from the line on the same set in stable weather. Shows measured grain and grip changes, without a recovery promise. This session: 1 attempt, 1 clean.",
  "groove|bare": "Drive the sector on the drier groove: on a part-wet road the rubbered-in line grips best. Stay on the track.",
  "groove|full": "Drive the sector on the drier groove: on a part-wet road the rubbered-in line grips best. Stay on the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "groove|retry": "Drive the sector on the drier groove: on a part-wet road the rubbered-in line grips best. Stay on the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "groove|other": "Drive the sector on the drier groove: on a part-wet road the rubbered-in line grips best. Stay on the track. This session: 1 attempt, 1 clean, best 1.0s.",
  "charge|bare": "LEARN's Charge-Sustaining Lap: drive one fast, clean lap to the gate. In an F1 car, also plan DEPLOY, SAVE or MANUAL per sector and end with at least the energy you started with.",
  "charge|full": "LEARN's Charge-Sustaining Lap: drive one fast, clean lap to the gate. In an F1 car, also plan DEPLOY, SAVE or MANUAL per sector and end with at least the energy you started with. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "charge|retry": "LEARN's Charge-Sustaining Lap: drive one fast, clean lap to the gate. In an F1 car, also plan DEPLOY, SAVE or MANUAL per sector and end with at least the energy you started with. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "charge|other": "LEARN's Charge-Sustaining Lap: drive one fast, clean lap to the gate. In an F1 car, also plan DEPLOY, SAVE or MANUAL per sector and end with at least the energy you started with. This session: 1 attempt, 1 clean, best 1.0s.",
  "thermal|bare": "LEARN's Tyre Thermal Lab: drive to the line keeping the tyre surface inside its working window. Load and speed heat it; a slide on a cold tyre grains it.",
  "thermal|full": "LEARN's Tyre Thermal Lab: drive to the line keeping the tyre surface inside its working window. Load and speed heat it; a slide on a cold tyre grains it. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "thermal|retry": "LEARN's Tyre Thermal Lab: drive to the line keeping the tyre surface inside its working window. Load and speed heat it; a slide on a cold tyre grains it. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "thermal|other": "LEARN's Tyre Thermal Lab: drive to the line keeping the tyre surface inside its working window. Load and speed heat it; a slide on a cold tyre grains it. This session: 1 attempt, 1 clean, best 1.0s.",
  "slalom|bare": "Make six direction changes while moving: the car must change direction, not just the stick. Stay on the track and avoid contact.",
  "slalom|full": "Make six direction changes while moving: the car must change direction, not just the stick. Stay on the track and avoid contact. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "slalom|retry": "Make six direction changes while moving: the car must change direction, not just the stick. Stay on the track and avoid contact. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "slalom|other": "Make six direction changes while moving: the car must change direction, not just the stick. Stay on the track and avoid contact. This session: 1 attempt, 1 clean, best 1.0s.",
  "launch|bare": "Stop the car before saving, then launch to racing speed. Timed from your first throttle.",
  "launch|full": "Stop the car before saving, then launch to racing speed. Timed from your first throttle. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.00s. Saved best: -1.00s over 4 clean runs.",
  "launch|retry": "Stop the car before saving, then launch to racing speed. Timed from your first throttle. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.50s over 1 clean run.",
  "launch|other": "Stop the car before saving, then launch to racing speed. Timed from your first throttle. This session: 1 attempt, 1 clean, best 1.00s.",
  "start|bare": "Set this on the grid before the lights. The run ends at the first corner and scores the places you gained off the line.",
  "start|full": "Set this on the grid before the lights. The run ends at the first corner and scores the places you gained off the line. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best +3 places. Saved best: +1 place over 4 clean runs.",
  "start|retry": "Set this on the grid before the lights. The run ends at the first corner and scores the places you gained off the line. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: -72.5 places over 1 clean run.",
  "start|other": "Set this on the grid before the lights. The run ends at the first corner and scores the places you gained off the line. This session: 1 attempt, 1 clean, best -1 place.",
  "slipstream|bare": "Save behind the car ahead, then close the gap in its wake without contact or leaving the track.",
  "slipstream|full": "Save behind the car ahead, then close the gap in its wake without contact or leaving the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best 3 m closed. Saved best: 1 m closed over 4 clean runs.",
  "slipstream|retry": "Save behind the car ahead, then close the gap in its wake without contact or leaving the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 0 m closed over 1 clean run.",
  "slipstream|other": "Save behind the car ahead, then close the gap in its wake without contact or leaving the track. This session: 1 attempt, 1 clean, best 0 m closed.",
  "overtake|bare": "Save behind a similarly paced car, then pass it and hold clear without contact or leaving the track.",
  "overtake|full": "Save behind a similarly paced car, then pass it and hold clear without contact or leaving the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "overtake|retry": "Save behind a similarly paced car, then pass it and hold clear without contact or leaving the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "overtake|other": "Save behind a similarly paced car, then pass it and hold clear without contact or leaving the track. This session: 1 attempt, 1 clean, best 1.0s.",
  "defend|bare": "Save with a rival close behind, then hold your place under pressure without contact or leaving the track.",
  "defend|full": "Save with a rival close behind, then hold your place under pressure without contact or leaving the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best 3.0s held. Saved best: 1.0s held over 4 clean runs.",
  "defend|retry": "Save with a rival close behind, then hold your place under pressure without contact or leaving the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 0.0s held over 1 clean run.",
  "defend|other": "Save with a rival close behind, then hold your place under pressure without contact or leaving the track. This session: 1 attempt, 1 clean, best 0.0s held.",
  "backmarkers|bare": "Save before slower traffic, then clear three slower cars without contact or leaving the track.",
  "backmarkers|full": "Save before slower traffic, then clear three slower cars without contact or leaving the track. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "backmarkers|retry": "Save before slower traffic, then clear three slower cars without contact or leaving the track. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "backmarkers|other": "Save before slower traffic, then clear three slower cars without contact or leaving the track. This session: 1 attempt, 1 clean, best 1.0s.",
  "apex|bare": "Save on the straight before a turn, then drive it and carry on down the straight. The result shows your time, minimum speed and exit speed.",
  "apex|full": "Save on the straight before a turn, then drive it and carry on down the straight. The result shows your time, minimum speed and exit speed. Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "apex|retry": "Save on the straight before a turn, then drive it and carry on down the straight. The result shows your time, minimum speed and exit speed. Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "apex|other": "Save on the straight before a turn, then drive it and carry on down the straight. The result shows your time, minimum speed and exit speed. This session: 1 attempt, 1 clean, best 1.0s.",
  // A drill with no guide row reads "undefined" today: recorded, not fixed (a behaviour change is its own issue).
  "mystery|bare": "undefined",
  "mystery|full": "undefined Last attempt: completed · done well. This session: 3 attempts, 2 clean, best -3.0s. Saved best: -1.0s over 4 clean runs.",
  "mystery|retry": "undefined Last attempt: retry suggested · left the track. This session: 1 attempt, 0 clean. Saved best: 72.5s over 1 clean run.",
  "mystery|other": "undefined This session: 1 attempt, 1 clean, best 1.0s.",
};

test("the drill guide reads the same for every drill × session shape (recorded on bfe33c83)", () => {
  const { guide } = fixture();
  const got = {};
  for (const mode of MODES) for (const [name, shape] of Object.entries(SHAPES))
    got[mode + "|" + name] = guide(mode, typeof shape === "function" ? shape(mode) : shape);
  if (process.env.RECORD) console.log(JSON.stringify(got, null, 2));
  assert.deepEqual(got, TABLE);
});

test("the guide does not leak a stale tally from the previous drill", () => {
  const { guide } = fixture();
  guide("lap", SHAPES.full("lap"));
  assert.equal(guide("free"), TABLE["free|bare"]);
});
