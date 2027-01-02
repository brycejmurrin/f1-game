/* race-control.test.mjs — the caution flag state machine, in a VM.
 *
 * WHY THIS IS A UNIT SUITE AND NOT A SPEC. The first attempt at this was
 * Playwright: stage a race, inject a host flag with __apex.netPeerEvent, assert
 * it stuck. It cannot work, and the reason is the design rather than a bug —
 * NetPlay.ownsRaceControl() is `!active || role === "host"`, so a single-player
 * page OWNS race control and recomputes the flag every frame, clearing anything
 * injected. Only a real loopback session can exercise the guest path, and
 * tests/specs/multiplayer-session.spec.js already does exactly that.
 *
 * Everything else about the machine — the hysteresis, the per-level time caps,
 * the drop-on-disable rule, the leader's-lap rule behind OVERTAKE — needs
 * settled DebrisWorld hazards to drive it, which in a browser means staging
 * debris badly and pinning the staging instead of the rule.
 *
 * In a VM the hazard picture is a value you hand it, so the thresholds and the
 * clock are directly testable and the whole suite runs in milliseconds. That is
 * the payoff of the extraction: the machine was untestable while it was 118
 * lines in the middle of game.js, not because anyone chose that, but because
 * there was no seam to hold it by.
 *
 * Run: node --test tests/unit/race-control.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import * as espree from "espree";
import * as eslintScope from "eslint-scope";
import { findTsc } from "../../tools/check/check-gctx.mjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const DEBRIS_SRC = readFileSync(join(ROOT, "js/physics/debris-pools.js"), "utf8");

// The module declares `const RaceControl`, which lands in the context's global
// LEXICAL scope rather than on the global object — so it is read back by
// evaluating its name. Same shape as tests/unit/agentview-api-contract.test.mjs.
function load(debris, globals = {}) {
  const ctx = withM4(vm.createContext({
    Math, JSON, Object, Array, String, Number, isNaN, isFinite, console,
    DebrisWorld: debris, ...globals,
  }));   // lapPlace calls M4.wrapMod (#7882)
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx,
    { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}

/** A hazard picture: `total` on the surface, and the worst single sector. */
function hazards(total, worstCount, sector = 1, redTotal = total) {
  return { total, redTotal, sectors: [0, worstCount, 0], worst: { count: worstCount, sector, frac: 0.4 } };
}

/** Minimal world: single-player (owns race control), racing, empty grid. */
function makeCtx(over = {}, savedCaution) {
  const saved = new Map();
  const initial = arguments.length < 2 ? true : savedCaution;
  if (initial !== undefined) saved.set("caution", initial);
  return Object.assign({
    state: "race",
    ranked: [],
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: {
      get: (k, d) => (saved.has(k) ? saved.get(k) : d),
      set: (k, v) => saved.set(k, v),
      _saved: saved,
    },
  }, over);
}

/** Run `secs` of updates at 60 Hz so the ~4 Hz hazard query actually fires. */
function run(rc, secs) {
  for (let t = 0; t < secs * 60; t++) rc.update(1 / 60);
}

test("a winner never ends the race while a human is still driving", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const cars = [
    { human: false, finished: true, retired: false },
    { human: true, finished: false, retired: false },
  ];
  assert.equal(finishDelay(cars, 20, 3), 0,
    "an AI winner must not start the result countdown for an unfinished player");

  cars.push({ human: true, finished: true, retired: false });
  assert.equal(finishDelay(cars, 20, 3), 0,
    "the first multiplayer human finishing must not remove the other human");
});

test("finishOrder ranks a missing or non-finite finishT after a real clock", () => {
  // finishOrder used (a.finishT + a.penalty) raw: null+0 === 0 ranked a car with
  // no finishT FIRST among same-lap finishers, and undefined penalty → NaN.
  const { finishOrder } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const early = { id: "early", lap: 6, finishT: 100, penalty: 0 };
  const late = { id: "late", lap: 6, finishT: 110, penalty: 0 };
  const missing = { id: "missing", lap: 6, finishT: null, penalty: 0 };
  const nanT = { id: "nan", lap: 6, finishT: NaN, penalty: 0 };
  const noPen = { id: "nopen", lap: 6, finishT: 105 };   // penalty undefined
  const ids = (arr) => arr.map((c) => c.id);
  assert.deepEqual(ids([missing, early, late].sort(finishOrder)), ["early", "late", "missing"]);
  assert.deepEqual(ids([nanT, early].sort(finishOrder)), ["early", "nan"]);
  assert.deepEqual(ids([noPen, early, late].sort(finishOrder)), ["early", "nopen", "late"]);
  assert.ok(finishOrder(early, { ...early, penalty: 5 }) < 0, "a +5 s penalty ranks later");
});

test("runOrder serves a running car's time penalty on the road, at the race's speed", () => {
  // endRace sorted the cars still running at the flag by progress alone, so a
  // +5 s track-limits penalty was printed on the sheet and never applied.
  const { runOrder } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const pen = { id: "pen", prog: 10000, penalty: 5 };
  const near = { id: "near", prog: 9950, penalty: 0 };   // 50 m back: < 5 s at 60 m/s
  const far = { id: "far", prog: 9500, penalty: 0 };     // 500 m back: > 5 s
  const ids = (arr) => arr.map((c) => c.id);
  assert.deepEqual(ids([pen, near, far].sort(runOrder(60))), ["near", "pen", "far"]);
  // No penalty anywhere: pure progress, as before.
  const clean = [{ id: "b", prog: 5 }, { id: "a", prog: 9 }, { id: "c", prog: 1 }];
  assert.deepEqual(ids(clean.sort(runOrder(60))), ["a", "b", "c"]);
});

test("lineTransition gives normal and incident motion the same chequered-flag rule", () => {
  const R = load({ active: () => false, hazards: () => hazards(0, 0) });
  const winner = { finished: true, retired: false };
  const c = { lap: 4, lapTime: 73.2, finished: false };
  const cross = R.lineTransition(c, 995, 5, 10, 1000, 5, [winner, c], 411.5);
  assert.equal(cross.direction, 1);
  assert.equal(cross.flagged, true, "a lapped car takes the flag at its next crossing");
  assert.equal(c.lap, 5);
  assert.equal(c.finished, true);
  assert.equal(c.finishT, 411.5);
  assert.equal(cross.lapDone, 73.2);
  assert.equal(c.lapTime, 0);
});

test("a chequered flag already out still counts during a red hold", () => {
  const R = load({ active: () => false });
  const winner = { lap: 4, finishT: 100, finished: true };
  const follower = { lap: 2, lapTime: 60, finished: false };
  const cars = [winner, follower];
  R.beginLineStep(cars, false);
  R.lineTransition(follower, 999, 1, 2, 1000, 3, cars, 101);
  R.endLineStep();
  assert.equal(winner.finishT, 100);
  assert.equal(follower.finished, true, "the lapped follower takes the flag already out");
  assert.equal(follower.finishT, 101);
});

// updateCar adds the WHOLE step to lapTime (and raceT) before it tests the
// line, so a lap used to be timed at the end of the step it crossed in — up to
// 1/60 s late, and two cars crossing in one step tied on finishT. With `dt`
// the crossing is placed inside the step: frac = (L - oldS) / ds of it had run.
test("lineTransition times the lap to the crossing inside the step, not the step's end", () => {
  const R = load({ active: () => false, hazards: () => hazards(0, 0) });
  const dt = 1 / 60;
  // 995 -> 1005 (wraps to 5): the line is 5 m into a 10 m step, frac 0.5.
  const c = { lap: 2, lapTime: 80 + dt, finished: false };
  const cross = R.lineTransition(c, 995, 5, 10, 1000, 5, [c], 300 + dt, dt);
  assert.ok(Math.abs(cross.lapDone - (80 + dt / 2)) < 1e-12, `lapDone ${cross.lapDone}`);
  assert.ok(Math.abs(c.lapTime - dt / 2) < 1e-12, "the post-line half of the step opens the next lap");
  assert.ok(Math.abs(cross.lapDone + c.lapTime - (80 + dt)) < 1e-12, "no time is lost or invented");
  // …and the chequered flag is stamped at the crossing too, so two cars that
  // cross in the SAME step are classified by who crossed first.
  const lead = { lap: 5, lapTime: 70, finished: false };
  const chase = { lap: 5, lapTime: 70, finished: false };
  R.lineTransition(lead, 999, 9, 10, 1000, 5, [lead, chase], 400, dt);    // frac 0.1
  R.lineTransition(chase, 991, 1, 10, 1000, 5, [lead, chase], 400, dt);   // frac 0.9
  assert.ok(lead.finished && chase.finished);
  assert.ok(lead.finishT < chase.finishT, `lead ${lead.finishT} must precede chase ${chase.finishT}`);
  assert.ok(Math.abs(lead.finishT - (400 - dt * 0.9)) < 1e-12);
  // A caller that did not advance the clock (the incident takeover) omits dt.
  const inc = { lap: 2, lapTime: 50, finished: false };
  assert.equal(R.lineTransition(inc, 995, 5, 10, 1000, 5, [inc], 0).lapDone, 50);
  assert.equal(inc.lapTime, 0);
});

test("same-step chequered crossings follow time in every roster order, including incident motion", () => {
  for (const reversed of [false, true]) for (const offset of [-0.25, 0, 0.25]) {
    const R = load({ active: () => false });
    const leader = { lap: 3, lapTime: 50, finished: false };
    const human = { lap: 2, lapTime: 60, finished: false, human: true };
    const cars = reversed ? [human, leader] : [leader, human];
    const presented = [];
    R.beginLineStep(cars);
    for (const c of cars) {
      const frac = c === leader ? 0.5 : 0.5 + offset;
      const cross = R.lineTransition(c, 1000 - frac, 1 - frac, 1, 1000, 3, cars, 100, 1 / 60);
      assert.equal(R.deferLine(c, cross, c === leader ? 0.5 : 0.5 - offset,
        (car, event) => presented.push({ car, flagged: event.flagged, time: car.finishT })), true);
    }
    R.settleLineStep();
    assert.equal(leader.finished, true, "the winner is protected before collision/incident promotion");
    assert.equal(presented.length, 0, "presentation waits for incident crossings too");
    R.endLineStep();
    assert.equal(leader.finished, true);
    assert.equal(human.finished, offset >= 0, "only a crossing at/after the winner takes the flag");
    assert.equal(presented.length, 2, "each lap callback runs exactly once");
    assert.equal(presented.find((e) => e.car === human).flagged, offset >= 0);
    assert.equal(R.finishDelay(cars, 100, 3), offset >= 0 ? 2.2 : 0, "a lapped human is done at the correct crossing");
    if (human.finished) assert.ok(Math.abs(human.finishT - (100 - (0.5 - offset) / 60)) < 1e-12);
  }
  // IncidentSim omits dt: its crossing is step-end, after any timed crossing.
  const R = load({ active: () => false });
  const winner = { lap: 3, lapTime: 50 }, incident = { lap: 2, lapTime: 60 };
  const cars = [incident, winner];
  R.beginLineStep(cars);
  R.lineTransition(incident, 999, 1, 2, 1000, 3, cars, 100);
  R.lineTransition(winner, 999, 1, 2, 1000, 3, cars, 100, 1 / 60);
  R.endLineStep();
  assert.equal(incident.finished, true);
  assert.equal(incident.finishT, 100);
});

test("lineTransition undoes a backward crossing and restores the lap clock", () => {
  const R = load({ active: () => false, hazards: () => hazards(0, 0) });
  const c = { lap: 3, lapTime: 0.4, _lapTimeAtLine: 81.7, finished: false };
  const back = R.lineTransition(c, 5, 995, -10, 1000, 5, [c], 0);
  assert.equal(back.direction, -1);
  assert.equal(back.changed, true);
  assert.equal(c.lap, 2);
  assert.equal(c.lapTime, 81.7);

  const forward = R.lineTransition(c, 995, 5, 10, 1000, 5, [c], 0);
  assert.equal(forward.direction, 1);
  assert.equal(c.lap, 3, "re-crossing advances the same lap instead of gifting one");
  assert.equal(forward.recross, true, "…and says so, so the caller does not time that lap twice");
  const next = R.lineTransition(c, 995, 5, 10, 1000, 5, [c], 0);
  assert.equal(next.recross, false, "the flag is spent on one crossing");
});

test("the finish policy closes completed human races and bounded edge cases", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  assert.equal(finishDelay([
    { human: true, finished: true, retired: false },
    { human: true, finished: false, retired: true },
  ], 20, 3), 2.2, "finished and retired humans are both done");

  assert.equal(finishDelay([
    { human: false, finished: true, retired: false },
  ], 20, 3), 3.5, "AI-only harnesses retain the winner delay");

  assert.equal(finishDelay([
    { human: true, finished: false, retired: false },
  ], 1081, 3), 0.1, "the hard cap still prevents a permanently hung race");
});

test("a VS FRIEND race waits POST_FINISH_CAP s after the first human finishes, not 360 s/lap (#5989 A1)", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const post = { solo: false, net: true, since: -1, first: -1 };
  const cars = [
    { human: true, finished: false, retired: false },
    { _nHuman: true, finished: false, retired: false },
    { human: false, finished: false, retired: false },
  ];
  assert.equal(finishDelay(cars, 290, 5, 0, post), 0, "nobody home: racing");
  assert.equal(post.first, -1);
  Object.assign(cars[0], { finished: true, finishT: 300 });
  assert.equal(finishDelay(cars, 300, 5, 0, post), 0, "the first human home starts the wait");
  assert.equal(post.first, 300);
  assert.equal(finishDelay(cars, 374, 5, 0, post), 0, "74 s on: the friend still has time");
  assert.equal(finishDelay(cars, 375, 5, 0, post), 0.1, "75 s on: classify the friend by laps done");
  // The friend's own screen applies the same bound to the remote finisher.
  const theirs = { solo: false, net: true, since: -1, first: -1 };
  const mirror = [{ human: true, finished: false, retired: false }, { _nHuman: true, finished: true, retired: false, finishT: 300 }];
  assert.equal(finishDelay(mirror, 300, 5, 0, theirs), 0);
  assert.equal(finishDelay(mirror, 376, 5, 0, theirs), 0.1, "both peers end on the same bound");
  // Both home is the ordinary 2.2 s countdown, AI still on track or not.
  Object.assign(cars[1], { finished: true, finishT: 320 });
  assert.equal(finishDelay(cars, 330, 5, 0, post), 2.2);
  // Without `post.net` (TT, quali, harnesses) the old 360 s/lap cap stands.
  assert.equal(finishDelay([{ human: true, finished: true, retired: false, finishT: 300 }, { _nHuman: true, finished: false, retired: false }], 400, 5), 0);
});

test("a Data Hub JUMP IN counts the hard cap from the clock it was seeded to, not from zero", () => {
  // PR #402 audit: RealRace.place seeds raceT to the real race's time at the
  // lap you join (K0 * t0 — 5 000+ s at lap 40 of Baku). On a 3-lap condensed
  // race that already passed 360 * 3 s, so the countdown fired on the first
  // green frame and the race ended with the player still driving.
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const you = [{ human: true, finished: false, retired: false }];
  assert.equal(finishDelay(you, 5200, 3), 0.1, "without the origin the seeded clock trips the cap at once");
  assert.equal(finishDelay(you, 5200, 3, 5100), 0, "100 s into a jump-in is 100 s of racing");
  assert.equal(finishDelay(you, 5100 + 1081, 3, 5100), 0.1, "the cap still ends a hung jump-in, counted from the join");
  const held = [{ human: true, finished: true, retired: false, finishT: 5300, penalty: 5 }, { human: false, finished: false, retired: false }];
  assert.equal(finishDelay(held, 5301, 3, 5100), 0, "a penalty still holds the countdown after a jump-in");
  assert.equal(finishDelay(you, 1081, 3, 0), 0.1, "an origin of 0 is the ordinary race");
});

test("a finisher's outstanding time penalty holds the countdown until the field has had that long to cross", () => {
  // Bug-hunt 2026-09-02 (race, not landed in round 1): endRace sorts finishers
  // by finishT + penalty, but the countdown ran from the player's crossing —
  // a rival 3 s back against a +5 s penalty was filed as "still running".
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const you = { human: true, finished: true, retired: false, finishT: 100, penalty: 5 };
  const rival = { human: false, finished: false, retired: false };
  assert.equal(finishDelay([you, rival], 101, 3), 0, "the +5 s is served on the clock: no countdown at 101 s");
  assert.equal(finishDelay([you, rival], 105, 3), 2.2, "…and it starts once the corrected time has passed");
  assert.equal(finishDelay([you, { ...rival, retired: true }], 101, 3), 2.2, "nobody left who could cross: no hold");
  assert.equal(finishDelay([{ ...you, penalty: 0 }, rival], 101, 3), 2.2, "no penalty, no hold (the 2.2 s policy is unchanged)");
  const ai = { human: false, finished: true, retired: false, finishT: 100, penalty: 5 };
  assert.equal(finishDelay([ai, rival], 101, 3), 0, "the AI-only harness holds the same way");
  assert.equal(finishDelay([ai, rival], 106, 3), 3.5);
  const late = { human: false, finished: true, retired: false, finishT: 1080, penalty: 5 };
  assert.equal(finishDelay([{ human: true, finished: false, retired: false }, late], 1081, 3), 0.1,
    "the hard cap still wins over a hold");
});

test("green with an empty track, and the level->label table", () => {
  const rc = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx());
  run(rc, 1);
  const s = rc.info();
  assert.equal(s.level, 0);
  assert.equal(s.label, "GREEN");
  assert.equal(s.sector, -1);
  assert.deepEqual(s.sectors, [0, 0, 0]);
});

test("the three thresholds raise the right flag", () => {
  // YELLOW is decided by the WORST SINGLE SECTOR; VSC and SC by the TOTAL. A
  // machine that read only the total would fly green through a sector full of
  // debris as long as the rest of the lap was clean.
  for (const [total, worst, level, label] of [
    [2, 2, 0, "GREEN"],
    [3, 3, 1, "YELLOW"],
    [6, 2, 2, "VSC"],
    [10, 2, 3, "SAFETY CAR"],
  ]) {
    const rc = load({ active: () => true, hazards: () => hazards(total, worst) }).create(makeCtx());
    run(rc, 1);
    assert.equal(rc.info().level, level, `total=${total} worst=${worst}`);
    assert.equal(rc.info().label, label);
  }
});

test("a caution RAISES immediately but does not LOWER before the hold", () => {
  // This asymmetry is the whole design. Debris despawns, so a flag tracking the
  // raw count would flicker between GREEN and YELLOW several times a lap.
  let hz = hazards(0, 0);
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx());

  hz = hazards(6, 2);
  run(rc, 0.5);
  assert.equal(rc.info().level, 2, "raises inside half a second");

  hz = hazards(0, 0);
  run(rc, 3);
  assert.equal(rc.info().level, 2, "still flying 3 s later — MIN_HOLD is 6 s");

  run(rc, 4);
  assert.equal(rc.info().level, 0, "cleared once the hold expires");
});

test("#5893: a debris SAFETY CAR outlives its debris — it holds SC_HOLD, not the 6 s MIN_HOLD", () => {
  // Resting shards despawn after 4 s (DebrisWorld REST_DESPAWN_S), so a pile
  // that raised an SC was gone ~6 s later and MIN_HOLD withdrew the SC before
  // the field could bunch behind it. Before the fix: level 0 at t = 8 s.
  let hz = hazards(10, 2);
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  hz = hazards(0, 0);   // the shards came to rest and despawned
  run(rc, 7);
  assert.equal(rc.info().level, 3, "the SC is still out 8 s after it was raised");
  run(rc, 36);
  assert.equal(rc.info().level, 3, "and 44 s after");
  run(rc, 2);
  assert.equal(rc.info().level, 0, "it comes in once SC_HOLD (45 s) has run");
});

