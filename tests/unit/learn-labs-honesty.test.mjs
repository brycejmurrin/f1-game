// #11025: standalone learn/ lab honesty regressions (G399–G403, G406).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";

const cursor = () => "";

function loadLesson(id, extra = {}) {
  const path = new URL(`../../learn/${id}/lab.js`, import.meta.url);
  let lesson;
  vm.runInNewContext(readFileSync(path, "utf8"), {
    LearnSandbox: {cursor, mount(value) { lesson = value; }},
    LearnAppearance: {drill() {}},
    localStorage: {getItem: () => null},
    ...extra,
  }, {filename: fileURLToPath(path)});
  return lesson;
}

function assertPresetLegal(lesson, preset) {
  const state = {...preset[1]};
  for (const control of lesson.controls) {
    if (control.when && !control.when(state)) continue;
    if (!(control.id in state)) continue;
    const value = state[control.id];
    if (control.options) {
      assert.ok(control.options.some(([option]) => String(option) === String(value)),
        `${preset[0]} ${control.id}=${value}`);
    } else {
      const num = Number(value);
      assert.ok(num >= control.min && num <= control.max, `${preset[0]} ${control.id}`);
      const steps = (num - control.min) / control.step;
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-8, `${preset[0]} ${control.id} step`);
    }
  }
}

function bootSandbox(dom) {
  dom.document.createElementNS = (ns, tag) => dom.document.createElement(tag);
  dom.document.createTextNode = text => {
    const node = {nodeType: 3, textContent: String(text), nodeValue: String(text), children: [], parentNode: null};
    node.appendChild = () => node;
    return node;
  };
  dom.document.hidden = false;
  const media = () => ({matches: false, addEventListener() {}});
  const ctx = {
    document: dom.document,
    window: {addEventListener() {}, matchMedia: media},
    localStorage: {getItem: () => null, setItem() {}},
    matchMedia: media,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    LearnAppearance: {mount() {}, drill() {}},
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  ctx.exports = ctx;
  const replayPath = new URL("../../learn/replay.js", import.meta.url);
  const sandboxPath = new URL("../../learn/sandbox.js", import.meta.url);
  vm.runInNewContext(`${readFileSync(replayPath, "utf8")}\nexports.LearnReplay = LearnReplay;`, ctx, {filename: fileURLToPath(replayPath)});
  vm.runInNewContext(`${readFileSync(sandboxPath, "utf8")}\nexports.LearnSandbox = LearnSandbox;`, ctx, {filename: fileURLToPath(sandboxPath)});
  return ctx;
}

// Boots the real learn/aero/lab.js against a mini DOM, the real LearnReplay and the real PhysicsConsts.
function bootAero({reduced = false} = {}) {
  const dom = makeDom();
  const doc = dom.document;
  const section = {straight: {value: "straight", checked: true}, corner: {value: "corner", checked: false}};
  const sectionState = {on: "corner"};
  const settings = dom.byId("aero-settings");
  const origQuery = doc.querySelector.bind(doc);
  doc.querySelector = sel => {
    if (sel === "input[name=section]:checked") return section[sectionState.on];
    if (sel === "input[name=section][value=corner]") return section.corner;
    if (sel === ".settings") return settings;
    if (sel === "main") return dom.byId("main");
    return origQuery(sel);
  };
  doc.hidden = false;
  doc.createElementNS = (ns, tag) => doc.createElement(tag);
  const paints = {clear: 0};
  const rafs = [];
  const cancelled = [];
  const observers = [];
  const gctx = new Proxy({}, {
    get(target, key) {
      if (key === "clearRect") return () => { paints.clear++; };
      if (key === "createLinearGradient") return () => ({addColorStop() {}});
      if (key in target) return target[key];
      return () => {};
    },
    set(target, key, value) { target[key] = value; return true; },
  });
  const flow = dom.byId("flow");
  flow.getContext = () => gctx;
  Object.defineProperties(flow, {clientWidth: {value: 600}, clientHeight: {value: 200}});
  flow.getBoundingClientRect = () => ({left: 0, top: 0, width: 600, height: 200});
  const range = (id, min, max, value) => { const el = dom.byId(id); el.min = String(min); el.max = String(max); el.value = String(value); return el; };
  range("gap", 5, 45, 10);
  range("offset", -4, 4, 0);
  range("flow-speed", 70, 100, 80);
  dom.byId("direction").value = "left";
  dom.byId("aero-zone").value = "normal";
  dom.byId("aero-enabled").checked = true;
  const appearance = {cb: null, mount(cb) { appearance.cb = cb; cb(reduced); }, drill() {}};
  const consts = {};
  const ctx = {
    document: doc, window: consts, PhysicsConsts: undefined, LearnAppearance: appearance,
    getComputedStyle: () => ({backgroundColor: "#111", color: "#eee"}),
    requestAnimationFrame: fn => { rafs.push(fn); return rafs.length; },
    cancelAnimationFrame: id => { cancelled.push(id); },
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe(el) { this.el = el; } disconnect() {} },
    Path2D: class { moveTo() {} lineTo() {} },
    matchMedia: () => ({matches: false, addEventListener() {}}),
    localStorage: {getItem: () => null, setItem() {}},
  };
  consts.addEventListener = () => {};
  consts.devicePixelRatio = 1;
  consts.frameElement = null;
  vm.runInNewContext(readFileSync(new URL("../../js/physics/consts.js", import.meta.url), "utf8"), ctx, {filename: fileURLToPath(new URL("../../js/physics/consts.js", import.meta.url))});
  ctx.PhysicsConsts = consts.PhysicsConsts;
  const replayPath = new URL("../../learn/replay.js", import.meta.url);
  vm.runInNewContext(`${readFileSync(replayPath, "utf8")}\nglobalThis.LearnReplay = LearnReplay;`, ctx, {filename: fileURLToPath(replayPath)});
  const labPath = new URL("../../learn/aero/lab.js", import.meta.url);
  vm.runInNewContext(readFileSync(labPath, "utf8"), ctx, {filename: fileURLToPath(labPath)});
  const replayHost = dom.byId("corner-replay");
  const slider = replayHost.querySelector("input");
  return {dom, paints, rafs, cancelled, observers, replayHost, slider, motion: dom.byId("motion"), flow, section, sectionState};
}

