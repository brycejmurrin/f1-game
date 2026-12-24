/* thermal-drift.test.mjs — #2652: the slow-drift detector, the governor's one early
 * step, and the opt-in 45/30 render-rate gate (js/perf/thermal-drift.js).
 *
 * No thermal or GPU evidence exists in this container (SwiftShader), so the drift
 * side is proven on SYNTHETIC frame-time series: drift -> step, steady -> no
 * step, recovery -> no further step. The gate is proven by exact counts: draws
 * per 60 physics ticks are 60 / 45 / 30. Physics itself is untouched by this
 * file's subject (game.js only skips the draw); physics-characterization is the
 * gate for that.
 *
 * Run: node --test tests/unit/thermal-drift.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { seedStoreGlobal } from "../helpers/seed-store.mjs";
import { ROOT } from "../helpers/root.mjs";



seedLogGlobal();
seedStoreGlobal();
const TG_SRC = fs.readFileSync(path.join(ROOT, "js/perf/thermal-drift.js"), "utf8");
const GOV_SRC = fs.readFileSync(path.join(ROOT, "js/perf/governor.js"), "utf8");
const ThermalDrift = eval(TG_SRC + ";ThermalDrift");
globalThis.ThermalDrift = ThermalDrift;

/** Feed `seconds` of frames whose interval is f(tSec); returns the frame at which feed first said due, or -1. */
function run(d, f, seconds, t0 = 0) {
  let t = t0, firstDue = -1, n = 0;
  while (t < t0 + seconds) {
    const ms = f(t);
    if (d.feed(ms) && firstDue < 0) firstDue = n;
    t += ms / 1000; n++;
  }
  return { firstDue, t };
}
const jitter = (i) => ((i * 7919) % 13) / 13 - 0.5;   // deterministic +-0.5

test("steady frames never ask for a step, however long", () => {
  const d = ThermalDrift.drift();
  let i = 0;
  const { firstDue } = run(d, () => 16.7 + 0.3 * jitter(i++), 1800);
  assert.equal(firstDue, -1);
  assert.equal(d.state().steps, 0);
  assert.ok(d.state().baseline > 16 && d.state().baseline < 17.5);
});

test("thermal windows use active elapsed time while skipped callbacks supply no cost sample", () => {
  for (const hz of [60, 120]) for (const stride of [1, 2, 4]) {
    const d = ThermalDrift.drift(), dt = 1000 / hz;
    for (let i = 0; i < hz * 75; i++) d.feed(i % stride === 0 ? 16.7 : 0, dt);
    assert.equal(d.state().windows, 7, `${hz} Hz / ${stride}`);
    assert.equal(d.state().baseline, 16.7, "skipped intervals do not dilute the work-cost distribution");
    assert.equal(d.state().due, false);
  }
  const empty = ThermalDrift.drift();
  for (let i = 0; i < 600; i++) empty.feed(0, 20);
  assert.equal(empty.state().windows, 1, "time still advances without valid work evidence");
  assert.equal(empty.state().baseline, 0);
  for (const invalid of [NaN, Infinity, -1, 0]) empty.feed(20, invalid);
  assert.equal(empty.state().windows, 1, "invalid elapsed time cannot poison the clock");
});

test("a slow upward drift is flagged after the baseline minute, before any hitch", () => {
  const d = ThermalDrift.drift();
  let i = 0;
  // minute 0-1.5 steady, then 16.7 -> 24 ms over six minutes (a heating phone)
  const f = (t) => 16.7 + 0.3 * jitter(i++) + (t < 90 ? 0 : Math.min(7.3, (t - 90) / 360 * 7.3));
  const { firstDue, t } = run(d, f, 600);
  assert.ok(firstDue > 0, "drift was detected");
  assert.ok(d.state().baseline > 16 && d.state().baseline < 17.5, "baseline is the first minute, not the drifted state");
  assert.ok(d.state().ema > d.state().baseline * 1.12);
  assert.ok(t > 90, "not before the drift started");
});

test("a single 10 s hitch window is not drift", () => {
  const d = ThermalDrift.drift();
  let i = 0;
  const { firstDue } = run(d, (t) => 16.7 + 0.3 * jitter(i++) + (t > 100 && t < 110 ? 9 : 0), 600);
  assert.equal(firstDue, -1);
});

