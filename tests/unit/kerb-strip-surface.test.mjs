// kerb-strip-surface — the scenery's raised bankedKerbStrip ribbons drive as
// KERB, not grass (#7643, Bryce's D2 A: physics follows the look).
//
// The strip sits 1.35 m past the road edge, 1.05 m deep (hw+0.825 .. hw+1.875),
// outside onKerb's painted-kerb band (hw+1.1) and mostly on nodes findCorners
// never marks. On base every strip node at the strip's centre read as grass
// (albert_park 0/340, zandvoort 0/216, portimao 0/583, qatar 0/192). Each
// circuit's def.kerbStrips now carries the spans; this test captures the real
// scenery calls, so a strip added without its span fails here.
//
// Run: node --test tests/unit/kerb-strip-surface.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

const IDS = ["albert_park", "zandvoort", "portimao", "qatar"];
let T = null;
const engine = () => { T = T || buildContext(null, { quiet: true }); return T; };

/** Build `id` (def overrides in `extra`) and record its scenery's bankedKerbStrip calls. */
function buildCapturing(id, extra) {
  const Tracks = engine(), ctx = Tracks._vmContext;
  const base = Tracks.LIST.find((d) => d.id === id);
  assert.ok(base, id);
  const def = Object.assign({}, base, extra || {});
  const calls = [], orig = ctx.TrackScenery[id];
  ctx.TrackScenery[id] = (api) => orig(Object.assign({}, api, {
    bankedKerbStrip: (...a) => { calls.push(a.slice(0, 3)); return api.bankedKerbStrip(...a); },
  }));
  try { return { def, calls, track: Tracks.build(def), ctx }; }
  finally { ctx.TrackScenery[id] = orig; }
}

/** The engine nodes a strip call covers, walked as the wrapped `along` walks them. */
function stripNodes(ctx, def, n, [s0, s1, side0]) {
  const r = ctx.TrackSpace.sceneryRange(def, s0, s1), side = def.reverse ? -side0 : side0;
  const k0 = ctx.M4.wrapIndex(r.s0 * n, n), k1 = ctx.M4.wrapIndex(r.s1 * n, n);
  const out = [];
  for (let i = 0, span = ((k1 - k0) + n) % n; i <= span; i++) out.push((k0 + i) % n);
  return { side, nodes: out };
}

for (const id of IDS) {
  test(`${id}: every bankedKerbStrip node reads as kerb across the drawn strip`, () => {
    const { def, calls, track, ctx } = buildCapturing(id);
    assert.ok(calls.length > 0, `${id} scenery lays no bankedKerbStrip`);
    assert.ok(Array.isArray(def.kerbStrips) && def.kerbStrips.length, `${id}: built def lost kerbStrips`);
    const n = track.n, L = track.total, onKerb = ctx.Tracks.onKerb;
    let nodes = 0;
    const miss = [];
    for (const call of calls) {
      const { side, nodes: ks } = stripNodes(ctx, def, n, call);
      for (const k of ks) {
        const s = (k + 0.5) * L / n, hw = track.hw[k];
        nodes++;
        for (const d of [0.85, 1.35, 1.85]) {
          if (!onKerb(track, s, side * (hw + d))) miss.push(`k=${k} side=${side} hw+${d}`);
        }
        // Past the strip is grass again.
        assert.equal(onKerb(track, s, side * (hw + 2.3)), 0, `${id} k=${k}: hw+2.3 must stay off the kerb`);
      }
    }
    assert.ok(nodes > 20, `${id}: ${nodes} strip nodes`);
    assert.deepEqual(miss.slice(0, 8), [], `${id}: ${miss.length} strip samples read as grass`);
  });
}

test("the strip mask leaves the painted-kerb band and the road edge exactly as before", () => {
  const id = "zandvoort";
  const a = buildCapturing(id), b = buildCapturing(id, { kerbStrips: undefined });
  assert.deepEqual(Array.from(a.track.kerbL), Array.from(b.track.kerbL));
  assert.deepEqual(Array.from(a.track.kerbR), Array.from(b.track.kerbR));
  const n = a.track.n, L = a.track.total, onKerb = a.ctx.Tracks.onKerb;
  for (let k = 0; k < n; k++) {
    const s = (k + 0.5) * L / n, hw = a.track.hw[k];
    for (const x of [hw - 0.3, hw + 0.4, -(hw - 0.3), -(hw + 0.4)]) {
      assert.equal(onKerb(a.track, s, x), onKerb(b.track, s, x), `k=${k} x=${x.toFixed(2)}`);
    }
  }
  assert.equal(b.track.kerbStripR.reduce((m, v) => m + v, 0), 0, "no def.kerbStrips → an empty mask");
});

