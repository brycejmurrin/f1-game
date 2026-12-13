/* Apex 26 — stable renderer handle and the device tier required at script evaluation.
   The WebGL2 implementation is loaded only when selected or needed as fallback. */
"use strict";

var GLX = (typeof window !== "undefined" && window.GLX) || (function () {
  let forceMobile = false;
  try {
    forceMobile = localStorage.getItem("apex26.forceMobileTier") === "1";
  } catch (_) { /* storage may be blocked */ }
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const touch = typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0;
  // A REAL handset by UA alone (an iPad reporting as a Mac included): the one handset sniff, which TLX's _phoneHw
  // reads (#11765). isMobile adds apex26.forceMobileTier=1 on top; isHandset never does.
  const isHandset = /iPhone|iPad|iPod|Android/i.test(ua) || (touch > 1 && /Mac/.test(ua));
  const isMobile = forceMobile || isHandset;
  // WebKit engine (every iOS browser, Mac Safari): the one UA sniff TLX and
  // GLX post read (#7434). wgx.js keeps its own copy (frozen, D-049).
  const isWebKit = /CriOS|FxiOS|EdgiOS/.test(ua) ||
    (/Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua));
  return {
    isMobile,
    isHandset,
    isWebKit,
    // The phone preset ceiling is HIGH, whose memory tier is always mobile.
    // Do not let an imported legacy ULTRA bit escape that cap for one boot.
    mobileTier: isMobile,
    // A GLX-only feature (occlusion cull, multi-draw: js/render/glx/chunked.js) as another backend declares it (#9283
    // m1). Keep the key literal in that backend (backend-surface-parity reads keys from source) and point it here.
    unsupportedFeature: () => ({ supported: false, on: false }),
    // Install by descriptors: getters (width/height/aspect) stay live, and the
    // object read by eval-time consumers stays the same throughout boot.
    install(backend) {
      Object.defineProperties(this, Object.getOwnPropertyDescriptors(backend));
      return this;
    },
  };
})();
