// visual-shift-cues.test.mjs — edge cue mapping, defaults, toggle, reduced motion class.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function boot({ hapticsSupported = false, stored, reducedMotion = false } = {}) {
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
      toggle(n, on) { if (on) this._c.add(n); else this._c.delete(n); }, contains(n) { return this._c.has(n); } },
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
    TitleFx: { mode: () => (reducedMotion ? "reduce" : "on") },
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
    window: { matchMedia: () => ({ matches: reducedMotion, addEventListener() {}, addListener() {} }) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/ui/visual-shift-cues.js"), ctx, { filename: absSrc("js/ui/visual-shift-cues.js") });
  const VisualShiftCues = vm.runInContext("VisualShiftCues", ctx);
  return { VisualShiftCues, store, data, getRoot: () => root };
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
  const top = getRoot().children.find((c) => c.className.includes("vsc-top"));
  assert.equal(top.dataset.cue, "shift");
  VisualShiftCues.setShiftPoint(false);
  VisualShiftCues.tick(5000);
  assert.equal(top.dataset.cue, undefined);
});