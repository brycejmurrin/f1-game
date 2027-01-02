// pad-haptics.test.mjs — Input.rumble(intensity, ms, channel) trigger-rumble.
//
// Chrome/Edge 126+ advertise "trigger-rumble" on vibrationActuator.effects.
// Lock-up → leftTrigger, wheelspin → rightTrigger; unsupported pads and
// TRIGGER HAPTICS off fall back to dual-rumble. A rejected playEffect must
// never escape (index.html paints unhandledrejection as a full-screen overlay).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

function boot(byId = null) {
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
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, String, RegExp,
    Promise,
    performance: { now: () => clock.t },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: byId || el, querySelector: el, querySelectorAll: () => [],
      hidden: false, visibilityState: "visible",
      activeElement: null,
      dispatchEvent: () => true,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
    UiLayers: { navOpen: () => false, anyOpen: () => false, top: () => null },
  };
  sb.Event = class { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } };
  sb.KeyboardEvent = class extends sb.Event {};
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  const fire = (t, e) => (listeners[t] || []).forEach((f) => f(e || {}));
  return { Input, sb, fire, clock };
}

function attachPad(sb, fire, { effects = ["dual-rumble", "trigger-rumble"], reject = false, result = null } = {}) {
  const calls = [];
  const playEffect = (type, params) => {
    calls.push({ type, params });
    if (typeof result === "function") return result(type, params);
    if (reject) return Promise.reject(new Error("InvalidStateError"));
    return Promise.resolve("complete");
  };
  const pad = {
    connected: true, mapping: "standard", id: "Xbox Wireless Controller",
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { effects: effects.slice(), playEffect },
  };
  sb.navigator.getGamepads = () => [pad];
  fire("gamepadconnected", { gamepad: pad });
  return { pad, calls };
}

test("lock-up channel plays trigger-rumble on the left trigger only", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1);
  Input.setTriggerHaptics(true);
  Input.poll();
  Input.rumble(0.8, 90, "brake");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "trigger-rumble");
  assert.ok(calls[0].params.leftTrigger > 0, "leftTrigger must fire for brake lock");
  assert.equal(calls[0].params.rightTrigger, 0);
  assert.equal(calls[0].params.duration, 90);
});

test("throttle channel (wheelspin) plays trigger-rumble on the right trigger only", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.6, 110, "throttle");
  assert.equal(calls[0].type, "trigger-rumble");
  assert.equal(calls[0].params.leftTrigger, 0);
  assert.ok(calls[0].params.rightTrigger > 0);
});

test("handles / omitted channel stays on dual-rumble even when trigger-rumble exists", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.25, 90, "handles");
  Input.poll();                      // next frame: the mixer plays one effect per frame
  Input.rumble(0.4, 120);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].type, "dual-rumble");
  assert.equal(calls[1].type, "dual-rumble");
  assert.ok(calls[0].params.strongMagnitude > 0);
});

test("a pad without trigger-rumble falls back to dual-rumble for brake", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire, { effects: ["dual-rumble"] });
  Input.setHaptics(1);
  Input.poll();
  assert.equal(Input.triggerRumbleSupported(), false);
  Input.rumble(0.8, 90, "brake");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "dual-rumble");
});

test("TRIGGER HAPTICS off forces dual-rumble for brake/throttle", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1);
  Input.setTriggerHaptics(false);
  Input.poll();
  Input.rumble(0.8, 90, "brake");
  Input.poll();
  Input.rumble(0.6, 110, "throttle");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].type, "dual-rumble");
  assert.equal(calls[1].type, "dual-rumble");
});

test("haptics scale 0 plays nothing", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(0);
  Input.poll();
  Input.rumble(1, 100, "brake");
  Input.rumble(1, 100, "handles");
  assert.equal(calls.length, 0);
});

