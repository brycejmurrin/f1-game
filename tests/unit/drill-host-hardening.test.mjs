/* drill-host-hardening.test.mjs — #7246 (and #11026 R9 lifecycle/scoring, at the end): a failed Thumb start cleans up, the two drill hosts exclude each other,
 * card keys stay inert under pause / in inputs, NaN keeps the stored best, a throwing sample never escapes tick().
 * Run: node --test tests/unit/drill-host-hardening.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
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

test("Thumb: a sync throw and the 5 s no-race timeout both run onFail once", async () => {
  let now = 0;
  const frames = [];
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"],
    { MenuQuitTail: { keepFlow() {} }, performance: { now: () => now }, requestAnimationFrame: f => frames.push(f) });
  let a = 0;
  assert.equal(ctx.ThumbDrill.launch(makeG({ startRace() { throw new Error("x"); } }).G, { onFail: () => a++ }), false);
  assert.equal(a, 1);
  let b = 0;
  const { G } = makeG({ startRace: () => Promise.resolve(false) });
  assert.equal(ctx.ThumbDrill.launch(G, { onFail: () => b++ }), true);
  await Promise.resolve();
  now = 6000;
  frames.pop()();
  assert.equal(b, 1, "5 s in menu after startRace settled without a race");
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

// #12616: a non-finite score prints "—", never "NO MEDAL · NaN".
test("DrillCard.show: a non-finite value prints a dash, not NaN", () => {
  const { ctx } = load(["js/learn-drills/drill-card.js"]);
  let card = null;
  ctx.document.body.append = (c) => { card = c; };
  const medalText = (value) => {
    ctx.DrillCard.show({ title: "x", value, unit: "m" }, { retry() {}, back() {} });
    const find = (n) => !n || typeof n !== "object" ? null : n.id === "drill-card-medal" ? n : (n.children || []).map(find).find(Boolean) || null;
    return find(card)?.textContent;
  };
  for (const value of [NaN, Infinity, undefined]) assert.equal(medalText(value), "NO MEDAL · —", String(value));
  assert.equal(medalText(2.25), "NO MEDAL · 2.3 m", "a finite value still prints");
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

// #12614 rows 2-3: a persistent tick throw warned every frame; a throwing abort escaped Pause RESTART.
test("registry tick: a persistent throw warns once per launch, again after RETRY", () => {
  const warns = [];
  const { ctx } = load(["js/learn-drills/registry.js"], { Log: { info() {}, debug() {}, warn: (_, m) => warns.push(m) },
    MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  ctx.DrillRegistry.define({ id: "t", lesson: "t", goal: "g", setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" },
    begin: () => true, score() {}, sample() { throw new Error("boom"); } });
  const { G } = makeG({ raceDirtyAir: "x", player: { prog: 1 } });
  const host = ctx.DrillRegistry.create(G, { retry: () => true, setDirtyAir() {}, insights: () => ({ summary: () => ({ drill: { mode: "g", done: false } }) }) });
  assert.equal(host.launch("t"), true);
  G.state = "race";
  for (let k = 0; k < 30; k++) assert.equal(host.tick(), null);
  assert.equal(warns.filter((m) => /drill tick failed/.test(m)).length, 1, "one warn over 30 throwing ticks");
  host.retry();
  for (let k = 0; k < 30; k++) host.tick();
  assert.equal(warns.filter((m) => /drill tick failed/.test(m)).length, 2, "RETRY re-arms the warn once");
});

test("registry restart: a throwing abort is logged and RESTART still returns true", () => {
  const warns = [];
  const { ctx } = load(["js/learn-drills/registry.js"], { Log: { info() {}, debug() {}, warn: (_, m) => warns.push(m) },
    MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  ctx.DrillRegistry.define({ id: "t", lesson: "t", setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" },
    begin: () => true, score() {}, abort() { throw new Error("abort boom"); } });
  const { G } = makeG({ raceDirtyAir: "x" });
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {} });
  assert.equal(host.launch("t"), true);
  assert.equal(host.restart(), true);
  assert.ok(warns.some((m) => /abort threw: abort boom/.test(m)), JSON.stringify(warns));
  assert.ok(host.active(), "the drill stays live for the restarted race");
});

// #7414 (ledger #7346 row 10): a keyup lost to a blur (alt-tab, a system sheet) left the drill's arrow held.
test("Thumb: a window blur releases a held arrow key, and stop() removes the blur listener", () => {
  const on = {};
  const win = { addEventListener(t, f) { (on[t] ||= new Set()).add(f); }, removeEventListener(t, f) { on[t]?.delete(f); } };
  const fire = (t, e = {}) => { for (const f of on[t] || []) f({ type: t, ...e }); };
  const { ctx } = load(["js/ui/thumb-trainer.js", "js/learn-drills/thumb-drill.js"], { MenuQuitTail: { keepFlow() {} }, window: win, Input: {} });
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
  assert.equal(/"pit-duel": \(\) => UndercutDrill/.test(reg), true, "pit-duel descriptors register only through ensureDefined (a const: #11401)");
  assert.equal(/DrillRegistry\.registryHostBusy/.test(src("js/learn-drills/thumb-drill.js")), true);
});

// #10220: three throw paths in the drill hosts.
const TSETUP = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" };
function registryHost(defs, globals = {}) {
  const { ctx } = load(["js/learn-drills/registry.js"], { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} }, ...globals });
  for (const d of defs) ctx.DrillRegistry.define({ lesson: d.id, setup: TSETUP, begin: () => true, score() {}, ...d });
  const { G } = makeG({ raceDirtyAir: "x" });
  return { G, cardUp: () => ctx.DrillRegistry.cardUp(), host: ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} }) };
}

test("#14490: a card action (DRIVE OUT-LAP) takes the result down with the card, so the race is not held for it", () => {
  let port, next, ran = 0;
  const DrillCard = { medalOf: () => "gold", record: () => ({ row: null }), hide() {}, show(r, actions) { next = actions.next; } };
  const { host, cardUp } = registryHost([{ id: "a", begin: (_, p) => { port = p; return true; } }], { DrillCard });
  assert.equal(cardUp(), false, "no drill");
  assert.ok(host.launch("a") && host.begin());
  assert.equal(cardUp(), false, "no result yet");
  port.result({ value: 1, unit: "of 3" }, { label: "DRIVE OUT-LAP", run: () => { ran++; } });
  assert.equal(cardUp(), true);
  next.run();
  assert.deepEqual([ran, cardUp(), host.state().result], [1, false, null]);
  next.run();
  assert.equal(ran, 1, "a detached card's button does nothing");
});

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

test("#11401 D3: the host's laps() is the live drill's race length (pit duel 11), 0 with none: the loading card's laps", () => {
  const { ctx, G } = simHost();
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
  assert.equal(host.laps(), 0, "no drill: game.js falls back to raceLaps");
  G.state = "menu";
  assert.equal(host.launch("pit-duel"), true);
  assert.equal(host.laps(), 11, "the pit duel races 11 laps, not 1");
  host.end("quit");
  assert.equal(host.laps(), 0);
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

// #11026 (Gemini R9, G407–G416): LEARN drill lifecycle leaks across RESTART and RETRY,
// and scoring that misjudged runs. The real drill modules on a stub G in a Node VM (no game boot):
//   G407 pause RESTART mid-drill (host.restart(), game.js pm-restart) leaves no running pump and no card;
//   G408 the pit duel's RETRY after ready() = false shows the failure card again, no TypeError;
//   G409 a 3-substep frame that empties the store (deploying already false) still medals;
//   G410 the stint round's parked player is seated, so tick 1's bicycle pose is the parked one;
//   G411 the pit duel's simSeed is restored on exit;
//   G412 the charge chips read the NEUTRAL plan stage() set before the first click;
//   G414 a grip run with no firm brake earns no medal;
//   G415 a failed higher Dive run keeps its own verdict;
//   G416 a launch rollback runs restore() even when quitToMenu throws, and before it.
const run = loadJs;
const flush = () => new Promise((r) => setImmediate(r));
const SETUP = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "calm" };

/** A DOM node rich enough for SimDrill.panel, DrillCard.liveCard stubs and the charge chips. */
function node(tag) {
  const e = { tagName: String(tag || "div").toUpperCase(), hidden: false, children: [], dataset: {}, style: {}, textContent: "",
    setAttribute() {}, getAttribute() { return null; }, appendChild(c) { e.children.push(c); return c; }, append(...c) { e.children.push(...c); },
    addEventListener(t, f) { (e.l ||= {})[t] = f; }, remove() { e.removed = true; }, focus() {}, click() { e.l?.click?.({}); } };
  return e;
}

