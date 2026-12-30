/* pit-lane-vm.test.mjs — the pit COMMITMENT against the built complex, in the
 * Node VM (tools/lib/game-vm.cjs), on Bahrain (pit side -1, 14 m road).
 *
 * The bug this pins: the commitment line stayed on the old PAINTED lane edge,
 * 3.2 m inside the road on the pit side, after the complex gave the lane a real
 * entry road. A car holding the pit-side third of the pit straight for half a
 * second armed the limiter on the racing line — from the grid, in traffic, on
 * every circuit (the HUD read KEEP LEFT/RIGHT six seconds into a race). The
 * commitment is now the lane's own tarmac: the car's centre past the lane's
 * inner edge (js/race/pit-lane.js `committing`, COMMIT_IN).
 *
 * Run: node --test tests/unit/pit-lane-vm.test.mjs   (~10 s, one boot)
 */
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const ID = "bahrain";
let g = null, AIM_SIGN = 1;
before(async () => {
  g = await createGame({ track: ID });
  // Does aim(+deg) carry the car toward +x? Calibrated once, like scratch/pit-hunt.cjs.
  await g.race(ID, "day", "dry", { laps: 3 });
  const a = g.apex; a.go(); a.setPhysics({ pace: 1, drift: 0 });
  a.jump(0.5, 30, 0); a.aim(10);
  const x0 = a.physState().x;
  for (let i = 0; i < 10; i++) { a.setInput({ steer: 0, throttle: false }); a.step(1 / 60, 1); }
  AIM_SIGN = a.physState().x > x0 ? 1 : -1;
  a.clearInput();
});
after(() => { if (g) g.close(); });

test("SC leader holds queue pace while a serviced car is on the Bahrain exit ribbon", async () => {
  const { G } = g;
  const rc = g.sandbox.RaceControl;
  const pitting = { s: 115, x: 11, prog: G.track.total + 115, pitState: "out" };
  const leader = { s: 10, x: 0, prog: G.track.total + 10 };
  const cap = () => rc.scQueueFrac(leader, [pitting, leader], G.track.total, pitting, G.vTop(), G.pits.outsideQueue);
  assert.equal(G.pits.inLane(pitting), false, "past the painted exit line");
  assert.equal(G.pits.held(pitting), true, "still on the exit segment");
  assert.equal(cap(), 0.45);
  pitting.x = 0;
  assert.equal(cap(), 0.60, "an already merged car at the same station belongs to the queue");
});

test("a tyre fitted after the actual flag cannot erase compound DSQ at natural results", async () => {
  const game = await createGame({ track: ID, carMeshes: false, storage: { tyreWear: "real", team: 4 } });
  try {
    const run = async (codes, lane) => {
      await game.race(ID, "day", "dry", { laps: 10 });
      const a = game.apex, G = game.G, p = G.player, L = G.track.total;
      a.tyres({ level: "real" }); a.go();
      assert.equal(p.team.id, "alpine", "Alpine's box lies just past the finish line");
      assert.equal(G.pits.twoCompoundApplies(), true);
      assert.equal(p.compoundShortAtFinish, null, "new race clears a previous flag snapshot");
      for (const c of G.cars) { c.dnfAt = null; if (c !== p) { c.retired = true; c.dnf = "fixture"; } }
      p.tyreLog = []; p.lap = 1;
      for (const code of codes) G.tyres.fit(p, G.tyres.classRecord({ S: "soft", M: "medium", I: "inter" }[code]));
      p.lap = 10;
      a.jump((L - 0.01) / L, G.vTop() * 0.06 + 0.01, 0); a.aim(0);
      a.jump((L - 0.01) / L, G.vTop() * 0.06 + 0.01, lane ? a.pit().laneX : 0); a.aim(0);
      p.pitState = "lane"; p.pitArmed = true; p.pitNext = G.tyres.classRecord("medium");
      assert.equal(p.finished, false);
      game.step(1);
      assert.equal(p.finished, true, "normal updateCar motion actually crosses and RaceControl sets the flag");
      assert.deepEqual(Array.from(p.tyreLog, e => e.code), codes, "no new set was fitted before the flag");
      const frozen = p.compoundShortAtFinish;
      for (let tick = 0; tick < 300 && G.state === "race"; tick++) game.step(1);
      assert.equal(G.state, "results", "finishDelay settles naturally without endRace/debug finish");
      assert.equal(p.compoundShortAtFinish, frozen, "repeated settlement does not replace the flag-time value");
      // #8147: the service still runs (the set is on the car) but the published strip ends at the flag.
      if (lane) assert.equal(p.tyre.code, "M", "physical post-finish service still runs");
      assert.deepEqual(Array.from(p.tyreLog, e => e.code), codes, "a post-flag set is not a published stint (#8147)");
      return { p, frozen };
    };
    const offender = await run(["S"], true);
    assert.equal(offender.frozen, true);
    assert.equal(offender.p.dsq, "one dry compound");
    const control = await run(["S"], false);
    assert.equal(control.p.dsq, "one dry compound", "the on-road negative control agrees");
    const compliant = await run(["S", "M"], true);
    assert.equal(compliant.frozen, false);
    assert.equal(compliant.p.dsq, undefined, "two dry sets before the flag remain compliant");
    const wet = await run(["S", "I"], true);
    assert.equal(wet.frozen, false);
    assert.equal(wet.p.dsq, undefined, "a wet set before the flag still exempts the car");
    // gridUp also reuses car objects (e.g. multiplayer rearm), rather than
    // relying only on makeCars creating new ones for the next race.
    const p = game.G.player;
    game.G.gridUp();
    assert.equal(game.G.player, p);
    assert.equal(p.finished, false);
    assert.equal(p.compoundShortAtFinish, null, "re-grid drops the old race's immutable verdict");
  } finally { game.close(); }
});

test("a car flagged at crawl drives away after post-flag service", async () => {
  const game = await createGame({ track: ID, carMeshes: false, storage: { tyreWear: "real", team: 4 } });
  try {
    const { apex: a, G } = game;
    a.seed(17);
    await game.race(ID, "day", "dry", { laps: 10 });
    a.go();
    const p = G.player, L = G.track.total;
    assert.equal(p.team.id, "alpine", "Alpine's box is just past the line");
    const teammate = G.cars.find((c) => c !== p && c.team.id === p.team.id);
    assert.ok(teammate, "another car keeps the race running after the player takes the flag");
    for (const c of G.cars) {
      c.dnfAt = null;
      if (c !== p && c !== teammate) c.retired = true;
    }
    p.tyreLog = [];
    p.lap = 1;
    for (const cls of ["soft", "medium"]) G.tyres.fit(p, G.tyres.classRecord(cls));
    p.lap = 10;
    const approach = (L - 0.01) / L, crawl = G.vTop() * 0.06 + 0.01;
    a.jump(approach, crawl, 0);
    a.jump(approach, crawl, a.pit().laneX); a.aim(0);
    p.pitState = "lane"; p.pitArmed = true; p.pitNext = G.tyres.classRecord("soft");
    assert.equal(p.finished, false);
    game.step(1);
    assert.equal(p.finished, true, "the flag comes from crossing the line in the live step");
    game.step(1);
    assert.equal(p.pitState, "box");
    const atBox = p.prog, limit = G.pits.limit();
    for (let tick = 0; tick < 240 && p.pitState === "box"; tick++) {
      assert.equal(p.speed, 0, "the car stays stationary during service");
      assert.equal(p.prog, atBox);
      game.step(1);
    }
    assert.equal(p.pitState, "out");
    assert.equal(p.tyre.code, "S", "the crew fitted the requested set");
    assert.ok(p.prog > atBox, "the car must start moving when the crew releases it");
    for (let tick = 0; tick < 2400 && G.pits.held(p) && G.state === "race"; tick++) {
      assert.ok(p.speed > 0 && p.speed <= limit, "the car leaves at bounded pit speed");
      game.step(1);
    }
    assert.equal(G.pits.held(p), false, "the car has cleared the exit road");
    game.step(1);   // The next pit update sees the new position and clears the state.
    assert.equal(p.pitState, "none");
    assert.equal(G.state, "race");
    assert.equal(teammate.finished, false);
  } finally { game.close(); }
});

// Drive toward a lateral by AIMING the car (re-aim along the track cannot
// move it sideways; a steer alone drifts in bends).
function aimTo(a, x, seconds, throttle) {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const ps = a.physState();
    a.aim(Math.max(-25, Math.min(25, (x - ps.x) * 8)) * AIM_SIGN);
    a.setInput({ steer: 0, throttle: throttle !== false });
    a.step(1 / 60, 1);
  }
  a.clearInput();
}

async function fresh() {
  await g.race(ID, "day", "dry", { laps: 3 });
  const a = g.apex;
  a.tyres({ level: "real" });
  a.go();
  a.rivals([]);                          // the field away: a player crawling on the pit straight is hit by it (measured: an abort case read 80 km/h after a shunt)
  a.setPhysics({ pace: 1, drift: 0 });   // drift 0: steer 0 holds the lateral
  return a;
}
// Throttle, HOLDING a lateral: the road bends away from a fixed heading (a
// steer-0 car left Bahrain's grid onto the pit lane in five seconds, and the
// window's entry stretch there is the exit of T15), so the car is re-aimed
// along the track every tick and steered proportionally back to `x`.
function drive(a, seconds, x) {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const ps = a.physState();
    a.aim(0);
    a.setInput({ steer: Math.max(-1, Math.min(1, (x - ps.x) * 0.5)), throttle: true });
    a.step(1 / 60, 1);
  }
  a.clearInput();
}

test("a player past the box centre still gets stop guidance throughout the service window", async () => {
  const a = await fresh();
  const { player: car, track, pits, cars } = g.G;
  const box = track.pit.sIn + pits.boxThroughFor(car);
  const place = (offset) => {
    const s = (box + offset) % track.total;
    a.jump(s / track.total, 0, pits.laneCentre(8, track.pit.side, s));
    car.pitState = "lane";
    pits.arm(car, true);
    assert.ok(pits.boxSquare(car));
  };
  place(2 * pits.boxTol + 1);
  assert.equal(pits.cue(car).phase, "missed");
  pits.update(car, 1 / 60);
  assert.equal(car.pitState, "lane");

  place(2 * pits.boxTol - 0.2);
  const mate = cars.find(o => o !== car && o.team === car.team);
  const { pitState, retired } = mate;
  try {
    mate.pitState = "box"; mate.retired = false;
    assert.equal(pits.cue(car).text, "BOX OCCUPIED · WAIT");
    pits.update(car, 1 / 60);
    assert.equal(car.pitState, "lane");
  } finally { mate.pitState = pitState; mate.retired = retired; }
  assert.equal(pits.cue(car).text, "STOP HERE");
  pits.update(car, 1 / 60);
  assert.equal(car.pitState, "box");
});

