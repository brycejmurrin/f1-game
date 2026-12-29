// Street-circuit edge (#7704): one-colour sponsor wraps, a debris fence, no grass.
//
// WHY THIS EXISTS. The city-circuit research gallery (2026-11-30) put real
// Monaco and Baku beside our shots: the real edge is a ~1.1 m barrier in long
// single-colour sponsor wraps with bare galvanised or concrete between them, a
// 3-4 m mesh debris fence over it, and pavement rather than a grass verge. Ours
// cycled national-colour stripes every 12 m, had a fence on a few short runs,
// and laid grass. The engine now reads `barrier.wraps` / `barrier.fence` off the
// def (TrackSceneryData.wrapColour; build-props.js street pass; structures.js
// wall opts), and this file holds Monaco and Baku to it.
//
// Pure Node: tools/lib/track-build-vm.cjs runs the real track build, no browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runInContext } from "node:vm";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

const ctx = buildContext();
const T = ctx.Tracks;
const same = (a, b) => a && b && a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
const colOfKey = (key) => {
  // `street-barrier-hi|r,g,b|d` carries its colour in the key.
  const m = /^street-barrier-hi\|([\d.,]+)\|/.exec(key || "");
  return m ? m[1].split(",").map(Number) : null;
};

const built = new Map();
function build(id) {
  if (!built.has(id)) {
    const t = T.build(T.LIST.find((d) => d.id === id));
    ctx.trim(0);
    built.set(id, ctx.release(t));
  }
  return built.get(id);
}

test("wrapColour: long one-colour blocks with the bare base between them", () => {
  const { wrapColour } = runInContext("TrackSceneryData", ctx.sandbox);
  const R = [1, 0, 0], G = [0, 1, 0], B = [0.5, 0.5, 0.5];
  const spec = { wraps: [R, G], base: B, wrapM: 20 };
  assert.equal(wrapColour({}, 5), null, "no wraps keeps the caller's livery");
  assert.deepEqual([0, 19, 20, 40, 60, 80, 100].map((s) => wrapColour(spec, s)), [R, R, G, B, R, G, B]);
  assert.deepEqual(wrapColour({ wraps: [R, G], wrapM: 10 }, 15), G, "no base: every block wrapped");
});

// A night build dims each wrap to 45 % (build-props.js, rounded to 0.01).
const dimmed = (c) => c.map((v) => Math.round(v * 45) / 100);

for (const id of ["monaco", "baku", "singapore", "jeddah", "vegas"]) {
  test(`${id}: the street barrier wears the def's sponsor wraps, not stripes`, () => {
    const t = build(id), bt = t.def.barrier;
    assert.ok(Array.isArray(bt.wraps) && bt.wraps.length >= 2, `${id}: def.barrier.wraps`);
    const allowed = [bt.base, ...bt.wraps].map((c) => (t.def.night ? dimmed(c) : c));
    const seen = new Set();
    let panels = 0;
    for (const nd of t.graph.nodes) {
      if (!nd.meta || nd.meta.kind !== "streetBarrier") continue;
      panels++;
      const col = nd.col || colOfKey(nd.model);
      assert.ok(allowed.some((c) => same(c, col)), `${id}: panel at k=${nd.meta.k} is ${col}, not a wrap or the base`);
      seen.add(col.join(","));
    }
    assert.ok(panels > 100, `${id}: ${panels} street panels`);
    assert.ok(seen.size >= 3, `${id}: ${seen.size} liveries; wraps plus the bare base expected`);
    assert.ok(!seen.has(bt.b.join(",")), `${id}: the old stripe colour b is still on the barrier`);
  });
}

