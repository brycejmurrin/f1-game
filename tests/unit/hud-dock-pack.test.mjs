/* Phone HUD dock packing uses the same dock/fixed-obstacle domain as the runtime collector.
   Optional readout placement belongs to clearReadouts, not this packer. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";

const CAMG = fs.readFileSync(path.join(ROOT, "js/camera/cam-groups.js"), "utf8");
const PACK = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");
const LAYOUT = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
const HL_SRC = CAMG + "\n" + PACK + "\n" + LAYOUT;
const DL_SRC = fs.readFileSync(path.join(ROOT, "js/ui/dock-layout.js"), "utf8");

function loadHudLayout() {
  const ctx = {
    console, Math, Object, Number, Array, Map, Infinity, NaN, isFinite,
    document: undefined, window: undefined, GameStore: undefined,
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
  };
  vm.createContext(ctx);
  // IIFE uses `const HudLayout` / `const CamGroups` — promote to context globals.
  loadDom(ctx);
  vm.runInContext(HL_SRC.replace(/^const\b/gm, "var") + "; this.HudLayout = HudLayout; this.CamGroups = CamGroups;", ctx);
  return ctx.HudLayout;
}

function loadDockLayout() {
  const ctx = {
    console, Math, Object, Number, Array, isFinite,
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    window: { innerWidth: 400, innerHeight: 800 },
    document: { documentElement: {} },
    getComputedStyle() { return { getPropertyValue() { return "0"; } }; },
    GameHud: undefined,
  };
  vm.createContext(ctx);
  ctx.document.createElement = () => ({ style: {}, getBoundingClientRect: () => ({ width: 200 }) });
  ctx.document.documentElement.appendChild = () => {};
  ctx.document.documentElement.removeChild = () => {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/css-zoom.js"), "utf8"), ctx, { filename: absSrc("js/ui/css-zoom.js") });
  ctx.CssZoom = ctx.window.CssZoom;
  vm.runInContext(DL_SRC.replace(/^const\b/gm, "var"), ctx);
  return ctx.DockLayout;
}

test("saved dock deltas include outward movement and stay within one usable viewport", () => {
  const DL = loadDockLayout();
  const outward = DL.clampXY({ x: -0.12, y: -0.2 });
  assert.equal(outward.x, -0.12);
  assert.equal(outward.y, -0.2);
  const clipped = DL.clampXY({ x: -2, y: 2 });
  assert.equal(clipped.x, -DL.MAX);
  assert.equal(clipped.y, DL.MAX);
});

test("HudLayout exports packPhoneRects for the 150% phone packer", () => {
  const HL = loadHudLayout();
  assert.equal(typeof HL.packPhoneRects, "function",
    "packPhoneRects must be exported so the 150% packer is unit-testable");
});

test("dock packing resolves overlaps within the available viewport, not behind its edges", () => {
  const HL = loadHudLayout(), bounds = { left: 50, top: 20, right: 280, bottom: 180 };
  const boxes = [
    { id: 'tyre', x: 360, y: 100, w: 80, h: 40 },
    { id: 'gearbox', x: 260, y: 90, w: 60, h: 30 },
    { id: 'ctrl:brake', x: 250, y: 100, w: 30, h: 50, fixed: 1 },
  ];
  const corrections = HL.packPhoneRects(boxes, 480, 240, bounds);
  const placed = boxes.map(b => ({ ...b, x: b.x + (corrections[b.id]?.dx || 0), y: b.y + (corrections[b.id]?.dy || 0) }));
  for (const b of placed.filter(b => !b.fixed)) {
    assert.ok(b.x >= bounds.left && b.y >= bounds.top && b.x+b.w <= bounds.right && b.y+b.h <= bounds.bottom, JSON.stringify(b));
    const control = placed.at(-1);
    assert.ok(b.x+b.w <= control.x || b.x >= control.x+control.w || b.y+b.h <= control.y || b.y >= control.y+control.h, 'instrument clears the control');
  }
  assert.equal(corrections['ctrl:brake'], undefined, 'hardware controls remain fixed');
});

test("runtime phone packing respects visible bounds even for an unedited instrument", () => {
  const props = {}, attrs = {}, root = {};
  const tyre = { style: {setProperty(k,v){props[k]=v;},removeProperty(k){delete props[k];}},
    setAttribute(k,v){attrs[k]=v;},removeAttribute(k){delete attrs[k];},hasAttribute:k=>k in attrs,
    getBoundingClientRect(){const left=330+parseFloat(props['margin-left']||0),top=100+parseFloat(props['margin-top']||0);return {left,top,right:left+70,bottom:top+30,width:70,height:30};} };
  const control = { getBoundingClientRect:()=>({left:245,top:100,right:275,bottom:140,width:30,height:40}) };
  const ctx = {console,window:{innerWidth:480,innerHeight:240,visualViewport:{offsetLeft:80,offsetTop:20,width:220,height:180}},
    getComputedStyle:el=>el===root?{getPropertyValue:k=>({'--sal':'60px','--sar':'20px','--hud-scale':'1.5'}[k]||'0px')}:{display:'block',visibility:'visible',zoom:'1'},
    document:{readyState:'loading',documentElement:root,addEventListener(){},getElementById:()=>null,
      body:{classList:{contains:()=>false}},querySelector:sel=>sel==='#hud-tyre'?tyre:null,querySelectorAll:()=>[control]},
    GameStore:{store:{get:(k,d)=>k==='hudScale'?150:d,set(){throw new Error('packing must not save');}}}};
  loadDom(ctx);
  vm.createContext(ctx);vm.runInContext(HL_SRC+';this.HudLayout=HudLayout;',ctx);
  ctx.HudLayout.fit();
  const r=tyre.getBoundingClientRect(),b=ctx.HudLayout.screenBounds();
  assert.ok(r.left>=b.left && r.top>=b.top && r.right<=b.right && r.bottom<=b.bottom,JSON.stringify({r,b}));
  const before={...props};ctx.HudLayout.fit();assert.deepEqual(props,before,'packing remains stable');
});

test("dock packing lifts TYRES clear of BRAKE without moving the control", () => {
  const HL = loadHudLayout(), W = 844, H = 390;
  const tyre = { id: "tyre", x: 100, y: 260, w: 80, h: 45 };
  const brake = { id: "ctrl:brake", x: 100, y: 280, w: 80, h: 80 };
  const boxes = [tyre, brake], snapshot = JSON.stringify(boxes);
  const corr = HL.packPhoneRects(boxes, W, H);
  assert.equal(corr[brake.id], undefined, "touch targets never move");
  assert.ok(tyre.y + corr.tyre.dy + tyre.h <= brake.y - HL.PACK_AIR);
  assert.equal(JSON.stringify(boxes), snapshot, "measurements are read-only");
});

function loadPackLifecycle({ raf = true, timeout = true, missingId, failingId } = {}) {
  const trace = [], frames = [], timers = [], observers = [], observed = [];
  const viewport = { width: 480, height: 240 };
  const mark = {
    removeAttribute() { trace.push("clear pack mark"); },
    style: { removeProperty(key) { trace.push(key); } },
  };
  const root = {
    get clientWidth() { trace.push(viewport.width); return viewport.width; },
    get clientHeight() { trace.push(viewport.height); return viewport.height; },
  };
  let loaded, onPack;
  const requestFrame = (callback) => frames.push(callback);
  const ctx = {
    window: { get innerWidth() { return viewport.width; }, get innerHeight() { return viewport.height; } },
    document: {
      readyState: "loading", documentElement: root, body: { classList: { contains: () => false } },
      addEventListener(type, callback) { if (type === "DOMContentLoaded") loaded = callback; },
      getElementById: (id) => id.startsWith("hud-") && id !== missingId ? { id } : null,
      querySelector: () => null,
      querySelectorAll: (selector) => selector === "[data-hl-pack]" ? [mark] : [],
    },
    GameStore: { store: {
      get(key, fallback) {
        if (key !== "hudScale") return fallback;
        trace.push("pack");
        onPack?.();
        return 150;
      },
      set() { assert.fail("packing must not save"); },
    } },
    MutationObserver: class {
      constructor(callback) { observers.push(callback); }
      observe({ id }, options) {
        trace.push("observe " + id);
        observed.push([id, options.attributes, [...options.attributeFilter]]);
        if (id === failingId) throw new Error("partial observer attachment");
      }
      disconnect() { trace.push("disconnect"); }
    },
    ResizeObserver: class {
      constructor() { trace.push("resize observer"); }
      observe() {}
    },
    requestAnimationFrame: raf ? requestFrame : undefined,
    setTimeout: timeout ? (callback, ms) => timers.push({ callback, ms }) : undefined,
  };
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext(CAMG, ctx, { filename: absSrc("js/camera/cam-groups.js") });
  vm.runInContext(PACK, ctx, { filename: absSrc("js/ui/hud-layout-pack.js") });
  vm.runInContext(LAYOUT + ";this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  return {
    fit: ctx.HudLayout.fit, loaded, trace, frames, timers, viewport, observed, observers,
    enableFrames() { ctx.requestAnimationFrame = requestFrame; },
    reenterOnPack() { onPack = () => { onPack = null; ctx.HudLayout.fit(); }; },
  };
}

const packTrace = (w, h) => [w, h, w, h, "clear pack mark", "translate", "margin-left", "margin-top", "pack"];

test("phone packing coalesces two frames, then re-arms before the pack and schedules independent late retries", () => {
  const hud = loadPackLifecycle();
  assert.equal(hud.trace.filter((entry) => entry === "pack").length, 1, "initial fit packs synchronously");
  hud.fit();
  assert.equal(hud.frames.length, 1, "two fits share the first retry");
  assert.equal(hud.timers.length, 0);
  hud.trace.length = 0;
  hud.frames.shift()();
  assert.deepEqual(hud.trace, [], "first frame only schedules the second");
  assert.equal(hud.frames.length, 1);
  hud.viewport.width = 560;
  hud.frames.shift()();
  assert.deepEqual(hud.trace, packTrace(560, 240), "retry resamples the viewport before cleaning and packing");
  hud.fit();
  hud.frames.shift()();
  hud.reenterOnPack();
  hud.frames.shift()();
  assert.equal(hud.frames.length, 1, "a fit during the retry re-arms it because the latch was cleared first");
  assert.deepEqual(hud.timers.map(({ ms }) => ms), [120, 120], "both retries retain their own late timer");
  hud.viewport.height = 260;
  for (const { callback } of hud.timers) {
    hud.trace.length = 0;
    callback();
    assert.deepEqual(hud.trace, packTrace(560, 260));
  }
  assert.equal(hud.frames.length, 1, "late retries leave the newly armed frame alone");
});

test("phone packing falls back to 32 ms and a zero viewport skips packing without dropping the late timer", () => {
  const hud = loadPackLifecycle({ raf: false });
  hud.fit();
  assert.deepEqual(hud.timers.map(({ ms }) => ms), [32]);
  hud.trace.length = 0;
  hud.viewport.width = 0;
  hud.timers.shift().callback();
  assert.deepEqual(hud.trace, [0, 240], "invalid viewport is sampled once and leaves marks alone");
  assert.deepEqual(hud.timers.map(({ ms }) => ms), [120]);
  hud.viewport.width = 540;
  hud.trace.length = 0;
  hud.timers.shift().callback();
  assert.deepEqual(hud.trace, packTrace(540, 240));
});

test("phone packing can re-arm after a fit with neither timer available", () => {
  const hud = loadPackLifecycle({ raf: false, timeout: false });
  hud.enableFrames();
  hud.fit();
  assert.equal(hud.frames.length, 1);
  hud.frames.shift()();
  hud.trace.length = 0;
  hud.frames.shift()();
  assert.deepEqual(hud.trace, packTrace(480, 240));
  assert.deepEqual(hud.timers, []);
});

test("phone packing watches only present readouts' hidden attributes, before size observers", () => {
  const hud = loadPackLifecycle({ missingId: "hud-inputs" });
  hud.loaded();
  assert.deepEqual(hud.observed, ["hud-strat", "hud-rel", "hud-tyre", "hud-limits", "hud-flag"]
    .map((id) => [id, true, ["hidden"]]));
  assert.ok(hud.trace.indexOf("observe hud-flag") < hud.trace.indexOf("resize observer"),
    "hidden attributes are observed before readout sizes");
  hud.trace.length = 0;
  const queued = hud.frames.length;
  hud.observers[0]([{ type: "attributes", attributeName: "hidden", target: { hidden: true } }]);
  assert.deepEqual(hud.trace, [], "the delivery queues one frame, it does not pack inline (#10710 C4)");
  assert.equal(hud.frames.length, queued + 1);
  hud.frames.pop()();
  assert.deepEqual(hud.trace, packTrace(480, 240), "even a delivered hide mutation repacks");
  hud.loaded();
  assert.equal(hud.observers.length, 1, "successful registration stays coalesced on init");
});

test("hide mutation batches in one frame pack once, in that frame before its paint (#10710 C4)", () => {
  const hud = loadPackLifecycle();
  hud.loaded();
  hud.trace.length = 0;
  const queued = hud.frames.length;
  for (let i = 0; i < 3; i++) hud.observers[0]([{ type: "attributes", attributeName: "hidden" }]);
  assert.deepEqual(hud.trace, [], "three batches, no inline pack");
  assert.equal(hud.frames.length, queued + 1, "three batches share one frame");
  hud.frames.pop()();
  assert.deepEqual(hud.trace, packTrace(480, 240), "one pack for the three batches");
  hud.trace.length = 0;
  hud.observers[0]([{ type: "attributes", attributeName: "hidden" }]);
  assert.equal(hud.frames.length, queued + 1, "a later batch queues a fresh frame");
  hud.frames.pop()();
  assert.deepEqual(hud.trace, packTrace(480, 240));
});

test("a partially attached hide observer may still deliver and the next initialization can retry attaching", () => {
  const hud = loadPackLifecycle({ failingId: "hud-rel" });
  hud.loaded();
  assert.deepEqual(hud.observed.map(([id]) => id), ["hud-strat", "hud-rel"]);
  assert.ok(!hud.trace.includes("disconnect"));
  hud.trace.length = 0;
  const queued = hud.frames.length;
  hud.observers[0]([{ type: "attributes", attributeName: "hidden" }]);
  assert.deepEqual(hud.trace, [], "the delivery queues one frame (#10710 C4)");
  assert.equal(hud.frames.length, queued + 1);
  hud.frames.pop()();
  assert.deepEqual(hud.trace, packTrace(480, 240));
  hud.loaded();
  assert.equal(hud.observers.length, 2, "the failed registration clears the observer slot");
});

test("later dock pieces yield to earlier dock pieces", () => {
  const HL = loadHudLayout();
  const tyre = { id: "tyre", x: 300, y: 280, w: 80, h: 45 };
  const gear = { id: "gearbox", x: 300, y: 260, w: 80, h: 45 };
  const corr = HL.packPhoneRects([gear, tyre], 844, 390);
  assert.equal(corr.tyre, undefined, "TYRES keeps its priority independent of input order");
  assert.ok(gear.y + corr.gearbox.dy >= tyre.y + tyre.h + HL.PACK_AIR);
});

test("portrait keeps the dock planted even when a touch target overlaps it", () => {
  const HL = loadHudLayout();
  const corr = HL.packPhoneRects([
    { id: "tyre", x: 20, y: 650, w: 100, h: 40 },
    { id: "ctrl:brake", x: 20, y: 650, w: 90, h: 90 },
  ], 390, 844);
  assert.equal(Object.keys(corr).length, 0, "moving portrait margins previously pushed TYRES off-screen");
});

test("fixed plates stay put and an empty or invalid measure emits no corrections", () => {
  const HL = loadHudLayout();
  const fixed = ["map", "tower", "announce", "flag"].map(id => ({ id, x: 50, y: 50, w: 100, h: 50 }));
  assert.equal(Object.keys(HL.packPhoneRects(fixed, 844, 390)).length, 0);
  for (const [boxes, W, H] of [[[], 844, 390], [fixed, 0, 390], [fixed, 844, 0]]) {
    assert.equal(Object.keys(HL.packPhoneRects(boxes, W, H)).length, 0);
  }
});
