/* pause-opts — APPEARANCE › PAUSE MENU (LAYOUT / SIDE / BACKGROUND / CONFIRM
 * QUIT) and the two-press confirm on QUIT TO MENU / RESTART RACE. Runs the
 * REAL module in node:vm over a mini DOM, and index.html's REAL inline boot
 * script against the same stored values, so the first paint and every later
 * answer cannot disagree.
 *
 * Run: node --test tests/unit/pause-opts.test.mjs */
import { cssRules } from "../helpers/css-rules.mjs";
import { readCssSource } from "../helpers/css-source.mjs";
import { unnestCss } from "./css-flat.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

/* The real SettingRow.schemaValues over the real SPEC (#7923 m19): the stub rows take the
   options the shipped menu takes from SettingsExport.SPEC's oneOf. */
const schemaValues = (() => {
  const c = withM4({ Object, Array, String, Number, Math, JSON, Map, Set, Error, document: {} });
  c.window = c;
  for (const f of ["js/ui/setting-row.js", "js/ui/settings-export.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var"), c, { filename: absSrc(f) });
  const M = vm.runInContext("SettingRow", c);
  return (k, names) => JSON.parse(JSON.stringify(M.schemaValues(k, names)));
})();


const FILE = "js/ui/pause-opts.js";
const SRC = fs.readFileSync(path.join(ROOT, FILE), "utf8").replace(/^const\b/gm, "var");
const SHELL = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const COMP = unnestCss(readCssSource("css/components.css"));   // #9289 m2: the pause-compact rules are nested
const EXPORT = fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8");
const MANIFEST = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
const GAME = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");

function button(id, text, listenerSink) {
  const attrs = new Map();
  const cls = new Set();
  return {
    id, textContent: text, disabled: false, hidden: false,
    classList: {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    closest(sel) { return sel.split(",").map((s) => s.trim()).includes("#" + id) ? this : null; },
    click() {
      let stopped = false;
      const ts = performance.now();
      const ev = {
        type: "click", target: this, isTrusted: false, detail: 1, timeStamp: ts,
        stopImmediatePropagation() { stopped = true; },
        stopPropagation() { stopped = true; },
        preventDefault() {},
      };
      for (const l of listenerSink) if (l.type === "click" && l.capture) l.fn(ev);
      if (!stopped && !this.disabled) listenerSink._handled?.push(this.id);
    },
  };
}

function load({ stored = {}, readyState = "complete", looks = null, secondary = null, modalShield = null, liveRegion = null, pauseTree = false } = {}) {
  const timers = new Map();
  let nextTimer = 1;
  const written = {};
  const wired = new Map();
  const painted = [];
  const observers = [];
  const html = { dataset: {} };
  const listeners = [];
  const winListeners = [];
  listeners._handled = null;
  const quit = button("pm-quit", "QUIT TO MENU", listeners);
  const restart = button("pm-restart", "RESTART RACE", listeners);
  const resume = button("pm-resume", "RESUME", listeners);
  const pausemenu = {
    id: "pausemenu", hidden: false,
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
  };
  const summary = { textContent: "PAUSE MENU · SHIPPED" };
  const bodyKids = [];
  const pauseBody = {
    id: "pm-pausemenu-body", dataset: {},
    appendChild(el) { bodyKids.push(el); return el; },
  };
  const ids = new Map([["pausemenu", pausemenu], ["pm-pausemenu-sum", summary],
    ["pm-pausemenu-body", pauseBody],
    ["pm-quit", quit], ["pm-restart", restart], ["pm-resume", resume], ["pausebtn", button("pausebtn", "Pause")]]);
  let sheetBody = null, tray = null;
  if (pauseTree) {
    const node = (id) => {
      const n = { id, children: [], dataset: {},
        appendChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); this.children.push(c); return c; },
        contains(el) { return el === this || this.children.some((c) => c === el || (c.contains && c.contains(el))); },
      };
      ids.set(id, n);
      return n;
    };
    sheetBody = { className: "sheet-body pane stack", dataset: {}, children: [],
      appendChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); this.children.push(c); return c; },
      contains(el) { return el === this || this.children.some((c) => c === el || (c.contains && c.contains(el))); },
    };
    tray = node("pm-quick-doors");
    for (const id of ["pm-race-context", "pm-resume", "pm-restart", "pm-settings"]) sheetBody.appendChild(id === "pm-resume" ? resume : id === "pm-restart" ? restart : node(id));
    sheetBody.appendChild(tray);
    for (const id of ["pm-standings", "pm-skip-results"]) sheetBody.appendChild(node(id));
    sheetBody.appendChild(quit);
    for (const id of ["pm-now-card", "pm-build"]) sheetBody.appendChild(node(id));
    pausemenu.querySelector = (sel) => (sel === ".sheet-body" ? sheetBody : null);
  }
  const document = {
    readyState, documentElement: html, _handlers: {},
    getElementById: (id) => ids.get(id) || null,
    createElement: (tag) => {
      const el = { tagName: String(tag).toUpperCase(), children: [], attrs: {},
        className: "", id: "", textContent: "",
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
      };
      return el;
    },
    addEventListener(ev, fn) { this._handlers[ev] = fn; },
  };
  let now = 1_000_000;
  const built = [];
  const ctx = vm.createContext({
    Math, console, Object, Array, JSON, String, Number,
    Date: { now: () => now },
    performance: { now: () => now },
    GameStore: { store: {
      get: (k, d) => (k in stored ? stored[k] : d),
      set: (k, v) => { written[k] = v; stored[k] = v; },
    } },
    SettingRow: {
      build: (id, label, values) => {
        const row = { id, label, values };
        const sel = { id: id + "-sel", setAttribute() {} };
        const builtRow = { row, label: { id: id + "-label" }, sel, prev: {}, next: {} };
        built.push(builtRow);
        ids.set(id, row);
        return builtRow;
      },
      wire: (host, spec) => {
        const id = typeof host === "string" ? host : (host && host.id);
        wired.set(id, spec);
      },
      paint: (id, v) => painted.push([id, v]),
      schemaValues,
      fromSchema(k, id, label) { const values = schemaValues(k); return Object.assign(this.build(id, label, values), { values }); },
    },
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    MutationObserver: function (fn) {
      const o = { fn, opts: null, observe(_el, opts) { o.opts = opts; observers.push(o); }, disconnect() {} };
      return o;
    },
    document,
  });
  // ScreenLooks loads AFTER pause-opts.js, so a stub is installed after eval
  // too — the module must read it at call time, never capture it.
  if (secondary) ctx.InputHoldButtons = secondary;
  if (modalShield) ctx.TopModal = modalShield;
  if (liveRegion) ctx.LiveRegion = liveRegion;
  loadDom(ctx);   // the QUIT/RESTART arm is a Dom.armSlot (#9576 m1)
  document.defaultView = {
    addEventListener(type, fn, capture) { winListeners.push({ type, fn, capture, win: true }); },
  };
  if (!document.querySelector) document.querySelector = () => null;
  vm.runInContext(SRC, ctx, { filename: absSrc(FILE) });
  if (looks) ctx.ScreenLooks = looks;
  // A click as the browser dispatches it: capture listeners on #pausemenu
  // first; unless one stopped it, the button's own handler (js/game.js) runs.
  const handled = [];
  listeners._handled = handled;
  function press(btn, extra = {}) {
    let stopped = false, prevented = false;
    const ev = {
      type: "click", target: btn, timeStamp: now, ...extra,
      stopImmediatePropagation() { stopped = true; },
      stopPropagation() { stopped = true; },
      preventDefault() { prevented = true; },
    };
    for (const l of listeners) if (l.type === "click" && l.capture) l.fn(ev);
    if (!stopped && !btn.disabled) handled.push(btn.id);
    return { stopped, prevented };
  }
  function pointerDown(btn, extra = {}) {
    const ev = {
      type: "pointerdown", target: btn, pointerType: "touch", button: 0, isTrusted: true,
      timeStamp: now, ...extra,
    };
    document._handlers.pointerdown(ev);
  }
  function pointerUp(btn, extra = {}) {
    const ev = {
      type: "pointerup", target: btn, pointerType: "touch", button: 0, isTrusted: true, ...extra,
    };
    for (const l of listeners) if (l.type === "pointerup" && l.capture) l.fn(ev);
  }
  return {
    M: vm.runInContext("PauseOpts", ctx),
    html, written, wired, painted, observers, timers, listeners, winListeners, document, pausemenu, summary,
    pauseBody, bodyKids, built,
    quit, restart, resume, press, pointerDown, pointerUp, handled, sheetBody, tray,
    advance: (ms) => { now += ms; },
    runTimers: () => { for (const t of [...timers.values()]) t.fn(); timers.clear(); },
  };
}

