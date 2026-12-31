/* pad-calibrate.test.mjs — #9275 m1 (#7151 #7136): characterization of the pad rest-offset calibration in
 * js/input/input.js, pinned BEFORE any carve so the move is provably behaviour-identical.
 *
 * Pins: the Input export surface (names and order), calibratePad's synchronous four-read path, its armed
 * 300 ms trail path, every refusal (no pad, wrong owner, unsteady, past the ±0.3 bound), the per-pad map
 * (newest slot, 16-pad cap), setPadRest's parsing of the persisted half, the legacy scalar handed to the
 * first pad that drives, steerInvert, and the driving offset debugState reports.
 *
 * Run: node --test tests/unit/pad-calibrate.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { boot as bootRig } from "../helpers/key-binds-rig.mjs";

const root = new URL("../../", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), "utf8").replace(/^const\b/gm, "var");
const FILES = ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/controller-profiles.js", "js/input/bindings.js",
  "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"];

function boot() {
  const listeners = {}, clock = { t: 100 }, state = { pads: [] }, logs = [];
  const el = () => ({ addEventListener() {}, removeEventListener() {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }), setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
  const sb = { Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, Event,
    performance: { now: () => clock.t }, navigator: { getGamepads: () => { if (state.throws) throw new Error("denied"); return state.pads; } }, screen: {},
    Log: { info: (_s, m) => logs.push(m), warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {}, dispatchEvent() {}, setTimeout: () => 0, clearTimeout() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { addEventListener(t, f) { (listeners[t] ||= []).push(f); }, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false, body: el() } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  const pad = { id: "pad", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 20 }, () => ({ pressed: false, value: 0 })) };
  const step = (ms = 17) => { clock.t += ms; Input.poll(); };
  const connect = () => { state.pads = [pad]; (listeners.gamepadconnected || []).forEach((fn) => fn({ gamepad: pad })); step(); };
  const store = () => JSON.parse(JSON.stringify(Input.padRestStore()));
  return { Input, pad, step, connect, state, clock, logs, store };
}

// The whole Input surface, in order: a carve that delegates must keep every name where it was.
const INPUT_KEYS = ["init", "reset", "invalidateRemoteDrive", "remoteDriveGeneration", "keyAction", "keyBindings", "setKeyBinding", "clearKeyBinding", "setKeyMap", "getKeyMap", "resetKeys", "keysAreDefault", "keyLabel", "refreshPauseBtnTitle", "keyboardSeen", "activeInputSource", "padBindings", "setPadBinding", "clearPadBinding", "setPadMap", "getPadMap", "resetPad", "padsAreDefault", "padLabel", "padReserved", "padCapture", "padPresent", "debugState", "poll", "clearReleasedSteering", "rumble", "requestGyro", "gyroRequestId", "calibrate", "steer", "sample", "throttle", "braking", "throttleLevel", "brakeLevel", "touchLevels", "consumeBoostToggle", "consumeOvertake", "consumeAeroToggle", "consumeShiftUp", "consumeShiftDown", "consumeCameraCycle", "consumeCameraMenu", "consumeRecover", "requestRecover", "consumeRadio", "consumeMirror", "consumeTearOff", "lookingBack", "lookStick", "lookMouseHeld", "consumeLookMouse", "lockEscape", "unlockEscape", "lockLandscape", "unlockLandscape", "tiltActive", "REMOTE_EDGE_NAMES", "REMOTE_HELD", "DEVICE_CHANNELS", "remoteSample", "remoteEvent", "remoteLost", "remoteActive", "remoteSteers", "remoteCamera", "remoteControlContext", "phoneTiltAvailable", "phoneTouchSteerAvailable", "setRemoteHaptics", "bindPhotoCamera", "simTilt", "simTiltReset", "oneEuroStep", "steerToTilt", "setSteerMode", "setAdaptiveButtons", "setSteerSpeedRef", "setSteerExpo", "setSteerTuneSource", "setSpeedStd", "setSpeedProvider", "setTimeScale", "setTiltSensitivity", "setTiltSmoothing", "setTiltDeadzone", "setTouchRange", "setTouchSpeedMix", "setDragSmoothing", "setAnalogTrim", "setAnalogSpeedMix", "setPadDeadzone", "setPadPedalDeadzone", "setPadSaturation", "setKeyRampIn", "setKeyRampOut", "setReplayPad", "setHaptics", "setTriggerHaptics", "triggerRumbleSupported", "vibrate", "hapticsSupported", "setPedalSlide", "pedalSlide", "setThrottleLatch", "setHoldMode", "getHoldMode", "dropLatch", "throttleLatched", "primeHaptics", "setPadLabelMode", "padLabelMode", "controllerProfile", "resetControllerProfile", "setPadAxisMap", "getPadAxisMap", "padAxesAreDefault", "beginAxisCapture", "armPadCalibration", "calibratePad", "padCalibrationOwner", "parkedPadPreview", "padRest", "setPadRest", "padRestStore", "getPadDeadzone", "touchControlsNeeded", "controlDevice", "touchDrivingControls", "physicalPadAvailable", "pickPad", "onPointerKindChange", "clearEdges", "clearDriveEdges", "clearShifts", "padConnected", "gyroSeen", "gyroDenied", "gyroHardDenied", "ready", "holdTargetGone", "maxTilt", "deadzone", "minCutoff"];

test("the Input export surface is pinned by name and order", () => {
  assert.deepEqual(Object.keys(boot().Input), INPUT_KEYS);
});

test("no pad: calibration refuses, there is no owner, and the store is empty", () => {
  const { Input, store } = boot();
  assert.equal(Input.padCalibrationOwner(), null);
  assert.equal(Input.calibratePad(), false);
  assert.equal(store(), 0);
  assert.equal(Input.padRest(), 0);
});

test("unarmed calibration takes four synchronous reads of the steer axis and saves that pad's offset", () => {
  const { Input, pad, connect, store, logs } = boot();
  connect();
  pad.axes[0] = 0.12;
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { pad: 0.12 });
  assert.equal(Input.padRest(), 0.12);
  assert.equal(Input.debugState().padRestOffset, 0.12, "the driving offset follows at once");
  assert.equal(logs.at(-1), "pad calibrated, rest offset 0.120");
});

test("a zero rest clears the pad's entry; the store falls back to 0", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  pad.axes[0] = 0.1;
  assert.equal(Input.calibratePad(), true);
  pad.axes[0] = 0;
  assert.equal(Input.calibratePad(), true);
  assert.equal(store(), 0);
  assert.equal(Input.padRest(), 0);
  assert.equal(Input.debugState().padRestOffset, 0);
});

test("the ±0.3 bound: 0.3 saves, 0.31 and -0.31 refuse and leave the saved offset", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  pad.axes[0] = 0.3;
  assert.equal(Input.calibratePad(), true);
  for (const v of [0.31, -0.31, 0.5]) {
    pad.axes[0] = v;
    assert.equal(Input.calibratePad(), false, String(v));
  }
  assert.deepEqual(store(), { pad: 0.3 });
});

test("a non-finite steer read refuses", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  pad.axes[0] = NaN;
  assert.equal(Input.calibratePad(), false);
  pad.axes = [];
  assert.equal(Input.calibratePad(), false);
  assert.equal(store(), 0);
});

test("the owner check: the current owner key calibrates, any other key refuses", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  const owner = Input.padCalibrationOwner();
  assert.equal(typeof owner, "string");
  pad.axes[0] = 0.05;
  assert.equal(Input.calibratePad("someone else"), false);
  assert.equal(store(), 0);
  assert.equal(Input.calibratePad(owner), true);
  assert.deepEqual(store(), { pad: 0.05 });
  assert.equal(Input.calibratePad(undefined), true, "undefined skips the owner check");
});

test("steerInvert flips the saved sign", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  Input.setPadAxisMap(Object.assign(Input.getPadAxisMap(), { steerInvert: -1 }));
  pad.axes[0] = 0.07;
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { pad: -0.07 });
});

// 25 ms polls note a trail sample every third poll (75 ms apart); 19 polls end on a noted one, so the last
// 300 ms hold five samples, the newest four span 225 ms (matured), and one live read joins them.
test("armed: a matured 300 ms trail plus one live read decides; a spread of 0.03 or more refuses", () => {
  for (const [live, ok] of [[0.11, true], [0.1299, true], [0.13, false], [0.14, false], [0.25, false]]) {
    const { Input, pad, connect, step, store } = boot();
    connect();
    pad.axes[0] = 0.1;
    Input.armPadCalibration();
    for (let i = 0; i < 19; i++) step(25);
    pad.axes[0] = live;
    assert.equal(Input.calibratePad(), ok, String(live));
    assert.deepEqual(store(), ok ? { pad: live } : 0, String(live));
  }
});

// Recorded quirk, not a choice: maturity depends on poll phase. With 17 ms polls the samples land 85 ms apart, and
// 68 ms after the last one the 300 ms window holds three spanning 170 ms (< 200), so the trail is not used at all
// and four live reads decide, even far from the trail.
test("armed, trail present but spanning under 200 ms at the call: four live reads decide", () => {
  const { Input, pad, connect, step, store } = boot();
  connect();
  pad.axes[0] = 0.1;
  Input.armPadCalibration();
  for (let i = 0; i < 20; i++) step(17);
  pad.axes[0] = 0.25;
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { pad: 0.25 });
});

test("armed but immature (under 200 ms of trail): four live reads, as if unarmed", () => {
  const { Input, pad, connect, step, store } = boot();
  connect();
  pad.axes[0] = 0.2;
  Input.armPadCalibration();
  step(17); step(17);
  pad.axes[0] = 0.25;       // far from the trail, but the trail is too young to be used
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { pad: 0.25 });
});

test("calibration disarms: a later trail is not collected until armed again", () => {
  const { Input, pad, connect, step, store } = boot();
  connect();
  pad.axes[0] = 0.1;
  Input.armPadCalibration();
  for (let i = 0; i < 19; i++) step(25);
  assert.equal(Input.calibratePad(), true);
  for (let i = 0; i < 19; i++) step(25);
  pad.axes[0] = 0.2;        // with a live trail of 0.1 this would refuse; disarmed, four live reads save it
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { pad: 0.2 });
});

test("the trail only keeps the calibrating pad's samples", () => {
  const { Input, pad, connect, step, store } = boot();
  connect();
  pad.axes[0] = 0.1;
  Input.armPadCalibration();
  for (let i = 0; i < 19; i++) step(25);
  pad.id = "other";          // a different device now answers: its trail is empty, so four live reads
  pad.axes[0] = 0.2;
  assert.equal(Input.calibratePad(), true);
  assert.deepEqual(store(), { other: 0.2 });
});

test("the per-pad map keeps 16 pads, evicts the oldest, and a recalibrated pad moves to the newest slot", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  pad.axes[0] = 0.01;
  for (let i = 0; i < 16; i++) { pad.id = "p" + i; assert.equal(Input.calibratePad(), true); }
  pad.id = "p0"; pad.axes[0] = 0.02;
  assert.equal(Input.calibratePad(), true);           // p0 moves to the newest slot
  pad.id = "p16";
  assert.equal(Input.calibratePad(), true);           // the cap evicts p1, not p0
  const s = store();
  assert.equal(Object.keys(s).length, 16);
  assert.equal(s.p1, undefined);
  assert.equal(s.p0, 0.02);
  assert.deepEqual(Object.keys(s).slice(-2), ["p0", "p16"]);
});

test("setPadRest parses the persisted half: a bounded number, or a map of bounded non-zero numbers", () => {
  const { Input, store } = boot();
  const cases = [
    [0.2, 0.2, 0.2], [-0.3, -0.3, -0.3], [0, 0, 0], [0.31, 0, 0], [NaN, 0, 0], [Infinity, 0, 0],
    ["0.1", 0, 0], [null, 0, 0], [undefined, 0, 0], [[0.1], 0, 0], [true, 0, 0],
    [{ a: 0.1, b: 0.9, c: 0, d: "0.1", e: -0.25 }, 0, { a: 0.1, e: -0.25 }],
    [{}, 0, 0],
  ];
  for (const [v, ret, saved] of cases) {
    assert.equal(Input.setPadRest(v), ret, JSON.stringify(v));
    assert.deepEqual(store(), saved, JSON.stringify(v));
  }
});

test("setPadRest keeps the last 16 map keys and clips each key to 120 characters", () => {
  const { Input, store } = boot();
  const v = {};
  for (let i = 0; i < 20; i++) v["k" + i] = 0.01;
  Input.setPadRest(v);
  assert.deepEqual(Object.keys(store()), Array.from({ length: 16 }, (_, i) => "k" + (i + 4)));
  const long = "x".repeat(150);
  Input.setPadRest({ [long]: 0.1 });
  assert.deepEqual(Object.keys(store()), ["x".repeat(120)]);
});

test("a legacy scalar waits for the first pad that drives, then belongs to it alone", () => {
  const { Input, pad, connect, step, store } = boot();
  assert.equal(Input.setPadRest(0.15), 0.15);
  assert.equal(store(), 0.15, "before any pad drives, the store is the scalar");
  assert.equal(Input.padRest(), 0.15, "no pad: padRest is the pending scalar");
  connect();
  assert.deepEqual(store(), { pad: 0.15 }, "the driving pad claimed it");
  assert.equal(Input.padRest(), 0.15);
  assert.equal(Input.debugState().padRestOffset, 0.15);
  pad.id = "second";
  step();
  assert.deepEqual(store(), { pad: 0.15 }, "a second pad gets nothing");
  assert.equal(Input.padRest(), 0);
  assert.equal(Input.debugState().padRestOffset, 0);
});

test("setPadRest resets the driving offset and the map", () => {
  const { Input, pad, connect, store } = boot();
  connect();
  pad.axes[0] = 0.1;
  Input.calibratePad();
  Input.setPadRest({ q: 0.05 });
  assert.equal(Input.debugState().padRestOffset, 0);
  assert.deepEqual(store(), { q: 0.05 });
  assert.equal(Input.padRest(), 0, "the driving pad has no entry now");
});

// #9464: readPads() is null when the Gamepad API is missing or throws; the owner lookup must not hand null to find.
test("setPadAxisMap with an owner key returns null, without throwing, when getGamepads throws", () => {
  const { Input, state } = boot();
  const before = JSON.stringify(Input.getPadAxisMap());
  state.throws = true;
  assert.equal(Input.setPadAxisMap({ steer: 1 }, "0:x"), null);
  assert.equal(JSON.stringify(Input.getPadAxisMap()), before, "nothing was written");
});

/* #10295 (js/input/input.js), its own sensor sandbox (DeviceOrientationEvent present, clock past 0).
 * m1: two deviceorientation events in one nowMs() tick gave onOrient odt = 0 and oneEuro() kept the old value, so
 *     tiltSmoothed dropped the newer roll; the local dt is now floored like the remote path's.
 * m2: pickPad built its default `lastUse` closure on every call (pollGamepad runs it every frame). */
