import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { makeDom } from "../helpers/mini-dom.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

// Each fixture is a setup a player can actually select in the sandbox.
const setups = {
  chassis: {view: "challenge", answer: "axle"},
  suspension: {view: "braking", geometry: "high", answer: "same"},
  deployment: {charge: 4},
  hybrid: {start: 4, brake: 350, clip: 250, deploy: 275},
  "brake-blend": {retained: 25, response: "fill"},
  "tyre-heat": {elapsed: 90, sliding: 70, load: 90},
  "racing-line": {apex: 55, straight: 500},
  rain: {line: "textured", tyre: "inter"},
  "pit-duel": {traffic: 0},
  stint: {finish: "hard", stopLap: 25, savingLaps: 4},
  buttons: {deadPx: "6"},
};
function cursor(x, y) {
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  return `<circle cx="${x}" cy="${y}"/>`;
}

for (const [id, setup] of Object.entries(setups)) {
  test(`Learn challenge starts open and accepts a reachable ${id} setup`, () => {
    const path = new URL("../../learn/" + id + "/lab.js", import.meta.url);
    let lesson;
    vm.runInNewContext(readFileSync(path, "utf8"), {LearnSandbox: {cursor, mount(value) { lesson = value; }}}, {filename: fileURLToPath(path)});
    const initial = Object.fromEntries(lesson.controls.map(control => [control.id, control.value]));
    for (const [key, value] of Object.entries(setup)) {
      const control = lesson.controls.find(item => item.id === key);
      assert.ok(control, key);
      if (control.options) assert.ok(control.options.some(option => option[0] === value), key);
      else {
        assert.ok(value >= control.min && value <= control.max, key);
        const steps = (value - control.min) / control.step;
        assert.ok(Math.abs(steps - Math.round(steps)) < 1e-8, key);
      }
    }
    const baseline = lesson.evaluate(initial);
    const solved = lesson.evaluate({...initial, ...setup});
    assert.equal(baseline.success, false);
    assert.equal(solved.success, true, solved.feedback);
    assert.notDeepEqual(solved.metrics, baseline.metrics);
    assert.ok(solved.explanation && solved.feedback && solved.svg);

    const replayState = id === "chassis" ? {...initial, view: "wake"} : initial;
    const input = lesson.replay.input?.(replayState);
    if (input) {
      const {min, max} = lesson.controls.find(control => control.id === input);
      assert.notEqual(lesson.evaluate({...replayState, [input]: min}).svg,
        lesson.evaluate({...replayState, [input]: max}).svg, "the replay drives the lesson's existing slider");
    } else {
      const {replay} = lesson.evaluate(replayState);
      const first = replay(0).svg;
      const sample = replay(.35).svg;
      assert.ok(first && sample && first !== sample, "playback changes the diagram across the run");
    }
    if (id === "chassis") {
      assert.equal(lesson.evaluate({...initial, view: "inspect", wheelbase: 3200, body: 850, answer: "pass"}).success, false);
      const edge = lesson.evaluate({...initial, view: "edge", answer: "pass"});
      assert.equal(edge.success, true);
      assert.deepEqual(Array.from(edge.metrics.slice(0, 2), row => row[1]), ["3,400 mm", "950 mm"]);
    }
    if (id === "suspension") {
      for (const rod of ["push", "pull"]) {
        for (const damping of ["low", "high"]) {
          for (let bump = 0; bump <= 30; bump++) {
            const {replay} = lesson.evaluate({...initial, rod, damping, bump});
            for (let i = 0; i <= 100; i++) {
              const {svg} = replay(i / 100);
              assert.equal(svg.indexOf("NaN"), -1);
              const piston = Number(svg.match(/<rect x="([0-9.]+)" y="[0-9.]+" width="6" height="8"/)?.[1]);
              assert.ok(piston >= 391 && piston + 6 <= 439, "the piston stays inside its cylinder");
            }
          }
        }
      }
    }
    if (id === "hybrid") {
      const {replay} = lesson.evaluate({...initial, start: 2, deploy: 350});
      assert.equal(replay(7 / 60).readout, "7.0 s · Deploy · 0.00 MJ · Store empty");
      const recovery = lesson.evaluate({...initial, budget: "6", deploy: 100, brake: 350, clip: 350});
      const values = Object.fromEntries(recovery.metrics);
      assert.ok(Number.parseFloat(values["Harvested this lap"]) < 6);
      assert.equal(values["Recharge blocked by allowance"], "0.00 MJ");
      assert.ok(Number.parseFloat(values["Recharge blocked by full store"]) > 0);
      assert.equal(recovery.replay(1).readout.split(" · ")[0], "60.0 s");
      assert.equal(values["Deployment time traded for super clipping"], "7 s · 0.70 MJ requested deployment");
    }
    if (id === "deployment") {
      const {replay, svg} = lesson.evaluate({...initial, curve: "overtake", gap: .95, charge: 4});
      assert.equal(replay(1).readout.split(" · ")[2], "100 kW delivered");
      const [chartX, chartY] = svg.match(/points="([^"]+)" fill="none" stroke="#65b7ff"/)[1].split(" ").at(-1).split(",").map(Number);
      const [, cursorX, cursorY] = replay(1).svg.match(/cx="([^"]+)" cy="([^"]+)"/).map(Number);
      assert.equal(chartX, cursorX);
      assert.ok(Math.abs(chartY - cursorY) < .0051);
    }
    if (id === "rain") {
      const slick = lesson.evaluate({...initial, line: "puddle", tyre: "slick"}).replay(.5);
      const wet = lesson.evaluate({...initial, line: "puddle", tyre: "wet"}).replay(.5);
      assert.notEqual(slick.readout, wet.readout);
      const entryShortfall = lesson.evaluate({...initial, line: "textured", tyre: "wet", water: 7, film: .1});
      assert.equal(entryShortfall.success, false);
      assert.ok(Number.parseFloat(entryShortfall.replay(0).readout.split(" · ")[2]) < 10);
      assert.notEqual(entryShortfall.replay(0).svg, entryShortfall.replay(.5).svg);
    }
    if (id === "pit-duel") {
      assert.equal(lesson.replay.steps, 2);
      assert.equal(lesson.evaluate({...initial, stop: 19}).success, false);
      assert.equal(lesson.evaluate({...initial, mode: "execution", stop: 19}).success, true);
      assert.equal(lesson.evaluate({...initial, ...setup, mode: "execution", stop: 19}).success, false);
    }
    if (id === "stint") {
      assert.equal(lesson.replay.first + lesson.replay.steps, 50);
      const {replay} = lesson.evaluate({...initial, fuel: 64.5});
      assert.equal(replay(1).readout, "Lap 50 · Incomplete · 0.00 kg fuel · 0.50 kg shortfall · no completed pace");
    }
  });
}

