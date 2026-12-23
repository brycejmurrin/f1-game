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
  // The build's own tier arrives as clearLowTier's argument (build-props passes its gfx's mobileTier, #12437 M2);
  // with none, the game's backend, then the GLX global, decides.
  function activeMobileTier() {
    if (typeof G !== "undefined" && G && G.gfx && G.gfx.mobileTier) return true;
    return legacyLowTier();
  }
  function bayMesh(rowEntry) {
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
    const tier = mobileTier !== undefined ? !!mobileTier : activeMobileTier();
    if (tier) BAY_CACHE.clear();
  }

  // The rooms (#14456): seat() notes each bay's vertices and door plane while pits.js places the row; split()
  // moves the triangles wholly behind a door plane out of the props into their own mesh, drawn only when
  // shown() says so. track.pitBays = { door: x, z of the door's foot and its outward normal, per bay }.
  const DOOR_EPS = 1e-6;
  function seat(track, mesh, v0, at, depth) {
    const R = track.pitBays || (track.pitBays = { door: [], src: [] }), nv = mesh.pos.length / 3, room = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) room[v] = mesh.pos[v * 3 + 2] <= depth / 2 + DOOR_EPS ? 1 : 0;
    const nx = Math.sin(at.rotY), nz = Math.cos(at.rotY);
    R.door.push(at.x + nx * depth / 2, at.z + nz * depth / 2, nx, nz);
    R.src.push({ v0, room });
  }
  // After the hidden-face strip and before compact(): the vertex ids are still the emitter's. Returns the rooms'
  // geometry (the columns are shared until compact() copies the used vertices), or null with the props untouched.
  function split(track, geo) {
    const R = track.pitBays, src = R && R.src;
    if (!src || !src.length || !geo.idx || !geo.idx.length) return null;
    const V = geo.pos.length / 3, room = new Uint8Array(V), idx = geo.idx;
    for (const s of src) if (s.v0 + s.room.length <= V) room.set(s.room, s.v0);
    let n = 0;
    const inRoom = (i) => room[idx[i]] && room[idx[i + 1]] && room[idx[i + 2]];
    for (let i = 0; i < idx.length; i += 3) if (inRoom(i)) n += 3;
    if (!n) return null;
    const make = (len) => (Array.isArray(idx) ? new Array(len) : new idx.constructor(len));
    const rooms = make(n), rest = make(idx.length - n);
    for (let i = 0, a = 0, b = 0; i < idx.length; i += 3) {
      if (inRoom(i)) { rooms[a++] = idx[i]; rooms[a++] = idx[i + 1]; rooms[a++] = idx[i + 2]; }
      else { rest[b++] = idx[i]; rest[b++] = idx[i + 1]; rest[b++] = idx[i + 2]; }
    }
    geo.idx = rest;
    return { pos: geo.pos, nrm: geo.nrm, col: geo.col, mat: geo.mat, idx: rooms };
  }

  // The build's one call: the rooms' own geometry, compacted, or null (`geo` null: the audit harness keeps one buffer).
  function rooms(track, geo, keep) {
    const g = geo && split(track, geo);
    if (track.pitBays) track.pitBays.src = null;
    if (g) { g._keepPositions = g._keepFullGeometry = keep; TrackHiddenFaces.compact(g); }
    return (track.baysGeo = g || null);
  }
  // The rooms light from the props' cells they stand in (TLX lamp grid), so drawing or skipping them never changes a
  // cell's lamps: each props cell grows to the box it had with the rooms in it, and the rooms keep no cells. Once per
  // handle and on the page: a worker build's handles are tokens until the page uploads them. GLX/WGX have no lampCells.
  const NO_CELLS = Object.freeze([]);
  function joinLampCells(props, bays) {
    if (!bays || !bays.chunks || bays.lampCells === undefined || bays.lampCells === NO_CELLS || !props || !props.chunks) return;
    const cells = (props.lampCells || props.chunks).map((c) => ({ min: Array.from(c.min), max: Array.from(c.max), gx: c.gx, gz: c.gz }));
    for (const r of bays.lampCells || bays.chunks) {
      const c = cells.find((o) => o.gx === r.gx && o.gz === r.gz);
      if (!c) { cells.push({ min: Array.from(r.min), max: Array.from(r.max), gx: r.gx, gz: r.gz }); continue; }
      for (let a = 0; a < 3; a++) { c.min[a] = Math.min(c.min[a], r.min[a]); c.max[a] = Math.max(c.max[a], r.max[a]); }
    }
    props.lampCells = cells;
    bays.lampCells = NO_CELLS;
  }
  // Can `eye` see into any garage? On the door side of a bay (per bay: rows curve), or within NEAR of one, where
  // the 10 cm seams between bays (pits.js) are wider than about a phone pixel. The whole row draws or none.
  const NEAR = 100;
  function shown(track, eye) {
    if (track.meshes) joinLampCells(track.meshes.props, track.meshes.bays);
    const d = track.pitBays && track.pitBays.door;
    if (!d || !eye) return true;
    for (let i = 0; i < d.length; i += 4) {
      const x = eye[0] - d[i], z = eye[2] - d[i + 1];
      if (x * d[i + 2] + z * d[i + 3] > 0 || x * x + z * z < NEAR * NEAR) return true;
    }
    return false;
  }

  return { packBay, bayMesh, seat, rooms, shown, bayCacheSize: () => BAY_CACHE.size, clearLowTier };
})();
Object.freeze(SceneryPitBays);
