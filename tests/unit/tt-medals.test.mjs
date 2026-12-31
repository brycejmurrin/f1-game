/* tt-medals.test.mjs — #9564 (#6884 A2): the best Time Trial medal per circuit × record class, kept in
 * apex26.ttMedals.v1 apart from the ghost. Real SessionRecords (store + finish), real Quali ranks, real
 * ProgressBackup over the real GameStore (SAVE FILE), and the Circuit Details panel's medal line.
 * Run: node --test tests/unit/tt-medals.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { read } from "../helpers/root.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const plain = (v) => JSON.parse(JSON.stringify(v));   // values cross the VM realm

function memStore(init = {}) {
  const data = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return { rev: 1, data,
    get: (k, d) => (data.has(k) ? JSON.parse(data.get(k)) : d),
    set: (k, v) => { data.set(k, JSON.stringify(v)); return true; } };
}

/** Real SessionRecords + Quali over a stub Ghost (only a FASTER lap replaces it, like js/car/ghost.js). */
function records(store = memStore()) {
  let ghost = null;
  const Ghost = {
    contextKey: (c) => JSON.stringify(c), setTrack() {}, envelope: () => null, startLap() {}, record() {},
    bestTime: () => (ghost ? ghost.time : Infinity), medal: () => (ghost ? ghost.meta.medal : null),
    finishLap: (t, meta) => { if (ghost && t >= ghost.time) return false; ghost = { time: t, meta }; return true; },
  };
  const G = { player: { team: { id: "mclaren" }, tierV: 1, code: "NOR", name: "Norris" },
    track: { def: { id: "monza" }, n: 1, total: 1 }, session: "tt", raceWeather: "dry", difficulty: "normal",
    raceTimeOfDay: "day", store, PACE: 0.84, ttRecord: Infinity, fmtTime: (t) => t.toFixed(3),
    recordControls: () => "keys", announce() {}, daily: { current: () => null, isActive: () => false, record() {} } };
  const ctx = vm.createContext({ G, Ghost, Teams: { LIST: [{ id: "mclaren" }] }, Input: { setSteerSpeedRef() {} },
    PhysicsConsts: { REVISION: 1 }, GameStore: { ttBoard: () => [], ttBoardAdd() {} } });
  seedLog(ctx);
  loadJs(ctx, "js/race/quali-model.js");
  vm.runInContext("globalThis.Quali = Quali;", ctx);
  vm.runInContext(read("js/race/session-phys.js") + ";globalThis.SessionPhys = SessionPhys;", ctx, { filename: absSrc("js/race/session-phys.js") });
  ensureM4(ctx); loadJs(ctx, "js/race/session-records.js");
  const S = vm.runInContext("SessionRecords", ctx);
  const rec = S.create(G);
  rec.begin();
  return { S, G, rec, store, clearGhost: () => { ghost = null; },
    seedGhost: (time, medal) => { ghost = { time, meta: { medal } }; },
    ghostMedal: () => (ghost ? ghost.meta.medal : null) };
}

test("bronze → gold → silver for one circuit × class leaves gold; another class is independent", () => {
  const { S, store } = records();
  assert.equal(S.MEDALS_KEY, "ttMedals.v1");
  assert.equal(S.recordMedal(store, "monza", "A", "bronze"), true);
  assert.equal(S.recordMedal(store, "monza", "A", "gold"), true);
  assert.equal(S.recordMedal(store, "monza", "A", "silver"), false, "never downgraded");
  assert.equal(S.bestMedal(store, "monza", ["A"]), "gold");
  assert.equal(S.recordMedal(store, "monza", "B", "bronze"), true);
  assert.equal(S.bestMedal(store, "monza", ["B"]), "bronze", "class B keeps its own medal");
  assert.equal(S.bestMedal(store, "monza"), "gold", "over every class: the best");
  assert.equal(S.bestMedal(store, "spa"), null);
  assert.deepEqual(plain(store.get("ttMedals.v1")), { monza: { A: "gold", B: "bronze" } });
  assert.equal(S.recordMedal(store, "monza", "A", "osmium"), false, "an unknown tier writes nothing");
  assert.equal(S.recordMedal(store, "monza", "A", "toString"), false);
});

