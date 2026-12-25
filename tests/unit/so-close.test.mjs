/* so-close.test.mjs — SO CLOSE (#15054): which saved Time Trial laps are listed, in what order and with what gap,
   when the list stays away, the lazy load behind it, and that one tap starts the right circuit. */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import gameVm from "../../tools/lib/game-vm.cjs";

const { loadJs } = gameVm;
const plain = (v) => JSON.parse(JSON.stringify(v));
const TRACKS = [
  { id: "monza", name: "Monza" }, { id: "spa", name: "Spa", revision: 3 }, { id: "suzuka", name: "Suzuka" },
  { id: "monaco", name: "Monaco" }, { id: "mine", name: "My Track", custom: true },
];

/** One saved lap: [store key, entry]. `ctx` and `meta` override the comparable class and the stored reference. */
function lap(circuit, time, { ctx = {}, meta = {}, pole = 80, medal = null } = {}) {
  const c = { circuit, controls: "full", difficulty: 0.5, layout: [circuit === "spa" ? 3 : 1, 900, 5000], physics: "p1",
    tune: [1, 2], weather: "dry", ...ctx };
  return ["v2:" + circuit + ":" + JSON.stringify(c),
    { time, t: [], s: [], x: [], meta: { pole, medal, pace: 1, difficulty: c.difficulty, weather: c.weather, ...meta } }];
}

/** `loads` holds the lazy file back until the test releases it. */
function world({ laps = [], medals = null, timeTrial = true } = {}) {
  const dom = makeDom(), calls = [], observers = [], loads = [], warned = [];
  const values = { "ghost.v1": Object.fromEntries(laps), "ttMedals.v1": medals };
  const els = {};
  for (const id of ["select", "selTitle", "selTrackSection", "selGo"]) els[id] = dom.byId(id);
  els.select.hidden = true;
  els.selTrackSection.appendChild(dom.byId("sel-track-preview"));
  els.selGo.click = () => calls.push("go");
  const G = {
    els, $: () => null, PACE: 1, difficulty: 0.5, timeTrial, raceWeather: "dry", trackIdx: 0,
    store: { get: (k, d) => (values[k] == null ? d : values[k]) },
    daily: { on: null, current() { return this.on; } },
    resetRaceDraft: () => calls.push("fresh draft"),
    buildSelect: (o) => { els.selGo.disabled = false; calls.push("build " + o.stagedTrackId + " at " + G.trackIdx); },
  };
  const box = {
    console, document: dom.document, Tracks: { LIST: TRACKS }, PhysicsConsts: { REVISION: "p1" },
    UiExperience: { practice: false, isPracticePick() { return this.practice; } },
    RaceSettings: { startStaged: () => calls.push("start") },
    Log: { info() {}, warn: (...a) => warned.push(a.join(" ")) },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
      observe(el) { this.targets.push(el); }
      disconnect() { this.targets = []; }
    },
    ScriptLoader: { create: () => ({ load: (files) => new Promise((resolve) => {
      loads.push({ files, release: (ok) => {
        if (ok) for (const f of files) loadJs(box, f, { constToVar: true });
        resolve(ok);
      } });
    }) }) },
  };
  box.window = box;
  vm.createContext(box);
  for (const f of ["js/core/mat4.js", "js/race/quali-model.js", "js/ui/title-menu.js"]) loadJs(box, f, { constToVar: true });
  const changed = (el) => observers.filter((o) => o.targets.includes(el)).forEach((o) => o.cb());
  return {
    G, els, calls, loads, warned, box, dom,
    load() { loadJs(box, "js/ui/so-close.js", { constToVar: true }); return box.SoClose; },
    show(hidden = false) { els.select.hidden = hidden; changed(els.select); },
    rebuilt() { changed(els.selTitle); },
    list: () => els.selTrackSection.children.find((e) => e.id === "so-close"),
    chips: () => els.selTrackSection.children.find((e) => e.id === "so-close").children.filter((e) => e.tagName === "BUTTON"),
  };
}
const rowsOf = (opts) => { const w = world(opts); return plain(w.load().rows(w.G)).map((r) => [r.id, r.medal, +r.gap.toFixed(3)]); };

