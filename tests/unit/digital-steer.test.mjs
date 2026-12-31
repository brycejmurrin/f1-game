/* digital-steer.test.mjs — the ramp behind ARROW KEYS and the on-screen turn
 * buttons, measured rather than read.
 *
 * The defect this exists for: `moveToward(val, target, target !== 0 ? rateIn :
 * RAMP_OUT)` used the BUILD rate for any non-zero target, so pressing the
 * OPPOSITE arrow crossed back through centre at the build rate instead of the
 * release rate. Releasing was 2.6x quicker than counter-steering, which makes
 * "release, wait, press" the fastest way through a chicane — a technique nobody
 * should have to find, and one the ADAPTIVE BUTTONS assist made worse, because
 * it slows the build rate with speed and never touched the release rate.
 *
 * Run: node --test tests/unit/digital-steer.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");

// The real js/input/input.js in a VM, with a clock the test steps by hand and
// just enough DOM for init() to attach its window key listeners.
function boot(count) {
  const listeners = {};
  const clock = { t: 0 };
  let MathObj = Math, ObjectObj = Object, SetObj = Set;
  if (count) {
    const OrigSet = Set;
    SetObj = function CountingSet(iterable) {
      if (count.on) count.setN++;
      return new OrigSet(iterable);
    };
    SetObj.prototype = OrigSet.prototype;
    const origKeys = Object.keys;
    // Prototype link. Object.create would look like the factory those modules export,
    // and this file already names them, so the impact map would list this test there.
    MathObj = { pow: function (a, b) {
      if (count.on) count.powN++;
      return Math.pow(a, b);
    } };
    Object.setPrototypeOf(MathObj, Math);
    ObjectObj = new Proxy(Object, {
      get(target, prop, receiver) {
        if (prop === "keys") return function keys(o) {
          if (count.on) count.keyN++;
          return origKeys(o);
        };
        const v = Reflect.get(target, prop, receiver);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  }
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math: MathObj, Object: ObjectObj, Array, Number, isFinite, JSON, Map, Set: SetObj, Date,
    performance: { now: () => clock.t }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/controller-profiles.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  const canvasL = {};
  const canvas = Object.assign(el(), { addEventListener: (t, f) => { (canvasL[t] ||= []).push(f); } });
  Input.init(canvas);
  const onCanvas = (t, e) => (canvasL[t] || []).forEach((f) => f(Object.assign({ preventDefault() {} }, e)));
  const key = (k, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: k, code: k, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  const fire = (t, e) => (listeners[t] || []).forEach((f) => f(e || {}));
  return { Input, key, clock, sb, fire, onCanvas };
}

const STEP = 1000 / 60;

/** ms from full RIGHT lock back to centre, either by releasing or by pressing
 *  the other way. `speed` in m/s; `mix` is the ADAPTIVE BUTTONS trim, 0..1. */
function msToCentre(how, { speed, mix }) {
  const { Input, key, clock } = boot();
  Input.reset();
  Input.setAdaptiveButtons(mix);
  Input.setSpeedStd(speed);
  clock.t = 0;
  key("ArrowRight", true);
  for (let i = 0; i < 600 && Input.steer() < 0.999; i++) clock.t += STEP;
  assert.ok(Input.steer() > 0.999, "precondition: never reached full right lock");
  key("ArrowRight", false);
  if (how === "counter") key("ArrowLeft", true);
  const t0 = clock.t;
  for (let i = 0; i < 600 && Input.steer() > 0; i++) clock.t += STEP;
  assert.ok(Input.steer() <= 0, "never reached centre");
  return Math.round(clock.t - t0);
}

test("counter-steering unwinds as fast as letting go, at every speed and trim", () => {
  for (const speed of [0, 20, 41.7, 90]) {
    for (const mix of [0, 0.5, 1]) {
      const release = msToCentre("release", { speed, mix });
      const counter = msToCentre("counter", { speed, mix });
      assert.equal(counter, release,
        `at ${speed} m/s, adaptive ${mix}: pressing the other arrow takes ${counter} ms ` +
        `to unwind but releasing takes ${release} ms — release-wait-press would be faster`);
    }
  }
});

test("the assist still slows how fast lock BUILDS — only the unwind was wrong", () => {
  // The point of ADAPTIVE BUTTONS is a calmer wheel at speed. Fixing the unwind
  // must not quietly undo that, so the build direction is pinned here.
  const build = (speed, mix) => {
    const { Input, key, clock } = boot();
    Input.reset(); Input.setAdaptiveButtons(mix); Input.setSpeedStd(speed);
    clock.t = 0; key("ArrowRight", true);
    let n = 0;
    for (; n < 900 && Input.steer() < 0.999; n++) clock.t += STEP;
    return Math.round(n * STEP);
  };
  const slow = build(0, 1), fast = build(90, 1);
  assert.ok(fast > slow * 1.5,
    `adaptive on: building lock at 90 m/s (${fast} ms) should be far slower than at rest (${slow} ms)`);
  assert.equal(build(0, 0), build(90, 0), "adaptive OFF: speed must not change the build rate");
});

test("a single frame can hold both halves of a direction change", () => {
  // At 60 Hz the release rate covers 0.133 units a frame, so a flick from a
  // shallow angle crosses centre mid-frame. Spending only the unwind half would
  // silently cap a direction change at one rate per frame; the leftover time
  // has to keep going into the new lock.
  const { Input, key, clock } = boot();
  Input.reset(); Input.setAdaptiveButtons(0); Input.setSpeedStd(0);
  clock.t = 0; key("ArrowRight", true);
  // steer() IS the ramp — it advances on the call, not on the clock — so a
  // frame only happens when something asks for the value.
  // Two calls, because the first only seeds the ramp's timestamp (dt = 0).
  for (let i = 0; i < 2; i++) { clock.t += STEP; Input.steer(); }
  const small = Input.steer();
  // The ramp runs in SHAPED (road-wheel) space, so the budget comparison has to
  // as well: steer() hands back the raw stick value whose expo-th power is the
  // shaped one. Raw 0.38 is shaped 0.10 at the default LINEARITY — inside one
  // frame of unwind (RAMP_OUT 8/s x 1/60 s = 0.133), which is what makes the
  // frame able to reach centre at all.
  const EXPO = 2.3889;                       // the shipped LINEARITY 5
  const shaped = Math.pow(small, EXPO);
  assert.ok(small > 0 && shaped < 8 / 60,
    `precondition: wanted a shaped angle inside one frame of unwind, got ${shaped} (raw ${small})`);
  key("ArrowRight", false); key("ArrowLeft", true);
  clock.t += STEP;                                  // ONE frame
  assert.ok(Input.steer() < 0,
    `one frame from ${small.toFixed(3)} should cross centre and start building left, got ${Input.steer()}`);
});

