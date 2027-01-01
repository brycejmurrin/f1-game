/* race-setup-sheets.test.mjs — unit pins for Race Settings CUSTOM / weekend
 * header chrome and Season SETUP scroll + preset wrap (#1016/#1082 layer).
 *
 * Race Settings: when laps/weather/… match no named preset (e.g. 3 laps), the
 * preset row lights CUSTOM instead of nothing; FULL WEEKEND keeps
 * START QUALIFYING on the CTA and the H2 says WEEKEND · QUALIFYING FIRST.
 * Season SETUP: one themed scroll on narrow, paired themed thumbs without a
 * ScrollFade double bar at 1280, FULL…REVERSE chips wrap with no orphan.
 *
 * Owned sources: js/race/race-settings.js, css/race-setup.css,
 * js/career/season-ui.js (season chrome already on tip from #1082).
 *
 * Run: node --test tests/unit/race-setup-sheets.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
import { readCssSource } from "../helpers/css-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const raceCss = () => cssRules(fs.readFileSync(path.join(ROOT, "css/race-setup.css"), "utf8"));
const menusFamily = () => cssRules(readCssSource("css/menus.css"));
const seasonUi = () => fs.readFileSync(path.join(ROOT, "js/career/season-ui.js"), "utf8");

function RaceSettings() {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/weather-arc.js"), "utf8"), ctx, { filename: absSrc("js/race/weather-arc.js") });   // WeatherArc.IDS (#7883 R5)
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "js/race/race-settings.js"), "utf8")
      .replace(/^const RaceSettings\b/m, "var RaceSettings"),
    ctx, { filename: absSrc("js/race/race-settings.js") },
  );
  return ctx.RaceSettings;
}

const RS = RaceSettings();

function sheet(o = {}) {
  const dom = makeDom();
  const ctx = vm.createContext({
    document: dom.document, Screens: screensStub((id) => dom.document.getElementById(id)),
    Log: { info() {}, warn() {} },
    queueMicrotask, I18n: { t: (_k, _v, d) => d },
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/weather-arc.js"), "utf8"), ctx, { filename: absSrc("js/race/weather-arc.js") });   // WeatherArc.IDS (#7883 R5)
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, "js/race/race-settings.js"), "utf8")
      .replace(/^const RaceSettings\b/m, "var RaceSettings"),
    ctx, { filename: absSrc("js/race/race-settings.js") },
  );
  const disk = new Map();
  const store = {
    get: (k, d) => (disk.has(k) ? JSON.parse(disk.get(k)) : d),
    set: (k, v) => { disk.set(k, JSON.stringify(v)); return true; },
  };
  const LIST = [{ id: "spa", name: "Spa", gpLaps: 44 }, { id: "monaco", name: "Monaco", gpLaps: 79 }];
  // Seed the three named presets so paintPresetState can toggle them.
  const row = dom.byId("rs-presets");
  row.className = "preset-row balanced-row";
  for (const id of ["quick", "weekend", "endurance"]) {
    const b = dom.document.createElement("button");
    b.id = "rs-preset-" + id;
    b.type = "button";
    b.className = "preset-btn";
    b.setAttribute("data-rs-preset", id);
    b.textContent = id.toUpperCase();
    row.appendChild(b);
  }
  const G = {
    flow: "gp", session: "race", trackIdx: 0, season: null, daily: null,
    netLobby: { roomChanged() {} },
    raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "default", raceChangeable: false,
    wxArcPlan: null, difficulty: "hard", raceGrid: "tier", champGrid: "champ",
    raceReliability: "off", raceTyreWear: "off", raceDirtyAir: "off",
    duel: false, duelLegend: "", soundOn: false, teamIdx: 0, pits: null, aiPace: "scripted",
    cautionInfo: () => ({ enabled: false }),
    $: (id) => dom.byId(id), store, GAME_LAPS: 3, TT_LAPS: 4,
    scheduleFlybyTrack() {}, setCautionEnabled() {}, startRace() {}, buildSelect() {},
    els: { selGo: dom.byId("sel-go") }, openGarage() {},
  };
  // Mirror game.js: raceQuali is a view of the grid rule (quali | rev10).
  Object.defineProperty(G, "raceQuali", {
    configurable: true,
    get() { return G.raceGrid === "quali" || G.raceGrid === "rev10"; },
    set(v) {
      const on = G.raceGrid === "quali" || G.raceGrid === "rev10";
      if (!!v !== on) G.raceGrid = v ? "quali" : "tier";
    },
  });
  Object.assign(G, o);
  const rows = {};   // each row as wireButtons wired it: rows[id].write(v) is the player's pick
  const rs = ctx.RaceSettings.create(G, {
    GameAudio: {}, Tracks: { LIST },
    SettingRow: { paint() {}, disable() {}, wire(id, spec) { rows[id] = spec; } },
    DrivingLine: { mode: () => "off", setMode: (v) => v },
    SeasonCal: { formatLaps: (n) => n, quali: () => !!G.champQuali },
    qualiResults: () => null, openQuali() {}, enableTilt() {},
    getSteerMode: () => "buttons", buildStandings() {}, raceIntro: (go) => go(),
    // game.js's predicate, shaped as game.js builds it (one-off: the grid rule, not TT, not a real race)
    gridFromQuali: () => !!G.raceQuali && G.session !== "tt",
  });
  rs.wireButtons();
  return { G, rs, dom, LIST, rows };
}

// ── Race Settings: pure match + title ────────────────────────────────────────

test("matchPreset: 3-lap default draft is CUSTOM (null); weekend/quick/endurance match", () => {
  const full = 57;
  assert.equal(RS.matchPreset({
    laps: 3, weather: "dry", mixed: false, time: "default",
    difficulty: "hard", grid: "tier", reliability: "off", tyres: "off",
  }, full), null, "default 3 laps matches no named preset");

  assert.equal(RS.matchPreset(RS.presetValues("quick", full), full), "quick");
  assert.equal(RS.matchPreset(RS.presetValues("weekend", full), full), "weekend");
  assert.equal(RS.matchPreset(RS.presetValues("endurance", full), full), "endurance");

  const almost = Object.assign({}, RS.presetValues("weekend", full), { laps: 3 });
  assert.equal(RS.matchPreset(almost, full), null, "weekend with 3 laps is CUSTOM");
});

test("sheetTitle: WEEKEND · QUALIFYING FIRST when weekend matches and quali is next", () => {
  assert.equal(RS.sheetTitle({ matched: "weekend", qualifies: true }), "WEEKEND · QUALIFYING FIRST");
  assert.equal(RS.sheetTitle({ matched: "weekend", qualifies: false }), "RACE SETTINGS",
    "after quali the weekend header yields to RACE SETTINGS");
  assert.equal(RS.sheetTitle({ matched: null, qualifies: true }), "RACE SETTINGS",
    "manual quali grid alone does not rename the sheet");
  assert.equal(RS.sheetTitle({ practice: true, matched: "weekend", qualifies: true }), "PRACTICE SETTINGS");
  assert.equal(RS.sheetTitle({ timeTrial: true }), "TIME TRIAL SETTINGS");
  assert.equal(RS.sheetTitle({ netRoom: true, matched: "weekend", qualifies: true }), "RACE SETTINGS");
});

test("paintPresetState lights CUSTOM when no preset matches; weekend lights weekend", () => {
  const h = sheet();
  h.rs.openRaceSettings("select");
  const row = h.dom.byId("rs-presets");
  const custom = h.dom.byId("rs-preset-custom");
  assert.ok(custom, "CUSTOM chip is minted into #rs-presets");
  assert.equal(custom.getAttribute("data-rs-preset"), null, "CUSTOM is not a writable preset");
  assert.equal(custom.getAttribute("aria-disabled"), "true");
  assert.equal(custom.children[0] && custom.children[0].textContent, "change any setting",
    "CUSTOM hint tells the player how it lights, not a tap target (Pages recheck 2026-10-08)");
  assert.ok(custom.classList.contains("active"), "3-lap open lights CUSTOM");
  assert.equal(custom.getAttribute("aria-pressed"), "true");
  assert.equal(row.getAttribute("data-rs-match"), "custom");
  for (const id of ["quick", "weekend", "endurance"]) {
    assert.equal(h.dom.byId("rs-preset-" + id).classList.contains("active"), false);
  }

  assert.equal(h.rs.applyPreset("weekend"), true);
  h.rs.openRaceSettings("select");
  assert.equal(h.dom.byId("rs-preset-weekend").classList.contains("active"), true);
  assert.equal(h.dom.byId("rs-preset-custom").classList.contains("active"), false);
  assert.equal(row.getAttribute("data-rs-match"), "weekend");
  assert.equal(h.dom.byId("dlg-racesettings").textContent, "WEEKEND · QUALIFYING FIRST",
    "weekend + quali grid renames the H2; CTA stays START QUALIFYING");
  assert.equal(h.dom.byId("rs-go").textContent, "START QUALIFYING");
});

test("SUNSET → NIGHT after ENDURANCE lights CUSTOM; DUSK is still ENDURANCE (#16214 m3)", () => {
  const h = sheet(), lit = (id) => h.dom.byId("rs-preset-" + id).classList.contains("active");
  h.rs.openRaceSettings("select");   // the first open stages the circuit's draft; the player picks on it
  h.rs.applyPreset("endurance");
  h.rs.openRaceSettings("select");
  assert.equal(lit("endurance"), true, "precondition: the preset lights itself");
  h.rows["rs-time"].write("sunset");   // a row pick repaints the sheet itself
  assert.deepEqual([lit("endurance"), lit("custom")], [false, true], "the sunset arc is not the preset's fixed DUSK");
  h.rows["rs-time"].write("dusk");
  assert.deepEqual([lit("endurance"), lit("custom")], [true, false], "back on DUSK it is ENDURANCE again");
});

test("the preset match reads the grid rule the GRID row shows, in a championship too (#16426 m3)", () => {
  // The summary is painted for every flow; the tiles themselves are hidden in a championship.
  const open = (o) => {
    const h = sheet(o);
    h.rs.openRaceSettings("select");
    const v = RS.presetValues("weekend", 44);
    Object.assign(h.G, { raceLaps: v.laps, raceWeather: v.weather, raceChangeable: v.mixed, raceTimeOfDay: v.time,
      difficulty: v.difficulty, raceReliability: v.reliability, raceTyreWear: v.tyres });
    h.rs.openRaceSettings("select");
    return { lit: h.dom.byId("rs-preset-weekend").classList.contains("active"), fold: h.dom.byId("rs-presets").parentElement.querySelector("summary").textContent,
      title: h.dom.byId("dlg-racesettings").textContent };
  };
  const gp = open({ raceGrid: "quali", champGrid: "champ" });
  assert.deepEqual([gp.lit, gp.fold], [true, "PRESET · FULL WEEKEND"], "a single race matches on its own rule");
  const champ = open({ flow: "season", raceGrid: "quali", champGrid: "champ" });
  assert.deepEqual([champ.lit, champ.fold], [false, "PRESET · CUSTOM"], "STANDINGS matches no preset, whatever the one-off's rule is");
  const forced = open({ flow: "season", raceGrid: "tier", champGrid: "champ", champQuali: true });
  assert.deepEqual([forced.lit, forced.title], [true, "WEEKEND · QUALIFYING FIRST"], "a championship that forces qualifying is the full weekend");
});

test("rsTime(), which the loading card reads too, is SUNSET for a solo Grand Prix alone (#16426 m1)", () => {
  const h = sheet({ raceTimeOfDay: "dusk" });
  assert.equal(h.rs.rsTime(), "dusk", "plain dusk");
  h.G.store.set("sunsetArc", true);
  assert.equal(h.rs.rsTime(), "sunset");
  h.G.flow = "season"; assert.equal(h.rs.rsTime(), "dusk", "a leftover pick never reaches a championship");
  h.G.flow = "gp"; h.G.session = "tt"; assert.equal(h.rs.rsTime(), "dusk");
  h.G.session = "race"; h.G.raceTimeOfDay = "night"; assert.equal(h.rs.rsTime(), "night");
});

test("preset disclosure keeps its open state and hides when presets do not apply", () => {
  const h = sheet();
  h.rs.openRaceSettings("select");
  const row = h.dom.byId("rs-presets");
  const fold = row.parentElement;
  assert.equal(fold.id, "rs-preset-options");
  assert.match(fold.querySelector("summary").textContent, /CUSTOM/);
  fold.open = true;
  h.rs.applyPreset("quick");
  h.rs.openRaceSettings("select");
  assert.equal(row.parentElement, fold, "draft paints reuse the existing disclosure");
  assert.equal(fold.open, true, "repainting does not close a player-opened disclosure");
  assert.match(fold.querySelector("summary").textContent, /QUICK RACE/);
  h.G.session = "tt";
  h.rs.openRaceSettings("select");
  assert.equal(row.hidden, true);
  assert.equal(fold.hidden, true, "time trial must not leave an empty preset summary");
});

test("setting help preserves descriptions, open state and hidden-row ownership across paints", () => {
  const h = sheet();
  const body = h.dom.byId("rs-body");
  const move = (parent, node) => {
    // mini-dom intentionally does not implement native appendChild reparenting.
    if (node.parentElement) node.parentElement.removeChild(node);
    parent.appendChild(node);
    return node;
  };
  const seed = (id, labelText, attributes = {}) => {
    const row = move(body, h.dom.byId(id));
    row.className = "set-row";
    const label = h.dom.document.createElement("span");
    label.className = "tune-label";
    label.textContent = labelText;
    row.appendChild(label);
    const control = move(row, h.dom.byId(id + "-sel"));
    const help = move(row, h.dom.byId(id + "-help"));
    help.className = "adv-help";
    help.textContent = "Original explanation for " + labelText;
    for (const [name, value] of Object.entries(attributes)) help.setAttribute(name, value);
    control.setAttribute("aria-describedby", help.id);
    return { row, control, help };
  };
  const weather = seed("rs-weather", "WEATHER");
  const mixed = seed("rs-mixed", "CONDITIONS");
  const duel = seed("rs-duel", "DUEL");
  const status = seed("rs-test-status", "STATUS", { role: "status" });
  const live = seed("rs-test-live", "FORECAST", { "aria-live": "polite" });

  h.rs.openRaceSettings("select");
  assert.equal(duel.help.parentElement, duel.row,
    "#rs-duel-help stays a visible direct child of #rs-duel (browser-ui-hunt containment)");
  assert.equal(duel.row.querySelectorAll("[data-rs-help]").length, 0,
    "Duel help is not wrapped in an optional disclosure");
  const fold = weather.help.parentElement;
  assert.equal(fold.tagName, "DETAILS");
  assert.equal(fold.hasAttribute("data-rs-help"), true);
  assert.equal(fold.querySelector("summary").textContent, "About weather");
  assert.equal(h.dom.byId("rs-weather-help"), weather.help, "the original description node survives");
  assert.equal(weather.control.getAttribute("aria-describedby"), weather.help.id,
    "the control retains its original description ID reference");
  assert.equal(weather.help.textContent, "Original explanation for WEATHER");
  assert.notEqual(fold.open, true, "optional help starts collapsed");
  fold.open = true;
  h.rs.applyPreset("quick");
  h.rs.openRaceSettings("select");
  assert.equal(weather.help.parentElement, fold, "a repaint reuses the original help disclosure");
  assert.equal(fold.open, true, "a repaint preserves the player's expanded explanation");
  assert.equal(weather.row.querySelectorAll("[data-rs-help]").length, 1, "help does not nest on repaint");
  assert.equal(status.help.parentElement, status.row, "status feedback stays outside optional disclosure");
  assert.equal(live.help.parentElement, live.row, "live feedback stays outside optional disclosure");

  const mixedFold = mixed.help.parentElement;
  mixedFold.open = true;
  h.G.session = "tt";
  h.rs.openRaceSettings("select");
  assert.equal(mixed.row.hidden, true);
  assert.equal(mixedFold.parentElement, mixed.row, "help stays inside the row hidden for Time Trial");
  assert.equal(mixed.help.parentElement, mixedFold);
  h.G.session = "race";
  h.rs.openRaceSettings("select");
  assert.equal(mixed.row.hidden, false);
  assert.equal(mixedFold.open, true, "returning to an applicable row preserves its explanation state");
});

test("race-setup.css keeps a display-only rule for #rs-preset-custom", () => {
  const rules = raceCss();
  assert.equal(decl(rules, "#rs-preset-custom", "cursor"), "default");
});

test("race presets restore balanced wrap and a --tap floor (phone portrait 2×2)", () => {
  const rules = raceCss();
  const tile = "#rs-presets.balanced-row > .preset-btn";
  assert.equal(decl(rules, tile, "flex"), "1 1 var(--balance-basis)",
    "must beat .preset-row .preset-btn { flex: 1; min-width: 0 } so wrap binds");
  assert.equal(decl(rules, tile, "min-width"), "min(100%, var(--balance-min))");
  assert.equal(decl(rules, tile, "min-height"), "var(--tap)",
    "preset tiles stay at the shared tap floor, not the secondary chip height");
  assert.equal(decl(rules, tile, "overflow"), "hidden");
  assert.equal(decl(rules, "#rs-presets > .preset-btn small", "-webkit-line-clamp"), null,
    "preset blurbs wrap in full; a line clamp ellipsised them at UI SIZE 150/200");
  assert.equal(
    decl(rules, "#rs-presets", "--balance-basis", { context: /max-width:\s*480px/ }),
    "calc(50% - var(--gap) * 0.5)",
    "local width ≤480px forces a 2×2 basis so FULL WEEKEND / ENDURANCE never share one ~70px column");
  assert.equal(
    decl(rules, "#rs-presets > .preset-btn small", "display", { context: /max-width:\s*480px/ }),
    "none",
    "narrow sheets hide captions so title and small cannot collide inside a tile");
  // Local sheet density owns the focused task; viewport orientation is not
  // a proxy for the room left after safe areas and UI enlargement.
  assert.equal(
    rules.filter((r) => r.context.some((c) => /orientation:\s*portrait/.test(c))).length, 0,
    "race-setup must not use orientation:portrait (menus.css family pin)");

});

// ── Season SETUP chrome (tip #1082; pin so this sheet suite owns both) ───────

test("season-setup uses dark color-scheme so native thumbs follow Apex chrome", () => {
  const rules = raceCss();
  assert.equal(decl(rules, "#season-setup", "color-scheme"), "dark");
  assert.equal(decl(rules, ':root[data-ui-theme="light"] #season-setup', "color-scheme"), "light");
});

test("paired panes theme thin scrollbars and suppress the ScrollFade double bar", () => {
  const rules = raceCss();
  const panes = '#ss-inner[data-pair="on"] :is(#ss-cal, #ss-pool)';
  assert.equal(decl(rules, panes, "scrollbar-width"), "thin");
  assert.equal(decl(rules, panes, "scrollbar-color"), "var(--scroll-thumb) transparent");
  assert.equal(decl(rules, panes, "--scroll-thumb"), "var(--plate-line)");
  assert.match(decl(rules, panes, "padding-bottom") || "", /var\(--pad\)/);
  assert.equal(
    decl(rules, '#ss-inner[data-pair="on"] :is(#ss-cal, #ss-pool).sf-scroll::before', "display"),
    "none");
  assert.ok(ruleFor(rules, /#ss-inner\[data-pair="on"\] :is\(#ss-cal, #ss-pool\)::-webkit-scrollbar-thumb/));
});

test("paired panes keep the sheet's side padding on their outer edges (#15708)", () => {
  const rules = raceCss();
  assert.equal(decl(rules, '#ss-inner[data-pair="on"] #ss-cal', "padding-left"), "var(--pad)");
  assert.equal(decl(rules, '#ss-inner[data-pair="on"] #ss-pool', "padding-right"), "var(--pad)");
});

test("stacked season setup keeps one themed scroll owner on #ss-body", () => {
  const rules = menusFamily();
  const body = '#ss-inner:not([data-pair="on"]) > #ss-body';
  assert.equal(decl(rules, body, "overflow-y"), "auto");
  assert.equal(decl(rules, body, "scrollbar-width"), "thin");
  assert.equal(decl(rules, body, "scrollbar-color"), "var(--scroll-thumb) transparent");
  assert.equal(decl(rules, body, "--scroll-thumb"), "var(--plate-line)");
  assert.match(decl(rules, body, "padding-bottom") || "", /var\(--pad\)/);
  assert.equal(decl(rules, '#ss-inner:not([data-pair="on"]) > #ss-body > .pane', "overflow"), "visible");
});

test("preset chips are a balanced-row with a quarter-row basis (no REVERSE orphan)", () => {
  assert.match(seasonUi(), /el\("div",\s*"chip-row balanced-row"\)/);
  const rules = raceCss();
  assert.equal(decl(rules, "#ss-presets", "--balance-basis"), "calc(25% - var(--gap) * 0.75)",
    "quarter-row basis packs eight chips as 4+4 (never a one-chip REVERSE orphan)");
  assert.equal(decl(rules, "#ss-presets", "--balance-min"), "3.75rem");
  assert.equal(decl(rules, "#ss-presets > .sel-chip", "max-width"), "calc(25% - var(--gap) * 0.75)",
    "long labels (2026 REAL) must not expand past a quarter-row");
});

// Moved from the deleted season-setup-chrome.test.mjs (its other four tests duplicated the ones above).
test(".track-row:hover is gated on (hover: hover) and (pointer: fine)", () => {
  const r = ruleFor(raceCss(), ".track-row:hover", "background");
  assert.ok(r && r.context.some((c) => /hover:\s*hover/.test(c) && /pointer:\s*fine/.test(c)));
});