test("the cooldown minute elapses while the post-step baseline is collected", () => {
  const d = ThermalDrift.drift();
  const r = run(d, (t) => 16.7 + (t < 90 ? 0 : 6), 200);
  assert.ok(r.firstDue > 0);
  d.stepped();
  assert.equal(d.state().cooling, true);
  // the cooldown is COOL_WINDOWS windows; the next baseline locks on the same ones
  const frames = Math.ceil(7 * ThermalDrift.WINDOW_MS / 16.7) + 30;
  for (let n = 0; n < frames; n++) d.feed(16.7);
  const s = d.state();
  assert.ok(s.baseline > 16 && s.baseline < 17.5, "re-baselined on the cheaper frames");
  assert.equal(s.cooling, false, "cool counted down on those windows, not after them");
  assert.equal(s.due, false);
});

test("P6 (#10522): the first due window after stepped() comes after the 60 s cooldown, not ~80 s", () => {
  const d = ThermalDrift.drift();
  const r = run(d, (t) => 16.7 + (t < 90 ? 0 : 6), 200);
  assert.ok(r.firstDue > 0);
  d.stepped();
  // Cheaper baseline for six windows, then a 12 ms-over regression: due the first window the cooldown allows.
  let firstDue = -1;
  for (let w = 1; w <= 12 && firstDue < 0; w++) {
    const ms = w <= 6 ? 16.7 : 30;
    const frames = Math.ceil(ThermalDrift.WINDOW_MS / ms) + 1;
    for (let n = 0; n < frames; n++) d.feed(ms);
    if (d.state().due) firstDue = w;
  }
  // Six cooldown windows lock the baseline (60 s); the EMA then needs one over-threshold window to cross: first due is window 8.
  assert.equal(firstDue, 8, "was 9 before the fix (the warm window ate one cooldown decrement)");
});

test("stepped() re-baselines on the cheaper state and waits a cooldown; recovery stays quiet", () => {
  const d = ThermalDrift.drift();
  let i = 0;
  const drift = (t) => 16.7 + 0.3 * jitter(i++) + (t < 90 ? 0 : 5);
  const r = run(d, drift, 300);
  assert.ok(r.firstDue > 0);
  d.stepped();
  assert.equal(d.state().due, false);
  assert.equal(d.state().steps, 1);
  // after the step the frames are cheap again and stay cheap: no more steps ever
  const r2 = run(d, () => 16.7 + 0.3 * jitter(i++), 900, r.t);
  assert.equal(r2.firstDue, -1);
  assert.equal(d.state().steps, 1);
  assert.equal(d.state().recovered, false, "cheap from the step on: the post-step baseline is cool, nothing to recover from");
});

test("state.recovered: frames clearly under a HOT post-step baseline; a drift-owned 45 is lifted and cools", () => {
  const R = tier("auto");
  const d = ThermalDrift.drift(R);
  let i = 0;
  const r = run(d, (t) => 16.7 + 0.3 * jitter(i++) + (t < 90 ? 0 : 5), 300);
  assert.ok(r.firstDue > 0);
  assert.equal(d.cap(), true, "first resort on a phone is the 45 cap");
  d.stepped();
  const hot = run(d, () => 21.7 + 0.3 * jitter(i++), 120, r.t);   // still hot: baseline locks at ~21.7
  assert.equal(d.state().recovered, false, "no recovery while the phone stays hot");
  let t = hot.t, n = 0;
  while (!d.state().cooling && n < 200000) { const ms = 16.7 + 0.3 * jitter(i++); d.feed(ms); t += ms / 1000; n++; }
  assert.equal(d.state().recovered, false, "the automatic lift clears recovered after the cool");
  assert.ok(t - hot.t >= 20, "an EMA over windows, not one cool window");
  assert.deepEqual([d.state().steps, d.state().cooling, d.state().recovered, d.state().baseline], [1, true, false, 0],
    "the lift keeps its rung (MAX_STEPS bounds flapping), re-baselines and cools");
  assert.equal(R.state().mode, "auto", "a drift-owned 45 returns to auto");
  const again = run(d, (tt) => 16.7 + 0.3 * jitter(i++) + (tt - t < 70 ? 0 : 5), 300, t);
  assert.ok(again.firstDue > 0, "a re-heat after the lift is detected again");
});

test("the drift object exports no recovered() or lifted() (#13503 m2)", () => {
  const d = ThermalDrift.drift();
  assert.equal(typeof d.recovered, "undefined");
  assert.equal(typeof d.lifted, "undefined");
  assert.equal(typeof d.state().recovered, "boolean");
});

test("a step budget caps the detector (the ladder is finite)", () => {
  const d = ThermalDrift.drift();
  let steps = 0, t = 0;
  for (let k = 0; k < 20; k++) {
    // each re-baselined stretch drifts again
    const r = run(d, (u) => 16.7 + (u - t < 90 ? 0 : 6), 400, t);
    t = r.t;
    if (r.firstDue >= 0) { d.stepped(); steps++; }
  }
  assert.equal(steps, 4);
});

