// The WebGPU recovery card (js/render/shared/compatibility-recovery.js) re-raises
// itself above a newly opened top-layer element. It must do that only for a
// dialog or popover: a plain <details> toggling anywhere on the page used to
// hidePopover+showPopover the card (flicker, focus lost from its buttons), and a
// dialog's open fired the raise twice (toggle + open-attribute observer). #11704 R3.
// The visible flicker and focus loss are runtime-only; this pins the call stream.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = readFileSync(absSrc("js/render/shared/compatibility-recovery.js"), "utf8");

function harness({ noPopoverApi = false } = {}) {
  const calls = [];
  let toggle = null, observe = null;
  const dialogs = [];
  function append(child) {
    if (child.parentNode) child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
    child.parentNode = this; this.children.push(child);
  }
  const make = (tag) => ({
    tagName: tag.toUpperCase(), style: {}, dataset: {}, children: [], hidden: false, attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, hasAttribute(k) { return k in this.attrs; },
    appendChild: append, focus() {},
    showPopover() { this.popped = true; calls.push(["show", this.tagName]); },
    hidePopover() { this.popped = false; calls.push(["hide", this.tagName]); },
    // A browser without the Popover API throws SyntaxError on the unknown pseudo-class.
    matches(sel) {
      if (noPopoverApi) throw new SyntaxError("unknown pseudo-class " + sel);
      return sel === ":popover-open" && !!this.popped;
    },
  });
  const doc = {
    body: { tagName: "BODY", children: [], appendChild: append },
    querySelectorAll: () => dialogs.filter((d) => d.open),
    addEventListener(name, fn) { if (name === "toggle") toggle = fn; },
    createElement: make,
  };
  class MutationObserver {
    constructor(fn) { this.fn = fn; }
    observe() { observe = (target) => this.fn([{ target, attributeName: "open" }]); }
  }
  const ctx = vm.createContext({ console, Promise, MutationObserver });
  const GfxRecovery = vm.runInContext(SRC + ";GfxRecovery", ctx, { filename: absSrc("js/render/shared/compatibility-recovery.js") });
  const ui = GfxRecovery.create({ document: doc, backendState: () => ({ api: "webgpu" }), clipboard: async () => true });
  const err = { message: "Instance dropped in popErrorScope", stack: "at three.webgpu.min.js:1:1" };
  assert.equal(ui.handle("rejection", err), true);
  const card = doc.body.children[0];
  if (!noPopoverApi) assert.equal(card.popped, true, "the card opens as a popover");
  calls.length = 0;
  // A browser fires toggle (capture) and, for details/dialog (which carry an
  // `open` attribute; a popover does not), the open-attribute mutation too.
  const open = (el, state) => {
    toggle({ target: el, newState: state ? "open" : "closed" });
    if ("open" in el) observe(el);
  };
  return { doc, dialogs, card, calls, make, open };
}

test("a plain <details> opening outside the card never hides or reshows it", () => {
  const h = harness();
  const details = h.make("details"); h.doc.body.appendChild(details);
  details.open = true; h.open(details, true);
  details.open = false; h.open(details, false);
  assert.deepEqual(h.calls, [], "no hidePopover/showPopover for a disclosure");
  assert.equal(h.card.parentNode, h.doc.body);
  assert.equal(h.card.popped, true);
});

test("a dialog still re-raises the card inside it, once per open", () => {
  const h = harness();
  const dialog = h.make("dialog"); h.doc.body.appendChild(dialog);
  dialog.open = true; h.dialogs.push(dialog); h.open(dialog, true);
  assert.equal(h.card.parentNode, dialog, "the card moves into the modal");
  assert.deepEqual(h.calls, [["hide", "SECTION"], ["show", "SECTION"]], "raised once, not twice");
  h.calls.length = 0;
  dialog.open = false; h.open(dialog, false);
  assert.equal(h.card.parentNode, h.doc.body, "a closed dialog hands the card back to body");
  assert.deepEqual(h.calls, [["hide", "SECTION"], ["show", "SECTION"]]);
});

test("a later popover still re-raises the card above it", () => {
  const h = harness();
  const pop = h.make("aside"); pop.setAttribute("popover", "auto"); h.doc.body.appendChild(pop);
  pop.showPopover(); h.calls.length = 0;
  h.open(pop, true);
  assert.deepEqual(h.calls, [["hide", "SECTION"], ["show", "SECTION"]]);
});

test("without the Popover API the card still builds and still moves into a modal", () => {
  const h = harness({ noPopoverApi: true });
  assert.equal(h.card.id, "gfx-recovery", "card setup did not abort on matches(':popover-open')");
  const dialog = h.make("dialog"); h.doc.body.appendChild(dialog);
  dialog.open = true; h.dialogs.push(dialog); h.open(dialog, true);
  assert.equal(h.card.parentNode, dialog, "older browsers still get a card inside their modal");
});
