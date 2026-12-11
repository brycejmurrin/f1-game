/* Apex 26 — SceneryPitBays: the cached garage-bay mesh SceneryPits seats.
   One typed mesh per livery, from GarageScene.buildStatic ({ props: "lite" }).
   pits.js calls bayMesh while it places the row. packBay and bayCacheSize
   stay on SceneryPits (it reads them while the IIFE evaluates) so the
   bay-cache test and the clip-audit prim counts do not move.
   LAZY_TRACK_BUILD and TRACK_VM, immediately before pits.js (#7927 m3c). */
const SceneryPitBays = (function () {
  "use strict";

  // One bay mesh per team, shared across circuits: the geometry is a function
  // of the livery only, and a session builds a handful of circuits. BOUNDED:
  // custom liveries, MY TEAM and legend fields mint new keys for the whole
  // session, so the oldest entry goes once the cache passes two grids' worth.
  const BAY_CACHE = new Map(), BAY_CACHE_MAX = 48;
  // The cached bay is TYPED: GarageScene.buildStatic returns plain double arrays. pos/nrm stay f64
  // (addMesh rotates them, and an f32 round-trip moved 1.4% of the uploaded floats by 1 ulp: desktop
  // output must not change), col is f32 (copied, never computed on: exact), mat u8 and idx u16/u32 are
  // lossless. A phone (mobileTier) keeps nothing between builds: the cache empties after each build.
  const narrow = (a, T) => (a ? T.from(a) : a);
  function packBay(m) {
    if (!m || !m.pos || !m.idx || typeof Float32Array === "undefined") return m;
    let hi = 0, mx = 0;
    for (let i = 0; i < m.idx.length; i++) if (m.idx[i] > hi) hi = m.idx[i];
    if (m.mat) for (let i = 0; i < m.mat.length; i++) if (m.mat[i] > mx) mx = m.mat[i];
    return { pos: narrow(m.pos, Float64Array), nrm: narrow(m.nrm, Float64Array), col: narrow(m.col, Float32Array),
             mat: narrow(m.mat, mx < 256 ? Uint8Array : Uint16Array), idx: narrow(m.idx, hi < 65536 ? Uint16Array : Uint32Array) };
  }
  const legacyLowTier = () => typeof GLX !== "undefined" && !!GLX && !!GLX.mobileTier;
  let _activeGfx = null;
  let _tracksBuildWrapped = false;
  function activeMobileTier() {
    if (_activeGfx && _activeGfx.mobileTier) return true;
    if (typeof G !== "undefined" && G && G.gfx && G.gfx.mobileTier) return true;
    return legacyLowTier();
  }
  function wrapSyncBuild(fn) {
    return function(def, opts) {
      _activeGfx = (opts && opts.gfx) || (typeof GLX !== "undefined" ? GLX : null);
      try { return fn.call(Tracks, def, opts); }
      finally { _activeGfx = null; }
    };
  }
  function ensureTracksBuildWrap() {
    if (_tracksBuildWrapped || typeof Tracks === "undefined") return;
    if (typeof Tracks.build !== "function") return;
    _tracksBuildWrapped = true;
    // Sync path only: buildPaced takes alive/onAbandon/budget/pace — a (def, opts) wrapper would drop them (#11067).
    Tracks.build = wrapSyncBuild(Tracks.build);
  }
  function bayMesh(rowEntry) {
    ensureTracksBuildWrap();
    if (typeof GarageScene === "undefined" || typeof GarageScene.buildStatic !== "function") return null;
    const key = rowEntry.team + "|" + rowEntry.col.join(",") + "|" + rowEntry.col2.join(",");
    let m = BAY_CACHE.get(key);
    if (!m) {
      // `props: "lite"`: the furniture that reads from the lane — tyre stacks
      // in the door corners and out on the apron, tool chests, the jack.
      m = packBay(GarageScene.buildStatic({ c1: rowEntry.col, c2: rowEntry.col2, accent: rowEntry.col2 }, { props: "lite" }));
      if (BAY_CACHE.size >= BAY_CACHE_MAX) BAY_CACHE.delete(BAY_CACHE.keys().next().value);
      BAY_CACHE.set(key, m);
    }
    return m;
  }
  function clearLowTier(mobileTier) {
    ensureTracksBuildWrap();
    const tier = mobileTier !== undefined ? !!mobileTier : activeMobileTier();
    if (tier) BAY_CACHE.clear();
  }

  return { packBay, bayMesh, bayCacheSize: () => BAY_CACHE.size, clearLowTier };
})();
Object.freeze(SceneryPitBays);
