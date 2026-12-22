// #10292 telemetry replay lifecycle and caches:
// T2 dispose clears the lane's _replayRedraw closure (it held the canvas and DOM alive);
// T1 a pan or zoom at a fixed t reuses the cached trails (trailAt is recomputed only when t, trail or geometry change);
// T3 the Silverstone geometry is fetched and built once per page, and a failed fetch is retried.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";

const GEOMETRY = JSON.parse(readFileSync("assets/telemetry/silverstone.json", "utf8"));
const START = Date.parse("2023-07-08T15:14:00Z");

function harness({ fetch } = {}) {
  const dom = makeDom();
  const ctx = vm.createContext({
    document: dom.document, Date, Math, Number, Promise, Map, Set, Error, JSON, Array, Object, String,
    window: { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 },
    performance: { now: () => 0 },
    setTimeout: () => 0, clearTimeout() {},
    AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } },
    Path2D: class { moveTo() {} lineTo() {} closePath() {} addPath() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "", color: "#eee" }),
    DataTabUtils: { canvasRatio: () => 1 },
    Dom: { paintPressed() {} },
    fetch: fetch || (() => new Promise(() => {})),
  });
  for (const file of ["js/core/mat4.js", "js/data/telemetry-model.js", "js/data/telemetry-replay.js"]) {
    vm.runInContext(readFileSync(file, "utf8"), ctx, { filename: absSrc(file) });
  }
  ctx.el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    if (tag === "select") {
      node.options = [];
      const append = node.appendChild.bind(node);
      node.appendChild = (child) => { node.options.push(child); return append(child); };
    }
    if (tag === "canvas") {
      Object.defineProperty(node, "clientWidth", { get: () => node._rect.width });
      Object.defineProperty(node, "clientHeight", { get: () => 320 });
      node.getContext = () => canvasCtx();
      node._rect = { left: 0, top: 0, right: 320, bottom: 320, width: 320, height: 320 };
      node.setPointerCapture = () => {}; node.releasePointerCapture = () => {}; node.hasPointerCapture = () => false;
    }
    return node;
  };
  return { dom, ctx };
}

function lane(num, extra = {}) {
  return {
    d: { num, name: "Driver " + num },
    lap: { dateStart: new Date(START).toISOString(), lapDuration: 10, s1: 3, s2: 3, s3: 4 },
    loc: Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: i, date: START + i * 1000 })),
    car: [{ t: 0, date: START, speed: 100 }],
    ...extra,
  };
}

function create(h, laps) {
  h.ctx.view = { playing: false, cursorT: 5, tMax: 10, rate: 1, primary: laps[0], laps, laneCols: laps.map((_, i) => i), hasDrs: false };
  const replay = vm.runInContext("DataTelemetryReplay.create(view, { el, cssColor: color => String(color) }, { pauseAnim() {}, paintFrame() {} })", h.ctx);
  h.dom.document.body.appendChild(replay.element);
  return replay;
}

test("#10292 T2: dispose removes the lane's _replayRedraw closure", () => {
  const h = harness(), laps = [lane(1), lane(2)];
  const replay = create(h, laps);
  assert.ok(laps.every((l) => typeof l._replayRedraw === "function"), "create wires the redraw ping");
  replay.dispose();
  assert.ok(laps.every((l) => !("_replayRedraw" in l)), "after dispose the lane has no _replayRedraw");
});

test("#10292 T2: dispose leaves a newer replay's closure in place", () => {
  const h = harness(), laps = [lane(1)];
  const first = create(h, laps), second = create(h, laps);
  const newer = laps[0]._replayRedraw;
  first.dispose();
  assert.equal(laps[0]._replayRedraw, newer, "only this instance's closure is cleared");
  second.dispose();
  assert.ok(!("_replayRedraw" in laps[0]));
});

