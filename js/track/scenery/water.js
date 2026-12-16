/* Apex 26 — SceneryWater: the water block of TrackBuildProps buildSteps — waterSurface (one grounded slab),
   waterField (a basin round one station) and waterBand (a lap band), the last two rasterised onto a world-XZ
   cell grid and merged into quad runs in the build's water buffer. create(ctx) closes over one build's
   frame, buffers and guards; the cell bookkeeping (waterOccupied, waterRects) is per build and lives here.
   Carved out of build-props.js (#9285 m2, #6640 C13). LAZY_TRACK_BUILD and TRACK_VM, before build-props.js. */
const SceneryWater = (function () {
  "use strict";

  function uncoveredRects(x0, z0, x1, z1, prior) {
    // Different cell widths describe different world grids. Integer
    // ix|iz alone both deleted unrelated shore cells and let overlapping
    // basin/shore cells draw coplanar. Keep same-grid runs merged, then
    // subtract earlier grids' actual footprints before emitting.
    let parts = [[x0, z0, x1, z1]];
    for (const cover of prior) {
      if (cover[0] >= x1 || cover[2] <= x0 || cover[1] >= z1 || cover[3] <= z0) continue;
      const next = [];
      for (const p of parts) {
        const a = Math.max(p[0], cover[0]), b = Math.max(p[1], cover[1]);
        const d = Math.min(p[2], cover[2]), e = Math.min(p[3], cover[3]);
        if (!(a < d && b < e)) { next.push(p); continue; }
        if (p[0] < a) next.push([p[0], p[1], a, p[3]]);
        if (d < p[2]) next.push([d, p[1], p[2], p[3]]);
        if (p[1] < b) next.push([a, p[1], d, b]);
        if (e < p[3]) next.push([a, e, d, p[3]]);
      }
      parts = next;
      if (!parts.length) break;
    }
    return parts;
  }

  // A world-grid cell (ix, iz) as one number: no string built per sub-sample
  // and none parsed back (#11579 m2). |ix|, |iz| < 32768 cells is tens of km.
  const CELL_OFF = 32768, CELL_SPAN = 65536;
  const cellKey = (ix, iz) => (ix + CELL_OFF) * CELL_SPAN + (iz + CELL_OFF);

  function create(ctx) {
    const { track, n, ds, px, py, pz, hw, pyMin, waterBuf, emit, onTrack, waterLevelY, finiteVec,
            models, diagnostics } = ctx;
    // Cells already emitted this build — overlapping waterBand/waterField calls
    // skip duplicates instead of stacking coplanar quads (docs/BUGS.md S7).
    const waterOccupied = new Map();   // cell width -> Set of cellKey
    const waterRects = new Map();   // cell width -> emitted world rectangles
    const waterSurface = (k, side, gap, sz, col, opts) => {
      opts = opts || {};
      if (!finiteVec(sz, 3, true)) {
        diagnostics.invalid.push({ id: opts.id || "water", reason: "invalid water dimensions", size: sz });
        return false;
      }
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const o = side * (hw[k] + gap + sz[0] / 2);
      const x = px[k] + r[0] * o, z = pz[k] + r[2] * o;
      const center = [x, waterLevelY(x, z, py[k]) - sz[1] / 2, z];
      if (onTrack(center[0], center[2], sz[0] / 2 + 4)) {
        diagnostics.suppressed.push({ id: opts.id || "water", required: !!opts.required, reason: "footprint rejected" });
        return false;
      }
      return models.waterSurface({ id: opts.id || `water-${k}`, center, size: sz, color: col, required: opts.required });
    };
    // A continuous sheet of water rasterised from FINE cells, instead of a
    // handful of big slabs. waterSurface() places one box per call and rejects
    // the WHOLE box if any part of it is near the road, with a sz/2+4 margin —
    // so a 46 m panel needs 27 m of clearance and a basin built from them ends
    // up as scattered rectangles separated by wide bare bands wherever the lap
    // folds back through the water. Same region here, but stepped in `cell`
    // metre squares: rejection is per-cell, so the sheet closes right up to the
    // road edge and the holes shrink to the road corridor itself.
    //
    // Cells follow the track's own frame (each along-step re-reads that node's
    // right vector), so the basin curves with the shoreline instead of being an
    // axis-aligned rectangle. Colour is ONE sea tone with a small per-cell
    // drift: two tones on a checkerboard read as tiles rather than a surface.
    // The region is described in TRACK space (a window along the lap, a span
    // outward) but rasterised onto a fixed WORLD-XZ grid. Both halves matter.
    // Stepping in track space and emitting world-axis-aligned boxes does not
    // tile: the outward rays fan apart as the radius grows, so the basin breaks
    // into separated squares a hundred metres out even though every step was
    // uniform at the centreline. Splatting the track-space samples onto a world
    // grid and emitting one box per occupied cell makes neighbours abut exactly
    // by construction, at any curvature. Occupied cells are then merged into
    // flat quad runs, so the output is a sheet rather than a field of tiles.
    // Rasterise one node run into occupied world-grid cells. kFrom/kTo are raw
    // (may exceed n; wrapped here) so a caller can express either a window
    // around a station or a whole band of lap.
    const waterRaster = (kFrom, kTo, side, gap0, gap1, c) => {
      const step = c / 2;                       // sample finer than the grid
      const cells = new Set();                  // cellKey, first-seen order
      for (let a = kFrom; a <= kTo; a++) {
        const k0 = ((a % n) + n) % n, k1 = (((a + 1) % n) + n) % n;
        for (let d = gap0; d <= gap1; d += step) {
          const o0 = side * (hw[k0] + d), o1 = side * (hw[k1] + d);
          const x0 = px[k0] + track.rx[k0] * o0, z0 = pz[k0] + track.rz[k0] * o0;
          const x1 = px[k1] + track.rx[k1] * o1, z1 = pz[k1] + track.rz[k1] * o1;
          const sub = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
          for (let i = 0; i < sub; i++) {
            const t = i / sub;
            const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
            cells.add(cellKey(Math.floor(x / c), Math.floor(z / c)));
          }
        }
      }
      return cells;
    };
    // Merge occupied cells into flat quad runs and emit them as the water sheet.
    const waterEmit = (cells, c, col, opts) => {
      opts = opts || {};
      const prior = [];
      for (const [size, rects] of waterRects) if (size !== c)
        for (const rect of rects) prior.push(rect);
      let mine = waterRects.get(c);
      if (!mine) waterRects.set(c, (mine = []));
      let occupied = waterOccupied.get(c);
      if (!occupied) waterOccupied.set(c, (occupied = new Set()));
      const rows = new Map();                   // iz -> sorted list of ix
      for (const key of cells) {
        const ix = Math.floor(key / CELL_SPAN) - CELL_OFF, iz = (key % CELL_SPAN) - CELL_OFF;
        if (onTrack((ix + 0.5) * c, (iz + 0.5) * c, c / 2 + 1.5)) continue;
        if (occupied.has(key)) continue;
        occupied.add(key);
        let a = rows.get(iz); if (!a) rows.set(iz, a = []);
        a.push(ix);
      }
      // pyMin - 0.82 flat: waterEmit never samples terrain (waterSurface does; hillside ponds use that).
      // 2 cm below waterSurface's -0.8 so overlapping bands z-fight less (S5/S7).
      const y = pyMin - 0.82;
      const vert0 = waterBuf.pos.length / 3;
      let placed = 0;
      for (const [iz, list] of rows) {
        list.sort((a, b) => a - b);
        for (let i = 0; i < list.length; ) {
          let j = i;
          while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
          const x0 = list[i] * c, x1 = (list[j] + 1) * c;
          const z0 = iz * c, z1 = (iz + 1) * c;
          const parts = uncoveredRects(x0, z0, x1, z1, prior);
          for (const p of parts) {
            emit(waterBuf, [[p[0], y, p[1]], [p[0], y, p[3]], [p[2], y, p[3]], [p[2], y, p[1]]],
                 col, [(p[0] + p[2]) / 2, y - 10, (p[1] + p[3]) / 2]);
            mine.push(p);
            placed++;
          }
          i = j + 1;
        }
      }
      if (placed && opts.id)
        diagnostics.emitted.push({ id: opts.id, required: !!opts.required,
                                   vertices: waterBuf.pos.length / 3 - vert0,
                                   water: true, runs: placed });
      if (!placed && opts.required)
        diagnostics.suppressed.push({ id: opts.id || "waterfield", required: true, reason: "no cell placed" });
      return placed;
    };
    // A basin around ONE station: ±halfLen metres of lap, gap0→gap1 outward.
    const waterField = (k, side, gap0, gap1, halfLen, cell, col, opts) => {
      const c = Math.max(4, cell || 12);
      const half = Math.max(1, Math.round(halfLen / ds));
      return waterEmit(waterRaster(k - half, k + half, side, gap0, gap1, c), c, col, opts);
    };
    const waterBand = (s0, s1, side, gap0, gap1, cell, col, opts) => {
      const c = Math.max(4, cell || 12);
      const k0 = Math.round(s0 * n) % n, k1 = Math.round(s1 * n) % n;
      // SceneryStructures.fullLap's test, inline: water.js loads in bare VM harnesses (#12687).
      const span = (k1 - k0) % n === 0 && Math.abs(s1 - s0) > 0.5 ? n - 1 : ((k1 - k0) + n) % n;
      return waterEmit(waterRaster(k0, k0 + span, side, gap0, gap1, c), c, col, opts);
    };
    return { waterSurface, waterField, waterBand };
  }

  return { create };
})();
Object.freeze(SceneryWater);
