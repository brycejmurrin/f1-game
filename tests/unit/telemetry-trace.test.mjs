// Data hub TELEMETRY — GPS trace sanity (js/data/telemetry.js + js/data/api.js).
//
// The track map is FITTED to the samples that come back, so a single bad sample
// is not a local blemish: it rescales and re-centres the whole circuit, and the
// same track then reads as a different shape in one session than another (the
// reported "Hungary race map doesn't match the qualifying map"). These assert
// the two defences — stray rejection and gap detection — on synthetic laps,
// with no DOM, canvas or network in sight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const ctx = vm.createContext({});
seedLog(ctx);
seedDom(ctx);   // telemetry.js formats lap times through Dom.fmtLap
// js/core/mat4.js first — the shared scalar helpers (M4.clamp) telemetry.js binds at eval.
vm.runInContext(readFileSync("js/core/mat4.js", "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
for (const file of [
  "js/ui/track-maps.js", "js/data/tab-utils.js", "js/data/telemetry-model.js", "js/data/telemetry-render.js",
  "js/data/telemetry-player.js", "js/data/telemetry-context.js", "js/data/telemetry-replay.js", "js/data/telemetry-view.js", "js/data/telemetry.js",
  "learn/telemetry/model.js"
]) {
  vm.runInContext(readFileSync(file, "utf8"), ctx, { filename: absSrc(file) });
}
const T = vm.runInContext("DataTelemetry", ctx);
const M = vm.runInContext("DataTelemetryModel", ctx);   // the model owns dropStrays / locBounds / gapLimitMs / isGap / locAt / cumDist

for (const base of ["ffffff", "45d1ff"]) test(`six lanes stay distinct with repeated #${base} liveries`, () => {
  const { laneColors } = M.create({ findTeam: () => null });
  // A reserved accent in the final lane must survive five matching teammates.
  // Six identical accent-coloured liveries need five alternatives besides that accent.
  const drivers = [base, base, base, base, base, "45d1ff"].map(color => ({ d: { color } }));
  const colors = laneColors(drivers);
  assert.equal(colors.length, 6);
  assert.deepEqual(colors[0], laneColors([drivers[0]])[0]);
  if (base === "ffffff") assert.deepEqual(colors[5], laneColors([drivers[5]])[0]);
  for (const [i, c] of colors.entries()) {
    for (const other of colors.slice(i + 1)) assert.ok(Math.hypot(...c.map((v, k) => v - other[k])) > 0.18);
  }
});

test("the map can locate a sampled start line without extending a partial trace", () => {
  const { clipLocations, locationAtDate } = vm.runInContext("DataTelemetryModel", ctx);
  const loc = [-250, 250, 500, 750, 1000, 6000, 6250].map((date) => ({ date, x: date, y: date / 2 }));
  const clipped = clipLocations(loc, 0, 1000);
  assert.equal(clipped[0].date, 0);
  assert.equal(clipped[0].x, 0);
  assert.equal(clipped.at(-1).date, 1000);
  assert.equal(locationAtDate(loc, 2000), null, "a timing mark cannot bridge a GPS outage");
  assert.equal(clipLocations(loc.slice(1), 0, 1000)[0].date, 250, "no observed sample brackets the start");
});

test("wide Track View rotates a tall circuit to increase its fitted scale", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "" });
  const loc = [{ x: 0, y: 0, date: 0 }, { x: 100, y: 400, date: 100 }, { x: 0, y: 150, date: 200 }];
  const brush = new Proxy({}, { get: () => () => {} });
  const view = { primary: { loc, car: [] }, mw: 800, mh: 200, map: true, mapBase: { getContext: () => brush } };
  renderer.buildMapBase(view);
  const overview = view.mapT.sc;
  view.trackOnly = true;
  renderer.buildMapBase(view);
  assert.equal(view.mapT.rotate, true);
  assert.ok(view.mapT.sc > overview * 2);
});

test("comparison map closes only the lap boundary while preserving GPS gaps", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "comparison" });
  for (const gapped of [false, true]) for (const complete of [false, true]) {
    const loc = Array.from({ length: 12 }, (_, i) => ({
      x: 100 * Math.cos(i / 11 * Math.PI * (complete ? 1.95 : 1.5)),
      y: 100 * Math.sin(i / 11 * Math.PI * (complete ? 1.95 : 1.5)),
      date: i * 250 + (gapped && i >= 6 ? 10000 : 0)
    }));
    let start, last, segments = [], comparison;
    const labels = [];
    const drawing = new Proxy({
      beginPath() { start = last = null; segments = []; },
      moveTo(x, y) { start = last = [x, y]; },
      lineTo(x, y) { const next = [x, y]; segments.push([last, next]); last = next; },
      closePath() { segments.push([last, start]); last = start; },
      fillText(label) { labels.push(label); },
      stroke() { if (this.strokeStyle === "comparison") comparison = segments.slice(); }
    }, { get: (target, key) => key in target ? target[key] : () => {} });
    const inert = new Proxy({}, { get: () => () => {} });
    const primary = { loc, car: [], lap: { dateStart: new Date(0).toISOString() } }, compare = { loc, car: [] };
    const view = {
      primary, compare, laps: [primary, compare], colC: [1, 0, 0],
      visible: {}, visibleC: {}, sectors: [0.5, 2], tMax: 13, speedMax: 1, rpmMax: 1,
      cw: 320, ch: 200, mw: 320, mh: 320, map: true,
      chartBase: { getContext: () => inert }, mapBase: { getContext: () => drawing }
    };
    renderer.buildBases(view);
    const point = (p) => {
      const m = view.mapT;
      return [m.ox + (p.x - m.minx) * m.sc, m.H - (m.oy + (p.y - m.miny) * m.sc)];
    };
    const expected = [];
    for (let i = 1; i < loc.length; i++) {
      if (!(gapped && i === 6)) expected.push([point(loc[i - 1]), point(loc[i])]);
    }
    if (complete) expected.push([point(loc.at(-1)), point(loc[0])]);
    assert.deepEqual(comparison, expected, `gapped=${gapped}, complete=${complete}`);
    assert.deepEqual(labels, gapped ? ["S/F", "S2"] : ["S/F", "S2", "S3"],
      "an observed timing boundary gets a label, and a boundary inside a GPS gap stays unmarked");
  }
});

test("the gear map leaves gaps neutral and uses observed gear colours", () => {
  const { mapGearColor } = vm.runInContext("DataTelemetryModel", ctx);
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "comparison" });
  const speeds = new Map([[500, 2], [1000, 3], [1500, 4], [3500, 6], [4000, 7]]);
  const car = [...speeds].map(([date, gear]) => ({ date, gear }));
  const loc = Array.from({ length: 10 }, (_, i) => ({ date: i * 500, x: i * 15, y: i }));
  const inks = [];
  const brush = new Proxy({ stroke() { if (this.lineWidth === 3.5) inks.push(this.strokeStyle); } },
    { get: (target, key) => key in target ? target[key] : () => {} });
  renderer.buildMapBase({
    primary: { car, loc }, mapMode: "gears", mw: 320, mh: 320,
    map: true, mapBase: { getContext: () => brush },
  });
  assert.deepEqual(inks, [
    "#999", mapGearColor(2), mapGearColor(3), "#999", "#999", "#999", "#999", mapGearColor(6), "#999",
  ]);
});

// #7313 R9: speedAtDate rescanned car from index 0 for every loc segment, so the
// speed map read O(loc × car) dates. It now walks a cursor, reset only by the
// closing segment's step back to loc[0].
test("the speed map walks the car trace once and keeps the reference colours", () => {
  const { mapSpeedColor, mapSpeedMax } = vm.runInContext("DataTelemetryModel", ctx);
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "comparison" });
  let dateReads = 0;
  const car = Array.from({ length: 400 }, (_, i) => {
    const date = i * 50, speed = 100 + (i * 37) % 200;
    return { get date() { dateReads++; return date; }, speed };
  });
  const N = 200;
  const loc = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2;
    return { date: i * 100 + 25, x: 1000 * Math.cos(a), y: 1000 * Math.sin(a) };
  });
  const plain = car.map((c, i) => ({ date: i * 50, speed: c.speed }));
  const vMax = mapSpeedMax(plain);
  const ref = (date) => {
    let ci = 0;
    while (ci < plain.length - 1 && plain[ci].date < date) ci++;
    return mapSpeedColor(Math.min(1, Math.max(0, plain[ci].speed / vMax)));
  };
  const want = [];
  for (let i = 1; i <= N; i++) want.push(ref(loc[i % N].date));
  const inks = [];
  const brush = new Proxy({ stroke() { if (this.lineWidth === 3.5) inks.push(this.strokeStyle); } },
    { get: (target, key) => key in target ? target[key] : () => {} });
  dateReads = 0;
  renderer.buildMapBase({
    primary: { car, loc }, mapMode: "speed", mw: 320, mh: 320,
    map: true, mapBase: { getContext: () => brush },
  });
  assert.equal(inks.length, N, "the lap closes, so every segment is inked");
  assert.deepEqual(inks, want);
  assert.ok(dateReads < 4 * (car.length + N), `car dates read ${dateReads} times`);
});

test("braking duel processes repeated grid hits once per feed sample", () => {
  let reads = 0;
  const car = [36, 18, 18, 36, 36].map((speed, t) => ({
    t, speed, brake: t === 1 || t === 2 ? 50 : 0,
    get throttle() { reads++; return t === 1 || t === 2 ? 20 : 100; }
  }));
  const duel = M.brakingDuel({ car }, { car }, 0, 30);
  const lane = {
    brake: { distance: 2.578125, t: 0.515625 },
    minSpeed: { distance: 5, t: 1, value: 18 },
    throttle: { distance: 15, t: 2.5 }, start: 0, end: 4
  };
  assert.deepEqual(structuredClone(duel), {
    available: true, lanes: [lane, lane], deltaBefore: 0, deltaAfter: 0, change: 0
  });
  // Per lane: interval validation, grid validation and two throttle thresholds.
  assert.ok(reads <= 2 * car.length * 4, `throttle read ${reads} times`);
});

test("braking duel finds a short minimum between grid points and seeks to its sample", () => {
  const car = Array.from({ length: 257 }, (_, i) => ({
    t: i / 4, speed: i === 3 ? 36 : 72, brake: 0, throttle: 100
  }));
  const primary = { car }, rival = { car: car.map(c => ({ ...c, speed: 72 })) };
  const result = M.brakingDuel(primary, rival, 0, 1200);
  const low = result.lanes[0].minSpeed;
  assert.deepEqual(structuredClone(low), { distance: 12.5, t: 0.75, value: 36 });
  assert.equal(M.timeAtDist(M.cumDist(car), low.distance), low.t);
  assert.equal(result.lanes[1].minSpeed.value, 72);
  assert.equal(M.brakingDuel(primary, null, 0, 1200).available, false);
});

test("braking duel cannot borrow a minimum from outside the selected interval", () => {
  const lane = { car: [36, 72, 72].map((speed, t) => ({ t, speed, brake: 0, throttle: 100 })) };
  const zone = M.brakingDuel(lane, lane, 2, 25);
  assert.deepEqual(structuredClone(zone.lanes[0].minSpeed), { distance: 20, t: 1, value: 72 });
  assert.equal(M.brakingDuel(lane, lane, 2, 8).lanes[0].minSpeed, null);
});

test("braking duel aligns distance and refuses clamped or missing feed intervals", () => {
  const model = vm.runInContext("DataTelemetryModel", ctx);
  function lane(speed) {
    const car = Array.from({ length: 41 }, (_, i) => ({ t: i / 4, speed, brake: i < 10 ? 0 : i < 22 ? 50 : 0, throttle: i < 10 ? 100 : i < 28 ? 20 : 100 }));
    return { car, cum: model.cumDist(car) };
  }
  const a = lane(36), b = lane(45), r = model.brakingDuel(a, b, 0, 90);
  assert.equal(r.available, true); assert.ok(r.lanes[0].brake); assert.ok(r.lanes[0].throttle);
  assert.ok(r.lanes[0].brake.distance < r.lanes[1].brake.distance);
  assert.ok(Math.abs(r.change + 1.8) < 1e-9);
  assert.equal(model.brakingDuel(a, b, 0, 110).available, false);
  const missing = lane(36); missing.car[12].brake = null;
  assert.equal(model.brakingDuel(missing, b, 0, 90).available, false);
  const gap = lane(36); gap.car.splice(10, 10); gap.cum = model.cumDist(gap.car);
  assert.match(model.brakingDuel(gap, b, 0, 90).reason, /gap/);
  for (const lastSpeed of [null, 0]) {
    const afterZone = lane(36);
    afterZone.car[40].speed = lastSpeed;
    afterZone.cum = model.cumDist(afterZone.car);
    assert.equal(model.brakingDuel(afterZone, b, 0, 90).available, true,
      "a later stop or missing speed cannot invalidate an observed braking zone");
  }
  const boundaryGap = lane(36);
  boundaryGap.car.splice(21, 10);
  boundaryGap.cum = model.cumDist(boundaryGap.car);
  assert.equal(model.brakingDuel(boundaryGap, b, 0, 50).available, true,
    "an outage starting at the observed final sample is outside the zone");
  const flat = lane(36); flat.car.forEach((c) => { c.brake = 0; c.throttle = 100; });
  const absent = model.brakingDuel(flat, b, 0, 90);
  assert.equal(absent.available, true); assert.equal(absent.lanes[0].brake, null); assert.equal(absent.lanes[0].throttle, null);
  flat.car[12].brake = 50;
  assert.equal(model.brakingDuel(flat, b, 0, 90).lanes[0].brake, null, "one noisy feed sample must not become two grid hits");
});

const lesson = vm.runInContext("TelemetryLesson", ctx);

test("Telemetry Detective compares the same distance and flips the delta with the reference", () => {
  const { lanes, from, to } = lesson.fixture;
  const result = lesson.analyze(lanes, from, to);
  assert.equal(result.available, true);
  assert.equal(result.deltaBefore, 0);
  assert.ok(Math.abs(result.change - 2 / 15) < 1e-9);
  assert.equal(lesson.analyze(lanes, from, to, 1).change, -result.change);
  assert.equal(result.lanes[0].brake.distance, 21.875);
  assert.equal(result.lanes[1].brake.distance, 36.25);
  assert.equal(result.lanes[0].minSpeed.value, 144);
  assert.equal(result.lanes[1].minSpeed.value, 126);
  assert.equal(result.lanes[0].throttle.distance, 55.625);
  assert.equal(result.lanes[1].throttle.distance, 65);

  const atTime = lesson.readAt(lanes, 0.5, "time");
  assert.equal(atTime.lanes[0].distance, 28.75);
  assert.equal(atTime.lanes[1].distance, 30);
  assert.equal(atTime.delta, null);
  assert.ok(lesson.readAt(lanes, 30).delta < 0);
  const alignedLesson = lesson.readAt(lanes, 0.75, "time");
  assert.deepEqual([alignedLesson.lanes[0].distance, alignedLesson.lanes[1].distance], [40, 42.5]);
  const samePlace = lesson.readAt(lanes, alignedLesson.lanes[0].distance, "distance");
  assert.ok(Math.abs(samePlace.delta + 0.05) < 1e-9);
  const atExit = lesson.readAt(lanes, to);
  assert.equal(atExit.lanes[0].distance, to);
  assert.equal(atExit.lanes[1].distance, to);
  assert.ok(Math.abs(atExit.lanes[0].t - 1.7916666667) < 1e-9);
  assert.equal(atExit.lanes[1].t, 1.925);
  assert.equal(atExit.delta, result.deltaAfter);
  const series = lesson.series(lanes, from, to, 1);
  assert.equal(series.length, 129);
  assert.equal(series.at(-1).delta, -atExit.delta);
});

