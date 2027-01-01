/* title-layout — APPEARANCE › TITLE SCREEN › TITLE LAYOUT: move and size the title screen's
 * buttons, title and car drawing, plus button width / layout / side — one
 * layout per screen shape, and the drag-to-place editor on the title screen.
 * Runs the REAL module (and SettingRow) in node:vm over the mini DOM, and holds
 * index.html's first-paint copy of the arithmetic equal to the module's.
 *
 * Run: node --test tests/unit/title-layout.test.mjs */
import { readCssSource } from "../helpers/css-source.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";
import { ROOT, read } from "../helpers/root.mjs";




const SHELL = read("index.html");
const CSS = read("css/responsive.css");
const plain = (o) => JSON.parse(JSON.stringify(o));

function boot(stored = {}, { shape = "wide", editor = false, fx = null, raf = false, viewport = {}, exposeEditor = false, log = null } = {}) {
  const dom = makeDom();
  const panel = dom.byId("pm-panel-appearance");
  // The shell's TITLE SCREEN fold: summary + body, REPLAY INTRO last in the body.
  const titleFold = dom.byId("pm-titlescreen");
  const titleBody = dom.byId("pm-titlescreen-body");
  titleFold.appendChild(dom.byId("pm-titlescreen-sum"));
  titleFold.appendChild(titleBody);
  panel.appendChild(titleFold);
  const replay = dom.byId("pm-replay-intro");
  titleBody.appendChild(replay);
  dom.body.setAttribute("data-shape", shape);
  // The title screen and the editor's shell layer, as index.html ships them.
  if (editor) {
    dom.byId("pmsettings").appendChild(panel);
    const overlay = dom.byId("overlay");
    for (const id of ["title-car", "menu-brand", "menu-buttons"]) overlay.appendChild(dom.byId(id));
    dom.byId("menu-buttons").appendChild(dom.byId("mb-race"));
    dom.byId("tl-editor").hidden = true;
    dom.byId("tl-editor").appendChild(dom.makeElement("button", "tl-done"));
  }
  // The settings page and the title screen, so ScreenLooks' PEEK (which only
  // runs while SETTINGS is open, and only for a title screen that is up) has both.
  dom.byId("pmsettings"); dom.byId("overlay");
  // mini-dom's getElementById creates on a miss; the module's mount-once
  // guard needs a real miss, so only ids that exist are found.
  const get = dom.document.getElementById;
  dom.document.getElementById = (id) => (dom.has(id) ? get(id) : null);
  const data = Object.assign({}, stored);
  const writes = [];   // every store.set: a synchronous localStorage write + subscriber notify on a phone
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { writes.push(k); if (v === null) delete data[k]; else data[k] = v; } };
  const timers = [], frames = [], winOn = {};
  const observers = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
  }
  const sb = {
    document: dom.document, GameStore: { store }, Log: { info() {}, warn(...a) { if (log) log.push(a.join(" ")); } }, MutationObserver,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    innerWidth: 1000, innerHeight: 500, addEventListener: (n, fn) => (winOn[n] ||= []).push(fn),
  };
  Object.assign(sb, viewport);
  if (fx) sb.TitleFx = fx;   // js/ui/title-fx.js's three title looks (loads first in the shell)
  if (raf) { sb.requestAnimationFrame = (fn) => frames.push(fn); sb.cancelAnimationFrame = (n) => { frames[n - 1] = null; }; }
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadUiShape(ctx);
  loadUiScale(ctx);   // HudEnv (#7924): title-layout reads UiScale
  for (const f of ["js/ui/dom.js", "js/ui/setting-row.js", "js/ui/title-layout.js", "js/ui/screen-looks.js"]) {
    let src = read(f).replace(/^const\b/gm, "var");
    if (exposeEditor && f === "js/ui/title-layout.js") src = src.replace("return Object.freeze({", "window.__tlEd = ed; window.__tlNudge = nudge; return Object.freeze({");
    vm.runInContext(src, ctx, { filename: absSrc(f) });
  }
  const M = vm.runInContext("TitleLayout", ctx);
  /** Flip body[data-shape] the way sheet-shape.js does, and run the observer. */
  const rotate = (to) => {
    dom.body.setAttribute("data-shape", to);
    for (const o of observers) if (o.target === dom.body && o.opts.attributeFilter.includes("data-shape")) o.fn();
  };
  const mutated = (el) => { for (const o of observers) if (o.target === el) o.fn(); };
  /** Run the queued animation frames (raf: true boots only). */
  const tick = () => { const todo = frames.splice(0); for (const fn of todo) if (fn) fn(); };
  const pagehide = () => { for (const fn of winOn.pagehide || []) fn(); };
  return { dom, M, ctx, data, writes, pagehide, panel, titleBody, html: dom.documentElement, timers, rotate, mutated, tick };
}

test("normalize clamps every field and reads junk as shipped", () => {
  const { M } = boot();
  const d = plain(M.normalize(null));
  assert.deepEqual(d, { btns: { x: 0, y: 0, size: 100, width: 0 }, title: { x: 0, y: 0, size: 100 }, art: { x: 0, y: 0, size: 100 }, layout: "grid", side: "auto" });
  const n = plain(M.normalize({ btns: { x: 90, y: -90, size: 999, width: 5 }, title: { size: "big" }, art: { x: 12.6 }, layout: "diagonal", side: "left" }));
  assert.deepEqual(n.btns, { x: 50, y: -50, size: 200, width: 20 }, "clamped; a width under 20% of the screen is 20");
  assert.equal(n.title.size, 100, "junk is the shipped value");
  assert.equal(n.art.x, 13, "whole percents");
  assert.equal(n.layout, "grid"); assert.equal(n.side, "auto");
  assert.equal(M.isDefault(null), true); assert.equal(M.isDefault({ btns: { width: -4 } }), true, "a negative width is AUTO");
  assert.equal(M.isDefault({ side: "swap" }), false);
});

test("untouched, the page carries nothing; custom lands as --tl-* tokens and html attributes", () => {
  const { M, html, data } = boot();
  assert.equal(html.dataset.titleLayout, undefined);
  assert.deepEqual(plain(html.style._decls), {});
  M.set({ btns: { x: -10, y: 5, size: 120, width: 40 }, art: { size: 150 }, layout: "stack", side: "swap" });
  assert.equal(html.dataset.titleLayout, "on");
  assert.equal(html.dataset.titleSide, "swap");
  assert.equal(html.dataset.titleBtns, "stack");
  assert.equal(html.dataset.titleBtnw, "on");
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "-10vw");
  assert.equal(html.style.getPropertyValue("--tl-btns-y"), "5vh");
  assert.equal(html.style.getPropertyValue("--tl-btns-size"), "1.2");
  assert.equal(html.style.getPropertyValue("--tl-btns-w"), "40");
  assert.equal(html.style.getPropertyValue("--tl-art-size"), "1.5");
  assert.ok(data.titleLayout, "stored");
  M.reset();
  assert.equal(data.titleLayout, undefined, "shipped stores null");
  assert.equal(html.dataset.titleLayout, undefined);
  assert.equal(html.dataset.titleSide, undefined);
  assert.deepEqual(plain(html.style._decls), {}, "every token taken back off");
});

test("a stored layout applies at eval", () => {
  const { html } = boot({ titleLayout: { title: { y: -20 }, layout: "row" } });
  assert.equal(html.dataset.titleLayout, "on");
  assert.equal(html.dataset.titleBtns, "row");
  assert.equal(html.style.getPropertyValue("--tl-title-y"), "-20vh");
});

test("index.html's first-paint copy writes exactly what the module writes", () => {
  const m = SHELL.match(/\/\/ Title layout: apex26\.titleLayout[\s\S]*?\n    try \{\n([\s\S]*?)\n    \} catch \(e\) \{ \/\* TitleLayout answers at eval \*\/ \}/);
  assert.ok(m, "the inline boot carries the title layout block");
  const A = { btns: { x: -10, y: 5, size: 120, width: 40 }, title: { x: 3, y: -4, size: 80 }, art: { x: 0, y: 12, size: 150 }, layout: "stack", side: "swap" };
  const B = { btns: { x: 0, y: 0, size: 100, width: 0 }, title: { x: 0, y: 0, size: 100 }, art: { x: 20, y: 0, size: 100 }, layout: "row", side: "auto" };
  // v1 (one layout, both shapes), a v2 pair, and a v2 with only the portrait shape custom.
  const cases = [null, A, B, { v: 2, wide: A, tall: B }, { v: 2, tall: A }];
  const phone = { innerWidth: 852, innerHeight: 393, matchMedia: q => ({ matches: q === "(pointer: coarse)" }) };
  for (const stored of cases) for (const shape of ["wide", "tall"]) for (const viewport of [{}, phone]) {
    const { M, html } = boot({ titleLayout: stored }, { shape, viewport });
    const de = { style: { _d: {}, setProperty(k, v) { this._d[k] = v; } }, dataset: {} };
    const sb = { localStorage: { getItem: (k) => (k === "apex26.titleLayout" ? JSON.stringify(stored) : null) }, document: { documentElement: de }, JSON,
      b: { getAttribute: (k) => (k === "data-shape" ? shape : null) } };
    vm.runInContext(m[1], vm.createContext({ ...sb, ...viewport }), { filename: absSrc("index.html") });
    const why = `${JSON.stringify(stored).slice(0, 40)}… on ${shape}`;
    const titleTokens = Object.fromEntries(Object.entries(html.style._decls).filter(([key]) => key.startsWith("--tl-")));
    assert.deepEqual(de.style._d, titleTokens, "same tokens: " + why);
    const titleAttrs = Object.fromEntries(Object.entries(html.dataset).filter(([key]) => key.startsWith("title")));
    assert.deepEqual(de.dataset, titleAttrs, "same attributes: " + why);
    const want = M.isDefault(M.current()) ? {} : plain(M.vars(M.current()));
    assert.deepEqual(de.style._d, want, "and both are TitleLayout.vars of the shape's layout: " + why);
  }
  assert.ok(SHELL.indexOf("// Title layout: apex26.titleLayout") > SHELL.indexOf('b.setAttribute("data-shape"'), "it runs after data-shape is known");
});

