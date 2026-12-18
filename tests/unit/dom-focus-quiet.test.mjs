// dom-focus-quiet — the one quiet-focus primitive and usable-focusables filter in
// js/ui/dom.js (#11855): Dom.focusQuiet passes { preventScroll: true } and swallows
// a throwing focus(); Dom.usableFocusables keeps only visible, enabled FOCUSABLE
// nodes; modal.js keeps no local copy.
//
// Run: node --test tests/unit/dom-focus-quiet.test.mjs  (npm run test:tooling-fast)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function boot(extra = {}) {
  const sb = { Math, JSON, Object, Array, String, Number, console, ...extra };
  sb.window = sb;
  const ctx = loadDom(vm.createContext(sb));
  return vm.runInContext("Dom", ctx);
}

// A node stub: attributes in a map, `disabled` / `hidden` as properties.
function node(o = {}) {
  const attrs = new Map(Object.entries(o.attrs || {}));
  return { name: o.name, disabled: !!o.disabled, hidden: !!o.hidden, getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null) };
}

test("Dom.focusQuiet passes { preventScroll: true } and swallows a throwing focus()", () => {
  const Dom = boot();
  const seen = [];
  const throwing = { focus(opts) { seen.push(opts); throw new Error("detached"); } };
  assert.doesNotThrow(() => Dom.focusQuiet(throwing));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].preventScroll, true);
  const ok = { focus(opts) { seen.push(opts); } };
  Dom.focusQuiet(ok);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].preventScroll, true);
  assert.doesNotThrow(() => Dom.focusQuiet(null), "null is a no-op");
  assert.doesNotThrow(() => Dom.focusQuiet({}), "a node without focus() is a no-op");
});

test("Dom.usableFocusables keeps only visible, enabled, non-aria-hidden nodes, querying FOCUSABLE", () => {
  const Dom = boot();
  const nodes = [
    node({ name: "ok" }),
    node({ name: "disabled", disabled: true }),
    node({ name: "hidden", hidden: true }),
    node({ name: "aria", attrs: { "aria-hidden": "true" } }),
    node({ name: "ok2", attrs: { "aria-hidden": "false" } }),
  ];
  const sels = [];
  const root = { querySelectorAll: (sel) => { sels.push(sel); return nodes; } };
  assert.deepEqual(Array.from(Dom.usableFocusables(root), (n) => n.name), ["ok", "ok2"]);
  assert.deepEqual(sels, [Dom.FOCUSABLE], "built on the one FOCUSABLE selector");
  assert.deepEqual(Array.from(Dom.usableFocusables(null)), [], "no root, no list");
  assert.equal(Dom.focusUsable(nodes[0]), true);
  assert.equal(Dom.focusUsable(nodes[1]), false);
  assert.equal(Dom.focusUsable(null), false);
});

test("Dom.focusUsable defers visibility to UiLayers.shown when it is loaded", () => {
  const Dom = boot({ UiLayers: { shown: (el) => el.name !== "boxless" } });
  const root = { querySelectorAll: () => [node({ name: "a" }), node({ name: "boxless" }), node({ name: "hiddenButShown", hidden: true })] };
  assert.deepEqual(Array.from(Dom.usableFocusables(root), (n) => n.name), ["a", "hiddenButShown"]);
});

test("modal.js keeps no local focusQuiet copy", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/modal.js"), "utf8");
  assert.equal(src.split("const focusQuiet").length - 1, 0);
});

// #13101 m2: tabWrap measured EVERY control (getComputedStyle + getBoundingClientRect via
// UiLayers.shown) on each Tab in a wired layer. It now walks inward from the edge only, so a
// mid-list focus costs O(1) measures, and the wrap at the edge still lands where it did.
function bootTab(n, field = false) {
  const counts = { shown: 0 };
  const listeners = [];
  const buttons = Array.from({ length: n }, (_, i) => ({
    id: "b" + i, tagName: i === 0 && field ? "TEXTAREA" : "BUTTON", tabIndex: 0, disabled: false, hidden: false,
    getAttribute: () => null, focus() { sb.document.activeElement = this; },
  }));
  const layer = {
    id: "lay", tagName: "DIV", hidden: false, querySelectorAll: () => buttons, contains: (x) => buttons.includes(x),
    addEventListener: (t, fn) => { if (t === "keydown") listeners.push(fn); },
  };
  function MutationObserver() {}
  MutationObserver.prototype.observe = function () {};
  const sb = {
    Math, JSON, Object, Array, String, Number, console, MutationObserver, queueMicrotask,
    Log: { info() {}, warn() {} },
    document: {
      activeElement: null, body: { hasAttribute: () => false }, documentElement: {},
      getElementById: () => null, querySelectorAll: () => [], addEventListener() {},
    },
  };
  sb.window = sb;
  sb.UiLayers = { top: () => layer, shown: () => { counts.shown++; return true; }, trackDialog() {}, LAYER_IDS: [] };
  const ctx = loadDom(vm.createContext(sb));
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/modal.js"), "utf8"), ctx, { filename: absSrc("js/ui/modal.js") });
  vm.runInContext("TopModal", ctx).wireLayer(layer);
  const tab = (shiftKey) => {
    const e = { key: "Tab", shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const fn of listeners) fn(e);
    return e;
  };
  return { sb, buttons, counts, tab };
}

test("#13101 m2: Tab on a mid-list control of a 100-button layer measures O(1) controls", () => {
  const t = bootTab(100);
  t.sb.document.activeElement = t.buttons[50];
  t.counts.shown = 0;
  assert.equal(t.tab(false).defaultPrevented, false, "a mid-list Tab is left to the browser");
  assert.ok(t.counts.shown <= 2, `forward Tab measured ${t.counts.shown} controls`);
  t.counts.shown = 0;
  assert.equal(t.tab(true).defaultPrevented, false);
  assert.ok(t.counts.shown <= 2, `Shift+Tab measured ${t.counts.shown} controls`);
});

test("#13101 m2: the edge still wraps — last → first, first → last", () => {
  const t = bootTab(100);
  t.sb.document.activeElement = t.buttons[99];
  assert.equal(t.tab(false).defaultPrevented, true);
  assert.equal(t.sb.document.activeElement, t.buttons[0]);
  assert.equal(t.tab(true).defaultPrevented, true);
  assert.equal(t.sb.document.activeElement, t.buttons[99]);
});

test("#13101 m2: a forward wrap skips a leading text field (#8334 row 9); Shift+Tab still reaches it", () => {
  const t = bootTab(5, true);
  t.sb.document.activeElement = t.buttons[4];
  assert.equal(t.tab(false).defaultPrevented, true);
  assert.equal(t.sb.document.activeElement, t.buttons[1]);
  t.sb.document.activeElement = t.buttons[0];
  assert.equal(t.tab(true).defaultPrevented, true);
  assert.equal(t.sb.document.activeElement, t.buttons[4]);
});
