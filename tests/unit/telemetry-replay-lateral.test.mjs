// #13430 Track Replay lateral line: the road is a registered circuit centreline (or a pooled
// estimate), and each driver's measured GPS keeps its offset across that road.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const GEOMETRY = JSON.parse(readFileSync("assets/telemetry/silverstone.json", "utf8"));
const START = Date.parse("2023-07-08T15:14:00Z");

function harness(fetch) {
  const dom = makeDom();
  const ctx = vm.createContext({
    document: dom.document, Date, Math, Number, Promise, Map, Set, Error, JSON, Array, Object, String,
    window: { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 },
    performance: { now: () => 0 },
    setTimeout: () => 0, clearTimeout() {},
    AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } },
    Path2D: class {
      constructor() { this.pts = []; }
      moveTo(x, y) { this.pts.push([x, y]); }
      lineTo(x, y) { this.pts.push([x, y]); }
      closePath() {}
      addPath() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "", color: "#eee" }),
    DataTabUtils: { canvasRatio: () => 1 },
    Dom: { paintPressed() {} },
    fetch: fetch || (() => Promise.reject(new Error("no geometry"))),
  });
  for (const file of ["js/core/mat4.js", "js/data/telemetry-model.js", "js/data/telemetry-replay.js"]) {
    vm.runInContext(readFileSync(file, "utf8"), ctx, { filename: absSrc(file) });
  }
  ctx.el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    if (tag === "select") {
      node.options = [];
      const append = node.appendChild.bind(node);
      node.appendChild = (child) => { node.options.push(child); return append(child); };
    }
    if (tag === "canvas") {
      Object.defineProperty(node, "clientWidth", { get: () => 320 });
      Object.defineProperty(node, "clientHeight", { get: () => 320 });
      node._rect = { left: 0, top: 0, right: 320, bottom: 320, width: 320, height: 320 };
      node.setPointerCapture = () => {}; node.releasePointerCapture = () => {}; node.hasPointerCapture = () => false;
    }
    return node;
  };
  return { dom, ctx, replay: vm.runInContext("DataTelemetryReplay", ctx) };
}