test("a rejected playEffect promise is swallowed", async () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire, { reject: true });
  Input.setHaptics(1);
  Input.poll();
  let unhandled = 0;
  const onRej = () => { unhandled++; };
  // Node's unhandledRejection is process-level; also cover a thrown sync path.
  process.on("unhandledRejection", onRej);
  try {
    assert.doesNotThrow(() => Input.rumble(0.5, 80, "brake"));
    assert.equal(calls.length, 1);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unhandled, 0, "rejection must be .catch()'d inside rumble()");
  } finally {
    process.off("unhandledRejection", onRej);
  }
});

test("visibility-hidden rejection does not throw", async () => {
  const { Input, sb, fire } = boot();
  sb.document.visibilityState = "hidden";
  sb.document.hidden = true;
  const { calls } = attachPad(sb, fire, { reject: true });
  Input.setHaptics(1);
  Input.poll();
  assert.doesNotThrow(() => Input.rumble(0.5, 80, "handles"));
  assert.equal(calls.length, 1);
  await new Promise((r) => setTimeout(r, 20));
});

/* THE MIXER (2026-10-04). One actuator plays one effect, and a new playEffect
 * PREEMPTS the running one, so a lock-up trigger pulse and a kerb grip rumble
 * fired on overlapping cadences used to cut each other short. Every channel
 * now rides ONE effect per frame, carrying all four motors.
 * https://developer.mozilla.org/en-US/docs/Web/API/GamepadHapticActuator/playEffect */
const tick = () => new Promise((r) => setImmediate(r));

test("mixer: a lock-up and a kerb in one frame play together — one effect, both motors", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1); Input.setTriggerHaptics(true);
  Input.poll();
  Input.rumble(0.8, 90, "brake");          // plays at once: no added latency
  Input.rumble(0.25, 90, "handles");       // same frame: queued into the mix
  Input.rumble(0.4, 60, "handles");
  assert.equal(calls.length, 1, "at most one playEffect per frame");
  Input.poll();                            // next frame flushes the sum
  assert.equal(calls.length, 2);
  const mix = calls[1];
  assert.equal(mix.type, "trigger-rumble");
  assert.ok(mix.params.leftTrigger > 0.79, "the lock-up survives the kerb");
  assert.ok(Math.abs(mix.params.strongMagnitude - 0.4) < 1e-9, "the strongest grip pulse wins its motor");
  assert.ok(mix.params.weakMagnitude > 0, "the kerb survives the lock-up");
  Input.poll();
  assert.equal(calls.length, 2, "nothing changed: nothing re-played");
});

test("mixer: when the shorter pulse ends the longer one is re-played alone", () => {
  const { Input, sb, fire, clock } = boot();
  const { calls } = attachPad(sb, fire);
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.3, 200, "handles");
  Input.rumble(0.9, 50, "brake");
  Input.poll();
  assert.equal(calls.at(-1).params.duration, 200, "the mix lasts as long as its longest pulse");
  clock.t = 60; Input.poll();
  const last = calls.at(-1);
  assert.equal(last.type, "dual-rumble", "the trigger pulse ended, so did the trigger motor");
  assert.equal(last.params.duration, 140);
  assert.ok(Math.abs(last.params.strongMagnitude - 0.3) < 1e-9);
});

test("mixer: preempted by its own newer effect is the design; preempted by anything else re-plays", async () => {
  const { Input, sb, fire } = boot();
  const answers = ["preempted"];          // per call, then "complete"
  const { calls } = attachPad(sb, fire, { result: () => Promise.resolve(answers.shift() || "complete") });
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.5, 300, "handles");       // preempted by someone else
  await tick();
  Input.poll();
  assert.equal(calls.length, 2, "a foreign preemption with a pulse still live re-plays it next frame");
  await tick(); Input.poll();
  assert.equal(calls.length, 2, "a completed effect is not re-played");

  answers.push("preempted");               // ours, preempted by our own next frame's mix
  Input.rumble(0.6, 300, "brake");
  Input.poll();
  Input.rumble(0.2, 300, "handles");
  const n = calls.length;
  await tick(); Input.poll();
  assert.equal(calls.length, n, "preempted by our own newer effect: nothing to re-play");
});

