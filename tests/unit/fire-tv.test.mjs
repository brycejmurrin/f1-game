// fire-tv.test.mjs — the Fire TV profile (#10261): detection, the remote's keys, remote Back, the remote driving
// default, and the proof that every other device keeps its defaults (iPhone 15 852x393 touch, MacBook 1728x1117).
//
// The remote's key codes are Amazon's (developer.amazon.com/docs/fire-tv/supporting-controllers-in-web-apps.html):
// D-pad 37-40, Select 13, Back 4, Play/Pause 179, Rewind 227, Fast Forward 228; Home / Menu / Voice never arrive.
// Chromium names Back GoBack (key) / BrowserBack (code). Everything here is the real js/input/bindings.js and
// js/input/input.js in a VM; nothing is a browser, so this is evidence for the mapping, not for the device.
//
// Run: node --test tests/unit/fire-tv.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { read } from "../helpers/root.mjs";

const UA = {
  fireTvStick4k: "Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7633; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.102 Mobile Safari/537.36",
  fireTvCube: "Mozilla/5.0 (Linux; Android 9; AFTR Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/130.4.1 like Chrome/130.0.6723.102 Safari/537.36",
  silkTv: "Mozilla/5.0 (Linux; Android 11; Build/RS8101) AppleWebKit/537.36 (KHTML, like Gecko) Silk/130.4.1 like Chrome/130.0 Safari/537.36",
  fireTablet: "Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/130.4.1 like Chrome/130.0 Safari/537.36",
  iphone15: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  macbook: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  pixel: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};
const plain = (v) => JSON.parse(JSON.stringify(v));

// bindings.js alone, under a given navigator / location / storage. Returns InputBindings and the page's state.
function bindingsFor({ ua = "", search = "", stored = {} } = {}) {
  const attrs = {};
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, String, RegExp, Promise, URLSearchParams,
    navigator: { userAgent: ua }, location: { search },
    localStorage: { getItem: (k) => (k in stored ? stored[k] : null), setItem: (k, v) => { stored[k] = String(v); }, removeItem: (k) => { delete stored[k]; } },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(read("js/input/controller-profiles.js"), ctx, { filename: absSrc("js/input/controller-profiles.js") });
  vm.runInContext(read("js/input/bindings.js"), ctx, { filename: absSrc("js/input/bindings.js") });
  return { IB: vm.runInContext("InputBindings", ctx), attrs, stored };
}
const make = (IB, tv) => IB.create({ onKeysChanged() {}, onPadBindingChanged() {}, activePad: () => null, tv });

test("TV detection: every Fire TV UA, Silk on a TV, ?tv=1 — and never a phone, a Mac or a Fire tablet", () => {
  const { detect } = bindingsFor().IB.tv;
  for (const ua of [UA.fireTvStick4k, UA.fireTvCube, UA.silkTv]) assert.equal(detect({ ua }).tv, true, ua);
  for (const ua of [UA.iphone15, UA.macbook, UA.pixel, UA.fireTablet, ""]) assert.equal(detect({ ua }).tv, false, ua);
  assert.deepEqual(plain(detect({ ua: UA.macbook, search: "?tv=1" })), { tv: true, source: "param", persist: null }, "off a TV the link is not saved");
  assert.deepEqual(plain(detect({ ua: UA.fireTvStick4k, search: "?tv=1" })), { tv: true, source: "param", persist: "1" });
  assert.deepEqual(plain(detect({ ua: UA.fireTvStick4k, search: "?tv=0" })), { tv: false, source: "param", persist: "0" }, "?tv=0 beats the UA");
  assert.equal(detect({ ua: UA.macbook, stored: "1" }).tv, false, "a stored ?tv=1 is ignored off a TV");
  assert.deepEqual(plain(detect({ ua: UA.fireTvStick4k, stored: "1" })), { tv: true, source: "stored", persist: null });
  assert.equal(detect({ ua: UA.fireTvStick4k, stored: "0" }).tv, false);
});

test("boot: a Fire TV marks <html data-tv>; an iPhone 15 and a MacBook boot exactly as before", () => {
  const tv = bindingsFor({ ua: UA.fireTvStick4k });
  assert.equal(tv.IB.tv.on, true);
  assert.ok("data-tv" in tv.attrs);
  for (const ua of [UA.iphone15, UA.macbook]) {
    const { IB, attrs, stored } = bindingsFor({ ua });
    assert.equal(IB.tv.on, false, ua);
    assert.deepEqual(attrs, {}, "no data-tv");
    assert.deepEqual(stored, {}, "nothing written");
    assert.deepEqual(plain(IB.holdModeDefaults()), { throttle: "hold", lookBack: "hold" }, "GAS stays HOLD");
  }
});

