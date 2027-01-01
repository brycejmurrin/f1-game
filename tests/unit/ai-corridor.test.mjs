import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
const ctx = vm.createContext({});
ctx.window = ctx;
for (const file of ['core/mat4', 'physics/consts', 'physics/ai-start', 'physics/ai-band', 'physics/ai-drive', 'physics/ai-corridor'])
  vm.runInContext(readFileSync(new URL('../../js/'+file+'.js', import.meta.url),'utf8'), ctx);
const A = vm.runInContext('AiCorridor',ctx);
function scenario(extra = [], overrides = {}) {
  const car = { prog: 100, x: 0, speed: 40 }, blocker = { prog: 115, x: 0, speed: 37 };
  const context = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, kAhead: .01, lane: 0, ...overrides };
  const cars = [car, blocker, ...extra]; const before = JSON.stringify(cars);
  const result = A.choose(context, car, blocker, cars, 1000, 2.8);
  assert.equal(JSON.stringify(cars), before, 'planner must not mutate any car');
  return result;
}
test('open inside lane wins, but occupied inside selects outside', () => {
  assert.equal(scenario().side, -1);
  const p = scenario([{ prog: 100, x: -2.8, speed: 40 }]);
  assert.equal(p.side, 1); assert.match(p.left.reason, /traffic/);
});
test('fast traffic arriving from behind blocks a lane before end-point overlap', () => {
  const p = scenario([{ prog: 80, x: -2.8, speed: 60 }]);
  assert.equal(p.side, 1);
});
test('both occupied sides or insufficient road width force following', () => {
  assert.equal(scenario([{ prog: 100, x: -2.8, speed: 40 }, { prog: 100, x: 2.8, speed: 40 }]).side, 0);
  assert.equal(scenario([], { roadL: 2, roadR: 2 }).side, 0);
});
test('lane reaching is checked across the lap seam and result storage is reusable', () => {
  const c = { prog: 995, x: 0, speed: 40 }, b = { prog: 1010, x: 0, speed: 37 };
  const context = { roomL: 6, roomR: 6, roadL: 6, roadR: 6 }, out = {};
  const result = A.choose(context, c, b, [c,b,{prog:0,x:-2.8,speed:40}], 1000, 2.8, out);
  assert.equal(result,out); assert.equal(result.side,1);
  const left=result.left; A.choose(context,c,b,[c,b],1000,2.8,out); assert.equal(out.left,left);
});

test('observed accelerating rival blocks a lane reached within the horizon', () => {
  const p = scenario([{ prog: 84, x: -2.8, speed: 46, corridorAccel: 6 }]);
  assert.equal(p.side, 1);
  assert.match(p.left.reason, /traffic/);
  // Without observed acceleration, retain the existing constant-speed model.
  assert.equal(scenario([{ prog: 84, x: -2.8, speed: 46 }]).side, -1);
});
test('bounded acceleration ignores corrupt estimates and does not close distant lanes', () => {
  assert.equal(scenario([{ prog: -100, x: -2.8, speed: 40, corridorAccel: 1e9 }]).side, -1);
  assert.equal(scenario([{ prog: 84, x: -2.8, speed: 46, corridorAccel: NaN }]).side, -1);
  assert.equal(scenario([{ prog: 84, x: -2.8, speed: 46, corridorAccel: -6 }]).side, -1);
});
test('accelerating approach is detected across the lap seam', () => {
  const c = { prog: 5, x: 0, speed: 40 }, b = { prog: 20, x: 0, speed: 37 };
  const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, kAhead: .01 };
  const p = A.choose(ctx, c, b, [c,b,{ prog:989,x:-2.8,speed:46,corridorAccel:6 }],1000,2.8);
  assert.equal(p.side, 1);
});

