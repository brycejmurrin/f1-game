/* race-settings-vm.test.mjs — RACE SETTINGS lap ladder as BEHAVIOUR in the
 * game-vm harness (tools/lib/game-vm.cjs runs the real game.js on an inert DOM).
 *
 * FULL moves with the circuit (def.gpLaps, derived from the GP distance or the
 * def's override: Monaco 78, Spa 44, Silverstone 52), so a lap count picked on
 * one circuit can sit OFF the ladder on the next — above full (78 at Spa) or BELOW it (52 (FULL) at
 * Monaco). The old clamp only handled "above": a Silverstone full race opened
 * Monaco's sheet with no LAPS chip lit (setup-screens audit 2026-09-02, finding
 * 11). Outside a championship an off-ladder value snaps to this circuit's FULL —
 * a full race stays a full race. A CHAMPIONSHIP's format distance (SEASON SETUP's
 * 57 LAPS) is the exception: it is CLAMPED to a shorter circuit's FULL and keeps
 * its own chip below FULL, never raised (ed11e6108, 74fe2d599 — it became FULL at
 * Monaco).
 *
 * Run: node --test tests/unit/race-settings-vm.test.mjs   (npm run test:game-vm)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { symbolSource } from "../helpers/game-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import vm from "node:vm";
import { screensStub } from "../helpers/screens-stub.mjs";

const require = createRequire(import.meta.url);
const { createGame, settle, loadJs } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

const tracks = () => (g.sandbox && g.sandbox.Tracks) || (g.ctx && g.ctx.Tracks);
const idx = (id) => tracks().LIST.findIndex((t) => t.id === id);
const full = (id) => tracks().LIST[idx(id)].gpLaps;
// openRaceSettings() runs buildRaceSettings() on the inert DOM; the state it
// leaves in G.raceLaps is the assertion, the chips are not. In a room, the
// host's choice is authoritative. Solo sessions initialize on first entry and
// preserve edits while backing through the picker or garage.
function open(trackId, room = true) {
  g.made.RaceSettings.setNetRoom(room);
  try { g.G.trackIdx = idx(trackId); g.G.openRaceSettings("select"); return g.G.raceLaps; }
  finally { g.made.RaceSettings.setNetRoom(false); }
}

test("FULL is the circuit's own distance and differs between circuits", () => {
  assert.ok(full("monaco") > full("spa"), `monaco ${full("monaco")} > spa ${full("spa")}`);
  assert.ok(full("silverstone") < full("monaco"), `silverstone ${full("silverstone")} < monaco ${full("monaco")}`);
});

test("TIME OF DAY names what DEFAULT resolves to on the picked circuit, and still stores \"default\" (#16156)", () => {
  const doc = g.sandbox.document, row = doc.getElementById("rs-time"), sel = doc.createElement("select");
  row.appendChild(sel);   // the inert DOM indexes the shell's ids without nesting them
  const was = g.G.raceTimeOfDay, at = g.G.trackIdx, tt = g.G.timeTrial;
  try {
    g.G.raceTimeOfDay = "default";
    assert.ok(tracks().LIST.some((t) => t.night) && tracks().LIST.some((t) => !t.night));
    // The picker runs ahead of the built world, so the label must follow the pick.
    tracks().LIST.forEach((t, i) => {
      g.G.trackIdx = i; g.made.RaceSettings.buildRaceSettings();
      assert.equal(sel.children[0].textContent, t.night ? "DEFAULT (NIGHT)" : "DEFAULT (DAY)", t.id);
      assert.equal(sel.children[0].value, "default", t.id);
    });
    assert.deepEqual([...sel.children].slice(1, 5).map((o) => o.textContent), ["DAWN", "DAY", "DUSK", "NIGHT"]);
    assert.equal(sel.value, "default");
    assert.equal(g.G.raceTimeOfDay, "default");
    const ids = () => { g.made.RaceSettings.buildRaceSettings(); return sel.children.map((o) => o.value); };
    assert.equal(g.G.flow, "gp"); assert.equal(ids().at(-1), "sunset", "a solo GP keeps SUNSET → NIGHT");
    g.G.timeTrial = true; assert.equal(ids().includes("sunset"), false, "a time trial has none");
  } finally { row.removeChild(sel); g.G.raceTimeOfDay = was; g.G.trackIdx = at; g.G.timeTrial = tt; }
});

test("a lap count on the ladder survives a circuit change", () => {
  g.G.timeTrial = false; g.G.seasonMode = false;
  g.G.raceLaps = 25;
  assert.equal(open("silverstone"), 25);
  assert.equal(open("monaco"), 25, "25 is on every circuit's ladder");
});

test("a FULL race picked on a shorter circuit is FULL on a longer one (below-full snap)", () => {
  g.G.raceLaps = full("silverstone");
  assert.equal(open("silverstone"), full("silverstone"), "FULL at Silverstone is FULL there");
  assert.equal(open("monaco"), full("monaco"), "…and Monaco's own FULL, not an unlit ladder");
});

test("a FULL race picked on a longer circuit is FULL on a shorter one (above-full snap)", () => {
  g.G.raceLaps = full("monaco");
  assert.equal(open("monaco"), full("monaco"));
  assert.equal(open("spa"), full("spa"));
});

test("time trial keeps its own ladder and never snaps to a grand prix distance", () => {
  g.G.timeTrial = true;
  g.G.raceLaps = 4;
  assert.equal(open("monaco"), 4, "TT default 4 stays lit");
  g.G.timeTrial = false;
});

test("solo setup initializes once per track and preserves a draft on re-entry", () => {
  g.G.raceLaps = full("monaco");
  assert.equal(open("spa", false), 3, "the solo flow's default (GAME_LAPS) — a preselection, not a carry-over");
  g.G.raceLaps = 10;
  g.G.raceWeather = "rain";
  g.G.raceTimeOfDay = "night";
  assert.equal(open("spa", false), 10, "Back → settings preserves the pending lap choice");
  assert.equal(g.G.raceWeather, "rain");
  assert.equal(g.G.raceTimeOfDay, "night");
  assert.equal(open("monza", false), 3, "changing circuit starts a new draft");
});

test("REMEMBER LAST RACE SETUP: a stored raceDraft opens the next solo circuit in the live game", () => {
  const G = g.G;
  G.timeTrial = false; G.seasonMode = false;
  try {
    G.store.set("raceDraft", { laps: "10", weather: "rain", tod: "night", mixed: true });
    assert.equal(open("spa", false), 10, "the remembered rung, not GAME_LAPS");
    assert.equal(G.raceWeather, "rain");
    assert.equal(G.raceTimeOfDay, "night");
    assert.equal(G.raceChangeable, true, "MIXED is carried to G.raceChangeable");
    G.store.set("raceDraft", { laps: "FULL", weather: "fog", tod: "dusk", mixed: false });
    assert.equal(open("monaco", false), full("monaco"), "FULL is this circuit's own FULL");
    assert.equal(G.raceWeather, "fog");
    assert.equal(G.raceChangeable, false);
    for (const [id, laps] of [["mont_tremblant", 90], ["watkins_glen", 59], ["dijon", 80]]) {
      assert.equal(open(id, false), laps, `${id}: remembered FULL uses the represented race distance`);
    }
  } finally {
    G.store.rawDel("raceDraft");
    G.raceChangeable = false; G.wxArcPlan = null;
  }
  assert.equal(open("monza", false), 3, "no draft stored: the default 3 again");
});

test("#7319 R4: a one-off GP's MIXED weather does not carry into the next season round", () => {
  const G = g.G, sb = g.sandbox || g.ctx;
  const flow0 = G.flow, season0 = G.season;
  try {
    G.timeTrial = false; G.seasonMode = false; G.flow = "gp";
    G.store.set("raceDraft", { laps: "3", weather: "dry", tod: "default", mixed: true });
    open("spa", false);
    assert.equal(G.raceChangeable, true, "the one-off GP is MIXED");
    assert.ok(G.wxArcPlan, "…with a derived weather plan");
    G.flow = "season"; G.season = sb.SeasonCal.load();
    G.trackIdx = sb.SeasonCal.trackIndex(G.season.round || 0); G.openRaceSettings("select");
    assert.equal(G.raceChangeable, false, "the season round stages its own (stable) conditions");
    assert.equal(G.wxArcPlan, null, "no leftover changeable plan");
    G.raceChangeable = true;
    G.openRaceSettings("select");
    assert.equal(G.raceChangeable, true, "a MIXED pick for this round survives re-opening the same round's sheet");
  } finally {
    G.store.rawDel("raceDraft");
    G.flow = flow0; G.season = season0; G.raceChangeable = false; G.wxArcPlan = null;
  }
});

function RaceSettingsPure() {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(new URL("../../js/race/weather-arc.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/race/weather-arc.js") });   // WeatherArc.IDS (#7883 R5)
  vm.runInContext(readFileSync(new URL("../../js/race/race-settings.js", import.meta.url), "utf8").replace(/^const RaceSettings\b/m, "var RaceSettings"), ctx);
  return ctx.RaceSettings;
}

// ── REMEMBER LAST RACE SETUP through the real START handler ─────────────────
// A RaceSettings instance of its own on a mini DOM, so rs-go can be pressed
// without starting a race: startRace/raceIntro are counters. What is asserted is
// the store and G, which is what the next open reads.
// `reuse.ctx`: a context race-settings.js was already loaded into — a second create() of the SAME module on a
// fresh DOM (#11383 P3). Its document and Screens move to the new DOM; nothing is loaded again.
function sheet(o = {}, stepperCapabilities = null, reuse = null) {
  const dom = makeDom();
  const screens = screensStub((id) => dom.document.getElementById(id));
  if (reuse) Object.assign(reuse.ctx, { document: dom.document, Screens: screens });
  const ctx = reuse ? reuse.ctx : vm.createContext({ document: dom.document, Screens: screens, Log: { info() {}, warn() {} }, queueMicrotask, I18n: { t: (_k, _v, d) => d } });
  if (o.beforeCreate) { o.beforeCreate(ctx, dom); delete o.beforeCreate; }
  const dynamicRows = ["rs-aipace", "rs-damage", "rs-wind"];
  if (reuse) { /* loaded once already */ } else if (stepperCapabilities) {
    ctx.window = ctx;
    seedDom(ctx);
    const files = ["js/ui/setting-row.js"];
    if (stepperCapabilities.damage) files.push("js/core/mat4.js", "js/race/damage-handling.js");
    if (stepperCapabilities.wind) files.push("js/race/wind.js");
    for (const file of files) {
      vm.runInContext(readFileSync(new URL("../../" + file, import.meta.url), "utf8"), ctx, { filename: absSrc(file) });
    }
    const body = dom.byId("rs-body");
    for (const id of ["rs-diff", "rs-reliab", "rs-dirty", "rs-line"]) {
      const anchor = dom.document.createElement("div");
      anchor.id = id;
      Object.defineProperty(anchor, "nextSibling", { get: () => body.children[body.children.indexOf(anchor) + 1] || null });
      body.appendChild(anchor);
    }
  }
  if (!reuse) {
    vm.runInContext(readFileSync(new URL("../../js/race/weather-arc.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/race/weather-arc.js") });   // WeatherArc.IDS (#7883 R5)
    vm.runInContext(readFileSync(new URL("../../js/race/race-settings.js", import.meta.url), "utf8").replace(/^const RaceSettings\b/m, "var RaceSettings"), ctx);
  }
  const disk = new Map();
  const store = { get: (k, d) => (disk.has(k) ? JSON.parse(disk.get(k)) : d), set: (k, v) => { disk.set(k, JSON.stringify(v)); return true; } };
  const LIST = [{ id: "spa", gpLaps: 44 }, { id: "monaco", gpLaps: 79 }, { id: "zandvoort", gpLaps: 72 }];
  let starts = 0, qualis = 0;
  const G = {
    flow: "gp", session: "race", trackIdx: 0, season: null, daily: null, netLobby: { roomChanged() {} },
    raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "default", raceChangeable: false, wxArcPlan: null,
    difficulty: "hard", raceGrid: "tier", champGrid: "champ", raceReliability: "off", raceTyreWear: "off",
    raceQuali: false, duel: false, duelLegend: "", soundOn: false, teamIdx: 0, pits: null,
    cautionInfo: () => ({ enabled: false }),
    $: (id) => stepperCapabilities && dynamicRows.includes(id) && !dom.has(id) ? null : dom.byId(id),
    store, GAME_LAPS: 3, TT_LAPS: 4,
    scheduleFlybyTrack() {}, setCautionEnabled() {}, startRace() { starts++; }, buildSelect() {},
    els: { selGo: dom.byId("sel-go") }, openGarage() {},
  };
  Object.assign(G, o);
  const rs = ctx.RaceSettings.create(G, {
    GameAudio: {}, Tracks: { LIST }, SettingRow: ctx.SettingRow || { paint() {}, disable() {}, wire() {} },
    DrivingLine: { mode: () => "off" }, SeasonCal: { formatLaps: (n) => n, quali: () => !!o.champQuali },
    qualiResults: () => null, openQuali() { qualis++; }, enableTilt() {}, getSteerMode: () => "buttons", buildStandings() {},
    raceIntro: (go) => go(),
    raceModel: o.raceModel,
    // game.js's predicate as game.js builds it; G.realRace stands in for the real-race session
    gridFromQuali: () => !!G.raceQuali && G.session !== "tt" && !(G.realRace && G.realRace.status().active),
  });
  rs.wireButtons();
  const at = (id) => { G.trackIdx = LIST.findIndex((t) => t.id === id); rs.openRaceSettings("select"); return G.raceLaps; };
  const start = () => dom.byId("rs-go").onclick();
  return { G, rs, dom, ctx, disk, at, start, starts: () => starts, qualis: () => qualis };
}