test("#10292 T1: pan and zoom at a fixed t do not recompute trails", () => {
  const h = harness();
  let reads = 0;
  const one = lane(1), loc = one.loc;
  Object.defineProperty(one, "loc", { get: () => { reads++; return loc; } }); // position() reads lane.loc once per point
  const replay = create(h, [one]);
  const canvas = replay.element.querySelector("canvas");
  replay.resize();
  reads = 0;
  replay.draw(true);
  assert.equal(reads, 1, "a force redraw at the same t locates the car only, not its trail");
  const gestures = replay.element.querySelectorAll("button").find((b) => b.textContent === "MOVE MAP");
  h.dom.dispatch(gestures, { type: "click" });
  reads = 0;
  h.dom.dispatch(canvas, { type: "pointerdown", pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
  for (let i = 1; i <= 5; i++) h.dom.dispatch(canvas, { type: "pointermove", pointerId: 1, clientX: 100 + i * 10, clientY: 100 });
  h.dom.dispatch(canvas, { type: "keydown", key: "ArrowLeft", preventDefault() {} });
  h.dom.dispatch(canvas, { type: "keydown", key: "+", preventDefault() {} });
  assert.equal(reads, 7, "7 view-transform redraws: one position each, no trail rebuild");
  h.ctx.view.cursorT = 6;
  reads = 0;
  replay.draw(true);
  assert.ok(reads > 2, "a new t rebuilds the trail");
  replay.dispose();
});

test("#10292 T1: geometry arriving at a fixed t rebuilds the cached trails", async () => {
  let release;
  const h = harness({ fetch: () => new Promise((r) => { release = () => r({ ok: true, json: async () => structuredClone(GEOMETRY) }); }) });
  const lap = { dateStart: new Date(START).toISOString(), lapDuration: 9, s1: 3, s2: 3, s3: 3 };
  const one = lane(1, { circuit: "Silverstone", nativeCar: Array.from({ length: 21 }, (_, i) => ({ date: START + (i - 1) * 500, speed: 100 + i })) });
  let reads = 0;
  Object.defineProperty(one, "lap", { get: () => { reads++; return lap; } });
  const replay = create(h, [one]);
  replay.resize();
  replay.draw(true);
  reads = 0;
  release();
  await new Promise((r) => setImmediate(r));
  const onLoad = reads;
  reads = 0;
  replay.draw(true);
  assert.ok(onLoad > reads + 15, `the geometry load redraw rebuilds the trail (${onLoad} lap reads vs ${reads} for a plain redraw)`);
  replay.dispose();
});

test("#10292 T3: two create() calls fetch the geometry once", async () => {
  let fetches = 0;
  const h = harness({ fetch: () => { fetches++; return Promise.resolve({ ok: true, json: async () => structuredClone(GEOMETRY) }); } });
  const silverstone = () => lane(1, { circuit: "Silverstone" });
  const a = create(h, [silverstone()]), b = create(h, [silverstone()]);
  await new Promise((r) => setImmediate(r));
  const c = create(h, [silverstone()]);
  await new Promise((r) => setImmediate(r));
  assert.equal(fetches, 1, "concurrent and later creates share one fetch");
  [a, b, c].forEach((r) => r.dispose());
});

test("#10292 T3: a failed geometry fetch is retried by the next create()", async () => {
  let fetches = 0;
  const h = harness({ fetch: () => { fetches++; return fetches === 1 ? Promise.reject(new Error("offline")) : Promise.resolve({ ok: true, json: async () => structuredClone(GEOMETRY) }); } });
  const silverstone = () => lane(1, { circuit: "Silverstone" });
  const a = create(h, [silverstone()]);
  await new Promise((r) => setImmediate(r));
  assert.ok(a.element.querySelectorAll("p").some((n) => /Width-aware replay unavailable/.test(n.textContent)), "the failure falls back to feed positions");
  const b = create(h, [silverstone()]), c = create(h, [silverstone()]);
  await new Promise((r) => setImmediate(r));
  assert.equal(fetches, 2, "the failure cleared the memo; the retry is shared");
  [a, b, c].forEach((r) => r.dispose());
});

test("replay measures the gap at the reference distance and clamps it at the reference finish", () => {
  const h = harness();
  const laps = [
    lane(1, { d: { code: "PRI" }, cum: { t: [0, 10], d: [0, 500] } }),
    lane(2, { d: { code: "CMP" }, cum: { t: [0, 12], d: [0, 500] } }),
  ];
  const replay = create(h, laps);
  h.ctx.view.tMax = 12;
  replay.resize();
  const gaps = () => replay.element.querySelectorAll("[data-replay-gap]").map(n => n.textContent);
  assert.deepEqual(gaps(), ["PRI REF", "CMP +1.00s"]);
  h.ctx.view.cursorT = 11;
  replay.draw(true);
  assert.deepEqual(gaps(), ["PRI REF", "CMP +2.00s"]);
  replay.dispose();
});

test("overlapping replay markers show one count on the main map and keep the followed trail on top", () => {
  const h = harness(), laps = Array.from({ length: 6 }, (_, i) => lane(i + 1));
  // At 5 s all six overlap. At 6 s only the first five overlap.
  laps[5].loc[6].x += 10;
  const replay = create(h, laps), ctx = canvasCtx(), badges = [], trails = [];
  replay.element.querySelector("canvas").getContext = () => ctx;
  ctx.fillText = text => { if (text.startsWith("×")) badges.push(text); };
  ctx.stroke = () => { if (ctx.strokeStyle.startsWith("lane")) trails.push(ctx.strokeStyle); };
  h.ctx.view.laneCols = laps.map((_, i) => "lane" + i);
  replay.resize();
  assert.deepEqual(badges, ["×6"]);
  assert.equal(trails[5], "lane0");
  h.ctx.view.cursorT = 6;
  replay.draw(true);
  assert.deepEqual(badges, ["×6", "×5"]);
  trails.length = 0;
  replay.element.querySelectorAll("[data-replay-gap]")[5].click();
  assert.equal(trails[5], "lane5");
  assert.deepEqual(badges, ["×6", "×5"], "an isolated followed car has no count");
  replay.dispose();
});

test("replay gap buttons and Follow select share one driver without changing the reference or clock", () => {
  const h = harness(), loaded = [];
  h.ctx.DataTelemetryContext = { ensure: l => loaded.push(l.d.num) };
  const laps = Array.from({ length: 6 }, (_, i) => lane(i + 1, { sessionKey: 123, car: [{ t: 5, date: START + 5000, speed: 100, throttle: 50 + i, brake: 0 }] }));
  const replay = create(h, laps), box = replay.element;
  const select = name => box.querySelectorAll("select").find(s => s.getAttribute("aria-label") === name);
  const gaps = box.querySelectorAll("[data-replay-gap]");
  const current = () => gaps.filter(b => b.getAttribute("aria-current") === "true");
  replay.resize();
  assert.deepEqual(gaps.map(gap => gap.getAttribute("data-inputs")), laps.map((_, i) => "T " + (50 + i) + "%  B 0%"));
  assert.deepEqual(current(), [gaps[0]]);
  select("View").value = "overview";
  h.dom.dispatch(select("View"), { type: "change" });
  assert.deepEqual(current(), []);
  select("Zoom").value = "80";
  h.dom.dispatch(select("Zoom"), { type: "change" });
  assert.equal(gaps[5].getAttribute("aria-label"), "Follow Driver 6");
  gaps[5].click();
  assert.deepEqual(current(), [gaps[5]]);
  assert.equal(select("Follow").value, "5");
  assert.equal(select("View").value, "follow");
  assert.equal(select("Zoom").value, "80");
  assert.equal(h.ctx.view.cursorT, 5);
  assert.equal(h.ctx.view.primary, laps[0]);
  select("Follow").value = "2";
  h.dom.dispatch(select("Follow"), { type: "change" });
  assert.deepEqual(current(), [gaps[2]]);
  assert.deepEqual(loaded, [6, 3]);
  replay.dispose();
});

test("multi-lap replay follows one driver on the map and drops stale and post-finish inputs", () => {
  const h = harness(), ctx = canvasCtx(), labels = [];
  const laps = Array.from({ length: 6 }, (_, i) => lane(i + 1, {
    car: [5, 10].map(t => ({ t, date: START + t * 1000, speed: 200 + i, gear: 5, throttle: 70 + i, brake: 0 }))
  }));
  const replay = create(h, laps), box = replay.element;
  const canvas = box.querySelector("canvas"), buttons = box.querySelectorAll("[data-replay-gap]");
  canvas._rect.width = 850;
  canvas.getContext = () => ctx;
  ctx.fillText = label => { if (label.startsWith("#")) labels.push(label); };
  const overlay = box.querySelectorAll("select").find(s => s.getAttribute("aria-label") === "Telemetry");
  overlay.value = "both";
  replay.resize();
  assert.deepEqual(labels.splice(0), ["#1 · 200 km/h · G5"]);
  buttons[5].click();
  assert.deepEqual(labels.splice(0), ["#6 · 205 km/h · G5"]);
  for (const [t, fresh] of [[6.5, true], [6.51, false], [10, true], [10.01, false]]) {
    h.ctx.view.cursorT = t;
    replay.draw(true);
    assert.deepEqual(labels.splice(0), [fresh ? "#6 · 205 km/h · G5" : "#6 · — · —"]);
    assert.deepEqual(buttons.map(b => b.getAttribute("data-inputs")), laps.map((_, i) => fresh ? "T " + (70 + i) + "%  B 0%" : "T —  B —"));
  }
  h.ctx.view.cursorT = 5;
  for (const [value, expected] of [["gear", ["#6 · G5"]], ["inputs", ["#6"]], ["off", []]]) {
    overlay.value = value;
    h.dom.dispatch(overlay, { type: "change" });
    assert.deepEqual(labels.splice(0), expected);
    assert.equal(buttons[5].getAttribute("data-inputs"), value === "inputs" ? "T 75%  B 0%" : "");
  }
  replay.dispose();
});

test("missing reference positions leave the next driver followable and preserve both timing readouts", () => {
  const h = harness(), replay = create(h, [lane(1, { loc: [] }), lane(2)]);
  replay.resize();
  const [first, second] = replay.element.querySelectorAll("[data-replay-gap]");
  assert.equal(first.disabled, true);
  h.dom.dispatch(first, { type: "click" });
  assert.equal(first.getAttribute("aria-current"), "false");
  assert.equal(second.getAttribute("aria-current"), "true");
  assert.equal(first.textContent, "#1 REF");
  assert.equal(second.textContent, "#2 —");
  replay.dispose();
});

test("insufficient Silverstone coverage with no feed positions keeps timing and disables map actions", async () => {
  const h = harness({ fetch: async () => ({ ok: true, json: async () => structuredClone(GEOMETRY) }) });
  const replay = create(h, [lane(1, { circuit: "Silverstone", loc: [] })]);
  await new Promise(resolve => setImmediate(resolve));
  const box = replay.element;
  const empty = box.querySelector("[data-replay-empty]");
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, "Position unavailable for this lap");
  assert.equal(box.querySelector("[data-replay-source]").textContent, "Timing only");
  assert.equal(box.querySelector("[data-replay-gap]").disabled, true);
  assert.equal(box.querySelector("[data-replay-gap]").getAttribute("aria-current"), "false");
  assert.equal(box.querySelectorAll("button").find(b => b.textContent === "MOVE MAP").disabled, true);
  assert.equal(box.querySelectorAll("select").find(s => s.getAttribute("aria-label") === "Zoom").disabled, true);
  assert.ok(!box.querySelector("input").disabled);
  assert.ok(!box.querySelectorAll("button").find(b => b.textContent === "PLAY").disabled);
  replay.dispose();
});

test("Replay options return focus on Done or Escape and dismiss on outside actions", () => {
  const h = harness(), replay = create(h, [lane(1)]);
  const box = replay.element, panel = box.querySelector("[data-replay-options]");
  const toggle = box.querySelector('[aria-controls="dh-replay-options"]'), done = panel.querySelector("button");
  const field = panel.querySelector("select"), seek = box.querySelector("input");
  assert.equal(panel.hidden, true);
  toggle.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(h.dom.document.activeElement, done);
  assert.equal(done.textContent, "Done");
  done.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(h.dom.document.activeElement, toggle);
  toggle.click();
  h.dom.dispatch(field, { type: "focusin", bubbles: true });
  assert.equal(panel.hidden, false);
  const escape = { type: "keydown", key: "Escape", bubbles: true };
  h.dom.dispatch(field, escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(panel.hidden, true);
  assert.equal(h.dom.document.activeElement, toggle);
  for (const type of ["pointerdown", "focusin"]) {
    toggle.click();
    seek.focus();
    h.dom.dispatch(seek, { type, bubbles: true });
    assert.equal(panel.hidden, true);
    assert.equal(h.dom.document.activeElement, seek);
  }
  toggle.click();
  replay.dispose();
  assert.equal(panel.hidden, true);
  assert.equal(box._listeners.get("cancel").length, 0);
});

test("#11166 m3: a pad-B cancel at the expanded popup closes it and puts the replay back", () => {
  const h = harness(), base = h.ctx.el;
  // mini-dom has no <dialog> or replaceWith; give the nodes the few members the popup drives.
  h.ctx.el = (tag, cls, text) => {
    const node = base(tag, cls, text);
    node.replaceWith = (other) => { const p = node.parentNode; if (!p) return; p.insertBefore(other, node); p.removeChild(node); };
    if (tag === "dialog") {
      // mini-dom dispatches in registration order only. Model the capture phase
      // separately so failing to intercept cancel would close the owning dialog.
      const listen = node.addEventListener, remove = node.removeEventListener;
      let capture;
      node.addEventListener = (type, fn, first) => {
        if (type === "cancel" && first) capture = fn;
        else listen(type, fn);
      };
      node.removeEventListener = (type, fn, first) => {
        if (type === "cancel" && first && capture === fn) capture = null;
        else remove(type, fn);
      };
      node.back = () => {
        let stopped = false;
        const ev = { type: "cancel", target: node, cancelable: true,
          preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { stopped = true; } };
        capture?.(ev);
        if (!stopped) node.dispatchEvent(ev);
        assert.equal(ev.defaultPrevented, true);
      };
      node.open = false;
      node.showModal = () => { node.open = true; };
      node.close = () => { if (!node.open) return; node.open = false; node.dispatchEvent({ type: "close" }); };
    }
    return node;
  };
  const replay = create(h, [lane(1)]);
  const expand = replay.element.querySelectorAll("button").find((b) => b.textContent === "EXPAND");
  expand.click();
  const popup = h.dom.document.body.querySelector("dialog");
  assert.ok(popup && popup.open, "EXPAND opens the popup");
  const toggle = popup.querySelector('[aria-controls="dh-replay-options"]');
  toggle.click();
  popup.back();
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(h.dom.document.activeElement, toggle);
  assert.equal(popup.open, true, "first cancel closes only Options");
  popup.back();
  assert.equal(popup.open, false, "the cancel closes the popup");
  assert.ok(!popup.parentNode, "the popup leaves the document");
  assert.equal(expand.hidden, false, "the replay is back in its card");
  replay.dispose();
});

test("#11563 X3-6: a lane with lapDuration null never reads finished", () => {
  const h = harness();
  const timed = lane(1), open = lane(2);
  open.lap = { ...open.lap, lapDuration: null };
  const replay = create(h, [timed, open]);
  h.ctx.view.cursorT = 12;
  replay.resize();
  replay.draw(true);
  const text = replay.element.querySelectorAll(".dh-livecard").flatMap((card) => [...card.children].map((p) => p.textContent)).join("\n");
  assert.match(text, /sample [\d.]+ s old · finished/, "the timed lane past its 10 s duration reads finished");
  assert.equal((text.match(/finished/g) || []).length, 1, "the null-duration lane's label lacks finished");
  replay.dispose();
});

test("#11834 B1a: a 60 Hz clock with ±0.5 ms jitter draws on every second tick", () => {
  const h = harness();
  let clock = 1000, draws = 0;
  h.ctx.performance = { now: () => clock };
  const replay = create(h, [lane(1)]);
  const canvas = replay.element.querySelector("canvas"), getContext = canvas.getContext;
  canvas.getContext = (kind) => { draws++; return getContext(kind); };
  replay.resize();
  h.ctx.view.playing = true;
  replay.draw(true);                                 // the play click's forced draw
  const drawn = [];
  for (let tick = 1; tick <= 120; tick++) {
    clock += 16.7 + (tick % 3 === 0 ? 0.5 : tick % 3 === 1 ? -0.5 : 0) * (tick % 2 ? 1 : -1);
    const before = draws;
    replay.draw();
    drawn.push(draws > before);
  }
  assert.deepEqual(drawn, drawn.map((_, i) => i % 2 === 1), "ticks 2, 4, 6 … draw; 1, 3, 5 … skip");
  replay.dispose();
});

test("#11834 B1b: a playing frame neither rebuilds trails per tick nor re-reads the theme", () => {
  const h = harness();
  let clock = 0, styleReads = 0, reads = 0;
  h.ctx.performance = { now: () => clock };
  h.ctx.getComputedStyle = () => ({ getPropertyValue: () => { styleReads++; return ""; }, color: "#eee" });
  const one = lane(1), loc = one.loc;
  Object.defineProperty(one, "loc", { get: () => { reads++; return loc; } });
  const replay = create(h, [one]);
  replay.resize();
  h.ctx.view.playing = true;
  h.ctx.view.cursorT = 5;
  replay.draw(true);
  styleReads = 0; reads = 0;
  for (let n = 1; n <= 5; n++) { clock += 33.4; h.ctx.view.cursorT = 5 + n * 0.0167; replay.draw(); }
  assert.equal(styleReads, 0, "throttled playing draws reuse the resolved palette");
  assert.equal(reads, 5, "inside one 0.1 s trail step each draw locates the car only");
  clock += 33.4; h.ctx.view.cursorT = 5.2; reads = 0;
  replay.draw();
  assert.ok(reads > 2, "the next 0.1 s step rebuilds the trail");
  replay.dispose();
});

test("#11971 R4: a theme change during playback drops the cached palette; dispose removes the listeners", () => {
  const h = harness();
  let clock = 0, text = "#eeeeee";
  const log = [], mqListeners = new Set(), observers = [];
  h.ctx.performance = { now: () => clock };
  h.ctx.getComputedStyle = () => ({ getPropertyValue: (k) => (k === "--text" ? text : ""), color: "#eee" });
  h.ctx.window.matchMedia = () => ({ matches: false, addEventListener: (t, fn) => mqListeners.add(fn), removeEventListener: (t, fn) => mqListeners.delete(fn) });
  h.ctx.MutationObserver = class {
    constructor(fn) { this.fn = fn; this.live = false; observers.push(this); }
    observe(node, opts) { this.live = true; this.node = node; this.opts = opts; }
    disconnect() { this.live = false; }
  };
  const replay = create(h, [lane(1)]);
  const canvas = replay.element.querySelector("canvas");
  canvas.getContext = () => canvasCtx({ log });
  replay.resize();
  h.ctx.view.playing = true;
  replay.draw(true);
  const fills = () => log.filter(([k]) => k === "fillStyle").map(([, v]) => v);
  assert.ok(fills().includes("#eeeeee"), "the first paint uses the dark ink");
  assert.equal(mqListeners.size, 1, "an OS scheme listener is wired");
  const mo = observers.find((o) => o.live);
  assert.ok(mo && mo.node === h.dom.document.documentElement && mo.opts.attributeFilter.includes("data-ui-theme"), ":root data-ui-theme is observed");

  // The app's Light switch: --text changes, :root's data-ui-theme mutates.
  text = "#111111";
  mo.fn([{ attributeName: "data-ui-theme" }]);
  log.length = 0; clock += 40;
  replay.draw(false);
  assert.ok(fills().includes("#111111") && !fills().includes("#eeeeee"), `a playing draw(false) paints the new ink (${fills()})`);

  // An OS change under SYSTEM does the same.
  text = "#222222";
  for (const fn of mqListeners) fn({ matches: true });
  log.length = 0; clock += 40;
  replay.draw(false);
  assert.ok(fills().includes("#222222"), "the OS scheme change is picked up too");

  replay.dispose();
  assert.equal(mqListeners.size, 0, "dispose removes the matchMedia listener");
  assert.ok(observers.every((o) => !o.live), "dispose disconnects the :root observer");
});

// #12912 Track Replay road band off Silverstone: a circuit with no width-aware geometry file drew only the
// feed's centre line ("track width unavailable for this circuit"). The replay now strokes the feed line at the
// game circuit's own width (TrackDefs baseHW, metres), scaled into feed units by lap length over lengthKm.
// Pins: every OpenF1 venue name the Data Hub serves resolves to a game circuit with a width (Yas Marina →
// abudhabi first), feedBand's maths, and a Yas Marina lap drawing the band, not a bare line.

const BAND_START = Date.parse("2025-12-07T13:14:00Z");
// OpenF1 circuit_short_name values, 2023-2026 meetings (real-race-script.js alias table, checked 2026-11-10).
const VENUES = ["Sakhir", "Jeddah", "Melbourne", "Baku", "Miami", "Imola", "Monte Carlo", "Catalunya", "Montreal", "Spielberg",
  "Silverstone", "Hungaroring", "Spa-Francorchamps", "Zandvoort", "Monza", "Singapore", "Suzuka", "Lusail", "Austin",
  "Mexico City", "Interlagos", "Las Vegas", "Yas Marina Circuit", "Shanghai", "Madring", "Kuala Lumpur"];

function bandHarness(log) {
  const dom = makeDom();
  const ctx = vm.createContext({
    document: dom.document, Date, Math, Number, Promise, Map, Set, Error, JSON, Array, Object, String,
    window: { devicePixelRatio: 1, innerWidth: 852, innerHeight: 393 },
    performance: { now: () => 0 },
    setTimeout: () => 0, clearTimeout() {},
    Path2D: class { moveTo() {} lineTo() {} closePath() {} addPath() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "", color: "#eee" }),
    DataTabUtils: { canvasRatio: () => 1 },
    Dom: { paintPressed() {} },
    fetch: () => { throw new Error("no geometry fetch off Silverstone"); },
  });
  for (const file of ["js/core/mat4.js", "js/track/circuit-meta.js", "js/data/telemetry-model.js", "js/data/telemetry-replay.js", "js/data/real-race-script.js"]) {
    vm.runInContext(readFileSync(file, "utf8"), ctx, { filename: absSrc(file) });
  }
  ctx.el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    if (tag === "select") {
      node.options = [];
      const append = node.appendChild.bind(node);
      node.appendChild = (child) => { node.options.push(child); return append(child); };
    }
    if (tag === "canvas") {
      Object.defineProperty(node, "clientWidth", { get: () => 320 });
      Object.defineProperty(node, "clientHeight", { get: () => 320 });
      node.getContext = () => canvasCtx({ log });
      node._rect = { left: 0, top: 0, right: 320, bottom: 320, width: 320, height: 320 };
      node.setPointerCapture = () => {}; node.releasePointerCapture = () => {}; node.hasPointerCapture = () => false;
    }
    return node;
  };
  return { dom, ctx, defs: ctx.window.TrackDefs, trackIdFor: vm.runInContext("DataRealRaceScript.trackIdFor", ctx), replay: vm.runInContext("DataTelemetryReplay", ctx) };
}

