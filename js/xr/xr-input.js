/* Apex 26 — XR controller → Input.remoteSample / remoteEvent.
 *
 * Quest Touch (xr-standard mapping): buttons[0] trigger, [1] squeeze,
 * [3] thumbstick press, [4] A/X, [5] B/Y; axes[2]/[3] thumbstick.
 * Right trigger = throttle, left trigger = brake, thumbstick X = steer,
 * A/X = recenter (caller), B/Y = pause. With a granted DOM overlay and
 * an open menu, stick = navigation, A/X = select, B/Y = back. Squeeze
 * never snaps the seated gaze. Pure mapping + edge latch so unit
 * tests need no WebXR runtime; js/xr/xr-session.js feeds live gamepads.
 */
"use strict";

const XrInput = (function () {
  const BTN_TRIGGER = 0;
  // BTN_SQUEEZE (1) is intentionally unmapped — squeeze must not snap the seated gaze.
  // BTN_STICK (3) thumbstick click is unmapped (no consumer).
  const BTN_PRIMARY = 4;    // A (right) / X (left)
  const BTN_SECONDARY = 5;  // B (right) / Y (left)
  const AXIS_STICK_X = 2;
  const AXIS_STICK_Y = 3;

  function btn(gp, i) {
    const b = gp && gp.buttons && gp.buttons[i];
    if (!b) return 0;
    if (typeof b.value === "number") return b.value;
    return b.pressed ? 1 : 0;
  }
  function axis(gp, i) {
    const a = gp && gp.axes;
    return a && a.length > i ? (+a[i] || 0) : 0;
  }

  function usableStick(src) {
    return !!(src && src.targetRayMode !== "gaze" && src.gamepad &&
      src.gamepad.axes && src.gamepad.axes.length > AXIS_STICK_X &&
      Number.isFinite(src.gamepad.axes[AXIS_STICK_X]));
  }

  /**
   * Map one XRFrame's input sources into a remote sample + edge events.
   * `prev` is the previous latch { primary: bool, secondary: bool } (mutated).
   * Returns { sample: {roll, thr, brk, held}, events: string[], recenter: bool }.
   * The result, its sample and its events are ONE reused scratch (no per-frame
   * garbage at 72-120 Hz): valid until the next call, never kept across frames.
   * `roll` is a steer command in −1..1 (the name is historical); inject()
   * hands it to Input as a STICK (`steer`), never through the tilt pipeline.
   */
  const _events = [];
  const _sample = { roll: null, thr: 0, brk: 0, held: 0 };
  const _out = { sample: _sample, driving: false, events: _events, recenter: false, latch: null };
  function mapFrame(sources, prev, options) {
    const menuOpen = !!(options && options.menuOpen);
    const menuNav = menuOpen && !!options.overlay;
    let thr = 0, brk = 0, stickX = 0, stickY = 0;
    let primaryDown = false, secondaryDown = false;
    const list = sources || [];
    // XRInputSourceArray is indexed/iterable, but has no Array.prototype.some.
    let hasLeft = false, hasStick = false, hasGamepad = false, stickChosen = false;
    for (let i = 0; i < list.length; i++)
      if (usableStick(list[i]) && list[i].handedness === "left") hasLeft = true;
    for (let i = 0; i < list.length; i++) {
      const src = list[i];
      if (!src || src.targetRayMode === "gaze") continue;
      const gp = src.gamepad;
      if (!gp) continue;
      hasGamepad = true;
      const hand = src.handedness;   // "left" | "right" | "none"
      const t = btn(gp, BTN_TRIGGER);
      if (hand === "right") thr = Math.max(thr, t);
      else if (hand === "left") brk = Math.max(brk, t);
      else {
        // Ambiguous / none handedness: fold the trigger into throttle (no brake pair).
        thr = Math.max(thr, t);
      }
      const sx = axis(gp, AXIS_STICK_X);
      // Prefer left stick for steer when both present; else any. Do not use
      // !stickX — a centered axis is 0 and would let a later "none" overwrite.
      if (usableStick(src)) {
        hasStick = true;
        if (hand === "left" || (!hasLeft && hand !== "right" && !stickChosen) || (hand === "right" && !hasLeft)) {
          stickX = sx; stickY = axis(gp, AXIS_STICK_Y);
          stickChosen = true;
        }
      }
      if (btn(gp, BTN_PRIMARY) > 0.5) primaryDown = true;
      if (btn(gp, BTN_SECONDARY) > 0.5) secondaryDown = true;
    }
    const latch = prev || { primary: false, secondary: false };
    const events = _events;
    events.length = 0;
    let recenter = false;
    if (primaryDown && !latch.primary) {
      if (menuNav) events.push("navSelect"); else recenter = true;
    }
    if (secondaryDown && !latch.secondary) events.push(menuNav ? "navBack" : "pause");
    const direction = menuNav && Math.max(Math.abs(stickX), Math.abs(stickY)) > 0.55
      ? (Math.abs(stickY) >= Math.abs(stickX) ? (stickY < 0 ? "navUp" : "navDown") : (stickX < 0 ? "navLeft" : "navRight")) : null;
    if (direction && direction !== latch.direction) events.push(direction);
    latch.direction = direction;
    if (menuOpen) { thr = 0; brk = 0; stickX = 0; }

    latch.primary = primaryDown;
    latch.secondary = secondaryDown;

    const steer = XrRig.stickToSteer(stickX);
    _sample.roll = hasStick ? steer : null;
    _sample.thr = thr; _sample.brk = brk;
    _sample.held = 0;   // XR has no clutch/hand-brake remoteSample bit.
    _out.driving = hasGamepad && !(options && options.driving === false);
    _out.recenter = recenter;
    _out.latch = latch;
    return _out;
  }

  /** Apply a mapFrame result to Input (remoteSample / remoteEvent). The stick
   *  goes in as `steer`, an analog command: dressed as a roll (steerToTilt) it
   *  rode the phone's One-Euro filter, tilt slew and lamp-1 recalibration. */
  // `steer` is declared up front and nulled, never deleted: a delete would drop
  // this per-frame object into dictionary mode for the session (#11790 B1).
  const _inject = { source: "xr", thr: 0, brk: 0, held: 0, steer: null };
  function inject(input, mapped) {
    if (!input || !mapped) return false;
    const s = mapped.sample;
    if (mapped.driving === false) {
      // A disconnect or EXISTING CONTROLS releases only our lane. A phone may
      // have supplied a newer sample since our last frame; never clear it.
      if (input.remoteLost) input.remoteLost("xr");
    } else {
      // Reused: remoteSample only reads fields (it keeps s.camera, never on XR).
      _inject.thr = s.thr; _inject.brk = s.brk; _inject.held = s.held | 0;
      // No stick: steer null (a pedals-only pad never steers; remoteSample
      // reads only a number as a stick).
      _inject.steer = typeof s.roll === "number" ? s.roll : null;
      input.remoteSample(_inject);
    }
    const ev = mapped.events || [];
    // "xr": a menu SELECT from the local player's own controllers, even when XR
    // does not own the drive lane (EXISTING CONTROLS, no pad, hidden): #7414.
    for (let i = 0; i < ev.length; i++) input.remoteEvent(ev[i], "xr");
    return true;
  }

  return { mapFrame, inject };
})();
Object.freeze(XrInput);
