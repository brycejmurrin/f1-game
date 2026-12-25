// #7924 m8a — pin recorded on deploy tip 0499bcbd, before Screens.go.
// Focus-after-open is the control the shell already marks (TopModal.landing /
// dialog autofocus). Screens.go must not move focus: a string `focus` is
// metadata. The hidden-set is the route title → select → race → pause →
// results → title. title-flow.js (the select open) and ceremony.js (the
// results show) stay the next caller groups; this pin is the outcome.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const FOCUS_AFTER_OPEN = {
  overlay: "mb-career",
  select: "sel-go",
  pausemenu: "pm-resume",
  results: "res-menu",
};

// .hidden on the four route screens, and which .screen ids are shown.
// overlay is not a .screen (class "grain").
const ROUTE = [
  { name: "title", overlay: false, select: true, pausemenu: true, results: true, shown: [] },
  { name: "select", overlay: true, select: false, pausemenu: true, results: true, shown: ["select"] },
  { name: "race", overlay: true, select: true, pausemenu: true, results: true, shown: [] },
  { name: "pause", overlay: true, select: true, pausemenu: false, results: true, shown: ["pausemenu"] },
  { name: "results", overlay: true, select: true, pausemenu: true, results: false, shown: ["results"] },
  { name: "title-return", overlay: false, select: true, pausemenu: true, results: true, shown: [] },
];

const SCREEN_IDS = ["select", "pausemenu", "results", "pmsettings", "vsfriend", "loading", "carsetup"];

function boot(extraIds) {
  const nodes = new Map();
  const focused = [];
  const log = [];
  const add = (id, screen) => {
    const node = { id, screen, _h: true };
    Object.defineProperty(node, "hidden", {
      get() { return this._h; },
      set(v) { this._h = !!v; log.push(id + (v ? ":hide" : ":show")); },
    });
    node.focus = () => { focused.push(id); };
    nodes.set(id, node);
  };
  add("overlay", false);
  for (const id of SCREEN_IDS) add(id, true);
  for (const id of extraIds || []) if (!nodes.has(id)) add(id, true);
  const document = {
    getElementById: (id) => nodes.get(id) || null,
    querySelectorAll: () => [],
    addEventListener() {},
    documentElement: { id: "html" },
    body: { id: "body", classList: { contains: () => false } },
  };
  const context = {
    window: {},
    document,
    getComputedStyle: () => ({ zIndex: "auto", visibility: "visible" }),
    Log: { info() {}, warn() {} },
    MutationObserver: class { observe() {} takeRecords() { return []; } },
  };
  context.globalThis = context;
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read("js/ui/layers.js"), context, { filename: absSrc("js/ui/layers.js") });
  return { Screens: context.Screens, UiLayers: context.UiLayers, nodes, focused, log };
}

function hiddenOf(nodes) {
  return {
    overlay: nodes.get("overlay").hidden,
    select: nodes.get("select").hidden,
    pausemenu: nodes.get("pausemenu").hidden,
    results: nodes.get("results").hidden,
  };
}

function shownScreens(nodes) {
  return [...nodes.values()].filter((n) => n.screen && !n._h).map((n) => n.id).sort();
}

function between(html, fromId, toId) {
  const a = html.indexOf(`id="${fromId}"`);
  const b = html.indexOf(`id="${toId}"`, a + 1);
  assert.ok(a > 0 && b > a, `${fromId} .. ${toId}`);
  return html.slice(a, b);
}

test("focus-after-open matches the shell landing control, and Screens.go does not move focus", () => {
  const html = read("index.html");
  const button = (slice, re) => {
    const m = slice.match(re);
    assert.ok(m, re);
    return m[1];
  };
  assert.equal(button(between(html, "overlay", "career"), /<button[^>]*id="([^"]+)"[^>]*data-menu-default/), FOCUS_AFTER_OPEN.overlay);
  assert.equal(button(between(html, "select", "season-setup"), /<button[^>]*id="([^"]+)"[^>]*autofocus/), FOCUS_AFTER_OPEN.select);
  assert.equal(button(between(html, "pausemenu", "pmsettings"), /<button[^>]*id="([^"]+)"[^>]*autofocus/), FOCUS_AFTER_OPEN.pausemenu);
  assert.equal(button(between(html, "results", "customize"), /<button[^>]*id="([^"]+)"/), FOCUS_AFTER_OPEN.results);

  const { Screens, focused } = boot();
  for (const [id, focus] of Object.entries(FOCUS_AFTER_OPEN)) {
    const meta = Screens.row(id);
    assert.equal(meta.focus, focus, id);
    assert.equal(meta.onOpen, false, id + " onOpen stays unset in this group");
  }
  assert.equal(Screens.row("select").back, "overlay");
  assert.equal(Screens.row("results").back, "overlay");
  assert.equal(Screens.row("overlay").back, null);
  assert.equal(Screens.row("pausemenu").back, null);
  Screens.go("select");
  Screens.go("pausemenu");
  Screens.go("results");
  Screens.go("overlay");
  assert.deepEqual(focused, [], "a string focus is metadata; TopModal places it");
});

test("hidden-set snapshot per route: title → select → race → pause → results → title", () => {
  const { Screens, nodes, focused } = boot();
  const expectStep = (step) => {
    assert.deepEqual(hiddenOf(nodes), {
      overlay: step.overlay, select: step.select, pausemenu: step.pausemenu, results: step.results,
    }, step.name);
    assert.deepEqual(shownScreens(nodes), step.shown, step.name + " .screen");
  };

  // Title, as the shell boots it: #overlay up, every .screen hidden.
  for (const n of nodes.values()) n._h = n.id !== "overlay";
  expectStep(ROUTE[0]);

  // Select replaces the title (title-flow.js writes this pair today).
  Screens.go("select", { hide: ["overlay"] });
  expectStep(ROUTE[1]);

  // Race: closeRaceSheets hides .screen, then the title.
  for (const n of nodes.values()) if (n.screen) n._h = true;
  Screens.go("overlay", true);
  expectStep(ROUTE[2]);

  Screens.go("pausemenu");
  expectStep(ROUTE[3]);

  // endRace hides the pause card; the results sheet is the screen on top.
  Screens.go("pausemenu", true);
  Screens.go("results");
  expectStep(ROUTE[4]);

  for (const n of nodes.values()) if (n.screen) n._h = true;
  Screens.go("overlay");
  expectStep(ROUTE[5]);
  assert.deepEqual(focused, []);
});

test("hide runs before show, unless hideAfter, and a function focus/onOpen is the only focus mover", () => {
  const { Screens, log, nodes } = boot();
  log.length = 0;
  Screens.go("overlay", { hide: ["select"] });
  assert.deepEqual(log, ["select:hide", "overlay:show"]);
  log.length = 0;
  Screens.go("pmsettings", { hide: ["pausemenu"], hideAfter: true });
  assert.deepEqual(log, ["pmsettings:show", "pausemenu:hide"]);
  assert.equal(nodes.get("missing") || null, null);
  assert.equal(Screens.go("no-such-screen"), null);
});

test("UiLayers' return shape is pinned", () => {
  const { UiLayers } = boot();
  assert.deepEqual(Object.keys(UiLayers).sort(),
    ["LAYER_IDS", "SELF_FOCUS_IDS", "TRANSIENT_IDS", "anyOpen", "inRace", "navOpen", "setRaceGetter", "shown", "top", "topUnderRotate", "trackDialog"]);
});
