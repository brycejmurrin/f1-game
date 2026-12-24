/* Apex 26 — RenderRate: draw every second requestAnimationFrame when a PHONE's display
   delivers rAF at 100 Hz or more. Safari renders web content at 60 Hz by default and
   120 Hz is opt-in (Settings > Safari > Advanced > Feature Flags > "Prefer Pages Rendering
   Updates near 60fps", heise 2026-02-12; WebKit bug 173434), but a player who turns that
   flag off, or a future WebKit default, would double GPU work and heat with no governor
   rung to refuse it: PerfGov scales resolution and sheds features, it never skips frames.
   Physics is untouched (tickBody steps fixed 1/60 s chunks on its own accumulator, so
   handling is identical at any refresh rate); only render() and the HUD pass are skipped,
   and the skipped frame's dt and ms are carried into the next drawn one so the camera
   damping and HUD smoothing see the real elapsed time.
   Desktop follows display refresh by default. An optional desktop race target caps draws at 60 or 120 FPS. An immersive XR
   session (its own rAF, its own rate) is never gated. apex26.renderRate = "off" never
   skips, "half" forces it on any device (the test and A/B handle), unset/"auto" = phones.
   "45" / "30" are the opt-in render-rate TIER (#2652): while racing, draw 3-of-4 or every 2nd
   frame by earning rate/second credits against the wall clock, so a 120 Hz display lands on
   the same rate; a race's first WARM_FRAMES frames always draw (handoff card, first presents),
   counted in every mode: a tier entered mid-race (ThermalDrift's cap) skips at once (#14632).
   The cadence is read off the rAF interval, which skipping does not change, so a 30 Hz
   Low Power Mode device or a 60 Hz display never trips it. Enter: the interval EMA stays
   under ENTER_MS for ENTER_FRAMES in a row; leave: it climbs over LEAVE_MS.
   Must load before js/game.js. Evidence and rationale: issue #2652 (perf research 2026-10-17). */
