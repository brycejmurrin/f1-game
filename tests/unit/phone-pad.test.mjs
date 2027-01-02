/* phone-pad.test.mjs — PHONE AS CONTROLLER, measured end to end with no phone.
 *
 * js/input/phone-pad.js has two halves that must agree on a wire format, and
 * a desktop half whose whole job is to reach js/input/input.js's tilt pipeline
 * exactly as the local sensor does. Both are pure enough to run here: the
 * phone half over NetTransport.loopback() (deterministic, in-process, pumped
 * by hand), the desktop half against the REAL input.js in a VM with a
 * hand-stepped clock — the digital-steer.test.mjs harness — so "the phone
 * steers through the same One-Euro filter, dead zone and slew" is asserted by
 * driving it, not by reading it.
 *
 * Run: node --test tests/unit/phone-pad.test.mjs   (npm run test:steering-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

seedLogGlobal();

// The modules under test, as globals — each is a "use strict" IIFE assigning one.
const load = (rel, name) => eval(read(rel) + ";" + name);
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
const NetIce = load("js/net/ice.js", "NetIce");             // transport calls NetIce.create() at eval
const NetTransport = globalThis.NetTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");
const NetHandshake = globalThis.NetHandshake = load("js/net/handshake.js", "NetHandshake");   // host()'s awaitOpen
const TiltRoll = globalThis.TiltRoll = load("js/input/tilt-roll.js", "TiltRoll");
globalThis.PedalTravel = load("js/input/pedal-travel.js", "PedalTravel");
globalThis.TouchButtonActions = load("js/input/touch-button-actions.js", "TouchButtonActions");
globalThis.PhonePadCodec = load("js/input/phone-pad-codec.js", "PhonePadCodec");
// The codec ships only the parsed half (hudOf); the session parses each STATE packet once (#10296 m2).
const hudFrom = (text) => PhonePadCodec.hudOf(JSON.parse(text));
globalThis.InputHaptics = load("js/input/haptics.js", "InputHaptics");
globalThis.Dom = load("js/ui/dom.js", "Dom");   // Dom.paintPressed (#9662): dom.js loads long before the page
globalThis.PhonePadPage = load("js/input/phone-pad-page.js", "PhonePadPage");
const PhonePad = globalThis.PhonePad = load("js/input/phone-pad.js", "PhonePad");

const PAIRING_UI = "js/net/phone-pairing-ui.js";
function loadPairingUI(ctx) {
  return vm.runInContext(read(PAIRING_UI) + ";PhonePairingUI", ctx, { filename: absSrc(PAIRING_UI) });
}
function phonePadDash(G, controls) {
  const ctx = vm.createContext({ PhonePad, PhysicsConsts: { MAX_RPM: 12000, IDLE_RPM: 4000 } });
  return loadPairingUI(ctx).dash({ recordControls: () => controls, aeroZones: [1], dashKph: (v) => v, cars: [],
    cautionLevel: () => 0, lapsTarget: 5, state: "race", ...G });
}
const player = { gear: 3, speed: 50, rpm: 6000, lap: 1, rank: 2, energy: 0.5, team: null, lastLap: 0 };
const manual = { gearsManual: true, autoThrottle: false };

// The real js/input/input.js in a VM (digital-steer.test.mjs's harness), with
// TiltRoll present so a local orientation event and a remote sample can be
// compared, and a clock the test steps.
function bootInput() {
  const listeners = {};
  const clock = { t: 0 };
  const vibrated = [];
  const keys = [];   // every synthetic key the menu seam dispatches at document
  class FakeEvent { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } }
  const el = () => ({
    addEventListener() {}, removeEventListener() {}, style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, children: [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 300 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
  });
  const sb = {
    Math, Object, Array, Number, isFinite, JSON, Map, Set, Date,
    performance: { now: () => clock.t },
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
    dispatchEvent: (e) => { for (const f of listeners[e.type] || []) f(e); return true; },
    removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    navigator: { vibrate: (ms) => { vibrated.push(ms); return true; } },
    screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    KeyboardEvent: FakeEvent, Event: FakeEvent,
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      activeElement: null,
      dispatchEvent(e) { keys.push("doc:" + (e.key || e.type)); return true; },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const src = (f) => read(f).replace(/^const\b/gm, "var");
  vm.runInContext(src("js/core/mat4.js"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(src("js/input/tilt-roll.js"), ctx, { filename: absSrc("js/input/tilt-roll.js") });
  for (const f of ["js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js", "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/controller-profiles.js", "js/input/input.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  let paused = 0, lost = 0;
  Input.init(el(), { onPause: () => { paused++; }, onPadLost: () => { lost++; } });
  Input.reset();
  const key = (k, down) => (listeners[down ? "keydown" : "keyup"] || [])
    .forEach((f) => f({ key: k, code: k, repeat: false, preventDefault() {}, target: { tagName: "BODY" } }));
  return { Input, key, clock, vibrated, pausedCount: () => paused, lostCount: () => lost, sb, keys };
}

// Timers pad() can be handed instead of the wall clock (its `timers` seam).
function fakeTimers() {
  const q = []; let id = 0;
  const t = {
    setTimeout: (f, ms) => { q.push({ id: ++id, f, ms, every: 0 }); return id; },
    setInterval: (f, ms) => { q.push({ id: ++id, f, ms, every: ms }); return id; },
    clearTimeout: (i) => { const k = q.findIndex((e) => e.id === i); if (k >= 0) q.splice(k, 1); },
    clearInterval: (i) => t.clearTimeout(i),
    advance(ms) {
      for (const e of [...q]) {
        e.ms -= ms;
        while (e.ms <= 0 && q.includes(e)) { if (e.every) { e.f(); e.ms += e.every; } else { t.clearTimeout(e.id); e.f(); } }
      }
    },
    pending: () => q.length,
  };
  return t;
}

const STEP = 1000 / 60;

// A phone and a desktop joined by the loopback wire: the phone half is
// padSession over one end, the desktop half is link() over the other, pumped
// by the same hand-stepped clock the VM's Input reads.
function pair(opts = {}) {
  const desk = bootInput();
  const { clock } = desk;
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: opts.latencyMs ?? 5, rnd: NetTransport.seededRnd(7) });
  padEnd.pump(0); hostEnd.pump(0);
  const phone = { roll: null, thr: 0, brk: 0, held: 0, buzz: [], huds: [] };
  const session = PhonePad.padSession(padEnd, {
    roll: () => phone.roll, thr: () => phone.thr, brk: () => phone.brk, held: () => phone.held,
  }, { now: () => clock.t, heartbeat: false, vibrate: opts.phoneHaptics === false ? undefined : (ms) => phone.buzz.push(ms), onHud: (h) => phone.huds.push(h) });
  let closed = 0;
  const dash = { value: null };   // what the desktop's sampler returns (null = nothing to send)
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => dash.value, films: opts.films, onClose: () => { closed++; } });
  // One frame: the phone sends, the wire carries, the desktop pumps, and the
  // game loop reads steer() — the read is what advances the slew, exactly as
  // js/game.js reads Input.steer() once per frame.
  const frame = (sendSample = true) => {
    clock.t += STEP;
    if (sendSample) session.sample();
    session.pump(); link.pump();
    desk.Input.steer();
  };
  return { ...desk, phone, session, link, frame, dash, closedCount: () => closed, padEnd, hostEnd };
}

test("pad hello keeps opts.vibrate, and the navigator predicate is InputHaptics.navCanVibrate", () => {
  const sent = [];
  const transport = {
    status: "open",
    send(_c, data) { sent.push(data); return true; },
    onMessage() {}, onOpen() {}, onClose() {},
  };
  const src = { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 };
  const hi = () => sent.map((s) => JSON.parse(s)).find((o) => o && o.t === "hi");
  PhonePad.padSession(transport, src, { heartbeat: false, vibrate: () => {} });
  assert.equal(hi().haptics, true, "opts.vibrate injection still advertises a motor");
  const hello = (nav) => {
    const ctx = vm.createContext({
      Math, Object, Array, Number, JSON, isFinite, Map, Date, URL, Uint8Array,
      performance: { now: () => 0 }, navigator: nav, NetTransport,
      Log: { warn() {}, info() {}, debug() {}, error() {} },
    });
    for (const f of ["js/input/phone-pad-codec.js", "js/input/haptics.js", "js/input/phone-pad-page.js", "js/input/phone-pad.js"])
      vm.runInContext(read(f), ctx, { filename: absSrc(f) });
    const out = [];
    vm.runInContext("PhonePad", ctx).padSession(
      { status: "open", send(_c, data) { out.push(data); return true; }, onMessage() {}, onOpen() {}, onClose() {} },
      src, { heartbeat: false, now: () => 0 });
    return JSON.parse(out.at(-1)).haptics;
  };
  assert.equal(hello({}), false, "vibrate absent");
  assert.equal(hello({ vibrate() { return true; }, maxTouchPoints: 0 }), false, "vibrate, no touch point");
  assert.equal(hello({ vibrate() { return true; }, maxTouchPoints: 2 }), true, "a touch device advertises the motor");
});

// A stand-in for the wheel's LCD: the DOM surface paintHud touches, nothing more.
function lcd() {
  const node = () => ({ textContent: "", style: { width: "", setProperty(k, v) { this[k] = v; } },
    classes: new Set(), classList: { toggle(c, on) { on ? this.owner.classes.add(c) : this.owner.classes.delete(c); } } });
  const mk = () => { const n = node(); n.classList.owner = n; return n; };
  const leds = { children: Array.from({ length: 15 }, mk) };
  const el = { gear: mk(), speed: mk(), lap: mk(), pos: mk(), ers: mk(), flag: mk(), ot: mk(), aero: mk(), last: mk(), leds, screen: mk(), team: mk(), body: mk() };
  return el;
}

// ---------------------------------------------------------------------------
// The wire
// ---------------------------------------------------------------------------

test("a sample round-trips, and junk / a foreign protocol / an out-of-range pedal never reach Input", () => {
  const s = PhonePadCodec.decodeSample(PhonePadCodec.encodeSample({ seq: 41, roll: -12.346, thr: 0.5, brk: 0, held: 1 }));
  assert.deepEqual(s, { seq: 41, roll: -12.35, thr: 0.5, brk: 0, held: 1 }, "two decimals is the wire's precision");
  assert.equal(PhonePadCodec.decodeSample(PhonePadCodec.encodeSample({ seq: 1, roll: null, thr: 1, brk: 1, held: 0 })).roll, null,
    "a phone with no sensor sends a null roll, which decodes as null (pedals only)");
  for (const bad of ["", "nope", "{}", "[]", JSON.stringify([2, 1, 0, 0, 0, 0]), JSON.stringify([1, 1, 0, 0, 0]), 42, null]) {
    assert.equal(PhonePadCodec.decodeSample(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
  const clamped = PhonePadCodec.decodeSample(JSON.stringify([1, 3, 720, 7, -3, 0]));
  assert.equal(clamped.thr, 1); assert.equal(clamped.brk, 0);
  assert.equal(clamped.roll, 180, "a roll beyond half a turn is clamped, never NaN");
  assert.equal(PhonePadCodec.decodeSample(JSON.stringify([1, 3, "12", 0, 0, 0])).roll, null, "a string roll is no roll");
});

test("events: only the named edges decode, haptics are bounded, the rest is dropped", () => {
  for (const k of PhonePadCodec.EVENTS) assert.deepEqual(PhonePadCodec.decodeEvent(PhonePadCodec.encodeEvent(k)), { t: "ev", k });
  assert.equal(PhonePadCodec.decodeEvent(JSON.stringify({ t: "ev", k: "__proto__" })), null);
  assert.equal(PhonePadCodec.decodeEvent(JSON.stringify({ t: "ev", k: "eval" })), null);
  assert.deepEqual(PhonePadCodec.decodeEvent(PhonePadCodec.encodeHaptic(5000)), { t: "hap", ms: 1000 }, "a buzz is capped at a second");
  assert.equal(PhonePadCodec.decodeEvent("[1,2,3]"), null);
  assert.equal(PhonePadCodec.decodeEvent(JSON.stringify({ t: "state" })), null);
});

test("the dash round-trips, is refused by the sample decoder, and clamps every field", () => {
  const h = { gear: 6, kmh: 287.6, rpm: 0.912, lap: 3, laps: 12, pos: 4, cars: 20, ers: 0.55, flags: PhonePad.DASH.otArmed | PhonePad.DASH.redline,
    caution: 1, lastLapMs: 91234, state: "race", team: "#00b4ab" };
  const back = hudFrom(PhonePadCodec.encodeHud(h));
  assert.deepEqual(back, { gear: 6, kmh: 288, rpm: 0.91, lap: 3, laps: 12, pos: 4, cars: 20, ers: 0.55,
    flags: PhonePad.DASH.otArmed | PhonePad.DASH.redline, caution: 1, lastLapMs: 91234, state: "race", team: "#00b4ab" });
  assert.equal(PhonePadCodec.decodeSample(PhonePadCodec.encodeHud(h)), null, "a dash is not a sample");
  assert.equal(hudFrom(PhonePadCodec.encodeSample({ seq: 1, roll: 0, thr: 0, brk: 0, held: 0 })), null, "a sample is not a dash");
  assert.equal(PhonePadCodec.encodeHud(null), null, "nothing to show sends nothing");
  const wild = hudFrom(JSON.stringify(["H", 40, 5000, 7, -3, 9999, 200, 0, 2, -1, 9, 1e9, "x".repeat(40), "javascript:alert(1)"]));
  assert.deepEqual(wild, { gear: 9, kmh: 999, rpm: 1, lap: 0, laps: 999, pos: 99, cars: 0, ers: 1, flags: 0, caution: 4,
    lastLapMs: 3600000, state: "xxxxxxxx", team: "" }, "every field is clamped and the team colour must be a hex");
  assert.equal(PhonePad.teamHex([0.0, 0.706, 0.671]), "#00b4ab", "a TeamDef colour becomes the CSS hex");
  assert.equal(PhonePad.teamHex(null), "");
  assert.equal(PhonePadCodec.fmtLap(91234), "1:31.234"); assert.equal(PhonePadCodec.fmtLap(0), "");
});

test("the pairing URL lands on controller.html beside the game with the code in the FRAGMENT", () => {
  assert.equal(PhonePad.padUrl("ABC234", "https://brycejmurrin.github.io/f1-game/index.html"),
    "https://brycejmurrin.github.io/f1-game/controller.html#pad=ABC234");
  assert.equal(PhonePad.padUrl("ABC234", "https://brycejmurrin.github.io/f1-game/"),
    "https://brycejmurrin.github.io/f1-game/controller.html#pad=ABC234", "a directory URL gets the same page");
  assert.equal(PhonePadCodec.pairingFromUrl("https://x.test/f1-game/controller.html#pad=ABC234").code, "ABC234");
  assert.equal(PhonePadCodec.pairingFromUrl("https://x.test/f1-game/controller.html?x=1#other=1&pad=ABC234").code, "ABC234");
  assert.equal(PhonePadCodec.pairingFromUrl("https://x.test/f1-game/controller.html"), null);
});

test("#9206 I7: pairingFromUrl keeps the private relay in the no-# `&pad=…&relay=…` form the code parser accepts", () => {
  const relay = encodeURIComponent("https://relay.test/pair");
  const bare = PhonePadCodec.pairingFromUrl("&pad=ABC234&relay=" + relay);
  assert.equal(bare.code, "ABC234");
  assert.equal(bare.relay, "https://relay.test/pair", "no # must not slice(-1) the relay away");
  assert.equal(bare.invalid, false);
  const query = PhonePadCodec.pairingFromUrl("https://x.test/controller.html?a=1&pad=ABC234&relay=" + relay);
  assert.equal(query.relay, "https://relay.test/pair");
  const frag = PhonePadCodec.pairingFromUrl(PhonePad.padUrl("ABC234", "https://x.test/", "https://relay.test/pair"));
  assert.deepEqual({ ...frag }, { code: "ABC234", relay: "https://relay.test/pair", invalid: false }, "the emitted # form is unchanged");
  assert.equal(PhonePadCodec.pairingFromUrl("&pad=ABC234").relay, null, "no relay stays the public relay");
  assert.equal(PhonePadCodec.pairingFromUrl("&pad=ABC234&relay=" + encodeURIComponent("http://evil.test")).invalid, true, "a bad relay still refuses");
});

// ---------------------------------------------------------------------------
// The roll math, shared by both ends
// ---------------------------------------------------------------------------

test("TiltRoll: the roll the phone sends is the roll the game would have read itself", () => {
  // Portrait, screen-right edge dipped 20°: gamma = +20 → +20 (steer right).
  assert.ok(Math.abs(TiltRoll.rollDeg(0, 20, 0) - 20) < 1e-9);
  assert.ok(Math.abs(TiltRoll.rollDeg(0, -20, 0) + 20) < 1e-9);
  // Landscape (home button right, angle 90): the same physical dip is beta.
  assert.ok(Math.abs(TiltRoll.rollDeg(20, 0, 90) - 20) < 1e-9);
  assert.ok(Math.abs(TiltRoll.rollDeg(20, 0, 270) + 20) < 1e-9, "the other landscape flips the sign");
  assert.ok(Math.abs(TiltRoll.rollDeg(0, 20, 180) + 20) < 1e-9, "upside-down portrait flips it too");
  assert.equal(TiltRoll.rollDeg(null, null, 0), null, "no angles at all (no sensor) is null, not 0");
  assert.equal(TiltRoll.rollDeg(0, 0, 0), 0);
  assert.ok(Math.abs(TiltRoll.rollDeg(45, 0, 0)) < 1e-9, "pitch alone is not roll");
  assert.equal(TiltRoll.rollDeg(0, 20, -270), TiltRoll.rollDeg(0, 20, 90), "a negative angle wraps");
});

test("TiltRoll.screenAngle reads window.orientation before screen.orientation.angle, -90 as 270 (audit W26 row 9)", () => {
  // iOS 16.4 Safari: landscape-right reported screen.orientation.angle 90 where Android
  // Chrome reports 270 (WebKit bug 254863; w3c screen-orientation #247); window.orientation
  // (-90) was right. The old order returned 90 and reversed tilt steering in that landscape.
  const withGlobals = (g) => {
    const ctx = vm.createContext({ Math, Number, ...g });
    vm.runInContext(read("js/input/tilt-roll.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/input/tilt-roll.js") });
    return vm.runInContext("TiltRoll", ctx);
  };
  const ios = withGlobals({ window: { orientation: -90 }, screen: { orientation: { angle: 90 } } });
  assert.equal(ios.screenAngle(), 270, "the live globals: the legacy number wins and is normalised");
  const android = withGlobals({ window: {}, screen: { orientation: { angle: 270 } } });
  assert.equal(android.screenAngle(), 270, "no window.orientation: the screen API");
  const lean = (R) => R.rollDeg(20, 0, R.screenAngle());
  assert.ok(Math.abs(lean(ios) - lean(android)) < 1e-9 && lean(ios) < 0, "one lean, one sign on both phones: " + lean(ios));
  const A = TiltRoll.screenAngle;
  assert.equal(A({ orientation: 90 }, { orientation: { angle: 270 } }), 90, "the numeric legacy value is preferred");
  assert.equal(A({ orientation: 0 }, { orientation: { angle: 90 } }), 0, "0 is a reading, not an absence");
  assert.equal(A({ orientation: "90" }, { orientation: { angle: 90 } }), 90, "a non-number falls through to the screen API");
  assert.equal(A({ orientation: NaN }, { orientation: { angle: -90 } }), 270, "both normalised to 0..359");
  assert.equal(A(null, null), 0, "nothing reported: portrait");
});

// ---------------------------------------------------------------------------
// The desktop half against the real Input
// ---------------------------------------------------------------------------

test("a tilted phone steers through Input's tilt pipeline — the same filter, dead zone and slew as the local sensor", () => {
  const { Input, phone, frame, link } = pair();
  assert.equal(Input.steer(), 0, "nothing paired: no steer");
  phone.roll = 30;                       // MAX_TILT is 36°, so 30° is most of the lock
  for (let i = 0; i < 60; i++) frame();
  const remote = Input.steer();
  assert.ok(remote > 0.6 && remote <= 1, `30° of phone roll should be most of the lock, got ${remote}`);
  assert.ok(Input.remoteActive(), "the source is live while samples arrive");
  assert.ok(link.stats().samples >= 55, `samples should be flowing, got ${link.stats().samples}`);

  // The local pipeline fed the same reading by simTilt agrees to the digit:
  // that is what "the same pipeline" means.
  const local = bootInput();
  local.Input.simTiltReset();
  let v = 0;
  for (let i = 0; i < 60; i++) v = local.Input.simTilt(30, STEP / 1000);
  assert.ok(Math.abs(v - remote) < 0.05, `remote ${remote} vs local ${v} for the same 30° roll`);

  // Inside the dead zone nothing moves — a resting hand does not creep.
  phone.roll = 1;
  for (let i = 0; i < 120; i++) frame();
  assert.equal(Input.steer(), 0, "1° is inside DEADZONE (2.5°)");
  // A negative roll is a left turn.
  phone.roll = -30;
  for (let i = 0; i < 60; i++) frame();
  assert.ok(Input.steer() < -0.6, "roll left steers left");
});

// #15226: every other link() here passes `pump: false`. These take the default options, as the
// game does, on a fake frame loop and interval; `pumps` counts reads of the host's inbox.
function autoPumped(run) {
  const names = ["requestAnimationFrame", "cancelAnimationFrame", "setInterval", "clearInterval"];
  const previous = names.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const frames = new Map(), timers = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = (f) => { frames.set(++id, f); return id; };
  globalThis.cancelAnimationFrame = (i) => { frames.delete(i); };
  globalThis.setInterval = (f, ms) => { timers.set(++id, { f, ms }); return id; };
  globalThis.clearInterval = (i) => { timers.delete(i); };
  try {
    const { Input, clock } = bootInput();
    const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 5, rnd: NetTransport.seededRnd(7) });
    padEnd.pump(0); hostEnd.pump(0);
    const phone = { roll: 0, thr: 0 };
    const session = PhonePad.padSession(padEnd, { roll: () => phone.roll, thr: () => phone.thr, brk: () => 0, held: () => 0 },
      { now: () => clock.t, heartbeat: false, vibrate() {} });
    const h = { Input, phone, frames, timers, pumps: 0,
      // The phone sends one sample, and the wire has had time to carry it.
      send() { clock.t += STEP; session.sample(true); clock.t += STEP; },
      frame() { const due = [...frames.values()]; frames.clear(); for (const f of due) f(clock.t); },
      tick() { for (const t of [...timers.values()]) t.f(); },
    };
    const hostPump = hostEnd.pump;
    hostEnd.pump = (t) => { h.pumps++; return hostPump.call(hostEnd, t); };
    h.link = PhonePad.link(hostEnd, { input: Input, now: () => clock.t });
    run(h);
    h.link.close();
  } finally {
    for (const [k, d] of previous) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

test("#15226: link() pumps itself: one animation frame carries the phone's sample to the steering and the throttle", () => {
  autoPumped(({ Input, phone, send, frame, frames }) => {
    for (const roll of [30, -30]) {
      phone.roll = roll; phone.thr = 1;
      send();
      frame();
      assert.equal(Input.debugState().remote.roll, roll, "one frame delivers the sample");
      assert.equal(Input.throttleLevel(), 1);
      // The tilt slew needs a few steering steps to build lock; no further frame runs.
      for (let i = 0; i < 30; i++) Input.steer(1 / 60);
      assert.ok(Math.sign(roll) * Input.steer(1 / 60) > 0.3, `roll ${roll} steers its own way, got ${Input.steer(1 / 60)}`);
      phone.thr = 0;
      send();
      frame();
      assert.equal(Input.throttleLevel(), 0, "the lift arrives on the next frame");
      assert.equal(frames.size, 1, "the frame loop re-arms itself");
    }
  });
});

test("#15226: in a hidden tab, where no animation frame runs, the 50 ms timer alone delivers the phone's sample", () => {
  autoPumped(({ Input, phone, send, tick, timers }) => {
    assert.deepEqual([...timers.values()].map((t) => t.ms), [50]);
    phone.roll = -30; phone.thr = 1;
    send();
    assert.equal(Input.throttleLevel(), 0, "precondition: nothing has pumped yet");
    tick();
    assert.equal(Input.throttleLevel(), 1);
    for (let i = 0; i < 30; i++) Input.steer(1 / 60);
    assert.ok(Input.steer(1 / 60) < -0.3, `roll left steers left, got ${Input.steer(1 / 60)}`);
  });
});

test("#15226: a closed link never pumps again, from the frame loop or the timer", () => {
  autoPumped((h) => {
    h.frame(); h.tick();
    assert.equal(h.pumps, 2, "precondition: each of them pumps an open link");
    // Both callbacks as the browser already holds them: one dispatched as the link closes still runs.
    const late = [...h.frames.values(), ...[...h.timers.values()].map((t) => t.f)];
    assert.equal(late.length, 2);
    h.link.close();
    assert.equal(h.frames.size, 0, "close() cancels the pending frame");
    for (const f of late) f();
    h.frame(); h.tick();
    assert.equal(h.pumps, 2);
    assert.deepEqual([h.frames.size, h.timers.size], [0, 0], "neither one re-arms");
  });
});

// #15226: one physical lean, the screen's right edge 20 degrees down, as the sensor reports it at
// each screen rotation: the device axes stay with the phone, so the axis or its sign changes.
const LEAN_RIGHT = [
  { angle: 0, beta: 0, gamma: 20 }, { angle: 90, beta: 20, gamma: 0 },
  { angle: 180, beta: 0, gamma: -20 }, { angle: 270, beta: -20, gamma: 0 },
];
// Where the rotation is read from: iOS has window.orientation (-90 for 270), the rest the screen API.
const ROTATED = {
  "window.orientation": (win, _scr, angle) => { win.orientation = angle === 270 ? -90 : angle; },
  "screen.orientation": (_win, scr, angle) => { scr.orientation = { angle }; },
};

test("#15226: the game's own deviceorientation listener steers one physical lean the same way at every screen rotation", async () => {
  for (const [source, rotate] of Object.entries(ROTATED)) for (const { angle, beta, gamma } of LEAN_RIGHT) for (const side of [1, -1]) {
    const { Input, clock, sb } = bootInput();
    sb.DeviceOrientationEvent = {};
    rotate(sb, sb.screen, angle);
    Input.setSteerMode("tilt");
    assert.equal(await Input.requestGyro(), true);
    for (let i = 0; i < 60; i++) {
      clock.t += STEP;
      sb.dispatchEvent({ type: "deviceorientation", beta: beta * side, gamma: gamma * side });
      Input.steer();
    }
    assert.ok(side * Input.steer() > 0.2, `${source} ${angle}, lean ${side > 0 ? "right" : "left"}: steer ${Input.steer()}`);
  }
});

test("#15226: the phone page sends one physical lean as the same roll at every screen rotation", async () => {
  const names = ["window", "screen", "DeviceOrientationEvent"];
  const previous = names.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    for (const [source, rotate] of Object.entries(ROTATED)) for (const { angle, beta, gamma } of LEAN_RIGHT) {
      const orient = [];
      const win = { addEventListener(t, f) { if (t === "deviceorientation") orient.push(f); }, removeEventListener() {} }, scr = {};
      rotate(win, scr, angle);
      set("window", win); set("screen", scr); set("DeviceOrientationEvent", {});
      const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) });
      padEnd.pump(0); hostEnd.pump(0);
      const rolls = [];
      hostEnd.onMessage((channel, data) => {
        const s = channel === NetTransport.STATE ? PhonePadCodec.decodeSample(data) : null;
        if (s && s.roll !== null) rolls.push(s.roll);
      });
      const clock = { t: 0 };
      const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
        center: fakeEl(), rim: fakeEl(), buttons: {}, hud: lcd() };
      const ctl = PhonePad.pad(dom, { now: () => clock.t, timers: fakeTimers(), deps: {
        rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
        swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
        acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
      } });
      try {
        assert.deepEqual(await ctl.connect("abc234"), { ok: true });
        assert.equal(orient.length, 1, "CONNECT attached the page's sensor listener");
        for (const side of [1, -1]) {
          clock.t += 50;
          orient[0]({ beta: beta * side, gamma: gamma * side });
          clock.t += 50;
          ctl.pump(); hostEnd.pump(clock.t);
          assert.ok(Math.abs(rolls.at(-1) - 20 * side) < 0.01, `${source} ${angle}, lean ${side > 0 ? "right" : "left"}: the packet says ${rolls.at(-1)}`);
        }
      } finally { ctl.dispose(); }
    }
  } finally {
    for (const [k, d] of previous) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
});

test("RECALIBRATE zeroes the phone's current roll, and the roll is what debugState reports", () => {
  const { Input, phone, frame } = pair();
  phone.roll = 12;
  for (let i = 0; i < 60; i++) frame();
  assert.ok(Input.steer() > 0.1, "12° steers before calibration");
  Input.calibrate();
  for (let i = 0; i < 60; i++) frame();
  assert.equal(Input.steer(), 0, "the held lean is the new straight-ahead");
  assert.equal(Input.debugState().remote.roll, 12);
  assert.equal(Input.debugState().remote.active, true);
});

test("RECALIBRATE falls back to fresh host tilt only on the paused touch host", async (t) => {
  const cases = [
    { name: "paused host with fresh local tilt", paused: true, local: true, calibrates: true },
    { name: "paused host without fresh local tilt", paused: true, local: false, calibrates: false },
    { name: "paused keyboard host with fresh local tilt", paused: true, touchHost: false, local: true, calibrates: false },
    { name: "title menu with only stale phone tilt", paused: false, local: true, calibrates: false },
    { name: "title menu with fresh phone tilt", paused: false, phoneFresh: true, calibrates: true },
    { name: "paused host with fresh phone tilt", paused: true, phoneFresh: true, calibrates: true },
  ];
  for (const { name, paused, touchHost = true, local, phoneFresh, calibrates } of cases) await t.test(name, async () => {
    const { Input, clock, sb } = bootInput();
    const dom = makeDom(), timers = fakeTimers();
    const G = { $: dom.byId, els: {}, store: {}, state: paused ? "race" : "menu", paused, getSteerMode: () => "tilt" };
    const resumes = [];
    Object.assign(sb, {
      G, document: dom.document, DeviceOrientationEvent: {},
      matchMedia: () => ({ matches: touchHost, addEventListener() {} }),
      setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
      deps: { setPaused(value, reason) { G.paused = value; resumes.push(reason); } },
    });
    vm.runInContext(read("js/ui/platform-session.js"), sb, { filename: absSrc("js/ui/platform-session.js") });
    const platform = vm.runInContext("PlatformSession.create(G, deps)", sb);
    platform.wirePhone();
    Input.setSteerMode("tilt");
    await Input.requestGyro();
    const originalCalibrate = Input.calibrate;
    let calibrations = 0;
    Input.calibrate = () => { calibrations++; originalCalibrate(); };
    clock.t = 10;
    Input.remoteSample({ source: "phone", roll: 15, thr: 0, brk: 0, held: 0, seq: 0 });
    if (!phoneFresh) clock.t += 710;
    if (local) {
      for (let frame = 0; frame < 60; frame++) {
        clock.t += 16;
        sb.dispatchEvent({ type: "deviceorientation", beta: 0, gamma: -30 });
        Input.steer(0.016);
      }
      assert.ok(Input.steer(0.016) < -0.8, "the local sensor owns steering after phone samples expire");
    }
    platform.paintTiltCalibration();
    const button = dom.byId("pm-calib");
    assert.equal(button.disabled, false);
    button.onclick();
    clock.t += 300;
    timers.advance(300);
    assert.equal(Input.remoteActive(), !!phoneFresh);
    assert.equal(calibrations, calibrates ? 1 : 0);
    if (calibrates) assert.equal(Input.steer(0.016), 0);
    assert.deepEqual(resumes, paused && calibrates ? ["recalibrate"] : []);
  });
});

test("current phone pedals keep the configured pressure at the host", () => {
  const { Input, phone, frame } = pair();
  frame();
  assert.equal(Input.throttle(), false); assert.equal(Input.braking(), false);
  phone.thr = 0.8; frame();
  assert.equal(Input.throttle(), true);
  assert.equal(Input.throttleLevel(), 0.8);
  phone.thr = 0; phone.brk = 0.35; frame();
  assert.equal(Input.throttle(), false);
  assert.equal(Input.braking(), true);
  assert.equal(Input.brakeLevel(), 0.35);
  phone.brk = 0.05; frame();
  assert.equal(Input.braking(), true);
  assert.equal(Input.brakeLevel(), 0.05);
  phone.brk = 0; phone.held = PhonePadPage.HELD.lookBack; frame();
  assert.equal(Input.lookingBack(), true, "LOOK BACK is held, not edged");
  phone.held = 0; frame();
  assert.equal(Input.lookingBack(), false);
});

test("legacy phone samples and XR keep their raw pedal dead zone", () => {
  const { Input, frame, padEnd } = pair();
  frame(false);
  padEnd.send(NetTransport.STATE, "[1,1,null,0.2,0.08,0]");
  frame(false);
  assert.ok(Math.abs(Input.throttleLevel() - 1 / 9) < 1e-10);
  assert.equal(Input.brakeLevel(), 0);
  Input.remoteSample({ source: "xr", steer: 0, thr: 0.55, brk: 0.08, calibratedPedals: true });
  assert.ok(Math.abs(Input.throttleLevel() - 0.5) < 1e-10);
  assert.equal(Input.brakeLevel(), 0);
});

test("a phone negotiates calibrated pedals and versioned camera input independently", () => {
  let receive;
  let camera = { moveX: 0.2, moveY: -0.1, lookX: 0.3, lookY: -0.4, lift: 1 };
  const wire = [];
  const transport = {
    status: "open", onMessage(fn) { receive = fn; }, onClose() {},
    send(channel, text) { if (channel === NetTransport.STATE) wire.push(JSON.parse(text)); return true; },
  };
  const session = PhonePad.padSession(transport, { roll: () => 30, steer: () => -0.4, thr: () => 0.2, brk: () => 0.05, held: () => 0, camera: () => camera }, { heartbeat: false });
  receive(NetTransport.EVENT, '{"t":"hi","side":"host","p":1,"steer":true,"ack":true}');
  session.sample(true);
  receive(NetTransport.EVENT, PhonePadCodec.encodeHello("host", false, true));
  session.sample(true);
  receive(NetTransport.EVENT, '{"t":"hi","side":"host","p":1,"steer":true,"camera":true,"calibratedPedals":true}');
  session.sample(true);
  const hello = PhonePadCodec.encodeHello("host", false, true, undefined, true);
  assert.equal(JSON.parse(hello).camera, 4);
  receive(NetTransport.EVENT, hello);
  session.sample(true);
  assert.deepEqual(PhonePadCodec.decodeSample(JSON.stringify(wire[3])).camera, camera);
  camera = null;
  session.sample(true);
  assert.deepEqual(wire, [
    [2, 0, null, 0.2, 0.05, 0, -0.4],
    [3, 1, null, 0.2, 0.05, 0, -0.4],
    [3, 2, null, 0.2, 0.05, 0, -0.4],
    [4, 3, 0.2, -0.1, 0.3, -0.4, 1],
    [3, 4, null, 0.2, 0.05, 0, -0.4],
  ]);
  assert.equal(PhonePadCodec.decodeSample(JSON.stringify(wire[1])).calibratedPedals, true);
  assert.equal(PhonePadCodec.decodeSample("[3,0,0.2,-0.1,0.3,-0.4,1]"), null, "old camera samples cannot become pedals");
  assert.equal(PhonePadCodec.decodeSample('[3,0,null,0,0,0,"invalid"]'), null);
});

test("a button edge crosses on the reliable channel exactly once, and PAUSE reaches the game's callback", () => {
  const { Input, session, frame, link, pausedCount } = pair();
  frame();
  assert.equal(Input.consumeShiftUp(), false);
  assert.ok(session.event("shiftUp"));
  frame(false);
  assert.equal(Input.consumeShiftUp(), true, "the edge arrived");
  assert.equal(Input.consumeShiftUp(), false, "and was consumed once");
  assert.equal(session.event("notAnAction"), false, "an unknown name is refused at the sender");
  session.event("pause"); frame(false);
  assert.equal(pausedCount(), 1, "PAUSE is the pad's Start button");
  session.event("overtake"); session.event("boost"); frame(false);
  assert.equal(Input.consumeOvertake(), true); assert.equal(Input.consumeBoostToggle(), true);
  assert.equal(link.stats().events, 4);
  assert.equal(link.stats().junk, 0);
});

test("an OLDER sample arriving after a newer one is dropped, never applied", () => {
  const { Input, phone, frame, link, hostEnd } = pair();
  phone.roll = 30;
  for (let i = 0; i < 60; i++) frame();
  const before = Input.steer();
  // Replay a stale sample straight into the desktop's inbox: seq 0, roll -30.
  hostEnd._emit("message", NetTransport.STATE, PhonePadCodec.encodeSample({ seq: 0, roll: -30, thr: 0, brk: 0, held: 0 }));
  frame(false);
  assert.ok(Input.steer() >= before - 0.02, "the stale left-roll must not pull the wheel back");
  assert.equal(link.stats().stale, 1);
  hostEnd._emit("message", NetTransport.STATE, "garbage");
  frame(false);
  assert.equal(link.stats().junk, 1, "junk is counted and ignored");
});

test("the desktop's vibrate() is forwarded to the phone while it is the live source", () => {
  const { Input, phone, frame } = pair();
  phone.roll = 5;
  frame();
  Input.vibrate(40);
  frame(false); frame(false);
  assert.deepEqual(phone.buzz, [40], "the kerb reaches the phone in the player's hand");
});

test("a capable phone exposes haptics on pairing, respects strength/off, and hides on disconnect", () => {
  const { Input, phone, frame, link, sb } = pair();
  let changes = 0;
  sb.addEventListener("apexhapticschange", () => changes++);
  assert.equal(Input.hapticsSupported(), false, "desktop has no motor and the hello is pending");
  frame(false);
  assert.equal(Input.hapticsSupported(), true, "capability arrives before a steering sample");
  assert.equal(changes, 1);
  frame();
  Input.setHaptics(0.5); Input.vibrate(80);
  frame(false); frame(false);
  assert.deepEqual(phone.buzz, [40]);
  Input.setHaptics(0); Input.vibrate(80);
  frame(false); frame(false);
  assert.deepEqual(phone.buzz, [40], "OFF prevents the remote command");
  link.close();
  assert.equal(Input.hapticsSupported(), false);
  assert.equal(changes, 2);
});

test("a phone without a vibrator does not advertise haptics", () => {
  const { Input, frame } = pair({ phoneHaptics: false });
  frame();
  assert.equal(Input.remoteActive(), true);
  assert.equal(Input.hapticsSupported(), false);
});

test("missing, malformed, or wrong-protocol phone capabilities cannot enable haptics", () => {
  const { Input, hostEnd } = pair({ phoneHaptics: false });
  for (const hi of [
    { t: "hi", side: "pad", p: 1 },
    { t: "hi", side: "pad", p: 1, haptics: "true" },
    { t: "hi", side: "pad", p: 999, haptics: true },
    { t: "hi", side: "host", p: 1, haptics: true },
  ]) {
    hostEnd._emit("message", NetTransport.EVENT, JSON.stringify(hi));
    assert.equal(Input.hapticsSupported(), false);
  }
});

test("phone capabilities arriving before both RTC channels open survive the host open callback", () => {
  const { Input } = bootInput();
  const cb = {};
  const transport = { status: "connecting", onMessage: (f) => { cb.message = f; }, onOpen: (f) => { cb.open = f; },
    onClose: (f) => { cb.close = f; }, send: () => true, pump() {}, close() { cb.close(); } };
  const link = PhonePad.link(transport, { input: Input, pump: false });
  assert.equal(Input.hapticsSupported(), false);
  cb.message(NetTransport.EVENT, JSON.stringify({ t: "hi", side: "pad", p: 1, haptics: true }));
  assert.equal(Input.hapticsSupported(), true, "reliable EVENT channel can deliver before STATE opens");
  transport.status = "open"; cb.open();
  assert.equal(Input.hapticsSupported(), true, "opening the second channel must not erase the hello");
  link.close();
  assert.equal(Input.hapticsSupported(), false);
});

test("silence makes the source stale in 700 ms, and the keyboard takes over meanwhile", () => {
  const { Input, phone, frame, key } = pair();
  phone.roll = 30;
  for (let i = 0; i < 60; i++) frame();
  assert.ok(Input.steer() > 0.6);
  // The phone goes quiet (no samples, no heartbeat) — e.g. the screen locked.
  for (let i = 0; i < 30; i++) frame(false);         // 500 ms: still fresh
  assert.ok(Input.remoteActive(), "under 700 ms of silence is still live");
  for (let i = 0; i < 15; i++) frame(false);         // 750 ms
  assert.equal(Input.remoteActive(), false, "700 ms of silence is gone");
  assert.equal(Input.steer(), 0, "and the wheel is released, not left where the phone had it");
  // The keyboard always wins over the phone, live or not: the phone keeps
  // sending (frame() samples), and held ArrowLeft still owns the wheel.
  phone.roll = 30;
  key("ArrowLeft", true);
  for (let i = 0; i < 60; i++) frame();
  assert.ok(Input.remoteActive(), "the phone is live throughout");
  assert.ok(Input.steer() < -0.9, "held ArrowLeft beats a live phone rolled right");
  key("ArrowLeft", false);
});

test("only a phone that drove the car can interrupt coasting when it times out", () => {
  for (const drove of [false, true]) {
    const { Input, phone, frame, key, lostCount } = pair();
    key("ArrowUp", true);
    frame();
    key("ArrowUp", false);
    phone.thr = drove ? 1 : 0;
    for (let i = 0; i < 5; i++) { frame(); Input.poll(); }
    phone.thr = 0;
    for (let i = 0; i < 5; i++) { frame(); Input.poll(); }
    assert.equal(Input.remoteActive(), true);
    assert.equal(Input.throttleLevel(), 0);
    for (let i = 0; i < 55; i++) { frame(false); Input.poll(); }
    assert.equal(Input.remoteActive(), false);
    assert.equal(lostCount(), Number(drove));
  }
});

test("a silent phone cannot leave its last roll steering through local tilt mode", () => {
  for (const mode of ["buttons", "touch", "tilt"]) {
    const { Input, clock } = bootInput();
    Input.setSteerMode(mode);
    for (let i = 1; i <= 60; i++) {
      clock.t = i * 16;
      Input.remoteSample({ roll: 30, thr: 1, brk: 1, held: 1 });
      Input.steer();
    }
    assert.ok(Input.steer() > 0.6, mode + ": the phone has the wheel");
    clock.t += 699;
    assert.ok(Input.remoteActive(), mode + ": fresh until the deadline");
    clock.t++;
    assert.equal(Input.remoteActive(), false);
    assert.equal(Input.steer(), 0, mode + ": expired roll cannot become a local gyro sample");
    assert.equal(Input.throttle(), false);
    assert.equal(Input.braking(), false);
    assert.equal(Input.lookingBack(), false);
    clock.t += 10000;
    assert.equal(Input.steer(), 0, mode + ": no stale steering later either");
  }
});

test("#16506 m2: local tilt does not inherit the phone filter after a pedals-only handoff while keyboard gas continues", async () => {
  const { Input, clock, sb, key } = bootInput();
  Input.setSteerMode("tilt");
  sb.DeviceOrientationEvent = {};
  let orient;
  sb.addEventListener = (kind, fn) => { if (kind === "deviceorientation") orient = fn; };
  sb.UiLayers = { inRace: () => true, anyOpen: () => false, navOpen: () => false };
  await Input.requestGyro();
  for (let i = 0; i < 60; i++) {
    clock.t += 16;
    Input.remoteSample({ source: "phone", roll: 30, thr: 0, brk: 0, held: 0 });
    orient({ beta: 0, gamma: 0 });
    Input.steer();
  }
  assert.ok(Input.steer() > 0.6, "the paired phone owns steering first");
  key("ArrowUp", true);
  clock.t += 16;
  Input.remoteSample({ source: "phone", roll: null, thr: 1, brk: 0, held: 0 });
  Input.poll();
  assert.equal(Input.remoteSteers(), false, "pedals-only relinquishes remote steering");
  assert.ok(Input.throttle(), "keyboard gas continues under the handoff");
  clock.t += 16;
  orient({ beta: 0, gamma: -25 });
  const first = Input.steer();
  assert.ok(Math.abs(first) < 0.15, "the first local sample does not inherit the phone lean");
  for (let i = 0; i < 120; i++) {
    clock.t += 16;
    orient({ beta: 0, gamma: -25 });
    Input.steer();
  }
  assert.ok(Input.tiltActive(), "local gyro owns tilt after the phone stops steering");
  assert.ok(Input.steer() < -0.4, "level local tilt steers from fresh readings");
  clock.t += 16;
  orient({ beta: 0, gamma: 25 });
  for (let i = 0; i < 120; i++) {
    clock.t += 16;
    orient({ beta: 0, gamma: 25 });
    Input.steer();
  }
  assert.ok(Input.steer() > 0.4, "the opposite lean sense also clears before driving");
});

test("#16506 m2: remote roll expiry with keyboard gas does not seed local one-euro state", async () => {
  const { Input, clock, sb, key } = bootInput();
  Input.setSteerMode("tilt");
  sb.DeviceOrientationEvent = {};
  let orient;
  sb.addEventListener = (kind, fn) => { if (kind === "deviceorientation") orient = fn; };
  sb.UiLayers = { inRace: () => true, anyOpen: () => false, navOpen: () => false };
  await Input.requestGyro();
  for (let i = 0; i < 40; i++) {
    clock.t += 16;
    Input.remoteSample({ source: "phone", roll: 25, thr: 0, brk: 0, held: 0 });
    orient({ beta: 0, gamma: 0 });
    Input.steer();
  }
  key("ArrowUp", true);
  clock.t += 700;
  Input.poll();
  assert.equal(Input.remoteActive(), false);
  clock.t += 16;
  orient({ beta: 0, gamma: -20 });
  assert.ok(Math.abs(Input.steer()) < 0.15, "expiry drops the remote filter before the first local sample");
  for (let i = 0; i < 120; i++) {
    clock.t += 16;
    orient({ beta: 0, gamma: -20 });
    Input.steer();
  }
  assert.ok(Input.steer() < -0.35, "after expiry local tilt starts from fresh readings");
});

test("local gyro reacquires steering after a phone expires or disconnects", async () => {
  for (const disconnect of [false, true]) {
    const { Input, clock, sb } = bootInput();
    Input.setSteerMode("tilt");
    sb.DeviceOrientationEvent = {};
    let orient;
    sb.addEventListener = (kind, fn) => { if (kind === "deviceorientation") orient = fn; };
    await Input.requestGyro();
    clock.t = 16;
    orient({ beta: 0, gamma: -30 });
    for (let i = 0; i < 60; i++) {
      clock.t += 16;
      Input.remoteSample({ roll: 30 });
      orient({ beta: 0, gamma: -30 });
      Input.steer();
    }
    assert.ok(Input.steer() > 0.6, "the host sensor cannot overwrite the live phone's roll");
    if (disconnect) Input.remoteLost();
    else clock.t += 700;
    assert.equal(Input.steer(), 0, "attached local gyro must not claim the last phone sample");
    for (let i = 0; i < 120; i++) {
      clock.t += 16;
      orient({ beta: 0, gamma: -30 });
      Input.steer();
    }
    assert.ok(Input.tiltActive());
    assert.ok(Input.steer() < -0.6, "fresh local readings restore local tilt steering");
  }
});

test("the visor's films reach the phone as dash bits, only for a page that asked (#16174)", () => {
  let films = null;
  const { phone, frame, dash, session, Input } = pair({ films: () => films });
  dash.value = { state: "race", flags: PhonePad.DASH.otArmed | PhonePad.DASH.otOn };
  const bits = (n) => { films = n; for (let i = 0; i < 12; i++) frame(); return phone.huds.at(-1).flags; };
  const base = dash.value.flags, D = PhonePad.DASH;
  assert.equal(bits(null), base, "no visor in view");
  assert.equal(bits(3), base | D.tear);
  assert.equal(bits(0), base | D.tear | D.tearEmpty, "none left");
  assert.equal(bits(null), base, "the caller's own dash object is not written to");
  assert.equal(session.event("tearOff") !== false, true);
  for (let i = 0; i < 4; i++) frame();
  assert.equal(Input.consumeTearOff(), true, "the phone's press");
  assert.equal(Input.consumeTearOff(), false, "once");

  // A page from before TEAR clamps flags to 16 bits, so a higher bit would light every cue it has.
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 0 });
  padEnd.pump(0); hostEnd.pump(0);
  const got = [];
  padEnd.onMessage((channel, data) => { if (channel === NetTransport.STATE) got.push(hudFrom(data).flags); });
  const link = PhonePad.link(hostEnd, { input: bootInput().Input, pump: false, now: () => 0, films: () => 3, hud: () => dash.value });
  try {
    const old = JSON.parse(PhonePadCodec.encodeHello("pad", false, true, undefined, true));
    delete old.tear;
    padEnd.send(NetTransport.EVENT, JSON.stringify(old));
    link.pump(); padEnd.pump(0);
    assert.deepEqual(got, [base]);
  } finally { link.close(); }
});

test("the dash reaches the phone ~15 Hz on the unreliable channel and paints the wheel's LCD", () => {
  const { phone, frame, dash, link } = pair();
  frame();
  assert.equal(phone.huds.length, 0, "a sampler returning null sends nothing");
  dash.value = { gear: 5, kmh: 241, rpm: 0.8, lap: 2, laps: 10, pos: 3, cars: 20, ers: 0.4,
    flags: PhonePad.DASH.otArmed | PhonePad.DASH.xOpen, caution: 0, lastLapMs: 88123, state: "race", team: "#dc0000", grip: "spin" };
  for (let i = 0; i < 60; i++) frame();    // one second of frames
  assert.ok(phone.huds.length >= 12 && phone.huds.length <= 17, `about 15 dash packets a second, got ${phone.huds.length}`);
  assert.equal(phone.huds.at(-1).grip, "spin", "capability hello enables the host grip cue");
  const sent = link.stats().huds;
  assert.ok(sent >= phone.huds.length && sent - phone.huds.length <= 1, `sent ${sent}, received ${phone.huds.length} — the last one may still be on the wire`);
  const el = lcd();
  PhonePad.paintHud(el, phone.huds[phone.huds.length - 1]);
  assert.equal(el.gear.textContent, "5");
  assert.equal(el.speed.textContent, "241");
  assert.equal(el.lap.textContent, "LAP 2/10");
  assert.equal(el.pos.textContent, "P3/20");
  assert.equal(el.last.textContent, "LAST 1:28.123");
  assert.equal(el.ot.textContent, "OT READY");
  assert.equal(el.aero.textContent, "STRAIGHT MODE");
  assert.equal(el.flag.textContent, "");
  assert.equal(el.ers.style.width, "40%");
  assert.equal(el.leds.children.filter((s) => s.classes.has("on")).length, 12, "80% revs lights 12 of 15 LEDs");
  assert.ok(el.screen.classes.has("ot-ready") && el.screen.classes.has("x-open") && !el.screen.classes.has("idle"));
  assert.equal(el.team.style["--team"], "#dc0000", "the LCD tints with the team");
  // Neutral in the pit lane, a caution on track, the lights before the start.
  PhonePad.paintHud(el, { ...phone.huds[0], gear: 0, kmh: 0, rpm: 0.2, state: "menu", flags: 0 });
  assert.equal(el.gear.textContent, "N"); assert.equal(el.speed.textContent, "---"); assert.equal(el.flag.textContent, "MENU");
  assert.equal(el.leds.children.filter((s) => s.classes.has("on")).length, 0, "no rev lights out of the race");
  assert.ok(el.screen.classes.has("idle"));
  assert.ok(el.body.classes.has("menu"), "out of a race the page shows the MENU PAD");
  PhonePad.paintHud(el, { ...phone.huds[0], state: "race", flags: PhonePad.DASH.paused });
  assert.ok(el.body.classes.has("menu") && el.flag.textContent === "PAUSED", "paused inside a race: the pad, for the pause menu");
  PhonePad.paintHud(el, { ...phone.huds[0], state: "race", flags: 0 });
  assert.ok(!el.body.classes.has("menu"), "racing again: the wheel");
  PhonePad.paintHud(el, { ...phone.huds[0], state: "race", caution: 3 });
  assert.equal(el.flag.textContent, "SAFETY CAR"); assert.ok(el.screen.classes.has("caution"));
  PhonePad.paintHud(el, { ...phone.huds[0], state: "count", flags: PhonePad.DASH.timeTrial });
  assert.equal(el.flag.textContent, "LIGHTS"); assert.equal(el.lap.textContent, "TT"); assert.equal(el.pos.textContent, "");
  PhonePad.paintHud(el, { ...phone.huds[0], flags: PhonePad.DASH.retired });
  assert.equal(el.pos.textContent, "DNF");
});

test("a phone without HUD ordering keeps the previous packet shape", () => {
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 0 });
  padEnd.pump(0); hostEnd.pump(0);
  const received = [];
  padEnd.onMessage((channel, data) => { if (channel === NetTransport.STATE) received.push(JSON.parse(data)); });
  const { Input } = bootInput();
  const link = PhonePad.link(hostEnd, { input: Input, pump: false, now: () => 0,
    hud: () => ({ state: "race", surface: "camera" }) });
  try {
    padEnd.send(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, undefined, true));
    link.pump();
    padEnd.pump(0);
    assert.equal(received[0].length, 16, "a camera-compatible legacy peer still gets the original surface frame");
    assert.equal(hudFrom(JSON.stringify(received[0])).surface, "camera");
  } finally { link.close(); }
});

test("the LCD says Q / PRAC where the race HUD does, not a race position (R2-08)", () => {
  const D = PhonePad.DASH, el = lcd();
  const base = { gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 1, pos: 1, cars: 1, ers: 0.5, flags: 0, caution: 0, lastLapMs: 0, state: "race", team: "" };
  PhonePad.paintHud(el, base);
  assert.equal(el.pos.textContent, "P1/1", "a race still reads its position");
  PhonePad.paintHud(el, { ...base, flags: D.quali });
  assert.equal(el.pos.textContent, "Q");
  PhonePad.paintHud(el, { ...base, pos: 7, cars: 20, flags: D.practice });
  assert.equal(el.pos.textContent, "PRAC");
  PhonePad.paintHud(el, { ...base, flags: D.quali | D.retired });
  assert.equal(el.pos.textContent, "DNF", "a retirement outranks the session tag, as on the HUD");
  const back = hudFrom(PhonePadCodec.encodeHud({ ...base, flags: D.quali | D.practice }));
  assert.equal(back.flags, D.quali | D.practice, "the session bits survive the wire");
  const D2 = PhonePad.DASH;
  assert.equal(phonePadDash({ player, session: "quali" }, manual).flags & (D2.quali | D2.practice), D2.quali, "the sampler tags quali from the game's own state");
  assert.equal(phonePadDash({ player, practice: true }, manual).flags & (D2.quali | D2.practice), D2.practice, "…and practice");
  assert.equal(phonePadDash({ player, practice: true, timeTrial: true }, manual).flags & (D2.quali | D2.practice), 0, "a time trial is not a practice session");
});

test("the control modes reach the wheel's layout: no paddles on AUTO gears, no GAS zone on AUTO throttle, AERO greyed on AUTO or no zones", () => {
  const D = PhonePad.DASH, el = lcd();
  const base = { gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 5, pos: 2, cars: 20, ers: 0.5, flags: 0, caution: 0, lastLapMs: 0, state: "race", team: "" };
  PhonePad.paintHud(el, base);
  assert.deepEqual([...el.body.classes].sort(), [], "everything manual: no layout class");
  assert.equal(el.aero.textContent, "AERO");
  PhonePad.paintHud(el, { ...base, flags: D.gearsAuto | D.throttleAuto });
  assert.deepEqual([...el.body.classes].sort(), ["gears-auto", "throttle-auto"]);
  PhonePad.paintHud(el, { ...base, flags: D.aeroAuto | D.xOpen });
  assert.deepEqual([...el.body.classes].sort(), ["aero-auto"], "a mode change clears the classes it no longer needs");
  assert.equal(el.aero.textContent, "AUTO STRAIGHT");
  PhonePad.paintHud(el, { ...base, flags: D.aeroAuto });
  assert.equal(el.aero.textContent, "AERO AUTO");
  PhonePad.paintHud(el, { ...base, flags: D.aeroNone | D.xArmed });
  assert.deepEqual([...el.body.classes].sort(), ["aero-none"]);
  assert.equal(el.aero.textContent, "NO ZONES", "a circuit with no zones says so whatever the arming");
  const back = hudFrom(PhonePadCodec.encodeHud({ ...base, flags: D.gearsAuto | D.throttleAuto | D.aeroAuto | D.aeroNone }));
  assert.equal(back.flags, D.gearsAuto | D.throttleAuto | D.aeroAuto | D.aeroNone, "the mode bits survive the wire");
  const page = read("controller.html");
  for (const rule of ["body.gears-auto .shift", "body.gears-auto .tap { display: flex; }", "body.throttle-auto #gas", "body.aero-auto #b-aero, body.aero-none #b-aero"]) {
    assert.ok(page.includes(rule), `controller.html styles ${rule}`);
  }
  const modes = D.gearsAuto | D.throttleAuto | D.aeroAuto | D.aeroNone;
  assert.equal(phonePadDash({ player, raceAeroMode: "manual" }, manual).flags & modes, 0, "everything manual, zones present: no mode bit");
  assert.equal(phonePadDash({ player, raceAeroMode: "auto", aeroZones: [] }, { gearsManual: false, autoThrottle: true }).flags & modes, modes,
    "the sampler reads the game's own mode functions");
  assert.equal(phonePadDash({ player, raceAeroMode: "manual" }, { gearsManual: false, autoThrottle: false }).flags & modes, D.gearsAuto, "one mode at a time");
});

test("closing the link drops the pedals and the source at once and unhooks the haptics", () => {
  const { Input, phone, frame, link, session, closedCount } = pair();
  phone.thr = 1; phone.roll = 20;
  for (let i = 0; i < 30; i++) frame();
  assert.equal(Input.throttle(), true);
  session.close();
  frame(false);
  assert.equal(closedCount(), 1, "the desktop learned the phone left");
  assert.equal(Input.remoteActive(), false);
  assert.equal(Input.throttle(), false, "a dropped phone cannot hold the throttle open");
  assert.equal(Input.steer(), 0);
  assert.equal(link.stats().open, false);
  Input.vibrate(30);
  assert.equal(phone.buzz.length, 0, "no haptic is forwarded to a phone that is gone");
});

test("Input.reset() clears the remote command without disconnecting its next fresh sample", () => {
  const { Input, clock } = bootInput();
  clock.t = 1000;
  Input.remoteSample({ source: "xr", steer: 0.8, thr: 1, brk: 0, held: 1 });
  assert.equal(Input.steer(), 0.8);
  assert.equal(Input.throttle(), true);

  Input.reset();
  assert.equal(Input.remoteActive(), false, "reset invalidates the sample's freshness");
  assert.equal(Input.remoteSteers(), false);
  assert.equal(Input.steer(), 0, "reset releases a remote stick like every other steering source");
  assert.equal(Input.throttle(), false, "reset drops the held pedal like every other source");
  assert.equal(Input.lookingBack(), false, "reset drops remote held controls too");
  assert.equal(Input.debugState().remote.owner, "xr", "reset does not impersonate a transport disconnect");

  clock.t += 16;
  Input.remoteSample({ source: "xr", steer: -0.6, thr: 1, brk: 0, held: 0 });
  assert.equal(Input.steer(), -0.6, "the next fresh sample restores the still-connected remote");
  assert.equal(Input.throttle(), true);
  assert.equal(Input.remoteLost("phone"), false, "source-filtered remoteLost remains intact after reset");
  assert.equal(Input.steer(), -0.6);
  Input.remoteLost("xr");
  assert.equal(Input.steer(), 0, "the matching remoteLost path still drops steering");
});

test("the registered blur reset releases phone tilt until a fresh axis sample arrives", () => {
  const { Input, phone, frame, sb, hostEnd, link } = pair();
  phone.roll = 30; phone.thr = 1;
  for (let i = 0; i < 30; i++) frame();
  assert.ok(Input.steer() > 0.1, "the pre-blur roll has entered the tilt slew");

  sb.dispatchEvent({ type: "blur" });
  assert.equal(Input.remoteActive(), false);
  assert.equal(Input.steer(), 0, "the event callback cannot retain the pre-blur roll");
  assert.equal(Input.throttle(), false);

  const seq = link.stats().lastSeq;
  hostEnd._emit("message", NetTransport.STATE, PhonePadCodec.encodeSample({ seq, roll: -30, thr: 1, brk: 0, held: 0 }));
  hostEnd._emit("message", NetTransport.STATE, PhonePadCodec.encodeSample({ seq: seq - 1, roll: -30, thr: 1, brk: 0, held: 0 }));
  assert.equal(Input.remoteActive(), false, "duplicate and older packets stay rejected after reset");
  assert.equal(Input.steer(), 0);
  assert.equal(Input.throttle(), false);
  assert.equal(link.stats().stale, 2);

  phone.roll = 0; phone.thr = 0;
  frame();
  assert.equal(Input.remoteActive(), true, "the paired phone can resume on a fresh sample");
  assert.equal(Input.remoteSteers(), true, "zero is a present axis, not a missing sensor");
  assert.equal(Input.steer(), 0, "the fresh zero axis cannot inherit the pre-blur tilt");
});

test("menu pad: the phone's nav events land on the gamepad's menu seam (arrows, activate, back)", () => {
  const { Input, sb, keys } = bootInput();
  // No menu on top: a direction is a no-op, not a stray key into the race.
  assert.equal(Input.remoteEvent("navDown"), true); assert.deepEqual(keys, []);
  // A menu with nothing focused: the first press SEEDS focus (ArrowDown), as the pad's first press does.
  const btn = { tagName: "BUTTON", disabled: false, clicks: 0, click() { this.clicks++; }, matches: () => true,
    dispatchEvent: (e) => { keys.push("btn:" + (e.key || e.type)); return true; } };
  const layer = { tagName: "DIV", contains: (n) => n === btn, dispatchEvent: (e) => { keys.push("layer:" + e.type); return true; } };
  sb.MenuNav = { activeLayer: () => layer, FOCUSABLE: "button" };
  sb.UiLayers = { top: () => layer };
  Input.remoteEvent("navRight");
  assert.deepEqual(keys, ["doc:ArrowDown"], "seeded, not moved");
  sb.document.activeElement = btn;
  Input.remoteEvent("navRight"); Input.remoteEvent("navUp"); Input.remoteEvent("navLeft"); Input.remoteEvent("navDown");
  assert.deepEqual(keys.slice(1), ["btn:ArrowRight", "btn:ArrowUp", "btn:ArrowLeft", "btn:ArrowDown"], "arrows at the focused control");
  Input.remoteEvent("navSelect"); assert.equal(btn.clicks, 1, "SELECT clicks the focused control (a synthetic Enter would not)");
  Input.remoteEvent("navBack"); assert.equal(keys.at(-1), "btn:Escape", "BACK is Escape on a plain layer");
  layer.tagName = "DIALOG"; Input.remoteEvent("navBack"); assert.equal(keys.at(-1), "layer:cancel", "and the cancel seam on a <dialog>");
  assert.equal(Input.remoteEvent("navSideways"), false, "an unknown nav name is refused");
});

test("losing a standby phone or gamepad leaves the active driver in control", () => {
  const { Input, sb, clock, key, lostCount } = bootInput();
  const pad = { id: "DualSense", index: 0, connected: true, mapping: "standard", axes: [0.75, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  let pads = [pad];
  sb.navigator.getGamepads = () => pads;
  sb.UiLayers = { inRace: () => true, anyOpen: () => false, navOpen: () => false };
  clock.t = 1000;
  Input.remoteSample({ source: "phone", thr: 0, brk: 0, held: 0 });
  Input.poll();
  assert.ok(Input.steer() > 0.5, "the physical pad is driving");
  clock.t += 710;
  Input.poll();
  assert.equal(lostCount(), 0, "standby phone timeouts do not pause");

  pad.axes[0] = 0;
  Input.poll();
  Input.remoteSample({ source: "phone", steer: 0.75, thr: 1, brk: 0, held: 0 });
  pads = [];
  sb.dispatchEvent({ type: "gamepaddisconnected", gamepad: pad });
  assert.ok(Input.throttle(), "phone control survives the physical disconnect");
  assert.equal(lostCount(), 0, "standby gamepad removal does not pause");
  Input.poll();
  clock.t += 710;
  Input.poll();
  assert.equal(lostCount(), 1, "losing the active phone still pauses");

  key("ArrowLeft", true);
  Input.remoteSample({ source: "phone", thr: 0, brk: 0, held: 0 });
  Input.poll();
  clock.t += 710;
  Input.poll();
  assert.equal(lostCount(), 1, "a local keyboard driver can also survive standby phone loss");
});

// ---------------------------------------------------------------------------
// The phone page's wiring: pad() over a mini DOM, connected through injected
// signalling onto the loopback wire, so a pointer on the fake GAS zone and a
// press on the fake paddle are what reach the desktop's Input.
// ---------------------------------------------------------------------------

function fakeEl() {
  const listeners = {};
  const el = {
    children: [], append(...nodes) { this.children.push(...nodes); },
    attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    textContent: "", disabled: false, value: "", style: { setProperty(k, v) { this[k] = v; } },
    classes: new Set(),
    addEventListener(t, f) { (listeners[t] ||= []).push(f); },
    dispatch(t, ev) { for (const f of listeners[t] || []) f(Object.assign({ preventDefault() {}, pointerId: 1, pointerType: "touch" }, ev)); },
    setPointerCapture() {},
    getBoundingClientRect: () => ({ top: 100, height: 200, left: 0, width: 100 }),
  };
  el.classList = { add: (c) => el.classes.add(c), remove: (c) => el.classes.delete(c), toggle: (c, on) => (on ? el.classes.add(c) : el.classes.delete(c)) };
  return el;
}

test("phone pedals use the selected response independently, and carry it across a pedal handoff", () => {
  const oldDoc = globalThis.document, events = {}, dom = { gas: fakeEl(), brake: fakeEl() };
  dom.gas.getBoundingClientRect = () => ({ left: 100, right: 190, top: 0, bottom: 200 });
  dom.brake.getBoundingClientRect = () => ({ left: 0, right: 90, top: 0, bottom: 200 });
  globalThis.document = { addEventListener(type, fn) { (events[type] ||= []).push(fn); }, elementFromPoint: x => x < 91 ? dom.brake : dom.gas };
  let ctl;
  try {
    ctl = PhonePad.pad(dom);
    const gas = (type, x, y, pointerId = 7) => dom.gas.dispatch(type, { pointerId, clientX: x, clientY: y });
    gas("pointerdown", 120, 100);
    gas("pointermove", 60, 100);
    assert.equal(ctl.state().brk, 0, "fresh profiles keep their legacy capture when dragging across the other pedal");
    assert.equal(ctl.state().thr, 1);
    gas("pointerup", 60, 100);
    PedalTravel.setButtonProfile("gas", { press: "progressive", travel: 40 });
    assert.equal(dom.gas.attrs["data-touch-response"], undefined, "progressive Gas leaves the idle face clear");
    assert.equal(dom.brake.attrs["data-touch-response"], undefined);
    PedalTravel.setButtonProfile("gas", { feedback: false, slideCurve: "fine" });
    assert.equal(dom.gas.attrs["data-touch-response"], undefined);
    PedalTravel.setButtonProfile("brake", { slide: "ease" });
    gas("pointerdown", 120, 100);
    assert.equal(ctl.state().thr, PedalTravel.MIN);
    assert.ok(dom.gas.classes.has("feedback-off"));
    gas("pointermove", 132, 116);
    assert.ok(Math.abs(ctl.state().thr - 0.34) < 1e-10, "half of the slide distance builds a quarter of the remaining throttle");
    gas("pointermove", 144, 132);
    assert.equal(ctl.state().thr, 1, "40 pixels diagonally gives full throttle");
    gas("pointermove", 120, 100);
    assert.equal(ctl.state().thr, PedalTravel.MIN, "returning to touchdown eases throttle");
    gas("pointermove", 60, 100);
    assert.equal(ctl.state().thr, 0);
    assert.equal(ctl.state().brk, PedalTravel.MIN, "brake crossover has its own response");
    gas("pointermove", 20, 100);
    assert.equal(ctl.state().brk, 1);
    gas("pointermove", 20, 99);
    assert.equal(ctl.state().brk, 1, "after Ease, a small move keeps full input");
    gas("pointermove", 20, 43);
    assert.equal(ctl.state().brk, 0.5, "then the destination has its regular pedal travel");
    for (const fn of events.pointercancel) fn({ pointerId: 7 });
    assert.equal(ctl.state().brk, 0);
    dom.brake.dispatch("pointerdown", { clientX: 20, clientY: 100 });
    assert.equal(ctl.state().brk, 1, "fresh brake press keeps its independent instant style");
    assert.ok(!dom.brake.classes.has("feedback-off"));
    dom.brake.dispatch("pointerup", { clientX: 20, clientY: 100 });
    PedalTravel.setButtonProfile("brake", { slide: "response", start: 40, direction: "up", slideCurve: "fine", travel: 40 });
    gas("pointerdown", 120, 100);
    gas("pointermove", 60, 100);
    assert.equal(ctl.state().brk, 0.4, "Use Button Response starts at the destination pressure");
    gas("pointermove", 60, 68);
    assert.ok(Math.abs(ctl.state().brk - 0.15) < 1e-10, "uses the destination direction and curve after crossing");
  } finally {
    ctl?.cancel(); PedalTravel.resetButtonProfile("gas"); PedalTravel.resetButtonProfile("brake");
    if (oldDoc === undefined) delete globalThis.document; else globalThis.document = oldDoc;
  }
});

test("paired phones receive grip feedback only on the pedal reported by the host", () => {
  const dom = { gas: fakeEl(), brake: fakeEl() };
  const state = { state: "race", flags: 0, grip: "spin" };
  assert.equal(JSON.parse(PhonePadCodec.encodeHud(state)).length, 14, "legacy phones keep the original dash format");
  for (const grip of ["spin", "slip", "lock", ""]) {
    const packet = hudFrom(PhonePadCodec.encodeHud({ ...state, grip }, true));
    PhonePad.paintHud(dom, packet);
    assert.equal(dom.gas.classes.has("grip-cue"), grip === "spin" || grip === "slip");
    assert.equal(dom.brake.classes.has("grip-cue"), grip === "lock");
  }
  PhonePad.paintHud(dom, { ...state, flags: PhonePad.DASH.paused });
  assert.ok(!dom.gas.classes.has("grip-cue"));
});

test("pad(): GAS and BRAKE keep the strongest contact and clear travel on release or blur", () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const docListeners = {}, winListeners = {};
  globalThis.document = { hidden: false, addEventListener(t, f) { (docListeners[t] ||= []).push(f); } };
  globalThis.window = { addEventListener(t, f) { (winListeners[t] ||= []).push(f); } };
  const fire = (listeners, t, e = {}) => { for (const f of listeners[t] || []) f(e); };
  let ctl;
  try {
    const dom = { gas: fakeEl(), brake: fakeEl() };
    ctl = PhonePad.pad(dom);
    for (const [name, stateKey] of [["gas", "thr"], ["brake", "brk"]]) {
      const pedal = dom[name];
      const contact = (t, pointerId, clientY = 200) => pedal.dispatch(t, { pointerId, clientY });
      const value = (expected, reason) => {
        assert.equal(ctl.state()[stateKey], expected, name + ": " + reason);
        assert.equal(pedal.style["--travel"], expected.toFixed(2), name + ": fill matches transmitted travel");
      };
      contact("pointerdown", 11);
      contact("pointerdown", 12);
      contact("pointermove", 12, 98);
      value(1, "an eased second finger cannot override the full first finger");
      contact("pointerup", 12);
      value(1, "releasing the eased finger preserves full travel");
      contact("pointerdown", 12);
      contact("pointermove", 11, 98);
      value(1, "the later full finger also wins over an eased first finger");
      fire(docListeners, "pointerup", { pointerId: 12 });
      value(0.12, "document release restores the surviving eased contact");
      contact("pointercancel", 11);
      value(0, "last cancellation clears the pedal");
      assert.ok(!pedal.classes.has("on"));
      contact("pointerdown", 21);
      contact("pointerdown", 22);
      fire(winListeners, "blur");
      value(0, "blur clears both contacts and the fill");
      contact("pointermove", 21, 200);
      value(0, "a stale pointer cannot reactivate after blur");
      contact("pointerdown", 23);
      contact("pointermove", 23, 98);
      value(0.12, "a new single contact retains analog travel");
      fire(docListeners, "touchend", { touches: [] });
      value(0, "the all-fingers-up fallback clears travel");
    }
  } finally {
    if (ctl) ctl.cancel();
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
});

test("the phone controller accepts a full private relay token and explains an incomplete one", async () => {
  const dom = { codeIn: fakeEl(), status: fakeEl() };
  dom.codeIn.maxLength = 8;
  const page = PhonePad.pad(dom, { deps: { privateRelay: () => true, normalise: (c) => c, valid: () => false } });
  assert.equal(dom.codeIn.maxLength, 32);
  assert.equal(dom.codeIn.placeholder, "PRIVATE ROOM TOKEN");
  assert.equal((await page.connect("ABC123")).error, "bad_code");
  assert.match(dom.status.textContent, /full 32-character token/);
});

test("a fresh phone learns the private Worker only on CONNECT, with its token confined to the fragment", async () => {
  const secret = "ABCDEFGH23456789ABCDEFGH23456789";
  const endpoint = "https://relay.test/custom/base";
  const url = PhonePad.padUrl(secret, "https://game.test/index.html", endpoint);
  const parsed = new URL(url);
  assert.equal(parsed.search, ""); assert.equal(parsed.pathname, "/controller.html");
  assert.equal(parsed.hash, "#pad=" + secret + "&relay=" + encodeURIComponent(endpoint));
  let selected = null;
  const calls = [], swaps = [];
  const dom = { codeIn: fakeEl(), status: fakeEl() };
  const ctl = PhonePad.pad(dom, { href: url, deps: {
    privateRelay: () => !!selected,
    setSessionUrl(value) { calls.push(value); selected = value; return true; },
    normalise: (c) => c, valid: (c) => !!selected && c.length === 32,
    prefetchIce: async () => null, rtc: () => ({ close() {} }),
    swap: async (o) => { swaps.push({ code: o.code, endpoint: selected }); return { ok: false, error: "expired" }; },
  } });
  assert.equal(dom.codeIn.value, secret); assert.equal(dom.codeIn.maxLength, 32);
  assert.deepEqual(calls, [], "opening a QR URL must not change relay configuration");
  await ctl.connect(dom.codeIn.value);
  assert.deepEqual(calls, [endpoint]);
  assert.deepEqual(swaps, [{ code: secret, endpoint }]);
});

test("public QR clears a previous private document override, while invalid relay metadata makes no network request", async () => {
  for (const relay of [null, "http://remote.test", "https://u:p@relay.test", "https://relay.test/?secret=x", "https://relay.test/#x", "%E0%A4%A"]) {
    let selected = "https://previous.test", changes = 0, network = 0;
    const href = "https://game.test/controller.html#pad=ABC234" + (relay === null ? "" : "&relay=" + encodeURIComponent(relay));
    const ctl = PhonePad.pad({ codeIn: fakeEl(), status: fakeEl() }, { href, deps: {
      privateRelay: () => !!selected, setSessionUrl(value) { selected = value; changes++; return true; },
      normalise: (c) => c, valid: (c) => !selected && c.length === 6,
      prefetchIce: async () => { network++; }, rtc: () => null,
    } });
    assert.equal(changes, 0);
    const result = await ctl.connect("ABC234");
    assert.equal(changes, relay === null ? 1 : 0);
    assert.equal(network, relay === null ? 1 : 0);
    assert.equal(result.error, relay === null ? "no_transport" : "bad_relay");
  }
  assert.throws(() => PhonePad.padUrl("ABC234", "https://game.test/", "http://remote.test"), /Invalid private pairing/);
});

test("the phone can cancel a pending connection and keep its code for retry", async () => {
  const dom = { status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), stopConnect: fakeEl() };
  dom.stopConnect.hidden = true;
  dom.codeIn.value = "ABC234";
  let finishPrefetch, transports = 0;
  const prefetch = new Promise((resolve) => { finishPrefetch = resolve; });
  const ctl = PhonePad.pad(dom, { deps: {
    privateRelay: () => false, normalise: (code) => code, valid: () => true,
    prefetchIce: () => prefetch, rtc: () => { transports++; return null; },
  } });
  dom.codeIn.value = "ABC234";
  const pending = ctl.connect(dom.codeIn.value);
  assert.equal(dom.stopConnect.hidden, false);
  assert.equal(dom.stopConnect.textContent, "CANCEL PAIRING");
  assert.equal(dom.connect.hidden, true);
  dom.stopConnect.dispatch("click");
  finishPrefetch();
  assert.equal((await pending).error, "cancelled");
  assert.equal(transports, 0);
  assert.equal(dom.stopConnect.hidden, true);
  assert.equal(dom.connect.hidden, false);
  assert.equal(dom.codeIn.value, "ABC234");
  assert.match(dom.status.textContent, /Pairing cancelled/);
  assert.equal((await ctl.connect(dom.codeIn.value)).error, "no_transport");
  assert.equal(transports, 1, "a fresh attempt can use the same code");
});

test("pad(): the page's pedals, paddles and LCD are wired through to the wire and back", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const dash = { value: { gear: 7, kmh: 301, rpm: 0.95, lap: 9, laps: 9, pos: 1, cars: 20, ers: 0.1, flags: PhonePad.DASH.redline, caution: 0, lastLapMs: 0, state: "race", team: "#0b0e10" } };
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => dash.value });
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
    center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
  dom.buttons.overtake = [fakeEl(), fakeEl()];   // OT lives on the grip AND the face
  dom.stick = fakeEl(); dom.nub = fakeEl();
  dom.arrows = { navUp: fakeEl(), navDown: fakeEl(), navLeft: fakeEl(), navRight: fakeEl() };
  const seen = [];
  const timers = fakeTimers();
  const ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
    rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
    // The courier, stood in for: hand the page an "offer", take its answer.
    swap: async (o) => { seen.push("swap:" + o.code); const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
    acceptInvite: async (t, invite) => { seen.push("accept:" + invite); return { ok: true, code: "ANSWER" }; },
  } });
  assert.match(dom.status.textContent, /room code/i, "the page asks for a code when the URL carries none");
  const bad = await ctl.connect("nope");
  assert.equal(bad.error, "bad_code"); assert.ok(dom.status.classes.has("bad"));
  const ok = await ctl.connect("abc234");
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(seen, ["swap:ABC234", "accept:OFFER"], "the code is normalised, the offer answered");
  assert.ok(ctl.state().linked && dom.body.classes.has("awaiting") && !dom.body.classes.has("linked"),
    "the channel is open, but no wheel until the game's first dash says which surface it wants");
  const frame = () => { clock.t += STEP; ctl.pump(); link.pump(); desk.Input.steer(); };
  frame(); frame();
  assert.ok(dom.body.classes.has("linked") && !dom.body.classes.has("awaiting"), "the first dash shows the wheel");
  // GAS: STAMP THEN EASE, the game's own touch pedals' gesture (hold-buttons.js wireHold).
  // RE-PINNED DELIBERATELY (R3-PHONE-2): this used to assert "a thumb 2/3 down the zone is
  // 2/3 travel" — an absolute mapping that gave a thumb aimed at a ~150 px pedal's label half
  // a brake while the pedal painted full (scratch/hunt3-phone/pad-pedal-travel.mjs: brk 0.30–0.50
  // in the upper half before, 1.00 everywhere after). Now a touch ANYWHERE is full travel, and a
  // slide up from the landing point eases it: 12 px slop, then 90 px to the 0.12 floor.
  dom.gas.dispatch("pointerdown", { clientY: 100 + 200 * 0.1 });   // the pedal's top edge
  for (let i = 0; i < 3; i++) frame();
  assert.ok(desk.Input.throttle(), "GAS reaches throttle()");
  assert.equal(desk.Input.throttleLevel(), 1, "a stamp near the top edge is full travel, not 0.3");
  assert.equal(dom.gas.style["--travel"], "1.00", "the fill shows the travel it sends");
  dom.gas.dispatch("pointermove", { clientY: 100 + 200 * 0.1 - 45 });   // slid 45 px up
  for (let i = 0; i < 3; i++) frame();
  const eased = 1 - (45 - 12) / 90;
  assert.equal(desk.Input.throttleLevel(), Number(eased.toFixed(2)), "the host matches the painted pedal");
  assert.equal(dom.gas.style["--travel"], eased.toFixed(2));
  dom.gas.dispatch("pointermove", { clientY: 100 + 200 * 0.1 + 60 });   // back down past the landing point: full again
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.throttleLevel(), 1);
  dom.gas.dispatch("pointermove", { clientY: -500 });   // dragged far off the top: the floor, not a release
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.throttleLevel(), 0.12, "the host keeps the profile floor");
  assert.ok(dom.gas.classes.has("on"));
  dom.gas.dispatch("pointerup", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.throttle(), false); assert.ok(!dom.gas.classes.has("on"));
  // The paddle: an edge on the DOWN, once.
  dom.buttons.shiftUp.dispatch("pointerdown", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeShiftUp(), true); assert.equal(desk.Input.consumeShiftUp(), false);
  dom.center.dispatch("pointerdown", {});
  for (let i = 0; i < 3; i++) frame();   // CENTRE TILT → Input.calibrate() on the desktop (no throw, no edge)
  dom.buttons.overtake[1].dispatch("pointerdown", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeOvertake(), true, "the second OT button (the grip's) fires the same edge");
  // PRESS MODE TOGGLE (#6365): both OT buttons stay lit after the lift while the HOST reports OT on.
  dom.buttons.overtake[1].dispatch("pointerup", {});
  dash.value = { ...dash.value, flags: dash.value.flags | PhonePad.DASH.otOn };
  timers.advance(700); clock.t += 700;
  for (let i = 0; i < 6; i++) frame();
  assert.ok(dom.buttons.overtake.every(b => b.classes.has("on") && b.attrs["aria-pressed"] === "true"), "latched OT keeps its colour off the finger");
  dash.value = { ...dash.value, flags: dash.value.flags & ~PhonePad.DASH.otOn };
  for (let i = 0; i < 6; i++) frame();
  assert.ok(dom.buttons.overtake.every(b => !b.classes.has("on") && b.attrs["aria-pressed"] === "false"), "the host ending OT returns both to idle");
  // CAM (#6271): a tap cycles on the lift; held 340 ms it opens the game's full camera picker.
  dom.buttons.camera.dispatch("pointerdown", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeCameraCycle(), false, "CAM waits for the lift to know tap from hold");
  dom.buttons.camera.dispatch("pointerup", { type: "pointerup" });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeCameraCycle(), true, "a tap cycles");
  dom.buttons.camera.dispatch("pointerdown", {});
  timers.advance(340); for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeCameraMenu(), true, "a held CAM opens the picker while the thumb is still down");
  dom.buttons.camera.dispatch("pointerup", { type: "pointerup" });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeCameraCycle(), false, "and its lift cycles nothing");
  dom.buttons.camera.dispatch("pointerdown", {}); dom.buttons.camera.dispatch("pointercancel", { type: "pointercancel" });
  timers.advance(1000); for (let i = 0; i < 3; i++) frame();
  assert.equal(desk.Input.consumeCameraCycle() || desk.Input.consumeCameraMenu(), false, "a cancelled touch is neither");
  assert.equal(timers.pending(), 0, "and leaves no timer");
  // MENU PAD: a held direction repeats at a keyboard's cadence (380 ms, then every 110 ms); the release stops it.
  const e0 = link.stats().events;
  dom.buttons.navDown.dispatch("pointerdown", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, e0 + 1, "one edge on the down");
  timers.advance(379); for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, e0 + 1, "nothing before the delay");
  timers.advance(1); timers.advance(220); for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, e0 + 3, "then two repeats in 220 ms");
  dom.buttons.navDown.dispatch("pointerup", {});
  timers.advance(1000); for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, e0 + 3, "released: no more"); assert.equal(timers.pending(), 0, "and no timer left behind");
  dom.buttons.navSelect.dispatch("pointerdown", {}); dom.buttons.navSelect.dispatch("pointerup", {});
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, e0 + 4, "SELECT is one edge"); assert.equal(timers.pending(), 0, "and never repeats");
  // THE MENU STICK: one disc (fakeEl's box: centre 50,200, radius 50). A tap
  // on an edge is that arrow at once; a drag turns to another; the middle is
  // dead; the arrow under the live direction lights; release stops the repeat.
  const s0 = link.stats().events;
  dom.stick.dispatch("pointerdown", { clientX: 50, clientY: 205 });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0, "a thumb in the middle fires nothing");
  dom.stick.dispatch("pointermove", { clientX: 50, clientY: 110 });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0 + 1, "dragged up: one navUp");
  assert.ok(dom.arrows.navUp.classes.has("on") && dom.stick.classes.has("on"), "the up arrow lights");
  assert.match(dom.nub.style.transform, /^translate\(0\.0px,-27\.5px\)$/, "the nub follows, clamped to 55 % of the radius");
  dom.stick.dispatch("pointermove", { clientX: 60, clientY: 150 });   // still mostly up: no flicker
  dom.stick.dispatch("pointermove", { clientX: 95, clientY: 195 });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0 + 2, "turned right: one navRight, and no second navUp");
  assert.ok(dom.arrows.navRight.classes.has("on") && !dom.arrows.navUp.classes.has("on"));
  timers.advance(380); timers.advance(110); for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0 + 3, "held right repeats like a key");
  dom.stick.dispatch("pointerup", {});
  timers.advance(1000); for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0 + 3, "released: nothing more");
  assert.equal(timers.pending(), 0, "and no timer left behind");
  assert.equal(dom.nub.style.transform, "", "the nub springs home");
  assert.ok(!dom.arrows.navRight.classes.has("on") && !dom.stick.classes.has("on"));
  dom.stick.dispatch("pointerdown", { clientX: 5, clientY: 200 });
  for (let i = 0; i < 3; i++) frame();
  assert.equal(link.stats().events, s0 + 4, "a tap on the left edge is navLeft at once");
  dom.stick.dispatch("pointerup", {});
  // Tilt: setRoll() stands in for the sensor; the rim turns, the desktop steers.
  ctl.setRoll(30);
  for (let i = 0; i < 60; i++) { frame(); ctl.setRoll(30); }
  assert.equal(dom.rim.style.transform, "rotate(18.0deg)", "the rim leans at 0.6 of the roll");
  ctl.setRoll(80); assert.equal(dom.rim.style.transform, "rotate(25.0deg)", "and never past 25°");
  ctl.setRoll(30);
  assert.ok(desk.Input.steer() > 0.6, `the phone's 30° steers, got ${desk.Input.steer()}`);
  // The dash came back and painted the LCD: gear 7, redline, one LED short of all fifteen.
  assert.equal(dom.hud.gear.textContent, "7");
  assert.equal(dom.hud.speed.textContent, "301");
  assert.equal(dom.hud.lap.textContent, "LAP 9/9");
  assert.equal(dom.hud.pos.textContent, "P1/20");
  assert.ok(dom.hud.screen.classes.has("redline"));
  assert.equal(dom.hud.leds.children.filter((s) => s.classes.has("on")).length, 14);
  assert.equal(dom.hud.team.style["--team"], "#0b0e10");
  assert.ok(ctl.state().stats.huds > 5, "dash packets counted on the phone");
  // The desktop drops the link: the wheel goes back to the pairing screen.
  link.close();
  frame();
  assert.equal(ctl.state().linked, false); assert.ok(!dom.body.classes.has("linked"));
  assert.match(dom.status.textContent, /Disconnected/);
  assert.equal(dom.connect.disabled, false, "CONNECT is offered again");
});

test("#6372 × #6334: a HOLD button held into Pause is switched off on Resume, and the next press is not inverted", async () => {
  const desk = bootInput();
  const layers = { open: false };
  desk.sb.UiLayers = { inRace: () => true, anyOpen: () => layers.open, navOpen: () => layers.open, top: () => null };
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(5) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  let boostOn = false;   // the host's BOOST, flipped by each edge it accepts (game.js consumeBoostToggle)
  const hud = () => ({ gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 5, pos: 1, cars: 2, ers: 0.5, flags: boostOn ? PhonePad.DASH.boost : 0,
    caution: 0, lastLapMs: 0, state: "race", surface: layers.open ? "menu" : "drive", team: "" });
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud });
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
    center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
  PedalTravel.setButtonProfile("boost", { latch: "hold" });
  let ctl;
  try {
    ctl = PhonePad.pad(dom, { now: () => clock.t, timers: fakeTimers(), deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    const frames = (n) => { for (let i = 0; i < n; i++) { clock.t += 70; ctl.pump(); link.pump(); desk.Input.poll(); if (desk.Input.consumeBoostToggle()) boostOn = !boostOn; } };
    frames(4);
    assert.ok(dom.body.classes.has("linked"), "the wheel is up");
    dom.buttons.boost.dispatch("pointerdown", {});
    frames(4);
    assert.equal(boostOn, true, "HOLD: the press switches BOOST on");

    layers.open = true;   // Pause with the thumb still on BOOST: the phone flips to the menu pad and lets go
    frames(12);
    assert.equal(boostOn, true, "the host drops driving edges under the pause card (input.js remoteEvent)");

    layers.open = false; desk.Input.invalidateRemoteDrive();   // Resume (game.js setPaused)
    frames(6);
    assert.equal(boostOn, false, "back on the wheel with no finger on it: the owed lift switches BOOST off");
    dom.buttons.boost.dispatch("pointerdown", {});
    frames(4);
    assert.equal(boostOn, true, "the first press after Resume switches it ON, not off");
    dom.buttons.boost.dispatch("pointerup", {});
    frames(4);
    assert.equal(boostOn, false, "and its lift switches it off");
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("boost"); }
});

test("#8170: HOLD-mode latch buttons release after keyboard, semantic click, blur, or unlink", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(7) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const timers = fakeTimers();
  let boostOn = false;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => ({ gear: 1, kmh: 50, rpm: 0.4, lap: 1, laps: 3, pos: 1, cars: 2, ers: 1, flags: boostOn ? PhonePad.DASH.boost : 0,
    caution: 0, lastLapMs: 0, state: "race", surface: "drive", team: "" }) });
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
    center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
  PedalTravel.setButtonProfile("boost", { latch: "hold" });
  PedalTravel.setButtonProfile("overtake", { latch: "toggle" });
  let ctl;
  const frames = (n) => { for (let i = 0; i < n; i++) { clock.t += 70; ctl.pump(); link.pump(); desk.Input.poll(); if (desk.Input.consumeBoostToggle()) boostOn = !boostOn; } };
  try {
    ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    frames(4);
    dom.buttons.boost.dispatch("keydown", { key: " " });
    frames(2);
    assert.equal(boostOn, true, "keyboard down switches HOLD BOOST on");
    dom.buttons.boost.dispatch("keydown", { key: "Enter" });
    dom.buttons.boost.dispatch("keyup", { key: " " });
    assert.equal(boostOn, true, "a second held key does not release the latch");
    dom.buttons.boost.dispatch("keyup", { key: "Enter" });
    frames(2);
    assert.equal(boostOn, false, "keyboard up switches HOLD BOOST off");
    dom.buttons.boost.dispatch("keydown", { key: "Enter" });
    frames(2);
    assert.equal(boostOn, true);
    dom.buttons.boost.dispatch("blur");
    frames(2);
    assert.equal(boostOn, false, "blur releases a keyboard hold");
    dom.buttons.boost.dispatch("keyup", { key: "Enter" });
    frames(2);
    assert.equal(boostOn, false);
    dom.buttons.boost.dispatch("click", { detail: 0 });
    frames(2);
    assert.equal(boostOn, true, "semantic click (detail 0) switches HOLD BOOST on");
    timers.advance(80);
    frames(2);
    assert.equal(boostOn, false, "the semantic pulse always ends with a release");
    dom.buttons.boost.dispatch("pointerdown", { pointerId: 3 });
    frames(2);
    assert.equal(boostOn, true, "touch down still switches HOLD BOOST on");
    dom.buttons.boost.dispatch("pointerup", { pointerId: 3 });
    frames(2);
    assert.equal(boostOn, false, "touch lift still switches HOLD BOOST off");
    dom.buttons.overtake.dispatch("click", { detail: 0 });
    frames(2);
    assert.equal(desk.Input.consumeOvertake(), true, "TOGGLE still flips once on semantic click");
    dom.buttons.boost.dispatch("click", { detail: 0 });
    frames(2);
    assert.equal(boostOn, true, "semantic ON before the pulse ends");
    timers.advance(80);
    frames(2);
    assert.equal(boostOn, false, "the bounded pulse always ends with a release while linked");
    dom.buttons.boost.dispatch("click", { detail: 0 });
    frames(2);
    assert.equal(boostOn, true);
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("boost"); PedalTravel.resetButtonProfile("overtake"); }
});
test("#15451: blur inside a semantic HOLD BOOST pulse releases it, and the next pulse still works", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(7) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const timers = fakeTimers();
  let boostOn = false;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => ({ gear: 1, kmh: 50, rpm: 0.4, lap: 1, laps: 3, pos: 1, cars: 2, ers: 1, flags: boostOn ? PhonePad.DASH.boost : 0,
    caution: 0, lastLapMs: 0, state: "race", surface: "drive", team: "" }) });
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
    center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
  PedalTravel.setButtonProfile("boost", { latch: "hold" });
  let ctl;
  const frames = (n) => { for (let i = 0; i < n; i++) { clock.t += 70; ctl.pump(); link.pump(); desk.Input.poll(); if (desk.Input.consumeBoostToggle()) boostOn = !boostOn; } };
  try {
    ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    frames(4);
    const boost = dom.buttons.boost;
    // seen: frames the host gets between the click and the blur (0 = both edges in one batch).
    for (const seen of [0, 1, 3]) {
      boost.dispatch("click", { detail: 0 });
      frames(seen);
      timers.advance(20);
      if (seen) assert.equal(boostOn, true, "the pulse is on");
      boost.dispatch("blur");
      frames(4);
      assert.equal(boostOn, false, `blur inside the pulse releases BOOST (${seen} frames seen)`);
      timers.advance(60);
      frames(12);
      assert.equal(boostOn, false, "the cancelled timer owes no second edge");
      boost.dispatch("click", { detail: 0 });
      frames(2);
      assert.equal(boostOn, true, "the next activation switches it on");
      timers.advance(80);
      frames(4);
      assert.equal(boostOn, false, "and its own pulse switches it off");
    }
    // A finger that took over the pulse keeps BOOST through the blur; its lift ends it.
    boost.dispatch("click", { detail: 0 });
    frames(2);
    boost.dispatch("pointerdown", { pointerId: 5 });
    boost.dispatch("blur");
    frames(4);
    assert.equal(boostOn, true, "a held finger outlives the blur");
    boost.dispatch("pointerup", { pointerId: 5 });
    frames(4);
    assert.equal(boostOn, false, "the lift releases it");
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("boost"); }
});
test("#8170: a semantic pulse cleared on unlink cannot fire again after the link drops", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(9) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const timers = fakeTimers();
  let boostOn = false;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => ({ gear: 1, kmh: 50, rpm: 0.4, lap: 1, laps: 3, pos: 1, cars: 2, ers: 1, flags: boostOn ? PhonePad.DASH.boost : 0,
    caution: 0, lastLapMs: 0, state: "race", surface: "drive", team: "" }) });
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
    center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
  PedalTravel.setButtonProfile("boost", { latch: "hold" });
  let ctl;
  const frames = (n) => { for (let i = 0; i < n; i++) { clock.t += 70; ctl.pump(); link.pump(); desk.Input.poll(); if (desk.Input.consumeBoostToggle()) boostOn = !boostOn; } };
  try {
    ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    await ctl.connect("abc234");
    frames(4);
    dom.buttons.boost.dispatch("click", { detail: 0 });
    frames(2);
    const onBeforeDrop = boostOn;
    padEnd.close("failed");
    frames(2);
    timers.advance(200);
    frames(2);
    assert.equal(boostOn, onBeforeDrop, "a cleared pulse cannot toggle BOOST after unlink");
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("boost"); PedalTravel.resetButtonProfile("overtake"); }
});

test("pad(): a lost lift on the menu stick or a held arrow is caught by the all-fingers-up / hidden nets (hunt3 7-F5)", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => null });
  const docL = {}, touchOpts = {};
  const hadDoc = Object.prototype.hasOwnProperty.call(globalThis, "document");
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false, visibilityState: "visible",
    addEventListener(t, f, opts) {
      (docL[t] ||= []).push(f);
      if (t === "touchend" || t === "touchcancel") touchOpts[t] = opts;
    },
  };
  try {
    const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(),
      center: fakeEl(), rim: fakeEl(), buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])), hud: lcd() };
    dom.stick = fakeEl(); dom.nub = fakeEl();
    dom.arrows = { navUp: fakeEl(), navDown: fakeEl(), navLeft: fakeEl(), navRight: fakeEl() };
    const timers = fakeTimers();
    const ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    assert.deepEqual(touchOpts.touchend, { capture: true, passive: true }, "touchend release net is passive (no scroll/tap latency)");
    assert.deepEqual(touchOpts.touchcancel, { capture: true, passive: true }, "touchcancel release net is passive");
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    const frame = () => { clock.t += STEP; ctl.pump(); link.pump(); };
    const fire = (t, ev) => { for (const f of docL[t] || []) f(ev); };
    // The stick held right; its pointerup is lost, then the last finger lifts.
    dom.stick.dispatch("pointerdown", { clientX: 95, clientY: 200 });
    for (let i = 0; i < 3; i++) frame();
    const s0 = link.stats().events;
    fire("touchend", { touches: [] });
    timers.advance(1000); for (let i = 0; i < 3; i++) frame();
    assert.equal(link.stats().events, s0, "no repeat after every finger is up");
    assert.equal(timers.pending(), 0, "and no timer left behind");
    assert.ok(!dom.stick.classes.has("on") && !dom.arrows.navRight.classes.has("on"), "the stick and its arrow go dark");
    dom.stick.dispatch("pointerdown", { pointerId: 2, clientX: 5, clientY: 200 });
    for (let i = 0; i < 3; i++) frame();
    assert.equal(link.stats().events, s0 + 1, "the stick takes the next press (its pointer slot was freed)");
    dom.stick.dispatch("pointerup", { pointerId: 2 });
    // A held D-pad arrow; the page is hidden (a call, the lock button) with no pointercancel.
    dom.buttons.navDown.dispatch("pointerdown", {});
    for (let i = 0; i < 3; i++) frame();
    const a0 = link.stats().events;
    globalThis.document.hidden = true;
    fire("visibilitychange", {});
    timers.advance(1000); for (let i = 0; i < 3; i++) frame();
    assert.equal(link.stats().events, a0, "a hidden page stops the arrow's repeat");
    assert.equal(timers.pending(), 0);
    assert.ok(!dom.buttons.navDown.classes.has("on"));
    link.close(); frame();
  } finally {
    if (hadDoc) globalThis.document = prevDoc; else delete globalThis.document;
  }
});

test("pad(): a second finger on a held D-pad arrow does not stop the first (hunt input-touch)", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(11) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: () => null });
  const hadDoc = Object.prototype.hasOwnProperty.call(globalThis, "document");
  const prevDoc = globalThis.document;
  globalThis.document = { hidden: false, visibilityState: "visible", addEventListener() {} };
  try {
    const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(),
      buttons: Object.fromEntries(PhonePadCodec.EVENTS.map((k) => [k, fakeEl()])) };
    const timers = fakeTimers();
    const ctl = PhonePad.pad(dom, { now: () => clock.t, timers, deps: {
      rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    } });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    const frame = () => { clock.t += STEP; ctl.pump(); link.pump(); };
    const btn = dom.buttons.navUp;
    btn.dispatch("pointerdown", { pointerId: 7 });
    for (let i = 0; i < 2; i++) frame();
    const before = link.stats().events;
    // Second contact on the same arrow, then lift — used to clear `on` and kill the repeater.
    btn.dispatch("pointerdown", { pointerId: 8 });
    btn.dispatch("pointerup", { pointerId: 8 });
    assert.ok(btn.classes.has("on"), "first thumb still paints pressed");
    // Same cadence as the menu-pad repeater pin above (delay 380, then 110).
    timers.advance(379); for (let i = 0; i < 2; i++) frame();
    assert.equal(link.stats().events, before, "nothing before the delay");
    timers.advance(1); timers.advance(220); for (let i = 0; i < 3; i++) frame();
    assert.equal(link.stats().events, before + 2, "repeater keeps firing after the second finger lifts");
    assert.ok(timers.pending() > 0, "repeat timer still armed");
    btn.dispatch("pointerup", { pointerId: 7 });
    assert.ok(!btn.classes.has("on"));
    const after = link.stats().events;
    timers.advance(1000); for (let i = 0; i < 2; i++) frame();
    assert.equal(link.stats().events, after, "first lift stops the repeater");
    assert.equal(timers.pending(), 0, "and no timer left behind");
    link.close(); frame();
  } finally {
    if (hadDoc) globalThis.document = prevDoc; else delete globalThis.document;
  }
});

// ---------------------------------------------------------------------------
// The desktop's pairing flow: host() with the signalling stood in for, onto the
// loopback wire — the phase machine, the QR hand-off, the lost-link cleanup.
// ---------------------------------------------------------------------------

const tick = () => new Promise((r) => setImmediate(r));
async function settle(n = 6) { for (let i = 0; i < n; i++) await tick(); }

function hostHarness(over = {}) {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(5) });
  padEnd.pump(0); hostEnd.pump(0);
  const ui = { said: [], qrs: [], linkedN: 0, lostN: 0,
    say: (t, bad) => ui.said.push((bad ? "!" : "") + t), qr: (url, code) => ui.qrs.push({ url, code }),
    linked: () => ui.linkedN++, lost: () => ui.lostN++, hud: () => null };
  const room = { stopped: 0, onJoiner: null, stop() { room.stopped++; } };
  const deps = Object.assign({
    rtc: () => hostEnd, prefetchIce: async () => null, makeCode: () => "ABC234", relayUrl: () => "https://relay.test/base",
    usingPrivateRelay: () => false,
    createInvite: async () => ({ ok: true, code: "OFFER" }),
    acceptAnswer: async () => ({ ok: true }),
    hostRoom: async (o) => { room.onJoiner = o.onJoiner; room.onFail = o.onFail; room.token = o.token; return { ok: true, stop: room.stop }; },
    // The player taps ALLOW at once (the ALLOW / REJECT gate has its own tests below).
    confirm: () => { ui.asked = (ui.asked || 0) + 1; return { result: Promise.resolve(true), dismiss() {} }; },
  }, over);
  // host() reads the page's Input; the harness's is handed through the global.
  globalThis.Input = desk.Input;
  const ctl = PhonePad.host(ui, deps);
  return { ...desk, ui, room, ctl, padEnd, hostEnd };
}

// The sandbox's Date.now and the room's code timer run on a clock only the test moves,
// so "just before the code expires" holds however busy the machine is (#16533).
function bootPhoneNetNostr() {
  const sockets = [];
  const HOST_MS = 120000;   // NetNostr.HOST_TIMEOUT_MS
  const clock = { t: Date.now() }, codeTimers = new Set();
  class ClockDate extends Date { static now() { return clock.t; } }
  const advanceTo = (t) => {
    clock.t = t;
    for (const h of [...codeTimers]) if (h.at <= t) { codeTimers.delete(h); h.fn(); }
  };
  class FakeWebSocket {
    constructor(url) {
      this.url = url; this.readyState = 0; this.sent = [];
      this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null;
      sockets.push(this);
    }
    send(frame) { this.sent.push(frame); }
    close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) this.onclose({}); }
    open() { this.readyState = 1; if (this.onopen) this.onopen(); }
  }
  const mod = {
    subscribe: (subId, topic) => JSON.stringify(["REQ", subId, {
      kinds: [topic.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 10000 + 20000],
      "#x": [topic],
    }]),
    createEvent: async (topic, content) => JSON.stringify(["EVENT", {
      id: "id" + Math.random(), kind: 20000, content, tags: [["x", topic]],
    }]),
  };
  const listeners = new Map();
  const sb = {
    console, Object, Array, String, Number, Promise, JSON, Math, Date: ClockDate, Map, Set, Error, TypeError, URL,
    Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, DataView,
    setTimeout: (fn, ms) => {
      if (ms !== HOST_MS) return setTimeout(fn, ms);
      const h = { fn, at: clock.t + ms };
      codeTimers.add(h);
      return h;
    },
    clearTimeout: (id) => { if (!codeTimers.delete(id)) clearTimeout(id); },
    setInterval, clearInterval, btoa, atob,
    crypto: webcrypto,
    WebSocket: FakeWebSocket,
    document: { hidden: false, addEventListener: (ev, fn) => listeners.set(ev, fn), removeEventListener() {} },
    localStorage: { getItem: (k) => (k === "apex26.nostrRelays" ? JSON.stringify(["wss://a.test"]) : null), setItem() {}, removeItem() {} },
    Log: { info() {}, warn() {}, error() {} },
    __importNostr: () => Promise.resolve(mod),
  };
  const ctx = vm.createContext(sb);
  for (const f of ["js/net/bytes.js", "js/net/rendezvous.js"])
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  let patched = read("js/net/nostr.js").replace('import("@trystero-p2p/nostr")', "__importNostr()").replace(/^const\b/gm, "var");
  vm.runInContext(patched, ctx, { filename: absSrc("js/net/nostr.js") });
  return {
    NetNostr: vm.runInContext("NetNostr", ctx),
    NetRendezvous: vm.runInContext("NetRendezvous", ctx),
    NetBytes: vm.runInContext("NetBytes", ctx),
    sockets, clock, advanceTo,
    tick: () => new Promise((r) => setTimeout(r, 5)),
    // An answer is decrypted off-thread: wait for its effect, never for a fixed time (#16533).
    // The cap only stops a broken build from hanging.
    until: async (done) => { for (let i = 0; i < 2000 && !done(); i++) await new Promise((r) => setTimeout(r, 5)); },
    untilSockets: async (n) => { for (let i = 0; i < 200 && sockets.length < n; i++) await new Promise((r) => setTimeout(r, 5)); },
  };
}

async function postPhonePadAnswer(net, code, text) {
  const sealed = await net.NetRendezvous.seal(code, text, "answer");
  const topic = await net.NetRendezvous.topic(code, "answer");
  const w = net.sockets[0];
  const req = JSON.parse(w.sent.find((f) => f.startsWith('["REQ"')));
  const subId = req[1];
  const kind = topic.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 10000 + 20000;
  w.onmessage({ data: JSON.stringify(["EVENT", subId, {
    content: net.NetBytes.bytesToB64(sealed),
    created_at: Math.floor(net.clock.t / 1000),
    kind, tags: [["x", topic]],
  }]) });
  await net.tick();
}

test("host(): prepares, mints a code, paints the QR, waits, links on the phone's answer, then closes the room", async () => {
  const h = hostHarness();
  await settle();
  assert.equal(h.ctl.state().phase, "waiting");
  assert.equal(h.ctl.state().code, "ABC234");
  assert.deepEqual(h.ui.qrs, [{ url: PhonePad.padUrl("ABC234"), code: "ABC234" }], "the QR carries controller.html#pad=CODE");
  assert.match(h.ui.said.at(-1), /Scan the code/);
  assert.ok(h.room.onJoiner, "the room is hosted");
  await h.room.onJoiner(null, "ANSWER");
  await settle();
  assert.equal(h.ctl.state().phase, "linked", "the loopback end is already open, so the link opens at once");
  assert.equal(h.ui.linkedN, 1);
  assert.equal(h.room.stopped, 1, "the room closes once the phone is on");
  assert.ok(h.room.token.cancelled);
  assert.deepEqual(h.ui.qrs.at(-1), { url: null, code: null }, "the QR is taken down");
  assert.match(h.ui.said.at(-1), /connected/i);
  // A second answer (another scan of the same code) is ignored.
  await h.room.onJoiner(null, "ANSWER-2"); await settle();
  assert.equal(h.ui.linkedN, 1);
  // The phone drops: lost, said, and the page told to re-press.
  h.padEnd.close(); await settle();
  assert.equal(h.ctl.state().phase, "lost");
  assert.equal(h.ui.lostN, 1);
  assert.match(h.ui.said.at(-1), /^!Phone disconnected/);
  assert.equal(h.Input.remoteActive(), false);
  h.ctl.cancel();   // idempotent after lost
  assert.equal(h.ctl.state().phase, "cancelled");
});

test("host(): an unreadable answer goes back to waiting; a room that will not open fails; cancel while waiting tears down", async () => {
  const bad = hostHarness({ acceptAnswer: async () => ({ ok: false, error: "corrupt_code", message: "That code is incomplete." }) });
  await settle();
  await bad.room.onJoiner(null, "JUNK"); await settle();
  assert.equal(bad.ctl.state().phase, "waiting", "back to waiting for a readable answer");
  assert.match(bad.ui.said.at(-1), /^!That code is incomplete/);
  bad.ctl.cancel();
  assert.equal(bad.room.stopped, 1); assert.equal(bad.hostEnd.status, "closed");

  const noRoom = hostHarness({ hostRoom: async () => ({ ok: false, error: "no_relay", message: "Could not reach any room service." }) });
  await settle();
  assert.equal(noRoom.ctl.state().phase, "failed");
  assert.match(noRoom.ui.said.at(-1), /^!Could not reach any room service/);

  const noRtc = hostHarness({ rtc: () => null });
  await settle();
  assert.equal(noRtc.ctl.state().phase, "failed");
  assert.match(noRtc.ui.said.at(-1), /WebRTC is unavailable/);

  const lostEarly = hostHarness();
  await settle();
  await lostEarly.room.onJoiner(null, "ANSWER");
  // ICE never completes: the wire dies before/after opening — the room must not linger.
  lostEarly.padEnd.close(); await settle();
  assert.equal(lostEarly.ctl.state().phase, "lost");
  assert.equal(lostEarly.room.stopped, 1, "a lost link drops the room's relay sockets");
});

test("host(): a linked phone whose WIRE dies is hosted again on the SAME code; the phone's own goodbye is final (R3-PHONE-3)", async () => {
  const logStart = Log.records().at(-1)?.id || 0;
  // A fresh loopback per hosting, as a fresh RTCPeerConnection per attempt.
  const pairs = [];
  let minted = 0;
  const rtc = () => { const p = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(9 + pairs.length) }); p[0].pump(0); p[1].pump(0); pairs.push(p); return p[1]; };
  // ICE failing on both ends (a locked phone, a call): a close that is NOT the phone's "peer" goodbye.
  const drop = ([padEnd, hostEnd], why) => { padEnd.status = hostEnd.status = "closed"; hostEnd._emit("close", why); padEnd._emit("close", why); };
  const h = hostHarness({ rtc, makeCode: () => { minted++; return "ABC234"; } });
  h.ui.relinkN = 0; h.ui.relinking = () => h.ui.relinkN++;
  await settle();
  await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(h.ctl.state().phase, "linked");
  drop(pairs[0], "failed"); await settle();
  assert.equal(h.Input.remoteActive(), false, "the dead phone stops steering at once");
  assert.equal(h.ctl.state().phase, "waiting", "the room is open again, not lost");
  assert.equal(h.ctl.state().code, "ABC234"); assert.equal(minted, 1, "the SAME code: no new QR to scan");
  const reconnectLogs = Log.records({ ns: "input", since: logStart });
  assert.ok(reconnectLogs.some((r) => r.msg.includes("phone pad dropped")), "the default logger retains the reconnect diagnostic");
  assert.ok(!JSON.stringify(reconnectLogs).includes(h.ctl.state().code), "exportable logs must not contain the live pairing code");
  assert.equal(pairs.length, 2, "on a fresh transport");
  assert.equal(h.ui.relinkN, 1); assert.equal(h.ui.lostN, 0, "the page is not told to re-pair");
  await h.room.onJoiner(null, "ANSWER-2"); await settle();
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(h.ui.linkedN, 2, "the same phone is back on");
  // The phone closing its own page is a goodbye ("peer" on the desktop): final, as before.
  pairs[1][0].close(); await settle();
  assert.equal(h.ctl.state().phase, "lost"); assert.equal(h.ui.lostN, 1);
  assert.match(h.ui.said.at(-1), /^!Phone disconnected/);
  assert.equal(h.ctl.state().stats, null, "#7368 B3: a lost link reports no stats, like a rejected or re-hosted one");
  assert.equal(pairs.length, 2, "no room hosted again after a goodbye");

  // A re-link nobody answers ends when the room does (nostr HOST_TIMEOUT_MS): lost() once.
  pairs.length = 0;
  const g = hostHarness({ rtc });
  await settle(); await g.room.onJoiner(null, "ANSWER"); await settle();
  drop(pairs[0], "disconnected"); await settle();
  assert.equal(g.ctl.state().phase, "waiting");
  g.room.onFail({ error: "timeout", message: "Nobody joined." });
  assert.equal(g.ctl.state().phase, "failed"); assert.equal(g.ui.lostN, 1, "the page restores its camera and button");
  assert.equal(g.ui.said.at(-1), "!Nobody joined.");   // the room service's own message, passed through
  g.ctl.cancel();
  assert.equal(pairs[1][1].status, "closed", "cancel closes the re-link's transport too");
});

test("a phone with no motion sensor is pedals and buttons only: it never blocks the local steering", () => {
  const { Input, phone, frame } = pair();
  Input.setSteerMode("buttons");
  phone.roll = null; phone.thr = 0.5;
  for (let i = 0; i < 10; i++) frame();
  assert.ok(Input.remoteActive(), "the link is live");
  assert.equal(Input.remoteSteers(), false, "but it does not steer");
  assert.equal(Input.throttle(), true, "its pedal still works");
  assert.equal(Input.debugState().remote.steers, false);
  // The local on-screen arrows reach steer(): the remote is not sitting in front of them.
  assert.equal(Input.steer(), 0);
  phone.roll = 20;
  for (let i = 0; i < 60; i++) frame();
  assert.ok(Input.remoteSteers() && Input.steer() > 0.3, "a roll appearing later takes the wheel");
});

test("pad(): SCAN reads the game's QR in the page, fills the code and connects; a refused camera says so", async () => {
  const [padEnd] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(9) });
  let onCode = null, started = 0, stopped = 0, cam = { ok: true };
  const Scan = { supported: () => true, create: () => ({
    start: async (video, cb) => { started++; onCode = cb; return cam; },
    stop: () => { stopped++; onCode = null; }, active: () => !!onCode }) };
  const swaps = [];
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), scan: fakeEl(), scanBox: fakeEl(), video: fakeEl(),
    buttons: {}, hud: lcd() };
  dom.scanBox.hidden = true;
  const ctl = PhonePad.pad(dom, { deps: { scan: () => Scan, rtc: () => padEnd, prefetchIce: async () => null,
    normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
    swap: async (o) => { swaps.push(o.code); return { ok: false, error: "expired" }; }, acceptInvite: async () => ({ ok: false }) } });
  assert.match(dom.status.textContent, /Scan the game's QR code/, "the prompt offers the camera first");
  const r = await ctl.scan();
  assert.ok(r.ok && started === 1 && !dom.scanBox.hidden, "the camera view opens");
  assert.equal(dom.scan.textContent, "CANCEL SCAN");
  const deliver = onCode; onCode = null;   // NetScan stops itself before it hands the code over
  deliver("https://example.test/f1-game/controller.html#pad=xyz789");
  await settle();
  assert.equal(dom.codeIn.value, "xyz789", "the code is lifted from the game's pairing URL");
  assert.deepEqual(swaps, ["XYZ789"], "and CONNECT runs on it without another tap");
  assert.ok(dom.scanBox.hidden && dom.scan.textContent === "SCAN QR CODE", "the camera view closes");
  cam = { ok: false, error: "denied", message: "Camera access was refused. Allow it, or paste the code instead." };
  const r2 = await ctl.scan();
  assert.equal(r2.error, "denied");
  assert.match(dom.status.textContent, /or type the code instead/, "the page's own words: there is no paste box here");
  assert.ok(dom.status.classes.has("bad") && dom.scanBox.hidden);
  // A browser with no camera API never shows the button.
  const dom2 = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), scan: fakeEl(), buttons: {}, hud: lcd() };
  PhonePad.pad(dom2, { deps: { scan: () => ({ supported: () => false }) } });
  assert.equal(dom2.scan.hidden, true);
});

test("link(): the phone's focus wears .pad-ring (a browser may not draw it), until a real key or pointer takes over", () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(4) });
  padEnd.pump(0); hostEnd.pump(0);
  const L = {};
  const mk = (id) => { const n = { id, classes: new Set() };
    n.classList = { add: (c) => n.classes.add(c), remove: (c) => n.classes.delete(c) }; return n; };
  const a = mk("a"), b = mk("b");
  const doc = { body: mk("body"), documentElement: mk("html"), activeElement: null,
    addEventListener: (t, f) => { (L[t] ||= []).push(f); }, removeEventListener: (t, f) => { L[t] = (L[t] || []).filter((g) => g !== f); } };
  const fire = (t, ev) => { for (const f of L[t] || []) f(ev); };
  // The desktop's Input stands in: a nav moves focus the way MenuNav would.
  const input = Object.assign(Object.create(desk.Input), {
    remoteEvent: (k) => { if (k === "navDown") { doc.activeElement = doc.activeElement === a ? b : a; fire("focusin", { target: doc.activeElement }); } return true; } });
  const clock = desk.clock;
  const link = PhonePad.link(hostEnd, { input, pump: false, now: () => clock.t, doc });
  const sess = PhonePad.padSession(padEnd, { roll: () => null, thr: () => 0, brk: () => 0, held: () => 0 }, { now: () => clock.t, heartbeat: false });
  const step = () => { for (let i = 0; i < 4; i++) { clock.t += STEP; sess.pump(); link.pump(); } };
  step();
  // Focus moved by the page itself (a screen opening) is not the phone's.
  doc.activeElement = b; fire("focusin", { target: b });
  assert.ok(!b.classes.has("pad-ring"), "no ring before the phone navigates");
  sess.event("navDown"); step();
  assert.ok(a.classes.has("pad-ring") && !b.classes.has("pad-ring"), "the phone's focus is ringed");
  sess.event("navDown"); step();
  assert.ok(b.classes.has("pad-ring") && !a.classes.has("pad-ring"), "and the ring moves with it");
  fire("keydown", { isTrusted: false });
  assert.ok(b.classes.has("pad-ring"), "the pad's own synthetic keys do not count as the desktop's");
  fire("pointerdown", { isTrusted: true });
  assert.ok(!b.classes.has("pad-ring"), "a real click on the desktop takes over");
  sess.event("navDown"); step();
  assert.ok(a.classes.has("pad-ring"));
  link.close();
  assert.ok(!a.classes.has("pad-ring") && !(L.focusin || []).length, "closing the link clears the ring and its listeners");
});

// ---------------------------------------------------------------------------
// The two shells agree
// ---------------------------------------------------------------------------

test("controller.html carries exactly the manifest's CONTROLLER subset and both roll ends load TiltRoll", async () => {
  const MANIFEST = (await import(path.join(ROOT, "tools/manifest.cjs"))).default;
  const page = read("controller.html");
  const tags = [...page.matchAll(/<script[^>]+src="([^"?]+)\?v=dev"/g)].map((m) => m[1]);
  assert.deepEqual(tags, MANIFEST.CONTROLLER, "the generated block must match the manifest (run node tools/gen/gen-shell.mjs)");
  assert.ok(MANIFEST.CONTROLLER.includes("js/input/tilt-roll.js") && MANIFEST.FULL.includes("js/input/tilt-roll.js"),
    "the roll math is on both pages");
  assert.ok(MANIFEST.FULL.indexOf("js/input/tilt-roll.js") < MANIFEST.FULL.indexOf("js/input/input.js"),
    "tilt-roll loads before input.js, which calls it");
  assert.ok(MANIFEST.LAZY_NET.includes("js/input/phone-pad.js"), "the desktop half loads with the net stack");
  assert.deepEqual([MANIFEST.FULL, MANIFEST.LAZY_NET, MANIFEST.CONTROLLER].map(list => list.includes(PAIRING_UI)), [false, true, false],
    "desktop pairing UI only loads on the desktop after the network bundle is requested");
  const { STAGE_ROOT_FILES } = await import("../../tools/desktop/stage-files.mjs");
  assert.ok(STAGE_ROOT_FILES.includes("controller.html"),
    "controller.html must be in the shared stage allow-list (tools/desktop/stage-files.mjs)");
  assert.match(read(".github/workflows/pages.yml"), /tools\/desktop\/stage\.mjs/,
    "pages.yml must stage via the shared stage script (not a forked cp list)");
  // The phone's own door: a touch device opens controller.html from the title
  // and from CONTROLS; a mouse never sees either button (live with the pointer
  // kind, next to body.desktop). Plain navigation — no net stack on the phone.
  const idx = read("index.html"), gameJs = read("js/ui/platform-session.js") + read("js/game.js");
  assert.match(idx, /<button id="mb-phonepad" class="bigbtn alt minibtn" hidden /, "title door, hidden until the pointer is coarse");
  assert.match(idx, /<button id="pm-phonepad-go" type="button" hidden>/, "CONTROLS door, hidden until the pointer is coarse");
  assert.match(gameJs, /function syncPointerKind\(\) \{[\s\S]*?\$\("mb-phonepad"\)\.hidden = !touch;[\s\S]*?\$\("pm-phonepad-go"\)\.hidden = !touch;/,
    "both doors flip with the live pointer kind");
  assert.match(gameJs, /location\.assign\(new URL\("controller\.html", location\.href\)\.href\)/, "the door is a navigation beside index.html");
  assert.match(gameJs, /\$\("mb-phonepad"\)\.onclick = goPhonePad;[\s\S]*?\$\("pm-phonepad-go"\)\.onclick = goPhonePad;/, "both doors wired");
  // The face keys (OT/BOOST/AERO/CAM/RADIO/LOOK/RESET/PAUSE) are thumb-sized:
  // never under a 48px tap target, growing with the phone's height; the
  // screen is the flex child that gives way.
  assert.match(page, /#keys button \{ padding: 0; min-height: clamp\(48px, 16vh, 88px\); font-weight: 800; font-size: clamp\(12px, 3\.6vh, 20px\);/, "thumb-sized keys");
  // #5801: CENTRE TILT, the steering pick and the link health share ONE 44px bar
  // inside the face; the wheel grid has no bottom row, so the dash, keys and
  // pedals get the height. Health is a dot that spells itself out only when bad.
  // Exact values, read off the page's own rules (rule(sel) is that selector's block).
  const rule = (sel) => { const i = page.indexOf("  " + sel + " {"); return i < 0 ? "" : page.slice(i, page.indexOf("}", i)); };
  const val = (sel, prop) => (rule(sel).match(new RegExp("[{;]\\s*" + prop + ": ([^;]+);")) || [])[1];
  assert.deepEqual({
    rows: val("#ctl", "grid-template-rows"), bar: val("#phone-input-options", "height"), select: val("#steering-mode", "min-height"),
    selectFont: val("#steering-mode", "font"), goodDot: val('#input-health[data-state="good"]', "font-size"),
    dash: val("#screen", "container-type"), gear: val("#h-gear", "font-size"), speed: val("#h-speed", "font-size"),
    order: [...page.matchAll(/id="(keys|phone-input-options|b-center|steering-mode|input-health|link|right)"/g)].map((m) => m[1]),
    stateTag: read("js/input/phone-pad-page.js").includes("dom.health.dataset.state = h.state"),
  }, {
    rows: "minmax(0, 1fr)", bar: "44px", select: "44px", selectFont: "700 16px/1 var(--font-ui)", goodDot: "0",
    dash: "size", gear: "min(clamp(48px, 22vh, 120px), 50cqh)", speed: "min(clamp(28px, 11vh, 60px), 30cqh)",
    order: ["keys", "phone-input-options", "b-center", "steering-mode", "input-health", "link", "right"],
    stateTag: true,
  }, "#5801: one 44px pad bar (CENTRE TILT, a 16px select, a health dot) under the keys, no bottom row; the dash digits cap on its height");
  assert.match(page, /#screen \{ flex: 1 1 0; min-height: 0;/, "the screen gives way, the keys do not");
  // The MENU PAD is its own screen: hidden until body.menu, when the wheel
  // hides instead; the D-pad, SELECT/BACK and both PAUSE buttons are wired.
  assert.match(page, /#menupad \{ position: absolute; inset: 0; display: none;/, "the pad screen is hidden on the wheel");
  assert.match(page, /body\.linked\.menu #menupad \{ display: grid; \}/, "and shows, linked, in a menu");
  assert.match(page, /body\.menu #ctl \{ display: none; \}/, "while the wheel goes");
  assert.match(page, /pause: \[\$\("b-pause"\), \$\("b-pause-menu"\)\]/, "PAUSE on the wheel and on the pad");
  assert.match(page, /navSelect: \$\("b-navSelect"\), navBack: \$\("b-navBack"\)/, "SELECT and BACK wired");
  assert.match(page, /mtitle: \$\("mp-title"\)/, "the pad's title is painted from the dash");
  assert.match(page, /demo=menu/, "the menu pad has a demo");
  // Zoom off on the wheel, landscape only: touch-action is not inherited, so
  // every wheel element owns its touches; the canceller mirrors index.html's;
  // portrait shows the TURN card instead of a squeezed grid; the lock rides
  // the CONNECT tap behind fullscreen (Android), best effort.
  assert.match(page, /#ctl, #ctl \*, #menupad, #menupad \*, #camera-pad, #camera-pad \* \{ touch-action: none; \}/,
    "every driving, menu and camera control refuses browser gestures");
  for (const ev of ["gesturestart", "gesturechange", "gestureend", "dblclick", "touchend"]) {
    assert.match(page, new RegExp(`document\\.addEventListener\\("${ev}"`), `the ${ev} canceller`);
  }
  assert.match(page, /closest\("button,input"\)\) \{ lastT = 0; return; \}/, "native controls keep every tap");
  assert.match(page, /<div id="rotate" role="status">[\s\S]*TURN THE PHONE SIDEWAYS/, "the portrait card");
  assert.match(page, /@media \(orientation: portrait\) \{ body\.linked #rotate \{ display: flex; \} \}/, "portrait shows the card once linked");
  assert.doesNotMatch(page, /#face \{ grid-column: 1 \/ -1; grid-row: 1; \}/, "no portrait wheel layout any more");
  assert.match(page, /requestFullscreen\(\{ navigationUI: "hide" \}\)[\s\S]*?screen\.orientation\.lock\("landscape"\)/, "fullscreen then lock, on the CONNECT tap");
  // The room service and its schnorr dependency resolve only through the page's
  // own importmap: every non-three entry of the game's map must be here too.
  const mapOf = (html) => JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  const gameMap = mapOf(read("index.html")), padMap = mapOf(page);
  for (const [spec, target] of Object.entries(gameMap)) {
    if (spec.startsWith("three")) continue;
    assert.equal(padMap[spec], target, `controller.html's importmap must carry "${spec}" exactly as index.html does`);
  }
  for (const f of ["js/input/phone-pad.js", "js/input/phone-pad-codec.js", "js/input/phone-pad-page.js"])
    assert.doesNotMatch(read(f), /getElementById|querySelector\(/, f + " never looks an id up — controller.html hands elements in");
  for (const id of ["h-gear", "h-speed", "h-lap", "h-pos", "h-ers", "h-flag", "h-ot", "h-aero", "h-last", "leds", "screen", "rim",
                    "b-shiftUp", "b-shiftDown", "b-ot-big", "b-boost-big", "b-overtake", "b-boost", "b-aero", "b-camera", "b-radio", "b-look", "b-recover", "b-pause", "b-center", "gas", "brake",
                    "menupad", "dpad", "dpad-hub", "b-navUp", "b-navDown", "b-navLeft", "b-navRight", "mp-mid", "mp-title", "b-pause-menu", "ab", "b-navSelect", "b-navBack"]) {
    assert.ok(page.includes(`id="${id}"`), `controller.html declares #${id}, which its inline script hands to PhonePad.pad`);
  }
  assert.equal((page.match(/<div id="leds"[^>]*>((?:<span><\/span>)+)/) || [])[1]?.length, 15 * "<span></span>".length, "fifteen rev LEDs");
  const sample = phonePadDash({ player, dashKph: (speed) => speed * 3.6, cautionLevel: () => 2 }, manual);
  assert.equal(sample.kmh, player.speed * 3.6);
  assert.equal(sample.caution, 2);
});

test("controller.html's pre-paint look gives a fresh phone the GAME's defaults (R3-PHONE-7)", () => {
  // The game's defaults, read from the module that applies them: an unsaved key is
  // store.get(K_*, <default>) in js/ui/appearance-opts.js.
  const app = read("js/ui/appearance-opts.js");
  const def = (k) => (app.match(new RegExp(`store\\.get\\(${k},\\s*"(\\w+)"\\)`)) || [])[1];
  const game = { uiTheme: def("K_THEME"), menuAccent: def("K_MENU"), textSize: def("K_TEXT"), uiContrast: def("K_CONTRAST") };
  assert.deepEqual(game, { uiTheme: "dark", menuAccent: "ember", textSize: "normal", uiContrast: "off" }, "appearance-opts defaults moved: update controller.html with them");
  // controller.html's first inline script, run against a phone that never saved a look.
  const page = read("controller.html");
  const script = page.match(/<script>\s*(\/\/ THE PLAYER'S LOOK[\s\S]*?)<\/script>/)[1];
  const run = (saved) => {
    const el = { dataset: {}, style: { setProperty() {} } };
    vm.runInNewContext(script, { JSON, document: { documentElement: el },
      localStorage: { getItem: (k) => (k in saved ? JSON.stringify(saved[k]) : null) } });
    return el.dataset;
  };
  // The page writes no data-text-size for "normal" and no data-ui-contrast unless "high", like appearance-opts.
  assert.deepEqual({ ...run({}) }, { uiTheme: "dark", menuAccent: "ember" },
    "a fresh controller follows the game appearance");
  assert.deepEqual({ ...run({ "apex26.textSize": "large", "apex26.uiContrast": "high", "apex26.menuAccent": "cyan" }) },
    { uiTheme: "dark", menuAccent: "cyan", textSize: "large", uiContrast: "high" }, "a saved choice still wins over the defaults");
});

test("the Android shell holds a permission for every device API the web code calls (R3-ARCHITECTURE-12)", () => {
  const mf = read("mobile/android/app/src/main/AndroidManifest.xml");
  const perms = new Set([...mf.matchAll(/<uses-permission android:name="android\.permission\.(\w+)"/g)].map((m) => m[1]));
  // The WebView services navigator.vibrate through the app: without VIBRATE every haptic is silent.
  const js = ["js/input/haptics.js", "js/input/phone-pad.js"].map(read).join("\n");
  assert.match(js, /navigator\.vibrate/, "the web code vibrates");
  assert.ok(perms.has("VIBRATE"), "AndroidManifest.xml declares android.permission.VIBRATE");
  assert.ok(perms.has("CAMERA"), "and CAMERA for the in-page QR reader (js/net/scan.js)");
});

test('host cancellation wins over a late answer, successful or rejected', async () => {
  for (const ok of [true, false]) {
    let resolve;
    const h = hostHarness({acceptAnswer: () => new Promise(r => { resolve = r; })});
    await settle();
    const answer = h.room.onJoiner(null, 'ANSWER');
    h.ctl.cancel();
    resolve({ok}); await answer; await settle();
    assert.equal(h.ctl.state().phase, 'cancelled');
    assert.equal(h.ctl.state().stats, null, 'a cancelled attempt cannot create a new input link');
    assert.equal(h.ui.linkedN, 0);
  }
});

test('host closes a room that arrives after cancellation and ignores its late failure', async () => {
  let resolve, callbacks, stopped = 0;
  const h = hostHarness({hostRoom: o => { callbacks = o; return new Promise(r => { resolve = r; }); }});
  await settle(); h.ctl.cancel();
  resolve({ok:true, stop(){stopped++;}}); await settle();
  assert.equal(stopped, 1, 'the late room handle must not leak relay subscriptions');
  const said = h.ui.said.length;
  callbacks.onFail({error:'offline',message:'Old attempt failed'});
  assert.equal(h.ctl.state().phase,'cancelled');
  assert.equal(h.ui.said.length,said);
});

test('closed phone sessions ignore late packets and open callbacks', () => {
  for (const side of ['host', 'pad']) {
    const cb = {}, calls = [];
    const transport = {status:'connecting', onMessage:f=>{cb.message=f;}, onClose:f=>{cb.close=f;}, onOpen:f=>{cb.open=f;},
      send(){calls.push('send');return true;}, pump(){}, close(){cb.close();}};
    const input = {remoteSample(){calls.push('sample');},remoteEvent(){calls.push('event');},remoteLost(){},setRemoteHaptics(h){if(h)calls.push('haptics');}};
    const session = side === 'host' ? PhonePad.link(transport,{input,pump:false,onOpen(){calls.push('open');}})
      : PhonePad.padSession(transport,{roll:()=>0,thr:()=>0,brk:()=>0,held:()=>0},
          {heartbeat:false,onOpen(){calls.push('open');},onHud(){calls.push('hud');},vibrate(){calls.push('buzz');}});
    session.close(); cb.open();
    cb.message(NetTransport.STATE,side === 'host' ? PhonePadCodec.encodeSample({seq:1,roll:10,thr:1,brk:0,held:0}) : PhonePadCodec.encodeHud({state:'race'}));
    cb.message(NetTransport.EVENT,PhonePadCodec.encodeHaptic(50));
    assert.deepEqual(calls,[],side);
  }
});

test('a phone connecting before hostRoom returns still closes the late room without losing the link', async () => {
  let resolve, callbacks, stopped = 0;
  const h = hostHarness({hostRoom: o => {callbacks=o;return new Promise(r=>{resolve=r;});}, freshMs: -1});   // outside the fresh window: the ALLOW path
  await settle(); await callbacks.onJoiner(null,'ANSWER');
  assert.equal(h.ctl.state().phase,'confirming','the channel is up, the phone waits for ALLOW');
  await settle();
  assert.equal(h.ctl.state().phase,'linked');
  resolve({ok:true,stop(){stopped++;}}); await settle();
  assert.equal(stopped,1); assert.equal(h.ctl.state().phase,'linked');
  assert.equal(h.ui.linkedN,1); h.ctl.cancel();
});

test("PlatformSession: out of a race (no player) the dash still goes out, so the phone shows its MENU PAD", async () => {
  // The sampler returned null with no player, and a null sends nothing (the test above), so a
  // phone paired from the title menu never left the wheel's placeholder LCD.
  const elements = new Map();
  const G = { player: null, paused: false, state: "menu", els: {}, store: {},
    $(id) { if (!elements.has(id)) elements.set(id, fakeEl()); return elements.get(id); } };
  let sample;
  const context = vm.createContext({ G, I18n: i18nStub(), document: { createElement: () => fakeEl() },
    PhysicsConsts: { MAX_RPM: 15000, IDLE_RPM: 3000 },
    CamModes: { CAM_MODES: [{ id: "helmet" }] },
    PhonePad: { ...PhonePad, padUrl: () => "https://apex.test/controller.html",
      host(options) { sample = options.hud; return { cancel() {} }; } },
  });
  loadPairingUI(context);
  const source = fs.readFileSync(new URL("../../js/ui/platform-session.js", import.meta.url), "utf8");
  vm.runInContext(source, context);
  vm.runInContext("PlatformSession.create(G, { ensureNet: () => Promise.resolve(true) }).wirePhone();", context);
  G.$("pm-phonepad").onclick();
  await Promise.resolve();
  assert.equal(typeof sample, "function", "phone pairing receives the live dash sampler");
  for (const [state, paused, why] of [["menu", false, "the title menu"], ["select", false, "car select"], ["race", true, "a pause before the car exists"]]) {
    G.state = state; G.paused = paused;
    const h = sample();
    assert.ok(h, why + ": a dash, not null");
    const back = hudFrom(PhonePadCodec.encodeHud(h));
    assert.ok(back && back.state === state, why + ": it survives the wire");
    const el = lcd();
    PhonePad.paintHud(el, back);
    assert.ok(el.body.classes.has("menu"), why + ": the phone shows the MENU PAD");
  }
});

/* P3 INPUT PASS (2026-10-04): an XR thumbstick is a STICK, not a lean; and a
 * burst of phone samples delivered in one millisecond is not a duplicate. */
