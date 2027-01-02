/* Apex 26 — GpuTestRun: the one-tap GPU TEST on a real phone (SETTINGS > METRICS > PHONE TEST > GPU TEST).

   The only real-GPU instrument the project has for a handset (docs/notes/PHONE-GPU-TEST-2026-10-21.md;
   the CI Mac is a paravirtual GPU whose frame time does not answer to pixels). One tap starts SoakRun's
   hands-free race (dry Monza, the HELMET camera so the rear mirror is up), PhoneRecorder records it, and
   this module walks fixed PHASES while the car drives, then stops the run and leaves SHARE ready:

     default  the player's own settings (the reference)
     s50/s75/s100  RESOLUTION pinned at 0.5 / 0.75 / 1.0: frame time against pixel count
                   gives the FILL SLOPE on this GPU, no timer needed
     boost         BOOST on at the start of the measure window (the session's FIRST deploy: the soak never
                   boosts): the first deploy's worst frame and the programs / pipelines built in its first
                   BOOST_WINDOW_MS. Set directly, not tapped, so a stall here is the render side; none here
                   with a stall on a real tap points at the touch / audio-unlock path instead.
     mirrorOff     HUD > MIRROR OFF at the player's scale: what the mirror pass costs here
                   (mirrorMs: null unless the default phase drew the mirror and this one did not)
     again         the default once more: drift (heat, throttling) between the first and last phase

   SAME ROAD (#15635 M10). mirrorOff and again wait until the car is back on the stretch the default phase measured
   (at most RETURN_MS), and mirrorMs / driftMs compare only the road both phases drove, BIN_M metres at a time; the
   phases sit in lap order so the wait is short. No shared road is null, with the reason in mirrorTrack / driftTrack.

   LIMITED BY THE SCREEN (#16430). When the sweep's medians agree within PINNED_MS the screen sets the frame time, not
   the pixels: `fill` says so instead of a zero slope, and RAMP phases follow, raising the DPR boost step by step until
   more than LATE_SHARE of the frames come late. `headroom.score` is the largest picture, in megapixels, that still kept
   up: it can move on a phone that holds 60 throughout. atLeast: nothing ever came late, so the true figure is higher.

   HELD AT 30 (#16683). iOS Low Power Mode calls the page back 30 times a second, so at a 60 target every frame reads late
   at every size. screenHold() tells that from a phone too slow for 60 by the CPU and GPU time at the smallest picture; a
   row that cannot tell says so. Neither gets a score. A step with no frame drawn (paused throughout) is in `notMeasured`.

   Quality tier and resolution are held from before the race starts (holdQuality), so the governor cannot trade
   picture for frame rate mid-run; each phase stores both at its start and end with the number of changes, and the
   mean CPU time of the SPANS (watch). A phase's frames are frames DRAWN (RenderRate.drawCount), not rAF callbacks: a 30 or
   45 render rate skips some; `callbacks` and `renderRate` keep the screen's side of it (#15635 M11).

   Each phase settles SETTLE_MS, then measures MEASURE_MS: missed refreshes, rAF interval p50/p95/p99, the GPU timer when the
   device has one (EXT_disjoint_timer_query_webgl2 / WebGPU timestamp-query, via the bound backend's
   gpuTimer — most phones report it unsupported, which is itself the answer), and the program links and
   render pipelines the page created. three's compileAsync and WGX's warm path call
   createRenderPipelineAsync, not the sync method, so both are counted (a non-zero count mid-race is a
   first-draw hitch). Every setting it
   touches (render scale, auto-res, tier hold, DPR boost, mirror mode) is restored when the run ends, however it ends. */
