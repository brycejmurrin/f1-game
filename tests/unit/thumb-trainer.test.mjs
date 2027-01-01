// LEARN's THUMB TRAINER (js/ui/thumb-trainer.js): every corner's arrow matches the built Las Vegas centreline, the
// scoring rewards the target script and not an idle thumb, and the pedal explorer draws through the game's own
// PedalTravel code. The drill itself runs over the real dock in a browser; LearnDoor opens it instead of a frame.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

const require = createRequire(import.meta.url);
const src = rel => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

function load() {
  const ctx = vm.createContext({ Log: { info() {}, warn() {} } });
  for (const rel of ["js/input/pedal-travel.js", "js/ui/thumb-trainer.js"]) vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  return vm.runInContext("({ ThumbTrainer, PedalTravel })", ctx);
}

test("each of the 17 corners steers the way the built Vegas centreline turns (+k = LEFT = the left arrow)", () => {
  const { ThumbTrainer } = load();
  const { Tracks } = require("../../tools/lib/track-build-vm.cjs").buildContext({});
  const def = Tracks.LIST.find(d => d.id === "vegas");
  const road = Tracks.buildCenterline(def, { line: false });
  assert.equal(ThumbTrainer.CORNERS.length, def.turns.length);
  def.turns.forEach((fraction, i) => {
    const c = Math.round(fraction * road.n);
    let k = 0;
    for (let j = -6; j <= 6; j++) k += road.curv[(c + j + road.n) % road.n];
    const corner = ThumbTrainer.CORNERS[i];
    assert.equal(corner.name, "T" + (i + 1));
    assert.equal(corner.dir, k > 0 ? -1 : 1, `${corner.name}: curvature ${k.toFixed(3)}`);
  });
  // T15 flicks out of T14: the script holds the OTHER arrow first.
  const t15 = ThumbTrainer.script("T15");
  assert.equal(t15.target(0.2), -1);
  assert.equal(t15.target(1.0), 1);
});

test("the target script scores clean; an idle thumb or the wrong arrow does not", () => {
  const { ThumbTrainer } = load();
  for (const { name } of ThumbTrainer.CORNERS) {
    const C = ThumbTrainer.script(name), perfect = [], idle = [], wrong = [];
    for (let t = 0; t < C.dur; t += 1 / 60) {
      perfect.push({ t, s: C.target(t), b: C.brake(t), g: C.gas(t) });
      idle.push({ t, s: 0, b: 0, g: 0 });
      wrong.push({ t, s: -C.target(t), b: C.brake(t), g: C.gas(t) });
    }
    const best = ThumbTrainer.score(name, perfect);
    assert.ok(best.all > 0.97, `${name} perfect ${best.all}`);
    assert.ok(best.tips.some(t => /Clean|on time/.test(t)), best.tips.join(" | "));
    assert.ok(ThumbTrainer.score(name, idle).all < best.all - 0.15, name + " idle");
    const w = ThumbTrainer.score(name, wrong);
    assert.ok(w.arrow < 0.7 && w.tips.some(t => /arrow/i.test(t)), name + " wrong arrow");
  }
  const both = ThumbTrainer.score("T6", [{ t: 1, s: 1, b: 0.5, g: 1 }]);
  assert.ok(both.tips.some(t => /BRAKE and GAS/.test(t)));
});

test("the pedal explorer curves come from PedalTravel.level / sliderLevel with the preset profiles", () => {
  const { ThumbTrainer, PedalTravel } = load();
  const { rec, edge, catch: gasCatch } = ThumbTrainer.PRESETS;
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " vs " + b);
  near(ThumbTrainer.curve(PedalTravel, rec.brake, 0, 100), 1);
  near(ThumbTrainer.curve(PedalTravel, rec.brake, 0.75, 100), 0.2);              // 75 px of 100: the end
  near(ThumbTrainer.curve(PedalTravel, gasCatch.gas, 0.4, 100), 0.7);             // 40 px left
  near(ThumbTrainer.curve(PedalTravel, edge.brake, 1, 100), 1);                   // top of the bar
  near(ThumbTrainer.curve(PedalTravel, edge.brake, 0, 100), 0.2);                 // bottom
  near(ThumbTrainer.curve(PedalTravel, edge.gas, 1, 100), 1);                     // gas: bottom 100 %
  near(ThumbTrainer.curve(PedalTravel, edge.gas, 0, 100), 0.9);                   // top 90 %
  // Every preset is a profile the touch-button editor can save as it is.
  for (const p of Object.values(ThumbTrainer.PRESETS)) {
    for (const [id, profile] of [["brake", p.brake], ["gas", p.gas]]) {
      if (!profile) continue;
      const { press, ...fields } = profile;
      const kept = PedalTravel.normalizeProfiles({ v: 1, buttons: { [id]: fields } }).buttons[id];
      assert.deepEqual({ ...kept }, fields, p.label + " " + id);
    }
  }
});