/* PAD AXIS SHAPING (2026-10-04, input.js padAxisShape / padPedalLevel /
 * pollGamepad's free-look). Three defects, each pinned by what the player gets:
 *   - a calibrated rest offset was subtracted then CLAMPED, so a stick resting
 *     at 0.15 topped out at 0.85 toward the drift side (66 % lock after expo);
 *   - trigger travel was a 0.12 GATE: 0 below, then 12 % at once (and game.js
 *     floored any brake at 15 %), the band trail braking lives in;
 *   - free-look read raw axes 2/3 on any device: a wheel pedal resting at -1 on
 *     axis 2 pinned the cockpit camera at full yaw. */
function padRig(mapping = "standard") {
  const r = boot();
  const pad = { id: mapping ? "Xbox Wireless Controller" : "Wheel", index: 0, mapping, connected: true, timestamp: 1,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  r.sb.navigator.getGamepads = () => [pad];
  r.fire("gamepadconnected", { gamepad: pad });
  r.Input.setSteerMode("touch");
  return Object.assign(r, { pad, trig: (i, v) => { pad.buttons[i] = { pressed: v >= 0.5, value: v }; } });
}

test("an active stick takes over from released keyboard steering on the first poll", () => {
  for (const stickAfterRelease of [0, 1]) {
    const { Input, key, clock, pad } = padRig();
    const step = () => {
      clock.t += STEP;
      Input.poll();
      return Input.steer(STEP / 1000);
    };
    key("ArrowLeft", true);
    for (let i = 0; i < 60; i++) step();
    pad.axes[0] = 1;
    assert.equal(step(), -1, "the held key still has priority over an opposite stick");
    pad.axes[0] = 0;
    step();
    key("ArrowLeft", false);
    pad.axes[0] = stickAfterRelease;
    let steer = step();
    if (stickAfterRelease) {
      assert.equal(steer, 1, "the first controller poll must not keep steering left");
    } else {
      assert.ok(steer > -1 && steer < 0, "an idle stick preserves the keyboard's normal return");
      for (let i = 0; i < 60; i++) {
        const next = step();
        assert.ok(next >= steer && next <= 0, "the return unwinds without overshoot");
        steer = next;
      }
      assert.equal(steer, 0);
    }
  }
});

test("a calibrated drift offset still reaches full lock on BOTH sides", () => {
  const { Input, pad } = padRig();
  Input.setPadDeadzone(0.05); Input.setPadSaturation(0);
  for (const rest of [0.08, 0.15, -0.15]) {
    Input.setPadRest(rest);
    pad.axes[0] = 1; Input.poll();
    assert.equal(Input.steer(), 1, `rest ${rest}: full right is full lock`);
    pad.axes[0] = -1; Input.poll();
    assert.equal(Input.steer(), -1, `rest ${rest}: full left is full lock`);
    pad.axes[0] = rest; Input.poll();
    assert.equal(Input.debugState().pad.steer, 0, `rest ${rest}: the resting stick is centre`);
  }
});

test("trigger travel is a rescaled dead zone: no 12 % step, no 15 % brake floor", () => {
  const { Input, trig } = padRig();
  trig(7, 0.12); Input.poll();
  assert.equal(Input.throttle(), false, "inside the dead zone is not throttle");
  assert.equal(Input.throttleLevel(), 0);
  trig(7, 0.13); Input.poll();
  assert.equal(Input.throttle(), true);
  assert.ok(Input.throttleLevel() > 0 && Input.throttleLevel() < 0.02,
    "just past the dead zone is just past zero, not 12 %: " + Input.throttleLevel());
  trig(7, 1); Input.poll();
  assert.equal(Input.throttleLevel(), 1, "a full trigger is full travel");
  trig(7, 0); trig(6, 0.2); Input.poll();
  assert.ok(Math.abs(Input.brakeLevel() - 0.08 / 0.88) < 1e-9, "brake travel ramps from 0 too: " + Input.brakeLevel());
  let prev = 0;
  for (let v = 0; v <= 1.0001; v += 0.01) {
    trig(6, Math.min(1, v)); Input.poll();
    assert.ok(Input.brakeLevel() >= prev, "monotonic at " + v);
    assert.ok(Input.brakeLevel() - prev < 0.02, `no step at ${v.toFixed(2)}: ${prev} -> ${Input.brakeLevel()}`);
    prev = Input.brakeLevel();
  }
  const game = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  assert.doesNotMatch(game, /Math\.max\(0\.15,\s*Input\.brakeLevel/, "the 15 % brake step is gone from game.js");
  assert.match(game, /Math\.max\(surfaceBrake \* brakeLvl, COAST_DRAG(?: \* \(S\.classDrive\?\.coast \?\? 1\))?\)/, "a live pedal never brakes less than lifting (the floor's intent, continuous)");
});

test("free-look reads the right stick only on a standard pad, never a mapped wheel axis", () => {
  const std = padRig();
  std.pad.axes[2] = 0.8; std.Input.poll();
  assert.ok(std.Input.lookStick().x > 0.5, "a standard pad's right stick looks around");
  std.Input.setPadAxisMap({ steer: 0, throttle: 2, brake: 3 });
  std.Input.poll();
  assert.equal(std.Input.lookStick().x, 0, "an axis the wizard mapped to a pedal is a pedal, not a look stick");
  const wheel = padRig("");
  wheel.pad.axes[2] = -1; wheel.pad.axes[3] = -1; wheel.Input.poll();
  assert.deepEqual({ ...wheel.Input.lookStick() }, { x: 0, y: 0 }, "a wheel's resting pedal on axis 2/3 never yaws the camera");
});

/* P3 INPUT PASS (2026-10-04). */
test("ramps advance per PHYSICS step: two substeps in one frame are two steps", () => {
  const { Input, key, clock } = boot();
  Input.reset(); Input.setAdaptiveButtons(0); Input.setSpeedStd(0);
  clock.t = 1000;
  key("ArrowRight", true);
  const a = Input.steer(1 / 60);
  const b = Input.steer(1 / 60);                // same wall time: the second substep of one frame
  assert.ok(a > 0, "the first substep advances: " + a);
  assert.ok(b > a, `the second substep advances too (${a} -> ${b}); it used to get ~0 ms`);
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), 1, "15 substeps (250 ms of sim) reach full lock with the clock never moving");
});