function replayFixture() {
  const dom = makeDom();
  const frames = new Map();
  let token = 0;
  const context = vm.createContext({
    document: dom.document,
    LearnAppearance: {mount(fn) { fn(false); }, drill() {}},
    ResizeObserver: class { observe() {} },
    addEventListener() {},
    requestAnimationFrame(fn) { frames.set(++token, fn); return token; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  context.window = context;
  return {
    ...dom, frames, context,
    load(...paths) {
      for (const path of paths) {
        const url = new URL("../../" + path, import.meta.url);
        vm.runInContext(readFileSync(url, "utf8"), context, {filename: fileURLToPath(url)});
      }
    },
    step(now) {
      const [id, draw] = frames.entries().next().value;
      frames.delete(id);
      draw(now);
    },
  };
}

function telemetryReplay() {
  const fixture = replayFixture();
  for (const answer of ["a", "b", "tie"]) {
    const button = fixture.document.createElement("button");
    button.setAttribute("data-answer", answer);
    fixture.body.appendChild(button);
  }
  fixture.byId("chart").getContext = () => null;
  const time = fixture.document.createElement("input");
  time.setAttribute("name", "axis");
  time.value = "time";
  const distance = fixture.document.createElement("input");
  distance.setAttribute("name", "axis");
  distance.value = "distance";
  fixture.body.append(time, distance);
  for (const lane of ["a", "b"]) {
    const ghost = fixture.document.createElement("div");
    ghost.setAttribute("data-ghost", lane);
    fixture.body.appendChild(ghost);
  }
  fixture.load("js/core/mat4.js", "js/data/telemetry-model.js",
    "learn/telemetry/model.js", "learn/replay.js", "learn/telemetry/lab.js");
  return {...fixture, time};
}

test("Telemetry conclusion and checkpoint prose read their numbers from the fixture (#11225 H4)", () => {
  const {byId, document, context} = telemetryReplay();
  const lesson = vm.runInContext("TelemetryLesson", context, {filename: fileURLToPath(import.meta.url)});
  const {lanes, from, to} = lesson.fixture;
  assert.deepEqual([from, to], [10, 90]);
  const base = lesson.analyze(lanes, from, to);
  const [minA, minB] = base.lanes.map(lane => lane.minSpeed.value);
  document.querySelector('[data-answer="a"]').click();
  const prose = byId("prediction").textContent;
  const said = prose.match(/drops to (\d+(?:\.\d+)?) km\/h while A stays at or above (\d+(?:\.\d+)?) km\/h\. A reaches (\d+(?:\.\d+)?) m about (\d+\.\d+) s sooner/);
  assert.ok(said, "conclusion prose: " + prose);
  assert.deepEqual(said.slice(1).map(Number), [minB, minA, to, Number(Math.abs(base.deltaAfter).toFixed(2))]);
  const checkpoint = lesson.readAt(lanes, 0.75, "time").lanes[0].distance;
  const strip = byId("checkpoint-delta").textContent;
  const mark = strip.match(/checkpoints · (\d+(?:\.\d)?) m: ([+−]\d+\.\d+) s · (\d+) m: /);
  assert.ok(mark, "checkpoint prose: " + strip);
  assert.equal(Number(mark[1]), Number(checkpoint.toFixed(1)), "the checkpoint is A's position at the 0.75 s alignment moment");
  const middle = lesson.readAt(lanes, checkpoint).delta;
  assert.equal(mark[2], (middle >= 0 ? "+" : "−") + Math.abs(middle).toFixed(2));
  assert.equal(Number(mark[3]), to);
});

test("VSC Next marker visits the reference restart after the lead has passed", () => {
  const {byId, dispatch, load} = replayFixture();
  byId("fixture").value = "default";
  load("learn/vsc/model.js", "learn/replay.js", "learn/vsc/lab.js");
  const duration = byId("vsc-duration");
  const timeline = byId("timeline");
  duration.value = "23";
  dispatch(duration, {type: "input"});
  timeline.value = "22";
  dispatch(timeline, {type: "input"});
  assert.equal(byId("track-clock").textContent.split(" · ")[0], "Passed marker");
  assert.equal(byId("reference-clock").textContent.split(" · ")[0], "VSC");
  byId("next").click();
  assert.equal(Number(timeline.value), 23);
  assert.equal(byId("reference-clock").textContent.split(" · ")[0], "Green");

  duration.value = "33";
  dispatch(duration, {type: "input"});
  timeline.value = "32";
  dispatch(timeline, {type: "input"});
  assert.equal(byId("reference-clock").textContent.split(" · ")[0], "Passed marker");
  byId("next").click();
  assert.equal(Number(timeline.value), 32, "no restart marker after both cars have passed");
});

// #11224 H6: the VSC replay's play, speed, reduced-motion and hidden/pagehide stops are LearnReplay's, not a copy.
test("VSC lab plays through LearnReplay on the model clock, with no rAF tick of its own", () => {
  const html = readFileSync(new URL("../../learn/vsc/index.html", import.meta.url), "utf8");
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]),
    ["../appearance.js", "../replay.js", "model.js", "lab.js", "../lab-shell.js"], "vsc/index.html loads learn/replay.js before the lab");

  // With LearnReplay stubbed, no lab control asks for a frame: the only tick is LearnReplay's.
  const stub = replayFixture();
  let options = null;
  stub.context.LearnReplay = {mount(host, opts) { options = opts; return {stop() {}, seek() {}, manual() {}, reduced() {}}; }};
  stub.byId("fixture").value = "default";
  stub.load("learn/vsc/model.js", "learn/vsc/lab.js");
  for (const id of ["next", "replay", "next", "box", "reset"]) stub.byId(id).click();
  stub.dispatch(stub.byId("timeline"), {type: "input"});
  assert.equal(stub.frames.size, 0, "vsc/lab.js has no rAF tick of its own");
  assert.deepEqual([options.realTime, options.rate, ...options.rates], [true, 3, 1, 2, 3], "model clock, 3× default");

  const {byId, document, frames, step, load} = replayFixture();
  byId("fixture").value = "default";
  load("learn/vsc/model.js", "learn/replay.js", "learn/vsc/lab.js");
  const play = byId("vsc-replay").querySelector("button");
  const rate = byId("vsc-replay").querySelector("select");
  assert.equal(play.textContent, "Play replay");
  assert.equal(rate.value, "3", "3× by default, as before");
  play.click();
  assert.equal(play.textContent, "Pause replay");
  step(0);
  step(1000);
  assert.equal(Number(byId("timeline").value), 3, "one real second at 3× is three model seconds");
  document.hidden = true;
  document.dispatchEvent({type: "visibilitychange"});
  assert.equal(frames.size, 0, "hidden stops the replay");
  assert.equal(play.textContent, "Play replay");
  document.hidden = false;
  byId("next").click();
  const marked = Number(byId("timeline").value);
  assert.ok(marked > 3, "Next marker moves on from the played position");
  play.click();
  step(5000);
  step(5500);
  assert.ok(Math.abs(Number(byId("timeline").value) - (marked + 1.5)) < 1e-6, "Play resumes from the marker");
});