// index.html's inline boot script — the FIRST answer, before any module runs.
function bootStamp(stored) {
  const m = SHELL.match(/<script>\s*\(function \(\) \{\s*\/\/ html\[data-motion\][\s\S]*?<\/script>/);
  assert.ok(m, "the inline first-paint script is in the shell");
  const body = m[0].replace(/^<script>/, "").replace(/<\/script>$/, "");
  const dataset = {};
  const ls = new Map(Object.entries(stored).map(([k, v]) => ["apex26." + k, JSON.stringify(v)]));
  vm.runInNewContext(body, {
    JSON,
    localStorage: makeStorage(ls),
    window: { matchMedia: () => ({ matches: false }) },
    matchMedia: () => ({ matches: false }),
    document: { documentElement: { dataset }, body: null },
  });
  return dataset;
}
const pauseAttrs = (ds) => Object.fromEntries(Object.entries(ds).filter(([k]) => k.startsWith("pause")));

test("shell declares the PAUSE MENU fold shell; rows mount via SettingRow.build", () => {
  assert.match(SHELL, /<details id="pm-pausemenu" class="pm-renderer-sub">/);
  assert.match(SHELL, /id="pm-pausemenu-sum">PAUSE MENU · SHIPPED</);
  assert.match(SHELL, /id="pm-pausemenu-body"[^>]*aria-label="Pause menu"/);
  // Rows and the fold help are NOT static shell — pause-opts mounts them
  // (shellNodes absorb). Peer fold of four help lines into one stays as JS.
  for (const id of ["pm-pauselayout", "pm-pauseside", "pm-pausedim", "pm-pauseconfirm"]) {
    assert.doesNotMatch(SHELL, new RegExp(`id="${id}"`), id + " stays out of the shell");
  }
  assert.doesNotMatch(SHELL, /id="pm-pausemenu-help"/);
  // Placed after GENERAL and before the TITLE SCREEN fold, inside APPEARANCE.
  const at = (s) => SHELL.indexOf(s);
  assert.ok(at('id="pm-general"') < at('id="pm-pausemenu"'));
  assert.ok(at('id="pm-pausemenu"') < at('id="pm-titlescreen"'));
  assert.ok(at('id="pm-panel-appearance"') < at('id="pm-pausemenu"'));
});

test("defaults: GRID / CENTRE / FULL / confirm ON, no data-pause-* and SHIPPED", () => {
  const { M, html, summary } = load({ readyState: "loading" });
  assert.equal(M.layoutMode(), "grid");
  assert.equal(M.sideMode(), "centre");
  assert.equal(M.dimMode(), "full");
  assert.equal(M.confirmMode(), "on");
  assert.equal(M.menuMode(), "standard");
  assert.equal(M.shipped(), true);
  assert.deepEqual(pauseAttrs(html.dataset), {});
  assert.equal(summary.textContent, "PAUSE MENU · SHIPPED");
});

test("stored values stamp html[data-pause-*]; garbage reads as the shipped answer", () => {
  const { html, M } = load({ stored: { pauseLayout: "list", pauseSide: "right", pauseDim: "soft" } });
  assert.deepEqual(pauseAttrs(html.dataset), { pauseLayout: "list", pauseSide: "right", pauseDim: "soft" });
  assert.equal(M.shipped(), false);
  assert.equal(load({ stored: { pauseDim: "off", pauseSide: "left" } }).html.dataset.pauseDim, "off");
  const junk = load({ stored: { pauseLayout: "tiles", pauseSide: 3, pauseDim: "neon", pauseConfirm: "maybe" } });
  assert.deepEqual(pauseAttrs(junk.html.dataset), {});
  assert.equal(junk.M.confirmMode(), "on");
  assert.equal(junk.M.shipped(), true);
});

test("boot parity: index.html's inline stamp matches the module for every answer", () => {
  const cases = [
    {},
    { pauseLayout: "list" }, { pauseLayout: "grid" }, { pauseLayout: "tiles" },
    { pauseLayout: "compact" }, { pauseLayout: "wide" }, { pauseLayout: "sidebar" },
    { pauseLayout: "sidebar", pauseSide: "right" }, { pauseLayout: "wide", pauseDim: "soft" },
    { pauseSide: "left" }, { pauseSide: "right" }, { pauseSide: "centre" }, { pauseSide: "top" },
    { pauseDim: "soft" }, { pauseDim: "off" }, { pauseDim: "full" }, { pauseDim: 0 },
    { pauseLayout: "list", pauseSide: "left", pauseDim: "off", pauseConfirm: "off" },
  ];
  for (const stored of cases) {
    const boot = pauseAttrs(bootStamp(stored));
    const mod = pauseAttrs(load({ stored: { ...stored } }).html.dataset);
    assert.deepEqual(boot, mod, JSON.stringify(stored));
  }
});

test("rows mount, wire and round-trip every key; the summary follows", () => {
  const { wired, written, html, summary, M, built, bodyKids, pauseBody } = load();
  assert.equal(pauseBody.dataset.pauseRowsMounted, "1");
  assert.equal(built.length, 5);
  assert.ok(bodyKids.length >= 6, "fold help + five rows");
  assert.equal(bodyKids[0] && bodyKids[0].id, "pm-pausemenu-help");
  assert.deepEqual([...wired.keys()].sort(), ["pm-pauseconfirm", "pm-pausedim", "pm-pauselayout", "pm-pausemenu-order", "pm-pauseside"]);
  assert.deepEqual(JSON.parse(JSON.stringify(wired.get("pm-pauseside").values)), [["centre", "CENTRE"], ["left", "LEFT"], ["right", "RIGHT"]]);
  wired.get("pm-pauselayout").write("list");
  assert.equal(written.pauseLayout, "list");
  assert.equal(html.dataset.pauseLayout, "list");
  assert.equal(summary.textContent, "PAUSE MENU · CUSTOM");
  wired.get("pm-pauseside").write("left");
  assert.equal(html.dataset.pauseSide, "left");
  wired.get("pm-pausedim").write("off");
  assert.equal(html.dataset.pauseDim, "off");
  wired.get("pm-pauseconfirm").write("off");
  assert.equal(written.pauseConfirm, "off");
  assert.equal(M.confirmMode(), "off");
  M.setLayout("grid"); M.setSide("centre"); M.setDim("full"); M.setConfirm("on");
  assert.deepEqual(pauseAttrs(html.dataset), {}, "back to shipped writes no attribute");
  assert.equal(summary.textContent, "PAUSE MENU · SHIPPED");
  assert.equal(M.setDim("purple"), "full", "an unknown answer stores the shipped one");
});

test("wiring waits for DOMContentLoaded while deferred scripts still run", () => {
  const { wired, listeners, document } = load({ readyState: "interactive" });
  assert.equal(wired.size, 0);
  assert.equal(listeners.length, 0);
  document._handlers.DOMContentLoaded();
  assert.equal(wired.size, 5);
  assert.equal(listeners.filter((l) => l.type === "click" && l.capture === true).length, 1, "ONE capture-phase listener on #pausemenu");
  assert.equal(typeof document._handlers.pointerdown, "function");
  assert.equal(listeners.filter((l) => l.type === "pointerup" && l.capture === true).length, 1, "ONE capture-phase pointerup on #pausemenu");
});

test("CONFIRM QUIT: the first press arms, the second runs the game's handler", () => {
  const { press, handled, quit, M } = load();
  const first = press(quit);
  assert.ok(first.stopped, "unarmed press never reaches js/game.js");
  assert.deepEqual(handled, []);
  assert.equal(quit.textContent, "TAP AGAIN");
  assert.ok(quit.classList.contains("armed"));
  assert.equal(quit.getAttribute("aria-label"), "Confirm: quit to menu");
  assert.ok(M.isArmed("pm-quit"));
  const second = press(quit);
  assert.ok(!second.stopped);
  assert.deepEqual(handled, ["pm-quit"]);
  assert.equal(quit.textContent, "QUIT TO MENU", "label restored the moment it commits");
  assert.ok(!quit.classList.contains("armed"));
  assert.equal(quit.getAttribute("aria-label"), null);
});

test("arming QUIT or RESTART is announced, not only a label swap on the focused button (#7497 row 11)", () => {
  const said = [];
  const { press, quit, restart } = load({ liveRegion: { say: (t, k) => said.push([t, k]) } });
  press(quit);
  assert.deepEqual(said, [["Confirm: quit to menu. Press again.", "save"]]);
  press(restart);
  assert.deepEqual(said[1], ["Confirm: restart race. Press again.", "save"]);
  press(restart);
  assert.equal(said.length, 2, "the confirming press commits; it announces no new arm");
});
test("RESTART arms the same way; arming one button disarms the other", () => {
  const { press, handled, quit, restart } = load();
  press(quit);
  press(restart);
  assert.equal(restart.textContent, "TAP AGAIN");
  assert.equal(restart.getAttribute("aria-label"), "Confirm: restart race");
  assert.equal(quit.textContent, "QUIT TO MENU", "QUIT disarmed");
  assert.ok(!quit.classList.contains("armed"));
  press(quit);
  assert.deepEqual(handled, [], "a press on the OTHER button re-arms, never commits");
  press(quit);
  assert.deepEqual(handled, ["pm-quit"]);
  assert.equal(restart.textContent, "RESTART RACE");
});

test("the arm expires on ARM_MAX_MS wall-clock idle (setTimeout, not rAF)", () => {
  const { press, handled, quit, timers, advance, runTimers, M } = load();
  assert.equal(M.ARM_MAX_MS, 5000);
  press(quit);
  assert.equal(quit.textContent, "TAP AGAIN");
  assert.equal(timers.size, 1, "one wall-clock expiry timer");
  advance(4999);
  assert.equal(quit.textContent, "TAP AGAIN");
  runTimers();
  assert.equal(quit.textContent, "QUIT TO MENU");
  assert.ok(!quit.classList.contains("armed"));
  assert.deepEqual(handled, []);
});

test("hiding the pause card disarms; resume and Escape drop the arm and pass through", () => {
  const { press, handled, quit, resume, pausemenu, observers, document, M } = load();
  press(quit);
  const mo = observers[0];
  assert.deepEqual(JSON.parse(JSON.stringify(mo.opts.attributeFilter)), ["hidden"]);
  pausemenu.hidden = true; mo.fn();
  assert.equal(quit.textContent, "QUIT TO MENU");
  assert.ok(!quit.classList.contains("armed"));
  assert.ok(!press(resume).stopped);
  assert.deepEqual(handled, ["pm-resume"]);
  pausemenu.hidden = false;
  press(quit);
  assert.ok(M.isArmed("pm-quit"));
  press(resume);
  assert.equal(quit.textContent, "QUIT TO MENU", "RESUME is another option: the arm drops");
  assert.deepEqual(handled, ["pm-resume", "pm-resume"]);
  press(quit);
  document._handlers.keydown({ key: "Escape" });
  assert.ok(!M.isArmed("pm-quit"), "Escape disarms while the card is open");
  assert.equal(quit.textContent, "QUIT TO MENU");
});

test("a disabled RESTART (multiplayer) is never armed; CONFIRM OFF passes straight through", () => {
  const a = load();
  a.restart.disabled = true;
  assert.ok(!a.press(a.restart).stopped);
  assert.equal(a.restart.textContent, "RESTART RACE");
  assert.ok(!a.restart.classList.contains("armed"));
  const b = load({ stored: { pauseConfirm: "off" } });
  assert.ok(!b.press(b.quit).stopped);
  assert.deepEqual(b.handled, ["pm-quit"]);
  assert.equal(b.quit.textContent, "QUIT TO MENU");
  // Turning it OFF while armed drops the arm at once.
  const c = load();
  c.press(c.quit);
  c.M.setConfirm("off");
  assert.ok(!c.quit.classList.contains("armed"));
});

// UI hunt 2026-10-29 #1: a 175 ms thumb double tap sent both presses to #pm-quit.
test("a real press younger than ARM_MIN_MS on the wall clock is the same double tap: swallowed, still armed", () => {
  const { press, handled, quit, advance, M } = load();
  const tap = { isTrusted: true, detail: 1 };
  assert.equal(M.ARM_MIN_MS, 350);
  assert.equal(M.armAge(), Infinity, "nothing armed");
  press(quit, tap);
  advance(175);
  assert.equal(M.armAge(), 175);
  assert.ok(press(quit, tap).stopped, "the double tap's second click never reaches the game's handler");
  assert.deepEqual(handled, []);
  assert.ok(M.isArmed("pm-quit"), "the arm stays up");
  advance(200);
  assert.ok(!press(quit, tap).stopped, "a deliberate second tap commits");
  assert.deepEqual(handled, ["pm-quit"]);
  // Keyboard activation (detail 0) and a script's el.click() (untrusted) are never ghosts.
  for (const ev of [{ isTrusted: true, detail: 0 }, { isTrusted: false, detail: 1 }]) {
    const r = load();
    r.press(r.restart, ev);
    assert.ok(!r.press(r.restart, ev).stopped);
    assert.deepEqual(r.handled, ["pm-restart"]);
  }
});

test("late-handled taps: wall clock confirms after input lag; event timeStamp ghost does not block", () => {
  const tap = { isTrusted: true, detail: 1 };
  const TS0 = 50_000;
  // (1) tap 2 handled late (wall) with a young event timeStamp still confirms
  {
    const { press, handled, quit, advance } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    advance(2000);
    assert.ok(!press(quit, { ...tap, timeStamp: TS0 + 10 }).stopped);
    assert.deepEqual(handled, ["pm-quit"]);
  }
  // (2) six seconds of wall time expires the arm before confirm
  {
    const { press, handled, quit, advance, timers } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    advance(6000);
    for (const t of [...timers.values()]) t.fn(); timers.clear();
    assert.equal(quit.textContent, "QUIT TO MENU");
    assert.ok(press(quit, { ...tap, timeStamp: TS0 + 6000 }).stopped, "re-arms after expiry");
    assert.equal(quit.textContent, "TAP AGAIN");
    assert.deepEqual(handled, []);
  }
  // (3) two taps 150 ms apart on the wall stay a ghost double tap
  {
    const { press, handled, quit, advance, M } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    advance(150);
    assert.ok(press(quit, { ...tap, timeStamp: TS0 + 150 }).stopped);
    assert.deepEqual(handled, []);
    assert.ok(M.isArmed("pm-quit"));
  }
  // (4) wall age past ARM_MIN_MS confirms even when event timeStamps look like a ghost
  {
    const { press, handled, quit, advance } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    advance(400);
    assert.ok(!press(quit, { ...tap, timeStamp: TS0 + 5 }).stopped);
    assert.deepEqual(handled, ["pm-quit"]);
    assert.equal(quit.textContent, "QUIT TO MENU");
  }
});

test("QF: both taps handled in ONE late batch (stalled main thread): 400 ms real gap confirms", () => {
  const TS0 = 50_000;
  const h = load();
  h.pointerDown(h.quit, { timeStamp: TS0 });
  h.pointerUp(h.quit, { timeStamp: TS0 });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  assert.equal(h.quit.textContent, "TAP AGAIN");
  h.advance(3);
  h.pointerDown(h.quit, { timeStamp: TS0 + 400 });
  h.pointerUp(h.quit, { timeStamp: TS0 + 400 });
  h.press(h.quit, { isTrusted: true, detail: 2, timeStamp: TS0 + 400 });
  assert.deepEqual(h.handled, ["pm-quit"], "a deliberate 400 ms second tap quits even when handled late");
});

test("QF: tap 2 handled after a >5 s stall but only 400 ms after tap 1 confirms (no silent re-arm)", () => {
  const TS0 = 50_000;
  const h = load();
  h.pointerDown(h.quit, { timeStamp: TS0 });
  h.pointerUp(h.quit, { timeStamp: TS0 });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  h.advance(6000);
  h.pointerDown(h.quit, { timeStamp: TS0 + 400 });
  h.pointerUp(h.quit, { timeStamp: TS0 + 400 });
  h.press(h.quit, { isTrusted: true, detail: 2, timeStamp: TS0 + 400 });
  assert.deepEqual(h.handled, ["pm-quit"]);
});

function flushConfirmTimers(h) {
  for (const t of [...h.timers.values()]) if (t.ms === 0) t.fn();
}

test("stalled flush: a 401 ms pointerdown gap confirms when click stamps collapse and the second click never arrives", () => {
  const h = load();
  const T = 155326;
  h.pointerDown(h.quit, { timeStamp: T });
  h.advance(2);
  h.pointerDown(h.quit, { timeStamp: T + 401 });
  h.advance(2);
  h.pointerUp(h.quit, { timeStamp: T + 1994 });
  h.advance(1);
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: T + 1994 });
  h.advance(4);
  h.pointerUp(h.quit, { timeStamp: T + 1995 });
  assert.deepEqual(h.handled, [], "the missing native click has not quit yet");
  assert.equal(h.quit.textContent, "QUIT TO MENU", "pointerup disarms while it waits for the click");
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, ["pm-quit"], "the fallback click quits once");
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, ["pm-quit"], "the fallback does not quit twice");
});