test("last key wins: RIGHT pressed while LEFT is still held steers right", () => {
  const { Input, key, clock } = boot();
  Input.reset(); Input.setAdaptiveButtons(0); Input.setSpeedStd(0);
  clock.t = 1000;
  key("ArrowLeft", true);
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1, "full left");
  key("ArrowRight", true);                      // the roll-over: LEFT not yet released
  for (let i = 0; i < 40; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), 1, "the newer key owns the wheel (both held used to mean straight)");
  key("ArrowRight", false);
  for (let i = 0; i < 40; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1, "releasing it hands back to the still-held LEFT");
});

test("releasing a steering alias restores the most recently pressed key still down", () => {
  for (const [oldest, opposite, newest, sign] of [
    ["KeyA", "ArrowRight", "ArrowLeft", 1],
    ["KeyD", "ArrowLeft", "ArrowRight", -1],
  ]) {
    const { Input, key } = boot();
    Input.reset(); Input.setAdaptiveButtons(0); Input.setSpeedStd(0);
    function settledSteer() {
      for (let i = 0; i < 40; i++) Input.steer(1 / 60);
      return Input.steer(1 / 60);
    }
    key(oldest, true);
    key(opposite, true);
    key(newest, true);
    assert.equal(settledSteer(), -sign);
    key(newest, false);
    key(oldest, true);   // repeated keydown does not promote an already held key
    assert.equal(settledSteer(), sign, opposite + " now wins");
    key(opposite, false);
    assert.equal(settledSteer(), -sign);
    key(oldest, false);
    assert.equal(settledSteer(), 0);
  }
});

/* ON-SCREEN ARROWS (2026-10-06). Same last-press-wins contract as keyboard —
 * capacitive left→right roll-over keeps both thumbs down briefly; right−left
 * cancelled to centre until this fix. Boot keeps element stubs BY ID so the
 * hold listeners fire (throttle-latch.test.mjs pattern). */
function bootButtons({ count = null, inputFile = "js/input/input.js" } = {}) {
  const listeners = {};
  const els = new Map();
  const clock = { t: 0 };
  function el(id) {
    if (id && els.has(id)) return els.get(id);
    const on = {};
    const e = {
      id, cls: new Set(), attrs: {},
      addEventListener: (t, f) => { (on[t] ||= []).push(f); }, removeEventListener() {},
      fire(t, ev) {
        (on[t] || []).forEach((f) => f({
          pointerId: (ev && ev.pointerId) || 1, clientX: 0, clientY: 0,
          preventDefault() {}, ...ev,
        }));
      },
      style: {}, dataset: {}, children: [],
      classList: {
        add(c) { e.cls.add(c); }, remove(c) { e.cls.delete(c); },
        toggle(c, on2) { if (on2) e.cls.add(c); else e.cls.delete(c); },
        contains: (c) => e.cls.has(c),
      },
      setAttribute(k, v) { e.attrs[k] = v; }, getAttribute: (k) => (k in e.attrs ? e.attrs[k] : null),
      removeAttribute(k) { delete e.attrs[k]; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
      setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
    };
    if (id) els.set(id, e);
    return e;
  }
  let MathObj = Math;
  if (count) {
    MathObj = { pow: function (a, b) { if (count.on) count.powN++; return Math.pow(a, b); } };
    Object.setPrototypeOf(MathObj, Math);
  }
  const sb = {
    Math: MathObj, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    performance: { now: () => clock.t }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: () => el(), querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", inputFile])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  return {
    Input, clock, els, model: vm.runInContext("PedalTravel", ctx),
    left: () => els.get("btn-steer-left"),
    right: () => els.get("btn-steer-right"),
  };
}

test("last on-screen arrow wins: RIGHT pressed while LEFT is still held steers right", () => {
  const { Input, clock, left, right } = bootButtons();
  Input.reset();
  Input.setSteerMode("buttons");
  Input.setAdaptiveButtons(0);
  Input.setSpeedStd(0);
  clock.t = 1000;
  left().fire("pointerdown", { pointerId: 1 });
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1, "full left from the on-screen arrow");
  right().fire("pointerdown", { pointerId: 2 });   // roll-over: LEFT thumb still down
  for (let i = 0; i < 40; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), 1,
    "the newer arrow owns the wheel (both held used to cancel to centre)");
  right().fire("pointerup", { pointerId: 2 });
  for (let i = 0; i < 40; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1, "releasing RIGHT hands back to still-held LEFT");
});

test("last d-pad wins: RIGHT pressed while LEFT is still held steers right", () => {
  const { Input, pad, clock } = (() => {
    const r = padRig();
    r.clock.t = 1000;
    return r;
  })();
  Input.reset();
  Input.setAdaptiveButtons(0);
  Input.setSpeedStd(0);
  Input.setSteerMode("touch");   // stick at rest; d-pad is the only digital source
  pad.axes[0] = 0;
  // Standard mapping: button 14 = D-pad Left, 15 = D-pad Right.
  pad.buttons[14] = { pressed: true, value: 1 };
  for (let i = 0; i < 20; i++) { clock.t += STEP; Input.poll(); Input.steer(1 / 60); }
  assert.equal(Input.steer(1 / 60), -1, "full left from the d-pad");
  pad.buttons[15] = { pressed: true, value: 1 };   // both sides down
  for (let i = 0; i < 40; i++) { clock.t += STEP; Input.poll(); Input.steer(1 / 60); }
  assert.equal(Input.steer(1 / 60), 1,
    "the newer d-pad side owns the wheel (both held used to cancel to centre)");
  pad.buttons[15] = { pressed: false, value: 0 };
  for (let i = 0; i < 40; i++) { clock.t += STEP; Input.poll(); Input.steer(1 / 60); }
  assert.equal(Input.steer(1 / 60), -1, "releasing RIGHT hands back to still-held LEFT");
});

