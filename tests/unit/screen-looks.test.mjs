/* screen-looks — the per-screen APPEARANCE folds (PAUSE MENU's extra knobs,
 * DATA HUB, TRACK SELECTOR, RACE SETTINGS, CAREER, GARAGE, POPUPS) and the
 * see-through PEEK every fold previews with. Runs the REAL module (with the
 * real SettingRow) in node:vm over the mini DOM, and holds css/ to the
 * registry: every non-default answer the engine can write has a rule.
 *
 * Run: node --test tests/unit/screen-looks.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const plain = (o) => JSON.parse(JSON.stringify(o));
const SHELL = read("index.html");
const EXPORT = read("js/ui/settings-export.js");
const MANIFEST = read("tools/manifest.cjs");
const RESP = read("css/responsive.css");
const OVERLAYS = read("css/overlays.css");
const CSS_ALL = fs.readdirSync(path.join(ROOT, "css")).filter((f) => f.endsWith(".css"))
  .map((f) => read("css/" + f).replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");
// Title peek stays in blocking responsive.css; other peeks + screen-looks
// folds live in deferred overlays.css (same @layer overlays).
const PEEK_LAYER = RESP + "\n" + OVERLAYS;

const TARGETS = { pausemenu: "dialog", datahub: "dialog", select: "div", "race-settings": "dialog",
  career: "div", carsetup: "div", trackdesigner: "dialog", standings: "dialog", pmsettings: "dialog", overlay: "main" };

function boot({ stored = {}, settingsOpen = true, withPause = false, win = null, avail = true } = {}) {
  const dom = makeDom();
  const mk = (tag, id, parent) => { const e = dom.makeElement(tag, id); (parent || dom.body).appendChild(e); return e; };
  for (const [id, tag] of Object.entries(TARGETS)) mk(tag, id);
  dom.byId("pmsettings").hidden = !settingsOpen;
  for (const id of ["pausemenu", "datahub", "race-settings", "standings", "trackdesigner"]) dom.byId(id).hidden = true;
  for (const id of ["select", "career", "carsetup"]) dom.byId(id).hidden = true;
  const panel = mk("section", "pm-panel-appearance", dom.byId("pmsettings"));
  const general = mk("details", "pm-general", panel);
  const pause = mk("details", "pm-pausemenu", panel);
  mk("summary", "pm-pausemenu-sum", pause);
  const pauseBody = mk("div", "pm-pausemenu-body", pause);
  const ts = mk("details", "pm-titlescreen", panel);
  mk("summary", "pm-titlescreen-sum", ts);
  const tsBody = mk("div", "pm-titlescreen-body", ts);
  const replay = mk("button", "pm-replay-intro", tsBody);
  // The panes a stand-in fills when the screen was never built this session.
  mk("div", "sel-tracks", dom.byId("select"));
  mk("div", "cr-left", dom.byId("career"));
  mk("div", "cr-right", dom.byId("career"));
  mk("div", "cs-tabs", dom.byId("carsetup"));
  mk("div", "cs-options", dom.byId("carsetup"));
  mk("div", "standings-body", dom.byId("standings"));
  // A real miss on an unknown id (mini-dom creates on a miss).
  const get = dom.document.getElementById;
  dom.document.getElementById = (id) => (dom.has(id) ? get(id) : null);

  const data = Object.assign({}, stored);
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { if (v === null) delete data[k]; else data[k] = v; } };
  const timers = [];
  const observers = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts; }
  }
  const winL = new Map();
  let reclassified = 0;
  const sb = {
    document: dom.document, GameStore: { store }, Log: { info() {}, warn() {} }, MutationObserver,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    SheetShape: { reclassify: () => { reclassified++; } },
    Tracks: { LIST: [{ id: "monza", name: "Monza" }, { id: "spa", name: "Spa" }] },
    addEventListener: (t, fn, cap) => { if (!winL.has(t)) winL.set(t, []); winL.get(t).push({ fn, cap }); },
    // TopModal's Escape registry (js/ui/modal.js onEscapeClaim): one window-capture listener; a taker's key is prevented.
    TopModal: { claimEscape: (fn) => sb.addEventListener("keydown", (e) => { if (e.key === "Escape" && fn(e)) e.preventDefault(); }, true) },
  };
  sb.window = sb;
  if (win) Object.assign(sb, win);   // innerWidth / innerHeight: the availability checks read the viewport
  const ctx = vm.createContext(sb);
  // js/ui/look-avail.js is lazy (LAZY_UI_PRESETS, the first APPEARANCE enter); it repaints the built folds on eval.
  const files = ["js/ui/dom.js", "js/ui/setting-row.js", ...(withPause ? ["js/ui/settings-export.js", "js/ui/pause-opts.js"] : []), "js/ui/screen-looks.js",
    ...(avail ? ["js/ui/look-avail.js"] : [])];
  if (withPause) ensureM4(ctx);   // settings-export.js (the pause rows' SPEC options, #7923 m19) binds M4.isObj at eval
  loadUiShape(ctx);
  loadUiScale(ctx);   // HudEnv (#7924): look-avail and sheet-shape read UiScale
  for (const f of files) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const M = vm.runInContext("ScreenLooks", ctx);
  const P = withPause ? vm.runInContext("PauseOpts", ctx) : null;
  const A = avail ? vm.runInContext("LookAvail", ctx) : null;
  /** Fire a window CAPTURE listener the way the browser would, with spies. */
  const fire = (type, extra = {}) => {
    const ev = Object.assign({ type, defaultPrevented: false, stopped: false }, extra);
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    ev.stopImmediatePropagation = () => { ev.stopped = true; };
    for (const { fn, cap } of winL.get(type) || []) if (cap) fn(ev);
    return ev;
  };
  return { dom, M, P, A, data, timers, observers, fire, sb, winL, html: dom.documentElement, panel, general, pauseBody, tsBody, replay,
    get reclassified() { return reclassified; } };
}

/* ── registry ─────────────────────────────────────────────────────────── */
test("registry: unique screens, keys and knobs; every default is a legal value", () => {
  const { M } = boot();
  const ids = M.SCREENS.map((s) => s.id);
  assert.deepEqual(plain(ids), ["pause", "datahub", "select", "race", "career", "garage", "designer", "popups"]);
  assert.equal(new Set(M.SCREENS.map((s) => s.key)).size, ids.length);
  for (const s of M.SCREENS) {
    assert.match(s.key, /^look[A-Z]\w+$/, s.key);
    assert.ok(s.title && s.help && typeof s.target === "function", s.id);
    const ks = s.knobs.map((n) => n.k);
    assert.equal(new Set(ks).size, ks.length, `${s.id}: unique knobs`);
    assert.ok(ks.length >= 4, `${s.id}: shared core + its own`);
    for (const n of s.knobs) {
      if (n.kind === "cycle") {
        assert.ok(n.values.length >= 2 && n.values.some(([v]) => v === n.def), `${s.id}.${n.k} default is a value`);
      } else {
        assert.equal(n.kind, "range");
        assert.ok(n.min <= n.def && n.def <= n.max, `${s.id}.${n.k} default in range`);
        assert.equal((n.def - n.min) % n.step, 0, `${s.id}.${n.k} default on a step`);
      }
    }
  }
  // Every per-screen fold (pause has its own extras) carries the shared core.
  for (const id of ["select", "race", "career", "popups"])
    for (const k of ["w", "density", "btn", "corners", "dim", "head"])
      assert.ok(M.SCREENS.find((s) => s.id === id).knobs.some((n) => n.k === k), `${id} has ${k}`);
});

test("export: every look key is a SAVES & DATA appearance row with a null default", () => {
  const { M } = boot();
  for (const s of M.SCREENS)
    assert.match(EXPORT, new RegExp(`\\{ k: "${s.key}", lane: "json", group: "appearance", def: null, src: "js/ui/screen-looks\\.js`), s.key);
});

test("load order: after pause-opts.js, before js/game.js, with a GameStore HARD_EDGES pair", () => {
  const a = MANIFEST.indexOf('"js/ui/pause-opts.js"'), b = MANIFEST.indexOf('"js/ui/screen-looks.js"'), g = MANIFEST.indexOf('"js/game.js"');
  assert.ok(a > 0 && b > a && g > b, "pause-opts < screen-looks < game");
  assert.match(MANIFEST, /\["js\/core\/store\.js", "js\/ui\/screen-looks\.js"\]/);
  assert.match(SHELL, /<script defer[^>]*src="js\/ui\/screen-looks\.js\?v=dev"><\/script>/);
});

test("no first-paint copy: nothing these looks touch paints on the first frame", () => {
  const boot0 = SHELL.slice(SHELL.indexOf("<script>"), SHELL.indexOf("</script>"));
  assert.ok(!/apex26\.look/.test(boot0), "the inline boot script never reads apex26.look*");
});

/* ── store and stamping ───────────────────────────────────────────────── */
test("untouched: no data-look-* attribute, no --look-* token, nothing stored", () => {
  const { html, data, M } = boot();
  assert.deepEqual(Object.keys(html.dataset).filter((k) => k.startsWith("look")), []);
  assert.deepEqual(Object.keys(html.style._decls).filter((k) => k.startsWith("--look-")), []);
  assert.deepEqual(Object.keys(data), []);
  for (const s of M.SCREENS) assert.equal(M.isShipped(s.id), true, s.id);
});

test("set: enums stamp an attribute, ranges a token + presence; back to default removes both and stores null", () => {
  const { html, data, M } = boot();
  assert.equal(M.set("select", "rows", "2"), "2");
  assert.equal(html.dataset.lookSelectRows, "2");
  assert.deepEqual(plain(data.lookSelect), { rows: "2" }, "only the knob off its default");
  assert.equal(M.set("select", "tile", 130), 130);
  assert.equal(html.style.getPropertyValue("--look-select-tile"), "1.3");
  assert.equal(html.dataset.lookSelectTile, "130");
  assert.equal(M.set("career", "split", 40), 40);
  assert.equal(html.style.getPropertyValue("--look-career-split"), "40%", "token:pct writes a percent");
  assert.equal(M.isShipped("select"), false);
  M.set("select", "rows", "1"); M.set("select", "tile", 100);
  assert.equal(html.dataset.lookSelectRows, undefined);
  assert.equal(html.dataset.lookSelectTile, undefined);
  assert.equal(html.style.getPropertyValue("--look-select-tile"), "");
  assert.equal(data.lookSelect, undefined, "all-default stores null");
  M.reset("career");
  assert.equal(data.lookCareer, undefined);
  assert.equal(html.style.getPropertyValue("--look-career-split"), "");
});

