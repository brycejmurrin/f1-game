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
    announce() {}, applyRaceSettings() {}, simSeed: () => 1, raceRound: 0, lapsTarget: 5, raceLaps: 5,   // 5: TAU_DRY as written, the change at the green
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

// ── #15545: a late change, a distance-scaled drying lag, no line while rain arrives ──

/** A MIXED race armed at the green for `laps`, from a host's plan or (no plan) this seed's own. */
function mixed(laps, { from = "dry", plan = null, seed = 1, len = TOTAL } = {}) {
  const b = boot();
  b.ctx.Career.hash = (...a) => b.RC.h01(a.join("|"));
  Object.assign(b.G, { raceWeather: from, raceLaps: laps, lapsTarget: laps, simSeed: () => seed, raceT: 0, track: { total: len, def: {} } });
  b.wa.changeable = true;
  if (plan) b.wa.plan = plan;
  b.shipped = b.wa.planFor();
  b.preview = b.wa.previewArc();
  b.a = b.wa.startChangeable(0);
  return b;
}
const FASTEST_MPS = 70;   // no circuit's race average beats it (Monza is ~70)

test("#15545 W9: at 57 laps the change starts anywhere in the race and still ends before the flag", () => {
  const starts = [], raceS = 57 * TOTAL / FASTEST_MPS;
  for (let seed = 1; seed <= 200; seed++) {
    const { a, preview, at, wa } = mixed(57, { seed });
    assert.equal(a.start, preview.start, "the FORECAST line's preview has the arc's own start");
    assert.ok(a.start >= 0 && a.start + a.dur < raceS, `seed ${seed}: ${a.start} + ${a.dur} s in a ${raceS | 0} s race`);
    assert.ok(a.dur >= 120 && a.dur < 420, "the change itself still takes 2 to 7 minutes");
    if (seed % 40 === 0 && a.start > 1) {
      const w0 = wa.wetness();
      at(a.start - 1); assert.equal(wa.arc.t, -1); assert.equal(wa.wetness(), w0, "fixed weather until the start");
    }
    starts.push(a.start / raceS);
  }
  for (let q = 0; q < 4; q++) assert.ok(starts.filter((s) => s >= q * 0.2 && s < (q + 1) * 0.2).length >= 20, `fifth ${q} of the race is reached`);
});

test("#15545 W9: a 3 to 5 lap race, and a longer one the cap binds, start at the green", () => {
  for (const laps of [3, 4, 5]) for (let seed = 1; seed <= 40; seed++) {
    const { a, shipped } = mixed(laps, { seed });
    assert.equal(a.start, 0); assert.equal(a.t, 0); assert.equal(a.tauD, TAU_DRY);
    assert.equal(a.dur, shipped.dur); assert.equal(a.to, shipped.to);
  }
  const cap = Math.floor(6 * (3300 / 48) * 0.72);
  assert.equal(mixed(6, { len: 3300, plan: { to: "rain", dur: cap } }).a.start, 0);
});

test("#15545 W9: a guest derives the host's start from the host's settings, whatever its own seed", () => {
  let late = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const host = mixed(40, { seed }), plan = { to: host.shipped.to, dur: host.shipped.dur };
    const guest = mixed(40, { seed: seed + 999, plan });
    assert.equal(guest.a.start, host.a.start); assert.equal(guest.a.tauD, host.a.tauD); assert.equal(JSON.stringify(guest.a.cell), JSON.stringify(host.a.cell));
    if (host.a.start > 60) late++;
    for (const t of [0, host.a.start, host.a.start + 90, host.a.start + 400]) {
      host.at(t); guest.at(t);
      assert.equal(guest.wa.wetnessAt(900, 0), host.wa.wetnessAt(900, 0), `t ${t}`);
    }
  }
  assert.ok(late > 20);
});

