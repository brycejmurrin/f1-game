/* AI pit-strategy and catch-up rules that could break with every other test green (#14976 R21, R28-R32).
 * Each test names the source edit it goes red on. Pure modules in a plain Node VM: no game boot, no browser.
 *
 * Run: node --test tests/unit/ai-strategy-rules-guards.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const FILES = ["js/core/mat4.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js", "js/data/teams.js",
  "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js",
  "js/physics/ai-drive.js", "js/physics/ai-pace.js", "js/physics/ai-pitwall.js", "js/race/sporting-regs.js", "js/race/pit-geom.js",
  "js/race/race-control.js", "js/race/session-kind.js", "js/race/pit-strategy.js", "js/race/pit-lane.js"];

const ctx = vm.createContext({ Math, console, Float32Array });
seedLog(ctx);
ctx.window = ctx;
for (const f of FILES) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
const { AiPace, AiBand, AiStrategy, AiPitWall, TyreModel, PitLane, PC } =
  vm.runInContext("({ AiPace, AiBand, AiStrategy, AiPitWall, TyreModel, PitLane, PC: window.PhysicsConsts })", ctx);

const LAPS = 25, TRACK_M = 5000;
const planLaps = (life, laps) => life * laps;

// R21. Red when AiPace.pre feeds the band one constant for every level (`bc.bandAuth = 0.08`).
test("the catch-up band gives each difficulty its own authority: easy > normal > hard > 0", () => {
  const { easy, normal, hard } = PC.DIFF;
  assert.ok(easy.band > normal.band && normal.band > hard.band && hard.band > 0,
    `the DIFF ladder: ${easy.band} / ${normal.band} / ${hard.band}`);
  AiBand.setMode("catchup");
  try {
    for (const [level, dd] of Object.entries(PC.DIFF)) {
      // A slow car (scale ~0.5) far behind the human: the band is saturated and BAND_CEIL is nowhere near.
      const c = { tier: 0, tierV: 0.5, skill: 1, prog: 1000, _bandNow: 0 };
      const P = { safeV: Infinity, vT: 1, vmaxK: 1, lead: { prog: 4000 }, total: TRACK_M, raceT: 120, launchT0: 0, dd, ceil: PC.BAND_CEIL };
      const v = AiPace.pre(c, 100, P);
      assert.equal(c._bandNow, dd.band, `${level}: the band in force`);
      assert.ok(Math.abs(v - 100 * (1 + dd.band)) < 1e-9, `${level}: vmax 100 -> ${v}, want +${dd.band * 100} %`);
    }
  } finally { AiBand.setMode("scripted"); }
});

// R28. Red when stintPlan's stagger is `const shift = 0`.
test("cars on one plan box a lap early, on the lap and a lap late, by their roll", () => {
  const lifeLaps = (cls) => planLaps(TyreModel.AI_CLASS[cls].life, LAPS);
  const at = (roll) => AiStrategy.stintPlan({ laps: LAPS, lifeLaps, pitLossLaps: 0.2, roll, stops: 1, start: "hard",
    firstLife: lifeLaps("hard"), twoCompound: true });
  const [early, mid, late] = [0.3, 0.5, 0.7].map(at);
  assert.equal(early.seq.join(), mid.seq.join(), "precondition: one plan");
  assert.equal(late.seq.join(), mid.seq.join(), "precondition: one plan");
  assert.equal(early.lapsAt[0], mid.lapsAt[0] - 1, `early: L${early.lapsAt[0]} against L${mid.lapsAt[0]}`);
  assert.equal(late.lapsAt[0], mid.lapsAt[0] + 1, `late: L${late.lapsAt[0]} against L${mid.lapsAt[0]}`);
});

/** A PitLane session on stub tyres, and a car one lap short of its planned stop on a part-worn set. */
function session() {
  const G = {
    track: { total: TRACK_M, n: 1250, def: {} }, vTop: () => 60, lapsTarget: LAPS, raceWeather: "dry", cars: [], ranked: [],
    trackWetness: () => 0, cautionLevel: () => 0,
    tyres: { on: () => true, spent: (c) => c.tyreWear, planLaps, classRecord: TyreModel.classRecord },
  };
  return { G, pits: PitLane.create(G) };
}
function rivalCar(over = {}) {
  return {
    local: false, human: false, speed: 50, s: 1000, x: 0, prog: 51000, lap: 11, experience: 1, awareness: 1, craft: 1,
    tyre: TyreModel.classRecord("medium"), tyreWear: 0.6, pitArmed: false, pitState: "none", pitStops: 0, pitNext: null,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [12], pitLossLaps: 0.2 }, ...over,
  };
}
/** The call is withdrawn (as a restart clears an arm), with the rival still where it was. */
function disarm(c) { c.pitArmed = false; c.pitNext = null; c.pitWhy = ""; }

// R29. Red when PitStrategy.think stops writing `c._rivalStop = true`. The flag is never set by hand here.
test("a cover uses up the car's one rival call", () => {
  const { G, pits } = session();
  const c = rivalCar(), behind = rivalCar({ prog: c.prog - 50, pitState: "box" });
  G.cars = [c, behind];
  assert.equal(pits.think(c), "cover");
  assert.equal(c.pitArmed, true);
  disarm(c);
  assert.equal(pits.think(c), "", "the same rival, the same gap: no second cover");
  assert.equal(c.pitArmed, false);
});