// A circular lap `km` long in OpenF1 feed units (10 per metre), one fix per 0.25 s.
function ring(km, unit = 10, n = 360) {
  const r = km * 1000 * unit / (2 * Math.PI);
  return Array.from({ length: n + 1 }, (_, i) => ({ x: r * Math.cos(2 * Math.PI * i / n), y: r * Math.sin(2 * Math.PI * i / n), date: BAND_START + i * 250 }));
}

test("#12912: every OpenF1 venue resolves to a game circuit with a width; Yas Marina is abudhabi", () => {
  const { defs, trackIdFor } = bandHarness();
  const missing = VENUES.filter((name) => {
    const def = defs.find((t) => t.id === trackIdFor({ circuit_short_name: name }, defs, { exact: true }));
    return !(def && def.baseHW > 0 && def.lengthKm > 0);
  });
  assert.deepEqual(missing, [], "venues with no game-circuit width fall back to the bare line");
  assert.equal(trackIdFor({ circuit_short_name: "Yas Marina Circuit", country_name: "United Arab Emirates" }, defs, { exact: true }), "abudhabi");
});

test("#12912: feedBand scales the game half-width into feed units by lap length", () => {
  const { defs, replay } = bandHarness();
  const yas = defs.find((t) => t.id === "abudhabi");
  const band = replay.feedBand(ring(yas.lengthKm), yas);
  assert.ok(Math.abs(band.unit - 10) < 0.01, `10 feed units per metre (${band.unit})`);
  assert.ok(Math.abs(band.width - 2 * yas.baseHW * 10) < 0.5, `width = 2·baseHW metres in feed units (${band.width})`);
  assert.equal(band.id, "abudhabi");
  // A lap with a gap spanning half the ring: the gapped segment is not counted as track.
  const gapped = ring(yas.lengthKm).map((p, i) => i > 180 ? { ...p, date: p.date + 5000 } : p);
  assert.ok(replay.feedBand(gapped, yas).unit < band.unit, "a >1.5 s gap is skipped, not bridged");
  assert.equal(replay.feedBand(ring(yas.lengthKm), null), null, "no game circuit, no band");
  // Production shapes (Tracks.LIST): no baseHW. A hydrated def averages its per-point hw (points[i][3]);
  // an unhydrated stub throws on `points` and falls back to the boot meta in TrackDefs.
  const hydrated = { id: "abudhabi", name: "ABU DHABI", lengthKm: yas.lengthKm, points: [[0, 0, 0, 7, 0], [1, 0, 1, 9, 0]] };
  assert.ok(Math.abs(replay.feedBand(ring(yas.lengthKm), hydrated).width - 160) < 0.5, "hydrated def: mean per-point hw 8 m");
  const stub = { id: "abudhabi", name: "ABU DHABI", lengthKm: yas.lengthKm, get points() { throw new Error("no path"); } };
  assert.ok(Math.abs(replay.feedBand(ring(yas.lengthKm), stub).width - 2 * yas.baseHW * 10) < 0.5, "meta stub: TrackDefs baseHW");
  assert.equal(replay.feedBand(ring(yas.lengthKm).slice(0, 10), yas), null, "too few fixes, no band");
  assert.equal(replay.feedBand(ring(yas.lengthKm, 0.01), yas), null, "an implausible scale keeps the line");
  assert.equal(replay.feedBand(ring(yas.lengthKm / 2), yas), null, "half a lap (5 units/m) keeps the line, not a half-width band");
  assert.equal(replay.feedBand(ring(yas.lengthKm * 2), yas), null, "two laps (20 units/m) keeps the line");
});

