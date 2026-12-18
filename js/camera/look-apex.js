/* Apex 26 — LOOK TO APEX (#13570): the driver's head turns a few degrees into
 * the corner before turn-in, the way a real driver looks for the apex. Pure
 * maths, no DOM and no store: vantage.js feeds it the CAR'S OWN MOTION (the
 * visible steer and the yaw rate) and the speed, and rotates the cockpit and
 * helmet AIM about the eye by the result. The rig and the car never move.
 *
 * NO TRACK CURVATURE (orchestrator ruling on #13570, issue comment 7837718711):
 * an aim that previews the upcoming bend would be the arc reaching the driver
 * (AGENTS.md §Physics; docs/PHYSICS.md classes vantage.js broadcast-only, 0 in
 * every driven mode). The hands lead the car's rotation, so steer + yaw rate
 * already turn the head a beat before the nose. A true curvature look-ahead is
 * Bryce's call: an assist-gated option, default 0, with its own PHYSICS row.
 *
 * Camera only: the output is an angle vantage.js applies to `tgt` after the
 * solve, and a roll game.js adds to the screen roll. Nothing here is read by
 * input, physics, AI or the player car; with the gaze off the aim is the shipped one.
 *
 * Signs: steer + = RIGHT (game.js steerVis), yawRateCur + = nose swinging
 * RIGHT (game.js), and the gaze yaw/roll returned here are + = LEFT (look
 * left; the head's top tilts left). */
