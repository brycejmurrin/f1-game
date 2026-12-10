/* analog-steer-floor.test.mjs — #10160: the analog speed floor, the steer-tune
 * setters and the pedal clamp in js/input/input.js, measured in a VM.
 *
 * J1: analogShape applied the speed gain BEFORE game.js raises the command to
 * STEER_EXPO, so the documented 40 % floor reached the road wheel as
 * 0.40^2.39 ≈ 11 %. The gain now enters shaped space as gain^(1/expo).
 * J2: setSteerExpo / setSteerSpeedRef wrote a local pair nothing read once a
 * tune source was wired; they now pin values the readers consult.
 * J4: sample() clamped the throttle level but not the brake level.
 *
 * Run: node --test tests/unit/analog-steer-floor.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");

function boot() {
  const listeners = {};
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
    performance: { now: () => 0 }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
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
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  const canvasL = {};
  const canvas = Object.assign(el(), { addEventListener: (t, f) => { (canvasL[t] ||= []).push(f); } });
  Input.init(canvas);
  const onCanvas = (t, e) => (canvasL[t] || []).forEach((f) => f(Object.assign({ preventDefault() {} }, e)));
  return { Input, onCanvas };
}

const DT60 = 1 / 60;
const EXPO = 2.3889;                       // shipped LINEARITY 5 (STEER_EXPO)
const REF = 41.7;
// game.js: road-wheel fraction = |command|^STEER_EXPO.
const roadWheel = (cmd, expo = EXPO) => Math.pow(Math.abs(cmd), expo);

// A full-right touch drag at speed `v`, with ANALOG SPEED STEER at `mix`.
function fullDrag(v, mix, { expo = EXPO, source } = {}) {
  const { Input, onCanvas } = boot();
  if (source) Input.setSteerTuneSource(source);
  else { Input.setSteerExpo(expo); Input.setSteerSpeedRef(REF); }
  Input.reset();
  Input.setSteerMode("touch");
  Input.setDragSmoothing(0);
  Input.setTouchSpeedMix(0);
  Input.setAnalogSpeedMix(mix);
  Input.setSpeedStd(v);
  onCanvas("touchstart", { changedTouches: [{ identifier: 1, clientX: 200, clientY: 40 }] });
  onCanvas("touchmove", { changedTouches: [{ identifier: 1, clientX: 900, clientY: 40 }] });
  return Input.steer(DT60);
}

test("J1: mix 0 leaves a full drag at full lock", () => {
  assert.equal(fullDrag(1e6, 0), 1);
});

test("J1: at mix 1 and top speed the ROAD WHEEL keeps about 40 % of lock, not 0.40^expo", () => {
  const frac = roadWheel(fullDrag(1e6, 1));
  assert.ok(Math.abs(frac - 0.40) < 0.005, `post-expo road-wheel fraction ${frac.toFixed(4)}`);
});

test("J1: post-expo fraction equals the documented linear gain at every speed and expo", () => {
  for (const expo of [1, 1.6, EXPO, 3]) {
    for (const v of [0, 20, REF, 90]) {
      const gain = 1 - 0.6 * (v / (v + REF));
      const frac = roadWheel(fullDrag(v, 1, { expo }), expo);
      assert.ok(Math.abs(frac - gain) < 1e-9, `expo ${expo} v ${v}: ${frac} vs ${gain}`);
    }
  }
});

test("J2: with a live tune source wired, the source is read; setSteerExpo / setSteerSpeedRef still take effect", () => {
  const G = { STEER_EXPO: 2, STEER_SPEED_REF: 30 };
  const source = { get expo() { return G.STEER_EXPO; }, get speedRef() { return G.STEER_SPEED_REF; } };
  // The source is live: its expo and speed ref shape the floor.
  let frac = roadWheel(fullDrag(30, 1, { source }), 2);
  assert.ok(Math.abs(frac - (1 - 0.6 * 0.5)) < 1e-9, `source read: ${frac}`);
  // A pin after wiring wins over the source: the setter writes something read.
  const { Input, onCanvas } = boot();
  Input.setSteerTuneSource(source);
  Input.setSteerExpo(1.5); Input.setSteerSpeedRef(60);
  Input.reset(); Input.setSteerMode("touch"); Input.setDragSmoothing(0); Input.setTouchSpeedMix(0);
  Input.setAnalogSpeedMix(1); Input.setSpeedStd(60);
  onCanvas("touchstart", { changedTouches: [{ identifier: 1, clientX: 200, clientY: 40 }] });
  onCanvas("touchmove", { changedTouches: [{ identifier: 1, clientX: 900, clientY: 40 }] });
  frac = roadWheel(Input.steer(DT60), 1.5);
  assert.ok(Math.abs(frac - 0.7) < 1e-9, `pinned expo 1.5, ref 60 at v 60: ${frac}`);
  // null unpins: the live source is read again.
  Input.setSteerExpo(null); Input.setSteerSpeedRef(null); Input.setSpeedStd(30);
  frac = roadWheel(Input.steer(DT60), 2);
  assert.ok(Math.abs(frac - 0.7) < 1e-9, `unpinned, source expo 2, ref 30 at v 30: ${frac}`);
});

test("J4: sample() clamps the brake level to [0, 1] like the throttle level", () => {
  const { Input } = boot();
  Input.reset();
  for (const lvl of [-0.5, 0.3, 1.7]) {
    Input.throttleLevel = () => lvl;
    Input.brakeLevel = () => lvl;
    const s = Input.sample(DT60);
    const want = Math.min(1, Math.max(0, lvl));
    assert.equal(s.throttleLevel, want, `throttle ${lvl}`);
    assert.equal(s.brakeLevel, want, `brake ${lvl}`);
  }
});
