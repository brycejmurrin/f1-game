/* Apex 26 — PhoneRecorder: a phone-only soak recorder (issue #1633).

   SETTINGS > HUD & CAMERA > METRICS > PHONE TEST: RECORD / STOP, SHARE, COPY and the
   six-line how-to. Nothing runs until RECORD is tapped. On start it captures
   the device FACTS once (UA, DPR, navigator.gpu, backend path/pin, the WebGL2
   extensions the perf plan asks about, the rAF cadence the page really gets),
   then samples every SAMPLE_MS and every WINDOW_FRAMES rAF callbacks:
   callback interval p50/p95/p99, render gate counts, scale, governor tier, retained counts,
   minutes since start, circuit / weather / preset. SHARE hands one JSON file to
   the share sheet (iOS Safari), else a download link; COPY is the clipboard
   fallback. Plan: docs/notes/PERF-RESEARCH-2026-10-17.md §4 steps A, A2, B.

   A sample's frame p50/p95/p99/max come from the recorder's OWN ring of rAF
   intervals: PerfGov.frameStats() keeps drawn frames only, so a stall that ends
   on a skipped draw is missing from it (#15256). Pause and menu frames count too.

   READ-ONLY ON THE GOVERNOR: PerfGov.frameStats()/tier()/userTier()/autoShed()
   are read, never written. The GPU-disjoint timer is NOT touched (a synchronous
   round trip on phones). The only per-frame cost while recording is one rAF
   callback that stores one interval and compares four render-rate fields. After each sample only the newest
   BLOCK_SAMPLES go to storage (apex26.phoneRec.<n>): a write of the whole recording was a hitch the recorder then
   logged, growing with its length (#15640). START and STOP write apex26.phoneRec in full; adopt() joins the blocks an
   iOS tab kill left behind. */