test("LearnDoor's trainer door hands over to the trainer and reopens Learn on its lesson after BACK", () => {
  const dom = makeDom(), queue = [];
  const sb = { Math, Object, Array, Map, Set, JSON, Promise, document: dom.document, queueMicrotask: cb => queue.push(cb), I18n: i18nStub(),
    Log: { info() {}, warn() {} }, addEventListener() {}, matchMedia: () => ({ matches: false }), UiLayers: { top: () => null } };
  sb.window = sb;
  sb.TopModal = { wire() {} };
  for (const rel of ["js/ui/dom.js", "js/ui/learn-door.js"]) vm.runInNewContext(src(rel), sb, { filename: absSrc(rel) });
  const LearnDoor = vm.runInNewContext("LearnDoor", sb);
  const door = dom.document.createElement("button"), opened = [];
  door.dataset.openLesson = "thumbs";   // as the ?go=thumbs deep link leaves it
  LearnDoor.open(door, null, null, onClose => opened.push(onClose));
  const dialog = dom.byId("learn");
  assert.equal(door.dataset.openLesson, undefined, "the deep link's lesson is used once");
  assert.equal(dialog.hidden, true, "Learn steps aside for the trainer");
  assert.equal(dom.byId("learn-lab").getAttribute("src"), null, "no framed lab page");
  queue.shift()();
  assert.equal(opened.length, 1);
  opened[0]();                          // the trainer's BACK
  assert.equal(dialog.hidden, false);
  assert.equal(dom.document.activeElement, dom.byId("learn-open-thumbs"));
});

test("Escape and BACK are one door, and closing puts the title, HUD and dock back as they were", () => {
  const dom = makeDom(), calls = [];
  for (const id of ["overlay", "hud"]) { const el = dom.document.createElement("div"); el.id = id; dom.document.body.appendChild(el); }
  dom.byId("hud").hidden = true;
  const proto = Object.getPrototypeOf(dom.document.createElement("canvas"));
  const sb = { Math, Object, Array, Map, Set, JSON, Promise, String, Number, document: dom.document, devicePixelRatio: 1, innerWidth: 852, innerHeight: 393,
    Log: { info() {}, warn() {} }, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }), Input: { reset: () => calls.push("reset"), touchLevels: () => ({ brake: 0, gas: 0, left: 0, right: 0 }) } };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/thumb-trainer.js"), sb, { filename: absSrc("js/ui/thumb-trainer.js") });
  const TT = vm.runInNewContext("ThumbTrainer", sb);
  if (!proto.getContext) proto.getContext = () => null;
  TT.open({ getSteerMode: () => "buttons" }, { preview: on => calls.push("preview " + on), onClose: () => calls.push("closed") });
  const root = dom.byId("thumb-trainer");
  assert.equal(root.hidden, false);
  assert.equal(dom.byId("overlay").hidden, true);
  assert.equal(dom.byId("hud").hidden, false, "the race dock's layer is shown");
  // selfFocus: 1 (js/ui/layers.js) keeps TopModal's hands off, so open() lands focus itself (#16222 row 2).
  assert.equal(dom.document.activeElement, dom.byId("tt-go"), "focus lands on START, not on the page");
  const door = dom.byId(root.getAttribute("data-esc-close"));
  assert.equal(door.textContent, "BACK", "Escape presses the trainer's own BACK");
  door.click();
  assert.equal(root.hidden, true);
  assert.equal(dom.byId("overlay").hidden, false);
  assert.equal(dom.byId("hud").hidden, true);
  assert.equal(dom.document.body.hasAttribute("data-thumb-trainer"), false);
  assert.deepEqual(calls, ["preview true", "preview false", "reset", "closed"], "the dock hides and every hold is released before Learn returns");
});