test("#12912: a Yas Marina lap draws the road band at the circuit's width, not a bare line", () => {
  const log = [];
  const h = bandHarness(log);
  const yas = h.defs.find((t) => t.id === "abudhabi");
  const lane = (num) => ({
    d: { num, name: "Driver " + num }, circuit: "Yas Marina Circuit",
    lap: { dateStart: new Date(BAND_START).toISOString(), lapDuration: 90, s1: 30, s2: 30, s3: 30 },
    loc: ring(yas.lengthKm), car: [{ t: 0, date: BAND_START, speed: 200 }],
  });
  const laps = [lane(1), lane(4)];
  h.ctx.view = { playing: false, cursorT: 20, tMax: 90, rate: 1, primary: laps[0], laps, laneCols: [0, 1], hasDrs: false,
    track: { id: yas.id, name: yas.name, lengthKm: yas.lengthKm, points: [[0, 0, 0, yas.baseHW, 0], [1, 0, 1, yas.baseHW, 0]] } };
  const replay = vm.runInContext("DataTelemetryReplay.create(view, { el, cssColor: color => String(color) }, { pauseAnim() {}, paintFrame() {} })", h.ctx);
  h.dom.document.body.appendChild(replay.element);
  replay.resize();
  const note = replay.element.querySelectorAll("p").find((p) => p.className === "dh-live-sub" && p.textContent.includes("Lap clocks"));
  assert.equal(note.textContent.split(" Lap clocks")[0], "Feed-position replay · road width from the game's ABU DHABI circuit (16 m, approximate).");
  const widths = log.filter(([k]) => k === "lineWidth").map(([, v]) => v);
  assert.ok(widths.some((v) => Math.abs(v - 160) < 1), `the band strokes at 16 m = 160 feed units (${widths.slice(0, 6)})`);
  // #12995 full-width road: ink edges just outside ±width/2, then an opaque surface at the band width, then a faint,
  // thin dashed centre guide — not a 14% wash under a bright centre line.
  const surface = log.findIndex(([k, v], i) => k === "lineWidth" && Math.abs(v - 160) < 1 && log[i - 1]?.[0] === "strokeStyle" && log[i - 1][1] === "#111");
  assert.ok(surface > 0, "the road surface is stroked opaque (surface colour) at the band width");
  const edges = log.slice(0, surface).findLast(([k]) => k === "lineWidth")[1];
  assert.ok(edges > 160 && edges < 180, `edge lines sit just outside the band (${edges})`);
  assert.ok(!log.some(([k, v]) => k === "globalAlpha" && v === .14), "no 14% wash");
  const guide = log.slice(surface).findIndex(([k, v]) => k === "globalAlpha" && v === .35);
  const guideWidth = log.slice(surface, surface + guide).findLast(([k]) => k === "lineWidth")[1];
  assert.ok(guide > 0 && guideWidth < edges - 160, `the centre line is a faint guide thinner than an edge (${guideWidth})`);
  replay.dispose();

  // Same lap with no game circuit: the old line-only fallback and its note.
  const bare = bandHarness([]);
  bare.ctx.view = { ...h.ctx.view, track: null };
  const plain = vm.runInContext("DataTelemetryReplay.create(view, { el, cssColor: color => String(color) }, { pauseAnim() {}, paintFrame() {} })", bare.ctx);
  const plainNote = plain.element.querySelectorAll("p").find((p) => p.className === "dh-live-sub" && p.textContent.includes("Lap clocks"));
  assert.equal(plainNote.textContent.split(" Lap clocks")[0], "Feed-position replay · track width unavailable for this circuit.");
  plain.dispose();
});

