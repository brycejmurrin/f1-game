/* last-out-format-row.test.mjs — LAST OUT m2 (#9563, #6884 LO2, D-048): the Race Settings FORMAT row and
 * tile, and the results order the mode scores (js/race/last-out.js rank through its GameModes `order` slot,
 * asked by js/ui/results-sheet.js buildResults).
 * The row runs in the game VM (the real game.js and sheet on an inert DOM); the order is pure.
 * Run: node --test tests/unit/last-out-format-row.test.mjs */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const src = readFileSync(new URL("../../js/race/last-out.js", import.meta.url), "utf8");
function load() {
  const hooks = [];
  const ctx = vm.createContext({
    GameModes: { defineResults: (h) => hooks.push(h) }, RealRace: { watching: () => false }, RaceControl: { isNeutral: (l) => l >= 2 },
  });
  vm.runInContext(src + "\n;globalThis.LastOut = LastOut;", ctx, { filename: absSrc("js/race/last-out.js") });
  return { L: ctx.LastOut, hook: hooks[0] };
}
const codes = (list) => Array.from(list, (c) => c.code);

// A one-off race of 10 with an armed run: car 0 leads, car 9 is last.
function armed() {
  const { L, hook } = load();
  const cars = Array.from({ length: 10 }, (_, i) => ({ code: "C" + i, prog: 1000 - i * 50, lap: 3, retired: false, finished: false }));
  const G = {
    lastOut: true, flow: "gp", session: "race", timeTrial: false, duel: false, practice: false,
    netPlay: { active: () => false }, cars, cautionLevel: () => 0,
    retireCar: (c, why) => { c.retired = true; c.dnf = why; },
  };
  L.start(G, cars, cars[0]);
  return { L, hook, G, cars, run: L.run };
}

test("the results hook's order: the survivor first, then the cars in reverse elimination order", () => {
  const { hook, G, cars, run } = armed();
  assert.equal(typeof hook.order, "function", "the LAST OUT hook defines the order slot buildResults asks for");
  for (let i = 0; i < 9; i++) run.tick(40);
  assert.ok(run.done, "one car left");
  const out = run.eliminated();
  assert.equal(out.length, 9);
  // endRace's classification: the survivor, then the retired cars furthest first, NC flags on the early ones.
  const list = [cars[0], ...cars.slice(1).sort((a, b) => b.prog - a.prog)];
  for (const c of list.slice(5)) c.classified = false;
  const same = hook.order(G, list);
  assert.equal(same, list, "reordered in place: the ceremony and announcer read the same array");
  assert.equal(list[0], cars[0], "the survivor first");
  assert.deepEqual(codes(list.slice(1)), codes(out).reverse(), "the last one out is second, the first one out last");
  list.forEach((c, i) => assert.equal(c.finPos, i + 1, c.code + " finPos re-stamped"));
  assert.ok(list.every((c) => c.classified !== false), "an eliminated car is classified where it went out");
});

test("the survivor stays first when endRace retires it at the finish (a reliability DNF falling due)", () => {
  const { hook, G, cars, run } = armed();
  for (let i = 0; i < 9; i++) run.tick(40);
  assert.ok(run.done);
  cars[0].retired = true; cars[0].dnf = "mechanical";   // game.js parks a due dnfAt before it classifies
  const list = cars.slice().reverse();
  hook.order(G, list);
  assert.equal(list[0], cars[0], "the last car left won it");
  assert.deepEqual(codes(list.slice(1)), codes(run.eliminated()).reverse());
});

test("a DNF ranks after every eliminated car", () => {
  const { hook, G, cars, run } = armed();
  run.tick(40); run.tick(40);
  cars[2].retired = true; cars[2].dnf = "engine";
  run.tick(40);
  const out = run.eliminated();
  const list = cars.slice();   // any arrival order
  hook.order(G, list);
  const live = cars.filter((c) => !c.retired);
  assert.deepEqual(codes(list.slice(0, live.length)), codes(live), "cars still in the race lead, in the order given");
  assert.deepEqual(codes(list.slice(live.length, live.length + 3)), codes(out).reverse());
  assert.equal(list[list.length - 1], cars[2], "the DNF last");
});

