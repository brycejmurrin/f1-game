/* last-out-format-row.test.mjs — LAST OUT m2 (#9563, #6884 LO2, D-048): the Race Settings FORMAT row and
 * tile, and the results order the mode scores (js/race/last-out.js rank through its GameModes `order` slot,
 * asked by js/ui/results-sheet.js buildResults).
 * The row runs in the game VM (the real game.js and sheet on an inert DOM); the order is pure.
 * m3: the HUD countdown box and last-place tint (js/ui/hud-readouts.js, css/hud.css), at the end of this file.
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
import { loadDom } from "../helpers/dom-vm.mjs";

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
  const ctx = vm.createContext({ document: dom.document, Screens: screensStub((id) => dom.document.getElementById(id)), Log: { info() {}, warn() {} }, queueMicrotask, I18n: { t: (_k, _v, d) => d } });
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
  return { G, dom, RS: ctx.RaceSettings, SettingRow: ctx.SettingRow };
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

test("choosing a Duel rival clears LAST OUT on the row, tile and FIELD summary immediately", () => {
  const { G, dom, SettingRow } = sheet();
  const row = dom.byId("rs-format"), sel = dom.byId("rs-format-sel"), tile = dom.byId("rs-lastout");
  const field = dom.byId("rs-fold-field"), summary = dom.byId("rs-fold-field-sum");
  // Supply the static FIELD rows and selectedOptions missing from the mini DOM.
  row.remove();
  field.append(SettingRow.build("rs-diff", "DIFFICULTY").row, SettingRow.build("rs-quali", "GRID").row, row);
  for (const s of field.querySelectorAll("select")) {
    Object.defineProperty(s, "selectedOptions", { get: () => s.children.filter(o => o.value === s.value) });
  }
  tile.onclick();
  assert.equal(summary.textContent, "FIELD · FORMAT: LAST OUT · GRID: PACE ORDER");
  dom.byId("rs-duel-open").onclick();
  dom.byId("duel-list").children[0].onclick();
  assert.equal(G.lastOut, true, "choosing OFF leaves LAST OUT alone");
  dom.byId("rs-duel-open").onclick();
  dom.byId("duel-list").children[1].onclick();
  assert.equal(dom.byId("rs-duel-value").textContent, "FASTEST RIVAL");
  assert.deepEqual([G.duel, G.lastOut], [true, false]);
  assert.deepEqual([sel.value, tile.classList.contains("active"), tile.getAttribute("aria-pressed"), summary.textContent],
    ["standard", false, "false", "FIELD · GRID: PACE ORDER · DIFFICULTY: HARD"]);
});

test("#16200: FIELD fold summary strips data-dep-reason text inside .tune-label", () => {
  const { G, dom, SettingRow } = sheet();
  const field = dom.byId("rs-fold-field"), summary = dom.byId("rs-fold-field-sum");
  const quali = SettingRow.build("rs-quali", "GRID").row;
  field.append(SettingRow.build("rs-diff", "DIFFICULTY").row, quali);
  for (const s of field.querySelectorAll("select")) {
    Object.defineProperty(s, "selectedOptions", { get: () => s.children.filter(o => o.value === s.value) });
  }
  const dep = dom.document.createElement("span");
  dep.setAttribute("data-dep-reason", "label");
  dep.textContent = "Career races always use qualifying";
  quali.querySelector(".tune-label").appendChild(dep);
  dom.byId("rs-lastout").onclick();
  dom.byId("rs-lastout").onclick();
  assert.equal(summary.textContent, "FIELD · GRID: PACE ORDER · DIFFICULTY: HARD");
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

/* m3 (#6884 LO3): the HUD countdown and the last-place tint. The real GameHud on the mini-dom with the real
 * LastOut run, armed through LastOut.start as startRace arms it (js/ui/hud-readouts.js lastOutChip). Done-when:
 * the readout shows only in LAST OUT and the tint only while the player is last. */
const hudSrc = (p) => readFileSync(absSrc(p), "utf8").replace(/^const\b/gm, "var");
const ctx2d = () => new Proxy({}, { get: () => () => {}, set: () => true });