function bootSensor() {
  const clock = { t: 1000 }, listeners = {};
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    performance: { now: () => clock.t },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    DeviceOrientationEvent: function () {},
    navigator: { vibrate: () => true }, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    KeyboardEvent: function () {}, Event: function () {},
    document: { addEventListener() {}, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } }, activeElement: null, dispatchEvent: () => true },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of FILES) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el(), { onPause() {}, onPadLost() {} });
  Input.reset();
  const orient = (gamma) => (listeners.deviceorientation || []).forEach((f) => f({ beta: 40, gamma }));
  return { Input, clock, orient };
}

// tiltSmoothed has no getter; steering is the observable: calibrate at 0°, feed the readings in one tick, let the
// slew run, read the steer command. Without the dt floor the 25° reading is dropped and both runs steer alike.
async function steerAfter(readings) {
  const { Input, clock, orient } = bootSensor();
  Input.setSteerMode("tilt");
  assert.equal(await Input.requestGyro(), true);
  orient(0);
  Input.calibrate();                       // neutral at roll 0
  clock.t += 20;
  for (const g of readings) orient(g);     // all in ONE nowMs() tick
  let s = 0;
  for (let i = 0; i < 30; i++) { clock.t += 16; Input.poll(); s = Input.steer(); }
  return s;
}

