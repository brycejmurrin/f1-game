/* Post-race career media (#13577): triggers, once-per-round, seeded copy, bounds, skip, migrate. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { populatedCareerBody } from "../helpers/populated-career-fixture.mjs";

const mediaSrc = fs.readFileSync(path.join(ROOT, "js/career/career-media.js"), "utf8");
assert.ok(fs.existsSync(path.join(ROOT, "js/career/career-media-ui.js")), "lazy UI bundle path");
function loadMedia(extra = {}) {
  const ctx = vm.createContext({ Career: { inCareer: () => true, rnd: (...p) => {
    let h = 2166136261;
    for (const x of p) { h ^= String(x).length; for (const ch of String(x)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); }
    return ((h >>> 0) % 10000) / 10000;
  } }, ...extra });
  vm.runInContext(mediaSrc + "\n;globalThis.CareerMedia = CareerMedia;", ctx, { filename: absSrc("js/career/career-media.js") });
  return vm.runInContext("CareerMedia", ctx);
}

function mkCareer(overrides = {}) {
  return {
    season: { round: 3 },
    seat: 1,
    rep: 50,
    mediaRound: null,
    deal: { goal: { type: "beatRival", value: "rival-1" } },
    ...overrides,
  };
}

const settlement = (pos, extra = {}) => ({ pos, matePos: 0, dnf: null, ...extra });
const player = (extra = {}) => ({ retired: false, ...extra });

test("notable rounds include win, podium, retirement and rival contact", () => {
  const M = loadMedia();
  assert.equal(M.notable({ win: true }), true);
  assert.equal(M.notable({ podium: true, win: false }), true);
  assert.equal(M.notable({ retired: true }), true);
  assert.equal(M.notable({ rivalContact: true }), true);
  assert.equal(M.notable({ win: false, podium: false, retired: false, rivalContact: false }), false);
});

// The game gives the driver no team order, so no card may say one was ignored.
test("a second-seat driver who beats the team-mate is not asked about team orders", () => {
  const M = loadMedia(), c = mkCareer({ seat: 1 });
  const ahead = settlement(4, { matePos: 7 });
  assert.equal(M.shouldOffer(c, ahead, player()), false, "P4 ahead of the team-mate is an ordinary round");
  assert.equal(M.packageOffer(c, ahead, player(), () => 0), null);
  for (let i = 0; i < 20; i++) {
    const podium = M.packageOffer(c, settlement(2, { matePos: 7 }), player(), () => i / 20);
    assert.equal(podium.question.id, "podium", "the podium question still appears, and only that one");
  }
  assert.ok(M.POOL.every((q) => !/team orders/i.test(q.question)));
});

test("an open card from before the team-orders question was dropped still resolves", () => {
  const M = loadMedia(), c = mkCareer({ mateRel: 0 });
  const offer = { facts: { round: 2, ordersRefused: true }, question: { id: "team-orders",
    answers: { deflect: { label: "Deflect", effects: { rep: -1, mateRel: 1 } } } } };
  assert.equal(M.resolve(c, offer, "deflect", () => {}).skipped, false);
  assert.deepEqual([c.rep, c.mateRel, c.mediaRound], [49, 0, 2]);
});

test("shouldOffer is false after mediaRound matches the raced round", () => {
  const M = loadMedia();
  const c = mkCareer({ mediaRound: 2 });
  assert.equal(M.shouldOffer(c, settlement(1), player()), false);
});

test("a new career offers the first race's card, once (#14745)", () => {
  const M = loadMedia();
  const c = mkCareer({ season: { round: 1 }, mediaRound: null });
  assert.equal(M.shouldOffer(c, settlement(2), player()), true);
  const offer = M.packageOffer(c, settlement(2), player(), () => 0);
  const res = M.resolve(c, offer, "measured", () => {});
  assert.equal(res.duplicate, undefined);
  assert.equal(c.rep, 51);
  assert.equal(c.mediaRound, 0);
  assert.equal(M.shouldOffer(c, settlement(2), player()), false);
});

test("seeded question selection is stable for the same round seed draw", () => {
  const M = loadMedia();
  const rnd = (r, a, b) => 0.33;
  const facts = { round: 4, win: true, podium: true, retired: false, rivalContact: false };
  const a = M.pickQuestion(facts, rnd);
  const b = M.pickQuestion(facts, rnd);
  assert.equal(a.id, b.id);
  assert.ok(a.question.length > 10);
});

test("answer effects stay within +-1 per channel and skip applies none", () => {
  const M = loadMedia();
  const c = mkCareer({ rep: 50, rivalHeat: 0, mateRel: 0 });
  for (const card of M.POOL) {
    for (const key of ["measured", "bold", "deflect"]) {
      const eff = card[key];
      if (eff.rep != null) assert.ok(Math.abs(eff.rep) <= 1, `${card.id}.${key} rep`);
      if (eff.rivalHeat != null) assert.ok(Math.abs(eff.rivalHeat) <= 1, `${card.id}.${key} rivalHeat`);
      assert.equal(eff.mateRel, undefined, `${card.id}.${key} does not write mateRel`);
    }
  }
  const offer = { facts: { round: 2 }, question: { answers: { measured: { effects: { rep: 1 } } } } };
  const skip = M.resolve(c, offer, "skip", () => {});
  assert.equal(skip.skipped, true);
  assert.equal(skip.delta.rep, 0);
  assert.equal(c.mediaRound, 2);
  assert.equal(c.rep, 50);
});

test("optional rivalHeat applies only when present on the save; mateRel is not written", () => {
  const M = loadMedia();
  const bare = mkCareer();
  M.applyEffects(bare, { rep: 1, rivalHeat: 1, mateRel: -1 });
  assert.equal(bare.rep, 51);
  assert.equal(bare.rivalHeat, undefined);
  assert.equal(bare.mateRel, undefined);
  const rich = mkCareer({ rivalHeat: 5, mateRel: 3 });
  const delta = M.applyEffects(rich, { rep: -1, rivalHeat: 1, mateRel: -1 });
  assert.equal(rich.rep, 49);
  assert.equal(rich.rivalHeat, 6);
  assert.equal(rich.mateRel, 3, "the save field stays readable and unchanged");
  assert.equal(delta.mateRel, 0);
});

test("SaveMigrate v4 gains mediaRound through the v5 rung", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, isFinite, console,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "AAA" }, { code: "BBB" }] }] } });
  seedSaveMigrate(ctx);
  const SM = vm.runInContext("SaveMigrate", ctx);
  assert.equal(SM.CAREER_V, 5);
  const migrated = SM.migrateCareer(populatedCareerBody({ v: 4, splitGrant: true, talks: null }));
  assert.equal(migrated.v, 5);
  assert.equal(migrated.mediaRound, null);
});
test("answering the PRESS question keeps focus on the sheet (#14761)", () => {
  const press = (key, { focus = true, already = false } = {}) => {
    const dom = makeDom(), career = mkCareer({ mediaRound: null });
    const ctx = vm.createContext({ document: dom.document, CareerMedia: loadMedia(),
      Career: { data: () => career, rnd: () => 0, save() {} } });
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js/career/career-media-ui.js"), "utf8") + "\n;globalThis.CareerMediaUi = CareerMediaUi;",
      ctx, { filename: absSrc("js/career/career-media-ui.js") });
    const box = dom.byId("results-table");
    const G = { $: (id) => dom.byId(id), careerSettlement: settlement(1), player: player() };
    const row = ctx.CareerMediaUi.append(G, box, (_k, _v, en) => en);
    assert.ok(row, "the win offers a question");
    const buttons = row.querySelectorAll("button"), feedback = row.children[1].children.at(-1);
    const btn = buttons[key];
    if (focus) btn.focus();
    if (already) career.mediaRound = career.season.round - 1;   // the raced round
    btn.onclick();
    assert.ok(buttons.every((b) => b.disabled), "every answer is spent");
    return { active: dom.document.activeElement, feedback };
  };
  for (const key of [0, 1, 2, 3]) {
    const { active, feedback } = press(key);
    assert.ok(active === feedback, "focus is on the feedback line");
    assert.equal(feedback.hidden, false);
    assert.ok(feedback.textContent);
    assert.equal(feedback.tabIndex, 0, "a line MenuNav can step from, not -1");
  }
  const dup = press(0, { already: true });
  assert.ok(dup.active === dup.feedback && !dup.feedback.hidden, "a round already answered still shows a line to hold focus");
  const tap = press(0, { focus: false });
  assert.ok(tap.active !== tap.feedback, "a tap that focused nothing moves no focus");
});

// #14812: the real Career adopts a calendar that lost circuits. `mediaRound` is an
// index into the old calendar, so it moves (or clears) with season.round.
function adopted({ calIds, round, mediaRound }) {
  const stored = new Map();
  const SEASON = ["a", "b", "c", "d"].map((id) => ({ id, name: id }));
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, Set, Map, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 5,
      store: {
        get: (k, d) => (stored.has(k) ? JSON.parse(JSON.stringify(stored.get(k))) : d),
        set: (k, v) => { stored.set(k, v == null ? v : JSON.parse(JSON.stringify(v))); return true; },
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [{ id: "haas", tier: 4, color: 0xffffff,
        drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] }],
    },
    Parts: { getFactorySetup: () => ({}), getCost: () => 1000, CATALOG: [], setLegality() {} },
    Tracks: { LIST: SEASON.slice(), SEASON, seasonIndex: (r) => r },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  for (const f of ["js/core/mat4.js", "js/data/driver-ratings.js", "js/career/career-market.js",
    "js/career/career-planning.js", "js/career/career.js", "js/career/career-objectives.js", "js/career/career-media.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const Career = vm.runInContext("Career", ctx), M = vm.runInContext("CareerMedia", ctx);
  Career.start({ flavour: "driver", teamId: "haas", seed: 5, seat: 0, slot: 0 });
  Career.engage(true);
  Object.assign(Career.data().season, { calIds, round });
  Career.data().mediaRound = mediaRound;
  Career.save();
  Career.load();
  assert.equal(Career.planning().adopt(), true, "the changed calendar is adopted");
  Career.engage(true);   // refused while the missing circuits protect the save
  return { Career, M };
}
// Win the next race through the real settlement, then ask whether the card is owed.
function winNext({ Career, M }) {
  const me = { team: { id: "haas" }, driverIdx: 0, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  Career.data().season.round++;   // as SeasonCal.award does before the settlement
  const settled = Career.settleRound([me], me);
  assert.equal(settled && settled.pos, 1, "the race settles as a win");
  return M.shouldOffer(Career.data(), settled, me);
}

test("adopting a shorter calendar still offers the next race's card (#14812)", () => {
  // a, gone, b raced; b's card shown at index 2. Without "gone", c is index 2.
  const g = adopted({ calIds: ["a", "gone", "b", "c", "d"], round: 3, mediaRound: 2 });
  assert.equal(g.Career.data().season.round, 2);
  assert.equal(winNext(g), true, "c's card is offered");
  assert.equal(g.Career.data().mediaRound, 1, "the mark follows b to its new index");
});

test("adoption clears the mark of a card whose race left the calendar (#14812)", () => {
  const g = adopted({ calIds: ["a", "gone", "b", "c"], round: 2, mediaRound: 1 });
  assert.equal(g.Career.data().season.round, 1);
  assert.equal(winNext(g), true, "the next race's card is offered");
  assert.equal(g.Career.data().mediaRound, null);
});

test("adoption that restarts the season clears the mark (#14812)", () => {
  for (const calIds of [["gone", "lost"], ["a", "a"]]) {
    const g = adopted({ calIds, round: 1, mediaRound: 0 });
    assert.equal(g.Career.data().season.round, 0);
    assert.equal(winNext(g), true, "the first race's card is offered");
    assert.equal(g.Career.data().mediaRound, null);
  }
});

test("a shown round that keeps its place on the adopted calendar is not shown twice (#14812)", () => {
  const { Career, M } = adopted({ calIds: ["a", "b", "c", "gone"], round: 2, mediaRound: 1 });
  assert.equal(Career.data().season.round, 2);
  assert.equal(Career.data().mediaRound, 1);
  assert.equal(M.shouldOffer(Career.data(), settlement(1), player()), false);
});