test("#14741: in the live game, resetRaceDraft(true) stages a plain time trial in the stored seat and leaves no stale draft", () => {
  const G = g.G, was = ["team", "driver", "trackId"].map((k) => [k, G.store.get(k, null)]);
  try {
    G.store.set("team", 3); G.store.set("driver", 1); G.store.set("trackId", "spa");
    G.timeTrial = false; G.seasonMode = false;
    open("spa", false);
    Object.assign(G, { raceLaps: 20, raceWeather: "rain", raceTimeOfDay: "night", raceChangeable: true, teamIdx: 0, driverIdx: 0 });
    G.timeTrial = true;
    G.resetRaceDraft(true);
    assert.deepEqual([G.raceLaps, G.raceWeather, G.raceTimeOfDay, G.raceChangeable, G.wxArcPlan], [4, "dry", "default", false, null]);
    assert.deepEqual([G.teamIdx, G.driverIdx, G.trackIdx], [3, 1, idx("spa")]);
    G.raceWeather = "rain";   // the drive's own change
    G.openRaceSettings("select");
    assert.equal(G.raceWeather, "dry", "the next sheet on this circuit stages itself");
    G.timeTrial = false;
    assert.equal(open("spa", false), 3, "a GP's own distance, not the test drive's 4");
  } finally {
    G.timeTrial = false;
    for (const [k, v] of was) if (v === null) G.store.rawDel(k); else G.store.set(k, v);
  }
});

test("a second RaceSettings.create on a fresh DOM builds its own ERS SECTOR rows (#11383 P3)", () => {
  // The rows were a module-level array, so the second create()'s ensureErsRows returned early and painted the
  // FIRST sheet's rows, detached from the second DOM. mini-dom does not parse innerHTML: the row's constant
  // skeleton (label, prev, select, next) is stood up by hand.
  const beforeCreate = (ctx, dom) => {
    ctx.EnergyPlan = { plan: () => ["manual", "deploy", "save"], setPlan: () => true, fromStore() {} };
    const mk = dom.document.createElement;
    dom.document.createElement = (tag) => {
      const el = mk(tag);
      Object.defineProperty(el, "innerHTML", { set() {
        const box = mk("div");
        box.append(mk("button"), mk("select"), mk("button"));
        el.append(mk("span"), box);
      } });
      return el;
    };
  };
  const first = sheet({ beforeCreate });
  first.at("spa");
  assert.equal(first.dom.has("rs-ers1"), true, "the first sheet has its rows");
  const second = sheet({ beforeCreate }, null, { ctx: first.ctx });
  second.at("spa");
  for (const i of [1, 2, 3]) {
    assert.equal(second.dom.has("rs-ers" + i), true, `the second sheet has #rs-ers${i}`);
    assert.equal(second.dom.byId("rs-ers" + i).isConnected, true, `#rs-ers${i} sits in the second sheet's tree`);
  }
  assert.notEqual(second.dom.byId("rs-ers1"), first.dom.byId("rs-ers1"), "not the first sheet's row");
});

test("an ERS SECTOR row writes the plan under EnergyPlan.KEY, the key fromStore reads (#11699 R6)", () => {
  // The real EnergyPlan, so a rename of KEY that the writer missed splits persistence here, not silently on a phone.
  const writes = {};
  const beforeCreate = (ctx, dom) => {
    loadJs(ctx, "js/race/energy-plan.js");
    ctx.SettingRow = { paint() {}, disable() {}, wire(id, o) { writes[id] = o.write; } };
    const mk = dom.document.createElement;
    dom.document.createElement = (tag) => {
      const el = mk(tag);
      Object.defineProperty(el, "innerHTML", { set() {
        const box = mk("div");
        box.append(mk("button"), mk("select"), mk("button"));
        el.append(mk("span"), box);
      } });
      return el;
    };
  };
  const h = sheet({ beforeCreate });
  h.at("spa");
  const EP = vm.runInContext("EnergyPlan", h.ctx);
  assert.equal(typeof writes["rs-ers2"], "function", "ERS SECTOR 2 is wired");
  writes["rs-ers2"]("deploy");
  assert.deepEqual([...EP.plan()], ["manual", "deploy", "manual"]);
  assert.deepEqual([...h.G.store.get(EP.KEY, null)], ["manual", "deploy", "manual"], "stored under EnergyPlan.KEY");
  EP.setPlan(EP.NEUTRAL);
  assert.deepEqual([...EP.fromStore(h.G.store)], ["manual", "deploy", "manual"], "and fromStore reads it back");
});

test("AI PACE, DAMAGE and WIND keep their race-sheet positions, names and writes", () => {
  const h = sheet({}, { damage: true, wind: true });
  h.at("spa");
  const rows = h.dom.byId("rs-body").children;
  assert.deepEqual(rows.map(row => row.id), [
    "rs-diff", "rs-aipace", "rs-reliab", "rs-damage", "rs-dirty", "rs-wind", "rs-line",
  ]);
  const cases = [
    ["rs-aipace", "AI PACE", "AI pace mode",
      "SCRIPTED keeps each rival on a fixed target pace from car and driver ratings. CATCH-UP is the old rubber band: cars behind you speed up toward your gap.",
      ["scripted", "catchup"]],
    ["rs-damage", "DAMAGE", "damage mode",
      "DISPLAY shows damage on the HUD only. HANDLING: a broken wing or floor costs your car grip in fast corners, until a pit stop repairs it.",
      ["off", "on"]],
    ["rs-wind", "WIND", "wind",
      "Head and tail wind move top speed by a few km/h and gusts nudge the car sideways. OFF is still air.",
      ["off", "real"]],
  ];
  for (const [id, title, stepLabel, explanation, values] of cases) {
    const row = h.dom.byId(id);
    const [label, controls] = row.children;
    const [prev, select, next] = controls.children;
    const help = row.querySelector(".adv-help");
    assert.equal(row.getAttribute("role"), "group");
    assert.equal(label.textContent, title);
    assert.equal(row.getAttribute("aria-labelledby"), label.id);
    assert.equal(select.getAttribute("aria-labelledby"), label.id);
    assert.equal(select.getAttribute("aria-describedby"), help.id);
    assert.equal(help.textContent, explanation);
    assert.equal(prev.getAttribute("aria-label"), "Previous " + stepLabel);
    assert.equal(next.getAttribute("aria-label"), "Next " + stepLabel);
    assert.deepEqual(select.children.map(option => option.value), values);
    assert.equal(row.hidden, false);
  }
  h.dom.byId("rs-aipace-next").click();
  h.dom.byId("rs-damage-next").click();
  const wind = h.dom.byId("rs-wind-sel");
  wind.value = "off";
  h.dom.dispatch(wind, { type: "change" });
  assert.equal(h.G.aiPace, "catchup");
  assert.equal(h.G.store.get("damageHandling"), true);
  assert.equal(h.G.store.get("wind"), "off");
  h.G.session = "tt";
  h.at("spa");
  assert.equal(rows.length, 7, "reopening does not reinsert the controls");
  assert.equal(h.dom.byId("rs-aipace").hidden, true);
  assert.equal(h.dom.byId("rs-damage").hidden, true);
  assert.equal(h.dom.byId("rs-wind").hidden, false, "wind remains configurable in time trials");
});

test("race settings still gate DAMAGE and WIND when their modules are missing", () => {
  const h = sheet({}, {});
  h.at("spa");
  assert.equal(h.dom.has("rs-damage"), false);
  assert.equal(h.dom.byId("rs-wind").hidden, true);
});

// ── #10320 M3: RACE! reads G.startRace at click time ─────────────────────────
// Menus (select-screen.js) wraps G.startRace to drop the context-loss notice; a
// RaceSettings built BEFORE that wrap kept the raw start, so RACE! skipped it.
test("#10320: RACE! calls a G.startRace wrapped after RaceSettings was built", () => {
  const h = sheet();
  let wrapped = 0;
  const raw = h.G.startRace;
  Object.defineProperty(h.G, "startRace", { configurable: true, enumerable: true, value(...a) { wrapped++; return raw.apply(h.G, a); } });
  h.at("spa");
  h.start();
  assert.equal(wrapped, 1, "the direct GO path goes through the later wrap");
  assert.equal(h.starts(), 1);
});

