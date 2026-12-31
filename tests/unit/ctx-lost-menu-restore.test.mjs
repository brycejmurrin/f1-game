/* ctx-lost-menu-restore — graphics reset must put the four play doors back on the title. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { gameSource, symbolSource, GAME_PATH } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("quitToMenuAfterCtxLost runs menu + preview recovery before the notice", () => {
  const game = gameSource();
  const fn = game.slice(game.indexOf("function quitToMenuAfterCtxLost()"), game.indexOf("function quitToMenu()"));
  assert.ok(fn.includes("restoreMenuAfterGraphicsReset()"));
  assert.ok(fn.includes("resetSetupCam()"));
  assert.ok(fn.includes("spMeshBust()"));
  assert.ok(fn.includes("showCtxLostNotice()"));
  assert.ok(fn.indexOf("restoreMenuAfterGraphicsReset()") < fn.indexOf("showCtxLostNotice()"));
});

test("TitleMenu.repairDestinations remounts orphaned play doors", () => {
  class Node {
    constructor(tag = "div") { this.tagName = tag; this.children = []; this.dataset = {}; this.hidden = false; this.disabled = false; this.classList = { add() {} }; }
    appendChild(node) {
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((n) => n !== node);
      node.parentNode = this; this.children.push(node); return node;
    }
    contains(node) { return this.children.includes(node) || this.children.some((c) => c.contains && c.contains(node)); }
    setAttribute() {} removeAttribute() {} querySelectorAll() { return []; }
  }
  const menu = new Node(); menu.id = "menu-buttons"; menu.dataset.destinations = "true";
  const row = new Node(); row.id = "menu-primary"; menu.appendChild(row);
  const orphan = new Node();
  const walk = (node, id) => node.id === id ? node : node.children.map((n) => walk(n, id)).find(Boolean);
  const roots = [menu, orphan];
  const doc = { documentElement: { dataset: {} }, getElementById: (id) => roots.map((r) => walk(r, id)).find(Boolean), createElement: (tag) => new Node(tag), body: { appendChild() {} } };
  doc.getElementById = (id) => { if (id === "menu-buttons") return menu; return roots.map((r) => walk(r, id)).find(Boolean); };
  for (const id of ["mb-race", "mb-tt", "mb-watch", "mb-data", "mb-learn", "mb-vs", "mb-season", "mb-practice", "mb-garage", "mb-photo", "mb-designer", "mb-standings", "mb-settings", "mb-phonepad", "mb-help", "menu-explore", "menu-garage", "menu-create", "menu-secondary", "menu-hero"]) {
    const n = new Node("button"); n.id = id; if (["mb-race", "mb-tt", "mb-watch", "mb-data", "mb-learn"].includes(id)) orphan.appendChild(n);
    else menu.appendChild(n);
  }
  const ctx = vm.createContext({ document: doc, Log: { info() {} }, SettingsNav: null });
  vm.runInContext(read("js/ui/title-menu.js"), ctx, { filename: absSrc("js/ui/title-menu.js") });
  assert.equal(vm.runInContext("TitleMenu.repairDestinations(document)", ctx), true);
  for (const id of vm.runInContext("TitleMenu.CORE_PLAY_DOORS", ctx)) {
    const btn = doc.getElementById(id);
    assert.ok(btn, id);
    const primary = doc.getElementById("menu-primary");
    const explore = doc.getElementById("menu-explore");
    assert.ok((primary && primary.contains(btn)) || (explore && explore.contains(btn)), id + " remounted");
    assert.equal(btn.hidden, false);
  }
});

test("Menus.create returns restoreMenuAfterGraphicsReset for game.js wiring", () => {
  const src = read("js/ui/select-screen.js");
  assert.ok(src.includes("TitleMenu.repairDestinations"));
  assert.ok(src.includes("TopModal.syncMenuIsolation"));
  assert.ok(src.includes("restoreMenuAfterGraphicsReset,"));
});

// #3571: a superseded paced build returns false with the context intact; only gfxContextLost() is a ctx loss.
function raceTrackSteppedHarness(results, { lost = () => false, stale = () => false } = {}) {
  const fn = symbolSource("async function raceTrackStepped(");
  const calls = { builds: 0, ctxQuits: 0 };
  const ctx = vm.createContext({
    calls, _wr: { p: null },
    loadTrackStepped: async (_idx, live) => { calls.builds++; calls.liveAtCall = live(); return results.shift(); },
    gfxContextLost: lost,
    quitToMenuAfterCtxLost: () => { calls.ctxQuits++; },
  });
  vm.runInContext(fn + "\nthis.run = raceTrackStepped;", ctx, { filename: absSrc(GAME_PATH) });
  return { run: () => ctx.run(3, stale), calls };
}

test("startRaceBody builds through raceTrackStepped, not a bare ctx-lost branch", () => {
  const game = gameSource();
  const body = game.slice(game.indexOf("async function startRaceBody("), game.indexOf("async function startRaceBody(") + 12000);
  assert.ok(body.includes("await raceTrackStepped(trackIdx, stale)"));
  assert.ok(!/loadTrackStepped\([^)]*\)\)\s*&&\s*!stale\(\)\)\s*\{\s*quitToMenuAfterCtxLost/.test(body));
});

test("raceTrackStepped: a superseded build with the context intact retries, no graphics-reset quit", async () => {
  const h = raceTrackSteppedHarness([false, true]);
  assert.equal(await h.run(), true);
  assert.equal(h.calls.builds, 2);
  assert.equal(h.calls.ctxQuits, 0);
  assert.equal(h.calls.liveAtCall, true);
});

test("raceTrackStepped: a real context loss still takes the ctx-lost quit", async () => {
  const h = raceTrackSteppedHarness([false], { lost: () => true });
  assert.equal(await h.run(), false);
  assert.equal(h.calls.ctxQuits, 1);
  assert.equal(h.calls.builds, 1);
});

test("raceTrackStepped: a stale session returns false without any quit", async () => {
  const h = raceTrackSteppedHarness([false], { stale: () => true });
  assert.equal(await h.run(), false);
  assert.equal(h.calls.ctxQuits, 0);
});

test("raceTrackStepped: superseded twice fails the start (onFail), not a graphics reset", async () => {
  const h = raceTrackSteppedHarness([false, false]);
  await assert.rejects(h.run(), /superseded twice/);
  assert.equal(h.calls.ctxQuits, 0);
  assert.equal(h.calls.builds, 2);
});

// #14963: a RESTART confirmed while a deferred day<->dark world rebuild is still building must commit its world.
// The real loadTrackStepped, raceTrackStepped, rebuildWorldDeferred and TrackBuildRun over a stubbed world and a
// custom circuit def (the build worker refuses def.custom, so the paced build is the only path). Before the fix the
// two loops superseded each other through the one build generation and the restart ran out of tries first.
const RUN_PATH = "js/track/core/build-run.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function harness({ steps = 40, stepMs = 5 } = {}) {
  const game = gameSource();
  const wr = game.match(/^const _wr = .*$/m);
  assert.ok(wr, "the deferred rebuild's latch (_wr) is still declared on one line");
  const src = [
    read(RUN_PATH),
    symbolSource("function raceArmedSentinel("),
    symbolSource("async function loadTrackStepped("),
    symbolSource("async function raceTrackStepped("),
    wr[0],
    symbolSource("function rebuildWorldDeferred("),
    // The stubbed world: `dark` is the session's time of day, a built world remembers the one it was built for.
    `let state = "race", track = { id: "custom-1", dark: false }, builtTrackId = null, trackIdx = 0, dark = false;
     const def = { id: "custom-1", custom: true };
     const run = TrackBuildRun.create({
       buildSteps: function* (d, opts) {
         const t = { id: d.id, dark: opts.dark, _gfx: {} };
         for (let i = 0; i < ${steps}; i++) { const t0 = Date.now(); while (Date.now() - t0 < ${stepMs}) { /* a slice of work */ } yield t; }
         calls.built++; return t;
       },
       free: () => { calls.freed++; },
     });
     let _introSheet = null, phase = null, pace = null;
     const Tracks = { LIST: [def], buildPaced: (...a) => { pace = a[5]; return run.buildPaced(...a); } };
     const sessionDarkFor = () => dark, fieldSize = () => 22, gfxContextLost = () => false;
     const builtWorldFits = () => !!track && track.dark === dark;
     const trackBuildOpts = (d) => ({ dark: d, gfx: {} });
     const ensureCircuit = async () => true, ensureTrackBuild = async () => true;
     const dropTrackWorld = () => { track = null; }, freeTrackMeshes = () => { calls.freed++; };
     const loadTrack = () => { calls.sync++; track = { id: def.id, dark }; };
     const _loadTrackBody = (_i, _d, built) => { track = built; builtTrackId = built.id; };
     const applyRaceSettings = () => { calls.settings++; };
     const quitToMenuAfterCtxLost = () => { calls.ctxQuits++; };
     const loadingScreen = { phase: () => phase }, PerfGov = { sentinelArm() {} }, gfx = null;
     this.h = {
       setDark: (v) => { dark = v; }, setState: (v) => { state = v; }, setCover: (sheet, ph) => { _introSheet = sheet; phase = ph; }, pace: () => pace && pace(), world: () => track, pending: () => _wr.p,
       rebuild: rebuildWorldDeferred, restart: () => raceTrackStepped(trackIdx, () => false),
     };`,
  ].join("\n");
  const calls = { built: 0, freed: 0, sync: 0, settings: 0, ctxQuits: 0 };
  const ctx = vm.createContext({ calls, setTimeout, Date, Promise, Log: { info() {}, warn() {} } });
  vm.runInContext(src, ctx, { filename: absSrc(GAME_PATH) });
  return { ...ctx.h, calls };
}

for (const at of [0, 30, 120]) {
  test(`RESTART ${at} ms into a deferred TIME rebuild commits its world (#14963)`, async () => {
    const h = harness();
    h.setDark(true);                       // PHOTO's TIME crossed day -> dark; closing it defers one rebuild
    const p = h.rebuild();
    assert.ok(p, "the rebuild is in flight");
    await sleep(at);
    assert.equal(await h.restart(), true, "the restart's build commits instead of throwing 'superseded twice'");
    assert.equal(h.world()?.dark, true, "on the world for the current time of day");
    await p;
    assert.equal(h.pending(), null);
    assert.equal(h.calls.built, 1, "one paced build: the restart joined the rebuild, neither superseded the other");
    assert.equal(h.calls.ctxQuits, 0);
  });
}

