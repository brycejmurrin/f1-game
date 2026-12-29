/* Apex 26 — track engine shell: LIST / build() / centerline / pit helpers (terrainY forwards to core/terrain-query.js,
   the paced-build lifecycle to core/build-run.js, the gate and start-line decal to core/start-line.js; the LIST /
   SEASON / hydrate registry is built by core/def.js TrackDef.circuitRegistry).
   Props orchestration is js/track/scenery/build-props.js (TrackBuildProps). */
const Tracks = (function () {
  "use strict";
  let keepGeometry = false;
  // Props vertex compaction after the hidden-face strip (hidden-faces.js
  // compact). The node audit harness turns it OFF: its primitive ranges [s,e)
  // index the raw emission buffer (tools/lib/track-build-vm.cjs).
  let compactProps = true;

  const WORLD_UP = [0, 1, 0];

  const { cross, norm } = TrackGeom;
  const { cr, crc, sample, curvatureRaw, curvature, project, wallAt, postLimits, surfaceFolds } = TrackSpline;
  const { bankingProfile, bankAngle, banking } = TrackSurface, { onKerb, kerbGrassDepth, kerbStyleAt,
          buildRoad, buildTerrainSteps, buildFloor } = TrackMesh;
  const lerp = M4.lerp, __M = Math;
  // The def factory (js/track/core/def.js): palettes, SRTM readers, realPoints
  // and the LIST field copy all live there, so a runtime def (the track
  // designer's) is built by the same code as a script-tag circuit.
  const { elevationAt, hasRealElevation } = TrackDef;

  // Adopted or explicitly primed centrelines serve the picker and garage; TrackMaps caches finished maps.
  const previewCL = new Map();
  const heightMemo = new WeakMap();   // def → its finished road heights (buildCenterlineFresh, #9055)
  // A draft keeps its id across start-line and path edits, so both are keyed (#11578). path.pts first keeps the key
  // stable across the lazy `points` getter (#10719 R3).
  // The last Tracks.build memo key in this realm (#13674). A hit is only allowed
  // when the current key differs from this — A→B→A, not three montreal builds in
  // a row (build-steps.test.mjs still needs classify CPU each time).
  let _prevBuildMemoKey = null;
  // MEMO-2 cache keys for cross-build CPU tables (terrainGrid, hidden-face strip).
  // Matches game.js buildKey inputs: circuit, session dark, grid field size, chunking.
  function buildMemoKey(def, opts, track) {
    const chunk = !!(opts && opts.chunkRibbons && track._gfx && track._gfx.createChunkedMesh);
    const slots = track._gridSlots != null ? track._gridSlots : 0;
    const terrain = !!(opts && opts.chunkTerrain && track._gfx && track._gfx.createChunkedMesh);
    return [def.id, track._night ? 1 : 0, slots, chunk ? 1 : terrain ? 2 : 0, track._detail | 0,
      SceneryFestive.wanted() ? 1 : 0].join("|");   // festive lights change the props soup (#15115)
  }

  function previewKey(def) {
    if (!def?.id) return null;
    try {
      return def.id + "\0" + JSON.stringify([def.reverse, def.baseHW, def.hwZones, def.startFrac, def.sceneryStartFrac,
        def.path?.pts || def.points]);
    } catch { return ""; }   // a cyclic table: no key, no cache
  }
  function forgetPreviewCenterline(id) {
    if (id == null) { previewCL.clear(); return; }
    for (const k of previewCL.keys()) if (k.startsWith(id + "\0")) previewCL.delete(k);
  }
  function adoptPreviewCenterline(def, track, key = previewKey(def)) {
    if (!key || !track) return false;
    track.def = def;
    previewCL.delete(key);
    previewCL.set(key, track);
    if (previewCL.size > 2) previewCL.delete(previewCL.keys().next().value);
    return true;
  }
  function buildCenterline(def, opts) {
    const key = opts?.line === false ? previewKey(def) : null;
    let hit = key && previewCL.get(key);
    // A hit skips the lookup that derives _sceneryShift: take the cached def's (same key), else rebuild (#11578).
    if (hit && def.sceneryStartFrac != null
      && !Number.isFinite(def._sceneryShift = hit.def?._sceneryShift ?? def._sceneryShift)) hit = null;
    if (hit) {
      adoptPreviewCenterline(def, hit, key);
      // undefined means the 2-D map skipped this bake; null is a baked flat road.
      if (opts.banking !== false && hit.bankP === undefined) hit.bankP = bankingProfile(hit);
      return Object.assign({}, hit, { meshes: hit.meshes || {} });
    }
    return buildCenterlineFresh(def, opts);
  }
  function buildCenterlineFresh(def, opts) {
    const P = def.points, N = P.length;
    const idx = (i) => ((i % N) + N) % N;
    const SUB = 16;
    // def.splineAlpha (opt-in, unset = today's uniform Catmull-Rom bit-for-bit): knot
    // exponent for crc(); 0.5 = centripetal. Moves the whole path, so per-circuit.
    const alpha = def.splineAlpha > 0 ? Math.min(1, +def.splineAlpha) : 0, crOut = [0, 0, 0];
    const dx = [], dy = [], dz = [], dhw = [], dbank = [], dlen = [0];
    for (let i = 0; i < N; i++) {
      const a = P[idx(i - 1)], b = P[i], c = P[idx(i + 1)], d = P[idx(i + 2)];
      for (let j = 0; j < SUB; j++) {
        const t = j / SUB;
        let x, y, z;
        if (alpha) { crc(a, b, c, d, t, alpha, crOut); x = crOut[0]; y = crOut[1]; z = crOut[2]; }
        else {
          x = cr(a[0], b[0], c[0], d[0], t);
          y = cr(a[1], b[1], c[1], d[1], t);
          z = cr(a[2], b[2], c[2], d[2], t);
        }
        dx.push(x); dy.push(y); dz.push(z);
        dhw.push(lerp(b[3], c[3], t));
        dbank.push(lerp(b[4], c[4], t));
        const k = dx.length - 1;
        if (k > 0) dlen.push(dlen[k - 1] + Math.hypot(dx[k] - dx[k - 1], dy[k] - dy[k - 1], dz[k] - dz[k - 1]));
      }
    }
    const M = dx.length;
    const closeGap = Math.hypot(dx[0] - dx[M - 1], dy[0] - dy[M - 1], dz[0] - dz[M - 1]);
    const total = dlen[M - 1] + closeGap;
    // Every control point stacked (a designer draft can quantise to that): a
    // zero-length lap has no arc to sample — ds = 0 sends bankingProfile's
    // smoothing window to Infinity and the build never returns. Refuse it;
    // TrackValidate.build reports the throw as a RED.
    if (!(total > 1)) throw new Error("degenerate loop: lap length " + total + " m");
    // The last dense point is still short of the lap origin. Include that
    // final chord as a real interpolation interval: otherwise the final
    // output nodes extrapolate the preceding Catmull segment with f > 1.
    dx.push(dx[0]); dy.push(dy[0]); dz.push(dz[0]);
    dhw.push(dhw[0]); dbank.push(dbank[0]); dlen.push(total);

    if (def.sceneryStartFrac != null) {
      const offNew = Math.round(TrackSpace.wrap01(def.startFrac) * N) % N;
      const iOld = Math.round(TrackSpace.wrap01(def.sceneryStartFrac) * N) % N;
      // The old origin's control point, renumbered into THIS lap's ordering.
      const j = (((def.reverse ? offNew - iOld : iOld - offNew) % N) + N) % N;
      def._sceneryShift = dlen[j * SUB] / total;
    }

    const n = Math.max(200, Math.round(total / 4));
    const ds = total / n;
    const px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n);
    const tx = new Float32Array(n), ty = new Float32Array(n), tz = new Float32Array(n);
    const rx = new Float32Array(n), ry = new Float32Array(n), rz = new Float32Array(n);
    const hw = new Float32Array(n), bank = new Float32Array(n);

    let di = 0;
    for (let k = 0; k < n; k++) {
      const target = k * ds;
      while (di < M - 1 && dlen[di + 1] < target) di++;
      const seg = dlen[di + 1] - dlen[di] || 1;
      const f = (target - dlen[di]) / seg;
      px[k] = lerp(dx[di], dx[di + 1], f);
      py[k] = lerp(dy[di], dy[di + 1], f);
      pz[k] = lerp(dz[di], dz[di + 1], f);
      hw[k] = lerp(dhw[di], dhw[di + 1], f);
      bank[k] = lerp(dbank[di], dbank[di + 1], f);
    }
    const dress = TrackSpace.sceneryOriginDelta(def);
    const bridges = def.bridges, elevs = def.elevations;
    // #9055: a rebuild of this def from the same raw heights reuses the finished ones (each bump below is O(n): spa ~11 ms).
    const hSig = JSON.stringify([def.id, def.path?.pts?.length, n, total, dress, px[0], pz[0], def.reverse, bridges, elevs, def.undulate]);
    const hm = heightMemo.get(def), hit = !!hm && hm.sig === hSig && hm.path === def.path && hm.raw.every((v, k) => v === py[k]);
    const raw = hit ? null : py.slice();
    if (hit) py.set(hm.py);
    if (!hit && def.path && def.id && hasRealElevation(def.id)) surveyHeights(def, px, py, pz, n);
    // TrackSpace.bumpWindow — the same window TrackSurface.profile carves the terrain with.
    if (!hit && bridges) for (const b of bridges) TrackSpace.bumpWindow(py, b.s + dress, b.halfM, b.rise, ds, total, 1);
    // elevation changes — terrain follows road (unlike BRIDGES where gY stays flat)
    if (!hit && elevs) for (const e of elevs) TrackSpace.bumpWindow(py, e.s + dress, e.halfM, e.rise, ds, total, 1);
    // Custom designs opt into this seeded ripple to preserve their road and ghosts.
    // Shipped circuits use the surveyed or authored road heights above.
    if (!hit && def.undulate === true) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < n; k++) { if (py[k] < lo) lo = py[k]; if (py[k] > hi) hi = py[k]; }
      const relief = hi - lo;
      // 0.14 m on a dead-flat circuit rising to 0.42 m on Spa-like relief.
      const amp = Math.min(0.42, 0.14 + relief * 0.0028);
      let seed = 0;
      for (let i = 0; i < String(def.id).length; i++) seed = (seed * 31 + String(def.id).charCodeAt(i)) % 9973;
      const rnd = (i) => { const x = Math.sin((seed + i * 78.233) * 12.9898) * 43758.5453; return x - Math.floor(x); };
      // Wavelengths ~30-110 m expressed as whole cycles per lap.
      const waves = [];
      for (let h = 0; h < 3; h++) {
        const targetLen = 30 + h * 38 + rnd(h) * 22;
        const cycles = Math.max(4, Math.round(total / targetLen));
        waves.push({ cycles, phase: rnd(h + 7) * Math.PI * 2, w: h + 1 });
      }
      const norm = waves.reduce((a, b) => a + b.w, 0) || 1;
      for (let k = 0; k < n; k++) {
        const u = ((k / n - dress) % 1 + 1) % 1;
        let v = 0;
        for (const wv of waves) v += Math.sin(u * wv.cycles * Math.PI * 2 + wv.phase) * wv.w;
        py[k] += (v / norm) * amp;
      }
    }
    if (!hit) heightMemo.set(def, { sig: hSig, path: def.path, raw, py: py.slice() });

    // tangents by central difference (wrap), then right + banking
    for (let k = 0; k < n; k++) {
      const a = (k - 1 + n) % n, b = (k + 1) % n;
      let t = norm([px[b] - px[a], py[b] - py[a], pz[b] - pz[a]]);
      tx[k] = t[0]; ty[k] = t[1]; tz[k] = t[2];
      let r = norm(cross(t, WORLD_UP));
      // bake banking: rotate right & up around tangent
      const bk = bank[k];
      if (bk) {
        const u = cross(r, t);
        const cb = Math.cos(bk), sb = Math.sin(bk);
        r = [r[0] * cb + u[0] * sb, r[1] * cb + u[1] * sb, r[2] * cb + u[2] * sb];
      }
      rx[k] = r[0]; ry[k] = r[1]; rz[k] = r[2];
    }

    const track = { def, total, n, px, py, pz, tx, ty, tz, rx, ry, rz, hw, bank, street: !!def.street, meshes: {}, map: null };
    track.map = buildMap(px, pz, n);
    // Bake the static curvature LUT (rad/m per node) BEFORE anything derives from
    // it — findCorners/bankingProfile call curvature(), which now indexes this.
    track.curv = new Float32Array(n);
    { const cds = total / n; for (let k = 0; k < n; k++) track.curv[k] = curvatureRaw(track, k * cds); }
    if (opts && opts.line === false) track.line = null; else TrackLine.bake(track);   // the racing line LUT (track.line / lineW / lineCorners), from curv + hw
    if (opts?.banking !== false) track.bankP = bankingProfile(track);
    return track;
  }

  // THE PIT COMPLEX IS ONE MODEL — js/track/core/pit.js (TrackPit), built once
  // per track in build() before the terrain profile and the scenery, both of
  // which read it. The window, the lane, the wall, the row of boxes and the
  // garages are all derived from that record; nothing below keeps a second
  // copy of a width or a position (docs/research/PIT-LANE-REDESIGN-2026-09.md).

  /** The limiter window: how far before the line it opens, how far after it
   *  closes. Off the model once built; the same arithmetic before. */
  function pitWindow(track) {
    if (track && track.pit) return { entryM: track.pit.entryM, exitM: track.pit.exitM };
    return TrackPit.window(track, curvature);
  }

  // THE ROAD NEVER MOVES. The complex is a second ribbon beside the racing
  // surface — `hw`, the racing line, the kerbs and every sampler see exactly
  // the road they saw before — and the SCENERY yields to it: onRoadHit /
  // onTrack in buildProps treat the complex's footprint as road on the pit
  // side, and the driving boundary is opened across it afterwards
  // (TrackPit.openBoundary). The widening of `hw` that pushed the road through
  // the scenery on a dozen circuits, and the fit-to-whatever-room-is-left that
  // gave a 3.2 m strip, are both gone.

  /** WHERE the lane is at one arc position, in the same lateral frame the
   *  car's own `x` lives in — { side, inner, outer, centre, workCentre, … },
   *  signed, or null outside the complex. Everything that has to agree about
   *  the lane reads THIS: the physics exemption, PitLane's box and the AI's
   *  lane line. The mesh is built from the same profile. */
  function pitLaneAt(track, s, out) { return TrackPit.at(track, s, out); }

  /** The lane's EXTENT between the entry line and the exit line, or null. */
  function pitLaneSpan(track) {
    const p = track && track.pit;
    return p ? { sIn: p.sIn, lenM: p.lenM, side: p.side } : null;
  }

  /** Is this car's lateral position inside the lane? Half a car of TOLERANCE at the inner edge, else inside wheels over
   *  the line read as beached on the grass. Per car per frame: one scratch, kept nowhere (#10718). */
  const pitLaneScratch = {};
  function inPitLane(track, s, x) {
    const l = pitLaneAt(track, s, pitLaneScratch);
    if (!l) return false;
    const a = Math.min(l.inner, l.outer) - (l.side > 0 ? 0.9 : 0);
    const b = Math.max(l.inner, l.outer) + (l.side > 0 ? 0 : 0.9);
    return x >= a && x <= b;
  }

  // BUILD PROFILE — a sequential timeline of the build, emission separated
  // from upload, so `track.buildProfile` can answer the one question the
  // multithreading plan still has open: is the main-thread block at race entry
  // the TRACK BUILD, or something else in the same window
  // (docs/notes/MULTITHREADING-PLAN-2026-09-16.md §7, condition 2). Run 128
  // established on real hardware that the block is 1.8-3.0 s and is main-thread
  // JavaScript rather than upload back-pressure; it could not say WHICH
  // JavaScript, and a worker that moves the wrong half buys nothing.
  //
  // A stopwatch rather than wrappers: the build IS a sequence, so a lap between
  // two points needs no restructuring of the call sites, which is what keeps
  // this from being a refactor with a measurement attached. `performance.now`
  // where it exists and Date.now otherwise — the Node-VM build guard
  // (tools/track/verify-track.cjs) has to keep working, and a 1 ms clock is
  // plenty for phases measured in tens.
  const _now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  // THE BUILD AS STEPS: build() runs it straight through, buildPaced a few ms per frame
  // (the garage drive-out keeps animating). Yields the track so far at every lap() and
  // inside props and the strip: byte-identical by construction; suspended time is no lap's.
  function* buildSteps(def, opts) {
    // A centerline-only consumer has buildCenterline(). A full build without
    // uploads silently skipped road, props, barriers and pit boundary opening,
    // yet returned a track that looked ready to physics and render callers.
    const G = (opts && opts.gfx) || (typeof GLX !== "undefined" ? GLX : null);
    if (!G || typeof G.createMesh !== "function") throw new Error("Tracks.build requires gfx.createMesh");
    Log.info("track", "build start " + def.id + (opts && opts.night != null ? " night=" + !!opts.night : ""));
    const _prof = []; let _t = _now();
    const lap = (n, k) => { const now = _now(); _prof.push({ n, k, ms: +(now - _t).toFixed(2) }); _t = now; };
    function* inner(it) {
      let done = false;
      try {
        for (;;) {
          const r = it.next(); if (r.done) { done = true; return r.value; }
          const p = _now(); yield; _t += _now() - p;
        }
      } finally { if (!done && typeof it.return === "function") it.return(); }
    }
    const track = buildCenterline(def);
    track.buildProfile = _prof;
    lap("centerline", "geo"); yield track; _t = _now();
    // The pit complex FIRST: the terrain profile flattens under it and the
    // scenery keeps out of it, so both need the model before they run.
    track.pit = TrackPit.build(track, def, curvature);
    lap("pit", "geo"); yield track; _t = _now();
    track.surface = TrackSurface.profile(def, track);
    lap("surface", "geo"); yield track; _t = _now();
    track._night = opts && opts.night != null ? !!opts.night : !!def.night;
    // How many grid boxes to paint. game.js passes the SIZE OF THE FIELD IT IS
    // ABOUT TO GRID, because that varies with the selected team; anything that
    // builds a track without a field (tools, VM builds, the circuit sweeps)
    // leaves it null and gets TrackMesh's 22-car default.
    track._gridSlots = opts && opts.gridSlots > 0 ? Math.round(opts.gridSlots) : null;
    // Façade wiring: the active renderer backend flows in through opts.gfx
    // (game.js passes `gfx`). This ends tracks.js's reliance on reaching the
    // GLX global directly — the injected handle is the WebGL2/TLX/WGX backend
    // actually in use. The `typeof GLX` branch is the fallback for callers that
    // don't inject one: the Node-VM build guard (tools/track/verify-track.cjs) and the
    // VM tests, which install a stub GLX global instead of an opts.gfx.
    track._gfx = G;
    // Desktop DETAIL (js/track/scenery/detail.js, lazy): sets track._detail / _detailFeatures and returns this
    // build's hooks (X.far / road / xz / inst / floor); null (detail 0) or no TrackDetail = today's world.
    const X = typeof TrackDetail !== "undefined" && TrackDetail.attach(track, opts);
    // Keep the upload block scoped; the precondition at entry guarantees it runs.
    {
      track.geometryDiagnostics = [];
      // Informational row (always ok): min node radius + surface-fold nodes, see TrackSpline.surfaceFolds.
      track.geometryDiagnostics.push(Object.assign({ name: "centreline", ok: true }, surfaceFolds(track)));
      const chunkRibbons = !!(opts && opts.chunkRibbons && G.createChunkedMesh);
      track._buildMemoKey = buildMemoKey(def, opts, track);
      track._buildMemoCache = _prevBuildMemoKey != null && _prevBuildMemoKey !== track._buildMemoKey;
      const buildRibbon = (geo, key) => {
        // chunkTerrain: the terrain alone, whatever chunkRibbons says (#14443; the road and roadDrawGeo keep that key).
        const canChunk = key === "road" ? chunkRibbons && G.chunkedTrackCoords !== false
          : chunkRibbons || !!(opts && opts.chunkTerrain && G.createChunkedMesh);
        if (!canChunk) {
          track.meshes[key] = G.createMesh(geo);
          // Quality recovery may build a chunked copy later. Keep the source
          // channels at their authored precision: TLX quantizes normals from
          // these numbers *before* converting to float32, so compacting even
          // after the first upload changes some late-chunk GPU bytes by 1 LSB.
          if (chunkRibbons) track.meshes[key + "Chunked"] = null;
          return;
        }
        const mesh = G.createChunkedMesh(geo, 72);
        const hasChunks = !!(mesh && mesh.chunks && mesh.chunks.length);
        if (hasChunks) {
          track.meshes[key] = null;
          track.meshes[key + "Chunked"] = mesh;
          return;
        }
        // `chunks:null` is a small plain mesh; `chunks:[]` is a failed upload.
        track.meshes[key] = mesh && mesh.chunks == null ? mesh : G.createMesh(geo);
        track.meshes[key + "Chunked"] = null;
      };
      // props/glass as buildRibbon: a failed upload (`chunks:[]`) → one plain mesh, while the source arrays survive.
      const chunkedOrPlain = (geo, m = G.createChunkedMesh(geo, 72)) => !m || m.chunks == null || m.chunks.length || !geo.pos || !geo.idx
        ? m : (G.freeChunkedMesh && G.freeChunkedMesh(m), G.createMesh(geo));
      const safe = (name, geo) => {
        const result = TrackModels.validateGeometry(geo);
        track.geometryDiagnostics.push(Object.assign({ name }, result));
        if (result.ok) return geo;
        Log.warn("track", `${def.id}/${name} skipped: ${result.reason}`);
        return { pos: [], nrm: [], col: [], idx: [], mat: [] };
      };
      if (G.setTrackWear) G.setTrackWear(def.surfaceDetail ? track : null);   // #6509: TLX EXTREME wear strip (tsl-surface.js)
      const floorGeo = safe("floor", buildFloor(track)); lap("floor", "geo"); yield track; _t = _now();
      // farTerrain uploads the floor after the props (X.floor: its hills keep clear of them); today's slot otherwise.
      if (!(X && X.far)) track.meshes.floor = G.createMesh(floorGeo);
      lap("floor", "up"); yield track; _t = _now();
      const roadGeo = safe("road", buildRoad(track)); roadGeo._keepPositions = true; roadGeo._keepFullGeometry = keepGeometry;
      lap("road", "geo"); yield track; _t = _now();
      // kerbProfile: the DRAWN road carries the profiled kerbs (X.road; track.roadDrawGeo for a later re-chunk);
      // track.roadGeo (debris collider, agent, shadow caster) stays the flat-kerb geometry every level shares.
      track.roadGeo = roadGeo; buildRibbon(X ? X.road(roadGeo) : roadGeo, "road");
      lap("road", "up"); yield track; _t = _now();
      const terrainGeo = yield* inner(buildTerrainSteps(track));
      const terrainSafe = safe("terrain", terrainGeo); terrainSafe._keepPositions = true; terrainSafe._keepFullGeometry = keepGeometry;
      lap("terrain", "geo"); yield track; _t = _now();
      track.terrainGeo = terrainSafe; buildRibbon(terrainSafe, "terrain"); // raw geometry kept for groundY/debug
      lap("terrain", "up"); yield track; _t = _now();
      const _props = yield* inner(TrackBuildProps.buildSteps(track));
      lap("props", "geo"); yield track; _t = _now();
      // AFTER buildProps: the scenery kept out of the complex (onRoadHit), so opening the driving boundary across it puts
      // nothing in a car's path. Untimed yields between whole sub-phases (perf hunt 7: one 100-215 VM ms step).
      let _ps; TrackPit.openBoundary(track); TrackBuildProps.featherAfterOpen(track); _ps = _now(); yield; _t += _now() - _ps;
      const _sealed = TrackModels.sealGeometry(_props.out); _ps = _now(); yield; _t += _now() - _ps;
      const propsGeo = safe("props", _sealed); track.propsGeo = propsGeo; _ps = _now(); yield; _t += _now() - _ps;
      // The tallest prop above its own ground: what the sun shadow map's depth
      // span must hold (js/render/shared/shadow-pass.js sunSpan). Measured before
      // the upload may drop the positions.
      track.propTop = TrackTerrainQuery.propTop(track, propsGeo);
      propsGeo._keepPositions = propsGeo._keepFullGeometry = keepGeometry;
      lap("propsSeal", "geo"); yield track; _t = _now();
      // Index-only strip of never-visible triangles (js/track/core/hidden-faces.js).
      const _stripOpts = { groundY: (x, z) => terrainY(track, x, z), terrain: track.terrainGeo,
        buildMemoKey: track._buildMemoKey, buildMemoCache: track._buildMemoCache };
      propsGeo._hidden = TrackHiddenFaces.stripSteps ? yield* inner(TrackHiddenFaces.stripSteps(propsGeo, _stripOpts))
        : TrackHiddenFaces.strip(propsGeo, _stripOpts);
      // ...then drop the vertices only stripped triangles used (28 B each in
      // the VBO). This one DOES move vertex ranges — see compactProps.
      const baysGeo = SceneryPitBays.rooms(track, compactProps ? propsGeo : null, keepGeometry);   // the pit garages' own mesh (#14456)
      if (compactProps) {
        propsGeo._compact = TrackHiddenFaces.compact(propsGeo);
        // A block's `from` is its STAGE buffer (plain-array pos/nrm/col/mat/idx),
        // kept for the audit harness's stage->buffer remap (track-build-vm.cjs
        // shipped(), which builds uncompacted). Off the harness nothing reads
        // it, and the upload nulls the props columns but not __blocks: 0.4-3.2 MB
        // of staged copies pinned per resident track (perf hunt 2 T6).
        const _blocks = propsGeo.__blocks;
        if (_blocks) for (let i = 0; i < _blocks.length; i++) _blocks[i].from = null;
      }
      lap("propsHidden", "geo"); yield track; _t = _now();
      // THE DISCRIMINATOR (apex26.propsUnchunked, diagnostic only, default off).
      //
      // The census measured GPU time invariant to pixel count, which rules out
      // a fragment-bound frame but does NOT separate vertex-bound from
      // draw-call-bound — and the two want opposite fixes. Culling pays on the
      // first; on the second it can LOSE, which is what the occlusion numbers
      // did at vegas (94 % of chunks skipped, 10 % slower).
      //
      // One unchunked mesh is the clean separation: every prop vertex
      // submitted, no frustum cull, no occlusion, exactly ONE draw call. If
      // that is FASTER than the chunked path, draw calls are what bind and
      // WEBGL_multi_draw is the lever; if it is slower, vertices bind and the
      // query overhead is the thing to fix. Either answer closes a question
      // that has been guessed at twice.
      // farTerrain's flat-under-props mask (props, glass, water), sampled before an upload may drop the positions.
      X && X.xz(propsGeo, _props);
      let _unchunked = false;
      try { _unchunked = localStorage.getItem("apex26.propsUnchunked") === "1"; } catch { /* no storage */ }
      track.meshes.props = G.createChunkedMesh && !_unchunked
        ? chunkedOrPlain(propsGeo) : G.createMesh(propsGeo);
      if (baysGeo) track.meshes.bays = G.createChunkedMesh && !_unchunked ? chunkedOrPlain(baysGeo) : G.createMesh(baysGeo);
      lap("props", "up"); yield track; _t = _now();
      track.meshes.propBatches = null;
      if (track.graph && G.createInstancedBatch) {
        const { batches } = track.graph.batches({ instancedOnly: true });   // uploading the plain (capability) set ships glassBuf's panes twice — graph.js batches()
        // These placements' triangles were WITHHELD from propsGeo (city masses,
        // walls, risers), yet they cast into the sun map: fold them into the
        // span. A VM with no createInstancedBatch fused them all — unchanged.
        track.propTop = Math.max(track.propTop, TrackTerrainQuery.instTop(track, batches));
        if (batches.length) {
          // Pushed as each one lands, not assigned after the map: a throw or an
          // abandon part-way can then free the batches already on the GPU.
          const pb = track.meshes.propBatches = [];
          // X.inst: the crowd3d figures' options (TLX's CROWD LIFE vertex stage), farTerrain's mask and the LOD spec (opts.lod).
          for (const b of batches) pb.push(G.createInstancedBatch(b.geo, b.matrices, b.colors, X ? X.inst(b, batches) : { cellSize: 72 }));
        }
      }
      lap("batches", "up"); yield track; _t = _now();
      // The graph's placement nodes are build inputs, not race state. On a
      // production page they have already been fused/uploaded into meshes;
      // retaining tens of thousands of nodes keeps an entire build-local object
      // graph alive. VM parity and the opt-in dev API retain the graph explicitly.
      if (opts && opts.retainGraph === false) track.graph = null;
      const glassGeo = safe("glass", _props.glass);
      const waterGeo = safe("water", _props.water);
      track.glassGeo = glassGeo; track.waterGeo = waterGeo;
      glassGeo._keepPositions = glassGeo._keepFullGeometry = keepGeometry;
      lap("glassWater", "geo"); yield track; _t = _now();
      track.meshes.glass = G.createChunkedMesh ? chunkedOrPlain(glassGeo) : G.createMesh(glassGeo);
      track.meshes.water = G.createMesh(waterGeo);
      X && X.floor(floorGeo);   // farTerrain's deferred floor, inside the trim lap (its yield follows)
      // The gantry and the start-line decal (+ pit lane / boxes / grid paint): core/start-line.js (#7927 m1d).
      track.meshes.gate = G.createMesh(safe("gate", TrackStartLine.buildGate(track)));
      track.meshes.startline = G.createMesh(safe("startline", TrackStartLine.buildStartLine(track)));
      lap("trim", "up"); yield track; _t = _now();
      // The bay signs: one painted atlas + one texMesh, where a canvas and the
      // livery painter exist (feature-detected inside; the VM builds skip it).
      if (typeof PitSigns !== "undefined") PitSigns.upload(G, track);
      lap("pitSigns", "up"); yield track; _t = _now();
      // The CPU copies of the prop / glass / water geometry are read only by the dev surface
      // (__apex.trackGeometry); the meshes are already uploaded. A player build frees them, as it
      // does the graph. A page that wants them (agent surface, trackGeometry(true)) says so.
      if (opts && opts.retainGraph === false && !opts.retainGeometry && !keepGeometry) {
        track.propsGeo = track.baysGeo = track.glassGeo = track.waterGeo = null;
      }
      dropRibbonCpuIfReady(track, opts);
    }
    Log.info("track", "build done " + def.id + " total=" + (track && track.total && +track.total.toFixed(1)) + " n=" + (track && track.n) + " night=" + !!(track && track._night));
    if (track && track._buildMemoKey != null) _prevBuildMemoKey = track._buildMemoKey;
    return track;
  }
  // The paced-build lifecycle (build / buildPaced / building, the generation counter, freePartial) lives in
  // core/build-run.js (TrackBuildRun, LAZY_TRACK_BUILD, #7927 m1), created on the first build: every build path
  // awaits ensureScenery first, and before any build nothing is in flight, so building() is false without it.
  let _run = null;
  const run = () => _run || (_run = TrackBuildRun.create({ buildSteps, free }));
  function build(def, opts) { return run().build(def, opts); }
  function buildPaced(def, opts, alive, onAbandon, budgetMs, pace) { return run().buildPaced(def, opts, alive, onAbandon, budgetMs, pace); }
  const building = () => !!_run && _run.building();
  function free(t, gfx) {   // every GPU resource build() uploaded; null-safe (a partial track too)
    const m = t && t.meshes, ck = !!gfx.freeChunkedMesh;
    if (!m) return;
    for (const h of [m.floor, m.road, m.terrain, m.gate, m.startline]) gfx.freeMesh(h);
    if (ck) {
      gfx.freeChunkedMesh(m.props);
      if (m.bays) gfx.freeChunkedMesh(m.bays);
      if (m.roadChunked) gfx.freeChunkedMesh(m.roadChunked);
      if (m.terrainChunked) gfx.freeChunkedMesh(m.terrainChunked);
      if (m.glass) gfx.freeChunkedMesh(m.glass);
      if (gfx.flushChunkedOwnership) gfx.flushChunkedOwnership();
    } else { gfx.freeMesh(m.props); if (m.bays) gfx.freeMesh(m.bays); }
    if (m.glass && !ck) { gfx.freeMesh(m.glass); }
    if (m.water) gfx.freeMesh(m.water);
    if (m.propBatches && gfx.freeInstancedBatch) { for (const b of m.propBatches) gfx.freeInstancedBatch(b); m.propBatches = null; }
  }

  function buildMap(px, pz, n) {
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (let i = 0; i < n; i++) {
      if (px[i] < minx) minx = px[i]; if (px[i] > maxx) maxx = px[i];
      if (pz[i] < minz) minz = pz[i]; if (pz[i] > maxz) maxz = pz[i];
    }
    const w = maxx - minx || 1, h = maxz - minz || 1, sc = 1 / Math.max(w, h);
    const ox = (1 - w * sc) / 2, oz = (1 - h * sc) / 2;
    const out = [], step = Math.max(1, Math.floor(n / 200));
    // Readers index by lap fraction: point i of m sits at i/m of the lap, between nodes when the step leaves a remainder.
    const m = Math.ceil(n / step);
    for (let i = 0; i < m; i++) {
      const u = i * n / m, j = u | 0, k = (j + 1) % n;
      out.push([ox + (maxx - lerp(px[j], px[k], u - j)) * sc, oz + (maxz - lerp(pz[j], pz[k], u - j)) * sc]);
    }
    return out;
  }

  // Props orchestration lives in js/track/scenery/build-props.js (TrackBuildProps), which Tracks.build calls.

  // The survey at every 4 m node, not just at the control points: a control
  // point can only carry its own height, and splining between them drew a
  // straight line across a dip under dijon's 399 m first segment (9.7 m off).
  // Align once on the source trace, then read MONOTONIC arc fractions — a
  // nearest-seg walk skipped 7.6 m into one step at Nürburgring s≈0.775 and
  // authored a 9.8% knife-edge on a 5.5%-capped bake. Table is periodic.
  function surveyHeights(def, px, py, pz, n) {
    const P = def.path.pts, N = P.length, arc = new Float64Array(N + 1);
    for (let i = 1; i <= N; i++) arc[i] = arc[i - 1] + __M.hypot(P[i % N][0] - P[i - 1][0], P[i % N][1] - P[i - 1][1]);
    const pathLen = arc[N] || 1;
    const near = (x, z, i) => {
      const a = P[i], b = P[(i + 1) % N], ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1;
      const t = __M.max(0, __M.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / l2));
      const qx = a[0] + ex * t - x, qz = a[1] + ez * t - z;
      return [qx * qx + qz * qz, arc[i] + t * (arc[i + 1] - arc[i])];
    };
    let seg = 0, bd = Infinity;
    for (let i = 0; i < N; i++) { const d = near(px[0], pz[0], i)[0]; if (d < bd) { bd = d; seg = i; } }
    const startFrac = near(px[0], pz[0], seg)[1] / pathLen;
    const dir = def.reverse ? -1 : 1, y0 = elevationAt(def.id, startFrac), base = py[0];
    for (let k = 0; k < n; k++) {
      const f = ((startFrac + dir * (k / n)) % 1 + 1) % 1;
      py[k] = base + elevationAt(def.id, f) - y0;
    }
  }


  // Terrain queries live in core/terrain-query.js (TrackTerrainQuery, LAZY_TRACK_BUILD); every caller holds a built track.
  function terrainY(track, x, z) { return TrackTerrainQuery.terrainY(track, x, z); }

  function diagnosticBuild() {
    if (!compactProps) return true;
    try { return localStorage.getItem("apex26.propsUnchunked") === "1"; } catch (_) { return false; }
  }

  function setCompactProps(value) { compactProps = !!value; return compactProps; }

  function setKeepGeometry(value) {
    keepGeometry = !!value;
    return keepGeometry;
  }
  // Read by TrackBuildClient.replay: the worker's Tracks copy never sees the
  // page's keepGeometry flag, so replay must stamp _keepPositions itself.
  function getKeepGeometry() { return keepGeometry; }

  // M-3b: keep ribbon attributes until chunked copies exist. A fused upload
  // at LOW can still be chunked after a graphics increase or governor recovery.
  // Pos+idx stay for debris and groundY after the remaining channels are freed.
  function ribbonGpuSettled(track, which) {
    const m = track && track.meshes;
    if (!m) return false;
    const ch = m[which + "Chunked"];
    if (ch && ch.chunks && ch.chunks.length) return true;
    return which === "road" && !!m.road && !!track._gfx && track._gfx.chunkedTrackCoords === false;
  }
  function dropRibbonCpuIfReady(track, opts) {
    if (!track || track._ribbonCpuDropped || (opts && opts.retainGeometry) || (opts && opts.retainRibbonCpu) || keepGeometry) return;
    if (!track.roadGeo || !track.terrainGeo) return;
    if (!ribbonGpuSettled(track, "road") || !ribbonGpuSettled(track, "terrain")) return;
    track.roadDrawGeo = null;   // kerbProfile's drawn road: chunked by now (or never will be)
    for (const geo of [track.roadGeo, track.terrainGeo]) {
      geo.nrm = geo.col = geo.mat = null;
      // The worker's typedRibbon types every channel. This drop re-types only pos and idx; uv stays and trk is nulled below.
      TrackGeoBuffers.typedRibbon(geo, ["pos", "idx"]);
      if (geo.trk) geo.trk = null;
    }
    track._ribbonCpuDropped = true;
  }

  // LIST / SEASON / seasonIndex / hydrate / circuitPayloadResident: the circuit registry, built here at Tracks eval
  // (window.TrackDefs is full by now) by core/def.js TrackDef.circuitRegistry (#7927 m1c).
  return { ...TrackDef.circuitRegistry(forgetPreviewCenterline), build, buildSteps, buildPaced, building, free, buildCenterline, adoptPreviewCenterline, forgetPreviewCenterline, sample, curvature, onKerb, kerbGrassDepth, kerbStyleAt, banking, bankAngle, project, wallAt, postLimits, terrainY, setKeepGeometry, keepGeometry: getKeepGeometry, setCompactProps, diagnosticBuild, pitWindow, pitLaneAt, pitLaneSpan, inPitLane, dropRibbonCpuIfReady };
})();
