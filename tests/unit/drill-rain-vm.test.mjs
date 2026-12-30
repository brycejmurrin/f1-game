/* drill-rain-vm.test.mjs — the Wet Weather Lines drill (#6559 step 15, #6551 §5) in the real game VM.
 * 1. THE HELD-WETNESS HOOK (#6551 left it unproven). A drill holds the road at one wetness with the EXISTING
 *    G.weatherArc setter: a lap-wide arc whose w0 is the hold and whose dur is a billion seconds, so its lag never
 *    moves the road by more than ~1e-8 a minute. No WeatherArc code changes for the hold; the arc is an ordinary live
 *    arc, so its dry groove (the surface channel, docs/PHYSICS.md) acts on every car, and quitToMenu's endSession()
 *    clears it. Pinned here: the hold holds over 120 s of driving, the groove changes the player's grip, quit clears it.
 *
 * Run: node --test tests/unit/drill-rain-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { repWatch } from "../helpers/drill-reps.mjs";

import { drillGame as createGame } from "../helpers/drill-boot.mjs";   // frozen Monza (#14200)

const plain = (v) => JSON.parse(JSON.stringify(v));   // VM-realm objects compare by value
const HOLD = 0.18;   // below bestTread's slick→inter crossover (0.20, WET_GRIP): the field stays on slicks, on a drying road
const held = () => ({ from: "wet", to: "wet", w0: HOLD, i0: 0.5, seq: ["wet"], wetIn: null, t: 0, dur: 1e9 });

test("held-wetness hook: G.weatherArc holds the road, its groove reaches grip, quit clears it", { timeout: 240000 }, async () => {
  const g = await createGame({ carMeshes: false });
  try {
    const G = g.G;
    await g.apex.race("monza", "default", "dry", { laps: 1 });
    assert.ok((await g.stepUntil(() => G.state === "race", { maxSteps: 2000 })).ok, "the race never started");
    assert.equal(G.trackWetness(), 0, "a dry race: no arc, a dry road");
    G.weatherArc = held();
    g.apex.headless(true);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 120 * 60; i++) {
      g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1);
      const w = G.trackWetness();
      lo = Math.min(lo, w); hi = Math.max(hi, w);
    }
    assert.ok(Math.abs(lo - HOLD) < 1e-6 && Math.abs(hi - HOLD) < 1e-6, `the hold drifted: ${lo}..${hi}`);
    assert.ok(G.weatherArc, "a held arc never settles");
    // The groove is lateral surface state: the same car, two offsets, two grips (read-only through G.gripMult).
    const p = G.player, x0 = p.x, grips = [];
    for (let x = -6; x <= 6; x += 0.5) { p.x = x; grips.push(G.gripMult(p)); }
    p.x = x0;
    const spread = Math.max(...grips) - Math.min(...grips);
    assert.ok(spread > 0.02, "the dry groove changes the player's grip across the road: spread " + spread);
    G.quitToMenu();
    assert.equal(G.weatherArc, null, "quitToMenu's endSession() clears the held arc");
    assert.equal(G.trackWetness(), 0, "the player's dry weather is back");
  } finally { g.close(); }
});

/* 2. THE DRILL, through game.js's own host (__apex.drillLaunch): a solo Monza sector 3 on a held 0.18 road. A
 *    test-side pure-pursuit driver aims at the centreline a speed-scaled distance ahead, plus a lateral term toward
 *    a target offset (the groove, or the centreline). RETRY between runs, one boot, one seed. A run is a set of 3
 *    sector runs scored by the median (reps {n: 3, pick: "median"}): the calibration drives one rep each (drive()'s
 *    default), and the suite's one set (#13601 ruling 7844563241) pins RETRY at rep 1, the median and the medal.
 *    Writer: WRITE_REFS=1 node --test tests/unit/drill-rain-vm.test.mjs re-runs the calibration into
 *    tests/data/learn-drill-refs.json ("rain"); without it the test pins the refs and the drill's MEDALS. */
