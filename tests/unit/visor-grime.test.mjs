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

const SRC = fs.readFileSync(path.join(ROOT, "js/fx/visor-grime.js"), "utf8");

function load(extra = {}) {
  const calls = { clear: 0, draw: 0, fill: 0 };
  const g2d = {
    globalAlpha: 1, fillStyle: "",
    clearRect: () => { calls.clear++; }, drawImage: () => { calls.draw++; }, fillRect: () => { calls.fill++; },
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    beginPath() {}, ellipse() {}, fill() {}, save() {}, restore() {}, translate() {}, rotate() {},
  };
  const canvas = () => ({ width: 0, height: 0, hidden: true, getContext: () => g2d, setAttribute() {}, addEventListener() {} });
  const body = { appended: [], appendChild(n) { this.appended.push(n); }, hasAttribute: () => true };
  const store = {};
  const sandbox = {
    Math, Date, Object, setTimeout, clearTimeout,
    window: { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 },
    document: { body, documentElement: { clientWidth: 852, clientHeight: 393 }, createElement: () => Object.assign(canvas(), { textContent: "", disabled: false }), addEventListener() {} },
    GameStore: { store: { raw: (k) => store[k] ?? null, rawSet: (k, v) => { store[k] = v; } } },
    matchMedia: () => ({ matches: true }),
    Droplets: { lookupFxCanvas: () => canvas() },
    Log: { info() {} },
    VisorOptics: { ctx: () => null }, Input: { keyAction: () => null }, GameAudio: { context: () => null },
    ...extra,
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC + "\nthis.VisorGrime = VisorGrime;", sandbox, { filename: absSrc("js/fx/visor-grime.js") });
  return { V: sandbox.VisorGrime, calls, store };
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
  V.tick(0.1, true, 0, 0, true, { player: p });
  const first = calls.clear;
  for (let i = 0; i < 50; i++) V.tick(0.1, true, 0, 0, true, { player: p });   // 5 s solo: grime moves < 1/64
  assert.equal(calls.clear, first, "no repaint while the level is static");
  assert.notEqual(V.paintKey(0.5, 0.4), V.paintKey(0.5, -1), "a running peel repaints");
  assert.ok(V.tearOff());
  assert.equal(V.stats().peel, -1, "no peel animation under reduced motion");
  assert.ok(V.fleckCount(1, true) <= V.fleckCount(1, false), "phones draw fewer flecks");
});

test("AUTO persists under apex26.tearOffAuto", () => {
  const { V, store } = load();
  V.setAuto(true);
  assert.equal(store["apex26.tearOffAuto"], "1");
  assert.equal(load({ GameStore: { store: { raw: () => "1", rawSet() {} } } }).V.stats().auto, true);
});
