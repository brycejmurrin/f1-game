// Positive seating rake for every grandstandEx call on bahrain.
//
// Root cause (2026-09): grandstandEx emitted the back shell / roof even when
// every crowdBank riser was rejected by rejBox on a neighbouring-leg fold.
// Bahrain's T1 stand (s=0.05 gap=24) and the far pit-straight stand (s=0.985
// gap=90) shipped as hollow boxes whose height-vs-lateral slope went negative
// — seats that "face the desert". The engine now suppresses a stand with no
// seating rows (and nudges the gap outward first); this test rebuilds bahrain,
// wraps api.grandstandEx the same way as scenery-briefs/_probe/stands.cjs, and
// asserts every call that emits keeps a positive rake with a plausible prim
// count. No relaxed threshold — a hollow shell fails.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

function standRake(env, api, real, s, side, gap, len, shell, crowd, opts) {
  const from = env.mark();
  real.call(api, s, side, gap, len, shell, crowd, opts);
  const batch = env.prims.slice(from);
  const k = Math.round(s * api.n) % api.n;
  const aEdge = api.anchor(k, side, 0);
  const r = aEdge.r;
  const pts = [];
  for (const p of batch) {
    const cx = (p.minX + p.maxX) / 2;
    const cy = (p.minY + p.maxY) / 2;
    const cz = (p.minZ + p.maxZ) / 2;
    const lat = side * ((cx - aEdge.c[0]) * r[0] + (cz - aEdge.c[2]) * r[2]);
    pts.push({ lat, y: cy, h: p.maxY - p.minY });
  }
  const seating = pts.filter((p) => p.h < 3.5 && p.lat > gap - 2 && p.lat < gap + 20);
  const use = seating.length >= 3 ? seating : pts;
  let slope = 0;
  if (use.length >= 2) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0, nPts = use.length;
    for (const p of use) { sx += p.lat; sy += p.y; sxx += p.lat * p.lat; sxy += p.lat * p.y; }
    const den = nPts * sxx - sx * sx;
    slope = Math.abs(den) < 1e-9 ? 0 : (nPts * sxy - sx * sy) / den;
  }
  return { s, side, gap, len, prims: batch.length, seating: seating.length, slope };
}

test("bahrain grandstandEx calls keep positive seating rake (no hollow shells)", () => {
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "bahrain");
  assert.ok(def, "bahrain def");
  const orig = env.sandbox.TrackScenery.bahrain;
  assert.equal(typeof orig, "function", "bahrain scenery callback");
  // Asset discovery reads the registered callback before either build mode runs.
  const source = env.sandbox.TrackDef.scenerySource(def, env.sandbox.TrackScenery);
  assert.match(source, /modelGroup\("bahrain-main-tribuna"/);
  const calls = [];
  env.sandbox.TrackScenery.bahrain = function (api) {
    const real = api.grandstandEx;
    api.grandstandEx = function (s, side, gap, len, shell, crowd, opts) {
      calls.push(standRake(env, api, real, s, side, gap, len, shell, crowd, opts));
    };
    return orig(api);
  };
  const track = env.Tracks.build(def, {});
  env.release(track);

  assert.ok(calls.length >= 20, `expected many grandstandEx calls, got ${calls.length}`);
  // "Bahrain has grandstands", asserted directly: the skip below treats a
  // zero-prim stand as a guarded suppression, so a grandstandEx that emitted
  // NOTHING anywhere passed this test. Suppression is the exception (today all
  // 20 calls emit); the main-straight and Turn 1 stands are the venue's.
  const emitting = calls.filter((c) => c.prims > 0);
  assert.ok(emitting.length >= Math.ceil(calls.length * 0.9),
    `only ${emitting.length}/${calls.length} bahrain grandstandEx calls emitted geometry`);
  for (const [s, what] of [[0.984, "main straight"], [0.025, "Turn 1"]]) {
    const c = calls.find((x) => Math.abs(x.s - s) < 0.002);
    assert.ok(c, `bahrain authors a ${what} grandstand near s=${s}`);
    assert.ok(c.prims >= 40 && c.seating >= 20,
      `${what} grandstand must ship with seating (prims ${c.prims}, seating ${c.seating})`);
  }
  const bad = [];
  for (const c of calls) {
    // A fully suppressed stand (onTrack / no seating after nudge) emits 0
    // prims — that is the guarded outcome, not a hollow shell. Anything that
    // did emit must rise away from the track with a full crowd bank.
    if (c.prims === 0) continue;
    if (c.prims < 40) bad.push(`${c.s}@gap${c.gap}: hollow? ${c.prims} prims`);
    if (c.slope < 0.5) bad.push(`${c.s}@gap${c.gap}: slope ${c.slope.toFixed(3)} < 0.5`);
    if (c.seating < 20) bad.push(`${c.s}@gap${c.gap}: seating ${c.seating} < 20`);
  }
  assert.deepEqual(bad, [], "bahrain hollow / backwards stands:\n  " + bad.join("\n  "));
});

