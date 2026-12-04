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
const PIN = {
  "jump(undefined)": "00a144c35921d3cc",
  "park(undefined)": "9871dc58ed8fc34c",
  "aiPlace(undefined)": "8eab0bd611111a88",
  "reset(undefined)": "a9330b3062bc7706",
  "cinematic(undefined)": "9ad44c5b2abee14a",
  "jump(-0.25)": "37deb82b6c03f176",
  "park(-0.25)": "67465ea487a5449c",
  "aiPlace(-0.25)": "6a7be24f7b8c872c",
  "reset(-0.25)": "54f6cdd37257a46c",
  "cinematic(-0.25)": "42e9fd3073904c18",
  "jump(0)": "00a144c35921d3cc",
  "park(0)": "9871dc58ed8fc34c",
  "aiPlace(0)": "8eab0bd611111a88",
  "reset(0)": "a9330b3062bc7706",
  "cinematic(0)": "177e5f2c849ea2ee",
  "jump(0.5)": "1ef06d848fa63021",
  "park(0.5)": "ffb742603d24b768",
  "aiPlace(0.5)": "b8e3fd7a33624061",
  "reset(0.5)": "66010d8437595070",
  "cinematic(0.5)": "202931af8142b25d",
  "jump(1.25)": "ca239a4e3c88cc67",
  "park(1.25)": "4d00fa8023756638",
  "aiPlace(1.25)": "0ac294a9d32fdd36",
  "reset(1.25)": "74383eda1c7e3bbf",
  "cinematic(1.25)": "d537b14d07a922d0",
  "pair()": "23178c08ba50891e",
  "pair(0.6,50)": "2b8d2b2f64ae23b6",
  "jam()": "6049cfae0f5831f7",
  "jam(3)": "7d3b989e2295c2e2",
  "rival(12,1.5)": "d30a5b0cf7b8d541",
  "rival()": "17c26deb652e40dd",
  "rivals": "314458217e4e0c53"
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
