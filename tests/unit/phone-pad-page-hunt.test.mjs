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

// #13015: WebKit fires lostpointercapture when a second finger takes the only capture slot.
function liveEl(rect) {
  const listeners = {}, classes = new Set();
  const el = {
    isConnected: true, hidden: false, textContent: "", value: "", disabled: false, dataset: {}, style: {}, children: [], attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    appendChild(n) { this.children.push(n); n.parentNode = this; return n; },
    contains(n) { return n === this || this.children.includes(n); },
    setPointerCapture() {},
    getClientRects() { return this.isConnected ? [{}] : []; },
    getBoundingClientRect() { return rect || { left: 0, top: 0, right: 160, bottom: 80, width: 160, height: 80, x: 0, y: 0 }; },
    addEventListener(t, f) { (listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { const a = listeners[t]; if (!a) return; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); },
    dispatch(t, ev) {
      const e = Object.assign({ type: t, cancelable: true, pointerId: 1, pointerType: "touch", button: 0, target: el,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; } }, ev);
      for (const f of listeners[t] || []) f(e);
      return e;
    },
    focus() {},
  };
  el.classList = {
    add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
    toggle: (c, on) => { const next = on === undefined ? !classes.has(c) : !!on; if (next) classes.add(c); else classes.delete(c); return next; },
  };
  return el;
}
function edgeKeys(sent) {
  return sent.filter((m) => m.c === "event").map((m) => PhonePadCodec.decodeEvent(m.data)).filter((e) => e && e.t === "ev").map((e) => e.k);
}
async function linkedPad(extra, fn) {
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = { innerWidth: 800, innerHeight: 400, addEventListener() {}, removeEventListener() {} };
  globalThis.document = liveEl();
  globalThis.document.visibilityState = "visible";
  const sent = [];
  const cb = {};
  const transport = {
    status: "open", sent,
    onMessage(f) { cb.message = f; }, onOpen() {}, onClose(f) { cb.close = f; },
    send(c, data) { sent.push({ c, data }); return true; }, pump() { return 0; },
    close() { this.status = "closed"; cb.close?.("local"); },
  };
  const ctl = PhonePad.pad({ body: liveEl(), ...extra }, { deps: {
    rtc: () => transport, prefetchIce: async () => null, normalise: (c) => c, valid: () => true, privateRelay: () => false,
    setSessionUrl: () => true,
    acceptInvite: async () => ({ ok: true, code: "ANSWER" }),
    swap: async (o) => { await o.reply("OFFER"); return { ok: true }; },
  } });
  try {
    assert.deepEqual(await ctl.connect("ABC234"), { ok: true });
    await fn(sent);
  } finally {
    ctl.dispose();
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
}
function arrangeGas() {
  const stage = liveEl(), gas = liveEl(), body = liveEl();
  gas.textContent = "Gas";
  const api = PhonePadPage.layout({ body, stage, arrange: { gas } });
  api.arrange(true);
  const send = (type, x, id = 1) => stage.dispatch(type, { target: gas, pointerId: id, clientX: x, clientY: 50 });
  return { stage, gas, api, send };
}

test("#13015: two fingers in MOVE & SIZE keep the translate when the first capture is stolen", () => {
  const { gas, api, send } = arrangeGas();
  send("pointerdown", 100, 1);
  send("pointermove", 180, 1);
  assert.equal(gas.style.translate, "10vw 0vh");
  send("pointerdown", 200, 2);
  send("lostpointercapture", 100, 1);
  assert.equal(gas.style.translate, "10vw 0vh", "the steal does not restore the pre-drag layout");
  assert.equal(gas.style.scale, "", "the remaining finger leaves pinch mode");
  send("pointermove", 280, 2);
  assert.equal(gas.style.translate, "20vw 0vh", "the second pointer still drags");
  send("pointerup", 280, 2);
  assert.equal(api.get().place.gas.x, 20, "pointerup still commits");
});

test("#13015: a lone lostpointercapture no longer restores a MOVE & SIZE drag", () => {
  const { stage, gas, send } = arrangeGas();
  send("pointerdown", 100);
  send("pointermove", 180);
  assert.equal(gas.style.translate, "10vw 0vh");
  send("lostpointercapture", 180);
  assert.equal(gas.style.translate, "10vw 0vh", "the stage is still on screen, so the drag stays");
  send("pointermove", 260);
  assert.equal(gas.style.translate, "20vw 0vh", "that finger is still down");
  send("pointercancel", 260);
  assert.equal(gas.style.translate, "", "pointercancel still restores the pre-drag layout");
  send("pointerdown", 100);
  send("pointermove", 180);
  stage.isConnected = false;
  send("lostpointercapture", 180);
  assert.equal(gas.style.translate, "", "a capture loss after the stage is gone still cancels");
});

test("#13015: a flick still shifts after lostpointercapture, and pointercancel does not", async () => {
  const strip = liveEl(), body = liveEl();
  body.dataset.shifts = "flick";
  await linkedPad({ body, shiftFlick: strip }, async (sent) => {
    const send = (type, y) => strip.dispatch(type, { pointerId: 3, clientX: 50, clientY: y });
    send("pointerdown", 50);
    send("lostpointercapture", 50);
    assert.deepEqual(edgeKeys(sent), [], "the steal drops nothing");
    assert.equal(strip.classList.contains("on"), true);
    send("pointerup", 74);
    assert.deepEqual(edgeKeys(sent), ["shiftDown"], "dy 24 still shifts on the later pointerup");
    send("pointerdown", 50);
    send("pointercancel", 100);
    assert.deepEqual(edgeKeys(sent), ["shiftDown"], "pointercancel still shifts nothing");
    assert.equal(strip.classList.contains("on"), false);
    strip.isConnected = false;
    send("pointerdown", 50);
    send("lostpointercapture", 50);
    assert.equal(strip.classList.contains("on"), false, "a strip that is gone still ends the flick");
  });
});

test("#13015: the utility panel stays open through a capture steal and pointercancel still closes it", async () => {
  const trigger = liveEl({ left: 200, top: 200, right: 260, bottom: 248, width: 60, height: 48, x: 200, y: 200 });
  const panel = liveEl({ left: 130, top: 125, right: 330, bottom: 195, width: 200, height: 70, x: 130, y: 125 });
  panel.hidden = true;
  const camera = liveEl({ left: 130, top: 147, right: 190, bottom: 195, width: 60, height: 48, x: 130, y: 147 });
  await linkedPad({ utility: { trigger, panel, choices: { camera, look: liveEl(), radio: liveEl() } } }, async (sent) => {
    const pointer = (type, x, y) => trigger.dispatch(type, { pointerId: 4, clientX: x, clientY: y });
    pointer("pointerdown", 222, 220);
    assert.equal(panel.hidden, false);
    pointer("lostpointercapture", 222, 220);
    assert.equal(panel.hidden, false, "the steal leaves the panel open");
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    pointer("pointerup", 150, 170);
    assert.deepEqual(edgeKeys(sent), ["camera"], "the same finger can still pick");
    assert.equal(panel.hidden, true);
    pointer("pointerdown", 222, 220);
    pointer("pointercancel", 222, 220);
    assert.equal(panel.hidden, true, "pointercancel still closes the panel");
    trigger.isConnected = false;
    pointer("pointerdown", 222, 220);
    assert.equal(panel.hidden, false);
    pointer("lostpointercapture", 222, 220);
    assert.equal(panel.hidden, true, "a trigger that is gone still closes the panel");
  });
});