test("a stuck hazard cannot neutralise the race forever", () => {
  // The hard cap, now real. This test previously pinned the OPPOSITE ("the
  // flag stays — the cap only applies once the picture clears"): the cap
  // clause was dead code because MIN_HOLD always fired first and lowering
  // only ran when the picture had cleared, so a never-despawning hazard held
  // a safety car for the rest of the race — exactly what the constants'
  // comments promised could not happen.
  const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  // SC cap is 90 s: the flag must DROP even though the hazard picture persists.
  run(rc, 95);
  assert.equal(rc.info().level, 0,
    "flown for its full cap, the flag drops to green — marshals had their window");
  // The same stale picture must not instantly re-raise (re-arm hold)…
  run(rc, 10);
  assert.equal(rc.info().level, 0, "re-arm hold suppresses the stale picture");
  // …but after the hold expires the (still-present) hazards legitimately re-arm.
  run(rc, 50);
  assert.equal(rc.info().level, 3, "after the hold, a persistent hazard re-raises");
});

test("the hard cap counts the EPISODE, not the level: a flag flipping SC<->VSC still caps (#5715)", () => {
  // Hunt 2026-11-18 (5): every level change reset sinceT, so hazards hovering
  // at SC_MIN held the race neutralised 599.7 of 600 s and it never went green.
  // The episode clock resets only on GREEN (or a new peak), so the SC_MAX cap
  // fires at its designed ~90 s however the level flips underneath it.
  for (const period of [7, 8, 20]) {
    let t = 0;
    const rc = load({ active: () => true, hazards: () => hazards(Math.floor(t / period) % 2 ? 6 : 10, 2) })
      .create(makeCtx());
    let firstGreen = null, neutral = 0, levels = new Set();
    for (let i = 0; i < 600 * 60; i++) {
      t = i / 60;
      rc.update(1 / 60);
      const lv = rc.info().level;
      levels.add(lv);
      if (lv) neutral += 1 / 60;
      else if (firstGreen === null && t > 1) firstGreen = t;
    }
    assert.ok(levels.has(2) && levels.has(3), `period ${period}: the flag really flipped SC<->VSC`);
    assert.ok(firstGreen !== null && firstGreen > 85 && firstGreen < 100,
      `period ${period}: capped at the designed ~90 s (first green ${firstGreen})`);
    assert.ok(neutral < 450, `period ${period}: the race goes green between episodes (${neutral.toFixed(1)} s neutralised)`);
  }
});

test("a de-escalation stays one episode, while an escalation above its peak gets a fresh cap", () => {
  let hz = hazards(0, 3);          // local YELLOW
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx());
  run(rc, 25);
  assert.equal(rc.info().level, 1);
  hz = hazards(10, 2);             // a real pile: SC, above the yellow peak
  run(rc, 60);
  assert.equal(rc.info().level, 3, "the SC gets its own SC_MAX, not the yellow's 30 s remainder");
  hz = hazards(6, 2);              // steps down to a VSC: the same episode
  run(rc, 25);
  assert.equal(rc.info().level, 2, "stepped down to VSC");
  run(rc, 10);                     // > 90 s since the SC was raised
  assert.equal(rc.info().level, 0, "the SC's cap still runs through the step-down");
});

test("the cap's re-arm hold never masks an ESCALATION", () => {
  // The hold exists to stop the SAME stale picture instantly re-flagging. It
  // must not also swallow a genuinely worse incident: a local yellow that
  // grows into a safety-car pile has to fly immediately, or the race runs
  // green through a real SC-worthy event for the length of the hold.
  let hz = hazards(0, 3);          // enough for a local YELLOW only
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 1, "yellow flies");
  run(rc, 32);                     // YELLOW_MAX is 30 s
  assert.equal(rc.info().level, 0, "capped to green");

  hz = hazards(3, 3);              // still yellow-grade: the SAME picture
  run(rc, 1);
  assert.equal(rc.info().level, 0, "a same-level re-raise stays suppressed");

  hz = hazards(10, 2);             // now a safety-car pile — an ESCALATION
  run(rc, 1);
  assert.equal(rc.info().level, 3,
    "a worse incident during the hold must still fly");
});

test("a cap-forced drop does not leak its hold into the next race", () => {
  // reset() is reached only when the race leaves "race" state, and it used to
  // be gated on a flag still flying — so a cap that fired near the flag left
  // level 0 with the hold armed, and the NEXT race swallowed its first real
  // caution. Nothing decrements the hold outside race state, so it never aged.
  const ctx = makeCtx();
  const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(ctx);
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  run(rc, 95);
  assert.equal(rc.info().level, 0, "capped to green, hold armed");

  ctx.state = "results";           // chequered flag
  run(rc, 2);
  ctx.state = "race";              // next race starts
  run(rc, 1);
  assert.equal(rc.info().level, 3,
    "the new race's first caution flies immediately — no inherited hold");
});

test("leaving a race clears its state even when the last flag is already green (#16220)", () => {
  let stoppedResets = 0;
  const debris = { active: () => false, hazards: () => hazards(0, 0) };
  const ctx = makeCtx({ raceT: 50, raceWeather: "storm", ranked: [{ lap: 3 }] });
  const R = load(debris, {
    Storm: { is: (w) => w === "storm", SC_START_S: 60, SC_ROLL_S: 45 },
    StoppedCars: { create: () => ({ picture: () => null, reset: () => { stoppedResets++; } }) },
  });
  const rc = R.create(ctx);
  run(rc, 1);
  assert.equal(rc.info().level, 3, "the storm's safety car");
  ctx.raceWeather = "dry"; ctx.raceT = 60; run(rc, 1);
  ctx.raceT = 70; run(rc, 1);
  assert.equal(rc.info().level, 0, "green again before the race ends");
  const used = rc.snapshot();
  assert.ok(used.stormLastT > 0 && used.otHoldLap === 3, "the race left state behind: " + JSON.stringify(used));
  const before = stoppedResets;
  ctx.state = "results"; run(rc, 1);
  const blank = R.create(makeCtx()).snapshot();
  assert.deepEqual(rc.snapshot(), blank, "every field is back to its blank value");
  assert.equal(stoppedResets, before + 1, "the stopped-car timers are cleared, once");
  // The next race: a hold set while it waits on the grid is not wiped by the count.
  ctx.state = "count"; rc.hold(2, "VSC"); run(rc, 1);
  ctx.state = "race"; run(rc, 1);
  assert.equal(rc.info().level, 2, "a hold set before the start still flies");
});

test("debris going inactive mid-race freezes a flying flag", () => {
  // reset() on !DebrisWorld.active() flashed GREEN under a still-valid SC
  // the moment the side-world paused. Freeze; leaving "race" still clears.
  let active = true;
  const rc = load({ active: () => active, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 3, "safety car flies");
  active = false;
  run(rc, 2);
  assert.equal(rc.info().level, 3, "flag stays up while debris is off");
});

test("a frozen flag still AGES — the hard cap fires even with debris trapped", () => {
  // DebrisWorld can go inactive permanently (a trapped world.step() sets
  // _active=false with no re-arm). The freeze must not stop sinceT, or the
  // SC_MAX cap can never fire and the race finishes under a safety car with
  // OVERTAKE disabled. Freeze the LEVEL, keep the clock.
  let active = true;
  const rc = load({ active: () => active, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 3, "safety car flies");
  active = false;
  run(rc, 95);                     // > SC_MAX (90 s) of trapped-world time
  assert.equal(rc.info().level, 0,
    "hard cap dropped the flag to green while debris stayed inactive");
});

test("switching the layer off DROPS a flag already flying", () => {
  // Not "stop computing" but "stop computing AND clear". Without the clear the
  // HUD keeps showing a safety car nothing maintains, which reads as a stuck
  // flag rather than a disabled feature.
  const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  rc.setEnabled(false);
  assert.equal(rc.info().level, 0);
  assert.equal(rc.info().enabled, false);
  run(rc, 2);
  assert.equal(rc.info().level, 0, "and stays clear while disabled, hazards or not");
});

test("CAUTIONS off: a host's safety car a guest inherits on disconnect still ages out", () => {
  // A guest with the switch off adopts the host's SC; the host drops, netplay
  // stops and the guest owns race control again. update() returned on
  // !enabled before the cap, so that SC stayed out for the rest of the race.
  let owns = false;
  const rc = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx({
    netPlay: { active: () => !owns, ownsRaceControl: () => owns, reportCaution() {} },
  }, false));
  rc.apply({ level: 3, cause: "SAFETY CAR", sinceT: 0 });
  owns = true;
  run(rc, 2);
  assert.equal(rc.info().level, 3, "no hazard loop lowers it early");
  run(rc, 95);                     // > SC_MAX (90 s)
  assert.equal(rc.info().level, 0, "the hard cap drops it");
});

test("the enabled flag reads BOTH storage formats", () => {
  // game.js wrote this key with a raw localStorage.setItem("apex26.caution",
  // "1" | "0"), which JSON-parses to the NUMBERS 1 and 0. A naive `!== false`
  // reads a stored 0 as truthy and silently switches cautions back ON for every
  // player who turned them off.
  const debris = { active: () => true, hazards: () => hazards(0, 0) };
  for (const [stored, expected] of [[0, false], ["0", false], [false, false],
                                    [1, true], ["1", true], [true, true], [undefined, false]]) {
    const ctx = makeCtx({}, stored);
    assert.equal(load(debris).create(ctx).info().enabled, expected,
      `stored ${JSON.stringify(stored)}`);
  }
});

test("a guest adopts the host's flag verbatim and computes nothing itself", () => {
  // Debris is generated locally from each car's own behaviour and is NOT
  // replicated, so two peers genuinely see different hazards. Left to decide
  // independently they would fly different flags for one race.
  const ctx = makeCtx({
    netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} },
  });
  const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(ctx);
  run(rc, 2);
  assert.equal(rc.info().level, 0, "a guest runs no state machine of its own");

  rc.apply({ level: 2, sector: 1, frac: 0.4, cause: "VSC", total: 7, sectors: [1, 5, 1], sinceT: 12 });
  const s = rc.info();
  assert.equal(s.level, 2);
  assert.equal(s.label, "VSC");
  assert.equal(s.cause, "VSC");
  assert.deepEqual(s.sectors, [1, 5, 1]);
  run(rc, 2);
  assert.equal(rc.info().level, 2, "and holds it — the guest runs no hold timers over someone else's flag");
});

test("the host broadcasts on CHANGE only", () => {
  // Checked at 4 Hz, changes a handful of times a race. The reliable channel is
  // not the place for a steady drip of unchanged state.
  const sent = [];
  let hz = hazards(0, 0);
  const ctx = makeCtx({
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push(d) },
  });
  const rc = load({ active: () => true, hazards: () => hz }).create(ctx);
  hz = hazards(10, 2);
  run(rc, 3);                      // ~12 hazard queries, one transition
  assert.equal(sent.length, 1, `expected one broadcast, got ${sent.length}`);
  assert.equal(sent[0].level, 3);
});

test("OVERTAKE is off on lap 1 and under the SAFETY CAR, not a yellow or a VSC (Art. B7.2.2)", () => {
  // The LEADER's lap, not each car's own — a field-wide switch is what race
  // control actually throws, and gating per-car would hand a lapped driver the
  // push while the leader still had none.
  let hz = hazards(0, 0);
  const ctx = makeCtx({ ranked: [{ lap: 1 }] });
  const rc = load({ active: () => true, hazards: () => hz }).create(ctx);
  run(rc, 1);
  assert.equal(rc.otEnabled(), false, "opening lap");

  ctx.ranked = [{ lap: 2 }];
  assert.equal(rc.otEnabled(), true, "leader past the opening lap, track green");

  // FIA 2026 Sporting Regulations Section B Iss. 07, Art. B7.2.2: only the
  // Safety Car (c), low grip (d) and the Race Director (e) disable Overtake.
  hz = hazards(3, 3);
  run(rc, 1);
  assert.equal(rc.info().level, 1);
  assert.equal(rc.otEnabled(), true, "a local yellow does not take it away");

  hz = hazards(6, 2);
  run(rc, 1);
  assert.equal(rc.info().level, 2);
  assert.equal(rc.otEnabled(), true, "nor does a VSC");

  hz = hazards(10, 2);
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  assert.equal(rc.otEnabled(), false, "the Safety Car does");

  ctx.ranked = [];
  assert.equal(rc.otEnabled(), false, "and an empty grid is not a leader on lap 2");
});

test("OVERTAKE stays off after the Safety Car comes in until the leader next crosses the Line (Art. B7.2.2c)", () => {
  let hz = hazards(10, 2);
  const leader = { lap: 5 };
  const ctx = makeCtx({ ranked: [leader] });
  const rc = load({ active: () => true, hazards: () => hz }).create(ctx);
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  assert.equal(rc.otEnabled(), false, "disabled under the Safety Car");

  hz = hazards(0, 0);
  run(rc, 46);   // past SC_HOLD: the Safety Car comes in
  assert.equal(rc.info().level, 0);
  assert.equal(rc.otEnabled(), false, "green, but the field has not crossed the Line since");
  leader.lap = 6;
  assert.equal(rc.otEnabled(), true, "re-enabled at the leader's next crossing");

  // A VSC ending holds nothing back.
  hz = hazards(6, 2);
  run(rc, 1);
  assert.equal(rc.info().level, 2);
  hz = hazards(0, 0);
  run(rc, 7);
  assert.equal(rc.info().level, 0);
  assert.equal(rc.otEnabled(), true, "no hold after a VSC");

  // reset() drops a pending hold with the rest of the race's state.
  hz = hazards(10, 2); run(rc, 1); hz = hazards(0, 0); run(rc, 7);
  assert.equal(rc.otEnabled(), false);
  rc.reset();
  assert.equal(rc.otEnabled(), true, "a new race starts without the last one's hold");
});

test("after a red flag OVERTAKE returns at the leader's first crossing after the standing restart (Art. B7.2.2b)", () => {
  let hz = hazards(16, 2);
  const leader = { lap: 10 };
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ ranked: [leader] }));
  run(rc, 1);
  assert.equal(rc.otEnabled(), false, "off under red");
  hz = hazards(0, 0);
  run(rc, 14);
  assert.equal(rc.info().level, 0);
  assert.equal(rc.takeRestart(), true);
  rc.otEnabled();   // a read BEFORE the regrid must not spend the hold
  leader.lap = 9;   // redFlagRestart rewinds the classification lap...
  rc.rewound();     // ...and says so
  assert.equal(rc.otEnabled(), false, "held off from the grid");
  leader.lap = 10;
  assert.equal(rc.otEnabled(), true, "re-enabled once the leader crosses the Line");
});

test("a red flag whose restart is declined (a car has finished) still holds OVERTAKE to the next crossing (#2166)", () => {
  // redFlagRestart returns false once any car has finished: no re-grid, no
  // lap rewound, so a hold that assumed the rewind was spent at once.
  let hz = hazards(16, 2);
  const leader = { lap: 10 };
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ ranked: [leader] }));
  run(rc, 1);
  assert.equal(rc.info().level, 4);
  hz = hazards(0, 0);
  run(rc, 14);
  assert.equal(rc.info().level, 0);
  assert.equal(rc.takeRestart(), true);
  // game.js: clearHold(), redFlagRestart() declines, rewound() never runs.
  rc.clearHold();
  assert.equal(rc.otEnabled(), false, "held off: the leader has not crossed since the flag");
  leader.lap = 11;
  assert.equal(rc.otEnabled(), true, "re-enabled at the leader's next crossing");
});

test("game.js redFlagRestart lowers the hold only on the path that rewinds the lap", () => {
  const body = symbolSource("function redFlagRestart()");
  assert.match(body, /if \(state !== "race" \|\| !track \|\| cars\.some\(\(c\) => c\.finished\)\) return false;/);
  assert.match(body, /raceCtl\.rewound\(leadLap\);/);
  assert.ok(body.indexOf("raceCtl.rewound(leadLap)") > body.indexOf("c.lap = lapNew"), "after the rewind, past the decline");
});

test("it is inert when the side-world is down or the race is not running", () => {
  for (const over of [{ state: "menu" }, { state: "results" }]) {
    const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(makeCtx(over));
    run(rc, 2);
    assert.equal(rc.info().level, 0, `state ${over.state}`);
  }
  const rc = load({ active: () => false, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(rc, 2);
  assert.equal(rc.info().level, 0, "debris side-world inactive");
});

// ── the RED FLAG ──────────────────────────────────────────────────────────────

test("sixteen settled hazards raise RED, which outranks the safety car and holds OVERTAKE off", () => {
  const rc = load({ active: () => true, hazards: () => hazards(16, 2) }).create(makeCtx({ ranked: [{ lap: 3 }] }));
  run(rc, 1);
  assert.equal(rc.info().level, 4);
  assert.equal(rc.info().label, "RED FLAG");
  assert.equal(rc.info().cause, "RED FLAG");
  assert.equal(rc.info().phase, "stopping");
  assert.equal(rc.otEnabled(), false);
  assert.equal(rc.takeRestart(), false, "no restart while the flag is out");
});

test("CAUTIONS off mid-red does not drop the flag: the procedure still ends in ONE restart request (#8345 F4)", () => {
  const rc = load({ active: () => true, hazards: () => hazards(16, 2) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().level, 4);
  rc.setEnabled(false);
  assert.equal(rc.info().enabled, false);
  assert.equal(rc.info().level, 4, "the red stays out: nothing has re-gridded the stopped field yet");
  assert.equal(rc.takeRestart(), false);
  run(rc, 14);
  assert.equal(rc.info().level, 0, "the procedure ends the flag");
  assert.equal(rc.takeRestart(), true, "…with the restart request");
  run(rc, 60);
  assert.equal(rc.info().level, 0, "and with CAUTIONS off no new flag is raised");
});

test("one scraping car's settled debris can call a safety car but never a red flag", () => {
  // Monaco measured 17 total after one wall scrape (RED_MIN is 16), with only
  // 11 hazards in the pre-scrape picture. DebrisWorld now withholds those
  // single-source shards from redTotal while preserving every lower-caution
  // count, so the response is SC rather than a standing restart.
  const rc = load({ active: () => true, hazards: () => hazards(17, 4, 1, 0) }).create(makeCtx());
  run(rc, 1);
  assert.equal(rc.info().total, 17, "the settled hazards still count for marshal response and HUD");
  assert.equal(rc.info().level, 3);
  assert.equal(rc.info().label, "SAFETY CAR");
  assert.equal(rc.takeRestart(), false);
});

test("RED eligibility counts attributed shards, never source-less furniture", () => {
  const src = fnSource(DEBRIS_SRC, "function redHazardTotal(sourceCount, sourcedTotal)");
  const calc = new Function(src + ";return redHazardTotal;");
  const redTotal = calc();
  assert.equal(redTotal(1, 18), 0, "one source cannot make a pile-up");
  assert.equal(redTotal(2, 7), 7, "two source cars qualify only their seven attributed shards");
  assert.notEqual(redTotal(2, 7), 20, "thirteen cones/panels in total cannot pad seven shards to RED_MIN");
});

test("the red procedure: stopping, held, then exactly ONE restart request and a re-arm hold", () => {
  const rc = load({ active: () => true, hazards: () => hazards(16, 2) }).create(makeCtx());
  run(rc, 1);
  run(rc, 8);
  assert.equal(rc.info().level, 4, "the SC cap does not end a red");
  assert.equal(rc.info().phase, "held");
  run(rc, 6);
  assert.equal(rc.info().level, 0, "the procedure ends the flag");
  assert.equal(rc.info().phase, "");
  assert.equal(rc.takeRestart(), true, "one restart request…");
  assert.equal(rc.takeRestart(), false, "…consumed once");
  run(rc, 5);
  assert.equal(rc.info().level, 0, "the same (uncleared) picture cannot raise a second flag during the hold");
  run(rc, 45);
  assert.equal(rc.info().level, 4, "…and a picture still there after the hold flies again");
});

test("apply(): a hostile or malformed CAUTION from the host is coerced, and info() never throws", () => {
  // Bug hunt 2026-09-22: `sinceT: "x"` was stored as-is, and info()'s
  // sinceT.toFixed() then threw for the HUD every frame.
  const rc = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx());
  for (const d of [{ level: 2, sinceT: "x" }, { level: 2, sinceT: {} }, { level: "3", sinceT: 1e400, sectors: ["a", 2, null, 9] },
                   { level: 99, sector: "2", frac: NaN, total: -5, cause: { x: 1 } }, "junk", null]) {
    rc.apply(d);
    const i = rc.info();
    assert.ok(Number.isFinite(i.sinceT) && i.sinceT >= 0, JSON.stringify(d));
    assert.ok(i.level >= 0 && i.level <= 4);
    assert.ok(Number.isFinite(i.frac) && i.total >= 0 && typeof i.cause === "string");
    assert.ok(i.sectors.length <= 3 && i.sectors.every(Number.isFinite));
  }
  rc.apply({ level: 2, sinceT: 3.5, cause: "VSC", sector: 1, sectors: [1, 2, 3] });
  assert.equal(rc.info().level, 2);
  assert.equal(rc.info().sinceT, 3.5);
  assert.equal(rc.info().sector, 1);
});

test("clearHold(): once the surface is cleared at the restart, a NEW hazard is not masked by the re-arm hold", () => {
  const rc = load({ active: () => true, hazards: () => hazards(16, 2) }).create(makeCtx());
  run(rc, 15);
  assert.equal(rc.takeRestart(), true);
  rc.clearHold();   // game.js: the tick that consumes the restart clears DebrisWorld
  run(rc, 5);
  assert.equal(rc.info().level, 4, "a picture present after the clear flies at once — no 45 s blackout");
});

test("a networked race never goes red — it holds a SAFETY CAR instead — and reset() drops a pending restart", () => {
  const net = { active: () => true, ownsRaceControl: () => true, reportCaution() {} };
  const rc = load({ active: () => true, hazards: () => hazards(20, 3) }).create(makeCtx({ netPlay: net }));
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  assert.equal(rc.info().cause, "SAFETY CAR");
  const solo = load({ active: () => true, hazards: () => hazards(20, 3) }).create(makeCtx());
  run(solo, 15);
  solo.reset();
  assert.equal(solo.takeRestart(), false, "a race that ended mid-procedure carries no restart into the next");
});

test("a guest mirrors the red phase from the host's payload", () => {
  const rc = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx());
  rc.apply({ level: 4, cause: "RED FLAG", phase: "held", total: 16, sectors: [16, 0, 0] });
  assert.equal(rc.info().label, "RED FLAG");
  assert.equal(rc.info().phase, "held");
  rc.apply({ level: 0 });
  assert.equal(rc.info().phase, "");
});

test("hold(): a scripted flag flies past the SC cap and the MIN_HOLD drop, and hands back on release", () => {
  // Debris inactive: the loop only ages a flag and fires the 90 s cap — a held one survives it.
  const rc = load({ active: () => false, hazards: () => hazards(0, 0) }).create(makeCtx());
  assert.equal(rc.hold(3, "SAFETY CAR"), 3);
  run(rc, 1);
  assert.equal(rc.info().level, 3);
  assert.equal(rc.info().cause, "SAFETY CAR");
  run(rc, 100);
  assert.equal(rc.info().level, 3, "the 90 s cap does not drop a held flag");
  assert.equal(rc.otEnabled(), false, "OVERTAKE is off under a held safety car");
  // Debris active with a clean picture: desired GREEN never lowers a held flag.
  const live = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx());
  live.hold(2, "VSC");
  run(live, 30);
  assert.equal(live.info().level, 2);
  assert.equal(live.info().label, "VSC");
  // A real pile-up escalates ABOVE the hold; the hold never caps an escalation.
  const pile = load({ active: () => true, hazards: () => hazards(12, 3) }).create(makeCtx());
  pile.hold(2, "VSC");
  run(pile, 1);
  assert.equal(pile.info().level, 3, "twelve hazards is a safety car even while a VSC is held");
  // Release: the hazard loop lowers it at its next query once the hold has aged.
  assert.equal(live.hold(0), 0);
  run(live, 8);
  assert.equal(live.info().level, 0);
  // hold(4) is refused (the red flag runs its own procedure); the level is clamped to the safety car.
  assert.equal(live.hold(4, "RED FLAG"), 3);
  live.hold(0);
  run(live, 8);
  assert.equal(live.info().level, 0);
  // reset() drops a hold with the race.
  live.hold(3); run(live, 1); assert.equal(live.info().level, 3);
  live.reset(); run(live, 1);
  assert.equal(live.info().level, 0);
});

