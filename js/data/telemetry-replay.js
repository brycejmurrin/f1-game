/* Apex 26 — width-aware telemetry replay sharing the chart's clock and lifecycle. */
const DataTelemetryReplay = (function () {
  "use strict";
  const clamp = M4.clamp;
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  // Last index whose rows[i][key] <= t (-1 when none); DataTelemetryModel.bracket is the one bisection (#7932).
  function lower(rows, t, key = 0) {
    return DataTelemetryModel.bracket(0, rows.length, (m) => rows[m][key] <= t) - 1;
  }
  function interpolate(rows, t, col = 1) {
    const i = Math.max(0, lower(rows, t)), a = rows[i], b = rows[i + 1];
    if (!b || t <= a[0]) return a[col];
    const f = (t - a[0]) / (b[0] - a[0]);
    return a[col] + (b[col] - a[col]) * f;
  }
  const seasonOf = (lane) => new Date(lane.lap?.dateStart).getUTCFullYear();
  function supports(lane) {
    const year = seasonOf(lane);
    return /^silverstone(?: circuit)?$/i.test(lane.circuit || "") && year >= 2023 && year <= 2026;
  }
  function validGeometry(g) {
    return g?.schemaVersion === 1 && g.circuit === "Silverstone" && g.units === "metres" && Array.isArray(g.bounds) && g.bounds.length === 2 &&
      [g.line, g.center, ...g.bounds].every((a) => Array.isArray(a) && a.length > 8 && a.length < 4000 && a.every((p) => p.length === 2 && p.every(finite))) &&
      g.arc?.length === g.line.length && g.arc[0] === 0 && g.arc.at(-1) === 1 && g.arc.every((s, i) => finite(s) && (!i || s > g.arc[i - 1])) &&
      g.anchors?.length === 4 && g.anchors[0] === 0 && g.anchors[3] === 1 && g.anchors.every((s, i) => finite(s) && (!i || s > g.anchors[i - 1])) &&
      g.width?.length === g.center.length && g.width.every((w) => finite(w) && w >= 6 && w <= 40);
  }
  // No driver-specific lateral offsets: integrate speed between sourced sector anchors.
  function motion(lane, geometry) {
    const lap = lane.lap, start = DataTelemetryModel.lapStartMs(lap), duration = lap?.lapDuration;
    const sectors = [lap?.s1, lap?.s2, lap?.s3];
    if (!supports(lane) || !finite(start) || !finite(duration) || !sectors.every((s) => finite(s) && s > 0) ||
        Math.abs(sectors.reduce((a, b) => a + b, 0) - duration) > 0.05) return null;
    const samples = (lane.nativeCar || lane.car || []).map((s) => [finite(s.date) ? (s.date - start) / 1000 : s.t, s.speed])
      .filter((s) => finite(s[0]) && finite(s[1]) && s[1] >= 0).sort((a, b) => a[0] - b[0])
      .filter((s, i, a) => !i || s[0] !== a[i - 1][0]);
    if (samples.length < 8 || samples[0][0] > 0 || samples.at(-1)[0] < duration - 0.75) return null;
    if (samples.some((s, i) => i && s[0] > 0 && samples[i - 1][0] < duration && s[0] - samples[i - 1][0] > 1.5)) return null;
    const cuts = [0, sectors[0], sectors[0] + sectors[1], duration];
    const times = [...new Set([...cuts, ...samples.map((s) => s[0]).filter((t) => t > 0 && t < duration)])].sort((a, b) => a - b);
    const integral = [[0, 0]];
    for (let i = 1; i < times.length; i++) {
      const a = times[i - 1], b = times[i];
      integral.push([b, integral[i - 1][1] + (b - a) * (interpolate(samples, a) + interpolate(samples, b)) / 7.2]);
    }
    const distances = cuts.map((t) => interpolate(integral, t));
    if (distances.some((d, i) => i && d - distances[i - 1] <= 0)) return null;
    return integral.map(([t, d]) => {
      const i = t < cuts[1] ? 0 : t < cuts[2] ? 1 : 2;
      return [t, geometry.anchors[i] + (geometry.anchors[i + 1] - geometry.anchors[i]) *
        (d - distances[i]) / (distances[i + 1] - distances[i])];
    });
  }
  function point(g, f) {
    const rows = g.arcRows, i = Math.max(0, lower(rows, clamp(f, 0, 1))), a = g.line[i], b = g.line[i + 1];
    if (!b) return a;
    const q = (clamp(f, 0, 1) - g.arc[i]) / (g.arc[i + 1] - g.arc[i]);
    return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q];
  }
  // Context rows parsed and sorted once per context object, then bisected per call: the replay asks
  // 4×/s per lane, and a reduce with Date.parse per row per call was O(rows) each time (#11834 B1c).
  const parsedContext = new WeakMap();
  function sortedRows(rows) {
    return (rows || []).map((r) => [Date.parse(r.date), r]).filter((p) => finite(p[0])).sort((a, b) => a[0] - b[0]);
  }
  // The latest row at or before `now` that passes `filter`; on a date tie the earliest such row wins, as the reduce did.
  function before(rows, now, filter) {
    let best = null;
    for (let i = lower(rows, now); i >= 0; i--) {
      const [date, r] = rows[i];
      if (best && date !== best[0]) break;
      const verdict = filter ? filter(r, date) : true;
      if (verdict === null) break;
      if (verdict) best = rows[i];
    }
    return best ? best[1] : null;
  }
  function contextAt(lane, elapsed) {
    const context = lane.context, start = DataTelemetryModel.lapStartMs(lane.lap), now = start + elapsed * 1000;
    if (!context || !finite(now)) return null;
    let rows = parsedContext.get(context);
    if (!rows) parsedContext.set(context, rows = { weather: sortedRows(context.sources.weather.rows), raceControl: sortedRows(context.sources.raceControl.rows) });
    // null stops the backward walk: every earlier row is before the lap start too.
    return { tyre: context.summary.tyre, weather: before(rows.weather, now),
      event: before(rows.raceControl, now, (r, date) => date < start ? null : r.driver_number == null || +r.driver_number === lane.d.num) };
  }
  // Lap dates clamp at the finish. Stop the live readouts there even if
  // the last recorded sample remains available in the dated details below.
  function liveSample(lane, elapsed, date, sample) {
    if (finite(lane.lap?.lapDuration) && elapsed > lane.lap.lapDuration) return null;
    return sample && finite(sample.date) && date - sample.date <= 1500 ? sample : null;
  }
  // The one native-sample lookup: the recorded sample at or before the lap time, and the date it was asked for.
  function rawSampleAt(lane, elapsed) {
    const date = DataTelemetryModel.dateAtLapT(lane.lap, elapsed);
    const samples = lane.nativeCar || lane.car || [];
    return { date, sample: samples[lower(samples, date, "date")] };
  }
  function sampleLaneAt(lane, elapsed) {
    const { date, sample } = rawSampleAt(lane, elapsed);
    return liveSample(lane, elapsed, date, sample);
  }
  // Bounded history, recomputed from the cursor so seeking never leaves future trails.
  function trailAt(lane, elapsed, seconds, locate) {
    const end = Math.min(elapsed, lane.lap?.lapDuration || elapsed), start = Math.max(0, end - seconds), points = [];
    if (!(seconds > 0) || !(end > start)) return points;
    const count = Math.min(64, Math.ceil((end - start) / .15));
    for (let n = 0; n <= count; n++) points.push(locate(start + (end - start) * n / count));
    return points;
  }
  function path(points, close) {
    const p = new Path2D(); points.forEach((v, i) => i ? p.lineTo(...v) : p.moveTo(...v)); if (close) p.closePath(); return p;
  }
  // Road band for a circuit with no width-aware geometry (#12912): the game circuit's own half-width
  // (`baseHW`, metres) scaled into feed units by the lap's drawn length over the circuit's `lengthKm`.
  // Gapped segments are skipped; an implausible scale (bad feed, wrong circuit) returns null, the line stays.
  // Half-width in metres: a hydrated Tracks.LIST def has no baseHW but carries per-point hw (points[i][3],
  // hwZones applied); an unhydrated stub throws on `points`, so fall back to the boot meta in TrackDefs.
  function halfWidth(track) {
    try {
      const pts = track.points;
      if (pts?.length) { const hw = pts.reduce((a, p) => a + p[3], 0) / pts.length; if (finite(hw)) return hw; }
    } catch (_) { /* meta stub: no path until hydrated */ }
    if (finite(track.baseHW)) return track.baseHW;
    const meta = typeof window !== "undefined" && Array.isArray(window.TrackDefs) ? window.TrackDefs.find((d) => d.id === track.id) : null;
    return meta?.baseHW;
  }
  function feedBand(loc, track) {
    const hw = track ? halfWidth(track) : null, km = track?.lengthKm;
    if (!(finite(hw) && hw > 2 && hw < 20 && finite(km) && km > 1 && km < 10) || !(loc?.length > 20)) return null;
    let length = 0;
    for (let i = 1; i < loc.length; i++) {
      if (DataTelemetryModel.isGap(loc, i, 1500)) continue;
      const dx = loc[i].x - loc[i - 1].x, dy = loc[i].y - loc[i - 1].y;
      if (finite(dx) && finite(dy)) length += Math.hypot(dx, dy);
    }
    // OpenF1 x/y are ~decimetres (Yas Marina 2024, VER laps 30-31: 9.99 and 9.85 units/m). Outside 7-13 the
    // lap is partial, doubled or not this circuit, and a wrong-width band is worse than the bare line.
    const unit = length / (km * 1000);
    if (!(unit >= 7 && unit <= 13)) return null;
    return { id: track.id || "", name: track.name || "", unit, width: 2 * hw * unit };
  }
  function measureBounds(points) {
    if (!points.length) return null;
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  // Rigid 2D similarity (rotation, uniform scale, translation, reflection check).
  // A single global fit cannot swallow corner-by-corner lateral offset, so a
  // driver's measured GPS stays off the registered centreline (#13430).
  const FIT_N = 128;
  function xyRun(loc) {
    const runs = []; let cur = [];
    const flush = () => { if (cur.length > 8) runs.push(cur); cur = []; };
    for (let i = 0; i < (loc?.length || 0); i++) {
      if (i && DataTelemetryModel.isGap(loc, i, 1500)) flush();
      const p = loc[i];
      if (finite(p?.x) && finite(p?.y)) cur.push([p.x, p.y]);
    }
    flush();
    runs.sort((a, b) => b.length - a.length);
    return runs[0] || null;
  }
  function segInfo(pts, closed) {
    const n = pts.length, m = closed ? n : n - 1, seg = new Array(m);
    let total = 0;
    for (let i = 0; i < m; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      total += seg[i] = Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return { seg, total, n };
  }
  function nearlyClosed(pts) {
    const gap = Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]);
    return gap <= Math.max(segInfo(pts, false).total * 0.02, 1);
  }
  function resample(pts, count, closed) {
    const L = segInfo(pts, closed);
    if (!(L.total > 1) || pts.length < 2) return null;
    const out = new Array(count);
    let seg = 0, acc = 0;
    for (let k = 0; k < count; k++) {
      const target = (k / count) * L.total;
      while (seg < L.seg.length - 1 && acc + L.seg[seg] < target) { acc += L.seg[seg]; seg++; }
      const len = L.seg[seg] || 1, q = clamp((target - acc) / len, 0, 1);
      const a = pts[seg], b = pts[(seg + 1) % L.n];
      out[k] = [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q];
    }
    return out;
  }
  function sampleTrace(loc) {
    const run = xyRun(loc);
    if (!run || run.length < 16) return null;
    return resample(run, FIT_N, nearlyClosed(run));
  }
  function roll(pts, k, reverse) {
    const src = reverse ? pts.slice().reverse() : pts;
    return k ? src.slice(k).concat(src.slice(0, k)) : src;
  }
  function alignMean(samples) {
    const base = samples[0], n = base.length, acc = base.map((p) => [p[0], p[1]]);
    for (let s = 1; s < samples.length; s++) {
      const pts = samples[s];
      let best = null, bestE = Infinity;
      for (const reverse of [false, true]) for (let k = 0; k < n; k++) {
        const rolled = roll(pts, k, reverse);
        let e = 0;
        for (let i = 0; i < n; i++) {
          const dx = rolled[i][0] - base[i][0], dy = rolled[i][1] - base[i][1];
          e += dx * dx + dy * dy;
          if (e >= bestE) break;
        }
        if (e < bestE) { bestE = e; best = rolled; }
      }
      for (let i = 0; i < n; i++) { acc[i][0] += best[i][0]; acc[i][1] += best[i][1]; }
    }
    const inv = 1 / samples.length;
    return acc.map((p) => [p[0] * inv, p[1] * inv]);
  }
  function umeyama(src, dst) {
    const n = src.length;
    let mx = 0, my = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { mx += src[i][0]; my += src[i][1]; dx += dst[i][0]; dy += dst[i][1]; }
    mx /= n; my /= n; dx /= n; dy /= n;
    let sxx = 0, sxy = 0, syx = 0, syy = 0, v = 0;
    for (let i = 0; i < n; i++) {
      const sx = src[i][0] - mx, sy = src[i][1] - my, tx = dst[i][0] - dx, ty = dst[i][1] - dy;
      sxx += sx * tx; sxy += sx * ty; syx += sy * tx; syy += sy * ty; v += sx * sx + sy * sy;
    }
    if (!(v > 0)) return null;
    const A = sxx + syy, B = sxy - syx, L = Math.hypot(A, B);
    if (!(L > 0)) return null;
    const c = A / L, s = B / L, scale = L / v;
    const tx = dx - scale * (c * mx - s * my), ty = dy - scale * (s * mx + c * my);
    let err = 0;
    for (let i = 0; i < n; i++) {
      const x = src[i][0], y = src[i][1];
      const ex = scale * (c * x - s * y) + tx - dst[i][0], ey = scale * (s * x + c * y) + ty - dst[i][1];
      err += ex * ex + ey * ey;
    }
    return { scale, rot: Math.atan2(s, c), tx, ty, rms: Math.sqrt(err / n) };
  }
  function applySim(p, f) {
    let x = p[0], y = p[1];
    if (f.reflect) x = -x;
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    return [f.scale * (c * x - s * y) + f.tx, f.scale * (s * x + c * y) + f.ty];
  }
  function applySimInv(p, f) {
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    const x = (p[0] - f.tx) / f.scale, y = (p[1] - f.ty) / f.scale;
    let rx = c * x + s * y, ry = -s * x + c * y;
    if (f.reflect) rx = -rx;
    return [rx, ry];
  }
  // centre: closed [[x,y], ...] in metres. locs: OpenF1 {x,y,date} laps, pooled so one driver cannot steer the fit.
  function fitRoad(center, locs, opts = {}) {
    if (!center || center.length < 24) return null;
    const samples = [];
    for (const loc of locs || []) { const s = sampleTrace(loc); if (s) samples.push(s); }
    if (!samples.length) return null;
    const target = samples.length > 1 ? alignMean(samples) : samples[0];
    const source = resample(center, FIT_N, true);
    if (!source || !target) return null;
    const scaleMin = opts.scaleMin ?? 7, scaleMax = opts.scaleMax ?? 13, rmsMax = opts.rmsMax ?? 80;
    let best = null;
    for (const reflect of [false, true]) {
      const src = reflect ? source.map((p) => [-p[0], p[1]]) : source;
      for (const reverse of [false, true]) for (let k = 0; k < FIT_N; k++) {
        const fit = umeyama(src, roll(target, k, reverse));
        if (!fit || fit.scale < scaleMin || fit.scale > scaleMax) continue;
        const rmsM = fit.rms / fit.scale;
        if (rmsM > rmsMax || (best && rmsM >= best.rms)) continue;
        best = { scale: fit.scale, rot: fit.rot, tx: fit.tx, ty: fit.ty, reflect, rms: rmsM };
      }
    }
    if (!best) return null;
    return { scale: best.scale, rot: best.rot, tx: best.tx, ty: best.ty, reflect: best.reflect, rms: best.rms, unit: best.scale,
      toFeed: (p) => applySim(p, best), toMetres: (p) => applySimInv(Array.isArray(p) ? p : [p.x, p.y], best) };
  }
  // A stored circuit trace ([[x, y], ...], no times) as one more fitRoad sample. It carries no date, so nothing can
  // read it as a lap on the replay clock (#13447).
  function traceSample(row) {
    return Array.isArray(row?.trace) ? row.trace.map((p) => ({ x: p?.[0], y: p?.[1] })) : [];
  }
  // Mean distance from the laps' points to the trace, feed units: laps driven on the traced road lie along it.
  function offTrace(locs, trace) {
    let sum = 0, n = 0;
    for (const loc of locs) for (const p of loc) {
      if (!finite(p.x) || !finite(p.y)) continue;
      let best = Infinity;
      for (let i = 0; i < trace.length; i++) {
        const a = trace[i], b = trace[(i + 1) % trace.length], dx = b[0] - a[0], dy = b[1] - a[1];
        const q = clamp(((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        best = Math.min(best, Math.hypot(p.x - a[0] - q * dx, p.y - a[1] - q * dy));
      }
      sum += best; n++;
    }
    return n ? sum / n : 0;
  }
  const OFF_TRACE_M = 20;   // two racing lines on one road plus feed noise; another layout or frame is far outside
  // The road with the stored trace added, or null to keep `today` (the loaded laps' own fit, null when they do not
  // fit). Laps that do not fit are left out: pooling them would bend the road the trace gives.
  function fitWithTrace(center, locs, today, row) {
    const sample = traceSample(row);
    const alone = fitRoad(center, [sample]);
    if (!alone || offTrace(locs, xyRun(sample)) > OFF_TRACE_M * alone.unit) return null;
    const next = fitRoad(center, today ? locs.concat([sample]) : [sample]);
    return next && (!today || next.rms <= today.rms) ? next : null;
  }
  // The row this device holds for the lane's season and circuit; the key is the gather's (OpenF1 circuit_short_name).
  function storedRow(lane) {
    const key = lane.circuit, year = seasonOf(lane);
    if (!key || !finite(year)) return Promise.resolve(null);
    return Promise.resolve().then(() => DataTraceStore.list(year))   // a missing store rejects, it does not throw
      .then((rows) => rows.find((r) => r.year === year && r.key === key)?.row || null);
  }
  function poolTrace(locs) {
    const samples = [];
    for (const loc of locs || []) { const s = sampleTrace(loc); if (s) samples.push(s); }
    return samples.length > 1 ? alignMean(samples) : null;
  }
  function trackCentre(track) {
    if (!track) return null;
    let pts = null;
    try { if (track.points?.length >= 24) pts = track.points; } catch (_) { /* meta stub throws until hydrated */ }
    if (pts) {
      const xy = [], half = [];
      for (const p of pts) {
        if (!finite(p[0]) || !finite(p[2]) || !(finite(p[3]) && p[3] > 2 && p[3] < 20)) return null;
        xy.push([p[0], p[2]]); half.push(p[3]);
      }
      return { xy, half, name: track.name || "" };
    }
    const raw = track.path?.pts;
    if (!raw || raw.length < 24) return null;
    const hw = halfWidth(track);
    if (!(finite(hw) && hw > 2 && hw < 20)) return null;
    return { xy: raw.map((p) => [p[0], p[1]]), half: raw.map(() => hw), name: track.name || "" };
  }
  function ribbon(center, half) {
    const n = center.length, left = new Array(n), right = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = center[(i + n - 1) % n], b = center[(i + 1) % n];
      let dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const h = half[i];
      left[i] = [center[i][0] - dy * h, center[i][1] + dx * h];
      right[i] = [center[i][0] + dy * h, center[i][1] - dx * h];
    }
    const edgeL = path(left, true), edgeR = path(right, true), road = new Path2D();
    road.addPath(edgeL); road.addPath(edgeR);
    return { road, edges: [edgeL, edgeR], bounds: measureBounds(left.concat(right)), centre: path(center, true) };
  }
  // One validated fetch + Path2D build per page (#10292 T3); a failure clears the memo so a later create retries.
  // The fetch owns its timeout: one instance's dispose never aborts a request another instance shares.
  let shared = null;
  function loadGeometry() {
    if (shared) return shared;
    const abort = new AbortController(), timeout = setTimeout(() => abort.abort(), 8000);
    const pending = fetch("assets/telemetry/silverstone.json", { signal: abort.signal }).then((r) => { if (!r.ok) throw new Error("Geometry unavailable"); return r.json(); }).then((data) => {
      if (!validGeometry(data)) throw new Error("Invalid geometry");
      data.arcRows = data.arc.map((f) => [f]);
      const edges = data.bounds.map((b) => path(b, true)), road = new Path2D(); edges.forEach((p) => road.addPath(p));
      return { data, linePath: path(data.line, false), edges, road, bounds: measureBounds(data.bounds.flat()) };
    }).catch((err) => { if (shared === pending) shared = null; throw err; }).finally(() => clearTimeout(timeout));
    return (shared = pending);
  }
  function create(view, { el, cssColor }, player) {
    if (typeof Path2D === "undefined") return null;
    const box = el("section", "dh-livecard");
    box.setAttribute("aria-label", "Track replay");
    const options = el("div"), toggle = el("button", "bigbtn alt", "Options");
    const heading = el("div"), done = el("button", "dh-tbtn", "Done");
    options.id = "dh-replay-options";
    options.setAttribute("data-replay-options", ""); options.hidden = true;
    options.setAttribute("role", "region"); options.setAttribute("aria-label", "Replay options");
    heading.setAttribute("data-replay-heading", ""); done.type = "button";
    heading.append(el("strong", "", "Replay options"), done);
    toggle.setAttribute("aria-controls", options.id); toggle.setAttribute("aria-expanded", "false");
    let owner = null, releaseEscape;
    function dismiss(e) {
      if (!options.contains(e.target) && !toggle.contains(e.target)) closeOptions();
    }
    // Capture native Back and pad B before the owning dialog's teardown listener.
    function cancelOptions(e) {
      if (e.target !== owner) return;
      e.preventDefault(); e.stopImmediatePropagation(); closeOptions(true);
    }
    function closeOptions(returnFocus = false) {
      if (options.hidden) return;
      options.hidden = true; toggle.setAttribute("aria-expanded", "false");
      releaseEscape?.();
      releaseEscape = null;
      owner.removeEventListener("cancel", cancelOptions, true);
      owner.removeEventListener("pointerdown", dismiss);
      owner.removeEventListener("focusin", dismiss);
      owner = null;
      if (returnFocus) toggle.focus({ preventScroll: true });
    }
    toggle.addEventListener("click", () => {
      if (!options.hidden) return closeOptions(true);
      owner = box.closest("dialog") || box;
      if (typeof window !== "undefined") releaseEscape = window.TopModal?.claimEscape?.(() => {
        closeOptions(true);
        return true;
      });
      owner.addEventListener("cancel", cancelOptions, true);
      owner.addEventListener("pointerdown", dismiss);
      owner.addEventListener("focusin", dismiss);
      options.hidden = false; toggle.setAttribute("aria-expanded", "true");
      options.scrollTop = 0; done.focus({ preventScroll: true });
    });
    done.addEventListener("click", () => closeOptions(true));
    box.addEventListener("keydown", e => {
      if (options.hidden || e.key !== "Escape" || e.isComposing) return;
      e.preventDefault(); e.stopPropagation(); closeOptions(true);
    });
    const names = view.laps.map((lane) => {
      const suffix = view._dup ? DataTabUtils.sessionSuffix(view._dup, lane.d.num, lane.sessionLabel) : "";
      const code = DataTelemetryModel.dcode(lane.d);
      return { label: (lane.d.name || code) + suffix, code: code + suffix };
    });
    box.setAttribute("data-telemetry-replay", "");
    const controls = el("div", "dh-transport"), play = el("button", "bigbtn", "PLAY");
    const restart = el("button", "bigbtn alt", "RESTART"), expand = el("button", "bigbtn alt", "EXPAND");
    controls.setAttribute("data-replay-actions", "");
    const rate = el("select"), mode = el("select"), zoom = el("select"), focus = el("select"), trail = el("select"), overlay = el("select");
    for (const select of [rate, mode, zoom, focus, trail, overlay]) select.className = "dh-pick-select";
    function group(name, items) {
      const fields = el("div", "dh-pick-fields");
      fields.setAttribute("data-replay-fields", "");
      fields.setAttribute("role", "group"); fields.setAttribute("aria-label", name);
      fields.appendChild(el("strong", "", name));
      for (const [title, input] of items) {
        const label = el("label", "dh-pick-field");
        input.setAttribute("aria-label", title);
        label.append(el("span", "dh-pick-label", title.toUpperCase()), input);
        fields.appendChild(label);
      }
      return fields;
    }
    [[rate, [[1, "1×"], [2, "2×"], [4, "4×"]]], [mode, [["follow", "Follow car"], ["overview", "Whole circuit"]]],
      [zoom, [[80, "Close"], [140, "Medium"], [300, "Wide"], ["custom", "Custom"]]], [focus, names.map((n, i) => [i, n.label])],
      [trail, [[0, "Off"], [3, "3 seconds"], [8, "8 seconds"]]], [overlay, [["both", "Gear + inputs"], ["gear", "Gear"], ["inputs", "Throttle + brake"], ["off", "Off"]]]].forEach(([select, values]) => {
      values.forEach(([value, title]) => { const o = el("option", "", title); o.value = String(value); select.appendChild(o); });
    });
    zoom.value = "140";
    zoom.options[3].disabled = true; // Dynamic readout, not a stale preset to select after reset.
    trail.value = "3";
    for (const button of [play, restart, expand, toggle]) { button.type = "button"; controls.appendChild(button); }
    const playback = group("Playback", [["Speed", rate], ["Trail", trail], ["Telemetry", overlay]]);
    const camera = group("Camera", [["View", mode], ["Follow", focus], ["Zoom", zoom]]);
    const canvas = el("canvas", "dh-canvas"), seek = el("input"), seekLabel = el("label", "dh-pick-field");
    const timeline = el("div"), map = el("div"), empty = el("span"), status = el("div"), origin = el("span");
    timeline.setAttribute("data-replay-seek", ""); map.setAttribute("data-replay-map", "");
    empty.setAttribute("data-replay-empty", ""); empty.setAttribute("role", "status");
    status.setAttribute("data-replay-status", ""); origin.setAttribute("data-replay-source", "");
    const stopMove = el("button", "dh-tbtn", "Stop moving");
    stopMove.type = "button"; stopMove.hidden = true; stopMove.setAttribute("data-replay-stop", "");
    status.setAttribute("role", "group"); status.setAttribute("aria-label", "Follow a driver");
    status.appendChild(origin); map.append(canvas, empty, stopMove);
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", "Telemetry replay with circuit overview and following car detail");
    canvas.tabIndex = 0;
    const mapTools = el("div", "dh-transport"), zoomIn = el("button", "bigbtn alt", "+"), zoomOut = el("button", "bigbtn alt", "−");
    const resetMap = el("button", "bigbtn alt", "RESET VIEW"), gestures = el("button", "bigbtn alt", "MOVE MAP");
    mapTools.setAttribute("data-replay-actions", "");
    for (const button of [zoomIn, zoomOut, resetMap, gestures]) { button.type = "button"; mapTools.appendChild(button); }
    zoomIn.setAttribute("aria-label", "Zoom in on map"); zoomOut.setAttribute("aria-label", "Zoom out on map"); gestures.setAttribute("aria-pressed", "false");
    const mapHint = el("p", "dh-live-sub", "Enable Move map to drag or pinch. Turn it off to scroll. On the map, use + / − to zoom, arrows to pan and 0 to reset.");
    seek.type = "range"; seek.min = "0"; seek.max = String(view.tMax); seek.step = "0.01"; seek.value = "0";
    seek.setAttribute("aria-label", "Replay lap time in seconds"); seekLabel.appendChild(seek);
    const clock = el("output", "dh-live-title", "0.00 s"), note = el("p", "dh-live-sub"), rows = el("div", "dh-livecontrols");
    rows.setAttribute("data-replay-lanes", "");
    const cells = view.laps.map((lane, i) => {
      const cell = el("div", "dh-livecard"), title = el("strong", "dh-live-title", names[i].label);
      const gap = el("button"); gap.type = "button";
      gap.setAttribute("aria-label", "Follow " + names[i].label);
      gap.addEventListener("click", () => follow(i));
      gap.setAttribute("data-replay-gap", ""); gap.style.color = cssColor(view.laneCols[i]);
      gap.title = names[i].label + (i ? " · Gap to " + names[0].code + " at equal distance (+ behind)" : " · Reference lap");
      status.appendChild(gap);
      title.style.color = cssColor(view.laneCols[i]); cell.appendChild(title);
      const telemetry = el("p", "dh-live-sub"), context = el("p", "dh-live-sub"), event = el("p", "dh-live-sub");
      cell.append(telemetry, context, event); rows.appendChild(cell);
      return { gap, telemetry, context, event };
    });
    const source = el("a", "dh-live-sub", "Geometry source and method"); source.href = "assets/telemetry/README.md"; source.target = "_blank"; source.rel = "noopener";
    options.append(heading, playback, camera, mapTools, mapHint); timeline.append(clock, seekLabel);
    box.append(controls, timeline, options, status, map, note, rows, source);
    let geometry = null, models = [], disposed = false, dialog = null, placeholder = null, lastFrame = -Infinity, lastContext = "";
    let w = 320, h = 320, ratio = 1, drawable = true;
    let theme = null, palette = null, lastTrailKey = "", lastTrails = null;
    let magnification = 1, panX = 0, panY = 0, lastScale = 1, lastRot = 0, moving = false;
    // Heading-up follow (#12995): the followed car's travel direction, cached per t so a pan or zoom reuses it.
    const headings = new Map();
    const pointers = new Map();
    const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    // Use the first usable feed path even if the reference lap lacks positions.
    const raw = view.laps.find((lane) => lane.loc?.length > 1)?.loc || [], fallbackLine = raw.map((p) => [p.x, p.y]);
    let linePath = raw.length ? new Path2D() : null, road = null, edges = null;
    raw.forEach((p, i) => {
      if (!i || DataTelemetryModel.isGap(raw, i, 1500)) linePath.moveTo(p.x, p.y);
      else linePath.lineTo(p.x, p.y);
    });
    function position(lane, i, t) {
      if (geometry && gpsFit && lane.loc?.length > 1) {
        const p = DataTelemetryModel.locationAtDate(lane.loc, DataTelemetryModel.dateAtLapT(lane.lap, t));
        return p ? gpsFit.toMetres(p) : null;
      }
      if (geometry) return models[i] ? point(geometry, interpolate(models[i], Math.min(t, lane.lap.lapDuration))) : null;
      const loc = lane.loc;
      if (!(loc?.length > 1)) return null;
      const p = DataTelemetryModel.locationAtDate(loc, DataTelemetryModel.dateAtLapT(lane.lap, t));
      return p ? [p.x, p.y] : null;
    }
    // Direction of travel over a centred 0.6 s window (smooths feed jitter; under 2 m counts as stopped). A stopped
    // car holds the heading of its last movement (walking back 10 s), else of its first (walking forward), else
    // north. A pure function of (car, t): seeking either way gives the same answer. Map angle, radians, +x = 0.
    function headingOf(i, t, unit) {
      const key = i + ":" + t + ":" + !!geometry;
      if (headings.has(key)) return headings.get(key);
      const lane = view.laps[i], end = view.tMax || t;
      let value = Math.PI / 2;
      for (const dir of [-1, 1]) {
        let found = null;
        for (let k = dir < 0 ? 0 : 1; k < 20 && found == null; k++) {
          const b = t + dir * k * .5 + .3, a = Math.max(0, b - .6), p = position(lane, i, a), q = position(lane, i, b);
          if (p && q && Math.hypot(q[0] - p[0], q[1] - p[1]) > 2 * unit) found = Math.atan2(q[1] - p[1], q[0] - p[0]);
          if (dir < 0 ? a <= 0 : a >= end) break;
        }
        if (found != null) { value = found; break; }
      }
      headings.set(key, value); if (headings.size > 3) headings.delete(headings.keys().next().value);
      return value;
    }
    // Headings come from the 0.1 s trail grid, blended between steps: a playing frame locates only the car
    // (#11834 B1b), the map turns smoothly, and play/pause never jumps (one formula both ways).
    function headingAt(i, t, unit) {
      const step = Math.floor(t * 10), a = headingOf(i, step / 10, unit), b = headingOf(i, (step + 1) / 10, unit);
      const turn = ((b - a) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
      return a + turn * clamp(t * 10 - step, 0, 1);
    }
    // Screen-pixel pan (+x right, +y down) rotated back into map space, so a drag follows the finger in any heading.
    function panBy(dx, dy) {
      const ux = dx / lastScale, uy = -dy / lastScale, cos = Math.cos(lastRot), sin = Math.sin(lastRot);
      panX += ux * cos + uy * sin; panY += -ux * sin + uy * cos; draw(true);
    }
    let bounds = measureBounds(fallbackLine);
    const band = feedBand(raw, view.track);
    let fixed = null, gpsFit = null, pooled = false, stored = false;
    const located = view.laps.filter((lane) => lane.loc?.length > 1), feeds = located.map((lane) => lane.loc);
    const centre = trackCentre(view.track);
    function useRoad(fit) {
      const mapped = centre.xy.map((p) => fit.toFeed(p));
      const rib = ribbon(mapped, centre.half.map((h) => h * fit.scale));
      road = rib.road; edges = rib.edges; linePath = rib.centre; bounds = rib.bounds;
      fixed = { unit: fit.unit, name: centre.name };
    }
    const fitted = centre && fitRoad(centre.xy, feeds);
    if (fitted) useRoad(fitted);
    else if (located.length > 1) {
      const mean = poolTrace(feeds);
      if (mean) { pooled = true; linePath = path(mean, nearlyClosed(mean)); bounds = measureBounds(mean); }
    }
    // One GPS lap and no matched centreline: the ribbon is that driver's path. Do not dash a fake centre over it.
    const driverOnly = () => !fixed && !!band && located.length < 2;
    function resize() {
      if (disposed || !box.isConnected) return;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      // Track-only view can hide the replay while the shared clock keeps running.
      drawable = width > 0 && height > 0;
      if (!drawable) return;
      w = width; h = height;
      ratio = DataTabUtils.canvasRatio(typeof CssZoom !== "undefined" ? CssZoom.of(canvas) : 1, 2);
      theme = getComputedStyle(box); palette = readPalette();
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); draw(true);
    }
    // Theme colours from the live style object resize() caches, re-read on forced draws; a playing frame reuses them (#11834 B1b).
    function readPalette() {
      const s = theme || (theme = getComputedStyle(box)), ink = s.getPropertyValue("--text").trim() || s.color;
      return { ink, surf: s.getPropertyValue("--surf-1").trim() || "#111", red: s.getPropertyValue("--red").trim() || ink };
    }
    function draw(force = false) {
      if (disposed || box.hidden || !box.isConnected || !drawable) return;
      const t = view.cursorT || 0, now = performance.now();
      // ~30 fps: 28 ms, not 33, so a 60 Hz tick that lands a little early still draws every second frame (#11834 B1a).
      if (!force && view.playing && now - lastFrame < 28) return;
      lastFrame = now;
      setText(play, view.playing ? "PAUSE" : "PLAY"); rate.value = String(view.rate);
      seek.value = String(t); setText(clock, t.toFixed(2) + " s");
      const c = canvas.getContext("2d");
      if (force || !palette) palette = readPalette();
      const ink = palette.ink;
      c.setTransform(ratio, 0, 0, ratio, 0, 0); c.clearRect(0, 0, w, h);
      const positions = view.laps.map((lane, i) => position(lane, i, t));
      // Playing, the trail is rebuilt per 0.1 s of lap time and joined to the live car below (#11834 B1b).
      const trailT = view.playing ? Math.floor(t * 10) / 10 : t, trailKey = trailT + ":" + trail.value;
      let trails = lastTrails;
      // Trails follow t, trail length and geometry, never the view transform: a pan or zoom reuses them (#10292 T1).
      if (trailKey !== lastTrailKey) {
        lastTrailKey = trailKey;
        trails = view.laps.map((lane, i) => trailAt(lane, trailT, +trail.value, (at) => position(lane, i, at)));
        lastTrails = trails;
      }
      const followed = +focus.value, others = positions.map((_, i) => i).filter(i => i !== followed);
      const badgeW = Math.min(160, w * .55), badgeH = overlay.value === "gear" ? 32 : 48;
      const narrow = w < 480 || w < h;
      const overview = mode.value === "overview" || !positions[followed];
      if (bounds && linePath) {
        const [x0, y0, x1, y1] = bounds, extent = Math.max(x1 - x0, y1 - y0, 1), selected = positions[followed];
        const target = overview ? [(x0 + x1) / 2, (y0 + y1) / 2] : selected;
        const center = [target[0] + panX, target[1] + panY];
        // Fit the overview beside the badges, or below one focused badge on narrow maps.
        const badges = overview && overlay.value !== "off";
        const mapW = w - (badges && !narrow ? badgeW + 8 : 0);
        const top = badges && narrow ? badgeH + 8 : 0;
        const scale = magnification * (overview ? Math.min(Math.max(1, mapW - 24) / Math.max(1, x1 - x0), Math.max(1, h - top - 36) / Math.max(1, y1 - y0)) : Math.min(w, h) / (geometry ? 140 : (fixed || band) ? 140 * (fixed ? fixed.unit : band.unit) : extent / 10));
        lastScale = scale;
        // Follow view is heading-up (#12995): rotate the map so the car drives up, anchored low in portrait so the
        // road ahead fills the panel. Overview and the inset stay north-up; text and badges are drawn unrotated.
        const unit = geometry ? 1 : fixed ? fixed.unit : band ? band.unit : extent / 1400;
        const rot = overview ? 0 : Math.PI / 2 - headingAt(followed, t, unit), cos = Math.cos(rot), sin = Math.sin(rot);
        lastRot = rot;
        const ax = mapW / 2, ay = overview ? (h + top) / 2 : h * (w < h ? .7 : .6);
        const toScreen = (p) => { const dx = p[0] - center[0], dy = p[1] - center[1]; return [ax + (dx * cos - dy * sin) * scale, ay - (dx * sin + dy * cos) * scale]; };
        function scene(cx, cy, s, ox, oy, mini, r = 0) {
          if (s <= 0) return;
          c.save(); c.translate(ox, oy); c.scale(s, -s); if (r) c.rotate(r); c.translate(-cx, -cy);
          if (road) { c.globalAlpha = .14; c.fillStyle = ink; c.fill(road, "evenodd"); c.globalAlpha = 1;
            c.strokeStyle = ink; c.lineWidth = (mini ? .5 : 1) / s; edges.forEach((p) => c.stroke(p)); }
          else if (band) { // a full-width road (#12995): edge lines at ±width/2, an opaque surface; ≥3 px when zoomed out
            const wide = Math.max(band.width, 3 / s), edge = (mini ? .5 : 1.2) / s;
            c.save(); c.lineJoin = c.lineCap = "round";
            c.globalAlpha = .85; c.strokeStyle = ink; c.lineWidth = wide + 2 * edge; c.stroke(linePath);
            c.globalAlpha = 1; c.strokeStyle = palette.surf; c.lineWidth = wide; c.stroke(linePath);
            c.globalAlpha = .3; c.strokeStyle = ink; c.stroke(linePath); c.restore(); }
          // The centre line is a guide under the trail and marker: dashed on a registered road, faint on a
          // pooled band. A lone feed lap with no matched centreline is the driver's own path — width only.
          const guide = !!(geometry || fixed || (!driverOnly() && band && !mini));
          c.strokeStyle = ink; c.lineWidth = (mini ? 1 : band && !road ? .75 : 1.5) / s;
          if (band && !road && !driverOnly()) c.globalAlpha = .35;
          if (guide) c.setLineDash([5 / s, 4 / s]);
          if (!driverOnly() || geometry || fixed) c.stroke(linePath);
          c.setLineDash([]); c.globalAlpha = 1;
          function strokeTrail(i, rank) {
            const points = trails[i];
            c.beginPath(); let connected = false;
            for (const p of points) { if (!p) { connected = false; continue; } connected ? c.lineTo(...p) : c.moveTo(...p); connected = true; }
            if (connected && positions[i] && trailT < t) c.lineTo(...positions[i]);
            const width = i === followed ? 2.5 : 2 + (view.laps.length - rank) * Math.min(2, 6 / view.laps.length);
            c.strokeStyle = cssColor(view.laneCols[i]); c.lineWidth = (mini ? 1 : width) / s; c.stroke();
          }
          others.forEach(strokeTrail); strokeTrail(followed, others.length);
          // The start and finish can coincide for all lanes on the same line.
          function marker(i) {
            const p = positions[i];
            if (!p) return; c.save(); c.translate(...p); c.fillStyle = cssColor(view.laneCols[i]); c.strokeStyle = c.fillStyle;
            const measured = !!(geometry && gpsFit && view.laps[i].loc?.length > 1);
            if (geometry && !measured && !mini && !overview) {
              const f = interpolate(models[i], Math.min(t, view.laps[i].lap.lapDuration)), next = point(geometry, Math.min(1, f + .0005)), prev = point(geometry, Math.max(0, f - .0005));
              c.rotate(Math.atan2(next[1] - prev[1], next[0] - prev[0])); c.lineWidth = 1.5 / s; c.strokeRect(-3, -1, 6, 2); c.fillRect(1.5, -.65, 1.5, 1.3);
            } else { c.beginPath(); c.arc(0, 0, (i ? 3 : 5) / s, 0, Math.PI * 2); i ? c.fill() : c.stroke(); }
            if (i === followed) {
              const radius = geometry && !mini && !overview ? Math.max(7, 3.5 * s + 2) : mini ? 7 : 8;
              c.beginPath(); c.arc(0, 0, radius / s, 0, Math.PI * 2);
              c.strokeStyle = ink; c.lineWidth = 1.5 / s; c.stroke();
            }
            c.restore();
          }
          others.forEach(marker); marker(followed); c.restore();
        }
        scene(center[0], center[1], scale, ax, ay, false, rot);
        if (!overview) {
          const size = Math.min(100, w * .27), s = Math.min((size - 12) / Math.max(1, x1 - x0), (size - 12) / Math.max(1, y1 - y0));
          c.clearRect(0, 0, size, size); scene((x0 + x1) / 2, (y0 + y1) / 2, s, size / 2, size / 2, true);
          // North cue under the north-up inset, clear of the top-right badges: map +y on the rotated main view.
          const nx = 16, ny = size + 18, dx = -sin * 8, dy = -cos * 8;
          c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = 1.5;
          c.beginPath(); c.moveTo(nx - dx, ny - dy); c.lineTo(nx + dx, ny + dy); c.stroke();
          c.beginPath(); c.arc(nx + dx, ny + dy, 2, 0, Math.PI * 2); c.fill();
          c.font = "bold 10px system-ui"; c.fillText("N", nx + dx * 1.6 - 3, ny + dy * 1.6 + 4);
        }
        // Count marks that overlap on screen, without moving any car off its recorded path.
        if (selected && others.length) {
          const [x, y] = toScreen(selected);
          const count = positions.reduce((n, p) => n + (p && Math.hypot(p[0] - selected[0], p[1] - selected[1]) * scale <= 6 ? 1 : 0), 0);
          if (count > 1 && x >= 0 && x <= w && y >= 0 && y <= h) {
            const offset = geometry && !overview ? Math.max(12, 3.5 * scale + 6) : 12;
            const left = x + offset + 28 <= mapW ? x + offset : x - offset - 28, upper = clamp(y - 9, 0, h - 18);
            c.fillStyle = palette.surf; c.fillRect(left, upper, 28, 18);
            c.fillStyle = ink; c.font = "bold 12px system-ui"; c.fillText("×" + count, left + 5, upper + 13);
          }
        }
        if (geometry && !overview) {
          const metres = [20, 10, 5, 2, 1].find((n) => n * scale <= w / 3) || 1;
          c.fillStyle = ink; c.fillRect(12, h - 18, metres * scale, 2); c.font = "12px system-ui"; c.fillText(metres + " m · approximate geometry", 12, h - 26);
        }
      }
      if (linePath && overlay.value !== "off") {
        // The buttons already compare every driver's inputs in multi-lap
        // replay. Keep the map badge on the driver selected for follow.
        const space = narrow || view.laps.length > 2 ? badgeH : h - (moving ? 68 : 16);
        const capacity = Math.max(1, Math.floor(space / badgeH));
        [followed, ...others].slice(0, capacity).forEach((i, row) => {
          const lane = view.laps[i], state = sampleLaneAt(lane, t), x = w - badgeW - 8, y = 8 + row * badgeH;
          c.fillStyle = palette.surf; c.globalAlpha = .94; c.fillRect(x, y, badgeW, badgeH - 3); c.globalAlpha = 1;
          c.fillStyle = cssColor(view.laneCols[i]); c.fillRect(x, y, 3, badgeH - 3); c.font = "bold 12px system-ui";
          const speed = overlay.value === "both" ? " · " + DataTelemetryModel.speedText(state?.speed) : "";
          const gear = overlay.value === "inputs" ? "" : " · " + (state?.gear == null ? "—" : state.gear ? "G" + state.gear : "N");
          c.fillStyle = ink; c.fillText(names[i].code + speed + gear, x + 8, y + 15, badgeW - 12); // ink, not the lane colour: contrast (#12995)
          if (overlay.value !== "gear") {
            const throttle = finite(state?.throttle) ? clamp(state.throttle, 0, 100) : null;
            c.fillStyle = ink; c.font = "10px system-ui"; c.fillText("THR " + (throttle == null ? "—" : Math.round(throttle) + "%"), x + 8, y + 29);
            c.fillStyle = state?.brake ? palette.red : ink;
            c.fillText(state?.brake == null ? "BRK —" : state.brake ? "BRAKE" : "BRK OFF", x + badgeW - 54, y + 29);
            c.globalAlpha = .2; c.fillRect(x + 8, y + 34, badgeW - 16, 5); c.globalAlpha = 1;
            c.fillStyle = cssColor(view.laneCols[i]); if (throttle != null) c.fillRect(x + 8, y + 34, (badgeW - 16) * throttle / 100, 5);
          }
        });
      }
      // Compare at the same speed-integrated distance as Charts, independent of map mode.
      const refT = Math.min(t, view.primary.lap.lapDuration || view.primary.cum?.t.at(-1) || t);
      const distance = view.primary.cum ? DataTelemetryModel.distAtT(view.primary.cum, refT) : NaN;
      view.laps.forEach((lane, i) => {
        const delta = i && lane.cum ? DataTelemetryModel.timeAtDist(lane.cum, distance) - refT : NaN;
        const value = finite(delta) ? DataTelemetryModel.signed(delta, 2) + "s" : "—";
        const gap = cells[i].gap, label = names[i].code + (i ? " " + value : view.laps.length > 1 ? " REF" : "");
        const { date, sample } = rawSampleAt(lane, t);
        const state = sample && finite(sample.date) ? sample : null;
        const pedals = view.laps.length > 2 && overlay.value !== "off" && overlay.value !== "gear";
        const live = pedals ? liveSample(lane, t, date, state) : null;
        const thr = DataTelemetryModel.summaryValue(live?.throttle, "%"), brk = DataTelemetryModel.summaryValue(live?.brake, "%");
        const inputs = pedals ? "T " + thr + "  B " + brk : "";
        if (gap.textContent !== label || gap.getAttribute("data-inputs") !== inputs) {
          setText(gap, label);
          gap.setAttribute("data-inputs", inputs);
          gap.setAttribute("aria-description", label + " · " + gap.title + (pedals ? " · throttle " + thr + " · brake " + brk : ""));
        }
        const age = state ? (date - state.date) / 1000 : null;
        setText(cells[i].telemetry, state ? DataTelemetryModel.speedText(state.speed) + " · gear " + (state.gear ?? "—") +
          " · throttle " + (state.throttle ?? "—") + "% · brake " + (state.brake == null ? "unknown" : state.brake ? "ON" : "off") +
          " · RPM " + (finite(state.rpm) ? Math.round(state.rpm) : "—") + (view.hasDrs === false ? "" : " · DRS " + (state.drs == null ? "unknown" : DataTelemetryModel.drsOpen(state.drs) ? "open" : "closed")) +
          " · sample " + age.toFixed(2) + " s old" + (Number.isFinite(lane.lap.lapDuration) && t >= lane.lap.lapDuration ? " · finished" : "") +
          (!positions[i] ? " · position unavailable" : "") : "Native telemetry sample unavailable");
      });
      const key = Math.floor(t * 4) + ":" + view.laps.map((l) => l.context ? 2 : l.contextPromise ? 1 : 0).join();
      if (key !== lastContext) {
        lastContext = key;
        view.laps.forEach((lane, i) => {
          const state = contextAt(lane, Math.min(t, lane.lap?.lapDuration || t)), weather = state?.weather;
          setText(cells[i].context, state ? (state.tyre?.compound || "Tyres unknown") + " · tyre age at stint start " + (state.tyre?.ageAtStintStart ?? "—") +
            " · track " + (weather?.track_temperature ?? "—") + " °C · air " + (weather?.air_temperature ?? "—") + " °C · rain " +
            (weather?.rainfall == null ? "unknown" : weather.rainfall ? "yes" : "no") + " · wind " + (weather?.wind_speed ?? "—") + " m/s" : lane.contextPromise ? "Lap context loading or unavailable" : "Open Lap context in Charts to load details.");
          setText(cells[i].event, !state ? "" : state.event ? "Race control: " + state.event.message : "No in-lap race-control message available");
        });
      }
    }
    function seekTo(t) { player.pauseAnim(view); view.cursorT = clamp(t, 0, view.tMax); view._last = 0; player.paintFrame(view); view.updateSummary?.(); }
    seek.addEventListener("input", () => seekTo(+seek.value)); restart.addEventListener("click", () => seekTo(0));
    play.addEventListener("click", () => { view.playing ? player.pauseAnim(view) : player.playAnim(view); draw(true); });
    rate.addEventListener("change", () => { view.rate = +rate.value; player.paintFrame(view); });
    function zoomBy(factor) { magnification = clamp(magnification * factor, .25, 8); zoom.options[3].textContent = "Custom · " + magnification.toFixed(1) + "×"; zoom.value = "custom"; draw(true); }
    function clearPointers() { for (const id of pointers.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id); pointers.clear(); }
    function resetView() { clearPointers(); magnification = 1; panX = panY = 0; zoom.value = "140"; draw(true); }
    zoomIn.addEventListener("click", () => zoomBy(1.3)); zoomOut.addEventListener("click", () => zoomBy(1 / 1.3)); resetMap.addEventListener("click", resetView);
    zoom.addEventListener("change", () => { if (zoom.value !== "custom") magnification = 140 / +zoom.value; draw(true); });
    function syncFollow() {
      cells.forEach(({ gap }, i) => gap.setAttribute("aria-current", String(!gap.disabled && mode.value !== "overview" && i === +focus.value)));
    }
    function follow(i) {
      if (disposed || !linePath || !focus.options[i] || focus.options[i].disabled) return;
      clearPointers(); panX = panY = 0; headings.clear(); mode.value = "follow"; focus.value = String(i);
      syncFollow();
      const lane = view.laps[i];
      if (lane.lap && lane.sessionKey != null) DataTelemetryContext.ensure(lane);
      draw(true);
    }
    mode.addEventListener("change", () => { syncFollow(); resetView(); });
    focus.addEventListener("change", () => follow(+focus.value));
    [trail, overlay].forEach((s) => s.addEventListener("change", () => draw(true)));
    function setMoving(enabled) {
      moving = enabled && !!linePath; clearPointers(); stopMove.hidden = !moving;
      Dom.paintPressed(gestures, moving); gestures.classList.toggle("alt", !moving);
      canvas.setAttribute("data-map-gestures", String(moving)); draw(true);
    }
    gestures.addEventListener("click", () => setMoving(!moving));
    stopMove.addEventListener("click", () => { setMoving(false); canvas.focus(); });
    canvas.addEventListener("wheel", (e) => { if (!linePath || (!moving && document.activeElement !== canvas)) return; e.preventDefault(); zoomBy(Math.exp(-clamp(e.deltaY, -100, 100) * .005)); }, { passive: false });
    canvas.addEventListener("keydown", (e) => {
      if (linePath && ["+", "=", "-", "0", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        if (e.key === "0") resetView(); else if (["+", "=", "-"].includes(e.key)) zoomBy(e.key === "-" ? 1 / 1.3 : 1.3);
        else panBy((e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0) * 30, (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0) * 30);
      }
    });
    canvas.addEventListener("pointerdown", (e) => { if (!moving || pointers.size >= 2 || (e.pointerType === "mouse" && e.button !== 0)) return; pointers.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      const before = [...pointers.values()], previous = pointers.get(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) { const after = [...pointers.values()], distance = (a) => Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); const old = distance(before); if (old > 1) zoomBy(distance(after) / old); }
      else if (pointers.size === 1) { const rect = canvas.getBoundingClientRect(); panBy(-(e.clientX - previous[0]) * w / rect.width, -(e.clientY - previous[1]) * h / rect.height); }
    });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(event, (e) => pointers.delete(e.pointerId));
    function restore() {
      if (!dialog) return;
      closeOptions(); clearPointers();
      const previous = dialog; dialog = null;
      if (!disposed && placeholder?.parentNode) { placeholder.replaceWith(box); expand.hidden = false; expand.focus(); }
      previous.remove(); if (!disposed) resize();
    }
    expand.addEventListener("click", () => {
      if (dialog) { dialog.close(); return; }
      closeOptions();
      placeholder = el("div"); placeholder.hidden = true; box.replaceWith(placeholder);
      dialog = el("dialog", "dh-tpopup"); dialog.setAttribute("data-replay-expanded", ""); dialog.setAttribute("aria-label", "Expanded telemetry replay");
      const card = el("div", "dh-tpopup-card fit-managed"), header = el("div", "dh-tpopup-hdr"), title = el("div", "dh-tpopup-title");
      title.appendChild(el("span", "", "TRACK REPLAY")); title.appendChild(el("span", "dh-tpopup-sub", view.primary.circuit || "Telemetry"));
      const close = el("button", "dh-close", "✕"); close.type = "button"; close.autofocus = true; close.setAttribute("aria-label", "Close replay");
      const opened = dialog; close.addEventListener("click", () => opened.close());
      header.append(title, close);
      const body = el("div", "dh-tpopup-body"); body.appendChild(box); card.append(header, body);
      // Share the telemetry dialog's host so Back finds the newest modal first.
      dialog.appendChild(card);
      const host = placeholder.closest("dialog")?.parentNode || document.body;
      host.appendChild(dialog);
      dialog.addEventListener("pointerdown", (e) => { if (e.target === opened) opened.close(); });
      dialog.addEventListener("close", () => { if (dialog === opened) restore(); });
      // pad B's synthetic cancel (pad-menu.js) closes nothing natively (#11166)
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); opened.close(); });
      expand.hidden = true; dialog.showModal(); resize(); close.focus();
    });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    function showSource(loading = false) {
      const available = !!linePath;
      origin.textContent = geometry ? (gpsFit ? "Measured GPS" : "Estimated shared line") : fixed ? "Registered centreline" : available ? "Feed positions" : loading ? "Loading track…" : "Timing only";
      empty.hidden = available;
      empty.textContent = loading ? "Loading track…" : "Position unavailable for this lap";
      canvas.tabIndex = available ? 0 : -1;
      canvas.setAttribute("aria-hidden", String(!available));
      for (const control of [mode, zoom, focus, trail, overlay, zoomIn, zoomOut, resetMap, gestures]) control.disabled = !available;
      const missing = [];
      view.laps.forEach((lane, i) => {
        const absent = geometry ? !(gpsFit && lane.loc?.length > 1) && !models[i] : !(lane.loc?.length > 1);
        focus.options[i].disabled = cells[i].gap.disabled = absent;
        if (absent) missing.push(names[i].code);
      });
      if (available && focus.options[+focus.value]?.disabled) focus.value = String(Array.from(focus.options).findIndex((o) => !o.disabled));
      syncFollow();
      if (available && missing.length) note.textContent += " Position unavailable for " + missing.join(", ") + ".";
      if (view.laps.length > 1) note.textContent += " Gaps use equal estimated distance. Positive values mean behind.";
      if (view.laps.length > 2) note.textContent += " T = throttle, B = brake.";
    }
    const clocks = " Lap clocks aligned, not simultaneous race positions.";
    const widthM = band ? Math.round(band.width / band.unit) : 0;
    const feedHead = () => !linePath ? "Location data unavailable for this lap."
      : fixed ? "Circuit centreline registered to the GPS feed · measured positions keep their lateral offset. Road from the game's " + (band?.name || fixed.name || "circuit") + " circuit."
      : driverOnly() ? "Driver path only · no fixed circuit centreline matched, so no centre guide is drawn. Road width from the game's " + band.name + " circuit (" + widthM + " m, approximate)."
      : band ? "Feed-position replay · road width from the game's " + band.name + " circuit (" + widthM + " m, approximate)."
      : "Feed-position replay · track width unavailable for this circuit.";
    const fallback = () => feedHead() + clocks + (stored ? " Road fitted with the circuit trace saved on this device."
      : pooled && !fixed ? " Road centre estimated from the loaded laps." : "");
    const supported = view.laps.every(supports);
    let waiting = supported, lead = "";   // waiting: the Silverstone geometry has not settled
    const loadingNote = "Loading Silverstone geometry…";
    note.textContent = supported ? loadingNote : fallback();
    showSource(supported);
    if (supported) {
      loadGeometry().then((built) => {
        if (disposed) return;
        models = view.laps.map((lane) => motion(lane, built.data));
        const fit = fitRoad(built.data.center, view.laps.map((lane) => lane.loc));
        const gpsOk = !!(fit && view.laps.some((lane) => lane.loc?.length > 1));
        if (!models.some(Boolean) && !gpsOk) throw new Error("Insufficient telemetry coverage");
        waiting = false; geometry = built.data; gpsFit = gpsOk ? fit : null;
        linePath = gpsFit ? path(built.data.center, true) : built.linePath;
        edges = built.edges; road = built.road; bounds = built.bounds;
        clearPointers(); panX = panY = 0; lastTrailKey = ""; headings.clear(); // Feed offsets and trails use different units.
        note.textContent = gpsFit
          ? "Measured GPS on the Silverstone road · registered to the circuit centreline, so each car keeps its lateral offset. Lap clocks aligned."
          : "Estimated shared line · satellite-derived widths (TUM / OpenStreetMap). Speed-integrated progress anchored to recorded sectors. Not measured lateral positions. Lap clocks aligned.";
        showSource(); resize();
      }).catch(() => {
        if (disposed) return;
        waiting = false; lead = "Width-aware replay unavailable. ";
        note.textContent = lead + fallback();
        showSource(); draw(true);
      });
    }
    // The stored trace arrives after the replay is open. Same feed frame, so the cars and trails do not move.
    // With no located lap there is no car to place, and the Silverstone geometry (metres) brings its own road.
    if (centre && located.length) storedRow(view.primary).then((row) => {
      const next = row && !disposed && !geometry && fitWithTrace(centre.xy, feeds, fitted, row);
      if (!next) return;
      stored = true; useRoad(next); headings.clear();
      note.textContent = waiting ? loadingNote : lead + fallback();
      showSource(waiting);
      draw(true);
    }).catch(() => {});   // the road already drawn stays
    const redraw = () => draw(true);
    // A Dark/Light switch (data-ui-theme / data-ui-contrast on :root) or an OS scheme change under SYSTEM
    // drops the cached palette, so a playing draw(false) picks the new colours up (#11971 R4).
    const onTheme = () => { theme = palette = null; redraw(); };
    let scheme = null, themeObserver = null;
    try { scheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null; } catch (_) { /* harness */ }
    scheme?.addEventListener?.("change", onTheme);
    if (typeof MutationObserver !== "undefined") {
      themeObserver = new MutationObserver(onTheme);
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ui-theme", "data-ui-contrast"] });
    }
    view.laps.forEach((lane) => {
      lane._replayRedraw = redraw;
      if (lane.context) draw(true);
      else lane.contextPromise?.then((ctx) => { lane.context = ctx; draw(true); }, () => {});
    });
    return { element: box, draw, resize, dispose() {
      disposed = true; closeOptions(); clearPointers(); observer?.disconnect(); themeObserver?.disconnect(); scheme?.removeEventListener?.("change", onTheme); if (dialog) { dialog.close(); restore(); }
      for (const lane of view.laps) if (lane._replayRedraw === redraw) delete lane._replayRedraw; // #10292 T2
    } };
  }
  return { supports, validGeometry, feedBand, motion, interpolate, contextAt, sampleLaneAt, trailAt, fitRoad, traceSample, fitWithTrace, poolTrace, create };
})();
Object.freeze(DataTelemetryReplay);
