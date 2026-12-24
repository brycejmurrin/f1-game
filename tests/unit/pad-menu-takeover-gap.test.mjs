// pad-menu-takeover-gap.test.mjs — controller menu navigation across a snapshot gap (#6269), a second pad's
// takeover press (#6255) and a same-origin lesson frame such as Learn › Chassis X-Ray (#6275).
// The production Input + InputPadMenu modules run in the key-binds VM rig (tests/helpers/key-binds-rig.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { menuRig, rawPad, setBtn, read } from "../helpers/key-binds-rig.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

function ringRig() {
  const h = menuRig();
  const root = h.sb.document.documentElement = { dataset: {} };
  let now = 0;
  h.sb.performance.now = () => now;
  h.tick = (ms = 16) => { now += ms; h.Input.poll(); };
  return { h, root };
}

test("#6269 a 16 ms empty Gamepad snapshot keeps the focus ring; grace expiry still clears it", () => {
  const { h, root } = ringRig();
  const pad = rawPad();
  let present = true;
  h.sb.navigator.getGamepads = () => (present ? [pad] : []);
  h.fire("gamepadconnected", { gamepad: pad });
  h.tick();
  setBtn(pad, 13, true); h.tick();
  setBtn(pad, 13, false); h.tick();
  assert.equal(root.dataset.gamepadNav, "on", "D-pad input shows the ring");
  present = false; h.tick();
  assert.equal(root.dataset.gamepadNav, "on", "one missing snapshot is not a lost controller");
  present = true; h.tick(); h.tick();
  assert.equal(root.dataset.gamepadNav, "on", "the idle controller recovers with the ring still on");
  const arrows = h.dispatched.filter((e) => e.key === "ArrowDown").length;
  setBtn(pad, 13, true); h.tick();
  assert.equal(h.dispatched.filter((e) => e.key === "ArrowDown").length, arrows + 1, "a fresh direction after the gap moves at once");
  setBtn(pad, 13, false); h.tick();
  present = false;
  for (let i = 0; i < 20; i++) h.tick();
  assert.equal(root.dataset.gamepadNav, undefined, "past the 250 ms grace the controller is gone and so is its ring");
});

test("#6269 a direction held across the gap is released, not repeated", () => {
  const { h } = ringRig();
  const pad = rawPad();
  let present = true;
  h.sb.navigator.getGamepads = () => (present ? [pad] : []);
  h.fire("gamepadconnected", { gamepad: pad });
  h.tick();
  setBtn(pad, 13, true); h.tick();
  const n = () => h.dispatched.filter((e) => e.key === "ArrowDown").length;
  assert.equal(n(), 1);
  present = false; h.tick();
  present = true; h.tick(100);
  assert.equal(n(), 2, "the held direction restarts as a fresh one after the gap, never on the old repeat clock");
});

test("#6255 a second controller's first Cross press activates the focused control", () => {
  const { h } = ringRig();
  const a = rawPad(), b = rawPad({ id: "DualSense Wireless Controller", index: 1 });
  h.sb.navigator.getGamepads = () => [a, b];
  h.fire("gamepadconnected", { gamepad: a });
  h.fire("gamepadconnected", { gamepad: b });
  h.tick();
  setBtn(a, 13, true); h.tick();
  setBtn(a, 13, false); h.tick();
  assert.equal(h.clicks, 0);
  setBtn(b, 0, true); h.tick();
  assert.equal(h.clicks, 1, "the takeover press is the fresh press it looks like");
  h.tick();
  assert.equal(h.clicks, 1, "held, it clicks once");
  setBtn(b, 0, false); h.tick();
  setBtn(b, 0, true); h.tick();
  assert.equal(h.clicks, 2);
});

