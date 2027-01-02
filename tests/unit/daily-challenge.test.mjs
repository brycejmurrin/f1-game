/* daily-challenge.test.mjs — the DAILY CHALLENGE plan and record, in a VM.
 *
 * js/race/daily-challenge.js is pure rules over the date and a store: the plan
 * must be the same for every player on the same calendar date and different across
 * days; the streak counts consecutive LOCAL days with a lap (#5010); the share line has
 * one shape. Loaded whole with stub Tracks / Log, like season-cal.test.mjs.
 *
 * Run: node --test tests/unit/daily-challenge.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

// VM objects carry the VM realm's prototypes: compare plain-data copies.
const host = (v) => JSON.parse(JSON.stringify(v));

test("STANDARD Daily and ordinary factory bodies share the factory recipe across cache histories", () => {
  // Execute actual Daily prepare/restore, Parts resolution, recomputePlayerMods
  // and all three CarDraw caches. Geometry/GPU seams record the requested ids.
  const { Parts, Teams, Car3D } = loadParts(), team = Teams.LIST.find(t => t.id === "mclaren");
  const factory = Parts.getFactorySetup(team), custom = { ...factory, aero: "style_aero_spoon" };
  assert.notEqual(Parts.resolveSetup(custom, team).ids.aero, factory.aero);
  for (const history of ["cold", "factory-warm", "custom-warm"]) {
    let saved = custom, builds = 0;
    let livery = { c1: team.color, c2: team.color2 };
    const player = { team, num: team.drivers[0].num };
    const G = { player, teamIdx: Teams.LIST.indexOf(team), driverIdx: 0, seed: 37,
      store: { rev: 1, get: (k, d) => d }, getTeamParts: () => saved, getLiveryId: () => "default",
      gfx: { createMesh: data => ({ serial: ++builds, ...data }), freeMesh() {} } };
    const ctx = vm.createContext({ G, Parts, Teams, Float32Array, CarMesh: {},
      Log: { info() {}, warn() {} },
      Car3D: { ...Car3D, build: (c1, c2, o) => ({ ids: { ...Car3D.appearanceParts(o.parts, o.livery)._ids },
        kind: o.cockpit ? "cockpit" : o.silhouette ? "shadow" : "body" }) },
      CockpitOpts: { haloSize: () => 2, body: () => "full" }, Input: { setSteerSpeedRef() {} },
      els: { hud: { dataset: {} } },   // recomputePlayerMods tags the HUD powertrain
      Tracks: { SEASON: [{ id: "fixture" }], LIST: [{ id: "fixture" }] },
      getTeamParts: () => saved, raceParts: () => saved, getLiveryId: () => "default",   // no friend race here
      SetupTune: { mods() {}, BB_REF: 0.5, brakeBias() {}, balance() {}, aero() {} },
      modsFor: () => ({}), tyreBaseModsFor: () => ({}), tyres: { applyCompound() {}, optionRecord: () => ({}) } });
    ensureM4(ctx);
    ensureGameModes(ctx);
    for (const file of ["js/car/field-lod.js", "js/core/hash32.js", "js/race/session-phys.js", "js/race/session-records.js", "js/race/daily-challenge.js", "js/car/bounded-cache.js", "js/car/car-wheels.js", "js/car/car-draw.js"])
      vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
    G.records = vm.runInContext("SessionRecords.create(G)", ctx);
    const daily = ctx.daily = vm.runInContext("DailyChallenge.create(G, { ttDistance: 3 })", ctx);
    const draw = ctx.carDraw = vm.runInContext("CarDraw.create", ctx)(G, { resolveLivery: () => livery });
    Object.defineProperty(ctx, "player", { get: () => G.player });
    Object.defineProperty(ctx, "teamIdx", { get: () => G.teamIdx });
    vm.runInContext("let playerMods, playerAeroLoad, playerErs;\n" +
      fnSource(readFileSync(join(ROOT, "js/game.js"), "utf8"), "function recomputePlayerMods()"), ctx,
    { filename: absSrc("js/game.js") });
    const refresh = () => vm.runInContext("recomputePlayerMods()", ctx);
    const meshes = (key = draw.playerVisualKey) => [draw.playerBodyMesh(team, player, key),
      draw.cockpitBodyMesh(team, player, key), draw.cockpitShadowMesh(team, player, key)];
    let warmed;
    if (history !== "cold") {
      saved = history === "factory-warm" ? factory : custom; refresh(); warmed = meshes();
    }
    saved = custom;
    assert.equal(daily.select("2026-10-24", "standard").class, "standard");
    assert.equal(G.driverIdx, 0);
    // makeCars stamps visualSetup once from the garage save (carVisual own:true).
    // STANDARD Daily must restamp to the factory key before teamMesh (TT ghost) /
    // player flaps read it — residual M27 after playerPartsFor covered body/cockpit.
    const customStamp = Parts.CATALOG.map((c) => custom[c.id] || "").join(",");
    player.visualSetup = custom;
    player.visStamp = customStamp;
    player.visPaint = customStamp + ":" + player.num;
    player.visSh = customStamp + ":sh";
    refresh();
    const key = draw.playerVisualKey, standard = meshes();
    assert.ok(standard.every(m => m.ids.aero === factory.aero), history + ": STANDARD uses factory exterior, cockpit and shadow");
    assert.equal(player.visualSetup, null, history + ": setPlayerParts restamps STANDARD off the SAVED visualSetup");
    assert.equal(player.visStamp, "", history + ": factory stamp is empty");
    assert.equal(draw.teamMesh(team, player).ids.aero, factory.aero, history + ": TT ghost teamMesh follows factory");
    assert.equal(draw.teamDecalState(team, true).parts._ids.aero, factory.aero, history + ": player flaps use setPlayerParts, not getTeamParts");
    if (history === "factory-warm") assert.ok(standard.every((m, i) => m === warmed[i]), "factory entries remain reusable");
    if (history === "custom-warm") assert.ok(standard.every((m, i) => m !== warmed[i]), "custom meshes keep a distinct key");
    daily.stop(); saved = factory; G.store.rev++; refresh();
    assert.equal(draw.playerVisualKey, key);
    assert.ok(meshes().every((m, i) => m === standard[i]), "ordinary factory requests hit the correct Daily entries");
    // Menu preparation can ask for another saved key before recompute runs.
    saved = custom;
    const vt = Parts.getVisualTiers(saved, team), customKey = Parts.CATALOG.map(c => vt._ids[c.id]).join("|") + "|L:default";
    assert.ok(meshes(customKey).every(m => m.ids.aero === custom.aero), "explicit menu key uses its saved custom recipe");
    refresh();
    assert.ok(meshes().every(m => m.ids.aero === custom.aero), "ordinary custom parts remain custom after Daily");
    assert.ok(player.visualSetup && player.visStamp, "ordinary custom restamps the live player for teamMesh");
    assert.equal(draw.teamMesh(team, player).ids.aero, custom.aero, "TT ghost follows the restamped custom recipe");
    assert.equal(draw.teamDecalState(team, true).parts._ids.aero, custom.aero, "player flaps follow the restamped custom recipe");
    livery = { ...livery, aeroShape: "style_aero_rift" }; refresh(); draw.invalidateCustomMeshCaches(team.id);
    assert.ok(meshes().every(m => m.ids.aero === livery.aeroShape), "livery appearance is applied over fitted parts");
    livery = { c1: team.color, c2: team.color2 }; draw.invalidateCustomMeshCaches(team.id);
    assert.ok(meshes().every(m => m.ids.aero === custom.aero), "removing an appearance override restores the fitted recipe");
  }
});

function load(opts = {}) {
  const season = ["bahrain", "jeddah", "melbourne", "suzuka", "monaco", "montreal", "monza", "spa"]
    .map((id) => ({ id, name: id.toUpperCase() }));
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date: opts.Date || Date, isNaN, isFinite, console,
    Tracks: { LIST: season.concat([{ id: "kyalami", name: "KYALAMI" }]), SEASON: season },
  });
  seedLog(ctx);
  seedHash32(ctx);
  ensureM4(ctx);
  ensureGameModes(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/daily-challenge.js"), "utf8"), ctx, { filename: absSrc("js/race/daily-challenge.js") });
  const D = vm.runInContext("DailyChallenge", ctx);
  const stored = new Map();
  const calls = [];
  const G = {
    store: { get: (k, d) => (stored.has(k) ? JSON.parse(stored.get(k)) : d), set: (k, v) => stored.set(k, JSON.stringify(v)) },
    fmtTime: (t) => t.toFixed(3),
    trackIdx: -1, raceWeather: "dry", raceTimeOfDay: "default", raceLaps: 3, seed: 1,
    flow: "gp", timeTrial: false,
    startRace: () => calls.push("startRace"),
  };
  return { D, d: D.create(G, { ttDistance: 4 }), G, stored, calls, ctx };
}

test("COPY DAILY CODE binds time and medal to the same class PB across repeats", async () => {
  const { G } = load();
  let copied;
  let context = "standard-class";
  const ctx = vm.createContext({
    TextEncoder, TextDecoder, btoa, atob,
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }], SEASON: [{ id: "monza", name: "MONZA" }] },
    ApexClipboard: { write: (code) => { copied = code; return Promise.resolve(true); } },
    GhostChallengeCard: { copyResult(btn, ok, text, label, done) { btn.textContent = ok ? done : label; } },
    codeBtn: {},
  });
  seedLog(ctx); seedHash32(ctx); ensureM4(ctx);
  ensureGameModes(ctx);
  for (const file of ["js/race/quali-model.js", "js/race/daily-challenge.js", "js/ui/share-code.js"]) {
    vm.runInContext(readFileSync(join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  }
  ctx.G = { ...G, referencePole: (k) => (k === "medal" ? 82 : NaN), player: { best: 80 },
    records: { key: () => context, prepareDaily() {}, restoreDaily() {} } };
  ctx.G.daily = vm.runInContext("DailyChallenge.create(G, { ttDistance: 4 })", ctx);
  const src = readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8");
  const start = src.indexOf("      codeBtn.onclick = () => {", src.indexOf('codeBtn.id = "res-daily-share-code"'));
  const end = src.indexOf("\n      };", start) + "\n      };".length;
  assert.ok(start >= 0 && end > start);
  withI18n(ctx); ctx.I18n._installCatalog("de", { "results.copied": "KOPIERT" });
  const translator = src.slice(src.indexOf("const tr ="), src.indexOf("const trN ="));
  vm.runInContext(translator + src.slice(start, end), ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const day = ctx.G.daily.dayKey();
  const click = () => { ctx.codeBtn.onclick(); return vm.runInContext("ShareCode.decode", ctx)(copied); };
  ctx.G.daily.select(day, "standard"); ctx.G.daily.record(80, context);
  assert.equal(click().best, 80); assert.equal(click().medal, "gold");
  ctx.G.daily.stop(); ctx.G.daily.select(day, "standard");
  ctx.G.player.best = 90; ctx.G.daily.record(90, context);
  assert.equal(click().best, 80, "slower attempt shares the saved PB");
  assert.equal(click().medal, "gold");
  ctx.G.daily.record(79, context);
  assert.equal(click().best, 79);
  await Promise.resolve();
  assert.equal(ctx.codeBtn.textContent, "KOPIERT", "the awaited copy confirmation uses the translated catalogue");
  context = "different-class";
  assert.equal(ctx.G.daily.shareResult().best, undefined);
  assert.equal(ctx.G.daily.shareResult().medal, null);
});

test("the plan is a pure function of the day — same day, same plan; adjacent days differ", () => {
  const { D } = load();
  const a = D.plan("2026-09-03"), b = D.plan("2026-09-03");
  assert.deepEqual(a, b);
  const days = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06", "2026-09-07"];
  const plans = days.map((d) => D.plan(d));
  assert.ok(new Set(plans.map((p) => p.trackId + p.weather + p.tod)).size >= 5, "a week is not one plan");
  for (const p of plans) {
    assert.ok(["dry", "overcast", "wet", "rain", "fog"].includes(p.weather));
    assert.ok(["default", "dawn", "day", "dusk", "night"].includes(p.tod));
    assert.ok(p.seed > 0 && Number.isInteger(p.seed));
  }
  assert.equal(D.dayKey(new Date(2026, 8, 3, 23, 59)), "2026-09-03", "local calendar day, not UTC");
  assert.equal(D.prevDay("2026-03-01"), "2026-02-28");
});

test("open() stages the day's time trial by circuit ID with the day's seed, then starts", () => {
  const { D, d, G, calls } = load();
  const p = d.open("2026-09-03");
  assert.equal(p.trackId, D.plan("2026-09-03").trackId);
  assert.equal(G.timeTrial, true);
  assert.equal(G.flow, "gp");
  assert.equal(G.trackIdx, ["bahrain", "jeddah", "melbourne", "suzuka", "monaco", "montreal", "monza", "spa"].indexOf(p.trackId));
  assert.equal(G.raceWeather, p.weather);
  assert.equal(G.raceTimeOfDay, p.tod);
  assert.equal(G.raceLaps, 4);
  assert.equal(G.seed, p.seed);
  assert.deepEqual(calls, ["startRace"]);
  assert.equal(d.isActive(), true);
  d.stop();
  assert.equal(d.isActive(), false);
});

test("stop() hands back G.raceLaps: a later one-off race does not inherit the Daily's distance (#11549)", () => {
  const { d, G } = load();
  G.raceLaps = 7;
  d.select("2026-09-03");
  assert.equal(G.raceLaps, 4);
  d.select("2026-09-04");   // re-staging while active keeps the pre-Daily value
  d.stop();
  assert.equal(G.raceLaps, 7);
  d.stop();   // idempotent
  assert.equal(G.raceLaps, 7);
});

test("open(day, mode, variant) starts the weekly plan, not the Daily (#11549)", () => {
  const { D, d, G, calls } = load();
  const p = d.open("2026-W50", "open", "weekly");
  const w = D.weeklyPlan("2026-W50");
  assert.equal(p.weekly, true);
  assert.equal(p.day, "2026-W50");
  assert.equal(p.trackId, w.trackId);
  assert.equal(G.seed, w.seed);
  assert.deepEqual(calls, ["startRace"]);
  d.stop();
});

test("select() stages a daily class without starting the countdown", () => {
  const { D, d, G, calls } = load();
  const p = d.select("2026-09-03", "open");
  assert.equal(p.trackId, D.plan("2026-09-03").trackId);
  assert.equal(p.class, "open");
  assert.equal(G.timeTrial, true);
  assert.equal(G.trackIdx, ["bahrain", "jeddah", "melbourne", "suzuka", "monaco", "montreal", "monza", "spa"].indexOf(p.trackId));
  assert.equal(G.raceWeather, p.weather);
  assert.equal(G.raceTimeOfDay, p.tod);
  assert.deepEqual(calls, [], "the picker owns selection; only RACE! starts");
  assert.equal(d.isActive(), true, "NEXT may carry the armed daily into race settings");
});

test("stop() hands the session seed back: a later one-off GP does not draw off the Daily's", () => {
  const { d, G } = load();
  G.seed = 777;
  d.select("2026-09-03", "open");
  const daySeed = G.seed;
  assert.notEqual(daySeed, 777, "precondition: the Daily staged its own seed");
  d.select("2026-09-04", "open");   // re-selecting keeps the ORIGINAL to restore, not the first day's
  d.stop();
  assert.equal(G.seed, 777);
  d.stop();   // idempotent: a second stop (quitToMenu after a results exit) changes nothing
  assert.equal(G.seed, 777);
});

test("record() keeps the day's best and counts a streak of consecutive days", () => {
  const { d } = load();
  assert.equal(d.record(80), null, "no active session, nothing recorded");
  d.open("2026-09-03");
  d.record(90.1234); d.record(88.5); d.record(95);
  assert.equal(d.data().days["2026-09-03"].best, 88.5);
  assert.equal(d.data().days["2026-09-03"].laps, 3);
  assert.deepEqual(host(d.data().streak), { count: 1, last: "2026-09-03" });
  d.open("2026-09-04"); d.record(70);
  assert.deepEqual(host(d.data().streak), { count: 2, last: "2026-09-04" });
  d.open("2026-09-06"); d.record(70);   // a missed day resets the streak
  assert.deepEqual(host(d.data().streak), { count: 1, last: "2026-09-06" });
  assert.equal(d.data().days["2026-09-04"].best, 70, "earlier days are kept");
});

test("bestLapSectors() keeps the fastest lap's own splits, never stitched per-sector bests (#13568)", () => {
  const { d, G } = load();
  assert.equal(d.bestLapSectors(), null, "no active plan");
  d.select("2026-09-03", "open");
  assert.equal(d.bestLapSectors(), null, "no lap yet");
  G.sectorLast = [30, 31, 32]; d.record(93);
  G.sectorLast = [29, 33, 30]; d.record(92);   // faster lap: its splits replace the first lap's
  G.sectorLast = [28, 40, 40]; d.record(108);  // slower lap with a faster S1: ignored
  assert.deepEqual(host(d.bestLapSectors()), [29, 33, 30]);
  d.select("2026-09-04", "open");
  assert.equal(d.bestLapSectors(), null, "another plan starts clean");
  d.stop();
  assert.equal(d.bestLapSectors(), null);
});

test("bestLapSectors() is null when this session's fastest lap is slower than the stored PB (#14884)", () => {
  const { d, G } = load();
  d.open("2026-09-03", "open");
  G.sectorLast = [30, 31, 32];
  d.record(79);
  assert.deepEqual(host(d.bestLapSectors()), [30, 31, 32]);
  d.stop();
  d.select("2026-09-03", "open");
  G.sectorLast = [28, 40, 40];
  d.record(90);
  assert.equal(d.data().days["2026-09-03"].best, 79, "the saved PB is untouched");
  assert.equal(d.bestLapSectors(), null, "slower session laps do not colour the result grid");
  G.sectorLast = [30, 31, 32];
  d.record(79);
  assert.deepEqual(host(d.bestLapSectors()), [30, 31, 32], "a lap tying the PB uses its own splits");
});

// #5010: in Los Angeles (PST) the UTC day rolls at 4 pm, so a 3 pm lap and a 6 pm lap on the next
// local day were UTC days N and N+2 and the streak reset to 1; two laps one evening counted two days.
test("the streak counts the player's local days: LA 3 pm then 6 pm the next day is a streak of 2", () => {
  const tz = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    const { d } = load();
    const key = (s) => d.dayKey(new Date(s));
    assert.equal(key("2026-11-04T15:00:00"), "2026-11-04");
    assert.equal(key("2026-11-05T18:00:00"), "2026-11-05", "6 pm PST is still the 5th, not the UTC 6th");
    d.open(key("2026-11-04T15:00:00")); d.record(80);
    d.open(key("2026-11-05T18:00:00")); d.record(80);
    assert.deepEqual(host(d.data().streak), { count: 2, last: "2026-11-05" });
    d.open(key("2026-11-06T14:00:00")); d.record(80);
    d.open(key("2026-11-06T17:00:00")); d.record(79);
    assert.deepEqual(host(d.data().streak), { count: 3, last: "2026-11-06" }, "two laps one afternoon are one day");
    d.stop();
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test("an open challenge keeps its day across UTC and local midnight; the next challenge uses the new local day", () => {
  const previousZone = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    let now = "2026-11-20T23:59:59Z";
    class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
    const { d } = load({ Date: Clock });
    const started = d.open();
    assert.equal(started.day, "2026-11-20");
    now = "2026-11-21T00:00:01Z";
    assert.equal(d.dayKey(), started.day);
    d.record(85);
    now = "2026-11-21T08:00:01Z";
    assert.equal(d.dayKey(), "2026-11-21");
    d.record(80);
    assert.equal(d.shareResult().day, started.day);
    assert.equal(d.shareResult().best, 80);
    assert.equal(d.today(), null);
    d.stop();
    assert.equal(d.open().day, "2026-11-21");
    d.record(89);
    assert.equal(d.shareResult().best, 89);
    assert.equal(d.liveStreak(), 2);
  } finally {
    if (previousZone === undefined) delete process.env.TZ; else process.env.TZ = previousZone;
  }
});

// #5887 (audit A6): a lap with the device clock a year ahead set streak.last to that day and pruned
// the history before it; back on the real date, `day > last` never held again and the streak froze.
test("a streak left by a clock set ahead moves again once the clock is back", () => {
  let now = "2027-11-20T12:00:00";
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } };
  const { d } = load({ Date: FakeDate });
  d.open("2027-11-20"); d.record(80);
  assert.deepEqual(host(d.data().streak), { count: 1, last: "2027-11-20" });
  now = "2026-11-21T12:00:00";
  d.open("2026-11-21"); d.record(81);
  assert.deepEqual(host(d.data().streak), { count: 1, last: "2026-11-21" }, "the real day takes the streak back");
  // #5943: a future-dated day cannot be told from real days after a clock set back, so it stays (one key);
  // pruning it by the device's "tomorrow" deleted real history.
  assert.equal(d.data().days["2027-11-20"].best, 80, "the future-dated day is kept, not pruned by the device clock");
  now = "2026-11-22T12:00:00";
  d.open("2026-11-22"); d.record(82);
  assert.deepEqual(host(d.data().streak), { count: 2, last: "2026-11-22" }, "and counts on from there");
  // One day ahead is a time-zone hop, not a bad clock: a lap on the earlier local day leaves it.
  now = "2026-11-21T12:00:00";
  d.open("2026-11-21"); d.record(80);
  assert.deepEqual(host(d.data().streak), { count: 2, last: "2026-11-22" });
  assert.equal(d.data().days["2026-11-22"].best, 82);
  d.stop();
});

// #5943: the prune trusted the device clock. A clock set back two days deleted every real day after its
// "tomorrow"; one set more than HISTORY_DAYS ahead deleted the whole real history.
test("a clock set back two days, then corrected, loses no real day", () => {
  let now = "2026-11-18T12:00:00";
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } };
  const { d } = load({ Date: FakeDate });
  for (const day of ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]) {
    now = day + "T12:00:00"; d.open(day); d.record(80);
  }
  now = "2026-11-18T12:00:00";   // a dead battery: the phone wakes two days in the past
  d.open("2026-11-18"); d.record(79);
  for (const day of ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"])
    assert.ok(d.data().days[day], day + " survives a play with the clock set back");
  now = "2026-11-21T12:00:00";   // corrected
  d.open("2026-11-21"); d.record(78);
  assert.deepEqual(Object.keys(d.data().days).sort(), ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"]);
  assert.equal(d.data().days["2026-11-18"].best, 79);
  d.stop();
});

test("a clock set far ahead keeps the real history, and the window still prunes", () => {
  let now = "2026-11-20T12:00:00";
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } };
  const { d } = load({ Date: FakeDate });
  d.open("2026-08-01"); d.record(80);   // older than the window once the 20th is played
  d.open("2026-11-19"); d.record(80);
  d.open("2026-11-20"); d.record(80);
  assert.equal(d.data().days["2026-08-01"], undefined, "a real day out of the window is pruned");
  now = "2027-03-01T12:00:00";   // 101 days ahead
  d.open("2027-03-01"); d.record(80);
  for (const day of ["2026-11-19", "2026-11-20", "2027-03-01"]) assert.ok(d.data().days[day], day + " kept");
  now = "2026-11-21T12:00:00";
  d.open("2026-11-21"); d.record(80);
  for (const day of ["2026-11-19", "2026-11-20", "2026-11-21"]) assert.ok(d.data().days[day], day + " kept after the clock is back");
  d.stop();
});

test("record() persists its returned entry before notifying streak badges", () => {
  const { d, G, ctx } = load();
  const day = "2026-09-03", events = [];
  let persisted;
  G.store.set = (key, value) => {
    events.push("store");
    assert.equal(key, "daily.v1");
    persisted = value;
  };
  ctx.Badges = { onStreak(count) {
    events.push("badge");
    assert.equal(count, 1);
    assert.equal(persisted.days[day].best, 81.345);
    assert.equal(persisted.days[day].classes.standard.best, 81.345);
    assert.equal(persisted.streak.last, day);
  } };
  d.select(day);
  const entry = d.record(81.3454, "standard");
  assert.deepEqual(events, ["store", "badge"]);
  assert.equal(entry, persisted.days[day], "return the exact entry supplied to persistence");
});

test("a lap on an OLDER day's plan never resets or rewinds the streak", () => {
  // A tab left on yesterday's plan past UTC midnight, today already played in
  // another tab: the stale lap set count 1 and moved `last` back a day (bug hunt 2026-10-05 G8).
  const { d } = load();
  for (const day of ["2026-10-03", "2026-10-04", "2026-10-05"]) { d.open(day); d.record(70); }
  assert.deepEqual(host(d.data().streak), { count: 3, last: "2026-10-05" });
  d.open("2026-10-04"); d.record(69);
  assert.deepEqual(host(d.data().streak), { count: 3, last: "2026-10-05" }, "the streak stands");
  assert.equal(d.data().days["2026-10-04"].best, 69, "the older day's lap still counts for that day");
});

test("yesterday's first lap in another tab can join two streaks without moving the last day", () => {
  const { D, d, G, ctx } = load();
  const other = D.create(G, { ttDistance: 4 }), counts = [];
  ctx.Badges = { onStreak: n => counts.push(n) };
  for (let i = 1; i <= 5; i++) { d.open("2026-09-0" + i); d.record(80); }
  other.open("2026-09-06");
  d.open("2026-09-07"); d.record(80);
  assert.equal(d.data().streak.count, 1);
  other.record(79);
  assert.deepEqual(host(d.data().streak), { last: "2026-09-07", count: 7 });
  assert.equal(counts.at(-1), 7);
  assert.equal(d.shareResult().streak, 7);
  other.record(78);
  assert.equal(d.data().streak.count, 7);
  d.open("2026-09-08"); d.record(80);
  assert.equal(d.data().streak.count, 8);
});

test("share card and share text report the same streak before today's lap is recorded", () => {
  const { d, ctx } = load();
  let cardStreak;
  ctx.ShareCardData = { fromDaily: (_p, _e, _m, streak) => { cardStreak = streak; return {}; } };
  d.open("2026-09-02"); d.record(80);
  d.open("2026-09-03");
  const result = d.shareResult();
  const c = d.card(null);
  assert.equal(result.streak, 1);
  assert.equal(cardStreak, 1);
  assert.match(c.text, /STREAK 1/);
  assert.match(d.shareText(null), /STREAK 1/);
});

test("liveStreak() is the streak as it stands today: a chain whose last lap is older than yesterday reads 0", () => {
  const { d } = load();
  const today = d.dayKey(), y = new Date(today + "T00:00:00Z");
  const ago = (n) => { const t = new Date(y); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
  assert.equal(d.liveStreak(), 0, "no laps, no streak");
  d.open(ago(3)); d.record(80); d.open(ago(2)); d.record(80);
  assert.equal(d.data().streak.count, 2, "the stored count still says 2…");
  assert.equal(d.liveStreak(), 0, "…but a missed yesterday has already broken it (the title read STREAK 2)");
  d.open(ago(1)); d.record(80);
  assert.equal(d.liveStreak(), 3, "a lap yesterday keeps it alive today");
  d.open(today); d.record(80);
  assert.equal(d.liveStreak(), 4);
  d.stop();
});

test("record() keeps a 60-day window of history; the streak is untouched", () => {
  // The per-day history is write-only (every reader asks for today), so it must
  // not grow ~680 chars a day for ever.
  const { d } = load();
  d.open("2026-01-01"); d.record(90);
  d.open("2026-03-01"); d.record(90);    // 59 days later: still inside the window
  assert.ok(d.data().days["2026-01-01"], "a day inside the window was dropped");
  // #5943: the window counts from the EARLIER of the lap's day and the newest stored day, so a lap on the 3rd
  // (61 days on) still keeps the 1st, which is 59 days before the newest stored day (Mar 1).
  d.open("2026-03-03"); d.record(90);
  assert.ok(d.data().days["2026-01-01"], "the window counts from the newest stored day, not the device's");
  assert.deepEqual(host(d.data().streak), { count: 1, last: "2026-03-03" });
  d.open("2026-03-04"); d.record(90);    // now counted from Mar 3: Jan 1 is 61 days out
  assert.deepEqual(Object.keys(d.data().days).sort(), ["2026-03-01", "2026-03-03", "2026-03-04"]);
  assert.deepEqual(host(d.data().streak), { count: 2, last: "2026-03-04" });
});

test("the share line names the day, circuit, best, medal and streak", () => {
  const { d } = load();
  d.open("2026-09-03"); d.record(81.345); d.record(81.1);
  const p = d.current();
  assert.equal(d.shareText("gold"), "APEX 26 DAILY 2026-09-03 · " + p.trackName + " · 81.100 · GOLD · STREAK 1");
  assert.equal(d.shareText(null), "APEX 26 DAILY 2026-09-03 · " + p.trackName + " · 81.100 · STREAK 1");
  const fresh = load();
  fresh.d.open("2026-09-03");
  assert.equal(fresh.d.shareText(null), "APEX 26 DAILY 2026-09-03 · " + p.trackName + " · NO LAP");
});

test("a damaged save normalises instead of throwing", () => {
  const { d, stored } = load();
  stored.set("daily.v1", JSON.stringify({ days: 5, streak: "x" }));
  assert.deepEqual(host(d.data()), { days: {}, streak: { count: 0, last: null } });
  stored.set("daily.v1", "[]");
  assert.deepEqual(host(d.data().streak), { count: 0, last: null });
});

test("another tab's challenge PB survives a lap before the storage event arrives", () => {
  for (const variant of [undefined, "evening", "weekly"]) {
    const disk = new Map();
    let blocked = false;
    function tab() {
      const { ctx, G, D } = load();
      ctx.localStorage = {
        getItem: key => disk.get(key) ?? null,
        setItem(key, value) {
          if (blocked) throw new Error("quota");
          disk.set(key, value);
        },
      };
      seedStore(ctx);
      G.store = ctx.GameStore.store;
      const run = D.create(G, { ttDistance: 4 });
      run.select("2026-09-03", "open", variant);
      return run;
    }
    const a = tab(), b = tab();
    a.record(90, "dry");
    b.record(80, "wet");
    const row = a.record(86, "dry");
    assert.deepEqual(host(row), { best: 80, laps: 3, classes: {
      dry: { best: 86, laps: 2 }, wet: { best: 80, laps: 1 },
    } });
    assert.equal(tab().shareResult().best, 80);
    blocked = true;
    a.record(75, "dry");
    blocked = false;
    assert.equal(a.record(85, "dry").best, 75, "retain the faster session-only lap");
    assert.equal(tab().shareResult().best, 75);
  }
});

test("an invalid saved best cannot block the next valid lap or appear in a shared result", () => {
  for (const [variant, key] of [[undefined, "daily.v1"], ["evening", "evening.v1"], ["weekly", "weekly.v1"]]) {
    const { d, G, stored } = load();
    const { day } = d.select("2026-12-28", "open", variant);
    for (const best of [0, -1, "72"]) {
      stored.set(key, JSON.stringify({ days: { [day]: { best, laps: 3, classes: { open: { best, laps: 1 } } } } }));
      G.records = { key: () => "open" };
      assert.equal(d.shareResult().best, undefined);
      assert.ok(d.shareText().includes("NO LAP"));
      const row = d.record(82.345, "open");
      assert.equal(row.best, 82.345);
      assert.equal(row.laps, 4);
      assert.deepEqual(host(row.classes.open), { best: 82.345, laps: 2 });
      assert.equal(d.shareResult().best, 82.345);
    }
  }
});

test("Daily, Evening and Weekly recover lap rows and compare the raw time before rounding", () => {
  for (const [variant, storeKey] of [[undefined, "daily.v1"], ["evening", "evening.v1"], ["weekly", "weekly.v1"]]) {
    const { d, G, stored } = load();
    const { day } = d.select("2026-12-28", "open", variant);
    const writes = [];
    const save = G.store.set;
    G.store.set = (key, data) => { writes.push(key); save(key, data); };
    const seed = (row) => stored.set(storeKey, JSON.stringify({ days: { [day]: row } }));

    seed([]);
    assert.deepEqual(host(d.record(82.3454, "open")), {
      best: 82.345, laps: 1, classes: { open: { best: 82.345, laps: 1 } },
    });

    seed({ best: 80.0002, laps: "2", classes: { open: { best: 81.9999, laps: [] }, broken: [] } });
    assert.deepEqual(host(d.record(80.0004, "open")), {
      best: 80.0002, laps: 1, classes: { open: { best: 80, laps: 1 }, broken: [] },
    }, "a slower raw lap cannot replace the overall PB even if it rounds below it");
    assert.deepEqual(host(d.record(82.5432, "broken")).classes.broken, { best: 82.543, laps: 1 });

    seed({ best: 81.9999, laps: 2, classes: { open: { best: 81.9999, laps: 1 } } });
    assert.deepEqual(host(d.record(81.9998, "open")), {
      best: 82, laps: 3, classes: { open: { best: 82, laps: 2 } },
    }, "an improving raw lap still updates the stored PB when its rounded value is higher");
    assert.deepEqual(writes, Array(4).fill(storeKey), "write exactly once per completed lap");
  }
});

test("an array-shaped day history recovers and persists the next completed lap", () => {
  const { D, d, G, stored } = load();
  const day = "2026-10-16";
  stored.set("daily.v1", JSON.stringify({ days: [], streak: { count: 0, last: null } }));
  d.select(day, "open");
  d.record(81.345);

  const saved = JSON.parse(stored.get("daily.v1"));
  assert.equal(Array.isArray(saved.days), false, "date-keyed entries must survive JSON serialization");
  assert.deepEqual(saved.days[day], { best: 81.345, laps: 1 });
  const reloaded = D.create(G, { ttDistance: 4 });
  reloaded.select(day, "open");
  assert.equal(reloaded.shareText(null), "APEX 26 DAILY " + day + " · " + reloaded.current().trackName
    + " · 81.345 · STREAK 1");
  reloaded.record(82);
  assert.deepEqual(JSON.parse(stored.get("daily.v1")).days[day], { best: 81.345, laps: 2 });
});

test("with no medal passed, the share line carries TODAY's — from today's best, not the stored ghost's", () => {
  // results-sheet.js passed Ghost.medal(), whose records context has no day in
  // it: a later Daily on the same circuit and conditions read another day's GOLD
  // next to today's slower lap. Today's best against the reference pole decides.
  const { G } = load();
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    Tracks: { LIST: [{ id: "spa", name: "SPA" }], SEASON: [{ id: "spa", name: "SPA" }] },
    Quali: { medalFor: (t, pole) => (t <= pole ? "gold" : t <= pole * 1.03 ? "silver" : null) },
  });
  seedLog(ctx); seedHash32(ctx);
  ensureM4(ctx);
  ensureGameModes(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/daily-challenge.js"), "utf8"), ctx, { filename: absSrc("js/race/daily-challenge.js") });
  const d = vm.runInContext("DailyChallenge", ctx).create({ ...G, referencePole: (k) => (k === "medal" ? 82 : NaN) }, { ttDistance: 4 });
  d.open("2026-09-03");
  d.record(84);                                   // within 3 % of pole: silver
  assert.match(d.shareText(), / · SILVER( · |$)/);
  d.record(81.5);                                 // beats the pole: gold
  assert.match(d.shareText(), / · GOLD( · |$)/);
  assert.doesNotMatch(d.shareText(null), /GOLD|SILVER/, "an explicit null still means no medal");
  const src = readFileSync(join(ROOT, "js/ui/results-sheet.js"), "utf8");
  assert.doesNotMatch(src, /shareText\(Ghost\.medal\(\)\)/, "the results sheet no longer passes the ghost's medal");
});

test("stop() resumes the sim stream where the Daily found it (G.simSeed(seed, stream)), not at the seed's start", () => {
  const { d, G } = load();
  // The real contract (js/game.js simSeed): setting the seed restarts the stream; (v, n) resumes it at n; (undefined, true) reads it.
  let seed = 777, stream = 123456;
  G.simSeed = (v, st) => {
    if (v !== undefined) { seed = v; stream = typeof st === "number" ? st : v; }
    return st === true ? stream : seed;
  };
  Object.defineProperty(G, "seed", { get: () => seed, set: (v) => G.simSeed(v) });
  d.select("2026-09-03");
  assert.notEqual(seed, 777, "precondition: the Daily took the seed over");
  assert.equal(stream, seed, "...restarting the stream at the day's seed");
  d.stop();
  assert.equal(seed, 777);
  assert.equal(stream, 123456, "the stream is back where race 1 left it");
});

// ShareCard.extension from the real module, so the daily stubs name files the way the game does.
const realExtension = (() => {
  const sb = vm.createContext({ Object, Array, String, Number, Math, Promise, setTimeout, clearTimeout });
  vm.runInContext(readFileSync(join(ROOT, "js/share/share-card.js"), "utf8"), sb, { filename: absSrc("js/share/share-card.js") });
  return vm.runInContext("ShareCard", sb).extension;
})();

// #5821: the share-card stack rides LAZY_RESULTS_SHEET (off the boot wall). Daily shareCard() loads that
// group through GameResults.ensureLoaded before painting, instead of throwing "unavailable" at the title.
test("shareCard() loads the lazy share-card group before rendering, and the stack is off the boot wall", async () => {
  const { d, ctx } = load();
  const delivered = [];
  let loads = 0;
  ctx.GameResults = { ensureLoaded: () => {
    loads++;
    ctx.ShareCardData = { fromDaily: () => ({ link: null }) };
    ctx.ShareCard = { render: () => Promise.resolve({ type: "image/png" }), extension: realExtension, deliver: (blob, name) => { delivered.push(name); return Promise.resolve("shared"); } };
    return Promise.resolve(true);
  } };
  assert.equal(await d.shareCard("gold"), "shared");
  assert.equal(loads, 1, "the results-sheet group was loaded once");
  assert.equal(delivered[0].startsWith("apex26-daily-"), true, delivered[0]);
  await d.shareCard("gold");
  assert.equal(loads, 1, "a second share does not reload");
  const manifest = (await import("../../tools/manifest.cjs")).default;
  const { eagerScriptsOf } = await import("../../tools/check/boot-wall.mjs");
  const lazy = new Set(manifest.LAZY_RESULTS_SHEET), wall = new Set(eagerScriptsOf(readFileSync(join(ROOT, "index.html"), "utf8")));
  for (const f of ["js/share/share-card-data.js", "js/share/share-card-layout.js", "js/share/share-card.js"]) {
    assert.equal(lazy.has(f), true, f + " rides LAZY_RESULTS_SHEET");
    assert.equal(wall.has(f), false, f + " has no boot <script> tag");
  }
});

// #7923 row 8. The preview sheet passes retry: true and treats "blocked" as "Tap SHARE again".
test("shareCard passes retry and reports a blocked Web Share (#7923)", async () => {
  const { d, ctx } = load();
  const delivered = [];
  ctx.ShareCardData = { fromDaily: () => ({ link: "https://example.test/daily" }) };
  ctx.ShareCard = {
    render: () => Promise.resolve({ type: "image/png" }),
    extension: realExtension,
    deliver: (_blob, name, opts) => { delivered.push({ name, opts }); return Promise.resolve("blocked"); },
  };
  assert.equal(await d.shareCard("gold"), "blocked");
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].opts.retry, true);
  assert.equal(delivered[0].opts.title, "APEX 26 DAILY");
  assert.equal(delivered[0].opts.url, "https://example.test/daily");
  assert.equal(delivered[0].opts.text.split(" · ").at(-1), "GOLD");
  assert.equal(delivered[0].name.slice(0, 12), "apex26-daily");
});

// #12544: ShareCard.render re-encodes a card over its byte budget as JPEG; the daily card must
// then be delivered under a .jpg name, not the hard-coded .png it used to carry.
test("shareCard names the file by the rendered blob's type: JPEG → .jpg, PNG → .png (#12544)", async () => {
  for (const [type, ext] of [["image/jpeg", ".jpg"], ["image/png", ".png"]]) {
    const { d, ctx } = load();
    const names = [];
    ctx.ShareCardData = { fromDaily: () => ({ link: null }) };
    ctx.ShareCard = {
      render: () => Promise.resolve(new Blob([new Uint8Array(4)], { type })),
      extension: realExtension,
      deliver: (_blob, name) => { names.push(name); return Promise.resolve("shared"); },
    };
    assert.equal(await d.shareCard("gold"), "shared");
    assert.equal(names.length, 1);
    assert.equal(names[0].startsWith("apex26-daily-"), true, names[0]);
    assert.equal(names[0].endsWith(ext), true, type + " → " + names[0]);
  }
});

// #8619 PIN, captured on tip 4802e27d before the Evening Run landed: the daily plan and its
// daily.v1 record must stay byte-identical whatever variants ride beside them.
test("the daily plan and its daily.v1 record are pinned byte for byte (#8619)", () => {
  const { D, d, stored } = load();
  assert.equal(JSON.stringify(["2026-09-03", "2026-12-04", "2027-01-01"].map((day) => D.plan(day))),
    '[{"day":"2026-09-03","trackId":"spa","trackName":"SPA","weather":"fog","tod":"default","seed":1665499505},'
    + '{"day":"2026-12-04","trackId":"monaco","trackName":"MONACO","weather":"fog","tod":"dawn","seed":1944661324},'
    + '{"day":"2027-01-01","trackId":"melbourne","trackName":"MELBOURNE","weather":"fog","tod":"night","seed":3763029321}]');
  d.open("2026-09-03"); d.record(90.1234, "ctx-a"); d.record(88.5);
  d.open("2026-09-04"); d.record(70);
  assert.equal(stored.get("daily.v1"), '{"days":{"2026-09-03":{"best":88.5,"laps":2,"classes":{"ctx-a":{"best":90.123,"laps":1}}},'
    + '"2026-09-04":{"best":70,"laps":1}},"streak":{"count":2,"last":"2026-09-04"}}');
});

// EVENING RUN (#8619): eveningPlan(day) is the day's circuit and weather at dusk or night over a
// shorter run, its own seed and its own store (evening.v1); the pin above holds the Daily still.
const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));

test("the evening plan is a pure function of the day and always after dark", () => {
  const { D } = load();
  assert.equal(JSON.stringify(D.eveningPlan("2026-12-04")), JSON.stringify(D.eveningPlan("2026-12-04")));
  const tods = new Set();
  for (const day of days(120)) {
    const e = D.eveningPlan(day), p = D.plan(day);
    assert.ok(e.tod === "dusk" || e.tod === "night", day + " " + e.tod);
    tods.add(e.tod);
    assert.equal(e.evening, true);
    assert.equal(e.trackId, p.trackId, "the day's circuit");
    assert.equal(e.weather, p.weather, "the day's weather");
    assert.ok(e.laps > 0 && e.laps < 4, "shorter than the Daily's four-lap run");
    assert.ok(Number.isInteger(e.seed) && e.seed > 0 && e.seed !== p.seed, "its own seed");
  }
  assert.deepEqual([...tods].sort(), ["dusk", "night"], "both evening times appear across days");
});

test("select(day, mode, 'evening') stages the evening run without touching the Daily", () => {
  const { D, d, G } = load();
  const e = d.select("2026-12-04", "open", "evening");
  assert.equal(e.evening, true);
  assert.equal(G.timeTrial, true);
  assert.equal(G.trackIdx, ["bahrain", "jeddah", "melbourne", "suzuka", "monaco", "montreal", "monza", "spa"].indexOf(e.trackId));
  assert.equal(G.raceTimeOfDay, e.tod);
  assert.equal(G.raceLaps, e.laps, "the shorter run");
  assert.equal(G.seed, e.seed);
  d.stop();
  d.select("2026-12-04", "open");
  assert.equal(G.raceLaps, 4, "the plain Daily keeps the time-trial distance");
  assert.equal(G.raceTimeOfDay, D.plan("2026-12-04").tod);
});

test("an evening lap records its own best in evening.v1; daily.v1 and the Daily streak badge stay put", () => {
  const { D, d, stored, ctx } = load();
  const streaks = [];
  ctx.Badges = { onStreak: (n) => streaks.push(n) };
  d.open("2026-12-04"); d.record(80);
  const daily = stored.get("daily.v1");
  assert.deepEqual(streaks, [1]);
  d.select("2026-12-04", "open", "evening"); d.record(75.5); d.record(74.25);
  assert.equal(stored.get("daily.v1"), daily, "the Daily's record is byte-identical");
  assert.deepEqual(streaks, [1], "an evening lap does not drive the Daily streak badge");
  const ev = JSON.parse(stored.get(D.EVENING_KEY));
  assert.equal(ev.days["2026-12-04"].best, 74.25);
  assert.equal(ev.days["2026-12-04"].laps, 2);
  assert.equal(d.data(D.EVENING_KEY).days["2026-12-04"].best, 74.25);
  assert.equal(d.data().days["2026-12-04"].best, 80);
});

test("the evening share line names the run, never the Daily or its streak", () => {
  const { d } = load();
  d.open("2026-12-04"); d.record(80);
  d.select("2026-12-04", "open", "evening"); d.record(74.25);
  const line = d.shareText(null);
  assert.equal(line, "APEX 26 EVENING RUN 2026-12-04 · " + d.current().trackName.toUpperCase() + " · 74.250");
  assert.equal(d.shareResult().best, 74.25);
  assert.equal(d.shareResult().streak, 0);
  assert.equal(d.shareResult().evening, true, "marked, so ShareCode refuses a daily code for it");
});

// WEEKLY CUP (#8619): one plan per ISO week (weekly:<yyyy>-W<ww>), the same for every player, a
// different plan on the next week, and not that week's Daily or Evening Run. Its best lives in weekly.v1.
const eventOf = (p) => [p.trackId, p.weather, p.tod, p.seed].join("|");

test("every player gets the same weekly plan, and the ISO week key follows the local calendar", () => {
  const a = load(), b = load();
  assert.equal(a.D.weekKey(new Date(2026, 0, 1)), "2026-W01", "Thursday 1 Jan 2026 is week 1");
  assert.equal(a.D.weekKey(new Date(2025, 11, 29)), "2026-W01", "the Monday of that week");
  assert.equal(a.D.weekKey(new Date(2025, 11, 28)), "2025-W52", "the Sunday before is the previous ISO year");
  assert.equal(a.D.weekKey(new Date(2026, 11, 27)), "2026-W52");
  assert.equal(a.D.weekKey(new Date(2026, 11, 28)), "2026-W53");
  assert.equal(a.D.weekKey(new Date(2027, 0, 3)), "2026-W53", "Sunday 3 Jan 2027 is still week 53");
  assert.equal(a.D.weekKey(new Date(2027, 0, 4)), "2027-W01");
  const week = "2026-W49";
  assert.equal(JSON.stringify(a.D.weeklyPlan(week)), JSON.stringify(b.D.weeklyPlan(week)));
  assert.equal(JSON.stringify(a.D.weeklyPlan("2026-12-04")), JSON.stringify(a.D.weeklyPlan(a.D.weekKey(new Date(2026, 11, 4)))));
  const p = a.D.weeklyPlan(week);
  assert.equal(p.weekly, true);
  assert.equal(p.week, week);
  assert.equal(p.day, week);
  assert.ok(Number.isInteger(p.seed) && p.seed > 0);
  assert.ok(["dry", "overcast", "wet", "rain", "fog"].includes(p.weather));
  assert.ok(["default", "dawn", "day", "dusk", "night"].includes(p.tod));
});

test("the weekly plan changes at the ISO-week boundary and differs from that week's daily and evening plans", () => {
  const { D } = load();
  const sun = "2026-12-27", mon = "2026-12-28";
  assert.notEqual(D.weekKey(new Date(2026, 11, 27)), D.weekKey(new Date(2026, 11, 28)));
  const before = D.weeklyPlan(sun), after = D.weeklyPlan(mon);
  assert.notEqual(eventOf(before), eventOf(after), "the next ISO week is a different event");
  assert.equal(eventOf(D.weeklyPlan("2026-12-21")), eventOf(before), "Monday and Sunday of one week");
  assert.equal(eventOf(D.weeklyPlan("2027-01-03")), eventOf(after), "the week runs through the next Sunday");
  for (const day of ["2026-12-28", "2026-12-31", "2027-01-01", "2027-01-03"]) {
    assert.notEqual(eventOf(after), eventOf(D.plan(day)), day + " daily");
    assert.notEqual(eventOf(after), eventOf(D.eveningPlan(day)), day + " evening");
  }
});

test("select(day, mode, 'weekly') stages the cup and a lap records in weekly.v1 only", () => {
  const { D, d, G, stored, ctx } = load();
  const streaks = [];
  ctx.Badges = { onStreak: (n) => streaks.push(n) };
  d.open("2026-12-04"); d.record(80);
  const daily = stored.get("daily.v1");
  assert.deepEqual(streaks, [1]);
  const p = d.select("2026-12-28", "open", "weekly");
  assert.equal(p.weekly, true);
  assert.equal(p.week, "2026-W53");
  assert.equal(G.timeTrial, true);
  assert.equal(G.trackIdx, ["bahrain", "jeddah", "melbourne", "suzuka", "monaco", "montreal", "monza", "spa"].indexOf(p.trackId));
  assert.equal(G.raceWeather, p.weather);
  assert.equal(G.raceTimeOfDay, p.tod);
  assert.equal(G.raceLaps, 4, "the cup uses the time-trial distance");
  assert.equal(G.seed, p.seed);
  d.record(75.5, "ctx-a"); d.record(74.25, "ctx-a");
  assert.equal(stored.get("daily.v1"), daily, "the Daily's record is byte-identical");
  assert.equal(stored.get(D.EVENING_KEY), undefined, "the Evening Run store is untouched");
  assert.deepEqual(streaks, [1], "a weekly lap does not drive the Daily streak badge");
  const cup = JSON.parse(stored.get(D.WEEKLY_KEY));
  assert.equal(cup.days["2026-W53"].best, 74.25);
  assert.equal(cup.days["2026-W53"].laps, 2);
  assert.equal(cup.days["2026-W53"].classes["ctx-a"].best, 74.25);
  assert.equal(d.data(D.WEEKLY_KEY).days["2026-W53"].best, 74.25);
  assert.equal(d.data().days["2026-12-04"].best, 80);
  const line = d.shareText(null);
  assert.equal(line, "APEX 26 WEEKLY CUP 2026-W53 · " + p.trackName.toUpperCase() + " · 74.250");
  assert.equal(d.shareResult().best, 74.25);
  assert.equal(d.shareResult().streak, 0);
  assert.equal(d.shareResult().weekly, true, "marked, so ShareCode refuses a daily code for it");
});

test("weekly history keeps a window of weeks and drops a week older than that window", () => {
  const { D, d, stored } = load();
  d.select("2020-01-06", "open", "weekly"); d.record(90);
  d.select("2026-09-28", "open", "weekly"); d.record(80);
  d.select("2026-10-05", "open", "weekly"); d.record(70);
  const days = JSON.parse(stored.get(D.WEEKLY_KEY)).days;
  assert.equal(days["2020-W02"], undefined, "a week behind the window is gone");
  assert.equal(days["2026-W40"].best, 80);
  assert.equal(days["2026-W41"].best, 70);
  assert.equal(stored.get("daily.v1"), undefined);
});

test("a delayed lap targets the captured challenge even after switching or stopping", () => {
  for (const [variant, key] of [[undefined, "daily.v1"], ["evening", "evening.v1"], ["weekly", "weekly.v1"]]) {
    const { d, stored } = load();
    const plan = d.select("2026-12-28", "open", variant);
    d.select("2026-12-29", "open");
    d.stop();
    stored.set(key, "[]");
    assert.equal(d.record(81, "wet", plan).best, 81);
    assert.deepEqual(Object.keys(JSON.parse(stored.get(key)).days), [plan.week || plan.day]);
    assert.equal(d.record(82, "wet"), null);
  }
});

