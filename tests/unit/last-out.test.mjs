/* last-out.test.mjs — LAST OUT, the elimination format (#9563 m1, #6884 LO1, D-048).
 * The pure core on a fake 10-car field (no game), then the real retire path in the
 * Node VM: an eliminated car is parked off the racing line exactly as a DNF is.
 * Run: node --test tests/unit/last-out.test.mjs */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const src = readFileSync(new URL("../../js/race/last-out.js", import.meta.url), "utf8");
// The eager globals it reads, as the shell has them before the race bundle lands.
const EAGER = { GameModes: { defineResults() {} }, RealRace: { watching: () => false }, RaceControl: { isNeutral: (l) => l >= 2 } };
function load(extra = {}) {
  const ctx = vm.createContext({ ...EAGER, ...extra });
  vm.runInContext(src + "\n;globalThis.LastOut = LastOut;", ctx, { filename: absSrc("js/race/last-out.js") });
  return ctx.LastOut;
}
const LastOut = load();

// Ten cars spread down the road: car 0 leads, car 9 is last.
function field() {
  return Array.from({ length: 10 }, (_, i) => ({ code: "C" + i, prog: 1000 - i * 50, retired: false, finished: false }));
}
function rig(cars, flags = { neutral: false }) {
  const ended = [], retired = [];
  const lo = LastOut.core({
    cars: () => cars, neutral: () => flags.neutral,
    retire: (c, why) => { c.retired = true; c.dnf = why; retired.push(c); },
    end: (s) => ended.push(s),
  });
  return { lo, ended, retired };
}

test("D-048 numbers: a 40 s timer and a 10-car field", () => {
  assert.equal(LastOut.ELIM_S, 40);
  assert.equal(LastOut.FIELD, 10);
});

test("a fake field of 10 runs to one survivor, the last-placed car out every 40 s", () => {
  const cars = field(), { lo, ended, retired } = rig(cars);
  const dt = 1 / 60;
  let t = 0;
  while (!lo.done && t < 1000) { lo.tick(dt); t += dt; }
  assert.equal(retired.length, 9, "nine cars eliminated");
  assert.deepEqual(retired.map((c) => c.code), ["C9", "C8", "C7", "C6", "C5", "C4", "C3", "C2", "C1"], "always the last-placed car");
  assert.ok(retired.every((c) => c.dnf === "eliminated"));
  assert.equal(ended.length, 1, "the race ends once");
  assert.equal(ended[0].code, "C0", "the survivor ends it");
  assert.ok(Math.abs(t - 9 * 40) < 0.05, `nine eliminations take 360 s of green running, took ${t.toFixed(3)}`);
  lo.tick(1); assert.equal(ended.length, 1, "no second end after the survivor");
});

test("the clock does not advance under SC (or any neutralisation)", () => {
  const cars = field(), flags = { neutral: false }, { lo, retired } = rig(cars, flags);
  lo.tick(10);
  assert.equal(lo.timeLeft(), 30);
  flags.neutral = true;
  for (let i = 0; i < 600; i++) lo.tick(1);   // ten minutes behind the safety car
  assert.equal(lo.timeLeft(), 30, "the clock stood still under SC");
  assert.equal(retired.length, 0, "nobody eliminated under SC");
  flags.neutral = false;
  lo.tick(29.9); assert.equal(retired.length, 0);
  lo.tick(0.2); assert.equal(retired.length, 1, "green again: the clock resumes where it stopped");
});

test("a DNF counts: the last-placed RUNNING car goes, and one car left ends the race", () => {
  const cars = field(), { lo, ended, retired } = rig(cars);
  cars[9].retired = true; cars[9].dnf = "engine";
  lo.tick(40);
  assert.equal(retired[0].code, "C8", "a retired car is never eliminated again");
  for (const c of cars.slice(1)) c.retired = true;
  assert.equal(lo.tick(0.1), true, "tick() reports the decided race once");
  assert.equal(lo.tick(0.1), false);
  assert.equal(ended.length, 1); assert.equal(ended[0].code, "C0");
});

