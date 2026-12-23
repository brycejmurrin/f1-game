/* race-rules-practice-hold.test.mjs — two race-rule pins, in a VM.
 *
 * #6612: an armed PRACTICE session ("NOT SCORED") must never fine a false start
 *   (js/race/jump-start-penalty.js standingRace()), nor show the grid's lift cue.
 * #6628: a hold easing (storm or hold(0)) must not drop a safety car the HAZARD
 *   loop raised (js/race/race-control.js rehold()); only a flag the hold owns
 *   steps down with it.
 *
 * #7745: a refused grid cue is re-offered; a queued quiet card drains quietly
 *   (js/race/announce-banner.js).
 *
 * Run: node --test tests/unit/race-rules-practice-hold.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const runFile = (ctx, rel) => loadJs(ctx, rel);

// ── #6612 ────────────────────────────────────────────────────────────────────
function bootJump(practice) {
  const notes = [];
  const ctx = vm.createContext({ Math, Number, Object, Input: { throttleLevel: () => 1 }, GameAudio: { penalty() {} } });
  seedLog(ctx);
  runFile(ctx, "js/race/sporting-regs.js");
  runFile(ctx, "js/race/jump-start-penalty.js");
  const G = {
    session: "race", practice, track: {}, raceT: 0.05, resultT: 1,
    vTop: () => 90,
    announce: (m) => { notes.push(m); return true; },
  };
  const jsp = vm.runInContext("JumpStartPenalty", ctx).create(G, {
    autoThrottle: () => false, inputOf: () => null, launchT0: () => 0, soundOn: () => false,
    isQuali: () => false, isTimeTrial: () => false,
  });
  // The player: throttle held (Input stub reads 1) and already launching fast.
  const car = { human: true, isPlayer: true, code: "PLY", penalty: 0, speed: 30 };
  return { jsp, car, notes };
}

test("#6612: an armed practice session fines no false start and shows no grid cue", () => {
  const { jsp, car, notes } = bootJump(true);
  jsp.tickGrid(car);
  jsp.tickAtGreen(car);
  jsp.tickReaction(car);
  assert.equal(car.penalty, 0, "practice is not scored: no +5 s");
  assert.equal(car.jumpStartFined, undefined);
  assert.deepEqual(notes, [], "no LIFT cue, no +5s FALSE START banner");
});

test("#6612: the same start in a scored race is still fined, with the cue", () => {
  const { jsp, car, notes } = bootJump(false);
  jsp.tickGrid(car);
  assert.deepEqual(notes, [jsp.GRID_CUE], "throttle held on the grid: the engineer says lift");
  jsp.tickAtGreen(car);
  assert.equal(car.penalty, 5, "throttle at lights-out: +5 s");
  assert.ok(notes.includes("+5s FALSE START"), notes.join("|"));
  // tickReaction alone fines a fast launch too (a fresh car, throttle released at green).
  const b = bootJump(false);
  b.jsp.tickReaction(b.car);
  assert.equal(b.car.penalty, 5, "launch inside the reaction window: +5 s");
});

test("#7745: a refused grid cue is re-offered on the next tick, then not again", () => {
  // Re-boot with a stubbed announce: false, then true.
  const boot = (seq) => {
    const calls = [];
    const ctx = vm.createContext({ Math, Number, Object, Input: { throttleLevel: () => 1 }, GameAudio: { penalty() {} } });
    seedLog(ctx);
    runFile(ctx, "js/race/sporting-regs.js");
    runFile(ctx, "js/race/jump-start-penalty.js");
    const G = { session: "race", practice: false, track: {}, raceT: 0.05, resultT: 1, vTop: () => 90,
      announce: (m) => { calls.push(m); return seq(calls.length); } };
    const jsp = vm.runInContext("JumpStartPenalty", ctx).create(G, {
      autoThrottle: () => false, inputOf: () => null, launchT0: () => 0, soundOn: () => false,
      isQuali: () => false, isTimeTrial: () => false,
    });
    return { jsp, calls, car: { human: true, isPlayer: true, code: "PLY", penalty: 0, speed: 0 } };
  };
  const a = boot((n) => n >= 2);
  a.jsp.tickGrid(a.car);
  a.jsp.tickGrid(a.car);
  assert.equal(a.calls.length, 2, "the refused offer is made again");
  assert.equal(a.jsp.cueUp(), true, "the accepted cue is reported shown");
  const b = boot(() => true);
  for (let i = 0; i < 3; i++) b.jsp.tickGrid(b.car);
  assert.equal(b.calls.length, 1, "an accepted cue is offered once per hold");
});

test("#11846 R2: the LIFT latch is the car's — a restart mid-countdown with the throttle held cues the new car", () => {
  const { jsp, car: carA, notes } = bootJump(false);
  jsp.tickGrid(carA);                               // held: the cue goes up, the latch is set
  // Quit or restart before lights-out: cueUp() never runs, makeCars() builds a fresh player car.
  const carB = { human: true, isPlayer: true, code: "PLY", penalty: 0, speed: 0 };
  jsp.tickGrid(carB);                               // the throttle is still held into the next countdown
  assert.deepEqual(notes, [jsp.GRID_CUE, jsp.GRID_CUE], "the new grid got no LIFT card");
  jsp.tickGrid(carB);
  assert.equal(notes.length, 2, "…and still once per hold on the new car");
  assert.equal(jsp.cueUp(), true, "the new car's cue is the one reported shown");
});

test("#11971 R1: a re-press refused by a full banner queue keeps the shown cue, so lights-out clears it", () => {
  let thr = 1, accept = true;
  const calls = [];
  const ctx = vm.createContext({ Math, Number, Object, Input: { throttleLevel: () => thr }, GameAudio: { penalty() {} } });
  seedLog(ctx);
  runFile(ctx, "js/race/sporting-regs.js");
  runFile(ctx, "js/race/jump-start-penalty.js");
  const G = { session: "race", practice: false, track: {}, raceT: 0.05, resultT: 1, vTop: () => 90,
    announce: (m) => { calls.push(m); return accept; } };
  const jsp = vm.runInContext("JumpStartPenalty", ctx).create(G, {
    autoThrottle: () => false, inputOf: () => null, launchT0: () => 0, soundOn: () => false,
    isQuali: () => false, isTimeTrial: () => false,
  });
  const car = { human: true, isPlayer: true, code: "PLY", penalty: 0, speed: 0 };
  jsp.tickGrid(car);                                // hold: the LIFT card goes up
  thr = 0; jsp.tickGrid(car);                       // lift: the hold latch clears, the card is still on screen
  thr = 1; accept = false; jsp.tickGrid(car);       // re-press with the banner queue full: refused
  assert.equal(calls.length, 2, "the re-press offered the cue again");
  assert.equal(jsp.cueUp(), true, "the first card is still up, so lights-out must clear it");
});

// ── #6628 ────────────────────────────────────────────────────────────────────
const SC_PILE = { total: 10, redTotal: 1, sectors: [0, 10, 0], worst: { count: 10, sector: 1, frac: 0.4 } };
const QUIET = { total: 0, redTotal: 0, sectors: [0, 0, 0], worst: { count: 0, sector: -1, frac: 0 } };

function bootRC(pic = { hz: SC_PILE }) {
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, isNaN, isFinite,
    DebrisWorld: { active: () => true, hazards: () => pic.hz } });
  seedLog(ctx);
  runFile(ctx, "js/core/hash32.js");
  runFile(ctx, "js/race/storm.js");
  runFile(ctx, "js/race/race-control.js");
  const saved = new Map([["caution", true]]);
  const G = {
    state: "race", ranked: [], raceT: 0, raceWeather: "rain", announce: () => true,
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  const rc = vm.runInContext("RaceControl", ctx).create(G);
  const levels = [];
  const adv = (secs) => {
    for (let i = 0; i < secs * 60; i++) { G.raceT += 1 / 60; rc.update(1 / 60); levels.push(rc.level); }
  };
  return { rc, G, adv, levels };
}

function hazardSC() {
  const b = bootRC();
  b.adv(1);
  assert.equal(b.rc.level, 3, "anti-vacuity: the debris pile raised a safety car");
  assert.equal(b.rc.info().cause, "SAFETY CAR");
  return b;
}

test("#6628: a storm easing leaves a hazard-raised safety car out", () => {
  const { rc, G, adv, levels } = hazardSC();
  G.raceWeather = "storm";
  adv(2);
  assert.equal(rc.level, 3);
  const before = rc.info().sinceT;
  G.raceWeather = "rain";
  levels.length = 0;
  adv(2);
  assert.ok(levels.every((l) => l >= 3), "never GREEN for a tick after the storm eased: " + levels.join(","));
  assert.ok(rc.info().sinceT > before, "the same flag keeps ageing (no restart at sinceT 0): " + rc.info().sinceT + " vs " + before);
  assert.equal(rc.otEnabled(), false, "Overtake stays off: the SC never came in");
});

test("#6628: hold(3) then hold(0) over a hazard safety car leaves it out", () => {
  const { rc, adv, levels } = hazardSC();
  assert.equal(rc.hold(3, "SCRIPT"), 3);
  adv(1);
  const before = rc.info().sinceT;
  rc.hold(0);
  assert.equal(rc.level, 3, "release does not drop the hazard's flag");
  levels.length = 0;
  adv(2);
  assert.ok(levels.every((l) => l >= 3), levels.join(","));
  assert.ok(rc.info().sinceT > before);
});

test("#6628: a flag the hold itself raised still steps straight down on release", () => {
  const { rc, adv } = bootRC({ hz: QUIET });
  rc.hold(2, "SCRIPT");
  adv(1);
  assert.equal(rc.level, 2, "the script's VSC, nothing on the road");
  rc.hold(0);
  assert.equal(rc.level, 0, "hold-owned flag drops on release (hold()'s rule)");
});

// ── #7745 ────────────────────────────────────────────────────────────────────
const BANNER = "js/race/announce-banner.js";

function bootBanner() {
  const spoken = [];
  const mkEl = () => ({ textContent: "", className: "", hidden: true, dataset: {} });
  const els = { announce: mkEl(), announceText: mkEl(), announceWho: mkEl(), announceNum: mkEl(), announceLive: mkEl() };
  const ctx = vm.createContext({
    Math, Number, Object, Array, String,
    RadioVoice: { SPEAKERS: {} },
    GameAudio: { radioLeadS: () => 0, radioSting() {} },
  });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, BANNER), "utf8"), ctx, { filename: absSrc(BANNER) });
  const ab = vm.runInContext("AnnounceBanner", ctx).create({
    els: () => els, player: () => ({ code: "PLY" }), history: () => null, state: () => "race",
    radioVoice: () => ({ say: (m) => spoken.push(m) }), hudProfile: () => "broadcast",
    camModes: () => [{ id: "chase" }], camMode: () => 0,
  });
  return { ab, spoken };
}

test("#7745: a quiet card queued behind a busy one drains without voice", () => {
  const { ab, spoken } = bootBanner();
  assert.equal(ab.announce("FIRST", 1, "race"), true);
  assert.equal(ab.announce("QUIET ONE", 1, "race", null, true), true, "queued");
  assert.deepEqual(spoken, ["FIRST"]);
  ab.tick(10);   // first card ends, queue drains
  assert.deepEqual(spoken, ["FIRST"], "the queued quiet card was not spoken");
});

test("#11846 R1: a queued report pruned as stale hands its slot back through still.onDrop", () => {
  const { ab, spoken } = bootBanner();
  const dropped = [];
  const live = (name) => { const s = () => true; s.onDrop = (why) => dropped.push(name + ":" + why); return s; };
  assert.equal(ab.announce("ON SCREEN", 4, "race"), true);
  assert.equal(ab.announce("SECOND REPORT", 4, "info", live("second")), true, "queued: told true");
  assert.equal(ab.announce("THIRD REPORT", 4, "info", live("third")), true, "queued: told true");
  for (let i = 0; i < 90; i++) ab.tick(0.1);       // 9 s: two cards' lives ahead of the third
  assert.ok(dropped.includes("third:stale"), `the stale third card's onDrop never fired: ${dropped.join("|")} spoken ${spoken.join("|")}`);
  assert.ok(!spoken.includes("THIRD REPORT"), "a stale report is still not read out");
  // A card whose own still() turned false is the caller's verdict: no hand-back.
  const b = bootBanner(), gone = [];
  const no = () => false; no.onDrop = () => gone.push(1);
  b.ab.announce("ON SCREEN", 4, "race");
  b.ab.announce("MOOT", 2, "info", no);
  for (let i = 0; i < 90; i++) b.ab.tick(0.1);
  assert.deepEqual(gone, [], "still() false is not a stale drop");
});

test("#7745: a queued loud card still drains with voice", () => {
  const { ab, spoken } = bootBanner();
  ab.announce("FIRST", 1, "race");
  ab.announce("LOUD", 1, "race");
  ab.tick(10);
  assert.deepEqual(spoken, ["FIRST", "LOUD"]);
});

// ── #14483 T3 ────────────────────────────────────────────────────────────────
test("#14483 T3: a latched throttle on the grid is told to tap GAS off; a held one to lift; both are fined", () => {
  const run = (latched, scripted = null) => {
    const notes = [];
    const ctx = vm.createContext({ Math, Number, Object, GameAudio: { penalty() {} },
      Input: { throttleLevel: () => 1, throttleLatched: () => latched } });
    seedLog(ctx);
    runFile(ctx, "js/race/sporting-regs.js");
    runFile(ctx, "js/race/jump-start-penalty.js");
    const G = { session: "race", practice: false, track: {}, raceT: 0.05, resultT: 1, vTop: () => 90,
      announce: (m) => { notes.push(m); return true; } };
    const jsp = vm.runInContext("JumpStartPenalty", ctx).create(G, {
      autoThrottle: () => false, inputOf: () => scripted, launchT0: () => 0, soundOn: () => false,
      isQuali: () => false, isTimeTrial: () => false,
    });
    const car = { human: true, isPlayer: true, code: "PLY", penalty: 0, speed: 0 };
    jsp.tickGrid(car);
    const cue = notes[0];
    jsp.tickAtGreen(car);
    return { cue, penalty: car.penalty };
  };
  assert.deepEqual(run(true), { cue: "TAP GAS OFF — WAIT FOR LIGHTS", penalty: 5 });
  assert.deepEqual(run(false), { cue: "LIFT — WAIT FOR LIGHTS", penalty: 5 });
  assert.equal(run(true, { throttle: true }).cue, "LIFT — WAIT FOR LIGHTS", "a scripted throttle is not the touch latch");
});