// #7406: a run cut short by a frame gap (the app backgrounded) scored only the samples before it and saved a false best.
// `held` is what the thumbs hold (Input.touchLevels), changeable mid-run: a run with no input saves nothing (#14493).
function runHarness(ctx2d, seed, held = { brake: 0, gas: 1, left: 0, right: 0 }, keyBindings) {
  const listeners = {}, key = (e) => listeners[e.type]?.(e);
  const dom = makeDom(), store = new Map(seed ? [["apex26.thumbTrainer.best", seed]] : []), frames = [], clock = { now: 1000 };
  let timeouts = [];
  const sb = { Math, Object, Array, Map, Set, JSON, Promise, String, Number, document: dom.document, devicePixelRatio: 1, innerWidth: 852, innerHeight: 393,
    Log: { info() {}, warn() {} }, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener() {}, performance: { now: () => clock.now },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; }, cancelAnimationFrame() {},
    setTimeout: (fn) => { timeouts.push(fn); return timeouts.length; }, clearTimeout() {}, queueMicrotask() {},
    getComputedStyle: () => ({ getPropertyValue: () => "", fontSize: "15px" }), Dom: { safeInsets: () => ({ l: 0, r: 0, t: 0, b: 0 }), paintPressed() {} }, Input: { reset() {}, touchLevels: () => ({ ...held }), keyBindings } };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/thumb-trainer.js"), sb, { filename: absSrc("js/ui/thumb-trainer.js") });
  const TT = vm.runInNewContext("ThumbTrainer", sb);
  const proto = Object.getPrototypeOf(dom.document.createElement("canvas"));
  // A function gets each canvas, so a test can give the sketch, the timeline and an offscreen layer their own context.
  if (ctx2d) proto.getContext = function () { return typeof ctx2d === "function" ? ctx2d(this) : ctx2d; };
  else if (!proto.getContext) proto.getContext = () => null;
  const s = TT.open({ getSteerMode: () => "buttons" }, { corner: "T6" });
  frames.length = 0;
  const go = () => { dom.byId("tt-go").click(); while (timeouts.length) { const t = timeouts; timeouts = []; t.forEach((fn) => fn()); } };
  const frame = (dt) => { clock.now += dt; const fn = frames.shift(); fn(clock.now); };
  return { TT, s, dom, go, frame, frames, clock, store, key };
}

test("a run interrupted by a frame gap is dropped unscored; a full run still saves its best (#7406)", () => {
  const h = runHarness();
  h.go();
  assert.equal(h.s.state().running, true);
  for (let i = 0; i < 3; i++) h.frame(16);
  h.frame(10000);                       // back from the background: t >= C.dur on the first frame
  assert.equal(h.s.state().running, false, "the trainer is idle");
  assert.equal(h.TT.readBest().T6, undefined, "no best written for a cut-short run");

  h.go();
  let n = 0;
  while (h.s.state().running && n++ < 2000) h.frame(16);
  assert.equal(h.s.state().running, false);
  assert.ok(h.TT.readBest().T6 > 0, "a normal run still scores and saves its best");
});

test("a best key holding a primitive, an array or a bad score never throws in finish() (#11304 H2)", () => {
  // The key is a raw save family, so a backup import can carry any JSON: "5" parsed to a number and
  // finish()'s best[name] = … threw in strict mode; a string score painted "best NaN%".
  for (const seed of ["5", '"x"', "[]", "null", '{"T6":"x","track":7}', '{"track":{"lap":"x","T6":0.5}}']) {
    const h = runHarness(null, seed);
    h.go();
    let n = 0;
    assert.doesNotThrow(() => { while (h.s.state().running && n++ < 2000) h.frame(16); }, seed);
    assert.equal(h.s.state().running, false, seed);
    const best = h.TT.readBest();
    assert.ok(Number.isFinite(best.T6) && best.T6 > 0, `${seed}: a finite best is saved`);
    assert.ok(!("track" in best) || (best.track && typeof best.track === "object"), `${seed}: a bad track table is dropped`);
    if (best.track) assert.ok(Object.values(best.track).every(Number.isFinite), `${seed}: only finite track scores survive`);
    assert.doesNotMatch(h.dom.byId("tt-score")?.textContent || "", /NaN/, seed);
    h.s.close();
  }
});

test("a non-object track (string, array) never throws in readBest()/open() and is dropped (#12509)", () => {
  for (const seed of ['{"track":"abc"}', '{"track":[1,"x"]}']) {
    let h;
    assert.doesNotThrow(() => { h = runHarness(null, seed); }, seed);
    let best;
    assert.doesNotThrow(() => { best = h.TT.readBest(); }, seed);
    assert.equal("track" in best, false, seed);
    h.s.close();
  }
});