test("a car on the racing surface never commits — not from the grid, not on the pit-side third of the road", async () => {
  const a = await fresh();
  // From the grid: five seconds of throttle, holding the slot's own lateral.
  const x0 = a.physState().x;
  drive(a, 5, x0);
  let p = a.pit();
  assert.ok(Math.abs(a.physState().x) < 6, `stayed on the road (${x0.toFixed(2)} → ${a.physState().x.toFixed(2)})`);
  assert.equal(p.armed, false, `armed from the grid (x ${a.physState().x.toFixed(2)})`);
  assert.equal(p.state, "none");
  // On the pit-side third of the road inside the window: the old painted
  // line was at hw - 3.2 = 3.8 m; a car at 5 m off centre on the pit side
  // (2 m from the edge of a 7 m half-road) sat past it.
  const s = a.pit().side;
  a.jump(0.985, 40, 5.0 * s); a.aim(0);
  drive(a, 1.5, 5.0 * s);
  p = a.pit();
  const ps = a.physState();
  assert.ok(Math.abs(ps.x) < 7, `the car stayed on the road (x ${ps.x.toFixed(2)})`);
  assert.equal(p.inWindow, true, "…inside the window");
  assert.equal(p.armed, false, `armed on the racing surface at x ${ps.x.toFixed(2)}`);
  assert.equal(p.state, "none");
  assert.equal(p.commit, 0, "not even counting");
});

// The complex at this car's arc position, straight off the model.
function pitAt(a) {
  const t = g.G.track, p = t.pit, ps = a.physState();
  const k = ((Math.round(ps.s / t.total * t.n) % t.n) + t.n) % t.n;
  return { p, hw: t.hw[k], v: p.v[k], k, ps };
}

test("a commitment is made on the ENTRY ROAD and can be aborted there: back on the road for a second, un-armed", async () => {
  const a = await fresh();
  const t = g.G.track, p = t.pit, L = t.total, s = p.side;
  // 25 m down the entry road, on the lane's tarmac (its inner edge is the
  // road edge here), at a crawl so the road is still 45 m long for the abort.
  const fA = ((p.sA + 25) % L) / L;
  a.jump(fA, 15, 0);
  const hw = pitAt(a).hw;
  a.jump(fA, 15, (hw + 2.0) * s); a.aim(0);
  drive(a, 0.8, (hw + 2.0) * s);
  let q = a.pit();
  assert.equal(q.inWindow, false, "still before the entry line");
  assert.equal(q.armed, true, "committed on the entry road");
  assert.equal(q.state, "none", "…the limiter waits for the line");
  // The abandoned call must not become the next stop's place baseline.
  g.G.player.pitPos0 = 10;
  // Changed my mind: back onto the road, held there.
  aimTo(a, 0, 1.6);
  q = a.pit();
  const ps = a.physState();
  assert.ok(Math.abs(ps.x) < hw - 0.5, `on the road (x ${ps.x.toFixed(2)})`);
  assert.equal(q.armed, false, "the entry was aborted");
  assert.equal(g.G.player.pitPos0, 0, "aborting drops the old position baseline");
  assert.equal(q.state, "none");
  // …and the limiter does not meet the car at the line.
  drive(a, 4, 0);
  assert.equal(a.pit().state, "none");
  assert.ok(a.physState().speed * 3.6 > a.pit().limitKph + 10, `free to run (${(a.physState().speed * 3.6).toFixed(0)} km/h)`);
});

test("an armed car already past its own box stays unlimited, and comes in next time round", async () => {
  const a = await fresh();
  // Inside the window, 20 m PAST the box (an AI's plan fires at the lap tick, which sits here).
  a.jump(0.99, 30, 0);
  const p0 = a.pit(), L = g.G.track.total, past = (p0.boxM - p0.atM + 20) / L;
  a.jump(((0.99 + past) % 1 + 1) % 1, 45, 0); a.aim(0);
  a.pit({ arm: true });
  drive(a, 1.5, 0);
  const p = a.pit();
  assert.ok(p.atM > p.boxM, `past the box (at ${p.atM}, box ${p.boxM})`);
  assert.equal(p.armed, true, "still armed for next lap");
  assert.equal(p.state, "none", "not in the lane");
  assert.ok(a.physState().speed * 3.6 > p.limitKph + 10, `no limiter (${(a.physState().speed * 3.6).toFixed(0)} km/h)`);
});

test("a stop is not an auto-rescue: held in the box under throttle, the car stays put and is serviced", async () => {
  const a = await fresh();
  a.jump(0.985, 30, 0);
  const p0 = a.pit(), L = g.G.track.total;
  // 18 m before the box, in the WORKING lane, at a crawl, and creep in under throttle.
  const f = ((0.985 + (p0.boxM - p0.atM - 18) / L) % 1 + 1) % 1;
  a.jump(f, 2.5, 0);
  const lx = a.pit().laneX;
  a.jump(f, 2.5, lx); a.aim(0);
  a.pit({ arm: true });
  let boxed = false, xAtBox = null;
  for (let i = 0; i < 60 * 12; i++) {
    const ps = a.physState(), p = a.pit();
    a.aim(0);
    // Creep to the box (never above 5 m/s), brake at it, then sit on the
    // throttle the whole stop the way touch auto-gas does.
    const near = p.atM >= p.boxM - 3;
    const throttle = p.state === "box" || (!near && ps.speed < 5);
    a.setInput({ steer: Math.max(-1, Math.min(1, (lx - ps.x) * 0.5)), throttle, brake: near && p.state !== "out" && p.state !== "box" && ps.speed > 0.2 });
    a.step(1 / 60, 1);
    // BOOST left on in the box spends nothing (physics hunt 2026-10-10: it drained 0.8 -> 0.29 over the hold).
    if (p.state === "box" && !boxed) { a.setEnergy(0.8); a.setBoost(true); }
    if (p.state === "box" && boxed) assert.ok(g.G.player.energy >= 0.8 && !g.G.player.deploying, `BOOST drained in the box (${g.G.player.energy.toFixed(3)})`);
    if (p.state === "box") { boxed = true; if (xAtBox == null) xAtBox = ps.x; assert.ok(Math.abs(ps.x - xAtBox) < 0.5, `teleported mid-stop (x ${xAtBox.toFixed(2)} → ${ps.x.toFixed(2)})`); }
    if (p.state === "out") break;
  }
  a.clearInput(); a.setBoost(false);
  assert.ok(boxed, "reached the box");
  assert.equal(a.pit().state, "out", "serviced");
  assert.equal(a.pit().stops, 1);
});

test("the pit wall stands on both sides: a car on the road cannot run through it, a car in the lane cannot rejoin through it", async () => {
  const a = await fresh();
  const s = a.pit().side;
  // Mid-window (the wall is up), on the road, steering hard at the pit side.
  const L = g.G.track.total, p = g.G.track.pit;
  const fMid = (((p.sIn + p.lenM * 0.5) % L) / L);
  a.jump(fMid, 30, 0); a.aim(0);
  const { hw, v } = pitAt(a);
  assert.ok(v >= 0.98, `the wall stands here (v ${v.toFixed(2)})`);
  aimTo(a, (hw + 6) * s, 2.0);           // aim well past the wall
  const xRoad = a.physState().x * s;
  assert.ok(xRoad <= hw + p.bands.verge - 1.1 + 0.05 && xRoad > hw - 2, `held at the wall's face (x·side ${xRoad.toFixed(2)}, face ${(hw + p.bands.verge).toFixed(2)})`);
  // In the fast lane, aiming hard at the road.
  a.jump(fMid, 20, (hw + p.off.fastIn + 1.6) * s); a.aim(0);
  aimTo(a, 0, 2.0);
  const xLane = a.physState().x * s;
  assert.ok(xLane >= hw + p.off.fastIn + 1.0 - 0.05, `held at the lane's barrier (x·side ${xLane.toFixed(2)}, barrier ${(hw + p.off.fastIn).toFixed(2)})`);
});

test("an armed AI is guided: the pit side of the road on the approach, one line that peels off the road and blends back, and a cap that meets the limit where the entry road starts", async () => {
  await fresh();
  const t = g.G.track, p = t.pit, L = t.total, s = p.side, pits = g.G.pits;
  const hwAt = (arc) => t.hw[((Math.round(arc / L * t.n) % t.n) + t.n) % t.n];
  const wrap = (v) => ((v % L) + L) % L;
  // A stub AI car (laneX reads only these fields); `want` is the racing line.
  const ai = (arc, state) => ({ human: false, pitArmed: true, pitState: state || "none", s: wrap(arc), x: 0 });
  const lat = (arc) => pits.laneX(ai(arc), hwAt(wrap(arc)), 0.5) * s;   // toward the pit side
  // Two hundred metres before the entry road: the pit side of the road.
  const hwApp = hwAt(wrap(p.sA - 100));
  assert.ok(lat(p.sA - 100) > hwApp - 2 && lat(p.sA - 100) < hwApp, `approach line inside the road edge (${lat(p.sA - 100).toFixed(2)} of hw ${hwApp.toFixed(2)})`);
  assert.equal(pits.laneX(ai(p.sA - 1500), 7, 0.5), 0.5, "…but not from 1.5 km out: the racing line");
  // The entry road: from inside the road edge to the fast lane's centre at the line, monotone.
  let prev = -Infinity;
  for (let d = 2; d <= p.entryRoadM; d += 4) {
    const x = lat(p.sA + d);
    assert.ok(x >= prev - 0.05, `the peel never turns back (${prev.toFixed(2)} → ${x.toFixed(2)} at +${d} m)`);
    prev = x;
  }
  assert.ok(lat(p.sA + 2) < hwAt(wrap(p.sA + 2)), "the peel starts inside the road");
  const fastC = hwAt(p.sIn) + p.off.fastIn + p.bands.fast / 2;
  const atLine = pits.laneX(ai(p.sIn + 1, "lane"), hwAt(wrap(p.sIn + 1)), 0.5) * s;   // update() has flipped the state by then
  assert.ok(Math.abs(atLine - fastC) < 0.3, `…and reaches the fast lane's centre at the line (${atLine.toFixed(2)} vs ${fastC.toFixed(2)})`);
  assert.ok(Math.abs(lat(p.sIn - 1) - fastC) < 0.6, `…having peeled all the way out on the road (${lat(p.sIn - 1).toFixed(2)} vs ${fastC.toFixed(2)})`);
  // AT THE BOX the guided line IS the box's own centre — not four fifths of the
  // way across it. The diagonal used to finish AT the box while the AI halts
  // BOX_TOL/2 short, so every AI parked wide of its bay and the latch, which
  // only asked that the car had reached the working lane, took it anyway. The
  // move now completes SQUARE_BY_M early, and `boxSquare` — the same test the
  // player's stop has to pass — is satisfied by the line the AI is given.
  const boxArc = wrap(p.sIn + pits.boxThroughFor(ai(p.sIn, "lane")));
  // The latch fires anywhere within BOX_TOL of the box, so the line has to be
  // square EVERYWHERE in that window — and dead on the centre for the last
  // SQUARE_BY_M, where the AI actually halts (BOX_TOL/2 short).
  for (const back of [pits.boxTol, pits.squareByM, 4, 0]) {
    const arc = wrap(boxArc - back), hwB = hwAt(arc);
    const c = { human: false, pitArmed: true, pitState: "lane", s: arc, x: 0, speed: 0 };
    const want = pits.laneCentre(hwB, s, arc), got = pits.laneX(c, hwB, 0.5);
    const tol = back <= pits.squareByM ? 0.35 : pits.squareLat;
    assert.ok(Math.abs(got - want) < tol,
              `the AI's line is its box's own centre ${back} m out (${got.toFixed(2)} vs ${want.toFixed(2)}, tol ${tol})`);
    c.x = got;
    assert.ok(pits.boxSquare(c), `…and a car parked on that line is SQUARE ${back} m out (x ${c.x.toFixed(2)})`);
  }
  // The exit road, for a serviced car: from the fast lane back inside the road edge.
  const out = (arc) => pits.laneX({ human: false, pitArmed: false, pitState: "out", s: wrap(arc), x: 0 }, hwAt(wrap(arc)), 0.5) * s;
  assert.ok(Math.abs(out(p.sOut + 1) - (hwAt(p.sOut) + p.off.fastIn + p.bands.fast / 2)) < 0.3, "leaves on the fast lane's centre");
  assert.ok(out(p.sB - 2) < hwAt(wrap(p.sB - 2)), `…and is inside the road edge where the ribbon ends (${out(p.sB - 2).toFixed(2)})`);
  // The cap: the limit at the line, a braking curve before it, nothing a lap out.
  const lim = pits.limit();
  assert.ok(Math.abs(pits.entryV(ai(p.sIn - 2)) - lim) < 0.5, "at the limit at the line");
  assert.ok(pits.entryV(ai(p.sA - 100)) > lim + 10 && pits.entryV(ai(p.sA - 100)) < pits.entryV(ai(p.sA - 300)), "a rising curve away from the road's start");
  // The peel is made ON the entry road, so the limit holds from its START: a cap
  // that only reached the limit at the line let a car onto the road at 25-30 m/s,
  // too fast to move across before the wall (#2601, Suzuka weather stop).
  assert.ok(p.entryRoadM > 12, "the entry road is long enough to test");
  assert.ok(Math.abs(pits.entryV(ai(wrap(p.sIn - p.entryRoadM / 2))) - lim) < 0.5, "at the limit half way along the entry road");
  assert.ok(Math.abs(pits.entryV(ai(wrap(p.sA + 1))) - lim) < 0.5, "…and at its start");
  assert.equal(pits.entryV(ai(p.sIn + 50)), Infinity, "and no cap inside the window");
});