test("?tv=1 off a TV lasts one visit: nothing saved, and an old saved 1 is ignored and removed (#16380)", () => {
  for (const ua of [UA.iphone15, UA.macbook]) {
    const stored = {};
    const link = bindingsFor({ ua, search: "?tv=1", stored });
    assert.equal(link.IB.tv.on, true, ua);
    assert.ok("data-tv" in link.attrs);
    assert.deepEqual(stored, {}, "nothing written");
    const next = bindingsFor({ ua, stored });
    assert.equal(next.IB.tv.on, false, "the next visit without the link is normal");
    assert.deepEqual(next.attrs, {});
    for (const search of ["", "?tv=1"]) {
      const old = bindingsFor({ ua, search, stored: { "apex26.tv": "1", "apex26.keep": "x" } });
      assert.equal(old.IB.tv.on, search === "?tv=1", "the old saved 1 does not decide");
      assert.deepEqual(old.stored, { "apex26.keep": "x" }, "the old saved 1 is removed, and only it");
    }
  }
});

test("?tv= on a Fire TV, and ?tv=0 anywhere, are saved as before", () => {
  for (const ua of [UA.fireTvStick4k, UA.fireTvCube, UA.silkTv]) {
    const stored = {};
    for (const [search, on, saved] of [["?tv=0", false, "0"], ["", false, "0"], ["?tv=1", true, "1"], ["", true, "1"]]) {
      assert.equal(bindingsFor({ ua, search, stored }).IB.tv.on, on, `${search} ${ua}`);
      assert.equal(stored["apex26.tv"], saved);
    }
  }
  const mac = bindingsFor({ ua: UA.macbook, search: "?tv=0", stored: { "apex26.tv": "1" } });
  assert.equal(mac.IB.tv.on, false);
  assert.equal(mac.stored["apex26.tv"], "0");
});

test("remote keys: Back as GoBack / BrowserBack / keyCode 4; media keys by key or keyCode; desktop codes untouched", () => {
  const { isBackKey, remoteCode } = bindingsFor().IB.tv;
  for (const e of [{ key: "GoBack", code: "" }, { key: "BrowserBack", code: "" }, { key: "Unidentified", code: "BrowserBack" }, { key: "", code: "", keyCode: 4 }]) {
    assert.equal(isBackKey(e), true, JSON.stringify(e));
    assert.equal(remoteCode(e), "BrowserBack");
  }
  for (const e of [{ key: "Escape", code: "Escape", keyCode: 27 }, { key: "Backspace", code: "Backspace", keyCode: 8 }]) assert.equal(isBackKey(e), false);
  assert.equal(remoteCode({ key: "MediaPlayPause", code: "" }), "MediaPlayPause");
  assert.equal(remoteCode({ key: "Unidentified", code: "", keyCode: 179 }), "MediaPlayPause");
  assert.equal(remoteCode({ key: "", code: "", keyCode: 227 }), "MediaRewind");
  assert.equal(remoteCode({ key: "", code: "", keyCode: 228 }), "MediaFastForward");
  // Android TV's DPAD_CENTER (#11167): keyCode 23, with no code or an Unidentified one, is Select.
  assert.equal(remoteCode({ key: "", code: "", keyCode: 23 }), "Enter");
  assert.equal(remoteCode({ key: "Unidentified", code: "Unidentified", keyCode: 23 }), "Enter");
  assert.equal(remoteCode({ key: "ContextMenu", code: "ContextMenu", keyCode: 93 }), "MediaPlayPause", "Menu, if delivered, is Play/Pause");
  assert.equal(remoteCode({ key: "ArrowLeft", code: "", keyCode: 37 }), "ArrowLeft");
  assert.equal(remoteCode({ key: "Enter", code: "", keyCode: 13 }), "Enter");
  assert.equal(remoteCode({ key: "r", code: "KeyR", keyCode: 82 }), "KeyR", "a keyboard press keeps its code");
});

