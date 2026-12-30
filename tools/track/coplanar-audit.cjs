#!/usr/bin/env node
// coplanar-audit.cjs — SAME-FACING coplanar faces, the z-fighting detector.
// @doc Z-fighting detector — same-facing coplanar faces (`dot ≥ 0.999`); `--gate` ratchets against `coplanar-baseline.json`.
// @skill scenery-dress
//
// Sibling to clip-audit.cjs, and deliberately NOT a flag on it: clip-audit
// measures interpenetration DEPTH and two of its filters are actively wrong here.
//   * DEPTH_MIN = 0.5 discards everything shallower as `shallow` — but z-fighting
//     lives at penetration ~= 0, precisely that bucket. On Qatar clip-audit
//     reports severe:1 while carrying shallow:107 / separated:55.
//   * ADJ = 8 (emission-order "same assembly") must NOT be reused. On Qatar most
//     coplanar pairs ARE q-adjacent — including the pit-wall/pit-garage pair this
//     tool was written to find. "Same assembly" means benign for interpenetration
//     and is exactly where the defect lives for coplanarity.
//
// THE LOAD-BEARING IDEA: only SAME-FACING coplanarity can fight.
//
// gl.enable(CULL_FACE) + cullFace(BACK) is on (js/render/glx/glx.js, GL state setup) and
// addBox reverses winding so the OUTWARD face survives (js/track/core/geom.js addBox).
// So for an ANTI-parallel coplanar pair — a window pane's inner face against the
// wall it sits on, a stacked mass section, an abutting terrace facade, a kerb on
// terrain — exactly one face is ever rasterised, and it cannot fight. Gating on
// dot(nA,nB) >= 0.999 removes that entire legitimate population BY CONSTRUCTION
// rather than by heuristics: the renderer already tells us which touches are
// benign. What remains is two faces pointing the same way at the same depth,
// both drawn, both writing depth.
//
// Severity is reported as a DISTANCE, not a millimetre count: the range beyond
// which the pair starts to fight, from the depth buffer's own resolution. That
// re-derives itself if js/game.js ever changes the near/far planes — the drift
// that produces this bug class in the first place.
//
// Usage:
//   node tools/track/coplanar-audit.cjs <trackId> [--why]
//   node tools/track/coplanar-audit.cjs --all [--json] [--gate]
//   node tools/track/coplanar-audit.cjs --all --json --both   # default + overhead, one build each
//   flags: --gap <m>  --area <m2>  --fight <m>  --horizontal  --flat  --overhead
//
// --flat: horizontal faces ONLY (|n.y| >= 0.5) — the population --horizontal
// adds over the default mode. Ratcheted per circuit by tools/track/ground-audit.cjs
// against tests/data/scenery-audit-baseline.json (`flatCoplanar`).
//
// No plane is skipped for its size (stats.swept counts the ones paired by a sweep).
// A DOWNWARD pair with solid terrain over one whole face is dropped and counted in
// stats.buriedUnder: no camera is under the ground (#15396).
//
// --overhead: ONLY the horizontal faces of OVERHEAD structures (bridges, gates,
// gantries, tunnel roofs) — faces whose centre stands more than OVERHEAD_CLEAR
// above the road and within hw + OVERHEAD_LAT of it, up- or down-facing. The
// default mode skips every |n.y| >= 0.5 face, and --horizontal over the whole
// scene drowns in ground-level prop tops (madrid 4 -> 109, monaco 4 -> 58), so
// a deck soffit drawn in the same plane as its deck's underside went unseen
// (madrid, 2026-09-24: two bridges, 0.0 mm, 216 and 203 m2, flickering overhead
// while a car drove under them). The gate for this mode is ZERO fleet-wide.

"use strict";

// Every flag main() reads; --help prints them all and an unknown one is a usage error (exit 2, #8055 S5).
const KNOWN_FLAGS = ["--all", "--json", "--gate", "--why", "--raw", "--site", "--both", "--gap", "--area", "--fight", "--maxdim",
  "--horizontal", "--flat", "--overhead"];
const USAGE = `Usage: node tools/track/coplanar-audit.cjs <trackId>… | --all  [flags]
Z-fighting detector — same-facing coplanar faces (\`dot ≥ 0.999\`); \`--gate\` ratchets against \`coplanar-baseline.json\`.
  --all            every circuit (APEX_CIRCUITS narrows it)
  --json           one JSON document on stdout; json keys: [{ id, pairs, spots, stats }] one row per circuit
  --gate           exit 1 when a circuit's spots exceed tools/track/coplanar-baseline.json
  --why            second pass naming the emitting call sites (text only, not with --json)
  --raw            with --why: the top 3 raw stacks by area; --site <substr> narrows them to one call site
  --both           with --json: default and --overhead sweeps from one build; json keys: { default, overhead } (rows as above)
  --gap <m> --area <m2> --fight <m> --maxdim <m>   thresholds (positive numbers)
  --horizontal     also horizontal faces   --flat  horizontal faces only   --overhead  overhead structures' horizontal faces only
--help prints this and exits 0.`;
if (require.main === module && process.argv.slice(2).some((a) => a === "--help" || a === "-h" || a === "help")) {
  console.log(USAGE);
  process.exit(0);
}
if (require.main === module) {
  const bad = process.argv.slice(2).filter((a) => a.startsWith("--") && !KNOWN_FLAGS.includes(a.replace(/=.*/, "")));
  if (bad.length) { console.error(`coplanar-audit: unknown flag(s) ${bad.join(" ")}\n\n${USAGE}`); process.exit(2); }
}
const fs = require("fs");
const path = require("path");
const { buildContext, shipped, primKey, ROOT, RAW_FRAME } = require("../lib/track-build-vm.cjs");
const { shoelaceSum } = require("../lib/geo-trace.cjs");

