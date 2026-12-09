// #9445: the photo / free camera must fly at the SPEED dial on a diagonal, not sqrt(2) x it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

function boot() {
  const dom = makeDom();
  const listeners = new Map();
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite,
    document: dom.document,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { const list = listeners.get(type); if (list) { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); } },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame: () => 0,
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    navigator: { getGamepads: () => [], maxTouchPoints: 5, userAgent: "node" },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    screen: { orientation: { type: "landscape-primary", angle: 0, addEventListener() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "" }, performance: { now: () => 0 }, innerWidth: 1000, innerHeight: 600,
    GameAudio: { uiSelect() {}, uiTick() {} }, PerfGov: { tier: () => 0, setAutoRes() {} },
  };
  Object.assign(sb, {
    GameStore: { store: { get(_k, d) { return d; }, set() { return true; }, rev: 0 } },
    Teams: { LIST: [] },
  });
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/camera/offsets.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js", "js/render/shared/driving-line.js", "js/camera/photo-cam.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const G = {
    $: (id) => dom.byId(id), gfx: {},
    applyResMode() {}, snapGameCam() {}, camEye: [0, 0, 0], camTgt: [0, 0, -1], camFov: 60,
  };
  for (const id of ["pc-move", "pc-look"]) {
    const nub = dom.document.createElement("div"); nub.className = "pc-nub";
    dom.byId(id).appendChild(nub);
  }
  const photomode = vm.runInContext("Photomode", ctx);
  const photoState = { mode: false, cam: { pos: [0, 0, 0], pitch: 0, yaw: 0, fov: 60 } };
  const api = photomode.create(G, { photoState });
  return { dom, G, photoState, api, ctx, photomode, key: (e) => {
    for (const listener of [...(listeners.get(e.type) || [])]) listener(e);
  } };
}

const press = (key, code) => key({ type: "keydown", code, preventDefault() {}, stopPropagation() {} });
const dist = (p) => Math.hypot(p[0], p[1], p[2]);

test("W+D for 1 s flies 34 m (the dial speed), not 48 (#9445)", () => {
  const { photoState, api, key } = boot();
  api.enterPhotoMode();
  press(key, "KeyW"); press(key, "KeyD");
  api.updatePhotoCam(1);
  assert.ok(Math.abs(dist(photoState.cam.pos) - 34) < 1e-8, `moved ${dist(photoState.cam.pos)} m`);
});

test("a straight key still flies the full dial speed (#9445)", () => {
  const { photoState, api, key } = boot();
  api.enterPhotoMode();
  press(key, "KeyW");
  api.updatePhotoCam(1);
  assert.ok(Math.abs(dist(photoState.cam.pos) - 34) < 1e-8);
});
