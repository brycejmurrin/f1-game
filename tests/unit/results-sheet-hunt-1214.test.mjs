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
    Teams: { POINTS, LIST: [team] },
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
