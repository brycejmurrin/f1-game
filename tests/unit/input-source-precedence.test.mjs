/* input-source-precedence.test.mjs — #7928 member 1 (#7509 Ph1): the six device chains, pinned.
 *
 * Input has three live sources a driver can hold at once: the keyboard, a gamepad and a paired phone
 * (remoteSample). Who wins is spread over steerNow(), throttle()/braking() and throttleLevel()/brakeLevel()
 * in js/input/input.js. This file pins the CURRENT winner of each chain so the later single ordered list
 * (#7509 Ph7) proves it kept the order. A failure here is a behaviour change, not a stale number.
 *
 *   1 steer          keyboard held wins over the pad and the phone
 *   2 steer          phone stick > pad stick (keyboard released) — D3 A flip; was pad > phone
 *   3 throttle()     any one source is enough
 *   4 braking()      any one source is enough
 *   5 throttleLevel  keyboard (full) > phone > pad
 *   6 brakeLevel     keyboard (full) > phone > pad
 *
 * Run: node --test tests/unit/input-source-precedence.test.mjs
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
  const els = new Map(), byId = (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); };
  const el = () => ({ on: {}, addEventListener(t, f) { (this.on[t] ||= []).push(f); }, removeEventListener() {}, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }), setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
  const sb = { Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, Event,
    performance: { now: () => clock.t }, navigator: { getGamepads: () => state.pads }, screen: {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {}, dispatchEvent() {}, setTimeout: () => 0, clearTimeout() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { addEventListener(t, f) { (listeners[t] ||= []).push(f); }, removeEventListener() {}, getElementById: byId, querySelector: el, querySelectorAll: () => [], hidden: false, body: el() } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el());
  const pad = { id: "pad", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 20 }, () => ({ pressed: false, value: 0 })) };
  const step = () => { clock.t += 17; Input.poll(); };
  const key = (code, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: code, code, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  const connect = () => { state.pads = [pad]; (listeners.gamepadconnected || []).forEach((fn) => fn({ gamepad: pad })); step(); };
  const phone = (o) => { clock.t += 17; Input.remoteSample({ source: "phone", thr: 0, brk: 0, ...o }); };
  // A finger landing on (or leaving) an on-screen button, through the button's own listeners.
  const touch = (id, down) => (byId(id).on[down ? "pointerdown" : "pointerup"] || [])
    .forEach((f) => f({ pointerId: 5, pointerType: "touch", clientX: 150, clientY: 150, preventDefault() {} }));
  const AX = Input.getPadAxisMap();
  return { Input, pad, step, key, connect, phone, touch, AX, state };
}

// Pad: a stick deflection and a trigger, through the pad's own axis map. The pad is polled between writes.
const padStick = (h, v) => { h.pad.axes[h.AX.steer] = v; h.step(); };
const padTrig = (h, which, v) => { h.pad.axes[h.AX[which]] = v; h.pad.buttons[which === "throttle" ? 7 : 6] = { pressed: v > 0.5, value: v }; h.step(); };

test("steer 1: a held keyboard key beats a deflected pad stick and a phone stick", () => {
  const h = boot(); h.connect();
  padStick(h, 0.9);
  const padOnly = h.Input.steer(0.016);
  assert.ok(padOnly > 0.3, "precondition: the pad stick steers right (" + padOnly + ")");
  // The phone points the same way as the pad, so a left key is the only source
  // that can go negative. (Both-active used to read as the pad here; that
  // comparison is row 2, and it now belongs to the phone.)
  h.phone({ steer: 0.7 });
  h.key("ArrowLeft", true);
  for (let i = 0; i < 40; i++) { h.step(); h.phone({ steer: 0.7 }); }
  assert.ok(h.Input.steer(0.016) < 0, "the held left key wins over the pad and the phone");
  h.key("ArrowLeft", false);
});

test("steer 2: a phone stick beats a pad stick when no key is held", () => {
  const h = boot(); h.connect();
  padStick(h, 0.9);
  const padOnly = h.Input.steer(0.016);
  assert.ok(padOnly > 0.3, "precondition: the pad stick alone steers right (" + padOnly + ")");
  h.phone({ steer: -0.8 });
  assert.ok(h.Input.steer(0.016) < -0.3, "the phone's left stick wins over the pad's right stick");
  h.phone({});
  assert.ok(h.Input.steer(0.016) > 0.3, "released, the pad steers again");
});

test("steer: a centered phone stick does not hide a deflected pad", () => {
  const h = boot(); h.connect();
  padStick(h, 0.9);
  h.phone({ steer: 0 });
  const rested = h.Input.steer(0.016);
  assert.ok(rested > 0.3, "steer 0 is a present axis, and the pad still steers (" + rested + ")");
  h.phone({ steer: -0.8 });
  assert.ok(h.Input.steer(0.016) < -0.3, "past the 0.05 dead zone the phone takes the pad's slot");
  padStick(h, 0);
  h.phone({ steer: 0 });
  assert.ok(Math.abs(h.Input.steer(0.016)) < 0.05, "with the pad quiet the resting phone still claims the wheel");
});

test("steer: a centered phone keeps the wheel from a held on-screen arrow (#14935 C4)", () => {
  const h = boot();
  h.Input.setSteerMode("buttons");
  h.touch("btn-steer-right", true);
  const settle = (sample) => { let s = 0; for (let i = 0; i < 60; i++) { h.step(); if (sample) h.phone(sample); s = h.Input.steer(0.016); } return s; };
  const arrow = settle(null);
  assert.ok(arrow > 0.5, "precondition: the arrow alone steers right (" + arrow + ")");
  assert.equal(settle({ steer: 0 }), 0, "the resting phone claims the wheel over the arrow");
  assert.ok(settle({ steer: -0.8 }) < -0.3, "and steers once it moves");
});

test("steer: a releasing key still beats an engaged phone while the pad is quiet", () => {
  const h = boot();
  h.key("ArrowRight", true);
  let held = 0;
  for (let i = 0; i < 80 && held <= 0.5; i++) held = h.Input.steer(0.016);
  assert.ok(held > 0.5, "precondition: a held key is past half lock (" + held + ")");
  h.key("ArrowRight", false);
  h.phone({ steer: -0.8 });
  const releasing = h.Input.steer(0.016);
  assert.ok(releasing > 0.3, "the release ramp stays ahead of the phone (" + releasing + ")");
  h.connect();
  padStick(h, 0.9);
  h.phone({ steer: -0.8 });
  assert.ok(h.Input.steer(0.016) < -0.3, "with the pad also live, the phone takes the wheel from the ramp");
});

test("throttle 3 / brake 4: each of the three sources alone is enough", () => {
  for (const [what, fn, go, stop] of [
    ["throttle", "throttle", (h) => h.key("ArrowUp", true), (h) => h.key("ArrowUp", false)],
    ["brake", "braking", (h) => h.key("ArrowDown", true), (h) => h.key("ArrowDown", false)],
  ]) {
    const h = boot(); h.connect();
    assert.equal(h.Input[fn](), false, what + ": idle");
    go(h); assert.equal(h.Input[fn](), true, what + ": keyboard"); stop(h); assert.equal(h.Input[fn](), false, what + ": key released");
    padTrig(h, what, 1); assert.equal(h.Input[fn](), true, what + ": pad"); padTrig(h, what, 0);
    assert.equal(h.Input[fn](), false, what + ": pad released");
    h.phone(what === "throttle" ? { thr: 1 } : { brk: 1 }); assert.equal(h.Input[fn](), true, what + ": phone");
  }
});

test("throttleLevel 5 / brakeLevel 6: keyboard is full travel and beats phone, phone beats pad", () => {
  for (const [what, lvl, keyCode, phoneKey] of [["throttle", "throttleLevel", "ArrowUp", "thr"], ["brake", "brakeLevel", "ArrowDown", "brk"]]) {
    const h = boot(); h.connect();
    padTrig(h, what, 0.9);
    const padOnly = h.Input[lvl]();
    assert.ok(padOnly > 0.5 && padOnly <= 1, what + ": precondition: the pad reports travel (" + padOnly + ")");
    h.phone({ [phoneKey]: 0.7 });
    const withPhone = h.Input[lvl]();
    assert.ok(withPhone > 0 && Math.abs(withPhone - padOnly) > 1e-6, what + ": the phone's own travel replaces the pad's (" + withPhone + " vs " + padOnly + ")");
    h.key(keyCode, true);
    assert.equal(h.Input[lvl](), 1, what + ": the keyboard is always full travel, over phone and pad");
    h.key(keyCode, false);
    assert.equal(h.Input[lvl](), withPhone, what + ": released, the phone is back on top");
  }
});
