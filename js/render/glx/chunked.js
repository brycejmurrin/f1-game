/* Apex 26 — GLX chunked-mesh subsystem (split out of js/render/glx/glx.js). Frustum-culled chunked meshes for the heavy city/props geometry: one shared VBO/VAO with o… */
"use strict";

const GLXChunked = (function () {
  // Which record in F.allLights IS the shadow-mapped lamp? Resolved by baked
  // POSITION, which is stable: setFrame copies positions verbatim and flicker
  // scales rgb only. The scan is O(all baked lamps) — up to ~1000 records — and
  // drawChunked is called once per chunked mesh (props, glass, terrain, road),
  // so it ran 4-5x a frame, and again per env-probe face, to recompute a value
  // that is identical for the whole frame and usually for many frames: the
  // mapped lamp only changes when the shadow caster does. Keyed on the baked
  // TABLE (a new object whenever the lamp set moved — F.allLights itself is
  // refilled in place, so its identity says nothing) plus the position, so a
  // rebuilt lamp set or a new caster misses exactly once.
  // ONE ENTRY PER TABLE: LampChunks.resolve keeps a table per chunks array, and props, glass, terrain and road
  // alternate within a frame, so a single global slot missed on nearly every drawChunked (#5699 row 17).
  const _saCache = new WeakMap();   // table -> { x, y, z, idx }
  // Two chunks share a light set when the baked lists are the same object (the
  // common case — LampChunks reuses a list across neighbours) or element-wise
  // equal. Lists are perChunkLights long, i.e. single digits.
  function _sameList(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  // Chunks that share a light set, found ONCE per baked table instead of by
  // comparing neighbours. `ids[c]` is a dense group id; every chunk sharing a
  // group shares its uploaded light set and therefore its shadow slot. Cached
  // on the table object, which LampChunks already invalidates on the lights
  // array identity and the cap.
  //
  // MEASURED at vegas, clock held at 02:00, player at 0.35 of a lap, counted
  // per frame (the counters below, read through __apex.multiDraw()):
  //
  //     108.5 visible chunk draws -> 24.5 consecutive groups -> 15.0 sets
  //
  // So grouping by SET rather than by neighbour is worth about 9.5 calls a
  // frame here, 1.63x fewer. Two things that number corrects, both of which
  // were guesses of mine before it existed:
  //   * Neighbour comparison is NOT hopeless. createChunkedMesh bins triangles
  //     into a Map keyed gx*4096+gz, so chunk array order is triangle-emission
  //     order and I expected consecutive entries to be spatially unrelated —
  //     but they group 108.5 draws into 24.5, so emission order tracks space
  //     much better than that.
  //   * The key is sorted because a set is a set, not because the sorting pays:
  //     LampChunks.buildTable orders each list by DISTANCE, so two chunks lit
  //     by the same eight lamps can hold them in different orders, and I
  //     expected that to be the main cause. Measured with the unsorted key the
  //     same scene gives 22 -> 14: the canonical order is worth about one group
  //     a frame, not the fourfold I predicted.
  const _gidCache = new WeakMap();
  function _groupIds(tbl) {
    let e = _gidCache.get(tbl);
    if (e) return e;
    const lists = tbl.lists, nc = lists.length, ids = new Int32Array(nc), by = new Map();
    let n = 0;
    for (let c = 0; c < nc; c++) {
      const li = lists[c];
      // Sorted key: the set is what matters, the distance order is not. A copy
      // per chunk, once per bake, over lists of at most CAP (24) entries.
      const k = Array.prototype.slice.call(li).sort((a, b) => a - b).join(",");
      let g = by.get(k);
      if (g === undefined) { g = n++; by.set(k, g); }
      ids[c] = g;
    }
    // head/tail/next: the per-frame bucket chains. `used` is a stamp against
    // `epoch` so a frame never clears an array it did not touch, and `order`
    // keeps the groups in first-seen order so the emit pass walks the index
    // buffer roughly forwards.
    e = { ids, count: n, epoch: 0,
          head: new Int32Array(n), tail: new Int32Array(n), next: new Int32Array(nc),
          used: new Int32Array(n), order: new Int32Array(n) };
    _gidCache.set(tbl, e);
    return e;
  }
  function _shadowAllIdx(AL, tbl, lx, ly, lz) {
    let e = tbl && typeof tbl === "object" ? _saCache.get(tbl) : undefined;
    if (e !== undefined && lx === e.x && ly === e.y && lz === e.z) return e.idx;
    let r = -1;
    for (let p = 0; p < AL.length; p += 15) {
      if (AL[p] === lx && AL[p + 1] === ly && AL[p + 2] === lz) { r = p / 15; break; }
    }
    if (tbl && typeof tbl === "object") {
      if (e === undefined) _saCache.set(tbl, e = { x: 0, y: 0, z: 0, idx: -1 });
      e.x = lx; e.y = ly; e.z = lz; e.idx = r;
    }
    return r;
  }

  function init(core) {
    const gl = core.gl;
    const { bindVAO, setBlend, setDepthMask, setCull, setPolyOffset, toF32, createMesh, litMaterial } = core;
    const F = core.frame;

    const _fcPlanes = [new Float32Array(4), new Float32Array(4), new Float32Array(4),
                       new Float32Array(4), new Float32Array(4), new Float32Array(4)];

    // ── WEBGL_multi_draw (apex26.multiDraw) ───────────────────────────────
    //
    // WHY, and it is the opposite of what the occlusion work assumed. The
    // census measured the frame GPU-bound and invariant to pixel count, which
    // rules out fragment-bound but not the difference that matters here; the
    // bound test then settled it (run 139, RENDER-PERF-PLAN §2): props uploaded
    // as ONE mesh — every vertex, no frustum cull, no occlusion — came in at
    // 18.21 ms against 18.75 ms for 152 culled draws. A single draw call
    // carrying 441,000 vertices beats 152 culled ones. DRAW CALLS bind.
    //
    // So collapse them. multiDrawElementsWEBGL takes a list of (count, offset)
    // pairs and issues them as one call, which is exactly the shape this file
    // already has: createChunkedMesh gives every chunk a range into one shared
    // index buffer, and tests/unit/chunked-index-ranges.test.mjs proves those
    // ranges tile it with no gap or overlap. Nothing about the DATA changes —
    // only the number of calls that submit it.
    //
    // It also removes the constraint the run-merge was built around.
    // drawElements can merge two chunks only when they are CONTIGUOUS in the
    // index buffer; multi-draw does not care, so chunks that share a light set
    // but sit apart now travel in one call instead of several.
    //
    // 92.6 % of browsers have the extension — 100 % on iOS and Safari, 99.97 %
    // Chrome — and Firefox is the outlier at 1.4 %, so the fallback below is
    // not decoration. Absent extension, or the flag off, and every path here is
    // the drawElements one it has always been.
    let _mdExt = null, _mdOn = false, _mdTried = false;
    let _mdCounts = null, _mdOffsets = null;
    // perChunkDraws / consecutiveGroups / setGroups are the COUNTED oracle for
    // the grouping itself, maintained whether or not the extension is on: how
    // many visible chunks the lamp branch submitted, how many groups the old
    // neighbour-comparison scheme would have made of them, and how many the
    // content bucketing does make. The ratio between the last two is the whole
    // claim multi-draw rests on, and it is a count, not a timing.
    const _mdStats = { supported: null, on: false, multiCalls: 0, rangesSubmitted: 0, drawElementsAvoided: 0,
                       perChunkDraws: 0, consecutiveGroups: 0, setGroups: 0,
                       // WHY the lamp branch did or did not run. Census 150 asked
                       // for the night leg, got clock=2:00, and STILL reported
                       // perChunkDraws 0 — the branch did not execute, and nothing
                       // in the output said why. The same calls give 358 locally,
                       // so it is the environment, not the sequence. These three
                       // are the whole gate (`perChunk` below), so a future reader
                       // reads the reason instead of inferring it.
                       lampFrames: 0, plainFrames: 0, perChunkKnob: null, allLightsLen: -1 };
    function _mdInit() {
      if (_mdTried) return !!_mdExt;
      _mdTried = true;
      try { _mdExt = gl.getExtension("WEBGL_multi_draw"); } catch (_) { _mdExt = null; }
      _mdStats.supported = !!_mdExt;
      Log.info("gfx", "GLX multi-draw " + (_mdExt ? "available" : "NOT available"));
      return !!_mdExt;
    }
    // Per-chunk run-merge state and its flush, hoisted out of drawChunkedBody
    // so a call builds no closure (#9145 row 3). Draws are not re-entrant.
    // touched: a per-chunk set or slot went up, so the finally must restore the
    // global ones; an all-culled pass uploaded nothing and skips it (#9145 row 2).
    const _run = { F: null, off: -1, count: 0, type: 0, li: null, slot: -1, lastLi: null, lastSlot: null, touched: false };
    function _runFlush() {
      const R = _run, F = R.F;
      if (R.off < 0) return;
      if (!_sameList(R.lastLi, R.li)) {
        R.touched = true;
        core.uploadLightSet(F.allLights, R.li, R.li.length, F.lights, F.tailStart, F.tailCount);
        R.lastLi = R.li;
      }
      if (R.slot !== R.lastSlot) { R.touched = true; core.setLampShadowSlot(R.slot); R.lastSlot = R.slot; }
      gl.drawElements(gl.TRIANGLES, R.count, R.type, R.off);
      R.off = -1; R.count = 0; R.li = null;
    }
    function _mdRoom(n) {
      if (!_mdCounts || _mdCounts.length < n) { _mdCounts = new Int32Array(n + 64); _mdOffsets = new Int32Array(n + 64); }
    }
    function multiDraw(on) {
      const want = !!on;
      if (want && !_mdInit()) { _mdOn = false; return { on: false, supported: false }; }
      _mdOn = want; _mdStats.on = want;
      if (!want) { _mdStats.multiCalls = _mdStats.rangesSubmitted = _mdStats.drawElementsAvoided = 0; }
      _mdStats.perChunkDraws = _mdStats.consecutiveGroups = _mdStats.setGroups = 0;
      _mdStats.lampFrames = _mdStats.plainFrames = 0;
      return { on: _mdOn, supported: _mdStats.supported };
    }
    function multiDrawStats() { return Object.assign({}, _mdStats, { on: _mdOn }); }

    // ── OCCLUSION CULLING (apex26.occlusionCull, ships OFF) ────────────────
    //
    // WHY, with numbers. tools/check/occlusion-estimate.mjs rasterises every
    // prop triangle into a depth buffer carrying the cell id that won each
    // pixel: of the chunks this file submits per camera, 84.9 % at vegas,
    // 80.1 % at monza and 55.9 % at spa contribute NO pixel at all — 58 %, 55 %
    // and 18 % of submitted prop vertices. And gpu-census run 131/132 measured
    // the frame GPU-bound and INVARIANT to pixel count (1.67x the pixels, 0.94x
    // the GPU time), so the cost is geometry and draw submission, which is
    // exactly what those wasted chunks are. The culling review had rejected
    // occlusion culling for needing a depth pre-pass; WebGL2 hardware queries
    // need none, and its other premise — that the frame cost is draw calls —
    // is the argument FOR removing draws that produce nothing.
    //
    // HOW. One proxy box per candidate chunk, drawn with colour and depth
    // writes off against the depth already in the buffer, wrapped in an
    // ANY_SAMPLES_PASSED_CONSERVATIVE query. Results are read on a LATER frame
    // (CHC++ temporal coherence) so nothing ever blocks on the GPU.
    //
    // EVERY UNCERTAINTY RESOLVES TO "VISIBLE". A missing extension, a program
    // that would not link, a chunk never queried, a query whose result has not
    // landed, a mesh seen for the first time — all keep the chunk drawn. The
    // failure mode of this feature must be "no saving", never "a hole in the
    // world", and that is why the flag ships off until a census says otherwise.
    const OCC_VS = "#version 300 es\nin vec3 aCorner;uniform mat4 uViewProj;uniform vec3 uMin,uMax;" +
      "void main(){gl_Position=uViewProj*vec4(mix(uMin,uMax,aCorner),1.0);}";
    const OCC_FS = "#version 300 es\nprecision lowp float;out vec4 o;void main(){o=vec4(1.0);}";
    let _occOn = false, _occProg = null, _occU = null, _occVao = null, _occFailed = false;
    let _occState = new WeakMap();        // mesh -> { flag, q, sent }
    const _occQueries = new Set();        // iterable ownership for explicit GL cleanup
    let _occDrawn = [], _occFrame = 0;
    // `lagMax` / `lagSum` / `lagN` are HOW MANY PASSES a query takes to answer,
    // and they exist because run 133 reported queries=0 on its sampled pass —
    // every chunk already had one in flight. Harvesting demonstrably worked
    // (nothing reaches culled=146 otherwise), but the sample said nothing about
    // the latency, and a visibility flag that updates slowly is a flag that
    // POPS: the chunk stays hidden for as many frames as the answer takes.
    // Counting it is the difference between knowing that and assuming it.
    const _occStats = { supported: null, on: false, tested: 0, culled: 0, queries: 0, passes: 0,
                        lagMax: 0, lagAvg: 0 };
    let _lagSum = 0, _lagN = 0;

    function _occInit() {
      if (_occProg || _occFailed) return !!_occProg;
      let prog = null, vao = null, vb = null, ib = null;
      const shaders = [];
      try {
        const mk = (type, src) => {
          const sh = gl.createShader(type);
          if (!sh) throw new Error("shader allocation");
          shaders.push(sh);
          gl.shaderSource(sh, src); gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "compile");
          return sh;
        };
        prog = gl.createProgram();
        if (!prog) throw new Error("program allocation");
        gl.attachShader(prog, mk(gl.VERTEX_SHADER, OCC_VS));
        gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, OCC_FS));
        gl.bindAttribLocation(prog, 0, "aCorner");
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
        for (const sh of shaders) gl.deleteShader(sh);
        shaders.length = 0;
        const uniforms = { vp: gl.getUniformLocation(prog, "uViewProj"),
                  mn: gl.getUniformLocation(prog, "uMin"), mx: gl.getUniformLocation(prog, "uMax") };
        // Unit cube: 8 corners as 0/1 selectors, 36 indices. The vertex shader
        // mixes them between the chunk bounds, so the geometry is static.
        const corners = new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,0,1, 1,0,1, 1,1,1, 0,1,1]);
        const cubeIdx = new Uint16Array([0,1,2, 0,2,3, 5,4,7, 5,7,6, 4,0,3, 4,3,7,
                                         1,5,6, 1,6,2, 3,2,6, 3,6,7, 4,5,1, 4,1,0]);
        vao = gl.createVertexArray();
        if (!vao) throw new Error("vertex array allocation");
        gl.bindVertexArray(vao);
        vb = gl.createBuffer();
        if (!vb) throw new Error("vertex buffer allocation");
        gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        ib = gl.createBuffer();
        if (!ib) throw new Error("index buffer allocation");
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cubeIdx, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        core.invalidateVAO();
        // Publish only complete setup; the VAO retains its two buffer bindings.
        _occProg = prog; _occU = uniforms; _occVao = vao;
        _occStats.supported = true;
        Log.info("gfx", "GLX occlusion queries ready");
        return true;
      } catch (e) {
        gl.bindVertexArray(null);
        core.invalidateVAO();
        if (ib) gl.deleteBuffer(ib);
        if (vb) gl.deleteBuffer(vb);
        if (vao) gl.deleteVertexArray(vao);
        if (prog) gl.deleteProgram(prog);
        for (const sh of shaders) gl.deleteShader(sh);
        _occFailed = true; _occStats.supported = false;
        Log.warn("gfx", "GLX occlusion queries unavailable: " + ((e && e.message) || e));
        return false;
      }
    }
    // A chunk is drawn unless a query has SAID it is hidden. `flag` starts at 1
    // for every chunk of every mesh, including meshes this pass has never seen.
    function _occStateOf(mesh) {
      let st = _occState.get(mesh);
      if (!st && mesh.chunks) {
        st = { flag: new Uint8Array(mesh.chunks.length).fill(1), q: new Array(mesh.chunks.length).fill(null),
               sent: new Uint8Array(mesh.chunks.length), at: new Int32Array(mesh.chunks.length) };
        _occState.set(mesh, st);
      }
      return st;
    }
    function _occVisible(mesh, i) {
      if (!_occOn || !_occProg || core.post.mirror.active()) return true; // flags come from the MAIN camera
      const st = _occState.get(mesh);
      return !st || st.flag[i] !== 0;
    }
    function _occReleaseMesh(mesh) {
      if (!mesh) return;
      for (let i = _occDrawn.length - 1; i >= 0; i--) {
        if (_occDrawn[i] === mesh) _occDrawn.splice(i, 1);
      }
      const st = _occState.get(mesh);
      if (!st) return;
      for (let i = 0; i < st.q.length; i++) {
        const q = st.q[i];
        if (!q) continue;
        try { if (!(core.ctxGone && core.ctxGone())) gl.deleteQuery(q); } catch (_) { /* context loss owns the remainder */ }
        _occQueries.delete(q);
        st.q[i] = null;
      }
      _occState.delete(mesh);
    }
    function _occReset() {
      for (const q of _occQueries) {
        try { gl.deleteQuery(q); } catch (_) { /* context loss owns the remainder */ }
      }
      _occQueries.clear();
      _occState = new WeakMap();
    }

    function createChunkedMesh(data, cellSize) {
      if (core.ctxGone && core.ctxGone()) return null;
      if (data.idx.length >= 6000) {   // 2000 triangles
        const mesh = uploadChunks(data, cellSize);
        if (mesh) return mesh;
      }
      // Worker replay recognizes chunks:null as a plain mesh and skips a
      // null handle, so retry here after releasing any partial allocation.
      const plain = createMesh(data);
      if (plain) plain.chunks = null;
      return plain;
    }

    function uploadChunks(data, cellSize) {
      let vao = null, vbo = null, ibo = null, complete = false;
      try {
        // Reserve all handles before dropping source channels: a refused
        // allocation leaves the ribbon available for a plain mesh retry.
        vao = gl.createVertexArray();
        if (!vao) return null;
        vbo = gl.createBuffer();
        if (!vbo) return null;
        ibo = gl.createBuffer();
        if (!ibo) return null;
        const cell = ChunkBins.cellSize(cellSize);
        let pos = toF32(data.pos), nrm = toF32(data.nrm), col = toF32(data.col);
        const srcIdx = data.idx, vCount = pos.length / 3, big = ChunkBins.indexWidth(vCount) === 4;
        let mat = data.mat && data.mat.length === vCount ? toF32(data.mat) : null;
        const trk = data.trk && data.trk.length === vCount * 3 ? toF32(data.trk) : null;
        const hasTrk = trk != null;
        // Packed layout — js/render/shared/vertex-pack.js. 28 bytes a vertex
        // (40 on the road, which carries track coords), against 36-52 when every
        // column was float32: on a street circuit's props this is tens of MB of
        // VBO, and the same fraction off the per-frame vertex fetch.
        let interleaved = VertexPack.pack(vCount, pos, nrm, col, mat, trk);
        // Interleave done: normals/colours/materials are now baked into `interleaved`
        // and never read again. Drop them (both the toF32 copies and the source refs)
        // so ~half the source arrays can be GC'd before the bucket index arrays are
        // built — lowers the transient peak on ~5 M-vert street props. `pos` is still
        // needed below for triangle centroids/AABBs, so it's nulled after the bins.
        nrm = col = mat = null;
        if (data._keepFullGeometry === false) {
          data.nrm = data.col = data.mat = data.trk = null;
        }
        const buckets = ChunkBins.bin(pos, srcIdx, cell);   // centroid cells keyed by ChunkBins.key: the cross-backend chunk identity
        pos = null;
        if (!data._keepPositions) { data.pos = null; data.idx = null; }
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);
        interleaved = null;   // uploaded to the VBO — drop the CPU copy
        VertexPack.bindAttribs(gl, hasTrk);
        const indexType = big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        const BPI = big ? 4 : 2;                 // bytes per index
        // ONE index buffer for the whole mesh. A chunk is a (byteOffset, count)
        // RANGE into it rather than a buffer of its own, which is what lets the
        // draw loops below merge adjacent visible chunks into a single
        // drawElements — the chunked scenery is otherwise the largest draw-call
        // block in the frame (measured over 12 stations a lap against the real
        // camera frustum: 146.9 visible chunks on spa, 100.9 on vegas, 79.3 on
        // monza, plus 36.8 for vegas glass, each one its own draw AND its own
        // ELEMENT_ARRAY_BUFFER bind).
        //
        // Nothing has to be rebased: bucket indices are already ABSOLUTE into the
        // shared VBO (ChunkBins.bin pushes raw srcIdx values) and the
        // index TYPE is uniform per mesh, so concatenating in bucket order is a
        // byte-for-byte copy. Buckets keep Map insertion order, which is the
        // order triangles were emitted — along the arc — so the ranges are
        // already spatially coherent and no reorder is needed or wanted.
        //
        // Allocated by SIZE then filled with bufferSubData per bucket, rather
        // than concatenating on the CPU first: that keeps the transient peak at
        // one bucket's index array, exactly as before. On a ~5 M-vert street
        // circuit the whole-mesh array would be tens of MB held at once.
        // C-P7 (hunt 4): half of the Uint16 chunk ranges start at a byte offset
        // that is not a multiple of 4. ANGLE-Metal's kIndexBufferOffsetAlignment
        // is 4, so convertIndexBuffer copies the WHOLE buffer once per (buffer,
        // modulo) and draws those chunks from the copy (+232/+235 KB on montreal,
        // plus a first-draw GPU compute conversion while a pass is open). After
        // any chunk that would leave the next start on an odd index, append one
        // degenerate triangle (0,0,0) to THIS range so every byteOffset is
        // 4-byte aligned AND neighbours stay contiguous. The plain drawElements
        // merge sums counts from the first offset (no gap check); a pad sitting
        // BETWEEN ranges made that path submit different indices than multi-draw.
        // A zero-area triangle draws no pixels. Uint32 is already 4-byte.
        // Default ON; apex26.glxChunkAlign="0" restores the old unaligned ranges.
        let align = true;
        try { if (localStorage.getItem("apex26.glxChunkAlign") === "0") align = false; } catch (_) { /* no storage: align */ }
        const needAlign = !big && align;
        let total = 0;
        buckets.forEach((bk) => {
          total += bk.idx.length;
          if (needAlign && (total % 2 !== 0)) total += 3;   // pad after this chunk
        });
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, total * BPI, gl.STATIC_DRAW);
        const chunks = [];
        let off = 0;                             // running offset, in INDICES
        const pad = needAlign ? new Uint16Array([0, 0, 0]) : null;
        buckets.forEach((bk) => {
          const start = off;
          const src = bk.idx;
          bk.idx = null;   // drop the bucket before the rest convert — peak stays one bucket
          // Uint32 meshes (street props, vCount > 65535): ChunkBins.bin returns
          // Int32Array. `new Uint32Array(src)` converts with ToUint32, which is
          // those same bits, so the GPU can take src and the second copy of the
          // whole index buffer goes away (perf P1 §6). Uint16 still narrows.
          if (big) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, off * BPI, src);
          else gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, off * BPI, new Uint16Array(src));
          off += src.length;
          if (needAlign && (off % 2 !== 0)) {
            gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, off * BPI, pad);
            off += 3;
          }
          chunks.push({ byteOffset: start * BPI, count: off - start, indexType, min: bk.mn, max: bk.mx });
        });
        const mesh = { vao, vbo, ib: ibo, count: total, indexType, chunks, cellSize: cell };
        complete = true;
        return mesh;
      } finally {
        // A bucket conversion can also throw after all handles exist.
        if (!complete) {
          try { if (ibo) gl.deleteBuffer(ibo); } catch (_) { /* preserve the allocation error */ }
          try { if (vbo) gl.deleteBuffer(vbo); } catch (_) { /* preserve the allocation error */ }
          try { if (vao) gl.deleteVertexArray(vao); } catch (_) { /* preserve the allocation error */ }
        }
        gl.bindVertexArray(null);
        core.invalidateVAO();   // the direct bind, including a failed upload, invalidates glx.js's cache
      }
    }

    // Draw a chunked mesh, frustum-culling each chunk against the camera. Material
    // setup is identical to draw() (both route through core.litMaterial).
    // OPAQUE-ONLY: this path keeps depth writes ON regardless of alpha and never
    // masks alpha writes, so draw()'s translucency invariants (translucent draws
    // must not write depth; any blended draw masks scene alpha to protect the
    // SSR car-paint tag) are NOT honoured here. Every current caller passes
    // alpha 1 (game.js props/glass materials carry no alpha field); route
    // translucent work through draw() instead.
    function drawChunked(mesh, modelMat, opts) {
      if ((core.ctxGone && core.ctxGone()) || !mesh) return;
      const dbl = opts && opts.doubleSided, bias = opts && opts.depthBias;
      if (dbl) setCull(false);
      if (bias) setPolyOffset(bias);
      try {
        drawChunkedBody(mesh, modelMat, opts);
      } finally {
        if (bias) setPolyOffset(null);
        if (dbl) setCull(true);
      }
    }

    function drawChunkedBody(mesh, modelMat, opts) {
      if (_occOn && mesh.chunks && !core.post.mirror.active() && _occDrawn.indexOf(mesh) < 0) _occDrawn.push(mesh);
      const alpha = litMaterial(modelMat, opts);
      setDepthMask(true);
      setBlend(alpha < 1);
      bindVAO(mesh.vao);
      if (!mesh.chunks) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib); gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0); return; }
      Frustum.extractPlanes(F.viewProj, _fcPlanes);
      const chunks = mesh.chunks;
      const eye = F.eye;
      const cd = F.cullDist, cf = F.cullFog,   // Frustum.radialCulled: hard radius + fog wall
            ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 0, ez = eye ? eye[2] : 0;
      // The ROAD (surfaceId 16) only takes per-chunk lamp sets when PER-CHUNK
      // ROAD asks for it. It is drawn chunked on most devices for the frustum
      // + radial cull regardless, so this gates the LAMPS, never the culling.
      const perChunk = F.perChunkLights > 0 && F.allLights &&
        !(opts && opts.surfaceId === 16 && !F.roadChunkLamps);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib);
      _mdStats.perChunkKnob = F.perChunkLights;
      _mdStats.allLightsLen = F.allLights ? F.allLights.length : -1;
      if (perChunk) _mdStats.lampFrames++; else _mdStats.plainFrames++;
      if (perChunk) {
      // Reset before the try: its finally reads _run.touched.
      _run.F = F; _run.lastSlot = null; _run.lastLi = null; _run.touched = false;
      try {
        // uLampShadowIdx is a SLOT in the bound set, chosen against the global
        // frame.lights ordering — a per-chunk set reorders lamps, so without a
        // retarget the PCF lands on whatever lamp occupies that slot number in
        // the chunk's set (wrong pools shadowed, the real lamp's pool lost on
        // all chunked geometry — the road included under PER-CHUNK ROAD). The
        // godray pass remaps for the same reason. Resolve the mapped lamp's
        // record in F.allLights ONCE per call by baked position (setFrame
        // copies positions verbatim; flicker scales rgb only), then per chunk
        // find its slot in that chunk's index list.
        // The whole per-chunk table is baked ONCE per (lights, knob) by the
        // shared LampChunks module (build-time work). F.allLights is refilled in
        // place, so resolve() invalidates on the lamp positions/radii it bakes
        // from, not on array identity; this loop only binds each visible chunk's
        // pre-baked list. Resolved first: the shadow-slot lookup keys on it.
        // Restore (below) is in finally so a mid-draw throw cannot leave the
        // chunk slot armed while begin()'s ufI cache still holds the global (#3291).
        const _tbl = LampChunks.resolve(F.allLights, chunks, F.perChunkLights, void 0, F.token);   // once per begin() (#9434)
        const SH = core.shadow;
        let shadowAllIdx = -1;
        // Not in the mirror pass: SH.lampIdx is a slot of the FORWARD list.
        if (SH && SH.lampEnabled && SH.lampArmed && SH.lampIdx >= 0 && F.lights && !core.post.mirror.active() &&
            !(F.tailCount > 0 && SH.lampIdx >= F.tailStart)) {
          const o = SH.lampIdx * 15;
          shadowAllIdx = _shadowAllIdx(F.allLights, _tbl, F.lights[o], F.lights[o + 1], F.lights[o + 2]);
        }
        const R = _run;   // init-scope run state (no per-call closure, #9145 row 3)
        // RUN-MERGE, the per-chunk twin of the plain branch below. This drew
        // once per visible chunk — 128 of the frame's 129 drawElements — and
        // re-uploaded a light set per chunk even when the neighbour's set was
        // identical. MEASURED before writing it (vegas night,
        // full field): of 152.6 chunk draws a frame, 91.2
        // consecutive pairs are contiguous in the index buffer, 114.8 share a
        // light set, and 74.2 are BOTH — so about half the draws, and their
        // uploads, can be one call.
        //
        // A run may only extend while every one of these holds, and each is
        // load-bearing:
        //   visible   — a culled chunk between two visible ones must break the
        //               run or merging would DRAW what the cull removed.
        //   same list — the light set is uploaded once for the run.
        //   same slot — uLampShadowIdx is a slot in that set.
        //   contiguous + same index type — the merged draw is one range.
        R.off = -1; R.count = 0; R.type = 0; R.li = null; R.slot = -1;
        // MULTI-DRAW DOES NOT GROUP BY NEIGHBOUR, IT GROUPS BY LIGHT SET.
        //
        // The first cut kept the run-merge's shape and merely let a group
        // survive a culled gap, so it could still only ever group chunks that
        // were ADJACENT in the array. Bucketing drops that: every visible chunk
        // is filed under its group id and each group is one call, which is
        // exactly the constraint the extension removes and the only reason to
        // carry it. Draw ORDER inside a group is irrelevant — the chunked
        // meshes are opaque and depth-tested, and a group shares one upload.
        //
        // WHAT IT IS WORTH, and it is not much: 24.5 calls a frame become 15.0
        // (_groupIds above has the measurement). Nine and a half draw calls is
        // not a frame time, so this makes multi-draw correct rather than
        // valuable, and nothing here argues for turning the flag on.
        //
        // It does NOT explain gpu-census run 143, where the first cut reported
        // 4,853 ranges in 4,709 calls — 1.03 a call, against the 4.4 the same
        // counters give that scheme locally. That gap is unexplained: the
        // census leg ran macos-latest at resMode=high and counts every
        // drawChunked call, env-probe faces included, and a probe face that
        // sees one chunk contributes a one-range call. Until a census carries
        // these three counters, treat 1.03 as a number about that run and not
        // about this branch.
        //
        // The group table is read on BOTH paths, because it is also the counted
        // oracle: `consecutiveGroups` is how many groups the neighbour scheme
        // makes of these chunks and `setGroups` how many the bucketing makes,
        // both from the SAME frame, so the comparison never depends on two runs
        // on two machines agreeing about a scene.
        const md = _mdOn && !!_mdExt;
        const GI = _groupIds(_tbl);
        GI.epoch = (GI.epoch | 0) + 1;
        if (md) _mdRoom(chunks.length);
        let nUsed = 0, visible = 0, consec = 0, lastVisI = -2, lastVisG = -2;
        for (let i = 0; i < chunks.length; i++) {
          const ch = chunks[i];
          if (!Frustum.aabbInFrustum(_fcPlanes, ch.min, ch.max) ||
              Frustum.radialCulled(ch.min, ch.max, ex, ey, ez, cd, cf) ||
              !_occVisible(mesh, i)) { if (!md) _runFlush(); continue; }
          visible++;
          const g = GI.ids[i];
          if (!(lastVisI === i - 1 && lastVisG === g)) consec++;
          lastVisI = i; lastVisG = g;
          // First sighting of this group THIS frame: stamp it and record the
          // order. Both paths do this, because nUsed is the setGroups count.
          // Under multi-draw the chunk is also filed on the group's chain,
          // appended so it stays in ascending chunk order — which is ascending
          // byteOffset, so neighbours still fold into one RANGE below.
          if (GI.used[g] !== GI.epoch) { GI.used[g] = GI.epoch; GI.head[g] = i; GI.order[nUsed++] = g; }
          else if (md) GI.next[GI.tail[g]] = i;
          if (md) { GI.tail[g] = i; GI.next[i] = -1; continue; }
          const li = _tbl.lists[i];
          let slot = -1;
          if (shadowAllIdx >= 0) {
            for (let j = 0; j < li.length; j++) if (li[j] === shadowAllIdx) { slot = j; break; }
          }
          const stride = ch.indexType === gl.UNSIGNED_INT ? 4 : 2;
          if (R.off >= 0 && R.type === ch.indexType && R.slot === slot &&
              _sameList(R.li, li) && R.off + R.count * stride === ch.byteOffset) {
            R.count += ch.count;
            continue;
          }
          _runFlush();
          R.off = ch.byteOffset; R.count = ch.count; R.type = ch.indexType;
          R.li = li; R.slot = slot;
        }
        _mdStats.perChunkDraws += visible;
        _mdStats.consecutiveGroups += consec;
        if (md) {
          // One multiDrawElementsWEBGL per group, and the index type is
          // mesh-wide (createChunkedMesh stamps the same value on every chunk),
          // so it never varies inside one.
          const stride = mesh.indexType === gl.UNSIGNED_INT ? 4 : 2;
          for (let u = 0; u < nUsed; u++) {
            const g = GI.order[u], first = GI.head[g], li = _tbl.lists[first];
            let slot = -1;
            if (shadowAllIdx >= 0) {
              for (let j = 0; j < li.length; j++) if (li[j] === shadowAllIdx) { slot = j; break; }
            }
            if (!_sameList(R.lastLi, li)) {
              R.touched = true;
              core.uploadLightSet(F.allLights, li, li.length,
                                  F.lights, F.tailStart, F.tailCount);
              R.lastLi = li;
            }
            if (slot !== R.lastSlot) { R.touched = true; core.setLampShadowSlot(slot); R.lastSlot = slot; }
            let n = 0;
            for (let i = first; i >= 0; i = GI.next[i]) {
              const ch = chunks[i];
              if (n && _mdOffsets[n - 1] + _mdCounts[n - 1] * stride === ch.byteOffset) _mdCounts[n - 1] += ch.count;
              else { _mdCounts[n] = ch.count; _mdOffsets[n] = ch.byteOffset; n++; }
            }
            _mdExt.multiDrawElementsWEBGL(gl.TRIANGLES, _mdCounts, 0, mesh.indexType, _mdOffsets, 0, n);
            _mdStats.multiCalls++; _mdStats.rangesSubmitted += n; _mdStats.drawElementsAvoided += n - 1;
          }
          _mdStats.setGroups += nUsed;
        } else {
          _runFlush();
          _mdStats.setGroups += nUsed;
        }
      } finally {
        // Restore the global set and slot even when a per-chunk upload throws.
        // Nested finally: the slot restore must run if the light-set restore
        // itself throws (same class of cache/GL mismatch #3291 describes).
        if (_run.touched) try {
          core.uploadLightSet(F.lights, null, F.lights ? (F.lights.length / 15) | 0 : 0);
        } finally {
          // Safe when the lamp map is disarmed: uLampShadowOn gates the branch.
          core.setLampShadowSlot(core.shadow ? core.shadow.lampIdx : -1);
        }
        _run.F = null; _run.li = null; _run.lastLi = null;   // drop the frame refs
      }
      } else if (_mdOn && _mdExt) {
        // Contiguous chunks still merge into one RANGE — a shorter list is
        // still less for the driver to walk — but a break no longer costs a
        // call, it costs an entry.
        const stride = mesh.indexType === gl.UNSIGNED_INT ? 4 : 2;
        _mdRoom(chunks.length);
        let n = 0, plain = 0;
        for (let i = 0; i < chunks.length; i++) {
          const ch = chunks[i];
          if (!(Frustum.aabbInFrustum(_fcPlanes, ch.min, ch.max) &&
                !Frustum.radialCulled(ch.min, ch.max, ex, ey, ez, cd, cf) &&
                _occVisible(mesh, i))) { plain = 0; continue; }
          if (plain && _mdOffsets[n - 1] + _mdCounts[n - 1] * stride === ch.byteOffset) _mdCounts[n - 1] += ch.count;
          else { _mdCounts[n] = ch.count; _mdOffsets[n] = ch.byteOffset; n++; }
          plain = 1;
        }
        if (n) {
          _mdExt.multiDrawElementsWEBGL(gl.TRIANGLES, _mdCounts, 0, mesh.indexType, _mdOffsets, 0, n);
          _mdStats.multiCalls++; _mdStats.rangesSubmitted += n; _mdStats.drawElementsAvoided += n - 1;
        }
      } else {
        let runOff = -1, runCount = 0;
        for (let i = 0; i < chunks.length; i++) {
          const ch = chunks[i];
          const vis = Frustum.aabbInFrustum(_fcPlanes, ch.min, ch.max) &&
                      !Frustum.radialCulled(ch.min, ch.max, ex, ey, ez, cd, cf) &&
                      _occVisible(mesh, i);
          if (vis) {
            if (runOff < 0) { runOff = ch.byteOffset; runCount = ch.count; }
            else runCount += ch.count;
          } else if (runOff >= 0) {
            gl.drawElements(gl.TRIANGLES, runCount, mesh.indexType, runOff);
            runOff = -1; runCount = 0;
          }
        }
        if (runOff >= 0) gl.drawElements(gl.TRIANGLES, runCount, mesh.indexType, runOff);
      }
    }

    // reach = [x, y, z, r] (the lamp pass, shadow-pass.js _flReach; hunt 2 G5 =
    // TLX C3): also drop chunks whose AABB lies farther than r from the lamp —
    // a caster beyond the lamp radius occludes only receivers it does not light.
    function castShadowChunked(mesh, model, reach) {
      const SH = core.shadow;
      if ((core.ctxGone && core.ctxGone()) || !SH.depthPassOn || !mesh) return;
      bindVAO(mesh.vao);
      gl.uniformMatrix4fv(SH.depthU.uModel, false, model);
      if (!mesh.chunks) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib); gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0); return; }
      Frustum.extractPlanes(SH.castCullVP || SH.lightVP, _fcPlanes);
      const chunks = mesh.chunks;
      const rr = reach && reach[3] > 0 ? reach[3] * reach[3] : -1;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib);
      let runOff = -1, runCount = 0;
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        if (Frustum.aabbInFrustum(_fcPlanes, ch.min, ch.max) &&
            (rr < 0 || Frustum.aabbDist2(ch.min, ch.max, reach[0], reach[1], reach[2]) <= rr)) {
          if (runOff < 0) { runOff = ch.byteOffset; runCount = ch.count; }
          else runCount += ch.count;
        } else if (runOff >= 0) {
          gl.drawElements(gl.TRIANGLES, runCount, mesh.indexType, runOff);
          runOff = -1; runCount = 0;
        }
      }
      if (runOff >= 0) gl.drawElements(gl.TRIANGLES, runCount, mesh.indexType, runOff);
    }

    // THE QUERY PASS. Called once a frame, after the opaque geometry and before
    // post consumes the scene buffer, so the depth it tests against is the
    // finished opaque depth of THIS frame. Two halves, in this order:
    //
    //   1. Harvest. Read any query whose result has landed — never one that has
    //      not, because getQueryParameter on a pending query is the stall this
    //      whole design exists to avoid. A result of false means the proxy box
    //      did not put a single sample through the depth test, so the chunk is
    //      behind something solid and is skipped NEXT frame.
    //   2. Re-test every frustum-candidate, hidden ones included. A hidden
    //      chunk must keep being asked or it can never come back, and coming
    //      back late is a hole in the world that heals — the worst kind of bug
    //      to find later.
    //
    // The pass costs one twelve-triangle draw per candidate with no colour and
    // no depth write. That IS more draw calls than it removes (vegas: ~152
    // proxy draws to skip ~129 real ones), which would be a bad trade on a
    // draw-call-bound frame and is a good one here: the census measured the
    // frame invariant to pixel count, so it is VERTICES that bind, and 152
    // boxes are 1,216 vertices against the ~58 % of a quarter-million prop
    // vertices they remove.
    function occlusionPass() {
      if (!_occOn || (core.ctxGone && core.ctxGone()) || !_occInit()) { _occDrawn.length = 0; return; }
      const meshes = _occDrawn;
      if (!meshes.length) return;
      _occFrame++;
      _occStats.passes++;
      let tested = 0, culled = 0, queries = 0;
      Frustum.extractPlanes(F.viewProj, _fcPlanes);
      const eye = F.eye, cd = F.cullDist, cf = F.cullFog;
      const ex = eye ? eye[0] : 0, ey = eye ? eye[1] : 0, ez = eye ? eye[2] : 0;
      // GLX's tracked state, not gl.getParameter: each uncached read is a
      // synchronous GPU-process round trip (#9038; gpu-timer.js has the same note).
      const prevProg = core.activeProg();
      const prevCull = core.cullOn();
      // Blend and depth write go back to what the caller had, not to a guessed default (#11343).
      const prevBlend = core.blendOn ? core.blendOn() : false;
      const prevDepthWrite = core.depthWriteOn ? core.depthWriteOn() : true;
      setPolyOffset(null);   // a shadow/mark run leaves ROAD_BIAS on (useProg lifts it; this bypasses useProg)
      gl.useProgram(_occProg);
      gl.uniformMatrix4fv(_occU.vp, false, F.viewProj);
      bindVAO(_occVao);
      gl.colorMask(false, false, false, false);
      setDepthMask(false);
      setBlend(false);
      gl.depthFunc(gl.LEQUAL);
      setCull(false);   // inward proxy faces must still conservatively cover the bounds
      try {
        for (const mesh of meshes) {
          const st = _occStateOf(mesh);
          if (!st) continue;
          const chunks = mesh.chunks;
          for (let i = 0; i < chunks.length; i++) {
            const ch = chunks[i];
            // 1. Harvest whatever landed, whether or not this chunk is a
            //    candidate now — a result thrown away is a query wasted.
            const q = st.q[i];
            if (q && st.sent[i]) {
              if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                st.flag[i] = gl.getQueryParameter(q, gl.QUERY_RESULT) ? 1 : 0;
                st.sent[i] = 0;
                const lag = _occFrame - st.at[i];
                if (lag > _occStats.lagMax) _occStats.lagMax = lag;
                _lagSum += lag; _lagN++;
              }
            }
            const cand = Frustum.aabbInFrustum(_fcPlanes, ch.min, ch.max) &&
                         !Frustum.radialCulled(ch.min, ch.max, ex, ey, ez, cd, cf);
            if (!cand) { st.flag[i] = 1; continue; }   // out of frustum: not our business, and never left hidden
            // A clipped or enclosing proxy cannot establish occlusion safely.
            const mn = ch.min, mx = ch.max, near = _fcPlanes[4];
            const inside = eye && ex >= mn[0] && ex <= mx[0] && ey >= mn[1] && ey <= mx[1] && ez >= mn[2] && ez <= mx[2];
            const nearMin = near[3] + near[0] * (near[0] >= 0 ? mn[0] : mx[0])
              + near[1] * (near[1] >= 0 ? mn[1] : mx[1]) + near[2] * (near[2] >= 0 ? mn[2] : mx[2]);
            if (inside || nearMin <= 0) { st.flag[i] = 1; continue; }
            tested++;
            if (st.flag[i] === 0) culled++;
            if (st.sent[i]) continue;                  // one query in flight per chunk
            if (!st.q[i]) {
              const q = gl.createQuery();
              if (!q) { st.flag[i] = 1; continue; }
              st.q[i] = q;
              _occQueries.add(q);
            }
            gl.uniform3f(_occU.mn, ch.min[0], ch.min[1], ch.min[2]);
            gl.uniform3f(_occU.mx, ch.max[0], ch.max[1], ch.max[2]);
            gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, st.q[i]);
            try { gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0); }
            finally { gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE); }
            st.sent[i] = 1; st.at[i] = _occFrame; queries++;
          }
        }
      } finally {
        // LEQUAL, not LESS — this restores the CONTEXT BASELINE (glx.js sets
        // LEQUAL once at init and nothing resets it per frame), and the sky is
        // a fullscreen triangle at depth exactly 1.0 drawn AFTER the opaque
        // pass, against a depth buffer cleared to 1.0. Under LESS it fails its
        // own test and the sky goes black for every frame after the first
        // occlusion pass. Only reachable with apex26.occlusionCull=1, which
        // ships OFF — which is why nothing caught it.
        setCull(prevCull);
        gl.depthFunc(gl.LEQUAL);
        gl.colorMask(true, true, true, true);
        setDepthMask(prevDepthWrite);
        setBlend(prevBlend);
        if (prevProg) gl.useProgram(prevProg);
        _occDrawn.length = 0;
      }
      _occStats.tested = tested; _occStats.culled = culled; _occStats.queries = queries;
      _occStats.lagAvg = _lagN ? +(_lagSum / _lagN).toFixed(2) : 0;
      _occStats.on = true;
    }
    // EITHER direction of the toggle drops the state, and both directions need
    // it. Off is covered twice over — _occVisible already short-circuits on
    // _occOn — but ON is the one that would bite: stale flags from a previous
    // enable would apply before a single query had re-tested them, so a chunk
    // hidden a minute ago would be hidden again for a frame in a scene that has
    // moved. The pass heals that within a frame or two, and a frame or two is
    // exactly how long a hole in the world is visible. A fresh WeakMap starts
    // every chunk visible by construction, which is the whole contract.
    function occlusionCull(on) {
      const want = !!on;
      if (want !== _occOn) {
        _occOn = want;
        _occDrawn.length = 0;
        _occReset();
        _lagSum = 0; _lagN = 0; _occStats.lagMax = 0; _occStats.lagAvg = 0;
        if (!want) { _occStats.on = false; _occStats.tested = _occStats.culled = _occStats.queries = 0; }
        Log.info("gfx", "GLX occlusion cull " + (want ? "ON" : "off"));
      }
      if (want) _occInit();
      return { on: _occOn, supported: _occStats.supported };
    }
    function occlusionStats() { return Object.assign({}, _occStats, { on: _occOn }); }

    function freeChunkedMesh(mesh) {
      if (!mesh) return;
      _occReleaseMesh(mesh);
      if (core.ctxGone && core.ctxGone()) return;
      core.unbindVAOIf(mesh.vao);
      if (mesh.ib) gl.deleteBuffer(mesh.ib);
      if (mesh.vbo) gl.deleteBuffer(mesh.vbo);
      if (mesh.vao) gl.deleteVertexArray(mesh.vao);
    }

    Log.info("gfx", "GLX chunked init");
    // makeFrustumPlanes: allocates a fresh plane set from a column-major
    // view-proj (Frustum.makeFrustumPlanes). The draw path above uses the
    // module-static _fcPlanes scratch and must keep doing so (it runs per
    // frame); this export is for occasional callers — the agent world view
    // asking "which scenery chunks are actually on screen" — where one
    // allocation is free and sharing the scratch with an in-flight draw would
    // be a bug. Optional `out` (array of 6 Float32Array(4)) reuses a caller
    // pool — the race prop-batch path must never call the allocating form
    // every frame.
    return { createChunkedMesh, drawChunked, castShadowChunked, freeChunkedMesh,
             occlusionPass, occlusionCull, occlusionStats, multiDraw, multiDrawStats,
             makeFrustumPlanes: Frustum.makeFrustumPlanes,
             aabbInFrustum: Frustum.aabbInFrustum, aabbDist2: Frustum.aabbDist2 };
  }

  return { init };
})();
Object.freeze(GLXChunked);