function context(extra = {}) {
  const warns = [], frames = [];
  const ctx = { Log: { info() {}, debug() {}, warn: (...a) => warns.push(a.join(" ")) }, performance: { now: () => 0 },
    requestAnimationFrame: (f) => frames.push(f), cancelAnimationFrame() {},
    document: { createElement: node, body: { appendChild() {}, append() {} }, getElementById: () => null, addEventListener() {}, removeEventListener() {} },
    Tracks: { LIST: ["redbull", "hungaroring", "monza"].map((id) => ({ id })) },
    MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} },
    RealRace: { seatOnRoad() {} }, TrackLine: { at: () => ({ x: 0 }) }, ...extra };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  return { ctx, warns, frames };
}

/** The registry, SimDrill and the three sim drills, with a counting DrillFork (fork, branch, step) when `fork`. */
function simWorld({ fork = true } = {}) {
  const forkLog = { steps: 0, cancels: 0 };
  const DrillFork = { create: () => ({ fork: () => ({}), branch: () => ({ state: "running" }), cancel() { forkLog.cancels++; },
    step() { forkLog.steps++; return false; }, run() {} }) };
  const w = context(fork ? { DrillFork } : {});
  run(w.ctx, "js/learn-drills/registry.js");
  w.ctx.__sims = [];
  const core = src("js/learn-drills/sim-drill.js").replace("const SimDrill = (function", "const SimDrillCore = (function");
  assert.notEqual(core, src("js/learn-drills/sim-drill.js"), "sim-drill.js still declares `const SimDrill = (function`");
  vm.runInContext(core + "\nconst SimDrill = Object.freeze({ ...SimDrillCore, create(G, o) { const s = SimDrillCore.create(G, o); __sims.push(s); return s; } });",
    w.ctx, { filename: absSrc("js/learn-drills/sim-drill.js") });
  for (const f of ["vsc", "stint", "undercut"]) run(w.ctx, `js/learn-drills/${f}.js`);
  vm.runInContext("UndercutDrill.define(); Object.assign(this, { DrillRegistry, SimDrill, VscDrill, StintDrill, UndercutDrill })", w.ctx);
  let seed = 7, stream = 7, wear = "off", frozen = false;
  const cars = [0, 1, 2, 3].map((id) => ({ id, x: 0, px: 0 }));
  const G = { state: "count", netPlay: { active: () => false }, flow: "career", session: "quali", trackIdx: 0, raceDirtyAir: "x",
    track: { total: 4000 }, cars, player: cars[0], tyres: { on: () => true }, pits: { toEntry: () => 100, arm() {} },
    vTop: () => 80, startRace() {}, goRolling: () => true, quitToMenu() {},
    simSeed(v, s) { if (v !== undefined) { seed = v; stream = typeof s === "number" ? s : v; } return s === true ? stream : seed; },
    coach: { captureWorld: () => ({}), restoreWorld() {}, practiceGoal: () => "none", setPracticeGoal() {} },
    agentCtl: { freeze: (v) => { frozen = v; } }, holdCaution() {},
    get raceTyreWear() { return wear; }, set raceTyreWear(v) { wear = v; } };
  return { ...w, G, forkLog, frozen: () => frozen };
}