test("#6255 a button already held on the other pad still needs a release after takeover", () => {
  const { h } = ringRig();
  const a = rawPad(), b = rawPad({ id: "DualSense Wireless Controller", index: 1 });
  h.sb.navigator.getGamepads = () => [a, b];
  h.fire("gamepadconnected", { gamepad: a });
  h.fire("gamepadconnected", { gamepad: b });
  h.tick();
  setBtn(a, 13, true); h.tick();
  setBtn(a, 13, false); h.tick();
  setBtn(b, 0, true); h.tick();   // takeover with Cross
  const clicks = h.clicks;
  setBtn(a, 0, true); h.tick();   // A takes back while B still holds Cross
  assert.equal(h.clicks, clicks + 1, "A's own fresh press clicks");
  setBtn(a, 0, false); h.tick();
  setBtn(b, 13, true); h.tick();  // B takes over with the D-pad while Cross is STILL held
  assert.equal(h.clicks, clicks + 1, "a held Cross on the new pad is not a fresh press");
  setBtn(b, 0, true); h.tick();  // still held, never released
  assert.equal(h.clicks, clicks + 1);
});

test("#6255 a pad first seen with Cross held never clicks until released", () => {
  const { h } = ringRig();
  const a = rawPad(), b = rawPad({ id: "DualSense Wireless Controller", index: 1 });
  let both = false;
  h.sb.navigator.getGamepads = () => (both ? [a, b] : [a]);
  h.fire("gamepadconnected", { gamepad: a });
  h.tick();
  setBtn(a, 13, true); h.tick();
  setBtn(a, 13, false); h.tick();
  setBtn(b, 0, true); both = true;
  h.fire("gamepadconnected", { gamepad: b });
  h.tick(); h.tick();
  assert.equal(h.clicks, 0, "a pad that arrives held is not a press");
});

// A same-origin lesson frame inside the active layer: the Learn dialog's iframe#learn-lab.
function frameRig() {
  const { h, root } = ringRig();
  const inner = { activeElement: null, documentElement: { dataset: {} }, listeners: {} };
  inner.addEventListener = (t, f) => { (inner.listeners[t] ||= []).push(f); };
  inner.removeEventListener = (t, f) => { inner.listeners[t] = (inner.listeners[t] || []).filter((g) => g !== f); };
  inner.defaultView = h.sb;
  const ctl = (tagName, extra = {}) => Object.assign({
    tagName, disabled: false, clicks: 0, events: [], ownerDocument: inner,
    getClientRects: () => [1], closest: () => null, getAttribute: () => null,
    focus() { inner.activeElement = this; }, scrollIntoView() {},
    click() { this.clicks++; },
    dispatchEvent(e) { this.events.push(e.type); return true; },
  }, extra);
  const opts = [{ disabled: false }, { disabled: false }, { disabled: false }];
  const controls = [
    ctl("BUTTON", { id: "expand" }),
    ctl("SELECT", { id: "input-layer", options: opts, selectedIndex: 0 }),
    ctl("INPUT", { id: "input-floor", type: "range", min: "0", max: "40", step: "1", value: "10" }),
    ctl("BUTTON", { id: "check" }),
    ctl("BUTTON", { id: "collapsed", getClientRects: () => [] }),
  ];
  inner.querySelectorAll = () => controls;
  inner.body = {};
  const frame = { tagName: "IFRAME", contentDocument: inner, focus() { h.sb.document.activeElement = frame; } };
  const back = { tagName: "BUTTON", id: "learn-close", disabled: false, matches: () => true, click() { h.clicks++; } };
  const layer = { id: "learn", tagName: "DIV", contains: () => true,
    querySelector: (sel) => (/iframe\[data-pad-scope\]/.test(sel) ? frame : null) };
  h.sb.MenuNav.activeLayer = () => layer;
  h.sb.UiLayers.top = () => layer;
  h.sb.document.activeElement = back;   // the outer Back button, where the seed/arrow used to land
  const pad = rawPad();
  h.sb.navigator.getGamepads = () => [pad];
  h.fire("gamepadconnected", { gamepad: pad });
  h.tick();
  const press = (i) => { setBtn(pad, i, true); h.tick(); setBtn(pad, i, false); h.tick(); };
  return { h, root, inner, controls, frame, back, press, pad };
}

