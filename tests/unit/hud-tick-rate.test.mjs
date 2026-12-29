/* hud-tick-rate — the throttled HUD tick holds ~10 Hz of wall time at any refresh (#15341).
 * The gap clock samples each car once per tick, so one car's samples count the ticks.
 *
 * Run: node --test tests/unit/hud-tick-rate.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");
const ctx2d = () => new Proxy({}, { get: () => () => {}, set: () => true });

function boot() {
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = ctx2d;
    return el;
  };
  const noGhost = { hasGhost: () => false, hasGuest: () => false, timeAt: () => null, at: () => null };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date, parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: 852, innerHeight: 393, devicePixelRatio: 3,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 }, Ghost: noGhost, GhostShare: noGhost,
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    setTimeout: () => 1, clearTimeout: () => {}, performance: { now: () => 1000 },
  };
  sb.window = sb;
  const load = (f) => { loadDom(sb); vm.runInNewContext(src(f), sb, { filename: absSrc(f) }); };
  ["js/ui/live-region.js", "js/ui/hud-minimap.js", "js/ui/hud-radio-lane.js", "js/race/race-control.js", "js/ui/hud-readouts.js"].forEach(load);
  let ticks = 0;
  const gaps = sb.HudReadouts.gaps;
  sb.HudReadouts = { ...sb.HudReadouts, gaps: { ...gaps, sample: (...a) => { ticks++; return gaps.sample(...a); } } };
  ["js/ui/hud-fit.js", "js/ui/hud.js"].forEach(load);
  const $ = (id) => dom.byId(id);
  $("minimap").getContext = ctx2d;
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap: $("minimap"), gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"),
  };
  const player = {
    team: { id: "t1", color: [1, 0, 0] }, code: "YOU", rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: 10, prog: 10, retired: false,
  };
  const hud = sb.GameHud.create({
    els, player, cars: [player], ranked: [player], timeTrial: false, state: "race", session: "race", raceT: 1,
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 100, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity], fieldSectorBests: [Infinity, Infinity, Infinity],
    aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => "m" + t.toFixed(3), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
  });
  /** Ticks run by one updateHud call. */
  const step = (ms, force = false) => { const n = ticks; hud.updateHud(force, ms); return ticks - n; };
  step(16.7, true);   // the race-start forced refresh
  return step;
}

for (const hz of [30, 60, 120]) {
  test(`the HUD ticks 10 times a second at ${hz} Hz with jitter`, () => {
    const step = boot();
    let n = 0, ms = 0;
    for (let i = 0; i < hz * 10; i++) {
      const dt = 1000 / hz + [0.5, -0.5, 0.3, -0.4, 0.1][i % 5];
      n += step(dt); ms += dt;
    }
    const rate = n / (ms / 1000);
    assert.ok(rate >= 9.5 && rate <= 10.5, `${rate.toFixed(2)} ticks a second`);
  });
}

test("a 5 s gap gives one tick, then the normal period, not a burst", () => {
  const step = boot();
  for (let i = 0; i < 30; i++) step(1000 / 60);
  assert.equal(step(5000), 1);
  let n = 0;
  for (let i = 0; i < 5; i++) n += step(1000 / 60);   // 83 ms
  assert.equal(n, 0, "no catch-up ticks inside the next period");
  assert.equal(step(1000 / 60) + step(1000 / 60), 1, "the next tick is one period later");
});

test("a forced tick runs at once and restarts the period", () => {
  const step = boot();
  assert.equal(step(50), 0);
  assert.equal(step(10, true), 1, "forced mid-period");
  assert.equal(step(90), 0, "the period restarted: 90 ms is too soon");
  assert.equal(step(11), 1);
  step(94);   // 5 ms or less left in the period
  assert.equal(step(16.7, true), 1, "forced just as the period ends");
  assert.equal(step(90), 0, "a forced tick carries no overshoot");
});
