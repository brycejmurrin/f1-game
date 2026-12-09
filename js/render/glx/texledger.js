/*
 * Apex 26 — GLX texture ledger (split out of js/render/glx/glx.js, #9726 m2).
 * Resident texture bytes behind GLX.texCensus(): glx.js notes every texture it
 * creates and forgets every one it frees. GLXTexLedger.create(ctxGone) returns
 * { note, forget, get, census }.
 * Must load before js/render/glx/glx.js (glx.js creates its ledger at eval).
 */
"use strict";

const GLXTexLedger = (function () {
  // Bytes are the EXACT mip chain, not the w*h*4*4/3 rule of thumb. That rule
  // assumes a square texture and the livery atlas is 1024x1280: once the width
  // bottoms out at 1 the chain keeps going down the height, and the estimate
  // drifts. An instrument that is only approximately right is how the wrong
  // thing gets optimised — which is the point of PERF-FINDINGS §0.
  //
  // NOT COUNTED, and the census says so in `excludes` rather than staying
  // quiet about it: render targets (the shadow maps, the post chain, the env
  // cube) are created directly against gl in shadow.js / post.js and never come
  // through here. §2i and §2j are both about instruments that could not say
  // "I measured nothing"; a total with a silent denominator is the same fault.
  const TEX_EXCLUDES = ["shadow maps", "post chain", "env cube", "non-GLX backends"];

  function mipBytes(w, h, layers, bytesPerTexel) {
    let total = 0, mw = w, mh = h;
    for (;;) {
      total += mw * mh * layers * bytesPerTexel;
      if (mw === 1 && mh === 1) return total;
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
    }
  }

  function create(ctxGone) {
    const ledger = new Map();          // texture -> { kind, w, h, layers, bytes }

    function note(tex, kind, w, h, layers) {
      if (!tex || !(w > 0) || !(h > 0)) return tex;
      ledger.set(tex, { kind, w, h, layers, bytes: mipBytes(w, h, layers, 4) });
      return tex;
    }
    function forget(tex) { if (tex) ledger.delete(tex); }
    function get(tex) { return ledger.get(tex); }

    // { bytes, count, byKind, biggest, excludes } — bytes and count are always
    // NUMBERS, zero when nothing is resident, never undefined.
    function census() {
      // A lost context freed every texture the driver held, whatever this ledger
      // still remembers. Reporting the last number it happened to hold would be
      // the §2u fault — an instrument that was blind to the state change and
      // stayed confident through it.
      if (ctxGone()) return { bytes: 0, count: 0, mb: 0, byKind: Object.create(null),
                              biggest: null, contextLost: true, excludes: TEX_EXCLUDES.slice() };
      const byKind = Object.create(null);
      let bytes = 0, count = 0, biggest = null;
      ledger.forEach((r) => {
        bytes += r.bytes; count++;
        byKind[r.kind] = (byKind[r.kind] || 0) + r.bytes;
        if (!biggest || r.bytes > biggest.bytes) {
          biggest = { kind: r.kind, w: r.w, h: r.h, layers: r.layers, bytes: r.bytes };
        }
      });
      return { bytes, count, mb: +(bytes / 1048576).toFixed(2), byKind, biggest,
               excludes: TEX_EXCLUDES.slice() };
    }

    return { note, forget, get, census };
  }

  return Object.freeze({ create, mipBytes });
})();
