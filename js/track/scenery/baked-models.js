/* Apex 26 — SceneryBakedModels: the baked-models block of TrackBuildProps buildSteps — bakedModel (one pack
   model stamped at a trackside anchor, road-guarded) and flushModels (the recorded placements become instanced
   batches or soup copies once every call is in). create(ctx) closes over one build's frame, buffers and guards;
   the pending-placement map is per build and lives here. Carved out of build-props.js (#9573 m1, #7151 C14).
   LAZY_TRACK_BUILD and TRACK_VM, before build-props.js. */
const SceneryBakedModels = (function () {
  "use strict";
  const __M = Math;
  // A pack model placed N times is N copies of its triangles in the soup;
  // when the backend draws instanced batches (G.createInstancedBatch — the
  // graph's primitive models already go that way) the placements become one
  // compacted geometry + N transforms instead. Off in the VM harnesses (no
  // batch API), so every sweep still measures the copies; `apex26.modelInst=0`
  // is the escape hatch. A key is batched only when it SAVES vertices: two
  // placements of a 28-triangle barrier are cheaper copied than as a batch
  // with its own draw, shadow caster and (TLX) ~64 KB padded instance block.
  const MODEL_INST_MIN_SAVED = 1024;

  // A baked mesh's axis-aligned extent in its own space, cached per mesh:
  // Assets hands back the same object for every stamp of an id, and the pack
  // is 36 models, so this runs a few dozen times per build at most. The cache
  // is a module WeakMap, never a field on the mesh Assets shares across builds
  // and circuits (#11579 m3; region.js keeps its bounds the same way).
  const meshBoxes = new WeakMap();
  function meshBox(mesh) {
    const hit = meshBoxes.get(mesh);
    if (hit) return hit;
    const p = mesh.pos;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i] < x0) x0 = p[i];         if (p[i] > x1) x1 = p[i];
      if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
      if (p[i + 2] < z0) z0 = p[i + 2]; if (p[i + 2] > z1) z1 = p[i + 2];
    }
    const box = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, cz: (z0 + z1) / 2,
                  w: x1 - x0, h: y1 - y0, d: z1 - z0 };
    meshBoxes.set(mesh, box);
    return box;
  }

  function create(ctx) {
    const { out, track, region, G, graph, anchor, rejBox, addMesh, lightBoxes, onCull } = ctx;
    const MAT = TrackGeom.MAT;
    const INST_MODELS = (() => {
      if (region || !(G && G.createInstancedBatch)) return false;
      try { if (localStorage.getItem("apex26.modelInst") === "0") return false; } catch (_) { /* no storage */ }
      return true;
    })();
    const _pendingModels = new Map();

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
      if (rejBox(wc, wsz)) { onCull(); return false; }
      // RECORD the placement (track.modelInstances, written either way); with
      // instancing on, copy-vs-batch is decided once every call is in
      // (flushModels). The guard above already ran, so a rejected stamp still
      // degrades to nothing, never to a raw copy.
      // The material is resolved NOW, as addMesh would at call time: an explicit
      // o.mat wins, else (for a mesh with no per-vertex mat) the stamp-time
      // out._mat. flushModels replays after the caller reset _mat, so without
      // this a pine stamped under MAT.FOLIAGE flushed untextured (#9486).
      const mat = o.mat != null ? o.mat : (!mesh.mat && out._mat) ? out._mat : null;
      const key = mat != null ? id + "|m" + mat : id;
      let rec = _pendingModels.get(key);
      if (!rec) _pendingModels.set(key, (rec = { id, mesh, mat, xf: [], tint: [], anyTint: false }));
      const y = a.c[1] + (o.lift || 0), tn = o.tint || null;
      rec.xf.push(a.c[0], y, a.c[2], yaw, sc);
      rec.tint.push(tn ? tn[0] : 1, tn ? tn[1] : 1, tn ? tn[2] : 1);
      if (tn) rec.anyTint = true;
      // treesHi uses a baked silhouette instead of procedural crown primitives.
      // Gate on o.mat when given, else the register (a mesh with its own mat keeps the register's verdict; #10719 R8).
      if (!region && Math.floor(((o.mat != null ? o.mat : out._mat) || 0) + 0.5) === MAT.FOLIAGE)
        TrackModels.lightMesh(lightBoxes, mesh, { x: a.c[0], y, z: a.c[2], rotY: yaw, scale: sc });
      if (INST_MODELS) return true;
      return addMesh(out, mesh, { x: a.c[0], y, z: a.c[2], rotY: yaw, scale: sc, tint: tn, mat });
    }

    function flushModels() {
      const rec = {};
      for (const [key, m] of _pendingModels) {
        const n = m.xf.length / 5;
        // Count referenced verts first. meshModel compacts a copy only for keys
        // that clear the saving test; the rest stay soup copies (#7686 m1).
        const census = region ? { verts: m.mesh.pos.length / 3, tris: m.mesh.idx.length / 3 } : graph.meshCensus(m.mesh);
        const inst = INST_MODELS && n >= 2 && (n - 1) * census.verts >= MODEL_INST_MIN_SAVED;
        const g = inst ? graph.meshModel(key, m.mesh, m.mat) : census;
        // THE LOD TWIN (#9565 m2): an instanced pine_lod0 at detail >= 1 gets pine_lod1 at the same placements; the
        // backend bands the pair (LodSelect tree kind, opts.lod.twin/coarse from TrackDetail's inst). Detail 0: none.
        const lo = inst && m.id === "pine_lod0" && track._detail >= 1 && Assets.modelSync("pine_lod1"), k1 = lo && key.replace("pine_lod0", "pine_lod1");
        if (lo) graph.meshModel(k1, lo, m.mat);
        for (let i = 0; INST_MODELS && i < n; i++) {   // off: the copies were emitted at call time
          const b = i * 5, t = m.anyTint ? [m.tint[i * 3], m.tint[i * 3 + 1], m.tint[i * 3 + 2]] : null;
          if (lo) graph.meshPlace(k1, m.xf[b], m.xf[b + 1], m.xf[b + 2], m.xf[b + 3], m.xf[b + 4], t);
          if (inst) graph.meshPlace(key, m.xf[b], m.xf[b + 1], m.xf[b + 2], m.xf[b + 3], m.xf[b + 4], t);
          else addMesh(out, m.mesh, { x: m.xf[b], y: m.xf[b + 1], z: m.xf[b + 2], rotY: m.xf[b + 3], scale: m.xf[b + 4], tint: t, mat: m.mat });
        }
        rec[key] = { id: m.id, mat: m.mat, verts: g.verts, tris: g.tris, n, inst,
                     xf: Float32Array.from(m.xf), tint: m.anyTint ? Float32Array.from(m.tint) : null };
      }
      track.modelInstances = rec;
      _pendingModels.clear();
    }

    return { bakedModel, flushModels };
  }

  return { create, meshBox, MODEL_INST_MIN_SAVED };
})();
Object.freeze(SceneryBakedModels);