test("an XR stick steers directly: no tilt filter lag, and lamp 1's calibrate cannot capture it", () => {
  const { Input, clock } = bootInput();
  clock.t = 1000;
  Input.remoteSample({ steer: 0.5, thr: 0, brk: 0, held: 0 });
  assert.ok(Input.remoteSteers(), "a stick sample steers");
  assert.equal(Input.steer(), 0.5, "the first frame already carries the stick (no One-Euro, no 8/s slew)");
  Input.calibrate();                               // lamp 1 with the stick held over
  Input.remoteSample({ steer: 0, thr: 0, brk: 0, held: 0 });
  assert.equal(Input.steer(), 0, "centred stick is centre: the held deflection was not taken as the race's zero");
  Input.remoteSample({ steer: -0.8, thr: 0, brk: 0, held: 0 });
  assert.equal(Input.steer(), -0.8);
  assert.equal(Input.debugState().remote.stick, -0.8);
  Input.remoteLost();
  assert.equal(Input.remoteSteers(), false, "a lost link drops the stick at once");
});

test("phone samples bunched into one millisecond still reach the filter", () => {
  const { Input, clock } = bootInput();
  clock.t = 1000;
  Input.remoteSample({ seq: 1, roll: 0, thr: 0, brk: 0, held: 0 });
  clock.t = 1100;
  Input.remoteSample({ seq: 2, roll: 0, thr: 0, brk: 0, held: 0 });
  Input.remoteSample({ seq: 3, roll: 20, thr: 0, brk: 0, held: 0 });   // same host millisecond as seq 2
  // The newer roll entered the filter: steering heads right on the next frames.
  let v = 0;
  for (let i = 0; i < 30; i++) { clock.t += 16; v = Input.steer(); }
  assert.ok(v > 0.1, "the burst's newer roll was applied, not dropped (odt 0 returned the old value): " + v);
});