// ── #6545 D1: GO reads game.js's grid rule, the one startRace() reads ────────
// A Data Hub JUMP IN (a real race) has its own grid and never opens #quali in
// startRace(); race-settings kept a copy of the predicate without that check,
// so GO with the QUALI grid rule opened qualifying for a real race.
test("#6545: GO on a real-race event with the QUALI grid starts the race, not qualifying", () => {
  const live = { active: true };
  const h = sheet({ raceQuali: true, realRace: { status: () => live } });
  h.at("spa");
  assert.equal(h.G.$("rs-go").textContent, "START RACE", "a real race's CTA never offers qualifying");
  h.start();
  assert.equal(h.qualis(), 0, "GO never opens #quali for a real race");
  assert.equal(h.starts(), 1, "GO goes straight to startRace(), as startRace() itself would");
  live.active = false;
  h.at("spa");
  assert.equal(h.G.$("rs-go").textContent, "START QUALIFYING", "the same grid rule outside a real race qualifies first");
  h.start();
  assert.equal(h.qualis(), 1);
  assert.equal(h.starts(), 1);
});

test("#6545: in the live game, a real race's GO and startRace() read one grid predicate", () => {
  const G = g.G, rr = G.realRace, status0 = rr.status;
  G.timeTrial = false; G.seasonMode = false;
  try {
    G.raceGrid = "quali"; G.raceQuali = true;
    rr.status = () => ({ active: true });
    G.trackIdx = idx("monza"); G.openRaceSettings("select");
    assert.equal(G.$("rs-go").textContent, "START RACE", "a real race is not offered qualifying from the sheet");
    rr.status = status0;
    G.openRaceSettings("select");
    assert.equal(G.$("rs-go").textContent, "START QUALIFYING", "the QUALI grid rule qualifies a one-off");
  } finally {
    rr.status = status0; G.raceQuali = false;
  }
});

test("settings search keeps a race draft already staged for this circuit and returns to search", () => {
  const h = sheet({ state: "menu" });
  h.at("spa");
  Object.assign(h.G, { raceLaps: 7, raceWeather: "storm", raceTimeOfDay: "night", raceChangeable: true });
  const before = JSON.stringify([h.G.raceLaps, h.G.raceWeather, h.G.raceTimeOfDay, h.G.raceChangeable, h.G.wxArcPlan]);
  let arrived = 0, returned = 0;
  assert.equal(h.rs.openSettingSearch(() => returned++, () => arrived++), true);
  assert.equal(arrived, 1);
  assert.equal(h.G.$("pmsettings").hidden, true);
  assert.equal(h.G.$("race-settings").hidden, false);
  assert.equal(JSON.stringify([h.G.raceLaps, h.G.raceWeather, h.G.raceTimeOfDay, h.G.raceChangeable, h.G.wxArcPlan]), before);
  assert.equal(h.disk.size, 0, "navigation writes no preferences");
  h.G.$("rs-cancel").onclick();
  assert.equal(returned, 1);
  assert.equal(h.G.$("race-settings").hidden, true);
  assert.equal(h.G.$("pmsettings").hidden, false);
  assert.equal(h.at("monaco"), 3, "ordinary entry on another circuit still stages its normal draft");
});

test("#16069: a settings search on a cold start shows the saved race setup, and GO keeps it", () => {
  const h = sheet({ state: "menu" });
  const saved = { weather: "dry", tod: "dawn", mixed: true, laps: "10" };
  h.G.store.set("raceDraft", saved);
  assert.equal(h.rs.openSettingSearch(() => {}, () => {}), true);
  assert.deepEqual([h.G.raceWeather, h.G.raceTimeOfDay, h.G.raceChangeable, h.G.raceLaps], ["dry", "dawn", true, 10]);
  h.G.$("rs-go").onclick();
  assert.deepEqual({ ...h.G.store.get("raceDraft") }, saved);
});

test("#6267: settings search opens the native Race Settings dialog before focusing its result", () => {
  const h = sheet({ state: "menu" });
  const dlg = h.G.$("race-settings"), order = [];
  dlg.open = false; dlg.showModal = () => { order.push("showModal"); dlg.open = true; };
  assert.equal(h.rs.openSettingSearch(() => {}, () => order.push(dlg.open ? "arrived-open" : "arrived-closed")), true);
  assert.deepEqual(order, ["showModal", "arrived-open"], "the result is focused inside an already-open dialog");
  h.G.$("rs-cancel").onclick();
  dlg.open = true; order.length = 0;
  h.rs.openSettingSearch(() => {}, () => order.push("arrived"));
  assert.deepEqual(order, ["arrived"], "an already-open dialog is not reopened");
});

test("settings search cannot reveal race preferences during a live, championship, TT or room session", () => {
  for (const opts of [{ state: "race" }, { state: "menu", session: "tt" }, { state: "menu", flow: "career" }, { state: "menu", flow: "season" }]) {
    const h = sheet(opts);
    assert.equal(h.rs.openSettingSearch(() => assert.fail("unexpected return"), () => assert.fail("unexpected arrival")), false);
  }
  const h = sheet({ state: "menu" }); h.rs.setNetRoom(true);
  assert.equal(h.rs.openSettingSearch(() => {}, () => assert.fail("unexpected arrival")), false);
});

test("REMEMBER LAST RACE SETUP: START with 10 / rain / night opens the next circuit the same way", () => {
  const h = sheet();
  assert.equal(h.at("spa"), 3, "nothing stored: the default");
  assert.deepEqual([h.G.raceWeather, h.G.raceTimeOfDay, h.G.raceChangeable], ["storm", "dusk", true]);
  assert.equal(h.disk.has("raceDraft"), false, "opening the sheet writes nothing");
  Object.assign(h.G, { raceLaps: 10, raceWeather: "rain", raceTimeOfDay: "night", raceChangeable: true });
  h.start();
  assert.equal(h.starts(), 1, "START still starts the race");
  assert.deepEqual(JSON.parse(h.disk.get("raceDraft")), { weather: "rain", tod: "night", mixed: true, laps: "10" });
  Object.assign(h.G, { raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "default", raceChangeable: false });
  assert.equal(h.at("monaco"), 10, "10 LAPS carried to a different circuit");
  assert.equal(h.G.raceWeather, "rain");
  assert.equal(h.G.raceTimeOfDay, "night");
  assert.equal(h.G.raceChangeable, true);
});

test("REMEMBER LAST RACE SETUP: FULL is a rung, so it maps to the new circuit's FULL", () => {
  const h = sheet();
  h.at("spa");
  h.G.raceLaps = 44;          // FULL at Spa
  h.start();
  assert.equal(JSON.parse(h.disk.get("raceDraft")).laps, "FULL");
  assert.equal(h.at("monaco"), 79, "FULL at Spa is FULL (79) at Monaco, not 44");
  h.at("spa"); h.G.raceLaps = 25; h.start();
  assert.equal(h.at("zandvoort"), 25);
  // Pure halves: a rung at or past a shorter FULL is that FULL; junk is dropped.
  const RS = RaceSettingsPure();
  assert.deepEqual(JSON.parse(JSON.stringify(RS.draftFor({ laps: "25", weather: "rain" }, 20))), { laps: 20, weather: "rain" });
  assert.equal(RS.draftFor({ laps: "7", weather: "sleet", tod: "noon", mixed: "yes" }, 50), null);
  assert.equal(RS.draftFor([1, 2], 50), null);
  assert.equal(RS.draftOf(79, 79, "dry", "day", false).laps, "FULL");
});

test("REMEMBER LAST RACE SETUP: GO on a count off the ladder keeps the stored rung (#11846 R3)", () => {
  const h = sheet();
  h.disk.set("raceDraft", JSON.stringify({ laps: "10", weather: "rain", tod: "night", mixed: true }));
  h.at("spa");
  h.G.raceLaps = 7;           // off the 3/5/10/25 ladder (TT's 4/8, settings search, an agent's count)
  h.start();
  assert.equal(h.starts(), 1);
  assert.equal(JSON.parse(h.disk.get("raceDraft")).laps, "10", "GO erased the remembered rung");
  const RS = RaceSettingsPure();
  assert.equal(RS.draftOf(7, 44, "dry", "day", false).laps, undefined, "no stored draft: still no rung invented");
  assert.equal(RS.draftOf(5, 44, "dry", "day", false, { laps: "10" }).laps, "5", "a rung GO'd with replaces it");
});

for (const [variant, label] of [["weekly", "WEEKLY CUP"], ["evening", "EVENING RUN"]]) {
  test(`#15662: ${label} names the setup, locked settings and start button`, () => {
    const plan = { [variant]: true, class: "standard", weather: "dry", tod: "night", day: "2026-12-04" };
    const h = sheet({ session: "tt", daily: { current: () => plan } });
    h.at("spa");
    const title = h.G.$("dlg-racesettings");
    assert.equal(title.textContent, label);
    assert.equal(h.G.$("rs-go").textContent, "START " + label);
    assert.equal(title.dataset.eventName, label);
    plan[variant] = false;
    h.at("spa");
    assert.equal(title.dataset.eventName, "");
  });
}

test("#16081 K2: the sheet stamps its flow and locks GRID in a career and a qualifying Season, not in a one-off race", () => {
  for (const [flow, locked] of [["career", true], ["season", true], ["gp", false]]) {
    const locks = new Map();
    const h = sheet({ flow, champQuali: true, season: flow === "gp" ? null : { round: 0 },
      beforeCreate: (ctx) => { ctx.SettingRow = { paint() {}, wire() {}, disable: (id, off) => locks.set(id, off) }; } });
    h.at("spa");
    assert.equal(h.G.$("dlg-racesettings").dataset.flow, flow);
    assert.equal(locks.get("rs-quali"), locked, flow);
  }
});

test("REMEMBER LAST RACE SETUP: championship, time trial, the Daily and a VS FRIEND room neither save nor restore", () => {
  const stored = { laps: "10", weather: "rain", tod: "night", mixed: true };
  for (const [name, o] of [
    ["season", { flow: "season" }], ["career", { flow: "career" }],
    ["time trial", { session: "tt" }],
    ["daily", { session: "tt", daily: { current: () => ({ day: "2026-09-30", weather: "overcast", tod: "dawn" }) } }],
  ]) {
    const h = sheet(o);
    h.disk.set("raceDraft", JSON.stringify(stored));
    h.at("monaco");
    assert.notEqual(h.G.raceWeather, "rain", name + ": the draft is not restored");
    assert.notEqual(h.G.raceTimeOfDay, "night", name);
    assert.equal(h.G.raceChangeable, false, name);
    h.disk.delete("raceDraft");
    Object.assign(h.G, { raceLaps: 3, raceWeather: "wet", raceTimeOfDay: "dusk" });
    h.start();
    assert.equal(h.disk.has("raceDraft"), false, name + ": START does not save");
  }
  const room = sheet();
  room.rs.setNetRoom(true);
  room.disk.set("raceDraft", JSON.stringify(stored));
  room.at("monaco");
  assert.equal(room.G.raceWeather, "dry", "a room: the host's staging, never the draft");
  room.disk.delete("raceDraft");
  room.G.raceWeather = "wet";
  room.start();
  assert.equal(room.disk.has("raceDraft"), false, "a room's CONFIRM FOR LOBBY does not save");
  assert.equal(room.starts(), 0);
});

