/* lazy-bundle-table.test.mjs — the BUNDLES descriptor table and need() (#7918 PR B: #7492 P7, #6609 step 6).
 *
 * 1. Every manifest LAZY_* group is claimed by a BUNDLES descriptor or sits on HAND_WRITTEN, a shrink-only list
 *    of groups still loaded by a hand-written ensure* (or outside lazy-bundles.js). Moving one onto the table
 *    deletes its line here; a new LAZY_* group must pick a side.
 * 2. A bundle() descriptor's ready map covers exactly its roster files. A hand row (no log) keeps the
 *    probes it already had: every ready key is a roster file, and an unlisted file stays unprobed.
 * 3. ensureBundle: memoised on the promise, a failure clears the memo, resident groups fetch nothing.
 * 4. need(names): each name (bare or phase-prefixed) reaches its door; an unknown name or a rejected door is false.
 *
 * lazy-bundles.js runs alone in a VM with a fake loadBackendScripts dep.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";

const require = createRequire(import.meta.url);
const manifest = require("../../tools/manifest.cjs");
const bundlesSrc = readFileSync(new URL("../../js/core/lazy-bundles.js", import.meta.url), "utf8");

// Shrink-only: delete a line when its group moves onto BUNDLES; never add one (a new group joins the table).
const HAND_WRITTEN = [
  "LAZY_CAM_EDITOR", "LAZY_CAREER_UI", "LAZY_CIRCUIT", "LAZY_DEV", "LAZY_DRILL_FORK",
  "LAZY_EDITOR", "LAZY_GARAGE_EXTERIOR", "LAZY_GFX_HI", "LAZY_LEARN", "LAZY_RACE",
  "LAZY_RESULTS_SHEET", "LAZY_SAVES_DATA", "LAZY_SCENERY", "LAZY_UI_PRESETS",
  "LAZY_WORKER", "LAZY_XR",
];
const HAND_WRITTEN_MAX = 22;

function world({ roster = {}, load = () => Promise.resolve(true), globals = {} } = {}) {
  const warns = [];
  const ctx = vm.createContext({
    console, Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams,
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_REAL_RACE: [], LAZY_CAREER: [], SCENERY_DIR: "js/circuits/scenery", ...roster,
    },
    performance: { now: () => 0, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" },
    Log: { warn(_c, m) { warns.push(m); }, info() {}, error() {}, debug() {} },
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true, hydrate: () => true, fullRaw: () => null },
    DataHub: { init() {} }, ScriptLoader: { retryMs: [] },
    document: { createElement() { return { dataset: {}, remove() {} }; }, head: { appendChild() {} } },
    ...globals,
  });
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  vm.runInContext(bundlesSrc + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const lb = ctx.LazyBundles.create({ els: { datahub: {} }, loadBackendScripts: (f, e, o) => load(ctx, f, e, o),
    applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null });
  return { ctx, lb, warns };
}

test("every manifest LAZY_* group is on the BUNDLES table or the shrink-only hand-written list", () => {
  const groups = Object.keys(manifest).filter((k) => /^LAZY_/.test(k) && !/_EDGES$/.test(k)).sort();
  const { lb } = world({ roster: manifest });
  const claimed = Object.values(lb.BUNDLES).map((b) => b.key);
  assert.deepEqual(claimed.filter((k) => HAND_WRITTEN.includes(k)), [], "a table group is not also hand-written");
  assert.deepEqual([...claimed, ...HAND_WRITTEN].sort(), groups, "each group claimed exactly once, none stale");
  assert.ok(HAND_WRITTEN.length <= HAND_WRITTEN_MAX, "HAND_WRITTEN only shrinks");
  assert.deepEqual(Object.keys(lb.BUNDLES).sort(), [
    "agent", "audio", "career", "data", "debrisPools", "decalCache", "garageSetup", "net", "packDecode", "perf", "raceSession", "realRace", "trackBuild",
  ], "#7492 P7, packDecode, decalCache, debris, plus the six hand rows (#6482 row 7)");
  assert.deepEqual(Object.keys(lb.BUNDLES).filter((id) => !lb.BUNDLES[id].log).sort(),
    ["agent", "audio", "net", "perf", "raceSession", "trackBuild"], "hand rows carry loaded/ready only");
});

test("each descriptor's ready map is exactly its roster files", () => {
  const { lb } = world({ roster: manifest });
  for (const [id, b] of Object.entries(lb.BUNDLES)) {
    assert.ok(b.files.length, `${id}: ${b.key} is in the manifest`);
    const files = [...manifest[b.key]].sort();
    if (b.log) {
      assert.deepEqual(Object.keys(b.ready).sort(), files, `${id}: one probe per file`);
    } else {
      // A hand row keeps the probes it already had. An unlisted file stays "no probe" (ready).
      assert.deepEqual([...b.files], [...manifest[b.key]], `${id}: roster files`);
      const known = new Set(files);
      const stale = Object.keys(b.ready).filter((k) => !known.has(k));
      assert.deepEqual(stale, [], `${id}: stale ready key`);
      assert.equal(typeof b.loaded.add, "function", `${id}: loaded set`);
    }
  }
  assert.equal(lb.BUNDLES.agent.edges, manifest.LAZY_EDGES, "agent edges stay LAZY_EDGES");
});

test("ensureBundle: memoised, retried after a failure, and a resident group fetches nothing", async () => {
  const FILES = ["js/career/regulations.js", "js/career/ai-dev.js", "js/career/experience.js"];
  let calls = 0;
  const w = world({ roster: { LAZY_CAREER: FILES }, load: async (c, files, _e, o) => {
    if (++calls === 1) return false;
    c.Regulations = {}; c.CareerAiDev = {}; c.CareerExperience = {};
    for (const f of files) o.loaded.add(f);
    return true;
  } });
  assert.equal(await w.lb.ensureBundle("career"), false);
  assert.ok(w.warns.some((m) => /the career bundle did not load/.test(m)));
  assert.equal(await w.lb.ensureBundle("career"), true);
  assert.equal(await w.lb.ensureCareerBody(), true);
  assert.equal(calls, 2, "one retry, then memoised");
  assert.equal(await w.lb.ensureBundle("nope"), false, "an unknown id is a miss, not a throw");

  const r = world({ roster: { LAZY_CAREER: FILES }, globals: { Regulations: {}, CareerAiDev: {}, CareerExperience: {} },
    load: () => { throw new Error("no fetch"); } });
  assert.equal(await r.lb.ensureBundle("career"), true);
});

test("need(names) resolves bare and phase-prefixed names to their doors", async () => {
  const loads = [];
  const w = world({ roster: { LAZY_CAREER: ["js/career/regulations.js"], LAZY_DATA: ["js/data/hub.js"] },
    load: async (c, files, _e, o) => {
      loads.push(...files);
      if (files.includes("js/career/regulations.js")) c.Regulations = {};
      for (const f of files) o && o.loaded && o.loaded.add(f);
      return true;
    } });
  assert.equal(await w.lb.need(["door:career", "data", "P2:circuit"], { circuit: 0 }), true);
  assert.deepEqual(loads.sort(), ["js/career/regulations.js", "js/data/hub.js"]);
  assert.equal(await w.lb.need([]), true, "nothing needed");
  assert.equal(await w.lb.need(["door:warp"]), false, "an unknown name");
  assert.ok(w.warns.some((m) => /no bundle named door:warp/.test(m)));
  assert.equal(await w.lb.need(["toString"]), false, "no prototype keys");
  assert.equal(await w.lb.need(["P2:circuit"]), false, "a circuit need without an index");
});

test("need(): a door that rejects or throws reads false", async () => {
  const w = world({ roster: { LAZY_CAREER: ["js/career/regulations.js"] }, load: () => { throw new Error("offline"); } });
  assert.equal(await w.lb.need(["career"]), false);
  w.ctx.Tracks.LIST = [{ id: "monza" }];
  w.ctx.Tracks.circuitPayloadResident = () => false;   // load "succeeds" but the payload never lands: ensureCircuit rejects
  assert.equal(await w.lb.need(["circuit"], { circuit: 0 }), false);
});

// #13680: the GARAGE SETUP door. setup-sheet.js and livery-design-editor.js left FULL; openGarage awaits this on a cold tap.
test("ensureGarageSetup: the roster files in edge order, true once SetupUI is real, a miss retried, warmed by ensureGarageData", async () => {
  const roster = { LAZY_GARAGE_SETUP: manifest.LAZY_GARAGE_SETUP, LAZY_GARAGE_SETUP_EDGES: manifest.LAZY_GARAGE_SETUP_EDGES };
  const full = new Set(manifest.FULL);
  assert.deepEqual(manifest.LAZY_GARAGE_SETUP.filter((f) => full.has(f)), [], "both files left FULL");
  assert.equal(full.has("js/race/driving-coach.js"), false, "the coach's SetupTrials reads stay typeof-guarded (lazy both sides)");
  const seen = [];
  const w = world({ roster, load: async (c, files, _e, o) => {
    seen.push([...files]);
    if (seen.length === 1) return false;
    c.SetupTrials = c.SetupExperiments = c.GarageLiveryDesignEditor = {}; c.SetupUI = { create() { return {}; } };
    for (const f of files) o.loaded.add(f);
    return true;
  } });
  assert.equal(await w.lb.ensureGarageSetup(), false);
  assert.ok(w.warns.some((m) => /garage setup sheet did not load/.test(m)));
  assert.equal(await w.lb.need(["garageSetup"]), true);
  assert.equal(await w.lb.ensureGarageSetup(), true, "memoised");
  assert.deepEqual(seen[1], [...manifest.LAZY_GARAGE_SETUP]);
  assert.equal(seen.length, 2);
  const cold = world({ roster, load: async (_c, files) => { seen.push([...files]); return false; } });
  await cold.lb.ensureGarageData();
  assert.equal(seen.length, 3, "the garage-tables door asks for the sheet too");
});

// #13680 review: the cold GARAGE tap. One load and one open however many taps land while it loads (the last tap's
// `from` wins); a failed load calls fail once, opens nothing, and the next tap retries.
test("awaitGarageSetup: taps while cold dedupe to one open; a miss notifies, then a tap retries", async () => {
  const roster = { LAZY_GARAGE_SETUP: manifest.LAZY_GARAGE_SETUP, LAZY_GARAGE_SETUP_EDGES: manifest.LAZY_GARAGE_SETUP_EDGES };
  let loads = 0, release;
  const w = world({ roster, load: (c, files, _e, o) => {
    loads++;
    if (loads === 1) return Promise.resolve(false);
    return new Promise((r) => { release = () => { c.SetupTrials = c.SetupExperiments = c.GarageLiveryDesignEditor = {}; c.SetupUI = {}; for (const f of files) o.loaded.add(f); r(true); }; });
  } });
  const opened = [], fails = [];
  const tap = (from) => w.lb.awaitGarageSetup(from, (f) => opened.push(f), () => fails.push(from));
  assert.equal(w.lb.garageSetupReady(), false, "an unbound bare ref reads not-ready, never throws");
  assert.equal(tap("menu"), true, "the first cold tap primes");
  assert.equal(tap("menu"), false, "a second tap only retargets");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([opened, fails.length, loads], [[], 1, 1], "a miss opens nothing and notifies once");
  assert.equal(tap("select"), true, "after a miss the next tap starts a fresh wait");
  assert.equal(tap("career"), false);
  assert.equal(tap("share"), false);
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([opened, fails.length, loads], [["share"], 1, 2], "one load, one open, the latest from");
  assert.equal(w.lb.garageSetupReady(), true);
});

test("a cold RACE! tap survives an unloaded setup bundle, and the race start mounts the pause comparison box (#13894)", async () => {
  const start = symbolSource("function startRace() {"), head = start.slice(0, start.indexOf("  const rs = $(\"race-settings\");"));
  const kick = symbolSource("function kickRaceBundles(audio) {").split("\nfunction startRace() {")[0];   // a one-line body: the helper reads on to the next top-level close
  let cancelled = 0, mounted = 0, resolve;
  const landed = new Promise((r) => { resolve = r; });
  const c = vm.createContext({ titleVisit: 0, pendingFinishQuit: true, ttGarageDoor() {}, G: {},
    setupTrialSession: { pending: () => false, cancel: () => { cancelled++; } },
    setupCam: null, ensureRaceSession() {}, ensureLightPresets() {}, ensureGarageData() {}, ensureAudio() {},
    lazyBundles: { ensureResultsSheet() {}, ensureGarageSetup: () => landed } });
  vm.runInContext(head + "}\n" + kick + "\nthis.startRace = startRace; this.kick = kickRaceBundles;", c, { filename: absSrc(GAME_REL) });
  assert.doesNotThrow(() => c.startRace(), "SetupTrials is unbound until the setup bundle lands");
  assert.equal(cancelled, 1);
  c.kick(false);
  c.SetupTrials = { mountPause: (g) => { assert.equal(g, c.G); mounted++; } };
  resolve(true); await landed; await null;
  assert.equal(mounted, 1, "the landed bundle mounts the pause box without the sheet ever opening");
});