// Cold start through the REAL XR seam (vr-emulated.spec.js drives the same
// path under IWER): one mapFrame -> inject on a fresh Input carries a finite
// `steer` and NO `roll`, and the first frame's steer/pedals are finite.
test("XR from a cold start: the first injected stick sample is finite all the way through Input", () => {
  const { Input, sb, clock, key } = bootInput();
  for (const f of ["js/xr/xr-rig.js", "js/xr/xr-input.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  const XrInput = vm.runInContext("XrInput", sb);
  const pad = (axes, buttons) => ({ axes, buttons: buttons.map((v) => ({ value: v, pressed: v > 0.5 })) });
  const sources = [
    { handedness: "left", targetRayMode: "tracked-pointer", gamepad: pad([0, 0, 0.9, 0], [0.8, 0, 0, 0, 0, 0]) },
    { handedness: "right", targetRayMode: "tracked-pointer", gamepad: pad([0, 0, 0, 0], [1, 1, 0, 0, 1, 1]) },
  ];
  const seen = [];
  const real = Input.remoteSample;
  const spy = { remoteSample: (s) => { seen.push(s); return real(s); }, remoteEvent: Input.remoteEvent };
  clock.t = 5000;
  const mapped = XrInput.mapFrame(sources, null);
  assert.ok(XrInput.inject(spy, mapped));
  const s = seen[0];
  assert.ok(Number.isFinite(s.steer) && s.steer > 0.5, "a finite rightward stick: " + s.steer);
  assert.equal(s.roll, undefined, "no roll: the stick is not dressed as a lean");
  const steer = Input.steer(1 / 60);
  assert.ok(Number.isFinite(steer) && steer > 0.5, "the very first frame steers, finite: " + steer);
  assert.ok(Number.isFinite(Input.throttleLevel()) && Input.throttleLevel() > 0.5);
  assert.ok(Number.isFinite(Input.brakeLevel()) && Input.brakeLevel() > 0.5);
  assert.equal(s.held, 0, "XR squeeze preserves the default stable seated gaze");
  assert.equal(Input.lookingBack(), false, "XR cannot inject a synthetic look-back hold");
  // Input still reports ordinary look-back intent; the immersive camera gate
  // enforces comfort for keyboard/pad intent only while XR is presenting.
  Input.remoteLost();
  key("KeyB", true);
  assert.equal(Input.lookingBack(), true, "ordinary keyboard look-back remains available");
  key("KeyB", false);
  assert.equal(Input.lookingBack(), false);
  const physical = { index: 0, connected: true, id: "standard pad", mapping: "standard", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, (_, i) => ({ value: i === 11 ? 1 : 0, pressed: i === 11 })) };
  sb.navigator.getGamepads = () => [physical];
  sb.dispatchEvent({ type: "gamepadconnected", gamepad: physical });
  Input.poll();
  assert.equal(Input.lookingBack(), true, "ordinary physical pad look-back remains available");
  physical.buttons[11] = { value: 0, pressed: false };
  Input.poll();
  assert.equal(Input.lookingBack(), false, "physical pad release clears the hold");
});

test("wheel pedal axes never feed onboard free-look; an ordinary right stick still does", () => {
  const { Input, sb, clock } = bootInput();
  const pad = { index: 0, connected: true, id: "wheel", mapping: "", axes: [0, 0, -1, -1],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
  sb.navigator.getGamepads = () => [pad];
  const cam = vm.createContext({ Input, M4: { clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) } });
  vm.runInContext(read("js/camera/feel.js"), cam, { filename: absSrc("js/camera/feel.js") });
  const feel = vm.runInContext("CamFeel", cam);
  Input.setPadAxisMap({ throttle: 2, brake: 3 });
  for (const pedal of [-1, 0, 1]) {
    pad.axes[2] = pad.axes[3] = pedal;
    for (let i = 0; i < 120; i++) {
      clock.t += STEP; Input.poll(); feel.tickRace("cockpit", 1 / 60, false, true, 0);
    }
    assert.deepEqual({ ...feel.freeLookState() }, { yaw: 0, pitch: 0 }, "pedal rest and travel leave the view centered");
    // Pedal travel (pedal + 1) / 2 through input.js's rescaled 0.12 dead zone (padPedalLevel).
    const lvl = ((pedal + 1) / 2) > 0.12 ? (((pedal + 1) / 2) - 0.12) / 0.88 : 0;
    assert.ok(Math.abs(Input.throttleLevel() - lvl) < 1e-12, "the mapped throttle still drives");
    assert.ok(Math.abs(Input.brakeLevel() - lvl) < 1e-12, "the mapped brake still drives");
  }
  Input.setPadAxisMap({ steer: 2, brake: 3 });
  Input.poll(); feel.tickRace("cockpit", 1 / 60, false, true, 0);
  assert.deepEqual({ ...feel.freeLookState() }, { yaw: 0, pitch: 0 }, "a custom steering axis is owned by driving too");
  Input.setPadAxisMap(null); pad.mapping = "standard";
  pad.axes[2] = 0.5; pad.axes[3] = -0.5;
  Input.poll(); feel.tickRace("cockpit", 1 / 60, false, true, 0);
  assert.ok(feel.freeLookState().yaw > 0 && feel.freeLookState().pitch > 0, "unmapped right stick retains free-look");
});

test("PlatformSession: STOP cancels a pending phone load and a fresh attempt owns its host", async () => {
  const elements = new Map(), loads = [], hosts = [], cameras = [];
  let savedCamera = 1;
  const G = { els: {}, store: {}, camMode: 1, announce() {}, setCamMode(i, options) {
    cameras.push({ i, owner: options?.owner, release: options?.release, persist: options?.persist });
    this.camMode = options?.release ? savedCamera : i;
    if (!options?.owner && options?.persist !== false) savedCamera = i;
  },
    $(id) { if (!elements.has(id)) elements.set(id, fakeEl()); return elements.get(id); } };
  const context = vm.createContext({ G, I18n: i18nStub(), document: { createElement: () => fakeEl() }, PhysicsConsts: {}, CamModes: { CAM_MODES: [{ id: "cockpit" }, { id: "chase" }, { id: "helmet" }] },
    ensureNet: () => new Promise((resolve) => loads.push(resolve)),
    PhonePad: { padUrl: () => "https://apex.test/controller.html", host(options) {
      const h = { cancelled: 0, options, cancel() { h.cancelled++; } }; hosts.push(h); return h;
    } },
  });
  loadPairingUI(context);
  vm.runInContext(read("js/ui/platform-session.js"), context, { filename: absSrc("js/ui/platform-session.js") });
  vm.runInContext("PlatformSession.create(G, { ensureNet }).wirePhone();", context);
  const btn = G.$("pm-phonepad"), box = G.$("pm-phonepad-box");
  btn.onclick(); assert.equal(btn.textContent, "STOP PAIRING");
  btn.onclick(); assert.equal(box.hidden, true);
  loads[0](true); await settle();
  assert.equal(hosts.length, 0, "a cancelled bundle completion cannot start a host");
  btn.onclick(); btn.onclick(); btn.onclick();
  loads[1](false); await settle();
  assert.equal(G.$("pm-phonepad-status").textContent, "Loading…", "stale failures leave the new attempt alone");
  assert.equal(hosts.length, 0);
  loads[2](true); await settle();
  assert.equal(hosts.length, 1, "only the newest start creates a host");
  hosts[0].options.linked();
  const temporary = cameras.at(-1);
  assert.equal(temporary.i, 2, "the linked phone selects Helmet by id");
  assert.equal(temporary.persist, false);
  assert.ok(temporary.owner);
  btn.onclick();
  assert.equal(G.camMode, 1, "UNPAIR restores the prior camera");
  assert.equal(cameras.at(-1).owner, temporary.owner);
  assert.equal(cameras.at(-1).release, true);
  assert.equal(savedCamera, 1);
  assert.equal(hosts[0].cancelled, 1, "STOP owns and cancels the sole host");
  assert.equal(box.hidden, true);
  btn.onclick(); loads[3](true); await settle();
  hosts[1].options.linked(); hosts[1].options.lost();
  assert.equal(G.camMode, 1, "losing the phone restores the previous camera");
  btn.onclick(); loads[4](true); await settle();
  hosts[2].options.linked(); G.setCamMode(0);
  hosts[2].options.linked();  // A transport reconnect keeps the player's current view.
  assert.equal(G.camMode, 0);
  hosts[2].options.lost();
  assert.equal(G.camMode, 0, "a camera chosen by the player after linking is preserved");
  btn.onclick(); loads[5](false); await settle();
  assert.equal(btn.textContent, "STEER THIS GAME WITH A PHONE", "a load failure offers retry, not a misleading STOP");
});

test("host(): private relay swaps one offer/answer and the linked phone can drive", async () => {
  let request, accepted, publicRooms = 0;
  const h = hostHarness({ usingPrivateRelay: () => true,
    makeCode: () => "ABCDEFGH23456789ABCDEFGH23456789",
    hostRoom: async () => { publicRooms++; return { ok: false, error: "not_supported" }; },
    swap: async (o) => { request = o; o.onTick(); return { ok: true, payload: "PRIVATE ANSWER" }; },
    acceptAnswer: async (transport, answer) => { accepted = { transport, answer }; return { ok: true }; },
  });
  await settle();
  assert.equal(publicRooms, 0, "the private mailbox never uses the public multi-guest API");
  assert.equal(request.code, "ABCDEFGH23456789ABCDEFGH23456789"); assert.equal(request.mine, "OFFER");
  assert.equal(h.ui.qrs[0].url, PhonePad.padUrl(request.code, null, "https://relay.test/base"));
  assert.equal(request.slot, "offer"); assert.equal(request.want, "answer");
  assert.equal(accepted.transport, h.hostEnd); assert.equal(accepted.answer, "PRIVATE ANSWER");
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(h.ui.linkedN, 1);
  assert.ok(request.token.cancelled, "linking stops the rendezvous");
  h.clock.t = 100;
  const wire = PhonePadCodec.encodeSample({ seq: 0, thr: 0.8, brk: 0, roll: 0, held: 0 });
  h.padEnd.send(NetTransport.STATE, wire);
  h.hostEnd.pump(100);
  // The exact remote pedal: the wire's throttle past the 0.1 travel threshold, rescaled (W26 row 8).
  assert.equal(h.Input.throttleLevel(), (PhonePadCodec.decodeSample(wire).thr - 0.1) / 0.9, "the accepted answer installs the real Input link");
  h.ctl.cancel(); assert.equal(h.hostEnd.status, "closed"); assert.equal(h.Input.remoteActive(), false);
});

test("host(): cancelling a private exchange ignores a late answer and closes the transport", async () => {
  let resolve, request, accepted = 0;
  const h = hostHarness({ usingPrivateRelay: () => true,
    swap: (o) => { request = o; return new Promise((r) => { resolve = r; }); },
    acceptAnswer: async () => { accepted++; return { ok: true }; },
  });
  await settle(); h.ctl.cancel();
  assert.ok(request.token.cancelled); assert.equal(h.hostEnd.status, "closed");
  resolve({ ok: true, payload: "LATE ANSWER" }); await settle();
  assert.equal(accepted, 0); assert.equal(h.ui.linkedN, 0); assert.equal(h.ctl.state().phase, "cancelled");
});

test("host(): expired private pairing clears the QR and frees a fresh attempt", async () => {
  let finish, request;
  const deps = { usingPrivateRelay: () => true,
    swap: (o) => { request = o; return new Promise((r) => { finish = r; }); } };
  const h = hostHarness(deps);
  h.ui.failedN = 0; h.ui.failed = () => h.ui.failedN++;
  await settle();
  assert.equal(h.ctl.state().phase, "waiting");
  assert.ok(h.ui.qrs.at(-1).url);
  finish({ ok: false, error: "expired", message: "Room expired" });
  await settle();
  assert.equal(h.ctl.state().phase, "failed");
  assert.equal(h.hostEnd.status, "closed");
  assert.equal(request.token.cancelled, true);
  assert.equal(h.ui.qrs.at(-1).url, null, "the expired QR is removed");
  assert.equal(h.ui.failedN, 1, "the platform restores its pairing button exactly once");
  assert.match(h.ui.said.at(-1), /code expired.*STEER THIS GAME WITH A PHONE/);
  h.ctl.cancel();
  const fresh = hostHarness(deps);
  await settle();
  assert.equal(fresh.ctl.state().phase, "waiting");
  assert.ok(fresh.ui.qrs.at(-1).url, "a fresh attempt publishes a new live QR");
  assert.equal(request.token.cancelled, false);
  fresh.ctl.cancel(); finish({ ok: false, error: "cancelled" }); await settle();
});

test("host(): private exchange and unreadable-answer failures release their transport", async () => {
  for (const badAnswer of [false, true]) {
    const h = hostHarness({ usingPrivateRelay: () => true,
      swap: async () => badAnswer ? { ok: true, payload: "BAD ANSWER" } : { ok: false, message: "Relay offline" },
      acceptAnswer: async () => ({ ok: false, message: "Unreadable answer" }),
    });
    await settle();
    assert.equal(h.ctl.state().phase, "failed"); assert.equal(h.hostEnd.status, "closed");
    assert.match(h.ui.said.at(-1), badAnswer ? /Unreadable answer/ : /Relay offline/);
    assert.equal(h.ui.linkedN, 0); h.ctl.cancel();
  }
});

function wakePad(over = {}, extra = {}) {
  const events = {}, requests = [], transports = [], timeouts = [];
  const sb = { URL, URLSearchParams, Promise, Log: { info() {}, warn() {} }, NetTransport,
    setInterval: extra.interval || (() => 1), clearInterval() {},
    // Recorded, never run: a test fires one by hand (the re-dial backoff).
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms, cleared: false }); return timeouts.length; },
    clearTimeout(id) { if (timeouts[id - 1]) timeouts[id - 1].cleared = true; },
    navigator: { wakeLock: { request: () => {
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      requests.push({ resolve, reject }); return promise;
    } } },
    document: { visibilityState: "visible", addEventListener(t, fn) { (events[t] ||= []).push(fn); } },
    addEventListener(t, fn) { (events[t] ||= []).push(fn); },
  };
  sb.window = sb;
  if (extra.location) sb.location = extra.location;
  if (extra.sensor) { sb.DeviceOrientationEvent = extra.sensor === true ? {} : extra.sensor; sb.TiltRoll = TiltRoll; }
  const ctx = vm.createContext(sb);
  // controller.html's order: NetBytes first (PhonePadCodec.makePeerId binds it at call time).
  for (const f of ["js/net/bytes.js", "js/input/pedal-travel.js", "js/input/touch-button-actions.js", "js/input/phone-pad-codec.js", "js/input/haptics.js", "js/input/phone-pad-page.js", "js/input/phone-pad.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const P = vm.runInContext("PhonePad", ctx);
  const dom = { connect: fakeEl(), body: fakeEl(), status: fakeEl(), ...(extra.codeIn ? { codeIn: fakeEl() } : {}), ...(extra.dom || {}) };
  const ctl = P.pad(dom, { href: extra.location ? extra.location.href : undefined, deps: {
    privateRelay: () => false, normalise: (c) => c, valid: () => true, prefetchIce: async () => {},
    rtc: () => {
      let close;
      const t = { status: "open", send: () => true, pump() {}, onMessage() {}, onClose(f) { close = f; },
        close(why) { t.status = "closed"; if (close) close(why); } };
      transports.push(t); return t;
    }, swap: async () => ({ ok: true }), ...over,
  } });
  const lock = () => {
    let onRelease;
    return { releases: 0, addEventListener(_t, fn) { onRelease = fn; },
      release() { this.releases++; return Promise.resolve(); }, signal() { if (onRelease) onRelease(); } };
  };
  return { ctl, dom, requests, transports, timeouts, lock, doc: sb.document, count: (t) => (events[t] || []).length, fire: (t, e) => { for (const fn of events[t] || []) fn(e); } };
}

test("phone wake lock is released on pairing failure, including acquisition arriving after failure", async () => {
  for (const late of [false, true]) {
    let finish;
    const h = wakePad({ swap: () => new Promise((r) => { finish = r; }) });
    const connecting = h.ctl.connect("ABC234"); await settle();
    const lock = h.lock();
    if (!late) { h.requests[0].resolve(lock); await settle(); }
    finish({ ok: false, error: "expired" });
    assert.equal((await connecting).error, "expired");
    if (late) { h.requests[0].resolve(lock); await settle(); }
    assert.equal(lock.releases, 1);
    assert.equal(h.dom.connect.disabled, false);
  }
});

test("phone disconnect releases its lock; stale release events cannot clear a reconnect's lock", async () => {
  const h = wakePad();
  await h.ctl.connect("ABC234");
  const first = h.lock(); h.requests[0].resolve(first); await settle();
  h.transports[0].close(); assert.equal(first.releases, 1);
  await h.ctl.connect("ABC234");
  const second = h.lock(); h.requests[1].resolve(second); await settle();
  first.signal(); h.fire("visibilitychange"); await settle();
  assert.equal(h.requests.length, 2, "old sentinel event cannot cause a duplicate current acquisition");
  h.ctl.cancel(); assert.equal(second.releases, 1);
  assert.equal(h.ctl.state().linked, false);
});

test("page exit cancels pending pairing; its late lock and answer cannot affect a fresh connection", async () => {
  let finish; let swaps = 0;
  const h = wakePad({ swap: () => ++swaps === 1 ? new Promise((r) => { finish = r; }) : Promise.resolve({ ok: true }) });
  const first = h.ctl.connect("ABC234"); await settle();
  h.fire("pagehide");
  assert.equal(h.transports[0].status, "closed");
  h.fire("pageshow"); await settle();
  assert.equal(swaps, 1, "a first pairing cancelled by page exit is not retried");
  await h.ctl.connect("ABC234");
  const current = h.lock(); h.requests[1].resolve(current); await settle();
  const stale = h.lock(); h.requests[0].resolve(stale); finish({ ok: true });
  assert.equal((await first).error, "cancelled"); await settle();
  assert.equal(stale.releases, 1); assert.equal(current.releases, 0);
  assert.equal(h.ctl.state().linked, true);
  h.ctl.cancel(); assert.equal(current.releases, 1);
});

test("the phone names which end died and re-dials the same code after its own wire drops (R3-PHONE-3)", async () => {
  const wires = [], swaps = [];
  const h = wakePad({
    rtc: () => {
      let onClose;
      const t = { status: "open", send: () => true, pump() {}, onMessage() {}, onOpen() {}, onClose(f) { onClose = f; },
        close() { t.fail("local"); }, fail(why) { if (t.status === "closed") return; t.status = "closed"; if (onClose) onClose(why); } };
      wires.push(t); return t;
    },
    swap: async (o) => { swaps.push(o.code); return { ok: true }; },
  });
  await h.ctl.connect("ABC234");
  assert.equal(h.ctl.state().linked, true);
  // This phone's wire failed (it slept / took a call): it says so, and dials again at once.
  wires[0].fail("failed"); await settle();
  assert.deepEqual(swaps, ["ABC234", "ABC234"], "the same code, no rescan");
  assert.equal(h.ctl.state().linked, true, "back on the game");
  // Dropped while the page is hidden: it waits until the player is back in front of it.
  h.doc.visibilityState = "hidden";
  wires[1].fail("disconnected"); await settle();
  assert.match(h.dom.status.textContent, /^Phone connection lost\. Reconnecting…$/);
  assert.equal(swaps.length, 2, "no dial while hidden"); assert.equal(h.ctl.state().linked, false);
  h.doc.visibilityState = "visible"; h.fire("visibilitychange"); await settle();
  assert.equal(swaps.length, 3); assert.equal(h.ctl.state().linked, true);
  // The game's own goodbye ("peer"): it is named, and nothing re-dials.
  wires[2].fail("peer"); await settle();
  assert.match(h.dom.status.textContent, /the game closed the link/);
  h.fire("visibilitychange"); await settle();
  assert.equal(swaps.length, 3); assert.equal(h.ctl.state().linked, false);
  h.ctl.cancel();
});

test("a refused wake lock does not block pairing or reacquisition on visibility return", async () => {
  const h = wakePad();
  await h.ctl.connect("ABC234"); h.requests[0].reject(new Error("denied")); await settle();
  assert.equal(h.ctl.state().linked, true);
  h.fire("visibilitychange"); await settle();
  const lock = h.lock(); h.requests[1].resolve(lock); await settle();
  h.ctl.cancel(); assert.equal(lock.releases, 1);
});

test("a transport closing during controller session setup cannot strand its wake lock or reconnect", async () => {
  const h = wakePad({ rtc: () => ({ status: "closed", onMessage() {}, onClose(f) { f(); }, onOpen() {}, close() {} }) });
  assert.equal((await h.ctl.connect("ABC234")).error, "cancelled");
  const lock = h.lock(); h.requests[0].resolve(lock); await settle();
  assert.equal(lock.releases, 1); assert.equal(h.ctl.state().linked, false);
  assert.equal(h.dom.connect.disabled, false);
  assert.equal((await h.ctl.connect("ABC234")).error, "cancelled", "a second attempt is not stuck busy");
});

test('host recovery timing comes only from actual public subscription and clears on cancel', async () => {
  let roomOptions;
  const h = hostHarness({ hostRoom: async o => { roomOptions = o; return { ok: true, startedAt: 1234, deadlineAt: 7777, stop() {} }; } });
  const updates = []; h.ui.recovery = r => updates.push(r);
  await settle();
  assert.deepEqual(h.ctl.state().recovery, { phase: 'waiting', reconnecting: false, publicRelay: true, startedAt: 1234, deadlineAt: 7777 });
  roomOptions.onTick(); assert.equal(updates.at(-1).deadlineAt, 7777);
  roomOptions.onFail({ error: 'expired', message: 'expired' });
  assert.equal(h.ctl.state().recovery.deadlineAt, null); assert.equal(h.ctl.state().recovery.reconnecting, false);
  h.ctl.cancel(); assert.equal(h.ctl.state().recovery.deadlineAt, null); assert.equal(updates.at(-1).phase, 'cancelled');
  const legacy = hostHarness(); await settle(); assert.equal(legacy.ctl.state().recovery.deadlineAt, null, 'missing transport timing never invents a countdown'); legacy.ctl.cancel();
  const privateHost = hostHarness({ usingPrivateRelay: () => true, swap: async () => ({ ok: false, error: 'expired' }) });
  await settle(); assert.equal(privateHost.ctl.state().recovery.publicRelay, false); assert.equal(privateHost.ctl.state().recovery.deadlineAt, null); privateHost.ctl.cancel();
});

test("PhonePairingUI cancel() and start() clear a visible recovery note and MAKE NEW CODE", async () => {
  const nodes = new Map();
  const G = { els: {}, store: {}, camMode: 1, announce() {}, setCamMode() {},
    $(id) { if (!nodes.has(id)) nodes.set(id, fakeEl()); return nodes.get(id); } };
  let hostN = 0;
  const context = vm.createContext({
    G, Date, document: { createElement: () => fakeEl() }, PhysicsConsts: {}, CamModes: { CAM_MODES: [{ id: "helmet" }] },
    PhonePad: { padUrl: () => "https://apex.test/controller.html",
      host() { hostN++; return { cancel() {}, recovery() {} }; } },
    LobbyCodes: { paintQr() {} },
  });
  const ui = loadPairingUI(context).create(G, () => {}, () => false);
  const [note, button] = G.$("pm-phonepad-box").children;
  note.textContent = "Reconnecting — same code available for up to 12 seconds. Or choose MAKE NEW CODE.";
  button.hidden = false;
  ui.cancel();
  assert.equal(note.textContent, "", "cancel clears stale recovery copy");
  assert.equal(button.hidden, true, "cancel hides MAKE NEW CODE");
  note.textContent = "Reconnecting…";
  button.hidden = false;
  ui.start();
  assert.equal(note.textContent, "", "start resets recovery before a new pairing");
  assert.equal(button.hidden, true, "start hides MAKE NEW CODE until recovery fires again");
  assert.equal(hostN, 1, "start hosted once");
  ui.cancel();
});

test('PlatformSession MAKE NEW CODE cancels the current owner before replacement and private relay has no countdown', async () => {
  const nodes = new Map(), hosts = [], order = [];
  const G = { els: {}, store: {}, camMode: 1, announce() {}, setCamMode(i) { this.camMode = i; },
    $(id) { if (!nodes.has(id)) nodes.set(id, fakeEl()); return nodes.get(id); } };
  const context = vm.createContext({ G, Date, I18n: i18nStub(), document: { createElement: () => fakeEl() }, PhysicsConsts: {}, CamModes: { CAM_MODES: [{ id: 'helmet' }] },
    PhonePad: { padUrl: () => 'https://apex.test/controller.html', host(options) { const id = hosts.length; order.push('host' + id); const h = { options, cancel() { order.push('cancel' + id); options.recovery({ phase: 'cancelled', publicRelay: true }); } }; hosts.push(h); return h; } } });
  loadPairingUI(context);
  vm.runInContext(read('js/ui/platform-session.js'), context, { filename: absSrc("js/ui/platform-session.js") });
  vm.runInContext('PlatformSession.create(G, { ensureNet: async () => true }).wirePhone()', context);
  G.$('pm-phonepad').onclick(); await settle();
  const [note, button] = G.$('pm-phonepad-box').children;
  hosts[0].options.recovery({ phase: 'waiting', reconnecting: true, publicRelay: true, deadlineAt: Date.now() + 5000 });
  assert.match(note.textContent, /same code available for up to [45] seconds/); assert.equal(button.hidden, false);
  button.onclick(); await settle(); assert.deepEqual(order, ['host0', 'cancel0', 'host1']);
  hosts[1].options.recovery({ phase: 'waiting', reconnecting: true, publicRelay: false, deadlineAt: Date.now() + 5000 });
  assert.equal(note.textContent, '', 'private relay never claims same-code automatic recovery');
  G.$('pm-phonepad').onclick();
});

// #2198: an expired desktop room left its dead QR up under VS FRIEND copy, with
// the button still reading STOP PAIRING and the pending transport open.
test("host(): an expired pairing room takes the QR down, says so for a phone, and frees the button (#2198)", async () => {
  const h = hostHarness();
  h.ui.failedN = 0; h.ui.failed = () => h.ui.failedN++;
  await settle();
  assert.equal(h.ctl.state().phase, "waiting");
  h.room.onFail({ error: "expired", message: "Nobody answered that code. Check the six characters…" });
  assert.equal(h.ctl.state().phase, "failed");
  assert.deepEqual(h.ui.qrs.at(-1), { url: null, code: null }, "the dead QR is taken down");
  assert.match(h.ui.said.at(-1), /^!The code expired — press STEER THIS GAME WITH A PHONE for a new one/);
  assert.equal(h.ui.failedN, 1, "the page resets its button");
  assert.equal(h.ui.lostN, 0, "a first pairing that expired is not a lost phone");
  assert.equal(h.hostEnd.status, "closed", "the pending pairing transport is released");
  h.ctl.cancel();
});

test("#16305: a joiner who answered just before the code expires still pairs when the link opens", async () => {
  const net = bootPhoneNetNostr();
  assert.equal(net.NetNostr.HOST_TIMEOUT_MS, 120000, "the window the test clock holds");
  let expireFails = 0;
  let roomSub = null;
  let releaseAccept = null;
  const h = hostHarness({
    acceptAnswer: () => new Promise((r) => { releaseAccept = () => r({ ok: true }); }),
    hostRoom: async (o) => {
      roomSub = await net.NetRendezvous.hostRoom({
        ...o,
        onFail: (r) => {
          if (r && r.error === "expired") expireFails++;
          o.onFail(r);
        },
      });
      return roomSub;
    },
  });
  h.hostEnd.status = "connecting";   // the channel opens only after the code deadline
  await settle();
  await net.untilSockets(1);
  net.sockets[0].open();
  await net.tick();
  assert.equal(h.ctl.state().phase, "waiting");
  assert.ok(roomSub && roomSub.deadlineAt > net.clock.t, "the nostr host window is running");
  net.advanceTo(roomSub.deadlineAt - 25);
  await postPhonePadAnswer(net, h.ctl.state().code, "JOINER-ANSWER");
  await net.until(() => releaseAccept);
  assert.equal(h.ctl.state().phase, "connecting", "the joiner was heard near the code deadline");
  releaseAccept();
  await settle();
  net.advanceTo(roomSub.deadlineAt + 40);
  await settle();
  assert.equal(expireFails, 0, "the host code timer stops once a joiner is accepted");
  assert.equal(h.ctl.state().phase, "connecting", "past the deadline, still waiting for the channel");
  h.hostEnd.status = "open";
  h.hostEnd._emit("open");
  await settle();
  assert.equal(h.ctl.state().phase, "linked", "the phone pairs once the channel opens");
  h.ctl.cancel();
});

test("#16305: a rejected host answer leaves the code timer running", async () => {
  const net = bootPhoneNetNostr();
  let roomSub = null;
  let heard = 0;
  const h = hostHarness({
    acceptAnswer: async () => { heard++; return { ok: false, error: "wrong_offer" }; },
    hostRoom: async (o) => {
      roomSub = await net.NetRendezvous.hostRoom(o);
      return roomSub;
    },
  });
  await settle();
  await net.untilSockets(1);
  net.sockets[0].open();
  await net.tick();
  await postPhonePadAnswer(net, h.ctl.state().code, "JUNK-ANSWER");
  await net.until(() => heard);
  await settle();
  assert.equal(heard, 1, "the answer reached the host");
  assert.equal(h.ctl.state().phase, "waiting", "a stale answer goes back to waiting");
  net.advanceTo(roomSub.deadlineAt + 40);
  await settle();
  assert.equal(h.ctl.state().phase, "failed", "the room still expires when nobody is accepted");
  h.ctl.cancel();
});

// #2198: redialNow() cleared `redial` before connect(), and only onClose re-armed
// it — so a re-dial that landed before the game re-hosted (expired / reply
// failed) was the last try, though the game keeps the code open for 120 s.
test("phone: a failed re-dial is retried on a backoff, and links with no CONNECT tap (#2198)", async () => {
  const wires = [], swaps = [];
  let answer = [{ ok: true }, { ok: false, error: "expired" }, { ok: true }];
  const h = wakePad({
    rtc: () => {
      let onClose;
      const t = { status: "open", send: () => true, pump() {}, onMessage() {}, onOpen() {}, onClose(f) { onClose = f; },
        close() { t.fail("local"); }, fail(why) { if (t.status === "closed") return; t.status = "closed"; if (onClose) onClose(why); } };
      wires.push(t); return t;
    },
    swap: async (o) => { swaps.push(o.code); return answer.shift() || { ok: false, error: "expired" }; },
  }, { codeIn: true, dom: { stopConnect: fakeEl() } });
  h.dom.codeIn.value = "ABC234";
  h.dom.connect.dispatch("click"); await settle();
  assert.equal(h.ctl.state().linked, true);
  wires[0].fail("failed"); await settle();
  assert.equal(swaps.length, 2, "the wire drop re-dials at once");
  assert.equal(h.ctl.state().linked, false, "…and that re-dial found the code not hosted yet");
  const armed = h.timeouts.filter((t) => !t.cleared && t.ms >= 1000);
  assert.equal(armed.length, 1, "the failed re-dial is re-armed on a backoff");
  assert.match(h.dom.status.textContent, /reconnecting/i);
  armed[0].ran = true; armed[0].fn(); await settle();
  assert.equal(swaps.length, 3); assert.equal(h.ctl.state().linked, true, "linked again with no CONNECT tap");

  // Three failed retries give up and say so; a manual CONNECT clears the timer.
  answer = [];
  wires[wires.length - 1].fail("failed"); await settle();
  for (let i = 0; i < 3; i++) {
    const next = h.timeouts.filter((t) => !t.cleared && t.ms >= 1000 && !t.ran);
    assert.equal(next.length, 1, "retry " + (i + 1) + " is armed");
    next[0].ran = true; next[0].fn(); await settle();
  }
  assert.equal(h.timeouts.filter((t) => !t.cleared && t.ms >= 1000 && !t.ran).length, 0, "capped at three retries");
  assert.equal(h.dom.connect.hidden, false);
  assert.equal(h.dom.connect.disabled, false);
  assert.equal(h.dom.codeIn.value, "ABC234", "CONNECT still has the original code");
  assert.match(h.dom.status.textContent, /scan.*QR.*type.*current.*code.*CONNECT/i);
  const total = h.timeouts.filter((t) => t.ms >= 1000).reduce((n, t) => n + t.ms, 0);
  assert.ok(total <= 90000, "the retries fit inside the game's 120 s re-host window (" + total + " ms)");
  h.dom.codeIn.value = "XYZ567";
  answer = [{ ok: true }];
  h.dom.connect.dispatch("click"); await settle();
  assert.equal(swaps.at(-1), "XYZ567", "manual retry uses the replacement code");
  assert.equal(h.ctl.state().linked, true);
  h.ctl.cancel();
});

test("phone hold controls accept Space and Enter without cancelling another held contact", () => {
  const dom = { gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(), body: fakeEl() };
  dom.body.classList.contains = (name) => dom.body.classes.has(name);
  const ctl = PhonePad.pad(dom);
  try {
    for (const [control, stateKey] of [[dom.gas, "thr"], [dom.brake, "brk"], [dom.lookBack, "held"]]) {
      control.dispatch("keydown", { key: " " });
      assert.equal(ctl.state()[stateKey], 1);
      control.dispatch("keydown", { key: "Enter" });
      control.dispatch("keyup", { key: " " });
      assert.equal(ctl.state()[stateKey], 1, "the other key is still down");
      control.dispatch("pointerdown", { pointerId: 11, clientY: 200 });
      control.dispatch("keyup", { key: "Enter" });
      assert.equal(ctl.state()[stateKey], 1, "the finger is still down");
      control.dispatch("pointerup", { pointerId: 11 });
      assert.equal(ctl.state()[stateKey], 0);
      control.dispatch("keydown", { key: " " });
      control.dispatch("blur");
      assert.equal(ctl.state()[stateKey], 0, "focus loss releases the keyboard hold");
      control.dispatch("keyup", { key: " " });
      assert.equal(ctl.state()[stateKey], 0);
    }
    dom.body.classes.add("throttle-auto");
    dom.gas.dispatch("keydown", { key: " " });
    assert.equal(ctl.state().thr, 0, "automatic throttle retains its pointer-disabled behavior for keyboard");
    for (const id of ["gas", "brake"]) {
      assert.match(read("controller.html"), new RegExp('<div id="' + id + '"[^>]+tabindex="0"'), "pedal can receive keyboard focus");
    }
  } finally { ctl.cancel(); }
});

test("requestSensor attaches deviceorientation once across arm + connect (D·W18d)", async () => {
  // SCAN arms the sensor inside its gesture, then CONNECT calls requestSensor
  // again while sensorOn is still false (no orientation event yet). Without an
  // attach guard those stack: every lean sample()s and paints N times.
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    DeviceOrientationEvent: globalThis.DeviceOrientationEvent,
  };
  const orient = [];
  globalThis.document = { hidden: false, addEventListener() {}, visibilityState: "visible" };
  globalThis.window = {
    addEventListener(type, fn) { if (type === "deviceorientation") orient.push(fn); },
  };
  globalThis.DeviceOrientationEvent = {};   // present, no permission gate
  let receive, closed, ctl;
  const transport = {
    status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose(f) { closed = f; },
    send() { return true; }, pump() {}, close() { this.status = "closed"; if (closed) closed("local"); },
  };
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl() };
  try {
    ctl = PhonePad.pad(dom, { deps: {
      rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true,
      privateRelay: () => false, swap: async () => ({ ok: true }),
    } });
    assert.equal(await ctl.armSensor(), true);
    assert.equal(orient.length, 1, "first arm attaches once");
    assert.equal(await ctl.armSensor(), true);
    assert.equal(orient.length, 1, "a second arm is a no-op");
    assert.equal(ctl.state().sensorOn, false, "sensorOn waits for a real reading");
    await ctl.connect("ABC234");
    assert.equal(orient.length, 1, "connect after arm must not stack another listener");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    orient[0]({ beta: 0, gamma: -20 });
    assert.equal(ctl.state().sensorOn, true);
    assert.equal(orient.length, 1, "a live reading does not re-attach");
  } finally {
    if (ctl) ctl.cancel();
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
});