test("Telemetry time replay keeps 1× speed through slow frames and stops when hidden", () => {
  const {byId, document, frames, step} = telemetryReplay();
  const play = byId("trace-replay").querySelector("button");
  play.click();
  for (const now of [0, 200, 400, 600, 800, 1000]) step(now);
  assert.equal(byId("cursor").textContent, "1.000 s");
  assert.equal(play.textContent, "Pause time replay");
  document.hidden = true;
  document.dispatchEvent({type: "visibilitychange"});
  assert.equal(frames.size, 0);
  assert.equal(play.textContent, "Play time replay");
  assert.equal(byId("cursor").textContent, "1.000 s");
});

test("Telemetry axis switching uses the other trace past the reference's last sample", () => {
  const {byId, dispatch, time} = telemetryReplay();
  byId("extend").click();
  const reference = byId("reference");
  reference.value = "1";
  dispatch(reference, {type: "change"});
  assert.equal(byId("cursor").textContent, "95.0 m");
  assert.equal(byId("time-a").textContent, "1.875");
  assert.equal(byId("time-b").textContent, "—");
  dispatch(time, {type: "change"});
  assert.equal(byId("cursor").textContent, "1.875 s");
  assert.equal(time.checked, true);
  assert.equal(reference.value, "1", "the selected comparison reference stays in place");
});