test("hiding the page mid-run drops the run unscored (#7406)", () => {
  const h = runHarness();
  h.go();
  h.frame(16);
  Object.defineProperty(h.dom.document, "hidden", { value: true, configurable: true });
  h.dom.document.dispatchEvent({ type: "visibilitychange" });
  assert.equal(h.s.state().running, false);
  assert.equal(h.TT.readBest().T6, undefined);
  h.s.close();
});

// #7687: the sketch's integration (400 steps of C.v) is static per corner; every redraw reused to rebuild it.
test("the sketch geometry is integrated once per corner, however often it redraws (#7687)", () => {
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ width: 1 })), set: (t, k, v) => { t[k] = v; return true; } });
  const h = runHarness(ctx2d);
  let steps = 0;
  const big = h.TT.SHAPES.big, v0 = big.v;
  big.v = (t) => { steps++; return v0(t); };
  const sketch = h.dom.byId("tt-sketch");
  sketch._rect = { left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 };
  h.go();
  for (let i = 0; i < 20 && h.s.state().running; i++) h.frame(16);
  assert.ok(steps > 0, "the sketch drew");
  assert.equal(steps, 400, "20 redraws, one 400-step integration");
});

// #12510 U10: the road, the 80 target segments and the labels are static per corner, size and colours. A drill frame
// only blits that layer and draws the moving dot, so its stroke count stays flat however long the run lasts.
test("a drill frame blits the cached sketch layer and strokes only the dot, which still moves with t (#12510 U10)", () => {
  const counts = new Map(), dots = [];
  const recorder = canvas => {
    const ctx = { canvas };
    for (const k of ["clearRect", "fillRect", "beginPath", "moveTo", "lineTo", "fill", "fillText", "setTransform", "drawImage"]) ctx[k] = () => {};
    ctx.measureText = () => ({ width: 1 });
    ctx.stroke = () => counts.set(canvas, (counts.get(canvas) || 0) + 1);
    ctx.arc = (x, y, r) => { if (canvas.id === "tt-sketch" && r === 7) dots.push([x, y]); };
    return ctx;
  };
  const h = runHarness(c => recorder(c));
  const sketch = h.dom.byId("tt-sketch");
  sketch._rect = { left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 };
  // Strokes on every canvas but the timeline: the sketch and any offscreen layer it paints.
  const sketchStrokes = () => [...counts].filter(([c]) => c.id !== "tt-time").reduce((n, [, v]) => n + v, 0);
  h.go();
  h.frame(16);                          // the first running frame: the layer is already painted
  const after = [];
  for (let i = 0; i < 3 && h.s.state().running; i++) {
    const before = sketchStrokes();
    h.frame(100);
    after.push(sketchStrokes() - before);
  }
  assert.equal(after.length, 3, "the drill ran three more frames");
  assert.ok(sketchStrokes() > 80, "the static layer drew the road and the 80 target segments once");
  assert.deepEqual(after, [1, 1, 1], "each later frame strokes only the dot's outline");
  const last = dots.slice(-3);
  assert.equal(last.length, 3);
  assert.ok(new Set(last.map(p => p.join(","))).size === 3, "the dot moves with t: " + JSON.stringify(last));
});

// #12510 U10: the cached layer is keyed on corner and canvas size, so a corner change or a resize repaints it, a
// steady drill reuses it, and close() frees its backing store.
test("the sketch layer is rebuilt on a corner change or a resize, reused otherwise, and freed on close (#12510 U10)", () => {
  const layers = [];
  const h = runHarness(canvas => {
    if (!canvas.id) layers.push(canvas);
    const ctx = canvasCtx();
    ctx.measureText = () => ({ width: 1 });
    return ctx;
  });
  const sketch = h.dom.byId("tt-sketch");
  sketch._rect = { left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 };
  sketch.width = 300; sketch.height = 150;
  h.go();
  h.frame(16); h.frame(16); h.frame(16);
  const painted = new Set(layers).size;
  assert.ok(painted >= 1, "a layer was painted");
  h.frame(16); h.frame(16);
  assert.equal(new Set(layers).size, painted, "steady frames reuse the layer");

  h.s.choose("T1");
  assert.equal(new Set(layers).size, painted + 1, "a corner change repaints the layer");

  sketch.width = 600; sketch.height = 300;
  h.s.choose("T1");                     // same corner, new backing size
  assert.equal(new Set(layers).size, painted + 2, "a resize repaints the layer");

  const lastLayer = layers.at(-1);
  h.s.close();
  assert.equal(lastLayer.width, 0, "close() frees the layer's backing store");
});

