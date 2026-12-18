/* PROGRESS-AWARE INTRO CAP (#7706 phase 3, F3; batch #7909 member 1). A cold iPhone WebGPU warm measured
 * 33.9-42.9 s, and studioDone threw "Garage preparation timed out" once the build card had been up 30 s, so a
 * first race could end on PREPARATION FAILED. The cap now counts time WITHOUT progress (prepStall: a warm stage,
 * a RaceEntryProfile mark, a pack change), with PREP_CEIL_MS as the hard ceiling. Runs the real game.js
 * functions in a vm harness on a simulated clock.
 *
 * Run: node --test tests/unit/intro-prep-cap.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";

const game = gameSource();
const body = (name) => {
  const at = game.search(new RegExp("(async )?function " + name + "\\("));
  assert.ok(at >= 0, name + " is in the game source");
  return game.slice(at, game.indexOf("\n}\n", at) + 3);
};
// Absent on the pre-#7909 tree, so test 1 runs that tree's studioDone and fails on its fixed 30 s cap.
const optional = (name) => (game.search(new RegExp("function " + name + "\\(")) >= 0 ? body(name) : "");
const consts = (game.match(/^const PREP_STALL_MS = .*$/m) || [""])[0];

/** A simulated intro: each menuSlice advances the clock 100 ms; `stageEvery` ms the warm moves to its next stage. */
function harness({ warmMs, stageEvery, shownAt = Infinity, driveMs = 3000 }) {
  let t = 0;
  const c = {
    _studio: null, Assets: undefined, introNow: () => t,
    gfx: { warming: () => t < warmMs, warmQueued: () => false, warmStage: () => "compile:" + Math.floor(Math.min(t, warmMs) / stageEvery) },
    RaceEntryProfile: { progressN: () => 0, spanAsync: (_n, fn) => fn() },
    setupCam: { driveOutLeft: () => (c._studio && !c._studio.cardUp ? Math.max(0, driveMs - (t - c._studio.at)) : 0) },
    menuSlice: async (ms) => { assert.equal(ms, 4, "intro polls yield 4 ms, not the 32 ms menu default (#13701)"); t += 100; if (c._studio && c._studio.cardUp && t >= shownAt) { c._studio.cardUp = false; c._studio.at = t; c._studio.prepMs = t; } },
  };
  vm.createContext(c);
  vm.runInContext(consts + "\n" + optional("prepStall") + body("awaitIntroWarm") + body("studioDone") +
    "\nthis.awaitIntroWarm = awaitIntroWarm; this.studioDone = studioDone; this.studioClose = () => {};", c, { filename: absSrc(GAME_REL) });
  c.studioClose = () => { c._studio = null; };
  return { c, now: () => t };
}

test("a 45 s cold warm that keeps reporting progress reaches the garage: no 'Garage preparation timed out'", async () => {
  const h = harness({ warmMs: 45000, stageEvery: 8000, shownAt: 45200 });
  h.c._studio = { n: 1, at: 0, openAt: 0, ms: 3000, cardUp: true };
  await h.c.studioDone(() => true, 1);
  assert.ok(h.now() >= 45200, "the card stayed up through the whole warm");
  assert.ok(h.now() < 45200 + 3 * 3000 + 1000, "then the drive-out played and ended");
});

test("awaitIntroWarm rides out a 45 s warm that keeps moving stages", async () => {
  const h = harness({ warmMs: 45000, stageEvery: 8000 });
  assert.equal(await h.c.awaitIntroWarm(() => true), true);
  assert.ok(h.now() >= 45000);
});

test("a warm with no progress for PREP_STALL_MS still times out, in both waits", async () => {
  const h = harness({ warmMs: Infinity, stageEvery: Infinity });
  h.c._studio = { n: 1, at: 0, openAt: 0, ms: 3000, cardUp: true };
  await assert.rejects(h.c.studioDone(() => true, 1), /Garage preparation timed out/);
  assert.ok(h.now() >= 30000 && h.now() < 31000, "the stall cap, measured from the last progress");
  const w = harness({ warmMs: Infinity, stageEvery: Infinity });
  await assert.rejects(w.c.awaitIntroWarm(() => true), /Shader preparation timed out/);
});

test("progress that never settles is still bounded by PREP_CEIL_MS", async () => {
  const h = harness({ warmMs: Infinity, stageEvery: 5000 });
  h.c._studio = { n: 1, at: 0, openAt: 0, ms: 3000, cardUp: true };
  await assert.rejects(h.c.studioDone(() => true, 1), /Garage preparation timed out/);
  assert.ok(h.now() >= 120000 && h.now() < 121000, "the hard ceiling");
});

test("a long prep does not cut the drive-out: the open ceiling stretches by the prep time", async () => {
  const h = harness({ warmMs: 40000, stageEvery: 8000, shownAt: 40000, driveMs: 6000 });
  h.c._studio = { n: 1, at: 0, openAt: 0, ms: 6000, cardUp: true };
  await h.c.studioDone(() => true, 1);
  assert.ok(h.now() >= 46000, "the full 6 s drive-out played after a 40 s prep");
});