function bootHud({ lastOut = true } = {}) {
  const dom = makeDom();
  const rawCreate = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = rawCreate(tag);
    if (String(tag).toLowerCase() === "canvas") el.getContext = ctx2d;
    return el;
  };
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, WeakMap, WeakSet, RegExp, Date, parseFloat, parseInt, isFinite, Infinity,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, innerWidth: 852, innerHeight: 393, devicePixelRatio: 3,
    M4: { clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)) },
    PhysicsConsts: { IDLE_RPM: 5000, MAX_RPM: 15000 },
    Ghost: { hasGhost: () => false, timeAt: () => null, at: () => null },
    Teams: { ink: (t) => t && t.color },
    GhostShare: { hasGuest: () => false, timeAt: () => null, at: () => null },
    TrackMaps: { drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], drawStartFinish() {}, drawCarMarker() {} },
    GameModes: { defineResults() {} },
    RealRace: { watching: () => false },
    setTimeout: () => 1, clearTimeout: () => {}, performance: { now: () => 1000 },
  };
  sb.window = sb;
  for (const f of ["js/ui/live-region.js", "js/ui/hud-minimap.js", "js/ui/hud-radio-lane.js", "js/race/race-control.js",
    "js/ui/hud-readouts.js", "js/ui/hud-fit.js", "js/ui/hud.js", "js/race/last-out.js"]) {
    loadDom(sb);
    vm.runInNewContext(hudSrc(f), sb, { filename: absSrc(f) });
  }
  const $ = (id) => dom.byId(id);
  const minimap = $("minimap");
  minimap.getContext = ctx2d;
  const els = {
    pos: $("hud-pos"), lap: $("hud-lap"), time: $("hud-time"), best: $("hud-best"),
    speed: $("hud-speed-n"), energy: $("hud-energy-fill"), ot: $("hud-ot"), aero: $("hud-aero"),
    gapA: $("hud-gap-ahead"), gapB: $("hud-gap-behind"), hudSectors: $("hud-sectors"),
    flag: $("hud-flag"), minimap, gear: $("hud-gear"), rpmFill: $("hud-rpm-fill"), tach: $("hud-tach"),
    announceLive: $("announce-live"),
  };
  const car = (code, prog) => ({
    team: { id: "t-" + code, color: [1, 0, 0] }, code, rank: 1, lap: 1, lapTime: 12, best: Infinity,
    speed: 50, energy: 0.5, gear: 3, rpm: 5000, boostOn: false,
    otT: 0, otArmed: false, otE: 0, otEarned: false, aeroX: 0, xArmed: false, s: prog, prog, retired: false,
  });
  const player = car("YOU", 500);
  const rivals = ["AAA", "BBB", "CCC"].map((c, i) => car(c, 400 - i * 100));   // CCC is last at 200
  const cars = [player, ...rivals];
  let caution = 0;
  const G = {
    els, player, cars, ranked: cars, timeTrial: false, state: "race",
    lapsTarget: 5, track: { map: [[0, 0], [1, 1]], total: 1000, def: {} },
    sectorLast: [null, null, null], sectorBests: [Infinity, Infinity, Infinity], fieldSectorBests: [Infinity, Infinity, Infinity],
    aeroZones: [{}], ttRecord: Infinity,
    fmtTime: (t) => "m" + t.toFixed(3), dashKph: (v) => v * 3.6, vTop: () => 90, otEnabled: () => true, cssCol: () => "#f00",
    // LAST OUT's gate (LastOut.on) and its run's port.
    lastOut, flow: "gp", session: "race", duel: false, practice: false, netPlay: { active: () => false },
    cautionLevel: () => caution, retireCar: (c) => { c.retired = true; },
  };
  const hud = sb.GameHud.create(G);
  sb.LastOut.start(G, cars, player);
  return { sb, dom, G, hud, player, rivals, tick: () => hud.updateHud(true) };
}

const chip = (dom) => {
  if (!dom.has("hud-lastout")) return null;
  const box = dom.byId("hud-lastout"), sib = box.parentNode.children, delta = dom.byId("hud-delta");
  return { hidden: !!box.hidden, last: "last" in box.dataset, n: dom.byId("hud-lastout-n").textContent,
    label: box.getAttribute("aria-label"), before: box.parentNode === delta.parentNode && sib.indexOf(box) === sib.indexOf(delta) - 1 };
};

test("a standard race never builds the LAST OUT box", () => {
  const h = bootHud({ lastOut: false });
  h.tick(); h.tick();
  assert.equal(h.sb.LastOut.run, null, "LastOut.start arms no run with the format off");
  assert.equal(chip(h.dom), null, "no #hud-lastout in a standard race");
});

test("LAST OUT shows the countdown after DELTA; it counts down and hides once the race is decided", () => {
  const h = bootHud();
  h.tick();
  assert.deepEqual(chip(h.dom), { hidden: false, last: false, n: "40", label: "Next elimination in 40 seconds", before: true });
  h.sb.LastOut.tick(12.5);
  h.tick();
  assert.equal(chip(h.dom).n, "28", "whole seconds, rounded up");
  // Turning the format off mid-session (a stale run, the next race not yet started) hides it.
  h.G.lastOut = false; h.tick();
  assert.equal(chip(h.dom).hidden, true, "outside LAST OUT the box hides");
  h.G.lastOut = true; h.tick();
  assert.equal(chip(h.dom).hidden, false);
  // Three eliminations leave one car: the run is done and the box goes.
  for (let i = 0; i < 3; i++) h.sb.LastOut.tick(40);
  assert.equal(h.sb.LastOut.run.done, true);
  h.tick();
  assert.equal(chip(h.dom).hidden, true, "a decided race hides the countdown");
});