test("Telemetry Detective leaves gaps unknown and keeps valid earlier comparisons", () => {
  const { lanes: [a, b], from, to } = lesson.fixture;
  assert.deepEqual({ ...lesson.analyze([a, b], from, 95) }, {
    available: false, reason: "Both lanes must cover the whole interval."
  });
  assert.equal(lesson.readAt([a, b], 95).delta, null);
  assert.equal(lesson.readAt([a, b], 95).lanes[1].speed, null);
  assert.equal(lesson.series([a, b], 90, 95, 0, 1).at(-1).delta, null);
  assert.deepEqual({ ...lesson.analyze([a, { car: b.car.slice(1) }], from, to) }, {
    available: false, reason: "Both lanes need a sample at the alignment origin."
  });

  const car = b.car.map((row, i) => ({ ...row, t: row.t + (i >= 3 ? 2 : 0) }));
  assert.deepEqual({ ...lesson.analyze([a, { car }], 10, to) }, {
    available: false, reason: "Unavailable: telemetry gap after the alignment origin."
  });
  assert.deepEqual({ ...lesson.analyze([a, { car }], 60, to) }, {
    available: false, reason: "Unavailable: telemetry gap after the alignment origin."
  });
  assert.equal(lesson.readAt([a, { car }], 60).delta, null);
  assert.equal(lesson.analyze([a, { car }], 10, 25).available, true);

  const missing = b.car.map((row, i) => ({ ...row, brake: i === 4 ? null : row.brake }));
  assert.deepEqual({ ...lesson.analyze([a, { car: missing }], from, to) }, {
    available: false, reason: "Unavailable: missing telemetry channels."
  });
  assert.equal(lesson.readAt([a, { car: missing }], 1, "time").lanes[1].brake, null);
  const noBrake = b.car.map(row => ({ ...row, brake: 0 }));
  const result = lesson.analyze([a, { car: noBrake }], from, to);
  assert.equal(result.available, true);
  assert.equal(result.lanes[1].brake, null);
  assert.equal(result.lanes[1].throttle, null);
  assert.ok(Math.abs(result.change - 2 / 15) < 1e-9);
});

// A closed, oval-ish lap in track-local units at ~3.7 Hz, like the real feed.
function lap(n = 400, dtMs = 270) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push({ x: 3000 + 1800 * Math.cos(a), y: 4000 + 1500 * Math.sin(a), date: 1e12 + i * dtMs });
  }
  return out;
}
const bounds = (l) => M.locBounds(M.dropStrays(l));

test("a stray sample does not move the fitted bounds", () => {
  const clean = bounds(lap());
  for (const stray of [{ x: 0, y: 0 }, { x: -9000, y: 12000 }, { x: 3000, y: -20000 }]) {
    const withStray = bounds(lap().concat([{ ...stray, date: 1e12 + 401 * 270 }]));
    assert.ok(Math.abs(withStray.spanx - clean.spanx) < 1, `spanx moved for ${JSON.stringify(stray)}`);
    assert.ok(Math.abs(withStray.spany - clean.spany) < 1, `spany moved for ${JSON.stringify(stray)}`);
  }
});

test("the lap's own extremities survive — only outliers go", () => {
  const l = lap();
  const kept = M.dropStrays(l);
  assert.equal(kept.length, l.length);
  // the four cardinal extremes of the oval are all still there
  const b = M.locBounds(kept);
  assert.ok(Math.abs(b.spanx - 3600) < 1 && Math.abs(b.spany - 3000) < 1);
});

test("a real excursion is kept rather than truncated", () => {
  // A quarter of the lap displaced (a long pit-lane spur, a spun car) is not a
  // stray — dropping that much would draw a lap the driver never did.
  const l = lap();
  for (let i = 0; i < 100; i++) l[i].y += 4000;
  assert.equal(M.dropStrays(l).length, l.length);
});

test("too few samples to judge a distribution are passed through", () => {
  const short = lap(10);
  assert.equal(M.dropStrays(short).length, 10);
  // (length, not deepEqual: these arrays are built inside the vm realm, so they
  // are not reference-equal to a test-realm [] however identical they look)
  assert.equal(M.dropStrays([]).length, 0);
  assert.equal(M.dropStrays(null).length, 0);
});

test("coverage gaps are detected, ordinary cadence is not", () => {
  const l = lap();
  const limit = M.gapLimitMs(l);
  assert.ok(limit >= 1500, "limit floors at 1.5 s");
  for (let i = 1; i < l.length; i++) assert.equal(M.isGap(l, i, limit), false);

  // drop 5 s of positioning mid-lap: the samples either side are a corner apart
  const holed = lap();
  for (let i = 200; i < holed.length; i++) holed[i].date += 5000;
  assert.equal(M.isGap(holed, 200, M.gapLimitMs(holed)), true);
  assert.equal(M.isGap(holed, 201, M.gapLimitMs(holed)), false);
});

test("locBounds never returns a degenerate transform", () => {
  for (const l of [[], [{ x: 5, y: 5, date: 1 }]]) {
    const b = M.locBounds(l);
    assert.ok(isFinite(b.minx) && isFinite(b.miny));
    assert.ok(b.spanx > 0 && b.spany > 0, "a zero span would divide by zero in the fit");
  }
});

// The feed's own dropout rows (x:0, y:0, z:0) must never reach the map at all —
// num(0) is 0, not null, so the old `!== null` filter passed them through.
test("F1API.locationData drops origin rows and unparseable timestamps", async () => {
  const rows = [
    { x: 3000, y: 4000, date: "2026-07-26T13:00:00.000Z" },
    { x: 0, y: 0, date: "2026-07-26T13:00:00.270Z" },          // positioning dropout
    { x: 3100, y: 4100, date: "not a date" },                   // unorderable
    { x: null, y: 4200, date: "2026-07-26T13:00:00.810Z" },     // missing axis
    { x: 3200, y: 4200, date: "2026-07-26T13:00:01.080Z" },
  ];
  const api = vm.createContext({
    window: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async () => ({ ok: true, json: async () => rows }),
    setTimeout, clearTimeout, AbortController,
    console,
  });
  api.window = api;
  seedLog(api);
  for (const name of ["api-transport", "api"]) {
    vm.runInContext(readFileSync(`js/data/${name}.js`, "utf8"), api, { filename: absSrc(`${name}.js`) });
  }
  const F1API = vm.runInContext("F1API", api);
  const out = await F1API.locationData(9999, 4, null, null);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((p) => p.x), [3000, 3200]);
  assert.ok(out.every((p) => isFinite(p.date)));
});

// ---------------------------------------------------------------------------
// The moving dot. It is placed by locAt(view, tel, t): the lap clock -> that
// driver's own car-data timestamp -> a point interpolated between the two GPS
// fixes that bracket it. What has to hold is that it goes ROUND: forwards, once,
// all the way, at the lap's real pace — and that in comparison mode each dot
// runs on its OWN lap, not on the other driver's.
// ---------------------------------------------------------------------------

// A driver: a circular lap of `dur` seconds, GPS at ~3.7 Hz, car data at 10 Hz,
// constant speed. `phase` offsets where on the circle they start.
function driver(dur = 80, r = 1600, speedKmh = 200) {
  const t0 = 1e12;
  const loc = [], car = [];
  for (let i = 0; i * 0.27 <= dur; i++) {
    const t = i * 0.27, a = (t / dur) * 2 * Math.PI;
    loc.push({ x: 3000 + r * Math.cos(a), y: 4000 + r * Math.sin(a), date: t0 + t * 1000 });
  }
  for (let i = 0; i * 0.1 <= dur; i++) {
    const t = i * 0.1;
    car.push({ t, date: t0 + t * 1000, speed: speedKmh });
  }
  return { loc, car };
}
const angleOf = (p) => Math.atan2(p.y - 4000, p.x - 3000);
// total signed angle swept by the dot over the playback, and the largest single
// step — one full forward lap is +2π with no big jumps
function sweep(view, tel, tEnd, steps = 600) {
  let prev = angleOf(M.locAt(view, tel, 0)), total = 0, maxStep = 0;
  for (let i = 1; i <= steps; i++) {
    const p = M.locAt(view, tel, (i / steps) * tEnd);
    let d = angleOf(p) - prev;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d; maxStep = Math.max(maxStep, Math.abs(d));
    prev = angleOf(p);
  }
  return { total, maxStep };
}

test("GPS dots keep measured fixes and disappear inside a map coverage gap", () => {
  const p = driver(80);
  p.loc = p.loc.filter((_, i) => i <= 20 || i >= 40);
  const view = { primary: p, tMax: 80 };
  assert.equal(M.locAt(view, p, 8), null);
  assert.equal(M.locAt(view, p, 5.4).x, p.loc[20].x);
  assert.equal(M.locAt(view, p, 10.8).x, p.loc[21].x);
});

test("the onboard map falls back to the full map while the cursor sits in a GPS gap", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "lane" });
  const p = driver(80);
  p.loc = p.loc.filter((_, i) => i <= 20 || i >= 40);
  const calls = {};
  const inert = new Proxy({}, { get: () => () => {} });
  const map = new Proxy({}, { get: (_, key) => () => { calls[key] = (calls[key] || 0) + 1; } });
  const view = {
    primary: p, compare: null, laps: [p], laneCols: [[1, 1, 1]], onboard: true, cursorT: 8,
    visible: {}, visibleC: {}, tMax: 80, speedMax: 1, rpmMax: 1, ratio: 1,
    cw: 320, ch: 200, mw: 320, mh: 320,
    chart: { getContext: () => inert }, map: { getContext: () => map },
    chartBase: { getContext: () => inert }, mapBase: { getContext: () => inert }
  };
  renderer.buildBases(view);
  assert.doesNotThrow(() => renderer.paintFrame(view));
  assert.deepEqual([calls.drawImage > 0, calls.rotate || 0], [true, 0],
    "a gap leaves no heading to rotate by, so the unrotated map is drawn");
  for (const k of Object.keys(calls)) delete calls[k];
  view.cursorT = 3;
  renderer.paintFrame(view);
  assert.equal(calls.rotate, 1, "a measured fix keeps the heading-up onboard zoom");
});

test("the dot completes exactly one forward lap over the lap's duration", () => {
  const p = driver(80);
  const view = { primary: p, tMax: 80, compare: null };
  const s = sweep(view, p, 80);
  assert.ok(Math.abs(s.total - 2 * Math.PI) < 0.05, `swept ${s.total.toFixed(3)} rad, want 2pi`);
  assert.ok(s.maxStep < 0.1, `dot jumped ${s.maxStep.toFixed(3)} rad in one frame`);
});

test("the dot tracks the lap clock in real time, not just at the ends", () => {
  const p = driver(80);
  const view = { primary: p, tMax: 80, compare: null };
  // at a constant 200 km/h the dot must be a quarter of the way round at t/4
  for (const f of [0.25, 0.5, 0.75]) {
    const a = angleOf(M.locAt(view, p, 80 * f));
    const want = f * 2 * Math.PI;
    const err = Math.abs(((a + 2 * Math.PI) % (2 * Math.PI)) - want);
    assert.ok(err < 0.06, `at ${f * 100}% of the lap the dot was ${err.toFixed(3)} rad out`);
  }
});

test("comparison mode: each dot runs on its OWN lap length", () => {
  // The compare driver is 4 s faster. The shared playback clock runs to the
  // SLOWER lap, so at t = 76 the compare has finished and the primary has not.
  const slow = driver(80), fast = driver(76);
  const view = { primary: slow, tMax: 80, compare: fast };
  const sSlow = sweep(view, slow, 80), sFast = sweep(view, fast, 80);
  assert.ok(Math.abs(sSlow.total - 2 * Math.PI) < 0.05, "primary lap incomplete");
  assert.ok(Math.abs(sFast.total - 2 * Math.PI) < 0.05, "compare lap incomplete");
  // and the faster driver is genuinely AHEAD on the road at mid-lap. Compare
  // swept angle, not raw atan2: past the half-lap the two wrap onto opposite
  // ends of (-pi, pi] and the faster dot reads as the smaller number.
  const aSlow = sweep(view, slow, 40).total, aFast = sweep(view, fast, 40).total;
  assert.ok(aFast > aSlow, `faster lap swept ${aFast.toFixed(3)}, slower ${aSlow.toFixed(3)}`);
  assert.ok(sFast.maxStep < 0.1 && sSlow.maxStep < 0.1, "a dot jumped");
});

test("a driver with no GPS of their own rides the path on THEIR lap, not the other's", () => {
  // Regression: this branch scaled by view.tMax (the SLOWER driver's lap), so a
  // borrowed-path dot never reached the line — it was still short of the lap
  // when its own lap had ended, permanently lagging where the driver was.
  const slow = driver(80), fast = { loc: [], car: driver(60).car };
  const view = { primary: slow, tMax: 80, compare: fast };
  const s = sweep(view, fast, 60);   // over ITS OWN 60 s lap
  assert.ok(Math.abs(s.total - 2 * Math.PI) < 0.12,
    `borrowed-path dot swept ${s.total.toFixed(3)} rad over its own lap, want 2pi`);
});

// Exercise the two-driver gauges and the multi-driver board at the same cursor.
function gaugeFrames(player, view, cell) {
  const { board, ...pair } = view.g;
  const meter = () => ({ value: cell(), fill: cell() });
  for (const row of board) Object.assign(row, { gear: cell(), throttle: meter(), brake: meter(), rpm: meter() });
  return () => {
    player.paintFrame({ ...view, g: pair, laps: view.laps.slice(0, 2) });
    player.paintFrame({ ...view, g: { board } });
  };
}

