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
// Re-recorded for #7922 m3 (AI brake harvest follows its brakeLvl, so AI energy moves the pre-roll field; APEX_PIN_PRINT=1).
const PIN = {
  "jump(undefined)": "3ca86219b4afd8ea",
  "park(undefined)": "05c2710c64b53167",
  "aiPlace(undefined)": "baacc5351e7b9a83",
  "reset(undefined)": "a9330b3062bc7706",
  "cinematic(undefined)": "e54b089e1cd16aeb",
  "jump(-0.25)": "b3ad4c83e79b5279",
  "park(-0.25)": "880800f66bc08f65",
  "aiPlace(-0.25)": "2e45445a75be6acd",
  "reset(-0.25)": "54f6cdd37257a46c",
  "cinematic(-0.25)": "084b18e91269243f",
  "jump(0)": "3ca86219b4afd8ea",
  "park(0)": "05c2710c64b53167",
  "aiPlace(0)": "baacc5351e7b9a83",
  "reset(0)": "a9330b3062bc7706",
  "cinematic(0)": "4d8c72df37dfb4ff",
  "jump(0.5)": "963a448d06fca3ef",
  "park(0.5)": "caaa4ad82630895d",
  "aiPlace(0.5)": "82677f6d7cb2119b",
  "reset(0.5)": "66010d8437595070",
  "cinematic(0.5)": "206af5bc25821bd8",
  "jump(1.25)": "f7e5da5dc423ff1e",
  "park(1.25)": "33432d88f82b0005",
  "aiPlace(1.25)": "e92954a124016f9c",
  "reset(1.25)": "74383eda1c7e3bbf",
  "cinematic(1.25)": "230faed37fbcbeda",
  "pair()": "6f2476f12c2f7ff9",
  "pair(0.6,50)": "e1e7e6286f71cab5",
  "jam()": "e48b1cf0a65d2fb6",
  "jam(3)": "9684ab11f9c98399",
  "rival(12,1.5)": "164bca9733ad62b5",
  "rival()": "2c87ce9a5fff0437",
  "rivals": "ea30ecc1e100a619"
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
