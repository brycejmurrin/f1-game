/* look-apex.test.mjs — LOOK TO APEX driver gaze (#13570): sign, caps, comfort, reduce motion, XR, standstill. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load() {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInNewContext(
    fs.readFileSync(path.join(ROOT, "js/camera/look-apex.js"), "utf8") + "\nthis.exported = LookApex;",
    ctx, { filename: absSrc("js/camera/look-apex.js") });
  return ctx.exported;
}
const LA = load();
const DEG = Math.PI / 180;
const ON = { mode: "cockpit", enabled: true, bob: 1 };

test("yaw turns LEFT for left steer / yaw rate and RIGHT for right (steer and yawRateCur + = right)", () => {
  const left = LA.target(-0.3, -0.4, 50), right = LA.target(0.3, 0.4, 50);
  assert.ok(left > 0.5 * DEG, `left ${left / DEG} deg`);
  assert.ok(right < -0.5 * DEG, `right ${right / DEG} deg`);
  assert.ok(Math.abs(left + right) < 1e-12, "mirror-symmetric");
  assert.equal(LA.target(0, 0, 50), 0, "wheel centred, no rotation: straight ahead");
  assert.ok(LA.target(-0.3, 0, 50) > 0 && LA.target(0, -0.4, 50) > 0, "steer alone and yaw rate alone both lead the head left");
  assert.ok(LA.aheadT(10) <= 1.2 + 1e-9 && LA.aheadT(200) >= 0.6 - 1e-9 && LA.aheadT(10) > LA.aheadT(80), "look-ahead 0.6-1.2 s");
  const eye = [0, 1, 0], tgt = [0, 1, 30];   // forward +z, so left is +x
  LA.rotateAim(eye, tgt, 5 * DEG);
  assert.ok(tgt[0] > 0 && Math.abs(Math.hypot(tgt[0], tgt[2]) - 30) < 1e-9, "turns about the eye, keeps the distance");
  assert.equal(tgt[1], 1, "yaw only: aim height untouched");
});

test("caps: yaw stays inside 6-8 deg and roll inside 2 deg, however tight the bend", () => {
  assert.ok(LA.YAW_MAX >= 6 * DEG && LA.YAW_MAX <= 8 * DEG);
  assert.ok(Math.abs(LA.ROLL_MAX - 2 * DEG) < 1e-12);
  for (const r of [0.5, 3, 50, -50]) for (const st of [-1, 1, 30]) for (const v of [20, 90, 400]) {
    const y = LA.target(st, r, v);
    assert.ok(Math.abs(y) <= LA.YAW_MAX + 1e-12, `yaw ${y / DEG} at r=${r} steer=${st} v=${v}`);
    assert.ok(Math.abs(LA.rollFor(y)) <= LA.ROLL_MAX + 1e-12);
  }
  assert.ok(Math.sign(LA.rollFor(3 * DEG)) === 1 && Math.sign(LA.rollFor(-3 * DEG)) === -1, "the head tilts with the glance");
});

test("comfort scaling: HEAD BOB scales the gaze; REDUCE MOTION, XR, disabled and other cams zero it", () => {
  assert.equal(LA.scale(ON), 1);
  assert.equal(LA.scale({ ...ON, bob: 0.2 }), 0.2);
  assert.equal(LA.scale({ ...ON, bob: 0 }), 0);
  assert.equal(LA.scale({ ...ON, mode: "helmet" }), 1, "helmet gets it too");
  assert.equal(LA.scale({ ...ON, reduceMotion: true }), 0, "REDUCE MOTION");
  assert.equal(LA.scale({ ...ON, xr: true }), 0, "XR: the head pose is the player's");
  assert.equal(LA.scale({ ...ON, enabled: false }), 0);
  for (const mode of ["hood", "chase", "tcam", "heli"]) assert.equal(LA.scale({ ...ON, mode }), 0, mode);
});

test("default ON on desktop, OFF on touch; setEnabled overrides and null restores", () => {
  assert.equal(LA.enabledFor(false), true);
  assert.equal(LA.enabledFor(true), false);
  LA.setEnabled(true); assert.equal(LA.enabledFor(true), true);
  LA.setEnabled(false); assert.equal(LA.enabledFor(false), false);
  LA.setEnabled(null); assert.equal(LA.enabledFor(false), true);
});

test("no NaN at standstill or on garbage input; zero when parked", () => {
  for (const v of [0, -3, NaN, Infinity, undefined]) {
    const y = LA.target(1, 2, v);
    assert.ok(Number.isFinite(y), `v=${v}`);
    assert.equal(y, 0, `no glance when parked (v=${v})`);
  }
  assert.ok(Number.isFinite(LA.target(NaN, NaN, 50)));
  assert.ok(Number.isFinite(LA.aheadT(NaN)));
  const st = { x: 0, v: 0 };
  for (const dt of [0, -1, NaN, undefined]) assert.equal(LA.step(st, 0.1, dt), 0, `dt=${dt} leaves the state`);
  LA.step(st, NaN, 1 / 60);
  assert.ok(Number.isFinite(st.x) && Number.isFinite(st.v));
});

test("the spring is critically damped: converges without overshoot and is frame-rate independent", () => {
  const goal = 5 * DEG;
  const a = { x: 0, v: 0 }, b = { x: 0, v: 0 };
  let peak = 0;
  for (let i = 0; i < 120; i++) { LA.step(a, goal, 1 / 120); peak = Math.max(peak, a.x); }
  for (let i = 0; i < 30; i++) LA.step(b, goal, 1 / 30);
  assert.ok(peak <= goal + 1e-12, "no overshoot");
  assert.ok(Math.abs(a.x - b.x) < 1e-9, "same state after 1 s at 120 or 30 fps");
  assert.ok(a.x > 0.9 * goal, "settled within a second");
  const big = { x: 0, v: 0 }; LA.step(big, goal, 5);
  assert.ok(big.x <= goal + 1e-12, "a long hitch cannot overshoot");
  assert.equal(LA.reset(big, 0.01), 0.01); assert.equal(big.v, 0);
});


test("vantage: the player's cockpit aim turns left in a left turn, and the track curvature table never changes it", async () => {
  const { loadRig, makeTrack, CAM_FILES, BEND } = await import("../helpers/camera-rig.mjs");
  const { ctx, cams } = loadRig({}, CAM_FILES.concat(["js/camera/look-apex.js"]));
  const tr = makeTrack(BEND);
  const att = { isPlayer: true, steerVis: -0.4, yawRateCur: -0.5 };
  const solve = (extra) => { const v = cams.vantage(tr, "cockpit", 500, 0, 50, 0, Object.assign({ att, carPos: [tr.px[125], tr.pz[125]], carHead: 0 }, extra));
    return { tgt: Array.from(v.tgt), eye: Array.from(v.eye), roll: cams.gazeRoll() }; };
  const on = solve({}), off = solve({ reduceMotion: true });
  const fx = Math.sin(0), fz = Math.cos(0), left = [fz, -fx];
  const lat = (p) => (p.tgt[0] - p.eye[0]) * left[0] + (p.tgt[2] - p.eye[2]) * left[1];
  assert.ok(lat(on) - lat(off) > 0.5, `aim swings left: ${lat(on) - lat(off)} m at 30 m`);
  assert.ok(on.roll < 0, "screen roll: the head tilts into the turn (feel.camRoll + = top right)");
  assert.equal(off.roll, 0, "REDUCE MOTION: no tilt");
  solve({}); assert.deepEqual(solve({ noLook: true }).roll, on.roll, "a noLook (TV) solve leaves the player's gaze alone");
  // Swap the curvature table under the solve (straight, then mirrored): the cockpit gaze is identical.
  const kk = tr.kk.slice();
  tr.kk.fill(0); const flat = solve({});
  for (let i = 0; i < kk.length; i++) tr.kk[i] = -kk[i];
  const mirrored = solve({});
  tr.kk.set(kk);
  assert.deepEqual(flat, on); assert.deepEqual(mirrored, on);
  // The live wiring reads the comfort globals by name: touch defaults OFF, and XR zeroes it.
  ctx.CamComfort = { detectTouch: () => true };
  assert.equal(solve({}).roll, 0, "touch device: OFF by default");
  vm.runInContext("LookApex.setEnabled(true)", ctx); assert.ok(solve({}).roll < 0, "the override turns it on");
  ctx.XrBoot = { comfort: () => true };
  assert.equal(solve({}).roll, 0, "XR: off");
  delete ctx.CamComfort; delete ctx.XrBoot;
  vm.runInContext("LookApex.setEnabled(true)", ctx);
  // A cut (resetSmoothing) clears the published tilt; a snap re-seats the spring; looking back publishes no tilt.
  solve({ dt: 1 / 60 }); assert.ok(cams.gazeRoll() < 0);
  cams.resetSmoothing(false); assert.equal(cams.gazeRoll(), 0, "a cut drops the stale tilt");
  const r = vm.runInContext(`(() => { const e = [0, 1, 0], t = [0, 1, 30], x = { att: { steerVis: -1, yawRateCur: -1 }, dt: 1 / 60 };
    for (let i = 0; i < 120; i++) LookApex.apply("cockpit", x, 50, false, e.slice(), t.slice());
    const back = LookApex.apply("cockpit", x, 50, true, e.slice(), t.slice());
    const flat = Object.assign({}, x, { att: {}, snap: true });
    return { back, snapped: LookApex.apply("cockpit", flat, 50, false, e.slice(), t.slice()) }; })()`, ctx);
  assert.equal(r.back, 0, "looking back: no gaze tilt to mirror");
  assert.equal(r.snapped, 0, "a snap re-seats the spring at the new goal");
  vm.runInContext("LookApex.setEnabled(null)", ctx);
});