const RR_SRC = fs.readFileSync(path.join(ROOT, "js/perf/render-rate.js"), "utf8");
function tier(mode) {
  globalThis.localStorage = { getItem: () => mode, setItem: () => {}, removeItem: () => {} };
  const RenderRate = eval(RR_SRC + ";RenderRate");
  RenderRate.init({ isMobile: true });
  return RenderRate;
}
const drawsPer = (R, dt, n, racing = true) => { let d = 0, max = 0; for (let i = 0; i < n; i++) if (R.gate(dt, dt * 1000, false, racing)) { d++; max = Math.max(max, R.dt()); } return { d, max }; };

test("RenderRate tier: draws per 60 physics ticks are exactly 60 / 45 / 30, no frame carries more than render's clamp", () => {
  for (const [mode, want] of [["off", 60], ["45", 45], ["30", 30]]) {
    const R = tier(mode);
    drawsPer(R, 1 / 60, 90);   // warm-up frames always draw
    const { d, max } = drawsPer(R, 1 / 60, 60);
    assert.equal(d, want, "mode " + mode);
    assert.ok(max <= 1 / 20 + 1e-9);
  }
});

test("RenderRate tier: skipped time is handed to the next drawn frame (camera damping stays on the wall clock)", () => {
  const R = tier("30");
  drawsPer(R, 1 / 60, 90);
  let total = 0, wall = 0;
  for (let i = 0; i < 600; i++) { wall += 1 / 60; if (R.gate(1 / 60, 1000 / 60, false, true)) total += R.dt(); }
  assert.ok(Math.abs(total - wall) <= 1 / 30 + 1e-9, "drawn dt sums to wall time within one draw");
});

test("RenderRate tier: a 120 Hz display still lands on the chosen rate; off-race, XR and the first 90 race frames always draw", () => {
  const R = tier("45");
  drawsPer(R, 1 / 120, 90);
  const { d } = drawsPer(R, 1 / 120, 1200);
  assert.ok(Math.abs(d - 450) <= 1, "10 s at 120 Hz draws 450 frames, got " + d);
  const M = tier("30");
  assert.equal(drawsPer(M, 1 / 60, 200, false).d, 200, "menus and pause always draw");
  const W = tier("30");
  assert.equal(drawsPer(W, 1 / 60, 90).d, 90, "race-entry frames");
  const X = tier("30");
  drawsPer(X, 1 / 60, 90);
  let xr = 0; for (let i = 0; i < 100; i++) if (X.gate(1 / 60, 16.7, true, true)) xr++;
  assert.equal(xr, 100, "an immersive session is never gated");
});

test("RenderRate tier: setMode switches at run time and refuses an unknown mode", () => {
  const R = tier("");
  assert.equal(R.setMode("45"), true);
  assert.equal(R.state().tier, 45);
  assert.equal(R.setMode("25"), false);
  assert.equal(R.state().tier, 45);
  assert.equal(R.setMode("auto"), true);
  assert.equal(R.state().tier, 60);
  // §gov-34: only ThermalDrift's tag marks a mode as liftable; any other caller is the player.
  assert.equal(R.state().drift, false);
  R.setMode("45", "drift");
  assert.equal(R.state().drift, true);
  R.setMode("45");
  assert.equal(R.state().drift, false, "a plain setMode is the player's word, even over a drift-set 45");
});

const secondOf = (R, hz, n = hz) => { let d = 0; for (let i = 0; i < n; i++) { R.observe(1000 / hz); if (R.gate(1 / hz, 1000 / hz, false, true)) d++; } return d; };

test("#14632: the thermal 45 cap skips from its first frame mid-race, at 60 and 120 Hz, and again after a lift", () => {
  for (const hz of [60, 120]) {
    const R = tier("auto"), d = ThermalDrift.drift(R);
    secondOf(R, hz, 240);
    assert.equal(secondOf(R, hz), 60, hz + " Hz before the cap");
    assert.equal(d.cap(), true);
    assert.equal(secondOf(R, hz), 45, hz + " Hz: the first capped second");
    d.reset();   // lifts the drift-set 45
    assert.equal(R.state().mode, "auto");
    secondOf(R, hz);
    d.cap();
    assert.equal(secondOf(R, hz), 45, hz + " Hz: a second cap in the same race");
  }
});

