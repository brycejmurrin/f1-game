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