test("remote Back answers: the top layer first, else pause a race, else nothing (the platform leaves from the title)", () => {
  const { remoteBack } = bindingsFor().IB.tv;
  const calls = [];
  const d = (layer, race) => ({ escapeFirst: () => false, escapeTop: () => (calls.push("door"), layer),
    inRace: () => race, pause: () => (calls.push("pause"), true) });
  assert.equal(remoteBack(d(true, true)), "layer");
  assert.deepEqual(calls.splice(0), ["door"], "a layer up mid-race closes the layer, no second pause");
  assert.equal(remoteBack(d(false, true)), "pause");
  assert.deepEqual(calls.splice(0), ["door", "pause"]);
  assert.equal(remoteBack(d(false, false)), null, "the bare title takes nothing");
  assert.deepEqual(calls.splice(0), ["door"]);
});

test("the remote's default binding set: D-pad drives, Play/Pause pauses, REW looks back, FF cycles the camera", () => {
  const { IB } = bindingsFor();
  const B = make(IB, true);
  const act = (code) => B.keyAction(code);
  assert.deepEqual([act("ArrowLeft"), act("ArrowRight"), act("ArrowUp"), act("ArrowDown")], ["left", "right", "throttle", "brake"]);
  assert.deepEqual([act("MediaPlayPause"), act("MediaRewind"), act("MediaFastForward")], ["pause", "lookBack", "camera"]);
  assert.equal(B.keysAreDefault(), true, "the remote keys ARE the TV defaults");
  assert.deepEqual(plain(IB.holdModeDefaults(true)), { throttle: "toggle", lookBack: "hold" }, "UP latches GAS on a TV");
  assert.equal(B.keyLabel("MediaPlayPause"), "PLAY/PAUSE");
  assert.equal(B.setKeyBinding("pause", 1, "BrowserBack").ok, false, "Back stays the platform's");
});

test("off a TV the key defaults are byte-for-byte what they were", () => {
  const B = make(bindingsFor({ ua: UA.macbook }).IB);
  assert.deepEqual(plain(B.getKeyMap()), {
    left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"], throttle: ["ArrowUp", "KeyW"], brake: ["ArrowDown", "KeyS"],
    boost: ["Space", null], overtake: ["KeyX", null], aero: ["KeyZ", null], shiftUp: ["KeyE", null], shiftDown: ["KeyQ", "ShiftLeft"],
    camera: ["KeyC", null], lookBack: ["KeyB", null], recover: ["KeyR", null], radio: ["KeyT", null], mirror: ["KeyM", null], tearOff: ["KeyV", null], pause: ["KeyP", null],
  });
  assert.equal(B.keyAction("MediaPlayPause"), null);
});

// ---- input.js: the real keydown path under a TV / iPhone UA ----------------------------------------------------
function bootInput(ua) {
  const listeners = {}, capture = {};
  const on = (t, f, c) => ((c ? capture : listeners)[t] ||= []).push(f);
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {}, click() {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const state = { layer: false, race: false, doors: 0, pauses: 0, pausebtn: 0 };
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date, String, RegExp, Promise, URLSearchParams,
    performance: { now: () => 1000 },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: on, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: { userAgent: ua }, location: { search: "" }, screen: {},
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: (q) => ({ matches: q === "(pointer: coarse)" && /iPhone/.test(ua), addEventListener() {} }),
    document: {
      addEventListener: on, removeEventListener() {},
      getElementById: (id) => (id === "pausebtn" ? { click: () => state.pausebtn++ } : el()),
      querySelector: el, querySelectorAll: () => [], hidden: false, activeElement: null,
      dispatchEvent: () => true, documentElement: { setAttribute() {} },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
    UiLayers: { anyOpen: () => state.layer, navOpen: () => state.layer, top: () => null, inRace: () => state.race },
    TopModal: { escapeFirst: () => false, escapeTop: () => (state.layer ? (state.doors++, state.layer = false, true) : false) },
  };
  sb.Event = class { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } };
  sb.KeyboardEvent = class extends sb.Event {};
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);
  vm.runInContext(read("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/controller-profiles.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  // TopModal / UiLayers are script globals in the page; the VM reads them off the sandbox the same way.
  const Input = vm.runInContext("Input", ctx);
  Input.init(el(), { onPause: () => state.pauses++ });
  const send = (type, init) => {
    const e = { type, key: "", code: "", keyCode: 0, repeat: false, prevented: false, stopped: false, target: { tagName: "BODY" },
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; },
      stopImmediatePropagation() { this.stopped = true; this.immediate = true; }, ...init };
    for (const f of capture[type] || []) f(e);
    if (!e.immediate && !e.stopped) for (const f of listeners[type] || []) f(e);
    return e;
  };
  return { Input, state, send };
}

