// One predicate excludes DSQ everywhere (#10580, #7148 p3). Career.scored is THE
// classified-and-not-disqualified gate: settleRound's points and prize (paid),
// the objectives, the season table and the ceremony podium all read it, so a
// classified DSQ car scores nothing anywhere. Real Career + RaceCeremony in a VM.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function boot() {
  const stored = new Map();
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, Date, Set, Map, isNaN, isFinite, console });
  ctx.window = ctx;
  ctx.GameStore = {
    CAREER_V: 2,
    store: { get: (k, d) => (stored.has(k) ? JSON.parse(JSON.stringify(stored.get(k))) : d),
             set: (k, v) => { stored.set(k, JSON.parse(JSON.stringify(v))); return true; } },
    seasonDriverId: (t, i) => t + ":" + i, migrateCareer: (c) => c,
  };
  const ids = ["albert_park", "shanghai", "suzuka", "miami"];
  const list = ids.map((id) => ({ id, name: id }));
  ctx.Tracks = { LIST: list, SEASON: list.slice(), seasonIndex(i) { return this.LIST.indexOf(this.SEASON[i]); } };
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js",
    "js/physics/consts.js", "js/car/parts.js", "js/career/save-migrate.js", "js/career/regulations.js",
    "js/career/career-planning.js", "js/career/career-market.js", "js/career/career.js", "js/career/career-objectives.js",
    "js/race/ceremony.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { Career: vm.runInContext("Career", ctx), RaceCeremony: vm.runInContext("RaceCeremony", ctx) };
}

const mk = (id, extra) => Object.assign({ team: { id }, retired: false, cuts: 0, penalty: 0, gridPos: 5, classified: true, dsq: null }, extra);

test("Career.scored: a classified DSQ car is not scored; classified and unstamped runners are", () => {
  const { Career } = boot();
  assert.equal(Career.scored(mk("haas")), true, "classified runner scores");
  assert.equal(Career.scored(mk("haas", { dsq: "fuel" })), false, "classified DSQ car does not score");
  assert.equal(Career.scored({ retired: false, dsq: "x" }), false, "unstamped DSQ car does not score");
  assert.equal(Career.scored({ retired: false }), true, "unstamped runner scores");
  assert.equal(Career.scored({ retired: true, classified: true }), true, "classified DNF keeps its points (90 % rule)");
  assert.equal(Career.scored({ retired: true }), false, "unstamped retirement does not score");
});

test("settleRound pays no points or prize to a classified DSQ winner (paid == scored)", () => {
  const { Career } = boot();
  Career.start({ flavour: "driver", teamId: "haas", seed: 7 });
  Career.engage(true);
  const c = Career.data();
  const settle = (dsq) => {
    c.season.round += 1;                                 // endRace advances BEFORE settleRound
    const player = mk(c.team, { dsq });
    const order = [player, mk("ferrari"), mk("mclaren"), mk("mercedes")];
    for (let k = 0; k < 16; k++) order.push(mk("williams"));
    assert.ok(Career.settleRound(order, player), "round settled");
    return c.results[c.results.length - 1];
  };
  const clean = settle(null);
  assert.ok(clean.pts > 0, "a clean P1 banks points (the comparison is not vacuous)");
  const dq = settle("technical");
  assert.equal(dq.pts, 0, "a classified DSQ P1 banks no points");
});

function ceremonyAlone() {
  // Career is a lazy bundle: a quick race can reach the podium before it lands.
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, isFinite, console,
    Log: { info() {}, debug() {}, warn() {}, enabled() { return false; } } });
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/ceremony.js"), "utf8"), ctx, { filename: absSrc("js/race/ceremony.js") });
  return vm.runInContext("RaceCeremony", ctx);
}

test("RaceCeremony.podiumCount drops a classified DSQ car, with and without the career bundle", () => {
  for (const [label, RaceCeremony] of [["Career.scored", boot().RaceCeremony], ["no Career", ceremonyAlone()]]) {
    const order = [mk("a", { dsq: "fuel" }), mk("b"), mk("c")];
    assert.equal(RaceCeremony.podiumCount(order, {}), 2, `${label}: the DSQ car leaves a two-car podium`);
    assert.equal(RaceCeremony.podiumCount([mk("a"), mk("b"), mk("c")], {}), 3, `${label}: three scored cars fill the podium`);
    assert.equal(RaceCeremony.podiumCount([mk("a", { retired: true }), mk("b"), mk("c")], {}), 3,
      `${label}: a classified DNF (90 % rule) stands on the podium, as in ResultsStory.summary`);
  }
});

test("paid() keeps no DSQ test of its own beside scored()", () => {
  const career = fs.readFileSync(path.join(ROOT, "js/career/career.js"), "utf8");
  assert.doesNotMatch(career, /scored\([^)]*\)\s*&&\s*!\w+\.dsq/, "paid() reads scored() alone");
});
