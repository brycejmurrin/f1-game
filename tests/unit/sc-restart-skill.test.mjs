/* sc-restart-skill.test.mjs — safety car restart as a skill (#13593).
 *
 * Pins the leader pace band, seeded AI restart point, SC-pace cooling and
 * weave heat for player and AI, unlap ordering and message, cautions opt-in,
 * and seed reproducibility. Pure VM: RaceControl + TyreModel, no browser.
 *
 * Run: node --test tests/unit/sc-restart-skill.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

function loadRace() {
  const ctx = withM4(vm.createContext({
    Math, JSON, Object, Array, String, Number, isNaN, isFinite, console,
    DebrisWorld: { active: () => false, hazards: () => null },
  }));
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx,
    { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}

function loadTyre() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
                   "js/car/parts.js", "js/physics/tyre-model.js", "js/race/weather-arc.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("TyreModel", ctx);
}

function car(over) {
  return Object.assign({
    lap: 3, prog: 0, s: 0, speed: 40, human: false, retired: false, finished: false,
    steerCommand: 0, _scWeave: 0,
  }, over);
}

function field() {
  const leader = car({ human: true, lap: 3, prog: 3000, s: 3000, steerCommand: 0 });
  const p2 = car({ lap: 3, prog: 2900, s: 2900 });
  const lapped = car({ lap: 2, prog: -2200, s: 2800 });   // 200 m back on the road, a full 5000 m lap by progress
  const cars = [leader, p2, lapped];
  return { leader, p2, lapped, cars, ranked: [leader, p2, lapped] };
}

function makeCtx(over = {}, savedCaution = true) {
  const saved = new Map();
  if (savedCaution !== undefined) saved.set("caution", savedCaution);
  const notes = [];
  const f = over.field || field();
  const ctx = Object.assign({
    state: "race",
    ranked: f.ranked,
    cars: f.cars,
    player: f.leader.human ? f.leader : f.cars.find((c) => c.human) || f.leader,
    track: { total: 5000 },
    seed: 7,
    simSeed: () => ctx.seed,
    raceT: 10,
    netPlay: { active: () => false, ownsRaceControl: () => true, reportCaution() {} },
    store: {
      get: (k, d) => (saved.has(k) ? saved.get(k) : d),
      set: (k, v) => saved.set(k, v),
    },
    announce: (text) => { notes.push(text); return true; },
    notes,
    field: f,
  }, over);
  ctx.simSeed = () => ctx.seed;
  return ctx;
}

function flySc(rc) {
  rc.hold(3, "SAFETY CAR");
  rc.update(1 / 60);
}

// game.js asks scQueueFrac for every car on every SC step; that call hands the machine its field.
function capField(ctx) {
  return ctx.cars.map((c) => RC.scQueueFrac(c, ctx.cars, 5000, ctx.ranked[0], 90));
}

function cueRestart(rc) {
  const snap = rc.snapshot();
  snap.caution.endCued = true;
  rc.load(snap);
  rc.update(1 / 60);
}

const RC = loadRace();
const SK = RC.scSkill;
const TY = loadTyre();

test("leader pace band: clamp holds [RESTART_LO, RESTART_HI], player leader cap is the top", () => {
  RC.create(makeCtx()).reset();
  assert.equal(SK.clampLeaderPace(0.10), SK.RESTART_LO);
  assert.equal(SK.clampLeaderPace(0.90), SK.RESTART_HI);
  assert.equal(SK.clampLeaderPace(0.50), 0.50);
  assert.ok(SK.RESTART_LO < SK.SC_PACE && SK.SC_PACE < SK.RESTART_HI);

  const ctx = makeCtx();
  const rc = RC.create(ctx);
  flySc(rc);
  cueRestart(rc);
  assert.equal(RC.scQueueFrac(ctx.field.leader, ctx.cars, 5000, ctx.field.leader, 90), SK.RESTART_HI,
    "a leading player may run up to the top of the restart band");
  rc.reset();
});

test("seeded AI restart: same seed, same punch-it point; another seed differs", () => {
  const u1 = SK.restartU(11);
  const u1b = SK.restartU(11);
  const u2 = SK.restartU(99);
  assert.equal(u1, u1b);
  assert.notEqual(u1, u2);

  function aiPaceAt(seed, gone) {
    const leader = car({ human: false, lap: 3, prog: 1000, s: 1000 });
    const cars = [leader, car({ lap: 3, prog: 900 })];
    const ctx = makeCtx({
      seed, cars, ranked: cars, player: null,
      field: { leader, cars, ranked: cars },
    });
    ctx.player = null;
    const rc = RC.create(ctx);
    flySc(rc);
    cueRestart(rc);
    RC.scQueueFrac(leader, cars, 5000, leader, 90);
    leader.prog = 1000 + gone;
    rc.update(1 / 60);
    const pace = RC.scQueueFrac(leader, cars, 5000, leader, 90);
    const u = RC.scSkill.live().restartU;
    rc.reset();
    return { pace, u };
  }

  const a = aiPaceAt(11, 0);
  const b = aiPaceAt(11, 0);
  assert.equal(a.pace, b.pace);
  assert.equal(a.pace, SK.SC_PACE, "an AI leader holds SC pace at the cue");
  assert.equal(a.u, SK.restartU(11));
  // Live window is ~15 s at SC pace (vTop 90 → ~608 m), not a full lap.
  const liveGone = 90 * SK.SC_PACE * 15;
  const lateA = aiPaceAt(11, liveGone);
  const lateB = aiPaceAt(99, liveGone);
  assert.ok(lateA.pace > SK.SC_PACE && lateA.pace <= SK.RESTART_HI,
    "seed 11 punches inside the live cue window");
  assert.ok(lateB.pace > SK.SC_PACE && lateB.pace <= SK.RESTART_HI,
    "seed 99 punches inside the live cue window");
  const mid = [3, 7, 11, 42, 99].map((seed) => aiPaceAt(seed, liveGone * 0.5).pace);
  assert.ok(new Set(mid).size > 1, "seeded punch-it points differ inside the live window");
  assert.equal(aiPaceAt(11, liveGone).pace, lateA.pace);
});

test("tyres cool at SC pace through the existing thermal step", () => {
  const { tempInto } = TY._t;
  const hot = 110, bulk = 108, load = 1.1, amb = 30, track = 48, life = 0.74, dt = 1;
  const race = tempInto([0, 0], hot, bulk, load, 0.95, amb, track, life, 0, dt, 0);
  const sc = tempInto([0, 0], hot, bulk, load, 0.45, amb, track, life, 0, dt, 0);
  assert.ok(sc[0] < race[0], `SC pace must cool faster than racing pace (${sc[0].toFixed(2)} vs ${race[0].toFixed(2)})`);
  assert.ok(sc[0] < hot, "SC pace must drop a hot set");
});

test("weaving adds modest heat for the player and the AI", () => {
  const env = {
    lapsTarget: 10, track: { total: 5000, def: {} }, LAT_REF: 22,
    aTop: () => 7, vTop: () => 90, raceWeather: "dry", raceTyreWear: "real",
  };
  function run(human, weave) {
    const s = TY.create(env); s.setLevel("real");
    const c = { human, speed: 40, consistency: 0.75, accSm: 0, lap: 2, skidIntensity: 0, _scWeave: weave };
    s.fit(c, { id: "t", code: "M", life: 0.74, off: 0, tread: 0, colour: [1, 1, 1] });
    c.tyreTs = 95; c.tyreTb = 93;
    for (let i = 0; i < 30; i++) s.update(c, 1);
    return c.tyreTs;
  }
  const pCool = run(true, 0), pWeave = run(true, 0.8);
  const aCool = run(false, 0), aWeave = run(false, 0.65);
  assert.ok(pWeave > pCool, `player weave must add heat (${pWeave.toFixed(2)} vs ${pCool.toFixed(2)})`);
  assert.ok(aWeave > aCool, `AI weave must add heat (${aWeave.toFixed(2)} vs ${aCool.toFixed(2)})`);
  assert.ok(pWeave - pCool < 12, "weave heat stays modest");
  const ai = { human: false, speed: 40, consistency: 0.75, accSm: 0, lap: 2, skidIntensity: 0, _scWeave: 0.65 };
  const s = TY.create(env); s.setLevel("real");
  s.fit(ai, { id: "t", code: "M", life: 0.74, off: 0, tread: 0, colour: [1, 1, 1] });
  ai.tyreTs = 70; ai.tyreTb = 68;
  for (let i = 0; i < 30; i++) s.update(ai, 1);
  assert.equal(ai.tyreGrain || 0, 0, "AI weave heats the tyre and does not grain it");
});

test("unlap ordering and LAPPED CARS MAY NOW OVERTAKE", () => {
  const ctx = makeCtx();
  const rc = RC.create(ctx);
  flySc(rc);
  capField(ctx);
  for (let i = 0; i < 9; i++) rc.update(1);
  assert.ok(ctx.notes.some((m) => m === "LAPPED CARS MAY NOW OVERTAKE"), "the director's unlap call goes out: " + JSON.stringify(ctx.notes));
  assert.ok(ctx.notes.some((m) => m === "TYRES COOLING, WEAVE"));
  assert.equal(RC.scSkill.live().unlap, true);
  const order = SK.unlapOrder(ctx.cars, ctx.field.leader);
  assert.deepEqual(Array.from(order, (c) => c.prog), [3000, 2900, -2200],
    "lead-lap cars keep order; the lapped car rejoins at the back");
  assert.equal(RC.holdCap(ctx.field.lapped, ctx.ranked, null), Infinity, "a lapped car may pass");
  assert.equal(RC.scQueueFrac(ctx.field.lapped, ctx.cars, 5000, ctx.field.leader, 90), SK.UNLAP_PACE);
  rc.reset();
});

function scOutFor(cars, seconds) {
  const ctx = makeCtx({ cars, ranked: cars, player: cars[0], field: { leader: cars[0], cars, ranked: cars } });
  const rc = RC.create(ctx);
  flySc(rc);
  for (let i = 0; i < seconds; i++) { capField(ctx); rc.update(1); }
  return { ctx, rc };
}

test("a lead-lap car is not lapped while the leader alone has crossed the line (#14774)", () => {
  const leader = car({ lap: 3, prog: 10005 }), p2 = car({ lap: 2, prog: 9998 }), p3 = car({ lap: 2, prog: 9965 });
  const { ctx, rc } = scOutFor([leader, p2, p3], 10);
  assert.equal(SK.live().unlap, true, "the unlap window is open");
  assert.equal(RC.scQueueFrac(p3, ctx.cars, 5000, leader, 90), SK.SC_PACE, "it queues at the SC pace");
  assert.equal(RC.holdCap(p2, ctx.ranked, null), 40, "and an AI car keeps its place behind the car ahead");
  assert.deepEqual(Array.from(SK.unlapOrder([p3, p2, leader], leader), (c) => c.prog), [10005, 9998, 9965]);
  rc.reset();
});

test("LAPPED CARS MAY NOW OVERTAKE waits for a running car a full lap down (#14774)", () => {
  const said = (ctx) => ctx.notes.filter((m) => m === "LAPPED CARS MAY NOW OVERTAKE").length;
  const leader = car({ lap: 3, prog: 10005 }), p2 = car({ lap: 2, prog: 9965 });
  const gone = car({ lap: 0, prog: 700, retired: true });
  const { ctx, rc } = scOutFor([leader, p2, gone], 10);
  assert.equal(said(ctx), 0, "nobody running is lapped: no call");
  p2.prog = 5005;
  for (let i = 0; i < 3; i++) { capField(ctx); rc.update(1); }
  assert.equal(said(ctx), 1, "a full lap down: called once");
  rc.reset();
});

test("a lapped car that has passed the leader heads round for the back of the queue (#14774)", () => {
  const leader = car({ lap: 3, prog: 10005 }), p2 = car({ lap: 2, prog: 9965 }), lapped = car({ lap: 2, prog: 5000 });
  const { ctx, rc } = scOutFor([leader, p2, lapped], 10);
  const frac = (c) => RC.scQueueFrac(c, ctx.cars, 5000, leader, 90);
  assert.equal(frac(lapped), SK.UNLAP_PACE, "still behind the leader on the road: it may pass");
  lapped.prog = 5010;   // 5 m ahead of the leader on the road
  assert.ok(frac(lapped) > SK.SC_PACE && frac(lapped) < SK.UNLAP_PACE, "past it: the queue's catch-up cap, still faster than the train");
  assert.equal(frac(leader), SK.SC_PACE, "the leader does not chase it");
  assert.ok(RC.holdCap(lapped, ctx.ranked, null) > 90, "no ceiling under vTop: the train is most of a lap ahead");
  lapped.prog = 9945;   // caught the tail
  assert.equal(frac(lapped), SK.SC_PACE, "it joins the back of the queue");
  assert.equal(SK.unlapOrder(ctx.cars, leader).at(-1), lapped);
  rc.reset();
});

test("followers run up to the leader's pace once it has gone at the restart (#14774)", () => {
  const setup = (human, guest) => {
    const leader = car({ human, lap: 3, prog: 1000 }), p2 = car({ lap: 3, prog: 980 }), p3 = car({ lap: 3, prog: 972 });
    const cars = [leader, p2, p3];
    const ctx = makeCtx({ cars, ranked: cars, player: leader, field: { leader, cars, ranked: cars } });
    const rc = RC.create(ctx);
    flySc(rc);
    cueRestart(rc);
    const frac = (c) => RC.scQueueFrac(c, cars, 5000, leader, 90);
    if (!guest) frac(leader);
    return { leader, p2, p3, rc, frac, ranked: cars };
  };
  const ai = setup(false);
  assert.equal(ai.frac(ai.p2), SK.SC_PACE, "before the leader goes the queue holds");
  for (const c of ai.ranked) c.prog += 90 * SK.SC_PACE * 15;
  assert.equal(ai.frac(ai.leader), SK.RESTART_HI, "the AI leader has gone");
  assert.ok(ai.frac(ai.p2) >= ai.frac(ai.leader), "P2 may match it");
  assert.equal(ai.frac(ai.p3), ai.frac(ai.p2), "and so may the car behind, wherever it sits in cars[]");
  assert.equal(RC.holdCap(ai.p3, ai.ranked, null), 40, "holdCap still stops an AI pass");
  ai.rc.reset();

  // A networked guest never asks for the host-driven leader: its own car must mark the cue.
  const net = setup(false, true);
  assert.equal(net.frac(net.p2), SK.SC_PACE);
  for (const c of net.ranked) c.prog += 90 * SK.SC_PACE * 15;
  assert.equal(net.frac(net.p2), SK.RESTART_HI, "a guest follows the host's AI leader too");
  net.rc.reset();

  const me = setup(true);
  me.leader.speed = 90 * 0.40;
  assert.equal(me.frac(me.p2), SK.SC_PACE, "a leading player backing the field up releases nobody");
  me.leader.speed = 90 * 0.52;
  assert.ok(Math.abs(me.frac(me.p2) - 0.52) < 1e-9, "the player's actual speed is the pace");
  me.leader.speed = 90 * 0.8;
  assert.equal(me.frac(me.p2), SK.RESTART_HI, "never past the top of the restart band");
  me.rc.reset();
});

test("TYRES COOLING, WEAVE only when tyre wear is on (#14992)", () => {
  const savedOff = new Map([["caution", true], ["tyreWear", "off"]]);
  const ctxOff = makeCtx({ store: { get: (k, d) => (savedOff.has(k) ? savedOff.get(k) : d), set: (k, v) => savedOff.set(k, v) } });
  const rcOff = RC.create(ctxOff);
  flySc(rcOff);
  for (let i = 0; i < 12; i++) rcOff.update(1);
  assert.equal(ctxOff.notes.some((m) => m === "TYRES COOLING, WEAVE"), false, "wear off: no tyre cue");
  rcOff.reset();

  const savedOn = new Map([["caution", true], ["tyreWear", "real"]]);
  const ctxOn = makeCtx({ store: { get: (k, d) => (savedOn.has(k) ? savedOn.get(k) : d), set: (k, v) => savedOn.set(k, v) } });
  const rcOn = RC.create(ctxOn);
  flySc(rcOn);
  for (let i = 0; i < 3; i++) rcOn.update(1);
  assert.ok(ctxOn.notes.some((m) => m === "TYRES COOLING, WEAVE"), "wear on: tyre cue is sent");
  rcOn.reset();
});

test("cautions opt-in: CAUTIONS off raises no restart, unlap, weave or call", () => {
  const ctx = makeCtx({}, false);
  const rc = RC.create(ctx);
  rc.hold(3, "SAFETY CAR");
  for (let i = 0; i < 12; i++) rc.update(1);
  assert.equal(rc.level, 3, "a script hold still flies the SC");
  assert.equal(RC.scSkill.live().on, false);
  assert.equal(RC.scSkill.live().unlap, false);
  assert.equal(RC.scSkill.live().restart, false);
  assert.deepEqual(ctx.notes.filter((m) => /LAPPED CARS|TYRES COOLING/.test(m)), []);
  assert.equal(ctx.field.lapped._scWeave || 0, 0);
  assert.equal(RC.scQueueFrac(ctx.field.leader, ctx.cars, 5000, ctx.field.leader, 90), SK.SC_PACE);
  rc.reset();
});

test("guest follows the host restart cue and unlap from the CAUTION snapshot", () => {
  const sent = [];
  const hostCtx_ = makeCtx({
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push({ ...d, sectors: d.sectors && d.sectors.slice() }) },
  });
  const host = RC.create(hostCtx_);
  flySc(host);
  cueRestart(host);
  const live = host.snapshot();
  const snap = Object.assign({}, sent.at(-1) || {}, {
    level: live.caution.level, sinceT: live.caution.sinceT,
    endCued: live.caution.endCued, wxR: live.wxR,
  });
  assert.equal(snap.level, 3);
  assert.equal(snap.endCued, true, "the restart cue is on the host state the wire carries");
  assert.equal(typeof snap.wxR, "number");

  const guestField = field();
  const guestCtx = makeCtx({
    field: guestField, cars: guestField.cars, ranked: guestField.ranked, player: guestField.leader,
    netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} },
  });
  const guest = RC.create(guestCtx);
  assert.equal(guest.apply(snap), true);
  guest.update(1 / 60);
  assert.equal(RC.scSkill.live().on, true, "a guest arms SC skill from the applied flag");
  assert.equal(RC.scSkill.live().restart, true, "a guest opens the restart window from endCued");
  assert.equal(RC.scQueueFrac(guestField.leader, guestField.cars, 5000, guestField.leader, 90), SK.RESTART_HI,
    "the guest leader gets the same restart cap as the host");

  const noCue = Object.assign({}, snap, { endCued: false, wxR: 0, sinceT: 0 });
  const guest2Field = field();
  const guest2 = RC.create(makeCtx({
    field: guest2Field, cars: guest2Field.cars, ranked: guest2Field.ranked, player: guest2Field.leader,
    netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} },
  }));
  guest2.apply(noCue);
  guest2.update(1 / 60);
  assert.equal(RC.scSkill.live().restart, false);
  assert.equal(RC.scQueueFrac(guest2Field.leader, guest2Field.cars, 5000, guest2Field.leader, 90), SK.SC_PACE,
    "without the host cue the guest leader stays at SC pace");

  guest.apply(Object.assign({}, snap, { sinceT: 9, endCued: false, wxR: 0 }));
  for (let i = 0; i < 2; i++) guest.update(1);
  assert.equal(RC.scSkill.live().unlap, true, "a guest opens unlap from the aged host sinceT");
  assert.equal(RC.holdCap(guestField.lapped, guestField.ranked, null), Infinity);
  host.reset();
  guest.reset();
  guest2.reset();
});

test("guest with local CAUTIONS off still follows host SC skill from the snapshot", () => {
  const sent = [];
  const hostCtx = makeCtx({
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push({ ...d, sectors: d.sectors && d.sectors.slice() }) },
  });
  const host = RC.create(hostCtx);
  flySc(host);
  cueRestart(host);
  const live = host.snapshot();
  const snap = Object.assign({}, sent.at(-1) || {}, {
    level: live.caution.level, sinceT: live.caution.sinceT,
    endCued: live.caution.endCued, wxR: live.wxR,
  });

  const guestField = field();
  const guestCtx = makeCtx({
    field: guestField, cars: guestField.cars, ranked: guestField.ranked, player: guestField.leader,
    netPlay: { active: () => true, ownsRaceControl: () => false, reportCaution() {} },
  }, false);
  const guest = RC.create(guestCtx);
  host.reset(); // host and guest share the SC skill state: clear it so only the guest can set it
  assert.equal(RC.scSkill.live().on, false);
  assert.equal(guest.apply(snap), true);
  guest.update(1 / 60);
  assert.equal(RC.scSkill.live().on, true, "CAUTIONS off locally must not clear a guest's SC skill");
  assert.equal(RC.scSkill.live().restart, true, "guest keeps the host restart window with local CAUTIONS off");
  assert.equal(RC.scQueueFrac(guestField.leader, guestField.cars, 5000, guestField.leader, 90), SK.RESTART_HI);

  guest.apply(Object.assign({}, snap, { sinceT: 9, endCued: false, wxR: 0 }));
  for (let i = 0; i < 2; i++) guest.update(1);
  assert.equal(RC.scSkill.live().unlap, true, "guest keeps unlap from host sinceT with local CAUTIONS off");
  guest.reset();
});

test("ending the safety car clears weave heat on the cars that were stamped", () => {
  const ctx = makeCtx();
  const rc = RC.create(ctx);
  flySc(rc);
  ctx.field.leader.steerCommand = 0.8;
  RC.scQueueFrac(ctx.field.leader, ctx.cars, 5000, ctx.field.leader, 90);
  assert.ok(ctx.field.leader._scWeave > 0);
  assert.equal(ctx.field.p2._scWeave, 0.65);
  rc.reset();
  assert.equal(ctx.field.leader._scWeave, 0);
  assert.equal(ctx.field.p2._scWeave, 0);
});

test("determinism: two runs with the same seed match restartU, AI pace and unlap order", () => {
  function once(seed) {
    const leader = car({ human: false, lap: 4, prog: 1200 });
    const p2 = car({ lap: 4, prog: 1100 });
    const lapped = car({ lap: 3, prog: -3900 });   // a full 5000 m lap down
    const cars = [leader, p2, lapped];
    const ctx = makeCtx({ seed, cars, ranked: cars, player: null, field: { leader, cars, ranked: cars } });
    ctx.player = { tyreTs: 90 };
    const rc = RC.create(ctx);
    flySc(rc);
    cueRestart(rc);
    RC.scQueueFrac(leader, cars, 5000, leader, 90);
    leader.prog = 1200 + 90 * SK.SC_PACE * 15;
    rc.update(1 / 60);
    for (let i = 0; i < 9; i++) rc.update(1);
    const out = {
      u: RC.scSkill.live().restartU,
      pace: RC.scQueueFrac(leader, cars, 5000, leader, 90),
      order: Array.from(SK.unlapOrder(cars, leader), (c) => c.prog),
      notes: Array.from(ctx.notes),
    };
    rc.reset();
    return out;
  }
  assert.deepEqual(once(42), once(42));
  assert.notEqual(once(42).u, once(43).u);
});

// #16707 m1 (B5.13.2(c)): no passing after the safety car until each car's own next crossing of the line.
test("after a safety car each car is held until it crosses the line, and the player is told; a VSC, a red flag and CAUTIONS off hold nobody", () => {
  const NOTE = "NO PASSING UNTIL THE LINE";
  const setup = (level) => {
    const stills = [], ctx = makeCtx();
    ctx.announce = (text, s, kind, still) => { ctx.notes.push(text); if (text === NOTE) stills.push(still); return true; };
    const rc = RC.create(ctx); rc.reset();
    rc.hold(level, "test"); rc.update(1 / 60); RC.beginLineStep(ctx.cars);
    return { ctx, rc, stills, told: () => ctx.notes.filter((n) => n === NOTE).length };
  };
  const a = setup(3), { leader, p2, lapped } = a.ctx.field;
  assert.equal(RC.lineHeld(leader), false, "under the safety car itself the flag's own rule applies");
  a.rc.hold(0); RC.beginLineStep(a.ctx.cars);
  assert.equal(a.rc.level, 0);
  for (const c of a.ctx.cars) assert.equal(RC.lineHeld(c), true, "held, each on its own lap");
  assert.equal(RC.passLevel(leader, 0), 3, "a pass is judged as under the safety car");
  assert.equal(RC.passLevel(leader, 2), 2, "a flag that flies speaks for itself");
  assert.equal(a.told(), 1);
  assert.equal(a.stills[0](), true);
  leader.lap--; RC.beginLineStep(a.ctx.cars);
  assert.equal(RC.lineHeld(leader), true, "reversing over the line is not the end of the lap");
  leader.lap++; RC.beginLineStep(a.ctx.cars);
  leader.lap++;
  assert.equal(RC.lineHeld(leader), true, "the crossing step is judged by the rule it began under");
  RC.beginLineStep(a.ctx.cars);
  assert.equal(RC.lineHeld(leader), false, "over the line: racing");
  assert.equal(RC.passLevel(leader, 0), 0);
  assert.equal(a.stills[0](), false, "a queued notice is dropped once it is not true");
  assert.ok(RC.lineHeld(p2) && RC.lineHeld(lapped), "the cars behind are still short of it");
  a.rc.hold(2, "VSC"); a.rc.hold(0);
  assert.equal(a.told(), 1, "a later VSC does not repeat it to a player already over the line");
  a.rc.setEnabled(false);
  assert.equal(RC.lineHeld(p2), false, "CAUTIONS off");

  const v = setup(2);
  v.rc.hold(0); RC.beginLineStep(v.ctx.cars);
  assert.ok(v.ctx.cars.every((c) => !RC.lineHeld(c)), "a VSC ends at once");
  assert.equal(v.told(), 0);

  const s = setup(3);
  s.rc.hold(2, "VSC"); RC.beginLineStep(s.ctx.cars);
  assert.equal(s.told(), 0, "still neutralised");
  s.rc.hold(0);
  assert.equal(RC.lineHeld(s.ctx.field.leader), true, "a safety car that ends through a VSC still holds");
  assert.equal(s.told(), 1);

  const r = setup(3);
  r.rc.apply({ level: 4 }); RC.beginLineStep(r.ctx.cars); r.rc.apply({ level: 0 });
  assert.ok(r.ctx.cars.every((c) => !RC.lineHeld(c)), "a red flag restarts from the grid");
  r.rc.reset();
});
