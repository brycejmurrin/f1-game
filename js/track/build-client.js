/* Apex 26 — the page side of the track build Worker (js/track/build-worker.js).
   Ships ON by default when Worker exists and the device reports more than one
   logical core (apex26.buildWorker "1"/"0" still forces on/off). spawn() runs
   on the first build() (an in-session track switch), when BUILD IN
   BACKGROUND is switched on, or idleWarm on the title for the AGENT SURFACE
   only (R3-ASYNC-2 / 3-F4 — a player's title never warms it); build() posts one
   circuit and resolves the
   worker's answer; replay() turns its recorded uploads into real gfx calls on
   the main thread and rebuilds what could not cross (the surface sampler, the
   def, the gfx handle). Any failure answers null and the caller builds in
   steps instead (loadTrackStepped) — the worker only ever saves time; a replay
   that throws is caught there and falls back the same way.

   THE SAME WORLD AS THE MAIN THREAD (2026-10-04). The worker imports TRACK_VM
   plus its own extras (ApexRoster.TRACK_WORKER_EXTRA: assets.js, so the baked
   pack models are stamped, not their procedural fallbacks); the page posts its
   MY TEAM row (a worker has no localStorage, so custom-team.js could not rebuild
   it there); replay() uploads the pit signs the worker cannot paint; and a
   worker missing any of THIS circuit's models the page holds (compared by id,
   not count — #908) answers null rather than a poorer world. A custom circuit never goes to the worker: its list holds only
   the shipped circuits. */
