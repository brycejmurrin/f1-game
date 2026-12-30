/* coach-pit-panel-characterization.test.mjs — #9661 m3: the pause menu's pit panel (`#pm-pit-panel` hidden state,
 * `#pm-pit-help` and `#pm-pit-estimate` text, and the `#pm-pit-choice` row's paint/disable calls) pinned as a
 * RECORDED TABLE before the painter moved out of the DrivingCoachBody paint() closure. Every row was recorded on the
 * pre-carve code (tip bfe33c83) and must read the same after it: a row that changes is a behaviour change, never a
 * re-record.
 *
 * Driven only through the body's public surface (paint()) and loaded in manifest order, so the same file proves both
 * sides of the carve. States: racing, pitting (in the box) and watching a replay, plus the copy's other branches.
 *
 * Run: node --test tests/unit/coach-pit-panel-characterization.test.mjs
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
const IDS = ["pm-pit-panel", "pm-pit-help", "pm-pit-estimate", "pm-pit-choice"];
const OWNED = [{ id: "soft_c5", label: "Soft C5", code: "S" }, { id: "medium", label: "Medium", code: "M" }, { id: "hard", label: "Hard", code: "H" }];

/** One paint of a fresh coach under `opts`; returns the panel as recorded data. */
function paintPanel({ state = "race", watch = false, wear = true, player = {}, net = false, canWork = null, estimate = null, noPlayer = false, owned = OWNED } = {}) {
  const nodes = new Map(IDS.map((id) => [id, { id, textContent: "", hidden: false }]));
  const rows = [];
  const car = Object.assign({ speed: 60, lapTime: 0, brakeDemand: 0, throttleDemand: 1, s: 100, x: 0, pitState: "none" }, player);
  const pits = { ownedTyres: () => owned.map(({ id, label }) => ({ id, label })),
    choices: () => owned.map(({ id, code }) => ({ id, code })), estimate: () => estimate,
    pickFor: () => ({ id: "hard", code: "H" }), nextFor: c => c.pitNext, workS: 4 };
  if (canWork) pits.canWork = canWork;
  const G = { player: noPlayer ? null : car, cars: [], track: { total: 1000, def: { turns: [0.1, 0.5] } }, state, raceT: 0, paused: false,
    vTop: () => 100, LAT_MAX: 30, trackWetness: () => 0, cautionLevel: () => 0, store: { get: (k, d) => d, set() {} },
    $: (id) => nodes.get(id) || null, timeTrial: false, practice: false, fmtTime: (t) => String(t),
    realRace: { isWatch: () => watch },
    daily: { isActive: () => false }, netPlay: { active: () => net }, records: { invalidate() {}, config: () => ({}) },
    tyres: { on: () => wear }, pits, announce: () => true };
  const ins = { update() {}, reset() {}, summary: () => ({}), journal: () => [], forecast: () => null, network: () => null,
    startDrill: () => true, attempts: () => [], mastery: () => null, brakingRef: () => "" };
  const row = (op) => (el, ...args) => { if (el && el.id === "pm-pit-choice") rows.push([op, ...JSON.parse(JSON.stringify(args))]); };
  const ctx = vm.createContext({
    RaceInsights: { create: () => ins }, MasteryStore: { DRILLS: { free: "Free practice" } },
    SettingRow: { paint: row("paint"), disable: row("disable"), wire() {} }, Ghost: { timeAt: () => null, bestTime: () => 60 },
    PhysicsConsts: { BRAKE: 22, REVISION: "test" }, DrivingCoach: { GOALS: [] }, document: { createElement: () => ({}) },
  });
  for (const f of COACH_FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("DrivingCoachBody", ctx).create(G).paint();
  return { hidden: nodes.get("pm-pit-panel").hidden, help: nodes.get("pm-pit-help").textContent,
    note: nodes.get("pm-pit-estimate").textContent, choice: rows };
}

const CHOICES = [["auto", "AUTO · H"], ["soft_c5", "S · Soft C5"], ["medium", "M · Medium"], ["hard", "H · Hard"]];
const CHOICES_PLAIN = [["auto", "AUTO"], ["soft_c5", "S · Soft C5"], ["medium", "M · Medium"], ["hard", "H · Hard"]];

// [name, paintPanel options, recorded panel] — recorded on bfe33c83.
const TABLE = [
  ["racing, wear on, AUTO names its pick, estimate with a gap", { estimate: { lossS: 21.34, gapS: 3.06 } },
    { hidden: false, help: "Next tyres: Hard (H) · drive into pit entry", note: "Estimated pit loss: 21.3s · gap behind: 3.1s",
      choice: [["paint", "auto", CHOICES], ["disable", false]] }],
  ["racing, a chosen set, estimate without a gap", { player: { pitNext: { id: "soft_c5", code: "S" } }, estimate: { lossS: 19, gapS: null } },
    { hidden: false, help: "Next tyres: Soft C5 (S) · drive into pit entry", note: "Estimated pit loss: 19.0s",
      choice: [["paint", "soft_c5", CHOICES_PLAIN], ["disable", false]] }],
  // #14166 N17 (a deliberate copy change, not a re-record): the compound leads, a renamed garage part is a suffix.
  ["racing, a renamed garage part fits the soft letter",
    { player: { pitNext: { id: "hypersoft", code: "S" } }, owned: [{ id: "hypersoft", label: "Hyper Soft", code: "S" }, ...OWNED.slice(1)] },
    { hidden: false, help: "Next tyres: Soft (S) · Hyper Soft build · drive into pit entry", note: "",
      choice: [["paint", "hypersoft", [["auto", "AUTO"], ["hypersoft", "S · Hyper Soft"], ["medium", "M · Medium"], ["hard", "H · Hard"]]], ["disable", false]] }],
  ["racing, a chosen set the catalogue does not name", { player: { pitNext: { id: "super_soft", code: "X" } } },
    { hidden: false, help: "Next tyres: super soft (X) · drive into pit entry", note: "",
      choice: [["paint", "super_soft", CHOICES_PLAIN], ["disable", false]] }],
  ["racing, a stock part named for its compound keeps its label (Intermediate, not Inter · Intermediate build)",
    { player: { pitNext: { id: "intermediate", code: "I" } }, owned: [...OWNED, { id: "intermediate", label: "Intermediate", code: "I" }] },
    { hidden: false, help: "Next tyres: Intermediate (I) · drive into pit entry", note: "",
      choice: [["paint", "intermediate", [...CHOICES_PLAIN, ["intermediate", "I · Intermediate"]]], ["disable", false]] }],
  ["racing, in the pit lane (entry)", { player: { pitState: "entry" } },
    { hidden: false, help: "Next tyres: Hard (H) · follow the pit lane", note: "",
      choice: [["paint", "auto", CHOICES], ["disable", false]] }],
  ["pitting: in the box, tyres not yet fitted", { player: { pitState: "box", pitFitted: false } },
    { hidden: false, help: "Tyres are being fitted", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["pitting: in the box, fitted, the crew can work on the car", { player: { pitState: "box", pitFitted: true }, canWork: () => true },
    { hidden: false, help: "Work on car after resuming · +4s for changes", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["pitting: in the box, fitted, online (no car work)", { player: { pitState: "box", pitFitted: true }, canWork: () => true, net: true },
    { hidden: false, help: "Next tyres fitted · exit when released", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["pitting: in the box, fitted, no canWork on the lane", { player: { pitState: "box", pitFitted: true } },
    { hidden: false, help: "Next tyres fitted · exit when released", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["pitting: in the box with wear off", { wear: false, player: { pitState: "box" }, canWork: () => true },
    { hidden: false, help: "Work on car after resuming · +4s for changes", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["racing, wear off", { wear: false, estimate: { lossS: 20, gapS: 1 } },
    { hidden: false, help: "Tyre wear is off", note: "", choice: [["paint", "auto", CHOICES_PLAIN], ["disable", true]] }],
  ["on the grid before the start", { state: "countdown" },
    { hidden: false, help: "Choose your next tyres once the race starts", note: "", choice: [["paint", "auto", CHOICES], ["disable", true]] }],
  ["watching a replay", { watch: true, estimate: { lossS: 20, gapS: 1 } },
    { hidden: true, help: "Pit strategy is unavailable while watching a replay.", note: "Pit strategy is unavailable while watching a replay.",
      choice: [["disable", true]] }],
];

for (const [name, opts, want] of TABLE) {
  test(`pit panel: ${name}`, () => {
    const got = paintPanel(opts);
    if (process.env.RECORD) console.log(name, JSON.stringify(got));
    assert.deepEqual(got, want);
  });
}