test("G407: pause RESTART mid-drill leaves no running pump and no card (vsc, stint, pit duel)", async () => {
  for (const [id, name] of [["vsc", "VscDrill"], ["stint", "StintDrill"], ["pit-duel", "UndercutDrill"]]) {
    const w = simWorld(), { ctx, G } = w;
    const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
    G.state = "menu";
    assert.equal(host.launch(id), true, id);
    G.state = "count";
    assert.equal(host.active().begin(), true, id);
    await flush();   // ready(): the counting DrillFork loads; the round staging on this stub G may end on a card
    assert.ok(ctx[name].state(), id + ": a live run");
    const sim = ctx.__sims.at(-1);
    sim.run({}, [{ key: "a", decisions: [], until: { seconds: 1 } }], () => {});   // a branch in flight
    assert.equal(sim.busy(), true);
    assert.ok(w.frames.length > 0, id + ": the pump is scheduled");
    ctx.SimDrill.panel({ title: "RUNNING", lines: [] });
    const steps = w.forkLog.steps;
    assert.equal(host.restart(), true, id);   // what game.js pm-restart calls before startRace()
    for (const f of w.frames.splice(0)) f();
    assert.equal(w.forkLog.steps, steps, id + ": no frame pump stepped a branch after RESTART");
    assert.equal(sim.busy(), false, id + ": the queue is empty");
    assert.equal(ctx.SimDrill.shown(), null, id + ": no card over the countdown");
    assert.equal(ctx[name].state(), null, id + ": the run is forgotten");
    assert.equal(w.frozen(), false, id + ": the freeze is released");
    assert.ok(host.active(), id + ": the drill itself stays live for the restarted race");
  }
});