test("compare gaps stay at the reference finish while a slower lap keeps playing", () => {
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({}, { paintFrame() {} });
  const cell = () => ({ textContent: "", style: {}, classList: { toggle() {} } });
  const lane = (finish) => ({
    car: [{ t: 0, speed: 180, gear: 6, throttle: 100, brake: 0, rpm: 10000 },
      { t: finish, speed: 180, gear: 6, throttle: 100, brake: 0, rpm: 10000 }],
    cum: { t: [0, finish], d: [0, 1000] },
  });
  const primary = lane(80), compare = lane(82), third = lane(84);
  const view = {
    cursorT: 80, primary, compare, laps: [primary, compare, third], rpmMax: 12000,
    g: {
      speed: [cell(), cell()], gear: [cell(), cell()], thr: [cell(), cell()],
      brk: [cell(), cell()], rpm: [cell(), cell()], drs: [cell(), cell()],
      delta: cell(), board: [{ spd: cell(), ref: true },
        { spd: cell(), dl: cell() }, { spd: cell(), dl: cell() }],
    },
  };
  const paintBoth = gaugeFrames(player, view, cell);
  for (const t of [79, 80, 81, 82, 83]) {
    view.cursorT = t;
    paintBoth();
    const expected = t < 80 ? "+1.98s" : "+2.00s";
    assert.equal(view.g.delta.textContent, expected, `compare gauge at ${t}s`);
    assert.equal(view.g.board[1].dl.textContent, expected.slice(0, -1), `compare board at ${t}s`);
    assert.equal(view.g.board[2].dl.textContent, t < 80 ? "+3.95" : "+4.00", `third lane at ${t}s`);
  }
  const model = vm.runInContext("DataTelemetryModel", ctx);
  const missing = Array.from({ length: 81 }, (_, t) => ({ t, speed: t >= 20 && t < 40 ? null : 180 }));
  primary.cum = model.cumDist(primary.car);
  compare.car = missing; compare.cum = model.cumDist(missing);
  third.car = missing; third.cum = model.cumDist(missing);
  view.cursorT = 55;
  paintBoth();
  assert.equal(view.g.delta.textContent, "—", "unknown travel must not fabricate a gap");
  assert.equal(view.g.board[1].dl.textContent, "—");
  assert.equal(view.g.board[2].dl.textContent, "—");
});

test("compare speed and gear gauges use theme text and a lane underline, not tinted values", () => {
  const { document } = makeDom();
  const el = (tag, className = "", textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const laneRgb = ([r, g, b]) => "rgb(" + [r, g, b].map((v) => Math.round(v * 255)).join(",") + ")";
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({
    el, cssColor: laneRgb,
  }, { paintFrame() {} });
  const view = {
    compare: { d: { code: "CMP" } }, primary: { d: { code: "PRI" } },
    colP: [1, 0, 0], colC: [0, 0, 1], hasDrs: false,
  };
  const card = player.buildGauges(view);
  const laneLine = readFileSync("css/data.css", "utf8").split("\n").find((line) => line.startsWith(".dh-gvalrow .dh-gval"));
  assert.ok(laneLine && laneLine.includes("var(--text)") && laneLine.includes("--lane-color"));
  const compareGaugeCss = readFileSync("css/data.css", "utf8").split("\n").find((line) => line.includes(".dh-gvalrow .dh-gval2"));
  assert.ok(compareGaugeCss && compareGaugeCss.includes("font-size") && !compareGaugeCss.includes("opacity: 0.85"));
  for (const cellClass of ["dh-gspeed", "dh-ggear"]) {
    const row = card.querySelector("." + cellClass).querySelector(".dh-gvalrow");
    const colors = [...row.querySelectorAll(".dh-gval")].map((span) => ({
      lane: span.style.getPropertyValue("--lane-color"),
      tinted: "color" in span.style || !!(span.style.color),
    }));
    assert.deepEqual(colors, [
      { lane: laneRgb(view.colP), tinted: false },
      { lane: laneRgb(view.colC), tinted: false },
    ], cellClass);
  }
});

function sixLaneView() {
  const laps = Array.from({ length: 6 }, (_, i) => {
    const car = [
      { t: 0, speed: 200 + i, throttle: 80 - i, brake: 0, gear: 2 + i, rpm: 10000 + i },
      { t: 1, speed: 150 + i, throttle: 0, brake: 100, gear: 1 + i, rpm: 9000 + i },
    ];
    return { d: { code: "D" + i, num: i + 1 }, car, cum: M.cumDist(car) };
  });
  const laneCols = laps.map(l => l.d.code);
  return { laps, primary: laps[0], compare: laps[1], multi: true, laneCols, laneVisible: laps.map(() => true), colP: laneCols[0], colC: laneCols[1],
    cursorT: 0, tMax: 1, speedMax: 300, rpmMax: 12000, hasDrs: false };
}

test("the live board updates every driver's inputs, including zero and missing values", () => {
  const { document } = makeDom();
  const el = (tag, className = "", textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({ el, cssColor: String }, { paintFrame() {} });
  const view = sixLaneView();
  const board = player.buildGauges(view);
  const rows = board.querySelectorAll(".dh-laneboard-row");
  const inputs = row => ["throttle", "brake", "gear", "rpm"].map(key => row.querySelector(`[data-gauge="${key}"]`).textContent);
  assert.equal(rows.length, 6);
  player.paintFrame(view);
  rows.forEach((row, i) => {
    assert.equal(row.querySelector(".dh-laneboard-code").textContent, "D" + i);
    assert.equal(row.querySelector(".dh-laneboard-spd").textContent, String(200 + i));
    assert.deepEqual(inputs(row), [(80 - i) + "%", "0%", "G" + (2 + i), String(10000 + i)]);
  });
  Object.assign(view.laps[4].car[1], { throttle: null, brake: null, gear: null, rpm: null });
  view.cursorT = 1;
  player.paintFrame(view);
  assert.deepEqual(inputs(rows[4]), ["—", "—", "—", "—"]);
  assert.deepEqual(inputs(rows[5]), ["0%", "100%", "G6", "9005"]);
  assert.equal(rows[5].querySelector(".dh-laneboard-spd").textContent, "155");
});

test("default multi-driver charts give each driver a solid row per channel and paint live values in those rows", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const base = canvasCtx(), frame = canvasCtx(), visible = { speed: true, throttle: true };
  const view = { ...sixLaneView(), chartPreset: "custom", visible, visibleC: visible, cw: 620, ch: 720,
    chartBase: { getContext: () => base }, chart: { getContext: () => frame } };
  const lines = [], codes = [], values = [], dots = [];
  let first, last, dash = "";
  base.setLineDash = pattern => { dash = pattern.join(","); };
  base.beginPath = () => { first = last = undefined; };
  base.moveTo = (_, y) => { first = y; };
  base.lineTo = (_, y) => { last = y; };
  base.stroke = () => {
    if (first != null && last != null) lines.push({ color: base.strokeStyle, dash, first, last });
  };
  base.fillText = (text, x, y) => { if (view.laneCols.includes(text)) codes.push({ text, y }); };
  frame.fillText = (text, x, y) => values.push({ text, y });
  frame.arc = (x, y) => dots.push({ color: frame.fillStyle, y });
  const byHeight = (a, b) => a.y - b.y;
  function checkRows(indices) {
    lines.length = codes.length = 0;
    renderer.buildTraceBase(view);
    lines.sort((a, b) => a.first - b.first);
    const colors = [...indices, ...indices].map(i => "D" + i);
    assert.deepEqual(lines.map(l => [l.color, l.dash]), colors.map(color => [color, ""]));
    assert.deepEqual(codes.sort(byHeight).map(c => c.text), colors);
    for (let i = 1; i < lines.length; i++) {
      assert.ok(Math.max(lines[i - 1].first, lines[i - 1].last) < Math.min(lines[i].first, lines[i].last),
        "adjacent driver traces must occupy separate vertical ranges");
    }
    for (const t of [0, 1]) {
      values.length = dots.length = 0;
      view.cursorT = t;
      renderer.paintFrame(view);
      assert.deepEqual(dots.sort(byHeight), lines.map(l => ({ color: l.color, y: t ? l.last : l.first })));
      const samples = indices.map(i => view.laps[i].car[t]);
      const speeds = samples.flatMap((s, i) => [String(s.speed), i ? "+" + indices[i] : "REF"]);
      assert.deepEqual(values.sort(byHeight).map(v => v.text), [...speeds, ...samples.map(s => s.throttle + "%")]);
    }
  }
  checkRows([0, 1, 2, 3, 4, 5]);
  view.laneVisible[2] = false;
  checkRows([0, 1, 3, 4, 5]);
});

test("speed rows compare at the same lap time and stop comparing when either lane ends", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const frame = canvasCtx(), values = [], dots = [], visible = { speed: true };
  const view = { ...sixLaneView(), chartPreset: "speed", visible, visibleC: visible, cw: 620, ch: 360, tMax: 1.25,
    chartBase: { getContext: () => canvasCtx() }, chart: { getContext: () => frame } };
  view.laps[1].car[1].t = 0.75;
  view.laps[5].car[1].speed = 145;
  view.laps[5].car.push({ t: 1.25, speed: 137 });
  for (const lane of view.laps) lane.cum = M.cumDist(lane.car);
  frame.fillText = (text, x, y) => values.push({ text, y });
  frame.arc = () => dots.push(frame.fillStyle);
  renderer.buildTraceBase(view);
  function read(t) {
    values.length = dots.length = 0;
    view.cursorT = t;
    renderer.paintFrame(view);
    return values.sort((a, b) => a.y - b.y).map(v => v.text);
  }
  assert.deepEqual(read(0).slice(-2), ["205", "+5"]);
  assert.deepEqual(read(1), ["150", "REF", "—", "—", "152", "+2", "153", "+3", "154", "+4", "145", "−5"]);
  assert.deepEqual(dots.sort(), ["D0", "D2", "D3", "D4", "D5"]);
  assert.deepEqual(read(1.25).slice(-2), ["137", "—"]);
  assert.deepEqual(dots, [], "no signed speed dot after the reference finishes");
});

test("Rows show each visible rival's gap at equal distance in its own strip through the reference finish", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const base = canvasCtx(), frame = canvasCtx(), visible = { speed: true };
  const view = { ...sixLaneView(), visible, visibleC: visible, cw: 620, ch: 360, dw: 620, dh: 164, tMax: 1.3,
    chartBase: { getContext: () => canvasCtx() }, chart: { getContext: () => canvasCtx() },
    deltaBase: { getContext: () => base }, delta: { getContext: () => frame } };
  const finishes = [1, 0.8, 1.1, 1, 0.9, 1.3];
  view.laps.forEach((lane, i) => {
    lane.car[1].t = finishes[i];
    lane.cum = { t: [0, finishes[i]], d: [0, 50] };
  });
  const labels = [], strips = [], gaps = [];
  base.fillText = (text, x, y) => { if (view.laneCols.includes(text)) labels.push({ text, y }); };
  base.fillRect = (x, y, w, h) => strips.push({ y: y + h / 2, color: base.fillStyle });
  frame.fillText = (text, x, y) => gaps.push({ text, y });
  function check(indices) {
    labels.length = strips.length = 0;
    renderer.buildBases(view);
    assert.deepEqual(labels.map(l => l.text), indices.map(i => "D" + i));
    assert.equal(new Set(labels.map(l => l.y)).size, indices.length);
    assert.deepEqual(strips.map(s => s.y), labels.map(l => l.y));
    for (const t of [0.5, 1.3]) {
      view.cursorT = t;
      gaps.length = 0;
      renderer.paintFrame(view);
      const expected = t === 0.5 ? ["", "-0.10", "+0.05", "+0.00", "-0.05", "+0.15"]
        : ["", "-0.20", "+0.10", "+0.00", "-0.10", "+0.30"];
      assert.deepEqual(gaps, indices.map((i, j) => ({ text: expected[i], y: labels[j].y })));
    }
  }
  check([1, 2, 3, 4, 5]);
  assert.equal(new Set(strips.map(s => s.color)).size, 3, "ahead, behind and level need distinct colours");
  view.laneVisible[2] = false;
  check([1, 3, 4, 5]);
  view.laps[5].cum.d[1] = NaN;
  strips.length = gaps.length = 0;
  renderer.buildBases(view);
  renderer.paintFrame(view);
  assert.equal(strips.length, 3, "unknown travel must not paint a level strip");
  assert.deepEqual(gaps.map(g => g.text), ["-0.20", "+0.00", "-0.10"]);
});

test("offset feeds use both sample clocks for the speed scale, trace and live marker", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const base = canvasCtx(), frame = canvasCtx(), visible = { speed: true }, values = [];
  const view = { ...sixLaneView(), visible, visibleC: visible, cw: 600, ch: 360,
    chartBase: { getContext: () => base }, chart: { getContext: () => frame } };
  view.primary.car[0].speed = 200.49;
  view.primary.car[1].t = 0.9;
  view.compare.car[0].speed = 201.51;
  let path;
  const segments = [];
  base.beginPath = () => { path = []; };
  base.moveTo = base.lineTo = (x, y) => path.push([x, y]);
  base.stroke = () => { if (base.strokeStyle === "D1") segments.push(...path); };
  frame.fillText = text => values.push(text);
  const markers = [];
  frame.arc = (_, y) => { if (frame.fillStyle === "D1") markers.push(y); };
  renderer.buildTraceBase(view);
  renderer.paintFrame(view);
  assert.deepEqual(values.slice(-4, -2), ["202", "+2"]);
  view.cursorT = 0.48;
  renderer.paintFrame(view);
  const band = view.traceBands.find(b => b.lane === 1);
  // From 0.45 to 0.50 s the reference reads 150, D1 still reads 202 and D5 reads 205.
  assert.equal(band.limit, 55);
  assert.deepEqual(values.slice(-4, -2), ["202", "+52"]);
  const peak = band.y(0.5 + 52 / 110);
  assert.deepEqual(markers, [band.y(0.5 + 2 / 110), peak]);
  assert.deepEqual(segments.filter(([, y]) => y === peak).map(([x]) => x),
    [M.chartX(view, 0.45, view.cw), M.chartX(view, 0.5, view.cw)]);
});

test("a reference outage breaks the signed trace but keeps rivals' own speed readings", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const base = canvasCtx(), frame = canvasCtx(), visible = { speed: true };
  const view = { ...sixLaneView(), visible, visibleC: visible, cw: 600, ch: 360, tMax: 4, cursorT: 2,
    chartBase: { getContext: () => base }, chart: { getContext: () => frame } };
  view.laps.forEach((lane, i) => {
    lane.car = (i ? [0, 1, 2, 3, 4] : [0, 1, 3, 4]).map(t => ({ t, speed: 200 + i }));
  });
  const starts = [], values = [], dots = [];
  let path;
  base.beginPath = () => { path = []; };
  base.moveTo = x => path.push(x);
  base.stroke = () => { if (base.strokeStyle === "D5") starts.push(...path); };
  frame.fillText = text => values.push(text);
  frame.arc = () => dots.push(frame.fillStyle);
  renderer.buildTraceBase(view);
  assert.deepEqual(starts, [0, 3].map(t => M.chartX(view, t, view.cw)));
  renderer.paintFrame(view);
  assert.deepEqual(values.slice(0, 2), ["205", "—"]);
  assert.deepEqual(dots, []);
  view.cursorT = 3;
  values.length = 0;
  renderer.paintFrame(view);
  assert.deepEqual(values.slice(0, 2), ["205", "+5"]);
  assert.equal(dots.length, 6);
});

