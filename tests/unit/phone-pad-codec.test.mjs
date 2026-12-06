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
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function loadPhone() {
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, isFinite, URL, Uint8Array });
  for (const f of ["js/input/phone-pad-codec.js", "js/input/phone-pad-page.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return { Codec: vm.runInContext("PhonePadCodec", ctx), Page: vm.runInContext("PhonePadPage", ctx) };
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
