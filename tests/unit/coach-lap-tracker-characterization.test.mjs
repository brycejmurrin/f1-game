/* coach-lap-tracker-characterization.test.mjs — #9661 m2: the lap-loss tracker (corner bounds, apex crossings, the
 * per-segment loss against the Ghost, the closed lapReport and its pending announcement) pinned as a RECORDED TABLE
 * before the tracker moved out of the DrivingCoachBody closure. Each row is a recorded s/time series over a 1000 m
 * lap (apexes at 100, 500 and 980 m; a 60 s reference reaching them at 0, 20 and 40 s) and the fields that read the
 * report: status().lapReport, the trace export's lapReport, the pause menu's #pm-lap-report text and the coach
 * announcements. Every row was recorded on the pre-carve code (tip bfe33c83) and must read the same after it: a row
 * that changes is a behaviour change, never a re-record. One such change: #14114 rewords the text of a lap with a gain
 * of 0.20 s or more ("two laps, the second faster").
 *
 * Driven only through the body's public surface (update, status, downloadTrace, paint, reset, toggle) and loaded in
 * manifest order, so the same file proves both sides of the carve.
 *
 * Run: node --test tests/unit/coach-lap-tracker-characterization.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { allocPerCall } from "../helpers/alloc-per-call.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const require = createRequire(import.meta.url);
const MANIFEST = require("../../tools/manifest.cjs");
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
// The coach body and whatever leaf of it the manifest loads ahead of it, in LAZY_RACE_SESSION order.
const COACH_FILES = MANIFEST.LAZY_RACE_SESSION.filter((f) => f === "js/race/driving-coach.js" || f.startsWith("js/race/coach-"));
const r3 = (n) => (n == null ? n : Math.round(n * 1000) / 1000);
const reportView = (r) => r && { total: r3(r.total), worst: { turn: r.worst.turn, lost: r3(r.worst.lost) },
  segments: r.segments.map((x) => [x.turn, r3(x.lost)]) };

/** A fresh, enabled coach in a Time Trial: plays `steps`, then reads the fields that read the report. */
async function play(steps, { timeTrial = true, enabled = true, ghosts = null } = {}) {
  // `ghosts`: [{at, best}] reference laps; a `swap` step moves to the next, as Ghost.finishLap does on a new best.
  const refs = ghosts || [{ at: { 100: 0, 500: 20, 980: 40 }, best: 60 }];
  let gi = 0;
  const ghost = { timeAt: (s) => refs[gi].at[Math.round(s)] ?? null, bestTime: () => refs[gi].best };
  const nodes = new Map(["pm-lap-report", "pm-driving-trace"].map((id) => [id, { id, textContent: "" }]));
  const said = [];
  const c = { speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1, s: 0, pitState: "none" };
  let caution = 0, exported = null;
  const G = { player: c, cars: [c], track: { total: 1000, def: { turns: [0.10, 0.50, 0.98] } }, state: "race", raceT: 0, paused: false,
    vTop: () => 100, trackWetness: () => 0, cautionInfo: () => ({ level: caution }), cautionLevel: () => caution,
    fmtTime: (t) => String(t), store: { get: (k, d) => (k === "drivingCoach" ? false : d), set() {} },
    $: (id) => nodes.get(id) || null, timeTrial, practice: timeTrial, daily: { isActive: () => false }, netPlay: { active: () => false },
    records: { invalidate() {}, config: () => ({}) }, tyres: { on: () => false },
    pits: { ownedTyres: () => [], choices: () => [], estimate: () => null }, announce: (...a) => { said.push(a[0]); return true } };
  const ins = { update() {}, reset() {}, summary: () => ({}), journal: () => [], forecast: () => null, network: () => null,
    startDrill: () => true, attempts: () => [], mastery: () => null, brakingRef: () => "" };
  const ctx = vm.createContext({
    RaceInsights: { create: () => ins }, MasteryStore: { DRILLS: { free: "Free practice" } },
    SettingRow: { paint() {}, disable() {}, wire() {} },
    Ghost: ghost,
    SimState: { capture: () => ({}), restore: () => true }, PhysicsConsts: { BRAKE: 22, REVISION: "test" }, DrivingCoach: { GOALS: [] }, IncidentSim: { reset() {} }, DebrisWorld: { reset() {} },
    Blob, URL: { createObjectURL: (b) => { exported = b; return "blob:trace"; }, revokeObjectURL() {} }, setTimeout() {},
    document: { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {} }) },
  });
  for (const f of COACH_FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  seedNativeDownload(ctx);
  const coach = vm.runInContext("DrivingCoachBody", ctx).create(G);
  if (enabled) coach.toggle();
  const tick = (sec) => { for (let t = 0; t < sec - 1e-9; t += 0.05) { G.raceT += 0.05; coach.update(0.05); } };
  for (const step of steps) {
    if (step.caution != null) caution = step.caution;
    if (step.pit != null) c.pitState = step.pit;
    if (step.track) G.track = step.track;
    if (step.state) G.state = step.state;
    if (step.reset) coach.reset();
    if (step.swap) gi++;
    if (step.hold) tick(step.hold);
    if (step.s != null) { c.s = step.s; tick(0.05); }
  }
  coach.paint();
  await coach.downloadTrace();
  const trace = exported ? JSON.parse(await exported.text()) : null;
  // JSON round trip: the VM realm's arrays are not this realm's, and deepEqual compares prototypes.
  return JSON.parse(JSON.stringify({ status: reportView(coach.status().lapReport), trace: reportView(trace && trace.lapReport),
    text: nodes.get("pm-lap-report").textContent, said }));
}

