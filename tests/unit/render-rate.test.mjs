/* render-rate.test.mjs — behavioural pins for js/perf/render-rate.js (#2652).
 *
 * RenderRate halves the DRAW rate on a phone whose rAF runs at 100 Hz or more
 * (Safari's 120 Hz opt-in) and nowhere else. The pins: a desktop never skips; a
 * phone at 60 or 30 Hz never trips it; a 120 Hz phone does, after a sustained
 * fast cadence, draws every second rAF, and loses no time (the skipped frame's dt
 * and ms are paid into the next drawn one); it leaves when the cadence slows;
 * an XR session is never gated; apex26.renderRate off/half override the device
 * class. VM-executed real source, no browser, ~0.1 s.
 *
 * Run: node --test tests/unit/render-rate.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/perf/render-rate.js"), "utf8");

/** Fresh RenderRate in a VM; `store` stands in for localStorage. */
function load({ mobile, store = {} } = {}) {
  const ctx = { Math, localStorage: { getItem: (k) => (k in store ? store[k] : null) } };
  vm.createContext(ctx);
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/render-rate.js") });
  ctx.RenderRate.init({ isMobile: mobile });
  return ctx.RenderRate;
}

/** Drive `n` rAF ticks at `ms` apart; returns { drawn, dtSum, drawnDt, msSum, drawnMs }. */
function run(R, n, ms, presenting = false) {
  const r = { ticks: n, drawn: 0, dtSum: 0, drawnDt: 0, msSum: 0, drawnMs: 0 };
  for (let i = 0; i < n; i++) {
    const dt = ms / 1000;
    R.observe(ms);
    r.dtSum += dt; r.msSum += ms;
    if (R.gate(dt, ms, presenting)) { r.drawn++; r.drawnDt += R.dt(); r.drawnMs += R.ms(); }
  }
  return r;
}

test("a desktop draws every frame even at 144 Hz", () => {
  const R = load({ mobile: false });
  const r = run(R, 600, 1000 / 144);
  assert.equal(r.drawn, r.ticks);
  assert.equal(R.active(), false);
});

test("a phone at 60 Hz, 90 Hz or 30 Hz draws every frame", () => {
  for (const ms of [1000 / 60, 1000 / 90, 1000 / 30]) {
    const R = load({ mobile: true });
    const r = run(R, 600, ms);
    assert.equal(r.drawn, r.ticks, `interval ${ms.toFixed(1)} ms`);
    assert.equal(R.active(), false);
  }
});

test("a phone at 120 Hz trips after a sustained fast cadence, then draws every second rAF", () => {
  const R = load({ mobile: true });
  run(R, 60, 1000 / 120);
  assert.equal(R.active(), false, "60 fast frames are not enough: the hold is 90");
  run(R, 60, 1000 / 120);
  assert.equal(R.active(), true);
  const r = run(R, 240, 1000 / 120);
  assert.equal(r.drawn, 120, "exactly half of the ticks draw");
});

test("no time is lost: the skipped frame's dt and ms are paid into the next drawn frame", () => {
  const R = load({ mobile: true });
  run(R, 200, 1000 / 120);
  assert.equal(R.active(), true);
  const r = run(R, 240, 1000 / 120);
  assert.ok(Math.abs(r.drawnDt - r.dtSum) < 1e-9, `dt ${r.drawnDt} vs ${r.dtSum}`);
  assert.ok(Math.abs(r.drawnMs - r.msSum) < 1e-9, `ms ${r.drawnMs} vs ${r.msSum}`);
});

test("it leaves when the cadence slows, and flushes the carried time on the next frame", () => {
  const R = load({ mobile: true });
  run(R, 200, 1000 / 120);
  assert.equal(R.active(), true);
  // an odd count leaves one skipped frame's time in the accumulator
  run(R, 1, 1000 / 120);
  const r = run(R, 120, 1000 / 60);
  assert.equal(R.active(), false);
  assert.ok(r.drawnDt >= r.dtSum - 1e-9, "the carried dt is not dropped");
  const after = run(R, 60, 1000 / 60);
  assert.equal(after.drawn, after.ticks, "every frame draws once it left");
});

