/* pit-short-of-box-vm.test.mjs — #8345 F1: a called stop that halts just short
 * of the garage is served, in the Node VM (tools/lib/game-vm.cjs) on Bahrain.
 *
 * The bug: the latch wanted `at` inside BOX_TOL of the box, so a player who
 * braked to 0 a metre before the window sat there with the stop un-served;
 * holding the brake from there REVERSED the car away from the box at
 * REVERSE_MAX, and gas climbed through the latch speed before the edge.
 * Now the brake never reverses an ARMED car on the pit roads (game.js: pitV
 * >= 0 and c.pitArmed; an unarmed car still backs off a wall), and a stopped
 * car BOX_SHORT_M short of the window latches. The
 * racing line still never counts as the box (boxSquare is unchanged).
 *
 * Run: node --test tests/unit/pit-short-of-box-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const ID = "bahrain";
let g = null;
before(async () => { g = await createGame({ track: ID }); });
after(() => { if (g) g.close(); });

async function fresh() {
  await g.race(ID, "day", "dry", { laps: 3 });
  const a = g.apex;
  a.tyres({ level: "real" });
  a.go();
  a.rivals([]);
  a.setPhysics({ pace: 1, drift: 0 });
  return a;
}

/** Park the player `short` metres before its box window's near edge, at `speed`, on lateral `x` (null = the box's lane centre). */
function park(a, short, speed, x) {
  a.jump(0.985, 30, 0);
  const p0 = a.pit(), L = g.G.track.total, tol = g.G.pits.boxTol;
  const f = ((0.985 + (p0.boxM - p0.atM - tol - short) / L) % 1 + 1) % 1;
  a.jump(f, speed, 0);
  const lx = a.pit().laneX;
  a.jump(f, speed, x == null ? lx : x); a.aim(0);
  a.pit({ arm: true });
  return x == null ? lx : x;
}

function run(a, seconds, input, each) {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    a.aim(0);
    a.setInput(input);
    a.step(1 / 60, 1);
    if (each) each(a.physState(), a.pit());
    if (a.pit().state === "box") break;
  }
  a.clearInput();
}

test("stopped a metre short of the window, BRAKE held: no reverse, and the stop latches", async () => {
  const a = await fresh();
  park(a, 1, 0, null);
  let minV = Infinity;
  run(a, 2, { steer: 0, throttle: false, brake: true }, (ps) => { minV = Math.min(minV, ps.speed); });
  assert.ok(minV >= 0, `reversed away from the box (min speed ${minV.toFixed(2)} m/s)`);
  assert.equal(a.pit().state, "box", "latched without driving on");
  assert.equal(a.pit().stops, 1);
});

test("stopped a metre short of the window, COASTING: the stop latches", async () => {
  const a = await fresh();
  park(a, 1, 0, null);
  run(a, 1, { steer: 0, throttle: false });
  assert.equal(a.pit().state, "box");
  assert.equal(a.pit().stops, 1);
});

test("stopped short and NOT on the box's lane centre: no latch (the racing line is never the box)", async () => {
  const a = await fresh();
  park(a, 1, 0, 0);
  run(a, 1, { steer: 0, throttle: false });
  assert.notEqual(a.pit().state, "box");
  assert.equal(a.pit().stops || 0, 0);
});

test("on the box's centre inside the window at a crawl still latches in one step", async () => {
  const a = await fresh();
  park(a, -6, 2.2, null);
  run(a, 1 / 60, { steer: 0, throttle: false });
  assert.equal(a.pit().state, "box");
});

test("far short of the window, BRAKE held: the brake holds at 0 rather than reversing", async () => {
  const a = await fresh();
  park(a, 20, 0, null);
  let minV = Infinity;
  run(a, 2, { steer: 0, throttle: false, brake: true }, (ps) => { minV = Math.min(minV, ps.speed); });
  assert.ok(minV >= 0, `reversed in the lane with the garage ahead (min ${minV.toFixed(2)} m/s)`);
  assert.equal(a.pit().state, "lane");
});

test("an UNARMED player stopped in the lane still reverses under the brake (backing off a wall is kept)", async () => {
  const a = await fresh();
  park(a, -4, 0, null);
  a.pit({ arm: false });
  g.G.player.pitState = "out";   // served and driving away: in the lane, limiter on, not armed
  let minV = Infinity;
  run(a, 1, { steer: 0, throttle: false, brake: true }, (ps) => { minV = Math.min(minV, ps.speed); });
  assert.ok(minV < -0.5, `no reverse for an unarmed car in the lane (min ${minV.toFixed(2)} m/s)`);
});
