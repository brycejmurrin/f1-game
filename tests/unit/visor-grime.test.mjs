// visor-grime.test.mjs — js/fx/visor-grime.js (#13573): the grime model (growth rates for solo, dry follow and wet
// spray; gravel splats), the 3-layer tear-off limit, AUTO, reset on session start, and the reduced-motion static
// paint (no peel animation, repaint only when the visible level moves). Driven in a VM with DOM/canvas stubs; a
// browser shot is the sign-off for the pixels. Steps stay capped at DT_MAX: a stint is many capped steps.
// Run: node --test tests/unit/visor-grime.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { boot, fakePad } from "../helpers/key-binds-rig.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/fx/visor-grime.js"), "utf8");
const CSS_SIZE = fs.readFileSync(path.join(ROOT, "js/render/shared/canvas-css-size.js"), "utf8");

function load(extra = {}) {
  const calls = { clear: 0, draw: 0, fill: 0 };
  const g2d = {
    globalAlpha: 1, fillStyle: "",
    clearRect: () => { calls.clear++; }, drawImage: () => { calls.draw++; }, fillRect: () => { calls.fill++; },
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    beginPath() {}, ellipse() {}, fill() {}, save() {}, restore() {}, translate() {}, rotate() {},
  };
  const canvas = () => ({ width: 0, height: 0, hidden: true, getContext: () => g2d, setAttribute() {}, addEventListener() {} });
  const body = { appended: [], appendChild(n) { this.appended.push(n); }, hasAttribute: (k) => k === "data-helmet-cam" };
  const store = {}, grime = canvas();
  const sandbox = {
    Math, Date, Object, setTimeout, clearTimeout,
    window: { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 },
    document: { body, documentElement: { clientWidth: 852, clientHeight: 393 }, createElement: () => Object.assign(canvas(), { textContent: "", disabled: false }), addEventListener() {} },
    GameStore: { store: { raw: (k) => store[k] ?? null, rawSet: (k, v) => { store[k] = v; } } },
    matchMedia: () => ({ matches: true }),
    Droplets: { lookupFxCanvas: () => grime },
    Log: { info() {} },
    VisorOptics: { ctx: () => null }, Input: { consumeTearOff: () => false, activeInputSource: () => "touch" }, GameAudio: { context: () => null }, DockLayout: {},
    ...extra,
  };
  vm.createContext(sandbox);
  vm.runInContext(CSS_SIZE + "\nthis.CanvasCssSize = CanvasCssSize;", sandbox, { filename: absSrc("js/render/shared/canvas-css-size.js") });
  vm.runInContext(SRC + "\nthis.VisorGrime = VisorGrime;", sandbox, { filename: absSrc("js/fx/visor-grime.js") });
  return { V: sandbox.VisorGrime, calls, store, grime, body };
}

/** Kick gravel onto the live visor until a hit lands and is painted. */
function dirty(V, player, reduced) {
  const from = V.stats().splats;
  player.offT = 1;
  for (let i = 0; i < 20 && V.stats().splats === from; i++) V.tick(0.1, true, 0, 40, reduced, { player });
  player.offT = 0;
  V.tick(0.016, true, 0, 0, reduced, { player });
}

/** Drive a model through `seconds` of capped steps. */
function run(m, seconds, inp) {
  const { V } = load();
  const dt = V.DT_MAX;
  for (let t = 0; t < seconds; t += dt) m.step(dt, inp);
  return m.stats();
}

test("growth: solo dry is slow, following in the dry is faster, wet spray is fastest", () => {
  const { V } = load();
  const solo = run(V.createModel(), 300, { dirtyMul: 1, rain: 0 }).grime;
  const follow = run(V.createModel(), 300, { dirtyMul: 0.75, rain: 0 }).grime;
  const spray = run(V.createModel(), 300, { dirtyMul: 0.75, rain: 0.8 }).grime;
  assert.ok(solo > 0 && solo < 0.12, "solo 5 min stays light: " + solo);
  assert.ok(follow > solo * 3, "dry follow outpaces solo: " + follow + " vs " + solo);
  assert.ok(spray > follow, "wet spray outpaces dry follow: " + spray + " vs " + follow);
  assert.ok(run(V.createModel(), 300, { dirtyMul: 1, rain: 0.8 }).grime > solo, "a wet road mists even alone");
});

