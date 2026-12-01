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
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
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
