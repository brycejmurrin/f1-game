/* race-lifecycle-teardown.test.mjs — #10315 (deep-boot-lifecycle hunt, staging #10245), in the Node VM
 * (tools/lib/game-vm.cjs):
 *
 *   - M1: a FINISHED solo player waits on the field (up to POST_FINISH_CAP of race time) before endRace scores
 *     the round. Hiding the app in that window only paused, so an iOS background kill dropped the result.
 *     visibilitychange → hidden now settles it as SKIP TO RESULTS does; hidden before the flag still pauses.
 *   - M2: quitToMenu's Scopes.exit("race", quit) rethrows a registrant's error after all ran; the rest of the
 *     quit (wake lock, overlay, engine, endQuit) was skipped. It is logged and the teardown finishes.
 *   - M3: on a software raster the quit tail is deferred; a newer quit before it ran had its quitInProgress
 *     cleared and its overlay work run by the first quit's stale tail.
 *
 * Run: node --test tests/unit/race-lifecycle-teardown.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

/** Career, GameAudio and CustomTracks freeze themselves at load: wrap a method as its module freezes
 *  (onSandbox runs before the first script). spies: [{ has, method, calls }], `has` names the module. */
function spyOnFreeze(spies) {
  return (sb, ctx) => {
    const O = vm.runInContext("Object", ctx || sb);
    const freeze = O.freeze;
    O.freeze = (o) => {
      for (const sp of spies) {
        if (o && typeof o[sp.has] === "function" && typeof o[sp.method] === "function" && !sp.done) {
          const real = o[sp.method];
          o[sp.method] = (...x) => { sp.calls.n++; return real(...x); };
          sp.done = true;
        }
      }
      return freeze(o);
    };
  };
}
const scoreSpy = (calls) => [{ has: "engage", method: "scoreRound", calls }];

async function soloRace(spies = []) {
  const g = await createGame({ carMeshes: false, onSandbox: spyOnFreeze(spies) });
  const a = g.apex, G = g.G;
  a.headless(true);
  await a.race("monza", "default", "dry", { laps: 3 });
  a.go(); g.step(60);
  return { g, a, G };
}

/** The player takes the flag on lap 3 while one AI is still far from its line (race-flow-fixes-vm's setup). */
function finishPlayerWithRunner({ g, a, G }) {
  const L = G.track.total, P = G.player;
  const ai = G.cars.filter((c) => !c.human);
  for (const c of ai.slice(1)) a.retire(G.cars.indexOf(c));
  const slow = ai[0];
  slow.lap = 2; slow.s = L * 0.1; slow.prog = 2 * L + L * 0.1; slow.speed = 20; slow.x = 0; slow.dnfAt = null;
  a.jump((L - 40) / L, 80, 0); P.lap = 3; P.prog = 3 * L - 40;
  a.setInput({ throttle: true, steer: 0 });
  for (let i = 0; i < 60 * 20; i++) g.step(1);
  return { P, slow };
}

function engageCareer(g) {
  const { G, sandbox: sb } = g;
  sb.Career.start({ flavour: "driver", teamId: G.player.team.id, seed: 7 });
  sb.Career.engage(true); sb.SeasonCal.engage("career");
  G.flow = "career"; G.season = sb.Career.data().season;
}

function setHidden(sb, hidden) {
  sb.document.hidden = hidden; sb.document.visibilityState = hidden ? "hidden" : "visible";
  sb.document.dispatchEvent({ type: "visibilitychange" });
}

test("M1: hiding the app after the player's flag settles the career round once; the field's wait is skipped", async () => {
  const calls = { n: 0 };
  const r = await soloRace(scoreSpy(calls));
  const { g, G } = r;
  try {
    const { P, slow } = finishPlayerWithRunner(r);
    engageCareer(g);
    assert.equal(P.finished, true, "precondition: the player took the flag");
    assert.equal(slow.finished, false, "precondition: the field is still running");
    assert.equal(G.state, "race", "precondition: the race waits for the field");
    assert.equal(calls.n, 0);
    setHidden(g.sandbox, true);
    assert.equal(G.state, "results", "hidden settles the result now, as SKIP TO RESULTS does");
    assert.equal(calls.n, 1, "Career.scoreRound ran exactly once");
    setHidden(g.sandbox, false); setHidden(g.sandbox, true);
    g.step(60);
    assert.equal(calls.n, 1, "a second hide on the results sheet scores nothing again");
  } finally { g.close(); }
});

test("M1: hiding the app before the player finishes only pauses", async () => {
  const calls = { n: 0 };
  const { g, G } = await soloRace(scoreSpy(calls));
  try {
    engageCareer(g);
    assert.equal(G.player.finished, false);
    setHidden(g.sandbox, true);
    assert.equal(G.state, "race", "no settle mid-race");
    assert.equal(G.paused, true, "the hidden-tab pause");
    assert.equal(calls.n, 0, "nothing scored");
  } finally { g.close(); }
});

