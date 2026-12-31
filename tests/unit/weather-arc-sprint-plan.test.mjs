// weather-arc-sprint-plan — #7640 (hunt #7611 B1 + B2).
//
// B1: startRace arms the MIXED plan (wxArc.startChangeable) BEFORE setState("count"),
//     so capLaps() read the bare G.raceLaps there: a menu-started SPRINT got a plan
//     capped for the Grand Prix distance (the shower could land after the flag), and
//     a pm-restart of the same seed (state "race", lapsTarget = the sprint's laps)
//     drew a different plan. Outside a live race the cap is now the SESSION's laps
//     (SeasonCal.lapsFor, what the sheet's FORECAST already showed).
// B2: segAt() built a fresh param object per call and segWet() sorted with a fresh
//     closure; segs() refills all 24 segments every step under a local shower.
//
// The real weather-arc.js (and rain-cells.js for B2) in a VM with a stub G. No browser.
//
// Run: node --test tests/unit/weather-arc-sprint-plan.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fakeG } from "../helpers/fake-g.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");

const hash = (seed, ...parts) => {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return (h % 100000) / 100000;
};
// SeasonCal.lapsFor's contract: the sprint leg divides, every other session runs the fallback.
const SPRINT = (n) => Math.max(3, Math.round(n / 3));
const lapsFor = (n, season) => (season && season.stage === "sprint" ? SPRINT(n) : n);

function boot(over = {}, files = ["js/race/weather-arc.js"]) {
  const ctx = vm.createContext({ Math, Number, Object, Array, JSON, Float64Array, WeakMap });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.Career = { inCareer: () => false, hash };
  ctx.SeasonCal = { drawRound: (s) => s.round, luckSeed: (season, session) => season.seed || session, lapsFor };
  for (const f of files) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const G = fakeG(Object.assign({
    state: "menu", flow: "single", season: { stage: "sprint", round: 0 }, seasonMode: false,
    raceWeather: "dry", raceRound: 0, raceLaps: 9, lapsTarget: 1,
    track: { total: 3000 }, soundOn: false,
    simSeed: () => 1, netPlay: { active: () => false },
    announce() {}, applyRaceSettings() {}, wxArc: { isWetRoad: () => false, isWetAt: () => false, seedDrizzle: () => {} },
  }, over));
  ctx.Particles = { rainShow() {} };
  const wa = ctx.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  wa.changeable = true;
  return { G, wa, ctx };
}
// capPlanDur's own rule (weather-arc.js): ~48 m/s race average, 72%, never under 90 s.
const capFor = (laps, len) => Math.max(90, Math.floor(laps * (len / 48) * 0.72));

test("a menu-started MIXED sprint's plan ends within the sprint's laps, and a restart replays it", () => {
  let capped = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const { G, wa } = boot({ simSeed: () => seed });
    G.lapsTarget = lapsFor(G.raceLaps, G.season);   // startRace sets the sprint's distance ...
    const a = wa.startChangeable(0);                // ... and arms the plan BEFORE setState("count")
    const cap = capFor(SPRINT(G.raceLaps), G.track.total);
    assert.ok(a.dur <= cap, `seed ${seed}: plan ${a.dur}s outlasts the ${SPRINT(G.raceLaps)}-lap sprint (cap ${cap}s)`);
    if (a.dur === cap) capped++;
    const first = { to: a.to, dur: a.dur };
    G.state = "race";                               // pm-restart: inside the running sprint
    wa.restoreBase();
    const b = wa.startChangeable(0);
    assert.deepEqual({ to: b.to, dur: b.dur }, first, `seed ${seed}: a restart of the same seed must play the same weather`);
  }
  assert.ok(capped > 0, "the fixture must exercise the sprint cap");
});

test("a Grand Prix (no sprint) still sizes its plan for the full race", () => {
  const gp = boot({ season: { stage: "race", round: 0 }, raceLaps: 9 });
  const solo = boot({ season: null, raceLaps: 9 });
  assert.deepEqual(JSON.parse(JSON.stringify(gp.wa.planFor())), JSON.parse(JSON.stringify(solo.wa.planFor())));
});

test("segAt under a local shower allocates no param object or comparator per call", () => {
  let arc = null, b = null;
  for (let seed = 1; seed < 64 && !(arc && arc.cell); seed++) {
    b = boot({ simSeed: () => seed, season: null, raceLaps: 25, track: { total: 5800 } },
      ["js/race/rain-cells.js", "js/race/weather-arc.js"]);
    arc = b.wa.startChangeable(0);
  }
  assert.ok(arc && arc.cell, "a seed must draw a local shower");
  const { ctx, wa } = b;
  const params = new Set(), cmps = new Set();
  const RC = ctx.RainCells;   // frozen: weather-arc reads the global at call time, so wrap the module instead
  ctx.RainCells = Object.assign({}, RC, {
    segWet: (p, frac, t) => { params.add(p); return RC.segWet(p, frac, t); },
    grid: (p, rs, t, out, m) => { params.add(p); return RC.grid(p, rs, t, out, m); },   // the per-step refill (#15005)
  });
  ctx.__cmps = cmps;
  vm.runInContext(`(() => { const s = Array.prototype.sort; Array.prototype.sort = function (f) { if (f) __cmps.add(f); return s.call(this, f); }; })()`, ctx);
  let calls = 0;
  for (let step = 1; step <= 20; step++) {
    arc.t = step * 3;
    wa.wetness();
    calls += arc._sg.length;
  }
  assert.ok(calls >= 20 * 24, `the grid refilled every step (${calls} segAt calls)`);
  assert.equal(params.size, 1, `${params.size} param objects for ${calls} segAt calls`);
  assert.ok(cmps.size <= 1, `${cmps.size} sort comparators for ${calls} segWet calls`);
});