test("a championship's 57 LAPS is clamped to a shorter FULL, never raised to a longer one (ed11e6108)", () => {
  // SEASON SETUP ▸ RACE DISTANCE 57 is a flat distance preselected at every
  // round (SeasonCal.formatLaps). Off the ladder below FULL it used to snap UP:
  // 57 LAPS became 79 at Monaco on every circuit shorter than ~5.35 km.
  const S = g.sandbox.SeasonCal, G = g.G;
  const cfg0 = JSON.parse(JSON.stringify(S.config())), season0 = G.season;
  try {
    G.timeTrial = false; G.seasonMode = true;
    const ap = S.applyConfig(Object.assign({}, cfg0, { laps: 57 }));
    assert.ok(ap.ok && ap.season, "the 57-lap season setup applies");
    G.season = ap.season;
    assert.equal(S.formatLaps(3), 57, "anti-vacuity: the round opens on the format distance");
    assert.ok(full("monaco") > 57 && full("spa") < 57, `the two sides of 57: monaco ${full("monaco")}, spa ${full("spa")}`);
    const monaco = open("monaco", false);
    assert.equal(monaco, 57, `57 LAPS at Monaco stays 57 — not raised to FULL (${full("monaco")})`);
    assert.ok(monaco <= full("monaco"));
    assert.equal(open("spa", false), full("spa"), "…and is clamped DOWN to a shorter circuit's FULL");
  } finally {
    G.seasonMode = false;
    S.setConfig(cfg0);
    G.season = season0;
  }
});

test("#10309 Q3: a sprint leg's summary shows the laps the sprint runs (SeasonCal.lapsFor), not the GP distance", () => {
  const S = g.sandbox.SeasonCal, G = g.G;
  const flow0 = G.flow, season0 = G.season, cfg0 = JSON.parse(JSON.stringify(S.config()));
  try {
    G.timeTrial = false; G.seasonMode = true; G.flow = "season"; G.session = "race";
    const ap = S.applyConfig(Object.assign(S.fresh(), { sprint: true, laps: 25 }));
    assert.ok(ap.ok && ap.season, "the sprint season setup applies");
    G.season = ap.season;
    assert.equal(S.stage(G.season), "sprint", "anti-vacuity: the round opens on its sprint leg");
    const laps = open("monza", false), sprint = S.lapsFor(laps, G.season);
    assert.ok(sprint < laps, `anti-vacuity: the sprint is shorter (${sprint} < ${laps})`);
    const parts = G.$("rs-summary").textContent.split(" · ");
    assert.deepEqual(parts.filter((p) => / LAPS$/.test(p)), [sprint + " LAPS"], `summary ${parts} names the sprint's ${sprint} laps, not the GP's ${laps}`);
  } finally {
    G.seasonMode = false; G.flow = flow0;
    S.setConfig(cfg0);
    G.season = season0;
  }
});

test("NEXT ROUND clamps the format distance to the next circuit's FULL, and restores it after a short one", async () => {
  // NEXT ROUND skips RACE SETTINGS, so the clamp above never ran: a 57-lap
  // format raced 57 at Silverstone (full 52), and a value clamped at a short
  // circuit stuck to every longer round (bug hunt 2026-10-05 G6).
  const g2 = await createGame({ track: "monza", carMeshes: false });
  try {
    const a = g2.apex, G = g2.G, S = vm.runInContext("SeasonCal", g2.ctx), T = vm.runInContext("Tracks", g2.ctx);
    a.headless(true);
    const longs = T.SEASON.filter((t) => t.gpLaps > 57), short = T.SEASON.find((t) => t.gpLaps < 57 && t.gpLaps > 3);
    const [long, long2] = longs;   // the calendar collapses a repeated id: two different long circuits
    G.flow = "season"; G.session = "race";
    const r = S.applyConfig(Object.assign(S.fresh(), { quali: false, laps: 57, trackIds: [long.id, short.id, long2.id] }));
    G.season = r.season; G.trackIdx = S.trackIndex(0); G.raceLaps = S.formatLaps(3);
    const round = async (next) => {
      const before = G.cars;
      if (next) G.els.resNext.onclick(); else G.startRace();
      await settle(() => G.cars !== before && (G.state === "count" || G.state === "race"), 4000);
      const out = { id: G.track.def.id, laps: G.lapsTarget };
      a.go(); g2.step(10); a.finishRace();
      return out;
    };
    assert.deepEqual(await round(false), { id: long.id, laps: 57 }, "round 1 runs the format's 57");
    assert.deepEqual(await round(true), { id: short.id, laps: short.gpLaps }, `NEXT ROUND at ${short.id} is its FULL ${short.gpLaps}, not 57`);
    assert.deepEqual(await round(true), { id: long2.id, laps: 57 }, "and the next longer round is back on 57");
  } finally { g2.close(); }
});

test("NEXT ROUND resets weather, time of day and MIXED as RACE SETTINGS does; a sprint weekend's Grand Prix keeps them (#15212)", async () => {
  const g2 = await createGame({ track: "monza", carMeshes: false });
  try {
    const a = g2.apex, G = g2.G, S = vm.runInContext("SeasonCal", g2.ctx);
    a.headless(true);
    const conditions = () => ({ weather: G.raceWeather, tod: G.raceTimeOfDay, mixed: G.raceChangeable });
    const picked = { weather: "wet", tod: "night", mixed: true }, defaults = { weather: "dry", tod: "default", mixed: false };
    const season = (sprint) => {
      G.flow = "season"; G.session = "race";
      G.season = S.applyConfig(Object.assign(S.fresh(), { quali: false, sprint, laps: 5, trackIds: ["monza", "monaco", "spa"] })).season;
      G.trackIdx = S.trackIndex(0);
      G.openRaceSettings("select");   // round 1 through the sheet: it stages the defaults, then the player picks
      assert.deepEqual(conditions(), defaults, "the sheet stages the round's defaults");
      G.raceWeather = "wet"; G.raceTimeOfDay = "night"; G.raceChangeable = true;
    };
    const run = async (start) => {
      const before = G.cars;
      start();
      await settle(() => G.cars !== before && (G.state === "count" || G.state === "race"), 4000);
      const out = { id: G.track.def.id, ...conditions() };
      a.go(); g2.step(10); a.finishRace();
      return out;
    };
    const next = () => G.els.resNext.onclick();
    season(false);
    assert.deepEqual(await run(() => G.startRace()), { id: "monza", ...picked }, "round 1 runs the player's picks");
    assert.deepEqual(await run(next), { id: "monaco", ...defaults }, "round 2 is back on the defaults");
    G.openRaceSettings("select");
    season(true);
    assert.deepEqual(await run(() => G.startRace()), { id: "monza", ...picked }, "the sprint runs the picks");
    assert.equal(S.midWeekend(G.season), true, "precondition: the weekend has its Grand Prix left");
    assert.deepEqual(await run(next), { id: "monza", ...picked }, "the Grand Prix is the same round: the picks stay");
    assert.deepEqual(await run(next), { id: "monaco", ...defaults }, "the next round resets");
  } finally { g2.close(); }
});

// ── the GRID RULE ─────────────────────────────────────────────────────────────

// gridOrderFor() is pure over its closure: lift its source (and gridRule(),
// which it and the flyby's menu grid share) and bind stubs.
function gridRule(rule, o = {}) {
  const src = symbolSource("function gridRule()") + symbolSource("function gridOrderFor(base)");
  const rank = (season, a, b) => (season.pts[b] || 0) - (season.pts[a] || 0) || (a < b ? -1 : 1);
  // A championship reads its OWN rule (champGrid); a one-off reads raceGrid.
  return new Function("isTimeTrial", "isChampionship", "SeasonCal", "raceGrid", "champGrid", "season", "cars", "simRnd", "netPlay", "SportingRegs", "runBackOrder", "soloOneOff", "oneOff",
    src + ";return gridOrderFor;")(() => !!o.tt, () => !!o.champ, { quali: () => !!o.squali, rank },
    o.champ ? "tier" : rule, o.champ ? rule : "champ", o.season || { pts: {} }, o.cars, o.rnd || (() => 0.5), { active: () => !!o.net }, REGS, () => null, () => false, {});
}
const REGS = new Function(readFileSync(new URL("../../js/race/sporting-regs.js", import.meta.url), "utf8") + ";return SportingRegs;")();
const carsOf = (n) => Array.from({ length: n }, (_, i) => ({ driverId: "d" + i }));

test("REVERSE TOP 10 flips the qualifying top ten and leaves 11+ as they qualified", () => {
  const cars = carsOf(12);
  const out = gridRule("rev10", { cars })(cars.slice());
  assert.deepEqual(out.map((c) => c.driverId), ["d9", "d8", "d7", "d6", "d5", "d4", "d3", "d2", "d1", "d0", "d10", "d11"]);
  assert.equal(gridRule("rev10", { cars })(null), null, "without a session there is nothing to reverse");
});

test("REVERSE STANDINGS grids the last-placed driver first, championship only", () => {
  const cars = carsOf(3);
  const season = { pts: { d0: 40, d1: 10, d2: 25 } };
  assert.deepEqual(gridRule("revchamp", { cars, champ: true, season })(null).map((c) => c.driverId), ["d1", "d2", "d0"]);
  assert.equal(gridRule("revchamp", { cars, season })(null), null, "a one-off Grand Prix has no standings");
  const sprint = cars.slice().reverse();
  assert.equal(gridRule("revchamp", { cars, champ: true, season })(sprint), sprint, "a sprint result still grids the GP");
});

test("STANDINGS (champ) grids a no-qualifying championship in points order (FIA 2026 SR B2.5.4(a))", () => {
  const cars = carsOf(4).map((c, i) => Object.assign(c, { tier: [3, 1, 2, 0][i] }));
  const season = { pts: { d0: 10, d1: 40, d2: 25 } };
  let draws = 0;
  const out = gridRule("champ", { cars, champ: true, season, rnd: () => { draws++; return 0.5; } })(null);
  assert.deepEqual(out.map((c) => c.driverId), ["d1", "d2", "d0", "d3"], "scorers by points, the pointless behind");
  assert.equal(draws, cars.length, "one draw per car, discarded: the stream does not shift");
  draws = 0;
  assert.equal(gridRule("champ", { cars, champ: true, season: { pts: {} }, rnd: () => { draws++; return 0.5; } })(null), null,
    "round 1 (nobody scored): gridUp's own default grid");
  assert.equal(draws, 0, "...which draws its own jitter");
  const q = cars.slice().reverse();
  assert.equal(gridRule("champ", { cars, champ: true, squali: true, season })(q), q, "a qualifying championship grids off the session");
  assert.equal(gridRule("champ", { cars, season })(null), null, "a one-off never reaches the championship rule");
});