test("rows: the next medal above the saved lap, nearest first, at most three", () => {
  assert.deepEqual(rowsOf({ laps: [
    lap("monza", 80.21, { medal: "silver" }),                 // gold is 80.00
    lap("spa", 82.5, { medal: "bronze" }),                    // silver is 82.40
    lap("suzuka", 86.0),                                      // bronze is 85.60
    lap("monaco", 79.7, { medal: "gold" }),                   // platinum is 79.20
  ] }), [["spa", "silver", 0.1], ["monza", "gold", 0.21], ["suzuka", "bronze", 0.4]]);
});

test("label: circuit, medal and gap, rounded up so a miss never reads 0.00", () => {
  const { label } = world().load();
  assert.equal(label({ name: "Monza", medal: "gold", gap: 0.21 }), "Monza, gold, 0.21 s away");
  assert.equal(label({ name: "Monza", medal: "gold", gap: 0.0004 }), "Monza, gold, 0.01 s away");
});

test("rows: only the best comparable lap of a circuit counts", () => {
  assert.deepEqual(rowsOf({ laps: [lap("monza", 81), lap("monza", 80.3, { ctx: { car: "other" } })] }), [["monza", "gold", 0.3]]);
});

test("rows: a lap from another pace, difficulty, class, weather, physics or layout is skipped", () => {
  const other = {
    pace: { meta: { pace: 1.2 } }, difficulty: { ctx: { difficulty: 0.9 } }, class: { ctx: { vehicle: "GT3" } },
    weather: { ctx: { weather: "rain" } }, forecast: { ctx: { weatherPlan: "dry>rain" } },
    tune: { ctx: { tune: [1.2, 2] } }, physics: { ctx: { physics: "p0" } }, layout: { ctx: { layout: [2, 900, 5000] } },
  };
  for (const [what, o] of Object.entries(other)) assert.deepEqual(rowsOf({ laps: [lap("monza", 80.21, o)] }), [], what);
  assert.equal(rowsOf({ laps: [lap("monza", 80.21)] }).length, 1, "the control lap is listed");
});

test("rows: a platinum lap, a stored platinum, and a newer build's medal all leave nothing to chase", () => {
  assert.deepEqual(rowsOf({ laps: [lap("monza", 79, { medal: "platinum" })] }), []);
  const [key, entry] = lap("monza", 80.21, { medal: "silver" });
  const [otherTeam] = lap("monza", 80, { ctx: { car: "other" } });
  assert.deepEqual(rowsOf({ laps: [[key, entry]], medals: { monza: { [otherTeam.slice("v2:monza:".length)]: "platinum" } } }), [],
    "platinum won in another team's car, whose ghost is gone");
  const [slower] = lap("monza", 80, { ctx: { tune: [0.8, 2] } });
  assert.equal(rowsOf({ laps: [[key, entry]], medals: { monza: { [slower.slice("v2:monza:".length)]: "platinum" } } }).length, 1,
    "a platinum at another pace is another medal");
  const stored = (medal) => ({ laps: [[key, entry]], medals: { monza: { [key.slice("v2:monza:".length)]: medal } } });
  assert.deepEqual(rowsOf(stored("platinum")), []);
  assert.deepEqual(rowsOf(stored("diamond")), []);
  assert.deepEqual(rowsOf(stored("gold")), [["monza", "platinum", 1.01]], "a gold kept from a cleared ghost is not offered again");
  assert.deepEqual(rowsOf(stored(7)), [["monza", "gold", 0.21]], "a malformed medal is ignored");
});

test("rows: a lap far off bronze is not so close", () => {
  assert.deepEqual(rowsOf({ laps: [lap("monza", 105)] }), []);
});

test("rows: malformed saves, unknown circuits and a player's own circuit never throw or list", () => {
  assert.deepEqual(rowsOf({ laps: [
    ["monza", { time: 80.21, meta: { pole: 80 } }], ["v2:monza:{broken", { time: 80.21, meta: {} }], ["v2:monza:{}", null],
    lap("gone", 80.21), lap("mine", 80.21), lap("spa", NaN), lap("suzuka", 80.21, { pole: 0 }),
  ], medals: "nonsense" }), []);
  for (const bad of [[], "x", 3]) {
    const w = world(); w.G.store.get = () => bad;
    assert.deepEqual(plain(w.load().rows(w.G)), []);
  }
});