test("stalled flush: a 200 ms pointerdown gap stays a ghost when the wall clock collapses", () => {
  const h = load();
  const T = 155326;
  h.pointerDown(h.quit, { timeStamp: T });
  h.advance(2);
  h.pointerDown(h.quit, { timeStamp: T + 200 });
  h.advance(2);
  h.pointerUp(h.quit, { timeStamp: T + 1994 });
  h.advance(1);
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: T + 1994 });
  h.advance(4);
  h.pointerUp(h.quit, { timeStamp: T + 200 });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: T + 200 });
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, []);
  assert.ok(h.M.isArmed("pm-quit"));
  assert.equal(h.quit.textContent, "TAP AGAIN");
});

test("pointerdown clocks: 400 ms confirms on the trusted click and the fallback timer does not second-quit", () => {
  const h = load();
  const T = 10000;
  h.pointerDown(h.quit, { timeStamp: T });
  h.pointerUp(h.quit, { timeStamp: T });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: T });
  h.advance(400);
  h.pointerDown(h.quit, { timeStamp: T + 400 });
  h.pointerUp(h.quit, { timeStamp: T + 400 });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: T + 400 });
  assert.deepEqual(h.handled, ["pm-quit"]);
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, ["pm-quit"]);
});

test("QF: a real thumb double tap (150 ms event gap) handled late is still swallowed", () => {
  const TS0 = 50_000;
  const h = load();
  h.pointerDown(h.quit, { timeStamp: TS0 });
  h.pointerUp(h.quit, { timeStamp: TS0 });
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  h.advance(2);
  h.pointerDown(h.quit, { timeStamp: TS0 + 150 });
  h.pointerUp(h.quit, { timeStamp: TS0 + 150 });
  assert.ok(h.press(h.quit, { isTrusted: true, detail: 2, timeStamp: TS0 + 150 }).stopped);
  assert.deepEqual(h.handled, []);
  assert.ok(h.M.isArmed("pm-quit"));
});

