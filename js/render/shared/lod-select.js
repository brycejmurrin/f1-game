/* Apex 26 — LodSelect (#6547 step 6): THE per-frame cell pick for instanced batches. Pure: no renderer, no GL, no
 * allocation per call. GLX and TLX cullInstances call select() (TLX since step 7); WGX keeps
 * InstCells.collectVisible (D-049 freezes WGX). In BOTH the webgl2 and three DEFERRED groups, so a TLX tab that later
 * loads GLX (fallback, the WebGL2 VR path) injects it twice: a `var`, as the other twice-injected globals.
 *
 * A cell survives when its AABB passes the frustum (the caller's aabbInFrustum) and the radial budget
 * (Frustum.radialCulled: draw-distance cap + fog wall), in SOURCE ORDER (the resident pack, prefix and cell-set
 * reuse depend on it). With no `lod` that is exactly InstCells.collectVisible without groups, which is what GLX ran
 * before; tests/unit/lod-select.test.mjs pins the GLX visible set over a recorded camera path.
 *
 * PX BANDS. A batch that declares `lod = { r, bands: [{ band, px }, …], band, prev }` (bands finest first, the
 * last px 0; `band` = this batch's index; `prev` = an Int8Array per cell, -1 filled, shared by a kind's band
 * batches) also keeps only the cells whose projected size picks its band: px = r · hPx / (2 · tan(fovY/2) · d),
 * d the eye's distance to the cell AABB. No kind declares bands yet (LodKinds is step 9), so nothing changes.
 * The REFERENCE VIEW is the iPhone 15 chase camera: 393 CSS px tall at 3× (1179 device px) and 60° vertical
 * (FieldLod's lens reference). fromMetres(r, m) turns an existing metre cut into its px threshold there, so at
 * that view a band cut IS the metre cut. Hysteresis is FieldLod's ±10 % of distance.
 */
"use strict";

var LodSelect = (function () {
  const REF = Object.freeze({ hPx: 393 * 3, fovY: Math.PI / 3, tanHalf: Math.tan(Math.PI / 6) });
  const HYST_IN = 1 / 0.9, HYST_OUT = 1 / 1.1;   // finer only inside -10 % of the distance, coarser only past +10 %

  /** Projected size in px of radius r at distance d, for a view hPx tall with tan(fovY/2) = tanHalf. */
  function pxAt(r, d, hPx = REF.hPx, tanHalf = REF.tanHalf) {
    return r * hPx / (2 * tanHalf * Math.max(1e-3, d));
  }
  /** The px threshold a metre cut of radius r becomes at the reference view (and metresAt inverts it). */
  function fromMetres(r, m) { return pxAt(r, m); }
  function metresAt(r, px) { return r * REF.hPx / (2 * REF.tanHalf * px); }

  /** Index of the band px selects (bands finest first); prev (-1: none) holds it within ±10 %. */
  function bandIndex(bands, px, prev = -1) {
    const n = bands.length;
    for (let i = 0; i < n - 1; i++) {
      const t = bands[i].px * (prev < 0 ? 1 : i < prev ? HYST_IN : HYST_OUT);
      if (px >= t) return i;
    }
    return n - 1;
  }

  /** px per metre of radius per 1/metre of distance for a view; the reference view when it is unknown. */
  function viewK(view) {
    return view && view.hPx > 0 && view.tanHalf > 0 ? view.hPx / (2 * view.tanHalf) : REF.hPx / (2 * REF.tanHalf);
  }

  /**
   * Fill ks[0..kN) with the indices of the cells to draw and return kN. eye null (a shadow cull) skips the radial
   * budget and the bands. lod and view are optional (see the header).
   */
  function select(planes, cells, ks, aabbInFrustum, eye, cd, fog, lod, view) {
    const radial = !!eye && (cd > 0 || !!(fog && fog[0] > 0));
    const banded = !!eye && !!lod && !!lod.bands && lod.bands.length > 1;
    const k = banded ? viewK(view) * lod.r : 0;
    let kN = 0;
    for (let ci = 0, cn = cells.length; ci < cn; ci++) {
      const c = cells[ci];
      if (!aabbInFrustum(planes, c.mn, c.mx)) continue;
      if (radial && Frustum.radialCulled(c.mn, c.mx, eye[0], eye[1], eye[2], cd, fog)) continue;
      if (banded) {
        const d = Math.sqrt(Frustum.aabbDist2(c.mn, c.mx, eye[0], eye[1], eye[2]));
        const b = bandIndex(lod.bands, k / Math.max(1e-3, d), lod.prev ? lod.prev[ci] : -1);
        if (lod.prev) lod.prev[ci] = b;
        if (b !== lod.band) continue;
      }
      ks[kN++] = ci;
    }
    return kN;
  }

  return Object.freeze({ REF, pxAt, fromMetres, metresAt, bandIndex, select });
})();