test("#10295 m1: a second roll in the same nowMs() tick still moves the filtered tilt", async () => {
  const one = await steerAfter([10]);
  const two = await steerAfter([10, 25]);
  assert.ok(Number.isFinite(one) && Number.isFinite(two));
  assert.ok(Math.abs(one) > 0, "the first reading steers at all");
  assert.ok(Math.abs(two) > Math.abs(one) + 1e-6,
    `the same-ms 25° reading must pull the steer further than 10° alone (one=${one}, two=${two})`);
});

// m2: the hoisted default (padLastUse) keeps the old closure's ranking; the per-frame closure it replaces has no
// observable identity without a test seam, so the ranking is what is pinned here.
test("#10295 m2: pickPad's default use record still ranks unused pads by mapping, then preferWheel", () => {
  const { Input } = bootSensor();
  const a = { id: "a", index: 0, connected: true, mapping: "standard", timestamp: 1, axes: [], buttons: [] };
  const b = { id: "b", index: 1, connected: true, mapping: "", timestamp: 2, axes: [], buttons: [] };
  assert.equal(Input.pickPad([a, b], null, false), a, "unused pads: the standard mapping ranks first");
  assert.equal(Input.pickPad([a, b], null, true), b, "preferWheel flips it");
  assert.equal(Input.pickPad(null, null, false), null);
});

