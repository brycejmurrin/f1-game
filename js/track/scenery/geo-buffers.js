/* Apex 26 — geometry buffers and the one typed ribbon the build worker and the main thread share.
   The ctx-free toolkit (makeAccum, lightTris, sealGeometry, boundsEscape, validateGeometry
   and their helpers) moved verbatim from scenery/models.js (#7927 m3a, #7668 rows 6 and 19).
   TrackModels keeps that export list and forwards. LAZY_TRACK_BUILD and TRACK_VM, immediately
   before models.js: nothing reads it at eval, and every build awaits ensureScenery first. */
const TrackGeoBuffers = (function () {
  "use strict";

  const __M = Math, __isFinite = Number.isFinite, __isInteger = Number.isInteger;

  const isNumList = (a) => Array.isArray(a) || !!(a && a.BYTES_PER_ELEMENT && typeof a.length === "number");
  const finiteArray = (v, length) =>
    Array.isArray(v) && (!length || v.length === length) && v.every(__isFinite);
  const validSize = (v) => finiteArray(v, 3) && v.every((n) => n > 0);
  const emptyBuffer = () => ({ pos: [], nrm: [], col: [], idx: [], mat: [], _mat: 0, _lightBoxRecords: null });

  // Growable typed accumulators for the props/glass/water fuse (PERF-FINDINGS).
  // Named-arity push — a rest/arguments shim measured slower than Array.push.
  // seal() exposes an exact-length TypedArray so createMesh/toF32 does not
  // upload spare capacity. Stages from emptyBuffer() stay plain arrays.
  function makeAccum(Type, est) {
    let data = new Type(est > 0 ? est : 256);
    let n = 0;
    function grow(need) {
      if (n + need <= data.length) return;
      // x1.25, not x2: doubling left up to 2x spare capacity (vegas held 129.7 MB of buffers for
      // 73.8 MB of data) and the spare rides along with the sealed view. Measured over the fleet
      // (props, 52 circuits): mean capacity/data 1.48 -> 1.14 and 6.8 -> 1.7 grows per build with the estimate below.
      let cap = data.length || 256;
      while (cap < n + need) cap = Math.ceil(cap * 1.25);
      const next = new Type(cap);
      next.set(data.subarray(0, n));
      data = next;
    }
    return {
      get length() { return n; },
      get _data() { return data; },
      // The fixed-arity fast path for the hot emitters (TrackGeom addBox/emit, #13676): no arity chain, and grow()
      // only when the capacity is actually short. Same values, same order as push().
      push3(a, b, c) {
        if (n + 3 > data.length) grow(3);
        data[n] = a; data[n + 1] = b; data[n + 2] = c;
        n += 3;
      },
      push(a, b, c, d, e, f) {
        const add = f !== undefined ? 6 : e !== undefined ? 5 : d !== undefined ? 4
                  : c !== undefined ? 3 : b !== undefined ? 2 : 1;
        if (n + add > data.length) grow(add);
        data[n++] = a;
        if (add > 1) data[n++] = b;
        if (add > 2) data[n++] = c;
        if (add > 3) data[n++] = d;
        if (add > 4) data[n++] = e;
        if (add > 5) data[n++] = f;
      },
      append(source) {
        grow(source.length);
        data.set(source, n);
        n += source.length;
      },
      appendIndices(source, base) {
        grow(source.length);
        for (let i = 0; i < source.length; i++) data[n++] = base + source[i];
      },
      // A view, not a copy: slice() of the fleet's biggest accumulator (vegas,
      // ~150 MB of f64) was ~20 % of the build and doubled the peak for a moment.
      // The spare capacity goes with the geometry once it is uploaded and freed.
      seal() { return n === data.length ? data : data.subarray(0, n); },
    };
  }
  function scratch(verts) {
    const v = verts > 0 ? verts : 8192;
    // Float64 ON PURPOSE (an f32 conversion was tried 2026-08-21 and reverted):
    // graph-parity holds the fused soup and the instanced canonical bake equal
    // to 1e-6 m, and the canonical path accumulates in plain-array f64 — f32
    // here put every circuit ~6e-5 m (f32 epsilon at world scale) off parity.
    // Halving the accumulator footprint needs BOTH paths converted together.
    return {
      pos: makeAccum(Float64Array, v * 3),
      nrm: makeAccum(Float64Array, v * 3),
      col: makeAccum(Float64Array, v * 3),
      mat: makeAccum(Float64Array, v),
      idx: makeAccum(Uint32Array, v * 3),
      _mat: 0, _lightBoxRecords: null,
    };
  }
  // ── visor light occluders (#7388) ─────────────────────────────────────────
  // Records accumulate straight into f32: TrackGeom.lightIndexSteps stored them as f32 anyway, so
  // the boxes are bit-identical, and a plain array of ~4 M doubles (spa) is neither grown nor copied.
  // A class, not a closure: a stage buffer's records may ride a worker post, and structured
  // clone copies own fields (as it copied the old plain array) where it refuses a function.
  const LIGHT_STRIDE = 18;
  class LightRecords {
    constructor(est) { this._data = new Float32Array(LIGHT_STRIDE * (est > 0 ? est : 16)); this.n = 0; }
    get length() { return this.n; }
    _grow(need) {
      let cap = this._data.length;
      while (cap < this.n + need) cap = Math.ceil(cap * 1.5);
      const next = new Float32Array(cap); next.set(this._data.subarray(0, this.n)); this._data = next;
    }
    push(a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17) {
      if (this.n + LIGHT_STRIDE > this._data.length) this._grow(LIGHT_STRIDE);
      const d = this._data, n = this.n;
      d[n] = a0; d[n + 1] = a1; d[n + 2] = a2; d[n + 3] = a3; d[n + 4] = a4; d[n + 5] = a5;
      d[n + 6] = a6; d[n + 7] = a7; d[n + 8] = a8; d[n + 9] = a9; d[n + 10] = a10; d[n + 11] = a11;
      d[n + 12] = a12; d[n + 13] = a13; d[n + 14] = a14; d[n + 15] = a15; d[n + 16] = a16; d[n + 17] = a17;
      this.n = n + LIGHT_STRIDE;
    }
    append(source) {
      const len = source.length, n = this.n;
      if (n + len > this._data.length) this._grow(len);
      if (source._data) this._data.set(source._data.subarray(0, len), n); else for (let i = 0; i < len; i++) this._data[n + i] = source[i];
      this.n = n + len;
    }
  }
  const lightRecords = (est) => new LightRecords(est);
  // Math.min/max for the finite vertices emit() and the model validator admit (+ ty/tz: never -0).
  const min3 = (a, b, c) => (a < b ? (a < c ? a : c) : (b < c ? b : c));
  const max3 = (a, b, c) => (a > b ? (a > c ? a : c) : (b > c ? b : c));
  // One record per triangle idx[from..to): 9 vertex coords, a zero row (a triangle, not an
  // invertible box transform) and the bounds lightIndexSteps bins. No per-triangle array, no spread.
  function lightTris(records, p, idx, from, to, transform) {
    const cs = Math.cos(transform?.rotY || 0), sn = Math.sin(transform?.rotY || 0);
    const scale = transform?.scale ?? 1, tx = transform?.x || 0, ty = transform?.y || 0, tz = transform?.z || 0;
    const w = (n, a) => { const x = p[n] * scale, z = p[n + 2] * scale; return a === 0 ? x * cs + z * sn + tx : -x * sn + z * cs + tz; };
    for (let i = from; i < to; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ax = w(a, 0), ay = p[a + 1] * scale + ty, az = w(a, 2);
      const bx = w(b, 0), by = p[b + 1] * scale + ty, bz = w(b, 2);
      const cx = w(c, 0), cy = p[c + 1] * scale + ty, cz = w(c, 2);
      records.push(ax, ay, az, bx, by, bz, cx, cy, cz, 0, 0, 0,
        min3(ax, bx, cx), min3(ay, by, cy), min3(az, bz, cz), max3(ax, bx, cx), max3(ay, by, cy), max3(az, bz, cz));
    }
  }
  const lightMesh = (records, mesh, transform) => lightTris(records, mesh.pos, mesh.idx, 0, mesh.idx.length, transform);
  // Opaque tree surfaces, not enclosing boxes: a FOLIAGE/WOOD cone, cylinder or frustum is its
  // triangles in TrackGeom's light index. `from`: out.idx.length before the real emitter ran; the
  // triangles it just wrote ARE the primitive, so they are read in place instead of drawn a second
  // time (#7388). Nothing written there (an absorb-only region target, or no `from`) redraws.
  const lightScratch = { pos: [], nrm: [], col: [], idx: [], mat: [] };
  function lightPrimitive(records, out, kind, args, from) {
    const mat = Math.floor((out._mat || 0) + 0.5), G = TrackGeom, M = G.MAT;
    if (out._dryRun || (mat !== M.FOLIAGE && mat !== M.WOOD)) return;
    if (from >= 0 && out.idx && out.idx.length > from) {
      lightTris(records, out.pos._data || out.pos, out.idx._data || out.idx, from, out.idx.length, null);
      return;
    }
    for (const key of ["pos", "nrm", "col", "idx", "mat"]) lightScratch[key].length = 0;
    (kind === "cone" ? G.addCone : kind === "cyl" ? G.addCyl : G.addFrustum)(lightScratch, ...args);
    lightMesh(records, lightScratch);
  }

  function sealGeometry(geo) {
    if (!geo) return geo;
    if (geo.pos && typeof geo.pos.seal === "function") geo.pos = geo.pos.seal();
    if (geo.nrm && typeof geo.nrm.seal === "function") geo.nrm = geo.nrm.seal();
    // col leaves as f32 (-3 to -6 MB per track posted and resident): every
    // backend uploads it as f32, so this rounds exactly as that upload would.
    // Accumulated f64 like the rest: a Float32Array accumulator made the shared
    // push() polymorphic and cost ~50 ms of props:geo on spa/monza (Chromium A/B).
    // mat stays f64: it holds non-integer ids compared with zero tolerance.
    if (geo.col && typeof geo.col.seal === "function") geo.col = new Float32Array(geo.col.seal());
    if (geo.mat && typeof geo.mat.seal === "function") geo.mat = geo.mat.seal();
    if (geo.idx && typeof geo.idx.seal === "function") geo.idx = geo.idx.seal();
    return geo;
  }

  function appendBuffer(target, source, id) {
    // Only published geometry contributes visor blockers; rejected staged models leave no phantom walls.
    if (source._lightBoxRecords) appendAll(target._lightBoxRecords || (target._lightBoxRecords=lightRecords()), source._lightBoxRecords);
    const base = target.pos.length / 3;
    (target.__blocks || (target.__blocks = []))
      .push({ base, from: source, count: source.pos.length / 3, id: id || null });
    appendAll(target.pos, source.pos);
    appendAll(target.nrm, source.nrm);
    appendAll(target.col, source.col);
    if (target.mat && source.mat) appendAll(target.mat, source.mat);
    if (typeof target.idx.appendIndices === "function") target.idx.appendIndices(source.idx, base);
    else for (const i of source.idx) target.idx.push(base + i);
  }

  function appendAll(target, source) {
    if (typeof target.append === "function") { target.append(source); return; }
    for (let i = 0; i < source.length; i++) target.push(source[i]);
  }

  // How far the emitted geometry escapes the box the group DECLARED, per axis,
  // measured in that box's own basis. Null when everything fits.
  //
  // Hand-rolled dot products and an indexed loop for the same reason the
  // occupancy scans below are written that way: this runs over every vertex of
  // every model group on every build, including day<->night rebuilds.
  function boundsEscape(stage, bounds) {
    const c = bounds.center, sz = bounds.size, b = bounds.basis;
    if (!c || !sz) return null;
    const r = b ? b[0] : [1, 0, 0], u = b ? b[1] : [0, 1, 0], f = b ? b[2] : [0, 0, 1];
    const hr = sz[0] / 2, hu = sz[1] / 2, hf = sz[2] / 2;
    const p = stage.pos;
    let or_ = 0, ou = 0, of = 0;
    for (let i = 0; i < p.length; i += 3) {
      const dx = p[i] - c[0], dy = p[i + 1] - c[1], dz = p[i + 2] - c[2];
      const er = __M.abs(dx * r[0] + dy * r[1] + dz * r[2]) - hr;
      const eu = __M.abs(dx * u[0] + dy * u[1] + dz * u[2]) - hu;
      const ef = __M.abs(dx * f[0] + dy * f[1] + dz * f[2]) - hf;
      if (er > or_) or_ = er;
      if (eu > ou) ou = eu;
      if (ef > of) of = ef;
    }
    const TOL = 0.05;
    if (or_ <= TOL && ou <= TOL && of <= TOL) return null;
    return { overRight: +or_.toFixed(2), overUp: +ou.toFixed(2), overFwd: +of.toFixed(2) };
  }

  // Hand-rolled loops rather than Array.prototype.some(fn). These run over the
  // WHOLE props buffer of every built track — up to ~5 M vertices on Vegas, i.e.
  // ~15 M floats each for pos/nrm/col plus ~20 M indices, as plain (not typed)
  // arrays — and they run again on every day↔night rebuild. Through a callback
  // that is tens of millions of non-inlinable calls per track load; inline, the
  // same work is a predictable read-and-compare the JIT keeps in registers.
  // Behaviour is identical, including which reason wins.
  // Hoisted out of the loop below. `Infinity` is a GLOBAL, and under
  // vm.createContext — which tools/track/verify-track.cjs, tools/track/graph-parity.cjs and
  // the VM-based unit suites all use — every bare global read goes through the
  // contextified global's C++ interceptor. At 27 M elements x 2 lookups that is
  // ~54 M interceptor calls: validateGeometry measured 10.4 s of a 13.9 s Vegas
  // build in the VM (75 %), against 13 ms for the identical scan from host
  // scope. Hoisting took Vegas 14.7 s -> 5.7 s and Monza 5.2 s -> 2.7 s.
  //
  // In a browser this is a constant and costs nothing, so it is a dev-loop fix,
  // not a player-facing one — and it is a caution about the comment above:
  // this loop was hand-rolled FOR speed and then measured in the one
  // environment that made the globals expensive, so the callback took the
  // blame for what two property loads were doing. 1/0 === Infinity, so the
  // comparison is unchanged.
  const POSINF = 1 / 0, NEGINF = -1 / 0;

  function emittedBox(stage, bounds) {
    const b = bounds && bounds.basis;
    const r = b ? b[0] : [1, 0, 0], u = b ? b[1] : [0, 1, 0], f = b ? b[2] : [0, 0, 1];
    const p = stage.pos;
    let minR = POSINF, maxR = NEGINF, minU = POSINF, maxU = NEGINF, minF = POSINF, maxF = NEGINF;
    for (let i = 0; i < p.length; i += 3) {
      const pr = p[i] * r[0] + p[i + 1] * r[1] + p[i + 2] * r[2];
      const pu = p[i] * u[0] + p[i + 1] * u[1] + p[i + 2] * u[2];
      const pf = p[i] * f[0] + p[i + 1] * f[1] + p[i + 2] * f[2];
      if (pr < minR) minR = pr; if (pr > maxR) maxR = pr;
      if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
      if (pf < minF) minF = pf; if (pf > maxF) maxF = pf;
    }
    if (!(maxR > minR) || !(maxU > minU) || !(maxF > minF)) return null;
    const midR = (minR + maxR) / 2, midU = (minU + maxU) / 2, midF = (minF + maxF) / 2;
    return {
      center: [
        r[0] * midR + u[0] * midU + f[0] * midF,
        r[1] * midR + u[1] * midU + f[1] * midF,
        r[2] * midR + u[2] * midU + f[2] * midF,
      ],
      size: [maxR - minR, maxU - minU, maxF - minF],
      basis: b || [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    };
  }

  function firstNonFinite(a) {
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (!(v > NEGINF && v < POSINF)) return true;
    }
    return false;
  }

  // A verdict stamped on the geo (`_valid`, set only by detail.js X.xz on glass/water before tracks.js safe() checks
  // them again) is consumed once in place of a second full pass (#13676), and never left on the geo.
  function validateGeometry(geo) {
    const stamped = geo && geo._valid;
    if (stamped) { delete geo._valid; return stamped; }
    if (!geo || !isNumList(geo.pos) || geo.pos.length % 3)
      return { ok: false, reason: "invalid position layout" };
    if (firstNonFinite(geo.pos))
      return { ok: false, reason: "non-finite position" };
    if (geo.nrm && (geo.nrm.length !== geo.pos.length || firstNonFinite(geo.nrm)))
      return { ok: false, reason: "invalid or non-finite normal" };
    if (geo.col && (geo.col.length !== geo.pos.length || firstNonFinite(geo.col)))
      return { ok: false, reason: "invalid or non-finite color" };
    const count = geo.pos.length / 3;
    if (!isNumList(geo.idx)) return { ok: false, reason: "invalid index" };
    const idx = geo.idx;
    // A Uint32Array (the sealed props accumulator) holds only non-negative integers.
    if (idx instanceof Uint32Array) { for (let i = 0; i < idx.length; i++) if (idx[i] >= count) return { ok: false, reason: "invalid index" }; }
    else for (let i = 0; i < idx.length; i++) {
      const v = idx[i];
      if (!__isInteger(v) || v < 0 || v >= count)
        return { ok: false, reason: "invalid index" };
    }
    return { ok: true, vertices: count, indices: geo.idx.length };
  }

  // One ribbon typer (#7668 row 19). The worker calls it with no key list, so
  // pos, nrm, col, uv, mat, trk and idx are typed. dropRibbonCpuIfReady passes
  // ["pos", "idx"]: it has already nulled nrm, col and mat, and it nulls trk,
  // and uv is not a channel that drop frees. A non-array, a non-number
  // attribute, or a non-u32 index stays plain.
  const RIBBON_KEYS = ["pos", "nrm", "col", "uv", "mat", "trk", "idx"];
  const isU32 = (v) => v >= 0 && v <= 4294967295 && v === Math.floor(v);
  function typedRibbon(geo, keys) {
    if (!geo) return;
    for (const k of keys || RIBBON_KEYS) {
      const a = geo[k];
      if (!Array.isArray(a)) continue;
      let ok = true;
      if (k === "idx") { for (let i = 0; i < a.length && ok; i++) ok = isU32(a[i]); }
      else { for (let i = 0; i < a.length && ok; i++) ok = typeof a[i] === "number"; }
      if (ok) geo[k] = k === "idx" ? Uint32Array.from(a) : Float64Array.from(a);
    }
  }

  return {
    scratch, lightRecords, lightMesh, lightPrimitive, sealGeometry, validateGeometry,
    emptyBuffer, finiteArray, validSize, boundsEscape, emittedBox, appendBuffer,
    typedRibbon,
  };
})();
Object.freeze(TrackGeoBuffers);