test("factory phone title layouts follow rotation and reset while tablets retain the base layout", () => {
  const viewport = { innerWidth: 852, innerHeight: 393, matchMedia: q => ({ matches: q === "(pointer: coarse)" }) };
  const { M, rotate, html, data } = boot({}, { viewport });
  const profile = JSON.parse(read("tests/data/phone-appearance-2026-11-20.json")).settings.appearance.titleLayout;
  const wide = profile.wide;
  assert.deepEqual(plain(M.current()), wide);
  rotate("tall");
  assert.equal(html.style.getPropertyValue("--tl-btns-size"), "1.05");
  assert.equal(html.dataset.titleBtnw, undefined);
  M.set({ btns: { size: 155 } });
  rotate("wide");
  assert.deepEqual(plain(M.current()), wide);
  assert.equal(M.current("tall").btns.size, 155);
  M.resetShape("tall");
  assert.deepEqual(plain(M.current("tall")), profile.tall);
  assert.equal(data.titleLayout, undefined);
  const tablet = boot({}, { viewport: { ...viewport, innerWidth: 1024, innerHeight: 768 } });
  assert.deepEqual(plain(tablet.M.current()), plain(tablet.M.DEFAULT));
});

test("v1 → v2: a one-layout store is BOTH shapes, and the next write keeps the untouched shape", () => {
  const v1 = { btns: { x: 12 }, layout: "stack" };
  const { M, data, html } = boot({ titleLayout: v1 });
  assert.deepEqual(plain(M.all().wide), plain(M.normalize(v1)));
  assert.deepEqual(plain(M.all().tall), plain(M.normalize(v1)), "the portrait shape inherits it");
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "12vw");
  const l = M.current(); l.btns.x = -30;
  M.set(l);
  assert.equal(data.titleLayout.v, 2, "written back as v2");
  assert.equal(data.titleLayout.wide.btns.x, -30, "the shape the screen is in changed");
  assert.deepEqual(plain(data.titleLayout.tall), plain(M.normalize(v1)), "the other kept the v1 layout");
  M.resetShape("tall");
  assert.equal(data.titleLayout.tall, undefined, "a shipped shape is not stored");
  M.resetShape("wide");
  assert.equal(data.titleLayout, undefined, "both shipped stores null");
  assert.equal(M.isDefault(M.all().tall), true);
  assert.equal(boot({ titleLayout: { v: 2 } }).html.dataset.titleLayout, undefined, "an empty v2 is shipped");
  assert.equal(boot({ titleLayout: { v: 2, tall: "junk" } }).M.isDefault(M.current("tall")), true, "junk shape reads as shipped");
});

test("per shape: each shape applies its own layout, and a rotation re-applies", () => {
  const { M, html, rotate, dom } = boot({ titleLayout: { v: 2, wide: { btns: { x: 10 } }, tall: { btns: { y: -20 }, side: "swap" } } }, { shape: "tall" });
  assert.equal(M.shape(), "tall");
  assert.equal(html.style.getPropertyValue("--tl-btns-y"), "-20vh", "portrait's layout at eval");
  assert.equal(html.dataset.titleSide, "swap");
  assert.equal(dom.byId("pm-tl-shape").textContent, "EDITING: PORTRAIT");
  assert.equal(dom.byId("pm-tl-copy").textContent, "COPY TO LANDSCAPE");
  assert.equal(dom.byId("pm-tl-btns-y").value, "-20", "the sliders show portrait's numbers");
  rotate("wide");
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "10vw", "landscape's layout after the rotation");
  assert.equal(html.style.getPropertyValue("--tl-btns-y"), "0vh");
  assert.equal(html.dataset.titleSide, undefined, "portrait's SWAPPED went with it");
  assert.equal(dom.byId("pm-tl-shape").textContent, "EDITING: LANDSCAPE", "the fold follows the rotation");
  assert.equal(dom.byId("pm-tl-copy").textContent, "COPY TO PORTRAIT");
  assert.equal(dom.byId("pm-tl-btns-x").value, "10");
  M.set({ title: { size: 150 } }, "tall");
  assert.equal(html.style.getPropertyValue("--tl-title-size"), "1", "writing the OTHER shape leaves the page alone");
  rotate("tall");
  assert.equal(html.style.getPropertyValue("--tl-title-size"), "1.5");
});

test("COPY TO the other shape, RESET THIS SHAPE, RESET ALL, and the summary counts both shapes", () => {
  const { dom, data } = boot({}, { shape: "wide" });
  const sum = dom.byId("pm-titlelayout-sum");
  const x = dom.byId("pm-tl-btns-x");
  x.value = "15"; dom.dispatch(x, { type: "input" });
  dom.byId("pm-tl-copy").click();
  assert.deepEqual(plain(data.titleLayout.tall), plain(data.titleLayout.wide), "COPY TO PORTRAIT");
  dom.byId("pm-tl-reset-shape").click();
  assert.equal(data.titleLayout.wide, undefined, "RESET THIS SHAPE: landscape shipped");
  assert.equal(data.titleLayout.tall.btns.x, 15, "portrait kept");
  assert.equal(x.value, "0", "the sliders repaint");
  assert.equal(sum.textContent, "TITLE LAYOUT · CUSTOM", "either shape custom is CUSTOM");
  assert.equal(dom.byId("pm-tl-reset").textContent, "RESET ALL");
  dom.byId("pm-tl-reset").click();
  assert.equal(data.titleLayout, undefined, "RESET ALL");
  assert.equal(sum.textContent, "TITLE LAYOUT · SHIPPED");
});

/* ── EDIT ON TITLE SCREEN ─────────────────────────────────────────────────── */
function editing(stored = {}, opts = {}) {
  const h = boot(stored, Object.assign({ editor: true }, opts));
  const { dom } = h;
  dom.byId("menu-buttons")._rect = { left: 400, top: 300, right: 600, bottom: 500, width: 200, height: 200 };
  dom.byId("title-car")._rect = { left: 0, top: 100, right: 1000, bottom: 500, width: 1000, height: 400 };
  dom.byId("overlay")._rect = { left: 0, top: 0, right: 1000, bottom: 500, width: 1000, height: 500 };
  dom.byId("pm-tl-edit").click();
  return h;
}
const ptr = (dom, el, type, x, y, id = 1) => { const ev = { type, clientX: x, clientY: y, pointerId: id, bubbles: true }; dom.dispatch(el, ev); return ev; };
const key = (dom, k, extra = {}) => { const ev = Object.assign({ type: "keydown", key: k, bubbles: true }, extra); dom.dispatch(dom.body, ev); return ev; };

test("editor: the fold's button trades the settings page for the title screen and a docked bar", () => {
  const { dom, M, html } = editing();
  assert.equal(M.editing, true);
  assert.equal(dom.byId("pmsettings").hidden, true, "the settings page steps aside");
  assert.equal(dom.byId("pm-panel-appearance").hidden, true);
  assert.equal(html.hasAttribute("data-tl-edit"), true);
  const bar = dom.byId("tl-editor");
  assert.equal(bar.hidden, false);
  const panel = dom.byId("tl-adjustments"), toggle = dom.byId("tl-adjust");
  assert.deepEqual(bar.children.filter(c => !c.hidden && c.tagName === "BUTTON").map(c => c.id),
    ["tl-piece", "tl-adjust", "tl-cancel", "tl-done"]);
  assert.equal(panel.hidden, true);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  toggle.click();
  assert.equal(panel.hidden, false);
  assert.equal(toggle.getAttribute("aria-controls"), panel.id);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(panel.contains(dom.byId("tl-width-up")), true);
  assert.equal(dom.byId("tl-piece").textContent, "BUTTONS");
  assert.equal(dom.byId("tl-values").textContent, "LANDSCAPE · 100% · AUTO WIDTH");
  dom.byId("tl-dock").click(); assert.equal(bar.hasAttribute("data-top"), true);
  dom.byId("tl-dock").click(); assert.equal(bar.hasAttribute("data-top"), false);
  toggle.click(); assert.equal(panel.hidden, true);
  assert.equal(dom.byId("menu-buttons").hasAttribute("data-tl-sel"), true, "the buttons start selected");
  const art = dom.byId("tl-art");
  assert.equal(art.parentNode, dom.byId("overlay"), "the drawing's proxy lives in #overlay, under the doors");
  assert.equal(art.hidden, false);
  assert.deepEqual([art.style.getPropertyValue("left"), art.style.getPropertyValue("top"), art.style.getPropertyValue("width"), art.style.getPropertyValue("height")],
    ["0px", "100px", "1000px", "400px"], "laid over the drawing's box");
  const hd = dom.byId("tl-handle");
  assert.equal(hd.hidden, false);
  assert.deepEqual([hd.style.getPropertyValue("left"), hd.style.getPropertyValue("top")], ["600px", "500px"], "the handle on the selected piece's corner");
  assert.equal(M.enter(), false, "entered once");
});

test("editor: a pointer drag moves a piece in screen percent, the corner handle sizes it, and door clicks are swallowed", () => {
  const { dom, M, data, html } = editing();
  const btns = dom.byId("menu-buttons");
  const d = ptr(dom, btns, "pointerdown", 500, 400);
  assert.equal(d.defaultPrevented, true, "no focus, no text selection");
  ptr(dom, btns, "pointermove", 600, 350);
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "10vw", "100 px of 1000 is 10vw, painted live");
  assert.equal(html.style.getPropertyValue("--tl-btns-y"), "-10vh", "-50 px of 500 is -10vh");
  assert.equal(data.titleLayout, undefined, "stored only when the finger lifts");
  ptr(dom, btns, "pointermove", 650, 400, 2);
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "10vw", "another pointer does not steer it");
  ptr(dom, btns, "pointerup", 600, 350);
  assert.equal(M.current().btns.x, 10);
  assert.equal(M.current().btns.y, -10);
  ptr(dom, btns, "pointermove", 900, 350);
  assert.equal(M.current().btns.x, 10, "released");
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "10vw");
  // The corner handle: twice as far from the centre is twice the size.
  ptr(dom, dom.byId("tl-handle"), "pointerdown", 600, 500);
  ptr(dom, dom.byId("tl-handle"), "pointermove", 700, 600);
  ptr(dom, dom.byId("tl-handle"), "pointerup", 700, 600);
  assert.equal(M.current().btns.size, 200);
  // The drawing, through its proxy; dragging selects it.
  const art = dom.byId("tl-art");
  ptr(dom, art, "pointerdown", 100, 400);
  assert.equal(art.hasAttribute("data-tl-sel"), true);
  assert.equal(btns.hasAttribute("data-tl-sel"), false);
  ptr(dom, art, "pointermove", 100 - 2000, 400);
  ptr(dom, art, "pointerup", 0, 0);
  assert.equal(M.current().art.x, -50, "clamped");
  assert.equal(dom.byId("tl-width-up").disabled, true, "WIDTH is the buttons' alone");
  const click = { type: "click", bubbles: true };
  dom.dispatch(dom.byId("mb-race"), click);
  assert.ok(click.defaultPrevented && click.propagationStopped, "a door's click is swallowed while editing");
});