// Local site formatter — deliberately NOT track-build-vm's siteOf, which strips
// the parenthesised location. For coplanarity the file:line IS the finding: two
// faces at the same depth are only actionable once you know which two lines put
// them there, and "buildProps < build" names every prop in the game.
function site(stack) {
  const fr = (stack || "?").split("  <-  ")
    .map((f) => {
      const m = /^(\S+)\s+\((.*)\)$/.exec(f);
      if (!m) return { fn: f, loc: "" };
      const l = m[2].replace(/^.*\/(js|tools)\//, "");
      return { fn: m[1].replace(/^Object\./, ""), loc: l };
    })
    // Scene-graph plumbing names the replay machinery, never the emitter that
    // wanted a model — walk past it exactly as RAW_FRAME walks past addBox.
    .filter((f) => !RAW_FRAME.test(f.fn) && !/graph\.js/.test(f.loc) &&
                   !/^(instance|replay)$/.test(f.fn));
  if (!fr.length) return "?";
  return fr.slice(0, 2).map((f) => (f.loc ? `${f.fn}@${f.loc}` : f.fn)).join(" < ");
}

// ---------------------------------------------------------------------------
// Tunables. Defaults are the measured values; each is overridable so a number in
// a report can be re-derived rather than taken on trust.

const SAME_FACING = 0.999;   // dot(nA,nB) — the cull-based legitimacy gate
const GAP_MAX = 0.020;       // plane separation worth looking at (m)
const AREA_MIN = 2.0;        // overlap area on the shared plane (m2)
const FIGHT_MAX = 300;       // gate: fights within this distance (m) — the window where surfaces still visibly fight; TrackGeom.MIN_SEP (3 cm) sits above GAP_MAX, so a stagger by it is never a pair
const NEAR_TRACK = 300;      // beyond this, fog+framing make it moot (m)
// --overhead: a face counts when its centre is this far above the nearest road
// node and within hw + OVERHEAD_LAT of it laterally; the gap and area defaults
// shrink to what an underside actually shows (a soffit strip is small).
const OVERHEAD_CLEAR = 3.0;
const OVERHEAD_LAT = 8.0;
const OVERHEAD_GAP = 0.005;
const OVERHEAD_AREA = 0.25;
// Big is not benign here. clip-audit caps primitive span at 25 m because
// landforms are BUILT to interpenetrate — a depth-of-penetration argument. It
// does not carry over: a grandstand wall coplanar with the band inside it is a
// worse fight than a fencepost, not a lesser one, because the fighting area
// scales with the face. Capping at 25 hid Qatar's 2000 m2 stand walls entirely.
// The cap survives only to keep terrain skirts and skyline slabs from drowning
// the report; --maxdim raises it.
const MAX_DIM = 220;
const MAX_FACES = 64;        // per primitive — cones/spheres must not dominate
const PLANAR_TOL = 0.020;    // reject non-planar vertex fans (m)
const SWEEP_ABOVE = 500;     // a bucket past this many faces pairs by a sweep, not all-pairs (never skipped)
const BURIED_MIN = 0.05;     // terrain this far over a downward face hides it (m)
const SPOT = 40;             // spot clustering cell (m), same as clip-audit

// Depth-buffer resolution. 24-bit non-reversed; the cockpit/helmet near plane is
// the worst case (js/game.js `_nearM` — 0.09 for cockpit|helmet since #12203,
// larger otherwise; `farPlane` 900). At 0.09 every gap <= GAP_MAX fights inside
// FIGHT_MAX (2 cm fights from 174 m), so the audit is a plain "no same-facing
// faces within 2 cm" gate; MIN_SEP (3 cm) holds to 213 m (#12290).
const NEAR = 0.09, FAR = 900, DEPTH_BITS = 24;
const depthK = (near) => (1 / near - 1 / FAR) / Math.pow(2, DEPTH_BITS);
// Distance at which a plane gap collapses to one depth unit. gap 0 => 0 => it
// fights everywhere, which is the worst case and sorts first. `near` defaults to
// NEAR; analyse() takes opt.near so a caller can pin an older basis (ground-audit).
const fightDist = (gap, near = NEAR) => Math.sqrt(Math.max(0, gap) / depthK(near));

const ck = (ix, iz) => ix * 4000003 + iz;
const span = (p) => Math.max(p.maxX - p.minX, p.maxY - p.minY, p.maxZ - p.minZ);

// Orthonormal axes for measuring projected face area in square metres.
function planeBasis(n) {
  const up = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let e1 = [n[1] * up[2] - n[2] * up[1], n[2] * up[0] - n[0] * up[2], n[0] * up[1] - n[1] * up[0]];
  const l = Math.hypot(e1[0], e1[1], e1[2]) || 1;
  e1 = [e1[0] / l, e1[1] / l, e1[2] / l];
  const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  return [e1, e2];
}

// Project the original world vertices, retaining cheap bounds for hull clipping.
function projectFace(pos, start, end, normal) {
  const [e1, e2] = planeBasis(normal), pts = [];
  let a1 = Infinity, b1 = -Infinity, a2 = Infinity, b2 = -Infinity;
  for (let v = start; v < end; v += 3) {
    const x = pos[v], y = pos[v + 1], z = pos[v + 2];
    const u = e1[0] * x + e1[1] * y + e1[2] * z;
    const w = e2[0] * x + e2[1] * y + e2[2] * z;
    pts.push(u, w);
    a1 = Math.min(a1, u); b1 = Math.max(b1, u);
    a2 = Math.min(a2, w); b2 = Math.max(b2, w);
  }
  return { u1: [a1, b1], u2: [a2, b2], pts };
}

// ---------------------------------------------------------------------------
// Face extraction. Walk a primitive's [s,e) vertex range and group CONSECUTIVE
// vertices sharing an exactly-equal normal — which is how the emitters write
// (addBox emits 4 verts per face with one normal, emit() k verts per polygon),
// so the grouping is exact and needs no shape re-derivation.
function facesOf(p, pos, nrm) {
  const out = [];
  if (!nrm) return out;
  let i = p.s;
  while (i < p.e && out.length < MAX_FACES) {
    const nx = nrm[i], ny = nrm[i + 1], nz = nrm[i + 2];
    let j = i + 3;
    while (j < p.e && nrm[j] === nx && nrm[j + 1] === ny && nrm[j + 2] === nz) j += 3;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6 && j - i >= 9) {         // >= 3 verts, real normal
      const ux = nx / len, uy = ny / len, uz = nz / len;
      let dMin = Infinity, dMax = -Infinity, dSum = 0, n = 0, cx = 0, cy = 0, cz = 0;
      let mnx = Infinity, mny = Infinity, mnz = Infinity;
      let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
      for (let v = i; v < j; v += 3) {
        const x = pos[v], y = pos[v + 1], z = pos[v + 2];
        const d = ux * x + uy * y + uz * z;
        if (d < dMin) dMin = d; if (d > dMax) dMax = d;
        dSum += d; n++; cx += x; cy += y; cz += z;
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        if (z < mnz) mnz = z; if (z > mxz) mxz = z;
      }
      // A fan whose vertices do not share a plane is not a face.
      if (dMax - dMin <= PLANAR_TOL) {
        const normal = [ux, uy, uz];
        out.push({ pi: p.__i, n: normal, d: dSum / n, c: [cx / n, cy / n, cz / n],
                   mn: [mnx, mny, mnz], mx: [mxx, mxy, mxz], pos, start: i, end: j,
                   ...projectFace(pos, i, j, normal) });
      }
    }
    i = j;
  }
  return out;
}

