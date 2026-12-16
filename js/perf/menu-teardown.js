/* Apex 26 — MenuTeardown: software-GL readback cover, sync-task probes, and
   UI-yield helpers for quit-to-menu and garage-close teardown. */
const MenuTeardown = (function () {
  "use strict";

  const QUIT = 1;   // the only mask bit: the dead GARAGE bit went in #10641
  const MAX_MS = 180000;
  const SYNC_WARN_MS = 50;
  let mask = 0;
  let quitInProgress = false;
  let quitGen = 0;   // endQuit's deferred release belongs to one quit; a newer beginQuit owns QUIT again
  let timer = 0;
  let tailGen = 0;
  const carried = [];   // stale tails' continuations (#11346 Q1)
  let lastSync = null;
  const syncLog = [];

  function software() {
    try { return typeof PerfGov !== "undefined" && PerfGov.softwareRaster(); }
    catch (_) { return false; }
  }
  function now() {
    try { return performance.now(); } catch (_) { return Date.now(); }
  }
  function clearTimer() {
    if (timer) { clearTimeout(timer); timer = 0; }
  }
  // QUIT-only (#10641 P4): the one shared timer is that bit's 180 s safety (or endQuit's 1 s fallback).
  function arm() {
    if (!software()) return;
    mask |= QUIT;
    clearTimer();
    const gen = quitGen;
    const armedAt = now();
    // Re-arm when performance.now() lags wall time (iOS sleep, throttled tabs); an early return left QUIT stuck (#12767).
    function onGuard() {
      const left = MAX_MS - (now() - armedAt);
      if (left > 0) {
        timer = setTimeout(onGuard, left);
        return;
      }
      timer = 0;
      mask &= ~QUIT;
      if (gen !== quitGen) { if (!quitInProgress) flush(); return; }
      quitInProgress = false;
      flush();
    }
    timer = setTimeout(onGuard, MAX_MS);
  }
  function release() {
    mask = 0;
    clearTimer();
  }
  function noteSync(label, ms) {
    if (ms < SYNC_WARN_MS) return;
    const row = { label, ms: Math.round(ms), t: Math.round(now()) };
    lastSync = row;
    syncLog.push(row);
    if (syncLog.length > 24) syncLog.shift();
    try { Log.warn("game", "menu teardown sync " + label + " " + row.ms + " ms"); } catch (_) { /* harness */ }
    try { if (typeof LoopHealth !== "undefined" && LoopHealth.noteSync) LoopHealth.noteSync(ms, label); } catch (_) { /* harness */ }
  }
  function runSync(label, fn) {
    const t0 = now();
    try { return fn(); }
    finally { noteSync(label, now() - t0); }
  }
  function pauseSheetUp() {
    if (!software()) return false;
    try {
      const pm = typeof document !== "undefined" && document.getElementById && document.getElementById("pausemenu");
      return !!(pm && !pm.hidden);
    } catch (_) { return false; }
  }
  function cover() {
    if (!software()) return false;
    if (mask !== 0) return true;
    return pauseSheetUp();
  }
  function quitRenderHold() {
    return software() && quitInProgress;
  }
  function quitReadbackDefer() {
    if (!software()) return false;
    if ((mask & QUIT) !== 0) return true;
    return pauseSheetUp();
  }
  function garageBusyPlate() {
    return !software();
  }
  function deferUi(fn) {
    if (!software()) { fn(); return; }
    const run = () => { try { fn(); } catch (e) { try { Log.error("game", "menu teardown defer failed", e); } catch (_) { throw e; } } };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(run, 0));
    else setTimeout(run, 0);
  }
  function beginQuit() {
    try { if (typeof PauseOpts !== "undefined" && PauseOpts.disarm) PauseOpts.disarm(); } catch (_) { /* harness */ }
    quitInProgress = true;
    quitGen++;
    arm();
  }
  /** `gen` (optional): the quit this end belongs to; a stale one (a newer beginQuit ran) is a no-op (#10315 M3). */
  function endQuit(gen = quitGen) {
    if (gen !== quitGen) return;
    quitInProgress = false;
    if (!software()) release();
    else {
      const finish = () => { if (gen === quitGen) release(); };
      clearTimer();
      timer = setTimeout(finish, 1000);   // rAF stalls in a hidden tab (#11346 Q2)
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(finish));
    }
    if (tailGen !== gen) flush();
  }
  function flush() { while (carried.length) carried.shift()(); }
  /** `then` (optional) runs once the tail and endQuit are done: quitToMenu(then)'s continuation. */
  function deferQuitTail(fn, then) {
    if (!software()) return false;
    // A newer quit before this tail ran owns quitInProgress and the overlay work: this tail is stale (#10315 M3).
    const gen = tailGen = quitGen;
    deferUi(() => {
      if (gen !== quitGen) { if (then) carried.push(then); if (!quitInProgress) flush(); return; }
      try { fn(); } finally { endQuit(gen); flush(); }
      if (then) then();
    });
    return true;
  }
  function report() {
    return {
      cover: cover(),
      mask,
      pauseSheet: pauseSheetUp(),
      lastSync,
      syncLog: syncLog.slice(-12),
    };
  }

  // pauseSheetUp stays module-local (cover/report call it); report remains the probe seam.
  return {
    cover, quitRenderHold, quitReadbackDefer, garageBusyPlate, runSync, deferUi, deferQuitTail, report,
    beginQuit, endQuit,
  };
})();
Object.freeze(MenuTeardown);