test("editor: a drag paints once per frame and writes the store once, at Apply (#4933)", () => {
  const { dom, M, writes, html, tick } = editing({}, { raf: true });
  const btns = dom.byId("menu-buttons");
  writes.length = 0;
  ptr(dom, btns, "pointerdown", 500, 400);
  for (let i = 1; i <= 20; i++) {
    ptr(dom, btns, "pointermove", 500 + i * 5, 400);
    if (i % 2 === 0) { tick(); assert.equal(html.style.getPropertyValue("--tl-btns-x"), i / 2 + "vw", "frame " + i / 2 + " paints the latest pointer"); }
  }
  assert.deepEqual(writes, [], "no store write while the finger is down");
  ptr(dom, btns, "pointermove", 610, 400);
  ptr(dom, btns, "pointerup", 610, 400);
  assert.deepEqual(writes, [], "release ends the gesture without accepting the session");
  assert.equal(M.current().btns.x, 11, "the unpainted last move is not lost");
  dom.byId("tl-done").click();
  tick();
  assert.deepEqual(writes, ["titleLayout"], "a cancelled frame writes nothing later");
  // A slider: every input paints, the release (`change`) stores once.
  const { dom: d2, writes: w2, html: h2 } = boot();
  const y = d2.byId("pm-tl-btns-y");
  for (const v of ["1", "2", "3", "4"]) { y.value = v; d2.dispatch(y, { type: "input" }); }
  assert.equal(h2.style.getPropertyValue("--tl-btns-y"), "4vh");
  assert.deepEqual(w2, [], "no write per input event");
  d2.dispatch(y, { type: "change" });
  assert.deepEqual(w2, ["titleLayout"]);
});

test("leaving the page mid-gesture stores what is on screen", () => {
  const { dom, data, pagehide } = boot();
  const x = dom.byId("pm-tl-btns-x");
  x.value = "-12"; dom.dispatch(x, { type: "input" });   // a reload before the thumb's release
  assert.equal(data.titleLayout, undefined);
  pagehide();
  assert.equal(data.titleLayout.wide.btns.x, -12);
});

test("a live draft never masks a store write made by someone else (Undo, a profile)", () => {
  const { M, data } = boot();
  M.set({ btns: { x: 12 } }, undefined, true);
  assert.equal(M.current().btns.x, 12, "the draft paints and reads back");
  data.titleLayout = { v: 2, wide: { btns: { x: -7 } } };   // AppearanceStudio's undo writes the store
  assert.equal(M.current().btns.x, -7, "the newer store value wins");
  assert.equal(M.commit(), false, "and the stale draft is dropped, not saved over it");
  assert.equal(M.current().btns.x, -7);
});

test("editor: keys nudge, size and cycle the pieces; the bar's steps and RESET PIECE", () => {
  const { dom, M, data } = editing({}, { shape: "tall" });
  const right = key(dom, "ArrowRight");
  assert.equal(right.defaultPrevented, true, "the key is the editor's");
  key(dom, "ArrowDown"); key(dom, "ArrowDown");
  assert.deepEqual([M.current().btns.x, M.current().btns.y], [1, 2], "arrows move 1% (the portrait shape)");
  assert.equal(data.titleLayout, undefined, "edits stay in the draft");
  key(dom, "+"); key(dom, "=");
  assert.equal(M.current().btns.size, 110);
  key(dom, "-");
  assert.equal(M.current().btns.size, 105);
  key(dom, "]");
  assert.equal(dom.byId("menu-brand").hasAttribute("data-tl-sel"), true, "]: the title");
  key(dom, "["); key(dom, "[");
  assert.equal(dom.byId("tl-art").hasAttribute("data-tl-sel"), true, "[ back round to the drawing");
  assert.equal(key(dom, "Tab").defaultPrevented, undefined, "Tab is left to the browser: the bar stays reachable");
  key(dom, "ArrowLeft");
  assert.equal(M.current().art.x, -1);
  assert.equal(key(dom, "Escape").defaultPrevented, undefined, "Escape is left to data-esc-close (Cancel)");
  key(dom, "]");
  dom.byId("tl-adjust").click();
  dom.byId("tl-size-up").click();
  assert.equal(M.current().btns.size, 110);
  dom.byId("tl-width-up").click();
  assert.equal(M.current().btns.width, 25, "from AUTO, the width the buttons have now (200 px of 1000) plus a step");
  dom.byId("tl-width-dn").click(); dom.byId("tl-width-dn").click();
  assert.equal(M.current().btns.width, 0, "under 20% is AUTO again");
  dom.byId("tl-reset-piece").click();
  assert.deepEqual(plain(M.current().btns), { x: 0, y: 0, size: 100, width: 0 }, "RESET PIECE");
  assert.equal(M.current().art.x, -1, "and only that piece");
});

test("title entry restores its opener and discards canceled drafts", () => {
  const { dom, M, timers, data } = boot({}, { editor: true });
  dom.byId("pmsettings").hidden = true;
  const opener = dom.byId("mb-race");
  M.enter(opener);
  dom.byId("tl-adjust").click();
  dom.byId("tl-right").click();
  assert.equal(M.current().btns.x, 1);
  dom.byId("tl-undo").click();
  assert.equal(M.current().btns.x, 0);
  dom.byId("tl-step").click();
  dom.byId("tl-down").click();
  assert.equal(M.current().btns.y, 5);
  dom.byId("tl-cancel").click();
  assert.equal(data.titleLayout, undefined);
  assert.equal(M.current().btns.y, 0);
  assert.equal(dom.byId("pmsettings").hidden, true);
  timers.at(-1).fn();
  assert.equal(dom.document.activeElement, opener);
});

test("phone sliders expose every width step, Auto and the current orientation's reset values", () => {
  let repaint;
  const short = { matches: true, addEventListener: (_, fn) => { repaint = fn; } };
  const viewport = { innerWidth: 852, innerHeight: 393, matchMedia: q => q === "(pointer: coarse)" ? { matches: true } : short };
  const { dom, M, rotate } = boot({}, { viewport });
  const width = dom.byId("pm-tl-btns-width"), size = dom.byId("pm-tl-btns-size");
  assert.deepEqual([size.value, width.value], ["106", "25"]);
  for (const part of ["btns", "title", "art"]) {
    assert.equal(dom.byId("pm-tl-" + part + "-size-v").textContent, "100%");
    assert.equal(dom.byId("pm-tl-" + part + "-size").getAttribute("aria-valuetext"), "100%");
  }
  const art = dom.byId("pm-tl-art-size");
  art.value = "85"; dom.dispatch(art, { type: "input" }); dom.dispatch(art, { type: "change" });
  assert.equal(M.current().art.size, 85);
  assert.equal(art.getAttribute("aria-valuetext"), "98.84%");
  assert.equal(width.getAttribute("aria-describedby"), "pm-tl-width-help");
  assert.match(dom.byId("pm-tl-width-help").textContent, /54% to 80%/);
  assert.equal(dom.byId("pm-tl-btns-width-v").textContent, "25");
  width.focus();
  for (const requested of [24, 23, 22, 21, 20, 19, 20, 100]) {
    width.value = String(requested);
    dom.dispatch(width, { type: "input" });
    dom.dispatch(width, { type: "change" });
    const value = requested === 19 ? 0 : requested;
    assert.equal(M.current().btns.width, value);
    assert.equal(width.value, String(requested));
    assert.equal(width.getAttribute("aria-valuetext"), value ? value + " on the column split scale" : "Auto, use automatic width");
  }
  dom.byId("pm-tl-reset-shape").click();
  assert.equal(width.value, "25", "a reset also repaints the focused range");
  rotate("tall");
  assert.deepEqual([size.value, width.value, width.getAttribute("aria-valuetext")], ["105", width.min, "Auto, use automatic width"]);
  assert.equal(size.getAttribute("aria-valuetext"), "100%");
  rotate("wide");
  assert.equal(width.value, "25");
  short.matches = false;
  repaint();
  assert.equal(dom.byId("pm-tl-btns-width-v").textContent, "25%");
  assert.equal(width.getAttribute("aria-valuetext"), "25 percent of screen width requested");
});

test("editor width nudges reach the minimum before Auto from an off-step percentage", () => {
  const { dom, M } = editing({ titleLayout: { v: 2, wide: { btns: { width: 22 } } } });
  dom.byId("tl-width-dn").click();
  assert.equal(M.current().btns.width, 20);
  dom.byId("tl-width-dn").click();
  assert.equal(M.current().btns.width, 0);
});

test("nudge at the x limit leaves ed.history unchanged", () => {
  const { M, ctx } = boot({}, { editor: true, shape: "tall", exposeEditor: true });
  assert.equal(M.enter(), true);
  M.set({ btns: { x: M.LIM.x[0] } });
  assert.equal(M.current().btns.x, M.LIM.x[0]);
  const ed = ctx.window.__tlEd, nudge = ctx.window.__tlNudge;
  const before = ed.history;
  for (let i = 0; i < 60; i++) nudge("x", -1);
  assert.equal(ed.history, before);
  assert.equal(ed.history.length, 0);
  assert.equal(M.current().btns.x, M.LIM.x[0]);
  nudge("x", 1);
  assert.equal(ed.history.length, 1);
  assert.equal(M.current().btns.x, M.LIM.x[0] + 1);
});

test("a width nudge on another piece does not push ed.history", () => {
  const { dom, M, ctx } = boot({}, { editor: true, shape: "tall", exposeEditor: true });
  assert.equal(M.enter(), true);
  key(dom, "]");
  key(dom, "]");
  assert.equal(dom.byId("tl-art").hasAttribute("data-tl-sel"), true);
  const ed = ctx.window.__tlEd, nudge = ctx.window.__tlNudge;
  const before = ed.history;
  nudge("width", -1);
  assert.equal(ed.history, before);
  assert.equal(ed.history.length, 0);
});