test("a malformed stored value reads as empty, does not throw, and the next medal replaces it", () => {
  for (const bad of ["garbage", 7, [], null, { monza: "gold" }, { monza: ["gold"] }, { monza: { A: "toString", B: 3 } }]) {
    const { S, store } = records(memStore({ "ttMedals.v1": bad }));
    assert.equal(S.bestMedal(store, "monza"), null, JSON.stringify(bad));
    assert.equal(S.bestMedal(store, "monza", ["A", "constructor", "__proto__"]), null);
    // Class B: a non-string is malformed and replaced. An unknown STRING tier (A above) is a newer build's, kept (#14984).
    assert.equal(S.recordMedal(store, "monza", "B", "silver"), true);
    assert.equal(S.bestMedal(store, "monza", ["B"]), "silver");
  }
  const throwing = { get() { throw new Error("blocked disk"); }, set() {} };
  const { S } = records();
  assert.equal(S.bestMedal(throwing, "monza"), null);
  const full = { get: () => null, set() { throw new Error("quota"); } };
  assert.equal(S.recordMedal(full, "monza", "A", "gold"), false, "a failed write is swallowed, never thrown into the lap");
});

test("finish() stores the lap's medal under the record class, and clearing the ghost keeps it", () => {
  const h = records();
  const pole = 80;
  assert.equal(h.rec.finish(85, [], pole), true);              // within 7 %: bronze
  assert.equal(h.rec.classMedal(), "bronze");
  assert.equal(h.rec.finish(79.9, [], pole), true);            // beats pole: gold
  assert.equal(h.rec.classMedal(), "gold");
  const row = plain(h.store.get("ttMedals.v1")).monza;
  assert.deepEqual(Object.values(row), ["gold"]);
  assert.equal(Object.keys(row)[0], h.rec.key(), "keyed by the class SessionRecords stamps on the ghost");
  h.clearGhost();                                              // results sheet: ✕ CLEAR GHOST, confirmed
  assert.equal(h.rec.classMedal(), "gold", "the stored medal outlives the ghost");
  assert.equal(h.rec.finish(82, [], pole), true);              // a silver lap on an empty ghost
  assert.equal(h.rec.classMedal(), "gold", "and a later, lower medal never downgrades it");
});

test("a held ghost medal migrates into the store on the class's next accepted lap", () => {
  const h = records();
  h.rec.finish(79.5, [], 80);                                  // gold ghost, stored
  h.store.data.delete("ttMedals.v1");                          // a device from before #9564
  h.rec.finish(90, [], 80);                                    // slower, no medal: the ghost (gold) is kept
  assert.equal(h.rec.classMedal(), "gold");
});

