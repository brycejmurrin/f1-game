/* menu-nav-spatial.test.mjs — ArrowLeft/Right from a scrollable column
 * must reach a header / adjacent column that does not vertically overlap
 * the current row. Vertical moves stay in-band (the Zandvoort trap).
 *
 * Two legs:
 *   1. source-lock step()'s fallback order so a later edit cannot sneak an
 *      out-of-band dy pass back in, or drop the sideways pass after an
 *      in-band miss;
 *   2. load MenuNav in a VM (no browser) and call pickSideways / step with
 *      fake getBoundingClientRect boxes — the shipped functions, not a
 *      reimplementation (same extract-or-eval idiom as debris-hazard-hint).
 *
 * Run: node --test tests/unit/menu-nav-spatial.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
const SRC_PATH = path.join(ROOT, "js/ui/menu-nav.js");
const SRC = fs.readFileSync(SRC_PATH, "utf8");

function extractFn(src, name) {
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name}() not found in js/ui/menu-nav.js — was it renamed?`);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error(`unbalanced braces reading ${name}()`);
}

function loadMenuNav({ document, layer, zoom, photoFocus } = {}) {
  const ctx = {
    window: null,
    document: document || { readyState: "loading", addEventListener() {} },
    Log: { info() {} },
    getComputedStyle: (el) => ({ overflowY: el._overflowY || "auto", overflowX: el._overflowX || "hidden", position: el._position || "static" }),
  };
  ctx.window = ctx;
  ctx.window.UiLayers = { shown: () => true, top: () => layer || null };
  ctx.window.Log = ctx.Log;
  if (photoFocus) ctx.Photomode = { sceneOwnsFocus: photoFocus };
  if (zoom) ctx.window.CssZoom = { of: () => zoom, toLocalDelta: (_el, px) => px / zoom };
  ctx.window.addEventListener = () => {};
  loadDom(ctx);
  vm.runInNewContext(SRC, ctx, { filename: path.resolve(SRC_PATH) });
  return ctx.window.MenuNav;
}

function el(id, left, top, width, height, extra = {}) {
  return {
    id,
    getBoundingClientRect: () => ({
      left, top, right: left + width, bottom: top + height, width, height,
    }),
    closest: extra.closest || (() => null),
    ...extra,
  };
}

test("the circuit strip keeps native horizontal swipes with vertical trackpad drift", () => {
  const tile = {};
  const strip = { _overflowX: "auto", scrollWidth: 900, clientWidth: 300, scrollLeft: 200, contains: el => el === tile };
  const nav = loadMenuNav({ layer: { querySelectorAll: () => [strip] } });
  function wheel(deltaX, deltaY) {
    let consumed = false;
    nav.onWheel({ target: tile, deltaMode: 0, deltaX, deltaY, preventDefault() { consumed = true; } });
    return [strip.scrollLeft, consumed];
  }
  assert.deepEqual(wheel(80, -4), [200, false]);
  assert.deepEqual(wheel(-80, 4), [200, false]);
  assert.deepEqual(wheel(-4, 80), [280, true]);
  assert.deepEqual(wheel(0, -80), [200, true]);
});

test("MenuNav leaves spatial-editor arrows to the control while retaining paging navigation", () => {
  const { ownsArrows } = loadMenuNav();
  const button = { tagName: "BUTTON", dataset: { arrows: "own" }, getAttribute: () => null };
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.equal(ownsArrows(button, key, { isTrusted: true }), true);
    assert.equal(ownsArrows(button, key, { isTrusted: false }), false, 'D-pad can leave MOVE');
  }
  for (const key of ["Home", "End", "PageDown", "PageUp", "Tab"]) assert.equal(ownsArrows(button, key), false);
  assert.equal(ownsArrows({ ...button, dataset: {} }, "ArrowRight"), false);
  const select = { ...button, tagName: "SELECT" };
  for (const key of ["ArrowUp", "ArrowDown"]) {
    assert.equal(ownsArrows(select, key, { isTrusted: true }), true);
    assert.equal(ownsArrows(select, key, { isTrusted: false }), false, 'D-pad can leave the selector');
  }
  assert.equal(ownsArrows(select, 'ArrowRight', { isTrusted: false }), true, 'pad-menu owns horizontal value stepping');
});

test("MenuNav leaves owned listbox option keys to the widget without exempting unrelated buttons or grids", () => {
  const { ownsArrows } = loadMenuNav();
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
  const option = { tagName: "BUTTON", dataset: { arrows: "listbox" }, getAttribute: key => key === "role" ? "option" : null,
    closest: selector => selector === '[role="listbox"]' ? {} : null };
  for (const key of keys) assert.equal(ownsArrows(option, key), true, key);
  for (const key of keys) {
    assert.equal(ownsArrows(option, key, { isTrusted: true }), true, key + " belongs to the keyboard listbox");
    assert.equal(ownsArrows(option, key, { isTrusted: false }), key !== "ArrowUp" && key !== "ArrowDown", key + " uses the pad's axis");
  }
  assert.equal(ownsArrows(option, "PageDown"), false);
  assert.equal(ownsArrows(option, "Tab"), false);
  for (const plain of [{ ...option, dataset: {} }, { ...option, getAttribute: () => null }, { ...option, closest: () => null }]) {
    for (const key of keys) assert.equal(ownsArrows(plain, key), false, key + " belongs to spatial navigation");
  }
});

test("spatial entry uses the selected listbox stop; synthetic vertical keys leave and keyboard keys stay", () => {
  const dom = makeDom({ readyState: "loading" });
  const layer = dom.byId("overlay"), listbox = dom.makeElement("div");
  listbox.setAttribute("role", "listbox");
  const add = (parent, id, x, y) => {
    const node = dom.makeElement("button"); node.id = id;
    node._rect = { left: x, top: y, right: x + 100, bottom: y + 30, width: 100, height: 30 };
    parent.appendChild(node); return node;
  };
  const above = add(layer, "above", 0, 0); above._rect.width = 300; above._rect.right = 300;
  layer.appendChild(listbox);
  const first = add(listbox, "first", 0, 50), selected = add(listbox, "selected", 100, 50);
  for (const node of [first, selected]) { node.dataset.arrows = "listbox"; node.setAttribute("role", "option"); }
  selected.tabIndex = 0; selected.setAttribute("aria-selected", "true");
  const below = add(layer, "below", 0, 100); below._rect.width = 300; below._rect.right = 300;
  const plainOption = add(layer, "plain-option", 0, 160); plainOption.setAttribute("role", "option");
  const orphan = add(layer, "orphan", 0, 210); orphan.dataset.arrows = "listbox"; orphan.setAttribute("role", "option");
  const nav = loadMenuNav({ document: dom.document, layer });
  assert.deepEqual([...nav.items(layer)].map(node => node.id), ["above", "selected", "below", "plain-option", "orphan"]);
  const key = (name, isTrusted) => {
    const e = { key: name, isTrusted, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    nav.onKeyDown(e); return e;
  };
  above.focus(); key("ArrowDown", false);
  assert.equal(dom.document.activeElement, selected, "the nearer unselected option is skipped on spatial entry");
  assert.equal(key("ArrowDown", true).defaultPrevented, false, "trusted Down reaches the option handler");
  assert.equal(dom.document.activeElement, selected);
  key("ArrowDown", false); assert.equal(dom.document.activeElement, below, "pad Down exits the list");
  key("ArrowUp", false); assert.equal(dom.document.activeElement, selected, "pad Up re-enters at selection");
  key("ArrowUp", false); assert.equal(dom.document.activeElement, above, "pad Up exits above");

  // Pane-scoped Home has its own candidate path; it must apply the same filter.
  const pane = dom.makeElement("div"); pane.className = "pane"; pane.scrollHeight = 400; pane._client = 100;
  layer.appendChild(pane); listbox.remove(); pane.appendChild(listbox); below.remove(); pane.appendChild(below);
  below.focus(); key("Home", true); assert.equal(dom.document.activeElement, selected);
  below.remove(); pane.insertBefore(below, listbox);
  below.focus(); key("End", true); assert.equal(dom.document.activeElement, selected);
});

test("pane Home and End skip inert controls and the contents of closed folds", () => {
  const dom = makeDom({ readyState: "loading" });
  const layer = dom.byId("pmsettings"), pane = dom.makeElement("div");
  pane.className = "pane"; pane.scrollHeight = 400; pane._client = 100;
  layer.appendChild(pane);
  const inert = dom.makeElement("div"), fold = dom.makeElement("details");
  const blocked = dom.makeElement("button", "blocked"), folded = dom.makeElement("button", "folded");
  const first = dom.makeElement("button", "first"), last = dom.makeElement("button", "last");
  inert.setAttribute("inert", "");
  inert.appendChild(blocked); fold.appendChild(folded);
  pane.append(inert, first, last, fold);
  // Inert controls still pass checkVisibility. On older engines the closed fold
  // can keep layout boxes, so shown() alone cannot identify usable controls.
  blocked.checkVisibility = () => true;
  blocked.focus = folded.focus = () => {};
  const nav = loadMenuNav({ document: dom.document, layer });
  const press = key => nav.onKeyDown({ key, preventDefault() {} });
  last.focus(); press("Home");
  assert.equal(dom.document.activeElement.id, "first");
  first.focus(); press("End");
  assert.equal(dom.document.activeElement.id, "last");
});

for (const horizontal of [true, false]) for (const zoom of [0.4, 1, 2]) {
  test(`page keys carry focus through a ${horizontal ? "horizontal strip" : "vertical pane"} at ${zoom} scale`, () => {
    const dom = makeDom({ readyState: "loading" });
    const layer = dom.byId("overlay"), pane = dom.makeElement("div");
    layer.appendChild(pane);
    if (horizontal) pane.setAttribute("data-orientation", "horizontal");
    else pane.className = "pane";
    const scroll = horizontal ? "scrollLeft" : "scrollTop";
    pane[scroll] = 0;
    Object.defineProperty(pane, "clientWidth", { value: horizontal ? 300 : 100 });
    Object.defineProperty(pane, "clientHeight", { value: horizontal ? 100 : 300 });
    pane.scrollWidth = horizontal ? 2000 : 100;
    pane.scrollHeight = horizontal ? 100 : 2000;
    const rect = (along, size) => {
      const left = 20 + (horizontal ? along : 0) * zoom;
      const top = 30 + (horizontal ? 0 : along) * zoom;
      const width = (horizontal ? size : 100) * zoom;
      const height = (horizontal ? 100 : size) * zoom;
      return { left, top, right: left + width, bottom: top + height, width, height };
    };
    pane.getBoundingClientRect = () => rect(0, 300);
    const controls = Array.from({ length: 20 }, (_, i) => {
      const button = dom.makeElement("button");
      button.id = `circuit-${i}`;
      pane.appendChild(button);
      button.getBoundingClientRect = () => rect(i * 100 - pane[scroll], 80);
      // Model nearest scrolling: a stale focus after paging would snap back
      // when the following arrow calls focusItem's scrollIntoView.
      button.scrollIntoView = () => {
        const pos = i * 100;
        if (pos < pane[scroll]) pane[scroll] = pos;
        else if (pos + 80 > pane[scroll] + 300) pane[scroll] = pos + 80 - 300;
      };
      const focus = button.focus;
      button.focus = options => {
        focus();
        if (!options?.preventScroll) button.scrollIntoView();
      };
      return button;
    });
    const nav = loadMenuNav({ document: dom.document, layer, zoom });
    const key = name => {
      const event = { key: name, preventDefault() { this.defaultPrevented = true; } };
      nav.onKeyDown(event);
      assert.equal(event.defaultPrevented, true, `${name} is handled`);
    };
    controls[0].focus({ preventScroll: true });
    key("PageDown");
    assert.equal(pane[scroll], 270, "page distance remains 90% in local pixels at every scale");
    assert.equal(dom.document.activeElement, controls[3], "focus moves to the first fully visible control");
    key(horizontal ? "ArrowRight" : "ArrowDown");
    assert.equal(dom.document.activeElement, controls[4]);
    assert.equal(pane[scroll], 270, "next arrow stays on the new page instead of snapping back");

    pane[scroll] = 900;
    controls[11].focus({ preventScroll: true });
    key("PageUp");
    assert.equal(pane[scroll], 630, "focus transfer does not reverse the backward page");
    assert.equal(dom.document.activeElement, controls[7], "backward paging also keeps focus visible");
    key(horizontal ? "ArrowLeft" : "ArrowUp");
    assert.equal(dom.document.activeElement, controls[6]);
    assert.equal(pane[scroll], 600, "the next arrow continues backward from the new page");
  });
}

test("pickSideways: mid-list ArrowLeft lands in the adjacent column at similar height", () => {
  const { pickSideways } = loadMenuNav();
  const from = { id: "zandvoort", x: 400, y: 300 };
  const header = { id: "back", x: 100, y: 40 };
  const filters = { id: "filters", x: 100, y: 80 };
  const preview = { id: "preview", x: 100, y: 220 };
  const start = { id: "start", x: 100, y: 480 };
  const farRight = { id: "dom-next", x: 620, y: 305 };
  const hit = pickSideways(from, [header, filters, preview, start, farRight], -1);
  assert.equal(hit && hit.id, "preview",
    "closest-Y neighbour to the left wins; a far DOM neighbour to the right is ignored");
});

test("pickSideways: nothing to that side returns null (DOM wrap is step()'s job)", () => {
  const { pickSideways } = loadMenuNav();
  const from = { id: "leftmost", x: 40, y: 200 };
  const right = { id: "right", x: 400, y: 200 };
  assert.equal(pickSideways(from, [right], -1), null);
  assert.equal(pickSideways(from, [right], 1) && pickSideways(from, [right], 1).id, "right");
});

test("step(): in-band neighbour still beats an out-of-band header", () => {
  const { step } = loadMenuNav();
  const from = el("mid", 300, 286, 180, 28);
  const inBand = el("in-band-left", 200, 286, 80, 28);
  const header = el("header", 20, 10, 80, 28);
  assert.equal(step(from, -1, 0, [header, inBand, from]).id, "in-band-left");
});

test("step(): ArrowLeft from mid-list reaches a non-overlapping left column", () => {
  const { step } = loadMenuNav();
  const back = el("back", 20, 10, 80, 28);
  const filters = el("filters", 20, 48, 80, 28);
  const preview = el("preview", 20, 200, 80, 28);
  const start = el("start", 20, 460, 80, 28);
  const mid = el("zandvoort", 300, 286, 180, 28);
  const below = el("spa", 300, 320, 180, 28);
  const list = [back, filters, preview, mid, below, start];
  assert.equal(step(mid, -1, 0, list).id, "preview",
    "out-of-band left column at similar height, not DOM wrap to spa/start");
});

test("step(): ArrowDown stays in-band and does not jump to a sideways header", () => {
  const { step } = loadMenuNav();
  const back = el("back", 20, 10, 80, 28);
  const mid = el("zandvoort", 300, 286, 180, 28);
  const below = el("spa", 300, 320, 180, 28);
  const far = el("far-down-left", 20, 500, 80, 28);
  assert.equal(step(mid, 0, 1, [back, mid, below, far]).id, "spa");
});

test("step(): vertical wrap still uses the in-band edge, not an out-of-band item", () => {
  const { step } = loadMenuNav();
  const top = el("bahrain", 300, 40, 180, 28);
  const mid = el("zandvoort", 300, 286, 180, 28);
  const last = el("spa", 300, 320, 180, 28);
  const otherCol = el("start", 20, 460, 80, 28);
  assert.equal(step(last, 0, 1, [top, mid, last, otherCol]).id, "bahrain");
});

test("step(): chip-row Left/Right stay in-group until an end, then fall through", () => {
  const { step } = loadMenuNav();
  const a = el("chip-a", 40, 80, 48, 24);
  const b = el("chip-b", 96, 80, 48, 24);
  const side = el("rail", 20, 200, 80, 28);
  const row = { contains: (n) => n === a || n === b };
  a.closest = (sel) => sel === ".chip-row" ? row : null;
  b.closest = (sel) => sel === ".chip-row" ? row : null;
  const list = [side, a, b];
  assert.equal(step(a, 1, 0, list).id, "chip-b", "Right inside the group");
  assert.equal(step(b, -1, 0, list).id, "chip-a", "Left inside the group");
  assert.equal(step(a, -1, 0, list).id, "rail",
    "Left off the first chip falls through to the spatial sideways pass");
});

for (const className of ["dh-tpopup-body", "dh-telem-main", "dh-telem-side"]) {
  test(`telemetry modal pages its ${className} region and contains wheel gestures at the edge`, () => {
    const dom = makeDom({ readyState: "loading" });
    const hub = dom.byId("datahub"), popup = dom.makeElement("dialog"), pane = dom.makeElement("div");
    hub.appendChild(popup); popup.appendChild(pane); pane.className = className;
    Object.defineProperty(pane, "clientHeight", { value: 200 }); pane.scrollHeight = 800;
    const first = dom.makeElement("button"), last = dom.makeElement("button");
    pane.append(first, last);
    first._rect = { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 };
    last._rect = { left: 0, top: 300, right: 100, bottom: 340, width: 100, height: 40 };
    const close = dom.makeElement("button"); popup.appendChild(close);
    const nav = loadMenuNav({ document: dom.document, layer: popup });
    first.focus();
    const key = { key: "PageDown", preventDefault() { this.defaultPrevented = true; } };
    nav.onKeyDown(key);
    assert.equal(pane.scrollTop, 180, "paging addresses the popup region");
    assert.equal(key.defaultPrevented, true);
    const end = { key: "End", preventDefault() {} }; nav.onKeyDown(end);
    assert.equal(dom.document.activeElement, last, "End stays in the region, not the header or the hub");
    pane.scrollTop = 600;
    let redirects = 0;
    popup.querySelectorAll = () => { redirects++; return []; };
    nav.onWheel({ target: first, deltaY: 100, deltaMode: 0, preventDefault() {} });
    assert.equal(redirects, 1, "edge wheel only checks horizontal strips; it must not seek another pane");
    assert.equal(pane.scrollTop, 600);
  });
}

// The DISPLAY page's BACK sits in the foot, off to one side of the pane's last
// control. Down off the end of a pane used to reach it only when the band
// happened to be empty, which changed with every row added above (#2352). Scoped
// to a control INSIDE a scroll pane and a target OUTSIDE it, so Down from BACK
// (no pane) and in-band successors are untouched — the Zandvoort trap stays shut.
test("step(): ArrowDown off the last control of a scroll pane lands on the foot below it, not the wrap to the top", () => {
  const { step } = loadMenuNav();
  const top = el("first", 153, 40, 320, 40);
  const last = el("last", 153, 480, 320, 40);
  const back = el("back", 582, 718, 116, 61);
  const pane = { contains: (n) => n === top || n === last };
  top.closest = last.closest = () => pane;
  assert.equal(step(last, 0, 1, [top, last, back]).id, "back");
});

// #5584: MUSIC & SOUND's TEST RACE MIX sits 480 px under the last Spotify button. With that button low in the pane the
// fixed BACK under the pane was the nearer box in its band, so Down went to BACK and nothing ever went Down to the test.
test("step(): Down inside a scroll pane prefers the pane's own control, however far, over a nearer foot in the band", () => {
  const { step } = loadMenuNav();
  const remote = el("remote", 153, 650, 484, 44);
  const mix = el("mix", 153, 1133, 484, 44);
  const back = el("back", 582, 718, 116, 61);
  const pane = { contains: (n) => n === remote || n === mix };
  remote.closest = mix.closest = () => pane;
  assert.equal(step(remote, 0, 1, [remote, mix, back]).id, "mix", "the scrolled-away control of the same pane, not BACK");
  const up = el("remote", 153, 49, 484, 44), shown = el("mix", 153, 532, 484, 44);   // the same pane, scrolled to its end
  up.closest = shown.closest = () => ({ contains: (n) => n === up || n === shown });
  assert.equal(step(shown, 0, 1, [up, shown, back]).id, "back", "the pane's last control still lands on the foot");
});

test("step(): the pane's foot never beats an in-band successor, and Down from the foot does not enter the pane", () => {
  const { step } = loadMenuNav();
  const top = el("first", 153, 40, 320, 40);
  const mid = el("mid", 153, 300, 320, 40);
  const last = el("last", 153, 480, 320, 40);
  const back = el("back", 582, 718, 116, 61);
  const pane = { contains: (n) => n === top || n === mid || n === last };
  top.closest = mid.closest = last.closest = () => pane;
  assert.equal(step(mid, 0, 1, [top, mid, last, back]).id, "last", "in-band successor wins");
  assert.equal(step(back, 0, 1, [top, mid, last, back]).id, "first", "BACK (no pane) wraps as before");
});

// UI hunt 2026-10-29 #10: the Data Hub's roving tab rail is one stop (the
// selected tab, far left); the head's ✕ sits top-right in no tab's band.
test("step(): Up from a tab rail reaches the sheet head's close, not the wrap to the bottom", () => {
  const { step } = loadMenuNav();
  const tab = (id, x) => el(id, x, 60, 110, 44, { getAttribute: (k) => (k === "role" ? "tab" : null) });
  const close = el("dh-close-btn", 780, 8, 44, 44);
  const schedule = tab("dh-tab-schedule", 14, 0), standings = tab("dh-tab-standings", 300, 0);
  const row = el("row", 14, 130, 400, 40), foot = el("foot", 14, 340, 400, 40);
  assert.equal(step(schedule, 0, -1, [close, schedule, row, foot]).id, "dh-close-btn");
  assert.equal(step(standings, 0, -1, [close, standings, row, foot]).id, "dh-close-btn");
  assert.equal(step(row, 0, -1, [close, schedule, row, foot]).id, "dh-tab-schedule", "content Up still lands on the rail");
  const plain = el("plain", 14, 60, 110, 44);
  assert.equal(step(plain, 0, -1, [close, plain, row, foot]).id, "foot", "a non-tab keeps the in-band wrap (Zandvoort trap)");
});

test("Lighting and the fly-camera toolbar share navigation without taking the scene's keyboard arrows", () => {
  const dom = makeDom(), layer = dom.byId("photo-controls"), lighting = dom.byId("lighting"), freecam = dom.byId("freecam");
  const control = dom.document.createElement("button"), exit = dom.document.createElement("button");
  const scene = dom.document.createElement("div"), obscured = dom.document.createElement("button");
  lighting.appendChild(control); layer.appendChild(exit); layer.appendChild(scene); freecam.appendChild(obscured); freecam.hidden = true;
  scene.tabIndex = -1;
  const nav = loadMenuNav({ document: dom.document, layer, photoFocus: () => dom.document.activeElement === scene });
  assert.equal(nav.activeLayer(), layer);
  assert.equal(nav.ownsFocus(layer, control), true);
  assert.equal(nav.ownsFocus(layer, scene), true);
  assert.equal(nav.ownsFocus(layer, obscured), false);
  assert.deepEqual(Array.from(nav.items(layer)), [control, exit]);
  scene.focus();
  const key = (isTrusted) => ({ key: "ArrowDown", isTrusted, preventDefault() { this.defaultPrevented = true; } });
  nav.onKeyDown(key(true));
  assert.equal(dom.document.activeElement, scene);
  nav.onKeyDown(key(false));
  assert.equal(dom.document.activeElement, control);
});

// uihunt4-flows-1030 #1: at 1280x800 the STANDINGS and LIVE panels can hold no
// control (offline, loading), so Up/Down off the tab found nothing in band and
// the DOM wrap focused the NEXT tab without selecting it.
test("step(): Up/Down off a tab over an empty panel leaves the rail instead of focusing a sibling tab", () => {
  const { step } = loadMenuNav();
  const rail = { contains: (n) => n && n._rail === true };
  const tab = (id, x) => el(id, x, 25, 100, 44, {
    _rail: true, getAttribute: (k) => (k === "role" ? "tab" : null),
    closest: (s) => (s === "[role='tablist']" ? rail : null),
  });
  const schedule = tab("dh-tab-schedule", 353), standings = tab("dh-tab-standings", 453), results = tab("dh-tab-results", 561);
  const more = el("more", 1003, 35, 24, 24), close = el("dh-close-btn", 1033, 25, 44, 44);
  const list = [schedule, standings, results, more, close];
  assert.equal(step(standings, 0, 1, list).id, "more", "Down skips the rail's next tab");
  assert.equal(step(standings, 0, -1, list).id, "dh-close-btn", "Up wraps past the rail to the head's last control");
  assert.equal(step(standings, 1, 0, list).id, "dh-tab-results", "sideways still walks the rail");
  const row = el("row", 199, 285, 210, 48);
  assert.equal(step(schedule, 0, 1, [schedule, standings, more, close, row]).id, "row", "a panel control in band still wins");
});

test("MenuNav: a focused range keeps physical PageUp/PageDown, synthetic pad paging still pages the pane", () => {
  const { ownsArrows } = loadMenuNav();
  const range = { tagName: "INPUT", type: "range", dataset: {}, getAttribute: () => null };
  for (const key of ["PageUp", "PageDown"]) {
    assert.equal(ownsArrows(range, key, { isTrusted: true }), true, key + " steps the range natively");
    assert.equal(ownsArrows(range, key, { isTrusted: false }), false, key + " from the pad pages the pane");
  }
});

// #5150: the landscape title cluster never scrolls (js/ui/title-layout.js fit()),
// so a page key over it has nothing to page. The pane is then one page: PageDown
// lands on its LAST destination, PageUp on its FIRST, the key is consumed, and a
// button outside the pane (the brand's sound toggle) is never the target.
test("page keys over a pane that does not scroll reach its ends and stay inside it", () => {
  const dom = makeDom({ readyState: "loading" });
  const layer = dom.byId("overlay"), pane = dom.makeElement("div");
  pane.className = "pane";
  layer.appendChild(pane);
  Object.defineProperty(pane, "clientWidth", { value: 400 });
  Object.defineProperty(pane, "clientHeight", { value: 300 });
  pane.scrollWidth = 400; pane.scrollHeight = 300; pane.scrollTop = 0;
  const box = (top, height = 40) => ({ left: 20, top, right: 320, bottom: top + height, width: 300, height });
  pane.getBoundingClientRect = () => box(0, 300);
  const doors = Array.from({ length: 5 }, (_, i) => {
    const b = dom.makeElement("button"); b.id = `door-${i}`; pane.appendChild(b);
    b.getBoundingClientRect = () => box(10 + i * 55);
    return b;
  });
  const sound = dom.makeElement("button"); sound.id = "soundbtn"; layer.appendChild(sound);
  sound.getBoundingClientRect = () => ({ left: 500, top: 10, right: 540, bottom: 50, width: 40, height: 40 });
  const nav = loadMenuNav({ document: dom.document, layer });
  const key = (name) => {
    const event = { key: name, preventDefault() { this.defaultPrevented = true; } };
    nav.onKeyDown(event);
    return event.defaultPrevented === true;
  };
  doors[1].focus({ preventScroll: true });
  assert.equal(key("PageDown"), true, "PageDown is consumed over a pane that does not scroll");
  assert.equal(dom.document.activeElement, doors[4], "PageDown lands on the pane's last destination");
  assert.equal(pane.scrollTop, 0, "nothing scrolled");
  assert.equal(key("PageUp"), true, "PageUp is consumed too");
  assert.equal(dom.document.activeElement, doors[0], "PageUp returns to the pane's first destination");
  // Focus outside every pane (the brand button): the layer is the page.
  sound.focus({ preventScroll: true });
  assert.equal(key("PageUp"), true);
  assert.equal(dom.document.activeElement, doors[0], "from the layer, PageUp reaches the layer's first item");
  // #8334 row 10: focus outside the menu still consumes the key, so the document never scrolls under the sheet.
  const stray = dom.makeElement("button"); stray.id = "stray"; dom.body.appendChild(stray);
  stray.focus({ preventScroll: true });
  assert.equal(key("PageDown"), true, "PageDown from outside the menu is consumed");
  assert.equal(dom.document.activeElement, stray, "…and does not move focus");
});

// UI matrix 2026-11-25 row 6: the Data Hub SCHEDULE pane ends in two credit links right of its reminder <select>, a
// screen down and in no band of it, so Down off the select wrapped to the tab rail and no arrow reached Jolpica F1.
test("step(): Down off a pane's last in-band control reaches the pane's own control below in another column first", () => {
  const { step } = loadMenuNav();
  const tab = el("tab", 241, 9, 66, 52);
  const pick = el("pick", 167, 244, 154, 52);
  const credit = el("credit", 395, 1404, 48, 52);
  const foot = el("foot", 600, 1500, 80, 40);
  const pane = { contains: (n) => n === pick || n === credit };
  pick.closest = credit.closest = () => pane;
  assert.equal(step(pick, 0, 1, [tab, pick, credit, foot]).id, "credit", "the pane's credit link, not the wrap to the tab");
  assert.equal(step(credit, 0, 1, [tab, pick, credit, foot]).id, "foot", "the pane's last control still lands on the foot");
});

test("#14956: wheel over #game with #carsetup on top does not scroll #cs-options", () => {
  const dom = makeDom();
  const garage = dom.makeElement("div");
  garage.id = "carsetup";
  garage.contains = () => false;
  garage.parentNode = { nodeType: 9 };
  const game = dom.makeElement("div");
  game.id = "game";
  const options = {
    id: "cs-options",
    className: "pane",
    nodeType: 1,
    _overflowY: "auto",
    scrollTop: 100,
    scrollHeight: 800,
    clientHeight: 200,
    parentElement: garage,
    parentNode: garage,
    closest: () => null,
    contains: () => false,
  };
  garage.appendChild(options);
  const nav = loadMenuNav({ document: dom.document, layer: garage });
  let prevented = false;
  nav.onWheel({
    target: game,
    deltaY: 120,
    deltaMode: 0,
    preventDefault() { prevented = true; },
  });
  assert.equal(options.scrollTop, 100);
  assert.equal(prevented, false);
});

test("MenuNav leaves every arrow, keyboard and pad, to a region that routes them itself (data-nav=own)", () => {
  const { ownsArrows } = loadMenuNav();
  const region = {};
  const inside = { tagName: "BUTTON", dataset: {}, getAttribute: () => null, closest: (sel) => (sel === "[data-nav='own']" ? region : null) };
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.equal(ownsArrows(inside, key, { isTrusted: true }), true, key);
    assert.equal(ownsArrows(inside, key, { isTrusted: false }), true, key + " from the pad too");
  }
  for (const key of ["Home", "End", "PageDown", "Enter"]) assert.equal(ownsArrows(inside, key), false, key + " stays MenuNav's");
  assert.equal(ownsArrows({ ...inside, closest: () => null }, "ArrowDown"), false, "outside the region the walker moves");
});

// #16316: scroll regions MenuNav did not know. PageDown found nothing to page and threw focus to the last control.
function regionRig(name, { wrap = null, head = 0, headWidth = 300, pad = 0 } = {}) {
  const dom = makeDom({ readyState: "loading" });
  const layer = dom.byId("layer"), pane = dom.makeElement(name.startsWith("details") ? "details" : "div");
  if (name[0] === "#") pane.id = name.slice(1); else pane.className = name.split(".")[1];
  if (pane.tagName === "DETAILS") pane.setAttribute("open", "");
  const box = (top, height, left = 20, width = 300) => ({ left, top, right: left + width, bottom: top + height, width, height });
  const headBtn = dom.makeElement("button", "head-btn"); headBtn._rect = box(0, 40); layer.appendChild(headBtn);
  layer.appendChild(pane);
  Object.defineProperty(pane, "clientHeight", { value: 300 });
  pane.scrollHeight = 2000; pane.scrollTop = 0; pane.getBoundingClientRect = () => box(100, 300);
  let host = pane;
  if (wrap) { host = dom.makeElement("div"); Object.assign(host, wrap); pane.appendChild(host); }
  let tab = null;
  if (head) {   // a header that sticks to the region's top and covers what scrolls under it
    const bar = dom.makeElement("div"); bar._position = "sticky"; bar.getBoundingClientRect = () => box(100 + Math.max(0, pad - pane.scrollTop), head, 20, headWidth);
    tab = dom.makeElement("button", "tab"); tab.getBoundingClientRect = () => box(104, head - 8);
    bar.appendChild(tab); pane.insertBefore(bar, host === pane ? null : host);
  }
  const rows = Array.from({ length: 20 }, (_, i) => {
    const b = dom.makeElement("button", `row-${i}`); host.appendChild(b);
    b.getBoundingClientRect = () => box(100 + (headWidth < 300 ? 0 : head) + i * 90 - pane.scrollTop, 40);
    return b;
  });
  const foot = dom.makeElement("button", "foot-btn"); foot._rect = box(420, 40); layer.appendChild(foot);
  const nav = loadMenuNav({ document: dom.document, layer });
  const key = (k) => { const e = { key: k, preventDefault() { this.defaultPrevented = true; } }; nav.onKeyDown(e); return !!e.defaultPrevented; };
  const wheel = (target) => { let used = false; nav.onWheel({ target, deltaY: 100, deltaMode: 0, clientX: 100, clientY: 20, preventDefault() { used = true; } }); return used; };
  return { dom, layer, pane, host, rows, tab, foot, headBtn, nav, key, wheel, at: () => dom.document.activeElement.id };
}

test("#16316: the shell marks Career's body and the garage camera drawer as scroll regions", () => {
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  for (const id of ["cr-body", "cs-cam-panel"]) {
    const tag = shell.match(new RegExp(`<div\\b[^>]*\\bid="${id}"[^>]*>`))[0];
    assert.ok(/class="([^"]*)"/.exec(tag)?.[1].split(" ").includes("scroll-y"), `#${id} carries .scroll-y`);
  }
});

for (const name of ["div.scroll-y", "div.td-rail", "div.dh-split-L", "div.dh-split-R", "details.ew-tools"])
  test(`#16316: page keys page ${name} by just under a screenful and keep focus in view`, () => {
    const r = regionRig(name);
    r.rows[0].focus();
    assert.equal(r.key("PageDown"), true);
    assert.equal(r.pane.scrollTop, 270, "90 % of the region, not a jump to the last control");
    assert.equal(r.at(), "row-3", "focus is the first row wholly in view");
    r.key("End"); assert.equal(r.at(), "row-19", "End stays in the region, not the foot");
    r.pane.scrollTop = 1700;
    assert.equal(r.wheel(r.rows[19]), false, "a region at its end keeps the wheel");
    assert.equal(r.pane.scrollTop, 1700);
  });

test("#16316: a stacked Career .pane that only spills (overflow visible) does not stand in for #cr-body", () => {
  const r = regionRig("div.scroll-y", { wrap: { className: "pane", _overflowY: "visible", scrollHeight: 1804, _client: 1800 } });
  Object.defineProperty(r.host, "clientHeight", { value: 1800 });
  r.rows[0].focus(); r.key("PageDown");
  assert.equal(r.pane.scrollTop, 270); assert.equal(r.at(), "row-3");
  r.pane.scrollTop = 0;
  assert.equal(r.wheel(r.headBtn), true, "the wheel over the heading scrolls the body");
  assert.equal(r.pane.scrollTop, 100);
});

test("#16316: paired Career keeps its own panes: #cr-body has no box, so the pane with focus pages", () => {
  const r = regionRig("div.scroll-y", { wrap: { className: "pane", scrollHeight: 2000 } });
  Object.defineProperty(r.host, "clientHeight", { value: 200 });
  r.pane.scrollHeight = 300;   // display: contents in the browser
  r.host.scrollTop = 0;
  r.rows[0].focus(); r.key("PageDown");
  assert.equal(r.host.scrollTop, 180); assert.equal(r.pane.scrollTop, 0);
});

test("#16316: paging under a sticky header moves by the uncovered band and lands on a row clear of it", () => {
  const r = regionRig("div.td-rail", { head: 50 });
  r.rows[0].focus(); r.key("PageDown");
  assert.equal(r.pane.scrollTop, 225, "90 % of the 250 px the header leaves visible: a full 270 would hide a strip unseen");
  assert.equal(r.at(), "row-3", "not the sticky tab at the region's leading edge");
  r.pane.scrollTop = 65;
  r.key("PageDown");   // row-3 now sits at 130..170, under the 50 px header
  assert.equal(r.pane.scrollTop, 290);
  assert.equal(r.at(), "row-4", "a row the header covers is not in view");
  r.pane.scrollTop = 0; r.tab.focus(); r.key("PageDown");
  assert.equal(r.at(), "tab", "a focused sticky tab stays visible, so it keeps focus");
});

test("#16316: the first page counts a header that padding still holds off the region's top", () => {
  const r = regionRig("div.td-rail", { head: 50, pad: 12 });
  r.rows[0].focus(); r.key("PageDown");
  assert.ok(r.pane.scrollTop > 200 && r.pane.scrollTop <= 250, `moves no further than the band under the header, got ${r.pane.scrollTop}`);
});

test("#16316: a sticky column beside the rows covers none of them", () => {
  const r = regionRig("div.td-rail", { head: 290, headWidth: 100 });
  r.rows[0].focus(); r.key("PageDown");
  assert.equal(r.pane.scrollTop, 270);
  assert.notEqual(r.at(), "row-0", "focus still travels with the page");
});

test("#16316: the wheel over the Track Designer's map zooms the map and leaves the rail alone", () => {
  const r = regionRig("div.td-rail");
  const stage = r.dom.makeElement("div"), canvas = r.dom.makeElement("canvas");
  stage.className = "td-stage"; stage.appendChild(canvas); r.layer.appendChild(stage);
  stage._overflowY = canvas._overflowY = "visible";
  assert.equal(r.wheel(canvas), false, "js/editor/canvas.js owns this wheel");
  assert.equal(r.pane.scrollTop, 0);
});
