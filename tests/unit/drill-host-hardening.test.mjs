/* drill-host-hardening.test.mjs — #7246: a failed Thumb start cleans up, the two drill hosts exclude each other,
 * card keys stay inert under pause / in inputs, NaN keeps the stored best, a throwing sample never escapes tick().
 * Run: node --test tests/unit/drill-host-hardening.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

const src = rel => readFileSync(absSrc(rel), "utf8");
function el() {
  const e = { hidden: false, children: [], dataset: {}, style: {}, setAttribute() {}, addEventListener(t, f) { (e.l ||= {})[t] = f; },
    append(...c) { e.children.push(...c); }, replaceChildren() {}, remove() { e.removed = true; }, focus() {}, click() { e.l?.click?.({}); } };
  return e;
}
function load(files, extra = {}) {
  const byId = {};
  const ctx = { Log: { info() {}, warn() {}, debug() {} }, performance: { now: () => 0 },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, window: { addEventListener() {}, removeEventListener() {} },
    document: { createElement: el, body: { append() {} }, getElementById: id => byId[id] || null, addEventListener() {}, removeEventListener() {} },
    Tracks: { LIST: [{ id: "vegas" }, { id: "monza" }] }, ...extra };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  for (const rel of files) vm.runInContext(src(rel), ctx, { filename: absSrc(rel) });
  vm.runInContext("for (const n of ['ThumbDrill','DrillRegistry','DrillCard']) { try { this[n] = eval(n); } catch (e) {} }", ctx);
  return { ctx, byId };
}
function makeG(over = {}) {
  const log = [];
  let goal = "none";
  const G = { state: "menu", netPlay: { active: () => false }, flow: "career", session: "quali", trackIdx: 1,
    coach: { practiceGoal: () => goal, setPracticeGoal: v => { goal = v; } }, startRace: () => new Promise(() => {}), ...over };
  return { G, log };
}

test("Thumb: a rejecting startRace restores flow/session/track and runs onFail at once", async () => {
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"], { MenuQuitTail: { keepFlow() {} } });
  const { G } = makeG({ startRace: () => Promise.reject(new Error("load")) });
  let fails = 0;
  assert.equal(ctx.ThumbDrill.launch(G, { onFail: () => fails++ }), true);
  await new Promise(r => setImmediate(r));
  assert.equal(fails, 1);
  assert.deepEqual([G.flow, G.session, G.trackIdx], ["career", "quali", 1]);
  assert.equal(ctx.ThumbDrill.state(), null, "the drill is gone");
});

test("Thumb: a sync throw and the 5 s no-race timeout both run onFail once", () => {
  let now = 0;
  const frames = [];
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"],
    { MenuQuitTail: { keepFlow() {} }, performance: { now: () => now }, requestAnimationFrame: f => frames.push(f) });
  let a = 0;
  assert.equal(ctx.ThumbDrill.launch(makeG({ startRace() { throw new Error("x"); } }).G, { onFail: () => a++ }), false);
  assert.equal(a, 1);
  let b = 0;
  const { G } = makeG();
  assert.equal(ctx.ThumbDrill.launch(G, { onFail: () => b++ }), true);
  now = 6000;
  frames.pop()();
  assert.equal(b, 1);
  assert.equal(G.session, "quali");
});

test("the hosts exclude each other, both ways", () => {
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js", "js/learn-drills/registry.js"],
    { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  ctx.DrillRegistry.define({ id: "t", lesson: "t", setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" }, begin: () => true, score() {} });
  const { G } = makeG({ raceDirtyAir: "x" });
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {} });
  G.drills = () => host;
  assert.equal(ctx.ThumbDrill.launch(G), true);
  assert.equal(host.launch("t"), false, "registry refuses while Thumb is live");
  ctx.ThumbDrill.stop();
  assert.equal(host.launch("t"), true);
  assert.equal(ctx.ThumbDrill.launch(G), false, "Thumb refuses while a registry drill is live");
});

test("DrillCard: Escape/R are inert under the pause menu and in inputs; NaN keeps the best", () => {
  const { ctx, byId } = load(["js/learn-drills/drill-card.js"]);
  let handler = null;
  ctx.document.addEventListener = (t, f) => { if (t === "keydown") handler = f; };
  const C = ctx.DrillCard;
  let backs = 0;
  let paused = true;
  C.show({ title: "x", value: 1, unit: "u" }, { retry() {}, back: () => backs++, paused: () => paused });
  const key = (e) => handler({ key: "Escape", preventDefault() {}, stopPropagation() {}, ...e });
  byId.pausemenu = { hidden: false };
  key({}); assert.equal(backs, 0, "pause menu open");
  byId.pausemenu = { hidden: true };
  key({ target: { tagName: "INPUT" } }); assert.equal(backs, 0, "typing in an input");
  key({}); assert.equal(backs, 0, "G.paused with the pause menu hidden (settings, photo mode)");
  paused = false;
  key({}); assert.equal(backs, 1, "Escape reaches BACK once nothing blocks it");
  const store = { d: {}, get: (k, f) => store.d[k] ?? f, set: (k, v) => { store.d[k] = v; } };
  C.record(store, "a|b", { value: 5, medal: null });
  C.record(store, "a|b", { value: NaN, medal: null });
  assert.equal(C.read(store)["a|b"].best, 5);
});

test("registry tick: a throwing sample does not propagate and drops the run", () => {
  const { ctx } = load(["js/learn-drills/registry.js"], { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  ctx.DrillRegistry.define({ id: "t", lesson: "t", goal: "g", setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" },
    begin: () => true, score() {}, sample() { throw new Error("boom"); } });
  const { G } = makeG({ raceDirtyAir: "x", player: { prog: 1 } });
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, insights: () => ({ summary: () => ({ drill: { mode: "g", done: false } }) }) });
  assert.equal(host.launch("t"), true);
  G.state = "race";
  assert.equal(host.tick(), null);
  assert.equal(host.state().live, false);
});

// #7414 (ledger #7346 row 10): a keyup lost to a blur (alt-tab, a system sheet) left the drill's arrow held.
test("Thumb: a window blur releases a held arrow key, and stop() removes the blur listener", () => {
  const on = {};
  const win = { addEventListener(t, f) { (on[t] ||= new Set()).add(f); }, removeEventListener(t, f) { on[t]?.delete(f); } };
  const fire = (t, e = {}) => { for (const f of on[t] || []) f({ type: t, ...e }); };
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"], { MenuQuitTail: { keepFlow() {} }, window: win });
  const { G } = makeG();
  assert.equal(ctx.ThumbDrill.launch(G), true);
  fire("keydown", { key: "ArrowLeft" });
  assert.equal(ctx.ThumbDrill.state().arrow, -1, "the arrow is held");
  fire("blur");
  assert.equal(ctx.ThumbDrill.state().arrow, 0, "the blur released it: no keyup will come");
  ctx.ThumbDrill.stop();
  assert.equal(on.blur.size, 0, "stop() removed the blur listener");
  assert.equal(on.keydown.size + on.keyup.size, 0);
});

// #8338: learn-door must not re-list every descriptor define(); host busy checks live on DrillRegistry.
test("#8338: LearnDoor delegates registration to DrillRegistry.ensureDefined only", () => {
  const door = src("js/ui/learn-door.js");
  assert.equal(/DrillRegistry\.ensureDefined/.test(door), true);
  for (const sym of ["TorqueDrill", "GripDrill", "HarvestDrill", "AeroDrill\\.descriptor"]) {
    assert.equal(new RegExp(sym).test(door), false);
  }
  const reg = src("js/learn-drills/registry.js");
  assert.equal(/registryHostBusy/.test(reg) && /thumbHostBusy/.test(reg) && /ensureDefined/.test(reg), true);
  assert.equal(/globalThis\.UndercutDrill/.test(reg), true, "pit-duel descriptors register only through ensureDefined");
  assert.equal(/DrillRegistry\.registryHostBusy/.test(src("js/learn-drills/thumb-drill.js")), true);
});

// #10220: three throw paths in the drill hosts.
const TSETUP = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" };
function registryHost(defs) {
  const { ctx } = load(["js/learn-drills/registry.js"], { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  for (const d of defs) ctx.DrillRegistry.define({ lesson: d.id, setup: TSETUP, begin: () => true, score() {}, ...d });
  const { G } = makeG({ raceDirtyAir: "x" });
  return { G, host: ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} }) };
}

test("#10220 L1: a throwing restore still clears the drill, so a second launch() succeeds", () => {
  let undos = 0;
  const { G, host } = registryHost([{ id: "t", stage: () => () => { undos++; throw new Error("undo"); } }]);
  assert.equal(host.launch("t"), true);
  assert.throws(() => host.end("quit"), /undo/);
  assert.equal(undos, 1);
  G.state = "menu";
  assert.equal(host.launch("t"), true, "no 'ANOTHER DRILL IS STILL RUNNING' wedge");
});

test("#10220 L2: a throwing guide() makes launch() return false, not throw", () => {
  const { host } = registryHost([{ id: "g", guide() { throw new Error("guide"); } }, { id: "t" }]);
  assert.equal(host.launch("g"), false);
  assert.equal(host.launch("t"), true, "nothing was left running");
});

// #10640: the sim drills' shared teardown (L6), the registry restore's guarded undo (L1), the guarded branch pump (L2).
// The real registry, SimDrill and the three sim drills on a stub G. Every teardown step reports to `probe`, and the step
// named by probe.boom throws. SimDrill is the real module with create() wrapped, so the queue's cancel reports too.
const SIM_STEPS = { vsc: ["hide", "cancel", "caution", "freeze", "unwear"], stint: ["hide", "cancel", "freeze", "unwear"],
  "pit-duel": ["hide", "cancel", "release", "freeze", "unwear"] };
function simHost(extra = {}) {
  const probe = { hits: [], warns: [], boom: null, frames: [], sims: [] };
  const hit = (n) => { probe.hits.push(n); if (probe.boom === n) throw new Error(n + " broke"); };
  const node = () => ({ style: {}, dataset: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, remove: () => hit("hide") });
  const tracks = ["redbull", "hungaroring", "monza"].map((id) => ({ id }));
  const ctx = { Log: { info() {}, debug() {}, warn: (...a) => probe.warns.push(a.join(" ")) }, __hit: hit, __sims: probe.sims,
    requestAnimationFrame: (f) => probe.frames.push(f), cancelAnimationFrame() {},
    document: { createElement: node, body: { appendChild() {} } }, Tracks: { LIST: tracks },
    MenuQuitTail: { keepFlow: () => hit("keepFlow") }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} },
    RealRace: { seatOnRoad() {} }, TrackLine: { at: () => ({ x: 0 }) }, ...extra };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  vm.runInContext(src("js/learn-drills/registry.js"), ctx, { filename: absSrc("js/learn-drills/registry.js") });
  const core = src("js/learn-drills/sim-drill.js").replace("const SimDrill = (function", "const SimDrillCore = (function");
  assert.notEqual(core, src("js/learn-drills/sim-drill.js"), "sim-drill.js still declares `const SimDrill = (function`");
  vm.runInContext(core + `
const SimDrill = Object.freeze({ ...SimDrillCore, create(G, o) {
  const s = SimDrillCore.create(G, o), cancel = s.cancel;
  s.cancel = () => { __hit("cancel"); cancel(); };
  __sims.push(s);
  return s;
} });`, ctx, { filename: absSrc("js/learn-drills/sim-drill.js") });
  for (const f of ["vsc", "stint", "undercut"]) vm.runInContext(src(`js/learn-drills/${f}.js`), ctx, { filename: absSrc(`js/learn-drills/${f}.js`) });
  vm.runInContext("UndercutDrill.define(); Object.assign(this, { DrillRegistry, SimDrill, VscDrill, StintDrill, UndercutDrill })", ctx);
  let wear = "off";
  const cars = [0, 1, 2, 3].map((id) => ({ id }));
  const G = { state: "count", netPlay: { active: () => false }, flow: "career", session: "quali", trackIdx: 0, raceDirtyAir: "x",
    track: { total: 4000 }, cars, player: cars[0], tyres: { on: () => true }, pits: { toEntry: () => 100, arm() {} },
    vTop: () => 80, simSeed() {}, startRace() {}, goRolling: () => true,
    coach: { captureWorld: () => ({}), restoreWorld() {}, practiceGoal: () => "none", setPracticeGoal: () => hit("goal") },
    agentCtl: { freeze: (v) => { if (!v) hit("freeze"); } }, holdCaution: () => hit("caution"),
    get raceTyreWear() { return wear; }, set raceTyreWear(v) { if (v !== "real") hit("unwear"); wear = v; } };
  return { ctx, probe, G };
}
/** releaseWheel's first read is r.wheel: a getter on the VM's Object.prototype reports (and maybe throws) for it. */
function withWheelProbe(ctx, f) {
  vm.runInContext("Object.defineProperty(Object.prototype, 'wheel', { configurable: true, get() { __hit('release'); }, set() {} })", ctx);
  try { return f(); } finally { vm.runInContext("delete Object.prototype.wheel", ctx); }
}

