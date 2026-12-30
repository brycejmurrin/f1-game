/* Apex 26 — TLXShaders.roadMarkings: TLX's painted road markings, carved out of tsl-lit.js (#9724 m1, #7151).
 *
 * roadMarkings({ TSL }) builds the TSL Fn ONCE per lit factory and returns it; tsl-lit.js calls it where the
 * const used to sit, so the Fn is created at the same point in the factory and the generated shader text is
 * unchanged (pinned in both languages by tests/unit/tsl-road-marks.test.mjs). NEVER touches TSL at script eval (the
 * tsl-lit.js shape contract). */
(function () {
  "use strict";

  function roadMarkings({ TSL }) {
    const { Fn, float, smoothstep, abs, max, mix, vec3, vec4, If, fwidth, min, clamp, fract } = TSL;
    /* roadMarkings (js/render/glx/shaders/glsl-lit.js) — the painted lines
     * The white edge lines and the dashed centre line are NOT geometry and NOT
     * vertex colour: js/track/core/mesh.js stopped emitting them as colour and
     * the fragment shader now draws them analytically from the road's
     * track-space coords (arc-length s, signed lateral x, half-width), carried
     * by the `trk` attribute (js/render/glx/glx.js, tlx.js buildGeometry). This port
     * did not exist, so every road on this backend rendered as bare tarmac.
     *
     * DERIVATIVES ARE UNCONDITIONAL. GLX opens with `if (hw <= 0.0) return;`
     * and takes fwidth() after it — legal in GLSL, but the same shape in TSL
     * puts a derivative inside non-uniform control flow, which is a HARD WGSL
     * compile error (and it is reported asynchronously, so the backend boots
     * clean and then draws wrong). Both fwidth() calls are therefore hoisted
     * above the road test; only the derivative-free body sits in the branch.
     * Returns vec4(albedo, rough), matching applyMaterial's packing. */
    return Fn(([trkIn, albedoIn, roughIn]) => {
      const s = float(trkIn.x).toVar();
      const x = float(trkIn.y).toVar();
      const hw = float(trkIn.z).toVar();
      // Hoisted derivatives — see the note above. MIP uses the RAW
      // footprint (WGX/GLX roadMarkings) so a saturated 0.30 AA ceiling
      // keeps paint instead of erasing it.
      const fwX = max(fwidth(x), 1e-4).toVar();
      const aaX = min(fwX, 0.30).toVar();
      const aaS = clamp(fwidth(s).div(7.0), 1e-4, 0.24).toVar();
      const albedo = vec3(albedoIn).toVar();
      const rough = float(roughIn).toVar();
      // Positive width marks road SURFACE; every other mesh reads trk = (0,0,0), and
      // the kerb ribbon / edge skirt push hw 0 so they are skipped too. The
      // branch holds no derivative (both fwidths are above it), so it is legal
      // in non-uniform control flow and off-road fragments skip the whole body.
      If(hw.greaterThan(0.0), () => {
        // Edge lines — a 0.20 m band just inside each tarmac edge.
        const dEdge = abs(abs(x).sub(hw.sub(0.10))).toVar();
        const edge = smoothstep(aaX.mul(-1.0).add(0.10), aaX.add(0.10), dEdge).oneMinus().toVar();

        // Dashed centre line — 0.60 m wide, 7 m period, 50 % duty, measured from
        // the dash CENTRE so the band is symmetric and wraps at the period seam.
        const band = smoothstep(aaX.mul(-1.0).add(0.30), aaX.add(0.30), abs(x)).oneMinus().toVar();
        const ph = fract(s.div(7.0)).toVar();
        const dash = smoothstep(aaS.mul(-1.0).add(0.25), aaS.add(0.25), abs(ph.sub(0.25))).oneMinus().toVar();

        // Sub-pixel minification: fade amplitude rather than let a half-covered
        // band strobe. Soft knee on the RAW footprint (same 0.10/0.55 as WGX).
        const mip = clamp(fwX.sub(0.10).div(0.55).oneMinus(), 0.0, 1.0).toVar();
        const base = max(edge, band.mul(dash)).toVar();
        const m = base.mul(mip).toVar();

        albedo.assign(mix(albedo, vec3(0.95, 0.95, 0.97), m));
        rough.assign(mix(rough, 0.55, m));    // paint is smoother than tarmac
      });
      return vec4(albedo, rough);
    });
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { roadMarkings });
})();
