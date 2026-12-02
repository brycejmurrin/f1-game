/* results-sheet-lazy.test.mjs — LAZY_RESULTS_SHEET roster (boot stub on FULL)
 * plus spoken-card MutationObserver teardown (hunt memory-leaks back) and the quali stub (C1 #5807).
 * Run: node --test tests/unit/results-sheet-lazy.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { fnSource } from "../helpers/fn-source.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("manifest keeps results-sheet.js and quali-sheet.js lazy and results-boot.js eager", () => {
  const m = createRequire(import.meta.url)("../../tools/manifest.cjs");
  assert.deepEqual(
    { boot: m.FULL.includes("js/ui/results-boot.js"), sheet: m.FULL.includes("js/ui/results-sheet.js"),
      chips: m.FULL.includes("js/share/share-card-chips.js"), quali: m.FULL.includes("js/ui/quali-sheet.js"), lazy: m.LAZY_RESULTS_SHEET },
    { boot: true, sheet: false, chips: false, quali: false,
      lazy: ["js/share/share-card-data.js", "js/share/share-card-layout.js", "js/share/share-card.js", "js/share/share-card-chips.js", "js/ui/results-sheet.js", "js/ui/quali-sheet.js"] },
  );
});

test("replacing the results host disconnects the prior spoken-card observer", () => {
  const SRC = fs.readFileSync(path.join(ROOT, "js/ui/results-sheet.js"), "utf8");
  const SAY = fnSource(SRC, "function sayCards(sheet, table, key) {");
  const SPOKEN = fnSource(SRC, "function spokenText(n) {");
  const observers = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.alive = true; observers.push(this); }
    observe() {}
    disconnect() { this.alive = false; }
  }
  const ctx = vm.createContext({
    MutationObserver, LiveRegion: { say() {} }, setTimeout: (fn) => fn(),
    Array, String,
  });
  // Absolute filename: tip vmSrcLoads is at ceiling; a missing filename would raise it.
  vm.runInContext(
    "var saidFor = null, saidWatch = null, saidMo = null, saidPending = null;\n" + SPOKEN + "\n" + SAY,
    ctx,
    { filename: absSrc("js/ui/results-sheet.js") },
  );
  const run = (sheet, key) => {
    ctx.sheet = sheet;
    ctx.table = { querySelectorAll: () => [{ textContent: "P1", children: [] }] };
    ctx.key = key;
    vm.runInContext("sayCards(sheet, table, key)", ctx, { filename: absSrc("js/ui/results-sheet.js") });
  };
  const a = { hidden: false }, b = { hidden: false };
  run(a, ["cars-a"]);
  assert.equal(observers.length, 1);
  assert.equal(observers[0].alive, true);
  run(b, ["cars-b"]);
  assert.equal(observers.length, 2, "a new host gets a fresh observer");
  assert.equal(observers[0].alive, false, "the prior host's observer is disconnected");
  assert.equal(observers[1].alive, true);
});

// #5898: a race quit during the ceremony (sheet still hidden) left its show-then-speak observer
// behind; the next results screen then spoke every earlier race's winner before its own.
test("a results screen speaks only its own race, however many were quit during the ceremony", () => {
  const SRC = fs.readFileSync(path.join(ROOT, "js/ui/results-sheet.js"), "utf8");
  const observers = [], said = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.alive = true; observers.push(this); }
    observe() {}
    disconnect() { this.alive = false; }
  }
  const ctx = vm.createContext({ MutationObserver, LiveRegion: { say(t) { said.push(t); } }, setTimeout: (fn) => fn(), Array, String });
  vm.runInContext("var saidFor = null, saidWatch = null, saidMo = null, saidPending = null;\n"
    + fnSource(SRC, "function spokenText(n) {") + "\n" + fnSource(SRC, "function sayCards(sheet, table, key) {"),
  ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const sheet = { hidden: true };
  const run = (winner) => {
    Object.assign(ctx, { sheet, key: [winner], table: { querySelectorAll: () => [{ textContent: "P1 " + winner, children: [] }] } });
    vm.runInContext("sayCards(sheet, table, key)", ctx, { filename: absSrc("js/ui/results-sheet.js") });
  };
  run("LEC"); run("NOR"); run("VER");   // two ceremonies quit, the third shows
  sheet.hidden = false;
  for (const o of observers) if (o.alive) o.fn();
  assert.deepEqual(said, ["P1 VER"]);
});

// GameResults.create hands out the #quali painter's stub: a call made before LAZY_RESULTS_SHEET lands
// replays on the real QualiSheet once the bundle evaluates, in call order; later calls go straight through.
test("the quali stub replays early calls on QualiSheet once the bundle loads", async () => {
  const calls = [];
  let finish;
  const ctx = vm.createContext({
    Log: { info() {}, warn() {} },
    ApexRoster: { LAZY_RESULTS_SHEET: ["js/ui/results-sheet.js", "js/ui/quali-sheet.js"], LAZY_RESULTS_SHEET_EDGES: [] },
    ScriptLoader: { create: () => ({ load: () => new Promise((r) => { finish = r; }) }) },
    Promise,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/results-boot.js"), "utf8").replace(/^const\b/gm, "var"), ctx,
    { filename: absSrc("js/ui/results-boot.js") });
  const q = ctx.GameResults.create({}).quali;
  q.open(["row"]);
  q.close();
  assert.deepEqual(calls, [], "nothing paints before the bundle lands");
  ctx.GameResultsSheet = { create: () => ({}) };
  ctx.QualiSheet = { create: () => ({ build: (r) => calls.push(["build", r]), open: (r) => calls.push(["open", r]), close: () => calls.push(["close"]) }) };
  finish(true);
  await new Promise((r) => setTimeout(r, 0));
  q.build(["late"]);
  assert.deepEqual(calls, [["open", ["row"]], ["close"], ["build", ["late"]]]);
});

// #8146: race entry must not start when results-sheet.js failed. Abort and an
// exhausted 404 both resolve false; the loading card offers Retry / Back. Back
// quits to the menu. Retry, once the bundle is restored, starts and the sheet
// has rows. Grand Prix and Time Trial share this gate. Audio still does not.
const ENTRY = symbolSource("async function startRaceBody()");
const LOADING = fs.readFileSync(path.join(ROOT, "js/ui/loading-card.js"), "utf8")
  + "\n" + fs.readFileSync(path.join(ROOT, "js/ui/loading-screen.js"), "utf8");
const BOOT = fs.readFileSync(path.join(ROOT, "js/ui/results-boot.js"), "utf8").replace(/^const\b/gm, "var");

function el() {
  const e = { children: [], listeners: {}, textContent: "", hidden: false, dataset: {}, className: "" };
  e.appendChild = (c) => { e.children.push(c); };
  e.remove = () => { e.removed = true; };
  e.addEventListener = (t, f) => { e.listeners[t] = f; };
  return e;
}

async function raceEntry({ mode, fails, choice, session, audioOk = true }) {
  const els = { loading: el(), "ld-gp": el(), "ld-text": el() };
  els.loading.hidden = false;
  const made = [], log = [], loads = [];
  const STOP = new Error("past the mark");
  const fn = () => {}, obj = new Proxy({}, { get: (t, k) => (k === "then" ? undefined : fn) });
  const ctx = vm.createContext({
    navigator: { userAgent: "Mozilla/5.0 apex-game-vm" }, window: { LightPresets: {} },
    document: { getElementById: (id) => els[id] || null, createElement: el },
    Log: { info() {}, warn() {} }, Promise, ApexRoster: { LAZY_RESULTS_SHEET: ["js/ui/results-sheet.js"], LAZY_RESULTS_SHEET_EDGES: [] },
    RaceEntryProfile: obj, loadingScreen: obj, isCareer: () => true,
    Career: { inCareer: () => false, conflicted: () => false, markWeekendStarted() {} },
    ensureCareerBody: async () => true, ensureRaceSession: async () => true, ensureLightPresets: async () => true,
    ensureAudio: async () => audioOk, quitToMenu: () => log.push("quit"), quitToMenuAfterCtxLost: fn,
    announce: (m) => log.push(m), radioVoice: obj, flow: "race", session, season: { round: 1 },
    SeasonCal: { conflicted: () => false, canRace: () => true }, resultsCam: obj, RaceCeremony: { resetLive: fn },
    _roadReflectionTransition: {}, IncidentSim: obj, raceCtl: obj, wxArc: obj, DebrisWorld: obj, Scopes: obj,
    banner: obj, raceMessageHistory: null, announcer: {}, hud: {}, _menuGate: {}, loadTrack: fn, trackIdx: 0,
    drills: null, gfxContextLost: () => false, releaseFieldScratch: () => { throw STOP; },
  });
  vm.runInContext(LOADING + "\nthis.LoadingScreen = LoadingScreen;", ctx, { filename: absSrc("js/ui/loading-screen.js") });
  ctx.ScriptLoader = { create: () => ({ load() {
    loads.push(mode);
    if (loads.length <= fails) {
      if (mode === "abort") return Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return Promise.resolve(false);
    }
    ctx.GameResultsSheet = { create: () => ({ buildResults(cars) { for (const c of cars) made.push(c); } }) };
    return Promise.resolve(true);
  } }) };
  vm.runInContext(BOOT + "\nthis.GameResults = GameResults;", ctx, { filename: absSrc("js/ui/results-boot.js") });
  ctx.lazyBundles = { ensureResultsSheet: () => ctx.GameResults.ensureLoaded() };
  vm.runInContext(ENTRY + "\nglobalThis.__run = startRaceBody;", ctx, { filename: "vm-slice:startRaceBody" });
  const pending = ctx.__run().then((v) => v, (e) => { if (e !== STOP) throw e; return "built"; });
  if (choice) {
    let row = null;
    for (let i = 0; i < 30 && !row; i++) {
      await new Promise((r) => setImmediate(r));
      row = els["ld-text"].children.find((c) => c.children && c.children.length);
    }
    const labels = row ? row.children.map((b) => b.textContent) : [];
    if (choice === "back" || choice === "retry") row.children[choice === "retry" ? 0 : 1].listeners.click();
    const v = await pending;
    if (v === "built") ctx.GameResultsSheet.create().buildResults([1, 2, 3, 4, 5]);
    return { v, labels, log, made, loads, session };
  }
  const v = await pending;
  if (v === "built") ctx.GameResultsSheet.create().buildResults([1, 2, 3, 4, 5]);
  return { v, labels: [], log, made, loads, session };
}

test("#8146 race entry shows Retry and Back when the results bundle aborts or 404s, for a Grand Prix and a Time Trial", async () => {
  for (const session of ["race", "tt"]) {
    for (const mode of ["abort", "404"]) {
      const back = await raceEntry({ mode, fails: 1, choice: "back", session });
      assert.deepEqual(back.labels, ["Retry", "Back to menu"]);
      assert.equal(back.v, false);
      assert.deepEqual(back.log, ["quit", "RACE MODULES FAILED TO LOAD — RETRY"]);
      assert.equal(back.made.length, 0);
      const again = await raceEntry({ mode, fails: 1, choice: "retry", session });
      assert.deepEqual(again.labels, ["Retry", "Back to menu"]);
      assert.equal(again.v, "built");
      assert.equal(again.loads.length, 2);
      assert.equal(again.made.length, 5);
    }
  }
});

test("#8146 a results bundle that loads on the first ask still starts, and a failed audio bundle does not block it", async () => {
  for (const session of ["race", "tt"]) {
    const ok = await raceEntry({ mode: "ok", fails: 0, choice: null, session });
    assert.equal(ok.v, "built");
    assert.equal(ok.made.length, 5);
    assert.deepEqual(ok.log, []);
    const quiet = await raceEntry({ mode: "ok", fails: 0, choice: null, session, audioOk: false });
    assert.equal(quiet.v, "built");
    assert.equal(quiet.made.length, 5);
  }
});



test("#8216 each sheet waits for its own painter through a shared, retryable bundle load", async () => {
  const loads = [];
  const calls = [];
  const ctx = vm.createContext({
    Log: { info() {}, warn() {} },
    ApexRoster: { LAZY_RESULTS_SHEET: ["js/ui/results-sheet.js", "js/ui/quali-sheet.js"] },
    ScriptLoader: { create: () => ({ load: () => new Promise((resolve) => loads.push(resolve)) }) },
  });
  vm.runInContext(BOOT, ctx, { filename: absSrc("js/ui/results-boot.js") });
  const { quali } = ctx.GameResults.create({});
  const qualifying = quali.ensureLoaded();
  const raceResults = ctx.GameResults.ensureLoaded();
  assert.equal(loads.length, 1, "both consumers join one transport");
  ctx.GameResultsSheet = { create: () => ({}) };
  loads.shift()(false);
  assert.equal(await raceResults, true, "results survives a missing qualifying painter");
  assert.equal(await qualifying, false);

  delete ctx.GameResultsSheet;
  ctx.QualiSheet = { create: () => ({ open: () => calls.push("open") }) };
  const retry = quali.ensureLoaded();
  quali.open([]);
  assert.equal(loads.length, 1, "the wrapper joins the retry for the missing row painter");
  assert.deepEqual(calls, []);
  ctx.GameResultsSheet = { create: () => ({}) };
  loads.shift()(false);
  assert.equal(await retry, true, "both required painters are present despite the partial transport result");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["open"]);
});

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

async function qualifyingEntryTest(mode) {
  let denied = 0, fail = true;
  const g = await createGame({ carMeshes: false, storage: { trackId: "monza" }, onSandbox(sb) {
    const head = sb.document.head;
    const append = head.appendChild.bind(head);
    head.appendChild = (el) => {
      if (!fail || el.tagName !== "SCRIPT" || !String(el.src).split("?")[0].endsWith("/quali-sheet.js")) return append(el);
      denied++;
      setImmediate(() => el.onerror?.({ type: "error" }));
      return el;
    };
  } });
  const { G } = g;
  const $ = (id) => g.sandbox.document.getElementById(id);
  const prompt = () => Array.from($("ld-text").children).find((row) => row.id === "ld-fail");
  const openQualifying = () => g.made.QualiNet.openQualiForNet(() => {});
  try {
    g.apex.headless(true);
    const first = openQualifying();
    assert.ok(await g.settle(prompt), "a failed qualifying painter offers recovery");
    const row = prompt();
    assert.equal($("loading").hidden, false);
    assert.equal($("quali").hidden, true);
    assert.notEqual(G.session, "quali", "the session waits to commit");
    assert.deepEqual(Array.from(row.children, (button) => button.textContent), ["Retry", "Back to menu"]);

    if (mode === "retry") {
      fail = false;
      row.children[0].click();
      await first;
    } else if (mode === "back") {
      const requests = denied;
      row.children[1].click();
      await first;
      assert.equal(prompt(), undefined);
      assert.equal($("loading").hidden, true);
      assert.equal($("overlay").hidden, false);
      assert.equal($("quali").hidden, true);
      assert.equal(denied, requests, "Back never requests a painter to close a hidden sheet");
      fail = false;
      await openQualifying();
    } else {
      G.trackIdx = g.sandbox.Tracks.LIST.findIndex((track) => track.id === "silverstone");
      const second = openQualifying();
      assert.ok(await g.settle(() => prompt() && prompt() !== row), "the newer request owns the recovery card");
      await first;
      const fresh = prompt();
      const requests = denied;
      row.children[0].click();
      await new Promise((resolve) => setImmediate(resolve));
      assert.strictEqual(prompt(), fresh);
      assert.equal($("ld-gp").textContent, "COULD NOT LOAD — check your connection");
      assert.equal(denied, requests, "a stale Retry does not start another download");
      fail = false;
      fresh.children[0].click();
      await second;
    }
    assert.equal(prompt(), undefined);
    assert.equal($("loading").hidden, true);
    assert.equal(G.session, "quali");
    assert.equal($("quali").hidden, false);
    assert.ok($("q-table").children.length > 0, "the real painter built rows");
  } finally {
    g.close();
  }
}

test("#8216 Qualifying can retry a missing script and open its populated sheet", () => qualifyingEntryTest("retry"));
test("#8216 Qualifying can return to the title and reopen without a leftover prompt", () => qualifyingEntryTest("back"));
test("#8216 an old qualifying recovery click cannot disturb the newer loading card", () => qualifyingEntryTest("supersede"));
