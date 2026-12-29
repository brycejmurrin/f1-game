/* VisualShiftCues — screen-edge pulses when device haptics are absent (iPhone) or opted in. */
"use strict";

const VisualShiftCues = (function () {
  const STORE_KEY = "visualShiftCues";
  const UPSHIFT_MS = 80;
  const CUE_MS = { kerb: 90, lockup: 90, wall: 100 };

  const SIDES = ["left", "right", "top", "bottom"];
  const REDUCE_MQ = "(prefers-reduced-motion: reduce)";

  function motionReduced() {
    if (typeof TitleFx !== "undefined" && typeof TitleFx.mode === "function") return TitleFx.mode() === "reduce";
    const m = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    if (m && m.matches) return true;
    const root = typeof document !== "undefined" ? document.documentElement : null;
    return !!(root && root.dataset.motion === "reduce");
  }

  /** @param {boolean} hapticsSupported */
  function defaultEnabled(hapticsSupported) {
    return !hapticsSupported;
  }

  /** @param {boolean|undefined} stored @param {boolean} hapticsSupported */
  function resolveEnabled(stored, hapticsSupported) {
    if (stored === true || stored === false) return stored;
    return defaultEnabled(hapticsSupported);
  }

  /** @param {string|undefined} channel */
  function cueFromRumble(channel) {
    if (channel === "kerb") return "kerb";
    if (channel === "brake") return "lockup";
    if (channel === "handles") return "wall";
    return null;
  }

  let root = null;
  let edges = null;
  let mql = null;
  let reduced = false;
  let shiftPointOn = false;
  let painted = {};   // last painted cue per edge: an unchanged frame writes nothing (#13899)
  const until = { upshiftL: 0, upshiftR: 0, kerb: 0, lockup: 0, wall: 0 };

  function hapticsOk() {
    return typeof Input !== "undefined" && typeof Input.hapticsSupported === "function" && Input.hapticsSupported(true);
  }

  function storeApi() {
    return (typeof GameStore !== "undefined" && GameStore.store) ? GameStore.store : null;
  }

  function storedRaw() {
    const s = storeApi();
    if (!s) return undefined;
    return s.getStored ? s.getStored(STORE_KEY) : s.get(STORE_KEY, undefined);
  }

  function enabled() {
    return resolveEnabled(storedRaw(), hapticsOk());
  }

  function setEnabled(on) {
    const s = storeApi();
    if (s) s.set(STORE_KEY, !!on);
  }

  function ensureDom() {
    if (root || typeof document === "undefined") return;
    root = document.createElement("div");
    root.id = "visual-shift-cues";
    root.setAttribute("aria-hidden", "true");
    edges = {};
    for (const n of SIDES) {
      const e = document.createElement("i");
      e.className = `vsc-edge vsc-${n}`;
      root.appendChild(e);
      edges[n] = e;
    }
    document.body.appendChild(root);
    if (typeof window !== "undefined" && window.matchMedia) {
      mql = window.matchMedia(REDUCE_MQ);
      const onMq = () => syncReduced();
      if (typeof mql.addEventListener === "function") mql.addEventListener("change", onMq);
      else if (typeof mql.addListener === "function") mql.addListener(onMq);
    }
    syncReduced();
  }

  function syncReduced() {
    const r = motionReduced();
    if (r === reduced) return;
    reduced = r;
    painted = {};
    if (root) root.classList.toggle("vsc-reduced", reduced);
  }

  function nowMs() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  function stampCue(kind, ms) {
    const dur = ms > 0 ? ms : (CUE_MS[kind] || 80);
    const end = nowMs() + dur;
    if (kind === "upshift") {
      until.upshiftL = Math.max(until.upshiftL, end);
      until.upshiftR = Math.max(until.upshiftR, end);
    } else if (kind === "kerb") until.kerb = Math.max(until.kerb, end);
    else if (kind === "lockup") until.lockup = Math.max(until.lockup, end);
    else if (kind === "wall") until.wall = Math.max(until.wall, end);
    paintEdges(nowMs());
  }

  function setEdgeCue(el, cue, live, pulse) {
    if (!el) return;
    el.classList.toggle("vsc-on", live);
    el.classList.toggle("vsc-pulse", live && pulse);
    el.classList.toggle("vsc-static", live && !pulse);
    if (live && cue) el.dataset.cue = cue;
    else delete el.dataset.cue;
  }

  function edgeCue(side, now) {
    if (side === "left" && until.upshiftL > now) return "upshift";
    if (side === "right" && until.upshiftR > now) return "upshift";
    if (side === "bottom" && until.kerb > now) return "kerb";
    if (side === "top" && shiftPointOn) return "shift";
    if (until.lockup > now) return "lockup";
    if (until.wall > now) return "wall";
    return null;
  }

  function paintEdges(now, on = enabled()) {
    if (!root || !edges) return;
    syncReduced();
    const pulse = !reduced;
    for (const side of SIDES) {
      const cue = edgeCue(side, now);
      if (cue === painted[side]) continue;
      painted[side] = cue;
      setEdgeCue(edges[side], cue, !!cue, !!cue && pulse);
    }
    root.hidden = !on;
  }

  function tick(now) {
    if (!enabled()) {
      if (root) root.hidden = true;
      return;
    }
    ensureDom();
    paintEdges((typeof now === "number" && isFinite(now)) ? now : nowMs(), true);
  }

  function onRumble(_intensity, ms, channel) {
    if (!enabled()) return;
    const kind = cueFromRumble(channel);
    if (!kind) return;
    ensureDom();
    stampCue(kind, ms);
  }

  function upshift() {
    if (!enabled()) return;
    ensureDom();
    stampCue("upshift", UPSHIFT_MS);
  }

  // Latch only: hud.js ticks right after, so one paint per frame.
  function setShiftPoint(active) {
    shiftPointOn = !!active;
  }

  // Pause/photo frames skip the hud tick (#13993): drop latch and timers; paints only when an edge is lit.
  function clear() {
    shiftPointOn = false;
    for (const k in until) until[k] = 0;
    if (root && SIDES.some(s => painted[s])) paintEdges(0, !root.hidden);
  }

  return {
    STORE_KEY,
    UPSHIFT_MS,
    CUE_MS,
    motionReduced,
    defaultEnabled,
    resolveEnabled,
    cueFromRumble,
    enabled,
    setEnabled,
    storedRaw,
    onRumble,
    upshift,
    setShiftPoint,
    tick,
    clear,
  };
})();
Object.freeze(VisualShiftCues);