/* GameAudioCtx: the AudioContext lifecycle carved out of engine.js (#9575 m1) — create (live or offline), the iOS interruption handler, init and its gesture listeners, the activation-gesture table, resume, the debounced output-device rebuild and the context rebuild. create(h) owns the lifecycle state (ctxGen, resume tries, device-rebuild queue); the engine keeps the context variable and its graph and hands both over as thunks and hooks. */
"use strict";

var GameAudioCtx = (function () {
  const DEVICE_REBUILD_DEBOUNCE_MS = 280;
  // A context that will not unlock (iOS refusing outside a gesture) comes back
  // "suspended" and every rebuild re-arms the next one: unbounded, that loop
  // closes and recreates a context every ~280 ms for as long as the page is up.
  const DEVICE_REBUILD_MAX = 3, DEVICE_REBUILD_WINDOW_MS = 30000;

  /**
   * h: ctx() / setCtx(c) — the engine's live context variable; primer — a context the title stub
   * already resumed inside a gesture (#6448); applySessionType, resetSignal, wire, afterCreate,
   * mutedSuspended, clearMutedSuspended, enabled, interrupted, running, gestureSeen, attachLayers,
   * restartEngine, onVisibility, stopEngine, offlineReset, beginRebuild, dropGraph, rebuildFailed,
   * restoreGraph — the engine's side of each step.
   */
  function create(h) {
    let gesturePrimer = h.primer || null;
    let ctxGen = 0;
    // Offline render (#2966): when set, createCtx builds an OfflineAudioContext
    // instead of a live one (synth-only; no sample fetch). Cleared after create.
    let offlinePending = null;
    let listenersAttached = false;
    let rebuildTries = 0;
    let lastFailedResume = 0;
    let deviceRebuildTimer = null;
    let deviceRebuildPending = "";    // why a request waits (hidden tab / no gesture yet); "" = none
    let deviceRebuildBusy = false;
    let deviceRebuildStamps = [];     // Date.now() of recent device-driven rebuilds (the cap above)
    let ctxSampleRate = 0;

    function createCtx() {
      let ctx;
      if (offlinePending && typeof OfflineAudioContext !== "undefined") {
        const o = offlinePending;
        const sr = o.sampleRate || 44100;
        const sec = o.seconds || 1;
        const ch = o.channels || 1;
        const len = Math.max(1, Math.floor(sr * sec));
        h.applySessionType();
        try {
          ctx = new OfflineAudioContext(ch, len, sr);
        } catch (e) {
          h.setCtx(null);
          Log.warn("audio", "OfflineAudioContext unavailable: " + ((e && e.message) || e));
          return false;
        }
        h.setCtx(ctx);
        h.resetSignal();
        ctxGen++;
        ctxSampleRate = ctx.sampleRate;
        h.wire();
        // Synth path only: sample decode is async and races startRendering.
        return true;
      }

      const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (!AC) return false;

      h.applySessionType();

      // Hardware / policy refusals (Safari private mode, exhausted contexts) throw
      // from the constructor — an uncaught throw on the gesture that unlocks sound
      // paints the boot overlay and leaves G.soundOn true over silence.
      try {
        if (gesturePrimer && gesturePrimer.state !== "closed") {
          ctx = gesturePrimer;
          gesturePrimer = null;
        } else ctx = new AC();
      } catch (e) {
        h.setCtx(null);
        Log.warn("audio", "AudioContext unavailable: " + ((e && e.message) || e));
        return false;
      }
      h.setCtx(ctx);
      lastFailedResume = 0;   // A replacement has not failed a gesture yet. Keep the retry cap until running.
      h.resetSignal();
      ctxGen++;   // buffers decoded on the old context are stale (js/audio/voice-pack.js)
      // iOS drops a VISIBLE page to "interrupted" for an alarm or Siri; a gamepad
      // player never makes the gesture the listeners below wait for. Our own
      // suspend() only runs while hidden, so a visible stop is never ours.
      ctxSampleRate = ctx.sampleRate;
      ctx.onstatechange = () => {
        const c = h.ctx();
        if (deviceRebuildBusy || !c) return;
        // "interrupted" is iOS taking the audio session — a call answered from the
        // compact banner keeps Safari VISIBLE, so nothing else tells the game
        // (support.apple.com/guide/iphone/answer-or-decline-incoming-calls-iph3c9947bf/ios).
        if (c.state === "closed") return;
        if (c.state === "running") h.clearMutedSuspended();
        if (h.mutedSuspended() && !h.enabled()) return;   // our own mute suspend: not a fault, nothing to rebuild
        // Session taken: the engine tells its listener and releases the SFX dip so a
        // recovered graph is not stuck under a ghost line. `running` re-latches it.
        if (c.state === "interrupted") h.interrupted();
        if (c.state === "running" && ctxSampleRate && c.sampleRate !== ctxSampleRate) {
          scheduleOutputDeviceRebuild("sampleRate");
        }
        if (c.state === "running") {
          // WebKit may hand the session back after the resume promise already settled.
          lastFailedResume = 0;
          rebuildTries = 0;
          ctxSampleRate = c.sampleRate;
          h.running();
        }
        // A STATE CHANGE NEVER REBUILDS THE CONTEXT. "interrupted" is iOS holding
        // the audio session (a call, Siri, an alarm) and it hands it back with a
        // statechange to "running" when the interruption ends; a close-and-recreate
        // armed on a timer here ran mid-interruption, gated only on sticky
        // activation, and threw away the decoded engine, music and voice buffers
        // for a context that was about to come back by itself. So: ask for a
        // resume (below; a no-op until the session is free), and let the next
        // activation gesture retry it. resumeIfNeeded rebuilds only once a resume
        // made inside a gesture has visibly FAILED (lastFailedResume).
        if (c.state !== "running" && c.state !== "closed" && !document.hidden) resumeIfNeeded();
      };
      h.wire();

      // iOS Safari starts contexts suspended; resume inside the gesture.
      // Guard the promise: resume() rejects (NotAllowed/InvalidState) on mobile at
      // the edge of a gesture — an unhandled rejection would surface as a crash.
      if (ctx.state !== "running" && !document.hidden) { const p = ctx.resume(); if (p && p.catch) p.catch(resumeRejected("create")); }
      h.afterCreate();   // sample load + the mute suspend (created while SOUND OFF)
      return true;
    }

    /** Test hook (#2966): tear any live context and open an OfflineAudioContext. */
    function initOffline(opts) {
      const live = h.ctx();
      if (live) {
        try { h.stopEngine(); } catch (_) { /* half-graph */ }
        const dying = h.ctx();
        h.setCtx(null);
        if (dying && typeof dying.close === "function") {
          try { const p = dying.close(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* already closed */ }
        }
      }
      // Synth-only: buffers decoded on a prior live context are stale on a new
      // OfflineAudioContext, and a mid-suite sample upgrade would change the
      // pitch curve under the rpm sweep. The engine also turns sound and SFX on.
      h.offlineReset();
      offlinePending = {
        channels: (opts && opts.channels) || 1,
        sampleRate: (opts && opts.sampleRate) || 44100,
        seconds: (opts && opts.seconds) || 1,
      };
      const ok = createCtx();
      offlinePending = null;
      return ok;
    }

    // "No sound" is the case a player reports, so the first rejected resume() is a
    // warn with its reason; every gesture retries, so repeats drop to debug.
    let resumeWarned = false;
    function resumeRejected(where) {
      return (err) => {
        const c = h.ctx();
        const why = "AudioContext resume rejected at " + where + " (state=" + (c && c.state) + "): " + ((err && err.message) || err);
        if (resumeWarned) { Log.debug("audio", why); return; }
        resumeWarned = true;
        Log.warn("audio", why + " — silent until a later gesture resumes it");
      };
    }

    function stickyUserActivation() {
      try {
        const ua = typeof navigator !== "undefined" && navigator.userActivation;
        return !!(ua && (ua.isActive || ua.hasBeenActive));
      } catch (e) { return false; }
    }

    function scheduleOutputDeviceRebuild(why) {
      if (!h.ctx() || deviceRebuildBusy) return;
      // HIDDEN: remember it. The rebuild must wait for the tab (a hidden tab cannot
      // be unlocked), but dropping the request lost a headset swap made while
      // backgrounded for good — onVisibility's show branch picks this up.
      if (document.hidden) { deviceRebuildPending = why; return; }
      if (deviceRebuildTimer) clearTimeout(deviceRebuildTimer);
      deviceRebuildTimer = setTimeout(() => {
        deviceRebuildTimer = null;
        requestOutputDeviceRebuild(why);
      }, DEVICE_REBUILD_DEBOUNCE_MS);
    }

    function requestOutputDeviceRebuild(why) {
      if (!h.ctx() || deviceRebuildBusy) return;
      if (document.hidden) { deviceRebuildPending = why; return; }
      if (!stickyUserActivation()) {
        deviceRebuildPending = why;
        Log.debug("audio", "output-device rebuild deferred (" + why + ") until the next gesture");
        return;
      }
      performOutputDeviceRebuild(why);
    }

    function performOutputDeviceRebuild(why) {
      if (!h.ctx() || document.hidden || deviceRebuildBusy) return;
      deviceRebuildPending = "";
      const t = Date.now();
      deviceRebuildStamps = deviceRebuildStamps.filter((s) => t - s < DEVICE_REBUILD_WINDOW_MS);
      if (deviceRebuildStamps.length >= DEVICE_REBUILD_MAX) {
        // Capped, not dropped (#3561): a context still running on a dead output
        // never fails a resume, so nothing else would ask again. The next gesture
        // or show past the window serves it.
        deviceRebuildPending = why;
        Log.warn("audio", "output-device rebuild after " + why + " deferred: " + DEVICE_REBUILD_MAX + " rebuilds in " + (DEVICE_REBUILD_WINDOW_MS / 1000) + " s already");
        return false;
      }
      deviceRebuildStamps.push(t);
      deviceRebuildBusy = true;
      Log.info("audio", "rebuilding AudioContext after " + why);
      try { rebuildCtx(); } finally { deviceRebuildBusy = false; }
      return true;
    }

    function onMediaDeviceChange() {
      scheduleOutputDeviceRebuild("devicechange");
    }

    function attachOutputDeviceListeners() {
      try {
        const md = typeof navigator !== "undefined" && navigator.mediaDevices;
        if (!md || typeof md.addEventListener !== "function") return;
        md.addEventListener("devicechange", onMediaDeviceChange);
      } catch (e) { /* absent in game-vm and some WebViews */ }
    }

    /** The tab is back: serve a devicechange / sampleRate request that arrived while hidden. */
    function servePendingDeviceRebuild() {
      if (deviceRebuildPending) requestOutputDeviceRebuild(deviceRebuildPending);
    }

    function init() {
      // init is only ever called from a user gesture
      if (h.ctx()) {
        resumeIfNeeded(true);
        h.attachLayers();
        Log.info("audio", "GameAudio.init state=" + (h.ctx() && h.ctx().state));
        return;
      }
      if (!createCtx()) return;
      Log.info("audio", "GameAudio.init state=" + (h.ctx() && h.ctx().state));
      h.restartEngine();   // a rebuild whose createCtx failed (#8567 m1)

      if (!listenersAttached) {
        listenersAttached = true;
        // iOS suspends the context on lock/app-switch and never resumes it
        // by itself; recover on the next gesture or on returning to the tab.
        window.addEventListener("touchend", resumeIfNeeded, true);
        window.addEventListener("pointerdown", resumeIfNeeded, true);
        window.addEventListener("keydown", resumeIfNeeded, true);
        document.addEventListener("visibilitychange", h.onVisibility);
        attachOutputDeviceListeners();
      }
    }

    // ONLY AN ACTIVATION-TRIGGERING EVENT IS A GESTURE (HTML: keydown other than
    // Escape, mousedown / a mouse's pointerdown, a non-mouse pointerup, touchend —
    // https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event).
    // A finger's pointerdown is not one: WebKit will not resume a context inside
    // it, so counting it armed lastFailedResume on a touch held past 700 ms and the
    // touchend that followed REBUILT a context it could simply have resumed. The
    // table is PlatformSession.isActivation (shared with radio-voice.js's prime).
    // `true` (init(), called from game.js's own activation handler) passes; an
    // untrusted (scripted) event never does.
    function isActivationGesture(e) {
      if (!e) return false;
      if (e === true) return true;
      if (e.isTrusted === false) return false;
      if (PlatformSession.isActivation(e)) return true;
      if (e.type === "pointerdown" && e.pointerType !== "mouse") {
        // An engine that granted activation anyway (#5248, #5029).
        try { return !!(navigator.userActivation && navigator.userActivation.isActive); } catch (_) { return false; }
      }
      return false;
    }

    /*
     * Resume the context if it isn't running. ctx.resume() is async and
     * slow on iOS, so never tear the context down on a timer — a context
     * that's about to start would be destroyed. Instead: if a PREVIOUS gesture
     * tried to resume and the context still isn't running by the time a
     * later gesture arrives, rebuild inside that gesture. A context created
     * outside a gesture stays suspended until a later gesture resumes it
     * (lazy-bundles.js audioGestureUnlock relies on that), so a rebuild outside
     * activation is not fatal, but it is wasted: a throw-away context and a
     * DEVICE_REBUILD_MAX slot.
     */
    function resumeIfNeeded(gestureEv) {
      const ctx = h.ctx();
      if (document.hidden || !h.enabled()) return;
      const isGesture = isActivationGesture(gestureEv);
      // The initial unlock listener is gone after first playback. A constructor
      // failure during rebuild leaves the permanent gesture listeners in charge.
      if (!ctx) {
        if (isGesture && !gestureEv.repeat) init();
        return;
      }
      if (isGesture) h.gestureSeen();
      if (isGesture && deviceRebuildPending) {
        if (performOutputDeviceRebuild("deferred-gesture")) return;
      }
      if (ctx.state === "running") {
        rebuildTries = 0;
        lastFailedResume = 0;
        return;
      }
      if (isGesture && lastFailedResume &&
          Date.now() - lastFailedResume > 700 && rebuildTries < 3) {
        rebuildTries++;
        lastFailedResume = 0;
        rebuildCtx();
        return;
      }
      // Repeated input must not move the start of a stalled resume forward.
      if (isGesture && !lastFailedResume) lastFailedResume = Date.now();
      const generation = ctxGen;
      const p = ctx.resume();
      if (p && p.then) {
        p.then(() => {
          if (generation !== ctxGen) return;   // A device switch replaced the graph during resume.
          // RESOLVED IS NOT RUNNING. WebKit resolves resume() on a context still
          // "interrupted" (a call, Siri, an alarm — webkit LayoutTests
          // audiocontext-state-interrupted.html; web-audio-api#2585): clearing
          // lastFailedResume here meant the next tap never reached rebuildCtx and
          // the game stayed silent until a reload.
          const ctx = h.ctx();
          if (!ctx || ctx.state !== "running") return;
          rebuildTries = 0;
          lastFailedResume = 0;
          Log.info("audio", "GameAudio.resume state=" + ctx.state);
        }).catch(resumeRejected("gesture"));
      }
    }

    function rebuildCtx() {
      // A FRESH CONTEXT SERVES ANY QUEUED DEVICE REQUEST (#11285): left armed, the
      // debounce timer tore this new context down, and a capped pending request
      // rebuilt again on the next gesture.
      deviceRebuildPending = "";
      if (deviceRebuildTimer) { clearTimeout(deviceRebuildTimer); deviceRebuildTimer = null; }
      const snap = h.beginRebuild();   // remembers music / engine, stops them; old nodes die with the context
      // A TRY/CATCH CANNOT SWALLOW A REJECTION, and close() returns a Promise.
      // The "already closed" this catch was written for is exactly the case the
      // spec makes REJECT (InvalidStateError), not throw — and index.html's
      // `unhandledrejection` handler paints a full-screen overlay over the race
      // on any rejection that reaches it. Worse, this is the one path where it is
      // LIKELY: rebuildCtx() is only ever reached after a resume already failed,
      // i.e. with the context in exactly the state close() refuses. Same shape as
      // the resume() sites, which chain .catch.
      try {
        const dying = h.ctx();
        if (dying) dying.onstatechange = null;
        const p = dying && dying.close();
        if (p && p.catch) p.catch((e) => { Log.debug("audio", "old context close rejected on rebuild:", e && e.message); });
      } catch (e) { /* already closed */ }
      h.dropGraph();   // detaches the ctx-bound layers, nulls the context and every node it owned
      // No new context: keep the race's intent so the next successful init() rebuilds the engine.
      if (!createCtx()) { h.rebuildFailed(snap); return; }
      h.restoreGraph(snap);
    }

    return {
      createCtx, initOffline, resumeRejected, init, isActivationGesture, resumeIfNeeded, rebuildCtx,
      servePendingDeviceRebuild,
      ctxGen: () => ctxGen,
    };
  }

  return { create };
})();
Object.freeze(GameAudioCtx);