test("a stint in traffic visibly dirties the visor (many capped steps, dt never above DT_MAX)", () => {
  const { V } = load();
  const m = V.createModel();
  assert.equal(m.step(5, { dirtyMul: 0.8 }), null);   // a 5 s hitch counts as one capped step
  assert.ok(m.stats().grime <= V.rate(V.follow(0.8), false) * V.DT_MAX + 1e-12);
  const st = run(m, 600, { dirtyMul: 0.8, rain: 0 });
  assert.ok(st.grime > 0.2, "10 min close behind a car: " + st.grime);
});

test("follow factor saturates and clean air is zero", () => {
  const { V } = load();
  assert.equal(V.follow(1), 0);
  assert.equal(V.follow(undefined), 0);
  assert.equal(V.follow(0.5), 1);
  assert.ok(V.follow(0.9) > 0 && V.follow(0.9) < 1);
});

test("gravel kick-up splats in the dry at speed only", () => {
  const { V } = load();
  const dry = run(V.createModel(), 2, { offTrack: true, vStd: 40, rain: 0 });
  assert.ok(dry.splats >= 4 && dry.grime > 0.1, JSON.stringify(dry));
  assert.equal(run(V.createModel(), 2, { offTrack: true, vStd: 5, rain: 0 }).splats, 0, "crawling off-track kicks nothing");
  assert.equal(run(V.createModel(), 2, { offTrack: true, vStd: 40, rain: 0.8 }).splats, 0, "wet gravel does not fling");
});

test("tear-off clears the grime, and only TEAR_LAYERS times per stint", () => {
  const { V } = load();
  const m = V.createModel();
  assert.equal(V.TEAR_LAYERS, 3);
  for (let i = 0; i < 3; i++) {
    m.splat(5);
    assert.ok(m.tearOff(true), "layer " + (i + 1));
    assert.equal(m.stats().grime, 0);
    assert.equal(m.stats().layers, 2 - i);
  }
  m.splat(5);
  assert.equal(m.tearOff(true), false, "no fourth film");
  assert.ok(m.stats().grime > 0);
});

test("the live visor tears one film per press and follows the rebound tear-off key", () => {
  const { Input, key, sb } = boot();
  const { V } = load({ Input, document: sb.document, Droplets: { lookupFxCanvas: () => null } });
  const player = { lap: 1 }, frame = () => V.tick(0.1, true, 0, 0, true, { player });
  frame();
  key("KeyV", true);
  key("KeyV", false);
  frame(); frame();
  assert.equal(V.stats().layers, 2, "default binding");
  assert.ok(Input.setKeyBinding("tearOff", 0, "Numpad8").ok);
  key("KeyV", true);
  key("KeyV", false);
  frame();
  assert.equal(V.stats().layers, 2, "old binding no longer tears");
  key("Numpad8", true);
  frame(); frame();
  assert.equal(V.stats().layers, 1, "new binding");
});

test("the peel runs PEEL_S and blocks a second tear mid-peel", () => {
  const { V } = load();
  const m = V.createModel();
  m.splat(3);
  assert.ok(m.tearOff(false));
  assert.equal(m.stats().peel, 0);
  assert.equal(m.tearOff(false), false, "mid-peel");
  for (let t = 0; t < V.PEEL_S + 0.05; t += 0.05) m.step(0.05, {});
  assert.equal(m.stats().peel, -1);
  assert.ok(m.tearOff(false));
});

test("AUTO tears past AUTO_AT, never below it, and stops at zero films", () => {
  const { V } = load();
  const off = V.createModel();
  off.splat(30); off.step(0.1, {});
  assert.equal(off.stats().layers, 3, "AUTO off never tears");
  const m = V.createModel({ auto: true });
  m.splat(Math.floor(V.AUTO_AT / 0.035) - 1);
  assert.equal(m.step(0.1, {}), null);
  let tears = 0;
  for (let i = 0; i < 10; i++) { m.splat(30); if (m.step(0.1, { reduced: true }) === "tear") tears++; }
  assert.equal(tears, 3);
  assert.equal(m.stats().layers, 0);
});

