/* fixed-step-snapshot-vm.test.mjs — a multi-step frame interpolates from the pose one step back.
 *
 * tickBody (js/game.js) snapshots each car's render anchors (rPrevS/X/Px/Pz/YawVis/Head)
 * before the LAST fixed step of a frame only (#9052 member 2): every reader is
 * render-time, so the snapshots before earlier sub-steps were overwritten unread.
 *
 * THE CHECK. Two identical games run the same frames. Game A ends on one 50 ms frame
 * (three 1/60 s steps); game B ends on three 1/60 s frames (one step each). Same sim
 * time, same steps, so the same pose — and A's anchors must be B's: the pose before
 * the final step, not the pose before the first. Render interpolates between
 * those anchors and the stepped pose, so equal anchors and poses draw the same car.
 *
 * Run: node --test tests/unit/fixed-step-snapshot-vm.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const games = [];
after(() => { for (const g of games) if (g && g.close) g.close(); });

const KEYS = ["s", "x", "px", "pz", "head", "yawVis", "rPrevS", "rPrevX", "rPrevPx", "rPrevPz", "rPrevHead", "rPrevYawVis"];

async function run(tail) {
  const g = await createGame({ track: "monza" });
  games.push(g);
  await g.race("monza");
  g.apex.reset(0.02, 55, 0, 42);   // one seed, one grid: both games start from the same state
  g.apex.setInput({ throttle: true });
  // Sync frame: a far stamp clamps to 1/4 s, five capped steps in both games. The bank's
  // sub-step remainder still differs (race() ran on the wall clock), so whole-step frames
  // keep the step count equal and the render alpha is left out of the comparison.
  const step = 1000 / 60;
  let now = 1e9;
  g.pumpFrame(now);
  for (let i = 0; i < 120; i++) { now += step; g.pumpFrame(now); }
  for (const ms of tail) { now += ms; g.pumpFrame(now); }
  const out = {};
  for (const c of g.G.cars) for (const k of KEYS) out[c.code + "." + k] = c[k];   // every car interpolates
  return out;
}

test("a three-step frame leaves the same render anchors as three one-step frames", async () => {
  const a = await run([3000 / 60]);
  const b = await run([1000 / 60, 1000 / 60, 1000 / 60]);
  const code = Object.keys(a)[0].split(".")[0];
  assert.ok(a[code + ".s"] !== a[code + ".rPrevS"], "the probe needs a moving car");
  assert.deepEqual(a, b);
});
