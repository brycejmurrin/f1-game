/* career-press-preseason-ui.test.mjs — #14747: pre-season test onEnd persists via
 * Career.save(); PRESS card buttons each resolve, save once, then disable.
 *
 * Run: node --test tests/unit/career-press-preseason-ui.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadCareerUi } from "../helpers/career-ui-vm.mjs";

const src = (p) => read(p).replace(/^const\b/gm, "var");

function loadRegs() {
  const ctx = { console, Math, JSON, Object, Array, String, Number, Boolean,
    isFinite, isNaN, Map, Set, WeakMap, Date };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  ensureM4(ctx);
  for (const f of ["js/core/log.js", "js/data/teams.js", "js/car/parts.js", "js/career/regulations.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return { Regulations: vm.runInContext("Regulations", ctx), Parts: vm.runInContext("Parts", ctx),
    Teams: vm.runInContext("Teams", ctx) };
}

const TRACKS = {
  LIST: [{ id: "bahrain", name: "Bahrain" }, { id: "monza", name: "Monza" }],
  SEASON: [{ id: "bahrain", name: "Bahrain" }, { id: "monza", name: "Monza" }],
};

function preseasonCareer() {
  return {
    year: 2031, flavour: "driver", team: "haas", seat: 1, fitted: {}, owned: [],
    winterReport: { eraChanged: true },
    history: [{ year: 2030, pos: 5, cPos: 6 }],
    results: [], offers: [],
    bests: { monza: { 2030: 81.9 } },
    driver: { code: "YOU", name: "You" },
    deal: { team: "haas" },
    season: { round: 0, pts: {}, driverCodes: {} },
  };
}

function mountPreseason(trialFn) {
  const { Regulations, Parts, Teams } = loadRegs();
  const era = Regulations.eraFor(4);
  const career = preseasonCareer();
  const saves = [];
  const env = loadCareerUi(
    { career, state: { era } },
    { Regulations, Parts, Teams, SetupTune: { get: () => ({}) }, Tracks: TRACKS },
  );
  const { ui, Career, G, $ } = env;
  Career.seasonsElapsed = () => 4;
  Career.calendar = () => TRACKS.SEASON;
  Career.trackIndex = () => 0;
  Career.save = () => saves.push(1);
  G.setupTrialSession = {
    restart: async (opts) => trialFn(opts, env),
  };
  ui.openOffers();
  const go = [...$("co-body").querySelectorAll("button")].find((b) =>
    /RUN PRE-SEASON TEST|RUN THE TEST AGAIN/.test(b.textContent));
  assert.ok(go, "pre-season test button is on the regulation briefing card");
  return { go, career, saves, G, Career, $ };
}

test("pre-season test onEnd stores the lap and calls Career.save()", async () => {
  const { go, career, saves } = mountPreseason((opts) => {
    opts.onEnd(81.5);
    return { ok: true };
  });
  await go.onclick();
  assert.equal(saves.length, 1, "finishing the test saves once");
  assert.equal(career.preseason.track, "monza");
  assert.equal(career.preseason.now, 81.5);
  assert.equal(career.preseason.verdict, "faster");
});

test("pre-season test that fails to start restores G.trackIdx to the round circuit", async () => {
  const { go, G, Career } = mountPreseason(() => ({ ok: false, reason: "garage busy" }));
  G.trackIdx = Career.trackIndex();
  await go.onclick();
  assert.equal(G.trackIdx, Career.trackIndex(), "a refused test puts the round circuit back");
});

function mountPress() {
  const dom = makeDom();
  const settleBox = dom.document.createElement("div");
  const saves = [];
  const career = {
    season: { round: 3 },
    seat: 1,
    rep: 50,
    mediaRound: null,
    deal: { goal: { type: "teamPos", value: 8 } },
  };
  const Career = {
    data: () => career,
    save: () => saves.push(1),
    rnd: () => 0,
    inCareer: () => true,
    mediaSessionContacts: () => new Set(),
  };
  const G = {
    careerSettlement: { pos: 1, matePos: 4, dnf: null },
    player: { retired: false },
  };
  const tr = (_k, _v, fallback) => fallback;
  const sb = {
    Career, Math, console, Object, Array, String, Number, JSON, document: dom.document,
  };
  sb.window = sb;
  vm.runInNewContext(src("js/career/career-media.js"), sb, { filename: absSrc("js/career/career-media.js") });
  vm.runInNewContext(src("js/career/career-media-ui.js"), sb, { filename: absSrc("js/career/career-media-ui.js") });
  const row = sb.CareerMediaUi.append(G, settleBox, tr);
  assert.ok(row, "PRESS card appends when the round is notable");
  const buttons = () => row.querySelectorAll("button");
  return { buttons, saves, career };
}

for (const [label, key, check] of [
  ["Measured", "measured", (c) => assert.equal(c.rep, 51)],
  ["Bold", "bold", (c) => { assert.equal(c.rep, 51); assert.equal(c.rivalHeat, 1, "bold applies rivalHeat when present"); }],
  ["Deflect", "deflect", (c) => assert.equal(c.rep, 49)],
  ["SKIP", "skip", (c) => { assert.equal(c.rep, 50); assert.equal(c.mediaRound, 2); }],
]) {
  test(`PRESS ${label} button resolves ${key}, saves once, and disables chips`, () => {
    const { buttons, saves, career } = mountPress();
    const btn = [...buttons()].find((b) => b.textContent === label);
    assert.ok(btn, `button ${label}`);
    career.rep = 50;
    career.rivalHeat = label === "Bold" ? 0 : undefined;
    career.mediaRound = null;
    btn.onclick();
    check(career);
    assert.equal(saves.length, 1);
    assert.ok([...buttons()].every((b) => b.disabled));
  });
}