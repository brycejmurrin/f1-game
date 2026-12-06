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
const PIN = {
  "jump(undefined)": "f8d3fb20acca1adc",
  "park(undefined)": "ad4162fba4499f9d",
  "aiPlace(undefined)": "3bea7af57c2c201e",
  "reset(undefined)": "a9330b3062bc7706",
  "cinematic(undefined)": "95bc5f3cfa6cc72b",
  "jump(-0.25)": "cb22408b2d36811b",
  "park(-0.25)": "ae50cdd635e198e8",
  "aiPlace(-0.25)": "4fddb276cf372ed2",
  "reset(-0.25)": "54f6cdd37257a46c",
  "cinematic(-0.25)": "7d173b6b0e075724",
  "jump(0)": "f8d3fb20acca1adc",
  "park(0)": "ad4162fba4499f9d",
  "aiPlace(0)": "3bea7af57c2c201e",
  "reset(0)": "a9330b3062bc7706",
  "cinematic(0)": "d6117d47074d50e6",
  "jump(0.5)": "70efd2359f6efcca",
  "park(0.5)": "a6d050397b59f66e",
  "aiPlace(0.5)": "79c2a2eff4d711ed",
  "reset(0.5)": "66010d8437595070",
  "cinematic(0.5)": "d7833bd26b88cbf2",
  "jump(1.25)": "f7b315bde3f0ee6b",
  "park(1.25)": "949116e00ae0220c",
  "aiPlace(1.25)": "6583dc8127e4534d",
  "reset(1.25)": "74383eda1c7e3bbf",
  "cinematic(1.25)": "65423da4c2b48ea3",
  "pair()": "cca2a9498d803515",
  "pair(0.6,50)": "c1ae7d5062ad9637",
  "jam()": "af76416b23419f65",
  "jam(3)": "b73ceb130fc197f8",
  "rival(12,1.5)": "dd469e3dec8823aa",
  "rival()": "daa7244f4c3595d7",
  "rivals": "9d5df7c2b05796bc"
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
