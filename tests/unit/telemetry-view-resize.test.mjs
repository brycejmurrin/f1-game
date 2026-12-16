// Telemetry popup ResizeObserver: the chart branch overwrote view.ratio BEFORE the map branch compared it,
// so a DPR / zoom change under unchanged boxes refit the trace charts but left the map canvas at the old
// ratio (soft, or oversized buffers). The ratio change is now read once, first, and both branches use it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function driver(dur = 80, r = 1600, speedKmh = 200) {
  const t0 = 1e12;
  const loc = [], car = [];
  for (let i = 0; i * 0.27 <= dur; i++) {
    const t = i * 0.27, a = (t / dur) * 2 * Math.PI;
    loc.push({ x: 3000 + r * Math.cos(a), y: 4000 + r * Math.sin(a), date: t0 + t * 1000 });
  }
  for (let i = 0; i * 0.1 <= dur; i++) {
    const t = i * 0.1;
    car.push({ t, date: t0 + t * 1000, speed: speedKmh });
  }
  return { loc, car };
}

async function openPopup(drs = 12, s1 = 25, gear = 7, circuitOverlay = false, gapped = false, threeDrivers = false) {
  const dom = makeDom();
  const net = { urls: [], cancels: 0, hang: false };
  const timers = new Map(), frames = new Map(), observers = [], canvases = [];
  let nextId = 0;
  const makeElement = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const node = makeElement(tag);
    node.ownerDocument = dom.document;
    if (tag === "canvas") {
      // per canvas: count its 2D calls, so a test can tell which bitmap a repaint touched
      node._calls = 0;
      const drawing = new Proxy({}, { get: (target, key) => target[key] || (() => { node._calls++; }) });
      node.getContext = () => drawing;
      canvases.push(node);
      node.currentCSSZoom = 2;
      node._rect = { left: 0, top: 0, width: 330, height: 100 };
    }
    if (tag === "dialog") {
      node.showModal = () => { node.open = true; };
      node.close = () => { node.open = false; dom.dispatch(node, { type: "close" }); };
    }
    return node;
  };
  dom.document.createTextNode = (text) => {
    const node = makeElement("text");
    node.nodeType = 3; node.textContent = text;
    return node;
  };
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const drivers = [
    { num: 1, name: "Primary Driver", code: "PRI", color: "ff0000" },
    { num: 2, name: threeDrivers ? "Second Driver" : "Missing Driver", code: threeDrivers ? "SEC" : "MIS", color: "00ff00" },
    { num: 3, name: "Comparison Driver", code: "CMP", color: "0000ff" }
  ];
  const trace = driver(80);
  trace.car.forEach((sample) => Object.assign(sample, { gear, throttle: 80, brake: 0, rpm: 10000, drs }));
  if (gapped) trace.loc = trace.loc.filter((point) => point.date < 1e12 + 24000 || point.date > 1e12 + 32000);
  const meta = { sessionKey: 7, meetingKey: 1, name: "Race", type: "Race", circuit: circuitOverlay ? "Montreal" : "" };
  const context = vm.createContext({
    document: dom.document,
    Tracks: { LIST: [{ id: "montreal", _metaOnly: circuitOverlay }] },
    window: { innerHeight: 800, innerWidth: 600, devicePixelRatio: 1 },
    setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) { const id = ++nextId; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
      observe(node) { (this.targets ||= new Set()).add(node); }
      disconnect() { this.disconnected = true; }
    },
    F1API: {
      placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "),
      sessionDrivers: async () => drivers,
      fastestLap: async () => ({ dateStart: new Date(1e12).toISOString(), lapDuration: 80, lapNumber: 3, s1, s2: 25, s3: 30 }),
      carData: async (_session, num) => num === 2 && !threeDrivers ? [] : trace.car,
      locationData: async (_session, num) => num === 2 && !threeDrivers ? [] : trace.loc,
      stints: async () => [], pits: async () => [],
      OPENF1: "https://openf1.test/v1",
      request: (url) => { net.urls.push(url); return net.hang ? new Promise(() => {}) : Promise.resolve([]); },
      cancelAll: () => { net.cancels++; }
    }
  });
  seedDom(context);
  for (const file of [
    "js/core/mat4.js", "js/ui/cvd-palette.js", "js/ui/track-maps.js", "js/data/tab-utils.js",
    "js/data/telemetry-model.js", "js/data/telemetry-render.js",
    "js/data/telemetry-player.js", "js/data/telemetry-context.js", "js/data/telemetry-replay.js",
    "js/data/telemetry-view.js", "js/data/telemetry.js", "js/data/real-race-script.js"
  ]) {
    let src = readFileSync(file, "utf8");
    if (circuitOverlay && file === "js/ui/track-maps.js") src = src.replace("const TrackMaps", "let TrackMaps");
    vm.runInContext(src, context, { filename: absSrc(file) });
  }
  if (circuitOverlay) vm.runInContext(`
    TrackMaps = { ...TrackMaps,
      drsZones: (track) => track._metaOnly ? [] : [{ a: 0.2, b: 0.3 }],
      corners: (track) => track._metaOnly ? [] : [{ entry: 0.95, exit: 1.1 }],
      cornerSpeed: () => 122,
    };
  `, context);
  const api = vm.runInContext("DataTelemetry", context).create({
    el, clear: (node) => node.replaceChildren(), emptyMsg: (text) => el("div", "dh-empty", text),
    spinner: () => el("div", "dh-spinner"), sel: { sessionKey: 7, meta },
    ensureSession: async () => {}, buildPicker: () => el("div"), invalidateOther() {},
    loadCircuit: async (index) => { context.Tracks.LIST[index]._metaOnly = false; },
    findTeam: () => null, cssColor: (color) => JSON.stringify(color), textColorOn: () => "white", COMPOUND: {}, NO_TELEM_MSG: "No data"
  });
  const body = await api.loadTelemetry();
  dom.byId("datahub").appendChild(body);
  const chips = body.querySelectorAll(".dh-dchip");
  chips.forEach((chip) => chip.click());
  body.querySelector(".dh-livebtn").click();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  for (const [id, fn] of timers) { timers.delete(id); fn(); }
  await Promise.resolve();

  return { popup: dom.document.querySelector(".dh-tpopup"), observers, frames, context, dom, api, net, canvases };
}

