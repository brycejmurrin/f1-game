/* forecast.test.mjs — the weather FORECAST (js/race/forecast.js) and the engineer calls it drives.
 *
 * What is pinned, and why:
 *  1. The TIMELINE is the weather's own: the event times come off the same closed-form road lag WeatherArc
 *     walks (a drift guard runs the real weather-arc.js beside it), and the rain onset is the arc's `wetIn`.
 *  2. The UNCERTAINTY is honest: the stated time is inside ±max(20 s, 10 % of lead) (never more than half the
 *     lead), never the exact answer far out, converging on the truth monotonically as the event nears, with a
 *     confidence that falls with lead (iRacing's Tempest: uncertainty grows with lead —
 *     https://www.iracing.com/?p=272386; F1's forecaster speaks in timed statements —
 *     https://www.formula1.com/en/latest/features/2016/9/how-weather-forecasting-works-in-f1.html).
 *  3. DETERMINISM: one seed + one arc = one forecast (a replay); the pre-race plan forecast is the green's arc
 *     forecast (friend peers share the host's plan and seed 0).
 *  4. A stable-weather race has NO forecast.
 *  5. The ENGINEER says it at the right distances — an early call, ~2 laps, ~1 lap, "rain is here", "drying —
 *     slicks in ~N laps" — with tread advice matching TyreModel.treadFor, and never twice per bucket.
 *
 * Real js/physics/tyre-model.js, js/race/weather-arc.js, js/race/forecast.js and js/race/engineer.js in a VM.
 * Run: node --test tests/unit/forecast.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (f) => readFileSync(join(ROOT, f), "utf8");

function load() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, isFinite, WeakMap, Error, String });
  ctx.window = ctx;
  seedLog(ctx);
  ctx.Particles = { rainShow() {} };
  ctx.GameAudio = { startRain() {}, stopRain() {}, setRainLevel() {} };
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
                   "js/physics/tyre-model.js", "js/physics/ai-pitwall.js", "js/race/rain-cells.js", "js/race/weather-arc.js", "js/race/forecast.js", "js/race/race-control.js", "js/ui/hud-strategy.js", "js/race/engineer.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return ctx;
}
const ctx = load();
const F = ctx.Forecast, T = ctx.TyreModel, E = ctx.RaceEngineer;
const plain = (v) => JSON.parse(JSON.stringify(v));   // VM-realm arrays/objects → this realm's, for deepEqual

// A WeatherArc on a stub G with a shared race clock — the way game.js ticks it.
function weatherArc(G) {
  Object.assign(G, {
    raceWeather: G.raceWeather || "dry", soundOn: false, state: "race", raceT: 0,
    applyRaceSettings() {}, announce: G.announce || (() => true),
    wxArc: { isWetRoad: () => wa.wetness() >= 0.25, isWetAt: () => false, seedDrizzle: () => {} },
  });
  const wa = ctx.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  return wa;
}

// ── 1. the timeline ─────────────────────────────────────────────────────────

test("the timeline is the arc's: dry→rain gives rain then heavy, rain→dry easing then drying, at the tread crossings", () => {
  const G = {};
  const wa = weatherArc(G);
  const a = wa.startArc("dry", "rain", 259);
  const tl = F.timeline(a);
  assert.deepEqual(plain(tl.map((e) => e.kind)), ["rain", "heavy"]);
  assert.equal(tl[0].T, a.wetIn, "rain onset IS WeatherArc's own wetIn");
  // Brute force: the first second the tread changes, sampled on the closed form.
  const firstTread = (arc, pred) => { for (let t = 0; t < 2000; t += 0.25) if (pred(T.treadFor(null, F.wetAt(arc, t)))) return t; return null; };
  assert.ok(Math.abs(tl[1].T - firstTread(a, (x) => x >= 2)) <= 0.25, `heavy at ${tl[1].T}`);
  const d = { from: "rain", to: "dry", dur: 240, t: 0 };
  const dl = F.timeline(d);
  assert.deepEqual(plain(dl.map((e) => e.kind)), ["easing", "drying"]);
  assert.ok(Math.abs(dl[0].T - firstTread(d, (x) => x <= 1)) <= 0.25);
  assert.ok(Math.abs(dl[1].T - firstTread(d, (x) => x <= 0)) <= 0.25);
  // The ramp's own 0.25 is 180 s in; standing water lags it by ~τ_dry (36 s) — the forecast carries the lag.
  assert.ok(dl[1].T > 180 + 30, `the slick crossover ignores the drying lag: ${dl[1].T}`);
  assert.deepEqual(plain(F.timeline({ from: "dry", to: "wet", dur: 200, t: 0 }).map((e) => e.kind)), ["rain"], "a drizzle never turns heavy");
  assert.deepEqual(plain(F.timeline({ from: "dry", to: "fog", dur: 200, t: 0 })), [], "a lateral walk moves no water");
  // A future "storm" stage is heavy rain for the road, and named so.
  const s = F.compute({ arc: { from: "dry", to: "storm", dur: 200, t: 0 }, lapS: 90 });
  assert.deepEqual(plain(s.events.map((e) => e.what)), ["rain starts", "heavy rain/storm"]);
});

test("drift guard: Forecast's road model is WeatherArc's — the real weather-arc.js, sampled through four arcs", () => {
  for (const [from, to, dur] of [["dry", "rain", 259], ["rain", "dry", 180], ["wet", "dry", 130], ["dry", "wet", 300], ["wet", "rain", 150]]) {
    const G = { raceWeather: from };
    const wa = weatherArc(G);
    const a = wa.startArc(from, to, dur);
    for (let t = 0; t <= dur + 200 && wa.arc; t += 7) {
      G.raceT = t; wa.tick(7);
      if (!wa.arc) break;
      assert.ok(Math.abs(wa.wetness() - F.wetAt(a, a.t)) < 1e-9, `${from}→${to} at ${a.t}: ${wa.wetness()} vs ${F.wetAt(a, a.t)}`);
    }
  }
  // …and the constants are WeatherArc's.
  assert.match(read("js/race/weather-arc.js"), new RegExp(`TAU_WET = ${F.TAU_WET}, TAU_DRY = ${F.TAU_DRY}`));
});

// Recorded on deploy tip 2b49106c before Forecast.wetAt called WeatherArc.wetAt.
// Forecast fills a missing w0 / dur; both functions then return these numbers.
test("one wetness ramp: the pin is unchanged for e <= 0, a missing w0, a missing dur, wetting and drying", () => {
  const pin = [
    { name: "e <= 0", arc: { from: "dry", to: "rain", w0: 0, dur: 120 }, e: 0, out: 0 },
    { name: "e < 0", arc: { from: "wet", to: "rain", w0: 0.5, dur: 80 }, e: -4, out: 0.5 },
    { name: "missing w0", arc: { from: "wet", to: "rain", dur: 100 }, e: 40, out: 0.6602695178799634 },
    { name: "missing w0 at e <= 0", arc: { from: "rain", to: "dry", dur: 90 }, e: 0, out: 1 },
    { name: "missing dur", arc: { from: "dry", to: "rain", w0: 0 }, e: 30, out: 0.36980236611413453 },
    { name: "wetting", arc: { from: "dry", to: "rain", w0: 0, dur: 120 }, e: 40, out: 0.26711586313327235 },
    { name: "wetting past dur", arc: { from: "dry", to: "wet", w0: 0, dur: 60 }, e: 90, out: 0.498433017429443 },
    { name: "drying", arc: { from: "rain", to: "dry", w0: 1, dur: 180 }, e: 50, out: 0.872351780466763 },
    { name: "drying past dur", arc: { from: "rain", to: "dry", w0: 1, dur: 180 }, e: 240, out: 0.0375205938072444 },
  ];
  const W = ctx.WeatherArc;
  assert.equal(typeof W.wetAt, "function");
  assert.equal(W.TAU_WET, 8);
  assert.equal(W.TAU_DRY, 36);
  assert.equal(F.TAU_WET, W.TAU_WET);
  assert.equal(F.TAU_DRY, W.TAU_DRY);
  for (const row of pin) {
    const got = F.wetAt(row.arc, row.e);
    assert.equal(got, row.out, row.name);
    const w0 = typeof row.arc.w0 === "number" ? row.arc.w0 : F.wetAt(row.arc, 0);
    const dur = Math.max(1, row.arc.dur || 60);
    assert.equal(W.wetAt({ w0, to: row.arc.to, dur }, row.e), got, row.name + " ramp");
  }
});

// ── 2. uncertainty ──────────────────────────────────────────────────────────

test("the stated time is inside a bound that grows with lead, never exact far out, and converges monotonically", () => {
  const arc = { from: "dry", to: "rain", dur: 420, t: 0 };
  const truth = F.timeline(arc);
  for (let seed = 1; seed <= 60; seed++) {
    let prev = {};
    for (let t = 0; t < truth[1].T; t += 3) {
      arc.t = t;
      const f = F.compute({ arc, lapS: 90, seed, raceT: t });
      for (const e of f.events) {
        const T0 = truth.find((x) => x.kind === e.kind).T, lead = T0 - t, err = e.in - lead;
        const bound = Math.min(0.5 * lead, Math.max(20, 0.1 * lead));
        assert.ok(Math.abs(err) <= bound + 1, `seed ${seed} ${e.kind} lead ${lead}: err ${err} > ±${bound}`);
        if (lead >= 100) assert.ok(Math.abs(err) >= 0.25 * bound - 1, `seed ${seed}: exact answer revealed ${lead} s out`);
        if (prev[e.kind]) {
          assert.ok(e.in <= prev[e.kind].in, `seed ${seed}: the stated lead went UP (${prev[e.kind].in} → ${e.in})`);
          assert.ok(e.confidence >= prev[e.kind].confidence, "confidence rose as the event neared");
        }
        prev[e.kind] = e;
      }
    }
  }
  assert.equal(F.errBound(600), 60);
  assert.equal(F.errBound(100), 20);
  assert.equal(F.errBound(10), 5);
  assert.ok(F.confidenceFor(30) > F.confidenceFor(240) && F.confidenceFor(240) > F.confidenceFor(900));
});

// ── 3. determinism ──────────────────────────────────────────────────────────

test("one seed + one arc = one forecast; seeds differ; the pre-race plan forecast IS the green's", () => {
  const arc = { from: "dry", to: "rain", dur: 300, t: 20 };
  const a = JSON.stringify(F.compute({ arc, lapS: 100, seed: 7, raceT: 20, lap: 1 }));
  assert.equal(JSON.stringify(F.compute({ arc: { ...arc }, lapS: 100, seed: 7, raceT: 20, lap: 1 })), a);
  const ins = new Set();
  for (let s = 0; s < 12; s++) ins.add(F.compute({ arc, lapS: 100, seed: s }).events[0].in);
  assert.ok(ins.size > 3, `the error does not depend on the seed: ${[...ins]}`);
  // Friend race: both peers pass seed 0 and the host's {to, dur}; before the green the plan reads the same.
  const plan = F.compute({ plan: { to: "rain", dur: 300 }, from: "dry", lapS: 100, seed: 0 });
  const green = F.compute({ arc: { from: "dry", to: "rain", dur: 300, t: 0 }, lapS: 100, seed: 0 });
  assert.deepEqual(plain(plan.events), plain(green.events));
  assert.match(plan.text, /^Rain expected in ~[\d.]+ (min|s) \(lap \d+\), heavy from ~lap \d+ — \d+%$/);
});

// ── 4. stable weather ───────────────────────────────────────────────────────

test("no forecast in a stable-weather race; a lateral walk says no rain", () => {
  assert.equal(F.compute({}), null);
  assert.equal(F.compute({ arc: null, plan: null, lapS: 90 }), null);
  const fog = F.compute({ arc: { from: "dry", to: "overcast", dur: 200, t: 10 }, lapS: 90 });
  assert.deepEqual(plain(fog.events), []);
  assert.equal(fog.text, "No rain expected");
  // …and the engineer publishes nothing without an arc.
  const r = race({ arc: null });
  r.run(400);
  assert.equal(r.eng.forecast(), null);
  assert.equal(r.calls.length, 0, r.calls.join(" | "));
});

// ── 5. the engineer ─────────────────────────────────────────────────────────

// One local car lapping in LAP_S on a real WeatherArc + TyreModel, the engineer ticked each second.
const LAP_S = 90, LEN = 4050;
function race({ from = "dry", to = "rain", dur = 420, tread = 0, arc = true, seed = 3, laps = 20 } = {}) {
  const calls = [];
  const G = { raceWeather: from, lapsTarget: laps, track: { total: LEN, def: {} }, cautionLevel: () => 0,
    simSeed: () => seed, netPlay: { active: () => false } };
  G.announce = (msg, d, kind) => { if (!/^WEATHER:/.test(msg)) calls.push({ t: G.raceT, lap: c.lap, msg, kind }); return true; };
  const wa = weatherArc(G);
  Object.defineProperty(G, "weatherArc", { get: () => wa.arc });
  G.trackWetness = () => wa.wetness();
  G.tyres = T.create({ lapsTarget: laps, track: G.track, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather: from });
  G.tyres.setLevel("real");
  const eng = E.create(G);
  const c = { human: true, local: true, speed: LEN / LAP_S, lap: 1, consistency: 0.75, accSm: 0, lastLap: 0, prog: 0 };
  G.tyres.fit(c, { id: "t", code: "M", life: 0.88, off: 0, tread, colour: [1, 1, 1] });
  c.lap = 4; c.tyreLap0 = 1; c.tyreTs = T.optTemp(0.88); c.tyreTb = T.optTemp(0.88);
  if (arc) wa.startArc(from, to, dur);
  function run(secs) {
    for (let i = 0; i < secs; i++) {
      G.raceT += 1; c.prog += LEN / LAP_S;
      if (c.prog >= (c.lap - 3) * LEN) { c.lap++; c.lastLap = LAP_S; }
      wa.tick(1);
      c.tyreWear = 0; c.tyreWearF = 0; c.tyreWearR = 0;   // a fresh set: the forecast is the only news
      eng.update(c, 1);
    }
  }
  return { G, wa, eng, c, calls, run, said: () => calls.map((x) => `${x.t}s L${x.lap} ${x.msg}`) };
}

test("dry→rain: an early call, ~2 laps, ~1 lap, then RAIN IS HERE — BOX FOR INTERS; never twice per bucket", () => {
  const r = race({ dur: 1500 });
  const wetIn = r.wa.arc.wetIn;
  r.run(Math.ceil(wetIn) + 30);
  const rain = r.calls.filter((x) => /^RAIN IN/.test(x.msg));
  const n = rain.map((x) => +/^RAIN IN (\d+)/.exec(x.msg)[1]);
  assert.ok(n[0] >= 3, `the first call is the early one: ${r.said().join(" | ")}`);
  assert.equal(rain[0].t, 1, "said at the green");
  assert.match(rain[0].msg, /\(~\d+ MIN, \d+%, HEAVY BY LAP \d+\) — BE READY$/, "the early call carries time, confidence and the heavy phase");
  assert.deepEqual(n.slice(1), [2, 1], `refreshes at ~2 and ~1 lap only: ${r.said().join(" | ")}`);
  // Each refresh lands within its lap of the truth (the stated time is fuzzy, the call is not wrong by a lap).
  for (let i = 1; i < rain.length; i++) assert.ok(Math.abs((wetIn - rain[i].t) / LAP_S - n[i]) <= 1, `${rain[i].msg} at ${rain[i].t}, wet at ${wetIn}`);
  const here = r.calls.find((x) => /^RAIN IS HERE/.test(x.msg));
  assert.ok(here, `no RAIN IS HERE: ${r.said().join(" | ")}`);
  assert.ok(here.t >= wetIn && here.t <= wetIn + 10, `RAIN IS HERE at ${here.t}, the road turned at ${wetIn}`);
  assert.equal(here.msg, "RAIN IS HERE — BOX FOR " + ["SLICKS", "INTERS", "WETS"][T.treadFor(null, r.wa.wetness())], "the tread treadFor wants");
  assert.equal(here.kind, "box");
  assert.equal(r.calls.length, new Set(r.calls.map((x) => x.msg)).size, `a line said twice: ${r.said().join(" | ")}`);
  assert.ok(r.calls.length <= 5, `spam: ${r.said().join(" | ")}`);
  // The accessor: the published forecast is the engineer's, and it is the forecast object.
  const f = r.eng.forecast();
  assert.ok(f && Array.isArray(f.events) && typeof f.text === "string");
  assert.equal(f, F.current());
});

test("a car already on inters hears RAIN IS HERE as confirmation, not a box call", () => {
  const r = race({ to: "wet", dur: 300, tread: 1 });
  r.run(Math.ceil(r.wa.arc.wetIn) + 20);
  const here = r.calls.find((x) => /^RAIN IS HERE/.test(x.msg));
  assert.ok(here, r.said().join(" | "));
  assert.equal(here.msg, "RAIN IS HERE — INTERS ARE RIGHT, KEEP IT ON THE ROAD");
  assert.equal(here.kind, "info");
});

test("rain→dry on full wets: RAIN EASING — INTERS, then IT'S DRYING — SLICKS IN ~N LAPS, then the box call", () => {
  const r = race({ from: "rain", to: "dry", dur: 600, tread: 2 });
  const truth = F.timeline(r.wa.arc);
  r.run(Math.ceil(truth[0].T) + 5);
  const ease = r.calls.filter((x) => /^RAIN EASING — INTERS IN ~\d+ LAPS?/.test(x.msg));
  assert.ok(ease.length >= 1 && ease.length <= 3, r.said().join(" | "));
  // Swap to inters at the easing (what the crew would fit); the slick call follows.
  r.G.tyres.fit(r.c, { id: "i", code: "I", life: 0.88, off: 0, tread: 1, colour: [1, 1, 1] });
  r.c.tyreLap0 = r.c.lap - 3;
  r.c.tyreTs = T.optTemp(0.88); r.c.tyreTb = T.optTemp(0.88);
  r.run(Math.ceil(truth[1].T - truth[0].T) + 20);
  const dry = r.calls.filter((x) => /^IT'S DRYING — SLICKS IN ~\d+ LAPS?/.test(x.msg));
  assert.ok(dry.length >= 1 && dry.length <= 3, `drying calls: ${r.said().join(" | ")}`);
  assert.ok(dry.every((x) => x.t < truth[1].T), "every drying call comes before the crossover");
  assert.ok(r.calls.some((x) => x.msg === "TRACK IS DRY — BOX FOR SLICKS" && x.t >= truth[1].T), `no slick box call: ${r.said().join(" | ")}`);
});

test("wet→rain on inters: HEAVY RAIN IN ~N LAPS — FULL WETS NEXT, then the box call for wets", () => {
  const r = race({ from: "wet", to: "rain", dur: 600, tread: 1 });
  const heavyT = F.timeline(r.wa.arc)[0].T;
  r.run(Math.ceil(heavyT) + 10);
  const h = r.calls.filter((x) => /^HEAVY RAIN IN ~\d+ LAPS? \(.*\) — FULL WETS NEXT$/.test(x.msg));
  assert.ok(h.length >= 1 && h.length <= 3, r.said().join(" | "));
  assert.ok(r.calls.some((x) => x.msg === "RAIN — BOX FOR WETS" && x.t >= heavyT - 1), `no wets call: ${r.said().join(" | ")}`);
});

test("rain before the planned stop names the box lap and the tread treadFor wants, once per bucket", () => {
  const r = race({ dur: 1500 });
  r.c.pitPlan = { lapsAt: [r.c.lap + 12], seq: ["M", "H"] };
  r.run(Math.ceil(r.wa.arc.wetIn) - 2);
  const plan = r.calls.filter((x) => /^RAIN BEFORE THE STOP/.test(x.msg));
  // One call per bucket for a lap already named; a call naming another lap is news (#16645).
  const lapOf = (x) => +/BOX LAP (\d+)/.exec(x.msg)[1], moved = plan.filter((x, i) => i > 0 && lapOf(x) !== lapOf(plan[i - 1])).length;
  assert.ok(plan.length >= 2 && plan.length - moved <= 3 && moved <= 1, r.said().join(" | "));
  assert.ok(plan.every((x) => / FOR INTERS \(/.test(x.msg)), "the onset wants inters (treadFor 0.25)");
  // The box lap is the forecast's onset lap: within a lap of the truth from the first call, and it does not
  // wander as the estimate converges (three calls — early, ~2, ~1 — not one per lap).
  const trueLap = 4 + Math.floor(r.wa.arc.wetIn / LAP_S);   // the car starts lap 4 at the line, LAP_S laps
  for (const x of plan) assert.ok(Math.abs(+/BOX LAP (\d+)/.exec(x.msg)[1] - trueLap) <= 1, `${x.msg} vs lap ${trueLap}`);
  assert.match(plan[0].msg, /HEAVY BY LAP \d+\)$/, "the early call carries the heavy phase");
});

test("source: the engineer reads Forecast through a typeof guard, and the lap-count lines key on buckets", () => {
  const src = read("js/race/engineer.js");
  assert.match(src, /typeof Forecast === "undefined"/);
  assert.match(src, /case "rain": return lapBucket[\s\S]*case "rainplan": return lapBucket/);
  assert.match(read("tools/manifest.cjs"), /"js\/race\/forecast\.js"/);
});


test("the real derived local-shower preview counts from lap 1 without arming race state", () => {
  const local = load();
  for (const file of ["js/core/hash32.js", "js/race/rain-cells.js"])
    vm.runInContext(read(file).replace(/^const\b/gm, "var"), local, { filename: absSrc(file) });
  local.Career = { inCareer: () => false, hash: local.Hash32.unit };
  const G = { state: "menu", raceT: 0, raceWeather: "dry", raceRound: 0, raceLaps: 5, lapsTarget: 5,
    track: { total: 7004 }, simSeed: () => 20, netPlay: { active: () => false },
    announce() {}, applyRaceSettings() {}, soundOn: false };
  const wa = local.WeatherArc.create(G, { isTimeTrial: () => false, isQuali: () => false });
  wa.changeable = true;
  const preview = wa.previewArc();
  assert.ok(preview.cell, "real Hash32 seed derives a local shower");
  assert.equal(wa.arc, null, "preview does not arm weather");
  const lapS = G.track.total / 45;
  const before = local.Forecast.compute({ arc: preview, seed: 20, lapS });
  const armed = wa.startChangeable(0);
  const openingLap = local.Forecast.compute({ arc: armed, seed: 20, lapS, lap: 1 });
  const grid = local.Forecast.compute({ arc: armed, seed: 20, lapS, lap: 0 });
  assert.deepEqual(plain(before.events), plain(openingLap.events));
  assert.equal(before.text, openingLap.text);
  const again = /, dry again ~lap (\d+) — \d+%$/.exec(before.text);
  assert.ok(preview.dryIn > preview.cell.life && again && +again[1] >= before.events[0].lap, `the preview says when it is over (#15234): ${before.text}`);
  assert.equal(before.events.length, 1, "local shower never promises global full wets");
  const [rain] = before.events;
  assert.equal(rain.kind, "rain");
  assert.equal(rain.in, 216, "the rain ETA falls in the second lap");
  assert.equal(rain.lap, 2);
  assert.equal(grid.events[0].in, rain.in);
  assert.equal(grid.events[0].lap, 1, "an explicit grid lap retains the live lap offset");
});

test("#14764: a local shower with no tyre event is still forecast as rain while it lasts", () => {
  // Every cell RainCells draws, from a dry and a wet start, through the arc WeatherArc arms (its own wetIn).
  const G = { raceWeather: "dry", raceLaps: 10, lapsTarget: 10, track: { total: 5793 }, simSeed: () => 1, raceRound: 0, netPlay: { active: () => false } };
  const wa = weatherArc(G);
  wa.changeable = true;
  let bare = 0;
  for (const from of ["dry", "wet"]) for (const to of ["wet", "rain", "storm"]) for (let dur = 120; dur < 420; dur += 7) {
    if (from === to) continue;
    G.raceWeather = from; wa.arc = null; wa.endChangeable(true); G.raceWeather = from; wa.plan = { to, dur };
    const a = wa.startChangeable(0);
    if (!a.cell) continue;
    for (const t of [0, 10, dur / 2, a.cell.life - 1]) {
      const f = F.compute({ arc: { ...a, t }, lapS: 90 }), at = `${from}->${to} ${dur} s at ${t}`;
      assert.doesNotMatch(f.text, /No rain expected|no change expected/, at);
      if (f.events.length) continue;
      bare++;
      assert.equal(f.text, `Local shower — ${from === "wet" ? "heavier rain" : "rain"} on part of the lap`, at);
    }
    // Before a late change (#15545) the shower is still to come.
    const early = F.compute({ arc: { ...a, t: -300, start: 400 }, lapS: 90 });
    if (!early.events.length) assert.match(early.text, /^Local shower expected — /, `${from}->${to} ${dur} s before it`);
    // Once it has passed it is not forecast any more.
    assert.doesNotMatch(F.compute({ arc: { ...a, t: a.cell.life + 1 }, lapS: 90 }).text, /shower/);
  }
  assert.ok(bare > 50, "the sweep met showers with no tyre event: " + bare);
});

test("#11262 B3: a re-targeted local arc (w0s, no cell) times its events off the LAP MEAN WeatherArc walks", () => {
  // startArc's w0 IS the lap mean of w0s, and the ramp is affine in w0 — so the scalar mirror is exact while every
  // segment moves one way. A "wet" target splits them: soaked segments dry (τ_dry) while damp ones wet (τ_wet).
  const w0s = Float64Array.from({ length: 128 }, (_, i) => (i < 96 ? 1 : 0.1));
  const w0 = w0s.reduce((m, w) => m + w, 0) / w0s.length;
  const G = { raceWeather: "rain" };
  const wa = weatherArc(G);
  const a = { from: "rain", to: "wet", dur: 200, t: 0, w0, w0s, i0: 1, seq: ctx.WeatherArc.arcSeq("rain", "wet"), t0: 0 };
  wa.arc = a;
  const tl = F.timeline(a);
  assert.deepEqual(plain(tl.map((e) => e.kind)), ["easing"]);
  // The truth: WeatherArc's own lap mean (wetness() under a local arc), bisected on its clock.
  const meanAt = (t) => { a.t = t; return wa.wetness(); };
  let lo = 0, hi = 2000;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (T.treadFor(null, meanAt(m)) <= 1) hi = m; else lo = m; }
  assert.ok(Math.abs(tl[0].T - hi) < 0.05, `easing ${tl[0].T} vs the lap mean's ${hi}`);
  const scalar = F.timeline({ from: "rain", to: "wet", dur: 200, t: 0, w0 });
  assert.ok(Math.abs(scalar[0].T - hi) > 5, `the scalar mirror is off on this arc: ${scalar[0].T} vs ${hi}`);
  // The live readout reads the same mean when the caller passes none.
  a.t = 60;
  assert.ok(Math.abs(F.compute({ arc: a, lapS: 90 }).wetNow - meanAt(60)) < 1e-9);
});

test("#14849: statedArc reads the STATED onsets, never the true ramp length", () => {
  const rain = { in: 100 }, heavy = { in: 160 };
  const read = (dur, h = heavy) => plain(E.statedArc({ from: "dry", to: "rain", dur, t: 30, w0: 0 }, rain, h));
  const s = read(200);
  assert.deepEqual(read(900), s, "the true dur changes nothing");
  assert.deepEqual(Object.keys(s.arc).sort(), ["dur", "from", "to", "w0"]);
  const [r, h] = F.timeline(s.arc);
  assert.ok(Math.abs(h.T - r.T - 60) < 0.5, `crossings ${h.T - r.T} s apart, stated 60`);
  assert.ok(Math.abs(r.T - s.now - 100) < 1e-6, "the onset is the stated lead away");
  assert.ok(read(200, { in: 400 }).arc.dur > s.arc.dur, "a later flood is a longer ramp");
  assert.equal(E.statedArc({ from: "dry", to: "wet", dur: 200, w0: 0 }, rain, undefined), null, "no heavy rain stated");
  assert.equal(E.statedArc({ from: "dry", to: "rain", dur: 200, w0: 0, cell: {} }, rain, heavy), null, "a local shower");
});

// ── 6. a local shower ends (#15234) ─────────────────────────────────────────

// Arm the MIXED plan {to, dur} the way a race does; the arc is local when RainCells draws a cell for it.
function armShower(from, to, dur, total = 5793) {
  const G = { raceWeather: from, raceLaps: 10, lapsTarget: 10, track: { total }, simSeed: () => 1, raceRound: 0, netPlay: { active: () => false } };
  const wa = weatherArc(G);
  wa.changeable = true; wa.plan = { to, dur };
  return { wa, a: wa.startChangeable(0) };
}

test("#15234: once a local shower has passed, the forecast counts down to slicks, never before", () => {
  let turned = 0, drying = 0;
  for (const from of ["dry", "wet"]) for (const to of ["wet", "rain", "storm"]) for (let dur = 90; dur <= 420; dur += 6) {
    if (from === to) continue;
    const { wa, a } = armShower(from, to, dur), life = a.cell && a.cell.life;
    if (!a.cell) continue;
    const at = (t) => { a.t = t; const wetNow = wa.wetness(); return { wetNow, f: F.compute({ arc: a, lapS: 90, seed: 5, wetNow }) }; };
    const kinds = (t) => plain(at(t).f.events.map((e) => e.kind)), label = `${from}->${to} ${dur} s`;
    for (let t = 0; t < life; t += 15) assert.ok(!kinds(t).includes("drying"), `${label}: drying stated at ${t}, rain until ${life}`);
    assert.ok(!kinds(life - 0.01).includes("drying"), label);
    if (from === "wet" || a.wetIn == null) {
      assert.equal(a.dryIn, null, label);
      for (let t = life; t < life + 120; t += 10) assert.deepEqual(kinds(t), [], label);
      continue;
    }
    turned++;
    assert.ok(a.dryIn > a.wetIn, label);
    assert.ok(at(a.dryIn - 0.1).wetNow >= 0.25 && at(a.dryIn + 0.1).wetNow < 0.25, `${label}: dryIn is the lap mean's crossing`);
    for (let t = Math.max(life, a.dryIn); t < life + 200; t += 5) assert.ok(at(t + 0.1).wetNow < 0.25, `${label}: slicks for good`);
    if (a.dryIn <= life) continue;
    drying++;
    for (const t of [life, (life + a.dryIn) / 2, a.dryIn - 0.1]) {
      const { f } = at(t);
      assert.deepEqual(plain(f.events.map((e) => e.kind)), ["drying"], `${label} at ${t}`);
      assert.match(f.text, /^Track drying — slicks in /, label);
      assert.doesNotMatch(f.text, /no change expected/, label);
    }
    assert.deepEqual(kinds(a.dryIn + 0.1), [], label);
  }
  assert.ok(turned > 20 && drying > 20, `the sweep met showers that turned the lap: ${turned}, ${drying}`);
});

test("#15234: a car on inters hears IT'S DRYING once, after the shower has ended", () => {
  // The shower with the longest drying phase on this lap length, so the call has room.
  let best = null;
  for (const to of ["wet", "rain", "storm"]) for (let dur = 90; dur <= 420; dur += 6) {
    const { a } = armShower("dry", to, dur, LEN), gap = a.cell && a.dryIn != null ? a.dryIn - a.cell.life : 0;
    if (gap > (best ? best.gap : 0)) best = { to, dur, gap };
  }
  assert.ok(best && best.gap > 5, "a shower that dries back");
  const r = race({ arc: false, tread: 1 });
  r.wa.changeable = true; r.wa.plan = { to: best.to, dur: best.dur };
  const a = r.wa.startChangeable(0), life = a.start + a.cell.life, dryIn = a.start + a.dryIn;   // on the race clock
  r.run(Math.ceil(dryIn) + 30);
  const dry = r.calls.filter((x) => /^IT'S DRYING/.test(x.msg));
  assert.equal(dry.length, 1, r.said().join(" | "));
  assert.match(dry[0].msg, /^IT'S DRYING — SLICKS IN ~1 LAP/);
  assert.ok(dry[0].t >= life && dry[0].t < dryIn, `said at ${dry[0].t}; rain to ${life}, slicks at ${dryIn}`);
});

test("#15234: the pre-race rain line says when a local shower is over; a lap-wide arc has no such clause", () => {
  let n = 0;
  for (const to of ["wet", "rain", "storm"]) for (let dur = 90; dur <= 420; dur += 6) {
    const { a } = armShower("dry", to, dur);
    if (!a.cell || a.dryIn == null) continue;
    n++;
    for (let seed = 0; seed < 5; seed++) {
      const text = F.compute({ arc: a, lapS: 90, seed }).text;
      const m = /^Rain expected in .* \(lap (\d+)\), dry again ~lap (\d+) — \d+%$/.exec(text);
      assert.ok(m, text);
      assert.ok(+m[2] >= +m[1], text);
      assert.equal(F.compute({ arc: a, lapS: 90, seed }).text, text, "one seed, one line");
      assert.match(F.compute({ arc: a, seed }).text, /, dry again in ~[\d.]+ (min|s) — \d+%$/, "no lap length: the lead time");
    }
  }
  assert.ok(n > 20, `previewed showers: ${n}`);
  for (const to of ["wet", "rain", "storm"])
    assert.doesNotMatch(F.compute({ arc: { from: "dry", to, dur: 300, t: 0 }, lapS: 90 }).text, /dry again/);
});

test("#15234: a computed forecast carries only the fields something reads", () => {
  assert.deepEqual(Object.keys(F.compute({ arc: { from: "dry", to: "rain", dur: 300, t: 0 }, lapS: 90 })).sort(),
    ["events", "from", "text", "to", "wetNow", "where"]);
});

test("#15545: a late change is forecast from the green, counted to its real onset, and never called as here", () => {
  const G = { raceWeather: "dry", raceLaps: 40, lapsTarget: 40, track: { total: 5793 }, simSeed: () => 1, raceRound: 0, netPlay: { active: () => false } };
  const wa = weatherArc(G); wa.changeable = true;
  let a, dur = 150;   // a lap-wide plan with a long wait
  do { wa.arc = null; G.raceWeather = "dry"; wa.plan = { to: "rain", dur: ++dur }; a = wa.startChangeable(0); } while (a.cell || a.start < 900);
  const lead = (t) => { G.raceT = t; wa.tick(0); return F.compute({ arc: wa.arc, raceT: t, lapS: 90 }).events[0]; };
  assert.ok(Math.abs(F.compute({ arc: { ...a, t: -a.start }, lapS: 90 }).events[0].at - (a.start + a.wetIn)) <= F.errBound(a.start + a.wetIn) + 1, "a preview states it from the green");
  // The drying crossings follow the arc's own lag, on one road value and on a per-segment start.
  for (const extra of [{}, { w0s: [1, 1] }]) {
    const T3 = [36, 108].map((tauD) => F.timeline({ from: "rain", to: "dry", dur: 200, w0: 1, t: 0, tauD, ...extra }).at(-1).T);
    assert.ok(T3[1] > T3[0] + 40, `${T3}`);
  }
  const long = F.timeline({ from: "rain", to: "dry", dur: 1, w0: 1, t: 0, tauD: 1e4 }).at(-1).T;
  assert.ok(long > 1e4, `the search window follows the lag: ${long}`);
  for (const t of [0, 300, a.start, a.start + 10]) {
    const e = lead(t), left = a.start + a.wetIn - t;
    assert.equal(e.kind, "rain"); assert.ok(Math.abs(e.in - left) <= F.errBound(left) + 1, `at ${t}: ${e.in} for ${left}`);
  }
});

test("#15545: the engineer calls late rain at its distance, and IT'S DRYING only once a late change has started", () => {
  for (const [from, to, tread, re] of [["dry", "rain", 0, /^RAIN IN (\d+) LAP/], ["wet", "dry", 1, /^IT'S DRYING/]]) {
    const r = race({ from, to, tread, arc: false, laps: 40 });
    r.wa.changeable = true;
    let a, dur = 150;
    do { r.wa.arc = null; r.wa.restoreBase(); r.wa.plan = { to, dur: ++dur }; a = r.wa.startChangeable(0); } while (a.cell || a.start < 700 || a.start > 1100);
    r.run(a.start + a.dur + 200);
    const hit = r.calls.filter((x) => re.test(x.msg));
    assert.ok(hit.length, r.said().join(" | "));
    if (from === "wet") assert.ok(hit.every((x) => x.t >= a.start), `drying called at ${hit[0].t}, starts ${a.start}`);
    else assert.ok(hit[0].t < 100 && +re.exec(hit[0].msg)[1] >= 5, `the first call counts the wait: ${hit[0].msg}`);
  }
  // A road already wet has no onset to wait for: heavier rain to come is not "RAIN IN n LAPS".
  const r = race({ from: "wet", to: "rain", tread: 1, arc: false, laps: 40 });
  r.wa.changeable = true;
  let a, dur = 150;
  do { r.wa.arc = null; r.wa.restoreBase(); r.wa.plan = { to: "rain", dur: ++dur }; a = r.wa.startChangeable(0); } while (a.cell || a.start < 300);
  r.run(200);
  assert.ok(!r.calls.some((x) => /^RAIN IN/.test(x.msg)), r.said().join(" | "));
});

test("RAIN IS HERE waits for the road to turn, though the tread call looks ahead (#16221)", () => {
  const r = race({ dur: 1500 }), wetIn = r.wa.arc.wetIn;
  r.G.pits = { recommendedTread: () => 1, estimate: () => null };   // the wall already wants inters
  for (const [dt, want] of [[-60, null], [-1, null], [0, Math.round(wetIn)], [30, Math.round(wetIn)], [46, null]]) {
    r.wa.arc.t = wetIn + dt;
    assert.equal(r.eng.senseOf(r.c).hereAt, want, `${dt} s from the onset`);
  }
});
