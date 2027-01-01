/* Apex 26 — SceneryNature: the nature/landscape band of the buildProps composite-model toolkit — the shared trackside anchor() plus vegetation (pine/tree/palm/con… */
const SceneryNature = (function () {
  "use strict";

  // Opt-in opaque broadleaf silhouettes, in a 12 m canonical frame. Each
  // [x,z,y,radius,lowerRise,capRise] lobe intersects the trunk/other lobes.
  // Heights/tints belong to placements, never to the model cache key.
  const LOBED_CROWNS = [
    [[-0.6, -0.2, 3.8, 2.55, 2.4, 3.0], [0.7, 0.45, 4.3, 2.45, 2.7, 3.4], [-0.05, -0.65, 5.2, 2.05, 3.0, 3.8]],
    [[-0.7, 0.35, 3.5, 2.4, 2.5, 3.2], [0.6, -0.5, 4.8, 2.55, 2.2, 3.2], [0.2, 0.3, 5.4, 1.9, 2.8, 3.8]],
    [[-0.3, -0.7, 4.1, 2.6, 2.3, 3.4], [0.65, 0.2, 3.7, 2.35, 2.9, 3.3], [-0.45, 0.4, 5.8, 1.85, 2.4, 3.8]],
  ];

  // Project every axis onto an orthonormal XZ frame, including leaned trunks
  // and drooping prism up-axes. Cylinders/prisms are base-anchored; boxes are
  // centre-anchored. These rectangles contain every vertex of each primitive.
  function palmFootprint(part) {
    const [r, u, t] = part.b, [w, h, d] = part.size;
    const L = Math.hypot(r[0], r[2]) || 1;
    const rx = [r[0] / L, 0, r[2] / L], tz = [-rx[2], 0, rx[0]];
    const proj = (v, axis) => Math.abs(v[0] * axis[0] + v[2] * axis[2]);
    const c = part.type === "box" ? part.c : TrackGeom.vadd(part.c, u, h / 2);
    const fw = w * proj(r, rx) + h * proj(u, rx) + d * proj(t, rx);
    const fd = w * proj(r, tz) + h * proj(u, tz) + d * proj(t, tz);
    const ey = (w * Math.abs(r[1]) + h * Math.abs(u[1]) + d * Math.abs(t[1])) / 2;
    return { c, w: fw, d: fd, b: [rx, [0, 1, 0], tz], minY: c[1] - ey, maxY: c[1] + ey,
      ex: (fw * Math.abs(rx[0]) + fd * Math.abs(tz[0])) / 2,
      ez: (fw * Math.abs(rx[2]) + fd * Math.abs(tz[2])) / 2 };
  }

  function palmVertices(part) {
    const [r, u, t] = part.b, [w, h, d] = part.size, verts = [];
    for (const z of [-d / 2, d / 2]) {
      for (const x of [-w / 2, w / 2]) for (const y of part.type === "box" ? [-h / 2, h / 2] : [0])
        verts.push(TrackGeom.vadd(TrackGeom.vadd(TrackGeom.vadd(part.c, r, x), u, y), t, z));
      if (part.type === "prism") verts.push(TrackGeom.vadd(TrackGeom.vadd(part.c, u, h), t, z));
    }
    return verts;
  }

  const palmBoundsOverlap = (a, b) => Math.abs(a.c[0] - b.c[0]) <= a.ex + b.ex &&
    Math.abs(a.c[2] - b.c[2]) <= a.ez + b.ez && a.minY <= b.maxY && b.minY <= a.maxY;

  function palmOverlaps(a, b) {
    if (!palmBoundsOverlap(a, b)) return false;
    const dx = a.c[0] - b.c[0], dz = a.c[2] - b.c[2];
    return [a.b[0], a.b[2], b.b[0], b.b[2]].every((axis) => {
      const reach = (f) => (f.w * Math.abs(f.b[0][0] * axis[0] + f.b[0][2] * axis[2]) +
                            f.d * Math.abs(f.b[2][0] * axis[0] + f.b[2][2] * axis[2])) / 2;
      return Math.abs(dx * axis[0] + dz * axis[2]) <= reach(a) + reach(b);
    });
  }

  /** @param {SceneryCtx} ctx */
  function create(ctx) {
    const { out, track, n, ds, hw, px, py, pz, MAT, def,
            clearTreeDist,
            addBox, addCyl, addCone, addFrustum, addPrism,
            emit, rejBox, groundYAt,
            terrainYAt, onTrack, hash, upOf, norm, vadd, bankOffsetAt } = ctx;
    Log.info("scenery", "scenery-nature dress " + (def && def.id));
    // Desktop EXTREME extras (js/track/scenery/detail.js); every flag is false at detail 0.
    const DF = ctx.detailFeatures || {};
    // treesHi's baked LOD0 (assets/pack/models/<species>_lod0): placed 1:1 in the procedural tree's spot, near the
    // road only; beyond TREE_HI_NEAR (and wherever the pack is absent or the guard refuses) the procedural tree
    // stands. Each LOD0 is under its species' procedural mean (docs/notes/TREE-BUDGET-2026-10-19.md: pine 36 <= 45,
    // tree 40 <= 51, palm 80 <= 156 triangles), so near trees get the baked silhouette at no triangle cost.
    let TREE_HI_NEAR = 40;
    try { const n = GfxQuality.LodLadder.nearM; if (n) TREE_HI_NEAR = n[0]; } catch (_) {}
    const bakedTree = (id, k, side, dist, h) => {
      if (!DF.treesHi || dist > TREE_HI_NEAR || !ctx.bakedModel) return false;
      out._mat = MAT.FOLIAGE;   // the model carries its own WOOD/FOLIAGE + sway; this is the soft-prop identity
      const landed = ctx.bakedModel(id, k, side, dist, { height: h, rotY: hash(k * 4.9 + side * 2.3 + dist + 1.1) * 6.2832 });
      out._mat = 0;
      return landed;
    };

    const _guCand = new Array(n);
    const groundUnder = (x, z) => {
      const ty = terrainYAt(x, z);
      if (ty !== null) return ty;
      let best = 0, bestD = Infinity;
      const grid = track._nodeGrid || (typeof TrackMesh !== "undefined" && TrackMesh.nodeGrid(track));
      if (grid && grid.query) {
        let R = 40;
        for (;;) {
          const cnt = grid.query(x, z, R, _guCand, false);
          best = 0; bestD = Infinity;
          for (let a = 0; a < cnt; a++) {
            const i = _guCand[a];
            const d = (x - px[i]) * (x - px[i]) + (z - pz[i]) * (z - pz[i]);
            if (d < bestD) { bestD = d; best = i; }
          }
          if (cnt > 0 && bestD <= R * R) break;
          if (R > 8000) break;
          R *= 2;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const d = (x - px[i]) * (x - px[i]) + (z - pz[i]) * (z - pz[i]);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
      return groundYAt(best, Math.max(0, Math.sqrt(bestD) - hw[best]));
    };

    const anchor = (kRaw, side, dist) => {
      const k = M4.wrapIndex(kRaw, n);
      const r = [track.rx[k], track.ry[k], track.rz[k]];
      const t = [track.tx[k], track.ty[k], track.tz[k]];
      const u = upOf(track, k);
      const o = side * (hw[k] + dist);
      const cx = px[k] + r[0] * o, cz = pz[k] + r[2] * o;
      // Sit on the ACTUAL rendered terrain when available (exact — no float/sink
      // where the ribbon is carved or sags); fall back to the groundYAt estimate
      // for points the terrain mesh doesn't cover (far out / off the ribbon).
      // The returned point is sunk 0.3 m below the sample: it's a SINGLE-point
      // reading, so on any slope a flat-based model placed exactly at it floats
      // on the downhill side. Every anchored model (engine helpers AND raw
      // per-track props) inherits the embed; tops drop by the same 0.3, which
      // is visually negligible on multi-metre props.
      // Inside the road-to-ribbon GAP (the rendered terrain ribbon starts
      // ~2.2 m out; surface.heightAt() is a flat cross-section that knows
      // nothing about the road it borders) the ground is not terrain — it is
      // the ROAD SURFACE, so terrainYAt() must not be consulted here at all:
      // at a hairpin that doubles back on itself (Zandvoort) its XZ lookup
      // happily resolves the OTHER leg's ribbon, a metre higher, and buried
      // the kerb strip.
      //
      // On a BANKED corner the road pivots about its centreline, but
      // groundYAt()/heightAt() carry no banking term, so anything anchored in
      // the gap (kerb strips sit at 1.35 m) fell back to the UNBANKED height
      // while the road edge itself moved +/-2.26 m — a 2 m cliff on the low
      // side, the road climbing over its own kerb on the high side. Apply the
      // same pivot to this fallback so both sides of the seam agree; NOT to
      // the terrainYAt branch below, which already carries it — adding it
      // twice would double the bank.
      const base = dist < 2.2
        ? py[k] + bankOffsetAt(track, k, o)
        : (() => { const ty = terrainYAt(cx, cz);
                   return ty != null ? ty : groundYAt(k, dist, side) + bankOffsetAt(track, k, o); })();
      // `k` is the RESOLVED node — on a shifted/reversed circuit the wrapper
      // remapped the caller's index, so a circuit pairing this anchor with an
      // unwrapped node query (groundYAt) must read the node from here.
      return { c: [cx, base - 0.3, cz], r, u, t, k };
    };
    // ONE TREE PER SPOT. Two trees planted at the same point are the same tree
    // drawn twice: every trunk cylinder and canopy cone is coincident, so the
    // whole crown z-fights with itself and costs double the vertices. Circuits
    // hit this by walking two treelines that overlap, or by an `every()` step
    // landing on a node a hand-placed tree already took (okayama 2026-09-22:
    // 243 coincident primitives after the barrier guard, all of them trees).
    // A RADIUS, not a cell: a 25 cm cell lets two trunks 0.3-0.7 m apart
    // through (mont_tremblant, 2026-09-22: 15 same-facing coplanar trunk/cone
    // pairs from overlapping forest ranks, --why --raw), and no two real
    // trunks stand closer than TREE_GAP. Still far below any deliberate copse
    // spacing.
    const TREE_GAP = 1.0;
    const planted = new Map();   // 1 m cell (cellKey) -> [[x, z], …]
    // Numeric cell keys, as build-props.js cellMap: 9 template strings per tree query cost ~4 VM ms a spa build (#9055).
    const cellKey = (cx, cz) => cx * 100003 + cz;
    const spotOccupied = (x, z, reserve = true) => {
      const cx = Math.floor(x / TREE_GAP), cz = Math.floor(z / TREE_GAP);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = planted.get(cellKey(cx + i, cz + j));
        if (cell) for (const q of cell)
          if (Math.hypot(q[0] - x, q[1] - z) < TREE_GAP) return true;
      }
      if (!reserve) return false;
      const key = cellKey(cx, cz);
      if (!planted.has(key)) planted.set(key, []);
      planted.get(key).push([x, z]);
      return false;
    };
    const spotTaken = (x, z) => spotOccupied(x, z);
    // Placed pines' tier-cone facet planes [nx, ny, nz, d], bucketed on a
    // 10 m grid, for pine()'s coplanar guard.
    const PINE_CELL = 10, pineFacetGrid = new Map();
    const pineFacetsNear = (x, z, reach) => {
      const res = [], cx = Math.floor(x / PINE_CELL), cz = Math.floor(z / PINE_CELL);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = pineFacetGrid.get(cellKey(cx + i, cz + j));
        if (cell) for (const q of cell)
          if (Math.hypot(q.x - x, q.z - z) < q.reach + reach) res.push(q.facets);
      }
      return res;
    };
    // Stored SORTED BY n.x in one flat [nx, ny, nz, d] Float64Array: the coplanar guard only pairs facets
    // with |n_F . n_G| >= 0.999, i.e. unit normals within a chord of sqrt(0.002) ~ 0.0447 of each other
    // (or of the opposite one), so |nx_G -+ nx_F| <= 0.0447 and a binary-searched window of a neighbour's
    // facets holds every candidate. The exact test still decides (A·H15, tests/unit/track-build-load.test.mjs).
    const pineFacetsAdd = (x, z, reach, facets) => {
      const key = cellKey(Math.floor(x / PINE_CELL), Math.floor(z / PINE_CELL));
      if (!pineFacetGrid.has(key)) pineFacetGrid.set(key, []);
      // A NaN facet never clashes (each comparison with it is false) and would break the sort the search needs.
      const sorted = facets.filter((F) => F.every(Number.isFinite)).sort((A, B) => A[0] - B[0]), flat = new Float64Array(sorted.length * 4);
      sorted.forEach((F, i) => flat.set(F, i * 4));
      pineFacetGrid.get(key).push({ x, z, reach, facets: flat });
    };
    // First index i (in facets, stride 4) with nx >= v.
    const facetFrom = (flat, v) => {
      let lo = 0, hi = flat.length >> 2;
      while (lo < hi) { const m = (lo + hi) >> 1; if (flat[m * 4] < v) lo = m + 1; else hi = m; }
      return lo;
    };
    const FACET_NX_WINDOW = 0.045;   // >= the 0.0447 chord, with slack for normalisation rounding
    const pine = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist);
      // CHECK the spot here; RESERVE it (and the coplanar facets) only once the
      // pine has landed (#5699 row 18; scenery audit W21). A pine the guards
      // drop whole (the graph's whole-tree dry run, a pit-rejected trunk) must
      // not hold its TREE_GAP spot, facets or note, or it blocks neighbours
      // that would have stood and leaves a phantom record in the registry.
      if (spotOccupied(a.c[0], a.c[2], false)) return;
      // The CROWN's radius from the pit complex, not the trunk's: crown tiers
      // may overhang the complex (js/track/tracks.js onRoadHit), so a pine a
      // def plants just behind the garages — Monza's poplars at the row —
      // grew through the bay roofs. A tree is one object: if its crown would
      // reach in, none of it stands. (clearTreeDist plants with the same
      // margin; this is the guard for a direct call.)
      if (SceneryGuards.refuseOnRoad(ctx, "pine", a.c[0], a.c[2], 3, () => `pine SUPPRESSED at k=${k} side=${side}: dist=${dist}`, Math.max(0.5, h * 0.225))) {
        return;
      }
      // Noted BEFORE the primitives (note() owns what follows it); taken back
      // with unnote() if nothing lands.
      const pineRec = ctx.note("pine", [a.c[0], a.c[1] + h / 2, a.c[2]], [h * 0.45, h, h * 0.45], { k, side });
      // Both explicit pines and deferred forestEdge calls pass the SAME spot
      // registry above. A missing pack keeps the procedural tree at that site.
      if (def.furniture && def.furniture.bakedPines && ctx.bakedModel) {
        // The model contains only WOOD/FOLIAGE; retain that soft-prop identity
        // for whole-tree audits without overriding its per-vertex sway/materials.
        out._mat = MAT.FOLIAGE;
        const landed = ctx.bakedModel("pine_lod0", k, side, dist, { height: h });
        out._mat = 0;
        if (landed) { spotTaken(a.c[0], a.c[2]); return; }
      }
      if (bakedTree("pine_lod0", k, side, dist, h)) { spotTaken(a.c[0], a.c[2]); return; }
      // per-instance size jitter so a treeline doesn't read as identical clones
      const j = 0.85 + hash(k * 3.7 + side * 1.3 + dist) * 0.3;
      const vr = hash(k * 6.1 + side * 4.4 + dist + 9.3);
      const sparse = opts.sparse != null ? !!opts.sparse : vr > 0.82;   // ~18% thinner 3-tier trees
      const lean = opts.lean != null ? opts.lean
        : (!sparse && vr > 0.55 ? (vr - 0.55) * 2.2 : 0);              // ~27% windswept lean
      const tiers = opts.tiers != null ? Math.max(2, Math.min(6, Math.round(opts.tiers)))
        : (sparse ? 3 : 4);
      const PINE_REF_H = 12;
      const jQ = 0.85 + Math.round((j - 0.85) / 0.15) * 0.15;
      const leanQ = lean <= 0 ? 0 : Math.round(lean / 0.4) * 0.4;
      const s = h / PINE_REF_H;
      const o = [a.c[0] - a.u[0] * 0.5, a.c[1] - a.u[1] * 0.5, a.c[2] - a.u[2] * 0.5];
      // A left-side pine leans away from the track, so its r flips; t flips
      // WITH it (a half-turn about u, not a mirror) so the frame stays one
      // handedness and both sides share one instanced batch (#7385 S5: the
      // mirrored frame cost Monza and Montreal 9 extra batches each). The
      // shapes are symmetric under t -> -t (every ring starts on +r and a
      // 6- or 7-gon is closed under negating its angles; the lean is along
      // r), so this draws the same triangles as the mirror did.
      const r = side < 0 ? [-a.r[0], -a.r[1], -a.r[2]] : a.r;
      const t = side < 0 ? [-a.t[0], -a.t[1], -a.t[2]] : a.t;
      // COPLANAR GUARD. Pines on neighbouring nodes share (nearly) one basis,
      // so two trees' same-aspect tier cones have PARALLEL side facets
      // (|n.y| ~0.57, inside ground-audit's flat check), and in a dense belt
      // some pair lands within 2 cm of one plane by chance (nurburgring
      // forestEdge, 5 spots). Every side facet passes through its cone's
      // apex, so the plane offset is n . apex: sink this tree by the first
      // SEP slot that keeps each of its facets >= MIN_SEP off every parallel
      // facet of an overlapping neighbour. Nothing moves sideways (a yaw
      // fixed it but swung leans and 7-gon corners into other props: +9
      // clip-audit severe spots); a few cm more trunk embed is invisible.
      const facets = [];
      {
        const H = PINE_REF_H, w0 = (sparse ? 2.3 : 2.7) * jQ, dy = H * (sparse ? 0.24 : 0.18) * jQ;
        const W = (m) => [o[0] + s * (r[0] * m[0] + a.u[0] * m[1] + t[0] * m[2]),
                          o[1] + s * (r[1] * m[0] + a.u[1] * m[1] + t[1] * m[2]),
                          o[2] + s * (r[2] * m[0] + a.u[2] * m[1] + t[2] * m[2])];
        let y = H * 0.3 + 0.5;
        for (let i = 0; i < tiers; i++, y += dy) {
          const w = w0 * (1 - i * (sparse ? 0.24 : 0.21)), lx = leanQ ? leanQ * (y / H) * 1.6 : 0;
          const ap = W([lx, y + H * 0.32, 0]);
          for (let f = 0; f < 7; f++) {
            const a0 = f / 7 * 6.2832, a1 = (f + 1) / 7 * 6.2832;
            const p0 = W([lx + Math.cos(a0) * w, y, Math.sin(a0) * w]);
            const p1 = W([lx + Math.cos(a1) * w, y, Math.sin(a1) * w]);
            const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [ap[0] - p0[0], ap[1] - p0[1], ap[2] - p0[2]];
            const n = norm([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
            facets.push([n[0], n[1], n[2], n[0] * ap[0] + n[1] * ap[1] + n[2] * ap[2]]);
          }
        }
      }
      const reach = ((sparse ? 2.3 : 2.7) * jQ + leanQ * 1.6) * s;
      const near = pineFacetsNear(a.c[0], a.c[2], reach);
      let dz = 0;
      if (near.length) {
        // Which facet pairs are parallel does not depend on the sink d, so find them ONCE: re-testing all
        // ~1764 pairs per neighbour on every one of up to 13 sink slots was 3.8 s of an 11 s Spa build ×4
        // (A·H15, tests/unit/track-build-load.test.mjs). Same arithmetic per pair, so the same sinks.
        const par = [];   // flat [F.y, F.d, ±G.d] per parallel pair
        for (const q of near) for (const F of facets) {
          const fx = F[0], fy = F[1], fz = F[2];
          // Two windows of q's nx-sorted facets: around +fx (same-facing) and -fx (opposite-facing). Near
          // fx = 0 they overlap and a pair is listed twice, which changes no answer of clash().
          for (let w = 0; w < 2; w++) {
            const c = w ? -fx : fx;
            for (let i = facetFrom(q, c - FACET_NX_WINDOW) * 4; i < q.length && q[i] <= c + FACET_NX_WINDOW; i += 4) {
              const dot = fx * q[i] + fy * q[i + 1] + fz * q[i + 2];
              if (Math.abs(dot) < 0.999) continue;
              par.push(fy, F[3], dot > 0 ? q[i + 3] : -q[i + 3]);
            }
          }
        }
        const clash = (d) => {
          for (let p = 0; p < par.length; p += 3) if (Math.abs(par[p + 1] - d * par[p] - par[p + 2]) < TrackGeom.MIN_SEP) return true;
          return false;
        };
        for (let i = 0; clash(dz) && i < 12; i++) dz = TrackGeom.SEP_SLOTS[i % 4] + Math.floor(i / 4) * 0.2;
      }
      if (dz) { o[1] -= dz; for (const F of facets) F[3] -= dz * F[1]; }
      const landed = ctx.instance(
        `pine|${sparse ? 1 : 0}|${tiers}|${leanQ}|${jQ}`,
        { o, r, u: a.u, t, s: [s, s, s], col },
        (rec) => {
          const H = PINE_REF_H;
          rec.mat(MAT.WOOD);
          rec.cyl([0, 0, 0], 0.35 + H * 0.02, H * 0.4 + 0.5, [0.30, 0.22, 0.13], 6);
          rec.mat(MAT.FOLIAGE, [H * 0.32, H * 1.15]);   // wind-sway weight: 0 at the lowest tier, 1 at the tip
          let y = H * 0.3 + 0.5;
          for (let i = 0; i < tiers; i++) {
            const w = (sparse ? 2.3 : 2.7) * jQ * (1 - i * (sparse ? 0.24 : 0.21));
            rec.cone([leanQ ? leanQ * (y / H) * 1.6 : 0, y, 0],
                     w, H * 0.32, TrackGraph.NODE_COLOR, 7);
            y += H * (sparse ? 0.24 : 0.18) * jQ;
          }
        },
        { kind: "pine", k, side, h });
      out._mat = 0;
      if (!landed) { if (ctx.unnote) ctx.unnote(pineRec); return; }
      pineFacetsAdd(a.c[0], a.c[2], reach, facets);
      spotTaken(a.c[0], a.c[2]);
    };
    // WIND SWAY: FOLIAGE emitted while out._matAt is set carries a per-vertex
    // weight in its material fraction (TrackGeom.swayMatAt): 0 at height y0 along
    // `up` from `base` (the crown's foot — it stays on the trunk), 1 at y1 (the
    // tip). The lit vertex shaders bend the crown downwind by it. Cleared with
    // swayOff() before each emitter returns: the props record is posted whole
    // from the build worker and a function on it would not clone.
    // The same span is the CROWN: swayOff() rounds the normals emitted since
    // swayOn() toward the crown axis (TrackGeom.roundNormals), so the cone
    // stacks light as soft volumes instead of faceted lanterns.
    let _crownV0 = -1, _crownBase = null, _crownUp = null;
    const swayOn = (base, up, y0, y1) => {
      out._matAt = TrackGeom.swayMatAt(MAT.FOLIAGE, base, up, y0, y1);
      _crownV0 = out.pos.length / 3; _crownBase = base; _crownUp = up;
    };
    const swayOff = () => {
      out._matAt = null;
      if (_crownV0 >= 0) TrackGeom.roundNormals(out, _crownV0, _crownBase, _crownUp);
      _crownV0 = -1; _crownBase = null; _crownUp = null;
    };
    // A refused footing: nothing of the tree ships, so take its record back
    // (tree()'s refuseTree, H26b) and leave the registers clean.
    const refuseNote = (rec) => { out._mat = 0; if (ctx.unnote) ctx.unnote(rec); };
    // Authored woodland may interlock. Relocations claim complete tree parts
    // so a later row cannot move its matching facet planes into that tree.
    // Numeric cell key (as cellKey above, #9055): a string key cost ~3x per Map.get.
    const TREE_CELL = 24, placedTrees = new Map(), treeKey = (x, z) => x * 100003 + z;
    const _treeOcc = new Set();   // treeOccupied's visited-site scratch, one per create() (#12423 E3)
    const treeOccupied = (f, relocated) => {
      _treeOcc.clear();
      for (let x = Math.floor((f.c[0] - f.ex) / TREE_CELL); x <= Math.floor((f.c[0] + f.ex) / TREE_CELL); x++)
        for (let z = Math.floor((f.c[2] - f.ez) / TREE_CELL); z <= Math.floor((f.c[2] + f.ez) / TREE_CELL); z++)
          for (const site of placedTrees.get(treeKey(x, z)) || []) {
            if (_treeOcc.has(site) || (!relocated && !site.relocated)) continue;
            _treeOcc.add(site);
            if (palmBoundsOverlap(f, site) && site.parts.some((p) => palmOverlaps(f, p))) return true;
          }
      return false;
    };
    const lobedTree = (k, side, dist, h, col, opts, vr) => {
      const variant = opts.variant === undefined ? Math.floor(vr * 3) : opts.variant;
      if (!Number.isFinite(h) || h <= 0 || !Number.isInteger(variant) || variant < 0 || variant > 2 ||
          (opts.spread !== undefined && opts.spread !== 1) ||
          !Array.isArray(col) || col.length !== 3 || !col.every(Number.isFinite)) return false;
      const s = h / 12, lobes = LOBED_CROWNS[variant], initialDist = dist;
      // The tilted part envelopes of the tree anchored at `d`, or null when
      // they are not clear there: a complete tree or nothing, crown terrain
      // tested on all four rim corners, and the trunk's TREE_GAP spot free.
      const fitAt = (d, relocated) => {
        const a = anchor(k, side, d), b = [a.r, a.u, a.t], o = vadd(a.c, a.u, -0.5);
        const at = (x, y, z) => vadd(vadd(vadd(o, a.r, x * s), a.u, y * s), a.t, z * s);
        const parts = [{ type: "cyl", c: o, size: [0.8 * s, 6.7 * s, 0.8 * s], b }];
        for (const [x, z, y, radius, lower, cap] of lobes) {
          parts.push({ type: "frustum", c: at(x, y, z), size: [radius * 2 * s, lower * s, radius * 2 * s], b });
          parts.push({ type: "cone", c: at(x, y + lower, z), size: [radius * 2 * s, cap * s, radius * 2 * s], b });
        }
        const footprints = parts.map(palmFootprint);
        const clear = footprints.every((f, i) => {
          if (rejBox(f.c, [f.w, f.maxY - f.minY, f.d], f.b) ||
              ctx.massBlocked(f.c, f.w, f.d, f.b, 1) || treeOccupied(f, relocated) ||
              !ctx.barrierClear(f.c[0], f.c[2], Math.hypot(f.w, f.d) / 2)) return false;
          if (!i) return true;
          const p = parts[i], half = p.size[0] / 2;
          for (const [x, z] of [[0, 0], [-half, -half], [-half, half], [half, -half], [half, half]]) {
            const q = vadd(vadd(p.c, a.r, x), a.t, z), ground = terrainYAt(q[0], q[2]);
            if (ground != null && ground > q[1] + 0.02) return false;
          }
          return true;
        });
        return clear && !spotOccupied(a.c[0], a.c[2], false) ? { a, o, footprints } : null;
      };
      // An occupied or obstructed spot steps outward as tree()'s round crowns
      // do (1.5 m steps up to +12 m, #11624 E1); only when every step fails is
      // the tree suppressed, with a note, and `false` lets forestEdge retry it
      // as a plain tree.
      let fit = fitAt(dist, false);
      for (let extra = 1.5; !fit && extra <= 12; extra += 1.5) {
        dist = initialDist + extra;
        fit = fitAt(dist, true);
      }
      if (!fit) {
        ctx.noteSuppressed("tree", `lobed tree SUPPRESSED by occupied ground at k=${k} side=${side}: dist=${initialDist}`);
        return false;
      }
      const { a, o, footprints } = fit;
      const segments = ctx.lod(4, 3), trunkSegments = ctx.lod(5, 4);
      // `whole`: graph.instance dry-runs the guarded primitives once and plants
      // nothing unless every one passes, then reuses those verdicts (#2178).
      const landed = ctx.instance(`tree-lobed|${variant}|${segments}`, {
        o, r: a.r, u: a.u, t: a.t, s: [s, s, s], col,
      }, (rec) => {
        rec.mat(MAT.WOOD);
        rec.cyl([0, 0, 0], 0.4, 6.7, [0.32, 0.23, 0.13], trunkSegments);
        rec.mat(MAT.FOLIAGE, [3.5, 12]);
        for (const [x, z, y, radius, lower, cap] of lobes) {
          rec.frustum([x, y, z], 0.08, radius, lower, TrackGraph.NODE_COLOR, segments);
          rec.cone([x, y + lower, z], radius, cap, TrackGraph.NODE_COLOR, segments);
        }
      }, { kind: "tree", k, side, h, crown: "lobed", variant, whole: true }, { roundNormals: true });
      out._mat = 0; out._matAt = null;
      if (!landed) return false;
      spotTaken(a.c[0], a.c[2]);
      const minX = Math.min(...footprints.map((f) => f.c[0] - f.ex)), maxX = Math.max(...footprints.map((f) => f.c[0] + f.ex));
      const minZ = Math.min(...footprints.map((f) => f.c[2] - f.ez)), maxZ = Math.max(...footprints.map((f) => f.c[2] + f.ez));
      const minY = Math.min(...footprints.map((f) => f.minY)), maxY = Math.max(...footprints.map((f) => f.maxY));
      const site = { parts: footprints, relocated: dist !== initialDist, c: [(minX + maxX) / 2, 0, (minZ + maxZ) / 2],
        ex: (maxX - minX) / 2, ez: (maxZ - minZ) / 2, minY, maxY };
      for (let x = Math.floor(minX / TREE_CELL); x <= Math.floor(maxX / TREE_CELL); x++)
        for (let z = Math.floor(minZ / TREE_CELL); z <= Math.floor(maxZ / TREE_CELL); z++) {
          const key = treeKey(x, z);
          if (!placedTrees.has(key)) placedTrees.set(key, []);
          placedTrees.get(key).push(site);
        }
      ctx.note("tree", [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
        [maxX - minX, maxY - minY, maxZ - minZ], { k, side, dist, initialDist, crown: "lobed", variant });
      return true;
    };
    // The same registry answers LATER masses (city towers are built after the
    // closure's trees and massBlocked never saw a tree): is any planted tree's
    // trunk or crown inside this box (centre c, w x h x d, basis b)?
    const treeInFootprint = (c, w, h, d, b) => {
      const f = palmFootprint({ type: "box", c, size: [w, h, d], b }), seen = new Set();
      for (let x = Math.floor((f.c[0] - f.ex) / TREE_CELL); x <= Math.floor((f.c[0] + f.ex) / TREE_CELL); x++)
        for (let z = Math.floor((f.c[2] - f.ez) / TREE_CELL); z <= Math.floor((f.c[2] + f.ez) / TREE_CELL); z++)
          for (const site of placedTrees.get(treeKey(x, z)) || []) {
            if (seen.has(site)) continue;
            seen.add(site);
            if (palmBoundsOverlap(f, site) && site.parts.some((p) => palmOverlaps(f, p))) return true;
          }
      return false;
    };
    const tree = (k, side, dist, h, col, opts) => {
      const crown = (opts && opts.crown) || "round";
      const sp = (opts && opts.spread) || 1;
      const initialDist = dist;
      // Relocation changes the anchor, never this tree's authored shape seed.
      const vr = hash(k * 8.3 + side * 5.1 + initialDist + 4.7);
      const deadAt = 1 - ((opts && opts.deadChance != null) ? opts.deadChance : 0.09);
      if (crown === "lobed" && vr <= deadAt) return lobedTree(k, side, dist, h, col, opts, vr);
      const j = 0.85 + hash(k * 2.9 + side * 1.7 + initialDist) * 0.3;
      const lean = vr > 0.55 ? (vr - 0.55) * 1.4 : 0;
      const partsAt = (p) => {
        const basis = [p.r, p.u, p.t], parts = [];
        const part = (type, y, radius, height, x = 0, bb = basis) =>
          parts.push({ type, c: vadd(vadd(p.c, p.u, y), p.r, x), size: [radius * 2, height, radius * 2], b: bb });
        if (vr > deadAt) {
          part("cyl", -0.5, 0.32, h * 0.7 + 0.5);
          for (let i = 0; i < 3; i++) {
            const bh = hash(k * 11 + i * 3.1 + initialDist), angle = (i / 3 + bh * 0.4) * 6.2832;
            const bu = p.u.map((v, axis) => v * 0.7 + (p.r[axis] * Math.cos(angle) + p.t[axis] * Math.sin(angle)) * 0.7);
            part("cyl", h * 0.7 + i * 0.25, 0.09, 1.6 + bh * 1.4, 0, [p.r, bu, p.t]);
          }
        } else {
          part("cyl", -0.5, 0.4, h * 0.55 + 0.5);
          part("cone", h * 0.20, (3.5 + h * 0.135) * j, h * 0.14); // entire understorey skirt
          if (crown === "vase") {
            part("cone", h * 0.34, (2.1 + h * 0.07) * j * sp, h * 0.28);
            part("cone", h * 0.56, (3.4 + h * 0.15) * j * sp, h * 0.28);
            part("cone", h * 0.78, (4.0 + h * 0.17) * j * sp, h * 0.24, lean);
          } else if (crown === "weeping") {
            part("cone", h * 0.62, (3.6 + h * 0.15) * j * sp, h * 0.30);
            part("frustum", h * 0.24, (3.9 + h * 0.16) * j * sp, h * 0.40);
          } else if (crown === "columnar") {
            part("cone", h * 0.30, (1.5 + h * 0.05) * j * sp, h * 0.36);
            part("cone", h * 0.56, (1.2 + h * 0.04) * j * sp, h * 0.34);
            part("cone", h * 0.80, (0.8 + h * 0.03) * j * sp, h * 0.26);
          } else {
            part("cone", h * 0.28, (3.3 + h * 0.13) * j * sp, h * 0.30);
            part("cone", h * 0.46, (3.7 + h * 0.14) * j * sp, h * 0.26);
            part("cone", h * 0.66, (2.9 + h * 0.10) * j * sp, h * 0.26, lean);
            part("cone", h * 0.82, (1.7 + h * 0.06) * j * sp, h * 0.22, lean * 1.6);
          }
        }
        return parts;
      };
      // clearAt keeps the anchor's parts and footprints (all of them once it
      // passes) so the placed tree reuses them instead of rebuilding (#13717).
      let apFoot = [];
      const clearAt = (p, relocated = false) => !onTrack(p.c[0], p.c[2], 4, Math.max(0.5, h * 0.3 * sp)) &&
        (apFoot = []) && partsAt(p).every((part) => {
          const f = palmFootprint(part);
          apFoot.push(f);
          return !ctx.massBlocked(f.c, f.w, f.d, f.b, 1) &&
            !treeOccupied(f, relocated) &&
            ctx.barrierClear(f.c[0], f.c[2], Math.hypot(f.w, f.d) / 2) &&
            !rejBox(f.c, [f.w, f.maxY - f.minY, f.d], f.b);
        });
      let a = anchor(k, side, dist);
      if (!clearAt(a)) {
        let found = false;
        for (let extra = 1.5; extra <= 12; extra += 1.5) {
          dist = initialDist + extra;
          a = anchor(k, side, dist);
          if (clearAt(a, true)) { found = true; break; }
        }
        if (!found) {
          ctx.noteSuppressed("tree", `tree SUPPRESSED by occupied ground at k=${k} side=${side}: dist=${initialDist}`);
          return;
        }
      }
      const b = [a.r, a.u, a.t];
      // CHECK the spot here; RESERVE it only once the trunk has landed, as
      // pine() does (#5699): a trunk the pit guard refuses must not hold its
      // TREE_GAP spot and block a neighbour that would have stood (#7243 3b).
      // A taken spot is refused, not relocated (one tree per spot), and noted
      // so the suppression audits see it (#11826 T3).
      if (spotOccupied(a.c[0], a.c[2], false)) {
        ctx.noteSuppressed("tree", `tree SUPPRESSED by a taken spot at k=${k} side=${side}: dist=${dist}`);
        return;
      }
      const reserve = () => {
        spotTaken(a.c[0], a.c[2]);
        const parts = apFoot;
        const minX = Math.min(...parts.map((f) => f.c[0] - f.ex)), maxX = Math.max(...parts.map((f) => f.c[0] + f.ex));
        const minZ = Math.min(...parts.map((f) => f.c[2] - f.ez)), maxZ = Math.max(...parts.map((f) => f.c[2] + f.ez));
        const site = { parts, relocated: dist !== initialDist, c: [(minX + maxX) / 2, 0, (minZ + maxZ) / 2],
          ex: (maxX - minX) / 2, ez: (maxZ - minZ) / 2,
          minY: Math.min(...parts.map((f) => f.minY)), maxY: Math.max(...parts.map((f) => f.maxY)) };
        for (let x = Math.floor(minX / TREE_CELL); x <= Math.floor(maxX / TREE_CELL); x++)
          for (let z = Math.floor(minZ / TREE_CELL); z <= Math.floor(maxZ / TREE_CELL); z++) {
            const key = treeKey(x, z);
            if (!placedTrees.has(key)) placedTrees.set(key, []);
            placedTrees.get(key).push(site);
          }
      };
      // Past the on-track guard — this tree ships once its trunk lands. Canopy
      // radius scales with height, so w/d are an estimate rather than a measured
      // bound. Noted BEFORE the trunk because note() owns the primitives that
      // follow it (the record's measured bounds); a trunk the pit guard refuses
      // draws nothing, so the note is taken back rather than left as a phantom
      // box in the registry (H26b).
      const treeRec = ctx.note("tree", [a.c[0], a.c[1] + h / 2, a.c[2]], [h * 0.5, h, h * 0.5], { k, side, dist, initialDist });
      const refuseTree = () => { out._mat = 0; if (ctx.unnote) ctx.unnote(treeRec); };
      if (vr > deadAt) {   // dead/storm tree: bare trunk + a few angled branch stubs.
        const th = h * 0.7;
        out._mat = MAT.WOOD;
        if (addCyl(out, vadd(a.c, a.u, -0.5), 0.32, th + 0.5, [0.28, 0.22, 0.16], 6, b) === false) { refuseTree(); return; }   // no trunk, no crown (the pit complex keeps footings out)
        const top = vadd(a.c, a.u, th);
        for (let i = 0; i < 3; i++) {
          const bh = hash(k * 11 + i * 3.1 + initialDist);
          const ang = (i / 3 + bh * 0.4) * 6.2832;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const bu = [
            a.u[0] * 0.7 + (a.r[0] * ca + a.t[0] * sa) * 0.7,
            a.u[1] * 0.7 + (a.r[1] * ca + a.t[1] * sa) * 0.7,
            a.u[2] * 0.7 + (a.r[2] * ca + a.t[2] * sa) * 0.7
          ];
          addCyl(out, vadd(top, a.u, i * 0.25), 0.09, 1.6 + bh * 1.4, [0.30, 0.24, 0.17], 4, [a.r, bu, a.t]);
        }
        reserve();
        out._mat = 0;
        return;
      }
      if ((crown === "round" || crown === "vase") && bakedTree("tree_lod0", k, side, dist, h)) { reserve(); return; }
      // per-instance jitter so adjacent broadleaves vary in size/shape
      const c2 = [col[0] * 0.88, col[1] * 0.9, col[2] * 0.84];   // sunlit upper foliage
      // treesHi (EXTREME, near the road): twice the radial sections and a rounding band; the same envelope.
      const HI = DF.treesHi && initialDist <= 40 ? 2 : 1;
      out._mat = MAT.WOOD;
      if (addCyl(out, vadd(a.c, a.u, -0.5), 0.4, h * 0.55 + 0.5, [0.32, 0.23, 0.13], 6 * HI, b) === false) { refuseTree(); return; }   // no trunk, no crown (the pit complex keeps footings out)
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, h * 0.22, h * 1.0);
      {
        const usR = (3.5 + h * 0.135) * j;
        const ringY = h * 0.34, apexY = h * 0.20;
        const usCol = [col[0] * 0.5, col[1] * 0.52, col[2] * 0.5];
        const uref = vadd(a.c, a.u, h * 0.7);
        const apex = vadd(a.c, a.u, apexY);
        const ring = (ang) => vadd(vadd(vadd(a.c, a.u, ringY), a.r, Math.cos(ang) * usR), a.t, Math.sin(ang) * usR);
        // A wedge whose whole rim is under the terrain is hidden: the trunk is
        // seated at ONE point, and a tree at the foot of a cutting or bank has
        // ground rising metres above its 5-6 m wide skirt (ground-audit: 219
        // such wedges up to 15 m deep on cota/interlagos/kyalami/suzuka…).
        // Drop those wedges instead of emitting buried triangles. A wedge is
        // hidden when its TOP (the corners within 2 cm of its highest, and their
        // centroid) is under the terrain; a tilted `u` can leave one rim corner
        // alone at the top, so the rim is not assumed level.
        const hidden = (tri) => {
          const top = Math.max(tri[0][1], tri[1][1], tri[2][1]) - 0.02;
          let sx = 0, sy = 0, sz = 0, m = 0, seen = 0;
          const under = (x, y, z) => { const ty = terrainYAt(x, z); if (ty === null) return true; seen++; return ty > y; };
          for (const p of tri) {
            if (p[1] < top) continue;
            if (!under(p[0], p[1], p[2])) return false;
            sx += p[0]; sy += p[1]; sz += p[2]; m++;
          }
          return under(sx / m, sy / m, sz / m) && seen > 0;
        };
        const wedges = 9 * HI;
        for (let i = 0; i < wedges; i++) {
          const a0 = i / wedges * 6.2832, a1 = (i + 1) / wedges * 6.2832;
          const tri = [ring(a0), ring(a1), apex];
          if (hidden(tri)) continue;
          emit(out, tri, usCol, uref);
        }
      }
      if (crown === "vase") {
        // Eucalyptus / elm: narrow at the fork, spreading upward and outward.
        addCone(out, vadd(a.c, a.u, h * 0.34), (2.1 + h * 0.07) * j * sp, h * 0.28, col, 8 * HI, b);
        addCone(out, vadd(a.c, a.u, h * 0.56), (3.4 + h * 0.15) * j * sp, h * 0.28, col, 9 * HI, b);
        addCone(out, vadd(vadd(a.c, a.u, h * 0.78), a.r, lean), (4.0 + h * 0.17) * j * sp, h * 0.24, c2, 9 * HI, b);
      } else if (crown === "weeping") {
        // Willow: a high dome with the mass hanging BELOW it.
        addCone(out, vadd(a.c, a.u, h * 0.62), (3.6 + h * 0.15) * j * sp, h * 0.30, col, 9 * HI, b);
        addFrustum(out, vadd(a.c, a.u, h * 0.24), (1.4 + h * 0.05) * j * sp,
          (3.9 + h * 0.16) * j * sp, h * 0.40, c2, 9 * HI, b);
      } else if (crown === "columnar") {
        // Poplar / lombardy: a tall narrow spire, almost no spread.
        addCone(out, vadd(a.c, a.u, h * 0.30), (1.5 + h * 0.05) * j * sp, h * 0.36, col, 7 * HI, b);
        addCone(out, vadd(a.c, a.u, h * 0.56), (1.2 + h * 0.04) * j * sp, h * 0.34, col, 7 * HI, b);
        addCone(out, vadd(a.c, a.u, h * 0.80), (0.8 + h * 0.03) * j * sp, h * 0.26, c2, 6 * HI, b);
      } else {
        addCone(out, vadd(a.c, a.u, h * 0.28), (3.3 + h * 0.13) * j * sp, h * 0.30, col, 9 * HI, b);   // wide skirt
        addCone(out, vadd(a.c, a.u, h * 0.46), (3.7 + h * 0.14) * j * sp, h * 0.26, col, 9 * HI, b);   // widest bulge
        addCone(out, vadd(vadd(a.c, a.u, h * 0.66), a.r, lean), (2.9 + h * 0.10) * j * sp, h * 0.26, c2, 8 * HI, b);    // shoulder
        addCone(out, vadd(vadd(a.c, a.u, h * 0.82), a.r, lean * 1.6), (1.7 + h * 0.06) * j * sp, h * 0.22, c2, 7 * HI, b);    // rounded cap
        // HI: a band filling the step between the bulge and the shoulder, inside both cones' radii.
        if (HI > 1) addFrustum(out, vadd(a.c, a.u, h * 0.42), (3.5 + h * 0.13) * j * sp, (2.8 + h * 0.10) * j * sp, h * 0.22, col, 18, b);
      }
      reserve();
      out._mat = 0; swayOff();
    };
    // Palm: tall thin trunk + a crown of drooping frond prisms.
    // Placed palms in a PALM_CELL grid, as placedTrees (#13717): a flat list made
    // footprintsClear O(P²). Cells are padded by PALM_PAD so a closed-interval
    // palmBoundsOverlap hit is never lost to float rounding at a cell edge.
    const PALM_CELL = 24, PALM_PAD = 0.01, placedPalms = new Map(), _palmSeen = new Set();
    const palmCells = (c, ex, ez, visit) => {
      for (let x = Math.floor((c[0] - ex - PALM_PAD) / PALM_CELL); x <= Math.floor((c[0] + ex + PALM_PAD) / PALM_CELL); x++)
        for (let z = Math.floor((c[2] - ez - PALM_PAD) / PALM_CELL); z <= Math.floor((c[2] + ez + PALM_PAD) / PALM_CELL); z++)
          if (visit(treeKey(x, z)) === true) return true;
      return false;
    };
    const palmOccupied = (f, barriers) => {
      _palmSeen.clear();
      return palmCells(f.c, f.ex, f.ez, (key) => {
        for (const p of placedPalms.get(key) || []) {
          if (_palmSeen.has(p) || !(barriers || p.relocated)) continue;
          _palmSeen.add(p);
          if (palmBoundsOverlap(f, p) && p.parts.some((q) => palmOverlaps(f, q))) return true;
        }
        return false;
      });
    };
    // ctx.terrainYAt wraps the live sampler on a real build and is the fixture
    // sampler when Tracks is absent. Those two agreed whenever both existed.
    const foliageGround = (x, z) => terrainYAt(x, z);
    const palm = (k, side, dist, h, frond) => {
      let a = anchor(k, side, dist);
      if (SceneryGuards.refuseOnRoad(ctx, "palm", a.c[0], a.c[2], 4, () => `palm SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      // Under street lighting the crown shades its own hub and upper trunk.
      // Outward fronds face away from the trackside light.
      const shade = ctx.NIGHT && def?.street;
      const frCol = frond || [0.18, 0.40, 0.16];
      const frDark = [frCol[0] * 0.8, frCol[1] * 0.82, frCol[2] * 0.78];
      // Prepare the actual primitives before emission. A single canopy square
      // rejects clear space between the fronds; a trunk-only check lets crowns
      // grow through city towers when venue reservations move the foliage.
      const partsAt = () => {
        const b = [a.r, a.u, a.t], parts = [];
        const lean = (hash(k * 3.3 + side * 2.1 + dist) - 0.5) * 0.5, seg = h / 3;
        const joint = (t) => vadd(vadd(a.c, a.u, t * seg), a.r, lean * t * t * 0.4 * side);
        for (let t = 0; t < 3; t++) {
          const p0 = t ? joint(t) : vadd(a.c, a.u, -0.6), p1 = joint(t + 1);
          const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
          const L = Math.hypot(d[0], d[1], d[2]) || seg, rad = 0.34 - t * 0.06;
          parts.push({ type: "cyl", c: p0, size: [rad * 2, L, rad * 2],
            b: [a.r, [d[0] / L, d[1] / L, d[2] / L], a.t], col: shade && t === 2 ? [0.22, 0.18, 0.12] : [0.45 - t * 0.03, 0.36, 0.22] });
        }
        const base = joint(3), top = vadd(base, a.u, -0.35);
        parts.push({ type: "box", c: top, size: [1.7, 1.2, 1.7], b, col: shade ? frDark.map(v => v * 0.48) : frDark });
        for (let i = 0; i < 9; i++) {
          const ang = (i / 9 + hash(k + i * 1.7 + dist * 0.37) * 0.06) * 6.2832, dir = [Math.cos(ang), 0, Math.sin(ang)];
          const fr = [dir[0] * a.r[0] + dir[2] * a.t[0], 0, dir[0] * a.r[2] + dir[2] * a.t[2]];
          const droop = 0.45 + hash(k * 2.1 + i + dist * 0.53) * 0.5;
          const fu = [fr[0] * droop + a.u[0] * (1 - droop), a.u[1] * (1 - droop * 0.7), fr[2] * droop + a.u[2] * (1 - droop)];
          let len = 5.0 + hash(k + i * 3.3 + dist * 0.29) * 2.0;
          // The prism's long axis is its basis[2] (f): the frond runs along its own radial
          // direction fr, so f must follow fu (the drooped axis) and the width axis is the
          // tangential one (it was swapped: the 1.9 x len frond lay across its radial).
          const tg = [-fr[2], 0, fr[0]];
          const fl = Math.hypot(fu[0], fu[1], fu[2]) || 1, fd = [fu[0] / fl, fu[1] / fl, fu[2] / fl];
          const fup = [tg[1] * fd[2] - tg[2] * fd[1], tg[2] * fd[0] - tg[0] * fd[2], tg[0] * fd[1] - tg[1] * fd[0]];
          // A frond that now reaches 7 m out must not run into rising ground (monaco
          // hillside: 3 buried palms, #7682): shorten it until its tip clears the terrain.
          for (let f = 0; f < 4; f++, len *= 0.75) {
            const tip = vadd(vadd(top, fd, len + 0.2), a.u, 0.15);
            const clear = [-0.95, 0, 0.95].every((o) => {
              const g = foliageGround(tip[0] + tg[0] * o, tip[2] + tg[2] * o);
              return !Number.isFinite(g) || tip[1] - 0.3 >= g;
            });
            if (clear) break;
          }
          const blade = i % 2 ? frCol : frDark;
          parts.push({ type: "prism", c: vadd(vadd(top, fd, len / 2 + 0.2), a.u, 0.15),
            size: [1.9, 0.5, len], b: [tg, fup[1] < 0 ? [-fup[0], -fup[1], -fup[2]] : fup, fd],
            col: shade ? blade.map(v => v * (0.71 - 0.29 * side * dir[0])) : blade });
        }
        for (let i = 0; i < 3; i++) {
          const ang = i / 3 * 6.2832;
          parts.push({ type: "box", c: vadd(vadd(top, a.r, Math.cos(ang) * 0.5), a.t, Math.sin(ang) * 0.5),
            size: [0.34, 0.34, 0.34], b, col: [0.32, 0.24, 0.14] });
        }
        return { parts, base };
      };
      const footprintsClear = (parts, barriers) => parts.every((part) => {
        const f = palmFootprint(part);
        return !ctx.massBlocked(f.c, f.w, f.d, f.b, 1) &&
          !palmOccupied(f, barriers) &&
          (!barriers || ctx.barrierClear(f.c[0], f.c[2], Math.hypot(f.w, f.d) / 2));
      });
      const foliageClear = (parts) => parts.slice(3).every((part) => palmVertices(part).every((v) => {
        const ground = foliageGround(v[0], v[2]);
        return Number.isFinite(ground) && v[1] >= ground;
      }));
      let assembly = partsAt();
      const initialDist = dist;
      if (!footprintsClear(assembly.parts, false)) {
        let clear = false;
        for (let extra = 1.5; extra <= 12; extra += 1.5) {
          dist = initialDist + extra;
          a = anchor(k, side, dist);
          if (onTrack(a.c[0], a.c[2], 4)) continue;
          assembly = partsAt();
          // Relocations yield to all prior palms and steep ground. Authored
          // groves keep their overlap, except where a relocated tree now stands.
          if (!footprintsClear(assembly.parts, true) || !foliageClear(assembly.parts)) continue;
          clear = true;
          break;
        }
        if (!clear) {
          ctx.noteSuppressed("palm", `palm SUPPRESSED by occupied ground at k=${k} side=${side}: dist=${initialDist}`);
          return;
        }
      }
      const palmRec = ctx.note("palm", [a.c[0], a.c[1] + h / 2, a.c[2]], [h * 0.6, h, h * 0.6], { k, side, dist, initialDist });
      const base = assembly.base;
      const hb = (base[0] - a.c[0]) * a.u[0] + (base[1] - a.c[1]) * a.u[1] + (base[2] - a.c[2]) * a.u[2];
      const baked = bakedTree("palm_lod0", k, side, dist, h);
      for (let i = 0; !baked && i < assembly.parts.length; i++) {
        const part = assembly.parts[i];
        if (i === 3) swayOn(a.c, a.u, hb - 1.2, hb + 0.8);
        if (i === 13) swayOff();
        out._mat = i >= 3 && i < 13 ? MAT.FOLIAGE : MAT.WOOD;
        if (part.type === "cyl") {
          // The foot segment is the footing: refused (pit complex), nothing stands.
          if (addCyl(out, part.c, part.size[0] / 2, part.size[1], part.col, 6, part.b) === false && i === 0) { refuseNote(palmRec); return; }
        } else if (part.type === "prism") addPrism(out, part.c, part.size, part.col, part.b);
        else addBox(out, part.c, part.size, part.col, part.b);
      }
      const footprints = assembly.parts.map(palmFootprint);
      const minX = Math.min(...footprints.map((f) => f.c[0] - f.ex)), maxX = Math.max(...footprints.map((f) => f.c[0] + f.ex));
      const minZ = Math.min(...footprints.map((f) => f.c[2] - f.ez)), maxZ = Math.max(...footprints.map((f) => f.c[2] + f.ez));
      const site = { parts: footprints, relocated: dist !== initialDist,
        c: [(minX + maxX) / 2, 0, (minZ + maxZ) / 2], ex: (maxX - minX) / 2, ez: (maxZ - minZ) / 2,
        minY: Math.min(...footprints.map((f) => f.minY)), maxY: Math.max(...footprints.map((f) => f.maxY)) };
      palmCells(site.c, site.ex, site.ez, (key) => {
        if (!placedPalms.has(key)) placedPalms.set(key, []);
        placedPalms.get(key).push(site);
      });
      out._mat = 0;
    };
    const conifer = (k, side, dist, h, col) => {
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      if (SceneryGuards.refuseOnRoad(ctx, "conifer", a.c[0], a.c[2], 3, () => `conifer SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) return;
      const c2 = [col[0] * 0.86, col[1] * 0.92, col[2] * 0.82];
      const vr = hash(k * 6.7 + side * 2.3 + dist), j = 0.85 + hash(k * 3.1 + side * 1.7 + dist) * 0.3;
      const lean = vr > 0.6 ? (vr - 0.6) * 1.3 * side : 0;
      const span = 2 * (2.1 + h * 0.06) * j;   // the lowest tier's crown diameter
      const rec = ctx.note("conifer", [a.c[0], a.c[1] + h * 0.55, a.c[2]], [span, h * 1.1, span], { k, side });
      out._mat = MAT.WOOD;
      // No trunk, no crown, no record (cypress's order, #12423 E1): the pit complex keeps footings out.
      if (addCyl(out, vadd(a.c, a.u, -0.5), 0.3, h * 0.20 + 0.5, [0.34, 0.24, 0.15], 5, b) === false) { refuseNote(rec); return; }
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, h * 0.20, h * 1.1);
      addCone(out, vadd(vadd(a.c, a.u, h * 0.14), a.r, lean * 0.14), (2.1 + h * 0.06) * j, h * 0.44, col, 7, b);
      addCone(out, vadd(vadd(a.c, a.u, h * 0.42), a.r, lean * 0.42), (1.6 + h * 0.05) * j, h * 0.38, col, 6, b);
      addCone(out, vadd(vadd(a.c, a.u, h * 0.70), a.r, lean * 0.70), (1.0 + h * 0.04) * j, h * 0.34, c2, 6, b);
      addCone(out, vadd(vadd(a.c, a.u, h * 0.88), a.r, lean * 0.88), (0.6 + h * 0.03) * j, h * 0.28, c2, 5, b);
      out._mat = 0; swayOff();
    };

    const cypress = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const slim = opts.slim != null ? Math.max(0.4, Math.min(2.2, opts.slim)) : 1;
      if (SceneryGuards.refuseOnRoad(ctx, "cypress", a.c[0], a.c[2], 1.6 * slim + 0.6, () => `cypress SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      const rec = ctx.note("cypress", [a.c[0], a.c[1] + h / 2, a.c[2]], [3 * slim, h, 3 * slim], { k, side });
      // Per-instance tone shift: an avenue of one flat green reads as a fence.
      const dark = hash(k * 7.3 + side * 2.1 + dist) < 0.5;
      const c = dark ? [col[0] * 0.78, col[1] * 0.82, col[2] * 0.80] : col;
      out._mat = MAT.WOOD;
      // No trunk, no crown, no record (tree()'s order, H26b): the pit complex keeps footings out.
      if (addCyl(out, vadd(a.c, a.u, -0.4), 0.22, h * 0.18 + 0.4, opts.trunkCol || [0.30, 0.22, 0.14], 5, b) === false) { refuseNote(rec); return; }
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, h * 0.15, h * 1.0);
      addCone(out, vadd(a.c, a.u, h * 0.10), 1.45 * slim, h * 0.58, c, 6, b);
      addCone(out, vadd(a.c, a.u, h * 0.44), 1.10 * slim, h * 0.42, c, 6, b);
      addCone(out, vadd(a.c, a.u, h * 0.70), 0.70 * slim, h * 0.32, c, 6, b);   // pointed crown
      out._mat = 0; swayOff();
    };

    const stonePine = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const spread = opts.spread != null ? Math.max(0.5, Math.min(1.8, opts.spread)) : 1;
      if (SceneryGuards.refuseOnRoad(ctx, "stonePine", a.c[0], a.c[2], h * 0.44 * spread + 0.6, () => `stonePine SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      const rec = ctx.note("stonePine", [a.c[0], a.c[1] + h * 0.7, a.c[2]],
               [h * 0.9 * spread, h, h * 0.9 * spread], { k, side });
      const amt = opts.lean != null ? Math.max(0, Math.min(1.5, opts.lean)) : 1;
      const lean = (hash(k * 13.1 + side * 3.7 + dist) - 0.5) * 0.9 * amt;
      const foot = vadd(a.c, a.r, lean * 0.6);
      out._mat = MAT.WOOD;
      if (addCyl(out, vadd(foot, a.u, -0.5), 0.20 + h * 0.014, h * 0.66 + 0.5,
             opts.trunkCol || [0.40, 0.31, 0.23], 5, b) === false) { refuseNote(rec); return; }   // no trunk, no crown
      out._mat = MAT.FOLIAGE;
      swayOn(foot, a.u, h * 0.58, h * 1.0);
      const crown = vadd(vadd(foot, a.u, h * 0.60), a.r, lean);
      addFrustum(out, crown, h * 0.12 * spread, h * 0.44 * spread, h * 0.16, col, 7, b);   // flared underside
      addCone(out, vadd(crown, a.u, h * 0.16), h * 0.44 * spread, h * 0.22, col, 7, b);    // shallow dome
      out._mat = 0; swayOff();
    };

    const broadleafFall = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const spread = opts.spread != null ? Math.max(0.5, Math.min(1.8, opts.spread)) : 1;
      if (SceneryGuards.refuseOnRoad(ctx, "broadleafFall", a.c[0], a.c[2], h * 0.50 * spread + 0.8, () => `broadleafFall SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      const rec = ctx.note("broadleafFall", [a.c[0], a.c[1] + h * 0.6, a.c[2]],
               [h * 1.0 * spread, h, h * 1.0 * spread], { k, side });
      const lobes = Math.max(2, Math.min(5, Math.round(opts.lobes || 3)));
      out._mat = MAT.WOOD;
      if (addCyl(out, vadd(a.c, a.u, -0.5), 0.22 + h * 0.012, h * 0.42 + 0.5,
             opts.barkCol || [0.36, 0.30, 0.24], 5, b) === false) { refuseNote(rec); return; }   // no trunk, no crown
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, h * 0.40, h * 1.05);
      // Shade the lower lobes: a single flat autumn colour flattens into a blob.
      const c2 = [col[0] * 0.82, col[1] * 0.80, col[2] * 0.76];
      for (let i = 0; i < lobes; i++) {
        const ang = i * (6.2832 / lobes) + hash(k + i * 1.9 + side) * 1.2, rr = h * 0.16 * spread;
        const p = vadd(vadd(vadd(a.c, a.u, h * (0.40 + i * 0.09)),
                            a.r, Math.cos(ang) * rr), a.t, Math.sin(ang) * rr);
        addFrustum(out, p, h * (0.30 - i * 0.05) * spread, h * (0.34 - i * 0.08) * spread,
                   h * 0.26, i ? c2 : col, 6, b);
      }
      addCone(out, vadd(a.c, a.u, h * 0.76), h * 0.24 * spread, h * 0.30, col, 6, b);
      out._mat = 0; swayOff();
    };

    const acacia = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const spread = opts.spread != null ? Math.max(2, opts.spread) : h * 1.15;
      if (SceneryGuards.refuseOnRoad(ctx, "acacia", a.c[0], a.c[2], spread * 0.5 + 0.8, () => `acacia SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      const rec = ctx.note("acacia", [a.c[0], a.c[1] + h * 0.8, a.c[2]], [spread, h, spread], { k, side });
      const bark = opts.barkCol || [0.34, 0.26, 0.18];
      const layers = Math.max(1, Math.min(3, Math.round(opts.layers || 2)));
      const c2 = [col[0] * 0.82, col[1] * 0.86, col[2] * 0.80];
      // ONE CONNECTED STACK: trunk -> fork -> slab 0 -> slab 1 … each part
      // starts where the one below ends. Fixed fractions (fork at h*0.68,
      // slabs h*0.14 / 1 m apart) leave a 0.2-0.6 m air gap at every joint of
      // a tall tree, so the crown hangs detached from the tree carrying it
      // (ground-audit: 215 prims on cota/kyalami). The slab TOPS stay at those
      // fractions (they are what reads from above, and what the flat-coplanar
      // audit compares); the parts under them grow DOWN:
      //   - an upper slab's underside reaches 2 cm into the slab below it;
      //   - the fork rises until its top meets slab 0's underside;
      //   - the trunk rises until it meets the fork;
      // each only across a real gap (> JOINT): a closed joint is untouched.
      // Crown layer i's TOP is at layerY(i) + thick(i)/2. Its rise off the
      // trunk is capped in METRES, not held at a fraction of h (a 12 m tree at
      // h*0.14 per layer opened a 0.88 m step between slabs).
      const layerY = (i) => h * 0.80 + i * Math.min(h * 0.14, 1.0);
      const thick = (i) => i === 0 ? Math.max(0.9, 2 * (h * 0.12 - 0.90)) : 0.9 - i * 0.2;
      // A joint already closed to within JOINT (under the 0.15 m a grounding
      // audit bridges) keeps its old geometry: moving faces that were fine
      // only risks new coplanar coincidences with neighbouring trees.
      const JOINT = 0.14;
      const close = (lo, hi) => hi - lo <= JOINT ? lo : hi;   // `lo` rises to `hi` only across a real gap
      const forkY = close(h * 0.68 + 0.35, layerY(0) - thick(0) / 2) - 0.35;   // fork top meets slab 0
      const trunkTop = close(h * 0.62, forkY - 0.35);                         // trunk meets the fork
      out._mat = MAT.WOOD;
      if (addCyl(out, vadd(a.c, a.u, -0.5), 0.28, trunkTop + 0.5, bark, 5, b) === false) { refuseNote(rec); return; }   // no trunk, no crown (the pit complex keeps footings out)
      for (const dr of [-1, 1])                                    // the low fork
        addBox(out, vadd(vadd(a.c, a.u, forkY), a.r, dr * spread * 0.22),
               [spread * 0.44, 0.7, 0.22], bark, b);
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, trunkTop, h * 1.1);
      // Flat slabs, not cones: the crown's top and bottom are both near-planar.
      for (let i = 0; i < layers; i++) {
        const f = 1 - i * 0.4;
        const top = layerY(i) + thick(i) / 2;
        const bot0 = layerY(i) - thick(i) / 2, below = i ? layerY(i - 1) + thick(i - 1) / 2 : bot0;
        const bot = bot0 - below <= JOINT ? bot0 : below - 0.02;
        addBox(out, vadd(a.c, a.u, (top + bot) / 2),
               [spread * f, top - bot, spread * f], i % 2 ? c2 : col, b);
      }
      out._mat = 0; swayOff();
    };

    const plane = (k, side, dist, h, col, opts) => {
      opts = opts || {};
      const a = anchor(k, side, dist), b = [a.r, a.u, a.t];
      const spread = opts.spread != null ? Math.max(0.5, Math.min(1.8, opts.spread)) : 1;
      const rad = (4.2 + h * 0.12) * spread;
      if (SceneryGuards.refuseOnRoad(ctx, "plane", a.c[0], a.c[2], rad + 0.6, () => `plane SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      const rec = ctx.note("plane", [a.c[0], a.c[1] + h * 0.6, a.c[2]], [rad * 2, h, rad * 2], { k, side });
      const stages = Math.max(1, Math.min(3, Math.round(opts.stages || 2)));
      const c2 = [col[0] * 0.80, col[1] * 0.84, col[2] * 0.80];
      out._mat = MAT.WOOD;
      if (addCyl(out, vadd(a.c, a.u, -0.5), 0.42, h * 0.48 + 0.5,
             opts.trunkCol || [0.72, 0.70, 0.62], 6, b) === false) { refuseNote(rec); return; }   // no trunk, no crown
      out._mat = MAT.FOLIAGE;
      swayOn(a.c, a.u, h * 0.46, h * 1.1);
      // Each stage starts just inside the one below. A fixed 0.28 h step left
      // the THIRD disc 0.09 h clear of the second ([0.95, 1.09] h over a top
      // at 0.86 h): a floating crown on every stages:3 tree (ground-audit,
      // mexico's street planes). Stages 1-2 are unchanged.
      let base = 0;
      for (let i = 0; i < stages; i++) {
        const sh = h * (0.34 - i * 0.10);
        const y = i < 2 ? h * (0.46 + i * 0.28) : base - h * 0.01 + sh / 2;
        addCyl(out, vadd(a.c, a.u, y), rad * (1 - i * 0.28), sh, i ? c2 : col, 7, b);
        base = y + sh / 2;
      }
      out._mat = 0; swayOff();
    };

    // Distant peak / mountain / ridge: js/track/scenery/landforms.js.
    const { peak, mountain, ridge } = SceneryLandforms.create(ctx);
    // Crowd banks, grandstands and spectator hills: js/track/scenery/stands.js createCrowd.
    const { crowdBank, grandstandEx, grandstand, spectatorHill } = SceneryStands.createCrowd(ctx, anchor, groundUnder);
    // Low clipped hedge / continuous treeline.
    const HEDGE_W = 2.4;
    const hedge = (s0, s1, side, gap, h, col) => {
      // A hedge is a solid 2.4 m-wide body, but it is not a barrier — it must
      // not move the driving limit. Index the geometry only. This was the
      // single largest source of cross-model clipping on the fleet: without it
      // the roadside tree scatter plants straight through every hedge run
      // (monza's hedge x plantTree bucket was ~89% of that circuit's pairs).
      // The box straddles the anchor, so its inner face is half a width in.
      // A hedge run is laid out purely by arc length and never asks whether
      // something solid is already standing on the line, so at Zandvoort it grew
      // straight through a tyre wall (frac 0.959, 1.25 m of shared volume). A
      // safety barrier outranks planting, so the hedge yields segment by segment
      // — the run keeps its ends and simply stops at the obstruction.
      // Clearance is decided BEFORE indexSolid registers the hedge's own mass,
      // or every segment would read as blocked by itself.
      const blocked = new Set();
      ctx.along(s0, s1, 4, (k) => {
        const p = anchor(k, side, gap);
        if (!ctx.barrierClear(p.c[0], p.c[2], HEDGE_W / 2)) blocked.add(k);
      });
      ctx.indexSolid(s0, s1, side, gap - HEDGE_W / 2, HEDGE_W);
      let last = null, drawn = 0;
      ctx.along(s0, s1, 4, (k, spacing) => {
        if (blocked.has(k)) return;
        const p = anchor(k, side, gap);
        // A gap wider than the bend's radius folds the run: on the inside of the
        // bend consecutive anchors collapse onto one spot, and each segment
        // stacks a near-copy of the last, tops 0-2 mm apart (silverstone 0.10
        // and 0.689 at gap 150/160 fought from 13 m at near 0.09, #12815). Skip
        // a segment that advances less than half a spacing past the last one drawn.
        if (last && (p.c[0] - last[0]) * p.t[0] + (p.c[2] - last[2]) * p.t[2] < spacing * 0.5) return;
        // 5 m, not 1.2: a field hedge that the lap brings within a few metres of
        // ANOTHER stretch of road sits over that road's terrain dip, grounded on
        // its own node's height — magny_cours 0.405 hung 2.7 m in the air.
        if (SceneryGuards.refuseOnRoad(ctx, "hedge", p.c[0], p.c[2], 5, () => `hedge SUPPRESSED at k=${k} side=${side}: gap=${gap}`)) {
          return;
        }
        last = p.c;
        const base = col || [0.18, 0.36, 0.16], hb = [p.r, p.u, p.t];
        // Height on a 2*MIN_SEP lattice, odd segments one MIN_SEP up: neighbours
        // overlap on a bend, and two random heights put their tops 0-2 cm apart
        // (zandvoort, 2.7 mm, #12815); this keeps them >= MIN_SEP apart.
        const q = 2 * TrackGeom.MIN_SEP, hj = Math.round(h * (0.9 + hash(k * 5.1 + side) * 0.2) / q) * q + (drawn++ & 1) * TrackGeom.MIN_SEP;
        addBox(out, vadd(p.c, p.u, (hj - 0.4) / 2), [HEDGE_W, hj + 0.4, spacing], base, hb);   // base sunk 0.4
        const lump = 0.25 + hash(k * 7.7 + side) * 0.5, lx = (hash(k * 3.3 + side) - 0.5) * HEDGE_W * 0.4;
        addBox(out, vadd(vadd(vadd(p.c, p.u, hj + lump * 0.5 - 0.2), p.r, lx), p.t, (hash(k * 9.1) - 0.5) * spacing * 0.3),
               [HEDGE_W * (0.5 + hash(k * 2.2) * 0.3), lump, spacing * 0.55],
               [base[0] * 0.9, base[1] * 0.92, base[2] * 0.88], hb);
      });
    };
    // forestEdge(): a DENSE treeline (mix of pine/tree) from s0→s1 on `side`,
    // GUARANTEED not to clip barriers. Foliage is placed so the canopy's INNER
    // edge stays at least `gap` beyond the road edge — i.e. the per-tree `dist`
    // accounts for the canopy radius (which grows with tree height), so a tree
    // called at small gap can never poke its canopy through a wall/hedge/fence.
    //   opts: { spacing, density, hMin, hMax, col, col2, pineFrac, palmFrac, palmCol, crown, treeOptions }
    // Canopy outer radius for a species at height h — the SINGLE source of truth
    // for "how far does this tree's foliage actually reach sideways". Both
    // forestEdge() and the FURN roadside scatter derive placement from it.
    // Keeping two hand-copied estimates is what let forestEdge's drift stale:
    // it still described tree()'s old (2.9 + h*0.12) skirt after the broadleaf
    // crown was widened to (3.7 + h*0.14), leaving the "GUARANTEED not to clip
    // barriers" contract ~0.9 m optimistic at h=16.
    const canopyR = (kind, h) => {
      const jMax = 1.15;                                  // per-instance jitter ceiling
      if (kind === "pine") return 2.7 * jMax + 0.4;       // pine(): widest lower tier
      // fir → conifer(): widest cone is (2.1+h*0.06)*j. Keep-out must not collapse
      // below the previous broadleaf scatter corridor when furniture.tree retargets
      // pine→fir (2026-09-22: bare mesh extent grew interpenetration on all five).
      // Mesh extent + lean budget, floored at ~90% of broadleaf keep-out.
      if (kind === "fir") {
        const mesh = (2.1 + h * 0.06) * jMax + 0.8;
        const broad = (3.7 + h * 0.14) * jMax + 0.4;
        return Math.max(mesh, broad * 0.9);
      }
      if (kind === "palm") return 5.2;                    // frond hub 2.4 + blade spread
      if (kind === "cypress")       return 1.45 * jMax + 0.4;   // narrow column
      if (kind === "stonePine")     return h * 0.44 + 0.6;      // wide flat parasol
      if (kind === "broadleafFall") return h * 0.50 + 0.8;      // lobed crown (lobe radial offset + widest lobe radius)
      if (kind === "acacia")        return h * 0.575 + 0.8;     // flat-topped thorn, spread = h*1.15
      if (kind === "plane")         return 4.2 + h * 0.12 + 0.6;  // pollarded avenue crown
      if (kind === "vase")          return (4.0 + h * 0.17) * jMax + 0.4;
      if (kind === "weeping")       return (3.9 + h * 0.16) * jMax + 0.4;
      if (kind === "columnar")      return (1.5 + h * 0.05) * jMax + 0.4;
      return (3.7 + h * 0.14) * jMax + 0.4;               // tree(): widest bulge cone
    };
    const deferredFoliage = [];
    const forestEdge = (...a) => { deferredFoliage.push(a); };
    const forestEdgeNow = (s0, s1, side, gap, opts) => {
      opts = opts || {};
      const hMin = opts.hMin != null ? opts.hMin : 7;
      const hMax = opts.hMax != null ? opts.hMax : 13;
      const pineCol = opts.col || [0.16, 0.36, 0.16];
      const treeCol = opts.col2 || [0.20, 0.40, 0.16];
      const pineFrac = opts.pineFrac != null ? opts.pineFrac : 0.55;
      // density 0..1 → step 7m (sparse) … 3m (dense). Default ~medium-dense.
      //
      // WHAT THIS KNOB ACTUALLY DOES. along() quantises to whole nodes
      // (`step = max(1, round(stepM / ds))`) and every circuit resamples to
      // ds = 4.00 m, so this maps to exactly TWO reachable spacings:
      //   density > 0.25  → stepM < 6 m  → 1 node  → trees every 4 m
      //   density <= 0.25 → stepM >= 6 m → 2 nodes → trees every 8 m
      // Anything from 0.26 to 1.0 is the same treeline. Measured, not guessed:
      // 0.86 and 0.42 emit identical geometry.
      //
      // 4 m spacing is TIGHTER THAN THE CANOPY. A 30 m pine's canopyR is ~3.5 m,
      // so adjacent crowns overlap by ~3 m — and because this emitter alternates
      // pine/tree, the clip audit sees two DIFFERENT models interpenetrating and
      // counts every one. A dense belt is therefore worth tens of severe clip
      // spots by construction. That is accepted: real mixed woodland has
      // interlocking canopies, and thinning to 8 m to satisfy the metric costs
      // half the trees for a small fraction of the spots (measured on
      // hockenheim: 180 k props for 20 spots). Baseline it, don't thin it.
      const dens = opts.density != null ? Math.max(0.05, Math.min(1, opts.density)) : 0.7;
      // `spacing` (METRES between trunks) is the escape hatch from the two
      // reachable density spacings above. A sparse background woodland — a tree
      // every 15-25 m — is simply not expressible as a density: the knob bottoms
      // out at stepM 6.8 → 8 m. Callers that pass it were silently getting the
      // 4 m dense belt, i.e. ~4x the trees they asked for. along() still
      // quantises to whole nodes (round(stepM / 4)), so the honest grid is
      // multiples of 4 m: spacing 15 → 16 m, spacing 24 → 24 m.
      const step = opts.spacing != null ? Math.max(ds, opts.spacing) : 7 - dens * 4;
      // opts.crown:"lobed" is shorthand for treeOptions:{crown:"lobed"}; opts.palmFrac (default 0) turns
      // that share of the line into palms (frond colour = opts.palmCol || col2).
      const treeOpts = opts.treeOptions || (opts.crown === "lobed" ? { crown: "lobed" } : null);
      const detailed = treeOpts && treeOpts.crown === "lobed" ? treeOpts : null;
      const palmFrac = opts.palmFrac > 0 ? Math.min(1, opts.palmFrac) : 0;
      const palmCol = opts.palmCol || treeCol;
      const limit = detailed && detailed.maxDetailed !== undefined ? detailed.maxDetailed : 30;
      let accepted = 0;
      ctx.along(s0, s1, step, (k) => {
        const s = hash(k * 4.3 + side * 1.1);
        const h = hMin + s * (hMax - hMin);
        const isPalm = palmFrac > 0 && hash(k * 2.3 + side * 3.7) < palmFrac;
        const isPine = !isPalm && hash(k * 6.7 + side * 0.7) < pineFrac;
        const canopy = canopyR(isPalm ? "palm" : isPine ? "pine" : "broad", h);
        // dist so the canopy's inner edge sits `gap` beyond the road edge
        const dist = gap + canopy;
        // stagger a back row slightly for depth on the densest treelines
        const back = (dens > 0.6 && hash(k * 8.9 + side) < 0.4) ? canopy * 1.4 : 0;
        const d = clearTreeDist(k, side, dist + back, canopy);
        if (d == null) return;
        // density (EXTREME): a deeper third row behind the edge, broadleaf only, through the same guards.
        if (DF.density && !isPalm && hash(k * 3.3 + side * 9.1) < 0.6) {
          const d3 = clearTreeDist(k, side, dist + canopy * 2.8, canopy);
          if (d3 != null) tree(k, side, d3, h * (0.9 + hash(k * 1.9 + side) * 0.25), treeCol);
        }
        if (isPalm) palm(k, side, d, h, palmCol);
        else if (isPine) pine(k, side, d, h, pineCol);
        else if (detailed && Number.isInteger(limit) && limit > 0 && limit <= 60 && accepted < limit) {
          const result = tree(k, side, d, h, treeCol, detailed);
          if (result === true) accepted++;
          else if (result === false) tree(k, side, d, h, treeCol);
        } else tree(k, side, d, h, treeCol);
      });
    };
    const bush = (k, side, dist, col, opts) => {
      const bform = (opts && opts.form) || "clump";
      const p = anchor(k, side, dist), b = [p.r, p.u, p.t];
      if (SceneryGuards.refuseOnRoad(ctx, "bush", p.c[0], p.c[2], 2, () => `bush SUPPRESSED at k=${k} side=${side}: dist=${dist}`)) {
        return;
      }
      // Nominal envelope: lobes are radius ~1.1-2.0 spread over a ~0.6-1.1 m
      // offset, standing 2.2-3.2 m tall. A bush takes no size argument, so this
      // is the clump's typical extent rather than a measured bound.
      const rec = ctx.note("bush", [p.c[0], p.c[1] + 1.4, p.c[2]], [3, 2.8, 3], { k, side });
      // A bush whose every cone the guards refused drew nothing: take its record back (#12423 E2).
      let landed = false;
      const done = () => { out._mat = previousMat; if (!landed && ctx.unnote) ctx.unnote(rec); };
      const bc = col || [0.20, 0.38, 0.18];
      const c2 = [bc[0] * 0.90, bc[1] * 0.94, bc[2] * 0.88];
      const jh = hash(k * 4.3 + side * 2.1 + dist);
      let lobes = (opts && opts.lobes) || (jh < 0.4 ? 2 : 3);   // most clumps 2-3 lobes
      if (DF.density) lobes++;   // EXTREME: one more lobe, rounder sections (below)
      // Understorey is foliage too: inheriting FLAT from the caller makes
      // clumps shade as solid props and misclassifies natural crown overlap.
      const previousMat = out._mat;
      out._mat = MAT.FOLIAGE;
      if (bform === "agave") {
        // Spiky rosette — desert circuits need something that is not a blob.
        for (let i = 0; i < 6; i++) {
          const ang = i / 6 * 6.2832;
          const tip = vadd(vadd(vadd(p.c, p.u, 1.5), p.r, Math.cos(ang) * 1.3), p.t, Math.sin(ang) * 1.3);
          if (addCone(out, vadd(p.c, p.u, 0.2), 0.34, 1.9, bc, 4,
            [p.r, norm([tip[0] - p.c[0], 1.3, tip[2] - p.c[2]]), p.t]) !== false) landed = true;
        }
        done();
        return;
      }
      if (bform === "grass") { lobes = 1; }   // a single low tussock
      for (let i = 0; i < lobes; i++) {
        const lh = hash(k * 5.9 + side * 3.3 + dist + i * 1.7);
        const ang = (i / lobes + lh * 0.3) * 6.2832;
        const off = lobes > 1 ? 0.6 + lh * 0.5 : 0;
        const lx = Math.cos(ang) * off, lz = Math.sin(ang) * off;
        const lc = vadd(vadd(p.c, p.r, lx), p.t, lz);
        const rad = (1.1 + lh * 0.9) * (lobes > 1 ? 0.82 : 1.15);
        if (addCone(out, vadd(lc, p.u, -0.3 + lh * 0.1), rad, 2.2 + lh * 1.0, i === 0 ? bc : c2, DF.density ? 9 : 6, b) !== false) landed = true;
      }
      done();
    };

    return { anchor, groundUnder, pine, tree, palm, conifer,
             cypress, stonePine, broadleafFall, acacia, plane,
             peak, mountain, ridge,
             crowdBank, grandstand, grandstandEx, spectatorHill, bush, hedge, forestEdge,
             canopyR, forestEdgeNow, deferredFoliage, treeInFootprint };
  }

  return { create };
})();
Object.freeze(SceneryNature);
