/* curtain-vm.test.mjs — THE CURTAIN (#7706 phase 1, #7908) owns #game / #game-soft visibility.
 * @doc Source guard: no js/ file but js/ui/loading-screen.js writes `style.visibility`; the curtain's hold/shown/set/state contract in a VM with a mini DOM.
 * Before it, 12 visibility writes in game.js and experience.js each re-implemented
 * "may the canvas show?", and every entry path that forgot left a black window
 * (#6390, #7700). ~50 ms, no browser.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + "/" + e.name;
    if (e.isDirectory()) { if (e.name !== "vendor") out.push(...jsFiles(rel)); }
    else if (e.name.endsWith(".js")) out.push(rel);
  }
  return out;
}

test("only the curtain writes style.visibility in js/ (#7908 source guard)", () => {
  const writes = [];
  for (const f of jsFiles("js")) {
    const src = read(f);
    for (const m of src.matchAll(/\.style\.visibility\s*=(?!=)/g)) writes.push(f + ":" + (src.slice(0, m.index).split("\n").length));
  }
  assert.equal(writes.length, 1, "exactly the curtain's own write; found " + writes.join(", "));
  assert.equal(writes[0].split(":")[0], "js/ui/loading-screen.js");
  // setProperty("visibility") is mirror-pass's measuring of its OWN element only.
  const props = jsFiles("js").filter((f) => /setProperty\(\s*["']visibility["']/.test(read(f)));
  assert.deepEqual(props, ["js/render/shared/mirror-pass.js"]);
});

function harness() {
  const nodes = {};
  const node = (id, extra) => (nodes[id] = Object.assign({ id, hidden: false, style: { visibility: "" }, dataset: {} }, extra));
  node("game"); node("game-soft"); node("loading", { hidden: true }); node("cs-cold", { hidden: true });
  let t = 1000;
  const ctx = vm.createContext({
    document: { getElementById: (id) => nodes[id] || null },
    performance: { now: () => t },
    LoadingCard: {},
    Log: { info() {}, warn() {} },
  });
  vm.runInContext(read("js/ui/loading-screen.js"), ctx, { filename: path.join(ROOT, "js/ui/loading-screen.js") });
  const curtain = vm.runInContext("LoadingScreen.curtain", ctx);
  return { nodes, curtain: { ...curtain, state: () => ({ ...curtain.state() }) }, tick: (ms) => { t += ms; } };
}

test("hold veils both canvases in lockstep; shown reveals them", () => {
  const h = harness();
  assert.equal(h.curtain.state().visible, true);
  h.curtain.hold("garage", "warming");
  assert.deepEqual([h.nodes.game.style.visibility, h.nodes["game-soft"].style.visibility], ["hidden", "hidden"]);
  h.tick(250);
  const s = h.curtain.state();
  assert.deepEqual(s, { visible: false, owner: "garage", why: "warming", heldMs: 250, cover: null },
    "nothing covers a bare hold: the uncovered case __apex.curtain() exposes");
  h.curtain.shown("garage", "preview");
  assert.deepEqual([h.nodes.game.style.visibility, h.nodes["game-soft"].style.visibility], ["", ""]);
  assert.deepEqual(h.curtain.state(), { visible: true, owner: "garage", why: "preview", heldMs: 0, cover: null });
});

test("set() is the per-frame form: a hold keeps its start until the owner changes; drift is repaired", () => {
  const h = harness();
  h.curtain.set(false, "menu", "veil");
  h.tick(100); h.curtain.set(false, "menu", "veil"); h.tick(100); h.curtain.set(false, "menu", "veil");
  assert.equal(h.curtain.state().heldMs, 200, "the same owner keeps the hold's clock");
  h.curtain.set(false, "intro", "veil");
  assert.equal(h.curtain.state().heldMs, 0, "a new owner restarts it");
  h.curtain.set(true, "render", "frame");
  assert.equal(h.nodes.game.style.visibility, "");
  // Something outside the curtain flipping an element is repaired on the next call.
  h.nodes["game-soft"].style.visibility = "hidden";
  h.curtain.set(true, "render", "frame");
  assert.equal(h.nodes["game-soft"].style.visibility, "");
});

test("state() names the DOM cover over a held canvas", () => {
  const h = harness();
  h.curtain.hold("intro", "card");
  h.nodes.loading.hidden = false; h.nodes.loading.dataset.phase = "build";
  assert.equal(h.curtain.state().cover, "loading:build");
  h.nodes.loading.hidden = true; h.nodes["cs-cold"].hidden = false;
  assert.equal(h.curtain.state().cover, "garage-cold");
  h.curtain.shown("garage", "entry");
  assert.equal(h.curtain.state().cover, null, "a visible canvas reports no cover");
});

test("bind() swaps the element lookups (game.js: #game-soft only on a soft-presenting backend)", () => {
  const h = harness();
  const mine = { style: { visibility: "" } };
  h.curtain.bind({ canvas: () => mine, soft: () => null });
  h.curtain.hold("garage", "warming");
  assert.equal(mine.style.visibility, "hidden");
  assert.equal(h.nodes.game.style.visibility, "", "the default lookup is replaced");
  assert.equal(h.nodes["game-soft"].style.visibility, "", "no soft overlay bound: not touched");
});

test("__apex.curtain() reads the live curtain after a game VM boot", async () => {
  const { createRequire } = await import("node:module");
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ storage: { trackId: "monza" } });
  try {
    const s = g.apex.curtain();
    assert.ok(s && typeof s.visible === "boolean" && typeof s.heldMs === "number", JSON.stringify(s));
  } finally { g.close(); }
});

/* PR B (#7908 member 2, #7706 phase 2): the garage entries adopt the curtain.
 * The real openGarage, render() prefix (to the world draw), curtain and GaragePrebuild
 * cover (#cs-cold) run together; renderSetupPreview is scripted to REFUSE as production
 * does (pack upload, phone bay cap, a present withheld by a compile, a TLX warm) before
 * it draws. Every frame: the canvas is visible only over a garage frame that drew this
 * visit (a pit stop: the race frame it opened over), and a held canvas has a cover. */