test("multi-driver samples recover after a feed outage but distance gaps stay unavailable", () => {
  const car = [0, 1.5, 3.1, 3.5].map(t => ({ t, speed: 36 }));
  assert.deepEqual([-1, NaN, 0, 0.75, 1.5, 1.6, 3, 3.1, 3.4, 4].map(t => M.rowSample(car, t)),
    [null, null, car[0], car[1], car[1], null, null, car[2], car[3], null]);
  const cum = M.cumDist(car, 3.5, 1.5);
  assert.equal(M.distAtT(cum, 1.5), 15);
  assert.equal(M.timeAtDist(cum, 15), 1.5);
  assert.deepEqual([M.distAtT(cum, 2), M.distAtT(cum, 3.5), M.timeAtDist(cum, 16)], [NaN, NaN, NaN]);
  assert.equal(M.distAtT(M.cumDist(car, 3.5), 3.5), 35, "default distance integration remains unchanged");
});

test("pair overlay draws the sixth driver over the reference and ignores hidden gaps", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const view = sixLaneView(), g = canvasCtx(), gap = canvasCtx(), labels = [], strokes = [];
  const visible = { speed: true };
  Object.assign(view, { overlay: true, pairIndex: 5, visible, visibleC: visible,
    laneVisible: [true, false, false, false, false, true], cw: 610, ch: 220, dw: 610, dh: 100,
    chartBase: { getContext: () => g }, delta: {}, deltaBase: { getContext: () => gap } });
  let pattern = "";
  g.setLineDash = values => { pattern = values.join(","); };
  g.stroke = () => { if (view.laneCols.includes(g.strokeStyle)) strokes.push([g.strokeStyle, pattern]); };
  gap.fillText = text => labels.push(text);
  const ys = [];
  gap.lineTo = (_, y) => ys.push(y);
  renderer.buildBases(view);
  assert.deepEqual(strokes.map(([code]) => code), ["D0", "D5"]);
  assert.equal(strokes[0][1], "");
  assert.ok(strokes[1][1].length > 0);
  assert.ok(labels.some(label => label.includes("D5 vs D0")));
  const before = ys.splice(0);
  view.laps[1].cum = { t: [0, 60], d: [0, 1] };
  renderer.buildBases(view);
  assert.deepEqual(ys, before, "an outlier outside the pair cannot change the gap scale");
});

test("overlay presets and custom channel combinations keep the six drivers' colours and dashes", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const view = sixLaneView(), g = canvasCtx(), labels = [], lines = [];
  let dash = "", segment = false;
  g.beginPath = () => { segment = false; };
  g.lineTo = (x, y) => { segment = Number.isFinite(x) && Number.isFinite(y); };
  g.setLineDash = pattern => { dash = pattern.join(","); };
  g.fillText = text => labels.push(text);
  g.stroke = () => { if (segment && view.laneCols.includes(g.strokeStyle)) lines.push([g.strokeStyle, dash]); };
  function draw(chartPreset, visible) {
    lines.length = labels.length = 0;
    renderer.buildTraceBase({ ...view, overlay: true, chartPreset, visible, visibleC: visible,
      chartBase: { getContext: () => g }, cw: 620, ch: 240 });
    return view.laneCols.map(color => lines.filter(([c]) => c === color).map(([, pattern]) => pattern));
  }
  const speed = draw("speed", { speed: true });
  assert.deepEqual(speed.map(patterns => patterns.length), [1, 1, 1, 1, 1, 1]);
  assert.equal(new Set(speed.flat()).size, 6);
  const keys = () => labels.filter(label => ["km/h", "THR", "BRK", "GEAR", "RPM", "DRS"].includes(label));
  const expected = count => speed.map(([pattern], i) => view.laneVisible[i] ? Array(count).fill(pattern) : []);
  assert.deepEqual(draw("pedals", { throttle: true, brake: true }), expected(2));
  assert.deepEqual(keys(), ["THR", "BRK"]);
  assert.deepEqual(draw("gears", { gear: true, rpm: true }), expected(2));
  assert.deepEqual(keys(), ["GEAR", "RPM"]);
  const all = { speed: true, throttle: true, brake: true, gear: true, rpm: true, drs: true };
  assert.deepEqual(draw("all", all), expected(5));
  assert.deepEqual(keys(), ["km/h", "THR", "BRK", "GEAR", "RPM"]);
  view.hasDrs = true;
  for (const lane of view.laps) for (const sample of lane.car) sample.drs = 12;
  assert.deepEqual(draw("all", all), expected(6));
  assert.deepEqual(keys(), ["km/h", "THR", "BRK", "GEAR", "RPM", "DRS"]);
  const custom = { speed: true, brake: true, rpm: true };
  assert.deepEqual(draw("custom", custom), expected(3));
  assert.deepEqual(keys(), ["km/h", "BRK", "RPM"]);
  view.laneVisible[4] = false;
  assert.deepEqual(draw("custom", custom), expected(3));
  assert.deepEqual(draw("all", all), expected(6));
  assert.deepEqual(draw("speed", { speed: true }), expected(1));
  view.laneVisible[4] = true;
  assert.deepEqual(draw("speed", { speed: true }), speed);
  assert.deepEqual(draw("custom", {}), expected(0));
  assert.deepEqual(labels, ["Select a channel"]);
  view.laneVisible.fill(false);
  assert.deepEqual(draw("all", all), expected(0));
  assert.deepEqual(labels, ["Select a driver"]);
});

test("six mapped laps retain their own GPS paths and scale when a driver is hidden and restored", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const view = sixLaneView(), g = canvasCtx(), strokes = new Map();
  Object.assign(view, { map: true, mapMode: "drivers", mw: 350, mh: 300, mapBase: { getContext: () => g } });
  view.laps.forEach((lane, i) => {
    lane.loc = Array.from({ length: 5 }, (_, j) => ({ date: j * 250, x: j * 20, y: i * 20 + j }));
  });
  let path;
  g.beginPath = () => { path = []; };
  g.moveTo = g.lineTo = (x, y) => path.push([x, y]);
  g.stroke = () => { if (view.laneCols.includes(g.strokeStyle)) strokes.set(g.strokeStyle, path); };
  renderer.buildMapBase(view);
  const m = view.mapT;
  const expected = view.laps.map(lane => lane.loc.map(p => [
    m.ox + (p.x - m.minx) * m.sc, m.H - (m.oy + (p.y - m.miny) * m.sc)
  ]));
  const paths = () => view.laneCols.map(color => strokes.get(color));
  assert.deepEqual(paths(), expected);
  for (const [x, y] of expected.flat()) {
    assert.ok(x >= 0 && x <= view.mw && y >= 0 && y <= view.mh, "fit all six paths inside the map");
  }
  view.laneVisible[5] = false;
  strokes.clear();
  renderer.buildMapBase(view);
  assert.deepEqual(paths(), [...expected.slice(0, 5), undefined]);
  view.laneVisible[5] = true;
  view.laneVisible[0] = false;
  strokes.clear();
  renderer.buildMapBase(view);
  assert.deepEqual(paths(), [undefined, ...expected.slice(1)]);
  view.laneVisible[0] = true;
  strokes.clear();
  renderer.buildMapBase(view);
  assert.deepEqual(paths(), expected);
});

test("a single GPS fix never paints a stationary driver over the measured laps", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: String });
  const frame = canvasCtx(), markers = [];
  const view = { ...sixLaneView(), trackOnly: true, mapMode: "drivers", mw: 350, mh: 300,
    map: { getContext: () => frame }, mapBase: { getContext: () => canvasCtx() } };
  for (const lane of view.laps) {
    lane.car.forEach(c => { c.date = c.t * 1000; });
    lane.loc = [{ date: 0, x: 0, y: 0 }];
  }
  view.laps[3].loc.push({ date: 1000, x: 100, y: 50 });
  frame.fill = () => markers.push(frame.fillStyle);
  renderer.buildMapBase(view);
  view.cursorT = 0.5;
  renderer.paintFrame(view);
  assert.deepEqual(markers, ["D3"]);
});

test("telemetry gauges preserve stable text, update rounded/null values and repair external edits", () => {
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({}, { paintFrame() {} });
  let writes = 0;
  const cell = () => {
    let text = "";
    const classes = new Set();
    return { get textContent() { return text; }, set textContent(v) { text = String(v); writes++; },
      style: {}, classList: { toggle(k, on) { if (on) classes.add(k); else classes.delete(k); }, contains: (k) => classes.has(k) } };
  };
  const lane = (finish) => ({
    car: [0, 40, finish].map((t) => ({ t, speed: 180.1, gear: 6, throttle: 100, brake: 0, rpm: 10000, drs: 12 })),
    cum: { t: [0, finish], d: [0, 1000] },
  });
  const laps = [lane(80), lane(60), lane(84), lane(88)];
  const view = { cursorT: 40, primary: laps[0], compare: laps[1], laps, rpmMax: 12000,
    g: { speed: [cell(), cell()], gear: [cell(), cell()], thr: [cell(), cell()], brk: [cell(), cell()],
      rpm: [cell(), cell()], drs: [cell(), cell()], delta: cell(),
      board: laps.map((_, i) => ({ spd: cell(), dl: cell(), ref: i === 0 })) } };
  const paintBoth = gaugeFrames(player, view, cell);
  paintBoth();
  assert.equal(view.g.delta.textContent, "-10.00s");
  assert.equal(view.g.delta.classList.contains("dh-neg"), true);
  assert.equal(view.g.board[1].dl.textContent, "-10.00");
  const stableWrites = writes;
  for (let i = 0; i < 60; i++) paintBoth();
  assert.equal(writes, stableWrites, "unchanged four-lane frames never replace gauge text nodes");
  for (const sample of laps[0].car) sample.speed = 180.4;
  paintBoth();
  assert.equal(writes, stableWrites, "a changed sample with the same rounded display needs no text write");
  for (const sample of laps[0].car) Object.assign(sample, { speed: 180.6, gear: 0, drs: 0 });
  paintBoth();
  assert.equal(view.g.speed[0].textContent, "181");
  assert.equal(view.g.board[0].spd.textContent, "181");
  assert.equal(view.g.gear[0].textContent, "N");
  assert.equal(view.g.drs[0].textContent, "—");
  assert.equal(view.g.drs[0].classList.contains("dh-on"), false);
  for (const sample of laps[0].car) Object.assign(sample, { speed: null, gear: null, drs: null });
  paintBoth();
  assert.equal(view.g.speed[0].textContent, "—");
  assert.equal(view.g.board[0].spd.textContent, "—");
  assert.equal(view.g.gear[0].textContent, "—");
  view.g.speed[1].textContent = "external edit";
  paintBoth();
  assert.equal(view.g.speed[1].textContent, "180", "DOM equality repairs outside edits on the next frame");
  view.cursorT = 0; paintBoth();
  assert.equal(view.g.delta.textContent, "+0.00s", "rewinding updates the gap");
  assert.equal(view.g.delta.classList.contains("dh-neg"), false);
});

test("integrated distance retains unknown intervals and legitimate stops", () => {
  const model = vm.runInContext("DataTelemetryModel", ctx);
  for (const speed of [null, undefined, NaN, Infinity]) {
    const cum = model.cumDist([{ t: 0, speed: 180 }, { t: 1, speed: 180 },
      { t: 2, speed }, { t: 3, speed: 180 }]);
    assert.equal(model.distAtT(cum, 1), 50);
    assert.ok(Number.isNaN(model.distAtT(cum, 1.5)));
    assert.ok(Number.isNaN(model.distAtT(cum, 3)));
    assert.equal(model.timeAtDist(cum, 25), 0.5);
    assert.ok(Number.isNaN(model.timeAtDist(cum, 75)));
    assert.ok(Number.isNaN(model.timeAtDist(cum, NaN)));
  }
  const stopped = model.cumDist([{ t: 0, speed: 180 }, { t: 1, speed: 0 }, { t: 2, speed: 180 }]);
  assert.equal(model.distAtT(stopped, 1), 0);
  assert.equal(model.distAtT(stopped, 2), 50);
});

test("distance inversion respects every finite-prefix boundary and complete-lap clamping", () => {
  const model = vm.runInContext("DataTelemetryModel", ctx);
  for (const n of [0, 1, 2, 3, 4, 7, 8, 9, 63, 64, 65]) {
    for (const missing of [-1, 0, 1, Math.floor(n / 2), n - 1]) {
      const car = Array.from({ length: n }, (_, t) => ({ t, speed: t === missing ? null : 180 }));
      const cum = model.cumDist(car);
      const end = missing < 0 ? n : Math.min(n, Math.max(1, missing));
      const label = `${n} samples, missing speed at ${missing}`;
      if (!n) { assert.ok(Number.isNaN(model.timeAtDist(cum, 0)), label); continue; }
      assert.equal(model.timeAtDist(cum, -1), 0, label);
      assert.equal(model.timeAtDist(cum, 0), 0, label);
      assert.equal(model.timeAtDist(cum, (end - 1) * 25), (end - 1) / 2, label);
      assert.equal(model.timeAtDist(cum, (end - 1) * 50), end - 1, label);
      if (end < n) assert.ok(Number.isNaN(model.timeAtDist(cum, (end - 1) * 50 + .01)), label);
      else assert.equal(model.timeAtDist(cum, n * 50), n - 1, label);
      for (const invalid of [NaN, Infinity, -Infinity]) assert.ok(Number.isNaN(model.timeAtDist(cum, invalid)), label);
    }
  }
  const stopped = model.cumDist([{ t: 0, speed: 180 }, { t: 1, speed: 0 },
    { t: 2, speed: 0 }, { t: 3, speed: 180 }, { t: 4, speed: null }]);
  assert.equal(model.timeAtDist(stopped, 0), 0, "the first timestamp owns a stationary plateau");
  assert.equal(model.timeAtDist(stopped, 25), 2.5);
  assert.equal(model.timeAtDist(stopped, 50), 3);
  assert.ok(Number.isNaN(model.timeAtDist(stopped, 51)));
});

test("distance inversion reads current arrays when a finite prefix is replaced or extended", () => {
  const model = vm.runInContext("DataTelemetryModel", ctx);
  const cum = model.cumDist([{ t: 0, speed: 180 }, { t: 1, speed: 180 },
    { t: 2, speed: null }, { t: 3, speed: 180 }]);
  assert.ok(Number.isNaN(model.timeAtDist(cum, 75)));
  cum.d[2] = 100; cum.d[3] = 150;
  assert.equal(model.timeAtDist(cum, 75), 1.5, "repairing the suffix cannot reuse a stale prefix boundary");
  cum.d.push(200); cum.t.push(4);
  assert.equal(model.timeAtDist(cum, 175), 3.5, "appending a sample is visible without rebuilding the object");
  cum.d.splice(1, 4, NaN, NaN, NaN, NaN);
  assert.ok(Number.isNaN(model.timeAtDist(cum, 25)), "a newly unknown suffix invalidates the old domain");
  cum.d = [0, 100, 200]; cum.t = [0, 2, 4];
  assert.equal(model.timeAtDist(cum, 50), 1, "replacing both channels changes the interpolation clock");
  cum.d.length = cum.t.length = 0;
  assert.ok(Number.isNaN(model.timeAtDist(cum, 0)));
});

