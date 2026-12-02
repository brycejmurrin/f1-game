// The TILT no-reading fallback (enableTilt, js/game.js) fires 1.5 s after a grant when Input.gyroSeen is false,
// and the switch to BUTTONS is stored. Ordering pinned here (#7815): a reading is "seen" only while fresh
// (LOCAL_TILT_STALE_MS = 1 s < 1.5 s), so a single early reading is not enough, and a settings spec that picks
// TILT must keep the stream alive across the 1.5 s check or its stored choice is overwritten (the flake).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (f) => fs.readFileSync(absSrc(f), "utf8");
function inputWithSensor() {
  const clock = { t: 0 }, listeners = {};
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
    DeviceOrientationEvent: function () {},   // no requestPermission: a grant-free desktop/Android sensor API
    navigator: { vibrate: () => true }, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    KeyboardEvent: function () {}, Event: function () {},
    document: { addEventListener() {}, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } }, activeElement: null, dispatchEvent: () => true },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const src = (f) => read(f).replace(/^const\b/gm, "var");
  for (const f of ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js",
    "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el(), { onPause() {}, onPadLost() {} });
  Input.reset();
  const reading = () => (listeners.deviceorientation || []).forEach((f) => f({ beta: 40, gamma: 5 }));
  return { Input, clock, reading };
}

test("a reading counts as seen only while fresh: the 1.5 s fallback check needs a live stream", async () => {
  const { Input, clock, reading } = inputWithSensor();
  Input.setSteerMode("tilt");
  assert.equal(await Input.requestGyro(), true, "no permission API: granted");
  assert.equal(Input.gyroSeen, false, "granted is not reading");
  reading();
  assert.equal(Input.gyroSeen, true, "a reading marks the sensor live");
  clock.t = 1500;
  assert.equal(Input.gyroSeen, false, "a lone early reading is stale by the 1.5 s check: the fallback would fire");
  reading();
  assert.equal(Input.gyroSeen, true, "a stream still running at the check keeps TILT");
});
