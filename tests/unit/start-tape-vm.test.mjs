/* start-tape-vm.test.mjs — the solo start on the tape (#6860 phase 3, #7931 m6).
 *
 * A live solo countdown takes wall-clock credit (StartLights.countCredit, #1882)
 * on top of its fixed steps, so the step lights-out falls on depends on the
 * frame times. The tape records the count step each lamp lit and the green
 * step; T.replay(tape) makes the next solo start land on those steps with no
 * wall clock. Done-when: a replay of a recorded start (lights to 10 s of
 * racing) matches the live run's raceT and every car's state exactly.
 *
 * Run: node --test tests/unit/start-tape-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const SEED = 42, RACE_STEPS = 600, MAX_COUNT_STEPS = 60 * 20;
// The replay runs in a fresh VM: each race() bumps the race index that seeds every
// car's launch plan and pace phase (game.js raceHash), so only a first race on a
// new page is comparable to another first race.
let g = null, live = null, replayVm = null;
before(async () => { live = await createGame({ track: "monza" }); replayVm = await createGame({ track: "monza" }); g = live; });
after(() => { for (const vm of [live, replayVm]) if (vm) vm.close(); });

const tape = (vm) => vm.sandbox.StartLights.tape;

// race() without go(): build the grid and leave it in "count" under the lights.
async function grid() {
  const A = g.apex, carsBefore = g.G ? g.G.cars : null;
  A.seed(SEED);
  const r = A.race("monza", "day", "dry");
  const ok = await g.settle(() => { const i = A.info(); return !!i && i.track === r.track && g.G.cars !== carsBefore; }, 4000);
  assert.ok(ok, "monza grid built");
  assert.equal(g.G.state, "count", "the grid waits under the lights");
}

// Step through the countdown (credit: wall seconds a frame tops up, as a slow phone would) and race on.
function drive(credit) {
  const G = g.G;
  let n = 0;
  while (G.state === "count" && n++ < MAX_COUNT_STEPS) { g.step(1); if (credit && G.state === "count") G.countT += credit; }
  assert.equal(G.state, "race", "lights out within " + MAX_COUNT_STEPS + " steps");
  g.step(RACE_STEPS);
  const fields = G.cars.map((c) => [c.lap, c.s, c.x, c.speed]);
  const order = G.cars.map((c, i) => i).sort((a, b) => (G.cars[b].lap - G.cars[a].lap) || (G.cars[b].s - G.cars[a].s));
  // JSON: the sandbox's arrays carry another realm's prototype, which deepStrictEqual refuses.
  return JSON.parse(JSON.stringify({ tape: tape(g).last(), raceT: G.raceT, fields, order }));
}

test("a replayed solo start lands lights-out on the recorded step: raceT and field match exactly", async () => {
  g = live; await grid();
  const rec = drive(0.031);   // ~30 fps frames: half of each frame's wall time is credit
  assert.equal(rec.tape.lamps.length, 5);
  assert.ok(rec.tape.green >= rec.tape.lamps[4], "green after the fifth lamp");

  g = replayVm;
  await grid();   // arm on the grid: race() swaps the stub StartLights for the lazy race-session bundle
  assert.equal(tape(g).replay(rec.tape), true);
  const replay = drive(0.5);   // credit is ignored while the tape is armed
  assert.deepEqual(replay.tape, rec.tape, "lamps and green on the recorded steps");
  assert.equal(replay.raceT, rec.raceT, "raceT");
  assert.deepEqual(replay.order, rec.order, "running order");
  assert.deepEqual(replay.fields, rec.fields, "every car's lap, s, x, speed");

  // A replay armed before the count arms (a quit or a net start left it) is stale: arm() disarms it,
  // so this start goes green on steps alone, later than the credited live start.
  assert.equal(tape(g).replay(rec.tape), true);
  await grid();
  assert.notEqual(drive(0).tape.green, rec.tape.green, "the wall-clock credit moved the live green step; the stale replay was disarmed");
});

test("replay refuses a malformed tape and disarms", () => {
  const T = tape(g);
  for (const bad of [null, {}, { lamps: [1, 2, 3, 4], green: 9 }, { lamps: [5, 4, 6, 7, 8], green: 9 },
    { lamps: [1, 2, 3, 4, 5], green: 4 }, { lamps: [0, 1, 2, 3, 4], green: 5 }, { lamps: [1, 2, 3, 4, 5.5], green: 9 }])
    assert.equal(T.replay(bad), false, JSON.stringify(bad));
  assert.equal(T.replay({ lamps: [60, 120, 180, 240, 300], green: 300 }), true);
  assert.equal(T.replay(null), false, "a refusal also clears the armed tape");
});