// Exercise the real controller -> view -> player -> renderer wiring with a
// synthetic feed. Canvas methods are inert: this checks state and lifecycle,
// while the browser telemetry-compare spec owns layout and visible pixels.
for (const sampleCount of [8, 9, 801]) test(`telemetry clipping, lane colors and playback teardown (${sampleCount} lap samples)`, async () => {
  const dom = makeDom();
  const timers = new Map(), frames = new Map(), observers = [];
  let nextId = 0;
  const makeElement = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const node = makeElement(tag);
    if (tag === "canvas") {
      const drawing = new Proxy({}, { get: (target, key) => target[key] || ((...args) => {
        if (["moveTo", "lineTo", "arc"].includes(key)) {
          assert.ok(args.filter((v) => typeof v === "number").every(Number.isFinite), `${key} received an unknown coordinate`);
        }
      }) });
      node.getContext = () => drawing;
      node.currentCSSZoom = 2;
      node._rect = { left: 0, top: 0, width: 330, height: 100 };
    }
    if (tag === "dialog") {
      node.showModal = () => { node.open = true; };
      node.close = () => { node.open = false; dom.dispatch(node, { type: "close" }); };
    }
    return node;
  };
  dom.document.createTextNode = (text) => {
    const node = makeElement("text");
    node.nodeType = 3; node.textContent = text;
    return node;
  };
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const drivers = [
    { num: 1, name: "Primary Driver", code: "PRI", color: "ff0000" },
    { num: 2, name: "Missing Driver", code: "MIS", color: "00ff00" },
    { num: 3, name: "Comparison Driver", code: "CMP", color: "0000ff" }
  ];
  const trace = driver(80);
  trace.car = Array.from({ length: sampleCount }, (_, i) => trace.car[Math.round(i * (trace.car.length - 1) / (sampleCount - 1))]);
  trace.car.push({ ...trace.car[trace.car.length - 1], t: 81.2, date: 1e12 + 81200 });
  trace.loc.push({ x: 1e6, y: 1e6, date: 1e12 + 81200 });
  // Exercise the delta renderer with a feed outage as well as a clipped tail.
  if (sampleCount === 801) trace.car.forEach((sample) => {
    if (sample.t >= 20 && sample.t < 40) sample.speed = null;
  });
  trace.car.forEach((sample) => Object.assign(sample, { gear: 7, throttle: 80, brake: 0, rpm: 10000, drs: 12 }));
  const meta = { sessionKey: 7, meetingKey: 1, name: "Race", type: "Race" };
  const context = vm.createContext({
    document: dom.document,
    window: { innerHeight: 800, innerWidth: 600, devicePixelRatio: 2 },
    setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { const id = ++nextId; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    ResizeObserver: class {
      constructor() { this.disconnected = false; observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
    F1API: {
      placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "),
      sessionDrivers: async () => drivers,
      fastestLap: async () => ({ dateStart: new Date(1e12).toISOString(), lapDuration: 80, lapNumber: 3, s1: 25, s2: 25, s3: 30 }),
      carData: async (_session, num, start, _end, origin) => {
        assert.equal(Date.parse(origin) - Date.parse(start), 1500, "the controller requests a pre-lap boundary sample");
        return num === 2 ? [] : trace.car;
      },
      locationData: async (_session, num) => num === 2 ? [] : trace.loc,
      stints: async () => [], pits: async () => []
    }
  });
  seedDom(context);
  for (const file of [
    "js/core/mat4.js", "js/ui/track-maps.js", "js/data/tab-utils.js", "js/data/telemetry-model.js", "js/data/telemetry-render.js",
    "js/data/telemetry-player.js", "js/data/telemetry-context.js", "js/data/telemetry-replay.js", "js/data/telemetry-view.js", "js/data/telemetry.js"
  ]) {
    vm.runInContext(readFileSync(file, "utf8"), context, { filename: absSrc(file) });
  }
  const api = vm.runInContext("DataTelemetry", context).create({
    el, clear: (node) => node.replaceChildren(), emptyMsg: (text) => el("div", "dh-empty", text),
    spinner: () => el("div", "dh-spinner"), sel: { sessionKey: 7, meta },
    ensureSession: async () => {}, buildPicker: () => el("div"), invalidateOther() {},
    findTeam: () => null, cssColor: (color) => JSON.stringify(color), textColorOn: () => "white", COMPOUND: {}, NO_TELEM_MSG: "No data"
  });
  const body = await api.loadTelemetry();
  dom.byId("datahub").appendChild(body);
  const chips = body.querySelectorAll(".dh-dchip");
  assert.equal(chips.length, 3);
  // #14168: inline-flex strips a flex item's leading space ("NOR· NORRIS"); the chip's gap spaces the parts.
  chips.forEach((chip) => chip.querySelectorAll("span").forEach((part) => assert.doesNotMatch(part.textContent, /^\s/, "chip part has no leading space")));
  chips.forEach((chip) => chip.click());
  body.querySelector(".dh-livebtn").click();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  for (const [id, fn] of timers) { timers.delete(id); fn(); }

  const popup = dom.document.querySelector(".dh-tpopup");
  assert.ok(popup && popup.open);
  if (sampleCount === 801) {
    const duel = popup.querySelector("[data-braking-duel]");
    const [start, end] = duel.querySelectorAll("input");
    const result = duel.querySelector('[role="status"]');
    const original = result.firstChild.textContent;
    assert.equal(result.querySelector("p").textContent, "CMP gap (+ behind) · Entry +0.000 s · Exit +0.000 s");
    const markers = result.querySelector("tbody");
    assert.deepEqual(markers.querySelectorAll("th").map(n => n.textContent), ["Brake onset", "Minimum speed", "Throttle recovery"]);
    assert.equal(markers.querySelectorAll("td").length, 6, "two drivers per marker");
    assert.ok(result.querySelector("button"), "the initial zone has seek targets");
    for (const input of [start, end]) {
      const saved = input.value;
      input.value = "";
      dom.dispatch(input, { type: "change" });
      assert.equal(result.firstChild.textContent, "Choose two lanes and a valid distance interval.");
      assert.equal(result.querySelector("button"), null, "an incomplete interval cannot have seek targets");
      input.value = saved;
      dom.dispatch(input, { type: "change" });
      assert.equal(result.firstChild.textContent, original, "restoring the 0–300 m zone restores the delta");
    }
  }
  const chart = popup.querySelector(".dh-canvas");
  assert.equal(chart.width, 990, "DPR and CSS zoom are capped at a ratio of three");
  const summary = popup.querySelector("#dh-telem-summary");
  assert.match(summary.textContent, /PRI \(primary trace\), CMP \(comparison trace\)/);
  assert.match(summary.textContent, /speed 200 km\/h, gear G7/);
  const legend = popup.querySelector(".dh-legend").querySelectorAll(".dh-codechip");
  assert.equal(legend[0].style.background, "[1,0,0]");
  assert.equal(legend[1].style.background, "[0,0,1]", "a missing middle lane must not shift the following lane's color");

  dom.dispatch(chart, { type: "pointerdown", pointerId: 99, clientX: 330 });
  dom.dispatch(chart, { type: "pointerup", pointerId: 99 });
  assert.match(summary.textContent, /Time 1:20.00/, "next-lap samples must not extend even a sparse lap");
  const play = popup.querySelector(".dh-tplay");
  play.click();
  assert.equal(frames.size, 1);
  const tick = (ts) => {
    const [id, fn] = frames.entries().next().value;
    frames.delete(id); fn(ts);
  };
  tick(100); tick(1100);
  assert.equal(popup.querySelector(".dh-gspeed").querySelector(".dh-gval").textContent, "200");
  dom.dispatch(chart, { type: "pointerdown", pointerId: 1, clientX: 160 });
  assert.equal(frames.size, 0, "scrubbing cancels playback");
  dom.dispatch(chart, { type: "pointercancel", pointerId: 1 });
  const firstTime = summary.textContent;
  dom.dispatch(chart, { type: "pointerdown", pointerId: 2, clientX: 240 });
  dom.dispatch(chart, { type: "pointerup", pointerId: 2 });
  assert.notEqual(summary.textContent, firstTime, "a canceled pointer must release ownership for the next scrub");
  play.click();
  assert.equal(frames.size, 1);
  api.closeTelemPopup();
  assert.equal(frames.size, 0, "closing the popup cancels its active animation");
  assert.ok(observers.every((observer) => observer.disconnected));
  assert.equal(dom.document.querySelector(".dh-tpopup"), null);
  assert.equal(dom.document.activeElement, chips[0], "close restores focus to the selected driver");
});

test("windowed telemetry retains the lap clock and refuses unequal leading/trailing distance coverage", async () => {
  const epoch = Date.parse("2026-01-01T12:00:00Z");
  const source = readFileSync("js/data/api.js", "utf8");
  const modelSource = readFileSync("js/data/telemetry-model.js", "utf8");
  for (const sessionKey of [1, 2]) for (const leading of [0, 0.05, 2]) for (const trailing of [0, 2]) {
    const start = epoch + (sessionKey - 1) * 3600000;
    const iso = (t) => new Date(start + t * 1000).toISOString();
    const context = vm.createContext({ F1Transport: { create: () => ({ request: async () =>
      [leading, ...Array.from({ length: 100 }, (_, i) => i + 1)].filter((t, i, a) => t >= leading && t <= 100 - trailing && a.indexOf(t) === i)
        .map((t) => ({ date: iso(t), speed: 180, n_gear: 7 })) }) } });
    vm.runInContext(readFileSync("js/core/mat4.js", "utf8") + source + modelSource + readFileSync("js/data/telemetry-player.js", "utf8"), context, { filename: "vm-composite:mat4+api+telemetry-model+telemetry-player" });
    const api = vm.runInContext("F1API", context), model = vm.runInContext("DataTelemetryModel", context);
    const car = await api.carData(sessionKey, 2, iso(0), iso(100));
    assert.ok(Math.abs(car[0].t - leading) < 1e-9);
    assert.equal(car.at(-1).t, 100 - trailing);
    const noOrigin = await api.carData(sessionKey, 2);
    assert.equal(noOrigin[0].t, 0, "unwindowed consumers keep the first-sample origin");
    const control = driver(100, 1600, 180);
    control.loc = Array.from({ length: 101 }, (_, t) => ({ date: epoch + t * 1000, x: t * 50, y: 0 }));
    control.car.forEach((row) => { row.date = epoch + row.t * 1000; });
    const compare = { car, cum: model.cumDist(car, 100), lap: { lapDuration: 100 },
      loc: Array.from({ length: 101 }, (_, t) => ({ date: start + t * 1000, x: t * 50, y: 0 })) };
    control.cum = model.cumDist(control.car, 100); control.lap = { lapDuration: 100 };
    const cell = () => ({ textContent: "", style: {}, classList: { toggle() {} } });
    const g = Object.fromEntries(["speed", "gear", "thr", "brk", "rpm", "drs"].map((key) => [key, [cell(), cell()]]));
    g.delta = cell();
    const view = { primary: control, compare, laps: [control, compare], cursorT: 100, tMax: 100, g, rpmMax: 12000 };
    const player = vm.runInContext("DataTelemetryPlayer", context).create({}, { paintFrame() {} });
    player.paintFrame(view);
    assert.equal(g.delta.textContent, leading || trailing ? "—" : "+0.00s", `session ${sessionKey}, leading ${leading}, trailing ${trailing}`);
    for (const time of [0, 0.025, 5]) {
      const point = model.locAt(view, compare, time);
      assert.ok(Math.abs(point.x - time * 50) < 1e-6, `GPS stays on its own lap clock at ${time}s`);
    }
    if (leading) assert.equal(model.brakingDuel(control, compare, 0, 100).available, false);
  }
});

test("telemetry uses speed preferences in channels, gauges, axis and summary without changing canonical data", () => {
  const context = vm.createContext({ GameStore: { store: { get: (_key, fallback) => fallback, set() {} } } });
  seedDom(context);   // appearance-opts reads speed units through Dom.oneOf at eval
  for (const file of ["js/core/mat4.js", "js/ui/appearance-opts.js", "js/data/telemetry-model.js", "js/data/telemetry-player.js", "js/data/telemetry-render.js"])
    vm.runInContext(readFileSync(file, "utf8"), context, { filename: absSrc(file) });
  const opts = vm.runInContext("AppearanceOpts", context), model = vm.runInContext("DataTelemetryModel", context);
  const dom = makeDom();
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = String(text); return node;
  };
  const car = [{ t: 0, speed: 160.9344, gear: 4 }, { t: 1, speed: 160.9344, gear: 4 }];
  const distance = model.cumDist(car).d[1];
  for (const units of ["kmh", "mph", "kmh", "mph"]) {
    opts.setUnits(units);
    const value = units === "mph" ? "100" : "161", label = units === "mph" ? "mph" : "km/h";
    const texts = [];
    const drawing = new Proxy({ fillText: (text) => texts.push(String(text)) }, { get: (target, key) => target[key] || (() => {}) });
    const lane = { d: { code: "PRI", num: 1 }, car, cum: model.cumDist(car) };
    const view = { primary: lane, laps: [lane], cursorT: 0, rpmMax: 12000, speedMax: 200,
      chartBase: { getContext: () => drawing }, cw: 400, ch: 200, tMax: 1,
      visible: { speed: true }, a11ySummary: { textContent: "" } };
    const player = vm.runInContext("DataTelemetryPlayer", context).create({ el, cssColor: () => "white" }, { paintFrame() {} });
    const trace = { ...lane, car: car.map(c => ({ ...c, brake: 0, throttle: 100 })) };
    const duel = player.buildBrakingDuel({ primary: trace, compare: { ...trace, d: { code: "CMP", num: 2 } } });
    const end = duel.querySelectorAll("input")[1];
    end.value = "40";
    dom.dispatch(end, { type: "change" });
    assert.equal(duel.querySelector("button").textContent, "0 m · " + value + " " + label);
    const from = duel.querySelectorAll("input")[0];
    from.value = "1";
    dom.dispatch(from, { type: "change" });
    assert.equal(duel.querySelectorAll("button").length, 0, "a zone with no feed sample offers no marker to seek to");
    assert.deepEqual([...duel.querySelectorAll("td")].map(cell => cell.textContent), Array(6).fill("—"));
    const gauges = player.buildGauges(view); player.paintFrame(view); player.updateTextSummary(view);
    assert.equal(view.g.speed[0].textContent, value);
    assert.equal(gauges.querySelector(".dh-gspeed").querySelector(".dh-glabel").textContent, "SPEED " + label);
    assert.equal(model.CHANNELS[0].fmt(car[0].speed), value + " " + label);
    assert.ok(view.a11ySummary.textContent.includes("speed " + value + " " + label));
    vm.runInContext("DataTelemetryRender", context).create({ cssColor: () => "white" }).buildBases(view);
    assert.ok(texts.includes(label), "chart axis names the selected unit");
    assert.ok(texts.includes(units === "mph" ? "31" : "50"), "chart tick labels convert the canonical speed");
    assert.equal(car[0].speed, 160.9344); assert.equal(model.cumDist(car).d[1], distance);
  }
});

test("normal sub-sample boundary skew uses observed bracketing rows while a leading outage stays unknown", async () => {
  const epoch = Date.parse("2026-01-01T12:00:00Z"), iso = (t) => new Date(epoch + t * 1000).toISOString();
  for (const first of [0.05, 0.27, 2]) {
    let url;
    const context = vm.createContext({ F1Transport: { create: () => ({ request: async (requested) => {
      url = requested;
      return [-0.1, ...Array.from({ length: 100 }, (_, i) => first + i), 100.1]
        .map((t) => ({ date: iso(t), speed: 180, n_gear: 7 }));
    } }) } });
    for (const file of ["js/core/mat4.js", "js/data/api.js", "js/data/telemetry-model.js"])
      vm.runInContext(readFileSync(file, "utf8"), context, { filename: absSrc(file) });
    const api = vm.runInContext("F1API", context), model = vm.runInContext("DataTelemetryModel", context);
    const raw = await api.carData(1, 1, iso(-1.5), iso(101.5), iso(0));
    assert.ok(url.includes(encodeURIComponent(iso(-1.5))), "request includes the pre-lap bracketing interval");
    assert.equal(raw[0].t, -0.1, "the temporal origin remains the actual lap start");
    const clipped = model.clipCar(raw, 100), distance = model.cumDist(clipped, 100);
    assert.ok(clipped.every((c) => c.t >= 0 && c.t <= 100));
    assert.equal(clipped.at(-1).t, 100, "a bracketed final sample closes ordinary trailing skew");
    if (first < 1.5) {
      assert.equal(clipped[0].t, 0); assert.equal(clipped[0].date, epoch);
      assert.ok(Math.abs(model.distAtT(distance, 100) - 5000) < 1e-6);
      assert.ok(Math.abs(model.timeAtDist(distance, 2500) - 50) < 1e-6, "normal coverage remains available for distance comparison");
    } else {
      assert.equal(clipped[0].t, 2);
      assert.ok(Number.isNaN(model.distAtT(distance, 100)), "the missing leading travel is never invented");
    }
  }
});

// W23 #6: 2026 has no DRS, and OpenF1's car_data sends `drs: null` on every
// 2026 sample (session 11412, 2026-11-10). The DRS channel, its pill and the
// "DRS —" summary text exist only when some lane carries a value.
test("TELEMETRY shows no DRS channel, pill or summary when no sample has a value", () => {
  const model = vm.runInContext("DataTelemetryModel", ctx);
  const lane = (drs) => ({ d: { num: 1, code: "NOR" },
    car: [0, 1].map((t) => ({ t, speed: 200, gear: 6, throttle: 100, brake: 0, rpm: 11000, drs })),
    cum: { t: [0, 1], d: [0, 55] } });
  assert.equal(model.hasDrs([lane(null), lane(null)]), false, "2026: every sample null");
  assert.equal(model.hasDrs([lane(null), lane(12)]), true, "2025: one lane with DRS codes");
  assert.equal(model.hasDrs([]), false);
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({}, { paintFrame() {} });
  const cell = () => ({ textContent: "", style: {}, classList: { toggle() {} } });
  const laps = [lane(null)];
  const view = { cursorT: 0, primary: laps[0], compare: null, laps, rpmMax: 12000, hasDrs: false,
    a11ySummary: { textContent: "" },
    g: { speed: [cell()], gear: [cell()], thr: [cell()], brk: [cell()], rpm: [cell()], board: [] } };
  player.paintFrame(view);   // no g.drs: must not throw
  player.updateTextSummary(view);
  const lastBit = () => view.a11ySummary.textContent.split(": ").pop();
  assert.equal(lastBit().split(", ").pop(), "rpm 11000.", "no DRS clause: " + view.a11ySummary.textContent);
  view.hasDrs = true; laps[0] = lane(12); view.primary = laps[0];
  player.updateTextSummary(view);
  assert.equal(lastBit().split(", ").pop(), "DRS open.");
});

test("lap context preserves tyre joins, prior weather, late deletion and unknown fields", () => {
  const C = vm.runInContext("DataTelemetryContext", ctx);
  const start = Date.parse("2023-07-08T15:14:00Z");
  const tel = { d: { num: 1 }, lap: { dateStart: new Date(start).toISOString(), lapDuration: 90, lapNumber: 25, s1: 30, s2: 30, s3: 30 },
    nativeCar: [{ date: start - 100 }, { date: start + 90100 }], nativeLoc: [] };
  const source = (rows) => ({ status: "available", rows });
  const sources = { stints: source([{ driver_number: 1, lap_start: 24, lap_end: 26, compound: "SOFT", tyre_age_at_start: 0 }]),
    weather: source([{ date: new Date(start + 5000).toISOString(), track_temperature: 99 },
      { date: new Date(start - 20000).toISOString(), track_temperature: 27 }]),
    raceControl: source([{ date: new Date(start + 100000).toISOString(), driver_number: 1, lap_number: 25, message: "LAP TIME DELETED" }]), traffic: source([]) };
  const s = C.summarize(tel, sources);
  assert.equal(s.tyre.ageAtStintStart, 0); assert.equal(s.tyre.lapsSinceStintStart, 1);
  assert.equal(s.weatherAtStart.track_temperature, 27); assert.equal(s.weatherAgeSeconds, 20);
  assert.equal(s.weatherDuringLap.length, 1); assert.equal(s.deletionReported, true);
  assert.equal(s.eventsDuringLap.length, 0); assert.equal(s.sectorSumErrorSeconds, 0);
  assert.equal(s.carQuality.bracketsLap, true); assert.equal(s.locationQuality.maxGapSeconds, null);
  sources.weather = source([]); sources.stints = source([]); sources.raceControl = source([]);
  const missing = C.summarize(tel, sources);
  assert.equal(missing.weatherAtStart, null); assert.equal(missing.tyre, null); assert.equal(missing.deletionReported, null);
});

test("traffic matches native UTC with bounded sample skew and preserves source units", () => {
  const C = vm.runInContext("DataTelemetryContext", ctx), start = Date.parse("2023-07-08T15:14:00Z");
  const r = (driver, dt, x) => ({ driver_number: driver, date: new Date(start + dt).toISOString(), x, y: 10 });
  const got = C.traffic({ d: { num: 1 } }, [r(1, 0, 100), r(4, 200, 130), r(5, 600, 101), r(1, 2000, 150)], start, start + 3000);
  assert.equal(got.observations.length, 1); assert.equal(got.observations[0].driverNumber, 4);
  assert.equal(got.observations[0].distanceSourceUnits, 30); assert.equal(got.observations[0].timestampSkewSeconds, 0.2);
});

test("context endpoint failures remain explicit and do not reject usable sources", async () => {
  // DataTelemetryModel: context reads lapStartMs / bracket from it at call time (#7932).
  const c = vm.createContext({ Date, Promise, Number, DataTelemetryModel: M, F1API: { request: async (url) => {
    if (url.includes("/weather?")) throw new Error("offline");
    return [];
  } } });
  vm.runInContext(readFileSync("js/data/telemetry-context.js", "utf8"), c, { filename: absSrc("js/data/telemetry-context.js") });
  const C = vm.runInContext("DataTelemetryContext", c);
  const result = await C.load({ sessionKey: 9122, d: { num: 1 }, lap: { dateStart: "2023-07-08T15:14:00Z", lapDuration: 90, lapNumber: 25 } });
  assert.equal(result.sources.weather.status, "unavailable"); assert.equal(result.sources.laps.status, "available");
  assert.match(result.sources.traffic.url, /date%3E=/); assert.doesNotMatch(result.sources.traffic.url, /driver_number/);
  assert.equal(result.summary.weatherAtStart, null); assert.equal(result.summary.sectorSumErrorSeconds, null);
});

test("production replay preserves recorded sector anchors and rejects missing coverage", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx);
  const lap = { dateStart: "2023-07-08T15:14:00Z", lapDuration: 9, s1: 3, s2: 3, s3: 3 };
  const start = Date.parse(lap.dateStart);
  const lane = { circuit: "Silverstone", lap, nativeCar: Array.from({length: 21}, (_, i) => ({date: start + (i - 1) * 500, speed: 100 + i})) };
  const geometry = { anchors: [0, .3, .7, 1] };
  const path = R.motion(lane, geometry);
  assert.ok(path.every((p, i) => !i || p[1] >= path[i - 1][1]));
  [0,3,6,9].forEach((t, i) => assert.ok(Math.abs(R.interpolate(path,t)-geometry.anchors[i]) < 1e-9));
  assert.equal(R.motion({...lane, circuit: "Monaco"}, geometry), null);
  assert.equal(R.motion({...lane, nativeCar: lane.nativeCar.slice(3)}, geometry), null);
  assert.equal(R.motion({...lane, nativeCar: lane.nativeCar.filter((s,i)=>i<6 || i>10)}, geometry), null);
  assert.equal(R.motion({...lane, lap: {...lap,s3:4}}, geometry), null);
  assert.equal(R.motion({...lane, nativeCar: lane.nativeCar.slice(0,10)}, geometry), null);
});

