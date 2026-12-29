// rain-cells — LOCALIZED RAIN: a shower over a window of the lap that drifts
// along it (js/race/rain-cells.js), read through the real WeatherArc
// (js/race/weather-arc.js) on a stub G. The road is a grid of segments, each
// with WeatherArc's exact closed-form lag; the lap mean stays trackWetness().
//
// Research: Spa's microclimate leaves part of the lap wet and part dry
// (grandprix247 preview), F1's forecaster misses a cell by ~500 m
// (formula1.com 2016); docs/notes/WEATHER-ROADMAP-2026-10-14.md.
//
// Run: node --test tests/unit/rain-cells.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fakeG } from "../helpers/fake-g.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { Session } from "node:inspector";

const TOTAL = 7004;          // Spa-sized lap
const TAU_WET = 8, TAU_DRY = 36;

function boot() {
  const ctx = vm.createContext({ Math, Float64Array, Float32Array, Array, Object, Number, JSON, WeakMap, Error });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.Career = { inCareer: () => false, hash: () => 0.5 };
  ctx.Particles = { rainShow() {}, rainSeed() {}, rainIntensity() {} };
  ctx.GameAudio = { startRain() {}, stopRain() {}, setRainLevel() {} };
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/race/rain-cells.js", "js/race/weather-arc.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  let wa = null;
  const G = fakeG({
    raceWeather: "dry", soundOn: false, state: "race", raceT: 0, headlessMode: false,
    track: { total: TOTAL, def: { sectors: [0.3, 0.7] } }, player: { s: 0 },
    announce() {}, applyRaceSettings() {}, simSeed: () => 1, raceRound: 0, lapsTarget: 10, raceLaps: 10,
    trackWetness: () => wa.wetness(),
    wxArc: { isWetRoad: () => wa.wetness() >= 0.25, isWetAt: () => false, seedDrizzle: () => {} },
    frame: { wetness: 0 },
  });
  wa = ctx.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  const at = (t) => { G.raceT = t; wa.tick(0); };
  return { G, wa, RC: ctx.RainCells, TM: ctx.TyreModel, WA: ctx.WeatherArc, ctx, at };
}

/** Arm dry→rain over `dur` at raceT 0 with `cell` (null = global). */
function arm(b, dur, cell) {
  b.G.raceT = 0;
  const a = b.wa.startArc("dry", "rain", dur);
  if (cell) { a.cell = Object.assign({ total: TOTAL }, cell); a.wetIn = undefined; }
  return a;
}
const fracIn = (c, fr, t) => { let d = fr - (c.c0 + c.v * t / TOTAL); d -= Math.round(d); return Math.abs(d) <= c.h; };

test("local rainfall has a soft fringe, wraps the lap and dissipates before the road dries", () => {
  const b = boot();
  const cell = { c0: 0.99, h: 0.1, v: 0, life: 120 };
  arm(b, 60, cell);
  b.at(100);
  assert.equal(b.wa.rainfallAt(0.01 * TOTAL), 1, "the cloud wraps start/finish");
  const fringe = b.wa.rainfallAt(0.085 * TOTAL);
  assert.ok(fringe > 0 && fringe < 1, `soft edge: ${fringe}`);
  assert.equal(b.wa.rainfallAt(0.2 * TOTAL), 0);
  b.G.player.s = 0.99 * TOTAL;
  assert.equal(b.wa.viewRainfall(), 1);
  b.at(115);
  assert.ok(b.wa.viewRainfall() > 0 && b.wa.viewRainfall() < 1, "cloud fades before expiry");
  b.at(120);
  assert.equal(b.wa.viewRainfall(), 0);
  assert.ok(b.wa.viewWetness() > 0.9, "surface remains wet after the shower");
  b.at(125);
  assert.equal(b.wa.viewRainfall(), 0, "no rain follows the lingering wet patch");
});

test("re-targeting a shower preserves the dry sectors and starts from the current cloud", () => {
  const b = boot();
  arm(b, 60, { c0: 0.5, h: 0.1, v: 0, life: 200 });
  b.at(100);
  b.wa.startArc(b.G.raceWeather, "dry", 60);
  assert.equal(b.wa.rainfallAt(0.05 * TOTAL), 0);
  assert.equal(b.wa.rainfallAt(0.5 * TOTAL), 1);
  b.at(130);
  assert.equal(b.wa.rainfallAt(0.05 * TOTAL), 0);
  assert.equal(b.wa.rainfallAt(0.5 * TOTAL), 0.5);
  b.at(160);
  assert.equal(b.wa.rainfallAt(0.5 * TOTAL), 0);
  assert.ok(b.wa.wetnessAt(0.5 * TOTAL) > 0, "the surface lags the clearing cloud");
});