test("a refused motion permission leaves the phone page without a sensor listener, and a later grant attaches one", async () => {
  const refusals = {
    denied: () => Promise.resolve("denied"),
    rejected: () => Promise.reject(new Error("NotAllowedError")),
    thrown: () => { throw new Error("NotAllowedError"); },
  };
  for (const [name, refuse] of Object.entries(refusals)) {
    let answer = refuse;
    const h = wakePad({}, { sensor: { requestPermission: () => answer() } });
    assert.equal(await h.ctl.armSensor(), false, name + ": no data to expect");
    assert.equal(h.count("deviceorientation"), 0, name + ": nothing attached");
    answer = () => Promise.resolve("granted");
    assert.equal(await h.ctl.armSensor(), true, name + ": the next tap can still grant it");
    assert.equal(h.count("deviceorientation"), 1, name + ": and attaches once");
  }
});

test("phone touch steering restores the remaining held arrow and ignores old-key repeats", async () => {
  let receive, closed;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose(f) { closed = f; }, send() { return true; }, pump() {}, close() { this.status = "closed"; if (closed) closed("local"); } };
  const dom = { steer: fakeEl() };
  const ctl = PhonePad.pad(dom, { deps: {
    rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true,
    privateRelay: () => false, swap: async () => ({ ok: true }),
  } });
  try {
    await ctl.connect("ABC234");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    assert.equal(ctl.setSteeringMode("touch"), true);
    dom.steer.dispatch("pointerdown", { pointerId: 41, pointerType: "mouse", button: 2, clientX: 10 });
    dom.steer.dispatch("pointermove", { pointerId: 41, clientX: 100 });
    assert.equal(ctl.state().steer, 0, "a secondary mouse press cannot own the touch strip");
    dom.steer.dispatch("pointerdown", { pointerId: 42, pointerType: "touch", button: 0, clientX: 10 });
    dom.steer.dispatch("pointermove", { pointerId: 42, clientX: 50 });
    assert.equal(ctl.state().steer, 1, "an ignored secondary press cannot block the next touch");
    dom.steer.dispatch("pointerup", { pointerId: 42 });
    const key = (type, name, repeat = false) => dom.steer.dispatch(type, { key: name, repeat });
    for (const [first, last, sign] of [["ArrowLeft", "ArrowRight", -1], ["ArrowRight", "ArrowLeft", 1]]) {
      key("keydown", first); key("keydown", last);
      assert.equal(ctl.state().steer, -sign);
      key("keydown", first, true);
      assert.equal(ctl.state().steer, -sign, "a repeat is not a new physical press");
      key("keyup", last);
      assert.equal(ctl.state().steer, sign, "the earlier key remains held");
      key("keyup", first);
      assert.equal(ctl.state().steer, 0);
    }
    key("keydown", "ArrowLeft"); key("keydown", "ArrowRight");
    dom.steer.dispatch("blur");
    assert.equal(ctl.state().steer, 0);
    key("keyup", "ArrowRight");
    assert.equal(ctl.state().steer, 0, "an old lift after blur cannot restore a cleared key");
  } finally { ctl.cancel(); }
});