test("mixer: NotSupportedError on trigger-rumble folds the triggers into the grips from then on", async () => {
  const { Input, sb, fire } = boot();
  const err = Object.assign(new Error("nope"), { name: "NotSupportedError" });
  const { calls } = attachPad(sb, fire, { result: (type) => type === "trigger-rumble" ? Promise.reject(err) : Promise.resolve("complete") });
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.7, 300, "brake");
  assert.equal(calls[0].type, "trigger-rumble");
  await tick();
  Input.poll();
  assert.equal(calls.at(-1).type, "dual-rumble", "re-played on the grips");
  assert.ok(calls.at(-1).params.strongMagnitude > 0.69);
});

test("Firefox legacy pulse(): a rejection is caught too", async () => {
  const { Input, sb, fire } = boot();
  const pulsed = [];
  const pad = { connected: true, mapping: "standard", id: "Gecko pad", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    hapticActuators: [{ pulse: (m, d) => { pulsed.push([m, d]); return Promise.reject(new Error("InvalidStateError")); } }] };
  sb.navigator.getGamepads = () => [pad];
  fire("gamepadconnected", { gamepad: pad });
  Input.setHaptics(1);
  Input.poll();
  let unhandled = 0;
  const onRej = () => { unhandled++; };
  process.on("unhandledRejection", onRej);
  try {
    Input.rumble(0.5, 80, "handles");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(pulsed.length, 1);
    assert.equal(unhandled, 0, "pulse()'s rejection must be caught inside the mixer");
  } finally { process.off("unhandledRejection", onRej); }
});

test("mixer: OFF stops the actuator and discards queued pulses without reviving them", async () => {
  const { Input, sb, fire, clock } = boot();
  let preempt;
  const { calls, pad } = attachPad(sb, fire, { result: () => new Promise((r) => { preempt = r; }) });
  let resets = 0;
  pad.vibrationActuator.reset = () => { resets++; return Promise.reject(new Error("already stopped")); };
  Input.poll(); Input.rumble(.8, 90, "brake"); Input.rumble(.4, 120, "handles");
  Input.setHaptics(0);
  assert.equal(resets, 1, "OFF also stops the effect already playing");
  preempt("preempted"); await tick();
  clock.t = 16; Input.poll(); Input.rumble(1, 100);
  assert.equal(calls.length, 1, "neither queued nor newly requested pulses play while OFF");
  Input.setHaptics(1); Input.poll();
  assert.equal(calls.length, 1, "turning back on cannot revive discarded pulses");
  Input.rumble(.5, 70); assert.equal(calls.length, 2);
});

test("mixer: strength and trigger changes remix live pulses without extending their duration", () => {
  const { Input, sb, fire, clock } = boot();
  const { calls } = attachPad(sb, fire);
  Input.poll(); Input.rumble(.8, 90, "brake"); Input.rumble(.4, 120, "handles");
  Input.setHaptics(.5); Input.setTriggerHaptics(false);
  clock.t = 16; Input.poll();
  assert.equal(calls[1].type, "dual-rumble");
  assert.equal(calls[1].params.strongMagnitude, .4);
  assert.equal(calls[1].params.duration, 104);
  Input.setTriggerHaptics(true); clock.t = 32; Input.poll();
  assert.equal(calls[2].type, "trigger-rumble");
  assert.equal(calls[2].params.leftTrigger, .52, "0.4 through the trigger feel floor (0.2 + 0.8 m)");
  assert.equal(calls[2].params.duration, 88);
  clock.t = 95; Input.poll();
  assert.equal(calls[3].type, "dual-rumble", "expired trigger pulse cannot be revived");
  assert.equal(calls[3].params.strongMagnitude, .2);
  assert.equal(calls[3].params.duration, 25);
  clock.t = 130; Input.poll(); assert.equal(calls.length, 4);
});

test("mixer: OFF sends a zero-duration stop on actuators without reset", () => {
  const { Input, sb, fire } = boot();
  const { calls } = attachPad(sb, fire);
  Input.poll(); Input.rumble(.8, 120);
  Input.setHaptics(0);
  assert.equal(calls.at(-1).params.duration, 0);
  assert.equal(calls.at(-1).params.strongMagnitude, 0);
  assert.equal(calls.at(-1).params.weakMagnitude, 0);
  Input.poll(); assert.equal(calls.length, 2);
});

