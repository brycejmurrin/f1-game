// arm-confirm-characterization — the five arm-to-confirm sites, pinned by behaviour (#9576 m1).
//
// A destructive button arms on the first press (label / class / aria change), runs its action on a
// second press inside the window, and (where the site has a window) reverts when the window lapses.
// Five sites implement that by hand:
//   1. G.armConfirm (js/game.js)                       — no window, dataset.armed, class "armed"
//   2. LOAD / RESET in js/ui/settings-export-body.js   — 4000 ms, "<label> — OVERWRITE …?"
//   3. #pm-quit / #pm-restart in js/ui/pause-opts.js    — 5000 ms (350 ms ghost floor), "TAP AGAIN"
//   4. COPY ALL in js/lighting/tuner-panel.js          — 20000 ms, "COPY TO <n>?", class "on"
//   5. HERE → ALL in js/camera/tuner-panel.js          — 20000 ms, "COPY TO ALL?", class "on"
// This file drives each one only through its public surface (buttons, onclick, exported API) under a
// manual clock, so it passes unchanged before and after the arm logic moves into js/ui/dom.js
// (Dom.armConfirm / Dom.armSlot). Every VM context loads Dom first (loadDom), as the page does.
//
// Run: node --test tests/unit/arm-confirm-characterization.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { seedSaveMigrate, seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { camModesStub } from "../helpers/camera-modes.mjs";
import { read } from "../helpers/root.mjs";
import { GAME_REL, symbolSource } from "../helpers/game-source.mjs";

const run = (ctx, file, src = read(file)) => vm.runInContext(src, ctx, { filename: absSrc(file) });

// A manual clock: setTimeout/clearTimeout queue, performance.now() on the same time line, and
// advance(ms) firing every due callback in (due time, insertion) order.
function makeClock(start = 1_000_000) {
  let now = start, seq = 0;
  const q = new Map();
  return {
    now: () => now,
    performance: { now: () => now },
    setTimeout: (fn, ms) => { q.set(++seq, { fn, at: now + (Number(ms) || 0) }); return seq; },
    clearTimeout: (id) => { q.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of q) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        q.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = end;
    },
  };
}
const timerGlobals = (c) => ({ setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, performance: c.performance });

// ── 1. G.armConfirm ─────────────────────────────────────────────────────────
// Dom.armConfirm once the refactor lands. The slice fallback exists ONLY so this same file passes on the
// pre-move tree, where the function lives in game.js (whose boot a unit test cannot run).
function loadArmConfirm() {
  const clock = makeClock(), dom = makeDom();
  const ctx = vm.createContext({ document: dom.document, ...timerGlobals(clock) });
  ctx.window = ctx;
  seedLog(ctx);
  loadDom(ctx);
  if (vm.runInContext("typeof Dom.armConfirm", ctx) === "function") return { clock, dom, armConfirm: vm.runInContext("Dom.armConfirm", ctx) };
  run(ctx, GAME_REL, symbolSource("function armConfirm(btn, armedText, action)"));
  return { clock, dom, armConfirm: vm.runInContext("armConfirm", ctx) };
}

test("G.armConfirm: arms, confirms on the second press, restores the aria-label, never expires", () => {
  const { clock, dom, armConfirm } = loadArmConfirm();
  const btn = dom.document.createElement("button");
  btn.textContent = "✕"; btn.setAttribute("aria-label", "Delete livery");
  let ran = 0;
  const press = () => armConfirm(btn, "DELETE?", () => { ran++; });
  assert.equal(press(), false, "first press arms");
  assert.equal(btn.textContent, "DELETE?");
  assert.equal(btn.dataset.armed, "1");
  assert.ok(btn.classList.contains("armed"));
  assert.equal(btn.getAttribute("aria-label"), "Confirm: Delete livery. Press again");
  assert.equal(ran, 0);
  clock.advance(60_000);
  assert.equal(btn.textContent, "DELETE?", "no window: still armed after 60 s");
  assert.ok(btn.classList.contains("armed"));
  assert.equal(press(), true, "second press confirms");
  assert.equal(ran, 1);
  assert.equal(btn.dataset.armed, undefined);
  assert.ok(!btn.classList.contains("armed"));
  assert.equal(btn.getAttribute("aria-label"), "Delete livery", "aria-label restored on confirm");
  // The site does not restore the text: the caller's action owns the label after a confirm.
  assert.equal(btn.textContent, "DELETE?");
  assert.equal(press(), false, "a third press arms again");
  assert.equal(ran, 1);

  const plain = dom.document.createElement("button");   // no aria-label: none is invented
  plain.textContent = "RESET";
  armConfirm(plain, "SURE?", () => {});
  assert.equal(plain.getAttribute("aria-label"), null);
  assert.ok(plain.classList.contains("armed"));
});