/** One device for the SAVE FILE: the real GameStore over its own localStorage, plus ProgressBackup. */
function device(disk = {}) {
  const map = new Map(Object.entries(disk).map(([k, v]) => ["apex26." + k, JSON.stringify(v)]));
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    localStorage: {
      get length() { return map.size; },
      key(i) { return Array.from(map.keys())[i]; },
      getItem(k) { const v = map.get(k); return v === undefined ? null : v; },
      setItem(k, v) { map.set(k, String(v)); },
      removeItem(k) { map.delete(k); },
    },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedSaveMigrate(ctx);
  vm.runInContext(read("js/core/save-schema-registry.js"), ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(read("js/core/store.js"), ctx, { filename: absSrc("js/core/store.js") });
  vm.runInContext(read("js/race/mastery-store.js"), ctx, { filename: absSrc("js/race/mastery-store.js") });
  ensureM4(ctx);
  vm.runInContext(read("js/ui/progress-backup.js").replace(/^const\b/m, "var"), ctx, { filename: absSrc("js/ui/progress-backup.js") });
  const P = ctx.ProgressBackup;
  const disk1 = (k) => { const v = map.get("apex26." + k); return v === undefined ? undefined : JSON.parse(v); };
  return { collect: () => plain(P.collect()), apply: (bag) => plain(P.apply(bag)), disk: disk1,
    resolve: (k) => plain(vm.runInContext("SaveSchemaRegistry", ctx).resolve(k)) };
}
const CLS = JSON.stringify({ circuit: "monza", physics: 1 });

test("ttMedals.v1 is a registered progress row and round-trips through the SAVE FILE progress section", () => {
  const a = device({ "ttMedals.v1": { monza: { [CLS]: "gold" }, spa: { B: "bronze" } } });
  assert.equal(a.resolve("apex26.ttMedals.v1").owner, "js/race/session-records.js");
  assert.equal(a.resolve("apex26.ttMedals.v1").section, "progress");
  const file = JSON.parse(JSON.stringify({ progress: a.collect() }));
  assert.deepEqual(file.progress.ttMedals, { monza: { [CLS]: "gold" }, spa: { B: "bronze" } });
  const b = device();
  const r = b.apply(file.progress);
  assert.equal(r.rejected, 0);
  assert.deepEqual(b.disk("ttMedals.v1"), { monza: { [CLS]: "gold" }, spa: { B: "bronze" } });
});

test("import merges medals per circuit × class: the better medal wins, nothing is downgraded", () => {
  const b = device({ "ttMedals.v1": { monza: { [CLS]: "silver", C: "gold" } } });
  b.apply({ ttMedals: { monza: { [CLS]: "gold", C: "bronze", D: "bronze" }, spa: { B: "silver" } } });
  assert.deepEqual(b.disk("ttMedals.v1"), { monza: { [CLS]: "gold", C: "gold", D: "bronze" }, spa: { B: "silver" } });
  const again = b.apply({ ttMedals: { monza: { C: "silver" } } });
  assert.equal(again.skipped, 1, "nothing better: no write");
  const bad = b.apply({ ttMedals: { "bad id!\u0000": { A: "gold" }, monza: { A: "osmium" }, __proto__: { A: "gold" } } });
  assert.equal(bad.rejected, 1, "a section with no valid row is rejected");
  assert.deepEqual(b.disk("ttMedals.v1").monza, { [CLS]: "gold", C: "gold", D: "bronze" });
  assert.equal(device().collect().ttMedals, undefined, "an empty device exports no ttMedals");
});

test("Circuit Details shows the circuit's best TT medal, and nothing for a circuit without one", () => {
  const SRC = read("js/ui/circuit-details-panel.js");
  const nodes = new Map();
  const node = (id) => ({ id, hidden: false, textContent: "", style: {}, className: "", nextSibling: null });
  const meta = node("track-detail-meta");
  meta.parentNode = { insertBefore(el) { nodes.set(el.id, el); } };
  nodes.set(meta.id, meta);
  const document = { getElementById: (id) => nodes.get(id) || null, createElement: () => node("") };
  const store = memStore({ "ttMedals.v1": { monza: { A: "bronze", B: "gold" }, spa: { A: "nonsense" } } });
  const ctx = vm.createContext({ document, G: { store }, Object });
  vm.runInContext(SRC.match(/^const MEDAL_RANK = .*$/m)[0] + "\n" + fnSource(SRC, "function bestTtMedal(id) {")
    + "\n" + fnSource(SRC, "function paintMedal(t) {") + "\nglobalThis.paintMedal = paintMedal;", ctx,
  { filename: absSrc("js/ui/circuit-details-panel.js") });
  ctx.paintMedal({ id: "monza" });
  const el = nodes.get("track-detail-medal");
  assert.ok(el, "the medal line is built beside the meta line");
  assert.equal(el.hidden, false);
  assert.equal(el.textContent, "TIME TRIAL BEST — GOLD MEDAL");
  assert.equal(el.style.color, "var(--gold, var(--silver))");
  for (const id of ["spa", "suzuka", "__proto__", "constructor"]) {
    ctx.paintMedal({ id });
    assert.equal(el.hidden, true, id);
    assert.equal(el.textContent, "", id);
  }
});

// #10582 (#7148 p6): the fourth tier. Platinum is 1 % under the medal pole, ranks above gold everywhere the
// rank is read (Quali, SessionRecords, ProgressBackup, Circuit Details), and an older gold save keeps its gold.
test("#10582: platinum is awarded at 0.99 x the medal pole in time trial only, above gold", () => {
  const qc = vm.createContext({});
  seedLog(qc);
  loadJs(qc, "js/race/quali-model.js");
  const Q = vm.runInContext("Quali", qc);
  assert.equal(Q.MEDAL_RANK.platinum, 4);
  assert.ok(Q.MEDAL_RANK.platinum > Q.MEDAL_RANK.gold);
  assert.deepEqual(plain(Q.MEDALS[0]), ["platinum", 0.99], "the best tier is checked first");
  const pole = 80, cut = pole * 0.99, TT = { platinum: true };
  assert.equal(Q.medalFor(cut, pole, TT), "platinum", "the threshold itself earns it");
  assert.equal(Q.medalFor(cut - 0.001, pole, TT), "platinum");
  assert.equal(Q.medalFor(cut + 0.001, pole, TT), "gold", "just over the cut is gold");
  assert.equal(Q.medalFor(pole, pole, TT), "gold");
  assert.equal(Q.medalFor(pole + 0.001, pole, TT), "silver");
  // TT only: without the flag (the daily challenge, its share card) the ladder stays three tiers.
  assert.equal(Q.medalFor(cut - 1, pole), "gold");
  assert.equal(Q.medalFor(cut - 1, pole, {}), "gold");
});

test("#10582: platinum is stored above an older gold, never downgraded, and the details panel shows it", () => {
  const store = memStore({ "ttMedals.v1": { monza: { A: "gold", B: "silver" } } });   // a save from before #10582
  const h = records(store);
  assert.equal(h.S.bestMedal(store, "monza"), "gold", "an older save keeps its gold");
  assert.equal(h.S.recordMedal(store, "monza", "A", "platinum"), true);
  assert.equal(h.S.recordMedal(store, "monza", "A", "gold"), false, "gold never replaces platinum");
  assert.deepEqual(plain(store.get("ttMedals.v1")), { monza: { A: "platinum", B: "silver" } });
  // finish(): a lap under 0.99 x pole stores platinum in the class row; the ghost carries it (Ghost.medal()).
  const f = records();
  assert.equal(f.rec.finish(79.5, [], 80), true);
  assert.equal(f.rec.classMedal(), "gold");
  assert.equal(f.rec.finish(79.1, [], 80), true);
  assert.equal(f.rec.classMedal(), "platinum");
  f.clearGhost();
  assert.equal(f.rec.finish(79.6, [], 80), true);
  assert.equal(f.rec.classMedal(), "platinum", "a later gold lap on an empty ghost keeps platinum");
});

test("#10582: the SAVE FILE carries platinum and an import upgrades gold to it, never the reverse", () => {
  const a = device({ "ttMedals.v1": { monza: { [CLS]: "platinum" } } });
  assert.deepEqual(a.collect().ttMedals, { monza: { [CLS]: "platinum" } });
  const b = device({ "ttMedals.v1": { monza: { [CLS]: "gold", C: "platinum" } } });
  b.apply({ ttMedals: { monza: { [CLS]: "platinum", C: "gold" } } });
  assert.deepEqual(b.disk("ttMedals.v1"), { monza: { [CLS]: "platinum", C: "platinum" } });
});

test("#10582: Circuit Details ranks platinum over gold and colours it with a fallback token", () => {
  const SRC = read("js/ui/circuit-details-panel.js");
  const nodes = new Map();
  const node = (id) => ({ id, hidden: false, textContent: "", style: {}, className: "", nextSibling: null });
  const meta = node("track-detail-meta");
  meta.parentNode = { insertBefore(el) { nodes.set(el.id, el); } };
  nodes.set(meta.id, meta);
  const document = { getElementById: (id) => nodes.get(id) || null, createElement: () => node("") };
  const store = memStore({ "ttMedals.v1": { monza: { A: "gold", B: "platinum", C: "silver" } } });
  const ctx = vm.createContext({ document, G: { store }, Object });
  vm.runInContext(SRC.match(/^const MEDAL_RANK = .*$/m)[0] + "\n" + fnSource(SRC, "function bestTtMedal(id) {")
    + "\n" + fnSource(SRC, "function paintMedal(t) {") + "\nglobalThis.paintMedal = paintMedal;", ctx,
  { filename: absSrc("js/ui/circuit-details-panel.js") });
  ctx.paintMedal({ id: "monza" });
  const el = nodes.get("track-detail-medal");
  assert.equal(el.textContent, "TIME TRIAL BEST — PLATINUM MEDAL");
  assert.equal(el.style.color, "var(--platinum, var(--silver))");
});

test("#10582: every copy of the medal ranks agrees with Quali.MEDAL_RANK", () => {
  const want = "{ bronze: 1, silver: 2, gold: 3, platinum: 4 }";
  for (const f of ["js/race/quali-model.js", "js/ui/progress-backup.js", "js/ui/circuit-details-panel.js"]) {
    assert.ok(read(f).includes("MEDAL_RANK = " + want), f);
  }
});

// #10895: a platinum medal needs its own token (it was falling through to --silver), and a daily lap
// shows gold. Platinum stays time-trial only (#10754). A stored apex26.ttMedals.v1 platinum is not rewritten.
const PLATINUM_BRIGHT = "#b9d4ea";   // cool white-blue, distinct from --silver #c0c0c0
const PLATINUM_INK = "#1a4568";      // readable on light plates, same job as light --gold #7a5600

test("#10895: --platinum sits beside every --gold, and the sheet colours a TT platinum with that token", () => {
  const rules = cssRules(read("css/tokens.css"));
  assert.equal(decl(rules, ":root", "--platinum"), PLATINUM_BRIGHT);
  assert.notEqual(PLATINUM_BRIGHT.toLowerCase(), "#c0c0c0");
  assert.notEqual(PLATINUM_BRIGHT.toLowerCase(), decl(rules, ":root", "--gold"));
  assert.equal(decl(rules, ':root[data-ui-theme="light"]', "--platinum"), PLATINUM_INK);
  assert.equal(decl(rules, ':root[data-ui-theme="system"]', "--platinum"), PLATINUM_INK,
    "SYSTEM-light copies the readable platinum, as it does --gold");
  assert.equal(decl(rules, ":is(#hud, #announce, #game-metrics, #pm-hud-sample > *)", "--platinum"), PLATINUM_BRIGHT,
    "race chrome keeps the bright metal, as it does --gold");
  for (const rule of rules) {
    if (!rule.decls.has("--gold")) continue;
    assert.equal(rule.decls.get("--platinum") != null, true, rule.selector + " " + rule.context.join(" "));
    assert.notEqual(rule.decls.get("--platinum").toLowerCase(), "#c0c0c0", rule.selector);
  }
  const sheet = read("js/ui/results-sheet.js");
  const ctx = vm.createContext({});
  vm.runInContext(fnSource(sheet, "function medalShown(medal, dailyActive) {") + "\n"
    + fnSource(sheet, "function medalColour(medal) {")
    + "\nglobalThis.medalShown = medalShown; globalThis.medalColour = medalColour;", ctx,
  { filename: absSrc("js/ui/results-sheet.js") });
  assert.equal(ctx.medalColour(ctx.medalShown("platinum", false)), "var(--platinum, var(--silver))");
  assert.equal(ctx.medalShown("platinum", true), "gold", "a daily reader shows a stored platinum as gold");
  assert.equal(ctx.medalColour(ctx.medalShown("platinum", true)), "var(--gold, var(--silver))");
});

test("#10895: a daily lap at 0.98 x pole shows gold everywhere, and a stored platinum is not rewritten", () => {
  const pole = 80, lap = pole * 0.98;
  const h = records();
  h.G.daily.isActive = () => true;
  const key = h.rec.key();
  h.store.set("ttMedals.v1", { monza: { [key]: "platinum" } });
  const frozen = h.store.data.get("ttMedals.v1");
  assert.equal(h.rec.classMedal(), "gold", "BEST EVER (classMedal) shows gold for a stored daily platinum");
  assert.equal(h.store.data.get("ttMedals.v1"), frozen, "reading did not rewrite apex26.ttMedals.v1");
  h.seedGhost(pole, "platinum");
  assert.equal(h.rec.finish(lap, [], pole), true);
  assert.equal(h.ghostMedal(), "gold", "the ghost of a daily lap at 0.98 x pole is gold");
  assert.equal(h.rec.classMedal(), "gold");
  assert.equal(h.store.data.get("ttMedals.v1"), frozen, "the daily write did not replace the stored platinum");
  assert.equal(plain(h.store.get("ttMedals.v1")).monza[key], "platinum");
  const qc = vm.createContext({});
  seedLog(qc);
  loadJs(qc, "js/race/quali-model.js");
  const shareMedal = vm.runInContext("Quali", qc).medalFor(lap, pole);
  assert.equal(shareMedal, "gold", "medalFor without the platinum option, as the daily share path calls it");
  const cardCtx = vm.createContext({ Object, Array, String, Number, JSON, Math, isFinite });
  vm.runInContext(read("js/ui/share-code.js"), cardCtx, { filename: absSrc("js/ui/share-code.js") });
  vm.runInContext(read("js/share/share-card-data.js"), cardCtx, { filename: absSrc("js/share/share-card-data.js") });
  const model = vm.runInContext("ShareCardData", cardCtx).fromDaily(
    { day: "2026-12-11", trackId: "monza", trackName: "Monza", weather: "dry" },
    { best: lap }, shareMedal, 1);
  assert.equal(model.hero.medal, "GOLD");
  const tt = records();
  assert.equal(tt.rec.finish(lap, [], pole), true);
  assert.equal(tt.ghostMedal(), "platinum", "a time-trial lap at 0.98 x pole still records platinum");
  assert.equal(tt.rec.classMedal(), "platinum");
});

test("#14984: a medal tier this build does not know is kept when a lower known one is earned", () => {
  const store = memStore({ "ttMedals.v1": { monza: { A: "diamond", B: "", C: "gold" } } });
  const { S } = records(store);
  assert.equal(S.recordMedal(store, "monza", "A", "bronze"), false, "the newer build's tier is not overwritten");
  assert.equal(S.recordMedal(store, "monza", "A", "platinum"), false);
  assert.equal(store.get("ttMedals.v1").monza.A, "diamond");
  assert.equal(S.recordMedal(store, "monza", "B", "bronze"), true, "an empty tier is still replaced");
  assert.equal(S.recordMedal(store, "monza", "C", "platinum"), true, "a known tier still upgrades");
});

test("#14984: with the board lost, a lap slower than the surviving ghost is not a NEW RECORD", () => {
  const h = records(), said = [];
  h.G.announce = (m) => said.push(m);
  h.seedGhost(80, null);                       // the 80 s ghost survived; the board (stub: empty) did not
  h.rec.begin();
  assert.equal(h.G.ttRecord, 80, "the record to beat is the ghost's lap");
  assert.equal(h.rec.finish(85, [], 70), true);
  assert.equal(h.G.ttNewRecord, false);
  assert.equal(h.G.ttRecord, 80);
  assert.equal(said.some((m) => /NEW RECORD/.test(m)), false);
  assert.equal(h.rec.finish(79, [], 70), true);
  assert.equal(h.G.ttNewRecord, true, "a lap faster than the ghost still is one");
  assert.equal(h.G.ttRecord, 79);
});

test("#14984: a ghost that appears after begin() still stops a slower lap being a NEW RECORD", () => {
  const h = records();
  h.seedGhost(80, null);                       // e.g. another tab saved it after this session began
  assert.equal(h.G.ttRecord, Infinity);
  assert.equal(h.rec.finish(85, [], 70), true);
  assert.equal(h.G.ttNewRecord, false);
  assert.equal(h.G.ttRecord, 80);
});

test("#14984: past the class cap an unknown tier is not the one evicted", () => {
  const row = { NEWER: "diamond" };
  for (let i = 0; i < 47; i++) row["c" + i] = "bronze";
  const store = memStore({ "ttMedals.v1": { monza: row } });
  const { S } = records(store);
  assert.equal(S.recordMedal(store, "monza", "c47", "bronze"), true);
  const next = store.get("ttMedals.v1").monza;
  assert.equal(Object.keys(next).length, 48);
  assert.equal(next.NEWER, "diamond");
  assert.equal(next.c47, "bronze");
});

// #16044 V4: the wet grip cut (#15835) left the record key alone, so a wet best from the grippier road sat on the board
// and could not be beaten. A wet session's key now names the wet physics too. Real store, Ghost, records and constants.
function wetBench() {
  const map = new Map();
  const sb = { Math, Object, Array, Number, JSON, Map, Set, Date, String, TextEncoder, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } },
    Input: { setSteerSpeedRef() {} }, Teams: { LIST: [{ id: "mclaren" }] } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  seedLog(ctx); seedSaveMigrate(ctx);
  for (const f of ["js/physics/consts.js", "js/core/store.js", "js/car/ghost.js", "js/race/quali-model.js", "js/race/session-phys.js"]) loadJs(ctx, f);
  ensureM4(ctx); loadJs(ctx, "js/race/session-records.js");
  const store = vm.runInContext("GameStore.store", ctx), said = [];
  const G = { player: { team: { id: "mclaren" }, tierV: 1, code: "NOR", name: "Norris" },
    track: { def: { id: "monza" }, n: 1, total: 5000 }, session: "tt", raceWeather: "dry", weatherArc: null, difficulty: "normal",
    raceTimeOfDay: "day", store, PACE: 0.84, ttRecord: Infinity, fmtTime: (t) => t.toFixed(3),
    recordControls: () => "keys", announce: (m) => said.push(m), daily: { current: () => null, isActive: () => false, record() {} } };
  const rec = vm.runInContext("SessionRecords", ctx).create(G);
  const Ghost = vm.runInContext("Ghost", ctx);
  /** The key this session had before the change. */
  const oldKey = () => { const c = plain(rec.config()); delete c.wetPhysics; return Ghost.contextKey(c); };
  const drive = (time) => { for (let i = 0; i <= 40; i++) Ghost.record(time * i / 40, 125 * i, 0); };
  return { ctx, G, rec, Ghost, said, store, oldKey, drive, PC: vm.runInContext("PhysicsConsts", ctx),
    board: () => plain(vm.runInContext('GameStore.ttBoard("monza")', ctx)),
    addRow: (t, context) => vm.runInContext("GameStore", ctx).ttBoardAdd("monza", { t, context, ts: 1 }) };
}