for (const id of ["monaco", "baku"]) {

  test(`${id}: a mesh debris fence runs the lap on the barrier`, () => {
    const t = build(id), n = t.n, pit = t.pit;
    for (const side of [-1, 1]) {
      const ks = new Set();
      for (const nd of t.graph.nodes) {
        const m = nd.meta;
        if (m && m.kind === "fence" && m.side === side) ks.add(m.k);
      }
      // Nodes the panels line (not the pit complex's), and how many of them
      // have a fence post within 8 m.
      const reach = Math.ceil(8 / (t.total / n));
      let lined = 0, fenced = 0;
      for (let k = 0; k < n; k++) {
        if (pit && side === pit.side && pit.keep[k] > 0) continue;
        lined++;
        for (let d = -reach; d <= reach; d++) if (ks.has(((k + d) % n + n) % n)) { fenced++; break; }
      }
      assert.ok(fenced / lined > 0.9, `${id} side ${side}: fence beside ${fenced}/${lined} lined nodes`);
    }
  });

  // #8104 (Bryce's Singapore photo): the fence is MOUNTED on the wall, posts
  // rising out of its top, not a second ground-standing line behind it.
  test(`${id}: every debris-fence post stands on a laid panel's top, with no base plate`, () => {
    const t = build(id);
    const panels = t.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "streetBarrier");
    const posts = t.graph.nodes.filter((nd) => /^fence-post\|/.test(nd.model) && nd.meta && nd.meta.kind === "fence");
    // #8189: at detail 0 a post stands every >= 20 m, not one per sheet (Monaco 227).
    assert.ok(posts.length > 200, `${id}: ${posts.length} fence posts`);
    assert.equal(t.graph.nodes.filter((nd) => /^fence-plate\|/.test(nd.model)).length, 0, `${id}: base plates on a wall top`);
    const off = [];
    for (const p of posts) {
      let best = Infinity, dy = null;
      for (const q of panels) {
        if (q.meta.side !== p.meta.side) continue;
        const dx = p.o[0] - q.o[0], dz = p.o[2] - q.o[2];
        if (Math.abs(dx) + Math.abs(dz) > 25) continue;
        const along = dx * q.t[0] + dz * q.t[2], across = dx * q.r[0] + dz * q.r[2];
        const e = Math.max(Math.abs(along) - (q.s ? q.s[2] : 1) / 2, Math.abs(across) - 0.2);
        if (e < best) { best = e; dy = p.o[1] - (q.o[1] + 0.55 * (q.s ? q.s[1] : 1)); }
      }
      if (best > 0.15 || Math.abs(dy) > 0.75) off.push(`k=${p.meta.k} side=${p.meta.side} out ${best.toFixed(2)} dy ${dy == null ? "-" : dy.toFixed(2)}`);
    }
    assert.ok(off.length <= posts.length * 0.01, `${id}: ${off.length}/${posts.length} posts off the wall top: ${off.slice(0, 8).join("; ")}`);
  });

}

// Pavement, not grass or sand, between the kerb and the wall (#7912 m3).
for (const id of ["monaco", "baku", "singapore", "jeddah", "vegas"]) {
  test(`${id}: no grass beyond the street edge`, () => {
    assert.equal(T.LIST.find((d) => d.id === id).terrainMat, "CONCRETE");
  });
}

test("monaco: the circuit's own Armco is 1.1 m and wrapped", () => {
  const t = build("monaco"), bt = t.def.barrier;
  const walls = t.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "wall" && /^wall\|0\.22\|1\.1\|/.test(nd.model));
  assert.ok(walls.length > 200, `${walls.length} 1.1 m Armco slabs`);
  const wrapped = walls.filter((nd) => bt.wraps.some((c) => nd.model.startsWith(`wall|0.22|1.1|${c.join(",")}|`)));
  assert.ok(wrapped.length > walls.length * 0.5, `${wrapped.length}/${walls.length} slabs in a sponsor wrap`);
});

