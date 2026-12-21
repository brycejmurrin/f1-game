/* Apex 26 — BenchSummary: the pure arithmetic BENCHMARK (js/perf/bench-run.js) reads its results file by.

   Frames past the 30 / 20 fps budgets (overs), the GPU counters an edit left behind (growth), the per-path medians of
   GPU TEST legs (summarize), the race / lap / garage / livery legs as flat rows (scenes) and the GRAPHICS CHECK
   verdict (graphicsAdvice). No DOM, no storage, no clock: legs in, numbers and words out. Medians are PerfSpans'
   (js/perf/spans.js), read at call time. Carved out of bench-run.js (#9276). */
const BenchSummary = (function () {
  "use strict";

  function r2(n) { return PerfSpans.r2(n); }
  // The mean-of-middle-pair median, so saved even-length baselines do not shift (#9200).
  const mid = (a) => r2(PerfSpans.medianMean(a));
  // Strict milliseconds, before rounding. Historical captures used a 33.4 ms threshold.
  function overs(d, threshold = 33) {
    const n33 = d.filter((x) => x > threshold).length, n50 = d.filter((x) => x > 50).length;
    return { n33, n50, over33: d.length ? r2(100 * n33 / d.length) : null };
  }
  // b - a for every number both samples hold: what the edits left behind on the GPU. Pure.
  function growth(a, b) {
    const o = {};
    for (const k of Object.keys(b || {})) if (a && Number.isFinite(a[k]) && Number.isFinite(b[k])) o[k] = r2(b[k] - a[k]);
    return o;
  }
  // A WebGL2 leg can be TLX or GLX. Preserve the API-only keys of older records lacking engine metadata.
  function rendererKey(leg) {
    if (!leg.backend && !("engine" in leg)) return leg.api || leg.path || "current";
    const three = leg.backend ? leg.backend === "three" : /three\.js/i.test(leg.engine || "");
    return (three ? "tlx" : leg.api === "webgpu" ? "wgx" : "glx") + "/" + leg.api;
  }
  // Per path: the median over its finished legs of every phase's p50/p95, the fill slope, mirror cost and entry times.
  function summarize(legs) {
    const out = {};
    for (const leg of legs || []) {
      if (!leg || leg.state !== "done" || !leg.gpuTest) continue;
      const k = rendererKey(leg);
      const o = out[k] || (out[k] = { legs: 0, phases: {}, fill: [], mirrorMs: [], coldMs: [], warmMs: [], links: 0, pipes: 0, gpuTimer: false });
      o.legs++;
      for (const ph of leg.gpuTest.phases || []) {
        const p = o.phases[ph.id] || (o.phases[ph.id] = { p50: [], p95: [], fps: [] });
        p.p50.push(ph.p50); p.p95.push(ph.p95); p.fps.push(ph.fps);
        o.links += ph.links || 0; o.pipes += ph.pipes || 0;
      }
      o.fill.push(leg.gpuTest.fill ? leg.gpuTest.fill.msPerFullFrame : null);
      o.mirrorMs.push(leg.gpuTest.mirrorMs);
      // Entry = start -> race built (buildMs); goMs adds the start lights, a fixed sequence, so it is not the figure.
      o.coldMs.push(leg.entry && leg.entry.cold ? leg.entry.cold.buildMs : null);
      o.warmMs.push(leg.entry && leg.entry.warm ? leg.entry.warm.buildMs : null);
      o.gpuTimer = o.gpuTimer || !!(leg.gpuTest.gpuTimer && leg.gpuTest.gpuTimer.supported);
    }
    for (const o of Object.values(out)) {
      for (const id of Object.keys(o.phases)) { const p = o.phases[id]; o.phases[id] = { p50: mid(p.p50), p95: mid(p.p95), fps: mid(p.fps), n: p.p50.length }; }
      o.fill = mid(o.fill); o.mirrorMs = mid(o.mirrorMs); o.coldMs = mid(o.coldMs); o.warmMs = mid(o.warmMs);
    }
    return out;
  }
  // Race, lap, garage and livery legs as flat rows: one per race or lap, one per garage step or livery edit, plus
  // the livery leg's GPU growth. Unfinished legs keep a row with their state. `time` is the lap (s) or the edit (ms).
  const SCENE_KINDS = ["race", "lap", "garage", "livery"];
  function scenes(legs) {
    const rows = [];
    for (const leg of legs || []) {
      if (!leg || !SCENE_KINDS.includes(leg.kind)) continue;
      if (leg.state !== "done") { rows.push({ label: leg.label, state: leg.state, reason: leg.reason || null }); continue; }
      const coldMs = leg.entry && leg.entry.cold ? (leg.entry.cold.buildMs != null ? leg.entry.cold.buildMs : leg.entry.cold.goMs) : null;
      const many = leg.kind === "garage" || leg.kind === "livery";
      for (const st of leg.steps || []) {
        rows.push({ label: many ? leg.label + " · " + st.id : leg.label, state: "done",
          p50: st.p50, p95: st.p95, p99: st.p99, fps: st.fps, n33: st.n33, n50: st.n50, links: st.links, pipes: st.pipes, coldMs,
          time: st.lapS != null ? st.lapS + " s" : st.editMs != null ? st.editMs + " ms" : null });
      }
      if (leg.kind === "livery" && leg.mem) {
        const g = leg.mem.growth || {}, f = (k, name) => (g[k] != null ? name + " " + (g[k] > 0 ? "+" : "") + g[k] : null);
        rows.push({ label: leg.label + " · GPU growth", state: "growth",
          reason: [f("textures", "textures"), f("geometries", "geometries"), f("sticky", "sticky geo"), f("texMB", "texture MB"), f("flapSets", "flap sets")].filter(Boolean).join(" · ") || "no counters on this renderer" });
      }
    }
    return rows;
  }
  function graphicsAdvice(legs) {
    const gains = { mirror: [], resolution: [] };
    const insufficient = "Insufficient comparable samples. Try again with the game in the foreground.";
    let comparable = 0, reference = null;
    for (const weather of ["dry", "rain"]) {
      const scene = legs.filter((l) => l.weather === weather);
      const usable = (l) => l.state === "done" && !l.fallbackWhy && !l.rendererMismatch && (l.api === "webgpu" || l.api === "webgl2")
        && (!l.path || (l.path === l.api && (!l.backend || l.backend === "three")))
        && l.steps && l.steps[0] && l.steps[0].frames >= 30 && l.steps[0].p95 > 0;
      const bases = scene.filter((l) => l.variant === "base" && usable(l));
      if (bases.length !== 2) continue;
      const [a, b] = bases.map((l) => l.steps[0]);
      const key = rendererKey(bases[0]);
      if (a.scale !== b.scale || a.mirror !== b.mirror || a.tier !== b.tier || key !== rendererKey(bases[1])) continue;
      if (reference && reference !== key) return insufficient;
      reference = key;
      for (const l of scene.filter((l) => l.variant !== "base" && usable(l))) {
        const v = l.steps[0];
        if (v.tier !== a.tier || rendererKey(l) !== key) continue;
        if (l.variant === "mirror" ? !a.mirror || v.mirror || v.scale !== a.scale
          : v.scale >= a.scale || v.mirror !== a.mirror) continue;
        comparable++;
        const gain = Math.min(a.p95, b.p95) - v.p95;
        // The gain must exceed both baseline drift and a 5% noise margin.
        if (gain > Math.max(1, Math.abs(a.p95 - b.p95), a.p95 * 0.05))
          gains[l.variant].push(gain);
      }
    }
    const candidates = Object.entries(gains).filter(([, rows]) => rows.length === 2);
    if (comparable === 0) return insufficient;
    if (!candidates.length) return "Keep your current settings. Neither change showed a repeatable frame-time improvement across both scenes.";
    const worstGain = (rows) => Math.min(...rows);
    candidates.sort((a, b) => worstGain(b[1]) - worstGain(a[1]));
    const [variant, rows] = candidates[0];
    const setting = variant === "mirror" ? "Turn the rear-view mirror off" : "Lower Resolution by one step";
    return setting + ". The 95th-percentile interval between rendered frames improved by " + r2(rows[0]) + " ms in dry daylight and " + r2(rows[1]) + " ms on a wet night.";
  }

  return { overs, growth, summarize, scenes, graphicsAdvice };
})();

Object.freeze(BenchSummary);