const REFS = fileURLToPath(new URL("../data/learn-drill-refs.json", import.meta.url));
const DRIVERS = [["groove", 0], ["centre", 0], ["groove", 1], ["groove", -1], ["groove", 2], ["groove", -2],
  ["groove", 3], ["groove", -3], ["groove", 4], ["groove", -4]];

async function rainDrill() {
  const g = await createGame({ carMeshes: false });
  const G = g.G;
  const launched = await g.apex.drillLaunch("rain");
  assert.equal(launched.ok, true, JSON.stringify(launched));
  assert.ok((await g.stepUntil(() => G.state === "race" && g.apex.drillState().staging === false, { maxSteps: 2000 })).ok,
    "the drill race never started: " + JSON.stringify(g.apex.drillState()));
  g.apex.headless(true);
  const Tracks = vm.runInContext("Tracks", g.ctx), WA = vm.runInContext("WeatherArc", g.ctx);
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  /** Test-side driver only. Positive steer is a right turn; the lateral term pulls toward the target offset. */
  const pursue = (mode, off) => {
    const p = G.player, L = G.track.total, look = Math.max(15, p.speed * 0.9), at = (p.s + look) % L;
    Tracks.sample(G.track, at, smp);
    let err = Math.atan2(smp.p[0] - p.px, smp.p[2] - p.pz) - p.head;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    const tx = (mode === "groove" ? WA.grooveX(at / L) : 0) + off;
    return { steer: Math.max(-1, Math.min(1, -err * 2.5 + 0.08 * (tx - p.x))), throttle: p.speed < 34, brake: p.speed > 37 };
  };
  const host = G.drills();
  /** One rep (until "rep") or the settled set (until "set"); an array of [mode, off] gives each rep its own driver. */
  function drive(mode, off, { until = "rep", maxS = 120, park = 0 } = {}) {
    const before = host.lastResult(), watch = repWatch(host, until);
    let parked = 0, stopping = false, k = 0, rep = host.state()?.rep?.i;
    for (let i = 0; i < 60 * maxS; i++) {
      const [m, o] = Array.isArray(mode) ? mode[k] : [mode, off];
      // park (s): the first time the groove is under the car, brake to rest in it and stand there that long.
      const p = G.player;
      if (parked < park * 60 && !stopping) stopping = WA.dryLine(p.s / G.track.total, p.x) >= 0.9;
      const rest = stopping && p.speed < 0.5;   // off the pedals at rest: a held brake is reverse, which fails the run
      if (rest && ++parked >= park * 60) stopping = false;
      g.apex.act(stopping ? { ...pursue(m, o), throttle: false, brake: !rest } : pursue(m, o), 1 / 60, 1);   // game.js ticks its host inside act()
      const last = host.lastResult();
      const r = watch(last && last !== before ? last : null);
      if (r) return Object.assign(r, { parkedS: parked / 60 });
      if (host.state()?.rep?.i !== rep) { rep = host.state()?.rep?.i; k++; }
    }
    return null;
  }
  return { g, G, host, drive, retry: () => assert.equal(host.retry(), true, "RETRY refused") };
}

const round2 = (v) => Math.round(v * 100) / 100;
/** A share's tier by the shipped table (gold needs a clean run); what the set's host medal would read. */
function medalOf(v, clean) {
  const t = JSON.parse(readFileSync(REFS, "utf8")).rain.tiers;
  return v >= t.gold && clean ? "gold" : v >= t.silver ? "silver" : v >= t.bronze ? "bronze" : null;
}
/** The documented rule: bronze = the centreline driver's share (just driving the middle of the road), gold = the
 *  on-groove driver's share less 5 points (a thumb cannot track a hashed wander as a script does), silver = halfway.
 *  Whole percent, floored. */
function deriveRainTiers(runs) {
  const at = (mode, off) => runs.find((r) => r.mode === mode && r.off === off).share;
  const bronze = Math.floor(at("centre", 0)), gold = Math.floor(at("groove", 0) - 5);
  return { bronze, silver: Math.floor((bronze + gold) / 2), gold, goldClean: true };
}