// #6459 row 8: the Aero Lab drill writes G.flow / G.session to start a Monza
// GP race; restore() (run when the drill's race ends or cannot start) must put
// them back, the flow through G's setter so Career and SeasonCal re-engage.
function element() {
  return {
    hidden: false, width: 0, height: 0,
    setAttribute() {}, append() {}, addEventListener() {}, remove() { this.removed = true; },
    getContext: () => null,
  };
}

function loadLearnDoor() {
  const path = new URL("../../js/ui/learn-door.js", import.meta.url);
  const levels = [];
  const context = {
    document: { createElement: element, body: { append() {} } },
    window: { matchMedia: () => ({ matches: false }) },
    I18n: i18nStub(),
    DrivingLine: { STRIDE: 8 },
    Tracks: { LIST: [{ id: "bahrain" }, { id: "monza" }] },
    Wind: { level: () => levels.at(-1) ?? "calm", setLevel: v => levels.push(v) },
    UiExperience: { leavePracticePick() {} },
    Float32Array,
  };
  const registry = new URL("../../js/learn-drills/registry.js", import.meta.url);
  ensureGameModes(context);
  vm.runInNewContext(readFileSync(registry, "utf8") + "\nthis.DrillRegistry = DrillRegistry;", context,
    { filename: fileURLToPath(registry) });
  const card = new URL("../../js/learn-drills/drill-card.js", import.meta.url);   // aero's guide builds through DrillCard.liveCard (#11878)
  vm.runInNewContext(readFileSync(card, "utf8") + "\nthis.DrillCard = DrillCard;", context, { filename: fileURLToPath(card) });
  const aero = new URL("../../js/learn-drills/aero.js", import.meta.url);
  vm.runInNewContext(readFileSync(aero, "utf8") + "\nthis.AeroDrill = AeroDrill;", context, { filename: fileURLToPath(aero) });
  vm.runInNewContext(readFileSync(path, "utf8") + "\nthis.LearnDoor = LearnDoor;", context,
    { filename: fileURLToPath(path) });
  context.LearnDoor.defineDrills();   // the lazy definer LearnDoor.open() runs
  return context;
}