const RenderRate = (function () {
  "use strict";

  const KEY = "apex26.renderRate";
  const ENTER_MS = 10.5;     // a 100 Hz+ display: 120 Hz is 8.3 ms, 90 Hz 11.1 ms (not gated)
  const LEAVE_MS = 13.5;     // between 75 Hz and 60 Hz
  const ENTER_FRAMES = 90;   // a second and a half of sustained fast cadence
  const EMA_A = 0.1;
  const MAX_SANE_MS = 100;   // a tab resume or stall is not a cadence sample

  const MODES = ["auto", "off", "half", "45", "30"];
  const WARM_FRAMES = 90;    // race-entry frames the tier never skips
  const MAX_GAP_S = 1 / 20;  // render()'s own dt clamp: one drawn frame never carries more
  const SETTINGS_HZ = 20;    // paused SETTINGS sheet cadence (#5049)
  let mode = "auto";         // one of MODES
  let drift = false;         // `mode` is ThermalDrift's cap (§gov-34), which it may lift; the player's never
  let desktopTarget = "display", targetBudgetMs = 0;
  let credit = 0, live = 0;  // tier: banked draw credit; this race's frames so far, in any mode
  let mobile = false;
  let ema = 16.7;
  // The menus' vsync interval (GOVERNOR-RATIONALE §gov-43).
  const VSYNC_MIN_MS = 4, VSYNC_CREEP = 0.0005;
  let vsyncMs = 16.7;
  let skipMs = 0;            // the bare vsync: the rAF interval after a SKIPPED rAF (0 = none seen)
  let fast = 0;
  let half = false;          // auto-mode: the display is fast enough to halve
  let phase = 0;
  let accDt = 0, accMs = 0;  // skipped frames' time, paid into the next drawn frame
  let outDt = 0, outMs = 0;
  let skipped = 0, drawn = 0;
  let sCredit = 1;           // settle(): banked SETTINGS_HZ draw credit
  // The last gate() verdict. PerfGov.tick() is handed the rAF interval that ENDS at
  // this tick, i.e. the one that began at the PREVIOUS rAF: only when that rAF drew
  // does the interval measure a frame's cost. After a skipped rAF it is just the
  // display's vsync (8.3 ms at 120 Hz), and judging those dragged the governor's
  // derived floor down to the fast cadence (js/perf/governor.js tick(), `drawn`).
  let last = true;

  function init(opts) {
    mobile = !!(opts && opts.isMobile);
    let v = "";
    try { v = localStorage.getItem(KEY) || ""; } catch (_) { /* no storage: auto */ }
    mode = MODES.indexOf(v) >= 0 ? v : "auto"; drift = false;
    desktopTarget = "display"; targetBudgetMs = 0;
    if (!mobile) {
      try { setDesktopTarget(localStorage.getItem("apex26.desktopFpsTarget")); } catch (_) { /* use display refresh */ }
    }
    credit = 0; live = 0; sCredit = 1; vsyncMs = 16.7; skipMs = 0;
    ema = 16.7; fast = 0; half = false; phase = 0; accDt = 0; accMs = 0; skipped = 0; drawn = 0; last = true;
  }

  function setDesktopTarget(value) {
    if (mobile || !["display", "60", "120"].includes(value)) return false;
    desktopTarget = value; credit = 0; live = 0; targetBudgetMs = 0;
    return true;
  }

  const desktopRate = () => !mobile && mode === "auto" && desktopTarget !== "display" ? Number(desktopTarget) : 0;
  const tierRate = () => mode === "45" ? 45 : mode === "30" ? 30 : desktopRate();

  /** Set the mode at run time (the __apex.renderRate hook). Persisting is the caller's.
      `src` "drift" marks ThermalDrift's cap; any other caller is the player. */
  function setMode(v, src) {
    if (MODES.indexOf(v) < 0) return false;
    drift = src === "drift";
    mode = v; targetBudgetMs = 0; credit = 0; phase = 0; accDt = 0; accMs = 0;
    return true;
  }

  function active() {
    return tierRate() > 0 || mode === "half" || (mode === "auto" && mobile && half);
  }

  /** One rAF interval in ms (call every tick, drawn or not). */
  function observe(ms) {
    if (!(ms > 0) || ms > MAX_SANE_MS) return;
    ema += (ms - ema) * EMA_A;
    if (!half) {
      if (ema < ENTER_MS) { if (++fast >= ENTER_FRAMES) half = true; } else fast = 0;
    } else if (ema > LEAVE_MS) {
      half = false; fast = 0;
    }
  }

  // One unconditional draw path for ordinary cadence and active paused previews.
  function draw(dt, ms) {
    outDt = dt + accDt; outMs = ms + accMs; accDt = 0; accMs = 0; phase = 0; drawn++;
    return true;
  }
  /** A live preview must draw now: flush skipped time and mark this rAF as drawn. */
  function force(dt, ms) { targetBudgetMs = 0; sCredit = 1; return (last = draw(dt, ms)); }

  function resetSettle() { sCredit = 1; accDt = 0; accMs = 0; }

  /** Draw the frozen race behind SETTINGS at 20 Hz, preserving fractional credit and elapsed sky time.
   *  The first frame draws immediately. A tab resume starts a new window with at most one sky step. */
  function settle(dt, ms, presenting) {
    targetBudgetMs = 0;
    if (!(ms > 0) || ms > MAX_SANE_MS) {
      resetSettle();
      return (last = draw(dt > 0 ? Math.min(dt, MAX_GAP_S) : 0, 16.7));
    }
    if (presenting || mode === "off") return force(Math.min(dt, MAX_GAP_S), ms);
    if (sCredit === 1) { sCredit = 0; return (last = draw(dt, ms)); }
    sCredit += ms / 1000 * SETTINGS_HZ;
    if (sCredit < 1 - 1e-6) { accDt += dt; accMs += ms; skipped++; return (last = false); }
    sCredit = Math.max(0, sCredit - Math.floor(sCredit + 1e-6));
    return (last = draw(dt, ms));
  }

  /** True when this rAF should draw. After a true, dt() / ms() hold the time to render
   *  and update the HUD with (this frame's plus any skipped frame's). `presenting` is
   *  XrBoot.comfort(): an immersive session is never gated. */
  function gate(dt, ms, presenting, racing) { sCredit = 1; return (last = gateOnce(dt, ms, presenting, racing)); }
  function gateOnce(dt, ms, presenting, racing) {
    // Same window as observe(): a backwards stamp or a tab-resume gap is not a
    // frame. Banking it paid the whole gap into the HUD. dt is the caller's
    // already-clamped step (game.js caps it at 1/4 s, then render clamps again:
    // 100 ms in the garage, 50 ms on the world). Sane frames fall through.
    const desktop = !presenting && racing ? desktopRate() : 0;
    if (!racing) live = credit = 0;
    if (!racing && !presenting && ms > 0 && ms <= MAX_SANE_MS && Math.abs(ms - ema) < ema * 0.2)   // a steady cadence, not a catch-up burst
      { const c = Math.max(VSYNC_MIN_MS, ms, ema); vsyncMs = c < vsyncMs ? c : vsyncMs + (c - vsyncMs) * VSYNC_CREEP; }
    targetBudgetMs = desktop ? 1000 / desktop : 0;
    // A gated phone (half, or a 45/30 tier) draws at a cadence slower than its vsync: judge a drawn
    // frame against that cadence, not the bare vsync the cheap frames pulled the floor to (#7402).
    if (!last && ms > 0 && ms <= MAX_SANE_MS) skipMs = skipMs ? skipMs + (ms - skipMs) * EMA_A : ms;
    if (!desktop && racing && !presenting && active()) {
      const tier = tierRate();
      targetBudgetMs = tier ? 1000 / tier : 2 * (skipMs || vsyncMs);
    }
    if (!(ms > 0) || ms > MAX_SANE_MS) {
      accDt = 0; accMs = 0; credit = 0;
      const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
      return draw(step, 16.7);
    }
    const rate = tierRate();
    let due = racing && live++ < (desktop ? 1 : WARM_FRAMES);
    if (rate && racing && !presenting) {
      accDt += dt; accMs += ms;
      if (!due) { credit = Math.min(2, credit + dt * rate); due = credit >= 1 - 1e-6; if (due) credit -= 1; }
      if (due) { outDt = Math.min(accDt, MAX_GAP_S); outMs = accMs; accDt = 0; accMs = 0; drawn++; return true; }
      skipped++; return false;
    }
    if (presenting || !active() || rate) {
      return draw(dt, ms);
    }
    accDt += dt; accMs += ms;
    if ((++phase & 1) === 1) { skipped++; return false; }
    outDt = accDt; outMs = accMs; accDt = 0; accMs = 0; drawn++;
    return true;
  }

  return {
    init, observe, gate, force, settle, resetSettle, setMode, setDesktopTarget,
    desktopTarget: () => desktopTarget, targetBudgetMs: () => targetBudgetMs, displayMs: () => vsyncMs,
    dt: () => outDt,
    drew: () => last,
    drawCount: () => drawn,
    ms: () => outMs,
    active,
    state: () => ({ mode, drift, tier: tierRate() || 60, mobile, half, active: active(), emaMs: +ema.toFixed(2), skipped, drawn }),
  };
})();

Object.freeze(RenderRate);