test("the stop is seen: up on the jacks, four wheels off and on, down again — from the hold's own clock", async () => {
  await fresh();
  const pits = g.G.pits, boxS = pits.zoneOf().boxS;
  const at = (u) => pits.stopAnim({ pitState: "box", pitT: boxS * (1 - u) });
  const zero = (v, m) => assert.ok(Math.abs(v) < 1e-6, `${m} (${v})`);
  zero(pits.stopAnim({ pitState: "lane", pitT: 1 }).lift, "nothing moves outside the box");
  zero(at(0).lift, "on the ground at the start"); zero(at(0).off, "wheels on at the start");
  assert.ok(at(0.12).lift > 0.21 && at(0.5).lift > 0.21 && at(0.88).lift > 0.21, "on the jacks through the middle of the stop");
  zero(at(1).lift, "…and down at the end");
  zero(at(0.15).off, "wheels still on when the jacks are up");
  assert.ok(at(0.3).off > 0.5 && at(0.6).off > 0.5, "the wheels are off in the middle");
  zero(at(0.85).off, "…and back on before the car drops");
  assert.ok(boxS > 2 && boxS < 2.5, `the hold is ${boxS} s`);
});

test("fit gate is mid-hold: wheels are fully off when stopAnim.u crosses 0.5", async () => {
  // The box branch fits at u >= 0.5 so the compound stripe changes while the
  // wheels are off, not at latch. This pins the anim numbers that gate uses.
  await fresh();
  const pits = g.G.pits, boxS = pits.zoneOf().boxS;
  const at = (u) => pits.stopAnim({ pitState: "box", pitT: boxS * (1 - u) });
  assert.ok(at(0.45).off > 0.5, "wheels already off just before the fit gate");
  assert.ok(at(0.50).off > 0.5, "wheels still off at the fit gate");
  assert.ok(at(0.50).lift > 0.2, "still on the jacks at the fit gate");
  assert.ok(at(0.27).off > 0.5, "off-complete is before the fit gate");
});

// Step the sim under a controller until `pred` holds, and return the state the
// cue was read in (read BEFORE the step, so what comes back is what was true).
// `ctrl(ps, q, c)` → { x, throttle, brake }: the lateral to hold, and the pedals.
function run(a, pits, ctrl, pred, maxS) {
  for (let i = 0; i < Math.round(maxS * 60); i++) {
    const ps = a.physState(), q = a.pit(), c = pits.cue(g.G.player);
    if (pred(c, q, ps)) { a.clearInput(); return { c, q, ps, t: i / 60 }; }
    const u = ctrl(ps, q, c) || {};
    // Lateral by AIMING (aimTo's method): a steer under a heading re-aimed
    // along the track every tick holds a lateral but cannot MOVE to one —
    // measured, a car asked from the road edge onto the entry road's tarmac
    // sat at the edge for the whole road.
    a.aim(Math.max(-25, Math.min(25, ((u.x != null ? u.x : ps.x) - ps.x) * 8)) * AIM_SIGN);
    a.setInput({ steer: 0, throttle: u.throttle !== false, brake: !!u.brake });
    a.step(1 / 60, 1);
  }
  a.clearInput();
  return null;
}