test("G407: a second begin() supersedes the first run (no orphaned card or queue)", async () => {
  const w = simWorld(), { ctx, G } = w;
  const d = ctx.DrillRegistry.get("stint");
  d.stage(G);
  assert.equal(d.begin(G, {}), true);
  await flush();
  ctx.SimDrill.panel({ title: "ROUND 1", lines: [] });
  const cancels = w.forkLog.cancels;
  d.abort(G);
  assert.equal(ctx.SimDrill.shown(), null);
  assert.equal(ctx.StintDrill.state(), null);
  assert.ok(w.forkLog.cancels >= cancels);
  assert.equal(d.begin(G, {}), true, "begin() after abort");
});

test("G408: the pit duel's RETRY after ready() = false shows the failure card, no TypeError", async () => {
  const w = simWorld({ fork: false }), { ctx, G } = w;
  const d = ctx.DrillRegistry.get("pit-duel");
  d.stage(G);
  assert.equal(d.begin(G, {}), true);
  await flush();
  assert.equal(ctx.UndercutDrill.state().phase, "failed");
  assert.notEqual(ctx.SimDrill.shown(), null, "the failure card is up");
  let ok;
  assert.doesNotThrow(() => { ok = d.retry(G, {}); });
  assert.equal(ok, true);
  await flush();
  assert.equal(ctx.UndercutDrill.state().phase, "failed", "back on the failure card, not MEASURING");
  assert.notEqual(ctx.SimDrill.shown(), null, "the failure card is still up");
  assert.deepEqual(w.warns.filter((m) => m.indexOf("TypeError") >= 0 || m.indexOf("Cannot read") >= 0), [], "no TypeError logged");
});

test("G411: the pit duel restores simSeed (seed and stream) on exit", () => {
  const { ctx, G } = simWorld();
  G.simSeed(4242, 99);
  const undo = ctx.DrillRegistry.get("pit-duel").stage(G);
  G.simSeed(117);   // what measure() and every round do
  undo();
  assert.equal(G.simSeed(), 4242);
  assert.equal(G.simSeed(undefined, true), 99);
});

test("G410: the stint round seats the parked player, so tick 1 keeps the parked pose", async () => {
  const seated = [];
  const w = simWorld(), { ctx, G } = w;
  ctx.RealRace.seatOnRoad = (_t, c) => { c.px = c.x; seated.push(c.id); };
  G.tyres = { on: () => true, fit() {}, classRecord: () => ({}) };
  const d = ctx.DrillRegistry.get("stint");
  d.stage(G);
  G.player.x = G.player.px = 3;   // the grid pose
  assert.equal(d.begin(G, {}), true);
  await flush();   // ready() → startRound(0): park, seat
  assert.equal(G.player.x, 20, "parked at PARK_X");
  assert.equal(G.player.px, 20, "the bicycle pose is the parked one, not the grid's");
  assert.equal(seated.filter((id) => id === G.player.id).length, 1, "the player was seated on the road once");
});

