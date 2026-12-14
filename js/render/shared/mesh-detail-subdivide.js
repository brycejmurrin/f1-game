/* Apex 26 — MeshDetailSubdivide: the Loop and modified-Butterfly body of MeshDetail.subdivide (creases, corners, limit, keepBounds).
 * Moved verbatim out of mesh-detail.js. Shared helpers (geomOf, edge maps, crease sets, normals, bbox) stay
 * there and arrive through create(deps); nothing here is a second copy.
 * Lazy: LAZY_TRACK_BUILD and TRACK_VM, immediately before mesh-detail.js (eval-time read).
 */
"use strict";

const MeshDetailSubdivide = (function () {
  function create(deps) {
    const {
      NRM, TAU, vcount, names, geomOf, clean, withoutAttr, geomTris,
      buildEdges, findEdge, sharpFor, creases, normals, vertexCorners,
    } = deps;

    function thirdOf(tri, f, a, b) { const o = f * 3; for (let k = 0; k < 3; k++) { const x = tri[o + k]; if (x !== a && x !== b) return x; } return a; }

    // ---------- subdivision ----------

    function loopBeta(n) { const c = 0.375 + 0.25 * Math.cos(TAU / n); return (0.625 - c * c) / n; }

    function zorinWeights(K) {
      if (K === 3) return [5 / 12, -1 / 12, -1 / 12];
      if (K === 4) return [3 / 8, 0, -1 / 8, 0];
      const w = new Array(K);
      for (let j = 0; j < K; j++) w[j] = (0.25 + Math.cos(TAU * j / K) + 0.5 * Math.cos(2 * TAU * j / K)) / K;
      return w;
    }
    const _zw = new Map();
    function zw(K) { let w = _zw.get(K); if (!w) { w = zorinWeights(K); _zw.set(K, w); } return w; }

    // Per-vertex accumulations the vertex rules read.
    function vertexSums(E, nG, P, sharp) {
      const sum = new Float64Array(nG * 3), val = new Uint32Array(nG), csum = new Float64Array(nG * 3);
      const cn = new Uint32Array(nG), cs = new Float64Array(nG), open = new Uint8Array(nG);
      const cnb = new Int32Array(nG * 2).fill(-1);
      for (let e = 0; e < E.count; e++) {
        const a = E.eA[e], b = E.eB[e];
        for (let k = 0; k < 3; k++) { sum[a * 3 + k] += P[b * 3 + k]; sum[b * 3 + k] += P[a * 3 + k]; }
        val[a]++; val[b]++;
        if (E.eFc[e] !== 2) { open[a] = 1; open[b] = 1; }
        if (sharp[e] > 0) {
          for (let k = 0; k < 3; k++) { csum[a * 3 + k] += P[b * 3 + k]; csum[b * 3 + k] += P[a * 3 + k]; }
          if (cn[a] < 2) cnb[a * 2 + cn[a]] = b;
          if (cn[b] < 2) cnb[b * 2 + cn[b]] = a;
          cn[a]++; cn[b]++; cs[a] += sharp[e]; cs[b] += sharp[e];
        }
      }
      return { sum, val, csum, cn, cs, open, cnb };
    }

    function loopEven(nG, P, V, corner, out) {
      for (let v = 0; v < nG; v++) {
        const n = V.val[v], o = v * 3;
        if (n === 0 || corner[v]) { out[o] = P[o]; out[o + 1] = P[o + 1]; out[o + 2] = P[o + 2]; continue; }
        const be = loopBeta(n), w = 1 - n * be;
        let sx = w * P[o] + be * V.sum[o], sy = w * P[o + 1] + be * V.sum[o + 1], sz = w * P[o + 2] + be * V.sum[o + 2];
        const c = V.cn[v];
        if (c >= 2) {
          let rx, ry, rz;
          if (c === 2) { rx = 0.75 * P[o] + 0.125 * V.csum[o]; ry = 0.75 * P[o + 1] + 0.125 * V.csum[o + 1]; rz = 0.75 * P[o + 2] + 0.125 * V.csum[o + 2]; }
          else { rx = P[o]; ry = P[o + 1]; rz = P[o + 2]; }
          const vs = V.cs[v] / c;
          if (vs >= 1) { sx = rx; sy = ry; sz = rz; }
          else { sx += (rx - sx) * vs; sy += (ry - sy) * vs; sz += (rz - sz) * vs; }
        }
        out[o] = sx; out[o + 1] = sy; out[o + 2] = sz;
      }
    }

    function loopOdd(E, tg, P, sharp, nG, out) {
      for (let e = 0; e < E.count; e++) {
        const a = E.eA[e] * 3, b = E.eB[e] * 3, o = (nG + e) * 3, s = sharp[e];
        const mx = 0.5 * (P[a] + P[b]), my = 0.5 * (P[a + 1] + P[b + 1]), mz = 0.5 * (P[a + 2] + P[b + 2]);
        if (s >= 1 || E.eFc[e] !== 2) { out[o] = mx; out[o + 1] = my; out[o + 2] = mz; continue; }
        const c = thirdOf(tg, E.eF0[e], E.eA[e], E.eB[e]) * 3, d = thirdOf(tg, E.eF1[e], E.eA[e], E.eB[e]) * 3;
        let lx = 0.375 * (P[a] + P[b]) + 0.125 * (P[c] + P[d]);
        let ly = 0.375 * (P[a + 1] + P[b + 1]) + 0.125 * (P[c + 1] + P[d + 1]);
        let lz = 0.375 * (P[a + 2] + P[b + 2]) + 0.125 * (P[c + 2] + P[d + 2]);
        if (s > 0) { lx += (mx - lx) * s; ly += (my - ly) * s; lz += (mz - lz) * s; }
        out[o] = lx; out[o + 1] = ly; out[o + 2] = lz;
      }
    }

    // Ordered one-ring of v starting at neighbour b (CCW by triangle winding) into ring[]; K or -1 if not a disc.
    function ringOf(VC, tg, v, b, K, ring) {
      let cur = b;
      for (let i = 0; i < K; i++) {
        ring[i] = cur;
        let nx = -1;
        for (let j = VC.start[v]; j < VC.start[v + 1]; j++) {
          const c = VC.list[j], base = c - (c % 3), k = c % 3;
          if (tg[base + (k + 1) % 3] === cur) { nx = tg[base + (k + 2) % 3]; break; }
        }
        if (nx < 0) return -1;
        cur = nx;
      }
      return cur === b ? K : -1;
    }

    function butterflyOdd(E, tg, P, sharp, nG, V, corner, out) {
      const VC = vertexCorners(tg, nG);
      const ra = new Int32Array(64), rb = new Int32Array(64);
      const acc = [0, 0, 0];
      function crossOuter(v, other, k) { // the far point beyond v along its crease, or the reflection 2v - other
        if (V.cn[v] === 2 && !corner[v]) {
          const w = V.cnb[v * 2] === other ? V.cnb[v * 2 + 1] : V.cnb[v * 2];
          if (w >= 0) return P[w * 3 + k];
        }
        return 2 * P[v * 3 + k] - P[other * 3 + k];
      }
      function stencil(v, other, K, ring, wgt) { // 3/4 v + Σ s_j ring_j (Zorin), accumulated × wgt
        const s = zw(K);
        for (let k = 0; k < 3; k++) acc[k] += wgt * 0.75 * P[v * 3 + k];
        for (let j = 0; j < K; j++) { const r = ring[j] * 3, wj = wgt * s[j]; acc[0] += wj * P[r]; acc[1] += wj * P[r + 1]; acc[2] += wj * P[r + 2]; }
      }
      for (let e = 0; e < E.count; e++) {
        const a = E.eA[e], b = E.eB[e], o = (nG + e) * 3;
        if (sharp[e] > 0 || E.eFc[e] !== 2) {
          for (let k = 0; k < 3; k++) out[o + k] = (9 * (P[a * 3 + k] + P[b * 3 + k]) - crossOuter(a, b, k) - crossOuter(b, a, k)) / 16;
          continue;
        }
        const okA = V.cn[a] === 0 && !V.open[a] && V.val[a] <= 64 ? ringOf(VC, tg, a, b, V.val[a], ra) : -1;
        const okB = V.cn[b] === 0 && !V.open[b] && V.val[b] <= 64 ? ringOf(VC, tg, b, a, V.val[b], rb) : -1;
        acc[0] = acc[1] = acc[2] = 0;
        if (okA === 6 && okB === 6) {
          // regular 8-point butterfly (w = 0): ra[1], ra[5] are the two opposite vertices; ra[2], ra[4], rb[2], rb[4] the wings
          for (let k = 0; k < 3; k++) {
            acc[k] = 0.5 * (P[a * 3 + k] + P[b * 3 + k]) + 0.125 * (P[ra[1] * 3 + k] + P[ra[5] * 3 + k])
              - 0.0625 * (P[ra[2] * 3 + k] + P[ra[4] * 3 + k] + P[rb[2] * 3 + k] + P[rb[4] * 3 + k]);
          }
        } else if (okA > 0 && okB > 0) {
          if (okA !== 6 && okB !== 6) { stencil(a, b, okA, ra, 0.5); stencil(b, a, okB, rb, 0.5); }
          else if (okA !== 6) stencil(a, b, okA, ra, 1);
          else stencil(b, a, okB, rb, 1);
        } else if (okA > 0) stencil(a, b, okA, ra, 1);
        else if (okB > 0) stencil(b, a, okB, rb, 1);
        else for (let k = 0; k < 3; k++) acc[k] = 0.5 * (P[a * 3 + k] + P[b * 3 + k]);
        out[o] = acc[0]; out[o + 1] = acc[1]; out[o + 2] = acc[2];
      }
    }

    function loopLimit(nG, P, V, corner) {
      const out = new Float64Array(nG * 3);
      for (let v = 0; v < nG; v++) {
        const n = V.val[v], o = v * 3, c = V.cn[v];
        if (n === 0 || corner[v] || c >= 3) { out[o] = P[o]; out[o + 1] = P[o + 1]; out[o + 2] = P[o + 2]; continue; }
        if (c === 2 && V.cs[v] / c >= 1) {
          for (let k = 0; k < 3; k++) out[o + k] = (2 / 3) * P[o + k] + (1 / 6) * V.csum[o + k];
          continue;
        }
        const be = loopBeta(n), chi = 1 / (3 / (8 * be) + n);
        for (let k = 0; k < 3; k++) out[o + k] = (1 - n * chi) * P[o + k] + chi * V.sum[o + k];
      }
      return out;
    }

    // subdivide(mesh, { levels = 1, scheme = "loop" | "butterfly", creases (set | angle), corners: [vertex],
    //   limit, keepBounds, eps }) → mesh (+ .creases: the child crease set, + nrm when the input had one).
    function subdivide(m0, opts) {
      const o = opts || {};
      const levels = o.levels == null ? 1 : Math.max(0, o.levels | 0);
      const scheme = o.scheme || "loop";
      if (scheme !== "loop" && scheme !== "butterfly") throw new Error("MeshDetail.subdivide: scheme " + scheme);
      const hadNrm = !!(m0.attrs && m0.attrs[NRM]);
      const G0 = geomOf(m0, o.eps);
      let m = clean(withoutAttr(m0, NRM), G0.gOf);
      let gOf = G0.gOf, nG = G0.nG, gPos = G0.gPos;
      let idx = m.indices, nV = vcount(m);
      let A = {};
      for (const k of names(m)) A[k] = m.attrs[k];
      let tg = geomTris(idx, gOf);
      let E = buildEdges(tg, nG);
      let sharp = sharpFor(m, gOf, E, o.creases, o.eps);
      let corner = new Uint8Array(nG);
      if (o.corners) for (const v of o.corners) if (v < gOf.length) corner[gOf[v]] = 1;

      for (let L = 0; L < levels; L++) {
        const V = vertexSums(E, nG, gPos, sharp);
        const nG2 = nG + E.count;
        const P2 = new Float64Array(nG2 * 3);
        if (scheme === "loop") { loopEven(nG, gPos, V, corner, P2); loopOdd(E, tg, gPos, sharp, nG, P2); }
        else { P2.set(gPos.subarray(0, nG * 3)); butterflyOdd(E, tg, gPos, sharp, nG, V, corner, P2); }
        // attribute level: one new vertex per attribute edge (a seam edge gets one per side)
        const AE = buildEdges(idx, nV);
        const nV2 = nV + AE.count;
        const gOf2 = new Uint32Array(nV2);
        gOf2.set(gOf);
        for (let c = 0; c < idx.length; c++) gOf2[nV + AE.cornerEdge[c]] = nG + E.cornerEdge[c];
        const A2 = {};
        for (const k of Object.keys(A).sort()) {
          const a = A[k], s = a.size, Ctor = a.id ? a.data.constructor : Float32Array;
          const d = new Ctor(nV2 * s);
          d.set(a.data);
          for (let e = 0; e < AE.count; e++) {
            const u = AE.eA[e], w = AE.eB[e], to = (nV + e) * s;
            if (a.id) for (let j = 0; j < s; j++) d[to + j] = a.data[u * s + j];   // carried from the lower index
            else for (let j = 0; j < s; j++) d[to + j] = 0.5 * (a.data[u * s + j] + a.data[w * s + j]);
          }
          A2[k] = { data: d, size: s, id: a.id };
        }
        const T = idx.length / 3, idx2 = new Uint32Array(T * 12);
        for (let t = 0; t < T; t++) {
          const u0 = idx[t * 3], u1 = idx[t * 3 + 1], u2 = idx[t * 3 + 2];
          const m01 = nV + AE.cornerEdge[t * 3], m12 = nV + AE.cornerEdge[t * 3 + 1], m20 = nV + AE.cornerEdge[t * 3 + 2];
          const q = t * 12;
          idx2[q] = u0; idx2[q + 1] = m01; idx2[q + 2] = m20;
          idx2[q + 3] = m01; idx2[q + 4] = u1; idx2[q + 5] = m12;
          idx2[q + 6] = m20; idx2[q + 7] = m12; idx2[q + 8] = u2;
          idx2[q + 9] = m01; idx2[q + 10] = m12; idx2[q + 11] = m20;
        }
        // children of every sharp edge, sharpness - 1
        const ca = [], cb = [], cs = [];
        for (let e = 0; e < E.count; e++) {
          const s = sharp[e];
          if (!(s > 0) || E.eFc[e] !== 2) continue;   // fc ≠ 2 edges are re-derived as ∞ from topology
          const ns = s - 1;
          if (ns <= 0) continue;
          ca.push(E.eA[e], nG + e); cb.push(nG + e, E.eB[e]); cs.push(ns, ns);
        }
        const corner2 = new Uint8Array(nG2); corner2.set(corner);
        gOf = gOf2; nG = nG2; gPos = P2; idx = idx2; nV = nV2; A = A2; corner = corner2;
        tg = geomTris(idx, gOf);
        E = buildEdges(tg, nG);
        sharp = new Float64Array(E.count);
        for (let i = 0; i < ca.length; i++) { const e = findEdge(E, ca[i], cb[i]); if (e >= 0 && cs[i] > sharp[e]) sharp[e] = cs[i]; }
        for (let e = 0; e < E.count; e++) if (E.eFc[e] !== 2) sharp[e] = Infinity;
      }
      if (o.limit && scheme === "loop") gPos = loopLimit(nG, gPos, vertexSums(E, nG, gPos, sharp), corner);
      const P = new Float32Array(nV * 3);
      for (let u = 0; u < nV; u++) { const g = gOf[u] * 3; P[u * 3] = gPos[g]; P[u * 3 + 1] = gPos[g + 1]; P[u * 3 + 2] = gPos[g + 2]; }
      // bounds of the surface the input's (cleaned) triangles reference: stray vertices do not count (#11837 R3)
      if (o.keepBounds) rescaleTo(P, refBox(m0.positions, m.indices), refBox(P, idx));
      let out = { positions: P, indices: idx, attrs: A };
      let cIdx = idx, cKeep = null;
      if (hadNrm) {
        // pre-clean with normals' own weld (exact) so its clean is a no-op and corners map 1:1 onto its output
        const gq = geomOf(out).gOf, T = idx.length / 3;
        cKeep = new Int32Array(T);
        let nk = 0;
        for (let t = 0; t < T; t++) {
          const a = gq[idx[t * 3]], b = gq[idx[t * 3 + 1]], c = gq[idx[t * 3 + 2]];
          cKeep[t] = a === b || b === c || a === c ? -1 : nk++;
        }
        if (nk < T) {
          cIdx = new Uint32Array(nk * 3);
          for (let t = 0; t < T; t++) if (cKeep[t] >= 0) cIdx.set(idx.subarray(t * 3, t * 3 + 3), cKeep[t] * 3);
          out = { positions: P, indices: cIdx, attrs: A };
        }
      }
      // crease set of the output, named by the corners of a face on each sharp edge: an index edge of cIdx, and
      // (normals keeps triangle order) of the normals output too, which re-indexes per wedge (#11837 R1)
      const cc = [], csh = [];
      for (let e = 0; e < E.count; e++) {
        if (!(sharp[e] > 0)) continue;
        let f = E.eF0[e];
        if (cKeep && cKeep[f] < 0) f = E.eF1[e] >= 0 && cKeep[E.eF1[e]] >= 0 ? E.eF1[e] : -1;
        if (f < 0) continue;
        const nf = (cKeep ? cKeep[f] : f) * 3;
        cc.push(nf + cornerK(tg, f, E.eA[e]), nf + cornerK(tg, f, E.eB[e])); csh.push(sharp[e]);
      }
      const cset = creases(cc.map((c) => cIdx[c]), csh);
      if (hadNrm) {
        out = normals(out, { creases: cset, creaseAngle: o.creaseAngle != null ? o.creaseAngle : 180 });
        for (let i = 0; i < cc.length; i++) cset.pairs[i] = out.indices[cc[i]];
      }
      out.creases = cset;
      return out;
    }

    function cornerK(tg, f, v) { const o = f * 3; return tg[o] === v ? 0 : tg[o + 1] === v ? 1 : 2; }

    function refBox(P, I) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < I.length; i++) for (let k = 0, o = I[i] * 3; k < 3; k++) { const v = P[o + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
      return { min: mn, max: mx };
    }

    function rescaleTo(P, want, have) {
      for (let k = 0; k < 3; k++) {
        const eh = have.max[k] - have.min[k], ew = want.max[k] - want.min[k];
        const s = eh > 0 ? ew / eh : 1;
        for (let i = k; i < P.length; i += 3) P[i] = want.min[k] + (P[i] - have.min[k]) * s;
      }
    }

    return { subdivide };
  }
  return { create };
})();
Object.freeze(MeshDetailSubdivide);