function garagePage({ from, refusals }) {
  const ls = read("js/ui/loading-screen.js");
  const raf = [];
  const mk = (id, extra) => Object.assign({ id, hidden: false, style: { visibility: "" }, dataset: {}, attrs: {}, kids: [], textContent: "",
    setAttribute(k, v) { this.attrs[k] = v; }, hasAttribute: (k) => false, append(...n) { this.kids.push(...n); }, prepend(n) { this.kids.unshift(n); } }, extra);
  const nodes = { game: mk("game"), "game-soft": mk("game-soft"), carsetup: mk("carsetup", { hidden: true }), "cs-done": mk("cs-done"),
    loading: mk("loading", { hidden: true }), overlay: mk("overlay", { hidden: from !== "menu" }) };
  const document = {
    hidden: false, getElementById: (id) => nodes[id] || null,
    createElement: () => new Proxy(mk(""), { set(o, k, v) { o[k] = v; if (k === "id" && v) nodes[v] = o; return true; } }),
  };
  let warming = false, refusal = "", drewThisVisit = false;
  const script = refusals.slice();
  const c = {
    Math, Object, Array, JSON, Promise, document, performance: { now: () => 0 }, navigator: {}, matchMedia: () => ({ matches: false }),
    setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: (fn) => { raf.push(fn); return raf.length; },
    Log: { info() {}, warn() {}, debug() {} }, Assets: { state: () => ({ supported: true, uploaded: true }) },
    LoadingCard: {}, $: (id) => nodes[id] || null,
    headlessMode: false, raceRestarting: false, setupPreviewOn: false, soundOn: false, _studio: null, track: from === "pit" ? {} : null,
    state: from === "pit" ? "race" : from === "tt-results" ? "results" : "menu",
    mirrorPass: { cancelPreparation() {} }, _carWarm: { busy: false }, els: { overlay: nodes.overlay },
    _menuGate: { warm: 0, garageWarm: 0, garageReady: false }, menuWorld: () => false,
    uiExperience: { renderHome: () => false, trackActive: () => false },
    RaceCeremony: { get: () => null }, resultsCam: { live: () => false }, studioShown() {},
    loadingScreen: { lowerWaitPlate() {}, busy() {}, stop() { nodes.loading.hidden = true; }, phase: () => "", active: () => false },
    gfx: { ctxLost: () => false, warming: () => warming, warmQueued: () => false, resize() {}, invalidateSoftPresent() {}, backendState: () => ({ softwareGL: true }) },
    ensureGarageData() {}, Career: { inCareer: () => false }, ensureCareerBody() {}, GameAudio: { uiSelect() {} },
    setupSheet: () => ({}), lazyBundles: { awaitGarageSetup: () => true }, announce() {},   // a warm sheet (LAZY_GARAGE_SETUP, #13680)
    resetSetupCam() {}, setSetupCamPanel() {}, recomputePlayerMods() {}, vt: (fn) => fn(), isTimeTrial: () => false,
    pits: { workS: 15 },
    openSetup() { c.setupPreviewOn = true; nodes.carsetup.hidden = false; },
    setupCam: {
      startHome() {}, startArrival() {}, cancelArrival() {}, endGarageRes() {}, refusal: () => refusal,
      renderSetupPreview() {
        const next = script.length ? script.shift() : "draw";
        warming = next === "warming";
        refusal = next === "draw" || next === "warming" ? "" : next;
        return next === "draw";
      },
    },
  };
  c.G = { get state() { return c.state; }, get setupPreviewOn() { return c.setupPreviewOn; }, headlessMode: false, $: c.$,
    loadingScreen: c.loadingScreen, gfx: c.gfx };
  vm.createContext(c);
  const a = ls.indexOf("  const curtain = (function () {"), b = ls.indexOf("\n  return { create,", a);
  assert.ok(a > 0 && b > a, "production curtain extraction");
  vm.runInContext(ls.slice(a, b) + "\nglobalThis.curtain = curtain;", c, { filename: absSrc("js/ui/loading-screen.js") });
  vm.runInContext(read("js/garage/prebuild.js"), c, { filename: path.join(ROOT, "js/garage/prebuild.js") });
  c.garagePre = vm.runInContext("GaragePrebuild", c).create(c.G, {
    gate: c._menuGate, setupCam: { prebuildKey: () => "k", previewKey: () => "k", prebuild: () => true, roomReady: () => false, release: () => true },
    ui: () => null, studio: () => null, worldReady: () => true, menuIdle: async () => false, menuSlice: async () => {},
  });
  const timedInner = c.garagePre.timed((dt, hold) => { const ok = c.setupCam.renderSetupPreview(dt, hold); if (ok) drewThisVisit = true; return ok; });
  c.renderSetupPreview = timedInner;
  // render() up to the world draw (the garage branch returns before it), as garage-arrival extracts it.
  const render = symbolSource("function render(dt) {"), r1 = render.indexOf("  gfx.resize();\n  // No track yet");
  assert.ok(r1 > 0, "production render prefix extraction");
  vm.runInContext([symbolSource("function gfxContextLost() {"), render.slice(0, r1) + "}", symbolSource("function openGarage(from) {"), symbolSource("function showGarage(from) {"), symbolSource("function leaveGarage() {")].join("\n"), c, { filename: absSrc(GAME_REL) });
  const veiled = () => nodes.game.style.visibility === "hidden" || nodes["game-soft"].style.visibility === "hidden";
  const covered = () => (nodes["cs-cold"] && !nodes["cs-cold"].hidden) || !nodes.loading.hidden;
  return {
    c, nodes, curtain: () => vm.runInContext("curtain.state()", c), firstFrame: () => c.garagePre.state().firstFrame,
    open() { c.openGarage(from); for (const fn of raf.splice(0)) fn(); },
    frame() { c.render(1 / 60); warming = false; for (const fn of raf.splice(0)) fn(); },   // a warm lasts one frame here
    // The invariant, read the way a player sees the frame.
    check(label) {
      if (veiled()) assert.ok(covered(), label + ": a held canvas with no cover is the black window (#7700) " + JSON.stringify(this.curtain()));
      else assert.ok(drewThisVisit || from === "pit", label + ": the canvas shows before this garage visit drew a frame " + JSON.stringify(this.curtain()));
    },
    drew: () => drewThisVisit,
  };
}