// Hunt #7320 B8: padFrameScope runs once per physical nav press inside a lesson frame.
test("Hunt #7320 B8: one D-pad press resolves the lesson frame scope once", () => {
  const rig = frameRig();
  const layer = rig.h.sb.MenuNav.activeLayer();
  let scopeQueries = 0;
  const baseQs = layer.querySelector;
  layer.querySelector = (sel) => {
    if (typeof sel === "string" && sel.includes("iframe[data-pad-scope]")) scopeQueries++;
    return baseQs.call(layer, sel);
  };
  const before = scopeQueries;
  rig.press(13);
  assert.equal(scopeQueries - before, 1, "padFrameScope must not run twice on one nav press");
});

test("#6275 D-pad and Cross walk the lesson frame's own controls, not the parent's Back", () => {
  const { h, root, inner, controls, press } = frameRig();
  const outer = h.dispatched.length;
  press(13);
  assert.equal(inner.activeElement, controls[0], "D-pad Down enters the lesson");
  assert.equal(inner.documentElement.dataset.gamepadNav, "on", "the ring shows inside the lesson");
  assert.equal(root.dataset.gamepadNav, "on");
  press(13);
  assert.equal(inner.activeElement, controls[1]);
  press(15);
  assert.equal(controls[1].selectedIndex, 1, "Right steps the focused select's value");
  assert.deepEqual(controls[1].events, ["input", "change"]);
  press(13);
  assert.equal(inner.activeElement, controls[2]);
  press(15);
  assert.equal(controls[2].value, "11", "Right steps the focused slider");
  press(13); press(13);
  assert.equal(inner.activeElement, controls[3], "the last visible control; a collapsed one is skipped");
  press(0);
  assert.equal(controls[3].clicks, 1, "Cross clicks the lesson's focused control");
  assert.equal(h.clicks, 0, "and never the parent's Back");
  press(12);
  assert.equal(inner.activeElement, controls[2], "Up walks back");
  assert.equal(h.dispatched.length, outer, "no arrow reached the parent page");
});

test("#6275 a control touched inside the lesson takes the next D-pad press", () => {
  const { h, inner, controls, press } = frameRig();
  inner.activeElement = controls[1];   // the Drawing layer select, touched
  press(15);
  assert.equal(controls[1].selectedIndex, 1);
  assert.equal(h.clicks, 0);
});

test("#6275 a touch inside the lesson clears the ring there and in the parent", () => {
  const { root, inner, press } = frameRig();
  press(13);
  (inner.listeners.pointerdown || []).forEach((f) => f({ isTrusted: true }));
  assert.equal(inner.documentElement.dataset.gamepadNav, undefined);
  assert.equal(root.dataset.gamepadNav, undefined);
});

test("#6275 the paired phone's arrows and SELECT use the lesson route too", () => {
  const { h, inner, controls } = frameRig();
  const r = vm.runInContext("InputPadMenu", h.sb).create({ btnDown: () => false, btnEdge: () => false, nowMs: () => 0, getPadAxisMap: () => ({}) });
  r.remoteNav("down");
  assert.equal(inner.activeElement, controls[0]);
  r.remoteNav("down");
  r.activate((el) => el.id === "never");
  assert.equal(controls[1].clicks, 1);
  assert.equal(h.clicks, 0);
});

test("#6275 a lesson frame with nothing to walk yet leaves the D-pad to the parent", () => {
  const { h, inner, press } = frameRig();
  inner.querySelectorAll = () => [];   // still loading
  press(13);
  assert.equal(h.dispatched.at(-1)?.key, "ArrowDown", "the arrow reaches the parent page");
  press(0);
  assert.equal(h.clicks, 1, "Cross clicks the parent's focused Back");
});

test("#6275 Learn marks its lesson frame as a pad scope", () => {
  assert.match(read("js/ui/learn-door.js"), /frame\.dataset\.padScope = /);
  assert.match(read("learn/sandbox.css"), /:root\[data-gamepad-nav="on"\] :focus/);
});