test("editor: DONE gives the settings page back, opens the fold and focuses its button; mid-race it cannot open", () => {
  const { dom, M, html, timers, mutated } = editing();
  key(dom, "ArrowRight");
  dom.byId("tl-done").click();
  assert.equal(M.editing, false);
  assert.equal(html.hasAttribute("data-tl-edit"), false);
  assert.equal(dom.byId("tl-editor").hidden, true);
  assert.equal(dom.byId("tl-art").hidden, true);
  assert.equal(dom.byId("menu-buttons").hasAttribute("data-tl-sel"), false);
  assert.equal(dom.byId("pmsettings").hidden, false, "settings back");
  assert.equal(dom.byId("pm-panel-appearance").hidden, false);
  assert.equal(dom.byId("pm-titlelayout").open, true, "the fold open");
  assert.equal(dom.byId("pm-titlescreen").open, true, "and the TITLE SCREEN fold around it");
  assert.equal(dom.byId("pm-tl-btns-x").value, "1", "its sliders repainted");
  timers.at(-1).fn();
  assert.equal(dom.document.activeElement, dom.byId("pm-tl-edit"), "focus back on EDIT ON TITLE SCREEN");
  const was = key(dom, "ArrowRight");
  assert.equal(was.defaultPrevented, undefined, "keys are nobody's business once DONE");
  const click = { type: "click", bubbles: true };
  dom.dispatch(dom.byId("mb-race"), click);
  assert.equal(click.defaultPrevented, undefined, "doors click again");
  dom.byId("overlay").hidden = true; mutated(dom.byId("overlay"));
  assert.equal(dom.byId("pm-tl-edit").disabled, true, "disabled mid-race (#overlay hidden)");
  assert.equal(M.enter(), false);
  // The shell's door is the static Apply until the editor builds Cancel, which then owns Escape
  // (menu-keyboard.spec.js: every layer's data-esc-close names a real control from boot).
  assert.match(SHELL, /<div id="tl-editor" role="region" aria-label="Title layout editor" data-esc-close="tl-done" hidden>\s*<button id="tl-done" type="button">Apply<\/button>\s*<\/div>/);
  assert.equal(dom.byId("tl-editor").getAttribute("data-esc-close"), "tl-cancel", "the built editor's Escape discards");
  assert.equal(dom.byId("tl-cancel").tagName, "BUTTON");
});

test("the APPEARANCE fold: built inside TITLE SCREEN before REPLAY INTRO, sliders store and PEEK, choices wire, RESET clears", () => {
  const { dom, M, data, titleBody, html, timers } = boot();
  const fold = dom.byId("pm-titlelayout");
  assert.ok(fold, "built");
  assert.equal(fold.parentNode, titleBody, "inside the TITLE SCREEN fold's body");
  assert.equal(titleBody.children.indexOf(fold) + 1, titleBody.children.indexOf(dom.byId("pm-replay-intro")), "just before REPLAY INTRO");
  const sum = dom.byId("pm-titlelayout-sum");
  assert.equal(sum.textContent, "TITLE LAYOUT · SHIPPED");
  for (const id of ["pm-tl-btns-size", "pm-tl-btns-width", "pm-tl-btns-x", "pm-tl-btns-y", "pm-tl-title-size", "pm-tl-title-x", "pm-tl-title-y", "pm-tl-art-size", "pm-tl-art-x", "pm-tl-art-y", "pm-tl-layout", "pm-tl-side", "pm-tl-reset", "pm-tl-reset-shape", "pm-tl-copy", "pm-tl-edit", "pm-tl-shape"])
    assert.ok(dom.has(id), id);
  assert.equal(dom.byId("pm-tl-btns-width-v").textContent, "AUTO");
  const x = dom.byId("pm-tl-btns-x");
  dom.dispatch(x, { type: "pointerdown" });
  assert.equal(html.dataset.appearancePeek, "title", "holding a slider shows the title screen (ScreenLooks' peek)");
  x.value = "-25"; dom.dispatch(x, { type: "input" });
  assert.equal(html.style.getPropertyValue("--tl-btns-x"), "-25vw", "an input paints");
  assert.equal(data.titleLayout, undefined, "…and waits for the release to store");
  dom.dispatch(x, { type: "change" });
  assert.equal(data.titleLayout.wide.btns.x, -25, "stored for the shape the screen is in");
  assert.equal(dom.byId("pm-tl-btns-x-v").textContent, "25% left");
  assert.equal(sum.textContent, "TITLE LAYOUT · CUSTOM");
  timers.at(-1).fn();
  assert.equal(html.dataset.appearancePeek, undefined, "and lets go of it after");
  const side = dom.byId("pm-tl-side-sel");
  side.value = "swap"; dom.dispatch(side, { type: "change" });
  assert.equal(data.titleLayout.wide.side, "swap");
  assert.equal(html.dataset.titleSide, "swap");
  dom.byId("pm-tl-reset").click();
  assert.equal(data.titleLayout, undefined);
  assert.equal(sum.textContent, "TITLE LAYOUT · SHIPPED");
  assert.equal(x.value, "0", "sliders repaint to shipped");
  M.build();
  assert.equal(titleBody.children.filter((c) => c === fold).length, 1, "mount once");
});