// #12995 heading-up follow: the Follow car view rotates so the followed car drives UP the panel, anchored below centre
// in portrait; a stopped car holds its heading; overview stays north-up; text is drawn unrotated; a drag follows the finger.
// The recorder tracks the canvas transform, so `at(name)` reads the matrix in force when that call was made.
function matrixCtx() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [], calls = [];
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const ops = {
    save: () => stack.push(m), restore: () => { m = stack.pop() || m; },
    setTransform: (a, b, c, d, e, f) => { m = [a, b, c, d, e, f]; },
    translate: (x, y) => { m = mul(m, [1, 0, 0, 1, x, y]); }, scale: (x, y) => { m = mul(m, [x, 0, 0, y, 0, 0]); },
    rotate: (r) => { m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]); },
  };
  const store = {};
  const ctx = new Proxy({}, {
    get: (_, k) => k in store ? store[k] : (...args) => { calls.push({ name: k, m, args }); ops[k]?.(...args); },
    set: (_, k, v) => { store[k] = v; return true; },
  });
  return { ctx, calls, clear: () => { calls.length = 0; } };
}
const screenOf = (m, x = 0, y = 0) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const linear = (m, x, y) => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];

function headingReplay({ width = 180, loc } = {}) {
  const h = harness(), one = lane(1, loc ? { loc } : { loc: Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: 0, date: START + i * 1000 })) });
  const replay = create(h, [one]), canvas = replay.element.querySelector("canvas"), rec = matrixCtx();
  canvas._rect.width = width; canvas._rect.right = width;
  canvas.getContext = () => rec.ctx;
  replay.resize();
  // The first arc of a draw is the followed car on the main map (the inset draws after it).
  const car = () => rec.calls.find((c) => c.name === "arc").m;
  const redraw = () => { rec.clear(); replay.draw(true); return car(); };
  return { h, replay, canvas, rec, car, redraw };
}