test("hold(): a held flag flies with the CAUTIONS setting OFF, and release drops it there too", () => {
  const rc = load({ active: () => true, hazards: () => hazards(20, 3) }).create(makeCtx({}, false));
  run(rc, 1);
  assert.equal(rc.info().level, 0, "the hazard loop is off: twenty hazards fly nothing");
  rc.hold(3, "SAFETY CAR");
  run(rc, 1);
  assert.equal(rc.info().level, 3, "the script's flag does not depend on the debris switch");
  assert.equal(rc.info().enabled, false);
  rc.hold(0);
  assert.equal(rc.info().level, 0, "nothing else would ever lower it with the loop off");
});

test("hold(): release and lowering take effect at once — with debris off, and with the switch off", () => {
  // Debris inactive, switch on: the hazard loop never lowers a flag; hold(0) must.
  const rc = load({ active: () => false, hazards: () => hazards(0, 0) }).create(makeCtx());
  rc.hold(3, "SAFETY CAR"); run(rc, 1);
  assert.equal(rc.info().level, 3);
  rc.hold(0);
  assert.equal(rc.info().level, 0, "released: green now, not after the 90 s cap");
  // SC -> VSC steps down at once.
  rc.hold(3, "SAFETY CAR"); run(rc, 1);
  rc.hold(2, "VSC");
  assert.equal(rc.info().level, 2); assert.equal(rc.info().cause, "VSC");
  // A flag ABOVE the hold (a real pile-up) is never lowered by the hold's release.
  const pile = load({ active: () => true, hazards: () => hazards(12, 3) }).create(makeCtx());
  pile.hold(2, "VSC"); run(pile, 1);
  assert.equal(pile.info().level, 3);
  pile.hold(0);
  assert.equal(pile.info().level, 3, "the safety car for twelve hazards outlives the released hold");
  // Switch off: SC -> VSC -> green, all immediate.
  const off = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx({}, false));
  off.hold(3, "SAFETY CAR"); run(off, 1);
  off.hold(2, "VSC"); assert.equal(off.info().level, 2);
  off.hold(0); assert.equal(off.info().level, 0);
});

test("hold(): toggling CAUTIONS off and on keeps a scripted SC; a hazard-only flag still clears (#10720 R1)", () => {
  // real-race re-holds only when its wanted level changes, so a hold the toggle
  // dropped was never re-asserted.
  const rc = load({ active: () => false, hazards: () => hazards(0, 0) }).create(makeCtx());
  rc.hold(3, "SAFETY CAR"); run(rc, 1);
  assert.equal(rc.info().level, 3);
  rc.setEnabled(false); run(rc, 1);
  assert.equal(rc.info().level, 3, "the scripted SC flies with the switch off");
  rc.setEnabled(true); run(rc, 1);
  assert.equal(rc.info().level, 3, "and after it is switched back on");
  assert.equal(rc.info().cause, "SAFETY CAR");
  rc.hold(0);
  assert.equal(rc.info().level, 0, "release still steps the kept hold down");
  const hz = load({ active: () => true, hazards: () => hazards(10, 2) }).create(makeCtx());
  run(hz, 1);
  assert.equal(hz.info().level, 3);
  hz.setEnabled(false); run(hz, 1);
  assert.equal(hz.info().level, 0, "a hazard-only safety car clears on disable");
});

test("a red flag applied with the CAUTIONS switch off still runs its procedure and asks for the restart", () => {
  const rc = load({ active: () => true, hazards: () => hazards(0, 0) }).create(makeCtx({}, false));
  rc.apply({ level: 4, cause: "RED FLAG", phase: "stopping" });
  assert.equal(rc.info().level, 4);
  run(rc, 5);
  assert.equal(rc.info().phase, "stopping");
  run(rc, 4);
  assert.equal(rc.info().phase, "held", "the field has stopped; the flag holds");
  run(rc, 7);
  assert.equal(rc.takeRestart(), true, "exactly one restart request at the end of the procedure");
  assert.equal(rc.info().level, 0);
  assert.equal(rc.info().enabled, false, "the switch stayed off throughout");
});

test("Time Trial and qualifying never raise a caution from the player's own debris", () => {
  // Six pieces on the surface is a VSC in a race; alone on track it only
  // slowed the lap (cautionV) with no CAUTIONS row to turn off.
  for (const over of [{ session: "quali" }, { timeTrial: true }]) {
    const rc = load({ active: () => true, hazards: () => hazards(6, 2) }).create(makeCtx(over));
    run(rc, 2);
    assert.equal(rc.info().level, 0, JSON.stringify(over));
  }
  // The same hazards in a race still raise the VSC (the gate is not vacuous).
  const race = load({ active: () => true, hazards: () => hazards(6, 2) }).create(makeCtx({ session: "race", timeTrial: false }));
  run(race, 2);
  assert.equal(race.info().level, 2);
});

test("a caution flying when a session turns into a lone lap is dropped", () => {
  const ctx = makeCtx({ session: "race", timeTrial: false });
  const rc = load({ active: () => true, hazards: () => hazards(6, 2) }).create(ctx);
  run(rc, 1);
  assert.equal(rc.info().level, 2);
  ctx.session = "quali";
  run(rc, 1);
  assert.equal(rc.info().level, 0);
});

test("scQueueFrac and holdCap read the per-tick snapshot, so cars[] order cannot change the verdict", () => {
  const R = load({ active: () => false });
  const total = 5000;
  // `ahead` has already been moved this tick (live prog 1.3 m past its snapshot);
  // `me` has not. The verdict must use the snapshot whichever one comes first.
  const mk = () => ({
    me: { prog: 100, speed: 50, _snapProg: 100, _snapSpeed: 50 },
    ahead: { prog: 138.8, speed: 52, _snapProg: 137.5, _snapSpeed: 50 },
  });
  const vTop = 80;
  const frac = (order) => { const w = mk(); return R.scQueueFrac(w.me, order.map((k) => w[k]), total, null, vTop); };
  assert.equal(frac(["me", "ahead"]), frac(["ahead", "me"]));
  // SC_* stay module-local on RaceControl; pin the documented pace thresholds here.
  const SC_PACE = 0.45, SC_CATCH = 0.6, SC_QUEUE_GAP = 1.0;
  const w = mk();
  const live = ((w.ahead.prog - w.me.prog) % total) / (SC_PACE * vTop);
  const snap = ((w.ahead._snapProg - w.me.prog) % total) / (SC_PACE * vTop);
  const t = (g) => SC_PACE + (SC_CATCH - SC_PACE) * Math.min(1, Math.max(0, g - SC_QUEUE_GAP));
  assert.equal(R.scQueueFrac(w.me, [w.me, w.ahead], total, null, vTop), t(snap));
  assert.notEqual(t(snap), t(live), "the fixture must distinguish snapshot from live");
  // The leader pick (leader out of the queue) rides the snapshot too.
  const out = { prog: 900, retired: true, _snapProg: 900 };
  const a = { prog: 300, _snapProg: 290 }, b = { prog: 295, _snapProg: 295 };
  const me = { prog: 10, _snapProg: 10 };
  assert.equal(R.scQueueFrac(me, [a, b, me, out], total, out, vTop), R.scQueueFrac(me, [b, a, me, out], total, out, vTop));
  // holdCap: the ceiling is the snapshot speed, and the gap uses the snapshot prog.
  // Live gap 13.3 m would read "nobody to hold behind"; the snapshot gap 10 m holds at 50.
  const h = { me: { prog: 100, speed: 50, _snapProg: 100 }, ahead: { prog: 113.3, speed: 52, _snapProg: 110, _snapSpeed: 50 } };
  assert.equal(R.holdCap(h.me, [h.ahead, h.me], null), 50);
});

test("settleLineStep with no or one entry never sorts, and the comparator is not rebuilt per call", () => {
  const R = load({ active: () => false });
  R.settleLineStep();   // empty: must not throw
  const src = readFileSync(join(ROOT, "js/race/race-control.js"), "utf8");
  const body = src.slice(src.indexOf("function settleLineStep"), src.indexOf("function endLineStep"));
  assert.ok(!/=>/.test(body), "settleLineStep must not allocate an arrow comparator per call");
});

test("SOLO: a finished player waits for the AI still running, bounded by the post-finish cap", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  // POST_FINISH_CAP stays module-local; pin the documented seconds here.
  const POST_FINISH_CAP = 75;
  const you = { human: true, finished: true, retired: false, finishT: 100 };
  const ai = { human: false, finished: false, retired: false };
  const solo = { solo: true, since: -1 };
  assert.equal(finishDelay([you, ai], 101, 3, 0, solo), 0, "an AI still on track: keep counting, no 2.2 s countdown");
  assert.equal(solo.since, 101, "the wait is timed from the first tick the player was done");
  assert.equal(finishDelay([you, ai], 101 + (POST_FINISH_CAP - 1), 3, 0, solo), 0, "still inside the cap");
  assert.equal(finishDelay([you, ai], 101 + POST_FINISH_CAP, 3, 0, solo), 0.1, "the cap ends it: endRace classifies the runners by progress");
  assert.equal(finishDelay([you, { ...ai, finished: true, finishT: 110 }], 111, 3, 0, { solo: true, since: -1 }), 2.2,
    "the whole field home: today's 2.2 s");
  assert.equal(finishDelay([you, { ...ai, retired: true }], 101, 3, 0, { solo: true, since: -1 }), 2.2, "a retired AI is not waited for");
  assert.equal(finishDelay([you, ai], 101, 3), 2.2, "no options (net, TT, quali, harnesses): today's behaviour");
  assert.equal(finishDelay([you, ai], 101, 3, 0, { solo: false, since: -1 }), 2.2, "net keeps the host rules");
});

test("SOLO: the wait clock restarts when the player is no longer done (a new race, a red-flag restart)", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const solo = { solo: true, since: 50 };
  finishDelay([{ human: true, finished: false, retired: false }, { human: false, finished: false, retired: false }], 10, 3, 0, solo);
  assert.equal(solo.since, -1);
});

test("SOLO: a retired player keeps the race running until the field finishes or the cap", () => {
  const { finishDelay } = load({ active: () => false, hazards: () => hazards(0, 0) });
  const out = { human: true, finished: false, retired: true };
  const ai = { human: false, finished: false, retired: false };
  const solo = { solo: true, since: -1 };
  assert.equal(finishDelay([out, ai], 40, 3, 0, solo), 0, "the DNF no longer ends the race for everyone");
  assert.equal(finishDelay([out, ai], 40 + 75, 3, 0, solo), 0.1, "…until the cap forces the short run");
  assert.equal(finishDelay([out, { ...ai, finished: true, finishT: 90 }], 91, 3, 0, { solo: true, since: -1 }), 2.2,
    "the field home: today's 2.2 s");
  assert.equal(finishDelay([out, { ...ai, retired: true }], 40, 3, 0, { solo: true, since: -1 }), 2.2, "nobody left: no wait");
  assert.equal(finishDelay([out, ai], 40, 3), 2.2, "net / harnesses (no post bag) keep the 2.2 s");
});

test("classify(): a flagged finisher below 90 % of the winner's laps stays in the order, ahead of slower unclassified cars", () => {
  const RC = load(null);
  const mk = (id, lap, prog, o = {}) => Object.assign({ id, lap, prog }, o);
  const win = mk("W", 11, 11000, { finished: true });
  const nc = mk("NC", 8, 8000, { finished: true });      // 7 done of 10: below the floor of 9
  const nc2 = mk("NC2", 8, 7500, { finished: true });
  const run = mk("R", 4, 4000);
  const out = mk("O", 3, 3000, { retired: true });
  const cars = [win, nc, nc2, run, out];
  const order = RC.classify(cars, [win, nc, nc2], [run], [out]);
  assert.equal(order.length, cars.length, "no car vanishes from the classification");
  assert.equal(order[0], win);
  assert.equal(nc.classified, false);
  assert.deepEqual(order.map((c) => c.id), ["W", "NC", "NC2", "R", "O"],
    "unclassified follow by laps (flagged finishers first), then distance");
});

test("classify(): a retirement earns no future crossing ahead of the winner", () => {
  const RC = load(null);
  const winner = { id: "winner", lap: 11, prog: 10000, finished: true };
  const retired = { id: "retired", lap: 11, prog: 10500, retired: true };
  const runner = { id: "runner", lap: 10, prog: 9900 };
  const order = RC.classify([winner, retired, runner], [winner], [runner], [retired]);
  assert.deepEqual(Array.from(order, (c) => c.id), ["winner", "runner", "retired"]);
  assert.equal(retired.classified, true, "retiring after ten laps still meets the distance cutoff");
});

test("classify(): on equal laps a flag-taker ranks above a retiree (RW9)", () => {
  const RC = load(null);
  const mk = (id, lap, o = {}) => Object.assign({ id, lap, prog: lap * 1000 }, o);
  const A = mk("A", 11, { finished: true }), D = mk("D", 10, { finished: true });
  const B = mk("B", 10, { finished: true, prog: 9000 });
  const R = mk("R", 11, { retired: true }), C = mk("C", 10, { retired: true, prog: 9500 });
  const order = RC.classify([A, R, D, C, B], [A, D, B], [], [R, C]);
  assert.deepEqual(Array.from(order, (c) => c.id), ["A", "R", "D", "B", "C"], "B (flag-taker) now ahead of retiree C on the same laps");
});

test("classify(): among the unclassified, a lapped flag-taker ranks ahead of a retiree on equal laps (#10995 G228)", () => {
  const RC = load(null);
  const mk = (id, lap, o = {}) => Object.assign({ id, lap, prog: lap * 1000 }, o);
  // Winner completes 19; the cut is 17. L (flag-taker) and R (retired, more distance) sit at lapsAt 10, both NC.
  const W = mk("W", 20, { finished: true });
  const L = mk("L", 10, { finished: true, prog: 9000 });
  const R = mk("R", 10, { retired: true, prog: 9900 });
  const S = mk("S", 9, { retired: true, prog: 8900 });
  const order = RC.classify([W, R, L, S], [W, L], [], [R, S]);
  assert.equal(L.classified, false);
  assert.equal(R.classified, false);
  assert.deepEqual(Array.from(order, (c) => c.id), ["W", "L", "R", "S"], "the flag-taker L stays ahead of retiree R despite R's distance");
});

test("shortRun(): a car disqualified while still running is not the leader (#10995 G229)", () => {
  const RC = load(null);
  const dsq = { id: "dsq", lap: 15, prog: 14500, dsq: "technical" };
  const lead = { id: "lead", lap: 11, prog: 10500 }, back = { id: "back", lap: 9, prog: 8500 };
  assert.deepEqual({ ...RC.shortRun([dsq, lead, back], 20) }, { laps: 10, of: 20 }, "the running DSQ car's 14 laps do not count");
});

test("all-DNF classification uses the retired leader's completed distance, excluding DSQ references", () => {
  const RC = load(null);
  const make = (id, lap, extra = {}) => ({ id, lap, prog: (lap - 1) * 1000 + 100, retired: true, ...extra });
  const lead = make("lead", 11), near = make("near", 10), early = make("early", 9);
  const dsq = make("dsq", 51, { dsq: "compound" });
  const cars = [early, dsq, near, lead];
  const order = RC.classify(cars, [], [], [dsq, lead, near, early]);
  assert.deepEqual(order.map((c) => c.id), ["lead", "near", "early"]);
  assert.equal(lead.classified, true, "10 completed laps is the reference");
  assert.equal(near.classified, true, "9 completed laps meets the 90% cutoff");
  assert.equal(early.classified, false, "8 completed laps is below the cutoff");
  assert.equal(dsq.classified, false, "DSQ cannot raise the reference or earn points");
  assert.deepEqual({ ...RC.shortRun([lead, near, early], 20) }, { laps: 10, of: 20 });
  assert.deepEqual({ ...RC.shortRun(cars, 20) }, { laps: 10, of: 20 }, "DSQ cannot inflate the shortened-race points column");
  assert.deepEqual({ ...RC.shortRun([dsq], 20) }, { laps: 0, of: 20 }, "an entirely disqualified field has no eligible distance");
});