test("digital return rate applies to keyboard, D-pad and touch buttons without changing build rate", () => {
  const keyboard = boot(), gamepad = padRig(), buttons = bootButtons();
  for (const [rig, setRight] of [
    [keyboard, on => keyboard.key("ArrowRight", on)],
    [gamepad, on => { gamepad.trig(15, Number(on)); gamepad.Input.poll(); }],
    [buttons, on => buttons.right().fire(on ? "pointerdown" : "pointerup", { pointerId: 1 })],
  ]) {
    const { Input } = rig;
    Input.setSteerExpo(1);
    Input.setKeyRampIn(4);
    Input.setKeyRampOut(2.5);
    setRight(true);
    assert.equal(Input.steer(0.05), 0.2);
    for (let i = 0; i < 5; i++) Input.steer(0.05);
    setRight(false);
    assert.equal(Input.steer(0.1), 0.75);
    Input.setKeyRampIn(6);
    assert.equal(Input.steer(0.1), 0.5);
    Input.setKeyRampOut(null);
    assert.equal(Input.steer(0.05), 0);
  }
});

test("coalesced pointer samples move the finger only when they ARE the finger", () => {
  const { Input, onCanvas } = boot();
  Input.setSteerMode("touch");
  Input.setDragSmoothing(0);
  onCanvas("touchstart", { changedTouches: [{ identifier: 7, clientX: 150 }] });
  const coalesced = (pointerType) => ({ pointerType, isPrimary: true,
    getCoalescedEvents: () => [{ clientX: 160 }, { clientX: 290 }] });
  onCanvas("pointermove", coalesced("mouse"));
  assert.equal(Input.debugState().touchSteer, 0, "a mouse on a touch laptop does not drag the finger's wheel");
  onCanvas("pointermove", coalesced("pen"));
  assert.equal(Input.debugState().touchSteer, 0, "nor does a pen");
  onCanvas("pointermove", coalesced("touch"));
  assert.ok(Input.debugState().touchSteer > 0, "the finger's own coalesced samples still land");
});

test("the coalesced path (Chromium, and Safari since 18.2) takes the FRESHEST touch sample and only for one finger (audit W26 row 10)", () => {
  const { Input, onCanvas } = boot();
  Input.setSteerMode("touch");
  Input.setDragSmoothing(0);
  onCanvas("touchstart", { changedTouches: [{ identifier: 8, clientX: 150 }] });
  const touchMove = (xs, extra) => onCanvas("pointermove", Object.assign({ pointerType: "touch", isPrimary: true,
    getCoalescedEvents: () => xs.map((clientX) => ({ clientX, pointerType: "touch" })) }, extra));
  touchMove([300, 200, 170]);
  const fresh = Input.debugState().touchSteer;
  assert.ok(fresh > 0, "a right drag steers right: " + fresh);
  touchMove([150, 400, 170]);
  assert.equal(Input.debugState().touchSteer, fresh, "the LAST sample is the finger, not the widest one");
  touchMove([400]);
  assert.equal(Input.debugState().touchSteer, fresh, "a single sample is the event the touch path already has");
  touchMove(null, { getCoalescedEvents: () => { throw new Error("detached"); } });
  touchMove([400, 400], { isPrimary: false });
  assert.equal(Input.debugState().touchSteer, fresh, "a throwing list and a non-primary pointer change nothing");
  onCanvas("touchstart", { changedTouches: [{ identifier: 9, clientX: 600 }] });
  const two = Input.debugState().touchSteer;
  touchMove([150, 160]);
  assert.equal(Input.debugState().touchSteer, two, "two fingers down: the coalesced path steps aside for the touch path");
});

test("re-entering TILT zeroes on a fresh reading, not the lean the player left tilt with", () => {
  const { Input, fire, clock } = boot();
  const lean = (deg) => { clock.t += 16; fire("deviceorientation", { beta: 0, gamma: deg }); };
  Input.setSteerMode("tilt");
  return Input.requestGyro().then((ok) => {
    assert.equal(ok, true);
    lean(0); Input.calibrate();
    lean(25);                                   // last reading before leaving tilt: a 25° lean
    Input.setSteerMode("buttons");              // detaches the sensor
    Input.setSteerMode("tilt");
    return Input.requestGyro();
  }).then(() => {
    Input.calibrate();                          // game.js enableTilt: before any new reading
    lean(0);                                    // the player now holds it level
    const st = Input.debugState();
    let worst = 0;
    for (let i = 0; i < 60; i++) { lean(0); worst = Math.max(worst, Math.abs(Input.steer())); }
    assert.ok(worst < 1e-9, "level is centre (a stale zero at 25° steered hard left): " + worst);
    assert.equal(st.steerMode, "tilt");
  });
});

test("Input.setSteerMode maps unknown values to BUTTONS (M40; matches game.js STEER_MODES)", () => {
  const { Input } = boot();
  Input.setSteerMode("tilt");
  assert.equal(Input.debugState().steerMode, "tilt");
  Input.setSteerMode("touch");
  assert.equal(Input.debugState().steerMode, "touch");
  for (const bad of ["foo", "", null, undefined, "Tilt", 0]) {
    Input.setSteerMode(bad);
    assert.equal(Input.debugState().steerMode, "buttons", "unknown → buttons, not tilt: " + String(bad));
  }
  Input.setSteerMode("buttons");
  assert.equal(Input.debugState().steerMode, "buttons");
});

test("one non-finite orientation reading does not poison the TILT filter for the session", () => {
  const { Input, fire, clock } = boot();
  const lean = (beta, gamma) => { clock.t += 16; fire("deviceorientation", { beta, gamma }); };
  Input.setSteerMode("tilt");
  return Input.requestGyro().then(() => {
    lean(0, 0); Input.calibrate();
    lean(0, Infinity);                          // a broken sensor / WebView: cos(Infinity) is NaN
    let s = 0;
    for (let i = 0; i < 120; i++) { lean(0, 20); s = Input.steer(0.016); }
    assert.ok(Number.isFinite(s), "steer stayed NaN after the bad reading: " + s);
    assert.ok(Math.abs(s) > 0.05, "a real 20° lean must steer again: " + s);
  });
});