test("kerb KW / KH0 have one home: TrackMesh.kerbDims, read by scenery/detail.js (#7611 A4)", async () => {
  const { ctx } = buildCapturing("monza");
  const TM = ctx.TrackMesh;
  assert.equal(typeof TM.kerbDims, "function", "TrackMesh exports kerbDims");
  assert.deepEqual({ ...TM.kerbDims(undefined) }, { KW: 0.9, KH0: 0.06 });
  assert.deepEqual({ ...TM.kerbDims("rumble") }, { KW: 0.9, KH0: 0.07 });
  assert.deepEqual({ ...TM.kerbDims("sausage") }, { KW: 1.05, KH0: 0.09 });
  // onKerb's painted-kerb bound derives from the widest KW (0.05 gap + 1.05 = the historic 1.1 m).
  assert.ok(Math.abs(TM.KERB_RIDE - (0.05 + TM.kerbDims("sausage").KW)) < 1e-12, "KERB_RIDE derives from KW");
  const fs = await import("node:fs");
  const detail = fs.readFileSync(path.join(ROOT, "js/track/scenery/detail.js"), "utf8");
  assert.match(detail, /TrackMesh\.kerbDims\(/, "detail.js reads the exported kerb size");
  assert.doesNotMatch(detail, /KW:\s*style/, "detail.js no longer mirrors KW by hand");
});

test("onKerb's painted-kerb band ends at hw + KERB_RIDE", () => {
  const { track, ctx } = buildCapturing("monza");
  const R = ctx.TrackMesh.KERB_RIDE, n = track.n, L = track.total;
  let k = -1;
  for (let i = 0; i < n && k < 0; i++) if (track.kerbR[i] && !(track.kerbStripR && track.kerbStripR[i])) k = i;
  assert.ok(k >= 0, "monza has a plain right kerb node");
  const s = (k + 0.5) * L / n, hw = track.hw[k];
  assert.equal(ctx.TrackMesh.onKerb(track, s, hw + R - 1e-3), 1);
  assert.equal(ctx.TrackMesh.onKerb(track, s, hw + R + 1e-3), 0);
});

// #7703: "looks like a kerb ⇒ drives like a kerb" on every circuit. tools/track/kerb-inventory.cjs finds
// each red/white kerb-height element the scenery draws near the road edge and reads Tracks.onKerb where
// a car centre can reach it. On base 21 drove as grass: silverstone 4 and miami 2 bankedKerbStrip runs,
// monza 5 raised chicane blocks (hw+3.7..4.7), mexico 7, montreal 2 and interlagos 1 run-off kerb paints.
const { inventory } = require(path.join(ROOT, "tools/track/kerb-inventory.cjs"));
for (const id of ["silverstone", "miami", "monza", "mexico", "montreal", "interlagos"]) {
  test(`${id}: every kerb-looking scenery element drives as kerb (#7703)`, () => {
    const rows = inventory(id).filter((r) => r.kerbLooking && r.kind.startsWith("scenery"));
    assert.ok(rows.length > 0, `${id}: the inventory found no kerb-looking scenery`);
    const bad = rows.filter((r) => r.verdict === "GRASS" || r.verdict === "partial")
      .map((r) => `${r.source} side=${r.side} ${r.s0}-${r.s1} ${r.lat} onKerb=${r.onKerb}`);
    assert.deepEqual(bad, [], `${id}: ${bad.length} kerb-looking elements drive as grass`);
  });
}

// Silverstone's corner kerb strips sit ON their corners: each drawn bankedKerbStrip, and its def.kerbStrips
// mirror (what physics reads), spans a curated def.turns apex. The "Copse" pair shipped 150-330 m past Copse.
test("silverstone: every bankedKerbStrip and its kerbStrips mirror span a def.turns apex", () => {
  const { def, calls, track, ctx } = buildCapturing("silverstone");
  const n = track.n, apexes = def.turns.map((f) => Math.floor(f * n));
  const key = (z) => z.slice(0, 3).join(",");
  assert.deepEqual(calls.map(key).sort(), Array.from(def.kerbStrips, key).sort(), "def.kerbStrips mirrors the scenery calls");
  const off = calls.filter((c) => !apexes.some((a) => stripNodes(ctx, def, n, c).nodes.includes(a)))
    .map((c) => `[${c}] engine ${stripNodes(ctx, def, n, c).nodes[0] / n}`);
  assert.deepEqual(off, [], "strips that cover no corner apex");
});

test("a kerbStrips entry's own lateral band replaces the default hw+0.8..1.9 (#7703)", () => {
  const id = "zandvoort", base = engine().LIST.find((d) => d.id === id);
  const wide = buildCapturing(id, { kerbStrips: base.kerbStrips.map((z) => [z[0], z[1], z[2], 3, 5]) });
  const def = buildCapturing(id);
  const n = def.track.n, L = def.track.total, onKerb = def.ctx.Tracks.onKerb;
  let checked = 0;
  for (let k = 0; k < n; k++) {
    for (const side of [-1, 1]) {
      if (!(side > 0 ? def.track.kerbStripR : def.track.kerbStripL)[k]) continue;
      if ((side > 0 ? def.track.kerbR : def.track.kerbL)[k]) continue;   // the painted band reads hw+1.1 either way
      const s = (k + 0.5) * L / n, hw = def.track.hw[k];
      assert.equal(onKerb(def.track, s, side * (hw + 1.35)), 1, `default band k=${k}`);
      assert.equal(onKerb(def.track, s, side * (hw + 4)), 0, `default band ends at 1.9, k=${k}`);
      assert.equal(onKerb(wide.track, s, side * (hw + 1.35)), 0, `own band starts at 3, k=${k}`);
      assert.equal(onKerb(wide.track, s, side * (hw + 4)), 1, `own band covers 4, k=${k}`);
      checked++;
    }
  }
  assert.ok(checked > 20, `${checked} strip nodes checked`);
});

test("a whole-lap kerbStrip [0, 1, side] marks every node, not node 0 alone (#9056)", () => {
  const { def, track } = buildCapturing("monza", { kerbStrips: [[0, 1, 1]] });
  const m = def.reverse ? track.kerbStripL : track.kerbStripR, n = track.n;
  const marked = m.reduce((a, v) => a + v, 0);
  assert.equal(marked, n, `${marked} of ${n} nodes marked`);
});

// #11011 G343: kerbEdge returns a kerb's outer edge while the car is still in
// the gap inside it, so kerbGrassDepth read `ax - edge` < 0 there. The depth
// is how far onto the grass the car is: never negative.
test("albert_park: kerbGrassDepth in the gap inside a kerb's edge is 0, never negative (#11011 G343)", () => {
  const { track } = buildCapturing("albert_park");
  const Tracks = engine();
  let inGap = 0;
  for (let k = 0; k < track.n; k++) {
    const s = (k + 0.5) * track.total / track.n, hw = track.hw[k];
    for (const sg of [1, -1]) for (const off of [0.2, 0.6, 1.0, 1.4, 1.8]) {
      const x = sg * (hw + off), edge = Tracks._vmContext.TrackMesh.kerbEdge(track, s, x);
      if (!(edge > hw + off)) continue;
      inGap++;
      assert.equal(Tracks.kerbGrassDepth(track, s, x, hw), 0, `node ${k} x ${x.toFixed(2)} edge ${edge.toFixed(2)}`);
    }
  }
  assert.ok(inGap > 100, `the sweep reached the in-gap band (${inGap} samples)`);
});

// #11011 G344: a varying-bank row spreads columns 2..11 evenly, so columns 5..8
// sit at ±w/3 and ±w/9. The running-surface fold clamp covered 0..4 / 9..13
// only, so a fold limit under w/3 pulled column 4 inside column 5.
test("foldClamp keeps a varying row's columns in order at a narrow fold (#11011 G344)", () => {
  const { foldClamp } = engine()._vmContext.TrackMesh;
  const w = 6, row = () => {
    const offs = new Float64Array(14);
    offs[0] = -w - 2; offs[1] = -w - 1; offs[12] = w + 1; offs[13] = w + 2;
    for (let v = 2; v <= 11; v++) offs[v] = w * ((v - 2) * 2 / 9 - 1);
    return offs;
  };
  const ordered = (o) => { for (let v = 1; v < 14; v++) if (o[v] < o[v - 1] - 1e-12) return v; return 0; };
  for (const [fold, side] of [[[1.0, Infinity], "left"], [[Infinity, 1.0], "right"], [[0.5, 1.5], "both"]]) {
    const o = foldClamp(row(), w, fold, true);
    assert.equal(ordered(o), 0, `${side}: column ${ordered(o)} inverts: ${Array.from(o).map((v) => v.toFixed(2)).join(" ")}`);
    if (fold[0] !== Infinity) assert.ok(o[0] >= -Math.max(0.4, fold[0]) - 1e-12, `${side}: left verge inside the fold`);
    if (fold[1] !== Infinity) assert.ok(o[13] <= Math.max(0.4, fold[1]) + 1e-12, `${side}: right verge inside the fold`);
  }
  // A flat row (no varying bank) clamps 0..4 / 9..13 as before; its centre columns are untouched.
  const flat = new Float64Array([-9, -8, -6, -4, -2, -0.35, 0, 0, 0.35, 2, 4, 6, 8, 9]);
  const o = foldClamp(Float64Array.from(flat), w, [1.0, Infinity], false);
  assert.deepEqual(Array.from(o.slice(5)), Array.from(flat.slice(5)));
  assert.deepEqual(Array.from(o.slice(0, 5)), [-1, -1, -1, -1, -1]);
});
