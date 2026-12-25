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
// Re-recorded for #14966 (APEX_PRINT_GOLDEN=1): an AI car's traffic cap (queue, commit-or-yield, squeeze) is re-applied after the X-mode gain, so a
// capped follower with its flap open no longer runs up to 10.5 % over the cap: all 4 seeds move.
const GOLDEN = {
  "bahrain:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":432,"tyrePace":75600,"trailYieldEase":5312,"letPassEase":0,"squeezeEase":4,"towGain":28604,"queueFloor":19506,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"bf845bfec7ca057894467636","mistakeGatherMul":"939f00b349e375c331f8711c","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"af1fcfa43cd3ec7cb6dd605d","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"ca85c7e412cbab69d1ba2d91","towGain":"880dab604a5301a68c2f2b11","queueFloor":"4f85caad3984ede33e430a5e","paceSample":"4420779179ac43ab0d0c9760","car":"8df03f295fed2ee84658a59d"}},
  "bahrain:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":25,"tyrePace":0,"trailYieldEase":2885,"letPassEase":0,"squeezeEase":75,"towGain":30615,"queueFloor":20404,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"16080959753f6b954db86f98","mistakeGatherMul":"851255a220374526a97c0564","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"652a11aba261b8ab0530e7ae","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"44144dbaef32b3c4ca46349a","towGain":"aa04a3a651f50fe5e2494a5c","queueFloor":"ef24ebedfe3624320fad002d","paceSample":"5ae7cdc635c0f0d5f8731d52","car":"44986e865c88426ed7212856"}},
  "monza:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":324,"tyrePace":75600,"trailYieldEase":4261,"letPassEase":0,"squeezeEase":16,"towGain":34682,"queueFloor":19757,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"474cc5fc839961b6ec25cf3c","mistakeGatherMul":"b19bbbd45e600a2f9dc3ce52","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"448694f6da7aa9b6fe97f84c","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"82af3034d3f5a7f8e2fcd713","towGain":"7fc92097d64c30a18e8ea63b","queueFloor":"6e0c2141fb3d2082d22ecaa1","paceSample":"2533897c69b9bbf20a6d1194","car":"5445adea8f8264a7027c2b17"}},
  "monza:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":324,"tyrePace":0,"trailYieldEase":587,"letPassEase":0,"squeezeEase":34,"towGain":35978,"queueFloor":18449,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"bb6710963942f802b5a40120","mistakeGatherMul":"b19bbbd45e600a2f9dc3ce52","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"ca5aa11f8c1d7358bf028b9f","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"7f33cf8e52752e0c7a397490","towGain":"c7cdaaee7011dfd5cd94a0df","queueFloor":"fa8e75dc7b433b235af7f598","paceSample":"43e9afbba5806f576ee192e0","car":"4064f54014e62567f75517ea"}},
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
