/* cam-comfort.test.mjs — touch/XR auto comfort preset. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

function load(globals = { Log: { info() {} } }) {
  const ctx = withM4(globals);
  vm.runInNewContext(
    fs.readFileSync(path.join(ROOT, "js/camera/cam-comfort.js"), "utf8") + "\nthis.exported = CamComfort;",
    ctx, { filename: absSrc("js/camera/cam-comfort.js") });
  return ctx.exported;
}

function rawStore(initial) {
  const disk = new Map(Object.entries(initial || {}));
  return {
    raw(k) { return disk.has(k) ? disk.get(k) : null; },
    rawSet(k, v) { disk.set(k, v); return true; },
    get(k, d) { return disk.has(k) ? disk.get(k) : d; },
    set(k, v) { disk.set(k, v); return true; },
    _disk: disk,
  };
}

test("detectTouch reads navigator capabilities", () => {
  const CC = load();
  assert.equal(CC.detectTouch({ maxTouchPoints: 2 }, {}), true);
  assert.equal(CC.detectTouch({ maxTouchPoints: 0 }, {}), false);
  assert.equal(CC.detectTouch({ maxTouchPoints: 0 }, { ontouchstart: null }), true);
});

test("only the CAMERA COMFORT switch writes the key: the test-only set/choice/detectXr are gone and a non-touch boot drops the auto \"on\" (#10155)", () => {
  const CC = load();
  for (const k of ["set", "choice", "detectXr"]) assert.ok(!(k in CC), k + " is not exported");
  const s = Object.assign(rawStore({ [CC.KEY]: "on" }), { rawDel(k) { this._disk.delete(k); return true; } });
  assert.equal(CC.boot(s, { maxTouchPoints: 0 }, {}), null);
  assert.equal(s.raw(CC.KEY), null, "a stored \"on\" is the touch auto pick, dropped off a non-touch boot");
  const off = Object.assign(rawStore({ [CC.KEY]: "off" }), { rawDel(k) { this._disk.delete(k); return true; } });
  CC.boot(off, { maxTouchPoints: 0 }, {});
  assert.equal(off.raw(CC.KEY), "off", "a stored \"off\" always wins");
});

test("boot writes on when touch and key unset; never overwrites a choice", () => {
  const CC = load();
  const s1 = rawStore();
  assert.equal(CC.boot(s1, { maxTouchPoints: 5 }, {}), "on");
  assert.equal(s1.raw(CC.KEY), "on");
  assert.equal(CC.boot(s1, { maxTouchPoints: 5 }, {}), null, "second boot is a no-op");

  const s2 = rawStore({ [CC.KEY]: "off" });
  assert.equal(CC.boot(s2, { maxTouchPoints: 5 }, {}), null);
  assert.equal(s2.raw(CC.KEY), "off");
});

test("boot is a no-op on desktop without XR", () => {
  const CC = load();
  const s = rawStore();
  assert.equal(CC.boot(s, { maxTouchPoints: 0 }, {}), null);
  assert.equal(s.raw(CC.KEY), null);
});

test("reduced-motion boot preselects both renderer comfort hooks off", () => {
  const CC = load();
  assert.equal(CC.FX_DEFS.every((d) => d.unit === ""), true,
    "tuner formatting receives an empty unit instead of rendering undefined");
  const s = rawStore();
  const reduced = { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) };
  CC.boot(s, { maxTouchPoints: 0 }, reduced);
  assert.equal(s.get("blurNotch"), 1, "notch 1 disables motion blur");
  assert.equal(s.get("speedLines"), 1, "notch 1 disables speed lines");

  s.set("blurNotch", 7);
  s.set("speedLines", 4);
  let applied = null;
  const G = { gfx: { setComfortFx(opts) { applied = opts; } } };
  assert.deepEqual({ ...CC.applyFx(G, s) }, { blurNotch: 7, speedLines: 4 });
  assert.deepEqual({ ...applied }, { blurNotch: 7, speedLines: 4 },
    "the persisted flags reach the optional renderer hook");
});

test("active follows the stored preference", () => {
  const CC = load();
  assert.equal(CC.active(rawStore({ [CC.KEY]: "on" })), true);
  assert.equal(CC.active(rawStore({ [CC.KEY]: "off" })), false);
  assert.equal(CC.active(rawStore()), false);
});

test("camera comfort resolves the current global store and preserves explicit-store precedence", () => {
  const globals = {};
  const CC = load(globals);
  assert.equal(CC.active(), false, "global store is optional");

  const on = Object.assign(rawStore({ [CC.KEY]: "on", blurNotch: 5 }), { rev: 0, rawRev: 0 });
  const off = Object.assign(rawStore({ [CC.KEY]: "off", blurNotch: 1 }), { rev: 0, rawRev: 0 });
  globals.GameStore = { store: on };
  assert.equal(CC.active(), true);
  assert.equal(CC.blurAmount(), 1);

  let reads = 0;
  globals.GameStore = { get store() { reads++; return off; } };
  assert.equal(CC.active(), false, "a replacement with matching revisions invalidates the memo");
  assert.equal(CC.blurAmount(), 0);
  assert.equal(reads, 2, "each call resolves the global store once");

  assert.equal(CC.active(on), true);
  assert.equal(CC.active({}), false, "an incomplete explicit store still takes precedence");
  assert.equal(reads, 2, "explicit stores skip the global accessor");
});

test("mode-switch boots CamComfort; game.js camComfort ORs it", () => {
  const ms = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
  assert.match(ms, /CamComfort\.boot/);
  const g = fs.readFileSync(path.join(ROOT, "js/game.js"), "utf8");
  assert.match(g, /CamComfort\.active\(\)/);
});

test("boot ignores navigator.xr: desktop Chromium exposes it with no headset", () => {
  const CC = load();
  const s = rawStore();
  assert.equal(CC.boot(s, { maxTouchPoints: 0, xr: {} }, {}), null);
  assert.equal(s.raw(CC.KEY), null);
});

test("boot drops the old XR auto value on a non-touch device, keeps it on touch", () => {
  const CC = load();
  const withDel = (init) => { const s = rawStore(init); s.rawDel = (k) => { s._disk.delete(k); return true; }; return s; };
  const desk = withDel({ [CC.KEY]: "on" });
  assert.equal(CC.boot(desk, { maxTouchPoints: 0, xr: {} }, {}), null);
  assert.equal(desk.raw(CC.KEY), null);
  assert.equal(CC.active(desk), false);
  const phone = withDel({ [CC.KEY]: "on" });
  CC.boot(phone, { maxTouchPoints: 5 }, {});
  assert.equal(phone.raw(CC.KEY), "on");
});

test("an explicit REDUCE MOTION: OFF wins over the touch auto-pick", () => {
  const CC = load();
  const s = rawStore({ [CC.KEY]: "on" });
  let motion = null;
  s.get = (k, d) => (k === "motion" && motion !== null ? motion : d);
  assert.equal(CC.active(s), true);
  motion = "off";
  assert.equal(CC.active(s), false);
  motion = "reduce";
  assert.equal(CC.active(s), true);
});

test("active() is memoised on the store's rev / rawRev: no raw read per frame, every store write re-reads", () => {
  const CC = load();
  const disk = new Map([["camComfortPref", "on"]]);
  let reads = 0, motion = null;
  const s = {
    rev: 0, rawRev: 0,
    raw(k) { reads++; return disk.has(k) ? disk.get(k) : null; },
    rawSet(k, v) { this.rawRev++; disk.set(k, v); return true; },
    rawDel(k) { this.rawRev++; disk.delete(k); return true; },
    get(k, d) { return k === "motion" ? motion : d; },
  };
  assert.equal(CC.active(s), true);
  for (let i = 0; i < 100; i++) assert.equal(CC.active(s), true);
  assert.equal(reads, 1, "one raw read for 101 frames");
  s.rawSet(CC.KEY, "off");
  assert.equal(CC.active(s), false, "rawSet() bumps rawRev");
  assert.equal(reads, 2);
  s.rawSet(CC.KEY, "on"); motion = "off"; s.rev++;   // SETTINGS > REDUCE MOTION: OFF is a JSON-lane set(): rev
  assert.equal(CC.active(s), false, "an explicit REDUCE MOTION: OFF still wins");
  motion = null; s.rev++;
  assert.equal(CC.active(s), true);
  const plain = rawStore({ camComfortPref: "on" });   // a store with no revisions is never memoised
  assert.equal(CC.active(plain), true);
  plain._disk.set("camComfortPref", "off");
  assert.equal(CC.active(plain), false);
});

test("fxSet clamps to the knob range, rounds to a notch, and rejects non-numbers", () => {
  const CC = load();
  const d = CC.FX_DEFS.find((x) => x.id === "blurNotch");
  const s = rawStore();
  assert.equal(CC.fxSet(s, "blurNotch", d.max + 50), true);
  assert.equal(s.get("blurNotch"), d.max, "above range clamps to max");
  CC.fxSet(s, "blurNotch", d.min - 50);
  assert.equal(s.get("blurNotch"), d.min, "below range clamps to min");
  CC.fxSet(s, "blurNotch", d.min + 1.4);
  assert.equal(s.get("blurNotch"), d.min + 1, "fractions round to the nearest notch");
  assert.equal(CC.fxGet(s, "blurNotch"), d.min + 1);
  for (const bad of [NaN, Infinity, "5", null, undefined]) {
    assert.equal(CC.fxSet(s, "blurNotch", bad), false, `rejects ${String(bad)}`);
  }
  assert.equal(s.get("blurNotch"), d.min + 1, "rejected writes leave the stored notch alone");
  assert.equal(CC.fxSet(s, "nope", 3), false, "unknown id is refused");
  assert.equal(s._disk.has("nope"), false);
});

// #5990 (Bryce, 2026-11-20): MOTION BLUR drives the existing radial speed blur,
// default OFF; SPEED LINES has no effect on any backend, so it is hidden.
test("MOTION BLUR defaults OFF and maps a saved notch onto the SPEED BLUR scale", () => {
  const CC = load();
  const s = rawStore();
  assert.equal(CC.FX_DEFS.find((d) => d.id === "blurNotch").def, 1, "default notch is OFF: the shipped look is unchanged");
  assert.equal(CC.blurAmount(s), 0, "unset key → no blur");
  const legacy = rawStore({ motionBlur: 5 }); legacy.rev = 1;
  assert.equal(CC.blurAmount(legacy), 0, "the pre-#5990 motionBlur notch (old def 5, never drew) stays inert");
  s.set("blurNotch", 5); s.rev = 1;
  assert.equal(CC.blurAmount(s), 1, "notch 5 reads as amount 1");
  s.set("blurNotch", 10); s.rev = 2;
  assert.equal(CC.blurAmount(s), 2.25);
  const knob = /id: "speedBlur"[^}]*max: ([\d.]+)/.exec(fs.readFileSync(path.join(ROOT, "js/lighting/knobs.js"), "utf8"));
  assert.ok(knob && CC.blurAmount(s) <= Number(knob[1]), "notch 10 stays inside the SPEED BLUR knob's range");
  s.set("blurNotch", 1); s.rev = 3;
  assert.equal(CC.blurAmount(s), 0, "notch 1 is off");
  s.set("blurNotch", 7);
  assert.equal(CC.blurAmount(s), 0, "memoised until the store's revision moves");
});

test("SPEED LINES is hidden from the camera tuner until a backend draws it; its key stays", () => {
  const CC = load();
  const sl = CC.FX_DEFS.find((d) => d.id === "speedLines");
  assert.equal(sl.hidden, true);
  assert.equal(CC.FX_DEFS.find((d) => d.id === "blurNotch").hidden, undefined);
  const s = rawStore({ speedLines: 4 });
  assert.equal(CC.fxGet(s, "speedLines"), 4, "a saved notch is still read (export / import round-trip)");
});

// #16069: a touch first boot silences seven helmet and camera rows. Drives the real rows, switch and SettingDeps.
test("a touch boot greys every row CAMERA COMFORT silences; its switch frees them and keeps their values", () => {
  const dom = makeDom({ readyState: "complete" }), d = dom.document;
  d.getElementById = (id) => d.querySelector("#" + id);
  d.createTextNode = (t) => { const n = dom.makeElement("span"); n.textContent = t; return n; };
  const disk = new Map(), subs = [];
  let motion = null, rev = 0;
  const store = { raw: (k) => disk.get(k) ?? null, rawSet(k, v) { disk.set(k, v); this.rawRev = ++rev; return true; }, rev: 0, rawRev: 0,
    get: (k, def) => (k === "motion" ? motion : def), subscribe: (fn) => subs.push(fn) };
  const panel = dom.makeElement("div", "pm-panel-display"); dom.body.appendChild(panel);
  const ctx = vm.createContext({ document: d, navigator: { maxTouchPoints: 5 }, setTimeout, clearTimeout, Log: { info() {}, warn() {} },
    GameStore: { store }, TitleFx: { choice: () => (motion === "off" || motion === "reduce" ? motion : "auto"), mode: () => (motion === "reduce" ? "reduce" : "on") } });
  ctx.window = ctx.globalThis = ctx;
  for (const f of ["js/core/mat4.js", "js/ui/dom.js", "js/ui/setting-row.js"]) loadJs(ctx, f);
  dom.body.appendChild(dom.makeElement("div", "pm-panel-a11y"));
  loadJs(ctx, "js/ui/a11y-opts.js");
  assert.ok(d.getElementById("pm-motion-help").textContent.includes("touch screens also start with CAMERA COMFORT on"), "AUTO's help says so");
  // Nothing stored: Settings built before the first race makes the same pick as boot().
  for (const f of ["js/camera/cockpit-opts.js", "js/camera/feel.js", "js/camera/cam-comfort.js"]) loadJs(ctx, f);
  loadJs(ctx, "js/ui/setting-deps.js", { tail: "\nthis.SettingDeps = SettingDeps;" });
  assert.equal(disk.get("camComfortPref"), "on");
  const $ = (id) => d.getElementById(id), refresh = () => ctx.SettingDeps.refresh();
  const ROWS = ["pm-helmetshake", "pm-helmetheadmotion", "pm-turnchase", "pm-helmetimpact", "pm-helmetkerb", "pm-helmetbuzz", "pm-impacthold-sel", "pm-speedvig-sel"];
  const greyed = () => ROWS.filter((id) => $(id).disabled);
  const why = (id) => ($(id).getAttribute("aria-describedby") || "").split(" ").map((x) => $(x)?.textContent).join("");
  const values = ROWS.map((id) => $(id).value);
  refresh();
  assert.deepEqual(greyed(), ROWS, "every silenced row is off");
  for (const id of ROWS) assert.equal(why(id), "CAMERA COMFORT is ON", id);
  assert.deepEqual([$("pm-camcomfort-sel").value, $("pm-camcomfort-sel").disabled], ["on", false]);
  const kids = $("pm-cockpit-body").children, at = (id) => kids.findIndex((n) => n.querySelector("#" + id) || n.id === id);
  assert.equal(at("pm-helmetshake") - at("pm-camcomfort"), 1, "the switch and its help sit right above the first slider");
  assert.ok(at("pm-turnchase") - at("pm-camcomfort") <= 6, "TURN CHASING is in the same group");
  const feel = $("pm-camfeel-body").children;
  assert.equal(feel.indexOf($("pm-impacthold")) - feel.indexOf($("pm-camcomfort-camfeel")), 1, "IMPACT HOLD has the switch beside it too");

  const pick = (id, v) => { $(id).value = v; dom.dispatch($(id), { type: "change" }); refresh(); };
  pick("pm-camcomfort-feel-sel", "off");
  assert.equal(disk.get("camComfortPref"), "off");
  assert.equal($("pm-camcomfort-sel").value, "off", "both switches agree");
  assert.deepEqual(greyed(), []);
  assert.deepEqual(ROWS.map((id) => $(id).value), values, "the stored strengths are untouched");
  pick("pm-camcomfort-sel", "on");
  assert.deepEqual(greyed(), ROWS);

  const reduceMotion = (v) => { motion = v; store.rev = ++rev; for (const fn of subs) fn({ key: "motion" }); refresh(); };
  reduceMotion("reduce");
  assert.equal(why("pm-helmetshake"), "Off under REDUCE MOTION", "straight from comfort ON, the reason follows");
  reduceMotion("off");
  assert.deepEqual(greyed(), [], "REDUCE MOTION OFF keeps the motion");
  assert.deepEqual([$("pm-camcomfort-sel").value, $("pm-camcomfort-sel").disabled], ["off", true]);
  assert.equal(why("pm-camcomfort-sel"), "Set by REDUCE MOTION");
  reduceMotion("reduce");
  assert.deepEqual(greyed(), ROWS);
  assert.deepEqual([$("pm-camcomfort-sel").value, $("pm-camcomfort-sel").disabled], ["on", true]);

  // Another tab switches comfort off.
  reduceMotion(null);
  disk.set("camComfortPref", "off"); store.rawRev = ++rev;
  for (const fn of subs) fn({ key: "camComfortPref", foreign: true });
  assert.equal($("pm-camcomfort-sel").value, "off");
});