test("all-DNF short runs retain zero-lap and finished-retired semantics", () => {
  const RC = load(null);
  for (const lap of [0, 1]) {
    const car = { lap, prog: 0, retired: true, finished: false };
    assert.deepEqual({ ...RC.shortRun([car], 20) }, { laps: 0, of: 20 });
    assert.equal(RC.classify([car], [], [], [car])[0], car);
    assert.equal(car.classified, false, "a retirement before completing any lap remains NC");
  }
  const car = { lap: 11, prog: 10100, retired: true, finished: true };
  assert.deepEqual({ ...RC.shortRun([car], 20) }, { laps: 10, of: 20 }, "a retired finished marker is not a chequered finisher");
  RC.classify([car], [], [], [car]);
  assert.equal(car.classified, true);
  assert.deepEqual({ ...RC.shortRun([], 20) }, { laps: 0, of: 20 });
  assert.equal(RC.shortRun([car], 0), null);
});

test("classify(): shortened season — no chequered flag, a seven-lap runner is not classified", () => {
  const RC = load(null);
  const leader = { id: "L", lap: 9, prog: 9000 };
  const runner7 = { id: "R7", lap: 7, prog: 7000 };
  const retired7 = { id: "X7", lap: 7, prog: 6900, retired: true };
  const cars = [leader, runner7, retired7];
  assert.equal(RC.flagOut(cars), false);
  const order = RC.classify(cars, [], [leader, runner7], [retired7]);
  assert.equal(runner7.classified, false, "no projected crossing without the flag");
  assert.equal(retired7.classified, false, "seven completed laps miss the 90% floor");
  assert.deepEqual(order.filter((c) => c.classified).map((c) => c.id), ["L"]);
  assert.deepEqual({ ...RC.shortRun(cars, 12) }, { laps: 8, of: 12 });
  // #14995: with nobody past the flag, laps-at follows progress, not a pending crossing.
  const L = 1000;
  const leadRoad = { id: "L2", lap: 5, s: 60, prog: 4 * L + 60 };
  const nearRoad = { id: "N", lap: 4, s: L - 75, prog: 4 * L - 75 };
  const lappedProg = leadRoad.prog - 1.2 * L;
  const lappedRoad = { id: "D", lap: 3, s: lappedProg - 2 * L, prog: lappedProg };
  const road = [leadRoad, nearRoad, lappedRoad];
  const roadOrder = RC.classify(road, [], [leadRoad, nearRoad, lappedRoad], []);
  assert.equal(nearRoad.classified, true, "75 m behind is not a lap down under the progress rule");
  assert.equal(lappedRoad.classified, false, "1.2 laps by progress stays below the 90 % floor");
  assert.deepEqual(roadOrder.map((c) => c.id), ["L2", "N", "D"]);
});

test("classify(): shortened season — with the flag, an eight-lap runner still qualifies behind the leader", () => {
  const RC = load(null);
  const leader = { id: "L", lap: 9, prog: 9000, finished: true, finishT: 100 };
  const runner8 = { id: "R8", lap: 8, prog: 7990 };
  const cars = [leader, runner8];
  RC.classify(cars, [leader], [runner8], []);
  assert.equal(runner8.classified, true, "pending crossing counts once the chequered is out");
  const order = RC.classify(cars, [leader], [runner8], []).filter((c) => c.classified);
  assert.deepEqual(order.map((c) => c.id), ["L", "R8"], "P2 slot for the eight-lap runner");
});

test("classify(): flag-taker later disqualified still leaves the chequered out for running cars", () => {
  const RC = load(null);
  const leader = { id: "L", lap: 9, prog: 9000, finished: true, finishT: 50 };
  const dsq = { id: "D", lap: 9, prog: 9100, finished: true, finishT: 40, dsq: "stewards" };
  const runner8 = { id: "R8", lap: 8, prog: 8000 };
  const cars = [leader, dsq, runner8];
  RC.classify(cars, [leader, dsq], [runner8], []);
  assert.equal(dsq.classified, false);
  assert.equal(runner8.classified, true, "a genuine flag-taker keeps the projection gate open");
  assert.ok(RC.flagOut(cars));
});

test("#10304 L2: a DSQ'd sole flag-taker does not make the 90 % cut a lap lenient", () => {
  const RC = load(null);
  const L = 10;   // laps; the flag-taker is ON lap L + 1
  const lapLen = 1000;
  const dsq = { id: "D", lap: L + 1, s: 100, prog: L * lapLen + 100, finished: true, finishT: 40, dsq: "stewards" };
  const lead = { id: "R1", lap: L, s: 900, prog: (L - 1) * lapLen + 900 };             // completes L at its flag
  const short = { id: "RS", lap: Math.ceil(0.9 * L) - 1, s: 800, prog: (Math.ceil(0.9 * L) - 2) * lapLen + 800 };   // completes ceil(0.9 L) - 1 = 8
  const cars = [dsq, lead, short];
  assert.ok(RC.flagOut(cars), "the DSQ'd flag-taker still leaves the chequered out");
  RC.classify(cars, [], [lead, short], []);
  assert.equal(lead.classified, true);
  assert.equal(short.classified, false, "8 of 10 laps is below 90 %");
  assert.equal(dsq.classified, false);
});

test("classify(): a lapped finisher cannot lower the running winner's 90 % cutoff after a DSQ", () => {
  const RC = load(null);
  const dsq = { lap: 11, finished: true, dsq: "one dry compound" };
  const winner = { lap: 10 }; // SKIP TO RESULTS before this car reaches its flag
  const boundary = { lap: 10, finished: true }; // nine completed
  const short = { lap: 9, finished: true };     // eight completed
  const order = RC.classify([dsq, winner, boundary, short], [boundary, short], [winner], []);
  assert.equal(order[0], winner);
  assert.equal(boundary.classified, true);
  assert.equal(short.classified, false, "eight of the winner’s ten laps must not score");
});

test("classify(): zero-distance short run keeps the shortened scale at 0 of scheduled laps", () => {
  const RC = load(null);
  const a = { id: "A", lap: 0, prog: 0 };
  const b = { id: "B", lap: 1, prog: 0, retired: true };
  const cars = [a, b];
  assert.deepEqual({ ...RC.shortRun(cars, 12) }, { laps: 0, of: 12 });
  assert.equal(RC.flagOut(cars), false);
  RC.classify(cars, [], [a], [b]);
  assert.equal(a.classified, true, "winDone 0 keeps the sole runner classified until someone retires");
  assert.equal(b.classified, false);
});

test("all-DNF fallback leaves flagged and no-flag running references unchanged", () => {
  const RC = load(null);
  const winner = { lap: 11, prog: 10000, finished: true };
  const near = { lap: 10, prog: 9100, retired: true };
  const early = { lap: 9, prog: 8100, retired: true };
  RC.classify([winner, near, early], [winner], [], [near, early]);
  assert.equal(near.classified, true); assert.equal(early.classified, false);
  assert.equal(RC.shortRun([winner, near], 20), null, "a genuine finisher makes a full race");
  const runner = { lap: 6, prog: 5100 };
  const fartherRetiree = { lap: 11, prog: 10100, retired: true };
  RC.classify([runner, fartherRetiree], [], [runner], [fartherRetiree]);
  assert.equal(runner.classified, true); assert.equal(fartherRetiree.classified, true);
  assert.deepEqual({ ...RC.shortRun([runner, fartherRetiree], 20) }, { laps: 5, of: 20 }, "live reference remains authoritative until everyone retires");
});

test("a race that reached the flag is complete however few laps were green: full points by design (#15212)", () => {
  const RC = load(null);
  const field = [{ lap: 4, prog: 4000, finished: true, greenLaps: 0 }, { lap: 3, prog: 3900, greenLaps: 0 }];
  assert.equal(RC.shortRun(field, 3), null, "flagged behind the safety car: SeasonCal.payTable pays the full table on null");
  field[0].finished = false;
  assert.deepEqual({ ...RC.shortRun(field, 3) }, { laps: 3, greenLaps: 0, of: 3 }, "the same race cut short is judged on its green laps");
});

test("replay flag snapshots bypass live hazards and red restarts, and normal apply/reset release ownership", () => {
  let queries = 0;
  const RC = load({ active: () => true, hazards: () => { queries++; return hazards(20, 20); } });
  const G = makeCtx(), rc = RC.create(G);
  rc.apply({ level: 4, cause: "RECORDED RED", sinceT: 99, phase: "held", replay: true });
  G.state = "count"; run(rc, 10);
  assert.equal(rc.info().level, 4, "a recorded flag keeps ownership through starting lights");
  G.state = "race"; run(rc, 180);
  assert.equal(rc.info().level, 4); assert.equal(rc.info().sinceT, 99);
  assert.equal(rc.takeRestart(), false); assert.equal(queries, 0);
  rc.apply({ level: 0, replay: true }); run(rc, 1);
  assert.equal(rc.info().level, 0, "recorded green also excludes live hazards"); assert.equal(queries, 0);
  rc.apply({ level: 4, cause: "LIVE RED" }); run(rc, 15);
  assert.equal(rc.takeRestart(), true, "ordinary apply retains the live red procedure");
  rc.reset(); rc.apply({ level: 0, replay: true });
  G.state = "menu"; rc.update(1 / 60); G.state = "race";
  run(rc, 1);
  assert.ok(queries > 0, "leaving even a green replay releases its authority for the next race");
});

test("manual settlement shares the corrected-time opportunity, even after an ordinary wait was armed", () => {
  const R = load(), player = { human: true, finished: true, finishT: 100, penalty: 0 };
  const rival = { finished: false }, cars = [player, rival], post = { solo: true, since: -1 };
  R.finishDelay(cars, 100, 3, 0, post);
  assert.equal(post.since, 100);
  player.penalty = 10;
  assert.equal(R.finishPending(cars, 101, 3, 0), true);
  assert.equal(R.finishDelay(cars, 101, 3, 0, post), 0);
  assert.equal(R.finishPending(cars, 110, 3, 0), false);
  rival.finished = true;
  assert.equal(R.finishPending(cars, 103, 3, 0), false, "actual rival finish permits immediate settlement");
});

test("scQueueFrac's per-step ring (#3109 row 12) answers exactly what the plain field scan answers", () => {
  const R = load({ active: () => false });
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const total = 5793.4, vTop = 83.3;
  for (let trial = 0; trial < 300; trial++) {
    const n = 2 + Math.floor(rnd() * 22);
    const laps = Math.floor(rnd() * 60);
    const cars = [];
    for (let i = 0; i < n; i++) {
      // Bunched queues, wrap-straddling cars, exact ties and a lapped tail: the walk's edge cases.
      const p = laps * total + (rnd() < 0.2 ? total - rnd() * 3 : rnd() < 0.2 ? rnd() * 3 : rnd() * total);
      cars.push({ prog: p, _snapProg: rnd() < 0.15 && i ? cars[i - 1]._snapProg : p, retired: rnd() < 0.05, finished: rnd() < 0.05, lane: rnd() < 0.1 });
    }
    const skip = (o) => o.lane;
    for (const c of cars) if (rnd() < 0.5) c.prog += rnd() * 2;   // moved this tick: live prog off its snapshot
    const plain = cars.map((c) => R.scQueueFrac(c, cars, total, cars[0], vTop, skip));
    R.beginLineStep(cars);   // arms the ring for this `cars`
    const ringed = cars.map((c) => R.scQueueFrac(c, cars, total, cars[0], vTop, skip));
    assert.deepEqual(ringed, plain, `trial ${trial}`);
    // A car that pits or finishes MID-step is still read live through the ring.
    cars[n - 1].lane = !cars[n - 1].lane;
    const flipped = cars.map((c) => R.scQueueFrac(c, cars, total, cars[0], vTop, skip));
    R.beginLineStep(null);   // disarm: the plain scan again
    assert.deepEqual(flipped, cars.map((c) => R.scQueueFrac(c, cars, total, cars[0], vTop, skip)), `trial ${trial} live out()`);
  }
});

test("holdCap reads c.rank's slot and falls back to indexOf when the slot is not c", () => {
  const R = load({ active: () => false });
  const a = { prog: 110, _snapProg: 110, _snapSpeed: 40, rank: 1 }, me = { prog: 100, _snapProg: 100, rank: 2 };
  assert.equal(R.holdCap(me, [a, me], null), 40);
  me.rank = 1;   // stale rank (a finisher's slot): the scan still finds it
  assert.equal(R.holdCap(me, [a, me], null), 40);
});

// This pilot keeps create(G) public; the machine gets only these capabilities.
const CONTROL_SRC = readFileSync(join(ROOT, "js/race/race-control.js"), "utf8");
const MACHINE = fnSource(CONTROL_SRC, "function createControl(port)");
const MACHINE_GLOBALS = ["Log", "blank", "blankState", "copyState", "logFlag", "LEVEL", "isNeutral", "isSC", "isRed", "LABEL", "SC_MAX", "YELLOW_MAX", "CAP_REARM_HOLD",
  "RED_STOP", "RED_HOLD", "QUERY_EVERY", "DebrisWorld", "RED_MIN", "SC_MIN", "VSC_MIN", "YELLOW_MIN",
  "MIN_HOLD", "SC_HOLD", "Storm", "TyreModel", "Number", "Math", "Array", "Object",
  // The stopped-car source (W34) leaves the machine only the empty debris picture.
  "NO_HAZARDS", "resolveHazards",
  // The green-lap flag the machine publishes for lineTransition (#10446 F5): SimState's raceControl part owns the lets.
  "neutralNow", "neutralSeq", "noteLevel",
  // The record countback() reads (#16706): reset() only empties it.
  "lineTimes", "backLaps",
  // SC restart skill (#13593): flags live on scLive; queue/hold read them with the cars game.js already passes.
  "scLive", "clearScLive", "restartU", "UNLAP_AFTER_S"];
function freeNames(source) {
  const ast = espree.parse(source, { ecmaVersion: 2022, range: true });
  return [...new Set(eslintScope.analyze(ast, { ecmaVersion: 2022 }).globalScope.through.map((r) => r.identifier.name))];
}

test("the private caution machine cannot reach G or unrelated ambient capabilities", () => {
  const allowed = new Set(MACHINE_GLOBALS);
  const rejected = (source) => freeNames(source).filter((name) => !allowed.has(name));
  assert.deepEqual(rejected(MACHINE), []);
  assert.deepEqual(rejected(MACHINE.replace("let st = blankState();", "G.state = 'menu'; let st = blankState();")), ["G"]);
  assert.deepEqual(rejected(MACHINE.replace("let st = blankState();", "window.G.player.retired = true; let st = blankState();")), ["window"]);
});

test("the compatibility adapter exposes frozen live scalars and retains effect receivers", () => {
  const G = makeCtx({ ranked: [{ lap: 1 }], raceT: 2, state: "race" });
  const originalStore = G.store;
  const port = vm.runInNewContext(fnSource(CONTROL_SRC, "function create(G)") + ";create(G)", { G, createControl: (p) => p, scLive: { note: "line" } },
    { filename: absSrc("js/race/race-control.js") });
  assert.ok(Object.isFrozen(port));
  assert.throws(() => { port.state = "menu"; }, TypeError);
  for (const key of ["ranked", "player", "cars", "netPlay", "store"]) assert.equal(key in port, false, key);
  G.ranked = [{ lap: 2.5 }]; G.raceT = 7; G.state = "count";
  assert.equal(port.leaderLap, 2.5); assert.equal(port.raceT, 7); assert.equal(port.state, "count");
  G.ranked = []; assert.equal(port.leaderLap, null);
  G.ranked = [{}]; assert.equal(port.leaderLap, undefined);
  G.netPlay = { active() { assert.equal(this, G.netPlay); return true; },
    ownsRaceControl() { assert.equal(this, G.netPlay); return false; },
    reportCaution(d) { assert.equal(this, G.netPlay); this.payload = d; } };
  assert.equal(port.networkActive(), true); assert.equal(port.ownsRaceControl(), false);
  const payload = { level: 2 }; port.reportCaution(payload); assert.equal(G.netPlay.payload, payload);
  assert.equal(port.announce("wet", 3, "warning"), false, "absence must not consume the notification");
  G.announce = function () { assert.equal(this, G); return false; };
  assert.equal(port.announce("wet", 3, "warning"), false);
  G.announce = function () { assert.equal(this, G); return true; };
  assert.equal(port.announce("wet", 3, "warning"), true);
  G.trackWetness = function () { assert.equal(this, G); return 0.7; };
  assert.equal(port.wetness(), 0.7);
  G.store = { get() { throw Error("replacement store must not be used"); }, set() { throw Error("replacement store must not be used"); } };
  port.writeCaution(false); assert.equal(originalStore._saved.get("caution"), false);
  assert.equal(port.readCaution(), false);
});

test("guest low-grip retry and local reset precede authority gating through the adapter", () => {
  const events = [];
  const G = makeCtx({ raceWeather: { wet: true },
    netPlay: { active: () => true, ownsRaceControl: () => { events.push("authority"); return false; }, reportCaution() {} } });
  const rc = load({ active() { throw Error("guest queried hazards"); } }, { TyreModel: { treadFor: () => 1 } }).create(G);
  rc.update(1 / 60); // no banner yet; must retry after the service appears
  G.announce = () => { events.push("rejected"); return false; };
  events.length = 0; rc.update(1 / 60); assert.deepEqual(events, ["rejected", "authority"]);
  G.announce = () => { events.push("accepted"); return true; };
  events.length = 0; rc.update(1 / 60); assert.deepEqual(events, ["accepted", "authority"]);
  events.length = 0; rc.update(1 / 60); assert.deepEqual(events, ["authority"]);
  rc.apply({ level: 3 }); G.state = "menu"; events.length = 0;
  rc.update(1 / 60); assert.equal(rc.level, 0); assert.deepEqual(events, []);
  G.state = "race"; rc.update(1 / 60); assert.deepEqual(events, ["accepted", "authority"], "new race notifies locally again");
});

test("the actual private machine checks against its port and rejects authority expansion", (t) => {
  const compiler = findTsc();
  assert.ok(compiler, "the repository TypeScript compiler is required for this boundary");
  const base = join(ROOT, "artifacts", "race-control-types"); mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "check-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Check the REAL factory body. Legacy collaborators stay declared separately;
  // noImplicitAny/strictNullChecks remain off for its existing untyped internals.
  const helpers = ["function blank()", "function blankState()", "function copyState(v)", "function logFlag(prev, next)", "function hash32(str)", "function restartU(seed)", "function clearScLive()"].map((decl) => fnSource(CONTROL_SRC, decl)).join("\n");
  const constants = ["LEVEL", "LABEL", "SC_MAX", "YELLOW_MAX", "CAP_REARM_HOLD", "RED_STOP", "RED_HOLD", "QUERY_EVERY", "RED_MIN", "SC_MIN", "VSC_MIN", "YELLOW_MIN", "MIN_HOLD", "SC_HOLD",
    "NO_HAZARDS", "neutralNow", "lineTimes", "SC_PACE", "RESTART_LO", "scLive"];
  const ast = espree.parse(CONTROL_SRC, { ecmaVersion: 2022, range: true });
  const body = ast.body[0].declarations[0].init.callee.body.body;
  const declarations = body.filter((n) => n.type === "VariableDeclaration" && n.declarations.some((d) => constants.includes(d.id.name)))
    .map((n) => CONTROL_SRC.slice(...n.range)).join("\n") + "\n" +
    // The level predicates (#7930 m5) are one-liners: read them by AST, not by closing column.
    body.filter((n) => n.type === "FunctionDeclaration" && ["isNeutral", "isSC", "isRed", "resolveHazards", "noteLevel"].includes(n.id.name))
      .map((n) => CONTROL_SRC.slice(...n.range)).join("\n");
  writeFileSync(join(dir, "legacy.d.ts"), `declare const Log: { info(scope: string, message: string): void };
    declare const DebrisWorld: { active(): boolean; hazards(): { total: number; redTotal?: number; sectors: number[]; worst: { count: number; sector: number; frac: number } } };
    declare const Storm: { is(weather: unknown): boolean; SC_START_S: number; SC_ROLL_S: number };
    declare const TyreModel: { treadFor(weather: unknown, wetness?: number): number };`);
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true,
    strict: false, target: "ES2022", types: [], skipLibCheck: true }, files: ["machine.js", "legacy.d.ts",
    join(ROOT, "types/game-ctx.d.ts"), join(ROOT, "types/race-control-port.d.ts")] }));
  const check = (extra) => {
    writeFileSync(join(dir, "machine.js"), declarations + "\n" + helpers + "\n/** @param {RaceControlPort} port */\n" +
      MACHINE.replace("let st = blankState();", extra + " let st = blankState();"));
    return spawnSync(compiler.cmd, [...compiler.args, "-p", join(dir, "tsconfig.json")], { encoding: "utf8" });
  };
  const valid = check(""); assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  const invalid = check("port.player.retired = true; port.state = 'menu'; port.ownsRaceControl = () => true;");
  assert.notEqual(invalid.status, 0);
  const codes = [...invalid.stdout.matchAll(/error TS(\d+):/g)].map((m) => +m[1]);
  assert.deepEqual(codes, [2339, 2540, 2540], "unknown capability, readonly state and readonly command must each be rejected");
});