test("hot-unplug stops the actuator instead of letting the last effect run out (hunt input-touch)", () => {
  const { Input, sb, fire } = boot();
  const { calls, pad } = attachPad(sb, fire);
  let resets = 0;
  pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.7, 400, "handles");
  assert.equal(calls.length, 1, "rumble started");
  // Pad gone: getGamepads empty + disconnect (Bluetooth drop). flush runs before
  // pollGamepad, so the stop lands on the following frame once padConnected is false.
  sb.navigator.getGamepads = () => [];
  fire("gamepaddisconnected", { gamepad: pad });
  Input.poll();   // pollGamepad clears padConnected
  Input.poll();   // flush sees !padConnected and stops the actuator
  assert.equal(resets, 1, "unplug stops the playing effect");
  const n = calls.length;
  Input.poll();
  assert.equal(calls.length, n, "no further playEffect after the pad is gone");
});

function attachPadPair(sb, fire, firstOptions) {
  const first = attachPad(sb, fire, firstOptions);
  const spare = attachPad(sb, fire);
  first.pad.index = 0;
  spare.pad.index = 1;
  sb.navigator.getGamepads = () => [first.pad, spare.pad];
  return { first, spare };
}

test("disconnecting the rumbling pad discards its queued effects while a spare remains", async () => {
  const { Input, sb, fire, clock } = boot();
  let rejectEffect;
  const { first, spare } = attachPadPair(sb, fire, {
    result: () => new Promise((_, reject) => { rejectEffect = reject; }),
  });
  let resets = 0;
  first.pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
  Input.poll();
  Input.rumble(.8, 400, "brake");
  Input.rumble(.7, 400, "handles");
  assert.equal(first.calls.length, 1, "only the active pad has started an effect");

  first.pad.connected = false;
  sb.navigator.getGamepads = () => [null, spare.pad];
  fire("gamepaddisconnected", { gamepad: first.pad });
  clock.t = 16;
  Input.poll();
  assert.equal(spare.calls.length, 0, "the spare must not inherit the former pad's pulses");
  assert.equal(resets, 1, "stop the former pad's actuator even while a spare is connected");

  Input.rumble(.5, 70);
  assert.equal(spare.calls.length, 1, "a new pulse reaches the replacement pad");
  assert.equal(spare.calls[0].type, "dual-rumble");
  assert.equal(spare.calls[0].params.duration, 70);

  rejectEffect(Object.assign(new Error("no trigger"), { name: "NotSupportedError" }));
  await tick();
  clock.t = 32;
  Input.poll();
  assert.equal(spare.calls.length, 1, "a late rejection from the old pad cannot re-emit the spare's effect");
});

test("disconnecting an idle spare preserves the active pad's live rumble", () => {
  const { Input, sb, fire, clock } = boot();
  const { first, spare } = attachPadPair(sb, fire);
  let resets = 0;
  first.pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
  Input.poll();
  Input.rumble(.7, 400, "handles");
  Input.rumble(.8, 400, "brake");

  spare.pad.connected = false;
  sb.navigator.getGamepads = () => [first.pad, null];
  fire("gamepaddisconnected", { gamepad: spare.pad });
  clock.t = 16;
  Input.poll();
  assert.equal(resets, 0, "the remaining pad must not be stopped");
  assert.equal(first.calls.length, 2, "the remaining pad receives its queued mix");
  assert.equal(first.calls[1].type, "trigger-rumble");
  assert.equal(first.calls[1].params.duration, 384);
});

