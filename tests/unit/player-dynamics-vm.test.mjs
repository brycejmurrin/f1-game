/* player-dynamics-vm.test.mjs — the SHAPE of the player's driving model, in
 * the Node VM (tools/lib/game-vm.cjs — the real js/game.js, no browser), via
 * tools/check/player-dyn.mjs's pinned bench.
 *
 * physics-characterization locks the NUMBERS; this locks what the numbers
 * must be shaped like, as relative assertions, so a retune can move every
 * magnitude and still have to keep: a tyre that falls past its peak (2026-09-
 * 16: tanh never fell, so a flick at full lock cost nothing), a throttle that
 * charges the driven axle and not the undriven one, lift-off and trail
 * braking that rotate the car at the limit, and a full-lock car that washes
 * wide instead of spinning. Evidence: docs/notes/PLAYER-PHYSICS-RESEARCH-2026-09.md.
 *
 * Run: node --test tests/unit/player-dynamics-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { measure, bench } from "../../tools/check/player-dyn.mjs";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
let g = null, m = null;
// THE NEUTRAL CAR. These are shapes of the driving MODEL, calibrated on ×1 stat mods (statMult only: the
// AI-equivalent car). Since #6705 (Bryce's pick B) the pin seat's works McLaren keeps a grip reserve
// (cornering ×1.66, braking ×1.39), and the fixed bench speeds and locks no longer reach its limit; the
// bench drives the ×1 car instead, as the wheel-state storm row below already did. The reserve car's own
// numbers are pinned in player-dynamics-shipped-vm and trail-brake-turnin. One home: neutral-mods-vm.cjs (#6731).
const { neutralMods, withMods } = require("./neutral-mods-vm.cjs");
before(async () => {
  // Keep the bench at its measured ground-speed scale.
  g = await createGame({ track: "monza", storage: { difficulty: "normal", autoThrottle: false, pace: 11 } });
  await g.race("monza", "day", "dry");
  g.G.player.mods = neutralMods(g);
  m = measure(g, 0);
});
after(() => { if (g) g.close(); });

test("every measurement is finite", () => { assert.ok(m.finite, JSON.stringify(m)); });

test("the lateral force peaks and falls: past the peak a tyre gives LESS, not the same", () => {
  const f = m.slipSweep.map((r) => r.fF);
  const peakI = f.indexOf(Math.max(...f));
  assert.ok(peakI < f.length - 1, `front force must peak before full lock (peak at row ${peakI} of ${f.length})`);
  assert.ok(f[f.length - 1] < f[peakI] - 0.01, `force at full lock (${f[f.length - 1]}) must sit below the peak (${f[peakI]})`);
  const last = m.slipSweep[m.slipSweep.length - 1];
  assert.ok(last.aF < -8, `full lock at 45 m/s must be past the front's peak slip (aF=${last.aF}°)`);
});

test("a flick at full lock gains heading, but pays for it in front slip past the peak", () => {
  assert.ok(m.flick.fullLock_deg > m.flick.smooth_deg, "more lock still turns more");
  assert.ok(m.flick.fullLock_deg < m.flick.smooth_deg * 3, `full lock must not out-turn a moderate input 3× (${m.flick.fullLock_deg} vs ${m.flick.smooth_deg})`);
});

test("the throttle charges the driven rear axle, never the undriven front", () => {
  for (const r of m.throttleCharge) {
    assert.equal(r.axFracF, 0, `front spends nothing on the pedal at ${r.v} m/s (axFracF=${r.axFracF})`);
    assert.ok(r.axFracR > 0.3, `rear spends the circle at ${r.v} m/s (axFracR=${r.axFracR})`);
  }
  const lo = m.throttleCharge[0].axFracR, hi = m.throttleCharge[m.throttleCharge.length - 1].axFracR;
  assert.ok(lo > hi, `traction-limited at low speed, power-limited at high (${lo} vs ${hi})`);
});

test("on the throttle the rear pays the ellipse and the front pays for the weight it loses — no power-on oversteer without a slip ratio", () => {
  // The honest tier-1 shape (measured with the field parked, 2026-09-16): at
  // a 28 m/s exit the rear's charge is at THR_FLOOR..THR_CAP, the front's is
  // zero, and the throttle's rearward weight transfer costs the front MORE
  // grip than the ellipse costs the rear — so the balance moves to understeer
  // and the rear's slip does not grow. A rear that steps out on the pedal
  // needs a slip ratio (tier 2 in docs/notes/PLAYER-PHYSICS-PLAN-TIER2-2026-09.md).
  assert.equal(m.powerOn.axFracF, 0, "the front spends nothing on the throttle");
  assert.ok(m.powerOn.axFracR >= 0.3, `the rear pays the ellipse on the throttle (axFracR=${m.powerOn.axFracR})`);
  assert.ok(Math.abs(m.powerOn.aR_power - m.powerOn.aR_coast) < 3, `the rear must not snap either way at a corner exit (${m.powerOn.aR_coast}° → ${m.powerOn.aR_power}°)`);
});

test("braking wins over a held throttle: the rear is not charged for thrust that braking does not make", () => {
  // Auto-throttle (touch / tilt) and W-under-brake keep onThrottle true while the
  // speed integrator and axEstTarget already let `braking` win. The grip model
  // used to charge the driven rear clamp(THR_VK/vStd, THR_FLOOR, THR_CAP) of
  // LONG_GRIP anyway (measured 30 m/s, 0.75 lock: axFracR 0.39 -> 0.62, rear grip
  // 8.9 -> 7.6), defeating the rear brake-by-wire (BRAKE_STAB).
  const b = bench(g, 0);
  // Both runs start from the SAME car: bench.reset() resets pose and speed only, so a run inherited the
  // previous run's flatSpot (0.069 after this lock-up), brakeHeat, brakeStab (TyreModel.brakeBeta's smoothed
  // rear share), rearUtil and steer state. At 55 m/s the rear ends past its peak (uR ~1.5), where that carry
  // alone moved yaw 0.985 -> 1.005 (#8151); throttle on vs off from a matched start reads 1.0052 both. So the
  // car's scalar fields are captured once and restored before every run.
  const P = b.P, start = {};
  const run = (v0, thr) => {
    if (!Object.keys(start).length) for (const [k, v] of Object.entries(P)) { if (v === null || typeof v !== "object") start[k] = v; }
    else for (const k of Object.keys(P)) { if (P[k] === null || typeof P[k] !== "object") { if (k in start) P[k] = start[k]; else delete P[k]; } }
    b.reset(v0);
    for (let i = 0; i < 30; i++) b.step({ steer: 0.75, brake: true, throttle: thr });
    return b.state();
  };
  for (const v0 of [30, 55]) {
    const brakeOnly = run(v0, false), both = run(v0, true);
    assert.ok(brakeOnly.axFracR > 0.1, `the rear carries its pedal share at ${v0} m/s (axFracR=${brakeOnly.axFracR})`);
    for (const k of ["axFracR", "axFracF", "yaw", "muR", "uR"])
      assert.ok(Math.abs(both[k] - brakeOnly[k]) <= 0.01 * Math.abs(brakeOnly[k]) + 1e-9,
        `${v0} m/s ${k}: brake+throttle ${both[k]} vs brake ${brakeOnly[k]}`);
  }
});

test("frontUtil is 1.0 where the front's lateral force peaks (the front curve peaks at CURVE_PEAK_X_F, not pi/2)", () => {
  const { TyreModel } = g.sandbox;
  assert.ok(TyreModel.CURVE_PEAK_X_F < TyreModel.CURVE_PEAK_X, "the front peaks earlier than the nominal curve");
  // The front force is muF·sin(k·x) up to its peak, k = (pi/2)/CURVE_PEAK_X_F, so
  // |Fy|/muF reaches 1 exactly where x = CURVE_PEAK_X_F. frontUtil is x / peak:
  // read off the live car across a steer sweep, the force ratio must follow
  // sin(frontUtil·pi/2) below util 1 and sit at ~1 (the maximum) at util 1.
  const b = bench(g, 0);
  const rows = [];
  // steer is shaped (nonlinear): dense in 0.40-0.60 for the approach, and in
  // 0.84-0.94 where frontUtil crosses 1 (~0.88 at 40 m/s since DOWNFORCE 1.3,
  // #8151; ~0.81 at 0.65), so the argmax row sits within a grid step of the
  // peak instead of one sample short of it.
  const grid = [0.3, 0.4, 0.42, 0.44, 0.46, 0.48, 0.5, 0.52, 0.54, 0.56, 0.58, 0.6];
  for (let i = 0; i <= 10; i++) grid.push(0.84 + i * 0.01);
  for (const st of [...grid, 1.0]) {
    b.reset(40);
    for (let i = 0; i < 20; i++) b.step({ steer: st, throttle: b.P.speed < 39.8 });
    const s = b.state();
    rows.push({ u: s.uF, f: s.FyF / s.muF });
  }
  const near = rows.filter((r) => r.u > 0.3 && r.u <= 1.05);
  assert.ok(near.length >= 2, `the sweep samples the approach to the peak (${JSON.stringify(rows)})`);
  for (const r of near) assert.ok(Math.abs(r.f - Math.sin(Math.min(r.u, 1) * Math.PI / 2)) <= 0.02, `|Fy|/muF ${r.f.toFixed(3)} at frontUtil ${r.u.toFixed(3)} is off the curve`);
  const peak = rows.reduce((a, r) => (r.f > a.f ? r : a));
  assert.ok(peak.f > 0.99, `the sweep reaches the force peak (${peak.f.toFixed(3)})`);
  assert.ok(peak.u >= 0.98 - 1e-9, `the force peak (${peak.f.toFixed(4)} of muF) sits at frontUtil ~1 (u=${peak.u.toFixed(3)}; pre-fix it read 0.78 there)`);
  // The inverse of the curve check, same 0.02 tolerance: below util 1 a force
  // ratio f is only reached at u = asin(f)·2/pi, so no row may reach it early
  // (pre-fix: f ~1 at u 0.78). A flat "f >= 0.99 needs u >= 0.98" cutoff
  // rejected on-curve rows, since sin(u·pi/2) >= 0.99 from u 0.91.
  for (const r of rows) assert.ok(r.u >= Math.asin(Math.min(r.f, 1)) * 2 / Math.PI - 0.02, `|Fy|/muF ${r.f.toFixed(4)} reached early, at frontUtil ${r.u.toFixed(4)}: ${JSON.stringify(rows)}`);
});

test("lifting off near the limit rotates the car (lift-off oversteer)", () => {
  assert.ok(m.liftOff.yaw_off > m.liftOff.yaw_on * 1.05, `yaw must rise on lift (${m.liftOff.yaw_on} → ${m.liftOff.yaw_off})`);
});

test("trail braking into a corner rotates the car more than coasting in", () => {
  // #8151 (DOWNFORCE 1.3) read 0.965 here; #8153's brake over-rotation onset (0.35°) restores 1.049.
  assert.ok(m.turnIn_brake.yaw > m.turnIn_coast.yaw * 1.02, `brake ${m.turnIn_brake.yaw} vs coast ${m.turnIn_coast.yaw} (#8153)`);
  // A straight-line stop charges both axles the same (BRAKE_STAB is idle with
  // the rear unloaded); turning in on the brakes the rear's pedal share eases
  // as it nears its limit and the front carries more of the circle.
  const stop = m["brake_55.6"];
  assert.ok(stop.axFracF > 0.3 && stop.axFracR > 0.3 && Math.abs(stop.axFracF - stop.axFracR) < 0.02, `a straight stop charges both axles alike (${stop.axFracF}/${stop.axFracR})`);
  assert.ok(m.turnIn_brake.axFracF > 0.3, "braking charges the front");
  assert.ok(m.turnIn_brake.axFracR < m.turnIn_brake.axFracF, `the loaded rear pays less of the pedal (${m.turnIn_brake.axFracR} < ${m.turnIn_brake.axFracF})`);
  assert.equal(m.turnIn_coast.axFracF, 0, "coasting (engine braking) charges only the rear");
});

test("a stamp on the brakes mid-corner at the limit does not spin the car toward the apex", () => {
  // Owner report 2026-09-29. Before BRAKE_STAB (js/physics/consts.js) the same
  // stamp took the rear to 22 deg and yawed the car 1.7x faster than a coast.
  const co = m.midCorner_coast, br = m.midCorner_brake;
  assert.ok(co.uR0 > 0.45, `the skidpad is near the rear's limit (uR ${co.uR0})`);
  assert.ok(br.aRmax < co.aRmax * 2.6, `the rear holds: ${br.aRmax} deg braking vs ${co.aRmax} deg coasting`);
  assert.ok(br.yawMean < co.yawMean * 1.25, `no snap to the inside: yaw ${br.yawMean} braking vs ${co.yawMean} coasting`);
});

test("full lock at 45 m/s washes wide and never spins", () => {
  assert.ok(m.fullLock.yawMax < 2.0, `yaw rate stays bounded (${m.fullLock.yawMax} rad/s)`);
  assert.ok(m.fullLock.aRmax < 20, `the rear never lets go outright (${m.fullLock.aRmax}°)`);
  assert.ok(Math.abs(m.fullLock.aF) > m.fullLock.aRmax, "the front, not the rear, is the axle past its limit");
});

test("more lock is more lateral g up to the front's limit, then no more (understeer-limited)", () => {
  for (const v of [30, 45, 60]) {
    const rows = m.skidpad.filter((r) => r.v === v);
    for (let i = 1; i < rows.length - 1; i++) assert.ok(rows[i].ay_g >= rows[i - 1].ay_g - 0.02, `v=${v}: ay must not fall between lock ${rows[i - 1].steer} and ${rows[i].steer}`);
    assert.ok(rows[rows.length - 1].uF >= rows[rows.length - 1].uR, `v=${v}: the front saturates first at full lock`);
    // Full lock against the row before it: still rising while the front is short of its peak (uF 1), and past
    // it "no more": the tyre washes out gently (measured 0.91-1.04 of the row before), never a cliff or a gain.
    const last = rows[rows.length - 1], prev = rows[rows.length - 2], k = last.ay_g / prev.ay_g;
    if (last.uF < 1) assert.ok(last.ay_g >= prev.ay_g - 0.02, `v=${v}: ay falls at full lock (${prev.ay_g} to ${last.ay_g}) with the front below its peak (uF ${last.uF})`);
    else assert.ok(k >= 0.85 && k <= 1.1, `v=${v}: ay ${prev.ay_g} to ${last.ay_g} at full lock (x${k.toFixed(3)}), uF ${last.uF}`);
  }
});

// Hold position on a straight, preserving speed, so barriers/corners cannot
// turn a surface-force comparison into a collision or rescue measurement.
test("grass never becomes a braking shortcut across pace, worn tyres and weak brakes", async () => {
  const physicsBefore = { ...g.apex.tuning() };
  await g.race("monza", "day", "dry");
  const P = g.G.player;
  for (const c of g.G.cars) if (c !== P) { c.retired = true; c.x = 80; }
  const originalMods = P.mods;
  g.G.tyres.setLevel("real");
  const distance = (pace, lateral, wear) => {
    g.apex.jump(0, 50 * pace, lateral);
    const pin = { px:P.px, pz:P.pz, s:P.s, x:P.x, head:P.head };
    let d = 0, ticks = 0;
    g.apex.setInput({ brake:true, throttle:false, steer:0 });
    while (P.speed > 20 * pace && ticks++ < 2000) {
      Object.assign(P, pin, { vLat:0, yawRateCur:0, offT:0, rescueT:0, wallT:0,
        tyreWear:wear, tyreWearF:wear, tyreWearR:wear });
      g.step(1, 1/60);
      assert.equal(P.offroad, lateral !== 0, "fixture must stay on its intended surface");
      d += Math.max(0, P.speed) / 60;
    }
    assert.ok(ticks < 2000, "braking must reach target speed");
    g.apex.clearInput(); return d;
  };
  try {
    for (let notch = 1; notch <= 19; notch++) {
      const pace = 1.06 ** (notch - 14); g.apex.setPhysics({ pace });
      for (const braking of [.5, 1]) for (const wear of [0, .9]) {
        P.mods = { ...originalMods, braking };
        const road = distance(pace, 0, wear);
        for (const lat of [-10, -14]) {
          const grass = distance(pace, lat, wear);
          assert.ok(grass > road, JSON.stringify({notch,braking,wear,lat,road,grass}));
        }
      }
    }
  } finally { P.mods = originalMods; g.apex.clearInput(); g.apex.setPhysics(physicsBefore); }
});

test("grass braking stays monotonic and can stop below the drag floor with worn weak brakes", async () => {
  await g.race("monza", "day", "dry");
  const P = g.G.player, originalMods = P.mods;
  const physicsBefore = { ...g.apex.tuning() };
  g.apex.setPhysics({ pace: 1 });
  P.mods = { ...originalMods, braking: .5 };
  for (const c of g.G.cars) if (c !== P) { c.retired = true; c.x = 80; }
  g.G.tyres.setLevel("real");
  const pinWear = () => Object.assign(P, { tyreWear: .9, tyreWearF: .9, tyreWearR: .9,
    offT: 0, rescueT: 0, wallT: 0, vLat: 0, yawRateCur: 0 });
  try {
    let previous = Infinity;
    for (const brakeLevel of [0, .15, .5, 1]) {
      g.apex.jump(0, 40, -14); pinWear();
      g.apex.setInput({ brake: true, brakeLevel, throttle: false, steer: 0 });
      g.step(1, 1 / 60);
      assert.ok(P.offroad, "fixture must be grass");
      assert.ok(P.speed <= previous, "more pedal must never reduce deceleration");
      previous = P.speed;
    }
    g.apex.jump(0, 5, -14);
    const pin = { px: P.px, pz: P.pz, s: P.s, x: P.x, head: P.head };
    g.apex.setInput({ brake: true, brakeLevel: 1, throttle: false, steer: 0 });
    let ticks = 0;
    while (P.speed > 0 && ticks++ < 2000) {
      Object.assign(P, pin); pinWear(); g.step(1, 1 / 60);
    }
    assert.equal(P.speed, 0, "pedal force must remain below the passive-drag floor");
  } finally { P.mods = originalMods; g.apex.clearInput(); g.apex.setPhysics(physicsBefore); }
});

// ── stopped-car regressions (16217f3c1) — not the bench: the live model on a real
// circuit. Kept out of offtrack-vm, which must declare exactly its spec's tests.

// Coulomb bleed: the slip model fades both tyre forces to zero near a
// standstill, so a spun or shunted car that stopped with lateral velocity
// skated sideways at constant speed (2.000 -> 1.998 m/s and 8 m over 4 s,
// measured with the bleed reverted). A sliding tyre still has friction there.
test("a stopped car with residual lateral velocity comes to rest laterally (Coulomb bleed)", async () => {
  await g.race("monza", "day", "dry");
  const a = g.apex, P = g.G.player, physicsBefore = { ...a.tuning() };
  a.setPhysics({ pace: 1, drift: 0 });
  try {
    for (const v0 of [2, -2]) {
      a.jump(0.3, 0, 0);
      const x0 = a.physState().x;
      P.vLat = v0;                                  // the shunt's leftover sideways slide
      for (let i = 0; i < 240; i++) { a.setInput({ steer: 0, throttle: false }); a.step(1 / 60, 1); }
      a.clearInput();
      const ps = a.physState();
      assert.ok(Math.abs(ps.speed) < 0.5, `vLat ${v0}: anti-vacuity — the car must still be stopped (speed ${ps.speed})`);
      assert.ok(Math.abs(P.vLat || 0) < 0.05, `vLat ${v0}: still sliding sideways at ${P.vLat} m/s after 4 s`);
      assert.ok(Math.abs(ps.x - x0) < 0.5, `vLat ${v0}: skated ${(ps.x - x0).toFixed(2)} m sideways while stopped`);
    }
  } finally { a.clearInput(); a.setPhysics(physicsBefore); }
});

// Brake-to-reverse on a DESCENT: offtrack-vm's reverse test is flat. On a
// descent, slope gravity's a·dt re-took the `speed > 0` braking branch every
// step and fought the reverse crawl. A car the BRAKES hold takes no gravity
// feed, so the crawl builds at REVERSE_ACCEL exactly as on the flat.
test("brake at a standstill on a spa DESCENT reverses at the flat-ground rate", async () => {
  await g.race("spa", "day", "dry");
  const a = g.apex, physicsBefore = { ...a.tuning() }, L = g.G.track.total, N = 400;
  a.setPhysics({ pace: 1, drift: 0 });
  try {
    // The steepest downhill on the lap, from the road's own elevation.
    const ys = Array.from({ length: N }, (_, i) => a.groundY(i / N, 0).roadY);
    let f = 0, grade = 0;
    for (let i = 0; i < N; i++) {
      const gr = (ys[(i + 1) % N] - ys[i]) / (L / N);
      if (gr < grade) { grade = gr; f = i / N; }
    }
    // Check that gravity actually pulls the unbraked car forward at this station.
    a.jump(f, 0, 0);
    a.setInput({ steer: 0, throttle: false, brake: false });
    a.step(1 / 60, 1);
    assert.ok(a.physState().speed > 0, `car should roll downhill at f=${f} (grade ${grade})`);
    const { REVERSE_ACCEL, REVERSE_MAX } = g.sandbox.PhysicsConsts;
    a.jump(f, 0, 0);
    let atHalf = 0;
    for (let i = 0; i < 60; i++) {
      a.setInput({ steer: 0, brake: true });
      a.step(1 / 60, 1);
      if (i === 29) atHalf = a.physState().speed;
    }
    const rev = a.physState().speed;
    assert.ok(rev < -2 && rev > -9, `offtrack-vm's flat band: ${rev.toFixed(2)} m/s`);
    // ...and gravity does not slow the crawl: 0.5 s builds at least 90 % of the
    // flat-ground REVERSE_ACCEL, and 1 s reaches the REVERSE_MAX cap.
    assert.ok(atHalf < -0.9 * REVERSE_ACCEL * 0.5,
      `at f=${f} (${(grade * 100).toFixed(1)} %): ${atHalf.toFixed(2)} m/s after 0.5 s — gravity is fighting the crawl`);
    assert.ok(rev < 0.9 * REVERSE_MAX, `at f=${f}: ${rev.toFixed(2)} m/s after 1 s; the flat crawl reaches ${REVERSE_MAX}`);
  } finally { a.clearInput(); a.setPhysics(physicsBefore); }
});

// LATERAL BASIS (2026-10-04). PlayerForces integrates +vLat as the car's
// RIGHT (axle slip vLat ± a·r, transport −u·r, +yawRate = nose right), and the
// road's right is t × up = (−fz, fx) for a heading (fx, fz). game.js wrote the
// slip back along (fz, −fx) — the LEFT vector — so the world travel direction
// carried the body-slip angle MIRRORED: β_world = −β_dyn exactly (VM, monza,
// 40 m/s steer 0.6: +2.00° vs −2.00°), and a slide swung the car toward the
// inside of the corner instead of carrying it wide. Every yaw/vLat/force value
// is identical either way (the writeback is one-way); only the world path moved.
// Low speed is the kinematic check: at 15 m/s the travel direction sits INSIDE
// the nose (vLat > 0 in a right-hand turn), which the mirror put outside. The
// identity is exact (measured residual < 3e-13 rad), so the bound is 1e-9.
test("the world path carries the body slip the dynamics integrate (travel − heading == atan2(vLat, u))", () => {
  const a = g.apex, P = g.G.player;
  try {
    for (const [v0, inp, label] of [[40, { throttle: true, steer: 0.6 }, "40 m/s at the limit"],
                                    [15, { steer: 0.8 }, "15 m/s kinematic"]]) {
      a.jump(0, v0, 0);
      let px = P.px, pz = P.pz, n = 0, worst = 0;
      for (let i = 0; i < 40; i++) {
        a.setInput(inp); a.step(1 / 60, 1);
        const dx = P.px - px, dz = P.pz - pz; px = P.px; pz = P.pz;
        const fx = Math.sin(P.head), fz = Math.cos(P.head);
        const bWorld = Math.atan2(-dx * fz + dz * fx, dx * fx + dz * fz);   // travel vs nose, + = right
        const bDyn = Math.atan2(P.vLat || 0, Math.max(1, Math.abs(P.speed)));
        if (Math.abs(bDyn) < 0.004) continue;   // under ~0.25°: the sign is not the question yet
        n++; worst = Math.max(worst, Math.abs(bWorld - bDyn));
        assert.ok(Math.sign(bWorld) === Math.sign(bDyn),
          `${label}, tick ${i}: travel is ${(bWorld * 57.3).toFixed(2)}° off the nose, the dynamics slide ${(bDyn * 57.3).toFixed(2)}° — mirrored`);
      }
      assert.ok(n >= 20, `${label}: anti-vacuity — only ${n} ticks carried a slip`);
      assert.ok(worst < 1e-9, `${label}: world slip differs from the dynamics by up to ${(worst * 57.3).toFixed(3)}°`);
    }
  } finally { a.clearInput(); }
});

// Brake held from a standstill is REVERSE (REVERSE_ACCEL), not a 30+ m/s^2
// stop. axEstTarget charged the full brake to the friction circle, so the
// fronts "locked" (wheelLock 0.48, skid squeal) and a flat spot saturated
// in 12 s of backing off a wall.
test("reversing on the brake does not lock the wheels or grow a flat spot", async () => {
  await g.race("monza", "day", "dry");
  const a = g.apex, P = g.G.player;
  for (const c of g.G.cars) if (c !== P) { c.x = 80; c.speed = 0; }
  try {
    a.jump(0.1, 0, 0);
    P.flatSpot = 0;
    a.setInput({ brake: true, throttle: false, steer: 0 });
    a.step(1 / 60, 240);
    assert.ok(P.speed < -2, `anti-vacuity: the car is reversing (${P.speed.toFixed(2)} m/s)`);
    assert.equal(P.wheelLock, 0, "no lock-up while reversing");
    assert.ok(P.axFracF < 0.2, `the pedal is not charged to the front axle (${P.axFracF.toFixed(3)})`);
    assert.ok((P.flatSpot || 0) < 0.05, `no flat spot from reversing (${(P.flatSpot || 0).toFixed(3)})`);
  } finally { a.clearInput(); }
});

// A human already reversing keeps its sign through a contact: every response
// floored c.speed at 0, so backing out of a side-by-side wedge lost the whole
// -5 m/s on the first touch.
test("a player reversing past a parked car alongside keeps its reverse speed", async () => {
  await g.race("monza", "day", "dry");
  const a = g.apex, P = g.G.player, others = g.G.cars.filter((c) => c !== P);
  for (const c of others) { c.x = 60; c.speed = 0; }
  try {
    a.jump(0.3, 0, 0);
    a.setInput({ brake: true, throttle: false, steer: 0 });
    a.step(1 / 60, 90);
    const before = P.speed;
    assert.ok(before < -3, `anti-vacuity: reversing (${before.toFixed(2)})`);
    const A = others[0];
    A.s = P.s + 3.5; A.prog = P.prog + 3.5; A.x = P.x + 1.7; A.speed = 0; A._snapProg = A.prog; A._snapX = A.x;
    let touched = false;
    for (let i = 0; i < 6; i++) { a.step(1 / 60, 1); if ((P.contactT || 0) > 0) touched = true; }
    assert.ok(touched, "anti-vacuity: the cars touched");
    assert.ok(P.speed < 0.8 * before, `reverse survives the contact: ${before.toFixed(2)} -> ${P.speed.toFixed(2)}`);
    A.x = 60;
  } finally { a.clearInput(); }
});

// Slope gravity ran along the road tangent whatever way the car faced: a car
// spun round on a climb (really facing DOWNhill) was slowed as if climbing.
test("a car facing backwards on a climb is fed by gravity, not slowed by it", async () => {
  await g.race("suzuka", "day", "dry");
  const a = g.apex, P = g.G.player, T = g.G.track;
  for (const c of g.G.cars) if (c !== P) { c.x = 60; c.speed = 0; }
  const Tr = g.sandbox.Tracks, smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], n: [0, 0, 0] };
  let best = 0, bs = 0;
  for (let s = 0; s < T.total; s += 4) { Tr.sample(T, s, smp); if (smp.t[1] > best) { best = smp.t[1]; bs = s; } }
  assert.ok(best > 0.05, `anti-vacuity: suzuka's steepest climb is ${(best * 100).toFixed(1)} %`);
  const run = (flip) => {
    a.jump(bs / T.total, 20, 0);
    if (flip) P.head += Math.PI;
    a.setInput({ throttle: false, brake: false, steer: 0 });
    const v0 = P.speed;
    a.step(1 / 60, 30);
    return P.speed - v0;
  };
  try {
    const up = run(false), down = run(true);
    // Same coast drag both ways; gravity flips sign, so facing downhill loses
    // clearly less than facing uphill (it lost slightly MORE before the fix).
    assert.ok(down > up + 0.5, `facing downhill dv ${down.toFixed(3)} vs uphill ${up.toFixed(3)}`);
  } finally { a.clearInput(); }
});

// Manual gearbox bog: (speed - lo)/(hi - lo) with reverse speed drives gearMult
// to 0, so throttle cannot leave REVERSE_MAX until rescue (~1 s). Own boot —
// the shared g is auto gears (gearMult stays 1). Before fix: mid05 stayed at
// -5 (d=0); after: d≈+2.4 within 0.5 s, rescueT < 0.9.
test("manual gearbox: throttle leaves reverse within 0.5 s (no rescue)", async () => {
  const gm = await createGame({
    track: "monza",
    storage: { difficulty: "normal", autoThrottle: false, manual: true },
  });
  try {
    await gm.race("monza", "day", "dry");
    const a = gm.apex;
    a.setPhysics({ pace: 1, drift: 0 });
    a.jump(0.0, 0, 0);
    gm.G.player.energy = 0;
    for (let i = 0; i < 90; i++) { a.setInput({ steer: 0, brake: true }); a.step(1 / 60, 1); }
    const rev = a.physState().speed;
    assert.ok(rev < -2 && rev > -9, `reverse crawl: ${rev.toFixed(2)} m/s`);
    for (let i = 0; i < 30; i++) { a.setInput({ steer: 0, throttle: true }); a.step(1 / 60, 1); }
    const mid = a.physState().speed;
    a.clearInput();
    assert.ok(mid > rev + 1.5,
      `manual reverse throttle must accelerate within 0.5s (before rescue); rev=${rev.toFixed(2)} mid=${mid.toFixed(2)}`);
    assert.ok((gm.G.player.rescueT || 0) < 0.9,
      `must not rely on rescue to leave reverse; rescueT=${gm.G.player.rescueT}`);
  } finally { gm.close(); }
});

test("a light LIVE analog brake: the weight-transfer estimate tracks the decel actually applied", () => {
  // #888 floored a live pedal's decel at COAST_DRAG (it skips the coast drag) but
  // left axEstTarget on BRAKE·level, so a 0.1 DualSense trigger slowed at ~6 m/s²
  // while loadF/loadR were sized for ~2.2 — light trail-braking under-loaded the
  // front. ONE value (brakeDecel) now feeds both. The pedal goes through Input
  // (no setInput: a scripted pedal is exact and never takes the floor).
  const a = g.apex, I = g.sandbox.Input;
  const saved = { braking: I.braking, brakeLevel: I.brakeLevel, throttle: I.throttle };
  try {
    a.setPhysics({ pace: 1 });
    a.clearInput();
    a.jump(0.0, 60, 0);
    I.braking = () => true; I.brakeLevel = () => 0.1; I.throttle = () => false;
    const v0 = a.probe().speed;
    for (let i = 0; i < 30; i++) a.step(1 / 60, 1);
    const decel = (v0 - a.probe().speed) / 0.5;
    const axEst = a.physState().axEstSm;
    assert.ok(decel > 5, `a live 0.1 pedal never slows less than lifting (${decel.toFixed(2)} m/s²)`);
    assert.ok(Math.abs(-axEst - decel) < 0.5,
      `axEstSm (${axEst}) must track the applied decel (${decel.toFixed(2)} m/s²), not BRAKE·level`);
  } finally { Object.assign(I, saved); a.clearInput(); }
});

// WHEEL STATE (#1628, js/physics/wheel-state.js; opt-in, default OFF). The
// rims are torque-balanced and a sliding tyre's shortfall goes back into
// c.speed, so ON must (a) change NOTHING on a dry stop or launch, where the
// demand sits under the tyre's peak, (b) lock and stop LONGER when the demand
// exceeds the circle (storm, slicks, forward bias), and (c) spin and pull
// SLOWER on grass. Evidence: docs/notes/WHEEL-STATE-2026-10-19.md.
const DT_ = 1 / 60;
// One game per weather; the flag toggles between rows (bench.reset / jump
// re-place the car and WheelState re-syncs its rims on a placement).
async function wheelGame(wx) {
  const w = await createGame({ track: "monza", storage: { difficulty: "normal", autoThrottle: false } });
  await w.race("monza", "day", wx);
  const set = (on) => vm.runInContext(`WheelState.setEnabled(${on})`, w.ctx);
  return { w, set };
}
function stopFrom(w, v0, setup) {
  const b = bench(w, 0), P = b.P;
  b.reset(v0); if (setup) setup(P);
  // kF: the deepest front slip DURING the stop. The value left at standstill read a rim spun backwards (vw < 0,
  // #11033 G471); a braked rim now stops at 0, so at 0.3 m/s it reads κ ≈ −0.1 however hard it locked.
  let d = 0, t = 0, lock = 0, kF = 0;
  while (P.speed > 0.3 && t < 15) { b.step({ steer: 0, brake: true }); d += P.speed * DT_; t += DT_; lock = Math.max(lock, P.wheelLock || 0); kF = Math.min(kF, P.kappaF || 0); }
  return { d, lock, kF };
}
let dry = null;
after(() => { if (dry) dry.w.close(); });
test("wheel state ON: a dry stop and launch are unchanged and never lock or spin", async () => {
  dry = await wheelGame("dry");
  const rows = {};
  for (const on of [false, true]) {
    dry.set(on);
    const s = stopFrom(dry.w, 55.56);
    const b = bench(dry.w, 0), P = b.P; b.reset(0.5); let t = 0, spin = 0;
    while (P.speed < 27.78 && t < 20) { b.step({ steer: 0, throttle: true }); t += DT_; spin = Math.max(spin, P.wheelSpin || 0); }
    rows[on ? "on" : "off"] = { d: s.d, lock: s.lock, t100: t, spin };
  }
  dry.set(false);
  assert.ok(Math.abs(rows.on.d - rows.off.d) < 0.5, JSON.stringify(rows));
  assert.ok(Math.abs(rows.on.t100 - rows.off.t100) < 0.05, JSON.stringify(rows));
  assert.equal(rows.on.lock, 0, "a dry BB_REF stop sits under the front's peak");
  assert.equal(rows.on.spin, 0, "a dry launch sits under the rear's peak");
});
test("wheel state ON: over the circle the front locks and the stop gets longer", async () => {
  const { w, set } = await wheelGame("storm");
  // Slicks in a storm, bias forward, on the NEUTRAL x1 stat car (statMult only: the
  // AI-equivalent car). This pins a tyre shape, not a parts sheet: since #6565 the pin
  // seat's empty sheet is the works car, whose storm tyre reads braking 0.905 against
  // the works tyre, and that weaker pedal over-demands the front less (lock cost
  // 0.41 m vs 0.91 m here). Bryce chose x1.0 parity (A) on #6572, 2026-11-25.
  const neutral = neutralMods(w);
  const setup = (P) => { P.tread = 0; P.brakeBias = 0.75; P.mods = Object.assign({}, neutral); };
  const d = {};
  for (const on of [false, true]) { set(on); d[on ? "on" : "off"] = stopFrom(w, 27.78, setup); }
  set(false); w.close();
  assert.ok(d.on.kF < -0.5 && d.on.lock > 0.5, `locked: ${JSON.stringify(d.on)}`);
  assert.ok(d.on.d > d.off.d + 0.5, `a sliding tyre stops longer: ${d.off.d} → ${d.on.d}`);
  assert.ok(d.on.d < d.off.d * 1.25, `the slide's own loss, not the wet road billed twice: ${d.off.d} → ${d.on.d}`);
});
test("#7733 wheel state ON: the flat spot integrates the FINAL lock (κ), not the heuristic one", async () => {
  const { w, set } = await wheelGame("storm");
  const neutral = neutralMods(w);
  set(true);
  const b = bench(w, 0), P = b.P;
  b.reset(27.78); P.tread = 0; P.brakeBias = 0.75; P.mods = Object.assign({}, neutral); P.flatSpot = 0.5;
  let ticks = 0, locked = 0, bad = null;
  while (P.speed > 0.3 && ticks < 600) {
    const f0 = P.flatSpot;
    b.step({ steer: 0, brake: true }); ticks++;
    const want = Math.min(1, Math.max(0, f0 + (P.wheelLock || 0) * DT_ * 0.4 - DT_ / 90));
    if (P.wheelLock > 0) locked++;
    if (!bad && Math.abs(P.flatSpot - want) > 1e-9) bad = { tick: ticks, f0, flat: P.flatSpot, want, lock: P.wheelLock };
  }
  set(false); w.close();
  assert.ok(locked > 5, `setup: the κ lock engages (${locked} ticks)`);
  assert.equal(bad, null, `flatSpot follows the final wheelLock: ${JSON.stringify(bad)}`);
});
test("wheel state mirror (#1628): setPhysics is session-only, tuning() reports it, reset() clears the rims", () => {
  const w = dry.w, P = w.G.player, store = () => vm.runInContext('localStorage.getItem("apex26.wheelState")', w.ctx);
  dry.set(false);
  const stored = store();
  assert.equal(w.apex.tuning().wheelState, false, "OFF by decision (option B)");
  assert.equal(w.apex.setPhysics({ wheelState: true }).wheelState, true);
  assert.equal(store(), stored, "a dev toggle never rewrites the player's stored choice");
  const b = bench(w, 0); b.reset(40); b.step({ steer: 0, brake: true });
  assert.ok(Number.isFinite(P.vwF) && Number.isFinite(P.kappaF), "ON: the rims are live");
  w.apex.reset(0.1, 0);
  for (const k of ["vwF", "vwR", "kappaF", "kappaR", "_wsV"]) assert.equal(P[k], undefined, k + " is an episode transient");
  assert.equal(w.apex.setPhysics({ wheelState: false }).wheelState, false);
  dry.set(false);
});
test("wheel state ON: full throttle on grass spins the rear and pulls slower", () => {
  const w = dry.w, P = w.G.player, v = {};
  for (const on of [false, true]) {
    dry.set(on);
    for (const c of w.G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    const sm = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    w.sandbox.Tracks.sample(w.G.track, 0.02 * w.G.track.total, sm);
    w.apex.jump(0.02, 0.5, -(sm.hw + 4.5)); P.axEstSm = 0; P.yawRateCur = 0; P.vLat = 0;
    let spin = 0, off = true;
    for (let i = 0; i < 30; i++) { w.apex.setInput({ steer: 0, throttle: true }); w.step(1, DT_); spin = Math.max(spin, P.wheelSpin || 0); off = off && P.offroad; }
    v[on ? "on" : "off"] = { speed: P.speed, spin, off };
  }
  dry.set(false); w.apex.clearInput();
  assert.ok(v.off.off && v.on.off, `stayed on the grass: ${JSON.stringify(v)}`);
  assert.ok(v.on.spin > 0.5, `wheelspin: ${JSON.stringify(v.on)}`);
  assert.ok(v.on.speed < v.off.speed - 0.3, `spinning tyres pull slower: ${v.off.speed} → ${v.on.speed}`);
});

// BRAKE THERMAL (#1577, js/physics/wheel-state.js; opt-in, default OFF, rides on the wheel state).
// Repeated heavy stops heat the discs; past the fade onset the pads deliver less, so the stop gets
// LONGER. OFF is byte-identical (no temperature is ever written).
test("brake thermal (#1577): repeated heavy stops heat the discs and lengthen the stop; OFF changes nothing", () => {
  const w = dry.w, P = w.G.player;
  // the ×1 car (see neutralMods): the reserve brake has fade headroom at this stop's heat. withMods restores the
  // shared car's mods in finally, so a failed assert cannot leave the later tests on the neutral car (#6731).
  withMods(P, neutralMods(w), () => {
    const set = (ws, bt) => { w.apex.setPhysics({ wheelState: ws, brakeThermal: bt }); };
    const run = (bt) => {
      set(true, bt); P.brakeTF = P.brakeTR = undefined;
      const rows = [];
      for (let i = 0; i < 6; i++) { const s = stopFrom(w, 83, null); rows.push({ d: s.d, tF: P.brakeTF }); }
      return rows;
    };
    const off = run(false), on = run(true);
    set(false, false);
    assert.equal(off[0].tF, undefined, "OFF never writes a temperature");
    assert.ok(Math.abs(off[5].d - off[0].d) < 0.5, "OFF: stops do not drift " + JSON.stringify(off));
    assert.ok(Math.abs(on[0].d - off[0].d) < 1, "ON, cold: the first stop matches OFF");
    assert.ok(on[5].tF > on[0].tF + 100, "discs heat across stops " + JSON.stringify(on));
    assert.ok(on[5].d > on[0].d + 3, "hot stop is longer than the cold one " + JSON.stringify(on));
    assert.equal(w.apex.setPhysics({ brakeThermal: true }).brakeThermal, true);
    assert.equal(w.apex.setPhysics({ brakeThermal: false }).brakeThermal, false);
    assert.ok("brakeTemp" in w.apex.physState());
  });
});

// #11218 H1: weight transfer reads the DELIVERED pull. axEstTarget re-derived the throttle thrust without
// updateCarLongitudinal's accelCeil clip, so a human pinned at a manual gear limiter (accelCeil = gearHi + 1.5
// < vmax) held axEstSm ≈ +0.41 for an acceleration that was not happening, moving load rearward and charging
// the friction ellipse. Measured: base +0.410, fix +0.052. The off-race half of the finding is unreachable:
// update() returns before the car loop unless state === "race", so no throttle tick runs on the grid.
test("pinned at a manual gear limiter, axEstSm reads the real ~0 pull, not the engine's thrust", async () => {
  const gl = await createGame({ track: "monza", storage: { manual: true, autoThrottle: false } });
  try {
    const A = gl.apex, P = gl.G.player;
    A.reset(0, 0, 0); A.headless(true); A.go();
    for (const c of gl.G.cars) if (c !== P) { c.retired = true; c.x = 80; }
    assert.equal(gl.G.recordControls().gearsManual, true, "the VM drives a manual gearbox");
    A.setInput({ throttle: true, steer: 0 });
    A.jump(0, 15, 0); P.gear = 1;
    gl.step(180);   // above 1st's ceiling: bled onto the limiter within ~1.5 s
    const v0 = P.speed;
    gl.step(60);    // then hold it pinned for 1 s
    assert.equal(P.gear, 1, "still in 1st");
    assert.ok(Math.abs(P.speed - v0) < 0.05, `pinned at the limiter (${v0} → ${P.speed})`);
    assert.ok(Math.abs(P.axEstSm) < 0.15, `axEstSm ≈ 0 at the limiter (got ${P.axEstSm}; the phantom read ~0.41)`);
  } finally { gl.close(); }
});

test("garage classes separate braking, launch, coasting and high-speed grip on the same surface", async () => {
  const {handling} = await import("../../car-studio/handling.mjs");
  const game = await createGame({ track:"monza", seat:"pin", storage:{autoThrottle:false} });
  try {
    await game.race("monza");
    const {P, reset, step, vTop} = bench(game);
    const base = P.tyreBaseMods, mods = P.mods;
    const rows = [null, handling.F2, handling.F3, handling.GT].map(drive => {
      P.tyreBaseMods = drive ? drive.fit({...base}) : base;
      P.mods = {...mods};
      if (drive) for (const key of ["speed","accel","braking","cornering"]) P.mods[key] *= drive[key];
      reset(0); P.gear = 1; P.shiftT = 0;
      for (let i=0;i<300;i++) step({steer:0,throttle:true});
      const launch = P.speed;
      reset(vTop());
      step({steer:0,throttle:true,boost:true});
      assert.equal(P.gear, drive ? 6 : 8);
      if (drive) assert.equal(P.deploying,false);
      const grip = P.gripFront;
      reset(40);
      for (let i=0;i<30;i++) step({steer:0,brake:true});
      const brake = 40-P.speed;
      reset(40);
      for (let i=0;i<30;i++) step({steer:0,throttle:false});
      return {launch,brake,grip,coast:40-P.speed};
    });
    for (const key of Object.keys(rows[0])) {
      for(let i=1;i<rows.length;i++) assert.ok(rows[i-1][key]>rows[i][key],key+" "+JSON.stringify(rows));
    }
  } finally { game.close(); }
});

test("garage classes race only in solo free play: Time Trial and championships keep F1 handling (#12672 pick A)", async () => {
  const {handling} = await import("../../car-studio/handling.mjs");
  const game = await createGame({ track:"monza", seat:"pin", storage:{autoThrottle:false} });
  const G = game.G, cam = G.setupCam, prev = cam.raceModel, flow0 = G.flow, session0 = G.session;
  try {
    await game.race("monza");
    cam.raceModel = () => ({ drive: handling.F2 });
    const classOn = () => { G.recomputePlayerMods(); return !!G.player.tyreBaseMods.drive; };
    assert.equal(classOn(), true, "a solo free-play race takes the class handling");
    G.session = "tt";
    assert.equal(classOn(), false, "Time Trial (records, ghosts) keeps F1");
    G.session = session0; G.flow = "season";
    assert.equal(classOn(), false, "a championship keeps F1");
  } finally { cam.raceModel = prev; G.flow = flow0; G.session = session0; game.close(); }
});

test("a friend race and its qualifying hold F1 from before the cars are built until they end (#14495)", async () => {
  const {handling} = await import("../../car-studio/handling.mjs");
  const game = await createGame({ track:"monza", seat:"pin", storage:{autoThrottle:false} });
  const G = game.G, cam = G.setupCam, prev = cam.raceModel;
  let grids = 0;
  const grid = { release() {}, get: () => null, model: () => null, finish() {}, report() {}, lap() {}, hud() {} };
  const drive = () => G.player.tyreBaseMods.drive, recomputed = () => { G.recomputePlayerMods(); return drive(); };
  try {
    cam.raceModel = () => ({ drive: handling.F2, series: { start: () => (grids++, grid), key: () => "f2" } });
    await G.startRace({ friend: true });
    assert.equal(G.netPlay.active(), false, "networking has not started: the build alone must know");
    assert.equal(drive(), undefined, "the friend race builds an F1 car");
    assert.equal(grids, 0, "and no class field");
    assert.equal(recomputed(), undefined, "still F1 while it runs");
    const { arm } = game.sandbox.Reliability; let armed = null;
    game.sandbox.Reliability = { ...game.sandbox.Reliability, arm: (field, o) => { armed = o; return arm(field, o); } };
    G.armReliability();
    assert.equal(armed?.networked, true, "the build arms the shared DNF draw without this player's own build relief");
    G.quitToMenu();
    assert.ok(recomputed(), "the quit gives the garage class back");
    await G.startRace();
    assert.ok(drive(), "a solo race takes the class");
    assert.equal(grids, 1);
    G.quitToMenu();
    await game.made.QualiNet.openQualiForNet(() => {});
    assert.equal(drive(), undefined, "friend qualifying builds an F1 car");
    assert.equal(grids, 1);
    game.made.QualiNet.resetSoft();
    assert.ok(recomputed(), "a cancelled friend qualifying gives the class back");
    // The room: HELLO must be read under the F1 rule, so it carries the build that will race, not the class car's own.
    const real = G.getTeamParts;
    G.getTeamParts = (id) => (recomputed() ? { ...real(id), klass: true } : real(id));
    let far = null;
    const hellos = [], L = G.netLobby;
    L.setTransportFactory(() => { const [a, b] = game.sandbox.NetTransport.loopback({ latencyMs: 0 }); far = b; return a; });
    L.open(); await L.host(); L.watchForOpen();
    far.onMessage((channel, data) => { if (channel === "event") { const m = JSON.parse(data); if (m.t === "hello") hellos.push(m.d); } });
    for (let i = 0; i < 80 && !hellos.length; i++) {
      await new Promise((r) => setTimeout(r, 25)); game.flushTimers(true); far.pump(performance.now());
    }
    assert.equal(G.netRoom, true, "the room opened");
    assert.equal(hellos.length > 0 && !hellos[0].parts.klass, true, "HELLO carries the F1 build");
    assert.equal(recomputed(), undefined, "the room is F1");
    L.cancel(); G.getTeamParts = real;
    assert.ok(recomputed(), "leaving the room gives the class back");
  } finally { cam.raceModel = prev; game.close(); }
});