test("a DPR change under unchanged boxes refits the map canvas as well as the chart", async () => {
  const { popup, observers, frames, context } = await openPopup();
  assert.ok(popup && popup.open);
  const chart = popup.querySelector(".dh-canvas"), map = popup.querySelector(".dh-canvas.dh-map");
  assert.ok(chart && map);
  assert.notEqual(chart, map, "the popup has a chart and a map canvas");
  const ratio0 = 2;   // zoom 2 x DPR 1
  assert.equal(map.width % ratio0, 0);
  const mw = map.width / ratio0, cw = chart.width / ratio0;
  // Keep both boxes exactly as built so only the ratio differs.
  const mainArea = popup.querySelector(".dh-telem-main"), sideArea = popup.querySelector(".dh-telem-side");
  mainArea._rect = { left: 0, top: 0, width: cw + 32, height: 400 };
  sideArea._rect = { left: 0, top: 0, width: mw + 24, height: 400 };
  assert.ok(observers.length >= 1 && observers[0].cb, "the popup observes its size");
  context.window.devicePixelRatio = 1.5;   // zoom 2 x 1.5 = ratio 3
  observers[0].cb();
  for (const [id, fn] of frames) { frames.delete(id); fn(); }
  assert.equal(chart.width, cw * 3, "the chart refits to the new ratio");
  assert.equal(map.width, mw * 3, "and so does the map canvas");
});