// The Fairmont hairpin (Bryce, 2026-11-30, the flyby turn-mid frame; tip red
// after #7768): barrier.fenceGaps drops the fence and barrier.wallHeights lays
// the Armco at 0.8 m on engine side -1 around turn 6. The split must keep the
// run's slab lattice: one slab every `st` nodes straight through both seams
// (two heights overlapping in one plane would z-fight in that very frame).
test("monaco: the Fairmont hairpin's -1 side has no fence and 0.8 m Armco on the run's own lattice", () => {
  const t = build("monaco"), n = t.n, ds = t.total / n, bt = t.def.barrier;
  const gap = bt.fenceGaps[0], low = bt.wallHeights[0];
  assert.equal(gap.side, -1); assert.equal(low.side, -1); assert.equal(low.h, 0.8);
  const tk = Math.round(t.def.turns[low.turn - 1] * n) % n;
  const rel = (k) => ((k - tk + n + n / 2) % n) - n / 2;           // signed nodes from the apex
  const fence = t.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "fence" && nd.meta.side === -1 &&
    Math.abs(rel(nd.meta.k)) * ds < Math.min(gap.before, gap.after) - 2 * ds);
  assert.equal(fence.length, 0, `fence instances at the hairpin: ${fence.map((nd) => rel(nd.meta.k)).join(",")}`);
  const armco = t.graph.nodes.filter((nd) => nd.meta && nd.meta.kind === "wall" && nd.meta.side === -1 && /^wall\|0\.22\|(0\.8|1\.1)\|/.test(nd.model))
    .map((nd) => ({ r: rel(nd.meta.k), h: +/^wall\|0\.22\|([\d.]+)\|/.exec(nd.model)[1] }))
    .filter((w) => w.r * ds > -low.before - 40 && w.r * ds < low.after + 40)
    .sort((a, b) => a.r - b.r);
  const lows = armco.filter((w) => w.h === 0.8);
  assert.ok(lows.length >= 4, `${lows.length} 0.8 m slabs at the hairpin (its apex is refused on-road either way)`);
  assert.ok(lows.every((w) => w.r * ds > -low.before - 8 && w.r * ds < low.after + 8), `0.8 m slabs outside the stretch: ${lows.map((w) => w.r)}`);
  assert.ok(armco.some((w) => w.h === 1.1 && w.r < lows[0].r) && armco.some((w) => w.h === 1.1 && w.r > lows[lows.length - 1].r), "1.1 m on both sides of it");
  // The stride is the wall's own (6 m on the node scale); a gap the on-road guard
  // leaves is a whole number of strides, an overlap at a seam is not.
  const st = Math.max(1, Math.round(6 / ds)), steps = armco.slice(1).map((w, i) => w.r - armco[i].r);
  assert.ok(steps.every((d) => d > 0 && d % st === 0), `slab steps ${steps.join(",")} (stride ${st}): a seam overlaps`);
});

// #8104: a striped street wall (no barrier.wraps) is grey concrete with its
// livery as a sponsor band on the LOWER TRACK face; wrapped walls keep the wrap.
// (Every shipped street circuit wears wraps since #15314, Jeddah last; the stripes
// are the engine's default for a def without them, so this builds Jeddah's without.)
for (const id of ["jeddah"]) {
  test(`${id} without wraps: the street wall is concrete with a sponsor band facing the road`, () => {
    const def = T.LIST.find((d) => d.id === id);
    const t = T.build(Object.assign({}, def, { barrier: Object.assign({}, def.barrier, { wraps: undefined }) })), bt = t.def.barrier;
    assert.equal(bt.wraps, undefined);
    const bands = t.graph.nodes.filter((nd) => /^street-barrier-band\|/.test(nd.model));
    const plain = t.graph.nodes.filter((nd) => nd.model === "street-barrier");
    assert.ok(bands.length > plain.length * 4, `${id}: ${bands.length} banded vs ${plain.length} plain panels`);
    const cols = new Set(bands.map((nd) => nd.model.split("|")[1]));
    const dim = (x) => x.map((v) => Math.round(v * 45) / 100);   // a night build dims the band
    for (const c of cols) assert.ok([bt.a, bt.b, bt.c].some((x) => x.join(",") === c || dim(x).join(",") === c), `${id}: band ${c} is not the def's livery`);
    // The band is on local +x; +x must point at the road.
    const away = bands.filter((nd) => (t.px[nd.meta.k] - nd.o[0]) * nd.r[0] + (t.pz[nd.meta.k] - nd.o[2]) * nd.r[2] <= 0);
    assert.equal(away.length, 0, `${id}: ${away.length} bands face away from the road`);
  });
}
test("monaco: a wrapped street wall keeps its full-height wraps (no band)", () => {
  const t = build("monaco");
  assert.equal(t.graph.nodes.filter((nd) => /^street-barrier-band\|/.test(nd.model)).length, 0);
});