// ── #12629: calibrate over a stale phone roll ────────────────────────────────────────────────────
/* a calibrate over a stale phone roll (#12629).
   localTiltFresh() never expires a remote sample, so with a local gyro attached and a phone link gone quiet
   past REMOTE_STALE_MS (no remoteLost yet: a half-open link), calibrate() zeroed on the phone's last lean and
   the next local reading steered off-centre. The zero must wait for the first fresh local reading instead. */
test("calibrate over a stale phone roll waits for the local gyro's own reading", async () => {
  const { Input, sb, fire } = bootRig();
  let t = 1000;
  sb.performance = { now: () => t };
  sb.DeviceOrientationEvent = function () {};   // grant-free sensor API: requestGyro attaches at once
  sb.TiltRoll = { rollDeg: (_beta, gamma) => gamma, screenAngle: () => 0 };   // the rig skips tilt-roll.js: roll = gamma
  Input.setSteerMode("tilt");
  for (let i = 0; i < 5; i++) { t += 16; Input.remoteSample({ source: "phone", roll: 20, thr: 0, brk: 0 }); }
  t += 800;                                     // past REMOTE_STALE_MS (700), no remoteLost
  assert.equal(Input.remoteActive(), false, "the phone link went quiet");
  assert.equal(await Input.requestGyro(), true, "the local gyro attaches");
  Input.calibrate();                            // RECALIBRATE / race-start on the stale phone roll
  const orient = (gamma) => fire("deviceorientation", { beta: 0, gamma });
  let v = 0;
  for (let i = 0; i < 20; i++) { t += 16; orient(0); v = Input.steer(); }
  assert.ok(Math.abs(v) < 0.02, "a level local reading steers straight, not off the phone's 20° lean: " + v);
});