const GpuTestRun = (function () {
  "use strict";

  const SETTLE_MS = 5000, MEASURE_MS = 20000, BOOST_WINDOW_MS = 2000, RETURN_MS = 120000, CALLS_MS = 1000;
  const BIN_M = 100, BIN_FRAMES = 5, MIN_BINS = 3;   // a stretch bin needs BIN_FRAMES in both phases, a comparison MIN_BINS bins
  const PINNED_MS = 0.5, LATE_SHARE = 0.05, RAMP_DPR = [1.75, 2, 2.25, 2.5, 2.75, 3], RAMP_SETTLE_MS = 2500, RAMP_MEASURE_MS = 8000;
  const PHASES = [
    { id: "default", stretch: true }, { id: "boost", boost: true }, { id: "s50", scale: 0.5 }, { id: "mirrorOff", mirror: "off", stretch: true },
    { id: "s75", scale: 0.75 }, { id: "s100", scale: 1.0 }, { id: "again", stretch: true },
  ];
  const SWEEP_MIN = PHASES.filter((p) => p.scale).reduce((a, b) => (b.scale < a.scale ? b : a)).id;   // "s50"
  const soakBoost = (on) => { try { return typeof SoakRun !== "undefined" && SoakRun.boost ? SoakRun.boost(on) : false; } catch (_) { return false; } };
  const TOTAL_MIN = Math.ceil((0.8 + (PHASES.length * (SETTLE_MS + MEASURE_MS) + RAMP_DPR.length * (RAMP_SETTLE_MS + RAMP_MEASURE_MS)) / 60000) * 10) / 10;   // the waits for the default stretch: ~20 s each on a Monza lap

  function r2(n) { return PerfSpans.r2(n); }
  function pct(sorted, q) { return PerfSpans.pct(sorted, q); }
  // gpu.mean: a browser may round each GPU reading to 1 ms, and then only the average of many shows less (#16442).
  // One phase's numbers from its raw samples. Pure: tests/unit/gpu-test-run.test.mjs.
  function phaseStats(deltas, gpuMs, counts) {
    const d = deltas.slice().sort((a, b) => a - b), gp = gpuMs.filter((x) => x >= 0).sort((a, b) => a - b);
    const sum = d.reduce((a, b) => a + b, 0);
    return Object.assign({ frames: d.length }, BenchSummary.pacing(d), { p50: r2(pct(d, 0.5)), p95: r2(pct(d, 0.95)), p99: r2(pct(d, 0.99)), max: r2(d.length ? d[d.length - 1] : null),
      fps: d.length ? r2(1000 * d.length / sum) : null, over50: d.length ? r2(100 * BenchSummary.overs(d).n50 / d.length) : null,
      gpu: gp.length ? { n: gp.length, mean: Math.round(gp.reduce((a, b) => a + b, 0) / gp.length * 1000) / 1000, p50: r2(pct(gp, 0.5)), p95: r2(pct(gp, 0.95)) } : null,
      links: counts.links, pipes: counts.pipes });
  }
  // Least-squares fit of frame p50 (ms) against the scaled pixel fraction (scale²) over the sweep phases:
  // slope = ms a full-resolution frame spends on pixels, intercept = everything else. Medians within PINNED_MS of each
  // other are the screen's clock, not the GPU's: a zero slope there would say "pixels are free" (#16430). Pure.
  function fillSlope(rows) {
    const pts = rows.filter((r) => r && r.scale > 0 && r.p50 > 0).map((r) => [r.scale * r.scale, r.p50]);
    if (pts.length < 2) return null;
    const ms = pts.map((p) => p[1]);
    if (Math.max(...ms) - Math.min(...ms) <= PINNED_MS) return { limited: rows.every((r) => r.late > LATE_SHARE || r.late === null) ? "late at every picture size" : "limited by the screen", msPerFullFrame: null, interceptMs: null, points: pts.length };
    const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
    const sxx = pts.reduce((a, p) => a + (p[0] - mx) * (p[0] - mx), 0);
    if (!(sxx > 0)) return null;
    const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx;
    return { msPerFullFrame: r2(slope), interceptMs: r2(my - slope * mx), points: n };
  }

  // The share of frames that came later than the render rate allows: one refresh at 60, two at 45 or 30. Pure.
  function lateShare(deltas, rate) {
    const allowed = rate > 0 && rate < 60 ? 2 : 1;
    return deltas.length ? deltas.filter((d) => BenchSummary.missed(d) >= allowed).length / deltas.length : null;
  }
  // rows: { px, late }, one per phase with a known picture size. The score is the largest picture below the first that
  // came late; a size measured twice counts by its worse reading. late null is a size not measured: no score when it is
  // smaller than the first late one, where the answer may lie. Pure.
  function headroom(rows) {
    const by = new Map();
    for (const r of rows) if (r && r.px > 0 && r.late !== null) by.set(r.px, Math.max(r.late, by.has(r.px) ? by.get(r.px) : 0));
    const sizes = [...by].sort((a, b) => a[0] - b[0]), steps = sizes.map(([px, late]) => ({ mpx: r2(px / 1e6), late: Math.round(late * 1000) / 1000 }));
    if (!steps.length) return { score: null, unit: "megapixels", atLeast: false, missedAt: null, steps, why: "no picture size" };
    const i = steps.findIndex((x) => x.late > LATE_SHARE);
    const gap = i < 0 ? [] : rows.filter((r) => r && r.late === null && r.px > 0 && r.px < sizes[i][0] && !by.has(r.px));
    if (gap.length) return { score: null, unit: "megapixels", atLeast: false, missedAt: steps[i].mpx, steps,
      why: "a picture smaller than the first late one was not measured (" + gap.map((r) => r.id).join(", ") + ")" };
    return { score: i < 0 ? steps[steps.length - 1].mpx : i ? steps[i - 1].mpx : 0, unit: "megapixels", atLeast: i < 0, missedAt: i < 0 ? null : steps[i].mpx, steps,
      why: i === 0 ? "frames already come late at the smallest picture" : null };
  }

  // rows: the sweep's phases. null, or why the callbacks sat at 30 a second at every size under a higher target: the screen
  // is held there (the smallest picture's CPU and GPU time fit one refresh together), or the row cannot tell. Time over the
  // budget is a slow phone: null. iOS GPU time reads too long (relative), so there only a short one is evidence; WGX and GLX
  // time part of the frame (whole: false), so there only a long one is. The middle frame says 30, as one stall lowers the
  // callback average. Pure.
  function screenHold(rows, whole) {
    const seen = rows.filter((r) => r.late !== null), least = seen.find((r) => r.id === SWEEP_MIN);
    const target = (r) => (r.renderRate && r.renderRate.end.tier) || 60;
    if (!least || !seen.every((r) => r.callbacks && r.callbacks.fps <= 31.5 && Math.abs(1000 / r.p50 - 30) <= 1.5 && target(r) > 30)) return null;
    const budget = 1000 / target(least), cpu = least.spans && least.spans.frame.n ? least.spans.frame.mean : null, gpu = least.gpu ? least.gpu.mean : null;
    if (cpu >= budget || (gpu >= budget && least.gpu.scale !== "relative")) return null;
    return whole && cpu !== null && gpu !== null && least.gpu.n >= 10 && cpu + gpu < budget
      ? { limited: "held at 30 by the screen", why: "the screen is being held at 30 updates a second. Low Power Mode may be on: turn it off and run again" }
      : { limited: "at 30 at every picture size", why: "every picture size ran at 30 updates a second, and this run cannot tell a screen held at 30 (Low Power Mode) from a phone too slow for more. Turn Low Power Mode off and run again" };
  }

  // Where the player is: { s, total } along the lap, or null when no race is up. The reader comes from BenchRun.create
  // (locate). It labels a measurement; nothing drives by it.
  let _place = null, _canvas = null;
  function where() {
    try { const { s, total } = _place(); return Number.isFinite(s) && total > 0 ? { s, total } : null; } catch (_) { return null; }
  }
  // A paused game draws nothing: the gap across a pause is not a frame.
  const paused = () => attempt(() => _place().paused === true, false);
  const ahead = (from, to, total) => ((to - from) % total + total) % total;
  // b less a in ms per frame over the road both drove: the mean over shared bins of the difference in bin medians, so
  // a phase that sat longer in one corner does not weigh it more. a, b: Map(bin -> intervals). Pure.
  function compareStretch(a, b) {
    const out = { ms: null, sharedM: 0, frames: [0, 0], why: null };
    if (!a || !b || !a.size || !b.size) { out.why = "no track position"; return out; }
    let sum = 0, n = 0;
    const med = (l) => pct(l.slice().sort((x, y) => x - y), 0.5);
    for (const [bin, da] of a) {
      const db = b.get(bin);
      if (!db || da.length < BIN_FRAMES || db.length < BIN_FRAMES) continue;
      sum += med(db) - med(da); n++; out.frames[0] += da.length; out.frames[1] += db.length;
    }
    out.sharedM = n * BIN_M;
    if (n < MIN_BINS) out.why = "too little shared road"; else out.ms = r2(sum / n);
    return out;
  }

  let _run = null, _last = { state: "idle" };
  const backend = () => (typeof GLX !== "undefined" ? GLX : null);   // the façade forwards to the bound backend (TLX / WGX / GLX)
  function log(msg) { try { Log.info("game", "GpuTestRun " + msg); } catch (_) { /* Log not loaded */ } }

  // Counts program links and render pipelines while the run is up (prototype wraps, removed at the end).
  // The sync and async WebGPU creates share `pipes`: three r186's compileAsync passes a flag into
  // getForRender and then calls createRenderPipelineAsync, and WGX's warm path does the same. Wrapping
  // only the sync method left that hitch at 0 in the share file.
  function hookCounts(c) {
    const undo = [];
    const wrap = (proto, name, key) => {
      if (!proto || typeof proto[name] !== "function") return;
      const o = proto[name];
      proto[name] = function () { c[key]++; return o.apply(this, arguments); };
      undo.push(() => { proto[name] = o; });
    };
    try { wrap(typeof WebGL2RenderingContext !== "undefined" ? WebGL2RenderingContext.prototype : null, "linkProgram", "links"); } catch (_) { /* no WebGL2 */ }
    try {
      const gd = typeof GPUDevice !== "undefined" ? GPUDevice.prototype : null;
      wrap(gd, "createRenderPipeline", "pipes");
      wrap(gd, "createRenderPipelineAsync", "pipes");
    } catch (_) { /* no WebGPU */ }
    return () => undo.forEach((f) => { try { f(); } catch (_) { /* already gone */ } });
  }

  // iOS times a GPU frame it also overlaps: 45 to 97 ms for a 16.7 ms frame. There a GPU ms compares with another from
  // the same phone and is no frame cost (#16430).
  function relativeGpu() {
    return attempt(() => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), false);   // iPadOS reports as a Mac
  }
  const attempt = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (_) { return d; } };
  // Hold quality tier, resolution and DPR boost for a timed run; end() puts back what the player had, once.
  // Take it before the race starts: entry frames are the governor's first evidence.
  function holdQuality() {
    const B = backend();
    const was = { hold: attempt(() => PerfGov.tierHold(), false), autoRes: attempt(() => PerfGov.autoRes(), true),
      scale: attempt(() => B.getRenderScale(), 1), boost: attempt(() => B.getDprBoost(), null) };
    attempt(() => PerfGov.setTierHold(true)); attempt(() => PerfGov.setAutoRes(false));
    let held = true;
    return { scale: was.scale, boost: was.boost, end() {
      if (!held) return;
      held = false;
      attempt(() => { if (was.boost !== null && B.getDprBoost() !== was.boost) B.setDprBoost(was.boost); });
      attempt(() => { B.setRenderScale(was.scale); });
      attempt(() => PerfGov.setAutoRes(was.autoRes)); attempt(() => PerfGov.setTierHold(was.hold));
    } };
  }
  // The canvas's pixels, which are the rendered picture at scale 1 (below it an upscaler may keep the canvas full size).
  const canvasPx = () => attempt(() => { const c = _canvas(); return c.width * c.height; }, 0) || 0;
  // The RAMP: each DPR boost above the player's that this screen can show. None where the renderer has no boost (WGX).
  function rampSteps(was) {
    const B = backend(), top = attempt(() => window.devicePixelRatio, 0) || 0;
    if (!B || typeof B.setDprBoost !== "function" || was === null) return [];
    return RAMP_DPR.filter((n) => n > was && n <= top).map((n) => ({ id: "ramp " + n, scale: 1, dpr: n }));
  }
  // Frames the game has drawn since boot; null where the page has no RenderRate, and callbacks are counted instead.
  const drawCount = () => attempt(() => RenderRate.drawCount(), null);
  const rateState = () => attempt(() => RenderRate.state(), null);
  const rateMode = (s) => ({ mode: s.mode, tier: s.tier, drift: s.drift, half: s.half, active: s.active });
  // What one measured window ran at, and its CPU cost. note() every frame counts tier / resolution changes; end()
  // gives { quality: { held, start, end, changes }, spans, callbacks: { n, fps }, renderRate: { start, end, drawn, skipped } }.
  const SPANS = ["frame", "physics", "render", "hud"];
  function watch() {
    const B = backend(), tier = () => attempt(() => PerfGov.tier(), null), scale = () => attempt(() => B.getRenderScale(), null);
    // px: RESOLUTION's MAX and HIGH are both scale 1, and only the canvas tells them apart (#16430).
    const read = () => Object.assign({ tier: tier(), scale: r2(scale()), autoRes: attempt(() => PerfGov.autoRes(), null) }, canvasPx() ? { px: canvasPx() } : null);
    const start = read(), held = attempt(() => PerfGov.tierHold(), false);
    let t = tier(), s = scale(), changes = 0, n = 0;
    const t0 = performance.now(), rate0 = rateState();
    // The recorder has spans on in a race; a garage leg has no recorder.
    const wasOn = PerfSpans.isOn(); if (!wasOn) PerfSpans.on(true);
    const before = PerfSpans.stats();
    function note() {
      n++;
      quality();
    }
    function quality() {
      const t1 = tier(), s1 = scale();
      if (t1 !== t || s1 !== s) { changes++; t = t1; s = s1; }
    }
    return { note, end() {
      quality();
      const ms = performance.now() - t0, rate1 = rateState();
      const after = PerfSpans.stats(), spans = { unit: "CPU ms" };   // `render` is the JS that builds and submits the frame, not GPU time
      if (!wasOn) PerfSpans.on(false);
      for (const k of SPANS) {
        const a = after[k], b = before[k] || { n: 0, mean: 0 }, n = a ? a.n - b.n : 0;
        spans[k] = n > 0 ? { n, mean: Math.round((a.n * a.mean - b.n * b.mean) / n * 1000) / 1000 } : { n: 0, mean: null };
      }
      return { quality: { held, start, end: read(), changes }, spans, callbacks: { n, fps: ms > 0 ? r2(1000 * n / ms) : null },
        renderRate: rate0 && rate1 ? { start: rateMode(rate0), end: rateMode(rate1), drawn: rate1.drawn - rate0.drawn, skipped: rate1.skipped - rate0.skipped } : null };
    } };
  }

  function apply(ph, saved) {
    const B = backend();
    attempt(() => PerfGov.setAutoRes(false));   // each phase: leaving photo mode or a RESOLUTION pick turns it back on
    if (ph.dpr) attempt(() => B.setDprBoost(ph.dpr));   // holdQuality's end() puts the player's back
    try { if (B && B.setRenderScale) B.setRenderScale(ph.scale || saved.scale); } catch (_) { /* backend refused */ }
    const mp = typeof MirrorPass !== "undefined" && MirrorPass.instance ? MirrorPass.instance() : null;
    try { if (mp) mp.setMode(ph.mirror || saved.mirror); } catch (_) { /* mirror absent */ }
  }

  // What the mirror DID in a measure window, not the mode asked for: AUTO can decide not to draw, and a saved
  // OFF never does (#15256). drawing() is read every frame; state() allocates, so its draw count only at the edges.
  function mirrorSeen(r, last) {
    try {
      const mp = MirrorPass.instance(), m = r.mirror;
      if (mp.drawing()) m.on++; else m.off++;
      if (m.from === null) m.from = mp.state().drawn;
      if (last) m.draws = mp.state().drawn - m.from;
    } catch (_) { r.mirror.off = r.mirror.on = 0; r.mirror.draws = null; }
  }
  // true: up on every frame, with fresh draws; false: never up, no draw; null: mixed or unknown.
  function mirrorDrew(m) {
    if (m.draws === null || !(m.on + m.off)) return null;
    return m.draws > 0 && !m.off ? true : m.draws === 0 && !m.on ? false : null;
  }
  const newMirror = () => ({ on: 0, off: 0, from: null, draws: null });

  function gpuObservation(B, at) {
    try {
      const timer = B && B.gpuTimer ? B.gpuTimer() : null;
      if (!timer || !timer.supported) return { state: "unsupported" };
      if (!timer.on) return { state: "timer inactive" };
      if (!Number.isFinite(timer.samples)) return { state: "freshness unavailable" };
      // WGX's older metadata gives source-sample age; other timers publish
      // the accepted resolution time. Neither cached duration alone is new.
      const sampleAt = Number.isFinite(timer.sampleAt) ? timer.sampleAt
        : Number.isFinite(timer.sampleAgeMs) && timer.sampleAgeMs >= 0 ? at - timer.sampleAgeMs : -1;
      const ms = B.gpuMs ? B.gpuMs() : -1;
      if (!(timer.samples > 0 && sampleAt >= 0 && Number.isFinite(ms) && ms >= 0)) return { state: "no fresh sample" };
      return { state: "resolved", key: timer.samples, sampleAt, ms };
    } catch (_) { return { state: "freshness unavailable" }; }
  }

  // The GPU readings that arrive in one measured window. A reading the timer already held when the window opened, or one
  // that was resolved before it, is not the window's. It turns the GPU timer on where nothing else has; end() undoes that.
  function gpuReader() {
    const B = backend(), was = gpuObservation(B, 0).state === "timer inactive";
    const set = (on) => { if (was) try { B.gpuTimer(on); } catch (_) { /* no timer */ } };
    set(true);
    const t0 = performance.now(), first = gpuObservation(B, t0), ms = [];
    let seen = first.key, state = first.state;
    return { ms, end: () => set(false), note(keep = true) {
      const now = gpuObservation(B, performance.now());
      state = now.state;
      if (!now.key || now.key === seen) return;
      seen = now.key;
      if (keep && now.sampleAt >= t0) ms.push(now.ms);
    }, sampling: () => ({ state: ms.length ? "fresh" : state === "resolved" ? "no fresh sample" : state, basis: "resolved-during-window" }) };
  }
  // three's timer adds up every pass; the others time the lit pass, or from the main pass on.
  const wholeGpu = () => attempt(() => !!backend().__tlx, false);
  // phaseStats over a window's own readings, saying how they were sampled and whether they are only relative.
  function windowStats(deltas, reader, counts) {
    const st = phaseStats(deltas, reader.ms, counts);
    st.gpuSampling = reader.sampling();
    reader.end();
    if (st.gpu && relativeGpu()) st.gpu.scale = "relative";
    return st;
  }

  // Draw calls in the last drawn frame, every pass (three only; null elsewhere): the count the CI census can be read against.
  function frameCalls() {
    const n = attempt(() => backend().__tlx.renderer.info.render.drawCalls, null);
    return Number.isFinite(n) ? n : null;
  }
  // May this phase's window open? A `stretch` phase waits for the car to be on the first quarter of the default's road.
  function onStretch(r, ph, age) {
    const d = r.road, p = where();
    if (!ph.stretch || !d || !p || age >= SETTLE_MS + RETURN_MS) return true;
    return ahead(d.from, p.s, p.total) <= d.len / 4;
  }

  function tick(ts) {
    const r = _run;
    if (!r) return;
    r.raf = requestAnimationFrame(tick);
    try { step(r, ts); } catch (e) { log("threw " + (e && e.message)); finish("error"); }   // never leave the holds on
  }
  function step(r, ts) {
    const st = typeof SoakRun !== "undefined" ? SoakRun.status() : null;
    if (!st || st.state === "done" || st.state === "idle") { finish(st && st.reason ? "soak-" + st.reason : "soak-ended"); return; }
    if (st.state !== "racing") return;
    const now = performance.now();
    if (r.i < 0) { r.i = 0; r.phaseAt = now; apply(r.phases[0], r.saved); r.prev = 0; }
    const ph = r.phases[r.i], settleMs = ph.dpr ? RAMP_SETTLE_MS : SETTLE_MS, measureMs = ph.dpr ? RAMP_MEASURE_MS : MEASURE_MS, age = now - r.phaseAt;
    const draw = drawCount(), drew = draw === null || draw !== r.draw;
    r.draw = draw;
    const idle = paused();
    if (idle) r.prev = 0;
    if (r.openAt === null && age >= settleMs && onStretch(r, ph, age)) {
      if (ph.dpr && !(canvasPx() > r.fullPx)) { nextPhase(r, now); return; }   // the cap did not move: no new picture to time
      r.openAt = now;
    }
    const over = r.openAt !== null && now - r.openAt >= measureMs;
    if (r.openAt !== null) {
      const p = where();
      if (drew && r.prev) {
        r.deltas.push(ts - r.prev);
        if (p && ph.stretch) { const b = Math.floor(p.s / BIN_M), l = r.bins.get(b); if (l) l.push(ts - r.prev); else r.bins.set(b, [ts - r.prev]); }
      }
      if (p) {
        if (r.track) { const step = ahead(r.track.at, p.s, p.total); if (step < p.total / 2) r.track.len += step; r.track.at = p.s; }
        else r.track = { from: p.s, at: p.s, len: 0 };
      }
      if (now - r.callsAt >= CALLS_MS) { r.callsAt = now; const n = frameCalls(); if (n !== null) r.calls.push(n); }
      if (r.watch) r.watch.note();
      mirrorSeen(r, over);
      if (!r.measuring) {
        // Establish this window after settling: exclude a retained result
        // even when a previous phase or an enclosing capture kept timing on.
        r.measuring = true; r.gpu = gpuReader();
        r.c0 = { links: r.counts.links, pipes: r.counts.pipes };
        r.watch = watch();
        if (ph.boost) { soakBoost(true); r.boost = { at: now, maxMs: 0, deployed: false, links: null, pipes: null }; }
      } else r.gpu.note();
    }
    if (r.boost && r.boost.links === null && r.measuring) {
      const b = r.boost;
      if (now - b.at <= BOOST_WINDOW_MS) {
        if (r.deltas.length > 1) b.maxMs = Math.max(b.maxMs, r.deltas[r.deltas.length - 1]);
        if (!b.deployed) b.deployed = soakBoost();
      } else {
        b.links = r.counts.links - r.c0.links; b.pipes = r.counts.pipes - r.c0.pipes;
      }
    }
    if (drew && !idle) r.prev = ts;
    if (over) {
      const B = backend();
      const row = Object.assign({ id: ph.id, scale: r2(B && B.getRenderScale ? B.getRenderScale() : null),
        mirror: ph.mirror || r.saved.mirror, mirrorDrew: mirrorDrew(r.mirror), tier: (() => { try { return PerfGov.tier(); } catch (_) { return null; } })() },
      windowStats(r.deltas, r.gpu, { links: r.counts.links - (r.c0 ? r.c0.links : 0), pipes: r.counts.pipes - (r.c0 ? r.c0.pipes : 0) }), r.watch ? r.watch.end() : null,
      { frameBasis: draw === null ? "callbacks" : "drawn", drawCallsPerFrame: r2(PerfSpans.medianMean(r.calls)),
        track: r.track ? { fromM: Math.round(r.track.from), lenM: Math.round(r.track.len), waitedMs: Math.round(r.openAt - r.phaseAt - settleMs) } : null });
      noteLoad(r, ph, row);
      if (ph.stretch) { r.stretch[ph.id] = r.bins; if (!r.road && r.track) r.road = r.track; }
      if (r.boost) {
        row.boost = { deployed: r.boost.deployed, firstMaxMs: r2(r.boost.maxMs), windowMs: BOOST_WINDOW_MS, links: r.boost.links, pipes: r.boost.pipes };
        r.boost = null; soakBoost(false);
      }
      r.rows.push(row);
      r.deltas = []; r.gpu = null; r.mirror = newMirror(); r.measuring = false; r.c0 = r.watch = null;
      r.openAt = r.track = null; r.bins = new Map(); r.calls = []; r.callsAt = 0;
      nextPhase(r, now);
    }
  }
  const isSweep = (row) => /^s\d+$/.test(row.id);
  // The phase's late share, and its picture size where it is known: sweep phases by scale off s100's canvas, ramp steps by their own.
  function noteLoad(r, ph, row) {
    const rate = attempt(() => RenderRate.state().tier, 60), share = lateShare(r.deltas, rate);
    row.late = share === null ? null : Math.round(share * 1000) / 1000;
    if (ph.dpr || ph.scale === 1) r.fullPx = canvasPx();
    if (ph.dpr) r.loads.push({ id: ph.id, px: r.fullPx, late: share });
    else if (ph.scale) r.sweep.push({ id: ph.id, scale: ph.scale, late: share });
    if (ph.scale === 1 && !ph.dpr) r.sweepPx = r.fullPx;
  }
  const loads = (r) => r.sweep.map((x) => ({ id: x.id, px: Math.round(r.sweepPx * x.scale * x.scale), late: x.late })).concat(r.loads);
  // After the fixed phases: the ramp, if the screen hid the sweep's answer and the full picture still kept up. It stops at the first late step.
  function nextPhase(r, now) {
    r.i++;
    if (r.i === PHASES.length) {
      const fill = fillSlope(r.rows.filter(isSweep)), h = headroom(loads(r));
      if (fill && fill.limited && h.atLeast && !screenHold(r.rows.filter(isSweep), wholeGpu())) r.phases = r.phases.concat(rampSteps(r.hold.boost));
    } else if (r.i > PHASES.length && !headroom(loads(r)).atLeast) r.i = r.phases.length;
    if (r.i >= r.phases.length) { finish("complete"); return; }
    r.phaseAt = now; r.prev = 0;
    apply(r.phases[r.i], r.saved);
  }

  function finish(reason) {
    const r = _run;
    if (!r) return false;
    _run = null;
    if (r.raf) cancelAnimationFrame(r.raf);
    if (r.watch) r.watch.end();
    attempt(() => apply({}, r.saved));
    r.hold.end();   // last: apply() turns auto-res off
    if (r.boost) soakBoost(false);
    r.unhook();
    const B = backend();
    try { if (B && B.gpuTimer) B.gpuTimer(r.saved.gpuOn); } catch (_) { /* no timer */ }
    const vs = (id) => compareStretch(r.stretch.default, r.stretch[id]), off = vs("mirrorOff"), again = vs("again");
    const drew = (id) => (r.rows.find((x) => x.id === id) || {}).mirrorDrew;
    if (drew("default") !== true || drew("mirrorOff") !== false) { off.ms = null; off.why = "the mirror was not drawn in one phase and off in the other"; }
    const sweep = r.rows.filter(isSweep), fill = fillSlope(sweep), head = headroom(loads(r)), held = screenHold(sweep, wholeGpu());
    if (held) { Object.assign(head, { score: null, atLeast: false, missedAt: null, why: held.why }); if (fill && fill.limited) fill.limited = held.limited; }
    const result = { schema: "apex26.gpu-test/1", reason, settleMs: SETTLE_MS, measureMs: MEASURE_MS, gpuTimer: r.timer,
      drive: attempt(() => SoakRun.fingerprint(), null), phases: r.rows, fill, headroom: head, notMeasured: r.rows.filter((x) => x.late === null).map((x) => x.id),
      mirrorMs: off.ms === null ? null : r2(-off.ms), driftMs: again.ms,
      mirrorTrack: { sharedM: off.sharedM, frames: off.frames, why: off.why }, driftTrack: { sharedM: again.sharedM, frames: again.frames, why: again.why },
      firstBoost: (() => { const b = r.rows.find((x) => x.id === "boost"); return b && b.boost ? b.boost : null; })() };
    try { if (typeof PhoneRecorder !== "undefined" && PhoneRecorder.attach) PhoneRecorder.attach("gpuTest", result); } catch (_) { /* recorder gone */ }
    try { if (typeof SoakRun !== "undefined" && SoakRun.active()) SoakRun.stop("gpu-test-" + reason); } catch (_) { /* soak gone */ }
    _last = { state: "done", reason, phases: r.rows.length };
    log("end " + reason + " phases " + r.rows.length);
    if (r.onDone) try { r.onDone(result); } catch (_) { /* UI gone */ }
    return true;
  }

  function start(opts) {
    opts = opts || {};
    if (_run || typeof SoakRun === "undefined" || SoakRun.active()) return Promise.resolve(false);
    const B = backend();
    const mp = typeof MirrorPass !== "undefined" && MirrorPass.instance ? MirrorPass.instance() : null;
    const hold = holdQuality();
    const saved = { scale: hold.scale,
      mirror: (() => { try { return mp ? mp.state().mode : "auto"; } catch (_) { return "auto"; } })(),
      gpuOn: (() => { try { return !!(B && B.gpuTimer && B.gpuTimer().on); } catch (_) { return false; } })() };
    let timer = null;
    try { timer = B && B.gpuTimer ? B.gpuTimer(true) : null; } catch (_) { timer = null; }
    const counts = { links: 0, pipes: 0 };
    const run = _run = { raf: 0, i: -1, phaseAt: 0, prev: 0, deltas: [], gpu: null, mirror: newMirror(), rows: [], measuring: false, c0: null, watch: null,
      draw: null, openAt: null, track: null, road: null, bins: new Map(), stretch: {}, calls: [], callsAt: 0, phases: PHASES.slice(), sweep: [], sweepPx: 0, loads: [], fullPx: 0, hold, saved, counts,
      timer: timer ? { supported: !!timer.supported } : { supported: false }, unhook: hookCounts(counts), onDone: opts.onDone || null };
    _last = { state: "starting" };
    log("start " + PHASES.length + " phases");
    let started;
    try { started = SoakRun.start({ minutes: TOTAL_MIN + 1 + 2 * RETURN_MS / 60000, weather: "dry", cam: "helmet", markS: MEASURE_MS / 1000 }); }
    catch (_) { finish("soak-failed"); return Promise.resolve(false); }
    return Promise.resolve(started).then((ok) => {
      if (_run !== run) return false;
      if (!ok) { finish("soak-refused"); return false; }
      run.raf = requestAnimationFrame(tick);
      return true;
    }, () => { if (_run === run) finish("soak-failed"); return false; });
  }

  return {
    locate(read, canvas) { _place = read; _canvas = canvas || null; },
    PHASES, SETTLE_MS, MEASURE_MS, BOOST_WINDOW_MS, RETURN_MS, BIN_M, TOTAL_MIN, RAMP_DPR, RAMP_SETTLE_MS, RAMP_MEASURE_MS, LATE_SHARE, phaseStats, gpuReader, windowStats, fillSlope, lateShare, headroom, screenHold, relativeGpu, compareStretch, hookCounts, holdQuality, watch, drawCount,
    start, stop: () => finish("stopped"), active: () => !!_run,
    status: () => Object.assign({}, _last, _run ? { state: _run.i < 0 ? "starting" : "phase " + (_run.i + 1) + "/" + _run.phases.length + " " + _run.phases[_run.i].id } : null),
  };
})();

Object.freeze(GpuTestRun);