// Convex hull (monotone chain) of a face's in-plane points. Taken rather than
// trusting emission order: a face group is whatever consecutive vertices shared
// a normal, which is a quad ring for addBox but a fan for emit(), and a clip
// against a mis-ordered ring silently returns nonsense. Computed once per face.
function hullOf(f) {
  if (f.hull) return f.hull;
  const pts = [];
  for (let i = 0; i < f.pts.length; i += 2) pts.push([f.pts[i], f.pts[i + 1]]);
  pts.sort((p, q) => (p[0] - q[0]) || (p[1] - q[1]));
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (src) => {
    const h = [];
    for (const p of src) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  const lower = half(pts), upper = half(pts.slice().reverse());
  return (f.hull = lower.concat(upper));
}

// Sutherland–Hodgman: clip a convex polygon by a convex polygon. Both are
// hulls, so the result is their exact intersection.
function clipPoly(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const cur = input[k], prv = input[(k + input.length - 1) % input.length];
      const sc = side(cur), sp = side(prv);
      if (sc >= 0) {
        if (sp < 0) {
          const t = sp / (sp - sc);
          out.push([prv[0] + (cur[0] - prv[0]) * t, prv[1] + (cur[1] - prv[1]) * t]);
        }
        out.push(cur);
      } else if (sp >= 0) {
        const t = sp / (sp - sc);
        out.push([prv[0] + (cur[0] - prv[0]) * t, prv[1] + (cur[1] - prv[1]) * t]);
      }
    }
  }
  return out;
}

