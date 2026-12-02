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
// the AI field in the same pre-roll; the reset(*) rows are unchanged again); re-recorded for #6575 (a chaser past 0.25 s no longer drops laneClr, so the AI field moves in the pre-roll); re-recorded for #7155 (wall and side-rub scrubs scale with PACE, so the pre-roll field moves; the reset(*) rows are unchanged).
const PIN = {
  "jump(undefined)": "0d581ac663592810",
  "park(undefined)": "4b7ffee1efe641c5",
  "aiPlace(undefined)": "8d4b1eb002caf019",
  "reset(undefined)": "a9330b3062bc7706",
  "cinematic(undefined)": "5809b249bb2d7821",
  "jump(-0.25)": "5660ef8b1be3d03b",
  "park(-0.25)": "d72fc5df593d9185",
  "aiPlace(-0.25)": "e1a70d596a62d051",
  "reset(-0.25)": "54f6cdd37257a46c",
  "cinematic(-0.25)": "a11c26f7da1e8e67",
  "jump(0)": "0d581ac663592810",
  "park(0)": "4b7ffee1efe641c5",
  "aiPlace(0)": "8d4b1eb002caf019",
  "reset(0)": "a9330b3062bc7706",
  "cinematic(0)": "2614cfec910842a5",
  "jump(0.5)": "6b9d023bbfc0607d",
  "park(0.5)": "8a1e8275271838a1",
  "aiPlace(0.5)": "b5a2cab4f9ff8710",
  "reset(0.5)": "66010d8437595070",
  "cinematic(0.5)": "f40de7e3a2ace638",
  "jump(1.25)": "f50a393ec9430aeb",
  "park(1.25)": "64f46c3dad562139",
  "aiPlace(1.25)": "2b20e37d77ab6611",
  "reset(1.25)": "74383eda1c7e3bbf",
  "cinematic(1.25)": "064d963b35b0fe95",
  "pair()": "731923463d81ca59",
  "pair(0.6,50)": "86e1264356f4b4eb",
  "jam()": "e0d4d83329f1f4a7",
  "jam(3)": "ec51df7601c823cf",
  "rival(12,1.5)": "baa4cff489aee0d9",
  "rival()": "1a36cc842eb9c19b",
  "rivals": "c29f5f7fcd742f25",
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