test("phone panel defaults apply before opening Settings and reset restores them", () => {
  const win = { innerWidth: 844, innerHeight: 390, matchMedia: (query) => ({ matches: query === "(pointer: coarse)" }) };
  const { M, html, data } = boot({ settingsOpen: false, win });
  assert.deepEqual([M.read("pause").btn, M.read("pause").w, M.read("garage").pw], [125, 135, 115]);
  assert.deepEqual([M.read("datahub").tabs, M.read("datahub").stripes, M.read("career").density], ["underline", "on", "roomy"]);
  assert.deepEqual(["--look-pause-btn", "--look-pause-w", "--look-garage-pw"].map((k) => html.style.getPropertyValue(k)), ["1.25", "1.35", "1.15"]);
  assert.deepEqual([html.dataset.lookDatahubTabs, html.dataset.lookDatahubStripes], ["underline", "on"]);
  const previous = boot({ win, stored: { lookPause: { btn: 115 }, lookDatahub: { tabs: "filled" }, lookGarage: { pw: 100 } } });
  assert.deepEqual([previous.M.read("pause").btn, previous.M.read("pause").w, previous.M.read("datahub").tabs, previous.M.read("garage").pw], [115, 135, "filled", 100]);
  M.set("pause", "btn", 100);
  M.set("datahub", "stripes", "off");
  M.set("garage", "pw", 100);
  assert.deepEqual(plain([data.lookPause, data.lookDatahub, data.lookGarage]), [{ btn: 100 }, { stripes: "off" }, { pw: 100 }]);
  for (const key of ["pause", "datahub", "garage"]) { M.reset(key); assert.equal(M.isShipped(key), true); }
  assert.deepEqual([html.dataset.lookPauseBtn, html.dataset.lookDatahubStripes, html.dataset.lookGaragePw], ["125", "on", "115"]);
  assert.deepEqual([data.lookPause, data.lookDatahub, data.lookGarage], [undefined, undefined, undefined]);
  const desktop = boot().M;
  assert.deepEqual([desktop.read("pause").btn, desktop.read("pause").w, desktop.read("garage").pw], [100, 100, 100]);
  assert.deepEqual([desktop.read("datahub").tabs, desktop.read("datahub").stripes], ["filled", "off"]);
});

test("geometry scale readouts use the factory size while splits show the real column share", () => {
  const win = { innerWidth: 852, innerHeight: 393, matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) };
  const { M, dom, html, data } = boot({ win });
  const width = dom.byId("pm-look-garage-pw");
  assert.equal(width.getAttribute("aria-valuetext"), "100%");
  assert.deepEqual([width.min, width.max, width.step, width.value], ["60", "150", "5", "115"]);
  for (const [raw, shown] of [[60, "52.17%"], [120, "104.35%"], [150, "130.43%"]]) {
    width.value = String(raw); dom.dispatch(width, { type: "input" });
    assert.equal(data.lookGarage.pw, raw);
    assert.equal(html.style.getPropertyValue("--look-garage-pw"), String(raw / 100));
    assert.equal(width.getAttribute("aria-valuetext"), shown);
  }
  M.reset("garage");
  assert.equal(width.getAttribute("aria-valuetext"), "100%");
  assert.equal(dom.byId("pm-look-designer-split").getAttribute("aria-valuetext"), "55%");
});

test("normalize: unknown keys dropped, junk enums read as shipped, ranges clamp and snap", () => {
  const { M, html } = boot({ stored: { lookGarage: { side: "left", pw: 999, glass: "neon", bogus: 1 }, lookPause: { gap: 33 } } });
  const g = M.read("garage");
  assert.equal(g.side, "left");
  assert.equal(g.pw, 150, "clamped to max");
  assert.equal(g.glass, "shipped", "junk enum reads as shipped");
  assert.ok(!("bogus" in g));
  assert.equal(M.read("pause").gap, 30, "snapped to the step");
  assert.equal(html.dataset.lookGarageSide, "left", "applied at eval");
  assert.equal(html.style.getPropertyValue("--look-garage-pw"), "1.5");
  assert.deepEqual(plain(M.normalize("nope", {})), {});
});

test("#9538/#14016: TILE NAMES is AUTO / ALL / NONE; a saved SHOW reads AUTO and HIDE reads NONE", () => {
  const { M } = boot();
  const knob = M.SCREENS.find((s) => s.id === "select").knobs.find((n) => n.k === "names");
  assert.deepEqual(plain(knob.values.map(([v]) => v)), ["auto", "all", "none"], "#14016: the STORED ids never change");
  assert.deepEqual(plain(knob.values.map(([, l]) => l)), ["AUTO", "ALL", "NONE"], "#16201: AUTO names every tile now, so SHARED FLAGS would be wrong");
  assert.equal(knob.def, "auto");
  assert.equal(M.normalize("select", { names: "show" }).names, "auto");
  assert.equal(M.normalize("select", { names: "hide" }).names, "none");
  assert.equal(M.normalize("select", { names: "toString" }).names, "auto", "a prototype name is junk, not a legacy id");
  const hid = boot({ stored: { lookSelect: { names: "hide" } } });
  assert.equal(hid.html.dataset.lookSelectNames, "none", "a stored HIDE stamps NONE at eval");
  const shown = boot({ stored: { lookSelect: { names: "show" } } });
  assert.equal(shown.html.dataset.lookSelectNames, undefined, "a stored SHOW is the shipped AUTO: nothing stamped");
  assert.equal(shown.M.isShipped("select"), true);
});

test("#4529: GARAGE PANEL WIDTH shrinks to 60 and PANEL HEIGHT 40-100 writes its token", () => {
  const { M, html } = boot({ stored: { lookGarage: { pw: 10, ph: 3 } } });
  assert.equal(M.read("garage").pw, 60, "PANEL WIDTH floors at 60 %");
  assert.equal(M.read("garage").ph, 40, "PANEL HEIGHT floors at 40 %");
  assert.equal(html.style.getPropertyValue("--look-garage-pw"), "0.6");
  assert.equal(html.style.getPropertyValue("--look-garage-ph"), "0.4");
  M.set("garage", "ph", 100);
  assert.equal(html.style.getPropertyValue("--look-garage-ph"), "", "at its base PANEL HEIGHT writes nothing");
  assert.equal(html.dataset.lookGaragePh, undefined);
});

test("density / columns knobs re-run SheetShape so the tier follows at once", () => {
  const b = boot();
  const n0 = b.reclassified;
  b.M.set("race", "density", "tight");
  b.M.set("career", "layout", "stacked");
  assert.equal(b.reclassified, n0 + 2);
  b.M.set("race", "corners", "pill");
  assert.equal(b.reclassified, n0 + 2, "a paint-only knob does not reflow");
});

/* ── folds ────────────────────────────────────────────────────────────── */
test("#5054: with the settings router, rows build on the first APPEARANCE enter only; search knows every knob before", () => {
  const enters = [], registered = [];
  const nav = { onEnter: (fn) => enters.push(fn) };
  const search = { register: (owner, rows) => registered.push([owner, rows.length]) };
  const { dom, timers, panel, M } = boot({ settingsOpen: false, win: { SettingsNav: nav, SettingsSearch: search } });
  const knobs = M.SCREENS.reduce((n, s) => n + s.knobs.length, 0);
  assert.deepEqual(registered, [["screen-looks", knobs]], "descriptors registered at arm, before any row");
  assert.equal(enters.length, 1);
  assert.equal(dom.has("pm-look-datahub"), false, "no fold at boot (title intro)");
  assert.equal(timers.length, 0, "no timer fallback builds it later");
  enters[0]("audio");
  assert.equal(dom.has("pm-look-datahub"), false, "another page builds nothing");
  enters[0]("appearance");
  assert.ok(dom.has("pm-look-datahub") && dom.has("pm-look-pause-style"), "APPEARANCE builds every fold");
  const n = panel.children.length;
  enters[0]("appearance");
  assert.equal(panel.children.length, n, "a second enter mounts nothing");
  assert.equal(registered.length, 1, "build does not re-register search");
});

test("#5054: settings already showing APPEARANCE when the router arms builds at once", () => {
  const { dom } = boot({ settingsOpen: true, win: { SettingsNav: { onEnter() {} } } });
  assert.ok(dom.has("pm-look-datahub"));
});

test("build: one fold per screen after TITLE SCREEN, in registry order; pause rows join PAUSE MENU; mount once", () => {
  const { dom, M, panel, pauseBody, tsBody, replay } = boot();
  const kids = panel.children;
  const ts = kids.indexOf(dom.byId("pm-titlescreen"));
  const folds = ["datahub", "select", "race", "career", "garage", "designer", "popups"].map((id) => dom.byId("pm-look-" + id));
  folds.forEach((f, i) => {
    assert.ok(f, "fold " + i);
    assert.equal(f.tagName, "DETAILS");
    assert.ok(f.classList.contains("pm-renderer-sub"));
    assert.equal(kids.indexOf(f), ts + 1 + i, "in order, after TITLE SCREEN");
  });
  assert.equal(dom.byId("pm-look-datahub-sum").textContent, "DATA HUB · SHIPPED");
  assert.ok(!dom.has("pm-look-pause"), "pause has no fold of its own");
  for (const k of ["btn", "w", "gap", "corners", "style", "align", "vpos", "music", "build"])
    assert.ok(dom.has("pm-look-pause-" + k), "pause knob row " + k);
  assert.ok(pauseBody.contains(dom.byId("pm-look-pause-style")), "inside PAUSE MENU's body");
  // TITLE SCREEN gains a PEEK button, after REPLAY INTRO.
  const peekBtn = tsBody.children.find((c) => c.tagName === "BUTTON" && c.textContent === "PEEK");
  assert.ok(peekBtn && tsBody.children.indexOf(peekBtn) > tsBody.children.indexOf(replay));
  const n = panel.children.length;
  M.build();
  assert.equal(panel.children.length, n, "mount once");
});

