/* Apex 26 — ThermalDrift: a pure, clock-free helper for a phone that throttles
   over a long session (#2652). It never touches physics, the renderer or storage.

   drift(): a slow-drift detector. The governor reacts to frame MISSES; a phone
   that is slowly heating gets there minutes later than its cost curve says.
   Samples are cut into WINDOW_MS windows by elapsed time, each window
   reduces to its p50, the first BASE_WINDOWS (after WARM_WINDOWS of settling)
   fix the baseline, and an EMA of later window p50s above baseline*(1+OVER)
   (and at least MIN_OVER_MS above it) says "due". It only SAYS due: the
   governor decides whether a rung may move and acks with stepped(), which
   re-baselines on the cheaper state and starts a cooldown. Vsync-bound p50 is
   flat at the refresh interval until the work no longer fits it, so this reads
   drift earlier than a miss streak but not before the frame budget is tight.
   drift(rr) also owns the first-resort response, the 45 cap on RenderRate `rr`
   (cap(), §gov-34), and its lift: after a step, an EMA the same margin BELOW
   the (hot) post-step baseline is "recovered" (the phone cooled), and a race
   start (reset()) ends the session; either returns a drift-set 45 to "auto"
   (#10535). A lift re-baselines and runs the cooldown, like a step; the step
   still counts toward MAX_STEPS, so heat/cool cycles are finite.
   The opt-in 45 / 30 fps render tier lives in js/perf/render-rate.js (RenderRate). */
const ThermalDrift = (() => {
  "use strict";

  const WINDOW_MS = 10000;
  const WARM_WINDOWS = 1;        // the first window is shader warm-up and the intro: not the baseline
  const BASE_WINDOWS = 6;        // the first minute after it
  const EMA_ALPHA = 0.15;        // ~6 windows: a minute, not a hitch
  const OVER = 0.12;             // 12 % slower than the baseline p50 ...
  const MIN_OVER_MS = 1.0;       // ... and by at least a millisecond (a 60 fps floor jitters by less)
  const COOL_WINDOWS = 6;        // one minute, counted on the same windows that rebuild the baseline
  const MAX_STEPS = 4;           // the ladder is finite; a session never needs more
  const MIN_WINDOW_FRAMES = 20;  // a window of a few frames (a menu stall) is no evidence

  function drift(rr) {
    let buf = [], ms = 0, win = 0, base = [], baseline = 0, ema = 0, cool = 0, steps = 0, due = false, recovered = false;
    /** Undo cap(): only a 45 the drift set, never the player's. */
    function lift() {
      const st = rr && rr.state();
      return !!st && st.drift && st.mode === "45" && rr.setMode("auto", "drift");
    }
    function lifted() { due = false; recovered = false; baseline = 0; base = []; ema = 0; cool = COOL_WINDOWS; win = 0; buf = []; ms = 0; }
    function p50(a) { a.sort((x, y) => x - y); return a[a.length >> 1]; }
    function closeWindow() {
      const ok = buf.length >= MIN_WINDOW_FRAMES;
      const m = ok ? p50(buf) : 0;
      buf = []; ms = 0; win++;
      if (!ok || win <= WARM_WINDOWS) return;
      // The cooldown minute IS the re-baseline. Waiting to decrement `cool` until
      // the new baseline existed added a second silent minute (measured ~140 s
      // from the step to the next due, against the documented one minute).
      if (cool > 0) cool--;
      if (!baseline) {
        base.push(m);
        if (base.length >= BASE_WINDOWS) { baseline = p50(base.slice()); ema = baseline; }
        return;
      }
      ema += (m - ema) * EMA_ALPHA;
      if (cool > 0) return;
      if (steps < MAX_STEPS && ema > baseline * (1 + OVER) && ema - baseline >= MIN_OVER_MS) due = true;
      else due = false;
      recovered = steps > 0 && ema < baseline * (1 - OVER) && baseline - ema >= MIN_OVER_MS;
      if (recovered && lift()) lifted();
    }
    return {
      /** Drawn-work cost plus elapsed active time; skipped frames supply 0 cost. */
      feed(frameMs, elapsedMs = frameMs) {
        if (!(elapsedMs > 0) || !Number.isFinite(elapsedMs)) return due;
        if (frameMs > 0 && Number.isFinite(frameMs)) buf.push(frameMs);
        ms += elapsedMs;
        if (ms >= WINDOW_MS) closeWindow();
        return due;
      },
      /** The governor moved a rung: measure the cheaper state afresh. The cooldown minute is those windows. */
      /** First resort on an undecided phone: cap the presented rate (Why: docs/GOVERNOR-RATIONALE.md §gov-34). */
      cap() {
        const st = rr && rr.state();
        return !!st && st.mobile && st.mode === "auto" && rr.setMode("45", "drift");
      },
      stepped() { steps++; due = false; recovered = false; baseline = 0; base = []; ema = 0; cool = COOL_WINDOWS; win = 0; buf = []; ms = 0; },
      /** A step undone on recovery: re-measure and cool as after a step. It keeps its rung of MAX_STEPS, which bounds heat/cool flapping. */
      lifted,
      recovered: () => recovered,
      /** The session restarted (new race): forget everything and lift a drift-set cap. */
      reset() { lift(); buf = []; ms = 0; win = 0; base = []; baseline = 0; ema = 0; cool = 0; steps = 0; due = false; recovered = false; },
      state() { return { baseline, ema, due, recovered, steps, windows: win, cooling: cool > 0 }; },
    };
  }

  return { drift, WINDOW_MS };
})();
