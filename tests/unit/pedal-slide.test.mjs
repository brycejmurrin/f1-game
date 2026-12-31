/* pedal-slide.test.mjs — PEDAL SLIDE (#5996), measured through the real
 * hold-button listeners (js/input/hold-buttons.js + js/input/pedal-travel.js).
 *
 * A thumb on GAS slides onto BRAKE (the slide hand-off, #5575):
 *   INSTANT (shipped default): BRAKE arrives at 100 % at once.
 *   EASE: BRAKE arrives at PedalTravel.MIN and ramps to full over RAMP_PX of
 *         further travel; the ramp never falls back, and back on GAS it ramps again.
 * The steer arrows (no `easeIn`) keep the full-press arrival in both modes.
 *
 * Run: node --test tests/unit/pedal-slide.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");

// GAS is the lower box (y 200..300), BRAKE the upper one (y 100..200) at x 0..100.
function boot(mode, hitTest) {
  const els = new Map();
  function el(id, box) {
    const on = {};
    const e = {
      id, hidden: false, disabled: false, isConnected: true, parentElement: null,
      listenerOptions: new Map(),
      addEventListener(t, f, options) {
        (on[t] ||= []).push(f);
        this.listenerOptions.set(t, options);
      },
      fire(t, ev) { (on[t] || []).forEach((f) => f({ pointerId: 1, pointerType: "touch", isTrusted: true, preventDefault() {}, ...ev })); },
      setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => box,
      setBox(next) { box = next; },
      setPointerCapture() {}, releasePointerCapture() {},
    };
    els.set(id, e);
    return e;
  }
  el("gas", { left: 0, top: 200, width: 100, height: 100 });
  el("brake", { left: 0, top: 100, width: 100, height: 100 });
  el("left", { left: 0, top: 0, width: 100, height: 100 });
  el("right", { left: 100, top: 0, width: 100, height: 100 });
  const document = { getElementById: (id) => els.get(id) || null };
  if (hitTest) document.elementFromPoint = (x, y) => {
    for (const el of els.values()) {
      const { left, top, width, height } = el.getBoundingClientRect();
      if (x >= left && x < left + width && y >= top && y < top + height) return el;
    }
    return null;
  };
  const sb = { document, getComputedStyle: () => ({}), Math };
  vm.createContext(sb);
  for (const rel of ["js/input/pedal-travel.js", "js/input/hold-buttons.js"]) vm.runInContext(read(rel), sb, { filename: absSrc(rel) });
  const hb = sb.InputHoldButtons.create({ beforeReleaseAll() {}, slideEase: () => mode.v === "ease" });
  const lv = { gas: 0, brake: 0, left: 0, right: 0 };
  for (const id of ["gas", "brake"]) {
    hb.wireHold(id, () => {}, (l) => { lv[id] = l; }, { button: id, sibling: id === "gas" ? "brake" : "gas" });
  }
  hb.wireHold("left", () => {}, (l) => { lv.left = l; }, { button: "left", axis: "x", dir: -1, sibling: "right" });
  hb.wireHold("right", () => {}, (l) => { lv.right = l; }, { button: "right", axis: "x", dir: 1, sibling: "left" });
  return { els, lv, hb, PT: sb.PedalTravel };
}
// pointermove goes to whichever button holds the pointer; the landing button forwards it.
const move = (els, x, y) => els.get("gas").fire("pointermove", { clientX: x, clientY: y });

test("pedal touches cancel the native gesture while independent pointer holds keep driving", () => {
  const { els, lv } = boot({ v: "instant" });
  for (const id of ["gas", "brake", "left"]) {
    const button = els.get(id);
    let prevented = false;
    button.fire("touchstart", { preventDefault() { prevented = true; } });
    assert.equal(prevented, true, id);
    assert.equal(button.listenerOptions.get("touchstart")?.passive, false);
    assert.equal(lv[id], 0, "touchstart does not actuate " + id);
  }
  const gas = els.get("gas"), steer = els.get("left");
  let presses = 0;
  const preventDefault = () => { presses++; };
  gas.fire("pointerdown", { pointerId: 1, clientX: 50, clientY: 250, preventDefault });
  assert.equal(presses, 1, "the GAS press cancels its default (#14935 B5)");
  steer.fire("pointerdown", { pointerId: 2, clientX: 50, clientY: 50, preventDefault });
  assert.equal(presses, 2, "the arrow press cancels its default");
  assert.deepEqual([lv.gas, lv.left], [1, 1]);
  gas.fire("pointerup", { pointerId: 1 });
  assert.deepEqual([lv.gas, lv.left], [0, 1]);
  steer.fire("pointercancel", { pointerId: 2 });
  assert.equal(lv.left, 0);
});

test("INSTANT: sliding GAS onto BRAKE arrives at full brake (shipped behaviour)", () => {
  const { els, lv } = boot({ v: "instant" });
  els.get("gas").fire("pointerdown", { clientX: 50, clientY: 250 });
  assert.equal(lv.gas, 1);
  move(els, 50, 195);
  assert.equal(lv.brake, 1, "full press on arrival");
  assert.equal(lv.gas, 0, "GAS let go");
});

test("held absolute Brake measures pressure against its relocated bounds", () => {
  const { els, lv, PT } = boot({ v: "instant" }, true);
  const brake = els.get("brake");
  PT.setButtonProfile("brake", { sliderEdge: "bottom" });
  brake.fire("pointerdown", { clientX: 50, clientY: 150 });
  assert.equal(lv.brake, 0.5);
  brake.setBox({ left: 240, top: 200, width: 100, height: 80 });
  brake.fire("pointermove", { clientX: 290, clientY: 240 });
  assert.equal(lv.brake, 0.5, "the same fraction of the relocated Brake");
  brake.fire("pointermove", { clientX: 290, clientY: 260 });
  assert.equal(lv.brake, 0.75);
  brake.fire("pointerup", {});
  assert.equal(lv.brake, 0);
});

test("crossover follows the visible sibling after relocation and releases only the moved contact", () => {
  for (const hitTest of [true, false]) {
    const { els, lv, hb } = boot({ v: "instant" }, hitTest);
    const gas = els.get("gas"), brake = els.get("brake");
    gas.fire("pointerdown", { pointerId: 1, clientX: 50, clientY: 250 });
    gas.fire("pointerdown", { pointerId: 2, clientX: 50, clientY: 250 });
    brake.setBox({ left: 240, top: 100, width: 100, height: 100 });
    gas.fire("pointermove", { pointerId: 1, clientX: 50, clientY: 150 });
    assert.equal(lv.brake, 0, "the old Brake bounds no longer receive the contact");
    gas.fire("pointermove", { pointerId: 1, clientX: 290, clientY: 150 });
    assert.deepEqual([lv.gas, lv.brake], [1, 1], "second finger still holds Gas");
    assert.deepEqual(Array.from(hb.pointerCounts()), [1, 1, 0, 0]);
    // The window's capture-phase release can arrive before either button sees cancellation.
    hb.holdReleasePointer(1);
    brake.fire("pointercancel", { pointerId: 1 });
    assert.deepEqual([lv.gas, lv.brake], [1, 0]);
    gas.fire("pointerup", { pointerId: 2 });
    assert.deepEqual([lv.gas, lv.brake], [0, 0]);
    assert.deepEqual(Array.from(hb.pointerCounts()), [0, 0, 0, 0]);
  }
});

test("EASE: BRAKE arrives at the floor and ramps to full over RAMP_PX", () => {
  const { els, lv, PT } = boot({ v: "ease" });
  assert.equal(PT.RAMP_PX, 40);
  els.get("gas").fire("pointerdown", { clientX: 50, clientY: 250 });
  move(els, 50, 195);                       // crosses in at y 195
  assert.equal(lv.brake, PT.MIN, "arrives light, not 100 %");
  assert.equal(lv.gas, 0);
  move(els, 50, 175);                       // 20 px in
  assert.equal(lv.brake, 0.5);
  move(els, 50, 185);                       // back 10 px: the ramp never falls
  assert.equal(lv.brake, 0.5);
  move(els, 50, 150);                       // 45 px in: full
  assert.equal(lv.brake, 1);
  move(els, 50, 190);                       // ramp finished: stays full, no ease gesture
  assert.equal(lv.brake, 1);
  els.get("brake").fire("pointerup", {});
  assert.equal(lv.brake, 0);
});

test("EASE: sliding back onto GAS ramps the throttle in too", () => {
  const { els, lv, PT } = boot({ v: "ease" });
  els.get("brake").fire("pointerdown", { clientX: 50, clientY: 150 });
  assert.equal(lv.brake, 1, "a direct touch is still a full stamp");
  els.get("brake").fire("pointermove", { clientX: 50, clientY: 205 });
  assert.equal(lv.gas, PT.MIN);
  assert.equal(lv.brake, 0);
  els.get("brake").fire("pointermove", { clientX: 50, clientY: 225 });
  assert.equal(lv.gas, 0.5);
});

test("EASE leaves the steer arrows' slide arrival at full", () => {
  const { els, lv } = boot({ v: "ease" });
  els.get("left").fire("pointerdown", { clientX: 50, clientY: 50 });
  els.get("left").fire("pointermove", { clientX: 150, clientY: 50 });
  assert.equal(lv.right, 1);
});

test("the mode is read per slide: switching back to INSTANT restores the full press", () => {
  const mode = { v: "ease" };
  const { els, lv } = boot(mode);
  mode.v = "instant";
  els.get("gas").fire("pointerdown", { clientX: 50, clientY: 250 });
  move(els, 50, 195);
  assert.equal(lv.brake, 1);
});

test("last-touch cleanup preserves mouse, pen and keyboard holds and clears slid-away touch state", () => {
  const { els, lv, hb } = boot({ v: "instant" });
  const gas = els.get("gas"), brake = els.get("brake"), left = els.get("left");
  gas.fire("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 50, clientY: 250 });
  brake.fire("pointerdown", { pointerId: 2, pointerType: "pen", clientX: 50, clientY: 150 });
  left.fire("keydown", { code: "Space", stopPropagation() {} });
  left.fire("pointerdown", { pointerId: 3, clientX: 50, clientY: 50 });
  hb.holdReleaseAll(true, true);
  assert.deepEqual(lv, { gas: 1, brake: 1, left: 1, right: 0 });
  assert.deepEqual(Array.from(hb.pointerCounts()), [1, 1, 1, 0]);
  hb.holdReleaseAll();
  assert.deepEqual(lv, { gas: 0, brake: 0, left: 0, right: 0 });
  // A handed-off touch has decoration on its original control as well as a receiving contact.
  const appearance = {};
  for (const [id, el] of els) {
    el.setAttribute = (key, value) => { if (key === "data-slid") appearance[id] = value; };
    el.removeAttribute = key => { if (key === "data-slid") delete appearance[id]; };
  }
  gas.fire("pointerdown", { pointerId: 4, clientX: 50, clientY: 250 });
  gas.fire("pointermove", { pointerId: 4, clientX: 50, clientY: 150 });
  assert.deepEqual(appearance, { gas: "off", brake: "on" });
  hb.holdReleaseAll(true, true);
  assert.deepEqual(appearance, {});
  assert.deepEqual(lv, { gas: 0, brake: 0, left: 0, right: 0 });
  // Reused ids carry the new pointer type even when the preceding touch missed its lift.
  gas.fire("pointerdown", { pointerId: 4, clientX: 50, clientY: 250 });
  gas.fire("pointerdown", { pointerId: 4, pointerType: "mouse", button: 0, clientX: 50, clientY: 250 });
  hb.holdReleaseAll(true, true);
  assert.equal(lv.gas, 1);
  hb.holdReleasePointer(4);
  assert.equal(lv.gas, 0);
});

// #6305: a crossover applies the destination's configured response.
test("a tuned Instant arrow applies its own response on crossover; an untuned one stays full", () => {
  const { els, lv, PT } = boot({ v: "instant" });
  const left = els.get("left"), right = els.get("right");
  left.fire("pointerdown", { clientX: 50, clientY: 20 });
  left.fire("pointermove", { clientX: 150, clientY: 20 });
  assert.equal(lv.right, 1, "unconfigured Instant arrow keeps the full arrival");
  left.fire("pointermove", { clientX: 150, clientY: 60 });
  assert.equal(lv.right, 1);
  right.fire("pointerup", {});
  PT.setButtonProfile("right", { start: 25, end: 65, direction: "down", travel: 40 });
  right.fire("pointerdown", { pointerId: 2, clientX: 150, clientY: 20 });
  right.fire("pointermove", { pointerId: 2, clientX: 150, clientY: 60 });
  assert.equal(Math.round(lv.right * 100), 65, "direct touch: 25 % to 65 %");
  right.fire("pointerup", { pointerId: 2 });
  left.fire("pointerdown", { clientX: 50, clientY: 20 });
  left.fire("pointermove", { clientX: 150, clientY: 20 });
  assert.equal(Math.round(lv.right * 100), 25, "crossover starts at the configured start");
  left.fire("pointermove", { clientX: 150, clientY: 60 });
  assert.equal(Math.round(lv.right * 100), 65, "and slides to the configured end");
});

test("a saved hold target without a build time leaves the pedal crossover unchanged", () => {
  const results = [];
  for (const holdEnd of [undefined, 30]) {
    const { els, lv, PT } = boot({ v: "instant" });
    if (holdEnd != null) PT.setButtonProfile("brake", { holdEnd });
    els.get("gas").fire("pointerdown", { clientX: 50, clientY: 250 });
    move(els, 50, 195);
    const arrival = lv.brake;
    move(els, 50, 138);                     // 57 px up without lifting
    results.push([arrival, lv.brake]);
  }
  assert.deepEqual(results, [[1, 1], [1, 1]]);
});