test("a row: stores, paints CUSTOM, peeks that screen; RESET puts it back", () => {
  const { dom, M, data, html, timers } = boot();
  const sel = dom.byId("pm-look-popups-vpos-sel");
  sel.value = "bottom"; dom.dispatch(sel, { type: "change" });
  assert.deepEqual(plain(data.lookPopups), { vpos: "bottom" });
  assert.equal(html.dataset.lookPopupsVpos, "bottom");
  assert.equal(dom.byId("pm-look-popups-sum").textContent, "POPUPS · CUSTOM");
  assert.equal(html.dataset.appearancePeek, "popups", "the real screen shows behind the page");
  assert.equal(M.peeking, "popups");
  timers.at(-1).fn();
  assert.equal(html.dataset.appearancePeek, undefined, "and the page comes back");
  const slider = dom.byId("pm-look-popups-w");
  dom.dispatch(slider, { type: "pointerdown" });
  assert.equal(html.dataset.appearancePeek, "popups", "holding a slider holds the peek");
  slider.value = "120"; dom.dispatch(slider, { type: "input" });
  assert.equal(html.style.getPropertyValue("--look-popups-w"), "1.2");
  const reset = dom.byId("pm-look-popups-body").children.find((c) => c.classList && c.classList.contains("balanced-row"))
    .children.find((c) => c.textContent === "RESET POPUPS");
  reset.click();
  assert.equal(data.lookPopups, undefined);
  assert.equal(html.style.getPropertyValue("--look-popups-w"), "");
  assert.equal(dom.byId("pm-look-popups-sum").textContent, "POPUPS · SHIPPED");
  assert.equal(slider.value, "100", "sliders repaint");
});

/* ── peek ─────────────────────────────────────────────────────────────── */
function peekBtnOf(dom, id) {
  const body = dom.byId("pm-look-" + id + "-body");
  return body.children.find((c) => c.classList && c.classList.contains("balanced-row")).children.find((c) => c.getAttribute("aria-pressed") !== null);
}

test("PEEK button holds the view until dismissed; Esc ends it without closing SETTINGS", () => {
  const { dom, html, fire, M } = boot();
  const btn = peekBtnOf(dom, "race");
  btn.click();
  assert.equal(html.dataset.appearancePeek, "race");
  assert.equal(btn.getAttribute("aria-pressed"), "true");
  assert.equal(btn.textContent, "BACK TO SETTINGS");
  const ev = fire("keydown", { key: "Escape" });
  assert.ok(ev.defaultPrevented && ev.stopped, "Esc is consumed, so the settings page stays open");
  assert.equal(M.peeking, null);
  assert.equal(btn.getAttribute("aria-pressed"), "false");
  assert.equal(dom.byId("race-settings").hidden, true, "the target's hidden attribute was never touched");
  assert.equal(fire("keydown", { key: "Escape" }).defaultPrevented, false, "no peek, Esc passes through");
  btn.click(); btn.click();
  assert.equal(M.peeking, null, "the button toggles");
});

test("a peek ends on: the pad's cancel, a tap outside the fold (swallowed when held), the page hiding, the tab hiding", () => {
  const { dom, html, fire, M, observers } = boot();
  const btn = peekBtnOf(dom, "garage");
  btn.click();
  const c = fire("cancel");
  assert.ok(c.defaultPrevented && c.stopped && M.peeking === null, "cancel");
  btn.click();
  const p = fire("pointerdown", { target: dom.byId("overlay") });
  assert.ok(M.peeking === null && p.stopped, "outside tap ends a held peek and is swallowed");
  assert.ok(fire("click", { target: dom.byId("overlay") }).stopped, "with its click");
  assert.equal(fire("click", { target: dom.byId("overlay") }).stopped, false, "only that one");
  btn.click();
  fire("pointerdown", { target: dom.byId("pm-look-garage-side-sel") });
  assert.equal(M.peeking, "garage", "a tap inside the same fold keeps peeking");
  const ps = dom.byId("pmsettings");
  ps.hidden = true;
  for (const o of observers) if (o.target === ps) o.fn();
  assert.equal(html.dataset.appearancePeek, undefined, "SETTINGS closing ends it");
  ps.hidden = false;
  btn.click();
  dom.document.hidden = true;
  for (const fn of dom.document._listeners.get("visibilitychange") || []) fn();
  assert.equal(M.peeking, null, "tab hidden");
});

test("a key aimed outside the fold ends a timed peek before it acts; the peek refuses while SETTINGS is closed", () => {
  const b = boot();
  b.M.peek("datahub", 1800);
  b.dom.byId("overlay").focus();
  b.fire("keydown", { key: "Enter" });
  assert.equal(b.M.peeking, null);
  const closed = boot({ settingsOpen: false });
  assert.equal(closed.M.peek("datahub", 1800), false);
  assert.equal(closed.html.dataset.appearancePeek, undefined);
});

test("stand-ins: an empty screen is dressed while peeked and undressed after; a built one is left alone", () => {
  const { dom, M } = boot();
  const strip = dom.byId("sel-tracks");
  M.peek("select", 0);
  assert.ok(strip.children.length >= 6, "tiles");
  assert.ok(strip.children.every((t) => t.classList.contains("track-row") && t.getAttribute("aria-hidden") === "true" && t.hasAttribute("data-look-standin")));
  M.endPeek();
  assert.equal(strip.children.length, 0, "removed");
  const hub = dom.byId("datahub");
  M.peek("datahub", 0);
  assert.ok(hub.classList.contains("dh-overlay") && hub.querySelector(".dh-card"), "a stand-in card");
  M.endPeek();
  assert.ok(!hub.classList.contains("dh-overlay") && !hub.querySelector(".dh-card"), "and gone");
  const real = dom.makeElement("div"); real.className = "cr-slot";
  dom.byId("cr-left").appendChild(real);
  M.peek("career", 0);
  assert.equal(dom.byId("cr-left").children.length, 1, "a built pane is not touched");
  assert.ok(dom.byId("cr-right").children.length > 0, "the empty one is");
  M.endPeek();
  for (const id of ["garage", "popups"]) { M.peek(id, 0); M.endPeek(); }
  assert.equal(dom.byId("cs-tabs").children.length + dom.byId("standings-body").children.length, 0);
});

test("TITLE SCREEN peeks only while the title screen is up", () => {
  const { dom, M } = boot();
  assert.equal(M.peek("title", 900), true);
  M.endPeek();
  dom.byId("overlay").hidden = true;
  assert.equal(M.peek("title", 900), false);
});

test("PAUSE MENU: SHIPPED only while PauseOpts' four and these extras are all shipped", () => {
  const { M, P } = boot({ withPause: true });
  assert.equal(P.shipped(), true);
  M.set("pause", "music", "hide");
  assert.equal(P.shipped(), false, "an extra knob makes it CUSTOM");
  M.reset("pause");
  assert.equal(P.shipped(), true);
});

/* ── the CSS contract ─────────────────────────────────────────────────── */
test("CSS: every non-default answer and every range token has a rule; every peek target is revealed", () => {
  const { M } = boot();
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const s of M.SCREENS) {
    for (const n of s.knobs) {
      const attr = `data-look-${s.id}-${n.k}`;
      if (n.kind === "cycle") {
        for (const [v] of n.values) {
          if (v === n.def) continue;
          assert.match(CSS_ALL, new RegExp(`\\[${esc(attr)}="${esc(v)}"\\]`), `${attr}="${v}" has a rule`);
        }
        assert.ok(!new RegExp(`\\[${esc(attr)}="${esc(n.def)}"\\]`).test(CSS_ALL), `${attr}: the default never needs a rule (it writes nothing)`);
      } else {
        assert.match(CSS_ALL, new RegExp(`\\[${esc(attr)}\\]`), `${attr} gates a rule`);
        assert.match(CSS_ALL, new RegExp(`var\\(--look-${s.id}-${n.k}\\b`), `--look-${s.id}-${n.k} is read`);
      }
    }
  }
  for (const id of [...M.SCREENS.map((s) => s.id), "title"])
    assert.match(PEEK_LAYER, new RegExp(`\\[data-appearance-peek="${id}"\\]`), `${id} is revealed in @layer overlays`);
  assert.match(RESP, /:root\[data-appearance-peek\] #pmsettings > \* \{ opacity: 0\.14;/, "title-critical ghost stays in blocking responsive.css");
  assert.match(OVERLAYS, /:root\[data-appearance-peek="pause"\]/, "non-title peeks live in deferred overlays.css");
  assert.match(read("css/tokens.css"), /--tap-0: var\(--tap\);/, "BUTTON HEIGHT scales the shipped tap size");
});

/* ── the GENERAL fold ─────────────────────────────────────────────────── */
test("shell: one home (#2846) — the studio's adopted blocks hold the six, GENERAL holds units and help, before PAUSE MENU", () => {
  const a = SHELL.indexOf('<section id="pm-panel-appearance"');
  const look = SHELL.slice(a, SHELL.indexOf("</section>", a));
  const g = look.indexOf('<details id="pm-general"');
  assert.ok(g > 0, "the fold");
  assert.match(look, /<summary class="adv-more-btn" id="pm-general-sum">GENERAL · /);
  const end = look.indexOf("</details>", g);
  const fold = look.slice(g, end);
  for (const id of ["pm-units", "pm-helptext", "pm-general-jump"]) assert.ok(fold.includes(`id="${id}"`), `${id} inside GENERAL`);
  const block = (id) => look.slice(look.indexOf(`<div id="${id}" data-studio-home=`), g);
  for (const id of ["pm-uitheme", "pm-menuaccent", "pm-uiscale", "pm-textsize", "pm-contrast"]) {
    assert.ok(block("pm-appearance-menu").includes(`id="${id}"`), `${id} in the studio's MENU block`);
    assert.ok(!fold.includes(`id="${id}"`), `${id} not twice`);
  }
  assert.ok(block("pm-appearance-hud").includes('id="pm-hudaccent"'), "HUD accent in the studio's RACE HUD block");
  assert.ok(!look.includes('id="pm-appearance-preview"'), "the studio preview is the only preview");
  assert.ok(!fold.includes('id="pm-motion"'), "REDUCE MOTION lives under ACCESSIBILITY");
  assert.ok(end < look.indexOf('<details id="pm-pausemenu"'), "before PAUSE MENU");
});