// ── W34: a car stopped on the road is a hazard with DEBRIS at its default ─────
// CAUTIONS ON did nothing in a default-settings race: the only hazard source was
// DebrisWorld, inactive unless DEBRIS is on, so four AI retirements stayed GREEN.
// These drive the REAL create(G) adapter (stoppedOnRoad's geometry included)
// with a Tracks stub whose road is 6 m half-width and a pit lane past x = 8.
const SETTINGS_SRC = readFileSync(join(ROOT, "js/data/settings-defaults.js"), "utf8");
const TRACKS_STUB = {
  sample: (_t, _s, out) => { out.hw = 6; return out; },
  inPitLane: (_t, _s, x) => Math.abs(x) > 8,
};
// The real lazy module, evaluated beside the stub Tracks it reads.
function stoppedCars(tracks = TRACKS_STUB) {
  const ctx = vm.createContext({ Math, Number, Map, Set, Tracks: tracks });
  // SportingRegs.inPit is the in-pits predicate scan() skips on (#11946 B1); it loads before game.js.
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/stopped-cars.js"), "utf8"), ctx, { filename: absSrc("js/race/stopped-cars.js") });
  return vm.runInContext("StoppedCars", ctx);
}
function stopRace(cars, tracks = TRACKS_STUB) {
  const debrisOff = { active: () => false, hazards() { throw Error("debris is off: no query"); } };
  const G = makeCtx({ cars, track: { total: 3000, def: { sectors: [0.3, 0.7] } } });
  return { G, rc: load(debrisOff, { Tracks: tracks, StoppedCars: stoppedCars(tracks) }).create(G) };
}
const runner = (num, s) => ({ num, s, x: 0, speed: 60, finished: false, retired: false });

test("default settings ship DEBRIS off, so the stopped-car source must not depend on it", () => {
  const ctx = vm.createContext({ Object });
  const D = vm.runInContext(SETTINGS_SRC + "\n;SettingsDefaults", ctx, { filename: absSrc("js/data/settings-defaults.js") });
  assert.equal(D.get("debris"), "0");
});

test("StoppedCars: a career driver sharing a rival's number has an independent grid and stop timer", () => {
  const scan = stoppedCars().create(), track = { total: 3000 };
  const cars = [runner(44, 2940), runner(44, 2950)];
  for (const c of cars) c.speed = 0;
  const tick = seconds => {
    let picture = null;
    for (let i = 0; i < seconds * 4; i++) picture = scan.picture(cars, track, 0.25);
    return picture;
  };
  assert.equal(tick(4), null, "neither car left its grid slot");
  cars[0].s = 1500;
  assert.equal(tick(2), null, "the stationary rival contributes no dwell time");
  cars.reverse();
  const yellow = tick(1);
  assert.equal(yellow.n, 1);
  assert.equal(yellow.sector, 1);
  assert.equal(tick(11).level, 1);
  assert.equal(tick(1).level, 2);
  cars[1].speed = 20;
  assert.equal(tick(1), null, "the other car never moved");
});

test("StoppedCars: fresh snapshots with duplicate numbers keep separate timers by seat", () => {
  const scan = stoppedCars().create(), track = { total: 3000 };
  const snapshot = s => [s, 2500].map((at, i) => ({ ...runner(44, at), speed: 0, driverId: "custom:" + i }));
  scan.picture(snapshot(100), track, 0);
  assert.equal(scan.picture(snapshot(105), track, 2), null);
  const yellow = scan.picture(snapshot(105).reverse(), track, 1);
  assert.equal(yellow.n, 1);
  assert.equal(yellow.sector, 0);
});

test("StoppedCars: creeping across s=0 is not a move; a real 3 m move is (#10720 R4)", () => {
  const track = { total: 3000, def: { sectors: [0.3, 0.7] } };
  // 4 s at speed 0; s moves from s0 to s1 after the first frame. Returns the last non-null picture.
  const steps = (pic, car, s0, s1) => {
    let out = null;
    for (let i = 0; i < 240; i++) { car.s = i ? s1 : s0; out = pic.picture([car], track, 1 / 60) || out; }
    return out;
  };
  const crept = { num: 7, s: 0, x: 0, speed: 0, finished: false, retired: false };
  assert.equal(steps(stoppedCars().create(), crept, 2999.5, 0.5), null,
    "1 m across the line, stopped 4 s: no hazard");
  const car = { num: 8, s: 0, x: 0, speed: 0, finished: false, retired: false };
  const pic = steps(stoppedCars().create(), car, 100, 103);
  assert.equal(pic && pic.level, 1, "a car that moved 3 m then stopped 3 s raises a yellow");
});

// #11264 A4: the pit-lane skip runs before Tracks.sample, and picture() keeps its stopped-car verdicts
// (yellow, VSC, timer dropped once the car leaves) with the reused Set and in-place Map delete.
test("StoppedCars: a pit-lane car never reaches Tracks.sample; picture() behaviour is unchanged", () => {
  const sampled = [];
  const spy = { sample: (t, s, out) => { sampled.push(s); return TRACKS_STUB.sample(t, s, out); }, inPitLane: TRACKS_STUB.inPitLane };
  const track = { total: 3000, def: { sectors: [0.3, 0.7] } };
  const lane = [
    { num: 1, s: 500, x: 0, speed: 0, pitState: "box", retired: true },   // SportingRegs.inPit: in the box, off the lane polygon (#11946 B1)
    { num: 2, s: 600, x: 0, speed: 0, inPitLane: true, retired: true },
    { num: 3, s: 700, x: 9, speed: 0, retired: true },   // past x = 8: Tracks.inPitLane
  ];
  const road = { num: 4, s: 1500, x: 0, speed: 0, retired: true };
  const pic = stoppedCars(spy).create();
  const at = (secs) => { let p = null; for (let i = 0; i < secs * 4; i++) p = pic.picture([...lane, road], track, 0.25); return p; };
  assert.equal(at(1), null, "under STOP_DWELL: nothing");
  assert.deepEqual([...new Set(sampled)], [1500], "only the road car is sampled; the three pit-lane cars skip first");
  const y = at(3);
  assert.equal(y.level, 1); assert.equal(y.cause, "YELLOW"); assert.equal(y.n, 1, "the pit-lane cars raise nothing");
  assert.equal(y.sector, 1);
  assert.equal(at(12).level, 2, "past STOP_VSC on the road: VSC");
  road.speed = 20;   // it drives off: its timer goes
  assert.equal(at(0.25), null);
  road.speed = 0;
  assert.equal(at(1), null, "a new stop starts its timer from zero (the old entry was deleted)");
  assert.equal(at(3).level, 1);
});

test("a car parked on the road raises a local yellow in its sector, then VSC, and clears when it leaves", () => {
  const parked = { num: 7, s: 1500, x: 1.2, speed: 0, finished: false, retired: true };
  const { rc } = stopRace([runner(1, 100), parked, runner(3, 2900)]);
  run(rc, 1);
  assert.equal(rc.level, 0, "a car that has just stopped is not yet a hazard (a spin drives off)");
  run(rc, 3);
  assert.equal(rc.level, 1, "yellow once it has stood STOP_DWELL s");
  assert.equal(rc.info().sector, 1, "frac 0.5 is sector 2 of [0.3, 0.7]");
  run(rc, 12);
  assert.equal(rc.level, 2, "still on the road past STOP_VSC: a VSC");
  parked.x = 7;   // pushed clear past the verge, into the runoff
  run(rc, 7);
  assert.equal(rc.level, 1, "in the runoff: the VSC drops to a local yellow after MIN_HOLD (#5784 B)");
  run(rc, 40);
  assert.equal(rc.level, 0, "past STOP_RECOVER the marshals have it: green");
});

// #5784 decision B: a reliability DNF parked in the runoff (off the racing
// surface, inside the barrier) flies a local single YELLOW in its sector for the
// marshal window, and never a VSC — no marshal crosses the track for it.
function maxLevel(rc, secs) {
  let m = 0;
  for (let t = 0; t < secs * 60; t++) { rc.update(1 / 60); m = Math.max(m, rc.level); }
  return m;
}
test("#5784: a retirement in the runoff raises a sector yellow and never a VSC", () => {
  const { rc } = stopRace([runner(1, 100), { num: 2, s: 2400, x: -7, speed: 0, finished: false, retired: true }, runner(3, 2900)]);
  run(rc, 2);
  assert.equal(rc.level, 0, "not before STOP_DWELL");
  run(rc, 2);
  assert.equal(rc.level, 1, "a local yellow once it has stood STOP_DWELL s");
  assert.equal(rc.info().sector, 2, "frac 0.8 is sector 3 of [0.3, 0.7]");
  assert.equal(rc.info().cause, "YELLOW");
  assert.equal(maxLevel(rc, 50), 1, "the whole marshal window stays a yellow: no VSC for an off-road car");
  run(rc, 10);
  assert.equal(rc.level, 0, "past STOP_RECOVER: green");
});

test("#5784: an on-road DNF still escalates to VSC beside a runoff one", () => {
  const { rc } = stopRace([
    { num: 2, s: 400, x: 7, speed: 0, finished: false, retired: true },      // runoff
    { num: 7, s: 1500, x: 1.2, speed: 0, finished: false, retired: true },   // on the road
  ]);
  run(rc, 16);
  assert.equal(rc.level, 2, "the on-road car is unchanged: VSC at STOP_VSC");
});

test("DNF straddling the road edge escalates while a fully clear runoff DNF does not", () => {
  for (const [x, parkedOnRoad, want] of [[6.5, true, 2], [7.1, false, 1]]) {
    const { rc } = stopRace([{ num: 7, s: 1500, x, speed: 0, retired: true, parkedOnRoad }]);
    run(rc, 4);
    assert.equal(rc.level, 1, "both retirements begin with a local yellow");
    run(rc, 12);
    assert.equal(rc.level, want, `caution at x=${x} after STOP_VSC`);
  }
});

test("#5784: a car stalled off the road, or a retirement past the barrier, raises nothing", () => {
  const walled = { ...TRACKS_STUB, wallAt: () => 7.5 };
  const { rc } = stopRace([
    { num: 2, s: 400, x: 7, speed: 0, finished: false, retired: false },     // off, not retired
    { num: 3, s: 700, x: 7.8, speed: 0, finished: false, retired: true },    // beyond the barrier
    { num: 4, s: 900, x: 7.8, speed: 0, retired: true, parkedOnRoad: true }, // the barrier check still wins
    runner(6, 2000),
  ], walled);
  assert.equal(maxLevel(rc, 30), 0);
});

test("#14786: a LAST OUT elimination parked clear of the road raises nothing; a failure beside it still does", () => {
  const out = { num: 2, s: 400, x: 7, speed: 0, finished: false, retired: true, dnf: "eliminated", parkedOnRoad: false };
  const { rc } = stopRace([out, runner(6, 2000)]);
  assert.equal(maxLevel(rc, 30), 0);
  out.dnf = "engine";
  assert.equal(maxLevel(rc, 5), 1, "the same car retired by a failure: a local yellow");
  out.dnf = "eliminated"; out.parkedOnRoad = true;
  assert.equal(maxLevel(rc, 20), 2, "one still on the road is a hazard whatever took it out");
});

test("a stopped car in the pit lane or finished raises nothing", () => {
  const { rc } = stopRace([
    { num: 4, s: 900, x: 9, speed: 0, finished: false, retired: false },     // in the pit lane
    { num: 7, s: 950, x: 9, speed: 0, retired: true, parkedOnRoad: true },  // the pit-lane check still wins
    { num: 5, s: 1200, x: 0, speed: 0, finished: true, retired: false },     // cool-down stop
    runner(6, 2000),
  ]);
  run(rc, 30);
  assert.equal(rc.level, 0);
});

test("a car stuck on the road is marshalled after STOP_RECOVER and the race goes green", () => {
  const { rc } = stopRace([{ num: 9, s: 200, x: 0, speed: 0, finished: false, retired: true }]);
  run(rc, 20);
  assert.equal(rc.level, 2);
  run(rc, 45);
  assert.equal(rc.level, 2, "recovered at 60 s: VSC ENDING is called and the flag stays up for the lead (#14989 R1)");
  run(rc, 15);
  assert.equal(rc.level, 0, "no permanent neutralisation from one unrecoverable car");
});

test("the stopped-car source respects CAUTIONS off", () => {
  const G = makeCtx({ cars: [{ num: 9, s: 200, x: 0, speed: 0, finished: false, retired: true }], track: { total: 3000 } }, false);
  const rc = load({ active: () => false }, { Tracks: TRACKS_STUB, StoppedCars: stoppedCars() }).create(G);
  run(rc, 20);
  assert.equal(rc.level, 0);
});

// #5557: a standing grid is not a hazard. A car counts once it has moved since
// the last reset; a red-flag restart (clearHold) starts every dwell afresh.
test("#5557: a car that never left its grid box raises nothing; once it has moved, a stop counts", () => {
  const me = { num: 44, s: 10, x: 0, speed: 0, finished: false, retired: false };
  const { rc } = stopRace([runner(1, 100), me]);
  run(rc, 20);
  assert.equal(rc.level, 0, "sitting on the grid past STOP_VSC: still green");
  me.speed = 30; me.s = 40; run(rc, 1);
  me.speed = 0; run(rc, 4);
  assert.equal(rc.level, 1, "it pulled away, then stopped on the road: a yellow");
});

test("#5557: a red-flag restart drops the stopped-car dwell the pile-up accrued", () => {
  const car = { num: 16, s: 1500, x: 0, speed: 30, finished: false, retired: false };
  const { rc } = stopRace([runner(1, 100), car]);
  run(rc, 1);
  car.speed = 0; car.s = 1530; run(rc, 2.5);
  assert.equal(rc.level, 0, "2.5 s stood: not yet a hazard");
  rc.clearHold();   // game.js consumes takeRestart() and re-grids
  run(rc, 2);
  assert.equal(rc.level, 0, "re-gridded at rest: the old 2.5 s must not make this a yellow");
  car.s = 1560; run(rc, 3.5);
  assert.equal(rc.level, 1, "after the restart a car that moves and stops is a hazard again");
});

test("#14778: a wreck already retired at the red-flag restart is not flagged again; a new race flags it", () => {
  const wreck = { num: 7, s: 1500, x: 1.2, speed: 0, finished: false, retired: true };
  const live = { num: 16, s: 900, x: 0, speed: 60, finished: false, retired: false };
  const { rc } = stopRace([runner(1, 100), wreck, live]);
  assert.equal(maxLevel(rc, 80), 2, "the first stop flew its yellow and VSC");   // 60 s to recover + the 15 s end lead (#14989 R1)
  assert.equal(rc.level, 0, "past STOP_RECOVER: green");
  rc.clearHold();   // game.js consumes takeRestart(), then re-grids the running cars
  live.s = 2980; live.speed = 0;
  assert.equal(maxLevel(rc, 20), 0, "the marshals have had this wreck: green running after the restart");
  live.s = 40; run(rc, 4);
  assert.equal(rc.level, 1, "a car still running keeps the full reset: its next stop is a hazard");
  rc.reset();
  live.speed = 60;
  run(rc, 4);
  assert.equal(rc.level, 1, "a new race forgets the exemption");
});

test("W34: every race frame hands the RETIRED card a view of the player, and leaving the race tells it so", () => {
  const seen = [];
  const G = makeCtx({ player: { retired: true, finished: false }, session: "race" });
  const rc = load({ active: () => false }, { RetiredCard: { tickG: (g) => seen.push({ state: g.state, player: g.player, net: g.netPlay.active() }) } }).create(G);
  rc.update(1 / 60);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].state, "race"); assert.equal(seen[0].player.retired, true); assert.equal(seen[0].net, false);
  G.state = "results"; rc.update(1 / 60);
  assert.equal(seen[1].state, "results", "the not-racing path still ticks, so the card hides");
});

test("#12891: load() drops the stopped-car dwell, as reset() and clearHold() do", () => {
  const parked = { num: 7, s: 1500, x: 1.2, speed: 0, finished: false, retired: true };
  const { rc } = stopRace([runner(1, 100), parked, runner(3, 2900)]);
  const blank = rc.snapshot();
  run(rc, 14);
  assert.equal(rc.level, 1, "14 s stood: a yellow, one second short of STOP_VSC");
  assert.equal(rc.load(blank), true);
  run(rc, 2);
  assert.ok(rc.level < 2, "the loaded state starts the dwell from zero: no VSC from the old 14 s");
});

// ── #7077 K5 / K6: the re-arm hold and the guest's flag clock age in real time ─
test("#7077 K5: a minute of quiet green after a capped SC lets a stopped car raise a yellow", () => {
  const parked = runner(7, 1500);
  const { rc } = stopRace([runner(1, 100), parked, runner(3, 2900)]);
  rc.apply({ level: 3, cause: "SAFETY CAR", sinceT: 0 });   // an SC with nothing on the road to clear it
  run(rc, 91);                                             // > SC_MAX (90 s): the cap drops it
  assert.equal(rc.level, 0, "the hard cap dropped the SC");
  run(rc, 60);   // debris off, no stopped car: every tick takes the quiet early return
  parked.speed = 0; parked.retired = true; parked.x = 1.2;   // then a car stops on the road
  run(rc, 5);
  assert.equal(rc.level, 1, "60 s > CAP_REARM_HOLD (45 s): the hold has expired and the yellow flies");
});

test("#7077 K6: a guest ages the host's flag, so taking race control over caps it from the host's clock", () => {
  let owns = false;
  const rc = load({ active: () => false, hazards: () => hazards(0, 0) }).create(makeCtx({
    netPlay: { active: () => !owns, ownsRaceControl: () => owns, reportCaution() {} },
  }));
  rc.apply({ level: 3, cause: "SAFETY CAR", sinceT: 0 });   // apply() lands on a change: sinceT never refreshes
  run(rc, 80);
  assert.equal(rc.info().level, 3, "a guest never caps the host's flag itself");
  owns = true;   // the host drops: the guest owns race control
  let t = 0;
  while (rc.info().level !== 0 && t < 30 * 60) { rc.update(1 / 60); t++; }
  // 80 s aged + 10 s owned = SC_MAX (90 s); a frame of float slack on the 1/60 sum.
  assert.ok(t <= 10 * 60 + 1, "the cap fires within 10 s of the takeover (took " + (t / 60).toFixed(2) + " s)");
});

test("#7088 F2: a stop matching a debris yellow takes ownership, so the yellow drops once both clear", () => {
  let debrisOn = true, pic = null;
  const debris = { active: () => debrisOn, hazards: () => hazards(3, 3) };
  const stopped = { create: () => ({ picture: () => pic, reset() {} }) };
  const rc = load(debris, { StoppedCars: stopped }).create(makeCtx({ cars: [], track: { total: 3000 } }));
  run(rc, 2);
  assert.equal(rc.level, 1, "debris yellow");
  debrisOn = false;
  pic = { level: 1, sector: 1, frac: 0.4, cause: "YELLOW", n: 1 };   // stop on, at the debris level
  run(rc, 2);
  assert.equal(rc.level, 1, "the stopped car keeps the yellow");
  pic = null;                                                     // stop off
  run(rc, 1);
  assert.equal(rc.level, 1, "inside MIN_HOLD the yellow still holds");
  run(rc, 5);   // MIN_HOLD (6 s) since the yellow was raised has long passed
  assert.equal(rc.level, 0, "nothing on the road: the yellow drops, not frozen by the quiet early return");
});

