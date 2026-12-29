// lamp-mast-placement.test.mjs — the generic floodlight-mast pass (#7636).
//
// js/track/scenery/lamps.js (fillMasts) stands a pole every `mstride` nodes, sides
// alternating. Three defects, each pinned by one test below (all failed on
// 0775efa5, when every pole stood at a flat 6 m off the road edge):
//
//   1. A POLE INSIDE THE DRIVING LIMIT. RUNOFF_DEFAULT leaves the limit at
//      hw + 9 m where no barrier tightens it, and no physics reader knows the
//      pole — cars drove through 183 of Silverstone's 254 masts. A pole may
//      stay inside the limit only as a collision post (track.posts).
//   2. A POLE THROUGH A SHOP ROOF. cityFront's retail block spans 4.5-13.5 m
//      off the edge; the later mast pass dropped its 9 m pole at 6 m.
//   3. SIDE PARITY AT THE WRAP. The last station near the line repeated mast
//      0's side, so Interlagos stood two flood banks 4 m apart.
//
// Real track builds, pure Node (no browser).
// Run: node --test tests/unit/lamp-mast-placement.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

let _T;
const Tracks = () => (_T || (_T = buildContext(null, { quiet: true })));
const cache = new Map();
function built(id) {
  if (!cache.has(id)) {
    const T = Tracks();
    const def = T.LIST.find((d) => d.id === id);
    assert.ok(def, `circuit ${id} registered`);
    cache.set(id, T.build(def));
  }
  return cache.get(id);
}

// The generic pass's records are the ones it writes with exactly these keys;
// bespoke, flood-mast and pit lamps carry radius / src / aim fields as well.
// Before the fix the record had no `dist`: every pole stood at 6 m.
const GENERIC = new Set(["k", "side", "x", "y", "z", "kind", "dist"]);
const masts = (t) => t.lampPosts.filter((p) => Object.keys(p).every((key) => GENERIC.has(key)));
const distOf = (p) => (typeof p.dist === "number" ? p.dist : 6);
const POLE_R = 0.26;

// The pole's foot in world XZ, on the road-frame line of its node.
function foot(t, p) {
  const o = p.side * (t.hw[p.k] + distOf(p));
  return [t.px[p.k] + t.rx[p.k] * o, t.pz[p.k] + t.rz[p.k] * o];
}

test("no generic mast stands inside the driving limit (buddh, jacarepagua)", () => {
  for (const id of ["buddh", "jacarepagua"]) {
    const t = built(id);
    const ms = masts(t);
    assert.ok(ms.length > 20, `${id}: the pass placed masts (${ms.length})`);
    const n = t.hw.length;
    // Where nothing outside the limit is clear the pole keeps its 6 m spot as
    // a post() — Tracks.postLimits stops the car at it. Anything else inside
    // the limit is a pole the car drives through.
    const posted = (p) => (t.posts || []).some((q) => q.side === p.side &&
      Math.abs(q.s - p.k / n * t.total) < 0.5 && Math.abs(q.lat - (t.hw[p.k] + distOf(p))) < 0.05);
    const inside = ms.filter((p) => {
      const lim = (p.side > 0 ? t.barR : t.barL)[p.k] - t.hw[p.k];
      return distOf(p) - POLE_R < lim && !posted(p);
    });
    assert.equal(inside.length, 0,
      `${id}: ${inside.length}/${ms.length} masts inside the driving limit, e.g. k=${inside.slice(0, 5).map((p) => p.k).join(",")}`);
  }
});

// #7910 kept lamp "none" circuits to their pit flood banks; Bryce put posts all round every lap
// (#15283). They stand at twice the stride, and never on a new solid the car can reach.
test("lamp none circuits stand sparse masts all round, none inside the driving limit (silverstone, interlagos, catalunya, shanghai)", () => {
  for (const id of ["silverstone", "interlagos", "catalunya", "shanghai"]) {
    const t = built(id), n = t.hw.length;
    const lap = masts(t).filter((p) => p.kind !== "flood_bank").sort((a, b) => a.k - b.k);
    assert.ok(lap.length > 50, `${id}: ${lap.length} masts beyond the flood banks`);
    const gaps = lap.slice(1).map((p, i) => (p.k - lap[i].k) / n * t.total).sort((a, b) => a - b);
    const mid = gaps[gaps.length >> 1];
    assert.ok(mid > 36 && mid < 52, `${id}: median spacing ${mid.toFixed(0)} m, wanted about 44`);
    const inside = lap.filter((p) => distOf(p) - POLE_R < (p.side > 0 ? t.barR : t.barL)[p.k] - t.hw[p.k]);
    assert.equal(inside.length, 0, `${id}: ${inside.length} masts inside the driving limit`);
  }
});

// A "prop" record is a place() box. The registry keeps the authored record
// (w = across the road, d = along it, centred at x/z) beside the measured
// world-AABB copy; the authored one is read in its node's road frame.
function insideBox(t, rec, x, z, margin) {
  const dx = x - rec.x, dz = z - rec.z;
  const lat = Math.abs(dx * t.rx[rec.k] + dz * t.rz[rec.k]);
  const along = Math.abs(dx * t.tx[rec.k] + dz * t.tz[rec.k]);
  return lat < rec.w / 2 - margin && along < rec.d / 2 - margin;
}

test("no generic mast stands inside a placed block (baku, miami, monaco)", () => {
  for (const id of ["baku", "miami", "monaco"]) {
    const t = built(id);
    const blocks = t.props.list.filter((r) => r.kind === "prop" && !r.measured && r.h >= 0.85 && typeof r.k === "number");
    assert.ok(blocks.length > 0, `${id}: placed blocks exist`);
    const hits = [];
    for (const p of masts(t)) {
      const [x, z] = foot(t, p);
      const b = blocks.find((r) => r.side === p.side && Math.hypot(r.x - x, r.z - z) < 12 && insideBox(t, r, x, z, 0.3));
      if (b) hits.push(`k=${p.k} in block k=${b.k}`);
    }
    assert.equal(hits.length, 0, `${id}: ${hits.length} masts through a block roof: ${hits.slice(0, 5).join("; ")}`);
  }
});

test("mast side parity holds across the start line (jacarepagua)", () => {
  const t = built("jacarepagua");
  const n = t.hw.length;
  const ms = masts(t).sort((a, b) => a.k - b.k);
  const gaps = [];
  for (let i = 1; i < ms.length; i++) gaps.push(ms[i].k - ms[i - 1].k);
  const stride = gaps.sort((a, b) => a - b)[gaps.length >> 1];
  const first = ms[0], last = ms[ms.length - 1];
  const wrap = n - last.k + first.k;
  if (first.side === last.side)
    assert.ok(wrap > stride / 2, `first (k=${first.k}) and last (k=${last.k}) masts share side ${first.side} ${wrap} nodes apart (stride ${stride})`);
});