test("a peek swallows only the dismissing click, not the next one", () => {
  const src = read("js/ui/screen-looks.js");
  const fn = src.slice(src.indexOf("function onPointer"), src.indexOf("function onClick"));
  assert.doesNotMatch(fn, /700/);
  assert.match(fn, /setTimeout\(\(\) => \{ if \(pk\.swallowGen === gen\) pk\.swallowClick = false; \}, 0\)/);
  assert.match(fn, /pointerup/);
  assert.match(fn, /pointercancel/);
  assert.match(fn, /f\.contains\(t\)\) return/, "a click inside the fold still does not end the peek");
});

/* ── TRACK DESIGNER ───────────────────────────────────────────────────── */
test("designer: shipped defaults write nothing; a changed knob persists in apex26.lookDesigner and round-trips", () => {
  const { M, data, html } = boot();
  const s = M.SCREENS.find((x) => x.id === "designer");
  assert.equal(s.key, "lookDesigner");
  assert.deepEqual(plain(M.read("designer")), { size: 100, split: 55, text: "medium", profile: "normal" });
  assert.equal(M.isShipped("designer"), true);
  assert.equal(data.lookDesigner, undefined, "nothing is stored at the defaults");
  assert.ok(!Object.keys(html.dataset).some((k) => k.startsWith("lookDesigner")), "no attribute at the defaults");
  M.set("designer", "size", 150);
  M.set("designer", "split", 62);
  M.set("designer", "text", "large");
  M.set("designer", "profile", "tall");
  assert.deepEqual(plain(data.lookDesigner), { size: 150, split: 62, text: "large", profile: "tall" });
  assert.equal(html.dataset.lookDesignerText, "large");
  assert.equal(html.style.getPropertyValue("--look-designer-size"), "1.5");
  assert.equal(html.style.getPropertyValue("--look-designer-split"), "62%");
  // A hand-edited store clamps / falls back instead of throwing.
  const b = boot({ stored: { lookDesigner: { size: 999, split: 5, text: "huge", profile: 3 } } });
  assert.deepEqual(plain(b.M.read("designer")), { size: 200, split: 40, text: "medium", profile: "normal" });
  M.reset("designer");
  assert.equal(data.lookDesigner, undefined);
  assert.equal(M.isShipped("designer"), true);
});