const TrackBuildClient = (function () {
  "use strict";
  const KEY = "apex26.buildWorker";
  // FESTIVE LIGHTS for the worker (#15115), as a SceneryFestive.MODES index: the worker has no settings and no
  // page. The knob crosses and the worker applies the date rule; a driven browser crosses AUTO as OFF so that no
  // baseline moves in December.
  function festiveAsk() {
    const knob = LightTune.LT.festive;
    return knob === 1 ? 1 : knob === 0 && !navigator.webdriver ? 0 : 2;
  }
  let _w = null, _ready = null, _readyRes = null, _seq = 0;
  let _workerModels = new Set();   // model ids the current worker reported holding (its "built" replies)
  const _pending = new Map();
  // How long the page waits on the worker (its init, then one build) before it
  // gives up on it and builds in steps. A build is seconds even under SwiftShader;
  // the cap only exists so a wedged worker cannot hold loadTrackStepped (and, via
  // busy(), every synchronous build) forever. ONE deadline per request covers both
  // phases (#10717 R5): an init that took 29 s leaves the build 1 s, not 30 s more.
  const ANSWER_MS = 30000;
  const now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  // Session failure memory (#10717 R1): after FAIL_CAP worker faults in a row (an init error,
  // onerror, a spawn throw or a silent init) spawn() answers null until set(true) or a
  // reload, so a deterministic init failure is not paid again on every build and preview.
  const FAIL_CAP = 2;
  let _fails = 0;
  // A worker nobody has asked for anything in IDLE_MS is stopped: it holds a whole TRACK_VM heap (~20 MB, #15623 T9).
  // Long enough that a run of TIME chips or a quick second switch still finds it warm; the next build spawns a new one.
  const IDLE_MS = 60000;
  let _idle = null;
  function idleStop() {
    if (_idle) clearTimeout(_idle);
    _idle = _w ? setTimeout(() => {
      if (_pending.size || _inflight) idleStop(); else drop("idle", false, "info");
    }, IDLE_MS) : null;
    _idle?.unref?.();   // Node harness: never hold the process open
  }

  // Explicit "1"/"0" wins; unset → ON when a Worker exists and there is a spare
  // core (MULTITHREADING-PLAN §3: single-core phones can lose on worker parse).
  function isLive(live) { try { return !live || !!live(); } catch (_) { return false; } }
  function defaultOn() {
    if (typeof Worker === "undefined") return false;
    try {
      const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
      return cores > 1;
    } catch (_) { return true; }
  }
  function enabled() {
    try {
      const v = localStorage.getItem(KEY);
      if (v === "1") return true;
      if (v === "0") return false;
      return defaultOn();
    } catch (_) { return defaultOn(); }
  }
  // BUILD IN BACKGROUND (pause > SETTINGS, with the renderer levers): the same key,
  // raw lane, "1"/"0". It takes effect on the next build: loadTrackStepped reads it.
  function set(on) {
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (_) { /* private mode: the row still reads back what stuck */ }
    if (on) { _fails = 0; spawn(); }   // parse the build modules now, not at the next RACE!
    else if (_w || _ready) drop("turned off");   // the worker holds a whole TRACK_VM heap (~20 MB) for nothing
  }
  // LAB coldBuild (perf lane B 2026-11-18, OFF by default): the FIRST build of a circuit — the menu's
  // prep build and startRaceBody's — goes to the worker too, not only an in-session switch (PR #1175
  // kept cold entry on the paced build after a quiet A/B; this arm re-measures it on a phone).
  // ?lab=coldBuild (URL only, read once, no storage key: D-027); cold(on) flips it for the session
  // (__apex.buildWorkerCold). use(inSession) is the one question loadTrackStepped asks.
  let _labs = null;
  function labOn(name) {
    if (_labs === null) {
      _labs = [];
      try { const v = new URLSearchParams(location.search).get("lab"); if (v) _labs = v.split(",").map((s) => s.trim()).filter(Boolean); }
      catch (_) { /* no location (node harness) or a bad query: no labs */ }
    }
    return _labs.indexOf(name) >= 0;
  }
  let _cold = null;
  function cold(on) {
    if (on !== undefined) { _cold = !!on; if (_cold && enabled()) idleWarm(true); }
    if (_cold === null) _cold = labOn("coldBuild");
    return _cold && enabled();
  }
  const use = (inSession) => !!inSession || cold();
  // Preference half, split off the worker RPC (#7668 row 23). Lab parse and the
  // settings row stay in this file (no new module). Flat names below are these.
  const prefs = { enabled, set, cold, use };
  function initUI() {
    if (typeof SettingRow === "undefined" || !document.getElementById("pm-buildworker")) return;
    SettingRow.wire("pm-buildworker", { values: SettingRow.labels(["off", "on"]), read: () => (enabled() ? "on" : "off"), write: (v) => set(v === "on") });
  }
  // DOMContentLoaded, not "now": this file is a deferred tag that runs BEFORE
  // js/ui/setting-row.js, while readyState already reads "interactive".
  if (typeof document !== "undefined") {
    if (document.readyState === "complete") initUI();
    else document.addEventListener("DOMContentLoaded", () => {
      // #4798: wired at the first Settings enter / tap / idle, not in the DCL task.
      if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(initUI); else initUI();
    }, { once: true });
  }
  // ScriptLoader.url: the deploy's content-hash key for a lazy file (the same
  // URL the page and the SW precache use), else `?v=<build>` (R3-PHONE-8).
  const url = (f) => new URL(typeof ScriptLoader !== "undefined" && ScriptLoader.url ? ScriptLoader.url(f)
    : f + "?v=" + (window.__APEX_BUILD || 0), location.href).href;
  // Every build module is a page <script>: import it by the page's OWN src (its
  // deploy-time content hash), so the worker's fetch is a cache hit, not a
  // second download under a ?v= key nothing seeded.
  function pageUrls(files) {
    const own = new Map();
    for (const el of document.querySelectorAll("script[src]")) {
      const u = new URL(el.src, location.href);
      own.set(u.pathname.replace(/^.*?\/(js\/)/, "$1"), u.href);
    }
    return files.map((f) => own.get(f) || url(f));
  }

  // `fault`: the worker itself failed (counts toward FAIL_CAP); "turned off",
  // "superseded", an idle stop and a wedged build's answer cap do not count.
  function drop(why, fault, level = "warn") {
    for (const p of _pending.values()) p.resolve(null);
    _pending.clear();
    try { if (_w) _w.terminate(); } catch (_) { /* already gone */ }
    // Settle the readiness promise too: a post() already awaiting it (BUILD IN
    // BACKGROUND turned off while the worker was still parsing) would otherwise
    // hang on a promise nothing can resolve any more.
    if (_readyRes) _readyRes(false);
    _w = null; _ready = null; _readyRes = null;
    idleStop();   // no worker: only clears the clock the settles above armed
    Log[level]("track", "build worker off: " + why);
    if (fault && ++_fails === FAIL_CAP) Log.warn("track", "build worker: " + FAIL_CAP + " failures, off for this session (building in steps)");
  }

  // Idle warm: parse TRACK_VM in the worker while the title is quiet. Only for
  // the AGENT SURFACE (LazyBundles.raceAssets passes wantAgentSurface()): no
  // player flow posts a build from the menu (loadTrackStepped uses the worker
  // for in-session switches only, PR #1175), so warming at every title cost a
  // phone a second JS heap and ~1.3 MB of parse for nothing (R3-ASYNC-2). A
  // player's worker is spawned by the first build that is actually posted
  // (post → spawn). Safe to call bare: it then only reports the readiness.
  function idleWarm(agentSurface) {
    if (!enabled()) return null;
    // Under the coldBuild lab a player's title warms it too: the menu's first build is posted.
    if (!agentSurface && !cold()) return _ready;
    const kick = () => { try { spawn(); } catch (_) { /* best-effort */ } };
    if (typeof requestIdleCallback === "function") requestIdleCallback(kick, { timeout: 3000 });
    else setTimeout(kick, 500);
    return _ready;
  }

  // ONE CIRCUIT, NOT ALL (#7918 m8): the worker's list carries the picker stubs (circuit-meta.js) where TRACK_VM
  // names every js/circuits/ file; each build and preview posts its own circuit's URL (circuitUrl).
  const META = "js/track/circuit-meta.js";
  const CDIR = () => ((typeof ApexRoster !== "undefined" && ApexRoster.CIRCUITS_DIR) || "js/circuits") + "/";
  function workerFiles(list) {
    const out = [];
    for (const f of list) if (!f.startsWith(CDIR())) out.push(f); else if (out.indexOf(META) < 0) out.push(META);
    return out;
  }
  const circuitUrl = (def) => url(CDIR() + def.id + ".js");

  // Idempotent. Resolves true once every build module has loaded in the worker.
  function spawn() {
    if (_ready) return _ready;
    if (_fails >= FAIL_CAP) return null;
    const R = typeof ApexRoster !== "undefined" ? ApexRoster : null;
    const files = R && R.TRACK_VM && workerFiles(R.TRACK_VM).concat(R.TRACK_WORKER_EXTRA || []);
    if (!enabled() || typeof Worker === "undefined" || !files) return null;
    // The version gate (ScriptLoader honours it for lazy scripts): under a
    // mismatched build the worker's importScripts would fetch the wrong files,
    // so build in steps on this thread instead. Quiet: no UPDATE READY chip rewrite.
    const UC = typeof UpdateCheck !== "undefined" ? UpdateCheck : null;
    if (UC?.blocksLazyLoad?.({ quiet: true })) return null;
    let ok;
    const ready = _ready = new Promise((res) => { ok = _readyRes = res; });
    // #14177: no controller → read version.json first, as ScriptLoader does (a deploy after the idle
    // freshen). A refusal or a drop() meanwhile settles false: the stepped build (a refusal is loud).
    let c;
    try { c = navigator.serviceWorker.controller; } catch (_) { /* none */ }
    if (!UC?.prepareLazyLoad || c) return start(files, ready, ok);
    Promise.resolve().then(() => UC.prepareLazyLoad()).catch(() => false).then((fresh) => {
      if (_ready !== ready) return;
      if (!fresh) { _ready = _readyRes = null; ok(false); }
      else try { start(files, ready, ok); } catch (e) { drop("start " + e?.message, true); }
    });
    return ready;
  }
  function start(files, ready, ok) {
    _workerModels = new Set();
    try { _w = new Worker(url("js/track/build-worker.js")); } catch (e) { drop("spawn " + e.message, true); return null; }
    const worker = _w;
    const failed = (why) => { if (_w === worker) { ok(false); drop(why, true); } };
    worker.onmessage = (e) => {
      if (_w !== worker) return;
      const m = e.data || {};
      if (m.type === "ready") { _fails = 0; ok(true); idleStop(); return; }   // only consecutive faults trip FAIL_CAP
      // importScripts failures are caught by the worker before a build has a
      // seq. Settle readiness too, so the caller can fall back to paced builds.
      if (m.type === "error" && m.seq == null) { failed("init " + m.message); return; }
      const p = _pending.get(m.seq);
      if (!p) {
        // A cancellation may have settled the page owner before its readiness
        // message arrived. Release that worker-side permit waiter as well.
        if (m.type === "buildReady") try { worker.postMessage({ type: "buildPermit", seq: m.seq, live: false }); } catch (_) { /* worker transport unavailable */ }
        return;
      }
      if (m.type === "buildReady") {
        const live = isLive(p.live);
        try { worker.postMessage({ type: "buildPermit", seq: m.seq, live }); }
        catch (err) { failed("permit send " + err.message); return; }
        if (!live) { _pending.delete(m.seq); p.resolve(null); }
        else p.running = true;   // Tracks.build is now synchronous in the worker: no message can stop it
        return;
      }
      _pending.delete(m.seq);
      // The entry is already out of _pending, so neither drop() nor the answer
      // timer can reach it any more: whatever happens below, THIS handler must
      // settle it (a throw in the model comparison stranded the awaiter, busy()
      // stuck true). null = the caller builds in steps.
      let answer = null;
      try {
        if (m.type === "preview") {
          answer = m;
        } else {
          if (m.type === "built" && Array.isArray(m.models) && worker === _w) for (const id of m.models) _workerModels.add(id);
          const lack = m.type === "built" ? missingModels(p.def, p.treesHi, m.models) : [];
          if (lack.length) Log.warn("track", `build worker: ${m.id} built without ${lack.length} of its baked models the page holds (${lack.join(", ")}) — building in steps instead`);
          else if (m.type === "built") { if (isLive(p.live)) answer = m; }   // not live: the caller moved on, silently
          else Log.warn("track", "build worker failed: " + m.message);
        }
      } catch (err) { Log.warn("track", "build worker: reply unusable (" + (err && err.message) + ") — building in steps instead"); }
      p.resolve(answer);
    };
    worker.onerror = (e) => failed("error " + ((e && e.message) || ""));
    worker.onmessageerror = () => failed("unreadable worker response");
    // `base`: the PAGE's URL. The worker resolves relative fetches (assets.js's
    // "assets/pack/…") against it, not against js/track/build-worker.js.
    // Start the worker's script fetches on this thread while worker.js itself
    // is still downloading. The worker awaits the same URLs, so the two fetches
    // join and importScripts reads the cache instead of one round trip per file.
    const hrefs = pageUrls(files);
    try { if (typeof ScriptLoader !== "undefined" && ScriptLoader.warm) ScriptLoader.warm(hrefs); }
    catch (_) { /* the worker still warms its own list */ }
    // `build`: the page's build number, so the worker's Assets asks for the pack manifest
    // under the same `?b=` key the page does (sw.js answers that stale-first; #7388).
    const build = typeof window !== "undefined" && window ? Number(window.__APEX_BUILD) || 0 : 0;
    try { worker.postMessage({ type: "init", files: hrefs, base: location.href, build }); }
    catch (e) { failed("init " + e.message); }
    return ready;
  }

  // One circuit, built off the main thread. Resolves the worker's message
  // ({track, recs, ms}) or null (off or failed). The scenery graph cannot cross
  // (its nodes carry methods), so a build that asked to retain it for the agent
  // surface (__apex.trackGraph) arrives without one — said once, since every
  // probe and the gpu-census A/B run with that surface on.
  // Equal-key requests share work only when they share the same liveness
  // owner (or both omit it). Distinct independent requests still all resolve.
  let _graphNoted = false, _inflight = 0, _last = null;
  async function build(idx, def, opts, gfx, sceneryFile, live) {
    // Cancellation is opt-in per caller, never global newest-request-wins.
    let wedged = false;
    for (const [seq, p] of _pending) if (p.live && !isLive(p.live)) {
      _pending.delete(seq); p.resolve(null); wedged = wedged || !!p.running;
      try { if (_w) _w.postMessage({ type: "buildPermit", seq, live: false }); } catch (_) { /* reply path still checks liveness */ }
    }
    // coldBuild: a player who backs out of one circuit and picks another must not queue behind
    // the abandoned build's remaining seconds. With nobody else waiting, terminate and respawn
    // (the respawn's imports are cache hits; their parse is the worker's, not this thread's).
    if (wedged && cold() && _pending.size === 0 && _w) drop("superseded mid-build");
    if (!isLive(live)) return null;
    // A custom circuit is not in the worker's list (it would only answer
    // "worker track list differs" after a round-trip): build it in steps.
    if (!enabled() || (def && def.custom)) return null;
    // A page-only switch the worker cannot see (it has no localStorage): MODEL INSTANCING off
    // (build-props.js INST_MODELS) would be ignored there, so the worker's world would differ.
    try { if (localStorage.getItem("apex26.modelInst") === "0") return null; } catch (_) { /* no storage: the default, as the worker */ }
    // Page-only diagnostic switches cannot be reproduced by the worker copy.
    // Drop the memo so restoring defaults cannot reuse a diagnostic-era request.
    if (typeof Tracks !== "undefined" && Tracks.diagnosticBuild && Tracks.diagnosticBuild()) { _last = null; return null; }
    const prepare = gfx.trackPrepareConfig ? gfx.trackPrepareConfig() : null;
    // The page's desktop detail level rides the build message (post); it is boot-time (GfxQuality.detail), so a
    // page's requests share one level and the key need not carry it.
    const key = [JSON.stringify(prepare), def.id, opts.night, opts.gridSlots, !!opts.chunkRibbons, !!opts.chunkTerrain, !!gfx.mobileTier].join("|");
    // A live caller owns its own permit; unrelated equal-key callers retain
    // their shared request without inheriting another caller's cancellation.
    if (!_last || _last.key !== key || _last.live !== live) _last = { key, live, p: postBuild(idx, def, opts, gfx, sceneryFile, live) };
    const mine = _last;
    _inflight++;
    try { return await mine.p; } finally { _inflight--; if (_last === mine) _last = null; }
  }
  // Spawn (or reuse) the worker and wait for its init until `deadline` (now() + ANSWER_MS
  // at the request's start). A worker whose init never answered is dropped. Resolves the
  // worker when it is up and still the current one, else null: the caller builds in steps
  // (post, previewMap). Callers re-check `worker === _w`: they resume a microtask later,
  // after a drop() could land. left(deadline) is what the answer may still take.
  const left = (deadline) => Math.max(0, Math.round(deadline - now()));
  async function awaitWorkerReady(deadline) {
    const r = spawn();
    if (!r) return null;
    let initTimer = null, timedOut = false;
    const up = await Promise.race([r, new Promise((res) => {
      initTimer = setTimeout(() => { timedOut = true; res(false); }, left(deadline));
    })]);
    clearTimeout(initTimer);
    if (timedOut && _ready === r) drop("worker init gave no answer in " + ANSWER_MS / 1000 + " s", !!_w);
    return up && _w && _ready === r ? _w : null;
  }
  // THE post path for both message kinds (#9287 m1): a pending entry, one answer timer, one send.
  // A silent answer settles null, then runs `late` (a build drops the wedged worker; a preview
  // keeps it, D8, and restarts the idle clock). `make` builds the message inside the try, so a throw there (or a structured-clone
  // failure) drops the worker: drop() settles every pending caller in seq order, this one last.
  function post(worker, kind, seq, entry, ms, late, make) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!_pending.delete(seq)) return;
        resolve(null);
        late();
      }, ms);
      const settle = entry.resolve = (m) => { clearTimeout(timer); resolve(m); idleStop(); };
      _pending.set(seq, entry);
      try { worker.postMessage(make()); }
      catch (e) {
        if (_w === worker) drop(kind + " send " + ((e && e.message) || "failed"));
        if (_pending.delete(seq)) settle(null);
      }
    });
  }
  async function postBuild(idx, def, opts, gfx, sceneryFile, live) {
    if (!isLive(live)) return null;
    if (opts && opts.retainGraph && !_graphNoted) { _graphNoted = true; Log.info("track", "build worker: scenery graph not retained (__apex.trackGraph is null)"); }
    const deadline = now() + ANSWER_MS;
    const worker = await awaitWorkerReady(deadline);
    if (!worker || worker !== _w || !isLive(live)) return null;
    // The init spent the whole budget: build in steps, keep the (healthy) worker.
    const ms = left(deadline);
    if (ms <= 0) return null;
    const seq = ++_seq;
    // { detail, detailFeatures } (js/track/scenery/detail.js, lazy); none = the worker's level 0 (no GfxQuality there).
    let det;
    try { det = TrackDetail.config(); } catch (_) { /* detail 0 */ }
    const treesHi = det?.detailFeatures?.treesHi;
    return post(worker, "build", seq, { def, live, treesHi }, ms,
      () => { if (_w === worker) drop("no answer for " + def.id + " in " + ANSWER_MS / 1000 + " s"); }, () => ({
        type: "build", seq, idx, id: def.id, checkLive: !!live,
        opts: { night: opts.night, gridSlots: opts.gridSlots, chunkRibbons: !!opts.chunkRibbons, chunkTerrain: !!opts.chunkTerrain, retainGraph: false,
          // The graph cannot cross; the CPU geometry only when the dev surface will read it.
          retainGeometry: !!(opts.retainGraph || (typeof Tracks !== "undefined" && Tracks.keepGeometry && Tracks.keepGeometry())) },
        mobileTier: !!gfx.mobileTier, chunkedTrackCoords: gfx.chunkedTrackCoords, festive: festiveAsk(),
        ...det,
        prepare: gfx.trackPrepareConfig ? gfx.trackPrepareConfig() : null,
        scenery: sceneryFile ? url(sceneryFile) : null, circuit: circuitUrl(def),
        team: myTeam(),
        models: pageModels(def, treesHi),
      }));
  }
  // The MY TEAM entry of the PAGE's Teams.LIST (custom-team.js splices the
  // player's saved team in from localStorage), as plain data: the garage row
  // (TrackPit.row) and the bay signs read it. null = the page has none, and
  // the worker's row falls back to Teams.DEFAULT_CUSTOM exactly as the page's.
  function myTeam() {
    try {
      const L = typeof Teams !== "undefined" && Array.isArray(Teams.LIST) ? Teams.LIST : [];
      const custom = (Teams.DEFAULT_CUSTOM && Teams.DEFAULT_CUSTOM.id) || "custom";
      const t = L.find((x) => x && x.id === custom);
      return t ? JSON.parse(JSON.stringify(t)) : null;
    } catch (_) { return null; }
  }
  // This circuit's authored and tier-selected models resident on
  // the page — what a main-thread build would stamp — that the worker's answer
  // (`have`, the ids it held) lacks. Read when the answer lands, not at post: a
  // model the page gained meanwhile is one a stepped build would still stamp.
  function pageHeld(def, treesHi) {
    if (typeof Assets === "undefined" || !Assets.modelIds || !Assets.modelSync) return [];
    const src = typeof TrackDef === "undefined" ? "" : TrackDef.scenerySource(def, window.TrackScenery, treesHi);
    return Assets.modelIds(src).filter((id) => Assets.modelSync(id));
  }
  function missingModels(def, treesHi, have) {
    const got = new Set(Array.isArray(have) ? have : []);
    return pageHeld(def, treesHi).filter((id) => !got.has(id));
  }
  // The decoded models of this circuit the page holds and the worker has not reported
  // (#7885 member 4): posted with the build, so the worker seeds them (Assets.seedModels)
  // instead of fetching and parsing the same files again. null = nothing to send; an
  // unreadable model table sends nothing too (the worker fetches its own, as before).
  function pageModels(def, treesHi) {
    let out = null;
    try { for (const id of pageHeld(def, treesHi)) if (!_workerModels.has(id)) (out || (out = {}))[id] = Assets.modelSync(id); }
    catch (_) { return null; }
    return out;
  }

  // The worker's track, made real: every recorded upload runs against `gfx` in
  // the order the build issued it (~budgetMs of them per animation frame — all at
  // once was a 2.7 s task under SwiftShader), and each token in track.meshes
  // becomes its handle. A message is replayed once: the first caller takes it. A ribbon the backend did not chunk is re-seated exactly as
  // tracks.js buildRibbon does it (chunks:null = a small plain mesh; chunks:[]
  // = a failed upload, retried unchunked).
  // The worker built with its own keepGeometry=false. Stamp the PAGE's flag
  // (and the road/terrain always-keep rule from tracks.js) onto each geo
  // before upload so createChunkedMesh does not null props.pos under
  // __apex.trackGeometry(true) — montreal-foundation day→night hit that.
  function keepStamper(track) {
    const keepFull = typeof Tracks !== "undefined" && typeof Tracks.keepGeometry === "function" && !!Tracks.keepGeometry();
    return (args) => {
      const geo = args && args[0];
      if (!geo || typeof geo !== "object") return args;
      if (keepFull || geo === track.roadGeo || geo === track.terrainGeo) geo._keepPositions = true;
      if (keepFull) geo._keepFullGeometry = true;
      return args;
    };
  }

  function releaseChunk(gfx, h) {
    gfx.freeChunkedMesh(h);
    if (gfx.flushChunkedOwnership) gfx.flushChunkedOwnership();
  }

  // Each token in track.meshes becomes its uploaded handle (`real`, by record index); a chunked
  // record the backend did not chunk is re-seated under its plain key, an empty one re-uploaded
  // unchunked (into `fallback`, which the caller owns until the replay succeeds).
  function reseatMeshes(track, recs, real, fallback, gfx, stampKeep) {
    const swap = (v) => {
      if (Array.isArray(v)) return v.map(swap);
      if (!v || typeof v !== "object" || typeof v.__rec !== "number") return v;
      const h = real[v.__rec];
      if (h && typeof h === "object") for (const k in v) if (k !== "__rec" && k !== "chunks") h[k] = v[k];
      return h;
    };
    const m = track.meshes;
    for (const k of Object.keys(m)) {
      const tok = m[k];
      m[k] = swap(tok);
      if (!m[k] || !tok || typeof tok.__rec !== "number" || recs[tok.__rec].op !== "chunked") continue;
      // A ribbon (`<key>Chunked`) or props/glass (the chunked handle under its own key, tracks.js chunkedOrPlain).
      const h = m[k], ribbon = k.endsWith("Chunked"), base = ribbon ? k.slice(0, -"Chunked".length) : k;
      if ((h.chunks && h.chunks.length) || (!ribbon && h.chunks == null)) continue;
      if (h.chunks == null) m[base] = h;
      else {
        m[base] = gfx.createMesh(stampKeep([recs[tok.__rec].args[0]])[0]);
        fallback.push(m[base]);
        // The empty chunk handle is replaced, so the adopted track cannot
        // free it later. Remove it from our ledger before releasing it.
        if (gfx.freeChunkedMesh) {
          real[tok.__rec] = null;
          releaseChunk(gfx, h);
        }
      }
      if (ribbon) m[k] = null;
    }
  }
  // A replay that failed or was cancelled owns every upload it made (the fallback meshes and the
  // pit signs too): free them all, never letting a free's error mask the replay's.
  function releaseReplay(track, recs, real, fallback, gfx) {
    for (const r of recs) { r.prepared = null; if (r.args && r.args[0]) delete r.args[0]._tlxPrepared; }
    for (let i = 0; i < real.length; i++) {
      const h = real[i], r = recs[i];
      if (!h) continue;
      try {
        if (r.op !== "mesh" && r.op !== "chunked") { if (gfx.freeInstancedBatch) gfx.freeInstancedBatch(h); }
        else if (r.op === "chunked" && gfx.freeChunkedMesh) releaseChunk(gfx, h);
        else gfx.freeMesh(h);
      } catch (_) { /* the replay's error is the one to surface */ }
    }
    for (const h of fallback) {
      try { if (h) gfx.freeMesh(h); } catch (_) { /* preserve the replay error */ }
    }
    try { if (typeof PitSigns !== "undefined" && PitSigns.free) PitSigns.free(gfx, track); }
    catch (_) { /* preserve the replay error */ }
  }
  async function replay(msg, def, gfx, budgetMs, live) {
    if (msg.taken) return null;
    msg.taken = true;
    const { track, recs } = msg, real = new Array(recs.length), fallback = [], budget = budgetMs > 0 ? budgetMs : 8;
    const stampKeep = keepStamper(track);
    const canceled = {};
    let replayCpu = 0, mainPrepare = 0;
    const frame = () => new Promise(res => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(res) : setTimeout(res, 0)));
    const prepare = async (r, args) => {
      const S = typeof window !== "undefined" && window.TLXShaders;
      if (r.op !== "chunked" || !S || !gfx.trackPrepareConfig) return;
      for (;;) {
        const config = gfx.trackPrepareConfig();
        if (!S.validPrepareConfig(config)) return;
        checkLive();
        let payload = r.prepared;
        if (!payload || payload.version !== 1 || !S.samePrepareConfig(payload.config, config) || payload.cellSize !== ChunkBins.cellSize(args[1])) {
          const steps = S.prepareChunksSteps(args[0], args[1], config);
          // An old worker, unsupported config or admission refusal still yields
          // within packing/binning/merge loops, rather than after a whole record.
          for (;;) {
            checkLive();
            const start = performance.now();
            let next, stepsInSlice = 0;
            do { next = steps.next(); stepsInSlice++; } while (!next.done && stepsInSlice < 64 && performance.now() - start < budget);
            mainPrepare += performance.now() - start;
            if (next.done) { payload = next.value; break; }
            await frame();
          }
        }
        checkLive();
        r.prepared = null;
        // Settings/backend may have changed while the cooperative path yielded.
        // Reprepare under the new snapshot before entering synchronous finalize.
        if (!S.samePrepareConfig(config, gfx.trackPrepareConfig())) continue;
        args[0]._tlxPrepared = payload;
        return;
      }
    };
    const checkLive = () => { if (!isLive(live)) throw canceled; };
    try {
      checkLive();
      for (let i = 0; i < recs.length;) {
        checkLive();
        const t0 = performance.now();
        do {
          const r = recs[i];
          const args = (r.op === "mesh" || r.op === "chunked") ? stampKeep(r.args) : r.args;
          await prepare(r, args);
          checkLive(); // preparation also yields a microtask for plain uploads
          const opStart = performance.now();
          real[i++] = r.op === "mesh" ? gfx.createMesh(...args)
            : r.op === "chunked" ? gfx.createChunkedMesh(...args) : gfx.createInstancedBatch(...r.args);
          replayCpu += performance.now() - opStart;
        } while (i < recs.length && performance.now() - t0 < budget);
        if (i < recs.length) await frame();
      }
      checkLive();
      const finishStart = performance.now();
      reseatMeshes(track, recs, real, fallback, gfx, stampKeep);
      // The worker built against its own def copy; carry back what the build
      // derived onto it (build-worker.js), as a main-thread build would leave it.
      if (Number.isFinite(msg.sceneryShift)) def._sceneryShift = msg.sceneryShift;
      track.def = def;
      track._gfx = gfx;
      track.surface = TrackSurface.profile(def, track);
      // The bay signs: the worker has no canvas or livery painter, so the build
      // there skipped PitSigns.upload (tracks.js) — paint and upload them here,
      // exactly where the main-thread build does, from the geometry it posted.
      if (typeof PitSigns !== "undefined") PitSigns.upload(gfx, track);
      if (typeof Tracks !== "undefined" && Tracks.dropRibbonCpuIfReady) Tracks.dropRibbonCpuIfReady(track);
      replayCpu += performance.now() - finishStart;
      // Worker phase rows overlap its elapsed summary; keep them visible as
      // detail, but never add them to either CPU total or main blocking ratios.
      track.buildProfile = (track.buildProfile || []).map(r => Object.assign({}, r, { thread: "worker", additive: false }));
      track.buildProfile.push(
        { n: "worker", k: "off", thread: "worker", additive: true, ms: +(msg.cpuMs == null ? (msg.ms || 0) : Math.max(0, msg.cpuMs - (msg.prepareMs || 0))).toFixed(2) },
        { n: "worker prepare", k: "prepare", thread: "worker", additive: true, ms: +(msg.prepareMs || 0).toFixed(2) },
        { n: "replay prepare", k: "prepare", thread: "main", additive: true, ms: +mainPrepare.toFixed(2) },
        { n: "replay finalize", k: "up", thread: "main", additive: true, ms: +replayCpu.toFixed(2) });
      Log.info("track", "build worker: replayed " + def.id + " (" + recs.length + " uploads; " + Math.round(msg.cpuMs == null ? msg.ms : msg.cpuMs) + " ms off-thread)");
      checkLive();
      return track;
    } catch (e) {
      // Own uploads until the entire replay succeeds, including fallback
      // meshes and surface reconstruction after the upload loop.
      releaseReplay(track, recs, real, fallback, gfx);
      if (e === canceled) return null;
      throw e;
    }
  }

  // A build is out at the worker: the caller's world is null until it lands, and
  // nothing may fill it with a synchronous build meanwhile (__apex's lazy ensure).
  const busy = () => _inflight > 0;

  // Race-select outline: centreline on the worker, adopted into Tracks so the
  // next TrackMaps.compute is a cache hit (no main-thread buildCenterline).
  // Resolves true when the preview cache was primed; false → caller computes.
  async function previewMap(def) {
    if (!def || !def.id || def.custom) return false;
    if (def._metaOnly || !(def.path && def.path.pts && def.path.pts.length)) return false;
    if (!enabled() || typeof Worker === "undefined") return false;
    if (typeof Tracks === "undefined" || !Tracks.LIST || !Tracks.adoptPreviewCenterline) return false;
    const idx = Tracks.LIST.indexOf(def);
    if (idx < 0) return false;
    const deadline = now() + ANSWER_MS;
    const worker = await awaitWorkerReady(deadline);
    if (!worker || worker !== _w) return false;
    const ms = Math.min(left(deadline), 8000);
    if (ms <= 0) return false;
    const seq = ++_seq;
    // A shorter cap, and a silent preview never drops the worker (D8): the build behind it may still answer.
    const msg = await post(worker, "preview", seq, { def, live: null }, ms, idleStop,
      () => ({ type: "preview", seq, idx, id: def.id, banking: false, circuit: circuitUrl(def) }));
    if (!msg || msg.type !== "preview" || !msg.track) return false;
    // The adopted centreline never derives the shift here: carry the worker's (#5081).
    if (Number.isFinite(msg.sceneryShift)) def._sceneryShift = msg.sceneryShift;
    return !!Tracks.adoptPreviewCenterline(def, msg.track);
  }

  // KEY / defaultOn stay local (enabled() reads storage + cores); tests pin
  // enabled/set/spawn/idleWarm and hardcode the localStorage string.
  return { prefs, ...prefs, spawn, idleWarm, build, previewMap, replay, busy };
})();
if (typeof window !== "undefined") window.TrackBuildClient = TrackBuildClient;