test("#10640 L6: every sim drill's teardown runs each step even when another throws (vsc, stint, pit duel)", () => {
  for (const [id, steps] of Object.entries(SIM_STEPS)) {
    for (const boom of [null, ...steps]) {
      const { ctx, probe, G } = simHost();
      const d = ctx.DrillRegistry.get(id), at = id + (boom ? " / " + boom + " throws" : "");
      const undo = d.stage(G);
      assert.equal(G.raceTyreWear, "real", at + ": real wear staged");
      assert.equal(d.begin(G, {}), true, at);
      ctx.SimDrill.panel({ title: "RUNNING", lines: [] });
      probe.boom = boom;
      assert.doesNotThrow(() => withWheelProbe(ctx, undo), at);
      assert.deepEqual(probe.hits, steps, at + ": every step ran, in order");
      const tw = probe.warns.filter((w) => / teardown: /.test(w));
      assert.deepEqual(tw.map((w) => w.includes(boom + " broke")), boom ? [true] : [], at + ": only the throw is logged");
      if (boom !== "hide") assert.equal(ctx.SimDrill.shown(), null, at + ": the card is gone");
      if (boom !== "unwear") assert.equal(G.raceTyreWear, "off", at + ": the staged wear is undone");
      const drill = { vsc: ctx.VscDrill, stint: ctx.StintDrill, "pit-duel": ctx.UndercutDrill }[id];
      assert.equal(drill.state(), null, at + ": the run is forgotten");
    }
  }
});