test("place() bumps the trainer's fitSeq stamp once per refit, so a spec waits on a signal, not a sleep (#13137)", () => {
  const h = runHarness(() => { const ctx = canvasCtx(); ctx.measureText = () => ({ width: 1 }); return ctx; });
  const root = h.dom.byId("thumb-trainer");
  const seq = () => +root.dataset.fitSeq || 0;
  const s0 = seq();
  h.s.place();
  assert.equal(seq(), s0 + 1, "one place() advances the stamp by one");
  h.s.place(); h.s.place();
  assert.equal(seq(), s0 + 3, "every refit advances it again, not only the first");
  assert.ok(root.dataset.fit, "the fit verdict is written in the same pass");
});

// #14493 R13: the clock was (now - t0) * speed, so a tap on the speed control jumped the run forward (or back).
test("a speed change mid-run keeps the run clock continuous (#14493)", () => {
  // The dot's place on the sketch is the only outside view of t, so count the frames the run takes instead.
  const framesFor = (taps) => {
    const h = runHarness();
    h.go();
    let n = 0;
    while (h.s.state().running && n < 2000) { if (taps.includes(n)) h.dom.byId("tt-speed").click(); h.frame(20); n++; }
    h.s.close();
    return n;
  };
  const dur = runHarness().TT.SHAPES.big.dur * 1000;             // T6 is a big stop; it opens at ½×
  const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 2, `${what}: ${got} frames, want ${want}`);
  near(framesFor([]), dur / (20 * 0.5), "½× all the way");
  // 100 frames at ½× is 1.0 s of script; the rest runs at ¾×.
  near(framesFor([100]), 100 + (dur - 1000) / (20 * 0.75), "½× then ¾×");
  // 40 more at ¾× is 0.6 s, then real time: the last step used to jump the clock furthest.
  near(framesFor([100, 140]), 140 + (dur - 1600) / 20, "½×, ¾×, then 1×");
  // And round to ½× again, which used to run the clock back.
  near(framesFor([100, 140, 150]), 150 + (dur - 1800) / (20 * 0.5), "back to ½×");
});

// #14493 R14: START in the PEDALS view timed a run nobody could see, and an idle run scored about half and saved it.
test("START from PEDALS returns to the corner view, and a run with no input saves no best (#14493)", () => {
  const held = { brake: 0, gas: 0, left: 0, right: 0 }, h = runHarness(null, null, held);
  const run = () => { h.go(); let n = 0; while (h.s.state().running && n++ < 2000) h.frame(16); };
  h.dom.byId("tt-view").click();
  h.frames.length = 0;                  // the explorer's chart frame
  assert.equal(h.dom.byId("tt-explore").hidden, false);
  h.go();
  assert.equal(h.s.state().running, true);
  assert.equal(h.dom.byId("tt-explore").hidden, true, "the explorer steps aside");
  assert.equal(h.dom.byId("tt-drill").hidden, false, "the run is on screen");
  assert.equal(h.dom.byId("tt-cue").hidden, false);
  assert.equal(h.dom.byId("tt-view").textContent, "PEDALS");
  let n = 0;
  while (h.s.state().running && n++ < 2000) h.frame(16);
  assert.equal(h.s.state().running, false, "the idle run finished");
  assert.equal(h.store.size, 0, "nothing is saved without input");
  const parts = h.dom.byId("tt-score").textContent.split(" · ").map(p => p.split(" ")[0]);
  assert.deepEqual(parts, ["Match", "arrow", "brake", "gas"], "the run is scored, with no best claimed");

  held.gas = 1;
  run();
  const earned = h.TT.readBest().T6;
  assert.ok(earned > 0, "a run with input saves");
  held.gas = 0;
  run();
  assert.equal(h.TT.readBest().T6, earned, "an idle run leaves the earned best alone");
  h.s.close();
});

