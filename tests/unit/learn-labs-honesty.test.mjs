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
});

test("G403 replay draw is suppressed while flow animation runs", () => {
  const dom = makeDom();
  dom.byId("corner-replay");
  const sandboxCtx = bootSandbox(dom);
  let animate = true;
  let draws = 0;
  const draw = () => { draws++; };
  const cornerReplay = sandboxCtx.LearnReplay.mount(dom.byId("corner-replay"), {
    label: "corner",
    describe: value => String(Math.round(value * 100)),
    draw() {
      if (!animate) draw();
    },
  });
  draws = 0;
  cornerReplay.seek(0.4);
  assert.equal(draws, 0);
  draw();
  assert.equal(draws, 1);
  animate = false;
  cornerReplay.seek(0.5);
  assert.equal(draws, 2);
});

test("G406 tyre-heat band and pit-duel timing use displayed values", () => {
  const tyre = loadLesson("tyre-heat");
  const t0 = Object.fromEntries(tyre.controls.map(c => [c.id, c.value]));
  const tread = tyre.evaluate({...t0, track: "hot", sliding: 70, load: 0, elapsed: 90});
  assert.equal(tread.metrics[0][1], "90.0 °C");
  assert.equal(tread.feedback,
    "Advance time or raise the sustained workload. Watch how slowly the core responds.");

  const pit = loadLesson("pit-duel");
  const p0 = Object.fromEntries(pit.controls.map(c => [c.id, c.value]));
  const pitOut = pit.evaluate({...p0, gap: -1.1e-14, warm: 0.3, traffic: 0});
  for (const [, value] of pitOut.metrics) assert.doesNotMatch(value, /-0\.0/);
});