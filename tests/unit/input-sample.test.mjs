/* input-sample.test.mjs — #7928 member m2 (#7509 Ph6): Input.sample(dt) is one live-device record.
 *
 * Shape is NEUTRAL_INPUT's {steer, throttle, brake} plus the pedal levels the car reads.
 * The readers stay the source of the values: sample does not reorder keyboard / pad / phone.
 * steer(dt) runs once inside the call, so a comparison uses a second boot, not a second read.
 *
 * Run: node --test tests/unit/input-sample.test.mjs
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
  const pad = { id: "pad", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 20 }, () => ({ pressed: false, value: 0 })) };
  const step = () => { clock.t += 17; Input.poll(); };
  const key = (code, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: code, code, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  const connect = () => { state.pads = [pad]; (listeners.gamepadconnected || []).forEach((fn) => fn({ gamepad: pad })); step(); };
  const AX = Input.getPadAxisMap();
  return { Input, pad, step, key, connect, AX, state };
}

const SHAPE = ["steer", "throttle", "brake", "throttleLevel", "brakeLevel"];

test("sample(dt) is a NEUTRAL_INPUT record plus the pedal levels, idle at rest", () => {
  const s = boot().Input.sample(1 / 60);
  assert.deepEqual(Object.keys(s), SHAPE);
  assert.equal(typeof s.steer, "number");
  assert.equal(typeof s.throttle, "boolean");
  assert.equal(typeof s.brake, "boolean");
  assert.equal(typeof s.throttleLevel, "number");
  assert.equal(typeof s.brakeLevel, "number");
  assert.equal(s.steer, 0);
  assert.equal(s.throttle, false);
  assert.equal(s.brake, false);
  assert.equal(s.throttleLevel, 0);
  assert.equal(s.brakeLevel, 0);
});

test("a held key fills throttle or brake the way the readers do, including full travel", () => {
  const h = boot();
  h.key("ArrowUp", true);
  h.step();
  const thr = h.Input.throttle(), thrLvl = Math.max(0, h.Input.throttleLevel());
  const up = h.Input.sample(1 / 60);
  assert.equal(up.throttle, thr);
  assert.equal(up.throttle, true);
  assert.equal(up.throttleLevel, thrLvl);
  assert.equal(up.throttleLevel, 1);
  assert.equal(up.brake, false);

  const h2 = boot();
  h2.key("ArrowDown", true);
  h2.step();
  const down = h2.Input.sample(1 / 60);
  assert.equal(down.brake, h2.Input.braking());
  assert.equal(down.brake, true);
  assert.equal(down.brakeLevel, h2.Input.brakeLevel());
  assert.equal(down.brakeLevel, 1);
  assert.equal(down.brakeLevel > 0, true);
  assert.equal(down.throttle, false);
});

test("an analog pad trigger is a level, not only a boolean", () => {
  const h = boot();
  h.connect();
  h.pad.axes[h.AX.throttle] = 0.55;
  h.pad.buttons[7] = { pressed: true, value: 0.55 };
  h.step();
  const lvl = Math.max(0, h.Input.throttleLevel());
  const s = h.Input.sample(1 / 60);
  assert.equal(s.throttle, h.Input.throttle());
  assert.equal(s.throttle, true);
  assert.equal(s.throttleLevel, lvl);
  assert.ok(s.throttleLevel > 0 && s.throttleLevel < 1, "partial travel survives (" + s.throttleLevel + ")");
  assert.equal(s.brake, false);
  assert.equal(s.brakeLevel, 0);
});

test("sample(dt).steer matches steer(dt) on the same key timeline, each boot read once per step", () => {
  const roll = (read) => {
    const h = boot();
    h.key("ArrowRight", true);
    let v = 0;
    for (let i = 0; i < 8; i++) { h.step(); v = read(h); }
    return v;
  };
  const viaSteer = roll((h) => h.Input.steer(1 / 60));
  const viaSample = roll((h) => h.Input.sample(1 / 60).steer);
  assert.equal(viaSample, viaSteer);
  assert.ok(viaSample > 0.2, "eight steps of a held key leave centre (" + viaSample + ")");
});

// #9205 I1: one reused record, filled fresh by every call; equal values for equal input.
test("sample(dt) reuses ONE record and refills it on every call (#9205 I1)", () => {
  const h = boot();
  const a = h.Input.sample(1 / 60), idle = { ...a };
  const b = h.Input.sample(1 / 60);
  assert.equal(b, a, "the same object comes back");
  assert.deepEqual({ ...b }, idle, "two idle calls read the same values");
  assert.deepEqual(Object.keys(b), SHAPE);
  h.key("ArrowUp", true); h.step();
  const c = h.Input.sample(1 / 60);
  assert.equal(c.throttle, true, "the next call refills it");
  assert.equal(c.throttleLevel, 1);
});

// #9205 I1: the precomputed flags match the string tests deviceSource used to run per call.
test("DEVICE_CHANNELS flags match the old endsWith/startsWith tests for every channel id (#9205 I1)", () => {
  const { Input } = boot();
  const ids = Object.keys(Input.DEVICE_CHANNELS);
  assert.deepEqual(ids.sort(), ["brake", "brakeLevel", "look", "steer", "throttle", "throttleLevel"]);
  for (const id of ids) {
    const f = Input.DEVICE_CHANNELS[id];
    assert.equal(f.id, id);
    assert.equal(f.level, id.endsWith("Level"), id + " level");
    assert.equal(f.pedal, id.startsWith("throttle") ? "thr" : id.startsWith("brake") ? "brk" : "", id + " pedal");
    assert.equal(f.steer, id === "steer", id + " steer");
    assert.equal(f.look, id === "look", id + " look");
    assert.ok(Object.isFrozen(f), id + " is frozen");
  }
});

// #9205 I3: CHECK CONTROLS previews the pad that would drive now, with ITS pedal state.
test("parkedPadPreview reads the active pad's pedal row, not the last driving pad's (#9205 I3)", () => {
  const h = boot();
  const mk = (id, index) => ({ id, index, connected: true, mapping: "standard", axes: [0, 0, 0, 0, 0, 0], buttons: Array.from({ length: 20 }, () => ({ pressed: false, value: 0 })) });
  const A = mk("pad A", 0), B = mk("pad B", 1);
  h.Input.setPadAxisMap({ steer: 0, throttle: 4, brake: 5 });   // pedals on axes (a wheel set): default has none
  h.state.pads = [A, B];
  h.step(); h.step();
  // Drive with A: a press makes it the used pad, then its throttle pedal reports once (seen) and rests at raw 0.
  A.buttons[0] = { pressed: true, value: 1 }; h.step();
  A.buttons[0] = { pressed: false, value: 0 };
  A.axes[4] = -0.5; h.step();
  A.axes[4] = 0; h.step();
  assert.ok(h.Input.throttleLevel() > 0.4, "precondition: A's seen pedal at raw 0 is half travel (" + h.Input.throttleLevel() + ")");
  // A leaves the list; B (never seen, raw 0 = not yet reported) is the pad the Controls sheet previews.
  h.state.pads = [B];
  const pv = h.Input.parkedPadPreview();
  assert.equal(pv.throttle, 0, "B's unseen pedal is at rest, not A's half travel");
  // A back in the list: its own row still says seen, so the preview shows A's half travel again.
  h.state.pads = [A, B];
  assert.ok(h.Input.parkedPadPreview().throttle > 0.4, "A keeps its own pedal row");
  h.state.pads = [B]; h.step();
  assert.equal(h.Input.throttleLevel(), pv.throttle, "the driving path agrees once B is polled");
});