test("pointerup confirms an armed guarded button once wall age passes ARM_MIN_MS", () => {
  const h = load();
  h.press(h.quit);
  h.advance(400);
  h.pointerDown(h.quit);
  h.pointerUp(h.quit);
  h.press(h.quit, { isTrusted: true, detail: 1 });
  assert.deepEqual(h.handled, ["pm-quit"]);
});

test("one tap only arms; pointerup plus native click never double-quits or re-arms", () => {
  const h = load();
  h.press(h.quit, { isTrusted: true, detail: 1 });
  assert.equal(h.quit.textContent, "TAP AGAIN");
  assert.deepEqual(h.handled, []);
  h.advance(400);
  h.pointerDown(h.quit, { isTrusted: true });
  h.pointerUp(h.quit, { isTrusted: true });
  h.press(h.quit, { isTrusted: true, detail: 1 });
  assert.deepEqual(h.handled, ["pm-quit"], "exactly one quit handler from pointerup + native click");
  assert.equal(h.quit.textContent, "QUIT TO MENU");
  assert.ok(!h.M.isArmed("pm-quit"));
  h.press(h.quit, { isTrusted: true, detail: 1 });
  assert.equal(h.quit.textContent, "TAP AGAIN", "next deliberate tap re-arms only");
  assert.deepEqual(h.handled, ["pm-quit"]);
});