// W23 #6: 2026 car_data has `drs: null` on every sample (no DRS in the 2026
// rules): the popup built a DRS legend toggle, gauge pill and channel anyway.
test("a lap with no DRS values gets no DRS gauge or legend toggle; a lap with them keeps both", async () => {
  // One toggle per channel (compare mode: the both-drivers label button), named by its title.
  const labels = (popup) => popup.querySelectorAll(".dh-legend-item").map((b) => b.title)
    .filter((t) => / for both drivers$/.test(t)).map((t) => t.slice("Show / hide ".length, -" for both drivers".length));
  const none = (await openPopup(null)).popup;
  assert.equal(none.querySelector(".dh-gdrscell"), null, "no DRS pill for 2026");
  assert.equal(labels(none).filter((t) => t === "DRS").length, 0, "no DRS legend toggle");
  assert.ok(labels(none).length > 0, "the other channel toggles are still built");
  const some = (await openPopup(12)).popup;
  assert.ok(some.querySelector(".dh-gdrscell"), "a 2025 lap keeps the pill");
  assert.equal(labels(some).filter((t) => t === "DRS").length, 1);
});

test("a scrollable chart ignores vertical touch scrolling while preserving taps and horizontal scrubs", async () => {
  const { popup, dom } = await openPopup();
  const chart = popup.querySelector(".dh-canvas"), clock = popup.querySelector("[data-chart-time]");
  chart.style.touchAction = "pan-y";
  const touch = (type, clientX, clientY, pointerId = 1) =>
    dom.dispatch(chart, { type, pointerType: "touch", pointerId, clientX, clientY });
  const play = popup.querySelector(".dh-tplay"), start = clock.textContent;
  play.click();
  const playing = play.textContent;
  touch("pointerdown", 165, 50);
  touch("pointermove", 168, 52);
  touch("pointermove", 170, 85);
  touch("pointercancel", 170, 85);
  assert.equal(clock.textContent, start);
  assert.equal(play.textContent, playing);
  touch("pointerdown", 165, 50);
  touch("pointermove", 160, 20);
  touch("pointerup", 100, 28);
  assert.equal(clock.textContent, start, "a vertical gesture stays locked even without pointercancel");
  touch("pointerdown", 165, 50);
  touch("pointermove", 50, 52, 2);
  assert.equal(clock.textContent, start, "a second finger cannot claim the scrub");
  touch("pointermove", 220, 52);
  assert.notEqual(play.textContent, playing);
  assert.notEqual(clock.textContent, start);
  const moved = clock.textContent;
  touch("pointerup", 270, 52);
  const scrubbed = clock.textContent;
  assert.notEqual(scrubbed, moved, "seek to the release position even if the last move was earlier");
  touch("pointerdown", 90, 50);
  assert.equal(clock.textContent, scrubbed);
  touch("pointerup", 91, 50);
  assert.notEqual(clock.textContent, scrubbed, "a tap seeks on release");
});

test("presets replace both drivers' channel selections without moving the scrubber", async () => {
  const { popup, dom } = await openPopup();
  const preset = popup.querySelector("[data-chart-preset]");
  const chart = popup.querySelector(".dh-canvas");
  const summary = popup.querySelector("#dh-telem-summary");
  const choose = (value) => {
    preset.value = value;
    dom.dispatch(preset, { type: "change" });
  };
  const lines = popup.querySelectorAll(".dh-leg-line");
  const active = () => lines.filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.title.split(" ")[4]);
  assert.equal(preset.value, "speed");
  assert.deepEqual(active(), ["SPEED", "SPEED"]);
  const beforeScrub = summary.textContent;
  dom.dispatch(chart, { type: "pointerdown", pointerId: 5, clientX: 165 });
  dom.dispatch(chart, { type: "pointerup", pointerId: 5 });
  const at = summary.textContent;
  assert.notEqual(at, beforeScrub, "scrubbing advances the summary before presets change");
  choose("pedals");
  assert.deepEqual(active(), ["THR", "THR", "BRAKE", "BRAKE"]);
  choose("gears");
  assert.deepEqual(active(), ["GEAR", "GEAR", "RPM", "RPM"]);
  lines[0].click();
  assert.equal(preset.value, "custom");
  assert.deepEqual(active(), ["SPEED", "GEAR", "GEAR", "RPM", "RPM"]);
  choose("all");
  assert.equal(active().length, 12, "six available channels per driver, including DRS");
  choose("speed");
  assert.deepEqual(active(), ["SPEED", "SPEED"]);
  assert.equal(summary.textContent, at);
});

