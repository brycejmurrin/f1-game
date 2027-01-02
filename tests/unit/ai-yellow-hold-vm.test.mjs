/* ai-yellow-hold-vm.test.mjs — #14645: an AI car keeps its place inside a local yellow's sector.
 *
 * aiYellowHold already stopped the pass latch, the attack and Overtake there, but nothing capped the
 * follower, so cars on different lines drove past each other: a move the player is penalised for.
 * game.js now asks RaceControl.holdCap in the yellow sector too. A real field race in the Node VM.
 *
 * Also (#16723): after a safety car, until each car's own line, no rival attacks and the flag chip reads NO PASSING.
 *
 * Run: node --test tests/unit/ai-yellow-hold-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
const DT = 1 / 60, GREEN_S = 25, FLAG_S = 90, SETTLE_S = 2;

let g = null;
before(async () => { g = await createGame({ track: "monza" }); });
after(() => { if (g) g.close(); });

function sectorOf(s) {
  const T = g.G.track, f = (((s % T.total) + T.total) % T.total) / T.total, sec = T.def && T.def.sectors;
  const [a, b] = sec && sec.length === 2 ? sec : [1 / 3, 2 / 3];
  return f < a ? 0 : f < b ? 1 : 2;
}
// The cars SportingRegs lets you pass under a caution (finished, retired, pitting, stricken).
const healthy = (o) => !(o.retired || o.finished || o.offroad || (o.speed || 0) < 5 || (o.rescueT || 0) > 0.25
  || (o.pitState && o.pitState !== "none"));

async function startField() {
  const A = g.apex;
  await g.race("monza", "day", "dry");
  A.headless(true);
  A.caution(true);
  const cars = g.G.cars;
  const me = cars.findIndex((c) => c.isPlayer);
  A.carRole(me, { human: false });
  A.go();
  A.step(DT, Math.round(GREEN_S / DT));
  return { A, cars };
}

// Passes of a healthy car in FLAG_S, split by whether both cars had been SETTLE_S inside `sector` under the flag.
async function run(sector, flagged) {
  const { A, cars } = await startField();
  A.caution(flagged);   // the green control races with cautions off: no flag of its own
  const inT = new Map(), inside = [], outside = [];
  if (flagged) g.G.applyCaution({ level: 1, sector, replay: true });   // a recorded flag: it flies past the 30 s yellow cap
  let order = cars.slice().sort((a, b) => b.prog - a.prog), top = 0;
  for (let i = 0; i < Math.round(FLAG_S / DT); i++) {
    A.step(DT, 1);
    if (flagged) assert.equal(A.caution().level, 1, "the yellow is flying");
    for (const c of cars) {
      const isIn = sectorOf(c.s) === sector;
      inT.set(c, isIn ? (inT.get(c) || 0) + DT : 0);
      if (isIn) top = Math.max(top, c.speed);
    }
    const now = cars.slice().sort((a, b) => b.prog - a.prog);
    now.forEach((c, k) => {
      const was = order.indexOf(c), o = order[k];
      if (was <= k || !healthy(o)) return;
      const row = `${(i * DT).toFixed(1)}s ${c.code}>${o.code}`;
      if (inT.get(c) > SETTLE_S && inT.get(o) > SETTLE_S) inside.push(row);
      else if (!inT.get(c) && !inT.get(o)) outside.push(row);
    });
    order = now;
  }
  A.headless(false);
  return { inside, outside, top };
}

for (const sector of [0, 1, 2]) {
  test(`no healthy AI car passes another inside a yellow sector ${sector}; the rest of the lap still races (#14645)`, async () => {
    const yellow = await run(sector, true), green = await run(sector, false);
    assert.deepEqual(yellow.inside, [], "cars overtook inside the yellow sector");
    assert.ok(green.inside.length > 0, "nobody passes there on green either: the check above proves nothing");
    assert.ok(yellow.outside.length > 0, "nobody passes outside the yellow sector: the hold is not local");
    assert.ok(yellow.top > green.top * 0.95, `no speed cap: top ${yellow.top.toFixed(1)} against ${green.top.toFixed(1)} on green`);
  });
}

// The hold looks past the cars the regs let you pass: S, `back` m behind B, both in the yellow sector.
async function overtakes(setB, { back = 20, vS = 50, sector = null } = {}) {
  const A = g.apex;
  await g.race("monza", "day", "dry");
  A.jump(0.1, 40, 0);
  A.headless(true);
  A.reset(0.3, 0, 0);
  A.caution(true);
  A.rivals([{ dProg: -380 - back, dx: 0, speed: vS }, { dProg: -380, dx: 3, speed: 30 }]);
  const [S, B] = g.G.cars.filter((c) => !c.isPlayer);
  g.G.applyCaution({ level: 1, sector: sector ?? sectorOf(S.s), replay: true });
  let past = false;
  for (let i = 0; i < 300 && !past; i++) {
    setB(B);
    A.act({ steer: 0, throttle: false, brake: true }, DT, 1);
    past = S.prog > B.prog;
  }
  A.headless(false);
  return past;
}

test("a stricken, retired, finished or pitting car may still be passed under the yellow; a slow healthy one may not", async () => {
  assert.equal(await overtakes((b) => { b.speed = 30; }), false, "a healthy car at 30 m/s was passed");
  assert.equal(await overtakes((b) => { b.speed = 2; }), true, "stricken: all but stopped");
  assert.equal(await overtakes((b) => { b.speed = 30; b.retired = true; }), true, "retired");
  assert.equal(await overtakes((b) => { b.speed = 30; b.finished = true; }), true, "finished");
  assert.equal(await overtakes((b) => { b.speed = 30; b.pitState = "in"; }), true, "pitting");
});

test("a fast car closing on a slow healthy one brakes in time; a flag with no sector holds lap-wide", async () => {
  const slow = (v) => (b) => { b.speed = v; };
  assert.equal(await overtakes(slow(30), { back: 100, vS: 70 }), false, "70 m/s ran past a healthy car at 30 m/s");
  assert.equal(await overtakes(slow(10), { back: 100, vS: 70 }), false, "70 m/s ran past a healthy car at 10 m/s");
  assert.equal(await overtakes(slow(30), { sector: -1 }), false, "sector -1 must hold everywhere");
});

test("no speed cap: a follower at the leader's pace is as quick under the yellow as on green, corners included", async () => {
  const A = g.apex;
  for (const [frac, back, v0, lead] of [[0.05, 100, 60, 60], [0.05, 60, 60, 60], [0.3, 40, 30, 45]]) {
    const dist = [];
    for (const flag of [false, true]) {
      await g.race("monza", "day", "dry");
      A.jump(0.6, 40, 0);
      A.headless(true);
      A.reset(0.6, 0, 0);
      A.caution(true);
      const d = (frac - 0.6) * g.G.track.total;
      A.rivals([{ dProg: d - back, dx: 0, speed: v0 }, { dProg: d, dx: 3, speed: lead }]);
      const [S] = g.G.cars.filter((c) => !c.isPlayer), p0 = S.prog;
      if (flag) g.G.applyCaution({ level: 1, sector: -1, replay: true });
      for (let i = 0; i < 300; i++) A.act({ steer: 0, throttle: false, brake: true }, DT, 1);
      dist.push(S.prog - p0);
      A.headless(false);
    }
    assert.ok(dist[1] > dist[0] * 0.99, `${back} m back at ${frac}: ${dist[1].toFixed(1)} m in 5 s under yellow, ${dist[0].toFixed(1)} m on green`);
  }
});

// #14774: a storm start runs behind the safety car with the whole field still short of the line. When unlapping
// opened (8 s), the leader's new lap made every car behind count as lapped, so holdCap let the AI drive past.
test("no lead-lap car passes another behind the safety car at a storm start (#14774)", async () => {
  const A = g.apex;
  A.caution(true);
  await g.race("monza", "day", "storm");
  A.headless(true);
  A.seed(17);
  const cars = g.G.cars;
  A.carRole(cars.findIndex((c) => c.isPlayer), { human: false });
  A.go();
  const passes = [];
  let order = cars.slice().sort((a, b) => b.prog - a.prog), scT = 0, split = false;
  for (let i = 0; i < Math.round(40 / DT); i++) {
    A.step(DT, 1);
    if (A.caution().level === 3) scT += DT;
    const now = cars.slice().sort((a, b) => b.prog - a.prog);
    if (scT > 8 && now[0].lap > now.at(-1).lap) split = true;
    if (scT > 8) now.forEach((c, k) => {
      if (order.indexOf(c) > k && healthy(order[k])) passes.push(`${(i * DT).toFixed(1)}s ${c.code}>${order[k].code}`);
    });
    order = now;
  }
  A.headless(false);
  assert.ok(scT > 30, `the safety car led the start (${scT.toFixed(1)} s)`);
  assert.ok(split, "the leader started a lap ahead of the tail after unlapping opened: the case under test");
  assert.deepEqual(passes, [], "lead-lap cars overtook behind the safety car");
});

// #16723: the hold to the line after a safety car capped the follower, but moveOn never asked for it, so rivals still
// pulled out to attack (about one held car-tick in ten). On the old source `attacking` and `latched` are not 0.
test("after a safety car no rival is in attack mode before its own line, and they attack again past it (#16723)", async () => {
  const { A, cars } = await startField();
  const RC = g.ctx.RaceControl;
  A.caution({ force: 3, cause: "test" });
  A.step(DT, Math.round(60 / DT));
  A.caution({ force: 0 });
  let held = 0, attacking = 0, latched = 0, after = 0;
  for (let i = 0; i < Math.round(120 / DT); i++) {
    A.step(DT, 1);
    for (const c of cars) {
      if (c.retired || c.finished) continue;
      if (RC.lineHeld(c)) { held++; if (c.atkOn) attacking++; if (c.passOf) latched++; }
      else if (c.atkOn) after++;
    }
  }
  A.headless(false);
  A.caution(false);
  assert.ok(held > 10000, `the field was held to the line (${held} car-ticks)`);
  assert.equal(attacking, 0, `${attacking} of ${held} held car-ticks in attack mode`);
  assert.equal(latched, 0, `${latched} held car-ticks with a pass under way`);
  assert.ok(after > 1000, `rivals attack again after their own line (${after} car-ticks)`);
});

// ── #16723 m2: NO PASSING on the flag chip until the player's own line ────────────────────────────────────────────────
// Once the safety car is in, a pass before the line still costs a penalty (#16707), and the only sign of it was a 4 s
// banner. Here with its AI twin above: the real flag machine, the real HUD tick, the shell's own #hud-flag.
let flag = null;
const playerHeld = () => g.ctx.RaceControl.lineHeld(g.G.player);
function hud() {
  flag = g.sandbox.document.getElementById("hud-flag");
  g.G.refreshHud(true);
  return flag.hidden ? null : flag.textContent;
}
// A race in which the safety car has just come in and nobody has reached the line yet.
async function safetyCarIn() {
  await g.race("monza", "day", "dry", { laps: 5 });
  g.apex.caution(true); g.apex.go(); g.step(300);
  assert.equal(hud(), null, "green: no chip");
  assert.equal(playerHeld(), false);
  g.apex.caution({ force: 3, cause: "test" }); g.step(10);
  assert.equal(hud(), "SAFETY CAR");
  assert.equal(flag.className, "flag-sc");
  g.apex.caution({ force: 0 }); g.step(2);
  assert.equal(g.apex.caution().level, 0, "the flag itself is green");
  assert.equal(playerHeld(), true, "the player is still short of the line");
}
function crossLine() {
  const me = g.G.player;
  me.lap += 1; g.step(1);
  assert.equal(playerHeld(), false, "over the line");
}

test("the chip reads NO PASSING in the safety car's colour until the player's own line, then goes", async () => {
  await safetyCarIn();
  assert.equal(hud(), "NO PASSING");
  assert.equal(flag.className, "flag-sc", "the safety car's own colour class");
  g.step(600);   // 10 s on: the banner is long gone
  assert.equal(playerHeld(), true);
  assert.equal(hud(), "NO PASSING", "it outlasts the banner");
  crossLine();
  assert.equal(hud(), null, "off at the player's line");
});

test("a screen reader does not hear the mark", async () => {
  // What the HUD sends to the one live region at flag priority: the radio banners queue there too, at their own.
  const LR = g.ctx.LiveRegion, said = [];
  g.ctx.LiveRegion = { ...LR, say: (text, kind) => { if (kind === "flag") said.push(text); return LR.say(text, kind); } };
  try {
    await safetyCarIn();
    assert.deepEqual(said, ["RACE CONTROL: SAFETY CAR"], "the real flag is heard, once: the recorder works");
    for (let i = 0; i < 5; i++) { g.step(6); assert.equal(hud(), "NO PASSING"); }
    crossLine(); hud();
    assert.equal(said.length, 1, "the mark coming and going is no flag change");
  } finally { g.ctx.LiveRegion = LR; }
  assert.equal(flag.getAttribute("role"), null, "the chip is no live region");
});

test("a give-back window, a new flag and a blue flag keep priority over the mark", async () => {
  await safetyCarIn();
  const G = g.G, real = G.cautionInfo, green = real();
  const swap = (fn) => Object.defineProperty(G, "cautionInfo", { value: fn, configurable: true, writable: true });
  try {
    swap(() => ({ ...green, level: 0, owed: 1, owedT: 3.2, owedCode: "VER" }));
    assert.equal(hud(), "LET VER BY 4s");
    swap(() => ({ ...green, level: 1, sector: 1 }));
    assert.equal(hud(), "YELLOW S2");
    assert.equal(flag.className, "flag-yellow");
  } finally { swap(real); }
  assert.equal(hud(), "NO PASSING", "back once the window closes");

  const me = G.player, lapper = G.cars.find((c) => c !== me), was = { prog: lapper.prog, speed: lapper.speed, mine: me.speed };
  me.speed = 50; lapper.speed = 60; lapper.prog = me.prog + G.track.total - 15;
  assert.equal(hud(), "BLUE FLAG " + lapper.code);
  assert.equal(flag.dataset.flag, "blue");
  assert.equal(flag.className, "", "not in the safety car's colour");
  lapper.prog = was.prog; lapper.speed = was.speed; me.speed = was.mine;
  assert.equal(hud(), "NO PASSING");
  assert.equal(flag.dataset.flag, undefined);
});

test("no mark where no pass is judged: a player who is out, practice, a replayed car", async () => {
  await safetyCarIn();
  const G = g.G, RR = G.realRace, owns = RR.owns;
  assert.equal(hud(), "NO PASSING");
  G.practice = true;
  assert.equal(hud(), null, "practice");
  G.practice = false;
  assert.equal(hud(), "NO PASSING");
  RR.owns = (c) => c === G.player;
  try { assert.equal(hud(), null, "WATCH drives the car"); } finally { RR.owns = owns; }
  assert.equal(hud(), "NO PASSING");
  G.player.retired = true;
  assert.equal(hud(), null, "retired");
});

test("with the colour-blind cues on, the mark carries the safety car's cue", async () => {
  await safetyCarIn();
  const A11y = g.ctx.A11yOpts;
  g.ctx.A11yOpts = { ...A11y, cuesOn: () => true };
  try {
    hud();
    assert.equal(flag.dataset.flagCue, "sc");
    crossLine(); hud();
    assert.equal(flag.dataset.flagCue, undefined);
  } finally { g.ctx.A11yOpts = A11y; }
});
