// MANIFEST SHORTCUTS REACH THE TITLE DOORS. manifest.json `shortcuts` open `./?go=<door>`; js/ui/deep-link.js maps the four
// allowed doors to title buttons, clicks one once the bare title is live, and strips the param. Anything else is ignored.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = readFileSync(new URL("../../js/ui/deep-link.js", import.meta.url), "utf8");
const MANIFEST = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));

function boot({ search = "", overlayHidden = false, inRace = false, top = null, missing = [], unwired = false, stuck = false } = {}) {
  const clicks = [], replaced = [], logs = [];
  const timers = [];
  const buttons = new Map();
  const btn = (id) => {
    if (!buttons.has(id)) buttons.set(id, { id, hidden: false, disabled: false, dataset: {},
      onclick: unwired ? null : () => clicks.push(id + (buttons.get(id).dataset.openTab ? ">" + buttons.get(id).dataset.openTab : "")), click() { if (this.onclick) this.onclick(); } });
    return buttons.get(id);
  };
  const benches = [], calls = { rig: 0 };
  const ctx = vm.createContext({
    LazyBundles: { live: () => ({ ensurePerfRig: () => { calls.rig++; return Promise.resolve(true); } }) },
    BenchRun: { fromLink: (id, ready) => { benches.push([id, replaced.length, ready()]); } },
    location: { search, pathname: "/f1-game/", hash: "#x" },
    history: { replaceState: (_s, _t, url) => { if (stuck) throw new Error("SecurityError"); replaced.push(url); } },
    URLSearchParams,
    UiLayers: { inRace: () => inRace, top: () => top },
    Log: { info: (_c, m) => logs.push(m) },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  const hub = { id: "dh-tab-schedule", click() { clicks.push("dh-tab-schedule"); } };
  const state = { hubUp: false };
  const G = { els: { overlay: { hidden: overlayHidden } },
    $: (id) => (id === "dh-tab-schedule" ? (state.hubUp ? hub : null) : missing.includes(id) ? null : btn(id)) };
  const out = ctx.DeepLink.create(G);
  return { benches, calls, out, clicks, replaced, logs, timers, state, G, DeepLink: ctx.DeepLink };
}

test("the four doors map to title buttons; unknown, inherited and empty values parse to nothing", () => {
  const { DeepLink } = boot();
  for (const [go, id] of [["race", "mb-race"], ["daily", "mb-daily"], ["nextgp", "mb-data"], ["garage", "mb-garage"]]) {
    assert.equal(DeepLink.parse("?go=" + go), go);
    assert.equal(DeepLink.DOORS[go], id);
  }
  for (const bad of ["", "?go=", "?go=constructor", "?go=__proto__", "?go=javascript:1", "?go=RACE", "?x=race"]) {
    assert.equal(DeepLink.parse(bad), null, bad);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(DeepLink, "onBack"), false, "onBack stays internal");
});

test("on a live title the door button is clicked once and the param is stripped (other params and the hash survive)", () => {
  const r = boot({ search: "?go=race&seed=7" });
  assert.deepEqual(r.clicks, [], "boot wiring gets to finish first");
  r.timers.shift()();
  assert.deepEqual(r.clicks, ["mb-race"]);
  assert.equal(r.timers.length, 0);
  assert.deepEqual(r.replaced, ["/f1-game/?seed=7#x"]);
});

test("a link with no go param does nothing and leaves the URL alone", () => {
  const r = boot({ search: "?seed=7" });
  assert.deepEqual(r.clicks, []);
  assert.deepEqual(r.replaced, []);
  assert.equal(r.timers.length, 0);
});

test("shortcuts wait for handlers bound later in the same boot stack", () => {
  for (const [go, id] of [["race", "mb-race"], ["daily", "mb-daily"], ["nextgp", "mb-data"], ["garage", "mb-garage"]]) {
    const r = boot({ search: "?go=" + go, unwired: true });
    assert.equal(r.G.$(id).onclick, null, "the initial door has no handler yet");
    assert.deepEqual(r.clicks, []);
    assert.equal(r.timers.length, 1, "first dispatch waits for synchronous wiring");
    r.G.$(id).onclick = () => r.clicks.push(id);
    r.state.hubUp = true;
    r.timers.shift()();
    assert.deepEqual(r.clicks, [id]);
    if (go === "nextgp") assert.equal(r.G.$(id).dataset.openTab, "schedule", "the late-bound handler reads the tab off the door");
    assert.equal(r.timers.length, 0, "each wired shortcut is handled once");
  }
});

test("mid-race, or with a layer over the title, the door waits instead of firing", () => {
  for (const state of [{ inRace: true }, { overlayHidden: true }, { top: { id: "career-hub" } }]) {
    const r = boot({ search: "?go=garage", ...state });
    r.timers.shift()();
    assert.deepEqual(r.clicks, []);
    assert.equal(r.timers.length, 1, "one retry is queued after dispatch checks the title");
  }
});

test("a missing door button is dropped with a log line, never a throw", () => {
  const r = boot({ search: "?go=daily", missing: ["mb-daily"] });
  r.timers.shift()();
  assert.deepEqual(r.clicks, []);
  assert.ok(r.logs.some((m) => /door unavailable/.test(m)), r.logs.join("|"));
});

// UI hunt 3: polling 10 s for #dh-tab-schedule missed a slow first load; the
// door now carries the tab and game.js's handler opens the hub ON it.
test("NEXT GP opens the hub on the schedule tab through the door, with no tab polling", () => {
  const r = boot({ search: "?go=nextgp" });
  r.timers.shift()();
  assert.deepEqual(r.clicks, ["mb-data>schedule"], "the door is pressed carrying the schedule tab");
  assert.equal(r.timers.length, 0, "nothing waits on the hub bundle");
  const plain = boot({ search: "?go=race" }); plain.timers.shift()();
  assert.deepEqual(plain.clicks, ["mb-race"], "other doors carry no tab");
});

// LEARN's thumb trainer (#thumb-trainer): the Learn door carries the lesson, and the param stays so an iPhone's
// Add to Home Screen, which saves the page URL, makes an icon that reopens the drill.
test("THUMBS presses the Learn door carrying the trainer lesson and keeps its param", () => {
  const r = boot({ search: "?go=thumbs" });
  r.timers.shift()();
  assert.deepEqual(r.clicks, ["mb-learn"]);
  assert.equal(r.G.$("mb-learn").dataset.openLesson, "thumbs");
  assert.deepEqual(r.replaced, [], "the Home Screen URL keeps ?go=thumbs");
});

test("every manifest shortcut is in scope, has an icon on disk, and ?go= urls are exactly the consumer's allow-list", () => {
  const goUrls = [];
  assert.ok(MANIFEST.shortcuts.length >= 4);
  for (const s of MANIFEST.shortcuts) {
    const u = new URL(s.url, "https://x.test/f1-game/");
    assert.ok(u.pathname.startsWith("/f1-game/"), "in scope: " + s.url);
    if (u.searchParams.has("go")) goUrls.push(u.searchParams.get("go"));
    for (const i of s.icons) readFileSync(new URL("../../" + i.src, import.meta.url));
  }
  const ctx = vm.createContext({ location: { search: "" }, URLSearchParams });
  vm.runInContext(SRC + ";globalThis.D = DeepLink;", ctx);
  assert.deepEqual([...goUrls].sort(), Object.keys(ctx.D.DOORS).sort());
  assert.ok(MANIFEST.shortcuts.slice(0, 4).some((s) => /controller/.test(s.url)), "phone controller stays in the four Android shows");
});

// UI hunt 2026-10-29 #2: the Android back button / iOS edge swipe left the game from any screen, mid-race too.
test("BACK IS ESCAPE: one sentinel entry; a back closes the top layer or pauses the race, then re-arms", () => {
  const pushes = [], win = {}, clicks = [];
  const history = {
    state: null,
    pushState(s) { pushes.push(s); this.state = s; },
    replaceState(s) { this.state = s; },
  };
  const env = { escape: false, inRace: false };
  const ctx = vm.createContext({
    location: { search: "", pathname: "/f1-game/", hash: "" }, history, URLSearchParams,
    UiLayers: { inRace: () => env.inRace, top: () => null },
    TopModal: { escapeTop: () => { if (env.escape) clicks.push("door"); return env.escape; } },
    Log: { info() {} }, setTimeout() {},
    window: { addEventListener: (t, fn) => { win[t] = fn; } },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  const G = { els: { overlay: { hidden: false } }, $: (id) => (id === "pausebtn" ? { click: () => clicks.push(id) } : null) };
  ctx.DeepLink.create(G);
  assert.equal(pushes.length, 1, "boot pushes ONE sentinel");
  assert.equal(history.state[ctx.DeepLink.MARK], 1);
  win.pointerdown();
  assert.equal(pushes.length, 1, "a tap while the sentinel is up pushes nothing");
  assert.equal(history.state[ctx.DeepLink.BASE], 1, "the sentinel sits on a BASE-stamped entry");
  const back = () => { history.state = { [ctx.DeepLink.BASE]: 1 }; win.popstate(); };   // the browser pops the sentinel onto its base
  env.escape = true; back();
  assert.deepEqual(clicks, ["door"], "a layer is up: its Escape door is pressed");
  assert.equal(pushes.length, 2, "…and the sentinel is re-armed");
  env.escape = false; env.inRace = true; back();
  assert.deepEqual(clicks, ["door", "pausebtn"], "mid-race with nothing open: pause");
  assert.equal(pushes.length, 3);
  env.inRace = false; back();
  assert.equal(pushes.length, 3, "the bare title lets the back stand: the next one leaves the game");
  win.popstate();
  assert.equal(pushes.length, 3, "no loop: a pop with nothing to do pushes nothing");
  win.keydown();
  assert.equal(pushes.length, 4, "the next tap or key re-arms it");
  win.popstate();
  assert.equal(pushes.length, 4, "a forward step onto the sentinel is ignored");
  // A HOW TO PLAY section link (#htp-driving) is a fragment navigation and
  // fires popstate with the URL changed: it must not close the open sheet.
  env.escape = true; clicks.length = 0;
  history.state = null; win.popstate();   // #htp-driving: a fresh entry, no state
  assert.deepEqual(clicks, [], "a fragment navigation is not a back");
  // HTP close rewrites the URL keeping history.state; the NEXT section jump
  // is again a fresh unstamped entry and must still be ignored.
  win.pointerdown(); history.replaceState(history.state, ""); history.state = null; win.popstate();
  assert.deepEqual(clicks, [], "a second section jump after a close is not a back either");
  back();
  assert.deepEqual(clicks, ["door"], "a real back off the re-armed sentinel still closes the top layer");
});

// UI hunt 3: back pressed the door directly, skipping the handlers that take
// Escape first (circuit search clears, garage camera panel shuts, peek ends).
test("BACK asks Escape first: an inner handler that claims it keeps the screen; unclaimed falls to the door", () => {
  const pushes = [], win = {}, clicks = [], seen = [];
  const history = { state: null, pushState(s) { pushes.push(s); this.state = s; }, replaceState(s) { this.state = s; } };
  const env = { claim: false, layer: { id: "select" } };
  class KeyboardEvent { constructor(type, o) { Object.assign(this, o, { type, defaultPrevented: false }); } preventDefault() { this.defaultPrevented = true; } }
  const focused = { dispatchEvent(ev) { seen.push(ev.key); win.keydown(ev); if (env.claim) ev.preventDefault(); return !ev.defaultPrevented; } };
  const ctx = vm.createContext({
    location: { search: "", pathname: "/f1-game/", hash: "" }, history, URLSearchParams, KeyboardEvent,
    document: { activeElement: focused, readyState: "loading", addEventListener() {} },
    UiLayers: { inRace: () => false, top: () => env.layer },
    TopModal: { escapeTop: () => { clicks.push("door"); return true; } },
    Log: { info() {} }, setTimeout() {},
    window: { addEventListener: (t, fn) => { win[t] = fn; } },
  });
  ctx.window.UiLayers = ctx.UiLayers;
  vm.runInContext(MODAL_SRC, ctx, { filename: absSrc("js/ui/modal.js") });
  if (ctx.window.TopModal.escapeFirst) ctx.TopModal.escapeFirst = ctx.window.TopModal.escapeFirst;
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  ctx.DeepLink.create({ els: { overlay: { hidden: false } }, $: () => null });
  const back = () => { history.state = { [ctx.DeepLink.BASE]: 1 }; win.popstate(); };
  env.claim = true; back();
  assert.deepEqual(seen, ["Escape"], "the focused element hears Escape");
  assert.deepEqual(clicks, [], "a claimed Escape does not press the door");
  assert.equal(pushes.length, 2, "…and still counts as taken: the sentinel re-arms once, not from our own key");
  env.claim = false; back();
  assert.deepEqual(clicks, ["door"], "unclaimed: the layer's door, as before");
  env.layer = null; clicks.length = 0; seen.length = 0; back();
  assert.deepEqual(seen, [], "no layer up: no synthetic key");
  // REPOSITION TOUCH CONTROLS hides every layer but ends on Escape (dock-layout.js).
  ctx.document.body = { hasAttribute: (k) => k === "data-dock-edit" };
  clicks.length = 0; seen.length = 0;
  env.claim = true; back();
  assert.deepEqual(seen, ["Escape"], "dock edit mode hears BACK as its Escape");
  assert.deepEqual(clicks, [], "…and nothing else is pressed");
});

test("a ?go= link keeps the sentinel: the param strip preserves history.state", () => {
  const history = { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; } };
  const ctx = vm.createContext({
    location: { search: "?go=race", pathname: "/f1-game/", hash: "" }, history, URLSearchParams,
    UiLayers: { inRace: () => false, top: () => null }, Log: { info() {} }, setTimeout() {},
    window: { addEventListener() {} },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  ctx.DeepLink.create({ els: { overlay: { hidden: false } }, $: () => null });
  assert.equal(history.state && history.state[ctx.DeepLink.MARK], 1);
});

// UI hunt 3: every HOW TO PLAY section link pushed a fragment entry that the
// back gesture then spent silently before it could close the sheet.
test("a section contents link scrolls in place and replaces the hash: no history entry", () => {
  const replaced = [], scrolled = [], synced = [];
  const history = { state: { apexBase: 1 }, pushState() { throw new Error("no push"); }, replaceState(s, _t, url) { replaced.push(url); } };
  const section = { id: "htp-racing", scrollIntoView: (o) => scrolled.push(o.block) };
  const sheet = { querySelectorAll: () => [{ id: "htp-controls" }, section] };
  const ctx = vm.createContext({
    location: { search: "", pathname: "/f1-game/", hash: "" }, history, URLSearchParams,
    AriaState: { sync: () => synced.push(1) },
    UiLayers: { inRace: () => false, top: () => null }, Log: { info() {} }, setTimeout() {},
    window: { addEventListener() {} },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  const link = (href, inNav = true) => {
    const a = { getAttribute: () => href, closest: (sel) => (sel === "a[href^='#']" ? a : sel === "dialog, .sheet" ? sheet : inNav ? {} : null) };
    return { target: { closest: (sel) => a.closest(sel) }, button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  };
  const e = link("#htp-racing");
  ctx.DeepLink.onSectionLink(e);
  assert.equal(e.defaultPrevented, true, "the fragment navigation (a new entry) is cancelled");
  assert.deepEqual(scrolled, ["start"]);
  assert.deepEqual(replaced, ["#htp-racing"], "the hash still follows for aria-current, by replace");
  assert.equal(synced.length, 1, "aria-current repaints without a hashchange");
  const outside = link("#htp-racing", false); ctx.DeepLink.onSectionLink(outside);
  assert.equal(outside.defaultPrevented, false, "a link outside the contents navs is untouched");
  const missing = link("#nowhere"); ctx.DeepLink.onSectionLink(missing);
  assert.equal(missing.defaultPrevented, false, "a link with no target falls back to the browser");
});

// PIN (tip f43a1452, before escapeFirst moved): one keydown-Escape table for the
// three sources #7924 names, plus search-clear-before-BACK. Circuit search is the
// real select-screen.js listener. Settings search is the real settings-search.js
// listener. Touch BACK is deep-link's popstate. Keyboard is a keydown at the
// field. Pad B is the two dispatches pad-menu.js uses: keydown at the field for
// a non-dialog, and a cancel event on a wired dialog. A push "during" the
// dispatch is a real key re-arming the sentinel; "after" is BACK re-arming once
// the synthetic Escape (synthEsc) has finished.
const SELECT_SRC = readFileSync(new URL("../../js/ui/select-screen.js", import.meta.url), "utf8");
const SETTINGS_SEARCH_SRC = readFileSync(new URL("../../js/ui/settings-search.js", import.meta.url), "utf8");
const MODAL_SRC = readFileSync(new URL("../../js/ui/modal.js", import.meta.url), "utf8");
const CIRCUIT_ESC = (() => {
  const mark = 'if (!t || t.id !== "sel-track-search" || !t.value) return false;';
  const at = SELECT_SRC.indexOf(mark);
  const head = SELECT_SRC.lastIndexOf("window.TopModal?.claimEscape((e) => {", at);
  const tail = SELECT_SRC.indexOf("\n});", at);
  if (head < 0 || tail < 0) throw new Error("circuit search Escape claim moved");
  return SELECT_SRC.slice(head, tail + "\n});".length);
})();

const ESCAPE_ROWS = [
  { id: "touch BACK, circuit search filled", source: "back", field: "circuit", value: "spa", trace: ["clear"], pushes: ["after"], valueAfter: "" },
  { id: "touch BACK, circuit search empty", source: "back", field: "circuit", value: "", trace: ["door"], pushes: ["after"], valueAfter: "" },
  { id: "touch BACK, settings search filled", source: "back", field: "settings", value: "aero", trace: ["clear"], pushes: ["after"], valueAfter: "" },
  { id: "touch BACK, settings search empty", source: "back", field: "settings", value: "", trace: ["door"], pushes: ["after"], valueAfter: "" },
  { id: "keyboard Escape, circuit search filled", source: "key", field: "circuit", value: "spa", trace: ["clear"], pushes: ["during"], valueAfter: "" },
  { id: "keyboard Escape, circuit search empty", source: "key", field: "circuit", value: "", trace: ["door"], pushes: ["during"], valueAfter: "" },
  { id: "keyboard Escape, settings search filled", source: "key", field: "settings", value: "aero", trace: ["clear"], pushes: ["during"], valueAfter: "" },
  { id: "keyboard Escape, settings search empty", source: "key", field: "settings", value: "", trace: ["door"], pushes: ["during"], valueAfter: "" },
  { id: "pad B key, circuit search filled", source: "pad-key", field: "circuit", value: "spa", trace: ["clear"], pushes: ["during"], valueAfter: "" },
  { id: "pad B key, circuit search empty", source: "pad-key", field: "circuit", value: "", trace: ["door"], pushes: ["during"], valueAfter: "" },
  { id: "pad B key, settings search filled", source: "pad-key", field: "settings", value: "aero", trace: ["clear"], pushes: ["during"], valueAfter: "" },
  { id: "pad B key, settings search empty", source: "pad-key", field: "settings", value: "", trace: ["door"], pushes: ["during"], valueAfter: "" },
  { id: "pad B cancel, circuit search stays (keydown-only clear)", source: "pad-cancel", field: "circuit", value: "spa", trace: ["door"], pushes: [], valueAfter: "spa" },
  { id: "pad B cancel, circuit search empty", source: "pad-cancel", field: "circuit", value: "", trace: ["door"], pushes: [], valueAfter: "" },
  { id: "pad B cancel, settings search filled", source: "pad-cancel", field: "settings", value: "aero", trace: ["clear"], pushes: [], valueAfter: "" },
  { id: "pad B cancel, settings search empty", source: "pad-cancel", field: "settings", value: "", trace: ["door"], pushes: [], valueAfter: "" },
];

function runEscapeRow(row) {
  const trace = [], pushes = [];
  let inDispatch = false;
  const history = {
    state: null,
    pushState(s) { pushes.push(inDispatch ? "during" : "after"); this.state = s; },
    replaceState(s) { this.state = s; },
  };
  function bind(node) {
    node._L = [];
    node.addEventListener = (type, fn, opt) => {
      node._L.push({ type, fn, capture: opt === true || !!(opt && opt.capture) });
    };
    node.dispatchEvent = (ev) => deliver(node, ev);
    return node;
  }
  function deliver(target, ev) {
    ev.target = target;
    inDispatch = true;
    try {
      for (const node of [window, document, target]) {
        for (const L of node._L) if (L.type === ev.type && L.capture) L.fn.call(node, ev);
        if (ev._stop) return;
      }
      for (const L of target._L) if (L.type === ev.type && !L.capture) L.fn.call(target, ev);
    } finally { inDispatch = false; }
  }
  function KeyEvent(type, init = {}) {
    this.type = type;
    this.defaultPrevented = false;
    this._stop = false;
    Object.assign(this, init);
  }
  KeyEvent.prototype.preventDefault = function () { this.defaultPrevented = true; };
  KeyEvent.prototype.stopPropagation = function () { this._stop = true; };
  const circuit = bind({ id: "sel-track-search", value: "", dataset: {}, closest: () => null });
  const settings = bind({
    id: "pm-find", value: "", dataset: {},
    closest: (sel) => (sel === "[data-settings-search]" ? {} : null),
    oninput() { trace.push("clear"); },
  });
  const door = { id: "sel-back", disabled: false, click() { trace.push("door"); } };
  const layer = bind({
    id: "select", tagName: "DIALOG", hidden: true, open: false, tabIndex: 0,
    showModal() { this.open = true; }, close() { this.open = false; },
    hasAttribute: () => false, setAttribute() {}, getAttribute: (k) => (k === "data-esc-close" ? "sel-back" : null),
    contains: () => false, querySelectorAll: () => [],
  });
  const window = bind({});
  const document = bind({
    readyState: "loading", body: { hasAttribute: () => false }, activeElement: circuit,
    getElementById: (id) => (id === "sel-back" ? door : null),
    querySelectorAll: () => [],
  });
  const layers = { inRace: () => false, top: () => layer, trackDialog() {} };
  const ctx = vm.createContext({
    window, document, history, location: { search: "", pathname: "/", hash: "" },
    URLSearchParams, KeyboardEvent: KeyEvent, Event: KeyEvent, Log: { info() {}, warn() {} },
    setTimeout() {}, UiLayers: layers, applyTrackSearch() { trace.push("clear"); },
    MutationObserver: function MutationObserver() {}, HTMLDialogElement: function HTMLDialogElement() {},
  });
  ctx.MutationObserver.prototype.observe = function () {};
  ctx.window.UiLayers = layers;
  // modal.js first, as the shell loads it: the two searches claim Escape on its registry (#7924 m8).
  vm.runInContext(MODAL_SRC, ctx, { filename: absSrc("js/ui/modal.js") });
  ctx.TopModal = ctx.window.TopModal;
  vm.runInContext(CIRCUIT_ESC, ctx, { filename: absSrc("js/ui/select-screen.js") });
  vm.runInContext(SETTINGS_SEARCH_SRC, ctx, { filename: absSrc("js/ui/settings-search.js") });
  ctx.window.TopModal.wire(layer);
  ctx.document.addEventListener("keydown", ctx.TopModal.onEscape, true);
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  ctx.DeepLink.create({ els: { overlay: { hidden: false } }, $: () => null });
  pushes.length = 0;
  const field = row.field === "settings" ? settings : circuit;
  field.value = row.value;
  document.activeElement = field;
  // The sentinel is spent (a back already popped it). A real key re-arms during
  // the event; BACK's synthetic Escape must not, so onBack re-arms once after.
  history.state = { [ctx.DeepLink.BASE]: 1 };
  if (row.source === "back") window._L.find((L) => L.type === "popstate").fn();
  else if (row.source === "pad-cancel") layer.dispatchEvent(new ctx.Event("cancel", { cancelable: true }));
  else {
    const init = { key: "Escape", bubbles: true, cancelable: true };
    if (row.source === "key") init.code = "Escape";
    field.dispatchEvent(new ctx.KeyboardEvent("keydown", init));
  }
  return { trace: [...trace], pushes: [...pushes], value: field.value };
}

for (const row of ESCAPE_ROWS) {
  test(`escape sources: ${row.id}`, () => {
    assert.deepEqual(runEscapeRow(row), { trace: row.trace, pushes: row.pushes, value: row.valueAfter }, row.id);
  });
}

// BEAT THIS GHOST (#13569): an OPENED #ghost= link stages the TT and shows the one-tap start card (after the
// results-sheet bundle it rides loads); a PASTED code (openChallenge) keeps the stage-only path, no card.
test("stageChallenge shows the start card for an opened link, not for a pasted code", async () => {
  const shown = [], loads = [];
  const card = { show: (_G, d) => { shown.push(d.track); return { track: d.track }; } };
  const decoded = { ok: true, track: "monza", day: null, cond: { weather: "rain", tod: "dusk" }, ghost: { time: 81.3 } };
  const ctx = vm.createContext({
    UiLayers: { inRace: () => false },
    Log: { info() {}, warn() {} },
    Tracks: { LIST: [{ id: "spa" }, { id: "monza" }] },
    GameModes: { enter: (G, mode) => { G.flow = mode; } },
    GameResults: { ensureLoaded: () => { loads.push(1); ctx.GhostChallengeCard = card; return Promise.resolve(true); } },
    GhostShare: { decode: async () => decoded, installGuest: () => true, clearGuest() {} },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  const G = () => ({ daily: { select() {}, stop() {} }, resetRaceDraft() {} });
  const h = { today: "2026-12-19", restoreFreePlay() {}, open() {} };
  const g1 = G();
  const staged = ctx.DeepLink.stageChallenge(g1, decoded, h);
  assert.equal(staged.ok, true);
  assert.equal(g1.trackIdx, 1);
  assert.equal(g1.raceWeather, "rain");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(shown, ["monza"], "the opened link shows the card");
  assert.equal(loads.length, 1, "after loading the results-sheet bundle it rides");
  const pasted = await ctx.DeepLink.openChallenge("APXG1.p.x", G(), h);
  assert.equal(pasted.ok, true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(shown, ["monza"], "a pasted code stays stage-only");
});

test("openChallenge resets GhostChallengeCard armed when a pasted code is installed", async () => {
  let armed = true;
  const decoded = { ok: true, track: "monza", day: null, cond: { weather: "rain", tod: "dusk" }, ghost: { time: 81.3 } };
  const ctx = vm.createContext({
    UiLayers: { inRace: () => false },
    Log: { info() {}, warn() {} },
    Tracks: { LIST: [{ id: "monza" }] },
    GameModes: { enter: (G, mode) => { G.flow = mode; G.session = mode; } },
    GhostShare: { decode: async () => decoded, installGuest: () => true, clearGuest() {}, hasGuest: () => true },
    GhostChallengeCard: { disarm() { armed = false; }, show() { armed = true; } },
  });
  vm.runInContext(SRC + ";globalThis.DeepLink = DeepLink;", ctx, { filename: absSrc("js/ui/deep-link.js") });
  const G = { daily: { select() {}, stop() {} }, resetRaceDraft() {} };
  const pasted = await ctx.DeepLink.openChallenge("APXG1.p.x", G, { today: "2026-12-19", restoreFreePlay() {}, open() {} });
  assert.equal(pasted.ok, true);
  assert.equal(armed, false, "a pasted code clears the link-only result strip");
});

// #16442 member 3: `?bench=<id>` hands one BENCHMARK test to BenchRun.fromLink, which knows the real ids.
const turn = async (r) => { const fn = r.timers.shift(); if (fn) fn(); for (let i = 0; i < 6; i++) await Promise.resolve(); };
test("?bench= leaves the address first, then is handed over once, and no door opens with it (#16442)", async () => {
  for (const id of ["compare", "<script>", ""]) {
    const r = boot({ search: "?bench=" + encodeURIComponent(id) + "&go=race&seed=7" });
    assert.deepEqual(r.replaced, ["/f1-game/?seed=7"], "gone with any #link before anything runs, so a reload does not repeat it");
    assert.deepEqual(r.benches, []);
    await turn(r);
    assert.deepEqual(r.benches, [[id, 1, true]]);
    assert.deepEqual([r.timers.length, r.clicks], [0, []]);
  }
  const busy = boot({ search: "?bench=paths", inRace: true });
  await turn(busy);
  assert.deepEqual(busy.benches, [["paths", 1, false]], "a race under way is not the bare title");
});

test("?bench= does not run where the address cannot be changed (#16442)", async () => {
  const r = boot({ search: "?bench=paths", stuck: true });
  while (r.timers.length) await turn(r);
  assert.deepEqual([r.benches, r.calls.rig], [[], 0], "it would start over on every reload");
});
