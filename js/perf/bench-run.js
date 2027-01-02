/* Apex 26 — BenchRun: SETTINGS > GRAPHICS > BENCHMARK, a hands-free device benchmark with a results file.

   Pick a test, tap RUN, put the phone down. Each LEG reloads the page onto the three.js path it measures (THREE PATH:
   WEBGPU / WEBGL2 is only chosen at boot), seeds the sim (SEED), runs GPU TEST (js/perf/gpu-test-run.js: a dry Monza
   on the helmet camera, driven by SoakRun, through the default / s50 / mirrorOff / s75 / s100 / again phases) and
   times race entry twice: COLD is the first race after the reload, WARM a second start right after. The plan lives in
   localStorage under KEY so it survives every reload; when the last leg ends the player's own renderer settings come
   back, the page reloads once more if they changed, and this page reopens on the results with SAVE FILE and COPY.

   Other leg kinds run on the same reload and restore: "race" (one track and weather, timed 25 s), "lap" (ONE LAP /
   QUICK PATHS: the first timed lap of Monza, every frame of it), "garage" (tabs, liveries, spin) and "livery" (LIVERY
   EDIT: a new livery edited through the controls a player taps, each edit timed to its presented frame, with the GPU
   counters after a three-edit warm-up and at the end). Race, lap and GPU TEST legs hold quality tier and resolution
   from before the race starts and put them back on every exit (GpuTestRun.holdQuality); each step stores both, with
   its missed refreshes and mean CPU spans.

   A leg the page never finished (iOS killed the tab, a WebGPU device loss reloaded it) reads as state "running" on
   the next boot: it is recorded as "reloaded" and the run moves on, so a crash is a result, not a loop. A leg that
   ends early (page hidden, soak refused, a race that never started) is recorded with its reason and the run goes on. Nothing here runs until RUN: idle, the
   module only mounts a button and, after a reload it started, resumes its own plan. */
