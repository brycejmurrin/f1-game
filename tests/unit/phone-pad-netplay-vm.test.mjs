/* phone-pad-netplay-vm.test.mjs — PHONE AS CONTROLLER inside a MULTIPLAYER race.
 *
 * The phone and VS FRIEND ride the same WebRTC stack, so the question the owner
 * asked (2026-09-29: "make sure phone as controller still works with multi
 * player") is whether two live wires in one page stay independent, and whether
 * the phone still drives the LOCAL car once a netplay session owns the grid.
 * The REAL js/game.js boots in the Node VM (tools/lib/game-vm.cjs, which loads
 * js/net at boot); the netplay far end is __apex.netLoopback() — the multiplayer
 * specs' own — and the phone is PhonePad.padSession ↔ PhonePad.link over a
 * second NetTransport.loopback() pair, the exact calls a paired phone makes.
 *
 * Measured live the same day over REAL WebRTC (two Chromium pages, the codes
 * couriered by hand): throttle 18 → 28 m/s and full lock both ways inside the
 * session, the menu pad walking the title into the VS FRIEND lobby, PAUSE both
 * ways, and the phone link surviving netStop(). This file keeps the parts a VM
 * can hold.
 *
 * Run: node --test tests/unit/phone-pad-netplay-vm.test.mjs   (one boot, ~10 s)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g, S, A, mp, w, T0;

// The phone: a padSession on one end of a loopback pair, PhonePad.link on the
// other feeding the game's REAL Input — sampled, pumped, delivered each frame.
function phoneWire() {
  const now = () => S.performance.now();
  const [padEnd, hostEnd] = S.NetTransport.loopback({ latencyMs: 0, rnd: S.NetTransport.seededRnd(5) });
  padEnd.pump(now()); hostEnd.pump(now());
  const phone = { roll: 0, stick: null, thr: 0, brk: 0, held: 0 };
  const session = S.PhonePad.padSession(padEnd, {
    roll: () => phone.roll, steer: () => phone.stick, thr: () => phone.thr, brk: () => phone.brk, held: () => phone.held,
  }, { now, heartbeat: false });
  const link = S.PhonePad.link(hostEnd, { input: S.Input, pump: false, now, hud: () => null });
  const deliver = () => { session.sample(true); session.pump(); link.pump(); };
  return { phone, session, link, deliver, padEnd, hostEnd };
}

// n physics frames with the phone delivering before each, the session ticking after.
// Tick times must be MONOTONIC across calls: reusing T0+i*16 from a previous
// drive() hands netplay a clock that jumps backwards and the remote car /
// input path stops tracking (measured 2026-09-29: left tilt after right sat
// at +0.05 instead of < -0.3).
let driveTick = 0;
function drive(n) {
  const p0 = A.physState();
  for (let i = 0; i < n; i++) {
    w.deliver();
    A.step(1 / 60, 1);
    if (A.net().active) A.netTick(T0 + (++driveTick) * 16);
  }
  return { v0: p0.speed, v1: A.physState().speed, steer: S.Input.steer() };
}

before(async () => {
  g = await createGame({ track: "monza" });
  S = g.sandbox; A = g.apex;
  A.clearInput();                                   // live Input, not a test override
  T0 = S.performance.now();
  mp = A.netLoopback({ nowMs: T0, latencyMs: 0, interpDelayMs: 0 });
  w = phoneWire();
});
after(() => { if (g) g.close(); });

test("the net stack and the phone module load together, and a netplay session starts", () => {
  assert.equal(typeof S.PhonePad, "object", "PhonePad rides the same lazy net bundle");
  assert.equal(typeof S.NetTransport, "object");
  assert.ok(mp && mp.ok, "netLoopback started a session");
  assert.equal(A.net().active, true);
  assert.equal(A.carRoles().filter((r) => r.human).length, 2, "two humans on the grid: this page's and the peer's");
});

test("inside the session the phone's throttle drives the LOCAL car, and the rival stays network-owned", () => {
  // Reset AFTER the session starts: its start re-seats the local car.
  A.reset(0.05, 20, 0, 1);
  w.phone.thr = 1;
  const rival0 = A.carAt(mp.remoteId).s;
  const on = drive(90);
  assert.equal(S.Input.remoteActive(), true, "the phone is the live source");
  assert.ok(on.v1 > on.v0 + 3, `GAS accelerates: ${on.v0.toFixed(1)} → ${on.v1.toFixed(1)} m/s`);
  // Control: the same reset with the pedal up coasts — the throttle, not the reset, made the speed.
  A.reset(0.05, 20, 0, 1);
  w.phone.thr = 0;
  const off = drive(90);
  assert.ok(off.v1 < on.v1 - 5, `coasting ${off.v1.toFixed(1)} vs GAS ${on.v1.toFixed(1)} m/s`);
  assert.ok(Math.abs(A.carAt(mp.remoteId).s - rival0) < 0.01, "the rival, sent nothing, did not move: the phone never touches it");
  assert.equal(A.net().active, true, "the session is still up");
});

test("inside the session the phone's tilt is the steer the game reads", () => {
  // MAX_TILT defaults to 36° for full lock (js/input/input.js). A 25° fixture
  // asymptotes at ~0.78 and can never clear `> 0.9` — use past-lock roll so the
  // assertion still means "near full lock" (live Chromium check the day this
  // file landed: full lock both ways inside the session).
  A.reset(0.05, 20, 0, 1);
  S.Input.simTiltReset();
  w.phone.thr = 1; w.phone.roll = 40;
  const right = drive(90);
  assert.equal(S.Input.remoteSteers(), true);
  assert.ok(right.steer > 0.9, `full right reads ${right.steer}`);
  // Fresh reset + tilt filter clear so the left slew does not fight residual
  // right lock (without this, left settled near 0 / -0.2 under netplay).
  A.reset(0.05, 20, 0, 1);
  S.Input.simTiltReset();
  w.phone.thr = 1; w.phone.roll = -40;
  const left = drive(90);
  assert.ok(left.steer < -0.3, `full left reads ${left.steer}`);
  w.phone.roll = 0;
});

test("two wires, no crosstalk: phone edges reach Input once, the session's traffic never reaches the phone link", () => {
  const ev0 = A.net().events, st0 = w.link.stats();
  w.session.event("shiftUp");
  w.deliver();
  assert.equal(S.Input.consumeShiftUp(), true, "the paddle edge arrived");
  assert.equal(S.Input.consumeShiftUp(), false, "exactly once");
  assert.equal(A.net().events, ev0, "a phone edge is not a netplay event");
  A.netPeerSend({ s: A.info().total * 0.42, x: 2.5, speed: 0 }, T0 + 5000);
  A.netTick(T0 + 5000);
  w.deliver();
  const st1 = w.link.stats();
  assert.equal(st1.junk, st0.junk, "peer state never lands on the phone link");
  assert.equal(st1.stale, 0);
});

test("only phone tilt makes the desktop tilt calibration available", () => {
  const doc = S.document, calibration = doc.getElementById("pm-calib");
  const localMode = g.G.getSteerMode();
  for (const [roll, stick, tilt] of [[null, null, false], [0, null, true], [null, 0.5, false], [0, null, true]]) {
    w.phone.roll = roll; w.phone.stick = stick;
    w.deliver();
    assert.equal(S.Input.phoneTiltAvailable(), tilt);
    assert.equal(doc.body.hasAttribute("data-phone-tilt"), tilt);
    assert.equal(calibration.disabled, !tilt && localMode !== "tilt");
    assert.equal(g.G.getSteerMode(), localMode);
  }
});

test("stopping the session leaves the phone driving; dropping the phone leaves the session up", () => {
  A.netStop();
  assert.equal(A.net().active, false);
  assert.equal(w.link.stats().open, true, "the phone link outlives the netplay session");
  A.reset(0.05, 20, 0, 1);
  w.phone.thr = 1;
  const r = drive(60);
  assert.ok(r.v1 > r.v0 + 2, `still driving after netStop: ${r.v0.toFixed(1)} → ${r.v1.toFixed(1)} m/s`);
  // The other way round: a fresh session, then the PHONE goes.
  T0 = S.performance.now();
  const mp2 = A.netLoopback({ nowMs: T0, latencyMs: 0, interpDelayMs: 0 });
  assert.ok(mp2.ok);
  w.hostEnd.close();
  w.link.pump();
  assert.equal(S.Input.remoteActive(), false, "pedals off the moment the phone link closes");
  assert.equal(S.document.body.hasAttribute("data-phone-tilt"), false, "tilt controls return to the local mode");
  assert.equal(A.net().active, true, "and the multiplayer session is untouched");
  A.netStop();
});

/* ── mutation pins (read-only hunt tip 46c86e30c1): HEARTBEAT_MS / FRESH_PAIR_MS ── */

