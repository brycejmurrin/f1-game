/* modal-missing-door.test.mjs — #9045 R2: a layer whose data-esc-close names a
 * door that does not exist. Pad B (a dialog's `cancel`, js/input/pad-menu.js) hid
 * the layer while keyboard Escape (TopModal.onEscape → pressDoor) did nothing.
 * Both must now give the same answer. A gate with no door still only swallows. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = fs.readFileSync(new URL("../../js/ui/modal.js", import.meta.url), "utf8");

function boot(attrs) {
  const listeners = {};
  const layer = {
    id: "ghost", tagName: "DIALOG", hidden: false, open: true, tabIndex: 0,
    showModal() { this.open = true; }, close() { this.open = false; },
    hasAttribute: (k) => k === "tabindex", setAttribute() {}, getAttribute: (k) => attrs[k] ?? null,
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    contains: () => false, querySelectorAll: () => [],
  };
  const layers = { top: () => layer, trackDialog() {} };
  const document = {
    getElementById: () => null, querySelectorAll: () => [], addEventListener() {},
    body: { hasAttribute: () => false },
  };
  function MutationObserver() {}
  MutationObserver.prototype.observe = function () {};
  const ctx = vm.createContext({ window: { UiLayers: layers }, document, MutationObserver, Log: { info() {}, warn() {} },
    HTMLDialogElement: function HTMLDialogElement() {}, queueMicrotask });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/modal.js") });
  ctx.window.TopModal.wire(layer);
  const key = () => {
    const e = { key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    ctx.window.TopModal.onEscape(e);
    return e;
  };
  const cancel = () => { for (const fn of listeners.cancel || []) fn({ preventDefault() {} }); };
  return { layer, key, cancel, escapeTop: () => ctx.window.TopModal.escapeTop() };
}

test("#9045 R2: a missing named door — keyboard Escape, pad B (cancel) and BACK all hide the layer", () => {
  const viaKey = boot({ "data-esc-close": "gone" });
  const e = viaKey.key();
  assert.equal(e.defaultPrevented, true, "the layer still owns Escape");
  const viaPad = boot({ "data-esc-close": "gone" });
  viaPad.cancel();
  const viaBack = boot({ "data-esc-close": "gone" });
  assert.equal(viaBack.escapeTop(), true);
  assert.deepEqual([viaKey.layer.hidden, viaPad.layer.hidden, viaBack.layer.hidden], [true, true, true]);
});

test("#9045 R2: a door-less data-esc=none gate swallows Escape and stays up", () => {
  const gate = boot({ "data-esc": "none" });
  assert.equal(gate.key().defaultPrevented, true);
  assert.equal(gate.layer.hidden, false);
});