// #7368 B1 — InputPadMenu.isDestructive, the phone SELECT guard: DESTRUCTIVE_RE is /i, so a camelCase id
// glued the keyword to a letter and never matched.
const dctx = vm.createContext({});
loadDom(dctx);
vm.runInContext(read("js/input/pad-menu.js"), dctx, { filename: absSrc("js/input/pad-menu.js") });
const { isDestructive } = vm.runInContext("InputPadMenu", dctx);
const el = (o) => ({ tagName: "BUTTON", getAttribute: () => null, ...o });

test("#7368 B1: camelCase ids, classes and names with a destructive keyword count", () => {
  for (const id of ["resetAll", "btnDeleteSave", "clearData", "doReset", "importBackup2"])
    assert.equal(isDestructive(el({ id })), true, id);
  assert.equal(isDestructive(el({ className: "row wipeSaves" })), true, "class");
  assert.equal(isDestructive(el({ name: "forgetPhone" })), true, "name");
});

test("words that only contain a keyword stay safe; the explicit opt-out still wins", () => {
  for (const id of ["preset", "presetPicker", "clearanceBar", "deliveryMode", "importantNote"])
    assert.equal(isDestructive(el({ id })), false, id);
  assert.equal(isDestructive(el({ id: "resetAll", dataset: { destructive: "false" } })), false);
  assert.equal(isDestructive(el({ id: "x", textContent: "RESET ALL" })), true, "visible text still matches");
});

// #10296 m1: padNavPoll with no UiLayers global. `top()` absent reads as undefined; the seed layer is stored as
// null, so an un-normalised compare re-seeded on EVERY poll and a held D-pad direction fired an arrow per frame.
test("#10296 m1 with no UiLayers global a held direction seeds once and waits for the repeat delay", () => {
  const dispatched = [];
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, String, RegExp,
    addEventListener() {}, removeEventListener() {},
    document: { activeElement: null, body: {}, documentElement: { dataset: {} },
      dispatchEvent: (e) => { dispatched.push(e); return true; }, querySelectorAll: () => [] },
  };
  sb.Event = class { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } };
  sb.KeyboardEvent = class extends sb.Event {};
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/input/pad-menu.js"), ctx, { filename: absSrc("js/input/pad-menu.js") });
  assert.equal(vm.runInContext("typeof UiLayers", ctx), "undefined", "the rig has no UiLayers global");
  let now = 0;
  const pad = { mapping: "standard", buttons: [], axes: [0, 0, 0, 0] };
  const menu = vm.runInContext("InputPadMenu", ctx).create({
    btnDown: (p, i) => !!p.buttons[i], btnEdge: () => false, nowMs: () => now,
    getPadAxisMap: () => ({ steer: 0, steerInvert: 1 }),
  });
  pad.buttons[13] = true;   // D-pad down, held
  const downs = () => dispatched.filter((e) => e.key === "ArrowDown").length;
  menu.poll(pad);
  assert.equal(downs(), 1, "the first poll moves once");
  for (let i = 0; i < 10; i++) { now += 16; menu.poll(pad); }
  assert.equal(downs(), 1, "160 ms of held polls stay on the first-repeat clock: the seed did not re-fire");
  now += 450; menu.poll(pad);
  assert.equal(downs(), 2, "past the delay the held direction repeats");
});