// ── 2. settings-export-body LOAD / RESET ─────────────────────────────────────
// Trimmed from tests/unit/settings-export.test.mjs boot()/bootImportUI().
function bootFiles() {
  const clock = makeClock(), dom = makeDom();
  const disk = new Map([["apex26.customTeam", JSON.stringify({ name: "Old team" })]]);
  let opens = 0;
  const create = dom.document.createElement;
  dom.document.createElement = (tag) => { const el = create(tag); if (tag === "input") el.click = () => { opens++; }; return el; };
  dom.document.getElementById = (id) => dom.document.querySelector("#" + id);
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob, ...timerGlobals(clock),
    document: dom.document, location: { reload() {} }, navigator: { userAgent: "test" },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    GameAudio: {}, Input: { keysAreDefault: () => true, padsAreDefault: () => true },
    GfxQuality: { defaultId: () => "high", isIPhone: () => false },
    GarageDefaults: { has: () => false, file: () => ({ format: "apex26-garage-v1", garage: { team: 0 } }) },
    localStorage: {
      get length() { return disk.size; }, key: (i) => [...disk.keys()][i],
      getItem: (k) => (disk.has(k) ? disk.get(k) : null), setItem: (k, v) => disk.set(k, v), removeItem: (k) => disk.delete(k),
    },
  };
  sb.window = sb;
  const ctx = ensureM4(vm.createContext(sb));
  seedSaveMigrate(ctx);
  run(ctx, "js/core/store.js");
  sb.GameStore = vm.runInContext("GameStore", ctx);
  for (const f of ["js/ui/dock-layout.js", "js/input/controller-profiles.js", "js/car/custom-liveries.js", "js/ui/settings-export.js"]) run(ctx, f);
  loadDom(ctx);
  seedSaveFile(ctx);
  run(ctx, "js/ui/settings-export-body.js");
  const SettingsExport = vm.runInContext("SettingsExport", ctx);
  SettingsExport.create({ gfx: { isMobile: false }, soundOn: false });
  dom.body.appendChild(SettingsExport.garageRow());
  return { clock, dom, opens: () => opens, load: dom.byId("cs-garage-load"), reset: dom.byId("cs-garage-reset") };
}
const LOAD = "LOAD GARAGE FILE", LOAD_ARMED = "LOAD GARAGE FILE — OVERWRITE THE GARAGE?";
const RESET = "RESET GARAGE TO DEFAULTS", RESET_ARMED = "RESET GARAGE TO DEFAULTS — OVERWRITE THE GARAGE WITH DEFAULTS?";

test("settings files: LOAD arms, confirms to the file picker, and a 4000 ms window reverts it", () => {
  const b = bootFiles();
  assert.equal(b.load.textContent, LOAD);
  b.load.click();
  assert.equal(b.load.textContent, LOAD_ARMED);
  assert.equal(b.opens(), 0, "the first press only arms");
  b.load.click();
  assert.equal(b.opens(), 1, "the second press opens the picker");
  assert.equal(b.load.textContent, LOAD, "and puts the label back");

  b.load.click();
  b.clock.advance(3999);
  assert.equal(b.load.textContent, LOAD_ARMED, "still armed at 3999 ms");
  b.clock.advance(1);
  assert.equal(b.load.textContent, LOAD, "reverted at 4000 ms");
  b.load.click();
  assert.equal(b.opens(), 1, "a press after expiry arms instead of loading");
  assert.equal(b.load.textContent, LOAD_ARMED);
  b.clock.advance(3999);
  b.load.click();
  assert.equal(b.opens(), 2, "a press at 3999 ms confirms");
});