// Overlap area of two coplanar faces, measured in the shared plane's own axes.
//
// THE REAL OVERLAP, not the bounding rectangle. The extents kept by facesOf are
// an AABB of the face IN THE PLANE, and a face rotated within its own plane —
// a ferris-wheel spoke at 30 degrees, a diagonal brace, a canted facade panel —
// has an in-plane AABB far larger than itself. Two such bars crossing near a
// hub reported 1052 m2 of "overlap" for members 0.28 m thick (vegas,
// 2026-09-22): the pair is real, the area was fiction, and a report sorted by
// area put a lattice above a genuinely flush 16 m2 wall. The extents survive as
// the cheap reject — if the rectangles miss, the hulls cannot meet — and the
// exact figure is the intersection of the two convex hulls.
function overlapArea(a, b) {
  // Accepted normals can differ slightly. Independent axes rotate world-space
  // positions about the origin, inventing overlap between distant adjacent panels.
  if (a.n && b.pos && a.n.some((v, i) => v !== b.n[i]))
    b = projectFace(b.pos, b.start, b.end, a.n);
  const o1 = Math.min(a.u1[1], b.u1[1]) - Math.max(a.u1[0], b.u1[0]);
  const o2 = Math.min(a.u2[1], b.u2[1]) - Math.max(a.u2[0], b.u2[0]);
  if (o1 <= 0 || o2 <= 0) return 0;
  if (!a.pts || !b.pts) return o1 * o2;   // pre-hull caller (tests): old behaviour
  const ha = hullOf(a), hb = hullOf(b);
  if (ha.length < 3 || hb.length < 3) return 0;
  return Math.abs(shoelaceSum(clipPoly(ha, hb))) / 2;
}

// Separation of two same-facing faces, point-to-plane both ways, never
// |d_a - d_b|: each d is taken along its face's OWN normal, and SAME_FACING
// admits ~2.5 deg, so 800 m from the origin a 0.1 deg difference moves d by
// ~1.4 m. Vegas 2026-10-15: the neon hoarding and the street-barrier panel,
// parallel faces 1.37 m apart, read as a 0.7 mm fight (#2205), and the same
// error hid real pairs (fleet 107 -> 48 spots). d still buckets candidates.
function planeGap(a, b) {
  return Math.max(Math.abs(a.n[0] * b.c[0] + a.n[1] * b.c[1] + a.n[2] * b.c[2] - a.d),
                  Math.abs(b.n[0] * a.c[0] + b.n[1] * a.c[1] + b.n[2] * a.c[2] - b.d));
}

// Highest terrain-mesh point over (x, z), or null off the mesh / with no mesh.
function terrainOf(track) {
  const m = track.meshes && track.meshes.terrain && track.meshes.terrain.__cap;
  if (!m || !m.idx) return () => null;
  const { pos, idx } = m, C = 8, grid = new Map();
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const x1 = Math.max(pos[a], pos[b], pos[c]), z1 = Math.max(pos[a + 2], pos[b + 2], pos[c + 2]);
    for (let gx = Math.floor(Math.min(pos[a], pos[b], pos[c]) / C); gx <= Math.floor(x1 / C); gx++)
      for (let gz = Math.floor(Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) / C); gz <= Math.floor(z1 / C); gz++) {
        const k = ck(gx, gz), arr = grid.get(k);
        if (arr) arr.push(a, b, c); else grid.set(k, [a, b, c]);
      }
  }
  return (x, z) => {
    const arr = grid.get(ck(Math.floor(x / C), Math.floor(z / C))) || [];
    let best = null;
    for (let i = 0; i < arr.length; i += 3) {
      const a = arr[i], b = arr[i + 1], c = arr[i + 2];
      const ux = pos[b] - pos[a], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vz = pos[c + 2] - pos[a + 2];
      const den = ux * vz - uz * vx;
      if (Math.abs(den) < 1e-9) continue;
      const px = x - pos[a], pz = z - pos[a + 2];
      const s = (px * vz - pz * vx) / den, t = (ux * pz - uz * px) / den;
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const y = pos[a + 1] + s * (pos[b + 1] - pos[a + 1]) + t * (pos[c + 1] - pos[a + 1]);
      if (best === null || y > best) best = y;
    }
    return best;
  };
}

// World points covering a face: its centroid, and rings of its vertices and edge
// midpoints at 1/3, 2/3 and the full outline, so a dip inside a slab is seen.
function undersideSamples(f) {
  const v = [], out = [f.c];
  for (let i = f.start; i < f.end; i += 3) v.push([f.pos[i], f.pos[i + 1], f.pos[i + 2]]);
  v.forEach((p, i) => {
    const n = v[(i + 1) % v.length], mid = p.map((c, k) => (c + n[k]) / 2);
    for (const q of [p, mid]) for (const s of [1 / 3, 2 / 3, 1]) out.push(q.map((c, k) => f.c[k] + (c - f.c[k]) * s));
  });
  return out;
}