test("M2: a throwing race-scope registrant still ends the quit in the menu with the engine, wake lock and quit flag cleared", async () => {
  const { g, G } = await soloRace();
  try {
    const sb = g.sandbox, btn = (id) => sb.document.getElementById(id);
    let requests = 0;
    sb.navigator.wakeLock = { request: () => { requests++; return new Promise(() => {}); } };
    G.els.pausebtn.onclick(); btn("pm-resume").onclick();   // a resume holds the race's wake lock
    assert.equal(requests, 1, "precondition: the race wants the wake lock");
    sb.Scopes.register("race", { id: "throws-10315", on: ["quit"], exit: () => { throw new Error("registrant boom"); } });
    const stops = { n: 0 }, au = sb.GameAudio, realStop = au.stopEngine;   // a var global (the audio stub): patchable
    au.stopEngine = (...x) => { stops.n++; return realStop.apply(au, x); };
    G.quitToMenu();
    assert.equal(G.state, "menu");
    assert.ok(stops.n >= 1, "the engine was stopped after the throw");
    assert.equal(btn("overlay").hidden, false, "the title overlay is up");
    assert.equal(sb.MenuTeardown.quitRenderHold(), false, "endQuit ran (quitInProgress false)");
    setHidden(sb, true); setHidden(sb, false);
    assert.equal(requests, 1, "the wake lock was dropped: a visible return no longer re-requests it");
  } finally { g.close(); }
});

test("M3: quit → start → quit on a software raster: the first quit's stale tail neither ends the second quit nor runs its overlay work", async () => {
  const tails = { n: 0 };   // consumeTrackHash: afterOverlay's last step
  const { g, a, G } = await soloRace([{ has: "consumeTrackHash", method: "consumeTrackHash", calls: tails }]);
  try {
    const sb = g.sandbox, MT = sb.MenuTeardown;
    G.gfx.isSoftwareRaster = () => true;
    assert.equal(sb.PerfGov.softwareRaster(), true, "precondition: the deferred quit tail is armed");
    G.quitToMenu();
    assert.equal(MT.quitRenderHold(), true, "quit 1 is in progress until its deferred tail");
    a.race("monza", "default", "dry", { laps: 3 });   // start: not awaited, the tail of quit 1 is still queued
    G.quitToMenu();
    assert.equal(MT.quitRenderHold(), true, "quit 2 is in progress");
    for (let i = 0; i < 12; i++) { g.pumpFrame(); g.flushTimers(); await g.settle(() => false, 5); }
    assert.equal(tails.n, 1, "only the newest quit's tail ran its overlay work");
    assert.equal(MT.quitRenderHold(), false, "the newest quit ended itself");
    assert.equal(G.state, "menu");
  } finally { g.close(); }
});

// The same race at the module seam, frame by frame: quit 1's tail is queued first and must not end quit 2.
test("M3 (MenuTeardown): a stale deferred tail is a no-op; the newest quit's tail runs and ends it", () => {
  const raf = [], timers = [], ran = [];
  const ctx = {
    PerfGov: { softwareRaster: () => true },
    requestAnimationFrame: (fn) => raf.push(fn),
    setTimeout: (fn) => (timers.push(fn), timers.length), clearTimeout: () => {},
    performance: { now: () => 0 },
    document: { getElementById: () => null },
  };
  const MT = vm.runInNewContext(readFileSync(join(ROOT, "js/perf/menu-teardown.js"), "utf8") + "\n;MenuTeardown", ctx,
    { filename: absSrc("js/perf/menu-teardown.js") });
  const step = () => { const r = raf.splice(0), t = timers.splice(0); r.forEach((f) => f()); t.forEach((f) => f()); };
  MT.beginQuit();
  MT.deferQuitTail(() => ran.push("tail1"), () => ran.push("then1"));
  MT.beginQuit();   // start → quit again before tail 1 ran
  MT.deferQuitTail(() => ran.push("tail2"), () => ran.push("then2"));
  step();   // both rAFs → their setTimeouts
  const t = timers.splice(0);
  t[0]();   // tail 1 alone
  assert.deepEqual(ran, [], "the stale tail ran no overlay work, and its continuation waits for quit 2");
  assert.equal(MT.quitRenderHold(), true, "quit 2 is still in progress");
  t.slice(1).forEach((f) => f());
  assert.deepEqual(ran, ["tail2", "then1", "then2"], "quit 1's continuation is carried, not dropped (#11346 Q1)");
  assert.equal(MT.quitRenderHold(), false, "quit 2's own tail ended it");
  MT.endQuit(1);   // a stale endQuit by generation is a no-op too
  assert.equal(MT.quitRenderHold(), false);
});