const BenchRun = (function () {
  "use strict";

  const KEY = "apex26.benchRun";
  const SCHEMA = "apex26.bench/2";   // /2 adds leg.capture, steps[].cap and plan.capture (js/perf/bench-capture.js); /1 plans still resume
  const SCHEMAS = ["apex26.bench/1", SCHEMA];
  const SEED = 42;
  const gpu = (path) => ({ kind: "gpu", path, label: path ? "GPU TEST " + path.toUpperCase() : "GPU TEST" });
  const race = (track, weather, tod, label) => ({ kind: "race", path: null, track, weather, tod, label });
  // ONE LAP / QUICK PATHS: Monza dry on the helmet camera, GPU TEST's own scene, so a lap reads against its phases.
  const lap = (path) => ({ kind: "lap", path, track: "monza", weather: "dry", tod: "default", label: path ? "Lap " + path.toUpperCase() : "Lap" });
  // Repeat each reference after both changes to detect thermal and timing drift.
  function graphicsLegs(weather, tod, label, order) {
    const variants = { base: "Current settings", resolution: "Lower resolution", mirror: "Mirror off" };
    return ["base", ...order, "base"].map((variant) => Object.assign(
      race("monza", weather, tod, label + " · " + variants[variant]), { variant }));
  }
  // COMPARE (#16430): one build's answer for tools/perf/bench-compare.mjs to hold against another's. One leg warms the
  // phone and is thrown away; six equal legs follow, each long enough to even out the track.
  function compareLegs() {
    const leg = (label, extra) => Object.assign(race("monza", "dry", "default", label), { ms: 30000 }, extra);
    return [leg("Warm-up (not counted)", { warmup: true }), ...[1, 2, 3, 4, 5, 6].map((i) => leg("Sample " + i))];
  }
  const TESTS = [
    { id: "paths", label: "WEBGPU vs WEBGL2", legs: [gpu("webgpu"), gpu("webgl2"), gpu("webgl2"), gpu("webgpu")],
      help: "three.js on both paths, alternating: WebGPU, WebGL2, WebGL2, WebGPU. The game reloads between legs. About 20 min." },
    { id: "graphics", label: "GRAPHICS CHECK", legs: [
      ...graphicsLegs("dry", "day", "Dry day", ["resolution", "mirror"]),
      ...graphicsLegs("rain", "night", "Wet night", ["mirror", "resolution"]),
    ], help: "Compare your current settings with lower resolution and with the rear-view mirror off. Eight short races reload between samples. Pause to cancel. About 8 min." },
    { id: "current", label: "THIS PATH", legs: [gpu(null)],
      help: "GPU TEST once on the renderer you have now, plus race entry. About 6 min." },
    { id: "races", label: "WEATHER & TRACKS", legs: [race("monza", "dry", "default", "Monza dry"), race("monza", "rain", "default", "Monza rain"),
      race("monza", "dry", "night", "Monza night"), race("singapore", "dry", "night", "Singapore night"), race("spa", "rain", "default", "Spa rain"),
      race("monaco", "dry", "default", "Monaco dry")],
      help: "Six races on the renderer you have now: Monza dry, rain and night, Singapore night, Spa rain, Monaco. Each one reloads, starts cold and is timed for 25 s. About 8 min." },
    { id: "garage", label: "GARAGE", legs: [{ kind: "garage", path: null, label: "Garage" }],
      help: "Opens the GARAGE, steps through every tab, tries four liveries and spins the car, timing each step. Your garage choices are put back afterwards. About 3 min." },
    { id: "lap", label: "ONE LAP", legs: [lap(null)],
      help: "One timed lap of Monza, dry, helmet camera, on the renderer you have now: race entry, then every frame of the lap. About 2 min." },
    { id: "quick", label: "QUICK PATHS", legs: [lap("webgpu"), lap("webgl2")],
      help: "One timed lap of Monza on WebGPU, then one on WebGL2. The game reloads between them. About 5 min." },
    { id: "livery", label: "LIVERY EDIT", legs: [{ kind: "livery", path: null, label: "Livery" }],
      help: "Paints a new livery in the GARAGE (colours, palette, finish, pattern, number font, sponsors, styles), saves it and fits two parts, timing every edit and counting GPU memory. Your garage is put back afterwards. About 2 min." },
    { id: "compare", label: "COMPARE BUILDS", legs: compareLegs(),
      help: "Six equal races after a warm-up, to tell a faster build from a slower one. Save the file, then run it again on the other build. About 8 min." },
  ];
  const READY_MS = 60000, COLD_MS = 300000, WARM_MS = 60000, RACE_MS = 20000, SETTLE_MS = 5000, LAP_MS = 240000;

  // The longest test runs ~20 min; a "running" plan older than this was force-quit, not reloaded mid-leg.
  const STALE_PLAN_MS = 60 * 60 * 1000;
  let _G = null, _ui = null, _pick = "graphics", _busy = false, _stopping = false, _reloading = false, _hold = null;
  function r2(n) { return PerfSpans.r2(n); }
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  // BenchCapture (js/perf/bench-capture.js): per-leg profiling; absent, the run is the /1 run.
  const BC = () => (typeof BenchCapture !== "undefined" ? BenchCapture : null);
  function log(msg) { try { Log.info("game", "BenchRun " + msg); } catch (_) { /* Log not loaded */ } }
  function store() { return typeof GameStore !== "undefined" && GameStore.store ? GameStore.store : null; }
  const plan$ = PerfSpans.rawStore(KEY);
  function load() { try { const t = plan$.get(); return t ? JSON.parse(t) : null; } catch (_) { return null; } }
  /** false: the plan is not on disk (blocked or full storage), so the run cannot cross a reload (#5006). */
  function save(p) { try { return plan$.set(JSON.stringify(p)); } catch (_) { return false; } }
  // A mid-run save that storage refuses would lose the leg index silently: log it and say so (#12610 B3).
  function saveStep(p) { const ok = save(p); if (!ok) { log("plan save refused at leg " + p.i); say("BENCHMARK could not save progress: free storage"); } return ok; }
  function clear() { plan$.del(); }

  function newPlan(testId, prefs) {
    const t = TESTS.find((x) => x.id === testId) || TESTS[0];
    return { schema: SCHEMA, test: t.id, seed: SEED, state: "running", i: 0, startedAt: new Date().toISOString(), finishedAt: null,
      prefs, show: false, facts: null, legs: t.legs.map((l) => Object.assign({}, l, { state: "pending" })) };
  }

  const RP = () => (typeof RendererPicker !== "undefined" ? RendererPicker : null);
  function readPrefs() {
    const s = store();
    return { backend: s ? s.raw("apex26.gfxBackend") : null, threePath: s ? s.raw("apex26.tlxForceGL") : null };
  }
  function writePrefs(p) {
    const s = store(); if (!s) return;
    for (const [k, v] of [["apex26.gfxBackend", p.backend], ["apex26.tlxForceGL", p.threePath]]) { if (v == null) s.rawDel(k); else s.rawSet(k, v); }
    try { for (const k of (RP() && RP().RENDERER_SS_KEYS) || []) sessionStorage.removeItem(k); } catch (_) { /* private mode */ }
  }
  // Point the next boot at three.js on `path` ("webgpu" | "webgl2"); null keeps whatever the player has.
  function pathPrefs(path, base) { return path ? { backend: "three", threePath: path === "webgl2" ? "1" : "0" } : base; }
  function liveRenderer() {
    try {
      const picker = RP(), three = picker && picker.liveThreeApi();
      const backend = three ? "three" : picker && picker.liveBackend();
      const api = three || backend;
      if (api === "webgpu" || api === "webgl2") return { backend, api };
    } catch (_) { /* renderer still booting */ }
    return null;
  }

  // What this page measures with (#16430): a leg reloads and can pick up a new build or another switch half way, so each
  // leg stores its own. Switch names only, never other text from the address.
  function madeWith() {
    const get = (f) => { try { const v = f(); return v == null ? null : v; } catch (_) { return null; } };
    const labs = get(() => [...new Set((new URLSearchParams(location.search).get("lab") || "").split(",").map((s) => s.trim()).filter(Boolean))]
      .map((n) => (/^[A-Za-z0-9]{1,32}$/.test(n) ? n : "unlisted")).sort()) || [];
    return { sha: get(() => document.querySelector('meta[name="apex-sha"]').content), labs, preset: get(() => GfxQuality.current()), field: null, mirror: null };
  }
  // The names of what changed between the legs that ran; empty for a run that measured one thing. Pure.
  function mixedIn(legs) {
    const made = legs.map((l) => l.made).filter(Boolean);
    return ["sha", "labs", "preset", "field", "mirror"].filter((k) => new Set(made.filter((m) => m[k] != null || k === "sha").map((m) => JSON.stringify(m[k]))).size > 1);
  }
  function stillRunning() { const p = load(); return !_stopping && !!(p && p.state === "running"); }
  // Screen Wake Lock: a hands-free run must not let the phone sleep. The browser drops the lock whenever the page hides,
  // so it is asked for again on visible and on every post-reload resume. Unsupported = silent; refused = one hint.
  // Overlapping callers (run, resume, onVisible) share the one in-flight request (_wlAsk), and a release that lands
  // while it is in flight (_wlGen) releases the lock it returns, so no sentinel is ever orphaned.
  let _wl = null, _wlHint = false, _wlAsk = null, _wlGen = 0;
  function wakeAcquire() {
    if (_wlAsk) return _wlAsk;
    const gen = _wlGen;
    const ask = (async () => {
      try {
        const w = typeof navigator !== "undefined" ? navigator.wakeLock : null;
        if (!w || typeof w.request !== "function" || (_wl && !_wl.released)) return;
        const l = await w.request("screen");
        if (gen !== _wlGen) { try { const r = l.release(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* already released */ } return; }
        _wl = l; _wlHint = false; log("wake lock held");
      } catch (e) { if (gen !== _wlGen) return; _wl = null; _wlHint = true; log("wake lock refused " + (e && e.name)); if (_ui) say("Screen may sleep: set Auto-Lock to Never"); }
    })();
    _wlAsk = ask;
    ask.then(() => { if (_wlAsk === ask) _wlAsk = null; });
    return ask;
  }
  function wakeRelease() {
    const l = _wl; _wl = null; _wlHint = false; _wlGen++; _wlAsk = null;
    try { if (l && !l.released) { const r = l.release(); if (r && r.catch) r.catch(() => {}); } } catch (_) { /* already released */ }
  }
  function onVisible() { try { if (document.visibilityState === "visible" && stillRunning()) wakeAcquire(); } catch (_) { /* no document */ } }
  function reload() { log("reload"); try { _reloading = true; location.reload(); } catch (_) { _reloading = false; } }
  // The plan goes to disk BEFORE the leg's renderer pins: a refused write reloads nothing and pins nothing (#5006).
  function startLeg(plan) {
    const leg = plan.legs[plan.i];
    leg.state = "booting";
    if (!save(plan)) { refuse(plan); return false; }
    if (plan.test !== "graphics") writePrefs(pathPrefs(leg.path, plan.prefs));
    reload();
    return true;
  }
  /** Storage refused the plan: end here, the player's renderer and keys as they were, and say why. */
  function refuse(plan) {
    log("refused: the plan could not be saved");
    _busy = false; wakeRelease();
    clear();
    if (plan.test !== "graphics") writePrefs(plan.prefs);   // an earlier leg's pins come off
    const base = "BENCHMARK needs free storage: nothing was run";
    let notice = base;
    say(notice);
    const onFail = (what) => (err) => {
      const why = (err && err.message) ? err.message : String(err || "unknown");
      log("refused: " + what + " failed: " + why);
      notice += " (" + what + " failed: " + why + ")";
      say(notice);
    };
    if (plan.restore) restore(plan.restore).catch(onFail("restore"));
    endRecorders(plan.recorders, plan.restore).catch(onFail("recorders"));
  }
  async function waitReady() {
    const t0 = now();
    while (now() - t0 < READY_MS) {
      if (_G && _G.state === "menu" && typeof GpuTestRun !== "undefined" && typeof SoakRun !== "undefined" && liveRenderer()) return true;
      await sleep(500);
    }
    return false;
  }
  // Start a race through `fn` and time it: buildMs = until the start promise settles, goMs = until state "race".
  // Neither wait is open-ended: a start that never settles inside limitMs is a result ("timeout"), not a hung leg.
  async function timedEntry(fn, limitMs) {
    const t0 = now(); let buildMs = null;
    const late = new Promise((res) => setTimeout(() => res("timeout"), limitMs));
    const ok = await Promise.race([Promise.resolve(fn()).then((v) => { buildMs = r2(now() - t0); return v; }, () => false), late]);
    if (ok === "timeout") return { ok: false, buildMs: null, timedOut: true };
    if (!ok) return { ok: false, buildMs };
    while (now() - t0 < limitMs && !(_G && _G.state === "race")) await sleep(50);
    return { ok: _G && _G.state === "race", buildMs, goMs: _G && _G.state === "race" ? r2(now() - t0) : null };
  }
  async function runLeg(plan) {
    const leg = plan.legs[plan.i];
    if (!(await waitReady())) { leg.state = "failed"; leg.reason = "game not ready after reload"; return false; }
    if (!stillRunning()) return "aborted";
    const live = liveRenderer();
    if (!live) { leg.state = "failed"; leg.reason = "renderer unavailable"; return false; }
    Object.assign(leg, live);
    const wanted = pathPrefs(leg.path, plan.prefs || {});
    const pin = wanted.threePath === "1" ? "webgl2" : wanted.threePath === "0" ? "webgpu" : null;
    leg.rendererMismatch = !!((wanted.backend && wanted.backend !== live.backend)
      || (live.backend === "three" && pin && pin !== live.api));
    try { leg.engine = document.getElementById("game").getAttribute("data-engine"); } catch (_) { leg.engine = null; }
    try { leg.fallbackWhy = sessionStorage.getItem("apex26.gfxFallbackWhy"); } catch (_) { leg.fallbackWhy = null; }
    if (!plan.facts) try { plan.facts = PhoneRecorder.liveEnv().facts(); } catch (_) { plan.facts = null; }
    leg.made = madeWith();
    leg.state = "running"; save(plan);
    if (BC()) BC().legStart(leg, _G);
    try { return await legBody(plan, leg); } finally {
      if (leg.kind !== "garage" && leg.kind !== "livery" && _G.cars && _G.cars.length) {   // the race's own grid; a race that never started has none
        leg.made.field = _G.cars.length;
        try { leg.made.mirror = MirrorPass.instance().mode(); } catch (_) { /* no mirror on this page */ }
      }
      if (BC()) leg.capture = BC().legEnd();
    }
  }
  // A timed race under held quality: taken before the race starts, given back on finish, throw, or stop() (which ends _hold).
  async function heldLeg(fn, plan, leg) {
    const hold = _hold = GpuTestRun.holdQuality();
    try { return await fn(plan, leg); } finally { hold.end(); if (_hold === hold) _hold = null; }
  }
  async function legBody(plan, leg) {
    if (leg.kind === "race") return heldLeg(raceLeg, plan, leg);
    if (leg.kind === "garage") return garageLeg(plan, leg);
    if (leg.kind === "lap") return heldLeg(lapLeg, plan, leg);
    if (leg.kind === "livery") return liveryLeg(plan, leg);
    let result = null;
    const done = new Promise((res) => { leg._res = res; });
    _G.seed = plan.seed;
    const cold = await timedEntry(() => GpuTestRun.start({ onDone: (r) => { result = r; leg._res(); } }), COLD_MS);
    if (!cold.ok) { leg.state = "failed"; leg.reason = "GPU TEST could not start"; leg.entry = { cold }; return false; }
    await done;
    if (!stillRunning()) return "aborted";   // STOP BENCHMARK ended the plan under this leg
    leg.gpuTest = result;
    // WARM: the same race again in this page. SoakRun's finish paused the game: RESUME through the pause menu's
    // own button (the player's path), confirm it took, then start, time and stop.
    try { const b = document.getElementById("pm-resume"); if (_G.paused && b) b.click(); } catch (_) { /* pause is a courtesy */ }
    await until(() => !_G.paused, 3000);
    leg.warmPaused = !!_G.paused;
    _G.seed = plan.seed;
    const warm = await timedEntry(() => SoakRun.start({ minutes: 0.2, weather: "dry", cam: "helmet" }), WARM_MS);
    try { if (SoakRun.active()) SoakRun.stop("bench-warm"); } catch (_) { /* soak gone */ }
    leg.entry = { cold, warm };
    leg.state = result && result.reason === "complete" ? "done" : "failed";
    if (leg.state === "failed") leg.reason = "GPU TEST ended: " + (result ? result.reason : "no result");
    delete leg._res;
    return leg.state === "done";
  }
  // Race, lap and GPU TEST legs time frames DRAWN, not rAF callbacks (#15635 M11): at a 30 / 45 render rate the screen still
  // calls back at 60. Null where nothing counts draws. Garage and livery steps time callbacks; `frameBasis` says which.
  const drawn = () => (GpuTestRun.drawCount() === null ? null : GpuTestRun.drawCount);
  // Frame intervals over `ms` after `settleMs`, with program links / pipelines counted inside the window (GPU TEST's stats).
  // record() starts counting; the function it returns stops and gives the stats: missed refreshes, held quality and CPU spans included.
  function record(drawCount) {
    const counts = { links: 0, pipes: 0 }, unhook = GpuTestRun.hookCounts(counts), w = GpuTestRun.watch(), gpu = GpuTestRun.gpuReader(), d = [];
    let prev = null, on = true, lastDraw = drawCount && drawCount();
    const tick = (ts) => {
      if (!on) return;
      w.note(); gpu.note(!(_G && _G.paused));
      const draw = drawCount && drawCount();
      if (_G && _G.paused) { prev = null; lastDraw = draw; }   // the gap across a pause is not a frame
      else if (!drawCount || draw !== lastDraw) {
        if (prev !== null) d.push(ts - prev);
        prev = ts;
        lastDraw = draw;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    let st = null;   // idempotent: liveryLeg's finally stops it again after its own stop or a throw (#10519 T3)
    return () => {
      if (st) return st;
      on = false; unhook();
      st = Object.assign(GpuTestRun.windowStats(d, gpu, counts), BenchSummary.overs(d), { n33ThresholdMs: BenchSummary.OVER_MS, frameBasis: drawCount ? "drawn" : "callbacks" }, w.end());
      const cap = BC() && BC().step();
      if (cap) st.cap = cap;
      return st;
    };
  }
  async function measure(ms, settleMs, drawCount) {
    await sleep(settleMs);
    const end = record(drawCount);
    try { await sleep(ms); } finally { end(); }   // a throw must not leave the rAF loop and hooks running (#16222)
    return end();
  }
  async function until(f, ms) { const t0 = now(); while (now() - t0 < ms) { try { if (f()) return true; } catch (_) { /* not yet */ } await sleep(100); } return false; }
  // heldLeg holds the scale and tier for every leg, so only the named option changes.
  async function graphicsSample(leg) {
    const gfx = typeof GLX !== "undefined" && GLX;
    if (!gfx || !gfx.getRenderScale || !gfx.setRenderScale || typeof PerfGov === "undefined") return null;
    const mp = typeof MirrorPass !== "undefined" && MirrorPass.instance();
    const scale = gfx.getRenderScale();
    const mode = mp && mp.mode();
    try {
      if (leg.variant === "resolution") gfx.setRenderScale(scale > 0.76 ? 0.75 : 0.5);
      if (leg.variant === "mirror" && mp) mp.setMode("off", { persist: false });
      const step = await measure(RACE_MS, SETTLE_MS, drawn());
      return Object.assign(step, { scale: gfx.getRenderScale(), tier: PerfGov.tier(),
        mirror: !!(mp && mp.drawing()) });
    } finally {
      if (leg.variant === "mirror" && mp) mp.setMode(mode, { persist: false });
    }
  }

  // Which race the leg drove (SoakRun.fingerprint): bench-compare.mjs holds it against the other build's. Read before the soak stops.
  const drive = () => { try { return SoakRun.fingerprint(); } catch (_) { return null; } };
  async function raceLeg(plan, leg) {
    _G.seed = plan.seed;
    const ms = leg.ms || RACE_MS;
    const cold = await timedEntry(() => SoakRun.start({ track: leg.track, weather: leg.weather, tod: leg.tod, minutes: 2, cam: "helmet", markS: ms / 1000 }), COLD_MS);
    leg.entry = { cold };
    if (!cold.ok) { leg.state = "failed"; leg.reason = "race could not start"; return false; }
    const st = leg.variant ? await graphicsSample(leg) : await measure(ms, SETTLE_MS, drawn());
    leg.drive = drive();
    const alive = SoakRun.active(), why = alive ? null : (SoakRun.status() || {}).reason;
    try { if (alive) SoakRun.stop("bench"); } catch (_) { /* soak gone */ }
    if (!stillRunning()) return "aborted";
    if (!alive) { leg.state = "failed"; leg.reason = "race ended early: " + why; return false; }
    if (!st) { leg.state = "failed"; leg.reason = "resolution control unavailable"; return false; }
    leg.steps = [Object.assign({ id: "race" }, st)];
    leg.state = "done";
    return true;
  }
  // ONE LAP: every frame from the lights to the first timed lap (the run-up to the line, then lap 1 standing).
  async function lapLeg(plan, leg) {
    _G.seed = plan.seed;
    const cold = await timedEntry(() => SoakRun.start({ track: leg.track, weather: leg.weather, tod: leg.tod, minutes: LAP_MS / 60000 + 1, cam: "helmet", markS: RACE_MS / 1000 }), COLD_MS);   // the soak outlives the cap, so a slow lap reads as one
    leg.entry = { cold };
    if (!cold.ok) { leg.state = "failed"; leg.reason = "race could not start"; return false; }
    const end = record(drawn()), timed = () => { const P = _G.player; return P && P.lastLap > 0 ? P.lastLap : 0; };
    try { await until(() => timed() || !SoakRun.active() || !stillRunning(), LAP_MS); } finally { end(); }
    leg.drive = drive();
    const st = end(), lapS = timed(), alive = SoakRun.active(), why = alive ? null : (SoakRun.status() || {}).reason;
    try { if (alive) SoakRun.stop("bench"); } catch (_) { /* soak gone */ }
    if (!stillRunning()) return "aborted";
    if (!lapS) { leg.state = "failed"; leg.reason = alive ? "no timed lap in " + LAP_MS / 60000 + " min" : "race ended early: " + why; return false; }
    leg.steps = [Object.assign({ id: "lap", lapS: r2(lapS) }, st)];
    leg.state = "done";
    return true;
  }
  // Every apex26.* key but the plan (run() takes it, finishPlan puts it back) and the data hub's disposable caches
  // (store.js DISPOSABLE_PREFIXES): copying those could double the origin's use, and restore leaves them alone (#5006).
  const DISPOSABLE = ["apex26.api.", "apex26.realrace."];
  // Nor a device-only key (the bridge token): never copied, never put back (#6638).
  const deviceOnly = (k) => typeof SaveSchemaRegistry !== "undefined" && SaveSchemaRegistry.deviceOnly(k);
  // Nor a recorder blob (PhoneRecorder mirrors up to 600 KB to apex26.phoneRec): a copy inside the plan doubled the
  // origin's use and rode every save(). The player's recording is stashed ONCE in sessionStorage (it survives the
  // run's reloads), plan.recorders lists which ones they had, and endRecorders puts those back and drops one the
  // run made (#12610 B3). Through GameStore's raw lane, the lane PhoneRecorder writes.
  const RECORDERS = ["apex26.phoneRec"], STASH = "@bench";
  const kept = (k) => !!k && k.indexOf("apex26.") === 0 && k !== KEY && !DISPOSABLE.some((p) => k.indexOf(p) === 0) && !deviceOnly(k)
    && !RECORDERS.some((r) => k === r || k.indexOf(r + ".") === 0);   // nor its blocks (phoneRec.<n>, #15640)
  function stashRecorders() {
    const had = [];
    for (const k of RECORDERS) {
      try { const v = PerfSpans.rawStore(k).get(); if (v == null) continue; had.push(k); sessionStorage.setItem(k + STASH, v); }
      catch (_) { log("recorder stash refused: " + k); }   // blocked or full: the run may overwrite that recording
    }
    return had;
  }
  async function endRecorders(had, legacy) {
    // PerfSpans.rawStore: GameStore's raw lane when it is up, else plain storage (the one raw-key home, #9200).
    const S = store(), raw = (k) => PerfSpans.rawStore(k);
    try {
      for (const k of RECORDERS) {
        const r = raw(k);
        if (!Array.isArray(had)) {   // a plan from before #12610 holds the recording in its snapshot
          if (!legacy) continue;
          if (typeof legacy[k] === "string") r.set(legacy[k]); else if (r.get() != null) r.del();
          continue;
        }
        let v = null; try { v = sessionStorage.getItem(k + STASH); sessionStorage.removeItem(k + STASH); } catch (_) { v = null; }
        if (had.indexOf(k) < 0) { if (r.get() != null) r.del(); }
        else if (v != null && r.get() !== v) r.set(v);
      }
    } catch (_) { /* blocked storage */ }
    if (S && S.mirrorFlush) await S.mirrorFlush();
  }
  function snapshot() {
    const o = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (kept(k)) o[k] = localStorage.getItem(k); } } catch (_) { /* blocked storage */ }
    return o;
  }
  // Through GameStore.write, not localStorage: livery / parts / setup keys are mirrored to IndexedDB (store.js
  // AUTHORED_KEY) and a key localStorage lacks is written back from that mirror at boot, so a bare removeItem came
  // back on the next load. write() queues the mirror delete too; mirrorFlush() commits it before the reload.
  async function restore(snap) {
    const S = store(), short = (k) => k.slice("apex26.".length);
    try {
      const keys = []; for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      for (const k of keys) {
        if (!kept(k) || k in snap) continue;
        if (S) S.write(short(k), undefined); else localStorage.removeItem(k);
      }
      for (const k of Object.keys(snap)) {
        if (!kept(k) || localStorage.getItem(k) === snap[k]) continue;   // an old plan may hold the token
        let v, json = false; try { v = JSON.parse(snap[k]); json = JSON.stringify(v) === snap[k]; } catch (_) { json = false; }
        if (S && json) S.write(short(k), v); else localStorage.setItem(k, snap[k]);
      }
    } catch (_) { /* blocked storage */ }
    if (S && S.mirrorFlush) await S.mirrorFlush();
  }
  // The title's GARAGE button, timed to a sheet with tabs; the arrival animation is skipped as a player would.
  async function openGarage(leg) {
    const D = document;
    const t0 = now(), open = D.getElementById("mb-garage");
    if (!open) { leg.state = "failed"; leg.reason = "no GARAGE button"; return false; }
    open.click();
    const ok = await until(() => { const cs = D.getElementById("carsetup"); return cs && !cs.hidden && !cs.hasAttribute("aria-busy") && D.querySelector('#cs-tabs [role="tab"]'); }, 60000);
    leg.entry = { cold: { ok, goMs: ok ? r2(now() - t0) : null } };
    if (!ok) { leg.state = "failed"; leg.reason = "the garage did not open"; return false; }
    const skip = D.getElementById("cs-arrival-skip");
    if (skip && skip.offsetParent) skip.click();
    return true;
  }
  async function garageLeg(plan, leg) {
    const D = document;
    if (!(await openGarage(leg))) return false;
    const steps = [Object.assign({ id: "idle" }, await measure(5000, 2000))];
    const tabs = () => Array.from(D.querySelectorAll('#cs-tabs [role="tab"]')).filter((b) => !b.disabled && b.offsetParent);
    const name = (b) => String(b.id || "").replace(/^cs-tab-/, "") || String(b.textContent || "").trim().toLowerCase();   // setup-sheet.js csTabId
    for (const id of tabs().map(name)) {
      const b = tabs().find((x) => name(x) === id); if (!b) continue;
      b.click(); steps.push(Object.assign({ id: "tab " + id }, await measure(2500, 800)));
      if (!stillRunning()) return "aborted";
    }
    const liv = tabs().find((b) => name(b) === "livery");
    if (liv) {
      liv.click(); await sleep(800);
      const opts = Array.from(D.querySelectorAll("#cs-options .cs-liv:not(.cs-liv-create)")).filter((b) => b.offsetParent).slice(0, 4);
      for (let i = 0; i < opts.length; i++) { opts[i].click(); steps.push(Object.assign({ id: "livery " + (i + 1) }, await measure(2500, 1000))); }
    }
    const spin = D.getElementById("cs-view-spin");
    if (spin) { spin.click(); steps.push(Object.assign({ id: "spin" }, await measure(8000, 1000))); spin.click(); }
    const back = D.getElementById("cs-back"); if (back) back.click();
    leg.steps = steps; leg.state = "done";
    return true;
  }
  // The counters tests/specs/garage-livery-churn.spec.js reads (TLX only; another renderer reports nulls).
  function memSample() {
    const o = { textures: null, geometries: null, texMB: null, geoLive: null, sticky: null, flapRuns: null, flapSets: null };
    const T = (_G && _G.gfx && _G.gfx.__tlx) || (typeof GLX !== "undefined" ? GLX.__tlx : null);   // the bound TLX, as experience.js reads it
    try {
      const m = T.memState(), k = m.geoKinds || {};
      Object.assign(o, { textures: m.rTex, geometries: m.rGeo, geoLive: m.geoLive, sticky: (k.chunk || 0) + (k.carSh || 0) + (k.tex || 0),
        texMB: m.resources && m.resources.texturesSize != null ? r2(m.resources.texturesSize / 1048576) : null });
    } catch (_) { /* not TLX */ }
    try { o.flapRuns = T.coState().runs; } catch (_) { /* not TLX */ }
    try { o.flapSets = CarMesh.flapState().sets; } catch (_) { /* no flap cache */ }
    return o;
  }
  // Input to the frame that shows it: the rAF after the input's own work draws the edit, the next one has presented it.
  async function timedTap(fn) {
    const t0 = now();
    if (!fn()) return null;
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    return r2(now() - t0);
  }
  // LIVERY EDIT: CREATE a livery and edit it through the controls a player taps, SAVE & FIT, then fit two parts.
  // Each edit is the DOM event the control listens for (click, or a colour/slider input + change), never a draft write.
  async function liveryLeg(plan, leg) {
    const D = document, q = (sel) => D.querySelector(sel), qa = (sel) => Array.from(D.querySelectorAll(sel)).filter((b) => !b.disabled);
    if (!(await openGarage(leg))) return false;
    const tab = (id) => { const b = D.getElementById("cs-tab-" + id); if (!b || b.disabled) return false; b.click(); return true; };
    if (!tab("livery") || !(await until(() => q(".cs-liv-create"), 5000))) { leg.state = "failed"; leg.reason = "no livery CREATE"; return false; }
    await sleep(1500);
    const open = memSample();
    q(".cs-liv-create").click();
    if (!(await until(() => q('input[data-liv-field="c1"]'), 5000))) { leg.state = "failed"; leg.reason = "the livery editor did not open"; return false; }
    await sleep(1000);
    const set = (field, v) => () => {
      const inp = q('input[data-liv-field="' + field + '"]'); if (!inp || inp.disabled) return false;
      inp.value = String(v); inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    const tap = (sel, i) => () => { const b = qa(sel).filter((x) => !x.classList.contains("active"))[i || 0]; if (!b) return false; b.click(); return true; };
    const rowBtn = (label, i) => () => {
      const r = Array.from(D.querySelectorAll(".cs-liv-ed-row")).find((x) => (x.querySelector(".cs-liv-ed-lbl") || {}).textContent === label);
      const b = r && Array.from(r.querySelectorAll("button")).filter((x) => !x.disabled)[i]; if (!b) return false; b.click(); return true;
    };
    // An adjustable SPINE TOP design (LiveryDesign.PATTERNS), so DESIGN WIDTH below is live.
    const pattern = () => {
      const ids = (typeof LiveryDesign !== "undefined" && LiveryDesign.PATTERNS) || [];
      const b = qa('[data-cs-pill^="spineLogo:"]').find((x) => !x.classList.contains("active") && ids.includes(x.dataset.csPill.slice(10)));
      if (!b) return false; b.click(); return true;
    };
    // A part STYLE row starts on FITTED: its next pill is a style.
    const style = () => { const f = q('[data-cs-pill$=":fitted"]'); const b = f && f.nextElementSibling; if (!b || b.disabled) return false; b.click(); return true; };
    const edits = [["primary colour", set("c1", "#1a6bd8")], ["accent colour", set("c2", "#f2c014")], ["colour chip", tap("[data-cs-colour]", 1)],
      ["palette", rowBtn("PALETTE", 1)], ["finish", tap("[data-cs-finish]", 1)], ["pattern", pattern],
      ["pattern width", set("patternWidth", 70)], ["number font", tap('[data-cs-pill^="numFont:"]', 0)], ["sponsors", tap('[data-cs-pill^="sponsors:"]', 0)],
      ["body style", tap('[data-cs-pill^="bodyStyle:"]', 0)], ["part style", style]];
    // Then the accent dragged through colours never seen before: the churn tests/specs/garage-livery-churn.spec.js pins.
    for (let i = 1; i <= 4; i++) edits.push(["accent " + i, set("c2", "#" + (0x204060 + i * 0x0b0503).toString(16).slice(-6))]);
    const steps = [], all = record();
    let warm = null;
    try {
      const step = async (id, fn) => {
        const editMs = await timedTap(fn);
        if (editMs == null) { steps.push({ id: id + " (none)", editMs: null }); return; }
        steps.push(Object.assign({ id, editMs }, await measure(1500, 0)));
      };
      // The baseline is taken after a warm-up of three edits, as the churn spec takes it: the garage builds its bay,
      // atlas and first flap set lazily, and that first build is not an edit's cost.
      for (const [id, fn] of edits) {
        await step(id, fn);
        if (!stillRunning()) return "aborted";
        if (steps.length === 3) { await sleep(1500); warm = memSample(); }
      }
      await step("save & fit", () => { const b = q(".cs-liv-ed-save"); if (!b) return false; b.click(); return true; });
      // Two fitted parts in the first part tab that has a free, unlocked option (a locked row would spend on research).
      const part = () => qa('#cs-options .cs-opt[data-cs-opt]:not(.active):not(.locked):not(.over-budget)')[0];
      const cat = Array.from(D.querySelectorAll('#cs-tabs [role="tab"]')).map((b) => b.dataset.csCat).find((c) => c && !["team", "livery", "tune"].includes(c) && tab(c) && part());
      for (let i = 1; cat && i <= 2; i++) await step("fit " + cat + " " + i, () => { const b = part(); if (!b) return false; b.click(); return true; });
      steps.push(Object.assign({ id: "all edits" }, all()));
    } finally { all(); }   // a throwing tap would leave the rAF loop and the GPU hooks installed (#10519 T3)
    await sleep(3000);   // the paint jobs an edit queues (atlas, flaps, hi-res swap) land before the second count
    const after = memSample();
    leg.mem = { open, before: warm, after, growth: BenchSummary.growth(warm, after) };
    const back = D.getElementById("cs-back"); if (back) back.click();
    leg.steps = steps; leg.state = "done";
    return true;
  }
  async function finishPlan(plan, state, reloadAfter = true) {
    wakeRelease();
    plan.state = state; plan.finishedAt = new Date().toISOString(); plan.show = reloadAfter;
    plan.summary = BenchSummary.summarize(plan.legs); plan.scenes = BenchSummary.scenes(plan.legs);
    const mixed = mixedIn(plan.legs); if (mixed.length) plan.mixed = mixed;
    if (plan.test === "graphics" && state === "complete") plan.advice = BenchSummary.graphicsAdvice(plan.legs);
    if (BC()) plan.capture = BC().budget(plan);
    try { await endRecorders(plan.recorders, plan.restore); } catch (err) { log("recorders restore failed: " + ((err && err.message) || err)); }
    delete plan.recorders;
    if (plan.restore) {
      try { await restore(plan.restore); } catch (err) { log("restore failed: " + ((err && err.message) || err)); }
      plan.restoreAfter = plan.restore; delete plan.restore;
    }
    if (plan.test !== "graphics") writePrefs(plan.prefs);
    save(plan);
    log("done " + state);
    // Always reload: the results open over a fresh title screen, never over the paused race the last leg left.
    if (reloadAfter) reload();
  }
  async function resume() {
    const plan = load();
    if (!plan || SCHEMAS.indexOf(plan.schema) < 0) return;
    if (plan.state !== "running") {
      // A page that saved the garage on its way out could have written the run's picks back: check once, after the reload.
      if (plan.restoreAfter) {
        const snap = plan.restoreAfter; delete plan.restoreAfter; save(plan);
        const want = {}; for (const k of Object.keys(snap)) if (kept(k)) want[k] = snap[k];
        if (JSON.stringify(snapshot()) !== JSON.stringify(want)) {
          try { await restore(want); } catch (err) { log("restore failed: " + ((err && err.message) || err)); }
          reload(); return;
        }
      }
      if (plan.show) { plan.show = false; save(plan); if (await waitReady()) open(); }
      return;
    }
    // A force-quit run met days later is not resumed into a reload chain: it ends stopped, its prefs restored (#10519 T2).
    const age = Date.now() - Date.parse(plan.startedAt);
    if (age > STALE_PLAN_MS) { log("stale plan, " + Math.round(age / 60000) + " min old"); await finishPlan(plan, "stopped", false); return; }
    wakeAcquire();
    if (_busy) return; _busy = true;
    const leg = plan.legs[plan.i];
    if (leg && leg.state === "running") { leg.state = "reloaded"; leg.reason = "the page reloaded during this leg"; if (BC()) leg.crumb = BC().recover(); plan.i++; saveStep(plan); }
    else if (leg && leg.state === "booting") {
      let ok;
      try { ok = await runLeg(plan); }
      catch (err) { leg.state = "failed"; leg.reason = String(err && err.message || "benchmark interrupted"); }
      if (ok === "aborted" || !stillRunning()) { _busy = false; return; }
      // A failed leg is a result, not the end: it keeps its state and reason and the run goes on to the next leg,
      // so a phone left alone always comes back to a results page. Only STOP BENCHMARK ends a run early.
      plan.i++; saveStep(plan);
    }
    if (plan.i >= plan.legs.length) { await finishPlan(plan, "complete"); return; }
    startLeg(plan);
  }
  /** A `?bench=<id>` link (js/ui/deep-link.js): that test once, when `ready()` says the bare title is up. Unknown id: nothing. */
  function fromLink(id, ready, tries = 0) {
    if (!TESTS.some((t) => t.id === id)) log("link dropped: test unknown");
    else if (ready()) { if (!run(id)) log("link dropped: refused"); }   // asked once
    else if (tries < 40) setTimeout(() => fromLink(id, ready, tries + 1), 250);
    else log("link dropped: title never became live");
  }
  function run(testId) {
    if (stillRunning() || _stopping || !TESTS.some((t) => t.id === testId)) return false;   // an id can come from a link (?bench=)
    if (testId === "graphics" && _G && _G.state !== "menu") { say("Return to the title screen to start this test."); return false; }
    const plan = newPlan(testId, readPrefs());
    // Every apex26.* key as it was, put back by finishPlan: a race counts toward onboarding, a garage leg saves
    // livery picks. A soak leg's PHONE TEST recording goes too, the player's own put back (RECORDERS above).
    // A live recording is stored in blocks: fold them into the one key the stash copies (#15640).
    try { PhoneRecorder.fold(); } catch (_) { /* recorder missing: nothing recorded */ }
    plan.restore = snapshot(); plan.recorders = stashRecorders();
    log("start " + plan.test + " " + plan.legs.length + " legs");
    wakeAcquire();
    return startLeg(plan);
  }
  function stop() {
    const plan = load(); if (!plan || plan.state !== "running") return false;
    if (_stopping) return false;
    _stopping = true;
    if (_hold) _hold.end();
    try { if (typeof SoakRun !== "undefined" && SoakRun.active()) SoakRun.stop("stopped"); } catch (_) { /* nothing running */ }
    try { if (typeof GpuTestRun !== "undefined" && GpuTestRun.active()) GpuTestRun.stop(); } catch (_) { /* nothing running */ }
    const leg = plan.legs[plan.i]; if (leg && leg.state !== "done") { leg.state = "stopped"; leg.reason = "stopped by the player"; }
    finishPlan(plan, "stopped");
    return true;
  }

  function resultText() { const p = load(); return p && p.state !== "running" ? JSON.stringify(p) : ""; }
  function fileName(p) { return "apex26-bench-" + (p.test || "run") + "-" + String(p.finishedAt || p.startedAt || "").replace(/[:.]/g, "-").slice(0, 19) + ".json"; }

  const doc = () => (typeof document !== "undefined" ? document : null);
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(label, cls, fn) { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); return b; }
  function say(msg) { if (_ui) _ui.status.textContent = msg; }
  // The summary's cells as [name, cells per path] rows: a median with no samples (BenchSummary mid() → null) reads "–",
  // never "null" (#10618). Pure, so the node test reads it without a DOM.
  function summaryRows(sum) {
    const paths = Object.keys(sum), v = (x) => (x == null ? "–" : String(x));
    const ids = []; paths.forEach((k) => Object.keys(sum[k].phases).forEach((id) => { if (!ids.includes(id)) ids.push(id); }));
    const rows = [];
    const row = (name, f) => rows.push([name, paths.map((k) => f(sum[k]))]);
    ids.forEach((id) => row(id, (o) => { const p = o.phases[id]; return p ? v(p.missedPerMin) + " / " + v(p.hitchMsPerS) + " / " + v(p.fps) : "–"; }));
    ids.forEach((id) => row(id + " p50 / p95 ms", (o) => { const p = o.phases[id]; return p ? v(p.p50) + " / " + v(p.p95) : "–"; }));
    row("fill (ms per full frame)", (o) => v(o.fill));
    row("mirror cost (ms)", (o) => v(o.mirrorMs));
    row("race entry cold / warm (ms)", (o) => v(o.coldMs) + " / " + v(o.warmMs));
    row("shader links / pipelines mid-race", (o) => v(o.links) + " / " + v(o.pipes));
    row("GPU timer", (o) => (o.gpuTimer ? "yes" : "no"));
    row("legs", (o) => v(o.legs));
    return rows;
  }
  // What the results page says about how the run was made: a mixed run first, then the build and its switches, then
  // each GPU TEST's unmeasured steps and headroom (or why there is none) where the screen hid the fill slope. Pure.
  function madeNotes(plan) {
    const out = [], WORD = { sha: "the build", labs: "the test switches", preset: "the graphics preset", field: "the number of cars", mirror: "the mirror setting" };
    const legs = plan.legs || [], made = legs.map((l) => l.made).filter(Boolean);
    if (plan.mixed) out.push("Mixed run: " + plan.mixed.map((k) => WORD[k] || k).join(" and ") + " changed between legs. Do not compare it with another run.");
    const one = (k) => [...new Set(made.map((m) => (k === "sha" ? String(m.sha || "unknown").slice(0, 8) : m.labs.join(", ") || "none")))].join(" / ");
    if (made.length) out.push("Build " + one("sha") + " · test switches: " + one("labs"));
    legs.forEach((l) => {
      const g = l.gpuTest, h = g && g.headroom;
      if (g && g.notMeasured && g.notMeasured.length) out.push(l.label + ": not measured, no frame was drawn (paused?): " + g.notMeasured.join(", "));
      if (!h) return;
      if (h.score === null) { if (h.why) out.push(l.label + ": no headroom score, " + h.why); return; }
      out.push(l.label + ": " + (g.fill && g.fill.limited ? g.fill.limited + ", " : "") + "headroom " + (h.atLeast ? "at least " : "") + h.score + " megapixels");
    });
    return out;
  }
  function summaryTable(sum) {
    const t = el("table"); t.setAttribute("aria-label", "Benchmark results, medians per phase");
    const head = el("tr"); head.appendChild(el("th", null, "PHASE"));
    Object.keys(sum).forEach((k) => head.appendChild(el("th", null, k.toUpperCase() + " missed per min / hitch ms per s / fps")));
    t.appendChild(head);
    summaryRows(sum).forEach(([name, cells]) => { const tr = el("tr"); tr.appendChild(el("td", null, name)); cells.forEach((c) => tr.appendChild(el("td", null, c))); t.appendChild(tr); });
    return t;
  }
  function scenesTable(rows) {
    const t = el("table"); t.setAttribute("aria-label", "Benchmark results per race, lap, garage step and livery edit");
    const head = el("tr"); ["SCENE", "TIME", "missed / min", "hitch ms / s", "fps", "p50 / p95 / p99 ms", "2+ / 3+ refreshes", "links / pipelines", "entry ms"].forEach((h) => head.appendChild(el("th", null, h))); t.appendChild(head);
    const v = (x) => (x == null ? "–" : String(x));
    rows.forEach((r) => {
      const tr = el("tr"); tr.appendChild(el("td", null, r.label));
      if (r.state === "growth") { const td = el("td", null, r.reason); td.colSpan = 8; tr.appendChild(td); }
      else if (r.state !== "done") { const td = el("td", null, r.state + (r.reason ? " (" + r.reason + ")" : "")); td.colSpan = 8; tr.appendChild(td); }
      else [v(r.time), v(r.missedPerMin), v(r.hitchMsPerS), v(r.fps), v(r.p50) + " / " + v(r.p95) + " / " + v(r.p99), v(r.n33) + " / " + v(r.n50), v(r.links) + " / " + v(r.pipes), v(r.coldMs)].forEach((x) => tr.appendChild(el("td", null, x)));
      t.appendChild(tr);
    });
    return t;
  }
  function paint() {
    if (!_ui) return;
    const plan = load(), body = _ui.body;
    body.textContent = "";
    body.appendChild(_ui.status);
    if (plan && plan.state === "running") {
      if (_wlHint) say("Screen may sleep: set Auto-Lock to Never");
      const leg = plan.legs[plan.i] || {};
      body.appendChild(el("p", "adv-help", "Running " + plan.test + ": leg " + (plan.i + 1) + " of " + plan.legs.length + (leg.label ? " (" + leg.label + ")" : "") + ". Keep the game in the foreground until the results appear."));
      body.appendChild(btn("STOP BENCHMARK", "bigbtn alt", () => { stop(); paint(); }));
      return;
    }
    const hasSum = !!(plan && plan.summary && Object.keys(plan.summary).length), hasScenes = !!(plan && plan.scenes && plan.scenes.length);
    if (hasSum || hasScenes) {
      body.appendChild(el("p", "adv-help", "Last run: " + plan.test + " · " + plan.state + " · " + String(plan.finishedAt || "").slice(0, 16).replace("T", " ") + " UTC"));
      if (plan.legs.some((l) => l.kind === "race" || l.kind === "lap" || l.kind === "gpu")) body.appendChild(el("p", "adv-help", "FPS and frame intervals count frames drawn by the game. They include the selected frame-rate cap: at 30 every frame reads as over budget, at 45 many do."));
      madeNotes(plan).forEach((t) => body.appendChild(el("p", "adv-help", t)));
      if (plan.advice) body.appendChild(el("p", "adv-help", plan.advice));
      if (hasSum) { const wrap = el("div"); wrap.style.overflowX = "auto"; wrap.id = "bench-summary"; wrap.appendChild(summaryTable(plan.summary)); body.appendChild(wrap); }
      if (hasScenes) { const wrap = el("div"); wrap.style.overflowX = "auto"; wrap.id = "bench-scenes"; wrap.appendChild(scenesTable(plan.scenes)); body.appendChild(wrap); }
      plan.legs.forEach((l, i) => { if (l.state !== "done" && l.kind === "gpu") body.appendChild(el("p", "adv-help", "Leg " + (i + 1) + " " + l.label + ": " + l.state + (l.reason ? " (" + l.reason + ")" : ""))); });
      const row = el("div", "balanced-row"); row.id = "bench-export";
      row.appendChild(btn("SAVE FILE", "bigbtn", () => { const p = load(); PhoneRecorder.share(resultText(), fileName(p)).then((res) => {
        if (res.how === "download" && res.url) { const a = el("a", null, "DOWNLOAD " + res.name); a.href = res.url; a.download = res.name; _ui.status.textContent = ""; _ui.status.appendChild(a); }
        else say(res.how === "share" ? "saved" : res.how === "cancelled" ? "cancelled" : "cannot save here: use COPY"); }); }));
      row.appendChild(btn("COPY", "bigbtn alt", () => PhoneRecorder.copy(resultText()).then((ok) => say(ok ? "copied" : "copy blocked: use SAVE FILE"))));
      row.appendChild(btn("CLEAR", "bigbtn alt", () => { clear(); paint(); }));
      body.appendChild(row);
    }
    const pick = el("div", "balanced-row"); pick.setAttribute("role", "group"); pick.setAttribute("aria-label", "Test");
    TESTS.forEach((t) => { const on = t.id === _pick; const b = btn(t.label, "sel-chip" + (on ? " active" : ""), () => { _pick = t.id; paint(); }); Dom.paintPressed(b, on); pick.appendChild(b); });
    body.appendChild(pick);
    body.appendChild(el("p", "adv-help", (TESTS.find((t) => t.id === _pick) || TESTS[0]).help));
    body.appendChild(btn("RUN " + (TESTS.find((t) => t.id === _pick) || TESTS[0]).label, "bigbtn", () => { if (run(_pick)) say("starting…"); }));
    body.appendChild(el("p", "adv-help", "Keep the game in the foreground and turn off power saving for comparable results."));
  }
  // BENCHMARK covers the screen it opened from (SETTINGS, or the title after a run) and gives it back on BACK —
  // race-settings.js's openSettingSearch does the same with #pmsettings.
  let _covered = [];
  function open() {
    const d = (doc() && doc().getElementById("bench")); if (!d) return false;
    const p = load(); if (p && p.test && p.state !== "running") _pick = p.test;
    _covered = Array.from(doc().querySelectorAll("#pmsettings:not([hidden]),#overlay:not([hidden])"));
    _covered.forEach((n) => { n.hidden = true; });
    if (!_ui) { const body = doc().getElementById("bench-body"); _ui = { body, status: el("p", "adv-help") }; _ui.status.setAttribute("role", "status"); }
    d.hidden = false; paint();
    return true;
  }
  function close() { const d = (doc() && doc().getElementById("bench")); if (d) d.hidden = true; _covered.forEach((n) => { n.hidden = false; }); _covered = []; const b = (doc() && doc().getElementById("pm-bench-open")); if (b && b.focus) b.focus(); }
  function mount() {
    if (typeof document === "undefined") return false;
    const back = (doc() && doc().getElementById("bench-back")); if (back && !back.__bench) { back.__bench = true; back.addEventListener("click", close); }
    const resumeBtn = doc().getElementById("pm-resume");
    if (resumeBtn && stillRunning() && !doc().getElementById("pm-bench-stop")) {
      const cancel = btn("Cancel benchmark", null, stop);
      cancel.id = "pm-bench-stop";
      resumeBtn.after(cancel);
    }
    if ((doc() && doc().getElementById("pm-bench-open"))) return true;
    const host = doc().getElementById("pm-panel-graphics");   // GRAPHICS: "Renderer, resolution & effects"
    if (!host) return false;
    const nav = el("nav", "pm-doors"); nav.setAttribute("aria-label", "Benchmark");   // the SETTINGS hub's door tile look
    const b = btn("Test my graphics…", null, open); b.id = "pm-bench-open";
    b.appendChild(el("small", null, "Compare settings in dry daylight and wet night races."));
    nav.appendChild(b); host.insertBefore(nav, host.firstChild);
    return true;
  }

  // open / close / stillRunning / resultText stay module-local (mount, resume, paint);
  // KEY stays — tools/perf/devicefarm-*.mjs reads BenchRun.KEY across reloads.
  return {
    KEY, SCHEMA, SCHEMAS, SEED, TESTS, newPlan, pathPrefs, summaryRows, mixedIn, madeNotes,
    create(G) {
      _G = G;
      try { GpuTestRun.locate(() => ({ s: _G.player.s, total: _G.track.total, paused: !!_G.paused }), () => document.getElementById("game")); } catch (_) { /* no GPU TEST on this page */ }   // the car's place on the lap (#15635 M10)
      const activeGraphics = () => { const p = load(); return p && p.test === "graphics" && p.state === "running"; };
      try {
        const pause = document.getElementById("pausebtn");
        if (pause) pause.addEventListener("click", (e) => { if (e.isTrusted && _G.state === "race" && !_G.paused && activeGraphics()) stop(); }, true);
        document.addEventListener("visibilitychange", () => { if (document.hidden && !_reloading && activeGraphics()) stop(); });
      } catch (_) { /* no document */ }
      try { document.addEventListener("visibilitychange", onVisible); } catch (_) { /* no document */ }
      if (typeof setTimeout === "function") [400, 1200, 2500, 5000].forEach((ms) => setTimeout(mount, ms));
      if (typeof setTimeout === "function") setTimeout(() => { resume().catch((e) => log("resume failed " + (e && e.message))); }, 0);
      return this;
    },
    run, fromLink, stop, wake: { acquire: wakeAcquire, release: wakeRelease, onVisible },
  };
})();

Object.freeze(BenchRun);