test("a short race the flag decides: finishers lead in their classification order, eliminations follow", () => {
  const { hook, G, cars, run } = armed();
  run.tick(40); run.tick(40);
  const out = run.eliminated();
  // The flag falls with eight cars still in it: three finished, five running.
  const fin = [cars[1], cars[0], cars[3]];
  for (const c of fin) c.finished = true;
  assert.equal(run.tick(1), false, "the flag decides it, not the clock");
  const running = cars.filter((c) => !c.retired && !c.finished);
  const list = [...fin, ...running, ...out];
  hook.order(G, list);
  assert.deepEqual(codes(list.slice(0, 8)), codes([...fin, ...running]), "every car the flag saw keeps its classified place");
  assert.deepEqual(codes(list.slice(8)), codes(out).reverse());
});

test("no run, no reorder: a stale hook leaves the classification alone", () => {
  const { L, hook } = load();
  assert.equal(L.run, null);
  const list = [{ code: "A" }, { code: "B", retired: true }];
  hook.order({}, list);
  assert.deepEqual(codes(list), ["A", "B"]);
});

// ── The FORMAT row on the mini DOM: the real SettingRow builds and wires it (the game VM's inert DOM cannot) ──
function sheet() {
  const dom = makeDom();
  const ctx = vm.createContext({ document: dom.document, Screens: screensStub((id) => dom.document.getElementById(id)), Log: { info() {}, warn() {} }, queueMicrotask });
  ctx.window = ctx;
  seedDom(ctx);
  for (const file of ["js/ui/setting-row.js", "js/race/weather-arc.js"]) vm.runInContext(readFileSync(new URL("../../" + file, import.meta.url), "utf8"), ctx, { filename: absSrc(file) });
  vm.runInContext(readFileSync(new URL("../../js/race/race-settings.js", import.meta.url), "utf8").replace(/^const RaceSettings\b/m, "var RaceSettings"), ctx, { filename: absSrc("js/race/race-settings.js") });
  const body = dom.byId("rs-body");
  for (const id of ["rs-presets", "rs-duel"]) {
    const el = dom.document.createElement("div");
    el.id = id;
    Object.defineProperty(el, "nextSibling", { get: () => body.children[body.children.indexOf(el) + 1] || null });
    body.appendChild(el);
  }
  const store = { get: (k, d) => d, set: () => true };
  const G = {
    flow: "gp", session: "race", trackIdx: 0, season: null, daily: null, netLobby: { roomChanged() {} },
    raceLaps: 3, raceWeather: "dry", raceTimeOfDay: "default", raceChangeable: false, wxArcPlan: null,
    difficulty: "hard", raceGrid: "tier", champGrid: "champ", raceReliability: "off", raceTyreWear: "off",
    duel: true, duelLegend: "", lastOut: false, soundOn: false, teamIdx: 0, pits: null,
    cautionInfo: () => ({ enabled: false }),
    $: (id) => (["rs-aipace", "rs-damage", "rs-wind", "rs-format", "rs-lastout"].includes(id) && !dom.has(id) ? null : dom.byId(id)),
    store, GAME_LAPS: 3, TT_LAPS: 4,
    scheduleFlybyTrack() {}, setCautionEnabled() {}, startRace() {}, buildSelect() {}, els: { selGo: dom.byId("sel-go") }, openGarage() {},
  };
  const rs = ctx.RaceSettings.create(G, {
    GameAudio: {}, Tracks: { LIST: [{ id: "spa", gpLaps: 44 }] }, SettingRow: ctx.SettingRow,
    DrivingLine: { mode: () => "off" }, SeasonCal: { formatLaps: (n) => n, quali: () => false },
    qualiResults: () => null, openQuali() {}, enableTilt() {}, getSteerMode: () => "buttons", buildStandings() {},
    raceIntro: (go) => go(), gridFromQuali: () => false,
  });
  rs.wireButtons();
  rs.openRaceSettings("select");
  return { G, dom, RS: ctx.RaceSettings };
}