test("THE DIRECTIONS, FOLLOWED, MAKE THE STOP: every cue fires at the model's own distance, and a car that does what each one says is serviced", async () => {
  // Not a message test. The cue is a driving instruction, so the check is a
  // car that OBEYS it — the line, then the pit road, then the lane, then the
  // working lane, then the gate — with every phase measured against the
  // complex's own geometry (TrackPit sA/sIn/sOut/sB, this car's own box) and
  // the module's own constants (cueM, BOX_CUE_M, BOX_TOL, servedS), and the
  // stop actually served at the end of it.
  const a = await fresh();
  const G = g.G, t = G.track, p = t.pit, L = t.total, s = p.side, pits = G.pits;
  const car = G.player;
  const wrap = (v) => ((v % L) + L) % L;
  const toIn = () => wrap(p.sIn - a.physState().s);
  const inside = (arc, from, to) => wrap(arc - from) < wrap(to - from);
  const hwAt = (arc) => t.hw[((Math.round(arc / L * t.n) % t.n) + t.n) % t.n];
  // The peel, driven: the lane's own tarmac at the peel-off, the fast lane's
  // centre by the line — the same line the AI's laneX draws, because a car
  // still on the verge at the line is not IN the lane and races on.
  const peelX = () => {
    const ps = a.physState(), hw = hwAt(ps.s), u = Math.max(0, Math.min(1, wrap(ps.s - p.sA) / p.entryRoadM));
    return (hw + 2.0 + (p.off.fastIn + p.bands.fast / 2 - 2.0) * u) * s;
  };
  // A used set, 700 m before the entry line, on the racing line: nothing yet.
  a.jump(wrap(p.sIn - 700) / L, 45, 0); a.aim(0);
  car.tyreWear = 0.9;
  assert.equal(pits.cue(car), null, "700 m out is beyond the countdown");
  assert.equal(pits.info(car).side, s, "the arrow's side is the model's pit side");

  // 1. THE COUNTDOWN opens at cueM, in metres to the entry line, to the metre.
  const first = run(a, pits, () => ({ x: 0 }), (c) => c != null, 20);
  assert.ok(first, "no cue ever spoke on the approach");
  assert.equal(first.c.phase, "near");
  assert.match(first.c.text, /^PIT \d+m$/);
  assert.ok(first.c.dist <= pits.cueM && first.c.dist > pits.cueM - 15, `the countdown must open at ${pits.cueM} m, opened at ${first.c.dist}`);
  assert.ok(Math.abs(first.c.dist - wrap(p.sIn - first.ps.s)) < 1.5, `the metres are the metres to the line (${first.c.dist} vs ${wrap(p.sIn - first.ps.s).toFixed(1)})`);
  assert.ok(first.c.frac >= 0 && first.c.frac < 0.1, `the bar starts empty (${first.c.frac})`);

  // 2. …and counts DOWN on the line. From the boards a driver slows and moves
  //    to the pit side of the road, so the peel is taken at pit-entry speed.
  const boards = run(a, pits, () => ({ x: 0 }), (c, q, ps) => wrap(p.sA - ps.s) < 120, 20);
  assert.ok(boards, "never reached the boards");
  const edge = () => (hwAt(a.physState().s) - 1.5) * s;
  const peel = run(a, pits, (ps) => ({ x: edge(), throttle: ps.speed < 18, brake: ps.speed > 22 }),
                   (c, q, ps) => inside(ps.s, p.sA, p.sIn), 20);
  assert.ok(peel, "never reached the entry road");
  assert.ok(peel.c && peel.c.dist < first.c.dist - 100, `the countdown ran down (${first.c.dist} → ${peel.c && peel.c.dist})`);

  // 3. THE ENTRY ROAD: the cue says HOLD THE LANE from the peel-off, before any commitment.
  assert.equal(peel.c.phase, "enter", `on the entry road the instruction is the lane, got ${peel.c.phase} "${peel.c.text}"`);
  assert.match(peel.c.text, /LANE/);
  assert.equal(a.pit().armed, false, "nothing is armed by merely arriving");

  // 4. HOLD IT: the lane's own tarmac for COMMIT_S arms the stop — and the cue names the compound.
  const armed = run(a, pits, (ps) => ({ x: peelX(), throttle: ps.speed < 18 }), (c, q) => q.armed, 6);
  assert.ok(armed, "holding the lane's tarmac on the entry road did not call the stop");
  assert.ok(inside(armed.ps.s, p.sA, p.sIn), `armed ON the entry road (s ${armed.ps.s.toFixed(0)}, road ${p.sA.toFixed(0)}..${p.sIn.toFixed(0)})`);
  assert.equal(armed.c.phase, "armed");
  assert.match(armed.c.text, /^STAY IN LANE · BOX BOX — [A-Z]$/, `the booked compound is named: "${armed.c.text}"`);
  assert.equal(armed.q.state, "none", "the limiter waits for the line");

  // 5. THE LINE: the state turns to LANE there, the cue says STAY IN LANE with the limit, and the limiter holds.
  const lane = run(a, pits, (ps, q) => ({ x: q.driveX != null ? q.driveX : peelX(), throttle: ps.speed < 18 }), (c, q) => q.state === "lane", 10);
  assert.ok(lane, "never reached the lane");
  assert.ok(wrap(lane.ps.s - p.sIn) < 12, `the lane begins at the line (${wrap(lane.ps.s - p.sIn).toFixed(1)} m past it)`);
  assert.equal(lane.c.phase, "lane");
  // The cue names the number PAINTED ON THE WALL, and the number the speedo
  // shows while the limiter holds. It used to print `limit() * 3.6` — raw m/s
  // at the current pace, which read 67 against a board saying 80 (Monaco: 50
  // against 60). The speedo is `dashKph` (vStd, PACE cancels), so the one
  // number a driver compares against it was the odd one out.
  assert.equal(lane.c.text, "STAY IN LANE · " + Math.round(p.limitKph) + " LIMIT",
    `the cue must name the board's ${p.limitKph} km/h`);
  // (checked early in the lane: past atM 37 the box is inside BOX_CUE_M on Bahrain, and step 6 must see that edge)
  const held = run(a, pits, (ps, q) => ({ x: q.driveX }), (c, q, ps) => ps.speed * 3.6 <= q.limitKph * 1.1 && q.atM > 8, 8);
  assert.ok(held, "the limiter never brought the car to the limit");
  // 5b. NEITHER BOOST IS A DRIVER'S TO USE BETWEEN THE LINES. `held` is the one
  //     predicate the speed cap uses, so the gate lifts at the exit and not at
  //     the box. This car is alone in the lane, so otArmed would be false here
  //     anyway for want of a car ahead — the leak is measured with a full field
  //     in scratch/pit-boost-check.cjs (1416 armed ticks ungated, 0 gated). What
  //     this pins is the wiring: held() true, and neither flag set.
  assert.equal(pits.held(car), true, "the limiter's own predicate says held");
  assert.equal(!!car.otArmed, false, "overtake cannot arm in the lane");
  assert.equal(!!car.xArmed, false, "X-mode cannot arm in the lane");
  assert.equal((car.otT || 0) > 0, false, "no deployment survives the entry line");

  // 6. THE COUNTDOWN IS NOT AN INSTRUCTION. Inside BOX_CUE_M the cue counts
  //    this car's box down, but while the move is not yet due it keeps saying
  //    STAY IN LANE — the fast lane is where a driver SHOULD be, and a stop is
  //    driven by turning in late. Reported, with a screenshot: "it's wrongly
  //    telling me to stay right before it's my time to pull over."
  const togo = () => a.pit().boxM - a.pit().atM;
  const counting = run(a, pits, (ps, q) => ({ x: q.driveX }),
                       (c, q) => c && q.boxM - q.atM <= pits.boxCueM - 8, 30);
  assert.ok(counting, "the box countdown never opened");
  const cAt = counting.q.boxM - counting.q.atM;
  assert.ok(cAt > pits.moveM + 10, `this sample must be well before the move (${cAt.toFixed(1)} m)`);
  assert.equal(counting.c.phase, "lane", `in the fast lane ${cAt.toFixed(0)} m out the cue is the lane, got "${counting.c.text}"`);
  assert.ok(!/KEEP/.test(counting.c.text), `no KEEP sign ${cAt.toFixed(0)} m out: "${counting.c.text}"`);
  assert.match(counting.c.text, /BOX \d+m/, `…but the metres are counted: "${counting.c.text}"`);

  // 6b. …and KEEP <side> the moment the move IS due, because the crew is not
  //     standing in the fast lane.
  const close = run(a, pits, (ps, q) => ({ x: q.driveX }), (c) => c && c.phase !== "lane", 30);
  assert.ok(close, "the lane phase never ended");
  assert.equal(close.c.phase, "keep", `in the fast lane at the box the cue must say which way, got ${close.c.phase}`);
  assert.equal(close.c.text, s > 0 ? "KEEP RIGHT" : "KEEP LEFT");
  const at = close.q.boxM - close.q.atM;
  assert.ok(at <= pits.moveM && at > pits.moveM - 2.5, `it opens ${at.toFixed(1)} m from the box; MOVE_M is ${pits.moveM}`);
  const pull = run(a, pits, (ps, q) => ({ x: q.laneX, throttle: ps.speed < 8 }), (c) => c && c.phase === "near-box", 6);
  assert.ok(pull, "moving into the working lane did not turn KEEP into PULL IN");
  assert.match(pull.c.text, /^PULL IN · \d+m$/);
  assert.ok(Math.abs(pull.c.dist - (pull.q.boxM - pull.q.atM)) < 1, `PULL IN's metres are the metres to the box (${pull.c.dist} vs ${(pull.q.boxM - pull.q.atM).toFixed(1)})`);
  assert.ok(pull.c.frac > 0 && pull.c.frac < 1, `the bar is filling (${pull.c.frac})`);

  // 7. STOP HERE inside BOX_TOL of the box; stopped there, the stop latches and is served.
  const gate = run(a, pits, (ps, q) => ({ x: q.laneX, throttle: ps.speed < 5 && togo() > 6, brake: togo() <= 6 && ps.speed > 0.3 }),
                   (c) => c && c.phase === "stop", 20);
  assert.ok(gate, "STOP HERE never came");
  assert.equal(gate.c.text, "STOP HERE");
  assert.ok(Math.abs(gate.q.boxM - gate.q.atM) <= 8, `STOP HERE is said within BOX_TOL of the box (${(gate.q.boxM - gate.q.atM).toFixed(1)} m)`);
  // 7b. #10309 P2: the team-mate on the jacks holds the bay, and update() refuses the latch (boxBusy),
  //     so the cue must not say STOP HERE; with the box free again it does.
  const mate = G.cars.find((o) => o !== car && o.team === car.team);
  assert.ok(mate, "the player has a team-mate");
  const mate0 = { st: mate.pitState, ret: mate.retired };
  mate.pitState = "box"; mate.retired = false;
  try {
    const busy = pits.cue(car);
    assert.notEqual(busy.text, "STOP HERE", "the team-mate holds the box: no STOP HERE");
    assert.equal(busy.text, "BOX OCCUPIED · WAIT", "the cue says the box is taken");
    assert.equal(busy.phase, "square", "a directional phase: the engineer stays quiet (engineer.js DIRECTIONAL)");
  } finally { mate.pitState = mate0.st; mate.retired = mate0.ret; }
  assert.equal(pits.cue(car).text, "STOP HERE", "the box free again: STOP HERE");
  const box = run(a, pits, (ps) => ({ x: a.pit().laneX, throttle: false, brake: ps.speed > 0.2 }), (c, q) => q.state === "box", 6);
  assert.ok(box, "stopped on the gate, the stop did not latch");
  assert.equal(box.c.phase, "box"); assert.equal(box.c.text, "STOP");
  assert.equal(box.q.stops, 1);

  // 8. THE RELEASE: GO for servedS, then the exit road's metres, counting down to its end — and then silence.
  //    The field OUT of it: fresh() sent it 800 m back half a minute ago, and by
  //    now it has driven round to the pit exit — the AI's lap-1 getaway left two
  //    stragglers 38 and 80 m behind it, and MERGE named them, correctly. A
  //    second rivals([]) only moves whoever was ~800 m ahead to just behind, so
  //    the field is retired (closingCar skips a retired car).
  g.G.cars.forEach((o, i) => { if (!o.isPlayer) a.retire(i, "bench"); });
  // A driver already taught (any stop after the first) must not re-write pitTaught at the release:
  // a store write bumps store.rev, and every team's livery/parts memo re-resolves on that frame (perf hunt 8).
  const st = g.G.store, taughtBefore = !!st.get("pitTaught", 0);
  const set0 = st.set;
  let taughtWrites = 0;
  st.set = function (k, ...rest) { if (k === "pitTaught") taughtWrites++; return set0.call(this, k, ...rest); };
  const go =run(a, pits, () => ({ x: a.pit().laneX, throttle: true }), (c, q) => q.state === "out", 6);
  st.set = set0;
  assert.ok(go, "the hold never released");
  assert.equal(taughtWrites, taughtBefore ? 0 : 1, `pitTaught writes at the release (taught before: ${taughtBefore})`);
  assert.equal(!!st.get("pitTaught", 0), true, "the first completed stop still ends the teach");
  assert.equal(go.c.phase, "served"); assert.equal(go.c.text, "GO GO GO");
  const out = run(a, pits, (ps, q) => ({ x: q.driveX != null ? q.driveX : ps.x }), (c) => c && c.phase !== "served", 4);
  assert.ok(out, "GO GO GO never ended");
  assert.ok(out.t >= pits.servedS - 0.1 && out.t <= pits.servedS + 0.3, `GO lasts servedS (${out.t.toFixed(2)} s vs ${pits.servedS})`);
  assert.equal(out.c.phase, "out", `with the field away nothing is closing: ${out.c.phase}`);
  assert.match(out.c.text, /^EXIT \d+m$/);
  assert.ok(Math.abs(out.c.dist - wrap(p.sB - out.ps.s)) < 1.5, `EXIT's metres run to the end of the exit road (${out.c.dist} vs ${wrap(p.sB - out.ps.s).toFixed(1)})`);
  const done = run(a, pits, (ps, q) => ({ x: q.driveX != null ? q.driveX : 0 }), (c, q) => q.state === "none", 40);
  assert.ok(done, "never left the complex");
  assert.ok(wrap(done.ps.s - p.sB) < 15, `the state clears where the exit road ends (${wrap(done.ps.s - p.sB).toFixed(1)} m past sB)`);
  assert.equal(done.c, null, "a fresh set, off the road: nothing left to say");
  assert.ok(a.tyres().wear < 0.05, `fresh tyres were fitted (${a.tyres().wear})`);
});

test("a car on the lane's own tarmac commits, and the limiter comes on", async () => {
  const a = await fresh();
  a.jump(0.985, 40, 0);
  const drv = a.pit().driveX;            // the fast lane's centre here
  assert.ok(drv != null && Math.abs(drv) > 7, `the lane is beside the road (driveX ${drv})`);
  a.jump(0.985, 40, drv); a.aim(0);
  drive(a, 1.5, drv);
  const p = a.pit();
  assert.equal(p.armed, true, "on the entry road, held: committed");
  assert.equal(p.state, "lane");
  assert.equal(p.inLaneLat, true);
});

test("BOOST does nothing under the limiter: no thrust past the limit, no drain (physics hunt 2026-10-10)", async () => {
  const a = await fresh();
  a.jump(0.985, 40, 0);
  const drv = a.pit().driveX;
  a.jump(0.985, 40, drv); a.aim(0);
  drive(a, 1.5, drv);
  assert.equal(a.pit().state, "lane", "committed and limited");
  a.setEnergy(0.8); a.setBoost(true);
  let deployed = 0;
  for (let i = 0; i < 120; i++) { drive(a, 1 / 60, drv); if (g.G.player.deploying) deployed++; }
  const e = g.G.player.energy;
  a.setBoost(false);
  // Before the gate: 0.8 -> 0.0 in 3.45 s at the limit (VM, Bahrain).
  assert.equal(deployed, 0, "deployed under the limiter");
  assert.ok(e >= 0.8, `BOOST drained at the limiter (${e.toFixed(3)})`);
});

