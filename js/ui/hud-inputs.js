/* Apex 26 — the opt-in INPUTS trace for GameHud (learning braking points).
   SETTINGS › DISPLAY › HUD › INPUTS (js/ui/hud-elements.js, shipped
   off), placed by MOVE & SIZE (js/ui/hud-layout.js "inputs").

   The last ~3 s of THROTTLE (green, solid), BRAKE (red, filled under its line)
   and STEERING (white, about a dashed centre line; up = right) as a small
   canvas trace, plus the current gear. A T / B / S legend sits at the right
   end of each trace, so the three never read by colour alone, and the canvas'
   aria-label says the same in words (refreshed about once a second).

   THE VALUES ARE THE ONES THE CAR WAS DRIVEN WITH: c.throttleDemand,
   c.brakeDemand and c.steerCommand, written by js/game.js after the input,
   assists and auto-throttle have been resolved (the same three
   js/race/driving-coach.js reads). Read only — nothing here touches driving.

   Sampled every frame into a fixed-step ring (STEP_S, so the trace scrolls at
   the same rate at 30 or 144 fps) and redrawn at the HUD tick (DRAW_MS). The
   canvas is sized like the minimap: CSS box x devicePixelRatio x the band
   zoom x MOVE & SIZE's --hl-s, re-measured only when that key changes.
   REDUCED MOTION (OS flag or APPEARANCE › MOTION: REDUCED): no scrolling
   trace — still bars, or the player's chosen live values.

   Pure core (tests/unit/hud-inputs.test.mjs): createTrace (Float32Array ring,
   allocation-free push/get), steerY, levelY. frame(G, player, dtMs) is the
   one js/ui/hud.js call, above the HUD throttle. */