// #16174: key, pad and phone are one edge, so one rule covers all three.
const TEAR_PRESS = {
  key: () => { const h = boot(); return { h, press() { h.key("KeyV", true); h.key("KeyV", false); } }; },
  pad: () => {
    const h = boot(), hw = fakePad(h.sb, h.fire);
    h.Input.poll();
    assert.equal(h.Input.setPadBinding("tearOff", 0, 16).ok, true);
    return { h, press() { hw.press(16); h.Input.poll(); h.Input.poll(); hw.release(16); h.Input.poll(); } };
  },
  phone: () => { const h = boot(); return { h, press() { assert.equal(h.Input.remoteEvent("tearOff"), true); } }; },
};
for (const [device, make] of Object.entries(TEAR_PRESS)) {
  test(`one film per press from the ${device}; a press off the helmet view, paused or in an editor is dropped (#16174)`, () => {
    const { h, press } = make(), attrs = new Set();
    const document = Object.assign(Object.create(h.sb.document), { body: { hasAttribute: (k) => attrs.has(k) } });
    const { V } = load({ Input: h.Input, document, Droplets: { lookupFxCanvas: () => null } });
    const player = { lap: 1 }, frame = (dt = 0.016, on = true) => V.tick(dt, on, 0, 0, true, { player });
    const left = () => { frame(); frame(); return V.stats().layers; };
    frame();
    press();
    assert.equal(left(), 2, "one press, one film");
    press(); frame(0.016, false);
    assert.equal(left(), 2, "off the helmet view: dropped, not kept for later");
    press(); frame(0);
    assert.equal(left(), 2, "paused: dropped");
    for (const editor of ["data-dock-edit", "data-hud-arrange"]) {
      attrs.add(editor); press(); frame(); attrs.delete(editor);
      assert.equal(left(), 2, editor + ": dropped");
    }
    press();
    assert.equal(left(), 1, "and the next press tears");
  });
}

test("the button names the control in use, follows a rebind, and touch reads as before (#16174)", () => {
  let source = "touch", key = "V", codes = [null, null], placed = 0;
  const { V, body } = load({
    Input: { consumeTearOff: () => false, activeInputSource: () => source,
      padBindings: () => [{ id: "mirror", codes: [3, null] }, { id: "tearOff", codes }], padLabel: (c) => "PAD " + c },
    CamModes: { keyTip: (id) => (id === "tearOff" ? key : "wrong row") }, DockLayout: { placeTear: () => placed++ },
  });
  const player = { lap: 1 }, text = () => {
    for (let i = 0; i < 40; i++) V.tick(0.001, true, 0, 0, true, { player });
    return body.appended[0].textContent;
  };
  assert.equal(text(), "TEAR 3");
  const before = placed;
  source = "keyboard";
  assert.equal(text(), "TEAR 3 · V");
  assert.equal(placed, before + 1, "the box may have grown: placed again, once");
  key = "NUM 8";
  assert.equal(text(), "TEAR 3 · NUM\u00a08", "a rebound key, kept on one line");
  V.setAuto(true);
  assert.equal(text(), "TEAR 3 · AUTO · NUM\u00a08");
  V.setAuto(false);
  key = "";
  assert.equal(text(), "TEAR 3", "an unbound key has no hint");
  source = "controller";
  assert.equal(text(), "TEAR 3", "an unbound pad has no hint");
  codes = [null, 16];
  assert.equal(text(), "TEAR 3 · PAD\u00a016", "the second slot counts");
  source = "phone";
  assert.equal(text(), "TEAR 3");
});

test("filmsInView: the films left while the visor is up, null off it (#16174)", () => {
  const { V } = load(), player = { lap: 1 };
  assert.equal(V.filmsInView(), null, "before the first frame");
  V.tick(0.1, true, 0, 0, true, { player });
  assert.equal(V.filmsInView(), 3);
  for (let i = 0; i < 3; i++) V.tearOff();
  assert.equal(V.filmsInView(), 0);
  V.tick(0.1, false, 0, 0, true, { player });
  assert.equal(V.filmsInView(), null);
});

test("lap-0 restart with the same player rewinds race time (#16220 U3)", () => {
  const { V } = load();
  const p = { lap: 0, speed: 50, _dirtyAirMul: 0.8 };
  let raceT = 0;
  const G = () => ({ player: p, raceT });
  for (let i = 0; i < 300; i++) {
    raceT += 0.1;
    V.tick(0.1, true, 0, 0, false, G());
  }
  dirty(V, p, false);
  assert.ok(V.stats().grime > 0 || V.stats().splats > 0, "stint grime or splats");
  raceT = 0;
  V.tick(0.1, true, 0, 0, false, G());
  assert.ok(V.stats().grime < 0.001 && V.stats().splats === 0, "a restart must clear grime");
  assert.equal(V.stats().layers, 3);
});