// Call visit(a, b) for every pair in one bucket whose boxes meet along the
// bucket's longest world axis. The pad keeps it lossless against all-pairs:
// overlapArea projects along the normal, so overlapping points may stand apart by
// the gap, both faces' PLANAR_TOL, and the tilt between two normals that share a
// 0.01 bin (at most 0.0174 rad) over the face's own size.
function sweepPairs(arr, gap, visit) {
  let axis = 0, longest = -1;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity;
    for (const f of arr) { lo = Math.min(lo, f.mn[k]); hi = Math.max(hi, f.mx[k]); }
    if (hi - lo > longest) { longest = hi - lo; axis = k; }
  }
  const items = arr.map((f) => {
    const pad = gap + PLANAR_TOL + 0.02 * Math.hypot(f.mx[0] - f.mn[0], f.mx[1] - f.mn[1], f.mx[2] - f.mn[2]);
    return { f, lo: f.mn[axis] - pad, hi: f.mx[axis] + pad };
  }).sort((p, r) => p.lo - r.lo);
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length && items[j].lo <= items[i].hi; j++) visit(items[i].f, items[j].f);
}

function analyse(track, prims, opt) {
  const stats = { prims: prims.length, faces: 0, buckets: 0, antiParallel: 0,
                  tooFar: 0, tooSmall: 0, notFighting: 0, buriedUnder: 0, swept: 0 };

  // Centreline proximity — a coarse grid over the track nodes, same idea as
  // clip-audit's NEAR_TRACK gate but wider (a skyline is still on camera).
  const near = (x, z) => {
    for (let k = 0; k < track.n; k++) {
      const dx = x - track.px[k], dz = z - track.pz[k];
      if (dx * dx + dz * dz < NEAR_TRACK * NEAR_TRACK) return true;
    }
    return false;
  };

  // --overhead: nearest road node per face, on a 20 m grid over the nodes.
  let above = null;
  if (opt.overhead) {
    const CELL = 20, g = new Map();
    for (let k = 0; k < track.n; k++) {
      const key = ck(Math.floor(track.px[k] / CELL), Math.floor(track.pz[k] / CELL));
      let a = g.get(key); if (!a) g.set(key, (a = [])); a.push(k);
    }
    above = (f) => {
      const x = (f.mn[0] + f.mx[0]) / 2, z = (f.mn[2] + f.mx[2]) / 2, y = (f.mn[1] + f.mx[1]) / 2;
      const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
      let best = -1, bd = Infinity;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (const k of g.get(ck(ix + a, iz + b)) || []) {
          const d = (x - track.px[k]) ** 2 + (z - track.pz[k]) ** 2;
          if (d < bd) { bd = d; best = k; }
        }
      }
      return best >= 0 && Math.sqrt(bd) <= track.hw[best] + OVERHEAD_LAT &&
        y >= track.py[best] + OVERHEAD_CLEAR;
    };
  }

  const faces = [];
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i];
    if (span(p) > opt.maxDim) continue;
    p.__i = i;
    if (above) {
      for (const f of facesOf(p, p.buf.pos, p.buf.nrm))
        if (Math.abs(f.n[1]) >= 0.5 && above(f)) faces.push(f);
      continue;
    }
    // Each primitive indexes into ITS OWN buffer. Faces must be pooled across
    // all of them: props and glass are separate meshes but are rasterised into
    // the same depth buffer, so a pane coplanar with the wall behind it fights
    // exactly like two props do. Bucketing per-buffer made that pair invisible.
    for (const f of facesOf(p, p.buf.pos, p.buf.nrm)) faces.push(f);
  }
  stats.faces = faces.length;

  // Bucket by (quantised normal, quantised plane distance). Insert into the
  // neighbouring d-buckets too so a pair straddling a bucket edge is still seen.
  const bucket = new Map();
  const q = (v) => Math.round(v * 100) / 100;
  for (const f of faces) {
    const db = Math.round(f.d / opt.gap);
    for (const off of [-1, 0, 1]) {
      const key = `${q(f.n[0])},${q(f.n[1])},${q(f.n[2])}|${db + off}`;
      let arr = bucket.get(key);
      if (!arr) bucket.set(key, (arr = []));
      arr.push(f);
    }
  }
  stats.buckets = bucket.size;

  const hits = [];
  const seen = new Set();
  // A downward face with terrain over ALL of it cannot be drawn: every camera is
  // above the ground, and the ground writes depth over it (madrid and miami slab
  // undersides 0.3 m down, #15396). Counted, never silent. Off the terrain mesh
  // (null) it stays a finding.
  let ground = null;
  const buried = new Set();   // prim pairs, as `seen`
  const buriedUnderside = (f) => {
    ground ||= terrainOf(track);
    return undersideSamples(f).every(([x, y, z]) => { const g = ground(x, z); return g !== null && g > y + BURIED_MIN; });
  };
  const consider = (a, b) => {
    if (a.pi === b.pi) return;                         // same primitive
    const dot = a.n[0] * b.n[0] + a.n[1] * b.n[1] + a.n[2] * b.n[2];
    if (dot < SAME_FACING) { stats.antiParallel++; return; }
    if (!opt.horizontal && !opt.overhead && Math.abs(a.n[1]) >= 0.5) return;   // vertical only
    // flat: the HORIZONTAL faces alone — what --horizontal adds over the
    // default mode, without re-counting the vertical pairs the default
    // baseline already ratchets. tools/track/ground-audit.cjs gates it.
    if (opt.flat && Math.abs(a.n[1]) < 0.5) return;
    const gap = planeGap(a, b);
    if (gap > opt.gap) return;
    const area = overlapArea(a, b);
    if (area < opt.area) { stats.tooSmall++; return; }
    const fd = fightDist(gap, opt.near);
    if (fd > opt.fight) { stats.notFighting++; return; }
    const cx = (Math.max(a.mn[0], b.mn[0]) + Math.min(a.mx[0], b.mx[0])) / 2;
    const cz = (Math.max(a.mn[2], b.mn[2]) + Math.min(a.mx[2], b.mx[2])) / 2;
    if (!near(cx, cz)) { stats.tooFar++; return; }
    const key = a.pi < b.pi ? `${a.pi}:${b.pi}` : `${b.pi}:${a.pi}`;
    if (seen.has(key)) return;
    // Before seen.add: the same two prims may also share a visible top plane.
    if (a.n[1] <= -0.5 && (buriedUnderside(a) || buriedUnderside(b))) { buried.add(key); return; }
    seen.add(key);
    hits.push({ a: prims[a.pi], b: prims[b.pi], gap, area, fight: fd, x: cx, z: cz });
  };
  // No bucket is skipped (#15396: `> 500 -> continue` hid the largest flat areas,
  // uncounted). A small one is all-pairs; a large one sweeps along its longest
  // world axis, so only faces whose padded boxes meet on that axis are compared.
  for (const [, arr] of bucket) {
    if (arr.length <= SWEEP_ABOVE) {
      for (let i = 0; i < arr.length; i++)
        for (let j = i + 1; j < arr.length; j++) consider(arr[i], arr[j]);
      continue;
    }
    stats.swept++;
    sweepPairs(arr, opt.gap, consider);
  }

  stats.buriedUnder = buried.size;

  // Cluster into 40 m spots so one grandstand is one finding, not forty.
  const spots = new Map();
  for (const h of hits) {
    const key = ck(Math.floor(h.x / SPOT), Math.floor(h.z / SPOT));
    const s = spots.get(key);
    if (!s) spots.set(key, { n: 1, minGap: h.gap, maxArea: h.area, minFight: h.fight, x: h.x, z: h.z });
    else {
      s.n++;
      if (h.gap < s.minGap) s.minGap = h.gap;
      if (h.area > s.maxArea) s.maxArea = h.area;
      if (h.fight < s.minFight) s.minFight = h.fight;
    }
  }
  const list = [...spots.values()].sort((p, r) => p.minFight - r.minFight);
  return { pairs: hits.length, spots: list.length, hits, spotList: list, stats };
}

