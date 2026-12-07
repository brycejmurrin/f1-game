/* Apex 26 — TrackBuildProps: buildProps orchestration (guards + theme dress + scenery API + lamps + pits).
   Mechanical peel from js/track/tracks.js (Phase 1 readability). Tracks.build calls TrackBuildProps.build.
   Guards live in guards.js (SceneryGuards); scenery(api) contract stays frozen (114 members). */
const TrackBuildProps = (function () {
  "use strict";

  const { MAT, cross, norm, vadd, emit, addBox, addPrism, addPyramid,
          addCone, addCyl, addFrustum, addMountain } = TrackGeom;
  const { curvature } = TrackSpline;
  const { upOf, hash, findCorners, bankOffsetAt, nodeGrid } = TrackMesh;
  const lerp = M4.lerp, __M = Math, __isFinite = Number.isFinite;

  const RAW = { addBox, addCyl, addCone, addFrustum, addPrism, addPyramid, addMountain, roundNormals: TrackGeom.roundNormals };

  // Feather steep clearance cliffs on barL/barR so wallAt / the clamp do not
  // teleport a car ~7–9 m sideways at run-off termini (DEFECT-LEDGER 2026-09-26).
  // Only LOWERs the wide side toward the tight face — never raises a barrier.
  // Keep in lockstep with tools/track/barrier-jumps.cjs featherBarrierEnds.
  // cliff=1.5 so residual mid-size jumps are ramped; three passes (caller)
  // settle overlapping termini under the 1.5 m one-step clamp budget.
  // `protect(k)` — when true, node k is never lowered (pit keep / openBoundary).
  function featherBarrierEnds(arr, hw, cliff, nodes, protect) {
    cliff = cliff == null ? 1.5 : cliff;
    nodes = Math.max(1, nodes == null ? 5 : nodes);
    if (!arr || !hw || arr.length !== hw.length || arr.length < 2) return;
    const N = arr.length;
    const skip = typeof protect === "function" ? protect : null;
    for (let k = 0; k < N; k++) {
      const j = (k + 1) % N;
      const oK = arr[k] - hw[k], oJ = arr[j] - hw[j], d = oK - oJ;
      if (d >= cliff) {
        // k side is wider — never pull a protected (pit-open) node shut.
        if (skip && skip(k)) continue;
        for (let i = 0; i < nodes; i++) {
          const idx = (k - i + N) % N;
          if (skip && skip(idx)) continue;
          const target = hw[idx] + oJ + (oK - oJ) * ((i + 1) / (nodes + 1));
          if (target < arr[idx]) arr[idx] = target;
        }
      } else if (-d >= cliff) {
        if (skip && skip(j)) continue;
        for (let i = 0; i < nodes; i++) {
          const idx = (j + i) % N;
          if (skip && skip(idx)) continue;
          const target = hw[idx] + oK + (oJ - oK) * ((i + 1) / (nodes + 1));
          if (target < arr[idx]) arr[idx] = target;
        }
      }
    }
  }

  // Call AFTER TrackPit.openBoundary: three passes on barL/barR; only the PIT
  // side's array protects pit.keep (the one openBoundary opened) — the opposite
  // side is feathered like any other stretch of run-off.
  // Two passes settled simple tyre-terminus cliffs; a third is required when a
  // correctly placed marshalPost (every() authored-frame wrap) sits next to a
  // tyre wall — the single-pass scan can leave a >1.5 m step behind the k it
  // already visited (spa Bus Stop L, maxOver 2.62 after two passes; a third
  // drops it under 1.5). More passes only lower, never raise.
  function featherAfterOpen(track) {
    if (!track || !track.barL || !track.hw) return;
    const pit = track.pit;
    const protect = (pit && !pit.painted) ? (k) => pit.keep[k] > 0 : null;
    const pitBar = protect && (pit.side > 0 ? track.barR : track.barL);
    for (let pass = 0; pass < 3; pass++) {
      featherBarrierEnds(track.barL, track.hw, null, null, track.barL === pitBar ? protect : null);
      featherBarrierEnds(track.barR, track.hw, null, null, track.barR === pitBar ? protect : null);
    }
  }

  // Coordinate wrap lives in api-wrap.js so build-props stays the orchestrator.
  // along/every still hand authored-frame k (docs/BUGS.md S1) — do not remap twice.

  // Painted lens albedo per lamp kind (js/lighting/track-lights.js LAMP_KINDS):
  // over-white at night so the head glows in the props draw, plain by day.
  const LENS_NIGHT = {
    flood_bank: [1.30, 1.33, 1.40], halide: [1.10, 1.20, 1.18],
    sodium:     [1.32, 0.86, 0.42], halogen: [1.26, 1.06, 0.62],
    led:        [1.16, 1.24, 1.36], globe:   [1.28, 1.00, 0.58],
    work:       [1.12, 0.78, 0.40], fluor:   [1.06, 1.22, 1.02],
    signal:     [1.55, 0.22, 0.18],
  };
  const LENS_DAY = {
    flood_bank: [1.00, 1.01, 1.04], halide: [0.94, 0.99, 0.98],
    sodium:     [1.04, 0.88, 0.62], halogen: [1.02, 0.94, 0.72],
    led:        [0.96, 1.00, 1.05], globe:   [1.04, 0.94, 0.70],
    work:       [0.98, 0.82, 0.58], fluor:   [0.92, 1.00, 0.90],
    signal:     [1.15, 0.24, 0.20],
  };

  // THE PROPS PASS AS STEPS (Tracks.buildSteps delegates to it): it yields only
  // between whole emission phases, so build() — which runs it straight through —
  // produces byte-identical buffers.
  function* buildSteps(track, buildOptions) {
    Log.info("track", "buildProps start " + (track.def && track.def.id));
    if (track.def && track.def._tierProfile) track._tierProfile = track.def._tierProfile;
    const { FURN_DEF, THEME_DEF, ATM, COL, resolveCityStyle } = TrackSceneryData;
    const { n, px, py, pz, hw } = track;
    // Mobile geometry LOD: the street-circuit city facade is the single biggest GPU
    // allocation (the props VBO is ~88 MB on Vegas, ~73 on Baku), and the detailed
    // window-pane grid dominates it. On memory-limited phones (mobileTier = a phone
    // NOT opted into GRAPHICS: HIGH) coarsen that grid, cutting ~20-24% of the props
    // verts on the dense street tracks that OOM-crash iOS — the exact jetsam trigger.
    // CITY_LOD = 1 on desktop and HIGH-tier phones ⇒ geometry is byte-identical there;
    // `lod()` never goes below its floor; only the EXTREME `density` flag (never a phone) grows a count.
    // Façade wiring: read mobileTier off the injected backend (stashed on the
    // track by build()), falling back to the GLX global for VM/stub callers.
    const G = track._gfx || (typeof GLX !== "undefined" ? GLX : null);
    // Desktop DETAIL (js/track/scenery/detail.js): `density` at EXTREME raises the same knob above 1.
    const DF = track._detailFeatures || {};
    const CITY_LOD = (G && G.mobileTier) ? 0.72 : DF.density ? 1.3 : 1;
    const lod = (nn, floor) => Math.max(floor, Math.round(nn * CITY_LOD));
    // Props run ~70-290 verts per metre of lap (median ~130; 52-circuit sweep): start at 100/m so a
    // typical build grows once, not seven times from 8192. Glass and water stay small.
    const out = TrackModels.scratch(buildOptions && buildOptions.region ? 8192 : Math.round(track.total * 100));
    const glassBuf = TrackModels.scratch();
    const waterBuf = TrackModels.scratch();
    const region = buildOptions && buildOptions.region ? TrackSceneryRegion.create(buildOptions.region, [out, glassBuf, waterBuf], RAW) : null;
    const lightBoxes = out._lightBoxRecords = TrackModels.lightRecords(4096), rawBase = region ? region.raw : RAW;
    const recordLightBox = (o,c,size,col,basis) => { if (o && o._geomOnly) return; if(o!==glassBuf && o!==waterBuf)TrackGeom.lightBox(o._lightBoxRecords || (o._lightBoxRecords=TrackModels.lightRecords()),o,c,size,basis); };
    const raw = Object.assign({},rawBase,{addBox(o,c,size,col,basis){const result=rawBase.addBox(o,c,size,col,basis);if(result!==false)recordLightBox(o,c,size,col,basis);return result;}});
    const recordLightTree = (o, kind, args, from) => {
      if (o && o._geomOnly) return;
      if (o !== glassBuf && o !== waterBuf) TrackModels.lightPrimitive(o._lightBoxRecords || (o._lightBoxRecords = TrackModels.lightRecords()), o, kind, args, from);
    };
    for (const [name, kind] of [["addCone", "cone"], ["addCyl", "cyl"], ["addFrustum", "frustum"]]) {
      raw[name] = (o, ...args) => {
        const from = o && o.idx ? o.idx.length : -1;   // the triangles the emitter writes next are the record (#7388)
        const result = rawBase[name](o, ...args);
        if (result !== false) recordLightTree(o, kind, args, from);
        return result;
      };
    }
    const emit = region ? region.emit : TrackGeom.emit, addMesh = region ? region.addMesh : TrackGeom.addMesh;
    // Cells already emitted this build — overlapping waterBand/waterField calls
    // skip duplicates instead of stacking coplanar quads (docs/BUGS.md S7).
    const waterOccupied = new Set();
    const waterRects = new Map();   // cell width -> emitted world rectangles
    const def = track.def, theme = def.theme, pal = def.palette, ds = track.total / n;
    // Quantize horizontal layout intervals against the plan-view lap when authored.
    // A height-only update can otherwise move a half-node tie and re-seed whole streets.
    // Snapped to the cm: the pitch sits a hair either side of 4 m, and `round(6 / step)` flips
    // 2 -> 1 at 4.000 (vegas #6922: 3.9996 -> 4.0004 doubled every 6 m street item, +13 % drawn).
    const sceneryStepM = def.planarScenerySpacing === true
      ? Math.round(px.reduce((sum, x, i) => {
        const j = (i + 1) % n;
        return sum + Math.hypot(px[j] - x, pz[j] - pz[i]);
      }, 0) / n * 100) / 100 : ds;
    track.sceneryStepM = sceneryStepM;
    const NIGHT = track._night != null ? track._night : !!def.night;

    // Rendered-terrain raycast for exact prop anchoring: anchor-based props
    // (walls, fences, trees) sit on the ACTUAL carved/clipped terrain ribbon
    // rather than the closed-form groundYAt approximation, so they never float
    // or sink where the ribbon is lowered (corner-inside verges, the channel cut
    // through an elevation mound — Miami s≈0.11). Tracks.terrainY is the one
    // terrain sampler (#7132, Bryce's D5 b): every triangle, a 1 cm metric edge
    // slack, null off the ribbon. The scenery api's terrainYAt is that sampler.
    const terrainYAt = (x, z) => Tracks.terrainY(track, x, z);

    // Hard guarantee: NO scenery primitive may sit on the racing surface.
    // Every shape — the helpers below AND the raw emitters handed to each
    // circuit's bespoke scenery() — funnels through these guarded wrappers.
    // Before emitting, a primitive's ground footprint is tested against the
    // tarmac at road height; if it covers any part of the road it is dropped
    // whole, so a misplaced or self-overlapping prop (common on street
    // circuits whose straights run close in world space) can never enclose the
    // chase camera or wall off the track. Sub-grade slabs (water, the universal
    // ground floor) sit below road level and are exempt via the topY check.
    let _culled = 0;
    const _suppressed = Object.create(null), _superseded = Object.create(null);
    const noteSuppressed = (kind, msg) => {
      // A drop the PIT COMPLEX caused is not the guard margin's: the prop stood
      // where the engine now builds the lane, the wall or the garages. It goes
      // on its own counter so the guard suites keep measuring the guard.
      const bag = guards.pitRejected() ? _superseded : _suppressed;
      bag[kind] = (bag[kind] || 0) + 1;
      if (Log.enabled("scenery", Log.DEBUG)) Log.debug("scenery", msg);
    };
    const diagnostics = track.modelDiagnostics = {
      emitted: [], suppressed: [], invalid: [], unsafe: [],
      suppressedCounts: _suppressed,   // per-kind guard drops (tests/unit/scenery-guards)
      supersededByPit: _superseded,    // per-kind drops the pit complex caused (js/track/core/pit.js)
      // groundAt() calls whose every sample fell off the ribbon (#7333): a foot
      // that took its fallback, OR a caller that skips on null (its test missed).
      groundFallback: 0,
    };

    // Everything buildProps places goes straight into vertex buffers and is then
    // anonymous: the footprint list and spatial hash below are function-local and
    // die with this call, so after a build nothing can answer "is there a
    // grandstand on my left". The renderer's 72 m chunk AABBs locate scenery MASS
    // but cannot name it.
    //
    // note() records the semantic placements only — a tree, a building, a
    // grandstand — NOT every primitive. Vegas emits ~94k primitives; a tree alone
    // is a trunk plus several canopy tiers, so recording primitives would cost far
    // more and say far less. Consumed by __apex.scene() (js/agent/agentview.js).
    //
    // Recording happens at the point of emission, AFTER each emitter's on-track
    // and mass-collision guards, so a suppressed prop never enters the registry —
    // the list describes what actually stands there.
    const PROP_CAP = 40000;
    const propList = [];
    let propDropped = 0;
    let curRec = null, curAnchor = null;
    const OWN_R = 20;
    const note = (kind, c, size, extra) => {
      if (propList.length >= PROP_CAP) { propDropped++; return null; }
      const r1 = (v) => Math.round(v * 10) / 10;
      const rec = { kind, x: r1(c[0]), y: r1(c[1]), z: r1(c[2]),
                    w: r1(size[0]), h: r1(size[1]), d: r1(size[2]) };
      if (extra) { for (const key in extra) rec[key] = extra[key]; }
      propList.push(rec);
      // Own the primitives that follow, so the record ends up with MEASURED
      // bounds instead of the nominal envelope the call site guessed. Those
      // guesses were consistently wrong in the same direction: a 20 m pine was
      // recorded 9 m wide against a real ~5.4 m canopy, which closed up the sky
      // in frame()'s raster and over-stated every proximity query.
      curRec = rec; curAnchor = [c[0], c[1], c[2]];
      return rec;
    };
    // Take back a record note() just made: the emitter's guard refused the very
    // primitive the record stood for, so nothing ships there. The note comes FIRST
    // on purpose (it owns the primitives that follow), so a refusal retracts it
    // rather than leaving a phantom box in the registry.
    const unnote = (rec) => {
      if (!rec) return;
      const i = propList.lastIndexOf(rec);
      if (i >= 0) propList.splice(i, 1);
      if (curRec === rec) { curRec = null; curAnchor = null; }
    };
    // Linear features — armco, catch fencing, tyre walls, boundary walls — are
    // emitted by along() in 3–6 m steps. Recording each step would bury the
    // registry in thousands of near-identical records and describe the world
    // worse: "armco on the left from 1.20 to 1.55 km" IS the object. They carry
    // an arc-length span instead of a world point.
    const spanList = [];
    const noteSpan = (kind, s0, s1, side, gap, extra) => {
      if (spanList.length >= PROP_CAP) { propDropped++; return; }
      const r3 = (v) => Math.round(v * 1000) / 1000;
      const rec = { kind, s0: r3(s0), s1: r3(s1), side, gap: Math.round(gap * 10) / 10 };
      if (extra) { for (const key in extra) rec[key] = extra[key]; }
      spanList.push(rec);
    };

    // The named emitters above cover the shared toolkit, but each circuit's
    // bespoke scenery() also calls the raw guarded emitters directly, and on a
    // street circuit that is most of the world: measured against the shipped
    // primitives, the named registry alone describes 85% of Monza and only 21%
    // of Vegas. Those 68k unnamed boxes are the casino frontages, the pit
    // complex, the grandstand backs — the things an agent most needs to know are
    // there.
    //
    // Recording each primitive is not an option (that IS the vertex buffer, just
    // more expensive). Instead, consecutive primitives that stay within
    // ASSEMBLY_R of the running centroid are accumulated into one anonymous
    // structure with a combined box, and flushed when the emission jumps
    // somewhere else. Primitives are emitted assembly-by-assembly, so spatial
    // adjacency in emission order is a good proxy for "one thing".
    const ASSEMBLY_R = 30;
    const ASSEMBLY_MAX = 4000;      // primitives before a run is cut regardless
    // ...and a hard cap on the BOX. The centroid is a running mean, so a long
    // facade or treeline drifts it a little at a time and never trips the 30 m
    // test — the box then grows to hundreds of metres and stops describing a
    // thing. A loose hull that big is worse than useless downstream: frame()
    // paints it solid and one "structure" swallows the whole view.
    const ASSEMBLY_EXTENT = 70;
    let asm = null;
    const flushAsm = () => {
      if (!asm || asm.count < 4) { asm = null; return; }
      if (propList.length < PROP_CAP) {
        const r1 = (v) => Math.round(v * 10) / 10;
        const hull = Math.max(asm.x1 - asm.x0, 0.1) * Math.max(asm.y1 - asm.y0, 0.1)
                   * Math.max(asm.z1 - asm.z0, 0.1);
        propList.push({
          kind: "structure", parts: asm.count,
          fill: Math.round(Math.min(1, asm.vol / hull) * 100) / 100,
          x: r1((asm.x0 + asm.x1) / 2), y: r1((asm.y0 + asm.y1) / 2),
          z: r1((asm.z0 + asm.z1) / 2),
          w: r1(asm.x1 - asm.x0), h: r1(asm.y1 - asm.y0), d: r1(asm.z1 - asm.z0),
        });
      } else propDropped++;
      asm = null;
    };
    // Called by the guarded emitters with the primitive's axis-aligned extent.
    // Rotation is ignored — a conservative box is enough to say "something this
    // big stands here", and computing the true oriented hull per primitive would
    // cost more than the answer is worth.
    const absorb = (x0, y0, z0, x1, y1, z1) => {
      if (!(x0 <= x1) || !__isFinite(x0) || !__isFinite(y1)) return;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      // Attribute to the named placement that is still in range.
      if (curRec && __M.abs(cx - curAnchor[0]) <= OWN_R
                 && __M.abs(cz - curAnchor[2]) <= OWN_R) {
        const m = curRec._m || (curRec._m = { x0, y0, z0, x1, y1, z1 });
        if (x0 < m.x0) m.x0 = x0; if (x1 > m.x1) m.x1 = x1;
        if (y0 < m.y0) m.y0 = y0; if (y1 > m.y1) m.y1 = y1;
        if (z0 < m.z0) m.z0 = z0; if (z1 > m.z1) m.z1 = z1;
        return;
      }
      curRec = null;
      if (asm && (__M.abs(cx - asm.cx) > ASSEMBLY_R
                  || __M.abs(cz - asm.cz) > ASSEMBLY_R
                  || asm.count >= ASSEMBLY_MAX
                  || __M.max(x1, asm.x1) - __M.min(x0, asm.x0) > ASSEMBLY_EXTENT
                  || __M.max(z1, asm.z1) - __M.min(z0, asm.z0) > ASSEMBLY_EXTENT)) flushAsm();
      if (!asm) { asm = { x0, y0, z0, x1, y1, z1, cx, cz, count: 0, vol: 0 }; }
      asm.vol += __M.max(x1 - x0, 0.05) * __M.max(y1 - y0, 0.05) * __M.max(z1 - z0, 0.05);
      if (x0 < asm.x0) asm.x0 = x0; if (x1 > asm.x1) asm.x1 = x1;
      if (y0 < asm.y0) asm.y0 = y0; if (y1 > asm.y1) asm.y1 = y1;
      if (z0 < asm.z0) asm.z0 = z0; if (z1 > asm.z1) asm.z1 = z1;
      asm.count++;
      // running centroid keeps a long facade run from anchoring on its first box
      asm.cx += (cx - asm.cx) / asm.count;
      asm.cz += (cz - asm.cz) / asm.count;
    };
    const absorbBox = (c, sz) => absorb(c[0] - sz[0] / 2, c[1] - sz[1] / 2, c[2] - sz[2] / 2,
                                        c[0] + sz[0] / 2, c[1] + sz[1] / 2, c[2] + sz[2] / 2);
    const absorbUp = (c, r, h) => absorb(c[0] - r, c[1], c[2] - r,
                                         c[0] + r, c[1] + h, c[2] + r);

    // These counts are finalised below. Getters here close over buildProps's
    // entire emission scope, pinning its graph, spatial hashes and temporary
    // model state through the whole race just to read three integers.
    track.props = { list: propList, spans: spanList, cap: PROP_CAP,
                    count: 0, spanCount: 0, dropped: 0 };
    // Plain loop — the every() form allocated a closure per call (~200k calls/build).
    const finiteVec = (v, len, positive) => {
      if (!Array.isArray(v) || v.length !== len) return false;
      for (let i = 0; i < len; i++) {
        const x = v[i];
        if (!__isFinite(x) || (positive && !(x > 0))) return false;
      }
      return true;
    };
    const grid = nodeGrid(track);              // shared node grid (built in buildRoad)
    const guards = SceneryGuards.create({ track, n, px, py, pz, hw, ds, grid });
    const { pitKeep, pitSide, inPitFootprint, onRoadHit, onTrack } = guards;
    const rejBox = region ? (c, size, basis) => guards.rejBox(c, size, basis) || !region.box(c, size, basis) : guards.rejBox;
    const rejRad = region ? (c, radius, height, basis, base) => guards.rejRad(c, radius, height, basis, base) || !region.radial(c, radius, height, basis) : guards.rejRad;
    const badPrimitive = (kind, c, size) => {
      // COPY c: graph.xform hands out a pooled triple, and this record outlives the op.
      diagnostics.invalid.push({ id: kind, reason: "non-finite primitive dimensions",
        center: Array.isArray(c) ? c.slice() : c, size });
      return false;
    };
    // Tri-state verdict cache (1=pass 0=culled 2=invalid): the graph's fuse
    // replay reuses the dry run's guard verdicts — mechanism in graph.instance.
    const addBox = (o, c, sz, col, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !finiteVec(sz, 3, true)) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("box", c, sz); }
        if (rejBox(c, sz, basis)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { recordLightBox(o,c,sz,col,basis); absorbBox(c, sz); return true; }
      raw.addBox(o, c, sz, col, basis); if (!o._geomOnly) absorbBox(c, sz); return true;
    };
    const addCyl = (o, c, rad, h, col, seg, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !__isFinite(rad) || rad <= 0 || !__isFinite(h) || h <= 0) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("cylinder", c, [rad, h]); }
        if (rejRad(c, rad, h, basis)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { recordLightTree(o, "cyl", [c, rad, h, col, seg, basis]); absorbUp(c, rad, h); return true; }
      raw.addCyl(o, c, rad, h, col, seg, basis); if (!o._geomOnly) absorbUp(c, rad, h); return true;
    };
    const addCone = (o, c, rad, h, col, seg, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !__isFinite(rad) || rad <= 0 || !__isFinite(h) || h <= 0) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("cone", c, [rad, h]); }
        if (rejRad(c, rad, h, basis, true)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { recordLightTree(o, "cone", [c, rad, h, col, seg, basis]); absorbUp(c, rad, h); return true; }
      raw.addCone(o, c, rad, h, col, seg, basis); if (!o._geomOnly) absorbUp(c, rad, h); return true;
    };
    const addFrustum = (o, c, rB, rT, h, col, seg, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !__isFinite(rB) || rB <= 0 || !__isFinite(rT) || rT <= 0 || !__isFinite(h) || h <= 0) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("frustum", c, [rB, rT, h]); }
        if (rejRad(c, __M.max(rB, rT), h, basis, true)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { recordLightTree(o, "frustum", [c, rB, rT, h, col, seg, basis]); absorbUp(c, __M.max(rB, rT), h); return true; }
      raw.addFrustum(o, c, rB, rT, h, col, seg, basis);
      if (!o._geomOnly) absorbUp(c, __M.max(rB, rT), h); return true;
    };
    const addPrism = (o, c, sz, col, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !finiteVec(sz, 3, true)) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("prism", c, sz); }
        if (rejBox(c, sz, basis)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { absorbBox(c, sz); return true; }
      raw.addPrism(o, c, sz, col, basis); if (!o._geomOnly) absorbBox(c, sz); return true;
    };
    const addPyramid = (o, c, sz, col, basis) => {
      const tv = o._replayVerdicts;
      if (tv) { const v = tv[o._vIdx++]; if (v !== 1) return v === 0 ? (_culled++, false) : false; }   // 2: the dry run already logged it
      else {
        if (!finiteVec(c, 3, false) || !finiteVec(sz, 3, true)) { if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 2; return badPrimitive("pyramid", c, sz); }
        if (rejBox(c, sz, basis)) { o._pitRejected = guards.pitRejected(); if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 0; if (!o._dryRun) _culled++; return false; }
        if (o._recVerdicts) o._recVerdicts[o._vIdx++] = 1;
        if (o._dryRun) return true;
      }
      if (o._absorbOnly) { absorbBox(c, sz); return true; }
      raw.addPyramid(o, c, sz, col, basis); if (!o._geomOnly) absorbBox(c, sz); return true;
    };
    const addMountain = (o, c, baseR, h, opts) => {
      if (!finiteVec(c, 3, false) || !__isFinite(baseR) || baseR <= 0 || !__isFinite(h) || h <= 0) return badPrimitive("mountain", c, [baseR, h]);
      if (region && !region.mountain(c, baseR, h, opts)) return false;
      if (onRoadHit(c[0], c[2], c[1] + h, baseR, 0, 0, 0, 0, 0, 0)) { _culled++; return false; }
      raw.addMountain(o, c, baseR, h, opts); absorbUp(c, baseR, h); return true;
    };
    const graph = TrackGraph.create({ raw: RAW });
    track.graph = graph;
    const GUARDED = { addBox, addCyl, addCone, addFrustum, addPrism, addPyramid };
    const rawOk = (fn) => (o, ...rest) => {
      if (o && (o._dryRun || o._absorbOnly) && !region) return true;
      return fn(o, ...rest) !== false;
    };
    const rawTree = (name, kind) => (o, ...args) => {
      if (o._dryRun && !region) return true;
      if (o._absorbOnly && !region) { recordLightTree(o, kind, args); return true; }
      return raw[name](o, ...args) !== false;
    };
    const rawBox = rawOk(raw.addBox);
    const UNGUARDED = {
      addBox: (o,...args) => { if(o._absorbOnly && !region){recordLightBox(o,...args);return true;}return rawBox(o,...args); }, addCyl: rawTree("addCyl", "cyl"), addCone: rawTree("addCone", "cone"),
      addFrustum: rawTree("addFrustum", "frustum"), addPrism: rawOk(raw.addPrism), addPyramid: rawOk(raw.addPyramid),
    };
    // instance(key, place, build, meta, opts?) — returns the number of primitives
    // that survived the guards (0 = wholly suppressed, so the caller skips its
    // note()). opts.buf targets a different accumulator than the props soup:
    // window panes route their unlit half to glassBuf so it draws with the
    // reflective material. opts.unguarded picks the RAW set above.
    // Default props soup sets `_preferInstance` only when the backend can
    // actually draw batches (GLX/WGX/TLX). Headless verify/float-audit stubs
    // omit createInstancedBatch so they keep a full fuse — otherwise support
    // cells vanish from the soup and every roof reads as floating.
    const instance = (key, place, build, meta, opts) => {
      const buf = (opts && opts.buf) || out;
      const baseEmit = opts && opts.unguarded ? UNGUARDED : GUARDED;
      // Opt-in crown recipes require the same rounded normals in the fused
      // fallback and canonical instance. Legacy recipes keep their emit path.
      const emit = opts && opts.roundNormals
        ? { ...baseEmit, roundNormals: raw.roundNormals } : baseEmit;
      // opts.soup: recorded in the graph (meta, audits) but always fused, never a batch (#8189).
      if (!region && buf === out && G && G.createInstancedBatch && !(opts && opts.soup)) buf._preferInstance = true;
      // foldSmall replays a sub-threshold batch through the same emitters.
      buf._emitKind = (opts && opts.unguarded ? 1 : 0) | (opts && opts.roundNormals ? 2 : 0);
      const n = region ? region.instance(graph, key, place, build, () => graph.instance(key, place, build, meta, emit, buf)) : graph.instance(key, place, build, meta, emit, buf);
      if (buf === out) buf._preferInstance = false;
      buf._emitKind = 0;
      return n;
    };

    const WALL_CLEAR = 1.1;
    const RUNOFF_DEFAULT = 9;   // loose default; tightened wherever a barrier sits
    const POST_HALF_LEN = 2.4;  // a car's half-length: it cannot slip beside a post's end
    track.barL = new Float32Array(n);
    track.barR = new Float32Array(n);
    for (let k = 0; k < n; k++) { track.barL[k] = hw[k] + RUNOFF_DEFAULT; track.barR[k] = hw[k] + RUNOFF_DEFAULT; }
    // Tighten one node's boundary on a side to a barrier at clearance `gap`.
    const markBarrier = (k, side, gap) => {
      const lim = Math.max(hw[k] - 1.2, hw[k] + gap - WALL_CLEAR);
      const arr = side > 0 ? track.barR : track.barL;
      if (lim < arr[k]) arr[k] = lim;
    };
    const blockAt = (k, side, innerGap, halfM) => {
      const half = Math.max(0, Math.round((halfM || 0) / ds));
      for (let d = -half; d <= half; d++) markBarrier(((k + d) % n + n) % n, side, innerGap);
    };
    // A POST is a thin solid beside the road — a gantry leg — and NOT a barrier
    // line. blockAt() tightens the one lateral limit a node has, which walls off
    // the whole run-off BEHIND the leg: that was tried and reverted (e39c2c2e5,
    // cars on the grass at Monza's start gantry snapped onto the tarmac). A post
    // is a footprint instead; Tracks.postLimits keeps a car on whichever side of
    // it the car is. `dist` is from the road edge (anchor()'s convention); the
    // pit window on the pit side is the pit wall's ground, never a post's.
    track.posts = [];
    const post = (k, side, dist, halfX, halfM) => {
      const kk = M4.wrapIndex(k, n), pit = track.pit;
      if (pit && !pit.painted && side === pit.side && pit.keep[kk] > 0) return;
      track.posts.push({ s: kk / n * track.total, side: side > 0 ? 1 : -1,
        lat: hw[kk] + dist, halfX, halfS: halfM + POST_HALF_LEN });
    };
    let pyMin = Infinity;
    for (let i = 0; i < n; i++) if (py[i] < pyMin) pyMin = py[i];
    const surface = track.surface || TrackSurface.profile(track.def, track);
    const groundYAt = (k, dist, side) => {
      return surface.heightAt(k, dist, side);
    };
    // The universal ground slab that stood here (a 1600 m addBox under the lap's
    // low point) is gone: buildFloor's mesh already reaches >= 1400 m past the
    // track on every backend, WGX had dropped the slab for its lamp artefacts,
    // and its top fought the terrain on 34 circuits (439 pairs).
    const frameAt = (frac) => {
      const k = Math.round(TrackSpace.wrap01(frac) * n) % n;
      return {
        k, c: [px[k], py[k], pz[k]],
        r: [track.rx[k], track.ry[k], track.rz[k]],
        u: upOf(track, k),
        t: [track.tx[k], track.ty[k], track.tz[k]],
        hw: hw[k],
      };
    };
    // Mutable opts so recordBarrier can be wired once defined below (T3 drape
    // collision). Same object identity TrackModels.create closes over.
    const modelsOpts = {
      out, water: waterBuf, diagnostics, n, track, px, pz, hw,
      note,   // the registry, for a start/finish overheadSpan's "gantry" record (models.js)
      rails: surface.rails, upOf, emitFace: emit,
      terrainY: terrainYAt,
      // true = clear; false = on the road; "pit" = inside the pit complex, which
      // modelGroup records as superseded rather than as a required failure.
      // spotState owns the road/pit answer; this line only folds it back to the tri-state.
      preflight: (bounds) => {
        const spot = SceneryGuards.spotState({
          center: bounds.center, size: bounds.size, basis: bounds.basis,
          rejBox, pitRejected: () => guards.pitRejected(),
        });
        return !spot.road ? true : (spot.pit ? "pit" : false);
      },
      // HEIGHT-BLIND: is (x, z) within `margin` of the road's edge, at any
      // height? groundPatch asks it per cell of a patch the road hit (#5080).
      onRoad: (x, z, margin) => onTrack(x, z, margin),
      emitBox: (buf, c, size, col, basis) => raw.addBox(buf, c, size, col, basis),
      // A grounded point (node, side, metres beyond the edge, half-width)
      // inside the pit complex: the RAW landform emitters ask this chord by
      // chord, since they never pass the footprint guard.
      inPit: (k, side, dist, halfLat) => {
        const kk = M4.wrapIndex(k, n);
        const spot = SceneryGuards.spotState({
          k: kk, lat: side * (hw[kk] + dist), halfLat, inPitFootprint,
        });
        if (!spot.pit) return false;
        // The counter stays here: spotState only answers, it does not tally.
        _superseded.groundedSegments = (_superseded.groundedSegments || 0) + 1;
        return true;
      },
      frameAt,
      supportClear: (frame, spec) => {
        if (spec.supports === false) return true;
        const gap = spec.supportGap != null ? spec.supportGap : 1.5;
        const width = spec.supportWidth != null ? spec.supportWidth : 0.8;
        // Falsy clearance sizes the leg at CLEARANCE_BOX (5), not CLEARANCE_DEFAULT
        // (5.5). overheadSpan rejects that spec before a span is emitted (#7668 row 11).
        const height = Math.max(1, TrackModels.normaliseOverhead(spec, {
          mode: "falsy", fallback: TrackSceneryData.CLEARANCE_BOX,
        }).clearance);
        for (const side of [-1, 1]) {
          const o = side * (frame.hw + gap + width / 2);
          const c = [
            frame.c[0] + frame.r[0] * o + frame.u[0] * height / 2,
            frame.c[1] + frame.r[1] * o + frame.u[1] * height / 2,
            frame.c[2] + frame.r[2] * o + frame.u[2] * height / 2,
          ];
          // A leg on the pit complex is tolerated: a gantry or a bridge over
          // the pit straight has to stand somewhere, and a pier on the apron
          // is what a real one does.
          if (rejBox(c, [width, height, spec.depth || 1.4], [frame.r, frame.u, frame.t]) && !guards.pitRejected()) return false;
        }
        return true;
      },
      groundHeight: groundYAt,
      groundPoint: (k, side, dist, y) => {
        const i = M4.wrapIndex(k, n);
        const r = [track.rx[i], track.ry[i], track.rz[i]];
        const o = side * (hw[i] + dist);
        return [px[i] + r[0] * o, y, pz[i] + r[2] * o];
      },
    };
    // Every emitted modelGroup box (world XZ footprint), for the pit-straight
    // crowd's yield: a circuit's own stand is a modelGroup, which claims no
    // barrier face or mass, so barrierClear alone never saw it (#5998).
    const modelFoots = [];
    modelsOpts.onEmitted = (id, box) => {
      const b = box.basis, r = [b[0][0], b[0][2]], f = [b[2][0], b[2][2]];
      const rl = Math.hypot(r[0], r[1]) || 1, fl = Math.hypot(f[0], f[1]) || 1;
      modelFoots.push({ x: box.center[0], z: box.center[2], r: [r[0] / rl, r[1] / rl], f: [f[0] / fl, f[1] / fl],
                        hr: box.size[0] / 2, hf: box.size[2] / 2 });
    };
    const inModelFoot = (x, z, m) => modelFoots.some((q) => {
      const dx = x - q.x, dz = z - q.z;
      return Math.abs(dx * q.r[0] + dz * q.r[1]) <= q.hr + m && Math.abs(dx * q.f[0] + dz * q.f[1]) <= q.hf + m;
    });
    const models = TrackModels.create(modelsOpts);
    if (region) {
      const group = models.modelGroup, span = models.overheadSpan;
      models.modelGroup = (id, bounds, emit, opts) => region.whole(bounds, () => group(id, bounds, emit, opts));
      models.overheadSpan = (spec) => {
        const s = spec || {}, f = frameAt(s.frac || 0);
        if (!f) return span(spec);
        const clearanceBox = TrackModels.normaliseOverhead(s, {
          mode: "falsy", fallback: TrackSceneryData.CLEARANCE_BOX,
        }).clearance;
        const height = 2 * Math.abs(f.c[1] - (surface.floorY || 0)) + 2 * Math.abs(clearanceBox) + 20;
        return region.whole({ center: f.c, size: [Math.abs(s.span || f.hw * 2 + 6) + 2 * Math.abs(s.offset || 0), height, Math.abs(s.depth || 1.4) + 4], basis: [f.r, f.u, f.t] }, () => span(spec));
      };
    }
    let sceneryTheme = null, landmarkKit = null, circuitKit = null;
    try {
      if (typeof SceneryThemes !== "undefined" && SceneryThemes &&
          typeof SceneryThemes.resolve === "function") {
        const themeName = def.sceneryTheme ||
          (def.street ? "street" : def.theme === "desert" ? "desert" : "permanent");
        sceneryTheme = SceneryThemes.resolve(
          themeName,
          def.sceneryThemeOverrides,
          { night: NIGHT, weather: track._weather || "dry" },
        );
      }
      if (sceneryTheme && typeof LandmarkKit !== "undefined" && LandmarkKit &&
          typeof LandmarkKit.create === "function") {
        landmarkKit = LandmarkKit.create({
          box: (stage, c, size, color, basis) => addBox(stage, c, size, color, basis),
          prism: (stage, c, size, color, basis) => addPrism(stage, c, size, color, basis),
          cylinder: (stage, c, radius, height, color, seg, basis) =>
            addCyl(stage, c, radius, height, color, seg, basis),
          frustum: (stage, c, rB, rT, h, color, seg, basis) =>
            addFrustum(stage, c, rB, rT, h, color, seg, basis),
        });
      }
      if (sceneryTheme && landmarkKit && typeof CircuitKit !== "undefined" && CircuitKit &&
          typeof CircuitKit.create === "function") {
        circuitKit = CircuitKit.create({
          models, landmarks: landmarkKit, theme: sceneryTheme,
          frameAt, groundHeight: groundYAt, hash,
          // The engine builds the garages from track.pit now; a circuit's
          // kit.pitBuilding() call is honoured as a no-op so nothing lands twice.
          pitBuilt: !!(track.pit && track.pit.hasBays),
        });
      }
    } catch (_) {
      sceneryTheme = landmarkKit = circuitKit = null;
    }
    const modelGroup = (id, bounds, emit, opts) => models.modelGroup(id, bounds, emit, opts);

    // Every guard in this file is HORIZONTAL (onTrack/rejBox/blockAt keep props
    // off the racing line); nothing asserted that a prop meets the ground, and
    // every floating-scenery defect found by tools/track/float-audit.cjs was vertical.
    // These three close that gap by expressing intent instead of arithmetic.
    const UPV = [0, 1, 0];

    // A wrong-SHAPE call (the object form docs/SCENERY-API.md once showed:
    // seat.prism(out, {on, at, size}) / foundation(out, {footprint, at, top}))
    // emits nothing and returns false like a guard drop, so it failed silently.
    // Say so once per helper per build; verify-track lists it under warnings.
    const _shapeWarned = new Set();
    const shapeWarn = (name, why) => {
      if (_shapeWarned.has(name)) return;
      _shapeWarned.add(name);
      Log.warn("scenery", `${def && def.id}: ${name}() called with the wrong shape (${why}) — nothing emitted; see docs/SCENERY-API.md`);
    };
    const seatArgs = (name, foot, sz) => {
      if (Array.isArray(foot) && Array.isArray(sz)) return true;
      shapeWarn("seat." + name, `expects (out, foot[3], size[3], col, basis), got a ${foot && typeof foot === "object" && !Array.isArray(foot) ? "spec object" : typeof foot} foot`);
      return false;
    };
    const seat = {
      box:     (o, foot, sz, col, b) => seatArgs("box", foot, sz) && addBox(o, vadd(foot, (b ? b[1] : UPV), sz[1] / 2), sz, col, b),
      prism:   (o, foot, sz, col, b) => seatArgs("prism", foot, sz) && addPrism(o, foot, sz, col, b),
      cyl:     (o, foot, rad, h, col, seg, b) => addCyl(o, foot, rad, h, col, seg, b),
      cone:    (o, foot, rad, h, col, seg, b) => addCone(o, foot, rad, h, col, seg, b),
      frustum: (o, foot, r0, r1, h, col, seg, b) => addFrustum(o, foot, r0, r1, h, col, seg, b),
    };

    // groundAt(): THE height a foot stands at (#7333). One sample at (x, z) by
    // default; with `size` [w, d] (+ `basis`, as foundation) the 3x3 footprint
    // corners, edge midpoints and centre, reduced by `pick` (read only with `size`): "lo" (lowest, for
    // a fill that must reach the ground), "hi" (highest, for a lift that must
    // clear it) or "mid" (the centre sample; the mean of the finite samples when
    // the centre is off the ribbon). When EVERY sample is off the rendered
    // ribbon it returns `fallback` and counts the miss on
    // diagnostics.groundFallback: the explicit, audited form of the 106
    // hand-written `gy != null ? gy : a.c[1]` fallbacks (#7332).
    const FOOT9 = [-0.5, 0, 0.5];
    const sampleFootprint = (cx, cz, size, basis, fn) => {
      const b = basis || [[1, 0, 0], UPV, [0, 0, 1]];
      const r = b[0], f = b[2];
      for (const sx of FOOT9) for (const sf of FOOT9) {
        const x = cx + r[0] * sx * size[0] + f[0] * sf * size[1];
        const z = cz + r[2] * sx * size[0] + f[2] * sf * size[1];
        const y = terrainYAt(x, z);
        if (y != null && Number.isFinite(y)) fn(y, sx === 0 && sf === 0);
      }
    };
    const groundAt = (x, z, opts) => {
      const o = opts || {};
      const fallback = o.fallback !== undefined ? o.fallback : null;
      if (!o.size) {
        const y = terrainYAt(x, z);
        if (y != null && Number.isFinite(y)) return y;
        diagnostics.groundFallback++;
        return fallback;
      }
      const pick = o.pick || "mid";
      let lo = Infinity, hi = -Infinity, sum = 0, cnt = 0, mid = null;
      sampleFootprint(x, z, o.size, o.basis, (y, centre) => {
        if (y < lo) lo = y;
        if (y > hi) hi = y;
        sum += y; cnt++;
        if (centre) mid = y;
      });
      if (!cnt) { diagnostics.groundFallback++; return fallback; }
      return pick === "lo" ? lo : pick === "hi" ? hi : mid != null ? mid : sum / cnt;
    };

    // foundation(): fill from `top` down to the LOWEST ground under the
    // footprint. Samples corners AND centre, because a single groundYAt() reuse
    // across a wide model assumes flat ground (Imola's village stood 47 m clear
    // of its hillside that way). Sinks below grade so the seam never shows and
    // inherits addBox's on-track rejection.
    const foundation = (o, spec) => {
      spec = spec || {};
      const c = spec.center, size = spec.size, top = spec.top;
      if (!c || !size || !Number.isFinite(top)) {
        if (!c && !size && (spec.footprint || spec.at))
          shapeWarn("foundation", "expects {center[3], size[w,d], top}, got {footprint, at}");
        return false;
      }
      const b = spec.basis || [[1, 0, 0], UPV, [0, 0, 1]];
      let lo = Infinity;
      sampleFootprint(c[0], c[2], size, b, (y) => { if (y < lo) lo = y; });
      if (!Number.isFinite(lo)) lo = Number.isFinite(spec.ground) ? spec.ground : NaN;
      if (!Number.isFinite(lo)) return false;
      const embed = spec.embed != null ? spec.embed : 0.6;
      const h = (top - lo) + embed;
      if (h <= 0.05) return false;
      return addBox(o, [c[0], lo - embed + h / 2, c[2]],
                    [size[0], h, size[1]], spec.col || [0.42, 0.43, 0.47], b);
    };

    // cantilever(): a head offset from a mast MUST carry a visible member.
    // Hungaroring's lamps omitted the arm and 168 heads hovered beside bare
    // poles — the exact signature float-audit reports.
    const cantilever = (o, top, outM, side, headSz, headCol, armCol, b) => {
      const rr = b ? b[0] : [1, 0, 0];
      const reach = Math.abs(outM);
      if (reach > 0.35)
        addBox(o, vadd(top, rr, side * outM / 2), [reach + 0.5, 0.18, 0.22],
               armCol || [0.30, 0.30, 0.34], b);
      addBox(o, vadd(top, rr, side * outM), headSz, headCol, b);
    };
    const overheadSpan = (spec) => models.overheadSpan(spec);
    // Water finds its level at the LOCAL ground, not the lap's global low point.
    // pyMin - 0.8 buried Eau Rouge's brook ~50 m under the valley floor (and every
    // other elevated pond) while coastal sheets whose terrainY ≈ pyMin looked fine.
    // waterSurface samples terrainYAt here; waterEmit keeps a flat pyMin - 0.82 on
    // purpose (far cells with no terrain hit, never hillside ponds).
    const waterLevelY = (x, z, fallbackY) => {
      const gy = terrainYAt(x, z);
      return (gy != null ? gy : fallbackY) - 0.8;
    };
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
      const cells = new Map();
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
            cells.set(Math.floor(x / c) + "|" + Math.floor(z / c), 1);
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
      const rows = new Map();                   // iz -> sorted list of ix
      for (const key of cells.keys()) {
        const p = key.indexOf("|");
        const ix = +key.slice(0, p), iz = +key.slice(p + 1);
        if (onTrack((ix + 0.5) * c, (iz + 0.5) * c, c / 2 + 1.5)) continue;
        const occupiedKey = c + "|" + key;
        if (waterOccupied.has(occupiedKey)) continue;
        waterOccupied.add(occupiedKey);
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
      const span = Math.abs(s1 - s0) >= 1 - 1e-9 ? n - 1 : ((k1 - k0) + n) % n;
      return waterEmit(waterRaster(k0, k0 + span, side, gap0, gap1, c), c, col, opts);
    };
    // T3 draped groundPatch lives in TrackModels (models.js); thin wrapper here.
    const groundPatch = (k, side, gap, sz, col, opts) =>
      models.groundPatch(Object.assign({ k, side, gap, size: sz, color: col }, opts || {}));
    const groundedSegments = (spec) => models.groundedSegments(spec);
    const barSegs = [];
    const SEG = 5;                      // stride of one barSegs record
    // No widest-half-width allowance in barrierClear()'s cell sweep:
    // barGridInsert already buckets by inflated bounds (proof at that call site).
    // Append, and keep the spatial index LIVE rather than dropping it. Nulling
    // barGrid here would make the next barrierClear() re-bucket every segment,
    // and hedge() is a query-then-dirty pair by construction
    // (js/track/scenery/nature.js queries the clearance, then indexSolid()s its
    // own footprint) — so a circuit calling hedge() in a loop rebuilds a
    // monotonically growing index once per call (redbull, ~170 hedge() calls
    // inside every(36): 171 rebuilds, 938,569 segments, ~1.0 s, 41% of its prop
    // build). Incremental insert honours the same invariant ("queries run
    // mid-scenery") — the grid is never stale, because it is never behind.
    const pushSeg = (x0, z0, x1, z1, w) => {
      const i = barSegs.length;
      barSegs.push(x0, z0, x1, z1, w);
      if (barGrid) barGridInsert(i);
    };
    // Tighten the driving boundary along a solid barrier placed from lap-fraction
    // s0→s1 on `side` at clearance `gap` beyond the road edge. Skips nodes where
    // the barrier geometry would be suppressed (a parallel stretch of track), so
    // we never raise a phantom wall the player can't see.
    // `tighten` separates two things.
    // spatial index is about where SOLID GEOMETRY stands; tightening barL/barR
    // is about where the CAR is allowed to go. They are not the same question,
    // and a catch fence is the case that proves it: it is solid enough that a
    // tree must not grow through it, but it sits back beyond the runoff, so
    // moving the driving limit out to meet it would change how the circuit
    // drives. indexBarrier() registers the geometry without touching physics.
    const scanBarrier = (s0, s1, side, gap, tighten) => {
      // Sign-safe wrap: callers hand in `s - halfFrac`, which goes negative for
      // a span crossing the start line, and JS % keeps the sign — a negative k
      // read undefined rx/ry (NaN face) and wrote arr[-k] as a silent no-op, so
      // the pre-seam part of the span got no limit tightening and no index.
      const k0 = M4.wrapIndex(s0 * n, n), k1 = M4.wrapIndex(s1 * n, n);
      const span = Math.abs(s1 - s0) >= 1 - 1e-9 ? n - 1 : ((k1 - k0) + n) % n;
      const arr = side > 0 ? track.barR : track.barL;
      let prev = null;                  // previous recorded face point, for segments
      for (let i = 0; i <= span; i++) {
        const k = (k0 + i) % n;
        const r = [track.rx[k], track.ry[k], track.rz[k]];
        const o = side * (hw[k] + gap);
        const fx = px[k] + r[0] * o, fz2 = pz[k] + r[2] * o;
        if (onTrack(fx, fz2, 0.3)) { prev = null; continue; }
        if (tighten) {
          const lim = Math.max(hw[k] - 1.2, hw[k] + gap - WALL_CLEAR);
          if (lim < arr[k]) arr[k] = lim;
        }
        // Feed the spatial index below. `prev` resets on a suppressed node so we
        // never bridge a segment across a gap where no barrier is actually built.
        if (prev) pushSeg(prev[0], prev[1], fx, fz2, 0);
        prev = [fx, fz2];
      }
    };
    const recordBarrier = (s0, s1, side, gap) => scanBarrier(s0, s1, side, gap, true);
    modelsOpts.recordBarrier = recordBarrier;
    const indexBarrier = (s0, s1, side, gap) => scanBarrier(s0, s1, side, gap, false);
    // Register a SOLID model's footprint (not just a face) so foliage and other
    // placement guards can see it. `s0→s1` on `side`, its inner face `gap`
    // beyond the road edge, `width` across. The recorded centreline sits half a
    // width out from the inner face and carries width/2 as its half-width, so
    // barrierClear() measures from the model's SURFACE. Purely geometric — it
    // never touches barL/barR, exactly like indexBarrier().
    const indexSolid = (s0, s1, side, gap, width) => {
      const halfW = Math.max(0, (width || 0) / 2);
      // Same sign-safe wrap as scanBarrier — negative s0 crossed the seam.
      const k0 = M4.wrapIndex(s0 * n, n), k1 = M4.wrapIndex(s1 * n, n);
      const span = Math.abs(s1 - s0) >= 1 - 1e-9 ? n - 1 : ((k1 - k0) + n) % n;
      let prev = null;
      for (let i = 0; i <= span; i++) {
        const k = (k0 + i) % n;
        const o = side * (hw[k] + gap + halfW);
        const cx = px[k] + track.rx[k] * o, cz = pz[k] + track.rz[k] * o;
        if (onTrack(cx, cz, 0.3)) { prev = null; continue; }
        if (prev) pushSeg(prev[0], prev[1], cx, cz, halfW);
        prev = [cx, cz];
      }
    };
    const indexSolidAt = (k, side, dist, halfW, halfLen) => {
      const kk = ((k % n) + n) % n;
      const o = side * (hw[kk] + dist);
      const cx = px[kk] + track.rx[kk] * o, cz = pz[kk] + track.rz[kk] * o;
      const L = Math.max(0, halfLen || 0);
      const tx = track.tx[kk] * L, tz = track.tz[kk] * L;
      pushSeg(cx - tx, cz - tz, cx + tx, cz + tz, Math.max(0, halfW || 0));
    };
    // Buildings come from three independent producers — cityFront's row, the
    // neonTower front/back rows, and bespoke per-track calls — and none of them
    // knows what the others already placed. Each steps by CENTRELINE arc
    // length while standing metres out from the road edge, where the true world
    // chord shrinks by (1 - curvature*distance), so on a street circuit's
    // corners their footprints simply share volume (baku: 8 m between adjacent
    // facades, 11.5 m between a row unit and a tower).
    //
    // Re-spacing the rows was tried and made things WORSE fleet-wide (478 ->
    // 488 severe interpenetration spots): narrowing a unit moves its centre,
    // which just relocates the collision to a different producer. So don't
    // re-space — let the mass that got there first WIN, and make the later one
    // yield. `massBlocked` answers "is this footprint already occupied", and
    // the caller drops it.
    //
    // Footprints are oriented rectangles; the test is a cheap separating-axis
    // check on the two rectangles' own axes (exact for the rectangle-vs-
    // rectangle case, unlike an AABB, which on a diagonal street over-reports
    // by metres and would delete half the skyline).
    // One XZ spatial hash for the mass and barrier indexes (#6484 row 7): an id
    // is bucketed in every `cell`-metre cell its rect touches; forRect visits a
    // query rect's cells in x-then-z order and each bucket in insertion order,
    // and stops at the first id `hit` returns true for. Both cells are 24 m
    // (more than any canopy), as nature.js's TREE_CELL, tied by this comment.
    const MASS_CELL = 24, BAR_CELL = 24;
    const cellMap = (cell) => {
      const m = new Map(), key = (cx, cz) => cx * 100003 + cz;
      return {
        get size() { return m.size; },
        insertRect(x0, z0, x1, z1, id) {
          const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
          const cz0 = Math.floor(z0 / cell), cz1 = Math.floor(z1 / cell);
          for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
            const k = key(cx, cz);
            let b = m.get(k); if (!b) m.set(k, b = []);
            b.push(id);
          }
        },
        forRect(x0, z0, x1, z1, hit) {
          const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
          const cz0 = Math.floor(z0 / cell), cz1 = Math.floor(z1 / cell);
          for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
            const b = m.get(key(cx, cz)); if (!b) continue;
            for (let j = 0; j < b.length; j++) if (hit(b[j])) return true;
          }
          return false;
        },
      };
    };
    // Spatial mass index (world XZ) — same CELL pattern as barSegs below.
    // PERF-FINDINGS: flat masses made massBlocked O(buildings²); SAT stays exact,
    // only candidate gathering is culled by the grid.
    const masses = [];
    let massGrid = null;
    const massGridInsert = (i) => {
      const m = masses[i], r = m.r;
      massGrid.insertRect(m.c[0] - r, m.c[2] - r, m.c[0] + r, m.c[2] + r, i);
    };
    const buildMassGrid = () => {
      massGrid = cellMap(MASS_CELL);
      for (let i = 0; i < masses.length; i++) massGridInsert(i);
    };
    // massBlocked's query box, read by ONE massHit closure: a closure and 5 arrays per call and candidate were
    // ~25 VM ms a 3-build okayama profile (#9055). Same SAT, same order: the axes are q.ax, q.az, m.ax, m.az.
    const mq = { c: null, ax: null, az: null, hw: 0, hd: 0 };
    const satApart = (x, z, dx, dz, m) => {
      const L = Math.hypot(x, z) || 1;
      const ux = x / L, uz = z / L, ax = mq.ax, az = mq.az;
      const p1 = mq.hw * Math.abs(ax[0] * ux + ax[2] * uz) + mq.hd * Math.abs(az[0] * ux + az[2] * uz);
      const p2 = m.hw * Math.abs(m.ax[0] * ux + m.ax[2] * uz) + m.hd * Math.abs(m.az[0] * ux + m.az[2] * uz);
      return Math.abs(dx * ux + dz * uz) > p1 + p2;
    };
    const massHit = (mi) => {
      const m = masses[mi], c = mq.c;
      const dx = c[0] - m.c[0], dz = c[2] - m.c[2];
      if (dx * dx + dz * dz > (mq.hw + mq.hd + m.r) * (mq.hw + mq.hd + m.r)) return false;
      return !(satApart(mq.ax[0], mq.ax[2], dx, dz, m) || satApart(mq.az[0], mq.az[2], dx, dz, m) ||
        satApart(m.ax[0], m.ax[2], dx, dz, m) || satApart(m.az[0], m.az[2], dx, dz, m));
    };
    const massBlocked = (c, w, d, b, shrink) => {
      const ax = b[0], az = b[2];
      const hw1 = w / 2 * (shrink || 1), hd1 = d / 2 * (shrink || 1);
      if (!massGrid) buildMassGrid();
      if (!massGrid.size) return false;
      const reach = hw1 + hd1;
      mq.c = c; mq.ax = ax; mq.az = az; mq.hw = hw1; mq.hd = hd1;
      return massGrid.forRect(c[0] - reach, c[2] - reach, c[0] + reach, c[2] + reach, massHit);
    };
    const massAdd = (c, w, d, b) => {
      const i = masses.length;
      masses.push({ c: [c[0], c[1], c[2]], hw: w / 2, hd: d / 2,
                    ax: b[0], az: b[2], r: Math.hypot(w / 2, d / 2) });
      if (massGrid) massGridInsert(i);
    };
    // Reserve only the newly emitted geometry, including overhangs and tilted
    // dish/mast axes. Accumulators expose storage through _data, not [index].
    // Use a horizontal orthonormal frame so the mass rectangle and geometric
    // solid segment agree without changing the per-node driving limits.
    const reserveEmittedSolid = (buf, start, basis) => {
      const end = buf.pos.length, pos = buf.pos._data || buf.pos;
      const rl = Math.hypot(basis[0][0], basis[0][2]);
      if (end <= start || rl < 1e-8) return false;
      const r = [basis[0][0] / rl, 0, basis[0][2] / rl];
      const sign = r[0] * basis[2][2] - r[2] * basis[2][0] < 0 ? -1 : 1;
      const t = [-r[2] * sign, 0, r[0] * sign];
      let r0 = Infinity, r1 = -Infinity, t0 = Infinity, t1 = -Infinity;
      for (let i = start; i < end; i += 3) {
        const x = pos[i], z = pos[i + 2];
        const a = x * r[0] + z * r[2], b = x * t[0] + z * t[2];
        r0 = Math.min(r0, a); r1 = Math.max(r1, a);
        t0 = Math.min(t0, b); t1 = Math.max(t1, b);
      }
      if (![r0, r1, t0, t1].every(Number.isFinite) || r1 <= r0 || t1 <= t0) return false;
      const rc = (r0 + r1) / 2, tc = (t0 + t1) / 2;
      const c = [r[0] * rc + t[0] * tc, 0, r[2] * rc + t[2] * tc];
      massAdd(c, r1 - r0, t1 - t0, [r, [0, 1, 0], t]);
      const halfD = (t1 - t0) / 2;
      pushSeg(c[0] - t[0] * halfD, c[2] - t[2] * halfD,
              c[0] + t[0] * halfD, c[2] + t[2] * halfD, (r1 - r0) / 2);
      return true;
    };
    // Every existing guard in this engine is horizontal-vs-ROAD (onTrack,
    // rejBox, blockAt) or vertical (the support/grounding tests). None is
    // horizontal-vs-BARRIER — which is why tree crowns still grow through
    // catch fences. barL/barR cannot close that gap: they hold the DRIVING
    // limit, a per-node LATERAL number, so (a) a close fence records a SMALL
    // clearance and clamping against it can only ever push a prop out to the
    // 9 m runoff default, never past the fence, and (b) a barrier belonging to
    // a DIFFERENT part of the lap — Suzuka's pit straight running alongside
    // the Esses verge, Spa's Raidillon wrapping back onto Kemmel — is not
    // expressible in a per-node lateral table at all. Both cases are the same
    // question asked in the wrong space. Here the barrier's actual face is
    // stored as world-space SEGMENTS, so the query is a plain point-to-segment
    // distance that neither knows nor cares which node a wall came from.
    // Built lazily on the first query, then kept CURRENT by pushSeg — which is
    // the only writer of barSegs, so the grid can never fall behind it.
    // forestEdge() queries mid-scenery, while barriers are still being
    // registered around it; a grid merely cached once would go stale and
    // silently under-report for everything planted afterwards.
    let barGrid = null;
    const barGridInsert = (i) => {
      const x0 = barSegs[i], z0 = barSegs[i + 1], x1 = barSegs[i + 2], z1 = barSegs[i + 3];
      // Bucket by the INFLATED bounds: a wide record (a grandstand, a
      // building) reaches into cells its centre line never enters, and a
      // query in one of those cells must still find it.
      const w = barSegs[i + 4];
      barGrid.insertRect(Math.min(x0, x1) - w, Math.min(z0, z1) - w, Math.max(x0, x1) + w, Math.max(z0, z1) + w, i);
    };
    const buildBarGrid = () => {
      barGrid = cellMap(BAR_CELL);
      for (let i = 0; i < barSegs.length; i += SEG) barGridInsert(i);
    };
    // Distance² from (x,z) to segment i of barSegs.
    const segDist2 = (i, x, z) => {
      const x0 = barSegs[i], z0 = barSegs[i + 1];
      const dx = barSegs[i + 2] - x0, dz = barSegs[i + 3] - z0;
      const len2 = dx * dx + dz * dz;
      let t = len2 > 1e-9 ? ((x - x0) * dx + (z - z0) * dz) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - (x0 + dx * t), ez = z - (z0 + dz * t);
      return ex * ex + ez * ez;
    };
    // True when NO recorded barrier face lies within `r` metres of (x,z).
    const barrierClear = (x, z, r) => {
      if (!barGrid) buildBarGrid();
      if (!barGrid.size) return true;
      return !barGrid.forRect(x - r, z - r, x + r, z + r, (i) => {
        const rr = r + barSegs[i + 4];
        return segDist2(i, x, z) < rr * rr;
      });
    };
    // Walk a candidate tree OUTWARD (never inward — inward is the road) until
    // its crown clears every recorded barrier face. Returns the adjusted trunk
    // distance, or null when nothing within reach is clear, in which case the
    // caller drops the tree: a missing tree in a gap with no room for one reads
    // as correct, a tree growing through a catch fence never does.
    const clearTreeDist = (k, side, dist, crown) => {
      const kk = ((k % n) + n) % n;
      const rx = track.rx[kk], rz = track.rz[kk];
      const at = (dd) => {
        const o = side * (hw[kk] + dd);
        return [px[kk] + rx * o, pz[kk] + rz * o];
      };
      // Barrier-clear AND road-clear, against the WHOLE lap. The distance is
      // measured from the anchor segment's edge, but a park circuit loops back
      // on itself: buenos_aires planted woodland 30 m off one straight and a
      // tree landed with its canopy 8.8 m from the CENTRELINE of the parallel
      // stretch across the loop — 3.5 m of foliage over that road's verge.
      // onTrack() is the world-space test against every segment, so a spot
      // that clears its own road but overhangs another one is rejected the
      // same way a fence conflict is: push out, or drop the tree.
      // The crown is also the clearance from the PIT COMPLEX (the fourth
      // argument): a tree planted at its trunk's radius stood at the garage
      // line with its crown through the bay roofs.
      const ok = (p) => barrierClear(p[0], p[1], crown) && !onTrack(p[0], p[1], crown, crown);
      let p = at(dist);
      if (ok(p)) return dist;
      for (let extra = 1.5; extra <= 12; extra += 1.5) {
        p = at(dist + extra);
        if (ok(p)) return dist + extra;
      }
      return null;
    };
    let placeSeq = 0;
    const THIN_PROP_H = 0.85;   // 0.8 m base sink + 5 cm: a shorter prop's top sits at or under the ground
    // `deeper` (m) moves the box's BURIED foot only (negative lifts it) — its
    // top, jitter and driving limit stay those of `sz` — so two boxes placed
    // on one spot do not share the 0.8 m-sunk underside plane: the retail
    // block + skirt pair was 794 flat-coplanar pairs up to 63 m2.
    const place = (k, side, dist, sz, col, deeper) => {
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = upOf(track, k);
      // A per-call SLOT, not a hash: a continuous random jitter landed two
      // placed props a millimetre or two apart (spa, jerez), which fights at
      // any range. TrackGeom.SEP_SLOTS, like groundPatch's patchSeq and
      // spectatorHill's hillSeq: consecutive props — the ones that stand at
      // the same spot (a box and its sign band) — are >= MIN_SEP apart across
      // the road, and no slot sits within MIN_SEP of a 0.1 m authored plane.
      // Collision and the solid index still read the authored `dist`.
      const jitter = TrackGeom.SEP_SLOTS[placeSeq++ % 4];
      const o = side * (hw[k] + dist + jitter);
      const cx = px[k] + r[0] * o, cz = pz[k] + r[2] * o;
      // skip if this prop would overlap a parallel stretch of track
      if (onTrack(cx, cz, sz[0] / 2 + 1.5)) {
        noteSuppressed("place", `place SUPPRESSED at k=${k} side=${side}: dist=${dist} sz[0]=${sz[0]} (need dist>${(sz[0]/2+1.5).toFixed(1)})`);
        return;
      }
      const gy = terrainYAt(cx, cz);
      const dz = deeper || 0, hh = (sz[1] + dz) / 2;
      const c = [cx, (gy !== null ? gy : groundYAt(k, dist)) + hh - dz - 0.8, cz];
      if (addBox(out, c, dz ? [sz[0], sz[1] + dz, sz[2]] : sz, col, [r, u, t]) === false) return;   // on-track: dropped, no phantom barrier
      const top = [c[0] + u[0] * hh, c[1] + u[1] * hh, c[2] + u[2] * hh];
      note("prop", c, sz, { k, side });
      // solid box → the car must stop before its inner face (sz[0] across, sz[2] long).
      // Not a box shorter than the 0.8 m sink + 5 cm: its top is at or under the
      // ground, so it is a buried kerb flash / paint decal — a wall there is an
      // INVISIBLE wall 0.4-2 m past the road edge on 12 circuits (2026-09-24 audit).
      if (sz[1] >= THIN_PROP_H) blockAt(k, side, dist - sz[0] / 2, sz[2] / 2);
      // …and the scenery engine must know a solid body physically stands here,
      // which blockAt does NOT say — it only moves the driving limit. Without
      // this, roadside foliage happily grows straight through every placed prop.
      indexSolidAt(k, side, dist, sz[0] / 2, sz[2] / 2);
      return { top, basis: [r, u, t] };   // what a fitting mounted on it needs
    };
    // One lighting family: "lamps" canonical; "floodlights"/"lighting" aliases.
    const LIGHTING_KINDS = { lamps: 1, floodlights: 1, lighting: 1 };
    const HKSHIFT = Math.round(TrackSpace.sceneryOriginDelta(def) * n);
    const HK = (k) => M4.wrapIndex(Math.round(k) - HKSHIFT, n);
    // Phase every() by the same shift so the walk revisits the same places.
    const every = (m, fn) => {
      const stp = Math.max(1, Math.round(m / sceneryStepM));
      for (let i = 0; i < n; i += stp) fn((i + HKSHIFT) % n);
    };
    // dressingExclusions are authored in the def's scenery frame, exactly like
    // the range helpers on the api (wall / hedge / cityFront …), so each window
    // goes through TrackSpace.sceneryRange and its side flips on a reversed lap
    // — the rule then sits where the circuit's own bespoke calls land. Adding
    // the origin shift alone lands singapore's (reverse + mirror) "no generic
    // city under my cityFront facades" rules on the other side of the road, a
    // third of a lap away. Resolved ONCE per build; an
    // absent s0/s1 still means the whole lap.
    const exclusionRules = (def.dressingExclusions || []).map((rule) => {
      const kinds = rule.kinds || (rule.kind ? [rule.kind] : ["all"]);
      const open = rule.s0 == null || rule.s1 == null;
      const r = open ? { s0: 0, s1: 1 } : TrackSpace.sceneryRange(def, Number(rule.s0), Number(rule.s1));
      const full = open || Math.abs(r.s1 - r.s0) >= 1 - 1e-9;
      const side = rule.side == null ? null : (def.reverse ? -Number(rule.side) : Number(rule.side));
      return { kinds, side, s0: r.s0, s1: r.s1, full };
    });
    const dressingExcluded = (kind, k, side) => {
      if (!exclusionRules.length) return false;
      const frac = (((k % n) + n) % n) / n;
      for (const rule of exclusionRules) {
        let hit = rule.kinds.includes("all") || rule.kinds.includes(kind);
        // Any lighting-family rule matches any lighting-family query.
        if (!hit && LIGHTING_KINDS[kind]) hit = rule.kinds.some((knd) => LIGHTING_KINDS[knd]);
        if (!hit) continue;
        if (rule.side != null && side != null && rule.side !== Number(side)) continue;
        const inside = rule.full || (rule.s1 < rule.s0 ? frac >= rule.s0 || frac <= rule.s1 : frac >= rule.s0 && frac <= rule.s1);
        if (inside) return true;
      }
      return false;
    };

    // prop(): place a roadside object by CLEARANCE. `gap` is how far the box's
    // inner face sits beyond the road edge, so however wide the box is it can
    // never reach the tarmac and loom as a wall against the car. Inherits
    // place()'s onTrack overlap guard and base-sink.
    const prop = (k, side, gap, sz, col) => place(k, side, gap + sz[0] / 2, sz, col);
    // groundPlane(): a large flat feature (water / sand / paddock apron) whose
    // top sits just below the LOCAL track height at k — never the global minimum,
    // which on elevation-changing circuits floats up as a ceiling or rises as a
    // wall. Skipped if it would overlap any stretch of track.
    const groundPlane = (k, side, gap, sz, col, water) => {
      return water
        ? waterSurface(k, side, gap, sz, col, { id: `ground-plane-water-${k}` })
        : groundPatch(k, side, gap, sz, col, { id: `ground-plane-${k}`, samples: 4 });
    };
    // backdrop(): a distant scenery box (skyline, hills, dunes) on the horizon.
    // Tall things go far enough back that they never clip the viewport edge, and
    // onTrack keeps them off any parallel stretch. Anchored to local py[k].
    // Box is track-aligned ([t,u,r] basis) so its large face always runs parallel
    // to the road — a forward camera only ever sees the thin sz[2] edge, never
    // the full sz[0]×sz[1] face regardless of the track's world-space heading.
    const backdrop = (k, side, dist, sz, col, opts) => {
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = upOf(track, k);
      const o = side * (hw[k] + dist);
      const cx = px[k] + r[0] * o, cz = pz[k] + r[2] * o;
      // noteSuppressed, NOT a bare Log.info, so these drops reach the tests,
      // the tools and the __apex hooks: 539 suppressed backdrops fleet-wide,
      // 295 at redbull alone (43 % of its calls).
      // MARGIN LEFT ALONE ON PURPOSE. sz[0] is the length ALONG the tangent
      // (addBox below uses basis [t, u, r]; the reach toward the road is
      // sz[2]/2), so this is the along-track-as-radial shape already fixed for
      // billboards in js/track/scenery/city.js. The correction is NOT a swap: measured,
      // an oriented footprint test suppresses MORE (618 vs 539) — it recovers
      // 11 and drops 90 that currently render. Numbers and the decision:
      // docs/PERF-FINDINGS.md 2u.
      if (onTrack(cx, cz, sz[0] / 2 + 6)) {
        noteSuppressed("backdrop", `backdrop SUPPRESSED at k=${k} side=${side}: dist=${dist} sz[0]=${sz[0]}`);
        return;
      }
      // distant scenery settles to the lap's low baseline (groundYAt past the last
      // ribbon vert returns it), so a ridge/skyline never floats on a high section
      // …but where the drawn terrain reaches it and stands over the whole
      // body (shanghai's 30.6 m shed: profile -2.0, terrain >= 6.26 at every
      // corner, invisible — #5088), it stands on the lowest terrain corner.
      let base = groundYAt(k, dist), lowT = Infinity;
      for (const [a, c] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const g = terrainYAt(cx + t[0] * a * sz[0] / 2 + r[0] * c * sz[2] / 2, cz + t[2] * a * sz[0] / 2 + r[2] * c * sz[2] / 2);
        lowT = Number.isFinite(g) ? Math.min(lowT, g) : -Infinity;
      }
      if (lowT !== Infinity && lowT > base + sz[1] - 2.5) base = lowT;
      const cy0 = base + sz[1] / 2 - 2;
      const greenDom = col[1] > col[0] && col[1] > col[2] * 1.05;
      if (greenDom) {
        const foot = base - 2;
        const R = Math.max(sz[0], sz[2]) * 0.5 * (0.92 + hash(k * 2.3 + side) * 0.2);
        const H = sz[1] * (0.9 + hash(k * 3.7 + side * 1.3) * 0.35);
        const c1 = [col[0], col[1], col[2]];
        const c3 = [col[0] * 0.92, col[1] * 0.94, col[2] * 0.92];   // shaded crown
        out._mat = MAT.FOLIAGE;
        addFrustum(out, [cx, foot, cz], R, R * 0.5, H * 0.5, c1, 7);  // rounded base
        addCone(out,    [cx, foot + H * 0.5, cz], R * 0.5, H * 0.5, c3, 7);  // dome cap
        out._mat = 0;
        return;
      }
      const isBld = sz[1] > 26 && sz[1] > sz[2];
      // Night skyline walls get a small glow floor so they aren't black planes.
      const bcol = (isBld && NIGHT)
        ? [Math.max(col[0], 0.20), Math.max(col[1], 0.19), Math.max(col[2], 0.24)] : col;
      // Warm/tan, non-building, non-green masses read as desert dunes/mesas.
      const sandy = !isBld && col[0] > 0.45 && col[0] > col[2] + 0.04 && col[1] > col[2];
      out._mat = isBld ? MAT.CONCRETE : sandy ? MAT.SAND : 0;
      addBox(out, [cx, cy0, cz], sz, bcol, [t, u, r]);
      out._mat = 0;
      if (isBld) {
        const lit = NIGHT;
        const win = lit ? [1.45, 1.28, 0.84]
                        : [Math.min(1, col[0] * 1.6 + 0.05), Math.min(1, col[1] * 1.6 + 0.05), Math.min(1, col[2] * 1.6 + 0.07)];
        const darkWin = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.6];
        const floors = Math.max(2, Math.min(4, Math.round(sz[1] / 18)));
        const fh = sz[1] / floors;
        const base = cy0 - sz[1] / 2;
        // On a grade, place the facade along the wall’s local up axis.
        const facadeCenter = y => opts?.followGrade
          ? vadd([cx, cy0, cz], u, y - sz[1] / 2)
          : [cx, base + y, cz];
        out._mat = MAT.GLASS;
        for (let i = 1; i < floors; i++) {
          const wc = (lit && hash(k * 7.7 + i * 3.3 + dist * 0.1) < 0.34) ? darkWin : win;
          // band on the camera-facing (u × sz2) face; thin in up, proud in sz2
          addBox(out, facadeCenter((i + 0.5) * fh), [sz[0] * 0.98, fh * 0.5, sz[2] * 1.03], wc, [t, u, r]);
        }
        // parapet cap so the roofline isn't a bare slab edge
        out._mat = MAT.METAL;
        addBox(out, facadeCenter(sz[1] + 0.6), [sz[0] * 1.02, 1.2, sz[2] * 1.04], col, [t, u, r]);
        out._mat = 0;
      }
    };

    const ctx = {
      // output buffers + per-build state
      out, glassBuf, waterBuf, track, def, theme, pal, n, ds, sceneryStepM, px, py, pz, hw,
      pyMin, NIGHT, MAT, lod,
      // desktop detail level (0 today) and its feature flags (TrackDetail.NAMES; all false at 0)
      detail: track._detail || 0, detailFeatures: DF,
      // guarded emitters + the raw escape hatch
      addBox, addCyl, addCone, addFrustum, addPrism, addPyramid, addMountain,
      emit, RAW: raw, rejBox, rejRad,
      graph, instance,
      // guard / grounding / boundary core
      markBarrier, blockAt, post, recordBarrier, indexBarrier, clearTreeDist,
      indexSolid, indexSolidAt, barrierClear, massBlocked, massAdd, reserveEmittedSolid, bankOffsetAt,
      seat, foundation, cantilever, groundYAt, terrainYAt, groundAt, onTrack,
      frameAt, overheadSpan, models, bakedModel,
      // placement primitives + math helpers
      place, prop, backdrop, groundPlane, every,
      hash, upOf, cross, norm, lerp, vadd,
      // semantic prop registry (see note() above) — scenery modules call this
      // after their own guards so only props that actually ship are recorded
      note, unnote, noteSpan, noteSuppressed,
      kitOf: (family, fallback) => (def.kit || {})[family] || fallback,
    };
    Object.assign(ctx, SceneryNature.create(ctx));
    Object.assign(ctx, SceneryStructures.create(ctx));
    Object.assign(ctx, SceneryCity.create(ctx));
    Object.assign(ctx, SceneryIdentity.create(ctx));
    // Every grandstand that SHIPS, as { s, side, gap, len } (engine frame), for the
    // spectator catch fence below (#7910). Wrapped on ctx so the circuit's scenery()
    // and the venue dressing both pass through; a stand its guards refused leaves no
    // "grandstand" record behind, so it is not counted.
    const standsLaid = [];
    for (const name of ["grandstand", "grandstandEx"]) {
      const raw = ctx[name];
      ctx[name] = (s, side, gap, len, ...rest) => {
        const from = propList.length;
        const out = raw(s, side, gap, len, ...rest);
        for (let i = from; i < propList.length; i++)
          if (propList[i].kind === "grandstand") { standsLaid.push({ s, side, gap, len }); break; }
        return out;
      };
    }
    // Deploy-side grounding kit: the foliage guard + deferred treelines live in
    // scenery-nature (created above); the flush pass below and plantTree need them.
    const { canopyR, forestEdgeNow, deferredFoliage } = ctx;
    const { anchor, groundUnder, pine, tree, palm, conifer, peak, mountain, ridge,
            crowdBank, grandstand, grandstandEx, spectatorHill, bush, hedge, forestEdge,
            cypress, stonePine, broadleafFall, acacia, plane,
            along, wall, fence, guardrail, tyreWall, gantry, marshalPost,
            signBoard, signDigit, sponsorHoarding, cameraTower, ferrisWheel,
            bleacher, scaffoldStand, terrace, tieredBowl,
            building, house, motorhome, tower, billboard, cityFront,
            neonSign, neonTower,
            underpassPortal, floodMast, floodMastRing, ledFacadeBands,
            concreteCanyon, sailCanopy, gridshellCanopy, runoffApron,
            bankedKerbStrip, bowlSeatWall, pastelStreetRow,
            broadcastCompound } = ctx;

    const bt = def.barrier || { a: [0.92, 0.92, 0.94], b: [0.85, 0.18, 0.16], c: [0.55, 0.57, 0.62], night: [0.18, 0.18, 0.22], tyre: [0.24, 0.22, 0.20] };
    const btSeq = [bt.a, bt.b, bt.c];

    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    if (def.street) {
      const WH = 1.1, WT = 0.4, STEP = 2;
      const barrierOffset = def.barrierGap != null ? def.barrierGap : 0.35;
      const streetHi = typeof TrackModels !== "undefined" && TrackModels.propsHi(track);
      // #8104 (Bryce's Singapore photo): a striped street wall (no barrier.wraps) is
      // grey concrete with its livery as a sponsor band on the lower track face. A
      // wrapped wall (Monaco, Baku) keeps its full-height one-colour wraps.
      const banded = !TrackSceneryData.wrapColour(bt, 0);
      const concrete = NIGHT ? (bt.night || [0.3, 0.3, 0.32]) : (bt.base || [0.66, 0.66, 0.64]);
      // #8104: the nodes a LANDED panel covers, per side (the road guard can cull a
      // whole panel; the wall-top fence stands only where a wall does).
      const laid = { [-1]: new Uint8Array(n), [1]: new Uint8Array(n) };
      const lay = (kA, kB, side, landed) => {
        if (landed) for (let k = kA; ; k = (k + 1) % n) { laid[side][k] = 1; if (k === kB) break; }
      };
      const panel = (kA, kB, bandCol, side) => {
        // Off the banded model (EXTREME's W-beam, a skirted box) a banded wall keeps
        // its old livery: the stripe by day, bt.night at night (#8104 review).
        const col = banded && NIGHT ? bt.night : bandCol;
        const rA = [track.rx[kA], track.ry[kA], track.rz[kA]];
        const rB = [track.rx[kB], track.ry[kB], track.rz[kB]];
        const oA = side * (hw[kA] + barrierOffset), oB = side * (hw[kB] + barrierOffset);
        const ax = px[kA] + rA[0] * oA, ay = py[kA] + bankOffsetAt(track, kA, oA), az = pz[kA] + rA[2] * oA;
        const bx = px[kB] + rB[0] * oB, by = py[kB] + bankOffsetAt(track, kB, oB), bz = pz[kB] + rB[2] * oB;
        const cx = (ax + bx) / 2, cy = (ay + by) / 2, cz = (az + bz) / 2;
        const len = Math.hypot(bx - ax, by - ay, bz - az) + 0.05;
        const f = norm([bx - ax, by - ay, bz - az]);
        const rr = norm(cross(f, upOf(track, kA)));
        // A SKIRT down to the ground: the base follows the road plane, and
        // where the road is a raised platform (jeddah, frac 0.233 and
        // 0.734-0.806) the terrain beyond the verge is 2-3 m lower — 37
        // panels stood on 1.7-2.3 m of air (#5084). Never sinks a panel.
        let drop = 0;
        for (const [x, y, z] of [[ax, ay, az], [cx, cy, cz], [bx, by, bz]]) {
          const g = terrainYAt(x, z);
          if (Number.isFinite(g) && y - g > drop) drop = y - g;
        }
        drop = drop > 0.3 ? Math.min(drop + 0.1, 6) : 0;
        // EXTREME props detail (TrackModels.propsHi): a W-beam armco face on a dark backing inside the same
        // 0.4 x 1.1 m envelope (visual only: markBarrier below is unchanged). A skirted panel keeps the box.
        if (streetHi && drop === 0) {
          const d = -side * (rr[0] * rA[0] + rr[1] * rA[1] + rr[2] * rA[2] < 0 ? -1 : 1);   // canonical x toward the road
          lay(kA, kB, side, instance(`street-barrier-hi|${col.join(",")}|${d}`,
            { o: [cx, cy + WH / 2, cz], r: rr, u: [0, 1, 0], t: f, s: [1, 1, len] },
            (rec) => {
              const dk = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.58];
              rec.box([-d * 0.09, 0, 0], [0.22, WH, 1], dk);                     // backing
              TrackModels.wBeam(rec, d, -0.08, 0.84, col, d * 0.1);              // lower rail
              TrackModels.wBeam(rec, d, 0.30, 0.84, col, d * 0.1);               // upper rail
              rec.box([0, WH / 2 - 0.02, 0], [WT, 0.04, 1], dk);                 // cap
              rec.box([d * 0.05, -WH / 2 + 0.1, 0], [0.1, 0.2, 1], dk);           // kick plate
            },
            { kind: "streetBarrier", k: kA, side }));
          return [cx, cz];
        }
        // #8104 banded panel: one model per band colour, its band on local +x; a
        // panel whose +x faces away from the road turns half a turn about up (a
        // rotation, not a mirror). A skirted panel keeps the plain box (its band
        // would stretch with the skirt).
        if (banded && drop === 0) {
          const d = -side * (rr[0] * rA[0] + rr[1] * rA[1] + rr[2] * rA[2] < 0 ? -1 : 1);   // canonical x toward the road
          lay(kA, kB, side, instance(`street-barrier-band|${bandCol.join(",")}`,
            { o: [cx, cy + WH / 2, cz], r: rr.map((v) => v * d), u: [0, 1, 0], t: f.map((v) => v * d), s: [1, 1, len] },
            (rec) => {
              rec.box([0, 0, 0], [WT, WH, 1], concrete);
              rec.box([WT / 2 + 0.02, -WH / 2 + 0.38, 0], [0.02, 0.56, 1], bandCol);   // band 0.10-0.66 m, 3 cm proud
            },
            { kind: "streetBarrier", k: kA, side }));
          return [cx, cz];
        }
        lay(kA, kB, side, instance("street-barrier",
          { o: [cx, cy + (WH - drop) / 2, cz], r: rr, u: [0, 1, 0], t: f, s: [1, (WH + drop) / WH, len], col },
          (rec) => rec.box([0, 0, 0], [WT, WH, 1], TrackGraph.NODE_COLOR),
          { kind: "streetBarrier", k: kA, side }));
        return [cx, cz];
      };
      // The panel stands ON the pit lane where the complex owns the ground
      // (Baku: on the entry road's tarmac; Monaco, Singapore, Vegas: in the
      // platform band 15-40 cm from the complex's own wall), so the pit side
      // skips every node the keep-out covers — the complex's wall and
      // TrackPit.openBoundary take over there.
      const pitOwned = (k, side) => pitKeep && side === pitSide && pitKeep[k] > 0;
      for (const side of [-1, 1]) {
        for (let k = 0; k < n; k += STEP) {
          // The last panel closes on node 0 (odd n: a single-node span), never wraps past it onto node 1.
          const kn = k + STEP >= n ? 0 : k + STEP, km = (k + 1) % n;
          if (pitOwned(k, side) || pitOwned(kn, side)) continue;
          // barrier.wraps (#7704): sponsor blocks, dimmed at night; else stripes.
          const wrap = TrackSceneryData.wrapColour(bt, k * ds);
          const stripe = btSeq[Math.floor(k / (STEP * 3)) % 3];
          const col = wrap ? (NIGHT ? wrap.map((c) => Math.round(c * 45) / 100) : wrap)
            : banded ? (NIGHT ? stripe.map((c) => Math.round(c * 45) / 100) : stripe)
            : NIGHT ? bt.night : stripe;
          // Every panel is the same 0.4 x 1.1 m cross-section; only its length
          // and livery colour vary. One model per colour (three by day, one at
          // night) covers a whole street lap, with length on the node scale.
          //
          // A STRAIGHT panel chord-cuts the inside of a bend: at the skipped
          // middle node the chord sags INWARD from the nominal barrier line,
          // and the props-over-road audit samples the FULL road-mesh surface
          // (kerbs + verge, to 75% of its width) — vegas frac 0.678 measured
          // the chord 0.43 m inside its own line, hanging the 1.1 m panel
          // over the verge. Where the chord's midpoint gives up more than
          // 0.1 m of the gap, emit two single-node panels that follow the
          // curve instead — the cost lands only on the handful of apex spans.
          const qx = (px[k] + track.rx[k] * side * (hw[k] + barrierOffset)
                    + px[kn] + track.rx[kn] * side * (hw[kn] + barrierOffset)) / 2;
          const qz = (pz[k] + track.rz[k] * side * (hw[k] + barrierOffset)
                    + pz[kn] + track.rz[kn] * side * (hw[kn] + barrierOffset)) / 2;
          const exm = px[km] + track.rx[km] * side * hw[km];
          const ezm = pz[km] + track.rz[km] * side * hw[km];
          const clearM = ((qx - exm) * track.rx[km] + (qz - ezm) * track.rz[km]) * side;
          if (clearM < barrierOffset - 0.1 && km !== kn) {
            panel(k, km, col, side);
            panel(km, kn, col, side);
          } else {
            panel(k, kn, col, side);
          }
        }
      }
      const off = def.barrierGap != null ? def.barrierGap : 0.35;
      for (let k = 0; k < n; k++) for (const side of [-1, 1]) if (!pitOwned(k, side)) markBarrier(k, side, off);
      // barrier.fence (#7704): a mesh debris fence wherever the panels stand;
      // visual only, the driving limit stays the panel's. #8104 (Bryce's
      // Singapore photo): it is MOUNTED on the panel, posts rising out of the
      // wall top near its back face, the mesh from the cap to barrier.fence
      // metres over the road and the cranked top leaning over the track.
      const fenceH = bt.fence > WH + 1 ? bt.fence : 0;
      if (fenceH) {
        const fGap = barrierOffset + WT / 2 - 0.1;
        const fCol = bt.fenceCol || [0.55, 0.58, 0.62];
        const fenceAt = (k, side) => [px[k] + track.rx[k] * side * (hw[k] + fGap), pz[k] + track.rz[k] * side * (hw[k] + fGap)];
        const fenceRise = (k, side) => {
          const a = fenceAt(k, side);
          let lo = Infinity, hi = -Infinity;
          for (const j of [(k + n - 1) % n, k, (k + 1) % n]) {
            const b = fenceAt(j, side);
            const g = terrainYAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
            if (Number.isFinite(g)) { lo = Math.min(lo, g); hi = Math.max(hi, g); }
          }
          return hi > py[k] + 1 || hi - lo > 1;
        };
        // Detail 0 (every phone): a post every 15 m on a straight, 10 m in a
        // sweep, 5 m in a corner. The heading turned over +/-stride keeps a
        // straight span within ~0.1 m of the curve (dev ~ L*theta/16).
        // Monaco phone d0 at a flat 5 m: 7167 instances, 4261 without the fence.
        // Detail 2 keeps the 5 m lattice and its cranked tops.
        const turn = (k, m) => {
          const a = (k - m + n) % n, b = (k + m) % n;
          const d = track.tx[a] * track.tx[b] + track.tz[a] * track.tz[b];
          const c = Math.hypot(track.tx[a], track.tz[a]) * Math.hypot(track.tx[b], track.tz[b]);
          return Math.acos(Math.max(-1, Math.min(1, c > 0 ? d / c : 1)));
        };
        const strideAt = (k) => {
          for (const L of [15, 10]) if (turn(k, Math.max(1, Math.round(L / ds))) < 0.12) return L;
          return 5;
        };
        // The panel's own top (its base is the banked road plane at the barrier line).
        const mountY = (k, side) => py[k] + bankOffsetAt(track, k, side * (hw[k] + barrierOffset)) + WH;
        const fOpts = streetHi ? { style: "mesh", mountY } : { style: "mesh", mountY, strideAt };
        // barrier.fenceGaps: [{ turn, before, after, side }] (metres either side
        // of a def.turns apex, racing frame like the runoff rows): no fence there.
        const gapRows = def.turns ? (bt.fenceGaps || []).filter((g) => g.turn >= 1 && g.turn <= def.turns.length)
          .map((g) => ({ k: Math.round(def.turns[g.turn - 1] * n) % n, b: Math.round((g.before || 0) / ds), a: Math.round((g.after || 0) / ds), side: g.side })) : [];
        const gapped = (k, side) => gapRows.some((g) => g.side === side && ((k - g.k + n) % n <= g.a || (g.k - k + n) % n <= g.b));
        for (const side of [-1, 1]) {
          let k0 = -1;
          for (let k = 0; k <= n; k++) {
            // Not where the ground at the fence line rises over the road (a rock
            // wall or hillside stands there): ground-audit buried the mesh 6.5 m.
            // Nor where it steps more than 1 m across a span (a sea wall: the post
            // finds the low ground and the span runs into the high side). The
            // spans run between nodes, so the half-node points count too:
            // Monaco k=325 left, road 12.5 m, ground 10.8 / 0.9 / -3.4 m.
            // #8104: and only on a landed panel (laid[], above).
            const free = k < n && laid[side][k] && !pitOwned(k, side) && !fenceRise(k, side) && !gapped(k, side);
            if (free && k0 < 0) k0 = k;
            if (!free && k0 >= 0) {
              if (k - 1 > k0) fence(k0 / n, (k - 1) / n, side, fGap, fenceH - WH, fCol, fOpts);
              k0 = -1;
            }
          }
        }
      }
    }
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    if (!def.street) {
      // findCorners returns every local curvature peak, and two peaks a few
      // nodes apart both survive its `sm[k] >= sm[a] && sm[k] > sm[b]` test. Their
      // spans then overlap, and because both walk out in the SAME `step` stride
      // they can land on the identical node — emitting a byte-identical tyre box
      // twice. Two fully coincident boxes are the purest z-fight there is: every
      // face coplanar, same normal, zero gap, so they flicker at ANY distance.
      // Qatar carried 24 such pairs. Claim each (node, side) once.
      const stacked = new Set();
      // def.kit.runoff (#7769; kit is copied whole, so the eager def.js stays as it
      // is): [{ turn, depthM } | { turn, stack: "scenery" }]. A named corner with real run-off gets no 2.2 m
      // box and no 2.2 m limit. `depthM` stands a def.kit.tyre stack at the back
      // of the run-off (tyreWall records the limit there); `stack: "scenery"`
      // leaves the stack, and so the limit, to the circuit's own scenery.
      // Rows key on def.turns (racing frame, as laneCorners below); a peak is
      // that corner when the apex node lies inside the peak's span.
      // (A row naming no turn maps to NaN and never matches.)
      const runoffs = def.turns ? ((def.kit || {}).runoff || []).map((r) => [r, Math.round(def.turns[r.turn - 1] * n) % n]) : [];
      // def.kit.tyre styles these generic stacks too (#7910 member 2): a
      // "tecpro"/"airfence" kit paints the body in block colours (the barrier
      // tint, else alternating red/white blocks) under a dark strap, the plain
      // stack keeps its dark tyres under the coloured belt. Same two boxes per
      // stack either way, so the props-tri ratchet does not move.
      const tyreKit = ctx.kitOf("tyre", "stack");
      const slabKit = tyreKit === "tecpro" || tyreKit === "airfence";
      const SLAB_ALT = [[0.86, 0.16, 0.15], [0.92, 0.92, 0.94]];
      const STRAP = [0.10, 0.10, 0.11];
      let slabIx = 0;
      for (const c of findCorners(track, 0.014)) {
        if (region) yield;
        // +curv = LEFT turn (mesh.js banking comment; measured in agentview's
        // corner table), so the outside of a c.sign>0 corner is the RIGHT (+x)
        // side. The retired "+k = right" read here put every tyre barrier on
        // the corner INSIDE.
        const outside = c.sign > 0 ? 1 : -1;
        const lo = Math.max(1, Math.round(c.lo * 0.35));
        const hi = Math.max(1, Math.round(c.hi * 0.35));
        const s0 = (((c.k - lo) % n + n) % n) / n, s1 = (((c.k + hi) % n + n) % n) / n;
        const runoff = runoffs.find(([, rk]) => { const d = ((rk - c.k) % n + n) % n; return d <= c.hi || n - d <= c.lo; });
        if (runoff) {
          const r = runoff[0];
          if (r.depthM > 0 && r.stack !== "scenery")
            tyreWall(s0, s1, outside, r.depthM, def.barrier && bt.tyre);
          continue;
        }
        const step = Math.max(2, Math.round(3.5 / ds));
        for (let i = -lo; i <= hi; i += step) {
          const k = ((c.k + i) + n) % n;
          const claim = k * 2 + (outside > 0 ? 1 : 0);
          if (stacked.has(claim)) continue;
          // …and a stack a node or two off another corner's (it overlapped it
          // by 90 %, every face nearly shared) is not built: the other covers
          // it, and only its stretch of the driving limit is still marked.
          let dup = false;
          for (let d = 1; d < step && !dup; d++)
            dup = stacked.has(((k - d + n) % n) * 2 + (claim & 1)) || stacked.has(((k + d) % n) * 2 + (claim & 1));
          stacked.add(claim);
          if (dup) { for (let d = 0; d < step; d++) markBarrier((k + d) % n, outside, 2.2); continue; }
          const r = [track.rx[k], track.ry[k], track.rz[k]];
          const t = [track.tx[k], track.ty[k], track.tz[k]];
          const u = upOf(track, k);
          const o = outside * (hw[k] + 2.2);
          const wy = py[k] + bankOffsetAt(track, k, o);
          const slen = ds * step * 1.1;
          // The stack's TOP stays 0.9 m over the road; its foot reaches down to
          // the verge wherever the ground falls away past the edge — a stack
          // cut at road height hung 0.2-1.7 m over the grass on 34 circuits.
          let drop = 0;
          for (const [dr, dt] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
            const qx = px[k] + r[0] * (o + dr) + t[0] * dt * slen, qz = pz[k] + r[2] * (o + dr) + t[2] * dt * slen;
            const g = terrainYAt(qx, qz);
            if (g !== null) drop = __M.max(drop, wy + r[1] * dr + t[1] * dt * slen - g);
          }
          // …as a narrow concrete footing under the stack, sunk 0.3 m, and
          // shorter than the stride so neighbouring footings never overlap (the
          // stacks do, 10 %, and a full-width foot shared their planes and
          // cut through the verge's bushes and terraces).
          const bodyCol = !slabKit ? [0.24, 0.22, 0.20] : def.barrier ? bt.tyre : SLAB_ALT[slabIx++ & 1];
          addBox(out, [px[k] + r[0] * o, wy + 0.45, pz[k] + r[2] * o],
                 [1.0, 0.9, slen], bodyCol, [r, u, t]);
          if (drop > 0.1) {
            // Its top runs 0.1 m up inside the stack, off the verge's plane.
            const fh = __M.min(drop, 3) + 0.4;
            addBox(out, [px[k] + r[0] * o, wy + 0.1 - fh / 2, pz[k] + r[2] * o],
                   [0.36, fh, ds * step * 0.9], [0.46, 0.45, 0.43], [r, u, t]);
          }
          if (def.barrier) addBox(out, [px[k] + r[0] * o, wy + 0.94, pz[k] + r[2] * o],
                 [1.06, 0.18, slen], slabKit ? STRAP : bt.tyre, [r, u, t]);
          // record the tyre barrier along its span so the car stops just short of it
          for (let d = 0; d < step; d++) markBarrier((k + d) % n, outside, 2.2);
        }
        indexBarrier(s0, s1, outside, 2.2);
      }
    }

    // Prefer the def's curated `turns`; curvature peaks only if a def lacks them.
    {
      let laneCorners;
      if (def.turns && def.turns.length) {
        laneCorners = def.turns.map((frac) => {
          const k = Math.round((((frac % 1) + 1) % 1) * n) % n;
          const sign = Math.sign(curvature(track, k * ds)) || 1;
          return { k, sign, lo: 14 };
        });
      } else {
        laneCorners = findCorners(track, 0.007).slice().sort((a, b) => a.k - b.k);
      }
      laneCorners.forEach((c, idx) => {
        const outside = c.sign > 0 ? 1 : -1;
        signBoard(c.k, outside, 3.5, "corner", idx + 1);
        if (hash(c.k * 3.1 + 7) > 0.5) {
          const lo = Math.max(6, c.lo || 14);
          const offs = [Math.round(lo * 0.85), Math.round(lo * 0.5), Math.round(lo * 0.18)];
          [3, 2, 1].forEach((stripes, si) => {
            const kk = ((c.k - offs[si]) % n + n) % n;
            signBoard(kk, outside, 3.0, "braking", stripes);
          });
        }
      });
      const spk = Math.round(n * 0.965) % n;
      signBoard(spk, -1, 4, "speed", def.street ? 60 : 80);
    }

    const fz = def.furniture || FURN_DEF[theme] || FURN_DEF.green;
    // Per-tree foliage variation: a real forest is never one flat green. Each
    // tree gets a jittered brightness + a warm/cool hue drift, and a small
    // fraction of broadleaf trees turn autumnal gold/rust — so a stand of trees
    // reads as mixed natural foliage rather than identical clones.
    // furniture.vary (default 1) scales the brightness/hue spread; 0 = every crown the authored `fol`.
    // furniture.autumn (default 0.22) is the share of "broad" crowns turned rust; 0/false = none.
    const folVary = (base, seed) => {
      const vs = fz.vary != null ? Math.max(0, fz.vary) : 1;
      const l0 = 0.68 + hash(seed * 3.1) * 0.62;                    // WIDE brightness spread (deep shade → bright young)
      const lift = vs === 1 ? l0 : 1 + (l0 - 1) * vs;               // vs === 1 keeps the exact original float
      const warm = (hash(seed * 7.7) - 0.45) * 0.24 * vs;           // stronger yellow-green ↔ blue-green drift
      return [Math.max(0, Math.min(1, base[0] * lift + warm)),
              Math.max(0, Math.min(1, base[1] * lift + warm * 0.3)),
              Math.max(0, Math.min(1, base[2] * lift - warm * 0.7))];
    };
    const plantTree = (k, side, dist, h) => {
      if (!fz.tree || fz.tree === "none") return;   // "none" must never fall through to "broad"
      const seed = k * 1.7 + side * 0.9 + dist;
      let col = folVary(fz.fol, seed);
      const autumn = fz.autumn === false ? 0 : fz.autumn != null ? fz.autumn : 0.22;
      if (fz.tree === "broad" && hash(seed * 5.5) < autumn)
        col = [0.60 + hash(seed) * 0.28, 0.34 + hash(seed * 2.1) * 0.22, 0.10 + hash(seed * 3.3) * 0.10];
      const SPECIES = { cypress: 1, stonePine: 1, broadleafFall: 1, acacia: 1, plane: 1 };
      const CROWNS = { vase: 1, weeping: 1, columnar: 1, lobed: 1 };
      const crownForm = CROWNS[fz.treeCrown] ? fz.treeCrown : "round";
      const kind = SPECIES[fz.tree] ? fz.tree
        : fz.tree === "palm" ? "palm" : fz.tree === "fir" ? "fir"
        : crownForm !== "round" ? crownForm : "broad";
      const crown = canopyR(kind, h);
      const d = clearTreeDist(k, side, dist + crown, crown);
      if (d == null) return;
      if (kind === "palm") palm(k, side, d, h, col);
      else if (kind === "fir") conifer(k, side, d, h, col);
      else if (kind === "cypress") cypress(k, side, d, h, col);
      else if (kind === "stonePine") stonePine(k, side, d, h, col);
      else if (kind === "broadleafFall") broadleafFall(k, side, d, h, col);
      else if (kind === "acacia") acacia(k, side, d, h, col);
      else if (kind === "plane") plane(k, side, d, h, col);
      else tree(k, side, d, h, col, crownForm !== "round" ? { crown: crownForm } : undefined);
    };
    // Furniture streetLamp pass retired — mast pass draws fz.lamp posts + lampPosts.

    // Roadside trees — every circuit, per-track species/tint, set back behind the
    // edge. Forest/green circuits get a denser stand (a cluster of a few trees at
    // staggered depths, each with its own varied colour) so the treeline reads as
    // real mixed woodland; street circuits keep a sparser line.
    // DEFERRED to after def.scenery() — see the call site. plantTree()'s barrier
    // guard queries the world-XZ index, and almost every barrier on a circuit is
    // recorded by the track's own scenery() callback, which has not run yet at
    // this point in the build. Scattering here would query an index holding only
    // the handful of barriers the generic passes registered, and re-introduce
    // exactly the crowns-through-fences the guard exists to prevent.
    const plantRoadsideTrees = () => {
    if (fz.tree && fz.tree !== "none") {
      const step = fz.sparse ? 30 : (def.street ? 24 : 18);   // street denser than before; sparse = coastal scrub
      every(step, (k) => {
        const side = hash(HK(k) * 41) < 0.5 ? -1 : 1;
        if (dressingExcluded("foliage", k, side)) return;
        const baseH = fz.tree === "palm" ? 8 : 6;
        const cluster = fz.sparse ? 1
          : def.street ? (hash(HK(k) * 13) < 0.5 ? 1 : 2)              // streets: 1–2 per stand
          : 2 + Math.floor(hash(HK(k) * 13) * 2);                      // green: 2–3 per stand
        for (let i = 0; i < cluster; i++) {
          const dist = (def.street ? 6 : 8) + hash(HK(k) * 3 + side + i * 4.4) * (def.street ? 4 : 14);
          const kt = ((k + (i % 2) - (i > 1 ? 1 : 0)) % n + n) % n;
          plantTree(kt, side, dist, baseH + hash(HK(k) * 5 + i * 2.7) * 6);
        }
      });
    }
    };

    // marshal post + signal board every 270 m on alternating sides (skip street circuits with continuous barriers)
    if (!def.street) {
      every(270, (k) => {
        const side = hash(HK(k) * 7) < 0.5 ? -1 : 1;
        const post = place(k, side, 25, [0.55, 1.3, 0.55], [0.95, 0.55, 0.08]);
        placeSeq++;   // the board's old place() slot: keeps every later prop's SEP_SLOTS phase
        // The signal board sits ON its post. Placed as its own box it took
        // place()'s 0.8 m sink and its 0.75 m height ended 5 cm under the
        // ground — 860 invisible boards on 50 circuits. Too short to block.
        const bu = post && post.basis[1], bc = post && [post.top[0] + bu[0] * 0.375, post.top[1] + bu[1] * 0.375, post.top[2] + bu[2] * 0.375];
        if (post && addBox(out, bc, [1.2, 0.75, 0.08], [0.95, 0.95, 0.97], post.basis) !== false) {
          note("prop", bc, [1.2, 0.75, 0.08], { k, side });
          indexSolidAt(k, side, 25, 0.6, 0.04);
        }
      });
    }

    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    // No generic filler on green / desert circuits. A bare [4, 6, 22] grey
    // "shed" every 140 m (35 green circuits) and [2-5, 1.5, 2] sand blocks
    // every 34 m (4 desert ones) stood here: MAT.FLAT boxes 8-14 m off the
    // road edge, i.e. untextured slabs in the run-off on every survey frame.
    // placeSeq still advances once per former place() call, so every later
    // prop keeps its SEP_SLOTS phase and does not move. The shed's footprint
    // stays in the solid index: freed, the roadside tree pass fills it (+54k
    // props tris fleet-wide), so the ground stays open grass.
    if (theme === "green") {
      every(140, (k) => {
        const side = hash(HK(k)) < 0.5 ? -1 : 1;
        if (side < 0 && !def.ownPitStraight && k <= 7 * 4 + 4) return;
        placeSeq++;
        const o = side * (hw[k] + 14);
        if (!onTrack(px[k] + track.rx[k] * o, pz[k] + track.rz[k] * o, 3.5)) indexSolidAt(k, side, 14, 2, 11);
      });
    } else if (theme === "desert") {
      every(34, (k) => { for (const side of [-1, 1]) if (hash(HK(k) + side) > 0.6) placeSeq++; });
    } else if (theme === "street_day" || theme === "street_night" || theme === "modern") {
      const style = resolveCityStyle(def.cityStyle, theme) || THEME_DEF[theme] || THEME_DEF.modern;
      const cn = (k, s) => style.neon[Math.floor(hash(k * 3 + s) * style.neon.length) % style.neon.length];
      const dpal = style.dayPal;
      const toneFor = (k, s) => {
        if (!(dpal && dpal.length)) return { n: style.tone && style.tone.n, d: style.tone && style.tone.d };
        const cl = hash(Math.floor(k / 2.4) * 2.3 + s * 4.2);
        const idx = Math.floor(cl * cl * dpal.length) % dpal.length;
        return { n: style.tone && style.tone.n, d: dpal[idx] };
      };
      const naFor = (k, side) => {
        if (!NIGHT) return 0;
        return hash(k * 7.7 + side * 2.1) < style.bias
          ? 0.55 + hash(k * 9.3 + side) * 0.45
          : 0.10 + hash(k * 11.1 + side) * 0.10;
      };
      const pickKind = (k, s, na) => {
        if (na > 0.5 && style.neonKinds.length && hash(k * 4.4 + s) < 0.3)
          return style.neonKinds[Math.floor(hash(k * 6.6 + s) * style.neonKinds.length) % style.neonKinds.length];
        return style.kinds[Math.floor(hash(k * 2.3 + s) * style.kinds.length) % style.kinds.length];
      };
      // Front row — dense.
      every(18, (k) => {
        for (const side of [-1, 1]) {
          if (hash(HK(k) * 17 + side * 4) < 0.12 || dressingExcluded("city", k, side)) continue;
          const s = hash(HK(k) * 5 + side), na = naFor(HK(k), side);
          const h = style.fh[0] + s * style.fh[1], w = 8 + s * 10, d = 8 + hash(HK(k) * 9 + side) * 9;
          neonTower(k, side, 13 + s * 12, w, h, d, cn(HK(k), side), pickKind(HK(k), side, na), toneFor(HK(k), side), na);
        }
      });
      yield;   // perf hunt 7: the street rows were one 200-400 VM ms step; each row is whole before the next reads its masses
      // Back row — taller, set further back, staggered, for skyline depth.
      every(26, (k) => {
        for (const side of [-1, 1]) {
          if (hash(HK(k) * 23 + side * 7) < 0.34 || dressingExcluded("city", k, side)) continue;
          const s = hash(HK(k) * 11 + side * 2), na = naFor(HK(k) * 1.3, side);
          const h = style.bh[0] + s * style.bh[1], w = 11 + s * 12, d = 11 + s * 10;
          neonTower(k, side, 40 + s * 30, w, h, d, cn(HK(k) * 1.7, side), pickKind(HK(k) * 1.9, side, na), toneFor(HK(k) * 1.7, side), na);
        }
      });
      yield;
      // Sign blades + low retail boxes dressing the gaps.
      every(34, (k) => {
        const side = hash(HK(k) * 13) < 0.5 ? -1 : 1;
        if (dressingExcluded("city", k, side)) return;
        const lc = cn(HK(k) * 3.3, side);
        if (NIGHT && style.bias > 0.3 && hash(HK(k) * 19) < 0.5) neonSign(k, side, 8 + hash(HK(k)) * 4, 10 + hash(HK(k) * 2) * 10, lc);
        else {
          // YIELD TO A TOWER already standing here. This 9 m-deep block spans
          // 4.5-13.5 m off the road and the front-row towers centre at 13-25 m,
          // so on every street circuit it stood buried up to 6 m inside one
          // (clip-audit, miami: all 18 severe spots). Like neonTower's own
          // yield, keep the driving limit the block set, and spend its two
          // place() jitter slots so every later prop lands where it did.
          const a = anchor(k, side, 9);
          if (massBlocked(a.c, 9, 7, [a.r, a.u, a.t], 0.82)) { blockAt(k, side, 9 - 4.5, 3.5); placeSeq += 2; return; }
          const rc = toneFor(HK(k) * 2.7, side).d || [0.5, 0.5, 0.54];
          const height = 4 + hash(HK(k)) * 3;
          place(k, side, 9, [9, height, 7], NIGHT ? [0.13, 0.13, 0.16] : rc);
          // place() seats the centres vertically but tilts both boxes with
          // the road. Leave clearance around the body's downhill face as
          // well as across the independent placement jitter (up to 0.13 m).
          const skirtLength = 7.3 + Math.abs(track.ty[k]) * height;
          place(k, side, 9, [9.4, 1.0, skirtLength], NIGHT ? lc : [lc[0] * 0.4 + 0.3, lc[1] * 0.4 + 0.3, lc[2] * 0.4 + 0.3], -0.45);
        }
      });
      // Occasional illuminated billboard accent (more on high-neon circuits).
      if (style.bias > 0.25) every(80, (k) => {
        const side = hash(HK(k) * 31) < 0.5 ? -1 : 1;
        if (dressingExcluded("city", k, side)) return;
        const neon = cn(HK(k) * 5.5, side);
        // The post stands INSIDE the panel's depth, not flush with it: both at
        // gap 6 put their roadside faces on one plane (place()'s size-hashed
        // jitter is ≤ 9 cm apart) — 22 same-facing coplanar pairs across seven
        // street circuits (2026-09-22, coplanar-audit --why --raw). 0.3 m in
        // from either panel face clears that jitter by 20 cm.
        // YIELD TO A TOWER already standing here: the seated panel (5.2-8.6 m) reaches a
        // tower body the ground-level 3.4 m one cleared (singapore 0.280, 1.2 m severe).
        // Same massBlocked verdict as the retail block below; the post goes with it (a
        // bare post is a stray) and both spend their place() slots so later props stay put.
        const pa = anchor(k, side, 6.6);
        if (massBlocked(pa.c, 1.2, 5, [pa.r, pa.u, pa.t], 0.82)) { noteSuppressed("place", `billboard accent SUPPRESSED at k=${k} side=${side}: a tower stands in the seated panel`); blockAt(k, side, 6.6 - 0.6, 2.5); placeSeq += 2; return; }
        prop(k, side, 6.3, [0.6, 6, 0.6], [0.10, 0.10, 0.12]);
        // The panel is SEATED on the post top (6 m − the 0.8 m sink = 5.2 m): place()'s
        // 6 m post and a ground-standing 3.4 m panel stood side by side. sz[1] 9.4 puts
        // the panel top at 8.6 m, `deeper` −6 lifts its foot to the post top (3.4 m drawn).
        place(k, side, 6 + 0.6, [1.2, 9.4, 5], NIGHT ? neon : [neon[0] * 0.5 + 0.25, neon[1] * 0.5 + 0.25, neon[2] * 0.5 + 0.25], -6);
      });
    }

    // NIGHT, not def.night: `track._night` carries the BUILD's override (a
    // day race at a night circuit, or the reverse), and every other branch in
    // buildProps — including the neon two lines up — reads it. This one kept
    // the authored default, so the pit-straight crowd wore the wrong tint
    // whenever the override disagreed with the def.
    // The pit building that stood here is the complex's row now (SceneryPits):
    // on a +1 circuit it was superseded, on a -1 circuit it stood on the
    // wrong side. Only the grandstand remains.
    const crowd = NIGHT ? [0.45, 0.28, 0.3] : [0.78, 0.42, 0.32];
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    // DEFERRED to after def.scenery() (the call site), like the foliage: the
    // stand is placed from the RUN-OFF EDGE, and the circuit's own barriers
    // only exist once its closure has run. From the kerb at gap 6.55 the bank
    // stood inside the 9 m default run-off on 17 circuits with no wall in
    // front, and cars drove through the crowd (#5998). The shells' place()
    // slots are reserved HERE, so every later prop keeps its SEP_SLOTS phase.
    const crowdSeq = placeSeq;
    if (!def.ownPitStraight) placeSeq += 7;
    // SPECTATOR CATCH FENCE (#7910 member 3, #7760 B4). Where a stand faces the
    // track with a barrier in front of it and no fence of the circuit's own, a
    // catch fence stands just behind that barrier: ctx.catchFence (structures.js),
    // one instanced bay model, index-only: it keeps trees and later props off its
    // line and never moves the driving limit. The shared fence() model measured
    // ~7.5 props tris/m (ten circuits over the 0.5 % ratchet); a bay is two boxes.
    // Runs only after the circuit's scenery() and the venue dressing, so every
    // stand, barrier and authored fence is already known. Street circuits carry
    // their own debris fence on the wall top (def.barrier.fence).
    const STAND_SPANS = new Set(["bleacher", "scaffoldStand", "terrace", "tieredBowl"]);
    const spectatorFence = () => {
      if (def.street) return;
      const FENCE_H = 3.6, BEHIND = 2.0, CLEAR = 1.0, MIN_RUN = 20, MAX_AHEAD = 25, BUDGET_M = 320;
      const runs = standsLaid.map((g) => {
        const half = (g.len / 2) / track.total;
        return { s0: g.s - half, s1: g.s + half, side: g.side, gap: g.gap };
      });
      // A span across the start line is noted s0 > s1 (0.97 -> 0.03): unwrap it, or its
      // negative length drops the stand (wrapIndex takes s1 > 1).
      for (const sp of spanList) if (STAND_SPANS.has(sp.kind))
        runs.push({ s0: sp.s0, s1: sp.s1 < sp.s0 ? sp.s1 + 1 : sp.s1, side: sp.side, gap: sp.gap });
      // Authored fences (and earlier runs of this pass) per side, as node masks.
      const fenced = { "-1": new Uint8Array(n), "1": new Uint8Array(n) };
      const markRun = (s0, s1, side) => {
        // A full lap (fence(0, 1, ...)) wraps s1 onto s0: every node, not one.
        const k0 = M4.wrapIndex(s0 * n, n), span = s1 - s0 >= 1 - 1e-9 ? n - 1 : ((M4.wrapIndex(s1 * n, n) - k0) + n) % n;
        for (let i = 0; i <= span; i++) fenced[side > 0 ? "1" : "-1"][(k0 + i) % n] = 1;
      };
      for (const sp of spanList) if (sp.kind === "fence") markRun(sp.s0, sp.s1, sp.side);   // catchFence notes "fence" too
      // Each run's fence line: BEHIND the deepest barrier face in front of the stand.
      const cands = [];
      for (const r of runs) {
        const len = (r.s1 - r.s0) * track.total;
        if (!(len >= MIN_RUN)) continue;
        const side = r.side > 0 ? 1 : -1, bar = side > 0 ? track.barR : track.barL;
        const k0 = M4.wrapIndex(r.s0 * n, n), span = ((M4.wrapIndex(r.s1 * n, n) - k0) + n) % n;
        let front = 0;
        // The barrier's inner face (markBarrier stores hw + gap - WALL_CLEAR).
        for (let i = 0; i <= span; i++) { const k = (k0 + i) % n; front = __M.max(front, bar[k] - hw[k] + WALL_CLEAR); }
        const gap = front + BEHIND;
        // With no barrier, barL/barR hold the 9 m default run-off limit: the fence then
        // stands at that line, as a real one bounds open run-off.
        if (gap > r.gap - CLEAR) continue;           // no room between the limit and the stand
        if (r.gap - gap > MAX_AHEAD) continue;       // a stand far back over open run-off: the fence would not read as its own
        cands.push({ r, side, k0, span, gap, len, ahead: r.gap - gap });
      }
      // The props-tri ratchet allows 0.5 % a circuit: BUDGET_M of fence (~2 tris/m),
      // spent on the stands the fence stands closest to first.
      cands.sort((a, b) => a.ahead - b.ahead || a.r.s0 - b.r.s0);
      let budget = BUDGET_M;
      for (const c of cands) {
        if (c.len > budget) continue;
        const mask = fenced[c.side > 0 ? "1" : "-1"];
        // Any overlap skips the run: a part-fenced stand's own fence runs on the same
        // line, and two sheets there lie millimetres apart (redbull, 5 mm coplanar).
        let covered = false;
        for (let i = 0; i <= c.span && !covered; i++) covered = mask[(c.k0 + i) % n] === 1;
        if (covered) continue;                       // fenced already (the circuit's own, or a nearer run)
        ctx.catchFence(c.r.s0, c.r.s1, c.side, c.gap, FENCE_H);
        markRun(c.r.s0, c.r.s1, c.side);
        budget -= c.len;
      }
    };
    const placePitStraightCrowd = () => {
      if (def.ownPitStraight) return;
      const seqNow = placeSeq;
      placeSeq = crowdSeq;
      const half = Math.max(1, Math.round(8 / ds));   // the bank is 16 m long
      const gaps = [];
      for (let i = 0; i < 7; i++) {
        const k = (i * 4) % n;
        // Where a car's side stops over the bank's length (barL is the car
        // CENTRE's limit, WALL_CLEAR its half-width), plus 0.5 m air. The front
        // riser's face is 0.23 m inside `gap` (a 1.3 m slab 0.42 m back).
        let edge = 0;
        for (let d = -half; d <= half; d++) {
          const kk = ((k + d) % n + n) % n;
          edge = Math.max(edge, track.barL[kk] - hw[kk] + WALL_CLEAR);
        }
        const gap = Math.max(6.55, edge + 0.23 + 0.5);
        // FIRST MASS WINS. Moved back, the bank lands where nine of those
        // circuits stand their OWN main grandstand (nurburgring, dijon,
        // magny_cours …): it stood in the run-off in front of the real one.
        // There the circuit's stand is the crowd and this bank yields. Asked
        // of every bank BEFORE any is placed, so a neighbour's shell is not
        // the occupant; a bank that did not move is never asked.
        let hits = 0;
        if (gap > 6.55) for (const dd of [gap + 0.42, gap + 2.1, gap + 3.8, gap + 7.45]) for (const al of [-7, 0, 7]) {
          const kk = ((k + Math.round(al / ds)) % n + n) % n, o = -(hw[kk] + dd);
          const x = px[kk] + track.rx[kk] * o, z = pz[kk] + track.rz[kk] * o;
          if (!barrierClear(x, z, 0.6) || inModelFoot(x, z, 0.6)) hits++;
        }
        gaps.push(hits >= 2 ? null : gap);
      }
      for (let i = 0; i < 7; i++) {
        const k = (i * 4) % n, gap = gaps[i];
        if (gap == null) { placeSeq++; continue; }   // the shell's slot, spent
        // The bank sits wholly IN FRONT of the shell: from gap 8 its last riser
        // ran to gap+12.43, 1.4 m into the shell (inner face at 11 + the place()
        // slot), which buried that row and left its front face millimetres off
        // the shell's. At 7.45 m ahead of the shell its back edge is 4.43 m
        // behind `gap`, clear of the nearest slot (+4.485).
        place(k, -1, gap + 7.45, [6, 11, 16], [0.5, 0.5, 0.56]);     // grandstand shell
        crowdBank(k, -1, gap, 16, 7, 4.2,                              // speckled tiered crowd
                  [crowd[0] * 0.4, crowd[1] * 0.4, crowd[2] * 0.4]);
      }
      placeSeq = seqNow;
    };

    // Place a BAKED MODEL from the asset pack (assets/pack, built by
    // `node tools/gen/assets.mjs bake-model`) at a trackside anchor. This is the one
    // scenery helper whose geometry is not generated here — it is a real modelled
    // asset baked down to the game's own vertex format, MAT id included.
    //
    // Returns FALSE and emits nothing when the pack has no such model, which is
    // the default state of a fresh checkout. Circuits must therefore treat it as
    // an ENHANCEMENT and keep their procedural fallback:
    //
    //     if (!bakedModel("grandstand_tifosi", K(0.12), -1, 14))
    //       grandstand(K(0.12), -1, 14, 40);
    //
    // Never async: a circuit's models are fetched BEFORE its build starts (TrackDef.scenerySource names the set,
    // Assets.modelsReady loads it), so prop placement cannot vary with network timing (assets.js modelSync).
    // A baked mesh's axis-aligned extent in its own space, cached on the mesh:
    // Assets hands back the same object for every stamp of an id, and the pack
    // is 36 models, so this runs a few dozen times per build at most.
    function meshBox(mesh) {
      if (mesh.__aabb) return mesh.__aabb;
      const p = mesh.pos;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < p.length; i += 3) {
        if (p[i] < x0) x0 = p[i];         if (p[i] > x1) x1 = p[i];
        if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
        if (p[i + 2] < z0) z0 = p[i + 2]; if (p[i + 2] > z1) z1 = p[i + 2];
      }
      return (mesh.__aabb = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: (z0 + z1) / 2,
                              w: x1 - x0, h: y1 - y0, d: z1 - z0 });
    }

    function bakedModel(id, k, side, dist, opts) {
      if (typeof Assets === "undefined" || !Assets.modelSync) return false;
      const mesh = Assets.modelSync(id);
      if (!mesh) return false;
      const o = opts || {};
      const a = anchor(k, side, dist);
      if (!a || !isFinite(a.c[0]) || !isFinite(a.c[1]) || !isFinite(a.c[2])) return false;
      const yaw = o.rotY != null ? o.rotY
                : Math.atan2(a.t[0], a.t[2]) + (side < 0 ? Math.PI / 2 : -Math.PI / 2);
      // THE ONE PROP EMITTER WITH NO ROAD GUARD, until now. addBox, addCyl,
      // addCone, addFrustum, addPrism and addPyramid all go through GUARDED,
      // which rejects anything standing on the racing surface; addMesh never
      // did, so a baked model could be stamped straight across the track, and
      // one was. Monza's kenney_ind_building-d is anchored 60 m off node 17 at
      // the Variante del Rettifilo, where the track turns ~90 degrees, so 60 m
      // "outward" lands back ON the road two corners along: its window band,
      // 2.22 x 0.20 m in baked colour [0.25,0.25,0.29], sat 0.75 m over the
      // racing line (docs/notes/DEFECT-LEDGER.md).
      //
      // The box is the mesh's own extent, scaled and yawed exactly as addMesh
      // transforms its vertices (geom.js: x' = x*cs + z*sn + X, z' = -x*sn +
      // z*cs + Z), so the guard measures what ships. Callers write
      // `if (!bakedModel(...)) building(...)` and that fallback is itself
      // guarded, so a rejected stamp degrades to nothing, not to a raw box.
      const bb = meshBox(mesh), sc = Number.isFinite(o.height) && o.height > 0 && bb.h > 0 ? o.height / bb.h : o.scale != null ? o.scale : 1;
      const cs = __M.cos(yaw), sn = __M.sin(yaw);
      const cx = bb.cx * sc, cz = bb.cz * sc;
      const wc = [a.c[0] + cx * cs + cz * sn,
                  a.c[1] + (o.lift || 0) + bb.cy * sc,
                  a.c[2] - cx * sn + cz * cs];
      const wsz = [(bb.w * __M.abs(cs) + bb.d * __M.abs(sn)) * sc, bb.h * sc,
                   (bb.w * __M.abs(sn) + bb.d * __M.abs(cs)) * sc];
      if (rejBox(wc, wsz)) { _culled++; return false; }
      // RECORD the placement (track.modelInstances, written either way); with
      // instancing on, copy-vs-batch is decided once every call is in
      // (flushModels). The guard above already ran, so a rejected stamp still
      // degrades to nothing, never to a raw copy.
      const key = o.mat != null ? id + "|m" + o.mat : id;
      let rec = _pendingModels.get(key);
      if (!rec) _pendingModels.set(key, (rec = { id, mesh, mat: o.mat != null ? o.mat : null, xf: [], tint: [], anyTint: false }));
      const y = a.c[1] + (o.lift || 0), tn = o.tint || null;
      rec.xf.push(a.c[0], y, a.c[2], yaw, sc);
      rec.tint.push(tn ? tn[0] : 1, tn ? tn[1] : 1, tn ? tn[2] : 1);
      if (tn) rec.anyTint = true;
      // treesHi uses a baked silhouette instead of procedural crown primitives.
      if (!region && Math.floor((out._mat || 0) + 0.5) === MAT.FOLIAGE)
        TrackModels.lightMesh(lightBoxes, mesh, { x: a.c[0], y, z: a.c[2], rotY: yaw, scale: sc });
      if (INST_MODELS) return true;
      return addMesh(out, mesh, { x: a.c[0], y, z: a.c[2], rotY: yaw, scale: sc, tint: tn, mat: o.mat });
    }
    // A pack model placed N times is N copies of its triangles in the soup;
    // when the backend draws instanced batches (G.createInstancedBatch — the
    // graph's primitive models already go that way) the placements become one
    // compacted geometry + N transforms instead. Off in the VM harnesses (no
    // batch API), so every sweep still measures the copies; `apex26.modelInst=0`
    // is the escape hatch. A key is batched only when it SAVES vertices: two
    // placements of a 28-triangle barrier are cheaper copied than as a batch
    // with its own draw, shadow caster and (TLX) ~64 KB padded instance block.
    const MODEL_INST_MIN_SAVED = 1024;
    const INST_MODELS = (() => {
      if (region || !(G && G.createInstancedBatch)) return false;
      try { if (localStorage.getItem("apex26.modelInst") === "0") return false; } catch (_) { /* no storage */ }
      return true;
    })();
    const _pendingModels = new Map();
    function flushModels() {
      const rec = {};
      for (const [key, m] of _pendingModels) {
        const n = m.xf.length / 5;
        // Count referenced verts first. meshModel compacts a copy only for keys
        // that clear the saving test; the rest stay soup copies (#7686 m1).
        const census = region ? { verts: m.mesh.pos.length / 3, tris: m.mesh.idx.length / 3 } : graph.meshCensus(m.mesh);
        const inst = INST_MODELS && n >= 2 && (n - 1) * census.verts >= MODEL_INST_MIN_SAVED;
        const g = inst ? graph.meshModel(key, m.mesh, m.mat) : census;
        for (let i = 0; INST_MODELS && i < n; i++) {   // off: the copies were emitted at call time
          const b = i * 5, t = m.anyTint ? [m.tint[i * 3], m.tint[i * 3 + 1], m.tint[i * 3 + 2]] : null;
          if (inst) graph.meshPlace(key, m.xf[b], m.xf[b + 1], m.xf[b + 2], m.xf[b + 3], m.xf[b + 4], t);
          else addMesh(out, m.mesh, { x: m.xf[b], y: m.xf[b + 1], z: m.xf[b + 2], rotY: m.xf[b + 3], scale: m.xf[b + 4], tint: t, mat: m.mat });
        }
        rec[key] = { id: m.id, mat: m.mat, verts: g.verts, tris: g.tris, n, inst,
                     xf: Float32Array.from(m.xf), tint: m.anyTint ? Float32Array.from(m.tint) : null };
      }
      track.modelInstances = rec;
      _pendingModels.clear();
    }

    // Three lamp registries, one record shape (js/lighting/track-lights.js
    // reads them all off track.lampPosts): a circuit's own fixtures (`custom`),
    // the shared masts (`mast`: radius is a FLOOR there) and the pit complex's
    // canopy luminaires (`pit`, registered by SceneryPits after the build).
    const customLamps = [], mastLamps = [], pitLamps = [];
    // `customLamps` is a CANDIDATE list (a runaway loop bounds at CUSTOM_LAMP_MAX);
    // selectCustomLamps() trims it to CUSTOM_LAMP_CAP once the scenery has run.
    // The cap was 96 and admitted first-come-first-served: Hungaroring registers
    // 127 (its 80 m roadside posts first, then three braking-zone clusters), so
    // the last 31 - every cluster lamp but one - were refused and left drawn with
    // no light. 160 is under what circuits already ship (Monaco bakes 162 posts;
    // MAST_LAMP_CAP is 512, the density fill's cap 800) and costs no shader slots:
    // the per-frame cull uploads only the nearest <= 48 whatever the count.
    const CUSTOM_LAMP_CAP = 160, CUSTOM_LAMP_MAX = 512, MAST_LAMP_CAP = 512, PIT_LAMP_CAP = 32;
    const lampRec = (spec, defKind, tag) => {
      const p = spec.pos;
      const k = Number.isFinite(spec.k) ? M4.wrapIndex(spec.k, n) : 0;
      const rec = { k, side: spec.side === -1 ? -1 : 1, x: p[0], y: p[1], z: p[2],
                    kind: typeof spec.kind === "string" ? spec.kind : defKind, custom: true };
      if (tag) rec[tag] = true;
      if (spec.entry) rec.entry = true;   // the pit ENTRANCE lamps (SceneryPits), told apart from the canopy's
      if (spec.always) rec.always = true;
      if (finiteVec(spec.aim, 3, false)) rec.aim = [spec.aim[0], spec.aim[1], spec.aim[2]];
      if (finiteVec(spec.aimAt, 3, false)) rec.aimAt = [spec.aimAt[0], spec.aimAt[1], spec.aimAt[2]];
      if (Number.isFinite(spec.energy)) rec.energy = Math.max(0, spec.energy);
      if (Number.isFinite(spec.radius)) rec.radius = Math.max(1, spec.radius);
      return rec;
    };
    const lampPost = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false)) {
        diagnostics.invalid.push({ id: spec.id || "lamp-post", reason: "non-finite lamp position" });
        return false;
      }
      if (customLamps.length >= CUSTOM_LAMP_MAX) return false;
      customLamps.push(lampRec(spec, "led", null));
      return true;
    };
    // The cap, priority-aware. A circuit within CUSTOM_LAMP_CAP is returned
    // untouched (same records, same order). Over it, lamps that matter keep their
    // place - hand-aimed / always-on fixtures, and any lamp from LAMP_BRAKE_BEHIND
    // m behind to LAMP_BRAKE_AHEAD m ahead of a stretch with curvature >=
    // LAMP_CORNER_K (a braking zone or corner) - and the rest thin first, always
    // the one with the nearest neighbour, so the survivors stay spread. The
    // lamp's `k` is NOT trusted (circuit frame, not racing space): the position
    // is projected onto the lap. Priority is geometric, so on a twisty lap most
    // lamps are "near a corner" and the spacing rule does the thinning.
    const LAMP_CORNER_K = 1 / 200, LAMP_BRAKE_AHEAD = 250, LAMP_BRAKE_BEHIND = 60;
    const selectCustomLamps = () => {
      const m = customLamps.length;
      if (m <= CUSTOM_LAMP_CAP) return customLamps;
      const L = track.total;
      const near = (s) => {
        for (let d = -LAMP_BRAKE_BEHIND; d <= LAMP_BRAKE_AHEAD; d += ds)
          if (Math.abs(curvature(track, s + d)) >= LAMP_CORNER_K) return true;
        return false;
      };
      const items = customLamps.map((rec, i) => {
        const s = TrackSpline.project(track, rec.x, rec.z).s;
        return { rec, i, s, hot: !!(rec.always || rec.aim || rec.aimAt) || near(s) };
      });
      const gap = (a, b) => { const d = Math.abs(a.s - b.s); return Math.min(d, L - d); };
      let kept = items.slice().sort((a, b) => a.s - b.s || a.i - b.i);
      while (kept.length > CUSTOM_LAMP_CAP) {
        const pool = kept.some((it) => !it.hot) ? (it) => !it.hot : () => true;
        let worst = -1, wg = Infinity;
        for (let j = 0; j < kept.length; j++) {
          if (!pool(kept[j])) continue;
          const g = Math.min(gap(kept[j], kept[(j + 1) % kept.length]), gap(kept[j], kept[(j + kept.length - 1) % kept.length]));
          if (g < wg || (g === wg && kept[j].i > kept[worst].i)) { wg = g; worst = j; }
        }
        kept.splice(worst, 1);
      }
      const dropped = m - kept.length, hot = items.filter((it) => it.hot).length;
      Log.warn("scenery", def.id + ": " + m + " lamp posts registered, cap " + CUSTOM_LAMP_CAP + " - dropped " + dropped +
        " (" + hot + " corner/braking/always lamps, " + kept.filter((it) => it.hot).length + " kept)");
      return kept.sort((a, b) => a.i - b.i).map((it) => it.rec);
    };
    const registerMastLamp = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false) || mastLamps.length >= MAST_LAMP_CAP) return false;
      mastLamps.push(lampRec(spec, "flood_bank", "mast"));
      return true;
    };
    const registerPitLamp = (spec) => {
      spec = spec || {};
      if (!finiteVec(spec.pos, 3, false) || pitLamps.length >= PIT_LAMP_CAP) return false;
      pitLamps.push(lampRec(spec, "led", "pit"));
      return true;
    };
    ctx.registerMastLamp = registerMastLamp;

    // THE CIRCUIT'S BESPOKE SCENERY, resolved from window.TrackScenery rather
    // than off the def. The closure is ~27 KB per circuit and all 40 together
    // were 1,083 KB of a 4.96 MB boot script wall — for a session that builds
    // exactly one of them. js/circuits/scenery/<id>.js is LAZY_SCENERY: no
    // <script> tag, fetched by game.js for the circuit about to be built.
    // `|| def.scenery` keeps an inline closure working, which is what the Node
    // build harnesses and any not-yet-split circuit rely on.
    // def.scenery FIRST: an inline closure is an explicit override (a harness
    // probe, or a circuit not yet split) and should beat the registry, which is
    // just where the shipped closures now live.
    const sceneryFn = def.scenery || (typeof window !== "undefined"
      && window.TrackScenery && window.TrackScenery[def.id]) || null;
    // A circuit that HAS a scenery file but whose closure is not resident builds
    // bare — road and terrain, no bespoke dressing. That is a legal state (the
    // generic dressing still runs) and an almost invisible one, so say it out
    // loud: silent bare builds are the failure mode the whole split risks.
    // Warn whenever the closure is absent, NOT only when the registry exists but
    // lacks this id. The narrower condition was useless in the case that
    // actually happened: a harness that never loaded js/circuits/scenery/ at all
    // leaves window.TrackScenery undefined, so the warning it needed most was
    // the one it could not reach.
    if (!sceneryFn) Log.warn("track", "no scenery closure for " + def.id + " — building bare");
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    if (sceneryFn) {
      // Frac -> node, UN-shifted: the `Math.round(s * n) % n` that 37 circuit
      // files each declared locally. The wrapped helpers (transformSceneryApi)
      // remap the node they are handed, so this stays raw — it is copied, never
      // wrapped, on shifted / reversed circuits.
      // NORMALISED: JS `%` keeps the dividend's sign, so a frac just below 0
      // (a prop placed `s - 0.002` behind a node near the start line) indexed
      // a negative slot. Ten of the circuit-local copies this replaced carried
      // the unnormalised form; Okayama's alone wrapped.
      const K = (s) => M4.wrapIndex(s * n, n);
      // Lap centroid + the farthest node's distance from it, for horizon rings.
      // Computed once, lazily, in the exact order the 30 local copies summed
      // (sequential px[i] sum / n, then max hypot) so their rings stay
      // vertex-identical.
      let _lapBounds = null;
      const lapBounds = () => {
        if (_lapBounds) return _lapBounds;
        let cx = 0, cz = 0;
        for (let i = 0; i < n; i++) { cx += px[i]; cz += pz[i]; }
        cx /= n; cz /= n;
        let radius = 0;
        for (let i = 0; i < n; i++) radius = Math.max(radius, Math.hypot(px[i] - cx, pz[i] - cz));
        return (_lapBounds = Object.freeze({ cx, cz, radius }));
      };
      let sceneryApi = {
        out, track, def, theme, pal, n, ds, px, py, pz, hw, pyMin,
        K, lapBounds,
        night: NIGHT,
        MAT,
        ATM, COL,
        place, prop, backdrop, groundPlane, groundYAt,
        // World-XZ ground query, exposed to circuits because its ABSENCE is
        // what makes Trap B (docs/SCENERY-API.md §2) so easy to write:
        // groundYAt is a NODE query, so a circuit walking a tangent away from
        // the centreline had nothing to ask and reused one anchor's height
        // across tens of metres of slope. Returns null off the rendered
        // ribbon; callers fall back to whatever they were using before.
        terrainYAt,
        // groundAt is the FOOT query: footprint sampling, lo/hi/mid, an explicit
        // counted fallback. A raw terrainYAt is for a test, never a foot (#7333).
        groundAt,
        groundUnder, frameAt,
        addBox, every, onTrack,
        modelGroup, overheadSpan, lampPost, waterSurface, waterField, waterBand, groundPatch, groundedSegments,
        seat, foundation, cantilever,
        sceneryTheme, landmarkKit, circuitKit,
        modelDiagnostics: diagnostics,
        ferrisWheel, hash, upOf, cross, norm, lerp, vadd,
        addPrism, addPyramid, addCone, addCyl, addFrustum, addMountain, anchor, along,
        pine, tree, palm, bush, hedge, peak, mountain, ridge, forestEdge, conifer,
        cypress, stonePine, broadleafFall, acacia, plane,
        spectatorHill,
        bleacher, scaffoldStand, terrace, tieredBowl,
        building, house, motorhome, tower, grandstand, grandstandEx, billboard,
        gantry, marshalPost, cameraTower, cityFront,
        signDigit,
        underpassPortal, floodMast, floodMastRing, ledFacadeBands,
        concreteCanyon, sailCanopy, gridshellCanopy, runoffApron,
        bankedKerbStrip, bowlSeatWall, pastelStreetRow, broadcastCompound,
        signBoard, sponsorHoarding,
        wall, fence, guardrail, tyreWall, recordBarrier,
        // Footprint reservation. A circuit that builds a large prop from raw
        // primitives — a farmhouse, a campsite, a stand — has no way to tell
        // the foliage pass that the ground is taken, so the roadside scatter
        // and the treelines grow straight through it. Every ENGINE emitter
        // already calls indexSolid for exactly this reason; circuit files
        // could not, which is why Mugello's casali had to be abandoned and
        // Silverstone's campsites pushed out to 200 m.
        //
        // Safe to expose because foliage is already DEFERRED to after
        // def.scenery() (see the call site below): anything a circuit reserves
        // is in the index before a single tree is placed. Purely geometric —
        // like indexBarrier it never touches barL/barR, so it cannot move the
        // driving limits.
        indexSolid,
        // baked asset pack — returns false (and emits nothing) with no pack
        bakedModel,
      };
      if (def.reverse || def.sceneryCoordinates === "source" || TrackSpace.sceneryOriginDelta(def))
        sceneryApi = SceneryApiWrap.transform(sceneryApi, def, n);
      // drape / drapeRun (terrain-fitted flat decals) are composed from the
      // FINAL api — the wrapped anchor/K/along — so they take authored-frame
      // k and s like circuit code and need no wrapper of their own.
      Object.assign(sceneryApi, TrackModels.drapeKit(sceneryApi));
      // A paced author can yield between complete landmarks. Existing callbacks finish inline.
      const authoredSteps = sceneryFn(sceneryApi, true);
      if (authoredSteps && typeof authoredSteps.next === "function") yield* authoredSteps;
    }
    yield;   // perf hunt 7: the circuit's closure is the build's biggest single step; the venue dressing reads only its finished index

    placePitStraightCrowd();   // from the run-off edge the circuit's barriers left (#5998)
    if (region) yield;
    SceneryVenue.build(ctx, sceneryTheme, dressingExcluded);
    if (region) yield;
    spectatorFence();

    // Foliage runs LAST, once every barrier on the circuit is registered, so the
    // world-XZ guard in clearTreeDist() sees the finished set: the per-track
    // treelines queued by forestEdge() during scenery, then the generic roadside
    // scatter deferred out of the FURN pass above.
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    // One treeline per step (perf hunt 7: 15-28 of them were one ~0.5 s VM step); nothing reads the buffers between them.
    for (let i = 0; i < deferredFoliage.length; i++) { forestEdgeNow.apply(null, deferredFoliage[i]); yield; }
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    plantRoadsideTrees();

    // The painted LENS of a fixture, per lamp kind: over-white at night (the
    // props draw glows any over-white vertex colour, js/game.js floodEmit) so
    // the head reads as lit, plain by day. The masts below and the pit
    // canopy luminaires (SceneryPits) both paint from this one table, so the
    // lens always matches the light track-lights.js emits for the kind.
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    const lensAlbedo = (kind) => (NIGHT ? LENS_NIGHT : LENS_DAY)[kind] || LENS_DAY.led;
    {
      const stTheme = theme === "street_night" || theme === "street_day" || theme === "modern";
      const mastH = stTheme ? 9 : 13;
      const poleCol = [0.16, 0.16, 0.19];
      const dens = (typeof LightTune !== "undefined" && LightTune.LT &&
        typeof LightTune.LT.lampDensity === "number" && LightTune.LT.lampDensity > 0)
        ? LightTune.LT.lampDensity : 1;
      const mstride = Math.max(1, Math.round((22 / dens) / sceneryStepM));  // matches buildTrackLights + LAMP DENSITY
      let mi = 0;
      const globeStreet = fz.lamp === "globe";
      const pickKind = (k, roll) => {
        const frac = k / n;
        if (frac < 0.045 || frac > 0.985) return "flood_bank";
        if (stTheme) {
          if (globeStreet && roll < 0.55) return "globe";
          // Modern venues mix in cool-greenish fluorescent service lighting.
          if (theme === "modern" && roll >= 0.70 && roll < 0.88) return "fluor";
          return roll < 0.42 ? "sodium" : roll < 0.72 ? "led" : "halogen";
        }
        if (roll < 0.07) return "work";
        return roll < 0.50 ? "halide" : roll < 0.78 ? "halogen" : "sodium";
      };
      // `lamp: "none"` MEANS NONE. This pass ran unconditionally and read
      // fz.lamp only to pick a STYLE, so the 31 circuits that declare no
      // lighting got a 13 m floodlight mast every 22 m anyway — measured, Spa
      // 345 of them and Watkins Glen 266, both daylight circuits whose whole
      // character is trees at arm's length and no run-off. Singapore, a night
      // race that actually wants lamps, carries 245. docs/SCENERY-API.md has
      // always said this pass is "keyed off `fz.lamp`"; it was not, and this is
      // the line that makes the document true.
      //
      // The START-LINE FLOOD BANKS survive the gate: every circuit lights its
      // own pit lane, and that is what pickKind returns for the first and last
      // 1.5% of the lap. No night race declares "none" (checked across all 52),
      // so nothing here can put a circuit in the dark.
      const noMasts = fz.lamp === "none";
      track.lampPosts = [];
      // A POLE IS A SOLID, so it stands where the car cannot reach and where
      // nothing else already stands (#7636). At a flat 6 m it sat 3 m inside
      // the default hw + RUNOFF_DEFAULT driving limit with no physics reader
      // (Silverstone 183 of 254 masts), and through the roof of the 4.5-13.5 m
      // retail block on street circuits (Baku 7). The pass runs after every
      // barrier, block and mass, so it asks them, in order of preference:
      //   1. behind the limit (`lim + WALL_CLEAR` is the barrier face when a
      //      barrier set it), walking out like clearTreeDist;
      //   2. in the wall's clearance, just past the limit, as a post(): `lim`
      //      bounds the car's centre, so its body still reaches the pole;
      //   3. the old 6 m spot, registered as a post() so the car stops at it —
      //      a scenery reservation can extend inside the driving limit, and
      //      the start-line flood banks light the grid (lamp-fixture-anchor's
      //      unlit-stretch guard);
      // and drops the mast when none is clear.
      const MAST_R = 0.26, MAST_CLEAR = 0.6;
      let mast0 = false;   // the wrap skip below only yields to a mast 0 that stands
      const mastClear = (k, side, d, r) => {
        const o = side * (hw[k] + d);
        const c = [px[k] + track.rx[k] * o, 0, pz[k] + track.rz[k] * o];
        const b = [[track.rx[k], 0, track.rz[k]], 0, [track.tx[k], 0, track.tz[k]]];
        return barrierClear(c[0], c[2], r) && !onTrack(c[0], c[2], 1.2) && !massBlocked(c, 2 * r, 2 * r, b);
      };
      const mastDist = (k, side) => {
        const lim = (side > 0 ? track.barR : track.barL)[k] - hw[k];
        const d0 = Math.max(6, lim + WALL_CLEAR + MAST_R + 0.5);
        for (let extra = 0; extra <= 12; extra += 1.5)
          if (mastClear(k, side, d0 + extra, MAST_CLEAR)) return { d: d0 + extra, post: false };
        const dw = lim + MAST_R + 0.3;
        if (mastClear(k, side, dw, MAST_R)) return { d: dw, post: true };
        if (mastClear(k, side, 6, MAST_R)) return { d: 6, post: 6 - MAST_R < lim };
        return null;
      };
      for (let k = 0; k < n; k += mstride, mi++) {
        const side = (mi % 2 === 0) ? 1 : -1;
        // Parity wraps at the line: a last station closer than half a stride
        // to mast 0 and on its side stood beside it (Interlagos: two flood
        // banks 4 m apart).
        if (k > 0 && side === 1 && n - k < mstride / 2 && mast0) continue;
        // The pit window on the pit side becomes pit lane (openBoundary runs
        // after props, as post() knows); the pit complex lights its own lane.
        if (track.pit && !track.pit.painted && side === track.pit.side && track.pit.keep[k] > 0) continue;
        if (dressingExcluded("lamps", k, side)) continue;
        const kind = pickKind(k, hash(mi * 13.7 + 3.1));
        if (noMasts && kind !== "flood_bank") continue;
        const spot = mastDist(k, side);
        if (spot === null) { noteSuppressed("lampMast", `lampMast SUPPRESSED at k=${k} side=${side}: no clear ground`); continue; }
        const dist = spot.d;
        const a = anchor(k, side, dist);
        if (SceneryGuards.refuseOnRoad(ctx, "lampMast", a.c[0], a.c[2], 1.2, () => `lampMast SUPPRESSED at k=${k} side=${side}`)) continue;
        if (spot.post) post(k, side, dist, MAST_R, MAST_R);
        const lensCol = lensAlbedo(kind);
        const b = [a.r, a.u, a.t];
        addCyl(out, a.c, 0.26, mastH, poleCol, 6, b);
        const top = vadd(a.c, a.u, mastH);
        let lens;
        if (kind === "globe") {
          // Heritage twin-globe head: two glowing spheres on a short crossbar.
          addBox(out, top, [1.6, 0.16, 0.3], poleCol, b);
          for (const e of [-1, 1])
            addBox(out, vadd(vadd(top, a.r, -side * 0.2 + e * 0.55), a.u, 0.28), [0.55, 0.6, 0.55], lensCol, b);
          lens = vadd(vadd(top, a.r, -side * 0.2), a.u, 0.28);
        } else if (stTheme) {
          const arm = vadd(top, a.r, -side * 1.0);
          addBox(out, arm, [2.0, 0.26, 0.45], poleCol, b);
          lens = vadd(arm, a.r, -side * 0.85);
          addBox(out, lens, [0.9, 0.42, 0.66], lensCol, b);
        } else {
          addBox(out, top, [2.6, 1.0, 1.2], [0.70, 0.70, 0.74], b);
          lens = vadd(top, a.r, -side * 0.7);
          addBox(out, lens, [2.2, 0.8, 0.4], lensCol, b);
        }
        track.lampPosts.push({ k, side, x: lens[0], y: lens[1], z: lens[2], kind, dist });
        if (k === 0) mast0 = true;
      }
    }
    const keptLamps = selectCustomLamps();
    for (const lamp of keptLamps) track.lampPosts.push(lamp);
    for (const lamp of mastLamps) track.lampPosts.push(lamp);
    track.hasAlwaysLamps = keptLamps.some((lamp) => lamp.always);

    // bridge supports: pillars from the ground up to the raised deck, set a
    // little along the deck from the exact crossing so they clear the lower road
    // Anchored with the SAME dressing shift buildCenterline uses to raise the
    // deck ((b.s + _sceneryShift) % 1) — reading b.s raw put Suzuka's four pillar
    // pairs at racing frac 0.817 while the deck they support is at 0.437.
    // Same omission class as the bankZones fix (ed5a310f).
    // NOTE (measured, suzuka — the only def with `bridges`): pillars at hw+0.7
    // with half-extent 0.8 were always culled by rejBox (0.7 < hw+0.8). Emit
    // through RAW so the supports beside the raised deck actually ship.
    const brs = def.bridges;
    if (brs) for (const b of brs) {
      const kc = Math.round(TrackSpace.wrap01(b.s + TrackSpace.sceneryOriginDelta(def)) * n) % n;
      for (const off of [-18, -9, 9, 18]) {
        const k = ((kc + off) % n + n) % n;
        const deckY = py[k];
        const r = [track.rx[k], track.ry[k], track.rz[k]];
        const tg = [track.tx[k], 0, track.tz[k]];
        for (const side of [-1, 1]) {
          const o = side * (hw[k] + 2.0);
          const x = px[k] + r[0] * o, z = pz[k] + r[2] * o;
          // RAW skips rejBox, so nothing else stops a pillar standing in the
          // OTHER road: its own deck edge is 1.2 m clear at hw + 2, so an
          // onTrack hit here is the lower carriageway. On suzuka's oblique
          // crossover one stood 4 m inside the lower road's tarmac (frac 0.439,
          // lateral -3.0), a 9 m column the lower road drove straight through.
          if (SceneryGuards.refuseOnRoad(ctx, "bridgePillar", x, z, 0.8, () => `bridgePillar SUPPRESSED at x=${x | 0} z=${z | 0}`)) continue;
          // From the GROUND under the pillar, not y = -0.5: the deck height is
          // absolute, so on raised terrain a 0-based column stood mostly
          // underground (Suzuka's crossover sits on ~11.5 m of terrain, burying
          // that much of every pillar) and `deckY < 1` tested the deck against
          // sea level, not against the ground beneath it. 0.5 m of footing
          // below grade; no pillar where the deck is under 1 m above ground.
          const gy = terrainYAt(x, z);
          const base = Number.isFinite(gy) ? gy : 0;
          if (deckY - base < 1) continue;
          const top = deckY - 0.1, bot = base - 0.5;
          raw.addBox(out, [x, (top + bot) / 2, z],
                 [1.6, top - bot, 1.6], [0.42, 0.42, 0.47], [r, [0, 1, 0], tg]);
          blockAt(k, side, 2.0, 1);   // solid pillar at the deck edge
        }
      }
    }
    if (out.pos.length === 0) addBox(out, [px[0] + 30, 1, pz[0]], [2, 2, 2], [0.4, 0.4, 0.4]);
    {
      const sk = Object.keys(_suppressed);
      // A region build (the garage exterior, js/garage/exterior-geometry.js) also
      // refuses every prop outside its window through rejBox, so its tally is no
      // guard signal: info, and it says so (#5995, "bahrain: suppressed floodMast=149").
      if (sk.length && region) Log.info("scenery", def.id + ": region build, outside the window or guarded " + sk.map((k) => k + "=" + _suppressed[k]).join(" "));
      else if (sk.length) Log.warn("scenery", def.id + ": suppressed " + sk.map((k) => k + "=" + _suppressed[k]).join(" "));
      const pk = Object.keys(_superseded);
      if (pk.length) Log.info("scenery", def.id + ": superseded by the pit complex " + pk.map((k) => k + "=" + _superseded[k]).join(" "));
      if (_culled) Log.info("track", `${def.id}: culled ${_culled} on-track primitive(s)`);
    }
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    flushModels();       // the recorded pack-model placements: batches, or copies into the soup
    flushAsm();          // the last anonymous run has no successor to close it
    // Swap every named record's guessed envelope for what it actually emitted.
    for (const rec of propList) {
      const m = rec._m;
      if (!m) continue;
      const r1 = (v) => Math.round(v * 10) / 10;
      rec.x = r1((m.x0 + m.x1) / 2); rec.y = r1((m.y0 + m.y1) / 2);
      rec.z = r1((m.z0 + m.z1) / 2);
      rec.w = r1(m.x1 - m.x0); rec.h = r1(m.y1 - m.y0); rec.d = r1(m.z1 - m.z0);
      rec.measured = true;
      delete rec._m;
    }
    Log.info("track", "buildProps done " + def.id + " verts=" + (out.pos.length / 3));
    // THE PIT COMPLEX, last — after the bespoke scenery and the generic
    // dressing have been kept out of it. Platform, wall, boards, lights and
    // the row of garages, every position off track.pit (js/track/scenery/pits.js).
    yield;   // a step boundary for Tracks.buildSteps (nothing is half-written here)
    if (!(buildOptions && buildOptions.skipPits) && typeof SceneryPits !== "undefined" && track.pit) {
      const pitCtx = { track, out, rawBox: raw.addBox, rawEmit: emit, upOf, bankOffsetAt, terrainYAt, curvature: (s) => curvature(track, s),
                       night: NIGHT, lensAlbedo, registerLamp: registerPitLamp };
      // Stepped (perf hunt 7: the complex was one 100-380 VM ms step); build() is the same generator drained.
      const pits = SceneryPits.buildSteps ? yield* SceneryPits.buildSteps(pitCtx) : SceneryPits.build(pitCtx);
      // The mast/custom concat above has run; nothing reads lampPosts before
      // buildProps returns (the bake is per frame), so the canopy goes on last.
      for (const lamp of pitLamps) track.lampPosts.push(lamp);
      track.pitBuilt = pits;   // kept, not just logged: `wall` false is invisible from the buffers
      Log.info("track", `pits ${track.def.id}: ${pits.bays} bays, wall ${pits.wall}, ${pitLamps.length} lamps`);
    }
    // Model groups catch emitter failures; the sticky region cap must still abort publication.
    if (region) { region.check(); track.sceneryRegion = region.stats(); }
    else {
      // Every graph.instance call is in. Fold batches that save fewer vertices
      // than a pack mesh would (#7686 m2). _mat is restored inside foldSmall.
      const roundN = raw.roundNormals;
      const emits = [GUARDED, UNGUARDED, { ...GUARDED, roundNormals: roundN }, { ...UNGUARDED, roundNormals: roundN }];
      graph.foldSmall((node, kind) => emits[kind & 3], out, MODEL_INST_MIN_SAVED);
    }
    yield; // Finish the pit complex before copying the visor boxes.
    // The visor's occluder boxes; binned on first need (TrackGeom.lightIndexReady;
    // VisorOptics warms it a slice per frame, #7885): binning was race-entry work for two readers.
    track._lightOccluders = { boxes: lightBoxes._data ? lightBoxes._data.slice(0, lightBoxes.length) : new Float32Array(lightBoxes),
      cells: null, large: null, bounds: null, stamp: null, generation: 0, queries: 0, tests: 0 };
    delete out._lightBoxRecords;
    track.props.count = propList.length;
    track.props.spanCount = spanList.length;
    track.props.dropped = propDropped;
    return { out, glass: TrackModels.sealGeometry(glassBuf), water: TrackModels.sealGeometry(waterBuf) };
  }

  function build(track) {
    const it = buildSteps(track);
    for (;;) { const r = it.next(); if (r.done) return r.value; }
  }
  return { build, buildSteps, featherBarrierEnds, featherAfterOpen };
})();
Object.freeze(TrackBuildProps);