const ENTRIES = ["menu", "select", "tt-results", "career", "pit"];
const REFUSALS = {
  "pack upload": ["pack", "pack", "pack"],
  "phone bay cap": ["bay-cap", "bay-cap"],
  "present withheld (compile)": ["present", "present"],
  "TLX warm": ["warming", "warming", "present"],
};
for (const from of ENTRIES) {
  test(`garage entry ${from}: no presented frame is uncovered while the bay refuses (#7908 PR B)`, () => {
    for (const [name, refusals] of Object.entries(REFUSALS)) {
      const p = garagePage({ from, refusals: refusals.concat(["draw", "bay-cap", "draw"]) });
      p.c.curtain.shown(from === "pit" ? "render" : "home", "frame");   // the screen the tap left was showing
      p.open(); p.check(`${from}/${name} entry`);
      for (let i = 0; i < 8; i++) { p.frame(); p.check(`${from}/${name} frame ${i}`); }
      assert.ok(p.drew(), `${from}/${name}: the garage drew`);
      const s = p.curtain();
      assert.equal(s.visible, true, `${from}/${name}: revealed once a garage frame drew`);
      assert.equal(s.owner, "garage");
      const ff = p.firstFrame();
      assert.equal(ff.from, from);
      assert.equal(ff.coveredMs, 0, `${from}/${name}: coveredMs is recorded (0 on the frozen clock; null would mean the cover never dropped)`);
    }
  });
}

