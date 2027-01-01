/* lap-retry-vm.test.mjs — RETRY LAP (js/race/lap-retry.js, #6965, #6920 U4.5):
 * a solo Time Trial goes back to the flying-start drop-in AT ONCE, on the real
 * game in the Node VM.
 *
 * WHAT IT PROVES. FlyingStart's drop callback captures the world through SimState
 * in the frame the car is placed; retry() restores it byte for byte (the player's
 * primitive fields, raceT, the sim RNG stream position and the sector state,
 * sector validity included: #7397 D2 A, #7931 member 3; FINAL LAP latch: #14962),
 * re-runs the HANDOVER_S run-up, and never rebuilds the grid or re-enters the
 * countdown. A fresh flying start on the same seed lands on the same digest, and
 * the same 10 s of input after two retries ends on the same digest.
 *
 * Run: node --test tests/unit/lap-retry-vm.test.mjs   (one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
import { makeDom } from "../helpers/mini-dom.mjs";

const require = createRequire(import.meta.url);
const { createGame, loadJs } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

const FRAME_MS = 50;
let clock = 0;
function pump(n) {
  if (!clock) clock = g.sandbox.performance.now();
  for (let i = 0; i < n; i++) { clock += FRAME_MS; g.pumpFrame(clock); }
}
const LR = () => vm.runInContext("LapRetry.current()", g.ctx);   // a literal snippet, never a source load
const LAP = () => vm.runInContext("LapRecord.current()", g.ctx);   // game.js lapRec
const SV = () => LAP().sectorValid;
const RUNTIME = () => new Set(vm.runInContext("SimState.RUNTIME", g.ctx));

/** The player's primitive fields (SimState's RUNTIME set excluded), the clock, the RNG and the sectors. */
function digest() {
  const skip = RUNTIME(), p = g.G.player, car = {};
  for (const k of Object.keys(p).sort()) {
    const v = p[k];
    if (skip.has(k)) continue;
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") car[k] = Object.is(v, -0) ? "-0" : v;
  }
  return JSON.stringify({ car, raceT: g.G.raceT, rng: [g.G.simSeed(), g.G.simSeed(undefined, true)],
    sectorIdx: g.G.sectorIdx, sectorStartT: g.G.sectorStartT, sectorValid: SV(), state: g.G.state });
}
function firstDiff(a, b) {
  const A = JSON.parse(a), B = JSON.parse(b);
  for (const k of new Set([...Object.keys(A.car), ...Object.keys(B.car)])) if (!Object.is(A.car[k], B.car[k])) return `.${k}: ${A.car[k]} vs ${B.car[k]}`;
  for (const k of Object.keys(A)) if (k !== "car" && JSON.stringify(A[k]) !== JSON.stringify(B[k])) return `${k}: ${JSON.stringify(A[k])} vs ${JSON.stringify(B[k])}`;
  return null;
}
const same = (a, b, m) => assert.ok(a === b, m + " — first diff " + firstDiff(a, b));

async function freshTT(seed) {
  try { g.apex.clearInput(); } catch (_) {}
  g.G.simSeed(seed);
  const before = g.G.cars;
  assert.ok(g.apex.tt("monza", "day"), "tt() starts");
  assert.ok(await g.settle(() => g.G.cars !== before && g.G.state === "count", 4000), "the TT grid is built");
  // The first countdown frame arms FlyingStart and drops the car in. pumpFrame runs a whole
  // frame, so the capture (inside flyingStart.update) is followed by that frame's other work:
  // the digest we compare against is the one retry() reaches, read right after it.
  pump(1);
  assert.equal(g.G.state, "race", "a flying start: green in the drop-in frame");
  assert.equal(g.G.flyingStart.active(), true, "the AI holds the run-up");
  assert.ok(LR() && LR().hasSnapshot(), "the drop-in was captured");
}
const drive = () => g.apex.rollout({ seconds: 10, input: { steer: 0.03, throttle: true } });