test("G399 stint finish fuel does not read runs out at 0 kg", () => {
  const stint = loadLesson("stint");
  const stint0 = Object.fromEntries(stint.controls.map(c => [c.id, c.value]));
  const fuel = stint.evaluate({...stint0, fuel: 64.6, savingLaps: 4}).metrics.find(r => r[0] === "Fuel at finish")[1];
  assert.equal(fuel, "0.000 kg · Sample short");
  assert.doesNotMatch(fuel, /runs out/i);
  assert.doesNotMatch(fuel, /-0\.000/);
});

test("G400 button presets and sandbox snap stay on legal slider steps", () => {
  const buttons = loadLesson("buttons");
  for (const preset of buttons.presets) assertPresetLegal(buttons, preset);

  const dom = makeDom();
  dom.byId("lab").focus();
  const sandboxCtx = bootSandbox(dom);
  sandboxCtx.LearnSandbox.mount({
    title: "snap probe",
    intro: "x", challenge: "x", inGame: "", sources: [],
    controls: [{id: "warm", min: 0, max: 3, step: 0.1, value: 0.3, unit: "s"}],
    evaluate() { return {svg: "", metrics: [], explanation: "", feedback: ""}; },
  });
  const warm = dom.document.getElementById("input-warm");
  Object.defineProperty(warm, "valueAsNumber", {
    get() { return Number(this.value); },
    set(v) { this.value = String(v); },
    configurable: true,
  });
  warm.valueAsNumber = 0.25;
  dom.dispatch(warm, {type: "input", bubbles: true});
  assert.equal(warm.getAttribute("aria-valuetext"), "0.3 s");
});

test("G401 thumb wobble below 6 px fails with honest feedback", () => {
  const buttons = loadLesson("buttons");
  const b0 = Object.fromEntries(buttons.controls.map(c => [c.id, c.value]));
  const pedals = {...b0, scenario: "pedals", wobble: 6, end: 20, deadPx: "12", land: 40};
  assert.equal(buttons.evaluate({...pedals, wobble: 6}).success, true);
  const fail = buttons.evaluate({...pedals, wobble: 0});
  assert.equal(fail.success, false);
  assert.equal(fail.feedback,
    "Use at least 6 px thumb wobble for this check, or lower the wobble slider.");
});