test("settings files: arming RESET disarms LOAD; RESET confirms on the second press and reverts at 4000 ms", async () => {
  const b = bootFiles();
  assert.equal(b.reset.textContent, RESET);
  b.load.click();
  b.reset.onclick();
  assert.equal(b.reset.textContent, RESET_ARMED);
  assert.equal(b.load.textContent, LOAD, "arming one button disarms the other");
  b.load.click();
  assert.equal(b.reset.textContent, RESET, "and back the other way");
  assert.equal(b.load.textContent, LOAD_ARMED);
  b.clock.advance(4000);
  assert.equal(b.load.textContent, LOAD);

  b.reset.onclick();
  b.clock.advance(3999);
  assert.equal(b.reset.textContent, RESET_ARMED, "still armed at 3999 ms");
  b.clock.advance(1);
  assert.equal(b.reset.textContent, RESET, "reverted at 4000 ms");
  b.reset.onclick();
  assert.equal(b.reset.textContent, RESET_ARMED, "a press after expiry arms again");
  await b.reset.onclick();
  assert.equal(b.reset.textContent, "RESET GARAGE TO DEFAULTS — 1 APPLIED, RELOADING…", "the second press resets (customTeam cleared)");
});

// ── 3. pause-opts #pm-quit / #pm-restart ─────────────────────────────────────
// Trimmed from tests/unit/pause-opts.test.mjs load(): capture-phase click listeners on #pausemenu run
// first; `handled` records the presses that reached the game's own button handler.
function bootPause() {
  const clock = makeClock(), listeners = [], handled = [];
  const button = (id, text) => {
    const attrs = new Map(), cls = new Set();
    return { id, textContent: text, disabled: false,
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      closest(sel) { return sel.split(",").map((s) => s.trim()).includes("#" + id) ? this : null; } };
  };
  const quit = button("pm-quit", "QUIT TO MENU"), restart = button("pm-restart", "RESTART RACE");
  const ids = new Map([["pm-quit", quit], ["pm-restart", restart],
    ["pausemenu", { id: "pausemenu", hidden: false, addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) }]]);
  const document = { readyState: "complete", documentElement: { dataset: {} },
    getElementById: (id) => ids.get(id) || null, addEventListener() {} };
  const store = new Map();
  const ctx = vm.createContext({ Math, Object, Array, JSON, String, Number, Date: { now: clock.now }, document,
    ...timerGlobals(clock), GameStore: { store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) } } });
  seedLog(ctx);
  loadDom(ctx);
  run(ctx, "js/ui/pause-opts.js", read("js/ui/pause-opts.js").replace(/^const\b/gm, "var"));
  function press(btn, extra = { isTrusted: false, detail: 0 }) {
    let stopped = false;
    const ev = { type: "click", target: btn, timeStamp: clock.now(), ...extra,
      stopImmediatePropagation() { stopped = true; }, stopPropagation() { stopped = true; }, preventDefault() {} };
    for (const l of listeners) if (l.type === "click" && l.capture) l.fn(ev);
    if (!stopped && !btn.disabled) handled.push(btn.id);
  }
  return { clock, quit, restart, press, handled, M: vm.runInContext("PauseOpts", ctx) };
}

test("pause QUIT/RESTART: TAP AGAIN arms, the second press reaches the game, 5000 ms reverts", () => {
  const h = bootPause();
  assert.equal(h.M.ARM_MAX_MS, 5000);
  assert.equal(h.M.ARM_MIN_MS, 350);
  for (const [btn, text] of [[h.quit, "QUIT TO MENU"], [h.restart, "RESTART RACE"]]) {
    h.handled.length = 0;
    assert.equal(btn.textContent, text);
    assert.equal(btn.getAttribute("aria-label"), null);
    h.press(btn);
    assert.deepEqual(h.handled, [], "the first press is swallowed");
    assert.equal(btn.textContent, "TAP AGAIN");
    assert.ok(btn.classList.contains("armed"));
    assert.equal(btn.getAttribute("aria-label"), "Confirm: " + text.toLowerCase());
    assert.ok(h.M.isArmed(btn.id));
    h.press(btn);
    assert.deepEqual(h.handled, [btn.id], "the second press runs the action");
    assert.equal(btn.textContent, text, "label restored on confirm");
    assert.ok(!btn.classList.contains("armed"));
    assert.equal(btn.getAttribute("aria-label"), null, "no aria-label before, none after");

    h.handled.length = 0;
    h.press(btn);
    h.clock.advance(4999);
    assert.equal(btn.textContent, "TAP AGAIN", "still armed at 4999 ms");
    h.clock.advance(1);
    assert.equal(btn.textContent, text, "reverted at 5000 ms");
    assert.ok(!btn.classList.contains("armed"));
    assert.equal(btn.getAttribute("aria-label"), null);
    h.press(btn);
    assert.deepEqual(h.handled, [], "a press after expiry arms instead of acting");
    assert.equal(btn.textContent, "TAP AGAIN");
    h.clock.advance(4999);
    h.press(btn);
    assert.deepEqual(h.handled, [btn.id], "a press at 4999 ms confirms");
  }
});

