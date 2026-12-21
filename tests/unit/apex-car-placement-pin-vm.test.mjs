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
const PIN = {
  "jump(undefined)": "856f6e71e52f42f9",
  "park(undefined)": "a5be8d59e190d613",
  "aiPlace(undefined)": "ed6054c228366776",
  "reset(undefined)": "8b36dc3959fdb472",
  "cinematic(undefined)": "4f503397339b95bb",
  "jump(-0.25)": "91ee387ef7b9a22a",
  "park(-0.25)": "2fa793a2882ecd35",
  "aiPlace(-0.25)": "2c3fd63d693410a5",
  "reset(-0.25)": "1375a3142f522468",
  "cinematic(-0.25)": "5949a699367f8fe1",
  "jump(0)": "856f6e71e52f42f9",
  "park(0)": "a5be8d59e190d613",
  "aiPlace(0)": "ed6054c228366776",
  "reset(0)": "af28950af31fe65b",
  "cinematic(0)": "0c46b7f7f99555cf",
  "jump(0.5)": "5cef316593c2946c",
  "park(0.5)": "bdb1785b21130e9d",
  "aiPlace(0.5)": "4b6eb3aa3b88d0e1",
  "reset(0.5)": "c007a3ab0b6009a0",
  "cinematic(0.5)": "26fbefc2bb5d3616",
  "jump(1.25)": "09ae6f08b0efeb45",
  "park(1.25)": "5bb638c1fd04934b",
  "aiPlace(1.25)": "882cadab8f923580",
  "reset(1.25)": "d1e7be5169b273e4",
  "cinematic(1.25)": "5c6b15ecadcb7439",
  "pair()": "2d116522434b0192",
  "pair(0.6,50)": "ac73ab086f28edcc",
  "jam()": "8a644f5873f5c9e2",
  "jam(3)": "3e6db25f2c6f728c",
  "rival(12,1.5)": "5c6a822274250e03",
  "rival()": "8df2a3b3013affc2",
  "rivals": "1a3d5c78ea6e6874"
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