// #8171: storm.js + race-control, with a hazard picture the test hands in.
// Twelve settled hazards is a safety car (SC_MIN 10) and not a red flag (RED_MIN 16).
function loadStormControl(debris) {
  const ctx = withM4(vm.createContext({
    Math, JSON, Object, Array, String, Number, isNaN, isFinite, console,
    DebrisWorld: debris,
  }));
  seedLog(ctx);
  for (const f of ["js/core/hash32.js", "js/race/storm.js", "js/race/race-control.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("({ RaceControl, Storm })", ctx);
}

function stormHazardRace(total) {
  let hz = hazards(total, total > 2 ? 2 : total);
  const notes = [], levels = [];   // levels[i]: the flag level when notes[i] went out
  const { RaceControl } = loadStormControl({ active: () => true, hazards: () => hz });
  const saved = new Map([["caution", true]]);
  let rc = null;
  const G = {
    state: "race",
    ranked: [{ lap: 3 }],
    raceT: 30,
    raceWeather: "storm",
    announce: (text) => { notes.push(text); levels.push(rc && rc.level); return true; },
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  rc = RaceControl.create(G);
  const adv = (secs) => {
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) { G.raceT += 1 / 60; rc.update(1 / 60); }
  };
  return { rc, G, adv, notes, levels, setTotal(n, worst = Math.min(n, 2)) { hz = hazards(n, worst); } };
}

const STORM_IN = "STORM EASING — SAFETY CAR IN THIS LAP";
const stormIns = (notes) => notes.filter((m) => m === STORM_IN).length;

// #15457: a storm race with one parked car (`off` puts it in the runoff). `parkAt`: when it stops, in raceT seconds.
function stormParkedRace({ practice = false, off = false, parkAt = 30 } = {}) {
  const debris = { active: () => false };
  const { Storm } = loadStormControl(debris);
  const car = { ...runner(7, 1500), x: off ? 7 : 0 };
  const G = makeCtx({ practice, raceT: 30, raceWeather: "storm", cars: [car], track: { total: 3000 } });
  const rc = load(debris, { Storm, StoppedCars: stoppedCars() }).create(G);
  const levels = [];
  const adv = (secs) => {
    for (let i = 0, n = Math.round(secs * 60); i < n; i++) {
      G.raceT += 1 / 60;
      if (G.raceT >= parkAt) { car.speed = 0; car.retired = true; }
      rc.update(1 / 60); levels.push(rc.level);
    }
  };
  return { rc, G, adv, levels };
}

test("#15457: a storm easing hands off directly to the stopped car's flag", () => {
  for (const practice of [false, true]) {
    const r = stormParkedRace({ practice, off: practice }), target = practice ? 1 : 2;   // runoff YELLOW, on-road VSC
    r.adv(20);
    assert.equal(r.rc.level, target + 1, "the storm holds the higher flag");
    r.G.raceWeather = "rain"; r.levels.length = 0;
    r.adv(2);
    assert.ok(r.levels.every((l) => l >= target), "no green gap");
    assert.equal(r.rc.level, target);
    assert.equal(r.rc.info().sector, practice ? 1 : -1);
  }
});

test("#15457: after a storm longer than the cap, the hazard flag gets its own cap", () => {
  const r = stormParkedRace({ parkAt: 130 });
  r.adv(120);   // 120 s of storm SC, past the 90 s hazard cap; the car has been stopped for 20 s
  assert.equal(r.rc.level, 3);
  r.G.raceWeather = "rain"; r.levels.length = 0;
  r.adv(10);
  assert.ok(r.levels.every((l) => l >= 2), "the VSC stays out while the car is there");
  assert.equal(r.rc.level, 2);
});

test("#15457: a pile that reaches the storm's own level as it releases keeps the safety car, on its own cap", () => {
  const r = stormHazardRace(8), seen = [];
  r.adv(120);   // past the 90 s hazard cap
  r.G.raceWeather = "rain";
  r.adv(0.5);   // the release tick is next; grow the pile between two hazard queries
  assert.equal(r.rc.snapshot().wxHeld, 3);
  while (r.rc.snapshot().wxHeld && seen.length < 60) { r.setTotal(12); r.adv(1 / 60); seen.push(r.rc.level); }
  for (let i = 0; i < 20; i++) { r.adv(1); seen.push(r.rc.level); }
  assert.ok(seen.every((l) => l === 3), seen.join());
  assert.equal(r.rc.info().cause, "SAFETY CAR");
});

test("#15457: a capped hazard picture stays masked when the storm hold over it ends", () => {
  const r = stormHazardRace(8);   // a VSC picture that never clears
  r.G.raceWeather = "dry";
  r.adv(1);
  assert.equal(r.rc.level, 2);
  r.adv(90);
  assert.equal(r.rc.level, 0, "the hard cap dropped it");
  r.G.raceWeather = "storm"; r.adv(5);
  assert.equal(r.rc.level, 3);
  r.G.raceWeather = "rain"; r.adv(2);
  assert.equal(r.rc.level, 0, "the re-arm hold still masks the same picture");
});

test("#15501: a hazard at the storm's own level keeps its flag past a long storm, on its own cap", () => {
  for (const practice of [false, true]) {
    const r = stormHazardRace(practice ? 8 : 12), level = practice ? 2 : 3, seen = [];   // a VSC / SC picture throughout
    r.G.practice = practice;
    r.adv(120);   // past the 90 s hazard cap
    assert.equal(r.rc.level, level);
    const underHold = r.notes.slice();
    r.G.raceWeather = "rain";
    for (let i = 0; i < 85; i++) { r.adv(1); seen.push(r.rc.level); }
    assert.ok(seen.every((l) => l === level), (practice ? "practice " : "race ") + seen.join());
    r.adv(10);
    assert.equal(r.rc.level, 0, "that episode still ends at the hard cap");
    assert.ok(!underHold.some((m) => /IN THIS LAP$|VSC ENDING/.test(m)), "nothing is ending under the hold: " + underHold);
  }
});

test("#15501: a scripted hold released over a hazard at its own level keeps the flag, on its own cap", () => {
  const r = stormHazardRace(12), seen = [];
  r.G.raceWeather = "dry";
  r.rc.hold(3, "REPLAY");
  r.adv(120);
  r.rc.hold(0);
  for (let i = 0; i < 85; i++) { r.adv(1); seen.push(r.rc.level); }
  assert.ok(seen.every((l) => l === 3), seen.join());
  r.adv(10);
  assert.equal(r.rc.level, 0, "that episode still ends at the hard cap");
});

test("#15501: a short storm over a flying hazard flag does not refill its cap", () => {
  const r = stormHazardRace(12);
  r.G.raceWeather = "dry"; r.adv(80);
  r.G.raceWeather = "storm"; r.adv(5);
  r.G.raceWeather = "rain"; r.adv(3);
  assert.equal(r.rc.level, 3);
  r.adv(10);
  assert.equal(r.rc.level, 0, "80 s before the storm and 10 s after it reach the 90 s cap");
});

test("#15501: a capped picture at the storm's own level stays masked when the storm eases", () => {
  for (const practice of [false, true]) {
    const r = stormHazardRace(12);   // an SC picture; practice flies it as a VSC
    r.G.practice = practice;
    r.G.raceWeather = "dry";
    r.adv(92);
    assert.equal(r.rc.level, 0, "the hard cap dropped it");
    r.G.raceWeather = "storm"; r.adv(5);
    assert.equal(r.rc.level, practice ? 2 : 3);
    r.G.raceWeather = "rain"; r.adv(2);
    assert.equal(r.rc.level, 0, "the re-arm hold still masks the same picture");
  }
});

test("#15501: a guest that takes over after the storm does not count the storm's time against the hazard flag", () => {
  const { G, rc } = stormHazardRace(12);
  let owns = false;
  G.netPlay = { active: () => true, ownsRaceControl: () => owns, reportCaution() {} };
  const adv = (secs) => { for (let i = 0; i < secs * 60; i++) { G.raceT += 1 / 60; rc.update(1 / 60); } };
  const host = { level: 3, cause: "SAFETY CAR", total: 12, stormSince: 30, wxHeld: 3 };
  rc.apply({ ...host, sinceT: 0 });
  adv(120);
  G.raceWeather = "rain";
  rc.apply({ ...host, sinceT: 120, stormSince: null, wxHeld: 0 });
  adv(1);
  rc.apply({ ...host, total: 13, sinceT: 121, stormSince: null, wxHeld: 0 });   // a later count change resends sinceT
  owns = true;
  adv(20);
  assert.equal(rc.level, 3, "the storm's age is not the hazard's");
});

// #15595: a host and a guest on one hazard picture, the host's CAUTION payloads copied across as the wire does.
// `older`: a host whose payload has no cap clock.
function cautionPair(total, { older = false } = {}) {
  const host = stormHazardRace(total), guest = stormHazardRace(total);
  const link = { joined: true, owns: false, last: null };
  host.G.netPlay = {
    active: () => true, ownsRaceControl: () => true,
    reportCaution(d) {
      if (!link.joined || link.owns) return;
      link.last = JSON.parse(JSON.stringify(d));
      if (older) { delete link.last.flagAgeT; delete link.last.flagPeak; }
      guest.rc.apply(link.last);
    },
  };
  guest.G.netPlay = { active: () => true, ownsRaceControl: () => link.owns, reportCaution() {} };
  return {
    host, guest, link,
    weather(w) { host.G.raceWeather = guest.G.raceWeather = w; },
    total(n, worst) { host.setTotal(n, worst); guest.setTotal(n, worst); },
    adv(secs) { host.adv(secs); guest.adv(secs); },
    step(secs) { for (let i = 0; i < Math.round(secs * 60); i++) { host.adv(1 / 60); guest.adv(1 / 60); } },
    /** Seconds until each peer's flag drops, the guest owning race control from here on. */
    outlast() {
      link.owns = true;
      const at = { host: null, guest: null };
      for (let t = 1; t <= 120; t++) {
        this.adv(1);
        if (at.host == null && host.rc.level === 0) at.host = t;
        if (at.guest == null && guest.rc.level === 0) at.guest = t;
      }
      return at;
    },
  };
}

// Case 1: a safety car that had come down to a lower flag, then a storm, which hands down to that same picture.
function handDown(opts, { total = 8, worst = 2, level = 2 } = {}) {
  const p = cautionPair(12, opts);
  p.weather("dry"); p.step(46);
  p.total(total, worst); p.step(24);
  assert.equal(p.host.rc.level, level, "the safety car came down, 70 s into the episode");
  p.weather("storm"); p.step(20);
  assert.equal(p.guest.rc.level, 3, "the storm's safety car");
  p.weather("rain"); p.step(2);
  assert.equal(p.host.rc.level, level);
  assert.equal(p.guest.rc.level, level, "the storm handed down to the hazard's flag");
  return p;
}

// Case 2: the guest's first message is a count change after a storm that outlasted the cap.
function lateFirstMessage(opts) {
  const p = cautionPair(12, opts);
  p.link.joined = false;
  p.step(120);
  p.weather("rain"); p.step(5);
  p.link.joined = true;
  p.total(13); p.step(0.5);
  assert.equal(p.guest.rc.level, 3, "the first message brought the flag");
  return p;
}

test("#15595: a guest that takes over after a storm hands down keeps the flag as long as the host would", () => {
  const at = handDown().outlast();
  assert.ok(at.host > 80, "the hand-down starts a new episode on the host (" + at.host + " s)");
  assert.ok(Math.abs(at.guest - at.host) <= 1, "guest " + at.guest + " s, host " + at.host + " s");
});

test("#15595: a storm that hands down to a yellow leaves the guest the yellow's cap, not the safety car's", () => {
  const at = handDown({}, { total: 3, worst: 3, level: 1 }).outlast();
  assert.ok(at.host > 20 && at.host <= 31, "a yellow's own 30 s cap (" + at.host + " s)");
  assert.ok(Math.abs(at.guest - at.host) <= 1, "guest " + at.guest + " s, host " + at.host + " s");
});

test("#15595: a guest whose first message lands after the storm keeps the flag as long as the host would", () => {
  const at = lateFirstMessage().outlast();
  assert.ok(at.host > 80, "the storm's time is not the hazard's (" + at.host + " s)");
  assert.ok(Math.abs(at.guest - at.host) <= 1, "guest " + at.guest + " s, host " + at.host + " s");
});

test("#15595: a payload without the cap clock, or with a malformed one, is aged from sinceT as before", () => {
  const down = handDown({ older: true }), late = lateFirstMessage({ older: true });
  assert.ok(down.guest.rc.snapshot().flagAgeT > 60, "the guest's own episode clock stands");
  assert.equal(down.guest.rc.snapshot().flagPeak, 3);
  assert.ok(Math.abs(late.guest.rc.snapshot().flagAgeT - late.link.last.sinceT) < 1, "a first message counts sinceT");
  for (const bad of ["x", null, -1, {}]) {
    const { rc } = stormHazardRace(12);
    rc.apply({ level: 3, sinceT: 40, flagAgeT: bad, flagPeak: bad });
    const s = rc.snapshot();
    assert.deepEqual([s.flagAgeT, s.flagPeak], [40, 3], JSON.stringify(bad));
  }
  for (const [bad, peak] of [["x", 2], [2.5, 2], [-1, 2], [1, 2], [99, 4]]) {
    const { rc } = stormHazardRace(12);
    rc.apply({ level: 2, sinceT: 40, flagAgeT: 5, flagPeak: bad });
    const s = rc.snapshot();
    assert.deepEqual([s.flagAgeT, s.flagPeak], [5, peak], "peak " + bad);
  }
});

test("#8171: storm easing announces the safety car in only when the aggregate flag drops", () => {
  const debris = stormHazardRace(12);
  debris.adv(1);
  assert.equal(debris.rc.level, 3, "a storm SC with twelve settled hazards is out");
  assert.equal(stormIns(debris.notes), 0, "deploy is not the release cue");

  debris.G.raceWeather = "rain";
  debris.adv(1.25);
  assert.equal(debris.rc.level, 3, "debris keeps the SC out more than a second after the storm eases");
  assert.equal(stormIns(debris.notes), 0, "no release cue while the level stays 3");

  const clear = stormHazardRace(0);
  clear.adv(1);
  assert.equal(clear.rc.level, 3, "storm SC on a clear track");
  const notesBeforeEase = clear.notes.length;
  clear.G.raceWeather = "dry";
  clear.G.raceT += 1 / 60;
  clear.rc.update(1 / 60);
  assert.equal(clear.rc.level, 3, "#10304: the SC is still out on the ease tick: the cue precedes the drop");
  assert.equal(stormIns(clear.notes), 1, "that path still gets the release cue");
  assert.equal(clear.notes.length, notesBeforeEase + 1, "the cue lands on the ease tick, with nothing else");
  clear.adv(1);
  assert.equal(clear.rc.level, 0, "clear weather and zero hazards go green after the cue's lead");
  clear.adv(2);
  assert.equal(stormIns(clear.notes), 1, "the clear-track cue is not repeated");

  debris.setTotal(0);
  let guard = 0;
  while (debris.rc.level === 3 && guard < 80) { debris.adv(1); guard++; }
  assert.equal(debris.rc.level, 0, "the SC comes in once the hazards clear and the hold expires");
  debris.adv(1);
  // #11564 A6: the cue the storm owed the debris SC is that SC's own end cue, paid while it is still out.
  const ins = debris.notes.flatMap((m, i) => (/SAFETY CAR IN THIS LAP$/.test(m) ? [debris.levels[i]] : []));
  assert.deepEqual(ins, [3], "exactly one SC-in cue, while the level is still 3");
  assert.equal(stormIns(debris.notes), 0, "no STORM EASING banner follows the drop");
  debris.adv(3);
  assert.equal(debris.notes.filter((m) => /SAFETY CAR IN THIS LAP$/.test(m)).length, 1, "that release is not announced twice");
});

// #10304 C3: "SAFETY CAR IN THIS LAP" goes out while the storm SC is still out, once per exit path.
function stormCueRace(weather) {
  const { RaceControl, Storm } = loadStormControl({ active: () => true, hazards: () => hazards(0, 0) });
  const saved = new Map([["caution", true]]);
  const cues = [];   // the level at the moment each release cue was announced
  let rc = null;
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceT: 30, raceWeather: weather,
    announce: (text) => { if (text === STORM_IN) cues.push(rc.level); return true; },
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  rc = RaceControl.create(G);
  const adv = (secs) => {
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) { G.raceT += 1 / 60; rc.update(1 / 60); }
  };
  return { rc, G, adv, cues, Storm };
}

test("#10304 C3: storm easing cues the SC in while it is still out, exactly once", () => {
  const r = stormCueRace("storm");
  r.adv(5);
  assert.equal(r.rc.level, 3, "storm SC out");
  r.G.raceWeather = "rain";
  r.adv(1 / 60);
  assert.deepEqual(r.cues, [3], "the cue lands while level >= SC");
  r.adv(2);
  assert.equal(r.rc.level, 0, "then the SC comes in");
  r.adv(5);
  assert.deepEqual(r.cues, [3], "one cue for the ease exit");
});

test("#10304 C3: the visibility-window exit cues ahead of the known release, exactly once", () => {
  const r = stormCueRace("storm");
  r.adv(1);
  assert.equal(r.rc.level, 3);
  let guard = 0;
  while (r.rc.level === 3 && guard++ < 60 * (r.Storm.SC_ROLL_S + r.Storm.SC_START_S + 5)) r.adv(1 / 60);
  assert.equal(r.rc.level, 0, "the window ends and the SC comes in with the storm still on");
  assert.deepEqual(r.cues, [3], "that exit gets the cue too, emitted while level >= SC");
  r.G.raceWeather = "rain";
  r.adv(5);
  assert.deepEqual(r.cues, [3], "a later ease does not cue a released SC again");
});

// THE PER-CAR CAUTION RULE (#7930 m5, #7506 phase 6): RaceControl.carRule gives, at every level, the cap and hold
// game.js updateCar spelled as a numeric ladder before it — level >= 2 capped (red 0.02, SC the queue, VSC 0.6),
// an AI holds its place under VSC and SC only.
test("carRule matches the ladder updateCar spelled before it, level by level", () => {
  const { carRule, LEVEL } = load();
  const QUEUE = 0.37;   // any scQueueFrac answer: the rule must pass it through untouched
  const before = (lvl) => ({
    capped: lvl >= 2, frac: lvl >= 2 ? (lvl >= 4 ? 0.02 : lvl === 3 ? QUEUE : 0.6) : null,
    hold: lvl === 2 || lvl === 3,
  });
  const after = (lvl) => {
    const r = carRule(lvl), capped = r.queue || r.cap > 0;
    return { capped, frac: capped ? (r.queue ? QUEUE : r.cap) : null, hold: r.hold };
  };
  for (const lvl of Object.values(LEVEL)) assert.deepEqual(after(lvl), before(lvl), "level " + lvl);
  assert.ok(Object.isFrozen(carRule(LEVEL.SC)), "the rule is frozen");
  assert.equal(carRule(undefined), carRule(LEVEL.GREEN), "an unknown level reads as green");
});

// #8342 row 1 (#7930 m10): stormSince / wxHeld / capHoldT ride the CAUTION
// snapshot. A guest that takes the flag over must not open a fresh storm
// window, and a cap hold on that snapshot must keep the same picture down.
test("#8342 row 1: a CAUTION hand-off keeps the storm window and the cap hold", () => {
  let hz = hazards(0, 0);
  const { RaceControl, Storm } = loadStormControl({ active: () => true, hazards: () => hz });
  const saved = new Map([["caution", true]]);
  const sent = [];
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceT: 30, raceWeather: "storm",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push({ ...d }) },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  const host = RaceControl.create(G);
  const adv = (rc, world, secs) => {
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) { world.raceT += 1 / 60; rc.update(1 / 60); }
  };
  adv(host, G, 1);
  assert.equal(host.level, 3, "the storm deploys");
  const deployed = sent.at(-1);
  assert.equal(deployed.level, 3);
  assert.equal(deployed.wxHeld, 3, "the snapshot carries the storm hold");
  assert.equal(typeof deployed.stormSince, "number", "the snapshot carries stormSince");
  assert.ok(G.raceT - deployed.stormSince < 2, "stormSince is the deploy clock, not a fresh one");

  // Mid-window hand-off: the remaining window still ends on the original clock,
  // and easing the storm drops the hold the new owner is now keeping.
  const midNotes = [];
  let midOwns = false;
  const mid = makeCtx({
    state: "race", ranked: [{ lap: 3 }], raceT: G.raceT, raceWeather: "storm",
    announce: (text) => { midNotes.push(text); return true; },
    netPlay: { active: () => true, ownsRaceControl: () => midOwns, reportCaution() {} },
  });
  const midRc = RaceControl.create(mid);
  assert.equal(midRc.apply(deployed), true);
  midOwns = true;
  adv(midRc, mid, 10);
  assert.equal(midRc.level, 3, "ten seconds into a carried window the safety car stays out");
  assert.deepEqual(midNotes.filter((m) => !/LAPPED CARS|TYRES COOLING/.test(m)), [], "taking over does not announce a second deployment");
  mid.raceWeather = "dry";
  adv(midRc, mid, 1);
  assert.equal(midRc.level, 0, "the carried storm hold drops when the storm eases");

  adv(host, G, Storm.SC_ROLL_S + 2);
  assert.equal(host.level, 0, "the host's roll window has elapsed");
  const green = sent.filter((d) => d.level === 0).at(-1);
  assert.ok(green, "the elapsed window was broadcast");
  assert.equal(green.wxHeld, 0);
  assert.ok(typeof green.stormSince === "number" && G.raceT - green.stormSince >= Storm.SC_ROLL_S,
    "the green snapshot still carries the elapsed storm clock");

  const lateNotes = [];
  let lateOwns = false;
  const late = makeCtx({
    state: "race", ranked: [{ lap: 4 }], raceT: G.raceT, raceWeather: "storm",
    announce: (text) => { lateNotes.push(text); return true; },
    netPlay: { active: () => true, ownsRaceControl: () => lateOwns, reportCaution() {} },
  });
  const lateRc = RaceControl.create(late);
  assert.equal(lateRc.apply(green), true);
  lateOwns = true;
  adv(lateRc, late, 2);
  assert.equal(lateRc.level, 0, "an elapsed storm window does not deploy a second safety car");
  assert.deepEqual(lateNotes, [], "no second STORM deployment");

  // Second case: capHoldT on the snapshot suppresses the same hazard picture.
  hz = hazards(12, 2);
  const capSent = [];
  const capSaved = new Map([["caution", true]]);
  const capG = {
    state: "race", ranked: [{ lap: 3 }], raceT: 10, raceWeather: "dry",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => capSent.push({ ...d }) },
    store: { get: (k, d) => (capSaved.has(k) ? capSaved.get(k) : d), set: (k, v) => capSaved.set(k, v) },
  };
  const capHost = RaceControl.create(capG);
  adv(capHost, capG, 1);
  assert.equal(capHost.level, 3, "twelve hazards deploy the safety car");
  let guard = 0;
  while (capHost.level !== 0 && guard < 120) { adv(capHost, capG, 1); guard++; }
  assert.equal(capHost.level, 0, "the safety-car cap drops the flag");
  assert.ok(guard >= 80, "the drop was the cap, not a flicker (" + guard + " s)");
  const capped = capSent.filter((d) => d.level === 0).at(-1);
  assert.ok(capped && capped.capHoldT > 0, "the green snapshot carries capHoldT");
  let capOwns = false;
  const capPeer = makeCtx({
    state: "race", ranked: [{ lap: 3 }], raceT: capG.raceT, raceWeather: "dry",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => capOwns, reportCaution() {} },
  });
  const capRc = RaceControl.create(capPeer);
  assert.equal(capRc.apply(capped), true);
  capOwns = true;
  adv(capRc, capPeer, 2);
  assert.equal(capRc.level, 0, "capHoldT on the snapshot suppresses the same hazard picture");
});