test("CSS: every TITLE LAYOUT rule is gated on a custom layout (or the peek) and lives in the overlays layer", () => {
  const start = CSS.indexOf("/* ---------- TITLE LAYOUT player setting");
  // Title layout + peek/tl-edit stay in blocking responsive.css; the
  // SCREEN LOOKS (moved) breadcrumb marks where deferred folds used to sit.
  const end = CSS.indexOf("/* ---------- SCREEN LOOKS");
  assert.ok(end < CSS.indexOf("} /* @layer overlays */"), "title layout ends before the layer close");
  assert.ok(start > 0 && end > start, "the block sits inside @layer overlays");
  const block = CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const sels = [...block.matchAll(/(^|\})\s*([^{}@]+)\{/g)].map((m) => m[2].trim()).filter(Boolean);
  assert.ok(sels.length >= 12, "rules found");
  // Gated at the front, or (inside the large-landscape block, whose selectors
  // must START with the density guard) by a :where(:root[data-title-side]) clause.
  for (const s of sels) assert.match(s, /^(:root\[data-title-(layout|btnw|btns|side)|:root\[data-tl-edit\]|:root\[data-appearance-peek(="title")?\]|:where\(body:not\(\[data-density="compact"\]\)\):where\(:root\[data-title-side="swap"\] \*\))/, `gated: ${s}`);
  // The player's offset plus the fit's clamp, the player's size times the fit (#5150).
  assert.match(block, /:root\[data-title-layout\] #menu-buttons \{[^}]*translate: calc\(var\(--tl-btns-x, 0px\) \+ var\(--tf-dx, 0px\)\) calc\(var\(--tl-btns-y, 0px\) \+ var\(--tf-dy, 0px\)\)/);
  assert.match(block, /zoom: calc\(var\(--ui-scale\) \* var\(--tl-btns-size, 1\) \* var\(--tf, 1\)\)/);
  assert.match(block, /:root\[data-title-layout\] #menu-brand \{[^}]*zoom: calc\(var\(--ui-scale\) \* var\(--tl-title-size, 1\) \* var\(--tf, 1\)\)/);
  assert.match(block, /#title-car \{[^}]*scale: var\(--tl-art-size, 1\)/);
});

test("CSS: WIDTH keeps the Home grid centred on its column even when wider than it (#4529 part 3)", () => {
  const block = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (sel) => {
    const at = block.indexOf(sel + " {");
    assert.ok(at > 0, `rule ${sel}`);
    return block.slice(at, block.indexOf("}", at));
  };
  // Portrait, measured 2026-11-11 at 393x852: a centred grid item wider than
  // its column pinned to the start edge, so WIDTH 100 painted 12..405px. One
  // width token feeds both the width and a symmetric margin, start-aligned.
  const base = rule(":root[data-title-btnw] #menu-buttons");
  assert.match(base, /--_tl-bw: calc\(var\(--tl-btns-w, 100\) \* var\(--vwz\) \/ var\(--tl-btns-size, 1\) \/ var\(--tf, 1\)\)/);
  assert.match(base, /width: var\(--_tl-bw\)/);
  assert.match(base, /justify-self: start/);
  assert.match(base, /margin-inline: calc\(\(100% - var\(--_tl-bw\)\) \/ 2\)/);
  assert.doesNotMatch(base, /justify-self: center/);
  // The compact-landscape floor (#5167) moves the TOKEN, so its margin follows its width.
  const floor = rule(':root[data-title-btnw] :where(body[data-shape="wide"][data-density="compact"]) #menu-buttons');
  assert.match(floor, /--_tl-bw: max\(100%, calc\(/);
  assert.doesNotMatch(floor, /(^|[^-])width:/);
});

/* ── APPEARANCE: one TITLE SCREEN fold, UI SIZE under READABILITY ────────── */
const section = (id) => {
  const a = SHELL.indexOf(`<section id="${id}"`);
  assert.ok(a > 0, id);
  return SHELL.slice(a, SHELL.indexOf("</section>", a));
};

test("shell: UI SIZE lives in APPEARANCE › READABILITY, before TEXT SIZE, and left DISPLAY", () => {
  const disp = section("pm-panel-display"), look = section("pm-panel-appearance");
  for (const id of ["pm-uiscale", "pm-uiscale-h", "pm-uiscale-v", "pm-uiscale-r", "pm-uiscale-help"]) {
    assert.ok(!disp.includes(`id="${id}"`), `${id} left DISPLAY`);
    assert.ok(look.includes(`id="${id}"`), `${id} in APPEARANCE`);
  }
  const at = (s) => { const i = look.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('<h4 class="pm-look-h">READABILITY</h4>') < at('id="pm-uiscale-h"'), "under READABILITY");
  assert.ok(at('id="pm-uiscale-help"') < at('id="pm-textsize"'), "just before TEXT SIZE");
  assert.ok(at("applyScale() clamps to SCALE_MIN/MAX") < at('id="pm-uiscale-h"'), "the step comment moved with it");
  assert.match(look, /<h5 class="pm-group-h" id="pm-uiscale-h">UI SIZE <b id="pm-uiscale-v">/, "a sub-heading of READABILITY");
  const help = look.match(/<p id="pm-uiscale-help"[^>]*>([^<]*)<\/p>/)[1];
  assert.ok(!/below/.test(help), "no 'HUD fold below': the HUD fold is on another page now");
  assert.match(help, /HUD &amp; CAMERA/);
  assert.match(SHELL, /id="pm-open-appearance"[^>]*>APPEARANCE&hellip;<small>Themes, text size &amp; backgrounds<\/small>/, "the door describes Appearance");
});

test("shell: every title-screen knob sits in ONE TITLE SCREEN fold; REDUCE MOTION is Accessibility", () => {
  const look = section("pm-panel-appearance");
  assert.ok(!look.includes("TITLE SCREEN &amp; MOTION"), "the old mixed heading is gone");
  const a = look.indexOf('<details id="pm-titlescreen"');
  assert.ok(a > 0, "the fold");
  const fold = look.slice(a, look.indexOf("</details>", a));
  assert.match(fold, /^<details id="pm-titlescreen" class="pm-renderer-sub">\s*<summary class="adv-more-btn" id="pm-titlescreen-sum">TITLE SCREEN · SHIPPED<\/summary>\s*<div id="pm-titlescreen-body" role="group" aria-label="Title screen">/);
  const order = ["pm-titleintro", "pm-menuwash", "pm-titleart", "pm-replay-intro"].map((id) => fold.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i > 0), "TITLE INTRO, MENU WASH, TITLE ART and REPLAY INTRO inside");
  assert.deepEqual([...order].sort((x, y) => x - y), order, "in that order");
  assert.equal(look.indexOf('id="pm-motion"'), -1, "REDUCE MOTION moved to ACCESSIBILITY");
  assert.ok(SHELL.includes('id="pm-open-a11y"'));
  assert.match(readCssSource("css/components.css"), /#pm-titlescreen-body,\s*#pm-titlelayout-body \{[^}]*flex-direction: column/, "the body is a column like the sub-fold's");
});

test("every settings fold body is the same column", () => {
  const rules = cssRules(read("css/settings-controls.css"));
  const bodies = ["#pm-display-adv-body", "#pm-graphics-details-body", "#pm-visual-tuners-body", "#pm-cockpit-body",
    '#pm-panel-appearance > details > [role="group"]', "#pm-titlescreen-body", "#pm-titlelayout-body"];
  for (const body of bodies) {
    const own = rules.filter((r) => r.selector.split(",").some((s) => s.trim() === body) && r.decls.has("flex-direction"));
    assert.equal(own.length, 1, body);
    assert.deepEqual(own[0].context, ["@layer components"], body);
    assert.deepEqual(Object.fromEntries(own[0].decls), { display: "flex", "flex-direction": "column",
      gap: "calc(var(--gap) / 3)", padding: "calc(var(--gap) / 2) 0 calc(var(--gap) / 6)" }, body);
  }
});

test("TITLE SCREEN summary: SHIPPED only while the layout AND TitleFx's appearance settings are shipped", () => {
  const looks = { intro: "full", wash: "full", art: "on", style: "auto" };
  const subs = [];
  const fx = { introMode: () => looks.intro, washMode: () => looks.wash, artMode: () => looks.art, buttonStyle: () => looks.style, onChange: (fn) => subs.push(fn) };
  const { dom, M } = boot({}, { fx });
  const sum = dom.byId("pm-titlescreen-sum");
  assert.equal(sum.textContent, "TITLE SCREEN · SHIPPED");
  assert.equal(subs.length, 1, "subscribed to TitleFx");
  const x = dom.byId("pm-tl-btns-x");
  x.value = "5"; dom.dispatch(x, { type: "input" });
  assert.equal(sum.textContent, "TITLE SCREEN · CUSTOM", "a layout slider");
  dom.byId("pm-tl-reset").click();
  assert.equal(sum.textContent, "TITLE SCREEN · SHIPPED", "RESET ALL");
  for (const [k, v] of [["intro", "quick"], ["wash", "off"], ["art", "soft"], ["style", "racing"]]) {
    looks[k] = v; subs[0]();
    assert.equal(sum.textContent, "TITLE SCREEN · CUSTOM", `${k} ${v}`);
    assert.equal(M.screenShipped(), false);
    looks[k] = { intro: "full", wash: "full", art: "on", style: "auto" }[k]; subs[0]();
    assert.equal(sum.textContent, "TITLE SCREEN · SHIPPED");
  }
  const custom = boot({ titleLayout: { v: 2, tall: { side: "swap" } } }, { fx });
  assert.equal(custom.dom.byId("pm-titlescreen-sum").textContent, "TITLE SCREEN · CUSTOM", "painted at build, either shape counts");
  const tfx = read("js/ui/title-fx.js");
  for (const f of ["setIntro", "setWash", "setArt", "setButtonStyle"])
    assert.match(tfx, new RegExp(`function ${f}\\(v\\) \\{[^}]*changed\\(\\);`), `${f} tells the listeners`);
  assert.doesNotMatch(tfx.match(/function set\(v\) \{[^}]*\}/)[0], /changed\(\)/, "MOTION is not a title-screen knob");
});

test("registered: manifest, export key, and the shell loads it", () => {
  assert.match(read("tools/manifest.cjs"), /"js\/ui\/title-layout\.js",/);
  assert.match(read("tools/manifest.cjs"), /\["js\/core\/store\.js", "js\/ui\/title-layout\.js"\]/);
  assert.match(read("js/ui/settings-export.js"), /k: "titleLayout", lane: "json", group: "appearance", def: null/);
  assert.match(SHELL, /<script defer crossorigin="anonymous" src="js\/ui\/title-layout\.js\?v=dev"><\/script>/);
});

test("the home-scene motion chip cannot steal HOW TO PLAY at compact 200%", () => {
  // Pages 37293090788 / PR #1002: #home-motion kept `#overlay > *` zoom at 200%
  // while brand/buttons capped at --ui-compact-brand/scale, and the disabled
  // chip intercepted #mb-help on phone-browser-landscape.
  const css = read("css/experience.css");
  assert.match(css, /#home-motion:disabled\s*\{\s*pointer-events:\s*none/);
  assert.match(css, /#home-motion\s*\{[^}]*zoom:\s*var\(--ui-compact-brand-scale\)/s);
});

// #5385: the offset clamp reads what PAINTS. The doors are skewX(-6deg), so a door's drawn box overhangs the cluster's
// layout box by ~2.3 px a side; at UI SIZE 50-61 on his phone (852x393, inset 59) the right column painted to 795.3
// against the 793 safe edge. The fit pulls the cluster back by the overhang, not by its layout box alone.
test("the offset clamp keeps the skewed doors' painted edge inside the safe box (#5385)", () => {
  const { dom, M, ctx } = boot({}, { editor: true });
  const ov = dom.byId("overlay"), mb = dom.byId("menu-buttons"), door = dom.byId("mb-race");
  door.className = "bigbtn";
  const rect = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t });
  ov.getBoundingClientRect = () => rect(0, 0, 852, 393);
  mb.getBoundingClientRect = () => rect(327.5, 8, 465.5, 300);   // the layout box ends exactly at 852 - 59
  Object.defineProperty(mb, "offsetHeight", { value: 300, configurable: true });
  door.getBoundingClientRect = () => rect(559.7, 8, 235.6, 44);  // its skewed drawn box: right 795.3
  mb.querySelectorAll = (sel) => (sel === ".bigbtn" ? [door] : []);
  ctx.getComputedStyle = () => ({ paddingLeft: "59px", paddingRight: "59px", paddingTop: "8px", paddingBottom: "21px", getPropertyValue: () => "" });
  M.fit();
  assert.equal(mb.style.getPropertyValue("--tf-dx"), "-2.3px", "pulled in by the 2.3 px the skew overhangs");
});

test("screen arrangement cancels a captured drag, isolates rotated drafts and restores invoking focus", () => {
  const dom = makeDom();
  const root = dom.byId("career");
  const region = root.appendChild(dom.makeElement("div", "calendar"));
  const rect = {left:10, top:10, right:210, bottom:110, width:200, height:100};
  let rectReads = 0, frames = 0, paints = 0, writes = 0, selections = 0;
  root.matches = () => false;
  const add = region.classList.add;
  region.classList.add = name => { selections++; add(name); };
  region.getClientRects = () => [rect];
  region.getBoundingClientRect = () => { rectReads++; return rect; };
  const invoker = root.appendChild(dom.makeElement("button"));
  invoker.getClientRects = () => [rect];
  const events = dom.makeElement("div");
  const stored = {landscape:{}, portrait:{}};
  let side = "landscape", live, frame;
  const legacy = [];
  const win = {
    addEventListener: events.addEventListener, removeEventListener: events.removeEventListener,
    ScreenRegions: {career:{root:"#career", label:"Career", regions:{calendar:{selector:"#calendar", label:"Calendar"}}}},
    ScreenPlacement: {
      fieldValue:(_prop, value) => value,
      orientation:() => side, read:(id, dir) => stored[dir], save:(id, dir, map) => { writes++; stored[dir] = plain(map); },
      resetLegacy:(id, mode) => { legacy.push(mode); return true; },
      apply:(id, map) => { paints++; live = plain(map); }
    }
  };
  dom.document.createElement = tag => {
    const el = dom.makeElement(tag);
    if (tag === "dialog") Object.assign(el, {showModal(){}, close(){}, setPointerCapture(){}});
    return el;
  };
  const arrangerCtx = loadDom({
    window:win, document:dom.document, innerWidth:1000, innerHeight:500,
    MutationObserver:class { observe(){} disconnect(){} },
    requestAnimationFrame:fn => { frames++; frame = fn; return 1; }, cancelAnimationFrame:() => { frame = null; }
  });
  vm.runInContext(read("js/ui/screen-arranger.js"), arrangerCtx, { filename: absSrc("js/ui/screen-arranger.js") });
  function open() {
    assert.equal(win.ScreenArranger.open("career", invoker), true);
    return dom.document.querySelector("#screen-arranger");
  }
  let dialog = open();
  function button(text) { return dialog.querySelectorAll("button").find(el => el.textContent === text); }
  const pointer = (type, px) => dom.dispatch(dialog, {
    type, pointerId:7, isPrimary:true, button:0, clientX:px, clientY:50
  });
  pointer("pointerdown", 50);
  const before = { rectReads, frames, paints, selections };
  for (let px = 51; px <= 150; px++) pointer("pointermove", px);
  assert.equal(frames - before.frames, 1, "100 moves queue one frame");
  assert.equal(paints, before.paints);
  frame();
  assert.equal(live.calendar.x, 10);
  assert.equal(paints - before.paints, 1);
  assert.equal(rectReads, before.rectReads, "drag paints reuse touchdown geometry");
  assert.equal(selections, before.selections, "drag paints leave the selection outline in place");
  assert.equal(writes, 0);
  pointer("pointercancel", 150);
  assert.deepEqual(live, {});
  assert.deepEqual(stored.landscape, {});
  pointer("pointerdown", 50);
  pointer("pointermove", 100);
  frame();
  const paintsAtRelease = paints;
  pointer("pointerup", 100);
  assert.equal(paints, paintsAtRelease, "a release at the painted position does not repaint");
  button("Undo").click();
  assert.deepEqual(live, {});
  dom.dispatch(events, {type:"keydown", key:"ArrowUp", altKey:true, shiftKey:true, target:button("Up"), stopImmediatePropagation(){}});
  assert.equal(live.calendar.y, -5);
  side = "portrait";
  dom.dispatch(events, {type:"resize"});
  assert.deepEqual(live, {});
  button("Copy landscape to portrait").click();
  assert.equal(live.calendar.y, -5);
  button("Reset region").click();
  assert.deepEqual(live, {});
  button("Undo").click();
  assert.equal(live.calendar.y, -5);
  button("Apply").click();
  assert.deepEqual(stored.portrait, stored.landscape);
  assert.equal(stored.landscape.calendar.y, -5);
  assert.equal(dom.document.activeElement, invoker);
  dialog = open();
  button("Reset screen").click();
  assert.deepEqual(live, {});
  dom.dispatch(events, {type:"keydown", key:"Escape", stopImmediatePropagation(){}});
  assert.equal(live.calendar.y, -5);
  assert.equal(dom.document.activeElement, invoker);
  assert.deepEqual(legacy, ["preview", "restore"]);
  dialog = open();
  button("Reset screen").click();
  button("Undo").click();
  assert.equal(live.calendar.y, -5);
  button("Apply").click();
  assert.deepEqual(legacy.slice(-2), ["preview", "restore"]);
  assert.equal(stored.portrait.calendar.y, -5);
  dialog = open();
  button("Reset screen").click();
  button("Apply").click();
  assert.deepEqual(legacy.slice(-2), ["preview", "save"]);
  assert.deepEqual(stored, {portrait:{}, landscape:{}});

  // Garage category and all-category controls can name the same real panel.
  // Start from an unrelated selected region and tap the shared surface.
  const adjacent = root.appendChild(dom.makeElement("div", "other"));
  adjacent.getClientRects = () => [rect];
  adjacent.getBoundingClientRect = () => ({...rect, left:400, right:600});
  win.ScreenRegions.career.regions = {
    other: {selector:"#other", label:"Other"},
    general: {selector:"#calendar", label:"All option panels"},
    specific: {selector:"#calendar", label:"Team options"}
  };
  dialog = open();
  const selection = dialog.querySelector("select");
  pointer("pointerdown", 50);
  assert.equal(selection.value, "specific");
  pointer("pointerup", 50);
  selection.value = "general";
  dom.dispatch(selection, {type:"change"});
  pointer("pointerdown", 50);
  assert.equal(selection.value, "general");
  pointer("pointercancel", 50);
  button("Cancel").click();
});

// title-menu-rotation:470 (iPhone 14 portrait, UI SIZE 200): the phone's PHONE_TALL
// seed sets data-title-layout, whose zoom rule read --ui-scale 2 x 1.05 = 2.1 and
// pushed the doors 414 px into a 390 px screen. Compact keeps its shipped cap
// (measured after: 1.3125 = 1.25 x 1.05, no door off-screen).
test("a title layout on a compact screen scales the shipped compact cap, not the raw UI SIZE", async () => {
  const { cssRules, decl } = await import("../helpers/css-rules.mjs");
  const rules = cssRules(CSS);
  const at = (part) => decl(rules, `:root[data-title-layout] :where(body[data-density="compact"]) ${part}`, "zoom");
  assert.equal(at("#menu-buttons"), "calc(var(--ui-compact-scale) * var(--tl-btns-size, 1) * var(--tf, 1))");
  assert.equal(at("#menu-brand"), "calc(var(--ui-compact-brand-scale) * var(--tl-title-size, 1) * var(--tf, 1))");
  // Later in the sheet at the same specificity, so it beats the raw --ui-scale rule.
  assert.ok(CSS.indexOf(':where(body[data-density="compact"]) #menu-buttons') > CSS.indexOf(":root[data-title-layout] #menu-buttons {"));
});

test("the arranger browses tabs, disclosures and scrollable regions without invoking gameplay actions", () => {
  const dom = makeDom(), root = dom.byId("datahub");
  const owningSheet = dom.document.body.appendChild(dom.makeElement("section"));
  root.parentNode.removeChild(root); owningSheet.appendChild(root);
  root.matches = selector => selector === "#datahub";
  function child(tag, parent, id, title) {
    const el = parent.appendChild(dom.makeElement(tag, id));
    el.textContent = title;
    el.getClientRects = () => [{}];
    return el;
  }
  const pane = child("section", root, "panel", "");
  pane._rect = {top:0, left:0, right:200, bottom:100, width:200, height:100};
  pane.scrollHeight = 400;
  const list = child("nav", pane, "tabs", "");
  list.setAttribute("role", "tablist");
  const first = child("button", list, "first", "Overview");
  const next = child("button", list, "next", "Telemetry");
  const locked = child("button", list, "locked", "Locked");
  const quit = child("button", pane, "quit", "Quit");
  let quitClicks = 0;
  quit.addEventListener("click", () => { quitClicks++; });
  for (const tab of [first, next, locked]) {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "panel");
    tab.addEventListener("click", () => {
      for (const t of [first, next, locked]) t.setAttribute("aria-selected", String(t === tab));
    });
  }
  first.click();
  locked.disabled = true;
  const details = child("details", pane, "fold", "");
  details.open = false;
  child("summary", details, "", "Drivers");
  child("div", details, "roster", "");
  const eventHost = dom.makeElement("div");
  const win = {
    addEventListener: eventHost.addEventListener, removeEventListener: eventHost.removeEventListener,
    ScreenRegions: {datahub:{root:"#datahub", label:"Data Hub", regions:{
      panel:{selector:"#panel", label:"Data"}, roster:{selector:"#roster", label:"Roster"}, lazy:{selector:"#lazy", label:"Loaded data"}
    }}},
    ScreenPlacement: {orientation:() => "portrait", read:() => ({}), apply(){}}
  };
  let changed, repaint;
  dom.document.createElement = tag => {
    const el = dom.makeElement(tag);
    if (tag === "dialog") Object.assign(el, {showModal(){}, close(){}});
    return el;
  };
  const arrangerCtx = loadDom({
    window:win, document:dom.document, innerWidth:390, innerHeight:844,
    getComputedStyle:() => ({overflowY:"auto"}),
    MutationObserver:class { constructor(fn){changed=fn;} observe(){} disconnect(){} },
    requestAnimationFrame:fn => {repaint=fn; return 1;}, cancelAnimationFrame(){}
  });
  vm.runInContext(read("js/ui/screen-arranger.js"), arrangerCtx, { filename: absSrc("js/ui/screen-arranger.js") });
  assert.equal(win.ScreenArranger.open("datahub", first), true);
  const dialog = dom.document.querySelector("#screen-arranger");
  const button = name => dialog.querySelectorAll("button").find(el => el.textContent === name);
  button("Tools").click();
  const selects = dialog.querySelectorAll("select");
  const regions = selects.find(el => el.getAttribute("aria-label") === "Region");
  const browse = selects.find(el => el.querySelectorAll("option").some(o => o.textContent === "Choose a section"));
  const titles = select => select.querySelectorAll("option").map(o => o.textContent);
  function choose(title) {
    browse.value = browse.querySelectorAll("option").find(o => o.textContent === title).value;
    dom.dispatch(browse, {type:"change"});
  }
  assert.deepEqual(titles(regions), ["Data"]);
  assert.ok(!titles(browse).includes("Tab · Locked") && !titles(browse).includes("Quit"));
  choose("Tab · Telemetry");
  assert.equal(next.getAttribute("aria-selected"), "true");
  choose("Open Drivers");
  assert.deepEqual(titles(regions), ["Data", "Roster"]);
  const lazy = child("section", pane, "lazy", "");
  changed([{type:"childList",target:pane,addedNodes:[lazy],removedNodes:[]}]);
  repaint();
  assert.deepEqual(titles(regions), ["Data", "Roster", "Loaded data"]);
  button("Scroll down").click();
  assert.equal(pane.scrollTop, 75);
  button("Cancel").click();
  assert.equal(details.open, false);
  assert.equal(first.getAttribute("aria-selected"), "true");
  assert.equal(quitClicks, 0);
  assert.equal(win.ScreenArranger.open("datahub", first), true);
  owningSheet.setAttribute("hidden", "");
  changed([{type:"attributes", target:owningSheet, attributeName:"hidden"}]);
  assert.equal(dom.document.querySelector("#screen-arranger"), null, "hiding the owning sheet cancels its nested editor");
  assert.equal(win.ScreenArranger.open("datahub", first), false, "a hidden page cannot reopen the editor");
});

test("the closed shared arranger leaves live race controls and telemetry outside its observers", () => {
  const dom = makeDom();
  const home = dom.byId("overlay");
  const doors = home.appendChild(dom.makeElement("div", "menu-buttons"));
  const hud = dom.byId("hud-dock");
  const gas = hud.appendChild(dom.makeElement("button", "btn-throttle"));
  const tower = dom.byId("timing-tower");
  const lap = tower.appendChild(dom.makeElement("output", "lap-time"));
  dom.document.getElementById = id => dom.document.querySelector("#" + id);
  const query = dom.document.querySelector;
  dom.document.querySelector = selector => selector === "#overlay #menu-buttons" ? doors : query(selector);
  const watched = [];
  let frames = 0, restores = 0;
  const win = { ScreenPlacement: { restore() { restores++; } } };
  vm.runInNewContext(read("js/ui/screen-regions.js"), {
    document:dom.document, window:win, URLSearchParams, location:{search:""},
    queueMicrotask:fn => fn(), requestAnimationFrame:() => ++frames,
    MutationObserver:class { observe(node, options) { watched.push({node, options}); } }
  }, { filename: absSrc("js/ui/screen-regions.js") });
  assert.ok(watched.some(({node,options}) => node === dom.body && options.childList));
  for (const {node,options} of watched) {
    assert.ok(!(options.subtree && (node.contains(gas) || node.contains(lap))), "HUD descendants cannot trigger an arrangement scan");
    assert.notEqual(node, gas);
    assert.notEqual(node, lap);
  }
  const initialRestores = restores;
  for (let i = 0; i < 100; i++) {
    dom.dispatch(gas, {type:"pointermove", bubbles:true});
    lap.textContent = String(i);
  }
  assert.equal(restores, initialRestores);
  assert.equal(frames, 0);
  assert.equal(win.ScreenArranger, undefined);
});

test("photo joystick Diameter measures the real disc and preserves its label and sibling", () => {
  const dom = makeDom(), root = dom.byId("photo-controls"), events = dom.makeElement("div");
  root.matches = selector => selector === "#photo-controls";
  const rect = width => ({ left: 0, top: 0, right: width, bottom: width, width, height: width });
  for (const id of ["move", "look"]) {
    const wrap = root.appendChild(dom.makeElement("div", id));
    wrap.getClientRects = () => [rect(180)];
    wrap.getBoundingClientRect = () => rect(180);
    const ring = wrap.appendChild(dom.makeElement("div"));
    ring.className = "pc-stick";
    ring.getBoundingClientRect = () => rect(id === "move" ? 100 : 120);
  }
  const button = root.appendChild(dom.makeElement("button"));
  const saved = { move: { x: 4, width: 20 }, look: { scale: 1.2 } };
  let preview;
  const regions = Object.fromEntries(["move", "look"].map(id => [id, { label: id, selector: "#" + id, diameter: ".pc-stick" }]));
  const win = {
    addEventListener: events.addEventListener, removeEventListener: events.removeEventListener,
    ScreenRegions: { "photo-controls": { label: "Photo controls", root: "#photo-controls", regions } },
    ScreenPlacement: { fieldValue: (_, val) => val, orientation: () => "landscape",
      read: () => saved, apply: (_, value) => { preview = plain(value); } }
  };
  dom.document.createElement = tag => {
    const el = dom.makeElement(tag);
    if (tag === "dialog") Object.assign(el, { showModal(){}, close(){} });
    return el;
  };
  const arrangerCtx = loadDom({
    window:win, document:dom.document, innerWidth:1000, innerHeight:500,
    MutationObserver: class { observe(){} disconnect(){} }, requestAnimationFrame: () => 1, cancelAnimationFrame(){}
  });
  vm.runInContext(read("js/ui/screen-arranger.js"), arrangerCtx, { filename: absSrc("js/ui/screen-arranger.js") });
  button.getClientRects = () => [{width:44, height:44}];
  assert.ok(win.ScreenArranger.open("photo-controls", button));
  const dialog = dom.document.querySelector("#screen-arranger");
  const control = label => dialog.querySelectorAll("button").find(el => el.textContent === label);
  const step = dialog.querySelectorAll("select").find(el => el.querySelectorAll("option").some(o => o.textContent === "Fine"));
  step.value = "1";
  assert.equal(control("Width +").hidden, true);
  assert.equal(control("Height +").hidden, true);
  assert.equal(control("Diameter +").hidden, false);
  control("Diameter +").click();
  assert.deepEqual(preview, { move: { x: 4, diameter: 21 }, look: { scale: 1.2 } });
  control("Undo").click();
  assert.deepEqual(preview, saved);
  control("Cancel").click();
});

// #6754 row 3: fit() is memoised on inputs that need no layout read, and solves the scale from one measure.
function fitRig() {
  const { dom, M, ctx, mutated } = boot({}, { editor: true, viewport: { ResizeObserver: class { observe() {} } } });
  const ov = dom.byId("overlay"), mb = dom.byId("menu-buttons"), brand = dom.byId("menu-brand");
  const rect = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t });
  const reads = { ov: 0, mb: 0, brand: 0 };
  ov.getBoundingClientRect = () => { reads.ov++; return rect(0, 0, 852, 393); };
  // A box 400 tall at --tf 1 that scales linearly with --tf, like the zoomed cluster.
  const linear = (name, h0) => (el) => { el.getBoundingClientRect = () => { reads[name]++; const tf = parseFloat(el.style.getPropertyValue("--tf")) || 1; return rect(100, 10, 300, h0 * tf); }; };
  linear("mb", 400)(mb); linear("brand", 100)(brand);
  for (const el of [mb, brand]) { for (const k of ["scrollHeight", "clientHeight", "scrollWidth", "clientWidth"]) Object.defineProperty(el, k, { value: 10, configurable: true }); el.querySelectorAll = () => []; Object.defineProperty(el, "offsetHeight", { value: 100, configurable: true }); }
  ctx.getComputedStyle = () => ({ paddingLeft: "59px", paddingRight: "59px", paddingTop: "8px", paddingBottom: "21px", getPropertyValue: () => "" });
  return { M, mb, brand, reads, mutated, ov };
}

test("fit() solves --tf from one measure: 2 rect reads per piece, same value as the old pass loop (#6754)", () => {
  const { M, mb, brand, reads } = fitRig();
  M.fit();
  assert.ok(reads.mb <= 2 && reads.brand <= 2, `rect reads per piece <= 2 (mb ${reads.mb}, brand ${reads.brand})`);
  const availH = 393 - 8 - 21;
  assert.equal(mb.style.getPropertyValue("--tf"), (availH / 400 * 0.995).toFixed(3), "the old first-pass solve");
  assert.equal(brand.style.getPropertyValue("--tf"), "", "a piece that fits is untouched");
});

test("a second fit() with an unchanged key does 0 layout reads; a request or door toggle re-fits (#6754)", () => {
  const { M, mb, reads, mutated } = fitRig();
  M.fit();
  const tf = mb.style.getPropertyValue("--tf");
  const n = reads.ov + reads.mb + reads.brand;
  M.fit(); M.fit();
  assert.equal(reads.ov + reads.mb + reads.brand, n, "unchanged key: no rect read at all");
  assert.equal(mb.style.getPropertyValue("--tf"), tf, "and the fitted value stays");
  mutated(mb);   // a door [hidden] toggle
  M.fit();
  assert.ok(reads.ov + reads.mb + reads.brand > n, "a door toggle re-measures");
  const n2 = reads.ov + reads.mb + reads.brand;
  M.set({ btns: { size: 90 } });
  M.fit();
  assert.ok(reads.ov + reads.mb + reads.brand > n2, "a new layout request re-measures");
});

// #8337 row 2 (Bryce's pick A, 2026-12-04): the touch floor holds at 44 painted px and the column scrolls. Safari's
// 852x283 tab fit no row tier at the floor, so floorTier wrote data-home-floor=off and fit() shrank the doors to
// 25.5-29.6 px. A cluster with no tier at the floor now keeps --tf AT the floor, picks the shortest tier whose labels
// fit across, and fit() neither shrinks it nor pulls it up by the doors below its fold.
function floorRig({ rowH, clipAt = null, innerH = 283, layout = "grid", size = 120, baseRows = 8 }) {
  const media = (q) => ({ matches: /pointer: coarse|max-height: 519px/.test(q), addEventListener() {}, removeEventListener() {} });
  const stored = { titleLayout: { v: 2, wide: { btns: { x: 0, y: 0, size, width: 0 }, title: { x: 0, y: 0, size: 100 }, art: { x: 0, y: 0, size: 100 }, layout, side: "auto" } } };
  const { dom, M, ctx } = boot(stored, { editor: true, viewport: { matchMedia: media, innerWidth: 852, innerHeight: innerH } });
  const ov = dom.byId("overlay"), mb = dom.byId("menu-buttons"), brand = dom.byId("menu-brand"), door = dom.byId("mb-race");
  door.className = "bigbtn";
  const rect = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t });
  const availH = innerH - 20;   // insets T0 B20 (safari-short is 283)
  ov.getBoundingClientRect = () => rect(0, 0, 852, innerH);
  const rows = () => ({ "7": 7, "6": 6 })[mb.getAttribute("data-home-rows")] || baseRows;
  const tf = () => parseFloat(mb.style.getPropertyValue("--tf")) || 1;
  // The cluster's painted height is its rows at the fit's zoom; a scroller's rect is its clipped box.
  mb.getBoundingClientRect = () => { const h = rows() * rowH * tf(); return rect(400, 0, 300, mb.getAttribute("data-home-floor") === "scroll" ? Math.min(h, availH) : h); };
  door.getBoundingClientRect = () => rect(400, rows() * rowH * tf() - 44, 100, 44);   // the last row's door
  Object.defineProperty(door, "clientWidth", { get: () => 100, configurable: true });
  Object.defineProperty(door, "scrollWidth", { get: () => (clipAt && mb.getAttribute("data-home-rows") === clipAt ? 120 : 100), configurable: true });
  door.querySelectorAll = () => [];
  mb.querySelectorAll = (sel) => (sel === ".bigbtn" ? [door] : []);
  brand.getBoundingClientRect = () => rect(70, 0, 200, 100);
  brand.querySelectorAll = () => [];
  for (const el of [mb, brand]) { for (const k of ["scrollHeight", "clientHeight", "scrollWidth", "clientWidth"]) Object.defineProperty(el, k, { value: 10, configurable: true }); Object.defineProperty(el, "offsetHeight", { value: 100, configurable: true }); }
  ctx.getComputedStyle = () => ({ paddingLeft: "59px", paddingRight: "59px", paddingTop: "0px", paddingBottom: "20px", getPropertyValue: () => "" });
  M.fit();
  return { mb, availH };
}