test("b0b89dc: a 15.5 s stall keeps TAP AGAIN until ARM_MAX_MS then disarms; late confirm still works", () => {
  const tap = { isTrusted: true, detail: 1 };
  const TS0 = 50_000;
  {
    const { press, handled, quit, advance, timers, M } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    assert.equal(quit.textContent, "TAP AGAIN");
    assert.equal(timers.size, 1);
    advance(15_500);
    for (const t of [...timers.values()]) t.fn(); timers.clear();
    assert.equal(quit.textContent, "QUIT TO MENU", "wall expiry clears a stuck arm");
    assert.ok(!M.isArmed("pm-quit"));
    assert.ok(press(quit, { ...tap, timeStamp: TS0 + 15_500 }).stopped, "next tap re-arms");
    assert.deepEqual(handled, []);
  }
  {
    const { press, handled, quit, pausemenu, observers } = load();
    press(quit, { ...tap, timeStamp: TS0 });
    pausemenu.hidden = true;
    observers[0].fn();
    pausemenu.hidden = false;
    assert.equal(quit.textContent, "QUIT TO MENU");
    assert.ok(press(quit, { ...tap, timeStamp: TS0 + 20_000 }).stopped, "after close/reopen the tap re-arms");
    assert.equal(quit.textContent, "TAP AGAIN");
    assert.deepEqual(handled, []);
  }
});

test("js/game.js keeps its handlers and the multiplayer restart guard untouched", () => {
  assert.match(GAME, /\$\("pm-quit"\)\.onclick = \(\) => quitToMenu\(\);/);
  assert.match(GAME, /\$\("pm-restart"\)\.disabled = !!\(netPlay\.active\(\) \|\| qualiNet\.hasArmed\(\)\)/);
  // Self-wiring but for the elements other files own, which game.js hands over (#16432): these and nothing else.
  assert.equal(GAME.split("PauseOpts").length - 1, 3);
  for (const wire of ['PauseOpts.guardExit($("rotate-device"), $("rotate-exit"))', 'for (const el of [$("pm-resume"), els.workBtn]) PauseOpts.touchTap(el)', "PauseOpts.touchTap(els.endSessionBtn, (e) => els.endSessionBtn.onclick({ isTrusted: e.isTrusted, detail: 1 }))"])
    assert.ok(GAME.includes(wire), wire);
});

