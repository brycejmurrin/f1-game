/* Apex 26 — UpdateCheck: an in-session "a newer build is live" check and its UPDATE READY chip. index.html's shell version guard runs ONCE, at boot; an installed PWA or a long-lived tab then never learned a deploy happened until multiplayer refused a mismatched friend. Contract: docs/ARCHITECTURE.md. */
const UpdateCheck = (function () {
  "use strict";

  // Re-read version.json when the tab comes back, at most this often. The clock
  // starts at boot only once index.html's guard REPORTS its read (#4925).
  const THROTTLE_MS = 10 * 60 * 1000;
  // Bounded wait for the store's mirror flush before reloading: an update must
  // never hang on a stuck IndexedDB, and pagehide flushes again anyway.
  const PERSIST_WAIT_MS = 1500;
  // index.html's guard key: our reload IS that guard's reload, so the boot
  // after it must not reload a second time for the same build.
  const RELOAD_KEY = "apex26.shellReloadedTo";
  const FOLLOW_MS = 2000;
  // A version.json read that FAILED (offline, a deploy window, a bad body) is
  // asked again after this, not after the full throttle: the throttle exists to
  // spare a successful check, and counting a failed one against it hid an
  // update for ten minutes on exactly the flaky link that dropped the request.
  const FAIL_BACKOFF_MS = 30 * 1000;
  const CHECK_WAIT_MS = 15000;
  // A tab that stays visible and focused fires no foreground event, so listen() also ticks this
  // often (#14172 r2). check() keeps its own throttle: version.json is still read at most every 10 min.
  const TICK_MS = 60 * 1000;
  // After loc.replace() the page lives on until the navigation commits: a second tap in that gap
  // must not flush and navigate again (#14172 r3). Bounded, so a navigation that died can be retried.
  const RELOAD_HOLD_MS = 10 * 1000;
  // What the player reads when a lazy load was refused to avoid mixing builds.
  const REFUSED_CHIP = "UPDATE READY · RELOAD TO CONTINUE";
  const REFUSED_SAY = "UPDATE READY — RELOAD TO CONTINUE";
  // FIRST VISIT (no service worker controls the tab): no controller probe and no
  // controllerchange can learn of a deploy that lands while the tab stays
  // visible, and Pages answers a lazy `?v=<booted>` request with the NEW file.
  // So a lazy load re-reads version.json first when the last read is older than
  // this — once per loader call, and never waiting longer than FRESH_WAIT_MS.
  const FRESH_MS = 60 * 1000;
  const FRESH_WAIT_MS = 1500;
  // After a pinned file fails its hash the last read proves nothing; this only joins a bundle's failures into one read.
  const FAILED_FRESH_MS = 5 * 1000;
  const NO = Promise.resolve(false);

  function bootedBuild() {
    try {
      const m = document.querySelector('meta[name="apex-build"]');
      const n = m ? parseInt(m.content, 10) : 0;
      return Number.isFinite(n) ? n : 0;
    } catch (e) { return 0; }
  }

  // Registration URL fallback for old workers without the generation protocol.
  // It is NOT proof of the executing worker's cache: update() can replace the
  // bytes at the same URL. Lazy loads query that exact controller first.
  function controller() {
    try { return navigator.serviceWorker?.controller; }
    catch (_) { return null; }
  }
  function controllerBuild() {
    try {
      const c = controller();
      const m = c && /[?&]v=(\d+)/.exec(String(c.scriptURL || ""));
      return m ? parseInt(m[1], 10) : 0;
    } catch (e) { return 0; }
  }

  let _active = null;

  function create(o) {
    o = o || {};
    const booted = o.booted != null ? o.booted : bootedBuild();
    const now = o.now || (() => Date.now());
    const doFetch = o.fetch || ((u, init) => fetch(u, init));
    const inRace = o.inRace || (() => false);
    const chip = o.chip || (() => null);
    // NOT RELOADABLE OUTSIDE THE MENUS (#5070). inRace() is count/race only, so
    // the "results" ceremony (cooldown lap, parc fermé, podium, garage drive-in:
    // none modal) kept a live chip and one tap reloaded mid-podium. Any state
    // but "menu" and the #loading cover stand the chip down and refuse apply().
    const gameState = o.state || null;
    const cover = o.cover || (() => null);
    // RESULTS SHOWS IT TOO (#7918 m7, #7492 D3 A): a worker that took over on results
    // refuses lazy loads, and a hidden chip left those doors dead with no reason given.
    // Countdown and race still hide it; nothing reloads without the player's tap.
    function busy() {
      if (inRace()) return true;
      if (gameState && !/^(menu|results)$/.test(gameState())) return true;
      const c = cover();
      return !!(c && !c.hidden);
    }
    let generationRequest = null, generationController = null, generation = 0;
    // The boot guard swallows its own failure (offline, a 3 s fail-fast), so it
    // reports a read that MATCHED its build as window.__apexGuardOk (#10318 M1: a newer build it
    // did not reload into reports nothing). Until it does, the first check is
    // the failed-read backoff, not the throttle; read lazily: it may land late.
    const guardOk = o.guardOk || (() => typeof window !== "undefined" && !!window.__apexGuardOk);
    const bootAt = now();
    const failAt = () => now() - THROTTLE_MS + FAIL_BACKOFF_MS;
    let lastCheck = failAt();
    let bootSeed = true;
    let ready = 0;
    let inflight = null;
    let follow = 0;   // once ready: re-render on a slow timer, so the chip follows race start / finish
    let refusedFor = 0;   // the build a refused lazy load was last explained for (once per build)
    let refusedSaid = "";  // …and the build + line the screen reader has been given
    const safe = o.safe || (() => false);   // reloadIfSafe: may a refused load reload now?
    const unsaved = o.unsaved || (() => false);   // an editor holds work no flush covers: even a tap may not reload
    let applying = null, tapped = false, reloadedAt = -Infinity;   // one apply() at a time; tapped: the player asked during it
    let autoFor = 0;   // the build reloadIfSafe last reloaded into (once per build)

    function render() {
      const el = chip();
      reloadIfSafe();
      if (!el) return;
      // OUTSIDE RACES ONLY: a reload mid-race throws the race away, and a
      // chip over the track is a distraction. It reappears at the next menu.
      el.hidden = !(ready > 0 && !busy());
      if (!el.hidden) el.setAttribute("aria-label", "Update ready: build " + ready + ". Reload to update.");
      // The spoken line waits for the chip (never mid-race: a radio-priority interruption
      // is noise). Once per build and line.
      // On results the chip appears over a ceremony the player is watching: say that too (D3 A).
      const say = refusedFor === ready ? REFUSED_SAY : gameState && gameState() == "results" && "UPDATE READY";
      if (!el.hidden && say && refusedSaid != ready + say) {
        refusedSaid = ready + say;
        try { LiveRegion.say(say, "save"); } catch (e) { /* no LiveRegion, or it threw: announcing never blocks the chip */ }
      }
    }

    // A lazy load was REFUSED because it would mix builds (blocked()). The refusal
    // itself stays — a file asked for as the old build would be answered with the
    // new one — but it used to be silent: DATA, VS FRIEND, sound and an unvisited
    // circuit were dead buttons with only a small chip to explain them. Say so,
    // once per pending build, on the chip the player is already being offered.
    function noteRefused() {
      if (!(ready > booted)) return;
      if (refusedFor !== ready) {
        refusedFor = ready;
        const el = chip();
        if (el) el.textContent = REFUSED_CHIP;
        render();
      }
      reloadIfSafe(true);   // every refusal, not only the first: this one may be the player's tap
    }

    // A REFUSED DOOR RELOADS AT THE NEXT SAFE POINT (#9174, #9270). The chip is the only reload door, and it
    // stands down under every modal dialog (Settings, the LEARN sheet) and the race-entry cover, so ARRANGE HUD
    // and TRY IN THE CAR did nothing after a deploy went live, and every retry was refused again. Once a load is
    // refused, the first moment o.safe(asked) holds reloads. asked is true only at the refusal itself, so
    // platform-session.js can count the tap behind it; later renders pass false and wait for the title (a
    // background refusal there reloads too: nothing on the title is lost). Never in a race, under the cover or a
    // friend session. Once per build: a shell that comes back old again keeps only the chip.
    function reloadIfSafe(asked) {
      if (!(refusedFor > booted) || refusedFor !== ready || autoFor === ready || busy() || !safe(!!asked)) return;
      try { if (sessionStorage.getItem(RELOAD_KEY) === String(ready)) return; } catch (e) { /* private mode: reload once */ }
      const b = autoFor = ready;
      apply(!!asked).catch(() => false).then((ok) => { if (!ok && autoFor === b) autoFor = 0; });
    }

    function markReady(build) {
      build = Number(build);
      if (!booted || !(build > booted)) return false;
      if (build > ready) {
        ready = build;
        if (!follow && typeof setInterval === "function") follow = setInterval(render, FOLLOW_MS);
        try { Log.info("game", "update ready: build " + build + " (running " + booted + ")"); } catch (e) { /* no Log, or it threw: logging never blocks the chip */ }
      }
      render();
      return true;
    }

    // INSTALL THE NEW BUILD'S WORKER WHEN THE CHIP IS READY (#7918 m7, #7492 D1 A). The old
    // nudge called update() on sw.js?v=<booted>, and a js-only deploy leaves sw.js byte-identical,
    // so nothing installed until after the reload. Registering sw.js?v=<new> is a new script URL:
    // the browser installs it now, so the new build is cached before the tap. Once per build.
    let reregAt = 0;
    function nudgeWorker(b) {
      if (b > latest.build || (b === latest.build && latest.failed)) registerWorker(b, o.register);
    }
    // A REJECTED INSTALL IS RETRIED ON FOREGROUND (#7492 phase 2): the page registers its own
    // build once per load, and an installed app that resumes from frozen may not cold-launch
    // for days. When the controller is older than this page, register this page's build again,
    // once per throttle window.
    function reregister() {
      const c = knownActive();
      if (!(c && c < booted) || now() - reregAt < THROTTLE_MS) return;
      reregAt = now();
      registerWorker(booted, o.register).catch(() => { reregAt = 0; });
    }

    function since() {
      if (bootSeed && guardOk()) { bootSeed = false; lastCheck = bootAt; }
      return lastCheck;
    }

    function check(force) {
      if (!booted) return NO;   // an unstamped shell has nothing to compare
      const t = now();
      if (inflight) return inflight;
      if (!force && t - since() < THROTTLE_MS) return NO;
      lastCheck = t; bootSeed = false;
      const abort = typeof AbortController === "function" ? new AbortController() : null;
      let timer;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("version.json timed out"));
          try { abort.abort(); } catch (_) { /* no controller, or abort threw: best effort */ }
        }, CHECK_WAIT_MS);
      });
      const read = Promise.resolve()
        .then(() => doFetch("version.json?_=" + t, { cache: "no-store", ...(abort ? { signal: abort.signal } : {}) }))
        .then((r) => { if (!r?.ok) throw new Error("version.json " + r?.status); return r.json(); });
      inflight = Promise.race([read, deadline])
        .then((v) => {
          const b = Number(v?.build);
          if (!(Number.isSafeInteger(b) && b > 0)) throw new Error("version.json: no build");   // a bad body is a failed read (#15597)
          if (b > booted) nudgeWorker(b);
          return markReady(b);
        })
        .catch(() => { lastCheck = failAt(); return false; })   // offline / deploy window: ask again soon
        .finally(() => { clearTimeout(timer); inflight = null; });
      return inflight;
    }

    function knownActive() {
      const c = (o.controllerBuild || controllerBuild)();
      return Math.max(c, generationController === controller() ? generation : 0);
    }

    // Coalesce parallel lazy loads, but ask again for the next batch: a worker
    // can restart at the same scriptURL and re-read a newer version.json.
    function checkController() {
      const c = controller();
      if (!c || typeof c.postMessage !== "function" || typeof MessageChannel === "undefined") return Promise.resolve({ current: true, unsupported: false });
      if (generationRequest?.controller === c) return generationRequest.promise;
      const request = { controller: c, promise: null };
      request.promise = new Promise((resolve) => {
        let channel, timer, ended = false;
        const finish = (build, unsupported = false, allowed = true) => {
          if (ended) return;
          ended = true;
          clearTimeout(timer);
          if (channel) for (const port of [channel.port1, channel.port2]) {
            try { if (port) port.close(); } catch (_) { /* detached or already closed */ }
          }
          const current = allowed && controller() === c;
          if (current && Number.isSafeInteger(build) && build > 0) {
            generationController = c; generation = build;
            markReady(build);
          }
          // A late former controller may not authorize injection into the new
          // one's namespace. This load can be retried against the new worker.
          resolve({ current, unsupported });
        };
        try {
          channel = new MessageChannel();
          channel.port1.onmessage = (e) => {
            const d = e.data;
            if (d && d.type === "apex-cache-generation") finish(d.build);
          };
          timer = setTimeout(() => finish(0, true), 1500);
          c.postMessage({ type: "apex-cache-generation" }, [channel.port2]);
        } catch (_) { finish(0, false, false); }
      }).finally(() => { if (generationRequest === request) generationRequest = null; });
      generationRequest = request;
      return request.promise;
    }

    function newerActive() {
      checkController();
      return markReady(knownActive());
    }

    function blocked() {
      markReady(knownActive());
      // An old/unresponsive worker cannot prove a known newer deploy is safe.
      return ready > booted;
    }

    // "Depending on your web app, you may want to auto-save or persist
    // transient state before triggering the reload."
    // https://developer.chrome.com/docs/workbox/handling-service-worker-updates
    function apply(asked) {
      if (now() - reloadedAt < RELOAD_HOLD_MS) return Promise.resolve(true);
      // A tap that joins an automatic reload still counts as a tap: safe() may not drop it.
      if (asked === undefined) tapped = true;
      if (!applying) applying = reload(asked).finally(() => { applying = null; tapped = false; });
      return applying;
    }

    async function reload(asked) {
      if (!ready || busy() || unsaved()) return false;
      if (o.persist) {
        try {
          await Promise.race([Promise.resolve().then(o.persist),
            new Promise((r) => setTimeout(r, PERSIST_WAIT_MS))]);
        } catch (e) { /* a failed flush is retried by pagehide on the way out */ }
      }
      if (busy() || unsaved()) { render(); return false; } // a race may have started while persistence was pending
      // Only automatic recovery must still be safe after the flush (e.g. Garage opened).
      if (!tapped && !safe(asked)) return false;
      const loc = o.location || location;
      try { sessionStorage.setItem(RELOAD_KEY, String(ready)); } catch (e) { /* private mode: the guard may reload once more, harmlessly */ }
      // Same URL shape as the boot guard: ?b= busts the cached shell, the rest
      // of the query and the hash (a #vs= invite) survive.
      const q = new URLSearchParams(loc.search || "");
      q.set("b", String(ready));
      loc.replace(loc.pathname + "?" + q.toString() + (loc.hash || ""));
      reloadedAt = now();
      return true;
    }

    function onVisible() {
      if (typeof document !== "undefined" && document.hidden) return;
      newerActive();
      reregister();
      check(false);
      render();
    }

    // The slow tick (listen()): never in a race, where a found build would start a worker install.
    function tick() { if (!busy()) check(false); }

    // A lazy load with no controller: a forced read when the last one is stale.
    function freshen(maxAge = FRESH_MS) {
      const read = now() - since() > maxAge ? check(true) : inflight;
      if (!read) return NO;
      let t;
      return Promise.race([read, new Promise((r) => { t = setTimeout(r, FRESH_WAIT_MS, false); })]).then((r) => { clearTimeout(t); return r; });
    }

    // The 2 s follow timer hid the chip up to 2 s late: START → #loading → count
    // left it painted over the GAS pedal at the lights (#5070). Every race entry
    // raises the #loading cover, so its hidden flip re-renders at once.
    try {
      const c = cover();
      if (c) new MutationObserver(render).observe(c, { attributes: true, attributeFilter: ["hidden"] });
    } catch (e) { /* the follow timer still catches up */ }

    const api = {
      check, markReady, newerActive, apply, render, onVisible, tick, blocked, checkController, noteRefused, freshen,
      state: () => ({ booted, ready, lastCheck: since(), checking: !!inflight }),
      stop: () => { clearInterval(follow); follow = 0; },
    };
    _active = api;
    return api;
  }

  // For js/core/script-loader.js: true when a lazy load would mix builds. Only
  // once the session is wired (create() ran) — at boot the shell guard owns a
  // stale shell, and refusing a backend there would cost the renderer.
  // { quiet: true } is the same answer without noteRefused(): a stepped track
  // build still runs, and must not rewrite the chip or speak the refusal.
  function blocksLazyLoad(o) {
    const b = !!_active?.blocked();
    if (b && !o?.quiet) _active.noteRefused();
    return b;
  }

  // For js/core/script-loader.js: a pinned file came back as other bytes. After a deploy that is the new build's file,
  // refused for good; asking version.json now brings the chip and the reload instead of ten minutes of failed doors (#16044 V3).
  async function lazyFailed() {
    if (_active && await _active.freshen(FAILED_FRESH_MS)) blocksLazyLoad();
  }

  async function prepareLazyLoad(scope) {
    if (!_active) return true;
    const c = controller();
    // Only an unresponsive legacy controller gets one timeout per load(), not
    // per dependency wave. Never retain that fallback across loader calls, or
    // apply it to a replacement controller with the same registration URL.
    if (scope && c && scope.legacyController === c) return allowed();
    if (!c) {
      // One read per loader call, shared by every file of it (parallel ones too).
      if (!scope) await _active.freshen();
      else await (scope.fresh || (scope.fresh = _active.freshen()));
      return allowed();
    }
    const result = await _active.checkController();
    if (!result.current || controller() !== c) return false;
    if (scope && result.unsupported) scope.legacyController = c;
    return allowed();
  }
  // SETTINGS BOOT DIAGNOSTICS (#7918 m9): one line from index.html's boot trail (window.__apexBoot).
  // prev is the boot before this one (prev.retry: the guard's retry reload); "" when neither boot hit an error.
  const STAGE_TEXT = { shell: "loading scripts", scripts: "scripts ran", backend: "renderer bound", load: "page loaded", title: "title shown" };
  function bootReport(b) {
    if (!b) return "";
    const one = (r, label) => {
      if (!r || !r.first) return "";
      const f = r.first;
      return label + ": stopped at " + (STAGE_TEXT[f.stage] || f.stage) + ", first error (" + f.kind + ") " + f.msg
        + (r.missing ? ". Missing global: " + r.missing : "") + ".";
    };
    return [one(b.prev, b.prev && b.prev.retry ? "Previous boot (before an automatic retry)" : "Previous boot"), one(b, "This boot")].filter(Boolean).join(" ");
  }

  // True when the load may go ahead; a refusal is explained to the player once.
  function allowed() {
    return !blocksLazyLoad();
  }

  // Foreground polls (#6633 L2): also a bfcache restore and focus; check() coalesces a double fire.
  function listen(api, win, doc) {
    const poll = () => api.onVisible();
    // FIRST VISIT (#7075): read version.json at idle so `inflight` is settled when the first lazy
    // load asks; freshen() then rarely waits. Never when a worker controls the tab or the read is fresh.
    if (win && !controller()) setTimeout(() => api.freshen(), 3000);
    doc?.addEventListener?.("visibilitychange", poll);
    if (typeof setInterval === "function") setInterval(() => { if (!doc?.hidden) api.tick(); }, TICK_MS);
    if (win?.addEventListener) {
      win.addEventListener("pageshow", (e) => { if (e?.persisted) poll(); });
      win.addEventListener("focus", () => { api.check(false); api.render(); });   // throttled read only: no worker round trip per click-in
    }
  }

  // ONE RULE FOR EVERY sw.js REGISTRATION (#13068): never register a lower ?v= than this page
  // already registered. index.html's deferred boot reg() runs after window load, so on a stale
  // shell a nudge to build N+1 can land first; registering sw.js?v=<N> after it would point the
  // registration back at the older script. Both paths call this; a lower build registers the
  // highest one instead (the same URL again is a no-op that still returns the registration).
  // A promoted boot call can reject after the original install succeeds or while
  // it is still pending. Restore that attempt so its listener still owns the outcome.
  let latest = { build: 0 };
  function registerWorker(build, register = (u) => navigator.serviceWorker.register(u)) {
    const previous = latest;
    const b = Math.max(Number(build) || 0, previous.build);
    // Keep failure local to this attempt, even if another registration uses the same URL.
    const attempt = latest = { build: b, failed: false };
    const p = Promise.resolve().then(() => register(b ? "sw.js?v=" + b : "sw.js"));
    p.then((result) => {
      const worker = result?.installing;
      if (!worker) return;
      function changed() {
        if (worker.state === "installing") return;
        worker.removeEventListener?.("statechange", changed);
        attempt.failed = worker.state === "redundant";
      }
      worker.addEventListener?.("statechange", changed);
      changed();
    }, () => { if (latest === attempt) latest = previous; });
    return p;
  }

  // controllerBuild and THROTTLE_MS have no reader outside this file: tests reach them through _test (#12511).
  return { create, listen, blocksLazyLoad, prepareLazyLoad, lazyFailed, bootReport, registerWorker, _test: Object.freeze({ controllerBuild, THROTTLE_MS }) };
})();
Object.freeze(UpdateCheck);