test("RETRY LAP drops the player's energy-plan stamps once per retry, after the restore (#11699 R8)", () => {
  // A stub world: SimState, FlyingStart and EnergyPlan are spies, so the count is exact.
  const calls = [];
  const ctx = vm.createContext({ Log: { info() {} } });
  ctx.SimState = { capture: () => ({}), restore: () => calls.push("restore") };
  ctx.EnergyPlan = { rewound: (c) => calls.push(c) };
  loadJs(ctx, "js/race/lap-retry.js");
  const player = { id: "p" };
  const G = { timeTrial: true, state: "race", player, cars: [player], track: {}, sectorLast: [] };
  const lr = ctx.LapRetry.create(G, { flyingStart: { rearm: () => calls.push("rearm") }, recompute: () => calls.push("recompute") });
  assert.equal(lr.capture(), true);
  for (let i = 1; i <= 2; i++) {
    calls.length = 0;
    assert.equal(lr.retry(), true, "retry " + i);
    assert.deepEqual(calls, ["restore", player, "recompute", "rearm"], "retry " + i + ": rewound(player) once, after the restore and before rearm");
  }
});

/** LapRetry over spies, a fake clock and mini-dom's #hud. */
function offerRig(over = {}) {
  const dom = makeDom(), hud = dom.document.createElement("div"); hud.id = "hud"; dom.document.body.appendChild(hud);
  const log = [], said = [], timers = new Map(); let id = 0;
  const ctx = vm.createContext({ document: dom.document, Log: { info() {} }, setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clearTimeout: (t) => timers.delete(t) });
  ctx.SimState = { capture: () => ({}), restore: () => log.push("restore") };
  ctx.EnergyPlan = { rewound() {} };
  loadJs(ctx, "js/race/lap-retry.js");
  const player = { id: "p", lap: 1 };
  const G = { timeTrial: true, state: "race", player, cars: [player], track: {}, sectorLast: [], els: { hud },
    announce: (...a) => { said.push(a); return true; }, ...over };
  const lr = ctx.LapRetry.create(G, { flyingStart: { rearm: () => log.push("rearm") }, recompute() {} });
  lr.capture();
  return { lr, G, player, log, said, timers, btn: () => hud.querySelector("#hud-retry"), up: () => { const b = hud.querySelector("#hud-retry"); return !!b && !b.hidden; } };
}

test("a spoiled time-trial lap names its cause, and offers RETRY for four seconds (#16327)", () => {
  for (const [cause, word] of [["off", "OFF TRACK"], ["rescue", "RESCUED"], ["crash", "CRASH"], ["pit", "PIT LANE"]]) {
    const r = offerRig();
    assert.equal(r.lr.cause(), null);
    assert.equal(r.up(), false, "no button on a clean lap");
    assert.equal(r.lr.spoiled(cause), true);
    assert.equal(r.said[0][0], word + ": LAP WON'T COUNT");
    assert.equal(r.lr.cause(), word, "the card reads the same words");
    assert.equal(r.up(), true);
    assert.deepEqual([r.btn().textContent, r.btn().tagName], ["RETRY", "BUTTON"]);
    const t = [...r.timers.values()];
    assert.deepEqual(t.map((x) => x.ms), [4000], "one timer, no per-frame work");
    t[0].fn();
    assert.equal(r.up(), false, "it goes away on its own");
    assert.deepEqual(r.log, [], "and retries nothing");
    assert.equal(r.lr.cause(), word, "the reason outlives the button");
  }
});

test("one tap on RETRY runs the instant retry once and puts the button away (#16327)", () => {
  for (const touch of [false, true]) {
    const r = offerRig();
    r.lr.spoiled("off");
    const b = r.btn();
    if (touch) b.onpointerup({ pointerType: "touch" }); else b.onpointerup({ pointerType: "mouse" });
    b.onclick();
    assert.deepEqual(r.log, ["restore", "rearm"], "one retry" + (touch ? ", though iOS sends pointerup and click" : ""));
    assert.equal(r.up(), false);
    assert.equal(r.timers.size, 0);
    assert.equal(r.lr.cause(), null, "a fresh lap has no fault");
  }
});

test("a lap is spoiled once: the first cause stands, the next lap gets its own (#16327)", () => {
  const r = offerRig();
  r.lr.spoiled("off"); r.lr.spoiled("rescue");
  assert.deepEqual([r.said.length, r.lr.cause(), r.timers.size], [1, "OFF TRACK", 1]);
  r.player.lap = 2; r.lr.spoiled("crash");
  assert.deepEqual([r.said.length, r.lr.cause()], [2, "CRASH"]);
  const still = r.said[1][3];
  assert.equal(still(), true);
  r.player.lap = 3; assert.equal(still(), false, "a queued line is dropped at the line: the next lap counts");
  const rewound = offerRig(); rewound.lr.spoiled("off"); rewound.lr.invalidate(); rewound.lr.spoiled("rescue");
  assert.deepEqual([rewound.said.length, rewound.lr.cause()], [2, "RESCUED"], "a coach rewind replaced the lap: its next fault speaks");
  const runUp = offerRig(); runUp.player.lap = 0; runUp.lr.spoiled("off");
  assert.deepEqual([runUp.said[0][0], runUp.up(), runUp.lr.cause()], ["OFF TRACK", false, null], "the run-up: the line clears it");
});

