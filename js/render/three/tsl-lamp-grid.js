/* Apex 26 — TLXShaders.lampGrid: the CPU side of TLX's PER-CHUNK LAMPS, carved out of tsl-lit.js (#9282 m1, #7142).
 *
 * tsl-lit.js owns the three fixed textures' NODES and the fragment lookup (its PER-CHUNK LAMP SOURCE block, and the
 * WHY A GRID note beside `const LGRID`); this file owns the two uploads that fill those textures and drive the lg*
 * uniforms. tsl-lit calls lampGrid(LGRID, U) once per factory and re-exports setLampGrid / setLampGridColors
 * unchanged, so tlx.js sees the same API. Pinned texel for texel by tests/unit/tsl-lamp-grid.test.mjs.
 *
 * LGRID is ctx.lampGrid ({ lampTex, idxTex (slot records, then ids), gridTex, LAMPS, IDXW, G }) or null; U is the lit factory's uniform set.
 * LampBake and LampChunks are read at CALL time through typeof: the node tests evaluate tsl-lit.js standalone,
 * where the shared island is not loaded. */
(function () {
  "use strict";

  function lampGrid(LGRID, U) {
    /* Fill the per-chunk lamp textures and switch the path on.
     *
     * Called by tlx.js when the bake changes (track, lamp set, or the PER-CHUNK
     * LAMPS knob) — never per frame: the lamps are baked per track and the chunk
     * bounds never move, which is the premise LampChunks is built on.
     *
     * setLampGrid(null) — or ANY input that will not fit the fixed textures —
     * leaves lgOn at 0, and every fragment keeps the global lamp set. That is
     * the picture TLX draws today, so a refusal here costs the feature and
     * nothing else. It matters more than usual because no software adapter can
     * show whether this path looks right.
     *
     * The stride-15 record is split exactly as tsl-lit.js updateFrame splits
     * frame.lights — pos 0..2, col 3..5, rad 6, dir 7..9, cone 10..12 — so the two
     * sources cannot drift. */
    function setLampGrid(info) {
      if (!LGRID) return false;
      const off = () => { U.lgOn.value = 0.0; return false; };
      if (!info || !info.lights || !info.table || !info.grid) return off();
      const L = info.lights, t = info.table, g = info.grid;
      // The grid's concat: the table's plus the merged lists of shared cells
      // (LampChunks.buildGrid) — its offsets point into THAT array.
      const cat = g.concat || t.concat;
      const nLamps = (L.length / 15) | 0;
      if (!(nLamps > 0) || nLamps > LGRID.LAMPS) return off();
      if (cat.length > LGRID.IDXW * LGRID.IDXW) return off();
      if (!(g.gw > 0) || !(g.gh > 0) || g.gw > LGRID.G || g.gh > LGRID.G) return off();

      // The shader bounds cell reads by lgSize. Every active grid cell is overwritten,
      // and its indices reference only freshly packed lamps, including after a shrink.
      const lt = LGRID.lampTex.image.data;
      for (let i = 0; i < nLamps; i++) {
        const o = i * 15, r = i * 16;            // 4 texels x RGBA
        lt[r]      = L[o];     lt[r + 1]  = L[o + 1]; lt[r + 2]  = L[o + 2]; lt[r + 3]  = L[o + 6];
        lt[r + 4]  = L[o + 3]; lt[r + 5]  = L[o + 4]; lt[r + 6]  = L[o + 5]; lt[r + 7]  = 0;
        lt[r + 8]  = L[o + 7]; lt[r + 9]  = L[o + 8]; lt[r + 10] = L[o + 9];
        lt[r + 11] = typeof LampBake !== "undefined" ? LampBake.liveOnlyAt(L, o) : 0;   // LIVE-ONLY
        lt[r + 12] = L[o + 6]; lt[r + 13] = L[o + 10]; lt[r + 14] = L[o + 11]; lt[r + 15] = L[o + 12];
      }
      // idxTex is RGBA32F, IDXW wide: rows 0..IDXW-1 hold one SLOT RECORD per concat entry, that lamp's lampTex
      // texel 0 (pos, radius) copied bit for bit, so the shader's range test is one read (#15678); the IDXW/4 rows
      // after them hold the ids themselves, four to a texel. A texture without that room refuses the path.
      const it = LGRID.idxTex.image.data, idAt = LGRID.IDXW * LGRID.IDXW * 4;
      if (it.length < idAt + cat.length) return off();
      for (let k = 0, s = 0; k < cat.length; k++, s += 4) {
        const id = cat[k], r = id * 16, ok = id >= 0 && id < nLamps;
        it[s] = ok ? lt[r] : 0; it[s + 1] = ok ? lt[r + 1] : 0; it[s + 2] = ok ? lt[r + 2] : 0; it[s + 3] = ok ? lt[r + 3] : 0;
      }
      it.set(cat, idAt);
      const gt = LGRID.gridTex.image.data;
      // ROW BY ROW, through the shared helper, never a linear copy: the bake's
      // row stride is g.gw (the occupied extent, a few dozen cells); the
      // texture's is LGRID.G (256, fixed). The shader reads ivec2(cx, cz),
      // so a linear copy leaves every row but the first a zero pair and the
      // per-chunk lamp path silently falls back to the global lamp set. See LampChunks.blitGrid for why this lives there.
      // Refusing the path is the documented fallback (see this function's header); throwing would take the frame.
      if (typeof LampChunks === "undefined" || !LampChunks.blitGrid(g, gt, LGRID.G)) return off();
      LGRID.lampTex.needsUpdate = LGRID.idxTex.needsUpdate = LGRID.gridTex.needsUpdate = true;
      U.lgOrigin.value.set(g.gx0, g.gz0);
      U.lgSize.value.set(g.gw, g.gh);
      U.lgCell.value = info.cell > 0 ? info.cell : 72.0;
      U.lgIdxW.value = LGRID.IDXW;
      U.lgOn.value = 1.0;
      return true;
    }

    /* Refresh ONLY the lamp colours of an installed grid (texel 1 of each lamp).
     * The bake above is once per track, but colour is the one lane that moves:
     * the switch-on warm-up, the twilight ramp, flicker and LAMP LEVEL all
     * rewrite allLights rgb in place (frame-lights.js, signalled by
     * allLightsGen). Without this the grid kept whatever colour the lamps had
     * on the bake frame — mid warm-up at race start — so every per-chunk
     * surface (and, since PER-CHUNK ROAD, the road) stayed dim for the whole
     * race. WGX re-uploads on the same signal. */
    function setLampGridColors(L) {
      if (!LGRID || !(U.lgOn.value > 0.5) || !L) return false;
      const nLamps = Math.min((L.length / 15) | 0, LGRID.LAMPS);
      const lt = LGRID.lampTex.image.data;
      for (let i = 0; i < nLamps; i++) {
        const o = i * 15, r = i * 16 + 4;
        lt[r] = L[o + 3]; lt[r + 1] = L[o + 4]; lt[r + 2] = L[o + 5];
      }
      LGRID.lampTex.needsUpdate = true;
      return true;
    }

    return { setLampGrid, setLampGridColors };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { lampGrid });
})();