test("reset on session start: a new player or a lap rewind restores clean films", () => {
  const { V } = load();
  const p1 = { lap: 3, speed: 50, _dirtyAirMul: 0.8 };
  V.tick(0.1, true, 0, 0, false, { player: p1 });
  for (let i = 0; i < 2000; i++) V.tick(0.1, true, 0, 0, false, { player: p1 });
  assert.ok(V.tearOff());
  assert.ok(V.stats().grime > 0 || V.stats().layers === 2);
  p1.lap = 0;   // restart
  V.tick(0.1, true, 0, 0, false, { player: p1 });
  assert.equal(V.stats().layers, 3);
  V.tearOff();
  V.tick(0.1, true, 0, 0, false, { player: { lap: 0, speed: 0 } });   // a new session's car
  assert.equal(V.stats().layers, 3);
  V.tearOff(); V.clear();
  assert.equal(V.stats().layers, 3, "race exit leaves a clean visor for the next session");
  assert.equal(V.stats().shown, false);
});

test("off the helmet view and in XR nothing shows and tear-off is refused", () => {
  const { V } = load({ XrSession: { isPresenting: () => true } });
  V.tick(0.1, true, 0, 0, false, { player: { lap: 0, speed: 0 } });
  assert.equal(V.stats().shown, false);
  assert.equal(V.tearOff(), false);
  const plain = load().V;
  plain.tick(0.1, false, 0, 0, false, { player: { lap: 0, speed: 0 } });
  assert.equal(plain.tearOff(), false);
  const paused = load().V, car = { lap: 0, speed: 0 };
  paused.tick(0, true, 0, 0, false, { player: car });   // dt 0: paused in helmet view
  assert.equal(paused.tearOff(), false, "a paused press spends no film");
  paused.tick(0.1, true, 0, 0, false, { player: car });
  assert.equal(paused.tearOff(), true);
});

test("reduced motion paints static: instant tear, and repaints only when the visible level moves", () => {
  const { V, calls } = load();
  const p = { lap: 1, speed: 0, _dirtyAirMul: 1 };
  dirty(V, p, true);
  const first = calls.clear;
  assert.ok(first > 0, "the splat painted");
  for (let i = 0; i < 50; i++) V.tick(0.1, true, 0, 0, true, { player: p });   // 5 s solo: grime moves < 1/64
  assert.equal(calls.clear, first, "no repaint while the level is static");
  assert.notEqual(V.paintKey(0.5, 0.4), V.paintKey(0.5, -1), "a running peel repaints");
  assert.ok(V.tearOff());
  assert.equal(V.stats().peel, -1, "no peel animation under reduced motion");
  assert.ok(V.fleckCount(1, true) <= V.fleckCount(1, false), "phones draw fewer flecks");
});

test("a clean visor hides the canvas and keeps the TEAR button; a splat or a peel shows the canvas", () => {
  const { V, grime, body } = load();
  const p = { lap: 1, speed: 0, _dirtyAirMul: 1 };
  V.tick(0.1, true, 0, 0, false, { player: p });
  const btn = body.appended[0];
  assert.equal(btn.id, "tear-off-btn");
  assert.deepEqual([grime.hidden, btn.hidden], [true, false], "clean");
  dirty(V, p, false);
  assert.deepEqual([grime.hidden, btn.hidden], [false, false], "after a splat");
  assert.ok(V.tearOff());
  V.tick(0.1, true, 0, 0, false, { player: p });
  assert.ok(V.stats().peel > 0 && V.stats().grime < 0.001, "mid-peel, already clean underneath");
  assert.deepEqual([grime.hidden, btn.hidden], [false, false], "during the peel");
  for (let i = 0; i < 5; i++) V.tick(0.1, true, 0, 0, false, { player: p });
  assert.deepEqual([grime.hidden, btn.hidden], [true, false], "clean again after the peel");
  dirty(V, p, false);
  V.tick(0.1, false, 0, 0, false, { player: p });
  assert.deepEqual([grime.hidden, btn.hidden], [true, true], "off the helmet view");
  V.tick(0.1, true, 0, 0, false, { player: p });
  assert.deepEqual([grime.hidden, btn.hidden], [false, false], "back on it, still dirty");
});