function distToPath(pts, p) {
  let best = Infinity;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

// Irregular closed loop, metres. A circle would let a constant offset hide inside the scale.
function loop() {
  const knots = [[0, 0], [900, 40], [1700, 120], [2400, 800], [2200, 1600], [1100, 2000], [150, 1700], [-450, 800], [-180, 180]];
  const pts = [];
  for (let i = 0; i < knots.length; i++) {
    const a = knots[i], b = knots[(i + 1) % knots.length];
    for (let s = 0; s < 14; s++) {
      const t = s / 14;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return pts;
}

function normals(pts) {
  const n = pts.length;
  return pts.map((_, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  });
}

const ROT = 0.45, SCALE = 10, TX = 1200, TY = -800;
function toFeed(p) {
  const c = Math.cos(ROT), s = Math.sin(ROT);
  return [SCALE * (c * p[0] - s * p[1]) + TX, SCALE * (s * p[0] + c * p[1]) + TY];
}

function dated(points, duration = 90) {
  const n = points.length;
  return points.map((p, i) => ({ x: p[0], y: p[1], date: START + (i / n) * duration * 1000 }));
}

// Opposite bumps (inside one corner, outside another). A one-sided offset is partly a
// scale change on a big loop; a sign change is not, so the fit has to leave it in place.
function bumped(centre, metres = 8) {
  const nrm = normals(centre);
  return centre.map((p, i) => {
    const f = i / centre.length;
    const sign = f > 0.2 && f < 0.28 ? -1 : f > 0.55 && f < 0.63 ? 1 : 0;
    return [p[0] + nrm[i][0] * sign * metres, p[1] + nrm[i][1] * sign * metres];
  });
}
function idxAt(pts, frac) {
  const i = pts.findIndex((_, k) => k / pts.length > frac);
  return i < 0 ? pts.length - 1 : i;
}

function lane(num, loc, extra = {}) {
  return {
    d: { num, name: "Driver " + num, code: "D" + num },
    lap: { dateStart: new Date(START).toISOString(), lapDuration: 90, s1: 30, s2: 30, s3: 30 },
    loc, car: [{ t: 0, date: START, speed: 200 }], ...extra,
  };
}

// Calls recorded on the 2D context. The marker's translate (map units) is the last translate before the first arc.
function recorder() {
  const seq = [];
  const store = {};
  const ctx = new Proxy(store, {
    get: (_, k) => (k in store ? store[k] : (...args) => { seq.push([k, args]); }),
    set: (_, k, v) => { store[k] = v; seq.push(["set", k, v]); return true; },
  });
  return { ctx, seq };
}

function markerAt(seq) {
  const arc = seq.findIndex(([k]) => k === "arc");
  for (let i = arc - 1; i >= 0; i--) if (seq[i][0] === "translate") return seq[i][1];
  return null;
}

function dashedPath(seq) {
  let dashing = false, found = null;
  for (const [k, args] of seq) {
    if (k === "setLineDash") dashing = !!(args[0] && args[0].length);
    else if (k === "stroke" && dashing && args[0]?.pts?.length) { found = args[0].pts; break; }
  }
  return found;
}

function openReplay(h, laps, track) {
  h.ctx.view = {
    playing: false, cursorT: 40, tMax: 90, rate: 1, primary: laps[0], laps,
    laneCols: laps.map((_, i) => i), hasDrs: false, track: track || null,
  };
  const rec = recorder();
  const replay = vm.runInContext("DataTelemetryReplay.create(view, { el, cssColor: color => String(color) }, { pauseAnim() {}, paintFrame() {} })", h.ctx);
  h.dom.document.body.appendChild(replay.element);
  replay.element.querySelector("canvas").getContext = () => rec.ctx;
  replay.resize();
  return { replay, rec };
}

test("#13430: a similarity fit keeps a local lateral offset and undoes rotation, scale and translation", () => {
  const centre = GEOMETRY.center;
  const shifted = bumped(centre);
  const { replay } = harness();
  const fit = replay.fitRoad(centre, [dated(shifted.map(toFeed))]);
  assert.ok(fit, "Silverstone's centreline registers into the feed frame");
  assert.ok(fit.rms < 20, `registration residual stays well under a corner width (${fit && fit.rms})`);
  const back = (i) => distToPath(centre, fit.toMetres(toFeed(shifted[i])));
  const inside = back(idxAt(centre, 0.24)), outside = back(idxAt(centre, 0.59)), clean = back(idxAt(centre, 0.4));
  assert.ok(inside > 4 && outside > 4, `apex cuts stay off the centreline (${inside}, ${outside})`);
  assert.ok(clean < 1.5, `a sample on the geometric centre stays on it (${clean})`);
  const round = fit.toMetres(fit.toFeed(centre[5]));
  assert.ok(Math.hypot(round[0] - centre[5][0], round[1] - centre[5][1]) < 1e-6, "toFeed and toMetres are inverses");
  const mirrored = dated(shifted.map((p) => { const q = toFeed(p); return [q[0], -q[1]]; }));
  const flip = replay.fitRoad(centre, [mirrored]);
  assert.ok(flip, "a reflected feed still registers");
  const at = idxAt(centre, 0.59);
  const flipped = distToPath(centre, flip.toMetres([mirrored[at].x, mirrored[at].y]));
  assert.ok(flipped > 4, `reflection does not flatten the offset (${flipped})`);
});

test("#13430: the rendered marker and trail sit off the dashed centreline, on the measured GPS", () => {
  const centre = GEOMETRY.center;
  const shifted = bumped(centre);
  const loc = dated(shifted.map(toFeed));
  const at = idxAt(centre, 0.59), cleanAt = idxAt(centre, 0.4);
  const track = {
    id: "silver", name: "SILVER", lengthKm: 5.8, baseHW: 8,
    points: centre.map((p) => [p[0], 0, p[1], 8, 0]),
  };
  const h = harness(), laps = [lane(1, loc)];
  const { replay, rec } = openReplay(h, laps, track);
  const note = [...replay.element.querySelectorAll("p")].find((p) => p.textContent.split("registered").length === 2);
  assert.ok(note, "the caption names the registered centreline");
  function place(index) {
    h.ctx.view.cursorT = (index / loc.length) * 90;
    rec.seq.length = 0;
    replay.draw(true);
    return { car: markerAt(rec.seq), guide: dashedPath(rec.seq), trail: rec.seq.filter(([k]) => k === "lineTo").map(([, a]) => a) };
  }
  const apex = place(at);
  assert.ok(apex.car && apex.guide, "the draw places a marker and a dashed centre");
  const gps = [loc[at].x, loc[at].y];
  assert.ok(Math.hypot(apex.car[0] - gps[0], apex.car[1] - gps[1]) < 1, "the marker is the measured GPS point");
  const lateral = distToPath(apex.guide, apex.car);
  assert.ok(lateral > 40, `the marker is not pinned to the road centre (${lateral} feed units)`);
  assert.ok(apex.trail.some((p) => distToPath(apex.guide, p) > 40), "the trail keeps the same lateral offset");
  const straight = place(cleanAt);
  assert.ok(distToPath(straight.guide, straight.car) < 15, `a centred sample stays on the road centre (${distToPath(straight.guide, straight.car)})`);
  replay.dispose();
});

test("#13430: one feed lap and no centreline draws no dashed centre guide", () => {
  const h = harness();
  const km = 5.3, unit = 10, n = 80;
  const r = km * 1000 * unit / (2 * Math.PI);
  const loc = Array.from({ length: n + 1 }, (_, i) => ({
    x: r * Math.cos(2 * Math.PI * i / n), y: r * Math.sin(2 * Math.PI * i / n), date: START + (i / n) * 90 * 1000,
  }));
  const track = { id: "plain", name: "PLAIN", lengthKm: km, baseHW: 8, points: [[0, 0, 0, 8, 0], [1, 0, 1, 8, 0]] };
  const { replay, rec } = openReplay(h, [lane(1, loc)], track);
  const note = [...replay.element.querySelectorAll("p")].find((p) => p.textContent.split(" Lap clocks").length === 2);
  assert.equal(note.textContent.split(" Lap clocks")[0],
    "Driver path only · no fixed circuit centreline matched, so no centre guide is drawn. Road width from the game's PLAIN circuit (16 m, approximate).");
  assert.equal(rec.seq.some(([k, args]) => k === "setLineDash" && args[0]?.length), false, "no dashed centre over the only driver");
  const lineWidths = rec.seq.filter(([k, name]) => k === "set" && name === "lineWidth").map((row) => row[2]);
  assert.ok(lineWidths.some((v) => Math.abs(v - 160) < 1), "the width ribbon is still drawn");
  replay.dispose();
});

test("#13430: several laps and no centreline pool a road centre between the drivers", () => {
  const centre = loop(), nrm = normals(centre);
  const aside = (sign) => dated(centre.map((p, i) => toFeed([p[0] + nrm[i][0] * sign * 8, p[1] + nrm[i][1] * sign * 8])));
  const a = aside(1), b = aside(-1);
  const { replay } = harness();
  const mean = replay.poolTrace([a, b]);
  assert.ok(mean && mean.length === 128, "two laps produce one pooled centre");
  const da = distToPath(mean, [a[20].x, a[20].y]), db = distToPath(mean, [b[20].x, b[20].y]);
  assert.ok(da > 25 && db > 25, `each driver stays off the pooled centre (${da}, ${db})`);
  const h = harness();
  const opened = openReplay(h, [lane(1, a), lane(4, b)], null);
  const note = [...opened.replay.element.querySelectorAll("p")].find((p) => p.textContent.split("estimated from the loaded laps").length === 2);
  assert.ok(note, "the caption says the centre is estimated from the loaded laps");
  const car = markerAt(opened.rec.seq);
  assert.ok(car && distToPath(mean, car) > 25, `the rendered reference marker is not on the pooled centre (${car && distToPath(mean, car)})`);
  opened.replay.dispose();
});

test("#13430: Silverstone plots measured GPS on the road and keeps the shared line only without it", async () => {
  const center = GEOMETRY.center;
  const shifted = bumped(center);
  const loc = dated(shifted.map(toFeed), 90);
  let release;
  const h = harness(() => new Promise((r) => { release = () => r({ ok: true, json: async () => structuredClone(GEOMETRY) }); }));
  const laps = [lane(1, loc, { circuit: "Silverstone" })];
  const { replay, rec } = openReplay(h, laps, null);
  release();
  await new Promise((r) => setImmediate(r));
  const note = [...replay.element.querySelectorAll("p")].find((p) => p.textContent.split("Measured GPS").length === 2);
  assert.ok(note, "a GPS lap says the cars are measured, not snapped to the racing line");
  h.ctx.view.cursorT = (idxAt(center, 0.59) / loc.length) * 90;
  rec.seq.length = 0;
  replay.draw(true);
  const car = markerAt(rec.seq);
  assert.ok(car, "the Silverstone marker drew");
  const lateral = distToPath(center, car);
  assert.ok(lateral > 4 && lateral < 12, `GPS is plotted in metres off the Silverstone centre, not on it (${lateral})`);
  replay.dispose();

  const straight = Array.from({ length: 40 }, (_, i) => ({ x: i * 80, y: 0, date: START + i * 250 }));
  const speed = Array.from({ length: 22 }, (_, i) => ({ date: START + (i - 1) * 500, speed: 250 }));
  const fallback = harness(() => Promise.resolve({ ok: true, json: async () => structuredClone(GEOMETRY) }));
  const lap = lane(1, straight, { circuit: "Silverstone", nativeCar: speed });
  lap.lap.lapDuration = 10; lap.lap.s1 = 3; lap.lap.s2 = 3; lap.lap.s3 = 4;
  const opened = openReplay(fallback, [lap], null);
  await new Promise((r) => setImmediate(r));
  const old = [...opened.replay.element.querySelectorAll("p")].find((p) => p.textContent.split("Not measured lateral positions").length === 2);
  assert.ok(old, "a trace that is not the circuit stays on the speed-integrated line");
  opened.replay.dispose();
});

test("#13447: a stored trace converts to an undated sample, and alone it fits the road", () => {
  const centre = GEOMETRY.center, { replay } = harness();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(replay.traceSample({ trace: [[10, -20], [30, 40]] })), [{ x: 10, y: -20 }, { x: 30, y: 40 }],
    "x and y only: no time the replay clock could read");
  for (const bad of [null, {}, { trace: null }, { trace: "x" }]) assert.deepEqual(plain(replay.traceSample(bad)), []);
  const trace = centre.map((p) => toFeed(p).map(Math.round));
  const fit = replay.fitRoad(centre, [replay.traceSample({ trace })]);
  assert.ok(fit && Math.abs(fit.scale - SCALE) < 0.1, `the trace registers at the feed scale (${fit && fit.scale})`);
  const back = fit.toMetres(toFeed(centre[40]));
  assert.ok(distToPath(centre, back) < 1.5, "a point on the centre comes back to it");
  assert.ok(replay.fitWithTrace(centre, [], null, { trace }), "laps that do not fit leave the road to the trace");
});

test("#13447: a stored trace never replaces a fit with a worse one or none", () => {
  const centre = GEOMETRY.center, { replay } = harness();
  const laps = [dated(bumped(centre).map(toFeed))], today = replay.fitRoad(centre, laps);
  const good = centre.map((p) => toFeed(p).map(Math.round));
  const next = replay.fitWithTrace(centre, laps, today, { trace: good });
  assert.ok(next && next.rms <= today.rms, "a good trace is pooled in");
  const line = Array.from({ length: 240 }, (_, i) => [i * 200, 0]);
  const short = good.slice(0, 10), holes = good.map(() => [null, NaN]);
  const wide = centre.map((p, i) => toFeed([p[0] + 90 * Math.sin(i / 3), p[1] + 90 * Math.cos(i / 5)]));
  for (const trace of [line, short, holes, [null], undefined, wide]) {
    assert.equal(replay.fitWithTrace(centre, laps, today, { trace }), null, "today's fit stays");
  }
  assert.equal(replay.fitWithTrace(centre, laps, null, { trace: line }), null);
});

test("#13447: a trace that pools into a worse fit, or that the laps do not lie on, is refused", () => {
  const centre = GEOMETRY.center, { replay } = harness(), nrm = normals(centre);
  const weave = (m) => centre.map((p, i) => toFeed([p[0] + nrm[i][0] * m * Math.sin(i / 6), p[1] + nrm[i][1] * m * Math.sin(i / 6)]));
  const clean = [dated(centre.map(toFeed))], today = replay.fitRoad(centre, clean), rough = weave(15);
  const alone = replay.fitRoad(centre, [replay.traceSample({ trace: rough })]), pooled = replay.fitRoad(centre, clean.concat([dated(rough)]));
  assert.ok(alone && pooled && pooled.rms > today.rms, "the rough trace fits alone and worsens the pooled fit");
  assert.equal(replay.fitWithTrace(centre, clean, today, { trace: rough }), null);

  const good = centre.map(toFeed), shifted = good.map(([x, y]) => [x + 300 * SCALE, y]);
  const noisy = [dated(weave(25))], noisyFit = replay.fitRoad(centre, noisy), part = [dated(good.slice(0, 40))];
  assert.ok(replay.fitWithTrace(centre, noisy, noisyFit, { trace: good }), "a cleaner trace of the same road is used");
  assert.equal(replay.fitWithTrace(centre, noisy, noisyFit, { trace: shifted }), null, "a trace 300 m off the laps is not");
  assert.ok(replay.fitWithTrace(centre, part, null, { trace: good }), "a part lap on the trace takes its road");
  assert.equal(replay.fitWithTrace(centre, part, null, { trace: shifted }), null, "a part lap off the trace keeps today's view");
});