test("alternate held bindings release independently, including after focus changes", () => {
  for (const [action, codes, state] of [
    ["throttle", ["KeyW", "ArrowUp"], "throttle"],
    ["brake", ["KeyS", "ArrowDown"], "brake"],
    ["left", ["KeyA", "ArrowLeft"], "left"],
    ["right", ["KeyD", "ArrowRight"], "right"],
    ["lookBack", ["KeyB", "KeyN"], "lookBack"],
  ]) for (const reverse of [false, true]) {
    const { Input, key, sb } = boot();
    Input.setKeyBinding(action, 0, codes[0]); Input.setKeyBinding(action, 1, codes[1]);
    const held = () => state === "lookBack" ? Input.lookingBack() : Input.debugState().key[state];
    key(codes[0], true); key(codes[1], true);
    sb.document.activeElement = { tagName: "BUTTON" };
    key(codes[reverse ? 0 : 1], false);
    assert.equal(held(), true, action + " retains its other binding");
    key(codes[reverse ? 1 : 0], false); assert.equal(held(), false);
  }
});

test("held-code state is cleared by reset, modifier teardown and rebind", () => {
  // Alt+Tab and Command take the key-up with them, so either side's modifier lets go of everything (#14935 C7).
  const modifiers = ["MetaLeft", "MetaRight", "AltLeft", "AltRight"].map(code => [code, h => h.key(code, true)]);
  for (const [what, clear] of [["reset", h => h.Input.reset()], ...modifiers, ["rebind", h => h.Input.setKeyBinding("throttle", 0, "KeyN")]]) {
    const h = boot(); h.key("KeyW", true);
    assert.equal(h.Input.throttle(), true, what + ": precondition, the key drives");
    clear(h);
    assert.equal(h.Input.throttle(), false, what + " lets go at once");
    h.key("ArrowUp", true); h.key("ArrowUp", false);
    assert.equal(h.Input.throttle(), false, what + " forgets the held code");
  }
});

test("d-pad advances once per physics step, independent of display polling", () => {
  const run = (stepsPerFrame) => {
    const { Input: I, pad, clock } = padRig();
    I.setAdaptiveButtons(0); I.setSteerExpo(1); I.reset();
    pad.buttons[15] = { pressed: true, value: 1 };
    const samples = [];
    for (let step = 0; step < 15; step++) {
      if (step % stepsPerFrame === 0) { clock.t += STEP * stepsPerFrame; I.poll(); }
      samples.push(I.steer(1 / 60));
    }
    return samples;
  };
  const one = run(1), three = run(3);
  assert.deepEqual(three, one, 'catch-up substeps follow the same steering timeline');
  assert.ok(Math.abs(one[0] - 4 / 60) < 1e-9);
  assert.ok(Math.abs(one[14] - 1) < 1e-9);
});

test("a captured d-pad cannot regain steering during a physics substep", () => {
  for (const capture of ['padCapture', 'beginAxisCapture']) {
    const { Input: I, pad } = padRig();
    pad.buttons[15] = { pressed: true, value: 1 }; I.poll();
    assert.ok(I.steer(1 / 60) > 0);
    I[capture](() => {}); I.poll();
    assert.equal(I.steer(1 / 60), 0, capture + ' owns driving throughout the step');
  }
});

/* W26d: a connected pad polled notePadUse's `new Set` and padAxesAreDefault's
 * Object.keys every frame, and a centred d-pad / idle keyboard ran digitalStep's
 * two Math.pow for a result that is already 0. The ramp while a key or d-pad
 * is actually held is unchanged. */
function restingPad(h) {
  const pad = {
    id: "Xbox Wireless Controller", index: 0, mapping: "standard", connected: true, timestamp: 1,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  };
  h.sb.navigator.getGamepads = () => [pad];
  h.fire("gamepadconnected", { gamepad: pad });
  return pad;
}

test("a resting pad poll allocates no Set or Object.keys and skips the d-pad exponent", () => {
  const count = { on: false, setN: 0, keyN: 0, powN: 0 };
  const h = boot(count);
  h.Input.setSteerMode("touch");
  const pad = restingPad(h);
  h.clock.t += 16; h.Input.poll(); // caches PAD_AXIS_DEF keys once
  count.on = true; count.setN = count.keyN = count.powN = 0;
  for (let i = 0; i < 60; i++) { h.clock.t += 16; h.Input.poll(); }
  assert.equal(count.setN, 0, "notePadUse built a Set on a poll");
  assert.equal(count.keyN, 0, "padAxesAreDefault built an Object.keys array on a poll");
  assert.equal(count.powN, 0, "a centred d-pad still ran the steering exponent");
  count.on = false;
  pad.axes[0] = 1; h.clock.t += 16; h.Input.poll();
  assert.equal(h.Input.steer(1 / 60), 1, "a full stick is still full lock");
  pad.axes[0] = 0; pad.buttons[15] = { pressed: true, value: 1 };
  h.clock.t += 16; h.Input.poll();
  h.clock.t += 16; h.Input.poll();
  assert.ok(h.Input.steer(1 / 60) > 0, "a held d-pad right still ramps");
});

test("idle keyboard steer skips the exponent and a held arrow still builds lock", () => {
  const count = { on: false, setN: 0, keyN: 0, powN: 0 };
  const { Input, key, clock } = boot(count);
  Input.setSteerMode("touch");
  Input.reset();
  count.on = true; count.powN = 0;
  for (let i = 0; i < 30; i++) { clock.t += 16; Input.steer(1 / 60); }
  assert.equal(Input.steer(1 / 60), 0);
  assert.equal(count.powN, 0, "idle keyboardSteer still ran Math.pow");
  count.on = false;
  key("ArrowRight", true);
  const a = Input.steer(1 / 60);
  const b = Input.steer(1 / 60);
  assert.ok(a > 0 && b > a, `held arrow must keep ramping, got ${a} then ${b}`);
});

