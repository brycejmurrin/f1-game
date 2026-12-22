/* Apex 26 — TLXShaders.matDetailMath: the plain-JS twin of the EXTREME matDetail weight maths in tsl-lit.js
 * (mdHexGrid / mdBiW / mdVarScale / mdRamp), carved out of tsl-lit.js (#7926 m4b). The shader builds the same expressions
 * as TSL nodes, constant for constant; this twin exists for node tests only (tests/unit/tlx-mat-detail.test.mjs).
 * No three.js, no GPU, nothing reads it at eval (DEFERRED.three). */
"use strict";

(function () {
  // Weights under 1% ramp to 0 (their taps are skipped), then the rest renormalise to sum 1 (#14445).
  const ramp = (w) => {
    const r = w.map((x) => Math.max(x - 0.01, 0)), sum = r.reduce((a, b) => a + b, 0);
    return r.map((x) => x / sum);
  };
  const matDetailMath = Object.freeze({
    ramp,
    hexGrid(u, v) {
      const k = 2 * Math.sqrt(3), sx = u * k, sy = v * k;
      const kx = sx - sy * 0.57735027, ky = sy * 1.15470054;
      const bx = Math.floor(kx), by = Math.floor(ky), fx = kx - bx, fy = ky - by;
      const z = 1 - fx - fy, s = -z >= 0 ? 1 : 0, s2 = 2 * s - 1;
      const w = [-z * s2, s - fy * s2, s - fx * s2];
      const g = w.map((x) => x * x * x), sum = Math.max(g[0] + g[1] + g[2], 1e-6);
      return { bary: w, gained: g.map((x) => x / sum), w: ramp(g.map((x) => x / sum)), verts: [[bx + s, by + s], [bx + s, by + 1 - s], [bx + 1 - s, by + s]] };
    },
    varScale(w) { return 1 / Math.sqrt(Math.max(w[0] * w[0] + w[1] * w[1] + w[2] * w[2], 1e-4)); },
    biplanar(nx, nz) {
      const wx = nx ** 4 + 1e-6, wz = nz ** 4 + 1e-6;
      return ramp([wx / (wx + wz), wz / (wx + wz)]);
    },
  });

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { matDetailMath });
})();