test("G402 hybrid deployment blame uses the same epsilon as success", () => {
  const hybrid = loadLesson("hybrid");
  const h0 = Object.fromEntries(hybrid.controls.map(c => [c.id, c.value]));
  const nearDeploy = hybrid.evaluate({...h0, budget: "8", start: 0.5, deploy: 140, brake: 245, clip: 340});
  assert.equal(nearDeploy.feedback,
    "Deployment is below target. Try a greater request or enter with more charge if a deployment phase ran short.");
  // Harvest sits on the 7.5 MJ edge (shown 7.50 MJ), deployment is short: blame deployment, never recovery.
  const edge = hybrid.evaluate({...h0, budget: "8", start: 3.5, deploy: 225, brake: 325, clip: 100});
  assert.equal(edge.metrics[0][1], "7.50 MJ / 8.00 MJ");
  assert.equal(edge.success, false);
  assert.equal(edge.feedback,
    "Deployment is below target. Try a greater request or enter with more charge if a deployment phase ran short.");
  // Clearly short harvest still blames recovery.
  const short = hybrid.evaluate({...h0, budget: "8", start: 3.5, deploy: 225, brake: 275, clip: 0});
  assert.equal(short.feedback, "Recovery is below target. Try stronger braking harvest or add full-throttle harvesting.");
});

test("G403 real aero lab: replay scrub does not add a second paint while flow animates", () => {
  const lab = bootAero({reduced: false});
  assert.equal(lab.motion.textContent, "Pause flow");
  assert.equal(lab.rafs.length >= 1, true);
  const seekTo = fraction => {
    lab.slider.value = String(Math.round(fraction * 1000));
    lab.dom.dispatch(lab.slider, {type: "input", bubbles: true});
  };
  lab.paints.clear = 0;
  seekTo(0.4);
  assert.equal(lab.paints.clear, 0);
  const pending = lab.rafs.length;
  lab.rafs.at(-1)(16);
  assert.equal(lab.paints.clear, 1);
  assert.equal(lab.rafs.length, pending + 1);
  lab.paints.clear = 0;
  lab.dom.dispatch(lab.motion, {type: "click"});
  assert.equal(lab.motion.textContent, "Play flow");
  assert.equal(lab.paints.clear, 1);
  assert.equal(lab.cancelled.length >= 1, true);
  lab.paints.clear = 0;
  seekTo(0.5);
  assert.equal(lab.paints.clear, 1);
});

test("G403 real aero lab: reduced motion paints once per scrub and starts no frame loop", () => {
  const lab = bootAero({reduced: true});
  assert.equal(lab.motion.textContent, "Play flow");
  const frames = lab.rafs.length;
  lab.paints.clear = 0;
  lab.slider.value = "700";
  lab.dom.dispatch(lab.slider, {type: "input", bubbles: true});
  assert.equal(lab.paints.clear, 1);
  assert.equal(lab.rafs.length, frames);
});

test("#11225 H5 real aero lab: the flow loop stops re-arming while the canvas is off-screen", () => {
  const lab = bootAero({reduced: false});
  assert.equal(lab.observers.length, 1, "one IntersectionObserver watches the flow canvas");
  const [io] = lab.observers;
  assert.equal(io.el, lab.flow);
  const visible = isIntersecting => io.cb([{target: lab.flow, isIntersecting}]);
  lab.rafs.at(-1)(16);
  const armed = lab.rafs.length;
  lab.rafs.at(-1)(32);
  assert.equal(lab.rafs.length, armed + 1, "on screen, each tick arms the next frame");
  const live = lab.rafs.length;
  visible(false);
  assert.ok(lab.cancelled.includes(live), "scrolling away cancels the pending frame");
  const paused = lab.rafs.length;
  visible(false);
  assert.equal(lab.rafs.length, paused, "a repeat off-screen report arms nothing");
  assert.equal(lab.motion.textContent, "Pause flow", "off-screen is not the player's Pause");
  visible(true);
  assert.equal(lab.rafs.length, paused + 1, "back on screen, the loop re-arms once");
  lab.dom.dispatch(lab.motion, {type: "click"});
  const stopped = lab.rafs.length;
  visible(false);
  visible(true);
  assert.equal(lab.rafs.length, stopped, "a paused flow stays paused when it scrolls back in");
});

