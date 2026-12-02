// #7700: the GARAGE never presents a black bay on a cold start. Until its first frame is
// ON SCREEN, render() veils the canvas while TLX compiles (garageWarmVeil) and a
// soft-present backend shows black until its first blit lands. Measured on a cold
// profile (software GL, TLX): title → GARAGE was black for ~19 s, RACE → car card →
// GARAGE for ~27 s. GaragePrebuild owns the tap-to-first-frame measure, so it owns
// the cover (#cs-cold) too: up from markOpen, down on the first PRESENTED frame.
// These run the real js/garage/prebuild.js in a VM with a scripted DOM and rAF.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function el(id) {
  const kids = [];
  return {
    id, hidden: false, className: "", textContent: "", attrs: {}, style: { visibility: "" }, kids,
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...n) { kids.push(...n); }, prepend(n) { kids.unshift(n); n.parent = this; },
  };
}

// A page with #carsetup and #game, an explicit rAF queue and an optional soft-present state.
function page({ soft = null } = {}) {
  const raf = [];
  const nodes = { carsetup: el("carsetup"), game: el("game") };
  nodes.carsetup.hidden = true;
  const document = {
    hidden: false,
    getElementById: (id) => nodes[id] || null,
    createElement: () => {
      const n = el("");
      return new Proxy(n, { set(o, k, v) { o[k] = v; if (k === "id" && v) nodes[v] = o; return true; } });
    },
  };
  const G = {
    state: "menu", setupPreviewOn: false, headlessMode: false, $: (id) => nodes[id] || null,
    loadingScreen: { active: () => false },
    gfx: { warm() {}, warming: () => false, ...(soft ? { softPresentState: () => soft } : {}) },
  };
  const ctx = vm.createContext({
    Math, Object, Array, JSON, Promise, document,
    Log: { info() {}, warn() {}, debug() {} },
    performance: { now: () => 0 }, navigator: {}, matchMedia: () => ({ matches: false }),
    setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: (fn) => { raf.push(fn); return raf.length; },
    Assets: { state: () => ({ supported: true, uploaded: true }) },
  });
  vm.runInContext(read("js/garage/prebuild.js"), ctx, { filename: absSrc("js/garage/prebuild.js") });
  const GP = vm.runInContext("GaragePrebuild", ctx);
  const pre = GP.create(G, {
    gate: { warm: 0, garageWarm: 0, garageReady: false, garageKey: "" },
    setupCam: { prebuildKey: () => "k", previewKey: () => "k", prebuild: () => true, roomReady: () => false, release: () => true },
    ui: () => null, studio: () => null, worldReady: () => true, menuIdle: async () => false, menuSlice: async () => {},
  });
  let drew = false;
  const frame = pre.timed(() => drew);
  return {
    G, pre, nodes,
    cover: () => nodes["cs-cold"] || null,
    // openGarage: markOpen on the tap, then openSetup shows the sheet and turns the preview on.
    open(from = "menu") { pre.markOpen(from); nodes.carsetup.hidden = false; G.setupPreviewOn = true; },
    close() { nodes.carsetup.hidden = true; G.setupPreviewOn = false; },
    frame(ok) { drew = ok; return frame(1 / 60); },
    tick(n = 1) { for (let i = 0; i < n; i++) for (const fn of raf.splice(0)) fn(); },
    up() { const c = nodes["cs-cold"]; return !!c && !c.hidden; },
  };
}

test("#7700: a cold garage is covered from the tap until its first frame, never a bare canvas", () => {
  const p = page();
  p.open("menu");
  assert.ok(p.cover(), "the tap builds #cs-cold (on the tip there was none: the bay showed the page's black)");
  assert.equal(p.cover().parent, p.nodes.carsetup, "it lives in the garage screen, under the sheet");
  assert.equal(p.cover().attrs.role, "status");
  assert.ok(p.cover().kids.some((k) => /PREPARING GARAGE/.test(k.textContent)));
  assert.ok(p.up());
  for (let i = 0; i < 5; i++) { p.frame(false); p.tick(); }   // compiling: render() veils the canvas, the bay withholds frames
  p.nodes.game.style.visibility = "hidden";
  p.tick(3);
  assert.ok(p.up(), "still covered while no garage frame has drawn");
  assert.equal(p.pre.state().cover, "up");
});

test("#7700: a native present drops the cover in the frame's own task (a warm garage never shows it)", () => {
  const p = page();
  p.open("menu");
  p.nodes.game.style.visibility = "";
  p.frame(true);
  assert.equal(p.up(), false, "dropped before any paint: no flash over a garage that draws on the tap");
  assert.equal(p.pre.state().cover, "down");
});

test("#7700: a soft-present backend keeps the cover until the first frame's blit is SHOWN", () => {
  const soft = { on: true, submittedGen: 0, shownGen: 0 };
  const p = page({ soft });
  p.open("select");
  p.frame(false); p.tick();
  soft.submittedGen = 1; p.frame(true);              // drew and submitted blit 1
  p.tick(3);
  assert.ok(p.up(), "the readback has not landed: the canvas is still black");
  assert.equal(p.pre.state().cover, "drawn");
  soft.submittedGen = 2; p.frame(true); soft.shownGen = 1;   // a later submit must not move the bar
  p.nodes.game.style.visibility = "hidden"; p.tick();
  assert.ok(p.up(), "a veiled canvas is not on screen");
  p.nodes.game.style.visibility = ""; p.tick();
  assert.equal(p.up(), false, "blit 1 shown on a visible canvas: down");
});

test("#7700: GLX's on-demand soft canvas (no shownGen) is native here: down on the frame", () => {
  const p = page({ soft: { on: true, gen: 1, maxPx: 0 } });
  p.open("menu");
  p.frame(true);
  assert.equal(p.up(), false, "a cover waiting on a blit GLX never takes would stay up for good");
});

test("#7700: a pit stop opens uncovered; a garage closed (or headless) before its first frame drops it", () => {
  const pit = page();
  pit.open("pit");
  assert.equal(pit.up(), false, "the race stays on the canvas until the drive-in");

  const p = page();
  p.open("menu"); p.frame(false); p.tick();
  assert.ok(p.up());
  p.close(); p.tick();
  assert.equal(p.up(), false, "DONE/BACK before the first frame takes the cover with it");
  p.open("career"); p.tick();
  assert.ok(p.up(), "the next visit covers again");

  const h = page();
  h.open("menu"); h.G.headlessMode = true; h.tick();
  assert.equal(h.up(), false, "headless draws nothing to wait for");
});

test("#7700: the cover sits under the sheet and gives the car's side of the bay its status", () => {
  const css = read("css/carsetup.css");
  const rule = css.match(/#cs-cold \{[^}]*\}/);
  assert.ok(rule, "css/carsetup.css styles #cs-cold");
  assert.match(rule[0], /position: absolute; inset: 0; z-index: -1; pointer-events: none/, "over the canvas, under #cs-inner; the sheet stays usable");
  assert.doesNotMatch(rule[0], /animation:/, "no fade-in: a fade under the tap's long task presented opacity 0");
  assert.match(css, /#cs-cold\[hidden\] \{ display: none; \}/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ #cs-cold > :last-child \{ animation: none/);
});