test("RETRY is offered only where the instant retry is allowed (#16327)", () => {
  const race = offerRig({ timeTrial: false });
  assert.equal(race.lr.spoiled("off"), false, "not a time trial: the caller speaks");
  assert.deepEqual([race.said.length, race.up()], [0, false]);
  const online = offerRig({ netPlay: { active: () => true } });
  online.lr.spoiled("crash");
  assert.equal(online.up(), false, "never online");
  const stale = offerRig(); stale.lr.invalidate(); stale.lr.spoiled("off");
  assert.deepEqual([stale.up(), stale.lr.cause()], [false, "OFF TRACK"], "no drop-in to go back to: the reason, no button");
});

test("RETRY LAP restores the drop-in byte for byte, replays the same 10 s, and never rebuilds the session", async () => {
  await freshTT(42);
  const cars = g.G.cars;
  assert.equal(cars.length, 1, "a TT grid is the player alone");
  assert.equal(LR().canRetry(), true);
  // D0: the world retry() puts back. Taken through retry() so the comparison is restore-vs-restore.
  assert.ok(LR().retry());
  const d0 = digest();
  assert.equal(g.G.flyingStart.active(), true, "the run-up is re-armed");

  const stageNames = () => JSON.stringify((g.apex.raceEntryStages() || { stages: [] }).stages.map((x) => x.n + ":" + x.ms));
  const stages = stageNames();
  drive();
  const d1 = digest();
  assert.notEqual(d1, d0, "10 s of driving moved the car");

  const t0 = performance.now();
  assert.ok(LR().retry(), "retry from mid-lap");
  const wall = performance.now() - t0;
  same(digest(), d0, "the retry is back at the drop-in");
  assert.ok(wall < 1000, "the retry is instant (" + wall.toFixed(0) + " ms)");
  assert.equal(g.G.cars, cars, "no makeCars: startRace did not run");
  assert.equal(g.G.state, "race", "no countdown re-entry");
  assert.equal(g.G.player.human, false, "the AI holds the run-up again");
  assert.equal(stageNames(), stages, "no race-entry stage (no loadTrackStepped) was recorded");

  drive();
  same(digest(), d1, "the same 10 s of input after a retry ends on the same digest");

  // A fresh flying start on the same seed drops in at the same digest.
  await freshTT(42);
  assert.ok(LR().retry());
  same(digest(), d0, "a fresh flying start on seed 42 is the same lap");
});

test("the TT session survives: lap list and best are kept; outside a TT the button is off", async () => {
  await freshTT(42);
  g.G.player.best = 81.234;   // a lap already set this session
  g.G.player.lastLap = 82.5;
  g.G.sectorLast.splice(0, 3, 27.1, 28.2, 27.2);
  const laps = g.G.ttLaps;
  drive();
  assert.ok(LR().retry());
  assert.equal(g.G.player.best, 81.234, "the session best is kept forward");
  assert.equal(g.G.player.lastLap, 82.5, "the HUD LAST lap is kept forward");
  assert.deepEqual([...g.G.sectorLast], [27.1, 28.2, 27.2], "…and the last splits");
  assert.equal(g.G.ttLaps, laps, "lapRec.ttLaps is not reset");
  assert.ok(LR().hasSnapshot(), "and can be retried again");
  LR().invalidate();
  assert.equal(LR().canRetry(), false, "a coach rewind drops the stale drop-in");

  // A plain race: no drop-in, no retry.
  g.G.timeTrial = false;
  await g.race("monza");
  assert.equal(LR().canRetry(), false, "a race never offers RETRY LAP");
  assert.equal(LR().retry(), false);
});

