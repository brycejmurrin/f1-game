/* results-sheet-hunt-1214.test.mjs — #11843 R2 and R3 on the real results sheet (mini-dom VM).
 * R2: the time-trial sheet encodes the ghost share only on the first COPY tap, and a
 *     rejecting encode reads UNAVAILABLE with no unhandled rejection.
 * R3: a guest's YOUR RACE ★ follows the host's classification, not the local `retired` flag.
 * Run: node --test tests/unit/results-sheet-hunt-1214.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const src = (p) => read(p).replace(/^const\b/gm, "var");
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const team = { id: "red", name: "RED", short: "RED", color: [1, 0, 0] };

function boot({ cars = [], netPlay, globals = {} } = {}) {
  const dom = makeDom();
  const tracks = [{ id: "bahrain", name: "BAHRAIN", gp: "bahrain GP", classic: false }];
  const m = new Map();
  const sb = {
    Math, JSON, Object, Array, String, Number, Set, Map, Promise, isNaN, isFinite, parseInt, parseFloat, console,
    document: dom.document,
    GameStore: { store: { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v), subscribe: () => () => {} } },
    Tracks: { LIST: tracks, SEASON: tracks },
    Teams: { ink: (t) => t && t.color, POINTS, LIST: [team] },
    GhostShare: { hasGuest: () => false }, GhostChallengeCard: { strip: () => null },
    Ghost: { snapshot: () => null, hasGhost: () => false, bestTime: () => Infinity, clear() {}, context: () => ({}), medal: () => null },
    Career: { objectiveLabel: () => "", OBJ_BONUS: 0 },
    GameAudio: { finish() {} },
    ...globals,
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx); seedDom(ctx); seedSaveMigrate(ctx);
  for (const f of ["js/career/season-cal.js", "js/race/race-control.js", "js/ui/results-story.js", "js/race/stewards-report.js", "js/ui/results-coach.js"]) {
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  }
  ensureGameModes(ctx);
  vm.runInContext(src("js/ui/results-sheet.js"), ctx, { filename: absSrc("js/ui/results-sheet.js") });
  const els = { results: dom.byId("results"), resultsTable: dom.byId("results-table"), resultsTitle: dom.byId("results-title"), resNext: dom.byId("res-next"), resMenu: dom.byId("res-menu") };
  const G = {
    $: (id) => dom.byId(id), els, season: null, cars, state: "menu", seasonMode: false, track: { def: tracks[0] },
    cssCol: (c) => "rgb(" + c.join(",") + ")", announce() {}, soundOn: false, careerSettlement: null, netPlay,
    player: { best: 90 }, teamById: () => team, ttSessionTs: 0,
    records: { acceptedBest: () => 90, acceptedNewRecord: () => false, board: () => [], key: () => "k" },
  };
  const api = vm.runInContext("GameResultsSheet", ctx).create(G);
  return { dom, G, api, els, ctx };
}

const find = (el, id) => {
  if (el.id === id) return el;
  for (const c of el.children || []) { const hit = find(c, id); if (hit) return hit; }
  return null;
};
const settle = () => new Promise((r) => setImmediate(r));

function ttRig(encodeImpl) {
  let calls = 0;
  const writes = [];
  const h = boot({ globals: {
    Ghost: { snapshot: () => ({ time: 90, samples: [] }), hasGhost: () => true, bestTime: () => 90, clear() {}, context: () => ({}), medal: () => null },
    GhostChallengeCard: { strip: () => null },
    GhostShare: {
      hasGuest: () => false,
      encode: (...a) => { calls++; return encodeImpl(...a); },
      fileExport: () => ({ ok: false }),
    },
    ApexClipboard: { write: (v) => { writes.push(v); return Promise.resolve(true); }, copySelection() {} },
  } });
  return { h, calls: () => calls, writes };
}

test("the TT sheet encodes the ghost share on the first COPY tap, once (#11843 R2)", async () => {
  const r = ttRig(() => Promise.resolve({ ok: true, url: "https://x/#g", code: "CODE" }));
  r.h.api.buildTTResults();
  r.h.els.resultsTable.children.length = 0;   // mini-dom: a rebuild starts from an emptied table
  r.h.api.buildTTResults();
  await settle();
  assert.equal(r.calls(), 0, "no encode while the sheet builds, however many times");
  const link = find(r.h.els.resultsTable, "res-ghost-copy-link");
  const code = find(r.h.els.resultsTable, "res-ghost-copy-code");
  assert.ok(link && code, "the copy buttons are drawn");
  await link.onclick();
  assert.equal(r.calls(), 1, "the first tap encodes");
  assert.equal(link.textContent, "COPIED");
  await code.onclick();
  assert.equal(r.calls(), 1, "a second tap reuses the encoded share");
  assert.deepEqual(r.writes, ["https://x/#g", "CODE"]);
});

test("a rejecting encode reads UNAVAILABLE with no unhandled rejection (#11843 R2)", async () => {
  const unhandled = [];
  const onRej = (e) => unhandled.push(e);
  process.on("unhandledRejection", onRej);
  try {
    for (const impl of [() => Promise.reject(new Error("deflate")), () => { throw new Error("sync"); }]) {
      const r = ttRig(impl);
      r.h.api.buildTTResults();
      const link = find(r.h.els.resultsTable, "res-ghost-copy-link");
      await link.onclick();
      await settle();
      assert.equal(link.textContent, "UNAVAILABLE");
      assert.equal(r.calls(), 1);
    }
  } finally { process.off("unhandledRejection", onRej); }
  assert.deepEqual(unhandled, [], "no unhandled rejection");
});

test("a guest's YOUR RACE ★ follows the host's classification, not the local retired flag (#11843 R3)", () => {
  const mk = (id, best, extra = {}) => ({ driverId: id, code: id.toUpperCase().repeat(3), name: id, team, best,
    finished: true, lap: 5, finishT: 400, penalty: 0, gridPos: 1, ...extra });
  // Locally, "a" (the fastest lap) parked; the host timed it to the flag. The player set the second-best lap.
  const cars = [mk("a", 79, { retired: true, dnf: "engine", finished: false }), mk("p", 80, { isPlayer: true })];
  const verdict = [{ d: "a", t: 400, p: 0, lap: 5, r: 0 }, { d: "p", t: 401, p: 0, lap: 5, r: 0 }];
  const netPlay = { active: () => true, ownsClassification: () => false, peerResult: () => verdict };
  const card = (np) => {
    const h = boot({ cars, netPlay: np });
    h.G.player = cars[1];
    h.api.buildResults(cars.slice());
    const el = h.els.resultsTable.children.find((e) => e.classList.contains("res-personal"));
    return el.children[1].textContent;
  };
  const best = (text) => text.split(" · ").find((p) => p.startsWith("BEST"));
  assert.equal(best(card(netPlay)), "BEST 1:20.000", "host classified 'a' as a finisher: its 1:19 is the fastest lap, no ★ for the player");
  // And the reverse: locally running, host-retired — the retired car's lap does not count.
  cars[0].retired = false; cars[0].finished = true;
  verdict[0] = { d: "a", t: 0, p: 0, lap: 3, r: "gearbox" };
  assert.equal(best(card(netPlay)), "BEST 1:20.000 ★", "host retired 'a': the player's lap is the fastest classified one");
});

test("DSQ and DNF rows read ResultsStory's out label, unchanged (#13248)", () => {
  const mk = (id, extra = {}) => ({ driverId: id, code: id.toUpperCase().repeat(3), name: id, team, best: 80,
    finished: true, lap: 5, finishT: 400, penalty: 0, gridPos: 1, ...extra });
  const cars = [mk("w"), mk("r", { retired: true, dnf: "engine", finished: false, lap: 2, finishT: 0 }),
    mk("p", { isPlayer: true, dsq: "one dry compound" })];
  const h = boot({ cars });
  h.G.player = cars[2];
  h.api.buildResults(cars.slice());
  const pts = [];
  const walk = (el) => { if (el.classList && el.classList.contains("res-pts")) pts.push(el.textContent); for (const c of el.children || []) walk(c); };
  walk(h.els.resultsTable);
  const outs = (cells) => cells.filter((t) => !/pts$/.test(t)).sort();
  assert.deepEqual(outs(pts), ["DNF", "DSQ"], "the retired car reads DNF, the disqualified one DSQ: " + JSON.stringify(pts));
  const card = h.els.resultsTable.children.find((e) => e.classList.contains("res-personal"));
  assert.equal(card.children[0].textContent, "YOUR RACE · DSQ");
  assert.equal(vm.runInContext("ResultsStory.outLabel('engine')", h.ctx), "DNF", "the one rule lives in ResultsStory");
  // A guest reads the host's reason (dnfOf's e.r): a host DSQ reads DSQ in the points cell too.
  const verdict = [{ d: "w", t: 400, p: 0, lap: 5, r: 0 }, { d: "r", t: 0, p: 0, lap: 2, r: "DSQ — one dry compound" }, { d: "p", t: 401, p: 0, lap: 5, r: 0 }];
  cars[2].dsq = null; cars[1].retired = false; cars[1].finished = true;
  const g = boot({ cars, netPlay: { active: () => true, ownsClassification: () => false, peerResult: () => verdict } });
  g.G.player = cars[2];
  g.api.buildResults(cars.slice());
  const gpts = []; const gwalk = (el) => { if (el.classList && el.classList.contains("res-pts")) gpts.push(el.textContent); for (const c of el.children || []) gwalk(c); };
  gwalk(g.els.resultsTable);
  assert.deepEqual(outs(gpts), ["DSQ"], "the host's DSQ reason reads DSQ: " + JSON.stringify(gpts));
});

// #14888: the sheet's CLEAR GHOST on the real Ghost store and the real SessionRecords.
function clearRig(wear = "off") {
  const disk = new Map();
  const n = 12, trace = (time) => ({ time, t: Array.from({ length: n }, (_, i) => (i * time) / (n - 1)),
    s: Array.from({ length: n }, (_, i) => i * 100), x: Array(n).fill(0) });
  const GameStore = { store: { rev: 1, get: (k, d) => (disk.has(k) ? JSON.parse(disk.get(k)) : d), set: (k, v) => disk.set(k, JSON.stringify(v)),
    write: (k, v) => { if (rig.refuse) return { durable: false }; disk.set(k, JSON.stringify(v)); return { durable: true }; }, subscribe: () => () => {} },
    ttBoard: () => [], ttBoardAdd() {} };
  const rig = { refuse: false, keys: () => Object.keys(JSON.parse(disk.get("ghost.v1") || "{}")) };
  const h = boot({ globals: { GameStore, localStorage: { getItem: () => disk.get("ghost.v1") ?? null },
    Input: { setSteerSpeedRef() {} }, PhysicsConsts: { REVISION: 1, FIXED_DT: 1 / 60 } } });
  ensureM4(h.ctx);
  for (const f of ["js/car/ghost.js", "js/race/quali-model.js", "js/race/session-phys.js", "js/race/session-records.js"]) {
    vm.runInContext(src(f), h.ctx, { filename: absSrc(f) });
  }
  Object.assign(h.G, { session: "tt", timeTrial: true, difficulty: "normal", raceTimeOfDay: "day", raceTyreWear: wear, raceWeather: "wet",
    recordControls: () => "keys", store: GameStore.store, daily: { current: () => null, isActive: () => false },
    track: { def: { id: "bahrain", name: "BAHRAIN" }, n: 1, total: 1100 },
    player: { best: 90, team, tierV: 1, code: "NOR", name: "Norris" },
    armConfirm: (btn, text, action) => { if (!btn._armed) { btn._armed = true; btn.textContent = text; return; } btn._armed = false; action(); } });
  const records = h.G.records = vm.runInContext("SessionRecords", h.ctx).create(h.G);
  const Ghost = vm.runInContext("Ghost", h.ctx);
  rig.key = (weather, tyreWear = "off") => "v2:bahrain:" + Ghost.contextKey({ ...records.config(), weather, tyreWear });
  rig.seed = (rows) => disk.set("ghost.v1", JSON.stringify(Object.fromEntries(rows.map(([k, time]) => [k, trace(time)]))));
  rig.clear = () => {
    h.els.resultsTable.children.length = 0;
    h.api.buildTTResults();
    const btn = find(h.els.resultsTable, "res-ghost-clear");
    assert.ok(btn, "CLEAR GHOST is drawn");
    btn.onclick(); btn.onclick();
    return btn;
  };
  return Object.assign(rig, { h, records, Ghost });
}

test("CLEAR GHOST clears the sheet's class with its old tyre-wear keys, and keeps every other class (#14888)", () => {
  const r = clearRig();
  const dry = r.key("dry"), wet = ["off", "light", "real"].map((w) => r.key("wet", w));
  r.seed([[dry, 80], ...wet.map((k, i) => [k, 95 - i])]);
  r.records.begin();
  assert.equal(r.Ghost.bestTime(), 93, "the oldest wear key holds the fastest wet ghost");
  r.clear();
  assert.deepEqual(r.keys(), [dry], "the dry ghost stays; no older wet ghost takes the cleared one's place");
  assert.equal(r.Ghost.hasGhost(), false);
  r.records.begin();
  assert.equal(r.Ghost.hasGhost(), false, "nor on the next lap");
});

test("CLEAR GHOST clears the ghost on the sheet when a setting changed after the lap began (#14888)", () => {
  const r = clearRig();
  const dry = r.key("dry"), wet = r.key("wet");
  r.seed([[dry, 80], [wet, 95]]);
  r.records.begin();
  r.h.G.raceWeather = "dry";
  r.clear();
  assert.deepEqual(r.keys(), [dry]);
});

test("a refused CLEAR GHOST write keeps the ghost and says so (#14888)", () => {
  const r = clearRig(), wet = r.key("wet");
  r.seed([[wet, 95]]);
  r.records.begin();
  r.refuse = true;
  assert.equal(r.clear().textContent, "GHOST KEPT — RETRY CLEAR");
  assert.deepEqual(r.keys(), [wet]);
  assert.equal(r.Ghost.bestTime(), 95);
});

// THIS WEEKEND (#13594): the event's own rows, from the real js/race/real-weekend.js.
function weekendSheet(kind, { best = 90, cars = [], globals = {} } = {}) {
  const wk = vm.createContext({ Log: { info() {}, warn() {} }, GameModes: { enter() {}, restore() {} }, Tracks: { LIST: [{ id: "bahrain" }] } });
  vm.runInContext(src("js/race/real-weekend.js"), wk, { filename: absSrc("js/race/real-weekend.js") });
  const onRace = [];
  const h = boot({ cars, globals: { RealWeekend: wk.RealWeekend, Quali: { MEDALS: [["bronze", 1.07]], MEDAL_RANK: { bronze: 1 } }, Badges: { setNotifier() {}, labelOf: String, onRace: (r) => { onRace.push(r); return []; } }, ...globals } });
  Object.assign(h.G, { fmtTime: (t) => t.toFixed(3), referencePole: () => 91.5, simSeed() {}, resetRaceDraft() {},
    records: { ...h.G.records, acceptedBest: () => best, acceptedPriorBest: () => Infinity } });
  if (kind) wk.RealWeekend.createEvent(h.G).launch({ kind, trackId: "bahrain", laps: 1, seed: 1, title: "EVENT" }, () => {});
  return { h, onRace, rows: () => h.els.resultsTable.children.filter((n) => n.className === "res-row" || n.className === "res-row you").map((n) => n.children.map((c) => c.textContent).join(" | ")) };
}

test("THIS WEEKEND: the time-trial sheet says how the pole attempt went and claims no personal best", () => {
  const rows = (kind, best) => { const w = weekendSheet(kind, { best }); w.h.api.buildTTResults(); return w.rows(); };
  const beaten = rows("pole", 90), missed = rows("pole", 92), none = rows("pole", Infinity), plain = rows(null, 90);
  assert.deepEqual(beaten.slice(1, 4), ["GAME REFERENCE POLE | 91.500", "EVENT | BEATEN BY 1.500 s", "WEEKEND EVENT | NOT SAVED AS A RECORD"]);
  assert.equal(missed[2], "EVENT | MISSED BY 0.500 s");
  assert.deepEqual(none.slice(1, 3), ["GAME REFERENCE POLE | 91.500", "WEEKEND EVENT | NOT SAVED AS A RECORD"], "no valid lap: no verdict");
  const firstLap = "PERSONAL BEST | FIRST COMPARABLE LAP";
  assert.deepEqual([beaten.includes(firstLap), plain.includes(firstLap)], [false, true]);
  const medal = (list) => list.filter((r) => r.startsWith("REPLAY MEDAL")).length;
  assert.deepEqual([beaten, missed, none, rows("hotlap", 90), plain].map(medal), [0, 0, 0, 0, 1], "an event earns no medal, so it offers none");
  assert.equal(plain.some((r) => r.startsWith("WEEKEND EVENT") || r.startsWith("GAME REFERENCE")), false);
});

test("THIS WEEKEND: an event's sheet does not offer to send the player's older saved lap", () => {
  const Ghost = { snapshot: () => ({ time: 88, samples: [] }), hasGhost: () => true, bestTime: () => 88, clear() {}, context: () => ({}), medal: () => null };
  const offered = (kind) => {
    const w = weekendSheet(kind, { globals: { Ghost } });
    w.h.api.buildTTResults();
    return ["res-ghost-copy-link", "res-ghost-copy-code", "res-ghost-download", "res-ghost-lap"].filter((id) => find(w.h.els.resultsTable, id));
  };
  assert.deepEqual([offered("pole"), offered("hotlap")], [[], []]);
  assert.equal(offered(null).length, 4, "an ordinary time trial still offers them");
});

test("THIS WEEKEND: an event's sheet does not offer to clear the player's saved ghost", () => {
  const Ghost = { snapshot: () => null, hasGhost: () => true, bestTime: () => 88, clear() {}, context: () => ({}), medal: () => null };
  const label = (kind, guest) => {
    const w = weekendSheet(kind, { globals: { Ghost, GhostShare: { hasGuest: () => guest, guest: () => ({ time: 88, context: "k" }), contextNotice: () => "", bestTime: () => 88, clearGuest() {} } } });
    w.h.api.buildTTResults();
    const b = find(w.h.els.resultsTable, "res-ghost-clear");
    return b ? b.textContent : null;
  };
  assert.deepEqual([label("pole", false), label("hotlap", false)], [null, null]);
  assert.equal(label(null, false), "✕ CLEAR GHOST", "an ordinary time trial still offers it");
  assert.equal(label("pole", true), "✕ CLEAR RIVAL GHOST", "a rival's ghost can still be put away");
});

test("THIS WEEKEND: the sprint sheet names the player's place, and awards no badge", () => {
  const mk = (id, extra = {}) => ({ driverId: id, code: id.toUpperCase(), name: id, team, best: 80, finished: true, lap: 3, finishT: 300, penalty: 0, gridPos: 1, ...extra });
  const run = (kind, extra) => {
    const cars = [mk("aaa"), mk("ppp", { isPlayer: true, ...extra }), mk("ccc")], w = weekendSheet(kind, { cars });
    w.h.G.player = cars[1]; w.h.api.buildResults(cars.slice());
    return { rows: w.rows(), badges: w.onRace.length };
  };
  assert.deepEqual([run("sprint").rows[0], run("sprint").badges], ["EVENT | P2 OF 3", 0]);
  assert.equal(run("sprint", { retired: true, finished: false, dnf: "engine" }).rows[0], "EVENT | NOT CLASSIFIED");
  assert.equal(run(null).badges, 1, "an ordinary race still counts");
});

test("a practice run or drill to the flag leaves CONTINUE's saved session alone; a race and a time trial record theirs (#15719)", () => {
  const car = { driverId: "a", code: "AAA", name: "Alpha", team, isPlayer: true, finished: true, best: 90, finishTime: 100 };
  const h = boot({ cars: [car] });
  vm.runInContext(src("js/ui/share-code.js"), h.ctx, { filename: absSrc("js/ui/share-code.js") });
  const ShareCode = vm.runInContext("ShareCode", h.ctx);
  h.G.store = vm.runInContext("GameStore.store", h.ctx);
  h.G.player = car;
  const last = () => { const s = ShareCode.lastSession(h.G.store); return s && [s.trackId, s.session, s.at]; };
  const saved = { trackId: "monza", session: "race", at: 1 };
  const arm = (practice) => { ShareCode.recordSession(h.G.store, saved); h.G.practice = practice; };
  // lastSession() drops a circuit the game does not have.
  vm.runInContext('Tracks.LIST.push({ id: "monza", name: "MONZA", gp: "monza GP", classic: false })', h.ctx);

  arm(true); h.api.buildResults([car]);
  assert.deepEqual(last(), ["monza", "race", 1], "practice changes nothing");
  arm(false); h.api.buildResults([car]);
  assert.deepEqual(last().slice(0, 2), ["bahrain", "race"], "a race is recorded");
  arm(true); h.api.buildTTResults();   // G.practice is true for every time trial (session-kind.js)
  assert.deepEqual(last().slice(0, 2), ["bahrain", "tt"], "a time trial is recorded");
  assert.equal(ShareCode.lastSession(h.G.store).time, 90, "with the run's best lap (#16327)");
  h.G.daily = { isActive: () => false, current: () => ({ kind: "daily" }) }; h.api.buildTTResults();
  assert.equal(ShareCode.lastSession(h.G.store).time, null, "an event's lap has the event's rules: no one-tap start");
});

test("the results pane pins 4, 2 or 1 rows by its height, and holds the count inside the quarter-row band (#15719)", () => {
  const ROW = 44, frames = [];
  const cars = ["a", "b", "c", "d", "e"].map((id, i) => ({
    driverId: id, code: id.toUpperCase(), name: id, team, isPlayer: i === 4, finished: true, best: 90 + i, finishTime: 100 + i,
  }));
  const h = boot({ cars, globals: { requestAnimationFrame: (fn) => frames.push(fn) } });
  h.G.player = cars[4];
  const table = h.els.resultsTable;
  // mini-dom has no child combinator, and the sheet asks for "ranking list > row".
  const all = table.querySelectorAll;
  table.querySelectorAll = (sel) => {
    const [parent, child] = sel.split(" > ");
    return child ? all(child).filter((el) => el.parentNode.matches(parent)) : all(sel);
  };
  // Real build, then layout at `rows` pane rows, then the frames the sheet queued to fit its pins.
  const pinsAt = (rows, prev) => {
    table.children.length = 0;
    if (prev) table.dataset.pins = prev; else delete table.dataset.pins;
    h.api.buildResults(cars.slice());
    const listed = table.querySelectorAll('.res-row[role="listitem"]');
    assert.equal(listed.length, cars.length);
    for (const r of listed) r._rect = { left: 0, top: 0, right: 300, bottom: ROW, width: 300, height: ROW };
    table._client = rows * ROW;
    while (frames.length) frames.shift()();
    return table.dataset.pins;
  };
  // A first fit has no count to hold: the thresholds alone decide.
  assert.deepEqual([7, 6.25, 6.2, 4.25, 4.2, 3.3].map((r) => pinsAt(r)), ["4", "4", "2", "2", "1", "1"]);
  // Inside the band the count in place holds, in both directions; outside it moves.
  assert.deepEqual([[6.1, "4"], [6.4, "2"], [4.1, "2"], [4.4, "1"]].map((a) => pinsAt(...a)), ["4", "2", "2", "1"], "held");
  assert.deepEqual([[5.9, "4"], [6.6, "2"], [3.9, "2"], [4.6, "1"]].map((a) => pinsAt(...a)), ["2", "4", "1", "2"], "moved");
});

test("#16098 D3: every stint bar wears the colour of its compound letter, never the team's sidewall", () => {
  const h = boot();
  ensureM4(h.ctx);
  for (const f of ["js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/physics/tyre-model.js"]) vm.runInContext(src(f), h.ctx, { filename: absSrc(f) });
  const { Parts, TyreModel } = h.ctx, options = Parts.CATALOG.find((c) => c.id === "tyres").options;
  const classes = Object.values(TyreModel.AI_CLASS), colourOf = (code) => h.G.cssCol(classes.find((t) => t.code === code).colour);
  const bar = (rec) => {
    const c = { driverId: "p", code: "PPP", name: "P", team, isPlayer: true, finished: true, lap: 6, finishT: 400, penalty: 0, gridPos: 1, best: 80 };
    h.G.player = c; h.G.cars = [c]; h.els.resultsTable.children.length = 0;
    h.G.tyres = { on: () => true, stints: () => [{ code: rec.code, id: rec.id, colour: rec.colour, lap0: 0, lap1: 5, laps: 5 }] };
    h.api.buildResults([c]);
    return h.els.resultsTable.querySelectorAll(".res-stint")[0].style.background;
  };
  const teams = Object.entries(Parts.FACTORY_PRESETS);
  assert.equal(teams.length, 11);
  let painted = 0;
  for (const [id, preset] of teams) {
    const rec = TyreModel.optionRecord(options.find((o) => o.id === preset.tyres));
    if (h.G.cssCol(rec.colour) !== colourOf(rec.code)) painted++;
    assert.equal(bar(rec), colourOf(rec.code), id + ": " + rec.code);
  }
  assert.ok(painted > 0, "the 3D tyre still carries the team's band");
  // A rival's set, and a real race's stint, are class records already: unchanged.
  for (const cls of Object.keys(TyreModel.AI_CLASS)) assert.equal(bar(TyreModel.classRecord(cls)), h.G.cssCol(TyreModel.classRecord(cls).colour), cls);
  assert.equal(bar({ code: "HS", colour: [1, 0, 1] }), "rgb(1,0,1)", "a letter with no class keeps its own colour");
});

test("YOUR RACE names the closer neighbour and the margin, on the classified times (#16378)", () => {
  const mk = (name, finishT, extra = {}) => ({ driverId: name, code: name.slice(0, 3).toUpperCase(), name: "Alex " + name, team, best: 80,
    finished: true, lap: 5, finishT, penalty: 0, gridPos: 1, ...extra });
  const me = (finishT, extra = {}) => mk("Me", finishT, { isPlayer: true, ...extra });
  const margin = (cars, netPlay) => {
    const h = boot({ cars, netPlay });
    h.G.player = cars.find((c) => c.isPlayer);
    h.api.buildResults(cars.slice());
    return find(h.els.resultsTable, "res-margin")?.textContent ?? null;
  };
  assert.equal(margin([mk("Gasly", 399), me(400), mk("Albon", 400.08)]), "BEAT ALBON BY 0.08 s", "the car behind was closer");
  assert.equal(margin([mk("Albon", 399.7), me(400), mk("Gasly", 401)]), "0.3 s BEHIND ALBON", "the car ahead was closer");
  // On the road Albon led by 2 s; his 5 s penalty puts the player ahead by 3.
  assert.equal(margin([me(400), mk("Albon", 398, { penalty: 5 }), mk("Gasly", 420)]), "BEAT ALBON BY 3.0 s", "a penalty that swaps the two");
  assert.equal(margin([mk("Albon", 399.9, { lap: 6 }), me(400), mk("Gasly", 402)]), "BEAT GASLY BY 2.0 s", "a neighbour a lap ahead is not a margin");
  assert.equal(margin([me(400), mk("Albon", 400.2, { lap: 4 })]), null, "a lapped neighbour");
  assert.equal(margin([me(400), mk("Albon", 0, { retired: true, finished: false, dnf: "engine" })]), null, "a retired neighbour");
  assert.equal(margin([mk("Albon", 399), me(0, { retired: true, finished: false, dnf: "engine" })]), null, "the player retired");
  assert.equal(margin([me(400), mk("Albon", 0, { finished: false })]), null, "a neighbour still running has no time");
  const friend = { active: () => true, ownsClassification: () => true, peerResult: () => null };
  assert.equal(margin([me(400), mk("Albon", 400.08)], friend), null, "a friend race");
});

test("JUMP IN: a place counts for a badge only when half the real distance or more was driven (#16438)", () => {
  const mk = (id, extra = {}) => ({ driverId: id, code: id.toUpperCase(), name: id, team, best: 80, finished: true, lap: 10, finishT: 300, penalty: 0, gridPos: 3, ...extra });
  const badge = (startLap, realLaps) => {
    const cars = [mk("ppp", { isPlayer: true }), mk("bbb"), mk("ccc")], got = [];
    const h = boot({ cars, globals: { Badges: { setNotifier() {}, labelOf: String, onRace: (r) => { got.push(r); return []; } },
      RealRace: { isWatch: () => false, status: () => (startLap ? { active: true, watch: true, startLap, laps: 10, realLaps } : { active: false }) } } });
    h.G.player = cars[0]; h.api.buildResults(cars.slice());
    assert.equal(got.length, 1);
    assert.deepEqual([got[0].finished, got[0].fastest], [true, true], "a badge for the driving itself is still judged");
    return got[0].pos;
  };
  assert.deepEqual([badge(1, 50), badge(26, 50), badge(27, 50), badge(50, 50)], [1, 1, Infinity, Infinity], "even distance: laps 26-50 are half of 50");
  assert.deepEqual([badge(26, 51), badge(27, 51)], [1, Infinity], "odd distance");
  assert.equal(badge(0), 1, "an ordinary race");
});
