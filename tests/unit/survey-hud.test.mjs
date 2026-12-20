// survey-hud.test.mjs — APEX_SURVEY_HUD flag parse + HUD-visible stub (no browser).
// Enable: ?APEX_SURVEY_HUD=1 | #APEX_SURVEY_HUD=1 | localStorage.APEX_SURVEY_HUD==="1"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);

function load(extra = {}) {
  const sb = { Math, JSON, Object, Array, Number, String, RegExp, URLSearchParams, console, ...extra };
  sb.window = sb;
  vm.runInNewContext(read("js/ui/survey-hud.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/survey-hud.js") });
  assert.ok(sb.SurveyHud, "js/ui/survey-hud.js assigns SurveyHud");
  return sb.SurveyHud;
}

const SH = load();

function memStore(map = {}) {
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; },
    _map: map,
  };
}

test("enabled: query ?APEX_SURVEY_HUD=1 wins", () => {
  assert.equal(SH.enabled({ search: "?APEX_SURVEY_HUD=1", hash: "" }, memStore()), true);
  assert.equal(SH.enabled({ search: "?foo=1&APEX_SURVEY_HUD=1", hash: "" }, null), true);
  assert.equal(SH.enabled({ search: "?APEX_SURVEY_HUD=0", hash: "" }, null), false);
  assert.equal(SH.enabled({ search: "?APEX_SURVEY_HUD=true", hash: "" }, null), false);
});

test("enabled: hash #APEX_SURVEY_HUD=1 (also &-joined) wins", () => {
  assert.equal(SH.enabled({ search: "", hash: "#APEX_SURVEY_HUD=1" }, null), true);
  assert.equal(SH.enabled({ search: "", hash: "#vs=x&APEX_SURVEY_HUD=1" }, null), true);
  assert.equal(SH.enabled({ search: "", hash: "#?APEX_SURVEY_HUD=1" }, null), true);
  assert.equal(SH.enabled({ search: "", hash: "#APEX_SURVEY_HUD=0" }, null), false);
});

test("enabled: localStorage APEX_SURVEY_HUD===\"1\" wins; any one is enough", () => {
  assert.equal(SH.enabled({ search: "", hash: "" }, memStore({ APEX_SURVEY_HUD: "1" })), true);
  assert.equal(SH.enabled({ search: "", hash: "" }, memStore({ APEX_SURVEY_HUD: "0" })), false);
  assert.equal(SH.enabled({ search: "?APEX_SURVEY_HUD=0", hash: "" }, memStore({ APEX_SURVEY_HUD: "1" })), true,
    "localStorage alone is enough when query is not 1");
  assert.equal(SH.enabled({ search: "?APEX_SURVEY_HUD=1", hash: "" }, memStore({ APEX_SURVEY_HUD: "0" })), true,
    "query alone is enough when storage is not 1");
});

test("enabled: missing / hostile inputs are off", () => {
  assert.equal(SH.enabled(null, null), false);
  assert.equal(SH.enabled({}, null), false);
  assert.equal(SH.enabled({ search: "", hash: "" }, { getItem: () => { throw new Error("blocked"); } }), false);
});

/** Minimal DOM for apply / openPause. */
function fakeDom() {
  const nodes = new Map();
  const mk = (id, extra = {}) => {
    const el = {
      id, hidden: true, inert: false, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      appendChild(c) { this._kids = this._kids || []; this._kids.push(c); return c; },
      ...extra,
    };
    nodes.set(id, el);
    return el;
  };
  mk("overlay");
  mk("hud");
  mk("pausebtn");
  mk("btn-cam");
  mk("nogl");
  mk("pausemenu", { className: "screen dim" });
  mk("loading", { className: "screen", dataset: { phase: "" } });
  mk("dock-left");
  mk("dock-right");
  for (const id of ["grp-pedals", "grp-taps", "grp-steer", "grp-shifts",
    "btn-brake", "btn-throttle", "btn-boost", "btn-ot", "btn-aero",
    "shift-up", "shift-down", "btn-steer-left", "btn-steer-right"]) mk(id);
  const screens = [nodes.get("pausemenu"), nodes.get("loading")];
  const body = { classList: { _s: new Set(),
    add(...a) { for (const c of a) this._s.add(c); },
    remove(...a) { for (const c of a) this._s.delete(c); },
    contains(c) { return this._s.has(c); } },
    dataset: {} };
  const document = {
    body,
    querySelectorAll: (sel) => (sel === ".screen" ? screens.filter((s) => s) : []),
    getElementById: (id) => nodes.get(id) || null,
  };
  const $ = (id) => nodes.get(id) || null;
  const els = { overlay: nodes.get("overlay"), hud: nodes.get("hud"), pausebtn: nodes.get("pausebtn"),
    btnCam: nodes.get("btn-cam"), pausemenu: nodes.get("pausemenu") };
  return { document, $, els, nodes, body };
}