const LookApex = (function () {
  "use strict";

  const DEG = Math.PI / 180;
  const YAW_MAX = 7 * DEG;     // the cap: a glance, not a turn of the head
  const ROLL_MAX = 2 * DEG;    // the head tilts into the corner with the glance
  const T_SLOW = 1.2, T_FAST = 0.6;   // s of look-ahead: long when slow, short at top speed
  const V_FAST = 85;           // m/s where the look-ahead reaches T_FAST
  const V_FADE0 = 3, V_FADE1 = 15;    // m/s: no gaze when parked, full by ~55 km/h
  const W_RATE = 0.6, W_STEER = 0.4;   // the rotation sets the size; the hands lead it
  const OMEGA = 5;             // rad/s critically damped spring: ~0.4 s to settle

  function num(v) { return typeof v === "number" && isFinite(v) ? v : 0; }
  const clamp = M4.clamp;   // js/core/mat4.js (eager)

  /** Look-ahead time in seconds for a speed (m/s): 1.2 s slow, 0.6 s at V_FAST. */
  function aheadT(spd) {
    const v = Math.max(0, num(spd));
    return T_SLOW + (T_FAST - T_SLOW) * clamp(v / V_FAST, 0, 1);
  }

  /**
   * Target gaze yaw (rad, + = left) from the visible steer (-1..1, + = right),
   * the yaw rate (rad/s, + = right) and speed (m/s). Turning at r for T seconds
   * swings the heading r·T, and the eye looks about halfway there: the point
   * the car will be aimed at in T/2. A tanh soft cap holds it inside ±YAW_MAX
   * without a hard edge, and the speed fade zeroes it at standstill.
   */
  function target(steer, yawRate, spd) {
    const v = Math.max(0, num(spd));
    const fade = clamp((v - V_FADE0) / (V_FADE1 - V_FADE0), 0, 1);
    if (!fade) return 0;
    const turn = -0.5 * num(yawRate) * aheadT(v);
    const hands = -clamp(num(steer), -1, 1) * YAW_MAX;
    const raw = W_RATE * turn + W_STEER * hands;
    return YAW_MAX * Math.tanh(raw / YAW_MAX) * fade + 0;   // + 0: no -0 on a straight
  }

  /** The head roll (rad, + = top to the left) that goes with a gaze yaw. */
  function rollFor(yaw) {
    return clamp(num(yaw) / YAW_MAX, -1, 1) * ROLL_MAX + 0;
  }

  /**
   * How much of the gaze to show: 0 under REDUCE MOTION, in XR (the head pose
   * is the player's), when disabled, and outside cockpit/helmet; otherwise
   * COMFORT › HEAD BOB (0..1).
   */
  function scale(opts) {
    const o = opts || {};
    if (o.reduceMotion || o.xr || !o.enabled) return 0;
    if (o.mode !== "cockpit" && o.mode !== "helmet") return 0;
    return clamp(o.bob == null ? 1 : num(o.bob), 0, 1);
  }

  // Default ON on desktop, OFF on a touch screen (the phone's small view reads
  // a glance as drift). setEnabled(true|false) overrides; null restores it.
  let _override = null;
  function setEnabled(v) { _override = v == null ? null : !!v; }
  function enabledFor(touch) { return _override != null ? _override : !touch; }

  /**
   * One step of a critically damped spring toward `to`, in place on
   * state {x, v}. The closed form, so a long frame cannot overshoot; a
   * missing, zero or non-finite dt leaves the state alone.
   */
  function step(state, to, dt, omega) {
    const w = omega > 0 ? omega : OMEGA;
    const goal = num(to);
    if (!(dt > 0) || !isFinite(dt)) return state.x;
    const h = Math.min(dt, 0.25);
    const d = num(state.x) - goal, v0 = num(state.v);
    const e = Math.exp(-w * h), j = (v0 + w * d) * h;
    state.x = goal + (d + j) * e;
    state.v = (v0 - w * j) * e;
    return state.x;
  }

  function reset(state, x) { state.x = num(x); state.v = 0; return state.x; }

  /**
   * Rotate the aim `tgt` about the eye by `yaw` (+ = left) in the ground
   * plane, in place. Left of a forward (fx, fz) is (fz, -fx) in this world
   * (R = F × up is the track's +x right), so +yaw turns the view that way.
   */
  function rotateAim(eye, tgt, yaw) {
    if (!yaw) return;
    const dx = tgt[0] - eye[0], dz = tgt[2] - eye[2];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    tgt[0] = eye[0] + dx * c + dz * s;
    tgt[2] = eye[2] - dx * s + dz * c;
  }

  // vantage.js's one call, for the player's own cockpit/helmet solve: spring toward the
  // glance, turn the aim, return the screen roll in feel.camRoll's sign (+ = top right,
  // M4.rolledUpTo), so the head tilts INTO the turn. Off or a snap re-seats it at once.
  const _gaze = { x: 0, v: 0 };
  function apply(mode, extra, spd, lookingBack, eye, tgt) {
    // Script-scope consts, not globalThis properties: read them by name, guarded.
    const a = extra.att || {};
    let bob = typeof CamTune !== "undefined" && CamTune.bob ? CamTune.bob() : 1;
    if (mode === "helmet" && typeof CockpitOpts !== "undefined" && CockpitOpts.helmetHeadMotion) bob *= CockpitOpts.helmetHeadMotion();
    const touch = typeof CamComfort !== "undefined" && !!CamComfort.detectTouch?.();
    const k = scale({ mode, bob, enabled: enabledFor(touch), reduceMotion: extra.reduceMotion,
      xr: typeof XrBoot !== "undefined" && !!XrBoot.comfort?.() });
    const goal = k > 0 && !lookingBack ? target(a.steerVis, a.yawRateCur, spd) * k : 0;
    const y = extra.dt > 0 && k > 0 && !extra.snap ? step(_gaze, goal, extra.dt) : reset(_gaze, goal);
    if (lookingBack) return 0;   // game.js mirrors the roll looking back: no leftover tilt to mirror
    rotateAim(eye, tgt, y);
    return 0 - rollFor(y);
  }

  return Object.freeze({
    YAW_MAX, ROLL_MAX, OMEGA,
    aheadT, target, rollFor, scale, setEnabled, enabledFor, step, reset, rotateAim, apply,
  });
})();