/** Drives the on-screen arrows through a press / roll-over / release script and returns every steer value. */
function buttonScript(h, mix) {
  const { Input, clock, left, right } = h;
  Input.reset(); Input.setSteerMode("buttons"); Input.setAdaptiveButtons(mix); Input.setSpeedStd(40);
  clock.t = 1000;
  const out = [];
  const run = (n, ms) => { for (let i = 0; i < n; i++) { clock.t += ms; out.push(Input.steer(1 / 60)); } };
  run(30, 16);                                          // resting
  left().fire("pointerdown", { pointerId: 1 }); run(12, 16);
  right().fire("pointerdown", { pointerId: 2 }); run(9, 8);   // roll-over, two substeps a frame
  left().fire("pointerup", { pointerId: 1 }); run(7, 16);
  right().fire("pointerup", { pointerId: 2 }); run(40, 16);   // unwind to centre, then rest
  run(25, 0);                                           // resting substeps with the clock still
  left().fire("pointerdown", { pointerId: 3 }); run(5, 16);   // a fresh press after rest is one frame, not a jump
  left().fire("pointerup", { pointerId: 3 }); run(30, 16);
  return out;
}

test("resting on-screen arrows skip the exponent; a press/release script steers exactly as before", () => {
  const count = { on: false, powN: 0 };
  const h = bootButtons({ count });
  h.Input.reset(); h.Input.setSteerMode("buttons"); h.Input.setAdaptiveButtons(0.5); h.Input.setSpeedStd(40);
  count.on = true;
  for (let i = 0; i < 600; i++) { h.clock.t += 1000 / 120; h.Input.steer(1 / 120); }
  count.on = false;
  assert.equal(count.powN, 0, "600 resting buttonSteering substeps ran Math.pow");
  for (const mix of [0, 0.5, 1]) {
    const seq = buttonScript(bootButtons(), mix);
    assert.equal(seq.length, 158);
    assert.equal(seq.slice(0, 30).every((v) => Object.is(v, 0)), true, "rest is exactly +0");
    const peak = Math.min(...seq.slice(30, 42));
    assert.ok(peak < -0.2, `the LEFT press builds lock (mix ${mix}: ${peak})`);
    assert.equal(seq.slice(-10).every((v) => Object.is(v, 0)), true, "back to exactly +0 at rest");
    const again = buttonScript(bootButtons(), mix);
    assert.deepEqual(again, seq, "deterministic across boots");
  }
});

test("a flat {start:100,end:100} arrow is untuned: ADAPTIVE BUTTONS shapes it like the shipped arrow (#14140 H2)", () => {
  for (const mix of [4 / 9, 1]) {
    const shipped = buttonScript(bootButtons(), mix);
    const h = bootButtons();
    for (const id of ["left", "right"]) h.model.setButtonProfile(id, { start: 100, end: 100 });
    assert.deepEqual(buttonScript(h, mix), shipped, `mix ${mix}: the no-op pair must not bypass adaptive scaling`);
  }
});

test("dropping a pad still forgets its use record when the live set is reused", () => {
  const h = boot();
  h.Input.setSteerMode("touch");
  const mk = (index, ts) => ({
    id: "Pad" + index, index, mapping: "standard", connected: true, timestamp: ts,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
  });
  const a = mk(0, 50), b = mk(1, 1);
  let list = [a, b];
  h.sb.navigator.getGamepads = () => list;
  h.fire("gamepadconnected", { gamepad: a });
  h.clock.t += 16; h.Input.poll();
  b.axes[0] = 1; h.clock.t += 16; h.Input.poll();
  assert.ok(h.Input.steer(1 / 60) > 0.9, "the pad that moved is the one that drives");
  list = [a];
  h.clock.t += 16; h.Input.poll();
  assert.ok(Math.abs(h.Input.steer(1 / 60)) < 0.05, "an unplugged pad must not keep the wheel");
  b.timestamp = 1; a.timestamp = 100; a.axes[0] = 0; b.axes[0] = 1;
  list = [a, b];
  h.clock.t += 16; h.Input.poll();
  assert.ok(Math.abs(h.Input.steer(1 / 60)) < 0.05, "the unplugged pad's use record must not survive");
});

test("an on-screen arrow uses its slide endpoint even with global Adaptive Buttons off", () => {
  const { Input, left, right, model } = bootButtons();
  right().getBoundingClientRect = () => ({ left: 180, top: 0, width: 100, height: 100 });
  Input.setAdaptiveButtons(0);
  Input.setSteerExpo(1);
  model.setButtonProfile("left", { end: 30 });
  const arrow = left();
  arrow.fire("pointerdown", { clientX: 0 });
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1);
  arrow.fire("pointermove", { clientX: 90 });
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.ok(Math.abs(Input.steer(1 / 60) + 0.3) < 1e-10);
  arrow.fire("pointerup", { clientX: 90 });
  for (let i = 0; i < 20; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), 0);
});

test("an absolute arrow sends its curve and endpoints to steering and the HUD meter", () => {
  const { Input, left, right, model } = bootButtons();
  right().getBoundingClientRect = () => ({ left: 200, top: 0, width: 100, height: 100 });
  Input.setAdaptiveButtons(0);
  Input.setSteerExpo(1);
  const arrow = left();
  arrow.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  arrow.style.setProperty = (key, value) => { arrow.style[key] = value; };
  arrow.style.removeProperty = key => { delete arrow.style[key]; };
  model.setButtonProfile("left", { sliderEdge: "right", sliderStart: 17, sliderEnd: 83, sliderCurve: "fine" });
  for (const [type, clientX, expected] of [["pointerdown", 0, 0.17], ["pointermove", 50, 0.335], ["pointermove", 100, 0.83]]) {
    arrow.fire(type, { clientX });
    for (let i = 0; i < 30; i++) Input.steer(1 / 60);
    assert.ok(Math.abs(Input.steer(1 / 60) + expected) < 1e-10);
    assert.ok(Math.abs(Number(arrow.style["--touch-level"]) - expected) < 1e-10);
  }
  arrow.fire("pointerup", { clientX: 100 });
  for (let i = 0; i < 30; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), 0);
  assert.equal(arrow.style["--touch-level"], undefined);
  model.setButtonProfile("left", { sliderEdge: null, holdEnd: 30, buildMs: 0 });
  arrow.fire("pointerdown", { clientX: 0 });
  arrow.fire("pointermove", { clientX: 45 });
  for (let i = 0; i < 30; i++) Input.steer(1 / 60);
  assert.equal(Input.steer(1 / 60), -1, "an inactive hold target leaves global Adaptive Buttons in charge");
});

