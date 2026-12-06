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
const GOLDEN = {
  "bahrain:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":324,"tyrePace":75600,"trailYieldEase":1130,"letPassEase":0,"squeezeEase":93,"towGain":30503,"queueFloor":18697,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"667713016bac7520d30a6f17","mistakeGatherMul":"b19bbbd45e600a2f9dc3ce52","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"b695dd643d86d99b25f0995b","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"4530d91e14f29b00d9a1427a","towGain":"a10a7ee3b88ba518665671f3","queueFloor":"d841011e85f0a984cafb6293","paceSample":"e35aa65df7a07ad69190f442","car":"d426a325e42ad907b71d72fd"}},
  "bahrain:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":85,"tyrePace":0,"trailYieldEase":3236,"letPassEase":0,"squeezeEase":72,"towGain":31798,"queueFloor":19998,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"1e792602d4ceb43e98bd596b","mistakeGatherMul":"b2a0c2fa799a371af8589a48","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"125061f6cd444c01e8bfac5d","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"030a9ad46b5638f825551a8f","towGain":"b1baede9e0ed053f586ba75f","queueFloor":"1e1a62d79ab4f95b2eb57e31","paceSample":"82cf8052cd69e385bbd5a5e4","car":"8e4aefdf114116d72d1f47a2"}},
  "monza:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":75600,"trailYieldEase":6615,"letPassEase":0,"squeezeEase":30,"towGain":37009,"queueFloor":20961,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"6c8d8eb35f720a3688007f75","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"06c50d7f40e46caa80692dd6","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"b4b3ae535d61b899141213e3","towGain":"0a67817e5307bd342650cd45","queueFloor":"d3cd590e7b5b4400b1df977f","paceSample":"0a4bbd33fcd61eb216c4e5b5","car":"c61aa0376fc718ddb31487ba"}},
  "monza:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":0,"trailYieldEase":3520,"letPassEase":0,"squeezeEase":64,"towGain":36037,"queueFloor":17623,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"daa7485012c27d5dbe434417","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"66a43820eb84f506fcad322c","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"15bda38692f8760a58fdc43d","towGain":"a6048d73a2150801d7ee9d7e","queueFloor":"e034ed7c24978e400a2c6a09","paceSample":"64313d77b4829cc14237fc0d","car":"0afe7dbf605da2165d1e9c43"}},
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
  const g = await createGame({ track, carMeshes: false, onEval, storage: { difficulty: "hard", tyreWear: seed === 1 ? "off" : "real", raceGrid: null } });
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