test("last-touch fallback releases fingers while preserving keyboard pedals and steering", async (t) => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const listeners = {};
  globalThis.document = { hidden: false, addEventListener(type, fn) { (listeners[type] ||= []).push(fn); } };
  globalThis.window = { addEventListener() {} };
  t.mock.timers.enable({ apis: ["setInterval"] });
  let ctl;
  const [transport, host] = NetTransport.loopback({ latencyMs: 0 });
  transport.pump(0); host.pump(0);
  const samples = [];
  host.onMessage((channel, data) => { if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data)); });
  const dom = { gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(), steer: fakeEl() };
  const documentEvent = (type, event) => { for (const fn of listeners[type] || []) fn(event); };
  try {
    ctl = PhonePad.pad(dom, { now: () => 0, deps: { rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true, privateRelay: () => false, swap: async () => ({ ok: true }) } });
    await ctl.connect("ABC234");
    host.send(NetTransport.EVENT, PhonePadCodec.encodeHello("host", false, true));
    ctl.pump();
    for (const type of ["touchend", "touchcancel"]) documentEvent(type, { touches: [] });
    host.pump(0);
    assert.equal(samples.length, 0, "idle touch cleanup sends no state");
    t.mock.timers.tick(PhonePadPage.HEARTBEAT_MS);
    host.pump(0);
    assert.equal(samples.length, 1, "the periodic heartbeat still sends while idle");

    assert.equal(ctl.setSteeringMode("touch"), true);
    for (const release of ["pointerup", "touchend"]) {
      dom.steer.dispatch("pointerdown", { pointerId: 0, clientX: 10 });
      dom.steer.dispatch("pointermove", { pointerId: 0, clientX: 50 });
      assert.equal(ctl.state().steer, 1);
      host.pump(0);
      const before = samples.length;
      if (release === "pointerup") dom.steer.dispatch(release, { pointerId: 0 });
      else documentEvent(release, { touches: [] });
      documentEvent("touchend", { touches: [] });
      host.pump(0);
      assert.equal(samples.length, before + 1, release + " sends one immediate release sample");
      assert.equal(samples.at(-1).steer, 0);
    }
    dom.gas.dispatch("keydown", { key: " " });
    dom.brake.dispatch("keydown", { key: "Enter" });
    dom.steer.dispatch("keydown", { key: "ArrowLeft" });
    for (const type of ["touchend", "touchcancel"]) {
      dom.lookBack.dispatch("pointerdown", { pointerId: 12 });
      assert.equal(ctl.state().held, 1);
      documentEvent(type, { touches: [] });
      assert.equal(ctl.state().held, 0, "lost pointer lift is still recovered");
      assert.equal(ctl.state().thr, 1, type + " preserves held GAS key");
      assert.equal(ctl.state().brk, 1, type + " preserves held BRAKE key");
      assert.equal(ctl.state().steer, -1, type + " preserves held steering key");
    }
    globalThis.document.hidden = true;
    documentEvent("visibilitychange", {});
    for (const field of ["thr", "brk", "held", "steer"]) assert.equal(ctl.state()[field], 0, "backgrounding clears " + field);
  } finally {
    if (ctl) ctl.cancel();
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
});

test("menu stick releases outside its target when pointer capture is refused", () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const docListeners = {}, winListeners = {};
  globalThis.document = { hidden: false, addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); } };
  globalThis.window = { addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); } };
  const fire = (listeners, type, pointerId) => { for (const fn of listeners[type] || []) fn({ pointerId }); };
  const dom = { stick: fakeEl(), nub: fakeEl(), gas: fakeEl() };
  dom.stick.setPointerCapture = () => { throw new Error("capture unavailable"); };
  const timers = fakeTimers();
  let ctl;
  try {
    ctl = PhonePad.pad(dom, { timers });
    dom.gas.dispatch("pointerdown", { pointerId: 11, clientY: 200 });
    for (const [listeners, type] of [[docListeners, "pointerup"], [winListeners, "pointercancel"]]) {
      dom.stick.dispatch("pointerdown", { pointerId: 21, pointerType: "mouse", button: 0, clientX: 95, clientY: 200 });
      assert.equal(timers.pending(), 1, "holding the stick schedules repeats");
      fire(listeners, type, 22);
      assert.equal(timers.pending(), 1, "another pointer cannot release the stick");
      fire(listeners, type, 21);
      assert.equal(timers.pending(), 0, type + " outside the stick cancels repeat");
      assert.ok(!dom.stick.classes.has("on"), "the outside lift frees the pointer slot");
      assert.equal(ctl.state().thr, 1, "the other finger still holds GAS");
    }
  } finally {
    if (ctl) ctl.cancel();
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
});

test("menu stick survives WebKit capture transfer but releases when hidden", () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const docListeners = {}, winListeners = {};
  globalThis.document = { hidden: false, addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); } };
  globalThis.window = { addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); } };
  const dom = { stick: fakeEl(), nub: fakeEl(), gas: fakeEl() };
  dom.stick.isConnected = true;
  dom.stick.getClientRects = () => [{}];
  const timers = fakeTimers();
  let ctl;
  try {
    // Arrange Scale 200%: visual width 100px, local width 50px.
    dom.stick.offsetWidth = 50;
    ctl = PhonePad.pad(dom, { timers });
    dom.stick.dispatch("pointerdown", { pointerId: 21, pointerType: "touch", clientX: 95, clientY: 200 });
    assert.equal(timers.pending(), 1);
    assert.equal(dom.nub.style.transform, "translate(13.8px,0.0px)", "the nub paints at 55% of the visual radius");
    for (const fn of winListeners.resize || []) fn();
    assert.equal(timers.pending(), 0, "rotation invalidates the cached stick box and stops held navigation");
    dom.stick.dispatch("pointerdown", { pointerId: 21, pointerType: "touch", clientX: 95, clientY: 200 });
    dom.gas.dispatch("pointerdown", { pointerId: 22, pointerType: "touch", clientY: 200 });
    dom.stick.dispatch("lostpointercapture", { pointerId: 21 });
    assert.equal(timers.pending(), 1, "another finger stealing capture does not end the held direction");
    assert.ok(dom.stick.classes.has("on"));
    assert.equal(ctl.state().thr, 1);
    for (const fn of docListeners.pointerup || []) fn({ pointerId: 22 });
    assert.equal(timers.pending(), 1, "the other finger lifting cannot end the stick hold");
    for (const fn of winListeners.pointerup || []) fn({ pointerId: 21 });
    assert.equal(timers.pending(), 0, "a real lift outside the stick stops repeats");
    assert.ok(!dom.stick.classes.has("on"));

    dom.stick.dispatch("pointerdown", { pointerId: 23, pointerType: "touch", clientX: 95, clientY: 200 });
    assert.equal(timers.pending(), 1);
    dom.stick.getClientRects = () => [];
    dom.stick.dispatch("lostpointercapture", { pointerId: 23 });
    assert.equal(timers.pending(), 0, "hiding the stick ends its hold even without pointerup");
  } finally {
    if (ctl) ctl.cancel();
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
});

test("phone camera sticks track retargeted pointers without applying an event twice", () => {
  const previous = globalThis.document, listeners = {}, writes = [];
  globalThis.document = { addEventListener(type, fn) { (listeners[type] ||= []).push(fn); } };
  const move = fakeEl(), look = fakeEl(), moveNub = { style: { set translate(value) { writes.push(value); } } };
  move.getClientRects = () => [{}];
  move.isConnected = look.isConnected = true;   // a live stick: losing capture alone is no release (#11722 P3b)
  const cameraPad = { move, look, moveNub, up: fakeEl(), down: fakeEl(), back: fakeEl(), panel: fakeEl(), return: fakeEl() };
  const ctl = PhonePad.pad({ cameraPad });
  try {
    move.dispatch("pointerdown", { pointerId: 21, clientX: 100, clientY: 200 });
    const moveEvent = { pointerId: 21, clientX: 0, clientY: 200, target: move };
    for (const fn of listeners.pointermove || []) fn(moveEvent);
    move.dispatch("pointermove", moveEvent);
    assert.deepEqual(writes, ["60% 0%", "-60% 0%"], "one update per move");

    look.dispatch("pointerdown", { pointerId: 22, clientX: 50, clientY: 200 });
    move.dispatch("lostpointercapture", { pointerId: 21 });
    const retargeted = { pointerId: 21, clientX: 50, clientY: 100, target: look };
    for (const fn of listeners.pointermove || []) fn(retargeted);
    assert.equal(writes.at(-1), "0% -60%", "retargeting the first finger to the other stick still updates its axis");
    for (const fn of listeners.pointerup || []) fn({ pointerId: 22 });
    assert.equal(writes.at(-1), "0% -60%", "the second finger's release leaves the first alone");
    for (const fn of listeners.pointerup || []) fn({ pointerId: 21 });
    assert.equal(writes.at(-1), "0% 0%", "an outside release centers the first stick");
  } finally {
    ctl.cancel();
    if (previous === undefined) delete globalThis.document; else globalThis.document = previous;
  }
});

