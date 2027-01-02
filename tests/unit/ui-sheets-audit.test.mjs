/* ui-sheets-audit.test.mjs — the PAUSE / SETTINGS / RESULTS sheet audit
 * (2026-09-02), pinned as BEHAVIOUR on tests/helpers/mini-dom.mjs.
 *
 * Every test here demonstrates a finding that was CONFIRMED without a
 * browser, and would have been red on the tree the audit started from:
 *   - RESULTS top-10 and the WORLD CHAMPION panel sorted by points alone,
 *     while STANDINGS used SeasonCal.rank (countback) — two screens, two
 *     orders, and on a points tie the wrong driver was crowned.
 *   - STANDINGS said "AFTER ROUND r" mid-weekend, when round r+1's sprint had
 *     already scored; from the pause menu its NEXT line named the race being
 *     driven as the next one.
 *   - The in-race two-tap reload confirm (RENDERER / THREE PATH / SCREENSHOTS
 *     / RESET RENDERER) never disarmed: an unconfirmed tap left "END THIS
 *     RACE & RELOAD?" on the row for the session and the flag outlived the
 *     race, so the NEXT race's first tap reloaded with no question. On the
 *     <select> the question was written as textContent, which replaces the
 *     options — the picker painted empty.
 *   - MUSIC & SOUND read "Music off" beside a MUSIC switch showing ON when the
 *     master SOUND gate was what was shut, and captioned the DEFAULT source
 *     "Built-in".
 * The Escape ladder and the short-viewport scroll rules are pinned from the
 * shell and the stylesheets so a regression there is a red test, not a
 * screenshot.
 *
 * Run: node --test tests/unit/ui-sheets-audit.test.mjs   (npm run test:tooling-fast)
 */
import { readCssSource } from "../helpers/css-source.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gameSource } from "../helpers/game-source.mjs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { seedGameAudioSignalBridge } from "../helpers/game-audio-signal-bridge.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";   // gfx-quality.js persists through GameStore.store's raw lane
import { ROOT, read } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

// Top-level `const X = (function(){…})()` lands in the VM's lexical scope, not
// on the sandbox object; `var` puts it where the sandbox can read it back.
const src = (p) => read(p).replace(/^const\b/gm, "var");
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

function stubStore() {
  const m = new Map();
  return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v), subscribe: () => () => {}, _map: m };
}

test("fold summaries preserve identical DOM, including normalized entities, and repaint changed content", () => {
  const ctx = vm.createContext({}); seedDom(ctx);
  const { paintFold } = vm.runInContext("Dom", ctx);
  let html = "", writes = 0;
  const target = {
    get innerHTML() { return html; },
    set innerHTML(v) {
      writes++;
      // The browser serializes parsed ampersands/entities rather than retaining
      // the input spelling. This fixture deliberately returns different bytes.
      html = v.replace(/&#38;/g, "&amp;").replace(/ &(?!amp;)/g, " &amp;");
    },
  };
  const bits = [["k", "MUSIC & SOUND"], ["on", "ON"], ["val", "& MY TRACKS"]];
  paintFold(target, bits);
  assert.equal(writes, 1, "the first render replaces the summary once");
  assert.equal(html, '<span data-fold="k">MUSIC &amp; SOUND</span><span data-fold="sep"> · </span><span data-fold="on">ON</span><span data-fold="sep"> · </span><span data-fold="val">&amp; MY TRACKS</span>');
  for (let i = 0; i < 100; i++) paintFold(target, bits.map((p) => p.slice()));
  assert.equal(writes, 1, "equivalent newly allocated inputs preserve the rendered nodes");
  bits[1] = ["off", "OFF"]; bits[2][1] = "2 TRACKS";
  paintFold(target, bits);
  assert.equal(writes, 2, "mutated dynamic fold state repaints immediately");
  assert.equal(html.includes('<span data-fold="off">OFF</span>'), true);
  assert.equal(html.includes('<span data-fold="val">2 TRACKS</span>'), true);
  html = "External summary replacement";
  paintFold(target, bits);
  assert.equal(writes, 3, "an outside DOM change cannot be hidden by the cache");
  paintFold(target, bits);
  assert.equal(writes, 3);
  paintFold(target, []);
  assert.equal(html, ""); assert.equal(writes, 4, "empty content clears the previous summary");
  paintFold(target, []); paintFold(null, bits);
  assert.equal(writes, 4, "empty and missing targets remain safe");
});

/* ── RESULTS / STANDINGS on the real SeasonCal ─────────────────────────── */
function bootResults({ state = "menu", season, cars, netPlay, seasonMode = true, globals = null, catalogue = null }) {
  const dom = makeDom();
  const tracks = ["bahrain", "jeddah", "melbourne"].map((id) => ({ id, name: id.toUpperCase(), gp: id + " GP", classic: false }));
  const sb = {
    Math, JSON, Object, Array, String, Number, Set, Map, isNaN, isFinite, parseInt, parseFloat, console,
    document: dom.document,
    GameStore: { store: stubStore() },
    Tracks: { LIST: tracks, SEASON: tracks },
    Teams: { ink: (t) => t && t.color, POINTS, LIST: [{ id: "red", name: "RED", color: [1, 0, 0] }, { id: "blue", name: "BLUE", color: [0, 0, 1] }] },
    GhostShare: { hasGuest: () => false }, GhostChallengeCard: { strip: () => null },
    Ghost: { snapshot: () => null, hasGhost: () => false, bestTime: () => Infinity, clear() {} },
    Career: { objectiveLabel: () => "", OBJ_BONUS: 0 },
    GameAudio: { finish() {} },
    ...globals,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  if (catalogue) { withI18n(ctx); ctx.I18n._installCatalog("de", catalogue); }
  seedLog(ctx);
  seedDom(ctx);
  seedSaveMigrate(ctx);   // season-cal delegates roundMap/finishMap to SaveMigrate
  vm.runInContext(src("js/career/season-cal.js"), ctx, { filename: absSrc("js/career/season-cal.js") });
  vm.runInContext(src("js/race/race-control.js"), ctx, { filename: absSrc("js/race/race-control.js") });   // shortRun: the sheet's points table
  vm.runInContext(src("js/ui/results-story.js"), ctx, { filename: absSrc("js/ui/results-story.js") });
  vm.runInContext(src("js/race/stewards-report.js"), ctx, { filename: absSrc("js/race/stewards-report.js") });
  vm.runInContext(src("js/ui/results-coach.js"), ctx, { filename: absSrc("js/ui/results-coach.js") });
  ensureGameModes(ctx);   // the sheet labels NEXT from the mode's results hook (#9562 m3)
  vm.runInContext(src("js/ui/results-sheet.js"), ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const SeasonCal = vm.runInContext("SeasonCal", ctx);
  const els = { results: dom.byId("results"), resultsTable: dom.byId("results-table"), resultsTitle: dom.byId("results-title"), resNext: dom.byId("res-next"), resMenu: dom.byId("res-menu") };
  const G = {
    $: (id) => dom.byId(id), els, season, cars, state, seasonMode,
    cssCol: (c) => "rgb(" + c.join(",") + ")", announce() {}, soundOn: false, careerSettlement: null,
    netPlay, track: { def: tracks[0], total: 5000 },
  };
  const api = vm.runInContext("GameResultsSheet", ctx).create(G);
  return { dom, G, api, SeasonCal, els, ctx };
}

function tiedSeason() {
  // Two drivers on equal points. `a` is first in the field order and scored
  // first (so a points-only sort and Object.entries order both put a first);
  // `b` has the win, so countback ranks b above a. SeasonCal.award writes
  // finishes as a per-position histogram — this is that shape, hand-built.
  const season = { round: 2, pts: { a: 25, b: 25 }, teamPts: { red: 25, blue: 25 }, driverCodes: { a: "AAA", b: "BBB" }, finishes: { a: [0, 1], b: [1] } };
  const cars = [
    { driverId: "a", code: "AAA", name: "Alpha", team: { id: "red", name: "RED", color: [1, 0, 0] }, isPlayer: true },
    { driverId: "b", code: "BBB", name: "Bravo", team: { id: "blue", name: "BLUE", color: [0, 0, 1] } },
  ];
  return { season, cars };
}

// mini-dom's textContent setter does not drop children (it is not a DOM), so
// each build starts from an emptied container here, as the browser would.
const clear = (el) => { el.children.length = 0; };
const rowsOf = (el) => el.children.flatMap((c) => c.classList.contains("res-row") ? [c] : c.getAttribute("data-results-part") === "ranking" ? rowsOf(c) : []);
const nameOf = (row) => row.children.find((c) => c.classList.contains("res-name")).textContent;

test("unscored practice results suppress points in every classification row while scored races retain them", () => {
  const { cars } = tiedSeason();
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.G.practice = true;
  h.api.buildResults(cars.slice());
  const points = () => rowsOf(h.els.resultsTable).map(r => r.children.find(c => c.classList.contains("res-pts")).textContent);
  const story = h.els.resultsTable.children.find(c => c.getAttribute("data-results-part") === "story");
  assert.equal(story.children[0].children[1].textContent, "Unscored session · P1");
  assert.deepEqual(points(), ["Unscored", "Unscored"]);
  assert.deepEqual(rowsOf(h.els.resultsTable).map(r => r.children[0].textContent), [1, 2]);
  clear(h.els.resultsTable); h.G.practice = false;
  h.api.buildResults(cars.slice());
  assert.deepEqual(points(), ["25 pts", "18 pts"]);
  const { season } = tiedSeason(); season.lastFl = cars[0].driverId;
  const scored = bootResults({ season, cars });
  scored.api.buildResults(cars.slice());
  assert.equal(rowsOf(scored.els.resultsTable)[0].children.find(c => c.classList.contains("res-pts")).textContent, "26 pts +FL");
});

test("RESULTS top-10 and the CHAMPION panel rank by countback, like STANDINGS", () => {
  const { season, cars } = tiedSeason();
  const h = bootResults({ season, cars });
  assert.equal(h.SeasonCal.rank(season, "a", "b") > 0, true, "precondition: SeasonCal.rank puts b (the win) above a");

  // The STANDINGS sheet — already on rank().
  h.api.buildStandings();
  const rankingKinds = parent => parent.children.filter(child => child.getAttribute("data-results-part") === "ranking")
    .map(child => child.getAttribute("data-ranking"));
  assert.deepEqual(rankingKinds(h.dom.byId("standings-body")), ["drivers", "constructors"],
    "arrangement can target each rebuilt standings table independently of its translated label");
  const standings = rowsOf(h.dom.byId("standings-body")).slice(0, 2).map(nameOf);
  assert.equal(standings[0], "BBB  Bravo");

  // The RESULTS sheet's "DRIVERS — AFTER ROUND" list must agree with it.
  h.api.buildResults(cars.slice());
  const table = h.els.resultsTable;
  assert.deepEqual(rankingKinds(table), ["race", "drivers", "constructors"]);
  const drivers = rowsOf(table).slice(cars.length, cars.length + 2).map(nameOf);
  assert.deepEqual(drivers, ["BBB  Bravo", "AAA  Alpha"], "results-sheet top-10 uses countback");
  assert.equal(h.els.resNext.textContent, "NEXT ROUND");

  // The title goes to the countback winner, not to whoever is first in the field.
  clear(table);
  h.api.buildChampion();
  assert.equal(h.els.resultsTitle.textContent, "WORLD CHAMPION");
  const banner = table.children[0];
  assert.equal(banner.textContent, "BBB  Bravo", "champion is decided by SeasonCal.rank");
  assert.equal(rowsOf(table).map(nameOf)[0], "BBB", "final standings agree with the banner");
  assert.equal(h.els.resNext.textContent, "MAIN MENU");
});

test("RESULTS and STANDINGS share the career constructor tie policy", () => {
  const { season, cars } = tiedSeason();
  const teams = [
    { id: "red", name: "RED", tier: 4, color: [1, 0, 0] },
    { id: "blue", name: "BLUE", tier: 2, color: [0, 0, 1] },
  ];
  const h = bootResults({ season, cars, globals: { Teams: { ink: (t) => t && t.color, POINTS, LIST: teams } } });
  h.api.buildStandings();
  assert.deepEqual(rowsOf(h.dom.byId("standings-body")).slice(2).map(nameOf), ["BLUE", "RED"]);
  h.api.buildResults(cars.slice());
  assert.deepEqual(rowsOf(h.els.resultsTable).slice(4).map(nameOf), ["BLUE", "RED"]);
  // Equal tiers use stable IDs, never the order teams first scored in.
  teams[0].tier = 2;
  assert.ok(h.SeasonCal.rankTeams(season, "blue", "red") < 0);
  assert.equal(h.SeasonCal.rankTeams(season, "red", "red"), 0);
  season.teamPts.red++;
  assert.ok(h.SeasonCal.rankTeams(season, "red", "blue") < 0, "points remain decisive");
});

test("RESULTS caps the translated constructors list at five while STANDINGS keeps the full table before the next venue", () => {
  const { season, cars } = tiedSeason();
  season.teamPts = { blue: 1234, red: 1234, retired: 900, unnamed: 800, amber: 700, violet: 600 };
  season.finishes["blue:0"] = [0, 2];
  season.finishes["red:0"] = [1];
  const red = { ...cars[0].team, tier: 4 }, blue = { ...cars[1].team, tier: 1 };
  const teams = [blue, red, { id: "unnamed", name: "", color: [0, 1, 0] },
    { id: "amber", name: "AMBER", color: [1, 1, 0] }, { id: "violet", name: "VIOLET", color: [1, 0, 1] }];
  const h = bootResults({ season, cars, catalogue: {
    "results.constructors": "KONSTRUKTEURE", "results.constructorStandings": "Konstrukteurswertung",
    "results.points": "{points} Punkte",
  }, globals: { Teams: { ink: (t) => t && t.color, POINTS, LIST: teams }, ShareCardChips: {
    available: () => false,
    append(parent, id) {
      const chips = h.dom.document.createElement("div");
      chips.id = id;
      parent.appendChild(chips);
    },
  } } });

  const expected = [
    ["1", "rgb(1,0,0)", "RED", "1.234 Punkte"],
    ["2", "rgb(0,0,1)", "BLUE", "1.234 Punkte"],
    ["3", "rgb(0.5,0.5,0.5)", "retired", "900 Punkte"],
    ["4", "rgb(0,1,0)", "unnamed", "800 Punkte"],
    ["5", "rgb(1,1,0)", "AMBER", "700 Punkte"],
    ["6", "rgb(1,0,1)", "VIOLET", "600 Punkte"],
  ];
  function constructorRows(parent, precedingPart) {
    const index = parent.children.findIndex(node => node.getAttribute("data-ranking") === "constructors");
    const list = parent.children[index];
    assert.equal(parent.children[index - 1].textContent, "KONSTRUKTEURE");
    assert.equal(parent.children[index - 2].getAttribute("data-ranking") || parent.children[index - 2].id, precedingPart);
    assert.equal(list.getAttribute("aria-label"), "Konstrukteurswertung");
    return list.children.map(({ children: [pos, swatch, name, points] }) => [pos.textContent, swatch.style.background, name.textContent, points.textContent]);
  }
  h.api.buildResults(cars.slice());
  assert.deepEqual(constructorRows(h.els.resultsTable, "drivers"), expected.slice(0, 5));
  h.api.buildStandings();
  const body = h.dom.byId("standings-body");
  assert.deepEqual(constructorRows(body, "standings-card"), expected);
  assert.equal(body.children.at(-2).getAttribute("data-ranking"), "constructors");
  assert.equal(body.children.at(-1).textContent, "NEXT: ROUND 3 — MELBOURNE (melbourne GP)");
});

test("a WATCHED real race (REAL REPLAY / HIGHLIGHTS) awards no badge and draws no YOUR RACE card; a driven one does", () => {
  // RealReplay.finish() ends a watched race through G.endRace -> buildResults,
  // with the FOLLOWED car as G.player (G.followCar). Nobody drove it: the sheet
  // handed the viewer licence badges and a "YOUR RACE · P1" for the winner's drive.
  const one = (watch) => {
    const onRace = [];
    const cars = ["a", "b", "c"].map((id, i) => ({ driverId: id, code: id.toUpperCase().repeat(3), name: id, best: 80 + i,
      finished: true, team: { id: "red", name: "RED", color: [1, 0, 0] }, isPlayer: i === 0, gridPos: 3 - i }));
    const h = bootResults({ season: null, cars, seasonMode: false, globals: {
      Badges: { setNotifier() {}, onRace: (r) => { onRace.push(r); return ["podium"]; }, labelOf: (id) => id.toUpperCase() },
      RealRace: { isWatch: () => watch, status: () => (watch ? { active: true, watch: true } : { active: false }) },
    } });
    h.G.player = cars[0];
    h.api.buildResults(cars.slice());
    const cards = h.els.resultsTable.children.filter((e) => e.classList.contains("res-personal"))
      .map((e) => e.children.map((x) => x.textContent).join(" | "));
    return { onRace, cards };
  };
  const watched = one(true);
  assert.equal(watched.onRace.length, 0, "a watched finish must not reach Badges.onRace");
  assert.deepEqual(watched.cards, [], "a watched finish draws no YOUR RACE / BADGE card: " + JSON.stringify(watched.cards));
  const driven = one(false);
  assert.equal(driven.onRace.length, 1, "a driven finish still earns badges");
  assert.equal(driven.onRace[0].grid, 3, "the grid slot reaches Badges for the recap's BEST OVERTAKE (#13596)");
  assert.ok(driven.cards.some((t) => /^YOUR RACE · P1/.test(t)), "a driven finish keeps its YOUR RACE card: " + JSON.stringify(driven.cards));
  assert.ok(driven.cards.some((t) => /^BADGE UNLOCKED/.test(t)), "and its badge card: " + JSON.stringify(driven.cards));
});

test("YOUR RACE says where you started, the places gained, your best lap and the penalty carried", () => {
  // The card the player reads without scrolling to their own row was a
  // position and a clock; the grid slot, best lap and penalty were on the
  // car (gridPos from game.js's grid build) and never shown.
  const card = (over, rest = {}) => {
    const team = { id: "red", name: "RED", color: [1, 0, 0] };
    const cars = ["a", "b", "c"].map((id, i) => ({ driverId: id, code: id.toUpperCase().repeat(3), name: id, team,
      best: 80 + i, finished: true, lap: 5, finishT: 400 + i, penalty: 0, gridPos: 3 - i, ...(i === 1 ? over : {}), ...(i === 0 ? rest : {}) }));
    const h = bootResults({ season: null, cars, seasonMode: false });
    h.G.player = cars[1];
    h.api.buildResults(cars.slice());
    const el = h.els.resultsTable.children.find((e) => e.classList.contains("res-personal"));
    return el.children[1].textContent;
  };
  const p2 = card({ isPlayer: true, gridPos: 5, penalty: 5 });
  assert.match(p2, /· FROM P5 \(▲3\)/, "started P5, finished P2: three places gained — " + p2);
  assert.match(p2, /· BEST 1:21\.000(?! ★)/, "a best lap that is not the race's fastest has no star — " + p2);
  assert.match(p2, /· PEN \+5s$/, "the penalty seconds the classification carried — " + p2);
  const lost = card({ isPlayer: true, gridPos: 1, best: 79 });
  assert.match(lost, /· FROM P1 \(▼1\) · BEST 1:19\.000 ★$/, "places lost read ▼; the field's fastest lap is starred, no penalty part — " + lost);
  const same = card({ isPlayer: true, gridPos: 2 }, { best: 85 });
  assert.match(same, /· FROM P2 · BEST/, "no places gained: no arrow — " + same);
});

test("a GUEST's RESULTS labels DNF from the host's verdict, not from its own reliability plan", () => {
  // Bug-hunt 2026-09-02 (UI, not landed in round 1): the order was the host's
  // (netOrder) but "(dnf)" / "DNF" came from this peer's own `retired`, drawn
  // off a different seed and race counter — so the two disagreed.
  const { season, cars } = tiedSeason();
  cars[1].retired = true; cars[1].dnf = "gearbox";      // Bravo parked HERE only
  const verdict = [{ d: "b", t: 95.2, p: 0, lap: 4 }, { d: "a", t: 0, p: 0, lap: 2, r: "engine" }];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => verdict };
  const h = bootResults({ season, cars, netPlay });
  h.api.buildResults([cars[1], cars[0]]);                 // the host's order: Bravo won, Alpha retired
  const rows = rowsOf(h.els.resultsTable).slice(0, 2);
  const pts = (row) => row.children.find((c) => c.classList.contains("res-pts")).textContent;
  assert.equal(nameOf(rows[0]), "BBB  Bravo", "a car the host timed finished, whatever this peer saw");
  assert.equal(pts(rows[0]), "25 pts");
  assert.equal(nameOf(rows[1]), "AAA  Alpha  (engine)", "the host's reason, when it sends one");
  assert.equal(pts(rows[1]), "DNF");
  // The host alone (no verdict) keeps its own flags — the single-player path is untouched.
  const solo = bootResults({ season, cars });
  solo.api.buildResults([cars[0], cars[1]]);
  assert.equal(nameOf(rowsOf(solo.els.resultsTable)[1]), "BBB  Bravo  (gearbox)");
});

test("a GUEST's RESULTS read NC, not DNF, for a running car the host marked not classified (#7416)", () => {
  const { season, cars } = tiedSeason();
  // The adopt path (game.js) copies the host's classified flag onto the guest's car.
  Object.assign(cars[1], { classified: true, finished: true, lap: 11 });
  Object.assign(cars[0], { classified: false, finished: false, lap: 8 });
  const verdict = [{ d: "b", t: 95.2, p: 0, lap: 11, classified: true, r: 0 }, { d: "a", t: 0, p: 0, lap: 8, classified: false, r: 0 }];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => verdict };
  const h = bootResults({ season, cars, netPlay });
  h.api.buildResults([cars[1], cars[0]]);
  const rows = rowsOf(h.els.resultsTable).slice(0, 2);
  const pts = (row) => row.children.find((c) => c.classList.contains("res-pts")).textContent;
  assert.equal(rows[1].children[0].textContent, "NC", "the host's verdict, as YOUR RACE reads it");
  assert.equal(pts(rows[1]), "0 pts", "not classified is not a retirement");
  assert.equal(pts(rows[0]), "25 pts");
});

test("a GUEST's RESULTS print the host's penalty reason beside the host's seconds (#8569)", () => {
  const team = { id: "red", name: "RED", color: [1, 0, 0] };
  const cars = [
    { driverId: "w", code: "WIN", name: "Winner", team, lap: 5, finishT: 100, penalty: 0, penaltyWhy: null },
    // The guest's own car carries a LOCAL reason and seconds the host disagrees with.
    { driverId: "p", code: "PEN", name: "Penalized", team, lap: 5, finishT: 102, penalty: 5, penaltyWhy: "false start", isPlayer: true },
    { driverId: "a", code: "AIC", name: "Ai", team, lap: 5, finishT: 104, penalty: 0, penaltyWhy: null },
  ];
  const host = [
    { d: "w", t: 100, p: 0, w: null, lap: 5, r: 0 },
    { d: "p", t: 102, p: 10, w: "overtaking under caution", lap: 5, r: 0 },
    { d: "a", t: 104, p: 5, w: "track limits", lap: 5, r: 0 },
  ];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => host };
  const h = bootResults({ season: null, cars, netPlay, seasonMode: false });
  h.G.player = cars[1];
  h.api.buildResults(cars.slice());
  const rows = rowsOf(h.els.resultsTable);
  assert.equal(nameOf(rows[1]), "PEN  Penalized  (+10s overtaking under caution)", "the host's seconds AND reason, not the local one");
  assert.equal(nameOf(rows[2]), "AIC  Ai  (+5s track limits)", "an AI car's host penalty says why");
  const card = h.els.resultsTable.children.find((e) => e.classList.contains("res-personal"));
  assert.match(card.children[1].textContent, /PEN \+10s \(overtaking under caution\)$/);
  // An older host that sends no reason: no local reason beside the host's seconds.
  const bare = bootResults({ season: null, cars, seasonMode: false,
    netPlay: { active: () => true, ownsClassification: () => false, peerResult: () => host.map(({ w, ...e }) => e) } });
  bare.api.buildResults(cars.slice());
  assert.equal(nameOf(rowsOf(bare.els.resultsTable)[1]), "PEN  Penalized  (+10s)");
});

