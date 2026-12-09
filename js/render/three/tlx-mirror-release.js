"use strict";
/* tlx-mirror-release.js — TLX's static-geometry CPU-mirror release (releaseGeoMirrors), carved out of tlx.js
 * (#9718 m2, #7151). One job: given a drawn geometry, cache its bounds, then NULL every uploaded, static vertex
 * attribute's array and return the bytes freed. tlx.js's two sweeps (sweepGeoMirrors, sweepCarShadowMirrors) decide
 * WHEN; this decides WHAT. create({ THREE, isWebGPU, renderer, ledger }) — renderer is a getter (TLX.create assigns
 * it after this exists), ledger is tlx.js's mirrorLedger() (LP-01 repair). The function body is the tlx.js text,
 * unchanged: the tests that read it by name (tlx-r187-contracts, gfx-backend-canary) follow it here. */
const TLXMirrorRelease = (function () {
  function create(env) {
    const THREE = env.THREE, isWebGPU = env.isWebGPU, _mirrorLedger = env.ledger;
    // The body reads `renderer && renderer.backend` once per call. This stands in for TLX.create's late-bound
    // `let renderer`: backend is read through the getter at call time, undefined until the renderer exists.
    const renderer = { get backend() { const r = env.renderer(); return r && r.backend; } };
    // STATIC-GEOMETRY MIRROR RELEASE
    // The non-chunked half of the lever chunkedSys.releaseMirrors() already
    // pulls. A post-GC heap snapshot says why it is worth pulling: on the
    // iPhone profile in race, JSArrayBufferData is 49.43 MB of TLX's 99.41
    // against GLX's 17.82 of 48.89 — 31.6 MB of the 50.5 MB gap — while
    // every named three object class TOGETHER is +3.75 MB. The node graphs
    // and RenderObjects are not the cost; the CPU mirrors are, exactly as
    // 2m said before 2n mis-attributed them. Evidence: PERF-FINDINGS 2r.
    //
    // Safe for reasons that DO NOT generalise — check them before widening:
    //  - every pooled mesh (acquireMesh) and every InstancedMesh sets
    //    frustumCulled = false, so three never calls computeBoundingSphere()
    //    and so never reads position.array to cull. A geometry that IS
    //    frustum-culled would be culled to nothing by this.
    //  - the array is set to NULL (see drop() below and tlx-chunked.js
    //    releaseMirrors for the A/B); the INDEX is never touched, and .count
    //    is a plain property set once in the BufferAttribute constructor
    //    (`this.count = t.length / e`), so it is untouched.
    //  - only AFTER a completed render: __tlxDrawnBatch is stamped when the
    //    mesh is acquired and must be strictly older than the current batch,
    //    so the upload has happened. Releasing before first draw uploads
    //    nothing and the mesh vanishes.
    //  - instanced, DynamicDrawUsage and StreamDrawUsage attributes are
    //    skipped: those ARE version-bumped (_instUsage puts plain-mesh
    //    instance buffers on Stream), and updateAttribute() would then read
    //    a null array instead of the new data.
    function releaseGeoMirrors(g) {
      if (!g || g.__tlxFreed) return 0;
      // Not on the WebGPU backend: r187 rebuilds a pipeline's vertex-layout key from attribute.array
      // (BYTES_PER_ELEMENT, constructor) for every new RenderObject — an acquireMesh wrapper, a shadow-pool
      // mesh taking this geometry — so a nulled array throws there (tlx-chunked.js releaseMirrors). Kept.
      if (isWebGPU()) { g.__tlxFreed = true; g.__tlxKept = true; return 0; }
      // THE BOUNDS ARE READ FROM THE POSITIONS THIS IS ABOUT TO EMPTY.
      // frustumCulled=false covers the cull, but it is not the only reader:
      // three's render walk does `sortObjects && (geometry.boundingSphere ===
      // null && geometry.computeBoundingSphere())` for EVERY drawn object
      // (vendored r185, WebGPURenderer projectObject), culled or not. Against
      // a zero-length array with a non-zero count that computes a NaN centre
      // and radius, which poisons the sort key and any later reader. Cache
      // the bounds while the data is still here; non-null is what stops
      // three from ever looking again. Refuse to free anything whose bounds
      // will not compute — an unmeasurable geometry is one this cannot make
      // safe.
      try {
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (!g.boundingBox) g.computeBoundingBox();
      } catch (_) { return 0; }
      const _bs = g.boundingSphere;
      if (!_bs || !(_bs.radius >= 0) || !_bs.center
          || !(Math.abs(_bs.center.x) >= 0) || !(Math.abs(_bs.center.y) >= 0)
          || !(Math.abs(_bs.center.z) >= 0)) return 0;
      let freed = 0, kept = 0;
      // three reads attribute.array only while it creates the attribute's GPU
      // buffer (XB.createAttribute: `r.array` when `get(attr).buffer` is still
      // undefined). A depth-only first draw (the car shadow casters) uploads
      // POSITION alone, so freeing every array after it left normal / colour /
      // MAT without a buffer, and the first lit RenderObject of that geometry
      // threw "Cannot read properties of null (reading 'constructor')" in
      // present. Free only what already has its GPU buffer.
      const _be = renderer && renderer.backend;
      const uploaded = (a) => {
        try {
          const d = _be && _be.get(a);
          return !!d && (d.buffer !== undefined || d.bufferGPU !== undefined);
        } catch (_) { return false; }
      };
      const drop = (a) => {
        if (!a || !a.array || !a.array.length) return;
        if (a.isInstancedBufferAttribute || a.usage === THREE.DynamicDrawUsage || a.usage === THREE.StreamDrawUsage) return;
        if (!uploaded(a)) { kept++; return; }
        freed += a.array.byteLength;
        // NULL, not zero-length — see tlx-chunked.js releaseMirrors() for the
        // evidence (a real-hardware A/B, gpu-census 26 vs 27) and for the
        // mechanism I asserted and could NOT substantiate.
        _mirrorLedger.note(a);   // LP-01: the class is kept so a null-mirror throw can be repaired
        a.array = null;
      };
      const atts = g.attributes;
      for (const k in atts) drop(atts[k]);
      // NEVER the index. three's WebGPU backend sizes the index buffer from
      // the array's byte length, so a zero-length array yields a ZERO-BYTE
      // index buffer and every indexed draw fails validation. Measured on
      // real hardware (gpu-census run 26, macos-latest/Metal): "Index range
      // (first: 0, count: 15, format: IndexFormat::Uint32) does not fit in
      // index buffer size (0)", 8 uncaptured GPU errors on the WebGPU leg
      // while the WebGL2 control leg reported 0 — WebGL2 tolerates it and
      // WebGPU does not, which is why a tlxForceGL=1 measurement here looked
      // clean. Vertex attributes are sized from count/itemSize and are fine.
      if (!kept) g.__tlxFreed = true;   // a kept array retries on the next sweep
      return freed;
    }
    return { release: releaseGeoMirrors };
  }
  return { create };
})();
Object.freeze(TLXMirrorRelease);