test("G406 tyre-heat band and pit-duel timing use displayed values", () => {
  const tyre = loadLesson("tyre-heat");
  const t0 = Object.fromEntries(tyre.controls.map(c => [c.id, c.value]));
  const tread = tyre.evaluate({...t0, track: "hot", sliding: 70, load: 0, elapsed: 90});
  assert.equal(tread.metrics[0][1], "90.0 °C");
  assert.equal(tread.feedback,
    "Advance time or raise the sustained workload. Watch how slowly the core responds.");
  // Cold track: the core shows 90.0 °C and the tread 100.6 °C, so both are in the 90-105 band.
  const cold = tyre.evaluate({...t0, track: "cold", sliding: 85, load: 65, elapsed: 90});
  assert.equal(cold.metrics[0][1], "100.6 °C");
  assert.equal(cold.metrics[1][1], "90.0 °C");
  assert.equal(cold.success, true);
  assert.equal(cold.feedback, "The tread and core both finish inside the illustrative working band.");
  // Tread shows 105.0 °C (the band's upper edge): not "too hot", and the cold core is the open item.
  const hotEdge = tyre.evaluate({...t0, track: "hot", sliding: 100, load: 20, elapsed: 90});
  assert.equal(hotEdge.metrics[0][1], "105.0 °C");
  assert.doesNotMatch(hotEdge.feedback, /too hot/);

  const pit = loadLesson("pit-duel");
  const p0 = Object.fromEntries(pit.controls.map(c => [c.id, c.value]));
  const pitOut = pit.evaluate({...p0, gap: -1.1e-14, warm: 0.3, traffic: 0});
  for (const [, value] of pitOut.metrics) assert.doesNotMatch(value, /-0\.0/);
  // old lap equals the early stopper's lap to within float noise: pace gained reads exactly 0.0 s.
  const level = pit.evaluate({...p0, old: 89.1, warm: 0.2, traffic: 0.7});
  assert.equal(level.metrics[1][1], "0.0 s");
  const levelUp = pit.evaluate({...p0, old: 88.9, warm: 0.1, traffic: 0.6});
  assert.equal(levelUp.metrics[1][1], "0.0 s");
  const real = pit.evaluate({...p0, old: 89.6, warm: 0.3, traffic: 1});
  assert.equal(real.metrics[1][1], "+0.1 s");
});

// #11223 H1: an entry-input replay (racing-line, tyre-heat) must not wipe the Check verdict on each frame.
test("H1 sandbox replay draw keeps the Check feedback", () => {
  const dom = makeDom();
  const ctx = bootSandbox(dom);
  const rafs = [];
  ctx.requestAnimationFrame = fn => { rafs.push(fn); return rafs.length; };
  ctx.LearnSandbox.mount({
    title: "replay probe", intro: "x", challenge: "x", inGame: "", sources: [],
    controls: [{id: "elapsed", min: 0, max: 10, step: 1, value: 0}],
    replay: {label: "lap", input: () => "elapsed", duration: 1000},
    evaluate(state) {
      return {svg: "", metrics: [], explanation: "t=" + state.elapsed, success: true, feedback: "held",
        replayEnd: 10};
    },
  });
  const check = dom.document.querySelectorAll("button").find(b => b.textContent === "Check setup");
  dom.dispatch(check, {type: "click"});
  const feedback = dom.document.querySelectorAll("p").find(p => p.getAttribute?.("role") === "status");
  assert.equal(feedback.textContent, "Challenge complete. held");
  const play = dom.document.querySelectorAll("button").find(b => /^Play /.test(b.textContent));
  dom.dispatch(play, {type: "click"});
  rafs.shift()(0);
  rafs.shift()(50);
  const elapsed = dom.document.getElementById("input-elapsed");
  assert.notEqual(Number(elapsed.value), 0, "the replay advanced the entry input");
  assert.equal(feedback.textContent, "Challenge complete. held");
  // A real setup change still clears the stale verdict.
  dom.dispatch(elapsed, {type: "input", bubbles: true});
  assert.equal(feedback.textContent, "");
});

// #11223 H7: a control with no min shows the same minimum the snap uses.
test("H7 sandbox slider attributes share the snap defaults", () => {
  const dom = makeDom();
  const ctx = bootSandbox(dom);
  ctx.LearnSandbox.mount({
    title: "defaults probe", intro: "x", challenge: "x", inGame: "", sources: [],
    controls: [{id: "bare", value: 0}],
    evaluate() { return {svg: "", metrics: [], explanation: "", feedback: ""}; },
  });
  const bare = dom.document.getElementById("input-bare");
  assert.equal(Number(bare.min), 0);
  assert.equal(Number(bare.max), 1);
  assert.equal(Number(bare.step), 1);
  assert.equal(Number(bare.value), Number(bare.min));
});