test("page size: read only in the settle window, a resize is picked up, and a DPR 3 phone gets a CSS-size canvas", () => {
  let reads = 0, w = 852, h = 393;
  const on = {};
  const window = { devicePixelRatio: 3, innerWidth: w, innerHeight: h, addEventListener: (t, f) => { on[t] = f; } };
  const base = load();
  const { V, grime } = load({ window, document: {
    body: base.body, createElement: () => Object.assign({}, base.grime, { textContent: "", disabled: false }), addEventListener() {},
    documentElement: { get clientWidth() { reads++; return w; }, get clientHeight() { reads++; return h; } },
  } });
  const p = { lap: 1, speed: 0, _dirtyAirMul: 1 }, ticks = (n) => { for (let i = 0; i < n; i++) V.tick(0.016, true, 0, 0, false, { player: p }); };
  ticks(60);
  assert.equal(reads, 0, "a clean visor needs no size");
  dirty(V, p, false);
  assert.deepEqual([grime.width, grime.height], [852, 393], "DPR 3 phone: canvas at CSS size");
  const settled = reads;
  ticks(60);
  assert.equal(reads, settled, "a stable size is not re-read");
  w = window.innerWidth = 393; h = window.innerHeight = 852; on.resize();
  ticks(1);
  assert.deepEqual([grime.width, grime.height], [393, 852], "the resize is picked up");
  ticks(29);
  const after = reads;
  assert.ok(after - settled <= 60, "at most 30 frames of width + height reads: " + (after - settled));
  ticks(60);
  assert.equal(reads, after, "and the reads stop");
});

test("AUTO persists under apex26.tearOffAuto", () => {
  const { V, store } = load();
  V.setAuto(true);
  assert.equal(store["apex26.tearOffAuto"], "1");
  assert.equal(load({ GameStore: { store: { raw: () => "1", rawSet() {} } } }).V.stats().auto, true);
});

test("the layout editors spend no film and toggle no AUTO; play still taps and holds (#14937)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const attrs = new Set(["data-helmet-cam"]), on = {}, placed = [];
  const body = { appended: [], appendChild(n) { this.appended.push(n); }, hasAttribute: (k) => attrs.has(k) };
  // The editor opened before the first helmet frame: its stand-in is adopted, not doubled.
  const standIn = { id: "tear-off-btn", hidden: false, setAttribute() {}, addEventListener: (k, f) => { on[k] = f; } };
  const document = { body, documentElement: { clientWidth: 852, clientHeight: 393 }, addEventListener() {},
    createElement: () => assert.fail("built a second button"), getElementById: (id) => (id === "tear-off-btn" ? standIn : null) };
  const { V } = load({ document, setTimeout, clearTimeout, Date, DockLayout: { placeTear: () => placed.push(1) } });
  const p = { lap: 1, speed: 0, _dirtyAirMul: 1 }, tick = () => V.tick(0.016, true, 0, 0, false, { player: p });
  const press = (ms) => { const e = { stopPropagation() {} }; on.pointerdown(e); t.mock.timers.tick(ms); on.pointerup(e); };
  const sprite = document.createElement; document.createElement = () => ({ getContext: () => null });
  tick(); document.createElement = sprite;
  assert.equal(body.appended.length, 0, "adopted");
  assert.equal(placed.length, 1, "the saved layout is applied to it");
  for (const editor of ["data-dock-edit", "data-hud-arrange"]) {
    attrs.add(editor);
    press(50); press(700);
    assert.equal(V.tearOff(), false);
    assert.deepEqual([V.stats().layers, V.stats().auto], [3, false], editor);
    attrs.delete(editor);
  }
  press(50);
  assert.equal(V.stats().layers, 2, "a tap tears");
  press(600);
  assert.deepEqual([V.stats().layers, V.stats().auto], [2, true], "a 600 ms hold toggles AUTO and tears nothing");
  // #16060: the ways a press ends other than a lift, a second finger, and the keyboard.
  const ev = (pointerId, detail) => ({ pointerId, detail, stopPropagation() {}, preventDefault() { this.stopped = true; } });
  const now = () => [V.stats().layers, V.stats().auto];
  document.createElement = () => ({ getContext: () => null });
  for (let i = 0; i < 40; i++) tick();   // the last film's peel ends
  on.pointerdown(ev(1)); on.pointerleave(ev(1)); t.mock.timers.tick(700); on.pointerup(ev(1));
  assert.deepEqual(now(), [2, true], "a drag off the button neither toggles AUTO nor tears");
  on.pointerdown(ev(1)); on.pointerdown(ev(2)); on.pointerup(ev(2)); on.pointercancel(ev(1)); t.mock.timers.tick(700);
  assert.deepEqual(now(), [2, true], "a second finger leaves no timer behind and ends nothing");
  on.click(ev(1, 1));
  assert.deepEqual(now(), [2, true], "the click after a pointer press is not a second tear");
  const down = ev(1); on.mousedown(down);
  assert.equal(down.stopped, true, "a press takes no focus");
  on.click(ev(undefined, 0));
  assert.deepEqual(now(), [1, true], "Enter on the focused button tears");
});