test("a short race: once the flag falls the clock stops and the race's own finish decides it", () => {
  const cars = field(), { lo, ended, retired } = rig(cars);
  lo.tick(39);
  cars[0].finished = true;   // the leader takes the flag
  assert.equal(lo.tick(5), false);
  assert.equal(retired.length, 0, "no car eliminated behind the flag");
  assert.equal(ended.length, 0, "LAST OUT does not end the race a finisher already ended");
  assert.ok(lo.done);
});

test("isLast and the elimination classification (survivor first, then reverse order, then DNFs)", () => {
  const cars = field(), { lo } = rig(cars);
  assert.ok(lo.isLast(cars[9])); assert.ok(!lo.isLast(cars[0]));
  cars[5].retired = true; cars[5].dnf = "engine";
  for (let i = 0; i < 8; i++) lo.tick(40);
  const out = lo.eliminated();
  assert.equal(out.length, 8);
  const order = Array.from(LastOut.order(cars, out), (c) => c.code);   // VM-realm arrays: copy before deepEqual
  assert.equal(order[0], "C0", "the survivor first");
  assert.deepEqual(order.slice(1, 9), Array.from(out, (c) => c.code).reverse(), "then the last one out, back to the first");
  assert.equal(order[9], "C5", "a DNF after every eliminated car");
});

test("the mode registers its results hook with GameModes (#9562 m3)", () => {
  const hooks = [];
  load({ GameModes: { defineResults: (h) => hooks.push(h) } });
  assert.equal(hooks.length, 1);
  const h = hooks[0];
  assert.equal(h.mode, "lastout");
  const G = { lastOut: true, flow: "gp", session: "race" };
  assert.ok(h.match(G));
  assert.ok(!h.match({ ...G, lastOut: false }), "a normal race keeps the catch-all hook");
  assert.ok(!h.match({ ...G, session: "quali" }), "qualifying keeps its own sheet");
  assert.ok(!h.match({ ...G, flow: "career" }), "a career round keeps the career hook");
  let again = 0; h.next({}, { again: () => again++ }); assert.equal(again, 1);
});

test("the gate: a one-off race only, and start() trims to 10 (player kept) or clears a stale run", () => {
  const G = { lastOut: true, flow: "gp", session: "race", timeTrial: false, duel: false, practice: false, netPlay: { active: () => false }, cars: [], cautionLevel: () => 0 };
  assert.ok(LastOut.on(G));
  for (const [k, v] of [["lastOut", false], ["flow", "career"], ["flow", "season"], ["session", "quali"], ["timeTrial", true], ["duel", true], ["practice", true]]) {
    assert.ok(!LastOut.on({ ...G, [k]: v }), `${k}=${v} is not LAST OUT`);
  }
  assert.ok(!LastOut.on({ ...G, netPlay: { active: () => true } }), "a VS FRIEND room is not LAST OUT");
  const jumpIn = { ...G, realRace: { status: () => ({ active: true }), isWatch: () => false } };
  assert.ok(!LastOut.on(jumpIn), "a Data Hub JUMP IN real race is not LAST OUT");
  assert.ok(!LastOut.on({ ...G, realRace: { status: () => ({ active: true }), isWatch: () => true } }), "a watched real race is not LAST OUT");
  assert.ok(LastOut.on({ ...G, realRace: { status: () => ({ active: false }), isWatch: () => false } }), "an idle real race stub leaves LAST OUT on");
  const player = { code: "YOU" }, cars = [...Array.from({ length: 8 }, (_, i) => ({ code: "A" + i })), player, ...Array.from({ length: 5 }, (_, i) => ({ code: "B" + i }))];
  assert.equal(LastOut.start(jumpIn, cars, player), cars, "JUMP IN: no trim");
  assert.equal(LastOut.run, null, "JUMP IN: no clock");
  const t = LastOut.start(G, cars, player);
  assert.equal(t.length, 10); assert.equal(t[0], player); assert.ok(LastOut.run, "the clock is armed");
  assert.equal(LastOut.start(G, cars, player, true), cars, "a lobby-owned build keeps the entire field before NetPlay starts");
  assert.equal(LastOut.run, null, "the lobby build clears the previous solo clock");
  assert.equal(LastOut.start({ ...G, lastOut: false }, cars, player), cars, "off: the field is untouched");
  assert.equal(LastOut.run, null, "off: no stale run from the last race");
  const small = cars.slice(0, 6);
  assert.equal(LastOut.trim(small, player), small, "a field already ≤ 10 is left alone");
});

