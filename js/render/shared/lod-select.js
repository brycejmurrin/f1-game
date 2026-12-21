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
 * d the eye's distance to the cell AABB. `bandTo` (optional) widens it to the range band..bandTo. `share` (optional,
 * from attach) is one per-cell band decision for TWIN batches (same placements, same order, so index-aligned cells):
 * the first batch culled from an eye decides each cell, the others reuse it, so a tree is never drawn twice or not at
 * all at a band edge.
 * KINDS (LodKinds, #6547 step 9) are the declared kinds and attach() hangs a kind's lod on a built batch; both are
 * read only at detail >= 1 (tracks.js passes no detail hooks at 0), so detail 0 draws exactly what it did.
 * The REFERENCE VIEW is the iPhone 15 chase camera: 393 CSS px tall at 3× (1179 device px) and 60° vertical
 * (FieldLod's lens reference). fromMetres(r, m) turns an existing metre cut into its px threshold there, so at
 * that view a band cut IS the metre cut. Hysteresis is FieldLod's ±10 % of distance.
 */
"use strict";

var LodSelect = (function () {
  const REF = Object.freeze({ hPx: 393 * 3, fovY: Math.PI / 3, tanHalf: Math.tan(Math.PI / 6) });
  const HYST_IN = 1 / 0.9, HYST_OUT = 1 / 1.1;   // finer only inside -10 % of the distance, coarser only past +10 %
  // One per-cell band decision for a kind's twin batches (attach) or for one view of them (forView).
  // vis/vAt/vStamp/vKey: the twins' shared per-cell cull verdict (#14259 L1, see visKeyed); members: the twins'
  // index-aligned cell lists; ub: their per-cell union boxes (null while one list is known).
  const freshShare = (n) => ({ at: new Int32Array(n), prev: new Int8Array(n).fill(-1), ex: NaN, ey: NaN, ez: NaN, k: NaN, stamp: 0,
    vis: new Uint8Array(n), vAt: new Int32Array(n), vStamp: 0, vKey: new Float64Array(30).fill(NaN), vFn: null, members: [], ub: null, ubDirty: false });

  // ---- THE TWIN CULL (#14259 L1). Twins cull the same index-aligned cells from the same eye in one frame, so one
  // frustum + radial verdict per cell serves both. Their boxes differ (pine_lod1 is smaller than pine_lod0), so the
  // verdict is taken on the per-cell UNION box: conservative for each twin (the tests are monotone in the box), never
  // dropping a cell either twin's own box keeps, whichever culls first. One known list = its own boxes, exactly today.
  const MAX_MEMBERS = 4;   // a stale registry share (identical placements, an older build) keeps at most this many
  function addMember(sh, cells) {
    const ms = sh.members;
    if (ms.indexOf(cells) >= 0) return;
    ms.push(cells);
    if (ms.length > MAX_MEMBERS) ms.shift();
    sh.ubDirty = true;   // built lazily, at the next cull (attach can run before the cells carry boxes)
  }
  function buildUnion(sh) {
    sh.ubDirty = false;
    sh.vStamp = (sh.vStamp + 1) | 0 || 1;   // the boxes changed: no verdict carries over
    const ms = sh.members;
    if (ms.length < 2) { sh.ub = null; return; }
    const n = sh.at.length, ub = sh.ub && sh.ub.length === n ? sh.ub : new Array(n);
    for (let ci = 0; ci < n; ci++) {
      const b = ub[ci] || (ub[ci] = { mn: [0, 0, 0], mx: [0, 0, 0] });
      for (let a = 0; a < 3; a++) { b.mn[a] = Infinity; b.mx[a] = -Infinity; }
      for (let m = 0; m < ms.length; m++) {
        const c = ms[m][ci];
        for (let a = 0; a < 3; a++) {
          if (c.mn[a] < b.mn[a]) b.mn[a] = c.mn[a];
          if (c.mx[a] > b.mx[a]) b.mx[a] = c.mx[a];
        }
      }
    }
    sh.ub = ub;
  }
  /** Re-key the share's verdict on this cull's planes, eye, budget and test; true when the cache may serve. */
  function visKeyed(sh, cells, planes, fn, eye, cd, fog) {
    if (!planes || cells.length !== sh.at.length) return false;
    if (sh.members.indexOf(cells) < 0) addMember(sh, cells);
    if (sh.ubDirty) buildUnion(sh);
    const key = sh.vKey;
    let same = sh.vFn === fn, o = 0;
    for (let pi = 0; pi < 6; pi++) {
      const p = planes[pi];
      for (let j = 0; j < 4; j++, o++) if (key[o] !== p[j]) { same = false; key[o] = p[j]; }
    }
    const f0 = fog ? fog[0] : 0, f1 = fog ? fog[1] : 0;
    if (key[24] !== eye[0] || key[25] !== eye[1] || key[26] !== eye[2] || key[27] !== cd || key[28] !== f0 || key[29] !== f1) {
      same = false; key[24] = eye[0]; key[25] = eye[1]; key[26] = eye[2]; key[27] = cd; key[28] = f0; key[29] = f1;
    }
    if (!same) { sh.vFn = fn; sh.vStamp = (sh.vStamp + 1) | 0 || 1; }
    return true;
  }

  /** Projected size in px of radius r at distance d, for a view hPx tall with tan(fovY/2) = tanHalf. */
  function pxAt(r, d, hPx = REF.hPx, tanHalf = REF.tanHalf) {
    return r * hPx / (2 * tanHalf * Math.max(1e-3, d));
  }
  /** The px threshold a metre cut of radius r becomes at the reference view. */
  function fromMetres(r, m) { return pxAt(r, m); }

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
  function reach() { return typeof PerfGov !== "undefined" && PerfGov.lodReach ? PerfGov.lodReach() : 1; }
  const counts = Object.create(null);
  // #14259 L2: select() tallies band indices here (no string key per cell) and folds them into counts once per call.
  let tally = new Int32Array(8);
  function histogram(reset) {
    const sample = { ...counts };
    if (reset) for (const key in counts) counts[key] = 0;
    return sample;
  }

  function select(planes, cells, ks, aabbInFrustum, eye, cd, fog, lod, view, reachScale = 1) {
    const radial = !!eye && (cd > 0 || !!(fog && fog[0] > 0));
    const banded = !!eye && !!lod && !!lod.bands && lod.bands.length > 1;
    const k = banded ? viewK(view) * lod.r * reachScale : 0;
    const hi = banded && lod.bandTo != null ? lod.bandTo : banded ? lod.band : 0;
    const sh = banded && lod.share && lod.share.at.length === cells.length ? lod.share : null;
    const history = sh || lod;
    if (banded && history.reach !== reachScale) {
      if (history.prev && history.reach !== undefined) history.prev.fill(-1);
      history.reach = reachScale;
      if (sh) sh.k = NaN;
    }
    if (sh && (sh.ex !== eye[0] || sh.ey !== eye[1] || sh.ez !== eye[2] || sh.k !== k)) {
      sh.ex = eye[0]; sh.ey = eye[1]; sh.ez = eye[2]; sh.k = k; sh.stamp = (sh.stamp + 1) | 0 || 1;
    }
    const prev = sh ? sh.prev : banded ? lod.prev : null;
    const shared = !!sh && visKeyed(sh, cells, planes, aabbInFrustum, eye, cd, fog);
    const ub = shared ? sh.ub : null, vs = shared ? sh.vStamp : 0;
    const tallied = banded && lod.band === 0 && !!lod.kind && !lod.view;   // a forView pass (the mirror) is not the main view's sample (#10470)
    if (tallied && tally.length < lod.bands.length) tally = new Int32Array(lod.bands.length);
    let kN = 0;
    for (let ci = 0, cn = cells.length; ci < cn; ci++) {
      const c = cells[ci];
      if (shared && sh.vAt[ci] === vs) {
        if (!sh.vis[ci]) continue;
      } else {
        const bx = ub ? ub[ci] : c;
        const ok = aabbInFrustum(planes, bx.mn, bx.mx) && !(radial && Frustum.radialCulled(bx.mn, bx.mx, eye[0], eye[1], eye[2], cd, fog));
        if (shared) { sh.vis[ci] = ok ? 1 : 0; sh.vAt[ci] = vs; }
        if (!ok) continue;
      }
      if (banded) {
        let b;
        if (sh && sh.at[ci] === sh.stamp) b = prev[ci];
        else {
          const d = Math.sqrt(Frustum.aabbDist2(c.mn, c.mx, eye[0], eye[1], eye[2]));
          b = bandIndex(lod.bands, k / Math.max(1e-3, d), prev ? prev[ci] : -1);
          if (prev) prev[ci] = b;
          if (sh) sh.at[ci] = sh.stamp;
        }
        if (tallied) tally[b]++;
        if (b < lod.band || b > hi) continue;
      }
      ks[kN++] = ci;
    }
    if (tallied) {
      for (let i = 0, n = lod.bands.length; i < n; i++) {
        if (!tally[i]) continue;
        const key = lod.bands[i].band;
        counts[key] = (counts[key] || 0) + tally[i];
        tally[i] = 0;
      }
    }
    return kN;
  }

  // ---- LodKinds (#6547 step 9): the declared kinds. One home; TLX and GLX read them through select(). ----------------
  // r: the kind's radius in metres (the px of a cell is r projected at its distance). bands: finest first, each cut
  // written as the metre distance it is at the reference view (fromMetres), the last 0. match: which built batches
  // the kind owns (a graph.batches() record) and the band range each draws; null = not this kind's. minDetail: the
  // first desktop DETAIL level (js/track/scenery/detail.js) that draws it banded; below it nothing is attached.
  const band = (name, r, m) => Object.freeze({ band: name, px: m > 0 ? fromMetres(r, m) : 0 });
  // Trees: the pack's pine (9.8 m tall, sizeM in assets/pack/manifest.json). treesHi stamps pine_lod0 near the road;
  // its pine_lod1 twin (same placements) takes over past 160 m and the pair is culled past 700 m (~4 px at the
  // reference view). The procedural band is where the graph's procedural trees stand; they declare no match yet,
  // so they keep today's draw (the band cut still bounds pine_lod0, which draws through it).
  const TREE_R = 4.9;
  const TREE = Object.freeze({
    name: "tree", r: TREE_R, minDetail: 1,
    bands: Object.freeze([band("lod0", TREE_R, 60), band("procedural", TREE_R, 160), band("lod1", TREE_R, 700), band("cull", TREE_R, 0)]),
    match: (rec) => (/^mesh:pine_lod0(\||$)/.test(rec.model) ? [0, 1] : /^mesh:pine_lod1(\||$)/.test(rec.model) ? [2, 2] : null),
  });
  // The EXTREME crowd (crowd3d figures, js/track/scenery/detail.js): ~0.5 m of a seated figure is under 2 px at the
  // reference view past 250 m, where the figure batch's cells are culled (the stand body stays).
  const CROWD_R = 0.5;
  // shadow false: no sun / lamp map caster (castsShadow). A ~0.5 m figure under a stand roof casts nothing a player
  // sees, and its 36 batches (18 models x colored/fixed at silverstone EXTREME) were 36 caster draws (#13714).
  const CROWD = Object.freeze({
    name: "crowd", r: CROWD_R, minDetail: 2, shadow: false,
    bands: Object.freeze([band("figure", CROWD_R, 250), band("cull", CROWD_R, 0)]),
    match: (rec) => (String(rec.model).startsWith("crowd-fig|") ? [0, 0] : null),
  });
  const KINDS = Object.freeze({ tree: TREE, crowd: CROWD });

  /**
   * Hang a declared kind's lod on a built instanced batch (tracks.js, after createInstancedBatch; detail >= 1 only).
   * rec is its graph.batches() record, level the build's detail level, reg a Map the caller keeps for one build: twin
   * batches of a kind (same instance count and placements) share one per-cell band decision through it. Returns the
   * kind's name, or null when nothing was attached (no kind, level under its minDetail, no cells).
   */
  function attach(batch, rec, level, reg) {
    if (!batch || !rec || !batch.cells || !(level >= 1)) return null;
    for (const name in KINDS) {
      const kind = KINDS[name];
      if (level < kind.minDetail) continue;
      const range = kind.match(rec);
      if (!range) continue;
      const n = batch.cells.length, m = rec.matrices;
      const sig = m && m.length >= 16 ? `${name}|${rec.count}|${n}|${m[12]},${m[13]},${m[14]}` : null;
      let share = sig && reg ? reg.get(sig) : null;
      // A crowd's fixed and tinted pieces share a band. A second tinted
      // batch, e.g. after a rebuild, must not inherit the old stand's pick.
      const fixed = kind === CROWD && String(rec.model).startsWith("crowd-fig|fixed|");
      if (share && kind === CROWD && share.fixed === fixed) share = null;
      if (!share) {
        share = freshShare(n);
        if (kind === CROWD) share.fixed = fixed;
        if (sig && reg) reg.set(sig, share);
      } else if (kind === CROWD) reg.delete(sig);   // the pair now owns its history
      if (n === share.at.length) addMember(share, batch.cells);   // the twin cull's union boxes know both from the start
      // A finest batch built WITHOUT its coarse twin (rec.twin === false) draws every band but the cull itself.
      const to = range[0] === 0 && rec.twin === false ? Math.max(range[1], kind.bands.length - 2) : range[1];
      batch.lod = { r: kind.r, bands: kind.bands, band: range[0], bandTo: to, prev: share.prev, share, kind: name };
      return name;
    }
    return null;
  }

  /**
   * The shadow pass's caster gate (shadow-pass.js _castPropBatchesShadow). False for a coarse LOD twin (band > 0: it
   * only ever stands beside its band-0 twin, which casts the one shadow, #10469), for a kind declared shadow:false,
   * and for a crowd-figure batch with no lod attached (TLX marks it batch.crowd; a crowd3d build under minDetail).
   */
  function castsShadow(batch) {
    if (!batch) return false;
    if (batch.crowd === true) return false;
    const lod = batch.lod;
    if (!lod) return true;
    if (lod.band > 0) return false;
    const kind = lod.kind ? KINDS[lod.kind] : null;
    return !(kind && kind.shadow === false);
  }

  // THE BACKEND SEAM. tracks.js cannot attach where the batch is made: a worker build records createInstancedBatch and
  // the page replays it (build-client.js), and LodSelect is not in the worker. So tracks.js puts a plain spec in the
  // batch's opts (`opts.lod = { model, count, level, twin, coarse }`, structured-clone safe) and the backend that made
  // the real batch calls attachOpts once its cells exist. One registry for the page: twins of a build are made back
  // to back, and a stale entry of an older build only shares a band decision with a batch of identical placements.
  const _reg = new Map();
  function attachOpts(batch, opts) {
    const s = opts && opts.lod;
    if (!s || !batch || !batch.cells) return null;
    if (_reg.size > 256) _reg.clear();
    return attach(batch, { model: s.model, count: s.count, twin: s.twin, matrices: batch.srcMatrices }, s.level, _reg);
  }
  // PER-VIEW HISTORY (#10216 member 2). A batch's lod carries the hysteresis (prev, share) of ONE view. A second view
  // that culls the same batch in the same frame (GLX's rear-view mirror) would otherwise seed the main view's prev
  // and stamp its share with the mirror eye. forView(lod, key) is that lod with its own prev and share, made once per
  // (lod, key) and kept on the lod; twins that share a decision in the main view share the keyed one too (the keyed
  // share hangs on the main share). No key (the main view) returns lod itself.
  function forView(lod, key) {
    if (!lod || !key) return lod;
    const views = lod.views || (lod.views = Object.create(null));
    if (views[key]) return views[key];
    let share = null;
    if (lod.share) {
      const sv = lod.share.views || (lod.share.views = Object.create(null));
      share = sv[key] || (sv[key] = freshShare(lod.share.at.length));
    }
    const prev = share ? share.prev : lod.prev ? new Int8Array(lod.prev.length).fill(-1) : null;
    const v = { r: lod.r, bands: lod.bands, band: lod.band, bandTo: lod.bandTo, prev, share, kind: lod.kind, view: key };
    return (views[key] = v);
  }
  /** Fill view { hPx, tanHalf } from a projection matrix (column-major, proj[5] = 1/tan(fovY/2)) and a buffer height. */
  function viewOf(view, proj, hPx) {
    view.hPx = hPx > 0 ? hPx : 0; view.tanHalf = proj && proj[5] > 0 ? 1 / proj[5] : 0;
    return view;
  }

  return Object.freeze({ REF, pxAt, fromMetres, bandIndex, select, reach, histogram, KINDS, attach, attachOpts, castsShadow, viewOf, forView });
})();
