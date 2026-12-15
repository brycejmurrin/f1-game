/* career-objectives.test.mjs — characterization pins for the round brief (#9277 m2).
 *
 * Written BEFORE the objectives moved out of js/career/career.js into their own LAZY_CAREER
 * module (OBJECTIVES below), and unchanged after it: the seeded choices, the default pick,
 * the labels, the lock, objectiveMet's table and a saved career's round trip are the contract.
 * The loader evaluates that module when it exists, so one file pins both trees.
 *
 * Run: node --test tests/unit/career-objectives.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const OBJECTIVES = join("js", "career", "career-objectives.js");   // joined: the module lands in the next commit

let lastCtx = null;
// One stored Map per "device": a second load() over the same Map is a reload of the page.
function load(stored = new Map(), { objectives = true } = {}) {
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console,
    GameStore: {
      CAREER_V: 3,
      store: {
        get: (k, d) => (stored.has(k) ? JSON.parse(stored.get(k)) : d),
        set: (k, v) => { stored.set(k, JSON.stringify(v)); return true; },
      },
      seasonDriverId: (teamId, i) => teamId + ":" + i,
      migrateCareer: (c) => c,
    },
    Teams: {
      POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      isReal: (t) => !!t && !t.custom && !t.legends,
      LIST: [
        { id: "custom", tier: 2, custom: true, color: 0xff2222, drivers: [{ name: "You", code: "YOU", num: 99 }] },
        { id: "haas", tier: 4, color: 0xffffff, drivers: [{ name: "A", code: "AAA", num: 1 }, { name: "B", code: "BBB", num: 2 }] },
        { id: "mclaren", tier: 1, color: 0xff8000, drivers: [{ name: "C", code: "CCC", num: 4 }, { name: "D", code: "DDD", num: 81 }] },
      ],
    },
    Parts: { getFactorySetup: () => ({}), setLegality() {}, getCost: () => 0, CATALOG: [] },
    Tracks: { LIST: [], SEASON: new Array(6).fill({}) },
  });
  seedLog(ctx);
  seedHash32(ctx);
  seedSaveMigrate(ctx);
  const files = ["js/core/mat4.js", "js/data/driver-ratings.js", "js/career/career-planning.js",
    "js/career/career-market.js", "js/career/career.js"];
  if (objectives && existsSync(join(ROOT, OBJECTIVES))) files.push(OBJECTIVES);
  for (const f of files) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  lastCtx = ctx;
  return vm.runInContext("Career", ctx);
}

const brief = (o) => `${o.round}:${o.type}:${o.value}`;
// Every round's three choices, for one seeded career.
function sweep(flavour, teamId, seed) {
  const Career = load();
  Career.start({ flavour, teamId, seed });
  Career.engage(true);
  const rounds = [];
  for (let r = 0; r < 6; r++) rounds.push(Career.objectiveChoices(r).map(brief).join(" "));
  return { Career, rounds };
}

test("the seeded choices per round are pinned (DRIVER haas seed 7, MY TEAM seed 3, DRIVER mclaren seed 11)", () => {
  assert.deepEqual(sweep("driver", "haas", 7).rounds, GOLDEN.haas7);
  assert.deepEqual(sweep("myteam", "custom", 3).rounds, GOLDEN.custom3);
  assert.deepEqual(sweep("driver", "mclaren", 11).rounds, GOLDEN.mclaren11);
});

test("an unpicked round reads index 0; a pick is keyed on its round; the opening brief is stored at start", () => {
  const { Career } = sweep("driver", "haas", 7);
  const c = Career.data();
  assert.equal(Career.OBJ_CHOICES, 3);
  assert.deepEqual({ ...c.obj }, { ...Career.objectiveChoices(0)[0] }, "start() stores choice 0 of round 0");
  assert.equal(Career.objectivePick(0), 0);
  assert.equal(Career.objectiveLocked(), false);
  assert.equal(Career.chooseObjective(2), true);
  assert.equal(Career.objectivePick(0), 2);
  assert.equal(Career.objectivePick(1), 0, "a pick for round 0 reads unchosen on round 1");
  assert.deepEqual({ ...Career.objective() }, { ...Career.objectiveChoices(0)[2] });
  assert.deepEqual({ ...Career.objectiveFor(0) }, { ...Career.objectiveChoices(0)[2] });
  assert.deepEqual({ ...Career.state().obj }, { ...Career.objectiveChoices(0)[2] });
  assert.equal(Career.chooseObjective(9), true, "clamped to the last choice");
  assert.equal(Career.objectivePick(0), 2);
  c.season.startedRound = 0;
  assert.equal(Career.objectiveLocked(), true, "under way: locked");
  assert.equal(Career.chooseObjective(0), false);
  assert.equal(Career.objectivePick(0), 2);
});

test("labels for every kind are pinned", () => {
  const Career = load();
  const got = [
    { type: "finish", value: 7 }, { type: "beatMate", value: 0 }, { type: "outQualMate", value: 0 },
    { type: "points", value: 1 }, { type: "points", value: 12 }, { type: "clean", value: 0 },
    { type: "nope", value: 1 }, null, { type: "toString", value: 0 },
  ].map((o) => Career.objectiveLabel(o));
  assert.deepEqual(got, [
    "Finish P7 or better", "Finish ahead of your team-mate", "Out-qualify your team-mate",
    "Score championship points", "Score 12 points", "Clean race — no track limits, no penalty", "", "", "",
  ]);
});

test("objectiveMet's table is pinned", () => {
  const Career = load();
  const car = (f = {}) => ({ finished: true, retired: false, cuts: 0, penalty: 0, gridPos: 5, ...f });
  const ctx = (f = {}) => ({ pos: 4, pts: 12, player: car(), mate: car({ gridPos: 8 }), matePos: 9, ...f });
  const met = (type, value, c) => Career.objectiveMet({ type, value }, c);
  assert.deepEqual([
    met("finish", 4, ctx()), met("finish", 3, ctx()), met("finish", 9, ctx({ player: car({ dsq: true }) })),
    met("finish", 9, ctx({ player: car({ retired: true, finished: false }) })),
    met("points", 1, ctx()), met("points", 1, ctx({ pts: 0 })),
    met("clean", 0, ctx()), met("clean", 0, ctx({ player: car({ cuts: 3 }) })),
    met("beatMate", 0, ctx()), met("beatMate", 0, ctx({ pos: 10 })),
    met("outQualMate", 0, ctx()), met("outQualMate", 0, ctx({ mate: car({ gridPos: 2 }) })),
    met("outQualMate", 0, ctx({ mate: null })), met("nope", 0, ctx()),
  ], GOLDEN.met);
});

test("a saved career round-trips identically through a reload, the brief and the pick included", () => {
  const stored = new Map();
  const A = load(stored);
  A.start({ flavour: "myteam", teamId: "custom", seed: 5, hire: "AAA" });
  A.engage(true);
  assert.equal(A.chooseObjective(1), true);
  const saved = stored.get("apex26.career.myteam.0") ?? [...stored.entries()].find(([k]) => /career\.myteam/.test(k))?.[1];
  assert.ok(saved, "the slot was written");
  const before = JSON.stringify(A.data());
  const B = load(stored);
  B.load();
  B.engage(true);
  assert.equal(JSON.stringify(B.data()), before, "the reloaded career is the saved one");
  assert.deepEqual({ ...B.objective() }, { ...A.objective() });
  assert.equal(B.objectivePick(0), 1);
  assert.equal(JSON.stringify(A.data().obj), GOLDEN.savedObj);
});

test("a stale same-round brief on reload cannot contradict the pick that pays", () => {
  const stored = new Map();
  const A = load(stored);
  A.start({ flavour: "driver", teamId: "haas", seed: 7 });
  A.engage(true);
  assert.equal(A.chooseObjective(1), true);
  const [key, raw] = [...stored].find(([, v]) => JSON.parse(v)?.team === "haas");
  const slot = JSON.parse(raw);
  slot.obj = A.objectiveChoices(0)[0];
  stored.set(key, JSON.stringify(slot));

  const B = load(stored);
  B.load();
  B.engage(true);
  const before = JSON.stringify(B.data());
  const picked = B.objectiveChoices(0)[1];
  assert.equal(B.objectivePick(0), 1);
  assert.deepEqual(B.objective(), picked);
  assert.deepEqual(B.state().obj, picked);
  assert.equal(JSON.stringify(B.data()), before, "reading the brief must leave the save alone");
});

test("settleRound pays the brief recomputed from the pick (seeded, MY TEAM)", () => {
  const Career = load();
  Career.start({ flavour: "myteam", teamId: "custom", seed: 3 });
  Career.engage(true);
  const i = 1;
  assert.equal(Career.chooseObjective(i), true);
  const c = Career.data();
  c.season.round = 1;
  const mk = (id) => ({ team: { id }, finished: true, retired: false, cuts: 0, penalty: 0, gridPos: 5 });
  const player = mk("custom");
  const order = [mk("haas"), player, mk("custom"), mk("haas")];
  for (let k = 0; k < 16; k++) order.push(mk("haas"));
  Career.settleRound(order, player);
  const row = c.results[c.results.length - 1];
  assert.equal(JSON.stringify({ pick: i, obj: row.obj, money: c.money, rep: c.rep }), GOLDEN.settle);
});

test("a career started before the bundle lands stores its opening brief when the bundle does", () => {
  const stored = new Map();
  const Career = load(stored, { objectives: false });
  Career.start({ flavour: "driver", teamId: "haas", seed: 7 });
  assert.equal(Career.data().obj, null, "no bundle yet: nothing to draw from");
  // The bundle lands late. As a `var`: in a node:vm context a lookup of a missing global that has already run ~10
  // times keeps missing a top-level `const` a later script declares (a `var` is seen); a page is one realm.
  const late = readFileSync(join(ROOT, OBJECTIVES), "utf8").replace(/^const CareerObjectives =/m, "var CareerObjectives =");
  vm.runInContext(late, lastCtx, { filename: absSrc(OBJECTIVES) });
  Career.engage(true);
  assert.equal(brief(Career.objective()), GOLDEN.haas7[0].split(" ")[0]);
  assert.equal(brief(Career.data().obj), GOLDEN.haas7[0].split(" ")[0], "start()'s write, deferred to the bundle");
  const saved = [...stored.values()].map((v) => JSON.parse(v)).find((v) => v && v.team === "haas");
  assert.ok(saved && saved.obj && brief(saved.obj) === GOLDEN.haas7[0].split(" ")[0], "and saved");
});

// Measured on deploy tip e6554b99, before the move.
const GOLDEN = {
  haas7: ["0:clean:0 0:finish:18 0:beatMate:0", "1:finish:18 1:beatMate:0 1:outQualMate:0", "2:clean:0 2:finish:18 2:beatMate:0",
    "3:finish:18 3:beatMate:0 3:outQualMate:0", "4:finish:18 4:beatMate:0 4:outQualMate:0", "5:finish:18 5:beatMate:0 5:outQualMate:0"],
  custom3: ["0:clean:0 0:finish:9 0:beatMate:0", "1:finish:9 1:beatMate:0 1:outQualMate:0", "2:clean:0 2:finish:9 2:beatMate:0",
    "3:beatMate:0 3:outQualMate:0 3:points:1", "4:beatMate:0 4:outQualMate:0 4:points:1", "5:beatMate:0 5:outQualMate:0 5:points:1"],
  mclaren11: ["0:outQualMate:0 0:points:1 0:clean:0", "1:finish:6 1:beatMate:0 1:outQualMate:0", "2:beatMate:0 2:outQualMate:0 2:points:1",
    "3:beatMate:0 3:outQualMate:0 3:points:1", "4:clean:0 4:finish:6 4:beatMate:0", "5:clean:0 5:finish:6 5:beatMate:0"],
  met: [true, false, false, false, true, false, true, false, true, false, true, false, true, false],
  savedObj: '{"round":0,"type":"outQualMate","value":0,"done":null}',
  settle: '{"pick":1,"obj":true,"money":3377,"rep":58.3}',
};