test("#14632: a cap inside the race-entry window draws only what is left of the 90 frames", () => {
  const R = tier("auto");
  secondOf(R, 60, 30);
  ThermalDrift.drift(R).cap();
  assert.equal(secondOf(R, 60, 60), 60, "frames 31-90 still draw");
  assert.equal(secondOf(R, 60), 45, "then the tier");
});

test("#14632: warm-up is per race: one frame off the race re-arms it, in any mode", () => {
  for (const away of ["auto", "45", "off", "half"]) for (const [presenting, ms] of [[false, 1000 / 60], [true, 1000 / 60], [false, 5000]]) {
    const R = tier("45");
    secondOf(R, 60, 300);
    R.setMode(away);
    R.gate(1 / 60, ms, presenting, false);
    R.setMode("45");
    assert.equal(secondOf(R, 60, 90), 90, `next race after ${away}, XR ${presenting}, ${ms.toFixed(0)} ms`);
    assert.equal(secondOf(R, 60), 45);
  }
});

test("#14632: race frames shown in XR count, so leaving the headset mid-race does not restart warm-up", () => {
  const R = tier("45");
  for (let i = 0; i < 120; i++) assert.equal(R.gate(1 / 60, 1000 / 60, true, true), true, "XR is never gated");
  assert.equal(secondOf(R, 60), 45);
});

// ---- governor integration --------------------------------------------------
function makeGov(driftOn) {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = { __APEX_BUILD: 1 };
  const PerfGov = eval(GOV_SRC + ";PerfGov");
  let scale = 1; const moves = [];
  const gfx = { isMobile: true, getRenderScale: () => scale,
    setRenderScale: (s) => { s = Math.max(0.5, Math.min(1, s)); if (Math.abs(s - scale) < 0.02) return false; scale = s; moves.push(s); return true; } };
  PerfGov.init(gfx);
  PerfGov.setThermalDrift(driftOn);
  return { PerfGov, scale: () => scale, moves };
}
function drive(g, seconds, f) {
  let t = 0; while (t < seconds) { const ms = f(t); g.PerfGov.tick(ms); t += ms / 1000; }
}

test("governor: drift off (default) never moves the scale on a vsync-bound steady device", () => {
  const g = makeGov(false);
  let i = 0; drive(g, 900, () => 16.7 + 0.2 * jitter(i++));
  assert.equal(g.moves.length, 0);
  assert.equal(g.PerfGov.thermalDrift(), null);
});

test("governor: drift on, steady device -> no step", () => {
  const g = makeGov(true);
  let i = 0; drive(g, 900, () => 16.7 + 0.2 * jitter(i++));
  assert.equal(g.moves.length, 0);
});

test("governor thermal baseline includes skipped elapsed intervals without judging their cost", () => {
  for (const hz of [60, 120]) for (const stride of [1, 2]) {
    const g = makeGov(true), dt = 1000 / hz;
    for (let i = 0; i < hz * 75; i++) g.PerfGov.tick(dt, i % stride === 0);
    const state = g.PerfGov.thermalDrift();
    assert.equal(state.windows, 7, `${hz} Hz / ${stride}`);
    assert.ok(Math.abs(state.baseline - dt) < 1e-8);
    assert.equal(state.due, false);
  }
});

test("governor: drift on takes an EXISTING rung early on a slow drift, off does not", () => {
  const series = (t) => 16.7 + (t < 90 ? 0 : Math.min(6, (t - 90) / 240 * 6));
  const on = makeGov(true), off = makeGov(false);
  drive(on, 700, series); drive(off, 700, series);
  assert.ok(on.moves.length >= 1, "drift step moved the scale: " + JSON.stringify(on.moves));
  assert.ok(on.moves.every(s => s >= 0.5 && s <= 1), JSON.stringify(on.moves) + " only scale rungs the governor already has");
  assert.ok(on.PerfGov.thermalDrift().steps >= 1);
  assert.ok(on.moves.length >= off.moves.length);
});

test("#13025 m2: setThermalDrift(false) lifts a drift-owned 45 cap instead of stranding it", () => {
  const g = makeGov(false);
  globalThis.RenderRate = tier("auto");
  try {
    g.PerfGov.setThermalDrift(true);   // the gate binds the RenderRate it can see now
    drive(g, 700, (t) => 16.7 + (t < 90 ? 0 : Math.min(6, (t - 90) / 240 * 6)));
    assert.equal(RenderRate.state().mode, "45", "the drift's first resort on a phone is the 45 cap");
    assert.equal(RenderRate.state().drift, true, "the cap is drift-owned");
    g.PerfGov.setThermalDrift(false);
    assert.equal(RenderRate.state().mode, "auto", "turning the gate off lifts its own cap");
  } finally { delete globalThis.RenderRate; }
});