test("REVERSE STANDINGS on round 1 (nobody scored) grids on pace order, as STANDINGS does", () => {
  // The all-zero table sorted by SeasonCal.rank's last resort — the driver-id
  // STRING — and reversed: pole to williams:1, the player P10 (bug hunt 2026-10-05 G7).
  const cars = carsOf(4);
  let draws = 0;
  assert.equal(gridRule("revchamp", { cars, champ: true, season: { pts: { d0: 0 } }, rnd: () => { draws++; return 0.5; } })(null), null,
    "gridUp's own default grid");
  assert.equal(draws, 0, "...which draws its own jitter");
});

test("a qualifying championship and a time trial ignore the rule; RANDOM spends one draw per car", () => {
  const cars = carsOf(4);
  const q = cars.slice().reverse();
  assert.equal(gridRule("rev10", { cars, champ: true, squali: true })(q), q, "the session's order stands");
  assert.equal(gridRule("random", { cars, tt: true })(null), null);
  let draws = 0;
  const rnd = () => { draws++; return [0.7, 0.1, 0.9, 0.4][draws - 1]; };
  const out = gridRule("random", { cars, rnd })(null);
  assert.equal(draws, cars.length, "exactly the jitter gridUp would have drawn");
  assert.deepEqual(out.map((c) => c.driverId), ["d1", "d3", "d0", "d2"]);
});

test("RANDOM falls back to the pace order in a room — peers share no seed", () => {
  // netplay's grid is negotiation-free BECAUSE gridUp() runs identically on
  // every peer (js/net/netplay.js separateGrid lays the humans into consecutive
  // boxes from the local car's slot). No seed crosses the wire, so a rule that
  // rolls its own order would have each peer build a DIFFERENT grid and place
  // rivals inside one another.
  const cars = carsOf(4);
  let draws = 0;
  const rnd = () => { draws++; return [0.7, 0.1, 0.9, 0.4][draws - 1]; };
  assert.equal(gridRule("random", { cars, rnd, net: true })(null), null, "the room grids on pace order");
  assert.equal(draws, 0, "…and spends no draw doing it, exactly as PACE ORDER would");
  const solo = gridRule("random", { cars, rnd })(null);
  assert.deepEqual(solo.map((c) => c.driverId), ["d1", "d3", "d0", "d2"], "solo still rolls");
});

test("REVERSE STANDINGS spends the grid jitter it does not use, so the stream does not shift", () => {
  // gridUp() draws one simRnd() per car when it builds its own order. A rule
  // that returns a full order without drawing would leave every later consumer
  // (the AI overtake fire, the start hold) at a different point in the stream
  // for the same seed — the makeCars stream contract.
  const cars = carsOf(3);
  const season = { pts: { d0: 40, d1: 10, d2: 25 } };
  let draws = 0;
  const out = gridRule("revchamp", { cars, champ: true, season, rnd: () => { draws++; return 0.5; } })(null);
  assert.deepEqual(out.map((c) => c.driverId), ["d1", "d2", "d0"], "still the standings, reversed");
  assert.equal(draws, cars.length, "one draw per car, discarded — same count, same stream position");
});

test("RANDOM in the live game: the same seed grids the same field, and it is not the pace order", async () => {
  g.G.timeTrial = false; g.G.seasonMode = false;
  const A = g.apex;
  const gridOf = async (rule, seed) => {
    g.G.raceGrid = rule; g.G.seed = seed;
    await g.race("monza");
    return A.fieldState().map((c) => (c.isPlayer ? "YOU" : c.code));
  };
  const r1 = await gridOf("random", 11), r2 = await gridOf("random", 11), t = await gridOf("tier", 11);
  assert.deepEqual(r1, r2);
  assert.notDeepEqual(r1, t);
  assert.equal(t.indexOf("YOU"), 11, "the pace-order grid keeps the player at P12");
  assert.equal(g.G.raceGrid, "tier");
  g.G.raceGrid = "nonsense";
  assert.equal(g.G.raceGrid, "tier", "the façade refuses an unknown rule");
  g.G.raceQuali = true;
  assert.equal(g.G.raceGrid, "quali", "the boolean view moves the rule across the qualifying line");
  g.G.raceGrid = "rev10"; g.G.raceQuali = true;
  assert.equal(g.G.raceGrid, "rev10", "…and only across it");
  g.G.raceQuali = false;
  assert.equal(g.G.raceGrid, "tier");
});

// ── time-trial medals ─────────────────────────────────────────────────────────

test("the medal ladder is monotone and the reference pole slows with the pace slider", async () => {
  const Q = g.sandbox.Quali;
  assert.equal(Q.medalFor(99, 100), "gold");
  assert.equal(Q.medalFor(102, 100), "silver");
  assert.equal(Q.medalFor(106, 100), "bronze");
  assert.equal(Q.medalFor(108, 100), null);
  assert.equal(Q.medalFor(0, 100), null);
  assert.equal(Q.medalFor(90, 0), null, "no pole, no medal");
  await g.race("monza");
  const pole = g.G.referencePole();
  assert.ok(pole > 30 && pole < 300 && Number.isFinite(pole), "a lap of Monza: " + pole);
  const pace = g.G.PACE;
  try {
    g.G.PACE = pace * 0.5;
    assert.ok(g.G.referencePole() > pole * 1.3, "half the pace is a much slower pole");
  } finally { g.G.PACE = pace; }
});

// #5585 finding 3 — the reference pole is driven on the WEATHER'S tyre, like every car in a wet session. On the slick
// column (a bare G.gripMult()) the rain reference at Monza was 137.26 s against a dry 129.48 s: 6 % of lap that no
// car in the field gives away (its pole in that rain: 132.70 s), so wet medals were soft by the difference.
test("the reference pole runs the weather's tyre: the field's grip in wet and rain, the same lap as before in the dry (#5585)", async () => {
  const G = g.G, sb = g.sandbox, T = sb.TyreModel, WET = sb.PhysicsConsts.WET_GRIP;
  const top = { tierV: sb.Teams.TIER_V[0], skill: 1 };
  const ref = {};
  for (const wx of ["dry", "wet", "rain"]) {
    await g.race("monza", "day", wx);
    const quali = sb.Quali.create(G), w = G.trackWetness(), tread = T.treadFor(G.raceWeather, w);
    assert.equal(tread, { dry: 0, wet: 1, rain: 2 }[wx], wx + ": the tread the weather calls for");
    const grip = T.weatherGrip(tread, w);
    assert.equal(grip, WET[wx][tread], wx + ": that tyre's cell of WET_GRIP");
    ref[wx] = G.referencePole();
    // referencePole is QUALI_TRIM (0.92, module-local) x the top car's integrated lap (carLap's `raw`): the lap pit
    // loss and the real-race replay scale are measured against. Since Bryce's decision C (2026-11-20) it is no longer
    // the MEDAL target (referencePole("medal"), next test), and it keeps this value so race behaviour does not move.
    const lap = (gr) => 0.92 * quali.carLap(top, G.track, gr, true);
    assert.ok(Math.abs(ref[wx] - lap(grip)) < 1e-9, wx + ": the top car's flying lap on the weather's tyre (" + ref[wx] + " vs " + lap(grip) + ")");
    if (wx === "dry") assert.ok(Math.abs(ref.dry - lap(G.gripMult())) < 1e-9, "dry: the slick column is the same lap");
    else assert.ok(ref[wx] < lap(G.gripMult()), wx + ": faster than the slick-column lap no car drives");
  }
  assert.ok(ref.wet > ref.dry && ref.rain > ref.dry, "a wet road still costs time");
  // #15216: Bryce picked "rain costs much more" (2026-12-29), which replaces the old 3 % / 2 % limits (c7337199133).
  // Measured +6.0 % damp, +8.0 % rain. The floors keep that cost from quietly going away again.
  const figs = `(dry ${ref.dry.toFixed(2)}, wet ${ref.wet.toFixed(2)}, rain ${ref.rain.toFixed(2)})`;
  assert.ok(ref.wet < ref.dry * 1.08 && ref.rain < ref.dry * 1.10, `…but the right tyre keeps it within 8 % (wet) / 10 % (rain) of the dry lap ${figs}`);
  assert.ok(ref.wet > ref.dry * 1.04 && ref.rain > ref.dry * 1.06, `rain costs real lap time: at least 4 % (wet) / 6 % (rain) ${figs}`);
  assert.ok(ref.rain > ref.wet, `heavy rain is slower than damp ${figs}`);
  await g.race("monza", "day", "dry");
});

// #14499: the sheet opens on makeCars()' field, where the player still carries the garage slick (tread 0) that the
// race swaps for the weather's tread at the lights. Graded on that slick, a storm sheet read P22 (+11 s at Monza).
test("the solo qualifying sheet grades a garage slick on the weather's tread, a treaded set on its own (#14499)", async () => {
  const G = g.G, sb = g.sandbox, $ = (id) => sb.document.getElementById(id);
  const keep = { flow: G.flow, session: G.session, raceGrid: G.raceGrid };
  try {
    for (const wx of ["storm", "dry"]) {
      await g.race("monza", "day", wx);
      const raced = G.cars;
      G.flow = "gp"; G.session = "race"; G.raceGrid = "quali";   // the shipped rule; the VM pins "random"
      G.openRaceSettings("select");
      $("rs-go").onclick();   // START QUALIFYING -> openQuali(): makeCars(), then the simulated sheet
      await settle(() => G.session === "quali" && G.cars !== raced && !$("quali").hidden, 4000);
      assert.equal(G.session, "quali", wx + ": the sheet is open");
      const me = G.cars.find((c) => c.isPlayer), quali = sb.Quali.create(G);
      const row = () => quali.preview(0).find((r) => r.isPlayer);
      assert.equal(me.tread, 0, wx + ": the player sits on the garage slick");
      const slick = row();
      me.tread = null;
      const fitted = row();
      assert.equal(slick.t, fitted.t, wx + ": the same lap as on the weather's tread");
      assert.equal(slick.pos, fitted.pos, wx + ": the same place");
      me.tread = 1;
      const treaded = row();
      assert.ok(treaded.t > fitted.t, wx + ": a treaded garage set is graded as itself");
      me.tread = 0;
      $("quali").hidden = true;
      G.qualiClear();
    }
  } finally {
    Object.assign(G, keep);
    await g.race("monza", "day", "dry");
  }
});

