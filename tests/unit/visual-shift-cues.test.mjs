// visual-shift-cues.test.mjs — edge cue mapping, defaults, toggle, reduced motion class.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function boot({ hapticsSupported = false, stored, reducedMotion = false, counts = null } = {}) {
  const data = {};
  const store = {
    getStored(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : undefined; },
    get(k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
    set(k, v) { data[k] = v; },
  };
  if (stored !== undefined) data.visualShiftCues = stored;
  const GameStore = { store };
  const classList = { _c: new Set(), add(...a) { a.forEach((x) => this._c.add(x)); }, remove(...a) { a.forEach((x) => this._c.delete(x)); },
    toggle(n, on) { if (on) this._c.add(n); else this._c.delete(n); }, contains(n) { return this._c.has(n); } };
  const edges = {};
  const el = (cls) => {
    const node = { classList: { _c: new Set(), add(...a) { a.forEach((x) => this._c.add(x)); }, remove(...a) { a.forEach((x) => this._c.delete(x)); },
      toggle(n, on) { if (counts) counts.toggle++; if (on) this._c.add(n); else this._c.delete(n); }, contains(n) { return this._c.has(n); } },
    dataset: {}, style: {}, hidden: false, setAttribute() {}, appendChild(c) { return c; }, children: [] };
    if (cls) node.className = cls;
    return node;
  };
  let root = null;
  const body = { appendChild(n) { root = n; }, classList };
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Date, performance: { now: () => 1000 },
    store,
    GameStore,
    Input: { hapticsSupported: () => hapticsSupported },
    TitleFx: { mode: () => sb._motionMode },
    document: {
      createElement(tag) {
        if (tag === "div") {
          const n = el();
          n.appendChild = (c) => { n.children.push(c); return c; };
          n.id = "visual-shift-cues";
          return n;
        }
        return el("vsc-edge");
      },
      documentElement: { dataset: reducedMotion ? { motion: "reduce" } : {} },
      body,
    },
    window: { matchMedia: () => { if (counts) counts.matchMedia++; return { matches: reducedMotion, addEventListener() {}, addListener() {} }; } },
  };
  sb.window = sb;
  sb._motionMode = reducedMotion ? "reduce" : "on";
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/ui/visual-shift-cues.js"), ctx, { filename: absSrc("js/ui/visual-shift-cues.js") });
  const VisualShiftCues = vm.runInContext("VisualShiftCues", ctx);
  return { VisualShiftCues, store, data, getRoot: () => root, docData: sb.document.documentElement.dataset,
    setMotionMode: (mode) => { sb._motionMode = mode; } };
}

test("cueFromRumble maps haptic channels to edge cues only for kerb, lockup, wall", () => {
  const { VisualShiftCues } = boot();
  assert.equal(VisualShiftCues.cueFromRumble("kerb"), "kerb");
  assert.equal(VisualShiftCues.cueFromRumble("brake"), "lockup");
  assert.equal(VisualShiftCues.cueFromRumble("handles"), "wall");
  assert.equal(VisualShiftCues.cueFromRumble("throttle"), null);
  assert.equal(VisualShiftCues.cueFromRumble(undefined), null);
});

test("default enabled only when haptics are unavailable", () => {
  const { VisualShiftCues } = boot({ hapticsSupported: false });
  assert.equal(VisualShiftCues.defaultEnabled(true), false);
  assert.equal(VisualShiftCues.defaultEnabled(false), true);
  assert.equal(VisualShiftCues.resolveEnabled(undefined, false), true);
  assert.equal(VisualShiftCues.resolveEnabled(undefined, true), false);
  const withPad = boot({ hapticsSupported: true });
  assert.equal(withPad.VisualShiftCues.enabled(), false);
});

