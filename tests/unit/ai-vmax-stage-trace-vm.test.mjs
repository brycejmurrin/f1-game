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
// Re-recorded for #14132 (PR #14294, APEX_PRINT_GOLDEN=1): the grip split 22/1.3 -> 18.25/1.88 slows the field in slow corners,
// so all 4 seeds move. Reference Monza lap (AI alone, HARD) 112.25 -> 112.97 s. queueFloor bahrain:1 19711→20133,
// bahrain:2 22143→21853, monza:1 20700→20813, monza:2 17505→18713.
// Then again for the #14132 AI retune (same command): the on-line rule for a car that crossed the line, AI_WING_GRIP 0.08 and EASY 0.959 / 0.95.
const GOLDEN = {
  "bahrain:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":324,"tyrePace":75600,"trailYieldEase":3547,"letPassEase":0,"squeezeEase":63,"towGain":29661,"queueFloor":18695,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"020eb8d670d1210c5f490155","mistakeGatherMul":"b19bbbd45e600a2f9dc3ce52","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"df3038656823ac68ade020fe","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"9b3466e23b63ca7947cf37df","towGain":"1a69956f00c84489d18e088a","queueFloor":"5cb1b62c02e51d48b81cf3af","paceSample":"0746665d1f2982229480f5fd","car":"26964e891abe256cb343ea55"}},
  "bahrain:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":0,"tyrePace":0,"trailYieldEase":3113,"letPassEase":0,"squeezeEase":41,"towGain":32562,"queueFloor":23404,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"9d5252bcf03b170194b49099","mistakeGatherMul":"e3b0c44298fc1c149afbf4c8","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"cca1b5f11d84235ad6b6778e","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"8e7d116cffca9b4c02df2e39","towGain":"50e35c382a685ddbf2fa18c6","queueFloor":"a9c6c8c9c610d93d132cc0a2","paceSample":"b39c5fc0e9fe967fa3cfa451","car":"ba93e7de3e7ae0ecf4388bdb"}},
  "monza:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":75600,"trailYieldEase":1112,"letPassEase":0,"squeezeEase":22,"towGain":35867,"queueFloor":19169,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"de0aa4ffe09a19b1205152a3","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"3dc27bd43f69de903c9ea757","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"8840f6591182f5eda1c5a51f","towGain":"8bcf9fd543198cd1db63e848","queueFloor":"04a0a000bfa2189b0ee47d10","paceSample":"115efd74bd455a49a7dbb6ed","car":"bd22fa33f535d1c44a5c7fc0"}},
  "monza:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":0,"trailYieldEase":0,"letPassEase":0,"squeezeEase":36,"towGain":36147,"queueFloor":18679,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"41983a9dd30e8c934d7deaef","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"e3b0c44298fc1c149afbf4c8","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"0534597ade006c860b205e3b","towGain":"64b0025cd5f193d1fb4a38fa","queueFloor":"03ef23ad9b5c59bc562bc547","paceSample":"5675ca3bbc820afb0dd62a7f","car":"53d4bec416bf34da55cc8165"}},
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
