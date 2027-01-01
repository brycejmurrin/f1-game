/* global-registry.test.mjs — a LINKER for the globals architecture.
 *
 * Bedrock Phase 0 (docs/research/ARCHITECTURE-REDESIGN-2026-08.md, "Phase 0 —
 * Observe"). Every js/ file is an IIFE assigning one global; nothing verified
 * that the file really assigns exactly the global it is supposed to, or that
 * every global it references is assigned by SOME file that loads first. The
 * post-extraction ritual was "grep the removed symbols" — this test replaces
 * it with the real reference graph from tools/check/scan-globals.mjs (espree +
 * eslint-scope over every manifest FULL + DEFERRED + LAZY_AGENT file, scanned LIVE — no
 * artifacts/ state, works from a fresh clone).
 *
 * Rules, with the currently-known violations FROZEN as baselines in the
 * size-ratchet idiom (existing entries are tolerated and documented;
 * new code cannot add to them — fix the read or extend the manifest instead):
 *
 *   1. one file, one global — every file eval-assigns exactly one global.
 *      Exceptions are enumerated: mat4.js's [M4, V3] pair, plus the deliberate
 *      multi-writer ACCUMULATOR globals — GLXShaders/TLXShaders (writer counts
 *      frozen) and TrackDefs (product data designed to grow: every new circuit
 *      is a new writer, so only its js/circuits/ home is pinned, not a count).
 *   2. eval-time reads resolve in load order — a global referenced during
 *      evaluation must be assigned by an earlier-or-same file (this is the
 *      invariant HARD_EDGES hand-records; violating it is a load-time
 *      ReferenceError). Asserted via the scanner's own --check logic.
 *   3. call-time reads resolve somewhere — a global referenced inside a
 *      function body must be assigned by SOME manifest file, be a host/env
 *      name, or sit in the frozen externals baseline below.
 *
 * The scan is EVIDENCE, not a pruner: dynamic `window[expr]` access is a
 * known false-negative class; the scanner lists such sites and this test
 * asserts the count stays zero so the class cannot creep in unseen.
 *
 * Run: node --test tests/unit/global-registry.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { scanRepo, buildGraph, checkGraph, LAZY_BUNDLES } from "../../tools/check/scan-globals.mjs";

const require = createRequire(import.meta.url);
const MANIFEST = require("../../tools/manifest.cjs");
// "everything directly under <dir>/" as a path regex, from the manifest's own
// directory constant — the one place the circuits' home is spelled.
const homeOf = (dir) => new RegExp("^" + dir.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + "/[^/]+\\.js$");

// One scan serves every test below (~2 s for the ~170 files).
const scan = scanRepo();
const graph = buildGraph(scan);
const report = checkGraph(scan);

// ---------------------------------------------------------------------------
// Frozen baselines (the ratchet). Shrinking any of these is progress; growth
// is the defect this suite exists to catch.

// Files allowed to eval-assign MORE than one global, with the exact set.
const MULTI_GLOBAL = {
  "js/ui/layers.js": ["Screens", "UiLayers"], // #7924 m8a: Screens.go beside UiLayers; eagerScripts is exact, so no new script slot
  "js/core/mat4.js": ["M4", "V3"], // grandfathered pair — the matrix+vector math island
  // eagerScripts is exact, so LazyEditorDoor shares dom.js's slot (#7927 m4b).
  // It is not a Dom method: Dom stays free of G. Program-level var LazyEditorDoor.
  "js/ui/dom.js": ["Dom", "LazyEditorDoor"],
  // #9562 m1: GameModes (the one G.flow/G.session writer) shares session-entry.js's eager slot;
  // session-kind.js is LAZY_RACE_SESSION and the title doors fire before it lands.
  "js/race/session-entry.js": ["GameModes", "SessionEntry"],
  // Title-boot audio stub: installs the full LAZY_AUDIO surface so menus do not
  // throw; ensureAudio() reinjects the real modules (var reassignment).
  "js/audio/stub.js": [
    "Announcer", "AudioPanel", "CarSfx", "DrivingCues", "ErsLayer", "GameAudio",
    "GameAudioRadioFx", "GameAudioSignal", "GameAudioSoundtrack", "GameAudioToneModel",
    "KerbRumble", "RadioVoice", "RecordedAnnouncer", "RivalAudio", "VoicePack",
  ],
  // Title-boot race-session stub; ensureRaceSession() reinjects via `var`.
  "js/race/session-stub.js": [
    "Damage", "DamageHandling", "Duel", "FlyingStart", "JumpStartPenalty", "MarshalPanels", "PitLane", "RaceCeremony", "RaceEngineer",
    "RaceFacts", "RaceRadio", "RadioLines", "Reliability", "SessionRecords",
    "Spotter", "StartLights",
  ],
};

// Globals deliberately written by MANY files (accumulator idiom:
// `window.X = Object.assign(window.X || {}, …)` / `(window.X = window.X || []).push`).
// Value = the frozen writer count; the writer set may only shrink or stay.
// Growing one is a deliberate act: bump the count in the same commit that
// adds the writer (e.g. a new shader file merging into GLXShaders).
const SHARED_GLOBALS = {
  GLXShaders: 4,  // shaders/lit|sky|fx|post.js each merge their GLSL sources in
  TLXShaders: 17,  // the three/ TSL family does the same for the deferred backend
  // LAZY_AUDIO reinjection: stub.js then the real module (cap 2 each).
  GameAudio: 2, GameAudioSignal: 2, GameAudioSoundtrack: 2, GameAudioRadioFx: 2,
  GameAudioToneModel: 2, CarSfx: 2, ErsLayer: 2, KerbRumble: 2, RivalAudio: 2, VoicePack: 2,
  RecordedAnnouncer: 2, DrivingCues: 2, RadioVoice: 2, Announcer: 2, AudioPanel: 2,
  // LAZY_RACE_SESSION reinjection: session-stub.js then the real module (cap 2).
  Damage: 2, DamageHandling: 2, Duel: 2, FlyingStart: 2, JumpStartPenalty: 2, MarshalPanels: 2, PitLane: 2, RaceCeremony: 2, RaceEngineer: 2,
  RaceFacts: 2, RaceRadio: 2, RadioLines: 2, Reliability: 2, SessionRecords: 2,
  Spotter: 2, StartLights: 2,
};

// Accumulator globals that are PRODUCT DATA designed to grow — no writer-count
// freeze, only a writer-location rule. TrackDefs gains a writer with every new
// circuit (`new-track` is a sanctioned routine flow); per-file discipline is
// already covered by the one-global rule above (each circuit file assigns
// exactly TrackDefs), so the only thing to pin is that nothing OUTSIDE
// js/circuits/ (plus the GENERATED title meta roster) ever writes it.
const GROWABLE_GLOBALS = {
  TrackDefs: new RegExp(
    "^(?:" + MANIFEST.CIRCUITS_DIR.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + "/[^/]+\\.js"
    + "|" + String(MANIFEST.CIRCUIT_META).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
    + ")$"),
  // Same idiom, same reason, one directory deeper: each circuit's bespoke
  // scenery closure was split out of its def file so the 1,083 KB of closures
  // stops riding the boot script wall for a session that builds ONE circuit.
  // Forty writers by design; what is pinned is that nothing outside the split
  // directory writes it.
  TrackScenery: homeOf(MANIFEST.SCENERY_DIR),
};

// Known reads of names NO manifest file assigns — each with its story. A new
// external name is a red flag (an undeclared dependency or a typo'd global).
const KNOWN_EXTERNAL_READS = {
  "js/render/shared/compatibility-recovery.js": ["__APEX_BUILD", "__apexErrors"], // Shell-owned build id and diagnostic ring (index.html), preserved in the recovery card.
  "js/camera/cockpit-preview.js": ["CockpitPreviewFrame"], // Runtime export in the isolated same-origin cockpit-view.html iframe; parent reads only after its load event, not a second eval-time module global.
  "js/ui/loading-card.js": ["__apexFullIntro"], // harness opt-in (page.addInitScript) to player-pace intro under navigator.webdriver; isAutomation() reads it, garage-out-before-card.spec sets it
  "js/ui/layers.js": ["HTMLDialogElement"], // Browser native dialog prototype; typeof-guarded opening-order tracking, absent in VM mocks.
  "js/track/core/def.js": ["CircuitElevations"],  // tools/gen/bake-elevation.mjs output; typeof-guarded feature probe (moved from tracks.js with elevationAt)
  "js/editor/custom-tracks.js": ["TrackDesigner", "TrackCodec"], // the LAZY_EDITOR screen and codec; typeof-guarded, reached only after ensureEditor() loaded the bundle
  "js/audio/spotify.js": [
    "Spotify",                      // the Spotify Web Playback SDK, injected at connect time
    "onSpotifyWebPlaybackSDKReady", // the SDK's own window callback contract
    "__APEX_NATIVE__",              // Electron preload (desktop/preload.js); absent in the browser
    "Capacitor",                    // injected by the Capacitor Android/iOS runtime; absent on web
  ],
  "js/core/native.js": [
    "__APEX_NATIVE__",              // Electron preload
    "Capacitor",                    // Capacitor runtime; isNativePlatform / getPlatform / Plugins
  ],
  "js/career/save-file.js": ["__APEX_BUILD"],   // exportRecovery stamps the shell build id
  "js/ui/select-screen.js": ["TrackDesigner"],   // EDIT on a custom circuit's preview (typeof-guarded behind CustomTracks.ensureEditor())
  "js/career/career-backup.js": ["__APEX_BUILD"],     // backup envelope stamps the shell build id
  "js/editor/codec.js": ["__APEX_BUILD"],             // the track file envelope stamps the shell build id, like the backup
  "js/perf/governor.js": ["__APEX_BUILD"],            // index.html inline shell script sets these —
  "js/track/scenery/festive-lights.js": ["__TEST_MODE"], // AUTO stays dark under the test shell and the game VM (#15115)
  "js/agent/apex.js": ["__APEX_BUILD", "__apexErrors", "__apexROLoops", "__TEST_MODE"],   // __TEST_MODE: #10820 netplay gate; the shell is outside the manifest,
  "js/game.js": ["__APEX_BUILD", "__apexReportError", "scheduler"], // shell build id + error card; scheduler.yield (Chrome 129+) typeof-guarded in startRaceBody, Safari → setTimeout(0)
  // visor-optics.js and race-entry-profile.js once listed "G"/"loadingScreen" here: both are function-scoped consts in
  // game.js's IIFE, so those typeof reads were always false (#5964, #5965). game.js now hands them in (bind/bindGame).
  "js/perf/race-entry-profile.js": ["scheduler"], // afterPaint yield
  "js/car/car-draw.js": ["scheduler"], // warmCarAssetsAsync's step yield (Chrome 129+, perf hunt 4 F3.3); typeof-guarded, else setTimeout(0)
  "js/track/tracks.js": ["scheduler"], // buildPaced's task yield between slices under the race cover (pace.rafEvery, B·H14); typeof-guarded, else setTimeout(0)
  "js/render/shared/assets.js": ["scheduler", "__APEX_BUILD"], // strip-decode yield (Chrome 129+); typeof-guarded, else queueMicrotask / setTimeout(0); the pack manifest is asked for under the shell build (`?b=`, #5629)
  "js/ui/platform-session.js": ["__apexBoot"],   // index.html's boot trail: stage + first boot error, kept across the guard's retry reload (#7918 m9)
  "js/ui/update-check.js": ["__apexGuardOk"],   // index.html's boot version guard: set only when its version.json read succeeded (#4925)
  "js/render/renderer-boot.js": ["__APEX_BUILD"], // the canary's retirement record names the build that retired the pick (#4995)
  "js/core/script-loader.js": ["__APEX_BUILD"], // the shell stamps dynamically injected asset URLs
  "js/core/lazy-bundles.js": ["__TEST_MODE", "__APEX_BUILD", "scheduler"], // Playwright agent-surface flag; prefetch URL stamp; scheduler.yield (Chrome 129+) typeof-guarded in ensureAudio, Safari → setTimeout(0)
  "js/car/input-ghost.js": ["__APEX_BUILD"],   // envelope stamps the shell build id (index.html inline)
  "js/race/session-records.js": ["__APEX_BUILD"], // TT input-ghost meta stamps the same shell build
  "js/track/build-client.js": ["__APEX_BUILD"],     // stamps the build Worker's URL like loadBackendScripts
  "js/workers/bitmap-decode-client.js": ["__APEX_BUILD"], // stamps the bitmap decode Worker's URL like build-client
  "js/net/scan.js": ["jsQR"],                     // vendored decoder, script-injected on demand
  "js/agent/apex-gpu-capture.js": ["SPECTOR"], // vendored Spector.js bundle (vendor/gpu-capture); window["SPECTOR"] after enable (#2964)
  "js/render/three/tlx.js": ["__apexErrors"], // shell error ring: budget-exhausted gfx paths record without overlay
  "js/render/three/tlx-xr.js": ["XRWebGLLayer"], // WebXR immersive layer (browser API), carved from tlx.js (#7875 PR B3)
  "js/render/glx/glx.js": ["__apexErrors"], // shell error ring: past the ctx-loss reload budget, record for __apex.diag() without the full-screen overlay
  "js/xr/xr-session.js": ["XRRigidTransform"], // WebXR recenter offset (browser API)
};

// ---------------------------------------------------------------------------

test("every manifest file parses (the scan itself is whole)", () => {
  assert.deepEqual(scan.errors, [], "scan-globals could not parse a manifest file");
  assert.equal(scan.files.size, new Set(scan.all).size, "a manifest file was not scanned");
  // A file listed twice is one scan. The one sanctioned twin: LodSelect sits in both the webgl2 and three DEFERRED
  // groups (a `var`, so a TLX tab that later loads GLX re-injects it safely; #6547 step 7).
  const twice = scan.all.filter((f, i) => scan.all.indexOf(f) !== i);
  assert.deepEqual(twice, ["js/render/shared/lod-select.js"], "a manifest file is listed in two groups");
});

test("one file, one global — every file eval-assigns exactly its declared global", () => {
  const bad = [];
  for (const rel of scan.all) {
    const r = scan.files.get(rel);
    const got = [...r.assigns].sort();
    const expected = MULTI_GLOBAL[rel];
    if (expected) {
      if (JSON.stringify(got) !== JSON.stringify([...expected].sort()))
        bad.push(`${rel} assigns [${got}] (baseline says [${expected}])`);
    } else if (got.length !== 1) {
      bad.push(`${rel} assigns ${got.length} globals [${got}] — one file, one global`);
    }
  }
  assert.deepEqual(bad, [],
    "a file's eval-time global assignments drifted from the one-global rule; " +
    "new multi-global files are not allowed — split the file or fix the leak");
});

test("every global has one writer, except the declared accumulators", () => {
  const bad = [];
  for (const [nm, writers] of scan.assignedBy) {
    const where = GROWABLE_GLOBALS[nm];
    if (where) {
      // growable product-data accumulator: any number of writers, but only
      // from the declared location.
      for (const f of writers)
        if (!where.test(f)) bad.push(`${nm} is written by ${f}, outside its home ${where}`);
      continue;
    }
    const cap = SHARED_GLOBALS[nm] ?? 1;
    if (writers.length > cap)
      bad.push(`${nm} is written by ${writers.length} files (frozen at ${cap}): ${writers.join(", ")}`);
  }
  assert.deepEqual(bad, [],
    "a global gained a writer. If this is a deliberate new writer — e.g. a new " +
    "shader file merging into GLXShaders/TLXShaders — bump that name's frozen " +
    "count in SHARED_GLOBALS in this same commit; a second writer to a normal " +
    "single-owner global is a collision — rename the new file's global instead");
});

test("eval-time reads resolve in load order (manifest FULL is a topological sort)", () => {
  assert.deepEqual(report.toposort, [],
    "a file references a global AT EVAL TIME that no earlier file assigns — " +
    "that is a ReferenceError at load; reorder the manifest (and index.html) or defer the read");
});

test("each lazy bundle resolves its eval-time reads on its own (FULL, or earlier in the same bundle)", () => {
  // Pre-existing cross-bundle reads, by "file reads Name". None today; it may only shrink.
  const KNOWN_CROSS_BUNDLE = [];
  const cross = report.toposort.filter((r) => scan.lazy.includes(r.file))
    .map((r) => `${r.file} reads ${r.name}`).filter((k) => !KNOWN_CROSS_BUNDLE.includes(k));
  assert.deepEqual(cross, [], "a lazy file eval-reads a global provided only by ANOTHER lazy bundle");
  // bites: a fixture where the provider sits in an earlier-listed OTHER bundle fails, same bundle passes
  const rec = (assigns, evalReads) => ({ assigns: new Set(assigns), assignsCall: new Set(), evalReads: new Set(evalReads), callReads: new Set(), typeofReads: new Set() });
  const files = new Map([["a.js", rec(["Foo"], [])], ["b.js", rec([], ["Foo"])]]);
  const mk = (lazyBundles) => checkGraph({ full: [], deferred: {}, lazy: ["a.js", "b.js"], lazyBundles, files, assignedBy: new Map([["Foo", ["a.js"]]]) }).toposort;
  assert.equal(mk({ ONE: ["a.js"], TWO: ["b.js"] }).length, 1);
  assert.equal(mk({ ONE: ["a.js", "b.js"] }).length, 0);
});

test("LAZY_BUNDLES names every manifest lazy roster except the worker build", () => {
  // LAZY_WORKER is a worker build (its own global scope); LAZY_DEV (gfx-debug-overlay) is scanned since #10918.
  const OMITTED = ["LAZY_WORKER"];
  const rosters = Object.keys(MANIFEST).filter((k) => /^LAZY_/.test(k) && !/_EDGES$/.test(k) && Array.isArray(MANIFEST[k]));
  assert.deepEqual(rosters.filter((k) => !LAZY_BUNDLES.includes(k) && !OMITTED.includes(k)), [],
    "a new LAZY_* roster is not covered by the per-bundle check: add it to LAZY_BUNDLES in scan-globals.mjs");
});

test("OVERLAY_PAGE files are all tags of OVERLAY_ROSTER", () => {
  const roster = MANIFEST.OVERLAY_ROSTER.map((t) => t.file);
  assert.deepEqual(MANIFEST.OVERLAY_PAGE.filter((f) => !roster.includes(f)), []);
});

test("deferred-backend globals are never eval-read by tagged files", () => {
  // A FULL file eval-reading a DEFERRED-only global (TLX/WGX/…) would crash
  // every boot that does not opt into that backend. The scanner separates
  // these; today there are none and none may appear.
  assert.deepEqual(report.deferredProvided, [],
    "an eval-time read is served only by a deferred (injected) file — that global " +
    "does not exist at tag-evaluation time");
});

test("call-time reads resolve to SOME manifest global, or a documented external", () => {
  const bad = [];
  for (const rel of scan.all) {
    const rec = graph.files[rel];
    const allowed = KNOWN_EXTERNAL_READS[rel] || [];
    for (const nm of rec.externalReads)
      if (!allowed.includes(nm))
        bad.push(`${rel} reads "${nm}" which no manifest file assigns and no baseline explains`);
  }
  assert.deepEqual(bad, [],
    "an undeclared global read appeared — either it is a typo, a missing manifest " +
    "file, or a genuinely new external dependency (document it in KNOWN_EXTERNAL_READS " +
    "with its story, in the same commit that adds it)");
});

// Dynamic `window[<expr>]` sites the scanner cannot resolve, frozen as
// "file:line" strings with a reason. Empty today, and it should stay that
// way — an entry here is a permanent blind spot in the registry.
const KNOWN_UNSCANNABLE_SITES = [];

const unscannableSites = (files, known) => Object.entries(files)
  .flatMap(([f, r]) => r.unscannable.map((u) => `${f}:${u.line}`))
  .filter((s) => !known.includes(s));

test("the unscannable window[<expr>] class stays extinct", () => {
  const sites = unscannableSites(graph.files, KNOWN_UNSCANNABLE_SITES);
  assert.deepEqual(sites, [],
    "dynamic window[expr] access defeats the whole registry — name the global " +
    "statically; if truly unavoidable, record the site in KNOWN_UNSCANNABLE_SITES " +
    "as \"file:line\" with a comment saying why it cannot be static");
});

test("positive control: an unscannable site is reported unless baselined", () => {
  // KNOWN_UNSCANNABLE_SITES is empty today, so the failure branch above has never run.
  const files = { "fixture-a": { unscannable: [{ line: 7 }] }, "fixture-b": { unscannable: [] } };
  assert.deepEqual(unscannableSites(files, []), ["fixture-a:7"]);
  assert.deepEqual(unscannableSites(files, ["fixture-a:7"]), []);
});

// Every `window.__X = …` the shipped code writes, with ONE file that reads it
// (R3-ARCHITECTURE-14, 2026-10-10). The registry above links global READS; a
// member WRITE onto window is invisible to it, so a capture probe outlived its
// capture: `window.__apexAtmoSkyProbe` (atmosphere.js skyGlowProbe) had no
// reader anywhere and was deleted. A new write needs a named reader here — a
// spec, tool or module that uses it — or it is dead weight on every page.
const WINDOW_WRITES = {
  __APEX_BUILD: "js/career/career-backup.js",      // the shell's build id, stamped into every save/file envelope
  __apex: "tools/shot/agent.mjs",                   // the dev API itself (game.js binds ApexApi)
  __apexGuardOk: "js/ui/update-check.js",          // the boot guard read version.json → UpdateCheck's throttle starts at boot (#4925)
  __apexBoot: "js/ui/platform-session.js",        // index.html's boot trail → Settings boot diagnostics row (#7918 m9)
  __apexErrors: "js/agent/apex.js",                 // index.html's error ring → __apex health
  __apexROLoops: "js/agent/apex.js",                // index.html's ResizeObserver loop counter → health roLoops
  __apexReportError: "js/game.js",                  // the shell's visible error card
  __apexScriptRepair: "tests/unit/boot-script-repair-overlay.test.mjs", // shell scriptRetry: overlay suppressed until reload
  __apexXr: "tests/unit/xr-phase0.test.mjs",        // xr-boot's phase-0 seam
};

test("every window.__* write has a named reader (no write-only probes)", () => {
  const files = ["index.html"];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = rel + "/" + e.name;
      if (e.isDirectory()) walk(r);
      else if (e.name.endsWith(".js")) files.push(r);
    }
  };
  walk("js");
  const writers = new Map();
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n")
      .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n");   // a comment naming the write is not one
    for (const m of code.matchAll(/window\.(__[A-Za-z0-9_]+)\s*=(?!=)/g)) {
      if (!writers.has(m[1])) writers.set(m[1], new Set());
      writers.get(m[1]).add(f);
    }
  }
  assert.deepEqual([...writers.keys()].sort(), Object.keys(WINDOW_WRITES).sort(),
    "a window.__* write appeared or went: name the file that reads it in WINDOW_WRITES (or delete the write)");
  for (const [name, reader] of Object.entries(WINDOW_WRITES)) {
    assert.ok(!writers.get(name).has(reader), `${name}: the reader must not be its own writer (${reader})`);
    const src = fs.readFileSync(path.join(ROOT, reader), "utf8");
    assert.ok(new RegExp("\\b" + name + "\\b").test(src), `${name}: ${reader} no longer reads it`);
  }
});