// #16043 N5: a guest's own CAUTIONS may be OFF while it mirrors the host's storm safety car. When the host drops, that
// guest owns race control: the storm clock did not run and the cap skips a held flag, so the car stayed out for good.
function inheritedStorm(caution) {
  const { RaceControl, Storm } = loadStormControl({ active: () => true, hazards: () => hazards(0, 0) });
  const notes = [], levels = [0];
  let owns = false, rc = null;
  const G = makeCtx({
    state: "race", ranked: [{ lap: 3 }], raceT: 40, raceWeather: "storm",
    announce: (text) => { if (/STORM/.test(text)) notes.push([text, rc.level]); return true; },
    netPlay: { active: () => !owns, ownsRaceControl: () => owns, reportCaution() {} },
  }, caution);
  rc = RaceControl.create(G);
  const adv = (secs) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      G.raceT += 1 / 60; rc.update(1 / 60);
      if (rc.level !== levels.at(-1)) levels.push(rc.level);
    }
  };
  assert.equal(rc.apply({ level: 3, cause: "STORM", sinceT: 10, wxHeld: 3, stormSince: 30, stormAtStart: false, stormLastT: 40 }), true);
  adv(1);
  assert.equal(rc.level, 3, "precondition: the guest mirrors the host's storm SC");
  owns = true;   // the host drops
  return { rc, G, adv, notes, levels, left: 30 + Storm.SC_ROLL_S - G.raceT };
}

test("#16043 N5: an inherited storm safety car ends once on its own, with the guest's CAUTIONS off or on", () => {
  for (const caution of [false, true]) {
    for (const how of ["window", "ease"]) {
      const r = inheritedStorm(caution), why = `CAUTIONS ${caution ? "on" : "off"}, ${how}`;
      if (how === "window") {
        r.adv(r.left - 2);
        assert.equal(r.rc.level, 3, why + ": out until the host's own window ends");
        r.adv(4);
      } else { r.adv(1); r.G.raceWeather = "rain"; r.adv(2); }
      assert.equal(r.rc.level, 0, why + ": in");
      assert.deepEqual(r.notes, [[STORM_IN, 3]], why + ": cued once, while it is out, and never deployed again");
      r.adv(200);
      assert.deepEqual(r.levels, [0, 3, 0], why + ": and it stays in");
    }
  }
});

test("#16043 N5: with CAUTIONS off the next storm raises nothing", () => {
  const r = inheritedStorm(false);
  r.G.raceWeather = "rain"; r.adv(3);
  r.G.raceWeather = "storm"; r.adv(60);
  assert.deepEqual(r.levels, [0, 3, 0]);
});

// The row above hands off a snapshot that was sent because the LEVEL changed.
// A storm that starts while a debris safety car is already out does not change
// that key, and capHoldT ages for the whole re-arm with the picture stable.
test("#8342 row 1: a storm under an existing safety car is on the snapshot the peer receives", () => {
  let hz = hazards(12, 2);
  const { RaceControl, Storm } = loadStormControl({ active: () => true, hazards: () => hz });
  const saved = new Map([["caution", true]]);
  const sent = [];
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceT: 30, raceWeather: "dry",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push({ ...d }) },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  const host = RaceControl.create(G);
  const adv = (world, rc, secs) => {
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) { world.raceT += 1 / 60; rc.update(1 / 60); }
  };
  adv(G, host, 1);
  assert.equal(host.level, 3, "debris already has the safety car out");
  const before = sent.length;
  G.raceWeather = "storm";
  adv(G, host, 1);
  const stormMsg = sent.slice(before).find((d) => d.level === 3 && d.wxHeld === 3 && typeof d.stormSince === "number");
  assert.ok(stormMsg, "the storm clock is broadcast even though the level stayed 3");

  hz = hazards(0, 0);
  const notes = [];
  let owns = false;
  const peerG = makeCtx({
    state: "race", ranked: [{ lap: 3 }], raceT: G.raceT, raceWeather: "storm",
    announce: (text) => { notes.push(text); return true; },
    netPlay: { active: () => true, ownsRaceControl: () => owns, reportCaution() {} },
  });
  const peer = RaceControl.create(peerG);
  assert.equal(peer.apply(sent.at(-1)), true);
  owns = true;
  adv(peerG, peer, 5);
  assert.equal(peer.level, 3, "the carried storm hold keeps the safety car out");
  assert.deepEqual(notes.filter((m) => !/LAPPED CARS|TYRES COOLING/.test(m)), [], "taking over does not announce a second deployment");
  const end = stormMsg.stormSince + Storm.SC_ROLL_S + 1;
  while (peerG.raceT < end) adv(peerG, peer, 1);
  assert.equal(peer.level, 0, "the window ends on the host's stormSince, not a fresh clock");
  assert.deepEqual(notes.filter((m) => !/LAPPED CARS|TYRES COOLING/.test(m)), [STORM_IN], "the elapsed window does not deploy again; its release is cued once (#10304)");
});

test("#8342 row 1: a guest ages capHoldT, so a late hand-off keeps the host's remainder", () => {
  let hz = hazards(12, 2);
  const { RaceControl } = loadStormControl({ active: () => true, hazards: () => hz });
  const saved = new Map([["caution", true]]);
  const sent = [];
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceT: 10, raceWeather: "dry",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push({ ...d }) },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  const host = RaceControl.create(G);
  const adv = (world, rc, secs) => {
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) { world.raceT += 1 / 60; rc.update(1 / 60); }
  };
  adv(G, host, 1);
  assert.equal(host.level, 3, "twelve hazards deploy the safety car");
  let guard = 0;
  while (host.level !== 0 && guard < 120) { adv(G, host, 1); guard++; }
  assert.equal(host.level, 0, "the safety-car cap drops the flag");
  const capped = sent.filter((d) => d.level === 0 && d.capHoldT > 0).at(-1);
  assert.ok(capped && capped.capHoldT > 40, "the drop snapshot is a fresh hold (" + (capped && capped.capHoldT) + ")");

  let owns = false;
  const peerG = makeCtx({
    state: "race", ranked: [{ lap: 3 }], raceT: G.raceT, raceWeather: "dry",
    announce: () => true,
    netPlay: { active: () => true, ownsRaceControl: () => owns, reportCaution() {} },
  });
  const peer = RaceControl.create(peerG);
  assert.equal(peer.apply(capped), true);
  adv(peerG, peer, 40);
  owns = true;
  adv(peerG, peer, 2);
  assert.equal(peer.level, 0, "two seconds into the remainder the same picture stays down");
  adv(peerG, peer, 10);
  assert.equal(peer.level, 3, "the hold was the host's remainder, not a fresh 45 s");
});

test("green laps: a lap counts only when no VSC/SC/red flew during it; shortRun carries the leader's (#10446 F5)", () => {
  // FIA 2026 A2.2.1: no points unless the leader completed two laps with no SC
  // or VSC. A guest port: update() notes the applied level and stops there.
  const R = load({ active: () => true, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx({ netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} } }));
  const lead = { lap: 0, prog: 0 }, back = { lap: 0, prog: -10 };
  const cars = [back, lead];
  const flagTo = (level) => { rc.apply({ level, sinceT: 0 }); rc.update(1 / 60); };
  const cross = (c) => { R.lineTransition(c, 995, 5, 10, 1000, 20, cars, 0); c.prog += 1000; };
  flagTo(0);
  cross(lead); cross(back);                  // the start: lap 1, nothing completed
  assert.equal(lead.greenLaps, 0);
  assert.equal(R.shortRun(cars, 20).greenLaps, 0);
  flagTo(3); cross(lead); flagTo(2); cross(lead); cross(lead);   // three laps under SC/VSC
  assert.deepEqual({ ...R.shortRun(cars, 20) }, { laps: 3, greenLaps: 0, of: 20 }, "all neutralised: no green lap");
  flagTo(0);
  cross(lead);                               // began under VSC: not green
  assert.equal(lead.greenLaps, 0, "a lap begun neutralised is never green");
  cross(lead); cross(lead);                  // two clean laps
  assert.deepEqual({ ...R.shortRun(cars, 20) }, { laps: 6, greenLaps: 2, of: 20 });
  flagTo(2); flagTo(0); cross(lead);         // a VSC that came and went inside the lap
  assert.equal(lead.greenLaps, 2, "a VSC deployed during the lap spoils it");
  // A backward crossing undoes the stamp; the recross re-judges the same lap.
  cross(lead);
  assert.equal(lead.greenLaps, 3);
  R.lineTransition(lead, 5, 995, -10, 1000, 20, cars, 0);
  assert.equal(lead.greenLaps, 2);
  R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  assert.equal(lead.greenLaps, 3, "the recross counts the green lap once");
  // A lap that was NOT green, undone and recrossed, stays not green; the lap after it is judged afresh.
  flagTo(2); cross(lead); flagTo(0);
  R.lineTransition(lead, 5, 995, -10, 1000, 20, cars, 0);
  R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  assert.equal(lead.greenLaps, 3, "the neutralised lap is still not green after a recross");
  cross(lead);
  assert.equal(lead.greenLaps, 4, "…and the next clean lap counts");
  // An unstamped field keeps the old shape.
  assert.deepEqual({ ...R.shortRun([{ lap: 4 }], 20) }, { laps: 3, of: 20 });
});

test("shortRun counts green laps in a row, and the count outlives endRace's reset (#16717)", () => {
  // FIA 2026 A2.2.1 / A2.2.2: two complete and CONSECUTIVE laps by the leader with no SC or VSC.
  const R = load({ active: () => true, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx({ netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} } }));
  const lead = { lap: 0, prog: 0 }, cars = [lead];
  const flagTo = (level) => { rc.apply({ level, sinceT: 0 }); rc.update(1 / 60); };
  const cross = () => R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  const green = () => R.shortRun(cars, 20).greenLaps;
  flagTo(0); cross(); cross();               // lap 1 green
  flagTo(3); cross(); flagTo(0); cross();    // laps 2 and 3 under the safety car
  cross();                                   // lap 4 green
  assert.equal(lead.greenLaps, 2);
  assert.equal(green(), 1, "laps 1 and 4 are not in a row");
  cross();
  assert.equal(green(), 2, "laps 4 and 5 are");
  R.lineTransition(lead, 5, 995, -10, 1000, 20, cars, 0);
  assert.equal(green(), 1, "backing over the line takes lap 5 away");
  flagTo(2); flagTo(0);
  R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  assert.equal(green(), 1, "a VSC before the recross: lap 5 is not green");
  cross(); cross();
  assert.equal(green(), 2);
  rc.reset();                                // endRace resets race control BEFORE it asks for the points
  assert.equal(green(), 2, "the reset at the end of the race does not lose the laps");
  lead.lap = 0; lead._glSeq = undefined; lead.greenLaps = undefined;
  cross();
  assert.equal(green(), 0, "a new race starts an empty record");
  const seeded = { lap: 5, prog: 0 };        // dropped in on lap 5: its earlier laps are taken as green
  R.lineTransition(seeded, 995, 5, 10, 1000, 20, [seeded], 0);
  assert.equal(R.shortRun([seeded], 20).greenLaps, 4);
});

test("shortRun: a counted-back result judges only the green laps inside it (#16717)", () => {
  const R = load({ active: () => true, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx({ netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} } }));
  const lead = { lap: 0, prog: 0 }, cars = [lead];
  const flagTo = (level) => { rc.apply({ level, sinceT: 0 }); rc.update(1 / 60); };
  const cross = () => R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  flagTo(0); cross(); cross();
  flagTo(2); flagTo(0); cross();             // lap 2 spoiled
  cross(); cross();                          // laps 3 and 4 green
  assert.equal(R.shortRun(cars, 20).greenLaps, 2);
  R.classify(cars, [], cars, [], new Map([[lead, { lap: 4, t: 300 }]]));
  assert.deepEqual({ ...R.shortRun(cars, 20) }, { laps: 3, greenLaps: 1, of: 20 });
});

test("green laps: a CAUTIONS off→on toggle between two safety cars cannot reuse a seq (#13094 m1)", () => {
  // setEnabled(false) resets race control; zeroing neutralSeq there let the second SC re-mint seq 1, so a lap
  // stamped at seq 1 after the first SC and spoiled by the second still counted green.
  const R = load({ active: () => true, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx({ netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} } }));
  const lead = { lap: 0, prog: 0 };
  const cars = [lead];
  const flagTo = (level) => { rc.apply({ level, sinceT: 0 }); rc.update(1 / 60); };
  const cross = () => R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  flagTo(0);
  cross(); cross(); cross();                 // lap 3: two green laps done
  assert.equal(lead.greenLaps, 2);
  flagTo(3); flagTo(0);                      // the first SC comes and goes…
  cross();                                   // …spoiling lap 3; lap 4 begins green
  assert.equal(lead.greenLaps, 2);
  rc.setEnabled(false); rc.setEnabled(true); // CAUTIONS off→on mid-lap
  flagTo(3); flagTo(0);                      // the second SC, inside lap 4
  cross();
  assert.equal(lead.greenLaps, 2, "the lap the second SC flew in is not green");
  cross();
  assert.equal(lead.greenLaps, 3, "…and the next clean lap counts");
});

test("green laps survive a red-flag restart's lap rewind without counting the re-run (#10446 F5)", () => {
  // game.js redFlagRestart sets c.lap = lapNew (the lap in progress is re-run
  // from the grid) and leaves the stamp alone; the red's seq bump spoils the
  // interrupted lap and shortRun clamps greenLaps to laps.
  const R = load({ active: () => true, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx({ netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} } }));
  const lead = { lap: 0, prog: 0 };
  const cars = [lead];
  const flagTo = (level) => { rc.apply({ level, sinceT: 0 }); rc.update(1 / 60); };
  const cross = () => R.lineTransition(lead, 995, 5, 10, 1000, 20, cars, 0);
  flagTo(0);
  cross(); cross(); cross(); cross();        // lap 4: three green laps done
  assert.equal(lead.greenLaps, 3);
  flagTo(4);
  lead.lap = 3;                              // redFlagRestart: the lap in progress is re-run
  flagTo(0);
  cross();                                   // the grid box to the line: lap 4 again
  assert.equal(lead.greenLaps, 3, "the interrupted lap is not green");
  assert.deepEqual({ ...R.shortRun(cars, 20) }, { laps: 3, greenLaps: 3, of: 20 });
  cross();
  assert.deepEqual({ ...R.shortRun(cars, 20) }, { laps: 4, greenLaps: 4, of: 20 });
  // A rewind below the count is clamped to the laps completed.
  lead.lap = 2;
  assert.equal(R.shortRun(cars, 20).greenLaps, 1);
});

test("#10588 C1/C4: SC and VSC ending messages go out while the flag is still up", () => {
  const notes = [];
  const announce = (text) => { notes.push(text); return true; };
  let hz = hazards(10, 2);
  const sc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ announce, ranked: [{ lap: 3 }] }));
  run(sc, 1);
  assert.equal(sc.info().level, 3);
  hz = hazards(0, 0);
  run(sc, 31);
  assert.equal(sc.info().level, 3, "still the safety car when the message goes out");
  assert.equal(notes.filter((m) => m === "SAFETY CAR IN THIS LAP").length, 1);
  // Review nit 6: the cue rides the snapshot (RETRY / replay load), so a loaded state neither re-speaks nor loses the lead.
  const snap = sc.snapshot();
  assert.equal(snap.caution.endCued, true);
  assert.ok(sc.load(snap) && sc.snapshot().caution.endNotBefore === snap.caution.endNotBefore, "load keeps the cue and its lead");
  run(sc, 16);
  assert.equal(sc.info().level, 0, "green only after the lead, so a pass is not free on the message");
  assert.equal(notes.filter((m) => m === "SAFETY CAR IN THIS LAP").length, 1);

  notes.length = 0;
  hz = hazards(6, 2);
  const vsc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ announce, ranked: [{ lap: 3 }] }));
  run(vsc, 1);
  assert.equal(vsc.info().level, 2);
  hz = hazards(0, 0);
  run(vsc, 1);
  assert.equal(vsc.info().level, 2, "VSC ENDING is not the green");
  assert.equal(notes.filter((m) => m === "VSC ENDING").length, 1);
  run(vsc, 6);
  assert.equal(vsc.info().level, 0);
});

test("#10588 C1/C4: a clear sample that comes back does not spend the ending message", () => {
  const notes = [];
  const announce = (text) => { notes.push(text); return true; };
  let hz = hazards(6, 2);
  const vsc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ announce, ranked: [{ lap: 3 }] }));
  run(vsc, 1);
  assert.equal(vsc.info().level, 2);
  hz = hazards(0, 0);
  run(vsc, 1);
  assert.equal(notes.filter((m) => m === "VSC ENDING").length, 1);
  assert.equal(vsc.info().level, 2);
  hz = hazards(6, 2);
  run(vsc, 2);
  assert.equal(vsc.info().level, 2, "the picture came back, so the flag stays a VSC");
  hz = hazards(0, 0);
  run(vsc, 1);
  assert.equal(notes.filter((m) => m === "VSC ENDING").length, 2, "the real end speaks again");
  assert.equal(vsc.info().level, 2);
});