test("an undercut uses up the car's one rival call", () => {
  const { G, pits } = session();
  const c = rivalCar(), ahead = rivalCar({ prog: c.prog + 25 });
  G.cars = [c, ahead];
  assert.equal(pits.think(c), "", "just caught it: racing, not stuck");
  c.prog += TRACK_M; ahead.prog += TRACK_M;
  assert.equal(pits.think(c), "undercut", "stuck for a lap");
  disarm(c);
  const behind = rivalCar({ prog: c.prog - 50, pitState: "box" });
  G.cars.push(behind);
  assert.equal(pits.think(c), "", "a cover after an undercut is a second rival call");
});

// R30. Red when rivalsOf's `nextGap < S.COVER_GAP_S` is `true`.
test("a stop just outside the two-second cover gap is not covered", () => {
  const call = (gapS) => {
    const { G, pits } = session();
    const c = rivalCar();
    G.cars = [c, rivalCar({ prog: c.prog - gapS * c.speed, pitState: "box" })];
    return pits.think(c);
  };
  assert.equal(call(1.9), "cover");
  assert.equal(call(2.1), "", "2.1 s behind: out of undercut range");
});

// #16274 row 2. Red when rivalsOf divides by a bare 1 m/s floor: 20 m behind a stopped car read as 20 s.
test("a crawling or stopped car still sees the rivals around it: gaps floor at 0.26 x vTop", () => {
  const call = (speed, gapM) => {
    const { G, pits } = session();   // vTop 60: the floor is 15.6 m/s
    const c = rivalCar({ speed });
    G.cars = [c, rivalCar({ prog: c.prog - gapM, pitState: "box" })];
    return pits.think(c);
  };
  for (const speed of [0, 5]) {
    assert.equal(call(speed, 20), "cover", `${speed} m/s: a rival 1.3 s behind boxed`);
    assert.equal(call(speed, 40), "", `${speed} m/s: 2.6 s behind is outside the cover gap`);
  }
  assert.equal(call(50, 90), "cover", "at speed the divisor is the car's own: 1.8 s");
  const { G, pits } = session();
  const c = rivalCar(), ahead = rivalCar({ prog: c.prog + 10 });
  G.cars = [c, ahead];
  assert.equal(pits.think(c), "");
  const from = c._stuckFrom;
  assert.ok(from != null, "precondition: stuck behind the car ahead");
  c.speed = ahead.speed = 4;
  pits.think(c);
  assert.equal(c._stuckFrom, from, "crawling through a slow corner keeps the stuck latch");
});

/** One AI on a one-stop, eight laps into its set, whose measured wear is `spent`. */
function recutCar(rating) {
  return {
    lap: 9, pitStops: 0, pitArmed: false, pitState: "none", experience: rating, awareness: rating,
    tyre: TyreModel.classRecord("medium"), tyreLog: [{ code: "M", lap0: 0, lap1: null }],
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [13], stints: [13, 12], pitLossLaps: 0.2, roll: 0.5 },
  };
}
function recut(c, spent) {
  return AiPitWall.replan(c, { persona: "ai", wantTread: 0, laps: LAPS, compoundRule: () => true,
    tyres: { spent: () => spent, lapsOn: () => c.lap - 1, planLaps } });
}

// R31. Red when replan's `react >= REACT_MIN ? 2 : 3` is `? 3 : 3` (the alert half) or `? 2 : 2` (the slow half).
test("an alert wall acts on a two-lap move, a slow wall waits for three", () => {
  const ALERT = 1, SLOW = 0;
  const alert2 = recutCar(ALERT), slow2 = recutCar(SLOW);
  assert.equal(recut(alert2, 0.65), true, "alert: a two-lap move is worth a re-cut");
  assert.equal(alert2.pitPlan.lapsAt[0], 11, "L13 -> L11");
  assert.equal(recut(slow2, 0.65), false, "slow: the same two laps are not");
  assert.equal(slow2.pitPlan.lapsAt[0], 13);
  const slow3 = recutCar(SLOW);
  assert.equal(recut(slow3, 0.8), true, "slow: three laps are");
  assert.equal(slow3.pitPlan.lapsAt[0], 10, "L13 -> L10");
});

// R32. Red when AiStrategy's REPLAN_GAP is 0.
test("an AI that has just re-cut its plan holds it for four laps", () => {
  const c = recutCar(1);
  assert.equal(recut(c, 0.2), true, "lap 9: an easy set, the stop goes later");
  const held = c.pitPlan.lapsAt.join();
  for (const lap of [10, 11, 12]) {
    c.lap = lap;
    assert.equal(recut(c, 0.9), false, `lap ${lap}: ${lap - 9} after the re-cut`);
    assert.equal(c.pitPlan.lapsAt.join(), held, `lap ${lap}: the plan stands`);
    // The control: only the gap holds it. The same car with no re-cut behind it moves on this lap.
    const free = { ...c, _recutLap: null, pitPlan: { ...c.pitPlan, lapsAt: c.pitPlan.lapsAt.slice(), seq: c.pitPlan.seq.slice() } };
    assert.equal(recut(free, 0.9), true, `lap ${lap}: the wear alone would move the stop`);
  }
  c.lap = 13;
  assert.equal(recut(c, 0.9), true, "lap 13: four laps on, it may re-cut again");
  assert.equal(c.pitReplans, 2);
});