test("three-driver filters restore the previous rows and keep the map and playback controls in sync", async () => {
  const { popup, dom } = await openPopup(12, 25, 7, false, false, true);
  const trigger = popup.querySelector("[data-driver-filter]").querySelector("button");
  const panel = popup.querySelector("[data-driver-panel]");
  const chips = panel.querySelector("[data-driver-list]").querySelectorAll(".dh-codechip");
  const rivals = panel.querySelectorAll("[data-driver-vs]");
  const duel = popup.querySelector("[data-braking-duel]");
  const duelTitle = duel.querySelector("summary");
  const end = duel.querySelectorAll("input")[1];
  end.value = "250";
  duel.open = true;
  const [all, restore] = panel.querySelector("[data-driver-actions]").querySelectorAll("button");
  const layout = popup.querySelector("[data-chart-layout]");
  const map = popup.querySelector("[data-map-mode]"), onboard = popup.querySelector(".dh-onboard");
  const time = popup.querySelector("[data-chart-time]"), rate = popup.querySelector("[data-chart-rate]");
  const rates = popup.querySelector(".dh-trates").querySelectorAll(".dh-ratebtn");
  const pressed = buttons => buttons.map(b => b.getAttribute("aria-pressed"));
  function checkVisibility(expected) {
    assert.deepEqual(pressed(chips), expected);
    assert.deepEqual(pressed(popup.querySelector(".dh-legend").querySelectorAll(".dh-codechip")), expected);
    assert.equal(trigger.textContent, "Drivers " + expected.filter(v => v === "true").length + "/3");
  }
  checkVisibility(["true", "true", "true"]);
  assert.equal(time.getAttribute("data-sector"), "S1");
  rate.value = "2";
  dom.dispatch(rate, { type: "change" });
  assert.deepEqual(pressed(rates), ["false", "true", "false"]);
  rates[2].click();
  assert.equal(rate.value, "4");
  dom.dispatch(popup.querySelector(".dh-delta"), { type: "keydown", key: "End", preventDefault() {} });
  assert.equal(time.getAttribute("data-sector"), "S3");

  map.click();
  onboard.click();
  assert.equal(onboard.getAttribute("aria-pressed"), "true");
  trigger.click();
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(restore.disabled, true);
  chips[0].click();
  checkVisibility(["false", "true", "true"]);
  assert.deepEqual([map.disabled, onboard.disabled, onboard.getAttribute("aria-pressed")], [true, true, "false"]);
  assert.match(map.textContent, /Drivers/);
  assert.deepEqual(rivals.map(b => b.getAttribute("aria-label")), ["Compare PRI with SEC", "Compare PRI with CMP"]);
  rivals[0].click();
  checkVisibility(["true", "true", "false"]);
  assert.deepEqual(pressed(rivals), ["true", "false"]);
  assert.deepEqual([panel.hidden, restore.disabled, map.disabled, onboard.disabled], [true, false, false, false]);
  assert.equal(dom.document.activeElement, trigger);
  assert.equal(layout.getAttribute("aria-pressed"), "true");
  trigger.click();
  rivals[1].click();
  checkVisibility(["true", "false", "true"]);
  assert.deepEqual(pressed(rivals), ["false", "true"]);
  assert.match(duelTitle.textContent, /PRI vs CMP/);
  assert.match(duel.querySelector('[role="status"]').querySelector("p").textContent, /CMP gap/);
  assert.match(popup.querySelector("#dh-telem-summary").textContent, /Braking Zone Duel: PRI vs CMP/);
  assert.equal(end.value, "250");
  assert.equal(duel.open, true);
  trigger.click();
  restore.click();
  assert.match(duelTitle.textContent, /PRI vs SEC/);
  checkVisibility(["false", "true", "true"]);
  assert.deepEqual(pressed(rivals), ["false", "false"]);
  assert.equal(layout.getAttribute("aria-pressed"), "false");
  assert.equal(restore.disabled, true);
  trigger.click();
  rivals[1].click();
  trigger.click();
  all.click();
  checkVisibility(["true", "true", "true"]);
  assert.equal(restore.disabled, true);
  assert.equal(layout.getAttribute("aria-pressed"), "false");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.deepEqual([rate.value, time.textContent, time.getAttribute("data-sector")], ["4", "1:20.00", "S3"]);
});