test("phone controls ignore secondary mouse presses while keeping primary and touch input", () => {
  const dom = { gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(), stick: fakeEl(), buttons: { navDown: fakeEl() } };
  const timers = fakeTimers();
  const ctl = PhonePad.pad(dom, { timers });
  try {
    for (const button of [1, 2]) {
      for (const el of [dom.gas, dom.brake, dom.lookBack, dom.stick, dom.buttons.navDown])
        el.dispatch("pointerdown", { pointerId: 30, pointerType: "mouse", button, clientX: 95, clientY: 200 });
      assert.equal(ctl.state().thr, 0, "a context/auxiliary press cannot stamp GAS");
      assert.equal(ctl.state().brk, 0, "a context/auxiliary press cannot stamp BRAKE");
      assert.equal(ctl.state().held, 0, "a context/auxiliary press cannot hold LOOK BACK");
      assert.equal(timers.pending(), 0, "a context/auxiliary press cannot navigate or repeat");
      for (const el of [dom.gas, dom.brake, dom.lookBack, dom.stick, dom.buttons.navDown]) assert.ok(!el.classes.has("on"));
    }
    for (const pointerType of ["mouse", "touch", "pen"]) {
      dom.gas.dispatch("pointerdown", { pointerId: 31, pointerType, button: 0, clientY: 200 });
      assert.equal(ctl.state().thr, 1, pointerType + " primary press remains full travel");
      dom.gas.dispatch("pointerup", { pointerId: 31 });
      assert.equal(ctl.state().thr, 0);
    }
  } finally { ctl.cancel(); }
});

test("continuous input keeps the 15 ms cap: slides coalesce into the next pump, edges go at once (audit4 UB4/UB5)", () => {
  const sent = [], clock = { t: 1000 }, health = [];
  let thr = 0;
  const transport = { status: "open", onMessage() {}, onOpen() {}, onClose() {}, pump() { return 0; }, close() {},
    send(ch, data) { if (ch === NetTransport.STATE) sent.push(data); return true; } };
  const sess = PhonePad.padSession(transport, { roll: () => null, thr: () => thr, brk: () => 0, held: () => 0 },
    { now: () => clock.t, heartbeat: false, onHealth: (h) => health.push(h) });
  thr = 1; sess.sample(true);
  assert.equal(sent.length, 1, "a press edge is sent at once");
  for (let i = 0; i < 10; i++) { thr = 0.9 - i * 0.05; clock.t += 1; sess.sample(false); }
  assert.equal(sent.length, 1, "ten slide moves inside 15 ms send nothing yet");
  clock.t += 6; sess.pump();
  assert.equal(sent.length, 2, "the next pump past the gap sends ONE coalesced sample");
  const dec = PhonePadCodec.decodeSample(sent[1]);
  assert.ok(dec && Math.abs(dec.thr - 0.45) < 1e-6, "the coalesced sample carries the LATEST travel, got " + (dec && dec.thr));
  clock.t += 20; sess.pump();
  assert.equal(sent.length, 2, "nothing pending: a pump sends nothing");
  thr = 0; sess.sample(true);
  assert.equal(sent.length, 3, "a lift edge ignores the gap");
  assert.equal(health.length, 2, "without a heartbeat, each pump still reports health");
});

test("touch steering: strip width read once per gesture, aria-valuenow an integer percent (audit4 UB4)", async () => {
  let receive, closed, rects = 0;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose(f) { closed = f; }, send() { return true; }, pump() {}, close() { this.status = "closed"; if (closed) closed("local"); } };
  const steer = fakeEl(), aria = [];
  steer.getBoundingClientRect = () => { rects++; return { top: 0, height: 50, left: 0, width: 300 }; };
  steer.setAttribute = (k, v) => { if (k === "aria-valuenow") aria.push(v); };
  const ctl = PhonePad.pad({ steer }, { deps: {
    rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true,
    privateRelay: () => false, swap: async () => ({ ok: true }),
  } });
  try {
    await ctl.connect("ABC234");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    assert.equal(ctl.setSteeringMode("touch"), true);
    steer.dispatch("pointerdown", { pointerId: 5, pointerType: "touch", button: 0, clientX: 100 });
    const r0 = rects;
    for (let x = 101; x <= 140; x++) steer.dispatch("pointermove", { pointerId: 5, clientX: x });
    assert.equal(rects, r0, "40 moves must not call getBoundingClientRect");
    assert.ok(Math.abs(ctl.state().steer - 40 / 120) < 1e-9);
    for (const v of aria) assert.ok(Number.isInteger(Number(v)) && String(Number(v)) === v, "aria-valuenow must be an integer percent, got " + v);
    assert.equal(aria[aria.length - 1], "33");
    assert.ok(aria.length <= 34, "an unchanged percent is not rewritten");
    steer.dispatch("pointerup", { pointerId: 5 });
    assert.equal(aria[aria.length - 1], "0");
  } finally { ctl.cancel(); }
});

// ---------------------------------------------------------------------------
// Audit W26 row 11 (2026-11-10): who may steer. ALLOW / REJECT on the game's
// screen before a phone is accepted, a re-link bound to the admitted peer, the
// phone kept off destructive menu controls, and the phone page's re-dial
// answering a NEWER offer on a fresh transport (js/net swap `reanswer`).
// ---------------------------------------------------------------------------

// A confirm the test answers by hand: { answer(ok), dismissed }.
function handConfirm() {
  const asks = [];
  const confirm = (text) => {
    let settleIt;
    const a = { text, dismissed: 0, result: new Promise((r) => { settleIt = r; }) };
    a.answer = (ok) => settleIt(ok);
    a.dismiss = () => { a.dismissed++; settleIt(false); };
    asks.push(a);
    return a;
  };
  return { asks, confirm };
}
const PEER_A = "a".repeat(32), PEER_B = "b".repeat(32);

test("host(): an answered phone is DEAF until ALLOW on the game screen; REJECT closes it; cancel dismisses the ask (W26 row 11a)", async () => {
  // STALE: freshMs -1 puts every code outside decision B's fresh-code window, so the gate asks.
  const STALE = { freshMs: -1 };
  const c = handConfirm();
  const h = hostHarness({ confirm: c.confirm, ...STALE });
  await settle(); await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(h.ctl.state().phase, "confirming");
  assert.equal(c.asks.length, 1); assert.equal(h.ui.linkedN, 0, "not linked before the player says so");
  assert.equal(h.ui.said.at(-1), "A phone connected — tap ALLOW on this screen to let it steer, or REJECT.");
  assert.equal(h.room.stopped, 1, "one phone per room: the room closes while it asks");
  h.clock.t = 100;
  h.padEnd.send(NetTransport.STATE, PhonePadCodec.encodeSample({ seq: 0, thr: 1, brk: 0, roll: 25, held: 0 }));
  h.padEnd.send(NetTransport.EVENT, PhonePadCodec.encodeEvent("navSelect"));
  h.hostEnd.pump(50);
  assert.equal(h.Input.remoteActive(), false, "its samples do not reach Input");
  assert.equal(h.Input.throttle(), false);
  assert.ok(h.ctl.state().stats.gated >= 2 && h.ctl.state().stats.admitted === false, JSON.stringify(h.ctl.state().stats));
  c.asks[0].answer(true); await settle();
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(h.ui.linkedN, 1);
  h.padEnd.send(NetTransport.STATE, PhonePadCodec.encodeSample({ seq: 1, thr: 0.8, brk: 0, roll: 0, held: 0 }));
  h.hostEnd.pump(100);
  assert.ok(h.Input.throttle() && h.Input.throttleLevel() > 0.7, "ALLOWed: the phone drives");
  h.ctl.cancel();

  const r = handConfirm();
  const no = hostHarness({ confirm: r.confirm, ...STALE });
  await settle(); await no.room.onJoiner(null, "ANSWER"); await settle();
  r.asks[0].answer(false); await settle();
  assert.equal(no.ctl.state().phase, "lost"); assert.equal(no.ui.lostN, 1);
  assert.equal(no.hostEnd.status, "closed", "a rejected phone's transport is closed");
  assert.equal(no.ui.said.at(-1), "!Phone rejected — press STEER THIS GAME WITH A PHONE for a new code.");   // "!" = say(…, bad)
  assert.equal(no.ui.linkedN, 0);

  const d = handConfirm();
  const gone = hostHarness({ confirm: d.confirm, ...STALE });
  await settle(); await gone.room.onJoiner(null, "ANSWER"); await settle();
  gone.ctl.cancel();
  assert.equal(d.asks[0].dismissed, 1, "STOP PAIRING takes the ALLOW card down");
  const e = handConfirm();
  const drop = hostHarness({ confirm: e.confirm, ...STALE });
  await settle(); await drop.room.onJoiner(null, "ANSWER"); await settle();
  drop.padEnd.close(); await settle();
  assert.equal(e.asks[0].dismissed, 1, "a phone that leaves while asked takes the card with it");
  assert.equal(drop.ctl.state().phase, "lost");
});

test("host(): a re-link from the ALLOWed phone is let back in; another peer on the same code is asked again (W26 row 11b)", async () => {
  const c = handConfirm();
  const pairs = [];
  const rtc = () => { const p = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(40 + pairs.length) }); p[0].pump(0); p[1].pump(0); pairs.push(p); return p[1]; };
  const drop = ([padEnd, hostEnd]) => { padEnd.status = hostEnd.status = "closed"; hostEnd._emit("close", "failed"); padEnd._emit("close", "failed"); };
  const hello = (p, id) => { p[0].send(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, id)); p[1].pump(10); };
  const h = hostHarness({ rtc, confirm: c.confirm });
  await settle(); await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(c.asks.length, 0, "decision B: the first phone on the code this screen just minted is not asked");
  hello(pairs[0], PEER_A);   // the phone names itself after it was admitted: still bound to this link
  assert.equal(h.ctl.state().phase, "linked");
  drop(pairs[0]); await settle();
  assert.equal(h.ctl.state().phase, "waiting", "the same code is hosted again");
  await h.room.onJoiner(null, "ANSWER-2"); await settle();
  assert.equal(h.ctl.state().phase, "connecting", "the re-link waits for the phone to name itself");
  hello(pairs[1], PEER_A); await settle();
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(c.asks.length, 0, "the same phone's re-link is not asked");
  drop(pairs[1]); await settle();
  await h.room.onJoiner(null, "ANSWER-3"); await settle();
  hello(pairs[2], PEER_B); await settle();
  assert.equal(h.ctl.state().phase, "confirming", "a different peer answering the re-hosted code is asked, fresh or not");
  assert.equal(c.asks.length, 1);
  h.clock.t = 100;
  pairs[2][0].send(NetTransport.STATE, PhonePadCodec.encodeSample({ seq: 0, thr: 1, brk: 0, roll: 0, held: 0 }));
  pairs[2][1].pump(20);
  assert.equal(h.Input.remoteActive(), false, "and it cannot drive while asked");
  h.ctl.cancel();
});

test("#6621: a stranger on a re-link is REJECTed or times out, the SAME code is hosted again and the real phone re-links; strikes end it", async () => {
  const c = handConfirm();
  const pairs = [];
  let minted = 0;
  const rtc = () => { const p = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(70 + pairs.length) }); p[0].pump(0); p[1].pump(0); pairs.push(p); return p[1]; };
  const drop = ([padEnd, hostEnd]) => { padEnd.status = hostEnd.status = "closed"; hostEnd._emit("close", "wire"); padEnd._emit("close", "wire"); };
  const hello = (p, id) => { p[0].send(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, id)); p[1].pump(10); };
  const join = async (h, id) => { await h.room.onJoiner(null, "ANSWER"); await settle(); hello(pairs.at(-1), id); await settle(); };
  const h = hostHarness({ rtc, confirm: c.confirm, askMs: 30, makeCode: () => { minted++; return "ABC234"; } });
  await settle(); await join(h, PEER_A);
  assert.equal(h.ctl.state().phase, "linked");
  drop(pairs[0]); await settle();
  assert.equal(h.ctl.state().phase, "waiting", "re-link: the same code is hosted again");
  // A stranger answers first and is asked; the player taps REJECT.
  await join(h, PEER_B);
  assert.equal(h.ctl.state().phase, "confirming"); assert.equal(c.asks.length, 1);
  c.asks[0].answer(false); await settle();
  assert.equal(pairs[1][1].status, "closed", "the stranger's transport is closed");
  assert.equal(h.ctl.state().phase, "waiting", "REJECT frees the slot: the room is hosted again, not lost");
  assert.equal(h.ctl.state().code, "ABC234"); assert.equal(minted, 1, "on the SAME code");
  assert.equal(h.ui.lostN, 0, "the page is not told to re-pair");
  // The real phone answers that same code and is let straight back in.
  await join(h, PEER_A);
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(c.asks.length, 1, "the trusted phone is not asked");

  // An ALLOW card nobody answers is a REJECT after askMs: dismissed, the room hosted again.
  drop(pairs.at(-1)); await settle();
  await join(h, PEER_B);
  assert.equal(h.ctl.state().phase, "confirming");
  await new Promise((r) => setTimeout(r, 60)); await settle();
  assert.equal(c.asks.at(-1).dismissed, 1, "the timed-out card is taken down");
  assert.equal(h.ctl.state().phase, "waiting", "a timeout re-hosts like REJECT");
  assert.equal(minted, 1);

  // Strikes: RELINK_STRIKES (3) in one re-link and the code is given up. A stranger that hangs up
  // under the card (no REJECT) is strike 2 and still frees the slot.
  await join(h, PEER_B);
  drop(pairs.at(-1)); await settle();
  assert.equal(h.ctl.state().phase, "waiting", "a stranger leaving before ALLOW re-hosts too");
  assert.equal(h.ui.lostN, 0);
  await join(h, PEER_B); c.asks.at(-1).answer(false); await settle();
  assert.equal(h.ctl.state().phase, "lost", "strike 3: a looping stranger ends the re-link");
  assert.equal(h.ui.lostN, 1);
  assert.equal(h.ui.said.at(-1), "!Phone rejected — press STEER THIS GAME WITH A PHONE for a new code.");
  h.ctl.cancel();
});

test("the codec carries the page's peer id in its hello, hex only (W26 row 11b)", () => {
  const id = PhonePadCodec.makePeerId();
  assert.equal(id.length, 32);
  assert.equal(Buffer.from(id, "hex").toString("hex"), id, "128 bits of lowercase hex: it survives a hex round-trip");
  assert.notEqual(PhonePadCodec.makePeerId(), id);
  assert.equal(PhonePadCodec.decodeEvent(PhonePadCodec.encodeHello("pad", false, true, id)).id, id);
  assert.equal(PhonePadCodec.decodeEvent(PhonePadCodec.encodeHello("pad", false, true, "<script>")).id, undefined, "a junk id is dropped at encode");
  assert.equal(PhonePadCodec.decodeEvent(JSON.stringify({ t: "hi", side: "pad", p: 1, id: "zz" })).id, undefined, "and at decode");
  assert.deepEqual(PhonePadCodec.decodeEvent(PhonePadCodec.encodeHello("host", false, true)), { t: "hi", side: "host", p: 1, haptics: false, steer: true, ack: true, calibratedPedals: true }, "the host advertises calibrated pedals without a peer id");
});

test("link(): with admit() the channel is open but deaf, its haptics and dash wait, and a refusal closes it as 'rejected' (W26 row 11a)", async () => {
  const real = bootInput();
  let hap = null;
  const desk = { clock: real.clock, Input: Object.assign(Object.create(real.Input), {
    setRemoteHaptics(fn) { hap = fn || null; real.Input.setRemoteHaptics(fn); }, remoteHaptics: () => hap }) };
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(12) });
  padEnd.pump(0); hostEnd.pump(0);
  let verdict, seenPeer = null, closedWhy = null, admitted = 0;
  const huds = [];
  padEnd.onMessage((ch, d) => { if (ch === NetTransport.STATE) huds.push(d); });
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => desk.clock.t, doc: null, hud: () => ({ gear: 3, kmh: 100, state: "race" }),
    admit: (p) => { seenPeer = p; return new Promise((r) => { verdict = r; }); },
    onAdmitted: () => { admitted++; }, onClose: (why) => { closedWhy = why; } });
  padEnd.send(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", true, true, PEER_A));
  desk.clock.t = 100; hostEnd.pump(10); link.pump(); padEnd.pump(100);
  assert.equal(seenPeer.id, PEER_A, "the hello names the peer"); assert.equal(seenPeer.fp, null, "a loopback has no DTLS fingerprint");
  assert.equal(desk.Input.remoteHaptics(), null, "no buzzing a phone nobody allowed");
  assert.equal(huds.filter((d) => d.startsWith('["H"')).length, 0, "no dash to it either");
  verdict(true); await settle();
  assert.equal(admitted, 1); assert.equal(typeof desk.Input.remoteHaptics(), "function");
  assert.equal(link.stats().admitted, true);

  const [p2, h2] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(13) });
  p2.pump(0); h2.pump(0);
  PhonePad.link(h2, { input: desk.Input, pump: false, doc: null, admit: () => false, onClose: (why) => { closedWhy = why; } });
  await settle();
  assert.equal(closedWhy, "rejected"); assert.equal(h2.status, "closed");
  link.close();
});

test("ALLOW / REJECT card: touch-sized, fits a phone landscape, ignores a synthetic click (W26 row 11a)", async () => {
  const mk = (tag) => {
    const n = { tagName: tag.toUpperCase(), style: {}, attrs: {}, kids: [], listeners: {}, parentNode: null, textContent: "", id: "",
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(c) { c.parentNode = this; this.kids.push(c); return c; },
      removeChild(c) { this.kids = this.kids.filter((k) => k !== c); c.parentNode = null; },
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      click(e) { for (const f of this.listeners.click || []) f(e); } };
    return n;
  };
  const doc = { body: mk("body"), createElement: mk };
  const ask = PhonePad.askOnScreen(doc, "A phone joined.");
  const box = doc.body.kids[0];
  assert.equal(box.attrs.role, "alertdialog"); assert.equal(box.style.position, "fixed");
  const card = box.kids[0];
  assert.ok(parseInt(card.style.maxWidth, 10) <= 440 && card.style.maxHeight === "100%" && card.style.overflow === "auto", "fits 844x390 and scrolls if it must");
  const buttons = card.kids[2].kids;
  assert.deepEqual(buttons.map((b) => b.textContent), ["ALLOW", "REJECT"]);
  for (const b of buttons) assert.ok(parseInt(b.style.minHeight, 10) >= 44 && parseInt(b.style.minWidth, 10) >= 44, "touch targets >= 44 px");
  let settled = null; ask.result.then((v) => { settled = v; });
  buttons[0].click({ isTrusted: false }); await settle();
  assert.equal(settled, null, "the phone's SELECT is a synthetic click: not an ALLOW");
  assert.equal(doc.body.kids.length, 1);
  buttons[0].click({ isTrusted: true }); await settle();
  assert.equal(settled, true); assert.equal(doc.body.kids.length, 0, "the card goes away");
  const no = PhonePad.askOnScreen(doc, "x"); doc.body.kids[0].kids[0].kids[2].kids[1].click({ isTrusted: true });
  assert.equal(await no.result, false);
  assert.equal(await PhonePad.askOnScreen(null, "x").result, false, "no screen to ask on: nobody is allowed");
});

test("menu pad: a PHONE's SELECT will not press RESET / DELETE / IMPORT; XR (the local player) and plain buttons still do (W26 row 11c)", () => {
  const { Input, sb } = bootInput();
  const btn = (props) => ({ tagName: "BUTTON", disabled: false, clicks: 0, click() { this.clicks++; }, matches: () => true,
    dispatchEvent: () => true, getAttribute(k) { return (this.attrs || {})[k] ?? null; }, ...props });
  const all = [];
  const layer = { tagName: "DIV", contains: (n) => all.includes(n), dispatchEvent: () => true };
  sb.MenuNav = { activeLayer: () => layer, FOCUSABLE: "button" };
  sb.UiLayers = { top: () => layer, navOpen: () => true, anyOpen: () => true };
  const press = (b) => { all.push(b); sb.document.activeElement = b; return Input.remoteEvent("navSelect"); };
  const blocked = [
    btn({ id: "pm-keys-reset", textContent: "RESET KEYS" }),
    btn({ className: "cr-slot-del armed", textContent: "DELETE?" }),
    btn({ textContent: "IMPORT SHARE CODE" }),
    btn({ id: "fb-del", textContent: "DEL" }),
    btn({ textContent: "OK", dataset: { destructive: "" } }),
    { ...btn({}), tagName: "INPUT", type: "file" },
  ];
  for (const b of blocked) { assert.equal(press(b), false, "refused: " + (b.textContent || b.type)); assert.equal(b.clicks, 0); }
  const allowed = [btn({ textContent: "RESUME" }), btn({ id: "hud-delta", textContent: "DELTA" }), btn({ textContent: "CLEARANCE MODEL" }),
    btn({ textContent: "RESET KEYS", dataset: { destructive: "false" } })];
  for (const b of allowed) { assert.equal(press(b), true); assert.equal(b.clicks, 1, "pressed: " + b.textContent); }
  sb.performance = { now: () => 500 };
  Input.remoteSample({ source: "xr", steer: 0, thr: 0, brk: 0 });
  const local = blocked[0]; local.clicks = 0;
  assert.equal(press(local), true); assert.equal(local.clicks, 1, "the XR controllers are the player in the room");
});

// #7414 (ledger #7346 row 5): under VR DRIVING = EXISTING CONTROLS (or XR with no pad) XR never sends a
// remoteSample, so it never owns the remote lane; its A/X SELECT must still press RESET / DELETE / IMPORT.
test("menu pad: XR's SELECT presses a destructive control while XR does not own the drive lane; the phone's still does not (#7414)", () => {
  const { Input, sb } = bootInput();
  for (const f of ["js/xr/xr-rig.js", "js/xr/xr-input.js"]) vm.runInContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  const XrInput = vm.runInContext("XrInput", sb);
  const all = [];
  const layer = { tagName: "DIV", contains: (n) => all.includes(n), dispatchEvent: () => true };
  sb.MenuNav = { activeLayer: () => layer, FOCUSABLE: "button" };
  sb.UiLayers = { top: () => layer, navOpen: () => true, anyOpen: () => true };
  const reset = { tagName: "BUTTON", id: "pm-keys-reset", textContent: "RESET KEYS", disabled: false, clicks: 0, click() { this.clicks++; },
    matches: () => true, dispatchEvent: () => true, getAttribute: () => null };
  all.push(reset); sb.document.activeElement = reset;
  sb.performance = { now: () => 500 };
  Input.remoteSample({ source: "phone", roll: 0, thr: 0, brk: 0 });   // a paired phone holds the lane
  const aDown = { handedness: "right", targetRayMode: "tracked-pointer",
    gamepad: { axes: [0, 0, 0, 0], buttons: [0, 0, 0, 0, 1, 0].map((v) => ({ value: v })) } };
  const latch = {};
  const mapped = XrInput.mapFrame([aDown], latch, { driving: false, menuOpen: true, overlay: true });
  assert.deepEqual(Array.from(mapped.events), ["navSelect"]);
  XrInput.inject(Input, mapped);
  assert.equal(reset.clicks, 1, "XR's A pressed RESET though the phone owns the remote lane");
  assert.equal(Input.remoteEvent("navSelect"), false, "the phone's own SELECT is still refused");
  assert.equal(reset.clicks, 1);
});

test("pad(): a re-dial passes reanswer and answers a NEWER offer on a FRESH transport, the session moving with it (W26 row 11)", async () => {
  const made = [];
  const fake = () => {
    const t = { status: "connecting", sent: [], closed: 0, handlers: {},
      onMessage(f) { t.handlers.message = f; }, onClose(f) { t.handlers.close = f; }, onOpen(f) { t.handlers.open = f; },
      close() { t.closed++; t.status = "closed"; }, send(ch, d) { t.sent.push(d); return true; }, pump() { return 0; },
      stats: () => ({ connection: t.status === "open" ? "connected" : "new" }) };
    made.push(t); return t;
  };
  let swapOpts = null;
  const accepted = [];
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), buttons: {}, hud: lcd() };
  const ctl = PhonePad.pad(dom, { peerId: PEER_A, deps: {
    rtc: fake, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
    swap: async (o) => { swapOpts = o; const ans = await o.reply("OFFER-1"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
    acceptInvite: async (t, invite) => { accepted.push([made.indexOf(t), invite]); return { ok: true, code: "ANS-" + invite }; },
  } });
  try {
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    assert.equal(swapOpts.reanswer, true, "the swap is asked to hand over a newer offer");
    assert.equal(swapOpts.token.cancelled, false, "still listening while the first answer is unconnected");
    // The relay replayed the dead link's offer; the game posts a newer one.
    assert.equal(await swapOpts.reply("OFFER-2"), "ANS-OFFER-2");
    assert.deepEqual(accepted, [[0, "OFFER-1"], [1, "OFFER-2"]], "an answered connection never takes a second offer");
    assert.equal(made[0].closed, 1, "the superseded transport is closed");
    assert.equal(ctl.state().linked, true, "the session moved to the fresh transport");
    // A third offer arrives while the second is connecting. Its async answer
    // finishes AFTER the second link opens and the relay stops listening.
    const late = swapOpts.reply("OFFER-3");
    assert.equal(made.length, 3);
    made[1].status = "open"; made[1].handlers.open();
    assert.equal(await late, null, "a late answer must not tear down a working controller");
    assert.equal(made[1].closed, 0);
    assert.equal(made[2].closed, 1, "the unused connection is disposed");
    assert.ok(dom.body.classes.has("awaiting"), "and it opens there");
    made[1].handlers.message(NetTransport.STATE, PhonePadCodec.encodeHud({ gear: 0, kmh: 0, rpm: 0, lap: 0, laps: 0, pos: 0, cars: 0, ers: 0, flags: 0, caution: 0, lastLapMs: 0, state: "menu", team: "" }));
    assert.ok(dom.body.classes.has("linked") && !dom.body.classes.has("awaiting"), "the game's first dash shows its surface");
    assert.equal(JSON.parse(made[1].sent[0]).id, PEER_A, "its hello names the page");
    assert.equal(swapOpts.token.cancelled, true, "a link that is up stops the rendezvous");
    assert.equal(await swapOpts.reply("OFFER-4"), null, "an open link keeps its offer");
    assert.equal(made.length, 3);
    made[0].handlers.close && made[0].handlers.close("local");
    assert.equal(ctl.state().linked, true, "the superseded session's close is not a drop");
  } finally { ctl.cancel(); }
});

// ---------------------------------------------------------------------------
// #5739 (hunt 2026-11-18): the ALLOW card pauses a running race, a page that
// goes away suspends (the game re-hosts), an answer to a consumed offer has a
// deadline, and a new #pad= link into an open tab is read.
// ---------------------------------------------------------------------------

test("#5739 row 3: host() tells the shell the ALLOW card is coming BEFORE it covers the screen", async () => {
  const c = handConfirm();
  const order = [];
  const h = hostHarness({ confirm: (t) => { order.push("confirm"); return c.confirm(t); }, freshMs: -1 });   // a code outside the fresh window asks
  h.ui.asking = () => order.push("asking");
  await settle(); await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(h.ctl.state().phase, "confirming");
  assert.deepEqual(order, ["asking", "confirm"]);
  c.asks[0].answer(true); await settle();
  assert.equal(h.ctl.state().phase, "linked");
  assert.deepEqual(order, ["asking", "confirm"], "ALLOW itself asks nothing more");
  h.ctl.cancel();
});

test("#5739 row 3: PlatformSession pauses a running SOLO race under the ALLOW card — not a net race, a menu, or a paused race", async () => {
  const elements = new Map(), hosts = [], pauses = [];
  const G = { els: {}, store: {}, camMode: 1, state: "race", paused: false, announce() {}, setCamMode(i) { this.camMode = i; },
    netPlay: { active: () => false },
    $(id) { if (!elements.has(id)) elements.set(id, fakeEl()); return elements.get(id); } };
  const context = vm.createContext({ G, I18n: i18nStub(), document: { createElement: () => fakeEl() }, PhysicsConsts: {}, CamModes: { CAM_MODES: [{ id: "helmet" }] },
    ensureNet: () => Promise.resolve(true), starting: false, setPaused: (p, why) => { pauses.push([p, why]); G.paused = p; },
    PhonePad: { padUrl: () => "https://apex.test/controller.html", host(options) { const h = { options, cancel() {} }; hosts.push(h); return h; } },
  });
  loadPairingUI(context);
  vm.runInContext(read("js/ui/platform-session.js"), context, { filename: absSrc("js/ui/platform-session.js") });
  vm.runInContext("PlatformSession.create(G, { ensureNet, setPaused, netStarting: () => starting }).wirePhone();", context);
  G.$("pm-phonepad").onclick(); await settle();
  assert.equal(hosts.length, 1);
  const asking = hosts[0].options.asking;
  asking();
  assert.deepEqual(pauses, [[true, "phone-confirm"]], "solo race: paused under the card");
  asking();
  assert.equal(pauses.length, 1, "already paused: no second pause");
  G.paused = false; G.state = "count"; asking();
  assert.deepEqual(pauses.at(-1), [true, "phone-confirm"], "the countdown pauses too");
  G.paused = false; G.state = "menu"; asking();
  G.state = "race"; G.netPlay.active = () => true; asking();
  assert.equal(pauses.length, 2, "a menu or a VS FRIEND race is never paused");
  G.netPlay.active = () => false; context.starting = true; asking();
  assert.equal(pauses.length, 2, "nor a friend race still building, before NetPlay starts (#16304)");
});

test("#5739 row 4: a pad that SUSPENDS (page going away) is re-hosted on the same code; a plain close is still final", async () => {
  const pairs = [];
  const rtc = () => { const p = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(70 + pairs.length) }); p[0].pump(0); p[1].pump(0); pairs.push(p); return p[1]; };
  const h = hostHarness({ rtc });
  h.ui.relinkN = 0; h.ui.relinking = () => h.ui.relinkN++;
  await settle(); await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(h.ctl.state().phase, "linked");
  const src = { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 };
  const pad = PhonePad.padSession(pairs[0][0], src, { heartbeat: false, now: () => h.clock.t });
  pad.sendSuspend(); pad.close();
  pairs[0][1].pump(1e6); await settle();
  assert.equal(h.ctl.state().phase, "waiting", "the room is open again, not lost");
  assert.equal(h.ctl.state().code, "ABC234");
  assert.equal(h.ui.relinkN, 1); assert.equal(h.ui.lostN, 0);
  assert.equal(pairs.length, 2, "a fresh transport for the re-dial");
  assert.deepEqual(PhonePadCodec.decodeEvent(PhonePadCodec.encodeSuspend()), { t: "sus" });
  await h.room.onJoiner(null, "ANSWER-2"); await settle();
  assert.equal(h.ctl.state().phase, "linked");
  pairs[1][0].close(); pairs[1][1].pump(1e6); await settle();
  assert.equal(h.ctl.state().phase, "lost", "no suspend first: the phone's goodbye stays final");
  assert.equal(h.ui.lostN, 1);
});

test("#5739 row 4: pagehide on a LINKED controller sends suspend, and pageshow re-dials the same code", async () => {
  const wires = [], swaps = [];
  const h = wakePad({
    rtc: () => {
      let onClose;
      const t = { status: "open", sent: [], send(ch, d) { t.sent.push(d); return true; }, pump() {}, onMessage(f) { t.receive = f; }, onOpen() {}, onClose(f) { onClose = f; },
        close() { if (t.status === "closed") return; t.status = "closed"; if (onClose) onClose("local"); } };
      wires.push(t); return t;
    },
    swap: async (o) => { swaps.push(o.code); return { ok: true }; },
  });
  await h.ctl.connect("ABC234");
  assert.equal(h.ctl.state().linked, true);
  const hello = PhonePadCodec.encodeHello("host", false, true);
  wires[0].receive(NetTransport.EVENT, hello);
  assert.equal(h.ctl.setSteeringMode("touch"), true);
  h.fire("pagehide");
  assert.ok(wires[0].sent.includes('{"t":"sus"}'), "the game is told this is a suspend, not an unpair");
  assert.equal(wires[0].status, "closed");
  assert.equal(h.ctl.state().linked, false);
  assert.equal(h.dom.status.textContent, "Link paused — reconnecting when this page is back…");
  assert.equal(h.dom.connect.disabled, false);
  h.fire("pageshow"); await settle();
  assert.deepEqual(swaps, ["ABC234", "ABC234"], "the same code, no CONNECT tap");
  assert.equal(h.ctl.state().linked, true);
  wires[1].receive(NetTransport.EVENT, hello);
  assert.equal(h.ctl.state().steeringMode, "touch", "the same link keeps its selected steering");
  assert.equal(h.ctl.state().steer, 0, "the steering contact from before suspend is gone");
  h.ctl.cancel();
});

test("returning to tilt after touch steering waits for a fresh sensor reading", async () => {
  let receive, heartbeat;
  const samples = [];
  const h = wakePad({ rtc: () => ({
    status: "open", pump() {}, close() {}, onClose() {}, onMessage(fn) { receive = fn; },
    send(channel, data) {
      if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data));
      return true;
    },
  }) }, { sensor: true, interval(fn) { heartbeat = fn; return 1; } });
  try {
    await h.ctl.connect("ABC234");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    h.fire("deviceorientation", { beta: 0, gamma: 35 });
    assert.equal(h.ctl.setSteeringMode("tilt"), true);
    heartbeat();
    assert.equal(samples.at(-1).roll, 35, "keeping the same mode preserves its current reading");

    assert.equal(h.ctl.setSteeringMode("touch"), true);
    h.fire("deviceorientation", { beta: 0, gamma: 0 });
    heartbeat();
    assert.equal(samples.at(-1).steer, 0, "the touch axis owns steering");
    assert.equal(h.ctl.setSteeringMode("tilt"), true);
    assert.equal(samples.at(-1).roll, null, "the handoff packet cannot revive the previous tilt");
    heartbeat();
    assert.equal(samples.at(-1).roll, null);
    h.fire("deviceorientation", { beta: 0, gamma: -20 });
    heartbeat();
    assert.equal(samples.at(-1).roll, -20, "a fresh tilt reading restores motion steering");
  } finally { h.ctl.cancel(); }
});

test("the phone heartbeat releases tilt on background and redial until a fresh reading", async () => {
  const streams = [];
  let heartbeat;
  const h = wakePad({ rtc: () => {
    let close;
    const samples = [];
    streams.push(samples);
    return { status: "open", pump() {}, onMessage() {}, onClose(fn) { close = fn; },
      send(channel, data) {
        if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data));
        return true;
      },
      close() { this.status = "closed"; close("local"); } };
  } }, { sensor: true, interval(fn) { heartbeat = fn; return 1; } });
  await h.ctl.connect("ABC234");
  h.fire("deviceorientation", { beta: 0, gamma: 35 });
  heartbeat();
  assert.equal(streams[0].at(-1).roll, 35);
  h.fire("touchend", { touches: [] });
  heartbeat();
  assert.equal(streams[0].at(-1).roll, 35, "lifting the last finger preserves motion steering");

  h.doc.hidden = true; h.doc.visibilityState = "hidden"; h.fire("visibilitychange");
  h.fire("deviceorientation", { beta: 0, gamma: 45 });
  heartbeat();
  assert.equal(streams[0].at(-1).roll, null, "a hidden sensor event cannot renew stale steering");
  h.fire("pagehide");
  h.doc.hidden = false; h.doc.visibilityState = "visible"; h.fire("pageshow"); await settle();
  heartbeat();
  assert.equal(streams[1][0].roll, null, "the new link starts without a steering owner");
  h.fire("deviceorientation", { beta: 0, gamma: -20 });
  heartbeat();
  assert.equal(streams[1].at(-1).roll, -20, "the next visible sensor event restores steering");
  h.ctl.cancel();
});

for (const stage of ["hidden", "backoff", "negotiating"]) {
  test(`pagehide preserves the established phone pairing during reconnect: ${stage}`, async () => {
    const codes = [];
    let resolveOld;
    const h = wakePad({ swap: async ({ code }) => {
      codes.push(code);
      if (codes.length === 2 && stage === "backoff") return { ok: false, error: "expired" };
      if (codes.length === 2 && stage === "negotiating") return new Promise(r => { resolveOld = r; });
      return { ok: true };
    } });
    await h.ctl.connect("ABC234");
    if (stage === "hidden") h.doc.visibilityState = "hidden";
    h.transports[0].close("disconnected"); await settle();
    const beforeHide = stage === "hidden" ? 1 : 2;
    assert.equal(codes.length, beforeHide);
    h.doc.visibilityState = "hidden"; h.fire("pagehide");
    h.doc.visibilityState = "visible"; h.fire("pageshow"); h.fire("visibilitychange"); await settle();
    if (resolveOld) { resolveOld({ ok: false, error: "expired" }); await settle(); }
    assert.deepEqual(codes, Array(beforeHide + 1).fill("ABC234"));
    assert.equal(h.ctl.state().linked, true);
    assert.equal(h.timeouts.some(t => !t.cleared && t.ms === 5000), false);
    h.ctl.cancel();
  });
}

test("explicit cancel while waiting to reconnect keeps the controller unpaired on return", async () => {
  let swaps = 0;
  const h = wakePad({ swap: async () => { swaps++; return { ok: true }; } });
  await h.ctl.connect("ABC234");
  h.doc.visibilityState = "hidden";
  h.transports[0].close("disconnected"); await settle();
  h.ctl.cancel(); h.fire("pagehide");
  h.doc.visibilityState = "visible"; h.fire("pageshow"); await settle();
  assert.equal(swaps, 1);
  assert.equal(h.ctl.state().linked, false);
});