// The retire path, reused: the eliminated car goes through G.retireCar, so it is
// parked and dropped from the field the same way a DNF is (ai-rescue-retire-vm K8,
// retired-car-obstacle-vm), not a new kind of stop.
let g = null;
after(() => { if (g) g.close(); });
test("VM: an eliminated car leaves the racing line the way a DNF does", async () => {
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  g = await createGame({ track: "monza" });
  const A = g.apex;
  await g.race("monza");
  A.headless(true); A.go();
  for (let i = 0; i < 300; i++) A.step(1 / 60, 1);
  const G = g.G, L = g.sandbox.LastOut;
  assert.ok(L && L.create, "LastOut loads with the race session");
  const lo = L.create(G);
  const victim = L.lastPlaced(G.cars);
  const dnf = G.cars.find((c) => c !== victim && !c.human && !c.retired && !c.finished);
  lo.tick(L.ELIM_S + 0.01);
  const out = lo.eliminated();
  assert.equal(out.length, 1); assert.equal(out[0], victim, "the last-placed car went");
  G.retireCar(dnf, "mechanical");   // the DNF it must match
  const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  for (const c of [victim, dnf]) {
    g.sandbox.Tracks.sample(G.track, c.s, smp);
    assert.ok(c.retired, c.code + " retired");
    assert.equal(c.speed, 0, c.code + " stopped");
    assert.ok(Math.abs(c.x) > smp.hw || c.parkedOnRoad, `${c.code} parked past the verge (x ${c.x}, hw ${smp.hw})`);
  }
  assert.equal(victim.dnf, "eliminated");
  A.step(1 / 60, 1);
  assert.equal(G.ranked.indexOf(victim), -1, "the eliminated car left the running field, as a DNF does");
  assert.equal(G.ranked.indexOf(dnf), -1);
});

test("VM: the banner says ELIMINATED for a knocked-out car and RETIREMENT for a failure (#14779)", () => {
  const G = g.G, card = g.sandbox.document.getElementById("announce"), el = g.sandbox.document.getElementById("announce-text");
  let t = performance.now();
  const drain = () => { for (let i = 0; i < 1200 && !card.hidden; i++) g.pumpFrame(t += 1000 / 60); assert.ok(card.hidden, "the banner is free"); };
  for (const [why, word] of [["eliminated", "ELIMINATED"], ["mechanical", "RETIREMENT"]]) {
    drain();
    const c = G.cars.find((k) => !k.human && !k.retired && !k.finished);
    G.retireCar(c, why);
    assert.equal(el.textContent, `${word} — ${c.code}`);
  }
  drain();
  G.retireCar(G.cars.find((k) => !k.human && !k.retired && !k.finished), "stationary");
  assert.equal(el.textContent, "RETIRED — CAR STATIONARY FOR 60 s");
  // A seat nobody took is parked as a did-not-start: there is no driver to announce (#16394).
  drain();
  const empty = G.cars.find((k) => !k.human && !k.retired && !k.finished);
  G.retireCar(empty, "dns");
  assert.ok(empty.retired, "parked all the same");
  assert.ok(card.hidden, "no banner");
  // Text, seconds and style, as retireCar passes them to announce().
  const notice = (dnf) => JSON.parse(JSON.stringify(g.sandbox.RetiredCard.notice({ code: "AAA", dnf }, dnf)));
  assert.deepEqual(notice("mechanical"), ["RETIREMENT — AAA", 2, "info"]);
  assert.deepEqual(notice("eliminated"), ["ELIMINATED — AAA", 2, "info"]);
  assert.deepEqual(notice("stationary"), ["RETIRED — CAR STATIONARY FOR 60 s", 3, "penalty-hit"]);
});