test("#10640 L1: a throwing setPracticeGoal in restore still runs the stage undo and the quit tail", () => {
  const { ctx, probe, G } = simHost();
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
  G.state = "menu";
  assert.equal(host.launch("vsc"), true);
  G.state = "count";
  assert.equal(host.active().begin(), true);
  ctx.SimDrill.panel({ title: "BOX OR STAY", lines: [] });
  assert.notEqual(ctx.SimDrill.shown(), null);
  probe.boom = "goal";
  assert.throws(() => host.end("quit"), /goal broke/);
  assert.deepEqual(probe.hits, ["goal", "hide", "cancel", "caution", "freeze", "unwear", "keepFlow"],
    "the drill's undo (freeze(false), the hold, the card, the wear) and keepFlow ran after the throw");
  assert.equal(ctx.SimDrill.shown(), null, "no card outlives the drill");
  assert.equal(G.raceTyreWear, "off");
  assert.equal(host.active(), null);
});

test("#10640 L2: a branch step that throws ends on the drill's failure card, the queue empty and reusable", async () => {
  const jobs = [];
  let throwing = true;
  const DrillFork = { create: () => ({ fork: () => ({}), cancel: (j) => { j.cancelled = true; },
    branch: () => { const j = { state: "running" }; jobs.push(j); return j; },
    step: () => { if (throwing) throw new Error("HudStrategy broke"); return false; },
    run: () => { throw new Error("run broke"); } }) };
  const { ctx, probe, G } = simHost({ DrillFork });
  const d = ctx.DrillRegistry.get("pit-duel");
  const undo = d.stage(G);
  assert.equal(d.begin(G, {}), true);
  await new Promise((r) => setImmediate(r));   // ready(): DrillFork is there, so the drill measures the field
  assert.equal(ctx.UndercutDrill.state().phase, "measuring");
  const sim = probe.sims[0];
  assert.equal(sim.busy(), true, "the pace branch is queued");
  probe.frames.shift()();   // the pump: its step throws
  assert.equal(probe.frames.length, 0, "no reschedule after the throw");
  assert.equal(sim.busy(), false);
  assert.equal(jobs[0].cancelled, true, "the throwing job was cancelled, not left at queue[0]");
  assert.equal(ctx.UndercutDrill.state().phase, "failed");
  assert.deepEqual(ctx.SimDrill.shown().split("\n"), ["THE PIT DUEL COULD NOT RUN", "A branch threw: HudStrategy broke", "RETRY", "QUIT"]);
  assert.ok(probe.warns.some((w) => /sim drill branch threw/.test(w)));
  throwing = false;
  const done = [];
  assert.doesNotThrow(() => sim.run(sim.fork(), [{ key: "x", decisions: [], until: { seconds: 1 } }], (o) => done.push(o)));
  assert.equal(sim.busy(), true);
  probe.frames.shift()();
  assert.equal(sim.busy(), true, "a fresh branch steps normally");
  // drain() is guarded the same way (a run that throws).
  assert.doesNotThrow(() => sim.drain());
  assert.equal(sim.busy(), false);
  assert.deepEqual(done, []);
  // A failure card that itself throws stays inside the pump (the rAF callback).
  throwing = true;
  sim.run(sim.fork(), [{ key: "y", decisions: [], until: { seconds: 1 } }], () => {});
  probe.boom = "cancel";   // undercut's failed() calls r.sim.cancel() unguarded
  assert.doesNotThrow(() => probe.frames.shift()());
  assert.equal(sim.busy(), false);
  assert.ok(probe.warns.some((w) => /onFail threw: cancel broke/.test(w)));
  probe.boom = null;
  withWheelProbe(ctx, undo);
});