function makeG() {
  const engaged = [];
  let flow = "career", goal = "none";
  const G = {
    state: "menu", netPlay: { active: () => false },
    get flow() { return flow; }, set flow(v) { flow = v; engaged.push(v); },
    session: "quali", trackIdx: 0, raceWeather: "wet", raceChangeable: true, raceGrid: "real",
    duel: true, raceDirtyAir: "modern",
    coach: { practiceGoal: () => goal, setPracticeGoal: v => { goal = v; } },
    startRace() { this.started = { flow, session: this.session, trackIdx: this.trackIdx }; },
  };
  return { G, engaged };
}

test("Aero Lab drill restore() puts flow and session back", () => {
  const { DrillRegistry } = loadLearnDoor();
  const { G, engaged } = makeG();
  let dirtyAir = G.raceDirtyAir;
  const drills = DrillRegistry.create(G, { setDirtyAir: level => { dirtyAir = level; }, reopenLesson() {} });
  drills.launch("aero");
  const drill = drills.active();

  assert.deepEqual(G.started, { flow: "gp", session: "race", trackIdx: 1 }, "the drill races a Monza GP");
  assert.ok(drill, "the drill is activated");

  drills.end("quit");
  assert.equal(G.flow, "career");
  assert.equal(G.session, "quali");
  assert.equal(engaged.at(-1), "career", "flow is restored through the setter (Career/SeasonCal re-engage)");
  assert.equal(G.trackIdx, 0);
  assert.equal(G.raceWeather, "wet");
  assert.equal(G.duel, true);
  assert.equal(dirtyAir, "modern");
});

function loadButtons(storage) {
  const path = new URL("../../learn/buttons/lab.js", import.meta.url);
  let lesson;
  const ctx = {LearnSandbox: {cursor, mount(value) { lesson = value; }}};
  if (storage) ctx.localStorage = {getItem: key => storage[key] ?? null};
  vm.runInNewContext(readFileSync(path, "utf8"), ctx, {filename: fileURLToPath(path)});
  return lesson;
}

test("Button Trainer's pedal curve is the game's PedalTravel.level, dead zone included", () => {
  const ctx = {performance: {now: () => 0}, requestAnimationFrame() {}};
  const pedalPath = new URL("../../js/input/pedal-travel.js", import.meta.url);
  vm.runInNewContext(readFileSync(pedalPath, "utf8") + ";this.PT = PedalTravel;", ctx, {filename: fileURLToPath(pedalPath)});
  const {level} = loadButtons().model;
  for (const curve of ["linear", "fine", "quick", "smooth"]) for (const deadPx of [0, 6, 12, 20]) {
    for (const [start, end, travel] of [[100, 20, 74], [100, 10, 50], [80, 40, 120]]) {
      const game = {press: "instant", travel, start, end, ...(curve === "linear" ? {} : {slideCurve: curve}), ...(deadPx ? {deadPx} : {})};
      for (let px = 0; px <= travel + deadPx + 30; px += 3) {
        assert.ok(Math.abs(level({start, end, travel, curve, deadPx}, px) - ctx.PT.level(game, px)) < 1e-12,
          `${curve} ${start}->${end} over ${travel} px, dead ${deadPx}, at ${px} px`);
      }
    }
  }
});