test("race RESULTS shows host-corrected elapsed and same-lap gaps only when fields are present", () => {
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  const cars = [
    { driverId: "w", code: "WIN", name: "Winner", team: team("red", [1, 0, 0]), lap: 5, finishT: 100, penalty: 0 },
    // The local finish is earlier, but the host penalty makes this car five
    // seconds behind. This catches stale guest penalty/timing fields.
    { driverId: "p", code: "PEN", name: "Penalized", team: team("blue", [0, 0, 1]), lap: 5, finishT: 95, penalty: 0 },
    { driverId: "t", code: "TIE", name: "Tied", team: team("red", [1, 0, 0]), lap: 5, finishT: 100, penalty: 0 },
    { driverId: "l", code: "LAP", name: "Lapped", team: team("blue", [0, 0, 1]), lap: 4, finishT: 130, penalty: 0 },
    { driverId: "d", code: "DNF", name: "Retired", team: team("red", [1, 0, 0]), lap: 2, retired: true, dnf: "engine" },
  ];
  const host = [
    { d: "w", t: 100, p: 0, lap: 5, r: 0 },
    { d: "p", t: 95, p: 10, lap: 5, r: 0 },
    { d: "t", t: 100, p: 0, lap: 5, r: 0 },
    { d: "l", t: 130, p: 0, lap: 4, r: 0 },
    { d: "d", t: 0, p: 0, lap: 2, r: "engine" },
  ];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => host };
  const h = bootResults({ season: null, cars, netPlay, seasonMode: false });
  h.api.buildResults(cars.slice());
  const table = h.els.resultsTable;
  assert.match(table.children[0].textContent, /OFFICIAL WINNER ELAPSED.*WIN.*1:40\.00/);
  const rows = rowsOf(table);
  const gaps = (row) => row.children.flatMap((c) => c.children || [])
    .filter((c) => c.classList.contains("q-time")).map((c) => c.textContent);
  assert.deepEqual(gaps(rows[0]), []);
  assert.deepEqual(gaps(rows[1]), ["+5.000s"], "host penalty is included in the gap");
  assert.deepEqual(gaps(rows[2]), ["+0.000s"], "a timed tie is explicit instead of looking like missing data");
  assert.deepEqual(gaps(rows[3]), [], "lap-down finishers do not get same-lap timing");
  assert.match(nameOf(rows[4]), /\(engine\)/);

  // If the host did not send a winner elapsed time, suppress both the summary
  // and dependent gaps rather than falling back to this guest's stale fields.
  const missing = host.map((e) => e.d === "w" ? { d: e.d, t: null, p: e.p, lap: e.lap, r: e.r } : e);
  const noOfficial = bootResults({ season: null, cars, seasonMode: false,
    netPlay: { active: () => true, ownsClassification: () => false, peerResult: () => missing } });
  noOfficial.api.buildResults(cars.slice());
  assert.equal(noOfficial.els.resultsTable.children.some((e) => e.classList.contains("sel-label")), false);
  assert.equal(rowsOf(noOfficial.els.resultsTable).some((r) => r.children
    .flatMap((c) => c.children || []).some((c) => c.classList.contains("q-time"))), false);
  for (const partial of [host.slice(0, 1), host.slice().reverse()]) {
    const unclassified = bootResults({ season: null, cars, seasonMode: false,
      netPlay: { active: () => true, ownsClassification: () => false, peerResult: () => partial } });
    unclassified.api.buildResults(cars.slice());
    assert.equal(unclassified.els.resultsTable.children.some((e) => e.classList.contains("sel-label")), false,
      "partial or mismatched host classification cannot label a local order official");
  }
});

test("opening standings explain when points appear and keep the live round visible", () => {
  const { cars } = tiedSeason();
  const season = { round: 0, pts: {}, teamPts: {} };
  const h = bootResults({ season, cars, state: "race" });
  h.api.buildStandings();
  const body = h.dom.byId("standings-body");
  assert.equal(h.dom.byId("standings-title").textContent, "CHAMPIONSHIP STANDINGS");
  assert.equal(body.children.length, 2, "only the explanation and the round, no empty rankings or share chip");
  assert.equal(body.children[0].textContent, "Standings will appear after the first sprint or Grand Prix.");
  assert.equal(body.children[1].textContent.split(" — ")[0], "IN PROGRESS: ROUND 1");
});

// The STANDINGS sheet's SHARE CARD, built by the real ShareCardData, beside the sheet's own title.
function standingsCard(over) {
  const { season, cars } = tiedSeason();
  let card = null;
  const h = bootResults({ season: { ...season, ...over }, cars, globals: { ShareCardChips: {
    available: () => true, append(parent, id, build, name) { card = { model: build(), name }; } } } });
  vm.runInContext(src("js/share/share-card-data.js"), h.ctx, { filename: absSrc("js/share/share-card-data.js") });
  h.api.buildStandings();
  const marked = rowsOf(h.dom.byId("standings-body")).filter((r) => r.classList.contains("you")).map(nameOf);
  return { ...card, marked, title: h.dom.byId("standings-title").textContent };
}

test("STANDINGS and its share card mark the saved Season seat, not the last one-off GP's car (#15719)", () => {
  // The last grid has the player in a. A save with no seat (a career, or an older one) keeps the grid's answer.
  for (const [save, name, code] of [[{ you: "b" }, "BBB  Bravo", "BBB"], [{}, "AAA  Alpha", "AAA"]]) {
    const { marked, model } = standingsCard(save);
    assert.deepEqual(marked, [name]);
    assert.deepEqual(Array.from(model.rows.filter((r) => r.you), (r) => r.code), [code]);
  }
});

test("the STANDINGS share card names the sprint, or the round, its screen names (#15380)", () => {
  const config = { trackIds: ["bahrain", "jeddah", "melbourne"], sprint: true };
  const sprint = standingsCard({ round: 0, stage: "race", config });
  assert.equal(sprint.model.subtitle, "AFTER THE SPRINT, ROUND 1 / 3");
  assert.equal(sprint.title, "CHAMPIONSHIP — " + sprint.model.subtitle);
  assert.equal(sprint.name, "standings-sprint-1");
  const mid = standingsCard({ round: 2 });
  assert.equal(mid.title, "CHAMPIONSHIP — " + mid.model.subtitle);
  assert.equal(mid.model.trackName, "BBB LEADS");
  assert.equal(mid.name, "standings-round-2");
});

test("a finished season's STANDINGS share card names the world champion, not a leader (#15380)", () => {
  const final = standingsCard({ round: 3 });
  assert.equal(final.model.title, "FINAL CHAMPIONSHIP");
  assert.equal(final.model.trackName, "BBB IS WORLD CHAMPION", "countback names the champion; nobody LEADS a finished season");
});

test("title-screen STANDINGS names the next round from the saved season's calendar, not the setup one (#14744)", () => {
  const { cars } = tiedSeason();
  // The 2026 REAL ids, in order: the only calendar that renames Sepang's round.
  const real = ["albert_park", "shanghai", "suzuka", "miami", "montreal", "monaco", "catalunya", "redbull", "silverstone", "spa", "hungaroring",
    "zandvoort", "monza", "madrid", "baku", "sepang", "singapore", "cota", "mexico", "interlagos", "vegas", "qatar", "abudhabi"];
  const full = ["bahrain", "jeddah", ...real.filter((id) => id !== "madrid")];
  assert.equal(full.length, 24);
  const def = (id) => ({ id, name: id.toUpperCase(), gp: id + " GP", classic: false });
  const LIST = [...full, "madrid"].map(def);
  const nextLine = (setup, saved, round) => {
    const season = { round, pts: { a: 25, b: 18 }, teamPts: { red: 25, blue: 18 }, config: { trackIds: saved } };
    const h = bootResults({ season, cars, globals: { Tracks: { LIST, SEASON: LIST.slice(0, 24) } } });
    h.SeasonCal.setConfig({ trackIds: setup });
    h.SeasonCal.engage("gp");   // the title screen: outside the season flow
    h.api.buildStandings();
    return h.dom.byId("standings-body").children.at(-1).textContent;
  };
  assert.equal(nextLine(full, real, 15), "NEXT: ROUND 16 — SEPANG (Bahrain GP)");
  assert.equal(nextLine(real, full, 3), "NEXT: ROUND 4 — SHANGHAI (shanghai GP)");
  assert.equal(nextLine(real, full, 23), "NEXT: ROUND 24 — ABUDHABI (abudhabi GP)", "one round left: the 23-round setup calendar has no round 24");
});

