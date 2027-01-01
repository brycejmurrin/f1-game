/* A·W50 (2026-10-25): TitleWarm runs the menu's race prep + program warm on an idle TITLE, once per update on a
 * phone (Bryce: "Once per update"). Device Farm S5 (iPhone 14 Pro WebGPU): 45 s of title idle advanced nothing,
 * and a cold title -> START compiled every race pipeline at the lights (mirrorPrepare 32-35 s). The real module
 * runs in a VM with a fake DOM, store and clock; GaragePrebuild is the real one (its saveData / phoneHold). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT, read } from "../helpers/root.mjs";




function rig({ phone = false, saveData = false, stored = null, build = "1700", home = false, warmable = true, win = {} } = {}) {
  const els = {
    overlay: { hidden: false, inert: false, hasAttribute: () => false },
    select: { hidden: true }, "race-settings": { hidden: true },
  };
  const disk = new Map(stored === null ? [] : [["titleWarm", stored]]);
  const calls = { back: 0, schedule: 0, storage: 0, dom: 0 };
  const store = { raw: (k) => { calls.storage++; return disk.get(k) ?? null; }, rawSet: (k, v) => { disk.set(k, String(v)); return true; } };
  const clock = { t: 0 };
  const ctx = vm.createContext({
    performance: { now: () => clock.t },
    navigator: { connection: { saveData }, deviceMemory: 8 },
    matchMedia: () => ({ matches: false }),
    document: { hidden: false, querySelector: (q) => (q === 'meta[name="apex-build"]' ? { content: build } : null) },
    Log: { info() {}, warn() {} },
    MenuSheetGate: { open: () => false },
    ...win,
  });
  for (const f of ["js/garage/prebuild.js", "js/perf/title-warm.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const G = { state: "menu", setupPreviewOn: false, headlessMode: false, gfx: { isMobile: phone, warm() {} } };
  let ready = false;
  const W = vm.runInContext("TitleWarm", ctx).create(G, {
    $: (id) => { calls.dom++; return els[id]; }, ui: () => ({ state: () => ({ home }) }), store, idleMs: 1200,
    warmable: () => warmable, schedule: () => { calls.schedule++; return () => { calls.back++; }; }, prepReady: () => ready,
  });
  const tick = (ms) => { clock.t += ms; W.poll(); };
  // The quiet clock starts at the first poll (a title that just appeared is noisy, as GaragePrebuild's): poll, then idle.
  const idle = () => { tick(100); tick(2000); };
  return { W, G, els, disk, clock, calls, setReady: (v) => { ready = v; }, tick, idle };
}

test("a phone runs the title warm once per update: schedules after idle, records the build when the prep is warm", () => {
  const h = rig({ phone: true, stored: "1699", build: "1700" });
  h.tick(100); h.tick(1000);
  assert.equal(h.calls.schedule, 0, "not before MENU_IDLE_MS of quiet");
  h.tick(500);
  assert.equal(h.calls.schedule, 1, "an idle title starts the race prep");
  assert.equal(h.W.wants(), true, "scheduleFlybyTrack's current() accepts the title while it warms");
  h.tick(1000);
  assert.equal(h.disk.get("titleWarm"), "1699", "nothing recorded until the prep's warm has finished");
  h.setReady(true); h.tick(1000);
  assert.equal(h.disk.get("titleWarm"), "1700", "the build whose title warm completed");
  assert.equal(h.W.wants(), false);
  h.tick(5000);
  assert.equal(h.calls.schedule, 1, "once per session");
});

test("a phone that already warmed this build skips it; a new build warms again; a desktop warms every session", () => {
  const same = rig({ phone: true, stored: "1700", build: "1700" });
  same.idle();
  assert.equal(same.calls.schedule, 0, "Safari kept the pipelines: no speculative world on the title");
  assert.ok(same.W.state().last.why.includes("done-this-build"));
  const next = rig({ phone: true, stored: "1700", build: "1701" });
  next.idle();
  assert.equal(next.calls.schedule, 1, "the first title session after a deploy warms");
  const desk = rig({ phone: false, stored: "1700", build: "1700" });
  desk.idle();
  assert.equal(desk.calls.schedule, 1, "desktop / hardware: every session");
});

test("the 1 Hz poll stops once this build is done (or already done on a phone) (perf hunt)", () => {
  // Unit rig has no setInterval: drive poll() and check the latch + stop() path.
  const phoneDone = rig({ phone: true, stored: "1700", build: "1700" });
  phoneDone.tick(100);
  phoneDone.tick(5000);
  assert.equal(phoneDone.W.state().last.why.includes("done-this-build"), true);
  assert.equal(phoneDone.W.state().doneBuild, "1700");
  assert.equal(phoneDone.calls.schedule, 0);
  const finish = rig({ phone: false, stored: null, build: "1700" });
  finish.idle();
  finish.setReady(true);
  finish.tick(1000);
  finish.tick(5000);
  assert.equal(finish.disk.get("titleWarm"), "1700");
  assert.equal(finish.W.state().doneBuild, "1700");
  assert.equal(finish.calls.schedule, 1);
});

test("never under Save-Data, a 3D Home, no warm(), a hidden tab, or off the title", () => {
  for (const [name, opts, why] of [["save-data", { saveData: true }, "save-data"], ["3D Home", { home: true }, "home-3d"],
    ["GLX/WGX (no warm())", { warmable: false }, "no-warm"]]) {
    const h = rig(opts);
    h.idle();
    assert.equal(h.calls.schedule, 0, name);
    assert.ok(h.W.state().last.why.includes(why), `${name}: ${JSON.stringify(h.W.state().last.why)}`);
  }
  const pick = rig();
  pick.els.select.hidden = false; pick.idle();
  assert.equal(pick.calls.schedule, 0, "the picker runs its own prep");
  assert.ok(pick.W.state().last.why.includes("surface"));
});

test("idle counts from the title showing: a blocker held for longer than MENU_IDLE_MS does not pre-age the quiet clock", () => {
  const h = rig({ phone: true });
  h.els.select.hidden = false;
  h.tick(100); h.tick(5000);
  h.els.select.hidden = true;
  h.tick(100);
  assert.equal(h.calls.schedule, 0, "the title just came back: no start although no input happened for 5 s");
  h.tick(1000);
  assert.equal(h.calls.schedule, 0, "still inside MENU_IDLE_MS of the title showing");
  h.tick(500);
  assert.equal(h.calls.schedule, 1, "MENU_IDLE_MS after the title showed");
});

test("leaving the menus mid-prep re-arms it; tapping RACE keeps it running through the picker", () => {
  const h = rig({ phone: true });
  h.idle();
  assert.equal(h.calls.schedule, 1);
  h.els.overlay.hidden = true; h.els.select.hidden = false; h.tick(1000);
  assert.equal(h.W.state().wanted, true, "RACE -> the picker: the prep runs on (its own current() covers the picker)");
  h.setReady(true); h.tick(1000);
  assert.equal(h.disk.get("titleWarm"), "1700", "and the build is recorded when it finishes there");
  const rs = rig({ phone: true });
  rs.idle();
  rs.els.overlay.hidden = true; rs.els["race-settings"].hidden = false; rs.tick(1000);
  assert.equal(rs.W.state().wanted, true, "RACE SETTINGS visible: prep stays wanted like the picker");
  rs.setReady(true); rs.tick(1000);
  assert.equal(rs.disk.get("titleWarm"), "1700");
  const g = rig({ phone: true });
  g.idle();
  g.els.overlay.hidden = true; g.tick(1000);
  assert.equal(g.W.state().wanted, false, "left for another screen: dropped");
  g.els.overlay.hidden = false; g.idle();
  assert.equal(g.calls.schedule, 2, "back on an idle title: it starts again");
});

test("a sheet can cancel title prep and close between two polls", () => {
  const h = rig({ phone: true });
  h.idle();
  h.clock.t += 400; // scheduleFlybyTrack(true)'s prepare timer, before the next 1 Hz poll
  h.els.overlay.inert = true;
  assert.equal(h.W.wants(), false, "current() rejects the covered title and prepare exits");
  h.els.overlay.inert = false;
  h.tick(600);
  assert.equal(h.calls.schedule, 1, "respect the quiet delay after cancellation");
  h.tick(1000);
  assert.equal(h.calls.schedule, 2, "the abandoned prep must be scheduled again");
  assert.equal(h.disk.has("titleWarm"), false);
  h.setReady(true);
  h.tick(1000);
  assert.equal(h.disk.get("titleWarm"), "1700");
});

test("racing abandons pending title work without polling the menu until it returns", () => {
  const h = rig();
  h.idle();
  assert.equal(h.W.wants(), true);
  h.G.state = "race";
  const before = { ...h.calls };
  for (let i = 0; i < 60; i++) h.tick(1000);
  assert.equal(h.W.wants(), false);
  assert.deepEqual(h.calls, before);
  h.G.state = "menu";
  h.tick(1000);
  assert.equal(h.calls.schedule, 1);
  h.tick(1300);
  assert.equal(h.calls.schedule, 2);
});

test("game.js wiring: the prep's current() accepts a title warm, and the poll is created and started", () => {
  const GAME = gameSource();
  const at = GAME.indexOf("const current = prep.current = ");
  const cur = GAME.slice(at, GAME.indexOf("\n  const prepare = ", at));
  assert.ok(cur.includes('|| (typeof titleWarm !== "undefined" && titleWarm.wants())'), "scheduleFlybyTrack's liveness includes the title warm (typeof: canary sandboxes lift it alone)");
  assert.ok(GAME.includes("schedule: () => raceSettings.preparePickerTrack(true)"), "created with the picker's own prep as its schedule (started: the game-VM tests below)");
  assert.ok(GAME.includes("p.world && p.done && p.warmed && p.warmFrames === 0 && !p.warming"), "done = census-entry menuPrepReady's test");
  assert.ok(read("tools/manifest.cjs").includes('"js/perf/title-warm.js"'), "loaded");
  assert.ok(read("js/core/save-schema-registry.js").includes('"titleWarm": entry('), "store key registered");
});

test("the booted game starts the title-warm poll: its state() advances when the VM's timers run", async () => {
  // The real js/game.js in the game VM. TitleWarm.create is wrapped as the module
  // lands (onSandbox runs before any game script), so the test holds the very
  // instance game.js created. start() arms the 1 s poll; without it no timer
  // exists and state().last never leaves null however long the title idles.
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const made = [];
  const g = await createGame({ carMeshes: false, onSandbox(sandbox) {
    let mod;
    Object.defineProperty(sandbox, "TitleWarm", { configurable: true, enumerable: true, get: () => mod,
      set: (v) => { mod = v && { ...v, create(G, d) { const w = v.create(G, d); made.push(w); return w; } }; } });
  } });
  try {
    assert.equal(made.length, 1, "game.js created exactly one TitleWarm");
    const w = made[0];
    assert.equal(g.G.state, "menu");
    assert.equal(w.state().last, null, "no poll has run before the VM's timers fire");
    g.flushTimers();
    const s1 = w.state().last;
    assert.ok(s1 && Number.isFinite(s1.at) && Array.isArray(s1.why), "the poll ran and recorded why it may or may not start: " + JSON.stringify(s1));
    g.flushTimers();
    assert.notStrictEqual(w.state().last, s1, "the poll re-arms: a second timer pass polls again");
  } finally { g.close(); }
});

// #10641 P8: the five capture listeners live only while the poll does; stop() aborts them and start() re-adds them.
test("start/stop cycles leave no input listeners on the window after stop()", () => {
  const live = new Set();
  const intervals = new Set();
  let next = 0;
  const win = {
    AbortController,
    addEventListener(type, fn, opts) {
      const row = { type, fn };
      live.add(row);
      opts?.signal?.addEventListener("abort", () => live.delete(row), { once: true });
    },
    setInterval: () => { const id = ++next; intervals.add(id); return id; },
    clearInterval: (id) => { intervals.delete(id); },
  };
  const h = rig({ win });
  assert.equal(live.size, 0, "create() adds no listeners");
  for (let i = 0; i < 3; i++) {
    h.W.start();
    h.W.start();   // idempotent: a second start adds nothing
    assert.equal(live.size, 5, "start() adds the five input listeners once");
    assert.equal(intervals.size, 1);
    h.W.stop();
    assert.equal(live.size, 0, "stop() removes every listener");
    assert.equal(intervals.size, 0);
  }
  h.W.start();
  h.setReady(true);
  h.idle(); h.tick(1000);
  assert.equal(h.W.state().doneBuild, "1700");
  assert.equal(live.size, 0, "the poll's own stop() on completion also drops them");
});

// #16646: the title prepared dry/default while RACE! stages the saved setup (shipped: storm at dusk), so START built the
// car assets, flyby and lights again. The real game VM, no saved setup: the title warm runs to its end.
async function warmTitle({ finish = true } = {}) {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  let w = null, preparePicker = null;
  const g = await createGame({ carMeshes: false, onSandbox(sandbox) {
    const wrap = (name, create) => { let mod; Object.defineProperty(sandbox, name, { configurable: true, enumerable: true, get: () => mod,
      set: (v) => { mod = v && { ...v, create: (...a) => create(v, a) }; } }); };
    wrap("TitleWarm", (v, [G, d]) => (w = v.create(G, { ...d, idleMs: -1, warmable: () => true, ui: () => null })));
    wrap("Menus", (v, a) => { preparePicker = a[1]; return v.create(...a); });   // what buildSelect() ends with; the VM's DOM has no picker to build
  } });
  const { G, sandbox: S } = g, A = S.__apex, $ = (id) => S.document.getElementById(id);
  G.gfx.warm = () => {};
  $("overlay").hidden = false; $("select").hidden = true; $("race-settings").hidden = true;
  let now = 1e5;
  const run = async (until, n = 6000) => {
    for (let i = 0; i < n && !until(); i++) { g.flushTimers(); g.pumpFrame(now += 16); await new Promise((r) => setImmediate(r)); }
    assert.ok(until(), "reached: " + until + " " + JSON.stringify({ w: w.state(), p: A.menuPrep() }));
  };
  const session = () => [G.raceWeather, G.raceTimeOfDay, G.raceLaps, G.raceChangeable];
  const boot = session();
  await run(() => w.state().wanted);
  const borrowed = session();
  if (finish) await run(() => w.state().doneBuild || w.state().last?.done);
  const open = (id) => { S.GameModes.enter(G, id); $("overlay").hidden = true; $("select").hidden = false; preparePicker(); };
  return { g, G, S, A, $, w, run, session, boot, borrowed, open };
}

test("#16646: the finished title prep is the world RACE! asks for, and the title keeps its own conditions", async () => {
  const h = await warmTitle();
  try {
    assert.deepEqual(h.borrowed, ["storm", "dusk", h.boot[2], h.boot[3]], "the prep runs on the saved setup's weather and hour only");
    assert.deepEqual(h.session(), h.boot, "given back when the prep is done");
    h.open("race");
    assert.deepEqual(h.session(), ["storm", "dusk", 3, true], "the picker stages the saved setup");
    const p = h.A.menuPrep();
    assert.equal(p.world, true, "the world the title built is the one START needs");
    assert.equal(p.done, true, "nor does menuFinish run again");
  } finally { h.g.close(); }
});

test("#16646: RACE! in the middle of the title prep keeps that build", async () => {
  const h = await warmTitle({ finish: false });
  try {
    await h.run(() => h.A.menuPrep().building);
    const key = h.A.menuPrep().key;
    h.open("race");
    assert.equal(h.A.menuPrep().key, key);
    assert.equal(h.A.menuPrep().building, true, "retargeted, not restarted");
    await h.run(() => h.w.state().last?.done);
    assert.deepEqual(h.session(), ["storm", "dusk", 3, true], "the finished warm takes nothing from the player");
  } finally { h.g.close(); }
});

test("#16646: Time Trial, a season and any other door off the title get their own conditions, mid-prep or after it", async () => {
  for (const finish of [true, false]) for (const id of ["tt", "season", "career"]) {
    const h = await warmTitle({ finish });
    try {
      h.open(id);
      assert.deepEqual(h.session().slice(0, 2), ["dry", "default"], `${id}'s picker, finish=${finish}`);
      h.G.openRaceSettings("select");
      assert.deepEqual([h.G.raceWeather, h.G.raceTimeOfDay, h.G.raceChangeable], ["dry", "default", false], `${id}'s start, finish=${finish}`);
    } finally { h.g.close(); }
  }
  const room = await warmTitle({ finish: false });   // VS FRIEND reads G when a peer connects; no picker opens first
  try {
    assert.equal(room.G.raceWeather, "storm");
    room.$("overlay").hidden = true; room.$("vsfriend").hidden = false;
    room.w.poll();
    assert.deepEqual(room.session(), room.boot, "the next poll off the title gives them back");
  } finally { room.g.close(); }
});

test("#16646: a start in any loading phase keeps the borrowed values: they are its entry settings", () => {
  for (const phase of ["busy", "build", "prep", "garage", "card", "run"]) {
    const h = rig();
    h.idle();
    h.G.loadingScreen = { phase: () => phase, active: () => phase === "card" || phase === "run" };
    h.setReady(true); h.tick(1000);
    assert.equal(h.calls.back, 0, phase);
    assert.equal(h.disk.get("titleWarm"), "1700", "the warm itself is done");
    h.G.state = "race"; h.tick(1000);
    h.G.state = "menu"; h.G.loadingScreen = null; h.tick(1000);
    assert.equal(h.calls.back, 1, phase + ": given back on the next title");
  }
  const h = rig();
  h.idle();
  h.G.loadingScreen = { phase: () => "", active: () => false };
  h.setReady(true); h.tick(1000);
  assert.equal(h.calls.back, 1, "no start: given back when the prep is done");
});

test("#16646: a pick made over the borrowed values stands", async () => {
  const h = await warmTitle({ finish: false });
  try {
    h.S.GameModes.enter(h.G, "tt");
    h.G.raceWeather = "rain"; h.G.raceTimeOfDay = "dawn";   // the Daily's and a challenge link's own writes
    h.$("overlay").hidden = true;
    h.w.poll();
    assert.deepEqual(h.session().slice(0, 2), ["rain", "dawn"]);
  } finally { h.g.close(); }
});
