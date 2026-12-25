/* Apex 26 — telemetry channels, lane identities and GPS/distance interpolation. */
const DataTelemetryModel = (function () {
  "use strict";

  const clamp = M4.clamp;                     // shared scalar helper (js/core/mat4.js)

  // Retain actual lap boundaries only when observed samples bracket them.
  // A normal sub-sample offset is interpolable; a >1.5s outage is unknown.
  function clipCar(car, duration) {
    if (!car || !car.length) return [];
    const out = car.filter((row) => row.t >= 0 && row.t <= duration);
    function boundary(t) {
      let i = 0;
      while (i < car.length && car[i].t < t) i++;
      if (!i || i === car.length || car[i].t === t) return null;
      const a = car[i - 1], b = car[i], span = b.t - a.t;
      if (!(span > 0 && span <= 1.5)) return null;
      const f = (t - a.t) / span;
      const row = { ... (f < 0.5 ? a : b), t, date: +a.date + f * (+b.date - +a.date) };
      for (const key of ["speed", "throttle", "brake", "rpm"]) {
        row[key] = typeof a[key] === "number" && isFinite(a[key]) && typeof b[key] === "number" && isFinite(b[key])
          ? a[key] + f * (b[key] - a[key]) : null;
      }
      return row;
    }
    const first = boundary(0), last = boundary(duration);
    if (first) out.unshift(first);
    if (last) out.push(last);
    return out;
  }

  function cumDist(car, duration, maxInterval = Infinity) {
    const t = [], d = [];
    // A later first sample cannot establish distance from the lap start.
    let acc = car.length && car[0].t > 0 ? NaN : 0;
    for (let i = 0; i < car.length; i++) {
      if (i > 0) {
        const dt = car[i].t - car[i - 1].t;
        // An absent speed is unknown travel, never a stationary interval.
        const speed = car[i].speed;
        const previous = car[i - 1].speed;
        const valid = dt <= maxInterval && typeof speed === "number" && isFinite(speed) &&
          typeof previous === "number" && isFinite(previous);
        acc = valid ? acc + speed / 3.6 * dt : NaN;
      }
      t.push(car[i].t); d.push(acc);
    }
    return { t: t, d: d, endCovered: !(duration > 0) || !!(t.length && t[t.length - 1] >= duration) };
  }
  // First index in [lo, hi) whose row fails `before` (rows are sorted so `before` is true then false); hi when none.
  function bracket(lo, hi, before) {
    while (lo < hi) { const m = (lo + hi) >> 1; if (before(m)) lo = m + 1; else hi = m; }
    return lo;
  }
  // A lap's start instant (ms) and the instant `t` s into it, clamped to the lap's length.
  // A lap with no dateStart is NaN in both, never a throw: callers test Number.isFinite (#7932).
  function lapStartMs(lap) { return Date.parse(lap?.dateStart); }
  function dateAtLapT(lap, t) { return lapStartMs(lap) + Math.min(t, lap?.lapDuration || t) * 1000; }
  function interp(xs, ys, x, end = xs.length) {
    if (!end || !isFinite(x)) return NaN;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[end - 1]) return ys[end - 1];
    const lo = bracket(0, end - 1, (m) => xs[m] < x);
    if (xs[lo] === x) return ys[lo];
    const x0 = xs[lo - 1], x1 = xs[lo], f = (x - x0) / ((x1 - x0) || 1);
    return ys[lo - 1] + (ys[lo] - ys[lo - 1]) * f;
  }
  function distAtT(cum, t) {
    if (cum.endCovered === false && t > cum.t[cum.t.length - 1]) return NaN;
    return interp(cum.t, cum.d, t);
  }
  function timeAtDist(cum, dist) {
    const d = cum.d;
    if (cum.endCovered === false && dist > d[d.length - 1]) return NaN;
    let end = d.length;
    // cumDist's accumulation never becomes finite again after an unknown
    // interval: d is a finite prefix followed by a nonfinite suffix. Find
    // that boundary without rescanning/copying the whole lap per delta query.
    if (end && !isFinite(d[end - 1])) {
      end = bracket(0, end, (m) => isFinite(d[m]));
      if (!end || dist > d[end - 1]) return NaN;
    }
    return interp(d, cum.t, dist, end);
  }

  // Bounded 128-step distance grid. Brake arms at <=10%, fires at >=20%;
  // throttle arms at <=70%, recovers at >=90% after braking. Both require two
  // consecutive distinct feed samples on that grid. Missing channels or a >1.5s feed gap invalidate
  // the interval; absent threshold crossings remain unavailable markers.
  function brakingDuel(primary, compare, from, to) {
    const missing = c => !Number.isFinite(c.speed) || !Number.isFinite(c.brake) || !Number.isFinite(c.throttle);
    const unavailable = (reason) => ({ available: false, reason });
    if (!isFinite(from) || !isFinite(to) || from < 0 || to <= from || !primary || !compare) return unavailable("Choose two lanes and a valid distance interval.");
    const lanes = [];
    for (const lane of [primary, compare]) {
      const car = lane.car || [], cum = lane.cum || cumDist(car);
      if (car.length < 2 || !isFinite(cum.d[0]) || cum.d[0] > from || cum.d[cum.d.length - 1] < to) return unavailable("Both lanes must cover the whole interval.");
      const start = timeAtDist(cum, from), end = timeAtDist(cum, to);
      if (!isFinite(start) || !isFinite(end)) return unavailable("Both lanes must cover the whole interval.");
      // The pedal grid can skip a brief low or borrow the nearest sample
      // outside the zone. Seek to the first actual in-zone minimum instead.
      let minSpeed = null;
      for (let i = 0; i < car.length; i++) {
        const c = car[i];
        const overlaps = i > 0 && car[i - 1].t < end && c.t > start;
        if (overlaps && (!(c.t > car[i - 1].t) || !(cum.d[i] > cum.d[i - 1]))) return unavailable("Distance must increase through both lanes.");
        if (c.t >= start && c.t <= end) {
          if (missing(c)) return unavailable("Unavailable: missing telemetry channels.");
          if (!minSpeed || c.speed < minSpeed.value) minSpeed = { distance: cum.d[i], t: c.t, value: c.speed };
        }
        if (overlaps && c.t - car[i - 1].t > 1.5) return unavailable("Unavailable: telemetry gap inside the interval.");
      }
      let brakeArmed = false, throttleArmed = false, brakeHits = 0, throttleHits = 0, previousSample = null;
      let brakeCandidate = null, throttleCandidate = null;
      let brake = null, throttle = null;
      for (let i = 0; i <= 128; i++) {
        const distance = from + (to - from) * i / 128, t = timeAtDist(cum, distance), c = sampleAt(car, t);
        // Repeated grid points cannot confirm a pedal transition.
        if (c === previousSample) continue;
        previousSample = c;
        if (missing(c)) return unavailable("Unavailable: missing telemetry channels.");
        if (c.brake <= 10) brakeArmed = true;
        brakeHits = brakeArmed && c.brake >= 20 ? brakeHits + 1 : 0;
        if (brakeHits === 1) brakeCandidate = { distance, t };
        if (!brake && brakeHits >= 2) brake = brakeCandidate;
        if (brake && c.throttle <= 70) throttleArmed = true;
        throttleHits = throttleArmed && c.throttle >= 90 ? throttleHits + 1 : 0;
        if (throttleHits === 1) throttleCandidate = { distance, t };
        if (!throttle && throttleHits >= 2) throttle = throttleCandidate;
      }
      lanes.push({ brake, minSpeed, throttle, start, end });
    }
    return { available: true, lanes, deltaBefore: lanes[1].start - lanes[0].start,
      deltaAfter: lanes[1].end - lanes[0].end, change: (lanes[1].end - lanes[0].end) - (lanes[1].start - lanes[0].start) };
  }

  function lerpLoc(a, b, f) {
    if (!b) return a;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  function locationAtDate(loc, date) {
    if (!Number.isFinite(date) || !loc.length || date < loc[0].date || date > loc.at(-1).date) return null;
    const lo = bracket(0, loc.length - 1, (m) => loc[m].date < date);
    const b = loc[lo], a = loc[lo - 1];
    if (b.date === date) return b;
    // A timing marker requires local coverage even when the rest of the lap is sparse.
    if (!a || isGap(loc, lo, 1500)) return null;
    return { ...lerpLoc(a, b, (date - a.date) / (b.date - a.date)), date };
  }

  function clipLocations(loc, start, end) {
    if (!Number.isFinite(start)) return loc;
    const kept = loc.filter((row) => row.date >= start && row.date <= end);
    const first = locationAtDate(loc, start);
    if (first && first !== kept[0]) kept.unshift(first);
    return kept;
  }

  // Circuit overlays use normalized distance along the GPS trace. A partial
  // or gapped lap would shift every range after the missing section.
  function mapLapFractions({ loc, lap }) {
    const start = lapStartMs(lap), end = start + lap?.lapDuration * 1000;
    if (!loc?.length || loc[0].date !== start || !Number.isFinite(end)) return null;
    const limit = Math.min(gapLimitMs(loc), 1500);
    if (end - loc.at(-1).date > limit) return null;
    const d = [0];
    for (let i = 1; i < loc.length; i++) {
      if (isGap(loc, i, limit)) return null;
      d.push(d[i - 1] + Math.hypot(loc[i].x - loc[i - 1].x, loc[i].y - loc[i - 1].y));
    }
    const last = loc.at(-1), seam = Math.hypot(last.x - loc[0].x, last.y - loc[0].y);
    const total = d.at(-1) + seam;
    if (!(total > 0) || seam > total * 0.025) return null;
    return d.map((distance) => distance / total);
  }

  function mapSpeedMax(car) {
    return (car || []).reduce((max, row) => Number.isFinite(row.speed) && row.speed > max ? row.speed : max, 0);
  }

  function mapSpeedColor(f) {
    const r = Math.round(255 * Math.min(1, f * 1.6));
    const b = Math.round(255 * Math.min(1, (1 - f) * 1.6));
    const g = Math.round(180 * (1 - Math.abs(f - 0.5) * 2));
    return "rgb(" + r + "," + g + "," + b + ")";
  }
  const GEAR_COLORS = ["#c0c0c0", "#fb7185", "#fb923c", "#facc15", "#a3e635", "#2dd4bf", "#38bdf8", "#818cf8", "#e879f9"];
  function mapGearColor(gear) {
    return Number.isInteger(gear) ? GEAR_COLORS[gear] : undefined;
  }

  function dateAtT(car, t) {
    if (!car || !car.length) return null;
    const n = car.length;
    if (t <= car[0].t) return +car[0].date + (t - car[0].t) * 1000;
    if (t >= car[n - 1].t) return +car[n - 1].date;
    const hi = bracket(1, n - 1, (m) => car[m].t <= t), lo = hi - 1;
    const span = car[hi].t - car[lo].t;
    const f = span > 0 ? (t - car[lo].t) / span : 0;
    return +car[lo].date + f * (+car[hi].date - +car[lo].date);
  }
  // inverse of dateAtT: lap-time for a wall-clock date
  function tAtDate(car, date) {
    if (!car || !car.length) return 0;
    const n = car.length;
    if (date <= +car[0].date) return car[0].t;
    if (date >= +car[n - 1].date) return car[n - 1].t;
    const hi = bracket(1, n - 1, (m) => +car[m].date <= date), lo = hi - 1;
    const span = +car[hi].date - +car[lo].date;
    const f = span > 0 ? (date - +car[lo].date) / span : 0;
    return car[lo].t + f * (car[hi].t - car[lo].t);
  }

  // Loaded GPS traces are immutable; the map and its animated dots share the cadence threshold.
  const gapLimits = new WeakMap();
  const segDists = new WeakMap();   // lane -> its two latest GPS segments' travelled distances (locAt)
  function locAt(view, tel, t) {
    const own = !!(tel.loc && tel.loc.length);
    const loc = own ? tel.loc : (view.primary.loc || []);
    if (!loc.length) return null;
    if (!own) {
      const ownMax = (tel.car && tel.car.length) ? tel.car[tel.car.length - 1].t : 0;
      const f = clamp(t / (ownMax || view.tMax || 1), 0, 1) * (loc.length - 1);
      const i = Math.floor(f);
      if (f > i && isGap(loc, i + 1, gapLimitMs(loc))) return null;
      return lerpLoc(loc[i], loc[i + 1], f - i);
    }
    const target = dateAtT(tel.car, t);
    if (target === null) return loc[0];
    const n = loc.length;
    if (target <= +loc[0].date) return loc[0];
    if (target >= +loc[n - 1].date) return loc[n - 1];
    const hi = bracket(1, n - 1, (m) => +loc[m].date <= target), lo = hi - 1;
    if (target === +loc[lo].date) return loc[lo];
    if (isGap(loc, hi, gapLimitMs(loc))) return null;
    const span = +loc[hi].date - +loc[lo].date;
    let f = span > 0 ? (target - +loc[lo].date) / span : 0;
    // WHERE BETWEEN THE TWO FIXES? The fixes themselves are ground truth — the
    // car really was there, at those instants — so the dot stays anchored to
    // them and never drifts. What is NOT true is that it crossed the ~20m gap at
    // a constant rate: braking from 300 into a hairpin it covers most of that
    // gap in the first third of the interval. So take the fraction from the
    // car's own DISTANCE TRAVELLED (its speed trace integrated, the same series
    // the delta chart runs on) rather than from elapsed time.
    // Every lane already carries .cum (buildTelemetryView computes it for the
    // delta chart); the fallback only covers a lane locAt sees first.
    const cum = tel.cum || (tel.cum = cumDist(tel.car || []));
    if (cum.t.length > 1) {
      // dA/dB depend only on the (lo, hi) fix pair: a playing cursor stays in one
      // segment for several frames. One map frame locates the primary at T and
      // again at T+0.5 / T+0.6 (heading, onboard), usually the next segment, so a
      // lane keeps its two most recent pairs, newest first (#12553 V3).
      let slots = segDists.get(tel);
      if (!slots) segDists.set(tel, slots = []);
      let seg = slots[0];
      const hit = (s) => s && s.lo === lo && s.loc === loc && s.car === tel.car && s.cum === cum;
      if (!hit(seg)) {
        seg = hit(slots[1]) ? slots[1] : { lo, loc, car: tel.car, cum,
          dA: distAtT(cum, tAtDate(tel.car, +loc[lo].date)),
          dB: distAtT(cum, tAtDate(tel.car, +loc[hi].date)) };
        slots[1] = slots[0]; slots[0] = seg;
      }
      const dA = seg.dA, dB = seg.dB;
      // Past the last car sample distAtT is NaN: keep the time-based f (#7315).
      const d = distAtT(cum, t);
      if (dB > dA && Number.isFinite(d)) f = clamp((d - dA) / (dB - dA), 0, 1);
    }
    return lerpLoc(loc[lo], loc[hi], f);
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  const STRAY_MARGIN = 0.35;
  function dropStrays(loc) {
    if (!loc || loc.length < 24) return loc || [];   // too few to judge a distribution
    const xs = loc.map(function (p) { return p.x; }).sort(function (a, b) { return a - b; });
    const ys = loc.map(function (p) { return p.y; }).sort(function (a, b) { return a - b; });
    const x0 = quantile(xs, 0.02), x1 = quantile(xs, 0.98);
    const y0 = quantile(ys, 0.02), y1 = quantile(ys, 0.98);
    const mx = ((x1 - x0) || 1) * STRAY_MARGIN, my = ((y1 - y0) || 1) * STRAY_MARGIN;
    const kept = loc.filter(function (p) {
      return p.x >= x0 - mx && p.x <= x1 + mx && p.y >= y0 - my && p.y <= y1 + my;
    });
    return kept.length >= loc.length * 0.9 ? kept : loc;
  }
  function locBounds(loc) {
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (let i = 0; i < (loc ? loc.length : 0); i++) {
      if (loc[i].x < minx) minx = loc[i].x; if (loc[i].x > maxx) maxx = loc[i].x;
      if (loc[i].y < miny) miny = loc[i].y; if (loc[i].y > maxy) maxy = loc[i].y;
    }
    if (!isFinite(minx)) { minx = 0; maxx = 1; miny = 0; maxy = 1; }
    return { minx: minx, miny: miny, spanx: (maxx - minx) || 1, spany: (maxy - miny) || 1 };
  }
  function gapLimitMs(loc) {
    if (!loc || loc.length < 8) return Infinity;
    if (gapLimits.has(loc)) return gapLimits.get(loc);
    const dts = [];
    for (let i = 1; i < loc.length; i++) {
      const dt = loc[i].date - loc[i - 1].date;
      if (isFinite(dt) && dt > 0) dts.push(dt);
    }
    dts.sort(function (a, b) { return a - b; });
    const limit = dts.length < 4 ? Infinity : Math.max(quantile(dts, 0.5) * 8, 1500);
    gapLimits.set(loc, limit);
    return limit;   // 8x the median cadence, min 1.5 s
  }
  function isGap(loc, i, limit) {
    if (!isFinite(limit)) return false;
    const dt = loc[i].date - loc[i - 1].date;
    return isFinite(dt) && dt > limit;
  }

  // All lanes share channel controls. The second lane is the default rival until a pair is selected.
  function laneRole(i, pairIndex) {
    return i === 0 ? "PRIMARY TRACE" : i === (pairIndex || 1) ? "COMPARISON TRACE" : "EXTRA TRACE";
  }

  function summaryTime(t) {
    if (typeof t !== "number" || !isFinite(t) || t < 0) return "—";
    const cs = Math.round(t * 100), m = Math.floor(cs / 6000), s = (cs - m * 6000) / 100;   // round first: never "1:60.00"
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
  }

  // A signed delta, "+0.12" / "-0.12": the sign comes from the ROUNDED value,
  // so a delta of -0.0003 reads "+0.00", never "-0.00".
  function signed(v, digits) {
    const r = +v.toFixed(digits);
    return (r >= 0 ? "+" : "") + r.toFixed(digits);
  }

  function summaryValue(v, suffix) {
    return (typeof v === "number" && isFinite(v)) ? String(Math.round(v)) + suffix : "—";
  }

  function dcode(d) { return d.code || ("#" + d.num); }
  function sessionShort(meta) {
    if (!meta) return "";
    const name = String(meta.name || meta.type || "");
    const type = (name + " " + String(meta.type || "")).toLowerCase();
    if (type.indexOf("sprint") !== -1) return type.indexOf("qual") !== -1 ? "SQ" : "SPR";
    if (type.indexOf("qual") !== -1) return "Q";
    if (type.indexOf("race") !== -1) return "R";
    const m = name.match(/(\d+)/);
    if (type.indexOf("practice") !== -1) return "P" + (m ? m[1] : "");
    return name.slice(0, 3).toUpperCase();
  }
  // OpenF1 DRS codes: 10/12/14 = wing open, everything else closed/eligible.
  function drsOpen(v) { return v === 10 || v === 12 || v === 14; }
  // 2026 RULES HAVE NO DRS: OpenF1's car_data sends `drs: null` on every 2026
  // sample (session 11412, checked 2026-11-10). The channel, its legend toggle,
  // the gauge pill and the "DRS —" summary exist only when some sample of some
  // lane carries a value.
  function hasDrs(laps) {
    const list = Array.isArray(laps) ? laps : [];
    for (let i = 0; i < list.length; i++) {
      const car = list[i] && list[i].car;
      if (!Array.isArray(car)) continue;
      for (let j = 0; j < car.length; j++) if (car[j] && car[j].drs != null) return true;
    }
    return false;
  }

  function speedUnit() {
    return typeof AppearanceOpts !== "undefined" && AppearanceOpts.units() === "mph" ? "mph" : "km/h";
  }
  function speedValue(v) {
    if (typeof v !== "number" || !isFinite(v)) return "—";
    return typeof AppearanceOpts !== "undefined" ? AppearanceOpts.speed(v) : Math.round(v);
  }
  function speedText(v) {
    const value = speedValue(v);
    return value === "—" ? value : value + " " + speedUnit();
  }

  const CHANNELS = [
    { id: "speed",    label: "SPEED",    color: "#39d0ff", w: 2,   norm: "speed", get: function (c) { return c.speed; },    fmt: function (v) { return speedText(v); } },
    { id: "throttle", label: "THR",      color: "#3fb950", w: 1.5, lo: 0, hi: 100, get: function (c) { return c.throttle; }, fmt: function (v) { return Math.round(v) + "%"; } },
    { id: "brake",    label: "BRAKE",    color: "#ff4d4d", w: 1.5, lo: 0, hi: 100, get: function (c) { return c.brake; },    fmt: function (v) { return Math.round(v) + "%"; } },
    { id: "gear",     label: "GEAR",     color: "#f6d200", w: 1.5, lo: 0, hi: 8, step: true, get: function (c) { return c.gear; }, fmt: function (v) { return v ? "G" + v : "N"; } },
    { id: "rpm",      label: "RPM",      color: "#c084fc", w: 1.5, norm: "rpm", get: function (c) { return c.rpm; }, fmt: function (v) { return Math.round(v); } },
    { id: "drs",      label: "DRS",      color: "#00e0c0", w: 3, lo: 0, hi: 1.1, step: true, get: function (c) { return c.drs == null ? null : (drsOpen(c.drs) ? 1 : null); }, fmt: function (v) { return v ? "OPEN" : "—"; } }
  ];

  const PADL = 36, PADR = 8, PADY = 6;
  function chartLeft(view) { return view.multi && !view.overlay ? 94 : PADL; }
  function chartX(view, t, W) {
    const left = chartLeft(view);
    return left + (t / view.tMax) * (W - left - PADR);
  }
  function chanRaw(ch, c) {
    const v = ch.get(c);
    return (v == null || isNaN(v)) ? null : v;
  }
  function chanNorm(ch, c, view) {
    const v = chanRaw(ch, c);
    if (v === null) return null;
    if (ch.norm === "speed") return clamp(v / view.speedMax, 0, 1);
    if (ch.norm === "rpm") return clamp(v / view.rpmMax, 0, 1);
    return clamp((v - ch.lo) / (ch.hi - ch.lo), 0, 1);
  }
  function sampleAt(car, t) {
    if (!car || !car.length) return null;
    let lo = bracket(0, car.length - 1, (m) => car[m].t < t);
    if (lo > 0 && Math.abs(car[lo - 1].t - t) < Math.abs(car[lo].t - t)) lo--;
    return car[lo];
  }

  // A comparison row has no value past either end or inside a feed outage.
  // At the exact midpoint the newer sample wins, as on the plotted steps.
  function rowSample(car, t) {
    if (!car?.length || !Number.isFinite(t) || t < car[0].t || t > car[car.length - 1].t) return null;
    const i = bracket(0, car.length - 1, m => car[m].t < t);
    const a = car[i - 1], b = car[i];
    if (!a || t === b.t) return b;
    if (b.t - a.t > 1.5) return null;
    return t < (a.t + b.t) / 2 ? a : b;
  }

  function create({ findTeam }) {
    function driverColor(d) {
      return DataTabUtils.driverColor(d, findTeam, [0.6, 0.6, 0.6]);
    }

    function laneColors(entries) {
      // Reserve every original colour first. A teammate's alternate should
      // never collide with a later lane, even for white or unknown teams.
      const colors = entries.map(e => driverColor(e.d || e));
      const accents = [[0.27, 0.82, 1], [1, 0.84, 0.25], [0.74, 0.52, 1], [0.36, 0.95, 0.53],
        [1, 0.45, 0.66], [1, 0.55, 0.26], [0.88, 0.92, 1]];
      const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const separation = c => Math.min(...colors.map(other => distance(c, other)));
      colors.forEach((base, i) => {
        if (colors.slice(0, i).some(c => distance(c, base) < 0.18))
          colors[i] = accents.reduce((best, c) => separation(c) > separation(best) ? c : best);
      });
      return colors;
    }
    return { driverColor, laneColors };
  }

  return { create, bracket, lapStartMs, dateAtLapT, speedUnit, speedValue, speedText, clamp, laneRole, summaryTime, signed, summaryValue, dcode, sessionShort, drsOpen, hasDrs,
           CHANNELS, PADL, PADR, PADY, chartLeft, chartX, chanNorm, sampleAt, rowSample, clipCar, cumDist,
           distAtT, timeAtDist, brakingDuel, locAt, locationAtDate, clipLocations, mapSpeedMax, mapSpeedColor, mapGearColor, mapLapFractions,
           dropStrays, locBounds, gapLimitMs, isGap };
})();
Object.freeze(DataTelemetryModel);