test("touch floor: a cluster no tier fits at 44 px scrolls at the floor, never shrinks under it (#8337)", () => {
  // 6 rows x 60 px x the floor (100 / SIZE 120 = 0.833) = 300 px in a 263 px box: no tier fits.
  const { mb } = floorRig({ rowH: 60 });
  assert.equal(mb.getAttribute("data-home-floor"), "scroll", "the floor holds; the column scrolls");
  assert.equal(mb.style.getPropertyValue("--tf"), (100 / 120).toFixed(3), "--tf stops AT the floor: a door paints 44 px");
  assert.equal(mb.getAttribute("data-home-rows"), "6", "the shortest tier, the least to scroll");
  assert.equal(mb.style.getPropertyValue("--tf-dy"), "", "the doors below the fold do not pull the cluster up");
});

test("touch floor: the scroll tier skips one whose labels clip across (#8337)", () => {
  const { mb } = floorRig({ rowH: 60, clipAt: "6" });
  assert.equal(mb.getAttribute("data-home-floor"), "scroll");
  assert.equal(mb.getAttribute("data-home-rows"), "7", "6 clips a label, so 7 rows");
});

test("touch floor: iPhone 15 keeps a WIDTH 40 stack on the shrink path, no scroller (#8337, #5150)", () => {
  // The train red: export-w40-stack on 852x393 missed the floor (no row reflow) and scrolled.
  // Safari's 852x368 is the shortest never-scroll cell; 393 stays with it.
  const { mb, availH } = floorRig({ rowH: 60, innerH: 393, layout: "stack" });
  assert.equal(mb.getAttribute("data-home-floor"), "off", "a taller phone shrinks instead of scrolling");
  const tf = parseFloat(mb.style.getPropertyValue("--tf"));
  assert.ok(tf < 100 / 120, `--tf ${tf} drops under the floor so the column can fit`);
  assert.ok(8 * 60 * tf <= availH + 0.5, "the shrunk stack fits the box");
});

