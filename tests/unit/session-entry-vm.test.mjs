/* js/race/session-entry.js, real game.js and lazy-script loader; script held across event
 * loop turns. This covers a user quit/change while scenery is downloading. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { gameSource } from "../helpers/game-source.mjs";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
let g;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });
const tick = () => new Promise((r) => setImmediate(r));

test("cold-menu setup trials use the real solo standing grid; ordinary TT still gets a flying start", async () => {
  const h = await createGame();
  try {
    h.apex.headless(true);
    const G = h.G;
    assert.equal(G.records._stub, true, "cold menu has not loaded race-session records yet");
    G.flow = "gp"; G.session = "race"; G.raceChangeable = false; G.duel = false;
    const team = h.sandbox.Teams.LIST[G.teamIdx].id;
    const tune = vm.runInContext(`SetupTune.get(${JSON.stringify(team)})`, h.ctx);
    const result = await G.setupTrialSession.restart({ teamId: team, tune, mode: "launch", isCurrent: () => true });
    assert.equal(result.ok, true, result.reason);
    assert.equal(G.cars.length, 1);
    assert.equal(G.player.speed, 0);
    assert.equal(result.context.unscored, true);
    assert.equal(result.context.stableWeather, true);
    assert.equal(G.coach.practiceGoal(), "launch");
    G.update(1 / 60);
    assert.equal(G.flyingStart.active(), false, "owned trial suppresses the rolling start");
    assert.equal(G.player.speed, 0);
    G.quitToMenu();
    assert.equal(G.setupTrialContext(), null);
    G.session = "tt";
    await G.startRace();
    G.update(1 / 60);
    assert.equal(G.flyingStart.active(), true, "ordinary TT retains its original behavior");
    assert.ok(G.player.speed > 0);
  } finally { h.close(); }
});
function holdScenery(id) {
  delete g.sandbox.TrackScenery[id];
  const head = g.sandbox.document.head, append = head.appendChild, W = vm.runInContext("window", g.ctx), setT = W.setTimeout;
  let held = null;
  head.appendChild = function (el) {
    if (el.tagName === "SCRIPT" && el.src.includes("/" + id + ".js")) { held = el; return el; }
    return append.call(this, el);
  };
  return {
    get held() { return !!held; },
    release() {
      assert.ok(held, "the actual lazy scenery script was requested");
      head.appendChild = append;
      append.call(head, held);
      held = null;
    },
    fail() {
      assert.ok(held, "the actual lazy scenery script was requested");
      const script = held, err = () => ({ type: "error", error: new Error("injected scenery download failure") });
      held = null;
      // The download keeps failing: the loader's cache-busted retries (#7233) hit the same outage.
      head.appendChild = function (el) {
        if (el.tagName === "SCRIPT" && el.src.includes("/" + id + ".js")) { setImmediate(() => el.onerror(err())); return el; }
        return append.call(this, el);
      };
      // VM timers are queued: the loader's 400/1200 ms retry waits (#7233) would never fire, so run them now.
      W.setTimeout = (fn, ms, ...a) => (ms === 400 || ms === 1200 ? setImmediate(() => fn(...a)) : setT(fn, ms, ...a));
      script.onerror(err());
    },
    restore() { head.appendChild = append; W.setTimeout = setT; },
  };
}
function select(id) { g.G.trackIdx = g.sandbox.Tracks.LIST.findIndex((t) => t.id === id); }

test("a synchronous scenery preparation failure releases the pending latch", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  const p1 = entry.begin("race", "same", () => { throw new Error("inject refused"); },
    () => true, () => true, () => {});
  await assert.rejects(p1, /inject refused/);
  const p2 = entry.begin("race", "same", () => Promise.resolve(), () => true, () => true);
  assert.notStrictEqual(p2, p1);
  assert.equal(await p2, true);
});

test("same-turn cancellation skips preparation and its side effects", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  const calls = [];
  const pending = entry.begin("quali", "old", () => calls.push("prepare"),
    () => calls.push("commit"), () => true, () => calls.push("recover"));
  entry.cancel();
  const outcome = await pending.outcome;
  assert.equal(outcome.kind, "canceled");
  assert.equal(outcome.reason, "superseded");
  assert.deepEqual(calls, []);
  const fresh = entry.begin("race", "new", () => calls.push("fresh prepare"), () => "fresh", () => true);
  assert.equal(await fresh, "fresh");
  assert.deepEqual(calls, ["fresh prepare"]);
});

test("same-turn replacement prepares and commits only the newest session", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  const calls = [];
  const stale = entry.begin("quali", "old", () => calls.push("stale prepare"),
    () => calls.push("stale commit"), () => true, () => calls.push("stale recover"));
  const fresh = entry.begin("quali", "new", () => calls.push("fresh prepare"),
    () => { calls.push("fresh commit"); return "fresh"; }, () => true);
  assert.strictEqual(entry.begin("quali", "new", () => calls.push("duplicate prepare"), () => "duplicate", () => true), fresh);
  assert.equal((await stale.outcome).reason, "superseded");
  assert.equal(await fresh, "fresh");
  assert.deepEqual(calls, ["fresh prepare", "fresh commit"]);
});

test("recover runs for changed settings and for a throw, never for a superseded request", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  const seen = [];
  const recover = (e) => seen.push(e ? "error" : "recover");
  let settings = "a";
  const stale = entry.begin("race", "a", () => Promise.resolve(), () => "committed", () => settings === "a", recover);
  const newer = entry.begin("race", "b", () => Promise.resolve(), () => "committed", () => true, recover);
  assert.deepEqual([(await stale).reason, await newer], ["superseded", "committed"]);
  assert.equal(seen.length, 0, "a superseded start leaves the screen to the newer one");
  const changed = entry.begin("race", "a", () => { settings = "b"; }, () => "committed", () => settings === "a", recover);
  const out = await changed;
  assert.deepEqual([out.kind, out.reason], ["canceled", "settings changed"]);
  assert.equal(seen.join(), "recover", "changed settings: recover (startRace quits to the menu, it never hands an old race back)");
  await assert.rejects(entry.begin("race", "c", () => { throw new Error("boom"); }, () => true, () => true, recover), /boom/);
  assert.equal(seen.join(), "recover,error");
});

test("quit invalidates a race whose scenery script has not arrived", async () => {
  g.G.quitToMenu(); select("bahrain");
  const h = holdScenery("bahrain");
  try {
    const oldCars = g.G.cars, p = g.G.startRace();
    await tick(); assert.ok(h.held);
    g.G.quitToMenu(); h.release();
    const outcome = await p;
    assert.equal(outcome.kind, "canceled");
    assert.equal(g.G.state, "menu");
    assert.strictEqual(g.G.cars, oldCars);
  } finally { h.restore(); }
});

test("a world built bare after a failed scenery fetch is rebuilt once a later start lands the closure (#3570)", async () => {
  g.G.quitToMenu(); select("suzuka");
  const previous = g.sandbox.TrackScenery.suzuka;
  const failedStart = async () => {
    const h = holdScenery("suzuka");
    try {
      const p = g.G.startRace();
      await tick(); assert.ok(h.held, "each start asks for the closure again (nothing negatively cached)");
      h.fail();
      await p;
    } finally { h.restore(); }
  };
  try {
    await failedStart();
    const bare = g.G.track;
    assert.ok(bare && bare.def.id === "suzuka", "the failed fetch still races, on a bare world");
    assert.equal(g.sandbox.TrackScenery.suzuka, undefined);
    g.G.quitToMenu();
    await failedStart();
    assert.strictEqual(g.G.track, bare, "still no closure: the bare world is kept, not rebuilt every start");
    g.G.quitToMenu();
    g.sandbox.TrackScenery.suzuka = previous;   // the closure lands (a later fetch succeeded)
    await g.G.startRace();
    assert.equal(g.G.state === "menu", false, "the race started");
    assert.notStrictEqual(g.G.track, bare, "the resident closure rebuilds the bare world");
    assert.equal(g.G.track.def.id, "suzuka");
  } finally { g.sandbox.TrackScenery.suzuka = previous; g.G.quitToMenu(); }
});

test("quit invalidates a qualifying sheet whose scenery script is pending", async () => {
  g.G.quitToMenu(); select("bahrain"); g.G.session = "race";
  g.sandbox.document.getElementById("quali").hidden = true;
  const h = holdScenery("bahrain");
  try {
    const p = g.made.QualiNet.openQualiForNet(() => {});
    await tick(); assert.ok(h.held);
    g.G.quitToMenu(); h.release();
    const outcome = await p;
    assert.equal(outcome.kind, "canceled");
    assert.equal(g.G.session, "race");
    assert.equal(g.sandbox.document.getElementById("quali").hidden, true);
  } finally { h.restore(); }
});

test("changing selection during loading cancels the old request", async () => {
  g.G.quitToMenu(); select("bahrain");
  const h = holdScenery("bahrain");
  try {
    const p = g.G.startRace();
    await tick(); assert.ok(h.held);
    select("monza"); h.release();
    const outcome = await p;
    assert.equal(outcome.kind, "canceled");
    assert.equal(g.G.state, "menu");
    assert.notEqual(g.G.track?.def?.id, "bahrain");
  } finally { h.restore(); }
});

test("a weather change without another start cannot silently change the loading race", async () => {
  g.G.quitToMenu(); select("bahrain"); g.G.raceWeather = "dry";
  const h = holdScenery("bahrain");
  try {
    const p = g.G.startRace();
    await tick(); assert.ok(h.held);
    g.G.raceWeather = "rain"; h.release();
    assert.equal((await p).kind, "canceled");
    assert.equal(g.G.state, "menu");
  } finally { h.restore(); }
});

test("two agent requests have distinct outcomes when the later mode supersedes", async () => {
  g.G.quitToMenu(); g.G.raceGrid = "tier";
  const b = holdScenery("bahrain");
  let m;
  try {
    const old = g.apex.race("bahrain", "day", "dry");
    const oldResult = Promise.resolve(old).then(() => "started", (e) => e.message);
    await tick(); assert.ok(b.held);
    m = holdScenery("monaco");
    const next = g.apex.tt("monaco", "night");
    await tick(); assert.ok(m.held);
    m.release();
    const fresh = await next;
    b.release();
    assert.match(await oldResult, /superseded/);
    assert.equal(fresh.track, "monaco");
    assert.equal(g.G.track.def.id, "monaco");
    assert.equal(g.G.session, "tt");
  } finally {
    // The Monaco interceptor wraps Bahrain's: unwind in reverse order so a
    // later failed Bahrain fetch can retry through the real script loader.
    if (m) m.restore();
    b.restore();
  }
});

test("fire-and-forget start survives a delayed script failure without hiding awaiter rejection", async () => {
  g.G.quitToMenu(); select("bahrain");
  const previous = g.sandbox.TrackScenery.bahrain;
  const h = holdScenery("bahrain");
  const originalReset = g.sandbox.DebrisWorld.reset;
  const unhandled = [];
  const listener = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", listener);
  g.sandbox.DebrisWorld.reset = () => { throw new Error("injected delayed start failure"); };
  try {
    // The loader intentionally treats a script error as a completed request
    // (the track has fallback scenery). Fail the subsequent race commit to
    // exercise the actual rejecting promise AFTER that delayed load settles.
    const ignored = g.G.startRace();
    await tick(); assert.ok(h.held);
    h.fail();
    await tick(); await tick();
    assert.equal(g.G.state, "menu");
    assert.deepEqual(unhandled, [], "the ignored race promise must be observed");
    await assert.rejects(ignored, /injected delayed start failure/);

    // Attaching an awaiter after the fire-and-forget failure still sees the
    // original rejected promise; the observer did not replace its outcome.
    assert.equal(g.G.state, "menu");
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", listener);
    g.sandbox.DebrisWorld.reset = originalReset;
    g.sandbox.TrackScenery.bahrain = previous;
    h.restore();
  }
});

test("a rival's quali time that lands during the scenery load survives to the sheet, under a card", async () => {
  // Hunt 2026-09-30: openQualiBody cleared the peer times AFTER the scenery
  // await, erasing the host's one-shot QUALI that arrived mid-load, and the
  // guest's sheet sat on WAITING FOR THEIR LAP for good. The load was also
  // uncovered: a blank screen between the lobby and the sheet.
  g.G.quitToMenu(); select("suzuka"); g.G.session = "race";
  const np = g.G.netPlay, wasRivals = np.rivalDriverIds;
  np.rivalDriverIds = () => ["rival:0"];
  const h = holdScenery("suzuka");
  const doc = g.sandbox.document;
  try {
    const p = g.made.QualiNet.openQualiForNet(() => {});
    await tick(); assert.ok(h.held);
    assert.equal(doc.getElementById("loading").hidden, false, "the load is covered by the card");
    g.made.QualiNet.onPeerQuali({ driverId: "rival:0", t: 80 });
    h.release();
    await p;
    assert.equal(doc.getElementById("q-go").disabled, false, "the rival's time is still there: the gate opens");
    assert.equal(doc.getElementById("loading").hidden, true, "the card comes down for the sheet");
  } finally { np.rivalDriverIds = wasRivals; h.restore(); g.G.quitToMenu(); }
});


test("restarting results releases its montage before the next qualifying field is built", async () => {
  g.G.quitToMenu(); select("monza"); g.G.session = "race";
  await g.G.startRace();
  g.apex.headless(true);
  g.apex.go();
  g.apex.setInput({ throttle: true });
  const start = g.sandbox.performance.now();
  for (let i = 0; i < 360; i++) g.pumpFrame(start + i * 1000 / 60);
  g.apex.setInput({ throttle: false });
  // The VM auto-creates unknown IDs; model this dynamic DOM control accurately.
  const doc = g.sandbox.document, get = doc.getElementById;
  let highlights = null;
  const menu = get("res-menu"), parent = doc.createElement("div");
  parent.appendChild(menu);
  parent.insertBefore = (button) => { highlights = button; return parent.appendChild(button); };
  doc.getElementById = (id) => id === "res-highlights" ? highlights : get(id);
  try {
  g.G.endRace();
  const button = doc.getElementById("res-highlights");
  assert.ok(button && button.onclick, "results exposes its actual highlights control");
  const finishPx = g.G.player.px;
  button.onclick();
  assert.notEqual(g.G.player.px, finishPx, "the actual control starts a historical montage pose");
  const oldCars = g.G.cars;
  g.G.session = "quali";
  await g.G.startRace();
  assert.notStrictEqual(g.G.cars, oldCars);
  assert.equal(button.hidden, true, "new qualifying session hides and releases the old montage");
  assert.equal(g.G.dbgCam, null, "a restart releases the results camera");
  g.G.endRace();
  button.onclick();
  assert.equal(g.G.dbgCam, null, "old control cannot acquire qualifying results");
  } finally { doc.getElementById = get; }
});

test("commit receives a current() check that goes false after cancel()", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  let seen = null, whileCurrent = null;
  const p = entry.begin("race", "k", () => Promise.resolve(), (current) => {
    seen = current; whileCurrent = current();
    return Promise.resolve(true);
  }, () => true);
  assert.equal(await p, true);
  assert.equal(typeof seen, "function", "commit is handed the supersession check");
  assert.equal(whileCurrent, true, "true while this request is the live one");
  entry.cancel();
  assert.equal(seen(), false, "false once cancel() bumps the generation");
});

test("a restart that finds the season finished tears the race chrome down to the title (it set state 'menu' alone)", async () => {
  const { document } = g.sandbox;
  g.G.quitToMenu(); select("monza");
  await g.G.startRace();
  assert.equal(g.G.state, "count");
  assert.equal(g.G.els.hud.hidden, false, "the race HUD is up");
  assert.ok(document.body.classList.contains("in-race"));
  g.G.seasonMode = true;
  g.G.season = { round: g.sandbox.SeasonCal.rounds(), stage: "race" };   // a completed season: readable, never raceable
  assert.equal(await g.G.startRace(), false);
  assert.equal(g.G.state, "menu");
  assert.equal(g.G.els.hud.hidden, true, "no HUD over the menu");
  assert.equal(g.G.els.lights.hidden, true);
  assert.equal(g.G.els.pausebtn.hidden, true);
  assert.equal(document.body.classList.contains("in-race"), false, "no in-race class");
  assert.equal(g.G.els.overlay.hidden, false, "the title is up");
  g.G.quitToMenu();
});

test("explicit outcomes preserve legacy values and suppress late canceled commits", async () => {
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  let release;
  const p = entry.begin("race", "held", () => {}, () => new Promise(r => { release = r; }), () => true);
  await tick(); entry.cancel(); release(undefined);
  assert.equal((await p.outcome).kind, "canceled");
  assert.equal(await p, undefined, "legacy commit return is preserved even when its outcome is canceled");
  const next = entry.begin("race", "ok", () => {}, () => undefined, () => true);
  assert.equal(await next, undefined);
  const committed = await next.outcome;
  assert.equal(committed.kind, "committed"); assert.equal(entry.owns(committed), true);
  entry.cancel(); assert.equal(entry.owns(committed), false);
  const failed = entry.begin("race", "no", () => {}, () => false, () => true);
  assert.equal(await failed, false); assert.equal((await failed.outcome).kind, "failed");
});

test("paced track completion abandons canceled and superseded worlds before adoption", async () => {
  const source = gameSource();
  const start = source.indexOf("async function loadTrackStepped(");
  const end = source.indexOf("\nfunction loadTrack(", start);
  for (const mode of ["accepted", "canceled", "superseded"]) {
    let finish, live = true, adopts = 0; const freed = [];
    const built = { owned: mode };
    const ctx = vm.createContext({ ensureCircuit: async () => {}, ensureTrackBuild: async () => {},
      Tracks: { LIST: [{ id: "test" }], buildPaced: () => new Promise(r => { finish = r; }) },
      sessionDarkFor: () => false, fieldSize: () => 1, trackBuildOpts: () => ({}), builtWorldFits: () => false,
      builtTrackId: null, builtTrackNight: null, builtGridSlots: 0,
      raceArmedSentinel: () => false, PerfGov: { sentinelArm() {} },
      track: null, state: "menu", dropTrackWorld() {}, gfx: {},
      freeTrackMeshes: w => freed.push(w), _loadTrackBody: () => { adopts++; },
    });
    vm.runInContext(source.slice(start, end) + "\nthis.run = loadTrackStepped;", ctx);
    const pending = ctx.run(0, () => live);
    await tick();
    if (mode === "canceled") live = false;
    if (mode === "superseded") ctx.track = { newer: true };
    finish(built);
    assert.equal(await pending, mode === "accepted");
    assert.equal(adopts, mode === "accepted" ? 1 : 0);
    assert.equal(freed.length, mode === "accepted" ? 0 : 1);
    if (freed.length) assert.equal(freed[0], built);
  }
});

test("paced qualifying adopts the matching selector build and reuses the resident world", async () => {
  const h = await createGame({ carMeshes: false, search: "?seed=1&lab=qualiPacedBuild" });
  try {
    const tracks = h.sandbox.Tracks, sync = tracks.build;
    const bundles = vm.runInContext("LazyBundles.live()", h.ctx), need = bundles.need;
    let showSheets;
    const sheetGate = new Promise((resolve) => { showSheets = resolve; });
    bundles.need = (names, opts) => names.includes("qualiSheet")
      ? sheetGate.then(() => need(names, opts)) : need(names, opts);
    h.G.trackIdx = tracks.LIST.findIndex((t) => t.id === "monza");
    const doc = h.sandbox.document;
    doc.getElementById("race-settings").hidden = false;
    doc.getElementById("select").hidden = true;
    doc.getElementById("overlay").hidden = true;
    let release, live, pacedCalls = 0, syncCalls = 0;
    tracks.build = (...args) => { syncCalls++; return sync(...args); };
    tracks.buildPaced = (def, opts, ownsBuild) => new Promise((resolve) => {
      pacedCalls++;
      live = ownsBuild;
      release = () => resolve(live() ? sync(def, opts) : null);
    });
    h.G.scheduleFlybyTrack();
    h.flushTimers();
    assert.ok(await h.settle(() => !!release), "the selector already entered a cold build");
    assert.equal(pacedCalls, 1);
    doc.getElementById("race-settings").hidden = true;
    assert.equal(live(), false, "the selector loses its old owner when Race Settings closes");
    h.G.netPlay.rivalDriverIds = () => ["rival:0"];
    const entry = h.made.QualiNet.openQualiForNet(() => {});
    await tick();
    assert.equal(live(), true, "qualifying takes ownership of the compatible build");
    assert.equal(doc.getElementById("loading").hidden, false);
    assert.equal(doc.getElementById("quali").hidden, true);
    h.made.QualiNet.onPeerQuali({ driverId: "rival:0", t: 80 });
    release();
    await tick();
    assert.equal(h.G.track, null, "the selector cannot publish before the qualifying bundle is ready");
    assert.equal(doc.getElementById("quali").hidden, true);
    showSheets();
    await entry;
    assert.equal(doc.getElementById("quali").hidden, false);
    assert.equal(doc.getElementById("loading").hidden, true);
    assert.equal(doc.getElementById("q-go").disabled, false, "the peer time arrived during the joined build");
    const world = h.G.track;
    assert.ok(world && world.def.id === "monza");
    await h.made.QualiNet.openQualiForNet(() => {});
    assert.strictEqual(h.G.track, world, "the next entry keeps the matching resident world");
    assert.deepEqual([pacedCalls, syncCalls], [1, 0]);
  } finally { h.close(); }
});

test("paced qualifying cannot publish a late world or sheet after quitting", async () => {
  const h = await createGame({ carMeshes: false, search: "?seed=1&lab=qualiPacedBuild" });
  try {
    const tracks = h.sandbox.Tracks, sync = tracks.build;
    let release, live, built, frees = 0;
    tracks.buildPaced = (def, opts, ownsBuild) => new Promise((resolve) => {
      live = ownsBuild;
      release = () => { built = sync(def, opts); resolve(built); };
    });
    const free = tracks.free;
    tracks.free = (world, gfx) => { if (world === built) frees++; return free(world, gfx); };
    const entry = h.made.QualiNet.openQualiForNet(() => {});
    assert.ok(await h.settle(() => !!release), "cold qualifying started a stepped build");
    assert.ok(live());
    const doc = h.sandbox.document;
    assert.equal(doc.getElementById("quali").hidden, true);
    h.G.quitToMenu();
    const cars = h.G.cars;
    assert.equal(live(), false);
    release();
    await entry;
    assert.equal(frees, 1, "the stale build returned a world and the loader freed it");
    assert.notStrictEqual(h.G.track, built);
    assert.strictEqual(h.G.cars, cars);
    assert.equal(h.G.session, "race");
    assert.equal(doc.getElementById("quali").hidden, true);
    assert.equal(doc.getElementById("loading").hidden, true);
  } finally { h.close(); }
});

test("custom-track production observer runs only once the committed entry still owns the generation", async () => {
  const source = gameSource();
  const observer = source.slice(source.indexOf("  if (!_customTrackStarts.has(request))"), source.indexOf("  request.catch", source.indexOf("  if (!_customTrackStarts.has(request))")));
  const entry = vm.runInContext("SessionEntry", g.ctx).create();
  let hooks = 0;
  const ctx = vm.createContext({ sessionEntry: entry, _customTrackStarts: new WeakSet(), CustomTracks: { afterStart() { hooks++; } } });
  vm.runInContext("this.observe = (request) => { " + observer + "\n };", ctx);
  const good = entry.begin("race", "a", () => {}, () => undefined, () => true);
  ctx.observe(good); ctx.observe(good); await good; await tick(); assert.equal(hooks, 1);
  const no = entry.begin("race", "b", () => {}, () => false, () => true);
  ctx.observe(no); await no; await tick(); assert.equal(hooks, 1);
  const canceled = entry.begin("race", "c", () => {}, () => undefined, () => true);
  entry.cancel(); ctx.observe(canceled); await canceled; await tick(); assert.equal(hooks, 1);
});

// perf hunt 2026-11-24 #3: every startRace kicked a garage-exterior build of the race circuit (kickRaceBundles →
// setupCam.prewarmExterior), a 308 ms task on a cold monza entry, cancelled by green when no drive-out showed it.
// The prewarm now asks the drive-out's own gate (setup-camera driveOutPlays) first.
test("startRace issues no garage-exterior request when the RACE! drive-out will not play", async () => {
  const exterior = (h) => JSON.parse(vm.runInContext("JSON.stringify(GaragePrebuild.instance().state().exterior)", h.ctx));
  for (const plays of [false, true]) {
    const h = await createGame({ track: "monza" });
    try {
      h.G.store.set("garageArrival", plays ? null : { raceStart: false });
      const before = exterior(h);
      const request = h.G.startRace();
      const during = exterior(h);
      await request;
      if (plays) assert.equal(during.status, "loading", "control: with the drive-out on, race entry prewarms its exterior");
      else assert.deepEqual([during.status, during.generation], [before.status, before.generation], "drive-out off: no exterior request during entry");
    } finally { h.close(); }
  }
});

test("GameModes exports only members with a reader (#11575: the MODES table stays internal)", () => {
  assert.deepEqual(Object.keys(vm.runInContext("GameModes", g.ctx)).sort(),
    ["defineResults", "enter", "openPicker", "restore", "resultsHook", "resultsNext", "resultsSheet", "setFlow"]);
});
