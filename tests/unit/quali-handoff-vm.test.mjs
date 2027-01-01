/* quali-handoff-vm.test.mjs — the friend-race qualifying handoff, behaviourally.
 *
 * The defect: openQualiForNet() armed `qualiNetDone` and then called the ASYNC
 * openQuali(), which suspends on its first await and resets that same field one
 * microtask later. The callback was therefore always null by the time anyone
 * could press TO THE GRID, so `q-go` fell through to the solo closeQualiToGrid()
 * and js/net/lobby.js's finishStart — the ONLY caller of netPlay.start() — never
 * ran. A friend race staged with "grid by qualifying" produced two disconnected
 * solo races after both players had queued, connected and qualified together.
 *
 * Why this file and not tests/specs/multiplayer-room.spec.js: that spec needs a
 * real WebRTC transport (STUN/TURN), which a sandboxed container has no route
 * for — it fails there on `handshake invite fail no_transport` whatever the
 * code does, and its connection cases never reach this handoff anyway. The
 * ordering is pure JS, so the VM harness can prove it exactly.
 *
 * Verified to CATCH the defect: run against 48cc011 (pre-fix) this asserts 0
 * invocations and fails; against the fix it sees 1.
 *
 * Run: node --test tests/unit/quali-handoff-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fnSource } from "../helpers/fn-source.mjs";
import { GAME_PATH } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const ENTRY_REL = "js/game" + ".js";
const { createGame, settle } = require("../../tools/lib/game-vm.cjs");

const flush = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

let g;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

for (const outcome of ["beaten", "no-show"]) test(`a provisional pole waits for the friend grid: ${outcome}`, async () => {
  const game = await createGame({ track: "monza", carMeshes: false, search: "?seed=42" });
  try {
    const { G, made, sandbox, ctx } = game;
    const q = made.QualiNet, el = id => sandbox.document.getElementById(id);
    G.raceGrid = "quali";
    G.netPlay.rivalDriverIds = () => ["haas:1"];
    let started = false;
    await q.openQualiForNet(() => { started = true; });
    el("q-drive").onclick();
    assert.ok(await game.settle(() => G.state === "count" || G.state === "race", 8000));
    // Our lap outlasts the gate's timeout, and the rival is still on a flying lap (#15603).
    const finish = sandbox.performance.now() + 85000;
    sandbox.performance = { now: () => finish };
    if (outcome === "beaten") q.onPeerQualiLive({ driverId: "haas:1", t: 79, frac: 0.95 });
    G.player.lastLap = G.player.best = 85;
    G.endRace();
    assert.ok(await game.settle(() => !el("quali").hidden, 4000));
    assert.equal(el("q-go").disabled, true, "the wait starts at our own result");
    assert.equal(q.canLeave(), false, "MENU still asks to confirm");
    if (outcome === "beaten") assert.match(el("q-go").textContent, /1:19\.0+…$/, "their lap in progress is kept");
    assert.equal(el("q-go").dataset.startPosition, "1");
    const badges = vm.runInContext("Badges", ctx);
    const pole = () => badges.summary().rows.find(r => r.id === "pole").got;
    assert.equal(pole(), false, "the player's provisional lead is not a pole");
    if (outcome === "beaten") {
      q.onPeerQuali({ driverId: "haas:1", t: 84 });
      assert.equal(el("q-go").dataset.startPosition, "2");
    } else {
      const later = sandbox.performance.now() + q.WAIT_MS + 1;
      sandbox.performance = { now: () => later };
      q.refreshQualiGate();
      assert.equal(q.timedOut(), true);
      assert.equal(pole(), false, "a rival may still post after timeout");
    }
    el("q-go").onclick();
    assert.equal(started, true);
    assert.equal(pole(), outcome === "no-show", "the accepted grid decides pole");
  } finally { game.close(); }
});

test("SIMULATE after a long look at the friend sheet still gives the rival the full wait", async () => {
  const game = await createGame({ track: "monza", carMeshes: false, search: "?seed=42" });
  try {
    const { G, made, sandbox } = game;
    const q = made.QualiNet, el = id => sandbox.document.getElementById(id);
    G.raceGrid = "quali";
    G.netPlay.rivalDriverIds = () => ["haas:1"];
    await q.openQualiForNet(() => {});
    const later = sandbox.performance.now() + q.WAIT_MS + 1;
    sandbox.performance = { now: () => later };
    q.refreshQualiGate();
    assert.equal(q.timedOut(), true, "anti-vacuity: the open sheet alone ran the clock out");
    el("q-sim").onclick();
    assert.equal(el("q-go").disabled, true, "the wait starts at our own result");
    assert.equal(q.canLeave(), false, "MENU still asks to confirm");
    q.onPeerQuali({ driverId: "haas:1", t: 84 });
    assert.equal(el("q-go").disabled, false, "their lap opens the grid");
  } finally { game.close(); }
});

test("the friend-race gate survives openQuali's await, and TO THE GRID runs the lobby's callback", async () => {
  const doc = g.sandbox.document;
  let called = 0;
  g.made.QualiNet.openQualiForNet(() => { called++; });

  // This is the window the defect lived in: openQuali is suspended on
  // `await ensureScenery`, and its continuation is what used to wipe the gate.
  // settle() RESOLVES false on timeout, it never rejects — so assert on it
  // rather than swallowing. A sheet that never opened would otherwise let the
  // real assertion below fail for the wrong reason.
  const opened = await settle(() => { const el = doc.getElementById("quali"); return el && el.hidden === false; }, 4000);
  assert.ok(opened, "the qualifying sheet never opened — openQuali did not complete");
  await flush();

  const go = doc.getElementById("q-go");
  assert.ok(go, "#q-go must exist once the sheet is open");
  assert.equal(go.disabled, false, "no rivals outstanding, so the gate is open");
  assert.equal(typeof go.onclick, "function", "#q-go must be wired");

  go.onclick();
  await flush(10);

  assert.equal(called, 1,
    "TO THE GRID must run the lobby's finishStart — netPlay.start() has no other caller");
});

// #14320: gridUp() falls back to the pace order whenever it is handed no order, so a solo race that
// ignored qualifying would still start with a plausible grid. The model is captured as the game creates
// it, and its order() is read before the start.
test("a solo race grids in the qualifying order", async () => {
  let model = null;
  const game = await createGame({ track: "monza", carMeshes: false, search: "?seed=42", onEval: (rel, ctx) => {
    if (rel !== "js/race/quali-model.js") return;
    const mod = ctx.Quali;
    ctx.Quali = Object.freeze({ ...mod, create(...args) { return (model = mod.create(...args)); } });
  } });
  try {
    const { G, made, sandbox } = game, el = (id) => sandbox.document.getElementById(id);
    const grid = () => Array.from(G.cars).sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId);
    const slot = (ids) => ids.indexOf(G.player.driverId) + 1;
    game.apex.headless(true);   // the sheet's buttons start the race with no pre-race intro (no frames here)
    G.raceGrid = "tier";
    await G.startRace();
    assert.equal(G.state, "count");
    const paceGrid = grid();

    G.raceGrid = "quali";
    G.quitToMenu();
    made.QualiNet.openQualiForNet();   // no lobby callback = the solo sheet
    assert.ok(await game.settle(() => !el("quali").hidden, 4000), "the qualifying sheet never opened");
    el("q-drive").onclick();
    assert.ok(await game.settle(() => G.session === "quali" && (G.state === "count" || G.state === "race"), 8000), "the qualifying session never started");
    G.player.lastLap = G.player.best = 60;   // faster than any modelled lap: pole
    G.endRace();
    assert.ok(await game.settle(() => !el("quali").hidden, 4000), "the qualifying result never opened");
    const order = Array.from(model.order(G.cars), (c) => c.driverId);
    assert.equal(order.length, G.cars.length);
    assert.equal(slot(order), 1, "the driven lap took pole");
    assert.notEqual(slot(paceGrid), 1, "anti-vacuity: the default grid does not start the player on pole");
    assert.notDeepEqual(order, paceGrid, "anti-vacuity: qualifying differs from the default grid");

    const qualiCars = G.cars;
    el("q-go").onclick();
    assert.ok(await game.settle(() => G.cars !== qualiCars && G.session === "race" && G.state === "count", 8000), "the race never reached its grid");
    assert.deepEqual(grid(), order);
  } finally { game.close(); }
});

// #14496 B: a held grid is the host's order when it fits this field; a custom team rides only in its owner's
// field, so one that does not fit leaves the guest its own sheet.
test("a held host grid that does not fit the field falls back to the guest's own sheet", async () => {
  const game = await createGame({ track: "monza", carMeshes: false, search: "?seed=42" });
  try {
    const { G, made, sandbox } = game, el = (id) => sandbox.document.getElementById(id);
    const grid = () => Array.from(G.cars).sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId);
    game.apex.headless(true);
    G.raceGrid = "quali";
    await made.QualiNet.openQualiForNet(() => {});
    assert.ok(await game.settle(() => !el("quali").hidden, 4000), "the qualifying sheet never opened");
    el("q-sim").onclick();
    el("q-go").onclick();
    const ids = Array.from(G.cars, (c) => c.driverId), host = ids.slice().reverse();
    vm.runInContext("GameModes", game.ctx).enter(G, "race");   // as the lobby's finishStart does
    await G.startRace({ friend: true, grid: host, held: true });
    assert.equal(G.state, "count");
    assert.deepEqual(grid(), host, "a grid that fits is used");
    await G.startRace({ friend: true, grid: ["custom:0", ...host], held: true });
    assert.equal(G.state, "count", "the race still starts");
    assert.equal(G.cars.length, ids.length);
    assert.notDeepEqual(grid(), host, "…on this guest's own classification");
    await assert.rejects(G.startRace({ friend: true, grid: ["custom:0", ...host] }), /does not match the field/, "an explicit hand-off still refuses");
  } finally { game.close(); }
});

// openQuali is async and none of its four callers await it, so a throw inside
// it was an unhandled rejection: the global error overlay, over a settings
// screen that race-settings had already hidden — no menu under it. It now
// catches its own failure and lands on the menu, like startRace does.
test("a failed openQuali lands on the menu instead of rejecting into the void", async () => {
  const doc = g.sandbox.document;
  const sheet = doc.getElementById("quali");
  const rejBefore = g.record.rejections.length;
  const remove = sheet.classList.remove;
  let thrown = 0;
  // openQuali's first DOM touch after the build; quitToMenu makes the same call,
  // so throw only once — the recovery path must run clean.
  sheet.classList.remove = function (...a) {
    if (!thrown++) throw new Error("injected openQuali failure");
    return remove.apply(this, a);
  };
  try {
    const p = g.made.QualiNet.openQualiForNet(() => {});
    await flush();
    await p;
  } finally { sheet.classList.remove = remove; }
  assert.equal(thrown >= 1, true, "the injected failure never fired — the test no longer reaches openQuali's body");
  await flush();
  assert.deepEqual(g.record.rejections.slice(rejBefore), [], "openQuali's failure escaped as an unhandled rejection");
  assert.equal(sheet.hidden, true, "the qualifying sheet was left up over the menu");
});

test("friend quali: after SIMULATE BACK becomes MENU, and a second press quits cleanly (a silent rival cannot trap the player)", async () => {
  const doc = g.sandbox.document;
  let called = 0;
  g.made.QualiNet.openQualiForNet(() => { called++; });
  assert.ok(await settle(() => { const el = doc.getElementById("quali"); return el && el.hidden === false; }, 4000));
  await flush();
  const q = doc.getElementById("quali"), back = doc.getElementById("q-back");
  assert.equal(q.getAttribute("data-net") !== null, true, "a friend sheet is marked so CSS keeps BACK on the foot");
  doc.getElementById("q-sim").onclick();
  assert.ok(q.classList.contains("q-done"));
  assert.equal(back.textContent, "MENU");
  back.onclick();
  assert.notEqual(back.textContent, "MENU", "the first press only arms the exit");
  back.onclick();
  await flush(10);
  assert.equal(called, 0, "leaving never starts the race");
  assert.equal(g.sandbox.__apex.info().state, "menu", "back at the menu");
});

test("solo quali: after SIMULATE the sheet has a MENU exit (one press) and Escape's door works", async () => {
  const doc = g.sandbox.document;
  g.made.QualiNet.openQualiForNet();   // no lobby callback = the solo sheet
  assert.ok(await settle(() => { const el = doc.getElementById("quali"); return el && el.hidden === false; }, 4000));
  await flush();
  const q = doc.getElementById("quali"), back = doc.getElementById("q-back");
  assert.equal(q.getAttribute("data-net"), null, "a solo sheet is not a friend sheet");
  const title = doc.getElementById("q-title"), go = doc.getElementById("q-go");
  assert.equal(title.textContent, "ESTIMATED QUALIFYING ORDER");
  g.G.raceGrid = "rev10";
  doc.getElementById("q-sim").onclick();
  assert.ok(q.classList.contains("q-done"));
  assert.match(title.textContent, /SIMULATED · P\d+$/);
  assert.equal(back.textContent, "MENU", "the door out is named");
  const qualifyingPosition = +title.textContent.match(/P(\d+)$/)[1];
  const startingPosition = qualifyingPosition <= 10 ? 11 - qualifyingPosition : qualifyingPosition;
  assert.equal(go.textContent, "TO THE GRID · START P" + startingPosition);
  back.onclick();   // Escape presses this same button (data-esc-close)
  await flush(10);
  assert.equal(g.sandbox.__apex.info().state, "menu");
  assert.equal(q.classList.contains("q-done"), false, "the sheet is closed and reset");
});

// #8216: qualifying must not commit the scene when quali-sheet.js or results-sheet.js
// 404s. The loading card offers Retry / Back. A superseded start's Back does not
// quit over the newer screen. These cases fail on the tree before the gate.
const ROOT_JS = GAME_PATH.slice(0, GAME_PATH.lastIndexOf("/js/"));

function nodeEl() {
  const e = { children: [], listeners: {}, textContent: "", hidden: false, dataset: {}, className: "", parent: null, removed: false };
  e.classList = { remove() {}, add() {}, contains: () => false, toggle: () => false };
  e.appendChild = (c) => { e.children.push(c); c.parent = e; };
  e.remove = () => {
    e.removed = true;
    if (!e.parent) return;
    const i = e.parent.children.indexOf(e);
    if (i >= 0) e.parent.children.splice(i, 1);
  };
  e.toggleAttribute = () => {};
  e.setAttribute = () => {};
  e.addEventListener = (t, f) => { e.listeners[t] = f; };
  return e;
}

function qualiEntrySource() {
  const src = fs.readFileSync(GAME_PATH, "utf8");
  const flag = src.match(/^const qualiPacedBuild = .*$/m)[0];
  return flag + "\n" + fnSource(src, "function openQuali(fresh, netDone)") + "\n" + fnSource(src, "async function openQualiBody(");
}

function bootQuali({ mode, fails, warm, paced }) {
  const log = [], loads = { n: 0 };
  const map = {};
  for (const id of ["loading", "ld-gp", "ld-text", "quali", "q-back"]) map[id] = nodeEl();
  map.loading.hidden = false;
  map.quali.hidden = true;
  const ctx = vm.createContext({
    console, Promise, setTimeout, clearTimeout, queueMicrotask, URLSearchParams,
    performance: { now: () => 0, mark() {} },
    localStorage: { getItem() { return null; } },
    navigator: { userAgent: "Mozilla/5.0 apex-game-vm" },
    location: { search: paced ? "?lab=qualiPacedBuild" : "", hostname: "example.com" },
    Log: { warn() {}, info() {}, error() {}, debug() {} },
    Tracks: { LIST: [{ id: "monza" }], circuitPayloadResident: () => true, hydrate: () => true },
    DataHub: { init() {} },
    ApexRoster: {
      DEFERRED: {}, DEFERRED_EDGES: [], LAZY_AGENT: [], LAZY_EDGES: [], LAZY_RACE: [],
      LAZY_DATA: [], LAZY_DATA_EDGES: [], LAZY_REAL_RACE: [], LAZY_CAREER: [],
      SCENERY_DIR: "js/circuits/scenery",
      LAZY_RESULTS_SHEET: ["js/ui/results-sheet.js", "js/ui/quali-sheet.js"],
      LAZY_RESULTS_SHEET_EDGES: [],
    },
    document: {
      getElementById: (id) => map[id] || null,
      createElement: () => nodeEl(),
      head: { appendChild() {} },
    },
  });
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  ctx.ScriptLoader = {
    retryMs: [],
    create: () => ({ load() {
      const fail = ++loads.n <= fails;
      if (!(fail && mode === "quali")) ctx.QualiSheet = {};
      else delete ctx.QualiSheet;
      if (!(fail && mode === "results")) ctx.GameResultsSheet = { row() { return {}; } };
      else delete ctx.GameResultsSheet;
      return Promise.resolve(!fail);
    } }),
  };
  const read = (rel) => fs.readFileSync(ROOT_JS + "/" + rel, "utf8");
  vm.runInContext(read("js/ui/loading-card.js") + "\n" + read("js/ui/loading-screen.js") + "\nthis.LoadingScreen = LoadingScreen;", ctx, { filename: absSrc("js/ui/loading-screen.js") });
  vm.runInContext(read("js/ui/results-boot.js") + "\nthis.GameResults = GameResults;", ctx, { filename: absSrc("js/ui/results-boot.js") });
  vm.runInContext(read("js/core/lazy-bundles.js") + "\nthis.LazyBundles = LazyBundles;", ctx, { filename: absSrc("js/core/lazy-bundles.js") });
  ctx.lazyBundles = ctx.LazyBundles.create({
    els: { datahub: {} }, loadBackendScripts: () => Promise.resolve(true),
    applyLightTuneIfReady() {}, onAudioReady() {}, getContext: () => null,
  });
  vm.runInContext(read("js/race/session-entry.js") + "\nthis.SessionEntry = SessionEntry;", ctx, { filename: absSrc("js/race/session-entry.js") });
  ctx.sessionEntry = ctx.SessionEntry.create();
  vm.runInContext(qualiEntrySource(), ctx, { filename: absSrc(ENTRY_REL) });
  ctx.entrySettings = () => "monza";
  ctx.trackIdx = 0;
  ctx.state = "menu";
  ctx._menuGate = { generation: 0 };
  ctx.flybyBuildTimer = null;
  ctx.gfxContextLost = () => false;
  let worldReady = false;
  ctx.builtWorldFits = () => worldReady;
  ctx.loadTrackStepped = async () => { log.push("stepped"); worldReady = true; };
  ctx.loadingScreen = { phase: () => "card", building() {}, stop() { log.push("stop"); map.loading.hidden = true; } };
  ctx.ensureScenery = async () => true;
  ctx.qualiNet = { clearPeers() {}, arm() {}, refreshQualiGate() {} };
  ctx.setState = () => { log.push("setState"); };
  ctx.soundOn = false;
  ctx.closeRaceSheets = () => {};
  ctx.els = { hud: { hidden: false }, lights: { hidden: false } };
  ctx.quali = { clear() {}, simulate() {}, begin() {}, order: () => null, rows: () => [{ pos: 1 }] };
  Object.assign(ctx, { cars: [], oneOff: {}, drawEngine: () => "", qualifyingStartPosition: () => 0 });   // #16378
  ctx.loadTrack = () => log.push("loadTrack");
  ctx.makeCars = () => log.push("makeCars");
  ctx.garageBuild = { prepare: () => log.push("fitGrid") };
  ctx.netPlay = { friendRace: () => false };
  ctx.$ = (id) => map[id];
  ctx.qualiSheet = {
    open() { log.push("open"); map.quali.hidden = false; },
    close() { log.push("close"); map.quali.hidden = true; },
  };
  ctx.quitToMenu = () => log.push("quit");
  ctx.announce = (m) => log.push(m);
  ctx.session = "menu";
  if (warm) { ctx.QualiSheet = {}; ctx.GameResultsSheet = { row() { return {}; } }; }
  const cardRows = () => map["ld-text"].children.filter((c) => c.children && c.children.length && !c.removed);
  async function untilRows(n) {
    for (let i = 0; i < 40 && cardRows().length < n; i++) await new Promise((r) => setImmediate(r));
    return cardRows();
  }
  return { ctx, log, loads, map, untilRows, cardRows, open: (fresh) => ctx.openQuali(fresh) };
}

const FAIL_LOG = ["stop", "close", "quit", "QUALIFYING FAILED TO LOAD — RETRY"];
const OPEN_LOG = ["setState", "loadTrack", "makeCars", "fitGrid", "stop", "open"];
const RETRY_BACK = ["Retry", "Back to menu"];
const saw = (log, item) => log.some((row) => row === item);

test("#8216 both partial loads keep Retry and Back across a repeated Retry, and Back does not open the roster", async () => {
  for (const mode of ["quali", "results"]) {
    const h = bootQuali({ mode, fails: 99 });
    const pending = h.open(false);
    const first = (await h.untilRows(1))[0];
    assert.ok(first, mode + " offered no Retry/Back");
    assert.deepEqual(first.children.map((b) => b.textContent), RETRY_BACK);
    assert.equal(h.map.loading.hidden, false);
    assert.equal(h.ctx.els.hud.hidden, false);
    assert.equal(saw(h.log, "setState"), false);
    first.children[0].listeners.click();
    const again = (await h.untilRows(1))[0];
    assert.ok(again, mode + " Retry left no Retry/Back");
    assert.deepEqual(again.children.map((b) => b.textContent), RETRY_BACK);
    assert.equal(h.loads.n, 2);
    assert.equal(saw(h.log, "setState"), false);
    assert.equal(h.map.quali.hidden, true);
    again.children[1].listeners.click();
    assert.equal(await pending, false);
    assert.deepEqual(h.log, FAIL_LOG);
  }
});

test("#8216 Retry opens the roster after either partial load starts succeeding", async () => {
  for (const mode of ["quali", "results"]) {
    const h = bootQuali({ mode, fails: 1 });
    const pending = h.open(false);
    const row = (await h.untilRows(1))[0];
    assert.ok(row, mode + " offered no Retry/Back");
    assert.deepEqual(row.children.map((b) => b.textContent), RETRY_BACK);
    row.children[0].listeners.click();
    await pending;
    assert.equal(h.loads.n, 2);
    assert.deepEqual(h.log, OPEN_LOG);
    assert.equal(h.map.quali.hidden, false);
    assert.equal(saw(h.log, "quit"), false);
  }
});

test("#8216 a superseded qualifying start's Retry does not reload, and its Back does not quit or commit the next screen", async () => {
  const h = bootQuali({ mode: "quali", fails: 99 });
  let settings = "monza";
  h.ctx.entrySettings = () => settings;
  const first = h.open(false);
  const rowA = (await h.untilRows(1))[0];
  assert.ok(rowA, "the first start offered no Retry/Back");
  assert.deepEqual(rowA.children.map((b) => b.textContent), RETRY_BACK);
  settings = "spa";
  const second = h.open(false);
  const both = await h.untilRows(2);
  assert.equal(both.length, 2);
  const loadsAtPrompt = h.loads.n;
  both[0].children[0].listeners.click();
  assert.equal(await first, false);
  assert.equal(h.loads.n, loadsAtPrompt);
  assert.equal(saw(h.log, "quit"), false);
  assert.equal(saw(h.log, "setState"), false);
  const live = h.cardRows();
  assert.equal(live.length, 1);
  assert.deepEqual(live[0].children.map((b) => b.textContent), RETRY_BACK);
  assert.equal(h.map.loading.hidden, false);
  assert.equal(h.ctx.els.hud.hidden, false);
  live[0].children[1].listeners.click();
  assert.equal(await second, false);
  assert.deepEqual(h.log, FAIL_LOG);
  assert.equal(h.map.quali.hidden, true);
});

test("#8216 a healthy bundle opens the roster, and a warm one does not fetch again", async () => {
  const cold = bootQuali({ mode: "quali", fails: 0 });
  await cold.open(false);
  assert.equal(cold.loads.n, 1);
  assert.deepEqual(cold.log, OPEN_LOG);
  assert.equal(cold.map.quali.hidden, false);
  const warm = bootQuali({ mode: "quali", fails: 0, warm: true });
  await warm.open(false);
  assert.equal(warm.loads.n, 0);
  assert.deepEqual(warm.log, OPEN_LOG);
  assert.equal(warm.map.quali.hidden, false);
});

test("paced qualifying keeps the world untouched on a partial bundle failure and honors Retry and Back", async () => {
  for (const choice of ["Retry", "Back to menu"]) {
    const h = bootQuali({ mode: "results", fails: 1, paced: true });
    const pending = h.open(false);
    const row = (await h.untilRows(1))[0];
    assert.deepEqual(row?.children.map((button) => button.textContent), RETRY_BACK);
    assert.deepEqual(h.log, []);
    assert.equal(h.map.quali.hidden, true);
    row.children.find((button) => button.textContent === choice).listeners.click();
    await pending;
    assert.deepEqual(h.log, choice === "Retry" ? ["stepped", ...OPEN_LOG] : FAIL_LOG);
  }
});