// #14512: with TYRE WEAR on, gridUp gives the MY TEAM mate a pit plan and startRecord() fits the weather's set (a dry
// one on a dry road), so the sheet may not grade the mate on the garage's treaded set. Wear off, and the player, keep it.
test("the qualifying sheet grades a treaded MY TEAM mate on the set they race with wear on (#14512)", async () => {
  const G = g.G, quali = g.sandbox.Quali.create(G), wear = G.raceTyreWear;
  try {
    for (const wx of ["dry", "storm"]) {
      await g.race("monza", "day", wx);
      const me = G.cars.find((c) => c.isPlayer), mate = G.cars.find((c) => !c.isPlayer && c.team.id === me.team.id);
      for (const c of [me, mate]) Object.assign(c, { tyre: null, wxFollow: false });   // as makeCars() leaves them at the sheet: nothing fitted yet
      const time = (c, tread) => {
        const was = c.tread;
        c.tread = tread;
        try { return quali.preview(0).find((r) => r.driverId === c.driverId).t; } finally { c.tread = was; }
      };
      for (const level of ["off", "light", "real"]) {
        G.raceTyreWear = level;
        const at = `${wx}, wear ${level}: `;
        if (level === "off") assert.ok(time(mate, 1) > time(mate, null), at + "the mate keeps the garage inters");
        else assert.equal(time(mate, 1), time(mate, null), at + "the mate is graded on the set the race fits");
        assert.ok(time(me, 1) > time(me, null), at + "the player keeps the garage inters");
        const human = me.human;
        me.human = false;   // the flying-start handover: the AI has the wheel, the car is still the player's
        try { assert.ok(time(me, 1) > time(me, null), at + "…through the flying-start handover too"); } finally { me.human = human; }
      }
    }
  } finally {
    G.raceTyreWear = wear;
    await g.race("monza", "day", "dry");
  }
});

// Audit item 73, Bryce's decision C (2026-11-20): the time-trial and daily MEDAL target is the field's own calibrated
// model (calibFor x the integrated lap), so gold sits 1.4-1.8 % under the AI's simulated pole (less its qualifying Overtake pot, #14967) on every
// circuit; on referencePole's fixed 0.92 it was 0.930 (Imola) to 0.974 (Silverstone) of that pole. Pit loss and the
// real-race replay scale (real-race.test.mjs seeds K off referencePole) keep referencePole, so no race moves.
test("medals read the calibrated referencePole(\"medal\"); pit loss keeps the QUALI_TRIM pole (decision C, audit 73)", async () => {
  const G = g.G, sb = g.sandbox, T = sb.TyreModel;
  const top = { tierV: sb.Teams.TIER_V[0], skill: 1 };
  for (const wx of ["dry", "rain"]) {
    await g.race("monza", "day", wx);
    const quali = sb.Quali.create(G), w = G.trackWetness();
    const grip = T.weatherGrip(T.treadFor(G.raceWeather, w), w);
    const medal = G.referencePole("medal"), cal = 0.9915 * quali.carLap(top, G.track, grip);   // x0.9915: the gap kept once the AI takes paceTrim (#5686, Bryce 2026-11-20 (b))
    assert.ok(Math.abs(medal - cal) < 1e-9, wx + ": the top car's calibrated flying lap on the weather's tyre (" + medal + " vs " + cal + ")");
    // The qualifying field spends an Overtake pot in the dry (#14967); a Time Trial has none, so the medal is held
    // against the field's pole WITHOUT it: the same lap, by the top car's own pot/no-pot ratio.
    const pot = wx === "dry" ? quali.carLap(top, G.track, grip, false, true) / quali.carLap(top, G.track, grip) : 1;
    assert.ok(wx === "dry" ? pot < 0.998 : pot === 1, wx + ": the pot is worth lap time only in the dry (" + pot.toFixed(4) + ")");
    const ai = Math.min(...quali.preview(0).filter((r) => r.t > 0).map((r) => r.t)) / pot;
    const k = medal / ai;
    assert.ok(k > 0.975 && k < 0.99, wx + ": gold " + medal.toFixed(2) + " s is 1-2.5 % under the AI pole " + ai.toFixed(2) + " s (" + k.toFixed(3) + ")");
    assert.equal(sb.Quali.medalFor(ai * 1.005, medal), "silver", wx + ": half a per cent off the AI pole is a medal");
  }
  await g.race("monza", "day", "dry");
  const prev = G.raceTyreWear;
  G.tyres.setLevel("real");
  const { referencePole } = G;
  try {
    const loss = () => G.pits.planFor(0.5, false, 20).pitLossLaps;
    const base = loss();
    G.referencePole = (k) => (k === "medal" ? 1 : referencePole(k));
    assert.equal(loss(), base, "the medal target does not price a pit stop");
    G.referencePole = (k) => (k === "medal" ? referencePole(k) : 2 * referencePole(k));
    assert.ok(loss() < base * 0.6, "pit loss is measured against the QUALI_TRIM pole");
  } finally { G.referencePole = referencePole; G.tyres.setLevel(prev === "off" || !prev ? "off" : prev); }
});

// ── CHANGEABLE (MIXED) conditions ─────────────────────────────────────────────
// The chip is a RaceSettings row; the arc it arms lives in js/race/weather-arc.js
// (WeatherArc.create(G, deps)), reached here only through G — raceChangeable,
// wxArcPlan and weatherArc are the whole contract.

test("a MIXED race arms a weather arc at the start and walks it; the plan is the seed's", async () => {
  g.G.timeTrial = false; g.G.seasonMode = false; g.G.raceGrid = "tier";
  g.G.raceChangeable = true; g.G.wxArcPlan = null; g.G.seed = 5;
  await g.race("monza", "day", "dry");
  const arc = g.G.weatherArc;
  assert.ok(arc, "an arc is armed");
  assert.equal(arc.from, "dry");
  assert.notEqual(arc.to, "dry");
  assert.ok(arc.dur >= 90 && arc.dur <= 420, "seeded 2–7 min then race-length cap: " + arc.dur);
  // The derived plan is a function of (seed, race counter): read twice, same answer.
  g.G.wxArcPlan = null;
  const p1 = JSON.parse(JSON.stringify(g.G.wxArcPlan));
  g.G.wxArcPlan = null;                                  // …derived again from scratch, not read back from a cache
  const p2 = JSON.parse(JSON.stringify(g.G.wxArcPlan));
  assert.deepEqual(p1, p2, "same seed and counter, same plan");
  assert.ok(p1 && p1.to !== "dry" && p1.dur >= 90, JSON.stringify(p1));
  // A host-supplied plan wins over the derived one.
  g.G.wxArcPlan = { to: "fog", dur: 200 };
  await g.race("monza", "day", "dry");
  assert.equal(g.G.weatherArc.to, "fog");
  assert.equal(g.G.weatherArc.dur, 200);
  // Walk it: the weather has moved off dry well before the arc ends…
  g.apex.headless(true); g.apex.go();
  // The AI drives the player's car: a player parked 60 s under green is retired (W26 row 5,
  // AiDrive.stallSweep), and the race it ends would stop the arc this test walks.
  g.apex.carRole(g.apex.carRoles().findIndex((r) => r.local), { human: false });
  g.apex.step(1 / 30, 30 * 150);
  assert.notEqual(g.G.raceWeather, "dry", "the arc moved the weather");
  // …and the chip's pick comes back when the race is left.
  g.G.quitToMenu();
  assert.equal(g.G.raceWeather, "dry");
  assert.equal(g.G.weatherArc, null);
  g.G.raceChangeable = false; g.G.wxArcPlan = null;
});

// apex.tt()/daily.open() start a session the way race() does; wait the same way.
async function started(start) {
  const before = g.G.cars;
  const r = start();
  await g.settle(() => { const i = g.apex.info(); return i && i.track && g.G.cars !== before; }, 4000);
  return r;
}

test("a time trial never arms the arc, and MIXED off means no arc", async () => {
  g.G.raceChangeable = true; g.G.wxArcPlan = null;
  await started(() => g.apex.tt("monza"));
  assert.equal(g.G.weatherArc, null);
  g.G.quitToMenu();
  g.G.raceChangeable = false;
  await g.race("monza", "day", "wet");
  assert.equal(g.G.weatherArc, null);
  g.G.quitToMenu();
});

// ── the DAILY in the live game ────────────────────────────────────────────────

test("TODAY's challenge stages the day's circuit as a time trial with the day's seed", async () => {
  const p = await started(() => g.G.daily.open("2026-09-03"));
  assert.equal(g.apex.info().timeTrial, true);
  assert.equal(g.apex.info().track, p.trackId);
  assert.equal(g.G.seed, p.seed);
  assert.equal(g.G.raceWeather, p.weather);
  assert.equal(g.G.daily.isActive(), true);
  g.G.quitToMenu();
  assert.equal(g.G.daily.isActive(), false, "leaving the session ends the daily");
});

// ── the RED FLAG in the live game ─────────────────────────────────────────────

test("a red flag re-grids in race order to re-run the current lap, keeps the clock, and resumes at lights-out", async () => {
  g.G.timeTrial = false; g.G.seasonMode = false; g.G.raceGrid = "tier"; g.G.raceChangeable = false;
  await g.race("monza", "day", "dry");
  const A = g.apex;
  A.headless(true); A.go();
  A.step(1 / 30, 30 * 20);   // 20 s of racing: the field has spread out
  const before = A.fieldState();
  const raceT = g.G.raceT;
  assert.ok(raceT > 15, "the clock ran: " + raceT);
  const r = A.redFlag();
  assert.equal(r && r.state, "count");
  assert.equal(A.redFlag(), false, "a second call while counting is refused");
  const after = A.fieldState();
  assert.deepEqual(after.map((c) => c.code), before.map((c) => c.code), "race order is the grid order");
  // Boxes are behind the line: roll back one crossing so the restart re-enters
  // the same lap instead of awarding an undriven lap (red-flag-vm tests crossing).
  assert.ok(before.some((c) => c.lap > 0), "the field has crossed the line before the flag");
  assert.deepEqual(after.map((c) => c.lap), before.map((c) => Math.max(0, c.lap - 1)), "the current lap is re-run");
  assert.ok(after.every((c) => c.speed === 0), "the field is standing");
  assert.ok(after.every((c, i) => i === 0 || after[i - 1].gap <= c.gap), "boxes in order");
  assert.equal(g.G.raceT, raceT, "the clock is stopped, not reset");
  assert.equal(g.G.lightsLit, 0);
  // Through the lights: state race, clock continuous, the cars move again.
  A.step(1 / 30, 30 * 9);
  assert.equal(g.apex.info().state, "race");
  assert.ok(g.G.raceT >= raceT, "lights-out resumed the clock: " + g.G.raceT + " >= " + raceT);
  A.step(1 / 30, 30 * 3);
  assert.ok(A.fieldState().some((c) => c.speed > 5), "racing again");
  g.G.quitToMenu();
});