test("WORK ON CAR is offered only on the jacks, and the stop pays for it", async () => {
  // Asked: a button, while pitting, that opens the GARAGE to change parts or
  // the set-up. The gate is the whole safety property — it opens a MENU, so it
  // must be unreachable at any speed — and the price is what keeps it a
  // decision: real F1 cannot change a part mid-race at all, so the game charges
  // `workS` seconds of the stop instead of refusing.
  const a = await fresh();
  const pits = g.G.pits, car = g.G.cars ? g.G.cars.find((c) => c.local) : null;
  assert.ok(car, "the local car");
  assert.equal(pits.canWork(car), false, "not on the racing surface");
  // Into the box, the same way the test above drives it.
  a.jump(0.985, 30, 0);
  const p0 = a.pit(), L = g.G.track.total;
  const f = ((0.985 + (p0.boxM - p0.atM - 18) / L) % 1 + 1) % 1;
  a.jump(f, 2.5, 0);
  const lx = a.pit().laneX;
  a.jump(f, 2.5, lx); a.aim(0);
  a.pit({ arm: true });
  let inBox = false;
  for (let i = 0; i < 60 * 12 && !inBox; i++) {
    const ps = a.physState(), p = a.pit();
    a.aim(0);
    const near = p.atM >= p.boxM - 3;
    a.setInput({ steer: Math.max(-1, Math.min(1, (lx - ps.x) * 0.5)),
                 throttle: !near && ps.speed < 5,
                 brake: near && p.state !== "box" && ps.speed > 0.2 });
    a.step(1 / 60, 1);
    inBox = a.pit().state === "box";
  }
  a.clearInput();
  assert.ok(inBox, "reached the box");
  assert.equal(pits.canWork(car), true, "…and the work is offered on the jacks");
  // Exercise the real button and both exits: arrival never spends race time,
  // Escape skips only the cinematic, and an unchanged visit is free.
  const doc = g.sandbox.document, heldBefore = car.pitT;
  doc.getElementById("hud-work").onclick();
  assert.equal(g.G.paused, true);
  assert.equal(doc.getElementById("carsetup").hidden, false);
  assert.equal(doc.getElementById("cs-inner").inert, true);
  assert.equal(doc.getElementById("carsetup").getAttribute("data-esc-close"), "cs-arrival-skip");
  const begin = g.G.gfx.begin;
  let previewFrames = 0;
  g.G.gfx.begin = (...args) => { previewFrames++; return begin(...args); };
  a.headless(false);
  g.pumpFrame(performance.now() + 100);
  g.G.gfx.begin = begin;
  a.headless(true);
  assert.ok(previewFrames > 0, "paused pit work must still render the garage animation");
  assert.equal(car.pitT, heldBefore, "rendering the arrival does not simulate a pit tick");
  doc.getElementById("cs-arrival-skip").onclick();
  assert.equal(g.G.paused, true, "skip keeps the race paused for work");
  assert.equal(doc.getElementById("cs-inner").inert, false);
  doc.getElementById("cs-back").onclick();         // BACK plays the pit-out beat (#4745); a second press finishes it
  doc.getElementById("cs-back").onclick();
  assert.equal(g.G.paused, false);
  assert.equal(car.pitT, heldBefore, "animation and inspection add no work charge");
  doc.getElementById("hud-work").onclick();
  doc.getElementById("cs-done").onclick();
  doc.getElementById("cs-done").onclick();         // the second DONE skips the pit-out beat
  assert.equal(doc.getElementById("cs-arrival").hidden, true);
  assert.equal(g.G.paused, false, "early exit cleans up arrival and resumes");
  // THE PRICE, charged to the hold that is left — so the field drives past
  // while you are in there, which is the whole point of charging it.
  const held = car.pitT;
  const added = pits.addWork(car);
  assert.equal(added, pits.workS, "the stop is charged one work period");
  assert.ok(Math.abs(car.pitT - (held + pits.workS)) < 1e-6,
            `the hold grew by it (${held.toFixed(2)} → ${car.pitT.toFixed(2)})`);
  assert.equal(car.pitWorked, pits.workS, "…and the summary knows what the stop really cost");
  const chargedHold = car.pitT;
  a.step(1 / 60, Math.ceil(chargedHold * 60) + 1);
  assert.equal(car.pitState, "out", "the worked stop releases after the extension");
  const summary = a.logs({ ns: "race" }).findLast(row => row.msg.startsWith("Pit stop done car=" + car.code));
  assert.ok(summary && summary.msg.includes("held=" + chargedHold.toFixed(1) + "s"), summary?.msg);
  // Off the jacks, the offer is gone — a menu you could open while rolling down
  // the lane is a menu you can open at 300 km/h. Asked of STUBS, and this test
  // runs LAST on purpose: it drives a whole stop, and with it ahead of the
  // driven-directions test that one read `merge` where it expects `out` —
  // `fresh()` re-races but a serviced car's release does not unwind cleanly
  // between tests. Worth fixing in `fresh()`; pinned here so the next reader
  // knows the order is load-bearing rather than incidental.
  const stub = (state, t) => ({ local: true, pitState: state, pitT: t });
  assert.equal(pits.canWork(stub("out", 0)), false, "not on the way out");
  assert.equal(pits.canWork(stub("lane", 0)), false, "not while rolling down the lane");
  assert.equal(pits.canWork(stub("box", 0)), false, "not once the hold has run out");
  assert.equal(pits.canWork({ pitState: "box", pitT: 2 }), false, "and never for a car that is not yours");
});

// bug-hunt 7.4 — appended last on purpose (see the comment above: a serviced
// car's release does not unwind cleanly between tests; this one stops no car).
describe("a stale AI pit arm is cancelled (bug-hunt 7.4)", () => {
  async function armedAi() {
    await fresh();
    const c = g.G.cars.find((k) => !k.human);
    assert.ok(c, "the field has an AI car");
    c.pitState = "none"; c.pitArmed = true; c.pitCommitted = false;
    return c;
  }
  test("armed on the final lap: the arm is cleared", async () => {
    const c = await armedAi();
    c.lap = g.G.lapsTarget;
    g.G.pits.update(c, 1 / 60);
    assert.equal(c.pitArmed, false, "no stop pays on the last lap");
    assert.equal(c.pitState, "none");
  });
  test("armed with the leader already flagged: the arm is cleared", async () => {
    const c = await armedAi();
    c.lap = 1;
    const lead = g.G.cars.find((k) => k !== c);
    lead.finished = true; lead.lap = g.G.lapsTarget + 1;
    g.G.pits.update(c, 1 / 60);
    lead.finished = false;
    assert.equal(c.pitArmed, false, "the flag is out: nobody comes in");
  });
  test("armed mid-race: the arm stands", async () => {
    const c = await armedAi();
    c.lap = 1;
    g.G.pits.update(c, 1 / 60);
    assert.equal(c.pitArmed, true, "an AI that missed its entry comes in next time round");
  });
});

// ---- bug-hunt 2026-10-09 7.3 (W5 game) — its own game, so the load-bearing order above is untouched ----
describe("per-frame pit uniforms are pooled (bug-hunt 4.3a)", () => {
  test("laneUniform() / boxUniform() hand back the same array each frame, with the live numbers in it", async () => {
    const g2 = await createGame({ track: ID });
    try {
      g2.apex.tyres({ level: "real" });
      g2.step(5);
      const pits = g2.G.pits;
      if (g2.G.track.pit) g2.G.track.pit.painted = true;   // bahrain builds a ribbon (no shader lane): ask the painted-lane branch
      const lane = pits.laneUniform(), box = pits.boxUniform();
      assert.ok(lane && box, "a painted lane and your box");
      assert.equal(lane.length, 4); assert.equal(box.length, 2);
      const z = pits.info().lane;
      assert.deepEqual(Array.from(lane), Array.from(z), "the lane row is (entry s, window length, side, lap length)");
      assert.equal(lane[3], g2.G.track.total);
      assert.equal(pits.laneUniform(), lane, "the same array on the next frame");
      // ...but the public snapshot is a copy (#11383 P2): info() never hands out the pooled row.
      assert.notEqual(z, lane, "info().lane is not the pooled array");
      assert.notEqual(pits.info().lane, pits.info().lane, "each info() read is its own copy");
      assert.equal(pits.boxUniform(), box);
      assert.ok(box[0] > 0 && box[1] > 0, `box row is live (${box})`);
    } finally { g2.close(); }
  });
});

describe("retirement clears the pit state", () => {
  test("a car that retires mid-stop in the box leaves no crew / jacks around it", async () => {
    const g2 = await createGame({ track: "monza" });
    try {
      g2.step(60 * 3);
      const G = g2.G, c = G.cars.find((x) => !x.human);
      c.pitState = "box"; c.pitArmed = true; c.pitFitted = false; c.pitStops = 1; c.pitT = 1.5; c.pitCommitted = true;
      g2.apex.retire(G.cars.indexOf(c), "engine");
      assert.equal(c.retired, true);
      assert.equal(c.pitState, "none", "the dead car is not a car in the box");
      assert.equal(c.pitArmed, false);
      assert.equal(c.pitT, 0);
      assert.equal(c.pitStops, 0, "the unfitted stop is un-counted");
      g2.step(5);
      assert.equal(c.pitState, "none", "and PitLane.update (which skips a retirement) cannot leave it set");
    } finally { g2.close(); }
  });
});

// Physics hunt 2026-10-10: the AI deployed BOOST under a caution cap, where the
// push only hits the cap (Monza VM, before: 14 % of AI ticks deploying under VSC,
// 9 % under SC). Stops no car, so it can sit after the describe above.
test("no AI car deploys BOOST under a VSC cap — only a free OVERTAKE push may", async () => {
  await g.race(ID, "day", "dry", { laps: 5 });
  const a = g.apex; a.go(); a.setPhysics({ pace: 1, drift: 0 }); a.caution(true);
  for (let i = 0; i < 60 * 15; i++) a.step(1 / 60, 1);
  g.G.holdCaution(2, "test");
  for (let i = 0; i < 30; i++) a.step(1 / 60, 1);   // the hold reaches every car
  let boost = 0, ticks = 0;
  const otBefore = new Map();
  for (let i = 0; i < 60 * 6; i++) {
    for (const c of g.G.cars) otBefore.set(c, c.otT > 0);
    a.step(1 / 60, 1);
    // An OVERTAKE push that ran out this very tick still deployed on it: free, and allowed.
    for (const c of g.G.cars) if (!c.human && !c.retired) { ticks++; if (c.deploying && !(c.otT > 0) && !otBefore.get(c)) boost++; }
  }
  const lvl = g.G.cautionLevel();
  g.G.holdCaution(0);
  assert.equal(lvl, 2, "the VSC was flying");
  assert.ok(ticks > 0);
  assert.equal(boost, 0, `${boost} of ${ticks} AI ticks deployed BOOST under the VSC`);
});

test("an AI that still owes its second dry compound keeps its armed stop on the final lap (it is not disqualified for a cleared arm)", async () => {
  await g.race(ID, "day", "dry", { laps: 10 });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const c = g.G.cars.find((x) => !x.human && !x.retired);
  assert.ok(c, "an AI car");
  assert.ok(g.G.pits.twoCompoundApplies(), "precondition: a 10-lap dry race with wear on is under the two-compound rule");
  assert.ok((c.tyreLog || []).length <= 1, "precondition: the grid set is the only set it has run");
  c.lap = g.G.lapsTarget; c.pitArmed = true; c.pitState = "none";
  g.G.pits.update(c, 1 / 60);
  assert.equal(c.pitArmed, true, "the owed stop stays armed on the final lap");
  // Control: a car that has met the rule (two dry compounds run) is disarmed there, as before.
  c.tyreLog = [{ code: "M", wet: false }, { code: "H", wet: false }];
  c.pitArmed = true; c.pitState = "none";
  g.G.pits.update(c, 1 / 60);
  assert.equal(c.pitArmed, false, "a compliant car's final-lap stop pays nothing and is cleared");
});