test("a local cell wets only its window", () => {
  const b = boot();
  const cell = { c0: 0.5, h: 0.1, v: 0, life: 1e9 };
  arm(b, 120, cell);
  b.at(400);
  let inside = 0, outside = 0;
  for (let i = 0; i < 200; i++) {
    const fr = (i + 0.5) / 200, w = b.wa.wetnessAt(fr * TOTAL);
    if (Math.abs(fr - 0.5) < 0.06) { assert.ok(w > 0.99, `inside the shower at ${fr.toFixed(3)}: ${w}`); inside++; }
    if (Math.abs(fr - 0.5) > 0.16) { assert.equal(w, 0, `outside the shower at ${fr.toFixed(3)}`); outside++; }
  }
  assert.ok(inside > 10 && outside > 100);
  const m = b.wa.wetness();
  assert.ok(m > 0.15 && m < 0.3, `the lap mean is the covered share: ${m}`);
  const rs = b.wa.rainSectors();
  assert.deepEqual([...rs].map((o) => o.raining), [false, true, false], "the shower is over sector 2 only");
});

test("segment wetness lags with the same τ — closed form vs a fine numeric integration through a DRIFTING cell", () => {
  const b = boot();
  const cell = { c0: 0.2, h: 0.12, v: 11, life: 420 };
  const dur = 150;
  arm(b, dur, cell);
  const n = b.RC.SEGS;
  // Euler at 1 ms of dw/dt = (target − w)/τ: under the cell the ramp (wetting τ while it ramps), the
  // destination after it, the dry base outside it and after the shower's life — τ 8 s wetting, 36 s drying.
  // Read through the real arc at segment CENTRES (wetnessAt there is the segment's own value).
  for (const i of [1, 7, 11, 18]) {
    const fr = (i + 0.5) / n;
    let w = 0, t = 0;
    const step = 0.001;
    for (let k = 1; k <= 600000; k++) {
      const cov = t < cell.life && fracIn(cell, fr, t);
      const T = cov ? Math.min(1, t / dur) : 0;
      const tau = cov && t < dur ? TAU_WET : (T >= w ? TAU_WET : TAU_DRY);
      w += (T - w) / tau * step;
      t = k * step;
      if (k % 25000 === 0) {
        b.at(t);
        const got = b.wa.wetnessAt(fr * TOTAL);
        assert.ok(Math.abs(got - w) < 2e-3, `segment ${i} t ${t.toFixed(0)}: closed ${got} vs numeric ${w}`);
      }
    }
  }
  // After a shower passes, a segment it covered dries on TAU_DRY exactly…
  const p = { rs: 0, w1: 1, dur, wOut: 0, cell: { c0: 0.5, h: 0.1, v: 0, life: 300, total: TOTAL }, tauW: TAU_WET, tauD: TAU_DRY };
  const w0 = b.RC.segWet(p, 0.5, 300), w1 = b.RC.segWet(p, 0.5, 330);
  assert.ok(w0 > 0.99, `the shower wet it: ${w0}`);
  assert.ok(Math.abs(w1 - w0 * Math.exp(-30 / TAU_DRY)) < 1e-12, "dries with τ 36 s");
  // …and wets on TAU_WET: a segment under a stationary cell IS the global wetAt ramp.
  const g = boot();
  arm(g, dur, null);
  for (const t of [10, 60, 149, 151, 160]) {   // before the global arc settles and lets go
    g.at(t);
    assert.ok(Math.abs(b.RC.segWet(p, 0.5, t) - g.wa.wetness()) < 1e-12, `covered segment = global ramp at t ${t}`);
  }
});

test("a cell over the WHOLE lap reproduces the old global wetness (lap mean = wetAt)", () => {
  const g = boot(), l = boot();
  arm(g, 200, null);
  arm(l, 200, { c0: 0.3, h: 0.5, v: 7, life: 1e9 });
  for (const t of [0, 1, 5, 20, 77, 150, 199, 200, 201, 230, 260, 400]) {
    g.at(t); l.at(t);
    const gw = g.wa.wetness(), lw = l.wa.wetness();
    // While the global arc lives the two are the same closed form; once it settles (|w − 1| < SETTLE 0.005)
    // it lets go and reads the weather's own 1, so past that the gap is the settle tolerance.
    const tol = g.wa.arc ? 1e-12 : 0.005;
    assert.ok(Math.abs(gw - lw) < tol, `t ${t}: global ${gw} vs whole-lap cell ${lw}`);
    assert.ok(Math.abs(l.wa.wetnessAt(1234) - lw) < 1e-12, "every position reads the lap value");
  }
  // …and with no cell, wetnessAt IS wetness() (the default stays the blanket).
  g.at(90);
  assert.equal(g.wa.wetnessAt(4321), g.wa.wetness());
  assert.equal(g.wa.rainSectors(), null);
});