// #11118: the rain replay car and its risk ring (r = 21) stay between the left edge and the cutaway panel (x 402).
test("rain lab replay keeps the car and its risk ring on the track view", () => {
  const lesson = loadLesson("rain");
  const out = lesson.evaluate({line: "puddle", tyre: "slick", water: 7, film: 2, speed: 170});
  for (const p of [0, 0.5, 1]) {
    const r = out.replay(p);
    const x = Number(/translate\(([-\d.]+) /.exec(r.svg)[1]);
    const ring = Number((/<circle cx="0" cy="0" r="(\d+)"/.exec(r.svg) || [0, 21])[1]);
    assert.ok(x - ring >= 0, `progress ${p}: ring left edge ${x - ring} on screen`);
    assert.ok(x + ring < 402, `progress ${p}: ring right edge ${x + ring} clear of the panel`);
  }
});

test("#13079 LearnReplay mount → dispose → remount keeps one live page listener per event", () => {
  const dom = makeDom();
  // Stub document and window that count live page-level listeners by event type.
  const live = new Map();
  const target = base => Object.assign(base, {
    addEventListener(type, fn) { if (!live.has(type)) live.set(type, new Set()); live.get(type).add(fn); },
    removeEventListener(type, fn) { live.get(type)?.delete(fn); },
  });
  const document = target({hidden: false, createElement: tag => dom.document.createElement(tag)});
  const window = target({});
  const ctx = {document, window, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, exports: {}};
  const replayPath = new URL("../../learn/replay.js", import.meta.url);
  vm.runInNewContext(`${readFileSync(replayPath, "utf8")}\nexports.LearnReplay = LearnReplay;`, ctx, {filename: fileURLToPath(replayPath)});
  const count = type => live.get(type)?.size ?? 0;
  const mount = () => ctx.exports.LearnReplay.mount(dom.document.createElement("div"), {label: "lap", draw: () => ""});

  const first = mount();
  assert.equal(typeof first.dispose, "function", "mount returns dispose()");
  assert.deepEqual([count("visibilitychange"), count("pagehide")], [1, 1], "first mount");
  first.dispose();
  assert.deepEqual([count("visibilitychange"), count("pagehide")], [0, 0], "after dispose");
  const second = mount();
  assert.deepEqual([count("visibilitychange"), count("pagehide")], [1, 1], "remount does not stack");
  second.dispose();
  assert.deepEqual([count("visibilitychange"), count("pagehide")], [0, 0], "second dispose");
});

// #13087: learn/ scrub repaint — the telemetry lanes paint once per layout, not per scrub
// step (R6), and the sandbox SVG is rewritten only when its markup changes (R4).
// A 2D context that counts every call by name.
function recordingContext() {
  const calls = {};
  return new Proxy({ calls }, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => { calls[key] = (calls[key] ?? 0) + 1; void args; };
    },
    set(target, key, value) { target[key] = value; return true; },
  });
}

function bootTelemetry() {
  const dom = makeDom();
  const doc = dom.document;
  const chart = dom.byId("chart");
  const main = recordingContext();
  chart.getContext = () => main;
  chart._rect = { width: 600, height: 300 };
  Object.defineProperty(chart, "clientHeight", { get: () => chart._rect.height });
  const layers = [];
  const create = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = create(tag);
    if (tag === "canvas") {
      const ctx = recordingContext();
      layers.push(ctx);
      node.getContext = () => ctx;
    }
    return node;
  };
  for (const answer of ["a", "b", "tie"]) {
    const button = doc.createElement("button");
    button.setAttribute("data-answer", answer);
    dom.body.appendChild(button);
  }
  for (const value of ["time", "distance"]) {
    const input = doc.createElement("input");
    input.setAttribute("name", "axis");
    input.value = value;
    dom.body.appendChild(input);
  }
  for (const lane of ["a", "b"]) {
    const ghost = doc.createElement("div");
    ghost.setAttribute("data-ghost", lane);
    dom.body.appendChild(ghost);
  }
  const observers = [];
  const context = vm.createContext({
    document: doc,
    LearnAppearance: { mount(fn) { fn(false); }, drill() {} },
    ResizeObserver: class { constructor(fn) { observers.push(fn); } observe() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "#000" }),
    devicePixelRatio: 2,
    addEventListener() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  });
  context.window = context;
  for (const path of ["js/core/mat4.js", "js/data/telemetry-model.js", "learn/telemetry/model.js",
    "learn/replay.js", "learn/telemetry/lab.js"]) {
    const url = new URL("../../" + path, import.meta.url);
    vm.runInContext(readFileSync(url, "utf8"), context, { filename: fileURLToPath(url) });
  }
  const resize = () => observers.forEach(fn => fn([]));
  return { dom, chart, main, layers, resize };
}