test("page exit after publishing the first answer but before RTC opens cancels pairing", async () => {
  const wires = [], codes = [];
  const h = wakePad({
    rtc: () => {
      const wire = { status: "connecting", send: () => false, pump() {}, onMessage() {}, onOpen() {}, onClose() {},
        close() { wire.status = "closed"; } };
      wires.push(wire); return wire;
    },
    acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    swap: async o => { codes.push(o.code); return { ok: !!await o.reply("OFFER") }; },
  });
  assert.equal((await h.ctl.connect("ABC234")).ok, true);
  h.fire("pagehide"); h.fire("pageshow"); await settle();
  assert.deepEqual(codes, ["ABC234"]);
  assert.equal(wires[0].status, "closed");
  assert.equal(h.dom.connect.disabled, false);
});

test("#5739 row 5: an answer whose link never opens ends at the connect deadline, says so and frees CONNECT", async () => {
  const wires = [];
  const h = wakePad({
    rtc: () => {
      const t = { status: "connecting", send: () => false, pump() {}, onMessage() {}, onOpen() {}, onClose() {},
        close() { t.status = "closed"; } };
      wires.push(t); return t;
    },
    acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    swap: async (o) => { const code = await o.reply("OFFER"); return { ok: !!code }; },
  });
  const r = await h.ctl.connect("ABC234");
  assert.equal(r.ok, true, "the swap resolved: an answer was published");
  assert.equal(h.dom.connect.disabled, true, "waiting on the transport");
  const deadline = h.timeouts.filter((t) => !t.cleared && t.ms === 15000);
  assert.equal(deadline.length, 1, "one 15 s connect deadline armed");
  deadline[0].fn(); await settle();
  assert.equal(h.dom.connect.disabled, false, "CONNECT works again");
  // #7509 D1 A: the game offers this same code again at its own 20 s deadline, so the copy names
  // the cause (PhonePadCodec.pairFailReason; no ICE stats here) instead of sending the player to MAKE NEW CODE.
  assert.equal(h.dom.status.textContent, "Found the game but the link did not open — wait a few seconds, then tap CONNECT to try the same code again.");
  assert.equal(wires[0].status, "closed", "the dead transport is closed");
  assert.equal(h.ctl.state().linked, false);

  // A link that opens in time clears its deadline: nothing fires later.
  const ok = wakePad({ acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    swap: async (o) => { const code = await o.reply("OFFER"); return { ok: !!code }; } });
  await ok.ctl.connect("ABC234");
  assert.equal(ok.ctl.state().linked, true);
  assert.equal(ok.timeouts.filter((t) => !t.cleared && t.ms === 15000).length, 0, "an opened link has no live deadline");
  ok.ctl.cancel();
});

test("#5739 row 6: a hash-only #pad= navigation into an open controller tab is read", async () => {
  const location = { href: "https://apex.test/controller#pad=AAAA2345" };
  const swaps = [];
  let hang;
  const h = wakePad({ swap: (o) => { swaps.push(o.code); return swaps.length === 1 ? new Promise((r) => { hang = r; }) : Promise.resolve({ ok: true }); } },
    { location, codeIn: true });
  assert.equal(h.dom.codeIn.value, "AAAA2345");
  const first = h.ctl.connect(h.dom.codeIn.value); await settle();
  assert.deepEqual(swaps, ["AAAA2345"], "dialing the OLD code");
  location.href = "https://apex.test/controller#pad=BBBB2345";
  h.fire("hashchange");
  assert.equal(h.dom.codeIn.value, "BBBB2345", "the code box follows the new link");
  assert.equal(h.dom.status.textContent, "Tap CONNECT to pair with the game.");
  assert.equal(h.dom.connect.disabled, false, "the old dial was stopped");
  hang({ ok: true });
  assert.equal((await first).error, "cancelled");
  await h.ctl.connect(h.dom.codeIn.value);
  assert.deepEqual(swaps, ["AAAA2345", "BBBB2345"]);
  assert.equal(h.ctl.state().linked, true);
  h.fire("hashchange");
  assert.equal(h.dom.codeIn.value, "BBBB2345", "the same link again changes nothing");
  h.ctl.cancel();
});

/* PAIRED FROM SETTINGS (Bryce, 2026-11-20): "it connects and on my phone it shows the wheel
 * display but buttons don't work until on desktop I leave settings go to title and have to
 * click a pop up to allow connection. Once I allow then my phone switched to menu navigation
 * mode." Three defects, one test each: the ALLOW card was a <body> child under the modal
 * Settings <dialog> (top layer), so it was hidden and inert until Settings closed; the phone
 * showed its default wheel before the game had admitted it (no dash yet); and the desktop
 * had no title door to the pairing at all. */
test("ALLOW card opens in the TOP LAYER, over an open modal Settings, and Escape does not answer it", async () => {
  const topLayer = [];
  const mk = (tag) => {
    const n = { tagName: tag.toUpperCase(), style: {}, attrs: {}, kids: [], listeners: {}, parentNode: null, textContent: "", id: "", open: false,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(c) { c.parentNode = this; this.kids.push(c); return c; },
      removeChild(c) { this.kids = this.kids.filter((k) => k !== c); c.parentNode = null; },
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      fire(t, e) { for (const f of this.listeners[t] || []) f(e); },
      click(e) { this.fire("click", e); } };
    if (n.tagName === "DIALOG") {
      n.showModal = function () { if (!this.parentNode) throw new Error("not connected"); this.open = true; topLayer.push(this); };
      n.close = function () { this.open = false; topLayer.splice(topLayer.indexOf(this), 1); };
    }
    return n;
  };
  const doc = { body: mk("body"), createElement: mk };
  const settings = mk("dialog"); settings.id = "pmsettings"; doc.body.appendChild(settings); settings.showModal();
  const ask = PhonePad.askOnScreen(doc, "A phone joined with this game's room code. Let it steer this game?");
  const box = doc.body.kids.at(-1);
  assert.equal(box.tagName, "DIALOG", "the card is a dialog of its own");
  assert.equal(topLayer.at(-1), box, "shown modal AFTER Settings: it is on top of it, not under it");
  let prevented = 0; box.fire("cancel", { preventDefault() { prevented++; } });
  assert.equal(prevented, 1, "Escape is not an answer");
  // modal.js shows a dialog from a MutationObserver: the pause menu that asking() opened lands AFTER the card.
  const pause = mk("dialog"); pause.id = "pausemenu"; doc.body.appendChild(pause); pause.showModal();
  assert.equal(topLayer.at(-1), pause, "(the late pause menu is over the card for a moment)");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(topLayer.at(-1), box, "a tick later the card is raised back over it");
  const allow = box.kids[0].kids[2].kids[0];
  let settled = null; ask.result.then((v) => { settled = v; });
  allow.click({ isTrusted: true }); await settle();
  assert.equal(settled, true);
  assert.equal(box.open, false); assert.deepEqual(topLayer, [settings, pause], "ALLOW takes the card out of the top layer; the screens under it stay");
});

test("the phone's surface follows the game's screen from the first frame it is admitted: no dead wheel, menu pad in menus, wheel in a race", async () => {
  const desk = bootInput();
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(21) });
  padEnd.pump(0); hostEnd.pump(0);
  const clock = desk.clock;
  const screen = { state: "menu", paused: false, layer: undefined };
  desk.sb.document.body.classList.contains = (name) => name === "photo-mode" && screen.layer === "photo-studio";
  desk.sb.UiLayers = { inRace: () => screen.state === "race", navOpen: () => !!screen.layer, top: () => ({ id: screen.layer }) };
  const dashOf = () => ({ gear: 0, kmh: 0, rpm: 0, lap: 0, laps: 0, pos: 0, cars: 0, ers: 0, flags: screen.paused ? PhonePad.DASH.paused : 0,
    caution: 0, lastLapMs: 0, state: screen.state, team: "", surface: screen.paused && !screen.layer ? "menu" : desk.Input.remoteControlContext() });
  let allow;
  const link = PhonePad.link(hostEnd, { input: desk.Input, pump: false, now: () => clock.t, hud: dashOf, doc: null,
    admit: () => new Promise((r) => { allow = r; }) });
  const cameraPad = { move: fakeEl(), look: fakeEl(), up: fakeEl(), down: fakeEl(), back: fakeEl(), panel: fakeEl(), return: fakeEl() };
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), buttons: {}, hud: lcd(), cameraPad };
  const ctl = PhonePad.pad(dom, { now: () => clock.t, timers: fakeTimers(), deps: {
    rtc: () => padEnd, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
    swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
    acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
  } });
  try {
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    const frame = () => { clock.t += STEP; ctl.pump(); link.pump(); padEnd.pump(clock.t); hostEnd.pump(clock.t); };
    for (let i = 0; i < 6; i++) frame();
    assert.ok(dom.body.classes.has("awaiting"), "open but not admitted: the page waits");
    assert.ok(!dom.body.classes.has("linked"), "and shows no wheel or pad the game would ignore");
    assert.equal(dom.status.textContent, "Waiting for the game. If it asks, tap ALLOW on its screen.", "it says what to do on the game's screen");
    allow(true); await settle();
    frame(); frame();
    assert.ok(dom.body.classes.has("linked") && !dom.body.classes.has("awaiting"), "admitted: the controls appear");
    assert.ok(dom.hud.body.classes.has("menu"), "the game is on a menu: the first surface is the MENU PAD, not the wheel");
    screen.state = "race";
    for (let i = 0; i < 8; i++) frame();
    assert.ok(!dom.hud.body.classes.has("menu"), "a race starts: the wheel");
    const drivingHud = ctl.state().hud;
    screen.layer = "rotate-device";
    for (let i = 0; i < 8; i++) frame();
    assert.ok(dom.hud.body.classes.has("menu"), "host overlays can own input without pausing the race");
    screen.layer = "photo-studio";
    for (let i = 0; i < 8; i++) frame();
    assert.ok(dom.hud.body.classes.has("camera-pad"), "the host's free camera selects the camera controls");
    cameraPad.move.dispatch("pointerdown", { clientX: 100, clientY: 200 });
    cameraPad.look.dispatch("keydown", { key: "ArrowUp" });
    cameraPad.up.dispatch("keydown", { key: " " });
    for (let i = 0; i < 3; i++) frame();
    assert.deepEqual(desk.Input.remoteCamera(), { moveX: 1, moveY: 0, lookX: 0, lookY: -1, lift: 1 });
    assert.ok(ctl.state().hud.hudSeq > drivingHud.hudSeq, "the negotiated host numbers its HUD packets");
    for (const sequence of [drivingHud.hudSeq, undefined]) {
      const lateDash = PhonePadCodec.encodeHud(drivingHud, true, true, sequence);
      padEnd._emit("message", NetTransport.STATE, lateDash);
      assert.ok(dom.hud.body.classes.has("camera-pad"), "an older or pre-negotiation dash cannot switch away from the camera");
    }
    for (let i = 0; i < 3; i++) frame();
    assert.equal(desk.Input.remoteCamera().moveX, 1, "stale dash delivery cannot release held camera controls");
    assert.equal(desk.Input.throttle(), false, "camera motion cannot drive");
    screen.layer = "rotate-device";
    assert.equal(desk.Input.remoteCamera(), null, "a host layer change invalidates held camera movement immediately");
    for (let i = 0; i < 8; i++) frame();
    screen.layer = "photo-studio";
    for (let i = 0; i < 8; i++) frame();
    assert.deepEqual(desk.Input.remoteCamera(), { moveX: 0, moveY: 0, lookX: 0, lookY: 0, lift: 0 }, "camera contacts do not survive a mode round trip");
    screen.layer = undefined;
    screen.paused = true;
    for (let i = 0; i < 8; i++) frame();
    assert.ok(dom.hud.body.classes.has("menu"), "paused: the menu pad drives the pause menu");
    screen.paused = false; screen.state = "results";
    for (let i = 0; i < 8; i++) frame();
    assert.ok(dom.hud.body.classes.has("menu"), "the race ends: back to the menu pad");
  } finally { ctl.cancel(); link.close(); }
});

test("PlatformSession: the desktop's title door PHONE CONTROLLER opens Settings › CONTROLS and starts the pairing once", async () => {
  const elements = new Map(), hosts = [], pages = [];
  let enter = null;
  const G = { els: {}, store: {}, camMode: 1, announce() {}, setCamMode(i) { this.camMode = i; },
    $(id) { if (!elements.has(id)) elements.set(id, fakeEl()); return elements.get(id); } };
  const context = vm.createContext({ G, I18n: i18nStub(), document: { createElement: () => fakeEl() }, PhysicsConsts: {}, CamModes: { CAM_MODES: [{ id: "helmet" }] },
    openSettingsPage: (p) => pages.push(p), setTimeout, SettingsNav: { onEnter: (fn) => { enter = fn; } },
    PhonePad: { padUrl: () => "https://apex.test/controller.html", host(options) { const h = { cancelled: 0, options, cancel() { h.cancelled++; } }; hosts.push(h); return h; } },
  });
  loadPairingUI(context);
  vm.runInContext(read("js/ui/platform-session.js"), context, { filename: absSrc("js/ui/platform-session.js") });
  vm.runInContext("PlatformSession.create(G, { ensureNet: () => Promise.resolve(true), openSettingsPage }).wirePhone();", context);
  const door = G.$("mb-steerphone");
  assert.equal(typeof door.onclick, "function", "the title door is wired");
  let scrolls = 0;
  const task = () => new Promise((r) => setTimeout(r));
  G.$("pm-phonepad").scrollIntoView = () => { scrolls++; };
  door.onclick(); await settle();
  enter("home"); await task();
  assert.equal(scrolls, 0, "no scroll while the CONTROLS page is still loading");
  enter("controls"); await task();
  assert.equal(scrolls, 1, "it scrolls the pairing button into view once the page has entered");
  enter("controls"); await task();
  assert.equal(scrolls, 1, "a later visit to CONTROLS keeps its own scroll");
  assert.deepEqual(pages, ["controls"], "it opens the CONTROLS page");
  assert.equal(hosts.length, 1, "and starts the pairing: the code and QR are up");
  assert.equal(G.$("pm-phonepad").textContent, "STOP PAIRING");
  door.onclick(); await settle();
  assert.equal(hosts.length, 1, "a second click shows the running pairing, it does not restart it");
  assert.equal(hosts[0].cancelled, 0);
});

test("host(): decision B — the first phone on a code this screen just minted steers with no ALLOW; an old code still asks", async () => {
  const clock = { t: 1_000_000 };
  const c = handConfirm();
  const h = hostHarness({ confirm: c.confirm, now: () => clock.t });
  await settle(); await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(c.asks.length, 0, "no ALLOW card for the pairing the player just started");
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(h.ui.linkedN, 1);
  h.clock.t = 100;
  h.padEnd.send(NetTransport.STATE, PhonePadCodec.encodeSample({ seq: 0, thr: 1, brk: 0, roll: 0, held: 0 }));
  h.hostEnd.pump(50);
  assert.ok(h.Input.remoteActive() && h.Input.throttle(), "its inputs are accepted at once");
  await h.room.onJoiner(null, "SECOND-ANSWER"); await settle();
  assert.equal(c.asks.length, 0, "a second answer to the same code is ignored outright (one phone per room), never admitted");
  assert.equal(h.ctl.state().phase, "linked"); assert.equal(h.ui.linkedN, 1, "the first phone keeps the link");
  h.ctl.cancel();

  const clock2 = { t: 1_000_000 };
  const o = handConfirm();
  const old = hostHarness({ confirm: o.confirm, now: () => clock2.t });
  await settle();
  clock2.t += 5 * 60000 + 1;   // the code was shown more than five minutes ago
  await old.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(old.ctl.state().phase, "confirming", "a code past the fresh window is asked");
  assert.equal(o.asks.length, 1);
  old.ctl.cancel();
});

test("paired absolute brake uses its full physical length and releases immediately", () => {
  const dom = { gas: fakeEl(), brake: fakeEl() };
  let boundsReads = 0;
  dom.brake.getBoundingClientRect = () => {
    boundsReads++; return { left: 80, top: 20, right: 180, bottom: 220, width: 100, height: 200 };
  };
  let ctl;
  try {
    PedalTravel.setButtonProfile("brake", { sliderEdge: "bottom", press: "instant", buildMs: 500, slideCurve: "quick" });
    ctl = PhonePad.pad(dom);
    const sample = (type, y) => dom.brake.dispatch(type, { pointerId: 9, clientX: 110, clientY: y });
    sample("pointerdown", 70);
    assert.equal(ctl.state().brk, 0.25);
    for (const [y, level] of [[120, 0.5], [170, 0.75], [220, 1], [0, 0], [120, 0.5]]) {
      sample("pointermove", y);
      assert.equal(ctl.state().brk, level);
    }
    assert.equal(boundsReads, 1);
    sample("pointerup", 120);
    assert.equal(ctl.state().brk, 0);
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("brake"); }
});

test("phone pedal output and fill meter follow the configured absolute curve", () => {
  const dom = { gas: fakeEl(), brake: fakeEl() };
  dom.brake.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  let ctl;
  try {
    PedalTravel.setButtonProfile("brake", { sliderEdge: "left", sliderStart: 83, sliderEnd: 19, sliderCurve: "fine",
      indicator: "bar", fillDirection: "right", idleColor: "blue", pressedColor: "purple", brightness: 70 });
    ctl = PhonePad.pad(dom);
    const sample = (type, clientX) => dom.brake.dispatch(type, { pointerId: 8, clientX, clientY: 50 });
    assert.equal(dom.brake.attrs["data-touch-fill-direction"], "right");
    assert.equal(dom.brake.style["--touch-custom-idle"], "var(--zone)");
    assert.equal(dom.brake.style["--touch-custom-pressed"], "var(--sec-best)");
    assert.equal(dom.brake.style["--touch-brightness"], "70%");
    for (const [type, x, value] of [["pointerdown", 100, 0.83], ["pointermove", 50, 0.67], ["pointermove", 0, 0.19], ["pointerup", 0, 0]]) {
      sample(type, x);
      assert.equal(ctl.state().brk, value);
      assert.equal(Number(dom.brake.style["--travel"]), value);
    }
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("brake"); }
});

test("phone pressure feedback matches the encoded sample at a half-percent midpoint", () => {
  const dom = { brake: fakeEl() };
  dom.brake.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  let ctl;
  try {
    PedalTravel.setButtonProfile("brake", { sliderEdge: "right", sliderStart: 1, sliderEnd: 34, indicator: "percent" });
    ctl = PhonePad.pad(dom);
    dom.brake.dispatch("pointerdown", { pointerId: 8, clientX: 0, clientY: 50 });
    dom.brake.dispatch("pointermove", { pointerId: 8, clientX: 50, clientY: 50 });
    const brk = ctl.state().brk;
    assert.equal(brk, 0.175, "display rounding does not alter the local response");
    const sent = PhonePadCodec.decodeSample(PhonePadCodec.encodeSample({ seq: 1, brk, thr: 0, held: 0 }));
    assert.equal(sent.brk, 0.18);
    assert.equal(Number(dom.brake.style["--travel"]), sent.brk);
  } finally { ctl?.cancel(); PedalTravel.resetButtonProfile("brake"); }
});

test("the phone uses the configured slide endpoint and independent absolute crossover", () => {
  const oldDoc = globalThis.document, events = {}, dom = { gas: fakeEl(), brake: fakeEl() };
  dom.gas.getBoundingClientRect = () => ({ left: 100, right: 200, top: 0, bottom: 200, width: 100, height: 200 });
  dom.brake.getBoundingClientRect = () => ({ left: 0, right: 100, top: 0, bottom: 200, width: 100, height: 200 });
  globalThis.document = { addEventListener(type, fn) { (events[type] ||= []).push(fn); }, elementFromPoint: x => x < 100 ? dom.brake : dom.gas };
  let ctl;
  try {
    PedalTravel.setButtonProfile("gas", { start: 40, end: 20, direction: "down" });
    PedalTravel.setButtonProfile("brake", { sliderEdge: "bottom", slide: "ease", sliderEntry: "stay" });
    ctl = PhonePad.pad(dom);
    const gas = (type, x, y) => dom.gas.dispatch(type, { clientX: x, clientY: y });
    gas("pointerdown", 120, 50);
    assert.equal(ctl.state().thr, 0.4);
    gas("pointermove", 120, 140);
    assert.equal(ctl.state().thr, 0.2);
    gas("pointermove", 80, 100);
    assert.equal(ctl.state().brk, 0);
    gas("pointerup", 80, 100);
    PedalTravel.setButtonProfile("brake", { sliderEntry: "enter" });
    gas("pointerdown", 120, 50);
    gas("pointermove", 80, 100);
    assert.equal(ctl.state().thr, 0);
    assert.equal(ctl.state().brk, 0.5);
    for (const fn of events.pointerup) fn({ pointerId: 1 });
    assert.equal(ctl.state().brk, 0);
  } finally {
    ctl?.cancel(); PedalTravel.resetButtonProfile("gas"); PedalTravel.resetButtonProfile("brake");
    if (oldDoc === undefined) delete globalThis.document; else globalThis.document = oldDoc;
  }
});

test("opening Wheel Layout or Move & Size retires a captured Gas touch without dropping the link", async () => {
  const dom = makeDom(), previousDocument = globalThis.document, previousWindow = globalThis.window;
  const [transport, host] = NetTransport.loopback({ latencyMs: 0 });
  transport.pump(0); host.pump(0);
  const samples = [];
  host.onMessage((channel, data) => { if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data)); });
  const window = { addEventListener(type, fn) { if (type === "DOMContentLoaded") fn(); } };
  const document = dom.document, gas = dom.byId("gas"), sheet = dom.byId("layout-sheet");
  const byId = document.getElementById;
  document.getElementById = id => {
    const el = byId(id);
    el.getClientRects = () => el.hidden ? [] : [{}];
    return el;
  };
  sheet.hidden = true;
  sheet.showModal = () => { sheet.open = true; };
  sheet.close = () => { sheet.open = false; };
  sheet.append(dom.byId("lay-arrange"), dom.byId("lay-done"));
  let captured;
  gas.setPointerCapture = pointerId => { captured = pointerId; };
  const send = (el, type, pointerId, clientY = 0) => dom.dispatch(el, {
    type, pointerId, pointerType: "touch", button: 0, clientX: 0, clientY, bubbles: true,
  });
  const tap = id => {
    const el = dom.byId(id);
    el.focus();
    send(el, "pointerdown", 2);
    send(el, "pointerup", 2);
    send(el, "click", 2);
  };
  try {
    globalThis.document = document; globalThis.window = window;
    const scripts = [...read("controller.html").matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const pad = (elements, opts) => PhonePad.pad(elements, { ...opts, now: () => 0, deps: {
      rtc: () => transport, prefetchIce: async () => null, normalise: c => c,
      valid: () => true, privateRelay: () => false, swap: async () => ({ ok: true }),
    } });
    vm.runInNewContext(scripts.at(-1)[1], { window, document, location: { search: "" }, NetTransport,
      PhonePad: { ...PhonePad, pad }, PhonePadPage }, { filename: absSrc("controller.html") });
    const ctl = window.__apexPad, layout = window.__apexPadLayout;
    assert.equal((await ctl.connect("ABC234")).ok, true);
    host.send(NetTransport.EVENT, PhonePadCodec.encodeHello("host", false, true));
    ctl.pump();
    assert.equal(ctl.setSteeringMode("touch"), true);

    for (const arranging of [false, true]) {
      send(gas, "pointerdown", 1);
      assert.equal(captured, 1);
      host.pump(0);
      assert.equal(samples.at(-1).thr, 1);
      if (arranging) layout.arrange(true);
      else tap("b-layout");
      assert.equal(dom.body.classList.contains("arranging"), arranging);
      assert.equal(sheet.open === true, !arranging);
      host.pump(0);
      assert.equal(ctl.state().thr, 0);
      assert.equal(samples.at(-1).thr, 0, "release reaches the host immediately");
      send(gas, "pointermove", 1, 40);
      assert.equal(ctl.state().thr, 0);
      if (arranging) tap("arr-done");
      else tap("lay-done");
      assert.equal(dom.body.classList.contains("arranging"), false);
      assert.equal(sheet.open === true, false);
      send(gas, "pointermove", 1, 20);
      assert.equal(ctl.state().thr, 0, "closing the editor cannot revive the retired contact");
      send(gas, "pointerup", 1);
      assert.equal(ctl.state().linked, true);
      assert.equal(ctl.state().steeringMode, "touch");
    }
    send(gas, "pointerdown", 3);
    host.pump(0);
    assert.equal(samples.at(-1).thr, 1, "a fresh touch works after closing the editor");
  } finally {
    window.__apexPad?.cancel();
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
});

test("Appearance controller demos keep editor gestures free of motion permission requests", () => {
  const scripts = [...read("controller.html").matchAll(/<script>([\s\S]*?)<\/script>/g)];
  for (const [search, expected] of [["?arrange=wheel&demo=wheel", 0], ["?arrange=menupad&demo=menu", 0],
    ["?demo=menu", 0], ["?demo=wheel", 1]]) {
    const dom = makeDom();
    let start, prompts = 0;
    const window = { addEventListener(type, fn) { if (type === "DOMContentLoaded") start = fn; } };
    const ctl = { armSensor() { prompts++; return Promise.resolve(true); } };
    vm.runInNewContext(scripts.at(-1)[1], {window, document:dom.document, location:{search}, URLSearchParams,
      performance:{now:() => 0}, requestAnimationFrame(){}, NetTransport:{}, PhonePad:{pad:() => ctl}, PhonePadPage:{layout(){}}},
      { filename: absSrc("controller.html") });
    start();
    for (const target of [dom.byId("b-layout"), dom.byId("arrange-bar"), dom.byId("layout-sheet")]) {
      dom.dispatch(target, {type:"pointerdown", bubbles:true});
    }
    dom.body.classList.add("arranging");
    dom.dispatch(dom.byId("gas"), {type:"pointerdown", bubbles:true});
    assert.equal(prompts, 0, search + " editing");
    dom.body.classList.remove("arranging");
    dom.dispatch(dom.byId("gas"), {type:"pointerdown", bubbles:true});
    assert.equal(prompts, expected, search + " driving");
  }
});

test("Appearance waits for the landscape wheel or menu pad before opening its editor once", () => {
  for (const id of ["wheel", "menupad"]) {
    const dom = makeDom(), events = dom.makeElement("div");
    const wheel = dom.byId("ctl"), menu = dom.byId("menupad"), launch = dom.byId("lay-arrange");
    // Both surfaces have boxes even when the portrait rotation card covers them.
    wheel.getClientRects = menu.getClientRects = () => [{}];
    dom.body.classList.add("linked");
    if (id === "menupad") dom.body.classList.add("menu");
    const originalQuery = dom.document.querySelector;
    dom.document.getElementById = key => originalQuery("#" + key);
    const frames = [], mediaEvents = dom.makeElement("div");
    let portrait = true, opened = 0;
    launch.onclick = () => { opened++; };
    const matchMedia = query => ({
      get matches() { return query.includes("portrait") ? portrait : !portrait; },
      addEventListener:mediaEvents.addEventListener, removeEventListener:mediaEvents.removeEventListener
    });
    const win = { ScreenArranger:{open(target) { assert.equal(target, "menupad"); opened++; return true; }},
      matchMedia, addEventListener:events.addEventListener, removeEventListener:events.removeEventListener,
      get innerWidth() { return portrait ? 390 : 844; }, get innerHeight() { return portrait ? 844 : 390; } };
    const flush = () => { while (frames.length) frames.shift()(); };
    vm.runInNewContext(read("js/ui/screen-regions.js"), { window:win, document:dom.document, matchMedia,
      URLSearchParams, location:{search:"?arrange=" + id}, queueMicrotask:fn => fn(), requestAnimationFrame:fn => frames.push(fn),
      MutationObserver:class { observe(){} disconnect(){} }
    }, { filename:absSrc("js/ui/screen-regions.js") });
    flush();
    assert.equal(opened, 0, "portrait " + id);
    portrait = false;
    dom.dispatch(mediaEvents, {type:"change"}); dom.dispatch(events, {type:"resize"});
    flush();
    assert.equal(opened, 1, "landscape " + id);
    dom.dispatch(mediaEvents, {type:"change"}); dom.dispatch(events, {type:"resize"});
    flush();
    assert.equal(opened, 1);
  }
});

test("companion previews return to the opening game or use the Appearance link when closing is unavailable", () => {
  const rel = "js/ui/companion-return.js";
  const script = new vm.Script(read(rel), { filename: absSrc(rel) });
  for (const [search, canClose] of [["?arrange=pair", true], ["?arrange=broadcast", false], ["?demo=wheel", false]]) {
    const link = Object.assign(new EventTarget(), { hidden: true, href: "https://game.test/?settings=appearance" });
    const assigned = [];
    const window = { closed: false, close() { this.closed = canClose; } };
    const location = { search, assign: url => assigned.push(url) };
    script.runInNewContext({ document: { getElementById: () => link }, location, window, URLSearchParams, setTimeout: fn => fn() });
    const preview = new URLSearchParams(search).has("arrange");
    assert.equal(link.hidden, !preview);
    link.dispatchEvent(new Event("click", { cancelable:true }));
    assert.equal(window.closed, preview && canClose);
    assert.deepEqual(assigned, preview && !canClose ? [link.href] : []);
  }
});

test("last-finger cleanup preserves mouse, pen and keyboard controls on the paired phone", () => {
  const previous = globalThis.document, listeners = new Map();
  globalThis.document = { hidden: false, addEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  } };
  const fire = (type, event) => { for (const fn of listeners.get(type) || []) fn(event); };
  const timers = fakeTimers();
  const dom = { gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(), stick: fakeEl(), buttons: { navDown: fakeEl() } };
  const ctl = PhonePad.pad(dom, { timers });
  try {
    dom.gas.dispatch("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientY: 200 });
    dom.gas.dispatch("keydown", { key: " " });
    dom.brake.dispatch("pointerdown", { pointerId: 2, pointerType: "pen", clientY: 200 });
    dom.lookBack.dispatch("pointerdown", { pointerId: 3 });
    dom.buttons.navDown.dispatch("pointerdown", { pointerId: 4, pointerType: "mouse", button: 0 });
    dom.stick.dispatch("pointerdown", { pointerId: 5, clientX: 95, clientY: 200 });
    assert.equal(timers.pending(), 2);
    assert.notEqual(ctl.state().held, 0);
    fire("touchend", { touches: [] });
    assert.equal(ctl.state().thr, 1);
    assert.equal(ctl.state().brk, 1);
    assert.equal(ctl.state().held, 0, "the lost touch LOOK BACK contact releases");
    assert.equal(timers.pending(), 1, "only the mouse-held arrow keeps repeating");
    assert.equal(dom.stick.classes.has("on"), false);
    assert.equal(dom.buttons.navDown.classes.has("on"), true);
    fire("pointerup", { pointerId: 1 });
    assert.equal(ctl.state().thr, 1, "keyboard hold survives mouse release");
    dom.gas.dispatch("keyup", { key: " " });
    assert.equal(ctl.state().thr, 0);
    // A mouse can reuse an id whose previous touch never sent pointerup.
    dom.gas.dispatch("pointerdown", { pointerId: 6, clientY: 200 });
    dom.gas.dispatch("pointerdown", { pointerId: 6, pointerType: "mouse", button: 0, clientY: 200 });
    fire("touchcancel", { touches: [] });
    assert.equal(ctl.state().thr, 1);
    globalThis.document.hidden = true;
    fire("visibilitychange", {});
    assert.equal(ctl.state().thr, 0);
    assert.equal(ctl.state().brk, 0);
    assert.equal(timers.pending(), 0, "backgrounding still clears every input source");
  } finally {
    ctl.cancel();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test("a non-finite orientation angle is no reading: the last finite roll is kept (#6620 row 8)", async () => {
  let receive, heartbeat;
  const samples = [];
  const h = wakePad({ rtc: () => ({
    status: "open", pump() {}, close() {}, onClose() {}, onMessage(fn) { receive = fn; },
    send(channel, data) {
      if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data));
      return true;
    },
  }) }, { sensor: true, interval(fn) { heartbeat = fn; return 1; } });
  try {
    await h.ctl.connect("ABC234");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    assert.equal(h.ctl.setSteeringMode("tilt"), true);
    h.fire("deviceorientation", { beta: 0, gamma: 20 });
    heartbeat();
    assert.equal(samples.at(-1).roll, 20, "a finite reading steers as before");
    h.fire("deviceorientation", { beta: Infinity, gamma: 20 });
    h.fire("deviceorientation", { beta: 0, gamma: -Infinity });
    heartbeat();
    assert.equal(samples.at(-1).roll, 20, "an infinite angle (rollDeg reads NaN) leaves the last finite roll in place");
  } finally { h.ctl.cancel(); }
});

test("#6459 row 7: a latch whose edge was not sent stays unpainted", () => {
  const sent = [];
  const refused = PhonePadPage.pressLatch("boost", (k) => { sent.push(k); return false; });
  refused.down(false);
  assert.deepEqual(sent, ["boost"]);
  assert.equal(refused.active(), false, "send() === false: nothing went out, nothing paints ON");
  const ok = PhonePadPage.pressLatch("boost", () => true);
  ok.down(false);
  assert.equal(ok.active(), true, "a sent edge still paints ON");
  // The page's own send wrapper: no session, or session.event() false, is a refusal.
  const src = read("js/input/phone-pad-page.js");
  assert.ok(src.includes("session.event(key) !== false"), "the page reports PadSession.event's false");
});

test("#6459 row 6: a surface flip releases the controls but keeps the tilt reading", async () => {
  let receive, heartbeat;
  const samples = [];
  const h = wakePad({ rtc: () => ({
    status: "open", pump() {}, close() {}, onClose() {}, onMessage(fn) { receive = fn; },
    send(channel, data) {
      if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data));
      return true;
    },
  }) }, { sensor: true, interval(fn) { heartbeat = fn; return 1; } });
  try {
    await h.ctl.connect("ABC234");
    const hud = (surface) => PhonePadCodec.encodeHud({ gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 5, pos: 1, cars: 2, ers: 0.5,
      flags: 0, caution: 0, lastLapMs: 0, state: "race", surface, team: "" }, false, true);
    receive(NetTransport.STATE, hud("drive"));
    h.fire("deviceorientation", { beta: 0, gamma: 25 });
    heartbeat();
    assert.equal(samples.at(-1).roll, 25, "live tilt before the flip");
    receive(NetTransport.STATE, hud("menu"));
    heartbeat();
    assert.equal(samples.at(-1).roll, 25, "drive -> menu keeps the roll in the next sample");
    receive(NetTransport.STATE, hud("drive"));
    heartbeat();
    assert.equal(samples.at(-1).roll, 25, "menu -> drive keeps it too");
  } finally { h.ctl.cancel(); }
});

test("#9196 I6: identical dash packets write each latch button's aria-pressed once, not per packet", async () => {
  let receive;
  const writes = new Map();
  const counted = () => {
    const el = fakeEl(), set = el.setAttribute.bind(el);
    el.setAttribute = (k, v) => { if (k === "aria-pressed") writes.set(el, (writes.get(el) || 0) + 1); set(k, v); };
    return el;
  };
  const buttons = { boost: counted(), overtake: [counted(), counted()] };
  const h = wakePad({ rtc: () => ({ status: "open", pump() {}, close() {}, onClose() {}, onMessage(fn) { receive = fn; }, send: () => true }) },
    { dom: { buttons } });
  try {
    await h.ctl.connect("ABC234");
    const hud = (flags) => PhonePadCodec.encodeHud({ gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 5, pos: 1, cars: 2, ers: 0.5,
      flags, caution: 0, lastLapMs: 0, state: "race", surface: "drive", team: "" }, false, true);
    const els = [buttons.boost, ...buttons.overtake];
    for (let i = 0; i < 10; i++) receive(NetTransport.STATE, hud(0));
    for (const el of els) assert.equal(writes.get(el), 1, "10 identical packets: one aria-pressed write per button");
    assert.ok(els.every(el => el.attrs["aria-pressed"] === "false"));
    for (let i = 0; i < 10; i++) receive(NetTransport.STATE, hud(PhonePad.DASH.otOn));
    assert.equal(writes.get(buttons.overtake[0]), 2, "the host turning OT on is one more write");
    assert.equal(writes.get(buttons.overtake[1]), 2);
    assert.ok(buttons.overtake.every(el => el.attrs["aria-pressed"] === "true"));
    assert.equal(writes.get(buttons.boost), 1, "an unchanged latch is not rewritten");
  } finally { h.ctl.cancel(); }
});

test("#6459 row 9: a re-dial that times out backs off at 5 s then 15 s then 30 s, then gives up", async () => {
  let n = 0;
  const wires = [];
  const h = wakePad({
    rtc: () => {
      const dead = ++n > 1;   // the first link opens; every re-dial's answer never does
      const t = { status: dead ? "connecting" : "open", send: () => true, pump() {}, onMessage() {}, onOpen() {}, onClose(f) { t.cb = f; },
        close(why) { t.status = "closed"; if (t.cb) t.cb(why); } };
      wires.push(t); return t;
    },
    swap: async (o) => { if (n > 1) { const code = await o.reply("OFFER"); return { ok: !!code }; } return { ok: true }; },
    acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
  });
  await h.ctl.connect("ABC234");
  wires[0].close("disconnected"); await settle();   // lost signal: the automatic re-dial starts
  const armed = () => h.timeouts.filter((t) => !t.cleared);
  for (const wait of [5000, 15000, 30000]) {
    const d = armed().at(-1);
    assert.equal(d.ms, 15000, "the re-dial's connect deadline is live");
    d.fn(); await settle();   // its answer never opened
    const back = armed().at(-1);
    assert.equal(back.ms, wait, "the timed-out re-dial schedules backoff step " + wait);
    back.fn(); await settle();   // the backoff fires: re-dial again
  }
  const before = h.timeouts.length;
  armed().at(-1).fn(); await settle();   // the fourth deadline
  assert.equal(h.timeouts.slice(before).some((t) => t.ms === 5000 || t.ms === 15000 || t.ms === 30000), false, "tries exhausted: no further retry");
  assert.equal(h.ctl.state().linked, false);
});