test("TV remote Back: closes the top layer, pauses a race, and is left to the platform on the title", () => {
  const { state, send } = bootInput(UA.fireTvStick4k);
  for (const init of [{ key: "GoBack" }, { code: "BrowserBack" }, { keyCode: 4 }]) {
    state.layer = true; state.doors = 0;
    const e = send("keydown", init);
    assert.equal(state.doors, 1, JSON.stringify(init) + " presses the top layer's door");
    assert.equal(e.prevented, true, "the key is spent: the web view does not also go back");
    send("keyup", init);
  }
  state.race = true; state.layer = false;
  const p = send("keydown", { keyCode: 4 });
  assert.equal(state.pausebtn, 1, "mid-race with nothing open, Back pauses through the pause button");
  assert.equal(p.prevented, true);
  assert.equal(send("popstate", {}).immediate, true, "the same press's history back is swallowed: one press, one step");
  send("keyup", { keyCode: 4 });
  state.race = false;
  const t = send("keydown", { key: "GoBack" });
  assert.equal(t.prevented, false, "on the title nothing takes Back: the platform's back runs and leaves the app");
  assert.equal(t.immediate, true, "and deep-link.js's later keydown listener never re-arms its sentinel for it");
  assert.equal(send("popstate", {}).immediate, undefined, "and its popstate reaches deep-link.js");
});

