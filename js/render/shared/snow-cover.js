/* Apex 26 — SnowCover: the ONE reference for the snow ground-cover mask the lit shaders hand-mirror (GLX glsl-lit.js, TLX tsl-lit.js). */
"use strict";

// SNOW GROUND COVER (2026-12-25, #15114). A world-space mask, stable under the
// camera, that the snow block of each lit shader computes with these constants
// and this math. Nothing here is read by a shader: the GLSL/TSL copies are
// hand-ported and tests/unit/snow-fx.test.mjs pins each literal against K, plus
// sample values of mask(). The pattern is js/render/shared/puddles.js. WGX is
// frozen (D-049) and takes no port.
//
// Shape: two octaves of the surface value noise (Puddles.hash21 family), ~4.8 m
// and ~1.8 m features, so thin cover is patchy and fills in as it builds. Only
// up-facing ground holds snow. On the road ribbon the cars keep a darker driven
// band down the MIDDLE of the lane (a lateral weight on |lat| only: no track
// curvature and no racing line, AGENTS.md §Physics), white at the edges.
//
// Growth: cover 0 is exactly 0 everywhere. As cover rises the noise threshold
// falls from THR to THR − THR_GROW (below 0: every up face is white off the
// driven band) and the amount fades in over the first 1/AMT of the range.
const SnowCover = (function () {
  const K = Object.freeze({
    F1: 0.21, O1: 7.3, W1: 0.60,          // octave 1: frequency (1/m), offset, weight
    F2: 0.57, O2: 3.1, W2: 0.40,          // octave 2
    UP_LO: 0.35, UP_HI: 0.75,             // normal.y smoothstep: flat ground holds snow, walls do not
    LAT_LO: 0.30, LAT_HI: 0.85, LINE: 0.25,   // road: cover weight LINE on the driven band → 1 at the edges
    THR: 0.95, THR_GROW: 1.25, SOFT: 0.25,    // threshold falls 0.95 → −0.30 as cover builds; soft edge
    AMT: 4.0,                             // amount = min(1, cover × AMT)
    ALB: Object.freeze([0.90, 0.93, 0.97]), ROUGH: 0.85,   // inside the cover: albedo and roughness
  });
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp = M4.clamp;   // js/core/mat4.js
  const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const f = Math.fround;
  const fract = (x) => f(x - Math.floor(x));
  function hash21(px, pz) {   // the shaders' hash21, f32 (as Puddles.hash21)
    let x = fract(f(px * f(123.34))), y = fract(f(pz * f(456.21)));
    const d = f(f(x * f(x + f(45.32))) + f(y * f(y + f(45.32))));
    x = f(x + d); y = f(y + d);
    return fract(f(x * y));
  }
  function vnoise(px, pz) {
    const ix = Math.floor(px), iz = Math.floor(pz);
    let fx = px - ix, fz = pz - iz;
    fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
    return mix(mix(hash21(ix, iz), hash21(ix + 1, iz), fx), mix(hash21(ix, iz + 1), hash21(ix + 1, iz + 1), fx), fz);
  }
  /** The patch noise (0..1) at world (x, z). */
  function field(x, z) {
    return vnoise(x * K.F1 + K.O1, z * K.F1 + K.O1) * K.W1 + vnoise(x * K.F2 + K.O2, z * K.F2 + K.O2) * K.W2;
  }
  /** Road weight: lat = lateral / half-width (−1..1), or null off the ribbon (1). */
  function keep(lat) {
    return lat == null ? 1 : mix(K.LINE, 1, smoothstep(K.LAT_LO, K.LAT_HI, Math.abs(clamp(lat, -1, 1))));
  }
  /** The cover amount 0..1 the shaders compute. o: {cover 0..1, lat, ny (normal.y, def 1)}. */
  function mask(x, z, o) {
    o = o || {};
    const c = clamp(o.cover == null ? 1 : o.cover, 0, 1);
    if (!(c > 0)) return 0;
    const lo = K.THR - K.THR_GROW * c;
    return smoothstep(lo, lo + K.SOFT, field(x, z)) * smoothstep(K.UP_LO, K.UP_HI, o.ny == null ? 1 : o.ny)
      * keep(o.lat == null ? null : o.lat) * clamp(c * K.AMT, 0, 1);
  }
  return { K, vnoise, field, keep, mask };
})();
Object.freeze(SnowCover);