// `sink`: a Map the caller fills with primKey -> captured stack. It MUST be
// harvested here, inside run(), because trim() below truncates env.prims — the
// --why pass read env.prims after every run() had already emptied it, so `at`
// was always empty, every site resolved to "?" and the report named no emitter
// at all (the counts were right, the attribution was dead). Measured on vegas
// 2026-09-22: 184 pairs, all `?  X  ?`; with the sink, `strut@circuits/scenery/
// vegas.js:<line> < ferrisWheel`.
//
// `opt` may be an ARRAY of option sets: the circuit is built ONCE and every set
// is analysed over the same prims (analyse() only reads them — facesOf builds
// fresh face records per call), returning one result per set in order. That is
// --both: the default and --overhead sweeps on one Tracks.build per circuit.
function run(env, id, opt, sink) {
  const Tracks = env.Tracks;
  const def = Tracks.LIST.find((d) => d.id === id);
  if (!def) throw new Error(`no such track: ${id}`);
  const from = env.mark();
  const track = Tracks.build(def, {});
  const prims = shipped(env.prims.slice(from), env.liveBufs);
  if (sink) for (const p of prims) if (p.stack) sink.set(primKey(p), p.stack);
  // See the comment on trim() in track-build-vm.cjs: without this, a shared
  // context accumulates every circuit's full mesh buffers for the life of the
  // sweep (measured 4157 MB -> 97 MB for the 40-circuit --all run).
  env.trim(from);
  if (Array.isArray(opt)) return opt.map((o) => Object.assign({ id }, analyse(track, prims, o)));
  return Object.assign({ id }, analyse(track, prims, opt));
}

