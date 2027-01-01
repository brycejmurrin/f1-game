"use strict";
/* tlx-warmprobe.js — TLX's warm-probe helpers, carved out of tlx.js (#9718 m3, #7151): compileWarmProbe (a cached
 * probe mesh per geometry, material and winding sign, compiled off-screen; its geometry and material own it),
 * lineIndex (the driving line's full-capacity (i, i+1, i+2) index, shared by the race and the fx warm) and _layoutKey
 * (the vertex-layout half of three r187's getGeometryCacheKey, warmLateLit's dedupe key). The warm passes that call
 * them stay in tlx.js. drawWarmProbes draws each compiled probe once, and
 * takeDevice gets the boot's one device (#16427). create({ THREE, renderer, camera, scene }) — renderer is a getter
 * (TLX.create assigns it after this exists). The helper text is the tlx.js text, unchanged: the tests that slice it (tlx-fx-warm, tlx-rig-warm,
 * tlx-hunt4, gfx-backend-canary) follow it here. */
const TLXWarmProbe = (function () {
  function create(env) {
    const THREE = env.THREE, camera = env.camera, scene = env.scene, capMs = env.capMs || 8000;
    // The helpers call renderer.compileAsync(m, camera, scene) only; this forwards to the renderer TLX.create holds
    // at call time, standing in for its late-bound `let renderer`.
    const renderer = { compileAsync: (m, c, s) => env.renderer().compileAsync(m, c, s) };
    // Reuse warm-only render objects so their pipelines stay cached, without minting another listener per race.
    // Their geometry/material owns the probes. A release during compile waits until that compiler is done.
    const _warmProbes = new WeakMap();
    // Probes compiled with `draw` since the last drawWarmProbes: iOS Safari up to 27.2 builds the GPU program at the
    // first DRAW (#16427). Skids, glow and mirror glass only: the car's own parts are drawn by primeRace.
    const _undrawn = new Set();
    async function compileWarmProbe(geo, mat, sx = 1, draw = false) {
      let mats = _warmProbes.get(geo);
      if (!mats) _warmProbes.set(geo, mats = new Map());
      let p = mats.get(mat);
      if (!p) {
        p = { meshes: new Map(), pending: 0, dead: false };
        p.release = () => {
          if (!p.dead) {
            p.dead = true; mats.delete(mat);
            for (const m of p.meshes.values()) _undrawn.delete(m);   // now, even when a pending recompile defers the rest
            geo.removeEventListener("dispose", p.release); mat.removeEventListener("dispose", p.release);
          }
          if (p.pending) return;
          for (const m of p.meshes.values()) {
            TLXUtil.dropRenderObject(m);   // no render object yet
            m.geometry = null; m.material = null;
          }
          p.meshes.clear();
        };
        mats.set(mat, p);
        geo.addEventListener("dispose", p.release); mat.addEventListener("dispose", p.release);
      }
      let m = p.meshes.get(sx);
      if (!m) {
        m = new THREE.Mesh(geo, mat); m.frustumCulled = false;
        m.scale.x = sx; m.updateMatrixWorld(true); p.meshes.set(sx, m);
      }
      p.pending++;
      try { await renderer.compileAsync(m, camera, scene); if (draw && !p.dead) _undrawn.add(m); }
      finally { if (!--p.pending && p.dead) p.release(); }
    }
    // One draw per probe compiled since the last call, under a 1x1 scissor of `target` (the live scene target, which
    // present() clears). The caller owns the MRT, as it did for the compile. Layer 31 keeps the world out of the pass; three
    // vertices are enough to build a pipeline. target null: forget them (no draw warm here).
    function drawWarmProbes(target) {
      const list = [..._undrawn];
      _undrawn.clear();
      if (!target || !list.length) return 0;
      const r = env.renderer(), autoClear0 = r.autoClear, mask0 = camera.layers.mask, rt0 = r.getRenderTarget();
      const sc = target.scissor.clone(), st = target.scissorTest, ranges = new Map();
      try {
        r.autoClear = false;   // a clear ignores the scissor (WebGPU loadOp)
        for (const m of list) {
          const g = m.geometry;
          if (!ranges.has(g)) { ranges.set(g, [g.drawRange.start, g.drawRange.count]); g.setDrawRange(0, 3); }
          m.layers.set(31); scene.add(m);
        }
        camera.layers.set(31);
        target.scissor.set(0, 0, 1, 1); target.scissorTest = true;
        r.setRenderTarget(target);
        r.render(scene, camera);
      } catch (e) {
        Log.warn("gfx", "TLX probe draw failed", String(e));   // the rest of the draw warm still runs
        return 0;
      } finally {
        for (const m of list) { scene.remove(m); m.layers.set(0); }   // compileAsync skips a layer the camera does not see
        for (const [g, d] of ranges) g.setDrawRange(d[0], d[1]);
        camera.layers.mask = mask0;
        target.scissor.copy(sc); target.scissorTest = st;
        r.setRenderTarget(rt0); r.autoClear = autoClear0;
      }
      return list.length;
    }
    // The driving line's index is a pure function of position — (i, i+1, i+2) — so it is built ONCE per stream
    // geometry at full capacity and the draw range trims it. A fresh BufferAttribute per re-upload orphaned the
    // old index's GPU buffer (three frees an index only on geo dispose). Shared with the fx warm (A·W50, #3673).
    function lineIndex(slot) {
      const capTris = Math.max(0, slot.cap - 2);
      if (slot.geo.index && slot.geo.index.count >= capTris * 3) return;
      // Keep 0xffff reserved for WebGL2 fixed-index primitive restart.
      const IndexArray = slot.cap <= 65535 ? Uint16Array : Uint32Array;
      const idx = new IndexArray(capTris * 3);
      for (let i = 0; i < capTris; i++) { idx[i * 3] = i; idx[i * 3 + 1] = i + 1; idx[i * 3 + 2] = i + 2; }
      slot.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    // The vertex-layout half of three r187's getGeometryCacheKey: attributes only, no index term (#7510), so a
    // Uint16- and a Uint32-indexed geometry with the same attributes share one warm pipeline, as they do in three.
    function _layoutKey(g) {
      let k = "";
      for (const n of Object.keys(g.attributes).sort()) {
        const a = g.attributes[n];
        k += "|" + n + ":" + (a.array ? a.array.constructor.name : "?") + a.itemSize + (a.normalized ? "n" : "");
      }
      return k;
    }
    // A probe compile is awaited inside warmFxPrograms, so one compileAsync that never settles (a material whose
    // WGSL fails to build) held the whole warm — and warming() — open. The bound returns the warm to its next probe
    // after capMs (env.capMs, default 8 s), resolving false so a caller does not record the probe as warm, and
    // logs the first cap only; the probe's `pending` stays held until the compile
    // itself settles, so a release still waits for the compiler (the note on _warmProbes).
    let capped = 0;
    function boundedWarmProbe(geo, mat, sx = 1, draw = false) {
      const compile = compileWarmProbe(geo, mat, sx, draw);
      compile.catch(() => {});   // a rejection after the cap has no awaiter left; before it, the race rethrows it
      let timer = 0;
      const cap = new Promise((res) => {
        timer = setTimeout(() => {
          if (capped++ === 0) Log.warn("gfx", `warm probe compile still pending after ${capMs} ms (${mat && (mat.name || mat.type)}); warm continues without it`);
          res(false);
        }, capMs);
      });
      return Promise.race([compile.then(() => true), cap]).finally(() => clearTimeout(timer));
    }
    return { compileWarmProbe: boundedWarmProbe, drawWarmProbes, lineIndex, _layoutKey };
  }
  // three r187's GPUFeatureName list: WebGPUBackend.init() enables every one the adapter has (pinned to the vendored
  // bundle by tlx-r187-contracts.test.mjs).
  const THREE_GPU_FEATURES = ["core-features-and-limits", "depth-clip-control", "depth32float-stencil8", "texture-compression-bc",
    "texture-compression-bc-sliced-3d", "texture-compression-etc2", "texture-compression-astc", "texture-compression-astc-sliced-3d",
    "timestamp-query", "indirect-first-instance", "shader-f16", "rg11b10ufloat-renderable", "bgra8unorm-storage", "float32-filterable",
    "float32-blendable", "clip-distances", "dual-source-blending", "subgroups", "texture-formats-tier1", "texture-formats-tier2"];
  // The device three would request, from an adapter already in hand. Null on a refusal, or a device born lost (an expired
  // adapter): requestDevice resolves with one whose `lost` has already settled, so microtask order tells, as in wgx.js.
  async function takeDevice(adapter, limits) {
    try {
      const device = await adapter.requestDevice({
        requiredFeatures: THREE_GPU_FEATURES.filter((f) => adapter.features.has(f)), requiredLimits: limits || {} });
      let lost = false;
      device.lost.then(() => { lost = true; });
      await null; await null;
      return lost ? null : device;
    } catch (e) {
      try { Log.warn("gfx", "[TLX] the boot adapter gave no device; three asks for its own", e); } catch (_) { /* Log optional */ }
      return null;
    }
  }
  return { create, takeDevice };
})();
Object.freeze(TLXWarmProbe);