test('our braking does not hide a steady rival closing from behind', () => {
  const car = {prog:100,x:0,speed:40,corridorAccel:-22};
  const blocker = {prog:115,x:0,speed:37,corridorAccel:0};
  const rival = {prog:82,x:-2.8,speed:40,corridorAccel:0};
  const ctx = {roomL:6,roomR:6,roadL:6,roadR:6,kAhead:.01};
  const p = A.choose(ctx,car,blocker,[car,blocker,rival],1000,2.8);
  assert.equal(p.side,1);
  assert.match(p.left.reason,/traffic/);
});

// LOOK DOWN THE LANE (2026-10-01): a slower car AHEAD in the target lane, that
// we would catch before the pass is done, closes the lane — pulling out only to
// queue behind it was a re-queue, not a pass.
test('a slower car ahead in the passing lane closes it; a far or quicker one does not', () => {
  const p = scenario([{ prog: 120, x: -2.8, speed: 37 }], { blockerGap: 15 });
  assert.equal(p.side, 1);
  assert.match(p.left.reason, /traffic ahead/);
  assert.equal(scenario([{ prog: 175, x: -2.8, speed: 37 }], { blockerGap: 15 }).side, -1, 'beyond 1.5 s of road');
  assert.equal(scenario([{ prog: 120, x: -2.8, speed: 48 }], { blockerGap: 15 }).side, -1, 'pulling away');
});
// THE INSIDE AT THE CATCH POINT: with the next corner's curvature (kTurn) the
// inside of THAT corner wins a lane with up to ~3 m less room.
test('the inside of the next corner wins the pass side', () => {
  assert.equal(scenario([], { kAhead: 0, kTurn: -0.01, toTurnIn: 120 }).side, 1, 'right-hander: inside is +x');
  assert.equal(scenario([], { kAhead: 0, kTurn: 0.01, toTurnIn: 120 }).side, -1);
  assert.equal(scenario([], { kAhead: 0, kTurn: -0.01, toTurnIn: 120, roomR: 3, roadR: 3 }).side, 1, 'even with less room');
});

// STREETS (2026-10-01): neither the lane look-ahead nor the next-corner bonus —
// both cost monaco passes; the old otSide tiebreak scores the side.
test('on a street the look-ahead and the next-corner bonus are off', () => {
  assert.equal(scenario([{ prog: 120, x: -2.8, speed: 37 }], { blockerGap: 15, street: true }).side, -1, 'a slower car ahead does not close a street lane');
  assert.equal(scenario([], { kAhead: 0, kTurn: -0.01, toTurnIn: 120, roomR: 3, roadR: 3, street: true }).side, -1, 'no 0.8 inside bonus: the roomier lane wins');
});

// ORDER INDEPENDENCE: game.js stamps _snapProg/_snapX/_snapSpeed on every car
// before any updateCar runs; a rival updated EARLIER in the tick has already
// moved speed·dt on its live fields (~0.7 m at 40 m/s, ~1.3 m at 80 m/s).
// choose() must read the snapshot, or the same traffic picks a different side
// depending on cars[] order.
test('the passing side does not depend on cars[] order (snapshots, not live fields)', () => {
  const dt = 1 / 60, L = 1000;
  const mk = (prog, x, speed) => ({ prog, x, speed, _snapProg: prog, _snapX: x, _snapSpeed: speed });
  // The rival keeps pace in the left lane, 5.3-5.4 m behind the subject at the
  // snapshot: just outside the 5.2 m longitudinal window, so the left lane is
  // open. A live read that has advanced it 0.67 m puts it inside the window.
  for (const rivalProg of [94.6, 94.7, 94.75]) {
    const sides = [];
    for (const rivalFirst of [true, false]) {
      const car = mk(100, 0, 40), blocker = mk(115, 0, 37), rival = mk(rivalProg, -2.8, 40);
      const cars = rivalFirst ? [rival, car, blocker] : [car, blocker, rival];
      // Emulate the tick: every car ahead of the subject in the array has
      // already integrated its motion into the LIVE fields (snapshots stay).
      for (const o of cars.slice(0, cars.indexOf(car))) o.prog += o.speed * dt;
      const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, kAhead: .01 };
      sides.push(A.choose(ctx, car, blocker, cars, L, 2.8).side);
    }
    assert.equal(sides[0], -1, 'the snapshot gap leaves the inside lane open');
    assert.equal(sides[0], sides[1], `rival snapshot at ${rivalProg}: array order changed the side (${sides})`);
  }
});
test('a car without snapshots falls back to its live fields', () => {
  const p = scenario([{ prog: 100, x: -2.8, speed: 40 }]);
  assert.equal(p.side, 1);
  const none = { prog: 100, x: -2.8, speed: 40, _snapProg: NaN, _snapX: NaN, _snapSpeed: NaN };
  assert.equal(scenario([none]).side, 1, 'the NaN a car starts with (#15550) is no snapshot');
  const withSnap = scenario([{ prog: 999, x: 9, speed: 0, _snapProg: 100, _snapX: -2.8, _snapSpeed: 40 }]);
  assert.equal(withSnap.side, 1, 'the snapshot, not the stale live value, is what the planner reads');
});