// Flags that consume the NEXT token. Any other `--flag` is boolean: treating
// every `--x` as a value-taker made `--gate monaco` swallow the circuit id and
// pass an empty gate.
const VALUE_FLAGS = new Set(["--gap", "--area", "--fight", "--maxdim", "--site"]);

// The circuit ids named on the command line (not a flag, not a flag's value).
function idsFrom(argv) {
  return argv.filter((a, i) => !a.startsWith("--") && isNaN(Number(a)) &&
                               !(i > 0 && VALUE_FLAGS.has(argv[i - 1])));
}

// The option set main() derives from argv; `overhead` forces that mode on (for
// --both) with the same flag-override rules as a plain `--overhead` run.
function optsFrom(argv, overhead) {
  const { argReader } = require("../lib/cli-args.mjs");   // Node >= 22.12 can require() the ESM helper
  const raw = argReader(argv, { prefix: "--", eq: false, stop: "", missing: "next" });   // null = flag absent; undefined = flag with no value
  const flag = (name, def) => {
    const v = raw(name, null);
    if (v === null) return def;
    // A bad override used to become NaN (every `gap > NaN` is false, so the
    // analysis silently stopped filtering) or fall back to the default.
    const n = Number(v);
    if (v === undefined || !Number.isFinite(n) || n <= 0) {
      throw new Error(`--${name} needs a positive number, got ${v === undefined ? "nothing" : JSON.stringify(v)}`);
    }
    return n;
  };
  const opt = {
    gap: flag("gap", GAP_MAX),
    area: flag("area", AREA_MIN),
    fight: flag("fight", FIGHT_MAX),
    maxDim: flag("maxdim", MAX_DIM),
    horizontal: argv.includes("--horizontal") || argv.includes("--flat"),
    flat: argv.includes("--flat"),
    overhead: overhead || argv.includes("--overhead"),
  };
  if (opt.overhead) {
    if (!argv.includes("--gap")) opt.gap = OVERHEAD_GAP;
    if (!argv.includes("--area")) opt.area = OVERHEAD_AREA;
  }
  return opt;
}

