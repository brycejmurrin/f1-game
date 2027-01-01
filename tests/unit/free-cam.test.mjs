/* free-cam.test.mjs — the FREE CAMERA panel (js/camera/free-cam.js).
 *
 * Holds the pure half (log speed dial, wheel step, roll clamp, the COPY VIEW
 * line, the car and corner snap framings) and the lifecycle against a fake
 * photo mode in a VM with tests/helpers/mini-dom.mjs: opening flies from the
 * game camera, roll/lens decorate the dbgCam photo mode publishes, Q/E roll,
 * arrow keys over the panel are left to its focused control, and every exit
 * (DONE, photo mode leaving by another door) hands the game camera back level.
 *
 * Run: node --test tests/unit/free-cam.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { cssRules } from "../helpers/css-rules.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));   // VM-realm arrays fail deepStrictEqual on prototype
const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");
const camTuneVm = {
  GameStore: { store: { get(_k, d) { return d; }, set() { return true; }, rev: 0 } },
  Teams: { LIST: [] },
};
const FC_BOOT_CORE = ["js/core/log.js", "js/core/mat4.js", "js/camera/offsets.js"];

// A straight track along +Z: s metres out, lateral +right = +X. Four corners.
const FlybySeq = {
  FAR: 6000, FOG: 0.15, NEAR: 0.9,
  cornerS(track, n) { track._fbCorners = [{ f: 0.1 }, { f: 0.3 }, { f: 0.5 }, { f: 0.7 }]; return track._fbCorners[(n | 0) - 1 || 0].f * track.total; },
  cornerSide: (track, n) => (n % 2 ? 1 : -1),
  poseFromWorld: () => ({ pose: { at: "corner", n: 2, off: -12.5, x: 30 }, err: 0.01 }),
  shotFromView: (track, eye, target, fov) => ({ shot: { id: "freecam", eye: [{ at: "corner", n: 2 }], fov: [fov, fov] }, err: { eye: 0.01, look: 0.2 } }),
  // The planner stand-in: a corner pose sits at its apex, +x outside by cornerSide, off along +Z.
  solve(track, u, shots) {
    const at = (q) => { const s0 = track._fbCorners[q.n - 1].f * track.total, sd = this.cornerSide(track, q.n); return [(q.x || 0) * sd, 2 + (q.y || 0), s0 + (q.off || 0)]; };
    this.lastShot = shots[0]; this.resets = this.resets || 0; this.solves = (this.solves || 0) + 1;
    return { eye: at(shots[0].eye[0]), tgt: at(shots[0].look[0]) };
  },
  reset() { this.resets = (this.resets || 0) + 1; },
};
const Tracks = {
  sample(track, s, out) { out.p[0] = 0; out.p[1] = 2; out.p[2] = s; out.t[0] = 0; out.t[1] = 0; out.t[2] = 1; out.r[0] = 1; out.r[1] = 0; out.r[2] = 0; return out; },
};

function boot() {
  const dom = makeDom();
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite,
    document: dom.document, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, FlybySeq, Tracks,
    _wl: {}, addEventListener(t, fn) { sb._wl[t] = fn; }, removeEventListener(t) { delete sb._wl[t]; },
  };
  Object.assign(sb, camTuneVm);
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  for (const f of [...FC_BOOT_CORE, "js/core/clipboard.js", "js/camera/photo-looks.js", "js/camera/photo-kit.js", "js/camera/free-cam.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const FC = vm.runInContext("FreeCam", ctx);
  const G = {
    $: (id) => dom.byId(id),
    track: { total: 1000 }, player: { px: 5, pz: 100, head: 0, s: 100 },
    paused: true, soundOn: false, dbgCam: null,
  };
  const photoState = { mode: false, cam: { pos: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 } };
  let api = null;
  const photo = {
    photoState,
    enter() { photoState.mode = true; photoState.cam.pos = [1, 2, 3]; },           // initPhotoCam from the game camera
    exit() { photoState.mode = false; api.onPhotoExit(); G.dbgCam = null; },   // exitPhotoMode's order
    publish() {
      const e = photoState.cam.pos;
      G.dbgCam = { eye: e.slice(), target: [e[0], e[1], e[2] - 100], fov: photoState.cam.fov, far: 2500, fog: 1 };
      api.decorate(G.dbgCam, 0);
    },
    releaseKeys() {},
  };
  api = FC.create(G, photo);
  return { dom, G, photoState, FC, api, sb };
}

test("a temporary dock can close while preserving photo mode for its previous owner", () => {
  const { G, photoState, api } = boot();
  api.open(); api.cmd({ roll: 20, lens: "flyby" });
  api.close(false, true);
  assert.equal(api.isOpen(), false);
  assert.equal(photoState.mode, true, "the owner retains photo mode until it exits itself");
  assert.equal(api.state().roll, 0);
});

test("speed dial is logarithmic 5-200 m/s and round-trips; the wheel steps and clamps", () => {
  const { FC } = boot();
  assert.equal(FC.speedFromSlider(0), 5);
  assert.ok(Math.abs(FC.speedFromSlider(1000) - 200) < 1e-9);
  assert.ok(Math.abs(FC.speedFromSlider(500) - Math.sqrt(5 * 200)) < 1e-9, "the midpoint is the geometric mean");
  for (const s of [5, 12, 34, 90, 200]) assert.ok(Math.abs(FC.speedFromSlider(FC.sliderFromSpeed(s)) - s) / s < 0.005, `${s} m/s round-trips`);
  assert.equal(FC.sliderFromSpeed(1e6), 1000); assert.equal(FC.sliderFromSpeed(-3), 0);
  assert.ok(Math.abs(FC.wheelSpeed(34, -100) - 34 * 1.15) < 1e-9, "wheel up is faster");
  assert.ok(FC.wheelSpeed(34, 100) < 34, "wheel down is slower");
  assert.equal(FC.wheelSpeed(199, -1), 200); assert.equal(FC.wheelSpeed(5, 1), 5);
  assert.equal(FC.wheelSpeed(34, 0), 34);
});

test("roll clamps to ±45°, junk is level", () => {
  const { FC } = boot();
  assert.equal(FC.clampRoll(10), 10);
  assert.equal(FC.clampRoll(90), 45); assert.equal(FC.clampRoll(-400), -45);
  assert.equal(FC.clampRoll("abc"), 0); assert.equal(FC.clampRoll(undefined), 0);
});

test("COPY VIEW is an __apex.view() call rounded to centimetres", () => {
  const { FC } = boot();
  assert.equal(FC.viewSnippet([1.234, 2, -3.456], [10, 0.005, 7], 61.25),
    "__apex.view({eye:[1.23,2,-3.46],target:[10,0.01,7],fov:61.25})");
});

test("snap maths: behind the car along its heading; a corner from its outside, before the apex", () => {
  const { FC } = boot();
  const p = FC.carPose({ px: 5, pz: 100, head: 0 }, 2);    // heading 0 = +Z
  assert.deepEqual(plain(p.eye.map((v) => +v.toFixed(3))), [5, 5.2, 91]);
  assert.deepEqual(plain(p.target.map((v) => +v.toFixed(3))), [5, 3, 114]);
  const q = FC.carPose({ px: 0, pz: 0, head: Math.PI / 2 }, 0);   // +X
  assert.ok(q.eye[0] < 0 && Math.abs(q.eye[2]) < 1e-9 && q.target[0] > 0);
  const c1 = FC.cornerPose({ total: 1000 }, 1);             // apex at s=100, side +1
  assert.equal(c1.n, 1); assert.equal(c1.count, 4);
  assert.deepEqual(plain(c1.target), [0, 3, 100]);
  assert.ok(c1.eye[0] > 0 && c1.eye[2] < 100 && c1.eye[1] > 2, "outside (+x on a +1 corner), before the apex, above the road");
  const c2 = FC.cornerPose({ total: 1000 }, 2);
  assert.ok(c2.eye[0] < 0, "side −1 puts the eye on the other side");
  assert.equal(FC.cornerPose({ total: 1000 }, 5).n, 1, "n wraps past the last corner");
  assert.equal(FC.cornerPose({ total: 1000 }, 0).n, 4, "and before the first");
  const shot = FlybySeq.lastShot;
  assert.equal(shot.eye[0].at, "corner"); assert.equal(shot.look[0].at, "corner");
  assert.ok(FlybySeq.resets >= 4, "a borrowed solve resets the flyby's cut state every time");
  const a = FC.aim([0, 0, 0], [0, 0, -10]);
  assert.ok(Math.abs(a.yaw) < 1e-9 && Math.abs(a.pitch) < 1e-9, "photo mode's convention: yaw 0 looks down −Z");
});

test("speed, roll and FOV sliders speak the visible label, not the raw position (#16322)", () => {
  const { dom, api, FC } = boot();
  const read = (base) => {
    const val = dom.byId(base + "-val").textContent;
    return { label: val, aria: dom.byId(base).getAttribute("aria-valuetext") };
  };
  api.open();
  const speed = read("fc-speed"), roll = read("fc-roll"), fov = read("fc-fov");
  assert.ok(speed.label.endsWith(" m/s") && roll.label.endsWith("°") && fov.label.endsWith("°"));
  assert.ok(speed.aria === speed.label && roll.aria === roll.label && fov.aria === fov.label);
  const inp = dom.byId("fc-speed");
  inp.value = "1000";
  dom.dispatch(inp, { type: "input", target: inp });
  const after = read("fc-speed");
  assert.ok(after.aria === after.label && after.label === "200 m/s");
  inp.focus();
  dom.dispatch(inp, { type: "input", target: inp });
  assert.ok(read("fc-speed").aria === read("fc-speed").label);
});

test("open flies from the game camera; roll, lens and Q/E decorate dbgCam; DONE restores", () => {
  const { dom, G, photoState, api, sb } = boot();
  assert.equal(api.isOpen(), false);
  assert.equal(api.open(), true);
  assert.equal(api.isOpen(), true); assert.equal(photoState.mode, true);
  assert.equal(dom.byId("freecam").hidden, false);
  assert.equal(dom.byId("pmsettings").hidden, true, "the settings page stands down for the live view");
  assert.ok(dom.body.classList.contains("lt-open"));
  assert.deepEqual(plain(G.dbgCam.eye), [1, 2, 3], "starts where the game camera was");
  assert.equal(typeof sb._wl.wheel, "function", "wheel speed is live while open");
  assert.equal(G.dbgCam.roll, 0);

  const st = api.cmd({ roll: 20, lens: "flyby" });
  assert.equal(st.roll, 20); assert.equal(st.lens, "flyby");
  assert.ok(Math.abs(G.dbgCam.roll - 20 * Math.PI / 180) < 1e-12);
  assert.equal(G.dbgCam.cine, true); assert.equal(G.dbgCam.far, 6000); assert.equal(G.dbgCam.fog, 0.15);

  assert.equal(api.key("KeyE", true, null), 1, "E is the free camera's key");
  api.decorate(G.dbgCam, 1);                                 // one second of E: +40°, clamped at 45
  assert.equal(api.state().roll, 45);
  api.key("KeyE", false, null);
  assert.equal(api.key("KeyW", true, null), 0, "WASD stays photo mode's");
  assert.equal(api.key("ArrowLeft", true, dom.byId("fc-speed")), -1, "arrows over the panel belong to its control");
  assert.equal(api.key("ArrowLeft", true, null), 0, "arrows elsewhere look");

  const before = api.state().speed;
  sb._wl.wheel({ deltaY: -1, target: null });
  assert.ok(api.state().speed > before);

  dom.byId("fc-close").click();
  assert.equal(api.isOpen(), false); assert.equal(photoState.mode, false);
  assert.equal(G.dbgCam, null, "the game camera is handed back");
  assert.equal(dom.byId("freecam").hidden, true);
  assert.equal(dom.byId("pmsettings").hidden, false, "back to the settings page it was opened from");
  assert.equal(dom.body.classList.contains("lt-open"), false);
  assert.equal(sb._wl.wheel, undefined);
  assert.equal(api.state().roll, 0, "the next photo mode starts level");
  assert.equal(api.state().lens, "race");
});

test("holding Q repaints only the roll slider, never the whole panel, per frame (#11402 V3)", () => {
  const { dom, G, api } = boot();
  api.open();
  const count = (id) => {
    const el = dom.byId(id); let n = 0, v = el.textContent;
    Object.defineProperty(el, "textContent", { configurable: true, get: () => v, set: (x) => { n++; v = x; } });
    return () => n;
  };
  const fullPaints = count("fc-speed-val"), rollPaints = count("fc-roll-val");
  api.key("KeyQ", true, null);
  for (let i = 0; i < 10; i++) api.decorate(G.dbgCam, 1 / 60);
  api.key("KeyQ", false, null);
  assert.ok(fullPaints() <= 1, "at most one full paint while Q is held, got " + fullPaints());
  const roll = api.state().roll;
  assert.ok(roll < 0, "Q rolls left");
  assert.ok(rollPaints() >= 1 && rollPaints() <= 10, "the roll readout follows: " + rollPaints());
  assert.equal(dom.byId("fc-roll-val").textContent, Math.round(roll) + "°");
});

test("photo mode leaving by another door (resume / quit) closes the panel without reopening the menu", () => {
  const { dom, G, api } = boot();
  api.open();
  G.paused = false;
  dom.byId("pmsettings").hidden = true;
  api.onPhotoExit();
  assert.equal(api.isOpen(), false);
  assert.equal(dom.byId("pmsettings").hidden, true);
});

test("cornerPose plans each corner once per track and hands back a private copy", () => {
  const { FC } = boot();
  const trk = { total: 1000 };
  const a = FC.cornerPose(trk, 2);
  const solves = FlybySeq.solves, resets = FlybySeq.resets;
  const b = FC.cornerPose(trk, 2);
  assert.equal(FlybySeq.solves, solves, "the second press of a corner does not re-plan it");
  assert.equal(FlybySeq.resets, resets, "a memo hit leaves the flyby's cut state alone");
  assert.deepEqual(plain(b), plain(a));
  b.eye[0] = 999; b.target[0] = 999;
  assert.notEqual(FC.cornerPose(trk, 2).eye[0], 999, "a caller mutating a pose cannot poison the memo");
  FC.cornerPose(trk, 3);
  assert.equal(FlybySeq.solves, solves + 1, "another corner is a fresh plan");
  assert.equal(FC.cornerPose(trk, 6).n, 2, "a wrapped n hits the same entry as the corner it wraps to");
  assert.equal(FlybySeq.solves, solves + 1);
  FC.cornerPose({ total: 1000 }, 2);
  assert.equal(FlybySeq.solves, solves + 2, "a rebuilt track object is planned again");
});

test("__apex.freeCam: state, place, snap, copy and exit", () => {
  const { G, FC } = boot();
  assert.equal(FC.cmd().open, false, "no arg is state");
  const s = FC.cmd({ eye: [0, 10, 0], target: [0, 10, -50], fov: 45 });
  assert.equal(s.open, true); assert.deepEqual(plain(s.eye), [0, 10, 0]); assert.equal(s.fov, 45);
  assert.equal(FC.cmd({ fov: 500 }).fov, 110, "FOV clamps to photo mode's range");
  const car = FC.cmd({ snap: "car" });
  assert.deepEqual(plain(car.eye), [5, 5.2, 91]);
  const c = FC.cmd({ snap: "corner", n: 3 });
  assert.equal(c.corner, 3);
  assert.equal(FC.cmd({ snap: "corner" }).corner, 4, "no n steps to the next corner");
  assert.match(c.anchor, /^T2 -12\.5 m, \+30 m out$/);
  G.player = null;
  assert.equal(FC.cmd({ snap: "car" }), false, "no car, no snap");
  assert.equal(FC.cmd(false).open, false);
  assert.equal(G.dbgCam, null);
});

test("COPY VIEW / COPY FLYBY POSE write the textarea and report the round trip", () => {
  const { dom, api } = boot();
  api.cmd({ eye: [1, 2, 3], target: [1, 2, -97], fov: 50 });
  assert.equal(api.copyView(), "__apex.view({eye:[1,2,3],target:[1,2,-97],fov:50})");
  assert.equal(dom.byId("fc-out").hidden, false);
  const r = api.copyPose();
  assert.equal(r.shot.id, "freecam");
  assert.match(dom.byId("fc-out").value, /"at": "corner"/);
  assert.match(api.state().poseErr, /eye 0\.01 m, look 0\.2 m/);
});

test("wired into the real photo mode: speed dial drives the fly-cam, Q rolls, EXIT closes to the menu, resume closes", () => {
  const dom = makeDom();
  const wl = {};
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, Error, parseFloat, parseInt, isFinite,
    document: dom.document,
    addEventListener(t, fn) { (wl[t] = wl[t] || []).push(fn); },
    removeEventListener(t, fn) { if (wl[t]) wl[t] = wl[t].filter((f) => f !== fn); },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame: () => 0,
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    navigator: { getGamepads: () => [], maxTouchPoints: 5, userAgent: "node" },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    screen: { orientation: { type: "landscape-primary", angle: 0, addEventListener() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "" }, performance: { now: () => 0 }, innerWidth: 1000, innerHeight: 600,
    GameAudio: { uiSelect() {}, uiTick() {} }, PerfGov: { tier: () => 0, setAutoRes() {} }, FlybySeq, Tracks,
  };
  const watched = [];   // [element, callback] of every ResizeObserver the modules start
  sb.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe(el) { watched.push([el, this.cb]); } };
  Object.assign(sb, camTuneVm);
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  for (const f of [...FC_BOOT_CORE, "js/core/clipboard.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js", "js/render/shared/driving-line.js", "js/camera/photo-looks.js", "js/camera/photo-kit.js", "js/camera/free-cam.js", "js/camera/photo-cam.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const G = {
    $: (id) => dom.byId(id), gfx: {},
    applyResMode() {}, snapGameCam() {}, camEye: [0, 10, 0], camTgt: [0, 10, -1], camFov: 60,
    track: { total: 1000 }, paused: true, dbgCam: null,
  };
  const Photomode = vm.runInContext("Photomode", ctx);
  const photoState = Photomode.createState();
  photoState.cam = { pos: [0, 0, 0], pitch: 0, yaw: 0, fov: 60 };
  const pm = Photomode.create(G, { photoState });
  // #15849: the bar's own height reaches the upright column's reserve (css/hud.css --pc-bar-space).
  const bar = dom.byId("pc-bar"), barH = () => dom.byId("photo-controls").style.getPropertyValue("--pc-bar-h");
  const barFit = watched.find(([el]) => el === bar)?.[1];
  assert.ok(barFit, "photo mode watches #pc-bar's size");
  Object.defineProperty(bar, "offsetHeight", { value: 0, writable: true, configurable: true });
  barFit(); assert.equal(barH() || "", "", "a hidden bar measures 0 and keeps the CSS fallback");
  bar.offsetHeight = 186; barFit(); assert.equal(barH(), "186px");
  bar.offsetHeight = 0; barFit(); assert.equal(barH() || "", "", "hidden again (Photo Studio): no stale height");
  const fc = pm.freeCam;
  fc.open();
  assert.equal(fc.isOpen(), true); assert.equal(photoState.mode, true);
  assert.deepEqual(plain(G.dbgCam.eye), [0, 10, 0], "published at once, from the game camera");
  const key = (code, type) => (wl[type] || []).forEach((fn) => fn({ code, type, preventDefault() {}, stopPropagation() {} }));
  dom.byId("fc-speed").value = "1000"; dom.dispatch(dom.byId("fc-speed"), { type: "input" });
  key("KeyW", "keydown"); pm.updatePhotoCam(0.05); key("KeyW", "keyup");
  assert.ok(Math.abs(G.dbgCam.eye[2] - (-10)) < 1e-6, "200 m/s x 0.05 s straight down -Z");
  key("KeyQ", "keydown"); pm.updatePhotoCam(0.5); key("KeyQ", "keyup");
  assert.ok(G.dbgCam.roll < 0, "Q rolls left");
  dom.byId("pc-exit").click();
  assert.equal(fc.isOpen(), false); assert.equal(photoState.mode, false); assert.equal(G.dbgCam, null);
  assert.equal(dom.byId("pmsettings").hidden, false, "EXIT from the free camera returns to the settings page");
  fc.open();
  G.paused = false; dom.byId("pmsettings").hidden = true;
  pm.exitPhotoMode();                                        // setPaused(false) / quitToMenu
  assert.equal(fc.isOpen(), false); assert.equal(dom.byId("freecam").hidden, true);
  assert.equal(dom.byId("pmsettings").hidden, true, "resume does not bring the menu back");
});

test("the flyby editor's sub-mode: starts at the previewed frame on the flyby lens, runs its shot actions, DONE goes back to the editor", () => {
  const { dom, G, photoState, api, FC } = boot();
  let back = 0; const got = [];
  const ok = api.enterFrom({
    eye: [10, 20, 30], target: [10, 20, -70], fov: 42, lens: "flyby",
    back: () => { back++; },
    actions: [{ label: "SET SHOT START", run: (r) => { got.push(r.shot.id); return "Shot 1 starts here."; } }],
  });
  assert.equal(ok, true); assert.equal(api.isOpen(), true);
  assert.equal(api.state().lens, "flyby");
  assert.deepEqual(plain(G.dbgCam.eye), [10, 20, 30], "flies from the frame the editor was previewing");
  const shot = dom.byId("fc-shot");
  assert.equal(shot.hidden, false, "the opener's actions show");
  assert.equal(shot.children.length, 1);
  shot.children[0].click();
  assert.deepEqual(got, ["freecam"], "the action gets the view as a flyby pose");
  dom.byId("fc-close").click();
  assert.equal(api.isOpen(), false);
  assert.equal(back, 1, "DONE returns to the editor");
  assert.equal(dom.byId("pmsettings").hidden, true, "not to the settings page");
  assert.equal(shot.hidden, true, "a plain open shows no actions");
  assert.equal(typeof FC.enterFrom, "function");
  api.enterFrom({ back: () => { back++; } });
  photoState.mode && api.close(false);                          // resume / quit
  assert.equal(back, 1, "resume does not bounce back into the editor");
});

test("wheel over Studio scroll controls or browser zoom cannot change FreeCam speed", () => {
  const { dom, api, sb } = boot(); api.open();
  const panel = dom.byId("ps-panel"), child = dom.document.createElement("button"); panel.appendChild(child);
  const before = api.state().speed;
  for (const event of [{ target: child }, { ctrlKey: true }, { defaultPrevented: true }]) sb._wl.wheel({ deltaY: 120, ...event });
  assert.equal(api.state().speed, before);
  sb._wl.wheel({ deltaY: 120, target: dom.byId("game") }); assert.ok(api.state().speed < before);
});
test("suspended PhotoKit effects stay hidden across frame updates and restore their prior preferences", () => {
  const { dom, api } = boot(); api.open();
  dom.byId("fc-grid").click(); dom.byId("fc-dof-blur").value = "50";
  dom.dispatch(dom.byId("fc-dof-blur"), { type: "input", target: dom.byId("fc-dof-blur") });
  const grid = dom.byId("fc-comp-grid"), dof = dom.byId("fc-dof");
  assert.equal(grid.hidden, false); assert.equal(dof.hidden, false);
  api.setOverlaysVisible(false); api.decorate({}, 0.1);
  assert.equal(grid.hidden, true); assert.equal(dof.hidden, true);
  api.setOverlaysVisible(true); assert.equal(grid.hidden, false); assert.equal(dof.hidden, false);
  assert.equal(api.state().grid, "thirds"); assert.equal(api.state().dofBlur, 0.5);
});

// #6908: with Depth focus On and TLX's photo focus available, the sliders write dbgCam.dof, which game.js presents as
// po.photoDof (TLX's photo DoF pass), and the CSS overlay stands down. Depth focus Off (#6445) or a renderer without
// it (GLX / WGX): no dbgCam.dof, so no DoF pass, and the overlay stays as the labelled PREVIEW.
test("DoF sliders reach TLX through dbgCam.dof only with Depth focus On; otherwise the CSS PREVIEW", () => {
  const expr = gameSource().match(/po\.photoDof = ([^;]+);/)[1];
  const presented = (G) => vm.runInNewContext(expr, { dbgCam: G.dbgCam }, { filename: "vm-page:photo-dof" });
  const run = (depth, gfx) => {
    const b = boot();
    b.sb.localStorage = { getItem: (k) => (k === "apex26.photoDepthFocus" ? depth : null), setItem() {}, removeItem() {} };
    b.G.gfx = gfx;
    b.api.open();
    const blur = b.dom.byId("fc-dof-blur"), focus = b.dom.byId("fc-dof-focus");
    blur.value = "60"; b.dom.dispatch(blur, { type: "input", target: blur });
    focus.value = "25"; b.dom.dispatch(focus, { type: "input", target: focus });
    return b;
  };
  const tlx = { photoFocusAvailable: () => true };
  const on = run("1", tlx);
  assert.deepEqual({ ...on.G.dbgCam.dof }, { focus: 0.25, blur: 0.6 }, "the slider values ride the published camera");
  assert.deepEqual({ ...presented(on.G) }, { focus: 0.25, blur: 0.6 }, "and the frame's present opts");
  assert.equal(on.dom.byId("fc-dof").hidden, true, "the CSS overlay stands down: no doubled blur");
  assert.equal(on.dom.byId("fc-dof-blur-val").textContent, "60%");
  for (const [depth, gfx, why] of [["0", tlx, "Depth focus Off"], [null, tlx, "Depth focus never set"], ["1", {}, "GLX / WGX (no photo focus)"]]) {
    const b = run(depth, gfx);
    assert.equal(b.G.dbgCam.dof, undefined, why + ": no dbgCam.dof");
    assert.equal(presented(b.G), null, why + ": no photoDof, so no DoF pass");
    assert.equal(b.dom.byId("fc-dof").hidden, false, why + ": the CSS overlay previews");
    assert.equal(b.dom.byId("fc-dof-blur-val").textContent, "60% PREVIEW", why + ": labelled PREVIEW");
  }
});

// The built track carries no id or name of its own (js/track/tracks.js): the circuit's id is on its def. The
// bookmark calls read G.track.id, so every circuit shared one list under the fallback key "track".
test("camera bookmarks are kept per circuit, keyed by the circuit's own id", () => {
  const { dom, api, G } = boot();
  const mem = {};
  G.store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); return true; } };
  G.track = { total: 1000, def: { id: "monza" } };
  api.open();
  const picker = dom.byId("fc-mark-picker");
  assert.equal(picker.children.length, 0, "a fresh circuit starts with no bookmarks");
  dom.byId("fc-mark-name").value = "Parabolica"; dom.byId("fc-mark-save").click();
  assert.deepEqual(Object.keys(Object.values(mem)[0]), ["monza"], "stored under the circuit's id");
  assert.equal(picker.children.length, 1);
  G.track = { total: 1000, def: { id: "spa" } };
  dom.byId("fc-mark-name").value = "Eau Rouge"; dom.byId("fc-mark-save").click();
  assert.equal(picker.children.length, 1, "Spa lists only its own bookmark");
  assert.equal(picker.children[0].textContent, "Eau Rouge");
  dom.byId("fc-mark-delete").click();
  assert.deepEqual(Object.values(mem)[0].monza.map((m) => m.name), ["Parabolica"], "deleting at Spa leaves Monza's");
  assert.equal(picker.disabled, true);
});

// ---- one corner snap through the REAL planner on a BUILT circuit (R1-12) ----
// Everything above plans against a stub FlybySeq, so the corner-snap framing
// (outside of the bend, a little before the apex, looking at it) was only ever
// checked against the stub's own arithmetic.
test("snap to a corner on built Monza: the real planner frames it from the outside, looking at the apex", () => {
  const { buildContext } = createRequire(import.meta.url)(path.join(ROOT, "tools/track/verify-track.cjs"));
  const Trk = buildContext(undefined, { quiet: true });
  const ctx = Trk._vmContext;
  loadDom(ctx);   // Dom.paintPressed (#9652): dom.js loads long before this module
  for (const f of ["js/ui/track-maps.js", "js/camera/flyby-clear.js", "js/camera/flyby-shots-data.js", "js/camera/flyby-marks.js", "js/camera/flyby-seq.js", "js/camera/photo-looks.js", "js/camera/photo-kit.js", "js/camera/free-cam.js"]) vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const FC = vm.runInContext("FreeCam", ctx), Fly = vm.runInContext("FlybySeq", ctx);
  const track = Trk.buildCenterline(Trk.LIST.find((d) => d.id === "monza"));

  const pose = FC.cornerPose(track, 3);
  assert.equal(pose.count, 11, "Monza's real corner count");
  assert.equal(FC.cornerPose(track, 14).n, 3, "n wraps into the circuit's own count");
  assert.ok([...pose.eye, ...pose.target].every(Number.isFinite));

  const apexS = Fly.cornerS(track, 3), sm = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  Trk.sample(track, apexS, sm);
  const rel = (v) => [v[0] - sm.p[0], v[1] - sm.p[1], v[2] - sm.p[2]];
  const lat = (v) => rel(v)[0] * sm.r[0] + rel(v)[2] * sm.r[2];
  assert.ok(Math.hypot(...rel(pose.target)) < 4, `looking at the apex, ${Math.hypot(...rel(pose.target)).toFixed(1)} m off it`);
  const side = Fly.cornerSide(track, 3);
  assert.ok(lat(pose.eye) * side > 10, `eye stands ${lat(pose.eye).toFixed(1)} m out on the OUTSIDE (side ${side})`);
  const dist = Math.hypot(pose.eye[0] - pose.target[0], pose.eye[1] - pose.target[1], pose.eye[2] - pose.target[2]);
  assert.ok(dist > 20 && dist < 60, `a corner-sized framing distance, got ${dist.toFixed(1)} m`);
  assert.ok(pose.eye[1] > pose.target[1] + 2, "from above the apex, not at kerb level");
});

// #6397: Photo Studio's HELMET / COCKPIT seats. FreeCam only marks dbgCam.onboard; render() solves
// the race rig's eye for that mode. Flying or looking leaves the seat from the driver's eye.
test("a POV seat marks dbgCam.onboard until fly or look input leaves it from the driver's eye", () => {
  const { G, photoState, FC, api } = boot();
  assert.deepEqual(plain(FC.POV_MODES), ["helmet", "cockpit"]);
  assert.deepEqual(["helmet", "cockpit", "hood", "chase", null, undefined].map(FC.povMode), ["helmet", "cockpit", null, null, null, null]);
  assert.equal(FC.cmd({ pov: "helmet", fov: 64 }).pov, "helmet");
  assert.equal(G.dbgCam.onboard, "helmet"); assert.equal(G.dbgCam.fov, 64, "the photo lens stays the free camera's");
  assert.equal(FC.cmd({ pov: "hood" }).pov, null, "only the two driver's-eye seats");
  FC.cmd({ pov: "cockpit" });
  G.camEye = [10, 3, 50]; G.camTgt = [10, 3, 80];                     // what render() drew from the seat
  photoState.cam.pitch += 0.005; api.decorate(G.dbgCam, 0);               // a depth-focus tap's jitter
  assert.equal(api.state().pov, "cockpit", "sub-threshold jitter keeps the seat");
  photoState.cam.pos[2] -= 1;                                              // W: one metre forward (−Z at yaw 0)
  const cam = { eye: photoState.cam.pos.slice(), target: [0, 0, 0], fov: 64 };
  api.decorate(cam, 0);
  assert.equal(api.state().pov, null); assert.equal(cam.onboard, undefined);
  assert.deepEqual(plain(cam.eye), [10, 3, 49], "continues from the driver's eye, plus that frame's move");
  assert.ok(Math.abs(photoState.cam.yaw - Math.PI) < 1e-9 || Math.abs(photoState.cam.yaw + Math.PI) < 1e-9, "faces down the seat's aim");
  FC.cmd({ pov: "helmet" });
  FC.cmd({ snap: "car" });
  assert.equal(api.state().pov, null, "any placement leaves the seat");
  FC.cmd({ pov: "helmet" }); FC.cmd(false);
  assert.equal(api.state().pov, null, "closing leaves it too");
});

test("povExit carries the input's delta over from the seat's eye and aim", () => {
  const { FC } = boot();
  const at = [0, 0, 0, 0, 0], pc = { pos: [1, 0.5, -2], yaw: 0.1, pitch: -0.05 };
  const out = FC.povExit(at, pc, [100, 2, 100], [100, 2, 70]);          // the seat looks −Z: yaw 0
  assert.deepEqual(plain(pc.pos), [101, 2.5, 98]);
  assert.ok(Math.abs(pc.yaw - 0.1) < 1e-12 && Math.abs(pc.pitch + 0.05) < 1e-12);
  assert.deepEqual(plain(out.eye), plain(pc.pos));
  assert.ok(out.target[2] < out.eye[2], "target is ahead of the eye");
});

test("an onboard seat under the flyby lens keeps the 0.3 m cockpit near plane; a free flyby keeps none (G328)", () => {
  const { G, FC } = boot();
  FC.cmd({ pov: "cockpit", lens: "flyby" });
  assert.equal(G.dbgCam.onboard, "cockpit");
  assert.equal(G.dbgCam.cine, true, "the flyby lens look stays");
  assert.equal(G.dbgCam.near, 0.3, "not FlybySeq.NEAR (0.9 m), which slices the wheel 0.46 m from the eye");
  FC.cmd({ pov: null });
  assert.equal(G.dbgCam.onboard, undefined);
  assert.equal(G.dbgCam.near, undefined, "a free flyby uses the cine near again");
});

test("place() ignores a non-finite pose: NaN never reaches the photo camera (G333)", () => {
  const { photoState, FC } = boot();
  FC.cmd({ eye: [1, 2, 3], target: [1, 2, 10] });
  const pos = photoState.cam.pos.slice(), yaw = photoState.cam.yaw, pitch = photoState.cam.pitch;
  for (const bad of [[NaN, 2, 3], [1, Infinity, 3], [1, 2, undefined]]) {
    FC.cmd({ eye: bad, target: [1, 2, 10] });
    FC.cmd({ eye: [1, 2, 3], target: bad });
  }
  assert.deepEqual([...photoState.cam.pos], pos);
  assert.ok(Number.isFinite(photoState.cam.yaw) && Number.isFinite(photoState.cam.pitch));
  assert.equal(photoState.cam.yaw, yaw); assert.equal(photoState.cam.pitch, pitch);
});

test("CamTune DISTANCE push-in stops short of the target instead of crossing it (G327)", () => {
  const { sb } = boot();
  const CT = vm.runInContext("CamTune", sb);   // boot()'s sandbox is the contextified object
  CT.set("chase", "dist", -12);
  const eye = [0, 3, 0], tgt = [0, 1, 11];   // a ~11 m chase follow along +Z
  CT.apply("chase", eye, tgt, 60);
  assert.ok(eye[2] < tgt[2], `the eye stays behind the target: eye z ${eye[2]}, target z ${tgt[2]}`);
  assert.ok(tgt[2] - eye[2] >= 0.5 - 1e-9, "DIST_GAP short of it");
  const far = [0, 3, 0], ftgt = [0, 1, 30];
  CT.apply("chase", far, ftgt, 60);
  assert.ok(Math.abs(far[2] - 12) < 1e-9, "a long follow still takes the full −12 m");
  const near = [0, 3, 0], ntgt = [0, 1, 0.3];   // already inside DIST_GAP: a push-in does nothing, never a pull-back
  CT.apply("chase", near, ntgt, 60);
  assert.equal(near[2], 0);
  CT.reset("chase");
});

test("__apex.freeCam cmd() sets the grid and DOF the UI sets; an unknown grid is ignored (#12398 U2)", () => {
  const { dom, FC } = boot();
  const s = FC.cmd({ grid: "thirds", dofFocus: 0.4, dofBlur: 0.2 });
  assert.equal(s.grid, "thirds"); assert.equal(s.dofFocus, 0.4); assert.equal(s.dofBlur, 0.2);
  assert.equal(dom.byId("fc-comp-grid").hidden, false, "the grid overlay shows, as the button's path does");
  assert.equal(FC.cmd({ grid: "spiral" }).grid, "thirds", "an unknown grid name is ignored");
  const c = FC.cmd({ dofFocus: 7, dofBlur: -1 });
  assert.equal(c.dofFocus, 1); assert.equal(c.dofBlur, 0, "DOF clamps to 0..1");
  FC.cmd({ dofBlur: 0.3 });
  const n = FC.cmd({ dofFocus: null, dofBlur: "" });
  assert.equal(n.dofFocus, 1); assert.equal(n.dofBlur, 0.3, "null and empty leave DOF unchanged");
});

// #16297 P3: CAMERA CONTROLS only moves keyboard focus to the WASD hint, so a touch-only phone hides it from sight.
// It stays focusable (an iPad with a keyboard and no trackpad, VoiceOver), and :focus, not :focus-visible, brings it
// back: a gamepad moves focus by script.
test("CAMERA CONTROLS is visually hidden on a touch-only device until it has focus", () => {
  const hits = cssRules(src("css/hud.css")).filter((r) => r.selector.startsWith("#pc-bar > #pc-focus-camera:not("));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].selector, "#pc-bar > #pc-focus-camera:not(:focus)");
  assert.deepEqual(hits[0].context.filter((c) => c.startsWith("@media")), ["@media (not (any-pointer: fine))"]);
  const d = Object.fromEntries(hits[0].decls);
  assert.deepEqual([d.position, d.width, d.height, d["min-width"], d["min-height"], d["clip-path"]],
    ["absolute", "1px", "1px", "0", "0", "inset(50%)"]);
  assert.ok(!("display" in d) && !("visibility" in d), "still in the tab order and the accessibility tree");
});
