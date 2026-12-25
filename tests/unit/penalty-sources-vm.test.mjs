/* penalty-sources-vm.test.mjs — PIN (#7930 member 1, #7506 phase 1): the five writers of c.penalty, as they are.
 * For each source: the seconds it adds, the reason text it records (or the absence of one), and the classified clock
 * (finishT + penalty, RaceControl.finishOrder) that the seconds reach. #7506 phases 3 and 4 (one writer, classifiedT)
 * must leave this table byte-identical unless the PR names the diff; "Every penalty carries a reason" turns the
 * `why: null` row below into a named intended change.
 *   1 track limits   game.js updateCar, 4th strike and each after   +5  "track limits"
 *   2 caution pass   game.js scPassCall                             +10 "overtaking under caution"
 *   3 blue flags     game.js blueFlagCall                           +5  "ignoring blue flags"
 *   4 false start    jump-start-penalty.js fine()                   +5  "false start"
 *   5 suspended race sporting-regs.js applyCompoundRule             +30 "one dry compound (race suspended)"
 * Every source now writes through SportingRegs.addPenalty (#7930 PR B). Intended diffs there, orchestrator-approved:
 * row 5's reason (was null; Done-when 2 "every penalty carries a reason") and SportingRegs in gameCalls()' context.
 * Run: node --test tests/unit/penalty-sources-vm.test.mjs   (~10 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza", carMeshes: false }); });
after(() => { if (g) g.close(); });

// game.js's own scPassCall / blueFlagCall, run on a stub player (as tests/unit/penalty-why.test.mjs does), with the
// game's own SportingRegs: both write through the one ledger, SportingRegs.addPenalty (#7930 PR B, intended harness diff).
function gameCalls() {
  const src = [symbolSource("function scPassCall("), symbolSource("function blueFlagCall(")].join("\n");
  const ctx = {
    player: { penalty: 0, penaltyWhy: null, lap: 3 }, resultT: 9, soundOn: false,
    Log: { info() {} }, announce() {}, raceCtl: { level: 3 }, scWatch: { info: () => ({ owed: 0 }) },
    SportingRegs: vm.runInContext("SportingRegs", g.ctx, { filename: "penalty-sources-vm:snippet" }),
  };
  vm.createContext(ctx);
  vm.runInContext(src + "\nthis.sc = scPassCall; this.blue = blueFlagCall;", ctx, { filename: absSrc(GAME_REL) });
  return ctx;
}

function overtakingPassCalls() {
  const announced = [];
  const src = [
    symbolSource("function penLap("),
    symbolSource("function yellowPassCall("),
    symbolSource("function scPassCall("),
  ].join("\n");
  const ctx = {
    player: { penalty: 0, penaltyWhy: null, lap: 3, local: false, finished: false },
    resultT: 9, soundOn: false,
    Log: { info() {} },
    announce: (...args) => { announced.push(args); },
    raceCtl: { level: 3 },
    yellowWatch: { info: () => ({ owed: 0 }) },
    scWatch: { info: () => ({ owed: 0 }) },
    SportingRegs: vm.runInContext("SportingRegs", g.ctx, { filename: "penalty-sources-vm:snippet" }),
    netPlay: { active: () => false, reportLap: () => {}, penWire: () => ({}) },
    GameAudio: { penalty() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(src + "\nthis.yellow = yellowPassCall; this.sc = scPassCall;", ctx, { filename: absSrc(GAME_REL) });
  return { ctx, announced };
}

/** Each source -> a car carrying exactly that source's penalty, from the real code path. */
const SOURCES = {
  "track limits": async () => {
    await g.race("monza", "day", "dry", { laps: 5 });
    const { G, apex: a } = g; a.go(); g.step(120);
    const P = G.player;
    for (let k = 0; k < 5 && !(P.penalty > 0); k++) {   // one trip off = one strike; the 4th pays
      a.jump(0.3, 20, 30); P.offCut = false; P.offT = 0;
      for (let i = 0; i < 150; i++) g.step(1);
    }
    return { seconds: P.penalty, why: P.penaltyWhy };
  },
  "caution pass": async () => {
    const c = gameCalls(); c.sc({ type: "pen", sec: 10 });
    return { seconds: c.player.penalty, why: c.player.penaltyWhy };
  },
  "blue flags": async () => {
    const c = gameCalls(); c.blue({ type: "pen", sec: 5 });
    return { seconds: c.player.penalty, why: c.player.penaltyWhy };
  },
  "false start": async () => {   // a fresh boot: the 5 s must be the grid's, not a car carried over from a strike test
    const g2 = await createGame({ track: "monza", carMeshes: false });
    try {
      const a = g2.apex, before = g2.G.cars;
      assert.ok(a.race("monza", "day", "dry"), "race() started");
      await settle(() => g2.G.cars !== before && a.info().state === "count", 30_000);
      a.setInput({ steer: 0, throttle: true });
      for (let i = 0; i < 10; i++) a.step(1 / 60, 1);
      for (let i = 0; i < 600 && a.info().state !== "race"; i++) a.step(1 / 60, 1);
      a.clearInput();
      assert.equal(a.info().state, "race", "anti-vacuity: the lights went out");
      return { seconds: g2.G.player.penalty, why: g2.G.player.penaltyWhy };
    } finally { g2.close(); }
  },
  "suspended race": async () => {
    const SR = vm.runInContext("SportingRegs", g.ctx, { filename: "penalty-sources-vm:snippet" });
    const c = { finished: true, retired: false, tyreLog: [{ code: "M" }], compoundShortAtFinish: true, penalty: 0, penaltyWhy: null };
    SR.applyCompoundRule([c], { applies: true, suspended: true });
    return { seconds: c.penalty, why: c.penaltyWhy };
  },
};

