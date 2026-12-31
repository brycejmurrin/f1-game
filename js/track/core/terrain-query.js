/* Apex 26 — terrain height queries over a built track: terrainY, the 8 m cell grid behind it, and the
   tallest-prop measures (propTop / instTop) the shadow anchor reads. Moved verbatim from tracks.js (#7927 m1);
   Tracks.terrainY stays the public entry and forwards here. LAZY_TRACK_BUILD + TRACK_VM: nothing reads it at
   eval, and every caller holds a built track (terrainGeo), which only exists after ensureScenery. */
const TrackTerrainQuery = (function () {
  "use strict";
  // Math through a local, as tracks.js had it (the track VM hands the build a host-context Math).
  const __M = Math;
  // Inclusion margin of terrainY, in metres of world distance from a triangle
  // edge (a barycentric slack scales with the triangle and bridged a 1 m gap
  // between two 100 m rects). Covers float cracks at shared edges and no more.
  const TRI_EPS = 0.01;
  // MEMO. A circuit switch drops the built world but the same id / night /
  // gridSlots / detail rebuilds the same terrain CSR — ~474 ms over four cold
  // builds in the race-entry hunt. Only the compact typed arrays are kept (not
  // a second terrain mesh); a hit re-binds geo to this track's terrainGeo.
  // The live track owns its grid and the memo holds FREED tracks' (#15008 X2): retainGrid (Tracks.free)
  // hands the arrays over and a hit takes them back out, so nothing is copied. The game frees B before it
  // builds A again, so A→B→A needs two rows between worlds; once the live track has a grid, one is dropped
  // (terrainGrid): two grids in all. The build worker never frees a track, so it keeps none (it transfers the
  // arrays to the page, which would empty a row that shared them).
  const MEMO_MAX = 2;
  const _gridMemo = [];
  const detachGrid = (G) => ({
    mnx: G.mnx, mnz: G.mnz, mxx: G.mxx, mxz: G.mxz, nx: G.nx, nz: G.nz, cell: G.cell,
    start: G.start, list: G.list, lo: G.lo,
    terrPos: G.geo.pos.length, terrIdx: G.geo.idx.length,
  });
  const attachGrid = (m, g) => {
    if (m.terrPos !== g.pos.length || m.terrIdx !== g.idx.length) return null;
    return {
      mnx: m.mnx, mnz: m.mnz, mxx: m.mxx, mxz: m.mxz, nx: m.nx, nz: m.nz, cell: m.cell,
      start: m.start, list: m.list, lo: m.lo,
      geo: g,
    };
  };
  const takeRow = (key) => {
    const i = _gridMemo.findIndex((m) => m.key === key);
    return i >= 0 ? _gridMemo.splice(i, 1)[0] : null;
  };
  function retainGrid(track) {
    const G = track._terrGrid, key = track._buildMemoKey;
    if (!key || !G || !G.geo || !G.geo.pos || !G.geo.idx) return;
    takeRow(key);   // one row per key (#15008 X3)
    _gridMemo.unshift({ key, grid: detachGrid(G) });
    _gridMemo.length = Math.min(_gridMemo.length, MEMO_MAX);
  }
  // 8 m cells (~14 triangles each, 50 at 24 m) as a flat, transferable CSR
  // (start/list; build-worker.js posts it). lo[k]: a floor under every height
  // terrainY can return in cell k (_triLo of each listed triangle).
  function terrainGrid(track) {
    const g = track.terrainGeo;
    if (!g || !g.pos || !g.idx) return null;
    if (track._terrGrid && track._terrGrid.geo === g) {
      if (_gridMemo.length >= MEMO_MAX) _gridMemo.length = MEMO_MAX - 1;   // the live grid is the other one
      return track._terrGrid;
    }
    const key = track._buildMemoKey;
    if (key) {
      const row = takeRow(key);   // out of the memo, hit or not: this track is about to own a grid for the key
      const grid = row && track._buildMemoCache ? attachGrid(row.grid, g) : null;
      if (grid) { track._terrGrid = grid; return grid; }
    }
    const pos = g.pos, idx = g.idx, CELL = 8;
    let mnx = Infinity, mnz = Infinity, mxx = -Infinity, mxz = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i] < mnx) mnx = pos[i]; if (pos[i] > mxx) mxx = pos[i];
      if (pos[i + 2] < mnz) mnz = pos[i + 2]; if (pos[i + 2] > mxz) mxz = pos[i + 2];
    }
    if (!isFinite(mnx)) return null;
    const nx = Math.max(1, Math.ceil((mxx - mnx) / CELL));
    const nz = Math.max(1, Math.ceil((mxz - mnz) / CELL));
    const nc = nx * nz, start = new Int32Array(nc + 1), lo = new Float64Array(nc).fill(Infinity);
    const rng = new Int32Array(idx.length / 3 * 4);   // per triangle i0 i1 j0 j1: counted, then filled
    for (let t = 0, r = 0; t < idx.length; t += 3, r += 4) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const x0 = __M.min(pos[a], pos[b], pos[c]) - TRI_EPS, x1 = __M.max(pos[a], pos[b], pos[c]) + TRI_EPS;
      const z0 = __M.min(pos[a + 2], pos[b + 2], pos[c + 2]) - TRI_EPS;
      const z1 = __M.max(pos[a + 2], pos[b + 2], pos[c + 2]) + TRI_EPS;
      const i0 = rng[r] = __M.max(0, __M.floor((x0 - mnx) / CELL)), i1 = rng[r + 1] = __M.min(nx - 1, __M.floor((x1 - mnx) / CELL));
      const j0 = rng[r + 2] = __M.max(0, __M.floor((z0 - mnz) / CELL)), j1 = rng[r + 3] = __M.min(nz - 1, __M.floor((z1 - mnz) / CELL));
      const tl = _triLo(pos, a, b, c);
      for (let j = j0; j <= j1; j++) for (let k = j * nx + i0, e = j * nx + i1; k <= e; k++) { start[k + 1]++; if (tl < lo[k]) lo[k] = tl; }
    }
    const list = TrackSpline.packRectBuckets(nx, start, rng, Uint32Array, 3);
    track._terrGrid = { geo: g, mnx, mnz, mxx, mxz, nx, nz, cell: CELL, start, list, lo };
    return track._terrGrid;
  }
  // The lowest height _triY can return: the lowest vertex, less the dip of each
  // barycentric to -TRI_EPS / altitude (altitude = 2A / edge): at most (maxY -
  // minY) * TRI_EPS * perimeter / 2A, and perimeter <= sqrt(3 * sum of edge^2)
  // (one sqrt, still a floor). 1e-6 m covers rounding.
  function _triLo(pos, a, b, c) {
    const v0x = pos[c] - pos[a], v0z = pos[c + 2] - pos[a + 2], v1x = pos[b] - pos[a], v1z = pos[b + 2] - pos[a + 2];
    const d00 = v0x * v0x + v0z * v0z, d01 = v0x * v1x + v0z * v1z, d11 = v1x * v1x + v1z * v1z;
    const den = d00 * d11 - d01 * d01; if (__M.abs(den) < 1e-9) return Infinity;
    const ya = pos[a + 1], yb = pos[b + 1], yc = pos[c + 1], mn = __M.min(ya, yb, yc), dy = __M.max(ya, yb, yc) - mn;
    return dy > 0 ? mn - dy * TRI_EPS * __M.sqrt(3 * (d00 + d11 + (d00 + d11 - 2 * d01)) / den) - 1e-6 : mn - 1e-6;
  }
  // terrainGrid cell holding (x, z), or -1 off the grid (terrainY answers null there).
  function terrainCell(G, x, z) {
    if (!(x >= G.mnx - TRI_EPS && z >= G.mnz - TRI_EPS && x <= G.mxx + TRI_EPS && z <= G.mxz + TRI_EPS)) return -1;
    // The exact maximum edge floors one cell past the grid when the extent is a whole number of cells.
    const i = __M.min(G.nx - 1, __M.max(0, __M.floor((x - G.mnx) / G.cell)));
    const j = __M.min(G.nz - 1, __M.max(0, __M.floor((z - G.mnz) / G.cell)));
    return j * G.nx + i;
  }

  // Height of the tallest prop above ITS OWN ground (terrainY): the car passing
  // it is on that ground too, so this — not the altitude over the lowest road
  // point, which read 1159 m at Monaco's cliffs — is how far up the sun axis a
  // caster sits from the shadow anchor. Props off the terrain (far backdrop,
  // outside every shadow box) are skipped. Pruned by the vertex's terrain cell
  // floor (terrainGrid lo): terrainY runs only for a vertex that could still beat the best so far.
  function propTop(track, propsGeo) {
    const G = terrainGrid(track), p = propsGeo && propsGeo.pos;
    if (!G || !p || !p.length) return 0;
    let best = 0;
    for (let i = 0; i < p.length; i += 3) {
      const y = p[i + 1], k = terrainCell(G, p[i], p[i + 2]);
      if (k < 0 || !(y - G.lo[k] > best)) continue;
      const g = terrainY(track, p[i], p[i + 2]);
      if (g != null && y - g > best) best = y - g;
    }
    return best;
  }
  // The same measure for instanced batches (graph.batches(): column-major
  // placement matrices over one model geo): each instance's top is its origin
  // height plus the model's local AABB through the matrix's Y row (exact for
  // an upright placement, an upper bound when tilted), above the ground at the
  // instance origin. 8 corners per instance: Vegas alone has ~22k.
  function instTop(track, batches) {
    const G = terrainGrid(track);
    if (!G || !batches) return 0;
    let best = 0;
    for (const b of batches) {
      const p = b && b.geo && b.geo.pos, M = b && b.matrices;
      if (!p || !p.length || !M) continue;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < mn[a]) mn[a] = p[i]; if (p[i] > mx[a]) mx[a] = p[i]; }
      for (let k = 0; k + 15 < M.length; k += 16) {
        // Per axis, the larger of the two extents' contributions is the corner max.
        let hi = 0;
        for (let a = 0; a < 3; a++) hi += __M.max(M[k + 1 + 4 * a] * mn[a], M[k + 1 + 4 * a] * mx[a]);
        const y = M[k + 13] + hi, c = terrainCell(G, M[k + 12], M[k + 14]);
        if (c < 0 || !(y - G.lo[c] > best)) continue;
        const g = terrainY(track, M[k + 12], M[k + 14]);
        if (g != null && y - g > best) best = y - g;
      }
    }
    return best;
  }
  function terrainY(track, x, z) {
    const g = track.terrainGeo; if (!g) return null;
    const pos = g.pos, idx = g.idx; let best = null;
    const G = terrainGrid(track);
    if (G) {
      const k = terrainCell(G, x, z);
      if (k < 0) return null;
      for (let n = G.start[k], e = G.start[k + 1]; n < e; n++) {
        const t = G.list[n];
        best = _triY(pos, idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3, x, z, best);
      }
      return best;
    }
    for (let t = 0; t < idx.length; t += 3) {
      best = _triY(pos, idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3, x, z, best);
    }
    return best;
  }

  function _triY(pos, a, b, c, x, z, best) {
    const ax = pos[a], az = pos[a + 2], bx = pos[b], bz = pos[b + 2], cx = pos[c], cz = pos[c + 2];
    const v0x = cx - ax, v0z = cz - az, v1x = bx - ax, v1z = bz - az, v2x = x - ax, v2z = z - az;
    const d00 = v0x * v0x + v0z * v0z, d01 = v0x * v1x + v0z * v1z, d11 = v1x * v1x + v1z * v1z, d20 = v2x * v0x + v2z * v0z, d21 = v2x * v1x + v2z * v1z;
    const den = d00 * d11 - d01 * d01; if (__M.abs(den) < 1e-9) return best;
    const u = (d11 * d20 - d01 * d21) / den, vv = (d00 * d21 - d01 * d20) / den;
    // Barycentric slack = TRI_EPS / (that vertex's altitude); altitude = 2A / opposite edge, 2A = sqrt(den).
    const tA = __M.sqrt(den), w = 1 - u - vv;
    if (u * tA < -TRI_EPS * __M.sqrt(d11) || vv * tA < -TRI_EPS * __M.sqrt(d00)
        || w * tA < -TRI_EPS * __M.sqrt((v0x - v1x) * (v0x - v1x) + (v0z - v1z) * (v0z - v1z))) return best;
    const y = pos[a + 1] + u * (pos[c + 1] - pos[a + 1]) + vv * (pos[b + 1] - pos[a + 1]);
    return best === null || y > best ? y : best;
  }

  // terrainGrid stays internal (#12402): nothing outside this file read it.
  return Object.freeze({ terrainY, propTop, instTop, retainGrid });
})();