test("grandstandEx suppresses a shell when seating cannot clear rejBox", () => {
  // Rebuild bahrain with a probe that forces a stand onto the known fold at
  // s=0.985 gap=90 (pre-fix call site): seating cannot place at any nudge,
  // so the stand must emit ZERO prims — not a roof-only box.
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "bahrain");
  let probe = null;
  env.sandbox.TrackScenery.bahrain = function (api) {
    const real = api.grandstandEx;
    const from = env.mark();
    real(0.985, 1, 90, 80, [0.86, 0.84, 0.78], [0.12, 0.28, 0.55],
      { roof: "cantilever", endWalls: true, pylons: true });
    probe = { prims: env.prims.length - from };
  };
  const track = env.Tracks.build(def, {});
  env.release(track);
  assert.ok(probe, "probe ran");
  assert.equal(probe.prims, 0,
    `fold-site stand must suppress entirely, got ${probe.prims} prims (hollow shell)`);
});

test("crowd-bank riser reject test runs once per row (#11579 m1)", () => {
  // An upper tier used to ask crowdBank(…, dry) and then call it again for
  // real, so every riser row's rejBox ran twice. Spy on the rejBox that
  // createCrowd closes over: each riser slab ([1.3, 1.5, len] at one centre)
  // may be tested once per build. Bahrain's own stands are one tier, so the
  // probe adds a 3-tier stand on the main straight.
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "bahrain");
  const real = env.sandbox.SceneryStands;
  const orig = env.sandbox.TrackScenery.bahrain;
  const seen = new Map();
  let probe = null;
  env.sandbox.SceneryStands = Object.assign({}, real, {
    createCrowd(ctx, anchor, groundUnder) {
      const spy = Object.create(ctx);
      spy.rejBox = (c, sz, basis) => {
        if (sz[0] === 1.3 && sz[1] === 1.5) {
          const key = `${c.map((v) => v.toFixed(4)).join(",")}|${sz[2]}`;
          seen.set(key, (seen.get(key) || 0) + 1);
        }
        return ctx.rejBox(c, sz, basis);
      };
      return real.createCrowd(spy, anchor, groundUnder);
    },
  });
  env.sandbox.TrackScenery.bahrain = function (api) {
    orig(api);
    const from = env.mark(), before = seen.size;
    api.grandstandEx(0.95, 1, 30, 70, null, null, { tiers: 3 });
    probe = { prims: env.prims.length - from, rows: seen.size - before };
  };
  try {
    env.release(env.Tracks.build(def, {}));
  } finally {
    env.sandbox.SceneryStands = real;
  }
  assert.ok(probe && probe.prims > 40, `3-tier probe stand emitted ${probe && probe.prims} prims`);
  assert.ok(probe.rows >= 9, `3-tier probe tested ${probe.rows} riser rows (expected all three tiers)`);
  const twice = [...seen].filter(([, n]) => n > 1);
  assert.deepEqual(twice.slice(0, 5), [],
    `${twice.length}/${seen.size} riser rows ran their reject test more than once`);
});

test("both main tribunas show their seat rake to the track (#15311)", () => {
  // One full-height cream box used to enclose all three seat banks. Spy on addBox and
  // ask that the track-side top edge of every bank lies inside no other box of its stand.
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === "bahrain");
  const orig = env.sandbox.TrackScenery.bahrain;
  const boxes = [];
  env.sandbox.TrackScenery.bahrain = function (api) {
    const real = api.addBox;
    api.addBox = function (out, c, size, col, b) {
      boxes.push({ c, size, b, col });
      return real.apply(this, arguments);
    };
    return orig(api);
  };
  env.release(env.Tracks.build(def, {}));

  // The rakes are the only boxes over 2 x 2 x 45 m in the two seat colours; the buried ones matched too.
  const SEATS = ["0.18,0.18,0.21", "0.14,0.22,0.42"];
  const seats = boxes.filter((x) => x.size[0] >= 2 && x.size[1] >= 2 && x.size[2] > 45 && SEATS.includes(String(x.col)));
  assert.equal(seats.length, 6, "three seat banks on each of the two main tribunas");
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const hidden = [];
  for (const s of seats) {
    const [r, u] = s.b;   // both stands sit on side -1: the road is along +r
    const p = s.c.map((v, i) => v + r[i] * (s.size[0] / 2 - 0.1) + u[i] * (s.size[1] / 2 - 0.15));
    for (const o of boxes) {
      if (o === s || !o.b) continue;
      const d = p.map((v, i) => v - o.c[i]);
      if ([0, 1, 2].every((i) => Math.abs(dot(d, o.b[i])) < o.size[i] / 2)) hidden.push(o.size.map((v) => +v.toFixed(1)).join("x"));
    }
  }
  assert.deepEqual(hidden, [], "seat banks buried inside another box");
});