test("#12995: Follow car is heading-up — an eastbound car drives up the panel, below centre in portrait", () => {
  const { replay, redraw } = headingReplay();
  const m = redraw(), [x, y] = screenOf(m), [ex, ey] = linear(m, 1, 0);
  assert.ok(ey < 0 && Math.abs(ex) < 1e-6 * Math.abs(ey), `east (+x map) renders straight up the canvas (${ex}, ${ey})`);
  assert.ok(Math.abs(x - 90) < 1e-6, `the car is centred across (${x})`);
  assert.ok(y > 320 / 2 + 40, `the car sits below centre in portrait 180×320 (${y})`);
  replay.dispose();
});

test("#12995: heading tracks every sample, holds when stopped, and overview stays north-up", () => {
  // East for 4 s, then north for 3 s, then parked.
  const loc = Array.from({ length: 11 }, (_, i) => ({ x: Math.min(i, 4) * 10, y: Math.min(Math.max(i - 4, 0), 3) * 10, date: START + i * 1000 }));
  const { h, replay, redraw, rec } = headingReplay({ loc });
  const up = (m, dx, dy) => { const [sx, sy] = linear(m, dx, dy); return sy < 0 && Math.abs(sx) < 1e-6 * Math.abs(sy); };
  h.ctx.view.cursorT = 2;
  assert.ok(up(redraw(), 1, 0), "t=2: eastbound points up");
  h.ctx.view.cursorT = 5.5;
  assert.ok(up(redraw(), 0, 1), "t=5.5: northbound points up");
  h.ctx.view.cursorT = 9;
  assert.ok(up(redraw(), 0, 1), "t=9: parked, the last heading (north) is held");
  // Text and badges are never drawn rotated.
  assert.ok(rec.calls.filter((c) => c.name === "fillText").every((c) => c.m[1] === 0 && c.m[2] === 0), "fillText runs unrotated");
  const box = replay.element, view = box.querySelectorAll("select").find((s) => s.getAttribute("aria-label") === "View");
  view.value = "overview"; h.dom.dispatch(view, { type: "change" });
  const m = redraw();
  assert.ok(m[1] === 0 && m[2] === 0 && m[3] < 0, "overview is the unrotated north-up map");
  replay.dispose();
});