test("the cell is deterministic per plan (and so per seed); a third of wetting plans go local", () => {
  const { RC, TM } = boot();
  const wetOf = (w) => TM.wetness(w === "storm" ? "rain" : w, null);
  const a = RC.forPlan("dry", "rain", 233, TOTAL, wetOf), b = RC.forPlan("dry", "rain", 233, TOTAL, wetOf);
  assert.deepEqual(a, b, "same plan → same cell");
  let local = 0, n = 0, differ = 0, prev = null;
  for (let dur = 120; dur < 420; dur++) {
    const c = RC.forPlan("dry", "rain", dur, TOTAL, wetOf);
    n++;
    if (c) {
      local++;
      assert.ok(c.h > 0.1 && c.h < 0.22 && Math.abs(c.v) >= 5 && Math.abs(c.v) <= 13 && c.life > dur && c.c0 >= 0 && c.c0 < 1, JSON.stringify(c));
      if (prev && prev.c0 !== c.c0) differ++;
      prev = c;
    }
  }
  const share = local / n;
  assert.ok(share > 0.25 && share < 0.45, `local share ${share.toFixed(2)} ≈ LOCAL_ODDS 0.35`);
  assert.ok(differ > 10, "different plans place different cells");
  assert.equal(RC.forPlan("rain", "dry", 233, TOTAL, wetOf), null, "a drying arc stays global");
  assert.equal(RC.forPlan("dry", "overcast", 233, TOTAL, wetOf), null, "no rain, no cell");
});

test("startChangeable arms the plan's cell, a shower ends and the arc lets go", () => {
  const b = boot();
  const wetOf = (w) => b.TM.wetness(w, null);
  let dur = 120;
  while (!b.RC.forPlan("dry", "rain", dur, TOTAL, wetOf)) dur++;
  b.wa.changeable = true; b.wa.plan = { to: "rain", dur };
  b.G.raceT = 0;
  const a = b.wa.startChangeable();
  assert.ok(a && a.cell, "a local plan arms a cell");
  assert.deepEqual(a.cell, b.RC.forPlan("dry", "rain", dur, TOTAL, wetOf));
  let t = 0, maxSeen = 0;
  while (b.wa.arc && t < 5000) { t += 5; b.at(t); maxSeen = Math.max(maxSeen, b.wa.arc ? b.wa.wetness() : 0); }
  assert.equal(b.wa.arc, null, "the arc ends once the shower has passed and the road dried");
  assert.ok(t > a.cell.life, "not before the shower's life");
  assert.equal(b.G.raceWeather, "dry", "back to the start weather");
  assert.ok(maxSeen > 0.05);
});

test("frame.wetness follows the CAMERA's position under a local shower", () => {
  const b = boot();
  arm(b, 60, { c0: 0.5, h: 0.1, v: 0, life: 1e9 });
  b.at(300);
  b.G.player.s = 0.5 * TOTAL;
  for (let i = 0; i < 200; i++) b.wa.syncWetness(0.1);
  assert.ok(b.G.frame.wetness > 0.95, `in the shower: ${b.G.frame.wetness}`);
  b.G.player.s = 0.05 * TOTAL;
  for (let i = 0; i < 200; i++) b.wa.syncWetness(0.1);
  assert.ok(b.G.frame.wetness < 0.01, `out of it: ${b.G.frame.wetness}`);
  assert.equal(b.wa.viewWetness(), 0);
});