test("pause QUIT/RESTART: arming one disarms the other; a trusted pointer repeat under 350 ms is a ghost", () => {
  const h = bootPause();
  h.quit.setAttribute("aria-label", "Quit to menu");
  h.press(h.quit);
  h.press(h.restart);
  assert.deepEqual(h.handled, []);
  assert.equal(h.quit.textContent, "QUIT TO MENU");
  assert.equal(h.quit.getAttribute("aria-label"), "Quit to menu", "a prior aria-label comes back");
  assert.equal(h.restart.textContent, "TAP AGAIN");
  h.clock.advance(5000);

  const tap = { isTrusted: true, detail: 1 };
  h.press(h.quit, tap);
  h.clock.advance(349);
  h.press(h.quit, tap);
  assert.deepEqual(h.handled, [], "a 349 ms pointer repeat is the same double tap");
  assert.equal(h.quit.textContent, "TAP AGAIN");
  h.clock.advance(1);
  h.press(h.quit, tap);
  assert.deepEqual(h.handled, ["pm-quit"], "at 350 ms it confirms");
});

// ── 4. lighting tuner COPY ALL (MY EDITS / FULL LOOK) ────────────────────────
function bootLightTuner() {
  const clock = makeClock(), dom = makeDom();
  const copies = [];
  const ctx = vm.createContext({ Math, Object, Array, JSON, String, Number, document: dom.document, ...timerGlobals(clock),
    LightTune: { TUNE_DEFS: [], LT: {} }, LightStore: { tuned: () => 0 }, Tracks: { LIST: [{}, {}, {}, {}] } });
  ctx.window = ctx;
  seedLog(ctx);
  loadDom(ctx);
  run(ctx, "js/lighting/tuner-panel.js", read("js/lighting/tuner-panel.js") + "\n;globalThis.__panel = TunerPanel;");
  const G = { $: (id) => dom.byId(id), els: {}, ltKey: () => "monza|day|dry", setLightTune: () => true,
    persistLightTune() {}, applyLightTune() {}, setTimeOfDay: () => "day", weather: () => "dry", track: { def: { name: "Monza" } },
    copyLightTune: (id) => { copies.push(id); return { ok: true, tracks: 3, undo: {} }; }, restoreLightTune: () => true };
  const panel = ctx.__panel.create(G, { photoState: { mode: false } });
  panel.buildLightTunePanel();
  return { clock, copies, edits: dom.byId("lt-spread-edits"), look: dom.byId("lt-spread-look"), undo: dom.byId("lt-spread-undo") };
}

test("lighting COPY ALL: COPY TO <n>? arms, the second press copies and flashes 2200 ms, 20000 ms reverts", () => {
  const h = bootLightTuner();
  assert.equal(h.edits.textContent, "MY EDITS");
  assert.equal(h.look.textContent, "FULL LOOK");
  h.edits.click();
  assert.equal(h.edits.textContent, "COPY TO 3?");
  assert.ok(h.edits.classList.contains("on"));
  assert.deepEqual(h.copies, []);
  h.look.click();
  assert.equal(h.look.textContent, "COPY TO 3?");
  assert.ok(h.look.classList.contains("on"));
  assert.equal(h.edits.textContent, "MY EDITS", "arming one disarms the other");
  assert.ok(!h.edits.classList.contains("on"));
  h.look.click();
  assert.deepEqual(h.copies, ["look"], "the second press copies");
  assert.equal(h.look.textContent, "COPIED 3 ✓");
  assert.ok(!h.look.classList.contains("on"));
  assert.equal(h.undo.hidden, false);
  h.clock.advance(2199);
  assert.equal(h.look.textContent, "COPIED 3 ✓");
  h.clock.advance(1);
  assert.equal(h.look.textContent, "FULL LOOK", "labels restored 2200 ms after the copy");

  h.edits.click();
  h.clock.advance(19_999);
  assert.equal(h.edits.textContent, "COPY TO 3?", "still armed at 19999 ms");
  assert.ok(h.edits.classList.contains("on"));
  h.clock.advance(1);
  assert.equal(h.edits.textContent, "MY EDITS", "reverted at 20000 ms");
  assert.ok(!h.edits.classList.contains("on"));
  h.edits.click();
  assert.deepEqual(h.copies, ["look"], "a press after expiry arms instead of copying");
  assert.equal(h.edits.textContent, "COPY TO 3?");
  h.clock.advance(19_999);
  h.edits.click();
  assert.deepEqual(h.copies, ["look", "edits"], "a press at 19999 ms copies");
});