test("#15545 W9: before a late change an AI prices full wets on the road it still has", () => {
  const { ctx, WA } = boot();
  for (const f of ["js/data/teams.js", "js/car/parts.js", "js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/ai-strategy.js", "js/physics/ai-pitwall.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const arc = { from: "wet", to: "rain", w0: 0.5, dur: 200, tauD: 108 };
  assert.ok(WA.wetAt(arc, 300) > 0.9);
  assert.equal(ctx.AiPitWall.treadAhead(arc, 0, 1, -1400, 1000, 20, false), 1, "23 minutes out: inters");
  assert.equal(ctx.AiPitWall.treadAhead(arc, 0, 1, 60, 1000, 20, false), 2, "as it floods: wets");
});

test("#15545 W10: slicks come back later in a longer race, and 5 laps does not move", () => {
  const lapS = TOTAL / 60, back = [5, 20, 57].map((laps) => {
    const { a, WA, TM } = mixed(laps, { from: "rain", plan: { to: "dry", dur: 200 } });
    let t = 0; while (TM.treadFor(null, WA.wetAt(a, t)) > 0) t += 0.1;
    return { tauD: a.tauD, laps: t / lapS, t };
  });
  assert.deepEqual(back.map((o) => Math.round(o.tauD * 10) / 10), [36, 72, 108], "×1, ×2, and the ×3 cap");
  const ref = boot().WA; let t = 0; while (ref.wetAt({ w0: 1, to: "dry", dur: 200 }, t) >= 0.25) t += 0.1;
  assert.equal(back[0].t, t, "5 laps: the lag of before");
  assert.ok(back[0].laps < back[1].laps - 0.2 && back[1].laps < back[2].laps - 0.2, JSON.stringify(back));
  // A shower's own dry-back runs on the same value (the tyre temperatures over it: tyre-model.test.mjs).
  const plan = { to: "rain", dur: 200 }; let b; do { plan.dur++; b = mixed(57, { plan }); } while (!b.a.cell);
  const { a, wa, at } = b, w = [0, 108].map((dt) => { at(a.start + a.cell.life + dt); return wa.wetness(); });
  assert.ok(Math.abs(w[1] / w[0] - Math.exp(-1)) < 1e-9, `one lag = 108 s: ${w}`);
  // dryIn, and the shower's pit price: 150 s after it the road is still wet, so no second stop is charged yet.
  at(a.start + a.dryIn - 0.1); assert.ok(wa.wetness() >= 0.25); at(a.start + a.dryIn + 0.1); assert.ok(wa.wetness() < 0.25);
  const wide = boot(), d = arm(wide, 200, { c0: 0, h: 0.5, v: 0, life: 500 }); d.tauD = 108;
  const worth = (finish) => { let lo = 0, hi = 200; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (wide.WA.showerStopPays(d, 1, -30, finish, m, false)) lo = m; else hi = m; } return lo; };
  assert.ok(worth(600) > 1 && worth(650) > worth(600) * 0.8, `${worth(600)} ${worth(650)}`);
  assert.ok(b.RC.sectors(new Float64Array(24), a.cell, -5).every((o) => !o.raining), "no sector has rain before the shower starts");
});

/** What the line shaves off the water at `s`, as a share of what a full line would. */
function lineK(b, s) {
  const x = b.WA.grooveX(s / TOTAL), w = b.wa.wetnessAt(s);
  return w > 0 && w < 1 ? (1 - b.wa.wetnessAt(s, x) / w) / (0.6 * Math.sqrt(1 - w)) : null;
}

test("#15545 W11: no dry line while rain arrives; today's line while the road dries; no step in between", () => {
  const b = boot(); let k;
  b.wa.startArc("dry", "rain", 200);
  for (let t = 1; t < 200; t++) { b.at(t); assert.equal(b.wa.wetnessAt(900, b.WA.grooveX(900 / TOTAL)), b.wa.wetnessAt(900), `wetting, ${t} s`); }
  // Turn it round half way: the line fades in over 5 s and is then the full one.
  b.wa.arc = null; b.G.raceWeather = "dry"; b.G.raceT = 0; b.wa.startArc("dry", "rain", 200); b.at(100);
  b.wa.startArc(b.G.raceWeather, "dry", 100);
  let prev = 0;
  for (let t = 100; t <= 140; t += 1 / 60) {
    b.at(t); k = lineK(b, 900);
    assert.ok(Math.abs(k - prev) <= 1 / 300 + 1e-6, `step ${prev} -> ${k} at ${t}`); prev = k;
    if (t > 105.1) assert.ok(Math.abs(k - 1) < 1e-9, `drying: the full line at ${t}, ${k}`);
  }
  // …and back again: rain returning takes it away as smoothly.
  b.wa.startArc(b.G.raceWeather, "rain", 200);
  for (let t = 140; t <= 160; t += 1 / 60) { b.at(t); k = lineK(b, 900); assert.ok(Math.abs(k - prev) <= 1 / 300 + 1e-6, `step at ${t}`); prev = k; }
  assert.ok(Math.abs(k) < 1e-9);
});

test("#15545 W11: a road held steady under a wetter target keeps its line; a shower decides it per segment", () => {
  const h = boot();
  h.wa.arc = { from: "wet", to: "wet", w0: 0.18, i0: 0.5, seq: ["wet"], wetIn: null, t: 0, dur: 1e9 };
  for (const t of [0, 3, 60]) { h.at(t); assert.ok(Math.abs(lineK(h, 900) - 1) < 1e-6, "the rate decides, not the target"); }
  const b = boot(); arm(b, 200, { c0: 0.3, h: 0.1, v: 8, life: 320 });
  let both = 0; const prev = new Map();
  for (let t = 0.05; t < 400; t += 0.05) {
    b.at(t); let wetting = 0, drying = 0;
    for (const i of [3, 7, 9, 12]) {
      const s = (i + 0.5) / b.RC.SEGS * TOTAL, k = lineK(b, s);
      if (k == null || b.wa.wetnessAt(s) < 1e-4) { prev.delete(i); continue; }
      if (prev.has(i)) assert.ok(Math.abs(k - prev.get(i)) <= 0.01 + 1e-6, `segment ${i} stepped at ${t}: ${prev.get(i)} -> ${k}`);
      prev.set(i, k); if (k < 0.01) wetting++; if (k > 0.99) drying++;
    }
    if (wetting && drying) both++;
  }
  assert.ok(both > 100, "one segment wetting with no line while another dries with a full one");
});

test("#15545 W11: once the road has settled on its wetter target the line comes back, over 5 s, from that second", () => {
  // A shower over the whole lap: a plain lap-wide arc would end at the second the road settles.
  const b = boot(), a = arm(b, 30, { c0: 0, h: 0.5, v: 0, life: 500 }), to = b.WA.wetAt(a, 1e6);
  let done = 30; while (to - b.WA.wetAt(a, done) >= 0.005) done += 1 / 128;   // when the water is within 0.005 of it
  assert.ok(done > 35, `the lag outlasts the ramp: ${done}`);
  for (const dt of [-3, -0.5, 1, 2.5, 4]) {
    b.at(done + dt);
    assert.ok(Math.abs(lineK(b, 900) - Math.max(0, dt / 5)) < 0.003, `${dt} s after it: ${lineK(b, 900)}`);
  }
});

test("#15545 W9: a RESTART arms the change at the green, not at the old race's clock", () => {
  for (const laps of [5, 40]) {
    let b, dur = 200; do b = mixed(laps, { from: "dry", plan: { to: "rain", dur: dur++ } }); while (b.a.cell);
    const plan = { to: "rain", dur: dur - 1 }, start = b.a.start;
    b.wa.arc = null; Object.assign(b.G, { state: "race", raceT: 2500, raceWeather: "dry" }); b.wa.plan = plan;
    const a = b.wa.startChangeable(0);   // game.js resets raceT only after this, and reads the rain before it
    assert.equal(a.start, start); assert.equal(a.t, -start || 0, `${laps} laps`);
    assert.equal(b.wa.viewRainfall(), 0, "no rain on the dry grid"); assert.equal(b.wa.wetness(), 0);
    b.at(0); assert.equal(a.t, -start || 0); b.at(start + 50); assert.equal(a.t, 50, "then the new race's clock drives it");
  }
});

test("#15545 W11: a damp grid has its line at the green and through the wait; a re-target carries each segment's own", () => {
  const five = mixed(5, { from: "wet", plan: { to: "dry", dur: 200 } });
  five.at(0); assert.ok(Math.abs(lineK(five, 900) - 1) < 1e-9, "a damp 5-lap start, as before");
  const late = mixed(40, { from: "wet", plan: { to: "dry", dur: 200 } });
  assert.ok(late.a.start > 20, `the fixture must start late: ${late.a.start}`);
  for (const t of [0, 2, 10, late.a.start - 0.1, late.a.start + 2]) { late.at(t); assert.ok(Math.abs(lineK(late, 900) - 1) < 1e-9, `steady damp road, ${t} s`); }
  // RESTART arms the next race while the state is still "race" and the clock still reads the old one.
  Object.assign(late.G, { state: "race", raceT: 500 }); late.wa.arc = null; late.G.raceWeather = "wet";
  late.a = late.wa.startChangeable(0);
  for (const t of [0, 2, 10]) { late.at(t); assert.ok(Math.abs(lineK(late, 900) - 1) < 1e-9, `after a RESTART, ${t} s`); }
  let dry, dur = 200; do dry = mixed(5, { from: "dry", plan: { to: "rain", dur: dur++ } }); while (dry.a.cell);   // a lap-wide one
  for (const t of [1, 2, 4]) { dry.at(t); assert.equal(dry.wa.wetnessAt(900, dry.WA.grooveX(900 / TOTAL)), dry.wa.wetnessAt(900), "a dry grid has none"); }
  const b = boot(); arm(b, 200, { c0: 0.3, h: 0.1, v: 8, life: 320 });
  const spots = [3, 7, 9, 12].map((i) => (i + 0.5) / b.RC.SEGS * TOTAL), read = () => spots.map((s) => lineK(b, s));
  const mixedNow = (ks) => ks.some((k) => k != null && k < 0.05) && ks.some((k) => k > 0.95);
  let t = 20, before = null; do { b.at(++t); before = read(); } while (!mixedNow(before) && t < 320);
  assert.ok(mixedNow(before), `segments must differ: ${before}`);
  b.wa.startArc(b.G.raceWeather, "dry", 100); b.at(t);
  read().forEach((k, i) => assert.ok(before[i] == null || Math.abs(k - before[i]) < 1e-6, `segment ${i}: ${before[i]} -> ${k}`));
});

// ── RainCells.grid is segWet, bit for bit (#15005 R2-20) ──
// Through a shower the 24-segment grid was solved from the arc's start on every physics step. grid() goes on from each
// segment's last cut, and solves in full where a cut may have been crossed. Peers of a friend race and a replayed seed
// must read the same floats, so the comparison is Object.is, never a tolerance. segWetLegacy (above) is the solver as it stood
// before the change, so an edit that moves segWet and grid() together still shows.
const GRID_DT = 1 / 120, N = 24;
const lcg = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
/** One seeded arc: mostly a drifting cell, now and then the whole lap or none, with or without per-segment starts. */
function arcOf(R, i) {
  const dur = 30 + 120 * R(), total = 3300 + 3700 * R();
  const cell = i % 7 === 6 ? null : { c0: R(), h: i % 11 === 10 ? 0.5 : 0.11 + 0.1 * R(), v: (R() < 0.5 ? -1 : 1) * (5 + 8 * R()), life: Math.round(dur + 90 + 240 * R()), total };
  return { p: { rs: 0, w1: 1, dur, wOut: 0, cell, tauW: 8, tauD: 36 * (1 + 2 * R()) }, rs: i % 3 === 0 || !cell ? Float64Array.from({ length: N }, R) : null };
}
function compare(RC, m, { p, rs }, t, out, at) {
  p.rs = 0;
  RC.grid(p, rs, t, out, m);
  for (let i = 0; i < N; i++) {
    p.rs = rs ? rs[i] : 0;
    const want = segWetLegacy(p, RC.segFrac(i, N), t);
    if (!Object.is(out[i], want)) assert.fail(`${at} segment ${i} t=${t}: ${out[i]}, the full solve gives ${want}`);
  }
}

test("grid equals the full solve on every step of seeded showers, through rewinds and a shared memo", () => {
  const RC = boot().RC, R = lcg(15005), out = new Float64Array(N), m = new Float64Array(9 + 5 * N);
  let steps = 0;
  for (let i = 0; i < 12; i++) {
    const a = arcOf(R, i), t0 = 1000 * R(), end = (a.p.cell ? a.p.cell.life : a.p.dur) + 30;
    let raceT = t0 - 1, rewound = false;   // from before the arc starts (t < 0 reads the start)
    for (; raceT - t0 < end; steps++) {
      raceT += GRID_DT;
      if (!rewound && raceT - t0 > end / 2) { rewound = true; raceT -= 10; }
      compare(RC, m, a, raceT - t0, out, `arc ${i}`);
    }
  }
  assert.ok(steps > 200000, `only ${steps} steps compared`);
});

test("grid equals the full solve one ulp either side of every cut", () => {
  const RC = boot().RC, R = lcg(7), out = new Float64Array(N), f = new Float64Array(1), u = new BigInt64Array(f.buffer);
  const step = (x, d) => { f[0] = x; u[0] += BigInt(d); return f[0]; };
  for (let i = 0; i < 40; i++) {
    const a = arcOf(R, i), { cell, dur } = a.p, cuts = [dur];
    if (cell) {
      cuts.push(cell.life);
      if (cell.h < 0.5) for (let s = 0; s < N; s++) for (let k = -3; k <= 3; k++) for (const b of [k, k + 2 * cell.h]) {
        const t = (RC.segFrac(s, N) - cell.c0 + cell.h - b) / (cell.v / cell.total);
        if (t > 0 && t < cell.life) cuts.push(t);
      }
    }
    const m = new Float64Array(9 + 5 * N);
    for (const c of cuts.sort((x, y) => x - y)) for (let d = -3; d <= 3; d++) compare(RC, m, a, step(c, d), out, `arc ${i} cut ${c} ulp ${d}`);
  }
});

test("a changed cell, start, ramp or drying lag never reads the old memo", () => {
  const RC = boot().RC, out = new Float64Array(N), m = new Float64Array(9 + 5 * N);
  const a = { p: { rs: 0, w1: 1, dur: 60, wOut: 0, cell: { c0: 0.3, h: 0.16, v: 8, life: 260, total: 5800 }, tauW: 8, tauD: 36 }, rs: null };
  const edits = [() => { a.p.cell.c0 = 0.6; }, () => { a.p.cell.h = 0.2; }, () => { a.p.cell.v = -8; }, () => { a.p.cell.life = 240; },
    () => { a.p.cell.total = 7000; }, () => { a.p.dur = 90; }, () => { a.p.w1 = 0.5; }, () => { a.p.wOut = 0.1; }, () => { a.p.tauD = 80; },
    () => { a.rs = Float64Array.from({ length: N }, (_, i) => i / N); }, () => { a.rs[3] = 0.9; }, () => { a.p.cell = null; }];
  let t = 100;
  compare(RC, m, a, t, out, "start");
  edits.forEach((edit, i) => { edit(); compare(RC, m, a, t += GRID_DT, out, `edit ${i}`); });
});

test("the steady step runs one exp per segment, not one per cut", () => {
  const { ctx } = boot(), RC = ctx.RainCells, out = new Float64Array(N), m = new Float64Array(9 + 5 * N);
  const p = { rs: 0, w1: 1, dur: 60, wOut: 0, cell: { c0: 0.3, h: 0.16, v: 8, life: 260, total: 5800 }, tauW: 8, tauD: 36 };
  const exp = Math.exp;
  let calls = 0, steps = 0;
  try {
    Math.exp = (x) => { calls++; return exp(x); };
    for (let t = 280; t < 290; t += GRID_DT, steps++) RC.grid(p, null, t, out, m);
  } finally { Math.exp = exp; }
  assert.ok(calls <= N * steps + N * 5, `${calls} exp calls for ${steps} steps (want about ${N} a step)`);
});

test("WeatherArc reads the same floats through a live shower and a re-target", () => {
  const { ctx, G, wa } = boot();
  let arc = wa.startArc("dry", "rain", 60), n = 0;
  arc.cell = { c0: 0.3, h: 0.16, v: 9, life: 250, total: TOTAL };
  for (let k = 1; k < 200 / GRID_DT; k++) {
    G.raceT += GRID_DT; wa.tick(GRID_DT);
    if (k === 12000) { arc = wa.startArc(G.raceWeather, "dry", 45); assert.ok(arc && arc.w0s, "the re-target keeps its segments"); }
    const mean = wa.wetness(), w1 = ctx.TyreModel.wetness(arc.to, null);
    let want = 0;
    for (let i = 0; i < N; i++)
      want += segWetLegacy({ rs: arc.w0s ? arc.w0s[i] : arc.w0, w1, dur: arc.dur, wOut: arc.w0, cell: arc.cell || null, tauW: 8, tauD: arc.tauD }, ctx.RainCells.segFrac(i, N), arc.t);
    if (!Object.is(mean, want / N)) assert.fail(`step ${k}: lap mean ${mean}, the full solve gives ${want / N}`);
    n++;
  }
  assert.ok(n > 20000);
});