test("driver picker protects the last visible driver and dismisses without closing telemetry", async () => {
  const { popup, dom } = await openPopup(12, 25, 7, false, false, true);
  const trigger = popup.querySelector("[data-driver-filter]").querySelector("button");
  const panel = popup.querySelector("[data-driver-panel]");
  const chips = panel.querySelectorAll(".dh-codechip");
  const legend = popup.querySelector(".dh-legend").querySelectorAll(".dh-codechip");
  trigger.click();
  chips[0].click();
  chips[1].click();
  for (const button of [chips[2], legend[2]]) {
    assert.equal(button.getAttribute("aria-disabled"), "true");
    button.click();
    assert.equal(button.getAttribute("aria-pressed"), "true");
  }
  assert.equal(trigger.textContent, "Drivers 1/3");
  chips[1].click();
  assert.notEqual(chips[2].getAttribute("aria-disabled"), "true");
  dom.dispatch(chips[1], { type: "keydown", key: "Escape", bubbles: true });
  assert.equal(dom.document.activeElement, trigger);
  assert.equal(panel.hidden, true);
  trigger.click();
  assert.equal(dom.dispatch(popup, { type: "cancel" }), false);
  assert.equal(panel.hidden, true);
  for (const type of ["pointerdown", "focusin"]) {
    trigger.click();
    assert.equal(panel.hidden, false);
    dom.dispatch(popup.querySelector("[data-chart-layout]"), { type, bubbles: true });
    assert.equal(panel.hidden, true);
  }
  assert.equal(popup.open, true);
  assert.equal(trigger.textContent, "Drivers 2/3");
});

test("column-only resizing refits the telemetry map", async () => {
  const { popup, observers, frames } = await openPopup();
  const main = popup.querySelector(".dh-telem-main"), side = popup.querySelector(".dh-telem-side");
  const observer = observers.find(item => item.targets.has(side));
  assert.ok(observer && observer.targets.has(main));
  const map = popup.querySelector(".dh-map");
  main._rect = { width: 392, height: 400, left: 0, top: 0 };
  side._rect = { width: 180, height: 400, left: 0, top: 0 };
  observer.cb([{ target: side }]);
  for (const [id, fn] of frames) { frames.delete(id); fn(); }
  assert.equal(map.width, (180 - 24) * 2);
  assert.equal(map.height, map.width);
  assert.equal(popup.open, true, "arranging playback leaves its native dialog open");
});

