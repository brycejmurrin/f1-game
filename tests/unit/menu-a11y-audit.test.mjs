/* menu-a11y-audit.test.mjs — the 2026-09 keyboard / gamepad / a11y audit of
 * the title menu, sub-menus and dialogs, pinned as BEHAVIOUR on
 * tests/helpers/mini-dom.mjs where a module runs in a VM, as RULES through
 * tests/helpers/css-rules.mjs where the subject is a stylesheet, and as
 * lockstep checks over index.html and the layer lists.
 *
 * CONFIRMED findings (each fixed, each pinned here):
 *   1. Focus was DROPPED by the screens that are not <dialog>s (#select,
 *      #career, #carsetup, the tuners, the title): the button you pressed went
 *      `hidden`, focus fell to <body>, BACK left it there. TopModal now keeps a
 *      per-layer focus memory (land on open, restore on close).
 *   2. TopModal's focus containment took the first focusable in DOM order even
 *      when it was hidden — `focus()` on a hidden node is a silent no-op.
 *   3. A text field owned EVERY key in MenuNav, so a pad that landed on the
 *      circuit search box could not leave it with the D-pad; a range slider
 *      lost Home/End (the ARIA slider ends) to the layer-wide Home/End.
 *   4. role=tab owned every arrow, and the rails' own handlers mapped the
 *      perpendicular axis to "next tab" (garage) or "stay" (settings) — a pad
 *      had no route from the garage category rail to the parts list, or from
 *      the settings tab strip to the panel under it.
 *   5. `#customize .cz-sep` was white at 0.4 alpha: 3.75:1 over the darkest
 *      ground, below AA for 14px text.
 *   6. The non-dialog screens announced nothing on entry (no role, no name);
 *      #announce (LIGHTS OUT / FINAL LAP / SAVE RESTORED …) was not a live
 *      region, so a screen reader never heard a race or save event.
 *   7. ScrollFade's screen list was one short of UiLayers (the title screen).
 *
 * Run: node --test tests/unit/menu-a11y-audit.test.mjs   (npm run test:tooling-fast)
 */
import { readCssSource } from "../helpers/css-source.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { flatRules } from "./css-flat.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { GAME_REL } from "../helpers/game-source.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { registerFinePointerHover14952Tests } from "../helpers/fine-pointer-hover-14952-pins.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const code = (name) => read(name).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
// The layers TopModal leaves alone: the `selfFocus` flag on js/ui/layers.js DEFS
// (its list is pinned by tests/unit/layer-flags-pin.test.mjs).
const selfFocusIds = () => [...code("js/ui/layers.js").matchAll(/\{ id: "([\w-]+)"[^}]*selfFocus: 1/g)].map((m) => m[1]);
const src = (p) => read(p).replace(/^const\b/gm, "var");
const HTML = read("index.html");

/* ── shared harness ─────────────────────────────────────────────────────── */

// Visibility the way UiLayers.shown() answers it: no hidden ancestor, a box.
function shownIn(el) {
  for (let n = el; n; n = n.parentNode) if (n.hidden) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

// A MutationObserver that fires when the test says the attribute flipped —
// mini-dom has no mutation records, and the ORDER of callbacks (observer
// creation order, after every flip of the same tick) is what the focus memory
// relies on, so flipAll() sets every attribute first and then notifies.
function moShim() {
  const observers = [];
  class MutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(el) { observers.push({ el, cb: this.cb }); }
    disconnect() {}
  }
  const flipAll = (pairs) => {
    for (const [el, hidden] of pairs) el.hidden = hidden;
    for (const o of observers) if (pairs.some(([el]) => el === o.el)) o.cb([]);
  };
  return { MutationObserver, flipAll, flip: (el, hidden) => flipAll([[el, hidden]]) };
}

function sandbox(dom, extra = {}) {
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Promise, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document,
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "auto", visibility: "visible", zIndex: "auto" }),
    innerWidth: 1000, innerHeight: 600, requestAnimationFrame: () => 0,
    ...extra,
  };
  sb.window = sb;
  return sb;
}