test("rain-cells strength smooth is M4.smoothstep (Object.is), strength() unchanged at pins", () => {
  const b = boot();
  const ctx = vm.createContext({ Math });
  vm.runInContext(read("js/core/mat4.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
  const M4 = ctx.M4;
  const old = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  for (const x of [-1, -0, 0, 0.2, 0.5, 1, 2, NaN, Infinity, -Infinity]) {
    assert.ok(Object.is(old(x), M4.smoothstep(x)), `strength smooth x=${Object.is(x, -0) ? "-0" : x}`);
  }
  const cell = { c0: 0.5, h: 0.1, v: 5, life: 120, total: TOTAL };
  const pins = [
    [0.45, 60], [0.5, 60], [0.55, 60], [0.12, 100], [0.5, 115], [0.5, 120],
  ].map(([fr, t]) => b.RC.strength(cell, fr, t));
  assert.deepEqual(pins, [
    0.2932323033842241, 1, 1, 0, 0.4846772341217681, 0,
  ]);
});

test("source guards: gripMult reads the surface at the car, tread advice the lap mean; manifest order", () => {
  const game = gameSource();
  // TyreModel.carGrip: the sentinel's tread on the lap mean; a wear-off car following the weather (#5253) on the best tread for the surface.
  // carWet(c): the car-local sample (its body is evaluated in wet-grip-ladder).
  assert.match(game, /function gripMult\(c\) \{ return TyreModel\.carGrip\(c, raceWeather, trackWetness\(\), carWet\(c\)\); \}/);
  assert.match(game, /function trackWetness\(\) \{ return wxArc \? wxArc\.wetness\(\)/);
  const man = read("tools/manifest.cjs");
  assert.ok(man.indexOf('"js/race/rain-cells.js"') >= 0 && man.indexOf('"js/race/rain-cells.js"') < man.indexOf('"js/race/weather-arc.js"'));
  assert.match(read("docs/PHYSICS.md"), /rain-cells\.js/, "PHYSICS.md classifies the per-position wetness read");
});

// #14480: the first pit call that asked built the tyre forecast, 5-12 ms (Node) inside one race step.
test("a dry-start local shower's tyre forecasts are built at the race start, with the same numbers", () => {
  const b = boot(), { RC, TM, WA } = b;
  const wetOf = (w) => TM.wetness(w, null);
  let dur = 120;
  while (!RC.forPlan("dry", "rain", dur, TOTAL, wetOf)) dur++;
  b.G.state = "count";
  b.wa.changeable = true;
  b.wa.plan = { to: "rain", dur };
  let calls = 0;
  b.ctx.RainCells = { ...RC, segWet: (...a) => { calls++; return RC.segWet(...a); } };
  const arc = b.wa.startChangeable(0);
  assert.ok(arc.cell, "fixture: a local shower");
  assert.ok(calls > 0, "fixture: the spy sees the road reads");
  calls = 0;
  const entry = 100, finish = arc.cell.life, a = Math.floor(entry / 5), z = Math.floor(finish / 5);
  const pays = (tread, loss) => WA.showerStopPays(arc, tread, entry, finish, loss, false);
  for (const tread of [1, 2]) pays(tread, 20);
  assert.equal(calls, 0, "the first pit call for either wet tyre reads no road");

  // The per-tread sum it replaced: a stop pays below exactly this many seconds of pit loss, and not at it.
  for (const tread of [1, 2]) {
    const gain = [0];
    for (let bin = 1; bin <= z; bin++) {
      let delta = 0;
      for (let i = 0; i < RC.SEGS; i++) {
        const wet = RC.segWet({ rs: 0, w1: 1, dur, wOut: 0, cell: arc.cell, tauW: TAU_WET, tauD: TAU_DRY }, RC.segFrac(i, RC.SEGS), (bin - 0.5) * 5);
        delta += 1 / Math.sqrt(TM.weatherGrip(0, wet)) - 1 / Math.sqrt(TM.weatherGrip(tread, wet));
      }
      gain[bin] = gain[bin - 1] + delta * 5 / RC.SEGS;
    }
    const want = gain[z] - gain[a];
    assert.equal(pays(tread, want), false, `tread ${tread}: no gain above ${want}`);
    assert.equal(pays(tread, want - Math.abs(want) * 1e-15), true, `tread ${tread}: no gain below ${want}`);
  }

  // A mid-race re-target carries no cell, so pit-strategy.js never prices it: startArc has no forecast to build.
  b.G.state = "race";
  b.at(60);
  const next = b.wa.startArc("rain", "dry", 90);
  assert.equal(next.cell, undefined);
});

// #15031: length = 0 dropped the reused cut list's backing store, then push+sort ran once per segment.
function segWetLegacy(p, frac, t) {
  if (!(t > 0)) return p.rs;
  const cuts = [];
  const cell = p.cell;
  if (cell && cell.h < 0.5) {
    const r = cell.v / cell.total, end = Math.min(t, cell.life);
    if (r && end > 0) {
      const q0 = frac - cell.c0 + cell.h, q1 = q0 - r * end;
      const lo = Math.min(q0, q1), hi = Math.max(q0, q1);
      for (let k = Math.floor(lo) - 1; k <= Math.ceil(hi); k++) {
        for (let j = 0; j < 2; j++) {
          const b = k + j * 2 * cell.h;
          if (b > lo && b < hi) cuts.push((q0 - b) / r);
        }
      }
    }
  }
  if (p.dur < t) cuts.push(p.dur);
  if (p.cell && p.cell.life < t) cuts.push(p.cell.life);
  cuts.sort((a, b) => a - b);
  cuts.push(t);
  const s = (p.w1 - p.rs) / p.dur;
  let w = p.rs, ta = 0;
  const covered = (c, fr, tt) => {
    if (!c) return true;
    if (tt >= c.life) return false;
    if (c.h >= 0.5) return true;
    let d = fr - (c.c0 + c.v * tt / c.total);
    d -= Math.round(d);
    return Math.abs(d) <= c.h;
  };
  for (let i = 0; i < cuts.length; i++) {
    const tb = cuts[i];
    if (!(tb > ta)) continue;
    const mid = (ta + tb) / 2;
    const cov = covered(p.cell, frac, mid);
    if (cov && mid < p.dur) {
      const tau = s >= 0 ? p.tauW : p.tauD;
      const Ra = p.rs + s * ta, Rb = p.rs + s * tb;
      w = Rb - s * tau + (w - Ra + s * tau) * Math.exp(-(tb - ta) / tau);
    } else {
      const T = cov ? p.w1 : p.wOut, tau = T >= w ? p.tauW : p.tauD;
      w = T + (w - T) * Math.exp(-(tb - ta) / tau);
    }
    ta = tb;
  }
  return w;
}

test("segWet stays bit-equal to the previous cut-list maths, and a second 24-segment sweep allocates under 100 B (#15031)", async () => {
  const { RC } = boot();
  const p = { rs: 0, w1: 1, dur: 150, wOut: 0, cell: { c0: 0.2, h: 0.12, v: 11, life: 420, total: TOTAL }, tauW: TAU_WET, tauD: TAU_DRY };
  const n = RC.SEGS;
  for (const t of [0, 0.5, 10, 60, 149, 150, 151, 200, 400, 420, 450]) {
    for (let i = 0; i < n; i++) {
      const fr = RC.segFrac(i, n);
      const got = RC.segWet(p, fr, t), want = segWetLegacy(p, fr, t);
      assert.ok(Object.is(got, want), `seg ${i} t ${t}: ${got} vs legacy ${want}`);
    }
  }
  // Heap delta counts V8 boxed doubles from Math.exp; the issue's 100 B budget is real objects on rain-cells.js.
  const session = new Session(); session.connect();
  const post = (m, q) => new Promise((res, rej) => session.post(m, q || {}, (e, v) => (e ? rej(e) : res(v))));
  const sampled = async (fn) => {
    await post("HeapProfiler.startSampling", { samplingInterval: 8, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    fn();
    return (await post("HeapProfiler.stopSampling")).profile;
  };
  try {
    const slots = new Array(1024).fill(null), hist = new Map();
    for (const s of (await sampled(() => { for (let i = 0; i < 2e5; i++) slots[i & 1023] = i * 0.1 + 0.3; })).samples)
      hist.set(s.size, (hist.get(s.size) || 0) + 1);
    const box = [...hist].sort((a, b) => b[1] - a[1])[0][0];
    let sink = 0;
    const sweep = () => { for (let i = 0; i < n; i++) sink += RC.segWet(p, RC.segFrac(i, n), 90.5); };
    for (let i = 0; i < 400; i++) sweep();   // first sweep grows the reused cut list; later sweeps are the budget
    const N = 400;
    const profile = await sampled(() => { for (let i = 0; i < N; i++) sweep(); });
    const node = new Map(), parent = new Map();
    (function walk(nd) { node.set(nd.id, nd); for (const c of nd.children) { parent.set(c.id, nd); walk(c); } })(profile.head);
    let owned = 0;
    for (const s of profile.samples) {
      if (s.size === box) continue;
      let nd = node.get(s.nodeId);
      while (nd && !nd.callFrame.url) nd = parent.get(nd.id);
      if (nd && String(nd.callFrame.url).endsWith("js/race/rain-cells.js")) owned += s.size;
    }
    assert.ok(owned / N < 100, `second 24-segment segWet sweep owns ${owned / N} B of rain-cells objects (want < 100); sink ${sink}`);
  } finally { session.disconnect(); }
});