test("one map button cycles speed, sector colors and recorded gear", async () => {
  const { popup, context } = await openPopup();
  const [button, ...extra] = popup.querySelectorAll("[data-map-mode]");
  const key = popup.querySelector("[data-map-scale]");
  const map = popup.querySelector(".dh-map");
  assert.equal(extra.length, 0);
  assert.equal(button.textContent, "Map · Speed ↻");
  assert.equal(button.title, "Switch to Sectors");
  assert.equal(key.children[0].children.at(-1).textContent, "200 km/h");
  assert.ok(popup.querySelector(".dh-mapdot[data-reference]"), "the reference dot has a distinct ring");
  vm.runInContext('CvdPalette.set("deutan")', context);

  button.click();
  assert.equal(button.textContent, "Map · Sectors ↻");
  assert.match(map.getAttribute("aria-label"), /sectors/);
  assert.deepEqual([...key.children].map((item) => item.children[0].style.background),
    ["#4aa3ff", "#ddcc77", "#ff9ec8"]);

  button.click();
  assert.equal(button.textContent, "Map · Gears ↻");
  assert.equal(map.getAttribute("aria-label"), "Telemetry track map with driver positions and reference lap recorded gears.");
  assert.deepEqual([...key.children].map((item) => item.children.at(-1).textContent), ["G7"]);

  button.click();
  assert.equal(button.textContent, "Map · Speed ↻");
  assert.match(map.getAttribute("aria-label"), /speed/);
  assert.equal(key.children[0].children[0].textContent, "0 km/h");
  const partial = await openPopup(12, null, null);
  assert.equal(partial.popup.querySelector("[data-map-mode]").hidden, true);
});

test("the map button skips circuit overlays when the GPS lap has a gap", async () => {
  const { popup } = await openPopup(12, 25, 7, true);
  const button = popup.querySelector("[data-map-mode]");
  const map = popup.querySelector(".dh-map");
  const cycle = (control, steps) => Array.from({ length: steps }, () => {
    control.click();
    return control.textContent;
  });

  assert.deepEqual(cycle(button, 3), ["Map · Sectors ↻", "Map · Gears ↻", "Map · Active Aero ↻"]);
  assert.equal(map.getAttribute("aria-label"), "Telemetry track map with driver positions and reference lap game circuit aero zones.");
  button.click();
  assert.equal(button.textContent, "Map · Corner Speed ↻");
  assert.equal(map.getAttribute("aria-label"), "Telemetry track map with driver positions and reference lap estimated corner speed.");
  button.click();
  assert.equal(button.textContent, "Map · Speed ↻");

  const partial = await openPopup(12, 25, 7, true, true);
  assert.deepEqual(cycle(partial.popup.querySelector("[data-map-mode]"), 3), ["Map · Sectors ↻", "Map · Gears ↻", "Map · Speed ↻"]);
});

test("Track View uses the map viewport and keeps playback position through map zoom", async () => {
  const { popup, observers, frames } = await openPopup();
  const toggle = popup.querySelector("[data-track-toggle]");
  const seek = popup.querySelector('input[aria-label="Track playback time"]');
  const map = popup.querySelector(".dh-map");
  const mapFrame = popup.querySelector("[data-track-map-frame]");
  const zoom = popup.querySelector("[data-map-zoom-controls]");
  const reset = zoom.children[1];
  seek.value = "24";
  seek.dispatchEvent({ type: "input" });

  toggle.click();
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  mapFrame._rect = { width: 760, height: 220, left: 0, top: 0 };
  popup.querySelector(".dh-telem-main")._rect = { width: 760, height: 90, left: 0, top: 0 };
  const observer = observers.find(item => item.targets.has(mapFrame));
  assert.ok(observer);
  observer.cb();
  for (const [id, fn] of frames) { frames.delete(id); fn(); }
  assert.deepEqual([map.width, map.height], [1520, 440]);

  zoom.children[2].onclick();
  assert.equal(reset.textContent, "125%");
  assert.equal(mapFrame.hasAttribute("data-map-panned"), true);
  popup.querySelector("[data-map-mode]").click();
  assert.equal(reset.textContent, "125%");
  assert.equal(Number(seek.value), 24);

  toggle.click();
  assert.equal(map.style.transform, "");
  assert.equal(popup.querySelector(".dh-map"), map);
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(Number(seek.value), 24);
  assert.equal(popup.open, true);
});

