/* red-flag-regs-vm.test.mjs — what the 2026 rules allow under a red flag, and the result of a race that ends under one
 * (#16706; decided in #4834). B5.14.4(a) vii, viii: tyres may be changed and accident damage repaired, free of the pit
 * lane. B5.14.2: a race never resumed is classified at the end of the penultimate lap before the signal lap.
 * Run: node --test tests/unit/red-flag-regs-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const LAPS = 12;
let g;
before(async () => {
  g = await createGame({ track: "monza", carMeshes: false, storage: { tyreWear: "real" } });
  await g.race("monza", "day", "dry", { laps: LAPS });
  g.apex.go(); g.step(60);
});
after(() => { if (g) g.close(); });

const codes = (c) => Array.from(c.tyreLog, (e) => e.code);
/** Put the running field on lap `lap`, spread over 20 m steps, each car on a worn medium with one set in its log. */
function stage(lap) {
  const G = g.G, L = G.track.total, live = G.cars.filter((c) => !c.retired);
  if (G.state === "count") g.apex.go();
  live.forEach((c, i) => {
    c.lap = lap; c.s = 2000 - i * 20; c.prog = (lap - 1) * L + c.s; c._progGift = 0;
    c.tyreLog = null; c.tyreStints = 0; c.pitNext = null; c.pitStops = 0; c.penalty = 0;
    G.tyres.fit(c, G.tyres.classRecord("medium"));
    c.tyreWear = c.tyreWearF = c.tyreWearR = 0.6;
  });
  return live;
}
const planOf = (seq, lapsAt, more) => Object.assign({ seq, lapsAt, stops: lapsAt.length, stints: [], start: seq[0], pitLossLaps: 0.18 }, more);

test("a red flag repairs every car and fits a fresh second compound, without counting a stop", () => {
  const G = g.G, live = stage(5);
  for (const c of live) {
    if (!c.human) c.pitPlan = planOf(["medium", "hard"], [8]);
    g.apex.damage(G.cars.indexOf(c), { long: 3, lat: 0, sev: 0.8 });
    assert.ok(g.apex.damage(G.cars.indexOf(c)).worst > 0, "damaged before the red");
  }
  assert.equal(g.apex.redFlag().state, "count");
  for (const c of live) {
    assert.equal(g.apex.damage(G.cars.indexOf(c)).worst, 0, `${c.code}: repaired`);
    assert.equal(c.tyreWear, 0, `${c.code}: a fresh set`);
    assert.equal(c.pitStops, 0, `${c.code}: the free set is not a stop`);
    assert.equal(c.tyreLog.length, 2, `${c.code}: one change`);
    assert.equal(new Set(codes(c)).size, 2, `${c.code}: ${codes(c)} meets the two-compound rule`);
  }
});

test("the player gets the set they chose", () => {
  const G = g.G, p = G.player; stage(5);
  const soft = G.pits.choices(p).find((r) => r.code === "S");
  assert.ok(G.pits.selectNext(p, soft.id));
  g.apex.redFlag();
  assert.equal(p.tyre.id, soft.id); assert.equal(p.pitNext, null, "the choice is used up");
});

test("no rival stops again for the set the red flag gave it (#4938)", () => {
  const G = g.G, live = stage(8), ai = live.filter((c) => !c.human);
  // One stop left, two stops left, a recorded stop due now, and a recorded stop far away.
  const [one, two, due, far] = ai;
  one.pitPlan = planOf(["medium", "hard"], [8]);
  two.pitPlan = planOf(["medium", "hard", "soft"], [8, 11]);
  due.pitPlan = planOf(["medium", "hard"], [9], { scripted: true });
  far.pitPlan = planOf(["medium", "hard"], [12], { scripted: true });
  g.apex.redFlag();
  for (const c of [one, two, due]) assert.equal(c.tyre.code, "H", c.code);
  assert.deepEqual([...one.pitPlan.seq], ["hard"]); assert.equal(one.pitPlan.stops, 0);
  assert.deepEqual([...two.pitPlan.seq], ["hard", "soft"]); assert.deepEqual([...two.pitPlan.lapsAt], [11]);
  assert.equal(due.pitPlan.stops, 0, "the recorded change under the red is made");
  assert.equal(far.tyre.code, "M"); assert.equal(far.tyreWear, 0);
  assert.deepEqual([...far.pitPlan.lapsAt], [12], "a later recorded stop stands");
  for (const c of [one, due]) { c.lap = 9; assert.equal(G.pits.think(c), "", `${c.code}: nothing to stop for`); }
});

test("a rival whose plan repeats its compound is given the one it still owes", () => {
  const ai = stage(5).find((c) => !c.human);
  ai.pitPlan = planOf(["medium", "medium", "hard"], [6, 9]);
  g.apex.redFlag();
  assert.deepEqual(codes(ai), ["M", "H"]);
  assert.deepEqual([...ai.pitPlan.lapsAt], [], "on the hard, it does not box a lap later for the medium before it");
  ai.lap = 6;
  assert.equal(g.G.pits.think(ai), "");
});

test("the player in a recorded race is not sent back for the set just fitted", () => {
  const G = g.G, live = stage(5), me = live.find((c) => c === G.player);
  me.pitPlan = planOf(["medium", "hard"], [12], { scripted: true });
  g.apex.redFlag();
  assert.deepEqual(codes(me), ["M", "H"]);
  assert.equal(me.pitPlan.stops, 0);
});