test("#12995: drag-pan follows the finger while rotated; + zooms and 0 recentres", () => {
  const { h, replay, canvas, redraw } = headingReplay();
  const home = screenOf(redraw());
  const gestures = replay.element.querySelectorAll("button").find((b) => b.textContent === "MOVE MAP");
  h.dom.dispatch(gestures, { type: "click" });
  h.dom.dispatch(canvas, { type: "pointerdown", pointerId: 1, pointerType: "touch", clientX: 50, clientY: 50 });
  h.dom.dispatch(canvas, { type: "pointermove", pointerId: 1, clientX: 80, clientY: 30 });
  const dragged = screenOf(redraw());
  assert.ok(Math.abs(dragged[0] - home[0] - 30) < 1e-6 && Math.abs(dragged[1] - home[1] + 20) < 1e-6,
    `the car moves with the finger (+30, −20): ${dragged.map((v, i) => (v - home[i]).toFixed(3))}`);
  h.dom.dispatch(canvas, { type: "keydown", key: "ArrowUp", preventDefault() {} });
  const keyed = screenOf(redraw());
  assert.ok(Math.abs(keyed[0] - dragged[0]) < 1e-6 && Math.abs(keyed[1] - dragged[1] - 30) < 1e-6, "ArrowUp looks up the screen (map slides down)");
  const before = Math.hypot(...linear(redraw(), 1, 0));
  h.dom.dispatch(canvas, { type: "keydown", key: "+", preventDefault() {} });
  assert.ok(Math.hypot(...linear(redraw(), 1, 0)) > before * 1.2, "+ zooms in");
  h.dom.dispatch(canvas, { type: "keydown", key: "0", preventDefault() {} });
  const reset = screenOf(redraw());
  assert.ok(Math.abs(reset[0] - home[0]) < 1e-6 && Math.abs(reset[1] - home[1]) < 1e-6, "0 recentres the car at its anchor");
  replay.dispose();
});

test("#12995: landscape anchors the car a little low; a jittering parked car keeps its heading; play/pause never jumps", () => {
  const wide = headingReplay({ width: 850 });
  const [, y] = screenOf(wide.redraw());
  assert.ok(y > 160 && y < 0.7 * 320, `landscape 850×320: slightly below centre, not the portrait 70% (${y})`);
  wide.replay.dispose();
  // East for 4 s, then parked with ±0.01-unit feed jitter for the rest of the lap. With no band, one "metre" is
  // extent/1400 = 0.029 units here, so the jitter is ~0.4 m: under the 2 m stop threshold.
  const loc = Array.from({ length: 41 }, (_, i) => ({ x: Math.min(i, 16) * 2.5 + (i > 16 ? (i % 2 ? .01 : -.01) : 0), y: i > 16 ? (i % 3 - 1) * .01 : 0, date: START + i * 250 }));
  const { h, replay, redraw } = headingReplay({ loc });
  // Within 0.01 rad: the last moving window straddles the stop and catches a jitter sample or two.
  const east = (m) => { const [sx, sy] = linear(m, 1, 0); return sy < 0 && Math.abs(sx) < .01 * Math.abs(sy); };
  for (const t of [9, 7.3, 8.6]) { h.ctx.view.cursorT = t; const m = redraw(); assert.ok(east(m), `parked at t=${t}: heading held east (${linear(m, 1, 0)})`); }
  // Same t, paused vs playing: one formula, so the rotation is identical.
  h.ctx.view.cursorT = 3.95;
  const paused = redraw(); h.ctx.view.playing = true; const playing = redraw();
  assert.deepEqual(playing.map((v) => +v.toFixed(9)), paused.map((v) => +v.toFixed(9)), "play/pause at one t draws the same frame");
  replay.dispose();
});

// #13140 m1: a main-thread stall between two frames is not playback time. A 5 s gap advances the cursor by at
// most MAX_STEP × rate, so it neither jumps ahead nor wraps the lap.
test("#13140 m1: playback clamps the frame step after a stall", () => {
  const frames = [], listeners = [];
  const ctx = vm.createContext({
    Math, Number, Object, Array, String,
    document: { hidden: false, addEventListener: (type, fn) => listeners.push([type, fn]), removeEventListener() {} },
    requestAnimationFrame: (fn) => frames.push(fn),
    cancelAnimationFrame() {},
  });
  for (const file of ["js/core/mat4.js", "js/data/telemetry-model.js", "js/data/telemetry-player.js"]) {
    vm.runInContext(readFileSync(file, "utf8"), ctx, { filename: absSrc(file) });
  }
  const Player = vm.runInContext("DataTelemetryPlayer", ctx);
  let paints = 0;
  const player = Player.create({ el: () => ({}) }, {});
  // paintFrame reads only the view: an open replay takes the frame and skips the charts.
  const view = { playing: false, cursorT: 2, tMax: 10, rate: 2, laps: [], replay: { element: { hidden: false }, draw() { paints++; } } };
  player.playAnim(view);
  const tick = (ts) => frames.shift()(ts);
  tick(1000);                                   // first frame only starts the clock
  assert.equal(view.cursorT, 2);
  tick(6000);                                   // 5 s stall
  const moved = view.cursorT - 2;
  assert.ok(moved > 0 && moved <= Player.MAX_STEP * view.rate + 1e-9, `cursor moved ${moved} s after a 5 s stall`);
  tick(6016);                                   // a normal frame still advances at the play rate
  assert.ok(Math.abs(view.cursorT - (2 + moved + 0.016 * view.rate)) < 1e-9);
  assert.ok(paints >= 2, "each advanced frame paints");
  player.pauseAnim(view);
});

