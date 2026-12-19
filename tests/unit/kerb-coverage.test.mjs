// kerb-coverage — every circuit's corners have a kerb the car can drive over, and it is the kerb that is drawn
// (#13751, Bryce 2026-12-18: "make sure all tracks have actual drive over kerbs").
//
// buildKerbSteps (js/track/core/mesh.js) kerbs findCorners peaks above 0.006 rad/m (R ~167 m); on b3bb2553 that
// left 46 curated turns on 21 circuits bare (jeddah T11-T26, imola Tamburello, monaco T2/T9...). TrackSurface.turnCorners
// now gives each curated turn still bare a pair of its own. For EVERY circuit, this test:
//   - takes each def.turns apex whose built curvature (max within ±30 m) is at least MIN_K, and asserts
//     Tracks.onKerb reads kerb on the inside within ±20 m of it and on the outside within 80 m after it, at
//     both hw-0.3 (on the road) and hw+0.5 (on the kerb);
//   - asserts the painted kerb quads (recorded through the track._kerb strip hook) are exactly the physics mask
//     (track.kerbL / kerbR): a drawn kerb the car cannot ride, or a rideable one with no paint, is a defect;
//   - asserts every scenery bankedKerbStrip node rides as kerb (def.kerbStrips) at the strip's centre.
//
// Run: node --test tests/unit/kerb-coverage.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/track/verify-track.cjs"));

const MIN_K = 1 / 550, APEX_M = 20, EXIT_M = 80, PEAK_M = 30;
const Tracks = buildContext(null, { quiet: true }), ctx = Tracks._vmContext;
const ONLY = (process.env.APEX_CIRCUITS || "").split(",").filter(Boolean);
const defs = Tracks.LIST.filter((d) => !ONLY.length || ONLY.includes(d.id));

test("the fleet is all here", () => {
  if (!ONLY.length) assert.ok(defs.length >= 52, `${defs.length} circuits`);
});

for (const base of defs) {
  test(`${base.id}: every curated turn has a rideable kerb, and the drawn kerb is the rideable one`, () => {
    const id = base.id, calls = [], orig = ctx.TrackScenery[id];
    if (orig) ctx.TrackScenery[id] = (api) => orig(Object.assign({}, api, {
      bankedKerbStrip: (...a) => { calls.push(a.slice(0, 3)); return api.bankedKerbStrip(...a); },
    }));
    let track;
    try { track = Tracks.build(base); } finally { if (orig) ctx.TrackScenery[id] = orig; }
    const def = track.def, n = track.n, ds = track.total / n, onKerb = Tracks.onKerb;
    const wrap = (k) => ((k % n) + n) % n;

    // Drawn == rideable: re-lay the road with a strip recorder in the kerbProfile hook slot.
    const quad = { "-1": new Uint8Array(n), "1": new Uint8Array(n) };
    track._kerb = () => (k0, k1, side) => { for (let k = k0; k < k1; k++) quad[side][wrap(k)] = 1; };
    try { ctx.TrackMesh.buildRoad(track); } finally { delete track._kerb; }
    const bad = [];
    for (let k = 0; k < n; k++) {
      if (!!track.kerbL[k] !== !!quad["-1"][k]) bad.push(`L k=${k} mask=${track.kerbL[k]} paint=${quad["-1"][k]}`);
      if (!!track.kerbR[k] !== !!quad["1"][k]) bad.push(`R k=${k} mask=${track.kerbR[k]} paint=${quad["1"][k]}`);
    }
    assert.deepEqual(bad.slice(0, 6), [], `${id}: ${bad.length} nodes where the painted kerb and the physics mask differ`);

    // Scenery kerb strips ride.
    const stripMiss = [];
    for (const [s0, s1, side0] of calls) {
      const r = ctx.TrackSpace.sceneryRange(def, s0, s1), side = def.reverse ? -side0 : side0;
      const k0 = ctx.M4.wrapIndex(r.s0 * n, n), k1 = ctx.M4.wrapIndex(r.s1 * n, n);
      for (let i = 0, sp = wrap(k1 - k0); i <= sp; i++) {
        const k = (k0 + i) % n;
        if (!onKerb(track, (k + 0.5) * ds, side * (track.hw[k] + 1.35))) stripMiss.push(`k=${k} side=${side}`);
      }
    }
    assert.deepEqual(stripMiss.slice(0, 6), [], `${id}: ${stripMiss.length} drawn bankedKerbStrip nodes ride as grass`);

    // Every curated turn above MIN_K: inside kerb at the apex, outside kerb on the exit.
    const turns = def.turns || [];
    assert.ok(turns.length > 0, `${id}: no curated turns`);
    const rides = (k0, k1, side, d) => {
      for (let k = k0; k <= k1; k++) { const i = wrap(k); if (onKerb(track, (i + 0.5) * ds, side * (track.hw[i] + d)) > 0) return true; }
      return false;
    };
    const bare = [];
    turns.forEach((t, ti) => {
      const a = Math.round(ctx.TrackSpace.wrap01(t) * n) % n, w = Math.round(PEAK_M / ds);
      let kb = a, kv = 0;
      for (let i = -w; i <= w; i++) {
        const c = ctx.TrackSpline.curvature(track, wrap(a + i) * ds);
        if (Math.abs(c) > Math.abs(kv)) { kv = c; kb = a + i; }
      }
      if (Math.abs(kv) < MIN_K) return;
      const inside = kv > 0 ? -1 : 1, aw = Math.round(APEX_M / ds), ew = Math.round(EXIT_M / ds);
      const miss = [];
      for (const d of [-0.3, 0.5]) {
        if (!rides(kb - aw, kb + aw, inside, d)) miss.push(`apex@hw${d > 0 ? "+" : ""}${d}`);
        if (!rides(kb, kb + ew, -inside, d)) miss.push(`exit@hw${d > 0 ? "+" : ""}${d}`);
      }
      if (miss.length) bare.push(`T${ti + 1} (R${Math.round(1 / Math.abs(kv))} m): ${miss.join(" ")}`);
    });
    assert.deepEqual(bare, [], `${id}: curated turns with no rideable kerb`);
  });
}
