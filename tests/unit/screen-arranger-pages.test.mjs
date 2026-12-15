/* screen-arranger-pages.test.mjs — #9337: the phone-side pages (overlay.html, controller.html)
 * load screen-arranger.js, whose restoreFocus falls back to `Dom.FOCUSABLE` when the invoker
 * cannot take focus back. Each page's own companion-tail script list, evaluated in order in a
 * VM, must define every global that fallback reads, so a detached invoker never throws
 * `ReferenceError: Dom is not defined`.
 *
 * Run: node --test tests/unit/screen-arranger-pages.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const stripV = (u) => u.replace(/\?v=[A-Za-z0-9._-]+$/, "");
// `const X = (…)()` is script-scope in a VM: re-declare as var so the sandbox object sees it.
const asVar = (s) => s.replace(/^const\b/gm, "var");

function pageScripts(page) {
  return [...read(page).matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => stripV(m[1]));
}

// restoreFocus is internal to the ScreenArranger IIFE: lift its source verbatim, the same
// slice tests/unit/focusable-selector-pin.test.mjs reads.
function restoreFocusSource() {
  const t = read("js/ui/screen-arranger.js"), fn = t.slice(t.indexOf("function restoreFocus("));
  return fn.slice(0, fn.indexOf("\n  }\n") + 4);
}

// The page's own scripts from the first storage owner through screen-arranger.js, in page order.
function arrangerTail(page) {
  const tags = pageScripts(page);
  const from = tags.indexOf("js/career/save-migrate.js"), to = tags.indexOf("js/ui/screen-arranger.js");
  assert.ok(from >= 0 && to > from, page + " loads save-migrate.js before screen-arranger.js");
  return tags.slice(from, to + 1);
}

function openArranger() {
  const dom = makeDom();
  const root = dom.byId("career");
  const region = root.appendChild(dom.makeElement("div", "calendar"));
  const rect = { left: 10, top: 10, right: 210, bottom: 110, width: 200, height: 100 };
  root.matches = () => false;
  region.getClientRects = () => [rect];
  region.getBoundingClientRect = () => rect;
  const invoker = root.appendChild(dom.makeElement("button"));
  invoker.getClientRects = () => [rect];
  const events = dom.makeElement("div");
  const stored = { landscape: { calendar: { x: 0, y: 0 } }, portrait: {} };
  const frames = new Map();
  let dialogClosed = false, nextFrame = 0, applied, capture = null;
  const win = {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    ScreenRegions: { career: { root: "#career", label: "Career", regions: { calendar: { selector: "#calendar", label: "Calendar" } } } },
    ScreenPlacement: {
      fieldValue: (_prop, value) => value,
      orientation: () => "landscape",
      read: (_id, dir) => stored[dir],
      save: (_id, dir, map) => { stored[dir] = JSON.parse(JSON.stringify(map)); },
      resetLegacy: () => true,
      apply: (_id, draft) => { applied = JSON.parse(JSON.stringify(draft)); },
    },
  };
  win.window = win;
  dom.document.createElement = (tag) => {
    const el = dom.makeElement(tag);
    if (tag === "dialog") {
      Object.assign(el, {
        showModal() { el.open = true; },
        close() { el.open = false; dialogClosed = true; },
        setPointerCapture(id) { capture = id; },
        hasPointerCapture(id) { return capture === id; },
        releasePointerCapture(id) { if (capture === id) capture = null; },
      });
    }
    return el;
  };
  const ctx = vm.createContext({
    window: win, document: dom.document, Math, console, Object, Array, JSON,
    innerWidth: 1000, innerHeight: 500,
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
    LiveRegion: { say() {} },
  });
  vm.runInContext(asVar(read("js/ui/dom.js")), ctx, { filename: absSrc("js/ui/dom.js") });
  vm.runInContext(read("js/ui/screen-arranger.js"), ctx, { filename: absSrc("js/ui/screen-arranger.js") });
  assert.equal(win.ScreenArranger.open("career", invoker), true);
  const dialog = dom.document.querySelector("#screen-arranger");
  const btn = (text) => dialog.querySelectorAll("button").find((el) => el.textContent === text);
  function tick() {
    const pending = [...frames.values()];
    frames.clear();
    for (const fn of pending) fn();
  }
  function keydown(key, options = {}) {
    dom.dispatch(events, { type: "keydown", key, stopImmediatePropagation() {}, ...options });
  }
  function pointer(type, pointerId, clientX) {
    dom.dispatch(dialog, { type, pointerId, clientX, clientY: 30, button: 0, isPrimary: true });
  }
  return { btn, dialog, tick, keydown, pointer, draft: () => applied, isClosed: () => dialogClosed };
}

test("a repeated Escape after leaving Preview does not cancel the arranger", () => {
  const { btn, dialog, keydown, isClosed } = openArranger();
  btn("Preview").click();
  keydown("Escape");
  assert.ok(!/Preview/.test(dialog.textContent || ""), "first Escape leaves preview only");
  keydown("Escape", { repeat: true });
  assert.equal(isClosed(), false, "held Escape must not cancel the editor");
  keydown("Escape", { isComposing: true });
  assert.equal(isClosed(), false, "composing Escape must not cancel the editor");
});

test("Undo during a drag restores the pre-drag draft and leaves earlier history intact", () => {
  const { dialog, tick, keydown, pointer, draft } = openArranger();
  keydown("ArrowRight", { altKey: true, shiftKey: true });
  const before = draft();
  assert.ok(before.calendar.x > 0, "an earlier edit fills the undo history");
  pointer("pointerdown", 1, 30);
  pointer("pointermove", 1, 60);
  tick();
  assert.ok(draft().calendar.x > before.calendar.x, "the first move updates the draft");
  keydown("z", { ctrlKey: true });
  assert.deepEqual(draft(), before, "Undo rolls back only the active drag");
  assert.equal(dialog.hasPointerCapture(1), false);
  pointer("pointermove", 1, 90);
  pointer("pointerup", 1, 90);
  tick();
  assert.deepEqual(draft(), before, "stale pointer events cannot revive the drag");
  keydown("z", { metaKey: true });
  assert.equal(draft().calendar.x, 0, "another Undo still sees the earlier edit");
});

test("stale capture loss does not cancel the arranger's current drag", () => {
  const { tick, pointer, draft } = openArranger();
  pointer("pointerdown", 1, 30);
  pointer("pointermove", 1, 50);
  pointer("pointerup", 1, 50);
  const before = draft();
  pointer("pointerdown", 2, 30);
  pointer("pointermove", 2, 60);
  tick();
  const moved = draft();
  assert.ok(moved.calendar.x > before.calendar.x);
  pointer("lostpointercapture", 1, 50);
  pointer("lostpointercapture", 2, 60);
  assert.deepEqual(draft(), moved, "old loss events are ignored while the new pointer owns capture");
  pointer("pointercancel", 2, 60);
  assert.deepEqual(draft(), before, "cancelling the captured pointer still rolls back the drag");
});

for (const page of ["overlay.html", "controller.html"]) {
  test(`${page}: restoreFocus with a detached invoker falls back to Dom.FOCUSABLE without throwing`, () => {
    const dom = makeDom();
    const ctx = {
      console, Math, Object, Array, Number, String, JSON, Map, Set, WeakMap, Date, Promise, Error,
      parseFloat, parseInt, isFinite, URLSearchParams, URL, queueMicrotask,
      document: dom.document, location: { search: "", hash: "", href: "http://127.0.0.1/" + page, pathname: "/" + page },
      navigator: { userAgent: "node" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      innerWidth: 852, innerHeight: 393,
      MutationObserver: class { observe() {} disconnect() {} },
    };
    ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
    vm.createContext(ctx);
    for (const f of arrangerTail(page)) vm.runInContext(asVar(read(f)), ctx, { filename: absSrc(f) });
    assert.ok(ctx.ScreenArranger, page + ": screen-arranger.js evaluated");

    const restoreFocus = vm.runInContext("(" + restoreFocusSource() + ")", ctx, { filename: absSrc("js/ui/screen-arranger.js") });
    let focused = null, asked = null;
    const fallback = {
      isConnected: true, disabled: false, getClientRects: () => [{}], closest: () => null,
      focus() { focused = this; },
    };
    const root = { querySelectorAll(sel) { asked = sel; return [fallback]; } };
    const detached = { isConnected: false, focus() { focused = this; } };
    assert.doesNotThrow(() => restoreFocus(root, detached), page + ": Dom must be loaded before screen-arranger.js");
    assert.equal(asked, ctx.Dom.FOCUSABLE, "the fallback walks the one shared selector");
    assert.equal(focused, fallback, "focus lands on the first focusable control in the root");
  });
}