test("R6 telemetry: a scrub step composites the cached lanes and repaints none of them", () => {
  const { dom, chart, main, layers, resize } = bootTelemetry();
  resize();
  assert.equal(layers.length, 1, "one offscreen lane layer");
  const layer = layers[0];
  const lanePaths = () => ({ ...layer.calls });
  const painted = lanePaths();
  assert.ok(painted.lineTo > 20 && painted.arc > 10, "the resize painted the lanes: " + JSON.stringify(painted));
  assert.equal(chart.width, 1200, "the backing store follows the device pixel ratio");
  const composites = main.calls.drawImage;
  const scrub = dom.byId("scrub");
  for (const value of ["0.1", "0.2", "0.3", "0.4"]) {
    scrub.value = value;
    dom.dispatch(scrub, { type: "input" });
  }
  assert.deepEqual(lanePaths(), painted, "the lane paths do not repeat across scrub steps");
  assert.equal(main.calls.drawImage, composites + 4, "each scrub step composites the layer once");
  chart._rect = { width: 700, height: 320 };
  resize();
  assert.equal(chart.width, 1400, "the resize path resizes the backing store");
  assert.ok(layer.calls.lineTo >= painted.lineTo * 2, "a resize repaints the lanes");
});

function bootPaintSandbox() {
  const dom = makeDom();
  const doc = dom.document;
  const writes = [];
  doc.createElementNS = (ns, tag) => {
    const node = doc.createElement(tag);
    if (tag === "svg") {
      let markup = "";
      Object.defineProperty(node, "innerHTML", {
        get: () => markup,
        set: value => { markup = value; writes.push(value); node.children.length = 0; },
      });
    }
    return node;
  };
  doc.createTextNode = text => ({ nodeType: 3, textContent: String(text), nodeValue: String(text),
    children: [], parentNode: null, appendChild() {} });
  doc.hidden = false;
  const media = () => ({ matches: false, addEventListener() {} });
  const ctx = {
    document: doc, matchMedia: media, window: { addEventListener() {}, matchMedia: media },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    LearnAppearance: { mount() {}, drill() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  ctx.exports = ctx;
  for (const [file, name] of [["replay.js", "LearnReplay"], ["sandbox.js", "LearnSandbox"]]) {
    const url = new URL("../../learn/" + file, import.meta.url);
    vm.runInNewContext(`${readFileSync(url, "utf8")}\nexports.${name} = ${name};`, ctx, { filename: fileURLToPath(url) });
  }
  return { dom, ctx, writes };
}

test("R4 sandbox: a control the shape ignores writes the SVG once; a shape control still writes", () => {
  const { dom, ctx, writes } = bootPaintSandbox();
  ctx.LearnSandbox.mount({
    title: "paint probe", intro: "x", challenge: "x", inGame: "", sources: [],
    controls: [
      { id: "width", label: "Width", min: 1, max: 10, step: 1, value: 2 },
      { id: "tint", label: "Tint", min: 0, max: 10, step: 1, value: 0 },
    ],
    evaluate(state) {
      return { svg: `<rect width="${state.width}"/>`, metrics: [["tint", String(state.tint)]],
        explanation: "tint " + state.tint, success: true, feedback: "" };
    },
  });
  assert.equal(writes.length, 1, "mount writes the diagram once");
  const tint = dom.document.getElementById("input-tint");
  for (const value of [3, 5, 7]) {
    tint.value = String(value);
    tint.valueAsNumber = value;
    dom.dispatch(tint, { type: "input" });
  }
  assert.equal(writes.length, 1, "three tint ticks left the unchanged SVG alone");
  const readout = dom.document.querySelectorAll("dd").map(node => node.textContent);
  assert.deepEqual(readout, ["7"], "the readouts still follow every input");
  const width = dom.document.getElementById("input-width");
  width.value = "6";
  width.valueAsNumber = 6;
  dom.dispatch(width, { type: "input" });
  assert.equal(writes.length, 2, "a control that changes the shape still writes");
  assert.equal(writes[1], '<rect width="6"/>');
});