test("apply: shows #hud + docks + pausebtn; hides overlay / nogl; no race warm", () => {
  const fx = fakeDom();
  let busyCalls = 0, stopCalls = 0;
  const loadingScreen = {
    busy(label) { busyCalls++; this._label = label; },
    stop() { stopCalls++; },
  };
  assert.equal(SH.apply({ ...fx, loadingScreen }), true);
  assert.equal(fx.els.hud.hidden, false);
  assert.equal(fx.els.pausebtn.hidden, false);
  assert.equal(fx.els.overlay.hidden, true);
  assert.equal(fx.nodes.get("nogl").hidden, true);
  assert.equal(fx.body.dataset.surveyHud, "1");
  assert.ok(fx.body.classList.contains("in-race"));
  assert.equal(fx.nodes.get("btn-brake").hidden, false, "touch stub unhides pedals");
  assert.ok((fx.nodes.get("dock-left")._kids || []).includes(fx.nodes.get("grp-pedals")));
  assert.equal((fx.nodes.get("dock-left")._kids || []).includes(fx.nodes.get("grp-steer")), false,
    "steer group stays out of dock-left");
  assert.equal(fx.nodes.get("btn-steer-left").hidden, true, "steer ◀ stays hidden");
  assert.equal(fx.nodes.get("btn-steer-right").hidden, true, "steer ▶ (play glyph) stays hidden");
  assert.equal(fx.nodes.get("grp-steer").hidden, true);
  assert.ok(fx.body.classList.contains("steer-touch"));
  assert.equal(fx.body.classList.contains("manual"), false, "auto-tilt fixture, not manual+steer");
  assert.ok(busyCalls === 1 || stopCalls >= 1, "uses loading busy or stop (no parallel overlay)");
  assert.equal(SH.active(fx.document), true);
});

test("apply: hides WATCH transport play chrome if present", () => {
  const fx = fakeDom();
  const wt = { className: "watch-transport", hidden: false };
  fx.document.querySelector = (sel) => (sel === ".watch-transport" ? wt : null);
  fx.body.classList.add("watch-controls-on");
  assert.equal(SH.apply({ ...fx, loadingScreen: { stop() {} } }), true);
  assert.equal(wt.hidden, true);
  assert.equal(fx.body.classList.contains("watch-controls-on"), false);
});

test("apply: works without LoadingScreen.busy (pre-#1012 tip)", () => {
  const fx = fakeDom();
  const loadingScreen = { stop() { this.stopped = true; }, phase() { return ""; } };
  assert.equal(SH.apply({ ...fx, loadingScreen }), true);
  assert.equal(loadingScreen.stopped, true);
  assert.equal(fx.els.hud.hidden, false);
});

test("openPause: unhides #pausemenu without race state", () => {
  const fx = fakeDom();
  SH.apply({ ...fx, loadingScreen: { stop() {} } });
  assert.equal(SH.openPause(fx), true);
  assert.equal(fx.els.pausemenu.hidden, false);
  assert.equal(fx.nodes.get("loading").hidden, true);
});