test("a LAPPED AI that still owes its second dry compound keeps its armed stop once the leader has the flag (A·H1 P1)", async () => {
  await g.race(ID, "day", "dry", { laps: 10 });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const c = g.G.cars.find((x) => !x.human && !x.retired);
  const lead = g.G.cars.find((x) => x !== c && !x.retired);
  assert.ok(g.G.pits.twoCompoundApplies(), "precondition: under the two-compound rule");
  assert.ok((c.tyreLog || []).length <= 1, "precondition: only the grid set run");
  c.lap = g.G.lapsTarget - 1; c.pitArmed = true; c.pitState = "none";
  lead.finished = true; lead.lap = g.G.lapsTarget + 1;
  g.G.pits.update(c, 1 / 60);
  assert.equal(c.pitArmed, true, "the owed stop stays armed: clearing it is a DSQ at the flag");
  c.tyreLog = [{ code: "M", wet: false }, { code: "H", wet: false }];
  g.G.pits.update(c, 1 / 60);
  lead.finished = false;
  assert.equal(c.pitArmed, false, "a compliant lapped car's stop is cleared at the flag, as before");
});

test("an AI in its box before the fit re-picks THIS stop's planned class when the tread flips back (A·H1 P2)", async () => {
  await g.race(ID, "day", "dry", { laps: 10 });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const c = g.G.cars.find((x) => !x.human && !x.retired);
  c.pitPlan.seq = ["soft", "hard", "medium"];   // seq[2] defined: the off-by-one reads "medium"
  c.tyre = g.G.tyres.classRecord("soft");
  c.pitState = "box"; c.pitFitted = false; c.pitStops = 1;   // latched: the stop is counted, the set not yet on
  c.pitNext = { tread: 1 };                                  // armed for inters; the track has dried back
  g.G.pits.think(c);
  assert.equal(c.pitNext && c.pitNext.code, "H", "the plan's second set (seq[1]), not seq[2]'s fallback");
  c.pitState = "none"; c.pitStops = 0; c.pitNext = null;
});

test("#7671 an AI on inters as the road dries does not box two laps from the flag when the stop cannot pay", async () => {
  // #7495 row 1: recommendedTread said slicks, think() set wrongTread and
  // pitNow returned "weather" ahead of any payback test (~20 s on a set that would finish).
  await g.race(ID, "day", "dry", { laps: 10 });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const G = g.G, c = G.cars.find((x) => !x.human && !x.retired);
  const wet0 = G.trackWetness;
  try {
    G.trackWetness = () => 0.05;                       // all but dry: slicks wanted
    c.tyre = G.tyres.classRecord("inter");
    c.pitArmed = false; c.pitState = "none"; c.pitNext = null;
    c.pitStops = c.pitPlan.stops;                      // the dry plan is spent: only the weather rule can call it
    c.lap = G.lapsTarget - 1;                          // two laps to the flag
    assert.equal(G.pits.think(c), "", "late: the slick gain cannot pay for the stop");
    assert.equal(c.pitArmed, false);
    c.lap = 1;                                         // the whole race to run
    assert.equal(G.pits.think(c), "weather", "early: it pays, and the car boxes for slicks");
  } finally {
    G.trackWetness = wet0; c.pitStops = 0; c.pitArmed = false; c.pitNext = null; c.pitState = "none";
  }
});

// ---- batch #6764 (#6611 RW3 + RW8 + RW10): pit-lane arm, loss and reset state
async function withMonza(fn) {
  const g = await createGame({ track: "monza" });
  try { g.apex.tyres({ level: "real" }); g.step(60 * 3); await fn(g, g.G.cars.find((x) => !x.human)); } finally { g.close(); }
}

test("RW10: reset() clears pitWorked", async () => {
  await withMonza((g, c) => {
    c.pitWorked = 15;
    g.G.pits.reset(c);
    assert.equal(c.pitWorked, 0);
  });
});

test("RW3: a car in the box that leaves the window un-counts the unfitted stop", async () => {
  await withMonza((g, c) => {
    const G = g.G;
    // Park the car far from the pit window, in the box state with the stop counted but not fitted.
    c.s = (G.track.pit ? (G.track.pit.sEnd || 0) : 0) + G.track.total * 0.5;
    c.pitState = "box"; c.pitFitted = false; c.pitStops = 1; c.pitT = 1;
    G.pits.update(c, 1 / 60);
    assert.equal(c.pitState, "none", "left the window");
    assert.equal(c.pitStops, 0, "the stop that never finished is not counted");
  });
});

test("RW8: lossAt prices the brake-down at the limiter's BRAKE*0.5 rate", async () => {
  await withMonza((g) => {
    const G = g.G, pits = G.pits;
    const before = pits.lossS();
    G.BRAKE = G.BRAKE * 0.5;                 // halving BRAKE and pricing at full rate == pricing at the limiter rate
    const half = pits.lossS();
    G.BRAKE = G.BRAKE * 2;
    // At the limiter rate the brake-down term is twice the full-BRAKE price: a quarter-BRAKE world must cost more.
    assert.ok(half > before);
    // Exact pin on Monza (23.01 before the box brake, launch, climb and road speed were priced, #14895 R1).
    assert.equal(+before.toFixed(2), 31.81);
  });
});

// #14895 R1: lossS() against stops the AI really drives. One car on the circuit (every other retired, so no traffic
// and no tow), a stop called at the start of its 4th lap; the cost is the lap over the box and the one after it
// against the same car's own clean laps either side. Prints the figures docs/PHYSICS.md quotes.
describe("#14895 R1: lossS() is within 2 s of a clean-air AI stop", { concurrency: 1 }, () => {
  for (const id of ["monza", "suzuka", "bahrain"]) test(`${id}: the priced stop matches the driven one`, async (t) => {
    const h = await createGame({ track: id, carMeshes: false, storage: { tyreWear: "real" } });
    try {
      const costs = [];
      let loss = 0;
      for (const i of [1, 7, 13]) {
        h.apex.seed(1);
        await h.race(id, "day", "dry", { laps: 20 });
        h.aiOnly();
        const G = h.G, c = G.cars[i];
        G.cars.forEach((o, j) => { if (j !== i && !o.retired) h.apex.retire(j, "bench"); });
        c.pitPlan = null; c.dnfAt = null;   // the only stop is the one called here
        loss = G.pits.lossS();
        const at = [];                      // at[n]: the step this car started lap n
        let seen = c.lap || 0;
        for (let f = 0; f < 60 * 1200 && !at[8] && !c.retired; f++) {
          h.step(1);
          if ((c.lap || 0) <= seen) continue;
          seen = c.lap; at[seen] = f;
          if (seen === 4) G.pits.arm(c, true);
        }
        assert.equal(c.pitStops, 1, `${c.code} made its one stop`);
        const lap = (n) => (at[n + 1] - at[n]) / 60;
        // The stop called on lap 4 is served across its end, so 4 and 5 are the in-lap and the out-lap (#14891's measure).
        const clean = [lap(2), lap(3), lap(6), lap(7)].sort((a, b) => a - b);
        costs.push(lap(4) + lap(5) - (clean[1] + clean[2]));
      }
      const median = costs.sort((a, b) => a - b)[1];
      t.diagnostic(`${id}: lossS ${loss.toFixed(1)} s, driven ${costs.map((s) => s.toFixed(1)).join(" / ")} s`);
      assert.ok(Math.abs(loss - median) < 2, `${id}: lossS ${loss.toFixed(2)} s against a driven ${median.toFixed(2)} s`);
    } finally { h.close(); }
  });
});

// Spa's priced loss is ~2.3 s optimistic vs a clean-air driven stop: the lane
// bypasses La Source, but the AI still pays rejoin and climb through Les
// Combes on the out-lap — spacing the closed-form walk does not model (#14932).
describe("#14932: Spa lossS vs driven stop", { concurrency: 1 }, () => {
  test("spa: priced within 3 s of a driven stop (rejoin gap documented)", async (t) => {
    const id = "spa";
    const h = await createGame({ track: id, carMeshes: false, storage: { tyreWear: "real" } });
    try {
      const costs = [];
      let loss = 0;
      for (const i of [1, 7, 13]) {
        h.apex.seed(1);
        await h.race(id, "day", "dry", { laps: 20 });
        h.aiOnly();
        const G = h.G, c = G.cars[i];
        G.cars.forEach((o, j) => { if (j !== i && !o.retired) h.apex.retire(j, "bench"); });
        c.pitPlan = null; c.dnfAt = null;
        loss = G.pits.lossS();
        const at = [];
        let seen = c.lap || 0;
        for (let f = 0; f < 60 * 1200 && !at[8] && !c.retired; f++) {
          h.step(1);
          if ((c.lap || 0) <= seen) continue;
          seen = c.lap; at[seen] = f;
          if (seen === 4) G.pits.arm(c, true);
        }
        assert.equal(c.pitStops, 1, `${c.code} made its one stop`);
        const lap = (n) => (at[n + 1] - at[n]) / 60;
        const clean = [lap(2), lap(3), lap(6), lap(7)].sort((a, b) => a - b);
        costs.push(lap(4) + lap(5) - (clean[1] + clean[2]));
      }
      const median = costs.sort((a, b) => a - b)[1];
      t.diagnostic(`spa: lossS ${loss.toFixed(2)} s, driven median ${median.toFixed(2)} s, gap ${(loss - median).toFixed(2)} s`);
      assert.ok(Math.abs(loss - median) < 3, `spa: lossS ${loss.toFixed(2)} s against driven ${median.toFixed(2)} s (accepted rejoin gap)`);
    } finally { h.close(); }
  });
});

test("#14895 R3: the player's plan prices a medium at the catalogue 0.88, an AI's at its class 0.74", async () => {
  await withMonza((g) => {
    const G = g.G;
    const life = (player) => {
      const asked = [], own = G.tyres.planLaps;
      G.tyres.planLaps = (l, n) => { asked.push(l); return own(l, n); };
      try { G.pits.planFor(0.5, player, 30); } finally { G.tyres.planLaps = own; }
      return new Set(asked);
    };
    const mine = life(true), ai = life(false);
    assert.ok(mine.has(0.88) && !mine.has(0.74), "player: " + [...mine]);
    assert.ok(mine.has(0.67) && mine.has(1.06), "soft and hard come from the catalogue too: " + [...mine]);
    assert.ok(ai.has(0.74) && !ai.has(0.88), "AI: " + [...ai]);
  });
});

