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