// ── 5. camera tuner HERE → ALL ───────────────────────────────────────────────
// Trimmed from tests/unit/camera-tuner-a11y.test.mjs bootPanel().
function bootCamTuner() {
  const clock = makeClock(), dom = makeDom();
  const disk = new Map([["trackId", "monza"], ["team", 1]]);
  const store = { get: (k, d) => (disk.has(k) ? disk.get(k) : d), set: (k, v) => { disk.set(k, JSON.parse(JSON.stringify(v))); return true; } };
  const mk = dom.document.createElement;
  dom.document.createElement = (tag) => { const e = mk(tag); if (tag === "select") e.options = e.children; return e; };
  dom.byId("ct-help-on").checked = false;
  dom.byId("camtune-inner");
  const G = { $: (id) => dom.byId(id), els: { pmsettings: dom.byId("pmsettings") }, store, camMode: 0, track: { def: { id: "spa" } }, teamIdx: 0, paused: false };
  const sb = { Math, JSON, Object, Array, String, Number, console, document: dom.document, ...timerGlobals(clock),
    GameStore: { store }, Teams: { LIST: [{ id: "mclaren" }, { id: "ferrari" }] },
    M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) }, ApexClipboard: { write: () => ({ then: () => {} }) } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  loadDom(ctx);
  const varRead = (f) => read(f).replace(/^const\b/gm, "var");
  run(ctx, "js/track/core/space.js", varRead("js/track/core/space.js"));
  run(ctx, "js/camera/offsets.js", varRead("js/camera/offsets.js"));
  ctx.CamTune.bindContext(() => ({ track: G.track.def.id, car: sb.Teams.LIST[G.teamIdx].id }));
  ctx.CamModes = camModesStub([{ id: "chase", label: "CHASE" }, { id: "cockpit", label: "COCKPIT" }]);
  run(ctx, "js/camera/tuner-panel.js", varRead("js/camera/tuner-panel.js") + "\n;globalThis.__panel = CamTunerEditor;");
  ctx.__panel.create(G).buildCamTunePanel();
  return { clock, btn: dom.byId("ct-copy-all-btn") };
}

test("camera HERE → ALL: COPY TO ALL? arms, the second press copies, 1800 ms flash, 20000 ms reverts", () => {
  const h = bootCamTuner();
  assert.equal(h.btn.textContent, "HERE → ALL");
  h.btn.click();
  assert.equal(h.btn.textContent, "COPY TO ALL?");
  assert.ok(h.btn.classList.contains("on"));
  h.btn.click();
  assert.equal(h.btn.textContent, "COPIED 1 ✓", "the second press copies (CamTune is frozen: its count is the effect)");
  assert.ok(!h.btn.classList.contains("on"));
  h.clock.advance(1799);
  assert.equal(h.btn.textContent, "COPIED 1 ✓");
  h.clock.advance(1);
  assert.equal(h.btn.textContent, "HERE → ALL", "label back 1800 ms after the copy");

  h.btn.click();
  h.clock.advance(19_999);
  assert.equal(h.btn.textContent, "COPY TO ALL?", "still armed at 19999 ms");
  h.clock.advance(1);
  assert.equal(h.btn.textContent, "HERE → ALL", "reverted at 20000 ms");
  assert.ok(!h.btn.classList.contains("on"));
  h.btn.click();
  assert.equal(h.btn.textContent, "COPY TO ALL?", "a press after expiry arms instead of copying");
  assert.ok(h.btn.classList.contains("on"));
  h.clock.advance(19_999);
  h.btn.click();
  assert.equal(h.btn.textContent, "COPIED 1 ✓", "a press at 19999 ms copies");
});
