/* sim-drill-park.test.mjs — #8338 m7: a parked LEARN drill car holds its spot.
 *
 * SimDrill.place parks the player at PARK_X and a branch holds SimDrill.PARK (vsc.js's drive
 * returns that same object). Brake at a standstill is reverse, and the bicycle reads px/pz,
 * so a brake-held car whose world pose was still the grid's backs onto the road and the field
 * meets it. This branch must keep the player within 1 m of PARK_X with no rival contact.
 *
 * Run: node --test tests/unit/sim-drill-park.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const src = (p) => readFileSync(absSrc(p), "utf8");

const TRACK = "redbull";
const BRANCH_S = 12;
const PARK_X = 20;

/** One whole DrillFork branch from the placed world. Returns the player's drift, reverse and contacts. */
function runBranch(g, df, inputOpts) {
  const G = g.G, p = G.player;
  const job = df.branch(df.fork(), [], { seconds: BRANCH_S }, inputOpts);
  let maxDx = 0, minV = Infinity, contact = 0, ticks = 0;
  while (!df.step(job, 0)) {
    maxDx = Math.max(maxDx, Math.abs(p.x - PARK_X));
    minV = Math.min(minV, p.speed);
    if ((p.contactT || 0) > 0) contact++;
    ticks++;
  }
  return { maxDx, minV, contact, ticks, state: job.state, reason: job.result && job.result.reason };
}

test("a parked player holds PARK_X for a whole drill branch, with no rival contact", async () => {
  const g = await createGame({ track: TRACK, carMeshes: false });
  try {
    await g.race(TRACK, "day", "dry", { laps: 5 });
    g.apex.go();
    for (const p of ["js/race/drill-fork.js", "js/learn-drills/sim-drill.js"]) {
      vm.runInContext(src(p), g.ctx, { filename: absSrc(p) });
    }
    const G = g.G;
    const S = vm.runInContext("SimDrill", g.ctx);
    const DF = vm.runInContext("DrillFork", g.ctx).create(G);
    const you = G.cars.find((c) => c !== G.player);
    assert.ok(G.cars.length > 2, "a rival field is on the road");
    assert.deepEqual({ ...S.PARK }, { steer: 0, throttle: false, brake: false });

    S.place(G, you, { lap: 2, wear: 0.1, beforePitM: 300 });
    assert.equal(G.player.x, PARK_X);
    assert.equal(G.player.speed, 0);

    // The sim-drill default (input: PARK) and the VSC drive, which returns that same object.
    const held = runBranch(g, DF, { input: S.PARK });
    const driven = runBranch(g, DF, { drive: () => ({ step: () => S.PARK }) });
    for (const r of [held, driven]) {
      assert.equal(r.state, "done", JSON.stringify(r));
      assert.equal(r.reason, "seconds");
      assert.ok(r.ticks >= BRANCH_S * 60 - 2, "the branch ran to its horizon: " + r.ticks);
      assert.ok(r.maxDx <= 1, `parked car left PARK_X by ${r.maxDx.toFixed(2)} m`);
      assert.ok(r.minV >= 0, `reversed at ${r.minV.toFixed(2)} m/s`);
      assert.equal(r.contact, 0, "a rival met the parked car");
    }
  } finally {
    g.close();
  }
});