test("#16044 V4: a wet session's record key names the wet physics; every dry key stays exactly as it was", () => {
  const h = wetBench();
  const { PC } = h;
  loadJs(h.ctx, "js/physics/tyre-model.js"); loadJs(h.ctx, "js/race/weather-arc.js");
  const TM = vm.runInContext("TyreModel", h.ctx), ids = plain(vm.runInContext("WeatherArc.IDS", h.ctx));
  const isOld = () => h.rec.current() === h.oldKey();
  for (const id of ids) {
    h.G.raceWeather = id;
    assert.equal(isOld(), TM.wetness(id, null) === 0, `${id}: only a wet road moves the key`);
  }
  assert.deepEqual(ids.filter((id) => { h.G.raceWeather = id; return isOld(); }), ["dry", "overcast", "fog"]);
  h.G.raceWeather = "dry";
  for (const [from, to, wet] of [["dry", "rain", true], ["wet", "dry", true], ["fog", "storm", true], ["dry", "overcast", false]]) {
    h.G.weatherArc = { from, to, dur: 90 };
    assert.equal(isOld(), !wet, `${from} to ${to}`);
  }
  h.G.weatherArc = null; h.G.raceWeather = "rain";
  // A changed wet, rain or snow row needs a new WET_REVISION, then this row; the dry row is dry physics: bump REVISION.
  assert.deepEqual(plain([h.rec.config().wetPhysics, PC.WET_GRIP.wet, PC.WET_GRIP.rain, PC.WET_GRIP.snow]),
    ["2026-12-wet-grip-2", [0.70, 0.80, 0.76], [0.52, 0.66, 0.75], [0.42, 0.58, 0.68]]);
  assert.deepEqual(plain([PC.REVISION, PC.WET_GRIP.dry]), ["2026-12-snow-grip-1", [1.00, 0.92, 0.90]]);
});