test('an unavailable acceleration stays neutral for the whole field step', () => {
  for (const initial of [undefined, NaN]) {
    const rival = { prog: 82.5, x: -2.8, speed: 49, corridorAccel: initial };
    A.snapshotTraffic(rival);
    assert.deepEqual([rival._snapProg, rival._snapX, rival._snapSpeed], [82.5, -2.8, 49]);
    rival.corridorAccel = -3;
    assert.equal(scenario([rival]).side, 1, 'the initial zero keeps the left lane blocked');
    assert.equal(scenario([{ ...rival }]).side, -1, 'without an acceleration snapshot, live braking leaves the lane open');
    A.snapshotTraffic(rival);
    assert.equal(scenario([rival]).side, -1, 'the next snapshot sees the braking');
  }
});

test('subject acceleration is reused within each lane, refreshed between decisions', () => {
  let reads=0, observed=0;
  const car={prog:100,x:0,speed:40,get corridorAccel(){reads++;return observed;}};
  const blocker={prog:115,x:0,speed:37,corridorAccel:0};
  const distant=Array.from({length:20},(_,i)=>({prog:200+i*20,x:0,speed:40,corridorAccel:0}));
  const context={roomL:6,roomR:6,roadL:6,roadR:6,kAhead:.01,lane:0};
  const open=A.choose(context,car,blocker,[car,blocker,...distant],1000,2.8);
  assert.equal(open.left.reason,'clear passing lane');assert.equal(open.right.reason,'clear passing lane');
  assert.ok(reads<=4,`subject acceleration reread for every rival: ${reads}`);
  const following={prog:93,x:-2.8,speed:40,corridorAccel:0};
  assert.equal(A.choose(context,car,blocker,[car,blocker,following],1000,2.8).side,-1);
  observed=-40;
  assert.equal(A.choose(context,car,blocker,[car,blocker,following],1000,2.8).side,1,
    'new braking observation must close the lane to arriving traffic');
});

// D·DP7: far-gap reject must not change the side vs evaluating every rival.
test('a field of far rivals keeps the same side as a sparse field', () => {
  const far = Array.from({ length: 40 }, (_, i) => ({ prog: 300 + i * 15, x: (i % 2 ? 3 : -3), speed: 50, corridorAccel: 0 }));
  const sparse = scenario();
  const crowded = scenario(far);
  assert.equal(crowded.side, sparse.side);
  assert.equal(crowded.left.reason, sparse.left.reason);
  assert.equal(crowded.right.reason, sparse.right.reason);
});