test("a replacement snapshot cannot play the previous pad's mix before the disconnect event", () => {
  const { Input, sb, fire, clock } = boot();
  const { first, spare } = attachPadPair(sb, fire);
  let resets = 0;
  first.pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
  Input.poll();
  Input.rumble(.8, 400, "brake");
  Input.rumble(.7, 400, "handles");

  first.pad.connected = false;
  sb.navigator.getGamepads = () => [null, spare.pad];
  clock.t = 16;
  Input.poll();
  fire("gamepaddisconnected", { gamepad: first.pad });
  assert.equal(spare.calls.length, 0, "the spare never receives the old mix");
  assert.equal(resets, 1);

  Input.rumble(.5, 70, "handles");
  assert.equal(spare.calls.length, 1);
  assert.equal(spare.calls[0].params.strongMagnitude, .5);
});

test("a pad that disconnects before its first queued pulse is emitted cannot pass it on", () => {
  const { Input, sb, fire, clock } = boot();
  const { first, spare } = attachPadPair(sb, fire);
  const third = attachPad(sb, fire);
  third.pad.index = 2;
  sb.navigator.getGamepads = () => [first.pad, spare.pad, third.pad];
  Input.poll();
  Input.rumble(.8, 400);

  first.pad.connected = false;
  sb.navigator.getGamepads = () => [null, spare.pad, third.pad];
  fire("gamepaddisconnected", { gamepad: first.pad });
  Input.rumble(.6, 200);
  assert.equal(spare.calls.length, 0, "the new pulse is queued in the same frame");

  spare.pad.connected = false;
  sb.navigator.getGamepads = () => [null, null, third.pad];
  fire("gamepaddisconnected", { gamepad: spare.pad });
  clock.t = 16;
  Input.poll();
  assert.equal(third.calls.length, 0, "the third pad never receives the unplayed pulse");
});

// Hunt #7320 C4: with a phone steering, the buzz goes to the phone only; the host stays still.
function hapticsUnit(remoteOn) {
  const local = [], remote = [];
  const ctx = vm.createContext({ Math, isFinite, navigator: { vibrate: (d) => { local.push(d); return true; } } });
  vm.runInContext(read("js/input/haptics.js"), ctx, { filename: absSrc("js/input/haptics.js") });
  const H = vm.runInContext("InputHaptics", ctx).create({
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)), activePad: () => null, padConnected: () => false,
    remoteActive: () => remoteOn, remoteHaptics: () => (d) => remote.push(d), now: () => 0,
  });
  return { H, local, remote };
}
test("a remote pad owns the buzz: no local navigator.vibrate on the host (#7322 C4)", () => {
  const on = hapticsUnit(true);
  on.H.vibrate(40);
  assert.deepEqual(on.remote, [40]);
  assert.deepEqual(on.local, [], "the host does not buzz too");
  const off = hapticsUnit(false);
  off.H.vibrate(40);
  assert.deepEqual(off.local, [40], "no remote: the device itself buzzes");
  assert.deepEqual(off.remote, []);
});
test("haptics predicate table: vibrate absent, touch 0, touch > 0, remote (pin)", () => {
  function row({ vibrate = false, touch = 0, remote = false } = {}) {
    const nav = {};
    if (vibrate) nav.vibrate = () => true;
    nav.maxTouchPoints = touch;
    const ctx = vm.createContext({ Math, isFinite, navigator: nav });
    vm.runInContext(read("js/input/haptics.js"), ctx, { filename: absSrc("js/input/haptics.js") });
    const IH = vm.runInContext("InputHaptics", ctx);
    const H = IH.create({
      clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)), activePad: () => null, padConnected: () => false,
      remoteActive: () => remote, remoteHaptics: () => (remote ? () => {} : null), now: () => 0,
    });
    return { supported: H.hapticsSupported(), can: IH.navCanVibrate() };
  }
  assert.deepEqual(row(), { supported: false, can: false }, "vibrate absent");
  assert.deepEqual(row({ vibrate: true, touch: 0 }), { supported: false, can: false }, "vibrate, no touch point");
  assert.deepEqual(row({ vibrate: true, touch: 1 }), { supported: true, can: true }, "vibrate on a touch device");
  assert.deepEqual(row({ remote: true }), { supported: true, can: false }, "remote haptics is the host flag, not the phone predicate");
});

