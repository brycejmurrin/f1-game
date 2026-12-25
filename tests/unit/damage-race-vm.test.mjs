/* damage-race-vm.test.mjs — #14892 member 2: contact in a RACE damages the cars.
 * damage.test.mjs calls the Damage module directly; here js/game.js makes the calls
 * (collideFx → Damage.contact, updateCar → Damage.observe) in the Node VM harness.
 * Run: node --test tests/unit/damage-race-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const DT = 1 / 60;
let g = null, Damage = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

/** Racing on monza's start straight, 600 m of road ahead, every car undamaged. */
async function straight(speed, x) {
  await g.race("monza");
  g.apex.reset(0, speed, x);
  g.apex.headless(true);
  g.apex.go();
  Damage = vm.runInContext("Damage", g.ctx);
  for (const c of g.G.cars) Damage.reset(c);
}

for (const other of [40, 30]) {
  test(`running into the back of a car doing ${other} m/s damages both cars by the speed difference`, async () => {
    await straight(50, 0);
    const p = g.G.player, c = g.G.cars[g.apex.rivals([{ dProg: 8, dx: 0, speed: other }])[0]];
    c.tierV = 0.6;   // slow, so the player is the one who arrives
    let closing = 0;
    for (let i = 0; i < 120 && !Damage.state(p).hits; i++) {
      closing = p.speed - c.speed;
      g.apex.act({ steer: 0, throttle: true, brake: false }, DT, 1);
    }
    g.apex.headless(false);
    const mine = Damage.state(p), theirs = Damage.state(c);
    assert.equal(mine.hits, 1, "the player's car never booked the hit");
    assert.equal(theirs.hits, 1, "the car ahead never booked the hit");
    assert.ok(mine.fwL + mine.fwR > 0 && mine.rw === 0, `the player hit nose first: ${JSON.stringify(mine)}`);
    assert.ok(theirs.rw > 0 && theirs.fwL + theirs.fwR === 0, `the car ahead was hit from behind: ${JSON.stringify(theirs)}`);
    // js/physics/collide.js: 0.03 of severity per m/s of closing speed at the default pace. The
    // speeds are read a step early, hence the 0.02 (0.67 m/s).
    const expected = closing * 0.03;
    for (const [who, car] of [["player", p], ["car ahead", c]]) {
      const sev = Damage.get(car).last;
      assert.ok(Math.abs(sev - expected) < 0.02, `${who}: severity ${sev}, expected ${expected} at ${closing} m/s closing`);
    }
  });
}

for (const [speed, angle] of [[40, 0.1], [60, 0.1], [40, 0.6]]) {
  test(`a wall strike at ${speed} m/s, nose ${angle} rad in, damages the player by speed and angle`, async () => {
    await straight(speed, 0);
    const p = g.G.player;
    const wall = vm.runInContext("Tracks", g.ctx).wallAt(g.G.track, p.s, 1);
    g.apex.reset(0, speed, wall - 2);
    p.head -= angle;   // + is left; the wall is on the right
    let yaw = 0;
    for (let i = 0; i < 120 && !Damage.state(p).hits; i++) {
      yaw = p.yawVis;   // the angle the strike is booked with: the step redraws it afterwards
      g.apex.act({ steer: 0, throttle: false, brake: false }, DT, 1);
    }
    g.apex.headless(false);
    const hit = Damage.state(p);
    assert.equal(hit.hits, 1, "the wall strike left no damage record");
    assert.ok(p.wasOnWall, "the record must come from the wall");
    assert.ok(Math.abs(yaw - angle) < 0.05, `the nose was ${yaw} rad in, not ${angle}`);
    assert.ok(hit.fwR > hit.fwL, `the right side takes it: ${JSON.stringify(hit)}`);
    // js/race/damage.js observe(): the share of top speed left after the clamp, weighted by angle.
    const expected = p.speed / g.G.vTop() * (0.25 + 0.75 * Math.sin(yaw)) * 1.6;
    const sev = Damage.get(p).last;
    assert.ok(Math.abs(sev - expected) < 0.01, `severity ${sev}, expected ${expected} at ${p.speed} m/s`);
  });
}