test('corridor candidate walk is indexed (no for-of over cars)', () => {
  const src = readFileSync(new URL('../../js/physics/ai-corridor.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function candidate'), src.indexOf('function choose'));
  assert.equal(/for\s*\(\s*const\s+\w+\s+of\s+cars\s*\)/.test(body), false);
  assert.equal(/for\s*\(\s*let\s+\w+\s*=\s*0/.test(body), true);
});

test('#8342 r3: an unscored blocker authorises no pull and a scored one does', () => {
  const car = { prog: 100, x: 0, speed: 40 }, b1 = { prog: 115, x: 0, speed: 37 }, b2 = { prog: 116, x: 0, speed: 37 };
  const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6 };
  const plan = {};
  const beside = [{ prog: 100, x: -2.8, speed: 40 }, { prog: 100, x: 2.8, speed: 40 }];
  // Both lanes occupied: a scored follow (side 0) against b1 authorises no pull.
  A.choose(ctx, car, b1, [car, b1, ...beside], 1000, 2.8, plan);
  assert.equal(plan.side, 0); assert.equal(plan.of, b1);
  assert.equal(A.planAllows(plan, b1), false, 'scored side 0: follow, do not pull');
  assert.equal(A.planAllows(plan, b2), false, 'b2 is unscored: the old plan does not authorise a pull');
  assert.equal(A.planAllows(null, b2), false, 'no plan: no pull');
  assert.equal(A.planAllows(undefined, b1), false, 'no plan: no pull');
  // A clear lane scored for b1 authorises b1 only.
  A.choose(ctx, car, b1, [car, b1], 1000, 2.8, plan);
  assert.notEqual(plan.side, 0); assert.equal(plan.of, b1);
  assert.equal(A.planAllows(plan, b1), true, 'scored with a side: the pull is authorised');
  assert.equal(A.planAllows(plan, b2), false, 'that score does not speak for b2');
});

test('#8342 r3: planFor scores a blocker change on this tick and re-scores a side-0 on the next ask', () => {
  const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6 };
  const car = { prog: 100, x: 0, speed: 40 }, b1 = { prog: 115, x: 0, speed: 37 }, b2 = { prog: 116, x: 0, speed: 37 };
  const beside = [{ prog: 100, x: -2.8, speed: 40 }, { prog: 100, x: 2.8, speed: 40 }];
  const boxed = [car, b1, ...beside];
  assert.equal(A.planFor(ctx, car, b1, boxed, 1000, 2.8), false, 'both lanes occupied: follow');
  assert.equal(car.passPlan.of, b1); assert.equal(car.passPlan.side, 0);
  // The neighbours drop back. There is no hold: the next ask re-scores and finds a side.
  const clear = [car, b1];
  assert.equal(A.planFor(ctx, car, b1, clear, 1000, 2.8), true, 'side 0 is re-scored on the next ask');
  const scored = car.passPlan.side;
  assert.notEqual(scored, 0);
  // A scored side stands while this blocker is still ahead, even if the lanes fill again.
  assert.equal(A.planFor(ctx, car, b1, boxed, 1000, 2.8), true, 'a scored side is not withdrawn every ask');
  assert.equal(car.passPlan.side, scored); assert.equal(car.passPlan.of, b1);
  // A different car ahead is scored for itself before any pull against it.
  assert.equal(A.planFor(ctx, car, b2, boxed.concat(b2), 1000, 2.8), false);
  assert.equal(car.passPlan.of, b2, 'the plan now speaks for b2');
  assert.equal(A.planAllows(car.passPlan, b1), false, 'b1 is unscored again');
  assert.equal(A.planFor(ctx, car, b2, [car, b2], 1000, 2.8), true, 'b2 re-scored with a clear lane');
  assert.equal(A.planAllows(car.passPlan, b2), true);
});

