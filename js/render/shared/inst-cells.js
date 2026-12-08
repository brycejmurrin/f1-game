/* Apex 26 — InstCells: shared cell-set key cache for GLX + WGX + TLX cullInstances.
 * The pack uploaded for an instanced batch is a deterministic function of the
 * surviving cell set (docs/notes/PERF-FINDINGS 2c). When the set is unchanged
 * across frames, every backend skips the copy loop and the buffer upload.
 * Plane-equality fast paths and the per-backend pack/upload stay local.
 */
"use strict";

const InstCells = (function () {
  // ON by default; apex26.instCellCache=0 is the escape hatch (GLX parity).
  let _enabled = true;
  try { if (localStorage.getItem("apex26.instCellCache") === "0") _enabled = false; } catch (_) { /* no storage */ }
  let groupCache = null;
  try {
    const labs = new URLSearchParams(location.search).get("lab");
    if (labs && labs.split(",").includes("instCellGroups")) groupCache = new WeakMap();
  } catch (_) { /* no URL in the VM runners */ }
  const GROUP_SIZE = 8;

  function enabled() { return _enabled; }

  function bounds(cells, start, end) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const cell = cells[i];
      for (let axis = 0; axis < 3; axis++) {
        mn[axis] = Math.min(mn[axis], cell.mn[axis]);
        mx[axis] = Math.max(mx[axis], cell.mx[axis]);
      }
    }
    return { start, end, mn, mx, check: false };
  }

  function horizontalSpan(box) {
    return Math.max(box.mx[0] - box.mn[0], box.mx[2] - box.mn[2]);
  }

  function groupsFor(cells) {
    const cached = groupCache.get(cells);
    if (cached !== undefined) return cached;
    const limit = horizontalSpan(bounds(cells, 0, cells.length)) * 0.5;
    const groups = [];
    let covered = 0;
    for (let start = 0; start < cells.length; start += GROUP_SIZE) {
      const group = bounds(cells, start, Math.min(start + GROUP_SIZE, cells.length));
      // A dispersed window adds a parent check ahead of nearly every leaf.
      // Keep those windows flat, and use grouping only if it covers most cells.
      group.check = group.end - start === GROUP_SIZE && horizontalSpan(group) < limit;
      if (group.check) covered += GROUP_SIZE;
      groups.push(group);
    }
    const selected = covered * 2 > cells.length ? groups : null;
    groupCache.set(cells, selected);
    return selected;
  }

  /** Fill ks[0..kN) with indices of cells whose AABB survives the frustum and optional radial/fog budget. Returns kN. */
  function collectVisible(planes, cells, ks, aabbInFrustum, eye, cd, fog, allowGroups = false) {
    const radial = !!eye && (cd > 0 || !!(fog && fog[0] > 0));
    const groups = groupCache && allowGroups && cells.length >= GROUP_SIZE * 4 ? groupsFor(cells) : null;
    let kN = 0;
    for (let gi = 0, gn = groups ? groups.length : 1; gi < gn; gi++) {
      const group = groups && groups[gi];
      if (group && group.check) {
        if (!aabbInFrustum(planes, group.mn, group.mx)) continue;
        if (radial && Frustum.radialCulled(group.mn, group.mx, eye[0], eye[1], eye[2], cd, fog)) continue;
      }
      // Never reorder the survivors. The resident instance bytes, prefix
      // reuse and dropped-head reuse all depend on their original order.
      for (let ci = group ? group.start : 0, cn = group ? group.end : cells.length; ci < cn; ci++) {
        const c = cells[ci];
        if (!aabbInFrustum(planes, c.mn, c.mx)) continue;
        if (radial && Frustum.radialCulled(c.mn, c.mx, eye[0], eye[1], eye[2], cd, fog)) continue;
        ks[kN++] = ci;
      }
    }
    return kN;
  }

  // These scalars describe the SAME physical pack as _cullPlanes. Never update
  // either snapshot on a cell-key hit: a newer eye with older planes could
  // otherwise claim a combination that never produced the resident bytes.
  function sameRadial(batch, eye, cd, fog) {
    const s = batch._cullRadial;
    if (!s) return false;
    const active = !!eye && (cd > 0 || !!(fog && fog[0] > 0));
    if (!active) return s[6] === 0;   // moving an eye cannot alter an inactive budget
    return s[6] === 1 && s[0] === eye[0] && s[1] === eye[1] && s[2] === eye[2]
      && s[3] === (cd || 0) && s[4] === (fog ? fog[0] : 0) && s[5] === (fog ? fog[1] : 0);
  }
  function recordRadial(batch, eye, cd, fog) {
    const s = batch._cullRadial || (batch._cullRadial = new Float64Array(7));
    const active = !!eye && (cd > 0 || !!(fog && fog[0] > 0));
    s[6] = active ? 1 : 0;
    if (!active) return;
    s[0] = eye[0]; s[1] = eye[1]; s[2] = eye[2];
    s[3] = cd || 0; s[4] = fog ? fog[0] : 0; s[5] = fog ? fog[1] : 0;
  }

  // The six frustum planes equal the snapshot the resident pack was built from
  // (GLX + TLX cullInstances fast path, #9283 m2; WGX keeps its copy, D-049).
  function samePlanes(batch, planes) {
    const s = batch._cullPlanes;
    for (let pi = 0, po = 0; pi < 6; pi++) {
      const p = planes[pi];
      for (let k = 0; k < 4; k++, po++) if (s[po] !== p[k]) return false;
    }
    return true;
  }
  // Env-probe draw-distance cap, metres (GLX + TLX; docs/PERF-FINDINGS.md, tools/gfx/chunk-reach.cjs).
  const ENV_CULL_M = 150;

  /** Scratch Int32Array on the batch, grown to at least cn. */
  function scratchKeys(batch, cn) {
    let ks = batch._cellKeyScratch;
    if (!ks || ks.length < cn) ks = batch._cellKeyScratch = new Int32Array(cn);
    return ks;
  }

  /** True when batch._cellKey matches ks[0..kN). */
  function sameKey(batch, ks, kN) {
    const res = batch._cellKey;
    if (!res || batch._cellKeyN !== kN) return false;
    for (let i = 0; i < kN; i++) if (res[i] !== ks[i]) return false;
    return true;
  }

  /** Record the cell set that produced the bytes now resident. */
  function recordKey(batch, ks, kN) {
    // Each caller has finished packing from scratchKeys. Keep those indices as
    // the resident snapshot and reuse the previous snapshot for the next sweep.
    batch._cellKeyScratch = batch._cellKey;
    batch._cellKey = ks;
    batch._cellKeyN = kN;
  }

  /** Clear after a non-frustum rewrite (updateInstances). */
  function invalidate(batch) {
    if (batch) batch._cellKeyN = -1;
  }

  // Only private mirror views call this. The previous pass must have drawn
  // this batch, and a cull snapshot must still describe its resident bytes.
  // A zero-count pack is just as reusable as a nonempty one.
  function holdMirror(batch, pass, freeze) {
    const previous = batch._mirrorCullPass;
    batch._mirrorCullPass = pass;
    return freeze && previous === pass - 1 && !!batch._cullPlanes;
  }

  return { enabled, collectVisible, sameRadial, recordRadial, samePlanes, ENV_CULL_M, scratchKeys, sameKey, recordKey, invalidate, holdMirror };
})();
Object.freeze(InstCells);
