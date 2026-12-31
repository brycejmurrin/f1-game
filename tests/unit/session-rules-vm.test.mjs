/* session-rules-vm.test.mjs — PIN (#7930 member 1, #7506 phase 1): which sessions the two-compound rule
 * (FIA 2026 SR B6.3.6) covers, read three ways in the real game in the Node VM (tools/lib/game-vm.cjs):
 *   planned  = pits.twoCompoundApplies()  (PitLane: what the AI planner and the engineer use)
 *   warned   = pits.compoundDue(player)   (the engineer's warning, one compound run, the last lap)
 *   enforced = endRace's verdict: a finished player on one dry compound is disqualified
 * Today the three agree on every row below. The flags are the ones game.js combines by hand (G.practice, G.duel,
 * G.seasonMode, G.session, SeasonCal.stage); #7506 phase 2 (SessionKind) must leave this table byte-identical.
 * Not covered (named, not skipped silently): VS FRIEND recording — endRace's `!netPlay.active()` term cannot be
 * flipped from a VM, and `planned` never reads netPlay; quali and time trial never reach the race settlement, so
 * only `planned` is pinned for them (a time trial is practice, so it reads false).
 * Run: node --test tests/unit/session-rules-vm.test.mjs   (~25 s, one boot)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza", carMeshes: false, storage: { tyreWear: "real" } }); });
after(() => { if (g) g.close(); });

const STAGE = (v) => vm.runInContext(`SeasonCal.stage = () => ${JSON.stringify(v)}`, g.ctx, { filename: "session-rules-vm:snippet" });

// kind -> how the flags are set. `settles`: the row goes through endRace.
const KINDS = [
  { kind: "race",   set: () => {}, settles: true },
  { kind: "sprint", set: (G) => { G.seasonMode = true; STAGE("sprint"); }, settles: true },
  { kind: "season", set: (G) => { G.seasonMode = true; }, settles: true },
  { kind: "practice", set: (G) => { G.practice = true; }, settles: true },
  { kind: "duel",   set: (G) => { G.duel = true; }, settles: true },
  { kind: "tt",     set: (G) => { G.timeTrial = true; }, settles: false },
  { kind: "quali",  set: (G) => { G.session = "quali"; }, settles: false },
];
// planned / warned / enforced — the recorded truth on the tip.
const GOLDEN = {
  race:     { planned: true,  warned: true,  enforced: true },
  sprint:   { planned: false, warned: false, enforced: false },
  season:   { planned: true,  warned: true,  enforced: true },
  practice: { planned: false, warned: false, enforced: false },
  duel:     { planned: false, warned: false, enforced: false },
  tt:       { planned: false },
  quali:    { planned: true },
};

async function row({ set, settles }) {
  await g.race("monza", "day", "dry", { laps: 10 });
  const { G } = g;
  G.practice = false; G.duel = false; G.seasonMode = false; G.session = "race"; STAGE("race");
  set(G);
  const out = { planned: G.pits.twoCompoundApplies() };
  if (!settles) return out;
  const P = G.player;
  P.lap = G.lapsTarget; P.tyreLog = [{ code: "M", lap: 0 }];
  out.warned = G.pits.compoundDue(P);
  P.finished = true; P.finishT = 100; P.compoundShortAtFinish = true;
  try { G.endRace(); } catch { /* buildResults' season stubs throw AFTER the classification this reads */ }
  out.enforced = P.dsq === "one dry compound";
  return out;
}

for (const k of KINDS) {
  test(`two-compound rule, ${k.kind}: planned / warned / enforced as recorded`, async () => {
    const got = await row(k);
    assert.deepEqual(got, GOLDEN[k.kind]);
  });
}

test("the planner and endRace agree on every session that settles", () => {
  for (const k of KINDS.filter((x) => x.settles)) {
    const r = GOLDEN[k.kind];
    assert.equal(r.planned, r.enforced, `${k.kind}: planned ${r.planned} vs enforced ${r.enforced}`);
    assert.equal(r.planned, r.warned, `${k.kind}: planned ${r.planned} vs warned ${r.warned}`);
  }
});

// #16068 T3: a car a lap down is flagged at its first crossing after the leader's, so the compound
// warning counts the LEADER's laps to the flag (its own count kept the warning silent until far too late).
test("a lapped player's compound warning counts the leader's laps to the flag", async () => {
  await g.race("monza", "day", "dry", { laps: 40 });
  const { G } = g, P = G.player, lead = G.cars.find((c) => c !== P), len = G.track.total;
  G.ranked.length = 0; G.ranked.push(lead, P);   // empty before the start: put a rival first
  G.practice = false; G.duel = false; G.seasonMode = false; G.session = "race"; STAGE("race");
  P.finished = false; P.tyreLog = [{ code: "M", lap: 0 }];
  lead.lap = 20; lead.prog = len * 20; P.lap = 20; P.prog = len * 20 - 50;   // lead lap: own count, 21 owed
  assert.equal(G.pits.compoundDue(P), false);
  lead.lap = 39; lead.prog = len * 39; P.lap = 20; P.prog = len * 20;        // a lap down: 2 owed
  assert.equal(G.pits.compoundDue(P), true);
});