test("Button Trainer's arrow challenge is reachable and its saved-BRAKE preset reads the game's store", () => {
  const lesson = loadButtons({"apex26.touchButtonProfiles": JSON.stringify({v: 1, buttons: {brake: {start: 100, end: 20, travel: 74, slideCurve: "quick", direction: "down", deadPx: 6}}})});
  const initial = Object.fromEntries(lesson.controls.map(control => [control.id, control.value]));
  const arrows = {...initial, scenario: "arrows"};
  assert.equal(lesson.evaluate(arrows).success, false, "the shipped STANDARD arrows turn too much at 200 km/h");
  const tuned = lesson.evaluate({...arrows, speedSteer: 2, adaptive: 5, rate: 8});
  assert.equal(tuned.success, true, tuned.feedback);
  const [name, saved] = lesson.presets[0];
  assert.equal(name, "Your saved BRAKE");
  assert.equal(JSON.stringify(saved), JSON.stringify({scenario: "pedals", start: 100, end: 20, travel: 74, curve: "quick", deadPx: "6"}));
  assert.equal(lesson.evaluate({...initial, ...saved}).success, true);
  assert.equal(loadButtons().presets[0][0] === "Your saved BRAKE", false, "no store, no personal preset");
});

// LESSON COVERAGE (#6559 step 3, #7039). Every curriculum lesson has a registered LEARN drill, or a row here. PENDING is
// SHRINK-ONLY: it was seeded with the 13 lessons #6559 §2 plans a drill for, and each drill PR deletes its lesson's row
// (the test fails while a drilled lesson keeps one). TRAINERS are lessons that are already a hands-on trainer outside
// DrillRegistry (the Button Trainer lab, the Vegas thumb trainer and its on-track drill, js/learn-drills/thumb-drill.js).
const PENDING = Object.freeze([]);
const PENDING_SEED = 13;
const TRAINERS = Object.freeze(["buttons", "thumbs", "thumbs-drive"]);

/** The curriculum ids and the lessons with a registered drill: registry.js, aero.js, learn-door.js's definer and every
 *  other js/learn-drills/<id>.js (one DrillRegistry.define per file, #6559 §1a) in one context. */
function coverage() {
  const context = loadLearnDoor();
  const dir = new URL("../../js/learn-drills/", import.meta.url);
  for (const f of readdirSync(dir).filter(f => f.endsWith(".js") && f !== "registry.js" && f !== "aero.js" && f !== "drill-card.js").sort()) {
    vm.runInNewContext(readFileSync(new URL(f, dir), "utf8"), context, { filename: fileURLToPath(new URL(f, dir)) });
  }
  // define()-only drills (Aero, Undercut's three pit duels) register only through ensureDefined(), as LearnDoor.open() and
  // __apex call it; reading ids() without it once filed pit-duel as undrilled and kept a stale PENDING row green.
  vm.runInNewContext("DrillRegistry.ensureDefined()", context);
  const drilled = new Set(vm.runInNewContext("DrillRegistry.ids().map(id => DrillRegistry.get(id).lesson)", context));
  return { ids: [...context.LearnDoor.lessonIds()], drilled };
}

test("lesson coverage: every curriculum lesson has a registered drill, a PENDING row or a TRAINERS row", () => {
  const { ids, drilled } = coverage();
  assert.ok(ids.length >= 14 && ids.includes("aero"), "LearnDoor.lessonIds() reads the curriculum");
  assert.ok(drilled.has("aero"), "the Aero Lab drill is registered");
  const missing = ids.filter(id => !drilled.has(id) && !PENDING.includes(id) && !TRAINERS.includes(id));
  assert.deepEqual(missing, [], "a lesson with no drill: register one, or (a new lesson only) add a PENDING row");
  const stale = PENDING.filter(id => drilled.has(id));
  assert.deepEqual(stale, [], "a drilled lesson keeps its PENDING row: delete it in the drill's PR");
  assert.deepEqual(PENDING.filter(id => !ids.includes(id)), [], "a PENDING row names a lesson that is gone");
  assert.deepEqual(TRAINERS.filter(id => !ids.includes(id) || drilled.has(id)), [], "a TRAINERS row is gone or now drilled");
  assert.ok(PENDING.length <= PENDING_SEED, "PENDING only shrinks: a new lesson ships with its drill");
  assert.equal(new Set(PENDING).size, PENDING.length);
});