test("STANDINGS title says which half of a sprint weekend it stands on, and the pause menu's NEXT line is the race in progress", () => {
  const { season, cars } = tiedSeason();
  // Sprint format on, and the sprint of round 3 has scored: season-cal leaves
  // round at 2 with stage "race" until the Grand Prix closes the weekend.
  const h = bootResults({ season, cars, state: "menu" });
  h.SeasonCal.setConfig({ sprint: true });
  h.SeasonCal.engage("season");
  assert.equal(h.SeasonCal.sprintOn(), true, "precondition: sprint weekends are on in a season");
  assert.equal(h.SeasonCal.rounds(), 3);

  const body = h.dom.byId("standings-body");
  const build = () => { clear(body); h.api.buildStandings(); };
  build();
  const title = () => h.dom.byId("standings-title").textContent;
  const last = () => { const k = body.children; return k[k.length - 1].textContent; };
  assert.equal(title(), "CHAMPIONSHIP — AFTER ROUND 2 / 3");
  assert.match(last(), /^NEXT: ROUND 3 — MELBOURNE/);

  season.stage = "race";
  assert.equal(h.SeasonCal.midWeekend(season), true, "precondition: stage 'race' is mid-weekend");
  build();
  assert.equal(title(), "CHAMPIONSHIP — AFTER THE SPRINT, ROUND 3 / 3", "the sprint has scored: name round 3, not 'after round 2'");
  assert.match(last(), /^NEXT: GRAND PRIX, ROUND 3 — MELBOURNE/, "the next session is this round's Grand Prix");

  // From the pause menu the round is being driven.
  h.G.state = "race";
  delete season.stage;
  build();
  assert.equal(title(), "CHAMPIONSHIP — AFTER ROUND 2 / 3");
  assert.match(last(), /^IN PROGRESS: ROUND 3 — MELBOURNE/, "mid-race the line does not call this round the next one");

  season.round = 3;
  build();
  assert.equal(title(), "FINAL CHAMPIONSHIP");
  assert.doesNotMatch(last(), /^(NEXT|IN PROGRESS)/, "no next round after the last one");
});

/* ── RendererPicker's in-race reload confirm ──────────────────────────── */
// makeStorage: tests/helpers/storage-faults.mjs (#9290 m3).

function bootGfx() {
  // readyState "loading" defers init() to DOMContentLoaded so the DOM can be
  // shaped first: a real <select> (options + a textContent setter that wipes
  // them, which is what the DOM does) and a replaceable #pm-renderer.
  const dom = makeDom({ readyState: "loading" });
  // Strict lookups: the module injects rows only when their ids are ABSENT,
  // and mini-dom's auto-creating getElementById would tell it they exist.
  const realGet = dom.document.getElementById;
  dom.document.getElementById = (id) => (dom.has(id) ? realGet(id) : null);
  realGet("pm-gfx"); realGet("game");
  const realCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = realCreate(tag);
    if (String(tag).toLowerCase() === "select") {
      Object.defineProperty(el, "options", { get: () => el.children });
      Object.defineProperty(el, "textContent", {
        get: () => el.children.map((c) => c.textContent).join(""),
        set: () => { el.children.length = 0; },   // a text node replaces every <option>
        configurable: true,
      });
    }
    return el;
  };
  const old = realGet("pm-renderer");
  old.replaceWith = (next) => { const host = old.parentNode; host.insertBefore(next, old); host.removeChild(old); };
  const timers = [];
  let reloads = 0;
  let clock = 1000;
  const sb = {
    Math, JSON, Object, Array, String, Number, console,
    Date: { now: () => clock },
    document: dom.document,
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    location: { reload: () => { reloads++; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    addEventListener() {}, removeEventListener() {},
    // The picker only offers a stop whose files are in the tree. These tests
    // are about the two-tap race guard, not the spike-out, so state the
    // backends-present world they were written for.
    ApexRoster: { DEFERRED: { webgpu: ["w"], three: ["t"] } },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  seedStore(ctx);
  // Both halves of the old gfx-quality.js, in shell order: the GRAPHICS preset
  // button (GfxQuality) and the RENDERER picker that owns the reload confirm.
  vm.runInContext(src("js/perf/quality-preset.js"), ctx, { filename: absSrc("js/perf/quality-preset.js") });
  vm.runInContext(src("js/perf/renderer-picker.js"), ctx, { filename: absSrc("js/perf/renderer-picker.js") });
  dom.document.dispatchEvent({ type: "DOMContentLoaded" });
  const Gfx = vm.runInContext("RendererPicker", ctx);
  const sel = dom.byId("pm-renderer");
  assert.equal(sel.tagName, "SELECT", "precondition: the picker mounted as a <select>");
  assert.equal(sel.options.length, 3);
  const fire = (ms) => { for (const t of timers) if (t.fn && t.ms === ms) { const f = t.fn; t.fn = null; f(); } };
  const pendingReload = () => timers.some((t) => t.fn && t.ms === 350);
  const optText = () => sel.options.map((o) => o.textContent);
  return { dom, sb, Gfx, sel, fire, pendingReload, optText, reloads: () => reloads, body: dom.document.body, tick: (ms) => { clock += ms; } };
}

test("an unconfirmed in-race RENDERER tap keeps the picker's options, and the question expires", () => {
  const h = bootGfx();
  h.body.dataset.race = "1";
  h.sel.value = "three";
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.sel.dataset.armed, "1", "first tap arms");
  assert.equal(h.pendingReload(), false, "and does not reload");
  assert.equal(h.sb.localStorage.getItem("apex26.gfxBackend"), null, "and writes no preference");
  assert.equal(h.sel.options.length, 3, "the <select> keeps its three options while armed");
  assert.deepEqual(h.optText(), ["WEBGL2", "RENDERER: END THIS RACE & RELOAD?", "WEBGPU"], "the question sits on the option in view");

  h.fire(h.Gfx.ARM_MS);
  assert.equal(h.sel.dataset.armed, undefined, "the arm expires");
  assert.deepEqual(h.optText(), ["WEBGL2", "THREE.JS", "WEBGPU"], "and the labels come back");
  assert.equal(h.sel.value, "three", "the picker snaps back to the unset default renderer");
});

test("an in-race RENDERER confirm belongs to the value that asked (H29): a different pick re-asks instead of reloading", () => {
  const h = bootGfx();
  h.body.dataset.race = "1";
  h.sel.value = "webgl2";
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.sel.dataset.armed, "1", "first pick arms");
  h.sel.value = "three";   // a different renderer within the 5 s window
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.pendingReload(), false, "the other value is a NEW question, not the confirm of the first");
  assert.equal(h.sb.localStorage.getItem("apex26.gfxBackend"), null, "nothing is written");
  assert.equal(h.sel.dataset.armed, "1", "and it is armed for the new value");
  h.dom.dispatch(h.sel, { type: "change" });   // the deliberate second tap on the same value
  assert.equal(h.sb.localStorage.getItem("apex26.gfxBackend"), "three", "confirming the SAME value proceeds");
});

test("a stale arm never carries into the next race; out of a race it is cleared, not consumed", () => {
  const h = bootGfx();
  h.body.dataset.race = "1";
  h.sel.value = "three";
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.sel.dataset.armed, "1");
  // Quit to the menu and start another race. The expiry timer never fired —
  // a background tab throttles it — but the arm is older than the window.
  delete h.body.dataset.race;
  h.tick(h.Gfx.ARM_MS + 1);
  h.body.dataset.race = "1";
  h.sel.value = "three";
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.pendingReload(), false, "the new race's first tap must ASK, not reload");
  assert.equal(h.sel.dataset.armed, "1");
  // The deliberate second tap proceeds.
  h.dom.dispatch(h.sel, { type: "change" });
  assert.equal(h.pendingReload(), true, "second tap schedules the reload");
  assert.equal(h.sb.localStorage.getItem("apex26.gfxBackend"), "three");

  // RESET RENDERER: armed in a race, abandoned, then pressed from the title.
  const g2 = bootGfx();
  const reset = g2.dom.byId("pm-renderer-reset");
  g2.body.dataset.race = "1";
  g2.dom.dispatch(reset, { type: "click" });
  assert.equal(reset.textContent, "RESET RENDERER: END THIS RACE & RELOAD?");
  assert.equal(g2.pendingReload(), false);
  delete g2.body.dataset.race;
  g2.dom.dispatch(reset, { type: "click" });
  assert.equal(g2.pendingReload(), true, "no race: the tap proceeds");
  assert.equal(reset.textContent, "RESET RENDERER — RELOADING…", "the stale question was repainted before the reload label");
});

test("THREE PATH and SCREENSHOTS confirms expire back to their real labels", () => {
  const h = bootGfx();
  h.sb.localStorage.setItem("apex26.gfxBackend", "three");
  h.body.dataset.race = "1";
  const pathBtn = h.dom.byId("pm-three-path");
  h.dom.dispatch(pathBtn, { type: "click" });
  assert.equal(pathBtn.textContent, "THREE PATH: END THIS RACE & RELOAD?");
  assert.equal(h.pendingReload(), false);
  h.fire(h.Gfx.ARM_MS);
  assert.equal(pathBtn.textContent, "THREE PATH: AUTO", "expired: the label is the setting again");
  assert.equal(h.Gfx.readThreePath(), "auto", "nothing was written");

  h.sb.localStorage.setItem("apex26.gfxBackend", "webgpu");
  const shotBtn = h.dom.byId("pm-screenshots");
  h.dom.dispatch(shotBtn, { type: "click" });
  assert.equal(shotBtn.textContent, "SCREENSHOTS: END THIS RACE & RELOAD?");
  h.fire(h.Gfx.ARM_MS);
  assert.equal(shotBtn.textContent, "SCREENSHOTS: AUTO");
  assert.equal(h.Gfx.readShotMode(), "auto");
});

/* ── MUSIC & SOUND readout ────────────────────────────────────────────── */
function bootAudio({ soundOn, musicEnabled, followPause = false }) {
  const dom = makeDom();
  // Every volume slider the panel syncs, each inside its own .tune-row the way
  // index.html has them — the panel toggles "tune-off" on that ancestor.
  for (const id of ["as-mvol", "as-svol", "as-rvol", "as-rfx"]) {
    const row = dom.makeElement("label"); row.className = "tune-row";
    row.appendChild(dom.byId(id)); dom.body.appendChild(row);
  }
  const calls = [];
  const track = { name: "Song A", source: "builtin" };
  const counts = { tuneReads: 0 };
  const tone = Object.fromEntries(["pitch", "detune", "revRange", "brightness", "whine", "sub", "limiter", "harvest", "ers", "wind", "screech", "brakes", "shift", "rivals", "reverb", "overrun"].map((k) => [k, 1]));
  const layers = { whine: true, harvest: true, ers: true, wind: true, limiter: true, screech: true };
  const observers = [], timers = new Map();
  let timerId = 0;
  // The ENGINE TONE section reads its state back from the engine on every
  // sync, so the catch-all arm (which returns undefined) is not enough for it:
  // `GameAudio.profiles().includes(...)` needs a real array. These mirror the
  // shapes js/audio/engine.js returns; tests/unit/audio-tune.test.mjs is what
  // holds the two in step.
  const TONE_STUB = {
    profiles: () => ["team", "broadcast", "trackside", "cockpit", "v10"],
    tune: () => { counts.tuneReads++; return { ...tone }; },
    setTune: (patch) => Object.assign(tone, patch),
    layers: () => ({ ...layers }),
    setLayer: (k, on) => { layers[k] = on; },
    setProfile: (v) => v,
    granular: () => ({ on: true, ready: true, active: true, period: 80 }),
    setGranular: (v) => v,
    profile: () => "team",
    grain: () => ({ on: true, ready: true, active: true, period: 80 }),
    setGrain: (v) => v,
    // RADIO FX reads its level back from the engine on every sync, like the
    // tone section above — the catch-all arm returns undefined and the panel
    // would print NaN into the slider.
    radioFxLevel: () => 1,
    setRadioFx: (v) => v,
  };
  const GameAudio = new Proxy({}, { get: (_, k) => (k === "trackName" ? () => track.name : k === "musicStalled" ? () => !!track.stalled : k === "musicSource" ? () => track.source
    : k === "sourceCounts" ? () => ({ builtin: 4, user: track.source === "user" ? 1 : 0 }) : k === "setMusicSource" ? (v) => v
    : TONE_STUB[k] ? TONE_STUB[k]
    : k === "setMusicVolume" || k === "setSfxVolume" ? (v) => v : (...a) => { calls.push([k, ...a]); }) });
  const sb = { Math, JSON, Object, Array, String, Number, console, document: dom.document, GameAudio };
  if (followPause) Object.assign(sb, {
    MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe(root) { this.root = root; } },
    setInterval: (fn) => { const id = ++timerId; timers.set(id, fn); return id; },
    clearInterval: (id) => timers.delete(id),
  });
  sb.window = sb;
  seedGameAudioSignalBridge(sb);
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  // The panel's picks are setting rows (js/ui/setting-row.js): load the real
  // module and stand the four rows up in the mini DOM, ids as the shell has them.
  vm.runInContext(src("js/ui/setting-row.js"), ctx, { filename: absSrc("js/ui/setting-row.js") });
  const SettingRow = vm.runInContext("SettingRow", ctx);
  for (const [id, label] of [["as-music", "MUSIC"], ["as-sound", "SOUND EFFECTS"], ["as-src", "SOURCE"], ["as-p", "PROFILE"]]) {
    dom.body.appendChild(SettingRow.build(id, label).row);
  }
  dom.byId("audioset-inner").appendChild(dom.makeElement("details"));   // a fold: MASTER SOUND goes above it
  seedDom(ctx);   // the closed-fold summaries paint through Dom.paintFold
  vm.runInContext(src("js/audio/panel-tone.js"), ctx, { filename: absSrc("js/audio/panel-tone.js") });
  vm.runInContext(src("js/audio/panel.js"), ctx, { filename: absSrc("js/audio/panel.js") });
  const store = stubStore();
  store.set("musicSource", "builtin");
  // SOUND ON reads falling rain. Match the live game.js facade in this fixture.
  const G = { $: (id) => dom.byId(id), els: { soundbtn: dom.byId("soundbtn") }, store, soundOn, musicEnabled, state: "race", trackIdx: 0, viewRainfall: () => 0 };
  const api = vm.runInContext("AudioPanel", ctx).create(G);
  return { dom, G, api, calls, track, tone, layers, counts, observers, timers, ctx };
}

// #5584: Bryce's export (master SOUND off, MUSIC on). Every row read ON, the hints named rows that were already
// ON, a stepper never writes an unchanged value, and the page had no master control: no way to make a sound.
test("MUSIC & SOUND has a MASTER SOUND row that reads the master and lifts it; a muted bus says MUTED and no hint names a dead row", () => {
  const h = bootAudio({ soundOn: false, musicEnabled: true });
  // Voices present, so the radio / announcer notes reach their master-off branch (with none they say so instead).
  h.G.radio = { available: () => true };
  h.G.announcer = { available: () => true };
  h.api.init();
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  const fold = (id) => h.dom.byId(id).innerHTML.replace(/<[^>]+>/g, "");
  const inner = h.dom.byId("audioset-inner"), row = h.dom.byId("as-master"), sel = h.dom.byId("as-master-sel");
  assert.equal(inner.children[0], row, "the master row is the first thing on the page, above the folds");
  assert.equal(h.dom.byId("as-master-label").textContent, "MASTER SOUND");
  assert.equal(sel.value, "off", "it reads the master, which is off");
  assert.equal(!!sel.disabled, false);
  assert.equal(fold("as-music-sum"), "MUSIC · MUTED · DEFAULT", "the closed MUSIC fold no longer claims ON");
  assert.equal(fold("as-sound-sum"), "SOUND · MUTED");
  for (const id of ["as-radio-note", "as-ann-note"]) {
    assert.equal(h.dom.byId(id).textContent, "Master sound is off \u2014 MASTER SOUND ON, at the top of this page, turns it on.", id + " names the control that works");
  }
  h.dom.byId("as-master-next").onclick();   // the row wraps: either arrow flips it
  assert.equal(h.G.soundOn, true, "one tap on the row turns master sound on");
  assert.equal(h.G.store.get("sound"), true, "and saves it");
  assert.equal(sel.value, "on");
  assert.equal(h.G.musicEnabled, true, "the buses keep their saved state");
  assert.equal(fold("as-music-sum"), "MUSIC · ON · DEFAULT");
  assert.equal(h.dom.byId("as-now").textContent, "Song A", "and music is live");
  h.dom.byId("as-master-next").onclick();
  assert.equal(h.G.soundOn, false, "the same row turns it off again");
  assert.equal(h.dom.byId("as-now").textContent, "Sound off");
});

