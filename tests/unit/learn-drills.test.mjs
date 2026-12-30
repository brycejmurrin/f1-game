/* learn-drills.test.mjs — LEARN drill start path: Beat the Steward (taper) must not
 * stamp a sector split until the car crosses that sector line on the current lap (#15661).
 *
 * Run: node --test tests/unit/learn-drills.test.mjs
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { bootDrill } from "../helpers/drill-boot.mjs";

let run;
after(() => run?.g?.close());

test("taper drill start records no sector split until a sector line is crossed", async () => {
  run = await bootDrill("taper");
  const { g, G } = run;
  assert.equal(G.state, "race");
  assert.ok(G.player, "the drill placed a player car");
  assert.ok(G.player.s > 0, "taper places the car past the start line");

  assert.equal(G.sectorIdx, 0, "START_M past the line is sector 1, not the grid's S3");
  assert.deepEqual([...G.sectorLast], [null, null, null], "no split at the rolling start");
  assert.deepEqual([...G.sectorBests], [Infinity, Infinity, Infinity], "no sector best at the rolling start");

  // The live bug painted S3 ★0.017 on the first race tick, before any sector line.
  for (let i = 0; i < 30; i++) g.apex.act({ throttle: true, brake: false, steer: 0 }, 1 / 60, 1);
  assert.deepEqual([...G.sectorLast], [null, null, null], "0.5 s into the lap still has no sector split");
  assert.deepEqual([...G.sectorBests], [Infinity, Infinity, Infinity], "0.5 s into the lap still has no sector best");
  assert.equal(G.sectorIdx, 0, "0.5 s down the straight is still sector 1");
});
