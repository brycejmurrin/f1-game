// lamp-posts-all-round.test.mjs — light posts all round every track, day and night (#15283).
//
// Bryce, 2026-12-29: "I want lamps on day and night in all tradks". 34 circuits declare
// furniture.lamp "none", and the mast pass (js/track/scenery/lamps.js) then dropped every post but
// the start-line flood banks: Spa ran 6.5 km without one, lit at night by lights with no fixture.
//
// Real track builds, pure Node (no browser).
// Run: node --test tests/unit/lamp-posts-all-round.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");

const MAX_GAP_M = 200;
// Stretches over MAX_GAP_M that stay, as the longest gap allowed (m) and why. All but the last
// are the circuit file's own "lighting" / "lamps" dressingExclusions.
const EXCEPT = {
  imola: [820, "excluded: the parkland's hand-placed lamp runs own the stretch"],
  baku: [1220, "excluded: the old-city section keeps generic furniture out on both sides"],
  suzuka: [430, "excluded: two windows, 0.19-0.26 and 0.79-0.85"],
  silverstone: [610, "excluded: 0.18-0.28 authored frame"],
  redbull: [340, "excluded: clean sightlines to the Wing, the bull plaza and the pit gantries"],
  abudhabi: [360, "excluded: 0.44-0.50 and 0.855-0.895 authored frame"],
  mont_tremblant: [370, "no clear ground: the scenery reserves both verges (indexSolid)"],
};

// The neon street circuits stand different BUILDINGS at night: build-props.js swaps a retail block
// for a neon sign (`NIGHT && style.bias > 0.3`), so the few masts beside one find other clear
// ground. [most posts that may differ]; empty this list when both builds reserve the same block.
const NEON_SWAP = { vegas: 8, miami: 8, baku: 8 };

const T = buildContext(null, { quiet: true });
const M = new Map();
function measure(def) {
  if (M.has(def.id)) return M.get(def.id);
  const shape = (t) => t.lampPosts.map((p) => [p.k, p.side, p.x, p.y, p.z, p.kind].join());
  const night = shape(T.build(def, { night: true }));
  const t = T.build(def, { night: false }), n = t.n, ds = t.total / n;
  // Where each fixture stands, by position: a hand-placed lamp's `k` is not racing space.
  const at = t.lampPosts.filter((p) => !p.pit).map((p) => {
    let best = Infinity, bk = 0;
    for (let k = 0; k < n; k++) {
      const d = (p.x - t.px[k]) ** 2 + (p.y - t.py[k]) ** 2 + (p.z - t.pz[k]) ** 2;
      if (d < best) { best = d; bk = k; }
    }
    return bk * ds;
  }).sort((a, b) => a - b);
  let gap = 0;
  at.forEach((s, i) => { gap = Math.max(gap, i + 1 < at.length ? at[i + 1] - s : at[0] + t.total - s); });
  const r = { gap: at.length ? gap : t.total, day: shape(t), night };
  M.set(def.id, r);
  return r;
}

test("no circuit has a stretch over 200 m without a light post", () => {
  const bad = [];
  for (const def of T.LIST) {
    const { gap } = measure(def), max = EXCEPT[def.id] ? EXCEPT[def.id][0] : MAX_GAP_M;
    if (gap > max) bad.push(`${def.id}: ${Math.round(gap)} m (allowed ${max})`);
  }
  assert.deepEqual(bad, []);
});

test("the named exceptions still need their row", () => {
  const stale = Object.keys(EXCEPT).filter((id) => measure(T.LIST.find((d) => d.id === id)).gap <= MAX_GAP_M);
  assert.deepEqual(stale, [], "a circuit under 200 m needs no exception: delete its row");
});

test("the posts stand in the same places by day and by night, bar the neon swap", () => {
  for (const def of T.LIST) {
    const { day, night } = measure(def);
    if (!NEON_SWAP[def.id]) { assert.deepEqual(day, night, def.id); continue; }
    const N = new Set(night), D = new Set(day);
    const moved = Math.max(day.filter((p) => !N.has(p)).length, night.filter((p) => !D.has(p)).length);
    assert.ok(moved > 0 && moved <= NEON_SWAP[def.id], `${def.id}: ${moved} posts differ by night (allowed 1-${NEON_SWAP[def.id]})`);
  }
});

// The brightest colour channel of the props geometry around each lens, in a day build.
function lensPeaks(id, pick) {
  const t = T.build(T.LIST.find((d) => d.id === id), { night: false });
  const arr = (a) => a._data || a, P = arr(t.propsGeo.pos), C = arr(t.propsGeo.col), N = t.propsGeo.pos.length;
  return t.lampPosts.filter(pick).map((p) => {
    let peak = 0;
    for (let i = 0; i < N; i += 3) {
      if (Math.abs(P[i] - p.x) > 1.4 || Math.abs(P[i + 1] - p.y) > 0.8 || Math.abs(P[i + 2] - p.z) > 1.4) continue;
      peak = Math.max(peak, C[i], C[i + 1], C[i + 2]);
    }
    return { k: p.k, peak };
  });
}
// The day props draw adds no emissive: the shaded side (~0.3 of the albedo) must still clip.
const LIT = 3.5;
const allLit = (id, heads, least) => {
  assert.ok(heads.length >= least, `${id}: ${heads.length} lamps stand (at least ${least})`);
  assert.deepEqual([...heads.filter((h) => h.peak < LIT)], [], `${id}: every head is painted lit`);
};

test("an ordinary mast's lens is lit in a day build", () => {
  for (const id of ["spa", "monza", "monaco"])
    allLit(id, lensPeaks(id, (p) => Number.isFinite(p.dist) && p.kind !== "flood_bank"), 50);
});

test("a floodMast() head is lit in a day build", () => {
  for (const [id, least] of [["bahrain", 100], ["singapore", 200], ["albert_park", 4]]) allLit(id, lensPeaks(id, (p) => p.mast), least);
});

test("Jeddah's own twin LED heads are lit in a day build", () => {
  allLit("jeddah", lensPeaks("jeddah", (p) => p.custom && !p.mast && !p.pit), 60);   // pit = the red entry signals
});
