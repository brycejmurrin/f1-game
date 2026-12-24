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

test("notable rounds include win, podium, retirement, rival contact, and team orders refused", () => {
  const M = loadMedia();
  assert.equal(M.notable({ win: true }), true);
  assert.equal(M.notable({ podium: true, win: false }), true);
  assert.equal(M.notable({ retired: true }), true);
  assert.equal(M.notable({ rivalContact: true }), true);
  assert.equal(M.notable({ ordersRefused: true }), true);
  assert.equal(M.notable({ win: false, podium: false, retired: false, rivalContact: false, ordersRefused: false }), false);
});

test("roundFacts derives orders refused when junior finishes ahead of team-mate", () => {
  const M = loadMedia();
  const c = mkCareer({ seat: 1 });
  const f = M.roundFacts(c, settlement(4, { matePos: 7 }), player());
  assert.equal(f.ordersRefused, true);
  assert.equal(M.roundFacts(mkCareer({ seat: 0 }), settlement(4, { matePos: 7 }), player()).ordersRefused, false);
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
  const facts = { round: 4, win: true, podium: true, retired: false, rivalContact: false, ordersRefused: false };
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
      if (eff.mateRel != null) assert.ok(Math.abs(eff.mateRel) <= 1, `${card.id}.${key} mateRel`);
    }
  }
  const offer = { facts: { round: 2 }, question: { answers: { measured: { effects: { rep: 1 } } } } };
  const skip = M.resolve(c, offer, "skip", () => {});
  assert.equal(skip.skipped, true);
  assert.equal(skip.delta.rep, 0);
  assert.equal(c.mediaRound, 2);
  assert.equal(c.rep, 50);
});

test("optional rivalHeat and mateRel apply only when present on the save", () => {
  const M = loadMedia();
  const bare = mkCareer();
  M.applyEffects(bare, { rep: 1, rivalHeat: 1, mateRel: -1 });
  assert.equal(bare.rep, 51);
  assert.equal(bare.rivalHeat, undefined);
  const rich = mkCareer({ rivalHeat: 5, mateRel: 3 });
  M.applyEffects(rich, { rep: -1, rivalHeat: 1, mateRel: -1 });
  assert.equal(rich.rep, 49);
  assert.equal(rich.rivalHeat, 6);
  assert.equal(rich.mateRel, 2);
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
