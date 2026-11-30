// #7639 (#7616 rows 2, 9) — stand bays and spectator-hill treads on a bend.
//
// 1. Bleachers and scaffold stands took their curveTier neighbours at
//    `round(step / ds)` with the 3D ds, while along() walks
//    `round(stepM / sceneryStepM)`. On fuji ds = 4.00019 and sceneryStepM = 4,
//    so a 6 m step walked 2 nodes but sized each bay to a 1-node chord: bays
//    came out half a station long with ~4 m gaps between them (median 0.56).
// 2. spectatorHill capped its treads at `spacing·(1 + κ·x)`. That κ is the x-z
//    cross product (NEGATIVE on a left turn) and x is +right, so the outside of
//    a bend has κ·x < 0 and the cap cut OUTSIDE treads short (median 0.38 of the
//    station pitch on jerez/okayama). stands.js fixed the same sign in #4967.
//
// Both load the real modules in the track-build VM and record what they emit.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));
const STANDS = fs.readFileSync(path.join(ROOT, "js/track/scenery/stands.js"), "utf8");

const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

// Longest box each bleacher / scaffold-stand station emits, over its pitch.
function bayRatios(id) {
  const env = buildContext();
  const Fresh = vm.runInContext(`(function(){${STANDS}\n;return SceneryStands;})()`, env.sandbox,
    { filename: absSrc("js/track/scenery/stands.js") });
  const ratios = [];
  const orig = env.sandbox.TrackScenery[id];
  env.sandbox.TrackScenery[id] = function (api) {
    for (const kind of ["bleacher", "scaffoldStand"]) {
      const real = api[kind];
      api[kind] = function (s0, s1, side, gap, opts) {
        let st = null;
        const ctx = Object.create(api);
        Object.assign(ctx, {
          out: {}, rejBox: () => false, noteSpan() {}, indexSolid() {},
          addCyl() {}, addFrustum() {}, addPrism() {},
          addBox(_o, _c, size) { if (st) st.max = Math.max(st.max, size[2]); },
        });
        const along = (a0, a1, m, fn, tag) => api.along(a0, a1, m, (k, spacing) => {
          st = { spacing, max: 0 };
          try { fn(k, spacing); } finally { if (st.max > 0) ratios.push(st.max / st.spacing); st = null; }
        }, tag);
        Fresh.create(ctx, along)[kind](s0, s1, side, gap, opts);
        return real.apply(this, arguments);
      };
    }
    return orig(api);
  };
  const track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === id), {});
  env.release(track);
  return ratios;
}

test("fuji bleacher / scaffold bays run the full station pitch (#7639 row 1)", () => {
  const r = bayRatios("fuji");
  assert.ok(r.length >= 20, `fuji: expected bleacher/scaffold stations, got ${r.length}`);
  const m = median(r);
  assert.ok(m >= 0.85, `fuji: median bay / station pitch ${m.toFixed(3)} (half-length bays read ~0.56)`);
});

// spectatorHill tread lengths over the station pitch, split by the side of
// the bend (centreline curvature, measured the same way the hill measures κ).
function treadRatios(id) {
  const env = buildContext();
  const realNature = env.sandbox.SceneryNature;
  const st = { inHill: false, side: 0, cur: null, rows: [] };
  env.sandbox.SceneryNature = { create(ctx) {
    const proxy = Object.create(ctx);
    proxy.addBox = function (_o, _c, size) {
      if (st.cur) st.cur.sizes.push(size.slice());
      return ctx.addBox.apply(this, arguments);
    };
    proxy.along = (a0, a1, m, fn, tag) => ctx.along(a0, a1, m, (k, spacing) => {
      if (!st.inHill) return fn(k, spacing);
      st.cur = { k, spacing, side: st.side, sizes: [] };
      try { fn(k, spacing); } finally { st.rows.push(st.cur); st.cur = null; }
    }, tag);
    const res = realNature.create(proxy);
    const hill = res.spectatorHill;
    res.spectatorHill = function (_s0, _s1, side) {
      st.inHill = true; st.side = side;
      try { return hill.apply(this, arguments); } finally { st.inHill = false; }
    };
    return res;
  } };
  const track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === id), {});
  const n = track.px.length;
  const curv = (k) => {
    const a = (k - 2 + n) % n, b = (k + 2) % n;
    const e1x = track.px[k] - track.px[a], e1z = track.pz[k] - track.pz[a];
    const e2x = track.px[b] - track.px[k], e2z = track.pz[b] - track.pz[k];
    return 2 * Math.atan2(e1x * e2z - e1z * e2x, e1x * e2x + e1z * e2z) /
      (Math.hypot(e1x, e1z) + Math.hypot(e2x, e2z));
  };
  const outside = [], inside = [];
  for (const r of st.rows) {
    const c = curv(r.k);
    if (Math.abs(c) < 0.004) continue; // a straight has no outside
    for (const s of r.sizes) {
      if (Math.abs(s[0] - 2.0) > 1e-6) continue; // tread boxes: the default 2 m row depth
      (c * r.side < 0 ? outside : inside).push(s[2] / r.spacing);
    }
  }
  env.release(track);
  return { outside, inside };
}

for (const id of ["jerez", "okayama"]) {
  test(`${id} spectatorHill: outside-of-bend treads are not cut short (#7639 row 2)`, () => {
    const { outside, inside } = treadRatios(id);
    assert.ok(outside.length >= 50, `${id}: expected outside-of-bend treads, got ${outside.length}`);
    const mo = median(outside);
    // The outside arc is LONGER than the centreline step; the bisector fit and
    // the live-terrain bend shrink trim it, but never below ~0.85 of the pitch.
    assert.ok(mo >= 0.8, `${id}: outside tread median ${mo.toFixed(3)} of the pitch (the 1 + κ·x cap read ~0.38)`);
    if (inside.length >= 10) {
      const mi = median(inside);
      assert.ok(mo >= mi, `${id}: outside treads (${mo.toFixed(3)}) shorter than inside (${mi.toFixed(3)})`);
    }
  });
}