// [name, steps, play options, recorded {status, trace, text, said}] — recorded on bfe33c83. A step sets caution, pit
// state, track or game state, or resets, then holds `hold` seconds of driving, then puts the car at `s` for one frame.
// A lap is the anchor at T1 (105 m), then T1->T2 (505), T2->T3 (985) and T3->T1 across the line (105).
const TABLE = [
  ["one slow lap", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}], {}, {"status": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.05], [2, 0.05]]}, "trace": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.05], [2, 0.05]]}, "text": "Last lap: 4.15s slower than your best, measured corner by corner. Turn 3 +3.05s, Turn 1 +1.05s. Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": ["TURN 3 COST 3.05S"]}],
  ["two laps, the second faster", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}, {"hold": 19, "s": 505}, {"hold": 19, "s": 985}, {"hold": 19, "s": 105}], {}, {"status": {"total": -2.85, "worst": {"turn": 1, "lost": -0.95}, "segments": [[1, -0.95], [2, -0.95], [3, -0.95]]}, "trace": {"total": -2.85, "worst": {"turn": 1, "lost": -0.95}, "segments": [[1, -0.95], [2, -0.95], [3, -0.95]]}, "text": "Last lap: 2.85s faster than your best, measured corner by corner. Repeat Turn 1 (0.95s gained) and Turn 2 (0.95s gained). Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": ["TURN 3 COST 3.05S"]}],
  ["a lap under the loss threshold", [{"s": 0}, {"s": 105}, {"hold": 20.1, "s": 505}, {"hold": 20.1, "s": 985}, {"hold": 20.1, "s": 105}], {}, {"status": {"total": 0.45, "worst": {"turn": 1, "lost": 0.15}, "segments": [[1, 0.15], [2, 0.15], [3, 0.15]]}, "trace": {"total": 0.45, "worst": {"turn": 1, "lost": 0.15}, "segments": [[1, 0.15], [2, 0.15], [3, 0.15]]}, "text": "Last lap: 0.45s slower than your best, measured corner by corner. Turn 1 +0.15s, Turn 2 +0.15s. Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": []}],
  ["anchor only, no closed lap", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["a teleport mid-lap drops it", [{"s": 0}, {"s": 105}, {"hold": 5, "s": 905}, {"hold": 21, "s": 105}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["a caution mid-lap drops it", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"caution": 3, "hold": 0.05}, {"caution": 0, "hold": 40, "s": 985}, {"hold": 23, "s": 105}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["a pit stop mid-lap drops it", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"pit": "entry", "hold": 0.05}, {"pit": "none", "hold": 40, "s": 985}, {"hold": 23, "s": 105}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["a race (not Time Trial) is never measured", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}], {"timeTrial": false}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["coach off: reported, never announced", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}], {"enabled": false}, {"status": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.05], [2, 0.05]]}, "trace": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.05], [2, 0.05]]}, "text": "Last lap: 4.15s slower than your best, measured corner by corner. Turn 3 +3.05s, Turn 1 +1.05s. Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": []}],
  ["reset clears the report", [{"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}, {"reset": true}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": ["TURN 3 COST 3.05S"]}],
  ["out of race state the lap is not tracked", [{"s": 0}, {"s": 105}, {"state": "menu", "hold": 21, "s": 505}, {"state": "race", "hold": 20, "s": 985}, {"hold": 23, "s": 105}], {}, {"status": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.1]]}, "trace": {"total": 4.15, "worst": {"turn": 3, "lost": 3.05}, "segments": [[3, 3.05], [1, 1.1]]}, "text": "Last lap: 4.15s slower than your best, measured corner by corner. Turn 3 +3.05s, Turn 1 +1.10s. Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": ["TURN 3 COST 3.05S"]}],
  ["a track with one turn has no bounds", [{"track": {"total": 1000, "def": {"turns": [0.1]}}}, {"s": 0}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}], {}, {"status": null, "trace": null, "text": "Drive a lap with a saved best on this circuit to see where the time went.", "said": []}],
  ["a new track rebuilds the bounds (turns renumbered)", [{"s": 0}, {"s": 105}, {"track": {"total": 1000, "def": {"id": "x", "turns": [0.5, 0.98, 0.1]}}}, {"s": 105}, {"hold": 21, "s": 505}, {"hold": 20, "s": 985}, {"hold": 23, "s": 105}, {"hold": 22, "s": 505}], {}, {"status": {"total": 5.15, "worst": {"turn": 2, "lost": 3.05}, "segments": [[2, 3.05], [3, 2.05], [1, 0.05]]}, "trace": {"total": 5.15, "worst": {"turn": 2, "lost": 3.05}, "segments": [[2, 3.05], [3, 2.05], [1, 0.05]]}, "text": "Last lap: 5.15s slower than your best, measured corner by corner. Turn 2 +3.05s, Turn 3 +2.05s. Each figure covers the corner and the straight after it, because exit speed is paid for at the apex.", "said": ["TURN 2 COST 3.05S"]}],
];

