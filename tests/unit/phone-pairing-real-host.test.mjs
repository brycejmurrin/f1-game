/* phone-pairing-real-host.test.mjs — #13171 m2: PhonePairingUI over the REAL PhonePad.host.
 *
 * Every other PhonePairingUI test hands it a hand-written PhonePad whose host() just stores the callbacks,
 * so the test calls linked()/lost() itself: whether the real host ever calls them — and in which order with
 * which state — was never exercised. Here the pairing UI runs on the real js/input/phone-pad.js host() over a
 * NetTransport.loopback() wire, with a real PhonePad.padSession on the phone end and the real js/input/input.js
 * on the desktop. Only the signalling (invite/answer codes, the room relay) is stood in for: a loopback has no
 * SDP. Linking must say PHONE CONNECTED, relabel the button and borrow the helmet camera; the phone dropping
 * must give the camera back and restore the button label.
 *
 * Break that must fail: skip restoreCamera() in phone-pairing-ui.js's lost handler.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

seedLogGlobal();

// The modules under test, as globals — each is a "use strict" IIFE assigning one (phone-pad.test.mjs's roster).
const load = (rel, name) => eval(read(rel) + ";" + name);
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
const NetIce = load("js/net/ice.js", "NetIce");   // transport calls NetIce.create() at eval (direct eval sees this scope)
const RealTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");
const RealHandshake = load("js/net/handshake.js", "NetHandshake");
globalThis.TiltRoll = load("js/input/tilt-roll.js", "TiltRoll");
globalThis.PedalTravel = load("js/input/pedal-travel.js", "PedalTravel");
globalThis.TouchButtonActions = load("js/input/touch-button-actions.js", "TouchButtonActions");
globalThis.PhonePadCodec = load("js/input/phone-pad-codec.js", "PhonePadCodec");
globalThis.InputHaptics = load("js/input/haptics.js", "InputHaptics");
globalThis.Dom = load("js/ui/dom.js", "Dom");
globalThis.PhonePadPage = load("js/input/phone-pad-page.js", "PhonePadPage");
const PhonePad = load("js/input/phone-pad.js", "PhonePad");

// The real js/input/input.js in a VM — host() hands the linked phone to it (phone-pad.test.mjs's bootInput).
function bootInput() {
  const listeners = {};
  const clock = { t: 1000 };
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
    navigator: { vibrate: () => true }, screen: {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    KeyboardEvent: FakeEvent, Event: FakeEvent,
    document: {
      addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, removeEventListener() {},
      getElementById: el, querySelector: el, querySelectorAll: () => [], hidden: false,
      body: { classList: { add() {}, remove() {}, toggle() {} } }, activeElement: null,
      dispatchEvent() { return true; },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const src = (f) => read(f).replace(/^const\b/gm, "var");
  for (const f of ["js/core/mat4.js", "js/input/tilt-roll.js", "js/input/bindings.js", "js/input/pad-menu.js", "js/input/haptics.js",
    "js/input/pedal-travel.js", "js/input/hold-buttons.js", "js/input/controller-profiles.js", "js/input/input.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  const Input = vm.runInContext("Input", ctx);
  Input.init(el(), { onPause() {}, onPadLost() {} });
  Input.reset();
  return { Input, sb, clock };
}

const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// host() is called by the pairing UI with NO deps, so its defaults read these globals. The wire is real
// (NetTransport.loopback, NetHandshake.awaitOpen); the SDP codes and the room relay are not reachable offline.
function standIns() {
  const pairs = [];
  const mint = () => {
    const p = RealTransport.loopback({ latencyMs: 1, rnd: RealTransport.seededRnd(13 + pairs.length) });
    p[0].pump(0); p[1].pump(0);
    pairs.push(p);
    return p;
  };
  mint();
  const room = { stopped: 0, onJoiner: null };
  globalThis.NetTransport = { ...RealTransport, rtc: () => (pairs.at(-1)[1].status === "closed" ? mint()[1] : pairs.at(-1)[1]), prefetchIce: async () => null };
  globalThis.NetHandshake = { ...RealHandshake,
    createInvite: async () => ({ ok: true, code: "OFFER" }), acceptAnswer: async () => ({ ok: true }) };
  globalThis.NetRendezvous = { usingPrivateRelay: () => false, makeCode: () => "ABC234", baseUrl: () => "https://relay.test/base",
    hostRoom: async (o) => { room.onJoiner = o.onJoiner; room.stopped = 0; return { ok: true, stop() { room.stopped++; } }; } };
  return {
    get padEnd() { return pairs.at(-1)[0]; },
    get hostEnd() { return pairs.at(-1)[1]; },
    pairs, room,
    drop(why = "failed") {
      const [padEnd, hostEnd] = pairs.at(-1);
      padEnd.status = hostEnd.status = "closed";
      hostEnd._emit("close", why); padEnd._emit("close", why);
    },
  };
}

function desktop() {
  const boot = bootInput();
  globalThis.Input = boot.Input;
  const ceremony = { drives: false, skips: 0, playerDrives() { return this.drives; }, skip() { this.skips++; return true; } };
  boot.sb.UiLayers = { inRace: () => false, navOpen: () => false, top: () => null };
  boot.sb.RaceCeremony = { get: () => ceremony };
  const clock = boot.clock;
  const dom = makeDom();
  const CAMS = [{ id: "chase" }, { id: "cockpit" }, { id: "helmet" }];
  const cams = [], said = [];
  let saved = 0;
  const G = { state: "menu", paused: false, player: null, camMode: 0, $: (id) => dom.byId(id),
    announce: (text, _s, kind) => said.push({ text, kind }),
    recordControls: () => ({ gearsManual: true, autoThrottle: false }),
    aeroZones: [1], dashKph: (v) => v, cars: [], cautionLevel: () => 0, lapsTarget: 5,
    raceAeroMode: "manual", timeTrial: false, session: "race", practice: false,
    setCamMode(i, o = {}) {
      cams.push({ i, owner: o.owner || null, release: !!o.release, persist: o.persist });
      G.camMode = o.release ? saved : i;
      if (!o.owner && o.persist !== false) saved = i;
    } };
  const ctx = vm.createContext({ G, PhonePad, Input: boot.Input, RaceCeremony: boot.sb.RaceCeremony,
    document: dom.document, URL, PhysicsConsts: { MAX_RPM: 12000, IDLE_RPM: 4000 },
    CamModes: { CAM_MODES: CAMS }, LobbyCodes: { paintQr() {} } });
  const UI = vm.runInContext(read("js/net/phone-pairing-ui.js") + ";PhonePairingUI", ctx, { filename: absSrc("js/net/phone-pairing-ui.js") });
  const ui = UI.create(G, () => {}, () => false);
  return { G, ui, UI, dom, cams, said, ceremony, Input: boot.Input, clock, helmet: CAMS.findIndex((c) => c.id === "helmet") };
}

function recoveryBits(dom) {
  const box = dom.byId("pm-phonepad-box");
  const note = box.children.find((c) => c.getAttribute("role") === "status");
  const neu = box.children.find((c) => c.textContent === "MAKE NEW CODE");
  return { note, neu };
}

async function linkPhone(d, wire, peerId) {
  d.ui.start();
  await settle();
  const session = PhonePad.padSession(wire.padEnd, { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 },
    { heartbeat: false, peerId });
  await wire.room.onJoiner(null, "ANSWER");
  await settle();
  session.pump(); wire.hostEnd.pump(1e6); wire.padEnd.pump(1e6);
  await settle();
  return session;
}

test("PhonePairingUI on the real PhonePad.host: a linked phone is announced and borrows the helmet cam; a dropped one gives it back", async () => {
  const wire = standIns();
  const d = desktop();
  const btn = d.dom.byId("pm-phonepad");
  btn.textContent = "STEER THIS GAME WITH A PHONE";
  d.G.setCamMode(1);   // the player's own camera: cockpit
  const playerCam = d.G.camMode;

  d.ui.start();
  await settle();
  assert.equal(d.ui.active(), true);
  assert.equal(d.dom.byId("pm-phonepad-code").textContent, "ABC234", "the real host minted and painted the room code");
  assert.equal(d.dom.byId("pm-phonepad-pair").hidden, false);
  assert.ok(wire.room.onJoiner, "the real host opened the room");

  // A real phone session on the other end of the wire answers the code.
  const session = PhonePad.padSession(wire.padEnd, { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 }, { heartbeat: false });
  await wire.room.onJoiner(null, "ANSWER");
  await settle();
  // Carry the phone's hello across the wire (the loopback delivers only when pumped).
  session.pump(); wire.hostEnd.pump(1e6); wire.padEnd.pump(1e6);
  await settle();

  assert.equal(btn.textContent, "UNPAIR PHONE", "linked: the button offers to unpair");
  assert.ok(d.said.some((s) => /PHONE CONNECTED/.test(s.text)), "linked: PHONE CONNECTED is announced");
  assert.equal(d.G.camMode, d.helmet, "linked: the helmet cam is selected");
  const borrowed = d.cams.at(-1);
  assert.equal(borrowed.persist, false, "the phone's camera is temporary, never saved");
  assert.ok(borrowed.owner, "and held under the pairing UI's owner");
  assert.equal(wire.room.stopped, 1, "the room closes once the phone is on");
  assert.equal(d.dom.byId("pm-phonepad-pair").hidden, true, "the QR is taken down");

  // The phone goes away (its page closes — the peer's own goodbye, so no re-link): the real host reports it
  // lost once the wire has handed over what the phone sent before closing.
  wire.padEnd.close();
  wire.hostEnd.pump(2e6);
  await settle();
  assert.equal(btn.textContent, "STEER THIS GAME WITH A PHONE", "lost: the button label is restored");
  assert.ok(d.said.some((s) => /PHONE DISCONNECTED/.test(s.text)), "lost: PHONE DISCONNECTED is announced");
  assert.equal(d.G.camMode, playerCam, "lost: the player's camera comes back");
  assert.deepEqual(d.cams.at(-1), { i: d.helmet, owner: borrowed.owner, release: true, persist: false },
    "the helmet cam is released by the owner that borrowed it");
  assert.equal(d.ui.active(), false);
  assert.equal(globalThis.Input.remoteActive(), false, "the desktop no longer reads the phone");
});

const cooldownPlayer = { gear: 3, speed: 40, rpm: 6000, lap: 1, rank: 1, energy: 0.5, team: null, lastLap: 0,
  aeroX: 0, boostOn: false, otT: 0, otArmed: false, otOn: false, retired: false };

test("#14885 A: results with playerDrives() keeps the phone on drive; GAS reaches the car; PAUSE skips", async () => {
  const wire = standIns();
  const d = desktop();
  const src = { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 };
  d.ui.start();
  await settle();
  const session = PhonePad.padSession(wire.padEnd, src, { heartbeat: false });
  await wire.room.onJoiner(null, "ANSWER");
  await settle();
  const pump = () => { d.clock.t += 20; session.pump(); wire.hostEnd.pump(d.clock.t); wire.padEnd.pump(d.clock.t); };
  pump(); await settle();

  d.G.player = cooldownPlayer;
  d.G.state = "results";
  d.ceremony.drives = true;
  assert.equal(d.Input.remoteControlContext(), "drive", "cooldown: Input reports drive");
  assert.equal(d.UI.dash(d.G).surface, "drive", "cooldown: dash reports drive");
  for (let i = 0; i < 6; i++) pump();
  await new Promise((r) => setTimeout(r, 80));   // host() pumps on a 50 ms timer when rAF is absent
  src.thr = () => 1;
  session.sample(true);
  pump();
  await new Promise((r) => setTimeout(r, 80));
  pump();
  assert.equal(d.Input.throttle(), true, "cooldown: a phone GAS sample reaches the car");
  d.Input.remoteEvent("pause");
  assert.equal(d.ceremony.skips, 1, "cooldown: PAUSE on the drive wheel skips");

  src.thr = () => 0;
  session.sample(true);
  pump();
  d.ceremony.drives = false;
  assert.equal(d.Input.remoteControlContext(), "menu", "results without drive: menu");
  assert.equal(d.UI.dash(d.G).surface, "menu", "results without drive: dash is menu");
  session.close();
});

test("#14885 B: after the first link and a re-link the pairing note is empty and MAKE NEW CODE is hidden", async () => {
  const wire = standIns();
  const d = desktop();
  const peerId = PhonePadCodec.makePeerId();
  const session = await linkPhone(d, wire, peerId);
  const { note, neu } = recoveryBits(d.dom);
  assert.ok(note && neu, "the pairing panel mounted the recovery note and MAKE NEW CODE");
  assert.equal(note.textContent, "", "first link: the recovery note is empty");
  assert.equal(neu.hidden, true, "first link: MAKE NEW CODE is hidden");

  wire.drop("failed");
  await settle();
  assert.equal(d.ui.active(), true, "a wire drop re-hosts the same code");
  const again = PhonePad.padSession(wire.padEnd, { roll: () => 0, thr: () => 0, brk: () => 0, held: () => 0 },
    { heartbeat: false, peerId });
  await wire.room.onJoiner(null, "ANSWER-2");
  await settle();
  again.pump(); wire.hostEnd.pump(1e6); wire.padEnd.pump(1e6);
  await settle();
  assert.equal(note.textContent, "", "re-link: the recovery note is empty");
  assert.equal(neu.hidden, true, "re-link: MAKE NEW CODE is hidden");
  again.close();
});
