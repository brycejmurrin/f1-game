/* designer-selection-range-end.test.mjs — the TRACK DESIGNER's THROUGH POINT field (js/editor/selection-panel.js,
 * #8330 row 10). A range runs from the selected start; with no start the end field is disabled and a typed end
 * selects nothing (it used to span from control point 1). With a start, the end still extends the range.
 *
 * Run: node --test tests/unit/designer-selection-range-end.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

function panel(coarse = false) {
  const { document } = makeDom();
  const window = { matchMedia: (q) => ({ matches: coarse && q === "(pointer: coarse)" }) };
  const ctx = vm.createContext({ document, window, TrackShape: { spanIndices: (a, b, n) => (b < 0 ? [a] : Array.from({ length: ((b - a + n) % n) + 1 }, (_, i) => (a + i) % n)) } });
  loadDom(ctx);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(fs.readFileSync(absSrc("js/editor/selection-panel.js"), "utf8"), ctx, { filename: absSrc("js/editor/selection-panel.js") });
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const btn = (text, cls, fn) => { const b = el("button", cls, text); b.addEventListener("click", fn); return b; };
  const group = (title) => el("section", "td-group", title);
  const calls = [];
  const noop = () => {};
  const p = vm.runInContext("DesignerSelection", ctx).create({ el, btn, group, onSelect: (a, b) => calls.push([a, b]), onMode: noop, onCycle: noop, onFocus: noop, onView: noop });
  const end = p.root.children.find((c) => c.dataset.role === "range-end").children.find((c) => c.tagName === "INPUT");
  const state = (sel, span) => ({ mode: "edit", selectionMode: "range", sel, span, design: { pts: new Array(20).fill([0, 0]) } });
  return { p, end, calls, state };
}

test("THROUGH POINT with no start: the field is disabled and a typed end selects nothing", () => {
  const { p, end, calls, state } = panel();
  p.refresh(state(-1, -1));
  assert.equal(end.disabled, true, "no anchor: nothing to extend");
  end.value = "10";
  end.dispatchEvent({ type: "change" });
  assert.deepEqual(calls, [], "no span from point 1");
  assert.equal(end.value, "", "the typed end is cleared back to the (empty) selection");
});

test("THROUGH POINT with a start extends the range from it", () => {
  const { p, end, calls, state } = panel();
  p.refresh(state(4, -1));
  assert.equal(end.disabled, false);
  end.value = "10";
  end.dispatchEvent({ type: "change" });
  assert.deepEqual(calls, [[4, 9]]);
});

test("the POINT hint names Shift-click with a mouse only; touch is told about RANGE (#15718)", () => {
  const text = (coarse) => {
    const { p, state } = panel(coarse);
    p.refresh({ ...state(-1, -1), selectionMode: "point" });
    return p.root.children.map((c) => c.textContent).join(" ");
  };
  assert.match(text(false), /Shift-click another point for a range/);
  assert.doesNotMatch(text(true), /shift-click/i);
  assert.match(text(true), /Use RANGE for a section/);
});