// #8342 r4: past the box's centre the latch still takes a slow car up to boxAt + 2*BOX_TOL, so
// approachV must keep an envelope there — at Infinity an AI drove through at the limit and skipped the stop.
test("#8342 r4: an AI in the lane just past its box centre crawls and is served; too fast or past the latch, it goes round", async () => {
  const a = await fresh();
  const G = g.G, tol = G.pits.boxTol, L = G.track.total;
  a.jump(0.985, 30, 0);
  const p0 = a.pit();
  const at = (past, speed) => {
    const f = ((0.985 + (p0.boxM - p0.atM + past) / L) % 1 + 1) % 1;
    a.jump(f, speed, 0);
    const lx = a.pit().laneX;
    a.jump(f, speed, lx); a.aim(0);
    a.pit({ arm: true });
    G.player.pitState = "lane";
    return G.player;
  };
  let c = at(tol * 0.6, 2.5);
  const v = G.pits.approachV(c);
  assert.ok(Number.isFinite(v) && v <= 3.01, `past the centre, inside the latch, slow: a crawl envelope (got ${v})`);
  // ...and that crawl is served: the latch takes it.
  for (let i = 0; i < 60 && a.pit().state !== "box"; i++) { a.aim(0); a.setInput({ steer: 0, throttle: false }); a.step(1 / 60, 1); }
  a.clearInput();
  assert.equal(a.pit().state, "box", "the crawl past the centre latches the stop");
  c = await fresh().then(() => at(tol * 0.6, 22));
  assert.equal(G.pits.approachV(c), Infinity, "at the limit past the centre: cannot stop inside the latch, misses");
  c = at(tol * 2 + 3, 2.5);
  assert.equal(G.pits.approachV(c), Infinity, "past the whole latch: come round again");
  c = at(-tol * 3, 2.5);
  assert.ok(Number.isFinite(G.pits.approachV(c)), "short of the box: the ordinary envelope");
});

// ---- batch #9139 (hunt #9080 H1-H2). H2: the box latch counts every stop and every plan reader indexes
// lapsAt[pitStops], so an unplanned wet stop before lapsAt[0] was counted as that slot (PitStrategy.alignPlan).
// H1: the final-lap arm exemption read the LIVE two-compound rule; endRace judges the one latched at the flag.
async function freshRace9139(laps) {
  await g.race(ID, "day", "dry", { laps });
  const a = g.apex; a.tyres({ level: "real" }); a.go(); a.rivals([]);
  const c = g.G.cars.find((x) => !x.human && !x.retired);
  assert.ok(c && c.pitPlan, "an AI car with a plan");
  return c;
}

test("H2: an unplanned wet stop before lapsAt[0] keeps lapsAt[0] as NEXT, and the AI's think reads that slot", async () => {
  const c = await freshRace9139(20);
  const G = g.G, wet0 = G.trackWetness;
  const plan = c.pitPlan;
  plan.stops = 2; plan.lapsAt = [8, 14]; plan.seq = ["medium", "hard", "soft"]; plan.scripted = false;
  try {
    // The weather stop on lap 3: latched in the box (pitStops counts it), wets fitted mid-hold.
    G.trackWetness = () => 1;
    c.lap = 3; c.pitState = "box"; c.pitFitted = false; c.pitStops = 1; c.pitNext = G.tyres.classRecord("wet");
    G.pits.serviceCar(c);
    assert.equal(c.tyre.tread, 2, "precondition: the wet set is on");
    assert.equal(plan.lapsAt[c.pitStops], 8, "the first planned slot is still next");
    assert.deepEqual(plan.lapsAt, [3, 8, 14]);
    assert.deepEqual(plan.seq, ["medium", "wet", "hard", "soft"]);
    assert.equal(plan.stops, 3);
    c.pitState = "none"; c.pitFitted = true; c.lap = 5;
    const info = G.pits.planInfo(c);
    assert.equal(info.next, 8, "planInfo.next is lapsAt[0], not lapsAt[1]");
    assert.equal(G.pits.windowOf(c), "P8", "the gap chip names the same slot");
    // Dry again, back on slicks, at lap 8: the AI's think boxes for THAT slot (lapsAt[1] = 14 said wait).
    G.trackWetness = () => 0;
    c.tyre = G.tyres.classRecord("medium"); c.lap = 8; c.pitArmed = false; c.pitNext = null;
    assert.equal(G.pits.think(c), "plan", "think reads the realigned slot");
  } finally {
    G.trackWetness = wet0; c.pitStops = 0; c.pitArmed = false; c.pitNext = null; c.pitState = "none";
  }
});

test("H2 control: a stop on the planned tread, or a weather stop once the slot is due, is the planned stop", async () => {
  const c = await freshRace9139(20);
  const G = g.G, wet0 = G.trackWetness;
  const plan = c.pitPlan;
  try {
    G.trackWetness = () => 0;
    plan.stops = 2; plan.lapsAt = [8, 14]; plan.seq = ["medium", "hard", "soft"]; plan.scripted = false;
    c.lap = 3; c.pitState = "box"; c.pitFitted = false; c.pitStops = 1; c.pitNext = G.tyres.classRecord("hard");
    G.pits.serviceCar(c);
    assert.deepEqual(plan.lapsAt, [8, 14], "a dry-for-dry early stop is the planned one (undercut, caution)");
    G.trackWetness = () => 1;
    plan.stops = 2; plan.lapsAt = [8, 14]; plan.seq = ["medium", "hard", "soft"];
    c.lap = 8; c.pitState = "box"; c.pitFitted = false; c.pitStops = 1; c.pitNext = G.tyres.classRecord("wet");
    G.pits.serviceCar(c);
    assert.deepEqual(plan.lapsAt, [8, 14], "a wet stop at the slot's lap is the planned stop on wets");
  } finally {
    G.trackWetness = wet0; c.pitStops = 0; c.pitArmed = false; c.pitNext = null; c.pitState = "none";
  }
});

test("H1: an armed AI owing the compound keeps its arm through a last-lap weather flip; compoundDue agrees with the verdict", async () => {
  const c = await freshRace9139(10);
  const G = g.G, wet0 = G.trackWetness;
  const lead = G.cars.find((x) => x !== c && !x.retired);
  try {
    G.trackWetness = () => 0;
    assert.ok(G.pits.twoCompoundApplies(), "precondition: a dry 10-lap race binds the rule");
    assert.ok((c.tyreLog || []).length <= 1, "precondition: only the grid set run");
    c.lap = G.lapsTarget; c.pitArmed = true; c.pitState = "none";
    G.pits.update(c, 1 / 60);
    assert.equal(c.pitArmed, true, "owed: armed on the final lap");
    G.trackWetness = () => 1;   // the tread class flips on the last lap
    assert.equal(G.pits.twoCompoundApplies(), false, "anti-vacuity: the live rule is off now");
    G.pits.update(c, 1 / 60);
    assert.equal(c.pitArmed, true, "the arm survives the flip: the rule bound on this lap");
    assert.equal(G.pits.compoundDue(c), true, "the warning holds too");

    // The flag falls while dry: game.js latches cmpAtFlag = twoCompoundApplies() that step, and the step's own
    // pits read (the armed car's update) latches the same live rule.
    G.trackWetness = () => 0;
    lead.finished = true; lead.lap = G.lapsTarget + 1;
    const latched = G.pits.twoCompoundApplies();
    assert.equal(latched, true);
    G.pits.update(c, 1 / 60);
    G.trackWetness = () => 1;   // …then it rains
    G.pits.update(c, 1 / 60);
    assert.equal(c.pitArmed, true, "after the flag the latched rule keeps the owed arm");
    const due = G.pits.compoundDue(c);
    assert.equal(due, true, "compoundDue reads the latched rule");
    const short = (c.tyreLog || []).length <= 1;   // one dry set run: SportingRegs.compoundShort
    assert.equal(latched && short, due, "…which is the verdict's (applies = the latch, the car short)");

    // Latched OFF (wet at the flag), then dry: no warning, as the verdict will not apply.
    lead.finished = false; G.pits.compoundDue(c);   // flag in: latch clears
    G.trackWetness = () => 1; lead.finished = true;
    assert.equal(G.pits.twoCompoundApplies(), false);
    assert.equal(G.pits.compoundDue(c), false, "the first read after the flag latches the wet (off) rule");
    G.trackWetness = () => 0;
    assert.equal(G.pits.compoundDue(c), false, "latched off: not due, whatever the live read says");
  } finally {
    G.trackWetness = wet0; lead.finished = false; c.pitArmed = false; c.pitState = "none";
  }
});

// #10711 P1: update() refuses the latch while the team-mate is on the jacks (boxBusy), but approachV
// braked the AI onto the box centre anyway — onto the team-mate. It queues a car short of the bay now.
test("#10711 P1: an AI whose team-mate holds the box queues short of the bay, then rolls in", async () => {
  const a = await fresh();
  const G = g.G, tol = G.pits.boxTol, L = G.track.total;
  a.jump(0.985, 30, 0);
  const p0 = a.pit();
  const at = (past, speed) => {
    const f = ((0.985 + (p0.boxM - p0.atM + past) / L) % 1 + 1) % 1;
    a.jump(f, speed, 0);
    a.jump(f, speed, a.pit().laneX); a.aim(0);
    a.pit({ arm: true });
    G.player.pitState = "lane";
    return G.player;
  };
  const mate = G.cars.find((o) => o !== G.player && o.team === G.player.team);
  assert.ok(mate, "the player has a team-mate");
  const m0 = { st: mate.pitState, ret: mate.retired };
  const near = -tol * 0.75, far = -tol * 4;
  let c = at(near, 2.5);
  const freeNear = G.pits.approachV(c);
  c = at(far, 12);
  const freeFar = G.pits.approachV(c);
  mate.pitState = "box"; mate.retired = false;
  try {
    c = at(near, 2.5);
    assert.equal(G.pits.approachV(c), 0, `inside the queue point the car holds (free: ${freeNear.toFixed(2)})`);
    // #11847 P2: boxHeld walked the field through boxBusy twice when the bay was busy. Spy on the walk:
    // every boxBusy pass reads the jacked mate's pitState once (the some() scan behind it never runs).
    let reads = 0;
    Object.defineProperty(mate, "pitState", { configurable: true, enumerable: true,
      get() { reads++; return "box"; }, set(v) { Object.defineProperty(mate, "pitState", { value: v, writable: true, configurable: true, enumerable: true }); } });
    try {
      assert.equal(G.pits.approachV(c), 0);
      assert.equal(reads, 1, `one field scan per boxHeld call (mate.pitState read ${reads}×)`);
    } finally { Object.defineProperty(mate, "pitState", { value: "box", writable: true, configurable: true, enumerable: true }); }
    c = at(far, 12);
    const busyFar = G.pits.approachV(c);
    assert.ok(Number.isFinite(busyFar) && busyFar < freeFar, `the envelope ends short of the bay (${busyFar.toFixed(2)} < ${freeFar.toFixed(2)})`);
    // Still braking for the box AHEAD of this car: it will latch first, so the follower queues already
    // (a pair 1.3 s apart stopped 2.5 m apart, centre to centre, when only the latch was read).
    mate.pitState = "lane";
    const s0 = mate.s;
    c = at(far, 12);
    mate.s = (c.s + (near - far) + L) % L;
    try {
      // boxHeld runs per step for each AI on approach: an indexed walk, never Array#some with its closures (#15550).
      let somes = 0;
      const field = G.cars;
      field.some = function (...a) { somes++; return Array.prototype.some.apply(this, a); };
      let v;
      try { v = G.pits.approachV(c); } finally { delete field.some; }
      assert.equal(somes, 0, "the held check walks the field without a callback");
      assert.ok(Number.isFinite(v) && v < freeFar, `a team-mate ahead for the same box: the follower queues (${v.toFixed(2)} < ${freeFar.toFixed(2)})`);
      // Stopped unserved past the centre (a parked human): not coming in, so it holds nobody.
      const v0 = mate.speed;
      mate.s = (c.s + (tol * 1.5 - far) + L) % L; mate.speed = 0;
      assert.equal(G.pits.approachV(c), freeFar, "a mate parked past the bay does not hold the follower");
      // Past the centre but still rolling: it is coming in, so it holds the bay (#15550 keeps the three answers).
      mate.speed = 2.5;
      assert.equal(G.pits.approachV(c), v, "a mate still rolling past the centre holds the follower as one ahead does");
      mate.retired = true;
      assert.equal(G.pits.approachV(c), freeFar, "a retired mate holds no one");
      mate.retired = false;
      mate.speed = v0;
    } finally { mate.s = s0; }
  } finally { mate.pitState = m0.st; mate.retired = m0.ret; }
  c = at(near, 2.5);
  assert.ok(G.pits.approachV(c) > 0, "the box free again: it rolls in");
});

