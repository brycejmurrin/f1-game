/* menu-sentinel-resize.test.mjs — loadTrack must not arm the crash sentinel on
 * a menu/flyby build, and a window-resize burst must call gfx.resize once per
 * frame. menuKey is circuit/time/weather/grid, never a pane rect (resize cannot
 * rebuild the track through scheduleFlybyTrack's identity). A resize clears the
 * canvas, so a frame that is not otherwise redrawn owes one repaint (#15544).
 *
 * Run: node --test tests/unit/menu-sentinel-resize.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { gameSource, symbolSource } from "../helpers/game-source.mjs";

const SRC = gameSource();   // game.js + the modules carved from it (tests/helpers/game-source.mjs)

function fnBody(src, name) {
  const m = src.match(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\([^)]*\\)\\s*\\{`));
  assert.ok(m, `${name}() moved`);
  let depth = 1;
  const start = m.index + m[0].length;
  let i = start;
  for (; i < src.length && depth; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") depth--;
  }
  return src.slice(start, i - 1);
}

// LAZY_CIRCUIT: loadTrack refuses a meta-only stub (no path). Sandbox defs
// need a minimal path payload so the sentinel arm/disarm path is reached.
const PATH_STUB = { pts: [[0, 0, 0]] };

function loadTrackAt(state) {
  const arms = [];
  const _menuGate = { track: { old: true }, ready: "stale", warm: 2 };
  const Tracks = { LIST: [{ id: "monza", path: PATH_STUB }], circuitPayloadResident: () => true };
  const PerfGov = { sentinelArm(on) { arms.push(!!on); } };
  function raceArmedSentinel() { return state === "race" || state === "count"; }
  let built = 0;
  const _loadTrackBody = () => { built++; };
  const load = eval("(function(idx){" + fnBody(SRC, "loadTrack") + "})");
  load(0);
  return { arms, built, _menuGate };
}

test("menu and flyby loadTrack do not arm the race-start sentinel", () => {
  for (const state of ["menu", "results", "qualifying"]) {
    const { arms, built, _menuGate } = loadTrackAt(state);
    assert.equal(built, 1, `${state} still builds`);
    assert.deepEqual(arms, [false], `${state} only disarms if a leftover flag existed`);
    assert.equal(_menuGate.track, null);
    assert.equal(_menuGate.ready, "");
    assert.equal(_menuGate.warm, 0);
  }
});

test("a rebuild already in race or count still arms across loadTrack", () => {
  for (const state of ["race", "count"]) {
    const { arms, built } = loadTrackAt(state);
    assert.equal(built, 1);
    assert.equal(arms[0], true, `${state} arms before the build`);
    assert.ok(!arms.includes(false), `${state} must not disarm the live race flag`);
  }
});

test("loadTrackStepped matches loadTrack: menu skip, race/count arm", async () => {
  async function stepped(state) {
    const arms = [];
    let track = null;
    let builtTrackId = "spa", builtTrackNight = false, builtGridSlots = 22;
    const Tracks = { LIST: [{ id: "monza", path: PATH_STUB }], buildPaced: async () => ({ id: "monza", meshes: {} }) };
    const PerfGov = { sentinelArm(on) { arms.push(!!on); } };
    function raceArmedSentinel() { return state === "race" || state === "count"; }
    function sessionDarkFor() { return false; }
    function fieldSize() { return 22; }
    function trackBuildOpts() { return {}; }
    const builtWorldFits = (def) => builtTrackId === def.id && builtTrackNight === sessionDarkFor(def) && builtGridSlots === fieldSize();
    function dropTrackWorld() {}
    function freeTrackMeshes() {}
    const sceneryResident = () => false;
    // loadTrackStepped awaits ensureCircuit + ensureTrackBuild (LAZY_CIRCUIT /
    // LAZY_TRACK_BUILD gates) before build.
    const ensureCircuit = async () => {};
    const ensureTrackBuild = async () => true;
    let adopted = 0;
    const _loadTrackBody = () => { adopted++; };
    const load = eval("(" + symbolSource("async function loadTrackStepped(") + ")");
    const ok = await load(0, () => true);
    return { arms, ok, adopted };
  }
  const menu = await stepped("menu");
  assert.equal(menu.ok, true);
  assert.equal(menu.adopted, 1);
  assert.deepEqual(menu.arms, [false]);
  const race = await stepped("count");
  assert.equal(race.ok, true);
  assert.equal(race.arms[0], true);
  assert.ok(!race.arms.includes(false));
});

test("startRaceBody still arms the sentinel after the world exists", () => {
  const body = symbolSource("async function startRaceBody()");
  assert.match(body, /PerfGov\.sentinelArm\(true\)/, "race-start arming stays in startRaceBody");
  assert.doesNotMatch(body, /if\s*\(\s*raceArmedSentinel\s*\(\s*\)\s*\)\s*PerfGov\.sentinelArm\(true\)/,
    "startRaceBody must not inherit the menu/flyby gate");
});

test("a resize burst schedules one gfx.resize per animation frame", () => {
  const frames = [];
  let resizes = 0, rafId = 0;
  const gfx = { resize() { resizes++; } };
  const requestAnimationFrame = (fn) => { frames.push(fn); return ++rafId; };
  const setTimeout = () => { throw new Error("resize coalesce must use rAF when it exists"); };
  function scheduleGfxResize() {}
  const schedule = eval("(function(){" + fnBody(SRC, "scheduleGfxResize") + "})");
  schedule(); schedule(); schedule();
  assert.equal(frames.length, 1, "one rAF for the burst");
  assert.equal(resizes, 0, "the listener itself must not resize");
  frames[0]();
  assert.equal(resizes, 1);
  schedule();
  assert.equal(frames.length, 2, "the next frame may schedule again");
  frames[1]();
  assert.equal(resizes, 2);
});

test("menuKey has no pane rect, so a resize cannot rebuild through the flyby gate", () => {
  const keySrc = symbolSource("const menuKey = ");
  assert.match(keySrc, /idx,\s*raceTimeOfDay,\s*raceWeather,\s*fieldSize\(\)/);
  assert.doesNotMatch(keySrc, /innerWidth|innerHeight|pane|rect|getBoundingClientRect|viewKey/);
  const fly = symbolSource("function scheduleFlybyTrack(settle)");
  assert.match(fly, /key: menuKey\(want\)/);
  assert.match(fly, /_menuGate\.ready === prep\.key/);
  assert.match(SRC, /addEventListener\("resize",\s*scheduleGfxResize\)/);
  const boot = SRC.slice(SRC.indexOf("function scheduleGfxResize()"), SRC.indexOf("window.addEventListener(\"resize\""));
  assert.match(boot, /scheduleGfxResize/, "boot binds the coalesced listener, not a raw gfx.resize");
});

// #15544: gfx.resize() clears the canvas. The plain pause card and the settled results sheet redraw nothing, so the
// race behind them stayed black. Counts gfx.present in the real frame loop.
async function resizeRig() {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ track: "monza", carMeshes: false });
  const gfx = g.G.gfx, present = gfx.present;
  let draws = 0, now = 100000;
  gfx.present = (...a) => { draws++; return present && present(...a); };
  g.G.daily.stop();
  g.apex.go();
  const pump = (n, ms = 1000 / 60) => { const from = draws; for (let i = 0; i < n; i++) { now += ms; g.pumpFrame(now); } return draws - from; };
  const resize = () => g.ctx.window.dispatchEvent({ type: "resize" });
  assert.equal(pump(5), 5, "a live race draws every frame");
  /** Moves the player, resizes twice, and says whether the camera eye crept between the two repaints. */
  const cameraMoves = () => {
    const eyes = [], begin = gfx.begin;
    gfx.begin = (f, ...a) => { eyes.push(String([...f.eye])); return begin(f, ...a); };
    g.G.player.px += 40;
    for (let i = 0; i < 2; i++) { resize(); pump(3); }
    gfx.begin = begin;
    assert.equal(eyes.length, 2, "one repaint per resize");
    return eyes[0] !== eyes[1];
  };
  return { g, gfx, pump, resize, cameraMoves };
}

