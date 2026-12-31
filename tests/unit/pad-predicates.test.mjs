/* pad-predicates.test.mjs — #9275 m3 (#7151 Part A): the pad predicates and the three edge tables, pinned.
 *
 * pollGamepad() in js/input/input.js decides five things from one pad snapshot, each a local:
 *   padOwnsDrive    a press may arm a driving toggle and claim the local control device
 *                   (false while CAMERA owns the pad, an axis or button capture is armed, or a menu is open)
 *   padDriveActive  a real deflection: stick or d-pad past 0.05, or a pedal above its deadzone
 *   padActive       padDriveActive, or a NEWLY pressed button (a button already held does not count)
 *   padSteerActive  a connected pad whose steer is past 0.001 (it beats tilt / touch / on-screen buttons)
 *   padUseLive      the pads seen this poll; a pad that leaves forgets its wake record
 * and fires button edges from three tables: KEY_EDGE (keyboard), PAD_EDGE_IDS (pad) and REMOTE_EDGES (phone).
 *
 * Each row below pins what the tip does now through the public Input surface, so a later merge of the
 * tables or predicates must keep it. The tables are NOT identical (the last test records how), so they are
 * pinned, not unified: unifying them would change which device fires which edge. A failure here is a
 * behaviour change, not a stale number.
 *
 * Run: node --test tests/unit/pad-predicates.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const root = new URL("../../", import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), "utf8").replace(/^const\b/gm, "var");

function boot() {
  const listeners = {}, clock = { t: 100 }, state = { pads: [] };
  const el = () => ({ addEventListener() {}, removeEventListener() {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }), setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
  const sb = { Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, Event,
    performance: { now: () => clock.t }, navigator: { getGamepads: () => state.pads }, screen: {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {}, dispatchEvent() {}, setTimeout: () => 0, clearTimeout() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { addEventListener(t, f) { (listeners[t] ||= []).push(f); }, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false, body: el() } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/controller-profiles.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  const mkPad = (id, index) => ({ id, index, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) });
  const pad = mkPad("pad", 0);
  const step = (n = 1) => { for (let i = 0; i < n; i++) { clock.t += 17; Input.poll(); } };
  const key = (code, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: code, code, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  const connect = (pads = [pad]) => { state.pads = pads; for (const p of pads) (listeners.gamepadconnected || []).forEach((fn) => fn({ gamepad: p })); step(); };
  const btn = (b, v, p = pad) => { p.buttons[b] = { pressed: v > 0.5, value: v }; };
  const AX = Input.getPadAxisMap();
  return { Input, pad, mkPad, step, key, connect, btn, AX, state, clock };
}

// Every edge consumer, by edge name; boost is a queued toggle, read by consumeBoostToggle.
const CONSUME = { overtake: "consumeOvertake", aero: "consumeAeroToggle", shiftUp: "consumeShiftUp", shiftDown: "consumeShiftDown",
  camera: "consumeCameraCycle", cameraMenu: "consumeCameraMenu", recover: "consumeRecover", radio: "consumeRadio", mirror: "consumeMirror", tearOff: "consumeTearOff",
  boost: "consumeBoostToggle" };
const fired = (Input) => Object.keys(CONSUME).filter((e) => Input[CONSUME[e]]() === true);

/* ---- padActive / padDriveActive: what counts as the player using the pad ---- */

test("padActive: a deflection, a pedal or a NEW press marks the controller as the input source; an idle pad does not", () => {
  const rows = [
    ["idle pad", () => {}, "keyboard"],
    ["stick 0.04 (under the 0.05 bar)", (h) => { h.pad.axes[h.AX.steer] = 0.04; }, "keyboard"],
    ["stick 0.5", (h) => { h.pad.axes[h.AX.steer] = 0.5; }, "controller"],
    ["d-pad right", (h) => { h.btn(15, 1); }, "controller"],
    ["gas trigger", (h) => { h.btn(7, 1); }, "controller"],
    ["brake trigger", (h) => { h.btn(6, 1); }, "controller"],
    ["a fresh OVERTAKE press", (h) => { h.btn(3, 1); }, "controller"],
    ["an unbound button pressed", (h) => { h.btn(16, 1); }, "controller"],
  ];
  const got = rows.map(([name, act]) => {
    const h = boot(); h.connect(); act(h); h.step(2);
    return [name, h.Input.activeInputSource()];
  });
  assert.deepEqual(got, rows.map(([name, , want]) => [name, want]));
});

