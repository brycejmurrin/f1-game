/* phone-pad-page-hunt.test.mjs — hunt #11718 P1-P3 on js/input/phone-pad-page.js (#11722).
 *
 * P1: a pairing that throws (swap/acceptInvite/rtc) ends with a bad status and
 *     CONNECT enabled, never an unhandled rejection.
 * P2: normalisePlace filters by PLACE_IDS, so junk keys can't push the real
 *     entries out of a wheel file (the dead cap and re-check went in #12630).
 * P3: dispose() on a linked pad leaves no timer behind; the export set lost
 *     ARRANGE_MIN_PX and applyLayout (no reader outside the file).
 *
 * Run: node --test tests/unit/phone-pad-page-hunt.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { seedLogGlobal } from "../helpers/seed-log.mjs";
import { read } from "../helpers/root.mjs";

seedLogGlobal();

const load = (rel, name) => eval(read(rel) + ";" + name);
globalThis.NetBytes = load("js/net/bytes.js", "NetBytes");
const NetIce = load("js/net/ice.js", "NetIce");   // transport calls NetIce.create() at eval
const NetTransport = globalThis.NetTransport = load("js/net/transport.js", "NetTransport");
globalThis.NetLoopback = load("js/net/transport-loopback.js", "NetLoopback");
globalThis.NetHandshake = load("js/net/handshake.js", "NetHandshake");
globalThis.TiltRoll = load("js/input/tilt-roll.js", "TiltRoll");
globalThis.PedalTravel = load("js/input/pedal-travel.js", "PedalTravel");
globalThis.TouchButtonActions = load("js/input/touch-button-actions.js", "TouchButtonActions");
globalThis.PhonePadCodec = load("js/input/phone-pad-codec.js", "PhonePadCodec");
globalThis.InputHaptics = load("js/input/haptics.js", "InputHaptics");
globalThis.Dom = load("js/ui/dom.js", "Dom");
const PhonePadPage = globalThis.PhonePadPage = load("js/input/phone-pad-page.js", "PhonePadPage");
const PhonePad = globalThis.PhonePad = load("js/input/phone-pad.js", "PhonePad");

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
function fakeTimers() {
  const q = []; let id = 0;
  const t = {
    setTimeout: (f, ms) => { q.push({ id: ++id, f, ms }); return id; },
    setInterval: (f, ms) => { q.push({ id: ++id, f, ms }); return id; },
    clearTimeout: (i) => { const k = q.findIndex((e) => e.id === i); if (k >= 0) q.splice(k, 1); },
    clearInterval: (i) => t.clearTimeout(i),
    pending: () => q.length,
  };
  return t;
}
const padDom = () => ({ body: fakeEl(), status: fakeEl(), codeIn: fakeEl(), connect: fakeEl(), stopConnect: fakeEl() });
const baseDeps = (more) => ({ prefetchIce: async () => null, normalise: (c) => String(c).toUpperCase(),
  valid: (c) => c.length === 6, ...more });

test("P1: a rejecting swap ends with a bad status, CONNECT enabled, and no unhandled rejection", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  const [padEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) });
  const dom = padDom();
  const ctl = PhonePad.pad(dom, { timers: fakeTimers(), deps: baseDeps({
    rtc: () => padEnd,
    swap: async () => { throw new Error("relay exploded"); },
  }) });
  try {
    const r = await ctl.connect("abc234");
    assert.equal(r.ok, false);
    assert.equal(r.error, "failed");
    assert.match(dom.status.textContent, /Could not start pairing/);
    assert.ok(dom.status.classes.has("bad"), "the status reads as an error");
    assert.equal(dom.connect.disabled, false, "CONNECT is free again");
    assert.equal(dom.connect.hidden, false);
    // The CONNECT tap path never awaits connect(): it must not leak a rejection either.
    dom.codeIn.value = "abc234";
    dom.connect.dispatch("click");
    await new Promise((r2) => setTimeout(r2, 20));
    assert.match(dom.status.textContent, /Could not start pairing/);
    assert.equal(dom.connect.disabled, false);
    assert.deepEqual(unhandled, [], "no unhandled rejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    ctl.dispose();
  }
});

test("P2: 45 junk keys ahead of a real entry keep the real entry", () => {
  const place = {};
  for (let i = 0; i < 45; i++) place["junk" + i] = { x: 1 };
  place.gas = { x: 5 };
  const out = PhonePadPage.normaliseLayout({ place }).place;
  assert.deepEqual(Object.keys(out), ["gas"]);
  assert.equal(out.gas.x, 5);
});

test("#12630: a typed bare code after a #pad=&relay= link drops the private relay", async () => {
  const urls = [];
  const href = "https://example.test/controller.html#pad=OLD234&relay=" + encodeURIComponent("https://relay.example.test");
  const mk = () => PhonePad.pad(padDom(), { href, timers: fakeTimers(), deps: baseDeps({
    privateRelay: () => false,
    setSessionUrl: (u) => { urls.push(u); return true; },
    rtc: () => NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) })[0],
    swap: async () => { throw new Error("stop here"); },
  }) });
  const typed = mk();
  try {
    await typed.connect("abc234");
    assert.deepEqual(urls, [null], "the typed public code clears the link's relay");
  } finally { typed.dispose(); }
  urls.length = 0;
  const same = mk();
  try {
    await same.connect("old234");
    assert.deepEqual(urls, ["https://relay.example.test"], "the link's own code keeps its relay");
  } finally { same.dispose(); }
});

test("P3: dispose() on a linked pad leaves no pending timer and stops the rAF pump", async () => {
  // The heartbeat, connect deadline and redial use the global timers; record the live ones.
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, raf: globalThis.requestAnimationFrame };
  const live = new Set();
  let frames = [];
  globalThis.setTimeout = (f, ms, ...a) => { const h = real.setTimeout(() => { live.delete(h); f(...a); }, ms); live.add(h); return h; };
  globalThis.setInterval = (f, ms, ...a) => { const h = real.setInterval(f, ms, ...a); live.add(h); return h; };
  globalThis.clearTimeout = (h) => { live.delete(h); real.clearTimeout(h); };
  globalThis.clearInterval = (h) => { live.delete(h); real.clearInterval(h); };
  globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
  const [padEnd, hostEnd] = NetTransport.loopback({ latencyMs: 2, rnd: NetTransport.seededRnd(3) });
  padEnd.pump(0); hostEnd.pump(0);
  const timers = fakeTimers();
  const dom = padDom();
  let ctl;
  try {
    ctl = PhonePad.pad(dom, { timers, deps: baseDeps({
      rtc: () => padEnd,
      swap: async (o) => { const ans = await o.reply("OFFER"); return ans ? { ok: true } : { ok: false, error: "reply_failed" }; },
      acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    }) });
    assert.deepEqual(await ctl.connect("abc234"), { ok: true });
    assert.ok(ctl.state().linked, "the pad is linked");
    assert.ok(live.size > 0, "a linked pad runs a timer (heartbeat)");
    assert.ok(frames.length > 0, "a linked pad runs its rAF pump");
    ctl.dispose();
    assert.equal(live.size, 0, "dispose cancels the session: no timer outlives the pad");
    assert.equal(timers.pending(), 0, "no control timer either");
    assert.equal(ctl.state().linked, false);
    const queued = frames; frames = [];
    for (const f of queued) f(0);
    assert.equal(frames.length, 0, "the rAF pump does not re-arm after dispose");
  } finally {
    ctl?.dispose();
    for (const h of live) { real.clearTimeout(h); real.clearInterval(h); }
    Object.assign(globalThis, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout,
      setInterval: real.setInterval, clearInterval: real.clearInterval });
    if (real.raf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = real.raf;
  }
});

test("P3: the export set dropped ARRANGE_MIN_PX and applyLayout", () => {
  const keys = Object.keys(PhonePadPage);
  assert.ok(!keys.includes("ARRANGE_MIN_PX"));
  assert.ok(!keys.includes("applyLayout"));
  assert.equal(keys.length, 17, "19 exports on 07462088, two dropped");
});