test("#16044 V4: a wet best from the old grip no longer blocks a new record, and nothing old is deleted", () => {
  for (const [weather, wet] of [["rain", true], ["dry", false]]) {
    const h = wetBench();
    h.G.raceWeather = weather;
    // What the device held before the change: a 70 s best on the board, its ghost and its medal, under the old key.
    const old = h.oldKey();
    h.addRow(70, old);
    h.store.set("ttMedals.v1", { monza: { [old]: "gold" } });
    h.Ghost.setTrack("monza", old); h.Ghost.startLap(); h.drive(70);
    assert.ok(h.Ghost.finishLap(70, { medal: "gold", context: old }));
    h.rec.begin(true); h.Ghost.startLap(); h.drive(75);
    assert.equal(h.G.ttRecord, wet ? Infinity : 70, `${weather}: the time to beat`);
    assert.equal(h.rec.finish(75, [], 74), true);
    assert.equal(h.G.ttNewRecord, wet, weather);
    assert.equal(h.said.some((m) => m.includes("NEW RECORD")), wet, weather);
    assert.deepEqual(h.board().filter((e) => e.context === old).map((e) => e.t), wet ? [70] : [70, 75], "the old row stays");
    assert.equal(h.store.get("ttMedals.v1", {}).monza[old], "gold", "the old medal stays");
    h.Ghost.setTrack("monza", old);
    assert.equal(h.Ghost.bestTime(), 70, "the old ghost stays");
  }
});
