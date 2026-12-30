// Native selectors retain DOM order; actual showModal calls establish the stack.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";

// Minimal DOM: elements carry the handful of members uilayers.js reads
// (hidden, box, children, matches, id) — enough to exercise top()'s ranking
// without pulling in a DOM implementation.
function fakeDom(els, modalOrder) {
  const node = (e) => ({
    id: e.id,
    hidden: !!e.hidden,
    _modal: false,
    showModal() { this._modal = true; },
    close() { this._modal = false; },
    _z: e.z,
    children: e.children || [],
    getBoundingClientRect: () => e.box || { width: 800, height: 600 },
    matches(sel) { return sel === ":modal" ? this._modal : false; },
  });
  const nodes = els.map(node);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const context = {
    window: {},
    document: {
      querySelectorAll(sel) {
        if (sel === ":modal") return nodes.filter((n) => n._modal);
        // ALL_SEL is the layer list with :not([hidden]) — honour the hidden
        // half, since that is what keeps the query cheap mid-race.
        const ids = new Set(sel.split(",").map((s) => s.trim().replace(/^#/, "").replace(/:not\(\[hidden\]\)$/, "")));
        return nodes.filter((n) => ids.has(n.id) && !n.hidden);
      },
      getElementById: (id) => byId.get(id) || null,
    },
    getComputedStyle: (el) => ({ zIndex: el._z == null ? "auto" : String(el._z), visibility: "visible" }),
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("js/ui/layers.js"), context, { filename: absSrc("js/ui/layers.js") });
  const U = context.window.UiLayers;
  nodes.forEach((n) => U.trackDialog(n));
  modalOrder.forEach((id) => byId.get(id).showModal());
  U._nodes = byId;
  U._doc = context.document;
  return U;
}

test("the LAST-SHOWN dialog is top, even when it comes first in the DOM", () => {
  // #pmsettings appears BEFORE #teampicker in the layer list, but was
  // shown second — so it is later in the top layer and must win.
  const U = fakeDom(
    [{ id: "pmsettings", modal: true }, { id: "teampicker", modal: true }],
    ["teampicker", "pmsettings"],
  );
  assert.equal(U.top().id, "pmsettings",
    "top-layer order, not DOM order, decides between two open dialogs");
});

test("DOM order still answers when it agrees with open order", () => {
  const U = fakeDom(
    [{ id: "pmsettings", modal: true }, { id: "teampicker", modal: true }],
    ["pmsettings", "teampicker"],
  );
  assert.equal(U.top().id, "teampicker");
});

test("any modal outranks any z-index, and hidden layers never rank", () => {
  const U = fakeDom(
    [{ id: "overlay", z: 9000 }, { id: "teampicker", modal: true }, { id: "select", z: 12, hidden: true }],
    ["teampicker"],
  );
  assert.equal(U.top().id, "teampicker", "a dialog is in the top layer, above every z-index");
});

test("a zero-box modal still outranks the sized screen behind it", () => {
  // Chromium can leave a freshly showModal()'d dialog at 0×0 after the
  // hidden→[open] seam (css/dialog-platform.css). shownLayer() would skip it
  // and hand the layer to #pausemenu — menu-keyboard's "open modal is the
  // active layer" wait then times out with TopModal already logging #standings.
  const U = fakeDom(
    [
      { id: "pausemenu", modal: true, z: 30 },
      { id: "standings", modal: true, box: { width: 0, height: 0 } },
    ],
    ["pausemenu", "standings"],
  );
  assert.equal(U.top().id, "standings",
    ":modal wins even when getBoundingClientRect is empty");
});

test("fullscreen keeps the select screen's Back action and nested dialog priority", () => {
  const U = fakeDom([{ id: "" }, { id: "select" }, { id: "popup" }], []);
  const doc = U._doc, root = doc.documentElement = U._nodes.get("");
  root._modal = true; // requestFullscreen() on <html> also matches :modal.
  root.contains = () => true;
  root.getAttribute = () => null;
  const select = U._nodes.get("select");
  select.getAttribute = key => key === "data-esc-close" ? "sel-back" : null;
  let clicks = 0;
  U._nodes.set("sel-back", { click() { clicks++; } });
  const ctx = { window: { UiLayers: U }, document: Object.assign(doc, { readyState: "loading", addEventListener() {} }) };
  loadDom(ctx);
  vm.runInContext(read("js/ui/modal.js"), ctx, { filename: absSrc("js/ui/modal.js") });
  ctx.window.TopModal.onEscape({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(clicks, 1);
  U._nodes.get("popup").showModal();
  assert.equal(U.top().id, "popup");
});

test("with no dialogs open the z-index ranking is unchanged", () => {
  const U = fakeDom([{ id: "overlay", z: 10 }, { id: "select", z: 40 }], []);
  assert.equal(U.top().id, "select");
});

test("#loading is a gated UiLayers entry: anyOpen while the plate is up", () => {
  // Without a DEFS entry, Escape paused under the pre-race card (anyOpen stayed
  // false; top() never named #loading). Default gate + shown box → anyOpen.
  const U = fakeDom(
    [{ id: "loading", z: 36 }, { id: "overlay", z: 20, hidden: true }],
    [],
  );
  assert.equal(U.top().id, "loading", "the plate ranks above the hidden title");
  assert.equal(U.anyOpen(), true, "driving keys and Escape-as-pause stay gated");
  U._nodes.get("loading").hidden = true;
  assert.equal(U.anyOpen(), false, "clearing the plate restores anyOpen");
});

test("navOpen: no querySelectorAll when nothing is open (it runs every frame for a pad player)", () => {
  const U = fakeDom([{ id: "overlay", z: 10, hidden: true }, { id: "rotate-device", hidden: true }, { id: "pausemenu", modal: true, hidden: true }], []);
  let scans = 0;
  const qsa = U._doc.querySelectorAll;
  U._doc.querySelectorAll = (sel) => { scans++; return qsa(sel); };
  assert.equal(U.navOpen(), false, "a race with nothing open");
  assert.equal(scans, 0, "the hot path must not run top()'s selector walk");
  U._nodes.get("overlay").hidden = false;
  assert.equal(U.navOpen(), true, "the title screen keeps pad navigation");
  U._nodes.get("overlay").hidden = true;
  U._nodes.get("rotate-device").hidden = false;
  assert.equal(U.navOpen(), true, "so does the rotate blocker");
  U._nodes.get("rotate-device").hidden = true;
  U._nodes.get("pausemenu").hidden = false;
  U._nodes.get("pausemenu").showModal();
  assert.equal(U.navOpen(), true, "an open dialog still counts");
  assert.equal(scans, 0);
});

test("Photo Studio owns focus and Escape above its borrowed fly-camera controls", () => {
  const html = read("index.html");
  const layerZ = (file, id) => {
    const match = read(file).match(new RegExp(`#${id}\\s*\\{[^}]*z-index:\\s*(?:(\\d+)|var\\((--z-[a-z-]+)\\))`));
    assert.ok(match, id + " has a stacking level");
    if (match[1]) return Number(match[1]);
    // A tokens.css --z-* rung (#7054) resolves to its number.
    const rung = read("css/tokens.css").match(new RegExp(`${match[2]}:\\s*(\\d+);`));
    assert.ok(rung, match[2] + " is a rung of the --z-* ladder"); return Number(rung[1]);
  };
  const layers = [{ id: "photo-studio", z: layerZ("css/photo-studio.css", "photo-studio") },
    { id: "photo-controls", z: layerZ("css/hud.css", "photo-controls") }];
  layers.sort((a, b) => html.indexOf(`id="${a.id}"`) - html.indexOf(`id="${b.id}"`));
  assert.equal(fakeDom(layers, []).top().id, "photo-studio");
});

test("topmodal does not preventDefault a non-cancelable focusin (F9)", () => {
  const src = read("js/ui/modal.js");
  assert.doesNotMatch(src, /focusin[\s\S]{0,1200}?e\.preventDefault\(\)/,
    "focusin is not cancelable — preventDefault there is a no-op that reads as a guard");
  assert.match(src, /No preventDefault: `focusin` is NOT cancelable/);
});

test("topmodal onFocusIn pulls stray focus back into the top layer without calling preventDefault (F9)", () => {
  // The REAL handler, on both of its pull-back branches: a stray focusin
  // outside a hidden-toggled pane (#select) and one on <body> under a <dialog>.
  // The regex above only reads a window after a `focusin` comment, so a
  // preventDefault added earlier in the handler passed it.
  const body = { id: "body" };
  const stray = { id: "stray" };
  const run = (tagName) => {
    const focused = [];
    const btn = { id: "btn", disabled: false, getAttribute: () => null, hidden: false,
      focus(o) { focused.push(o); } };
    const layer = { id: tagName === "DIALOG" ? "pausemenu" : "select", tagName,
      contains: (el) => el === btn || el === layer, querySelectorAll: () => [btn], focus() {} };
    const context = {
      window: { UiLayers: { top: () => layer } },
      document: { readyState: "loading", body, addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
      WeakSet, WeakMap,
      Log: { info() {}, warn() {} },
    };
    context.globalThis = context;
    vm.createContext(context);
    loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
    let prevented = 0;
    const e = { type: "focusin", cancelable: false, target: tagName === "DIALOG" ? body : stray, relatedTarget: null,
      preventDefault() { prevented++; } };
    context.window.TopModal.onFocusIn(e);
    return { focused, prevented };
  };
  for (const tag of ["DIV", "DIALOG"]) {
    const r = run(tag);
    assert.equal(r.focused.length, 1, `${tag}: focus is pulled back onto the layer's first control`);
    assert.equal(r.prevented, 0, `${tag}: focusin is not cancelable — preventDefault there is a no-op that reads as a guard`);
  }
});

test("menunav releases its per-press measurement cache (F11)", () => {
  const src = read("js/ui/menu-nav.js");
  assert.match(src, /try \{ navKey\(e\); \} finally \{ _boxes = null; \}/,
    "the box cache must be dropped across every early return, not just replaced next press");
  assert.match(src, /_boxes = new Map\(\);/, "still fresh per press");
});

// ── Escape in a NESTED dialog belongs to that dialog ────────────────────────
// The Data Hub's telemetry popup is a showModal() <dialog> built INSIDE
// #datahub (js/data/telemetry.js) and is not a UiLayers entry, so top() still
// names #datahub. onEscape used to press the hub's data-esc-close door and the
// whole hub closed under the popup. It now stands aside when the topmost
// :modal sits inside the layer, so the popup's own cancel runs.
function escHarness(modalIds) {
  let clicks = 0;
  const btn = { disabled: false, click() { clicks++; } };
  const popup = { id: "popup" };
  const layer = {
    id: "datahub",
    getAttribute: (a) => (a === "data-esc-close" ? "dh-close-btn" : null),
    contains: (el) => el === layer || el === popup,
  };
  const byId = { datahub: layer, popup };
  const context = {
    window: { UiLayers: { top: () => layer } },
    document: {
      readyState: "loading",
      addEventListener() {},
      getElementById: (id) => (id === "dh-close-btn" ? btn : null),
      querySelectorAll: (sel) => (sel === ":modal" ? modalIds.map((id) => byId[id]) : []),
    },
    WeakSet, WeakMap,
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  const ev = (extra = {}) => {
    const e = { key: "Escape", defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
    context.window.TopModal.onEscape(e);
    return e;
  };
  return { ev, clicks: () => clicks };
}

test("Escape over the telemetry popup leaves the Data Hub open (the popup's cancel runs)", () => {
  const h = escHarness(["datahub", "popup"]);
  const e = h.ev();
  assert.equal(h.clicks(), 0, "the hub's close door was not pressed");
  assert.equal(e.defaultPrevented, false, "native cancel must still reach the popup");
  assert.equal(e.stopped, false);
});

test("Escape reaches the focused exact-value field to cancel its edit", () => {
  const h = escHarness(["datahub"]);
  const e = h.ev({ target: { dataset: { editEscape: "cancel" } } });
  assert.equal(h.clicks(), 0);
  assert.equal(e.stopped, false);
});

test("Escape on the Data Hub itself still presses its door", () => {
  const h = escHarness(["datahub"]);
  const e = h.ev();
  assert.equal(h.clicks(), 1);
  assert.equal(e.defaultPrevented, true);
});

test("Escape with a disabled data-esc-close door still consumes the key", () => {
  // Photo Studio used to disable #ps-close during CAPTURE/CLOSING; onEscape
  // returned without preventDefault and Escape leaked to pause/resume.
  let clicks = 0;
  const btn = { disabled: true, click() { clicks++; } };
  const layer = {
    id: "photo-studio",
    getAttribute: (a) => (a === "data-esc-close" ? "ps-close" : null),
    contains: () => true,
  };
  const context = {
    window: { UiLayers: { top: () => layer } },
    document: {
      readyState: "loading",
      addEventListener() {},
      getElementById: (id) => (id === "ps-close" ? btn : null),
      querySelectorAll: () => [],
    },
    WeakSet, WeakMap,
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  const e = { key: "Escape", defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
  context.window.TopModal.onEscape(e);
  assert.equal(clicks, 0, "a disabled door is not clicked");
  assert.equal(e.defaultPrevented, true, "Escape is still consumed");
  assert.equal(e.stopped, true);
});

// ── A STALE close event must not shut a reopened screen ─────────────────────
// `close` is dispatched as a queued task, so on a busy page the event for a close
// the app made can land AFTER the screen was reopened. The close listener read
// "visible and closing" as a platform close nothing asked for and pressed the
// door — SETTINGS shut the instant it reopened (menu-traversal, CONTROLS).
test("a close event arriving after the screen reopened does not press its door", () => {
  const listeners = {};
  let clicks = 0;
  const door = { click() { clicks++; } };
  const dlg = {
    hidden: false, open: false,
    hasAttribute: () => true, getAttribute: (a) => (a === "data-esc-close" ? "door" : null),
    addEventListener: (t, fn) => { listeners[t] = fn; },
    showModal() { this.open = true; }, close() { this.open = false; },
  };
  const context = {
    window: {}, WeakSet, WeakMap, queueMicrotask: () => {},
    MutationObserver: class { observe() {} },
    document: { readyState: "loading", addEventListener() {}, getElementById: (id) => (id === "door" ? door : null), querySelectorAll: () => [], querySelector: () => null },
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  context.window.TopModal.wire(dlg);
  assert.ok(listeners.close, "the close listener is wired");
  // Reopened: visible and open when the old close event finally arrives.
  dlg.hidden = false; dlg.open = true;
  listeners.close();
  assert.equal(clicks, 0, "a stale close on an OPEN dialog leaves the door alone");
  // A real platform close (visible, no longer open) still goes through the door.
  dlg.open = false;
  listeners.close();
  assert.equal(clicks, 1, "a platform close of a visible screen still presses its door");
});

test("a :modal dialog that bypassed the showModal wrapper still outranks an earlier tracked one", () => {
  // Packed-3 menu-keyboard: #standings was :modal (CLOSE focused, painted on
  // top) while activeLayer() stayed on #pausemenu, because standings had no
  // modalOrder stamp and ranked 0 against pause's serial.
  const U = fakeDom([{ id: "pausemenu" }, { id: "standings" }], ["pausemenu"]);
  U._nodes.get("standings")._modal = true;
  assert.equal(U.top().id, "standings",
    "a live :modal without a wrapper stamp is stamped on first top() and wins");
});

test("a zero-box :modal still ranks above a sized screen behind it", () => {
  const U = fakeDom(
    [{ id: "pausemenu", z: 30 }, { id: "standings", box: { width: 0, height: 0 } }],
    ["standings"],
  );
  assert.equal(U.top().id, "standings",
    ":modal skips the shownLayer size gate (Chromium dropped-box re-attach)");
});

test("close and reopen moves a dialog above the previously latest opening", () => {
  const U = fakeDom([{id:"pmsettings"}, {id:"teampicker"}], ["pmsettings", "teampicker"]);
  assert.equal(U.top().id, "teampicker");
  U._nodes.get("pmsettings").close();
  U._nodes.get("pmsettings").showModal();
  assert.equal(U.top().id, "pmsettings");
  U._nodes.get("teampicker").showModal();
  assert.equal(U.top().id, "pmsettings", "showModal on an already-modal dialog does not move it");
});

// ── A HELD Escape is one press ──────────────────────────────────────────────
// The auto-repeat of the Escape that paused a race reached the pause menu's
// data-esc-close door (pm-resume) and resumed it; from a Settings sub-page it
// walked BACK → close → RESUME. onEscape swallows a repeat before any door.
test("a repeated (held) Escape reaches no door and is consumed", () => {
  const h = escHarness(["datahub"]);
  const first = h.ev();
  assert.equal(h.clicks(), 1, "the first press still goes through the door");
  assert.equal(first.defaultPrevented, true);
  const again = h.ev({ repeat: true });
  assert.equal(h.clicks(), 1, "the auto-repeat pressed no door");
  assert.equal(again.defaultPrevented, true, "…and is consumed, so the pause switch never sees it");
  assert.equal(again.stopped, true);
});

// ── Closing a screen hands focus back to a NON-inert opener ─────────────────
// sync() closed the dialog BEFORE syncMenuIsolation() lifted `inert` from the
// title (#overlay): the platform's close() focus restore hit an inert opener
// and focus fell to <body>. Same order bug in wireLayer for non-dialog layers.
function isolationHarness(layerIsDialog) {
  const doc = { activeElement: null };
  const overlay = { id: "overlay", inert: false, hidden: false, setAttribute() {}, removeAttribute() {} };
  // A fake focus() that honours `inert` the way the platform does: a no-op.
  const opener = { id: "mb-garage", hidden: false, disabled: false, getAttribute: () => null,
    focus() { if (!overlay.inert) doc.activeElement = opener; } };
  const inner = { id: "inner-btn", hidden: false, disabled: false, getAttribute: () => null,
    focus() { doc.activeElement = inner; } };
  let mo = null;
  const layer = {
    id: "teampicker", hidden: true, open: false,
    hasAttribute: () => true, getAttribute: () => null, addEventListener() {},
    contains: (el) => el === layer || el === inner,
    querySelector: (sel) => (sel === "[autofocus]" ? inner : null),
    querySelectorAll: () => [inner],
  };
  if (layerIsDialog) {
    layer.showModal = function () { this.open = true; inner.focus(); };
    // Native close(): focus goes back to the element focused before showModal.
    layer.close = function () { this.open = false; opener.focus(); };
  }
  const byId = { overlay, teampicker: layer };
  const document = {
    readyState: "loading", addEventListener() {},
    get activeElement() { return doc.activeElement; },
    body: { contains: (el) => el === opener || el === inner },
    getElementById: (id) => byId[id] || null,
    querySelectorAll: () => [], querySelector: () => null,
  };
  const context = {
    window: { UiLayers: { LAYER_IDS: ["overlay", "teampicker"], top: () => null } },
    WeakSet, WeakMap, queueMicrotask: () => {},
    MutationObserver: class { constructor(fn) { mo = fn; } observe() {} },
    document, Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  return { doc, overlay, opener, inner, layer, TopModal: context.window.TopModal, fire: () => mo() };
}

test("closing a dialog lifts #overlay's inert BEFORE close(), so focus returns to the opener", () => {
  const h = isolationHarness(true);
  h.doc.activeElement = h.opener;
  h.TopModal.wire(h.layer);              // hidden: nothing opens yet
  h.layer.hidden = false; h.fire();      // open: showModal + isolate the title
  assert.equal(h.layer.open, true);
  assert.equal(h.overlay.inert, true, "the title is isolated while the sheet is up");
  assert.equal(h.doc.activeElement, h.inner);
  h.layer.hidden = true; h.fire();       // close
  assert.equal(h.layer.open, false);
  assert.equal(h.overlay.inert, false);
  assert.equal(h.doc.activeElement, h.opener, "close() restored focus to a live (non-inert) opener, not <body>");
});

test("hiding a non-dialog layer lifts #overlay's inert BEFORE refocusing the opener", () => {
  const h = isolationHarness(false);
  h.doc.activeElement = h.opener;
  h.TopModal.wireLayer(h.layer);
  h.layer.hidden = false; h.fire();      // show: remembers the opener, lands inside
  assert.equal(h.doc.activeElement, h.inner, "focus landed inside the layer");
  assert.equal(h.overlay.inert, true, "isolation applies AFTER the opener was recorded");
  h.layer.hidden = true; h.fire();       // hide
  assert.equal(h.overlay.inert, false);
  assert.equal(h.doc.activeElement, h.opener, "focus went back to the opener on the title");
});

test("a dynamic nested modal owns navigation until it closes, then the hub resumes", () => {
  const U = fakeDom([{ id: "datahub" }, { id: "telemetry-popup" }], ["datahub", "telemetry-popup"]);
  assert.equal(U.top().id, "telemetry-popup", "native dialogs need no static layer ID to own input");
  U._nodes.get("telemetry-popup").close();
  assert.equal(U.top().id, "datahub", "closing the inner dialog returns navigation to its host");
});

test("an unsupported :modal selector retains ordinary layer ranking", () => {
  const U = fakeDom([{ id: "overlay", z: 10 }, { id: "datahub", z: 40 }], []);
  const query = U._doc.querySelectorAll;
  U._doc.querySelectorAll = (selector) => { if (selector === ":modal") throw new SyntaxError("unsupported"); return query(selector); };
  assert.equal(U.top().id, "datahub");
});

// ── onFocusIn stands aside for selfFocus layers ────────────────────────────
// scanLayers already skips rotate-device / photo-controls (no focus memory).
// onFocusIn used to ignore that list and pull Tab into the fly-cam's buttons,
// turning Space into a click — the same failure the selfFocus flag documents.
test("TopModal.onFocusIn does not trap Tab into a selfFocus layer", () => {
  const doc = { activeElement: null };
  const flyBtn = {
    id: "pc-exit", hidden: false, disabled: false, tagName: "BUTTON",
    getAttribute: () => null,
    focus() { doc.activeElement = flyBtn; },
  };
  const stray = {
    id: "behind", hidden: false, disabled: false, tagName: "BUTTON",
    getAttribute: () => null,
    focus() { doc.activeElement = stray; },
  };
  const photo = {
    id: "photo-controls", hidden: false, tagName: "DIV",
    contains: (el) => el === flyBtn,
    querySelectorAll: () => [flyBtn],
    querySelector: () => null,
    getBoundingClientRect: () => ({ width: 800, height: 200 }),
  };
  const document = {
    readyState: "loading", addEventListener() {},
    get activeElement() { return doc.activeElement; },
    body: { contains: () => true },
    getElementById: (id) => ({ "photo-controls": photo }[id] || null),
    querySelectorAll: () => [], querySelector: () => null,
  };
  const shown = (el) => !!el && !el.hidden;
  const context = {
    window: {
      UiLayers: {
        LAYER_IDS: ["photo-controls"],
        SELF_FOCUS_IDS: ["photo-controls"], // its DEFS selfFocus flag (layer-flags-pin.test.mjs)
        top: () => photo,
        shown,
      },
    },
    WeakSet, WeakMap, queueMicrotask: () => {},
    MutationObserver: class { observe() {} },
    document, Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  stray.focus();
  assert.equal(doc.activeElement, stray);
  context.window.TopModal.onFocusIn({ target: stray });
  assert.equal(doc.activeElement, stray,
    "focus stays on the stray control — photo-controls is selfFocus, not a menu trap");
});

// #6261: the portrait rotation blocker is CSS-shown (never a native modal) and
// its selfFocus flag keeps it out of focus memory — but it must still contain Tab and
// pull a stray focus back, or the covered HUD's Pause takes the keyboard.
test("#6261: the rotation blocker contains Tab and pulls stray focus off the covered HUD", () => {
  const doc = { activeElement: null }, keydown = [];
  const btn = (id) => { const b = { id, hidden: false, disabled: false, tagName: "BUTTON", tabIndex: 0, getAttribute: () => null,
    focus() { doc.activeElement = b; }, scrollIntoView() {} }; return b; };
  const race = btn("rotate-race"), controls = btn("rotate-controls"), exit = btn("rotate-exit"), pause = btn("pausebtn");
  const rotate = {
    id: "rotate-device", hidden: false, tagName: "DIV",
    contains: (el) => el === rotate || el === race || el === controls || el === exit,
    querySelectorAll: () => [race, controls, exit], querySelector: () => null,
    addEventListener: (type, fn) => { if (type === "keydown") keydown.push(fn); },
    getBoundingClientRect: () => ({ width: 390, height: 844 }),
  };
  const document = {
    readyState: "complete", addEventListener() {},
    get activeElement() { return doc.activeElement; },
    body: { contains: () => true }, documentElement: {},
    getElementById: (id) => ({ "rotate-device": rotate }[id] || null),
    querySelectorAll: () => [], querySelector: () => null,
  };
  const context = {
    window: { addEventListener() {}, UiLayers: { LAYER_IDS: ["rotate-device"], top: () => rotate, shown: (el) => !!el && !el.hidden } },
    WeakSet, WeakMap, queueMicrotask: () => {}, MutationObserver: class { observe() {} },
    document, Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  loadDom(context); vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  pause.focus();
  context.window.TopModal.onFocusIn({ target: pause });
  assert.equal(doc.activeElement, race, "focus on the covered Pause is pulled back onto the blocker");
  exit.focus();
  assert.ok(keydown.length > 0, "the blocker wraps Tab at its edges");
  let prevented = 0;
  for (const fn of keydown) fn({ key: "Tab", shiftKey: false, preventDefault() { prevented++; } });
  assert.equal(prevented, 1); assert.equal(doc.activeElement, race, "Tab past EXIT RACE wraps to the first blocker button");
});

// ── sync() repairs an open sheet that is not :modal (#13005) ────────────────
// showModal() throws while a dialog is already open but not in the top layer,
// and the old sync() only called it when `!el.open`, so the sheet stayed
// non-modal. UiLayers.top() then ranks #overlay (z 20) over #learn (z auto).

function bootModal(document, extra) {
  const context = {
    window: {}, WeakSet, WeakMap, queueMicrotask,
    MutationObserver: class { observe() {} },
    document, Log: extra.log,
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  return context.window.TopModal;
}

test("sync() re-shows an open non-modal sheet as :modal so UiLayers.top() returns it", () => {
  const doc = { activeElement: null };
  const opener = { id: "mb-learn", focus() { doc.activeElement = opener; } };
  const btn = { id: "learn-step", focus() { doc.activeElement = btn; } };
  const sheet = { scrollTop: 240 };
  const overlay = {
    id: "overlay", hidden: false, _z: 20,
    setAttribute() {}, removeAttribute() {},
  };
  let shows = 0, closes = 0;
  const learn = {
    id: "learn", hidden: false, open: true, _modal: false, _z: null,
    hasAttribute: () => true, getAttribute: () => null, addEventListener() {},
    contains: (el) => el === learn || el === btn || el === sheet,
    querySelector: (sel) => (sel === ".sheet-body" ? sheet : null),
    matches(sel) { return sel === ":modal" ? this._modal : false; },
    // The platform throws if showModal() is asked of an open non-modal dialog.
    showModal() {
      if (this.open) {
        const err = new Error("already open");
        err.name = "InvalidStateError";
        throw err;
      }
      shows++;
      this.open = true;
      this._modal = true;
      doc.activeElement = learn;
      sheet.scrollTop = 0;
    },
    close() { closes++; this.open = false; this._modal = false; doc.activeElement = opener; },
  };
  const nodes = [overlay, learn];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const document = {
    readyState: "loading", addEventListener() {},
    get activeElement() { return doc.activeElement; },
    body: { id: "body" },
    getElementById: (id) => byId.get(id) || null,
    querySelectorAll: (sel) => (sel === ":modal" ? nodes.filter((n) => n._modal) : []),
  };
  const context = {
    window: {}, WeakSet, WeakMap, queueMicrotask,
    MutationObserver: class { observe() {} },
    document,
    getComputedStyle: (el) => ({ zIndex: el._z == null ? "auto" : String(el._z), visibility: "visible" }),
    Log: { info() {}, warn() {} },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("js/ui/layers.js"), context, { filename: absSrc("js/ui/layers.js") });
  doc.activeElement = btn;
  const U = context.window.UiLayers;
  assert.equal(U.top().id, "overlay", "an open non-modal #learn loses to #overlay");
  vm.runInContext(read("js/ui/modal.js"), context, { filename: absSrc("js/ui/modal.js") });
  context.window.TopModal.wire(learn);
  assert.equal(closes, 1, "repair closes the non-modal dialog before showModal()");
  assert.equal(shows, 1, "repair shows it again");
  assert.equal(learn.matches(":modal"), true, "the sheet is back in the top layer");
  assert.equal(U.top().id, "learn", "UiLayers.top() returns the repaired sheet");
  assert.equal(doc.activeElement, btn, "focus stays on the control the player was on");
  assert.equal(sheet.scrollTop, 240, "the sheet body keeps its scroll");
});

test("a showModal() throw is logged with the dialog id and does not escape sync()", () => {
  const warns = [];
  const dlg = {
    id: "learn", hidden: false, open: false,
    hasAttribute: () => true, getAttribute: () => null, addEventListener() {},
    showModal() {
      const err = new Error("not connected");
      err.name = "InvalidStateError";
      throw err;
    },
    close() { this.open = false; },
  };
  const TopModal = bootModal(
    { readyState: "loading", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], body: {} },
    { log: { info() {}, warn(_ns, msg) { warns.push(msg); } } },
  );
  assert.doesNotThrow(() => TopModal.wire(dlg));
  assert.deepEqual(warns, ["TopModal showModal #learn threw InvalidStateError"]);
});

test("sync() leaves an open sheet alone when :modal is unsupported", () => {
  let closes = 0, shows = 0;
  const dlg = {
    id: "learn", hidden: false, open: true,
    hasAttribute: () => true, getAttribute: () => null, addEventListener() {},
    matches() { throw new SyntaxError(":modal unsupported"); },
    close() { closes++; this.open = false; },
    showModal() { shows++; this.open = true; },
  };
  const TopModal = bootModal(
    { readyState: "loading", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], body: {} },
    { log: { info() {}, warn() {} } },
  );
  TopModal.wire(dlg);
  assert.equal(closes, 0, "a throwing :modal check is not a repair");
  assert.equal(shows, 0);
  assert.equal(dlg.open, true);
});

test("sync() does not close a sheet that is already :modal", () => {
  let closes = 0;
  const dlg = {
    id: "learn", hidden: false, open: true,
    hasAttribute: () => true, getAttribute: () => null, addEventListener() {},
    matches: (sel) => sel === ":modal",
    close() { closes++; this.open = false; },
    showModal() { this.open = true; },
  };
  const TopModal = bootModal(
    { readyState: "loading", addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], body: {} },
    { log: { info() {}, warn() {} } },
  );
  TopModal.wire(dlg);
  assert.equal(closes, 0);
  assert.equal(dlg.open, true);
});