test("production replay context follows each lap's UTC clock without future weather", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx), start = Date.parse("2023-07-08T15:14:00Z");
  const date = (seconds) => new Date(start + seconds * 1000).toISOString();
  const lane = {d:{num:1},lap:{dateStart:date(0)},context:{summary:{tyre:{compound:"SOFT"}},sources:{weather:{rows:[{date:date(10),track_temperature:30},{date:date(-2),track_temperature:27}]},raceControl:{rows:[{date:date(5),driver_number:4,message:"OTHER DRIVER"},{date:date(6),message:"YELLOW"},{date:date(20),message:"CHEQUERED"}]}}}};
  assert.equal(R.contextAt(lane,4).weather.track_temperature,27);
  assert.equal(R.contextAt(lane,5).event,null);
  assert.equal(R.contextAt(lane,11).weather.track_temperature,30);
  assert.equal(R.contextAt(lane,11).event.message,"YELLOW");
  assert.equal(R.contextAt({...lane,lap:{dateStart:date(30)}},0).event,null);
});

test("#11834 B1c: contextAt parses the context rows once, not per tick, and keeps the first of tied rows", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx), start = Date.parse("2023-07-08T15:14:00Z");
  const date = (seconds) => new Date(start + seconds * 1000).toISOString();
  const rows = Array.from({ length: 200 }, (_, i) => ({ date: date(i - 100), track_temperature: i }));
  rows.push({ date: date(3), track_temperature: "tie-second" });
  rows.splice(50, 0, { date: date(3), track_temperature: "tie-first" });
  const raceControl = [{ date: date(-5), message: "BEFORE LAP" }, { date: date(2), driver_number: 9, message: "OTHER" }, { date: date(1), message: "MINE" }];
  const lane = { d: { num: 1 }, lap: { dateStart: date(0) }, context: { summary: { tyre: null }, sources: { weather: { rows }, raceControl: { rows: raceControl } } } };
  R.contextAt(lane, 0);                              // the first call parses every row once
  const realParse = vm.runInContext("Date.parse", ctx);
  let parses = 0;
  vm.runInContext("Date", ctx).parse = (v) => { parses++; return realParse(v); };
  try {
    for (let tick = 0; tick < 40; tick++) R.contextAt(lane, tick / 4);
    assert.ok(parses <= 40, `at most the lap-start parse per tick, not one per row (${parses} parses for 40 ticks)`);
  } finally { vm.runInContext("Date", ctx).parse = realParse; }
  assert.equal(R.contextAt(lane, 3).weather.track_temperature, "tie-first", "a date tie keeps the earliest row, as the reduce did");
  assert.equal(R.contextAt(lane, 2.5).weather.track_temperature, 102);
  assert.equal(R.contextAt(lane, 2.5).event.message, "MINE", "another driver's message is skipped, not taken");
  assert.equal(R.contextAt(lane, 0.5).event, null, "a message before the lap start is never the lap's event");
});

test("production geometry carries finite metre coordinates and rejects malformed payloads", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx);
  const geometry = JSON.parse(readFileSync("assets/telemetry/silverstone.json","utf8"));
  assert.equal(R.validGeometry(geometry),true);
  assert.equal(R.validGeometry({...geometry,units:"source units"}),false);
  assert.equal(R.validGeometry({...geometry,bounds:null}),false);
  assert.equal(R.validGeometry({...geometry,anchors:[0,.7,.3,1]}),false);
  assert.equal(R.validGeometry({...geometry,width:[null]}),false);
});

test("replay gauges reject future and stale telemetry while retaining recorded zero inputs", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx), start = Date.parse("2023-07-08T15:14:00Z");
  const lane = {lap:{dateStart:new Date(start).toISOString(),lapDuration:10},nativeCar:[{date:start+1000,gear:4,throttle:0,brake:0},{date:start+5000,gear:5,throttle:100,brake:1}]};
  assert.equal(R.sampleLaneAt(lane,.5),null);
  assert.equal(R.sampleLaneAt(lane,2).throttle,0);
  assert.equal(R.sampleLaneAt(lane,3),null);
  assert.equal(R.sampleLaneAt(lane,5).gear,5);
});

test("replay trails are bounded past history, preserve gaps and reset on rewind", () => {
  const R = vm.runInContext("DataTelemetryReplay", ctx), lane = {lap:{lapDuration:10}};
  const path = R.trailAt(lane,8,3,t=>t>6&&t<7?null:[t,t]);
  assert.equal(path[0][0],5);
  assert.equal(path.at(-1)[0],8);
  assert.ok(path.includes(null));
  assert.ok(path.length<=65);
  assert.equal(R.trailAt(lane,2,8,t=>[t,t])[0][0],0);
  assert.equal(R.trailAt(lane,20,3,t=>[t,t]).at(-1)[0],10);
  assert.equal(R.trailAt(lane,0,3,t=>[t,t]).length,0);
  assert.equal(R.trailAt(lane,8,0,t=>[t,t]).length,0);
});

test("#7313 R6: lap context resolution pings replay redraw while paused", async () => {
  let redraws = 0;
  let resolveContext;
  const lane = {
    contextPromise: new Promise((r) => { resolveContext = r; }),
    _replayRedraw: () => { redraws++; },
  };
  lane.contextPromise.then((context) => {
    lane.context = context;
    lane._replayRedraw?.();
  });
  resolveContext({
    summary: { tyre: { compound: "SOFT" } },
    sources: { weather: { rows: [] }, raceControl: { rows: [] } },
  });
  await lane.contextPromise;
  assert.equal(redraws, 1, "contextPromise resolution must notify replay while paused");
  assert.equal(lane.context.summary.tyre.compound, "SOFT");
});