// #13447 the stored circuit trace: read after the replay opens, one refit, never a lane.
const TRACE_SEASON = 2024, TRACE_START = Date.parse("2024-07-08T15:14:00Z");
const tick = () => new Promise((r) => setImmediate(r));
function storedHarness({ list, count = 40, circuit = "Sakhir", start = TRACE_START, fetch } = {}) {
  const h = harness({ fetch }), asked = [], strokes = [];
  h.ctx.Path2D = class { constructor() { this.pts = []; } moveTo(...p) { this.pts.push(p); } lineTo(...p) { this.pts.push(p); } closePath() {} addPath() {} };
  if (list) h.ctx.DataTraceStore = { list: (year) => { asked.push(year); return list(year); } };
  const feed = GEOMETRY.center.map((p) => [Math.round(p[0] * 10 + 500), Math.round(p[1] * 10 - 300)]);
  const part = feed.slice(0, count);   // a part lap: it does not fit the road alone
  const one = lane(1, { circuit, lap: { dateStart: new Date(start).toISOString(), lapDuration: 10, s1: 3, s2: 3, s3: 4 },
    loc: part.map(([x, y], i) => ({ x, y, date: start + i * 10000 / part.length })), car: [{ t: 0, date: start, speed: 100 }] });
  h.ctx.view = { playing: false, cursorT: 5, tMax: 10, rate: 1, primary: one, laps: [one], laneCols: [0], hasDrs: false,
    track: { id: "x", name: "X", lengthKm: 5.8, points: GEOMETRY.center.map((p) => [p[0], 0, p[1], 8, 0]) } };
  const replay = vm.runInContext("DataTelemetryReplay.create(view, { el, cssColor: color => String(color) }, { pauseAnim() {}, paintFrame() {} })", h.ctx);
  h.dom.document.body.appendChild(replay.element);
  const ctx = canvasCtx();
  replay.element.querySelector("canvas").getContext = () => ctx;
  let draws = 0;
  ctx.clearRect = (x, y, w) => { if (w === 320) { draws++; strokes.length = 0; } };
  ctx.stroke = (p) => { if (p) strokes.push(p.pts); };
  ctx.arc = (...a) => strokes.push(a);
  replay.resize();
  const note = () => replay.element.querySelectorAll("p").map((p) => p.textContent).join("|");
  const said = { saved: "Road fitted with the circuit trace saved on this device", feedOnly: "Feed-position replay",
    loading: "Loading Silverstone geometry", failed: "Width-aware replay unavailable. Circuit centreline registered" };
  return { h, replay, asked, one, row: { trace: feed }, draws: () => draws, drawn: () => JSON.stringify(strokes), note,
    says: () => Object.keys(said).filter((k) => note().split(said[k]).length > 1),
    source: () => replay.element.querySelector("[data-replay-source]").textContent };
}
const record = (row, extra) => ({ v: 1, year: TRACE_SEASON, key: "Sakhir", row, ...extra });

test("#13447: nothing stored, no store or a failing store draws as before", async () => {
  const base = storedHarness();
  const want = [base.drawn(), base.note(), base.source(), base.draws()];
  assert.equal(base.source(), "Feed positions", "the part lap alone has no registered road");
  for (const list of [() => Promise.resolve([]), () => Promise.reject(new Error("no db"))]) {
    const s = storedHarness({ list });
    await tick();
    assert.deepEqual(s.asked, [TRACE_SEASON], "the season on screen is asked for once");
    assert.deepEqual([s.drawn(), s.note(), s.source(), s.draws()], want);
    s.replay.dispose();
  }
  base.replay.dispose();
});

test("#13447: the stored row arriving after open refits and redraws once", async () => {
  let give; const later = new Promise((r) => { give = r; });
  const s = storedHarness({ list: () => later });
  const before = s.drawn(), draws = s.draws(), loc = JSON.stringify(s.one.loc);
  assert.deepEqual(s.says(), ["feedOnly"]);
  give([record(s.row)]);
  await tick();
  assert.equal(s.draws(), draws + 1, "one redraw");
  assert.notEqual(s.drawn(), before);
  assert.equal(s.source(), "Registered centreline");
  assert.deepEqual(s.says(), ["saved"]);
  assert.equal(JSON.stringify(s.one.loc), loc, "the lap keeps its own positions");
  assert.equal(s.h.ctx.view.laps.length, 1, "the trace is not a lane");
  await tick();
  assert.equal(s.draws(), draws + 1);
  s.replay.dispose();
});

test("#13447: a replay disposed before the row arrives draws nothing", async () => {
  let give; const later = new Promise((r) => { give = r; });
  const s = storedHarness({ list: () => later });
  const draws = s.draws(), note = s.note();
  s.replay.dispose();
  give([record(s.row)]);
  await tick();
  assert.equal(s.draws(), draws);
  assert.equal(s.note(), note);
});

test("#13447: a row of another season or circuit, or one that does not fit, is not used", async () => {
  const line = { trace: Array.from({ length: 240 }, (_, i) => [i * 200, 0]) };
  for (const make of [(row) => record(row, { year: 2023 }), (row) => record(row, { key: "Bahrain Grand Prix" }), () => record(line)]) {
    let give; const later = new Promise((r) => { give = r; });
    const s = storedHarness({ list: () => later });
    const before = [s.drawn(), s.note(), s.draws()];
    give([make(s.row)]);
    await tick();
    assert.deepEqual([s.drawn(), s.note(), s.draws()], before);
    s.replay.dispose();
  }
});

test("#13447: Silverstone keeps its own geometry; the stored road shows only when that fails", async () => {
  const silverstone = { circuit: "Silverstone", count: GEOMETRY.center.length };
  for (const rowFirst of [true, false]) for (const ok of [true, false]) {
    let give, settle; const later = new Promise((r) => { give = r; });
    const s = storedHarness({ ...silverstone, list: () => later,
      fetch: () => new Promise((res, rej) => { settle = () => ok ? res({ ok: true, json: async () => structuredClone(GEOMETRY) }) : rej(new Error("offline")); }) });
    const row = () => give([record(s.row, { key: "Silverstone" })]);
    for (const step of rowFirst ? [row, settle] : [settle, row]) {
      step();
      await tick();
      if (rowFirst && step === row) assert.deepEqual([s.source(), s.says()], ["Registered centreline", ["loading"]], "the row does not end the wait");
    }
    assert.deepEqual([s.source(), s.says()], ok ? ["Measured GPS", []] : ["Registered centreline", ["saved", "failed"]]);
    s.replay.dispose();
  }
});