test("#10588 TR3: Overtake is on in qualifying and off in a time trial", () => {
  const notes = [];
  const quali = load({ active: () => false, hazards: () => null }).create(makeCtx({
    session: "quali", timeTrial: false, ranked: [{ lap: 1 }], announce: (m) => notes.push(m),
  }));
  assert.equal(quali.otEnabled(), true, "LTCS: on from lap 1");
  const tt = load({ active: () => false, hazards: () => null }).create(makeCtx({
    session: "tt", timeTrial: true, ranked: [{ lap: 4 }],
  }));
  assert.equal(tt.otEnabled(), false, "time trial stays shut");
});

test("#10866 G022: a storm easing under a RED flag owes no SC-in cue when RED drops to green", () => {
  const r = stormHazardRace(20);                  // twenty hazards: RED (RED_MIN 16)
  r.adv(2);
  assert.equal(r.rc.level, 4, "a red flag on top of the storm SC");
  r.G.raceWeather = "rain";
  r.adv(1 / 60);
  assert.equal(r.rc.snapshot().wxR, 0, "no cue owed to a level above the SC");
  let guard = 0;
  while (r.rc.level && guard++ < 60) {
    r.adv(1);
    if (r.rc.takeRestart()) { r.setTotal(0); r.rc.clearHold(); }
  }
  assert.equal(r.rc.level, 0, "the restart brings the race back to GREEN");
  r.adv(3);
  assert.equal(stormIns(r.notes), 0, "no STORM EASING — SAFETY CAR IN THIS LAP under GREEN");
});

test("a penalty runs inside the post-finish wait without truncating corrected time", () => {
  const { finishDelay } = load(), POST_FINISH_CAP = 75;
  for (const net of [false, true]) {
    for (const penalty of [10, POST_FINISH_CAP + 5]) {
      const post = { solo: !net, net, since: -1 };
      const cars = [{ human: true, finished: true, finishT: 100, penalty }, { _nHuman: net }];
      const delay = t => finishDelay(cars, t, 3, 0, post);
      assert.equal(delay(100), 0);
      assert.equal(post[net ? "first" : "since"], 100);
      const end = 100 + Math.max(POST_FINISH_CAP, penalty);
      assert.equal(delay(end - 0.01), 0);
      assert.equal(delay(end), 0.1);
    }
  }
});

// #12246 (#11255 A5 decision A): practice keeps its cautions but tops out at VSC.
// G.practice is the truth (G.session stays "race"); twelve settled hazards is an
// SC in a race (SC_MIN 10, under RED_MIN 16).
test("#12246: a practice session caps an SC-worthy picture at VSC; a race still reaches SC", () => {
  const sc = () => ({ active: () => true, hazards: () => hazards(12, 2) });
  const fp = load(sc()).create(makeCtx({ session: "race", timeTrial: false, practice: true }));
  run(fp, 2);
  assert.equal(fp.info().level, 2, "practice holds the VSC");
  assert.equal(fp.info().cause, "VSC");
  const race = load(sc()).create(makeCtx({ session: "race", timeTrial: false, practice: false }));
  run(race, 2);
  assert.equal(race.info().level, 3, "the same picture in a race is a safety car");
  // RED is kept in practice (a blocked track still stops the session).
  const red = load({ active: () => true, hazards: () => hazards(20, 2) }).create(makeCtx({ session: "race", practice: true }));
  run(red, 1);
  assert.equal(red.info().level, 4, "practice still flies a red flag");
  // A networked practice swaps RED for SC, then the cap holds it at VSC.
  const net = load({ active: () => true, hazards: () => hazards(20, 2) }).create(makeCtx({
    session: "race", practice: true,
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution() {} },
  }));
  run(net, 1);
  assert.equal(net.info().level, 2, "networked practice: RED→SC is capped at VSC");
  // Quali and TT reset unchanged, practice flag or not.
  for (const over of [{ session: "quali", practice: true }, { timeTrial: true, practice: true }]) {
    const rc = load(sc()).create(makeCtx(over));
    run(rc, 2);
    assert.equal(rc.info().level, 0, JSON.stringify(over));
  }
});

test("#12246: a storm in practice holds a VSC, not an SC, and releases it when the storm eases", () => {
  const fp = stormHazardRace(0);
  fp.G.practice = true;
  fp.adv(1);
  assert.equal(fp.rc.level, 2, "storm in practice: VSC");
  assert.ok(fp.notes.includes("STORM — VIRTUAL SAFETY CAR"), JSON.stringify(fp.notes));
  assert.ok(!fp.notes.some((m) => /SAFETY CAR DEPLOYED|BEHIND THE SAFETY CAR/.test(m)), "no SC announce in practice");
  fp.G.raceWeather = "dry";
  fp.adv(2);
  assert.equal(fp.rc.level, 0, "the VSC comes in once the storm eases");
  assert.ok(fp.notes.includes("VSC ENDING"), "the VSC end cue, not the SC-in cue");
  assert.equal(stormIns(fp.notes), 0, "no SAFETY CAR IN THIS LAP cue for a VSC hold");
  const race = stormHazardRace(0);
  race.adv(1);
  assert.equal(race.rc.level, 3, "the same storm in a race is a safety car");
});

test("#14989 R1: an end call made after the minimum hold still leads the green by END_LEAD_S", () => {
  for (const [name, total, level, heldS, msg] of [
    ["safety car", 10, 3, 50, "SAFETY CAR IN THIS LAP"],
    ["VSC", 6, 2, 20, "VSC ENDING"],
  ]) {
    const notes = [];
    let hz = hazards(total, 2);
    const rc = load({ active: () => true, hazards: () => hz })
      .create(makeCtx({ announce: (text) => { notes.push(text); return true; }, ranked: [{ lap: 3 }] }));
    run(rc, heldS);
    assert.equal(rc.info().level, level, name);
    assert.equal(notes.includes(msg), false, `${name}: no call while the hazard is out`);
    hz = hazards(0, 0);
    let cueT = -1, greenT = -1;
    for (let i = 0; i < 30 * 60 && greenT < 0; i++) {
      rc.update(1 / 60);
      if (cueT < 0 && notes.includes(msg)) cueT = i / 60;
      if (rc.info().level < 2) greenT = i / 60;
      if (cueT >= 0 && i / 60 <= cueT + 1) assert.equal(rc.info().level, level, `${name}: still up 1 s after the call`);
    }
    assert.ok(cueT >= 0 && cueT < 1, `${name}: called as soon as the picture clears (${cueT})`);
    assert.ok(greenT - cueT >= 14.9 && greenT - cueT <= 15.5, `${name}: green ${(greenT - cueT).toFixed(2)} s after the call`);
    assert.equal(notes.filter((m) => m === msg).length, 1, name);
  }
});

test("#14989 R4: a VSC already called ENDING that a storm turns into a safety car is not in restart mode", () => {
  let hz = hazards(6, 2);
  const { RaceControl } = loadStormControl({ active: () => true, hazards: () => hz });
  const saved = new Map([["caution", true]]);
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceT: 30, raceWeather: "dry", announce: () => true,
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
  const rc = RaceControl.create(G);
  const adv = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) { G.raceT += 1 / 60; rc.update(1 / 60); } };
  adv(76);
  assert.equal(rc.info().level, 2);
  assert.equal(rc.snapshot().caution.endCued, true, "the cap lead has called VSC ENDING");
  G.raceWeather = "storm";
  adv(1);
  assert.equal(rc.info().level, 3, "the storm safety car");
  assert.equal(rc.snapshot().caution.endCued, false, "the VSC's end call does not carry into the safety car");
  assert.equal(RaceControl.scSkill.live().restart, false, "the queue forms; nobody is restarting");
  adv(30);
  assert.equal(rc.info().level, 3);
  assert.equal(RaceControl.scSkill.live().restart, false);
});

test("#14989 R10: a leader that crossed the line under the red gets OVERTAKE back at its first crossing after the restart", () => {
  let hz = hazards(16, 2);
  const leader = { lap: 5 };
  const rc = load({ active: () => true, hazards: () => hz }).create(makeCtx({ ranked: [leader] }));
  run(rc, 1);
  assert.equal(rc.info().level, 4);
  leader.lap = 6;   // 25 m short of the line at 55 m/s when the flag came out: it crosses while slowing
  hz = hazards(0, 0);
  run(rc, 14);
  assert.equal(rc.info().level, 0);
  assert.equal(rc.takeRestart(), true);
  leader.lap = 4;   // redFlagRestart: the lap at the flag (5) is re-run from the grid, so lap - 1
  rc.rewound(leader.lap);
  assert.equal(rc.otEnabled(), false, "held off from the grid");
  leader.lap = 5;
  assert.equal(rc.otEnabled(), true, "re-enabled at the first crossing, not a lap later");
});

// ── THE PER-STEP FIELD WALKS (#15005 R1-4, R1-5, R2-24). Each was cut to one a step. The old bodies are spliced
// back into the shipped source and both versions run the same seeded races: every value must be identical.
{
const splice = (src, from, to) => {
  assert.equal(src.split(from).length, 2, `one site to splice: ${from.slice(0, 60)}`);
  return src.replace(from, () => to);
};
function loadSrc(src) {   // a spliced source never reports as the file's coverage
  const ctx = withM4(vm.createContext({ Math, JSON, Object, Array, String, Number, isNaN, isFinite, console }));
  seedLog(ctx);
  vm.runInContext(src, ctx, { filename: absSrc("js/race/race-control.js#spliced") });
  return vm.runInContext("RaceControl", ctx);
}
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

// scQueueFrac before #15005: both walks on every call.
const OLD_LEADER = `if (leader && outOr(leader, skip)) {
      leader = null;
      for (const o of cars) if (!outOr(o, skip) && (!leader || snapProg(o) > snapProg(leader))) leader = o;
    }`;
const OLD_STAMP = `if (scLive.on && cars) {
      scLive.cars = cars; scLive.total = total; scLive.lapped = false;
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i];
        if (!o || isOut(o)) { if (o) o._scWeave = 0; continue; }
        if (lappedOf(o, leader)) scLive.lapped = true;
        if (o.human) {
          const steer = Math.abs(o.steerCommand || 0);
          o._scWeave = steer >= WEAVE_STEER ? Math.min(1, steer) : 0;
        } else o._scWeave = AI_WEAVE;
      }
    }`;
const open = splice(CONTROL_SRC, "return { RED: 4,", "return { RED: 4, scLive,");
const oldQueue = splice(splice(open,
  "if (leader && outOr(leader, skip)) leader = queueLeader(cars, total, skip);", OLD_LEADER),
  "if (scLive.on && cars) stampField(c, cars, total, leader);", OLD_STAMP);

/** One seeded safety-car race through `R`, stepped the way game.js steps it; the full trace and the visits. */
function scRace(R, seed) {
  const rnd = rng(seed), total = 5793.4, vTop = 83.3, n = 2 + Math.floor(rnd() * 21), laps = 3 + Math.floor(rnd() * 40);
  let outReads = 0;
  const cars = [];
  for (let i = 0; i < n; i++) {
    let retired = false;
    const prog = rnd() < 0.15 && i ? cars[i - 1].prog : laps * total + rnd() * 900 - (rnd() < 0.2 ? total * (rnd() < 0.5 ? 1 : 2) : 0);
    cars.push({ prog, _snapProg: NaN, speed: 30, human: rnd() < 0.15, finished: false, lane: rnd() < 0.15,
      steerCommand: undefined, _scWeave: 0, get retired() { outReads++; return retired; }, set retired(v) { retired = v; } });
  }
  const live = R.scLive, trace = [], skip = (o) => o.lane;
  live.on = true;
  for (let step = 0; step < 40; step++) {
    if (step === 12) live.unlap = true;
    if (step === 25) { live.restart = true; live.cueSet = false; live.restartU = rnd(); }
    if (rnd() < 0.05) cars[Math.floor(rnd() * n)].retired = true;      // the sweep before the car loop
    for (const c of cars) c._snapProg = rnd() < 0.003 ? NaN : c.prog;  // an unstamped car: the plain walks
    const ranked = cars.filter((c) => !c.retired).sort((a, b) => b.prog - a.prog);
    if (!ranked.length) break;
    R.beginLineStep(cars);
    const order = rnd() < 0.1 ? [...cars].reverse() : cars;              // a caller out of cars[] order
    for (const c of order) {
      trace.push(c._scWeave);                                          // the tyre model reads it here
      if (c.retired || c.finished) { c.steerCommand = rnd() - 0.5; continue; }
      if (rnd() < 0.15) { c.steerCommand = rnd() * 2 - 1; continue; }  // running, but it asks nothing (net-owned, a takeover)
      if (rnd() < 0.1) c.lane = !c.lane;                               // into or out of the lane, mid-loop
      trace.push(R.scQueueFrac(c, cars, total, ranked[0], vTop, skip), live.lapped, live.cueProg, live.aiPace);
      c.steerCommand = rnd() * 2 - 1;
      c.prog += rnd() * 1.5;
      if (rnd() < 0.004) c.retired = true;                             // out in its own update, after its call
      if (rnd() < 0.004) c.finished = true;
    }
    trace.push(live.lapped, ...cars.map((c) => c._scWeave));           // what syncScSkill and the next step see
  }
  return { trace, outReads };
}

test("scQueueFrac: one field stamp and one leader order a step answer exactly what a walk per call did", () => {
  const old = loadSrc(oldQueue), now = loadSrc(open);
  let before = 0, after = 0, lapped = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const was = scRace(old, seed), is = scRace(now, seed);
    // The two modules' live bags start each race alike.
    for (const R of [old, now]) Object.assign(R.scLive, { on: false, unlap: false, restart: false, cueSet: false, cueProg: 0, lapped: false });
    assert.deepEqual(is.trace, was.trace, `seed ${seed}`);
    before += was.outReads; after += is.outReads;
    if (was.trace.includes(true)) lapped++;
  }
  assert.ok(lapped > 50, `anti-vacuity: races with a lapped car: ${lapped}`);
  assert.ok(after < before * 0.6, `out() reads ${before} -> ${after}`);
});

test("scQueueFrac: a full field is stamped about three times a step, not once per car", () => {
  const writes = (src) => {
    const R = loadSrc(src), total = 5000;
    let n = 0;
    const cars = Array.from({ length: 22 }, (_, i) => ({ prog: 20000 - i * 12, _snapProg: 20000 - i * 12, human: i === 8,
      retired: false, finished: false, get _scWeave() { return 0; }, set _scWeave(v) { n++; } }));
    R.scLive.on = true;
    R.beginLineStep(cars);
    for (const c of cars) R.scQueueFrac(c, cars, total, cars[0], 83);
    return n;
  };
  assert.equal(writes(oldQueue), 22 * 22);
  assert.ok(writes(open) <= 3 * 22, `${writes(open)} stamps`);
});

// finishDelay and finishPending before #15005: two walks.
const O = (() => {
  const CAP = 75, isOut = (c) => !!(c.finished || c.retired);
  const classifiedT = (c, at) => (at === undefined ? c.finishT : at) + (c.penalty || 0);
  function finishPending(cars, raceT, lapsTarget, raceT0) {
    if (raceT - (raceT0 > 0 ? raceT0 : 0) > 360 * lapsTarget) return false;
    let running = false, pending = false;
    for (let i = 0, n = cars ? cars.length : 0; i < n; i++) {
      const c = cars[i]; if (!c) continue;
      if (!isOut(c)) running = true;
      if (c.finished && !c.retired && raceT < classifiedT(c, c.finishT || 0)) pending = true;
    }
    return running && pending;
  }
  function finishDelay(cars, raceT, lapsTarget, raceT0, post) {
    const ran = raceT - (raceT0 > 0 ? raceT0 : 0);
    let anyHuman = false, humansDone = true, anyFinished = false, running = false, humanFinished = false;
    for (let i = 0, n = cars ? cars.length : 0; i < n; i++) {
      const c = cars[i]; if (!c) continue;
      if (c.finished) anyFinished = true;
      else if (!c.retired) running = true;
      if (!c.human && !c._nHuman) continue;
      anyHuman = true;
      if (c.finished && !c.retired) humanFinished = true;
      if (!isOut(c)) humansDone = false;
    }
    const pending = finishPending(cars, raceT, lapsTarget, raceT0);
    const done = anyHuman && humansDone;
    if (post && (post.solo || !pending)) {
      if (!done) post.since = -1;
      else if (post.since < 0) post.since = raceT;
    }
    if (post?.net) {
      if (!humanFinished) post.first = -1;
      else if (!(post.first >= 0)) post.first = raceT;
    }
    if (pending) return 0;
    if (done && post?.solo && running) return raceT - post.since < CAP ? 0 : 0.1;
    if (humanFinished && !done && post?.net) return raceT - post.first < CAP ? 0 : 0.1;
    if (done) return 2.2;
    if (!anyHuman && anyFinished) return 3.5;
    if (ran > 360 * lapsTarget) return 0.1;
    return 0;
  }
  return { finishPending, finishDelay };
})();

test("finishDelay settles in one walk with the two-walk answer, post bag included", () => {
  const R = load({ active: () => false });
  const seen = new Set();
  for (let seed = 1; seed <= 3000; seed++) {
    const rnd = rng(seed), laps = 1 + Math.floor(rnd() * 2), T0 = rnd() < 0.2 ? 500 : 0;
    const cars = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => rnd() < 0.03 ? null
      : { human: rnd() < 0.25, _nHuman: rnd() < 0.1, finished: false, retired: false, penalty: rnd() < 0.3 ? 5 : undefined });
    const mode = rnd(), post = mode < 0.2 ? undefined : { solo: mode < 0.6, net: mode >= 0.6 && mode < 0.9, since: -1 };
    const a = post && { ...post }, b = post && { ...post };
    for (let step = 0, t = T0 + rnd() * 330 * laps; step < 25; step++, t += rnd() * 12) {
      for (const c of cars) {
        if (c && !c.finished && rnd() < 0.08) { c.finished = true; if (rnd() < 0.95) c.finishT = t; }
        if (c && rnd() < 0.02) c.retired = true;
      }
      const want = O.finishDelay(cars, t, laps, T0, a);
      assert.equal(R.finishDelay(cars, t, laps, T0, b), want, `seed ${seed} step ${step}`);
      assert.equal(R.finishPending(cars, t, laps, T0), O.finishPending(cars, t, laps, T0));
      assert.deepEqual(b, a, `post, seed ${seed} step ${step}`);
      seen.add(want);
    }
  }
  assert.deepEqual([...seen].sort(), [0, 0.1, 2.2, 3.5], "anti-vacuity: every answer was reached");
  let visits = 0;
  const field = new Proxy(Array.from({ length: 22 }, () => ({})), { get: (t, k) => { if (/^\d+$/.test(String(k))) visits++; return t[k]; } });
  R.finishDelay(field, 10, 3, 0, { solo: true, since: -1 });
  assert.equal(visits, 22, "one walk of the field");
});
}

test("#16674: beginLineStep marks every car at VSC and SC, leaves yellow unmarked, and clears on green", () => {
  const R = load({ active: () => false, hazards: () => hazards(0, 0) });
  const rc = R.create(makeCtx());
  const cars = [{ human: true }, { human: false }];
  rc.hold(1, "YELLOW"); run(rc, 0.1);
  R.beginLineStep(cars);
  assert.equal(cars[0]._scCaution || 0, 0, "a local yellow is not a tyre-saving caution");
  assert.equal(cars[1]._scCaution || 0, 0);
  rc.hold(2, "VSC"); run(rc, 0.1);
  R.beginLineStep(cars);
  assert.equal(cars[0]._scCaution, 1, "VSC marks the player");
  assert.equal(cars[1]._scCaution, 1, "VSC marks a rival");
  rc.hold(3, "SAFETY CAR"); run(rc, 0.1);
  R.beginLineStep(cars);
  assert.equal(cars[0]._scCaution, 1, "the safety car marks the player");
  assert.equal(cars[1]._scCaution, 1, "the safety car marks a rival");
  rc.hold(0); run(rc, 0.1);
  R.beginLineStep(cars);
  assert.equal(cars[0]._scCaution, 0, "green clears the player mark");
  assert.equal(cars[1]._scCaution, 0, "green clears the rival mark");
});
