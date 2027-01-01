/* dock-layout.test.mjs — per-scheme touch-dock REPOSITION (plan slice 2).
 * Fail-before: without DockLayout, clamp / per-scheme isolation / identity
 * apply cannot hold. Run: node --test tests/unit/dock-layout.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { boot as bootInput, fakePad } from "../helpers/key-binds-rig.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/dock-layout.js"), "utf8");

const toolbarSource = fs.readFileSync(path.join(ROOT, "js/ui/dock-toolbar.js"), "utf8");
const arrangeNumberSource = fs.readFileSync(path.join(ROOT, "js/ui/arrange-number.js"), "utf8");
function installToolbar(ctx) {
  vm.runInNewContext(arrangeNumberSource.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/arrange-number.js") });
  vm.runInNewContext(toolbarSource.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/dock-toolbar.js") });
}

let lastWin;
function loadDock(insets = {}) {
  lastWin = { innerWidth: 400, innerHeight: 800, visualViewport: { width: 0, height: 0 } };
  const ctx = {
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    window: lastWin,
    document: { documentElement: {} },
    getComputedStyle() { return { getPropertyValue(key) { return insets[key] || "0"; } }; },
  };
  vm.createContext(ctx);
  loadDom(ctx);   // usablePad reads Dom.safeInsets (#7900)
  // The real CssZoom (window.CssZoom IIFE) — dock-layout reads the dock's own zoom through it.
  ctx.document.createElement = () => ({ style: {}, getBoundingClientRect: () => ({ width: 200 }) });
  ctx.document.documentElement.appendChild = () => {};
  ctx.document.documentElement.removeChild = () => {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/css-zoom.js"), "utf8"), ctx, { filename: absSrc("js/ui/css-zoom.js") });
  ctx.CssZoom = ctx.window.CssZoom;
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx);
  return Object.assign({ __doc: ctx.document }, ctx.DockLayout);
}
const DL = loadDock();
assert.ok(DL && DL.clampXY, "DockLayout IIFE must assign the global");

const GUIDE_VIEW_WIDTH = Object.freeze({
  iphone15: 852, iphone15plus: 932, iphone17: 874, iphone17max: 956, iphone18pro: 874,
  iphone18max: 956, iphoneair: 912, iphone17e: 844, safe: 0,
});
const IPHONE15_CUTOUT = Object.freeze({ refW: 852, inset: 11.42, depth: 36.64, length: 124.88 });

function memStore(init) {
  const bag = Object.assign({}, init || {});
  return {
    get(k, d) { return Object.prototype.hasOwnProperty.call(bag, k) ? bag[k] : d; },
    set(k, v) { bag[k] = v; },
  };
}
function dockEl() {
  return {
    style: {
      transform: "",
      removeProperty(k) { if (k === "transform") this.transform = ""; },
    },
  };
}

test("usablePad reads the layout viewport (documentElement.client*), never the visual viewport (UI contract rule 1)", () => {
  lastWin.visualViewport.width = 320;
  lastWin.visualViewport.height = 500;
  DL.__doc.documentElement.clientWidth = 852;
  DL.__doc.documentElement.clientHeight = 393;
  const pad = DL.usablePad({ });
  assert.equal(pad.w, 852, "a pinch (visual 320) must not move a dock");
  assert.equal(pad.h, 393);
  DL.__doc.documentElement.clientWidth = 0;
  DL.__doc.documentElement.clientHeight = 0;
  const layout = DL.usablePad({ });
  assert.equal(layout.w, 400, "no layout yet (the unit harness) falls back to innerWidth");
  assert.equal(layout.h, 800);
  lastWin.visualViewport.width = 0;
  lastWin.visualViewport.height = 0;
});

test("the opt-in iPhone 15 dock uses the measured side and safe bounds on unknown devices", () => {
  const pad = { vw: 852, vh: 393, sal: 59, sar: 59, sab: 20 };
  const bounds = ({ orientation, userAgent = "iPhone", island = "iphone15", preview }) => {
    const win = { innerWidth: pad.vw, innerHeight: pad.vh, devicePixelRatio: 3, navigator: { userAgent }, screen: { orientation } };
    return DL.islandBounds(DL.islandSide(win, { documentElement: {} }, island, preview), pad);
  };
  const right = { type: "landscape-secondary", angle: 270 }, left = { type: "landscape-primary", angle: 90 };
  const rightBounds = { left: 16, right: 828, bottom: 393, cutout: "right" };
  const leftBounds = { ...rightBounds, cutout: "left" };
  const sharedBounds = { left: 16, right: 793, bottom: 373, cutout: "both" };
  assert.deepEqual({ ...bounds({ orientation: right }) }, rightBounds);
  assert.deepEqual({ ...bounds({ orientation: left }) }, leftBounds);
  assert.deepEqual({ ...bounds({ orientation: right, preview: "left" }) }, leftBounds);
  assert.deepEqual({ ...bounds({ orientation: left, island: "island-left" }) }, leftBounds);
  assert.deepEqual({ ...bounds({ orientation: right, island: "island-right" }) }, rightBounds);
  for (const island of ["safe", "island-left"]) {
    assert.deepEqual({ ...bounds({ orientation: right, island }) }, { left: 59, right: 793, bottom: 373 });
  }
  assert.deepEqual({ ...bounds({ orientation: { type: "landscape-secondary", angle: 90 } }) }, { left: 59, right: 793, bottom: 373 });
  assert.deepEqual({ ...bounds({ userAgent: "Android", orientation: { type: "landscape-primary", angle: 90 } }) },
    { left: 59, right: 793, bottom: 373 });
  assert.equal(bounds({ island: "off" }), null);
  assert.deepEqual({ ...bounds({ orientation: right, preview: "off" }) }, sharedBounds);
  assert.deepEqual({ ...bounds({ orientation: right, island: "iphone15-shared" }) }, sharedBounds);
  assert.deepEqual({ ...bounds({ orientation: right, island: "iphone15-shared", preview: "left" }) }, leftBounds);
  assert.deepEqual({ ...bounds({ userAgent: "Android", island: "iphone15-shared" }) }, { left: 59, right: 793, bottom: 373 });
});

// #12991 (Bryce's iPhone 15, 852x393): iOS reports sal 59 on both landscape sides, so keepUser's safe
// bounds pinned a Notch-right map at 59 px while the buttons reach the 16 px open inset.
test("a Notch-right map keeps its left offset; a Notch-left map stays clear of the island", () => {
  const doc = { querySelector: () => null };
  const map = { left: 8, right: 118, top: 19, bottom: 129 };
  const right = { left: 59, right: 793, top: 0, bottom: 393 };
  assert.equal(DL.islandWidget("map", map, right, "right", 852, doc, false, null), 0);
  assert.equal(right.left, 16, "the open left edge uses the controls' 16 px inset, not the mirrored 59 px");
  for (const id of ["gaps", "flag", "announce"]) {
    const b = { left: 59, right: 793, top: 0, bottom: 393 };
    DL.islandWidget(id, map, b, "right", 852, doc, false, null);
    assert.equal(b.left, 16, id + " shares the map group's open-edge inset");
  }
  const edge = { left: 0, right: 852, top: 0, bottom: 393 };
  DL.islandWidget("map", map, edge, "right", 852, doc, true, null);
  assert.equal(edge.left, 0, "an edge-opted map keeps its wider gutter");
  const left = { left: 59, right: 793, top: 0, bottom: 393 };
  DL.islandWidget("map", { ...map, left: 40 }, left, "left", 852, doc, false, null);
  assert.equal(left.left, 59, "Notch left still bounds the map at or past ISLAND_EDGE.left (52)");
  const leftOpen = { left: 16, right: 828, top: 0, bottom: 393 };
  DL.islandWidget("map", map, leftOpen, "left", 852, doc, false, null);
  assert.equal(leftOpen.left, 52);
  const telemetry = { left: 59, right: 793, top: 0, bottom: 393 };
  DL.islandWidget("tyre", { ...map, left: 8 }, telemetry, "right", 852, doc, false, null);
  assert.equal(telemetry.left, 59, "only the map group takes the open-edge inset");
});

test("clampXY accepts signed offsets while bounding malformed imports", () => {
  const c = DL.clampXY({ x: 2, y: -2 });
  assert.equal(c.x, DL.MAX);
  assert.equal(c.y, -DL.MAX);
  const neg = DL.clampXY({ x: -0.1, y: -0.2 });
  assert.equal(neg.x, -0.1);
  assert.equal(neg.y, -0.2);
  // Property-wise: vm-realm objects fail deepStrictEqual on prototype identity.
  const junk = DL.clampXY({ x: "no", y: null });
  assert.equal(junk.x, 0);
  assert.equal(junk.y, 0);
});

test("normalize fills every scheme and clamps junk", () => {
  const n = DL.normalize({ buttons: { L: { x: 9, y: 0.1 }, R: { x: 0, y: 0 } }, weird: {} });
  assert.ok(n.tilt && n.buttons && n.touch);
  assert.equal(n.buttons.L.x, DL.MAX);
  assert.equal(n.tilt.L.x, 0);
  assert.equal(n.weird, undefined);
});

test("load/save round-trip keeps schemes independent", () => {
  const store = memStore();
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.2, y: 0.1 };
  bag.tilt.R = { x: 0.15, y: 0.05 };
  DL.save(store, bag);
  const loaded = DL.load(store);
  assert.equal(loaded.buttons.L.x, 0.2);
  assert.equal(loaded.tilt.R.x, 0.15);
  assert.equal(loaded.touch.L.x, 0);
  assert.ok(DL.isIdentity(loaded.touch));
  assert.equal(DL.isIdentity(loaded.buttons), false);
});

test("apply writes translate for a non-zero offset and clears at identity", () => {
  const left = dockEl(), right = dockEl();
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.25, y: 0.1 };
  DL.apply("buttons", bag, { L: left, R: right });
  assert.match(left.style.transform, /^translate\(/);
  assert.equal(right.style.transform, "");
  bag.buttons.L = { x: 0, y: 0 };
  left.style.transform = "translate(1px, 1px)";
  DL.apply("buttons", bag, { L: left, R: right });
  assert.equal(left.style.transform, "");
});

// Bug hunt 2 H16: the dock carries its own CSS `zoom` (>= 1 on touch layouts), and a
// transform inside a zoomed element is scaled by that zoom, so a translate written in
// viewport px moved the dock zoom x the finger. apply() divides by the element's zoom.
test("apply divides the translate by the dock's own CSS zoom", () => {
  const plain = dockEl(), zoomed = dockEl();
  zoomed.currentCSSZoom = 2;
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.25, y: 0.1 };   // pad 400x800 -> 100px right, 80px up in the viewport
  DL.apply("buttons", bag, { L: plain, R: zoomed });
  bag.buttons.R = { x: 0.25, y: 0.1 };
  DL.apply("buttons", bag, { L: plain, R: zoomed });
  assert.equal(plain.style.transform, "translate(100.0px, -80.0px)");
  assert.equal(zoomed.style.transform, "translate(-50.0px, -40.0px)", "zoom 2 halves both axes");
});

// MIRROR CONTROLS (body.mirror-controls) row-reverses #hud-dock: #dock-left paints on
// the RIGHT edge, so its inboard +x must translate LEFT (and #dock-right's RIGHT).
test("apply flips both docks' inboard direction under MIRROR CONTROLS", () => {
  const doc = DL.__doc;
  const left = dockEl(), right = dockEl();
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.25, y: 0 };
  bag.buttons.R = { x: 0.25, y: 0 };
  doc.body = { classList: { contains: (c) => c === "mirror-controls" } };
  try {
    DL.apply("buttons", bag, { L: left, R: right });
    assert.equal(left.style.transform, "translate(-100.0px, 0.0px)", "mirrored left dock moves left (inboard)");
    assert.equal(right.style.transform, "translate(100.0px, 0.0px)", "mirrored right dock moves right (inboard)");
  } finally { delete doc.body; }
  DL.apply("buttons", bag, { L: left, R: right });
  assert.equal(left.style.transform, "translate(100.0px, 0.0px)", "unmirrored left dock moves right");
});

test("switching scheme applies that scheme's offsets only", () => {
  const left = dockEl(), right = dockEl();
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.3, y: 0 };
  bag.tilt.L = { x: 0, y: 0 };
  DL.apply("buttons", bag, { L: left, R: right });
  assert.match(left.style.transform, /^translate\(/);
  DL.apply("tilt", bag, { L: left, R: right });
  assert.equal(left.style.transform, "", "tilt default clears the buttons offset");
});

test("notch layouts normalize separately and paint only for their resolved side", () => {
  const store = memStore({ dockLayout: {
    buttons: { L: { x: 0.2 } },
    byIsland: {
      left: { buttons: { L: { x: 0.4 }, controls: { "btn-throttle": { width: 200, bogus: true } } } },
      right: { tilt: { R: { x: 0.6 } } },
      safe: { buttons: { L: { x: 0.8 } } },
    },
  } });
  const bag = DL.load(store);
  assert.equal(bag.byIsland.left.buttons.controls["btn-throttle"].width, 175);
  assert.equal(bag.byIsland.left.buttons.controls["btn-throttle"].bogus, undefined);
  assert.equal(bag.byIsland.right.buttons, undefined);
  assert.equal(bag.byIsland.safe, undefined);
  DL.save(store, bag);
  const loaded = DL.load(store), docks = { L: dockEl(), R: dockEl() };
  DL.apply("buttons", loaded, docks, null, "left");
  assert.equal(docks.L.style.transform, "translate(160.0px, 0.0px)");
  DL.apply("buttons", loaded, docks, null, "right");
  assert.equal(docks.L.style.transform, "translate(80.0px, 0.0px)", "the missing right buttons scheme uses shared offsets");
  DL.apply("buttons", loaded, docks, null, "safe");
  assert.equal(docks.L.style.transform, "translate(80.0px, 0.0px)");
  DL.apply("tilt", loaded, docks, null, "right");
  assert.equal(docks.R.style.transform, "translate(-240.0px, 0.0px)");
});

// Layout geometry, including a change to the effective zoom between paints.
// Homes and sizes are screen coordinates; CSS translations scale with zoom.
function dockWithButton(id, left, top, width, height, existingDock) {
  const style = () => ({ removeProperty(k) { delete this[k]; } });
  const dock = existingDock ?? { style: style(), currentCSSZoom: 1 };
  const el = { id, style: style(), get currentCSSZoom() { return dock.currentCSSZoom; } };
  let reads = 0;
  const numbers = s => (s?.match(/-?[\d.]+px/g) || []).map(parseFloat);
  el.getBoundingClientRect = () => {
    reads++;
    const [dx = 0, dy = 0] = numbers(dock.style.transform);
    const [bx = 0, by = 0] = numbers(el.style.translate);
    const x = left + (dx + bx) * dock.currentCSSZoom, y = top + (dy + by) * dock.currentCSSZoom;
    return { left: x, right: x + width, top: y, bottom: y + height, width, height };
  };
  dock.querySelectorAll = () => [el];
  return { dock, el, reads: () => reads };
}

test("intentional moves stop with the WHOLE button inside the safe area (#7726)", () => {
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "21px" });
  D.__doc.documentElement.clientWidth = 852; D.__doc.documentElement.clientHeight = 393;
  const { dock, el } = dockWithButton("btn-steer-left", 71, 245, 92, 92);
  const bag = D.normalize({ buttons: { L: { x: -1, y: -1 } } });
  D.apply("buttons", bag, { L: dock });
  let r = el.getBoundingClientRect();
  assert.equal(r.left, 59, "an outward move stops at the 59px inset, not inside it");
  assert.equal(r.right, 151, "the whole 92px target stays clear of the inset");
  assert.equal(r.bottom, 372, "the whole target stays above the 21px bottom inset");
  dock.currentCSSZoom = 2;
  D.apply("buttons", bag, { L: dock });
  r = el.getBoundingClientRect();
  assert.equal(r.left, 59, "the old translation is unwound at the new zoom");
  bag.buttons.L.x = 1;
  D.apply("buttons", bag, { L: dock });
  assert.equal(el.getBoundingClientRect().right, 793, "the opposite safe-area edge is reachable");
  const small = dockWithButton("btn-boost", 71, 285, 32, 32);
  bag.buttons.L.x = -1;
  D.apply("buttons", bag, { L: small.dock });
  assert.equal(small.el.getBoundingClientRect().left, 59, "an undersized target stays wholly within the safe inset");
});

test("#8220 iPhone 15 device guide keeps cutout proportions at every landscape height (#8220)", () => {
  const { ctx } = bootCreate({ cutoutGuide: true });
  const root = ctx.document.documentElement;
  const { refW, inset, depth, length } = IPHONE15_CUTOUT;
  const cssPx = (prop) => parseFloat(root.style.getPropertyValue(prop)) / 100 * refW;
  for (const h of [393, 368, 283]) {
    root.clientHeight = h;
    ctx.DockLayout.cutoutGuide(root, "iphone15");
    assert.equal(root.getAttribute("data-hud-cutout-guide"), "iphone15", "height " + h);
    assert.ok(Math.abs(cssPx("--cutout-inset") - inset) < 0.05);
    assert.ok(Math.abs(cssPx("--cutout-depth") - depth) < 0.05);
    assert.ok(Math.abs(cssPx("--cutout-length") - length) < 0.05);
    const ratio = cssPx("--cutout-length") / cssPx("--cutout-depth");
    assert.ok(Math.abs(ratio - length / depth) < 0.01, "height " + h + " keeps island aspect");
  }
  root.clientWidth = 800;
  ctx.DockLayout.cutoutGuide(root, "iphone15");
  assert.equal(root.getAttribute("data-hud-cutout-guide"), "safe", "unknown display width paints safe");
});

test("#8221 left-notch correction keeps both steering targets inside safe insets (#8221)", () => {
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "20px" });
  const root = D.__doc.documentElement;
  root.clientWidth = 852;
  root.clientHeight = 393;
  root.getAttribute = (key) => (key === "data-hud-island" ? "left" : null);
  const left = dockWithButton("btn-steer-left", 24, 200, 92, 92);
  const right = dockWithButton("btn-steer-right", 736, 200, 92, 92, left.dock);
  left.dock.querySelectorAll = () => [left.el, right.el];
  const bag = D.normalize({ buttons: { L: { x: 0.001, y: 0 } } });
  const read = () => ({ l: left.el.getBoundingClientRect(), r: right.el.getBoundingClientRect() });
  D.apply("buttons", bag, { L: left.dock });
  let a = read();
  assert.ok(a.l.left >= 52 - 0.5, "left arrow clears the cutout edge");
  assert.ok(a.r.right <= 828 + 0.5, "opposite arrow stays inside the measured island bound");
  D.apply("buttons", bag, { L: left.dock });
  const b = read();
  assert.deepEqual([b.l.left, b.l.top, b.r.left, b.r.right], [a.l.left, a.l.top, a.r.left, a.r.right],
    "a second paint does not re-shift the layout");
});

test("the three iPhone 15 presets share a reachable steering edge below the cutout", () => {
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "20px" });
  const root = D.__doc.documentElement;
  root.clientWidth = 852; root.clientHeight = 393;
  let mode;
  root.getAttribute = key => key === "data-hud-island" ? mode : null;
  const { dock, el } = dockWithButton("btn-steer-left", 71, 272, 92, 92);
  const bag = D.normalize({ buttons: { L: { x: -1 } } });
  for (mode of ["shared", "left", "right", "shared"]) {
    D.apply("buttons", bag, { L: dock });
    assert.equal(el.getBoundingClientRect().left, 16, mode);
  }
  bag.buttons.L.y = .2;
  D.apply("buttons", bag, { L: dock });
  assert.equal(el.getBoundingClientRect().left, 52, "raised Shared steering clears the possible left cutout");
});

test("the right cutout limits a pedal only while its height overlaps the island", () => {
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "20px" });
  const root = D.__doc.documentElement;
  root.clientWidth = 852; root.clientHeight = 393;
  root.getAttribute = key => key === "data-hud-island" ? "right" : null;
  const { dock, el } = dockWithButton("btn-throttle", 680, 240, 112, 95);
  const bag = D.normalize({ buttons: { R: { x: -1 } } });
  for (let paint = 0; paint < 2; paint++) {
    D.apply("buttons", bag, { R: dock });
    assert.equal(el.getBoundingClientRect().right, 800);
  }
  bag.buttons.R.y = -1;
  D.apply("buttons", bag, { R: dock });
  const { right, bottom } = el.getBoundingClientRect();
  assert.deepEqual([right, bottom], [828, 393]);
});

test("cutout clearance preserves an opposite steering target at the outer edge (#8221)", () => {
  const { dock, el: left } = dockWithButton("btn-steer-left", 24, 245, 92, 92);
  const { el: right } = dockWithButton("btn-steer-right", 736, 245, 92, 92, dock);
  dock.querySelectorAll = () => [left, right];
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "20px" });
  const root = D.__doc.documentElement;
  root.clientWidth = 852; root.clientHeight = 393;
  root.getAttribute = key => key === "data-hud-island" ? "left" : null;
  const bag = D.normalize({ buttons: { gap: 4 } });
  for (let paint = 0; paint < 2; paint++) {
    D.apply("buttons", bag, { L: dock });
    assert.equal(left.getBoundingClientRect().left, 52);
    assert.equal(right.getBoundingClientRect().right, 828);
  }
});

test("Bryce's saved dock offsets leave no button under the 59/20 insets at 852x393 (#7726)", () => {
  const exp = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/settings-live-export-2026-11-26.json"), "utf8"));
  const D = loadDock({ "--sal": "59px", "--sar": "59px", "--sab": "20px" });
  D.__doc.documentElement.clientWidth = 852; D.__doc.documentElement.clientHeight = 393;
  const bag = D.normalize(exp.settings.driving.dockLayout);
  const left = dockWithButton("btn-steer-left", 71, 272, 112, 103);
  const right = dockWithButton("btn-throttle", 701, 261, 97, 122);
  D.apply("buttons", bag, { L: left.dock, R: right.dock });
  for (const { el } of [left, right]) {
    const r = el.getBoundingClientRect();
    assert.ok(r.left >= 59 - 0.5 && r.right <= 793 + 0.5 && r.bottom <= 373 + 0.5, JSON.stringify(r));
  }
});

test("a saved pedal pair keeps its spacing when the bottom pedal reaches the viewport edge", () => {
  const D = loadDock(), viewport = D.__doc.documentElement;
  viewport.clientWidth = 852; viewport.clientHeight = 393;
  const { dock, el: gas } = dockWithButton("btn-throttle", 740, 260, 97, 122);
  const { el: brake } = dockWithButton("btn-brake", 740, 131, 97, 122, dock);
  const group = { classList: { contains: name => name === "dock-grp" }, children: [brake, gas] };
  gas.parentElement = brake.parentElement = group;
  dock.querySelectorAll = () => group.children;
  const bag = D.normalize({ buttons: { controls: {
    "btn-throttle": { x: -.03, y: -.1098 }, "btn-brake": { x: -.03, y: -.1102 },
  } } });
  D.apply("buttons", bag, { R: dock });
  assert.equal(gas.getBoundingClientRect().bottom, 393);
  assert.ok(Math.abs(gas.getBoundingClientRect().top - brake.getBoundingClientRect().bottom - 7) < .5);
  const { el: boost } = dockWithButton("btn-boost", 654, 131, 76, 76, dock);
  dock.querySelectorAll = () => [brake, gas, boost];
  bag.buttons.controls["btn-boost"] = { x: -.037, y: -.097 };
  D.apply("buttons", bag, { R: dock });
  const columnGap = brake.getBoundingClientRect().left - boost.getBoundingClientRect().right;
  assert.ok(columnGap > 3 && columnGap < 5, "separately positioned groups retain the intended gap at the edge");
  viewport.clientHeight = 600;
  D.apply("buttons", bag, { R: dock });
  assert.ok(gas.getBoundingClientRect().bottom < 600);
  assert.ok(brake.getBoundingClientRect().top > 190, "original offsets return when space permits");
  bag.buttons.controls["btn-brake"].y = .2;
  D.apply("buttons", bag, { R: dock });
  assert.equal(brake.getBoundingClientRect().top, 11, "an individually moved button keeps its own range");
});

test("individual placement uses the group's current offset, clamps on resize and restores shipped placement on reset", () => {
  const D = loadDock(), doc = D.__doc.documentElement;
  doc.clientWidth = 400; doc.clientHeight = 600;
  const { dock, el } = dockWithButton("btn-brake", 300, 300, 60, 60);
  const bag = D.normalize({ buttons: { R: { x: .25 }, controls: { "btn-brake": { x: .25, y: -.25 } } } });
  D.apply("buttons", bag, { R: dock });
  let r = el.getBoundingClientRect();
  assert.equal(r.left, 100);
  assert.equal(r.top, 450);
  doc.clientWidth = 200;
  D.apply("buttons", bag, { R: dock });
  r = el.getBoundingClientRect();
  assert.equal(r.right <= 200, true);
  doc.clientWidth = 400;
  D.apply("buttons", D.normalize({}), { R: dock });
  assert.equal(el.getBoundingClientRect().left, 300);
  assert.equal(el.getBoundingClientRect().top, 300);
  assert.equal(el.style.translate, undefined);
});

test("store.subscribe on steerMode reloads that scheme's offsets", () => {
  // The PRODUCTION listener create() registers: switch STEERING INPUT, fire it.
  const { els, listeners, setMode } = bootCreate({ subscribe: true });
  const left = els["dock-left"];
  assert.match(left.style.transform, /^translate\(/, "buttons offset painted at create");
  assert.equal(listeners.length, 1, "create() subscribes to the store");
  setMode("tilt");
  listeners[0]({ key: "steerMode" });
  assert.equal(left.style.transform, "", "singular key notify must clear buttons offset");
  setMode("buttons");
  listeners[0]({ keys: ["steerMode"] });
  assert.match(left.style.transform, /^translate\(/, "bulk keys notify repaints the buttons offset");
  setMode("tilt");
  listeners[0]({ key: "unrelated" });
  assert.match(left.style.transform, /^translate\(/, "an unrelated key does not repaint");
});

// create() itself, in a context that records its window/document listeners
// and the settings MutationObserver, so the two lifecycle edges are testable.
function bootCreate(opts = {}) {
  const winL = {}, docL = {}, observers = new Map();
  const settings = { hidden: false };
  const pause = { hidden: true };
  const els = { "dock-left": dockEl(), "dock-right": dockEl(), pmsettings: settings, pausemenu: pause, ...opts.els };
  const made = [];
  const bodyAttrs = {};
  let leaveSettings;
  const ctx = {
    Log: { info() {}, warn() {}, debug() {}, enabled() { return false; } },
    setTimeout: () => 0, clearTimeout() {},   // the viewport settle timer (#15225); a test that needs it installs its own
    window: { innerWidth: 400, innerHeight: 800, addEventListener(t, fn) { winL[t] = fn; } },
    document: {
      documentElement: {},
      body: { getAttribute(k) { return bodyAttrs[k] ?? null; }, setAttribute(k, v) { bodyAttrs[k] = v; },
        removeAttribute(k) { delete bodyAttrs[k]; }, appendChild(n) { made.push(n); } },
      // The REPOSITION toolbar is a div of buttons found by [data-k=…].
      createElement(tag) {
        const kids = [], attrs = new Map();
        return { tagName: tag.toUpperCase(), style: {}, dataset: {}, children: kids,
          get options() { return tag === "select" ? kids : undefined; },
          setAttribute(k, v) { attrs.set(k, String(v)); },
          getAttribute(k) { return attrs.get(k) ?? null; },
          removeAttribute(k) { attrs.delete(k); },
          click() { this.onclick?.(); },
          appendChild(c) { kids.push(c); },
          contains(el) { return this === el || kids.some(child => child.contains(el)); },
          querySelector(sel) {
            const k = /data-k=(\w+)/.exec(sel);
            return k ? kids.find(c => c.dataset.k === k[1]) || kids.map(c => c.querySelector(sel)).find(Boolean) || null : null;
          } };
      },
      addEventListener(t, fn) { docL[t] = fn; },
    },
    MutationObserver: function (cb) { this.observe = target => observers.set(target, cb); },
    getComputedStyle() { ctx.gcsCalls = (ctx.gcsCalls || 0) + 1; return { getPropertyValue() { return "0"; } }; },
    SettingsNav: { onLeave(fn) { leaveSettings = fn; } },
  };
  if (opts.cutoutGuide) {
    const attrs = new Map(), props = new Map();
    ctx.document.documentElement = {
      clientWidth: opts.viewW ?? 852,
      clientHeight: opts.viewH ?? 393,
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k), removeAttribute: (k) => attrs.delete(k),
      style: {
        setProperty: (k, v) => props.set(k, v),
        getPropertyValue: (k) => props.get(k) ?? "",
        removeProperty: (k) => props.delete(k),
      },
    };
    const exportSrc = fs.readFileSync(absSrc("js/ui/settings-export.js"), "utf8").replace(/^const SettingsExport/, "var SettingsExport");
    vm.runInNewContext(fs.readFileSync(absSrc("js/core/mat4.js"), "utf8") + "\n" + exportSrc, ctx);
  }
  if (!opts.lazyToolbar) installToolbar(ctx);
  loadDom(ctx);
  vm.runInNewContext(SRC.replace(/^const\b/gm, "var"), ctx);
  const bag = ctx.DockLayout.normalize({});
  bag.buttons.L = { x: 0, y: 0.35 };
  const persisted = { ...opts.scalePrefs, dockLayout: opts.saved || bag };
  const sets = [];
  const listeners = [];
  let mode = "buttons";
  const store = { get(k, d) { return k in persisted ? persisted[k] : d; }, set(k, v) { persisted[k] = v; sets.push([k, v]); } };
  if (opts.subscribe) store.subscribe = (fn) => { listeners.push(fn); return () => {}; };
  const api = ctx.DockLayout.create({ $: (id) => els[id] || null, store, getSteerMode: () => mode }, opts.scaleUi, opts.previewControls);
  return { ctx, api, winL, docL, observers, settings, pause, els, bodyAttrs, made, sets, listeners, store, leaveSettings, setMode: (m) => { mode = m; } };
}

test("#16069: a Safari tab or another iPhone races on the bank saved for its rotation while the shared layout is untouched", () => {
  const right = { type: "landscape-secondary", angle: 270 }, left = { type: "landscape-primary", angle: 90 };
  const banks = { left: { buttons: { L: { x: 0.1 } } }, right: { buttons: { L: { x: 0.2 }, controls: { "btn-throttle": { width: 140 } } } } };
  const moved = ({ w = 852, h = 368, turn = right, island = "iphone15", saved = {}, edit = false }) => {
    const rig = bootCreate({ cutoutGuide: true, viewW: w, viewH: h, saved: { ...saved, byIsland: banks }, scalePrefs: { hudIslandLayout: island } });
    Object.assign(rig.ctx.window, { devicePixelRatio: 3, navigator: { userAgent: "iPhone" }, screen: { orientation: turn } });
    if (edit) rig.api.setEditing(true);
    else rig.api.apply();
    return { x: parseFloat(/-?[\d.]+/.exec(rig.els["dock-left"].style.transform)?.[0] || 0) / w, rig };
  };
  const near = (got, want, why) => assert.ok(Math.abs(got.x - want) < 0.001, why + ": " + got.x);
  near(moved({}), 0.2, "the Safari tab, island right");
  near(moved({ turn: left }), 0.1, "the Safari tab, island left");
  near(moved({ w: 932, h: 430 }), 0.2, "a bigger iPhone");
  near(moved({ h: 393 }), 0.2, "the Home Screen app is unchanged");
  assert.equal(moved({}).rig.ctx.document.documentElement.getAttribute("data-hud-island"), "safe", "only the layout moves: bounds stay safe");
  near(moved({ saved: { buttons: { L: { x: 0.3 } } } }), 0.3, "an edited shared layout wins");
  for (const island of ["off", "safe", "iphone15-shared", "island-left"]) near(moved({ island }), 0, island + " asks for no right bank");
  near(moved({ turn: { type: "portrait-primary", angle: 0 } }), 0, "no rotation, no bank");
  const { rig } = moved({ edit: true });
  assert.equal(rig.bodyAttrs["data-hud-edit-island"], "right", "the editor opens on the bank racing shows");
});

test("#16069: ARRANGE HUD keeps the saved bank on the docks, and its Controls switch opens that bank", async () => {
  const nodes = [], opened = [];
  const host = { insertBefore: (n) => nodes.push(n) };
  const rig = bootCreate({ cutoutGuide: true, viewW: 852, viewH: 368, scalePrefs: { hudIslandLayout: "iphone15" },
    saved: { byIsland: { right: { buttons: { L: { x: 0.2 } } } } }, els: { "pm-mirror": { parentNode: host } } });
  const { ctx, bodyAttrs } = rig;
  Object.assign(ctx.window, { devicePixelRatio: 3, navigator: { userAgent: "iPhone" }, screen: { orientation: { type: "landscape-secondary", angle: 270 } } });
  let toButtons;
  ctx.HudArrange = { create: (_G, o) => {
    toButtons = o.switchToButtons;
    return { finishDraft() {}, setEditing(on, _restore, _accept, entry) {
      if (!on) { delete bodyAttrs["data-hud-edit-island"]; return; }
      opened.push(entry.side);
      bodyAttrs["data-hud-edit-island"] = entry.side === "left" || entry.side === "right" ? entry.side : "off";
      rig.api.apply();
    } };
  } };
  ctx.RetiredCard = {};
  const x = () => parseFloat(/-?[\d.]+/.exec(rig.els["dock-left"].style.transform)?.[0] || 0) / 852;
  const settle = () => new Promise((done) => setTimeout(done, 5));
  nodes.find((n) => n.id === "pm-hud-arrange").click();
  await settle();
  assert.equal(bodyAttrs["data-hud-edit-island"], "off", "the HUD has no notch bank in a Safari tab");
  assert.ok(Math.abs(x() - 0.2) < 0.001, "the docks behind the HUD panels stay on the saved bank: " + x());
  assert.equal(await toButtons(() => ({ side: "off" }), () => true), true);
  assert.equal(bodyAttrs["data-hud-edit-island"], "right", "Controls opens the bank racing shows");
  assert.ok(Math.abs(x() - 0.2) < 0.001, "and paints it: " + x());
});

test("the device guide updates both editors without changing the saved dock layout", () => {
  const { ctx, store, listeners, api, winL } = bootCreate({ subscribe: true, cutoutGuide: true });
  const root = ctx.document.documentElement;
  const original = api.bag();
  const widths = GUIDE_VIEW_WIDTH;
  const choose = (id, bulk = false) => {
    root.clientWidth = widths[id] || 852;
    store.set("hudCutoutGuide", id);
    listeners[0](bulk ? { keys: ["hudCutoutGuide"] } : { key: "hudCutoutGuide" });
    assert.equal(store.get("hudCutoutGuide"), id);
    assert.equal(root.getAttribute("data-hud-cutout-guide"), id === "safe" || root.clientWidth === widths[id] ? id : "safe",
      "saved choice can paint safe on a non-catalog width");
  };
  const lengthPx = () => parseFloat(root.style.getPropertyValue("--cutout-length")) / 100 * root.clientWidth;
  assert.equal(root.getAttribute("data-hud-cutout-guide"), "iphone15");
  root.clientWidth = 393;
  winL.resize();
  assert.equal(root.getAttribute("data-hud-cutout-guide"), "safe");
  root.clientWidth = 852;
  winL.orientationchange();
  assert.equal(root.getAttribute("data-hud-cutout-guide"), "iphone15");
  assert.ok(Math.abs(lengthPx() - IPHONE15_CUTOUT.length) < 0.05);
  choose("iphone17");
  const standard = lengthPx();
  choose("iphone18pro", true);
  assert.ok(lengthPx() < standard, "same viewport, shorter island");
  choose("iphone17e");
  assert.equal(parseFloat(root.style.getPropertyValue("--cutout-inset")), 0);
  choose("safe");
  assert.deepEqual(api.bag(), original);
  assert.equal(store.get("hudIslandLayout", "off"), "off");
});

test("a rotation repaints the dock offsets in the new viewport's pixels", () => {
  const { ctx, winL, els } = bootCreate();
  const before = els["dock-left"].style.transform;
  assert.match(before, /-280\.0px\)/, "0.35 of an 800 px-tall portrait pad");
  ctx.window.innerWidth = 800; ctx.window.innerHeight = 400;
  assert.equal(typeof winL.resize, "function", "create() must listen for resize");
  winL.resize();
  assert.match(els["dock-left"].style.transform, /-140\.0px\)/, "the same fraction of the landscape pad");
});

test("setEditing(true) hides SETTINGS and PAUSED so the docks are reachable, and false restores", () => {
  const { api, settings, pause, made } = bootCreate();
  pause.hidden = false; settings.hidden = false;   // both modal dialogs open: the whole document is inert
  api.setEditing(true);
  assert.equal(settings.hidden, true, "#pmsettings (showModal) would make the dock inert");
  assert.equal(pause.hidden, true);
  assert.deepEqual(made.map(n => n.id), ["dock-edit-bar", "tear-off-btn"], "a floating DONE is the way out with SETTINGS hidden");
  assert.equal(made[0].hidden, false);
  api.setEditing(false);
  assert.equal(settings.hidden, false, "exit re-shows settings");
  assert.equal(pause.hidden, false, "and the pause card, only because it was open");
  assert.equal(made[0].hidden, true);
});

test("Done and Cancel restore the opener after the Controls dialog reopens", () => {
  for (const action of ["done", "cancel"]) {
    const { api, ctx, els, settings, made } = bootCreate();
    const next = [], nativeFocus = {};
    ctx.queueMicrotask = fn => next.push(fn);
    const opener = els["pm-dock-reposition"] = {
      isConnected: true, setAttribute() {},
      focus() { if (settings.open) ctx.document.activeElement = opener; },
    };
    settings.contains = target => target === opener || target === nativeFocus;
    let top = settings;
    ctx.window.UiLayers = { top: () => top };
    ctx.document.activeElement = opener;
    api.setEditing(true);
    const bar = made[0];
    settings.open = false;
    ctx.document.activeElement = bar;
    bar.querySelector("[data-k=" + action + "]").click();
    assert.equal(api.editing(), false);
    assert.equal(settings.hidden, false);
    assert.equal(ctx.document.activeElement, bar, "the native dialog is still closed");
    settings.open = true;
    ctx.document.activeElement = nativeFocus;
    assert.equal(next.length, 1);
    next.shift()();
    assert.equal(ctx.document.activeElement, opener, "restore after native focus selection");

    api.setEditing(true);
    bar.querySelector("[data-k=" + action + "]").click();
    top = { contains: () => false };
    ctx.document.activeElement = nativeFocus;
    next.shift()();
    assert.equal(ctx.document.activeElement, nativeFocus, "leave focus alone when another layer opens");

    top = settings;
    api.setEditing(true);
    bar.querySelector("[data-k=" + action + "]").click();
    api.setEditing(true);
    ctx.document.activeElement = bar;
    next.shift()();
    assert.equal(ctx.document.activeElement, bar, "a previous close cannot focus through a reopened editor");
    api.setEditing(false, false);
    assert.equal(settings.hidden, true);
    assert.equal(next.length, 0, "no restore is queued when the editor yields the screen");
  }
});

test("dock tools open compact and keep Done available in both states", () => {
  const { api, made } = bootCreate();
  api.setEditing(true);
  const bar = made[0], control = key => bar.querySelector("[data-k=" + key + "]");
  const [scope, header, tools] = bar.children;
  assert.equal(scope.textContent, "Touch draft · Shared · Button steering · Both orientations");
  assert.ok(header.children.includes(control("done")) && header.children.includes(control("cancel")));
  assert.equal(control("tools").getAttribute("aria-controls"), tools.id);
  assert.equal(tools.hidden, true);
  assert.equal(control("tools").textContent, "Tools");
  assert.equal(Boolean(control("target").hidden), false);
  assert.equal(Boolean(control("cancel").hidden), false);
  for (const key of ["size", "shape", "smaller", "bigger"]) assert.equal(control(key).hidden, true);
  control("tools").onclick();
  assert.equal(tools.hidden, false);
  assert.equal(control("size").hidden, false);
  assert.equal(control("shape").hidden, true);
  const section = control("section");
  assert.equal(section.id, "dock-edit-section");
  section.value = "shape"; section.onchange();
  assert.equal(control("size").hidden, true);
  assert.equal(control("shape").hidden, false);
  assert.equal(Boolean(control("done").hidden), false);
  control("done").onclick();
  api.setEditing(true);
  assert.equal(control("shape").hidden, true);
});

test("all buttons shows the same selection outlines for Shared and both notch layouts", () => {
  const { api, ctx, els, made } = bootCreate();
  for (const id of ["btn-brake", "btn-throttle"]) els[id] = Object.assign(ctx.document.createElement("button"), { id });
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  for (const side of ["off", "left", "right"]) {
    field("notch").value = side; field("notch").onchange();
    assert.deepEqual(["btn-brake", "btn-throttle"].map(id => els[id].getAttribute("data-dock-selected")), ["", ""], side);
  }
  els["btn-brake"].hidden = true;
  field("notch").value = "off"; field("notch").onchange();
  assert.equal(els["btn-brake"].getAttribute("data-dock-selected"), null);
});

test("copy other notch is a reversible edit in the current bank and steering scheme", () => {
  const { api, made, sets } = bootCreate({ saved: {
    buttons: { controls: { "btn-throttle": { width: 105 } } },
    byIsland: { left: { buttons: { R: { x: 0.12 }, controls: { "btn-brake": { width: 85 } } } } },
  } });
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  field("tools").onclick();
  const choose = side => { field("notch").value = side; field("notch").onchange(); };
  choose("left");
  assert.equal(field("copyPreset").hidden, true, "there is no saved Right layout");
  choose("right");
  field("section").value = "presets"; field("section").onchange();
  assert.equal(field("copyPreset").hidden, false);
  assert.equal(field("copyPreset").textContent, "Copy Notch left to Notch right");
  field("copyPreset").onclick();
  assert.deepEqual(api.bag().byIsland.right.buttons, api.bag().byIsland.left.buttons);
  assert.equal(sets.length, 0, "copy remains a draft");
  field("undo").onclick();
  assert.equal(api.bag().byIsland.right, undefined, "undo restores inheritance");
  field("copyPreset").onclick();
  field("done").onclick();
  assert.equal(sets.length, 1);
  assert.equal(api.bag().buttons.controls["btn-throttle"].width, 105, "Shared buttons are untouched");
  assert.deepEqual(api.bag().byIsland.right.buttons, api.bag().byIsland.left.buttons);
});

test("RESET DOCK LAYOUT clears the scheme's notch banks on both sides (#9477)", () => {
  const reset = {};
  const { ctx, api, sets } = bootCreate({ els: { "pm-dock-reset": reset }, saved: {
    buttons: { R: { x: 0.2, y: 0 }, controls: { "btn-throttle": { width: 125 } } },
    tilt: { L: { x: 0.1, y: 0 } },
    byIsland: {
      left: { buttons: { R: { x: 0.12 }, controls: { "btn-brake": { width: 85 } } } },
      right: { buttons: { L: { x: 0.3 } }, tilt: { R: { x: 0.05 } } },
    },
  } });
  assert.equal(typeof reset.onclick, "function", "RESET is wired");
  assert.equal(api.resetCurrent, undefined, "one reset path: the uncalled resetCurrent is gone");
  reset.onclick();
  const saved = sets.at(-1)[1];
  assert.equal(saved.byIsland?.left, undefined, "the left bank held only this scheme and is pruned");
  assert.deepEqual(Object.keys(saved.byIsland.right), ["tilt"], "the right bank loses only this scheme");
  assert.equal(saved.byIsland.right.tilt.R.x, 0.05, "another scheme's bank stays");
  assert.deepEqual(saved.buttons, ctx.DockLayout.emptyScheme());
  assert.equal(saved.tilt.L.x, 0.1, "another scheme's shared layout stays");
  const def = JSON.stringify(ctx.DockLayout.emptyScheme());
  for (const side of ["left", "right", ""]) {
    ctx.DockLayout.apply("buttons", api.bag(), {}, null, side);
    assert.equal(ctx.DockLayout.requested(), def, "apply() lands on the default with the notch " + (side || "off"));
  }
});

test("notch preset flips keep independent drafts and save only on Done", () => {
  const { api, els, made, sets } = bootCreate({ saved: {
    buttons: { controls: { "btn-throttle": { width: 105 } } },
  } });
  els["btn-throttle"] = { id: "btn-throttle", setAttribute() {}, removeAttribute() {} };
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  field("tools").onclick();
  choose("notch", "left");
  assert.equal(field("notch").getAttribute("data-notch-guide"), "left");
  assert.equal(api.bag().byIsland, undefined, "flipping alone makes no override");
  choose("target", "btn-throttle"); choose("section", "shape"); choose("width", "125");
  choose("notch", "right"); choose("width", "75");
  choose("notch", "left");
  assert.equal(field("width").value, "125");
  assert.equal(sets.length, 0);
  field("done").onclick();
  assert.equal(sets.length, 1);
  const saved = sets[0][1];
  assert.equal(saved.buttons.controls["btn-throttle"].width, 105);
  assert.equal(saved.byIsland.left.buttons.controls["btn-throttle"].width, 125);
  assert.equal(saved.byIsland.right.buttons.controls["btn-throttle"].width, 75);

  api.setEditing(true);
  field("tools").onclick();
  choose("notch", "right");
  choose("section", "presets");
  field("resetPreset").onclick();
  assert.equal(api.bag().byIsland.right, undefined);
  field("undo").onclick();
  assert.equal(api.bag().byIsland.right.buttons.controls["btn-throttle"].width, 75);
  field("resetPreset").onclick();
  field("cancel").onclick();
  assert.equal(sets.length, 1);
  assert.equal(api.bag().byIsland.right.buttons.controls["btn-throttle"].width, 75);
});

test("HUD Arrange previews the same touch preset without storing it", () => {
  const { ctx, observers, els, sets } = bootCreate({ saved: {
    buttons: { L: { x: 0.2 } },
    byIsland: { left: { buttons: { L: { x: 0.4 } } } },
  } });
  const body = ctx.document.body, dock = els["dock-left"];
  body.setAttribute("data-hud-edit-island", "left");
  observers.get(body)();
  assert.equal(dock.style.transform, "translate(160.0px, 0.0px)");
  body.removeAttribute("data-hud-edit-island");
  observers.get(body)();
  assert.equal(dock.style.transform, "translate(80.0px, 0.0px)");
  assert.equal(sets.length, 0);
});

test("match size and align a button against a reference within the active notch draft", () => {
  const { api, els, made, bodyAttrs, sets } = bootCreate();
  function button(id, left, top, width, height) {
    return { id, setAttribute() {}, removeAttribute() {},
      getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }) };
  }
  els["btn-throttle"] = button("btn-throttle", 220, 440, 80, 40);
  els["btn-brake"] = button("btn-brake", 220, 400, 120, 50);
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  field("tools").onclick();
  choose("notch", "right");
  assert.equal(bodyAttrs["data-hud-edit-island"], "right", "HUD uses the same preview side");
  choose("target", "btn-throttle");
  choose("section", "align");
  choose("reference", "btn-brake");
  choose("alignTool", "size");
  const buttonPrefs = () => api.bag().byIsland?.right?.buttons.controls?.["btn-throttle"];
  assert.equal(buttonPrefs(), undefined, "choosing an action does not change the draft");
  field("applyAlignment").onclick();
  assert.deepEqual({ ...buttonPrefs() }, { width: 150, height: 125 });
  field("undo").onclick();
  assert.equal(buttonPrefs(), undefined, "match size is one reversible edit");
  choose("alignTool", "top");
  field("applyAlignment").onclick();
  assert.equal(buttonPrefs().y, 0.05);
  assert.equal(sets.length, 0);
  field("done").onclick();
  field("done").onclick();
  assert.equal(bodyAttrs["data-hud-edit-island"], undefined);
  assert.equal(sets[0][1].byIsland.right.buttons.controls["btn-throttle"].y, 0.05);
});

test("Even gaps moves only the middle race action by its measured edge gaps", () => {
  for (const [axis, mirror] of [["y", false], ["x", false], ["x", true]]) {
    const saved = { buttons: { controls: { "btn-ot": { shape: "square" }, "btn-brake": { width: 125 } } } };
    const { api, ctx, els, made, sets } = bootCreate({ saved });
    ctx.document.body.classList = { contains: name => mirror && name === "mirror-controls" };
    const positions = axis === "x" ? [[40, 220, 40, 80], [105, 240, 30, 60], [175, 250, 70, 50]]
      : [[220, 40, 80, 40], [230, 105, 60, 30], [235, 175, 50, 70]];
    // Deliberately use an ID order that differs from the screen order.
    const ids = ["btn-aero", "btn-ot", "btn-boost"];
    let dock;
    const buttons = positions.map((position, i) => {
      const entry = dockWithButton(ids[i], ...position, dock);
      dock = entry.dock;
      entry.el.setAttribute = entry.el.removeAttribute = () => {};
      return els[ids[i]] = entry.el;
    });
    dock.querySelectorAll = () => buttons;
    els["dock-left"].contains = () => false;
    els["dock-right"] = dock;
    api.setEditing(true);
    const bar = made[0], field = key => bar.querySelector("[data-k=" + key + "]");
    const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
    const even = field("evenGaps"), status = bar.children.find(el => el.id === "dock-edit-status");
    field("tools").onclick();
    choose("target", "actions");
    assert.equal(even.hidden, true);
    choose("section", "shape");
    assert.equal(even.hidden, false);
    const rects = () => buttons.map(el => el.getBoundingClientRect());
    const before = rects(), original = api.bag();
    even.onclick();
    const after = rects();
    assert.deepEqual([after[0], after[2]], [before[0], before[2]], "the outer buttons stay fixed");
    const [start, end, cross] = axis === "x" ? ["left", "right", "top"] : ["top", "bottom", "left"];
    assert.equal(after[1][start] - after[0][end], 32.5);
    assert.equal(after[2][start] - after[1][end], 32.5);
    assert.equal(after[1][cross], before[1][cross]);
    const prefs = api.bag().buttons.controls;
    assert.deepEqual({ ...prefs["btn-ot"] }, { shape: "square", [axis]: 7.5 / (axis === "x" ? (mirror ? 400 : -400) : -800) });
    assert.equal(prefs["btn-brake"].width, 125);
    even.onclick();
    assert.equal(status.textContent, "The gaps are already even.");
    field("undo").onclick();
    assert.deepEqual(rects(), before);
    assert.deepEqual(api.bag(), original);
    assert.equal(field("undo").disabled, true);
    even.onclick();
    field("cancel").onclick();
    assert.deepEqual(api.bag(), original);
    assert.equal(sets.length, 0);
  }
});

test("Even gaps leaves overlap, zigzag and cutout-blocked layouts unchanged", () => {
  for (const [left, top, reason] of [
    [40, 55, "Separate the overlapping race actions first."],
    [50, 100, "Line up the race actions in one row or column first."],
    [40, 100, "Even gaps would hit the safe edge."],
  ]) {
    const { api, ctx, els, made, sets } = bootCreate({ saved: {}, cutoutGuide: true, scalePrefs: { hudIslandLayout: "iphone15" } });
    Object.assign(ctx.window, { devicePixelRatio: 3, navigator: { userAgent: "iPhone" } });
    const { dock, el: boost } = dockWithButton("btn-boost", 40, 40, 30, 25);
    const { el: overtake } = dockWithButton("btn-ot", left, top, 30, 25, dock);
    const { el: aero } = dockWithButton("btn-aero", 40, 285, 30, 25, dock);
    const buttons = [boost, overtake, aero];
    for (const el of buttons) {
      el.setAttribute = el.removeAttribute = () => {};
      els[el.id] = el;
    }
    dock.querySelectorAll = () => buttons;
    els["dock-left"].contains = () => false;
    els["dock-right"] = dock;
    api.setEditing(true);
    const bar = made[0], field = key => bar.querySelector("[data-k=" + key + "]");
    const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
    field("tools").onclick();
    choose("notch", "left");
    choose("section", "shape");
    choose("target", "actions");
    const original = api.bag(), rects = () => buttons.map(el => el.getBoundingClientRect()), before = rects();
    const even = field("evenGaps");
    even.onclick();
    const status = bar.children.find(el => el.id === "dock-edit-status");
    assert.equal(status.hidden, false, reason);
    assert.equal(status.textContent, reason);
    assert.deepEqual(api.bag(), original);
    assert.deepEqual(rects(), before);
    assert.equal(field("undo").disabled, true);
    aero.hidden = true;
    choose("target", "actions");
    assert.equal(even.hidden, true);
    field("done").onclick();
    assert.equal(sets.length, 0);
  }
});

test("Place above / below / left of / right of move a button beside its reference with a six pixel gap", () => {
  const { api, els, made } = bootCreate();
  function button(id, left, top, width, height) {
    return { id, setAttribute() {}, removeAttribute() {},
      getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }) };
  }
  els["btn-throttle"] = button("btn-throttle", 220, 440, 80, 40);
  els["btn-brake"] = button("btn-brake", 220, 400, 120, 50);
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  field("tools").onclick();
  choose("notch", "right");
  choose("target", "btn-throttle");
  choose("section", "align");
  choose("reference", "btn-brake");
  const prefs = () => ({ ...api.bag().byIsland?.right?.buttons.controls?.["btn-throttle"] });
  const place = action => { choose("alignTool", action); field("applyAlignment").onclick(); const p = prefs(); field("undo").onclick(); return p; };
  choose("alignTool", "top"); field("applyAlignment").onclick();
  const perPx = prefs().y / -40;   // the top edge match moved 40 px up: the pad's units per px, y up
  field("undo").onclick();
  assert.equal(place("above").y, (394 - 480) * perPx, "bottom edge to the brake's top less 6 px");
  assert.equal(place("below").y, (456 - 440) * perPx, "top edge to the brake's bottom plus 6 px");
  choose("alignTool", "right"); field("applyAlignment").onclick();
  const perPxX = prefs().x / 40;   // the right edge match moved 40 px right: the pad's units per px in x
  field("undo").onclick();
  assert.equal(Math.round(place("left-of").x / perPxX), 214 - 300, "right edge to the brake's left less 6 px");
  assert.equal(Math.round(place("right-of").x / perPxX), 346 - 220, "left edge to the brake's right plus 6 px");
});

test("matched and fully clamped alignments preserve an inherited notch layout", () => {
  for (const [action, brakeTop, brakeWidth, controls] of [
    ["width", 55, 80, {}],
    ["width", 55, 100, { "btn-throttle": { width: 175 } }],
    ["top", -15, 80, {}],
  ]) {
    const { api, els, made, sets } = bootCreate({ saved: { buttons: { controls } } });
    const { dock, el: gas } = dockWithButton("btn-throttle", 220, 0, 80, 40);
    const { el: brake } = dockWithButton("btn-brake", 220, brakeTop, brakeWidth, 40, dock);
    for (const el of [gas, brake]) {
      el.setAttribute = el.removeAttribute = () => {};
      els[el.id] = el;
    }
    dock.querySelectorAll = () => [gas, brake];
    els["dock-left"].contains = () => false;
    els["dock-right"] = dock;
    api.setEditing(true);
    const field = key => made[0].querySelector("[data-k=" + key + "]");
    const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
    field("tools").onclick();
    choose("notch", "right");
    choose("target", "btn-throttle");
    choose("section", "align");
    choose("reference", "btn-brake");
    choose("alignTool", action);
    field("applyAlignment").onclick();
    assert.equal(api.bag().byIsland?.right, undefined, action + " leaves the notch inherited");
    assert.equal(field("undo").disabled, true, action + " creates no Undo entry");
    field("done").onclick();
    assert.equal(sets.length, 0, action + " leaves the saved layout alone");
  }
});

test("selecting another button keeps Align open and clears self-references", () => {
  const { api, els, made, docL, setMode } = bootCreate();
  for (const id of ["btn-throttle", "btn-brake", "btn-boost"]) {
    els[id] = { id, closest() { return this; }, setAttribute() {}, removeAttribute() {} };
  }
  els["dock-left"].contains = () => false;
  els["dock-right"].contains = el => el === els["btn-brake"];
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  field("tools").onclick();
  choose("target", "btn-throttle");
  choose("section", "align");
  choose("reference", "btn-brake");
  choose("alignTool", "width");
  docL.keydown({ target: els["btn-boost"], key: "Enter", preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(field("target").value, "btn-boost");
  assert.equal(field("section").value, "align");
  assert.equal(field("reference").value, "btn-brake");
  const tap = { target: els["btn-brake"], pointerId: 1, clientX: 300, clientY: 500, preventDefault() {} };
  docL.pointerdown(tap); docL.pointerup(tap);
  assert.equal(field("target").value, "btn-brake");
  assert.equal(field("section").value, "align");
  assert.equal(field("reference").value, "");
  assert.equal(field("applyAlignment").disabled, true);
  assert.equal(field("reference").options.find(option => option.value === "btn-brake").disabled, true,
    "gamepad stepping skips the selected button as a reference");
  choose("target", "all");
  assert.equal(field("section").value, "align");
  assert.equal(field("alignHint").hidden, false);
  assert.equal(field("reference").hidden, true);
  setMode("tilt");
  choose("target", "all");
  const options = field("target").options;
  assert.equal(options.find(option => option.value === "steer").disabled, true);
  assert.equal(options.find(option => option.value === "drive").disabled, false);
});

test("independent Gas and Brake edits retain the other settings when a button is reset", () => {
  const { api, made, els, docL } = bootCreate();
  const attributes = {};
  const gas = els["btn-throttle"] = {
    id: "btn-throttle", closest() { return this; },
    setAttribute(k, v) { attributes[k] = v; }, removeAttribute(k) { delete attributes[k]; },
  };
  els["btn-brake"] = { id: "btn-brake", setAttribute() {}, removeAttribute() {} };
  els["dock-right"].contains = target => target === gas;
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const control = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => {
    control(key).value = value; control(key).onchange();
  };
  const event = x => ({ target: gas, pointerId: 1, clientX: x, clientY: 600, preventDefault() {} });
  docL.pointerdown(event(300)); docL.pointerup(event(300));
  assert.equal(control("target").value, "btn-throttle", "a tap selects just the pedal");
  let blocked = false;
  docL.click({ target: gas, detail: 0, preventDefault() {}, stopImmediatePropagation() { blocked = true; } });
  assert.equal(blocked, true, "keyboard activation selects without driving");
  assert.equal(control("bigger").hidden, false);
  control("bigger").onclick(); choose("shape", "paddle-left");
  docL.pointerdown(event(300)); docL.pointermove(event(260)); docL.pointerup(event(260));
  let config = api.bag().buttons;
  assert.equal(config.controls["btn-throttle"].size, 110);
  assert.equal(config.controls["btn-throttle"].shape, "paddle-left");
  assert.equal(config.controls["btn-throttle"].x, 0.1);
  assert.equal(config.R.x, 0, "the group stays at home");
  assert.equal(config.controls["btn-brake"], undefined);
  docL.pointerdown(event(260)); docL.pointermove(event(220)); docL.pointercancel(event(220));
  assert.equal(api.bag().buttons.controls["btn-throttle"].x, 0.1, "cancel restores the individual button");
  const key = (name, shiftKey) => docL.keydown({ target: gas, key: name, shiftKey, preventDefault() {}, stopImmediatePropagation() {} });
  key("ArrowUp", false);
  assert.equal(api.bag().buttons.controls["btn-throttle"].y, 2 / 800);
  key("ArrowUp", true);
  assert.equal(api.bag().buttons.controls["btn-throttle"].y, 18 / 800);
  choose("target", "btn-brake"); control("smaller").onclick();
  choose("target", "steer"); choose("gap", "24");
  choose("target", "drive"); choose("layout", "pedal-row");
  choose("target", "btn-throttle"); control("reset").onclick();
  config = api.bag().buttons;
  assert.equal(config.controls["btn-throttle"], undefined);
  assert.equal(config.controls["btn-brake"].size, 90);
  assert.equal(config.gap, 24);
  assert.equal(config.layout, "pedal-row");
  assert.equal(api.bag().tilt.controls, undefined);
});

test("dock Done persists independent dimensions, Undo reverses reset and Cancel preserves the saved layout", () => {
  const saved = { buttons: { controls: { "btn-throttle": { size: 120 }, "btn-brake": { shape: "square" } } } };
  const { api, els, made, sets } = bootCreate({ saved });
  els["btn-throttle"] = { id: "btn-throttle", setAttribute() {}, removeAttribute() {} };
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  field("tools").onclick();
  choose("section", "shape");
  choose("shape", "arch");
  assert.equal(api.shape(), "arch");
  assert.equal(field("undo").disabled, false);
  field("undo").onclick();
  assert.equal(api.shape(), "auto");
  choose("target", "btn-throttle");
  choose("width", "125"); choose("height", "75");
  assert.equal(sets.length, 0);
  choose("section", "size");
  field("reset").onclick();
  assert.equal(api.bag().buttons.controls["btn-throttle"], undefined);
  field("undo").onclick();
  assert.deepEqual({ ...api.bag().buttons.controls["btn-throttle"] }, { size: 120, width: 125, height: 75 });
  field("done").onclick();
  const record = sets.find(([key]) => key === "dockLayout")[1];
  const reloaded = bootCreate({ saved: record });
  assert.equal(reloaded.api.bag().buttons.controls["btn-throttle"].height, 75);
  api.setEditing(true);
  field("tools").onclick();
  choose("target", "btn-throttle"); choose("section", "shape"); choose("height", "175");
  choose("section", "size"); field("reset").onclick();
  field("cancel").onclick();
  assert.equal(api.editing(), false);
  assert.deepEqual({ ...api.bag().buttons.controls["btn-throttle"] }, { size: 120, width: 125, height: 75 });
  assert.equal(api.bag().buttons.controls["btn-brake"].shape, "square");
  assert.equal(sets.length, 1);
});

test("dock sizes take typed values in % or px and fine steps", () => {
  const saved = { buttons: { controls: { "btn-throttle": { size: 120 } } } };
  const { api, els, made } = bootCreate({ saved });
  els["btn-throttle"] = { id: "btn-throttle", setAttribute() {}, removeAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 80, bottom: 60, width: 80, height: 60 }) };
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  const control = () => ({ ...api.bag().buttons.controls["btn-throttle"] });
  field("tools").onclick();
  choose("target", "btn-throttle");
  choose("step", "1");
  field("bigger").onclick();
  assert.equal(control().size, 121, "a chosen step replaces the 10 % grid");
  choose("size", "133.5");
  assert.equal(control().size, 133.5, "a typed size is kept as typed");
  choose("size", "500");
  assert.equal(control().size, 175, "a typed size clamps to the stored range");
  choose("section", "shape");
  choose("widthUnit", "px");
  choose("width", "100");
  assert.equal(control().width, 125, "100 px over an 80 px button is 125 %");
  choose("step", "0.5");
  field("widthMore").onclick();
  assert.equal(control().width, 125.78, "a half-pixel step from the painted 80 px");
  field("undo").onclick();
  assert.equal(control().width, 125);
});

test("global size Undo restores adaptive preferences and repaints the shared scale owner", () => {
  let repaints = 0;
  const { api, ctx, els, made, store } = bootCreate({ scalePrefs: { hudScale: 105 },
    scaleUi: { applyHudScale() { repaints++; }, applyBtnScale() { repaints++; } } });
  ctx.Event = class {};
  els["pm-btnscale"] = { value: "100", dispatchEvent() {
    store.set("hudBtnScale", Number(this.value)); store.set("hudBotKeep", { hud: 105, bot: 91 });
  } };
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  field("bigger").onclick();
  assert.equal(store.get("hudBtnScale", null), 110);
  field("undo").onclick();
  assert.equal(store.get("hudBtnScale", null), null);
  assert.equal(store.get("hudBotKeep", null), null);
  assert.equal(store.get("hudScale", null), 105);
  assert.equal(repaints, 2);
});

test("driving layouts survive saving and reset independently of the other steering schemes", () => {
  const { api, made, sets, setMode } = bootCreate();
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = (key, value) => { field(key).value = value; field(key).onchange(); };
  choose("target", "drive");
  for (const [scheme, layout] of [["buttons", "gas-left"], ["tilt", "gas-above"], ["touch", "action-grid"]]) {
    setMode(scheme);
    choose("layout", layout);
  }
  assert.equal(sets.length, 0);
  field("done").onclick();
  const restored = () => DL.load(memStore({ dockLayout: sets.at(-1)[1] }));
  assert.equal(restored().buttons.layout, "gas-left");
  assert.equal(restored().tilt.layout, "gas-above");
  assert.equal(restored().touch.layout, "action-grid");
  api.setEditing(true); choose("target", "drive");
  field("reset").onclick(); field("done").onclick();
  assert.equal(restored().touch.layout, undefined);
  assert.equal(restored().buttons.layout, "gas-left");
  api.setEditing(true); choose("target", "drive");
  choose("layout", "action-grid"); choose("layout", ""); field("done").onclick();
  assert.equal(restored().touch.layout, undefined);
});

test("Gas + Brake and Race actions move, resize and reset as independent subsets", () => {
  const { api, made, els, docL } = bootCreate();
  const controls = ["btn-throttle", "btn-brake", "btn-boost", "btn-ot", "btn-aero"];
  for (const id of controls) els[id] = { id, closest() { return this; }, setAttribute() {}, removeAttribute() {} };
  els["dock-left"].contains = () => false;
  els["dock-right"].contains = node => controls.includes(node.id);
  api.setEditing(true);
  const field = k => made[0].querySelector("[data-k=" + k + "]");
  const target = field("target");
  const choose = id => { target.value = id; target.onchange(); };
  const pointer = (id, x) => ({ target: els[id], pointerId: 5, clientX: x, clientY: 300, preventDefault() {} });
  const drag = (id, from, to, end) => {
    docL.pointerdown(pointer(id, from)); docL.pointermove(pointer(id, to)); docL[end](pointer(id, to));
  };
  choose("pedals"); field("bigger").onclick(); field("shape").value = "shield"; field("shape").onchange();
  drag("btn-brake", 260, 220, "pointerup");
  choose("actions"); field("smaller").onclick();
  drag("btn-ot", 240, 160, "pointercancel");
  let prefs = api.bag().buttons.controls;
  for (const id of controls.slice(0, 2)) {
    assert.equal(prefs[id].size, 110);
    assert.equal(prefs[id].shape, "shield");
    assert.equal(prefs[id].x, 0.1);
  }
  for (const id of controls.slice(2)) assert.deepEqual({ ...prefs[id] }, { size: 90 });
  choose("pedals"); field("reset").onclick();
  prefs = api.bag().buttons.controls;
  assert.deepEqual(Object.keys(prefs).sort(), controls.slice(2).sort());
});

test("resetting driving buttons in manual tilt preserves the shifter sharing their dock", () => {
  const { api, els, docL, made, setMode } = bootCreate();
  for (const id of ["btn-boost", "shift-up"]) els[id] = {
    id, closest() { return this; }, setAttribute() {}, removeAttribute() {},
  };
  els["dock-left"].contains = node => node === els["btn-boost"] || node === els["shift-up"];
  els["dock-right"].contains = () => false;
  setMode("tilt");
  api.setEditing(true);
  const pointer = x => ({ target: els["btn-boost"], clientX: x, clientY: 300, pointerId: 4, preventDefault() {} });
  docL.pointerdown(pointer(40)); docL.pointermove(pointer(80)); docL.pointerup(pointer(80));
  const original = api.bag().tilt.L.x;
  assert.equal(original, 0.1);
  const field = k => made[0].querySelector("[data-k=" + k + "]");
  field("target").value = "drive"; field("target").onchange();
  field("reset").onclick();
  const scheme = api.bag().tilt;
  assert.equal(scheme.L.x, 0);
  assert.equal(scheme.controls["shift-up"].x, original);
  assert.equal(scheme.controls["btn-boost"], undefined);
});

test("an interrupted dock drag rolls back without saving or switching to a second finger", () => {
  for (const interrupt of ["pointercancel", "lostpointercapture", "blur", "resize", "orientationchange"]) {
    const { api, docL, winL, els, sets } = bootCreate();
    const target = { closest() { return target; } };
    els["dock-right"].contains = t => t === target;
    els["dock-left"].contains = () => false;
    const press = (pid, x) => ({ target, pointerId: pid, clientX: x, clientY: 500, preventDefault() {} });
    api.setEditing(true);
    docL.pointerdown(press(1, 180));
    docL.pointermove(press(1, 140));
    docL.pointerdown(press(2, 130));
    docL.pointermove(press(2, 90));
    assert.equal(api.bag().buttons.R.x, 0.1);
    if (winL[interrupt]) winL[interrupt]({});
    else docL[interrupt](press(1, 140));
    docL.pointerup(press(1, 140));
    assert.equal(api.bag().buttons.R.x, 0);
    assert.equal(sets.length, 0);
  }
});

test("only what REPOSITION hid comes back (settings opened from the menu, no pause card)", () => {
  const { api, settings, pause } = bootCreate();
  settings.hidden = false; pause.hidden = true;
  api.setEditing(true);
  api.setEditing(false);
  assert.equal(settings.hidden, false);
  assert.equal(pause.hidden, true, "the pause card was never open, so exit must not open it");
});

test("a pointerdown on #dock-right starts a drag while editing, and the move shifts it", () => {
  const { api, docL, els } = bootCreate();
  const target = { closest() { return null; } };
  els["dock-right"].contains = (t) => t === target;
  els["dock-left"].contains = () => false;
  const ev = (o) => Object.assign({ target, pointerId: 1, preventDefault() { this.stopped = true; } }, o);
  // Not editing: ignored.
  const idle = ev({ clientX: 300, clientY: 700 });
  assert.equal(docL.pointerdown, undefined, "the editor registers drag handlers on first use");
  docL.pointerdown?.(idle);
  assert.ok(!idle.stopped, "outside edit mode the press passes through to the pedals");
  api.setEditing(true);
  const down = ev({ clientX: 300, clientY: 700 });
  docL.pointerdown(down);
  assert.ok(down.stopped, "the dock claimed the press");
  docL.pointermove(ev({ clientX: 260, clientY: 700 }));   // 40 px toward the centre
  docL.pointerup(ev({ clientX: 240, clientY: 700 }));
  assert.equal(api.bag().buttons.R.x, 60 / 400, "the final movement can arrive with the release");
});

test("notch-side touch editing reaches past browser insets and saves the same painted bounds", () => {
  const { api, ctx, docL, els, made, sets, winL } = bootCreate({ cutoutGuide: true,
    scalePrefs: { hudIslandLayout: "iphone15" }, saved: { buttons: {} },
  });
  const root = ctx.document.documentElement;
  root.clientWidth = 852; root.clientHeight = 393;
  const orientation = { type: "landscape-secondary", angle: 270 };
  Object.assign(ctx.window, { devicePixelRatio: 3, navigator: { userAgent: "iPhone" }, screen: { orientation } });
  const insets = { "--sal": 59, "--sar": 59, "--sab": 20 };
  ctx.getComputedStyle = () => ({ getPropertyValue: key => (insets[key] ?? 0) + "px" });
  const { dock: right, el: gas } = dockWithButton("btn-throttle", 681, 268, 112, 105);
  const { dock: left, el: steer } = dockWithButton("btn-steer-left", 59, 270, 112, 103);
  els["dock-right"] = right; els["dock-left"] = left;
  right.contains = el => el === gas; left.contains = el => el === steer;
  for (const el of [gas, steer]) {
    el.closest = () => el;
    el.setAttribute = el.removeAttribute = () => {};
    els[el.id] = el;
  }
  api.setEditing(true);
  const field = key => made[0].querySelector("[data-k=" + key + "]");
  const choose = side => { field("notch").value = side; field("notch").onchange(); };
  const drag = (target, dx, dy) => {
    const { left, top } = target.getBoundingClientRect();
    const at = (x, y) => ({ target, pointerId: 1, pointerType: "touch",
      clientX: left + 20 + x, clientY: top + 20 + y, preventDefault() {} });
    docL.pointerdown(at(0, 0));
    docL.pointermove(at(dx, dy));
    docL.pointerup(at(dx, dy));
  };
  choose("right");
  drag(gas, 70, 40);
  drag(steer, -70, 0);
  const rightRect = gas.getBoundingClientRect();
  assert.deepEqual([rightRect.right, rightRect.bottom], [828, 393]);
  assert.equal(steer.getBoundingClientRect().left, 16);
  choose("left");
  drag(steer, -70, 40);
  drag(gas, 70, 40);
  const leftRect = steer.getBoundingClientRect();
  const leftGas = gas.getBoundingClientRect();
  assert.deepEqual([leftRect.left, leftRect.bottom], [16, 393]);
  assert.deepEqual([leftGas.right, leftGas.bottom], [836, 393]);
  assert.equal(sets.length, 0, "the edits remain staged");
  field("done").onclick();
  assert.equal(sets.length, 1);
  assert.deepEqual(gas.getBoundingClientRect(), rightRect, "the right preview matches the saved race layout");
  orientation.type = "landscape-primary"; orientation.angle = 90;
  winL.orientationchange();
  assert.deepEqual(steer.getBoundingClientRect(), leftRect, "the left preview matches after rotation");
  assert.deepEqual(gas.getBoundingClientRect(), leftGas, "the left-notch pedal reaches the same edge in the race");
});

test("dragging a customized pedal dock reaches the safe edges and keeps individual edits independent", () => {
  const width = 852, height = 393, sideInset = 59, bottomInset = 20;
  const padW = width - 2 * sideInset, padH = height - bottomInset;
  const pedalOffset = { x: 60 / padW, y: 50 / padH };
  const controls = { "btn-brake": { ...pedalOffset }, "btn-throttle": { ...pedalOffset } };
  function boot(saved) {
    const rig = bootCreate({ saved });
    const viewport = rig.ctx.document.documentElement;
    viewport.clientWidth = width;
    viewport.clientHeight = height;
    const insets = { "--sal": sideInset, "--sar": sideInset, "--sab": bottomInset };
    rig.ctx.getComputedStyle = () => ({ getPropertyValue: key => (insets[key] ?? 0) + "px" });
    const { dock, el: gas } = dockWithButton("btn-throttle", 740, 260, 97, 122);
    const { el: brake } = dockWithButton("btn-brake", 740, 131, 97, 122, dock);
    dock.querySelectorAll = () => [gas, brake];
    dock.contains = el => el === gas || el === brake;
    rig.els["dock-left"].contains = () => false;
    rig.els["dock-right"] = dock;
    for (const el of [gas, brake]) {
      el.closest = () => el;
      el.setAttribute = el.removeAttribute = () => {};
      rig.els[el.id] = el;
    }
    rig.api.apply();
    return { ...rig, gas, brake };
  }
  function assertPedalBounds({ gas, brake }) {
    const g = gas.getBoundingClientRect(), b = brake.getBoundingClientRect();
    assert.equal(g.right, width - sideInset, "the whole pedal stays inside the safe area");
    assert.equal(g.bottom, height - bottomInset, "the pedal reaches the bottom safe edge");
    assert.equal(b.right, g.right, "the pedals share a column");
    assert.equal(g.top - b.bottom, 7, "the gap is preserved");
  }
  const rig = boot({ buttons: { controls } });
  const { api, docL, gas, made, sets, store } = rig;
  api.setEditing(true);
  const pointer = (target, clientX, clientY) => ({
    target, pointerId: 1, pointerType: "touch", clientX, clientY, preventDefault() {},
  });
  docL.pointerdown(pointer(gas, 730, 270));
  docL.pointermove(pointer(gas, 805, 340));
  docL.pointerup(pointer(gas, 805, 340));
  assertPedalBounds(rig);
  assert.equal(sets.length, 0, "the move is staged until Done");
  made[0].querySelector("[data-k=done]").onclick();
  assert.equal(sets.length, 1, "Done saves the move once");
  const saved = store.get("dockLayout");
  assert.deepEqual(JSON.parse(JSON.stringify(saved.buttons.controls)), controls, "individual offsets are preserved");
  const reopened = boot(saved);
  assertPedalBounds(reopened);
  reopened.api.setEditing(true);
  const beforeGas = reopened.gas.getBoundingClientRect(), beforeBrake = reopened.brake.getBoundingClientRect();
  const down = pointer(reopened.gas, width - sideInset - 22, beforeGas.top + 16);
  reopened.docL.pointerdown(down);
  reopened.docL.pointerup(down);
  assert.equal(reopened.made[0].querySelector("[data-k=target]").value, "btn-throttle", "tapping selects only Gas");
  const inward = pointer(reopened.gas, down.clientX - 10, down.clientY);
  reopened.docL.pointerdown(down);
  reopened.docL.pointermove(inward);
  reopened.docL.pointerup(inward);
  const movedGas = reopened.gas.getBoundingClientRect();
  assert.equal(movedGas.right, beforeGas.right - 10, "Gas moves inward by the 10px drag");
  assert.equal(movedGas.bottom, beforeGas.bottom, "the horizontal drag keeps its vertical placement");
  assert.deepEqual(reopened.brake.getBoundingClientRect(), beforeBrake, "Brake stays fixed");
});

test("DONE mid-drag persists the dragged offset (hunt 2026-11-02)", () => {
  const { api, docL, els, sets } = bootCreate();
  const target = { closest() { return null; } };
  els["dock-right"].contains = (t) => t === target;
  els["dock-left"].contains = () => false;
  const ev = (o) => Object.assign({ target, pointerId: 1, preventDefault() {} }, o);
  api.setEditing(true);
  docL.pointerdown(ev({ clientX: 300, clientY: 700 }));
  docL.pointermove(ev({ clientX: 260, clientY: 700 }));
  const before = sets.length;
  api.setEditing(false); // second finger / Escape ends editing before pointerup
  assert.ok(sets.length > before, "the in-flight move was saved");
  assert.equal(sets[sets.length - 1][1].buttons.R.x, 40 / 400);
});

test("a REPOSITION drag that starts on GAS never reaches the button: the throttle LATCH stays put (hunt3 7-F4)", () => {
  const { api, docL, els } = bootCreate();
  const gas = { closest() { return gas; }, setPointerCapture() {} };
  els["dock-left"].contains = (t) => t === gas;
  els["dock-right"].contains = () => false;
  // DOM dispatch, reduced: document capture first, then the target's own
  // pointerdown (hold-buttons: THROTTLE = LATCH toggles on every press edge)
  // unless the capture listener stopped the event.
  let latched = false;
  const press = (o) => {
    const e = Object.assign({ target: gas, pointerId: 7, preventDefault() {}, stopped: false,
      stopImmediatePropagation() { this.stopped = true; }, stopPropagation() { this.stopped = true; } }, o);
    docL.pointerdown?.(e);
    if (!e.stopped) latched = !latched;
    docL.pointerup?.(Object.assign({}, e, { clientX: o.clientX + 30 }));
    return e;
  };
  press({ clientX: 50, clientY: 700 });
  assert.equal(latched, true, "outside REPOSITION the press is GAS's (the baseline)");
  latched = false;
  api.setEditing(true);
  const e = press({ clientX: 50, clientY: 700 });
  assert.equal(e.stopped, true, "the dock claims the press before the button's own listener");
  assert.equal(latched, false, "an odd number of drags on GAS must not arm the latch");
  api.setEditing(false);
});

test("an external open of SETTINGS or PAUSED ends REPOSITION without stacking dialogs", () => {
  const { api, observers, settings, pause, bodyAttrs } = bootCreate();
  api.setEditing(true);
  observers.get(settings)();   // our own hide settled: nothing visible, still editing
  assert.equal(api.editing(), true);
  pause.hidden = false;   // the pause button
  observers.get(pause)();
  assert.equal(api.editing(), false);
  assert.equal(bodyAttrs["data-dock-edit"], undefined);
  assert.equal(settings.hidden, true, "settings is not re-shown over the pause card");
});

test("Escape ends REPOSITION and does not reach Input's pause toggle", () => {
  const { api, docL, settings } = bootCreate();
  api.setEditing(true);
  let prevented = false, stopped = false;
  docL.keydown({ key: "a", preventDefault() { prevented = true; } });
  assert.equal(api.editing(), true);
  docL.keydown({ key: "Escape", preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(api.editing(), false);
  assert.ok(prevented && stopped);
  assert.equal(settings.hidden, false);
});

test("apply divides the translate by the dock's effective CSS zoom", () => {
  // `zoom` multiplies a translate, so a px offset must be pre-divided or the
  // dock lands at px × zoom (off-screen at BUTTON SIZE 300%).
  const bag = DL.normalize({});
  bag.buttons.L = { x: 0.2, y: 0.1 };
  const plain = dockEl(), zoomed = dockEl(), third = dockEl();
  zoomed.currentCSSZoom = 2;
  third.currentCSSZoom = 3;
  DL.apply("buttons", bag, { L: plain });
  DL.apply("buttons", bag, { L: zoomed });
  DL.apply("buttons", bag, { L: third });
  assert.equal(plain.style.transform, "translate(80.0px, -80.0px)");
  assert.equal(zoomed.style.transform, "translate(40.0px, -40.0px)", "zoom 2 renders the same visual shift from half the px");
  assert.equal(third.style.transform, "translate(26.7px, -26.7px)");
});

test("BUTTON SHAPE: unknown or missing values are AUTO, and AUTO clears the root attribute", () => {
  assert.equal(DL.SHAPES.map((s) => s[0]).join(), "auto,round,squircle,square,arch,shield,paddle-left,paddle-right,leaf");
  for (const v of [null, undefined, "", "oval", 3]) assert.equal(DL.shapeOf(v), "auto");
  for (const [v] of DL.SHAPES) assert.equal(DL.shapeOf(v), v);
  const attrs = {};
  const root = DL.__doc.documentElement;
  root.style = {};
  root.setAttribute = (k, v) => { attrs[k] = v; };
  root.removeAttribute = (k) => { delete attrs[k]; };
  assert.equal(DL.applyShape("square"), "square");
  assert.equal(attrs["data-btn-shape"], "square");
  assert.equal(DL.applyShape("oval"), "auto");
  assert.equal("data-btn-shape" in attrs, false);
});

test("BUTTON SIZE toolbar steps snap to the 10 % grid and stay in the slider's range", () => {
  assert.equal(DL.sizeStep(100, 1, 40, 300), 110);
  assert.equal(DL.sizeStep(100, -1, 40, 300), 90);
  assert.equal(DL.sizeStep(245, 1, 40, 300), 250);   // the owner's stored 245 % lands on the grid
  assert.equal(DL.sizeStep(245, -1, 40, 300), 240);
  assert.equal(DL.sizeStep(295, 1, 40, 300), 300);
  assert.equal(DL.sizeStep(300, 1, 40, 300), 300);
  assert.equal(DL.sizeStep(40, -1, 40, 300), 40);
  assert.equal(DL.sizeStep(NaN, 1, 40, 300), 110);
});

test("BUTTON SHAPE CSS: every non-AUTO shape sets a radius in the deferred overlays sheet", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/overlays.css"), "utf8"));
  for (const [v] of DL.SHAPES.slice(1)) {
    const hit = rules.filter((r) => r.selector.startsWith(`:root[data-btn-shape="${v}"]`));
    assert.equal(hit.length > 0 && hit.every((r) => r.decls.has("border-radius")), true, v);
  }
  const eager = cssRules(fs.readFileSync(path.join(ROOT, "css/touch-controls.css"), "utf8"));
  assert.equal(eager.some((r) => r.selector.includes("data-btn-shape")), false, "the eager sheet stays off the critical-path budget");
});

test("a REPOSITION drag reads the pad once (pointerdown), not per pointermove, and fits once per frame (#4482)", () => {
  const { ctx, api, docL, els } = bootCreate();
  let fits = 0, rafCb = null;
  ctx.GameHud = { invalidateFit() { fits++; } };
  ctx.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
  const target = { closest() { return null; } };
  els["dock-right"].contains = (t) => t === target;
  els["dock-left"].contains = () => false;
  const ev = (o) => Object.assign({ target, pointerId: 1, preventDefault() {} }, o);
  api.setEditing(true);
  docL.pointerdown(ev({ clientX: 300, clientY: 700 }));
  const g0 = ctx.gcsCalls, f0 = fits;
  for (let i = 1; i <= 10; i++) docL.pointermove(ev({ clientX: 300 - i, clientY: 700 }));
  assert.equal(ctx.gcsCalls, g0, "no getComputedStyle during pointermove");
  assert.equal(fits, f0, "no invalidateFit per pointermove");
  assert.equal(typeof rafCb, "function", "one fit is scheduled for the frame");
  rafCb();
  assert.equal(fits, f0 + 1);
  docL.pointerup(ev({}));
  assert.equal(fits, f0 + 2, "pointerup settles the fit");
});

test("setEditing(false) cancels a pending drag fit frame (hunt memory-leaks back)", () => {
  const { ctx, api, docL, els } = bootCreate();
  let fits = 0, rafCb = null, cancelled = [];
  ctx.GameHud = { invalidateFit() { fits++; } };
  ctx.requestAnimationFrame = (cb) => { rafCb = cb; return 7; };
  ctx.cancelAnimationFrame = (id) => { cancelled.push(id); rafCb = null; };
  const target = { closest() { return null; } };
  els["dock-right"].contains = (t) => t === target;
  els["dock-left"].contains = () => false;
  const ev = (o) => Object.assign({ target, pointerId: 1, preventDefault() {} }, o);
  api.setEditing(true);
  docL.pointerdown(ev({ clientX: 300, clientY: 700 }));
  docL.pointermove(ev({ clientX: 260, clientY: 700 }));
  assert.equal(typeof rafCb, "function", "a fit frame is queued mid-drag");
  api.setEditing(false);
  assert.deepEqual(cancelled, [7], "DONE/Escape cancels the pending fit");
  assert.equal(rafCb, null, "the cancelled frame is dropped, not flushed");
});

test("dock toolbar loads on first open, deduplicates a pending request and retries on failure", async () => {
  const { ctx, api, settings } = bootCreate({ lazyToolbar: true });
  const requests = [];
  ctx.ScriptLoader = { create: () => ({ load(paths) {
    assert.deepEqual(Array.from(paths), ["js/ui/arrange-number.js", "js/ui/dock-toolbar.js"]);
    return new Promise(resolve => requests.push(resolve));
  } }) };
  api.setEditing(true);
  api.setEditing(true);
  assert.equal(requests.length, 1);
  assert.equal(settings.hidden, false);
  requests[0](false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.editing(), false);
  api.setEditing(true);
  installToolbar(ctx);
  requests[1](true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.editing(), true);
  api.setEditing(false);
  api.setEditing(true);
  assert.equal(requests.length, 2);
});

test("leaving Settings while its toolbar loads does not open an editor over the next screen", async () => {
  const { ctx, api, settings, pause } = bootCreate({ lazyToolbar: true });
  let finish;
  ctx.ScriptLoader = { create: () => ({ load: () => new Promise(resolve => { finish = resolve; }) }) };
  api.setEditing(true);
  settings.hidden = true;
  pause.hidden = false;
  installToolbar(ctx);
  finish(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.editing(), false);
  assert.equal(pause.hidden, false);
});

test("switching Settings sections retires a pending editor even after returning to Controls", async () => {
  const { ctx, api, settings, els, leaveSettings } = bootCreate({ lazyToolbar: true });
  const door = els["pm-dock-reposition"] = ctx.document.createElement("button");
  const controls = els["pm-panel-controls"] = { hidden: false };
  let finish;
  ctx.ScriptLoader = { create: () => ({ load: () => new Promise(resolve => { finish = resolve; }) }) };
  api.setEditing(true);
  assert.equal(door.getAttribute("aria-busy"), "true");
  leaveSettings("controls");
  controls.hidden = true;
  assert.equal(door.getAttribute("aria-busy"), null);
  controls.hidden = false;
  installToolbar(ctx);
  finish(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.editing(), false);
  assert.equal(settings.hidden, false);
  api.setEditing(true);
  assert.equal(api.editing(), true, "a fresh request can open the loaded toolbar");
});

test("controller directions and Back belong to the editor while its throttle and steering stay neutral", () => {
  const { api, settings, pause, made } = bootCreate();
  api.setEditing(true);
  const bar = made[0], tools = bar.querySelector("[data-k=tools]"), done = bar.querySelector("[data-k=done]");
  const cancel = bar.querySelector("[data-k=cancel]");
  const { Input, sb, fire } = bootInput();
  const lookup = { "dock-edit-bar": bar, [cancel.id]: cancel, pmsettings: settings, pausemenu: pause };
  sb.document.getElementById = id => lookup[id] ?? null;
  sb.document.documentElement = { clientWidth: 400, clientHeight: 800, dataset: {} };
  sb.getComputedStyle = () => ({ visibility: "visible", zIndex: "0" });
  bar.querySelectorAll = () => [tools, done];
  bar.getBoundingClientRect = () => ({ left: 0, right: 180, top: 0, bottom: 44, width: 180, height: 44 });
  settings.getBoundingClientRect = () => ({ width: 400, height: 800 });
  const dispatch = event => {
    event.target = sb.document.activeElement;
    event.isTrusted = false;
    event.preventDefault = () => { event.defaultPrevented = true; };
    event.stopPropagation = () => {};
    sb.MenuNav.onKeyDown(event);
    sb.TopModal.onEscape(event);
    return !event.defaultPrevented;
  };
  for (const [index, button] of [tools, done].entries()) {
    button.getBoundingClientRect = () => ({ left: index * 100, right: index * 100 + 80, top: 0, bottom: 44, width: 80, height: 44 });
    button.closest = () => null;
    button.focus = () => { sb.document.activeElement = button; };
    button.scrollIntoView = () => {};
    button.dispatchEvent = dispatch;
  }
  loadDom(sb);   // MenuNav and Modal read Dom.FOCUSABLE (#7899)
  for (const file of ["js/ui/layers.js", "js/ui/menu-nav.js", "js/ui/modal.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sb, { filename: absSrc(file) });
  }
  tools.focus();
  assert.equal(sb.UiLayers.top(), bar);
  assert.equal(sb.UiLayers.anyOpen(), true);
  const editable = { tagName: "BUTTON", matches: selector => selector === "#hud-dock .touchbtn", closest: () => null };
  sb.document.activeElement = editable;
  sb.MenuNav.onKeyDown({ key: "ArrowUp", isTrusted: true, preventDefault: () => assert.fail("the dock button owns its keyboard nudge") });
  assert.equal(sb.document.activeElement, editable);
  tools.focus();

  const pad = fakePad(sb, fire);
  pad.press(15);   // D-pad Right
  Input.poll();
  assert.equal(sb.document.activeElement, done);
  assert.equal(Input.steer(1 / 60), 0);
  pad.press(7);    // the normal driving accelerator
  Input.poll();
  assert.equal(Input.throttleLevel(), 0);

  pad.release(7);
  pad.release(15);
  pad.press(1);    // Back, while the compact toolbar hides its Cancel button
  Input.poll();
  assert.equal(api.editing(), false);
  assert.equal(settings.hidden, false);
});

test("the home touch editor previews the race dock and restores the title when it closes", () => {
  for (const restore of [true, false]) {
    const calls = [];
    const { api, els, settings } = bootCreate({ previewControls: show => calls.push(show) });
    els.hud = { hidden: true }; els.overlay = { hidden: false };
    api.setEditing(true);
    assert.equal(els.hud.hidden, false);
    assert.equal(els.overlay.hidden, true);
    assert.deepEqual(calls, [true]);
    api.setEditing(false, restore);
    assert.equal(els.hud.hidden, true);
    assert.equal(els.overlay.hidden, false);
    assert.equal(settings.hidden, !restore);
    assert.deepEqual(calls, [true, false]);
  }
});

// #8396: the bridge's real press() (js/agent/apex-bridge.js) sends pointerdown + pointerup and then a click
// with detail 1 (#8384). In edit mode the click handler selects only on detail 0, so a bridge tap must select
// on the pointer pair, and the button underneath must never see the press or the click.
function bridgePress() {
  const src = fs.readFileSync(path.join(ROOT, "js/agent/apex-bridge.js"), "utf8");
  const m = /\n {2}function press\(el\) \{\n[\s\S]*?\n {2}\}\n/.exec(src);
  assert.ok(m, "press() is a top-level function of the bridge IIFE");
  // Browser defaults for a constructed event: no pointerId/clientX/detail in the init reads 0.
  const init = (type, o) => ({ type, pointerId: 0, clientX: 0, clientY: 0, detail: 0, ...o });
  const ctx = {
    PointerEvent: function (type, o) { Object.assign(this, init(type, o)); },
    MouseEvent: function (type, o) { Object.assign(this, init(type, o)); },
  };
  // Named and offset so V8 attributes the snippet to press()'s real lines in the bridge (coverage, breakpoints).
  const lineOffset = src.slice(0, m.index).split("\n").length - 1;
  return vm.runInNewContext(m[0] + "; press", ctx, { filename: absSrc("js/agent/apex-bridge.js"), lineOffset });
}

test("a bridge tap through press() selects a .touchbtn in dock edit mode, and the button never fires (#8396)", () => {
  const press = bridgePress();
  const { api, made, els, docL } = bootCreate();
  const seen = [];
  const btn = (id) => ({
    id, tagName: "BUTTON", className: "touchbtn", closest() { return this; }, setAttribute() {}, removeAttribute() {},
    // Document capture first (the edit-mode listeners), then the button's own handler unless capture stopped it.
    dispatchEvent(e) {
      let stopped = false;
      Object.assign(e, { target: this, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
      docL[e.type]?.(e);
      if (!stopped) seen.push(id + ":" + e.type);
      return true;
    },
    click() { this.dispatchEvent({ type: "click", detail: 0 }); },
  });
  for (const id of ["btn-throttle", "btn-boost"]) els[id] = btn(id);
  els["dock-right"].contains = (el) => el === els["btn-throttle"] || el === els["btn-boost"];
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const target = () => made[0].querySelector("[data-k=target]").value;
  press(els["btn-boost"]);
  assert.equal(target(), "btn-boost", "the pointer pair's release selects (onPointerUp → pick)");
  press(els["btn-throttle"]);
  assert.equal(target(), "btn-throttle");
  // pointerup passes through as it does for a human tap (onPointerUp only selects); the press and the click are stopped.
  assert.deepEqual(seen, ["btn-boost:pointerup", "btn-throttle:pointerup"], "edit mode swallows pointerdown and click: BOOST never toggles");
  seen.length = 0;
  // The click alone (detail 1) selects nothing: selection rides the pointer pair, as for a human tap.
  els["btn-boost"].dispatchEvent({ type: "click", detail: 1 });
  assert.equal(target(), "btn-throttle", "a detail-1 click is the pointer tap's echo, not a second selection");
  api.setEditing(false);
  press(els["btn-boost"]);
  assert.deepEqual(seen, ["btn-boost:pointerdown", "btn-boost:pointerup", "btn-boost:click"], "outside edit mode the button sees one press");
});

// #11305 H5: a rotation fires resize, orientationchange, screen.orientation and
// visualViewport in one frame; each paint measures the pad, writes and refits.
test("five viewport events in one frame paint once (rAF latch); a live drag still cancels at once", () => {
  const { ctx, winL } = bootCreate();
  let fits = 0;
  const frames = [];
  ctx.GameHud = { invalidateFit() { fits++; } };
  ctx.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  ctx.window.innerWidth = 800; ctx.window.innerHeight = 400;
  for (let i = 0; i < 5; i++) (i % 2 ? winL.orientationchange : winL.resize)({});
  assert.equal(fits, 0, "no synchronous paint per event");
  assert.equal(frames.length, 1, "one frame is queued for the burst");
  frames.shift()();
  assert.equal(fits, 1, "the frame paints once");
  winL.resize({});
  assert.equal(frames.length, 1, "the latch re-arms after its frame");
});

// #15225: iOS can fire every viewport event with the old sizes and nothing once the new ones land.
test("a rotation whose sizes land after the last event moves the dock to the new screen's pixels on one settle timer", () => {
  const { ctx, winL, els } = bootCreate();
  const frames = [], timers = new Map();
  let id = 0, fits = 0;
  ctx.GameHud = { invalidateFit() { fits++; } };
  ctx.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  ctx.setTimeout = (cb) => { timers.set(++id, cb); return id; };
  ctx.clearTimeout = (t) => { timers.delete(t); };
  const at = () => els["dock-left"].style.transform;
  const portrait = at();
  winL.resize({}); winL.orientationchange({}); winL.resize({});
  assert.equal(timers.size, 1, "each event replaces the timer");
  frames.shift()();
  assert.equal(at(), portrait, "the frame still saw the old sizes");
  assert.equal(fits, 1);
  ctx.window.innerWidth = 852; ctx.window.innerHeight = 393;
  const [settle] = timers.values(); timers.clear(); settle();
  assert.equal(fits, 2, "one more paint");
  assert.equal(frames.length, 0);
  const landscape = at();
  assert.notEqual(landscape, portrait, "repainted from the new size");
  winL.resize({}); frames.shift()();
  assert.equal(at(), landscape, "the same pixels a resize at the new size paints");
});

test("the viewport settle timer never paints under a live drag (#15225)", () => {
  const { ctx, api, winL, docL, els } = bootCreate();
  let fits = 0, settle = null;
  ctx.GameHud = { invalidateFit() { fits++; } };
  ctx.requestAnimationFrame = () => 1;
  ctx.setTimeout = (cb) => { settle = cb; return 1; };
  const target = { closest() { return null; } };
  els["dock-right"].contains = (t) => t === target;
  els["dock-left"].contains = () => false;
  const ev = (o) => Object.assign({ target, pointerId: 1, preventDefault() {} }, o);
  api.setEditing(true);
  winL.resize({});
  const due = settle;
  docL.pointerdown(ev({ clientX: 300, clientY: 700 }));
  const before = fits;
  due();
  assert.equal(fits, before, "the drag keeps its geometry");
  docL.pointerup(ev({}));
  const released = fits;
  due();
  assert.equal(fits, released + 1, "the same paint runs once no drag is live");
});

// ── #14003 member 2: a MOVED photo stick keeps a safe-box size cap, and the safe-area clamp measures the disc
// it paints (the sized .pc-stick), not only its wrapper region (js/ui/screen-placement.js).
const spCtx = { window: {} };
vm.createContext(spCtx);
vm.runInContext(fs.readFileSync(absSrc("js/ui/screen-placement.js"), "utf8"), spCtx, { filename: absSrc("js/ui/screen-placement.js") });
const SP = spCtx.window.ScreenPlacement;
const spPlain = (o) => JSON.parse(JSON.stringify(o));
const spRect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// Bryce's landscape phone (852x393) with a 59 px notch inset each side and a 21 px home bar.
const SP_BOX = { left: 59, top: 0, right: 852 - 59, bottom: 393 - 21 };

test("a moved stick whose painted disc overruns the wrapper is clamped by the disc, ending inside the safe box", () => {
  const wrap = spRect(80, 230, 120, 120);            // the region node: inside the box
  const disc = spRect(32, 214, 195, 195);           // the sized .pc-stick: 27 px into the inset, 16 px below the screen
  const wrapOnly = SP.safeShift(wrap, SP_BOX);
  assert.deepEqual(spPlain(wrapOnly), { dx: 0, dy: 0 }, "the old wrapper-only measure saw nothing to fix");
  const painted = SP.unionRect([wrap, disc]);
  const { dx, dy } = SP.safeShift(painted, SP_BOX);
  const end = { left: disc.left + dx, right: disc.right + dx, top: disc.top + dy, bottom: disc.bottom + dy };
  assert.ok(end.left >= SP_BOX.left && end.right <= SP_BOX.right, "x inside: " + JSON.stringify(end));
  assert.ok(end.top >= SP_BOX.top && end.bottom <= SP_BOX.bottom, "y inside: " + JSON.stringify(end));
});

test("unionRect ignores an unpainted (0x0) child and keeps the wrapper alone", () => {
  const wrap = spRect(80, 230, 120, 120);
  assert.deepEqual(spPlain(SP.unionRect([wrap, spRect(0, 0, 0, 0)])), spPlain(wrap));
});

// Evaluate the emitted CSS length in px for one viewport, so the cap is checked as a number, not as text.
function spPx(css, { vw, vh, z = 1, insets = {}, label = 32 }) {
  const vars = { "--sal": insets.l || 0, "--sar": insets.r || 0, "--sat": insets.t || 0, "--sab": insets.b || 0,
    "--pc-control-z": z, "--pc-label-space": label };
  const js = css
    .replace(/var\((--[\w-]+),[^)]*\)/g, (_, n) => String(vars[n]))
    .replace(/(\d+(?:\.\d+)?)vmin/g, (_, n) => "(" + n * Math.min(vw, vh) / 100 + ")")
    .replace(/(\d+(?:\.\d+)?)vw/g, (_, n) => "(" + n * vw / 100 + ")")
    .replace(/(\d+(?:\.\d+)?)svh/g, (_, n) => "(" + n * vh / 100 + ")")
    .replace(/(\d+(?:\.\d+)?)px/g, "$1")
    .replace(/calc\(/g, "(").replace(/min\(/g, "Math.min(");
  return Function("return " + js)();
}

test("a moved stick's cap is the safe box: a 100vmin request on a phone fits inside the insets and the label", () => {
  const view = { vw: 852, vh: 393, insets: { l: 59, r: 59, b: 21 } };
  const cap = spPx(SP.stickCap("calc(100vmin / var(--pc-control-z,1))"), view);
  assert.ok(cap <= 393 - 21 - 32, "height cap leaves the label row: " + cap);
  assert.ok(cap <= 852 - 118, "width cap inside the side insets: " + cap);
  // A request that already fits is untouched.
  assert.ok(Math.abs(spPx(SP.stickCap("calc(20vmin / var(--pc-control-z,1))"), view) - 393 * 0.2) < 1e-6, "a fitting request is untouched");
  // On a desktop rect the same 100vmin request is still capped (B/Dt: #pc-move was 195 px off the left edge).
  assert.ok(spPx(SP.stickCap("calc(100vmin / var(--pc-control-z,1))"), { vw: 1280, vh: 720 }) <= 720 - 32);
});

// #13929 member 1: an enlarged minimap sat on BRAKE (archive#74 finding 2). The map is an obstacle.
test("a dock button under the minimap is pushed out of the map rect, moved or shipped layout (#13929)", () => {
  const D = loadDock(), doc = D.__doc, viewport = doc.documentElement;
  viewport.clientWidth = 852; viewport.clientHeight = 393;
  const map = { hidden: false, getBoundingClientRect: () => ({ left: 10, right: 210, top: 150, bottom: 350, width: 200, height: 200 }) };
  doc.getElementById = id => (id === "minimap" ? map : null);
  const overlaps = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  const mapBox = map.getBoundingClientRect();

  // A player-moved dock: BRAKE lands at x 150-240 under the map's right edge.
  const moved = dockWithButton("btn-brake", 150, 250, 90, 90);
  assert.ok(overlaps(moved.el.getBoundingClientRect(), mapBox), "precondition: BRAKE starts under the map");
  D.apply("buttons", D.normalize({ buttons: { L: { x: .001 } } }), { L: moved.dock });
  const r = moved.el.getBoundingClientRect();
  assert.equal(overlaps(r, mapBox), false, "the clamped BRAKE no longer intersects the map");
  assert.ok(Math.abs(r.left - mapBox.right) < .5, "the shortest exit: just past the map's right edge");

  // The shipped (identity) layout gets the same keep-out.
  const shipped = dockWithButton("btn-brake", 150, 250, 90, 90);
  D.apply("buttons", D.normalize({}), { L: shipped.dock });
  assert.equal(overlaps(shipped.el.getBoundingClientRect(), mapBox), false, "identity scheme: BRAKE clears the map too");
  D.apply("buttons", D.normalize({}), { L: shipped.dock });
  assert.equal(overlaps(shipped.el.getBoundingClientRect(), mapBox), false, "a repaint is idempotent");

  // A hidden map is no obstacle: the button keeps the player's place.
  map.hidden = true;
  const free = dockWithButton("btn-brake", 150, 250, 90, 90);
  D.apply("buttons", D.normalize({}), { L: free.dock });
  assert.equal(free.el.getBoundingClientRect().left, 150);
});

test("the map push never lands a control on a neighbour; with no legal exit it stays put (#13929)", () => {
  const D = loadDock(), doc = D.__doc, viewport = doc.documentElement;
  viewport.clientWidth = 852; viewport.clientHeight = 393;
  const box = { left: 10, right: 210, top: 150, bottom: 350, width: 200, height: 200 };
  doc.getElementById = id => (id === "minimap" ? { hidden: false, getBoundingClientRect: () => box } : null);
  const overlaps = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  // BRAKE under the map's right edge; THROTTLE sits exactly where the shortest (rightward) exit would land.
  const { dock, el: brake } = dockWithButton("btn-brake", 150, 250, 90, 90);
  const { el: gas } = dockWithButton("btn-throttle", 215, 250, 90, 90, dock);
  dock.querySelectorAll = () => [brake, gas];
  D.apply("buttons", D.normalize({}), { L: dock });
  const b = brake.getBoundingClientRect(), g = gas.getBoundingClientRect();
  assert.equal(overlaps(b, box), false, "BRAKE leaves the map");
  assert.equal(overlaps(b, g), false, "and does not land on THROTTLE");
});

// #14143 H13: placements read body[data-shape] (the one shape looks and pause layout swap on), not the raw
// (orientation: portrait) query, and re-apply when data-shape changes.
test("ScreenPlacement.orientation follows body[data-shape] over the orientation media query (#14143 H13)", () => {
  const observed = [], mediaCbs = [];
  let shapeAttr = null, reads = 0;
  const ctx = {
    window: { addEventListener() {}, requestAnimationFrame() { return 1; } },
    document: { body: { getAttribute: (n) => n === "data-shape" ? shapeAttr : null }, getElementById: () => null },
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe(node, opts) { observed.push([opts.attributeFilter, this.cb]); } },
    UiShape: { orientation: () => "portrait", orientationMedia: { addEventListener(_t, cb) { mediaCbs.push(cb); } } },
    GameStore: { store: { get: (k) => { if (k === "screenPlacement") reads++; return null; }, subscribe() {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(absSrc("js/ui/screen-placement.js"), "utf8"), ctx, { filename: absSrc("js/ui/screen-placement.js") });
  const sp = ctx.window.ScreenPlacement;
  assert.equal(sp.orientation(), "portrait", "no data-shape stamp yet: the media query is the fallback");
  shapeAttr = "wide";
  assert.equal(sp.orientation(), "landscape", "media says portrait, data-shape says wide: data-shape wins");
  shapeAttr = "tall";
  assert.equal(sp.orientation(), "portrait");
  assert.deepEqual(spPlain(observed.map(([f]) => f)), [["data-shape"]], "a data-shape change restores placements");
  assert.equal(mediaCbs.length, 1, "the media listener stays for pages that never stamp data-shape (controller.html)");
  const before = reads;
  observed[0][1]();
  mediaCbs[0]();
  assert.equal(reads, before + 2, "both routes run restoreAll");
});

// ---- TEAR-OFF button (#14937): on <body>, outside both docks ----
function tearEl(left, top, width = 62, height = 44) {
  const attrs = new Map(), props = new Map();
  const style = { translate: "", setProperty: (k, v) => props.set(k, v), getPropertyValue: k => props.get(k) ?? "",
    removeProperty(k) { if (k === "translate") this.translate = ""; else props.delete(k); } };
  const at = () => (style.translate || "0px 0px").split(" ").map(parseFloat);
  const el = { id: "tear-off-btn", hidden: false, disabled: false, style, props,
    setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: k => attrs.get(k) ?? null, removeAttribute: k => attrs.delete(k),
    contains: n => n === el, closest: sel => (sel.includes("#tear-off-btn") ? el : null),
    getBoundingClientRect() {
      const [x, y] = at(), l = left + x, t = top + y;
      return { left: l, top: t, right: l + width, bottom: t + height, width, height };
    } };
  return el;
}
function phoneDock() {
  const D = loadDock(), doc = D.__doc;
  doc.documentElement.clientWidth = 852; doc.documentElement.clientHeight = 393;
  const nodes = {};
  doc.getElementById = id => nodes[id] || null;
  doc.querySelectorAll = () => [];
  return { D, nodes };
}

test("the TEAR button survives a save, and an older save without it loads unchanged (#14937)", () => {
  const store = memStore(), spot = { size: 130, width: 120, height: 90, shape: "leaf", x: .25, y: -.1 };
  DL.save(store, { buttons: { controls: { "tear-off-btn": spot } } });
  const back = DL.load(store);
  assert.deepEqual({ ...back.buttons.controls["tear-off-btn"] }, spot);
  assert.equal(back.tilt.controls, undefined, "each steering scheme keeps its own");
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/settings-live-export-2026-11-26.json"), "utf8")).settings.driving.dockLayout;
  assert.deepEqual(JSON.parse(JSON.stringify(DL.normalize(live))), live, "an old save gains no key and loses none");
  assert.equal(DL.isIdentity(back.buttons), false, "a moved TEAR is a layout worth saving");
  assert.equal(DL.isIdentity(back.buttons, true), true, "but it does not make the docks custom");
});

test("a TEAR button built after the layout was applied gets its saved place, size and shape (#14937)", () => {
  const { D, nodes } = phoneDock();
  D.apply("buttons", D.normalize({ buttons: { controls: { "tear-off-btn": { size: 150, shape: "round", x: .1, y: -.2 } } } }), {});
  const el = nodes["tear-off-btn"] = tearEl(205, 88);
  D.placeTear();
  const r = el.getBoundingClientRect();
  assert.ok(Math.abs(r.left - (205 + 85.2)) < .1 && Math.abs(r.top - (88 + 78.6)) < .1, JSON.stringify(r));
  assert.equal(el.props.get("--control-scale"), "1.5");
  assert.equal(el.getAttribute("data-control-shape"), "round");
  D.apply("buttons", D.normalize({}), {});
  assert.equal(el.style.translate, "", "RESET returns it to the CSS home");
  assert.equal(el.getAttribute("data-control-shape"), null);
});

test("an unplaced TEAR steps off the map; a placed one stays where the player put it (#14937)", () => {
  const { D, nodes } = phoneDock();
  const box = { left: 59, right: 240, top: 3, bottom: 180, width: 181, height: 177 };
  nodes.minimap = { hidden: false, getBoundingClientRect: () => box };
  const el = nodes["tear-off-btn"] = tearEl(205, 88);
  D.apply("buttons", D.normalize({}), {});
  assert.equal(el.getBoundingClientRect().left, 246, "the shortest way out, with a 6 px gap");
  D.apply("buttons", D.normalize({}), {});
  assert.equal(el.getBoundingClientRect().left, 246, "a repaint is idempotent");
  D.apply("buttons", D.normalize({ buttons: { controls: { "tear-off-btn": { x: .001 } } } }), {});
  assert.ok(el.getBoundingClientRect().left < 207);
});

test("the touch editor drags, undoes and samples TEAR, and hides it again on leaving (#14937)", () => {
  const el = tearEl(100, 200);
  el.hidden = true;
  const { api, docL, made, store, els } = bootCreate({ els: { "tear-off-btn": el } });
  for (const id of ["dock-left", "dock-right"]) els[id].contains = () => false;
  api.setEditing(true);
  assert.equal(el.hidden, false, "shown outside the helmet view while editing");
  let reached = true;
  const ev = (x, y) => ({ target: el, pointerId: 1, clientX: x, clientY: y, preventDefault() {}, stopImmediatePropagation() { reached = false; } });
  for (const [type, x, y] of [["pointerdown", 110, 210], ["pointermove", 150, 210], ["pointerup", 150, 170]]) docL[type](ev(x, y));
  assert.equal(reached, false, "the press never reaches the button's own handler");
  const at = () => api.bag().buttons.controls?.["tear-off-btn"];
  assert.ok(Math.abs(at().x - .1) < 1e-9 && Math.abs(at().y - .05) < 1e-9, JSON.stringify(at()));
  assert.equal(api.bag().buttons.L.y, .35, "the docks do not move with it");
  const field = k => made[0].querySelector("[data-k=" + k + "]");
  assert.equal(field("target").value, "tear-off-btn", "the drag selected it");
  assert.equal(made[0].getAttribute("data-low"), null, "collapsed tools stay at the top");
  field("undo").onclick();
  assert.equal(at(), undefined, "UNDO");
  field("tools").onclick();
  assert.equal(made[0].getAttribute("data-low"), "", "open tools move off a TEAR in the top half");
  field("bigger").onclick();
  assert.equal(at().size, 110);
  api.setEditing(false);
  assert.equal(el.hidden, true, "hidden again on leaving");
  assert.equal(store.get("dockLayout").buttons.controls["tear-off-btn"].size, 110, "and Apply saved it");
});

test("dragging a dock button reads no layout for an unplaced TEAR, which steps aside on release (#14937)", () => {
  const { D, nodes } = phoneDock(), moved = dockWithButton("btn-brake", 400, 88, 62, 44);
  let reads = 0;
  D.__doc.querySelectorAll = sel => (reads++, sel === ".dock-grp .touchbtn" ? [moved.el] : []);
  const el = nodes["tear-off-btn"] = tearEl(205, 88), bag = D.normalize({}), pad = { w: 852, h: 393, vw: 852, vh: 393,
    T: { controls: { "tear-off-btn": { el, z: 1, range: {}, home: el.getBoundingClientRect() } } } };
  D.apply("buttons", bag, {}, { pad, fit: false });
  assert.equal(reads, 0);
  moved.el.getBoundingClientRect = () => ({ left: 200, right: 262, top: 88, bottom: 132, width: 62, height: 44 });
  D.placeTear();
  const r = el.getBoundingClientRect();
  assert.ok(r.left >= 268 || r.right <= 194 || r.top >= 138 || r.bottom <= 82, JSON.stringify(r));
});

test("an unplaced TEAR keeps off the input trace and the radio card, and does not jump back when the card goes (#16040)", () => {
  const { D, nodes } = phoneDock();
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const apart = (r, b) => r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top;
  const trace = rect(245, 112, 106, 37), card = rect(180, 150, 160, 40);
  nodes["hud-inputs"] = { hidden: false, getBoundingClientRect: () => trace };
  nodes.announce = { hidden: true, getBoundingClientRect: () => card };
  const el = nodes["tear-off-btn"] = tearEl(205, 88);
  D.placeTear();
  assert.ok(apart(el.getBoundingClientRect(), trace), "off the trace");
  nodes.announce.hidden = false;
  D.placeTear();
  const moved = el.getBoundingClientRect();
  assert.ok(apart(moved, trace) && apart(moved, card), JSON.stringify(moved));
  nodes.announce.hidden = true;
  D.placeTear();
  assert.deepEqual(el.getBoundingClientRect(), moved, "the card's place stays reserved");
  // Readouts everywhere: it still clears the map and the pedals, so it stays at home here.
  nodes["hud-inputs"].getBoundingClientRect = () => rect(0, 0, 852, 393);
  D.placeTear();
  assert.equal(el.getBoundingClientRect().left, 205);
});

test("the lighting tuner hides TEAR with the other race buttons (#16040)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8"));
  assert.equal(rules.find(r => r.selector.endsWith("body.lt-open #tear-off-btn"))?.decls.get("display"), "none");
});

test("DONE warns when controls overlap and Separate unstacks them without rewriting an untouched layout (#16351)", () => {
  const { dock, el: brake } = dockWithButton("btn-brake", 220, 300, 80, 50);
  const { el: boost } = dockWithButton("btn-boost", 230, 310, 40, 40, dock);
  for (const el of [brake, boost]) el.setAttribute = el.removeAttribute = () => {};
  dock.querySelectorAll = () => [brake, boost];
  const { api, els, made, sets } = bootCreate({
    saved: {},
    els: { "btn-brake": brake, "btn-boost": boost, "dock-right": dock },
  });
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const bar = made[0], field = key => bar.querySelector("[data-k=" + key + "]");
  const status = bar.children.find(el => el.id === "dock-edit-status");
  const original = api.bag();
  const overlaps = () => {
    const a = brake.getBoundingClientRect(), b = boost.getBoundingClientRect();
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  };
  assert.equal(overlaps(), true, "precondition: BOOST sits on BRAKE");
  field("done").onclick();
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "Controls overlap.");
  assert.equal(field("separate").hidden, false);
  assert.deepEqual(api.bag(), original, "DONE itself does not move the saved layout");
  assert.equal(sets.length, 0);
  field("separate").onclick();
  assert.equal(overlaps(), false, "one tap separates the overlapping controls");
  field("done").onclick();
  assert.equal(sets.length, 1);
});

test("Separate clears a control stacked fully inside another (#16351)", () => {
  const { dock, el: brake } = dockWithButton("btn-brake", 220, 300, 80, 50);
  const { el: boost } = dockWithButton("btn-boost", 230, 305, 40, 40, dock);
  for (const el of [brake, boost]) el.setAttribute = el.removeAttribute = () => {};
  dock.querySelectorAll = () => [brake, boost];
  const { api, els, made } = bootCreate({
    saved: {},
    els: { "btn-brake": brake, "btn-boost": boost, "dock-right": dock },
  });
  els["dock-left"].contains = () => false;
  api.setEditing(true);
  const bar = made[0], field = key => bar.querySelector("[data-k=" + key + "]");
  const overlaps = () => {
    const a = brake.getBoundingClientRect(), b = boost.getBoundingClientRect();
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  };
  assert.equal(overlaps(), true, "precondition: BOOST sits fully inside BRAKE");
  field("done").onclick();
  field("separate").onclick();
  assert.equal(overlaps(), false, "one tap clears a contained overlap");
});

test("the open camera picker stacks above the touch docks (#16351)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/touch-controls.css"), "utf8"));
  const picker = rules.find(r => r.selector === "#campicker");
  assert.equal(picker?.decls.get("z-index"), "var(--z-popup)");
});