test("G409: a 3-substep frame that empties the store still medals", () => {
  const { ctx } = context({ PhysicsConsts: { VMAX: 80, DEPLOY_A: 5, ES_MJ: 4, TAPER_LO: 41 }, PaceMath: { taperAt: () => 1 },
    AppearanceOpts: { speed: (k) => Math.round(k), units: () => "kmh" } });
  run(ctx, "js/learn-drills/drill-card.js");
  run(ctx, "js/learn-drills/taper.js");
  const T = vm.runInContext("TaperDrill", ctx), C = vm.runInContext("DrillCard", ctx);
  const c = { speed: 40, energy: 0.25, deploying: true, throttleDemand: 1, brakeDemand: 0 };
  const G = { player: c, raceT: 0, vTop: () => 80 };
  const acc = {};
  T.sample(G, acc);
  G.raceT = 1; c.energy = 0.05;
  T.sample(G, acc);
  // One 30 Hz frame of three substeps: the store hit empty and deploying cleared before this sample.
  G.raceT = 1 + 1 / 30; c.energy = 0; c.deploying = false;
  T.sample(G, acc);
  const r = T.score(G, { clean: true, seconds: 4 }, acc);
  assert.equal(acc.emptied, true, "the empty store is latched");
  assert.equal(r.clean, true, r.reason);
  assert.ok(C.medalOf(r, T.MEDALS), "a medal: " + r.value);
});

test("G414: a grip run with no firm brake earns no medal", () => {
  const { ctx } = context({ PhysicsConsts: {}, AppearanceOpts: { speed: (k) => Math.round(k), units: () => "kmh" } });
  run(ctx, "js/learn-drills/grip.js");
  const R = vm.runInContext("GripDrill", ctx);
  const acc = { n: 3, rimS: 0, zoneS: 0, trailS: 0, stabS: 0, lockS: 0, peak: 0, fail: "", vMin: Infinity, vGate: 50 };
  const r = R.score({}, { clean: true }, acc, "free");
  assert.equal(r.clean, false);
  assert.equal(R.medals({ ...r, variant: "free" }, []), null, "no BRONZE · 0.0 %");
  assert.equal(r.reason, "no firm brake");
});

test("G415: a failed higher Dive run keeps its own verdict", () => {
  const { ctx } = context({ PhysicsConsts: { FRONT_WEIGHT: 0.45, VMAX: 80 } });
  run(ctx, "js/learn-drills/dive.js");
  const D = vm.runInContext("DiveDrill", ctx);
  const low = { run: { variant: "low", clean: true, moved: 12, pitchDeg: 1.2, clearMm: 20, decelG: 4, stop: 30 } };
  const failed = { verdict: "The run ended: spun. Brake firmly.", metrics: [["Front load moved", "0", "%"]],
    run: { variant: "high", clean: false, moved: 0, pitchDeg: 0, clearMm: null, decelG: 0, stop: null, guess: "same" } };
  const out = D.compare({ ...failed }, [low]);
  assert.equal(out.verdict, failed.verdict);
  assert.deepEqual(out.metrics, failed.metrics, "no A | B table of 0 % / 0.00°");
});

test("G412: the charge chips read NEUTRAL before the first click", () => {
  let plan = ["save", "deploy", "manual"];
  const EnergyPlan = { NEUTRAL: ["manual", "manual", "manual"], POLICIES: ["manual", "deploy", "save"],
    plan: () => plan.slice(), setPlan: (p) => { plan = p.slice(); }, forecast: () => ({ rows: [] }) };
  const cards = [];
  const card = () => { const c = { root: node(), scope: { width: 100, height: 50 }, ctx: {}, task: node(), readout: node(), retry: node("button"), copy: node() }; cards.push(c); return c; };
  const { ctx } = context({ EnergyPlan, PhysicsConsts: {}, DrillCard: { liveCard: card, hide() {} } });
  run(ctx, "js/learn-drills/registry.js");
  run(ctx, "js/learn-drills/charge.js");
  vm.runInContext("ChargeDrill.define()", ctx);
  const G = { state: "menu", netPlay: { active: () => false }, flow: "career", session: "quali", trackIdx: 0, raceDirtyAir: "x",
    cars: [], startRace() {}, coach: { practiceGoal: () => "none", setPracticeGoal() {} } };
  const host = vm.runInContext("DrillRegistry", ctx).create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
  assert.equal(host.launch("charge"), true);
  const made = cards.at(-1), chips = made.copy.children[0].children.slice(0, 3);
  host.active().begin();   // the countdown: begin() hides the guide (then places the cars: false on this stub G)
  assert.deepEqual(plan, EnergyPlan.NEUTRAL, "stage() set the neutral plan");
  assert.deepEqual(chips.map((b) => b.textContent), ["S1 MANUAL", "S2 MANUAL", "S3 MANUAL"], "the chips show the plan in force");
  chips[0].click();
  assert.equal(plan[0], "deploy", "the first click moves S1 off MANUAL");
  assert.equal(chips[0].textContent, "S1 DEPLOY");
});