// #5584: offline in the installed app every shipped track fails (sw.js leaves music Range requests to the network).
test("NOW PLAYING does not name a track when the whole list failed to load", () => {
  const h = bootAudio({ soundOn: true, musicEnabled: true, followPause: true });
  h.api.init();
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-now").textContent, "Song A");
  h.track.stalled = true;
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-now").textContent, "Music could not load", "no track name over silence");
  assert.equal(h.dom.byId("as-skip").disabled, true, "nothing to skip to");
  assert.equal(h.dom.byId("pm-now").textContent, "Music could not load", "the pause card says the same");
  assert.equal(h.dom.byId("as-play").textContent, "\u25b6", "a stalled list shows play, not pause");
  vm.runInContext("this.navigator = { onLine: false }", h.ctx);
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-now").textContent, "Music needs a connection", "offline: it names what is missing");
  h.track.stalled = false;
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-now").textContent, "Song A", "a track that plays again is named again");
  assert.equal(h.dom.byId("as-play").textContent, "\u275a\u275a", "and its button reads pause again");
});

test("MUSIC & SOUND names the gate that is shut and captions DEFAULT as DEFAULT", () => {
  const h = bootAudio({ soundOn: false, musicEnabled: true });
  h.api.init();
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-music-sel").value, "on", "the MUSIC row shows ON (its saved state)");
  assert.equal(h.dom.byId("as-mvol").disabled, true);
  assert.equal(h.dom.byId("as-now").textContent, "Sound off", "the readout blames the master SOUND gate, not music");
  assert.match(h.dom.byId("as-now-src").textContent, /^Master sound is off/, "and the caption says how to lift it");

  const on = bootAudio({ soundOn: true, musicEnabled: true });
  on.api.init();
  on.dom.dispatch(on.dom.byId("pm-audio"), { type: "click" });
  assert.equal(on.dom.byId("as-now").textContent, "Song A");
  assert.equal(on.dom.byId("as-now-src").textContent, "Default", "the caption uses the source button's own word");
  assert.equal(on.dom.byId("as-src-sel").value, "builtin");
  assert.equal(on.dom.byId("as-src-sel").children.find((o) => o.value === "user").disabled, true, "MY TRACKS is shown but unpickable with nothing uploaded");
  assert.equal(on.dom.byId("as-src-note").textContent, "Playing the 4 shipped tracks only.", "the note describes the SELECTED source, not the disabled MY TRACKS button");

  const off = bootAudio({ soundOn: true, musicEnabled: false });
  off.api.init();
  off.dom.dispatch(off.dom.byId("pm-audio"), { type: "click" });
  assert.equal(off.dom.byId("as-now").textContent, "Music off", "music itself off: the old word still applies");
});

test("pause music timer updates the visible card without syncing hidden audio settings", () => {
  const h = bootAudio({ soundOn: true, musicEnabled: true, followPause: true });
  h.api.init();
  const pause = h.dom.byId("pausemenu"), card = h.dom.byId("pm-now-card");
  const observer = h.observers.find((o) => o.root === pause);
  pause.hidden = false; observer.fn();
  assert.equal(h.timers.size, 1);
  h.counts.tuneReads = 0;
  const note = h.dom.byId("as-p-note");
  let noteText = note.textContent, hiddenWrites = 0;
  Object.defineProperty(note, "textContent", { get: () => noteText, set: (v) => { noteText = v; hiddenWrites++; } });
  const now = h.dom.byId("pm-now"), text = { nodeType: 3, data: now.textContent, nextSibling: null };
  let replacements = 0;
  Object.defineProperty(now, "firstChild", { get: () => text });
  Object.defineProperty(now, "textContent", { get: () => text.data, set: (v) => { text.data = v; replacements++; } });
  const next = h.dom.byId("pm-skip"), play = h.dom.byId("pm-play");
  let nextDisabled = next.disabled, disabledWrites = 0, ariaWrites = 0;
  Object.defineProperty(next, "disabled", { get: () => nextDisabled, set: (v) => { nextDisabled = v; disabledWrites++; } });
  const attr = play.setAttribute;
  play.setAttribute = (k, v) => { ariaWrites++; attr(k, v); };
  for (let i = 0; i < 5; i++) [...h.timers.values()].forEach((fn) => fn());
  assert.equal(h.counts.tuneReads, 0, "the pause timer never reads the hidden engine tone panel");
  assert.equal(hiddenWrites + disabledWrites + ariaWrites + replacements, 0, "unchanged ticks produce no readout/transport writes");
  h.track.name = "Song B"; h.track.source = "user";
  [...h.timers.values()].forEach((fn) => fn());
  assert.equal(now.textContent, "Song B");
  assert.equal(h.dom.byId("pm-now-src").textContent, "My tracks");
  assert.equal(replacements, 0, "track changes retain the existing text node");
  assert.equal(h.dom.byId("as-now").textContent, "Song A", "hidden card waits for its real page entry");
  h.dom.dispatch(h.dom.byId("pm-audio"), { type: "click" });
  assert.equal(h.dom.byId("as-now").textContent, "Song B", "opening MUSIC performs a full sync");
  assert.ok(h.counts.tuneReads > 0);
  h.G.musicEnabled = false; [...h.timers.values()].forEach((fn) => fn());
  assert.equal(now.textContent, "Music off"); assert.equal(next.disabled, true);
  assert.equal(card.hidden, false, "music stopped while the menu is up: the card stays so its play button can bring it back (#5543)");
  h.G.musicEnabled = true; h.G.soundOn = false; [...h.timers.values()].forEach((fn) => fn());
  assert.equal(now.textContent, "Sound off"); assert.equal(!!play.disabled, false, "play lifts the master, so it is never disabled");
  h.G.soundOn = true; [...h.timers.values()].forEach((fn) => fn());
  assert.equal(card.hidden, false); assert.equal(next.disabled, false); assert.equal(play.disabled, false);
  pause.hidden = true; observer.fn();
  assert.equal(h.timers.size, 0, "closing pause stops polling");
});

// #5543: Bryce's export has MUSIC on under a master SOUND off, and the phone pause card has no other audio control.
test("pause NOW PLAYING shows while MUSIC is on, its play button lifts a shut master, and it outlives a pause from the card", () => {
  const h = bootAudio({ soundOn: false, musicEnabled: true, followPause: true });
  h.api.init();
  const pause = h.dom.byId("pausemenu"), card = h.dom.byId("pm-now-card"), play = h.dom.byId("pm-play");
  const observer = h.observers.find((o) => o.root === pause);
  pause.hidden = false; observer.fn();
  assert.equal(card.hidden, false, "music on, master off: the card is up and says why nothing plays");
  assert.equal(h.dom.byId("pm-now").textContent, "Sound off");
  assert.equal(play.textContent, "\u25b6");
  assert.equal(play.getAttribute("aria-label"), "Turn sound on and play music");
  assert.equal(!!play.disabled, false);
  assert.equal(h.dom.byId("pm-skip").disabled, true, "nothing to skip until the master is lifted");
  play.onclick();
  assert.equal(h.G.soundOn, true, "play lifted the master");
  assert.equal(h.G.musicEnabled, true, "and left MUSIC on rather than toggling it off");
  assert.equal(h.dom.byId("pm-now").textContent, "Song A");
  assert.equal(play.textContent, "\u275a\u275a");
  assert.equal(h.dom.byId("pm-skip").disabled, false);
  play.onclick();
  assert.equal(h.G.musicEnabled, false);
  assert.equal(card.hidden, false, "paused from the card: it stays until the menu closes");
  assert.equal(play.getAttribute("aria-label"), "Play music");
  pause.hidden = true; observer.fn();
  assert.equal(card.hidden, true, "closing the menu drops a card whose music is off");
  pause.hidden = false; observer.fn();
  assert.equal(card.hidden, true, "and a pause with MUSIC off opens without it");
});

test("engine tone sync skips unchanged readouts and layer ARIA while retaining immediate edits", () => {
  const h = bootAudio({ soundOn: true, musicEnabled: true });
  h.api.init();
  const slider = h.dom.byId("as-t-pitch"), out = h.dom.byId("as-t-pitch-v"), layer = h.dom.byId("as-l-whine");
  let value = out.textContent, textWrites = 0, ariaWrites = 0;
  Object.defineProperty(out, "textContent", { get: () => value, set: (v) => { value = v; textWrites++; } });
  const attr = layer.setAttribute;
  layer.setAttribute = (k, v) => { if (k === "aria-pressed") ariaWrites++; attr(k, v); };
  for (let i = 0; i < 5; i++) h.dom.dispatch(slider, { type: "input" });
  assert.equal(textWrites + ariaWrites, 0, "repeated input at the same value makes no presentation writes");
  slider.value = String(+slider.value + 1);
  h.dom.dispatch(slider, { type: "input" });
  assert.equal(out.textContent, String(Math.round(h.tone.pitch * 100)));
  assert.equal(textWrites, 1, "a real tone change updates its readout once");
  h.dom.dispatch(layer, { type: "click" });
  assert.equal(layer.getAttribute("aria-pressed"), "false");
  assert.equal(ariaWrites, 1, "a real layer change is announced immediately");
});