// #7931 m8: the far-car early-out skips only cars that cannot change the verdict. A/B against the same source with
// it forced off, fuzzed across gaps straddling its bound, both signs, the seam, extreme accelerations and snapshots.
test('far-car early-out is bit-identical to the full candidate walk', () => {
  const GATE = 'if (lapOk && absRaw > far && absRaw < total - far) continue;';
  const src = readFileSync(new URL('../../js/physics/ai-corridor.js', import.meta.url), 'utf8'), noGate = src.replace(GATE, '');
  assert.notEqual(noGate, src, 'the early-out this test switches is in ai-corridor.js');
  const off = vm.createContext({});
  off.window = off;
  for (const file of ['core/mat4', 'physics/consts', 'physics/ai-start', 'physics/ai-band', 'physics/ai-drive', 'physics/ai-corridor']) {
    const rel = 'js/' + file + '.js';
    vm.runInContext(file === 'physics/ai-corridor' ? noGate : readFileSync(new URL('../../' + rel, import.meta.url), 'utf8'), off, { filename: absSrc(rel) });
  }
  const B = vm.runInContext('AiCorridor', off);
  let s = 12345; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const total = 1200, verdicts = new Set();
  for (let trial = 0; trial < 4000; trial++) {
    const car = { prog: r() * total * 3, x: r() * 6 - 3, speed: r() * 95, corridorAccel: r() * 120 - 60 };
    const blocker = { prog: car.prog + 4 + r() * 20, x: car.x + r() * 2 - 1, speed: car.speed - r() * 8 };
    const cars = [car, blocker];
    for (let i = 0; i < 18; i++) {
      const gap = (r() < .5 ? -1 : 1) * r() * (r() < .7 ? 260 : total / 2);
      cars.push({ prog: car.prog + gap + (r() < .2 ? total : 0), x: r() * 8 - 4, speed: r() * 95,
        corridorAccel: r() < .1 ? NaN : r() * 160 - 80, retired: r() < .03 });
    }
    const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, street: r() < .2, blockerGap: r() * 20, freeSpeed: car.speed + 5, vTop: 72 };
    const snap = r() < .5;
    const a = cars.map(c => ({ ...c })), b = cars.map(c => ({ ...c }));
    if (snap) { for (const c of a) A.snapshotTraffic(c); for (const c of b) B.snapshotTraffic(c); }
    const ra = A.choose(ctx, a[0], a[1], a, total, 2.8), rb = B.choose(ctx, b[0], b[1], b, total, 2.8);
    const pick = (x) => JSON.stringify([x.side, x.reason, x.left.reason, x.left.score, x.right.reason, x.right.score]);
    assert.equal(pick(ra), pick(rb), 'trial ' + trial);
    verdicts.add(ra.left.reason); verdicts.add(ra.right.reason);
  }
  for (const v of ['clear passing lane', 'traffic in the passing lane', 'traffic ahead in the passing lane'])
    assert.ok(verdicts.has(v), 'anti-vacuity: the fuzz reached "' + v + '"');
});

// H10-H12 hunt (#11222): an infinite lap total used to wrap every gap to NaN,
// so crosses() compared NaN false and a car beside the target lane read clear.
test('an infinite lap total still sees a car beside the target lane', () => {
  const car = { prog: 100, x: 0, speed: 40 }, blocker = { prog: 115, x: 0, speed: 37 };
  const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, kAhead: .01, lane: 0 };
  const p = A.choose(ctx, car, blocker, [car, blocker, { prog: 100, x: -2.8, speed: 40 }], Infinity, 2.8);
  assert.equal(p.side, 1);
  assert.match(p.left.reason, /traffic in the passing lane/);
});

test('a zero or negative lap total still sees a car beside the target lane (#16221)', () => {
  for (const total of [0, -1]) {
    const car = { prog: 100, x: 0, speed: 40 }, blocker = { prog: 115, x: 0, speed: 37 };
    const ctx = { roomL: 6, roomR: 6, roadL: 6, roadR: 6, kAhead: .01, lane: 0 };
    const p = A.choose(ctx, car, blocker, [car, blocker, { prog: 100, x: -2.8, speed: 40 }], total, 2.8);
    assert.equal(p.side, 1, 'total ' + total);
    assert.equal(p.left.reason, 'traffic in the passing lane');
  }
});
