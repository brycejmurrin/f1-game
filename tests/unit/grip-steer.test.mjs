/* grip-steer.test.mjs — own-state steering cap (plan slice 1).
 *
 * Fail-before: without GripSteer, notch-1 identity / peak clamp / no-curvature
 * contract cannot hold. Run: node --test tests/unit/grip-steer.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/physics/grip-steer.js"), "utf8");
// The real M4 (clamp / lerp / smoothEdge) and the real PhysicsConsts
// (SLIP_VX_FLOOR; tyrePeakX is π/2 here: this VM has no TyreModel).
const ctx = { PhysicsConsts };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/core/mat4.js") });
vm.runInNewContext(SRC.replace(/^const\b/gm, "var"), ctx);
const GS = ctx.GripSteer;
assert.ok(GS && GS.apply, "GripSteer IIFE must assign the global");

test("source never names Tracks, curvature, or kCur", () => {
  assert.equal(/Tracks/.test(SRC), false);
  assert.equal(/\bcurvature\b/.test(SRC), false);
  assert.equal(/\bkCur\b/.test(SRC), false);
});

test("assistK: notch 1 is OFF, 10 is full", () => {
  assert.equal(GS.assistK(1), 0);
  assert.equal(GS.assistK(0), 0);
  assert.equal(GS.assistK(10), 1);
  assert.ok(GS.assistK(8) > GS.assistK(6));
  assert.ok(GS.assistK(6) > 0);
});

test("apply at k=0 is identity (characterization bit-identical path)", () => {
  const d = 0.42;
  const out = GS.apply(d, { speed: 40, vLat: 2, yawRate: 0.3, muF: 20, csFront: 130, af: 1.3, ar: 1.5, shaped: 1, dt: 1 / 60 }, 0);
  assert.equal(out.delta, d);
});

test("apply at rest / reverse is identity even when k>0", () => {
  const d = 0.35;
  assert.equal(GS.apply(d, { speed: 0, muF: 20, csFront: 130, af: 1, ar: 1, dt: 1 / 60 }, 1).delta, d);
  assert.equal(GS.apply(d, { speed: -12, muF: 20, csFront: 130, af: 1, ar: 1, dt: 1 / 60 }, 1).delta, d);
});

test("at speed with full lock demand, |delta| is capped near the front peak", () => {
  const muF = 22, cs = 130;
  const alphaPk = (Math.PI / 2) * muF / cs * GS.TARGET;
  const demand = 0.7;
  let capSm = 0;
  let delta = demand;
  for (let i = 0; i < 30; i++) {
    const out = GS.apply(demand, {
      speed: 45, vLat: 0, yawRate: 0, muF, csFront: cs,
      af: 1.3, ar: 1.5, braking: false, shaped: 1, capSm, dt: 1 / 60,
    }, 1);
    delta = out.delta;
    capSm = out.capSm;
  }
  assert.ok(Math.abs(delta) < Math.abs(demand), "must reduce full-lock demand");
  assert.ok(Math.abs(delta) <= alphaPk * 1.15 + 1e-6,
    `capped delta ${delta} should sit near alphaPk ${alphaPk}`);
});

test("normal cornering (βr opposite steer) stays on the peak-slip cap, not the tight countersteer blend", () => {
  // Real bicycle sign: right steer (s>0) with positive yaw → βr typically < 0.
  // The old −s·βr weight fired the countersteer blend here and crushed lock
  // well below αpk (hairpin 0.27 → 0.15 at notch 8). +s·βr keeps w≈0.
  const muF = 18, cs = 130, af = 1.3, ar = 1.5;
  const alphaPk = (Math.PI / 2) * muF / cs * GS.TARGET;
  const driver = 0.27;
  const st = {
    speed: 12, vLat: 0.3, yawRate: 0.65, muF, csFront: cs, af, ar,
    braking: false, shaped: 1, dt: 1 / 60,
  };
  const vx = Math.max(Math.abs(st.speed), GS.VX_FLOOR);
  const betaR = Math.atan2(st.vLat - ar * st.yawRate, vx);
  assert.ok(betaR < 0, `expected βr opposite right steer, got ${betaR}`);
  let capSm = 0, delta = driver;
  for (let i = 0; i < 50; i++) {
    const out = GS.apply(driver, { ...st, capSm }, GS.assistK(8));
    delta = out.delta;
    capSm = out.capSm;
  }
  // Must not be crushed toward 0.28·αpk (the old false countersteer blend).
  // A tiny raise from the −βr self term is fine; the bug was a ~40% cut.
  assert.ok(delta > 0.22, `hairpin lock must not collapse below peak (got ${delta}, αpk=${alphaPk})`);
  assert.ok(Math.abs(delta - driver) / driver < 0.08, `lock stays near driver (got ${delta} vs ${driver})`);
});

test("rear slide opens countersteer room (cap tracks same-sign s·βr) and preserves correction", () => {
  const base = {
    speed: 40, muF: 20, csFront: 130, af: 1.3, ar: 1.5,
    braking: false, shaped: 0.2, dt: 1 / 60, yawRate: 0,
  };
  // Cap formula: capCtr = 0.28·αpk + s·βr. Steering into a right slide
  // (s=+1, βr>0) raises +s·βr and opens room; left countersteer (s=−1, βr>0)
  // keeps w≈0 and stays on capIn so the correction is not stripped.
  const alphaPk = (Math.PI / 2) * 20 / 130 * GS.TARGET;
  let capSm = 0;
  for (let i = 0; i < 40; i++) {
    capSm = GS.apply(-0.4, { ...base, vLat: 6, capSm }, 1).capSm;
  }
  assert.ok(capSm > 0.25 * alphaPk - 1e-6, `settled floor holds (capSm=${capSm}, floor=${0.25 * alphaPk})`);
  const caught = GS.apply(-0.4, { ...base, vLat: 6, capSm }, 1).delta;
  assert.ok(caught < 0, "countersteer direction preserved");
  assert.ok(Math.abs(caught) > 0.05, "countersteer still has authority");
  // Same-state slide: assist must not strip a modest left correction.
  const driver = -0.15;
  const slide = {
    speed: 20, vLat: 5, yawRate: 0.9, muF: 18, csFront: 130,
    af: 1.3, ar: 1.5, braking: false, shaped: -0.5, dt: 1 / 60,
  };
  let d = driver, c = 0;
  for (let i = 0; i < 50; i++) {
    const o = GS.apply(driver, { ...slide, capSm: c }, GS.assistK(8));
    d = o.delta; c = o.capSm;
  }
  assert.ok(d / driver >= 0.95, `slide countersteer retained ${(d / driver * 100).toFixed(1)}% (need ≥95%)`);
});

test("VX_FLOOR matches the player-forces slip |vx| floor (4 m/s)", () => {
  assert.equal(GS.VX_FLOOR, 4);
});

test("forPlayer is identity at OFF and pools without changing the apply result", () => {
  GS.setLevel(1);
  const c = { vLat: 1, yawRateCur: 0.2, speed: 30, gripSteerCapSm: 0 };
  const opts = { muF: 18, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 0.5, dt: 1 / 60 };
  assert.equal(GS.forPlayer(0.3, c, opts), 0.3);
  // Pooled (forPlayer through the one scratch) vs unpooled (apply() on a fresh
  // state bag, the car's capSm carried by hand), two cars interleaved so the
  // shared scratch is reused between them, at more than one level. The old
  // test only checked finiteness and never compared the two (#13155 m4).
  try {
    for (const lvl of [4, 8, 10]) {
      GS.setLevel(lvl);
      const kk = GS.assistK(lvl);
      const cars = [
        { vLat: 1, yawRateCur: 0.2, speed: 30, gripSteerCapSm: 0 },
        { vLat: -2.5, yawRateCur: -0.6, speed: 52, gripSteerCapSm: 0 },
      ];
      const optsOf = [opts, { muF: 24, csFront: 130, af: 1.3, ar: 1.5, braking: true, shaped: -0.7, dt: 1 / 60 }];
      const cap = [0, 0];
      const dOf = [0.3, -0.25];
      for (let i = 0; i < 6; i++) {
        // Both pooled calls first, so each one inherits the scratch the OTHER
        // car (or the last reference call) left behind — a pool that leaks
        // state between calls shows here, not hidden behind a fresh refill.
        const got = [0, 1].map((j) => GS.forPlayer(dOf[j], cars[j], optsOf[j]));
        for (const j of [0, 1]) {
          const car = cars[j], o = optsOf[j];
          const ref = GS.apply(dOf[j], { vLat: car.vLat, yawRate: car.yawRateCur, speed: car.speed, muF: o.muF, csFront: o.csFront,
            af: o.af, ar: o.ar, braking: o.braking, shaped: o.shaped, capSm: cap[j], dt: o.dt }, kk);
          const want = ref.delta; cap[j] = ref.capSm;   // read now: apply() returns the shared scratch
          assert.equal(got[j], want, `level ${lvl} car ${j} tick ${i}: pooled ${got[j]} vs unpooled ${want}`);
          assert.equal(car.gripSteerCapSm, cap[j], `level ${lvl} car ${j} tick ${i}: smoothed cap`);
          assert.ok(Math.abs(got[j]) <= Math.abs(dOf[j]) + 1e-9);
        }
      }
    }
  } finally { GS.setLevel(1); }
});

test("PlayerForces hands GripSteer the SHAPED lock |stick|^STEER_EXPO, not the raw stick (audit4 P1, DECISIONS #5)", () => {
  const pf = fs.readFileSync(path.join(ROOT, "js/physics/player-forces.js"), "utf8");
  // (The value PlayerForces hands over is asserted in tests/unit/vehicle-tick-alloc.test.mjs: grip.shaped === 0.35^expo.)
  assert.equal(/og\.shaped = steer;/.test(pf), false, "the raw stick is not the contract");
  // Why it matters: the self-aligning term scales by 1 - 0.7·|shaped|. At half stick and the
  // default expo (2.389) the shaped value is ~0.19, so the term keeps ~87 %, not 65 %.
  const st = (shaped) => ({ speed: 40, vLat: 1.5, yawRate: 0.2, muF: 18, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped, capSm: 0.05, dt: 1 / 60 });
  const expo = 2.389, half = Math.pow(0.5, expo);
  const raw = GS.apply(0.05, st(0.5), 1).delta, shaped = GS.apply(0.05, st(half), 1).delta;
  assert.notEqual(raw, shaped, "the shaped lock changes the self-aligning share");
  assert.ok(half > 0.18 && half < 0.2);
});

test("PRESETS bundle gripSteer: ROOKIE/RELAX on, STANDARD/PRO off", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/input/steer-tuning.js"), "utf8");
  const at = src.indexOf("const PRESETS = {");
  assert.notEqual(at, -1);
  const open = src.indexOf("{", at);
  let depth = 0, end = open;
  for (; end < src.length; end++) {
    const ch = src[end];
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) { end++; break; } }
  }
  const body = src.slice(open, end);
  const grab = (name) => {
    const m = body.match(new RegExp(name + ":\\s*\\{([^}]*)\\}", "s"));
    assert.ok(m, `preset ${name} missing`);
    const g = m[1].match(/gripSteer:\s*(\d+)/);
    assert.ok(g, `preset ${name} missing gripSteer`);
    return +g[1];
  };
  assert.equal(grab("rookie"), 8);
  assert.equal(grab("relax"), 6);
  assert.equal(grab("standard"), 1);
  assert.equal(grab("pro"), 1);
});

test("the cap aims at the FRONT curve's own peak slip (CURVE_PEAK_X_F), not the nominal pi/2", () => {
  // The front curve is rescaled to peak earlier (TyreModel.CURVE_PEAK_X_F ≈ 1.27
  // vs pi/2). Capping at (pi/2)·mu/cs·0.95 sat ~17 % past that peak, looser than
  // "cap at peak slip" says. A context WITH the real TyreModel pins the new cap.
  const tctx = { M4: ctx.M4, Math, Object, Log: { info() {}, debug() {}, warn() {}, error() {} } };
  tctx.window = tctx;   // consts.js assigns window.PhysicsConsts
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8").replace(/^const\b/gm, "var"), tctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/physics/tyre-model.js"), "utf8").replace(/^const\b/gm, "var"), tctx, { filename: absSrc("js/physics/tyre-model.js") });
  vm.runInNewContext(SRC.replace(/^const\b/gm, "var"), tctx);
  const TM = tctx.TyreModel, G2 = tctx.GripSteer;
  assert.ok(TM.CURVE_PEAK_X_F < TM.CURVE_PEAK_X, "premise: the front peaks earlier");
  const muF = 22, cs = 130;
  let capSm = 0, delta = 0.7;
  for (let i = 0; i < 60; i++) {
    const out = G2.apply(0.7, { speed: 45, vLat: 0, yawRate: 0, muF, csFront: cs, af: 1.3, ar: 1.5, braking: false, shaped: 1, capSm, dt: 1 / 60 }, 1);
    delta = out.delta; capSm = out.capSm;
  }
  const want = TM.CURVE_PEAK_X_F * muF / cs * G2.TARGET;
  assert.ok(Math.abs(delta - want) < 1e-3, `settled cap ${delta} vs peak-slip target ${want}`);
  const x = cs * delta / muF;
  assert.ok(x <= TM.CURVE_PEAK_X_F, `the capped slip stays on the rising side of the front's peak (x=${x}, peak ${TM.CURVE_PEAK_X_F})`);
  assert.ok(Math.abs(TM.lateralCurve(x, TM._t.CURVE_FLOOR, TM._t.CURVE_FALL_W)) > 0.99, "...and still delivers ~all of the front's grip");
});

test("first frame seeds the cap filter at the target cap (no crush from 0)", () => {
  const muF = 22, cs = 130;
  const alphaPk = (Math.PI / 2) * muF / cs * GS.TARGET;
  const st = { speed: 45, vLat: 0, yawRate: 0, muF, csFront: cs, af: 1.3, ar: 1.5, braking: false, shaped: 1, dt: 1 / 60 };
  const first = GS.apply(0.7, { ...st, capSm: 0 }, 1).capSm;
  assert.ok(first > 0.9 * alphaPk, `first-frame capSm ${first} should start near alphaPk ${alphaPk}`);
});

// #15419: the cap must follow the car within a few TAU, not seconds later.
test("the settled cap reaches its new value within 0.2 s of a speed change", () => {
  const dt = 1 / 60;
  const st = { vLat: 0, yawRate: 0.5, muF: 22, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 1, dt };
  const run = (speed, seconds, capSm) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) capSm = GS.apply(0.7, { ...st, speed, capSm }, 1).capSm;
    return capSm;
  };
  const before = run(60, 2, 0);
  const want = GS.apply(0.7, { ...st, speed: 15, capSm: 0 }, 1).capSm;   // a fresh seed is the live cap
  assert.ok(Math.abs(before - want) > 0.1 * want, `premise: the speed change moves the cap (${before} vs ${want})`);
  const got = run(15, 0.2, before);
  assert.ok(Math.abs(got - want) <= 0.02 * want, `cap ${got} after 0.2 s, want ${want} within 2%`);
});

test("apply returns one pooled bag (no per-tick allocation)", () => {
  const st = { speed: 45, vLat: 0, yawRate: 0, muF: 22, csFront: 130, af: 1.3, ar: 1.5, shaped: 1, capSm: 0.1, dt: 1 / 60 };
  const a = GS.apply(0.7, st, 1);
  const b = GS.apply(0.7, st, 0);
  const c = GS.apply(0.7, null, 1);
  assert.equal(a, b);
  assert.equal(b, c);
});

// #7399 row 14: a disengaged exit used to hand back the old capSm, so re-enabling
// GRIP STEER at speed eased out of a stale cap for ~0.1 s instead of re-seeding.
test("every disengaged exit resets capSm, so a re-engage re-seeds at the live cap (#7399 row 14)", () => {
  const st = { speed: 45, vLat: 0, yawRate: 0, muF: 22, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 1, dt: 1 / 60 };
  const stale = 0.01;
  assert.equal(GS.apply(0.7, { ...st, capSm: stale }, 0).capSm, 0, "strength 0 exit");
  assert.equal(GS.apply(0.7, { ...st, speed: 0, capSm: stale }, 1).capSm, 0, "rest exit");
  assert.equal(GS.apply(0.7, { ...st, speed: 1, capSm: stale }, 1).capSm, 0, "below-V_LO exit");
  const fresh = GS.apply(0.7, { ...st, capSm: 0 }, 1).capSm;
  const afterOff = GS.apply(0.7, { ...st, capSm: GS.apply(0.7, { ...st, capSm: stale }, 0).capSm }, 1).capSm;
  assert.equal(afterOff, fresh, "re-engage after OFF matches a fresh seed");
});

test("forPlayer at OFF clears the car's smoothed cap (#7399 row 14)", () => {
  const opts = { muF: 22, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 1, dt: 1 / 60 };
  const mk = () => ({ vLat: 0, yawRateCur: 0, speed: 45, gripSteerCapSm: 0 });
  GS.setLevel(10);
  const ref = mk();
  const want = GS.forPlayer(0.7, ref, opts);
  const c = mk();
  c.gripSteerCapSm = 0.01;                 // stale cap from an earlier engaged spell
  GS.setLevel(1);
  assert.equal(GS.forPlayer(0.7, c, opts), 0.7, "OFF stays identity");
  assert.equal(c.gripSteerCapSm, 0, "OFF drops the stale cap");
  GS.setLevel(10);
  assert.equal(GS.forPlayer(0.7, c, opts), want, "first frame back on matches a fresh car");
  GS.setLevel(1);
});

test("one home: VX_FLOOR is PhysicsConsts.SLIP_VX_FLOOR, the cap eases on M4.smoothEdge (#7894, #7895)", () => {
  assert.equal(GS.VX_FLOOR, PhysicsConsts.SLIP_VX_FLOOR);
  assert.equal(/function smoothstep|_out\b|_res\b|typeof TyreModel/.test(SRC), false, "no local smoothstep, second/third scratch or TyreModel guard");
  // The retired local copy, verbatim: smoothEdge must match it bit for bit on both edges it serves.
  const clamp = ctx.M4.clamp;
  const old = (e0, e1, x) => { const t = clamp((x - e0) / Math.max(e1 - e0, 1e-9), 0, 1); return t * t * (3 - 2 * t); };
  for (let x = -1; x < 8; x += 0.0007) {
    assert.equal(ctx.M4.smoothEdge(2, 6, x), old(2, 6, x));
    assert.equal(ctx.M4.smoothEdge(0, 0.05, x / 100), old(0, 0.05, x / 100));
  }
});

test("forPlayer returns apply()'s delta through the one scratch", () => {
  GS.setLevel(8);
  try {
    const c = { vLat: 1.2, yawRateCur: 0.2, speed: 38, gripSteerCapSm: 0 };
    const opts = { muF: 20, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 0.6, dt: 1 / 60 };
    const want = GS.apply(0.3, { vLat: 1.2, yawRate: 0.2, speed: 38, muF: 20, csFront: 130, af: 1.3, ar: 1.5, braking: false, shaped: 0.6, capSm: 0, dt: 1 / 60 }).delta;
    assert.equal(GS.forPlayer(0.3, c, opts), want);
    assert.ok(c.gripSteerCapSm > 0);
  } finally { GS.setLevel(1); }
});