/* ── Escape ladder and short-viewport scroll, pinned from the shell ───── */
test("the pause → settings → sub-sheet Escape ladder presses each sheet's own BACK", () => {
  const html = read("index.html");
  const esc = (id) => { const m = html.match(new RegExp(`<(?:dialog|div) id="${id}"[^>]*>`)); assert.ok(m, id); return m[0]; };
  const via = (id) => (esc(id).match(/data-esc-close="([^"]+)"/) || [])[1];
  assert.equal(via("pausemenu"), "pm-resume", "Escape on PAUSED resumes");
  assert.equal(via("pmsettings"), "pm-settings-close", "Escape on SETTINGS is BACK (to the pause menu when paused)");
  assert.equal(via("howtoplay"), "htp-close");
  assert.equal(via("lighting"), "lt-close");
  assert.equal(via("camtune"), "ct-close");
  assert.equal(via("standings"), "standings-close");
  assert.match(esc("results"), /data-esc-close="res-menu"/, "RESULTS: Escape presses MENU (the race is saved; #14018), res-garage on the TT route");
  for (const id of ["pm-resume", "pm-settings-close", "htp-close", "lt-close", "ct-close", "standings-close"]) {
    assert.ok(html.includes(`id="${id}"`), `${id} exists for Escape to press`);
  }
  assert.doesNotMatch(html, /id="as-close"|id="adv-close"/,
    "STEERING and MUSIC pop via settings BACK, not their own dialogs");
  // Pause button order: RESUME first (autofocus), QUIT last, no destructive
  // control between the two primaries.
  const pause = html.slice(html.indexOf('id="pausemenu"'), html.indexOf("</dialog>", html.indexOf('id="pausemenu"')));
  // The NOW PLAYING card's transport (pm-prev / pm-play / pm-skip) sits after
  // QUIT and only while music is live; it is not a menu action.
  const ids = [...pause.matchAll(/<button id="([^"]+)"/g)].map((m) => m[1]).filter((id) => !/^pm-(prev|play|skip)$/.test(id));
  // Pause exposes specific race tasks; full preferences retain the Settings index.
  assert.deepEqual(ids, ["pm-resume", "pm-restart", "pm-settings", "pm-strategy", "pm-review", "pm-practice", "pm-photo", "pm-howto", "pm-checkpoint-save", "pm-checkpoint-retry", "pm-checkpoint-rewind", "pm-standings", "pm-skip-results", "pm-quit"]);
  const settingsIndex = html.slice(html.indexOf('id="pm-settings-index"'), html.indexOf("</nav>", html.indexOf('id="pm-settings-index"')));
  const doors = [...settingsIndex.matchAll(/<button id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(doors, ["pm-open-controls", "pm-open-driving", "pm-open-display", "pm-open-screen-layouts", "pm-open-appearance", "pm-open-a11y", "pm-audio", "pm-open-graphics", "pm-open-visual", "pm-open-progress", "pm-open-files", "pm-open-credits"],
    "SETTINGS keeps the twelve static doors in category order with About & Credits last");
  assert.doesNotMatch(settingsIndex, /id="pm-advanced"/);
  assert.match(html, /id="pm-panel-controls"[\s\S]*id="pm-advanced"[^>]*>ADVANCED INPUT &amp; HANDLING/);
  const driving = html.slice(html.indexOf('id="pm-panel-driving"'), html.indexOf("</section>", html.indexOf('id="pm-panel-driving"')));
  const practiceIds = ["pm-coach", "pm-gears", "pm-aero", "adv-aids-details", "pm-preset-pro"];
  for (const id of practiceIds) {
    assert.match(driving, new RegExp(`id="${id}"`), `${id} lives on the dedicated DRIVING sheet`);
    assert.doesNotMatch(pause, new RegExp(`id="${id}"`), `${id} is not a pause-menu action`);
  }
  assert.doesNotMatch(pause, /id="pm-driving"/, "pause opens SETTINGS; it has no DRIVING shortcut");
  const display = html.slice(html.indexOf('id="pm-panel-visual"'), html.indexOf("</section>", html.indexOf('id="pm-panel-visual"')));
  for (const id of ["pm-visual-tuners", "pm-lighting", "pm-camtune"])
    assert.match(display, new RegExp(`id="${id}"`), `${id} is nested under VISUAL STUDIO`);
  assert.match(pause, /<div id="pm-now-card" class="as-now-card" hidden>/, "the pause NOW PLAYING card starts hidden; panel.js shows it while music plays");
  assert.match(pause, /id="pm-resume" autofocus/);
});

test("pause, settings, results and standings all scroll inside the sheet on a short viewport", () => {
  const comp = cssRules(readCssSource("css/components.css"));
  assert.equal(decl(comp, ".sheet", "grid-template-rows"), "auto minmax(0, 1fr) auto", "the body row can shrink, so the sheet never grows past the screen");
  assert.equal(decl(comp, ".pane", "overflow-y"), "auto");
  assert.equal(decl(comp, ".pane", "overflow-x"), "hidden");
  assert.equal(decl(comp, ".sheet-body", "min-height"), "0");
  const html = read("index.html");
  for (const id of ["pm-settings-body", "results-table", "standings-body"]) {
    const m = html.match(new RegExp(`<div[^>]*id="${id}"[^>]*>`)) || html.match(new RegExp(`<div[^>]*class="[^"]*"[^>]*id="${id}"`));
    assert.ok(m && /class="[^"]*\bpane\b/.test(m[0]), `#${id} is a .pane scroll region`);
  }
  assert.ok(/<div class="sheet-body pane stack">/.test(html.slice(html.indexOf('id="pausemenu"'), html.indexOf('id="pmsettings"'))), "the pause stack is a pane");
  assert.equal(decl(comp, "#pm-settings-index[hidden], .pm-groups > [role=\"region\"][hidden]", "display"), "none !important",
    "the door index and settings pages honour hidden against .pm-doors flex");
  // METRICS is two or three quiet rows — the sheet pane scrolls, so the
  // fold does not grow its own --svhz cage (that cage forced a nested
  // scroller under four plates).
  assert.equal(decl(comp, /#pm-metrics-details > \[role="group"\]/, "display"), "flex");
  assert.equal(decl(comp, /#pm-hud-details > \[role="group"\]/, "display"), "flex");
  assert.equal(decl(comp, /#pm-metrics-details > \[role="group"\]/, "max-height"), null,
    "METRICS body does not own a height cage");
});

test("a CLASSIFIED late retirement shows the points award() paid, with its reason in the name", () => {
  // Bug hunt 2026-09-29: endRace classifies a DNF past 90 % of the winner's
  // laps (c.classified) and SeasonCal.award / Career.settleRound pay it, but
  // the row read "DNF" with no points — the sheet and the standings disagreed.
  const { season, cars } = tiedSeason();
  cars[1].retired = true; cars[1].dnf = "engine"; cars[1].classified = true;
  const h = bootResults({ season, cars });
  h.api.buildResults([cars[0], cars[1]]);
  const rows = rowsOf(h.els.resultsTable).slice(0, 2);
  const pts = (row) => row.children.find((c) => c.classList.contains("res-pts")).textContent;
  assert.match(nameOf(rows[1]), /\(engine\)/, "the reason stays in the name");
  assert.match(pts(rows[1]), /^\d+ pts/, "and the points it was paid are shown: " + pts(rows[1]));
  cars[1].classified = false;
  const un = bootResults({ season, cars });
  un.api.buildResults([cars[0], cars[1]]);
  assert.equal(rowsOf(un.els.resultsTable)[1].children.find((c) => c.classList.contains("res-pts")).textContent, "DNF", "an unclassified retirement still reads DNF");
});

test("one championship point reads 1 pt, every other total keeps pts", () => {
  const { season, cars } = tiedSeason();
  const field = Array.from({ length: 11 }, (_, i) => ({ ...cars[0], driverId: "d" + i, code: "D" + i, classified: true }));
  const h = bootResults({ season, cars: field });
  h.api.buildResults(field);
  const pts = rowsOf(h.els.resultsTable).slice(0, 11).map((row) => row.children.find((c) => c.classList.contains("res-pts")).textContent);
  assert.deepEqual(pts.slice(8), ["2 pts", "1 pt", "0 pts"]);
});

test("a flagged finisher below the distance floor reads NC with zero points and no podium or badge", () => {
  for (const mode of ["gp", "season", "sprint"]) {
    const { season, cars } = tiedSeason();
    const winner = cars[1], player = cars[0];
    Object.assign(winner, { classified: true, finished: true, lap: 11, finishT: 100, penalty: 0 });
    Object.assign(player, { classified: false, finished: true, lap: 9, finishT: 101, penalty: 0 });
    const runner = { ...winner, driverId: "runner", code: "RUN", name: "Running", finished: false, lap: 8, finishT: 0 };
    const order = [winner, player, runner], badgeCalls = [];
    season.lastFl = player.driverId; // Even a stale fastest-lap marker cannot pay an NC row.
    const h = bootResults({ season, cars: order, seasonMode: mode !== "gp", globals: {
      Badges: { setNotifier() {}, onRace: (r) => { badgeCalls.push(r); return []; }, labelOf: (id) => id },
    } });
    h.G.player = player;
    h.api.buildResults(order, { sprint: mode === "sprint" });
    const rows = rowsOf(h.els.resultsTable).slice(0, order.length);
    assert.equal(rows[1].children[0].textContent, "NC", mode);
    assert.equal(rows[1].children.find((c) => c.classList.contains("res-pts")).textContent, "0 pts", mode);
    assert.match(nameOf(rows[1]), /\(\+2 LAPS\)/, "completed distance remains visible");
    assert.equal(rows[1].classList.contains("p2"), false, "NC is not a podium finish");
    assert.deepEqual(badgeCalls, [], "NC cannot unlock a finish or podium badge");
    const personal = h.els.resultsTable.children.find((c) => c.classList.contains("res-personal"));
    assert.equal(personal.children[0].textContent, "YOUR RACE · NC");
    const story = h.els.resultsTable.children.find((c) => c.getAttribute("data-results-part") === "story");
    assert.equal(story.children[0].children[1].textContent, "NC · 0 points");
    const podium = story.children.find((c) => c.getAttribute("data-results-part") === "podium");
    assert.equal(podium.children.some((c) => c.children[1].textContent === player.code), false);
    const points = mode === "sprint" ? [8, 7, 6] : POINTS;
    assert.equal(rows[0].children.find((c) => c.classList.contains("res-pts")).textContent, `${points[0]} pts`);
    assert.equal(rows[2].children.find((c) => c.classList.contains("res-pts")).textContent, `${points[2]} pts`, "provisional running result keeps its points");
  }
});

test("host RESULT determines guest lap-down display before its finishing pose", () => {
  const team = { id: "red", name: "RED", color: [1, 0, 0] };
  const cars = [
    { driverId: "b", code: "BBB", name: "Bravo", team, lap: 11, finished: false, finishT: 0 },
    { driverId: "a", code: "AAA", name: "Alpha", team, lap: 11, finished: true, finishT: 103, isPlayer: true },
    { driverId: "l", code: "LAP", name: "Lapped", team, lap: 10, finished: false, finishT: 0 },
    { driverId: "r", code: "RUN", name: "Running", team, lap: 10, finished: true, finishT: 130 },
    { driverId: "d", code: "DNF", name: "Retired", team, lap: 8, finished: false, finishT: 0 },
  ];
  const host = [
    { d: "b", t: 100, p: 0, lap: 11, classified: true, r: 0 },
    { d: "a", t: 103, p: 0, lap: 11, classified: true, r: 0 },
    { d: "l", t: 135, p: 0, lap: 10, classified: true, r: 0 },
    { d: "r", t: 0, p: 0, lap: 10, classified: true, r: 0 },
    { d: "d", t: 0, p: 0, lap: 8, classified: false, r: "engine" },
  ];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => host };
  for (const winnerPoseFinished of [false, true]) {
    cars[0].finished = winnerPoseFinished;
    const h = bootResults({ season: null, cars, netPlay, seasonMode: false });
    h.api.buildResults(cars.slice());
    const rows = rowsOf(h.els.resultsTable);
    assert.deepEqual(rows.map(nameOf), [
      "BBB  Bravo", "AAA  Alpha", "LAP  Lapped  (+1 LAP)", "RUN  Running", "DNF  Retired  (engine)",
    ]);
    const gap = rows[1].children.flatMap((c) => c.children).find((c) => c.classList.contains("q-time"));
    assert.equal(gap.textContent, "+3.000s");
    assert.equal(cars[0].finished, winnerPoseFinished, "painting the verdict leaves the car's pose state alone");
  }
});

test("an UNFINISHED car on the lead lap reads no \"+1 LAP\"; a genuinely lapped car still does", () => {
  // Bug hunt 2026-09-26 (16217f3c1): the results sheet read "+1 LAP" on every
  // lead-lap car still running. `lap` counts line crossings and a running car
  // is flagged at its NEXT crossing (RaceControl.flagOut), so one still on
  // its final lap sits one crossing behind the winner without being lapped.
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  const cars = [
    { driverId: "w", code: "WIN", name: "Winner", team: team("red", [1, 0, 0]), lap: 5, finished: true, finishT: 100, penalty: 0 },
    { driverId: "r", code: "RUN", name: "Running", team: team("blue", [0, 0, 1]), lap: 4, finished: false, penalty: 0 },
    { driverId: "f", code: "FLG", name: "Flagged", team: team("red", [1, 0, 0]), lap: 4, finished: true, finishT: 104, penalty: 0 },
    { driverId: "l", code: "LAP", name: "Lapped", team: team("blue", [0, 0, 1]), lap: 3, finished: false, penalty: 0 },
    { driverId: "t", code: "TWO", name: "Twice", team: team("red", [1, 0, 0]), lap: 3, finished: true, finishT: 110, penalty: 0 },
  ];
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.api.buildResults(cars.slice());
  const names = rowsOf(h.els.resultsTable).map(nameOf);
  assert.equal(names[0], "WIN  Winner");
  assert.equal(names[1], "RUN  Running", "a running car on the lead lap is not a lap down");
  assert.equal(names[2], "FLG  Flagged  (+1 LAP)", "a car flagged one crossing behind the winner is a lap down");
  assert.equal(names[3], "LAP  Lapped  (+1 LAP)", "a running car two crossings behind is still a lap down");
  assert.equal(names[4], "TWO  Twice  (+2 LAPS)", "and the plural holds");
});

test("a winner who never took the flag discounts BOTH sides alike (bug-hunt 5.4)", () => {
  // The running -1 was applied to the car only: with the winner still on its
  // final lap too, a genuinely lapped runner read one lap short. classify
  // applies lapsAt to both sides; so must the sheet.
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  const L = 5000;
  const cars = [
    { driverId: "w", code: "WIN", name: "Winner", team: team("red", [1, 0, 0]), lap: 4, finished: false, s: 2500, prog: 3 * L + 2500, penalty: 0 },
    { driverId: "r", code: "RUN", name: "Running", team: team("blue", [0, 0, 1]), lap: 4, finished: false, s: 2450, prog: 3 * L + 2450, penalty: 0 },
    { driverId: "l", code: "LAP", name: "Lapped", team: team("blue", [0, 0, 1]), lap: 3, finished: false, s: 2500, prog: 2 * L + 2500, penalty: 0 },
    { driverId: "t", code: "TWO", name: "Twice", team: team("red", [1, 0, 0]), lap: 2, finished: false, s: 2500, prog: 1 * L + 2500, penalty: 0 },
  ];
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.api.buildResults(cars.slice());
  const names = rowsOf(h.els.resultsTable).map(nameOf);
  assert.equal(names[1], "RUN  Running", "same lap as the unflagged winner: not lapped");
  assert.equal(names[2], "LAP  Lapped  (+1 LAP)", "one crossing behind an unflagged winner is a lap down");
  assert.equal(names[3], "TWO  Twice  (+2 LAPS)");
});

test("a result taken back to an earlier lap shows the lap gap from that lap (#16717)", () => {
  const L = 5000;
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  // Stopped under the red: `near` crossed the line slowing down, `lapped` is now within a lap of the winner.
  const car = (driverId, code, id, lap, s) => ({ driverId, code, name: code, team: team(id, [1, 0, 0]), lap, finished: false, s, prog: (lap - 1) * L + s, penalty: 0 });
  const win = car("w", "WIN", "red", 6, 100), near = car("n", "NER", "blue", 4, 4000), lapped = car("l", "LPD", "red", 5, 200);
  const cars = [win, near, lapped];
  const h = bootResults({ season: null, cars, seasonMode: false });
  const names = () => { h.api.buildResults(cars.slice()); return rowsOf(h.els.resultsTable).slice(-3).map(nameOf); };
  assert.deepEqual(names(), ["WIN  WIN", "NER  NER  (+1 LAP)", "LPD  LPD"], "no result taken back: the gap on the road");
  const RC = vm.runInContext("RaceControl", h.ctx);
  RC.classify(cars, [], cars, [], new Map([[win, { lap: 4, t: 300 }], [near, { lap: 4, t: 302 }], [lapped, { lap: 3, t: 310 }]]));
  assert.deepEqual(names(), ["WIN  WIN", "NER  NER", "LPD  LPD  (+1 LAP)"]);
});

test("no finisher: cars on the same lap by progress read no \"+1 LAP\" (#14995)", () => {
  const L = 5000;
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  const leaderProg = 4 * L + 60;
  const cars = [
    { driverId: "w", code: "WIN", name: "Winner", team: team("red", [1, 0, 0]), lap: 5, finished: false, s: 60, prog: leaderProg, penalty: 0 },
    { driverId: "p", code: "P2", name: "Behind", team: team("blue", [0, 0, 1]), lap: 4, finished: false, s: L - 75, prog: leaderProg - 75, penalty: 0 },
    { driverId: "l", code: "LAP", name: "Lapped", team: team("blue", [0, 0, 1]), lap: 4, finished: false, s: 100, prog: leaderProg - 1.2 * L, penalty: 0 },
  ];
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.api.buildResults(cars.slice());
  const names = rowsOf(h.els.resultsTable).map(nameOf);
  assert.equal(names[1], "P2  Behind", "75 m behind on the same lap: not lapped");
  assert.equal(names[2], "LAP  Lapped  (+1 LAP)", "1.2 laps by progress still reads a lap down");
});

test("RESULTS: your row keeps its lime ink and OPAQUE sticky ground on the podium", () => {
  // The bug (2026-09-30): .res-row.p1/.p2/.p3 sat AFTER .res-row.you at the
  // same specificity, so finishing P1-P3 repainted your row in the metal and
  // swapped its opaque sticky background for the metal's translucent wash —
  // the rows scrolling under a sticky row showed through it. A small cascade
  // over the sheet's own rules: compound class selectors (with :not), outside
  // any @media, ranked by specificity then source order, as the browser does.
  const rules = cssRules(readCssSource("css/overlays.css")).filter((r) => !r.context.some((c) => c.startsWith("@media")));
  const COMPOUND = /^((?:\.[\w-]+)+)((?::not\(\.[\w-]+\))*)$/;
  const winner = (classes, prop, descendant) => {
    let best = null;
    rules.forEach((r, order) => {
      if (!r.decls.has(prop)) return;
      for (const part of r.selector.split(",").map((p) => p.trim())) {
        const [rowSel, sub] = part.split(" ");
        if ((sub || null) !== (descendant || null)) continue;
        const m = COMPOUND.exec(rowSel);
        if (!m) continue;
        const need = m[1].split(".").filter(Boolean), not = [...m[2].matchAll(/\.([\w-]+)/g)].map((x) => x[1]);
        if (!need.every((c) => classes.includes(c)) || not.some((c) => classes.includes(c))) continue;
        const spec = need.length + not.length + (sub ? 1 : 0);
        if (!best || spec > best.spec || (spec === best.spec && order >= best.order)) best = { spec, order, value: r.decls.get(prop), selector: part };
      }
    });
    return best;
  };
  const METAL = { p1: "--gold", p2: "--silver", p3: "--bronze" };
  const youBg = winner(["res-row", "you"], "background").value;
  assert.match(youBg, /var\(--surf-1\)/, "the player row composites over the sheet's surface");
  for (const p of ["p1", "p2", "p3"]) {
    const row = ["res-row", "you", p];
    assert.equal(winner(row, "color").value, "var(--you)", `you at ${p.toUpperCase()}: the row is lime, not the metal`);
    const bg = winner(row, "background");
    assert.equal(bg.value, youBg, `you at ${p.toUpperCase()}: the sticky ground is the opaque .you mix (won by "${bg.selector}")`);
    assert.doesNotMatch(bg.value, /transparent/, "a sticky row must be opaque");
    assert.match(winner(row, "border-left").value, new RegExp(`var\\(${METAL[p]}\\)`), "the metal stays as the left rule");
    assert.equal(winner(row, "color", ".res-pos").value, `var(${METAL[p]})`, "…and on the position cell");
    // A podium row that is NOT you still wears its metal throughout.
    assert.equal(winner(["res-row", p], "color").value, `var(${METAL[p]})`);
    assert.equal(winner(["res-row", p], "color", ".res-pos").value, `var(${METAL[p]})`);
  }
  assert.match(winner(["res-row", "you"], "border-left").value, /var\(--you\)/, "off the podium, your row draws its own lime rule");
});

test("CONSTRUCTORS ties break like Career.teamStandings (points, then tier), not by insertion order", () => {
  const { season, cars } = tiedSeason();
  season.teamPts = { red: 10, blue: 10 };   // red first in insertion order
  const Teams = { ink: (t) => t && t.color, POINTS, LIST: [{ id: "red", name: "RED", color: [1, 0, 0], tier: 3 }, { id: "blue", name: "BLUE", color: [0, 0, 1], tier: 1 }] };
  const h = bootResults({ season, cars, globals: { Teams } });
  h.api.buildStandings();
  const rows = rowsOf(h.dom.byId("standings-body")).map(nameOf);
  const teams = rows.filter((n) => n === "RED" || n === "BLUE");
  assert.deepEqual(teams, ["BLUE", "RED"], "equal points: the lower tier ranks first, as Career settles it");
});

// A CLASSIFICATION READS TO THE THOUSANDTH. The TIME TRIAL board and YOUR BEST
// used G.fmtTime, the two-decimal HUD clock, so two board entries 0.004 s apart
// printed as the same time. The sheets use Dom.fmtLap; the HUD keeps its clock.
test("the TIME TRIAL sheet prints YOUR BEST and the board to the thousandth", () => {
  const h = bootResults({ season: null, cars: [], seasonMode: false });
  Object.assign(h.G, {
    player: { best: 81.1634 }, ttNewRecord: false, ttSessionTs: 10, fmtTime: (t) => t.toFixed(2),
    records: { board: () => [{ t: 81.1634, code: "AAA", name: "Alpha", teamId: "red", ts: 11 }, { t: 81.1674, code: "BBB", name: "Bravo", teamId: "blue", ts: 1 }] },
    teamById: () => null,
  });
  h.api.buildTTResults();
  const pts = rowsOf(h.els.resultsTable).flatMap((r) => r.children || []).filter((c) => c.classList.contains("res-pts")).map((c) => c.textContent);
  assert.deepEqual(pts, ["1:21.163", "1:21.163", "1:21.167"], "two laps 0.004 s apart must not print alike");
});

test("SettingRow wrap:false clamps the LAPS chevrons at the ends", () => {
  const dom = makeDom();
  const sb = { document: dom.document };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  loadDom(ctx);
  vm.runInContext(src("js/ui/setting-row.js"), ctx, { filename: absSrc("js/ui/setting-row.js") });
  const SettingRow = vm.runInContext("SettingRow", ctx);
  const built = SettingRow.build("rs-laps", "LAPS");
  dom.body.appendChild(built.row);
  let laps = 3;
  SettingRow.wire(built.row, {
    values: [[3, "3"], [5, "5"], [57, "57 (FULL)"]],
    read: () => laps,
    write: (v) => { laps = +v; },
    wrap: false,
  });
  assert.equal(built.prev.disabled, true, "down from 3 does not wrap to FULL");
  built.prev.click();
  assert.equal(laps, 3);
  built.next.focus();
  built.next.click();
  assert.equal(laps, 5);
  assert.equal(dom.document.activeElement, built.sel, "the pointer chevron hands focus to the row's select");
  built.next.click();
  assert.equal(laps, 57);
  assert.equal(built.next.disabled, true, "up from FULL does not wrap to 3");
  built.next.click();
  assert.equal(laps, 57);
  built.prev.click();
  assert.equal(laps, 5);
  function press(key, extra) {
    let handled = false;
    built.sel.dispatchEvent({ type: "keydown", key, preventDefault() { handled = true; }, ...extra });
    return handled;
  }
  assert.equal(press("ArrowRight"), true);
  assert.equal(laps, 57);
  assert.equal(press("ArrowRight"), true);
  assert.equal(laps, 57);
  assert.equal(press("ArrowLeft", { altKey: true }), false);
  assert.equal(press("ArrowDown"), false);
  assert.equal(press("ArrowLeft"), true);
  assert.equal(laps, 5);
  SettingRow.wire(built.row, {
    values: [[3, "3"], [5, "5"], [57, "57 (FULL)", true]],
    read: () => laps,
    write: (v) => { laps = +v; },
  });
  press("ArrowRight");
  assert.equal(laps, 3, "horizontal input skips disabled options and uses the latest wrap policy");

});

// Flow B item 4: a WATCHED real race (REAL REPLAY / HIGHLIGHTS) re-runs the replay, so its button must not say RACE AGAIN.
test("results next-button label is pinned by mode: WATCH AGAIN for a watched real race, RACE AGAIN for a driven one", () => {
  const { cars } = tiedSeason();
  const driven = bootResults({ season: null, cars, seasonMode: false });
  driven.api.buildResults(cars.slice());
  assert.equal(driven.els.resNext.textContent, "RACE AGAIN");
  const watched = bootResults({ season: null, cars, seasonMode: false, globals: { RealRace: { isWatch: () => true, status: () => ({ active: true, watch: true }) } } });
  watched.api.buildResults(cars.slice());
  assert.equal(watched.els.resNext.textContent, "WATCH AGAIN");
  // endRace builds the sheet while status().watch is true for a driven race too (#16438).
  const raced = bootResults({ season: null, cars, seasonMode: false, globals: { RealRace: { isWatch: () => false, status: () => ({ active: true, watch: true, startLap: 1, realLaps: 51 }) } } });
  raced.api.buildResults(cars.slice());
  assert.equal(raced.els.resNext.textContent, "RACE AGAIN", "a real-race grid the player drives is still a race");
});

// Flow B item 2: RACE AGAIN after a FRIEND race is a solo race and MENU drops the room. Say so, and offer the way back.
test("friend-race results are honest: RACE AGAIN (SOLO), a NEW FRIEND ROOM door, and a hint that the room closed", () => {
  const { cars } = tiedSeason();
  const friend = bootResults({ season: null, cars, seasonMode: false, netPlay: { active: () => true, ownsClassification: () => false, peerResult: () => null } });
  friend.api.buildResults(cars.slice());
  assert.equal(friend.els.resNext.textContent, "RACE AGAIN (SOLO)");
  assert.equal(friend.els.resMenu.textContent, "NEW FRIEND ROOM");
  const hint = friend.els.resultsTable.children.find((c) => c.getAttribute("data-results-part") === "room");
  assert.ok(hint, "the sheet says the room is gone");
  assert.match(hint.children[0].textContent, /RACE A FRIEND on the title screen/);
  const solo = bootResults({ season: null, cars, seasonMode: false, netPlay: { active: () => false, ownsClassification: () => false, peerResult: () => null } });
  solo.api.buildResults(cars.slice());
  assert.equal(solo.els.resNext.textContent, "RACE AGAIN");
  assert.equal(solo.els.resMenu.textContent, "MENU");
  assert.equal(solo.els.resultsTable.children.find((c) => c.getAttribute("data-results-part") === "room"), undefined);
});

test("#16130: a host whose last friend dropped mid-race still gets the NEW FRIEND ROOM door", () => {
  const { cars } = tiedSeason();
  const h = bootResults({ season: null, cars, seasonMode: false,
    netPlay: { active: () => false, status: () => ({ active: true }), ownsClassification: () => false, peerResult: () => null } });
  h.api.buildResults(cars.slice());
  assert.equal(h.els.resMenu.textContent, "NEW FRIEND ROOM");
  assert.equal(h.els.resMenu.dataset.friend, "1");
  assert.equal(h.els.resNext.textContent, "RACE AGAIN (SOLO)", "game.js drops what is left of the room first");
});

// #5739 row 1: the guest's BYE can land after the sheet is built. NEW FRIEND ROOM must still open a room,
// so the click reads what buildResults painted (dataset.friend), never netPlay.active() at click time.
test("#5739 row 1: NEW FRIEND ROOM opens VS FRIEND even after the guest leaves; MENU stays MENU", () => {
  const { cars } = tiedSeason();
  let live = true;
  const h = bootResults({ season: null, cars, seasonMode: false, netPlay: { active: () => live, ownsClassification: () => false, peerResult: () => null } });
  h.api.buildResults(cars.slice());
  assert.equal(h.els.resMenu.textContent, "NEW FRIEND ROOM");
  assert.equal(h.els.resMenu.dataset.friend, "1");
  // The handler game.js installs, run as written against stubs.
  const src = gameSource();
  const m = src.match(/els\.resMenu\.onclick = (\(\) => \{[\s\S]*?\n\});/);
  assert.ok(m, "game.js wires #res-menu");
  const run = (els) => {
    const calls = [];
    const fn = new Function("els", "netPlay", "quitToMenu", "$", "return " + m[1].replace(/;$/, ""))(
      els, { active: () => live }, () => calls.push("quit"), (id) => (id === "mb-vs" ? { click: () => calls.push("mb-vs") } : null));
    fn();
    return calls;
  };
  live = false;   // the guest's BYE: NetPlay is down while the sheet still says NEW FRIEND ROOM
  assert.deepEqual(run(h.els), ["quit", "mb-vs"], "the label's action: a fresh room");
  clear(h.els.resultsTable);
  h.api.buildResults(cars.slice());
  assert.equal(h.els.resMenu.textContent, "MENU");
  assert.equal(h.els.resMenu.dataset.friend, "");
  live = true;    // a live peer at click time cannot turn MENU into a room either
  assert.deepEqual(run(h.els), ["quit"]);
  h.G.player = { best: Infinity };
  h.G.records = { board: () => [] };
  live = true; clear(h.els.resultsTable); h.api.buildResults(cars.slice());
  clear(h.els.resultsTable); h.api.buildTTResults();
  assert.equal(h.els.resMenu.dataset.friend, "", "TT clears the friend action with the label");
});

test("friend-race labels do not outlive the race: the next solo build restores MENU", () => {
  const { cars } = tiedSeason();
  let live = true;
  const h = bootResults({ season: null, cars, seasonMode: false, netPlay: { active: () => live, ownsClassification: () => false, peerResult: () => null } });
  h.api.buildResults(cars.slice());
  assert.equal(h.els.resMenu.textContent, "NEW FRIEND ROOM");
  live = false; clear(h.els.resultsTable);
  h.api.buildResults(cars.slice());
  assert.equal(h.els.resMenu.textContent, "MENU");
  h.G.player = { best: Infinity };
  h.G.records = { board: () => [] };
  clear(h.els.resultsTable);
  h.api.buildTTResults();
  assert.equal(h.els.resMenu.textContent, "MENU", "TT clears the previous friend-room action label");
});

test("RESULTS opens at the top with the winner in the head; your row sticks inside its ranking list only", () => {
  const { season, cars } = tiedSeason();
  const h = bootResults({ season, cars });
  const head = h.dom.document.createElement("div");
  head.appendChild(h.els.resultsTitle);
  const scrolls = [];
  const orig = h.dom.document.createElement.bind(h.dom.document);
  h.dom.document.createElement = (tag) => {
    const el = orig(tag);
    el.scrollIntoView = () => { scrolls.push(el.className); };
    return el;
  };
  h.els.resultsTable.scrollTop = 1260;
  h.api.buildResults(cars.slice());
  assert.deepEqual(scrolls, [], "no scrollIntoView: it opened 844x390 ~1260px down, podium and winner off-screen");
  assert.equal(h.els.resultsTable.scrollTop, 0, "the sheet opens at its top");
  const chip = head.children.find((c) => c.id === "res-winner");
  assert.ok(chip && !chip.hidden, "a winner chip sits in the head, outside the scroller");
  assert.equal(chip.textContent, "P1 " + cars[0].code);
  h.G.player = { best: Infinity };
  h.G.records = { board: () => [] };
  h.G.referencePole = () => 0;
  h.api.buildTTResults();
  assert.equal(chip.hidden, true, "Time Trial has no race winner");
  const css = cssRules(readCssSource("css/overlays.css"));
  assert.equal(decl(css, "#results-table .res-row.you", "position"), "relative", "the TT headline (no list) stays in flow");
  const pinned = ruleFor(css, '#results-table [data-results-part="ranking"] > .res-row.you', "position").decls;
  assert.deepEqual([pinned.get("position"), pinned.get("top"), pinned.get("bottom")], ["sticky", "0", "0"], "pinned at whichever edge, within its list");
  assert.equal(decl(css, "#results-table .res-row.you:has([data-stint-details][open])", "position"), "relative",
    "an open TYRE STINTS fold drops the row into flow instead of covering the rows after it");
  // UI contract #5153 gap 12 (PR D): the PINNED PODIUM is keyed on the SHEET's density and shape, never the body's, and
  // the pin count comes from the pane through data-pins (results-sheet.js): 2 keeps P1 + YOU, 1 keeps YOU alone.
  const raw = readCssSource("css/overlays.css");
  assert.doesNotMatch(raw, /body\[data-density="compact"\]\[data-shape="wide"\]\) #results-table/,
    "the podium pins read the sheet's flags, not the body's (a desktop window at a small UI SIZE is a compact wide BODY too)");
  const KEY = ':where(#results .sheet[data-density="compact"]:not([data-shape="tall"])) #results-table';
  assert.ok(raw.includes(KEY + ' .res-row[role="listitem"]:is(.p1, .p2, .p3) { position: sticky;'), "P1-P3 stick under the sheet key");
  assert.ok(raw.includes(KEY + '[data-pins="2"] .res-row[role="listitem"]:is(.p2, .p3):not(.you) { position: static; }'), "two pins: P2 and P3 scroll");
  assert.ok(raw.includes(KEY + '[data-pins="2"] .res-row[role="listitem"].you:not(.p1) { top: var(--rr-h); }'), "two pins: YOU sits under P1");
  assert.ok(raw.includes(KEY + '[data-pins="1"] .res-row[role="listitem"]:is(.p1, .p2, .p3):not(.you) { position: static; }'), "one pin: the podium scrolls");
  assert.ok(raw.includes(KEY + '[data-pins="1"] .res-row[role="listitem"].you { top: 0; }'), "one pin: YOU at the top edge");
});

test("RESULTS name clamps to two lines and drops pts on narrow before ellipsis", () => {
  const css = readCssSource("css/overlays.css");
  assert.match(css, /\.res-name \{[^}]*-webkit-line-clamp:\s*2/s, ".res-name wraps/clamps to 2 lines");
  assert.match(css, /body\[data-width="narrow"\] #results-table > \.res-row > \.res-pos ~ \.res-pts \{ display: none; \}/,
    "narrow widths drop classification pts (sibling of .res-pos) before name ellipsis");
});

test("finishRace does not stamp the go() 0.5s floor as official winner elapsed", () => {
  // go() floors raceT at 0.5; a harness finishRace that copied it printed
  // OFFICIAL WINNER ELAPSED 0:00.500. Only stamp a clock when raceT has left that floor.
  // The REAL RaceCeremony.finishThrough (the __apex.finishRace body) marks the
  // field and hands the order to the REAL RESULTS sheet; the sheet is read back.
  const Ceremony = vm.runInNewContext(src("js/race/ceremony.js") + "\n;RaceCeremony", { Object, Number, Math }, { filename: absSrc("js/race/ceremony.js") });
  const team = (id, color) => ({ id, name: id.toUpperCase(), color });
  const field = () => [
    { driverId: "w", code: "WIN", name: "Winner", team: team("red", [1, 0, 0]), lap: 5, penalty: 0 },
    { driverId: "s", code: "SEC", name: "Second", team: team("blue", [0, 0, 1]), lap: 5, penalty: 0 },
  ];
  const finishAt = (raceT) => {
    const cars = field(), h = bootResults({ season: null, cars, seasonMode: false });
    h.G.raceT = raceT;
    Ceremony.finishThrough(h.G, (order) => h.api.buildResults(order), (cs) => cs.slice(), {});
    const summary = h.els.resultsTable.children.find((c) => /OFFICIAL WINNER ELAPSED/.test(c.textContent || ""));
    return { cars, summary };
  };
  const floor = finishAt(0.5);
  assert.ok(floor.cars.every((c) => c.finished), "finishRace marks the field finished");
  assert.ok(floor.cars.every((c) => c.finishT === 0), `at the floor no clock is stamped: ${floor.cars.map((c) => c.finishT)}`);
  assert.equal(floor.summary, undefined, `RESULTS prints no official elapsed off the 0.5 s floor: ${floor.summary && floor.summary.textContent}`);
  // A race that actually ran stamps its clock, and the sheet prints it.
  const ran = finishAt(100);
  assert.ok(ran.cars.every((c) => c.finishT === 100));
  assert.ok(ran.summary, "a real race clock is the official elapsed");
  assert.match(ran.summary.textContent, /WIN.*1:40\.00/);
});

test("classification and championship lists are named and separate from result stories", () => {
  const { season, cars } = tiedSeason(), h = bootResults({ season, cars });
  h.api.buildResults(cars.slice());
  const lists = h.els.resultsTable.children.filter(e => e.getAttribute("role") === "list");
  assert.deepEqual(lists.map(e => e.getAttribute("aria-label")), ["Race classification", "Driver standings", "Constructor standings"]);
  for (const list of lists) for (const row of list.children) {
    assert.equal(row.getAttribute("role"), "listitem");
    const sw = row.children.find(e => e.classList.contains("res-swatch"));
    if (list.getAttribute("aria-label") !== "Constructor standings") {
      assert.equal(sw.getAttribute("role"), "img");
      assert.equal(sw.getAttribute("aria-label"), row.classList.contains("you") ? "RED" : "BLUE");
      assert.ok(!sw.getAttribute("aria-hidden"), "a named swatch is not hidden");
    } else assert.equal(sw.getAttribute("aria-hidden"), "true");
  }
  assert.equal(lists[0].children.length, cars.length);
  assert.ok(h.els.resultsTable.children.find(e => e.getAttribute("data-results-part") === "story"));
  h.api.buildStandings();
  assert.deepEqual(h.dom.byId("standings-body").children.filter(e => e.getAttribute("role") === "list").map(e => e.getAttribute("aria-label")), ["Driver standings", "Constructor standings"]);
});

test("driver standings speak each team once; a constructor row's swatch stays hidden (#16659)", () => {
  const { season, cars } = tiedSeason(), h = bootResults({ season, cars });
  const swatches = (el, kind) => rowsOf(el.children.find((e) => e.getAttribute("data-ranking") === kind)).map((r) => {
    const sw = r.children.find((e) => e.classList.contains("res-swatch"));
    return [nameOf(r), sw.getAttribute("role") || "", sw.getAttribute("aria-label") || "", sw.getAttribute("aria-hidden") || ""];
  });
  const body = h.dom.byId("standings-body"), table = h.els.resultsTable;
  const drivers = [["BBB  Bravo", "img", "BLUE", ""], ["AAA  Alpha", "img", "RED", ""]];
  const constructors = [["BLUE", "", "", "true"], ["RED", "", "", "true"]];
  h.api.buildStandings();
  assert.deepEqual(swatches(body, "drivers"), drivers, "STANDINGS");
  assert.deepEqual(swatches(body, "constructors").sort(), constructors, "STANDINGS constructors");
  h.api.buildResults(cars.slice());
  assert.deepEqual(swatches(table, "drivers"), drivers, "RESULTS");
  assert.deepEqual(swatches(table, "constructors").sort(), constructors, "RESULTS constructors");
  clear(table);
  h.api.buildChampion();
  assert.deepEqual(swatches(table, "drivers"), [["BBB", "img", "BLUE", ""], ["AAA", "img", "RED", ""]], "CHAMPION");
  // Off this grid the seat id still names the team; an unknown team's grey swatch says nothing.
  Object.assign(season.pts, { "red:1": 2, "gone:0": 1 }); clear(body);
  h.api.buildStandings();
  assert.deepEqual(swatches(body, "drivers").slice(2), [["red:1", "img", "RED", ""], ["gone:0", "", "", "true"]]);
});

test("tyre stint details expose the same compound names and completed ranges as the strip", () => {
  const { cars } = tiedSeason(), h = bootResults({ season: null, cars, seasonMode: false });
  let stints = [{ code: "S", lap0: 0, lap1: 8, laps: 8, colour: [1, 0, 0] }, { code: "M", lap0: 8, lap1: 20, laps: 12, colour: [1, 1, 0] }], wear = true;
  h.G.tyres = { on: () => wear, stints: () => stints };
  const build = () => { clear(h.els.resultsTable); h.api.buildResults(cars.slice()); return rowsOf(h.els.resultsTable)[0]; };
  let row = build();
  const strip = () => row.children.find(e => e.classList.contains("res-stints"));
  const details = () => row.children.find(e => e.classList.contains("res-name")).children.find(e => e.getAttribute("data-stint-details") != null);
  assert.equal(details().tagName, "DETAILS"); assert.equal(details().children[0].tagName, "SUMMARY");
  assert.equal(details().children[1].textContent, "Soft — completed laps 0-8; Medium — completed laps 8-20");
  assert.equal(strip().getAttribute("aria-label"), "Tyre stints: " + details().children[1].textContent);
  stints = [{ code: "S", lap0: 0, lap1: 0, laps: 0, colour: [1, 0, 0] }]; row = build();
  assert.equal(strip().children[0].style.flex, "1"); assert.match(details().children[1].textContent, /0-0/);
  wear = false; row = build(); assert.equal(strip(), undefined); assert.equal(details(), undefined);
});

test("career settlement displays final sponsor target, MET/MISSED and reason without changing legacy payouts", () => {
  const { cars } = tiedSeason();
  const build = (verdict) => {
    const h = bootResults({ season: null, cars, seasonMode: false });
    h.G.careerSettlement = { pos: 1, pts: 25, money: 500, rep: 50, sponsorPay: verdict && verdict.met ? verdict.pay : 0,
      ...(verdict === undefined ? {} : { sponsorVerdict: verdict }) };
    h.api.buildResults(cars.slice());
    const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
    return box.children.map(row => row.children.map(cell => cell.textContent).join(" | "));
  };
  const target = "Score 3 points in the final 1 round";
  const missed = build({ met: false, label: target, reason: "Target missed", pay: 0 });
  assert.ok(missed.includes("Sponsor target — " + target + " | MISSED · Target missed"));
  assert.equal(missed.some(text => text.startsWith("Sponsor bonus")), false);
  const met = build({ met: true, label: target, reason: "Target met", pay: 125 });
  assert.ok(met.includes("Sponsor target — " + target + " | MET · Target met"));
  assert.equal(met.filter(text => text === "Sponsor bonus | +125 cr").length, 1);
  assert.deepEqual(build(null), build(undefined), "legacy and absent verdict keep the existing debrief");
});

// #14940: the money rows must add up to the balance change the player sees.
test("career settlement prints the brief stake and the wages actually taken (#14940)", () => {
  const { cars } = tiedSeason();
  const build = (st) => {
    const h = bootResults({ season: null, cars, seasonMode: false });
    h.G.careerSettlement = { pos: 1, pts: 25, money: 500, rep: 50, sponsorPay: 0, ...st };
    h.api.buildResults(cars.slice());
    const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
    return box.children.map(row => row.children.map(cell => cell.textContent).join(" | "));
  };
  assert.ok(build({ obj: { done: true }, stake: 50, stakeNet: 50 }).includes("Stake won | +50 cr"));
  assert.ok(build({ obj: { done: false }, stake: 50, stakeNet: -50 }).includes("Stake lost | \u221250 cr"));
  assert.equal(build({ obj: { done: false }, stake: 50, stakeNet: 0 }).some(t => t.startsWith("Stake")), false, "freeMoney took nothing");
  assert.equal(build({}).some(t => t.startsWith("Stake")), false, "no stake, no row");
  assert.ok(build({ wages: 33, wagesPaid: 10 }).includes("Driver wages | \u221210 cr"), "the floor forgave the rest");
  assert.ok(build({ wages: 33 }).includes("Driver wages | \u221233 cr"), "a settlement from before wagesPaid");
  assert.equal(build({ wages: 33, wagesPaid: 0 }).some(t => t.startsWith("Driver wages")), false);
});

test("a career round whose save was refused says so, with the reason and the raced round (#14940)", () => {
  const build = (status, inCareer = true) => {
    const { season, cars } = tiedSeason();
    const h = bootResults({ season, cars, globals: {
      Career: { objectiveLabel: () => "", OBJ_BONUS: 0, inCareer: () => inCareer, saveStatus: () => status } } });
    const round = season.round;
    h.api.buildResults(cars.slice());
    const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
    const labels = h.els.resultsTable.children.filter(e => e.classList.contains("sel-label")).map(e => e.textContent);
    return { box, labels, title: h.els.resultsTitle.textContent, round, text: box ? box.children.map(e => e.textContent).join(" | ") : "" };
  };
  const refused = build({ ok: false, durable: false, reason: "conflict" });
  assert.ok(refused.box, "the notice is shown");
  assert.ok(refused.text.startsWith("ROUND " + (refused.round + 1) + " NOT SAVED | This career changed in another tab. No points or credits"), refused.text);
  assert.ok(refused.title.startsWith("ROUND " + (refused.round + 1) + " "), "the rolled-back season still names the raced round: " + refused.title);
  assert.equal(refused.box.getAttribute("data-say"), "", "spoken with the sheet");
  assert.ok(build({ ok: false, reason: "newer-version" }).text.includes("A newer version of the game saved this career. Reload to update."));
  assert.ok(build({ ok: false, reason: "quota" }).text.includes("This career could not be saved."));
  assert.ok(build({ ok: false, reason: "writer-elsewhere" }).text.includes("Another tab or window is saving"));
  assert.ok(refused.labels.includes("DRIVERS — THIS ROUND NOT COUNTED"), "the standings below exclude this race: " + refused.labels);
  const saved = build({ ok: true, durable: true, reason: null });
  assert.equal(saved.box, undefined, "no settlement and a healthy save: no notice");
  assert.ok(saved.title.startsWith("ROUND " + saved.round + " "));
  assert.equal(build({ ok: false, reason: "conflict" }, false).box, undefined, "a standalone season is never a refused career round");
});

test("a standalone season race that was not saved says so, with the reason and the raced round (#16434)", () => {
  const build = (unsaved, sprint = false) => {
    const { season, cars } = tiedSeason();
    const h = bootResults({ season, cars });
    h.api.buildResults(cars.slice(), { sprint, unsaved });
    const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
    const drivers = h.els.resultsTable.children.filter(e => e.classList.contains("sel-label")).map(e => e.textContent).find(t => t.indexOf("DRIVERS") === 0);
    return { drivers, title: h.els.resultsTitle.textContent, text: box ? box.children.map(e => e.textContent).join(" | ") : "" };
  };   // tiedSeason() stands at round 2
  const refused = build({ reason: "conflict", scored: null });
  assert.equal(refused.text, "ROUND 3 NOT SAVED | This championship changed in another tab. This result was not added to the standings.");
  assert.equal(refused.title, "ROUND 3 — BAHRAIN");
  assert.equal(refused.drivers, "DRIVERS — THIS ROUND NOT COUNTED");
  const counted = build({ reason: "conflict", scored: "race" });   // award() ran, only the write was refused
  assert.equal(counted.text, "ROUND 2 NOT SAVED | This championship changed in another tab. The points below are lost when you reload.");
  assert.deepEqual([counted.title, counted.drivers], ["ROUND 2 — BAHRAIN", "DRIVERS — AFTER ROUND 2"]);
  assert.equal(build({ reason: "non-finite", scored: "race" }).text,
    "ROUND 2 NOT SAVED | This championship could not be saved. The points below are lost when you reload.");
  const sprint = build({ reason: "conflict", scored: null }, true);
  assert.deepEqual([sprint.text, sprint.drivers], [refused.text, refused.drivers]);
  assert.equal(build(null).text, "", "a saved round shows no notice");
});

// #15541: one thing done well, and PRACTICE THIS on the biggest cause a solo goal trains. The insights are the real
// RaceInsights over a journal the test drives.
function craftSheet({ car = {}, tick = null, settlement = null, saveStatus = null } = {}) {
  const { season, cars } = tiedSeason();
  Object.assign(cars[0], { prog: 0, lap: 1, speed: 40, energy: 1, gridPos: 1 }, car);
  const h = bootResults({ season, cars, globals: { Career: { objectiveLabel: () => "", OBJ_BONUS: 0, inCareer: () => true,
    saveStatus: () => saveStatus || { ok: true, durable: true, reason: null } } } });
  vm.runInContext(src("js/race/race-insights.js"), h.ctx, { filename: absSrc("js/race/race-insights.js") });
  const disk = new Map([["career", "c"], ["season", "s"], ["records", "r"], ["ghost", "g"], ["circuitMastery", "m"]]);
  const log = [], timers = [], said = [];
  Object.assign(h.ctx, { LiveRegion: { say: (text) => said.push(text) }, setTimeout: (fn) => timers.push(fn) });
  h.els.results.hidden = false;
  Object.assign(h.G, { state: "race", player: cars[0], raceT: 0, sectorIdx: 0, lapsTarget: 5, announce() {},
    records: { key: () => "class" }, store: { get: (k, d) => disk.get(k) ?? d, set: (k, v) => disk.set(k, v) } });
  const insights = vm.runInContext("RaceInsights", h.ctx).create(h.G);
  insights.update(cars[0]);
  for (const step of [{ prog: 40 }, tick].filter(Boolean)) { Object.assign(cars[0], step); h.G.raceT += 1; insights.update(cars[0]); }
  h.G.coach = { insights, setPracticeGoal: (id) => log.push("goal " + id) };
  h.G.quitToMenu = (then) => { log.push("quit"); then(); };
  h.ctx.UiExperience = { openPractice: () => log.push("openPractice") };
  h.dom.byId("mb-practice").click = () => log.push("title button clicked");
  h.G.careerSettlement = settlement;
  h.ctx.CareerMediaUi = { append: (_G, box) => { const b = h.ctx.document.createElement("button"); b.textContent = "PRESS ANSWER"; box.appendChild(b); } };
  h.api.buildResults(cars.slice());
  const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
  const craft = box.children.filter(e => e.classList.contains("craft")).map(e => e.children.map(c => c.textContent).join(" | "));
  timers.splice(0).forEach((fn) => fn());
  return { box, craft, log, disk, said, buttons: box.children.filter(e => e.id === "res-practice") };
}
const SETTLED = { pos: 1, pts: 25, money: 500, rep: 50, sponsorPay: 0, craft: .9 };

test("a clean race says so and offers no practice (#15541)", () => {
  const r = craftSheet({ settlement: SETTLED });
  assert.deepEqual(r.craft, ["Went well | No car contact, no track-limits warnings"]);
  assert.equal(r.buttons.length, 0);
});

test("one cause gets one PRACTICE THIS, which opens Practice with the goal and writes nothing (#15541)", () => {
  const r = craftSheet({ settlement: SETTLED, tick: { cutWarn: 1, offroad: true } });
  assert.deepEqual(r.craft, ["Went well | No car contact", "Track-limits warnings × 1 | lap 1", "Off the track × 1 | lap 1"]);
  assert.equal(r.buttons.length, 1, "the biggest trainable cause only");
  const b = r.buttons[0];
  assert.equal(r.box.children[r.box.children.indexOf(b) - 1].children[0].textContent, "Track-limits warnings × 1", "under its cause");
  assert.equal(b.type, "button", "a real button: touch, keyboard and gamepad reach it as they reach MENU");
  assert.equal(b.getAttribute("aria-label"), "Practice this: Track-limits warnings");
  assert.deepEqual(r.log, [], "building the sheet opens nothing");
  assert.ok(r.said.length === 1 && r.said[0].includes("Track-limits warnings × 1 lap 1") && !r.said[0].includes("PRACTICE THIS"), "the result is spoken, the button label is not: " + r.said);
  assert.ok(r.said[0].includes("PRESS ANSWER"), "the press card's answers are still read out: " + r.said);
  const before = JSON.stringify([...r.disk]);
  b.onclick();
  assert.deepEqual(r.log, ["quit", "goal corner", "openPractice"], "the goal is picked first, then the owner's function opens Practice");
  assert.equal(JSON.stringify([...r.disk]), before, "career, season, records, ghost and mastery are byte-equal");
});

test("a cause with no solo goal has no button (#15541)", () => {
  const r = craftSheet({ settlement: SETTLED, tick: { contactT: 1 } });
  assert.deepEqual(r.craft, ["Went well | No track-limits warnings", "Car contact × 1 | lap 1"]);
  assert.equal(r.buttons.length, 0);
});

test("a DNF claims nothing went well, and still offers practice for its trainable cause (#15541)", () => {
  const r = craftSheet({ settlement: { ...SETTLED, dnf: "engine" }, car: { gridPos: 9 }, tick: { cutWarn: 1, retired: true } });
  assert.deepEqual(r.craft, ["Track-limits warnings × 1 | lap 1", "Retired × 1 | lap 1"]);
  assert.equal(r.buttons.length, 1);
});

test("a result that was not saved keeps its debrief beside the notice (#15541)", () => {
  const refused = craftSheet({ saveStatus: { ok: false, reason: "conflict" }, car: { gridPos: 4 }, tick: { cutWarn: 1 } });
  assert.ok(refused.box.children[0].textContent.endsWith("NOT SAVED"));
  assert.deepEqual(refused.craft, ["Went well | Gained 3 places from the grid", "Track-limits warnings × 1 | lap 1"]);
  assert.equal(refused.buttons.length, 1);
  const session = craftSheet({ settlement: { ...SETTLED, unsaved: true } });
  assert.equal(session.craft.length, 1);
  assert.ok(session.box.children.some(e => e.id === "res-settle-unsaved"));
});

// UI hunt 3: the earnings card was a role=status region built already filled,
// which screen readers do not announce. It is spoken once per result instead.
test("the round's earnings are spoken once per result, as words, and a rebuild stays quiet", () => {
  const { cars } = tiedSeason();
  const said = [], timers = [];
  const h = bootResults({ season: null, cars, seasonMode: false, globals: {
    LiveRegion: { say: (text, kind) => said.push([text, kind]) }, setTimeout: (fn) => timers.push(fn) } });
  h.els.results.hidden = false;
  h.G.careerSettlement = { pos: 1, pts: 25, money: 500, rep: 50, sponsorPay: 0 };
  const order = cars.slice();
  h.api.buildResults(order);
  const box = h.els.resultsTable.children.find((e) => e.classList.contains("res-settle"));
  assert.equal(box.getAttribute("role"), null, "no pre-filled live region");
  timers.splice(0).forEach((fn) => fn());
  assert.equal(said.length, 1);
  assert.equal(said[0][1], "save");
  assert.ok(said[0][0].startsWith("ROUND SETTLED "), "heading and figures are separate words: " + said[0][0]);
  h.api.buildResults(order);
  timers.splice(0).forEach((fn) => fn());
  assert.equal(said.length, 1, "a rebuild of the same result is not spoken again");
});

test("translated results views expose stable navigation state and replace stale champion state", () => {
  const { season, cars } = tiedSeason();
  const h = bootResults({ season, cars, catalogue: {
    "results.worldChampion": "WELTMEISTER", "results.finalStandings": "ENDSTAND",
    "results.points": "{points} Punkte", "results.championAnnouncement": "{code} IST WELTMEISTER!",
    "results.mainMenu": "HAUPTMENÜ",
  } });
  let announcement;
  h.G.announce = (text) => { announcement = text; };
  h.api.buildChampion();
  assert.equal(h.els.resultsTitle.textContent, "WELTMEISTER");
  assert.equal(h.els.resultsTable.children[0].textContent, "BBB  Bravo");
  assert.equal(rowsOf(h.els.resultsTable)[0].children.find(c => c.classList.contains("res-pts")).textContent, "25 Punkte");
  assert.equal(announcement, "BBB IST WELTMEISTER!");
  assert.equal(h.els.resNext.textContent, "HAUPTMENÜ");
  assert.equal(h.els.results.dataset.resultsView, "champion", "navigation reads the view, independent of translated copy");
  h.api.buildStandings();
  assert.equal(h.els.results.dataset.resultsView, "champion", "the separate standings panel preserves the active champion view");
  clear(h.els.resultsTable);
  h.G.seasonMode = false;
  h.api.buildResults(cars.slice());
  assert.equal(h.els.results.dataset.resultsView, "race", "race results replace a previous champion marker");
  h.G.seasonMode = true;
  clear(h.els.resultsTable); h.api.buildResults(cars.slice(), { sprint: true });
  assert.equal(h.els.results.dataset.resultsView, "race", "sprint results cannot retain the champion action");
  clear(h.els.resultsTable);
  h.api.buildChampion();
  assert.equal(h.els.results.dataset.resultsView, "champion");
  h.G.player = { best: Infinity };
  h.G.records = { board: () => [] };
  clear(h.els.resultsTable);
  h.api.buildTTResults();
  assert.equal(h.els.results.dataset.resultsView, "tt", "time trial replaces a previous champion marker");
});

test("resNext uses the results view through translated first and second champion clicks", () => {
  const { season, cars } = tiedSeason();
  season.round = 3;
  const h = bootResults({ season, cars, catalogue: { "results.mainMenu": "HAUPTMENÜ" } });
  const source = read("js/game.js");
  const start = source.indexOf("els.resNext.onclick = () => {");
  assert.ok(start >= 0);
  const end = source.indexOf("\n};", source.indexOf("const resultsNav = {", start));   // the handler and the GameModes nav steps it hands over
  assert.ok(end > start);
  let championBuilds = 0, cleared = 0, menus = 0;
  const ctx = vm.createContext({
    els: h.els, season, G: { flow: "season", session: "race" },
    resultsCam: { reset() {} }, RaceCeremony: { resetLive() {} }, announcer: { stop() {} },
    isCareer: () => false, isChampionship: () => true,
    SeasonCal: { rounds: () => 3, clear: () => { cleared++; return { ok: true }; } },
    buildChampion: () => { championBuilds++; h.api.buildChampion(); },
    quitToMenu: () => { menus++; },
  });
  ensureGameModes(ctx);
  vm.runInContext(source.slice(start, end + 3), ctx);
  // A stale English label must not turn an explicitly marked race view into
  // the second click. The real builder supplies the translated next action.
  h.els.results.dataset.resultsView = "race";
  h.els.resNext.textContent = "MAIN MENU";
  h.els.resNext.onclick();
  assert.equal(championBuilds, 1);
  assert.equal(menus, 0);
  assert.equal(cleared, 0);
  assert.equal(h.els.results.dataset.resultsView, "champion");
  assert.equal(h.els.resNext.textContent, "HAUPTMENÜ");
  h.els.resNext.onclick();
  assert.equal(championBuilds, 1, "translated second click must not rebuild the champion panel");
  assert.equal(cleared, 1);
  assert.equal(menus, 1);
  assert.equal(ctx.season, null);
  assert.equal(h.els.resultsTitle.style.color, "");
});

test("translated stint accessibility and craft debrief localise prose ranges and counts", () => {
  const { cars } = tiedSeason();
  const h = bootResults({ season: null, cars, seasonMode: false, catalogue: {
    "results.tyre.S": "Weich", "results.stints.range": "{compound} — Runden {from}-{to}",
    "results.stints.tooltip": "{code} — Runden {from}-{to}", "results.stints.label": "Reifen: {stints}",
    "results.craftCount": "{label}: {count}", "results.craftLaps": "Runde {laps}",
  } });
  h.G.tyres = { on: () => true, stints: () => [{ code: "S", lap0: 1000, lap1: 2000, laps: 1000, colour: [1, 0, 0] }] };
  h.G.careerSettlement = { money: 500, rep: 50, craft: .9 };
  h.G.coach = { insights: { settle: () => [], wentWell: () => null, debrief: () => [{ label: "Bremse", count: 1000, laps: [1000, 2000] }] } };
  h.api.buildResults(cars.slice());
  const row = rowsOf(h.els.resultsTable)[0], strip = row.children.find(e => e.classList.contains("res-stints"));
  assert.equal(strip.getAttribute("aria-label"), "Reifen: Weich — Runden 1.000-2.000");
  assert.equal(strip.children[0].title, "S — Runden 1.000-2.000");
  const detail = row.children.find(e => e.classList.contains("res-name")).children.find(e => e.getAttribute("data-stint-details") != null);
  assert.equal(detail.children[1].textContent, "Weich — Runden 1.000-2.000");
  const box = h.els.resultsTable.children.find(e => e.classList.contains("res-settle"));
  const debrief = box.children.find(e => e.classList.contains("craft"));
  assert.deepEqual(debrief.children.map(e => e.textContent), ["Bremse: 1.000", "Runde 1.000, 2.000"]);
});

test("STEWARDS: one before the first line crossing is LAP 1, never LAP 0 (#5883)", () => {
  const { cars } = tiedSeason();
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.G.coach = { insights: { settle: () => [
    { kind: "contact", lap: 0, text: "Car contact" },
    { kind: "limits", lap: 3, sector: 2, text: "Track-limits warning 1" },
  ], debrief: () => [] } };
  h.api.buildResults(cars.slice());
  const card = h.els.resultsTable.children.find((e) => e.id === "res-stewards");
  const rows = card.querySelectorAll(".res-stewards-row");
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes("LAP 1"));
  assert.ok(rows[0].textContent.includes("Car contact"));
  assert.ok(rows[1].textContent.includes("LAP 3"));
  assert.ok(rows[1].textContent.includes("Sector 3"));
  assert.ok(rows[1].textContent.includes("Warning 1"));
});

// #5672: CLEAR GHOST deleted the PB ghost AND its medal on one tap, and YOUR PB read +0.000s on every record
// (Ghost.finishLap had already made this lap the ghost). The clear arms first; the PB row compares with the
// comparable board best captured by SessionRecords before the timed lap was written.
function bootTT(priorBest) {
  let cleared = 0;
  const ghost = { snapshot: () => null, hasGhost: () => true, bestTime: () => 131.055, meta: () => ({ prevBest: 200 }), medal: () => null, clear() { cleared++; return true; } };
  const h = bootResults({ season: null, cars: [], seasonMode: false, globals: { Ghost: ghost } });
  const armed = new Set(), labels = [];
  Object.assign(h.G, {
    player: { best: 131.0552 }, ttNewRecord: true, ttSessionTs: 10,
    records: { clearGhost: () => ghost.clear(), acceptedBest: () => 131.0552, acceptedNewRecord: () => true, acceptedPriorBest: () => priorBest,
      board: () => [{ t: 131.055, code: "AAA", name: "Alpha", teamId: "red", ts: 11 }] }, teamById: () => null,
    // game.js armConfirm's contract: the first press arms (label swap), the second runs the action.
    armConfirm: (btn, text, action) => { if (!armed.has(btn)) { armed.add(btn); labels.push(text); btn.textContent = text; return false; } armed.delete(btn); action(); return true; },
  });
  h.api.buildTTResults();
  return { h, labels, cleared: () => cleared };
}
const ttRow = (h, name) => rowsOf(h.els.resultsTable).find((r) => nameOf(r) === name);
const ttPts = (row) => row.children.find((c) => c.classList.contains("res-pts")).textContent;

test("TIME TRIAL: a new record compares to the prior board best even with old ghost metadata (#5672)", () => {
  assert.equal(ttPts(ttRow(bootTT(132.252).h, "VS PRIOR PB")), "-1.197s");
  assert.equal(ttPts(ttRow(bootTT(Infinity).h, "PERSONAL BEST")), "FIRST COMPARABLE LAP");
});

test("TIME TRIAL: CLEAR GHOST arms on the first tap and clears only on the second (#5672)", () => {
  const t = bootTT(132.252);
  const btn = () => t.h.els.resultsTable.children.find((c) => c.id === "res-ghost-clear");
  btn().onclick();
  assert.deepEqual([t.cleared(), btn().textContent, t.labels], [0, "TAP AGAIN TO CLEAR", ["TAP AGAIN TO CLEAR"]]);
  btn().onclick();
  assert.equal(t.cleared(), 1);
});

// Clean-room audit fixes 54 and 72 (results sheet, screen-reader side).
function bootSpoken(extra = {}) {
  const said = [], observers = [], timers = [];
  const MutationObserver = class {
    constructor(fn) { this.fn = fn; this.on = false; observers.push(this); }
    observe(target) { this.target = target; this.on = true; }
    disconnect() { this.on = false; }
  };
  const h = bootResults({ season: null, cars: [], seasonMode: false, globals: {
    LiveRegion: { say: (text) => said.push(text) }, MutationObserver, setTimeout: (fn) => { timers.push(fn); return timers.length; }, ...extra } });
  h.els.results.hidden = true;
  const show = () => { h.els.results.hidden = false; for (const o of observers.slice()) if (o.on && o.target === h.els.results) o.fn([]); };
  const hide = () => { h.els.results.hidden = true; for (const o of observers.slice()) if (o.on && o.target === h.els.results) o.fn([]); };
  return { ...h, said, show, hide };
}
const raceOf = (winner) => {
  const team = { id: "red", name: "RED", color: [1, 0, 0] };
  return [winner, "B", "C"].map((code, i) => ({ driverId: code + i, code: code.padEnd(3, "X"), name: code, team, best: 80 + i,
    finished: true, lap: 5, finishT: 400 + i, penalty: 0, gridPos: i + 1, isPlayer: i === 1 }));
};

test("results announcements from races quit while the sheet was hidden do not pile up on the next one", () => {
  const h = bootSpoken();
  for (const w of ["VER", "NOR", "LEC"]) { const cars = raceOf(w); h.G.player = cars[1]; h.api.buildResults(cars); }
  const cars = raceOf("HAM"); h.G.player = cars[1]; h.api.buildResults(cars);
  h.show();
  assert.deepEqual(h.said.map((t) => /HAM/.test(t)), [true], "one announcement, for the sheet shown: " + JSON.stringify(h.said));
});

test("a race quit while its sheet was hidden is not read over the next TIME TRIAL or CHAMPION sheet (#14475)", () => {
  for (const next of ["tt", "champion"]) {
    const h = bootSpoken();
    const cars = raceOf("VER"); h.G.player = cars[1]; h.G.cars = cars;
    h.api.buildResults(cars);
    if (next === "tt") {
      h.G.records = { acceptedBest: () => 90, acceptedNewRecord: () => false, acceptedPriorBest: () => 90, board: () => [] };
      h.G.teamById = () => null; h.G.armConfirm = () => false;
      h.api.buildTTResults();
    } else {
      h.G.season = { round: 3, pts: { VER0: 25 }, teamPts: {}, driverCodes: {}, finishes: {} };
      h.api.buildChampion();
    }
    h.show();
    assert.deepEqual(h.said, [], next + ": nothing from the race");
  }
});

test("each driver's tyre-stint disclosure is named for that driver", () => {
  const stints = () => [{ code: "M", laps: 5, lap0: 1, lap1: 5, colour: [1, 1, 1] }];
  const h = bootSpoken();
  h.G.tyres = { on: () => true, stints };
  const cars = raceOf("VER"); h.G.player = cars[1]; h.api.buildResults(cars);
  const names = [];
  const walk = (n) => { if (n.tagName && n.tagName.toLowerCase() === "summary") names.push(n.getAttribute("aria-label") || n.textContent); (n.children || []).forEach(walk); };
  walk(h.els.resultsTable);
  assert.deepEqual(names, ["TYRE STINTS — VER", "TYRE STINTS — B", "TYRE STINTS — C"]);
});

// #7052: the classification row skeleton, recorded before GameResultsSheet.row built it.
test("results classification rows keep their DOM skeleton (pin for the shared row builder)", () => {
  const { cars } = tiedSeason();
  const h = bootResults({ season: null, cars, seasonMode: false });
  h.api.buildResults(cars.slice());
  const skel = (e) => e.tagName.toLowerCase() + "." + e.className + (e.getAttribute("role") ? "[role=" + e.getAttribute("role") + "]" : "") +
    (e.getAttribute("aria-hidden") ? "[hidden]" : "") + (e.children.length ? "(" + e.children.map(skel).join(",") + ")" : "");
  const rows = rowsOf(h.els.resultsTable);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.className), ["res-row p1 you", "res-row p2"]);
  for (const r of rows) {
    assert.deepEqual(r.children.map((c) => c.className.split(" ")[0]).filter((c, i, a) => a.indexOf(c) === i && c.startsWith("res-")),
      ["res-pos", "res-swatch", "res-name", "res-pts"]);
    assert.equal(r.getAttribute("role"), "listitem");
    assert.ok(!r.children[1].getAttribute("aria-hidden"), "the results swatch speaks the team (#16191)");
    assert.equal(r.children[1].getAttribute("aria-label"), r.classList.contains("you") ? "RED" : "BLUE");
    assert.equal(r.children[0].tagName.toLowerCase(), "span");
    const name = r.children.find((c) => c.classList.contains("res-name"));
    assert.equal(name.tagName.toLowerCase(), "div");
    assert.equal(r.children.at(-1).className, "res-pts", "points are the last child");
  }
  assert.equal(skel(rows[0]), "div.res-row p1 you[role=listitem](span.res-pos,span.res-swatch[role=img],div.res-name,span.res-pts)");
});

test("sheets that open over another sheet are opaque-backed (#7694, #13405, #14001)", () => {
  // --panel is ~88% carbon: a dialog stacked over the pause menu, the garage or Race Settings let what is beneath
  // read through its text. Each stacked sheet paints the opaque --surf-1 instead.
  const rules = cssRules(readCssSource("css/dialogs.css"));
  for (const id of ["standings", "customize", "howtoplay", "duel-picker"]) {
    const bg = decl(rules, `#${id} .sheet`, "background");
    assert.equal(bg, "var(--surf-1)", `#${id} .sheet paints the opaque surface`);
  }
});