test("a resize behind the pause card draws the race once, and only once", async () => {
  const { g, gfx, pump, resize, cameraMoves } = await resizeRig();
  try {
    g.G.cmd.pause(true, "test");
    assert.equal(pump(5), 0, "a plain pause card redraws nothing");
    resize();
    assert.equal(pump(2), 1, "one draw after the resize");
    assert.equal(pump(10), 0, "no more draws on later paused frames");
    resize(); resize();
    assert.equal(pump(12), 1, "a burst owes one draw");
    // A present that only starts a program warm paints nothing: the repaint stays owed.
    const warming = gfx.warming, present = gfx.present;
    let warm = false;
    gfx.warming = () => warm;
    gfx.present = (...a) => { warm = true; return present(...a); };
    resize();
    assert.equal(pump(4), 1, "the present that starts the warm");
    gfx.warming = warming; gfx.present = present;
    assert.equal(pump(6), 1, "drawn once the warm ends");
    assert.equal(cameraMoves(), false, "a repaint is not a step: the camera holds");
  } finally { g.close(); }
});

test("a resize with SETTINGS over the pause, or on a skipped frame, draws at once", async () => {
  const { g, pump, resize } = await resizeRig();
  try {
    g.apex.renderRate("half");
    for (let i = 0; i < 4 && pump(1); i++);   // stop on a skipped frame: the next one draws, the one after is a skip
    resize();   // its rAF runs after the drawn frame's tick, so the canvas is cleared just before the skip
    assert.equal(pump(2), 2, "half rate: the cleared canvas is drawn at once");
    pump(2);
    assert.equal(pump(8), 4, "then half rate again");
    g.apex.renderRate("auto");
    g.G.cmd.pause(true, "test");
    g.G.els.pmsettings.hidden = false;
    pump(2);   // SETTINGS draws its first frames, then holds for 20 Hz
    assert.equal(pump(2), 0, "a held stretch: these two frames are skipped");
    pump(1);
    resize();
    // The resize runs in the first pump's rAF queue, before or after that frame's tick.
    assert.ok(pump(2) >= 1, "the owed frame does not wait for the 20 Hz tick");
  } finally { g.close(); }
});

test("a resize behind the settled results sheet draws the world once", async () => {
  const { g, gfx, pump, resize, cameraMoves } = await resizeRig();
  try {
    gfx.isMobile = true;   // the results orbit is off on phones (ResultsCam.enabled)
    g.apex.finishRace();
    pump(20);
    assert.equal(g.G.state, "results");
    assert.equal(pump(10), 0, "the settled sheet redraws nothing");
    resize();
    assert.equal(pump(2), 1, "one draw after the resize");
    assert.equal(pump(10), 0, "then frozen again");
    assert.equal(cameraMoves(), false, "the camera damping does not creep toward the car with each resize");
  } finally { g.close(); }
});