test("VM: the live race with LAST OUT on runs 10 cars and the race step eliminates one at 40 s", async () => {
  const A = g.apex, G = g.G;
  G.lastOut = true;
  try {
    await g.race("monza");
    A.headless(true); A.go();
    assert.equal(G.cars.length, 10, "D-048: a fixed 10-car field");
    assert.notEqual(G.cars.indexOf(G.player), -1, "the player is in it");
    const run = g.sandbox.LastOut.run;
    assert.ok(run, "startRace armed the clock");
    const left0 = run.timeLeft();
    for (let i = 0; i < 60; i++) A.step(1 / 60, 1);
    assert.ok(run.timeLeft() < left0, "the race step ticks the clock");
    let n = 0;
    while (!run.eliminated().length && n++ < 60 * 60) A.step(1 / 60, 1);
    const out = run.eliminated();
    assert.equal(out.length, 1, "one car out after 40 s of green running");
    assert.equal(out[0].dnf, "eliminated");
    // One survivor ends the race from the race step (the endRace path the flag takes).
    const survivor = G.cars.find((c) => !c.retired && !c.finished && c !== G.player) || G.player;
    for (const c of G.cars) if (c !== survivor && !c.retired && !c.finished) G.retireCar(c, "mechanical");
    assert.equal(G.state, "race");
    A.step(1 / 60, 1);
    assert.notEqual(G.state, "race", "the race ended at one survivor");
    assert.ok(run.done);
  } finally { G.lastOut = false; }
});

// #14475 R4: the elimination end armed no ceremony, so the winner went straight to the sheet.
async function decided(playerWins) {
  const A = g.apex, G = g.G;
  await g.race("monza");
  A.headless(true); A.go();
  for (let i = 0; i < 60; i++) A.step(1 / 60, 1);
  const run = g.sandbox.LastOut.run, rival = G.cars.find((c) => c !== G.player);
  for (const c of G.cars) if (c !== G.player && c !== rival) G.retireCar(c, "mechanical");
  // The last elimination is the clock's own: whoever is behind goes out.
  (playerWins ? rival : G.player).prog -= 5e4;
  for (let n = 0; G.state === "race" && n < 60 * 45; n++) A.step(1 / 60, 1);
  assert.equal(G.state, "results"); assert.ok(run.done);
  return { A, G };
}
test("VM: a LAST OUT win by elimination enters the ceremony and the winner drives the cooldown lap", async () => {
  g.G.lastOut = true;
  try {
    const { A, G } = await decided(true);
    assert.equal(G.player.finPos, 1);
    assert.equal(A.ceremony().phase, "cooldown");
    assert.equal(A.ceremony().inputOwner, "player");
    assert.equal(g.sandbox.document.getElementById("results").hidden, true, "the sheet waits for the ceremony");
    const from = G.player.prog;
    G.player.speed = 30;
    for (let i = 0; i < 30; i++) A.step(1 / 60, 1);
    assert.ok(G.player.prog > from + 5, `the winner's car moves in the cooldown (${G.player.prog - from} m)`);
  } finally { g.G.lastOut = false; }
});
test("VM: a player eliminated last is P2 and enters the ceremony at parc fermé", async () => {
  g.G.lastOut = true;
  try {
    const { A, G } = await decided(false);
    assert.equal(G.player.dnf, "eliminated"); assert.equal(G.player.finPos, 2); assert.equal(G.player.classified, true);
    assert.equal(A.ceremony().phase, "parcFerme");
  } finally { g.G.lastOut = false; }
});

