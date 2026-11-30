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

// Captured on 3c41affc (the tip before the move), 2026-11-27; re-captured for #7671 (clear-air lane homing, a
// deliberate AI behaviour change: every stream moves with the field).
const GOLDEN = {
  "bahrain:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":75600,"trailYieldEase":143,"letPassEase":0,"squeezeEase":184,"towGain":31819,"queueFloor":19935,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"b790b967374b65868c338f24","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"67a156a64f7d844e4bcf529b","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"a70a24094a987ae4a7649c4e","towGain":"b700601da5febc8cccaaaa81","queueFloor":"4ee51e20b503db16ef23c01c","paceSample":"b330770034bd48aa36c41002","car":"80f6a697c22c8fd474e5b6f5"}},
  "bahrain:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":108,"tyrePace":0,"trailYieldEase":1905,"letPassEase":0,"squeezeEase":132,"towGain":30238,"queueFloor":20289,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"85ea04a6eba43e5fc912aefa","mistakeGatherMul":"17ec23a70ba2258a6b9b4539","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"1c18eb9602668762d3bbdd14","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"91e18fa7a088f369a7c63b14","towGain":"165a4d3cc7dc0a519103a009","queueFloor":"7990b95f57c0dc34963fd46d","paceSample":"c7b2dbf93da2bf1a2cd0124c","car":"cbf4389e1a85a813d633aa63"}},
  "monza:1": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":108,"tyrePace":75600,"trailYieldEase":5570,"letPassEase":0,"squeezeEase":44,"towGain":40134,"queueFloor":19691,"paceSample":75600,"car":75600},"sha":{"pacePhase":"0fdd42e2e179c5d881ccefb2","trailStep":"fbd24bab33a60afd850f0dbe","mistakeGatherMul":"17ec23a70ba2258a6b9b4539","tyrePace":"721a1c371d38279fa0b3af91","trailYieldEase":"f3014a3f284b8f406cfbdb00","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"f26ca389fb46d58fcd383302","towGain":"4995bf73d4993b1f96a65a10","queueFloor":"c98b0ff4464b4ef98ce0d5e4","paceSample":"d48b228021fe2901b98d8902","car":"4159b859934bf7141d79de2a"}},
  "monza:2": {"counts":{"pacePhase":75600,"trailStep":75600,"mistakeGatherMul":216,"tyrePace":0,"trailYieldEase":2197,"letPassEase":0,"squeezeEase":52,"towGain":36447,"queueFloor":19489,"paceSample":75600,"car":75600},"sha":{"pacePhase":"2fa2b17038cc6f1707d1c514","trailStep":"b8be0b1efa1d53cc2885cc92","mistakeGatherMul":"55923389c5318804b56bc136","tyrePace":"e3b0c44298fc1c149afbf4c8","trailYieldEase":"61e9579fb80fcbc722165040","letPassEase":"e3b0c44298fc1c149afbf4c8","squeezeEase":"15f5ac0dc1ae646b06806769","towGain":"6f5605618494ef62f3d45b29","queueFloor":"92718d479559cdc522d80e04","paceSample":"a55d8d10d14d20a8d1bc6a4a","car":"7db705a69a1c7b887648f1f5"}},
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