test("TV remote driving: Play/Pause pauses with no e.code; UP latches GAS; DOWN brakes and lets GAS go", () => {
  const { Input, state, send } = bootInput(UA.fireTvStick4k);
  state.race = true;
  send("keydown", { key: "MediaPlayPause", keyCode: 179 });
  assert.equal(state.pauses, 1);
  assert.deepEqual(plain(Input.getHoldMode()), { throttle: "toggle", lookBack: "hold" });
  send("keydown", { key: "ArrowUp", code: "ArrowUp", keyCode: 38 }); send("keyup", { key: "ArrowUp", code: "ArrowUp", keyCode: 38 });
  assert.equal(Input.throttle(), true, "UP once: GAS stays on with the D-pad free to steer");
  send("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
  assert.equal(Input.braking(), true);
  send("keyup", { key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
  assert.equal(Input.throttle(), false, "DOWN released the GAS latch");
  assert.equal(Input.touchControlsNeeded(), false, "no touch HUD on a TV");
});

test("an iPhone 15 keeps every input default: no Back key hook, HOLD gas, the touch HUD", () => {
  const { Input, state, send } = bootInput(UA.iphone15);
  state.layer = true;
  const e = send("keydown", { keyCode: 4 });
  assert.equal(state.doors, 0, "no remote Back handler off a TV");
  assert.equal(e.prevented, false);
  assert.deepEqual(plain(Input.getHoldMode()), { throttle: "hold", lookBack: "hold" });
  assert.equal(Input.touchControlsNeeded(), true);
});

// ---- graphics default ------------------------------------------------------------------------------------------
function quality(ua, saved = {}) {
  const store = { get: (k, d) => (k in saved ? saved[k] : d), set(k, v) { saved[k] = v; return true; }, raw: () => null, rawSet() {} };
  const IB = bindingsFor({ ua }).IB;
  const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, setTimeout() {}, InputBindings: IB,
    navigator: { userAgent: ua } });
  vm.runInContext(read("js/perf/quality-preset.js") + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return ctx.GfxQuality;
}

test("graphics: a Fire TV empty store reads feature(adaptiveModels) false before init (#13503 m3)", () => {
  const Q = quality(UA.fireTvStick4k, {});
  assert.equal(Q.feature("adaptiveModels"), false, "pre-init cache uses the TV default, not high");
  Q.init();
  assert.equal(Q.feature("adaptiveModels"), false, "init keeps the TV tier off automatic extras");
});

test("graphics: a Fire TV starts on TV (#10770); the MacBook stays HIGH and the iPhone 15 stays LOW", () => {
  assert.equal(quality(UA.fireTvStick4k).defaultId(false), "tv", "a TV that is not a phone class");
  assert.equal(quality(UA.fireTvStick4k).defaultId(true, { weak: false }), "tv", "a TV the renderer calls mobile");
  assert.equal(quality(UA.macbook).defaultId(false), "high");
  assert.equal(quality(UA.iphone15).defaultId(true), "low");
  assert.equal(quality(UA.pixel).defaultId(true, { weak: false }), "medium", "a capable Android phone keeps MEDIUM");
});

const CAR_DEFAULT = { wheel: 50, flaps: 80, flame: 60, decal: 120, far: 250, shadow: 50, mirror: 6, ring: 40, flare: 240 };
const TV_OFF = ["msaa", "sunMap", "carMap", "envMap", "envProbe", "anisotropy", "rivalLod"];

test("GRAPHICS TV: a TV boots on it; readers see LOW plus the TV levers (MSAA, maps, rival reach, car cuts)", () => {
  const saved = {};
  const Q = quality(UA.fireTvStick4k, saved);
  Q.init();
  assert.equal(Q.tvTier(), true);
  assert.equal(Q.current(), "low", "every current() === \"low\" reader (pack 128 px, droplets, visor) applies");
  for (const n of TV_OFF) assert.equal(Q.option(n, true), false, n);
  const car = plain(Q.LodLadder.car);
  for (const k of Object.keys(CAR_DEFAULT)) assert.ok(car[k] < CAR_DEFAULT[k], `${k}: ${car[k]} < ${CAR_DEFAULT[k]}`);
  assert.equal(saved.gfxPreset, undefined, "the default is not written: a later default change still reaches the TV");
});

test("GRAPHICS TV: a TV that picks LOW gets exactly LOW; a saved preset wins", () => {
  const Q = quality(UA.fireTvStick4k, { gfxPreset: "low" });
  Q.init();
  assert.equal(Q.tvTier(), false);
  assert.equal(Q.current(), "low");
  assert.equal(Q.option("msaa", true), true);
  assert.deepEqual(plain(Q.LodLadder.car), CAR_DEFAULT);
  const saved = { gfxPreset: "low" }, Q2 = quality(UA.fireTvStick4k, saved);
  Q2.init(); Q2.set("tv", { noReload: true });
  assert.equal(saved.gfxPreset, "tv");
  assert.equal(Q2.tvTier(), true, "picking TV again turns its levers back on");
});

test("GRAPHICS TV off a TV: never offered, a stored or imported \"tv\" is LOW, and nothing else moves", () => {
  for (const ua of [UA.macbook, UA.iphone15, UA.pixel]) {
    const saved = { gfxPreset: "tv" }, Q = quality(ua, saved);
    Q.init();
    assert.equal(Q.tvTier(), false, ua);
    assert.equal(Q.current(), "low", ua);
    assert.equal(saved.gfxPreset, "low", "the cap is persisted");
    assert.equal(Q.set("tv", { noReload: true }), true);
    assert.equal(Q.current(), "low", "set(\"tv\") caps to LOW");
    for (const n of TV_OFF) assert.equal(Q.option(n, true), true, `${ua} ${n}`);
    assert.deepEqual(plain(Q.LodLadder.car), CAR_DEFAULT, ua);
  }
  const Q = quality(UA.macbook);
  Q.init();
  assert.equal(Q.current(), "high");
  assert.deepEqual(plain(Q.LodLadder.car), CAR_DEFAULT);
});

test("GRAPHICS TV render size: DPR 1 and an AUTO ceiling near 720x405 within the 0.5..1 clamp", () => {
  const { render } = bindingsFor().IB.tv;
  const px = (w, h) => { const r = render(w, h); return Math.round(w * r.ceil) * Math.round(h * r.ceil); };
  assert.deepEqual(plain(render(960, 540)), { dpr: 1, ceil: 0.75 });
  assert.equal(px(960, 540), 720 * 405, "a 960x540 web view draws 720x405");
  assert.deepEqual(plain(render(1920, 1080)), { dpr: 1, ceil: 0.5 });
  assert.equal(px(1920, 1080), 960 * 540, "a 1920x1080 web view draws 960x540 (the 0.5 floor)");
  assert.equal(render(640, 360).ceil, 1, "a small view is never upscaled past 1");
});

test("ten-foot UI SIZE: 100 % at the 960x540 web view, 200 % at a 1920x1080 one", () => {
  const { uiScale } = bindingsFor().IB.tv;
  assert.deepEqual([540, 720, 1080, 2160].map(uiScale), [100, 125, 200, 200]);
});