test("G416: a launch rollback runs restore() even when quitToMenu throws, and before it (end()'s order)", () => {
  const order = [];
  const { ctx } = context({ MenuQuitTail: { keepFlow: () => order.push("keepFlow") } });
  run(ctx, "js/learn-drills/registry.js");
  const R = vm.runInContext("DrillRegistry", ctx);
  R.define({ id: "t", lesson: "t", setup: SETUP, begin: () => true, score() {}, stage: () => () => order.push("undo") });
  const G = { state: "menu", netPlay: { active: () => false }, flow: "career", session: "quali", trackIdx: 1, raceDirtyAir: "x",
    coach: { practiceGoal: () => "none", setPracticeGoal() {} },
    startRace() { throw new Error("start broke"); }, quitToMenu() { order.push("quit"); throw new Error("quit broke"); } };
  const host = R.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
  assert.equal(host.launch("t"), false);
  assert.deepEqual(order, ["undo", "keepFlow", "quit"], "restore (stage undo, quit tail) ran, then the quit");
  assert.deepEqual([G.flow, G.session, G.trackIdx], ["career", "quali", 1], "the player's settings are back");
  assert.equal(host.active(), null);
});

test("#11663 H2: a throwing GameModes.restore still puts the track and the wind back", () => {
  let boom = false, wind = "calm";
  const GameModes = { restore(G, p) { if (boom) throw new Error("modes broke"); G.flow = p.flow; G.session = p.session; } };
  const { ctx } = load(["js/learn-drills/registry.js"], { GameModes, MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} },
    Wind: { level: () => wind, setLevel: (v) => { wind = v; } } });
  ctx.DrillRegistry.define({ id: "t", lesson: "t", setup: { ...TSETUP, track: "vegas", wind: "off" }, begin: () => true, score() {} });
  const { G } = makeG({ raceDirtyAir: "x" });
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, reopenLesson() {} });
  assert.equal(host.launch("t"), true);
  assert.deepEqual([G.trackIdx, wind], [0, "off"], "the drill's own track and wind are staged");
  boom = true;
  assert.throws(() => host.end("quit"), /modes broke/, "the first throw still surfaces");
  assert.equal(G.trackIdx, 1, "the player's track is back");
  assert.equal(wind, "calm", "the player's wind level is back");
  assert.equal(host.active(), null);
});

test("#11663 H3: the pit duel's out-lap ends (no stale \"out-lap\") when a new race replaces the cars", () => {
  const w = context({ DrillCard: {} });
  run(w.ctx, "js/learn-drills/registry.js");
  run(w.ctx, "js/learn-drills/sim-drill.js");
  const file = src("js/learn-drills/undercut.js");
  const hooked = file.replace("return Object.freeze({ define,", "return Object.freeze({ __drive: (r) => { run = r; driveOutLap(r); }, define,");
  assert.notEqual(hooked, file, "undercut.js still returns `Object.freeze({ define,`");
  vm.runInContext(hooked + "\nthis.UndercutDrill = UndercutDrill;", w.ctx, { filename: absSrc("js/learn-drills/undercut.js") });
  const cars = [0, 1].map((id) => ({ id, lap: 1 }));
  const G = { state: "race", raceT: 10, cars, player: cars[0], track: { total: 4000 }, followCar() {}, setCarRole() {}, snapGameCam() {},
    agentCtl: { freeze() {} }, quitToMenu() {} };
  const sim = { capture: () => ({}), restore: () => true, cancel() {} };
  w.ctx.UndercutDrill.__drive({ G, sim, me: 1, phase: "done", exit: { ai: 80, world: {}, start: 10, line: 3 } });
  assert.equal(w.ctx.UndercutDrill.state().phase, "out-lap");
  assert.equal(w.frames.length, 1, "the watch frame is armed");
  G.cars = [{ id: 0, lap: 1 }, { id: 1, lap: 1 }];   // a restart built a new field
  w.frames.shift()();
  assert.notEqual(w.ctx.UndercutDrill.state().phase, "out-lap", "the out-lap ended with its seats");
  assert.equal(w.ctx.UndercutDrill.state().driveResult, null, "no time was recorded");
  assert.equal(vm.runInContext("SimDrill.shown()", w.ctx), null, "no card over the new race");
  assert.equal(w.frames.length, 0, "no frame loop left running");
});