test("holdChrome: restores #hud after Graphics unavailable / ctxLost hide", () => {
  const fx = fakeDom();
  SH.apply({ ...fx, loadingScreen: { stop() {} } });
  // Simulate showUnavailable's normal path: hide HUD, show #nogl.
  fx.els.hud.hidden = true;
  fx.els.hud.inert = true;
  fx.nodes.get("nogl").hidden = false;
  fx.els.pausebtn.hidden = true;
  assert.equal(SH.holdChrome(fx), true);
  assert.equal(fx.els.hud.hidden, false);
  assert.equal(fx.els.hud.inert, false);
  assert.equal(fx.nodes.get("nogl").hidden, true);
  assert.equal(fx.els.pausebtn.hidden, false);
  assert.equal(fx.body.dataset.surveyHud, "1");
});

test("holdChrome: works from document.getElementById alone (no $)", () => {
  const fx = fakeDom();
  fx.els.hud.hidden = true;
  fx.nodes.get("nogl").hidden = false;
  assert.equal(SH.holdChrome({ document: fx.document }), true);
  assert.equal(fx.els.hud.hidden, false);
  assert.equal(fx.nodes.get("nogl").hidden, true);
});

test("showUnavailable survey early-return keeps HUD (#1033 ctxLost)", () => {
  // Pin the picker contract: when SurveyHud.armed(), do not hide #hud / cover with #nogl.
  const picker = read("js/render/shared/compatibility-recovery.js"); // the panel left renderer-picker.js (#7151 row 9)
  const start = picker.indexOf("function showUnavailable(");
  assert.ok(start >= 0);
  const body = picker.slice(start, start + 1200);
  assert.match(body, /SurveyHud\.armed/);
  assert.match(body, /SurveyHud\.holdChrome/);
  assert.match(body, /return;/);
  // Survey path must NOT execute the normal hud.hidden = true before returning.
  const surveyReturn = body.indexOf("if (survey)");
  const hideHud = body.indexOf("opts.hud.hidden = true");
  assert.ok(surveyReturn >= 0 && hideHud > surveyReturn,
    "survey early-return sits before the normal hud hide");
});

test("boot: applies when armed; wires pause + webglcontextlost rehold", () => {
  const fx = fakeDom();
  const listeners = [];
  const canvas = {
    addEventListener(type, fn) { listeners.push({ type, fn }); },
  };
  const loc = { search: "?APEX_SURVEY_HUD=1", hash: "" };
  assert.equal(SH.boot({
    ...fx, loadingScreen: { stop() {} }, canvas, location: loc, localStorage: memStore(),
  }), true);
  assert.equal(fx.els.hud.hidden, false);
  assert.equal(typeof fx.els.pausebtn.onclick, "function");
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "webglcontextlost");
  // Simulate ctxLost → holdChrome path.
  fx.els.hud.hidden = true;
  fx.nodes.get("nogl").hidden = false;
  listeners[0].fn();
  assert.equal(fx.els.hud.hidden, false);
  assert.equal(fx.nodes.get("nogl").hidden, true);
});

test("boot: off when flag unset", () => {
  const fx = fakeDom();
  assert.equal(SH.boot({
    ...fx, location: { search: "", hash: "" }, localStorage: memStore(),
  }), false);
  assert.equal(fx.els.hud.hidden, true);
});

test("armed and boot tolerate a denied global storage getter, including query activation", () => {
  const ctx = vm.createContext({ URLSearchParams, location: { search: "", hash: "" } });
  vm.runInContext('Object.defineProperty(globalThis, "localStorage", { get() { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); } });', ctx);
  assert.throws(() => vm.runInContext("typeof localStorage", ctx), { name: "SecurityError" });
  vm.runInContext(read("js/ui/survey-hud.js") + ";this.SH=SurveyHud;", ctx, { filename: absSrc("js/ui/survey-hud.js") });
  const fx = fakeDom();
  assert.equal(ctx.SH.armed(), false);
  assert.equal(ctx.SH.boot(fx), false);
  ctx.location.search = "?APEX_SURVEY_HUD=1";
  assert.equal(ctx.SH.armed(), true, "query flag works without storage");
  assert.equal(ctx.SH.boot(fx), true, "query flag still applies the survey fixture");
  assert.equal(fx.els.hud.hidden, false);
});

