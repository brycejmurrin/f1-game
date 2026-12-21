/* ai-vmax-stage-trace-vm.test.mjs — every AI vmax stage, per car per tick, byte-identical across the AiPace move (#7258).
 *
 * Member 1 of batch #7258 (decision 7244-1 B on #7148): the AI-only vmax stages in game.js updateCar /
 * updateCarBrakePlan move into the new AiPace module, and this pin proves the move changed no number. It was
 * captured on the tip BEFORE the move (3c41affc) and must pass there and on the branch with the same bytes.
 *
 * What it records, at full float precision, per AI car per 1/60 step on bahrain and monza, seeds 1-2:
 *   - each AiDrive stage multiplier/ease as game.js (or AiPace) calls it: pacePhase, trailStep,
 *     mistakeGatherMul, tyrePace, trailYieldEase, letPassEase, squeezeEase, towGain, queueFloor
 *     (spied in place on AiDrive, tyrePace on AiStrategy, so each stage's call order is pinned too);
 *   - the vmax every tick hands AiDrive.paceSample (the stamped stage output), c._vmaxNow and c._bandNow;
 *   - the car's speed, s and x (what the brake-plan stages feed).
 * Seed 1 runs TYRE WEAR off (the AiDrive.tyrePace curve), seed 2 runs it real (the shared wear model), so both
 * tyre-pace branches are pinned.
 * paceTrim is NOT spied: it is pure, so a later dedupe of its two calls per tick moves no vmax.
 * Each stream is hashed (sha256); a red names the stream that moved.
 * To re-capture after a DELIBERATE pace change: APEX_PRINT_GOLDEN=1 node --test tests/unit/ai-vmax-stage-trace-vm.test.mjs
 *
 * Run: node --test tests/unit/ai-vmax-stage-trace-vm.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const CASES = [["bahrain", 1], ["bahrain", 2], ["monza", 1], ["monza", 2]];
const FRAMES = 3600;   // 60 s of race: the launch, the band, the first corners, traffic and a mistake or two
const DT = 1 / 60;
const SPIED = ["pacePhase", "trailStep", "mistakeGatherMul", "tyrePace", "trailYieldEase", "letPassEase", "squeezeEase", "towGain", "queueFloor", "paceSample"];
// Where each stage lives: tyrePace is AiStrategy's, called directly since #7247 dropped AiDrive's forwarders.
const OWNER = { "js/physics/ai-drive.js": ["AiDrive", SPIED.filter((n) => n !== "tyrePace")], "js/physics/ai-strategy.js": ["AiStrategy", ["tyrePace"]] };

// Captured on 3c41affc (the tip before the move), 2026-11-27.
// Re-recorded for #7798: clear-air lane homing moves the AI field through the 60 s trace (every stream, all 4 seeds).
// Re-recorded again on the sync onto 1993f189aa (#8073 corridor snapshot, APEX_PRINT_GOLDEN=1). bahrain:2 held.
// bahrain:1 queueFloor 20230→20369, towGain 31840→31763. monza:1 queueFloor 19868→19877.
// monza:2 trailYieldEase 2490→2517, towGain 37847→37828, queueFloor 18718→18514. The streams those counts feed moved with them.
// Re-recorded on the sync of #8151 (Bryce pick A, DOWNFORCE 1.3, c7334290176) onto f73f2079 (APEX_PRINT_GOLDEN=1): all 4 seeds move with the cornering pace.
// Re-recorded for #8470 (Bryce pick A, c7393057657: pathK follows the line through linked fast esses + the lag-aware
// on-line test, APEX_PRINT_GOLDEN=1): all 4 seeds move — Ascari is in the monza trace, bahrain s 1.6-1.8 km is a linked esses.
// Re-recorded for #7930 m11r3 (a pull-aside waits for a corridor plan scored for the current blocker, APEX_PRINT_GOLDEN=1):
// bahrain:1, bahrain:2 and monza:1 move (tow, queue and the car stream). monza:2 held.
// Re-recorded for #9719: Bahrain's corrected banking changes its two traces. Both Monza controls hold.
// Re-recorded for #10881 (Bryce, 12:17 AM PT Dec 11, APEX_PRINT_GOLDEN=1): the sign-flip blend.
// bahrain:1 queueFloor 19986→19983, towGain 31530→31527. bahrain:2 queueFloor 21051→21057, towGain 32739→32737.
// Seed 1 also moves trailYieldEase, paceSample and the car stream. Seed 2 moves tow, queue, paceSample and the car stream.
// Both Monza controls held on CI at 6b34da40 and are not re-recorded.
// Re-recorded for #12433 (PR #12675): an AI car in a wake loses grip off its wings only (PlayerForces.wakeAeroGrip), not off its whole grip; clear air is bit-identical (DirtyAir.mul returns 1, the old expression runs), so the field moves only through cars inside a wake (APEX_PRINT_GOLDEN=1): all 4 seeds move (tow, queue, squeeze, trail-yield and the car stream).
// Re-recorded for #13751 (PR #13752, APEX_PRINT_GOLDEN=1): curated-turn kerbs (Monza gains one) move both Monza seeds; both Bahrain seeds held.
// Re-recorded for #13900 (orchestrator pick A, issue comment 7866326978, APEX_PRINT_GOLDEN=1): the brake look-ahead samples its
// ss from the absolute node, (node0+i)*dsN, not a += dsN chain, so a shifted window is bit-identical to a refill; the ulp-level
// sample change moves trailYieldEase, towGain, paceSample and the car stream on all 4 seeds. Every call count held.
const GOLDEN = {
  "bahrain:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":75600,"trailYieldEase":667,"letPassEase":0,"squeezeEase":39,"towGain":31454,"queueFloor":19711,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"2fb8568f30ff87553e2c9eb4","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"7e9336c1fb0d442fe83ea64b","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"ae5564d7f43b689b565d7541","towGain":"edf990ebad5284b14ebf1c90","queueFloor":"303645d2fff27437281064ef","paceSample":"f94261bae63ec199a6d7e1ad","car":"17dbffef870b56f0df8f945a"}},
  "bahrain:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":87,"tyrePace":0,"trailYieldEase":2626,"letPassEase":0,"squeezeEase":81,"towGain":32325,"queueFloor":22143,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"484d5d66246ece2124b1f4cf","mistakeGatherMul":"4420c9e99469caa4bc48143f","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"ee0fa06a05d857bee0adc6ed","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"cc39cc9b3e9e16146ba06193","towGain":"149cfeb57da92a26ac02d1a2","queueFloor":"cdd7ad692cb35fb0a852628e","paceSample":"0034f1b8d55e5a7f77beee05","car":"ebeb8c8dbdeb6d90f02527a5"}},
  "monza:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":75600,"trailYieldEase":6960,"letPassEase":0,"squeezeEase":30,"towGain":37270,"queueFloor":20700,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"8edf8673c3d906c2c5b9b90d","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"1818652526d2bb36bc77d4c2","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"b4b3ae535d61b899141213e3","towGain":"b13c3b548dda74e7fc326339","queueFloor":"dcf5e5f6d59fefbdbfe6ed39","paceSample":"b3683d4717854da6a6a231f5","car":"dcbcc0e6005bb943bf3253a4"}},
  "monza:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":324,"tyrePace":0,"trailYieldEase":3250,"letPassEase":0,"squeezeEase":59,"towGain":35140,"queueFloor":17505,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"31583eb297ab5957b316d71a","mistakeGatherMul":"b19bbbd45e600a2f9dc3ce52","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"000404601b382a0cbf351195","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"f7a477a90e00115b7b530c98","towGain":"e37287246a5734a6c41fa9ab","queueFloor":"67c4938c751f5206a6105d38","paceSample":"5adcf6cd2e76194426c328db","car":"fd4faa1038d8bbc6520531b2"}},
};

const num = (v) => (typeof v === "number" ? (Object.is(v, -0) ? "-0" : String(v)) : typeof v === "boolean" ? (v ? "T" : "F") : v == null ? "_" : "o");

async function trace(track, seed) {
  const streams = Object.fromEntries([...SPIED, "car"].map((k) => [k, crypto.createHash("sha256")]));
  const counts = Object.fromEntries([...SPIED, "car"].map((k) => [k, 0]));
  let live = false;
  const onEval = (f, ctx) => {
    const own = OWNER[f];
    if (!own) return;
    const mod = ctx[own[0]];   // game-vm evals top-level const as var, so a module global is a context property
    // A frozen module (AiStrategy) cannot take the wrapper: rebind its global to a copy (game-vm turns top-level const into var).
    const A = Object.isFrozen(mod) ? (ctx[own[0]] = Object.assign({}, mod)) : mod;
    for (const name of own[1]) {
      const orig = A[name];
      assert.equal(typeof orig, "function", own[0] + "." + name);
      A[name] = function () {
        const r = orig.apply(this, arguments);
        if (live) {
          // paceSample's vmax is argument 3 (ref, node, c, vmax, clean, dt); the rest log their numeric args and result.
          const args = []; for (let i = 0; i < arguments.length; i++) args.push(num(arguments[i]));
          streams[name].update(args.join(",") + "=" + num(r) + ";"); counts[name]++;
        }
        return r;
      };
    }
    if (A !== mod) Object.freeze(A);
  };
  const g = await createGame({ pinCircuits: ["monza"], track, carMeshes: false, onEval, storage: { difficulty: "hard", tyreWear: seed === 1 ? "off" : "real", raceGrid: null } });
  try {
    g.apex.seed(seed); await g.race(track, null, null, { laps: 3 });
    const player = g.G.cars.find((c) => c.isPlayer || c.human);
    g.aiOnly();
    const ai = g.G.cars.filter((c) => c !== player && !c.human);
    live = true;
    for (let fr = 0; fr < FRAMES; fr++) {
      g.step(1, DT);
      for (let i = 0; i < ai.length; i++) {
        const c = ai[i];
        streams.car.update(i + ":" + [c._vmaxNow, c._bandNow, c.speed, c.s, c.x].map(num).join(",") + ";"); counts.car++;
      }
    }
    live = false;
  } finally { g.close(); }
  const sha = Object.fromEntries(Object.entries(streams).map(([k, h]) => [k, h.digest("hex").slice(0, 24)]));
  return { counts, sha };
}

for (const [track, seed] of CASES) {
  test(`${track} seed ${seed}: every AI vmax stage is byte-identical to the pre-AiPace tip`, { timeout: 240_000 }, async () => {
    const t = await trace(track, seed);
    if (process.env.APEX_PRINT_GOLDEN) console.log("GOLDEN " + JSON.stringify([track + ":" + seed, t]));
    assert.ok(GOLDEN, "no golden trace captured");
    const want = GOLDEN[track + ":" + seed];
    assert.ok(want, "no golden for " + track + ":" + seed);
    assert.deepEqual(t.counts, want.counts, "a stage was called a different number of times");
    for (const k of Object.keys(want.sha)) assert.equal(t.sha[k], want.sha[k], `stream ${k} moved`);
  });
}