test("toggle persistence overrides default", () => {
  const { VisualShiftCues, store } = boot({ hapticsSupported: true });
  assert.equal(VisualShiftCues.enabled(), false);
  VisualShiftCues.setEnabled(true);
  assert.equal(store.getStored("visualShiftCues"), true);
  assert.equal(VisualShiftCues.enabled(), true);
  VisualShiftCues.setEnabled(false);
  assert.equal(VisualShiftCues.enabled(), false);
});

test("onRumble stamps kerb on bottom edge; upshift hits left and right", () => {
  const { VisualShiftCues, getRoot } = boot({ hapticsSupported: false });
  VisualShiftCues.onRumble(0.3, 90, "kerb");
  const root = getRoot();
  assert.ok(root, "overlay mounts");
  const bottom = root.children.find((c) => c.className.includes("vsc-bottom"));
  assert.ok(bottom.classList.contains("vsc-on"));
  assert.equal(bottom.dataset.cue, "kerb");
  VisualShiftCues.upshift();
  const left = root.children.find((c) => c.className.includes("vsc-left"));
  const right = root.children.find((c) => c.className.includes("vsc-right"));
  assert.equal(left.dataset.cue, "upshift");
  assert.equal(right.dataset.cue, "upshift");
});

test("reduced motion uses static class instead of pulse on flashes", () => {
  const { VisualShiftCues, getRoot } = boot({ hapticsSupported: false, reducedMotion: true });
  VisualShiftCues.onRumble(0.5, 80, "handles");
  const bottom = getRoot().children.find((c) => c.className.includes("vsc-left"));
  assert.ok(bottom.classList.contains("vsc-static"));
  assert.equal(bottom.classList.contains("vsc-pulse"), false);
  assert.ok(getRoot().classList.contains("vsc-reduced"));
});

test("shift point lights top edge while latched", () => {
  const { VisualShiftCues, getRoot } = boot({ hapticsSupported: false });
  VisualShiftCues.setShiftPoint(true);
  VisualShiftCues.tick(1000);   // hud.js paintInstruments: setShiftPoint, then one tick per frame
  const top = getRoot().children.find((c) => c.className.includes("vsc-top"));
  assert.equal(top.dataset.cue, "shift");
  VisualShiftCues.setShiftPoint(false);
  VisualShiftCues.tick(5000);
  assert.equal(top.dataset.cue, undefined);
});
test("an unchanged frame calls matchMedia zero times and writes no edge classes; a change still repaints (#13899)", () => {
  const counts = { matchMedia: 0, toggle: 0 };
  const { VisualShiftCues, getRoot } = boot({ hapticsSupported: false, counts });
  const frame = (t, redline) => { VisualShiftCues.setShiftPoint(redline); VisualShiftCues.tick(t); };   // hud.js order
  frame(1000, false);   // first paint mounts the overlay (one cached matchMedia) and paints every edge
  const mounted = { ...counts };
  for (let i = 1; i <= 120; i++) frame(1000 + i * 16, false);
  assert.equal(counts.matchMedia, mounted.matchMedia, "no matchMedia call per frame");
  assert.equal(counts.toggle, mounted.toggle, "no edge class writes on an unchanged frame");
  const top = getRoot().children.find((c) => c.className.includes("vsc-top"));
  frame(3000, true);
  assert.equal(top.dataset.cue, "shift", "shift latch repaints");
  assert.ok(top.classList.contains("vsc-pulse"));
  const latched = counts.toggle;
  assert.ok(latched > mounted.toggle, "the latch wrote the top edge");
  for (let i = 1; i <= 60; i++) frame(3000 + i * 16, true);
  assert.equal(counts.toggle, latched, "a held latch writes nothing");
  frame(4000, false);
  assert.equal(top.dataset.cue, undefined, "release repaints");
  VisualShiftCues.upshift();   // a timed cue still paints, then expires on a later tick
  const left = getRoot().children.find((c) => c.className.includes("vsc-left"));
  assert.equal(left.dataset.cue, "upshift");
  VisualShiftCues.tick(1000 + 10000);   // the stub's performance.now() is fixed at 1000, so the upshift ends at 1080
  assert.equal(left.dataset.cue, undefined, "expired cue clears");
  assert.equal(counts.matchMedia, mounted.matchMedia);
});