function menu(opts) {
  const w = world(opts);
  // TitleMenu.create wires every title door; only the picker watcher is under test, so the doors it finds are stand-ins.
  const doors = new Map();
  w.G.$ = (id) => { if (!doors.has(id)) doors.set(id, w.dom.byId("door-" + id)); return doors.get(id); };
  try { w.box.TitleMenu.create(w.G, () => {}, () => {}, () => {}); } catch (e) { w.failed = e; }
  return w;
}

test("the picker loads the list once, and until it arrives the picker has no list and no error", async () => {
  const w = menu({ laps: [lap("spa", 82.5, { medal: "bronze" })] });
  assert.equal(w.loads.length, 0, "nothing loads on the title screen: " + (w.failed || ""));
  w.show();
  w.show();
  assert.deepEqual(plain(w.loads.map((l) => l.files)), [["js/ui/so-close.js"]]);
  assert.equal(w.list(), undefined, "not loaded yet");
  w.loads[0].release(true);
  await new Promise(setImmediate);
  assert.equal(w.list().hidden, false);
  assert.deepEqual(w.chips().map((b) => b.textContent), ["Spa, silver, 0.10 s away"]);
  w.show(true); w.show();
  assert.equal(w.loads.length, 1);
});

test("a failed load leaves the picker alone and the next visit tries again; a race picker never loads it", async () => {
  const w = menu({ laps: [lap("spa", 82.5)] });
  w.G.timeTrial = false;
  w.show();
  assert.equal(w.loads.length, 0);
  w.G.timeTrial = true;
  w.show();
  w.loads[0].release(false);
  await new Promise(setImmediate);
  assert.equal(w.list(), undefined);
  assert.equal(w.warned.length, 1);
  w.show();
  assert.equal(w.loads.length, 2);
});

test("one tap starts that circuit's time trial, on a fresh draft", async () => {
  const w = menu({ laps: [lap("monza", 80.21, { medal: "silver" }), lap("spa", 82.5, { medal: "bronze" })] });
  w.show();
  w.loads[0].release(true);
  await new Promise(setImmediate);
  const spa = w.chips()[0];
  w.els.selGo.disabled = true;   // a circuit search that matches nothing; the rebuild clears it
  assert.equal(spa.getAttribute("aria-label"), "Spa, silver, 0.10 s away. Start this time trial");
  spa.onclick();
  assert.equal(w.G.trackIdx, 1);
  assert.deepEqual(w.calls, ["fresh draft", "build spa at 1", "go", "start"]);
});

test("a link that staged other weather leaves the setup sheet up instead of starting", () => {
  const w = world({ laps: [lap("monza", 80.21)] });
  w.els.select.hidden = false;
  w.load().create(w.G, (i) => { w.G.trackIdx = i; });
  w.G.raceWeather = "rain";
  w.chips()[0].onclick();
  assert.deepEqual(w.calls, ["fresh draft", "build monza at 0", "go"]);
});

test("the list is away with no row, on a Daily, on a practice pick and in a race picker", () => {
  const none = world();
  none.els.select.hidden = false;
  none.load().create(none.G, () => {});
  assert.equal(none.list().hidden, true);

  const w = world({ laps: [lap("monza", 80.21)] });
  w.els.select.hidden = false;
  w.load().create(w.G, () => {});
  assert.equal(w.list().hidden, false);
  w.G.daily.on = { trackId: "spa" }; w.rebuilt();
  assert.equal(w.list().hidden, true, "a Daily is staged");
  w.G.daily.on = null; w.rebuilt();
  assert.equal(w.list().hidden, false);
  w.box.UiExperience.practice = true; w.rebuilt();
  assert.equal(w.list().hidden, true, "practice pick");
  w.box.UiExperience.practice = false; w.G.timeTrial = false; w.rebuilt();
  assert.equal(w.list().hidden, true, "race picker");
});