// Layers stack in ORDER; the last visible one is on top (z-index stand-in).
function layerStack(dom, ids) {
  const els = ids.map((id) => { const el = dom.byId(id); el._rect = { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; return el; });
  const UiLayers = {
    LAYER_IDS: ids,
    SELF_FOCUS_IDS: selfFocusIds(),
    shown: shownIn,
    top: () => { let t = null; for (const el of els) if (shownIn(el)) t = el; return t; },
  };
  return { els, UiLayers };
}

function control(dom, parent, id, opts = {}) {
  const el = dom.makeElement(opts.tag || "button");
  el.id = id;
  if (opts.type) el.type = opts.type;
  const x = opts.x == null ? 10 : opts.x, y = opts.y == null ? 10 : opts.y;
  const w = opts.w == null ? 200 : opts.w, h = opts.h == null ? 30 : opts.h;
  el._rect = { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
  for (const k of Object.keys(opts.attrs || {})) el.setAttribute(k, opts.attrs[k]);
  if (opts.hidden) el.hidden = true;
  parent.appendChild(el);
  return el;
}

function bootMenuNav() {
  const dom = makeDom({ readyState: "loading" });
  const { els, UiLayers } = layerStack(dom, ["overlay"]);
  const layer = els[0];
  const sb = sandbox(dom, { UiLayers });
  loadDom(sb);
  vm.runInNewContext(src("js/ui/menu-nav.js"), sb, { filename: absSrc("js/ui/menu-nav.js") });
  const key = (k, isTrusted = true) => {
    const e = { key: k, isTrusted, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, stopped: false };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { e.stopped = true; };
    sb.MenuNav.onKeyDown(e);
    return e;
  };
  return { dom, layer, MenuNav: sb.MenuNav, key, add: (id, o) => control(dom, layer, id, o), focused: () => dom.document.activeElement && dom.document.activeElement.id };
}

function bootTopModal(ids, extra = {}) {
  const dom = makeDom({ readyState: "loading" });
  const { els, UiLayers } = layerStack(dom, ids);
  const mo = moShim();
  const sb = sandbox(dom, { UiLayers, MutationObserver: mo.MutationObserver, ...extra });
  loadDom(sb);
  vm.runInNewContext(src("js/ui/menu-nav.js"), sb, { filename: absSrc("js/ui/menu-nav.js") });
  loadDom(sb); vm.runInNewContext(src("js/ui/modal.js"), sb, { filename: absSrc("js/ui/modal.js") });
  const byId = Object.fromEntries(els.map((el) => [el.id, el]));
  return { dom, sb, TopModal: sb.TopModal, layer: (id) => byId[id], flip: mo.flip, flipAll: mo.flipAll,
    add: (parent, id, o) => control(dom, parent, id, o), focused: () => dom.document.activeElement && dom.document.activeElement.id };
}

/* ── 3. MenuNav: text fields and sliders own only their own axis ─────────── */

test("MenuNav: D-pad Down leaves a focused search field; the caret keys stay with it", () => {
  const h = bootMenuNav();
  const search = h.add("sel-track-search", { tag: "input", type: "search", y: 10 });
  const row = h.add("row-1", { y: 60 });
  search.focus();
  const down = h.key("ArrowDown");
  assert.equal(h.focused(), "row-1", "Down leaves the text field for the row under it");
  assert.equal(down.defaultPrevented, true, "…and the key is consumed by the menu");
  search.focus();
  for (const k of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
    const e = h.key(k);
    assert.equal(h.focused(), "sel-track-search", `${k} stays with the caret`);
    assert.equal(e.defaultPrevented, false, `${k} keeps its native default in a text field`);
  }
  assert.equal(h.MenuNav.ownsArrows(search, "PageDown"), false, "the page keys page the pane, not the field");
});

// #2161: a pad reaches MenuNav as an UNTRUSTED synthetic ArrowLeft/Right, which has no
// native caret default, so a text INPUT owning it made the direction dead.
test("MenuNav: a synthetic pad Left/Right leaves a search field; a trusted one keeps the caret", () => {
  const h = bootMenuNav();
  const search = h.add("sel-track-search", { tag: "input", type: "search", x: 10, y: 10, w: 150 });
  h.add("sel-clear", { x: 200, y: 10, w: 60 });
  search.focus();
  const keyboard = h.key("ArrowRight", true);
  assert.equal(h.focused(), "sel-track-search", "a hardware keyboard moves the caret");
  assert.equal(keyboard.defaultPrevented, false, "the browser keeps the trusted caret default");
  const pad = h.key("ArrowRight", false);
  assert.equal(h.focused(), "sel-clear", "the pad's Right walks to the control on the right");
  assert.equal(pad.defaultPrevented, true);
  assert.equal(h.MenuNav.ownsArrows(search, "Home", { isTrusted: false }), true, "Home/End stay with the field");
});

test("MenuNav: trusted arrows edit a textarea, while a synthetic pad arrow can leave it", () => {
  const h = bootMenuNav();
  const box = h.add("vs-answer-in", { tag: "textarea", y: 10 });
  h.add("vs-accept", { y: 60 });
  box.focus();
  const keyboard = h.key("ArrowDown", true);
  assert.equal(h.focused(), "vs-answer-in", "a physical keyboard keeps multiline caret navigation");
  assert.equal(keyboard.defaultPrevented, false, "the browser retains the trusted textarea default");
  const pad = h.key("ArrowDown", false);
  assert.equal(h.focused(), "vs-accept", "the untrusted gamepad arrow exits instead of becoming a dead press");
  assert.equal(pad.defaultPrevented, true);
});

test("MenuNav: a range slider keeps Left/Right AND Home/End (ARIA slider ends); Up/Down leave", () => {
  const h = bootMenuNav();
  const above = h.add("above", { y: 10 });
  const range = h.add("vol", { tag: "input", type: "range", y: 60 });
  const below = h.add("below", { y: 110 });
  range.focus();
  for (const k of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
    h.key(k);
    assert.equal(h.focused(), "vol", `${k} is the slider's own`);
  }
  h.key("ArrowDown");
  assert.equal(h.focused(), "below", "Down leaves the slider row");
  range.focus(); h.key("ArrowUp");
  assert.equal(h.focused(), "above", "Up leaves the slider row");
});

/* ── 4. MenuNav: a tab rail owns its own axis, the other axis is the exit ── */

test("MenuNav: a <select> keeps Left/Right and Home/End; Up/Down leave it for the next row", () => {
  // Every ‹ value › row on the settings pages is a <select>. Owning all four
  // arrows made each one an island: from ACTIVE AERO or any HUD row the
  // keyboard reached nothing above or below without Tab, and a pad has no
  // Tab (measured on the DISPLAY page 2026-09-08). Same rule as the slider.
  const h = bootMenuNav();
  const above = h.add("above", { y: 10 });
  const sel = h.add("sel", { tag: "select", y: 60 });
  const below = h.add("below", { y: 110 });
  sel.focus();
  for (const k of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
    const e = h.key(k);
    assert.equal(h.focused(), "sel", `${k} stays with the select (it changes the value natively)`);
    assert.equal(e.defaultPrevented, false, `${k} keeps its native default`);
  }
  const down = h.key("ArrowDown");
  assert.equal(h.focused(), "below", "Down leaves for the next row");
  assert.equal(down.defaultPrevented, true, "…and the key is consumed, so the select's value does not also change");
  sel.focus();
  h.key("ArrowUp");
  assert.equal(h.focused(), "above", "Up leaves for the row above");
  void above;
});

test("MenuNav: Down leaves a horizontal tab rail and the key stops before the rail's own handler", () => {
  const h = bootMenuNav();
  const list = h.dom.makeElement("div"); list.setAttribute("role", "tablist"); h.layer.appendChild(list);
  const t1 = control(h.dom, list, "pm-tab-controls", { x: 10, y: 10, w: 90, attrs: { role: "tab", "aria-selected": "true" } });
  control(h.dom, list, "pm-tab-display", { x: 110, y: 10, w: 90, attrs: { role: "tab" } });
  h.add("panel-toggle", { x: 10, y: 80, w: 190 });
  t1.focus();
  const right = h.key("ArrowRight");
  assert.equal(h.focused(), "pm-tab-controls", "Right along the rail is the widget's (it cycles and selects)");
  assert.equal(right.stopped, false, "…so the event must reach the rail's keydown handler");
  const down = h.key("ArrowDown");
  assert.equal(h.focused(), "panel-toggle", "Down is the way out of a horizontal rail");
  assert.equal(down.stopped, true, "the rail's handler would re-focus the tab (settings-nav) or cycle it (setup-ui): stop it");
  assert.equal(down.defaultPrevented, true);
});

test("MenuNav: Right leaves a vertical tab rail (the paired garage) and Down stays in it", () => {
  const h = bootMenuNav();
  const list = h.dom.makeElement("div"); h.layer.appendChild(list);   // no role=tablist: parent is the rail
  const t1 = control(h.dom, list, "cs-tab-aero", { x: 10, y: 10, w: 90, attrs: { role: "tab" } });
  control(h.dom, list, "cs-tab-engine", { x: 10, y: 50, w: 90, attrs: { role: "tab" } });
  h.add("cs-opt-1", { x: 120, y: 10, w: 200 });
  t1.focus();
  h.key("ArrowDown");
  assert.equal(h.focused(), "cs-tab-aero", "Down along a column rail is the widget's");
  const right = h.key("ArrowRight");
  assert.equal(h.focused(), "cs-opt-1", "Right reaches the options column beside the rail");
  assert.equal(right.stopped, true);
});

test("MenuNav: a declared aria-orientation beats the measured layout; a lone tab keeps the horizontal default", () => {
  const h = bootMenuNav();
  const list = h.dom.makeElement("div"); list.setAttribute("role", "tablist"); list.setAttribute("aria-orientation", "vertical");
  h.layer.appendChild(list);
  const t1 = control(h.dom, list, "t1", { x: 10, y: 10, w: 90, attrs: { role: "tab" } });
  control(h.dom, list, "t2", { x: 110, y: 10, w: 90, attrs: { role: "tab" } });   // laid out as a row…
  h.add("under", { x: 10, y: 80, w: 190 });
  assert.equal(h.MenuNav.ownsArrows(t1, "ArrowDown"), true, "…but declared vertical: Down is the rail's");
  assert.equal(h.MenuNav.ownsArrows(t1, "ArrowRight"), false, "and Right is the exit");
  assert.equal(h.MenuNav.ownsArrows(t1, "Home"), true, "Home/End are always the rail's ends");
  assert.equal(h.MenuNav.ownsArrows(t1, "PageDown"), false, "page keys page the pane");
  // Its own layer: mini-dom's closest() also sees descendants, so a second
  // tablist in the same layer would be found as the lone tab's rail.
  const g = bootMenuNav();
  const solo = g.dom.makeElement("div"); g.layer.appendChild(solo);
  const only = control(g.dom, solo, "only", { x: 10, y: 200, w: 90, attrs: { role: "tab" } });
  assert.equal(g.MenuNav.ownsArrows(only, "ArrowRight"), true, "a lone tab: nothing to cycle, horizontal default");
  assert.equal(g.MenuNav.ownsArrows(only, "ArrowDown"), false);
});

test("MenuNav: a closed <details> offers its summary and none of its contents; open, the contents join", () => {
  // The DISPLAY / STEERING / MUSIC settings pages fold their rows into
  // <details>. Chromium keeps the closed contents' layout boxes, so the box
  // test passed, step() chose a folded row as the nearest target, focus() on
  // it was a silent no-op, and from BACK no arrow could move at all (measured
  // 2026-09-08: 40 of 46 DISPLAY items unfocusable, every arrow from BACK a
  // no-op). The summary is the way in, so it is a control.
  const h = bootMenuNav();
  const back = h.add("back", { y: 300 });
  const fold = h.dom.makeElement("details");
  fold.id = "fold"; h.layer.appendChild(fold);
  const sum = control(h.dom, fold, "fold-sum", { tag: "summary", y: 10 });
  const inner = control(h.dom, fold, "inner", { y: 60 });
  // Spread: the VM realm's array would fail strict deepEqual. Sorted: mini-dom's
  // querySelectorAll answers per selector part, not in document order.
  const ids = () => [...h.MenuNav.items(h.layer)].map((el) => el.id).sort();
  assert.deepEqual(ids(), ["back", "fold-sum"], "closed: the summary, not the row inside");
  back.focus();
  h.key("ArrowUp");
  assert.equal(h.focused(), "fold-sum", "Up from BACK lands on the fold header, not on a row focus() would refuse");
  fold.setAttribute("open", "");
  assert.deepEqual(ids(), ["back", "fold-sum", "inner"], "open: the contents are targets");
  sum.focus();
  h.key("ArrowDown");
  assert.equal(h.focused(), "inner", "Down from the header enters the open fold");
  assert.ok(/\bsummary\b/.test(h.MenuNav.FOCUSABLE), "summary is in FOCUSABLE (the pad's A clicks it)");
});

test("MenuNav exports items/currentItem/ownsArrows for the focus-landing seam", () => {
  const h = bootMenuNav();
  for (const k of ["items", "currentItem", "ownsArrows", "FOCUSABLE"]) assert.ok(h.MenuNav[k], `MenuNav.${k}`);
  h.add("plain", { y: 10 });
  const chosen = h.add("chosen", { y: 50, attrs: { "aria-pressed": "true" } });
  const hid = h.add("hid", { y: 90, hidden: true });
  const list = h.MenuNav.items(h.layer);
  assert.ok(!list.includes(hid), "items() skips a hidden control");
  assert.equal(h.MenuNav.currentItem(h.layer, list), chosen, "currentItem prefers the selected control");
});

/* ── 2. TopModal: containment never lands on a hidden control ────────────── */

test("repeated keyboard Escape advances one dialog page at a time", () => {
  const dom = makeDom({ readyState: "loading", tagFor: id => id === "pmsettings" ? "dialog" : "div" });
  const { els, UiLayers } = layerStack(dom, ["pmsettings"]);
  const sb = sandbox(dom, { UiLayers, MutationObserver: moShim().MutationObserver });
  loadDom(sb); vm.runInNewContext(src("js/ui/modal.js"), sb, { filename: absSrc("js/ui/modal.js") });
  const dlg = els[0];
  dlg.hidden = false;
  dlg.setAttribute("data-esc-close", "pm-settings-close");
  const close = control(dom, dlg, "pm-settings-close");
  let backs = 0;
  close.onclick = () => { backs++; };
  for (let i = 1; i <= 3; i++) {
    const event = { key: "Escape", defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    sb.TopModal.onEscape(event);
    assert.equal(backs, i);
    assert.equal(event.defaultPrevented && event.stopped, true, "native cancel cannot also pop this page");
  }
});

test("TopModal non-dialog Tab wraps only the active layer's usable keyboard boundaries", () => {
  const h = bootTopModal(["overlay", "hud-arrange-bar"]), bar = h.layer("hud-arrange-bar");
  const first = h.add(bar, "first"), middle = h.add(bar, "middle"), last = h.add(bar, "last");
  const hidden = h.add(bar, "hidden", { hidden: true }), disabled = h.add(bar, "disabled"), pointerOnly = h.add(bar, "pointer-only");
  for (const n of [first, middle, last, hidden, disabled]) n.tabIndex = 0;
  disabled.disabled = true; pointerOnly.tabIndex = -1;
  h.TopModal.wireLayer(bar);
  const tab = (extra = {}) => {
    const e = { type: 'keydown', key: 'Tab', preventDefault() { this.defaultPrevented = true; }, ...extra };
    bar.dispatchEvent(e); return e;
  };
  last.focus(); assert.equal(tab().defaultPrevented, true); assert.equal(h.focused(), 'first');
  assert.equal(tab({ shiftKey: true }).defaultPrevented, true); assert.equal(h.focused(), 'last');
  middle.focus(); assert.equal(tab().defaultPrevented, undefined); assert.equal(h.focused(), 'middle');
  for (const extra of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { defaultPrevented: true }]) {
    last.focus(); tab(extra); assert.equal(h.focused(), 'last');
  }
  bar.hidden = true; last.focus(); assert.equal(tab().defaultPrevented, undefined);
});

// #8334 row 9: on My Team the first control is #cz-name. A Tab wrap or a focus
// pull-back there opened the keyboard and took the pad's D-pad.
test("TopModal Tab wrap and pull-back skip a leading text field; Shift+Tab still reaches it", () => {
  const h = bootTopModal(["overlay", "hud-arrange-bar"]), bar = h.layer("hud-arrange-bar");
  // All three <input>s: mini-dom returns selector-list matches grouped by part, not in document order.
  const name = h.add(bar, "cz-name", { tag: "input", type: "text", y: 10 });
  const save = h.add(bar, "save", { tag: "input", type: "button", y: 60 }), last = h.add(bar, "last", { tag: "input", type: "button", y: 110 });
  for (const n of [name, save, last]) n.tabIndex = 0;
  h.TopModal.wireLayer(bar);
  const tab = (extra = {}) => { const e = { type: "keydown", key: "Tab", preventDefault() { this.defaultPrevented = true; }, ...extra }; bar.dispatchEvent(e); return e; };
  last.focus(); tab(); assert.equal(h.focused(), "save", "a forward wrap lands past the text field");
  name.focus(); tab({ shiftKey: true }); assert.equal(h.focused(), "last", "Shift+Tab from the field still wraps");
  const stray = h.add(h.dom.body, "behind", { y: 300 });
  stray.focus(); h.TopModal.onFocusIn({ target: stray });
  assert.equal(h.focused(), "save", "pull-back lands on the first non-text control");
});

test("TopModal.onFocusIn pulls focus to the first SHOWN control, not the first in DOM order", () => {
  const h = bootTopModal(["select"]);
  const select = h.layer("select");
  h.add(select, "filtered-row", { hidden: true, y: 10 });
  h.add(select, "zero-box", { y: 40, w: 0, h: 0 });
  h.add(select, "gone", { y: 70, attrs: { "aria-hidden": "true" } });
  h.add(select, "visible-row", { y: 100 });
  const stray = h.add(h.dom.body, "behind", { y: 300 });
  stray.focus();
  h.TopModal.onFocusIn({ target: stray });
  assert.equal(h.focused(), "visible-row", "hidden, zero-box and aria-hidden controls are skipped");
});

test("TopModal.onFocusIn pulls focus back when Tab parks on <body> outside an open dialog", () => {
  const dom = makeDom({
    readyState: "loading",
    tagFor: (id) => (id === "pmsettings" ? "dialog" : "div"),
  });
  const { els, UiLayers } = layerStack(dom, ["overlay", "pmsettings"]);
  const mo = moShim();
  const sb = sandbox(dom, { UiLayers, MutationObserver: mo.MutationObserver });
  loadDom(sb);
  vm.runInNewContext(src("js/ui/menu-nav.js"), sb, { filename: absSrc("js/ui/menu-nav.js") });
  loadDom(sb); vm.runInNewContext(src("js/ui/modal.js"), sb, { filename: absSrc("js/ui/modal.js") });
  const dlg = els[1];
  assert.equal(dlg.tagName, "DIALOG");
  dlg.hidden = false;
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };
  const close = control(dom, dlg, "pm-settings-close", { y: 10 });
  sb.TopModal.wire(dlg);
  assert.equal(dlg.tabIndex, -1, "dialog is focusable as the wrap-around landing");
  dom.document.activeElement = null;
  sb.TopModal.onFocusIn({ target: dom.document.body });
  assert.equal(dom.document.activeElement && dom.document.activeElement.id, "pm-settings-close",
    "body focus is pulled back into the open dialog");
  close.focus();
  sb.TopModal.onFocusIn({ target: close });
  assert.equal(dom.document.activeElement.id, "pm-settings-close", "in-dialog focus is left alone");
});

/* ── 1. TopModal: focus memory for the hidden-toggled screens ────────────── */

test("TopModal: opening a non-dialog screen lands focus (autofocus > default > selected > first, never a text field)", () => {
  const h = bootTopModal(["overlay", "select"]);
  const select = h.layer("select"); select.hidden = true;
  h.add(select, "sel-track-search", { tag: "input", type: "search", y: 10 });
  const chip = h.add(select, "chip-all", { y: 40, attrs: { "aria-pressed": "true" } });
  h.add(select, "sel-go", { y: 500 });
  h.TopModal.scanLayers();
  h.flip(select, false);
  assert.equal(h.focused(), "chip-all", "the selected control is the landing spot (same rule as the first arrow press)");
  chip.removeAttribute("aria-pressed");
  h.dom.document.activeElement = null;
  h.flip(select, true); h.flip(select, false);
  assert.equal(h.focused(), "chip-all", "with nothing selected: the first usable control that is not a text field");
  const auto = h.add(select, "auto", { y: 540, attrs: { autofocus: "" } });
  h.dom.document.activeElement = null;
  h.flip(select, true); h.flip(select, false);
  assert.equal(h.focused(), "auto", "[autofocus] wins, as it does for a <dialog>");
  assert.equal(h.TopModal.landing(select), auto);
});

test("TopModal: BACK returns focus to the button that opened the screen", () => {
  const h = bootTopModal(["overlay", "select"]);
  const overlay = h.layer("overlay"), select = h.layer("select");
  select.hidden = true;
  const mbRace = h.add(overlay, "mb-race", { y: 10 });
  h.add(overlay, "mb-tt", { y: 50 });
  h.add(select, "chip-all", { y: 10, attrs: { "aria-pressed": "true" } });
  const selBack = h.add(select, "sel-back", { y: 500 });
  h.TopModal.scanLayers();
  mbRace.focus();
  h.flipAll([[overlay, true], [select, false]]);           // mb-race → SELECT
  assert.equal(h.focused(), "chip-all", "focus entered the screen");
  selBack.focus();                                          // Escape presses sel-back
  h.flipAll([[select, true], [overlay, false]]);            // SELECT → title
  assert.equal(h.focused(), "mb-race", "focus is back on the door that opened the screen, not on <body>");
  // Reverse callback order (the flips are one tick either way) gives the same answer.
  const g = bootTopModal(["overlay", "select"]);
  const o2 = g.layer("overlay"), s2 = g.layer("select"); s2.hidden = true;
  const door = g.add(o2, "mb-tt", { y: 10 });
  g.add(s2, "row", { y: 10 });
  const back2 = g.add(s2, "sel-back", { y: 500 });
  g.TopModal.scanLayers();
  door.focus();
  g.flipAll([[s2, false], [o2, true]]);
  back2.focus();
  g.flipAll([[o2, false], [s2, true]]);
  assert.equal(g.focused(), "mb-tt");
});

test("TopModal: a screen reopens on the control it was left from (garage BACK → YOUR CAR)", () => {
  const h = bootTopModal(["overlay", "select", "carsetup"]);
  const overlay = h.layer("overlay"), select = h.layer("select"), garage = h.layer("carsetup");
  select.hidden = true; garage.hidden = true;
  const mbRace = h.add(overlay, "mb-race", { y: 10 });
  h.add(select, "chip-all", { y: 10, attrs: { "aria-pressed": "true" } });
  const selCar = h.add(select, "sel-car", { y: 500 });
  const tab = h.add(garage, "cs-tab-aero", { y: 10, attrs: { role: "tab", "aria-selected": "true" } });
  const csBack = h.add(garage, "cs-back", { y: 500 });
  h.TopModal.scanLayers();
  mbRace.focus();
  h.flipAll([[overlay, true], [select, false]]);
  selCar.focus();
  h.flipAll([[select, true], [garage, false]]);
  assert.equal(h.focused(), "cs-tab-aero", "the garage lands on its selected category");
  assert.equal(tab, h.dom.document.activeElement);
  csBack.focus();
  h.flipAll([[garage, true], [select, false]]);
  assert.equal(h.focused(), "sel-car", "SELECT comes back on YOUR CAR, where it was left");
  selCar.focus();
  // The view-transition path shows the next screen a frame later: hide first, show later.
  h.flip(select, true); h.flip(garage, false);
  csBack.focus();
  h.flip(garage, true);
  assert.equal(h.focused(), "cs-back", "with its screen still hidden, no focus is thrown at sel-car yet");
  h.flip(select, false);
  assert.equal(h.focused(), "sel-car", "…it lands when the screen actually shows");
});

test("TopModal: no focus is restored to a control whose screen is not up (a race started), and dialogs are left to the platform", () => {
  const h = bootTopModal(["overlay", "select", "carsetup", "teampicker", "rotate-device", "photo-controls"]);
  const overlay = h.layer("overlay"), select = h.layer("select"), garage = h.layer("carsetup");
  overlay.hidden = true; garage.hidden = true;
  const selGo = h.add(select, "sel-go", { y: 500 });
  const done = h.add(garage, "cs-done", { y: 500 });
  const dialog = h.layer("teampicker"); dialog.showModal = () => {}; dialog.close = () => {};
  h.add(dialog, "tp-close", { y: 10 });
  const rotate = h.layer("rotate-device"); rotate.hidden = true;
  const rotateBtn = h.add(rotate, "rotate-controls", { y: 10 });
  h.TopModal.scanLayers();
  selGo.focus();
  h.flipAll([[select, true], [garage, false]]);
  done.focus();
  h.flipAll([[garage, true]]);                              // START: everything hides, the HUD is not a layer
  assert.equal(h.focused(), "cs-done", "focus is not thrown at sel-go inside the hidden select screen");
  h.dom.document.activeElement = null;
  h.flip(dialog, false);
  assert.equal(h.focused(), null, "a <dialog> is showModal()'s business, not wired here");
  h.flip(rotate, false);
  assert.equal(h.focused(), null, "rotate-device manages its own focus (selfFocus)");
  assert.notEqual(rotateBtn, h.dom.document.activeElement);
});

test("TopModal.scanLayers wires every non-dialog UiLayers layer except the ones that place their own focus", () => {
  const s = code("js/ui/modal.js");
  assert.match(s, /if \(selfFocus\(id\)\) continue;/, "the selfFocus DEFS flag (layer-flags-pin.test.mjs pins the list)");
  assert.match(s, /el\.tagName !== "DIALOG"\) wireLayer\(el\)/, "dialogs keep showModal()/close() focus handling");
  assert.match(s, /return \{ wire, onEscape, onFocusIn, wireLayer, scanLayers, landing, keepFocus, syncMenuIsolation, escapeFirst, escapeTop, claimEscape, onEscapeClaim, onClickShield \}/);
});