test("#7313 R7: paintFrame skips chart compositing and gauges while Track Replay is visible", () => {
  let chartPaints = 0;
  const renderer = { paintFrame() { chartPaints++; } };
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({ el: () => ({ appendChild() {} }) }, renderer);
  const view = {
    replay: { element: { hidden: false }, draw() {} },
    primary: { car: [{ t: 0, speed: 200, gear: 5, throttle: 50, brake: 0, rpm: 9000, date: 0 }], cum: { t: [0, 10], d: [0, 1000] } },
    compare: null,
    laps: [],
    laneCols: [1],
    cursorT: 1,
    tMax: 10,
    rate: 1,
    rateButtons: [],
    rpmMax: 10000,
    g: {
      speed: [{ textContent: "" }],
      gear: [{ textContent: "" }],
      thr: [{ style: {} }],
      brk: [{ style: {} }],
      rpm: [{ style: {} }],
    },
    hasDrs: false,
  };
  player.paintFrame(view);
  assert.equal(chartPaints, 0, "visible replay must not paint hidden chart canvases every rAF");
  view.replay.element.hidden = true;
  player.paintFrame(view);
  assert.equal(chartPaints, 1, "returning to Charts must repaint once");
});

test("#7313 R8: replay draw caches theme styles and skips trail rebuild when t is unchanged", () => {
  let gcsCalls = 0;
  const prevDoc = ctx.document;
  const prevGcs = ctx.getComputedStyle;
  ctx.Path2D = ctx.Path2D || class Path2D { constructor(d) { this.d = d; } moveTo() {} lineTo() {} closePath() {} stroke() {} fill() {} addPath() {} setLineDash() {} };
  ctx.AbortController = ctx.AbortController || class AbortController { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } };
  ctx.performance = ctx.performance || { now: () => 0 };
  ctx.window = ctx.window || { devicePixelRatio: 1, innerWidth: 400, innerHeight: 400 };
  const dom = makeDom();
  ctx.document = dom.document;
  ctx.getComputedStyle = () => { gcsCalls++; return { getPropertyValue: () => "", color: "#eee" }; };
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    if (tag === "select") {
      node.options = [];
      const baseAppend = node.appendChild.bind(node);
      node.appendChild = (child) => { node.options.push(child); return baseAppend(child); };
    }
    return node;
  };
  ctx.el = el;
  const start = Date.parse("2023-07-08T15:14:00Z");
  const lane = {
    d: { num: 1 },
    lap: { dateStart: new Date(start).toISOString(), lapDuration: 10 },
    nativeCar: [],
    loc: Array.from({ length: 5 }, (_, i) => ({ x: i * 10, y: i, date: start + i * 1000 })),
    car: [{ t: 0, speed: 1 }],
  };
  ctx.view = { playing: false, cursorT: 3, tMax: 10, rate: 1, primary: lane, laps: [lane], laneCols: [1], hasDrs: false };
  const replay = vm.runInContext(
    "DataTelemetryReplay.create(view, { el, cssColor: () => '#f00' }, { pauseAnim() {}, paintFrame() {} })",
    ctx
  );
  dom.document.body.appendChild(replay.element);
  const canvas = replay.element.querySelector("canvas");
  Object.defineProperty(canvas, "clientWidth", { get: () => 320 });
  Object.defineProperty(canvas, "clientHeight", { get: () => 320 });
  canvas.getContext = () => new Proxy({ canvas }, { get: () => () => {} });
  replay.resize();
  const afterResize = gcsCalls;
  replay.draw(false);
  replay.draw(false);
  assert.equal(gcsCalls, afterResize, "unchanged frame must not call getComputedStyle again");
  replay.draw(true);
  assert.equal(gcsCalls, afterResize, "force redraw still reuses cached theme until resize");
  ctx.document = prevDoc;
  ctx.getComputedStyle = prevGcs;
});

// Ready CI on 31e67b0e: showReplay(false) painted before buildBases, mapPoint
// read a null mapT, and the popup stopped with an empty #dh-telem-summary and
// no attached replay (telemetry-compare, telemetry-fit).
test("a mapped lap finishes the popup before the first chart paint", async () => {
  const saved = {
    document: ctx.document, window: ctx.window, F1API: ctx.F1API, Path2D: ctx.Path2D,
    AbortController: ctx.AbortController, fetch: ctx.fetch, performance: ctx.performance,
    getComputedStyle: ctx.getComputedStyle, ResizeObserver: ctx.ResizeObserver,
    requestAnimationFrame: ctx.requestAnimationFrame, cancelAnimationFrame: ctx.cancelAnimationFrame,
  };
  const dom = makeDom();
  let reads = 0;
  const orig = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag) => {
    const node = orig(tag);
    if (tag === "canvas") node.getContext = () => { reads += 1; return new Proxy({ canvas: node }, { get: (t, k) => (k in t ? t[k] : () => {}) }); };
    if (tag === "select") {
      node.options = [];
      const append = node.appendChild.bind(node);
      node.appendChild = (child) => { node.options.push(child); return append(child); };
    }
    return node;
  };
  dom.document.createTextNode = (text) => ({ nodeType: 3, textContent: String(text ?? ""), children: [] });
  ctx.document = dom.document;
  ctx.window = { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 };
  ctx.Path2D = ctx.Path2D || class Path2D { moveTo() {} lineTo() {} closePath() {} addPath() {} };
  ctx.AbortController = ctx.AbortController || class { constructor() { this.signal = {}; } abort() {} };
  ctx.fetch = () => new Promise(() => {});
  ctx.performance = ctx.performance || { now: () => 0 };
  ctx.getComputedStyle = () => ({ getPropertyValue: () => "", color: "#eee" });
  ctx.ResizeObserver = class { observe() {} disconnect() {} };
  ctx.requestAnimationFrame = () => 1;
  ctx.cancelAnimationFrame = () => {};
  ctx.F1API = { request: () => new Promise(() => {}) };
  try {
    const dur = 75, t0 = 1e12, loc = [], car = [];
    for (let i = 0; i * 0.27 <= dur; i++) {
      const t = i * 0.27, a = (t / dur) * 2 * Math.PI;
      loc.push({ x: 3000 + 1600 * Math.cos(a), y: 4000 + 1400 * Math.sin(a), date: t0 + t * 1000 });
    }
    for (let i = 0; i * 0.1 <= dur; i++) {
      const t = i * 0.1;
      car.push({ t, date: t0 + t * 1000, speed: 200, throttle: 80, brake: 0, gear: 6, rpm: 11000, drs: 8 });
    }
    const lane = {
      d: { num: 1, code: "NOR", name: "Lando Norris", color: "FF8000" }, sessionKey: 9999,
      lap: { lapNumber: 44, lapDuration: dur, s1: 22, s2: 30, s3: 23, dateStart: new Date(t0).toISOString() },
      car, loc,
    };
    const detail = ctx.Dom.el("div", "dh-tpopup-body");
    detail._rect = { width: 800, height: 360, left: 0, top: 0, right: 800, bottom: 360 };
    dom.document.body.appendChild(detail);
    const header = ctx.Dom.el("div", "dh-tpopup-hdr");
    header.appendChild(ctx.Dom.el("span", "", "title"));
    ctx.__detail = detail;
    ctx.__header = header;
    ctx.__lane = lane;
    vm.runInContext(`
      DataTelemetryView.create({
        el: Dom.el, cssColor: () => "#f80", textColorOn: () => "#111", COMPOUND: {}, findTeam: () => null,
      }, { stop() {}, setView() {} }).buildTelemetryView(__detail, [__lane], __header, null);
    `, ctx);
    const nodes = [];
    function walk(node) {
      if (!node || node.nodeType === 3) return;
      nodes.push(node);
      for (const child of node.children || []) walk(child);
    }
    walk(detail); walk(header);
    const summary = nodes.find((n) => n.id === "dh-telem-summary");
    const replay = nodes.find((n) => n.getAttribute && n.getAttribute("data-telemetry-replay") != null);
    assert.equal(summary.textContent.slice(0, 32), "Selected drivers: NOR (primary t");
    assert.equal(replay.isConnected, true);
    const charts = nodes.find((n) => n.textContent === "Charts");
    const track = nodes.find((n) => n.textContent === "Track Replay");
    const afterBuild = reads;
    track.click();
    assert.equal(replay.hidden, false);
    assert.equal(reads, afterBuild);
    charts.click();
    assert.equal(replay.hidden, true);
    assert.equal(reads > afterBuild, true);
    // Let the lap-context fetch attach to the hanging request before restore.
    await Promise.resolve();
    await Promise.resolve();
  } finally {
    delete ctx.__detail; delete ctx.__header; delete ctx.__lane;
    Object.assign(ctx, saved);
  }
});

test("the dot parks at a fix, not NaN, past the last car sample (#7315)", () => {
  const p = driver(90);
  p.car = p.car.filter((s) => s.t <= 80);                 // car data ends at 80 s, GPS runs to 90 s
  const tel = { loc: p.loc, car: p.car, cum: M.cumDist(p.car, 90) };   // as buildTelemetryView: lapDuration 90
  assert.equal(tel.cum.endCovered, false);
  const view = { primary: tel, tMax: 90, compare: null };
  const q = M.locAt(view, tel, 85);
  assert.ok(q && Number.isFinite(q.x) && Number.isFinite(q.y), `locAt(85) = ${JSON.stringify(q)}`);
});

test("#7712: a rejecting lane.contextPromise is handled in telemetry-replay", () => {
  const src = readFileSync(new URL("../../js/data/telemetry-replay.js", import.meta.url), "utf8");
  assert.match(src, /lane\.contextPromise\?\.then\([^\n]*\}, \(\) => \{\}\)/, "the then() carries a rejection handler");
});

// #7932 member 2: one bisection (bracket) and one lap-instant rule; a lap with no dateStart is NaN, not a throw.
test("DataTelemetryModel.bracket / lapStartMs / dateAtLapT and replay's lower() on top of them", () => {
  const rows = [[0], [1], [1], [3]];
  const lower = (t) => M.bracket(0, rows.length, (m) => rows[m][0] <= t) - 1;
  assert.deepEqual([-1, 0, 2, 2, 3, 3].map((t, i) => lower([-1, 0, 1, 2, 3, 9][i])), [-1, 0, 2, 2, 3, 3]);
  assert.deepEqual([M.bracket(0, 0, () => true), M.bracket(0, 4, () => true), M.bracket(0, 4, () => false)], [0, 4, 0]);
  const lap = { dateStart: "2026-07-05T14:00:00Z", lapDuration: 90 };
  const t0 = Date.parse(lap.dateStart);
  assert.deepEqual([M.lapStartMs(lap), M.dateAtLapT(lap, 30), M.dateAtLapT(lap, 120), M.dateAtLapT({ dateStart: lap.dateStart }, 120)],
    [t0, t0 + 30000, t0 + 90000, t0 + 120000]);
  assert.deepEqual([M.lapStartMs(undefined), M.dateAtLapT({}, 5), M.lapStartMs({ dateStart: null })].map(Number.isNaN), [true, true, true]);
});

// ---- #10392 T4/T6: per-frame paint cost ----
// T4: Track View hides the chart and delta canvases (css/data.css
// [data-track-focus] .dh-telem-main > :not(.dh-transport)), so paintFrame must
// not repaint them every frame there; the toggle back repaints them once.
// T6: locAt's dA/dB distances depend only on the GPS segment, and lane 0 is
// located once per frame instead of once for the onboard view and again for its dot.
// a circular lap: GPS every 0.27 s, car samples every 0.1 s
function lap10392(dur = 80, r = 1600, speedKmh = 200) {
  const t0 = 1e12, loc = [], car = [];
  for (let i = 0; i * 0.27 <= dur; i++) {
    const t = i * 0.27, a = (t / dur) * 2 * Math.PI;
    loc.push({ x: 3000 + r * Math.cos(a), y: 4000 + r * Math.sin(a), date: t0 + t * 1000 });
  }
  for (let i = 0; i * 0.1 <= dur; i++) car.push({ t: i * 0.1, date: t0 + i * 100, speed: speedKmh });
  return { d: { code: "DRV" }, loc, car, cum: M.cumDist(car) };
}

// a canvas whose 2D context counts every call by name
function canvas10392() {
  const calls = {};
  const g = new Proxy({}, { get: (_, key) => () => { calls[key] = (calls[key] || 0) + 1; } });
  return { calls, getContext: () => g };
}

function view10392(renderer, laps, extra = {}) {
  const chart = canvas10392(), delta = canvas10392(), map = canvas10392(), inert = canvas10392();
  const view = {
    primary: laps[0], compare: laps[1] || null, laps, laneCols: laps.map(() => [1, 1, 1]),
    cursorT: 8, visible: { speed: true }, visibleC: { speed: true }, tMax: 80, speedMax: 300, rpmMax: 12000,
    ratio: 1, cw: 320, ch: 200, dw: 320, dh: 60, mw: 320, mh: 320,
    chart, delta: laps[1] ? delta : null, map,
    chartBase: inert, deltaBase: inert, mapBase: inert, ...extra
  };
  renderer.buildBases(view);
  return view;
}
const painted10392 = (c) => Object.keys(c.calls).length > 0;
const reset10392 = (...cs) => cs.forEach((c) => { for (const k of Object.keys(c.calls)) delete c.calls[k]; });

test("Track View skips the hidden chart and delta paints but keeps the map", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "lane" });
  const view = view10392(renderer, [lap10392(80), lap10392(82)]);
  reset10392(view.chart, view.delta, view.map);
  renderer.paintFrame(view);
  assert.deepEqual([painted10392(view.chart), painted10392(view.delta), painted10392(view.map)], [true, true, true],
    "the charts layout paints all three");
  reset10392(view.chart, view.delta, view.map);
  view.trackOnly = true;
  for (let i = 0; i < 5; i++) { view.cursorT = 8 + i * 0.1; renderer.paintFrame(view); }
  assert.deepEqual([painted10392(view.chart), painted10392(view.delta), painted10392(view.map)], [false, false, true],
    "Track View hides chart and delta under .dh-telem-main: only the map paints");
});

test("toggling back from Track View repaints the chart once", () => {
  const paints = [];
  const renderer = { paintFrame: (v) => paints.push(v.trackOnly) };
  const player = vm.runInContext("DataTelemetryPlayer", ctx).create({}, renderer);
  const view = { laps: [], cursorT: 0, trackOnly: false, toggleTrack() { view.trackOnly = !view.trackOnly; } };
  player.toggleTrack(view);
  assert.deepEqual(paints, [], "entering Track View needs no chart paint");
  player.toggleTrack(view);
  assert.deepEqual(paints, [false], "the way back paints once, with the charts visible");
});