// #14759 — screens the pad could not reach: LEARN's drill cards, a WATCH replay and a lesson's own page.
// The real DrillCard over mini-dom, in a race with no layer open.
function cardRig() {
  const { h } = ringRig();
  const layer = { on: null }, dom = makeDom();
  h.sb.document = dom.document;
  h.sb.document.hidden = false;
  h.sb.UiLayers = { anyOpen: () => !!layer.on, navOpen: () => !!layer.on, top: () => layer.on, inRace: () => true };
  h.sb.MenuNav = { activeLayer: () => layer.on, FOCUSABLE: "button" };
  vm.runInContext(read("js/learn-drills/drill-card.js"), h.sb, { filename: absSrc("js/learn-drills/drill-card.js") });
  const card = vm.runInContext("DrillCard", h.sb), log = [];
  const pad = rawPad();
  h.sb.navigator.getGamepads = () => [pad];
  h.fire("gamepadconnected", { gamepad: pad });
  h.tick();
  const press = (i) => { setBtn(pad, i, true); h.tick(); setBtn(pad, i, false); h.tick(); };
  const focus = () => dom.document.activeElement?.id;
  const brief = () => { card.brief.show({ id: "probe", brief: { title: "Probe", goal: "g", steps: ["s"], scoring: "p", tiers: { bronze: "1", silver: "2", gold: "3" } } },
    null, { mode: "start", start: () => log.push("start"), back: () => log.push("back") }); h.tick(); h.tick(450); };
  const result = (wait = 450) => { card.show({ title: "Probe", value: 1, unit: "m", medal: "gold" },
    { retry: () => log.push("retry"), back: () => log.push("back"), next: { label: "NEXT", run: () => log.push("next") } }); h.tick(); if (wait) h.tick(wait); };
  return { h, dom, layer, card, log, pad, press, focus, brief, result };
}

test("#14759 the briefing card: D-pad moves, A presses the focused button, B is BACK", () => {
  const r = cardRig();
  r.brief(); r.press(15);
  assert.equal(r.focus(), "drill-brief-back");
  r.press(14);
  assert.equal(r.focus(), "drill-brief-start");
  r.press(0);
  assert.deepEqual(r.log, ["start"]);
  r.brief(); r.press(15); r.press(0);
  r.brief(); r.press(1);
  assert.deepEqual(r.log, ["start", "back", "back"]);
});

test("#14759 the result card: every button is reachable, and B goes back to the lesson", () => {
  const r = cardRig();
  r.result(); r.press(0);
  r.result(); r.press(13); r.press(0);
  r.result(); r.press(13); r.press(13); r.press(13); r.press(0);
  r.result(); r.press(1);
  assert.deepEqual(r.log, ["retry", "next", "back", "back"]);
});

test("#14759 pedals drive with no card up, stop under one, and the press that starts the drill is not gas", () => {
  const r = cardRig();
  setBtn(r.pad, 7, true); r.h.tick();
  assert.equal(r.h.Input.throttle(), true, "no card: RT is gas");
  r.brief(); r.h.tick();
  assert.equal(r.h.Input.throttle(), false, "the card holds the car");
  setBtn(r.pad, 7, false); r.h.tick();
  setBtn(r.pad, 0, true); r.h.tick(); r.h.tick();
  assert.deepEqual(r.log, ["start"]);
  assert.equal(r.h.Input.throttle(), false, "A is still down from START");
  setBtn(r.pad, 0, false); r.h.tick(); setBtn(r.pad, 0, true); r.h.tick();
  assert.equal(r.h.Input.throttle(), true, "a fresh A press is gas again");
});

test("#14759 a direction still held from the corner does not move the result card's focus", () => {
  const r = cardRig();
  setBtn(r.pad, 15, true); r.h.tick();
  r.result(); r.h.tick(); r.h.tick(600);
  assert.equal(r.focus(), "drill-card-retry");
  setBtn(r.pad, 15, false); r.h.tick(); r.press(15);
  assert.equal(r.focus(), "drill-card-next");
});

test("#14759 a late brake or gas tap as the result card appears does not press it", () => {
  const r = cardRig();
  r.result(0); r.press(1); r.press(0);
  assert.deepEqual(r.log, []);
  r.h.tick(450); r.press(1);
  assert.deepEqual(r.log, ["back"]);
});