// #15098: the snapshot holds the track and the grid, so MENU must let go of it.
test("RETRY LAP survives a mid-session hand-over and is dropped by QUIT TO MENU", async () => {
  await freshTT(42);
  g.apex.go();   // FlyingStart.stop() while the session lives on
  assert.ok(LR().hasSnapshot(), "the live time trial keeps its drop-in");
  assert.ok(LR().retry(), "RETRY LAP still works");
  g.G.quitToMenu();
  assert.equal(g.G.state, "menu");
  assert.equal(LR().hasSnapshot(), false, "MENU drops the snapshot");
  await freshTT(42);
  assert.ok(LR().retry(), "the next time trial captures its own");
});

// #7931 member 3 (#7397 D2 A): lapRec.sectorValid is a SimState part. Before it,
// a reversed sector entry after the drop-in left the retried lap's first split
// unscored (the KNOWN GAP lap-retry.js carried).
test("RETRY LAP restores sector validity", async () => {
  await freshTT(42);
  assert.ok(LR().retry());
  const valid = SV();
  assert.equal(typeof valid, "boolean");
  drive();
  LAP().sectorValid = !valid;   // what a reversed sector entry (game.js) or a sector line leaves
  assert.ok(LR().retry());
  assert.equal(SV(), valid, "the drop-in's sector validity is back");
  assert.ok(vm.runInContext("SimState.has('sectorValid')", g.ctx));
});

// #14962 member 2: lapRec.finalLap is a SimState part beside sectorValid. Before
// it, RETRY CURRENT LAP after FINAL LAP left the latch set, so the card and
// callsLastLap() never ran again on the retried last lap.
test("RETRY LAP restores the FINAL LAP latch", async () => {
  await freshTT(42);
  assert.ok(LR().retry());
  const drop = LAP().finalLap ? 1 : 0;
  assert.equal(drop, 0, "the drop-in has not called FINAL LAP");
  drive();
  LAP().finalLap = 1;   // what finalLap() writes once the leader starts the last lap
  g.G.player.lap = 4;
  assert.ok(LR().retry());
  assert.equal(LAP().finalLap ? 1 : 0, 0, "the drop-in's FINAL LAP latch is back");
  assert.equal(g.G.player.lap, 0, "retry restored the drop-in lap");
  assert.ok(vm.runInContext("SimState.has('finalLap')", g.ctx));
});

// #8159: WORK ON CAR (bias 62, ARBs 10/2, Overcharge) then RETRY LAP. The drop-in
// snapshot predates the sheet, so without a recompute the scalars revert and the
// timing class is a mix of the new modifiers and the old bias/roll/ERS.
test("RETRY LAP recomputes the fitted setup before rearm (#8159)", async () => {
  const teamWas = g.G.teamIdx;
  const Teams = g.sandbox.Teams, tune = g.sandbox.SetupTune;
  const merc = Teams.LIST.findIndex((t) => t.id === "mercedes");
  let id = "mercedes", tuneWas = null, partsWas = null;
  let report = { ready: false }, want = { ready: true };
  try {
    g.G.daily.stop();
    g.G.teamIdx = merc;
    g.G.simSeed(26);
    const beforeCars = g.G.cars;
    const started = g.apex.tt("bahrain", "day");
    const built = await g.settle(() => g.G.cars !== beforeCars && g.G.state === "count", 8000);
    pump(1);
    const p0 = g.G.player;
    id = p0 && p0.team && p0.team.id;
    if (id) { tuneWas = tune.get(id); partsWas = { ...g.G.getTeamParts(id) }; }
    const snap = () => {
      const p = g.G.player, m = p.mods || {};
      return {
        bias: p.brakeBias, roll: p.rollBalance, deploy: p.ersDeploy, regen: p.ersRegen, aero: p.aeroLoad,
        mods: { speed: m.speed, accel: m.accel, cornering: m.cornering, braking: m.braking },
      };
    };
    if (started && built && id === "mercedes" && LR() && LR().hasSnapshot()) {
      const before = snap();
      tune.set(id, { brakeBias: 62, arbF: 10, arbR: 2 });
      g.G.saveTeamParts(id, { ...g.G.getTeamParts(id), ers: "overcharge" });
      // The numbers recomputePlayerMods writes, from the same public helpers
      // (the function itself is game.js-local). WORK ON CAR persists the sheet;
      // RETRY LAP has to put that sheet back on the restored car.
      const team = g.G.player.team;
      const setup = g.G.getTeamParts(id);
      const { Parts, SetupTune, Career } = g.sandbox;
      const ers = Parts.ersProfile(setup, team);
      const sheet = SetupTune.mods(id);
      const part = Parts.playerMods(setup, team, sheet);
      const stats = Career.teamStats(team) || { speed: 85, accel: 85, cornering: 85, braking: 85 };
      const mul = Parts.statMult;
      const fitted = {
        bias: SetupTune.brakeBias(id), roll: SetupTune.balance(id),
        deploy: ers.deploy, regen: ers.regen,
        aero: Parts.aeroLoad(setup, team, SetupTune.aero(id)),
        mods: {
          speed: mul(stats.speed) * part.speed, accel: mul(stats.accel) * part.accel,
          cornering: mul(stats.cornering) * part.cornering, braking: mul(stats.braking) * part.braking,
        },
      };
      const retried = !!LR().retry();
      const after = snap();
      report = {
        ready: true, team: id, retried,
        changed: JSON.stringify(before) !== JSON.stringify(fitted),
        bias62: fitted.bias === 0.62, rollMoved: fitted.roll !== 0,
        ...after, cls: g.G.records.current(), key: g.G.records.key(),
      };
      want = {
        ready: true, team: "mercedes", retried: true, changed: true, bias62: true, rollMoved: true,
        ...fitted, cls: g.G.records.current(), key: g.G.records.current(),
      };
    }
  } finally {
    if (tuneWas) tune.set(id, tuneWas);
    if (partsWas) g.G.saveTeamParts(id, partsWas);
    g.G.teamIdx = teamWas;
  }
  assert.deepEqual(report, want);
});