test("a scripted wet stop that dries before service fits legal slicks and avoids a second weather stop", async () => {
  const c = await freshRace9139(20);
  const { G } = g, wet0 = G.trackWetness;
  try {
    c.tyreLog = [];
    G.tyres.fit(c, G.tyres.classRecord("hard"));
    c.lap = 8;
    c.pitPlan = { ...c.pitPlan, scripted: true, stops: 1, lapsAt: [8], seq: ["hard", "wet"] };
    G.trackWetness = () => 1;
    assert.ok(G.pits.think(c));
    assert.equal(c.pitNext.code, "W");
    G.trackWetness = () => 0;
    c.pitState = "box"; c.pitFitted = false; c.pitStops = 1; c.pitArmed = false;
    G.pits.serviceCar(c);
    assert.equal(c.tyre.tread, 0, "the road has dried at the box");
    assert.notEqual(c.tyre.code, "H", "a second hard would leave the car facing disqualification");
    c.pitState = "none"; c.pitFitted = true; c.lap = 9;
    assert.equal(G.pits.think(c), "", "no return for the wrong tread");
  } finally {
    G.trackWetness = wet0;
  }
});

// #14766 — a lap-wide arc still building: the set a stop fits is priced on the road ahead, not only the road now.
describe("#14766 the tread a stop fits on a building lap-wide arc", () => {
  /** A fresh race with `from` -> `to` over `dur` s, its clock at the first moment the road reaches `wetness`. */
  async function onArc(to, dur, wetness, cls, fn) {
    const c = await freshRace9139(10), { G } = g, arc0 = G.weatherArc, wx0 = G.raceWeather, wet0 = G.trackWetness;
    const WA = g.ctx.WeatherArc;
    const arc = { from: "dry", to, dur, t: 0, w0: 0, seq: WA.arcSeq("dry", to) };
    while (WA.wetAt(arc, arc.t) < wetness) arc.t += 0.05;
    try {
      G.weatherArc = arc;
      G.trackWetness = () => WA.wetAt(arc, arc.t);
      c.tyreLog = []; G.tyres.fit(c, G.tyres.classRecord(cls));
      c.lap = 2; c.lastLap = 0; c.pitStops = 0; c.pitArmed = false; c.pitNext = null; c.pitState = "none";
      Object.assign(c.pitPlan, { scripted: false, stops: 0, lapsAt: [], seq: ["hard"] });
      await fn({ c, G, arc });
    } finally {
      G.weatherArc = arc0; G.raceWeather = wx0; G.trackWetness = wet0;
      c.pitStops = 0; c.pitArmed = false; c.pitNext = null; c.pitState = "none";
    }
  }
  const box = (G, c) => { c.pitState = "box"; c.pitFitted = false; c.pitStops++; c.pitArmed = false; G.pits.serviceCar(c); c.pitState = "none"; c.pitFitted = true; };

  for (const [to, wetness] of [["rain", 0.65], ["rain", 0.68], ["rain", 0.71], ["storm", 0.69]]) {
    test(`dry to ${to}: slicks stopping at ${wetness} fit full wets and never stop again for the weather`, () => onArc(to, 200, wetness, "hard", ({ c, G, arc }) => {
      assert.equal(G.pits.think(c), "weather");
      assert.equal(c.pitNext.code, "W");
      box(G, c);
      assert.equal(c.tyre.tread, 2, "the crew fits what was called");
      for (const end = arc.t + 200; arc.t < end; arc.t += 1) assert.notEqual(G.pits.think(c), "weather", `no second stop at ${arc.t.toFixed(0)} s`);
    }));
  }
  // The stop is paid back by the flood to come, not by the damp road it is made on (PR #14837 review).
  for (const wetness of [0.3, 0.35, 0.5]) {
    test(`dry to rain: slicks at ${wetness} box now for wets, not a lap or two later`, () => onArc("rain", 200, wetness, "hard", ({ c, G }) => {
      assert.equal(G.pits.think(c), "weather");
      assert.equal(c.pitNext.code, "W");
    }));
  }
  test("slicks still quicker than wets over the lap ahead: the AI waits", () => onArc("rain", 1200, 0.26, "hard", ({ c, G }) => {
    assert.equal(G.pits.recommendedTread(c), 2);
    assert.equal(G.pits.think(c), "");
  }));
  test("a flood that comes too late to repay the stop: slicks stay on", () => onArc("rain", 200, 0.35, "hard", ({ c, G }) => {
    c.lap = G.lapsTarget;
    assert.equal(G.pits.think(c), "");
    c.lap = G.lapsTarget - 1; c.s = G.track.total * 0.5;
    assert.notEqual(G.pits.think(c), "weather");
  }));
  test("wets already on stay on as the road builds, the final lap included", () => onArc("rain", 200, 0.5, "wet", ({ c, G }) => {
    assert.equal(G.pits.recommendedTread(c), 2);
    c.lap = G.lapsTarget; c.s = G.track.total * 0.8;
    assert.equal(G.pits.recommendedTread(c), 2);
  }));
  test("a re-targeted arc is priced afresh", () => onArc("rain", 200, 0.5, "hard", ({ c, G, arc }) => {
    assert.equal(G.pits.recommendedTread(c), 2);
    G.weatherArc = { ...arc, to: "wet", w0: 0.5, t: 0 };
    assert.equal(G.pits.recommendedTread(c), 1);
  }));
  test("dry to wet peaks at an inter road: inters", () => onArc("wet", 200, 0.45, "hard", ({ c, G }) => {
    assert.equal(G.pits.think(c), "weather");
    assert.equal(c.pitNext.code, "I");
  }));
  test("a flood hours away is not worth the wait on wets: inters", () => onArc("rain", 9000, 0.5, "hard", ({ c, G }) => {
    assert.equal(G.pits.recommendedTread(c), 1);
  }));
  test("a car already on inters keeps them until the road wants wets", () => onArc("rain", 200, 0.65, "inter", ({ c, G, arc }) => {
    assert.equal(G.pits.recommendedTread(c), 1);
    while (G.trackWetness() < 0.72) arc.t += 0.5;
    assert.equal(G.pits.recommendedTread(c), 2);
  }));
  test("the player's AUTO agrees, and inters picked by hand stand until the road floods", () => onArc("rain", 200, 0.65, "hard", ({ G, arc }) => {
    const p = G.player, was = { tyre: p.tyre, pitNext: p.pitNext, lap: p.lap };
    try {
      p.lap = 2; p.pitNext = null; p.tyre = G.tyres.classRecord("hard");
      assert.equal(G.pits.recommendedTread(p), 2);
      assert.equal(G.pits.nextFor(p).tread, 2);
      p.pitNext = G.tyres.classRecord("inter");
      assert.equal(G.pits.nextFor(p).tread, 1);
      while (G.trackWetness() < 0.72) arc.t += 0.5;
      assert.equal(G.pits.nextFor(p).tread, 2);
    } finally { Object.assign(p, was); }
  }));
});

// #14136 — the player's arm/disarm edges and the served flag, driven through update() directly.
describe("#14136 pit-lane arm/disarm edges", () => {
  const farS = (G) => (G.track.pit.sB + G.track.total * 0.5) % G.track.total;   // well outside the window
  const pcar = () => g.G.player;

  test("P4: pitOutT is zeroed when a released car leaves the window", async () => {
    await fresh();
    const G = g.G, c = pcar();
    c.pitState = "out"; c.pitOutT = G.pits.servedS; c.s = farS(G);
    G.pits.update(c, 1 / 60);
    assert.equal(c.pitState, "none", "left the window");
    assert.equal(c.pitOutT, 0, "the GO clock does not survive the window");
  });

  test("P2: a disarm on the lane or in the box is refused; the stop stands", async () => {
    await fresh();
    const G = g.G, c = pcar();
    for (const st of ["lane", "box"]) {
      c.pitState = st; c.pitArmed = st === "lane";
      const was = c.pitArmed;
      assert.equal(G.pits.arm(c, false), was, st + ": arm(false) returns the unchanged arm");
      assert.equal(c.pitArmed, was, st + ": still armed as before");
      assert.equal(c.pitState, st);
    }
    G.pits.clearArm(c);
    assert.equal(G.pits.arm(c, true), true, "before the line, arming works");
    assert.equal(G.pits.arm(c, false), false, "…and so does disarming");
  });

  test("P3: a radio BOX that crosses the whole window off the lane is cleared with PIT ENTRY MISSED", async () => {
    await fresh();
    const G = g.G, c = pcar(), said = [], ann = G.announce;
    G.announce = (t) => { said.push(t); };
    try {
      G.pits.clearArm(c);
      G.pits.arm(c, true);                       // the radio BOX: armed, never committed
      c.pitCommitted = false;
      c.x = 0;                                   // the racing line
      // Inside the window, past its box (so the latch returns silently), then out of it.
      const pl = G.track.pit, L = G.track.total, p0 = (pl.sIn + ((pl.sOut - pl.sIn + L) % L) / 2) % L;
      c.s = p0; G.pits.update(c, 1 / 60);
      assert.equal(c.pitState, "none", "never latched");
      assert.equal(c.pitArmed, true, "still armed inside the window");
      c.s = farS(G); G.pits.update(c, 1 / 60);
      assert.equal(c.pitArmed, false, "the missed arm is cleared at the window exit");
      assert.deepEqual(said, ["PIT ENTRY MISSED"], "and said");
      // A BOX called outside the window is not cleared before the car gets there.
      said.length = 0;
      G.pits.arm(c, true); G.pits.update(c, 1 / 60);
      assert.equal(c.pitArmed, true, "an arm called away from the window stands");
      assert.deepEqual(said, []);
      // reset() drops the window flag too: a re-grid never reads as a missed entry.
      c.s = p0; G.pits.update(c, 1 / 60); G.pits.reset(c);   // inside the window, then a re-grid
      c.s = farS(G); G.pits.arm(c, true); G.pits.update(c, 1 / 60);
      assert.equal(c.pitArmed, true, "an arm after reset() stands");
      assert.deepEqual(said, []);
    } finally { G.announce = ann; G.pits.clearArm(c); }
  });
});