for (const [name, steps, opts, want] of TABLE) {
  test(`lap tracker: ${name}`, async () => {
    const got = await play(steps, opts);
    assert.deepEqual(got, want);
  });
}


// #11261 C1: Ghost.finishLap swaps the reference on a personal best, at the line, between the last corner's mark and
// turn 1's. The wrap segment must close on the lap its first mark was read against (60 s), not the new best (55 s),
// which would charge T3 the whole 5 s PB gain: 19.05 - (55 - 40 + 0) = 4.05 s, a false "TURN 3 COST 4.05S".
const PB = [{ at: { 100: 0, 500: 20, 980: 40 }, best: 60 }, { at: { 100: 0, 500: 18, 980: 36 }, best: 55 }];
test("lap tracker: a personal best at the line does not inflate the wrap segment (#11261 C1)", async () => {
  const got = await play([{ s: 0 }, { s: 105 }, { hold: 21, s: 505 }, { hold: 20, s: 985 }, { swap: true, hold: 19, s: 105 }], { ghosts: PB });
  assert.deepEqual(got.status.segments, [[1, 1.05], [2, 0.05], [3, -0.95]]);
  assert.deepEqual(got.said, ["TURN 1 COST 1.05S"], "no false TURN 3 cost");
});
test("lap tracker: a reference swapped mid-lap (no line between the marks) pushes no segment (#11261 C1)", async () => {
  const got = await play([{ s: 0 }, { s: 105 }, { hold: 21, s: 505 }, { swap: true, hold: 20, s: 985 }, { hold: 23, s: 105 }], { ghosts: PB });
  assert.deepEqual(got.status.segments.map((r) => r[0]).sort(), [1, 3], "T2's segment spans two reference laps: dropped");
});
test("lap tracker: a mid-lap swap to a much faster reference is dropped, not wrapped (#11261 C1)", async () => {
  // A loaded reference whose T3 (15 s) reads before the old T2 (20 s): the difference is negative with no line crossed.
  const fast = [PB[0], { at: { 100: 0, 500: 8, 980: 15 }, best: 30 }];
  const got = await play([{ s: 0 }, { s: 105 }, { hold: 21, s: 505 }, { swap: true, hold: 20, s: 985 }, { hold: 23, s: 105 }], { ghosts: fast });
  assert.deepEqual(got.status.segments.map((r) => r[0]).sort(), [1, 3], "T2's segment spans two reference laps: dropped");
});

// #15553 m3: Time Trial asks for the corner list every frame; only a change of track may cost anything.
const TRACKER = "js/race/coach-lap-tracker.js";
test("cornerBounds: repeated calls on one track allocate no string (#15553)", () => {
  const r = allocPerCall(`(() => { const t = CoachLapTracker.create({ track: { total: 5793.25, def: { id: "monza", turns: [0.1, 0.5, 0.98] } } });
    return () => { if (t.cornerBounds().length !== 3) throw new Error("wrong corners"); }; })()`,
    { prelude: [new URL("../../" + TRACKER, import.meta.url).pathname] });
  assert.equal(r.gcInside, false, "a GC landed inside every window: the measurement is void");
  assert.equal(r.bytesPerCall, 0, `cornerBounds allocates ${r.bytes} B over 20000 calls`);
});
test("cornerBounds: the id, the length and the corner count each rebuild the list (#15553)", () => {
  const g = { track: null }, ctx = vm.createContext({});
  vm.runInContext(read(TRACKER), ctx, { filename: absSrc(TRACKER) });
  const t = vm.runInContext("CoachLapTracker", ctx).create(g);
  const at = (id, total, turns) => { g.track = { total, def: { id, turns } }; return t.cornerBounds(); };
  const s = (list) => Array.from(list, (b) => r3(b.s));
  const first = at("a", 1000, [0.1, 0.5]);
  assert.deepEqual(s(first), [100, 500]);
  assert.equal(at("a", 1000, [0.1, 0.5]), first, "the same track keeps its list");
  assert.deepEqual(s(at("b", 1000, [0.2, 0.6])), [200, 600], "id");
  assert.deepEqual(s(at("b", 2000, [0.2, 0.6])), [400, 1200], "length");
  assert.deepEqual(s(at("b", 2000, [0.2, 0.6, 0.9])), [400, 1200, 1800], "corner count");
  assert.deepEqual(s(at(undefined, 2000, [0.1, 0.2, 0.3])), [200, 400, 600], "a track with no id");
});
