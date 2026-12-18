/* lazy-bundles-load-memos.test.mjs — LazyBundles load memos after a failure (#7599, #7490 rows 34, 38, 39).
 *
 * 1. A failed audio load is retried at most once per cooldown by the gesture unlock, never per tap or key repeat.
 * 2. A VS FRIEND retry after wire() threw re-wires the same lobby: one createNetwork, not two.
 * 3. A rejected loader leaves no unhandled rejection from the race-session, net, audio or agent memo.
 *
 * lazy-bundles.js runs alone in a VM with a fake loadBackendScripts dep (no ScriptLoader, no script tags).
 * Run: node --test tests/unit/lazy-bundles-load-memos.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const bundlesSrc = readFileSync(new URL("../../js/core/lazy-bundles.js", import.meta.url), "utf8");
const turns = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

const AUDIO = ["js/audio/signal.js"];
const NET = ["js/net/netplay.js"];
const SESSION = ["js/race/reliability.js"];   // a READY-probed file: an unknown one counts as already real
const AGENT = ["js/agent/apex.js"];

function world({ load, globals = {}, deps = {}, roster = {} }) {
  const clock = { t: 1000 };
  const listeners = [];
  const ctx = vm.createContext({
    console, Promise, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, URLSearchParams,
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: AGENT, LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_RACE_SESSION: SESSION, LAZY_RACE_SESSION_EDGES: [],
      LAZY_AUDIO: AUDIO, LAZY_AUDIO_EDGES: [],
      LAZY_TRACK_BUILD: [], LAZY_TRACK_BUILD_EDGES: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_NET: NET, LAZY_NET_EDGES: [],
      LAZY_PERF: [], LAZY_PERF_EDGES: [],
      SCENERY_DIR: "js/circuits/scenery",
      ...roster,
    },
    performance: { now: () => clock.t, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "apex-game-vm", userActivation: { hasBeenActive: true } },
    location: { search: "", hostname: "example.com" },
    Log: { warn() {}, info() {}, error() {}, debug() {} },
    TrackBuildProps: { build() {} }, TrackModels: {}, TrackHiddenFaces: {},
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true, hydrate: () => true },
    document: { createElement() { return { dataset: {}, remove() {} }; }, head: { appendChild() {} } },
    ...globals,
  });
  ctx.window = ctx;
  ctx.addEventListener = (type, fn, capture) => { listeners.push({ type, fn, capture: !!capture }); };
  ctx.removeEventListener = (type, fn, capture) => {
    for (let i = listeners.length - 1; i >= 0; i--) {
      const l = listeners[i];
      if (l.type === type && l.fn === fn && l.capture === !!capture) listeners.splice(i, 1);
    }
  };
  ctx.dispatchEvent = (ev) => { for (const l of listeners.slice()) if (l.type === ev.type) l.fn(ev); return true; };
  vm.runInContext(bundlesSrc + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  const lb = ctx.LazyBundles.create({
    els: {}, loadBackendScripts: load, applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null, ...deps,
  });
  return { ctx, lb, clock };
}

test("a failed audio load: N taps and key repeats retry once per cooldown, not N times (row 34)", async () => {
  let audioLoads = 0;
  const w = world({
    load: (files) => { if (files === AUDIO || files[0] === AUDIO[0]) audioLoads++; return Promise.resolve(false); },
    globals: { GameAudio: { _stub: true, init() {} } },
  });
  const tap = () => w.ctx.dispatchEvent({ type: "click", isTrusted: true });
  tap();
  await turns();
  assert.equal(audioLoads, 1, "precondition: the first tap requests the bundle");
  for (let i = 0; i < 10; i++) {
    tap();
    w.ctx.dispatchEvent({ type: "keydown", key: "a", repeat: true, isTrusted: true });
    w.clock.t += 100;
    await turns(3);
  }
  assert.equal(audioLoads, 1, "taps inside the cooldown re-requested the failed bundle");
  w.clock.t += 5000;
  for (let i = 0; i < 10; i++) {
    w.ctx.dispatchEvent({ type: "keydown", key: "a", repeat: true, isTrusted: true });
    await turns(3);
  }
  assert.equal(audioLoads, 1, "a key auto-repeat retried the load");
  for (let i = 0; i < 10; i++) { tap(); await turns(3); }
  assert.equal(audioLoads, 2, "after the cooldown N taps make exactly one retry");
  // A direct caller (Settings, RACE!) is not throttled: only the gesture retry is.
  await w.lb.ensureAudio();
  assert.equal(audioLoads, 3);
});

test("a VS FRIEND retry after wire() threw builds the network once (row 38)", async () => {
  let made = 0, wires = 0;
  const lobby = { wire() { wires++; if (wires === 1) throw new Error("bind failed"); } };
  const w = world({
    load: () => Promise.resolve(true),
    globals: { NetPlay: {}, NetLobby: {} },
    deps: { createNetwork: () => { made++; return lobby; } },
  });
  assert.equal(await w.lb.ensureNet(), false, "precondition: the first wire() throws");
  assert.equal(await w.lb.ensureNet(), true, "the retry starts the lobby");
  assert.equal(wires, 2);
  assert.equal(made, 1, "the retry ran NetPlay.create / NetLobby.create a second time");
});

test("a rejected loader leaves no unhandled rejection from any load memo (row 39)", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(String(e && e.message));
  process.on("unhandledRejection", onUnhandled);
  try {
    const cases = [
      ["ensureRaceSession", SESSION, { Reliability: { _stub: true } }],
      ["ensureNet", NET, {}],
      ["ensureAudio", AUDIO, { GameAudio: { _stub: true, init() {} } }],
      ["loadAgentSurface", AGENT, {}],
    ];
    for (const [name, files, globals] of cases) {
      const w = world({
        load: (f) => (f[0] === files[0] ? Promise.reject(new Error(name + " rejected")) : Promise.resolve(true)),
        globals: { NetPlay: {}, NetLobby: {}, ...globals },
        deps: { createNetwork: () => ({ wire() {} }), bindAgent() {} },
      });
      w.lb[name]();   // nobody awaits the memo
      await turns(30);
      assert.equal(unhandled.filter((m) => m.startsWith(name)).length, 0, name + ": an unhandled rejection escaped");
      // and the memo was dropped, so the next ask retries
      let calls = 0;
      const again = world({ load: () => { calls++; return Promise.reject(new Error("x")); }, globals: { NetPlay: {}, NetLobby: {}, ...globals } });
      await again.lb[name]();
      await again.lb[name]();
      assert.ok(calls >= 2, name + ": a rejected memo latched (no retry)");
    }
  } finally {
    await turns(10);
    process.off("unhandledRejection", onUnhandled);
  }
});

// #7151 / #6482 row 7: each bundle's ready(src) answer. The fold into BUNDLES must
// keep these cells. A missing ready callback is the answer for agent and perf.
test("each bundle's ready(src) answer stays on the table", async () => {
  const grab = (match) => {
    let opts = null;
    const load = (files, _e, o) => {
      if (!opts && files && files[0] === match) opts = o;
      return Promise.resolve(false);
    };
    return { load, opts: () => opts };
  };
  const bit = (v) => !!v;
  const rows = [];

  {
    const g = grab(SESSION[0]);
    const w = world({ load: g.load });
    await w.lb.ensureRaceSession();
    const ready = g.opts().ready;
    rows.push(["race", "absent", ready(SESSION[0])]);
    w.ctx.Reliability = { _stub: true };
    rows.push(["race", "stub", ready(SESSION[0])]);
    w.ctx.Reliability = {};
    rows.push(["race", "real", ready(SESSION[0])]);
    rows.push(["race", "unlisted", ready("unlisted-src")]);
  }
  {
    const src = "js/track/scenery/build-props.js";
    const g = grab(src);
    const w = world({ load: g.load, roster: { LAZY_TRACK_BUILD: [src] } });
    delete w.ctx.TrackBuildProps;
    await w.lb.ensureTrackBuild();
    const ready = g.opts().ready;
    rows.push(["track", "absent", ready(src)]);
    w.ctx.TrackBuildProps = {};
    rows.push(["track", "real", bit(ready(src))]);
    rows.push(["track", "unlisted", ready("unlisted-src")]);
  }
  {
    const g = grab(NET[0]);
    const w = world({ load: g.load });
    await w.lb.ensureNet();
    const ready = g.opts().ready;
    rows.push(["net", "absent", ready(NET[0])]);
    w.ctx.NetPlay = {};
    rows.push(["net", "real", ready(NET[0])]);
    rows.push(["net", "unlisted", ready("unlisted-src")]);
  }
  {
    const g = grab(AUDIO[0]);
    const w = world({ load: g.load, globals: { GameAudio: { _stub: true, init() {} } } });
    await w.lb.ensureAudio();
    const ready = g.opts().ready;
    rows.push(["audio", "absent", ready(AUDIO[0])]);
    w.ctx.GameAudioSignal = {};
    rows.push(["audio", "real", bit(ready(AUDIO[0]))]);
    rows.push(["audio", "engine-stub", bit(ready("js/audio/engine.js"))]);
    rows.push(["audio", "unlisted", ready("audio-unlisted-src")]);
  }
  {
    const g = grab(AGENT[0]);
    const w = world({ load: g.load, deps: { bindAgent() {} } });
    await w.lb.loadAgentSurface();
    rows.push(["agent", "ready-callback", g.opts().ready === undefined]);
  }
  {
    const src = "js/perf/bench-run.js";
    const g = grab(src);
    const w = world({ load: g.load, roster: { LAZY_PERF: [src] } });
    await w.lb.ensurePerfRig();
    rows.push(["perf", "ready-callback", g.opts().ready === undefined]);
  }

  assert.deepEqual(rows, [
    ["race", "absent", false],
    ["race", "stub", false],
    ["race", "real", true],
    ["race", "unlisted", true],
    ["track", "absent", false],
    ["track", "real", true],
    ["track", "unlisted", true],
    ["net", "absent", false],
    ["net", "real", true],
    ["net", "unlisted", true],
    ["audio", "absent", false],
    ["audio", "real", true],
    ["audio", "engine-stub", false],
    ["audio", "unlisted", true],
    ["agent", "ready-callback", true],
    ["perf", "ready-callback", true],
  ]);
});

test("a rejected track-build load resolves false and the next ensureTrackBuild() retries (#11118)", async () => {
  let calls = 0;
  const warns = [];
  const TB = ["js/track/scenery/graph.js"];   // TrackGraph is never defined here: the bundle is not resident
  const w = world({
    load: () => { calls++; return Promise.reject(new Error("network")); },
    roster: { LAZY_TRACK_BUILD: TB },
    globals: { Log: { warn: (_c, m) => warns.push(m), info() {}, error() {}, debug() {} } },
  });
  assert.equal(await w.lb.ensureTrackBuild(), false, "a rejected load resolves false, not a throw");
  assert.equal(await w.lb.ensureTrackBuild(), false);
  assert.equal(calls, 2, "the rejected promise stayed memoised: no retry");
  assert.ok(warns.some((m) => /track-build bundle failed: network/.test(m)), "the failure is logged");
});

// #11626 R2: loadBackendScripts RESOLVES false on a failed file (it never rejects), so a
// .catch-only reset latched the failure: the next bootDevPanels() handed back `false`.
test("a failed dev-panels load is forgotten: the next bootDevPanels() re-injects (#11626 R2)", async () => {
  const DEV = ["js/perf/gfx-debug-overlay.js"];
  let devLoads = 0;
  const w = world({
    load: (files) => { if (files[0] === DEV[0]) devLoads++; return Promise.resolve(devLoads > 1); },
    roster: { LAZY_DEV: DEV },
    globals: { DevFlags: { get: (k) => k === "gfxdebug" } },
  });
  assert.equal(devLoads, 1, "precondition: create() boots the flagged panels");
  assert.ok(!(await w.lb.bootDevPanels()), "the first load failed");
  assert.equal(await w.lb.bootDevPanels(), true, "the retry loaded");
  assert.equal(devLoads, 2, "the failed load latched: no re-inject");
  assert.equal(await w.lb.bootDevPanels(), true);
  assert.equal(devLoads, 2, "a loaded panel set is memoised");
});

// #11626 R3: a saves-data miss left __apex.settingsFile / garageFile missing, yet the agent memo latched success.
test("a failed saves-data load drops the agent memo: the next loadAgentSurface re-asks it (#11626 R3)", async () => {
  const SAVES = ["js/ui/settings-export-body.js"];
  let savesLoads = 0, agentLoads = 0;
  const w = world({
    load: (files) => {
      if (files[0] === SAVES[0]) { savesLoads++; if (savesLoads > 1) w.ctx.SettingsExport = { loaded: () => true }; return Promise.resolve(savesLoads > 1); }
      if (files[0] === AGENT[0]) agentLoads++;
      return Promise.resolve(true);
    },
    roster: { LAZY_SAVES_DATA: SAVES, LAZY_SAVES_DATA_EDGES: [] },
    globals: { NetPlay: {}, NetLobby: {}, RealRace: {} },
    deps: { createNetwork: () => ({ wire() {} }), bindAgent() { w.ctx.__apex = {}; } },
  });
  await w.lb.loadAgentSurface();
  assert.equal(savesLoads, 1, "precondition: the agent surface asks for saves-data");
  await w.lb.loadAgentSurface();
  assert.equal(savesLoads, 2, "the saves-data miss latched the agent surface as loaded");
  await w.lb.loadAgentSurface();
  assert.equal(savesLoads, 2, "a full load is memoised");
  assert.ok(agentLoads >= 1);
});

// #12606: net, real-race and saves-data are independent doors; __apex boot waited for their sum, one after another.
test("loadAgentSurface asks net, real-race and saves-data together, before any of them resolves (#12606)", async () => {
  const SAVES = ["js/ui/settings-export-body.js"];
  const pending = [];
  const w = world({
    load: (files) => {
      if (files[0] === AGENT[0]) return Promise.resolve(true);
      return new Promise((resolve) => pending.push({ file: files[0], resolve }));
    },
    roster: { LAZY_SAVES_DATA: SAVES, LAZY_SAVES_DATA_EDGES: [], LAZY_REAL_RACE: ["js/race/real-race.js"] },
    globals: { NetPlay: {}, NetLobby: {}, RealRace: {} },
    deps: { createNetwork: () => ({ wire() {} }), bindAgent() { w.ctx.__apex = {}; } },
  });
  const done = w.lb.loadAgentSurface();
  await turns();
  assert.deepEqual(pending.map((p) => p.file).sort(), [NET[0], "js/race/real-race.js", SAVES[0]].sort(),
    "the three doors must all be asked before the first one answers");
  w.ctx.SettingsExport = { loaded: () => true };
  for (const p of pending) p.resolve(true);
  await done;
});

// #11626 R4: with the REAL ScriptLoader, a presets fetch that never answers hits its deadline; the tag is removed but
// can still evaluate. The next ensureLightPresets() must wait for it, not append a second <script> (redeclared const).
test("a presets fetch stranded at the deadline is not re-injected by the next ensureLightPresets() (#11626 R4)", async () => {
  const loaderSrc = readFileSync(new URL("../../js/core/script-loader.js", import.meta.url), "utf8");
  const scripts = [];
  const lctx = vm.createContext({
    ApexRoster: { DEFERRED_EDGES: [] }, Log: { warn() {} },
    UpdateCheck: { prepareLazyLoad: async () => true, blocksLazyLoad: () => false },
    window: { __APEX_BUILD: "t", setTimeout, clearTimeout },
    document: {
      createElement: () => ({ dataset: {}, removed: false, remove() { this.removed = true; } }),
      head: { appendChild(el) { scripts.push(el); } },   // never fires load or error: the fetch hangs
    },
  });
  vm.runInContext(loaderSrc + "\nthis.ScriptLoader = ScriptLoader;", lctx, { filename: absSrc("js/core/script-loader.js") });
  const loader = lctx.ScriptLoader.create();
  const w = world({
    load: (files, edges, o) => loader.load(files, edges, { ...o, deadlineMs: 40, slowMs: 1000 }),
    roster: { LAZY_RACE: ["js/lighting/presets.js"] },
  });
  assert.equal(await w.lb.ensureLightPresets(), false, "the first fetch hits its deadline");
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].removed, true, "precondition: the timed-out tag was removed (it may still evaluate)");
  assert.equal(await w.lb.ensureLightPresets(), false, "the re-ask is bounded: it settles");
  assert.equal(scripts.length, 1, "a second <script> was appended behind the stranded copy");
  w.ctx.LightPresets = {};
  scripts[0].onload();   // the hung fetch finally lands and evaluates
  assert.equal(await w.lb.ensureLightPresets(), true);
  assert.equal(scripts.length, 1, "one tag in total");
});

test("ensureLightPresets: applyLightTuneIfReady throw logs and still resolves true when presets landed (#13510 m1)", async () => {
  const warns = [];
  const w = world({
    load: () => { w.ctx.LightPresets = {}; return Promise.resolve(true); },
    roster: { LAZY_RACE: ["js/lighting/presets.js"] },
    globals: { Log: { warn: (_c, m) => warns.push(m), info() {}, error() {}, debug() {} } },
    deps: { applyLightTuneIfReady() { throw new Error("tune broke"); } },
  });
  assert.equal(await w.lb.ensureLightPresets(), true, "presets are resident even when apply throws");
  assert.ok(warns.some((m) => /applyLightTuneIfReady threw: tune broke/.test(m)));
});

test("BridgeLink door: open() throw sets could-not-load text and logs (#13510 m2)", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    let doorClick = null;
    let small = { textContent: "" };
    const hub = { appendChild() {} };
    const warns = [];
    const BRIDGE = ["js/agent/bridge-link.js"];
    const w = world({
      load: () => Promise.resolve(true),
      roster: { LAZY_AGENT: BRIDGE },
      globals: {
        BridgeLink: { open() { throw new Error("bridge paint failed"); } },
        Log: { warn: (_c, m) => warns.push(m), info() {}, error() {}, debug() {} },
        document: {
          getElementById(id) {
            if (id === "pm-settings-index") return hub;
            if (id === "pm-claude-link") return null;
            return null;
          },
          createElement() {
            return {
              id: "", type: "button", textContent: "",
              appendChild(child) { small = child; },
              addEventListener(type, fn) { if (type === "click") doorClick = fn; },
            };
          },
          head: { appendChild() {} },
        },
      },
      deps: { loadAgentSurface: async () => {} },
    });
    assert.ok(doorClick, "mountBridgeLinkDoor installed the click handler");
    doorClick();
    await turns(20);
    assert.match(small.textContent, /Could not load/);
    assert.ok(warns.some((m) => /BridgeLink\.open threw: bridge paint failed/.test(m)));
    assert.equal(unhandled.length, 0);
  } finally {
    await turns(5);
    process.off("unhandledRejection", onUnhandled);
  }
});