// ---------------------------------------------------------------------------
// #6449 rows 2 and 3 (hunt 2026-11-25).
// ---------------------------------------------------------------------------

test("#6449 row 2: pad() keeps its peer id in sessionStorage, so a reloaded page is the same phone; blocked storage still works", async () => {
  const hello = async () => {
    const made = [];
    const fake = () => {
      const t = { status: "connecting", sent: [], handlers: {},
        onMessage(f) { t.handlers.message = f; }, onClose(f) { t.handlers.close = f; }, onOpen(f) { t.handlers.open = f; },
        close() { t.status = "closed"; }, send(ch, d) { t.sent.push(d); return true; }, pump() { return 0; },
        stats: () => ({ connection: "new" }) };
      made.push(t); return t;
    };
    const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), buttons: {}, hud: lcd() };
    const ctl = PhonePad.pad(dom, { deps: {
      rtc: fake, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      swap: async () => ({ ok: true }), acceptInvite: async () => ({ ok: true, code: "ANS" }),
    } });
    try {
      await ctl.connect("abc234");
      made[0].status = "open"; made[0].handlers.open();
      return JSON.parse(made[0].sent[0]).id;
    } finally { ctl.cancel(); }
  };
  const had = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  try {
    const store = new Map();
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: makeStorage(store) });
    const first = await hello();
    assert.match(first, /^[0-9a-f]{32}$/);
    assert.equal(store.get("apex26.padPeerId"), first, "stored under apex26.padPeerId");
    assert.equal(await hello(), first, "a reloaded page says the same id");
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get() { throw new Error("blocked"); } });
    assert.match(await hello(), /^[0-9a-f]{32}$/, "blocked storage falls back to a fresh id");
  } finally {
    if (had) Object.defineProperty(globalThis, "sessionStorage", had); else delete globalThis.sessionStorage;
  }
});

test("#6449 row 3: host() stays silent on a stale answer (wrong_offer / already_answered) and keeps waiting", async () => {
  for (const error of ["wrong_offer", "already_answered"]) {
    const h = hostHarness({ acceptAnswer: async () => ({ ok: false, error, message: "That invite is older than the current one." }) });
    await settle();
    await h.room.onJoiner(null, "STALE"); await settle();
    assert.equal(h.ctl.state().phase, "waiting", error + ": still waiting for the real answer");
    assert.ok(!h.ui.said.some((t) => t.startsWith("!")), error + ": no red error");
    h.ctl.cancel();
  }
});

test("a dash team that is not a string decodes to no colour (#7322 B4)", () => {
  const frame = (team) => JSON.stringify(["H", 3, 287, 0.9, 1, 5, 4, 20, 0.5, 0, 0, 91234, "race", team]);
  assert.equal(hudFrom(frame("#aabbcc")).team, "#aabbcc", "a real hex passes");
  assert.equal(hudFrom(frame(["#aabbcc"])).team, "", "an array that stringifies to a hex is not a colour");
});

test("#7320 row 8: a second pad() must not stack document/window listeners", () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const stores = { document: new Map(), window: new Map() };
  const keyOf = (type, opts) => type + (opts === true || opts?.capture ? ":capture" : "") +
    (opts && typeof opts === "object" && opts.passive ? ":passive" : "");
  const root = (bag) => ({
    hidden: false, visibilityState: "visible",
    addEventListener(type, fn, opts) {
      const key = keyOf(type, opts);
      if (!bag.has(key)) bag.set(key, []);
      bag.get(key).push(fn);
    },
    removeEventListener(type, fn, opts) {
      const key = keyOf(type, opts);
      const arr = bag.get(key);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  });
  globalThis.document = root(stores.document);
  globalThis.window = Object.assign(root(stores.window), { addEventListener: root(stores.window).addEventListener,
    removeEventListener: root(stores.window).removeEventListener });
  const count = () => [...stores.document.values(), ...stores.window.values()].reduce((n, a) => n + a.length, 0);
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl() };
  let first, second;
  try {
    first = PhonePad.pad(dom);
    const perPad = count();
    assert.ok(perPad > 0, "pad() attaches global listeners");
    second = PhonePad.pad(dom);
    assert.ok(count() > perPad, "tip repro: building two pads stacks global listeners");
    assert.equal(typeof first.dispose, "function", "pad() exposes a disposer");
    first.dispose();
    assert.equal(count(), perPad, "dispose drops the first pad's globals so one set remains");
    second.dispose();
    assert.equal(count(), 0, "every pad's dispose clears its listeners");
  } finally {
    first?.dispose?.();
    second?.dispose?.();
    for (const [k, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[k]; else globalThis[k] = old;
    }
  }
});

test("#7320 row 7: encodeSample reuses its fields buffer", () => {
  const arrays = [];
  const origStringify = JSON.stringify;
  JSON.stringify = (v, ...rest) => {
    if (Array.isArray(v) && typeof v[0] === "number" && v[0] >= 1 && v[0] <= 4) arrays.push(v);
    return origStringify(v, ...rest);
  };
  try {
    const a = PhonePadCodec.encodeSample({ seq: 1, roll: 10, thr: 0.5, brk: 0, held: 0 });
    const b = PhonePadCodec.encodeSample({ seq: 2, roll: 0, thr: 1, brk: 0.25, held: 1 });
    assert.notEqual(a, b, "wire bytes still change with the sample");
    assert.equal(arrays.length, 2);
    assert.equal(arrays[0], arrays[1], "the fields array is reused, not reallocated");
    assert.equal(PhonePadCodec.decodeSample(a).roll, 10);
    assert.equal(PhonePadCodec.decodeSample(b).thr, 1);
  } finally { JSON.stringify = origStringify; }
});

test("#7320 row 7: padSession send reuses one scratch sample object", () => {
  const clock = { t: 0 };
  const transport = { status: "open", onMessage() {}, onOpen() {}, onClose() {}, send: () => true, pump: () => 0, close() {} };
  const src = { roll: () => 0, thr: () => 1, brk: () => 0, held: () => 0 };
  // A test-side wrapper, not a hook in the codec (#7709): phone-pad-page.js (padSession's
  // home, #7928 m7c) destructures the codec at load, so a copy is loaded against a wrapped encodeSample.
  const inputs = [];
  const realCodec = globalThis.PhonePadCodec;
  globalThis.PhonePadCodec = { ...realCodec, encodeSample: (s) => { inputs.push(s); return realCodec.encodeSample(s); } };
  let Pad;
  try { Pad = load("js/input/phone-pad-page.js", "PhonePadPage"); } finally { globalThis.PhonePadCodec = realCodec; }
  const session = Pad.padSession(transport, src, { now: () => clock.t, heartbeat: false });
  try {
    assert.ok(session.sample(true));
    clock.t = 20;
    assert.ok(session.sample(true));
    assert.equal(inputs.length, 2);
    assert.equal(inputs[1], inputs[0], "send() mutates one scratch object");
  } finally { session.close(); }
});

test("#7709: the codec keeps no test hook on a production send", () => {
  PhonePadCodec.encodeSample({ seq: 1, roll: 0, thr: 0, brk: 0, held: 0 });
  assert.equal(PhonePadCodec.encodeSample.lastInput, undefined, "encodeSample stores nothing about its last input");
});

test("#7709: decoding twice into one target reuses it and clears the previous sample's fields", () => {
  const out = { source: "phone" };
  const touch = PhonePadCodec.encodeSample({ seq: 5, roll: 3, steer: 0.5, thr: 1, brk: 0, held: 0, calibratedPedals: true, driveEcho: 4 });
  const plain = PhonePadCodec.encodeSample({ seq: 6, roll: -2, thr: 0.25, brk: 0.5, held: 1 });
  assert.equal(PhonePadCodec.decodeSample(touch, out), out, "the caller's object is the result");
  assert.equal(out.steer, 0.5); assert.equal(out.calibratedPedals, true); assert.equal(out.driveEcho, 4);
  assert.equal(PhonePadCodec.decodeSample(plain, out), out, "the second decode reuses the same object");
  assert.deepEqual({ seq: out.seq, roll: out.roll, thr: out.thr, brk: out.brk, held: out.held }, { seq: 6, roll: -2, thr: 0.25, brk: 0.5, held: 1 });
  for (const k of ["steer", "calibratedPedals", "driveEcho", "camera"]) assert.equal(out[k], undefined, k + " does not leak from the earlier sample");
  assert.equal(out.source, "phone", "a field the caller owns is left alone");
  const cam = PhonePadCodec.encodeSample({ seq: 7, camera: { moveX: 0.5, moveY: 0, lookX: 0, lookY: 0, lift: 0 } });
  const c1 = PhonePadCodec.decodeSample(cam, out).camera, c2 = PhonePadCodec.decodeSample(cam, out).camera;
  assert.notEqual(c1, c2, "a camera sample's axes are fresh each time: Input keeps them");
  assert.equal(PhonePadCodec.decodeSample("junk", out), null);
});

test("#7709: a Wi-Fi stall holding the EVENT channel past EDGE_MAX_AGE_MS replays no burst of stale edges", () => {
  const desk = bootInput();
  const { clock } = desk;
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 5, rnd: NetTransport.seededRnd(7) });
  padEnd.pump(0); hostEnd.pump(0);
  // The stall: reliable EVENT sends sit in the phone's socket buffer, already
  // handed to the transport (so the phone's own queue cannot expire them).
  let stalled = false;
  const held = [];
  const send = padEnd.send;
  padEnd.send = (channel, data) => (stalled && channel === NetTransport.EVENT ? (held.push(data), true) : send(channel, data));
  const session = PhonePad.padSession(padEnd, { roll: () => null, thr: () => 0, brk: () => 0, held: () => 0 }, { now: () => clock.t, heartbeat: false });
  const reached = [];
  const input = { ...desk.Input, remoteEvent: (k, o) => { reached.push(k); return desk.Input.remoteEvent(k, o); } };
  const link = PhonePad.link(hostEnd, { input, pump: false, now: () => clock.t, doc: null });
  const frame = () => { clock.t += STEP; session.sample(); session.pump(); link.pump(); };
  try {
    for (let i = 0; i < 30; i++) frame();
    assert.ok(link.stats().samples > 0, "the link is live before the stall");
    stalled = true;
    for (let i = 0; i < 10; i++) { session.event("navDown"); frame(); frame(); }   // 10 presses, released between
    while (clock.t < 2000 + 30 * STEP) frame();
    assert.equal(held.length, 10, "all ten presses were sent into the stall");
    stalled = false;
    for (const d of held) send(NetTransport.EVENT, d);
    for (let i = 0; i < 10; i++) frame();
    assert.ok(reached.length <= 1, `at most one stale navDown reaches Input.remoteEvent (got ${reached.length})`);
    assert.ok(link.stats().expired >= 9, "the host counts what it dropped");
    reached.length = 0;
    session.event("navDown");
    for (let i = 0; i < 5; i++) frame();
    assert.deepEqual(reached, ["navDown"], "a fresh press after the stall still lands");
  } finally { session.close(); }
});

test("#7709: a re-hello with a restarted phone clock re-seeds the base delay; nav tolerates jitter", () => {
  const delivered = [];
  let receive;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose() {}, send: () => true, pump: () => 0, close() {} };
  const clock = { t: 1000 };
  const input = { remoteSample() { return true; }, remoteEvent(k) { delivered.push(k); }, remoteLost() {}, setRemoteHaptics() {} };
  PhonePad.link(transport, { input, pump: false, now: () => clock.t, doc: null });
  const hello = (at) => receive(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, undefined, true, true, undefined, at));
  hello(50000);
  clock.t = 1400;
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("navDown", 50000 + 395));   // 5 ms base, arrives 400 ms late
  assert.deepEqual(delivered, ["navDown"], "one jittery menu move inside the host's allowance lands");
  clock.t = 2000;
  hello(100);                                   // the page reloaded: its clock starts again
  clock.t = 2025;
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("navDown", 120));
  assert.deepEqual(delivered, ["navDown", "navDown"], "an edge after the re-hello is measured against the new clock");
});

test("#14885 C: a pad clock that loses 5 s, then the page returns, then a press arrives", () => {
  const delivered = [];
  let receive;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose() {}, send: () => true, pump: () => 0, close() {} };
  const clock = { t: 1000 };
  const input = { remoteSample() { return true; }, remoteEvent(k) { delivered.push(k); }, remoteLost() {}, setRemoteHaptics() {} };
  PhonePad.link(transport, { input, pump: false, now: () => clock.t, doc: null });
  const hello = (at, hidden) => receive(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, undefined, true, true, undefined, at, hidden));
  hello(5000);
  clock.t = 6000;                                 // the phone clock froze for 5 s; host time moved on
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("shiftUp", 5000));
  assert.deepEqual(delivered, [], "after a 5 s clock stall a press looks stale");
  hello(5010, true);                              // visibility return: explicit was-hidden mark
  clock.t = 6010;
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("shiftUp", 5010));
  assert.deepEqual(delivered, ["shiftUp"], "a press after the hidden hello lands");
});

test("#11700 R9: a repeat hello delayed by a stall cannot inflate the base delay; a 2 s old edge still expires", () => {
  const delivered = [];
  let receive;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose() {}, send: () => true, pump: () => 0, close() {} };
  const clock = { t: 1000 };
  const input = { remoteSample() { return true; }, remoteEvent(k) { delivered.push(k); }, remoteLost() {}, setRemoteHaptics() {} };
  const link = PhonePad.link(transport, { input, pump: false, now: () => clock.t, doc: null });
  const hello = (at) => receive(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, undefined, true, true, undefined, at));
  // The phone's clock reads the host's + 4000 ms, so a stamp is (host send time + 4000).
  hello(1000 + 4000);                           // sent at host 1000, arrives at once: base -4000
  clock.t = 4000;
  hello(2000 + 4000);                           // the repeat hello, sent at host 2000, arrives 2 s late
  clock.t = 4005;
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("shiftUp", 2005 + 4000));   // queued behind it: 2 s old
  assert.deepEqual(delivered, [], "the 2 s old edge is measured against the first hello's base and expires");
  assert.equal(link.stats().expired, 1);
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("shiftUp", 4005 + 4000));
  assert.deepEqual(delivered, ["shiftUp"], "a fresh edge still lands");
});

test("#11700 R10: hudSeq advances only with a HUD packet that went out, so the echoed sequence is contiguous", () => {
  const sent = [];
  let receive;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose() {},
    send: (ch, data) => { if (ch === NetTransport.STATE) sent.push(data); return true; }, pump: () => 0, close() {} };
  const clock = { t: 0 };
  const huds = [null, { gear: 3, kmh: 120, surface: "drive" }, null, null, { gear: 4, kmh: 150, surface: "drive" }, { gear: 5, kmh: 180, surface: "drive" }];
  let i = 0;
  const input = { remoteSample() { return true; }, remoteEvent() {}, remoteLost() {}, setRemoteHaptics() {}, remoteDriveGeneration: () => 1 };
  const link = PhonePad.link(transport, { input, pump: false, now: () => clock.t, doc: null, hud: () => huds[i++] });
  receive(NetTransport.EVENT, PhonePadCodec.encodeHello("pad", false, true, undefined, true, true, true, clock.t));
  for (let k = 0; k < huds.length; k++) { clock.t += 1000; link.pump(); }
  const seqs = sent.filter((d) => d.startsWith("[\"H\"")).map((d) => JSON.parse(d)[16]);
  assert.equal(seqs.length, 3, "three real dashes went out");
  assert.deepEqual(seqs, [seqs[0], seqs[0] + 1, seqs[0] + 2], `the echoed hudSeq values are contiguous (got ${seqs})`);
});

test("#7709: an edge from a phone that stamps no time is never aged", () => {
  const delivered = [];
  let receive;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose() {}, send: () => true, pump: () => 0, close() {} };
  const clock = { t: 0 };
  const input = { remoteSample() { return true; }, remoteEvent(k) { delivered.push(k); }, remoteLost() {}, setRemoteHaptics() {} };
  PhonePad.link(transport, { input, pump: false, now: () => clock.t, doc: null });
  receive(NetTransport.EVENT, JSON.stringify({ t: "ev", k: "shiftUp", at: 0 }));
  clock.t = 5000;
  receive(NetTransport.EVENT, PhonePadCodec.encodeEvent("shiftUp"));
  receive(NetTransport.EVENT, JSON.stringify({ t: "ev", k: "shiftUp", at: 100 }));
  assert.deepEqual(delivered, ["shiftUp", "shiftUp"], "the unstamped edge lands; the stamped one 4.9 s behind does not");
});

test("#7320 N2: camera→drive must not ship stale tilt from the camera surface", async () => {
  let receive, heartbeat;
  const samples = [];
  const h = wakePad({ rtc: () => ({
    status: "open", pump() {}, close() {}, onClose() {},
    onMessage(fn) { receive = fn; },
    send(channel, data) {
      if (channel === NetTransport.STATE) samples.push(PhonePadCodec.decodeSample(data));
      return true;
    },
  }) }, { sensor: true, interval(fn) { heartbeat = fn; return 1; } });
  try {
    await h.ctl.connect("ABC234");
    const hud = (surface) => PhonePadCodec.encodeHud({ gear: 3, kmh: 100, rpm: 0.5, lap: 1, laps: 5, pos: 1, cars: 2, ers: 0.5,
      flags: 0, caution: 0, lastLapMs: 0, state: "race", surface, team: "" }, false, true);
    receive(NetTransport.EVENT, PhonePadCodec.encodeHello("host", false, true));
    receive(NetTransport.STATE, hud("drive"));
    h.ctl.setRoll(38);
    heartbeat();
    assert.equal(samples.at(-1).roll, 38, "tilt is live on the drive wheel");
    receive(NetTransport.STATE, hud("camera"));
    heartbeat();
    samples.length = 0;
    receive(NetTransport.STATE, hud("drive"));
    heartbeat();
    assert.ok(samples.length > 0, "surface flip sends a drive sample");
    assert.notEqual(samples[0].roll, 38, "the first sample after camera→drive must not replay the pre-camera roll");
    assert.equal(samples[0].roll, null, "tilt clears on the flip until the sensor speaks again");
  } finally { h.ctl.cancel(); }
});

// ---------------------------------------------------------------------------
// #7928 member 3 (#7509 Ph2, Ph4, Ph5, Ph11): the host's connect deadline, an
// already-closed endpoint, the named pairing failure, "sus" and the gap counters.
// ---------------------------------------------------------------------------

// An answered RTCPeerConnection whose channel never opens: ICE stuck "checking", no relay.
function deafEnd(status = "connecting") {
  const on = { open: [], close: [] };
  const t = {
    status, closes: 0,
    onOpen(f) { on.open.push(f); return t; }, onClose(f) { on.close.push(f); return t; }, onMessage() { return t; },
    send: () => false, pump: () => 0,
    close() { if (t.status === "closed") return; t.status = "closed"; t.closes++; for (const f of on.close) f("local"); },
    stats: () => ({ ice: "checking", candidates: { host: 2, srflx: 1, relay: 0, mdns: 0 } }),
  };
  return t;
}

test("NetHandshake.awaitOpen: opens, closes (already closed included) or times out on its clock", async () => {
  const timers = fakeTimers();
  const [a] = NetTransport.loopback({ latencyMs: 1 });
  assert.deepEqual(await NetHandshake.awaitOpen(a, { deadlineMs: 20000, clock: timers }), { ok: true }, "an open endpoint resolves at once");
  assert.equal((await NetHandshake.awaitOpen(deafEnd("closed"), { deadlineMs: 20000, clock: timers })).error, "closed");
  const deaf = deafEnd();
  const late = NetHandshake.awaitOpen(deaf, { deadlineMs: 20000, clock: timers });
  timers.advance(19999); await settle();
  let got = null; late.then((r) => { got = r; });
  await settle(); assert.equal(got, null, "nothing before the deadline");
  timers.advance(1); await settle();
  assert.deepEqual(got, { ok: false, error: "timeout" });
  assert.equal(deaf.status, "connecting", "the wait never closes the transport: the caller decides");
  const dies = deafEnd(), dying = NetHandshake.awaitOpen(dies, { deadlineMs: 20000, clock: timers });
  dies.close();
  assert.equal((await dying).error, "closed");
  assert.equal(timers.pending(), 0, "a settled wait leaves no timer behind");
});

test("the connect deadlines nest: phone page 15 s < desktop pad host 20 s < VS FRIEND lobby 60 s (#7509 Ph11)", () => {
  const num = (file, name) => Number(new RegExp("\\b" + name + " = (\\d+)").exec(read(file))?.[1]);
  const phone = num("js/input/phone-pad-page.js", "CONNECT_DEADLINE_MS");
  const host = num("js/input/phone-pad.js", "HOST_OPEN_MS");
  const lobby = num("js/net/lobby.js", "CONNECT_TIMEOUT_MS");
  assert.deepEqual([phone, host, lobby], [15000, 20000, 60000]);
  assert.ok(phone < host && host < lobby, "the phone gives up before the game re-offers, the game before the lobby");
});

test("host(): an answered phone that never connects is given up at 20 s and the SAME code offered again; the next answer links (#7509 D1 A)", async () => {
  const timers = fakeTimers();
  const mark = Log.records().at(-1)?.id || 0;
  const deaf = deafEnd(), pairs = [];
  let minted = 0;
  const rtc = () => {
    if (!deaf.used) { deaf.used = true; return deaf; }
    const p = NetTransport.loopback({ latencyMs: 1, rnd: NetTransport.seededRnd(31 + pairs.length) }); p[0].pump(0); p[1].pump(0); pairs.push(p); return p[1];
  };
  const h = hostHarness({ rtc, clock: timers, makeCode: () => { minted++; return "ABC234"; } });
  await settle();
  await h.room.onJoiner(null, "ANSWER"); await settle();
  assert.equal(h.ctl.state().phase, "connecting");
  timers.advance(19999); await settle();
  assert.equal(h.ctl.state().phase, "connecting", "still inside the deadline");
  timers.advance(1); await settle();
  assert.equal(h.ctl.state().phase, "waiting", "back to waiting, not failed or lost");
  assert.equal(h.ctl.state().code, "ABC234"); assert.equal(minted, 1, "the SAME code: nothing new to scan");
  assert.equal(deaf.status, "closed", "the dead attempt's transport is released");
  assert.equal(pairs.length, 1, "on a fresh transport");
  assert.equal(h.ui.lostN, 0, "the page is not told to start again");
  assert.deepEqual(h.ui.qrs.at(-1), { url: PhonePad.padUrl("ABC234"), code: "ABC234" }, "the same QR is up again");
  const warn = Log.records({ ns: "input", since: mark }).filter((r) => r.level === "warn" && r.msg.includes("did not connect"));
  assert.equal(warn.length, 1); assert.match(warn[0].msg, /same_wifi/, "the cause is logged: ICE checking, no relay candidate");
  assert.ok(!warn[0].msg.includes("ABC234"), "never the code");
  await h.room.onJoiner(null, "ANSWER-2"); await settle();
  assert.equal(h.ctl.state().phase, "linked", "the phone's next try is accepted");
  assert.equal(h.ui.asked, undefined, "still the fresh code this screen minted: no ALLOW card");
  timers.advance(60000); await settle();
  assert.equal(h.ctl.state().phase, "linked", "an opened link has no deadline");

  // A phone that never gets through is not re-offered for ever: RELINK_STRIKES attempts, then failed.
  const g = hostHarness({ rtc: () => deafEnd(), clock: timers });
  await settle();
  for (let i = 0; i < 3; i++) {
    await g.room.onJoiner(null, "ANSWER"); await settle();
    timers.advance(20000); await settle();
  }
  assert.equal(g.ctl.state().phase, "failed");
  assert.match(g.ui.said.at(-1), /^!The phone could not reach this game — put both on the same Wi-Fi/);
});

test("link(): an endpoint that closed before link() saw it still fires onClose (#7509 Ph2)", () => {
  const desk = bootInput();
  const whys = [];
  const l = PhonePad.link(deafEnd("closed"), { input: desk.Input, pump: false, doc: null, onClose: (w) => whys.push(w) });
  assert.deepEqual(whys, ["closed"]);
  assert.equal(l.stats().open, false);
  l.close();
  assert.deepEqual(whys, ["closed"], "once");
});

test("pairFailReason names the cause: not offered, same Wi-Fi, expired (#7509 Ph4)", () => {
  const r = PhonePadCodec.pairFailReason;
  assert.equal(r({ answered: false }).why, "not_offered");
  assert.equal(r({ answered: true, ice: "checking", candidates: { host: 2, srflx: 1, relay: 0 } }).why, "same_wifi");
  assert.match(r({ answered: true, ice: "checking", candidates: { relay: 0 } }).text, /same Wi-Fi/);
  assert.equal(r({ answered: true, ice: "failed" }).why, "same_wifi", "no candidate counts at all: no relay either");
  assert.equal(r({ answered: true, ice: "checking", candidates: { relay: 1 } }).why, "no_open", "a relay path exists: the network is not the advice");
  assert.equal(r({ answered: true, ice: "connected", candidates: { relay: 0 } }).why, "no_open");
  assert.equal(r({ expired: true, answered: true }).why, "expired");
  assert.equal(r({ expired: true }).text, "The game is not offering that code any more — choose MAKE NEW CODE in its phone-controller settings.", "today's expiry copy");
  assert.equal(r().why, "not_offered");
});

test("a hello from another pad protocol leaves exactly one Log.warn per link on each side (#7509 Ph4)", () => {
  const { padEnd, hostEnd, frame } = pair();
  const mark = Log.records().at(-1)?.id || 0;
  const P = PhonePadCodec.PROTO + 1;
  for (let i = 0; i < 3; i++) {
    padEnd.send(NetTransport.EVENT, JSON.stringify({ t: "hi", side: "pad", p: P }));
    hostEnd.send(NetTransport.EVENT, JSON.stringify({ t: "hi", side: "host", p: P }));
    frame(); frame();
  }
  const warns = Log.records({ ns: "input", since: mark }).filter((r) => r.level === "warn" && r.msg.includes("pad protocol " + P));
  assert.equal(warns.filter((r) => r.msg.includes("the phone speaks")).length, 1, "the game side: once");
  assert.equal(warns.filter((r) => r.msg.includes("the game speaks")).length, 1, "the phone side: once");
});

test("a suspending phone releases the controls on the same tick; plain silence still holds 700 ms; gaps are counted (#7509 D2 A)", () => {
  const p = pair({ latencyMs: 0 });
  p.phone.thr = 1;
  for (let i = 0; i < 20; i++) p.frame();
  assert.equal(p.Input.throttleLevel(), 1, "full throttle from the phone");
  assert.equal(p.link.stats().gapsOver100, 0, "a 60 Hz stream has no gaps");
  p.session.sendSuspend();
  p.frame();   // the sus, then a full-throttle sample behind it on the unordered channel
  assert.equal(p.Input.throttleLevel(), 0, "released at once, not after REMOTE_STALE_MS");
  assert.equal(p.link.stats().open, true, "the link is still open");
  assert.equal(p.link.stats().suspended, true);
  for (let i = 0; i < 5; i++) p.frame();
  assert.equal(p.Input.throttleLevel(), 0, "a sample in flight after the sus does not press the pedal again");
  assert.equal(p.closedCount(), 0);

  const q = pair({ latencyMs: 0 });
  q.phone.thr = 1;
  for (let i = 0; i < 20; i++) q.frame();
  for (let i = 0; i < 36; i++) q.frame(false);   // 600 ms of silence
  assert.equal(q.Input.throttleLevel(), 1, "plain silence still holds the last sample under 700 ms");
  for (let i = 0; i < 9; i++) q.frame(false);    // 750 ms
  assert.equal(q.Input.throttleLevel(), 0, "and lets go past it");
  q.frame();
  const st = q.link.stats();
  assert.ok(st.gapMaxMs >= 750, "the longest gap is reported: " + st.gapMaxMs);
  assert.equal(st.gapsOver100, 1); assert.equal(st.gapsOver300, 1);
});

test("paintHud (#10227 m2): the same packet painted twice writes no style the second time", () => {
  const el = lcd(), writes = [];
  const spy = (node, name) => {
    const style = node.style;
    node.style = new Proxy(style, {
      set(t, k, v) { writes.push(name + "." + String(k)); t[k] = v; return true; },
      get(t, k) { return k === "setProperty" ? (p, v) => { writes.push(name + "." + p); t[p] = v; } : t[k]; },
    });
  };
  spy(el.ers, "ers"); spy(el.team, "team");
  const toggles = [];
  for (const led of el.leds.children) {
    const toggle = led.classList.toggle;
    led.classList.toggle = function (c, on) { toggles.push(c); return toggle.call(this, c, on); };
  }
  const packet = { gear: 5, kmh: 250, rpm: 0.6, ers: 0.42, state: "race", flags: 0, team: "#ff8000", laps: 10, lap: 2, pos: 3, cars: 20 };
  PhonePad.paintHud(el, packet);
  assert.ok(writes.length >= 2 && toggles.length === 15, "the first paint writes the bar, the team and every LED");
  assert.equal(el.ers.style.width, "42%");
  assert.equal(el.leds.children.filter(n => n.classes.has("on")).length, 9);
  writes.length = 0; toggles.length = 0;
  PhonePad.paintHud(el, { ...packet });
  assert.deepEqual(writes, [], "no style write on a repeat packet");
  assert.equal(toggles.length, 0, "no LED toggles on a repeat packet");
  PhonePad.paintHud(el, { ...packet, ers: 0.5, rpm: 0.2 });
  assert.deepEqual(writes, ["ers.width"]);
  assert.equal(el.leds.children.filter(n => n.classes.has("on")).length, 3);
  PhonePad.paintHud(el, { ...packet, state: "menu" });
  assert.equal(el.leds.children.filter(n => n.classes.has("on")).length, 0, "out of the race the LEDs go dark");
});

// #11562 E8: onHealth carries the same superseded-session guard as onHud / onOpen,
// so a late heartbeat from a session a cancel or rebind replaced cannot repaint the bar.
test("a superseded session's heartbeat leaves the health text unchanged (#11562 E8)", async () => {
  const beats = [];
  const realSet = globalThis.setInterval;
  globalThis.setInterval = (f, ms) => { beats.push(f); return { unref() {} }; };
  const t = { status: "open", handlers: {}, onMessage(f) { t.handlers.message = f; }, onClose(f) { t.handlers.close = f; },
    onOpen(f) { t.handlers.open = f; }, close() { t.status = "closed"; }, send() { return true; }, pump() { return 0; },
    stats: () => ({ connection: "connected" }) };
  const dom = { body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), buttons: {}, hud: lcd(), health: fakeEl() };
  let ctl;
  try {
    ctl = PhonePad.pad(dom, { peerId: PEER_A, deps: {
      rtc: () => t, prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 6,
      privateRelay: () => false, swap: async () => ({ ok: true }),
    } });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    assert.equal(beats.length, 1, "the live session armed its heartbeat");
    beats[0]();
    assert.notEqual(dom.health.textContent, "", "the live session's heartbeat paints the bar");
    ctl.cancel();
    dom.health.textContent = "SENTINEL";
    beats[0]();   // a tick that raced the clear
    assert.equal(dom.health.textContent, "SENTINEL", "the superseded session's onHealth is ignored");
  } finally { globalThis.setInterval = realSet; if (ctl) ctl.cancel(); }
});

/* #14661: the pad with real touch lists. A Touch keeps the target it LANDED on; pointer ids are not touch ids. */
async function touchPad(run) {
  const previous = { document: globalThis.document, window: globalThis.window };
  const listeners = {}, glass = new Map();
  const dom = { gas: fakeEl(), brake: fakeEl(), lookBack: fakeEl(), steer: fakeEl(), stick: fakeEl(), buttons: { navDown: fakeEl() } };
  for (const el of [dom.gas, dom.brake, dom.lookBack, dom.steer, dom.stick, dom.buttons.navDown]) el.contains = (n) => n === el;
  const box = (left) => () => ({ left, right: left + 90, top: 0, bottom: 200, width: 90, height: 200 });
  dom.brake.getBoundingClientRect = box(0); dom.gas.getBoundingClientRect = box(100);
  globalThis.document = { hidden: false, addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    elementFromPoint: (x) => (x < 91 ? dom.brake : dom.gas) };
  globalThis.window = { addEventListener() {} };
  const fire = (type, ev) => { for (const fn of listeners[type] || []) fn({ type, ...ev }); };
  const touches = (...skip) => [...glass].filter(([pid]) => !skip.includes(pid)).map(([, target]) => ({ target }));
  let receive, closed, ctl;
  const transport = { status: "open", onMessage(f) { receive = f; }, onOpen() {}, onClose(f) { closed = f; }, send() { return true; }, pump() {},
    close() { this.status = "closed"; if (closed) closed("local"); } };
  const timers = fakeTimers();
  const h = { dom, timers, state: () => ctl.state(),
    pointerdown(pid, el, x = 0) { glass.set(pid, el); el.dispatch("pointerdown", { pointerId: pid, button: 0, clientX: x, clientY: 100 }); },
    down(pid, el, x) { h.pointerdown(pid, el, x); fire("touchstart", { touches: touches(), changedTouches: [{ target: el }] }); },
    // The lift reaches the page only as a TouchEvent: its pointerup is lost.
    lostLift(pid, type = "touchend", ...uncounted) {
      const target = glass.get(pid); glass.delete(pid);
      fire(type, { touches: touches(...uncounted), changedTouches: [{ target }] });
    } };
  try {
    ctl = PhonePad.pad(dom, { timers, deps: { rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true,
      privateRelay: () => false, swap: async () => ({ ok: true }) } });
    await ctl.connect("ABC234");
    receive("event", PhonePadCodec.encodeHello("host", false, true));
    assert.equal(ctl.setSteeringMode("touch"), true);
    await run(h);
  } finally {
    if (ctl) { ctl.cancel(); ctl.dispose?.(); }
    for (const [key, old] of Object.entries(previous)) {
      if (old === undefined) delete globalThis[key]; else globalThis[key] = old;
    }
  }
}

test("#14661: a lost lift releases that control alone while another finger stays down", async () => {
  for (const type of ["touchend", "touchcancel"]) await touchPad((h) => {
    h.down(1, h.dom.gas, 120); h.down(2, h.dom.brake, 20); h.down(3, h.dom.lookBack); h.down(4, h.dom.buttons.navDown);
    assert.deepEqual([h.state().thr, h.state().brk, h.state().held, h.timers.pending()], [1, 1, 1, 1], "precondition: all held");
    h.lostLift(2, type);
    assert.deepEqual([h.state().thr, h.state().brk, h.state().held], [1, 0, 1], type + " frees BRAKE only");
    h.lostLift(3, type);
    assert.deepEqual([h.state().thr, h.state().held, h.timers.pending()], [1, 0, 1], type + " frees LOOK BACK only");
    h.lostLift(4, type);
    assert.deepEqual([h.state().thr, h.timers.pending()], [1, 0], type + " stops the arrow's repeat");
    h.lostLift(1, type);
    assert.equal(h.state().thr, 0, "the last finger releases GAS");
  });
});

test("#14661: a lost lift centres touch steering and the wheel takes the next press", async () => {
  await touchPad((h) => {
    h.down(1, h.dom.gas, 120); h.down(2, h.dom.steer, 10);
    h.dom.steer.dispatch("pointermove", { pointerId: 2, clientX: 90 });
    assert.equal(h.state().steer, 1);
    h.lostLift(2);
    assert.deepEqual([h.state().steer, h.state().thr], [0, 1]);
    h.down(3, h.dom.steer, 90);
    h.dom.steer.dispatch("pointermove", { pointerId: 3, clientX: 10 });
    assert.equal(h.state().steer, -1, "a new finger owns the wheel");
  });
});

test("#14661: a thumb slid from GAS onto BRAKE is matched by the pedal it landed on", async () => {
  PedalTravel.setButtonProfile("brake", { slide: "ease" });
  try {
    await touchPad((h) => {
      h.down(1, h.dom.gas, 120);
      h.dom.gas.dispatch("pointermove", { pointerId: 1, clientX: 60, clientY: 100 });
      assert.equal(h.state().thr, 0); assert.ok(h.state().brk > 0, "precondition: BRAKE took the thumb");
      h.down(2, h.dom.lookBack); h.lostLift(2);
      assert.ok(h.state().brk > 0, "the live touch still lists GAS, so BRAKE stays on");
      h.down(3, h.dom.lookBack); h.lostLift(1);
      assert.deepEqual([h.state().brk, h.state().held], [0, 1], "the slid thumb's own lost lift frees BRAKE");
    });
  } finally { PedalTravel.resetButtonProfile("brake"); }
});

test("#14661: two fingers on one pedal hold it until both lift, and a new finger is not a lost one", async () => {
  await touchPad((h) => {
    h.down(1, h.dom.gas, 120); h.down(2, h.dom.gas, 130); h.down(3, h.dom.lookBack);
    h.lostLift(1);
    assert.equal(h.state().thr, 1, "a finger is still on GAS");
    h.pointerdown(4, h.dom.brake, 20);
    h.lostLift(2, "touchend", 4);   // a list built before finger 4's touchstart
    assert.deepEqual([h.state().thr, h.state().brk, h.state().held], [0, 1, 1]);
  });
});