test("PhonePadPage.HEARTBEAT_MS is 100 ms (padSession beat; the link acks at half of it)", () => {
  // Exported so a phone page and the desktop agree on the sample cadence. Mutating
  // 100 → 500 left phone-pad / netplay-vm / phone-touch green before this pin.
  assert.equal(S.PhonePadPage.HEARTBEAT_MS, 100);
  assert.equal(S.PhonePad.HEARTBEAT_MS, undefined, "one home: PhonePad no longer re-exports it (#12631)");
});

// Decision B (#5959): a code this screen just minted admits its first phone with no
// ALLOW for FRESH_PAIR_MS (5 min). The existing phone-pad suite covers "just minted"
// and "past 5 min", but not "still fresh at ~2 min" — so FRESH_PAIR_MS → 1 s survived.
const tick = () => new Promise((r) => setImmediate(r));
async function settlePad(n = 6) { for (let i = 0; i < n; i++) await tick(); }

function hostFresh(now) {
  const [padEnd, hostEnd] = S.NetTransport.loopback({ latencyMs: 1, rnd: S.NetTransport.seededRnd(11) });
  padEnd.pump(0); hostEnd.pump(0);
  const asks = [];
  const ui = {
    said: [], qrs: [], linkedN: 0,
    say: (t, bad) => ui.said.push((bad ? "!" : "") + t),
    qr: (url, code) => ui.qrs.push({ url, code }),
    linked: () => { ui.linkedN++; },
    hud: () => null,
  };
  const room = { onJoiner: null, stop() {} };
  const ctl = S.PhonePad.host(ui, {
    rtc: () => hostEnd,
    prefetchIce: async () => null,
    makeCode: () => "ABC234",
    usingPrivateRelay: () => false,
    createInvite: async () => ({ ok: true, code: "OFFER" }),
    acceptAnswer: async () => ({ ok: true }),
    hostRoom: async (o) => { room.onJoiner = o.onJoiner; return { ok: true, stop: room.stop }; },
    confirm: (text) => {
      let settleIt;
      const a = { text, result: new Promise((r) => { settleIt = r; }), dismiss() { settleIt(false); }, answer: (ok) => settleIt(ok) };
      asks.push(a);
      return a;
    },
    now,
  });
  return { ctl, ui, room, asks, padEnd, hostEnd };
}