let run = null;
after(() => run?.g.close());
test("Wet Weather Lines: a deterministic score over two reps on one seed, tiers from the VM rollouts", { timeout: 600000 }, async () => {
  run = await rainDrill();
  {
    const { G } = run;
    assert.equal(G.cars.length, 2, "a solo run: the rival is half a lap away");
    assert.ok(Math.abs(G.trackWetness() - 0.18) < 1e-6, "begin() held the road at 0.18: " + G.trackWetness());
    assert.equal(G.coach.practiceGoal(), "groove");
    const runs = [];
    const drivers = process.env.WRITE_REFS ? DRIVERS : DRIVERS.slice(0, 2);
    for (const [k, [mode, off]] of drivers.entries()) {
      if (k) run.retry();
      const r = run.drive(mode, off);
      assert.ok(r, `no finish for ${mode} ${off}`);
      assert.equal(r.rep, 1, "RETRY starts the set at rep 1");
      runs.push({ mode, off, share: round2(r.value), seconds: +r.metrics[1][1], clean: r.clean, medal: medalOf(r.value, r.clean) });
    }
    // Two reps on one seed: RETRY to the begin() checkpoint and drive the groove again, the same score.
    run.retry();
    const again = run.drive("groove", 0);
    assert.equal(round2(again.value), runs[0].share, "the same driver on the same seed scores the same share");
    assert.equal(again.medal, undefined, "a rep carries no medal: the set settles it");
    assert.ok(runs[0].clean && runs[0].share > runs[1].share, "the groove driver beats the centreline driver: " + JSON.stringify(runs));
    const medals = plain(vm.runInContext("RainDrill.MEDALS", run.g.ctx));
    if (process.env.WRITE_REFS) {
      const refs = JSON.parse(readFileSync(REFS, "utf8"));
      refs.rain = {
        how: "WRITE_REFS=1 node --test tests/unit/drill-rain-vm.test.mjs: 10 runs of the Monza sector-3 Wet Weather Lines drill (road held at 0.18, slicks), one boot, RETRY between runs, a pure-pursuit driver at 34-37 m/s aimed at the groove offset by 0, ±1..±4 m, and one at the centreline",
        metric: "% of the sector's metres with WeatherArc.dryLine >= 0.5 under the car (js/learn-drills/rain-groove.js score)",
        rule: "bronze = the centreline driver's share; gold = the on-groove driver's share - 5; silver = halfway; whole %, floored; gold needs a clean run",
        runs,
        tiers: deriveRainTiers(runs),
      };
      writeFileSync(REFS, JSON.stringify(refs, null, 2) + "\n");
      return;
    }
    const ref = JSON.parse(readFileSync(REFS, "utf8")).rain;
    for (const r of runs) {
      const want = ref.runs.find((x) => x.mode === r.mode && x.off === r.off);
      assert.equal(r.share, want.share, `${r.mode} ${r.off}: the calibration run reproduces its ref`);
    }
    assert.deepEqual(deriveRainTiers(ref.runs), ref.tiers, "the ref tiers follow the documented rule");
    assert.deepEqual(medals, ref.tiers, "RainDrill.MEDALS are the ref tiers");
  }
});