// #12619: the grip sample ran a second RaceInsights summary() each tick; the host now hands it the tick's own.
test("registry tick + grip sample: one summary() per tick, and sample reads the host's summary", () => {
  const { ctx } = load(["js/learn-drills/registry.js", "js/learn-drills/drill-card.js", "js/learn-drills/grip.js"],
    { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} } });
  ctx.document.createElement = () => Object.assign(el(), { getContext: () => null });   // the grip widget's canvas
  let calls = 0;
  const insights = { summary: () => { calls++; return { drill: { mode: "grip", done: false, apexProg: 1e9 } }; } };
  const player = { prog: 1, px: 0, speed: 80, axFrac: 0.8, axEstSm: -40, frontUtil: 0.5, rearUtil: 0.4, brakeDemand: 0.9 };
  const { G } = makeG({ raceDirtyAir: "x", player, raceT: 0 });
  G.coach.insights = insights;
  const host = ctx.DrillRegistry.create(G, { retry() {}, setDirtyAir() {}, insights: () => insights });
  assert.equal(host.launch("grip"), true, host.failure());
  G.state = "race";
  G.track = {};   // port.physState() (DrillRegistry.physOf) reads the player above
  for (let k = 1; k <= 3; k++) { G.raceT = k * 0.1; G.player.prog = 1 + k; host.tick(); }
  assert.equal(calls, 3, "one summary() per tick: the sample reuses the host's");
  assert.equal(host.state().live, true, "the run is live");
  const acc = host.active().run.acc;
  assert.equal(acc.n, 3, "the grip sample ran each tick");
  assert.ok(acc.zoneS > 0, "the zone opened on the host's summary (apexProg)");
});