test("touch floor: a cluster that fits at the floor keeps the shrink between floor and request, no scroll (#8337)", () => {
  // 6 rows x 50 px: 300 at --tf 1 (over 263), 250 at the floor (under): the fit holds a --tf in between.
  const { mb, availH } = floorRig({ rowH: 50 });
  assert.equal(mb.getAttribute("data-home-floor"), null, "no scroll when a tier fits");
  const tf = parseFloat(mb.style.getPropertyValue("--tf"));
  assert.ok(tf >= 100 / 120 && tf < 1, `--tf ${tf} between the floor and the request`);
  assert.ok(6 * 50 * tf <= availH, "and the cluster fits the box");
});

// #9089: at the 852x368 Safari tab the home doors take 4 columns (data-home-rows=6), and that is the answer, not a
// bug. Measured in Chromium on 2026-12-07 (fresh profile, insets L59 B21): the overlay box is 339 px and 7 rows of 3
// need 355 px; a tighter 7-row tier (gaps 2 px, the Career sub-line hidden) still needed 346.5 px, because every door
// is held at the 44.2 px touch floor and only the gaps could give. 3 columns there would cost a door under 44 px or a
// shorter Continue row. Here the 852 window's 3-column grid is "" (7 rows), every row 52 px: 364 px fits 393's
// 373 px box but not the tab's 348.
test("touch floor: the 852x368 Safari tab takes 6 rows of 4 at the floor; 852x393 keeps 3 columns (#9089)", () => {
  const tab = floorRig({ rowH: 52, innerH: 368, size: 100, baseRows: 7 });
  assert.equal(tab.mb.getAttribute("data-home-rows"), "6", "6 rows of 4 columns");
  assert.equal(tab.mb.getAttribute("data-home-floor"), null, "neither scrolls nor gives up the floor");
  assert.equal(tab.mb.style.getPropertyValue("--tf"), "", "no shrink: every door paints at or above 44 px");
  const iphone = floorRig({ rowH: 52, innerH: 393, size: 100, baseRows: 7 });
  assert.equal(iphone.mb.getAttribute("data-home-rows"), null, "852x393 keeps its untiered 3 columns");
});

