/* Apex 26 — TLXShaders.roadMarkings: TLX's painted road markings, carved out of tsl-lit.js (#9724 m1, #7151).
 *
 * roadMarkings({ TSL, U }) builds the TSL Fn ONCE per lit factory and returns it; tsl-lit.js calls it where the
 * const used to sit, so the Fn is created at the same point in the factory and the generated shader text is
 * unchanged (pinned in both languages by tests/unit/tsl-road-marks.test.mjs). U is the lit factory's uniform set:
 * the body reads U.pitLane and U.pitBox. NEVER touches TSL at script eval (the tsl-lit.js shape contract). */
(function () {
  "use strict";

  function roadMarkings({ TSL, U }) {
    const { Fn, float, smoothstep, abs, max, mix, vec3, vec4, If, select, fwidth, min, clamp, fract, mod } = TSL;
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
    // MUST match PitLane.laneWidth(): the lane yields to the racing surface on a
    // narrow circuit (a flat lane would leave Monaco only 6.7 m to race on).
    const PIT_LANE_W = 3.2;
    const PIT_LANE_MIN = 2.4;
    const PIT_MIN_RACING = 7.0;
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
        // GLX's two branches (uniform y first, then the window): the skipped work
        // mixes with weight exactly 0, and the bodies hold no derivative. w is the lap
        // length (> 0; 1 when absent), so mod() never sees 0 (PitLane.laneUniform).
        const lenM = float(U.pitLane.y).toVar();
        If(lenM.greaterThan(0.0), () => {
          // THE PIT LANE (mirror of GLX/WGX roadMarkings): the outermost strip of
          // the road across the window, separated by a solid line. `through` uses
          // the wrapped interval because the window straddles the start/finish
          // line on every circuit.
          const L = float(U.pitLane.w).toVar();
          const through = mod(s.sub(U.pitLane.x).add(L), L).toVar();
          If(through.lessThanEqual(lenM), () => {
            const laneW = min(float(PIT_LANE_W), max(float(PIT_LANE_MIN), hw.mul(2.0).sub(PIT_MIN_RACING))).toVar();
            const lx = hw.sub(laneW).mul(U.pitLane.z).toVar();
            // WIDER than an edge line (0.20 against 0.10): the boundary is an
            // instruction, not a hint about where the tarmac stops.
            const pitBand = smoothstep(aaX.mul(-1.0).add(0.20), aaX.add(0.20), abs(x.sub(lx))).oneMinus().toVar();
            const fadeIn = smoothstep(0.0, 2.0, through).toVar();
            const fadeOut = smoothstep(0.0, 6.0, lenM.sub(through)).toVar();
            // Everything on the pit side of the boundary — still branchless, and via
            // select() rather than step(): step is NOT in this file's TSL destructure
            // and a missing symbol here fails ASYNCHRONOUSLY, which is the exact
            // failure mode the header warns about (boots clean, draws wrong). select
            // is already the idiom two lines up.
            const inLane = select(x.sub(lx).mul(U.pitLane.z).greaterThanEqual(0.0), float(1.0), float(0.0)).toVar();
            // THE ENTRANCE bar. NOT gated by fadeIn, for the GLX reason: fading in
            // the very mark that says "the lane starts here" defeats the mark.
            const bar = smoothstep(0.4, 1.0, through).sub(smoothstep(2.4, 3.0, through)).mul(inLane).toVar();
            // YOUR BOX, mirroring GLX and WGX: two transverse ends and two rails, so
            // it reads as a bay you park IN. Branchless throughout — select(), never
            // step(), because step is not in this file's TSL destructure and a missing
            // symbol here fails ASYNCHRONOUSLY (boots clean, draws wrong).
            const hasBox = select(float(U.pitBox.y).greaterThan(0.0), float(1.0), float(0.0)).toVar();
            const dBox = abs(through.sub(U.pitBox.x)).toVar();
            const bEnds = smoothstep(0.12, 0.30, abs(dBox.sub(U.pitBox.y))).oneMinus().toVar();
            const bSpan = select(dBox.lessThan(float(U.pitBox.y)), float(1.0), float(0.0)).toVar();
            const bRails = max(smoothstep(0.12, 0.30, abs(x.sub(lx))).oneMinus(),
                               smoothstep(0.12, 0.30, abs(abs(x).sub(hw))).oneMinus()).toVar();
            const boxM = max(bEnds, bSpan.mul(bRails)).mul(inLane).mul(hasBox).toVar();
            const pitLine = max(max(pitBand.mul(fadeIn), bar), boxM).mul(fadeOut).mul(mip).toVar();
            const pitFill = inLane.mul(fadeIn).mul(fadeOut).toVar();

            // The lane SURFACE, then its blue boundary + entrance. Mirrors GLX
            // pitFloor / pitPaint and WGX PIT_FLOOR / PIT_PAINT.
            albedo.assign(mix(albedo, vec3(0.15, 0.16, 0.19), pitFill.mul(0.35)));
            albedo.assign(mix(albedo, vec3(0.10, 0.36, 0.86), pitLine));
            rough.assign(mix(rough, 0.55, pitLine));
          });
        });
      });
      return vec4(albedo, rough);
    });
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { roadMarkings });
})();