test("host(): a pairing ~2 min old is still fresh; one past 5 min asks ALLOW", async () => {
  const clock = { t: 1_000_000 };
  const young = hostFresh(() => clock.t);
  await settlePad();
  clock.t += 2 * 60_000;                         // ~2 minutes after mint
  await young.room.onJoiner(null, "ANSWER"); await settlePad();
  assert.equal(young.asks.length, 0, "still inside FRESH_PAIR_MS (5 min): no ALLOW card");
  assert.equal(young.ctl.state().phase, "linked");
  young.ctl.cancel();

  const clock2 = { t: 1_000_000 };
  const old = hostFresh(() => clock2.t);
  await settlePad();
  clock2.t += 5 * 60_000 + 1;                    // just past five minutes
  await old.room.onJoiner(null, "ANSWER"); await settlePad();
  assert.equal(old.asks.length, 1, "past FRESH_PAIR_MS: ALLOW / REJECT");
  assert.equal(old.ctl.state().phase, "confirming");
  old.ctl.cancel();
});

// #9467: a relay pairing link selects a private relay for the page; a bare room code
// scanned afterwards is a public room and must drop it, or the code dials the wrong relay.
test("pad(): scanning a bare room code after a relay pairing link resets the session relay", async () => {
  const el = () => {
    const n = { attrs: {}, textContent: "", value: "", disabled: false, hidden: false, classes: new Set(), children: [],
      style: { setProperty() {} }, append() {}, setAttribute(k, v) { n.attrs[k] = v; }, removeAttribute(k) { delete n.attrs[k]; },
      addEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ top: 0, height: 10, left: 0, width: 10 }) };
    n.classList = { add: (c) => n.classes.add(c), remove: (c) => n.classes.delete(c), toggle: (c, on) => (on ? n.classes.add(c) : n.classes.delete(c)) };
    return n;
  };
  const lcd = () => {
    const mk = () => { const n = el(); n.style.width = ""; return n; };
    return { gear: mk(), speed: mk(), lap: mk(), pos: mk(), ers: mk(), flag: mk(), ot: mk(), aero: mk(), last: mk(),
      leds: { children: Array.from({ length: 15 }, mk) }, screen: mk(), team: mk(), body: mk() };
  };
  const [padEnd] = S.NetTransport.loopback({ latencyMs: 1, rnd: S.NetTransport.seededRnd(9) });
  let onCode = null;
  const Scan = { supported: () => true, create: () => ({
    start: async (video, cb) => { onCode = cb; return { ok: true }; }, stop: () => { onCode = null; }, active: () => !!onCode }) };
  const relays = [], swaps = [];
  const dom = { body: el(), status: el(), codeIn: el(), connect: el(), scan: el(), scanBox: el(), video: el(), buttons: {}, hud: lcd() };
  const ctl = S.PhonePad.pad(dom, { deps: { scan: () => Scan, rtc: () => padEnd, prefetchIce: async () => null,
    normalise: (c) => String(c).toUpperCase(), valid: (c) => c.length === 8,
    setSessionUrl: (url) => { relays.push(url); return true; }, privateRelay: () => relays.at(-1) != null,
    swap: async (o) => { swaps.push(o.code); return { ok: false, error: "expired" }; }, acceptInvite: async () => ({ ok: false }) } });
  const scanText = async (text) => {
    await ctl.scan();
    const deliver = onCode; onCode = null;   // NetScan stops itself before it hands the code over
    deliver(text);
    await settlePad();
  };
  await scanText("https://example.test/f1-game/pad#pad=XYZ78923&relay=https%3A%2F%2Fr.example");
  assert.equal(relays.at(-1), "https://r.example", "the relay link selects its relay");
  await scanText("ABCD2345");
  assert.equal(relays.at(-1), null, "a bare code goes back to public signalling");
  assert.deepEqual(swaps, ["XYZ78923", "ABCD2345"]);
  ctl.cancel?.();
});