test("normalize(v, shape) fills missing keys from this device's ship layout, not DEFAULT (#14142 H10)", () => {
  const viewport = { innerWidth: 852, innerHeight: 393, matchMedia: q => ({ matches: q === "(pointer: coarse)" }) };
  const { M } = boot({}, { viewport });
  const wide = M.normalize({ btns: { x: 3 } }, "wide");
  assert.equal(wide.btns.x, 3);
  assert.equal(wide.btns.size, 106, "phone landscape ship size");
  assert.equal(wide.btns.width, 25, "phone landscape ship width");
  assert.equal(wide.art.size, 86);
  assert.equal(M.normalize({ btns: { x: 3 } }, "tall").btns.size, 105);
  assert.equal(M.normalize({ btns: { x: 3 } }).btns.size, 100, "no shape still reads DEFAULT");
  const tablet = boot({}, { viewport: { ...viewport, innerWidth: 1024, innerHeight: 768 } });
  assert.equal(tablet.M.normalize({ btns: { x: 3 } }, "wide").btns.size, 100);
});

test("#14985 m1: a newer title layout is shown as shipped, kept on edit/reset, and reported", () => {
  const future = { v: 3, wide: { btns: { x: 10 } }, tall: { btns: { y: -5 } } };
  const log = [];
  const { M, data, dom } = boot({ titleLayout: future }, { log });
  M.build();
  assert.equal(M.current("wide").btns.x, 0, "a newer blob reads as shipped");
  M.set({ btns: { x: 9 } });
  assert.deepEqual(plain(data.titleLayout), future, "edit does not overwrite a blob from a newer build");
  assert.equal(M.current("wide").btns.x, 0, "a refused edit still shows shipped");
  assert.equal(dom.documentElement.dataset.titleLayout, undefined, "a refused edit does not paint the requested layout");
  M.set({ btns: { x: 8 } }, "wide", true);
  assert.equal(M.commit(), false, "commit reports the newer-layout refusal");
  assert.deepEqual(plain(data.titleLayout), future, "a live commit keeps the newer blob");
  M.reset();
  assert.deepEqual(plain(data.titleLayout), future, "RESET ALL keeps the newer blob");
  M.resetShape("wide");
  assert.deepEqual(plain(data.titleLayout), future, "RESET THIS SHAPE keeps the newer blob");
  assert.equal(log.length, 1, "the refusal is logged once");
  assert.equal(log[0], "ui Title layout: stored version 3 is newer than v2; kept, edits are not saved");
  const notice = dom.byId("pm-tl-kept");
  assert.equal(notice.textContent, "The title layout was saved by a newer version and is kept.");
});

function bootPlacement(stored) {
  const log = [], said = [];
  const store = {
    value: stored,
    get: () => store.value,
    set: (_key, value) => { store.value = value; store.notify({ key: "screenPlacement" }); return true; },
    subscribe: (fn) => { store.notify = fn; },
  };
  const media = { matches: false, addEventListener: (_, fn) => { media.change = fn; } };
  const sb = {
    GameStore: { store }, matchMedia: () => media, Log: { warn: (...a) => log.push(a.join(" ")) },
    LiveRegion: { say: (msg) => said.push(msg) },
    ScreenRegions: { garage: { root: "#carsetup", regions: { panel: { selector: ".panel" } } } },
    document: {
      head: { appendChild() {} }, getElementById: () => null,
      querySelector: () => ({ currentCSSZoom: 1 }), querySelectorAll: () => [],
      createElement: () => ({ dataset: {}, remove() {} }),
      body: { getAttribute: () => "wide" },
    },
  };
  sb.window = sb;
  loadUiShape(sb);
  vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
  return { model: sb.ScreenPlacement, store, log, said };
}

test("#14985 m2: a newer screen-placement blob is kept on save and reported", () => {
  const future = { v: 2, screens: { garage: { landscape: { panel: { width: 50 } } }, "old-garage": { portrait: { panel: { x: 3 } } } } };
  const { model, store, log, said } = bootPlacement(future);
  assert.equal(model.save("garage", "landscape", { panel: { width: 60 } }), false, "save refuses a newer blob");
  assert.deepEqual(plain(store.value), future, "the stored v2 blob is unchanged");
  assert.equal(log.length, 1, "the refusal is reported once");
  assert.equal(log[0], "ui Screen placement: stored version 2 is newer than v1; kept, edits are not saved");
  assert.equal(said.length, 1, "the player is told the newer layout is kept");
  assert.equal(said[0], "The screen layout was saved by a newer version and is kept.");
  assert.equal(model.keptLayoutNotice(), "The screen layout was saved by a newer version and is kept.");
});

function bootArranger({ save, keptLayoutNotice, stored } = {}) {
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
  const said = [];
  const drafts = { landscape: {}, portrait: {} };
  const win = {
    addEventListener: events.addEventListener, removeEventListener: events.removeEventListener,
    setTimeout: (fn) => { win._timeout = fn; return 1; },
    ScreenRegions: { career: { root: "#career", label: "Career", regions: { calendar: { selector: "#calendar", label: "Calendar" } } } },
    ScreenPlacement: {
      fieldValue: (_prop, value) => value,
      orientation: () => "landscape",
      read: (id, dir) => stored ? {} : drafts[dir],
      save: save || ((id, dir, map) => { drafts[dir] = plain(map); return true; }),
      keptLayoutNotice,
      resetLegacy: () => true,
      apply() {},
    },
    LiveRegion: { say: (msg) => said.push(msg) },
  };
  if (stored) {
    const store = { value: stored, get: () => store.value, set: (_k, v) => { store.value = v; return true; }, subscribe() {} };
    const media = { matches: false, addEventListener() {} };
    const sb = {
      GameStore: { store }, matchMedia: () => media, Log: { warn() {} },
      LiveRegion: win.LiveRegion,
      ScreenRegions: { career: { root: "#career", regions: { calendar: { selector: "#calendar" } } } },
      document: {
        head: { appendChild() {} }, getElementById: () => null,
        querySelector: () => ({ currentCSSZoom: 1 }), querySelectorAll: () => [],
        createElement: () => ({ dataset: {}, remove() {} }),
        body: { getAttribute: () => "wide" },
      },
    };
    sb.window = sb;
    loadUiShape(sb);
    vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
    win.ScreenPlacement = sb.ScreenPlacement;
    win._store = store;
  }
  dom.document.createElement = ((create) => (tag) => {
    const el = create(tag);
    if (tag === "dialog") Object.assign(el, { showModal() {}, close() {}, setPointerCapture() {} });
    return el;
  })(dom.document.createElement.bind(dom.document));
  const arrangerCtx = loadDom({
    window: win, document: dom.document, innerWidth: 1000, innerHeight: 500,
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { win._frame = fn; return 1; }, cancelAnimationFrame() {},
    setTimeout: win.setTimeout,
  });
  vm.runInContext(read("js/ui/screen-arranger.js"), arrangerCtx, { filename: absSrc("js/ui/screen-arranger.js") });
  return { dom, root, win, said, invoker };
}

function applyMovedCalendar(rig) {
  assert.equal(rig.win.ScreenArranger.open("career", rig.invoker), true);
  const dialog = rig.dom.document.querySelector("#screen-arranger");
  const pointer = (type, px) => rig.dom.dispatch(dialog, {
    type, pointerId: 7, isPrimary: true, button: 0, clientX: px, clientY: 50,
  });
  pointer("pointerdown", 50);
  pointer("pointermove", 100);
  if (rig.win._frame) rig.win._frame();
  pointer("pointerup", 100);
  dialog.querySelectorAll("button").find((el) => el.textContent === "Apply").click();
}

test("#14985: a refused screen save for a newer blob shows the kept-layout notice, not a storage failure", () => {
  const future = { v: 2, screens: { career: { landscape: { calendar: { x: 4 } } } } };
  const rig = bootArranger({ stored: future });
  applyMovedCalendar(rig);
  const notice = [...rig.root.querySelectorAll("p")].find((el) => el.getAttribute("role") === "status");
  assert.ok(notice, "the player sees a status notice after Apply");
  assert.equal(notice.textContent, "The screen layout was saved by a newer version and is kept.");
  assert.equal(rig.said.at(-1), "The screen layout was saved by a newer version and is kept.");
  assert.deepEqual(plain(rig.win._store.value), future, "the newer blob stays in the store");
  assert.notEqual(notice.textContent, "Layout applied for this session. Device storage is unavailable.");
});

test("#14985: a screen save that fails for storage still reports unavailable device storage", () => {
  const rig = bootArranger({ save: () => false, keptLayoutNotice: () => "" });
  applyMovedCalendar(rig);
  const notice = [...rig.root.querySelectorAll("p")].find((el) => el.getAttribute("role") === "status");
  assert.ok(notice, "the player sees a status notice after Apply");
  assert.equal(notice.textContent, "Layout applied for this session. Device storage is unavailable.");
});