test("lesson coverage fails on an undrilled lesson with no row (positive control)", () => {
  const { ids, drilled } = coverage();
  assert.ok(drilled.has("pit-duel"), "Undercut's define() registers the pit-duel drills (via ensureDefined)");
  // take a REAL drill away, the way a deleted drill file would, and the guard names its lesson
  for (const victim of ["pit-duel", "stint"]) {
    const less = new Set([...drilled].filter(id => id !== victim));
    const missing = ids.filter(id => !less.has(id) && !PENDING.includes(id) && !TRAINERS.includes(id));
    assert.deepEqual(missing, [victim]);
  }
});

/* #13004: every Learn lab uses the shared shell (learn/lab-shell.{css,js}), and TRY IT IN THE CAR says why when the
 * game does not answer or refuses (learn/appearance.js START_WAIT_MS, apex-learn-refused). */
const SHELL_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const shellRead = (p) => readFileSync(SHELL_ROOT + p, "utf8");
const SHELL_LABS = readdirSync(SHELL_ROOT + "learn", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("all 15 labs load the shared shell: its stylesheet, and its script after lab.js", () => {
  assert.ok(SHELL_LABS.length >= 15, "every lab directory");
  for (const lab of SHELL_LABS) {
    const html = shellRead("learn/" + lab + "/index.html");
    const sheets = Array.from(html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g), m => m[1]);
    assert.equal(sheets.filter((href) => href === "../lab-shell.css").length, 1, lab + " links lab-shell.css once");
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts.at(-1), "../lab-shell.js", lab + " runs lab-shell.js last");
    assert.equal(scripts.at(-2), "lab.js", lab + " runs lab-shell.js right after lab.js");
  }
});

// #15681: the instrument leaves #learn-studio, so its two-column grid left the controls beside an empty column.
test("inside the shell a lab's studio is one column, whatever grid the lab set", () => {
  const css = shellRead("learn/lab-shell.css");
  assert.ok(css.includes("html.lab-shell .shell-panel > :is(#learn-studio, .workspace) { grid-template-columns: minmax(0, 1fr); grid-template-areas: none; }"));
  assert.ok(css.includes("html.lab-shell .shell-panel > #learn-studio > * { grid-area: auto; }"), "aero's named areas and vsc's column 2 open no second track");
  for (const lab of ["aero", "braking", "vsc"]) {
    assert.ok(!shellRead("learn/" + lab + "/style.css").includes("lab-shell"), lab + " leaves the shell layout to lab-shell.css");
  }
});

/** appearance.js in the game's LEARN frame, with a fake clock; returns the drill button and the posted messages. */
function bootDrill() {
  const dom = makeDom();
  const listeners = [], posts = [], timers = [], pageshow = [];
  const parent = { postMessage: (data) => posts.push(data) };
  const window = { frameElement: { id: "learn-lab" }, parent, location: { origin: "https://apex.test" },
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); if (type === "pageshow") pageshow.push(fn); } };
  // The shell's shared status line, beside both buttons as lab-shell.js puts it.
  const status = dom.document.createElement("p");
  status.className = "shell-drill-status";
  status.hidden = true;
  dom.document.body.appendChild(status);
  const ctx = vm.createContext({ document: dom.document, window,
    setTimeout: (fn, ms) => timers.push({ fn, ms }) , clearTimeout: () => { timers.length = 0; } });
  vm.runInContext(shellRead("learn/appearance.js") + "\nglobalThis.LearnAppearance = LearnAppearance;", ctx,
    {filename: fileURLToPath(new URL("../../learn/appearance.js", import.meta.url))});
  const launch = ctx.LearnAppearance.drill("aero", "Aero Drill", { parent: dom.document.body });
  const other = ctx.LearnAppearance.drill("wake", "Wake Drill", { parent: dom.document.body });
  const send = (data) => listeners.forEach((fn) => fn({ origin: "https://apex.test", source: parent, data }));
  return { ctx, launch, other, status, posts, timers, listeners, pageshow, send };
}