test("TopModal isolates the title menu behind dialog and non-dialog sheets", () => {
  const h = bootTopModal(["overlay", "vsfriend", "carsetup"]);
  const menu = h.layer("overlay"), friend = h.layer("vsfriend"), garage = h.layer("carsetup");
  friend.hidden = true; garage.hidden = true;
  h.TopModal.scanLayers();
  assert.equal(h.TopModal.syncMenuIsolation(), false);
  assert.equal(menu.inert, false);
  assert.equal(menu.getAttribute("aria-hidden"), null);

  h.flip(friend, false);
  assert.equal(menu.inert, true, "a top dialog removes the visible title controls from interaction");
  assert.equal(menu.getAttribute("aria-hidden"), "true");
  h.flipAll([[friend, true], [garage, false]]);
  assert.equal(menu.inert, true, "the non-showModal garage gets the same background isolation");
  h.flip(garage, true);
  assert.equal(menu.inert, false);
  assert.equal(menu.getAttribute("aria-hidden"), null, "closing the last sheet restores the title");
});

/* ── 6. The shell: every screen has a name; announcements are live ───────── */

function loadLayerIds() {
  const sb = sandbox(makeDom());
  vm.runInNewContext(src("js/ui/layers.js"), sb, { filename: absSrc("js/ui/layers.js") });
  return sb.UiLayers.LAYER_IDS;
}

function openTag(id) {
  const m = HTML.match(new RegExp(`<(div|dialog|section|aside|main)\\s[^>]*\\bid="${id}"[^>]*>`));
  return m ? m[0] : null;
}
const ids = new Set([...HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

test("every layer in the shell is a named region or dialog, and #announce is a live region", () => {
  const SKIP = {
    overlay: "title page is role=main (pinned below), not a region-over-itself",
    "photo-controls": "a toolbar of labelled buttons over the free camera, not a screen",
    "ceremony-podium": "the built podium is checked by podium-beat.test.mjs",
    "ceremony-cooldown": "named region built by RaceCeremony",
    "ceremony-parc": "named region built by ParcFerme",
    "hud-arrange-bar": "a named toolbar built by HudArrange, covered by its editor tests",
    "dock-edit-bar": "a named toolbar built by DockToolbar, covered by its editor tests",
    "thumb-trainer": "a named region built by ThumbTrainer on demand, covered by thumb-trainer.test.mjs",
    learn: "dialog created on demand, covered by the Learn door test below",
    "trophy-cabinet": "dialog created on demand by DriverLicence",
    // Pre-race plate: role=status (not region/dialog); named via aria-label.
    loading: "status plate — announces once, not a navigable region",
  };
  assert.equal(/^<main\s[^>]*aria-label="Title menu"/.test(openTag("overlay") || ""), true, "#overlay is the titled <main> landmark (#11112)");
  for (const id of loadLayerIds()) {
    // Built on demand: tests/specs/appearance-orientation.spec.js checks the live dialog's name and its Escape door.
    if (id === "screen-arranger") continue;
    if (SKIP[id]) continue;
    const tag = openTag(id);
    assert.ok(tag, `#${id} is in index.html`);
    const isDialog = tag.startsWith("<dialog");
    assert.ok(isDialog || /\brole="(region|dialog)"/.test(tag), `#${id}: a non-dialog screen carries role=region`);
    const by = tag.match(/aria-labelledby="([^"]+)"/);
    const label = /aria-label="[^"]+"/.test(tag);
    if (id === "datahub") {
      assert.match(read("js/data/hub.js"), /setAttribute\("aria-labelledby", "dh-title"\)/, "#datahub is named at build time by hub.js");
      continue;
    }
    assert.ok(by || label, `#${id} has an accessible name`);
    if (by) for (const ref of by[1].split(/\s+/)) assert.ok(ids.has(ref), `#${id} aria-labelledby → #${ref} exists`);
  }
  // #loading stays role=status + data-esc="none" (Escape refused; pause via KeyP
  // is refused in platform-session.js). Pin both so the layer list cannot drift
  // back to a nameless / Esc-open plate.
  const loadingTag = openTag("loading");
  assert.ok(loadingTag, "#loading is in index.html");
  assert.match(loadingTag, /role="status"/, "#loading announces as status");
  assert.match(loadingTag, /aria-label="[^"]+"/, "#loading has an accessible name");
  assert.match(loadingTag, /data-esc="none"/, "#loading refuses Escape");
  // #announce (LIGHTS OUT, FINAL LAP, SAVE RESTORED…) is visual only; its spoken twin
  // #announce-live is the one polite live region, so nothing is read twice.
  assert.match(openTag("announce-live"), /role="status"[^>]*aria-live="polite"/, "#announce-live is the polite live region");
  assert.match(openTag("announce"), /aria-hidden="true"/, "#announce is hidden from AT");
  assert.doesNotMatch(openTag("announce"), /role="status"/, "#announce is not a second live region");
  // Source-integrity's rule stands: no <div> claims role=dialog / aria-modal.
  for (const id of ["select", "career", "carsetup", "lighting", "camtune"]) {
    assert.doesNotMatch(openTag(id), /role="dialog"|aria-modal/, `#${id} is a region, not a fake modal`);
  }
});

test("Escape/back is one behaviour: every layer names its own door, and every door exists", () => {
  const NO_DOOR = { overlay: "the title has nothing to go back to", "rotate-device": "CSS-gated blocker; Escape falls through to pause" };
  assert.ok(loadLayerIds().includes("loading"), "#loading is in UiLayers.LAYER_IDS so Escape/anyOpen see it");
  for (const id of loadLayerIds()) {
    if (id === "ceremony-podium") continue;   // podium-beat.test.mjs checks the rendered Continue door
    if (id === "ceremony-cooldown" || id === "ceremony-parc") {
      const cooldown = id === "ceremony-cooldown";
      const owner = read(cooldown ? "js/race/ceremony.js" : "js/race/parc-ferme.js");
      const button = read(cooldown ? "js/race/cooldown-lap.js" : "js/race/parc-ferme.js");
      assert.ok(owner.includes(`setAttribute("data-esc-close", "${id}-skip")`));
      assert.ok(button.includes(`.id = "${id}-skip"`) || button.includes(`Dom.skipButton({ id: "${id}-skip"`));   // the one SKIP builder (#9576 m2)
      continue;
    }
    if (id === "screen-arranger") continue;   // the live dialog's door: appearance-orientation.spec.js
    if (id === "learn") continue; // the on-demand dialog is covered below
    if (id === "trophy-cabinet") continue; // DriverLicence builds the dialog and names data-esc-close
    if (id === "dock-edit-bar") continue; // dock-layout.test.mjs drives Back through the live Cancel control.
    if (id === "thumb-trainer") continue; // thumb-trainer.test.mjs: data-esc-close names its BACK
    if (id === "hud-arrange-bar") {
      assert.match(read("js/ui/hud-arrange.js"), /setAttribute\("data-esc-close", "hud-arrange-cancel"\)/);
      assert.match(read("js/ui/hud-arrange.js"), /mk\("Cancel", "[^"]+", \(\) => requestClose\(false\), "hud-arrange-cancel"\)/);
      continue;
    }
    const tag = openTag(id);
    if (NO_DOOR[id]) { assert.doesNotMatch(tag, /data-esc/, `#${id} refuses no key and names no door`); continue; }
    if (id === "photo-studio") {
      const photo = read("js/ui/photo-studio-ui.js");
      assert.doesNotMatch(tag, /data-esc-close/, "the cold shell has no close button");
      assert.match(photo, /root\.setAttribute\("data-esc-close", "ps-close"\)/);
      assert.match(photo, /button\("DONE", \(\) => close\(true\), "ps-close"\)/);
      continue;
    }
    const via = tag.match(/data-esc-close="([^"]+)"/);
    if (!via) { assert.match(tag, /data-esc="none"/, `#${id} either names a close control or refuses Escape outright`); continue; }
    const inShell = ids.has(via[1]);
    const built = new RegExp(`\\.id = "${via[1]}"`).test(read("js/data/hub.js"));
    const titleDoor = id === "tl-editor" && via[1] === "tl-cancel" && /btn\("tl-cancel", "Cancel", "Discard title changes", \(\) => exit\(false\)\)/.test(read("js/ui/title-layout.js"));
    assert.ok(inShell || built || titleDoor, `#${id} → #${via[1]} exists (shell or declared dynamic owner)`);
  }
  // Both Escape paths press the same control: the dialog `cancel` and the document keydown.
  const tm = code("js/ui/modal.js");
  assert.match(tm, /el\.addEventListener\("cancel"[\s\S]*?getAttribute\("data-esc-close"\)[\s\S]*?btn\.click\(\)/);
  assert.match(tm, /function onEscape[\s\S]*?getAttribute\("data-esc-close"\)[\s\S]*?btn\.click\(\)/);
});

// #7151 (#6455 row 8, safe half): the shell <dialog> doors drifted between
// `<button type="button">` and a bare `<button>`. No shell dialog holds a
// <form>, so a bare button submits nothing and the type attribute is the only
// difference: every door now spells it the same way.
test("every shell <dialog>'s Escape door is a <button type=\"button\"> and no dialog holds a <form>", () => {
  const shell = read("index.html").replace(/<!--[\s\S]*?-->/g, "");
  const drift = [];
  let doors = 0;
  for (const m of shell.matchAll(/<dialog\b([^>]*)>([\s\S]*?)<\/dialog>/g)) {
    const id = (m[1].match(/\bid="([^"]+)"/) || [])[1] || "(anonymous)";
    if (/<form\b/.test(m[2])) drift.push(`#${id} holds a <form>`);
    const via = m[1].match(/data-esc-close="([^"]+)"/);
    if (!via) continue;
    const btn = shell.match(new RegExp(`<button\\b[^>]*\\bid="${via[1]}"[^>]*>`));
    if (!btn) drift.push(`#${id} → #${via[1]} is not a shell <button>`);
    else if (!/\btype="button"/.test(btn[0])) drift.push(`#${via[1]} (door of #${id}) lacks type="button"`);
    doors++;
  }
  assert.deepEqual(drift, []);
  assert.ok(doors >= 19, `found ${doors} shell dialog doors`);
});

