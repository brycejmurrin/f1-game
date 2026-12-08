/* phone-pad-codec.test.mjs — the PHONE AS CONTROLLER wire vocabulary is ONE list,
 * and the steering tunables Input reads have ONE home (#7608, #7400 items 1, 2, 4).
 *
 *   1. Every edge in PhonePadCodec.EVENTS survives encodeEvent → decodeEvent, and
 *      EVENTS is exactly the set of names input.js REMOTE_EDGES acts on (Bryce's
 *      decision D1: `mirror` joins the wire list).
 *   2. The wire's bit sets and the ack frame live in the codec: HELD, DASH,
 *      encodeAck / ackOf; PhonePadPage re-exports the same objects.
 *   3. Input reads LINEARITY and SPEED STEER live from the source steer-tuning
 *      wires (setSteerTuneSource): a write to the source alone reaches the
 *      digital ramp, and the ramp is bit-identical to the old push path.
 *
 * Run: node --test tests/unit/phone-pad-codec.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

function loadPhone() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, isFinite, URL, Uint8Array });
  for (const f of ["js/input/phone-pad-codec.js", "js/input/phone-pad-layout.js", "js/input/phone-pad-page.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return { Codec: vm.runInContext("PhonePadCodec", ctx), Page: vm.runInContext("PhonePadPage", ctx), Layout: vm.runInContext("PhonePadLayout", ctx) };
}

// The real js/input/input.js in a VM with a hand-stepped clock (digital-steer.test.mjs's harness).
function bootInput() {
  const listeners = {};
  const clock = { t: 0 };
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    performance: { now: () => clock.t }, DeviceOrientationEvent: function DeviceOrientationEvent() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: {}, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const src = (f) => read(f).replace(/^const\b/gm, "var");
  vm.runInContext(src("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  for (const f of ["js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js",
    "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/input.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(Object.assign(el(), { addEventListener() {} }));
  const key = (k, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: k, code: k, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  return { Input, key, clock };
}

test("every phone edge round-trips the codec, mirror included (D1)", () => {
  const { Codec } = loadPhone();
  assert.equal(Codec.EVENTS.filter((k) => k === "mirror").length, 1, "the phone's wire list has no `mirror`: the game's REMOTE_EDGES edge is dropped at decode");
  for (const k of Codec.EVENTS)
    assert.deepEqual({ ...Codec.decodeEvent(Codec.encodeEvent(k)) }, { t: "ev", k }, `edge ${k} did not survive the wire`);
  assert.equal(Codec.decodeEvent(Codec.encodeEvent("selfDestruct")), null, "an unknown edge is refused");
  assert.equal(new Set(Codec.EVENTS).size, Codec.EVENTS.length, "EVENTS has a duplicate");
});

test("the wire list and input.js REMOTE_EDGES are one set", () => {
  const { Codec } = loadPhone();
  const { Input } = bootInput();
  assert.ok(Array.isArray(Input.REMOTE_EDGE_NAMES), "Input exports the names REMOTE_EDGES acts on");
  assert.deepEqual([...Input.REMOTE_EDGE_NAMES].sort(), [...Codec.EVENTS].sort());
});

test("a phone mirror edge decoded off the wire flips the game's mirror latch", () => {
  const { Codec } = loadPhone();
  const { Input } = bootInput();
  Input.remoteSample({ source: "phone", seq: 1, roll: 0, thr: 0, brk: 0, held: 0 });
  const ev = Codec.decodeEvent(Codec.encodeEvent("mirror"));
  assert.ok(ev, "decode");
  assert.equal(Input.remoteEvent(ev.k), true, "Input.remoteEvent knows the edge");
  assert.equal(Input.consumeMirror(), true, "the edge reached the mirror latch");
  assert.equal(Input.consumeMirror(), false, "an edge, not a hold");
});

test("CAM hold is one number: the codec, input.js and mode-switch.js", () => {
  const { Codec } = loadPhone();
  const literal = (file, re) => {
    const m = re.exec(read(file));
    assert.ok(m, `${file} has the hold literal`);
    return Number(m[1]);
  };
  assert.equal(Codec.CAM_MENU_HOLD_MS, 340);
  assert.equal(literal("js/input/phone-pad-codec.js", /const CAM_MENU_HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  // input.js is eager and the codec is lazy, so the literal stays and is pinned (REMOTE_HELD / HELD).
  assert.equal(literal("js/input/input.js", /const CAM_MENU_HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  // controller.html does not load mode-switch.js, so that literal stays too.
  assert.equal(literal("js/camera/mode-switch.js", /const HOLD_MS = (\d+);/), Codec.CAM_MENU_HOLD_MS);
  const { Page } = loadPhone();
  assert.equal(Page.CAM_MENU_HOLD_MS, Codec.CAM_MENU_HOLD_MS);
});

test("HELD, DASH and the ack frame live in the codec; the page re-exports them", () => {
  const { Codec, Page } = loadPhone();
  const { Input } = bootInput();
  assert.ok(Codec.HELD && Codec.DASH, "PhonePadCodec owns HELD and DASH");
  assert.equal(Page.HELD, Codec.HELD, "PhonePadPage.HELD is the codec's object");
  assert.equal(Page.DASH, Codec.DASH, "PhonePadPage.DASH is the codec's object");
  assert.deepEqual({ ...Input.REMOTE_HELD }, { ...Codec.HELD }, "input.js REMOTE_HELD (eager) equals the codec's HELD (lazy)");
  const bits = Object.values(Codec.DASH);
  assert.equal(new Set(bits).size, bits.length, "no two DASH flags share a bit");
  for (const b of bits) assert.ok(b > 0 && (b & (b - 1)) === 0, `DASH bit ${b} is one bit`);
  // A sample carrying the look-back hold round-trips.
  const s = Codec.decodeSample(Codec.encodeSample({ seq: 9, roll: 3, thr: 0.5, brk: 0, held: Codec.HELD.lookBack }));
  assert.equal(s.held & Codec.HELD.lookBack, Codec.HELD.lookBack);
  // The ack frame: the exact bytes older peers parse, and the parse half.
  assert.equal(Codec.encodeAck(41), JSON.stringify(["A", 41]));
  assert.equal(Codec.ackOf(JSON.parse(Codec.encodeAck(41))), 41);
  for (const bad of [null, ["A"], ["A", 1.5], ["A", "7"], ["H", 1], { 0: "A", 1: 2 }])
    assert.equal(Codec.ackOf(bad), null, `${JSON.stringify(bad)} is not an ack`);
});

// Hold the right arrow for 300 ms in 1/60 s steps at `speed` m/s, adaptive on.
function ramp({ Input, key, clock }, speed) {
  Input.reset(); Input.setAdaptiveButtons(1); Input.setSpeedStd(speed);
  clock.t = 0; key("ArrowRight", true);
  const out = [];
  for (let i = 0; i < 18; i++) { clock.t += 1000 / 60; out.push(Input.steer()); }
  key("ArrowRight", false);
  return out;
}

test("LINEARITY and SPEED STEER have one home: Input reads the wired source live", () => {
  const pushed = bootInput();
  pushed.Input.setSteerExpo(1.4); pushed.Input.setSteerSpeedRef(25);
  const viaSetter = ramp(pushed, 50);

  const live = bootInput();
  assert.equal(typeof live.Input.setSteerTuneSource, "function", "Input takes a steer-tune source");
  const G = { STEER_EXPO: 2.3889, STEER_SPEED_REF: 41.7 };
  live.Input.setSteerTuneSource({ get expo() { return G.STEER_EXPO; }, get speedRef() { return G.STEER_SPEED_REF; } });
  const before = ramp(live, 50);
  G.STEER_EXPO = 1.4; G.STEER_SPEED_REF = 25;   // a write to G alone, no Input push
  const after = ramp(live, 50);
  assert.notDeepEqual(after, before, "a G write alone must reach the digital ramp");
  assert.deepEqual(after, viaSetter, "the source path is bit-identical to the old push path");
});

test("an unusable source value falls back to the shipped defaults", () => {
  const ref = bootInput();
  const shipped = ramp(ref, 50);
  const bad = bootInput();
  bad.Input.setSteerTuneSource({ expo: NaN, speedRef: 0 });
  assert.deepEqual(ramp(bad, 50), shipped);
});

// normalisePlace (phone-pad-page.js): a non-number offset falls back to 0 and a
// non-number size falls back to 100, so an all-default control is omitted.
test("normalisePlace keeps a non-number size at 100 and clamps finite offsets", () => {
  const { Page } = loadPhone();
  const place = (p) => JSON.parse(JSON.stringify(Page.normaliseLayout({ place: { brake: p } }).place));
  assert.deepEqual(place({ x: "nope", y: null, s: "nope" }), {});
  assert.deepEqual(place({ x: NaN, y: Infinity, s: -Infinity }), {});
  assert.deepEqual(place({ x: -100, y: 200, s: 10 }), { brake: { x: -90, y: 90, s: 40 } });
  assert.deepEqual(place({ x: 12.26, y: 0, s: 120.4 }), { brake: { x: 12.3, y: 0, s: 120 } });
  assert.deepEqual(place({ x: 0, y: 0, s: 300 }), { brake: { x: 0, y: 0, s: 250 } });
  assert.deepEqual(place({ w: "nope", h: Infinity }), {});
  assert.deepEqual(place({ w: 0, h: 2.26 }), { brake: { x: 0, y: 0, s: 100, w: 1, h: 2.3 } });
  assert.deepEqual(place({ w: 99 }), { brake: { x: 0, y: 0, s: 100, w: 90 } });
});

// clampN returns its default for a non-finite value; PhonePadCodec.num returns 0.
// Same clamp for a finite number. x/y pass default 0, so they share num. w/h are
// only called after Number.isFinite, so their default is unreachable. s defaults
// to 100, so a non-number size stays on clampN.
test("clampN and num differ only when the fallback is not 0", () => {
  const { Codec, Page } = loadPhone();
  const lo = -90, hi = 90, d = 100;
  const rows = [
    ["non-number", "7"],
    ["null", null],
    ["undefined", undefined],
    ["NaN", NaN],
    ["+Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["in-range", 12.5],
    ["below", -100],
    ["above", 200],
  ];
  for (const [name, v] of rows) {
    const finite = typeof v === "number" && Number.isFinite(v);
    const clamped = finite ? Math.min(hi, Math.max(lo, v)) : null;
    assert.equal(Codec.num(v, lo, hi), finite ? clamped : 0, `num ${name}`);
    assert.equal(Page.clampN(v, lo, hi, d), finite ? clamped : d, `clampN ${name} default ${d}`);
    assert.equal(Page.clampN(v, lo, hi, 0), Codec.num(v, lo, hi), `default 0 matches num (${name})`);
  }
});

// ---------------------------------------------------------------------------
// #9203 row 13 (Gardener plan #9195): characterization of the phone WHEEL LAYOUT
// helpers (LAYOUT_PRESETS, normaliseLayout, layoutPreset, applyLayout, minScale),
// pinned before their carve into js/input/phone-pad-layout.js and unchanged after
// it: PhonePadPage keeps re-exporting every name. Snapshot:
// tests/data/phone-pad-layout-presets.json.
// ---------------------------------------------------------------------------
const SNAPSHOT = JSON.parse(read("tests/data/phone-pad-layout-presets.json"));
const loadPage = () => loadPhone().Page;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("#9203 row 13 layout: LAYOUT_PRESETS, LAYOUT_KEYS and ARRANGE_MIN_PX equal the committed snapshot", () => {
  const P = loadPage();
  assert.deepEqual(plain({ LAYOUT_KEYS: P.LAYOUT_KEYS, LAYOUT_PRESETS: P.LAYOUT_PRESETS, ARRANGE_MIN_PX: P.ARRANGE_MIN_PX }), SNAPSHOT);
  assert.ok(Object.isFrozen(P.LAYOUT_PRESETS) && Object.isFrozen(P.LAYOUT_KEYS));
});

test("#9203 row 13 layout: normaliseLayout: junk is classic, each field clamped to its vocabulary", () => {
  const P = loadPage();
  for (const junk of [null, undefined, 7, "x", [], {}]) assert.deepEqual(plain(P.normaliseLayout(junk)), SNAPSHOT.LAYOUT_PRESETS.classic);
  const n = plain(P.normaliseLayout({
    zone: { overtake: "L", boost: "R", aero: "X", nope: "L" }, swap: 1, pedals: "side", strip: "column", shifts: "flick", utility: "wheel",
    place: { gas: { x: 200, y: -12.34, s: 300, w: 0.5, shape: "pill" }, screen: { x: 1, shape: "leaf" }, bogus: { x: 5 }, brake: { x: 0, y: 0, s: 100 } },
  }));
  assert.deepEqual(n, {
    zone: { overtake: "L", boost: "R", aero: "C", camera: "C", radio: "C", look: "C", recover: "C", pause: "C" },
    swap: false, pedals: "side", strip: "column", shifts: "flick",
    place: { gas: { x: 90, y: -12.3, s: 250, w: 1, shape: "capsule" }, screen: { x: 1, y: 0, s: 100 } },
    utility: "wheel",
  });
  assert.equal(P.normaliseLayout({ swap: true }).swap, true, "only literal true swaps");
});

test("#9203 row 13 layout: layoutPreset: every preset names itself; an edit reads custom", () => {
  const P = loadPage();
  for (const id of Object.keys(SNAPSHOT.LAYOUT_PRESETS)) {
    assert.equal(P.layoutPreset(SNAPSHOT.LAYOUT_PRESETS[id]), id);
    assert.equal(P.layoutPreset(P.normaliseLayout(plain(SNAPSHOT.LAYOUT_PRESETS[id]))), id);
  }
  assert.equal(P.layoutPreset(null), "classic");
  assert.equal(P.layoutPreset({ ...SNAPSHOT.LAYOUT_PRESETS.classic, shifts: "flick" }), "custom");
});

function el(name) {
  const e = { name, children: [], hidden: false, dataset: {}, style: {}, attrs: {}, classes: new Set(),
    appendChild(c) { for (const p of all) p.children = p.children.filter((x) => x !== c); this.children.push(c); },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  e.classList = { toggle: (c, on) => (on ? e.classes.add(c) : e.classes.delete(c)) };
  all.push(e);
  return e;
}
let all = [];

test("#9203 row 13 layout: applyLayout: keys go to their zone in LAYOUT_KEYS order, swap mirrors the grips", () => {
  const P = loadPage();
  all = [];
  const dom = { body: el("body"), home: el("home"), grips: { L: el("L"), R: el("R") }, utilityStore: el("store"), utilityTrigger: el("trigger"),
    keys: Object.fromEntries(SNAPSHOT.LAYOUT_KEYS.map((k) => [k, el(k)])), arrange: { gas: el("gasEl") } };
  let closed = 0;
  dom.closeUtilities = () => { closed++; };
  const names = (box) => box.children.map((c) => c.name);
  const n = P.applyLayout(dom, SNAPSHOT.LAYOUT_PRESETS.split);
  assert.deepEqual(plain(n), SNAPSHOT.LAYOUT_PRESETS.split);
  assert.deepEqual(names(dom.grips.L), ["overtake", "aero"]);
  assert.deepEqual(names(dom.grips.R), ["boost"]);
  assert.deepEqual(names(dom.home), ["camera", "radio", "look", "recover", "pause"]);
  assert.equal(dom.body.dataset.pedals, "side"); assert.equal(dom.body.dataset.swap, undefined);
  assert.equal(dom.utilityTrigger.hidden, true); assert.equal(closed, 1);
  P.applyLayout(dom, { ...SNAPSHOT.LAYOUT_PRESETS.split, swap: true, utility: "wheel", place: { gas: { x: 10, y: -5, s: 150, h: 20, shape: "arch" } } });
  assert.deepEqual(names(dom.grips.R), ["overtake", "aero"], "swap: the L zone lands on the right grip");
  assert.deepEqual(names(dom.grips.L), ["boost"]);
  assert.deepEqual(names(dom.utilityStore), ["camera", "radio", "look"], "utility: the camera, radio and look keys go to the store");
  assert.equal(dom.body.dataset.swap, "1"); assert.equal(dom.utilityTrigger.hidden, false);
  const g = dom.arrange.gas;
  assert.deepEqual({ translate: g.style.translate, scale: g.style.scale, minHeight: g.style.minHeight, maxWidth: g.style.maxWidth },
    { translate: "10vw -5vh", scale: "1.5", minHeight: "max(" + 44 / 1.5 + "px,20vh)", maxWidth: "" });
  assert.equal(g.attrs["data-wheel-shape"], "arch"); assert.ok(g.classes.has("placed"));
  P.applyLayout(dom, SNAPSHOT.LAYOUT_PRESETS.classic);
  assert.deepEqual(names(dom.home), SNAPSHOT.LAYOUT_KEYS, "classic: every key back under the dash, in order");
  assert.equal(dom.body.dataset.swap, undefined);
  assert.deepEqual({ translate: g.style.translate, scale: g.style.scale, minHeight: g.style.minHeight }, { translate: "", scale: "", minHeight: "" });
  assert.equal(g.attrs["data-wheel-shape"], undefined); assert.ok(!g.classes.has("placed"));
});

test("#9203 row 13 layout: minScale: the 44 px touch floor table", () => {
  const P = loadPage();
  const rows = [[100, 200, 100, 44], [44, 44, 100, 100], [22, 80, 100, 200], [88, 88, 200, 100], [500, 500, 100, 40], [0, 50, 100, 40], [60, 30, undefined, 147]];
  for (const [w, h, s, want] of rows) assert.equal(P.minScale(w, h, s), want, `minScale(${w}, ${h}, ${s})`);
});

test("#9203 row 13 layout: PhonePadPage re-exports PhonePadLayout's own objects", () => {
  const { Page, Layout } = loadPhone();
  for (const k of ["LAYOUT_KEYS", "LAYOUT_PRESETS", "ARRANGE_MIN_PX", "minScale", "normaliseLayout", "readWheelBackup", "layoutPreset", "applyLayout", "clampN"])
    assert.equal(Page[k], Layout[k], k);
  assert.ok(Object.isFrozen(Layout));
});