const GOLDEN = {
  "track limits":   { seconds: 5,  why: "track limits" },
  "caution pass":   { seconds: 10, why: "overtaking under caution" },
  "blue flags":     { seconds: 5,  why: "ignoring blue flags" },
  "false start":    { seconds: 5,  why: "false start" },
  "suspended race": { seconds: 30, why: "one dry compound (race suspended)" },   // null until #7930 PR B
};

test("yellowPassCall announces the overtaking-under-yellow penalty on penalty-hit (#14894)", () => {
  const { ctx, announced } = overtakingPassCalls();
  ctx.yellow({ type: "penalty", n: 1, sec: 5 });
  assert.equal(announced.length, 1);
  assert.deepEqual(announced[0].slice(0, 3), ["+5s PENALTY — OVERTAKING UNDER YELLOW", 3, "penalty-hit"]);
});

test("scPassCall announces the overtaking-under-caution penalty on penalty-hit (#14894)", () => {
  const { ctx, announced } = overtakingPassCalls();
  ctx.sc({ type: "penalty", n: 1, sec: 10 });
  assert.equal(announced.length, 1);
  assert.deepEqual(announced[0].slice(0, 3), ["+10s PENALTY — OVERTAKING UNDER CAUTION", 3, "penalty-hit"]);
});

for (const [name, run] of Object.entries(SOURCES)) {
  test(`penalty source "${name}": seconds, reason and classified clock`, async () => {
    const got = await run();
    assert.deepEqual(got, GOLDEN[name]);
    // The classified clock: the penalised car (finishT 100) sits exactly where 100 + seconds says.
    const RC = vm.runInContext("RaceControl", g.ctx, { filename: "penalty-sources-vm:snippet" });
    const base = { finished: true, retired: false, lap: 5, finishT: 100, penalty: got.seconds };
    const before_ = { finished: true, retired: false, lap: 5, finishT: 100 + got.seconds - 0.1, penalty: 0 };
    const after_ = { finished: true, retired: false, lap: 5, finishT: 100 + got.seconds + 0.1, penalty: 0 };
    assert.ok(RC.finishOrder(before_, base) < 0, `${name}: a car 0.1 s inside the penalised clock is classified ahead`);
    assert.ok(RC.finishOrder(base, after_) < 0, `${name}: a car 0.1 s outside it is classified behind`);
  });
}