// #8183: the three later street circuits set barrier.fence too, so the engine's
// wall-top fence covers them; Singapore's own sgFence run is gone (no double fence).
for (const id of ["singapore", "jeddah", "vegas"]) {
  test(`${id}: barrier.fence is set and the wall-top fence is built`, () => {
    const t = build(id);
    assert.ok(t.def.barrier.fence > 2.1, `${id}: barrier.fence ${t.def.barrier.fence}`);
    const posts = t.graph.nodes.filter((nd) => /^fence-post\|/.test(nd.model) && nd.meta && nd.meta.kind === "fence");
    // #8189: at detail 0 a post stands every >= 20 m, not one per sheet (Monaco 227).
    assert.ok(posts.length > 200, `${id}: ${posts.length} fence posts`);
  });
}
for (const id of ["singapore", "jeddah", "vegas"]) {
  test(`${id}: its scenery draws no fence of its own (the engine's wall-top fence covers it)`, async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(path.join(ROOT, "js", "circuits", "scenery", `${id}.js`), "utf8").replace(/\/\/.*$/gm, "");
    assert.ok(!/\bfence\(|sgFence|SG_FENCE/.test(src), `${id}: a scenery fence() run would double the engine fence`);
  });
}

// #15314: sponsorHoarding books no driving limit, so a board must stand outside the
// one that is there, along its whole length (a straight board cuts into a bend).
for (const id of ["miami", "albert_park", "mexico"]) {
  test(`${id}: no trackside board of the 14 m runs stands inside the driving limit`, () => {
    const S = ctx.sandbox.TrackScenery || ctx.sandbox.window.TrackScenery, scenery = S[id], pts = [];
    S[id] = function (api) {
      return scenery.call(this, Object.assign({}, api, { sponsorHoarding(...a) {
        const from = ctx.prims.length;
        api.sponsorHoarding(...a);
        if (!a[4] || a[4].step !== 14) return;
        for (const p of ctx.prims.slice(from)) {
          const pos = p.buf.pos._data || p.buf.pos;
          for (let i = p.s; i < p.e; i += 3) pts.push([pos[i], pos[i + 2]]);
          pts.push([(p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2]);
        }
      } }));
    };
    let t;
    try { t = T.build(T.LIST.find((d) => d.id === id)); } finally { S[id] = scenery; }
    assert.ok(pts.length > 100, `${id}: ${pts.length} board points`);
    let worst = -Infinity, at = "";
    for (const [x, z] of pts) for (let k = 0; k < t.n; k++) {
      const dx = x - t.px[k], dz = z - t.pz[k];
      if (dx * dx + dz * dz > 900 || Math.abs(dx * t.tx[k] + dz * t.tz[k]) > 2) continue;
      const l = dx * t.rx[k] + dz * t.rz[k], inside = (l > 0 ? t.barR : t.barL)[k] - Math.abs(l);
      if (inside > worst) { worst = inside; at = `${(k / t.n).toFixed(3)} ${l > 0 ? "right" : "left"}`; }
    }
    ctx.trim(0); ctx.release(t);
    assert.ok(worst < 0, `${id}: a board stands ${worst.toFixed(2)} m inside the limit at ${at}`);
  });
}