test("a non-number duration is not a buzz (#7322 C4)", () => {
  const u = hapticsUnit(false);
  u.H.vibrate(NaN); u.H.vibrate(undefined); u.H.vibrate("x");
  assert.deepEqual(u.local, []);
});

// #10473: a null getGamepads() snapshot with no disconnect event is a gap, not an unplug.
test("one null-snapshot frame keeps the running pulse; a sustained loss stops it (#10473)", () => {
  const { Input, sb, fire, clock } = boot();
  const { calls, pad } = attachPad(sb, fire);
  let resets = 0;
  pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.7, 1000, "handles");
  assert.equal(calls.length, 1, "rumble started");
  sb.navigator.getGamepads = () => [];
  clock.t = 16; Input.poll();   // the hole: pollGamepad drops padConnected
  sb.navigator.getGamepads = () => [pad];
  clock.t = 32; Input.poll();   // flush holds the mix; pollGamepad re-probes the pad
  clock.t = 48; Input.poll();
  assert.equal(resets, 0, "one null frame does not stop the actuator");
  assert.ok(calls.every((c) => c.params.duration > 0), "no zero-duration stop");
  assert.ok(calls.at(-1).params.strongMagnitude > 0, "the pulse is still playing");
  // Sustained loss, still no disconnect event: the grace runs out and the mix stops.
  sb.navigator.getGamepads = () => [];
  for (let t = 64; t <= 480; t += 16) { clock.t = t; Input.poll(); }
  assert.equal(resets, 1, "a sustained loss stops the actuator");
});

test("a different pad at the same index after a null gap stops the old actuator, not plays its mix (#10500)", () => {
  const { Input, sb, fire, clock } = boot();
  const a = attachPad(sb, fire);
  let resetsA = 0;
  a.pad.vibrationActuator.reset = () => { resetsA++; return Promise.resolve(); };
  Input.setHaptics(1);
  Input.poll();
  Input.rumble(0.7, 1000, "handles");
  assert.equal(a.calls.length, 1, "rumble started on pad A");
  sb.navigator.getGamepads = () => [];
  clock.t = 16; Input.poll();   // the hole, inside the 250 ms grace
  const bCalls = [];
  const b = { ...a.pad, id: "DualSense Wireless Controller", vibrationActuator: { effects: ["dual-rumble"], playEffect: (type, params) => { bCalls.push({ type, params }); return Promise.resolve("complete"); } } };
  sb.navigator.getGamepads = () => [b];
  clock.t = 32; Input.poll();
  clock.t = 48; Input.poll();
  assert.equal(bCalls.length, 0, "pad B never receives pad A's mix");
  assert.equal(resetsA, 1, "pad A's actuator is stopped, not left as lastActuator");
  Input.rumble(0.5, 70, "handles");
  assert.equal(bCalls.length, 1, "a fresh rumble plays on pad B");
  assert.equal(bCalls[0].params.strongMagnitude, 0.5);
});

test("one pad whose actuator is re-wrapped per snapshot keeps rumbling: same id is no swap (#10500)", () => {
  const { Input, sb, fire, clock } = boot();
  const { pad } = attachPad(sb, fire);
  const calls = [];
  let resets = 0;
  const wrap = () => ({ effects: ["dual-rumble"], reset: () => { resets++; return Promise.resolve(); },
    playEffect: (type, params) => { calls.push({ type, params }); return Promise.resolve("complete"); } });
  sb.navigator.getGamepads = () => [{ ...pad, vibrationActuator: wrap() }];   // a fresh wrapper on every poll
  Input.setHaptics(1);
  Input.poll();
  for (let i = 1; i <= 10; i++) { Input.rumble(0.6, 200, "handles"); clock.t = i * 16; Input.poll(); }
  assert.equal(resets, 0, "an unchanged pad is never stopped");
  assert.equal(calls.length, 10, "every rumble plays");
});