// #12622: torque, grip, telemetry and rain build their live card through DrillCard.liveCard: one set of ids and aria.
test("#12622: the torque, grip, telemetry and rain live cards are DrillCard.liveCard's chrome", () => {
  const attached = [];
  const dom = (tag) => {
    const e = el(), attrs = {};
    Object.assign(e, { tagName: tag.toUpperCase(), getContext: () => ({}), setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null, remove() { e.removed = true; for (const p of attached) p.children = p.children.filter((c) => c !== e); } });
    e.append = (...c) => { if (!attached.includes(e)) attached.push(e); e.children.push(...c); };
    return e;
  };
  const files = ["registry", "drill-card", "torque", "grip", "telemetry", "rain-groove"].map((f) => `js/learn-drills/${f}.js`);
  const { ctx } = load(files, { MenuQuitTail: { keepFlow() {} }, UiExperience: { leavePracticePick() {} }, Wind: { level: () => "calm", setLevel() {} },
    PhysicsConsts: {}, AppearanceOpts: { speed: (k) => Math.round(k), units: () => "kmh" } });
  ctx.document.createElement = dom;
  const css = cssRules(src("css/overlays.css"));
  const roots = [];
  ctx.document.body.append = (r) => roots.push(r);
  const kids = (n) => n.children.flatMap((c) => [c, ...kids(c)]);
  for (const [id, name] of [["torque", "torque"], ["grip", "grip"], ["telemetry", "telemetry"], ["rain", "rain"]]) {
    let retried = 0;
    const port = { retry: () => retried++, rerun() {}, variant: () => null, physState: () => null };
    const d = ctx.DrillRegistry.get(id);
    assert.ok(d, id + " is defined");
    assert.match(src(`js/learn-drills/${id === "rain" ? "rain-groove" : id}.js`), /DrillCard\.liveCard\(/, id + " builds through liveCard");
    const g = d.guide({ state: "menu" }, port);
    const root = roots.at(-1), all = kids(root);
    assert.equal(root.id, "learn-" + name + "-guide", id + ": the root id");
    assert.equal(root.hidden, true, id + ": hidden until the race");
    const task = all.find((n) => n.tagName === "STRONG");
    assert.equal(task?.getAttribute("role"), "status", id + ": the task line is the role=status live region");
    const canvas = all.find((n) => n.tagName === "CANVAS");
    if (id === "grip") {
      assert.deepEqual([canvas?.width, canvas?.height, canvas?.getAttribute("aria-hidden")], [148, 148, "true"], "grip: the 148 px circle, aria-hidden");
      assert.equal(task.id, "learn-grip-task");
    } else assert.equal(canvas, undefined, id + ": a text-only card drops the chrome's canvas");
    const retry = all.find((n) => n.id === "learn-" + name + "-retry");
    assert.equal(retry?.textContent, "RETRY", id + ": RETRY placed (#14513: telemetry and rain too)");
    retry.click();
    assert.equal(retried, 1, id + ": RETRY calls port.retry");
    // The card leaves input to the HUD (pointer-events: none), so its buttons need the rule that takes the tap back (#14513).
    const styled = (sel, prop) => css.find((r) => !r.context.some((c) => c.startsWith("@media")) && r.selector.split(/,\s*/).includes(sel) && r.decls.has(prop))?.decls.get(prop);
    const button = id === "grip" ? "#learn-grip-guide button" : "#learn-" + name + "-retry";
    assert.deepEqual([styled(button, "pointer-events"), styled(button, "min-height")], ["auto", "var(--tap)"], id + ": RETRY is tappable");
    assert.deepEqual([styled("#" + root.id, "position"), styled("#" + root.id, "pointer-events")], ["fixed", "none"], id + ": the shared card layout");
    g.remove();
    assert.equal(root.removed, true, id + ": remove() takes the card off the body");
  }
});

// #15585: the Racing Lines card shipped with no CSS, so its answer buttons sat under #game. The list is read from the source.
test("#15585: every DrillCard.liveCard drill has the fixed card layout and tappable buttons", () => {
  const dir = "js/learn-drills/";
  const names = readdirSync(absSrc(dir)).filter((f) => f.endsWith(".js"))
    .flatMap((f) => [...src(dir + f).matchAll(/\bliveCard\(\s*["'`]([\w-]+)["'`]/g)].map((m) => m[1]));
  assert.ok(names.includes("lines") && names.length >= 12, "the scan finds the live cards: " + names);
  const css = cssRules(src("css/overlays.css"));
  const styled = (sel, prop) => css.find((r) => !r.context.some((c) => c.startsWith("@media")) && r.selector.split(/,\s*/).includes(sel) && r.decls.has(prop))?.decls.get(prop);
  for (const name of names) {
    const root = "#learn-" + name + "-guide";
    assert.deepEqual([styled(root, "position"), styled(root, "z-index"), styled(root, "pointer-events")], ["fixed", "12", "none"], root + ": the shared card layout");
    const tap = css.filter((r) => r.decls.get("pointer-events") === "auto" && r.decls.get("min-height") === "var(--tap)").flatMap((r) => r.selector.split(/,\s*/));
    assert.ok(tap.some((sel) => sel === "#learn-" + name + "-retry" || (sel.startsWith("#learn-" + name + "-") && sel.endsWith(" button"))), root + ": its RETRY takes taps");
  }
  // Its chips and answers have no shared id: one rule on the card's buttons covers them and RETRY.
  assert.deepEqual([styled("#learn-lines-guide button", "pointer-events"), styled("#learn-lines-guide button", "min-height")], ["auto", "var(--tap)"], "lines: every button is tappable");
  // The question is asked with the result card up (z 12, appended later): the guide must rise over it.
  const asked = "#learn-lines-guide:has(~ #drill-card):has(> div > div + div:not([hidden]))";
  assert.equal(css.find((r) => r.selector === asked)?.decls.get("z-index"), "13", "lines: the question sits over the result card");
  assert.equal(css.find((r) => r.selector.startsWith(asked + " "))?.decls.get("display"), "none", "lines: and only the question shows there");
});
