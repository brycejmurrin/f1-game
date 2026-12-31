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
  // No exceptions: a "lamps" exclusion thins a stretch, it does not empty it (lamps.js MAX_HOLE).
  const bad = [...T.LIST].map((def) => [def.id, measure(def).gap]).filter(([, gap]) => gap > MAX_GAP_M);
  assert.deepEqual(bad.map(([id, gap]) => `${id}: ${Math.round(gap)} m`), []);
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

const dayBuilds = new Map();
function dayBuild(id) {
  if (!dayBuilds.has(id)) dayBuilds.set(id, T.build(T.LIST.find((d) => d.id === id), { night: false }));
  return dayBuilds.get(id);
}
// The brightest colour channel of the props geometry around each lens, in a day build. `half` is
// the half-width (m) of the box searched: a wide floodlight bank has its corners far from its lens.
function lensPeaks(id, pick, half = 1.4) {
  const t = dayBuild(id);
  const arr = (a) => a._data || a, P = arr(t.propsGeo.pos), C = arr(t.propsGeo.col), N = t.propsGeo.pos.length;
  return t.lampPosts.filter(pick).map((p) => {
    let peak = 0;
    for (let i = 0; i < N; i += 3) {
      if (Math.abs(P[i] - p.x) > half || Math.abs(P[i + 1] - p.y) > 0.8 || Math.abs(P[i + 2] - p.z) > half) continue;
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

const hand = (p) => p.custom && !p.mast && !p.pit && !p.always;   // pit = the red entry signals
test("a circuit's own registered lamp heads are lit in a day build", () => {
  for (const [id, least, half] of [["jeddah", 240], ["albert_park", 60], ["imola", 60], ["hungaroring", 100], ["mexico", 25], ["redbull", 30, 2.6]])
    allLit(id, lensPeaks(id, hand, half), least);
});

test("lamp heads a circuit models without registering a light are lit in a day build", () => {
  // Lit vertices away from every registered lens: 0 on all of these before #15283, when no such head was
  // painted over 1.18. The floors are nine tenths of the count then: a main head type
  // going dark shows, one that is under a tenth of its circuit's count does not.
  const LEAST = { suzuka: 3850, vegas: 1290, miami: 780, baku: 520, monaco: 1370, monza: 990, shanghai: 1000, silverstone: 170,
                  interlagos: 150, cota: 255, zandvoort: 4770, abudhabi: 820, bahrain: 15600 };
  for (const [id, least] of Object.entries(LEAST)) {
    const t = dayBuild(id), arr = (a) => a._data || a, P = arr(t.propsGeo.pos), C = arr(t.propsGeo.col);
    let lit = 0;
    for (let i = 0; i < t.propsGeo.pos.length; i += 3) {
      if (Math.max(C[i], C[i + 1], C[i + 2]) < LIT) continue;
      if (!t.lampPosts.some((p) => Math.hypot(p.x - P[i], p.y - P[i + 1], p.z - P[i + 2]) < 3)) lit++;
    }
    assert.ok(lit >= least, `${id}: ${lit} lit vertices away from the registered lamps (at least ${least})`);
  }
});

test("a post never stands without its head", () => {
  // Miami and Suzuka stood a bare pole whose head the road guard refused; Qatar's pit-side floods lost theirs to the pit.
  for (const id of ["miami", "suzuka", "qatar"]) allLit(id, lensPeaks(id, (p) => !p.pit && !p.always), 100);
});

test("Jeddah's night lights stand on its own posts", () => {
  // It draws a twin-head post every 22 m a side; 1 in 7 was registered, so ~200 lights had no post under them.
  const t = dayBuild("jeddah");
  assert.ok(t.lampPosts.filter(hand).length >= t.total / 22 * 0.8, `${t.lampPosts.filter(hand).length} posts carry a light`);
  // `spill` keeps the coloured wall wash a street circuit has at night, which hand-placed lamps otherwise lose.
  assert.ok(t.lampPosts.filter(hand).every((p) => p.spill), "every street post may wash the wall beside it");
});