// ── The STRATEGY row ────────────────────────────────────────────────────────
// The player's reference plan for this circuit (js/race/pit-lane.js planFor):
// AUTO or a pinned stop count, shown only when TYRE WEAR is on, persisted per
// circuit through PitLane.setPinnedStops.

test("the STRATEGY row follows TYRE WEAR: hidden when wear is off, a pin persisted per circuit when on", () => {
  // The inert DOM has no <select> children to step (SettingRow's parts walk
  // finds nothing), so the pin is driven through the module the row wires:
  // PitLane.setPinnedStops / pinnedStops, and the store it persists to.
  const doc = g.sandbox.document, byId = (id) => doc.getElementById(id);
  g.G.raceTyreWear = "off";
  open("monza", false);
  assert.equal(byId("rs-plan").hidden, true, "no plan without wear");
  assert.equal(byId("rs-plan-bar").hidden, true);
  g.G.raceTyreWear = "real";
  open("monza", false);
  assert.equal(byId("rs-plan").hidden, false, "wear on: the row shows");
  assert.equal(g.G.pits.pinnedStops(), null, "AUTO by default");
  g.G.pits.setPinnedStops(0);
  assert.equal(g.G.pits.pinnedStops(), 0, "the pin is the module's");
  assert.equal(g.G.store.get("pitPlan.monza", "auto"), 0, "…persisted per circuit");
  g.G.pits.setPinnedStops(null);
  assert.equal(g.G.pits.pinnedStops(), null, "AUTO clears it");
  // Where the complex is built the stint bar is drawn from the plan.
  assert.ok(g.G.pits.zoneOf(), "monza has a pit complex in the VM: the stint-bar assertions below must run");
  open("monza", false);
  assert.equal(byId("rs-plan-bar").hidden, false);
  const plan = g.G.pits.planFor(0.5, true, g.G.raceLaps);
  assert.equal(byId("rs-plan-stints").children.length, plan.stints.length, "one segment per stint");
  assert.match(byId("rs-plan-loss").textContent, /PIT LOSS ≈ \d+ s/);
  g.G.pits.setPinnedStops(2);
  open("monza", false);
  assert.equal(byId("rs-plan-stints").children.length, 3, "a pinned 2-stop draws three stints");
  g.G.pits.setPinnedStops(null);
  g.G.raceTyreWear = "off";
});

test("paintPlan hides STRATEGY when the live model is off, even if the store says wear is on", () => {
  // Cold-boot desync: store/UI "real", model still at create's old "off".
  // paintPlan must not claim a stop plan from planLaps' whole-race branch.
  const src = readFileSync(new URL("../../js/race/race-settings.js", import.meta.url), "utf8");
  const paint = fnSource(src, "function paintPlan(tt, laps)");
  assert.match(paint, /tyres\.on\(\)/,
    "paintPlan must gate on the live model, not only G.raceTyreWear");
  const doc = g.sandbox.document, byId = (id) => doc.getElementById(id);
  const prev = g.G.raceTyreWear;
  try {
    g.G.raceTyreWear = "real";
    g.G.tyres.setLevel("off");
    open("monza", false);
    assert.equal(byId("rs-plan").hidden, true, "store on + model off → no STRATEGY row");
    assert.equal(byId("rs-plan-bar").hidden, true);
    g.G.tyres.setLevel("real");
    open("monza", false);
    assert.equal(byId("rs-plan").hidden, false, "store on + model on → STRATEGY shows");
  } finally {
    g.G.tyres.setLevel(prev === "off" || !prev ? "off" : prev);
    g.G.raceTyreWear = prev;
  }
});

/* The menu's stepped pre-build keeps going while what it builds is still wanted
 * (bug hunt 3 K5/X6). openRaceSettings() always called scheduleFlybyTrack(), and
 * every call bumped the menu generation: a build 30 frames in was abandoned (its
 * partial uploads freed) and started again from zero, and RACE! abandoned the
 * second one for a third — ~2.4 builds of work for one circuit on the common
 * tile -> NEXT -> RACE! flow. A weather chip did the same, though weather is no
 * input to the build. Now only a change of what the build reads (circuit, a
 * dark/light time of day, grid slots, chunking) restarts it; RACE! joins it.
 * Own handle: the stepped build needs a browser user agent, and render() needs
 * the GLX stub to hand back frustum planes. */
test("tile -> SETTINGS -> weather/time chips -> RACE! builds the world once; only a build-key change restarts", async () => {
  const h = await createGame({ track: null });
  try {
    const P = Array.from({ length: 6 }, () => [0, 0, 0, 1]);
    h.ctx.GLX.makeFrustumPlanes = () => P;
    Object.defineProperty(h.sandbox.navigator, "userAgent", { value: "Mozilla/5.0 Chrome/128.0", configurable: true });
    const G = h.G, T = h.ctx.Tracks, doc = h.sandbox.document;
    const starts = [], ends = [];
    let syncBuilds = 0, live = 0;
    const paced = T.buildPaced, build = T.build;
    T.buildPaced = function (def, opts) {
      starts.push(def.id + (opts.night ? ":dark" : ":light")); live++;
      return paced.apply(this, arguments).then((r) => { live--; ends.push(r ? "done" : "abandoned"); return r; });
    };
    T.build = function () { syncBuilds++; return build.apply(this, arguments); };
    let now = h.sandbox.performance.now();
    const frame = async () => { now += 16.7; try { h.pumpFrame(now); } catch (_) { /* render: not under test */ } h.flushTimers(true); await new Promise((r) => setTimeout(r, 2)); };
    const frames = async (n) => { for (let i = 0; i < n && live; i++) await frame(); };
    const until = async (pred, max) => { for (let i = 0; i < max && !pred(); i++) await frame(); return pred(); };

    G.raceTimeOfDay = "default"; G.raceWeather = "dry";
    G.trackIdx = T.LIST.findIndex((d) => d.id === "spa");
    assert.ok(!T.LIST[G.trackIdx].night, "spa is a day circuit: fresh dusk uses a different world than day");
    doc.getElementById("select").hidden = false;
    doc.getElementById("select").appendChild(G.els.selTracks); // mount the picker strip on the inert VM DOM
    G.els.selTracks.querySelectorAll = selector => selector === ".track-row"
      ? G.els.selTracks.children.filter(row => row.dataset.trackIdx !== undefined) : [];
    G.buildSelect();                                          // prepare the selected tile
    assert.ok(await until(() => starts.length === 1, 600), "the tile starts a build");
    await frames(8);
    assert.equal(live, 1, "still building (else the taps below prove nothing)");

    doc.getElementById("select").hidden = true; G.openRaceSettings("select");   // SETTINGS keeps the picker’s storm / dusk draft
    await frames(2);
    G.raceWeather = "rain"; G.scheduleFlybyTrack();             // weather chip: no build input
    await frames(2);
    G.raceTimeOfDay = "night"; G.scheduleFlybyTrack();          // dusk -> night: the same dark world
    await frames(2);
    assert.equal(live, 1, "the first build is still in flight " + JSON.stringify({ starts, ends }));
    assert.deepEqual(starts, ["spa:dark"], "SETTINGS and the chips kept the build");
    assert.deepEqual(ends, [], "nothing was abandoned");

    G.raceTimeOfDay = "day"; G.scheduleFlybyTrack();            // a daylight session switches the build
    assert.ok(await until(() => starts.length === 2, 600), "a build-key change restarts the build");
    assert.deepEqual(ends, ["abandoned"]);
    await frames(8);
    G.raceTimeOfDay = "default"; G.scheduleFlybyTrack();        // day circuit: the same daylight world
    await frames(2);
    assert.equal(live, 1, "the second build is still in flight " + JSON.stringify({ starts, ends }));
    assert.deepEqual(starts, ["spa:dark", "spa:light"]);

    G.raceIntro(() => {});                                      // RACE! mid-build joins it
    assert.ok(await until(() => !live && G.track && G.track.def.id === "spa", 3000), "the joined build lands");
    await frames(10);
    assert.deepEqual(starts, ["spa:dark", "spa:light"], "RACE! started no build of its own");
    assert.deepEqual(ends, ["abandoned", "done"]);
    assert.equal(syncBuilds, 0, "and no synchronous rebuild either: the intro reuses the joined world");
    assert.equal(G.track.def.id, "spa");
  } finally { h.close(); }
});

test("a sprint's STRATEGY and FORECAST preview the sprint distance; the GP after it previews the base (#6341)", async () => {
  // SEASON SETUP ▸ SPRINT ON, 5 LAPS: the green arms SeasonCal.lapsFor(5) = 2 on the sprint leg,
  // so the sheet's stint plan and MIXED forecast must read 2 there and 5 for the Grand Prix.
  const asked = [];
  const g2 = await createGame({ track: "monza", carMeshes: false, storage: { tyreWear: "real" }, onSandbox: (S) => {
    let real;
    Object.defineProperty(S, "WeatherArc", { configurable: true, get: () => real, set: (v) => {
      real = Object.assign({}, v, { create: (...a) => {
        const w = v.create(...a), prev = w.previewArc;
        w.previewArc = (o) => { asked.push(o && o.laps); return prev(o); };
        return w;
      } });
    } });
  } });
  try {
    const G = g2.G, S = vm.runInContext("SeasonCal", g2.ctx), T = vm.runInContext("Tracks", g2.ctx);
    G.flow = "season"; G.timeTrial = false; G.raceTyreWear = "real";
    const r = S.applyConfig(Object.assign(S.fresh(), { quali: false, sprint: true, laps: 5, trackIds: ["monza", "spa"] }));
    assert.ok(r.ok && r.season, "the sprint season applies");
    G.season = r.season; G.trackIdx = T.LIST.findIndex((d) => d.id === "monza");
    const sprint = S.lapsFor(5, G.season);
    assert.equal(S.stage(G.season), "sprint", "round 1 opens on its sprint leg");
    assert.ok(sprint < 5, `anti-vacuity: the sprint divides 5 laps (${sprint})`);
    assert.ok(G.pits && G.pits.zoneOf(), "monza's pit complex is built: the plan assertions run");
    const plans = [], planFor = G.pits.planFor;
    G.pits.planFor = function (...a) { plans.push(a[2]); return planFor.apply(this, a); };
    const paint = () => { plans.length = 0; asked.length = 0; G.raceLaps = 5; G.openRaceSettings("select"); };
    G.openRaceSettings("select"); G.raceChangeable = true;   // the round stages stable (#7319 R4); MIXED is picked on its sheet
    paint();
    assert.equal(G.raceLaps, 5, "#rs-laps keeps the editable base distance");
    assert.ok(plans.length > 0 && asked.length > 0, `both previews painted (plan ${plans}, forecast ${asked})`);
    assert.deepEqual([...new Set(plans)], [sprint], "STRATEGY plans the sprint's laps");
    assert.deepEqual([...new Set(asked)], [sprint], "FORECAST previews the sprint's laps");
    G.season = Object.assign({}, G.season, { stage: "race" });
    assert.equal(S.stage(G.season), "race");
    paint();
    assert.deepEqual([...new Set(plans)], [5], "the Grand Prix after it plans the base distance");
    assert.deepEqual([...new Set(asked)], [5], "…and forecasts it");
    G.pits.planFor = planFor;
  } finally { g2.close(); }
});