test("manifest + game.js boot hook + css-play screen are wired", () => {
  const man = require("../../tools/manifest.cjs");
  // #8346: off the eager shell; it rides the agent surface (dev origins only).
  const F = "js/ui/survey-hud.js";
  assert.deepEqual({ full: man.FULL.includes(F), lazyAgent: man.LAZY_AGENT.includes(F) },
    { full: false, lazyAgent: true }, "survey-hud.js rides LAZY_AGENT, not the eager FULL shell");
  const game = read("js/game.js");
  // Same line as ship hashchange boot — extra game.js line would over ship ceilings.
  // typeof-guarded, and after the agent surface inject that defines it: a player origin never loads it.
  assert.match(game, /await bootAgentSurface\(\);[\s\S]*typeof SurveyHud !== "undefined"\) SurveyHud\.boot\(\{ \$, els, document, loadingScreen, canvas \}\)/);
  assert.doesNotMatch(game, /SurveyHud\.apply\(/);
  assert.doesNotMatch(game, /SurveyHud\.holdChrome\(/);
  assert.doesNotMatch(game, /SurveyHud\.openPause\(/);
  const mod = read("js/ui/survey-hud.js");
  assert.match(mod, /webglcontextlost/);
  const play = read("tools/ui/css-play.mjs");
  assert.match(play, /surveyHud:\s*true/);
  assert.match(play, /APEX_SURVEY_HUD=1/);
  assert.match(play, /btn-steer-right/);
  assert.match(play, /polling:\s*100/);
});


test("#5032: a player's origin ignores the flag: a share link's &APEX_SURVEY_HUD=1 never hides their screens", () => {
  const share = { search: "", hash: "#vs=abc&APEX_SURVEY_HUD=1", hostname: "brycejmurrin.github.io" };
  assert.equal(SH.enabled(share, memStore({ APEX_SURVEY_HUD: "1" })), false);
  assert.equal(SH.enabled({ ...share, search: "?APEX_SURVEY_HUD=1" }, null), false);
  assert.equal(SH.enabled({ ...share, hostname: "127.0.0.1" }, null), true, "the survey tools' local server keeps it");
  // In the page the gate is the agent surface's own (LazyBundles.wantAgentSurface).
  // #5555: that gate lives on the instance behind live(), never on the factory global.
  let want = false;
  const sb = { URLSearchParams, LazyBundles: { create() {}, live: () => ({ wantAgentSurface: () => want }) } };
  vm.runInNewContext(read("js/ui/survey-hud.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/survey-hud.js") });
  const fx = fakeDom();
  assert.equal(sb.SurveyHud.boot({ ...fx, location: { search: "?APEX_SURVEY_HUD=1", hash: "", hostname: "127.0.0.1" }, localStorage: memStore() }), false);
  assert.equal(fx.els.hud.hidden, true);
  want = true;
  assert.equal(sb.SurveyHud.boot({ ...fx, location: { search: "?APEX_SURVEY_HUD=1", hash: "" }, localStorage: memStore() }), true);
});

// #14131 H5: survey shots never start a race, so holdChrome itself must re-fit the HUD
// (js/ui/survey-hud.js GameHud.invalidateFit). Counted on the real module, not a regex.
test("holdChrome: re-fits the HUD once through GameHud.invalidateFit, and survives a throwing re-fit", () => {
  let fits = 0;
  const counted = load({ GameHud: { invalidateFit() { fits++; } } });
  const fx = fakeDom();
  fx.els.hud.hidden = true;
  assert.equal(counted.holdChrome(fx), true);
  assert.equal(fits, 1, "holdChrome re-fits the capped layout exactly once");
  const throwing = load({ GameHud: { invalidateFit() { fits++; throw new Error("pre-create"); } } });
  const fx2 = fakeDom();
  fx2.els.hud.hidden = true;
  assert.equal(throwing.holdChrome(fx2), true, "a throwing pre-create re-fit does not break the chrome hold");
  assert.equal(fits, 2, "the throwing re-fit was still attempted");
  assert.equal(fx2.els.hud.hidden, false);
});