test("the tint marks the player only while the player is last", () => {
  const h = bootHud();
  h.tick();
  assert.equal(chip(h.dom).last, false, "P1 is not tinted");
  h.player.prog = 100; h.player.s = 100;   // drop to the back of the running field
  h.tick();
  assert.deepEqual(chip(h.dom), { hidden: false, last: true, n: "40", label: "Next elimination in 40 seconds, you are last", before: true });
  h.player.prog = 350; h.player.s = 350;   // back past CCC
  h.tick();
  assert.equal(chip(h.dom).last, false, "out of last place the tint clears");
  // A rival eliminated leaves the next-last car (BBB at 300) the target, not the player.
  h.sb.LastOut.tick(40);
  assert.equal(h.rivals[2].retired, true, "CCC went out");
  h.tick();
  assert.equal(chip(h.dom).last, false);
  h.player.prog = 250; h.player.s = 250; h.tick();
  assert.equal(chip(h.dom).last, true, "now behind BBB: tinted");
});

test("the box hides off the racing phase and when the next race runs standard", () => {
  const h = bootHud();
  h.tick();
  assert.equal(chip(h.dom).hidden, false);
  assert.equal(h.dom.byId("hud-lastout").getAttribute("role"), "timer");
  h.G.state = "results"; h.tick();
  assert.equal(chip(h.dom).hidden, true, "no frozen clock over the results");
  h.G.state = "race"; h.player.finished = true; h.tick();
  assert.equal(chip(h.dom).hidden, true, "a player past the flag has no countdown");
  h.player.finished = false; h.tick();
  assert.equal(chip(h.dom).hidden, false);
  h.G.lastOut = false; h.sb.LastOut.start(h.G, h.G.cars, h.player); h.tick();
  assert.equal(h.sb.LastOut.run, null);
  assert.deepEqual([chip(h.dom).hidden, chip(h.dom).last], [true, false], "a standard restart clears box and tint");
});

// ── #14475 R3: the YOUR RACE card and the finish badge, on the real sheet ──
/** One settled sheet: the player (grid P6) second, retired for `why` and classified. */
function sheetOf(why) {
  const dom = makeDom(), onRace = [];
  const sb = vm.createContext({ console, document: dom.document, Log: { info() {}, warn() {}, debug() {}, error() {} },
    GameStore: { store: { get: (k, d) => d, set() {}, subscribe: () => () => {} } }, Career: { objectiveLabel: () => "" },
    Tracks: { LIST: [], SEASON: [] }, Teams: { ink: (t) => t && t.color, POINTS: [25, 18, 15], LIST: [] },
    Badges: { setNotifier() {}, onRace: (r) => { onRace.push(r); return []; }, labelOf: (id) => id } });
  sb.window = sb;
  seedDom(sb);
  for (const f of ["js/career/season-cal.js", "js/race/race-control.js", "js/ui/results-story.js", "js/race/stewards-report.js",
    "js/ui/results-coach.js", "js/race/session-entry.js", "js/ui/results-sheet.js"])
    vm.runInContext(readFileSync(absSrc(f), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  const cars = ["AAA", "YOU", "CCC"].map((code, i) => ({ driverId: code, code, name: code, team: { id: "r", name: "R", color: [1, 0, 0] },
    best: Infinity, gridPos: [1, 6, 3][i], isPlayer: i === 1, retired: i > 0, dnf: i > 0 ? why : null, classified: true }));
  const $ = (id) => dom.byId(id), table = $("results-table");
  sb.GameResultsSheet.create({ $, cars, player: cars[1], state: "results", seasonMode: false, track: { def: { id: "monza", name: "MONZA" } },
    els: { results: $("results"), resultsTable: table, resultsTitle: $("results-title"), resNext: $("res-next"), resMenu: $("res-menu") },
    cssCol: () => "#f00", announce() {} }).buildResults(cars);
  const card = table.children.find((e) => e.classList.contains("res-personal"));
  return { card: card.children.map((x) => x.textContent), badge: onRace[0] };
}
test("an eliminated P2 reads as P2 on the YOUR RACE card and earns the P2 badge; a mechanical P2 stays DNF", () => {
  const out = sheetOf("eliminated");
  assert.equal(out.card[0], "YOUR RACE · P2 · ELIMINATED");
  assert.equal(out.card[1], "YOU · FROM P6 (▲4)", "the place it earned counts from the grid");
  assert.deepEqual([out.badge.pos, out.badge.retired], [2, false], "Badges.forRace sees a P2, not a retirement");
  const dnf = sheetOf("mechanical");
  assert.equal(dnf.card[0], "YOUR RACE · DNF");
  assert.equal(dnf.badge.retired, true);
});