test("Wet Weather Lines: RETRY restarts the set at rep 1; 3 reps settle on the median rep's medal, saved under learnMedals.v1", { timeout: 600000 }, () => {
  assert.ok(run, "the first test booted");
  if (process.env.WRITE_REFS) return;
  const ref = JSON.parse(readFileSync(REFS, "utf8")).rain, share = (mode, off) => ref.runs.find((x) => x.mode === mode && x.off === off).share;
  assert.equal(run.host.state().rep.i, 2, "the calibration's last rep is banked");
  run.retry();
  assert.deepEqual(plain(run.host.state().rep), { i: 1, n: 3, best: null }, "RETRY restarts the set at rep 1");
  // On the groove (gold), the centreline (bronze), 2 m left of it (silver): the median is the silver rep, the best gold.
  const drivers = [["groove", 0], ["centre", 0], ["groove", -2]];
  const r = run.drive(drivers, null, { until: "set", maxS: 3 * 120 });
  assert.ok(r, "the set settled");
  assert.equal(r.reps, 3, "the set settles after 3 reps");
  assert.equal(round2(r.value), share("groove", -2), "the median rep is scored, not the best");
  assert.equal(r.medal, "silver");
  assert.equal(r.medal, medalOf(r.value, r.clean));
  const row = (label) => plain(r.metrics.find((m) => m[0] === label));
  assert.deepEqual(row("Clean reps"), ["Clean reps", "3 of 3", ""]);
  const mean = drivers.reduce((t, [m, o]) => t + share(m, o), 0) / 3;
  assert.ok(Math.abs(+row("Rep average")[1] - mean) < 0.06, `Rep average ${row("Rep average")[1]} vs ${mean.toFixed(2)}`);
  const rows = run.G.store.get("learnMedals.v1", null), key = Object.keys(rows).find((k) => k.startsWith("rain|"));
  const saved = rows[key];
  assert.equal(saved.medal, "silver");
  assert.equal(saved.best, round2(r.value), "the store keeps the best to 0.01");
});

test("Wet Weather Lines: 60 s parked in the groove moves the centreline driver's share by under 3 points (#15388)", { timeout: 600000 }, () => {
  const ref = JSON.parse(readFileSync(REFS, "utf8")).rain, centre = ref.runs.find((x) => x.mode === "centre" && x.off === 0).share;
  run.retry();
  const r = run.drive("centre", 0, { park: 60, maxS: 240 });
  assert.ok(r, "the rep finished");
  assert.ok(r.clean, r.reason);
  assert.ok(r.parkedS >= 60, "the car stood in the groove: " + r.parkedS + " s");
  assert.ok(Math.abs(r.value - centre) < 3, `parked ${r.value.toFixed(2)} % vs ${centre} %`);
});

test("sample() weighs new metres: standing, or backing up and re-driving, adds nothing (#15388)", () => {
  const ctx = vm.createContext({ DrillRegistry: undefined, WeatherArc: { grooveX: () => 0, dryLine: (f, x) => (x === 0 ? 1 : 0) } });
  vm.runInContext(readFileSync(absSrc("js/learn-drills/rain-groove.js"), "utf8") + ";globalThis.RainDrill = RainDrill;", ctx, { filename: absSrc("js/learn-drills/rain-groove.js") });
  const player = { s: 0, x: 0, prog: 0 }, G = { player, track: { total: 1000 }, gripMult: () => 0.9 }, acc = {};
  const at = (prog, x) => { player.s = player.prog = prog; player.x = x; ctx.RainDrill.sample(G, acc); };
  at(0, 0); at(10, 0); for (let i = 0; i < 500; i++) at(10, 0);
  at(5, 0); at(10, 0); at(40, 5);
  assert.deepEqual([acc.n, acc.inG, acc.nOut], [40, 10, 30]);
  assert.equal(ctx.RainDrill.score(G, { clean: true, seconds: 20 }, acc).value, 25);
});

test("a failed run (clean:false) scores value 0 and earns no medal, a clean one scores its share (#7713)", () => {
  const ctx = vm.createContext({ document: { createElement: () => ({}), body: { append() {} } }, DrillRegistry: undefined, Tracks: {}, G: {} });
  vm.runInContext(readFileSync(absSrc("js/learn-drills/rain-groove.js"), "utf8") + ";globalThis.RainDrill = RainDrill;", ctx, { filename: absSrc("js/learn-drills/rain-groove.js") });
  const acc = { n: 100, inG: 90, gripIn: 90, nOut: 10, gripOut: 9 };
  const failed = ctx.RainDrill.score({}, { clean: false, reason: "left the road", seconds: 20 }, acc);
  assert.deepEqual([failed.clean, failed.value], [false, 0]);
  const ok = ctx.RainDrill.score({}, { clean: true, reason: "", seconds: 20 }, acc);
  assert.deepEqual([ok.clean, ok.value], [true, 90]);
});