test("a RESTART after the rebuild landed still builds nothing more", async () => {
  const h = harness({ steps: 4, stepMs: 1 });
  h.setDark(true);
  await h.rebuild();
  assert.equal(await h.restart(), true);
  assert.equal(h.calls.built, 1, "no second paced build");
  assert.equal(h.calls.sync, 1, "the fitting world loads straight through");
});

test("quit and a new race while the deferred rebuild is in flight commits its world (#14963)", async () => {
  const h = harness();
  h.setDark(true);
  const p = h.rebuild();
  await sleep(30);
  h.setState("menu");                      // QUIT: the rebuild's live() drops; the new start builds under the menu state
  assert.equal(await h.restart(), true);
  assert.equal(h.world()?.dark, true);
  await p;
  assert.equal(h.pending(), null);
  assert.equal(h.calls.built, 1, "the abandoned rebuild built nothing; the new race built once");
  assert.equal(h.calls.sync, 0, "no sync fallback over the new race's world");
});

// #15623 E1: START on RACE SETTINGS covers its own preparation (the sheet reads PREPARING…, no loading phase), and the
// build ran at the picker's 8 ms a frame there. pace is read before every slice, so a joined menu build moves over too.
test("the build takes the cover's pace under a loading phase or the PREPARING sheet, the picker's otherwise", async () => {
  const h = harness({ steps: 2, stepMs: 0 });
  h.setDark(true);
  await h.rebuild();
  const cover = { budgetMs: 16, rafEvery: 3 }, now = () => h.pace() && { ...h.pace() };
  assert.equal(now(), null, "no cover: the menu picker's default");
  h.setCover({ sheet: {} }, null);
  assert.deepEqual(now(), cover, "RACE SETTINGS preparing, no loading phase");
  h.setCover(null, "build");
  assert.deepEqual(now(), cover, "a loading cover");
  h.setCover(null, null);
  assert.equal(now(), null, "the sheet released: back to the picker's");
});