// #9471: the lap-context panel fetched six requests per lane (one an all-driver `location` window) as the
// popup was built, open or not, and leaving the tab never cancelled them (only lane fetches counted).
test("lap context waits for its panel to open, and leaving the tab cancels a context-only load", async () => {
  const { popup, dom, api, net } = await openPopup();
  const panel = popup.querySelectorAll("details.dh-livecard")[0];
  assert.ok(panel, "the lap-context panel is built");
  assert.deepEqual(net.urls.filter((u) => u.includes("/location?")), [], "no traffic window before the panel opens");
  net.hang = true;
  panel.open = true; dom.dispatch(panel, { type: "toggle" });
  assert.equal(net.urls.filter((u) => u.includes("/location?")).length, 0, "requests start on a microtask");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(net.urls.filter((u) => u.includes("/location?")).length, 1, "opening the panel starts the context load");
  assert.equal(api.closeTelemPopup(true), true, "a pending context load counts as in-flight work");
  assert.equal(net.cancels, 1, "leaving the tab cancels it");
});

// #12553 V1: a legend toggle ran buildBases, which re-rendered the whole track map (and dropped the onboard bitmap)
// and the delta chart, though only the traces read view.visible / visibleC. The offscreen bases are the canvases
// outside the DOM: a toggle may repaint the chart's base only.
test("a legend toggle repaints the trace base only, never the map or delta base", async () => {
  const { popup, canvases } = await openPopup();
  const offscreen = () => canvases.filter((c) => !c.parentNode);
  const touched = () => offscreen().filter((c) => c._calls > 0);
  const buttons = popup.querySelectorAll(".dh-legend-item");
  const line = buttons.find((b) => / \(solid\)$/.test(b.title)), both = buttons.find((b) => / for both drivers$/.test(b.title));
  assert.ok(line && both, "the compare legend has per-driver and both-driver toggles");
  assert.ok(offscreen().length >= 3, "chart, map and delta bases are offscreen");
  for (const button of [line, both, line, both]) {
    canvases.forEach((c) => { c._calls = 0; });
    button.click();
    assert.equal(touched().length, 1, "one offscreen base repainted: the traces (" + button.title + ")");
    assert.ok(canvases.some((c) => c.parentNode && c._calls > 0), "and the visible frame composites again");
  }
});

test("trace, gap and touch controls share one clock and pause on a sample", async () => {
  const { popup, dom, frames } = await openPopup();
  const chart = popup.querySelector(".dh-canvas"), gap = popup.querySelector(".dh-delta");
  const time = popup.querySelector("[data-chart-time]");
  const [prev, next] = popup.querySelector("[data-chart-seek]").querySelectorAll("button");
  assert.equal(time.parentNode.parentNode, popup.querySelector(".dh-transport"));
  assert.equal(prev.getAttribute("aria-label"), "Previous sample");
  assert.equal(next.getAttribute("aria-label"), "Next sample");
  const press = (node, key) => dom.dispatch(node, { type: "keydown", key, preventDefault() {} });
  assert.equal(chart.tabIndex, 0);
  assert.equal(gap.tabIndex, 0);
  prev.click();
  assert.equal(time.textContent, "0:00.00");
  popup.querySelector(".dh-tplay").click();
  assert.equal(frames.size, 1);
  press(chart, "ArrowRight");
  assert.equal(frames.size, 0);
  assert.equal(time.textContent, "0:00.10");
  next.click();
  assert.equal(time.textContent, "0:00.20");
  press(gap, "ArrowLeft");
  assert.equal(time.textContent, "0:00.10");
  press(chart, "End");
  next.click();
  assert.equal(time.textContent, "1:20.00");
  prev.click();
  assert.equal(time.textContent, "1:19.90");
  press(gap, "Home");
  assert.equal(time.textContent, "0:00.00");
});