test("Learn opens a named modal and returns focus to the selected lesson after unloading", async () => {
  const dom = makeDom();
  let top = "settings";
  let onMessage;
  let wired;
  let loads = 0;
  const launches = [];
  const replies = [];
  const queue = [];
  const origin = "https://apex.example";
  let scrollFadeRefreshes = 0;
  const stampPaneOverflow = () => {
    const pane = dom.byId("learn")?.querySelector?.(".pane");
    if (!pane || pane._learnHintStamped) return;
    Object.defineProperty(pane, "scrollHeight", { value: 800 });
    Object.defineProperty(pane, "clientHeight", { value: 200 });
    Object.defineProperty(pane, "scrollTop", { value: 0, writable: true });
    pane._learnHintStamped = true;
  };
  const sb = sandbox(dom, {
    I18n: i18nStub(), Career: { data: () => null },
    ApexRoster: { LAZY_LEARN: ["js/learn-drills/registry.js", "js/learn-drills/aero.js", "js/ui/learn-door.js"] },
    ScriptLoader: { create: () => ({ load: async (files) => {
      loads++;
      for (const f of files) vm.runInNewContext(src(f), sb, { filename: absSrc(f) });
      return true;
    } }) },
    UiLayers: { top: () => dom.byId(top) },
    TopModal: { wire: (dialog) => {
      wired = dialog;
      dialog.addEventListener("cancel", () => dom.byId(dialog.getAttribute("data-esc-close")).click());
    } },
    addEventListener: (type, cb) => { if (type === "message") onMessage = cb; },
    location: { origin },
    queueMicrotask: (cb) => queue.push(cb),
    ScrollFade: {
      refresh() {
        scrollFadeRefreshes++;
        stampPaneOverflow();
        const pane = dom.byId("learn")?.querySelector?.(".pane");
        if (pane && pane.scrollTop === 0 && pane.scrollHeight > pane.clientHeight + 2) pane.classList.add("sf-b");
      },
      paintAll() { this.refresh(); },
    },
  });
  vm.runInNewContext(src("js/ui/dom.js"), sb, { filename: absSrc("js/ui/dom.js") });
  dom.byId("menu-buttons").dataset.destinations = "true";
  vm.runInNewContext(src("js/ui/title-menu.js"), sb, { filename: absSrc("js/ui/title-menu.js") });
  let aeroLaunches = 0;
  sb.TitleMenu.create({ $: dom.byId, state: "menu", soundOn: false, store: {} }, (tab, options) =>
    new Promise(resolve => launches.push({ tab, options, resolve })), () => { aeroLaunches++; });
  const door = dom.byId("mb-learn");
  assert.equal(door.parentNode.id, "menu-explore");
  door.click();
  assert.equal(wired, undefined, "another title layer claims the screen");
  assert.equal(loads, 0);
  top = "overlay";
  door.click();
  await new Promise(setImmediate);
  assert.equal(loads, 1);
  const dialog = dom.byId("learn");
  const frame = dom.byId("learn-lab");
  frame.contentWindow = { postMessage: (msg, target) => replies.push([msg.type, target]) };
  top = "learn";
  assert.equal(wired, dialog);
  assert.equal(dialog.parentNode, dom.document.body);
  assert.equal(dialog.tagName, "DIALOG");
  assert.equal(dialog.hidden, false);
  assert.equal(dom.byId(dialog.getAttribute("aria-labelledby")).textContent, "LEARN");
  assert.ok(scrollFadeRefreshes >= 1, "first open calls ScrollFade.refresh()");
  assert.ok(dialog.querySelector(".pane").classList.contains("sf-b"), "index shows a scroll hint before any scroll");
  const opens = scrollFadeRefreshes;
  dialog.hidden = true;
  top = "overlay";
  door.click();
  await new Promise(setImmediate);
  top = "learn";
  assert.ok(scrollFadeRefreshes > opens, "second open calls ScrollFade.refresh() again");
  assert.ok(dialog.querySelector(".pane").classList.contains("sf-b"), "second open still shows the hint");
  const close = dom.byId(dialog.getAttribute("data-esc-close"));
  const lesson = dom.byId("learn-open-aero");
  assert.equal(lesson.autofocus, true);
  assert.equal(frame.getAttribute("src"), null);
  lesson.click();
  assert.equal(frame.title, "Aero Lab");
  assert.equal(frame.getAttribute("src"), "learn/aero/index.html");

  const data = { type: "apex-learn-close" };
  onMessage({ origin: "https://other.example", source: frame.contentWindow, data });
  onMessage({ origin, source: {}, data });
  assert.equal(dialog.hidden, false);
  onMessage({ origin, source: frame.contentWindow, data });
  assert.equal(dialog.hidden, false);
  assert.equal(dom.document.activeElement, lesson);
  assert.equal(frame.getAttribute("src"), null);
  for (const [id, title] of [["braking", "Grip & Braking"], ["vsc", "VSC Pit Strategy"]]) {
    const button = dom.byId("learn-open-" + id);
    button.click();
    assert.equal(frame.title, title);
    assert.equal(frame.getAttribute("src"), "learn/" + id + "/index.html");
    close.click();
    assert.equal(dom.document.activeElement, button);
    assert.equal(frame.getAttribute("src"), null);
  }
  dom.byId("learn-open-telemetry").click();
  assert.equal(frame.title, "Telemetry Detective");
  assert.equal(frame.getAttribute("src"), "learn/telemetry/index.html");
  const drill = { type: "apex-learn-scenario", id: "aero" };
  await onMessage({ origin, source: frame.contentWindow, data: drill });
  assert.equal(aeroLaunches, 0, "another lesson cannot launch the Aero Drill");
  assert.equal(dialog.hidden, false);
  const transfer = { type: "apex-learn-telemetry" };
  const send = () => onMessage({ origin, source: frame.contentWindow, data: transfer });
  await onMessage({ origin, source: {}, data: transfer });
  assert.equal(launches.length, 0);
  const opening = send();
  await send();
  assert.equal(launches.length, 1, "pending handoff is shared");
  const handoff = launches.shift();
  assert.equal(handoff.tab, "telemetry");
  assert.equal(handoff.options.from, dialog);
  assert.equal(handoff.options.isCurrent(), true);
  top = "datahub";
  handoff.resolve(true);
  await opening;
  assert.equal(dialog.hidden, false);
  assert.equal(frame.getAttribute("src"), "learn/telemetry/index.html");
  top = "learn";
  handoff.options.onClose();
  assert.equal(dom.document.activeElement, frame);
  assert.deepEqual(replies, [["apex-learn-telemetry-return", origin]]);

  const failed = send();
  launches.shift().resolve(false);
  await failed;
  assert.deepEqual(replies.pop(), ["apex-learn-telemetry-unavailable", origin]);

  const stale = send();
  close.click();
  const abandoned = launches.shift();
  assert.equal(abandoned.options.isCurrent(), false);
  abandoned.resolve(false);
  await stale;
  assert.equal(replies.length, 1, "stale lesson receives no reply");

  close.click();
  assert.equal(dialog.hidden, true);
  top = "overlay";
  queue.shift()();
  assert.equal(dom.document.activeElement, door);
  door.click();
  top = "learn";
  lesson.click();
  await onMessage({ origin, source: {}, data: drill });
  await onMessage({ origin, source: frame.contentWindow, data: { ...drill, id: "unknown" } });
  assert.equal(dialog.hidden, false);
  assert.equal(aeroLaunches, 0);
  await onMessage({ origin, source: frame.contentWindow, data: drill });
  assert.equal(dialog.hidden, true);
  top = "overlay";
  queue.shift()();
  assert.equal(aeroLaunches, 1);
  door.click();
  dialog.dispatchEvent({ type: "cancel" });
  assert.equal(dialog.hidden, true);
  assert.equal(frame.getAttribute("src"), null);
});


test("setting-row chevrons are pointer-only decoration; the named select owns accessibility", () => {
  const rows = read("js/ui/setting-row.js");
  assert.match(rows, /pointerOnly\(p\)/);
  assert.match(rows, /tabIndex\s*=\s*-1/);
  assert.match(rows, /setAttribute\("aria-hidden",\s*"true"\)/);
  for (const tag of HTML.matchAll(/<button\b[^>]*\bdata-step="(?:-1|1)"[^>]*>/g)) {
    assert.match(tag[0], /\baria-label="[^"]+"/, tag[0]);
  }
});

