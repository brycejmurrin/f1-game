/* Apex 26 — one cached CSS-box reader for every renderer. Backends keep DPR,
   texture-limit, jitter and target-allocation policy; this module owns only
   invalidation and the bounded post-viewport settle window. */
const CanvasCssSize = (() => {
  "use strict";

  function create(canvas, opts = {}) {
    const settleFrames = Math.max(0, opts.settleFrames | 0);
    const ignore = typeof opts.ignore === "function" ? opts.ignore : () => false;
    const win = typeof window !== "undefined" ? window : null;
    let width = 0, height = 0, dirty = true;
    let viewportW = -1, viewportH = -1, recheck = 0;
    // The settle window ends early (#14259 L3) once two consecutive reads inside it agree on a box that differs
    // from the one before the viewport change: the reflow has landed. Only with a ResizeObserver on the canvas, which
    // catches a later (two-step) reflow; without one, or for a box that never changes, the window runs its length.
    let fromW = 0, fromH = 0, lastW = -1, lastH = -1;
    let watched = false, observer = null;
    const size = { width: 0, height: 0 };

    function markDirty() { if (!ignore()) dirty = true; }
    if (win && typeof win.addEventListener === "function") {
      win.addEventListener("resize", markDirty);
      win.addEventListener("orientationchange", markDirty);
      watched = true;
    }
    if (typeof ResizeObserver === "function" && canvas) {
      try {
        observer = new ResizeObserver(markDirty);
        observer.observe(canvas.__element || canvas);
        watched = true;
      } catch (_) { observer = null; /* optional browser signal */ }
    }

    function read() {
      // Viewport reads do not force layout. Keep checking the element for a
      // bounded number of frames after rotation because the first resize event
      // can arrive before the canvas box has reflowed.
      if (win) {
        const vw = win.innerWidth | 0, vh = win.innerHeight | 0;
        if (vw !== viewportW || vh !== viewportH) {
          const first = viewportW < 0;
          viewportW = vw; viewportH = vh;
          if (!first && settleFrames > 0) { recheck = settleFrames; fromW = width; fromH = height; lastW = lastH = -1; }
        }
      }
      // Zero means hidden or not laid out. Never cache it as a lasting 1x1
      // surface; a reveal must self-correct even if no observer is available.
      if (!watched) dirty = true;
      if (dirty || width <= 0 || height <= 0 || recheck > 0) {
        width = canvas ? Number(canvas.clientWidth) || 0 : 0;
        height = canvas ? Number(canvas.clientHeight) || 0 : 0;
        dirty = false;
        if (recheck > 0) {
          recheck--;
          if (observer && width === lastW && height === lastH && width > 0 && height > 0 && (width !== fromW || height !== fromH)) recheck = 0;
          lastW = width; lastH = height;
        }
      }
      size.width = width; size.height = height;
      return size;
    }

    function dispose() {
      if (win && typeof win.removeEventListener === "function") {
        win.removeEventListener("resize", markDirty);
        win.removeEventListener("orientationchange", markDirty);
      }
      if (observer && typeof observer.disconnect === "function") observer.disconnect();
      observer = null; watched = false;
    }

    return { read, markDirty, dispose, photoSize: null };
  }

  /** The device-pixel ratio before any backend boost: the window's (1 when unknown), capped at 1.5 on a
   *  mobileTier phone, else 2 — the main canvas's base cap (glx.js / tlx.js) and the mirror's target. */
  function dprBase(mobileTier) {
    const cap = mobileTier ? 1.5 : 2;
    return Math.min(cap, typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1);
  }

  return { create, dprBase };
})();