test("a live phone roll still calibrates immediately, local gyro attached or not (the zero is the phone's lean)", async () => {
  for (const gyro of [false, true]) {
  const { Input, sb } = bootRig();
  let t = 1000;
  sb.performance = { now: () => t };
  sb.DeviceOrientationEvent = function () {};
  const roll = (deg, n) => { let v = 0; for (let i = 0; i < n; i++) { t += 16; Input.remoteSample({ source: "phone", roll: deg, thr: 0, brk: 0 }); v = Input.steer(); } return v; };
  if (gyro) assert.equal(await Input.requestGyro(), true);
  roll(20, 5);
  Input.calibrate();
  assert.ok(Math.abs(roll(20, 20)) < 0.02, `the phone's held lean is the new neutral (gyro ${gyro})`);
  }
});

test("a roll-less live phone does not leave its old roll as the zero for a local gyro", async () => {
  const { Input, sb, fire } = bootRig();
  let t = 1000;
  sb.performance = { now: () => t };
  sb.DeviceOrientationEvent = function () {};
  sb.TiltRoll = { rollDeg: (_beta, gamma) => gamma, screenAngle: () => 0 };
  Input.setSteerMode("tilt");
  for (let i = 0; i < 5; i++) { t += 16; Input.remoteSample({ source: "phone", roll: 20, thr: 0, brk: 0 }); }
  for (let i = 0; i < 5; i++) { t += 16; Input.remoteSample({ source: "phone", roll: null, thr: 0, brk: 0 }); }
  assert.equal(await Input.requestGyro(), true);
  Input.calibrate();
  let v = 0;
  for (let i = 0; i < 20; i++) { t += 16; fire("deviceorientation", { beta: 0, gamma: 0 }); v = Input.steer(); }
  assert.ok(Math.abs(v) < 0.02, "a level local reading steers straight: " + v);
});