// UI-06 (hunt2): from a disabled CUSTOM value › skipped the first option.
test("setting-row chevrons step from a disabled CUSTOM to its real neighbours", () => {
  const mk = (tag) => ({ tagName: tag.toUpperCase(), children: [], attrs: {}, disabled: false, value: "",
    appendChild(c) { this.children.push(c); return c; }, replaceChildren() { this.children = []; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener() {} });
  const ctx = { window: {}, document: { createElement: mk, getElementById: () => null } };
  vm.createContext(ctx);
  loadDom(ctx);
  vm.runInContext(read("js/ui/setting-row.js"), ctx, { filename: absSrc("js/ui/setting-row.js") });
  const SR = ctx.window.SettingRow;
  const row = mk("div"), wrap = mk("div"), prev = mk("button"), sel = mk("select"), next = mk("button");
  prev.attrs["data-step"] = "-1"; next.attrs["data-step"] = "1";
  wrap.children = [prev, sel, next]; row.children = [wrap];
  let cur = "custom";
  SR.wire(row, { values: [["off", "OFF"], ["corner", "CORNERS"], ["full", "FULL"], ["custom", "CUSTOM", true]],
    read: () => cur, write: (v) => { cur = v; } });
  next.onclick({});
  assert.equal(cur, "off", "› from CUSTOM wraps to the first option, not the second");
  cur = "custom"; prev.onclick({});
  assert.equal(cur, "full", "‹ from CUSTOM is the option before it");
  next.onclick({}); assert.equal(cur, "off", "› from FULL skips the disabled CUSTOM");
  prev.onclick({}); assert.equal(cur, "full", "‹ from OFF skips it too");
});

test("the steering Advanced disclosure exposes button and expanded state semantics", () => {
  const summary = HTML.match(/<summary[^>]*\bid="adv-more"[^>]*>/);
  assert.ok(summary, "#adv-more exists");
  assert.doesNotMatch(summary[0], /\srole=/, "the native <summary> role stays (#11112 G584)");
  assert.match(summary[0], /\baria-expanded="false"/);
  assert.match(summary[0], /\baria-controls="adv-extra"/);
  assert.match(read("js/input/steer-tuning.js"),
    /adv-details[\s\S]*toggle[\s\S]*adv-more[\s\S]*aria-expanded/,
    "the native details toggle mirrors its open state explicitly");
});

/* ── 7. Lockstep: the layer lists agree ──────────────────────────────────── */

function stringConst(file, name) {
  const s = code(file);
  const m = s.match(new RegExp(`const ${name} = ([\\s\\S]*?);\\n`));
  assert.ok(m, `${name} in ${file}`);
  return new Function("return " + m[1])();
}

test("ScrollFade.SCREENS and AriaState.ROOTS cover every UiLayers layer that scrolls or selects", () => {
  const layers = loadLayerIds();
  const screens = new Set(stringConst("js/ui/scroll-fade.js", "SCREENS").split(",").map((s) => s.trim().slice(1)));
  const roots = new Set(stringConst("js/ui/aria-state.js", "ROOTS").split(",").map((s) => s.trim().slice(1)));
  const SKIP = {
    "rotate-device": "CSS-gated, never toggled by `hidden`; two buttons, no scroll region, no selected state",
    "photo-controls": "no scroll region; its buttons are actions, none carries a selected class",
    "screen-arranger": "mounted on demand, native overflow and native region and step selects",
    "ceremony-podium": "dynamic story and Continue action; no scroll pane or selectable chips",
    "ceremony-cooldown": "skip action without a scroll pane or selectable chips",
    "ceremony-parc": "skip action without a scroll pane or selectable chips",
    "hud-arrange-bar": "dynamic toolbar uses native overflow and select state, no selected-class chips",
    "dock-edit-bar": "dynamic toolbar uses native overflow and select state, no selected-class chips",
    "thumb-trainer": "built on demand; fixed panel with no scroll pane, its chips use aria-pressed",
    loading: "status plate — no scroll region, no selected chips",
    learn: "the Aero Lab iframe owns its own scroll and control states",
  };
  for (const id of layers) {
    if (SKIP[id]) continue;
    assert.ok(screens.has(id), `ScrollFade watches #${id}'s hidden flip`);
    assert.ok(roots.has(id), `AriaState observes #${id}`);
  }
  for (const id of [...screens, ...roots]) assert.ok(layers.includes(id), `#${id} is a UiLayers layer`);
});

test("circuit tiles announce the chosen one: select-screen paints aria-pressed, AriaState stands aside", () => {
  // trackTile builds a plain <button class="track-row[ active]">; its callers then write
  // aria-pressed themselves (Dom.paintPressed right after trackTile, on a cached re-attach
  // and in the click handler). AriaState's claimed() skips a button whose aria-pressed it
  // did not write, so a path that flips .active without repainting stays silent.
  const tile = code("js/ui/select-screen.js").match(/function trackTile\([\s\S]*?\n}\n/);
  assert.ok(tile, "trackTile in js/ui/select-screen.js");
  assert.match(tile[0], /createElement\(opts && opts\.readOnly \? "div" : "button"\)/, "a pickable tile is a <button>");
  assert.match(tile[0], /"track-row" \+ \(opts && opts\.active \? " active" : ""\)/, "the chosen tile carries .active");
  assert.doesNotMatch(tile[0], /aria-selected|aria-checked|aria-pressed|"role"|data-aria-toggle/,
    "trackTile leaves the pressed state to its caller");
  assert.match(code("js/ui/select-screen.js"),
    /trackTile\(t, i, \{ active: i === G\.trackIdx[^\n]*\n(?:[^\n]*\n){0,3}?\s*Dom\.paintPressed\(row, i === G\.trackIdx\)/,
    "a freshly built tile is painted right after trackTile");
  // Behaviour: a #select strip painted the renderer's way, then AriaState over it.
  const dom = makeDom();
  const strip = dom.makeElement("div", "sel-tracks");
  dom.byId("select").appendChild(strip);
  const sb = sandbox(dom, { MutationObserver: moShim().MutationObserver });
  const Dom = vm.runInContext("Dom", loadDom(sb));
  const tiles = [0, 1, 2].map(() => {
    const b = dom.makeElement("button");
    b.className = "track-row"; b.classList.add("track-row");
    strip.appendChild(b);
    return b;
  });
  const pick = (at) => tiles.forEach((b, i) => { b.classList.toggle("active", i === at); Dom.paintPressed(b, i === at); });
  const pressed = () => tiles.map((b) => b.getAttribute("aria-pressed"));
  pick(1);
  vm.runInNewContext(src("js/ui/aria-state.js"), sb, { filename: absSrc("js/ui/aria-state.js") });
  assert.deepEqual(pressed(), ["false", "true", "false"]);
  pick(2);
  sb.AriaState.sync();
  assert.deepEqual(pressed(), ["false", "false", "true"], "the click handler's repaint follows a new pick");
  tiles[2].classList.remove("active"); tiles[0].classList.add("active");
  sb.AriaState.sync();
  assert.deepEqual(pressed(), ["false", "false", "true"], "a bare class flip is not announced: AriaState stands aside");
});

/* ── 5 + touch targets: measured from the rules, not the screen ──────────── */

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hex2 = (n) => Math.round(n).toString(16).padStart(2, "0");
function blend(rgba, bg) {
  const m = rgba.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\)/);
  if (!m) return null;
  const a = m[4] == null ? 1 : parseFloat(m[4]);
  const b = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return "#" + [m[1], m[2], m[3]].map((v, i) => hex2(parseFloat(v) * a + b[i] * (1 - a))).join("");
}
function resolveColor(value, tokens, bg) {
  const v = value.trim();
  const tok = v.match(/^var\((--[\w-]+)\)$/);
  if (tok) return resolveColor(decl(tokens, ":root", tok[1]), tokens, bg);
  if (v.startsWith("#")) return v.length === 4 ? "#" + [...v.slice(1)].map((c) => c + c).join("") : v;
  return blend(v, bg);
}

test("menus.css text colours clear AA over the darkest sheet ground", () => {
  const tokens = cssRules(read("css/tokens.css"));
  const menus = cssRules(readCssSource("css/menus.css"));
  const bg = decl(tokens, ":root", "--bg");
  assert.equal(bg, "#0c0c14", "the darkest ground a sheet can sit over");
  for (const sel of ["#customize .cz-sep", "#customize .cz-row"]) {
    const c = resolveColor(decl(menus, sel, "color"), tokens, bg);
    assert.ok(c, `${sel} colour resolves`);
    assert.ok(contrast(c, bg) >= 4.5, `${sel} ${decl(menus, sel, "color")} → ${c} is ${contrast(c, bg).toFixed(2)}:1 over ${bg}; AA needs 4.5:1`);
  }
  assert.equal(decl(menus, "#customize .cz-sep", "color"), "var(--dim)", "the separator label uses the dim-text token, not a bespoke alpha");
});

// #8334 findings 1, 2, 6. --fs-micro is 14px, so these labels need 4.5:1.
// ax-none keeps the dash and the strike; ot-cool keeps --dim and the left
// stripe and does not fade the plate; the garage orbit hint sits on --carbon.
test("no-aero, earned-overtake, and the orbit hint clear AA (#8334)", () => {
  const tokens = cssRules(read("css/tokens.css"));
  const hud = cssRules(readCssSource("css/hud.css"));
  const garage = cssRules(readCssSource("css/carsetup.css"));
  const scene = decl(tokens, ":root", "--bg");
  const plateSel = "#hud-ot:is(.ot-off, .ot-cool), #hud-aero:is(.ax-off, .ax-none)";
  const plateInk = decl(hud, plateSel, "background");
  assert.equal(scene, "#0c0c14", "the dark scene behind the HUD plate");
  assert.equal(plateInk, "rgba(8, 8, 14, 0.78)", "idle aero and overtake chips share the fixed plate");
  assert.equal(decl(tokens, ":is(#hud, #announce, #game-metrics, #pm-hud-sample > *)", "--dim"), decl(tokens, ":root", "--dim"),
    "the HUD restates --dim, so a chip's var(--dim) is the token this check resolves");
  const plate = blend(plateInk, scene);
  const sky = blend(plateInk, "#ffffff");
  const aa = (sel, bg, label) => {
    assert.equal(decl(hud, sel, "color"), "var(--dim)", `${sel} uses --dim`);
    const c = resolveColor(decl(hud, sel, "color"), tokens, bg);
    const ratio = contrast(c, bg);
    assert.ok(ratio >= 4.5, `${sel} ${label} is ${ratio.toFixed(2)}:1; AA needs 4.5:1`);
  };
  aa("#hud-aero.ax-none", plate, "over the HUD plate");
  aa("#hud-aero.ax-none", sky, "over the plate on a light sky");
  aa("#hud-ot.ot-cool", plate, "over the HUD plate");
  aa("#hud-ot.ot-cool", sky, "over the plate on a light sky");
  assert.equal(decl(hud, "#hud-aero.ax-none", "border"), "1px dashed var(--plate-line)", "ax-none keeps the dash");
  assert.equal(decl(hud, "#hud-aero.ax-none", "text-decoration"), "line-through", "ax-none keeps the strike");
  assert.equal(decl(hud, "#hud-ot.ot-cool", "opacity"), null, "ot-cool does not fade the chip or its plate");
  assert.equal(decl(hud, "#hud-ot.ot-cool", "border-left"), "3px solid color-mix(in srgb, var(--ot-hue) 50%, transparent)", "ot-cool keeps the left stripe");
  assert.equal(decl(garage, "#cs-cam-panel", "background"), "var(--carbon)", "the orbit hint sits on the camera panel");
  const carbon = resolveColor(decl(tokens, ":root", "--carbon"), tokens, scene);
  assert.equal(carbon, "#15151E", "the garage carbon the finding measures");
  assert.equal(decl(garage, ".cs-view-hint", "color"), "var(--dim)", "the orbit hint uses --dim");
  const hint = resolveColor(decl(garage, ".cs-view-hint", "color"), tokens, carbon);
  const hintRatio = contrast(hint, carbon);
  assert.ok(hintRatio >= 4.5, `.cs-view-hint is ${hintRatio.toFixed(2)}:1 on ${carbon}; AA needs 4.5:1`);
});

test("menu touch targets are token-sized, and the touch ladder lifts every token to ≥ 44px", () => {
  const tokens = cssRules(read("css/tokens.css"));
  const menus = cssRules(readCssSource("css/menus.css"));
  const comps = cssRules(readCssSource("css/components.css"));
  const floor = (v) => parseFloat((v || "").match(/max\((\d+)px/)?.[1] || "0");
  // Primary controls: --tap is 44px on a mouse pointer and 52px on touch.
  assert.ok(floor(decl(tokens, ":root", "--tap")) >= 44, `--tap ${decl(tokens, ":root", "--tap")}`);
  assert.ok(floor(decl(tokens, "body:not(.desktop)", "--tap")) >= 44);
  for (const sel of [".track-row", ".team-tile", "#soundbtn"]) {
    assert.equal(decl(menus, sel, "min-height"), "var(--tap)", `${sel} is a --tap box`);
  }
  assert.equal(decl(comps, ".bigbtn", "min-height"), "var(--tap)", "the title doors and every sheet BACK/START are --tap boxes");
  // Secondary chips: 40px for a mouse (chips are secondary), 46px on touch —
  // the ≥ 44px rule holds where a finger is the pointer.
  assert.equal(decl(menus, ".sel-chip", "min-height"), "var(--chip-h)");
  assert.equal(decl(menus, "#sel-track-search", "min-height"), "var(--chip-h)");
  assert.ok(floor(decl(tokens, "body:not(.desktop)", "--chip-h")) >= 44, `--chip-h on touch ${decl(tokens, "body:not(.desktop)", "--chip-h")}`);
  assert.ok(ruleFor(menus, "#sel-track-filter .sel-chip"), "filter chips inherit the chip box (padding-only override)");
  assert.equal(decl(menus, "#sel-track-filter .sel-chip", "min-height"), null, "…and do not shrink it");
});

// THE SESSION ONLY BANNER (#save-warning). It was injected by insertAdjacentHTML
// as a role=alert unhidden and filled in one step (the pattern NVDA, JAWS and
// VoiceOver miss), with 24 px buttons, no way to put it away, and no rule to
// stand it down in a race — where it sat in .hud-top's top-centre box all
// session. Static, spoken once, dismissible, and out of the way of the HUD.
test("the SAVING UNAVAILABLE banner is static, spoken once, dismissible, and stands down in a race", () => {
  const m = HTML.match(/<aside id="save-warning"([^>]*)>([\s\S]*?)<\/aside>/);
  assert.ok(m, "index.html owns the banner (AGENTS.md: index.html owns ALL static DOM)");
  assert.match(m[1], /\bhidden\b/, "it boots hidden");
  assert.doesNotMatch(m[1], /role="alert"|aria-live/, "not a live region: it is spoken through #announce-live");
  for (const id of ["save-warning-title", "save-warning-detail", "save-retry", "save-export", "save-dismiss"])
    assert.match(m[2], new RegExp(`id="${id}"`), `#${id} is part of the static banner`);
  assert.match(m[2], /<button id="save-dismiss" type="button" aria-expanded="true">/, "DISMISS is a disclosure toggle");

  const sel = code("js/ui/select-screen.js");
  assert.doesNotMatch(sel, /insertAdjacentHTML\([^)]*save-warning/, "the banner is no longer injected at runtime");
  assert.match(sel, /store\.writeFailed/, "it asks whether a WRITE failed, not whether anything ever threw");
  assert.doesNotMatch(sel, /if \(store\.broken\) showSaveWarning/, "a corrupt-key READ must not raise it");
  assert.match(sel, /\$\("announce-live"\)/, "spoken through the always-present polite region");
  assert.doesNotMatch(sel, /setTimeout\(\(\) => \{ live\.textContent =/, "never times its own #announce-live write");
  assert.match(sel, /setAttribute\("aria-expanded", on \? "false" : "true"\)/, "the toggle reports its state");

  const css = cssRules(readCssSource("css/overlays.css"));
  assert.equal(decl(css, "#save-warning button", "min-height"), "var(--tap)", "≥ 44 px (52 on touch), not the 24 px --tap-min");
  assert.ok(ruleFor(css, /(^|, )body\.in-race #save-warning(,|$)/), "hidden during a race");
  assert.ok(ruleFor(css, /body:has\(> dialog\[open\]\) #save-warning/), "hidden under an open dialog, where it is inert");
  assert.equal(decl(css, "#save-warning[data-collapsed] > :not(#save-dismiss)", "display"), "none", "DISMISS folds it to its toggle");
});

test("dense-Home title doors with a hidden .mb-sub keep the subtitle in aria-label", () => {
  // Dense Home hides .mb-sub (css/menu-destinations.css #menu-buttons .mb-sub);
  // without aria-label the subtitle vanishes from the accessible name.
  const want = {
    "mb-practice": "Practice — Goals &amp; checkpoints",
    "mb-photo": "Photo Studio — Capture &amp; backgrounds",
    "mb-garage": "Garage — Setup &amp; livery",
  };
  const got = {};
  for (const id of Object.keys(want)) {
    const m = HTML.match(new RegExp("<button[^>]*\\bid=\"" + id + "\"[^>]*>"));
    got[id] = m ? ((m[0].match(/aria-label="([^"]*)"/) || [])[1] || null) : null;
  }
  assert.deepEqual(got, want);
});

/* ── UI hunt 2026-10-29 (844x390 touch walk): #3 ghost tap, #4 opener, #9 dialog Tab ── */

test("TopModal: an app that focuses inside its screen first still gets focus back on the door at close (#4)", () => {
  // GARAGE and PRACTICE focus their own control BEFORE the hidden-flip callback,
  // so onLayerShow saw focus inside and recorded no opener: close fell to <body>.
  const h = bootTopModal(["overlay", "carsetup"]);
  const overlay = h.layer("overlay"), garage = h.layer("carsetup");
  garage.hidden = true;
  h.add(overlay, "mb-race", { y: 10 });
  const door = h.add(overlay, "mb-garage", { y: 60 });
  const cam = h.add(garage, "cs-cam", { y: 10 });
  h.TopModal.scanLayers();
  door.focus();
  garage.hidden = false;                       // the click handler shows the garage…
  cam.focus();                                 // …and focuses its camera button at once
  h.TopModal.onFocusIn({ target: cam, relatedTarget: door });
  h.flip(garage, false);
  assert.equal(h.focused(), "cs-cam", "the app's own focus stands");
  h.flip(garage, true);
  assert.equal(h.focused(), "mb-garage", "CLOSE GARAGE returns to the door, not <body>");
});

// UI hunt 3 (1280×800 keyboard walk): GARAGE closes behind the loading plate
// and shows the title a beat later, so the opener's screen was not up at hide
// time and focus fell to <body> — round 1's fix only covered the direct path.
test("TopModal: an opener whose screen returns after a loading plate gets focus when it shows", () => {
  const h = bootTopModal(["overlay", "carsetup", "loading"]);
  const overlay = h.layer("overlay"), garage = h.layer("carsetup"), plate = h.layer("loading");
  garage.hidden = true; plate.hidden = true;
  h.add(overlay, "mb-race", { y: 10 });                     // the title's own landing spot
  const door = h.add(overlay, "mb-garage", { y: 60 });
  const cam = h.add(garage, "cs-cam", { y: 10 });
  h.TopModal.scanLayers();
  door.focus();
  garage.hidden = false; cam.focus();
  h.TopModal.onFocusIn({ target: cam, relatedTarget: door });
  h.flip(garage, false);
  overlay.hidden = true; h.flip(overlay, true);             // the title steps aside for the garage
  plate.hidden = false; h.flip(plate, false);               // close: the plate covers the teardown…
  h.dom.document.activeElement = h.dom.body;
  garage.hidden = true; h.flip(garage, true);               // …the garage hides under it…
  assert.notEqual(h.focused(), "mb-garage", "nothing to focus yet: the title is not up");
  plate.hidden = true; h.flip(plate, true);
  overlay.hidden = false; h.flip(overlay, false);           // …and the title shows a beat later
  assert.equal(h.focused(), "mb-garage", "the parked door gets focus when its screen shows");
});

test("TopModal: the ghost-tap shield swallows only a fast pointer repeat at the same spot (#3)", () => {
  let now = 1000;
  const h = bootTopModal(["overlay", "select"], { Date: { now: () => now } });
  const overlay = h.layer("overlay"), select = h.layer("select");
  select.hidden = true;
  const door = h.add(overlay, "mb-race", { y: 100 });
  const row = h.add(select, "sel-row-suzuka", { y: 100 });
  h.TopModal.scanLayers();
  const click = (target, o = {}) => {
    const e = { type: "click", target, isTrusted: true, detail: 1, clientX: 100, clientY: 110, stopped: false, defaultPrevented: false, ...o };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopImmediatePropagation = () => { e.stopped = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  assert.equal(click(door).stopped, false, "the opening tap passes");
  h.flip(select, false);                       // RACE opens the picker under the thumb
  now += 150;
  const ghost = click(row, { clientX: 104, clientY: 113 });
  assert.equal(ghost.stopped, true, "the double tap's second click never reaches the circuit row");
  assert.equal(ghost.defaultPrevented, true);
  assert.equal(click(row, { detail: 0 }).stopped, false, "keyboard Enter/Space (detail 0) passes");
  assert.equal(click(row, { isTrusted: false }).stopped, false, "a script's el.click() passes");
  assert.equal(click(row, { clientX: 400, clientY: 300 }).stopped, false, "a tap elsewhere is a real choice");
  now += 400;
  assert.equal(click(row).stopped, false, "after SHIELD_MS the same spot is live again");
  // The window runs from the OPENING tap, not the show: a screen that took a
  // second to swap in must not swallow the next deliberate tap at that spot.
  h.flip(select, true);
  now += 2000;
  assert.equal(click(door).stopped, false);
  now += 900;
  h.flip(select, false);
  now += 50;
  assert.equal(click(row).stopped, false, "a slow swap: the next tap is a choice, not a double tap's ghost");
});

test("TopModal: the shield also swallows the ghost's pointerdown/pointerup, but only a click opens it (W34 row 6)", () => {
  let now = 1000;
  const h = bootTopModal(["overlay", "trackdesigner"], { Date: { now: () => now } });
  const overlay = h.layer("overlay"), td = h.layer("trackdesigner");
  td.hidden = true;
  const door = h.add(overlay, "mb-designer", { y: 100 });
  const canvas = h.add(td, "td-canvas", { y: 100 });
  h.TopModal.scanLayers();
  const ev = (type, target, o = {}) => {
    const e = { type, target, isTrusted: true, detail: type === "click" ? 1 : 0, clientX: 100, clientY: 110, stopped: false, immediate: false, ...o };
    e.preventDefault = () => {};
    e.stopPropagation = () => { e.stopped = true; };
    e.stopImmediatePropagation = () => { e.stopped = true; e.immediate = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  assert.equal(ev("pointerup", door).stopped, false);
  assert.equal(ev("click", door).stopped, false, "the opening tap passes");
  h.flip(td, false);
  now += 120;
  assert.equal(ev("pointerdown", canvas).stopped, true, "the 120 ms ghost's pointerdown never reaches the canvas");
  const up = ev("pointerup", canvas);
  assert.equal(up.stopped, true, "nor its pointerup (the designer places a point on it)");
  assert.equal(up.immediate, false, "but other window-capture listeners (input.js's hold-release net) still see the lift");
  assert.equal(ev("pointerup", canvas, { clientX: 500 }).stopped, false, "elsewhere on the new screen is a choice");
  now += 400;
  assert.equal(ev("pointerup", canvas).stopped, false, "after SHIELD_MS the canvas is live");
  // A pointer event never opens a window of its own: with no click before the show, nothing is shielded.
  h.flip(td, true); now += 5000;
  ev("pointerdown", door); ev("pointerup", door);
  h.flip(td, false); now += 50;
  assert.equal(ev("pointerup", canvas).stopped, false);
});

test("TopModal: a ghost queued behind a slow screen build is judged by its own input time (W34 SEASON)", () => {
  let now = 1000;
  const h = bootTopModal(["overlay", "select"], { Date: { now: () => now }, performance: { timeOrigin: 1000, now: () => now - 1000 } });
  const overlay = h.layer("overlay"), select = h.layer("select");
  select.hidden = true;
  const door = h.add(overlay, "mb-season", { y: 100 });
  const map = h.add(select, "sel-map-btn", { y: 100 });
  h.TopModal.scanLayers();
  const click = (target, at) => {
    const e = { type: "click", target, isTrusted: true, detail: 1, clientX: 100, clientY: 110, timeStamp: at - 1000, stopped: false };
    e.preventDefault = () => {};
    e.stopImmediatePropagation = () => { e.stopped = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  assert.equal(click(door, 1000).stopped, false);
  now = 1900;                                  // the picker build held the thread 900 ms…
  h.flip(select, false);
  assert.equal(click(map, 1120).stopped, true, "…but the second tap happened 120 ms after the first");
  assert.equal(click(map, 1950).stopped, false, "a tap made after the swap is a choice");
});

// UI matrix 2026-11-25 row 5 (flows doubletap, 852×393 touch, software GL): Title › GARAGE showed
// #carsetup 2.7 s after the opening tap, aria-busy, and built its chips 9 s later; the double tap's
// second tap (input 6.2 s) dispatched at 17.9 s onto driver chip "#6 Isack Hadjar".
test("TopModal: a busy layer's shield holds to the first frame after its build (#carsetup, UI matrix row 5)", () => {
  let now = 3317;
  const frames = [];
  const h = bootTopModal(["overlay", "carsetup"], {
    Date: { now: () => now }, performance: { timeOrigin: 1000, now: () => now - 1000 },
    requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; },
  });
  const overlay = h.layer("overlay"), garage = h.layer("carsetup");
  garage.hidden = true;
  const door = h.add(overlay, "mb-garage", { y: 100 });
  const chip = h.add(garage, "cs-driver-6", { y: 100 });
  h.TopModal.scanLayers();
  const ev = (type, target, at) => {
    const e = { type, target, isTrusted: true, detail: type === "click" ? 1 : 0, clientX: 100, clientY: 110, timeStamp: at - 1000, stopped: false };
    e.preventDefault = () => {};
    e.stopPropagation = () => { e.stopped = true; };
    e.stopImmediatePropagation = () => { e.stopped = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  assert.equal(ev("click", door, 3317).stopped, false, "the opening tap passes");
  now = 6073;
  garage.setAttribute("aria-busy", "true");           // openSetup: unhide, then mark busy in the same task
  h.flip(garage, false);
  now = 15228;                                         // buildSetup ran; the busy flag clears
  garage.removeAttribute("aria-busy");
  now = 17903;                                         // the queued second tap dispatches before the frame
  assert.equal(ev("pointerdown", chip, 6208).stopped, true, "the ghost's pointerdown never reaches the chip");
  assert.equal(ev("click", chip, 6209).stopped, true, "nor its click: the chip was not on screen at 6.2 s");
  frames.splice(0).forEach((cb) => cb());              // the built sheet's first frame
  assert.equal(ev("click", chip, 6300).stopped, true, "a tap stamped before that frame is still a ghost");
  now = 18100;
  assert.equal(ev("click", chip, 18100).stopped, false, "a tap after the frame is a choice");
});

test("TopModal: a busy layer whose build never clears releases its shield after SHOW_LATE_MS", () => {
  let now = 1000;
  const h = bootTopModal(["overlay", "carsetup"], {
    Date: { now: () => now }, performance: { timeOrigin: 1000, now: () => now - 1000 },
    requestAnimationFrame: () => 0,
  });
  const overlay = h.layer("overlay"), garage = h.layer("carsetup");
  garage.hidden = true;
  const door = h.add(overlay, "mb-garage", { y: 100 });
  const chip = h.add(garage, "cs-driver-6", { y: 100 });
  h.TopModal.scanLayers();
  const click = (target, at) => {
    const e = { type: "click", target, isTrusted: true, detail: 1, clientX: 100, clientY: 110, timeStamp: at - 1000, stopped: false };
    e.preventDefault = () => {};
    e.stopImmediatePropagation = () => { e.stopped = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  click(door, 1000);
  now = 1200; garage.setAttribute("aria-busy", "true"); h.flip(garage, false);
  assert.equal(click(chip, 2000).stopped, true, "still building: the spot under the thumb is shielded");
  now = 7000;
  assert.equal(click(chip, 7000).stopped, false, "a build stuck past SHOW_LATE_MS never eats taps for good");
});

test("TopModal: automation (navigator.webdriver) is never shielded — its fast clicks are deliberate", () => {
  let now = 1000;
  const h = bootTopModal(["overlay", "select"], { Date: { now: () => now }, navigator: { webdriver: true } });
  const overlay = h.layer("overlay"), select = h.layer("select");
  select.hidden = true;
  const door = h.add(overlay, "mb-race", { y: 100 });
  const row = h.add(select, "sel-row-suzuka", { y: 100 });
  h.TopModal.scanLayers();
  const click = (target) => {
    const e = { type: "click", target, isTrusted: true, detail: 1, clientX: 100, clientY: 110, stopped: false };
    e.preventDefault = () => {};
    e.stopImmediatePropagation = () => { e.stopped = true; };
    h.TopModal.onClickShield(e);
    return e;
  };
  click(door);
  h.flip(select, false);
  now += 100;
  assert.equal(click(row).stopped, false);
});

test("TopModal: a dialog wraps Tab at its last control instead of parking on <body> (#9)", () => {
  const h = bootTopModal(["overlay", "howtoplay"]);
  const dlg = h.layer("howtoplay");
  dlg.tagName = "DIALOG";
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };
  const first = h.add(dlg, "htp-first", { y: 10 });
  const last = h.add(dlg, "htp-close", { y: 60 });
  first.tabIndex = 0; last.tabIndex = 0;
  h.TopModal.wire(dlg);
  last.focus();
  const tab = (shiftKey) => {
    const e = { type: "keydown", key: "Tab", shiftKey, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false };
    dlg.dispatchEvent(e);
    return e;
  };
  assert.equal(tab(false).defaultPrevented, true);
  assert.equal(h.focused(), "htp-first", "Tab past the last control wraps to the first");
  assert.equal(tab(true).defaultPrevented, true);
  assert.equal(h.focused(), "htp-close", "Shift+Tab from the first wraps to the last");
});

/* ── sheet dismiss consistency (#6753 / #6570 row 8) ─────────────────────── */
function footOf(id) {
  const m = HTML.match(new RegExp(`<dialog id="${id}"[\\s\\S]*?</dialog>`));
  assert.ok(m, `#${id} dialog exists`);
  return m[0].match(/<div class="sheet-foot">([\s\S]*?)<\/div>/)[1];
}
test("a lone dismiss over a visible screen reads CLOSE: Duel picker and Team picker (#6570 row 8)", () => {
  for (const [id, btn] of [["duel-picker", "duel-close"], ["teampicker", "tp-close"]]) {
    const foot = footOf(id);
    assert.equal(new RegExp(`id="${btn}"[^>]*>CLOSE<`).test(foot), true, `#${id} dismiss reads CLOSE`);
  }
});

/* #6753 / #6570 row 7 — a commit sheet focuses its primary unless that is destructive */
test("every <dialog> has one [autofocus], on the non-alt .bigbtn when there is one (#6570 row 7)", () => {
  const dialogs = HTML.match(/<dialog\b[\s\S]*?<\/dialog>/g) || [];
  const exempt = new Set(["results"]); // allow-list: id → reason. results: out of #6753 scope (NEXT has no autofocus today; follow-up)
  let checked = 0;
  for (const d of dialogs) {
    const id = (d.match(/<dialog id="([^"]+)"/) || [])[1];
    if (!id || exempt.has(id) || !/class="sheet-foot"/.test(d)) continue;
    const foot = d.match(/<div class="sheet-foot">([\s\S]*?)<\/div>\s*<\/div>/);
    if (!foot) continue;
    const btns = foot[1].match(/<button\b[^>]*>/g) || [];
    const primary = btns.filter((b) => /bigbtn/.test(b) && !/\balt\b/.test(b));
    if (primary.length) {
      assert.equal(/\bautofocus\b/.test(primary[0]), true, `#${id}: autofocus belongs on the primary ${primary[0]}`);
      assert.equal(btns.filter((b) => /\bautofocus\b/.test(b)).length, 1, `#${id}: exactly one autofocus in the foot`);
      checked++;
    }
  }
  assert.ok(checked >= 2, "checked the Season Setup and Customize commit sheets at least");
  assert.equal(footOf("duel-picker").includes("autofocus"), true, "Duel picker has an autofocus (its dismiss)");
});

// #8334 rows 5, 12 (rows 1, 2, 6: the test above): small text on a translucent
// plate, measured over the worst ground (a light turntable) and the darkest (--bg).
test("garage camera bar and red labels clear AA over light and dark ground (#8334)", () => {
  const tokens = cssRules(read("css/tokens.css"));
  const cs = cssRules(readCssSource("css/carsetup.css"));
  const tok = (name) => resolveColor(decl(tokens, ":root", name), tokens, "#000000");
  const [bg, carbon, text, red] = ["--bg", "--carbon", "--text", "--red"].map(tok);
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const over = (h, a, ground) => "#" + rgb(h).map((v, i) => hex2(v * a + rgb(ground)[i] * (1 - a))).join("");
  const AA = (ink, ground, what) => assert.ok(contrast(ink, ground) >= 4.5, `${what}: ${contrast(ink, ground).toFixed(2)}:1`);
  // Row 5: CAMERA / PHOTO resting = 62% --text on (½ the opaque carbon plate + ½ --bg, #7923 m13),
  // so the ground behind no longer enters the ratio.
  assert.equal(decl(cs, "#cs-cam, #cs-photo", "background"), "color-mix(in srgb, var(--plate-strong) 50%, var(--bg))");
  assert.equal(decl(tokens, ":root", "--plate-strong"), "var(--carbon)");
  const camPlate = "#" + rgb(bg).map((b, i) => hex2(0.5 * rgb(carbon)[i] + 0.5 * b)).join("");
  AA(over(text, 0.62, camPlate), camPlate, "CAMERA resting");
  // Row 5 expanded: an opaque fill, so a light car behind it cannot lower the ratio.
  const open = ruleFor(cs, '#cs-cam[aria-expanded="true"]');
  const fill = open.decls.get("background");
  assert.equal(resolveColor(fill, tokens, "#ffffff"), resolveColor(fill, tokens, "#000000"), "the open chip's fill is opaque");
  AA(resolveColor(open.decls.get("color"), tokens, "#ffffff"), resolveColor(open.decls.get("background"), tokens, "#ffffff"), "CAMERA open");
  // Row 12: accent red as text goes through --red-ink (red mixed toward --text).
  assert.equal(decl(tokens, ":root", "--red-ink"), "color-mix(in srgb, var(--red) 55%, var(--text))");
  const ink = "#" + rgb(red).map((v, i) => hex2(0.55 * v + 0.45 * rgb(text)[i])).join("");
  for (const ground of [bg, carbon, "#24242e"]) AA(ink, ground, `--red-ink over ${ground}`);
  assert.equal(decl(cssRules(readCssSource("css/settings-controls.css")), /data-fold="off"/, "color"), "var(--red-ink)");
  assert.equal(decl(cssRules(readCssSource("css/career.css")), ".cr-nr-round", "color"), "var(--red-ink)");
});

/* ESCAPE-ORDER TABLE — the keydown-Escape table for js/ui/ and the
 * directories ESC_DIRS adds (#7924 m8 slices 1-3, #7401 P11's evidence): every
 * place outside the layer door that reads the Escape key, WHERE it listens,
 * and whether it CONSUMES the key. A bare file name is js/ui/; any other row
 * names its path under js/.
 *
 * Order is the behaviour. TopModal.onEscape (js/ui/modal.js) presses the top
 * layer's data-esc-close door from a document-CAPTURE listener installed in
 * TopModal.init, i.e. after every module's load-time listeners:
 *   - window capture runs before it (a typed search clears instead of closing
 *     the picker; a key capture or a peek ends first);
 *   - document capture registered at load runs before it too, in load order;
 *   - element handlers run only once the door stood aside.
 * A row that moves phase, or a new Escape reader in js/ui/, fails here: add
 * it to the table on purpose (or route it through the door), never silently.
 * Static source pins only; behaviour lives in each screen's own unit test and
 * the menu-keyboard spec. */
const escSrc = (f) => fs.readFileSync(path.join(ROOT, f.includes("/") || ESC_FILES.includes(f) ? "js" : "js/ui", f), "utf8");
// The scanned directories (non-recursive) and single files under js/; js/ui rows keep bare names.
const ESC_DIRS = ["ui", "editor", "garage", "learn-drills", "input", "camera", "core"];
const GAME_ESC = GAME_REL.slice("js/".length);   // no quoted path literal (source-pin-hygiene)
const ESC_FILES = [GAME_ESC];
const escFiles = () => ESC_DIRS.flatMap((d) => fs.readdirSync(path.join(ROOT, "js", d))
  .filter((f) => f.endsWith(".js")).map((f) => (d === "ui" ? f : `${d}/${f}`))).concat(ESC_FILES);

// phase: "claim" | "window" | "document" (both capture) | "bubble" (window/document, not capture: after the door)
//   | "element" | "frame" (another page: controller.html or the cockpit preview iframe, no TopModal) | "none" (not a listener).
// reads: Escape-reading source lines the row owns (default 1).
// consumes: the site calls preventDefault + stop*Propagation on Escape.
const ESC_TABLE = [
  // "claim": TopModal.claimEscape (#7924 m8), asked from modal.js's one window-capture listener, ahead of the door.
  { file: "watch-transport.js", phase: "claim", consumes: true, reads: 0, why: "dismiss More before pausing a watched race",
    listen: /window\.TopModal\?\.claimEscape\(escapeMore\);/ },
  { file: "select-screen.js", phase: "claim", consumes: true, reads: 0, why: "typed track search clears first",
    listen: /window\.TopModal\?\.claimEscape\(\(e\) => \{[\s\S]*?t\.id !== "sel-track-search"[\s\S]*?return true;\s*\}\);/ },
  { file: "settings-search.js", phase: "claim", consumes: true, why: "typed FIND A SETTING clears first (pad B `cancel` stays a window listener)",
    listen: /window\.TopModal\?\.claimEscape\(onEscape\);\s*window\.addEventListener\("cancel", onEscape, true\);/ },
  { file: "screen-looks.js", phase: "claim", consumes: true, why: "a look peek ends before any screen changes (onKey skips Escape)",
    listen: /window\.TopModal\?\.claimEscape\(onPeekEscape\);\s*window\.addEventListener\("keydown", onKey, true\);/ },
  { file: "key-binds.js", phase: "window", consumes: true, why: "an armed key capture cancels",
    listen: /window\.addEventListener\("keydown", onKey, true\);/ },
  { file: "screen-arranger.js", phase: "window", consumes: true, why: "arranger: preview off, else cancel (with arrows/undo)",
    listen: /window\.addEventListener\("keydown", keydown, true\);/ },
  { file: "screen-arranger.js", phase: "document", consumes: false, why: "a pending swap is dismissed",
    listen: /document\.addEventListener\("keydown", cancelSwap, true\);/ },
  { file: "hud-arrange.js", phase: "document", consumes: true, why: "HUD arrange closes without saving (with arrows)",
    listen: /document\.addEventListener\("keydown", \(e\) => \{\s*if \(!editing \|\| e\.defaultPrevented\) return;[\s\S]*?requestClose\(false\);\s*\}, true\);/ },
  { file: "dock-toolbar.js", phase: "document", consumes: true, why: "dock tools close (with arrows)",
    listen: /document\.addEventListener\("keydown", \(e\) => \{\s*if \(!visible \|\| e\.defaultPrevented\) return;\s*if \(e\.key === "Escape"\) \{\s*e\.preventDefault\(\); e\.stopPropagation\(\); close\(false\);/ },
  { file: "screen-regions.js", phase: "document", consumes: false, why: "backing out drops a pending arrange route",
    listen: /document\.addEventListener\("keydown", event => \{\s*if \(!navigation\.pending \|\| event\.key !== "Escape"\) return;[\s\S]*?navigation\.pending = null;\s*\}, true\);/ },
  { file: "pause-opts.js", phase: "document", consumes: false, why: "an armed pause confirm disarms",
    listen: /document\.addEventListener\("keydown", onPauseKey, true\);/ },
  { file: "select-screen.js", phase: "document", consumes: false, why: "a pending wait is flagged cancelled",
    listen: /document\.addEventListener\("keydown", cancel, true\);/ },
  { file: "touch-button-settings.js", phase: "element", consumes: true, why: "Cancel profile deletion and return focus to Delete",
    listen: /row\.onkeydown = e => \{[^}]*e\.key !== "Escape"[^}]*e\.preventDefault\(\); e\.stopPropagation\(\); cancel\.click\(\)/ },
  { file: "setting-row.js", phase: "element", consumes: true, why: "a typed number field restores its value",
    listen: /field\.onkeydown = \(event\) => \{/ },
  { file: "title-menu.js", phase: "element", consumes: true, why: "the title HELP sheet closes before boot",
    listen: /help\.addEventListener\("keydown", \(e\) => \{ if \(e\.key === "Escape" && !booted\(\) && !help\.hidden\) \{ e\.preventDefault\(\); close\.click\(\); \} \}\);/ },
  { file: "platform-session.js", phase: "none", consumes: false, why: "Escape is not a user-activation gesture",
    listen: /t === "keydown" \? k !== "Escape"/ },
  // Slice 2 (#7924 m8): js/editor, js/garage, js/learn-drills.
  { file: "editor/workspace.js", phase: "claim", consumes: true, why: "the open SHARE & FILES menu shuts, not the designer (pad B `cancel` stays on the menu element)",
    listen: /window\.TopModal\?\.claimEscape\(closeMenu\);/ },
  { file: "editor/designer.js", phase: "window", consumes: true, reads: 2, why: "a selected point or strip node lets go first (with ctrl-Z undo and pad B `cancel`)",
    listen: /window\.addEventListener\("keydown", onBack, true\);\s*window\.addEventListener\("cancel", onBack, true\);/ },
  { file: "editor/custom-tracks.js", phase: "document", consumes: false, why: "Escape during the TRACK DESIGNER door's lazy load cancels the open",
    listen: /doc\.addEventListener\("keydown", cancel, true\);/ },
  { file: "editor/canvas.js", phase: "element", consumes: false, why: "the focused map drops its selection (with arrows; preventDefault only)",
    listen: /canvas\.addEventListener\("keydown", onKey\);/ },
  { file: "editor/profile.js", phase: "element", consumes: false, why: "the focused height strip drops its selection (with arrows; preventDefault only)",
    listen: /canvas\.addEventListener\("keydown", onKey\);/ },
  { file: "garage/setup-sheet.js", phase: "window", consumes: true, why: "the paint editor cancels; registers BEFORE setup-camera and stands down while the camera panel is open (#5045)",
    listen: /window\.addEventListener\("keydown", \(e\) => \{\s*if \(e\.key !== "Escape" \|\| !csLivCreating/ },
  { file: "garage/setup-camera.js", phase: "window", consumes: true, why: "a setup-camera preview stops (with Space and arrows)",
    listen: /window\.addEventListener\("keydown", \(e\) => \{\s*if \(!preview \|\| e\.target\?\.closest\?\.\("#screen-arranger"\)\) return;/ },
  { file: "garage/setup-camera.js", phase: "window", consumes: true, why: "the camera panel shuts; stays a window listener AFTER setup-sheet's so the paint editor's listener sees the panel open and stands down (a claim would run first, shut the panel, and the editor would cancel on the same key)",
    listen: /window\.addEventListener\("keydown", \(e\) => \{[\s\S]*?if \(e\.key === "Escape" && G\.setupPreviewOn && setupCamPanelOpen\(\)/ },
  { file: "learn-drills/drill-card.js", phase: "document", consumes: true, why: "the drill result card goes back to the lesson (with R retry). Not a layer, registered at show AFTER the door, so it acts only while no layer owns Escape; ahead of input.js's bubble Escape-to-pause",
    listen: /document\.addEventListener\("keydown", onKey, true\);/ },
  { file: "learn-drills/drill-card.js", phase: "window", consumes: true, why: "the drill briefing card (DrillCard.brief) is BACK: before START it quits the drill, from HOW TO it goes back to the lesson. Not a layer; stands down while the pause menu is open, and stops the race's own Space/Enter/Escape while up",
    listen: /\baddEventListener\("keydown", onKey, true\);\s*start\.focus\(\)/ },
  { file: "learn-drills/stint.js", phase: "element", consumes: false, why: "the prediction form lets Escape and PAUSE through to input.js, which pauses; a slider hands focus to the form first (#14491) and gets it back on RESUME (#14544)",
    listen: /form\.addEventListener\("keydown", \(e\) => \{[\s\S]*?if \(onSlider\) \{[^}]*form\.focus\(\);[^}]*\}\s*return;/ },
  // Slice 3 (#7924 m8): js/input, js/camera, js/core, js/game.js. None takes Escape instead of a door today.
  { file: "input/input.js", phase: "bubble", consumes: false, why: "Escape pauses only in a race with no layer open and no text field (preventDefault only); the door ran first (capture) whenever one is",
    listen: /window\.addEventListener\("keydown", function \(e\) \{ onKey\(e, true\); \}\);/ },
  { file: "camera/cam-picker.js", phase: "element", consumes: true, why: "the in-race camera picker (role=menu) shuts and hands focus to its trigger (with arrows, Home, End)",
    listen: /el\.addEventListener\("keydown", \(e\) => \{\s*const items = focusItems\(\);/ },
  { file: "camera/cockpit-preview.js", phase: "document", consumes: true, why: "the open cockpit preview closes. Registered at the lazy COCKPIT build, AFTER TopModal.init, so the Settings door runs first; a claim would let the preview alone take the key (a behaviour change, not this slice)",
    listen: /doc\.addEventListener\("keydown", \(e\) => \{\s*if \(e\.key !== "Escape" \|\| !iframe/ },
  { file: "camera/cockpit-preview.js", phase: "frame", consumes: false, why: "inside the preview iframe: Escape asks the host to close",
    listen: /document\.addEventListener\("keydown", \(event\) => \{\s*if \(event\.key === "Escape" && window\.CockpitPreviewFrame\.onClose\)/ },
  { file: "input/phone-pad-page.js", phase: "frame", consumes: false, why: "controller.html: the utilities panel shuts (bubble; preventDefault only)",
    listen: /track\(document, "keydown", utilityKey\);/ },
  { file: "input/phone-pad-page.js", phase: "frame", consumes: true, why: "controller.html: the layout sheet or arrange mode ends (document capture)",
    listen: /dom\.doc\?\.addEventListener\?\.\("keydown", e => \{\s*if \(e\.key !== "Escape"/ },
  { file: "core/lazy-bundles.js", phase: "window", consumes: false, why: "Escape is not an audio-unlock gesture (observe only)",
    listen: /window\.addEventListener\(t, audioGestureUnlock, true\);/ },
  { file: GAME_ESC, phase: "window", consumes: false, why: "the first-key audio kick skips Escape (observe only)",
    listen: /window\.addEventListener\("keydown", keyKick, true\);/ },
];

const ESC_READ = /key [!=]== "Escape"|code === "Escape"|\bk [!=]== "Escape"|case "Escape"/;
// Lines, not matches: key-binds reads `e.code === "Escape" || e.key === "Escape"` on one line.
const escLines = (text) => text.split("\n").filter((l) => ESC_READ.test(l)).length;

test("every js/ui Escape reader outside the door is in the table, one row per reading line", () => {
  const want = {};
  for (const row of ESC_TABLE) if (row.reads !== 0) want[row.file] = (want[row.file] || 0) + (row.reads ?? 1);
  const have = {};
  for (const f of escFiles()) {
    if (f === "modal.js") continue;
    const n = escLines(escSrc(f));
    if (n) have[f] = n;
  }
  assert.deepEqual(have, want, "a new or moved Escape reader in a scanned directory: add its row (phase, consumes) or route it through the layer door");
});

test("each table row listens where the table says", () => {
  for (const row of ESC_TABLE) assert.match(escSrc(row.file), row.listen, `${row.file}: ${row.why} (${row.phase})`);
});

test("the door itself is document capture, installed in TopModal.init (after load-time listeners)", () => {
  const m = escSrc("modal.js");
  assert.match(m, /function init\(\) \{[\s\S]*?document\.addEventListener\("keydown", onEscape, true\);/);
  assert.equal(escLines(m), 2, "modal.js reads Escape in onEscape and the claim registry only");
  assert.match(m, /window\.addEventListener\("keydown", onEscapeClaim, true\);/, "the claim registry is one window-capture listener, installed at load");
  const claims = ESC_TABLE.filter((r) => r.phase === "claim").map((r) => r.file).sort();
  const claimers = escFiles().filter((f) => f !== "modal.js" && /TopModal\?\.claimEscape\(/.test(escSrc(f))).sort();
  assert.deepEqual(claimers, claims, "every claimEscape caller is a claim row");
});

test("IME cancellation reaches neither an Escape claim nor the screen door", () => {
  const { TopModal } = bootTopModal(["select"]);
  TopModal.claimEscape(() => assert.fail("a search claim would clear the query"));
  for (const ime of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
    const event = { key: "Escape", ...ime, preventDefault() { assert.fail("the IME owns this key"); } };
    TopModal.onEscapeClaim(event);
    TopModal.onEscape(event);
  }
});

test("claimEscape: claims run in order, every claim is asked, a taken key is prevented and stopped; false and non-Escape pass", () => {
  const { TopModal } = bootTopModal(["select"]);
  const seen = [];
  const offA = TopModal.claimEscape((e) => { seen.push("a"); return e.take === "a"; });
  const offB = TopModal.claimEscape((e) => { seen.push("b"); return e.take === "b"; });
  const ev = (extra) => Object.assign({ key: "Escape", defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } }, extra);
  const a = ev({ take: "a" }); TopModal.onEscapeClaim(a);
  assert.deepEqual(seen, ["a", "b"], "a taker does not hide later claims (the window listeners they replace all ran)");
  assert.equal(a.defaultPrevented && a.stopped, true, "a taken key never reaches the door");
  seen.length = 0;
  let sawPrevented = null;
  const offC = TopModal.claimEscape((e) => { sawPrevented = e.defaultPrevented; return false; });
  TopModal.onEscapeClaim(ev({ take: "a" }));
  assert.equal(sawPrevented, true, "a later claim sees the earlier taker's preventDefault");
  offC();
  seen.length = 0;
  const none = ev({}); TopModal.onEscapeClaim(none);
  assert.deepEqual(seen.slice(-2), ["a", "b"], "registration order");
  assert.equal(none.defaultPrevented || none.stopped, false, "no taker: the door gets the key");
  seen.length = 0;
  TopModal.onEscapeClaim(ev({ key: "Enter", take: "a" }));
  assert.deepEqual(seen, [], "only Escape is asked");
  offA();
  const b = ev({ take: "a" }); TopModal.onEscapeClaim(b);
  assert.equal(seen.includes("a"), false, "a released claim is not asked");
  assert.equal(b.defaultPrevented, false);
  offB();
});

test("consuming window-capture rows stop the key before the door", () => {
  const stops = /\b(e|ev)\.preventDefault\(\);\s*\1\.stop(Immediate)?Propagation\(\)/;
  // key-binds stays a local window listener: an armed capture owns EVERY key, Escape is one branch of it.
  for (const row of ESC_TABLE.filter((r) => r.phase === "window" && r.consumes && r.file !== "key-binds.js")) {
    assert.match(escSrc(row.file), stops, `${row.file} stops Escape before TopModal.onEscape`);
  }
});

test("Music & Sound shows disclosure arrows only on summaries, never on the actions inside", () => {
  const tuner = cssRules(readCssSource("css/tuner.css"));
  const actions = new Set();
  for (const [tag] of HTML.matchAll(/<button\b[^>]*>/g)) {
    if (/\badv-more-btn\b/.test(tag)) actions.add(/\bid="([^"]+)"/.exec(tag)?.[1]);
  }
  for (const id of ["as-add", "as-sp-check", "as-sp-open", "as-t-reset", "sp-refresh2"]) {
    assert.equal(actions.has(id), true, id + " shares disclosure styling");
  }
  const markers = tuner.filter(r => r.selector.includes(".adv-more-btn::after") && r.decls.has("content"));
  assert.deepEqual(markers.map(r => r.selector), ["summary.adv-more-btn::after", "details[open] > summary.adv-more-btn::after"]);
  assert.notEqual(markers[0].decls.get("content"), markers[1].decls.get("content"));
});

test("OFF and MUTED in Settings summaries clear AA on phone sheet colours with bright and dark accents", () => {
  const tokens = cssRules(readCssSource("css/tokens.css"));
  const setting = cssRules(readCssSource("css/settings-controls.css"));
  const color = decl(setting, '#pmsettings-inner details > summary [data-fold="off"]', "color");
  const mix = /^color-mix\(in srgb, var\(--red\) (\d+)%, var\(--text\)\)$/.exec(color);
  assert.ok(mix, color);
  const weight = Number(mix[1]) / 100;
  const accents = ["ember", "amber", "cyan", "violet", "lime"].map(k => decl(tokens, ':root[data-menu-accent="' + k + '"]', "--red"));
  // Sampled backgrounds from the 852x393 Music & Sound panel. Custom accents can reach either extreme.
  for (const [theme, bg] of [[":root", "#1c1b23"], [':root[data-ui-theme="light"]', "#f9f9fb"]]) {
    const text = decl(tokens, theme, "--text");
    for (const accent of [decl(tokens, ":root", "--red"), ...accents, "#ffffff", "#000000"]) {
      const rgb = [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16));
      const ink = blend('rgba(' + rgb.join(",") + ',' + weight + ')', text);
      assert.ok(contrast(ink, bg) >= 4.5, theme + " " + accent + " gives " + contrast(ink, bg));
    }
  }
});

test("#14216 f38: every <summary> in the pause settings panes and the touch-button builder carries adv-more-btn", () => {
  const start = HTML.indexOf('<section id="pm-panel-');
  const panes = HTML.slice(start, HTML.indexOf("</dialog>", start));
  const tags = [...panes.matchAll(/<summary\b[^>]*>/g)].map((m) => m[0]);
  const plain = (t) => !/\bclass="[^"]*\badv-more-btn\b/.test(t);
  assert.notEqual(panes.indexOf('<summary class="adv-more-btn">Compare throttle modes</summary>'), -1, "the throttle fold is in the panes, styled");
  assert.deepEqual(tags.filter(plain), [], "one accordion style across the settings folds");
  // The builder, run: every <summary> touch-button-settings.js makes carries the class.
  const builder = code("js/ui/touch-button-settings.js");
  const built = [...builder.matchAll(/element\("summary"[^)]*\)/g)].map((m) => m[0]);
  const named = [...builder.matchAll(/(\w+) = document\.createElement\("summary"\)/g)].map((m) => m[1]);
  assert.deepEqual({ built: built.length > 0, bare: built.filter((c) => !/"adv-more-btn"/.test(c)),
    unclassed: named.filter((v) => !new RegExp(`\\b${v}\\.className = "adv-more-btn"`).test(builder)) },
  { built: true, bare: [], unclassed: [] });
});

test("#14216 f39: rail-mode contents links (How to Play, Guide, History) are flat tabs, not 60px pills", () => {
  const overlays = cssRules(readCssSource("css/overlays.css")), career = cssRules(readCssSource("css/career.css"));
  const rail = [
    [overlays, /^#howtoplay-inner\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #htp-contents a$/],
    [career, /#career-guide \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #cg-contents a,\s*#career-history \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #ch-contents a/],
  ];
  const got = rail.map(([rules, sel]) => [decl(rules, sel, "border-radius"), decl(rules, sel, "min-height")]);
  assert.deepEqual(got, [["var(--r-sm)", "var(--tap-min)"], ["var(--r-sm)", "var(--tap-min)"]], "rail corners and height");
  // #15708: the 24px floor is for a mouse; a finger gets --tap on the same three rails.
  const touch = [
    [overlays, /^body:not\(\.desktop\) #howtoplay-inner\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #htp-contents a$/],
    [career, /^body:not\(\.desktop\) #career-guide \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #cg-contents a,\s*body:not\(\.desktop\) #career-history \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\) > #ch-contents a$/],
  ];
  assert.deepEqual(touch.map(([rules, sel]) => decl(rules, sel, "min-height")), ["var(--tap)", "var(--tap)"], "touch rail height");
  // Compact density turns a wide sheet back into a strip: no --r-sm contents-link rule may reach it.
  const leaks = [...overlays, ...career].filter((r) => /contents a\b/.test(r.selector) && /--r-sm/.test(r.decls.get("border-radius") || "") && !/:not\(\[data-density="compact"\]\)/.test(r.selector));
  assert.deepEqual(leaks.map((r) => r.selector), []);
  assert.equal(decl(overlays, /^#htp-contents a, #cg-contents a, #ch-contents a$/, "border-radius"), "var(--r-pill)", "strip mode keeps the pill");
});

registerFinePointerHover14952Tests(test);

test("an open pause fold scrolls inside the tool tray, never under the now-playing card (#15785)", () => {
  const rule = flatRules(readCssSource("css/overlays.css")).find((r) => String(r[1]).endsWith("#pausemenu #pm-quick-doors:has(> details[open])"));
  const decls = new Map((rule?.[2] ?? []).map((d) => d.split(/:\s*/)));
  assert.equal(decls.get("min-height"), "0", "the grid track, not the fold, sizes the tray");
  assert.equal(decls.get("overflow"), "hidden auto");
});
