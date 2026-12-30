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

   Quality tier and resolution are held from before the race starts (holdQuality), so the governor cannot trade
   picture for frame rate mid-run; each phase stores both at its start and end with the number of changes, and the
   mean CPU time of the SPANS (watch).

   Each phase settles SETTLE_MS, then measures MEASURE_MS: missed refreshes, rAF interval p50/p95/p99, the GPU timer when the
   device has one (EXT_disjoint_timer_query_webgl2 / WebGPU timestamp-query, via the bound backend's
   gpuTimer — most phones report it unsupported, which is itself the answer), and the program links and
   render pipelines the page created. three's compileAsync and WGX's warm path call
   createRenderPipelineAsync, not the sync method, so both are counted (a non-zero count mid-race is a
   first-draw hitch). Every setting it
   touches (render scale, auto-res, tier hold, DPR boost, mirror mode) is restored when the run ends, however it ends. */
const GpuTestRun = (function () {
  "use strict";

  const SETTLE_MS = 5000, MEASURE_MS = 20000, BOOST_WINDOW_MS = 2000;
  const PHASES = [
    { id: "default" }, { id: "boost", boost: true }, { id: "s50", scale: 0.5 }, { id: "s75", scale: 0.75 }, { id: "s100", scale: 1.0 },
    { id: "mirrorOff", mirror: "off" }, { id: "again" },
  ];
  const soakBoost = (on) => { try { return typeof SoakRun !== "undefined" && SoakRun.boost ? SoakRun.boost(on) : false; } catch (_) { return false; } };
  const TOTAL_MIN = Math.ceil(PHASES.length * (SETTLE_MS + MEASURE_MS) / 60000 * 10) / 10 + 0.2;

  function r2(n) { return PerfSpans.r2(n); }
  function pct(sorted, q) { return PerfSpans.pct(sorted, q); }
  // One phase's numbers from its raw samples. Pure: tests/unit/gpu-test-run.test.mjs.
  function phaseStats(deltas, gpuMs, counts) {
    const d = deltas.slice().sort((a, b) => a - b), gp = gpuMs.filter((x) => x >= 0).sort((a, b) => a - b);
    const sum = d.reduce((a, b) => a + b, 0);
    return Object.assign({ frames: d.length }, BenchSummary.pacing(d), { p50: r2(pct(d, 0.5)), p95: r2(pct(d, 0.95)), p99: r2(pct(d, 0.99)), max: r2(d.length ? d[d.length - 1] : null),
      fps: d.length ? r2(1000 * d.length / sum) : null, over50: d.length ? r2(100 * BenchSummary.overs(d).n50 / d.length) : null,
      gpu: gp.length ? { n: gp.length, p50: r2(pct(gp, 0.5)), p95: r2(pct(gp, 0.95)) } : null,
      links: counts.links, pipes: counts.pipes });
  }
  // Least-squares fit of frame p50 (ms) against the scaled pixel fraction (scale²) over the sweep phases:
  // slope = ms a full-resolution frame spends on pixels, intercept = everything else. Pure.
  function fillSlope(rows) {
    const pts = rows.filter((r) => r && r.scale > 0 && r.p50 > 0).map((r) => [r.scale * r.scale, r.p50]);
    if (pts.length < 2) return null;
    const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
    const sxx = pts.reduce((a, p) => a + (p[0] - mx) * (p[0] - mx), 0);
    if (!(sxx > 0)) return null;
    const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx;
    return { msPerFullFrame: r2(slope), interceptMs: r2(my - slope * mx), points: n };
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

  const attempt = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (_) { return d; } };
  // Hold quality tier, resolution and DPR boost for a timed run; end() puts back what the player had, once.
  // Take it before the race starts: entry frames are the governor's first evidence.
  function holdQuality() {
    const B = backend();
    const was = { hold: attempt(() => PerfGov.tierHold(), false), autoRes: attempt(() => PerfGov.autoRes(), true),
      scale: attempt(() => B.getRenderScale(), 1), boost: attempt(() => B.getDprBoost(), null) };
    attempt(() => PerfGov.setTierHold(true)); attempt(() => PerfGov.setAutoRes(false));
    let held = true;
    return { scale: was.scale, end() {
      if (!held) return;
      held = false;
      attempt(() => { if (was.boost !== null && B.getDprBoost() !== was.boost) B.setDprBoost(was.boost); });
      attempt(() => { B.setRenderScale(was.scale); });
      attempt(() => PerfGov.setAutoRes(was.autoRes)); attempt(() => PerfGov.setTierHold(was.hold));
    } };
  }
  // What one measured window ran at, and its CPU cost. note() every frame counts tier / resolution changes; end()
  // gives { quality: { held, start, end, changes }, spans }.
  const SPANS = ["frame", "physics", "render", "hud"];
  function watch() {
    const B = backend(), tier = () => attempt(() => PerfGov.tier(), null), scale = () => attempt(() => B.getRenderScale(), null);
    const read = () => ({ tier: tier(), scale: r2(scale()), autoRes: attempt(() => PerfGov.autoRes(), null) });
    const start = read(), held = attempt(() => PerfGov.tierHold(), false);
    let t = tier(), s = scale(), changes = 0;
    // The recorder has spans on in a race; a garage leg has no recorder.
    const wasOn = PerfSpans.isOn(); if (!wasOn) PerfSpans.on(true);
    const before = PerfSpans.stats();
    function note() {
      const t1 = tier(), s1 = scale();
      if (t1 !== t || s1 !== s) { changes++; t = t1; s = s1; }
    }
    return { note, end() {
      note();
      const after = PerfSpans.stats(), spans = { unit: "CPU ms" };   // `render` is the JS that builds and submits the frame, not GPU time
      if (!wasOn) PerfSpans.on(false);
      for (const k of SPANS) {
        const a = after[k], b = before[k] || { n: 0, mean: 0 }, n = a ? a.n - b.n : 0;
        spans[k] = n > 0 ? { n, mean: Math.round((a.n * a.mean - b.n * b.mean) / n * 1000) / 1000 } : { n: 0, mean: null };
      }
      return { quality: { held, start, end: read(), changes }, spans };
    } };
  }

  function apply(ph, saved) {
    const B = backend();
    attempt(() => PerfGov.setAutoRes(false));   // each phase: leaving photo mode or a RESOLUTION pick turns it back on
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
    if (r.i < 0) { r.i = 0; r.phaseAt = now; apply(PHASES[0], r.saved); r.prev = 0; }
    const ph = PHASES[r.i], age = now - r.phaseAt;
    if (r.prev && age >= SETTLE_MS) {
      r.deltas.push(ts - r.prev);
      if (r.watch) r.watch.note();
      mirrorSeen(r, age >= SETTLE_MS + MEASURE_MS);
      const B = backend();
      const sample = gpuObservation(B, now);
      r.gpuState = sample.state === "resolved" ? "no fresh sample" : sample.state;
      if (!r.measuring) {
        // Establish this window after settling: exclude a retained result
        // even when a previous phase or an enclosing capture kept timing on.
        r.measuring = true; r.measureAt = now; r.gpuSeen = sample.key;
        r.c0 = { links: r.counts.links, pipes: r.counts.pipes };
        r.watch = watch();
        if (ph.boost) { soakBoost(true); r.boost = { at: now, maxMs: 0, deployed: false, links: null, pipes: null }; }
      } else if (sample.key && sample.key !== r.gpuSeen) {
        r.gpuSeen = sample.key;
        if (sample.sampleAt >= r.measureAt) r.gpu.push(sample.ms);
      }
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
    r.prev = ts;
    if (age >= SETTLE_MS + MEASURE_MS) {
      const B = backend();
      const row = Object.assign({ id: ph.id, scale: r2(B && B.getRenderScale ? B.getRenderScale() : null),
        mirror: ph.mirror || r.saved.mirror, mirrorDrew: mirrorDrew(r.mirror), tier: (() => { try { return PerfGov.tier(); } catch (_) { return null; } })(),
        gpuSampling: { state: r.gpu.length ? "fresh" : r.gpuState || "no fresh sample", basis: "resolved-during-window" } },
      phaseStats(r.deltas, r.gpu, { links: r.counts.links - (r.c0 ? r.c0.links : 0), pipes: r.counts.pipes - (r.c0 ? r.c0.pipes : 0) }), r.watch ? r.watch.end() : null);
      if (r.boost) {
        row.boost = { deployed: r.boost.deployed, firstMaxMs: r2(r.boost.maxMs), windowMs: BOOST_WINDOW_MS, links: r.boost.links, pipes: r.boost.pipes };
        r.boost = null; soakBoost(false);
      }
      r.rows.push(row);
      r.deltas = []; r.gpu = []; r.mirror = newMirror(); r.measuring = false; r.c0 = r.watch = null;
      r.i++;
      if (r.i >= PHASES.length) { finish("complete"); return; }
      r.phaseAt = now; r.prev = 0;
      apply(PHASES[r.i], r.saved);
    }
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
    const sweep = r.rows.filter((x) => /^s\d+$/.test(x.id));
    const result = { schema: "apex26.gpu-test/1", reason, settleMs: SETTLE_MS, measureMs: MEASURE_MS, gpuTimer: r.timer,
      phases: r.rows, fill: fillSlope(sweep),
      mirrorMs: (() => { const a = r.rows.find((x) => x.id === "default"), b = r.rows.find((x) => x.id === "mirrorOff");
        return a && b && a.mirrorDrew === true && b.mirrorDrew === false && a.p50 != null && b.p50 != null ? r2(a.p50 - b.p50) : null; })(),
      driftMs: (() => { const a = r.rows.find((x) => x.id === "default"), b = r.rows.find((x) => x.id === "again");
        return a && b && a.p50 != null && b.p50 != null ? r2(b.p50 - a.p50) : null; })(),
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
    const run = _run = { raf: 0, i: -1, phaseAt: 0, prev: 0, deltas: [], gpu: [], mirror: newMirror(), rows: [], measuring: false, c0: null, watch: null, hold, saved, counts,
      timer: timer ? { supported: !!timer.supported } : { supported: false }, unhook: hookCounts(counts), onDone: opts.onDone || null };
    _last = { state: "starting" };
    log("start " + PHASES.length + " phases");
    let started;
    try { started = SoakRun.start({ minutes: TOTAL_MIN + 1, weather: "dry", cam: "helmet" }); }
    catch (_) { finish("soak-failed"); return Promise.resolve(false); }
    return Promise.resolve(started).then((ok) => {
      if (_run !== run) return false;
      if (!ok) { finish("soak-refused"); return false; }
      run.raf = requestAnimationFrame(tick);
      return true;
    }, () => { if (_run === run) finish("soak-failed"); return false; });
  }

  return {
    PHASES, SETTLE_MS, MEASURE_MS, BOOST_WINDOW_MS, TOTAL_MIN, phaseStats, fillSlope, hookCounts, holdQuality, watch,
    start, stop: () => finish("stopped"), active: () => !!_run,
    status: () => Object.assign({}, _last, _run ? { state: _run.i < 0 ? "starting" : "phase " + (_run.i + 1) + "/" + PHASES.length + " " + PHASES[_run.i].id } : null),
  };
})();

Object.freeze(GpuTestRun);