test("a held garage names the refusal as the curtain's why, under the cold cover", () => {
  const p = garagePage({ from: "menu", refusals: ["pack", "pack"] });
  p.open();
  assert.deepEqual([p.curtain().visible, p.curtain().owner, p.curtain().why, p.curtain().cover], [false, "garage", "pack", "garage-cold"]);
  p.frame();
  assert.equal(p.curtain().why, "pack");
  const q = garagePage({ from: "select", refusals: ["present", "bay-cap"] });
  q.open(); q.frame();
  assert.deepEqual([q.curtain().why, q.curtain().cover], ["bay-cap", "garage-cold"]);
});

test("after the first drawn frame a phone bay-cap skip keeps the garage on screen (no flicker)", () => {
  const p = garagePage({ from: "menu", refusals: ["draw", "bay-cap", "bay-cap", "draw", "bay-cap"] });
  p.open();
  assert.equal(p.curtain().visible, true);
  for (let i = 0; i < 4; i++) { p.frame(); assert.equal(p.curtain().visible, true, "frame " + i); }
});

test("a garage closed before it drew leaves no veil for the next bay preview (#7908 review F1)", () => {
  const p = garagePage({ from: "menu", refusals: ["pack", "pack", "bay-cap"] });
  p.open(); p.frame();
  assert.equal(p.curtain().visible, false, "held while the pack uploads");
  vm.runInContext("leaveGarage()", p.c);
  assert.equal(vm.runInContext("_menuGate.garageCold", p.c), false, "closing clears the cold mark");
  // A settings PREVIEW (setup-camera.js) turns the bay on without openGarage, over a canvas that
  // still shows the title; a skipped (bay-cap) frame must not veil it on a stale cold mark.
  p.c.setupPreviewOn = true; p.c.curtain.shown("home", "frame"); p.frame();
  assert.equal(p.curtain().visible, true, "no stale garage veil: " + JSON.stringify(p.curtain()));
});