// #14786: on a street circuit there is no verge, so the knocked-out car stayed on the road, brought
// out a yellow then a VSC, and the VSC stopped the elimination clock (85 s between two cars at Monaco).
async function monaco() {
  const A = g.apex, G = g.G;
  A.seed(42);
  await g.race("monaco");
  A.headless(true); A.go(); A.caution(true);
  return { A, G, run: g.sandbox.LastOut.run };
}
test("VM: LAST OUT at Monaco, CAUTIONS on: two eliminations 40 s apart, no flag, the car off the road (#14786)", async () => {
  g.G.lastOut = true;
  try {
    const { A, G, run } = await monaco(), T = g.sandbox.Tracks, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
    const at = []; let worst = 0;
    for (let i = 0; i < 60 * 130 && at.length < 2; i++) {
      A.step(1 / 60, 1);
      if (run.eliminated().length > at.length) at.push(G.raceT);
      if (at.length) worst = Math.max(worst, G.cautionLevel());
    }
    assert.equal(at.length, 2, "two cars out");
    assert.equal(worst, 0, "no yellow and no VSC between the eliminations");
    assert.ok(Math.abs(at[1] - at[0] - 40) < 0.1, `40 s apart, was ${(at[1] - at[0]).toFixed(1)}`);
    for (const c of run.eliminated()) {
      T.sample(G.track, c.s, smp);
      assert.equal(c.parkedOnRoad, false, `${c.code} is not an obstacle`);
      assert.ok(Math.abs(c.x) - g.sandbox.Collide.WCAR / 2 >= smp.hw, `${c.code} is clear of the road (x ${c.x}, hw ${smp.hw})`);
    }
    // Where the wall leaves no verge, on either side: behind the barrier, and off the road in world metres too.
    const left = G.cars.filter((c) => !c.human && !c.retired);
    for (const [i, side] of [-1, 1].entries()) {
      const c = left[i];
      c.s = 0.4 * G.track.total; c.x = side;
      G.retireCar(c, "eliminated");
      const wall = T.wallAt(G.track, c.s, side), w = G.worldFromTrack(c.s, c.x, smp);
      assert.ok(wall < smp.hw + 1, "the premise: no room for a car inside the barrier here");
      assert.equal(c.parkedOnRoad, false);
      assert.ok(side * c.x - g.sandbox.Collide.WCAR / 2 > Math.max(smp.hw, wall) + 1.1, `behind the barrier face (x ${c.x}, wall ${wall})`);
      assert.ok(Math.hypot(c.px - w.x, c.pz - w.z) < 1e-6, "the drawn pose is the parked one");
      assert.equal(T.inPitLane(G.track, c.s, c.x), false);
    }
  } finally { g.G.lastOut = false; }
});
test("VM: wherever it goes out, an eliminated car's body is clear of the road (#14786)", async () => {
  const G = g.G, T = g.sandbox.Tracks, half = g.sandbox.Collide.WCAR / 2, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  for (const id of ["jeddah", "madrid"]) {   // walls just past the edge: a near side 0.1-0.3 m over it is not parkedOnRoad
    await g.race(id);
    const c = G.cars.find((k) => !k.human);
    for (let s = 0; s < G.track.total; s += 20) for (const side of [-1, 1]) {
      c.s = s; c.x = side;
      G.retireCar(c, "eliminated");
      T.sample(G.track, s, smp);
      if (Math.abs(c.x) - half < smp.hw || c.parkedOnRoad) assert.fail(`${id} s=${s} side ${side}: x ${c.x}, hw ${smp.hw}`);
    }
  }
});
test("VM: a crashed car in the same LAST OUT race still brings out the VSC and stops the clock (#14786)", async () => {
  g.G.lastOut = true;
  try {
    const { A, G, run } = await monaco();
    for (let i = 0; i < 60 * 10; i++) A.step(1 / 60, 1);
    const c = G.cars.find((k) => !k.human && !k.retired);
    G.retireCar(c, "crash");
    assert.equal(c.parkedOnRoad, true, "an ordinary retirement stays on the road at Monaco");
    for (let i = 0; i < 60 * 20 && G.cautionLevel() < 2; i++) A.step(1 / 60, 1);
    assert.equal(G.cautionLevel(), 2, "the VSC comes out");
    const left = run.timeLeft();
    for (let i = 0; i < 60 * 3; i++) A.step(1 / 60, 1);
    assert.equal(G.cautionLevel(), 2);
    assert.equal(run.timeLeft(), left, "the elimination clock waits");
  } finally { g.G.lastOut = false; }
});