test("a stall or tab resume is not a cadence sample", () => {
  const R = load({ mobile: true });
  run(R, 60, 1000 / 120);
  R.observe(5000);
  assert.ok(R.state().emaMs < 11, "a 5 s gap leaves the EMA alone");
});

test("gate pays a 100 ms frame and does not pay a gap past it or a backwards stamp", () => {
  // ms === MAX_SANE_MS stays on the sane path (mode off draws every rAF).
  const edge = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  assert.equal(edge.gate(0.1, 100, false, true), true);
  assert.equal(edge.ms(), 100);
  assert.equal(edge.dt(), 0.1);
  // Just over the observe() window, and the resume shape game.js actually passes
  // (dt clamped to 1/4 s, raw ms). Tier 30 is the path that used to draw the gap.
  // dt stays the caller's step. game.js clamps that to 1/4 s, then the
  // draw call clamps again (garage 100 ms, world 50 ms). gate must not pre-clamp to 50 ms.
  const over = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  assert.equal(over.gate(0.25, 100.01, false, true), true);
  assert.equal(over.ms(), 16.7);
  assert.equal(over.dt(), 0.25);
  const tier = load({ mobile: true, store: { "apex26.renderRate": "30" } });
  for (let i = 0; i < 100; i++) tier.gate(1 / 60, 1000 / 60, false, true);
  assert.equal(tier.gate(0.25, 5000, false, true), true);
  assert.equal(tier.ms(), 16.7, "tier resume outMs " + tier.ms());
  assert.equal(tier.dt(), 0.25, "tier resume keeps the caller dt");
  const half = load({ mobile: true, store: { "apex26.renderRate": "half" } });
  for (let i = 0; i < 4; i++) half.gate(1 / 120, 1000 / 120, false, true);
  assert.equal(half.gate(0.25, 5000, false, true), true);
  assert.equal(half.ms(), 16.7, "half resume outMs " + half.ms());
  assert.equal(half.dt(), 0.25);
  half.gate(1 / 120, 1000 / 120, false, true);
  assert.ok(half.ms() <= 100, "next sane frame does not inherit the resume");
  const neg = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  assert.equal(neg.gate(0, -40, false, true), true);
  assert.equal(neg.ms(), 16.7);
  assert.equal(neg.dt(), 0);
});

test("an immersive session is never gated, and returning from it flushes the carry", () => {
  const R = load({ mobile: true });
  run(R, 200, 1000 / 120);
  assert.equal(R.active(), true);
  const r = run(R, 100, 1000 / 120, true);
  assert.equal(r.drawn, r.ticks, "presenting draws every rAF");
});

test("apex26.renderRate overrides the device class", () => {
  const off = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  run(off, 400, 1000 / 120);
  assert.equal(off.active(), false);
  const half = load({ mobile: false, store: { "apex26.renderRate": "half" } });
  const r = run(half, 100, 1000 / 60);
  assert.equal(r.drawn, 50, "half forces it on a desktop at 60 Hz");
  const junk = load({ mobile: false, store: { "apex26.renderRate": "banana" } });
  assert.equal(junk.state().mode, "auto");
});

