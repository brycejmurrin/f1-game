"use strict";
/* tlx-warmprobe.js — TLX's warm-probe helpers, carved out of tlx.js (#9718 m3, #7151): compileWarmProbe (a cached
 * probe mesh per geometry, material and winding sign, compiled off-screen; its geometry and material own it),
 * lineIndex (the driving line's full-capacity (i, i+1, i+2) index, shared by the race and the fx warm) and _layoutKey
 * (the vertex-layout half of three r187's getGeometryCacheKey, warmLateLit's dedupe key). The warm passes that call
 * them stay in tlx.js. create({ THREE, renderer, camera, scene }) — renderer is a getter (TLX.create assigns it after
 * this exists). The helper text is the tlx.js text, unchanged: the tests that slice it (tlx-fx-warm, tlx-rig-warm,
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
    async function compileWarmProbe(geo, mat, sx = 1) {
      let mats = _warmProbes.get(geo);
      if (!mats) _warmProbes.set(geo, mats = new Map());
      let p = mats.get(mat);
      if (!p) {
        p = { meshes: new Map(), pending: 0, dead: false };
        p.release = () => {
          if (!p.dead) {
            p.dead = true; mats.delete(mat);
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
      try { await renderer.compileAsync(m, camera, scene); }
      finally { if (!--p.pending && p.dead) p.release(); }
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
    function boundedWarmProbe(geo, mat, sx = 1) {
      const compile = compileWarmProbe(geo, mat, sx);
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
    return { compileWarmProbe: boundedWarmProbe, lineIndex, _layoutKey };
  }
  return { create };
})();
Object.freeze(TLXWarmProbe);
