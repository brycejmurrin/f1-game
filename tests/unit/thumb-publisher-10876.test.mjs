// #10876 G067 / G080. Closing the thumb trainer must cancel the inner place frame and the
// pedal-chart frame, and put the PEDALS button's name back. The overlay publisher must
// expire a silent peer even when __apex has not loaded, before tick() returns.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { ROOT } from "../helpers/root.mjs";

const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("close cancels the inner place frame and the chart frame, and restores the PEDALS name (#10876 G067)", () => {
  const dom = makeDom();
  const live = new Map();
  let n = 0;
  const sb = {
    Math, Object, Array, Map, Set, JSON, Promise, String, Number,
    document: dom.document, devicePixelRatio: 1, innerWidth: 852, innerHeight: 393,
    Log: { info() {}, warn() {} },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: (fn) => { const id = ++n; live.set(id, fn); return id; },
    cancelAnimationFrame: (id) => { live.delete(id); },
    setTimeout: () => 0, clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: () => "", fontSize: "15px" }),
    Input: { reset() {}, touchLevels: () => ({ brake: 0, gas: 0, left: 0, right: 0 }) },
  };
  sb.window = sb;
  const proto = Object.getPrototypeOf(dom.document.createElement("canvas"));
  if (!proto.getContext) proto.getContext = () => null;
  vm.runInNewContext(src("js/ui/thumb-trainer.js"), sb, { filename: absSrc("js/ui/thumb-trainer.js") });
  const TT = vm.runInNewContext("ThumbTrainer", sb);
  const session = TT.open({ getSteerMode: () => "buttons" });
  assert.equal(live.size, 1, "open queues one frame, the outer half of place()");
  const outer = live.values().next().value;
  live.clear();
  outer();
  assert.equal(live.size, 1, "the outer frame queues the inner place() frame");
  const view = dom.byId("tt-view");
  view.click();
  assert.equal(view.getAttribute("aria-label"), "Timing drill", "the explorer names the button for the way back");
  assert.equal(live.size, 2, "the inner place frame and the chart frame are both still queued");
  session.close();
  assert.equal(live.size, 0, "close cancels the inner place frame and the chart frame");
  assert.equal(view.textContent, "PEDALS");
  assert.equal(view.getAttribute("aria-label"), "Pedal explorer", "close puts the button's name back with its text");
  assert.equal(dom.byId("thumb-trainer").hidden, true);
});

function bus() {
  const open = new Set();
  class FakeChannel {
    constructor(name) { this.name = name; this.onmessage = null; open.add(this); }
    postMessage(data) {
      const copy = JSON.parse(JSON.stringify(data));
      for (const ch of open) if (ch !== this && ch.name === this.name && ch.onmessage) ch.onmessage({ data: copy });
    }
    close() { open.delete(this); }
  }
  return { FakeChannel };
}

function timers() {
  const live = new Map();
  let n = 0;
  return {
    live,
    setInterval: (fn) => { live.set(++n, fn); return n; },
    clearInterval: (id) => live.delete(id),
  };
}

function loadPublisher() {
  const ctx = vm.createContext({
    Object, Array, String, Number, Math, JSON, Map, Set, Date, Promise,
    Log: { info() {}, warn() {} }, setInterval() { return 0; }, clearInterval() {},
  });
  for (const file of ["js/race/broadcast.js", "js/overlay/feed.js", "js/overlay/bridge.js", "js/overlay/publisher.js"]) {
    vm.runInContext(src(file), ctx, { filename: absSrc(file) });
  }
  return { Bridge: vm.runInContext("OverlayBridge", ctx), Pub: vm.runInContext("OverlayPublisher", ctx) };
}

test("publisher tick expires a silent overlay when __apex has not loaded (#10876 G080)", () => {
  const { FakeChannel } = bus();
  const { Bridge, Pub } = loadPublisher();
  let t = 0;
  const peers = [];
  const host = Bridge.host({ BroadcastChannel: FakeChannel, now: () => t, onPeers: (n) => peers.push(n) });
  Bridge.subscribe(() => {}, { BroadcastChannel: FakeChannel, timers: timers(), id: "ov-dead" });
  const pub = Pub.start({
    bridge: host, apex: () => null, document: null, teams: [], timers: timers(),
  });
  t = Bridge.PEER_TTL_MS + 1;
  const patch = pub.tick();
  assert.equal(patch, null, "no frame is built without __apex");
  assert.deepEqual(peers, [1, 0], "the silent peer expires on the tick, before the __apex return");
  assert.equal(host.peers(), 0);
  pub.stop();
});