// ---------------------------------------------------------------------------
function main() {
  const argv = process.argv.slice(2);
  const opt = optsFrom(argv, false);
  const wantJson = argv.includes("--json");
  const wantGate = argv.includes("--gate");
  const why = argv.includes("--why");
  // --json promises ONE JSON document on stdout: --why's call-site report is
  // text, and printed between the per-circuit rows and the JSON it made the
  // stream unparseable. Refuse the pair; --gate's verdict goes to stderr below.
  if (wantJson && why) { console.error("coplanar-audit: --why is a text report; run it without --json"); process.exit(2); }

  const env = buildContext();
  const scopeLib = require("../lib/circuit-scope.cjs");
  const roster = env.Tracks.LIST.map((d) => d.id);
  let ids;
  try {
    ids = argv.includes("--all")
      ? scopeLib.scopeAll(roster, "coplanar-audit")   // APEX_CIRCUITS narrows --all; a scope matching nothing throws
      // Skip any token consumed as a flag's VALUE, or `--site <file>.js:<line>`
      // is read as a track id.
      : scopeLib.requireKnown(idsFrom(argv), roster, "coplanar-audit");
    // `--gate` with no ids used to print "all 0 circuit(s) within the coplanar
    // baseline" and exit 0: a gate that checked nothing.
    if (!ids.length) throw new Error("coplanar-audit: no circuits named — pass <id>… or --all");
  } catch (e) { console.error(e.message); process.exit(2); }

  // --both --json: the default sweep AND the --overhead sweep from ONE build per
  // circuit, as { default: [...], overhead: [...] } — each array exactly what
  // the separate `--json` and `--json --overhead` runs print (the two passes
  // share a build, nothing else). coplanar-faces.test.mjs reads it: the two
  // sweeps used to rebuild the whole fleet twice.
  if (argv.includes("--both")) {
    if (!wantJson || wantGate || why || argv.includes("--overhead"))
      throw new Error("--both is JSON-only: use it with --json, without --overhead/--gate/--why");
    const both = { default: [], overhead: [] };
    const opts = [optsFrom(argv, false), optsFrom(argv, true)];
    for (const id of ids) {
      const [r, o] = run(env, id, opts);
      both.default.push({ id, pairs: r.pairs, spots: r.spots, stats: r.stats });
      both.overhead.push({ id, pairs: o.pairs, spots: o.spots, stats: o.stats });
    }
    console.log(JSON.stringify(both, null, 1));
    return;
  }

  const out = [];
  for (const id of ids) {
    const r = run(env, id, opt);
    out.push({ id, pairs: r.pairs, spots: r.spots, stats: r.stats });
    if (!wantJson) {
      console.log(`${id}: ${r.spots} spot(s), ${r.pairs} same-facing coplanar pair(s)` +
        (r.spotList.length ? `  worst fights from ${r.spotList[0].minFight.toFixed(0)} m` : ""));
      for (const s of r.spotList.slice(0, why ? 8 : 4))
        console.log(`   n=${String(s.n).padStart(4)}  gap ${(s.minGap * 1000).toFixed(1).padStart(6)} mm` +
          `  area ${s.maxArea.toFixed(1).padStart(6)} m2  fights from ${s.minFight.toFixed(0).padStart(4)} m`);
    }
  }

  if (why) {
    // Second deterministic pass with stack capture on exactly the flagged prims,
    // same protocol as clip-audit --why. Across --all this aggregates by call
    // site GLOBALLY, which is the point: the leverage is in the shared emitters
    // (one flush-face bug reaching twenty circuits), not in per-track lists.
    const want = new Set();
    const firsts = new Map();
    for (const id of ids) {
      const r = run(env, id, opt);
      firsts.set(id, r);
      for (const h of r.hits) { want.add(primKey(h.a)); want.add(primKey(h.b)); }
    }
    const env2 = buildContext({ stackFor: want });
    const pairs = new Map();
    const rawHits = [];
    for (const id of ids) {
      const at = new Map();
      const r2 = run(env2, id, opt, at);
      for (const h of r2.hits) {
        const sa = site(at.get(primKey(h.a))), sb = site(at.get(primKey(h.b)));
        const key = sa < sb ? `${sa}  X  ${sb}` : `${sb}  X  ${sa}`;
        const e = pairs.get(key) || { n: 0, maxArea: 0, minGap: Infinity, tracks: new Set() };
        e.n++; e.maxArea = Math.max(e.maxArea, h.area); e.minGap = Math.min(e.minGap, h.gap);
        e.tracks.add(id);
        pairs.set(key, e);
        if (rawHits.length < 400) rawHits.push({ id, h, at });
      }
    }
    if (argv.includes("--raw")) {
      // --site <substr> narrows the dump to one call site, which is the only way
      // to look at a bucket that is not the biggest one.
      const si = argv.indexOf("--site");
      const want2 = si >= 0 ? argv[si + 1] : null;
      let sel = rawHits;
      if (want2) sel = rawHits.filter(({ h, at }) =>
        (site(at.get(primKey(h.a))) + site(at.get(primKey(h.b)))).includes(want2));
      sel = sel.slice().sort((p, q) => q.h.area - p.h.area);
      console.log(`\nraw stacks (top ${Math.min(3, sel.length)} by area of ${sel.length}):`);
      for (const { h, at } of sel.slice(0, 3)) {
        const ext = (p) => `${p.name} [${p.minX.toFixed(1)},${p.minY.toFixed(1)},${p.minZ.toFixed(1)}]` +
          `..[${p.maxX.toFixed(1)},${p.maxY.toFixed(1)},${p.maxZ.toFixed(1)}] q=${p.q}`;
        console.log(`  area ${h.area.toFixed(1)} gap ${(h.gap * 1000).toFixed(2)}mm`);
        console.log(`  A ${ext(h.a)}\n    ${at.get(primKey(h.a)) || "?"}`);
        console.log(`  B ${ext(h.b)}\n    ${at.get(primKey(h.b)) || "?"}\n`);
      }
    }
    console.log("\nby call site:");
    for (const [k, e] of [...pairs].sort((a, b) => b[1].n - a[1].n).slice(0, 30))
      console.log(`  ${String(e.n).padStart(5)}  ${String(e.tracks.size).padStart(2)} trk` +
        `  maxArea ${e.maxArea.toFixed(1).padStart(7)} m2` +
        `  minGap ${(e.minGap * 1000).toFixed(1).padStart(6)} mm   ${k}` +
        // Which circuits, not just how many: a bucket spanning four tracks is
        // only actionable once you know which four to open.
        `\n         on: ${[...e.tracks].sort().slice(0, 8).join(" ")}` +
        (e.tracks.size > 8 ? ` +${e.tracks.size - 8} more` : ""));
  }

  if (wantJson) console.log(JSON.stringify(out, null, 1));

  if (wantGate) {
    const bp = path.join(ROOT, "tools", "track", "coplanar-baseline.json");
    const base = fs.existsSync(bp) ? JSON.parse(fs.readFileSync(bp, "utf8")) : {};
    const grew = out.filter((r) => r.spots > (base[r.id] || 0))
      .map((r) => `${r.id}: ${r.spots} spots > baseline ${base[r.id] || 0}`);
    if (grew.length) { console.error("\ncoplanar faces grew:\n  " + grew.join("\n  ")); process.exit(1); }
    (wantJson ? console.error : console.log)(`\n✓ all ${out.length} circuit(s) within the coplanar baseline`);
  }
}

if (require.main === module) main();
module.exports = { optsFrom, idsFrom, fightDist, overlapArea, planeGap, facesOf, analyse, site, SAME_FACING,
  DEFAULTS: { gap: GAP_MAX, area: AREA_MIN, fight: FIGHT_MAX, maxDim: MAX_DIM, near: NEAR } };