test("one map frame locates lane 0 once at the cursor", () => {
  // Wrap the model's locAt in a fresh context so the renderer binds the counter.
  // (The model's top-level const would shadow a global property, so it stays in `ctx`.)
  const counted = vm.createContext({});
  seedLog(counted);
  seedDom(counted);
  loadJs(counted, "js/core/mat4.js");
  loadJs(counted, "js/ui/track-maps.js");
  const real = M;
  const calls = [];
  counted.DataTelemetryModel = { ...real, locAt: (view, tel, t) => { calls.push([tel, t]); return real.locAt(view, tel, t); } };
  loadJs(counted, "js/data/telemetry-render.js");
  const renderer = vm.runInContext("DataTelemetryRender", counted).create({ cssColor: () => "lane" });
  for (const onboard of [false, true]) {
    const laps = [lap10392(80), lap10392(82), lap10392(84)];
    const view = view10392(renderer, laps, { onboard, cursorT: 12.3 });
    calls.length = 0;
    renderer.paintFrame(view);
    const lane0AtCursor = calls.filter(([tel, t]) => tel === laps[0] && t === 12.3).length;
    assert.equal(lane0AtCursor, 1, `lane 0 located once per frame (onboard ${onboard})`);
    for (const lane of laps.slice(1))
      assert.equal(calls.filter(([tel, t]) => tel === lane && t === 12.3).length, 1, "each other lane once");
  }
});

test("a second locAt in the same GPS segment does no dA/dB search", () => {
  // dA/dB come from two tAtDate binary searches over the car samples' .date;
  // dateAtT (the cursor's own date) reads .date only to interpolate its bracketing pair.
  const tel = lap10392(80);
  let dateReads = 0;
  tel.car = tel.car.map((s) => new Proxy(s, { get: (o, k) => { if (k === "date") dateReads++; return o[k]; } }));
  const view = { primary: tel, tMax: 80 };
  // 10.81 s and 10.85 s sit between the same two GPS fixes (10.80 and 11.07 s)
  const first = M.locAt(view, tel, 10.81);
  const missReads = dateReads;
  dateReads = 0;
  const second = M.locAt(view, tel, 10.85);
  assert.ok(missReads > 10, `a new segment searches the car samples for dA and dB (${missReads} reads)`);
  assert.equal(dateReads, 3, "the same segment: dateAtT's interpolation only (3 .date reads), no dA/dB search");
  // the cached result matches an uncached lane exactly
  for (const [t, got] of [[10.81, first], [10.85, second]]) {
    const fresh = lap10392(80);
    const want = M.locAt({ primary: fresh, tMax: 80 }, fresh, t);
    assert.deepEqual([got.x, got.y], [want.x, want.y], `position at ${t}s`);
  }
  dateReads = 0;
  M.locAt(view, tel, 20);
  assert.ok(dateReads > 10, "moving to another segment recomputes dA and dB");
});

// #10710 T9: the onboard view drew the map-resolution base under scale(2.6), a 2.6x upsample. It now draws a base
// rendered at the onboard density (bounded), built once per base and freed when the view leaves onboard.
test("the onboard map draws a base rendered at the onboard zoom, not the upsampled map base (#10710 T9)", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "lane" });
  const p = driver(80);
  const inert = new Proxy({}, { get: () => () => {} });
  const made = [], drawn = [];
  const canvasDoc = { createElement: () => { const c = { width: 0, height: 0, transform: null,
    getContext: () => new Proxy({}, { get: (_, k) => k === "setTransform" ? (a) => { c.transform = a; } : () => {} }) }; made.push(c); return c; } };
  const mapCtx = new Proxy({}, { get: (_, k) => k === "drawImage" ? (img) => drawn.push(img) : () => {} });
  const mapBase = { width: 640, height: 640, ownerDocument: canvasDoc, getContext: () => inert };
  const view = {
    primary: p, compare: null, laps: [p], laneCols: [[1, 1, 1]], onboard: true, cursorT: 3,
    visible: {}, visibleC: {}, tMax: 80, speedMax: 1, rpmMax: 1, ratio: 2, mapRatio: 2,
    cw: 320, ch: 200, mw: 320, mh: 320,
    chart: { getContext: () => inert }, map: { getContext: () => mapCtx },
    chartBase: { getContext: () => inert }, mapBase
  };
  renderer.buildBases(view);
  renderer.paintFrame(view);
  assert.equal(made.length, 1, "one onboard base");
  const hi = made[0];
  assert.deepEqual([hi.width, hi.height, hi.transform], [Math.round(320 * 2 * 2.6), Math.round(320 * 2 * 2.6), 2 * 2.6],
    "the base matches the onboard scale: map ratio x zoom");
  assert.equal(drawn[0], hi, "the zoomed view draws it, not the map-res base");
  renderer.paintFrame(view);
  assert.equal(made.length, 1, "reused across frames");
  view.onboard = false; drawn.length = 0;
  renderer.paintFrame(view);
  assert.equal(drawn[0], mapBase, "the full map draws the map-res base");
  assert.equal(view.mapBaseOnboard, null, "and frees the zoomed one");
  view.onboard = true;
  renderer.paintFrame(view);
  renderer.buildBases(view);
  assert.equal(view.mapBaseOnboard, null, "a base rebuild drops it");
  // The pixel budget bounds the zoomed base, and a map already past it keeps the plain base.
  const count = made.length;
  Object.assign(view, { mw: 900, mh: 700 });
  renderer.buildBases(view);
  renderer.paintFrame(view);
  const big = made.at(-1);
  assert.equal(made.length, count + 1);
  assert.ok(big.width * big.height <= 8_000_000 * 1.001 && big.transform < 2 * 2.6, "bounded: " + big.width + "x" + big.height);
  Object.assign(view, { mw: 2000, mh: 1500 });
  renderer.buildBases(view); drawn.length = 0;
  renderer.paintFrame(view);
  assert.deepEqual([made.length, drawn[0]], [count + 1, mapBase], "no budget left above the map ratio: the plain base");
});

// #12553 V2: a GPS gap left paintMap with no pose for a frame, which drew the unzoomed map and freed the onboard
// bitmap; the next frame allocated and rendered a fresh one (up to 8M px). The last measured pose now holds.
test("an onboard view played across a GPS gap keeps one zoomed bitmap and its heading-up pose (#12553 V2)", () => {
  const renderer = vm.runInContext("DataTelemetryRender", ctx).create({ cssColor: () => "lane" });
  const p = driver(80);
  p.loc = p.loc.filter((_, i) => i <= 20 || i >= 40);
  const inert = new Proxy({}, { get: () => () => {} });
  let canvases = 0, rotates = 0;
  const drawn = [];
  const canvasDoc = { createElement: (tag) => { if (tag === "canvas") canvases++; return { width: 0, height: 0, getContext: () => inert }; } };
  const mapCtx = new Proxy({}, { get: (_, k) => k === "drawImage" ? (img) => drawn.push(img) : k === "rotate" ? () => { rotates++; } : () => {} });
  const mapBase = { ownerDocument: canvasDoc, getContext: () => inert };
  const view = {
    primary: p, compare: null, laps: [p], laneCols: [[1, 1, 1]], onboard: true, cursorT: 3,
    visible: {}, visibleC: {}, tMax: 80, speedMax: 1, rpmMax: 1, ratio: 2, mapRatio: 2,
    cw: 320, ch: 200, mw: 320, mh: 320,
    chart: { getContext: () => inert }, map: { getContext: () => mapCtx },
    chartBase: { getContext: () => inert }, mapBase
  };
  renderer.buildBases(view);
  let gapFrames = 0, lastPose = -Infinity;
  for (let i = 0; i <= 110; i++) {
    const t = 3 + i * 0.1;
    view.cursorT = t; drawn.length = 0; rotates = 0;
    const gap = M.locAt(view, p, t) === null || M.locAt(view, p, Math.min(80, t + 0.6)) === null;
    if (gap) gapFrames++; else lastPose = t;
    renderer.paintFrame(view);
    const zoomed = !gap || t - lastPose <= 2;
    assert.deepEqual([drawn[0] !== mapBase, rotates], [zoomed, zoomed ? 1 : 0],
      `t=${t.toFixed(1)}: ${zoomed ? "the held heading-up zoom" : "a long outage shows the full map"}`);
  }
  assert.ok(gapFrames > 30, `the walk crosses the ~5 s gap (${gapFrames} gap frames)`);
  assert.equal(canvases, 1, "one onboard bitmap across the gap");
  view.cursorT = 40; renderer.paintFrame(view);
  view.cursorT = 8; drawn.length = 0; renderer.paintFrame(view);
  assert.equal(drawn[0], mapBase, "a backward seek into the gap shows the full map, not a stale pose");
  assert.equal(canvases, 1, "still the same bitmap");
  view.onboard = false;
  renderer.paintFrame(view);
  assert.deepEqual([view.mapBaseOnboard, view.onboardPose], [null, null], "leaving onboard frees the bitmap and the pose");
});

// #12553 V3: one frame locates the primary at T and at T+0.5 (heading), usually in the next GPS segment, so a
// one-pair cache missed on every call and redid tAtDate x2 + distAtT x2.
test("locAt's segment cache holds both the cursor's and the heading's segment (#12553 V3)", () => {
  const tel = lap10392(80);
  let distCalls = 0;   // distAtT reads cum.endCovered once per call
  tel.cum = new Proxy(tel.cum, { get: (o, k) => { if (k === "endCovered") distCalls++; return o[k]; } });
  const view = { primary: tel, tMax: 80 };
  const perPair = [];
  // T in (10.80, 11.07) and T+0.5 in (11.07, 11.34): two segments, the same two each pair
  for (const T of [10.81, 10.82, 10.83, 10.835]) {
    distCalls = 0;
    M.locAt(view, tel, T); M.locAt(view, tel, T + 0.5);
    perPair.push(distCalls);
  }
  assert.deepEqual(perPair, [6, 2, 2, 2], "two misses on the first pair, then only the cursor's own distAtT per call");
  for (const t of [10.835, 11.335]) {
    const fresh = lap10392(80), got = M.locAt(view, tel, t), want = M.locAt({ primary: fresh, tMax: 80 }, fresh, t);
    assert.deepEqual([got.x, got.y], [want.x, want.y], `cached position at ${t}s matches an uncached lane`);
  }
});

test("Telemetry Detective aligns each frozen lane once across repeated readAt and series calls (#11225 H8)", () => {
  let builds = 0;
  const spy = { ...M, cumDist: (car) => { builds++; return M.cumDist(car); } };
  const src = readFileSync("learn/telemetry/model.js", "utf8");
  const wrapped = vm.runInContext("(function (DataTelemetryModel) {\n" + src + "\nreturn TelemetryLesson;\n})",
    ctx, { filename: absSrc("learn/telemetry/model.js") });
  const spied = wrapped(spy);
  const { lanes, from, to } = spied.fixture;
  builds = 0;   // fixtureLane's own cumDist calls at load are not alignment
  const first = spied.readAt(lanes, 30);
  assert.equal(builds, 2, "the first read aligns both lanes");
  for (let i = 0; i < 20; i++) spied.readAt(lanes, i * 4, i % 2 ? "time" : "distance");
  spied.series(lanes, from, to);
  spied.analyze(lanes, from, to);
  assert.equal(builds, 2, "repeat reads reuse each lane's aligned prefix");
  assert.deepEqual(spied.readAt(lanes, 30), first, "the memoised read matches the first");
  const loose = { car: lanes[1].car.map(row => ({ ...row })) };
  spied.readAt([lanes[0], loose], 30);
  spied.readAt([lanes[0], loose], 30);
  assert.equal(builds, 4, "an unfrozen lane is re-aligned on every call, so edits in place never read stale");
});

test("the primary lane's stints load when tray[0] has no car data (#13139 m1)", async () => {
  const dom = makeDom();
  const timers = [];
  const makeElement = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const node = makeElement(tag);
    if (tag === "canvas") { node.getContext = () => new Proxy({}, { get: (t, k) => t[k] || (() => {}) }); node._rect = { left: 0, top: 0, width: 330, height: 100 }; }
    if (tag === "dialog") { node.showModal = () => { node.open = true; }; node.close = () => { node.open = false; }; }
    return node;
  };
  dom.document.createTextNode = (text) => { const node = makeElement("text"); node.nodeType = 3; node.textContent = text; return node; };
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  // tray[0] is the driver with no lap telemetry; the view promotes tray[1] to primary.
  const drivers = [{ num: 2, name: "Missing Driver", code: "MIS", color: "00ff00" }, { num: 1, name: "Primary Driver", code: "PRI", color: "ff0000" }];
  const trace = driver(80);
  const stintCalls = [];
  const context = vm.createContext({
    document: dom.document,
    window: { innerHeight: 800, innerWidth: 600, devicePixelRatio: 1 },
    setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
    requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
    F1API: {
      placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "),
      sessionDrivers: async () => drivers,
      fastestLap: async () => ({ dateStart: new Date(1e12).toISOString(), lapDuration: 80, lapNumber: 3, s1: 25, s2: 25, s3: 30 }),
      carData: async (_s, num) => num === 2 ? [] : trace.car,
      locationData: async (_s, num) => num === 2 ? [] : trace.loc,
      stints: async (_s, num) => { stintCalls.push(num); return [{ num, stint: 1, compound: "SOFT", lapStart: 1, lapEnd: 20 }]; },
      pits: async () => []
    }
  });
  seedDom(context);
  for (const file of [
    "js/core/mat4.js", "js/ui/track-maps.js", "js/data/tab-utils.js", "js/data/telemetry-model.js", "js/data/telemetry-render.js",
    "js/data/telemetry-player.js", "js/data/telemetry-context.js", "js/data/telemetry-replay.js", "js/data/telemetry-view.js", "js/data/telemetry.js"
  ]) vm.runInContext(readFileSync(file, "utf8"), context, { filename: absSrc(file) });
  const api = vm.runInContext("DataTelemetry", context).create({
    el, clear: (node) => node.replaceChildren(), emptyMsg: (text) => el("div", "dh-empty", text),
    spinner: () => el("div", "dh-spinner"), sel: { sessionKey: 7, meta: { sessionKey: 7, meetingKey: 1, name: "Race", type: "Race" } },
    ensureSession: async () => {}, buildPicker: () => el("div"), invalidateOther() {},
    findTeam: () => null, cssColor: (color) => JSON.stringify(color), textColorOn: () => "white", COMPOUND: {}, NO_TELEM_MSG: "No data"
  });
  const body = await api.loadTelemetry();
  dom.byId("datahub").appendChild(body);
  body.querySelectorAll(".dh-dchip").forEach((chip) => chip.click());
  body.querySelector(".dh-livebtn").click();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  while (timers.length) timers.shift()();

  const popup = dom.document.querySelector(".dh-tpopup");
  assert.ok(popup && popup.open);
  assert.deepEqual(stintCalls, [2, 1], "tray[0] fetches its extras, then the promoted primary (tray[1]) fetches its own");
  const heads = popup.querySelectorAll(".dh-section").filter((h) => h.textContent === "TYRE STINTS");
  assert.equal(heads.length, 1, "the primary's stint panel is drawn");
  const rows = heads[0].parentNode.querySelectorAll(".dh-name").map((n) => n.textContent);
  assert.deepEqual(rows, ["Laps 1–20"], "the primary's stints are non-empty");
  api.closeTelemPopup();
});