test("designer: the knob is in the settings export, and the CSS keeps the tap floor under DESIGNER SIZE", () => {
  assert.match(EXPORT, /\{ k: "lookDesigner", lane: "json", group: "appearance", def: null,/, "SettingsExport carries lookDesigner");
  const editor = read("css/editor.css");
  assert.match(editor, /:root\[data-look-designer-size\] #trackdesigner \{[^}]*--tap: max\(44px, calc\(24px \/ var\(--td-zoom\)\)\)/, "floors are re-derived against the designer's own zoom");
  assert.match(editor, /zoom: var\(--td-zoom\);/, "the dialog zooms by UI SIZE x DESIGNER SIZE");
});

/* ── availability: values that change nothing on this screen size (G4) ──── */
// #14954: the caps held the phone numbers, so a wide desktop's WIDTH note read the wrong card.
test("availability: capOf answers the CSS tier of the window (1728x1117 at 115 %, fine pointer)", () => {
  const { M, A } = boot();
  const css = (f) => read(`css/${f}.css`);
  const px = (src, re) => Number(re.exec(src)[1]);
  const fit = px(css("tokens"), /--menu-fit-sheet:\s*(\d+)px/), fitWide = px(css("tokens"), /--menu-fit-sheet-wide:\s*(\d+)px/);
  const hubWide = px(css("data"), /min-width: 1600px\) \{\s*\[data-width="wide"\]\[data-density="normal"\] #datahub \.dh-card \{ --dh-card-w: (\d+)px/);
  const hubDesk = px(css("data"), /body\[data-width="wide"\]\[data-density="normal"\] \.dh-card \{[^}]*--dh-card-w: (\d+)px/);
  // The 1680px tiers' own gutters, read from the rules capOf mirrors.
  const selGut = px(css("select"), /min-width: 1680px\) \{\s*#sel-inner \{ --sheet-w: min\(var\(--menu-fit-sheet, 1180px\), calc\(100vw - (\d+)px\)\)/);
  const popGut = px(css("dialogs"), /min-width: 1680px\) \{\s*#results, #standings \{ --sheet-w: min\(var\(--menu-fit-sheet\), calc\(100vw - (\d+)px\)\)/);
  assert.deepEqual([A.capOf("select", A.env(1700, 1000, 1, true)), A.capOf("popups", A.env(1700, 1000, 1, true))], [Math.min(fit, 1700 - selGut), Math.min(fit, 1700 - popGut)]);
  const D = A.env(1728, 1117, 1.15, true);
  assert.deepEqual(["datahub", "select", "popups", "race", "career", "garage"].map((id) => A.capOf(id, D)), [hubWide, fit, fit, 760, 1020, 0]);
  assert.deepEqual([hubWide, hubDesk, fit, fitWide], [1080, 920, 1180, 1360]);
  // Tier edges: raw viewport width for the media tiers, own px for the hub's wide + normal body.
  assert.deepEqual([A.capOf("datahub", A.env(1599, 1000, 1, true)), A.capOf("datahub", A.env(1600, 1000, 1, true))], [hubDesk, hubWide]);
  assert.deepEqual([A.capOf("select", A.env(1679, 1000, 1, true)), A.capOf("select", A.env(1680, 1000, 1, true)), A.capOf("select", A.env(2400, 1300, 1, true))], [1020, fit, fitWide]);
  assert.deepEqual([A.capOf("popups", A.env(1679, 1000, 1, true)), A.capOf("popups", A.env(2400, 1300, 1, true))], [760, fitWide]);
  // The phone keeps the phone numbers: compact body, so the hub's saved width still scales 760.
  const P = A.env(844, 390, 1.09);
  assert.deepEqual(["datahub", "select", "popups"].map((id) => A.capOf(id, P)), [A.FIT.datahub.cap, A.FIT.select.cap, A.FIT.popups.cap]);
  assert.equal(A.capOf("datahub", A.env(1728, 1117, 2, true)), 760, "200 % leaves 558 own px of height: compact");
  // The WIDTH note follows the tier: none at this window, and one once UI SIZE leaves less than the tier cap.
  const look = M.normalize("select", {});
  assert.equal(A.whyKnob("select", "w", look, D), null);
  assert.equal(A.whyKnob("select", "w", look, A.env(1728, 1117, 1.5, true)).off, false, "1138 own px is under the 1180 tier: the note shows");
});

// 844x390 at the touch default UI SIZE (109 %, js/ui/scale.js): the profile
// the look-diff CLI (UI layout program G4) measured 41 DEAD values on (2026-10-30).
test("availability: the pure checks answer the measured phone no-ops, and only those", () => {
  const { M, A } = boot();
  // P is the phone (coarse pointer, short side 390 < 600): ROOMY and the career SPLIT are requests the
  // box clamps there (#5153 gap 11, measured docs/notes/UI-PR-D-MEASURE-2026-11-06.md); M is the same
  // window with a mouse, where the CSS gate lets them through.
  const P = A.env(844, 390, 1.09), D = A.env(1600, 1000, 1), Mo = A.env(844, 390, 1.09, true);
  assert.equal(P.phone, true); assert.equal(D.phone, false); assert.equal(Mo.phone, false);
  const look = (id, o) => Object.assign(M.normalize(id, {}), o || {});
  // [env, screen, knob, value, overrides, expected reason substring, or "" ]
  const ROWS = [
    // RACE joined its siblings at --compact-at 480 (#5153 gap 16), so the phone rows read the same.
    ...["select", "race", "career", "garage", "popups"].flatMap((id) => [[P, id, "density", "tight", null, "Already tight"],
      [P, id, "density", "roomy", null, "phone-sized window keeps the compact"], [Mo, id, "density", "roomy", null, ""], [D, id, "density", "tight", null, ""]]),
    // #5580: at the shipped 70 % the phone has (390 - 24) / 0.7 = 523 own px, over 480, and the hub is still held compact.
    [A.env(844, 390, 0.7), "career", "density", "tight", null, "Already tight"], [A.env(844, 390, 0.7), "career", "density", "roomy", null, "phone-sized window keeps the compact"],
    // #5632: RACE SETTINGS is held the same way (534 own px at 0.7); a desk window at 0.7 is not.
    [A.env(844, 390, 0.7), "race", "density", "tight", null, "Already tight"], [A.env(844, 390, 0.7), "race", "density", "roomy", null, "phone-sized window keeps the compact"],
    [A.env(844, 390, 0.7, true), "race", "density", "tight", null, ""],
    // #16321: the circuit picker is held too (css/select.css #5358); a mouse in the same window is not.
    [A.env(852, 393, 0.7), "select", "density", "tight", null, "Already tight"], [A.env(852, 393, 0.7), "select", "density", "roomy", null, "phone-sized window keeps the compact"],
    [A.env(852, 393, 0.7, true), "select", "density", "tight", null, ""],
    [P, "pause", "music", "hide", null, "Short landscape"], [P, "pause", "build", "hide", null, "Short landscape"],
    [D, "pause", "music", "hide", null, ""],
    // #14016: ALL names every tile in full at every density (a roomy name wraps instead of ellipsizing), so it is
    // never greyed; NONE always differs (it hides the shared-flag names too).
    [P, "select", "names", "all", null, ""], [P, "select", "names", "all", { density: "roomy" }, ""], [Mo, "select", "names", "all", { density: "roomy" }, ""],
    [D, "select", "names", "all", null, ""], [P, "select", "names", "none", null, ""], [D, "select", "names", "none", null, ""],
    [P, "race", "cols", "two", null, "two columns"], [P, "race", "cols", "one", null, ""], [P, "race", "cols", "two", { w: 60 }, ""],
    [P, "career", "layout", "stacked", null, "already stacks"], [P, "career", "layout", "split", null, "phone-sized window keeps the stacked"],
    [Mo, "career", "layout", "split", null, ""],
    [D, "career", "layout", "split", null, "already splits"], [D, "garage", "glass", "solid", null, "SHIPPED is already"],
  ];
  for (const [e, id, k, v, o, want] of ROWS) {
    const got = A.why(id, k, v, look(id, o), e);
    assert.ok(want === "" ? got === "" : got.indexOf(want) >= 0, `${id}.${k}=${v} ${JSON.stringify(o)} -> "${got}"`);
  }
  // Knob-level: WIDTH notes (slider stays live) on the phone only; CAREER's dependents switch with COLUMNS.
  const KNOBS = [
    ...["datahub", "select", "race", "career", "popups"].map((id) => [P, id, "w", null, false]), [D, "race", "w", null, null],
    ...["split", "side"].flatMap((k) => [[P, "career", k, null, true], [P, "career", k, { layout: "split" }, true], [Mo, "career", k, { layout: "split" }, null], [D, "career", k, { layout: "stacked" }, true]]),
  ];
  for (const [e, id, k, o, off] of KNOBS) {
    const kn = A.whyKnob(id, k, look(id, o), e);
    assert.equal(kn ? kn.off : null, off, `${id}.${k} ${JSON.stringify(o)}`);
  }
  // Nothing else is ever marked.
  const MARKED = new Set(["density", "music", "build", "names", "cols", "layout", "glass"]);
  for (const s of M.SCREENS) for (const n of s.knobs) if (n.kind === "cycle" && !MARKED.has(n.k))
    for (const [v] of n.values) for (const e of [P, D]) assert.equal(A.why(s.id, n.k, v, look(s.id), e), "", `${s.id}.${n.k}=${v}`);
});

test("availability: the fold disables moot values with a reason, keeps the stored value, re-reads on resize", () => {
  const stored = { lookCareer: { side: "swapped", density: "tight" } };
  const { dom, M, data, sb, winL, observers } = boot({ stored, win: { innerWidth: 844, innerHeight: 390 } });
  const state = () => ({
    tight: dom.byId("pm-look-career-density-sel").children.find((o) => o.value === "tight").disabled,
    densityWhy: dom.byId("pm-look-career-density-why").textContent.split(":")[0],
    shown: dom.byId("pm-look-career-density-sel").value,
    described: dom.byId("pm-look-career-density-sel").getAttribute("aria-describedby"),
    sideOff: dom.byId("pm-look-career-side-sel").disabled, splitOff: dom.byId("pm-look-career-split").disabled,
    widthOff: dom.byId("pm-look-select-w").disabled, widthWhy: !dom.byId("pm-look-select-w-why").hidden,
  });
  // 844x390 with a coarse pointer is a phone-sized window (#5153 gap 11): TIGHT is already the
  // answer there and ROOMY is a request the box clamps, so both are moot and the line names both
  // (ROOMY is the first value in the knob); a stored SPLIT is clamped too, so SIDE stays off.
  const roomy = () => dom.byId("pm-look-career-density-sel").children.find((o) => o.value === "roomy").disabled;
  assert.deepEqual(state(), { tight: true, densityWhy: "ROOMY", shown: "tight", described: "pm-look-career-density-why",
    sideOff: true, splitOff: true, widthOff: false, widthWhy: true });
  assert.equal(roomy(), true, "ROOMY is moot on a phone-sized window");
  assert.match(dom.byId("pm-look-career-density-why").textContent, /ROOMY: A phone-sized window keeps the compact layout\. TIGHT: Already tight/);
  M.set("career", "layout", "split");
  assert.equal(state().sideOff, true, "a stored SPLIT is clamped on the phone: SIDE stays off");
  Object.assign(sb, { innerWidth: 1600, innerHeight: 1000 });
  for (const { fn } of winL.get("resize") || []) fn();
  assert.equal(state().sideOff, false, "a write re-reads the dependents: SPLIT pairs on the desk");
  assert.equal(roomy(), true, "ROOMY stays moot on the desk, for the old reason: already roomy at 976 own px");
  assert.match(dom.byId("pm-look-career-density-why").textContent, /^ROOMY: Already roomy/);
  M.set("career", "layout", "auto");
  assert.deepEqual(state(), { tight: false, densityWhy: "ROOMY", shown: "tight", described: "pm-look-career-density-why",
    sideOff: true, splitOff: true, widthOff: false, widthWhy: false });   // stored TIGHT keeps CAREER stacked
  assert.deepEqual(plain(data.lookCareer), { side: "swapped", density: "tight" }, "nothing rewritten");
  assert.ok(observers.some((o) => o.target === dom.body && o.opts.attributeFilter.includes("data-density")), "watches SheetShape's body answer");
});

test("lazy LookAvail: before it loads a peek shows the real screen and no line shows; its eval repaints the folds", () => {
  const b = boot({ avail: false, win: { innerWidth: 844, innerHeight: 390 } });
  const lines = () => ["pm-look-career-density-why", "pm-look-select-w-why"].map((id) => b.dom.byId(id).hidden);
  b.M.peek("select", 0);
  assert.deepEqual([b.dom.byId("sel-tracks").children.length, lines()], [0, [true, true]]);
  b.M.endPeek();
  vm.runInContext(read("js/ui/look-avail.js").replace(/^const\b/gm, "var"), b.sb, { filename: absSrc("js/ui/look-avail.js") });
  assert.deepEqual(lines(), [false, false], "the forced repaint");
  b.M.peek("select", 0);
  assert.ok(b.dom.byId("sel-tracks").children.length >= 6, "stand-ins once loaded");
});

test("external ScreenLooks.set repaints built cycle controls (layout preset path)", () => {
  const { dom, M, data } = boot({ win: { innerWidth: 844, innerHeight: 390 } });
  const sel = () => dom.byId("pm-look-career-density-sel");
  assert.equal(sel().value, "auto", "starts at shipped default");
  M.set("career", "density", "roomy");
  assert.deepEqual(plain(data.lookCareer), { density: "roomy" }, "stored off-default");
  assert.equal(M.read("career").density, "roomy");
  assert.equal(sel().value, "roomy", "the row matches storage without a reload");
});

test("external onChange repaint does not overwrite a focused range slider value", () => {
  const { dom, M } = boot();
  const slider = dom.byId("pm-look-popups-w");
  slider.focus();
  slider.value = "115";
  dom.dispatch(slider, { type: "input" });
  assert.equal(M.read("popups").w, 115);
  M.set("popups", "w", 80);
  assert.equal(M.read("popups").w, 80, "storage updates from an external set");
  assert.equal(slider.value, "115", "paintRows keeps the focused thumb");
  slider.blur();
  M.set("popups", "corners", "pill");
  assert.equal(slider.value, "80", "after blur the row follows storage again");
});

test("vocabulary (G8): SIDE knobs read LEFT / RIGHT, ROW HEIGHT means row height; stored ids are unchanged", () => {
  const { M } = boot({ stored: { lookCareer: { side: "swapped" }, lookGarage: { side: "left" } } });
  const knob = (id, k) => M.SCREENS.find((s) => s.id === id).knobs.find((n) => n.k === k);
  assert.deepEqual(plain({
    career: [knob("career", "side").label, knob("career", "side").values, M.read("career").side],
    garage: [knob("garage", "side").label, knob("garage", "side").values, M.read("garage").side],
    rows: ["datahub", "popups", "select"].map((id) => knob(id, "rows").label),
  }), {
    career: ["CALENDAR SIDE", [["swapped", "LEFT"], ["shipped", "RIGHT"]], "swapped"],
    garage: ["PANEL SIDE", [["left", "LEFT"], ["right", "RIGHT"]], "left"],
    rows: ["ROW HEIGHT", "ROW HEIGHT", "STRIP ROWS"],
  });
});

function bootPlacement(durable = true, regions) {
  const sheets = new Set();
  const store = {
    get: () => store.value,
    set: (key, value) => { store.value = value; store.notify({ key }); return durable; },
    subscribe: fn => { store.notify = fn; },
  };
  const media = { matches: false, addEventListener: (_, fn) => { media.change = fn; } };
  const sb = {
    GameStore: { store }, matchMedia: () => media,
    ScreenRegions: regions || {
      garage: { root: "#carsetup", regions: { panel: { selector: ".panel" } } },
      career: { root: "#career", regions: { calendar: { selector: ".calendar" } } },
    },
    document: {
      head: { appendChild: sheet => sheets.add(sheet) },
      getElementById: () => null,
      querySelector: () => ({ currentCSSZoom: 2 }),
      querySelectorAll: () => [],
      createElement: () => ({ dataset: {}, remove() { sheets.delete(this); } }),
    },
  };
  sb.window = sb;
  loadUiShape(sb);
  loadUiShape(sb); vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
  return { model: sb.ScreenPlacement, sheets, media, store };
}

test("region preview uses viewport coordinates at UI zoom and keeps width independent from scale", () => {
  const { model, sheets, store } = bootPlacement();
  model.apply("garage", { panel: { x: -4, y: 2, width: 50, height: 40, scale: 1.25 } });
  const [sheet] = sheets;
  // The painted declarations, parsed: the values the region renders with, not the stylesheet's spelling.
  const decls = Object.fromEntries(sheet.textContent.split(/[;{}]/).map(part => part.trim())
    .filter(part => part.includes(":") && !part.includes(" {")).map(part => [part.slice(0, part.indexOf(":")).trim(), part.slice(part.indexOf(":") + 1).replace(/\s*!important$/, "").trim()]));
  // The request is viewport units at UI zoom; the safe box caps it once the region's own scale is drawn (#6596).
  assert.deepEqual([decls.translate, decls.width, decls.height, decls.scale], ["calc(-2vw + var(--sp-dx,0px)) calc(1vh + var(--sp-dy,0px))",
    "min(25vw,calc((100vw - var(--sal,0px) - var(--sar,0px)) / 2.5))", "min(20vh,calc((100vh - var(--sat,0px) - var(--sab,0px)) / 2.5))", "1.25"]);
  assert.equal(sheet.textContent.split("\n")[0], '@property --sp-dx{syntax:"<length>";inherits:false;initial-value:0px}', "the shift never reaches a nested region");
  assert.equal(store.value, undefined);
  model.restore("garage");
  assert.equal(sheets.size, 0);
});

test("BUTTON WIDTH leaves block actions their width; BUTTON HEIGHT still reaches them (#14018 N4)", () => {
  // Bryce's pm-panel-files portrait buttonWidth=29.8 shrank DOWNLOAD BACKUP (a tabpanel's
  // own button) to a 100 px chip: the width rule must skip .bigbtn and a panel's own buttons.
  const { model, sheets } = bootPlacement(true, { settings: { root: "#pmsettings", regions: { files: { selector: "#pm-panel-files" } } } });
  model.apply("settings", { files: { buttonWidth: 29.8, buttonHeight: 60 } });
  const rules = [...sheets][0].textContent.split("\n");
  const wide = rules.filter(r => r.includes("width:29.8%"));
  assert.equal(wide.length, 1, "one width rule");
  const selector = wide[0].slice(0, wide[0].indexOf("{"));
  const parts = []; let depth = 0, from = 0;
  [...selector].forEach((ch, i) => { depth += ch === "(" ? 1 : ch === ")" ? -1 : 0; if (ch === "," && !depth) { parts.push(selector.slice(from, i)); from = i + 1; } });
  parts.push(selector.slice(from));
  assert.equal(parts.length, 2, "the region itself and its descendants");
  // A region that IS a button was picked by hand (Race Settings "start" = #rs-go .bigbtn,
  // appearance-orientation.spec): it keeps its width; only buttons inside a region skip.
  assert.equal(parts[0].includes(":not(.bigbtn"), false, "the region's own button takes BUTTON WIDTH: " + parts[0]);
  assert.equal(parts[1].slice(-46), ':not(.bigbtn, [role="tabpanel"] > *, .pm-group > *)'.slice(-46), "descendant width targets exclude block actions: " + parts[1]);
  assert.equal(wide[0].includes("min-height"), false, "height is a separate rule");
  const tall = rules.filter(r => r.includes("min-height:max(60px"));
  assert.equal(tall.length, 1);
  assert.equal(tall[0].includes(":not(.bigbtn"), false, "BUTTON HEIGHT still applies to block actions");
  model.apply("settings", { files: { buttonHeight: 60 } });
  assert.equal([...sheets][0].textContent.includes("width:"), false, "no width rule without buttonWidth");
});

test("Garage camera placement forwards its scale to the fixed touch controls and clears it on reset", () => {
  const { model, sheets } = bootPlacement(true, { carsetup: { root: "#carsetup", regions: { camera: { selector: "#cs-stack" } } } });
  for (const scale of [0.5, 0.8, 1.4]) {
    model.apply("carsetup", { camera: { scale } });
    const css = [...sheets][0].textContent;
    assert.ok(css.includes("#cs-stack"));
    assert.ok(css.includes("--cs-placement-scale:" + scale + " !important"));
  }
  model.apply("carsetup", { camera: { scale: 1 } });
  assert.equal(sheets.size, 0);
});

test("safe-area clamp: the shift pulls a region back inside the insets and leaves an oversize axis alone (#6596)", () => {
  const { model } = bootPlacement();
  // iPhone 15 portrait 393x852, insets T59 B34: his garage camera bar at y 3 (25.6 px) ends at 844.
  const portrait = { left: 0, top: 59, right: 393, bottom: 818 };
  assert.deepEqual(plain(model.safeShift({ left: 20, right: 373, top: 800, bottom: 844 }, portrait)), { dx: 0, dy: -26 });
  // Landscape 852x393, insets L59 R59 B20: #cs-options 551 → 809 sits 16 px into the right inset.
  const landscape = { left: 59, top: 0, right: 793, bottom: 373 };
  assert.deepEqual(plain(model.safeShift({ left: 551, right: 809, top: 40, bottom: 300 }, landscape)), { dx: -16, dy: 0 });
  assert.deepEqual(plain(model.safeShift({ left: 40, right: 300, top: 10, bottom: 50 }, landscape)), { dx: 19, dy: 0 });
  assert.deepEqual(plain(model.safeShift({ left: 551, right: 809, top: 343, bottom: 389 }, landscape, { x: false, y: true })), { dx: 0, dy: -16 },
    "an axis the player never moved or sized is not touched");
  assert.deepEqual(plain(model.safeShift({ left: 0, right: 852, top: 0, bottom: 393 }, landscape)), { dx: 0, dy: 0 }, "a full-bleed region cannot fit and stays");
  assert.deepEqual(plain(model.safeShift({ left: 59.3, right: 793.4, top: 0, bottom: 373 }, landscape)), { dx: 0, dy: 0 }, "sub-pixel slack is inside");
});

test("garage dock clamp: a dragged dock stays clear of the setup sheet, a default one does not move (#7725)", () => {
  const { model } = bootPlacement();
  const landscape = { left: 59, top: 0, right: 793, bottom: 373 };
  // Bryce's export (tests/data/settings-live-export-2026-11-26.json: carsetup.landscape.camera.x 3.275vw = 27.9 px) at
  // 852x393, UI SIZE 115: the sheet paints 321 → 793, the dock lands 95 → 341 and covered it by 20 px.
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/settings-live-export-2026-11-26.json"), "utf8"));
  assert.equal(JSON.stringify(settings).includes('"camera":{"x":3.275'), true, "the export still carries the dock offset");
  const sheet = { left: 321, right: 793, top: 7, bottom: 380, width: 472, height: 373 };
  const dock = { left: 95, right: 341, top: 279, bottom: 373 };
  const box = model.dockBox(dock, landscape, sheet, 8);
  assert.deepEqual(plain(model.safeShift(dock, box)), { dx: -28, dy: 0 });
  // The same dock before his nudge (right edge at sheet.left - gap) is left alone, at every scale.
  assert.deepEqual(plain(model.safeShift({ left: 67, right: 313.5, top: 279, bottom: 373 }, box)), { dx: 0, dy: 0 });
  // A dock on the other side of the sheet (side:left) keeps off its right edge.
  const fullBox = { left: 0, right: 852, top: 0, bottom: 393 }, leftSheet = { left: 59, right: 531, top: 7, bottom: 380, width: 472, height: 373 };
  assert.deepEqual(plain(model.safeShift({ left: 500, right: 700, top: 279, bottom: 373 }, model.dockBox({ left: 500, right: 700 }, fullBox, leftSheet, 8))), { dx: 39, dy: 0 });
  // Portrait / narrow landscape: the dock is a full-width row under the sheet, so the box stays the safe box.
  assert.deepEqual(plain(model.dockBox({ left: 20, right: 373, top: 600, bottom: 640 }, { left: 0, top: 59, right: 393, bottom: 818 }, { left: 20, right: 373, top: 80, bottom: 590, width: 353, height: 510 }, 8)), { left: 0, top: 59, right: 393, bottom: 818 });
  // No sheet measured (hidden, 0x0): the safe box is unchanged.
  assert.deepEqual(plain(model.dockBox(dock, landscape, { left: 0, right: 0, width: 0, height: 0 }, 8)), landscape);
});

test("safe-area clamp: an applied region measures, shifts through its own node and keeps the stored value (#6596)", () => {
  const sheets = new Set();
  const store = { value: undefined, get: () => store.value, set: (key, v) => { store.value = v; store.notify({ key }); return true; },
    subscribe: fn => { store.notify = fn; } };
  // One node whose painted rect follows the registered shift, at UI zoom 0.7.
  const props = new Map();
  const base = { left: 349, right: 809, top: 340, bottom: 389 };
  const node = {
    currentCSSZoom: 0.7,
    style: { getPropertyValue: k => props.get(k) || "", setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) },
    getBoundingClientRect() {
      const dx = 0.7 * (parseFloat(props.get("--sp-dx")) || 0), dy = 0.7 * (parseFloat(props.get("--sp-dy")) || 0);
      return { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy, width: 460, height: 49 };
    },
  };
  const insets = { "--sal": "59px", "--sar": "59px", "--sat": "0px", "--sab": "20px" };
  const sb = {
    GameStore: { store }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: k => insets[k] || "" }),
    ScreenRegions: { garage: { root: "#carsetup", regions: { camera: { selector: ".stack" } } } },
    document: {
      head: { appendChild: sheet => sheets.add(sheet) }, documentElement: { clientWidth: 852, clientHeight: 393 },
      getElementById: () => null, querySelector: () => node, querySelectorAll: () => [node],
      createElement: () => ({ dataset: {}, remove() { sheets.delete(this); } }),
    },
  };
  sb.window = sb;
  loadUiShape(sb); vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
  const saved = { camera: { x: 3.275, y: 2.326 } };
  sb.ScreenPlacement.save("garage", "landscape", saved);
  const r = node.getBoundingClientRect();
  assert.ok(Math.abs(r.right - 793) <= 0.5 && Math.abs(r.bottom - 373) <= 0.5, `pulled inside the safe box, got right ${r.right} bottom ${r.bottom}`);
  assert.deepEqual(plain(sb.ScreenPlacement.read("garage", "landscape")), saved, "the stored arrangement is unchanged");
  const first = props.get("--sp-dx");
  sb.ScreenPlacement.restoreAll();
  assert.equal(props.get("--sp-dx"), first, "a re-clamp starts from no shift, so it lands on the same value");
  sb.ScreenPlacement.apply("garage", {});
  assert.equal(props.size, 0, "clearing the arrangement removes the shift");
});

test("safe-area clamp: a saved scale with no saved x or y is shifted and clamped like a move (#15708)", () => {
  const props = new Map(), sheets = new Set(), store = { value: undefined, get: () => store.value, set: (k, v) => { store.value = v; store.notify({ key: k }); return true; }, subscribe: fn => { store.notify = fn; } };
  // A photo MOVE stick at the bottom-left, scaled up until it paints past both edges.
  const base = { left: -30, right: 190, top: 220, bottom: 440 };
  const node = {
    currentCSSZoom: 1, querySelectorAll: () => [],
    style: { getPropertyValue: k => props.get(k) || "", setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) },
    getBoundingClientRect() {
      const dx = parseFloat(props.get("--sp-dx")) || 0, dy = parseFloat(props.get("--sp-dy")) || 0;
      return { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy, width: 220, height: 220 };
    },
  };
  const sb = {
    GameStore: { store }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    ScreenRegions: { "photo-controls": { root: "#photo-controls", regions: { move: { selector: ".pc-move-wrap" } } } },
    document: {
      head: { appendChild: sheet => sheets.add(sheet) }, documentElement: { clientWidth: 852, clientHeight: 393 },
      getElementById: () => null, querySelector: () => node, querySelectorAll: () => [node],
      createElement: () => ({ dataset: {}, remove() { sheets.delete(this); } }),
    },
  };
  sb.window = sb;
  loadUiShape(sb); vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
  sb.ScreenPlacement.save("photo-controls", "landscape", { move: { scale: 1.4 } });
  const r = node.getBoundingClientRect();
  assert.deepEqual([r.left, r.bottom], [0, 393], "pulled back on screen");
  assert.ok([...sheets][0].textContent.includes("translate:calc(0vw + var(--sp-dx,0px)) calc(0vh + var(--sp-dy,0px))"), "the shift reaches the node");
  // The same region inside a vertical scroller: y is reached by scrolling and stays; x is still clamped.
  node.parentElement = { scrollHeight: 900, clientHeight: 300, scrollWidth: 852, clientWidth: 852 };
  sb.getComputedStyle = el => el === node.parentElement ? { overflowX: "hidden", overflowY: "auto" } : { getPropertyValue: () => "" };
  sb.ScreenPlacement.save("photo-controls", "landscape", { move: { scale: 1.3 } });
  assert.deepEqual([props.get("--sp-dx"), props.get("--sp-dy")], ["30px", undefined]);
});

test("region saves validate input, preserve both orientation and screen boundaries, and remove adaptive defaults", () => {
  const { model, media, store, sheets } = bootPlacement(false);
  assert.equal(model.save("garage", "landscape", {
    panel: { x: -120, y: NaN, width: 60, scale: 1 }, gone: { x: 2 },
  }), false, "save reports session-only storage");
  assert.deepEqual(plain(model.read("garage", "landscape")), { panel: { x: -50, width: 60 } });
  model.save("garage", "portrait", { panel: { height: 40 } });
  model.save("career", "portrait", { calendar: { scale: 1.25 } });
  media.matches = true;
  media.change();
  assert.equal(model.orientation(), "portrait");
  assert.equal(sheets.size, 2);
  model.save("garage", "portrait", {});
  assert.deepEqual(plain(model.read("garage", "portrait")), {});
  assert.deepEqual(plain(model.read("career", "portrait")), { calendar: { scale: 1.25 } });
  assert.equal(model.read("garage", "landscape").panel.width, 60);
  model.save("career", "portrait", {});
  model.save("garage", "landscape", {});
  assert.equal(store.value, undefined);
  assert.equal(sheets.size, 0);
  store.value = { v: 999, screens: { garage: { portrait: { panel: { x: 2 } } } } };
  assert.deepEqual(plain(model.read("garage", "portrait")), {});
});

// #14141 H6: a screen id this build does not register survives another screen's save.
test("a save keeps a stored placement for an unregistered screen id", () => {
  const { model, store } = bootPlacement(false);
  const old = { portrait: { panel: { x: 3 } } };
  store.value = { v: 1, screens: { "old-garage": old } };
  model.save("garage", "landscape", { panel: { width: 60 } });
  assert.deepEqual(plain(store.value.screens["old-garage"]), old);
  assert.equal(store.value.screens.garage.landscape.panel.width, 60);
});

test("region control sizes survive import while defaults, nonnumeric values and unknown regions stay absent", () => {
  const { model } = bootPlacement();
  const source = { v: 1, screens: {
    garage: {
      landscape: { panel: { x: 3, textSize: 2, buttonWidth: 150, buttonHeight: 16 } },
      portrait: { panel: { textSize: 0.1, buttonWidth: -10, buttonHeight: 150 }, removed: { textSize: 1.2 } },
    },
    career: { landscape: { calendar: { textSize: 1, buttonWidth: "50", buttonHeight: null, scale: 1.1 } } },
  } };
  const result = plain(model.normalize(source));
  assert.deepEqual(result.screens, {
    garage: {
      landscape: { panel: { x: 3, textSize: 1.8, buttonWidth: 100, buttonHeight: 44 } },
      portrait: { panel: { textSize: 0.8, buttonWidth: 10, buttonHeight: 104 } },
    },
    career: { landscape: { calendar: { scale: 1.1 } } },
  });
  assert.deepEqual(plain(model.normalize(JSON.parse(JSON.stringify(result)))), result);
});

test("a Garage geometry reset previews shipped placement, preserves style and touch settings, and only writes on Apply", () => {
  const garage = { side: "left", pw: 140, ph: 60, btn: 120, glass: "glass" };
  const { M, data, html } = boot({ stored: { lookGarage: garage, lookCareer: { side: "swapped" } } });
  const keys = ["side", "pw", "ph"];
  M.resetGeometry("garage", keys, "preview");
  assert.equal(html.dataset.lookGarageSide, undefined);
  assert.equal(html.dataset.lookGaragePw, undefined);
  assert.equal(html.dataset.lookGarageGlass, "glass");
  assert.equal(html.dataset.lookGarageBtn, "120");
  assert.deepEqual(data.lookGarage, garage);
  M.resetGeometry("garage", keys, "restore");
  assert.equal(html.dataset.lookGarageSide, "left");
  assert.equal(html.dataset.lookGaragePh, "60");
  M.resetGeometry("garage", keys, "save");
  assert.deepEqual(plain(data.lookGarage), { btn: 120, glass: "glass" });
  assert.deepEqual(data.lookCareer, { side: "swapped" });
});

test("all Race Settings steppers can save their own region without changing adjacent controls", () => {
  const window = {};
  vm.runInNewContext(read("js/ui/screen-regions.js"), { window }, { filename: absSrc("js/ui/screen-regions.js") });
  const { model, sheets } = bootPlacement(true, window.ScreenRegions);
  const regions = window.ScreenRegions["race-settings"].regions;
  const dialog = SHELL.slice(SHELL.indexOf('<dialog id="race-settings"')).split("</dialog>")[0];
  const controls = [...dialog.matchAll(/<(?:button|select) id="rs-([a-z]+-(?:prev|sel|next))"/g)].map(match => match[1]);
  assert.ok(controls.length > 0);
  const values = {};
  for (const key of controls) {
    assert.equal(regions[key].selector, "#rs-" + key);
    values[key] = { textSize: key.endsWith("-sel") ? 1.25 : 1.1 };
  }
  assert.equal(model.save("race-settings", "portrait", values), true);
  assert.deepEqual(plain(model.read("race-settings", "portrait")), values);
  assert.deepEqual(plain(model.read("race-settings", "landscape")), {});
  delete values["laps-next"];
  model.apply("race-settings", values);
  const css = [...sheets][0].textContent;
  assert.ok(css.includes("#rs-laps-prev") && css.includes("#rs-laps-sel"));
  assert.equal(css.includes("#rs-laps-next"), false);
});

test("advanced region styles compose with orientation defaults and reject imported CSS", () => {
  const { model, sheets } = bootPlacement();
  model.save("garage", "landscape", { panel: {
    formWidth: 999, textAlign: "end", cornerRadius: 0, rowGap: -3, columnGap: 999,
  } });
  assert.deepEqual(plain(model.read("garage", "landscape").panel), {
    formWidth: 100, textAlign: "end", cornerRadius: 0, rowGap: 0, columnGap: 48,
  });
  assert.deepEqual(plain(model.read("garage", "portrait")), {});
  const rules = cssRules([...sheets][0].textContent);
  const region = rules.find(rule => rule.decls.has("column-gap"));
  assert.equal(region.decls.get("column-gap"), "48px !important");
  assert.equal(region.decls.get("text-align"), "end !important");
  assert.equal(region.decls.get("border-radius"), "0px !important");
  const controls = rules.find(rule => rule.decls.has("width") && rule.selector.includes('input[type="range"]'));
  assert.equal(controls.decls.get("width"), "100% !important");
  assert.equal(controls.selector.includes('input[type="checkbox"]'), false);
  assert.equal(controls.selector.includes('input[type="radio"]'), false);
  model.save("garage", "landscape", { panel: { textAlign: "center;color:red", rowGap: "1rem", formWidth: Infinity } });
  assert.equal(sheets.size, 0, "malformed values remove overrides and restore the shipped stylesheet");
});

test("tuner windows reflow at zoom and reserve the same width for adjacent camera controls", () => {
  const window = {};
  vm.runInNewContext(read("js/ui/screen-regions.js"), { window }, { filename: absSrc("js/ui/screen-regions.js") });
  for (const id of ["lighting", "camtune", "flyby", "freecam", "garrival"]) {
    const screen = window.ScreenRegions[id];
    assert.equal(Object.hasOwn(screen.regions, "tools"), id !== "freecam");
    assert.equal(Object.hasOwn(screen.regions, "editorActions"), id !== "freecam");
    assert.equal(screen.regions.window.selector, "#" + id + "-inner");
    assert.equal(screen.regions.heading.selector, id === "freecam" ? "#fc-head" : ".ew-toolbar");
    const { model, sheets } = bootPlacement(true, window.ScreenRegions);
    const custom = { window: { width: 40, x: -3 }, content: { textSize: 1.25 } };
    model.save(id, "landscape", custom);
    assert.deepEqual(plain(model.read(id, "landscape")), custom);
    assert.deepEqual(plain(model.read(id, "portrait")), {});
    const rules = cssRules([...sheets][0].textContent);
    const windowRule = rules.find(({ decls }) => decls.has("width"));
    assert.equal(windowRule.decls.get("width"), "min(20vw,calc((100vw - var(--sal,0px) - var(--sar,0px)) / 2)) !important");
    assert.equal(windowRule.decls.has("scale"), false);
    assert.equal(rules.find(({ selector }) => selector === "body:has(> #" + id + ":not([hidden]))").decls.get("--dock-w"), "min(20vw,calc((100vw - var(--sal,0px) - var(--sar,0px)) / 2)) !important");
  }
});

test("diameter fits the touch disc at UI zoom and keeps the other stick and orientation independent", () => {
  const window = {};
  vm.runInNewContext(read("js/ui/screen-regions.js"), { window }, { filename: absSrc("js/ui/screen-regions.js") });
  const { model, sheets } = bootPlacement(true, window.ScreenRegions);
  const id = "photo-controls";
  const old = { move: { x: 3, width: 28, height: 39 }, look: { width: 30, scale: 1.2 } };
  model.save(id, "portrait", old);
  assert.deepEqual(plain(model.read(id, "portrait")), old, "previous group geometry survives until diameter is set");
  model.save(id, "landscape", { move: { ...old.move, diameter: 20 }, look: { ...old.look, diameter: 50 }, altitude: { diameter: 7 } });
  assert.deepEqual(plain(model.read(id, "landscape")), { move: { x: 3, diameter: 20 }, look: { scale: 1.2, diameter: 50 } });
  assert.deepEqual(plain(model.read(id, "portrait")), old);
  const rules = cssRules([...sheets][0].textContent);
  for (const [wrap, size] of [["move", "20vmin"], ["look", "50vmin"]]) {
    const disc = rules.find(rule => rule.selector.includes(".pc-" + wrap + "-wrap") && rule.selector.endsWith(" .pc-stick"));
    assert.equal(disc.decls.get("width"), disc.decls.get("height"));
    assert.ok(disc.decls.get("width").includes(size + " / var(--pc-control-z,1)"));
  }
  const nub = rules.find(rule => rule.selector.endsWith(" .pc-nub"));
  assert.equal(nub.decls.get("width"), nub.decls.get("height"));
  assert.equal(nub.decls.get("translate"), "-50% -50%");
  model.save("menupad", "landscape", { pad: { diameter: -9, scale: 0.5 }, actions: { diameter: 60 } });
  assert.deepEqual(plain(model.read("menupad", "landscape")), { pad: { diameter: 5, scale: 0.5 } });
  const padSheet = [...sheets].find(sheet => sheet.textContent.includes("#dpad"));
  const dpad = cssRules(padSheet.textContent).find(rule => rule.decls.has("width"));
  assert.equal(dpad.decls.get("height"), "max(44px,2.5vmin) !important");
  assert.equal(dpad.decls.get("width"), dpad.decls.get("height"));
});

test("a HUD style write does not read layout while appearance is hidden or the style is not UI SIZE (#7403)", () => {
  let reads = 0;
  const h = boot({ win: {
    innerWidth: 400, innerHeight: 300,
    getComputedStyle() { reads++; return { getPropertyValue() { return "1"; } }; },
  } });
  Object.defineProperty(h.html, "clientWidth", { configurable: true, get() { reads++; return 852; } });
  Object.defineProperty(h.html, "clientHeight", { configurable: true, get() { reads++; return 393; } });
  h.M.build();
  const styleObs = h.observers.find((o) => o.target === h.html && o.opts && o.opts.attributeFilter && o.opts.attributeFilter.includes("style"));
  assert.ok(styleObs, "LookAvail watches <html> style");
  const fire = () => styleObs.fn([{ attributeName: "style", target: h.html }]);
  reads = 0;
  h.html.setAttribute("style", "--hud-z:1;--hud-fit-stamp:2");
  fire();
  assert.equal(reads, 0, "a fit token write reads clientWidth / computed style before the unchanged-key return");
  reads = 0;
  h.dom.byId("pmsettings").hidden = true;
  h.html.setAttribute("style", "--ui-scale:1.5");
  fire();
  assert.equal(reads, 0, "settings hidden: no layout read");
  reads = 0;
  h.dom.byId("pmsettings").hidden = false;
  h.dom.body.classList.add("in-race");
  fire();
  assert.equal(reads, 0, "in a race: no layout read");
});

test("showing appearance after a hidden resize reads layout once (#7403)", () => {
  let reads = 0;
  const h = boot({ win: {
    innerWidth: 400, innerHeight: 300,
    getComputedStyle() { reads++; return { getPropertyValue() { return "1"; } }; },
  } });
  Object.defineProperty(h.html, "clientWidth", { configurable: true, get() { reads++; return 400; } });
  Object.defineProperty(h.html, "clientHeight", { configurable: true, get() { reads++; return 300; } });
  h.M.build();
  const settings = h.dom.byId("pmsettings");
  settings.hidden = true;
  const resize = (h.winL.get("resize") || [])[0];
  assert.ok(resize, "LookAvail listens for resize");
  Object.defineProperty(h.html, "clientWidth", { configurable: true, get() { reads++; return 852; } });
  reads = 0;
  resize.fn();
  assert.equal(reads, 0, "a resize while settings are hidden does not read layout");
  settings.hidden = false;
  const shown = h.observers.filter((o) => o.target === settings && o.opts && o.opts.attributeFilter && o.opts.attributeFilter.includes("hidden"));
  assert.ok(shown.length, "LookAvail watches the settings panel");
  reads = 0;
  for (const o of shown) o.fn([]);
  assert.ok(reads > 0, "opening settings paints the size the hidden resize deferred");
});

test("Data Hub standings, trace selection and nested telemetry playback retain independent arrangements", () => {
  const window = {};
  vm.runInNewContext(read("js/ui/screen-regions.js"), { window }, { filename: absSrc("js/ui/screen-regions.js") });
  const { model, sheets } = bootPlacement(true, window.ScreenRegions);
  const hub = { drivers: { width: 38 }, constructors: { textSize: 1.2 }, loadTraces: { buttonHeight: 54 }, timingSort: { x: 5 } };
  const popup = { window: { width: 70 }, charts: { width: 40 }, sidebar: { width: 25 }, rates: { buttonWidth: 28 }, summary: { y: 4 } };
  model.save("datahub", "landscape", hub);
  model.save("telemetry-detail", "landscape", popup);
  assert.deepEqual(plain(model.read("telemetry-detail", "landscape")), popup);
  const popupSheet = [...sheets].find(sheet => sheet.textContent.includes(".dh-telem-main"));
  const trace = cssRules(popupSheet.textContent).find(rule => rule.selector.includes(".dh-telem-main"));
  assert.equal(trace.decls.get("width"), "min(20vw,calc((100vw - var(--sal,0px) - var(--sar,0px)) / 2)) !important");
  assert.equal(trace.decls.get("--dh-trace-flex"), "0 1 auto !important");
  assert.deepEqual(plain(model.read("telemetry-detail", "portrait")), {});
  model.save("telemetry-detail", "landscape", {});
  assert.deepEqual(plain(model.read("datahub", "landscape")), hub);
});

test("#11000 G269: a non-number range value keeps the stored one; an unknown screen does not throw", () => {
  const { data, M } = boot();
  assert.equal(M.set("select", "tile", 130), 130);
  for (const bad of [null, "", "  ", false, undefined, "abc", NaN]) {
    assert.equal(M.set("select", "tile", bad), 130, String(bad) + " is not 0 clamped to the minimum");
    assert.equal(plain(data.lookSelect).tile, 130);
  }
  assert.equal(M.set("select", "tile", "120"), 120, "a numeric string still parses");
  assert.doesNotThrow(() => M.resetGeometry("nope", ["tile"], "save"));
  assert.equal(M.resetGeometry("nope", ["tile"], "save"), false);
});

// #12510 U3: clampRegions must drop a node the host replaced. Before the fix the
// entry's node Set only grew, and the shared ResizeObserver kept every detached
// subtree alive across data-hub / telemetry rebuilds.
function prunedNode(name) {
  const style = new Map();
  return {
    name, isConnected: true,
    style: { removeProperty: k => style.delete(k), setProperty: (k, v) => style.set(k, v), getPropertyValue: k => style.get(k) || "" },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    contains: () => false,
  };
}

function bootPrune() {
  const observed = new Set(), unobserved = [], frames = [], mutations = [];
  let resize = null, live = [];
  class ResizeObserver {
    constructor(fn) { resize = fn; }
    observe(n) { observed.add(n); }
    unobserve(n) { observed.delete(n); unobserved.push(n); }
  }
  class MutationObserver {
    constructor(fn) { mutations.push(fn); }
    observe() {}
    disconnect() {}
  }
  const sb = {
    ResizeObserver, MutationObserver,
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
    GameStore: { store: { get: () => undefined, set: () => true, subscribe() {} } },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    ScreenRegions: { datahub: { root: "#data-hub", regions: { list: { selector: ".dh-list" } } } },
    document: {
      head: { appendChild() {} },
      getElementById: () => null,
      querySelector: () => live[0] || null,
      querySelectorAll: sel => sel.includes(".dh-list") ? live : [],
      createElement: () => ({ dataset: {}, remove() {} }),
      addEventListener() {},
    },
  };
  sb.window = sb;
  loadUiShape(sb);
  vm.runInNewContext(read("js/ui/screen-placement.js"), sb, { filename: absSrc("js/ui/screen-placement.js") });
  const flush = () => { while (frames.length) frames.shift()(); };
  return {
    model: sb.ScreenPlacement, observed, unobserved, frames, flush,
    setLive: list => { live = list; },
    rebuild: () => { for (const fn of mutations) fn([]); },
    resized: target => resize([{ target }]),
  };
}

test("clampRegions prunes replaced nodes: one live node stays observed, the old ones are unobserved (#12510 U3)", () => {
  const h = bootPrune();
  const first = prunedNode("first");
  h.setLive([first]);
  h.model.apply("datahub", { list: { x: 4 } });
  assert.deepEqual([...h.observed].map(n => n.name), ["first"]);

  // The host rebuilds the list twice; each rebuild detaches the previous node.
  const second = prunedNode("second"), third = prunedNode("third");
  first.isConnected = false; h.setLive([second]); h.rebuild(); h.flush();
  second.isConnected = false; h.setLive([third]); h.rebuild(); h.flush();

  // Every add observes and every prune unobserves, so the observed set mirrors entry.nodes.
  assert.equal(h.observed.size, 1, "entry.nodes holds only the live node");
  assert.deepEqual([...h.observed].map(n => n.name), ["third"]);
  assert.deepEqual(h.unobserved.map(n => n.name), ["first", "second"], "each replaced node was unobserved once");

  // The resize callback reads entry.nodes directly: a detached node no longer schedules a clamp, the live one does.
  h.resized(first); h.resized(second);
  assert.equal(h.frames.length, 0, "detached nodes are out of entry.nodes");
  h.resized(third);
  assert.equal(h.frames.length, 1, "the live node is still in entry.nodes");
  h.flush();

  h.model.restore("datahub");
  assert.equal(h.observed.size, 0, "restore unobserves the remaining node");
});