test("padActive vs the wake record: a button held when the pad is first seen (recorded, not unified)", () => {
  // The two disagree on first sight, and this pins both sides as they are: padActive compares with
  // padPrevButtons, which is empty before the first poll, so a held button reads as a press there;
  // notePadUse (the padUseLive wake record) treats a first-sight held button as held, so it wakes nothing.
  const one = boot();
  one.btn(16, 1);
  one.connect(); one.step(3);
  assert.equal(one.Input.activeInputSource(), "controller", "padActive: held through first sight counts as a press");
  const two = boot();
  const a = two.pad, b = two.mkPad("other", 1);
  two.btn(16, 1, a);
  two.connect([b, a]); two.step(3);
  assert.equal(two.Input.pickPad(two.state.pads), b, "wake record: the held button did not wake pad a (the first pad stays)");
  two.btn(16, 0, a); two.step(); two.btn(16, 1, a); two.step();
  assert.equal(two.Input.pickPad(two.state.pads), a, "released and pressed again: a wakes");
});

/* ---- padOwnsDrive: who may claim the drive ---- */

test("padOwnsDrive: a driving press claims the controller device unless a capture owns the pad", () => {
  const rows = [
    ["no owner", () => {}, "controller"],
    ["button capture armed", (h) => h.Input.padCapture(() => {}), "keyboard"],
    ["axis capture armed", (h) => h.Input.beginAxisCapture(() => {}), "keyboard"],
  ];
  const got = rows.map(([name, own]) => {
    const h = boot(); h.connect(); own(h);
    h.pad.axes[h.AX.steer] = 0.6; h.step(2);
    return [name, h.Input.controlDevice(), h.Input.activeInputSource()];
  });
  // The source note is activity only: it says "controller" in every row, the device claim only without an owner.
  assert.deepEqual(got, rows.map(([name, , dev]) => [name, dev, "controller"]));
});

test("padOwnsDrive: a GAS press under a button capture never arms the throttle toggle", () => {
  for (const [name, capture, want] of [["free", false, true], ["captured", true, false]]) {
    const h = boot(); h.connect();
    h.Input.setHoldMode({ throttle: "toggle" });
    let answered = null;
    if (capture) h.Input.padCapture((b) => { answered = b; });
    h.btn(7, 1); h.step();
    if (capture) { assert.equal(answered, 7, "the capture took the press"); h.Input.padCapture(null); }
    h.btn(7, 0); h.step(3);
    assert.equal(h.Input.throttle(), want, name + ": throttle toggle after press + release");
  }
});

/* ---- padSteerActive: a deflected stick wins steering, an idle one never does ---- */

test("padSteerActive: only a deflected stick steers; an idle connected pad leaves steering at 0", () => {
  const h = boot(); h.connect(); h.step(2);
  assert.equal(h.Input.steer(0.016), 0, "idle pad: no steer");
  h.pad.axes[h.AX.steer] = 0.8; h.step(2);
  assert.ok(h.Input.steer(0.016) > 0.3, "deflected: the pad steers");
  h.pad.axes[h.AX.steer] = 0; h.step(2);
  assert.equal(h.Input.steer(0.016), 0, "centred again: no steer");
});

/* ---- padUseLive: the wake record follows the pads that are present ---- */

test("padUseLive: the pad woken last drives; a pad that leaves forgets its record", () => {
  const h = boot();
  const a = h.pad, b = h.mkPad("other", 1);
  h.connect([a, b]); h.step(2);
  const pick = () => h.Input.pickPad(h.state.pads);
  b.axes[h.AX.steer] = 0.5; h.step();                 // a 0.5 move wakes pad b (PAD_WAKE 0.3)
  assert.equal(pick(), b, "b woken last");
  a.axes[h.AX.steer] = 0.29; h.step();                // under PAD_WAKE: no wake
  assert.equal(pick(), b, "a 0.29 drift does not wake a");
  a.axes[h.AX.steer] = 0.8; h.step();
  assert.equal(pick(), a, "a woken last");
  h.state.pads = [b]; h.step();                       // a leaves: its record goes
  a.axes[h.AX.steer] = 0;
  h.state.pads = [a, b]; h.step();                    // back: first sight is a rest, not a use
  assert.equal(pick(), b, "a returning pad starts with no use; b keeps its wake");
});

/* ---- the edge tables ---- */

test("KEY_EDGE: each keyboard press fires its own edge once (BOOST queues a toggle)", () => {
  const keys = { overtake: "KeyX", aero: "KeyZ", shiftUp: "KeyE", shiftDown: "KeyQ", camera: "KeyC", recover: "KeyR", radio: "KeyT", mirror: "KeyM", tearOff: "KeyV", boost: "Space" };
  const got = {};
  for (const [act, code] of Object.entries(keys)) {
    const h = boot(); h.step();
    h.key(code, true); h.key(code, false);
    got[act] = fired(h.Input);
  }
  assert.deepEqual(got, Object.fromEntries(Object.keys(keys).map((a) => [a, [a]])));
});