// #15433: the page read the four arrow keys only, so A/D and rebound keys did nothing.
test("the player's key bindings drive the trainer, the arrows still do, and the corner picker keeps its keys (#15433)", () => {
  const ctx = vm.createContext({ Log: { info() {}, warn() {} } });
  vm.runInContext(src("js/input/bindings.js"), ctx, { filename: absSrc("js/input/bindings.js") });
  const InputBindings = vm.runInContext("InputBindings", ctx);
  // The arrow a key gives is the timeline's one -1/0/+1 read, so score a whole run held on that key.
  const run = (binds, press, target = { tagName: "BUTTON" }, corner = "T6") => {
    const bindings = InputBindings.create({ onKeysChanged() {}, onPadBindingChanged() {}, activePad: () => null, tv: false });
    binds(bindings);
    const h = runHarness(null, null, { brake: 0, gas: 0, left: 0, right: 0 }, bindings.keyBindings);
    h.s.choose(corner);
    let used = 0;
    const send = (type, key) => h.key({ type, target, preventDefault: () => used++, stopPropagation() {}, ...key });
    h.go();
    press(send);
    let n = 0;
    while (h.s.state().running && n++ < 2000) h.frame(16);
    const parts = Object.fromEntries(h.dom.byId("tt-score").textContent.split(" · ").map(p => p.split(" ")).map(([k, v]) => [k, parseInt(v, 10)]));
    h.s.close();
    return { ...parts, saved: h.store.size > 0, used };
  };
  const K = (code, key, more) => ({ code, key, ...more }), none = () => {}, down = k => send => send("keydown", k);
  const idle = run(none, none);
  assert.equal(idle.saved, false);
  const same = (got, want, what) => assert.deepEqual([got.Match, got.arrow, got.brake, got.gas], [want.Match, want.arrow, want.brake, want.gas], what);

  const arrows = { left: K("ArrowLeft", "ArrowLeft"), right: K("ArrowRight", "ArrowRight"), brake: K("ArrowDown", "ArrowDown"), gas: K("ArrowUp", "ArrowUp") };
  const letters = { left: K("KeyA", "a"), right: K("KeyD", "d"), brake: K("KeyS", "s"), gas: K("KeyW", "w") };
  const want = Object.fromEntries(Object.entries(arrows).map(([id, k]) => [id, run(none, down(k))]));
  for (const id of Object.keys(arrows)) {
    assert.ok(want[id].saved && want[id].used, id + ": the arrow key is input");
    const got = run(none, down(letters[id]));
    assert.ok(got.saved, id + ": the letter is input");
    same(got, want[id], id + ": the letter does what the arrow does");
  }
  assert.ok(want.right.arrow > want.left.arrow, "T6 turns right, so the two arrows score apart");

  const rebind = b => b.setKeyBinding("right", 1, "KeyL");
  same(run(rebind, down(K("KeyL", "l"))), want.right, "a rebound key steers");
  assert.equal(run(rebind, down(letters.right)).saved, false, "the key it replaced does not");
  const moved = b => { b.setKeyBinding("right", 0, "KeyJ"); b.setKeyBinding("right", 1, "KeyL"); };
  same(run(moved, down(arrows.right)), want.right, "an arrow bound to nothing still steers");
  same(run(b => b.setKeyBinding("brake", 0, "ArrowRight"), down(arrows.right)), want.brake, "an arrow bound elsewhere follows its binding");
  same(run(b => b.setKeyBinding("right", 1, "ShiftLeft"), down(K("ShiftRight", "Shift"))), want.right, "either Shift is the one bound key");

  for (const k of [letters.right, arrows.right]) {
    const got = run(none, down(k), { tagName: "SELECT" });
    assert.deepEqual([got.saved, got.used], [false, 0], k.code + " belongs to the corner picker");
  }
  assert.equal(run(none, down(K("KeyD", "d", { ctrlKey: true }))).used, 0, "a browser chord is left alone");
  const space = b => b.setKeyBinding("brake", 1, "Space");
  assert.equal(run(space, down(K("Space", " "))).used, 0, "Space still presses a focused button");
  same(run(space, down(K("Space", " ")), { tagName: "BODY" }), want.brake, "and brakes otherwise");

  // Two keys on one action: letting one go keeps the other; a release lands even from the picker.
  same(run(none, send => { send("keydown", letters.right); send("keydown", arrows.right); send("keyup", arrows.right); }), want.right, "D still held");
  const target = { tagName: "BUTTON" };
  const let1 = run(none, send => { send("keydown", letters.right); target.tagName = "SELECT"; send("keyup", letters.right); }, target);
  assert.equal(let1.saved, false, "no key sticks when focus moves to the picker");
  for (const lost of [["blur", {}], ["keydown", K("AltLeft", "Alt", { altKey: true })], ["keydown", K("MetaLeft", "Meta", { metaKey: true })]]) {
    assert.equal(run(none, send => { send("keydown", letters.right); send(...lost); }).saved, false, lost[0] + " " + (lost[1].code || "") + " lets go of a held key");
  }
});