test("tyre wear off: the red flag changes no set", () => {
  const G = g.G, live = stage(5);
  G.tyres.setLevel("off");
  try {
    g.apex.redFlag();
    for (const c of live) assert.equal(c.tyreLog.length, 1);
  } finally { G.tyres.setLevel("real"); }
});

test("a race that ends under a red flag is classified at the end of the penultimate lap before the signal (B5.14.2)", () => {
  const G = g.G, RC = g.ctx.RaceControl, L = G.track.total, live = stage(1);
  const [x, y, z, lapped, out] = live.filter((c) => !c.human);
  const field = [x, y, z, lapped, out];
  for (const c of live) if (!field.includes(c)) { c.retired = true; c.lap = 1; c.prog = 100; }
  const cross = (c, t) => { RC.lineTransition(c, L - 1, 1, 2, L, LAPS, G.cars, t); c.prog = (c.lap - 1) * L + 1; };
  const into = (t, ...order) => order.forEach((c, i) => cross(c, t + i));
  for (const c of field) c.lap = 0;
  into(1, x, y, z, lapped, out);
  into(100, y, x, z, out); cross(lapped, 150);
  into(200, y, x, z, out);                       // into lap 3: the order that counts
  cross(lapped, 290);                            // ...and the lapped car's next crossing, into lap 3
  into(300, x, out, y, z);                       // x passes y on lap 3; the red comes out on lap 4
  out.retired = true;
  x.prog += 900; y.prog += 600; z.prog += 300;
  G.applyCaution({ level: 4, cause: "test" });
  into(400, z);                                  // a crossing made slowing down for the red changes nothing
  G.endRace();
  assert.ok(y.finPos < x.finPos && x.finPos < z.finPos, `y ${y.finPos}, x ${x.finPos}, z ${z.finPos}`);
  assert.ok(z.finPos < out.finPos, "a car out on the signal lap is not ahead of the runners");
  assert.equal(RC.shortRun(G.cars, LAPS).laps, 2, "points are for the two laps of that result");
});

test("countback: lapped cars, penalties, and the races it does not apply to", () => {
  const RC = g.ctx.RaceControl, rc = RC.create(g.G);
  const mk = (times) => { const c = { lap: 0, prog: 0, penalty: 0 }; for (const t of times) RC.lineTransition(c, 999, 1, 2, 1000, 50, null, t); return c; };
  RC.beginLineStep([], true);
  const a = mk([0, 100, 200, 300, 400]), b = mk([1, 102, 204, 306, 408]), slow = mk([2, 160, 320]);
  const cars = [b, a, slow], back = RC.countback(cars, null);   // the red on lap 5: the crossing into lap 4, t = 300
  assert.deepEqual({ ...back.get(a) }, { lap: 4, t: 300 });
  assert.deepEqual({ ...back.get(b) }, { lap: 4, t: 306 });
  assert.deepEqual({ ...back.get(slow) }, { lap: 3, t: 320 }, "flagged a lap down at its next crossing");
  assert.equal(RC.classify(cars, [], cars, [], back)[0], a);
  const undo = mk([0, 100, 200, 300]);
  RC.lineTransition(undo, 1, 999, -2, 1000, 50, null, 305); RC.lineTransition(undo, 999, 1, 2, 1000, 50, null, 310);
  RC.lineTransition(undo, 999, 1, 2, 1000, 50, null, 400);
  assert.equal(RC.countback([undo], null).get(undo).t, 300, "backing over the line does not move the first crossing");
  a.penalty = 10;
  assert.equal(RC.classify(cars, [], cars, [], back)[0], b, "a penalty is on that clock");
  assert.equal(RC.countback([mk([0, 100])], null), null, "no such lap in the first two");
  assert.equal(RC.countback([a, { lap: 5, prog: 1 }], null), null, "a car dropped in later has no time there");
  assert.equal(RC.countback([a, Object.assign(mk([0]), { finished: true, finishT: 1 })], null), null, "the flag was already out");
  rc.reset();
  assert.equal(RC.countback(cars, null), null, "a new race starts an empty record");
  RC.endLineStep();
});

test("a safety car before the red flag holds nobody to the line after the restart (#16707)", async () => {
  const s = await createGame({ track: "monza", carMeshes: false });
  try {
    await s.race("monza", "day", "dry", { laps: LAPS });
    s.apex.go(); s.step(300);
    const RC = s.ctx.RaceControl, live = () => s.G.cars.filter((c) => !c.retired), held = () => live().filter((c) => RC.lineHeld(c)).length;
    s.apex.caution({ force: 3, cause: "test" }); s.step(10);
    s.apex.caution({ force: 0 }); s.step(1);
    assert.equal(held(), live().length, "the safety car's tail: every car is held until the line");
    s.G.applyCaution({ level: 4, cause: "test" });
    assert.equal(s.apex.redFlag().state, "count");
    assert.equal(held(), 0, "on the grid");
    s.apex.go(); s.G.applyCaution({ level: 0 }); s.step(60);
    assert.equal(s.apex.caution().level, 0);
    assert.equal(held(), 0, "racing again, before anyone has crossed the line");
  } finally { s.close(); }
});