test("PAD_EDGE_IDS: each pad press fires its edge on the press; CAMERA fires on the release instead", () => {
  const buttons = { boost: 2, overtake: 3, aero: 12, shiftUp: 5, shiftDown: 4, recover: 10, radio: 13, camera: 8 };
  const onPress = {}, onRelease = {};
  for (const [act, b] of Object.entries(buttons)) {
    const h = boot(); h.connect();
    h.btn(b, 1); h.step(); onPress[act] = fired(h.Input);
    h.btn(b, 0); h.step(); onRelease[act] = fired(h.Input);
  }
  const want = Object.fromEntries(Object.keys(buttons).map((a) => [a, a === "camera" ? [] : [a]]));
  assert.deepEqual(onPress, want);
  assert.deepEqual(onRelease, Object.fromEntries(Object.keys(buttons).map((a) => [a, a === "camera" ? ["camera"] : []])));
});

test("PAD_EDGE_IDS: MIRROR and TEAR-OFF have no default button and fire once bound", () => {
  const h = boot(); h.connect();
  h.Input.setPadBinding("mirror", 0, 16);
  h.btn(16, 1); h.step();
  assert.deepEqual(fired(h.Input), ["mirror"]);
  h.btn(16, 0); h.step();
  h.Input.setPadBinding("tearOff", 0, 17);
  h.btn(17, 1); h.step();
  assert.deepEqual(fired(h.Input), ["tearOff"], "TEAR-OFF too");
});

test("REMOTE_EDGES: the phone's edge names, in order, and each driving one fires its own edge", () => {
  assert.deepEqual([...h0().Input.REMOTE_EDGE_NAMES], ["shiftUp", "shiftDown", "overtake", "boost", "aero", "camera", "cameraMenu",
    "recover", "radio", "mirror", "tearOff", "calib", "pause", "navUp", "navDown", "navLeft", "navRight", "navSelect", "navBack"]);
  const driving = ["shiftUp", "shiftDown", "overtake", "boost", "aero", "camera", "cameraMenu", "recover", "radio", "mirror", "tearOff"];
  const got = {};
  for (const kind of driving) {
    const h = boot(); h.step();
    h.clock.t += 17; h.Input.remoteSample({ source: "phone", thr: 0, brk: 0 });
    h.Input.remoteEvent(kind);
    got[kind] = fired(h.Input);
  }
  assert.deepEqual(got, Object.fromEntries(driving.map((k) => [k, [k]])));
});

test("REMOTE_EDGES: the phone's CALIBRATE makes the lean it is held at the new straight", () => {
  const h = boot(); h.step();
  const hold = (roll, n = 60) => {
    let v;
    for (let i = 0; i < n; i++) { h.step(); h.Input.remoteSample({ source: "phone", roll, thr: 0, brk: 0 }); v = h.Input.steer(1 / 60); }
    return v;
  };
  const before = hold(12);
  assert.ok(before > 0.1, "12° off neutral steers: " + before);
  h.Input.remoteEvent("calib");
  assert.equal(h.Input.steer(1 / 60), 0, "straight at once");
  assert.equal(hold(12), 0, "and it stays the neutral");
  assert.ok(hold(24) > 0.1, "a lean past the new neutral still steers");
});

test("the three tables are not one table: the differences, recorded (unify only where identical)", () => {
  // Driving edges each device can fire with one press, from the rows above.
  const KEY = ["overtake", "aero", "shiftUp", "shiftDown", "camera", "recover", "radio", "mirror", "tearOff", "boost"];
  const PAD = ["boost", "overtake", "aero", "shiftUp", "shiftDown", "recover", "radio", "mirror", "tearOff"];   // camera: release/hold path
  const REMOTE = [...h0().Input.REMOTE_EDGE_NAMES];
  const minus = (x, y) => x.filter((e) => !y.includes(e));
  assert.deepEqual(minus(KEY, PAD), ["camera"], "the pad's CAMERA is a tap-or-hold, not a press edge");
  assert.deepEqual(minus(PAD, KEY), []);
  assert.deepEqual(minus(REMOTE, KEY), ["cameraMenu", "calib", "pause", "navUp", "navDown", "navLeft", "navRight", "navSelect", "navBack"],
    "the phone sends the long-press CAM, calibration, pause and menu navigation as edges of their own");
  assert.deepEqual(minus(KEY, REMOTE), []);
});

function h0() { return boot(); }
