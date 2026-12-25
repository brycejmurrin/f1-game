/* #14945 — MY TEAM guide sponsor/wage copy matches rules (split from DOM hash test). */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const src = (p) => read(p).replace(/^const\b/gm, "var");

function careerStub() {
  return {
    SLOTS: 3, FLAVOURS: ["driver", "myteam"], OBJ_BONUS: 150,
    PRIZE: [900, 700, 560], START_MONEY: { driver: 1200, myteam: 2000 },
    SPONSOR_KINDS: [
      { type: "points", window: 5, pay: 600 },
      { type: "finishes", window: 4, pay: 450 },
      { type: "double", window: 6, pay: 800 },
      { type: "clean", window: 4, pay: 400 },
    ],
    HIRE_MIN: 12,
    freeAgents: () => [{ ask: 38 }, { ask: 18 }],
    state: () => ({ budgetMax: 3 }),
    prizeFor: (p) => Math.round(1000 / p),
  };
}

const realTeams = (n) => Array.from({ length: n }, (_, i) => ({ id: "t" + i, tier: 2 }));
const rowOf = (lines, key) => {
  const l = lines.find((x) => x.startsWith(key + " = "));
  return l ? l.slice(key.length + 3) : null;
};

function myteamGuideLines() {
  const sb = {
    I18n: i18nStub(), DriverRatings: { AXES: ["pace"] },
    Teams: { LIST: realTeams(11).concat([{ id: "custom", custom: true }]), POINTS: [25],
      isReal: (t) => !!t && !t.custom },
    Career: careerStub(),
    Tracks: { SEASON: [] }, Reliability: { REASONS: ["engine"], TIER_RISK: [0.02] },
    PhysicsConsts: { DIFF: { EASY: 1 } }, Math, Object, Array, String, Number,
  };
  vm.runInNewContext(src("js/career/career-guide.js"), sb, { filename: absSrc("js/career/career-guide.js") });
  return sb.CareerGuide.sections("myteam").flatMap((s) => s.paras.map((p) => (Array.isArray(p) ? p.join(" = ") : p)));
}

test("#14945: MY TEAM guide sponsor and wage rows match the rules", () => {
  const lines = myteamGuideLines();
  assert.equal(rowOf(lines, "Your driver's wage (new signing), per round"), "18 cr – 38 cr");
  assert.equal(rowOf(lines, "Each deal pays"), "100 cr – 800 cr");
  assert.ok(lines.some((l) => String(l).includes("finale cuts a window short")));
  assert.ok(lines.some((l) => String(l).includes("needs ten")), "points target for mid-table team");
  assert.equal(lines.some((l) => String(l).includes("One lucky weekend cannot")), false);
});