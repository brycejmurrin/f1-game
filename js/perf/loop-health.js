/* Apex 26 — LoopHealth: the frame-loop fault policy and the one heartbeat that
   outlives the loop. A run of frame faults is tolerated (a null player in the
   async startRace window heals next frame) and a clean frame pays it back; at
   the cap the loop reports and rethrows. The heartbeat exists because the
   METRICS and ?gfxdebug=1 overlays (setInterval) keep painting PerfGov's last
   fps over a frozen canvas, and game.js's `lastFrame` is stamped at the top of
   tickBody. Only clean() is reached by a frame that finished. */
const LoopHealth = (() => {
  "use strict";

  // Consecutive throws tolerated before the loop stops (a count, not time).
  const RUN_CAP = 8;
  // Absolute ceiling: stops a fault that alternates clean/throw (~4 s at 60 fps).
  const TOTAL_CAP = 240;
  // Log the first few faults, then thin out (for the __apex.logs() ring buffer)
  const LOG_FIRST = 5;
  const LOG_EVERY = 60;
  // A quiet stretch this long forgets the TOTAL_CAP tally (a per-tab lifetime
  // count once killed long PWA sessions hours later)
  const QUIET_RESET_MS = 4000;

  // THE STALL WATCHDOG (#3510). Slow frames do not throw, so the fault policy
  // above never saw a GPU too weak for the frame cost: Time Trial on software
  // GL presented a frame every few seconds, forever, with nothing acting on it.
  // A clean-to-clean gap is only evidence while the page stays visible — a
  // hidden tab gets no frames and resets the run, and a gap past SUSPEND_MS is
  // a sleep or a debugger pause, not a frame. A run of SLOW_MS frames, counted
  // in FRAMES so a single build/shader-compile hitch never trips it:
  //   SHED_RUN   — drop to the lowest quality rung for this session;
  //   RELOAD_RUN — still glacial after the shed: latch the lighter-renderer
  //                keys a context loss writes (read at boot; they lapse, #5899)
  //                and reload once per tab session (apex26.stallReloads) to a
  //                working menu with the "Graphics reset" notice. Budget spent:
  //                record and log only. Software raster (PerfGov.softwareRaster)
  //                would reload onto the same cost — act "budget-sw" skips it.
  // Under the loading cover (a weak phone's race entry is a few multi-second
  // tasks) the shed waits and the reload needs LOAD_RELOAD_RUN frames: a
  // cover stuck on a slow build heals anyway.
  // Off under automation (navigator.webdriver) and in the node game VM
  // (tools/lib/game-vm.cjs): software-GL CI presents multi-second frames on
  // purpose. ?stallwatch=1 or apex26.stallWatch=1 forces it on.
  const SLOW_MS = 1000;
  const SUSPEND_MS = 60000;
  const SHED_RUN = 4;
  const RELOAD_RUN = 10;
  const LOAD_RELOAD_RUN = 30;
  const RELOAD_KEY = "apex26.stallReloads";
  const RELOAD_BUDGET = 1;
  const NOTICE_KEY = "apex26.ctxLostNotice";
  // #5899: a reload latch is stamped "<ms>:<strikes>" and lapses at boot after 3^strikes days; "0:<n>" = lapsed
  // A context-loss latch has no stamp: it is kept until RESET (renderer-picker.js clears it)
  const LATCH_KEY = "apex26.stallLatch";
  // THE LIGHTER-RENDERER LATCH (#6454 row 3): the one owner of apex26.envProbeOff / apex26.perChunkOff. A visible
  // context loss (GLX, TLX) and reload() hold both, game.js reads them once at boot, a slider 0 -> >0 (LightTuneEdit),
  // __apex.envProbe() and latchLapse() release them. WGX keeps its own two writes (frozen, D-049). Storage calls stay
  // raw: every caller keeps its own try, so blocked storage throws exactly where it did before.
  // Each write names its key through a literal const, so save-schema-registry's scan resolves it.
  const ENV_PROBE_KEY = "apex26.envProbeOff", PER_CHUNK_KEY = "apex26.perChunkOff";
  const GFX_LATCH = Object.freeze({ envProbeOff: ENV_PROBE_KEY, perChunkOff: PER_CHUNK_KEY });
  const LATCH_OPS = {
    envProbeOff: { hold() { localStorage.setItem(ENV_PROBE_KEY, "1"); }, release() { localStorage.removeItem(ENV_PROBE_KEY); } },
    perChunkOff: { hold() { localStorage.setItem(PER_CHUNK_KEY, "1"); }, release() { localStorage.removeItem(PER_CHUNK_KEY); } },
  };
  function latchKey(name) {
    if (!Object.hasOwn(GFX_LATCH, name)) throw new Error(`LoopHealth.gfxLatch: unknown latch ${name}`);
    return GFX_LATCH[name];
  }
  const gfxLatch = Object.freeze({
    keys: GFX_LATCH,
    held: (name) => localStorage.getItem(latchKey(name)) === "1",
    hold: (name) => { latchKey(name); LATCH_OPS[name].hold(); },
    release: (name) => { latchKey(name); LATCH_OPS[name].release(); },
  });
  function latchLapse(t) {
    try {
      const m = String(localStorage.getItem(LATCH_KEY) || "").split(":"), at = +m[0], n = +m[1] || 1;
      if (!(at > 0 && t - at > 864e5 * Math.pow(3, n))) return false;
      gfxLatch.release("envProbeOff"); gfxLatch.release("perChunkOff");
      localStorage.setItem(LATCH_KEY, "0:" + n);
      return true;
    } catch (_) { return false; }
  }
  latchLapse(Date.now());

  let run = 0;
  let total = 0;
  let frames = 0;
  let lastCleanAt = 0;
  let lastFaultAt = 0;
  let lastMsg = "";
  let stopped = false;
  let recoveries = 0;
  let reportedAt = -1;     // the recovery epoch whose fatal fault was reported (#7598)
  let slowRun = 0;
  let slowFrames = 0;
  let worstMs = 0;
  let sheds = 0;
  let stallReloads = 0;
  let stallAct = "";
  let prevCleanAt = 0;
  let watchOn = null;
  let shedRun = false;     // this run already shed / reloaded: once each per run
  let reloadRun = false;
  let syncWorstMs = 0;
  let syncEvents = 0;
  let syncLastLabel = "";

  function now() {
    try { return performance.now(); } catch (_) { return Date.now(); }
  }
  function visible() {
    try { return typeof document === "undefined" || document.visibilityState !== "hidden"; } catch (_) { return true; }
  }
  function watching() {
    if (watchOn !== null) return watchOn;
    let forced = false, off = false, auto = true;
    try { forced = /[?&]stallwatch=1\b/.test(location.search) || localStorage.getItem("apex26.stallWatch") === "1"; } catch (_) { /* no location/storage */ }
    // The OFF switch: a probe browser that is not flagged as automation (the
    // Playwright MCP host browser) on software GL reloaded mid-race and read as
    // a crash (UI hunt 2026-10-29 row 16). An explicit 0 beats the auto default.
    try { off = /[?&]stallwatch=0\b/.test(location.search) || localStorage.getItem("apex26.stallWatch") === "0"; } catch (_) { /* no location/storage */ }
    try { auto = !(typeof navigator !== "undefined" && (navigator.webdriver || /apex-game-vm/.test(navigator.userAgent || ""))); } catch (_) { /* no navigator */ }
    return (watchOn = forced || (!off && auto));
  }
  try {
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", () => { prevCleanAt = 0; slowRun = 0; shedRun = reloadRun = false; });
    }
  } catch (_) { /* no document in a harness */ }

  function loading() {
    try { const el = typeof document !== "undefined" && document.getElementById && document.getElementById("loading"); return !!(el && !el.hidden); } catch (_) { return false; }
  }
  // Race entry uses #loading; garage / race-settings sheets and MenuTeardown quit
  // cover share the relaxed reload budget (#3510 / live garage-close repro).
  function skipReloadOnSoftwareRaster() {
    try { return typeof PerfGov !== "undefined" && PerfGov.softwareRaster(); }
    catch (_) { return false; }
  }
  function reloadAlreadyLatched() {
    try {
      return gfxLatch.held("envProbeOff") && gfxLatch.held("perChunkOff");
    } catch (_) { return false; }
  }
  // Countdown, pit intro and the first race presents after the loading cover drops.
  function raceEntryHandoffCover() {
    try {
      if (typeof RaceEntryProfile !== "undefined" && RaceEntryProfile.stallHandoffCover) return RaceEntryProfile.stallHandoffCover();
    } catch (_) { /* harness */ }
    return false;
  }
  function slowPathCover() {
    if (loading()) return true;
    if (raceEntryHandoffCover()) return true;
    try {
      if (typeof MenuTeardown !== "undefined" && MenuTeardown.cover()) return true;
    } catch (_) { /* harness */ }
    try {
      // Bound: an unbound getElementById throws "Illegal invocation" in a browser.
      if (typeof document === "undefined" || !document.getElementById) return false;
      const cs = document.getElementById("carsetup");
      if (cs && !cs.hidden) return true;
      const rs = document.getElementById("race-settings");
      return !!(rs && !rs.hidden);
    } catch (_) { return false; }
  }
  function shed() {
    sheds++; stallAct = "shed"; shedRun = true;
    Log.warn("game", `stall watchdog: ${slowRun} frames over ${SLOW_MS} ms (worst ${Math.round(worstMs)} ms) — shedding to the lowest quality rung`);
    // forceLow, not setUserTier: the governor hands the player's tier back at the next race start (#7598)
    try { if (typeof PerfGov !== "undefined" && PerfGov.forceLow) PerfGov.forceLow(); } catch (_) { /* no governor in a harness */ }
  }
  function reload() {
    let spent = 0;
    try { spent = parseInt(sessionStorage.getItem(RELOAD_KEY), 10) || 0; } catch (_) { spent = RELOAD_BUDGET; }
    reloadRun = true;
    if (spent >= RELOAD_BUDGET) {
      stallAct = "budget";
      Log.warn("game", `stall watchdog: still ${slowRun} frames over ${SLOW_MS} ms after the shed; reload budget spent`);
      return;
    }
    if (skipReloadOnSoftwareRaster()) {
      stallAct = "budget-sw";
      Log.warn("game", `stall watchdog: still glacial after the shed (worst ${Math.round(worstMs)} ms) — reload skipped on software raster`);
      return;
    }
    if (reloadAlreadyLatched()) {
      stallAct = "budget";
      Log.warn("game", `stall watchdog: still glacial after the shed (worst ${Math.round(worstMs)} ms); lighter renderer already latched`);
      return;
    }
    stallReloads++; stallAct = "reload";
    try {
      gfxLatch.hold("envProbeOff"); gfxLatch.hold("perChunkOff");
      localStorage.setItem(LATCH_KEY, Date.now() + ":" + ((+String(localStorage.getItem(LATCH_KEY) || "").split(":")[1] || 0) + 1));
    } catch (_) { /* blocked storage: the reload still lands on the menu */ }
    Log.warn("game", `stall watchdog: still glacial after the shed (worst ${Math.round(worstMs)} ms) — reloading to the menu`);
    try { sessionStorage.setItem(RELOAD_KEY, String(spent + 1)); sessionStorage.setItem(NOTICE_KEY, "1"); } catch (_) { /* see the budget read */ }
    try { if (typeof PlatformSession === "object") PlatformSession.allowLeave(); location.reload(); } catch (_) { /* file:// / test host */ }
  }
  // The gap since the previous completed frame, judged once per frame
  function watch(t) {
    const gap = prevCleanAt ? t - prevCleanAt : 0;
    prevCleanAt = t;
    if (!watching()) return;
    if (gap > SLOW_MS && gap < SUSPEND_MS && visible()) {
      slowRun++; slowFrames++;
      if (gap > worstMs) worstMs = gap;
      const cover = slowPathCover();
      if (!cover && !shedRun && slowRun >= SHED_RUN) shed();
      else if (!reloadRun && slowRun >= (cover ? LOAD_RELOAD_RUN : RELOAD_RUN)) reload();
    } else { slowRun = 0; shedRun = reloadRun = false; }
  }

  function noteSync(ms, label) {
    if (!watching() || !(ms > SLOW_MS)) return;
    syncEvents++;
    if (ms > syncWorstMs) syncWorstMs = ms;
    syncLastLabel = String(label || "").slice(0, 80);
    Log.warn("game", `stall watchdog: sync gap ${Math.round(ms)} ms in ${syncLastLabel} (no frame completed)`);
  }

  return {
    noteSync,
    gfxLatch,
    // A frame finished: pay the run back and stamp the heartbeat
    clean() {
      run = 0;
      frames++;
      lastCleanAt = now();
      watch(lastCleanAt);
      if (total && !stopped && lastCleanAt - lastFaultAt > QUIET_RESET_MS) total = 0;
    },

    // A frame threw. TRUE: schedule another frame. FALSE: at the cap, so the
    // caller must report and rethrow
    fault(e) {
      total++;
      run++;
      lastFaultAt = now();
      lastMsg = String((e && (e.message || e)) || "?").slice(0, 200);
      const survive = run < RUN_CAP && total < TOTAL_CAP;
      if (total <= LOG_FIRST || total % LOG_EVERY === 0 || !survive) {
        Log.error("game", `frame fault ${run}/${RUN_CAP} (total ${total}/${TOTAL_CAP})` +
          (survive ? "" : " — CAP REACHED, stopping the loop"), e);
      }
      if (!survive) stopped = true;
      return survive;
    },

    // THE WAY BACK FROM THE CAP (#4994). Nothing scheduled a frame after the
    // fatal rethrow, so a stopped loop stayed stopped for the life of the page
    // and the next race was frozen too. The shell's error card calls this from
    // BACK TO MENU after it has left the race: forget the tally and chain one
    // window rAF through XrBoot, which remembers the tick it was bound with.
    // FALSE = nothing was re-armed (not stopped, XR owns the clock, no tick
    // bound); a fault that is still there simply reaches the cap again.
    recover() {
      if (!stopped) return false;
      let armed = false;
      try { armed = typeof XrBoot !== "undefined" && XrBoot.chainWindowRaf() === true; } catch (_) { /* no loop to re-arm */ }
      if (!armed) return false;
      run = 0; total = 0; stopped = false; recoveries++;
      prevCleanAt = 0; slowRun = 0; shedRun = reloadRun = false;   // the dead stretch is not a slow frame
      Log.warn("game", `loop re-armed after the fault cap (recovery ${recoveries})`);
      return true;
    },

    // TRUE once per recovery epoch: game.js reports the first fatal fault of
    // each, so a second stall after recover() is reported too (#7598).
    reportFatal() {
      if (reportedAt === recoveries) return false;
      reportedAt = recoveries;
      return true;
    },

    // Read by js/perf/gfx-debug-overlay.js on setInterval — the one surface that
    // still paints after the loop is gone. `frames` is the liveness signal and
    // staleMs only colour: a healthy headless page measured staleMs 6993 with
    // the loop running (compositor-driven rAF), so a millisecond threshold
    // cannot tell a dead loop from a slow one, while a count that does not
    // advance between two observations is a stall on any hardware
    state() {
      return {
        frames,
        faults: total,
        run,
        cap: RUN_CAP,
        totalCap: TOTAL_CAP,
        stopped,
        recoveries,
        lastFault: lastMsg,
        // null, NOT 0: no frame has completed, so there is nothing to be stale
        staleMs: lastCleanAt ? Math.round(now() - lastCleanAt) : null,
        // The stall watchdog: slowRun is the live run of SLOW_MS frames, act
        // the last response ("shed" | "reload" | "budget" | "budget-sw" | "")
        stall: { watching: watching(), slowRun, slowFrames, worstMs: Math.round(worstMs), sheds, reloads: stallReloads, act: stallAct, slowMs: SLOW_MS, shedRun: SHED_RUN, reloadRun: RELOAD_RUN,
          syncWorstMs: Math.round(syncWorstMs), syncEvents, syncLastLabel },
      };
    },
    // The only writer for apex26.stallWatch (automation override); invalidates the watch cache.
    stallWatch(on) {
      if (on !== undefined) {
        try {
          // Removing the key restores the auto default (ON outside automation).
          if (on === null) localStorage.removeItem("apex26.stallWatch");
          else localStorage.setItem("apex26.stallWatch", on ? "1" : "0");
          watchOn = null;
        } catch (_) { /* blocked storage */ }
      }
      return watching();
    },
  };
})();