test("CSS: BACKGROUND feeds both scrim layers through tokens; LIST, SIDE and the armed fill", () => {
  // Shipped numbers as the fallbacks — unset, nothing moves.
  assert.match(COMP, /#pausemenu\.screen\.dim \{[^}]*var\(--pause-wash, 14%\)[^}]*rgba\(6, 6, 10, var\(--pause-scrim, 0\.58\)\)/);
  assert.match(COMP, /dialog\.screen\.dim::backdrop \{[^}]*var\(--pause-wash, 12%\)[^}]*rgba\(6, 6, 10, var\(--pause-scrim, 0\.38\)\)/);
  for (const v of ["soft", "off"]) {
    assert.match(COMP, new RegExp(`:root\\[data-pause-dim="${v}"\\] #pausemenu[ ,{]`), v + " on the card");
    assert.match(COMP, new RegExp(`:root\\[data-pause-dim="${v}"\\] #pausemenu::backdrop`), v + " on the backdrop");
  }
  // The reduced-transparency backdrop still wins: same selector, later.
  const generic = COMP.indexOf("dialog.screen.dim::backdrop {");
  const reduced = COMP.indexOf("dialog.screen.dim::backdrop { background: rgba(0, 0, 0, 0.96); }");
  assert.ok(generic > 0 && reduced > generic);
  assert.match(COMP, /:root\[data-pause-layout="list"\] #pausemenu \.sheet-body\.stack \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(COMP, /:root\[data-pause-side="left"\] #pausemenu \{ justify-items: start; \}/);
  assert.match(COMP, /:root\[data-pause-side="right"\] #pausemenu \{ justify-items: end; \}/);
  assert.match(COMP, /:is\(#pm-quit, #pm-restart\):not\(#pm-resume\)\.armed \{[^}]*var\(--armed-fill\)/);
});

test("export rows, boot keys and the load order", () => {
  for (const [k, def, oneOf] of [
    ["pauseLayout", "grid", '["grid", "list", "compact", "wide", "sidebar"]'],
    ["pauseSide", "centre", '["centre", "left", "right"]'],
    ["pauseDim", "full", '["full", "soft", "off"]'],
    ["pauseConfirm", "on", '["on", "off"]'],
    ["pauseMenu", "standard", '["standard", "grouped"]'],
  ]) {
    const row = EXPORT.match(new RegExp(`\\{ k: "${k}"[^\\n]*\\}`));
    assert.ok(row, k + " has a SPEC row");
    assert.match(row[0], /group: "appearance"/);
    assert.ok(row[0].includes(`def: "${def}"`), k + " def");
    assert.ok(row[0].includes(`oneOf: ${oneOf}`), k + " oneOf");
  }
  for (const k of ["pauseLayout", "pauseSide", "pauseDim"]) assert.ok(SHELL.includes(`apex26.${k}`), k + " in the boot script");
  assert.match(MANIFEST, /"js\/ui\/pause-opts\.js",/);
  assert.match(MANIFEST, /\["js\/core\/store\.js", "js\/ui\/pause-opts\.js"\]/);
});

test("LAYOUT: COMPACT / WIDE / SIDEBAR round-trip, stamp and read back", () => {
  const { M, html, written, wired, summary } = load();
  assert.deepEqual(JSON.parse(JSON.stringify(M.LAYOUTS)).map(([id]) => id), ["grid", "list", "compact", "wide", "sidebar"]);
  assert.deepEqual(JSON.parse(JSON.stringify(wired.get("pm-pauselayout").values)).map(([id]) => id),
    ["grid", "list", "compact", "wide", "sidebar"]);
  for (const v of ["compact", "wide", "sidebar"]) {
    assert.equal(M.setLayout(v), v);
    assert.equal(written.pauseLayout, v);
    assert.equal(html.dataset.pauseLayout, v);
    assert.equal(summary.textContent, "PAUSE MENU · CUSTOM");
    assert.equal(load({ stored: { pauseLayout: v } }).M.layoutMode(), v, v + " survives a reload");
  }
  assert.equal(M.setLayout("grid"), "grid");
  assert.equal(html.dataset.pauseLayout, undefined);
  assert.equal(summary.textContent, "PAUSE MENU · SHIPPED");
  const help = load().bodyKids[0].textContent;
  for (const w of ["COMPACT", "WIDE", "SIDEBAR"]) assert.ok(help.includes(w), "fold help names " + w);
});

test("SHIPPED composes with ScreenLooks' lookPause knobs; absent ScreenLooks reads as shipped", () => {
  let lookShipped = false;
  const looks = { PEEK_MS: 1800, isShipped: (id) => (assert.equal(id, "pause"), lookShipped), peek() {} };
  const a = load({ looks });
  assert.equal(a.M.shipped(), false, "a custom lookPause knob makes the fold CUSTOM");
  a.M.apply();
  assert.equal(a.summary.textContent, "PAUSE MENU · CUSTOM");
  lookShipped = true;
  assert.equal(a.M.shipped(), true);
  a.M.apply();
  assert.equal(a.summary.textContent, "PAUSE MENU · SHIPPED");
  // Own knob off its default still reads CUSTOM whatever ScreenLooks says.
  assert.equal(load({ looks, stored: { pauseSide: "left" } }).M.shipped(), false);
  assert.equal(load().M.shipped(), true, "no ScreenLooks global: own four decide");
});

test("every setter peeks the pause card through ScreenLooks, read at call time", () => {
  const peeks = [];
  const looks = { PEEK_MS: 1800, isShipped: () => true, peek: (id, ms) => peeks.push([id, ms]) };
  const { M } = load({ looks });
  M.setLayout("wide"); M.setSide("left"); M.setDim("soft"); M.setConfirm("off"); M.setMenu("grouped");
  assert.deepEqual(peeks, [["pause", 1800], ["pause", 1800], ["pause", 1800], ["pause", 1800], ["pause", 1800]]);
  // Without ScreenLooks the setters still work and throw nothing.
  assert.equal(load().M.setLayout("compact"), "compact");
});

test("CSS: each new LAYOUT and every lookPause knob has a rule in the pause block", () => {
  const rule = (sel) => new RegExp(sel.replace(/[[\]().*+?^$|]/g, "\\$&") + "[^{]*\\{");
  // COMPACT: three columns, chip-height doors, the info lines keep the full row.
  assert.match(COMP, /:root\[data-pause-layout="compact"\] #pausemenu \.sheet-body\.stack \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(COMP, /:root\[data-pause-layout="compact"\] #pausemenu \.sheet-body\.stack > button \{ min-height: var\(--chip-h\); \}/);
  assert.match(COMP, /:root\[data-pause-layout="compact"\] :is\(#pm-quit, #pm-standings, #pm-howto\) \{ grid-column: auto; \}/);
  // WIDE: along the bottom, one wrapping flex row.
  assert.match(COMP, /:root\[data-pause-layout="wide"\] #pausemenu \{[^}]*align-items: end/);
  assert.match(COMP, /:root\[data-pause-layout="wide"\] #pausemenu \.sheet-body\.stack \{ display: flex; flex-direction: row; flex-wrap: wrap; \}/, "WIDE is a ROW: .stack is a column flex");
  assert.match(COMP, /:root\[data-pause-layout="wide"\] :is\(#pm-now-card, #pm-build\) \{ flex-basis: 100%; \}/);
  // SIDEBAR: full height on the start edge, the end edge for SIDE RIGHT.
  assert.match(COMP, /:root\[data-pause-layout="sidebar"\] #pausemenu \{[^}]*justify-items: start;[^}]*align-items: stretch/);
  assert.match(COMP, /:root\[data-pause-layout="sidebar"\]\[data-pause-side="right"\] #pausemenu \{ justify-items: end; \}/);
  assert.match(COMP, /:root\[data-pause-layout="sidebar"\] #pausemenu \.sheet \{ height: 100%; \}/);
  // VERTICAL POSITION wins over WIDE's bottom edge: same specificity, later.
  assert.ok(COMP.indexOf(':root[data-look-pause-vpos="top"] #pausemenu') > COMP.indexOf(':root[data-pause-layout="wide"] #pausemenu {'));
  for (const sel of [
    ":root[data-look-pause-btn]", ":root[data-look-pause-w]", ":root[data-look-pause-gap]",
    ':root[data-look-pause-style="outline"]', ':root[data-look-pause-align="left"]',
    ':root[data-look-pause-vpos="top"]', ':root[data-look-pause-vpos="bottom"]',
    ':root[data-look-pause-music="hide"]', ':root[data-look-pause-build="hide"]',
  ]) assert.match(COMP, rule(sel), sel + " has a rule");
  for (const k of ["btn", "w", "gap"]) assert.ok(COMP.includes(`var(--look-pause-${k})`), k + " reads its token");
  // BUTTON HEIGHT stays off the transport squares (direct children only).
  assert.match(COMP, /:root\[data-look-pause-btn\] #pausemenu \.sheet \.sheet-body\.stack > button \{ min-height: calc\(var\(--tap-0\) \* var\(--look-pause-btn\)\); \}/);
  // OUTLINE never repaints an armed door.
  assert.match(COMP, /:root\[data-look-pause-style="outline"\] #pausemenu \.sheet-body\.stack > button:is\([^)]*\):not\(#pm-resume\):not\(\.armed\)/);
});

test("dialog backdrop animations respect the explicit in-game reduced-motion preference", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/dialog-platform.css"), "utf8"));
  const animated = rules.filter(r => r.selector.includes("::backdrop") && r.decls.has("animation"));
  // The only animated backdrop is scoped by both the OS preference and the in-game override.
  assert.deepEqual(animated.map(r => r.selector), [':root:not([data-motion="reduce"]) dialog.screen.dim[open]::backdrop'],
    "normal-motion dialogs retain their entrance animation; the in-game motion override excludes backdrops too");
  assert.ok(animated[0].context.some(c => c.includes("prefers-reduced-motion: no-preference")));
});

test("secondary PAUSE wires once and preserves trusted gesture metadata for the modal shield", () => {
  const registered = [], seen = []; let block = false;
  const h = load({ secondary: { hudTouchTap: (el, opts) => registered.push({ el, opts }) },
    modalShield: { onClickShield(e) {
      seen.push(e);
      if (block) { e.preventDefault(); e.stopImmediatePropagation(); }
    } } });
  h.M.initUI(); h.M.initUI();
  assert.equal(registered.length, 1, "pause bridge registration is idempotent");
  assert.equal(registered[0].el.id, "pausebtn");
  const source = { target: registered[0].el, isTrusted: true, clientX: 712, clientY: 44, timeStamp: 1234 };
  assert.equal(registered[0].opts.beforeActivate(source), true);
  assert.equal(seen[0].isTrusted, true); assert.equal(seen[0].target, source.target);
  assert.deepEqual([seen[0].clientX, seen[0].clientY, seen[0].timeStamp], [712, 44, 1234]);
  assert.equal(seen[0].detail, 1, "the original touch is recorded as a semantic pointer activation");
  assert.equal(seen[0].type, "click", "shield arms only when isClick is true");
  block = true;
  assert.equal(registered[0].opts.beforeActivate(source), false, "an active shield can reject the activation");
});

// B2 bug hunt (#4534): pointerup disarms, sets confirmPending and fires el.click()
// (swallowed); the browser's trusted click that follows is the confirm and clears it. When that click never comes (pointercancel,
// a click retargeted to an ancestor) the flag must not turn the NEXT pause's
// first QUIT tap into a one-tap quit.
test("a pointerup whose native click never arrives leaves no one-tap QUIT on the next pause", () => {
  const h = load();
  h.press(h.quit, { isTrusted: true, detail: 1 });
  h.advance(400);
  h.pointerDown(h.quit, { isTrusted: true });
  h.pointerUp(h.quit, { isTrusted: true });          // disarms; waits for the trusted click
  assert.deepEqual(h.handled, []);
  // …the trusted click never follows. Pause closes and reopens later.
  h.pausemenu.hidden = true; for (const o of h.observers) o.fn();
  h.pausemenu.hidden = false;
  h.advance(60_000);
  assert.ok(h.press(h.quit, { isTrusted: true, detail: 1 }).stopped, "first tap is swallowed and arms");
  assert.equal(h.quit.textContent, "TAP AGAIN");
  assert.deepEqual(h.handled, [], "one tap never quits");
});

test("a stale confirmPending expires on wall age even without a pause-hidden mutation", () => {
  const h = load();
  h.press(h.restart, { isTrusted: true, detail: 1 });
  h.advance(400);
  h.pointerDown(h.restart, { isTrusted: true });
  h.pointerUp(h.restart, { isTrusted: true });
  assert.deepEqual(h.handled, []);
  h.advance(h.M.ARM_MAX_MS + 1);
  assert.ok(h.press(h.restart, { isTrusted: true, detail: 1 }).stopped, "first tap arms, not restarts");
  assert.deepEqual(h.handled, []);
});

// A fold mounted in front of QUIT (RACE MESSAGES) plus a main-thread stall:
// the idle timer reverts the label before the queued confirm is dispatched.
// The click's own timeStamp is still inside the arm window, so it quits once.
test("arm, insert a fold before #pm-quit, click again quits exactly once", () => {
  const h = load();
  const TS0 = 50_000;
  const parent = { children: [h.quit] };
  h.quit.parentElement = parent;
  parent.insertBefore = (node, ref) => {
    const at = parent.children.indexOf(ref);
    parent.children.splice(at < 0 ? parent.children.length : at, 0, node);
  };
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  assert.equal(h.quit.textContent, "TAP AGAIN");
  const fold = { id: "pm-message-history", tagName: "DETAILS" };
  parent.insertBefore(fold, h.quit);
  assert.deepEqual(parent.children.map((n) => n.id), ["pm-message-history", "pm-quit"]);
  h.advance(6000);
  h.runTimers();
  assert.equal(h.quit.textContent, "QUIT TO MENU", "the idle timer reverts the label");
  assert.ok(!h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 + 400 }).stopped);
  assert.deepEqual(h.handled, ["pm-quit"]);
  h.press(h.quit, { isTrusted: true, detail: 1, timeStamp: TS0 + 500 });
  assert.deepEqual(h.handled, ["pm-quit"], "the queued confirm quits exactly once");
});

test("a trusted click while confirmPending is set quits once, including after the stale expiry", () => {
  const TS0 = 50_000;
  const fresh = load();
  fresh.press(fresh.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  fresh.advance(400);
  fresh.pointerDown(fresh.quit, { isTrusted: true, timeStamp: TS0 + 400 });
  fresh.pointerUp(fresh.quit, { isTrusted: true, timeStamp: TS0 + 400 });
  assert.ok(!fresh.press(fresh.quit, { isTrusted: true, detail: 1, timeStamp: TS0 + 420 }).stopped);
  assert.deepEqual(fresh.handled, ["pm-quit"]);
  const late = load();
  late.press(late.quit, { isTrusted: true, detail: 1, timeStamp: TS0 });
  late.advance(400);
  late.pointerDown(late.quit, { isTrusted: true, timeStamp: TS0 + 400 });
  late.pointerUp(late.quit, { isTrusted: true, timeStamp: TS0 + 400 });
  assert.deepEqual(late.handled, [], "the synthetic click is not the quit");
  late.advance(late.M.ARM_MAX_MS + 1);
  assert.ok(!late.press(late.quit, { isTrusted: true, detail: 1, timeStamp: TS0 + 800 }).stopped);
  assert.deepEqual(late.handled, ["pm-quit"]);
  late.press(late.quit, { isTrusted: true, detail: 1, timeStamp: TS0 + 900 });
  assert.deepEqual(late.handled, ["pm-quit"], "exactly once, even after the wall expiry");
});

test("a release from a different button, another pointer, or a cancelled press cannot quit", () => {
  const h = load();
  h.press(h.quit);
  h.advance(400);
  h.pointerDown(h.restart, { pointerId: 1 });
  h.pointerUp(h.quit, { pointerId: 1 });
  h.pointerDown(h.quit, { pointerId: 2 });
  h.pointerUp(h.quit, { pointerId: 1 });
  h.listeners.find((l) => l.type === "pointercancel").fn({ pointerId: 2 });
  h.pointerUp(h.quit, { pointerId: 2 });
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, []);
  assert.ok(h.M.isArmed("pm-quit"));
  h.pointerDown(h.quit, { pointerId: 3 });
  // The release outside the card was never delivered to the menu.
  h.pointerDown(button("outside", "Outside"), { pointerId: 3 });
  h.pointerUp(h.quit, { pointerId: 3 });
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, []);
  h.pointerDown(h.quit, { pointerId: 3 });
  h.pointerUp(h.quit, { pointerId: 3 });
  flushConfirmTimers(h);
  assert.deepEqual(h.handled, ["pm-quit"]);
});

test("landscape pause: an open fold takes the tray's full row and never stretches RESUME (#14002)", () => {
  const rules = cssRules(unnestCss(readCssSource("css/overlays.css"))), at = (sel, prop) => rules.filter((r) => sel.test(r.selector)).map((r) => r.decls.get(prop)).filter(Boolean);
  assert.deepEqual({
    tray: at(/#pausemenu #pm-quick-doors$/, "align-items"),
    open: [...at(/#pm-quick-doors > details\[open\]$/, "max-width"), ...at(/#pm-quick-doors > details\[open\]$/, "flex-basis")],
    resume: at(/details\[open\]\) #pm-resume$/, "align-self"),
  }, { tray: ["flex-start"], open: ["none", "100%"], resume: ["start"] });
});

// #16432 m2: EXIT RACE on the turn-your-phone screen ended the race on one tap.
function rotateRig(stored) {
  const sink = []; sink._handled = [];
  const exit = button("rotate-exit", "EXIT RACE", sink), controls = button("rotate-controls", "OPEN CONTROLS", sink);
  const box = button("rotate-device", "", sink);
  box.addEventListener = (type, fn, capture) => sink.push({ type, fn, capture });
  const h = load({ stored });
  h.M.guardExit(box, exit);   // js/game.js
  h.pausemenu.hidden = true;   // the rotate screen and the card never share the screen
  return { ...h, exit, controls, box, sink, left: sink._handled };
}

test("#16432: EXIT RACE on the rotate screen arms on the first tap and leaves on the second", () => {
  const { M, exit, left, advance } = rotateRig();
  exit.click();
  assert.deepEqual(left, [], "one tap never ends the race");
  assert.equal(exit.textContent, "TAP AGAIN");
  assert.equal(exit.getAttribute("aria-label"), "Confirm: exit race");
  assert.ok(M.isArmed("rotate-exit"));
  advance(400);
  exit.click();
  assert.deepEqual(left, ["rotate-exit"]);
  assert.equal(exit.textContent, "EXIT RACE");
});

test("#16432: a second EXIT RACE press whose click never arrives still leaves, once", () => {
  const { exit, sink, left, pointerDown, advance, runTimers } = rotateRig();
  const lift = (type) => { for (const l of sink) if (l.type === type && l.capture) l.fn({ type, target: exit, pointerType: "touch", button: 0, isTrusted: true }); };
  exit.click(); advance(400);
  pointerDown(exit); lift("pointercancel"); lift("pointerup"); runTimers();
  assert.deepEqual(left, [], "a cancelled press is no answer");
  exit.click(); advance(400);
  pointerDown(exit); lift("pointerup");
  assert.deepEqual(left, [], "the lift waits for its click");
  runTimers();
  assert.deepEqual(left, ["rotate-exit"]);
});

test("#16432: CONFIRM QUIT off leaves the race on the first tap", () => {
  const { exit, left } = rotateRig({ pauseConfirm: "off" });
  exit.click();
  assert.deepEqual(left, ["rotate-exit"]);
});

test("#16432: another button, the idle timer or turning the phone back drops EXIT RACE's arm", () => {
  const { M, exit, controls, box, left, observers, runTimers } = rotateRig();
  const turned = (v) => { box.setAttribute("aria-hidden", v); for (const o of observers) if (o.opts.attributeFilter.includes("aria-hidden")) o.fn(); };
  exit.click(); controls.click();
  assert.ok(!M.isArmed("rotate-exit"), "OPEN CONTROLS is another option");
  exit.click(); runTimers();
  assert.equal(exit.textContent, "EXIT RACE", "idle");
  exit.click(); turned("false");
  assert.ok(M.isArmed("rotate-exit"), "the screen is still up");
  turned("true");
  assert.ok(!M.isArmed("rotate-exit"), "the phone is sideways again");
  assert.deepEqual(left, ["rotate-controls"]);
});

// #16432 m3: a second finger gets pointer events and no click on iOS. The real hudTouchTap, a real press.
function touchRig() {
  const win = new Map();
  const on = (map) => (type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); };
  const ctx = vm.createContext({ Math, Object, Array, console, MutationObserver: class { observe() {} },
    window: { addEventListener: on(win) }, document: { hidden: false, addEventListener() {} } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/input/hold-buttons.js"), "utf8"), ctx, { filename: path.join(ROOT, "js/input/hold-buttons.js") });
  const make = (id) => {
    const evs = new Map(), calls = [];
    const el = { ...button(id, id, []), isConnected: true, calls, addEventListener: on(evs), setPointerCapture() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 44, bottom: 44 }),
      onclick(e) { calls.push(e); }, click() { el.onclick({ isTrusted: false, detail: 0 }); } };
    let at = 0;
    const send = (type, extra = {}) => {
      let stopped = false;
      const e = { type, target: el, pointerId: 2, pointerType: "touch", isPrimary: false, isTrusted: true, clientX: 20, clientY: 20, timeStamp: at += 10,
        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; }, ...extra };
      for (const fn of win.get(type) || []) fn(e);
      if (!stopped) for (const fn of evs.get(type) || []) fn(e);
      if (type === "click" && !stopped) el.onclick(e);
    };
    return Object.assign(el, { send });
  };
  return { helper: vm.runInContext("InputHoldButtons", ctx), make };
}

test("#16432: RESUME, WORK ON CAR and END SESSION act on a second finger's touch, exactly once", () => {
  for (const id of ["pm-resume", "hud-work", "hud-end-session"]) {
    const { helper, make } = touchRig(), el = make(id);
    load({ secondary: helper }).M.touchTap(el, id === "hud-end-session" ? (e) => el.onclick({ isTrusted: e.isTrusted, detail: 1 }) : undefined);
    el.send("pointerdown"); el.send("pointerup");
    assert.equal(el.calls.length, 1, id + ": no click came, and it still acts");
    el.send("click", { detail: 1 });
    assert.equal(el.calls.length, 1, id + ": the click of the same touch is not a second press");
    el.send("click", { detail: 1, timeStamp: 5000 });
    assert.equal(el.calls.length, 2, id + ": a later click is its own press");
    if (id === "hud-end-session") assert.deepEqual([el.calls[0].isTrusted, el.calls[0].detail], [true, 1], "a real press, so a double tap is still one");
  }
});

const STANDARD_PAUSE = ["pm-race-context", "pm-resume", "pm-restart", "pm-settings", "pm-quick-doors", "pm-standings", "pm-skip-results", "pm-quit", "pm-now-card", "pm-build"];
const GROUPED_PAUSE = ["pm-race-context", "pm-resume", "pm-restart", "pm-quick-doors", "pm-standings", "pm-skip-results", "pm-settings", "pm-quit", "pm-now-card", "pm-build"];
const idsOf = (body) => body.children.map((n) => n.id);

test("unset pauseMenu leaves the shipped Pause order; Grouped puts the race actions together", () => {
  const h = load({ pauseTree: true });
  assert.equal(h.M.menuMode(), "standard");
  assert.deepEqual(idsOf(h.sheetBody), STANDARD_PAUSE);
  assert.equal(h.sheetBody.dataset.pauseMenu, undefined);
  h.M.setMenu("grouped");
  assert.equal(h.M.menuMode(), "grouped");
  assert.deepEqual(idsOf(h.sheetBody), GROUPED_PAUSE);
  assert.equal(h.sheetBody.dataset.pauseMenu, "grouped");
  const seen = idsOf(h.sheetBody);
  assert.equal(new Set(seen).size, seen.length, "every original id once");
  for (const id of STANDARD_PAUSE) assert.equal(seen.filter((x) => x === id).length, 1, id);
  h.M.setMenu("standard");
  assert.deepEqual(idsOf(h.sheetBody), STANDARD_PAUSE, "Standard restored exactly");
  assert.equal(h.sheetBody.dataset.pauseMenu, undefined);
});

test("REPLAY joins the tray and stays covered when the Pause menu is grouped", () => {
  const h = load({ pauseTree: true, stored: { pauseMenu: "grouped" } });
  assert.deepEqual(idsOf(h.sheetBody), GROUPED_PAUSE);
  const replay = { id: "pm-replay", children: [], appendChild() {}, contains() { return false; } };
  h.tray.children.unshift(replay);
  h.M.arrange(true);
  assert.equal(h.tray.children[0].id, "pm-replay");
  assert.deepEqual(idsOf(h.sheetBody), GROUPED_PAUSE);
  h.M.setMenu("standard");
  assert.equal(h.tray.children[0].id, "pm-replay", "the tray keeps REPLAY; Standard restores the sheet order");
  assert.deepEqual(idsOf(h.sheetBody), STANDARD_PAUSE);
});

test("a grouped Pause rearrange waits until the finger lifts", () => {
  const h = load({ pauseTree: true });
  const down = h.listeners.find((l) => l.type === "pointerdown" && l.capture);
  assert.ok(down, "the pause card watches pointerdown");
  down.fn({ pointerId: 1 });
  h.M.setMenu("grouped");
  assert.deepEqual(idsOf(h.sheetBody), STANDARD_PAUSE, "no move under a held finger");
  const up = h.winListeners.find((l) => l.type === "pointerup" && l.win);
  assert.ok(up, "the window watches pointerup");
  up.fn({ pointerId: 1 });
  h.runTimers();
  assert.deepEqual(idsOf(h.sheetBody), GROUPED_PAUSE);
});
