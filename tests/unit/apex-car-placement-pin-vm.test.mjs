/* apex-car-placement-pin-vm.test.mjs — characterization pin for js/agent/apex.js car placement (#6502).
 * jump / park / aiPlace / reset / cinematic / pair / jam / rival / rivals each run from the same
 * seeded reset; every car's placement fields plus the hook's return value are digested. The digests were
 * recorded on the tree BEFORE the carve (700f50c8), so a helper extraction that changes any
 * car's s/prog/x/xVis/vLat/launchOn — or a frac normalisation (undefined, −0.25, 0, 0.5, 1.25) — fails here.
 * Re-record ONLY for an intended behaviour change: APEX_PIN_PRINT=1 node --test <this file>. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const FRACS = [undefined, -0.25, 0, 0.5, 1.25];
const FIELDS = ["s", "prog", "x", "xVis", "vLat", "launchOn", "speed", "lap", "finished", "_prevS", "px", "pz", "head", "rescueT"];
const r6 = (v) => typeof v === "number" ? (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : String(v)) : v;
const round = (v) => JSON.parse(JSON.stringify(v, (_k, x) => r6(x)));

const SCENARIOS = {};
for (const f of FRACS) {
  const k = String(f);
  SCENARIOS[`jump(${k})`] = (A) => A.jump(f, 40, 1.2);
  SCENARIOS[`park(${k})`] = (A) => A.park(f);
  SCENARIOS[`aiPlace(${k})`] = (A) => A.aiPlace(3, f, 40, 0.5);
  SCENARIOS[`reset(${k})`] = (A) => A.reset(f, 30, 0.4, 42);
  SCENARIOS[`cinematic(${k})`] = (A) => { const r = A.cinematic(f); return r && { eye: r.eye, target: r.target, k: r.k }; };
}
SCENARIOS["pair()"] = (A) => A.pair();
SCENARIOS["pair(0.6,50)"] = (A) => A.pair(0.6, 50);
SCENARIOS["jam()"] = (A) => A.jam();
SCENARIOS["jam(3)"] = (A) => A.jam(3);
SCENARIOS["rival(12,1.5)"] = (A) => A.rival(12, 1.5);
SCENARIOS["rival()"] = (A) => A.rival();
SCENARIOS["rivals"] = (A) => A.rivals([{ dProg: 8, dx: -1 }, { dProg: -6, dx: 1.5, speed: 20 }, {}]);

// sha256(JSON)[0:16] per scenario, recorded on 700f50c8 (pre-carve); re-recorded for #6481 (the kerb cut fades
// in below vStd 10, so the from-rest pre-roll field moves; the reset(*) rows are unchanged); re-recorded on top for
// #6568 (Bryce #6565: HARD corners at the player's envelope, DIFF.hard.corner 1.072, + ERS defend floor 0.12 move
// the AI field in the same pre-roll; the reset(*) rows are unchanged again); re-recorded for #6575 (a chaser past 0.25 s no longer drops laneClr, so the AI field moves in the pre-roll); re-recorded for #7155 (wall and side-rub scrubs scale with PACE, so the pre-roll field moves; the reset(*) rows are unchanged); re-recorded for #7798 (clear-air lane homing moves the pre-roll field; the reset(*) rows are unchanged again).
// Re-recorded on the sync of #8151 (Bryce pick A, DOWNFORCE 1.3, c7334290176) onto f73f2079 (APEX_PIN_PRINT=1): the pre-roll field moves with the cornering pace.
// Re-recorded for #8151 39a1c712 (an AI car no longer yields to the car alongside it while that car queues on it): the pre-roll field moves; the reset(*) rows are unchanged.
// Re-recorded for #8470 (Bryce pick A, c7393057657: pathK through linked fast esses + the lag-aware on-line test): the
// pre-roll field moves (APEX_PIN_PRINT=1); the reset(*) rows are unchanged.
// Re-recorded for #7930 m11r3 (a pull-aside waits for a corridor plan scored for the current blocker): the pre-roll
// field moves (APEX_PIN_PRINT=1); the reset(*) rows are unchanged.
// Re-recorded for #9748 (APEX_PIN_PRINT=1): waiting for the standing-start reaction changes the
// 30-second pre-roll field. The hook inputs, returned values, and placement fields remain covered.
// Re-recorded for #11753 (reset() starts the player on lap 1 so prog === (lap-1)*total + s): an un-hashed field
// diff of every scenario moves ONLY `lap` (the player, and rival()/rivals() cars that copy it); s/prog/x/return unchanged.
// Re-recorded for #12433 (PR #12675): an AI car in a wake loses grip off its wings only (PlayerForces.wakeAeroGrip), not off its whole grip; clear air is bit-identical (DirtyAir.mul returns 1, the old expression runs), so the field moves only through cars inside a wake (APEX_PIN_PRINT=1): every row moves, the 30 s pre-roll field included.
// Re-recorded for #14132 (grip 22/1.3 -> 18.25/1.88, APEX_PIN_PRINT=1): the pre-roll field moves with the cornering
// grip. An un-hashed diff of reset(*) moves no car field, only insights.distance (metres rolled in the pre-roll).
// Re-recorded 2026-12-21 for #14113 (PR #14335): an AI car passes a crawling car on the side with room. One hazard side
// of 71 flips in the 30 s pre-roll (25.32 s), so the pre-roll field moves (APEX_PIN_PRINT=1); the reset(*) rows are unchanged.
// Re-recorded for the #14132 AI retune (the on-line rule for a car that crossed the line, AI_WING_GRIP 0.08): the pre-roll field moves.
// Re-recorded for #14966 (APEX_PIN_PRINT=1): the AI traffic cap holds through X-mode, so the 30-step moving field differs.
const PIN = {
  "jump(undefined)": "730b87164763e498",
  "park(undefined)": "3ef33306f8c6f7fd",
  "aiPlace(undefined)": "e700ac102f87cf14",
  "reset(undefined)": "3014e3773c2e9b5d",
  "cinematic(undefined)": "216745bd96fd36b8",
  "jump(-0.25)": "2ea0780a6f342743",
  "park(-0.25)": "9d5706bd29af220f",
  "aiPlace(-0.25)": "bb645207dfab34ea",
  "reset(-0.25)": "27a1e489d5a537a7",
  "cinematic(-0.25)": "7c7a0beff455b788",
  "jump(0)": "730b87164763e498",
  "park(0)": "3ef33306f8c6f7fd",
  "aiPlace(0)": "e700ac102f87cf14",
  "reset(0)": "e1f4be2611fbd250",
  "cinematic(0)": "6332a4c127f2ce12",
  "jump(0.5)": "e3ebf1d9fbdf45a3",
  "park(0.5)": "5cb565f9a1d94d39",
  "aiPlace(0.5)": "4289a562cf0513fe",
  "reset(0.5)": "8b3e8dde8fa58a79",
  "cinematic(0.5)": "fc9aff4eabb95e50",
  "jump(1.25)": "b90724da7d563bc7",
  "park(1.25)": "cddbc242d2ddae3f",
  "aiPlace(1.25)": "79c12faa061d2116",
  "reset(1.25)": "b9bf7aca2a3ec4e1",
  "cinematic(1.25)": "b3083df4170a09a0",
  "pair()": "206ea33def060485",
  "pair(0.6,50)": "eed7e88822973304",
  "jam()": "6fc11b3c6a08cbf0",
  "jam(3)": "07e8b8858852e790",
  "rival(12,1.5)": "a8bf631a6a782ccd",
  "rival()": "6c92120ecf11a7fc",
  "rivals": "36e884fbd9c2969f"
};

test("car-placement hooks: every car's placement and the return value match the pre-carve pin", async () => {
  const g = await createGame({ pinCircuits: ["monza"], track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    A.headless(true);
    const got = {};
    for (const [name, run] of Object.entries(SCENARIOS)) {
      A.reset(0.1, 0, 0, 42); A.step(30);   // a moving field, the same for every scenario
      G.agentCtl.freeze(false);
      const ret = run(A);
      const cars = G.cars.map((c) => FIELDS.map((f) => c[f]));
      got[name] = createHash("sha256").update(JSON.stringify(round({ ret, cars }))).digest("hex").slice(0, 16);
    }
    if (process.env.APEX_PIN_PRINT) { console.log(JSON.stringify(got, null, 2)); return; }
    assert.deepEqual(got, PIN);
  } finally { g.close(); }
});

// #10714: park() refused a bad frac only inside jump(), after the field was shoved 600 m back, the lights
// cleared and the scene frozen. A non-finite or string frac must now leave every car and the controller alone.
test("park(NaN) and park(\"0.5\") refuse before touching the field, the lights or the freeze", async () => {
  const g = await createGame({ pinCircuits: ["monza"], track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    A.headless(true);
    A.reset(0.1, 0, 0, 42); A.step(30);
    G.agentCtl.freeze(false);
    const calls = [];
    const park = G.agentCtl.park, freeze = G.agentCtl.freeze;
    G.agentCtl.park = (...a) => { calls.push("park"); return park.apply(G.agentCtl, a); };
    G.agentCtl.freeze = (...a) => { calls.push("freeze"); return freeze.apply(G.agentCtl, a); };
    try {
      for (const bad of [NaN, "0.5", Infinity]) {
        const before = G.cars.map((c) => [c.s, c.speed, c.prog]);
        assert.equal(A.park(bad), false, `park(${String(bad)})`);
        assert.equal(A.park(0.5, NaN), false, "park(0.5, NaN)");
        assert.deepEqual(G.cars.map((c) => [c.s, c.speed, c.prog]), before, `park(${String(bad)}) moved a car`);
      }
      assert.deepEqual(calls, [], "agentCtl.park / freeze ran for a refused frac");
    } finally { G.agentCtl.park = park; G.agentCtl.freeze = freeze; }
  } finally { g.close(); }
});