test("SLIDE PAD: one thumb steers across both arrows, straight ahead in the gap", () => {
  const { Input, left, right, model } = bootButtons();
  Input.setAdaptiveButtons(4 / 9);
  Input.setSteerExpo(1);
  left().getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  right().getBoundingClientRect = () => ({ left: 120, top: 0, width: 100, height: 100 });
  for (const id of ["left", "right"]) model.setButtonProfile(id, { sliderEdge: id });
  for (const [type, clientX, expected] of [["pointerdown", 0, -1], ["pointermove", 75, -0.25], ["pointermove", 110, 0],
    ["pointermove", 135, 0.15], ["pointermove", 220, 1], ["pointermove", 110, 0], ["pointermove", 90, -0.1], ["pointerup", 90, 0]]) {
    left().fire(type, { clientX });
    for (let i = 0; i < 200; i++) Input.steer(1 / 60);
    assert.ok(Math.abs(Input.steer(1 / 60) - expected) < 1e-9, `${type} at ${clientX}: ${Input.steer(1 / 60)}`);
  }
});

/* #9275 m2 (from #7151 Part A #7138): the One-Euro step and the two digital
 * return paths.
 *
 * (a) Input.oneEuroStep is the pure filter step that the tilt filter (oneEuro)
 *     and the canvas drag filter (dragFilter) both run. A recorded simTilt trace
 *     and a recorded smoothed-drag trace pin the outputs bit for bit: the goldens
 *     below were captured on deploy tip 912d964f, before the step was extracted.
 * (b) Releasing a canvas touch and releasing a digital arrow return to centre on
 *     DIFFERENT paths, recorded here rather than unified (orchestrator decision D,
 *     2026-12-08 06:01Z): the touch release is a raw moveToward at KEY_RAMP_OUT
 *     that ignores setKeyRampOut and the steer expo; digitalStep unwinds in shaped
 *     space at digitalRampOut ?? KEY_RAMP_OUT. Folding one into the other is a
 *     behaviour change and Bryce's call.
 *
 * Re-record a golden (only on a tip where the trace is known good):
 *   APEX_RECORD=1 node --test tests/unit/digital-steer.test.mjs
 */
const RECORD = process.env.APEX_RECORD === "1";

// The real js/input/input.js in a VM with a hand-stepped clock. The canvas and the
// window capture their listeners so a test can fire touches and keys at them.
function bootTouch() {
  const listeners = {};
  const clock = { t: 0 };
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    innerWidth: 1000, innerHeight: 500,
    performance: { now: () => clock.t }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/controller-profiles.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  const canvasL = {};
  const canvas = Object.assign(el(), { addEventListener: (t, f) => { (canvasL[t] ||= []).push(f); } });
  Input.init(canvas);
  const onCanvas = (t, e) => (canvasL[t] || []).forEach((f) => f(Object.assign({ preventDefault() {} }, e)));
  const key = (k, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: k, code: k, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  return { Input, onCanvas, key, clock };
}

const DT60 = 1 / 60;

// A wrist roll with a pause, a flick, a reversal and an uneven clock: every
// branch of the filter's adaptive cutoff sees both slow and fast motion.
const TILT_TRACE = [
  [0, DT60], [1.5, DT60], [3, DT60], [6, DT60], [10, DT60], [14, 0.02], [16, 0.012], [16.4, DT60],
  [16.4, DT60], [16.5, DT60], [12, DT60], [4, 0.025], [-5, DT60], [-14, DT60], [-22, 0.01], [-24, DT60],
  [-24.2, DT60], [-23.9, DT60], [-10, 0.03], [0, DT60], [2, DT60], [1.8, DT60], [1.9, 0], [0.5, DT60],
];

function tiltTrace() {
  const { Input } = bootTouch();
  Input.reset();
  Input.simTiltReset();
  return TILT_TRACE.map(([deg, dt]) => Input.simTilt(deg, dt));
}

// A thumb that drags right, wobbles, flicks left and lifts, with the drag
// smoothing ON so dragFilter runs (level 0 bypasses it).
const DRAG_TRACE = [200, 230, 260, 300, 304, 299, 303, 320, 380, 360, 250, 140, 100, 96, 101, 98];

function dragTrace() {
  const { Input, onCanvas } = bootTouch();
  Input.reset();
  Input.setSteerMode("touch");
  Input.setAnalogSpeedMix(0);
  Input.setDragSmoothing(3);
  onCanvas("touchstart", { changedTouches: [{ identifier: 1, clientX: DRAG_TRACE[0], clientY: 40 }] });
  const out = [Input.steer(DT60)];
  for (const x of DRAG_TRACE.slice(1)) {
    onCanvas("touchmove", { changedTouches: [{ identifier: 1, clientX: x, clientY: 40 }] });
    out.push(Input.steer(DT60));
  }
  return out;
}

// Captured on 912d964f (before the extraction) with APEX_RECORD=1.
const TILT_GOLDEN = [0,0,0,0.013742467687583602,0.11954566555904739,0.2580048408195072,0.33479642553745376,0.3839593358950341,
  0.40259243424980823,0.41155468538674456,0.3465296444940256,0.2456117399791188,0.03227840664578546,-0.10105492668754787,
  -0.18105492668754786,-0.31438826002088116,-0.44772159335421446,-0.5810549266875478,-0.34523064775045476,-0.2294774529482016,
  -0.09013913069613161,0,0,0];
const DRAG_GOLDEN = [0,0.0512864357501843,0.15673562011121075,0.3329309558762398,0.47521305225297666,0.5657866457191998,
  0.6401891084103564,0.7359111081165176,0.8159756345093551,0.8717219589871377,0.7314372402912734,0.44630874894985656,
  0.10091139692315337,-0.17986084734477725,-0.369905377910149,-0.5104879403887326];

function pin(name, got, golden) {
  if (RECORD) { console.log(`${name} = ${JSON.stringify(got)}`); return; }
  assert.equal(got.length, golden.length, `${name}: trace length`);
  got.forEach((v, i) => assert.ok(Object.is(v, golden[i]), `${name}[${i}]: ${v} !== recorded ${golden[i]}`));
}

test("simTilt: the recorded tilt trace is bit-identical", () => {
  pin("TILT_GOLDEN", tiltTrace(), TILT_GOLDEN);
});

test("drag smoothing: the recorded drag trace is bit-identical", () => {
  pin("DRAG_GOLDEN", dragTrace(), DRAG_GOLDEN);
});

test("Input.oneEuroStep: the textbook One-Euro step, written into the caller's out object", { skip: RECORD && "APEX_RECORD=1 re-records the goldens only" }, () => {
  const { Input } = bootTouch();
  const alpha = (fc, dt) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1); };
  const out = { x: 0, d: 0 };
  let prev = 2, dPrev = 0.5;
  for (const [x, dt, minCutoff] of [[3, DT60, 1.2], [8, 0.02, 1.2], [-4, 0.01, 3], [-4, DT60, 0.5]]) {
    const dx = (x - prev) / dt;
    const d = dPrev + alpha(1.0, dt) * (dx - dPrev);
    const want = prev + alpha(minCutoff + 0.10 * Math.abs(d), dt) * (x - prev);
    const ret = Input.oneEuroStep(prev, dPrev, x, dt, minCutoff, out);
    assert.equal(ret, out, "returns the out object it was given (no per-sample allocation)");
    assert.ok(Object.is(out.x, want), `x: ${out.x} vs ${want}`);
    assert.ok(Object.is(out.d, d), `d: ${out.d} vs ${d}`);
    prev = out.x; dPrev = out.d;
  }
});