test("a second drill starting keeps the first drill's failure reason on the shared status line", () => {
  const { launch, other, status, send } = bootDrill();
  launch.click();
  send({ type: "apex-learn-refused", id: "aero", reason: "A race is already running." });
  assert.equal(status.textContent, "A race is already running.");
  other.click();
  assert.equal(other.getAttribute("data-drill-state"), "starting");
  assert.equal(status.textContent, "A race is already running.", "drill B's start leaves drill A's reason");
  assert.equal(status.hidden, false);
  launch.click();
  assert.equal(status.textContent, "", "drill A's retry clears its own reason");
});

test("a result that arrives while starting ends the wait: no Retry beside a fresh result", () => {
  const { launch, timers, send } = bootDrill();
  launch.click();
  assert.equal(timers.length, 1);
  send({ type: "apex-learn-result", id: "aero", result: { value: 1, medal: "gold", verdict: "" } });
  assert.equal(launch.getAttribute("data-drill-state"), "idle");
  assert.equal(timers.length, 0, "the NO_ANSWER timer is cleared");
});

test("a result that arrives after the wait timed out clears the stale Retry", () => {
  const { launch, timers, send } = bootDrill();
  launch.click();
  timers.at(-1).fn();
  assert.equal(launch.getAttribute("data-drill-state"), "failed");
  send({ type: "apex-learn-result", id: "aero", result: { value: 1, medal: "gold", verdict: "" } });
  assert.equal(launch.getAttribute("data-drill-state"), "idle");
  assert.doesNotMatch(launch.textContent, /^Retry/, "the idle label, not the stale Retry");
});

test("a page restored from the back-forward cache returns a starting button to idle", () => {
  const { launch, pageshow } = bootDrill();
  launch.click();
  pageshow.forEach((fn) => fn({ persisted: false }));
  assert.equal(launch.getAttribute("data-drill-state"), "starting", "a normal load changes nothing");
  pageshow.forEach((fn) => fn({ persisted: true }));
  assert.equal(launch.getAttribute("data-drill-state"), "idle");
  assert.equal(launch.getAttribute("aria-busy"), "false");
});

test("one message listener serves every drill on the page (#12956 R1)", () => {
  assert.equal(bootDrill().listeners.length, 1);
});

test("a tap the game never answers says why after START_WAIT_MS and offers a retry", () => {
  const { ctx, launch, posts, timers } = bootDrill();
  assert.equal(launch.getAttribute("data-drill-state"), "idle");
  launch.click();
  assert.equal(posts.length, 1);
  assert.equal(launch.getAttribute("data-drill-state"), "starting");
  launch.click();
  assert.equal(posts.length, 1, "a second tap while starting posts nothing");
  assert.equal(timers.at(-1).ms, ctx.LearnAppearance.START_WAIT_MS);
  assert.equal(ctx.LearnAppearance.START_WAIT_MS, 4000);
  timers.at(-1).fn();
  assert.equal(launch.getAttribute("data-drill-state"), "failed");
  assert.equal(launch.textContent, "Retry: Aero Drill");
  assert.equal(launch.title, "The game did not answer. Close any other screen and try again.");
  launch.click();
  assert.equal(posts.length, 2, "Retry posts again");
});

test("a refusal from the game shows its reason; another drill's refusal does not", () => {
  const { launch, send } = bootDrill();
  launch.click();
  send({ type: "apex-learn-refused", id: "wake", reason: "Not this one" });
  assert.equal(launch.getAttribute("data-drill-state"), "starting");
  send({ type: "apex-learn-refused", id: "aero", reason: "A race is already running." });
  assert.equal(launch.getAttribute("data-drill-state"), "failed");
  assert.equal(launch.title, "A race is already running.");
});