test("Daily Standard paints the fixed car during setup before the bundle prepares the selection", () => {
  const G = g.G;
  const prevTeam = G.teamIdx;
  const picker = G.$("cs-model"), previousCar = picker.value;
  const tracks = G.$("sel-tracks");
  const shelf = g.sandbox.document.createElement("div");
  shelf.appendChild(tracks);
  try {
    const personal = g.sandbox.Teams.LIST.findIndex(t => t.id === "ferrari");
    picker.value = "F3";
    G.teamIdx = personal;
    const plan = G.daily.select("2026-12-04");
    G.teamIdx = personal; // simulate the unprepared selection while the session stub is live
    G.buildSelect({ inPlace: true });
    assert.equal(G.$("sel-car").disabled, true);
    assert.equal(G.$("sel-car-current").textContent, "MCLAREN", "the fixed challenge suppresses the personal F3 choice");
    G.openRaceSettings("select");
    assert.equal(G.$("rs-go").textContent, "START DAILY STANDARD");
    assert.match(G.$("rs-summary").textContent, /2026-12-04.*4 LAPS.*mclaren.*works car/i);
    G.daily.stop();
    G.teamIdx = personal;
    const openPlan = G.daily.select("2026-12-04", "open");
    G.buildSelect({ inPlace: true });
    assert.equal(G.$("sel-car").disabled, false);
    assert.equal(G.$("sel-car-current").textContent, "F3 · SCUDERIA FERRARI");
    assert.equal(G.$("sel-car").getAttribute("aria-label"), "Change car, F3, Scuderia Ferrari");
    G.openRaceSettings("select");
    assert.equal(G.$("rs-go").textContent, "START DAILY OPEN");
    assert.match(G.$("rs-summary").textContent, /ferrari/i);
    assert.deepEqual([openPlan.trackId, openPlan.weather, openPlan.tod], [plan.trackId, plan.weather, plan.tod]);
  } finally {
    picker.value = previousCar;
    tracks.parentNode = tracks.parentElement = null;
    G.daily.stop();
    G.teamIdx = prevTeam;
    G.timeTrial = false;
  }
});

test("#14170 f6: Race Settings opens with the dialog and its .sheet-body at scrollTop 0, after showModal", async () => {
  // The inert DOM is flat, so hand the dialog its real .sheet-body (index.html: <div class="sheet-body pane" id="rs-body">).
  const rs = g.G.$("race-settings"), bodies = [g.G.$("rs-body")], qsa = rs.querySelectorAll;
  rs.querySelectorAll = (q) => (q === ".sheet-body" ? bodies : qsa.call(rs, q));
  for (const b of [rs, ...bodies]) b.scrollTop = 350;
  g.G.openRaceSettings("career");
  // A closed dialog.screen is display:none until TopModal's showModal microtask: the reset waits for it.
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual([rs, ...bodies].map((b) => b.scrollTop), [rs, ...bodies].map(() => 0));
  rs.querySelectorAll = qsa; rs.hidden = true;
});

// #14175 m3: REVERSED (revchamp) is a championship rule; the one-off menu never offers it, and gridOrderFor
// only applies it in a championship. A saved one-off "revchamp" seeds champGrid, then reads TIER.
test("a saved one-off revchamp grid seeds the championship rule and runs as tier (#14175)", async () => {
  const h = await createGame({ track: null, storage: { raceGrid: "revchamp", champGrid: null } });
  try { assert.deepEqual([h.G.raceGrid, h.G.champGrid], ["tier", "revchamp"]); } finally { h.close(); }
});

// #16460. Each case leaves the shared game as it found it.
function restoring(fn) {
  const G = g.G, S = g.sandbox.SeasonCal, cam = G.setupCam, pick = cam.raceModel, season0 = G.season, cfg0 = JSON.parse(JSON.stringify(S.config()));
  const was = ["flow", "session", "trackIdx", "raceTimeOfDay", "raceWeather", "raceLaps"].map((k) => [k, G[k]]);
  try { fn(G, S, cam); } finally {
    cam.raceModel = pick; S.setConfig(cfg0); G.season = season0;
    G.timeTrial = false; G.seasonMode = false;
    for (const [k, v] of was) G[k] = v;
    G.store.rawDel("sunsetArc"); G.store.rawDel("raceDraft"); G.resetRaceDraft();
  }
}
const nightAt = (id) => !!tracks().LIST[idx(id)].night;

test("#16460 m2: the line by START names the class that races and the time of day", () => restoring((G, S, cam) => {
  const sheet = (tod) => { G.raceTimeOfDay = tod; g.made.RaceSettings.buildRaceSettings(); return G.$("rs-summary").textContent.split(" · "); };
  assert.ok(nightAt("bahrain") && !nightAt("monza"), "anti-vacuity");
  G.timeTrial = false; G.seasonMode = false; G.flow = "gp"; G.session = "race";
  open("bahrain", false);
  let line = sheet("default");
  assert.equal(line[1], "F1");
  assert.equal(line[2], "NIGHT", "DEFAULT at a night circuit");
  assert.equal(line.at(-1).toUpperCase(), g.sandbox.Teams.LIST[G.teamIdx].name.toUpperCase(), "the team is last, so a cut takes its name first");
  cam.raceModel = () => ({ id: "GT" });
  line = sheet("dawn");
  assert.deepEqual(line.slice(1, 3), ["GT", "DAWN"]);
  G.store.set("sunsetArc", true);
  assert.equal(sheet("dusk")[2], "SUNSET → NIGHT");
  G.store.set("sunsetArc", false);
  assert.equal(sheet("dusk")[2], "DUSK");
  open("monza", false);
  assert.equal(sheet("default")[2], "DAY");
  // A championship races F1 whatever CAR MODEL still shows.
  G.seasonMode = true; G.flow = "season"; G.season = S.applyConfig(S.fresh()).season;
  line = sheet("dusk");
  assert.deepEqual(line.slice(1, 3), ["F1", "DUSK"]);
}));

test("#16460 m2: a daily challenge's line shows its time once", () => restoring((G) => {
  try {
    const plan = G.daily.select("2026-12-04", "open");
    G.openRaceSettings("select");
    const line = G.$("rs-summary").textContent.split(" · "), word = plan.tod.toUpperCase();
    assert.notEqual(word, "DEFAULT", "anti-vacuity");
    assert.equal(line.filter((p) => p === word).length, 1, String(line));
    assert.ok(line.includes("F1"));
  } finally { G.daily.stop(); }
}));

test("#16460 m2: picking a CAR MODEL tile repaints the line", () => {
  let moved = null, model = null, watched = null;
  const h = sheet({ raceModel: () => model, beforeCreate(ctx) {
    ctx.MutationObserver = class { constructor(f) { moved = f; } observe(el, o) { watched = { el, subtree: o.subtree, attrs: [...o.attributeFilter] }; } };
  } });
  const cls = () => h.dom.byId("rs-summary").textContent.split(" · ")[0];
  h.at("spa"); h.dom.byId("race-settings").hidden = false;
  assert.deepEqual([watched.el === h.dom.byId("rs-body"), watched.subtree, watched.attrs], [true, true, ["aria-checked"]], "the attribute SettingRow.tiles moves");
  assert.equal(cls(), "F1");
  model = { id: "F3" }; moved();
  assert.equal(cls(), "F3");
  let writes = 0, line = h.dom.byId("rs-summary").textContent;
  Object.defineProperty(h.dom.byId("rs-summary"), "textContent", { get: () => line, set(v) { writes++; line = v; } });
  moved();
  assert.equal(writes, 0, "aria-live: an unchanged line is not written again");
});

test("#16460 m1: hourFor reads the hour a start would use and stages nothing", () => restoring((G, S) => {
  const rs = g.made.RaceSettings, hour = (id) => rs.hourFor(tracks().LIST[idx(id)]);
  const state = () => [G.raceTimeOfDay, G.raceWeather, G.raceLaps, G.trackIdx, JSON.stringify(G.store.get("raceDraft", null))];
  const reads = (ids) => { const s = state(), out = ids.map(hour); assert.deepEqual(state(), s, "a read"); return out; };
  // One-off race: this circuit's own pick; any other opens on the remembered setup.
  G.timeTrial = false; G.seasonMode = false; G.flow = "gp"; G.session = "race";
  G.store.set("raceDraft", { laps: "3", weather: "dry", tod: "dawn", mixed: false });
  open("bahrain", false);
  G.raceTimeOfDay = "night";
  assert.deepEqual(reads(["bahrain", "monza"]), ["night", "dawn"]);
  // Time Trial: last race's hour does not follow it in; one changed here does, for this circuit only.
  G.timeTrial = true;
  assert.deepEqual(reads(["bahrain"]), ["default"], "not staged yet: the sheet will reset it");
  G.openRaceSettings("select");
  G.raceTimeOfDay = "dusk";
  assert.deepEqual(reads(["bahrain", "monza"]), ["dusk", "default"]);
  G.trackIdx = idx("monza");
  assert.deepEqual(reads(["bahrain", "monza"]), ["default", "default"], "another circuit keeps its own hour");
  // game.js hands the picker this reader: its card for Monza must not take Bahrain's DUSK.
  const card = () => { G.updateTrackPreview(); return G.$("sel-preview-facts").children.map((b) => b.textContent).join(); };
  assert.equal(card(), "");
  G.trackIdx = idx("bahrain");
  assert.equal(card(), "DUSK");
  G.trackIdx = idx("monza");
  // A championship round, the same way.
  G.timeTrial = false; G.seasonMode = true; G.flow = "season"; G.season = S.applyConfig(S.fresh()).season;
  assert.deepEqual(reads(["monza"]), ["default"]);
  G.openRaceSettings("select");
  G.raceTimeOfDay = "night";
  assert.deepEqual(reads(["monza", "bahrain"]), ["night", "default"]);
}));

test("#16460 m1: hourFor in a VS FRIEND room is the host's hour everywhere; a challenge link's is its own circuit's", () => {
  const LIST = [{ id: "spa" }, { id: "monaco" }], h = sheet();
  const hours = () => LIST.map((t) => h.rs.hourFor(t));
  h.rs.setNetRoom(true); h.G.raceTimeOfDay = "night";
  assert.deepEqual(hours(), ["night", "night"]);
  h.rs.setNetRoom(false);
  h.G.session = "tt";
  const guest = { track: "monaco", cond: { weather: "rain", tod: "dusk" } };
  h.ctx.GhostShare = { guest: () => guest, takeCond: () => null };
  assert.deepEqual(hours(), ["default", "dusk"]);
  assert.ok(guest.cond, "a read leaves the link's conditions for the sheet");
});