test("cached paint still follows a reduced-motion flip and an enable flip (#13899)", () => {
  const { VisualShiftCues, getRoot, setMotionMode } = boot({ hapticsSupported: false });
  VisualShiftCues.setShiftPoint(true);
  VisualShiftCues.tick(1000);
  const root = getRoot();
  const top = root.children.find((c) => c.className.includes("vsc-top"));
  assert.ok(top.classList.contains("vsc-pulse"));
  setMotionMode("reduce");   // TitleFx is the owner: the next tick re-reads the resolved choice
  VisualShiftCues.tick(1016);
  assert.ok(top.classList.contains("vsc-static"), "lit edge goes static");
  assert.equal(top.classList.contains("vsc-pulse"), false);
  assert.ok(root.classList.contains("vsc-reduced"));
  setMotionMode("on");
  VisualShiftCues.tick(1032);
  assert.ok(top.classList.contains("vsc-pulse"), "and back to pulse");
  VisualShiftCues.setEnabled(false);
  VisualShiftCues.tick(1048);
  assert.equal(root.hidden, true, "disable hides the overlay");
  VisualShiftCues.setEnabled(true);
  VisualShiftCues.tick(1064);
  assert.equal(root.hidden, false, "re-enable shows it");
  assert.equal(top.dataset.cue, "shift");
});

test("#14962: endRace clears a latched shift cue so no .vsc-on edge remains in results", async () => {
  const g = await createGame({ storage: { trackId: "monza", visualShiftCues: true } });
  try {
    assert.ok(g.apex.race("monza", "day", "dry", { laps: 2 }), "race starts");
    assert.ok(await g.settle(() => g.G.state === "race" || g.G.state === "count", 4000), "grid is up");
    const V = g.sandbox.VisualShiftCues;
    assert.ok(V && typeof V.setShiftPoint === "function", "VisualShiftCues is on the page");
    V.setEnabled(true);
    V.setShiftPoint(true);
    V.tick(1000);
    const root = g.sandbox.document.getElementById("visual-shift-cues");
    assert.ok(root, "overlay mounts");
    const lit = () => [...(root.children || [])].some((c) => c.classList && c.classList.contains("vsc-on"));
    assert.equal(lit(), true, "shift cue is latched on");
    g.apex.finishRace();
    assert.equal(g.G.state, "results");
    assert.equal(lit(), false, "no .vsc-on edge remains once the state is results");
  } finally {
    g.close();
  }
});

test("#13993: clear() drops a latched shift point and live timers so a paused frame shows no stale cue", () => {
  const counts = { toggle: 0, matchMedia: 0 };
  const { VisualShiftCues, getRoot } = boot({ hapticsSupported: false, counts });
  VisualShiftCues.clear();   // before the overlay mounts: a no-op
  assert.equal(getRoot(), null);
  VisualShiftCues.setShiftPoint(true);
  VisualShiftCues.onRumble(0.3, 90, "kerb");
  VisualShiftCues.tick(1000);
  const edge = (n) => getRoot().children.find((c) => c.className.includes("vsc-" + n));
  assert.equal(edge("top").dataset.cue, "shift");
  assert.equal(edge("bottom").dataset.cue, "kerb");
  VisualShiftCues.clear();   // the pause / photo-sample early return in game.js tickBody
  for (const n of ["top", "bottom", "left", "right"]) {
    assert.equal(edge(n).dataset.cue, undefined, n);
    assert.equal(edge(n).classList.contains("vsc-on"), false, n);
  }
  const before = counts.toggle;
  VisualShiftCues.clear();   // every parked frame: nothing lit, nothing written
  assert.equal(counts.toggle, before);
  VisualShiftCues.tick(1000);   // the latch stays dropped until hud.js re-latches on resume
  assert.equal(edge("top").dataset.cue, undefined);
  VisualShiftCues.setShiftPoint(true);
  VisualShiftCues.tick(1001);
  assert.equal(edge("top").dataset.cue, "shift");
});