test("the FORMAT row forces a 10-car field and STANDARD restores the previous field size", () => {
  const { G, dom, RS } = sheet();
  const row = dom.byId("rs-format");
  assert.equal(dom.byId("rs-body").children[dom.byId("rs-body").children.indexOf(dom.byId("rs-duel")) + 1], row, "right after DUEL");
  assert.equal(row.querySelector(".tune-label").textContent, "FORMAT");
  assert.deepEqual(dom.byId("rs-format-sel").children.map((o) => o.value), ["standard", "lastout"]);
  assert.equal(row.hidden, false, "offered in a one-off race");
  const { L } = load();
  assert.equal(RS.LAST_OUT_FIELD, L.FIELD, "the sheet's spelled field is LastOut.FIELD");
  assert.equal(RS.LAST_OUT_S, L.ELIM_S, "the sheet's spelled clock is LastOut.ELIM_S");
  // The field the race starts with, through the path startRace takes (LastOut.start).
  const player = { code: "YOU" }, roster = [player, ...Array.from({ length: 21 }, (_, i) => ({ code: "R" + i }))];
  const Gr = (on) => ({ lastOut: on, flow: "gp", session: "race", timeTrial: false, duel: G.duel, practice: false, netPlay: { active: () => false }, cars: [], cautionLevel: () => 0 });
  assert.equal(L.start(Gr(G.lastOut), roster, player).length, 22, "STANDARD: the whole grid");
  dom.byId("rs-format-next").click();
  assert.equal(G.lastOut, true, "the row writes LAST OUT");
  assert.equal(G.duel, false, "LAST OUT turns DUEL off: one format at a time");
  assert.equal(dom.byId("rs-lastout").getAttribute("aria-pressed"), "true", "its tile lights with the row");
  const ten = L.start(Gr(G.lastOut), roster, player);
  assert.equal(ten.length, 10, "D-048: a fixed 10-car field");
  assert.equal(ten[0], player, "the player races");
  assert.equal(roster.length, 22, "the roster itself is never trimmed");
  const sel = dom.byId("rs-format-sel");
  sel.value = "standard"; dom.dispatch(sel, { type: "change" });
  assert.equal(G.lastOut, false, "STANDARD turns it off");
  assert.equal(L.start(Gr(G.lastOut), roster, player).length, 22, "and the previous field size is back");
  dom.byId("rs-lastout").onclick();
  assert.equal(G.lastOut, true, "the tile turns it on too");
  assert.equal(sel.value, "lastout", "the row follows the tile");
});

// ── The real startRace field in the game VM (the tile's onclick is a plain handler there) ──
let g = null;
after(() => { if (g) g.close(); });

test("VM: startRace races 10 cars with LAST OUT on and the full grid once it is off", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  g = await createGame({ storage: { trackId: "monza" } });
  const { G } = g, doc = g.sandbox.document;
  G.timeTrial = false; G.seasonMode = false; G.lastOut = false; G.duel = false;
  await g.race("monza");
  const full = G.cars.length;
  assert.ok(full > 10, `the standard grid is larger than ten (${full})`);
  G.openRaceSettings("select");
  const tile = doc.getElementById("rs-lastout");
  tile.onclick();
  assert.equal(G.lastOut, true);
  await g.race("monza");
  assert.equal(G.cars.length, 10, "D-048: a fixed 10-car field");
  assert.notEqual(G.cars.indexOf(G.player), -1, "the player races");
  G.openRaceSettings("select");
  tile.onclick();
  assert.equal(G.lastOut, false);
  await g.race("monza");
  assert.equal(G.cars.length, full, "off: the full grid again");
});

test("VM: the row and tile hide where LAST OUT never applies", () => {
  const { G } = g, doc = g.sandbox.document;
  const hidden = () => [doc.getElementById("rs-format").hidden, doc.getElementById("rs-lastout").hidden];
  G.timeTrial = true; G.openRaceSettings("select");
  assert.deepEqual(hidden(), [true, true], "time trial");
  G.timeTrial = false;
  g.made.RaceSettings.setNetRoom(true);
  try { G.openRaceSettings("select"); assert.deepEqual(hidden(), [true, true], "VS FRIEND room"); }
  finally { g.made.RaceSettings.setNetRoom(false); }
});
