// title-boot-tap — #5995 items 1 and 2.
//
// 1. A title door tapped before boot is queued by index.html (BOOT TAP) and
//    replayed by TitleMenu.replayBootTap once game.js has wired the doors,
//    only when the bare title is still on top.
// 2. The boot progress stripe (--boot-p) never runs backwards.
// Run: node --test tests/unit/title-boot-tap.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";




const html = read("index.html");

function el(id, extra) {
  const attrs = new Map();
  return Object.assign({ id, hidden: false, disabled: false, clicks: 0,
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k), click() { this.clicks++; } }, extra);
}

/** The shell's inline BOOT TAP block, run against a fake document. */
function shell() {
  const m = html.match(/\/\/ BOOT TAP \(#5995\)[\s\S]*?\n(\s*try \{[\s\S]*?\} catch \(e\) \{ \/\* the tap is just lost, as before \*\/ \})/);
  assert.ok(m, "index.html carries the BOOT TAP block");
  const root = el("html"), doors = new Map(["mb-race", "mb-daily"].map((id) => [id, el(id)]));
  let listener = null;
  const document = { documentElement: root,
    querySelector: (sel) => (sel === "#menu-buttons [aria-busy]" ? [...doors.values()].find((d) => d.hasAttribute("aria-busy")) || null : null),
    addEventListener: (type, fn, capture) => { assert.equal(type, "click"); assert.equal(capture, true); listener = fn; } };
  vm.runInNewContext(m[1], { document }, { filename: absSrc("index.html") });
  const tap = (id) => {
    const d = doors.get(id); let prevented = false;
    listener({ target: { closest: (sel) => (sel === "#menu-buttons button" ? d : null) }, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  return { root, doors, tap };
}

test("a tap before boot is remembered (the last wins) and marked busy; after boot it passes through", () => {
  const { root, doors, tap } = shell();
  assert.equal(tap("mb-race"), true, "the unwired door's click is held");
  assert.equal(doors.get("mb-race").getAttribute("aria-busy"), "true");
  tap("mb-daily");
  assert.equal(doors.get("mb-daily").getAttribute("aria-busy"), "true", "the last tap wins");
  assert.equal(doors.get("mb-race").getAttribute("aria-busy"), null, "the earlier door is no longer busy");
  root.setAttribute("data-booted", "");
  assert.equal(tap("mb-race"), false, "after boot the click reaches game.js untouched");
  assert.equal(doors.get("mb-race").getAttribute("aria-busy"), null);
});

function replay({ top = null, overlayHidden = false, inRace = false, door = {} } = {}) {
  const timers = [];
  const ctx = vm.createContext({ setTimeout: (fn) => timers.push(fn), Log: { info() {}, warn() {}, debug() {} },
    UiLayers: { top: () => top, inRace: () => inRace } });
  vm.runInContext(read("js/ui/title-menu.js").replace(/^const\b/m, "var"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  const btn = el("mb-race", door), overlay = el("overlay", { hidden: overlayHidden });
  btn.setAttribute("aria-busy", "true");
  const $ = (id) => (id === "overlay" ? overlay : null);
  ctx.TitleMenu.replayBootTap($, { querySelector: (sel) => (sel === "#menu-buttons [aria-busy]" && btn.hasAttribute("aria-busy") ? btn : null) });
  assert.equal(btn.getAttribute("aria-busy"), null, "the queue is consumed at once");
  assert.equal(btn.clicks, 0, "the click waits for the rest of the boot task");
  timers.forEach((fn) => fn());
  return btn.clicks;
}

test("TitleMenu replays the queued door once wired, only on the bare title", () => {
  assert.equal(replay(), 1, "bare title: the door is clicked");
  assert.equal(replay({ top: { id: "overlay" } }), 1, "the title overlay on top is the bare title");
  assert.equal(replay({ top: { id: "consent" } }), 0, "a layer over the title drops the tap");
  assert.equal(replay({ overlayHidden: true }), 0, "a hidden title drops the tap");
  assert.equal(replay({ inRace: true }), 0, "a race drops the tap");
  assert.equal(replay({ door: { disabled: true } }), 0, "a disabled door drops the tap");
  assert.match(read("css/title.css"), /:root:not\(\[data-booted\]\) #menu-buttons \{ filter: [^}]*\}/);
  assert.doesNotMatch(read("css/title.css"), /:root:not\(\[data-booted\]\) #menu-buttons \{[^}]*pointer-events: none/,
    "pre-boot doors take the tap so it can be queued");
});

// #8613 (D2 A): HELP acts before boot (TitleMenu.wireEarly) without stealing an engine door's queued tap.
test("an early door acts pre-boot and hands the queue back to the engine door", () => {
  const m = html.match(/\/\/ BOOT TAP \(#5995\)[\s\S]*?\n(\s*try \{[\s\S]*?\} catch \(e\) \{ \/\* the tap is just lost, as before \*\/ \})/);
  const root = el("html"), sheet = el("howtoplay", { hidden: true, addEventListener() {} });
  const doors = new Map(["mb-race", "mb-help", "mb-phonepad"].map((id) => [id, el(id)]));
  const close = el("htp-close", { focus() {} });
  let shellFn = null, winFn = null;
  const ids = new Map([...doors, ["howtoplay", sheet], ["htp-close", close]]);
  const window = { addEventListener: (t, fn, c) => { assert.equal(c, true); winFn = fn; } };
  const document = { documentElement: root, defaultView: window, getElementById: (id) => ids.get(id) || null,
    querySelector: (sel) => (sel === "#menu-buttons [aria-busy]" ? [...doors.values()].find((d) => d.hasAttribute("aria-busy")) || null : null),
    addEventListener: (t, fn) => { shellFn = fn; } };
  vm.runInNewContext(m[1], { document }, { filename: absSrc("index.html") });
  const ctx = vm.createContext({ Log: { info() {} } });
  vm.runInContext(read("js/ui/title-menu.js").replace(/^const\b/m, "var"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  ctx.TitleMenu.wireEarly(document, sheet, close);   // game.js passes the sheet it owns
  const tap = (id) => {   // window capture, then the shell's document capture, then the door's onclick
    const d = doors.get(id), ev = { target: { closest: () => d }, preventDefault() {} };
    winFn(ev); shellFn(ev); if (d.onclick) d.onclick(ev);
  };
  tap("mb-race");
  assert.equal(doors.get("mb-race").getAttribute("aria-busy"), "true", "RACE waits on the engine");
  tap("mb-help");
  assert.equal(sheet.hidden, false, "HELP opens before boot");
  assert.equal(doors.get("mb-help").getAttribute("aria-busy"), null, "HELP acted, so it is not queued");
  assert.equal(doors.get("mb-race").getAttribute("aria-busy"), "true", "RACE stays queued for the boot replay");
  close.onclick();
  assert.equal(sheet.hidden, true, "CLOSE works before boot");
});

test("first title Help uses the saved race gesture before race scripts load and refreshes on edits", () => {
  const door = el("mb-help"), camera = { prepend(node) { this.hint = node; } };
  const sheet = { hidden: true, addEventListener() {}, querySelector: () => camera };
  const doc = { createTextNode: data => ({ data }), getElementById: id => id === door.id ? door : null };
  const subscribers = new Set(), profiles = activation => ({ v: 1, buttons: { camera: { activation } } });
  const values = new Map([["touchButtonProfiles", profiles("double")], ["phoneButtonProfiles", profiles("long")]]);
  const store = {
    getStored: key => values.get(key), get: (key, fallback) => values.get(key) ?? fallback,
    subscribe: fn => subscribers.add(fn),
    set(key, value) { values.set(key, value); for (const fn of subscribers) fn({ key }); return true; },
  };
  const ctx = vm.createContext({ GameStore: { store } });
  for (const path of ["js/input/pedal-travel.js", "js/ui/title-menu.js"]) vm.runInContext(read(path), ctx, { filename: absSrc(path) });
  vm.runInContext("TitleMenu", ctx).wireEarly(doc, sheet, null);
  door.onclick();
  assert.equal(sheet.hidden, false);
  assert.equal(camera.hint.data.trim(), "Double-tap the camera button within 350 ms.");
  vm.runInContext("PedalTravel", ctx).setButtonProfile("camera", { activation: "hold", holdMs: 690 });
  assert.equal(camera.hint.data.trim(), "Hold the camera button for 690 ms, then release.");
  vm.runInContext("PedalTravel", ctx).resetButtonProfile("camera");
  assert.equal(camera.hint.data.trim(), "Tap the camera button.");
});

test("the boot stripe is monotonic while script tags keep parsing", () => {
  const m = html.match(/\n(\s*try \{\n\s*var bn = 0, bp = 0[\s\S]*?\} catch \(e\) \{ \/\* the rule just stays short \*\/ \})/);
  assert.ok(m, "index.html carries the boot progress observer");
  let cb = null, tags = 4;
  const set = [];
  class PerformanceObserver { constructor(fn) { cb = fn; } observe() {} disconnect() {} }
  const document = { querySelectorAll: () => ({ length: tags }),
    documentElement: { style: { setProperty: (k, v) => set.push(Number(v)) } } };
  vm.runInNewContext(m[1], { PerformanceObserver, document, Math }, { filename: absSrc("index.html") });
  const batch = (n) => ({ getEntries: () => Array.from({ length: n }, () => ({ initiatorType: "script" })) });
  cb(batch(2));          // 2/4 = .50
  tags = 10; cb(batch(1)); // 3/10 = .30 would run it backwards
  tags = 10; cb(batch(4)); // 7/10 = .70
  assert.deepEqual(set, [0.5, 0.5, 0.7]);
});