// #15258: the real Input + InputHaptics under the cues, counting navigator.getGamepads().
function bootRealInput() {
  const listeners = {};
  const clock = { t: 0 };
  const count = { reads: 0 };
  const data = {};
  const live = { pads: [], mounted: [] };
  const el = () => {
    const cls = new Set();
    const n = {
      addEventListener() {}, removeEventListener() {}, style: {}, dataset: {}, children: [], hidden: false,
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
      setAttribute() {}, getAttribute: () => null, removeAttribute() {}, appendChild(c) { n.children.push(c); return c; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
      setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
    };
    return n;
  };
  const on = (t, f) => { (listeners[t] ||= []).push(f); };
  const fire = (t, e) => (listeners[t] || []).forEach((f) => f(e || {}));
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, String, RegExp, Promise,
    performance: { now: () => clock.t },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: on, removeEventListener() {}, dispatchEvent: (e) => { fire(e.type, e); return true; },
    setTimeout: () => 0, clearTimeout() {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    navigator: { getGamepads() { count.reads++; return live.pads.slice(); } },
    document: {
      addEventListener: on, removeEventListener() {}, getElementById: el, querySelector: el, querySelectorAll: () => [],
      createElement: el, hidden: false, visibilityState: "visible", activeElement: null, dispatchEvent: () => true,
      documentElement: { dataset: {} }, body: { classList: el().classList, appendChild(c) { live.mounted.push(c); return c; } },
    },
    UiLayers: { navOpen: () => false, anyOpen: () => false, top: () => null },
    GameStore: { store: { getStored: (k) => data[k], get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } } },
  };
  sb.Event = class { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } };
  sb.KeyboardEvent = class extends sb.Event {};
  sb.window = sb;
  const ctx = vm.createContext(sb);
  for (const f of ["js/core/mat4.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js",
    "js/input/hold-buttons.js", "js/input/input.js", "js/ui/visual-shift-cues.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const { Input, V } = vm.runInContext("({ Input, V: VisualShiftCues })", ctx);
  Input.init(el());
  const pad = { connected: true, index: 0, mapping: "standard", id: "Xbox Wireless Controller", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { effects: ["dual-rumble"], playEffect: () => Promise.resolve("complete") } };
  /** One 60 Hz frame per step: the poll, then the HUD's cue tick. */
  const frames = (n, cues = true) => {
    count.reads = 0;
    for (let i = 0; i < n; i++) {
      clock.t += 1000 / 60;
      Input.poll();
      if (cues) V.tick(clock.t);
    }
    return count.reads;
  };
  return { Input, V, fire, pad, live, frames };
}

test("#15258: with no pad the cues add no getGamepads() read to the slow poll", () => {
  const { V, frames } = bootRealInput();
  frames(60);   // past the 250 ms fast window
  assert.equal(V.enabled(), true, "no haptics: the cues are on");
  const pollOnly = frames(600, false);
  const withCues = frames(600);
  assert.ok(pollOnly >= 9 && pollOnly <= 11, `the poll alone reads about once a second (${pollOnly} in 10 s)`);
  assert.ok(withCues <= 11, `600 HUD frames cost only the slow poll (${withCues} reads)`);
});

test("#15258: a pad, a paired phone or the setting still switches the cues at once", () => {
  const { Input, V, fire, pad, live, frames } = bootRealInput();
  frames(120);
  assert.equal(V.enabled(), true);
  live.pads = [pad];
  fire("gamepadconnected", { gamepad: pad });
  assert.equal(V.enabled(), false, "a rumble pad connects: cues off with no poll between");
  frames(5);
  assert.equal(V.enabled(), false);
  live.pads = [];
  fire("gamepaddisconnected", { gamepad: pad });
  assert.equal(V.enabled(), true, "the pad leaves: cues on");
  frames(120);
  Input.setRemoteHaptics(() => {});
  assert.equal(V.enabled(), false, "a paired phone that buzzes");
  Input.setRemoteHaptics(null);
  assert.equal(V.enabled(), true);
  V.setEnabled(false);
  assert.equal(V.enabled(), false, "the setting wins");
  V.setEnabled(true);
  assert.equal(V.enabled(), true);
});

test("#15258: a pad the slow poll finds without a connect event switches the cues too", () => {
  const { V, pad, live, frames } = bootRealInput();
  frames(120);
  assert.equal(V.enabled(), true);
  live.pads = [pad];
  frames(70);   // one slow probe (~1 s)
  assert.equal(V.enabled(), false);
});

// #15393: the cues only work if the game calls them. Each test below goes through the caller, not the module.
const edgeOf = (root, name) => [...root.children].find((c) => String(c.className).includes("vsc-" + name));

test("#15393: Input.rumble on the kerb channel lights the kerb edge", () => {
  const { Input, V, live } = bootRealInput();
  assert.equal(V.enabled(), true);
  assert.equal(live.mounted.length, 0, "no overlay yet");
  Input.rumble(0.5, 90, "kerb");
  const root = live.mounted.find((n) => n.id === "visual-shift-cues");
  assert.ok(root, "the rumble mounted the overlay");
  assert.equal(edgeOf(root, "bottom").dataset.cue, "kerb");
});

/** A real race with the cues on; `edge(n)` reads an edge's cue, clear() drops whatever the grid left lit. */
async function raceWithCues(storage) {
  const g = await createGame({ storage: { trackId: "monza", visualShiftCues: true, ...storage } });
  assert.ok(await g.race("monza", "day", "dry", { laps: 2 }), "race starts");
  g.apex.go();
  g.step(5);
  const V = g.sandbox.VisualShiftCues;
  V.clear();
  const edge = (name) => {
    const root = g.sandbox.document.getElementById("visual-shift-cues");
    return root.children[["left", "right", "top", "bottom"].indexOf(name)].dataset.cue;   // mount order: the VM's classList rewrites className
  };
  return { g, V, edge };
}

test("#15393: a hud.js tick near the rev limit lights the shift edge", async () => {
  const { g, V, edge } = await raceWithCues();
  try {
    V.upshift(); V.clear();   // mounts the overlay so the control below can read it
    g.G.player.rpm = 6000;
    g.G.refreshHud(true);
    assert.equal(edge("top"), undefined, "control: low revs light nothing");
    g.G.player.rpm = g.sandbox.PhysicsConsts.MAX_RPM;
    g.G.refreshHud(true);
    assert.equal(edge("top"), "shift");
  } finally {
    g.close();
  }
});

test("#15393: a manual upshift lights the upshift edge", async () => {
  const { g, V, edge } = await raceWithCues({ manual: true });
  try {
    V.upshift(); V.clear();
    const car = g.G.player;
    car.gear = 2; car.shiftT = 0; car.speed = 30;
    g.step(1);
    assert.equal(edge("left"), undefined, "control: no paddle, no flash");
    g.sandbox.dispatchEvent({ type: "keydown", code: "KeyE", key: "e", preventDefault() {} });
    car.gear = 2; car.shiftT = 0;
    g.step(1);
    assert.equal(car.gear, 3, "the paddle shifted up");
    assert.equal(edge("left"), "upshift");
    assert.equal(edge("right"), "upshift");
  } finally {
    g.close();
  }
});

test("#15393: an automatic upshift lights the upshift edge", async () => {
  const { g, V, edge } = await raceWithCues({ manual: false });
  try {
    V.upshift(); V.clear();
    const car = g.G.player;
    car.gear = 1; car.speed = 60;
    g.step(1);
    assert.ok(car.gear > 1, "the automatic box shifted up");
    assert.equal(edge("left"), "upshift");
    assert.equal(edge("right"), "upshift");
  } finally {
    g.close();
  }
});