test("physics is untouched: the fixed-step loop runs before the gate and the gate wraps only render + HUD", () => {
  const g = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  const body = g.slice(g.indexOf("function tickBody("));
  const step = body.indexOf("PhysicsConsts.fixedStep(");
  const paused = body.indexOf("if ((paused || UiExperience.resumeHolding(dt)) && !netPlay.active())");
  const pausedEnd = body.indexOf("  replayBuf.onTick(", paused);
  const pausedGate = body.indexOf("RenderRate.settle(");   // #5049: paused SETTINGS has its own 20 Hz cadence
  const gate = body.indexOf("RenderRate.gate(");
  assert.ok(paused >= 0 && pausedGate > paused && pausedGate < pausedEnd && pausedEnd < step,
    "the early gate is isolated inside the solo paused branch, which returns before physics");
  assert.match(body.slice(pausedGate, pausedEnd), /return;[^\n]*\n  }/);
  assert.ok(step > 0 && gate > step, "the fixed step (update(PHYS_DT) in physStep) precedes the racing render gate");
  assert.equal(g.split("RenderRate.gate(").length - 1, 1, "only the racing render gate");
  assert.equal(g.split("RenderRate.settle(").length - 1, 1, "only the paused Settings cadence");
  const block = body.slice(gate, body.indexOf("\n}\n", gate));
  assert.ok(!/update\(|physAcc|physStep|fixedStep\(/.test(block), "gated block holds no physics");
  assert.match(block, /render\(/);
  assert.match(block, /updateHud\(/);
});

test("drew() reports the last gate verdict (PerfGov.tick judges only intervals that began at a draw)", () => {
  const R = load({ mobile: true, store: { "apex26.renderRate": "half" } });
  assert.equal(R.drew(), true, "before any gate: every interval counts (identical to no RenderRate)");
  const seen = [];
  for (let i = 0; i < 6; i++) { R.observe(8.33); seen.push(R.gate(0.00833, 8.33, false, true) === R.drew()); }
  assert.ok(seen.every(Boolean));
  const off = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  for (let i = 0; i < 20; i++) { off.observe(8.33); off.gate(0.00833, 8.33, false, true); assert.equal(off.drew(), true); }
});

test("force draws a live preview, flushes skipped time and restarts half-frame phase", () => {
  const R = load({ mobile: true, store: { "apex26.renderRate": "half" } });
  assert.equal(R.gate(1 / 60, 1000 / 60, false, true), false);
  assert.equal(R.drew(), false);
  assert.equal(R.force(1 / 60, 1000 / 60), true);
  assert.equal(R.drew(), true);
  assert.equal(R.dt(), 2 / 60); assert.equal(R.ms(), 2000 / 60);
  R.force(1 / 60, 1000 / 60);
  assert.equal(R.dt(), 1 / 60); assert.equal(R.ms(), 1000 / 60);
  assert.equal(R.gate(1 / 60, 1000 / 60, false, true), false, "preview reset the half-frame phase");
  assert.equal(R.gate(1 / 60, 1000 / 60, false, true), true);
  assert.equal(R.dt(), 2 / 60); assert.equal(R.ms(), 2000 / 60);
  assert.equal(R.state().drawn, 3); assert.equal(R.state().skipped, 2);
});

test("#5049: paused SETTINGS draws at 20 Hz on a 60 Hz phone, first frame at once, no time lost", () => {
  const R = load({ mobile: true });
  let draws = 0, paid = 0;
  for (let i = 0; i < 120; i++) {
    if (R.settle(1 / 60, 1000 / 60, false)) { draws++; paid += R.dt(); }
    if (i === 0) assert.equal(draws, 1, "opening the sheet draws at once");
  }
  assert.ok(draws <= 41 && draws >= 39, "two seconds at 20 Hz, got " + draws);
  // Everything after the last drawn frame is still banked; up to there every dt was paid.
  assert.ok(Math.abs(paid - 2) < 3 / 60, "skipped dt is carried into the drawn frames: " + paid);
  const R2 = load({ mobile: true });
  for (let i = 0; i < 10; i++) assert.equal(R2.settle(1 / 60, 1000 / 60, true), true, "an XR session is never gated");
  const R3 = load({ mobile: true, store: { "apex26.renderRate": "off" } });
  for (let i = 0; i < 10; i++) assert.equal(R3.settle(1 / 60, 1000 / 60, false), true, "renderRate off never skips");
  const R4 = load({ mobile: true });
  R4.settle(1 / 60, 1000 / 60, false); assert.equal(R4.settle(1 / 60, 1000 / 60, false), false);
  R4.force(1 / 60, 1000 / 60);
  assert.equal(R4.settle(1 / 60, 1000 / 60, false), true, "back from a tuner (force), the sheet draws at once");
});

test("paused SETTINGS keeps 20 Hz and pays elapsed time at non-divisor and jittered refresh", () => {
  for (const [hz, jitter] of [[75, 0], [90, 0], [144, 0], [144, 0.8]]) {
    const R = load({ mobile: false });
    let elapsed = 0, paid = 0, latestDraw = 0;
    for (let i = 0; i < hz * 10; i++) {
      const ms = 1000 / hz + (i % 2 ? jitter : -jitter);
      elapsed += ms / 1000;
      if (R.settle(ms / 1000, ms, false)) { paid += R.dt(); latestDraw = elapsed; }
      if (i === 0) assert.equal(R.drawCount(), 1, "the first frame draws immediately");
    }
    assert.equal(R.drawCount(), 200, `${hz} Hz with ${jitter} ms jitter for ten seconds`);
    assert.ok(Math.abs(paid - latestDraw) < 1e-9, "all elapsed time through the last draw reached the renderer");
    assert.ok(elapsed - paid < 1 / 20, "only the current draw interval can be owed");
  }
});

test("paused SETTINGS drops stale carry on a resume gap and draws at once on reopen", () => {
  const R = load({ mobile: false });
  R.settle(0.01, 10, false);
  assert.equal(R.settle(0.01, 10, false), false);
  assert.equal(R.settle(0.25, 4000, false), true);
  assert.equal(R.dt(), 0.05, "a long gap advances only one bounded step without the old carry");
  R.settle(0.01, 10, false);
  assert.equal(R.settle(0.01, 10, false), false);
  R.resetSettle();
  assert.equal(R.settle(0.01, 10, false), true);
  assert.equal(R.dt(), 0.01, "reopen starts without a previous visit's carry");
});

test("paused Settings pays the full elapsed sky clock through the game render path", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const game = await createGame({ track: "bahrain", carMeshes: false });
  try {
    const { G, sandbox } = game;
    await G.startRace();
    G.cmd.setState("race", "settings-test");
    G.cmd.pause(true, "settings-test");
    sandbox.document.getElementById("pm-settings").onclick();
    let now = 10000;
    game.pumpFrame(now);
    assert.equal(G.els.pmsettings.hidden, false);
    const skyStart = G.skyT, raceStart = G.raceT;
    const drawStart = sandbox.RenderRate.drawCount();
    let latestDraw = now;
    for (let i = 0; i < 144; i++) {
      const before = sandbox.RenderRate.drawCount();
      game.pumpFrame(now += 1000 / 144);
      if (sandbox.RenderRate.drawCount() > before) latestDraw = now;
    }
    assert.equal(sandbox.RenderRate.drawCount() - drawStart, 20);
    assert.ok(Math.abs(G.skyT - skyStart - (latestDraw - 10000) / 1000) < 1e-9,
      "sky time includes ordinary cadence intervals over 50 ms");
    assert.equal(G.raceT, raceStart, "the race clock stays paused");
  } finally { game.close(); }
});

test("desktop race targets respect display capacity and leave other presentation paths alone", () => {
  for (const hz of [60, 120, 144, 240]) {
    for (const target of [60, 120]) {
      const R = load({ store: { "apex26.desktopFpsTarget": String(target) } });
      assert.equal(R.desktopTarget(), String(target));
      let draws = 0;
      for (let i = 0; i < hz * 2; i++) if (R.gate(1 / hz, 1000 / hz, false, true)) draws++;
      assert.equal(draws, Math.min(target, hz) * 2);
      assert.equal(R.targetBudgetMs(), 1000 / target);
      assert.equal(R.gate(1 / hz, 1000 / hz, true, true), true);
      assert.equal(R.targetBudgetMs(), 0);
      assert.equal(R.gate(1 / hz, 1000 / hz, false, false), true);
      assert.equal(R.targetBudgetMs(), 0);
      assert.equal(R.setDesktopTarget("display"), true);
      assert.equal(R.active(), false);
    }
  }
  const phone = load({ mobile: true, store: { "apex26.desktopFpsTarget": "120" } });
  assert.equal(phone.setDesktopTarget("120"), false);
  assert.equal(phone.desktopTarget(), "display");
  assert.equal(run(phone, 600, 1000 / 120).drawn < 600, true);
});