// Real centreline and AI run-up for #9820. The fixed-speed unit rig cannot
// reproduce a faster final drop station or the car reaching the line under AI.
async function awaitCountdown(g, previousCars) {
  assert.ok(await g.settle(() => g.G.cars !== previousCars && g.G.state === "count", 4000),
    "the session reached its normal countdown");
}

function driveToHandover(g) {
  const { G, apex } = g;
  const car = G.player;
  // One tick at a time so a lap started under AI cannot be hidden by a later GO.
  for (let tick = 0; tick < 60 * 4; tick++) {
    apex.step(1 / 60, 1);
    assert.equal(car.lap, 0, `timing started before the handover at tick ${tick}`);
    assert.ok(car.prog < 0, "the car is still on the approach");
    if (car.human) {
      assert.ok(tick > 0, "the AI drove the run-up first");
      assert.equal(G.flyingStart.active(), false);
      return;
    }
    assert.equal(G.flyingStart.owns(car), true);
  }
  assert.fail("the player never took control");
}

// #14967 R2: the AI drove the run-up on the player's battery (Monza 0.99 -> 0.50 at the hand-over).
const fullCharge = (g, where) => assert.ok(g.G.player.energy >= 0.99, where + ": the wheel passes on a full battery, got " + g.G.player.energy.toFixed(3));

test("player owns the car before the timing line at supported flying-start pace settings", async (t) => {
  const g = await createGame({ storage: { trackId: "madrid" } });
  t.after(() => g.close());
  g.apex.headless(true);

  for (const [id, notch] of [["madrid", 13], ["baku", 13], ["brands_hatch", 17], ["mosport", 17], ["sochi", 16]]) {
    await t.test(`Time Trial on ${id} at pace notch ${notch}`, async () => {
      const previousCars = g.G.cars;
      assert.ok(g.apex.tt(id, "day"));
      await awaitCountdown(g, previousCars);
      g.apex.setPhysics({ pace: 1.06 ** (notch - 14) });
      driveToHandover(g);
      fullCharge(g, "Time Trial on " + id);
      if (id === "madrid") {
        assert.ok(g.G.flyingStart.retry.retry(), "the real TT retry re-arms the run-up");
        assert.equal(g.G.player.human, false);
        driveToHandover(g);
        fullCharge(g, "after RETRY LAP");
      }
    });
  }

  await t.test("Madrid qualifying launches from the qualifying sheet", async () => {
    const { G, apex, sandbox } = g;
    const sheet = sandbox.document.getElementById("quali");
    assert.ok(apex.race("madrid", "day", "dry", { grid: "quali" }));
    assert.ok(await g.settle(() => !sheet.hidden, 4000), "the qualifying sheet opened");
    const previousCars = G.cars;
    sandbox.document.getElementById("q-drive").onclick();
    await awaitCountdown(g, previousCars);
    assert.equal(G.session, "quali");
    apex.setPhysics({ pace: 1.06 ** (13 - 14) });
    driveToHandover(g);
    fullCharge(g, "qualifying");
  });
});