const PhoneRecorder = (function () {
  "use strict";

  const KEY = "apex26.phoneRec";
  const SCHEMA = "apex26.phone-soak/1";
  const SAMPLE_MS = 120000;
  const WINDOW_FRAMES = 2048;
  const CADENCE_FRAMES = 120;
  const QUICK_MS = 30000;
  const MAX_SAMPLES = 600;
  const MAX_EVENTS = 50;
  const MAX_SAVE_CHARS = 600000;
  const BLOCK_SAMPLES = 8;
  const BLOCKS = Math.ceil(MAX_SAMPLES / BLOCK_SAMPLES) + 1;   // every slot a recording can use

  const HOWTO_GPU = "GPU TEST: one tap, about 3 min hands-free (dry Monza, helmet camera). It times the frame at resolution 0.5 / 0.75 / 1.0 and with the mirror off, then stops; tap SHARE and send the file.";
  const HOWTO_AUTO = "AUTO SOAK: one tap runs a hands-free 15 min wet Monza race. Set the phone down, screen on, this page in front (a locked or backgrounded page pauses), Low Power Mode off; it stops itself, then tap SHARE.";
  const HOWTO = [
    "1. Low Power Mode OFF, brightness fixed, note charging and case.",
    "2. Start a race: ONE fixed circuit, WET weather, FULL grid, CHASE camera.",
    "3. Pause > SETTINGS > HUD & CAMERA > METRICS > RECORD. Resume and race 15 min.",
    "4. Pause again, tap STOP, then SHARE (Files / AirDrop / Messages) or COPY.",
    "5. Optional repeats (SETTINGS > GRAPHICS): GRAPHICS MEDIUM; RESOLUTION MED with UPSCALE ON.",
    "6. Send every file back; it holds device facts plus a sample every 2 min.",
  ];
  // Renderer A/B (three short runs, one per path). Shown as a second block.
  const HOWTO_AB = [
    "A/B: three 5-min runs, same circuit and settings, one per renderer path:",
    "default, then SETTINGS > GRAPHICS > THREE PATH: WEBGPU, then THREE PATH: WEBGL2.",
    "At each start grid take a screenshot (power + volume up) before RECORD.",
    "Each file records its renderer path in every sample. Quick facts: QUICK 30s.",
  ];

  function r2(n) { return PerfSpans.r2(n); }
  const g = () => (typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : {}));
  // The game's modules are top-level `const`s: lexical globals, NOT window properties, so
  // window.PerfGov is undefined on a real page. Read them by name through typeof, over window.
  function scope() {
    const w = {};
    if (typeof PerfGov !== "undefined") w.PerfGov = PerfGov;
    if (typeof RenderRate !== "undefined") w.RenderRate = RenderRate;
    if (typeof PerfSpans !== "undefined") w.PerfSpans = PerfSpans;
    if (typeof GLX !== "undefined") w.GLX = GLX;
    if (typeof GfxQuality !== "undefined") w.GfxQuality = GfxQuality;
    if (typeof RendererPicker !== "undefined") w.RendererPicker = RendererPicker;
    if (typeof GameStore !== "undefined") w.GameStore = GameStore;
    return w;
  }
  const safe = PerfSpans.safe;

  // Numeric leaves of a small object (depth <= 2), flattened as "a" / "a.b".
  // memState() is version-dependent, so the recorder copies numbers, not names.
  function numericLeaves(o, out, prefix, depth) {
    out = out || {}; prefix = prefix || ""; depth = depth | 0;
    if (!o || typeof o !== "object") return out;
    let n = Object.keys(out).length;
    for (const k of Object.keys(o)) {
      if (n >= 80) break;
      const v = o[k];
      if (typeof v === "number" && Number.isFinite(v)) { out[prefix + k] = r2(v); n++; }
      else if (typeof v === "boolean") { out[prefix + k] = v; n++; }
      else if (v && typeof v === "object" && !Array.isArray(v) && depth < 1) {
        numericLeaves(v, out, prefix + k + ".", depth + 1);
        n = Object.keys(out).length;
      }
    }
    return out;
  }

  function probeGl() {
    const out = { ok: false };
    if (typeof document === "undefined") return out;
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 1;
      const gl = c.getContext("webgl2");
      if (!gl) return out;
      out.ok = true;
      for (const e of ["EXT_color_buffer_float", "EXT_color_buffer_half_float", "WEBGL_multi_draw",
        "EXT_disjoint_timer_query_webgl2", "OES_texture_float_linear", "WEBGL_compressed_texture_astc"]) {
        out[e] = !!gl.getExtension(e);   // presence only; no query is ever issued
      }
      out.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      out.maxFragUniformVectors = gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS);
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) out.renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();   // hand the slot back: iOS caps live contexts
    } catch (_) { /* leave what was learned */ }
    return out;
  }

  function liveFacts() {
    const w = g(); const L = scope(); const nav = w.navigator || {};
    const f = {
      ua: nav.userAgent || "", platform: nav.platform || "",
      dpr: w.devicePixelRatio || 1,
      screen: safe(() => [w.screen.width, w.screen.height], null),
      inner: safe(() => [w.innerWidth, w.innerHeight], null),
      standalone: safe(() => !!(nav.standalone || (w.matchMedia && w.matchMedia("(display-mode: standalone)").matches)), false),
      hwConcurrency: nav.hardwareConcurrency || null, deviceMemory: nav.deviceMemory || null,
      webgpu: !!nav.gpu, webgpuF16: null, webgpuTimestamp: null,
      build: safe(() => document.querySelector('meta[name="apex-build"]').content, null),
      backend: safe(() => (L.RendererPicker && L.RendererPicker.liveBackend && L.RendererPicker.liveBackend()) || "", ""),
      backendState: safe(() => {
        const GLX = L.GLX;
        const t = GLX && GLX.__tlx && GLX.__tlx.backendState ? GLX.__tlx.backendState()
          : (GLX && GLX.backendState && GLX.backendState());
        return t ? numericLeaves(t) : null;
      }, null),
      backendPick: safe(() => {
        const GLX = L.GLX; const t = GLX && GLX.__tlx && GLX.__tlx.backendState && GLX.__tlx.backendState();
        if (!t) return null;
        const o = {};
        for (const k of ["api", "path", "pin", "forceWebGL", "softBlit", "packLive"]) if (t[k] !== undefined) o[k] = typeof t[k] === "object" ? String(t[k]) : t[k];
        return o;
      }, null),
      gl: probeGl(),
      lowPowerHint: null,   // not exposed to pages; callback cadence alone cannot identify Low Power Mode
    };
    if (nav.gpu && nav.gpu.requestAdapter) {
      try {
        Promise.resolve(nav.gpu.requestAdapter()).then((a) => { f.webgpuF16 = !!(a && a.features && a.features.has("shader-f16"));
          f.webgpuTimestamp = !!(a && a.features && a.features.has("timestamp-query")); }, () => { f.webgpuF16 = false; f.webgpuTimestamp = false; });
      } catch (_) { /* no adapter */ }
    }
    return f;
  }

  function liveSample() {
    const w = g(); const L = scope(); const PG = L.PerfGov; const apex = w.__apex;
    const o = {
      frame: { droppedSimS: r2(safe(() => PG.frameStats().droppedSimS, null)) },   // sample() adds the rAF intervals
      workIntervalMsEMA: r2(safe(() => PG.fpsEMA(), null)),
      // Deprecated inverse work-interval alias; intentional skipping makes this unsuitable as displayed FPS.
      fpsEMA: r2(safe(() => 1000 / PG.fpsEMA(), null)),
      renderRate: safe(() => L.RenderRate.state(), null),
      floorMs: r2(safe(() => PG.floorMs(), null)),
      renderScale: r2(safe(() => L.GLX.getRenderScale(), null)),
      tier: safe(() => PG.tier(), null), userTier: safe(() => PG.userTier(), null),
      autoShed: safe(() => PG.autoShed(), null), autoRes: safe(() => PG.autoRes(), null),
      scaleFutile: safe(() => PG.scaleFutile(), null), tierFutile: safe(() => PG.tierFutile(), null),
      mem: safe(() => { const m = L.GLX && L.GLX.__tlx && L.GLX.__tlx.memState && L.GLX.__tlx.memState(); return m ? numericLeaves(m) : null; }, null),
      heapMB: safe(() => r2(w.performance.memory.usedJSHeapSize / 1048576), null),
      circuit: safe(() => apex.info().track, null) || null,
      weather: safe(() => apex.weather(), null) || null,
      preset: safe(() => L.GfxQuality.current(), null),
      cam: safe(() => apex.camera().mode, null),
      path: safe(() => { const t = L.GLX.__tlx && L.GLX.__tlx.backendState ? L.GLX.__tlx.backendState() : L.GLX.backendState();
        return { pick: (L.RendererPicker && L.RendererPicker.liveBackend && L.RendererPicker.liveBackend()) || "",
          api: t && t.api || null, path: t && t.path || null, pin: t && t.pin != null ? String(t.pin) : null }; }, null),
      // Per-subsystem JS ms/frame over the span ring's last ~8.5 s (PerfSpans is ON only while recording).
      // mean and n are PerfSpans' running totals since the page loaded: on a 1 ms clock only a mean separates 0.6 ms from 0.9 ms. All are CPU time.
      spans: safe(() => { const st = L.PerfSpans.stats(); const o = {};
        for (const k of Object.keys(st)) o[k] = { mean: st[k].mean, n: st[k].n, p50: st[k].p50, p95: st[k].p95, p99: st[k].p99 }; return o; }, null),
      visibility: safe(() => document.visibilityState, null),
      // The backend's GPU frame timer (three's timestamp feature: WebGPU timestamp-query or
      // EXT_disjoint_timer_query_webgl2). Read only; GPU TEST turns it on. ms -1 = no result.
      gpu: safe(() => { const B = L.GLX; if (!B || !B.gpuTimer) return null;
        const t = B.gpuTimer(); return { supported: !!t.supported, on: !!t.on, ms: r2(B.gpuMs ? B.gpuMs() : -1), ...(safe(() => GpuTestRun.relativeGpu(), false) ? { scale: "relative" } : null) }; }, null),
    };
    return o;
  }

  const slotKey = (slot) => (slot == null ? KEY : KEY + "." + slot);
  function liveEnv() {
    const w = g(); const L = scope();
    const env = {
      now: () => (w.performance && w.performance.now ? w.performance.now() : Date.now()),
      wall: () => Date.now(),
      facts: liveFacts, sample: liveSample,
      renderRate: () => safe(() => L.RenderRate.state(), null),
      spans: (on) => safe(() => { const S = L.PerfSpans; if (!S) return null; if (on) { env._spansWas = S.isOn(); S.on(true); } else if (!env._spansWas) S.on(false); }, null),
      // No slot: the recording. A slot: one of its blocks.
      save: (txt, slot) => PerfSpans.rawStore(slotKey(slot)).set(txt),
      load: (slot) => PerfSpans.rawStore(slotKey(slot)).get(),
      drop: (slot) => PerfSpans.rawStore(slotKey(slot)).del(),
    };
    return env;
  }

  function create(env) {
    env = env || liveEnv();
    let on = false; let rec = null; let quick = false; let owner;
    let t0 = 0; let lastSampleAt = 0; let framesSince = 0; let totalFrames = 0;
    let lastFrameAt = 0; let deltas = [];
    const intervals = new Float64Array(WINDOW_FRAMES); let intervalAt = 0; let intervalCount = 0;
    let lastGateSample = null, lastRate = null;
    // Halvings the last full persist needed; a recording only grows, so start there (#13723).
    let mirrorShift = 0;
    // The block being filled, its first sample, the oldest block kept, and the characters each one holds.
    let blockNo = 0, blockFrom = 0, blockOldest = 0, blockChars = [], fullChars = 0;

    // Per-frame: compare the four raw fields; build the event object only on a change (#12617).
    function observeRate(rate) {
      if (!rate) return;
      const p = lastRate;
      if (p && p.mode === rate.mode && p.tier === rate.tier && p.half === rate.half && p.active === rate.active) return;
      const state = { mode: rate.mode, tier: rate.tier, half: rate.half, active: rate.active };
      if (p) event("render-rate", state);
      lastRate = state;
    }

    function event(kind, extra) {
      if (!rec || rec.events.length >= MAX_EVENTS) return;
      rec.events.push(Object.assign({ min: r2((env.now() - t0) / 60000), kind }, extra || {}));
    }
    // The last WINDOW_FRAMES rAF intervals, skipped draws included. Copies and sorts: per sample, never per frame.
    function intervalStats() {
      const a = intervals.slice(0, intervalCount).sort();
      return { metric: "raf-interval", frames: a.length, p50: r2(PerfSpans.pct(a, 0.5)), p95: r2(PerfSpans.pct(a, 0.95)),
        p99: r2(PerfSpans.pct(a, 0.99)), max: r2(PerfSpans.pct(a, 1)) };
    }
    // A hidden page gets no callbacks: the gap across it is time away, not a stall.
    function visibility(state) { lastFrameAt = 0; event("visibility", { state }); }
    function sample(trigger) {
      if (!on) return null;
      const at = env.now();
      const s = Object.assign({ n: rec.samples.length, trigger, min: r2((at - t0) / 60000), frames: totalFrames, rafCallbacks: totalFrames }, env.sample());
      s.frame = Object.assign({}, s.frame, intervalStats());
      const rate = s.renderRate || safe(() => env.renderRate(), null);
      observeRate(rate);
      if (rate) {
        s.renderRate = rate;
        const elapsedMs = lastGateSample ? at - lastGateSample.at : 0;
        const reset = !!lastGateSample && (rate.drawn < lastGateSample.drawn || rate.skipped < lastGateSample.skipped);
        const drawn = lastGateSample && !reset ? rate.drawn - lastGateSample.drawn : null;
        const skipped = lastGateSample && !reset ? rate.skipped - lastGateSample.skipped : null;
        // Gate approvals include work that may subsequently skip presentation (warm-up/backpressure).
        s.renderGate = { metric: "render-gate-approvals", elapsedMs: r2(elapsedMs), drawn, skipped, reset,
          approvedHz: drawn !== null && elapsedMs > 0 ? r2(drawn * 1000 / elapsedMs) : null };
        lastGateSample = { at, drawn: rate.drawn, skipped: rate.skipped };
      }
      if (rec.samples.length < MAX_SAMPLES) rec.samples.push(s); else rec.truncated = true;
      lastSampleAt = env.now(); framesSince = 0;
      if (trigger === "start") persist(); else persistBlock();
      return s;
    }
    // One block: the recording's own fields plus its newest samples, so the cost never grows with the recording.
    function persistBlock() {
      if (rec.samples.length - blockFrom > BLOCK_SAMPLES) { blockFrom += BLOCK_SAMPLES; blockNo++; }
      const txt = JSON.stringify(Object.assign({}, rec, { samples: rec.samples.slice(blockFrom), block: blockNo }));
      blockChars[blockNo] = txt.length;
      let held = fullChars; for (let i = blockOldest; i <= blockNo; i++) held += blockChars[i];
      // Over the storage budget, or refused, the OLDEST blocks go: the newest samples are the ones a tab kill must not lose.
      // The last block is always tried.
      while (((held > MAX_SAVE_CHARS && blockOldest < blockNo) || env.save(txt, blockNo) === false) && blockOldest < blockNo) {
        held -= blockChars[blockOldest]; if (env.drop) env.drop(blockOldest); blockOldest++;
      }
    }
    // The whole recording, in place of its blocks. Never from a periodic sample.
    function persist() {
      const n = rec ? rec.samples.length : 0;
      let keep, txt;
      // Blocks first: both copies at once could pass the origin's quota. Every slot, for a killed run's leftovers.
      if (env.drop) for (let i = 0; i < BLOCKS; i++) env.drop(i);
      blockNo = blockOldest = 0; blockFrom = n; blockChars = []; fullChars = 0;
      // Over the storage budget: mirror the NEWEST samples. Skipping the write left an older, smaller copy
      // in storage, which adopt() then loaded as the latest after a tab kill. SHARE still carries every sample.
      for (let s = mirrorShift;; s++) {
        keep = n >> s;
        txt = s ? JSON.stringify(Object.assign({}, rec, { samples: keep ? rec.samples.slice(-keep) : [], truncated: true, mirroredSamples: keep })) : serialize();
        // Refused by a nearly full origin: a smaller copy still beats losing the run. Only the budget's cut is kept
        // for the next write; the origin may have room by then.
        if (txt.length > MAX_SAVE_CHARS) mirrorShift = s + 1;
        else if (env.save(txt) !== false) { fullChars = txt.length; break; }
        if (!keep) break;
      }
    }
    function start(opts) {
      if (on) return false;
      owner = opts && opts.owner;
      quick = !!(opts && opts.quick);
      if (env.spans) env.spans(true);
      on = true; t0 = env.now(); lastSampleAt = t0; framesSince = 0; totalFrames = 0; lastFrameAt = 0; deltas = [];
      intervalAt = 0; intervalCount = 0;
      lastGateSample = null; lastRate = null; mirrorShift = 0;
      rec = { schema: SCHEMA, startedAt: new Date(env.wall()).toISOString(), endedAt: null,
        facts: env.facts(), cadence: null, samples: [], events: [], truncated: false,
        metrics: { frames: "deprecated alias of rafCallbacks", cadence: "raf-callback", fpsEMA: "deprecated inverse of workIntervalMsEMA; not presented FPS", renderGate: "gate approvals, not successful GPU or display presents" },
        mode: quick ? "quick" : "soak", plan: { sampleMs: SAMPLE_MS, windowFrames: WINDOW_FRAMES, quickMs: QUICK_MS } };
      sample("start");
      return true;
    }
    function stop(requester) {
      // A manual STOP or SHARE can end any recording. A soak may end only its own.
      if (!on || (requester !== undefined && requester !== owner)) return false;
      owner = undefined;
      sample("stop");
      rec.endedAt = new Date(env.wall()).toISOString();
      rec.durationMin = r2((env.now() - t0) / 60000);
      on = false; if (env.spans) env.spans(false); persist();
      return true;
    }
    // One call per independent rAF callback while recording, including skipped game draws.
    function frame(nowMs) {
      if (!on) return;
      const now = nowMs == null ? env.now() : nowMs;
      totalFrames++; framesSince++;
      if (env.renderRate) observeRate(safe(() => env.renderRate(), null));
      if (lastFrameAt && now > lastFrameAt) {
        intervals[intervalAt] = now - lastFrameAt; intervalAt = (intervalAt + 1) % WINDOW_FRAMES;
        if (intervalCount < WINDOW_FRAMES) intervalCount++;
      }
      if (lastFrameAt && !rec.cadence) {
        deltas.push(now - lastFrameAt);
        if (deltas.length >= CADENCE_FRAMES) {
          const m = PerfSpans.median(deltas);   // upper-middle; the window is never empty here
          rec.cadence = { metric: "raf-callback", frames: deltas.length, medianMs: r2(m), hz: m > 0 ? r2(1000 / m) : null,
            maxMs: r2(Math.max.apply(null, deltas)) };
          deltas = [];
        }
      }
      lastFrameAt = now;
      if (quick) { if (now - t0 >= QUICK_MS) stop(); return; }
      if (framesSince >= WINDOW_FRAMES) sample("window");
      else if (now - lastSampleAt >= SAMPLE_MS) sample("timer");
    }
    function serialize() {
      if (!rec) return "";
      return JSON.stringify(rec);
    }
    function adopt(txt) {   // a previous recording read back from storage
      const o = safe(() => JSON.parse(txt), null);
      if (!o || o.schema !== SCHEMA || !Array.isArray(o.samples) || !Array.isArray(o.events) || on) return false;
      rec = o; mirrorShift = 0;
      if (!o.endedAt && joinBlocks()) persist();
      return true;
    }
    // A recording killed before stop(): its samples since START are in the blocks. False when there are none (one
    // saved by an older build, or killed before its second sample).
    function joinBlocks() {
      const found = [];
      for (let i = 0; i < BLOCKS; i++) {
        const b = safe(() => JSON.parse(env.load(i)), null);
        if (b && b.schema === SCHEMA && b.startedAt === rec.startedAt && b.block === i && Array.isArray(b.samples) && Array.isArray(b.events)) found.push(b);
      }
      if (!found.length) return false;
      const newest = found[found.length - 1], samples = rec.samples.slice();
      // By sample number: another tab's boot may have folded a live recording's blocks already, and the storage budget
      // may have dropped some.
      let lost = false;
      for (const b of found) for (const s of b.samples) {
        const last = samples.length ? samples[samples.length - 1].n : -1;
        if (s.n <= last) continue;
        if (s.n > last + 1) lost = true;
        samples.push(s);
      }
      const was = rec; rec = Object.assign({}, newest, { samples });
      delete rec.block;
      if (lost || was.mirroredSamples != null) { rec.truncated = true; rec.mirroredSamples = samples.length; }
      return true;
    }
    // A finished sub-run (GPU TEST, gpu-test-run.js) files its result on the record; SHARE carries it.
    function attach(key, val) { if (!rec) return false; rec[key] = val; persist(); return true; }
    // One whole stored copy of a live recording now, for a reader that knows only KEY (bench-run.js).
    function fold() { if (!on) return false; persist(); return true; }
    return {
      start, stop, frame, event, visibility, sample, serialize, adopt, attach, fold,
      isOn: () => on, record: () => rec,
      elapsedMs: () => (on ? env.now() - t0 : 0),
      count: () => (rec ? rec.samples.length : 0),
    };
  }

  function fileName(rec) {
    const stamp = String((rec && rec.startedAt) || "").replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
    return "apex26-soak-" + (stamp || "run") + ".json";
  }
  // The panel keeps one fallback link. Replacing it must release the old
  // recording blob; keep the current URL usable, and allow the browser the
  // same 10 s read window as the other export flows before revoking an old one.
  /** @type {(() => void) | null} */
  let releaseDownload = null;
  function download(text, name, d) {
    const doc = (d && d.doc) || (typeof document !== "undefined" ? document : null);
    const URLc = (d && d.URL) || (typeof URL !== "undefined" ? URL : null);
    if (!doc || !URLc || typeof Blob === "undefined") return { how: "none" };
    const url = URLc.createObjectURL(new Blob([text], { type: "application/json" }));
    if (releaseDownload) releaseDownload();
    releaseDownload = () => setTimeout(() => safe(() => URLc.revokeObjectURL(url), null), 10000);
    const a = doc.createElement("a");
    a.href = url; a.download = name; a.textContent = "DOWNLOAD " + name;
    a.style.display = "none";
    (doc.body || doc.documentElement).appendChild(a);
    safe(() => a.click(), null);
    safe(() => a.remove(), null);
    return { how: "download", url, name };
  }
  // Resolves to {how: share|download|cancelled|none, url?, name?}. The file is
  // built synchronously inside the tap, which iOS requires for navigator.share.
  function share(text, name, d) {
    d = d || {};
    const nav = d.nav || (typeof navigator !== "undefined" ? navigator : null);
    try {
      if (nav && typeof nav.share === "function" && typeof File === "function") {
        const f = new File([text], name, { type: "application/json" });
        if (!nav.canShare || nav.canShare({ files: [f] })) {
          return Promise.resolve(nav.share({ files: [f], title: name })).then(
            () => ({ how: "share", name }),
            (e) => (e && e.name === "AbortError" ? { how: "cancelled", name } : download(text, name, d)));
        }
      }
    } catch (_) { /* fall through to a download */ }
    return Promise.resolve(download(text, name, d));
  }
  function copy(text, d) {
    d = d || {};
    const nav = d.nav || (typeof navigator !== "undefined" ? navigator : null);
    const viaTextarea = () => {
      const doc = d.doc || (typeof document !== "undefined" ? document : null);
      if (!doc) return false;
      const ta = doc.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      doc.body.appendChild(ta); ta.select();
      const ok = safe(() => doc.execCommand("copy"), false);
      ta.remove();
      return !!ok;
    };
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      return Promise.resolve(nav.clipboard.writeText(text)).then(() => true, () => viaTextarea());
    }
    return Promise.resolve(viaTextarea());
  }

  let _rec = null; let _raf = 0; let _badge = null; let _ui = null; let _lastBadgeSec = -1;

  function recorder() { return _rec || (_rec = create()); }
  function loop(t) {
    _raf = 0;
    const r = recorder();
    if (!r.isOn()) return;
    r.frame(t);
    paintBadge();
    _raf = requestAnimationFrame(loop);
  }
  function kick() { if (!_raf && typeof requestAnimationFrame === "function") _raf = requestAnimationFrame(loop); }

  function fmt(ms) {
    const s = Math.floor(ms / 1000);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }
  function paintBadge() {
    if (typeof document === "undefined") return;
    const r = recorder();
    if (!r.isOn()) { if (_badge) _badge.hidden = true; return; }
    const sec = Math.floor(r.elapsedMs() / 1000);
    if (sec === _lastBadgeSec) return;
    _lastBadgeSec = sec;
    if (!_badge) {
      _badge = document.createElement("div");
      _badge.id = "phone-rec-badge";
      _badge.setAttribute("aria-hidden", "true");
      document.body.appendChild(_badge);
    }
    _badge.hidden = false;
    _badge.textContent = "● REC " + fmt(r.elapsedMs()) + " · " + r.count();
    paintUI();
  }

  function setStatus(msg) { if (_ui && _ui.status) _ui.status.textContent = msg; }
  function paintUI() {
    if (!_ui) return;
    const r = recorder();
    const have = r.isOn() || !!r.record();
    _ui.rec.textContent = r.isOn() ? "STOP" : "RECORD";
    _ui.quick.disabled = r.isOn();
    const auto = typeof SoakRun !== "undefined" && SoakRun.active();
    const gpu = typeof GpuTestRun !== "undefined" && GpuTestRun.active();
    _ui.gpu.textContent = gpu ? "STOP GPU TEST" : "GPU TEST";
    _ui.gpu.disabled = auto && !gpu;
    _ui.auto.disabled = gpu;
    _ui.auto.textContent = auto && !gpu ? "STOP AUTO" : "AUTO SOAK";
    _ui.rec.disabled = auto;
    Dom.paintPressed(_ui.rec, r.isOn());
    _ui.share.disabled = !have; _ui.copy.disabled = !have;
    if (!_ui.status.dataset.msg) {
      _ui.status.textContent = gpu ? "GPU test " + (GpuTestRun.status().state || "") + " · " + fmt(r.elapsedMs()) : auto ? "auto soak " + (SoakRun.status().state || "") + " · " + fmt(r.elapsedMs()) + " · " + r.count() + " samples" : r.isOn() ? "recording · " + fmt(r.elapsedMs()) + " · " + r.count() + " samples"
        : (have ? "saved run: " + r.count() + " samples" : "idle — nothing runs until you tap RECORD");
    }
  }
  // One timer for the flash: a second flash restarts the 4 s hold instead of being wiped by the first one's timer.
  let _flashTimer = 0;
  function flash(msg) {
    setStatus(msg); _ui.status.dataset.msg = "1";
    if (_flashTimer) clearTimeout(_flashTimer);
    _flashTimer = setTimeout(() => { _flashTimer = 0; if (_ui) { delete _ui.status.dataset.msg; paintUI(); } }, 4000);
  }

  function onRecord(quick) {
    const r = recorder();
    if (r.isOn()) { r.stop(); flash("stopped · " + r.count() + " samples · tap SHARE"); }
    else {
      safe(() => { if (typeof GameMetrics !== "undefined" && GameMetrics.ensureTelemetry) GameMetrics.ensureTelemetry(); }, null);
      r.start({ quick: quick === true }); kick();
      flash(quick === true ? "quick facts: stay on this screen 30 s" : "recording — resume and race 15 min");
    }
    paintBadge(); paintUI();
  }
  function onAuto() {
    if (typeof SoakRun === "undefined" || !SoakRun.create) { flash("auto soak unavailable on this build"); return; }
    if (SoakRun.active()) { SoakRun.stop("stopped"); flash("auto soak stopped"); paintUI(); return; }
    flash("auto soak: building a wet Monza race, keep this screen on");
    SoakRun.start().then((ok) => { if (!ok) flash("auto soak could not start"); paintUI(); });
  }
  function onGpuTest() {
    if (typeof GpuTestRun === "undefined") { flash("GPU test unavailable on this build"); return; }
    if (GpuTestRun.active()) { GpuTestRun.stop(); flash("GPU test stopped · tap SHARE"); paintUI(); return; }
    flash("GPU test: dry Monza, helmet cam, ~" + GpuTestRun.TOTAL_MIN + " min — keep this screen on");
    GpuTestRun.start({ onDone: () => { flash("GPU test done · tap SHARE"); paintUI(); } }).then((ok) => { if (!ok) flash("GPU test could not start"); paintUI(); });
  }
  function current() { const r = recorder(); return { text: r.serialize(), name: fileName(r.record()) }; }
  function onShare() {
    const r = recorder(); if (r.isOn()) r.stop();
    const c = current(); if (!c.text) return;
    share(c.text, c.name).then((res) => {
      if (res.how === "download") showLink(res);
      flash(res.how === "share" ? "shared" : res.how === "cancelled" ? "share cancelled" : res.how === "download" ? "saved: tap the link below" : "cannot share here: use COPY");
    });
    paintUI();
  }
  function showLink(res) {
    if (!_ui) return;
    _ui.link.innerHTML = "";
    const a = document.createElement("a");
    a.href = res.url; a.download = res.name; a.textContent = "DOWNLOAD " + res.name;
    _ui.link.appendChild(a);
  }
  function onCopy() {
    const c = current(); if (!c.text) return;
    copy(c.text).then((ok) => flash(ok ? "copied " + Math.round(c.text.length / 1024) + " KB" : "copy blocked: use SHARE"));
  }

  function mount() {
    if (typeof document === "undefined") return false;
    if (document.getElementById("pm-phonerec")) return true;
    const host = document.querySelector("#pm-metrics-details .pm-metrics-sub-body");
    if (!host) return false;
    const box = document.createElement("div");
    box.id = "pm-phonerec"; box.setAttribute("role", "group"); box.setAttribute("aria-label", "Phone test recorder");
    const h = document.createElement("p"); h.className = "adv-help"; h.style.fontWeight = "700"; h.textContent = "PHONE TEST";
    const how = document.createElement("ol"); how.className = "adv-help";
    HOWTO.forEach((l) => { const li = document.createElement("li"); li.textContent = l.replace(/^\d\. /, ""); how.appendChild(li); });
    const au = document.createElement("p"); au.className = "adv-help"; au.textContent = HOWTO_GPU + " " + HOWTO_AUTO;
    const ab = document.createElement("ol"); ab.className = "adv-help";
    HOWTO_AB.forEach((l) => { const li = document.createElement("li"); li.textContent = l; ab.appendChild(li); });
    const row = document.createElement("div"); row.style.margin = "0";
    const mk = (id, label, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.id = id; b.textContent = label;
      b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
      row.appendChild(b); return b;
    };
    _ui = { gpu: mk("pm-phonerec-gpu", "GPU TEST", onGpuTest), auto: mk("pm-phonerec-auto", "AUTO SOAK", onAuto), rec: mk("pm-phonerec-rec", "RECORD", onRecord), quick: mk("pm-phonerec-quick", "QUICK 30s", () => onRecord(true)), share: mk("pm-phonerec-share", "SHARE", onShare), copy: mk("pm-phonerec-copy", "COPY", onCopy) };
    _ui.status = document.createElement("p"); _ui.status.className = "adv-help"; _ui.status.setAttribute("role", "status");
    _ui.link = document.createElement("p"); _ui.link.className = "adv-help";
    [h, au, how, ab, row, _ui.status, _ui.link].forEach((n) => box.appendChild(n));
    host.appendChild(box);
    // A run that survived a tab kill is shareable without recording again.
    const r = recorder();
    if (!r.record()) { const txt = liveEnv().load(); if (txt) r.adopt(txt); }
    paintUI();
    return true;
  }

  function init() {
    if (typeof document === "undefined" || typeof setTimeout !== "function") return;
    [400, 1200, 2500, 5000].forEach((ms) => setTimeout(mount, ms));
    if (document.addEventListener) document.addEventListener("visibilitychange", () => {
      const r = recorder(); if (r.isOn()) r.visibility(document.visibilityState);
    });
    try { Log.info("game", "PhoneRecorder.init"); } catch (_) { /* Log not loaded */ }
  }
  init();

  return {
    SCHEMA, SAMPLE_MS, WINDOW_FRAMES, CADENCE_FRAMES, MAX_SAMPLES, HOWTO,
    create, liveEnv, numericLeaves, fileName, share, copy, download, mount,
    start: (owner) => { const ok = recorder().start({ owner }); kick(); paintBadge(); paintUI(); return ok; },
    stop: (owner) => { const ok = recorder().stop(owner); paintBadge(); paintUI(); return ok; },
    attach: (key, val) => recorder().attach(key, val),
    // Before a benchmark copies the save: a killed run not yet read back is adopted first, which folds it too.
    fold: () => { const r = recorder(); if (!r.record()) { const txt = liveEnv().load(); return !!txt && r.adopt(txt); } return r.fold(); },
    isOn: () => recorder().isOn(), json: () => recorder().serialize(),
  };
})();

Object.freeze(PhoneRecorder);
