/* Apex 26 — shared per-chunk lamp table bake (LampChunks). One backend-neutral
   home for "which baked track lamps reach which mesh chunk": GLXChunked binds
   each chunk's index list per draw, and WGX uploads the concatenated table to
   a storage buffer once per bake. Factored out of js/render/glx/chunked.js so
   the nearest-K selection, the cap formula, and the invalidation rule exist
   exactly once — the round-3 slot-remap and A/B-freeze bugs were both caused
   by a second hand-rolled copy of lamp logic drifting from the first. */
"use strict";

const LampChunks = (function () {

  // Per-chunk lamp cap. LightBudget.CHUNK (24), not MAX (48): each chunk binds
  // its own set and runs a full LIT loop per draw, so the cap is the
  // per-fragment cost knob. The player-facing PER-CHUNK LAMPS help and the
  // game.js rationale quote this number — change it there and they follow.
  // Eval-time read: tools/manifest.cjs HARD_EDGES (light-budget.js first).
  const CAP = LightBudget.CHUNK;
  // buildGrid's default extent bound: TLX's lampGridGridTex edge (tlx.js LG_G).
  const GRID_MAX = 256;

  // 0..1 knob -> effective cap. Verbatim the shipped GLX formula: a partial
  // knob shrinks the set (floor 8 keeps a chunk from losing its own lamp),
  // 0 and 1 both mean the full cap (0 never reaches here — the feature is off).
  // capMax (optional): the full cap instead of CAP — only TLX passes one, LightBudget.bakeChunk(), which
  // is CAP everywhere but an EXTREME `lightsHi` boot (HI_CHUNK 48). Absent, the formula is the shipped one.
  function capFor(knob, capMax) {
    const full = capMax > CAP ? capMax | 0 : CAP;
    return (knob > 0 && knob < 1) ? Math.max(8, Math.round(full * knob)) : full;
  }

  // Bake the whole table for one (lights, chunks, knob) triple. lights is the
  // flat stride-15 baked track set; chunks carry {min,max} AABBs. Returns
  //   lists   Int32Array per chunk — indices into lights, nearest first
  //   concat  Uint32Array — all lists back to back (the WGX storage layout)
  //   offsets/counts Uint32Array per chunk into concat
  // Deterministic: lamps are baked per track and chunk bounds never move, so
  // this is genuine build-time work — never a per-frame cull.
  function buildTable(lights, chunks, knob, capMax) {
    const cap = capFor(knob, capMax), n = (lights.length / 15) | 0, nc = chunks.length;
    const hi = capMax > CAP;   // lightsHi (only GfxHi bakes above CAP): rank by attenuation (GfxHi.hiKey), not distance
    const lists = new Array(nc);
    // Position and radius, packed and stripped of dead radii, in source order.
    // The chunk loop streams that list instead of gathering stride-15 floats
    // it will skip. The order is what the stable distance tie depends on.
    const live = new Int32Array(n), pack = new Float64Array(n * 4);
    let nLive = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 15, rad = lights[o + 6];
      if (!(rad > 0)) continue;
      const k = nLive * 4;
      pack[k] = lights[o]; pack[k + 1] = lights[o + 1]; pack[k + 2] = lights[o + 2]; pack[k + 3] = rad;
      live[nLive++] = i;
    }
    // Retain only the nearest cap, not an object for every reaching lamp. The
    // max-heap puts the farthest (latest source index on a tie) at the root;
    // sorting that bounded heap gives the old stable nearest-first order.
    const idx = new Int32Array(cap), dist = new Float64Array(cap);
    const worse = (a, b) => dist[a] > dist[b] || (dist[a] === dist[b] && idx[a] > idx[b]);
    const swap = (a, b) => { const i = idx[a], d = dist[a]; idx[a] = idx[b]; dist[a] = dist[b]; idx[b] = i; dist[b] = d; };
    const sink = (size) => {
      let p = 0;
      for (;;) {
        const l = p * 2 + 1, r = l + 1;
        let w = p;
        if (l < size && worse(l, w)) w = l;
        if (r < size && worse(r, w)) w = r;
        if (w === p) break;
        swap(p, w); p = w;
      }
    };
    let total = 0;
    for (let c = 0; c < nc; c++) {
      const ch = chunks[c];
      let m = 0;
      for (let j = 0; j < nLive; j++) {
        const k = j * 4, rad = pack[k + 3];
        // Frustum.aabbDist2 (js/render/shared/frustum.js): the same reach test the
        // chunk culls use, call-time so this module still evaluates alone.
        const d2 = Frustum.aabbDist2(ch.min, ch.max, pack[k], pack[k + 1], pack[k + 2]);
        if (!(d2 <= rad * rad)) continue;
        const i = live[j];
        const key = hi ? GfxHi.hiKey(d2, rad) : d2;
        if (m < cap) {
          let p = m++;
          idx[p] = i; dist[p] = key;
          while (p > 0) {
            const up = (p - 1) >> 1;
            if (!worse(p, up)) break;
            swap(p, up); p = up;
          }
        } else if (key < dist[0]) {
          // Source indices arrive in ascending order, so an equal-distance
          // newcomer always loses the stable tie, including Infinity.
          idx[0] = i; dist[0] = key; sink(m);
        }
      }
      for (let end = m - 1; end > 0; end--) { swap(0, end); sink(end); }
      const li = new Int32Array(m);
      for (let k = 0; k < m; k++) li[k] = idx[k];
      lists[c] = li; total += m;
    }
    const concat = new Uint32Array(total);
    const offsets = new Uint32Array(nc), counts = new Uint32Array(nc);
    let off = 0;
    for (let c = 0; c < nc; c++) {
      offsets[c] = off; counts[c] = lists[c].length;
      concat.set(lists[c], off); off += lists[c].length;
    }
    return { lists, concat, offsets, counts, cap };
  }

  // Re-cap an existing bake WITHOUT re-testing a single lamp.
  //
  // The cap can only ever TRUNCATE: `hits` was sorted nearest-first before the
  // cap was applied, and capFor() never exceeds CAP, so the list for cap N is
  // exactly the first N entries of the list baked at CAP. Slicing a sorted
  // prefix is precisely what buildTable already does with its `Math.min(cap,
  // hits.length)` — this is the same operation without the O(chunks x lamps)
  // distance tests and the per-chunk sort that produced the order.
  function _reCap(full, cap) {
    const nc = full.lists.length, lists = new Array(nc);
    let total = 0;
    for (let c = 0; c < nc; c++) {
      const src = full.lists[c], m = Math.min(cap, src.length);
      // slice(), not subarray() and not src itself (even at full length, #10216): a
      // view or the master would share the full bake's buffer, so any consumer
      // writing through it would corrupt the master copy. m <= cap
      // (CAP 24, or HI_CHUNK 48 under an EXTREME `lightsHi` TLX boot; #9145 row 6).
      lists[c] = src.slice(0, m);
      total += m;
    }
    const concat = new Uint32Array(total);
    const offsets = new Uint32Array(nc), counts = new Uint32Array(nc);
    let off = 0;
    for (let c = 0; c < nc; c++) {
      offsets[c] = off; counts[c] = lists[c].length;
      concat.set(lists[c], off); off += lists[c].length;
    }
    return { lists, concat, offsets, counts, cap };
  }

  // Cached bake. Keyed on the chunks array (WeakMap) plus the lights set: the
  // array IDENTITY and, because js/lighting/frame-lights.js refills ONE buffer
  // in place (a rebuild:true tuner edit — POOL RADIUS, LAMP DENSITY — changes
  // its length, positions and radii under the same identity), a snapshot of the
  // four lanes the bake reads (x, y, z, radius). Colour moves every flicker
  // frame and is not in the bake, so it never invalidates; the compare is
  // O(lamps), microseconds against a 25-37 ms bake.
  //
  // The knob is deliberately NOT part of that key. The PER-CHUNK LAMPS
  // slider is `step: 0.001` over 0..1 (js/lighting/knobs.js), so it has 1000
  // distinct values — but capFor() maps all of them onto at most 17 distinct
  // caps, and the bake depends on the knob ONLY through that cap. Keying on the
  // raw float would make dragging 0.300 -> 0.301 re-run the whole
  // O(chunks x lamps) bake — object literal per hit, Array.sort per chunk — to
  // produce a byte-identical table, once per input event, on the render thread
  // with the pass open. Measured first-on bake: 37.3 ms vegas / 25.9 ms
  // singapore (docs/PERF-FINDINGS.md), paid per frame during a drag. The
  // slider's help text promises the table is "baked once per track".
  const _cache = new WeakMap();
  // x, y, z, radius per lamp: the only lanes buildTable reads.
  function _snap(lights) {
    const n = (lights.length / 15) | 0, s = new Float64Array(n * 4);
    for (let i = 0, o = 0, k = 0; i < n; i++, o += 15, k += 4) {
      s[k] = lights[o]; s[k + 1] = lights[o + 1]; s[k + 2] = lights[o + 2]; s[k + 3] = lights[o + 6];
    }
    return s;
  }
  // NaN-safe: a lane that is NaN in both is unchanged.
  function _moved(s, lights) {
    const n = (lights.length / 15) | 0;
    if (s.length !== n * 4) return true;
    for (let i = 0, o = 0, k = 0; i < n; i++, o += 15, k += 4) {
      const x = lights[o], y = lights[o + 1], z = lights[o + 2], r = lights[o + 6];
      if ((s[k] !== x && (x === x || s[k] === s[k])) || (s[k + 1] !== y && (y === y || s[k + 1] === s[k + 1])) ||
          (s[k + 2] !== z && (z === z || s[k + 2] === s[k + 2])) || (s[k + 3] !== r && (r === r || s[k + 3] === s[k + 3]))) return true;
    }
    return false;
  }
  // A RE-PICKED CIRCUIT REUSES ITS BAKE. A rebuild (A -> B -> A) hands in NEW
  // chunk and light arrays, so the identity key above missed and the 25-37 ms
  // bake ran again (#6493 row 4). On that miss the bake is looked up by CONTENT:
  // every chunk's AABB and grid cell plus the lamp lanes, compared exactly, so
  // a geometry or lamp edit misses. Bound: the last CONTENT_MAX bakes.
  const CONTENT_MAX = 4, _content = [];
  function _boxes(chunks) {
    const s = new Float64Array(chunks.length * 8);
    for (let c = 0, k = 0; c < chunks.length; c++, k += 8) {
      const ch = chunks[c], mn = ch.min || [], mx = ch.max || [];
      s[k] = mn[0]; s[k + 1] = mn[1]; s[k + 2] = mn[2]; s[k + 3] = mx[0]; s[k + 4] = mx[1]; s[k + 5] = mx[2];
      s[k + 6] = ch.gx; s[k + 7] = ch.gz;
    }
    return s;
  }
  const _same = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && (a[i] === a[i] || b[i] === b[i])) return false;   // NaN-safe
    return true;
  };
  function _byContent(box, snap, fullCap) {
    for (let i = _content.length - 1; i >= 0; i--) {
      const e = _content[i];
      if (e.fullCap === fullCap && _same(e.box, box) && _same(e.snap, snap)) { _content.splice(i, 1); _content.push(e); return e; }   // most recent last
    }
    return null;
  }
  // capMax: see capFor (TLX's lightsHi bake). It is part of the key; the knob, through the cap, is not.
  // ONCE PER begin() (#9434): GLX and WGX resolve from every drawChunked (props, glass, terrain, road, env faces,
  // mirror), and _moved() is an O(lamps) scan whose answer cannot change inside one begin(): setFrame refills the
  // lamps before it. `tok` is the backend's per-begin() counter; with the same token and lights array the scan is
  // skipped. No token (TLX, tests) keeps the per-call check.
  function resolve(lights, chunks, knob, capMax, tok) {
    const fullCap = capFor(1, capMax), cap = capFor(knob, capMax);
    let e = _cache.get(chunks);
    if (!e || e.src !== lights || e.fullCap !== fullCap || (tok == null || e.tok !== tok) && _moved(e.snap, lights)) {
      const old = e, back = old && old.alt;
      // The set this chunks array had before the last one: a flood hold swaps the full set for the always-on
      // subset and back at the switch-on (#14720), which must not bake, however many other bakes came between.
      if (back && back.fullCap === fullCap && !_moved(back.snap, lights)) {
        e = back; e.src = lights; old.alt = null;
      } else {
        const snap = _snap(lights), box = _boxes(chunks), hit = _byContent(box, snap, fullCap);
        // Bake at the FULL cap once; every narrower cap is a prefix of it.
        const full = hit ? hit.full : buildTable(lights, chunks, 1, fullCap);
        e = { src: lights, snap, box, full, fullCap, cap: fullCap, table: full };
        if (!hit) { _content.push(e); if (_content.length > CONTENT_MAX) _content.shift(); }
      }
      if (old) { old.alt = null; e.alt = old; }
      _cache.set(chunks, e);
    }
    e.tok = tok;
    if (e.cap !== cap) { e.table = cap === fullCap ? e.full : _reCap(e.full, cap); e.cap = cap; }
    return e.table;
  }

  // ── Grid form, for a backend with no per-draw binding ──────────────────
  //
  // GLX binds each chunk's list per draw and WGX passes (offset, count) in its
  // per-draw uniform. THREE HAS NEITHER: every visible chunk is drawn from one
  // pooled mesh sharing ONE material, so there is nowhere to put a per-chunk
  // value. Checked in the vendored r185 rather than assumed —
  // `nodeUniformDrawId` is declared only when `object.isBatchedMesh` and set
  // only in the BatchedMesh branch of WebGLBackend._draw, so `drawIndex` reads
  // nothing at all from a plain Mesh.
  //
  // What three CAN do is read `positionWorld` — and the chunks are a regular XZ
  // grid (js/render/three/tlx-chunked.js bins each triangle by centroid into
  // `cell`-sized cells keyed `gx * 4096 + gz`), so a FRAGMENT can find its own
  // cell without anyone telling it which chunk it belongs to. This flattens the
  // per-chunk table into a dense (offset, count) image over the occupied cells,
  // which the shader samples with one texelFetch.
  //
  // THE ONE SEMANTIC DIFFERENCE, and it is deliberate: GLX/WGX resolve lamps
  // PER CHUNK, this resolves PER FRAGMENT. A triangle is binned by its centroid,
  // so one straddling a cell boundary lights from the neighbouring cell's set
  // beyond that line. That is arguably the better answer — the lamps used are
  // the ones near the PIXEL — but it is not bit-parity with the other two
  // backends, and docs/ARCHITECTURE.md §Cross-backend parity is where that is
  // argued rather than discovered.
  //
  // Returns { gw, gh, gx0, gz0, data, concat } — `data` is gw*gh*2 Uint32,
  // (offset, count) per cell into `concat`, zero where no chunk occupies it.
  // Cell (gx,gz) lives at ((gz - gz0) * gw + (gx - gx0)) * 2. Empty input gives
  // a 1x1 zero grid so a consumer always has a texture to bind.
  //
  // SHARED CELLS ARE MERGED, NOT OVERWRITTEN. TLX hands in the road, terrain
  // AND props chunk sets together, and all three bin onto the same world grid,
  // so one cell routinely holds two or three chunks. The grid has ONE slot per
  // cell; if the last writer won, every prop in a cell shared with terrain
  // would light from the TERRAIN chunk's lamp list (and lose the lamps that
  // reach only the prop's box — a floodlight mast's own lamps on a hillside
  // cell). A shared cell gets the UNION of its chunks' lists — round-robin
  // over the nearest-first lists so each chunk's nearest lamps come first,
  // de-duplicated, capped at the table's cap — appended to a copy of the
  // table's concat. `concat` is the table's own array when nothing collides.
  // maxW (optional, default GRID_MAX): an extent past it refuses unallocated.
  function buildGrid(table, chunks, maxW) {
    const nc = chunks.length;
    let gx0 = Infinity, gz0 = Infinity, gx1 = -Infinity, gz1 = -Infinity;
    for (let c = 0; c < nc; c++) {
      const ch = chunks[c];
      // A chunk with no grid cell cannot be placed. Skipping it is correct and
      // not silent: its cells stay count 0, so those fragments fall back to the
      // global lamp set exactly as they do today.
      if (!(ch.gx >= 0) || !(ch.gz >= 0)) continue;
      if (ch.gx < gx0) gx0 = ch.gx;
      if (ch.gx > gx1) gx1 = ch.gx;
      if (ch.gz < gz0) gz0 = ch.gz;
      if (ch.gz > gz1) gz1 = ch.gz;
    }
    if (!(gx1 >= gx0)) return { gw: 1, gh: 1, gx0: 0, gz0: 0, data: new Uint32Array(2), concat: table.concat };
    const gw = gx1 - gx0 + 1, gh = gz1 - gz0 + 1;
    // Refuse before allocating: one far-outlier chunk would size gw*gh arrays
    // that blitGrid / setLampGrid then throw away (gw/gh > the grid texture).
    // `data: null` with the true extent reads as "does not fit" downstream.
    const lim = maxW > 0 ? maxW : GRID_MAX;
    if (gw > lim || gh > lim) return { gw, gh, gx0, gz0, data: null, concat: table.concat, refused: true };
    const data = new Uint32Array(gw * gh * 2);
    // First chunk per cell (index + 1; 0 = empty), and the extra members of
    // any shared cell.
    const firstAt = new Int32Array(gw * gh);
    let shared = null;
    for (let c = 0; c < nc; c++) {
      const ch = chunks[c];
      if (!(ch.gx >= 0) || !(ch.gz >= 0)) continue;
      const cell = (ch.gz - gz0) * gw + (ch.gx - gx0), o = cell * 2;
      if (firstAt[cell]) {
        if (!shared) shared = new Map();
        let m = shared.get(cell);
        if (!m) { m = [firstAt[cell] - 1]; shared.set(cell, m); }
        m.push(c);
        continue;
      }
      firstAt[cell] = c + 1;
      data[o] = table.offsets[c];
      data[o + 1] = table.counts[c];
    }
    if (!shared) return { gw, gh, gx0, gz0, data, concat: table.concat };
    const cap = table.cap > 0 ? table.cap : CAP;
    const listOf = (c) => table.lists ? table.lists[c]
      : table.concat.subarray(table.offsets[c], table.offsets[c] + table.counts[c]);
    const extra = [];
    let off = table.concat.length;
    for (const [cell, members] of shared) {
      const seen = new Set(), out = [];
      for (let k = 0, more = true; more && out.length < cap; k++) {
        more = false;
        for (let j = 0; j < members.length && out.length < cap; j++) {
          const li = listOf(members[j]);
          if (k >= li.length) continue;
          more = true;
          const i = li[k];
          if (!seen.has(i)) { seen.add(i); out.push(i); }
        }
      }
      data[cell * 2] = off;
      data[cell * 2 + 1] = out.length;
      off += out.length;
      extra.push(out);
    }
    const concat = new Uint32Array(off);
    concat.set(table.concat);
    let w = table.concat.length;
    for (const out of extra) { concat.set(out, w); w += out.length; }
    return { gw, gh, gx0, gz0, data, concat };
  }

  /** Copy a grid from buildGrid() into a fixed-width texture buffer.
   *
   * TWO STRIDES, AND THEY ARE NOT THE SAME. `data` is packed at the grid's own
   * row stride `gw` — the occupied extent, which for a real circuit is a few
   * dozen cells. A texture row is `dstW` wide (256 on TLX), fixed. A straight
   * linear copy therefore lands row r of the bake at texel column r*gw instead
   * of row r, and a shader doing textureLoad(grid, ivec2(cx, cz)) reads every
   * row but the first from the wrong place — as zeros, so `count` is 0, `use`
   * is false, and the whole per-chunk lamp path silently falls back to the
   * global lamp set without a single symptom a log would show.
   *
   * THAT IS NOT HYPOTHETICAL: tsl-lit.js did exactly that, with a comment
   * asserting the strides matched. What misled it is two lines above in the
   * same function — the INDEX texture packs linearly and is correct, because it
   * uses its full width, so the shader's (k - row*IDXW, row) is the inverse of
   * a linear fill. This grid does not use its full width. Hence one shared
   * helper, next to the layout that defines the stride, rather than a copy loop
   * in each backend.
   *
   * `dst` is float pairs (RG); the caller has already refused a grid too big
   * for it (gw/gh > dstW), which is the only bound this needs. */
  function blitGrid(g, dst, dstW) {
    if (!g || !dst || !(dstW > 0)) return false;
    if (!(g.gw > 0) || !(g.gh > 0) || g.gw > dstW || g.gh > dstW) return false;
    for (let r = 0; r < g.gh; r++) {
      const src = r * g.gw * 2, out = r * dstW * 2;
      for (let x = 0; x < g.gw; x++) {
        dst[out + x * 2] = g.data[src + x * 2];
        dst[out + x * 2 + 1] = g.data[src + x * 2 + 1];
      }
    }
    return true;
  }

  return { CAP, capFor, buildTable, resolve, buildGrid, blitGrid };
})();