const HudInputs = (function () {
  "use strict";

  const WINDOW_S = 3;
  const STEP_S = 1 / 30;
  const N = Math.round(WINDOW_S / STEP_S);   // 90 samples
  const DRAW_MS = 100;
  const LABEL_MS = 1000;

  /** A ring of n samples x 3 channels. get(ch, i): i = 0 is the OLDEST. */
  function createTrace(n) {
    const thr = new Float32Array(n), brk = new Float32Array(n), str = new Float32Array(n);
    const t = { n, head: 0, count: 0, thr, brk, str };
    t.push = function (a, b, s) {
      thr[t.head] = a; brk[t.head] = b; str[t.head] = s;
      t.head = (t.head + 1) % n;
      if (t.count < n) t.count++;
    };
    t.get = function (arr, i) {
      return arr[(t.head - t.count + i + n * 2) % n];
    };
    t.clear = function () { t.head = 0; t.count = 0; };
    return t;
  }
  const clamp01 = (v) => M4.clamp01(v);   // js/core/mat4.js, read at call time; NaN -> 0 (pinned in hud-inputs.test.mjs)
  /** Canvas y of a 0..1 pedal level in a box of height h (1 = top), with a pad. */
  const levelY = (v, h, pad) => h - pad - clamp01(v) * (h - 2 * pad);
  /** Canvas y of a -1..1 steer (+ = right, drawn UP) about the centre. */
  const steerY = (v, h, pad) => h / 2 - (v > 1 ? 1 : v < -1 ? -1 : v || 0) * (h / 2 - pad);

  const trace = createTrace(N);
  let acc = 0, drawT = 0, labelT = 0;
  let sampledPlayer = null, sampledGear = null, sampledLap = null;
  let review = null, reviewCanvas = null, reviewNote = null;

  const doc = typeof document !== "undefined" ? document : null;
  const win = typeof window !== "undefined" ? window : null;
  let root = null, cv = null, ctx2 = null, gearEl = null, lastGear = null;
  const mKey = [0, 0, 0, 0, 0, false];   // innerWidth, innerHeight, dpr, --hl-s, CSS zoom (HUD SIZE / fit cap) of the last measure
  let cssW = 128, cssH = 48, ratio = 1, zAge = 0, zSeen = 1, vw = 0, vh = 0, vDirty = true;
  let paintedFont = "", paintedMode = "";
  let still = null;
  function invalidateBitmap() { paintedFont = ""; still = null; }
  const _rmq = win && win.matchMedia ? win.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return typeof TitleFx !== "undefined" && TitleFx.mode ? TitleFx.mode() === "reduce" : !!_rmq?.matches || doc?.documentElement?.dataset.motion === "reduce"; }
  const isOn = () => typeof HudElements === "undefined" || HudElements.isOn("inputs");

  // One resize handler for the viewport cache (measure) and the open review sheet.
  const onResize = () => { vDirty = true; if (review && review.open) paintReview(); };
  function bind() {
    root = doc && doc.getElementById("hud-inputs");
    cv = doc && doc.getElementById("hud-inputs-cv");
    gearEl = doc && doc.getElementById("hud-inputs-gear");
    cv?.addEventListener?.("contextrestored", invalidateBitmap);
    if (win && win.addEventListener) { win.addEventListener("resize", onResize); win.addEventListener("orientationchange", onResize); }
    return !!root;
  }
  /** DPR-aware bitmap, like js/ui/hud.js drawMinimap: re-measured on a key change only. */
  function measure() {
    const dpr = (win && win.devicePixelRatio) || 1;
    const hl = parseFloat(root.style.getPropertyValue("--hl-s")) || 1;
    // window.innerWidth/Height and currentCSSZoom each flush layout; at the 10 Hz draw that was one forced
    // reflow per tick (HUD F-07). Viewport: re-read on resize/orientation only. Zoom (fit cap): within ~1 s.
    if (vDirty || ++zAge >= 10) {
      vDirty = false; zAge = 0;
      vw = win ? win.innerWidth : 0; vh = win ? win.innerHeight : 0; zSeen = cv.currentCSSZoom || 1;
    }
    const iw = vw, ih = vh, z = zSeen;
    // The unplaced touch chart uses a smaller CSS box than a placed or desktop chart.
    const small = !Dom.isDesktop(doc) && !root.hasAttribute?.("data-hl-user");
    if (small === mKey[5] && iw === mKey[0] && ih === mKey[1] && dpr === mKey[2] && hl === mKey[3] && z === mKey[4]) return;
    mKey[0] = iw; mKey[1] = ih; mKey[2] = dpr; mKey[3] = hl; mKey[4] = z; mKey[5] = small;
    still = null;
    cssW = cv.clientWidth || 128; cssH = cv.clientHeight || 48;
    ratio = Math.max(1, Math.min(4, z * dpr * hl));
    const W = Math.round(cssW * ratio), H = Math.round(cssH * ratio);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; paintedFont = ""; }
  }

  // Throttle / brake read CvdPalette at paint time, so a COLOUR VISION change
  // reaches the next frame (#1595); steering stays white in every mode.
  const C_STR = "#ffffff", C_MID = "rgba(255,255,255,0.28)";
  const ink = (key) => (typeof CvdPalette !== "undefined" ? CvdPalette.hex(key) : "") || C_STR;
  function channelColor(channel, fallback) {
    return (typeof HudLayout !== "undefined" && HudLayout.colors?.value("inputs-" + channel)) || fallback;
  }
  const modeOf = () => doc.body?.dataset?.hudPanelLayout?.match(/(?:^|\s)inputs-(bars|values)(?=\s|$)/)?.[1] || "trace";
  function draw(c, mode = modeOf()) {
    const throttleColor = channelColor("throttle", ink("thr"));
    const brakeColor = channelColor("brake", ink("brk"));
    const steeringColor = channelColor("steering", C_STR);
    const w = cssW, h = cssH, pad = 2, lx = w - 9;   // the legend's column at the right
    const n = trace.count;
    const thrNow = n ? trace.get(trace.thr, n - 1) : 0, brkNow = n ? trace.get(trace.brk, n - 1) : 0, strNow = n ? trace.get(trace.str, n - 1) : 0;
    const bars = mode === "bars" || (mode === "trace" && reduced());
    // A scrolling trace depends on its whole history. Static formats only use the newest sample.
    if (bars || mode === "values") {
      if (still && paintedMode === mode && still.thrNow === thrNow && still.brkNow === brkNow &&
          still.strNow === strNow && still.throttleColor === throttleColor && still.brakeColor === brakeColor &&
          still.steeringColor === steeringColor) return;
      still = { thrNow, brkNow, strNow, throttleColor, brakeColor, steeringColor };
    } else still = null;
    paintedMode = mode;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, w, h);
    // Assigning ctx.font resolves the canvas's computed style: a forced style/layout pass per 10 Hz draw
    // (HUD F-07). Set it only when changing format or after a bitmap resize.
    const font = mode === "values" ? "bold 10px sans-serif" : "bold 8px sans-serif";
    if (font !== paintedFont) { c.font = font; c.textBaseline = "middle"; paintedFont = font; }
    if (mode === "values") {
      const steer = pct(Math.abs(strNow));
      const arrow = steer === 0 ? "" : strNow < 0 ? "← " : "→ ";
      const maxWidth = w - 2 * pad;
      c.fillStyle = throttleColor; c.fillText("T " + pct(thrNow) + "%", pad, h / 6, maxWidth);
      c.fillStyle = brakeColor; c.fillText("B " + pct(brkNow) + "%", pad, h / 2, maxWidth);
      c.fillStyle = steeringColor; c.fillText("S " + arrow + steer + "%", pad, h * 5 / 6, maxWidth);
      return;
    }
    // centre line (steer zero)
    c.strokeStyle = C_MID; c.lineWidth = 1; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(0, h / 2); c.lineTo(lx - 2, h / 2); c.stroke(); c.setLineDash([]);
    if (bars) {
      // Still bars: throttle and brake from the bottom, steer from the centre line.
      const bw = (lx - 8) / 3;
      c.fillStyle = throttleColor; c.fillRect(2, levelY(thrNow, h, pad), bw - 2, h - pad - levelY(thrNow, h, pad));
      c.fillStyle = brakeColor; c.fillRect(2 + bw, levelY(brkNow, h, pad), bw - 2, h - pad - levelY(brkNow, h, pad));
      const sy = steerY(strNow, h, pad);
      c.fillStyle = steeringColor; c.fillRect(2 + 2 * bw, Math.min(sy, h / 2), bw - 2, Math.max(1, Math.abs(sy - h / 2)));
    } else if (n > 1) {
      const dx = (lx - 2) / (trace.n - 1), x0 = (lx - 2) - (n - 1) * dx;
      // BRAKE: a translucent fill under the line, then the line.
      c.fillStyle = brakeColor; c.globalAlpha = 0.25;
      c.beginPath(); c.moveTo(x0, h - pad);
      for (let i = 0; i < n; i++) c.lineTo(x0 + i * dx, levelY(trace.get(trace.brk, i), h, pad));
      c.lineTo(x0 + (n - 1) * dx, h - pad); c.closePath(); c.fill(); c.globalAlpha = 1;
      line(c, trace.brk, n, x0, dx, h, pad, brakeColor, false);
      line(c, trace.thr, n, x0, dx, h, pad, throttleColor, false);
      line(c, trace.str, n, x0, dx, h, pad, steeringColor, true);
    }
    // LEGEND: fixed rows at the right — endpoint-following clamped T/B/S onto
    // the same pixel when pedals were released and steering was centred.
    const legendY0 = Math.max(6, Math.min(h - 18, 8));
    const legendGap = Math.min(12, Math.max(8, Math.floor((h - legendY0 - 6) / 2)));
    c.fillStyle = throttleColor; c.fillText("T", lx, legendY0);
    c.fillStyle = brakeColor; c.fillText("B", lx, legendY0 + legendGap);
    c.fillStyle = steeringColor; c.fillText("S", lx, legendY0 + 2 * legendGap);
  }
  function line(c, arr, n, x0, dx, h, pad, col, steer) {
    c.strokeStyle = col; c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const v = trace.get(arr, i);
      const y = steer ? steerY(v, h, pad) : levelY(v, h, pad);
      if (i) c.lineTo(x0 + i * dx, y); else c.moveTo(x0, y);
    }
    c.stroke();
  }
  const pct = (v) => Math.round(clamp01(v) * 100);

  /** Detached, bounded copy: consumers cannot mutate the live ring or car. */
  function snapshot() {
    const samples = [];
    if (isOn()) for (let i = 0; i < trace.count; i++) samples.push({
      seconds: (i - trace.count + 1) * STEP_S,
      throttle: trace.get(trace.thr, i), brake: trace.get(trace.brk, i), steering: trace.get(trace.str, i),
    });
    return { stepS: STEP_S, durationS: Math.max(0, samples.length - 1) * STEP_S,
      gear: samples.length ? sampledGear : null, lap: samples.length ? sampledLap : null, samples };
  }
  function paintReview() {
    if (!reviewCanvas) return;
    const data = snapshot(), samples = data.samples, c = reviewCanvas.getContext("2d");
    reviewCanvas.hidden = !samples.length;
    reviewNote.textContent = samples.length
      ? I18n.t("hud.inputs.review", { dur: data.durationS.toFixed(2), lap: data.lap, gear: data.gear > 0 ? data.gear : "N" },
        "Last continuous {dur} s · lap {lap} · gear {gear}. T: throttle · B: brake · S: steering (+ right). Reading does not resume or change driving.")
      : I18n.t("hud.inputs.reviewEmpty", null, "No continuous input samples. Enable INPUTS in Settings → Display → HUD and drive in Standard view, then pause to review.");
    if (!c || !samples.length) return;
    const w = reviewCanvas.clientWidth || 640, h = 180;
    const zoom = reviewCanvas.currentCSSZoom || 1;
    const dpr = Math.min(3, Math.max(1, zoom * (win && win.devicePixelRatio || 1)));
    reviewCanvas.width = Math.round(w * dpr); reviewCanvas.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const left = 36, right = w - 52, top = 28, bottom = h - 28;
    c.clearRect(0, 0, w, h); c.fillStyle = "#10131b"; c.fillRect(0, 0, w, h);
    c.font = "16px sans-serif"; c.textBaseline = "middle";
    const y = (v, channel) => channel === "steering" ? (top + bottom) / 2 - Math.max(-1, Math.min(1,v)) * (bottom-top)/2 : bottom - clamp01(v) * (bottom-top);
    for (const [channel,label,color,legendY] of [["throttle","T",ink("thr"),top],["brake","B",ink("brk"),top+24],["steering","S",C_STR,top+48]]) {
      c.strokeStyle = channelColor(channel, color); c.lineWidth = 2; c.beginPath();
      samples.forEach((sample,i) => { const x = right + sample.seconds / WINDOW_S * (right-left), py = y(sample[channel],channel); if(i)c.lineTo(x,py);else c.moveTo(x,py); }); c.stroke();
      c.fillStyle = c.strokeStyle; c.fillText(label,right+12,legendY);
    }
    c.fillStyle = "#f1f3fa";
    for (const seconds of [-3,-2,-1,0]) c.fillText(seconds + " s", right + seconds/WINDOW_S*(right-left)-12,h-10);
    reviewCanvas.setAttribute("aria-label", reviewNote.textContent);
  }
  function mountReview() {
    if (review || !doc || !doc.querySelector) return !!review;
    // A RACE TOOLS tile beside REWIND & RETRY (css/experience.css), the sheet body when there is no tray
    const tray = doc.querySelector("#pausemenu #pm-quick-doors"), host = tray || doc.querySelector("#pausemenu .sheet-body");
    if (!host) return false;
    review = doc.createElement("details"); review.className = "input-review";
    const summary = doc.createElement("summary"); if (!tray) summary.className = "adv-more-btn"; summary.textContent = I18n.t("hud.inputs.reviewTitle", null, "REVIEW INPUTS");
    reviewNote = doc.createElement("p"); reviewNote.className = "adv-help";
    reviewCanvas = doc.createElement("canvas"); reviewCanvas.width = 640; reviewCanvas.height = 180; reviewCanvas.className = "input-review-canvas";
    reviewCanvas.setAttribute("role","img");
    review.append(summary,reviewNote,reviewCanvas);
    review.addEventListener("toggle", () => { if (review.open) paintReview(); });
    if (win && win.addEventListener) win.addEventListener("resize", onResize);   // one shared reference: the DOM dedupes it with bind()'s
    const quit = doc.getElementById("pm-quit"); host.insertBefore(review,quit && quit.parentElement === host ? quit : null);
    paintReview(); return true;
  }
  let reviewResetPending = false;
  function flushReviewReset() {
    if (!reviewResetPending || doc && (doc.hidden || doc.visibilityState === "hidden")) return;
    reviewResetPending = false;
    if (review) { review.open = false; paintReview(); }
  }
  // REVIEW INPUTS belongs to the pause sheet, independently of HUD visibility.
  // A background document defers its repaint until visible, even when paused.
  if (doc && doc.addEventListener) doc.addEventListener("visibilitychange", flushReviewReset);
  // Arrange can change the format while solo pause stops the HUD frames.
  if (doc?.body && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (!ctx2 || root?.hidden || doc.hidden || doc.visibilityState === "hidden") return;
      const mode = modeOf();
      if (mode !== paintedMode) { measure(); draw(ctx2, mode); }
    }).observe(doc.body, { attributeFilter: ["data-hud-panel-layout"] });
  }
  function reset(paint = true) {
    const changed = trace.count || acc || drawT || labelT || sampledPlayer !== null
      || sampledGear !== null || sampledLap !== null || lastGear !== null || review && review.open;
    if (paint && root && !root.hidden) root.hidden = true;
    if (!changed) return;
    trace.clear(); acc = drawT = labelT = 0;
    sampledPlayer = null; sampledGear = sampledLap = lastGear = null;
    if (review) { reviewResetPending = true; flushReviewReset(); }
  }

  /** Every frame: sample independently of paint; hidden callers supply live mode suppression without DOM classes. */
  function frame(G, player, dtMs, paint = true, suppressed = null) {
    if (!doc) return;
    if (!root && !bind()) return;
    flushReviewReset();
    // A resumed race closes the fold; the next explicit review gets a fresh
    // snapshot, while an open pause menu keeps its still chart unchanged.
    if (review && review.open && !doc.hidden && doc.visibilityState !== "hidden") {
      const pause = doc.getElementById("pausemenu");
      if (pause && pause.hidden) review.open = false;
    }
    if (!player) { reset(paint); return; }
    const b = doc.body;
    if (!isOn() || (suppressed !== null ? suppressed : b && (b.classList.contains("hud-prof-minimal") || b.classList.contains("hud-bcam") || b.classList.contains("bc-on")))) {
      reset(paint); return;
    }
    if (sampledPlayer !== player) { reset(paint); sampledPlayer = player; }
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs / 1000 : 1 / 60;
    acc += dt;
    if (acc > WINDOW_S) { trace.clear(); acc = STEP_S; }   // a pause or a hitch: start a fresh window
    const thr = clamp01(player.throttleDemand || 0), brk = clamp01(player.brakeDemand || 0), str = player.steerCommand || 0;
    sampledGear = player.gear || 0; sampledLap = player.lap || 1;
    while (acc >= STEP_S) { trace.push(thr, brk, str); acc -= STEP_S; }
    if (!paint) { drawT = labelT = 0; mKey.fill(0); return; }
    drawT -= dtMs > 0 ? dtMs : 16.7;
    if (drawT > 0) return;
    drawT = DRAW_MS;
    // A 2D context can be temporarily unavailable. Retry on the paint clock while sampling continues.
    if (!ctx2) ctx2 = cv?.getContext?.("2d");
    if (!ctx2) { if (!root.hidden) root.hidden = true; return; }
    if (root.hidden) root.hidden = false;
    measure();
    draw(ctx2);
    const gear = player.gear || 0;
    if (gear !== lastGear) { lastGear = gear; if (gearEl) gearEl.textContent = gear > 0 ? String(gear) : "N"; }
    labelT -= DRAW_MS;
    if (labelT <= 0) {
      labelT = LABEL_MS;
      // Static keys so the catalog extractor sees them (#8334 row 7).
      const dir = str > 0.02 ? I18n.t("hud.inputs.right", null, "right")
        : str < -0.02 ? I18n.t("hud.inputs.left", null, "left") : I18n.t("hud.inputs.centre", null, "centre");
      const label = I18n.t("hud.inputs.label", {
        thr: pct(thr), brk: pct(brk), steer: Math.round(Math.abs(str) * 100),
        dir,
        gear: gear > 0 ? gear : I18n.t("hud.inputs.neutral", null, "neutral"),
      }, "Inputs: throttle {thr}%, brake {brk}%, steering {steer}% {dir}, gear {gear}");
      if (cv.getAttribute?.("aria-label") !== label) cv.setAttribute("aria-label", label);
    }
  }

  // Solo pause stops HUD frames, but preference changes still arrive. Clear on
  // disable immediately so OFF → ON during pause cannot resurrect old samples.
  const store = typeof GameStore !== "undefined" && GameStore.store;
  if (store && store.subscribe) store.subscribe((change) => {
    if (change && (change.clear || change.key === "hudElements" ||
      Array.isArray(change.keys) && change.keys.includes("hudElements")) && !isOn()) reset();
  });

  // Race idle cursor (#14958): hide the arrow after 2.5 s still, restore on move, pause or a dialog.
  const IDLE_MS = 2500;
  let idleTimer = 0;
  const later = (fn, ms) => (win && typeof win.setTimeout === "function" ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const sooner = (id) => { if (!id) return; if (win && typeof win.clearTimeout === "function") win.clearTimeout(id); else clearTimeout(id); };
  function finePointer() {
    return Dom.isDesktop(doc);
  }
  function racing() {
    return !!(doc && doc.body && doc.body.classList && doc.body.classList.contains("in-race"));
  }
  function overlayOpen() {
    if (!doc) return true;
    const pause = doc.getElementById && doc.getElementById("pausemenu");
    if (pause && pause.hidden === false) return true;
    try { if (globalThis.UiLayers && UiLayers.anyOpen && UiLayers.anyOpen()) return true; } catch (_) { /* layers optional in VM */ }
    return false;
  }
  function showRaceCursor() {
    sooner(idleTimer); idleTimer = 0;
    if (doc && doc.body && doc.body.removeAttribute) doc.body.removeAttribute("data-cursor-idle");
  }
  function hideRaceCursor() {
    idleTimer = 0;
    if (!finePointer() || !racing() || overlayOpen()) { showRaceCursor(); return; }
    if (doc.body.setAttribute) doc.body.setAttribute("data-cursor-idle", "");
  }
  function bumpRaceCursor() {
    showRaceCursor();
    if (!finePointer() || !racing() || overlayOpen()) return;
    idleTimer = later(hideRaceCursor, IDLE_MS);
  }
  if (doc && doc.body && doc.body.classList && typeof doc.body.classList.add === "function"
      && win && typeof win.addEventListener === "function") {
    win.addEventListener("pointermove", bumpRaceCursor);
    if (typeof MutationObserver === "function") {
      const watch = new MutationObserver(() => {
        if (!racing() || overlayOpen()) showRaceCursor();
        else bumpRaceCursor();
      });
      watch.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
      const pause = doc.getElementById && doc.getElementById("pausemenu");
      if (pause) watch.observe(pause, { attributes: true, attributeFilter: ["hidden"] });
      // Race entry adds in-race while the plate is still up (UiLayers gated),
      // then lowers it by hidden alone. Watch every layer id the owner lists
      // so a keyboard-only driver still arms the idle timer after lights-out
      // (#14958) without naming a container this file does not own.
      const layerIds = (globalThis.UiLayers && UiLayers.LAYER_IDS) || [];
      for (const id of layerIds) {
        if (id === "pausemenu") continue;
        const el = doc.getElementById && doc.getElementById(id);
        if (el) watch.observe(el, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    if (racing() && !overlayOpen()) bumpRaceCursor();
  }

  // LAZY_RACE_SESSION (#5682 pays the eager budget): game.js's eval-time mountReview runs before this file loads.
  mountReview();
  return Object.freeze({ N, STEP_S, WINDOW_S, IDLE_MS, createTrace, levelY, steerY, frame, trace, snapshot, reset, mountReview, bumpRaceCursor, showRaceCursor });
})();
