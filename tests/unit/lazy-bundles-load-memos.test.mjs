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

function world({ load, globals = {}, deps = {} }) {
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
      SCENERY_DIR: "js/circuits/scenery",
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
