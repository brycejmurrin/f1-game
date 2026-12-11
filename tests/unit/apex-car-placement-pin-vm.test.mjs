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
const PIN = {
  "jump(undefined)": "ddf7c3f2453cc434",
  "park(undefined)": "46a7be33412e5c72",
  "aiPlace(undefined)": "cfb66664acc2ad23",
  "reset(undefined)": "0789a76f50ed2f6c",
  "cinematic(undefined)": "e76504289359091b",
  "jump(-0.25)": "46e0d5a5f815b81a",
  "park(-0.25)": "ee1e2a578acbf4f2",
  "aiPlace(-0.25)": "8a024e898e9b85d0",
  "reset(-0.25)": "65b8b602a71d2cf6",
  "cinematic(-0.25)": "62bb1b1706a99668",
  "jump(0)": "ddf7c3f2453cc434",
  "park(0)": "46a7be33412e5c72",
  "aiPlace(0)": "cfb66664acc2ad23",
  "reset(0)": "38f2334ccfcefc79",
  "cinematic(0)": "057278d07e9a5c02",
  "jump(0.5)": "c5c22fb0b8ac0807",
  "park(0.5)": "b375e68f9aef00c2",
  "aiPlace(0.5)": "b8f24b25aa98754a",
  "reset(0.5)": "a03da52282be09b7",
  "cinematic(0.5)": "d9788587ad233aee",
  "jump(1.25)": "eedf35e5f0fa6ec1",
  "park(1.25)": "f3d6f23f57c5e8ff",
  "aiPlace(1.25)": "e5d49f1806ffa3be",
  "reset(1.25)": "34fca7f43e614159",
  "cinematic(1.25)": "a216d83c397f805f",
  "pair()": "eb8c756ecc147890",
  "pair(0.6,50)": "d1f67dda28a7a2cc",
  "jam()": "21f2cdeb3226f943",
  "jam(3)": "926ce1bbb829d661",
  "rival(12,1.5)": "e5ef021cc51328c8",
  "rival()": "9981f3bb0c0d1d85",
  "rivals": "04cba4b30ff8daa2"
};

test("car-placement hooks: every car's placement and the return value match the pre-carve pin", async () => {
  const g = await createGame({ track: "monza" });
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
  const g = await createGame({ track: "monza" });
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