// Full right lock by touch, then lift: the steer series after the lift.
function touchRelease({ rampOut, expo }) {
  const { Input, onCanvas } = bootTouch();
  Input.reset();
  Input.setSteerMode("touch");
  Input.setAnalogSpeedMix(0);
  Input.setDragSmoothing(0);
  Input.setSteerExpo(expo);
  Input.setKeyRampOut(rampOut);
  onCanvas("touchstart", { changedTouches: [{ identifier: 1, clientX: 200, clientY: 40 }] });
  onCanvas("touchmove", { changedTouches: [{ identifier: 1, clientX: 700, clientY: 40 }] });
  const held = Input.steer(DT60);
  onCanvas("touchend", { changedTouches: [{ identifier: 1, clientX: 700, clientY: 40 }] });
  const out = [];
  for (let i = 0; i < 12; i++) out.push(Input.steer(DT60));
  return { held, out };
}

// Full right lock by arrow key, then release: the steer series after the release.
function keyRelease({ rampOut, expo }) {
  const { Input, key } = bootTouch();
  Input.reset();
  Input.setSteerMode("touch");
  Input.setAdaptiveButtons(0);
  Input.setSteerExpo(expo);
  Input.setKeyRampOut(rampOut);
  key("ArrowRight", true);
  for (let i = 0; i < 600 && Input.steer(DT60) < 1; i++);
  const held = Input.steer(DT60);
  key("ArrowRight", false);
  const out = [];
  for (let i = 0; i < 12; i++) out.push(Input.steer(DT60));
  return { held, out };
}

test("touch release: a raw linear return at KEY_RAMP_OUT that ignores setKeyRampOut and expo", { skip: RECORD && "APEX_RECORD=1 re-records the goldens only" }, () => {
  const base = touchRelease({ rampOut: null, expo: 1 });
  assert.equal(base.held, 1, "precondition: the drag reached full right lock");
  const rate = Input0().debugState().rateOut;   // KEY_RAMP_OUT while digitalRampOut is null
  base.out.forEach((v, i) => assert.ok(Math.abs(v - Math.max(0, 1 - rate * DT60 * (i + 1))) < 1e-12,
    `step ${i}: ${v} is not the raw linear ramp at ${rate}/s`));
  for (const rampOut of [2.5, 14]) for (const expo of [1, 2]) {
    const r = touchRelease({ rampOut, expo });
    assert.deepEqual(r.out, base.out, `touch release moved with setKeyRampOut(${rampOut}) / expo ${expo}`);
  }
});

test("digitalStep release: follows setKeyRampOut and unwinds in shaped space", { skip: RECORD && "APEX_RECORD=1 re-records the goldens only" }, () => {
  const slow = keyRelease({ rampOut: 2.5, expo: 1 });
  const fast = keyRelease({ rampOut: 14, expo: 1 });
  assert.equal(slow.held, 1, "precondition: the arrow reached full right lock");
  slow.out.forEach((v, i) => assert.ok(Math.abs(v - Math.max(0, 1 - 2.5 * DT60 * (i + 1))) < 1e-12, `slow step ${i}: ${v}`));
  fast.out.forEach((v, i) => assert.ok(Math.abs(v - Math.max(0, 1 - 14 * DT60 * (i + 1))) < 1e-12, `fast step ${i}: ${v}`));
  // With expo the unwind is linear in shaped space, so the raw value is not.
  const shaped = keyRelease({ rampOut: 2.5, expo: 2 });
  const linear = keyRelease({ rampOut: 2.5, expo: 1 });
  assert.notDeepEqual(shaped.out, linear.out, "expo must reshape the digital release");
  shaped.out.forEach((v, i) => assert.ok(Math.abs(Math.pow(v, 2) - Math.max(0, 1 - 2.5 * DT60 * (i + 1))) < 1e-9,
    `expo step ${i}: shaped ${Math.pow(v, 2)}`));
});

function Input0() { const { Input } = bootTouch(); Input.reset(); return Input; }

test("touch steering triangles request text presentation even without a symbol font", () => {
  const html = read("index.html");
  for (const [side, triangle] of [["left", 9664], ["right", 9654]]) {
    const button = html.match(new RegExp(`<button\\b[^>]*id="btn-steer-${side}"[^>]*>([^<]*)</button>`));
    assert.ok(button, `missing ${side} steering button`);
    const glyph = button[1].replace(/&#(x[\da-f]+|\d+);/gi, (_, code) =>
      String.fromCodePoint(/^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code)));
    assert.equal(glyph, String.fromCodePoint(triangle, 0xfe0e), side);
  }
});