test("#14759 the pause menu over a card owns the pad; the card takes it back on resume", () => {
  const r = cardRig();
  r.brief(); r.h.tick();
  const resume = r.dom.document.createElement("button"); let resumed = 0;
  resume.addEventListener("click", () => resumed++);
  r.dom.document.body.append(resume);
  r.layer.on = { id: "pausemenu", contains: () => true, querySelector: () => null };
  resume.focus(); r.h.tick(); r.press(0);
  assert.equal(resumed, 1);
  assert.deepEqual(r.log, [], "the card under the menu is not pressed");
  r.layer.on = null; r.h.tick(); r.h.tick(450);
  assert.equal(r.focus(), "drill-brief-start", "focus returns to the card");
  r.press(0);
  assert.deepEqual(r.log, ["start"]);
});

test("#14759 a paired phone walks and presses the cards too", () => {
  const r = cardRig();
  r.brief();
  r.h.Input.remoteEvent("navRight");
  assert.equal(r.focus(), "drill-brief-back");
  r.h.Input.remoteEvent("navSelect");
  r.result(); r.h.Input.remoteEvent("navBack");
  assert.deepEqual(r.log, ["back", "back"]);
  r.brief();
  assert.equal(r.h.Input.remoteEvent("shiftUp"), false, "no drive edge under a card");
});

test("#14759 a WATCH replay takes the pad's play, event, speed and driver presses, not CAMERA or Start", () => {
  const r = cardRig(), seen = [];
  let live = true;
  // The real event path: a taken press is a cancelled one (dispatchEvent returns false).
  r.h.sb.dispatchEvent = (e) => { if (e.type !== "apexreplaypad" || !live || !["ok", 14, 15, 12, 13, 4, 5].includes(e.button)) return true; seen.push(e.button); return false; };
  for (const b of [0, 14, 15, 12, 13, 4, 5]) r.press(b);
  assert.deepEqual(seen, ["ok", 14, 15, 12, 13, 4, 5]);
  assert.equal(r.h.Input.consumeShiftUp(), false, "a taken press is no gear shift");
  r.press(8);
  assert.equal(r.h.Input.consumeCameraCycle(), true, "the camera button still cycles");
  r.press(9);
  assert.equal(seen.length, 7);
  live = false; r.press(5);
  assert.equal(r.h.Input.consumeShiftUp(), true, "a refused press stays the car's");
  live = true;
  r.h.Input.setPadBinding("camera", 0, 0); r.press(0);
  assert.equal(seen.length, 7, "A rebound to CAMERA stays the camera's");
  r.brief(); r.press(5);
  assert.equal(seen.length, 7, "a menu owns the pad");
});

test("#14759 a wheel with no standard mapping still plays a WATCH replay and changes driver", () => {
  const r = cardRig(), seen = [];
  r.pad.mapping = ""; r.h.tick();
  r.h.sb.dispatchEvent = (e) => { if (e.type !== "apexreplaypad") return true; seen.push(e.button); return false; };
  for (const b of [0, 4, 5, 14]) r.press(b);
  assert.deepEqual(seen, ["ok", 4, 5, -1]);
});

test("#14759 LT/RT page the open lesson, and the parent page with no lesson", () => {
  const { h, inner, controls, frame, press } = frameRig();
  const rect = (top) => () => ({ top: top - inner.scrollingElement.scrollTop, bottom: top + 20 - inner.scrollingElement.scrollTop });
  let y = 0;
  inner.scrollingElement = { clientHeight: 200, scrollHeight: 475, get scrollTop() { return y; }, set scrollTop(v) { y = Math.max(0, Math.min(275, v)); } };
  controls.forEach((c, i) => { c.getBoundingClientRect = rect(i * 100); });
  controls[0].focus();
  const outer = h.dispatched.length;
  press(7);
  assert.equal(y, 180, "RT is just under a screenful");
  assert.equal(inner.activeElement, controls[2], "focus travels onto the page in view");
  press(7); press(7);
  assert.equal(y, 275, "the end of the text is reachable");
  press(6); press(6);
  assert.equal(y, 0);
  assert.equal(h.dispatched.length, outer, "the page behind the lesson never pages");
  frame.contentDocument = null;
  press(7);
  assert.equal(h.dispatched.at(-1).key, "PageDown");
});