// #11002 G291: Input.reset (window blur / hidden tab) stops a live rumble instead of
// letting the mix run on for up to MIX_MAX_MS.
test("reset() stops active rumble and drops its queued pulses (#11002)", () => {
  for (const how of ["reset", "blur"]) {
    const { Input, sb, fire } = boot();
    const { calls, pad } = attachPad(sb, fire);
    let resets = 0;
    pad.vibrationActuator.reset = () => { resets++; return Promise.resolve(); };
    Input.setHaptics(1);
    Input.poll();
    Input.rumble(0.9, 4000, "handles");
    assert.equal(calls.length, 1, "rumble started");
    if (how === "reset") Input.reset(); else fire("blur");
    assert.equal(resets, 1, `${how} stops the playing effect`);
    const n = calls.length;
    Input.poll(); Input.poll();
    assert.equal(calls.length, n, `${how}: nothing re-plays the dropped mix`);
  }
});

// #11286 H7: rumble() read navigator.getGamepads() again per call (activePad), on top of the
// poll's own read. The poll's read and pick now serve the mixer until the next poll or event.
test("one getGamepads() read per poll, however many rumbles land between polls (#11286 H7)", () => {
  const { Input, sb, fire, clock } = boot();
  const { pad, calls } = attachPad(sb, fire);
  let reads = 0;
  sb.navigator.getGamepads = () => { reads++; return [pad]; };
  Input.setHaptics(1);
  for (let f = 0; f < 4; f++) {
    clock.t = f * 16;
    reads = 0;
    Input.poll();
    for (let n = 0; n < 5; n++) Input.rumble(.5 + n * .1, 80, n % 2 ? "kerb" : "brake");
    assert.equal(reads, 1, `frame ${f}: one read for the poll and its 5 rumbles`);
  }
  assert.ok(calls.length >= 4, "the mixer still plays every frame");
  // An event drops the stash: the next rumble re-reads rather than trusting the old pick.
  reads = 0;
  fire("gamepadconnected", { gamepad: pad });
  Input.rumble(.5, 80);
  assert.equal(reads, 1, "a connect event invalidates the frame's pad");
});

/** boot() with every on-screen control captured by id, and the game's sound counted. */
function touchBoot() {
  const els = new Map(), noop = () => {};
  const byId = (id) => {
    if (!els.has(id)) els.set(id, { on: {}, style: { setProperty: noop, removeProperty: noop }, dataset: {}, disabled: false, children: [],
      addEventListener(t, f) { (this.on[t] ||= []).push(f); }, removeEventListener: noop,
      classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 80, height: 80 }),
      setPointerCapture: noop, releasePointerCapture: noop, hasPointerCapture: () => false });
    return els.get(id);
  };
  const g = boot(byId);
  let clicks = 0;
  g.sb.GameAudio = { uiTick: () => { clicks++; } };
  const press = (id) => {
    clicks = 0;
    const list = byId(id).on.pointerdown || [];
    assert.ok(list.length, id + " is wired");
    for (const f of list) f({ pointerType: "touch", pointerId: 1, button: 0, clientX: 40, clientY: 40, preventDefault: noop, stopPropagation: noop });
    return clicks;
  };
  return { ...g, byId, press };
}
const ONE_SHOT = ["shift-up", "shift-down", "btn-ot", "btn-aero", "btn-boost"];
const HELD = ["btn-throttle", "btn-brake", "btn-steer-left", "btn-steer-right"];

test("a one-shot race button clicks where nothing can vibrate; pedals and steering never do (#16354)", () => {
  const { press, byId } = touchBoot();
  for (const id of ONE_SHOT) assert.equal(press(id), 1, id);
  for (const id of HELD) assert.equal(press(id), 0, id + " is held: no click");
  byId("btn-ot").disabled = true;
  assert.equal(press("btn-ot"), 0, "a disabled button does nothing, so it says nothing");
});

test("a device that can vibrate gets no click (#16354)", () => {
  const { press, sb } = touchBoot();
  sb.navigator.vibrate = () => true;
  sb.navigator.maxTouchPoints = 5;
  for (const id of ONE_SHOT) assert.equal(press(id), 0, id);
});
