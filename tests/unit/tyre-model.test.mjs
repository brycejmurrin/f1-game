/* tyre-model.test.mjs — the tyre wear model's rules, in a VM.
 *
 * Three things this file exists to pin, in descending order of how badly a
 * regression would hurt:
 *
 *  1. OFF IS A TRUE NO-OP. Every multiplier the driving model reads is exactly
 *     1 while TYRE WEAR is off. That is what lets
 *     tests/specs/physics-characterization.spec.js stay bit-identical, and it is
 *     the promise the whole staged rollout rests on.
 *  2. LIFE IS A FRACTION OF THE SCHEDULED DISTANCE, not a lap count. Real deg
 *     over 25 laps accumulates ~1.5 s against a ~21 s pit loss, so a literal
 *     port of real rates would mean no stop is ever worth making at any distance
 *     this game offers (docs/research/TYRE-STRATEGY-DESIGN.md §4). Every
 *     assertion about stint length below is really an assertion about that.
 *  3. THE CATALOG'S `life` LADDER IS USABLE. tools/car/parts-ladder.mjs
 *     deliberately does NOT score life (its header says why at length), so this
 *     is the only guard on it: life trends against grip, every row is inside the
 *     model's clamp, and the spread is a real strategy range at real distances.
 *
 * Run: node --test tests/unit/tyre-model.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");




function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js",
                   "js/car/parts.js", "js/physics/tyre-model.js",
                   "js/race/weather-arc.js"]) {   // arcFrac reads WeatherArc.TAU_DRY at call time (#12621)
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { T: vm.runInContext("TyreModel", ctx), Parts: vm.runInContext("Parts", ctx), grip: ctx.PhysicsConsts.WET_GRIP };
}
// The step chain in the old keyword form, over the positional helpers (TyreModel._t, #10142).
function fronts(T) {
  return {
    stepTemp: (ts, tb, { load, vFrac, amb, track, life, slide, dt, tread }) => T._t.tempInto([0, 0], ts, tb, load, vFrac, amb, track, life, slide, dt, tread),
    stepGrain: (grain, { ts, life, slide, dt, tread }) => T._t.grainStep(grain, ts, life, slide, dt, tread),
    stepBlister: (blister, { tb, life, dt, tread }) => T._t.blisterStep(blister, tb, life, dt, tread),
    axleShare: (c, aTop) => { const d = T._t.axleTilt(c, aTop); return [1 + d, 1 - d]; },
  };
}
const { T, Parts } = load();
const { stepTemp, stepGrain, stepBlister, axleShare } = fronts(T);
const TYRES = Parts.CATALOG.find((c) => c.id === "tyres").options;

test("fitting a set owns explicit tread and rebuilds modifiers without accumulation", () => {
  const s = ctxFor();
  const base = { speed: 1.1, accel: 0.9, cornering: 1.05, braking: 1.02 };
  const car = { lap: 3, flatSpot: 0.8, tread: 0, tyreBaseMods: base, mods: {} };
  const wet = T.optionRecord(TYRES.find((o) => o.id === "wet_full"));
  const soft = T.optionRecord(TYRES.find((o) => o.id === "soft"));

  s.fit(car, wet);
  assert.equal(car.flatSpot, 0, "fresh tyres clear flat-spot damage");
  assert.equal(car.tread, 2, "the fitted set, not the garage choice, owns weather grip");
  // A treaded set costs the player what it costs the AI (#5289): wear off, nothing.
  // These two lines REPLACE the catalog row's stats (0.88 / 0.90), which made a
  // human ~11% slower than an AI on the same set and the same grip.
  assert.equal(car.mods.speed, base.speed);
  assert.equal(car.mods.cornering, base.cornering);

  s.fit(car, soft);
  const once = { ...car.mods };
  s.fit(car, soft);
  assert.deepEqual(car.mods, once, "refitting must rebuild from the tyre-free base");
  assert.equal(car.mods.speed, base.speed * 0.97);
  assert.equal(car.mods.cornering, base.cornering * 1.12);
});

test("a wet or inter set costs a human exactly what it costs an AI: 1 + off on vmax with wear on, nothing else (#5289)", () => {
  const base = { speed: 1.1, accel: 0.9, cornering: 1.05, braking: 1.02 };
  const env = { lapsTarget: 5, track: { total: 5386, def: {} }, LAT_REF: 22, raceTyreWear: "off" };
  const s = T.create(env);
  const sets = [T.classRecord("wet"), T.classRecord("inter"),
                T.optionRecord(TYRES.find((o) => o.id === "wet_full")), T.optionRecord(TYRES.find((o) => o.id === "intermediate"))];
  for (const level of ["off", "light", "real"]) {
    s.setLevel(level);
    for (const rec of sets) {
      const car = { human: true, tread: 0, tyreBaseMods: base, mods: {} };
      s.fit(car, rec);
      // game.js: an AI's vmax takes (1 + c.tyre.off) with wear on and nothing with it off; a
      // human's takes mods.speed. Same set, same loss.
      const ai = s.on() ? 1 + T.classRecord(T.classForTread(rec.tread)).off : 1;
      assert.equal(car.mods.speed, base.speed * ai, `${level} ${rec.id}: speed`);
      for (const k of ["accel", "cornering", "braking"]) assert.equal(car.mods[k], base[k], `${level} ${rec.id}: ${k}`);
      assert.equal(car.tread, rec.tread, "the set still owns its tread (weather grip)");
    }
  }
  // The session's applyCompound (game.js recomputePlayerMods) agrees with fit.
  s.setLevel("real");
  const car = { human: true, tread: 0, tyreBaseMods: base, mods: {} };
  s.applyCompound(car, T.classRecord("wet"));
  assert.equal(car.mods.speed, base.speed * (1 + T.classRecord("wet").off));
  // A slick still carries its catalog row: the dry compound pace lives in mods.
  s.fit(car, T.optionRecord(TYRES.find((o) => o.id === "soft")));
  assert.equal(car.mods.cornering, base.cornering * 1.12);
});

test("the inter and wet class records carry no mods: a treaded set costs 1 + off via wetModsFor (#11720 T1)", () => {
  for (const cls of ["inter", "wet"]) {
    assert.equal(T.AI_CLASS[cls].mods, undefined, `AI_CLASS.${cls} authors no mods`);
    assert.equal(T.classRecord(cls).mods, null, `classRecord("${cls}") carries no mods`);
  }
});

test("lateralCurve's front path reads floor and fallW when given, and defaults to the front's (#11720 T2)", () => {
  const { CURVE_FLOOR, CURVE_FALL_W } = T._t;
  assert.notEqual(T.lateralCurve(3, 0.5, 1), T.lateralCurve(3), "a custom floor/fall width changes the front's fall");
  assert.equal(T.lateralCurve(3, CURVE_FLOOR, CURVE_FALL_W), T.lateralCurve(3), "the defaults are the front's constants");
  assert.equal(T.lateralCurve(-3, 0.5, 1), -T.lateralCurve(3, 0.5, 1), "odd in x");
  assert.equal(T.lateralCurve(0.5, 0.5, 1), T.lateralCurve(0.5), "the rising side ignores floor/fallW");
});

test("wear OFF: a garage slick follows the weather's tread; a garage wet set, wear on and the AI sentinel do not (#5253)", () => {
  const slick = T.optionRecord(TYRES.find((o) => o.id === "soft")), inter = TYRES.find((o) => o.id === "intermediate");
  let wet = 0;
  const env = { lapsTarget: 5, track: { total: 5386, def: {} }, LAT_REF: 22, raceTyreWear: "off",
              raceWeather: "dry", weatherArc: null, trackWetness: () => wet };
  const s = T.create(env);
  const car = { human: true, tread: 0, tyreOpt: TYRES.find((o) => o.id === "soft"), tyreBaseMods: { speed: 1, accel: 1, cornering: 1, braking: 1 }, mods: {} };
  s.fit(car, slick);
  assert.equal(car.wxFollow, true);
  const key = JSON.stringify([car.tread, car.mods]);
  wet = 1; env.raceWeather = "rain"; s.update(car, 1 / 60);
  assert.equal(car.tyre.code, "W"); assert.equal(T.treadOf(car, "rain", 1), 2);
  wet = 0.5; env.raceWeather = "wet"; s.update(car, 1 / 60);
  assert.equal(car.tyre.code, "I"); assert.equal(T.treadOf(car, "wet", 0.5), 1);
  wet = 0; env.raceWeather = "dry"; s.update(car, 1 / 60);
  assert.equal(car.tyre.id, "soft"); assert.equal(T.treadOf(car, "dry", 0), 0);
  assert.equal(JSON.stringify([car.tread, car.mods]), key, "c.tread / c.mods (the session-record key) never move");
  // A treaded set the player chose stays theirs; an explicit tread on it is honoured.
  const own = { human: true, tread: 0, tyreOpt: inter, tyreBaseMods: car.tyreBaseMods, mods: {} };
  s.fit(own, T.optionRecord(inter));
  assert.equal(own.wxFollow, false); assert.equal(T.treadOf(own, "dry", 0), 1);
  own.tread = 0; assert.equal(T.treadOf(own, "rain", 1), 0, "a caller's pinned tread wins");
  // The AI field keeps its sentinel; wear on keeps the fitted set (there is a pit lane).
  const ai = { tread: null }; s.fit(ai, T.classRecord("medium"));
  assert.equal(ai.wxFollow, false); assert.equal(T.treadOf(ai, "rain", 1), 2);
  s.setLevel("real");
  const on = { human: true, tread: 0, tyreOpt: car.tyreOpt, tyreBaseMods: car.tyreBaseMods, mods: {} };
  s.fit(on, slick);
  assert.equal(on.wxFollow, false); assert.equal(T.treadOf(on, "rain", 1), 0);
});

test("TYRE WEAR off→on without a refit stops weather-follow: the fitted set stays (#11838 P1)", () => {
  const slick = T.optionRecord(TYRES.find((o) => o.id === "soft"));
  let wet = 0;
  const env = { lapsTarget: 5, track: { total: 5386, def: {} }, LAT_REF: 22, raceTyreWear: "off", aTop: () => 7, vTop: () => 60,
              raceWeather: "dry", weatherArc: null, trackWetness: () => wet };
  const s = T.create(env);
  s.setLevel("off");
  const car = { human: true, tread: 0, tyreOpt: TYRES.find((o) => o.id === "soft"), tyreBaseMods: { speed: 1, accel: 1, cornering: 1, braking: 1 }, mods: {} };
  s.fit(car, slick);
  assert.equal(car.wxFollow, true, "precondition: a wear-off garage slick follows the weather");
  s.setLevel("real");
  wet = 1; env.raceWeather = "rain";
  s.update(car, 1 / 60);
  assert.equal(car.tyre.id, slick.id, "wear on: no compound change without a pit stop");
  // A change already in flight still completes its grip blend.
  s.setLevel("off"); s.update(car, 1 / 60);
  assert.equal(car.tyre.code, "W"); assert.ok(car.wxMix < 1);
  s.setLevel("real");
  for (let i = 0; i < 600; i++) s.update(car, 1 / 60);
  assert.equal(car.tyre.code, "W", "the set fitted at the switch stays");
  assert.equal(car.wxMix, 1, "the blend finishes");
});

test("fitting preserves the ordinary AI null-tread competent-field sentinel", () => {
  const s = ctxFor();
  const car = { lap: 1, tread: null };
  s.fit(car, T.classRecord("hard"));
  assert.equal(car.tread, null);
  assert.equal(car.tyre.tread, 0);
});

test("…but an AI with a pit plan (wear on) carries the tread of the set it is fitted", () => {
  // Left null, an AI still on slicks as the rain came in cornered on full wets.
  const s = ctxFor();
  const car = { lap: 1, tread: null, human: false, pitPlan: { start: "hard" } };
  s.fit(car, T.classRecord("wet"));
  assert.equal(car.tread, 2);
  s.fit(car, T.classRecord("soft"));
  assert.equal(car.tread, 0, "slicks in the rain are slicks");
});

test("an AI plan overrides a MY TEAM mate's saved starting tyre", () => {
  const savedWet = TYRES.find((o) => o.id === "wet_full");
  const mate = { human: false, tyreOpt: savedWet, pitPlan: { start: "hard" }, tyreClass: "soft" };
  const rec = T.startRecord(mate);
  assert.equal(rec.id, "hard");
  assert.equal(rec.tread, 0);

  const player = { human: true, tyreOpt: savedWet, pitPlan: { start: "hard" } };
  assert.equal(T.startRecord(player).id, "wet_full", "a player's reference plan must not choose their set");
});

test("wear OFF: a car on its own garage slick is fitted the weather's tread at the lights (no pit lane, no recourse)", () => {
  // Measured in the VM (silverstone, rain, TYRE WEAR off): player grip 0.72 on the
  // garage slick against an AI field at 0.97, PitLane.enabled() false all race.
  const slick = TYRES.find((o) => !o.wetTread), inter = TYRES.find((o) => o.wetTread === 1);
  const env = { lapsTarget: 5, track: { total: 5386, def: {} }, LAT_REF: 22, raceTyreWear: "off" };
  const s = T.create(env);
  assert.equal(s.on(), false);
  const player = { human: true, tyreOpt: slick };
  assert.equal(s.startRecord(player, 2).tread, 2, "rain, no stop possible: full wets");
  assert.equal(s.startRecord(player, 1).tread, 1, "damp: intermediates");
  assert.equal(s.startRecord(player, 0).id, slick.id, "dry: the garage set");
  const mate = { human: false, tyreOpt: slick, tyreClass: "soft" };
  assert.equal(s.startRecord(mate, 2).tread, 2, "a MY TEAM mate carries the same garage slick");
  if (inter) assert.equal(s.startRecord({ human: true, tyreOpt: inter }, 2).id, inter.id, "a treaded set of their own stays theirs");
  // …and the session fits it: the car's explicit tread follows the record.
  const car = { human: true, tyreOpt: slick, tread: 0 };
  s.fit(car, s.startRecord(car, 2));
  assert.equal(car.tread, 2);
  // Wear ON fits the weather's tread at the lights too (#5251, Bryce's decision 2026-11-10). This
  // assertion REPLACES one that pinned the opposite as intended ("wear on: the player's own set,
  // whatever the sky"): a slick on a wet grid was a forced stop on lap 1 against 21 AI on wets.
  s.setLevel("real");
  assert.equal(s.startRecord(player, 2).tread, 2, "wear on, rain: full wets at the lights, as the field");
  assert.equal(s.startRecord(player, 1).tread, 1, "wear on, damp: intermediates");
  assert.equal(s.startRecord(player, 0).id, slick.id, "wear on, dry: the garage set");
  if (inter) assert.equal(s.startRecord({ human: true, tyreOpt: inter }, 2).id, inter.id, "wear on: a treaded set of their own stays theirs");
});

test("an AI car starts a WET race on the tread the weather wants, not the plan's slick", () => {
  // The planner sequences dry classes only; with no tread the whole field
  // lined up on slicks and was armed for the weather on the first tick.
  const ai = { human: false, pitPlan: { start: "hard" } };
  assert.equal(T.startRecord(ai, 0).id, "hard", "dry: the plan's class");
  assert.equal(T.startRecord(ai, 1).tread, 1, "damp: intermediates");
  assert.equal(T.startRecord(ai, 2).tread, 2, "rain: full wets");
  const player = { human: true, tyreOpt: TYRES.find((o) => o.id !== "wet_full" && !o.wetTread), pitPlan: { start: "hard" } };
  assert.equal(T.startRecord(player, 2).tread, 0, "the player's own set is theirs, whatever the sky");
});

// A minimal G stand-in: the model only reads lapsTarget, track.total, the two
// physics constants and (through severity) the circuit def.
function ctxFor({ laps = 25, total = 5386, severity = null, id } = {}) {
  return T.create({
    lapsTarget: laps,
    track: { total, def: severity == null ? {} : { id, tyreSeverity: severity } },
    LAT_REF: 22,
    aTop: () => 7,
    // The thermal model reads these two: speed as a fraction of the envelope
    // drives both heating and airflow cooling, and the weather sets ambient.
    vTop: () => 60,
    raceWeather: "dry",
  });
}
// Drive `n` laps' worth of distance at a given load, in one-second ticks.
// `c.lap` is advanced as the distance is covered: the model reads it for the
// fuel load, so a car that never completes a lap would run the whole stint on
// full tanks and wear ~11% faster than any real one.
function run(session, car, laps, { speed = 60, total = 5386 } = {}) {
  const dt = 1;
  const ticks = Math.round((laps * total) / speed);
  // `c.lap` counts LINE CROSSINGS, as in the game: 1 on the first lap (the
  // start crossing), lapsTarget + 1 at the flag. A car on the grid (0) is on
  // lap 1 as soon as it moves.
  const lap0 = Math.max(1, car.lap || 0);
  for (let i = 0; i < ticks; i++) {
    car.lap = lap0 + Math.floor((i * speed * dt) / total);
    session.update(car, dt);
  }
  return car;
}
function freshCar(session, life, extra = {}) {
  const c = Object.assign({ human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 0 }, extra);
  session.fit(c, { id: "t", code: "M", life, off: 0, tread: 0, colour: [1, 1, 1] });
  return c;
}

// ── 1. OFF is a true no-op ──────────────────────────────────────────────────

test("OFF: every multiplier is exactly 1 and nothing wears", () => {
  const s = ctxFor();
  assert.equal(s.level(), "off", "the model must construct OFF — an existing save must not start losing races");
  const c = freshCar(s, 0.5);
  run(s, c, 10);
  assert.equal(c.tyreWear, 0, "wear accumulated while the setting was off");
  for (const [name, v] of [["gripMul", s.gripMul(c)], ["tractionMul", s.tractionMul(c)],
                           ["fuelAccelMul", s.fuelAccelMul(c)], ["fuelVmaxMul", s.fuelVmaxMul(c)]]) {
    assert.equal(v, 1, `${name} is not exactly 1 with the setting off — the characterization baseline moves`);
  }
});

test("OFF: the multipliers are 1 even on a car that is already worn", () => {
  // A level can be turned off mid-session (__apex.tyres({level})), and a car
  // keeps its wear. Reading that wear back through a disabled model must still
  // be the identity, or turning the setting off would not restore the old car.
  const s = ctxFor();
  const c = freshCar(s, 0.5);
  c.tyreWear = 1.8;
  assert.equal(s.gripMul(c), 1);
  assert.equal(s.tractionMul(c), 1);
});

// ── 2. Life is a fraction of the scheduled distance ─────────────────────────

test("wear reaches 1.0 after `life x lapsTarget` laps at load 1", () => {
  // The load model is calibrated so a clean racing lap averages ~1.0, so this is
  // the sentence the constant's name makes: a 0.5-life compound is spent halfway
  // through whatever distance you selected.
  const s = ctxFor({ laps: 20 });
  s.setLevel("real");
  const c = freshCar(s, 0.5, { consistency: 1 });    // consistency 1 => load exactly LOAD_AI_BASE
  run(s, c, 10);                                      // 0.5 x 20 laps
  // NEAR 1, not exactly: a metronome's base load is 0.92 rather than 1.0, and
  // the FIRST half of a race carries more than the average fuel load, so this
  // stint wears a little faster than nominal. The claim is that `life` means
  // what its name says to within the spread those two put on it.
  assert.ok(c.tyreWear > 0.85 && c.tyreWear < 1.25,
    `ten laps of a 0.5-life set in a 20-lap race should be about spent, got ${c.tyreWear.toFixed(3)}`);
});

test("one NaN tick does not wipe a set's accumulated wear (bug-hunt 7.10)", () => {
  const s = ctxFor({ laps: 20 });
  s.setLevel("real");
  const c = freshCar(s, 0.5);
  run(s, c, 4);
  const w = c.tyreWear;
  assert.ok(w > 0.1, "precondition: the set has real wear");
  // aiLoad launders consistency through fin(); wear still advances from a
  // neutral load. The dw finite-guard is the backstop if an increment ever
  // goes non-finite — either way the set's accumulated wear must not reset.
  c.consistency = NaN;
  s.update(c, 1);
  assert.ok(Number.isFinite(c.tyreWear), "wear stays finite");
  assert.ok(c.tyreWear >= w - 1e-12, "a bad tick must not wipe accumulated wear to 0");
  c.consistency = 0.75;
  s.update(c, 1);
  assert.ok(c.tyreWear > w, "…and the next good tick carries on from the old wear, not from 0");
});

test("the SAME compound lasts proportionally longer in a longer race", () => {
  // This is the whole distance-fraction idea in one assertion. A soft is spent
  // at the same FRACTION of a 5-lap race and a 50-lap race; if this ever became
  // an absolute lap count, short races would turn into pit-stop simulators.
  const short = ctxFor({ laps: 10 }); short.setLevel("real");
  const long = ctxFor({ laps: 40 }); long.setLevel("real");
  const a = freshCar(short, 0.6), b = freshCar(long, 0.6);
  run(short, a, 6);    // 0.6 x 10
  run(long, b, 24);    // 0.6 x 40
  // Not exact: `run` rounds to whole one-second ticks, so the two distances land
  // a fraction of a tick apart. A relative bound is the honest assertion.
  assert.ok(Math.abs(a.tyreWear - b.tyreWear) / b.tyreWear < 0.01,
    `same fraction of the distance must be the same wear (${a.tyreWear} vs ${b.tyreWear})`);
});

test("a very short race cannot demand a stop: MIN_LIFE_LAPS floors the stint", () => {
  // A 3-lap blast on the softest compound must still finish on one set, or the
  // arcade end of the lap ladder becomes a strategy game nobody asked for.
  const s = ctxFor({ laps: 3 }); s.setLevel("real");
  const softest = Math.min(...TYRES.map((o) => o.life));
  assert.ok(s.planLaps(softest, 3) >= T.MIN_LIFE_LAPS,
    "the shortest-lived compound over the shortest race is under the stint floor");
  // Driven cleanly — a player who spends the whole blast sideways can still cook
  // a set, and should. The claim is that the DISTANCE alone never demands a stop.
  const c = freshCar(s, softest, { consistency: 1 });
  run(s, c, 3);
  assert.ok(c.tyreWear < 1, `a 3-lap race ended past the cliff on the softest tyre (${c.tyreWear.toFixed(3)})`);
});

test("LIGHT wears strictly slower than REAL, and both wear", () => {
  const mk = (lvl) => { const s = ctxFor({ laps: 20 }); s.setLevel(lvl); const c = freshCar(s, 0.6); run(s, c, 10); return c.tyreWear; };
  const light = mk("light"), real = mk("real");
  assert.ok(light > 0 && real > 0, "a level that is on must wear");
  assert.ok(light < real, `LIGHT (${light.toFixed(3)}) must wear less than REAL (${real.toFixed(3)})`);
});

test("circuit severity scales wear, and is clamped either side", () => {
  const mk = (sev) => { const s = ctxFor({ laps: 20, severity: sev }); s.setLevel("real"); const c = freshCar(s, 0.6); run(s, c, 5); return c.tyreWear; };
  assert.ok(mk(1.6) > mk(1.0) && mk(1.0) > mk(0.6), "severity must order wear");
  // Out-of-range values are clamped rather than trusted: a circuit def is data.
  assert.equal(ctxFor({ severity: 99 }).severity(), 2.0);
  assert.equal(ctxFor({ severity: -5 }).severity(), 0.4);
  assert.equal(ctxFor({ severity: null }).severity(), 1, "a circuit with no severity must be the neutral 1.0");
});

test("a set that is GONE costs real grip: the cliff bites, and the floor is a car you nurse home", () => {
  // Reported: "if my tyres give out nothing happens". At a 0.25 cliff and a
  // 0.70 floor, a whole life past the end still gripped at 70 %.
  assert.ok(T._t.gripFor(1.5) <= 0.72, `half a life over must cost a quarter of the grip: ${T._t.gripFor(1.5)}`);
  assert.equal(T._t.gripFor(2), T._t.GRIP_FLOOR);
  assert.ok(T._t.GRIP_FLOOR <= 0.6, "a destroyed set is a crawl, not a mild handicap");
  assert.ok(T._t.gripFor(1.05) > 0.9, "…while a lap or so over is still survivable");
});

test("qualifying runs light, on a set its out-lap has warmed", () => {
  // Quali is one standing lap (lapsTarget 1): the race formula read a FULL
  // tank for the whole timed lap and fitted the set off the blankets.
  const s = T.create({ lapsTarget: 1, session: "quali", track: { total: 5386, def: {} }, LAT_REF: 22,
                       aTop: () => 7, vTop: () => 60, raceWeather: "dry" });
  s.setLevel("real");
  const c = freshCar(s, 0.74, { lap: 1 });
  assert.equal(s.fuelAccelMul(c), 1, "no fuel penalty on a qualifying lap");
  assert.equal(s.fuelVmaxMul(c), 1);
  assert.equal(c.tyreTs, T.optTemp(0.74), "the set is in its window");
  const race = ctxFor({ laps: 1 }); race.setLevel("real");
  const r = freshCar(race, 0.74, { lap: 1 });
  assert.ok(race.fuelAccelMul(r) < 1, "a 1-lap RACE still starts on its fuel");
  assert.equal(r.tyreTs, T._t.T_BLANKET, "…and off the blankets");
});

test("updateCar's shared trMul is the model's tractionMul exactly", () => {
  // The BEHAVIOUR (the player's terminal speed drops on a worn set, as the AI's
  // does) is executed in tests/unit/physics-rows-vm.test.mjs; this pins the
  // equation updateCar evaluates once per car (tyreGrip shared after the tyre
  // and pit updates) against TyreModel.tractionMul over the wear/temperature/
  // defect grid, so the shared value cannot drift from the model's own.
  const all = gameSource(), src = all.slice(0, all.indexOf("\n// ==== ", 1));   // game.js's own section, not the carves
  const init = src.match(/\btyreGrip = ([^,;]+), trMul = ([^,;]+)/);
  assert.ok(init, "the production traction initializer is available");
  const traction = new Function("tyres", "TyreModel", "c", `const tyreGrip = ${init[1]}; return ${init[2]};`);
  const model = ctxFor(), car = freshCar(model, 0.74);
  for (const level of ["off", "real"]) {
    model.setLevel(level);
    for (const wear of [0, 0.15, 0.6, 1, 1.5]) for (const temp of [20, T._t.T_BLANKET, T.optTemp(0.74), 150])
      for (const grain of [0, 0.4]) for (const blister of [0, 0.7]) {
        Object.assign(car, { tyreWear: wear, tyreTs: temp, tyreGrain: grain, tyreBlister: blister });
        assert.equal(traction(model, T, car), model.tractionMul(car), `${level}: wear ${wear}, temperature ${temp}, grain ${grain}, blister ${blister}`);
      }
  }
});

test("ambient temperature follows a weather arc, not the flip of raceWeather", () => {
  // It read T_AMBIENT[raceWeather] alone, so the tyres saw 30 C -> 13 C on the
  // tick the weather changed, minutes before the road was wet.
  const env = { lapsTarget: 20, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60,
              raceWeather: "rain", weatherArc: { from: "dry", to: "rain", t: 0, dur: 300 } };
  const s = T.create(env); s.setLevel("real");
  const c = freshCar(s, 0.74);
  assert.equal(s.info(c).ambient, T._t.T_AMBIENT.dry, "the arc has not started: still the dry track");
  env.weatherArc.t = 150;
  const mid = s.info(c).ambient;
  assert.ok(Math.abs(mid - (T._t.T_AMBIENT.dry + T._t.T_AMBIENT.rain) / 2) < 1e-9, `half way: ${mid}`);
  env.weatherArc.t = 300;
  assert.equal(s.info(c).ambient, T._t.T_AMBIENT.rain);
  env.weatherArc = null;
  assert.equal(s.info(c).ambient, T._t.T_AMBIENT.rain, "no arc: the race's weather");
});

test("lapsLeft: the laps a set has left, at the rate this car has been wearing it", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { lap: 1 });
  // Before a lap is run on the set: the planned life, all of it.
  assert.ok(Math.abs(s.lapsLeft(c) - s.planLaps(0.74, 20)) < 1e-9, `fresh: ${s.lapsLeft(c)}`);
  // Three laps on it at 30 % gone: 10 laps of life at that rate, 7 left.
  c.lap = 4; c.tyreLap0 = 1; c.tyreWear = 0.3;
  assert.ok(Math.abs(s.lapsLeft(c) - 7) < 1e-9, `measured rate: ${s.lapsLeft(c)}`);
  c.tyreWear = 1.2;
  assert.equal(s.lapsLeft(c), 0, "a set past the cliff has none");
  const off = ctxFor({ laps: 20 });
  assert.equal(off.lapsLeft(freshCar(off, 0.74)), null, "wear off: nothing to show");
});

test("LIFE_SCALE stretches a circuit's sets for the plan and the wear alike, and an unlisted circuit keeps 1 (#15255)", () => {
  const at = (id) => { const s = ctxFor({ laps: 60, severity: 1.2, id }); s.setLevel("real"); return s; };
  const plain = at("monza"), wear = (s) => { const c = freshCar(s, 0.74); run(s, c, 5); return c.tyreWear; };
  assert.equal(plain.severity(), 1.2, "unlisted: the authored severity");
  for (const [id, k] of Object.entries(T._t.LIFE_SCALE)) {
    const s = at(id);
    assert.ok(Math.abs(s.planLaps(0.74, 60) / plain.planLaps(0.74, 60) - k) < 1e-9, `${id}: planned life x${k}`);
    assert.ok(Math.abs(wear(plain) / wear(s) - k) < 0.02, `${id}: the wear agrees with the plan`);
  }
});

test("planLaps plans against the circuit's severity, as the wear does", () => {
  // update() charges wear at severity() and planLaps ignored it, so at Austria
  // (1.97) every plan believed a set lasted twice as long as it did — a
  // medium planned for 7.4 laps of a 10-lap race was gone in 3.8: NO STOP.
  const at = (sev) => { const s = ctxFor({ laps: 20, severity: sev }); s.setLevel("real"); return s; };
  const neutral = at(null), austria = at(1.97);
  assert.ok(Math.abs(austria.planLaps(0.74, 20) - neutral.planLaps(0.74, 20) / 1.97) < 1e-9,
    `planLaps must divide by severity: ${austria.planLaps(0.74, 20)} vs ${neutral.planLaps(0.74, 20)}`);
  // …and the same number of PLANNED laps leaves the same wear at either circuit.
  const worn = (s) => { const c = freshCar(s, 0.74); run(s, c, s.planLaps(0.74, 20)); return c.tyreWear; };
  const a = worn(austria), n = worn(neutral);
  assert.ok(Math.abs(a / n - 1) < 0.05, `planned life must mean the same wear: austria ${a.toFixed(3)} vs neutral ${n.toFixed(3)}`);
});

test("info().lifeLaps is the planner's life (planLaps), severity and level included (#10142)", () => {
  // info() reported the nominal level-free life, blind to severity and level: ~2x the plan at Austria (1.97).
  const neutral = ctxFor({ laps: 20 }); neutral.setLevel("real");
  for (const level of ["real", "light"]) {
    const s = ctxFor({ laps: 20, severity: 1.97 }); s.setLevel(level);
    const c = freshCar(s, 0.74);
    assert.equal(s.info(c).lifeLaps, +s.planLaps(0.74, 20).toFixed(2), `${level}: info ${s.info(c).lifeLaps}`);
    const nominal = neutral.planLaps(0.74, 20) / T._t.LEVELS[level];
    assert.ok(Math.abs(s.info(c).lifeLaps - nominal / 1.97) < 0.01, `${level}: severity shortens it (${s.info(c).lifeLaps} vs ${nominal})`);
  }
  // Wear off: the set lasts the whole race.
  const off = ctxFor({ laps: 20, severity: 1.97 });
  assert.equal(off.info(freshCar(off, 0.74)).lifeLaps, 20);
  // A 5-lap Austria race: the floor comes after severity.
  const short = ctxFor({ laps: 5, severity: 1.97 }); short.setLevel("real");
  assert.equal(short.info(freshCar(short, 0.48)).lifeLaps, T.MIN_LIFE_LAPS);
});

test("the minimum life holds AFTER severity: a 5-lap race at Austria is one set", () => {
  // planLaps and update divided a floored lifeLaps by severity, so at 1.97 a
  // 5-lap race's soft lasted ~1.2 laps — the race MIN_LIFE_LAPS exists to cover.
  const s = ctxFor({ laps: 5, severity: 1.97 }); s.setLevel("real");
  assert.equal(s.planLaps(0.48, 5), T.MIN_LIFE_LAPS, `planLaps: ${s.planLaps(0.48, 5)}`);
  // …and the wear agrees with the plan: the floor's laps at load ~1 spend the set.
  const c = freshCar(s, 0.48);
  run(s, c, T.MIN_LIFE_LAPS);
  assert.ok(c.tyreWear > 0.7 && c.tyreWear < 1.3, `wear after the floor's laps: ${c.tyreWear.toFixed(3)}`);
  const half = freshCar(s, 0.48); run(s, half, 2);
  assert.ok(half.tyreWear < 0.65, `two laps are half a set, not all of it: ${half.tyreWear.toFixed(3)}`);
});

test("a 5-lap race on the softest set ends on usable tyres, fuel and all", () => {
  // At MIN_LIFE_LAPS 4 the fuel load (+22 % at a full tank) took every car in
  // a 5-lap Austria past the cliff: 1.13-1.26 at the flag (census, 2026-09-30).
  const s = ctxFor({ laps: 5, severity: 1.97 }); s.setLevel("real");
  const c = freshCar(s, 0.48);
  run(s, c, 5);
  assert.ok(c.tyreWear <= 1.05, `wear at the flag of a 5-lap race: ${c.tyreWear.toFixed(3)}`);
});

// ── 3. The grip curve ───────────────────────────────────────────────────────

test("grip falls linearly across the stint, then falls off a cliff", () => {
  const g = T._t.gripFor;
  assert.equal(g(0), 1, "a fresh set is exactly neutral");
  // Monotone down, and the second half of the life costs the same as the first.
  assert.ok(g(0.5) < g(0) && g(1) < g(0.5));
  assert.ok(Math.abs((g(0) - g(0.5)) - (g(0.5) - g(1))) < 1e-9, "the in-life curve must be linear");
  // Past life the knee is much steeper than the line that reached it.
  const inLife = g(0.9) - g(1.0), past = g(1.0) - g(1.1);
  assert.ok(past > inLife * 4, `the cliff (${past.toFixed(4)}) must dwarf the linear slope (${inLife.toFixed(4)})`);
  assert.ok(g(9) >= T._t.GRIP_FLOOR, "grip must never fall through the floor");
});

test("traction loses a smaller share of the same drop than cornering", () => {
  // A tyre that lost only CORNERING grip reads as a handling bug. A tyre that
  // lost as much traction as cornering reads as an engine failure.
  // The live path is tractionMul (1 - drop x LONG_SHARE); the test-only longFor
  // twin was removed (#3109 row 15).
  assert.ok(T.LONG_SHARE > 0 && T.LONG_SHARE < 1, `LONG_SHARE ${T.LONG_SHARE} must be a share`);
  for (const w of [0.5, 1.0, 1.5]) assert.ok(1 - T._t.gripFor(w) > 0, `wear ${w} costs grip`);
});

test("a full tank wears the tyre faster than an empty one", () => {
  // The term that makes a strategy MIX — harder rubber early, softer late.
  // AiDrive.stintPlan carries the same constant and plans around it, so the sim
  // has to agree or the field would be planning for physics it does not have.
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const full = freshCar(s, 0.6, { lap: 0 });
  const empty = freshCar(s, 0.6, { lap: 20 });
  for (let i = 0; i < 200; i++) { s.update(full, 1); s.update(empty, 1); }
  assert.ok(full.tyreWear > empty.tyreWear,
    `a full tank (${full.tyreWear.toFixed(4)}) must wear more than an empty one (${empty.tyreWear.toFixed(4)})`);
  // The stated load is a LITERAL (+22 % on a full tank, tyre-model.js header),
  // not T.FUEL_LOAD: a bound derived from the constant it checks follows the
  // constant wherever it drifts (#10442). The empty car is on its last lap, so
  // it still carries 1/20 of a load: 1.22 / (1 + 0.22 / 20).
  assert.ok(Math.abs(T._t.fuelFrac(full, 20) - 1) < 1e-12 && Math.abs(T._t.fuelFrac(empty, 20) - 1 / 20) < 1e-12,
    "the two cars carry a full load and one lap of fuel");
  const ratio = full.tyreWear / empty.tyreWear, want = 1.22 / (1 + 0.22 / 20);
  assert.ok(Math.abs(ratio - want) < 0.01,
    `a full tank wears ${ratio.toFixed(4)}x an empty one; the stated +22 % load gives ${want.toFixed(4)}x`);
});

test("fuel runs from a full tank at the start to empty at the flag", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.6);
  assert.equal(T._t.fuelFrac(c, 20), 1, "a car on the grid carries a full load");
  // `c.lap` counts crossings: 1 through the first lap, 21 at a 20-lap flag.
  // Reading it as laps DONE burned a lap at the start and ran lap 20 empty.
  c.lap = 1;
  assert.equal(T._t.fuelFrac(c, 20), 1, "the first lap starts on a full load, not 1/n down");
  c.lap = 20;
  assert.ok(Math.abs(T._t.fuelFrac(c, 20) - 1 / 20) < 1e-12, "the last lap starts with one lap of fuel, not an empty tank");
  c.lap = 21;
  assert.equal(T._t.fuelFrac(c, 20), 0, "a car taking the flag carries none");
  c.lap = 0;
  const full = s.fuelAccelMul(c);
  c.lap = 21;
  assert.ok(s.fuelAccelMul(c) > full, "burning fuel must make the car quicker, not slower");
});

// ── 3b. Temperature, and the two ways a tyre fails ─────────────────────────

test("#10588 TR7: intermediates leave the blanket at 60 C and wets leave at ambient", () => {
  const s = T.create({ lapsTarget: 20, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather: "rain" });
  s.setLevel("real");
  const inter = { human: false, speed: 0, lap: 0 };
  s.fit(inter, { id: "i", code: "I", life: 0.74, tread: 1, colour: [0, 1, 0] });
  assert.equal(inter.tyreTs, T._t.T_INTER_BLANKET);
  assert.equal(inter.tyreTb, 60);
  assert.ok(60 < T.optTemp(0.74, 1), "an intermediate starts below its optimum");
  assert.ok(60 > T.optTemp(0.74, 1) - T.T_WINDOW, "...but already inside its window");
  const wet = { human: false, speed: 0, lap: 0 };
  s.fit(wet, { id: "w", code: "W", life: 0.74, tread: 2, colour: [0, 0, 1] });
  assert.equal(wet.tyreTs, T._t.T_AMBIENT.rain, "a wet has no blanket: it starts at ambient");
  assert.equal(wet.tyreTb, wet.tyreTs);
  const slick = freshCar(s, 0.74);
  assert.equal(slick.tyreTs, T._t.T_BLANKET, "a slick is still blanketed at 70 C");
});

test("a fresh set comes out of blankets BELOW its window — that is the out-lap", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74);
  assert.equal(c.tyreTs, T._t.T_BLANKET, "a fresh set starts at blanket temperature");
  const opt = T.optTemp(0.74);
  assert.ok(T._t.T_BLANKET < opt - T.T_WINDOW, "and blanket temperature must be BELOW the window, or there is no out-lap");
  const cold = s.gripMul(c);
  assert.ok(cold < 1, "so a fresh set is down on grip");
  // ...by about 1 % of grip at life 0.74. What that costs on the road is pinned by the #15382 tests below.
  assert.ok(cold > 0.95, `the out-lap deficit must be a nuisance, not a cliff (got ${cold.toFixed(3)})`);
});

// The off-the-blankets figures tyre-model.js and docs/PHYSICS.md quote (#15382). A red here means a tyre constant moved:
// correct that text, and re-measure the out-lap table in docs/PHYSICS.md, which only the driven test's wide band guards.
test("#15382: grip lost off the blankets and seconds to the window, per compound", () => {
  const dt = 1 / 60, amb = T._t.T_AMBIENT.dry, track = amb + T._t.T_TRACK_DELTA.dry;
  for (const [name, life, lossPct, secs] of [["soft", 0.67, 0.70, 5.5], ["medium", 0.88, 2.17, 12.0], ["hard", 1.05, 3.95, 21.1]]) {
    let ts = T._t.T_BLANKET, tb = ts, n = 0;
    const loss = 100 * (1 - T._t.tempGrip(ts, life, 0));
    assert.ok(Math.abs(loss - lossPct) < 0.05, `${name}: ${loss.toFixed(2)} % of grip lost off the blankets, the text says ${lossPct}`);
    while (T._t.tempGrip(ts, life, 0) < 1 && n < 6000) {
      [ts, tb] = stepTemp(ts, tb, { load: 1.1, vFrac: 0.75, amb, track, life, slide: 0, dt, tread: 0 });
      n++;
    }
    assert.ok(Math.abs(n * dt - secs) < 0.3, `${name}: ${(n * dt).toFixed(1)} s to its window, the text says ${secs}`);
  }
});

test("#15382: a driven stop pays tenths, not hundredths, for a cold hard", async (t) => {
  // HAD at the Red Bull Ring, alone; one stop; timed from the tyre fit to the end of the first full lap. A fresh game per
  // run: races in one game are not step-identical. The band is wide on purpose (one car; 12 cars read 0.27-0.80 s).
  const life = 1.05;
  const drive = async (warm) => {
    const h = await createGame({ track: "redbull", carMeshes: false, storage: { tyreWear: "real" } });
    try {
      h.apex.seed(1);
      await h.race("redbull", "day", "dry", { laps: 20 });
      h.aiOnly();
      const G = h.G, c = G.cars[7], opt = T.optTemp(life);
      G.cars.forEach((o, j) => { if (o !== c && !o.retired) h.apex.retire(j, "bench"); });
      c.pitPlan = null; c.dnfAt = null;
      let fit = null, lap = c.lap || 0;
      for (let f = 0; f < 60 * 600 && !c.retired; f++) {
        h.step(1);
        if (fit == null && c.pitFitted) fit = f;
        if (fit != null && warm) { c.tyreTs = Math.max(c.tyreTs, opt); c.tyreTb = Math.max(c.tyreTb, opt); }
        if ((c.lap || 0) <= lap) continue;
        lap = c.lap;
        if (lap === 2) { G.pits.arm(c, true); c.pitNext = { id: "h", code: "H", life, off: 0, tread: 0, colour: [1, 1, 1] }; }
        if (lap === 4) { assert.equal(c.tyre.life, life, "the hard was fitted"); return { fit, secs: (f - fit) / 60 }; }
      }
      return assert.fail("the car never finished its out-lap");
    } finally { h.close(); }
  };
  const cold = await drive(false), warm = await drive(true);
  assert.equal(cold.fit, warm.fit, "identical up to the stop");
  const cost = cold.secs - warm.secs;
  t.diagnostic(`cold hard costs ${cost.toFixed(3)} s`);
  assert.ok(cost > 0.2 && cost < 0.9, `a cold hard cost ${cost.toFixed(3)} s; docs/PHYSICS.md says about 0.5`);
});

test("driving brings a cold set INTO its window, and it then holds there", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { speed: 60 });
  const opt = T.optTemp(0.74);
  for (let i = 0; i < 120; i++) s.update(c, 1);          // ~2 minutes of racing
  assert.ok(Math.abs(c.tyreTs - opt) < T.T_WINDOW,
    `a raced set must settle inside its window (${c.tyreTs.toFixed(1)} vs ${opt.toFixed(1)} +/- ${T.T_WINDOW})`);
  assert.ok(s.gripMul(c) > 0.99 * T._t.gripFor(c.tyreWear), "and pay no temperature penalty there");
  // Holds: another two minutes must not run away.
  const was = c.tyreTs;
  for (let i = 0; i < 120; i++) s.update(c, 1);
  assert.ok(Math.abs(c.tyreTs - was) < 8, "an equilibrium that drifts is not an equilibrium");
});

test("a softer compound switches on faster than a harder one", () => {
  // So the compound choice reaches the out-lap, not just the stint (seconds: the #15382 test above).
  //
  // Measured as TIME INTO THE WINDOW, not distance-from-optimum at a fixed
  // moment: every compound settles at a similar offset above its own optimum,
  // so a snapshot comparison says nothing about switch-on and this test failed
  // against a model that was behaving correctly.
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const secsToWindow = (life) => {
    const c = freshCar(s, life, { speed: 60 });
    const floor = T.optTemp(life) - T.T_WINDOW;
    for (let i = 0; i < 600; i++) { s.update(c, 1); if (c.tyreTs >= floor) return i + 1; }
    return Infinity;
  };
  const soft = secsToWindow(0.48), hard = secsToWindow(1.05);
  assert.ok(soft < hard, `a soft must reach its window sooner (${soft}s vs ${hard}s)`);
  assert.ok(Number.isFinite(hard), "and a hard must reach its window at all");
  assert.ok(T._t.warmRate(0.48) > T._t.warmRate(1.05), "the rate itself must run the right way");
});

test("the bulk lags the surface — which is what tells graining from blistering", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { speed: 60 });
  for (let i = 0; i < 60; i++) s.update(c, 1);
  assert.ok(c.tyreTs > c.tyreTb, "the surface must lead the core while heating");
  // ...and lead it the other way while cooling. A parked car shows it cleanly —
  // but only while the two are still ABOVE ambient: run it long enough and both
  // reach ambient and the comparison is noise, which is how this first failed.
  c.speed = 0;
  for (let i = 0; i < 30; i++) s.update(c, 1);
  assert.ok(c.tyreTb > c.tyreTs + 1,
    `the core must hold heat the surface has shed (${c.tyreTb.toFixed(1)} vs ${c.tyreTs.toFixed(1)})`);
});

test("a cold, sliding tyre GRAINS, and graining heals once it is warm again", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { speed: 40, human: true, yawRateCur: 0, axFrac: 0, skidIntensity: 0.8 });
  c.tyreTs = 40;                                        // stone cold
  for (let i = 0; i < 30; i++) { c.tyreTs = 40; s.update(c, 1); }   // hold it cold
  assert.ok(c.tyreGrain > 0, "cold rubber that is sliding must grain");
  const grained = c.tyreGrain;
  assert.ok(s.gripMul(c) < T._t.gripFor(c.tyreWear), "and graining must cost grip");
  // Warm and settled: it drives itself clean. This is the whole reason graining
  // is a SURFACE state and blistering is not.
  c.skidIntensity = 0;
  for (let i = 0; i < 60; i++) { c.tyreTs = T.optTemp(0.74); s.update(c, 1); }
  assert.ok(c.tyreGrain < grained, `graining must heal (${grained.toFixed(3)} -> ${c.tyreGrain.toFixed(3)})`);
});

test("a cooked CORE blisters, and blistering never heals", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { speed: 60 });
  c.tyreTb = T.optTemp(0.74) + T.T_WINDOW + T.BLIST_OVER + 60;
  for (let i = 0; i < 30; i++) { c.tyreTb = T.optTemp(0.74) + T.T_WINDOW + T.BLIST_OVER + 60; s.update(c, 1); }
  const blistered = c.tyreBlister;
  assert.ok(blistered > 0, "a core well past its limit must blister");
  assert.ok(T._t.BLIST_GRIP > T._t.GRAIN_GRIP, "and blistering must cost more than graining — 1 s/lap against 0.1-0.3");
  // Cool it right down and run: the damage stays.
  c.tyreTb = 20; c.tyreTs = 20;
  for (let i = 0; i < 120; i++) s.update(c, 1);
  assert.ok(c.tyreBlister >= blistered, "blistering is bulk damage and must not heal");
});

test("a stop resets temperature and BOTH defects, because it is a new tyre", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.74, { speed: 60 });
  c.tyreGrain = 0.6; c.tyreBlister = 0.4; c.tyreTs = 160; c.tyreTb = 150;
  s.fit(c, T.classRecord("soft"));
  assert.equal(c.tyreGrain, 0);
  assert.equal(c.tyreBlister, 0);
  assert.equal(c.tyreTs, T._t.T_BLANKET);
  assert.equal(c.tyreTb, T._t.T_BLANKET);
});

test("colder weather means a colder tyre", () => {
  const run = (weather) => {
    const s = T.create({ lapsTarget: 20, track: { total: 5386, def: {} }, LAT_REF: 22,
                         aTop: () => 7, vTop: () => 60, raceWeather: weather });
    s.setLevel("real");
    const c = freshCar(s, 0.74, { speed: 60 });
    for (let i = 0; i < 120; i++) s.update(c, 1);
    return c.tyreTs;
  };
  assert.ok(run("rain") < run("dry"), "a wet track must not run the same tyre temperature as a dry one");
  assert.ok(T._t.T_AMBIENT.rain < T._t.T_AMBIENT.dry);
});

test("OFF: temperature never costs grip", () => {
  // The promise the whole staged rollout rests on, restated for the new states.
  const s = ctxFor({ laps: 20 });
  const c = freshCar(s, 0.74);
  c.tyreTs = 10; c.tyreTb = 10; c.tyreGrain = 1; c.tyreBlister = 1; c.tyreWear = 1.5;
  assert.equal(s.gripMul(c), 1);
  assert.equal(s.tractionMul(c), 1);
});

// ── 3b. Per-axle ───────────────────────────────────────────────────────────

test("the two axle shares always average to exactly 1", () => {
  // The whole design rests on this: c.tyreWear is the mean, so the strategy
  // planner, the AI and the pit call never see the split at all.
  for (const c of [{ human: true, axEstSm: -5, axFrac: 1 }, { human: true, axEstSm: 3, axFrac: 1 },
                   { human: true, axEstSm: 0, axFrac: 0 }, { human: true, axEstSm: -5, axFrac: 1, brakeBias: 0.62 },
                   { human: false, accSm: -7 }, { human: false, accSm: 7 }, { human: false, accSm: 0 }]) {
    const [f, r] = axleShare(c, 7);
    assert.ok(Math.abs((f + r) / 2 - 1) < 1e-12, `shares do not average to 1: ${f} / ${r}`);
  }
});

test("braking wears the FRONT, traction wears the REAR", () => {
  const brake = axleShare({ human: true, axEstSm: -5, axFrac: 1 }, 7);
  const drive = axleShare({ human: true, axEstSm: 4, axFrac: 1 }, 7);
  assert.ok(brake[0] > brake[1] + 0.5, `braking did not load the front: ${brake}`);
  assert.ok(drive[1] > drive[0] + 0.5, `traction did not load the rear: ${drive}`);
});

// Physics hunt 2026-10-10: an AI car's accSm is engine pull only (never < 0,
// stale under the brake), so the AI never tilted its wear onto the fronts —
// Monza VM, 22 cars over 80 s: accSm min 0, axle tilt max exactly AXLE_REST.
// The observed corridorAccel carries the braking.
test("an AI car braking (corridorAccel < 0) loads its FRONT, and its load sees the stop", () => {
  const stale = { human: false, accSm: 2, corridorAccel: -20, consistency: 0.75 };
  const [f, r] = axleShare(stale, 7);
  assert.ok(f > r + 0.5, `AI braking did not load the front: ${f} / ${r}`);
  assert.ok(T._t.aiLoad(stale, 7) > T._t.aiLoad({ ...stale, corridorAccel: 2 }, 7), "a full stop scores more load than a part-throttle run");
  // No corridorAccel (a bare stub): accSm is still read, unchanged.
  assert.equal(axleShare({ human: false, accSm: 7 }, 7)[0], axleShare({ human: false, accSm: 7, corridorAccel: undefined }, 7)[0]);
});

test("a forward brake bias moves wear onto the front, a rearward one off it", () => {
  const at = (bb) => axleShare({ human: true, axEstSm: -5, axFrac: 1, brakeBias: bb }, 7)[0];
  assert.ok(at(0.62) > at(T._t.BB_REF), "more front bias did not wear the fronts harder");
  assert.ok(at(0.50) < at(T._t.BB_REF), "less front bias did not spare the fronts");
  // …and only under braking. A bias setting must not reach a traction event.
  const drive = (bb) => axleShare({ human: true, axEstSm: 4, axFrac: 1, brakeBias: bb }, 7)[0];
  assert.equal(drive(0.62), drive(0.50), "brake bias reached a traction event");
});

test("a braking-heavy stint leaves the fronts more worn than the rears", () => {
  // End to end through update(), which is the only place the split is integrated.
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const c = freshCar(s, 0.5, { human: true, axEstSm: -5, axFrac: 0.8, yawRateCur: 0.1, skidIntensity: 0 });
  run(s, c, 4);
  assert.ok(c.tyreWearF > c.tyreWearR, `fronts not worn harder: ${c.tyreWearF} vs ${c.tyreWearR}`);
  const mean = (c.tyreWearF + c.tyreWearR) / 2;
  assert.ok(Math.abs(mean - c.tyreWear) < 1e-9, "the mean of the axles drifted from c.tyreWear");
});

test("worn fronts cost front grip and leave the rear alone — that is the point", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const c = freshCar(s, 0.5);
  c.tyreWear = 0.6; c.tyreWearF = 0.9; c.tyreWearR = 0.3;
  const ax = s.axleSplit(c);
  assert.ok(ax.f < 1, "worn fronts did not cost front grip");
  assert.ok(ax.r > 1, "fresher rears did not keep their grip");
  // The split is RELATIVE, so an even set is exactly neutral and muBase keeps
  // carrying the whole drop — otherwise game.js would count wear twice.
  c.tyreWearF = 0.6; c.tyreWearR = 0.6;
  assert.equal(s.axleSplit(c).f, 1);
  assert.equal(s.axleSplit(c).r, 1);
});

// update() runs the thermal / defect / axle steps through positional bodies and
// one scratch pair (no literal or array per car per step). Bit-for-bit, one tick
// must equal the _t tempInto / grainStep / blisterStep / axleTilt chain (fronts()).
test("update() is exactly the public step chain — the scratch refactor moved no bit", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const c = freshCar(s, 0.5, { human: true, speed: 50, axEstSm: -3, axFrac: 0.6, skidIntensity: 0.4, lap: 1 });
  c.tyreTs = 70; c.tyreTb = 75; c.tyreGrain = 0.1; c.tyreBlister = 0.05;
  c.tyreWear = 0; c.tyreWearF = 0; c.tyreWearR = 0;
  const ax = s.axleSplit(c), ax0 = { f: ax.f, r: ax.r };
  s.update(c, 1 / 60);
  const amb = T._t.T_AMBIENT.dry, track = amb + T._t.T_TRACK_DELTA.dry, life = c.tyre.life, dt = 1 / 60;
  const t = stepTemp(70, 75, { load: c._tyreLoad, vFrac: 50 / 60, amb, track, life, slide: 0.4, dt });
  assert.equal(c.tyreTs, t[0]); assert.equal(c.tyreTb, t[1]);
  assert.equal(c.tyreGrain, stepGrain(0.1, { ts: t[0], life, slide: 0.4, dt }));
  assert.equal(c.tyreBlister, stepBlister(0.05, { tb: t[1], life, dt }));
  const sh = axleShare(c, 7);
  assert.ok(c.tyreWear > 0);
  assert.equal(c.tyreWearF, c.tyreWear * sh[0]); assert.equal(c.tyreWearR, c.tyreWear * sh[1]);
  // axleSplit hands back one reused answer: read it, do not keep it.
  assert.equal(ax0.f, 1); assert.equal(ax0.r, 1);
  const a = s.axleSplit(c);
  assert.ok(a.f < 1 && a.r > 1, "fronts worked harder on the brakes");
  assert.equal(s.axleSplit(c), a, "the same scratch object");
});

test("OFF: the axle split is exactly 1/1, and a stop resets both axles", () => {
  const s = ctxFor({ laps: 10 });
  const c = freshCar(s, 0.5);
  c.tyreWear = 0.6; c.tyreWearF = 1.2; c.tyreWearR = 0.1;
  assert.equal(s.axleSplit(c).f, 1, "the axle split moved grip with the setting off");
  assert.equal(s.axleSplit(c).r, 1);
  s.fit(c, { id: "t", code: "M", life: 0.5, off: 0, tread: 0, colour: [1, 1, 1] });
  assert.equal(c.tyreWearF, 0);
  assert.equal(c.tyreWearR, 0);
});

// ── 3c. The stint log ──────────────────────────────────────────────────────

test("every set fitted opens a stint, and the previous one closes at that lap", () => {
  // Recorded at fit() because that is the ONLY place a set changes — the
  // alternative, reconstructing stints from pit events afterwards, loses the
  // grid set entirely (nobody pits for it).
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.5);
  c.lap = 0;
  const set = (code, life) => s.fit(c, { id: code, code, life, off: 0, tread: 0, colour: [1, 1, 1] });
  // Crossing counts: a stop on lap 9 comes after 8 laps, the flag is 21.
  c.lap = 9; set("M", 0.88);
  c.lap = 16; set("H", 1.05);
  c.lap = 21;
  s.closeStints(c);
  const st = s.stints(c);
  assert.deepEqual([...st.map((e) => e.code)], ["M", "M", "H"], "the GRID set is a stint too");
  assert.deepEqual([...st.map((e) => e.laps)], [8, 7, 5]);
  assert.equal(st.reduce((n, e) => n + e.laps, 0), 20, "the strip does not add up to the race");
});

test("the set the car is ON runs to the current lap, with no end recorded yet", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.5);   // freshCar already fits the grid set, at lap 0
  c.lap = 7;   // on lap 7: six done
  assert.equal(s.stints(c)[0].laps, 6, "an open stint must still be drawable mid-race");
  assert.equal(c.tyreLog[0].lap1, null, "an open stint must not claim an end lap");
});

test("closeStints ends the last stint where the CAR stopped, not where the leader is", () => {
  // A retired car stopped laps ago. Its strip has to show the race it ran.
  const s = ctxFor({ laps: 50 }); s.setLevel("real");
  const c = freshCar(s, 0.5);
  c.lap = 4; c.retired = true;   // stopped on lap 4, three done
  s.closeStints(c);
  assert.equal(s.stints(c)[0].lap1, 3);
  assert.equal(s.stints(c)[0].laps, 3);
});

test("closeStints is idempotent, and a car that never ran has an empty strip", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const c = freshCar(s, 0.5);
  c.lap = 5; s.closeStints(c); s.closeStints(c); c.lap = 9; s.closeStints(c);
  assert.equal(s.stints(c)[0].lap1, 4, "a second close moved an already-closed stint");
  assert.deepEqual([...s.stints({})], [], "a car with no log must not throw");
});

// #10306 T6: fit() rounds a box BEFORE the line into tyreLapAdj and lapsOn honours it; the strip must too.
test("stints() honours tyreLapAdj: the strip and the live age clock agree after a pre-line box", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = freshCar(s, 0.5);
  c.lap = 0;
  const set = (code, life) => s.fit(c, { id: code, code, life, off: 0, tread: 0, colour: [1, 1, 1] });
  c.lap = 9; c.s = 5386 - 100; delete c.prog; set("M", 0.88);   // boxed at the END of lap 9, before the line
  assert.equal(c.tyreLapAdj, 1);
  for (const lap of [10, 11, 14]) {
    c.lap = lap;
    const st = s.stints(c);
    assert.equal(st[st.length - 1].laps, s.lapsOn(c), "open stint vs live age on lap " + lap);
  }
  c.lap = 16; c.s = 40; set("H", 1.05);                         // a post-line box: no adjustment
  assert.equal(c.tyreLapAdj, 0);
  c.lap = 19;
  assert.equal(s.stints(c)[2].laps, s.lapsOn(c));
  c.lap = 21; s.closeStints(c);
  const st = s.stints(c);
  assert.deepEqual([...st.map((e) => e.laps)], [9, 6, 5], "the pre-line box's part lap stays on the grid set");
  assert.equal(st.reduce((n, e) => n + e.laps, 0), 20, "the strip still adds up to the race");
});

// #16720 m2: a red flag's re-grid (redFlagRestart) puts the car on a box behind the line and rewinds c.lap one lap, and
// _progGift keeps the distance really driven, so that distance no longer says where on the lap the car is.
function redFlagFit(s, c, code, box = 5386 - 60) {
  const L = 5386, was = c.prog;
  c.lap = Math.max(0, c.lap - 1); c.s = box; c.prog = c.lap * L - (L - box);
  c._progGift = (c._progGift || 0) + (c.prog - was);
  s.fit(c, { id: code, code, life: 0.88, off: 0, tread: 0, colour: [1, 1, 1] });
}
function racing(s, lap, into) {
  const c = freshCar(s, 0.5), L = 5386;
  c.lap = 0; c.s = L - 60; c.prog = -60; c._progGift = 0; c.tyreLog = null;
  s.fit(c, { id: "S", code: "S", life: 0.5, off: 0, tread: 0, colour: [1, 1, 1] });
  c.at = (n, part) => { c.lap = n; c.s = part * L; c.prog = (n - 1 + part) * L; };
  c.at(lap, into);
  return c;
}

test("#16720: a red flag's free change is logged at the restart line, wherever on the lap the red came out", () => {
  for (const into of [0.1, 0.4, 0.6, 0.9]) {
    const s = ctxFor({ laps: 20 }); s.setLevel("real");
    const c = racing(s, 5, into);
    redFlagFit(s, c, "M");
    assert.deepEqual([...s.stints(c).map((e) => e.laps)], [4, 0], `red at ${into} of lap 5`);
    c.lap = 8;
    assert.deepEqual([...s.stints(c).map((e) => e.laps)], [4, 3], `red at ${into} of lap 5, on lap 8`);
  }
});

test("#16720: a stop just before the red flag never ends before it began", () => {
  const s = ctxFor({ laps: 20 }); s.setLevel("real");
  const c = racing(s, 4, 0.95);
  s.fit(c, { id: "M", code: "M", life: 0.88, off: 0, tread: 0, colour: [1, 1, 1] });   // boxed before the line on lap 4
  c.at(5, 0.1);
  redFlagFit(s, c, "H");
  for (const e of c.tyreLog.slice(0, -1)) assert.ok(e.lap1 >= e.lap0, JSON.stringify(c.tyreLog));
  assert.deepEqual([...s.stints(c).map((e) => e.laps)], [4, 0, 0]);
});

// ── 4. Load ────────────────────────────────────────────────────────────────

test("a tidy lap is materially cheaper than a scrappy one", () => {
  // The reward the whole system exists for. Squared utilisation is what makes
  // the difference material rather than marginal.
  const tidy = T._t.humanLoad({ speed: 60, yawRateCur: 0.15, axFrac: 0.3, skidIntensity: 0 }, 22);
  const scrappy = T._t.humanLoad({ speed: 60, yawRateCur: 0.35, axFrac: 0.9, skidIntensity: 0.6 }, 22);
  assert.ok(scrappy > tidy * 1.5, `a scrappy lap (${scrappy.toFixed(2)}) must cost far more than a tidy one (${tidy.toFixed(2)})`);
  const off = T._t.humanLoad({ speed: 60, yawRateCur: 0.15, axFrac: 0.3, skidIntensity: 0, offroad: true }, 22);
  assert.ok(off > tidy, "running off the road must cost tyre life");
});

test("a mid-rated AI driver scores ~1.0 — the scale everything else is read against", () => {
  // The player's raw weighted sum is DIVIDED into this scale by LOAD_REF, which
  // was measured off driven laps; the AI's constants are authored straight in
  // it. This is the assertion that keeps the two halves comparable, and a
  // strategy fight fair regardless of which model you happen to be.
  //
  // It cannot be checked against the player side here: the human number is a
  // DISTANCE-WEIGHTED LAP AVERAGE (monza 0.80, monaco 1.22 once normalised) and
  // no instantaneous sample stands in for it. The driven measurement lives in
  // the module's LOAD_REF comment, which is the right place for evidence.
  const mid = T._t.aiLoad({ consistency: 0.75, accSm: 2 }, 7);
  assert.ok(mid > 0.85 && mid < 1.25, `a mid AI driver must sit near the 1.0 reference, got ${mid.toFixed(3)}`);
  // ...and a ragged driver must wear more than a metronome.
  assert.ok(T._t.aiLoad({ consistency: 0.4, accSm: 2 }, 7) > T._t.aiLoad({ consistency: 1, accSm: 2 }, 7));
});

// ── 5. The catalog's life ladder ───────────────────────────────────────────

test("every tyre row carries a life inside the model's clamp", () => {
  // Spread into a HOST array: TYRES comes out of the vm context, so a .map() on
  // it carries the vm realm's Array.prototype and deepStrictEqual fails on the
  // prototype before it ever compares contents.
  const bad = [...TYRES.filter((o) => !(o.life >= T._t.LIFE_MIN && o.life <= T._t.LIFE_MAX)).map((o) => `${o.id}=${o.life}`)];
  assert.deepEqual(bad, [],
    "a tyre row's life is missing or outside [LIFE_MIN, LIFE_MAX]");
});

test("life trends against grip across the catalog", () => {
  // Not a strict function of cornering — deriving it that way gave the ladder no
  // independent information (tools/car/parts-ladder.mjs records what that cost).
  // The TREND still has to hold, or the catalog stops being legible: a stickier
  // tyre that also lasts longer is a free lunch.
  const rows = TYRES.filter((o) => !o.wetTread);
  let n = 0, sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (const o of rows) {
    const x = o.cornering === undefined ? 1 : o.cornering, y = o.life;
    n++; sx += x; sy += y; sxy += x * y; sxx += x * x;
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  assert.ok(slope < -0.5, `life must fall as grip rises (slope ${slope.toFixed(2)})`);
});

test("no dry tyre is at least as grippy on every axis AND lasts longer", () => {
  // The trend above is a regression slope, so one row can still sit on the
  // wrong side of it: compound_c3 once matched slick_track on speed/accel, beat
  // it on cornering/braking AND outlasted it (0.92 vs 0.88, #10400). The ladder
  // tool cannot see that (life is not its axis), so the free lunch is held here.
  // `endurance_tyre` is the one deliberate override (tyre-model.js deriveLife
  // comment: durability is the only thing it sells). Signature reskins copy
  // their `equivalent` row and are covered by the test below.
  const EXEMPT = new Set(["endurance_tyre"]);
  const AXES = ["speed", "accel", "cornering", "braking"], v = (o, k) => (o[k] === undefined ? 1 : o[k]);
  const rows = TYRES.filter((o) => !o.wetTread && !o.equivalent && !EXEMPT.has(o.id));
  const lunch = [];
  for (const a of rows) for (const b of rows) {
    if (a === b || !(a.life > b.life)) continue;
    if (AXES.every((k) => v(a, k) >= v(b, k)) && AXES.some((k) => v(a, k) > v(b, k)))
      lunch.push(`${a.id} (life ${a.life}) >= ${b.id} (life ${b.life}) on every axis`);
  }
  assert.deepEqual(lunch, [], "a grippier tyre that also lasts longer is a free lunch");
});

test("the life spread is a real strategy range at a real race distance", () => {
  // At the full-distance end the ladder has to produce DIFFERENT stop counts,
  // or the compound choice is cosmetic. Measured at 25 laps, the distance the
  // lap ladder offers below FULL.
  const dry = TYRES.filter((o) => !o.wetTread);
  const laps = 25;
  const s = ctxFor({ laps }); s.setLevel("real");
  const stints = dry.map((o) => s.planLaps(o.life, laps));
  const longest = Math.max(...stints), shortest = Math.min(...stints);
  assert.ok(longest >= laps, "no compound can go the distance — every race would be a forced stop");
  assert.ok(shortest < laps / 2, "even the softest compound goes over half distance — nothing is a two-stopper");
  assert.ok(longest / shortest > 2 && longest / shortest < 4,
    `the life spread (${(longest / shortest).toFixed(2)}x) should be a real but not absurd range`);
});

test("a signature compound lasts exactly as long as the row it reskins", () => {
  // SIGNATURE options are cost-identical clones of their `equivalent` and must
  // stay clones on this axis too, or a team's livery would change its strategy.
  const byId = Object.fromEntries(TYRES.map((o) => [o.id, o]));
  const drift = [...TYRES.filter((o) => o.equivalent && byId[o.equivalent] && o.life !== byId[o.equivalent].life)
    .map((o) => `${o.id}=${o.life} vs ${o.equivalent}=${byId[o.equivalent].life}`)];
  assert.deepEqual(drift, [], "a signature tyre's life drifted from the row it reskins");
});

test("optionRecord reads a catalog row, classRecord an AI draw, and both agree in shape", () => {
  const fromRow = T.optionRecord(TYRES.find((o) => o.id === "soft"));
  const fromClass = T.classRecord("soft");
  for (const k of ["id", "code", "life", "off", "tread", "colour"]) {
    assert.ok(k in fromRow && k in fromClass, `both records must carry ${k}`);
  }
  assert.equal(fromRow.off, 0,
    "a catalog compound's pace offset must be 0 — the player's already lives in mods.cornering");
  assert.equal(T.optionRecord(TYRES.find((o) => o.id === "wet_full")).code, "W");
  assert.equal(T.optionRecord(TYRES.find((o) => o.id === "intermediate")).code, "I");
});

test("the SHIPPED default turns the pit feature on", async () => {
  // OFF gates the entire pit feature — no lane, no box, no stop, no prompt, and
  // the AI never pits either. It shipped OFF, so a player who never opened
  // SETTINGS had a pit lane built into every circuit and no way to find out any
  // of it existed.
  //
  // tests/helpers/fixtures.js (and the game VM) pin the key to "off" so the
  // physics baselines measure the driving model rather than the current
  // default; that pin means no spec would notice this default going back to
  // OFF. This boots the real game with the pin LIFTED (storage tyreWear: null,
  // the store's miss path) and reads G after boot — it used to regex game.js
  // (#13155 m5).
  const fresh = await createGame({ carMeshes: false, storage: { tyreWear: null } });
  let level;
  try {
    level = fresh.G.raceTyreWear;
    assert.ok(T.isLevel(level), `the shipped default "${level}" is not a TyreModel level`);
    assert.notEqual(level, "off",
      "TYRE WEAR ships OFF again — that switches the whole pit lane back off for every new player");
    assert.equal(fresh.G.tyres.level(), level, "the live model boots at the shipped level");
  } finally { fresh.close(); }
  // …and the garbage-stored-value fallback must agree with it, or a corrupted
  // key would silently put a player on a different level than a fresh one.
  const junk = await createGame({ carMeshes: false, storage: { tyreWear: "bogus" } });
  try {
    assert.equal(junk.G.raceTyreWear, level, "the fallback level disagrees with the shipped default");
  } finally { junk.close(); }
});

// ── The two load paths are calibrated to the same mean ───────────────────────
// `lifeLaps` only means what its name says if a racing lap scores ~1.0, and the
// file's own claim is that the player's path and the AI's are held to the same
// figure — "which is what keeps a strategy fight fair". They were not: aiLoad's
// constants read ~1.03 for a mid driver counting the base and style terms
// alone, while the longitudinal term adds on every lap and update() then
// multiplies by ~1.11 over a race. LOAD_REF absorbs that for the player;
// nothing did for the AI, so the field wore a fifth fast (measured 1.216 monza
// / 1.231 bahrain / 1.248 monaco, scratch/tyre-load-check.cjs).
test("a mid-grid AI on a clean lap scores about one, like the player's path", () => {
  const aTop = 12;
  // A mid driver, driving cleanly: the consistency default, no off-track, and
  // the longitudinal load a lap of braking and traction actually averages.
  const mid = { consistency: 0.75, accSm: aTop * 0.5, offroad: false };
  const load = T._t.aiLoad(mid, aTop);
  // Before the divisor this read ~1.11 BEFORE fuel, and fuel took it past 1.23.
  assert.ok(load > 0.85 && load < 1.05, `a clean AI lap is about one lap of life: ${load.toFixed(3)}`);
  // The axis still means something: a ragged driver wears more than a tidy one.
  const ragged = T._t.aiLoad({ consistency: 0.2, accSm: aTop * 0.5 }, aTop);
  const tidy = T._t.aiLoad({ consistency: 1.0, accSm: aTop * 0.5 }, aTop);
  assert.ok(ragged > load && load > tidy, `consistency still spreads the field (${tidy.toFixed(3)} < ${load.toFixed(3)} < ${ragged.toFixed(3)})`);
  // …and going off is still the most expensive thing a car can do.
  assert.ok(T._t.aiLoad({ consistency: 0.75, accSm: 0, offroad: true }, aTop) > ragged, "off-track outweighs a ragged lap");
});

// #4936: W_OFF sat inside each path's clamp, before its own divisor, so a metre of
// grass cost the player W_OFF/LOAD_REF = 2.45 load units and the AI W_OFF/LOAD_AI_REF
// = 0.98, about 2.5x apart. One price on the shared normalised scale; the player's
// own number is unchanged (it is the price kept).
test("running off the road costs the player and the AI the same tyre load", () => {
  const humanOff = T._t.humanLoad({ speed: 40, offroad: true }, 30) - T._t.humanLoad({ speed: 40 }, 30);
  const aiOff = T._t.aiLoad({ consistency: 0.75, accSm: 0, offroad: true }, 10) - T._t.aiLoad({ consistency: 0.75, accSm: 0 }, 10);
  assert.ok(Math.abs(humanOff - aiOff) < 1e-9, `one off-road price: player ${humanOff.toFixed(4)} vs AI ${aiOff.toFixed(4)}`);
  assert.ok(Math.abs(humanOff - 1.20 / 0.49) < 1e-9, `the player's price is kept (${humanOff.toFixed(4)})`);
  // the player's whole load is unchanged, including at the ceiling: a sliding, kerbing car off the road
  const hard = { speed: 80, yawRateCur: 0.6, axFrac: 1, skidIntensity: 1, onKerb: true, offroad: true };
  assert.ok(Math.abs(T._t.humanLoad(hard, 22) - 3.0 / 0.49) < 1e-9, "the player's ceiling is unchanged");
});

// ── The HUD letter, over the whole catalog ──────────────────────────────────
// There used to be two ladders. AI_CLASS codes its soft at life 0.48 "S";
// optionRecord's own inline ternary cut at 0.40, so EVERY soft a player can
// buy — Soft 0.67, Super Soft 0.50, Sprint Soft 0.44, C5 0.52, P Zero Red 0.56
// — printed "M" on the HUD and the stint strip, while an AI running a
// longer-lived compound printed "S". Only the two one-lap specials fell under
// the old cut. One classifier now, checked against the catalog it describes.
test("every catalog compound prints the letter its life says", () => {
  const WANT = {
    hard: "H", endurance_tyre: "H", compound_c3: "M", medium: "M",
    slick_track: "M", compound_c4: "M", soft: "S", compound_c5: "S",
    supersoft: "S", p_zero_red: "S", qualigum: "S", hypersoft: "S",
    sprint_soft: "S", intermediate: "I", wet_full: "W",
  };
  const seen = [];
  for (const opt of TYRES) {
    const rec = T.optionRecord(opt);
    seen.push(opt.id);
    const want = WANT[opt.id];
    if (want == null) continue;               // signature clones follow their base
    assert.equal(rec.code, want,
      `${opt.id} (life ${rec.life}) prints ${rec.code}, expected ${want}`);
  }
  // The softs are the rows the old ladder got wrong — make sure they were here.
  for (const id of ["soft", "supersoft", "sprint_soft", "compound_c5", "p_zero_red"])
    assert.ok(seen.includes(id), `${id} must be in the catalog for this test to mean anything`);
});

test("the AI's compound classes agree with the same classifier", () => {
  // Two ladders is the defect; this is the assertion that keeps it one.
  for (const [name, cls] of Object.entries(T.AI_CLASS))
    assert.equal(T._t.codeForLife(cls.life, cls.tread), cls.code,
      `AI_CLASS.${name} codes "${cls.code}" at life ${cls.life}`);
});

test("the TYRE WEAR setting reaches the live model, not just the store", async () => {
  // planLaps() divides by LEVELS[level]. The setter pushes on write; create()
  // must also seed from G.raceTyreWear. Without create sync, a fresh boot kept
  // the model at "off" until the next write or gridUp — STRATEGY previewed
  // "NO STOP" while the UI said wear was on. Driven through the real game's
  // setter (it used to regex game.js, #13155 m5).
  const h = await createGame({ carMeshes: false });
  try {
    const G = h.G;
    await h.race("monza", "day", "dry");
    assert.equal(G.timeTrial, false);
    G.raceTyreWear = "light";
    assert.equal(G.tyres.level(), "light", "setting TYRE WEAR must push the level into the model the STRATEGY preview reads");
    G.raceTyreWear = "real";
    assert.equal(G.tyres.level(), "real");
    // gridUp's rule is the one to mirror: a time trial runs the model off.
    h.apex.tt("monza");
    assert.ok(await h.settle(() => G.timeTrial && G.track && G.player), "time trial started");
    G.raceTyreWear = "light";
    assert.equal(G.raceTyreWear, "light", "the setting itself is stored");
    assert.equal(G.tyres.level(), "off", "a time trial runs the wear model off");
  } finally { h.close(); }
});

test("TyreModel.create seeds level from G.raceTyreWear (cold-boot sync)", () => {
  // Behavioural half of the store/model seam: create() alone, no setLevel,
  // no gridUp. A soft at REAL must not plan as whole-race life.
  const base = {
    lapsTarget: 53, track: { total: 5386, def: {} }, LAT_REF: 22,
    aTop: () => 7, vTop: () => 60, raceWeather: "dry",
  };
  const real = T.create({ ...base, raceTyreWear: "real" });
  assert.equal(real.level(), "real");
  assert.equal(real.on(), true);
  assert.ok(real.planLaps(0.74, 53) < 53,
    `REAL wear must plan a soft shorter than the GP: ${real.planLaps(0.74, 53)}`);

  const light = T.create({ ...base, raceTyreWear: "light" });
  assert.equal(light.level(), "light");
  assert.ok(light.planLaps(0.74, 53) > real.planLaps(0.74, 53),
    "LIGHT lasts longer than REAL");

  const off = T.create({ ...base, raceTyreWear: "off" });
  assert.equal(off.level(), "off");
  assert.equal(off.planLaps(0.74, 53), 53, "OFF: honest answer is the whole race");

  const missing = T.create(base);
  assert.equal(missing.level(), "off", "no G.raceTyreWear: stay inert");
});

test("every circuit def declares tyreSeverity in [0.4, 2.0] and the seven P5 anchors hold", () => {
  // Slice A (#1562): full fleet coverage; must not retune the seven measured
  // 2026 anchors from TYRE-STRATEGY-DESIGN §5.5.
  const dir = join(ROOT, "js/circuits");
  const anchors = {
    monaco: 1.01, silverstone: 0.89, suzuka: 0.85, miami: 1.22,
    shanghai: 0.45, redbull: 1.97, albert_park: 0.61,
  };
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.equal(files.length, 52, "circuit def file count");
  for (const f of files) {
    const src = readFileSync(join(dir, f), "utf8");
    const m = src.match(/tyreSeverity:\s*([0-9.]+)/);
    assert.ok(m, `${f}: missing tyreSeverity`);
    const v = Number(m[1]);
    assert.ok(v >= 0.4 && v <= 2.0, `${f}: tyreSeverity ${v} outside clamp`);
    const id = f.replace(/\.js$/, "");
    if (anchors[id] != null) {
      assert.equal(v, anchors[id], `${id} P5 anchor must stay ${anchors[id]}`);
    }
  }
});

test("severity default is 1.0 for circuits without authored data", () => {
  assert.equal(ctxFor({ severity: null }).severity(), 1.0);
  assert.equal(T._t.SEVERITY_DEFAULT ?? 1.0, 1.0);
});

test("sliding heats the surface faster than a clean rolling load (slip × force)", () => {
  // oxiphysics: Q_gen = slip_force · slip_speed. HEAT_SLIP fires only when
  // slide > 0; a clean lap (slide 0) must still use the HEAT_ROLL equilibrium.
  const life = 0.74;
  const amb = T._t.T_AMBIENT.dry;
  const track = amb + T._t.T_TRACK_DELTA.dry;
  const base = { load: 1.1, vFrac: 0.95, amb, track, life, dt: 1 };
  const clean = stepTemp(100, 100, { ...base, slide: 0 });
  const scrub = stepTemp(100, 100, { ...base, slide: 0.8 });
  assert.ok(scrub[0] > clean[0], `slide must heat more: scrub ${scrub[0]} vs clean ${clean[0]}`);
});

test("pathological NaN dt must not poison tyre temps (clamp alone is not enough)", () => {
  // M4.clamp(NaN, lo, hi) returns NaN — the old "clamp path" comment was a
  // false guard. A NaN dt (or heat term) must fall closed to the prior finite
  // state so grip stays driveable.
  const life = 0.74;
  const amb = T._t.T_AMBIENT.dry;
  const track = amb + T._t.T_TRACK_DELTA.dry;
  const t = stepTemp(95, 90, { load: 1, vFrac: 0.5, amb, track, life, slide: 0.2, dt: NaN });
  assert.ok(Number.isFinite(t[0]) && Number.isFinite(t[1]), `got ${t}`);
  assert.equal(t[0], 95, "surface keeps prior finite ts");
  assert.equal(t[1], 90, "bulk keeps prior finite tb");
});

test("cooling sinks toward ambient and a warmer track surface", () => {
  // A hotter track raises the blended sink, so a hot tyre cools less than on
  // a cold track (same air temperature).
  const life = 0.74;
  const amb = 30;
  const coolToward = (track) => {
    let ts = 120, tb = 110;
    for (let i = 0; i < 40; i++) {
      const t = stepTemp(ts, tb, { load: 0, vFrac: 0, amb, track, life, slide: 0, dt: 1 });
      ts = t[0]; tb = t[1];
    }
    return ts;
  };
  const onHotTrack = coolToward(amb + 25);
  const onColdTrack = coolToward(amb);
  assert.ok(onHotTrack > onColdTrack, `hotter track must cool less: ${onHotTrack} vs ${onColdTrack}`);
  assert.ok(onColdTrack < 120, "a stopped hot tyre must cool");
});

test("wear rises with slip speed at the same load (load × slip)", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const roll = freshCar(s, 0.74, { human: true, speed: 60, yawRateCur: 0.1, axFrac: 0.2, skidIntensity: 0 });
  const slide = freshCar(s, 0.74, { human: true, speed: 60, yawRateCur: 0.1, axFrac: 0.2, skidIntensity: 0.9 });
  for (let i = 0; i < 30; i++) { s.update(roll, 0.5); s.update(slide, 0.5); }
  assert.ok(slide.tyreWear > roll.tyreWear,
    `sliding must wear more: ${slide.tyreWear.toFixed(4)} vs ${roll.tyreWear.toFixed(4)}`);
});

test("tempGrip peaks near optTemp and falls either side", () => {
  const life = 0.88;
  const opt = T.optTemp(life);
  assert.equal(T._t.tempGrip(opt, life), 1);
  assert.ok(T._t.tempGrip(opt - 50, life) < 1);
  assert.ok(T._t.tempGrip(opt + 50, life) < 1);
});

test("info() reports trackTemp above ambient in the dry", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const c = freshCar(s, 0.74);
  const info = s.info(c);
  assert.ok(info.trackTemp > info.ambient, `${info.trackTemp} vs ambient ${info.ambient}`);
});

test("HUD temperature read uses only the surface sensor and compound, with diagnostic rounding", () => {
  const s = ctxFor();
  assert.equal(s.temperatureInfo(null), null);
  for (const life of [undefined, 0.74, 1.05]) {
    for (const ts of [undefined, 65.04, 65.06, NaN]) {
      const car = { tyre: life == null ? null : { life }, tyreTs: ts };
      const { tempS, tempOpt, tempWindow } = s.info(car);
      const display = s.temperatureInfo(new Proxy(car, {
        get(target, key) {
          assert.ok(key === "tyre" || key === "tyreTs", "unexpected diagnostic read: " + key);
          return target[key];
        },
      }));
      assert.deepEqual({ ...display }, { tempS, tempOpt, tempWindow });
    }
  }
});

test("belowWindow preserves info's rounding, missing-state and non-finite behavior", () => {
  const s = ctxFor({ laps: 10 });
  for (const level of ["off", "light", "real"]) {
    s.setLevel(level);
    const cars = [null, {}, { tyreTs: 60 }, { tyre: T.classRecord("medium") }];
    for (const life of [null, undefined, 0, 0.48, 0.7414, 0.7415, 0.88, 1.05, NaN, Infinity]) {
      const opt = +T.optTemp(life).toFixed(1);
      for (const ts of [null, undefined, NaN, -Infinity, Infinity, -0, -40, 400,
                        opt - T.T_WINDOW - 0.051, opt - T.T_WINDOW - 0.049,
                        opt - T.T_WINDOW + 0.049, opt - T.T_WINDOW + 0.051]) {
        cars.push({ tyre: { life }, tyreTs: ts });
      }
    }
    for (const c of cars) {
      const info = s.info(c);
      const expected = info && info.tempOpt != null && info.tempS != null
        ? Math.max(0, (info.tempOpt - info.tempWindow) - info.tempS) : 0;
      const before = c && { ...c };
      assert.equal(s.belowWindow(c), expected, `${level}: life=${c?.tyre?.life}, ts=${c?.tyreTs}`);
      assert.deepEqual(c, before, "reading a cold-window deficit changed the car");
    }
  }
});

// A corrupt rating (consistency NaN) or a hook handing back NaN/Infinity used to
// make tyreWear/F/R NaN for a tick (clamp() passes NaN through; 0 * Infinity is
// NaN). Every load input is now finite-guarded: one neutral tick, never a poisoned
// integral. Finite inputs are unchanged (the rest of this file pins those).
test("NaN / Infinity in any load input never poisons the wear, temperature or grip state", () => {
  const BAD = [NaN, Infinity, -Infinity, undefined, null];
  const INPUTS = ["consistency", "accSm", "speed", "yawRateCur", "axFrac", "skidIntensity", "brakeBias"];
  for (const aTop of [7, NaN, Infinity]) {
    for (const human of [false, true]) {
      for (const field of INPUTS) {
        for (const bad of BAD) {
          const s = T.create({ lapsTarget: 10, track: { total: 5000, def: {} }, LAT_REF: 22,
            aTop: () => aTop, vTop: () => 60, raceWeather: "dry" });
          s.setLevel("real");
          const c = freshCar(s, 0.74, { human, accSm: 1, yawRateCur: 0.2, axFrac: 0.3, skidIntensity: 0.1, lap: 2 });
          c[field] = bad;
          let last = 0;
          for (let i = 0; i < 4; i++) {
            s.update(c, 1);
            for (const k of ["tyreWear", "tyreWearF", "tyreWearR", "tyreTs", "tyreTb", "tyreGrain", "tyreBlister", "_tyreLoad"]) {
              assert.ok(Number.isFinite(c[k]), `${human ? "human" : "ai"} ${field}=${bad} aTop=${aTop} tick ${i}: ${k}=${c[k]}`);
            }
            assert.ok(c.tyreWear >= last, "wear never runs backwards");
            last = c.tyreWear;
          }
          const g = s.gripMul(c), a = s.axleSplit(c);
          assert.ok(Number.isFinite(g) && Number.isFinite(a.f) && Number.isFinite(a.r), `${field}=${bad}: grip ${g} ${a.f}/${a.r}`);
        }
      }
    }
  }
});

test("non-finite inputs read as the neutral value, finite ones are untouched", () => {
  const run = (over) => {
    const s = ctxFor({ laps: 10 }); s.setLevel("real");
    const c = freshCar(s, 0.74, over);
    for (let i = 0; i < 20; i++) s.update(c, 1);
    return c.tyreWear;
  };
  assert.equal(run({ consistency: NaN }), run({ consistency: 0.75 }), "a NaN rating is the mid driver");
  assert.equal(run({ consistency: undefined }), run({ consistency: 0.75 }));
  assert.equal(run({ accSm: NaN }), run({ accSm: 0 }));
  assert.ok(run({ consistency: 0.2 }) > run({ consistency: 0.9 }), "a ragged driver still wears more (finite path unchanged)");
});

// ── STORM is rain on the road, in every weather-keyed table ─────────────────
// The tables had no "storm" row, so a fixed STORM race read DRY: 30 °C air, a
// 48 °C track, wetness 0 and slicks (js/race/storm.js: "TyreModel owns the grip
// and is not told about storms" — so TyreModel maps it itself).
test("STORM reads rain's ambient and track temperature, fixed or under an arc", () => {
  const at = (raceWeather, weatherArc = null) => {
    const m = T.create({ lapsTarget: 25, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather, weatherArc });
    return [m.ambient(), m.trackTemp()];
  };
  assert.deepEqual(at("storm"), at("rain"), "fixed storm = fixed rain");
  assert.notDeepEqual(at("storm"), at("dry"), "…and not the dry fallback it used to be");
  for (const t of [0, 30, 60, 90]) {
    assert.deepEqual(at("dry", { from: "dry", to: "storm", t, dur: 90 }), at("dry", { from: "dry", to: "rain", t, dur: 90 }), `dry→storm arc at ${t} s`);
  }
  assert.equal(T.wetness("storm", null), T.wetness("rain", null), "storm wetness = rain");
  assert.equal(T.treadFor("storm"), T.treadFor("rain"), "storm tread = rain (full wets)");
  assert.equal(T._t.asRain("storm"), "rain");
});

// ── AQUAPLANING ──────────────────────────────────────────────────────────────
test("AQUAPLANING: exactly 1 below standing water, and the onset orders slick < inter < full wet", () => {
  for (const w of [0, 0.25, 0.5, 0.72]) for (const tr of [0, 1, 2]) for (const v of [0, 40, 80, 120]) {
    assert.equal(T._t.aquaplane(v, w, tr), 1, `wetness ${w} tread ${tr} at ${v} m/s`);
  }
  // The first speed the multiplier leaves 1, per tread, in full rain.
  const onset = (tr) => { for (let v = 0; v < 150; v += 0.25) if (T._t.aquaplane(v, 1, tr) < 1) return v; return Infinity; };
  const [s, i, f] = [onset(0), onset(1), onset(2)];
  assert.ok(s < i && i < f, `onset slick ${s * 3.6} < inter ${i * 3.6} < full wet ${f * 3.6} km/h`);
  assert.ok(s * 3.6 > 83, "a slick still holds past Horne's flooded-runway Vc (a race track's film is thinner)");
  assert.ok(f * 3.6 > 260, "a full wet rarely aquaplanes: only near top speed");
  // In (0, 1], monotone in speed, ramps rather than cliffs (no step bigger than 2 % per 1 m/s).
  let prev = 1;
  for (let v = 0; v < 120; v += 1) {
    const m = T._t.aquaplane(v, 1, 0);
    assert.ok(m > 0 && m <= 1 && m <= prev, `in (0,1] and non-increasing at ${v}`);
    assert.ok(prev - m < 0.06, `no cliff at ${v} m/s (${prev} → ${m})`);
    prev = m;
  }
  assert.ok(T._t.aquaplane(60, 1, 0) < T._t.aquaplane(60, 0.85, 0), "deeper water costs more");
  assert.equal(T._t.aquaplane(-60, 1, 0), T._t.aquaplane(60, 1, 0), "speed is a magnitude");
  assert.equal(T._t.aquaplane(NaN, 1, 0), 1, "a NaN speed costs nothing rather than poisoning grip");
});

test("AQUAPLANING: the AI's lift speed sits just past onset, ordered by tread, and never binds on a damp road", () => {
  const sv = [0, 1, 2].map((tr) => T._t.aquaplaneSafeV(1, tr));
  assert.ok(sv[0] < sv[1] && sv[1] < sv[2], sv.join(" < "));
  for (let tr = 0; tr <= 2; tr++) {
    assert.ok(sv[tr] > T._t.AQUA_ONSET[tr], "above the onset");
    assert.ok(Math.abs(T._t.aquaplane(sv[tr], 1, tr) - 0.9) < 1e-9, "where the loss reaches 10 %");
  }
  assert.equal(T._t.aquaplaneSafeV(0.6, 0), Infinity, "inter-wet: no standing water, no lift");
  const a = T.aquaInto({ tread: null }, 70, "rain", 1).mul;
  assert.equal(a, T._t.aquaplane(70, 1, T.treadFor("rain", 1)), "an unfitted car reads the tread the conditions call for");
  assert.equal(T.aquaInto({ tread: 0 }, 70, "rain", 1).mul, T._t.aquaplane(70, 1, 0), "a fitted set reads its own");
});

test("AQUAPLANING (#6611 RW6): an unfitted car's tread comes from the lap mean, as carGrip; the surface sets only the depth", () => {
  // A local shower: the surface under the car is soaked (0.95), the lap mean is barely damp (0.2) — the slick tread.
  const c = { tread: null }, v = 70, surf = 0.95, mean = 0.2, tr = T.treadFor("dry", mean);
  assert.equal(tr, 0, "the mean calls for slicks");
  assert.notEqual(T._t.aquaplane(v, surf, 0), T._t.aquaplane(v, surf, T.treadFor("dry", surf)), "the probe separates the two treads");
  const aq = T.aquaInto(c, v, "dry", surf, mean);
  assert.equal(aq.mul, T._t.aquaplane(v, surf, tr), "slick onset in deep water, not the full-wet onset the surface would pick");
  assert.equal(aq.safeV, T._t.aquaplaneSafeV(surf, tr));
  // The mirror case: a soaked lap mean over a dry patch keeps the wet tread (and the dry patch has no standing water).
  assert.equal(T.aquaInto(c, v, "dry", 1, 0.9).mul, T._t.aquaplane(v, 1, T.treadFor("dry", 0.9)));
  // A uniform road (mean === surface, every dry lap) is unchanged, and the 4-argument form still reads the surface.
  for (const w of [0, 0.3, 0.8, 1]) {
    assert.equal(T.aquaInto(c, v, "dry", w, w).mul, T.aquaInto(c, v, "dry", w).mul, "uniform " + w);
    assert.equal(T.aquaInto(c, v, "dry", w).mul, T._t.aquaplane(v, w, T.treadFor("dry", w)));
  }
});


test("red-flag scoring rewinds preserve physical set age and refits reset it", () => {
  const s = ctxFor(); s.setLevel("real");
  const c = { lap: 2, prog: 5386 + 200 };
  s.fit(c, T.optionRecord(TYRES.find((o) => o.id === "soft")));
  c.lap = 6; c.prog = 5 * 5386 + 200; c.tyreWear = 0.5;
  const before = s.info(c), lifeBefore = s.lapsLeft(c);
  for (let i = 0; i < 2; i++) {
    c.lap--; c.prog -= 5386; c._progGift = (c._progGift || 0) - 5386;
    assert.equal(s.info(c).lapsOn, before.lapsOn);
    assert.equal(s.lapsLeft(c), lifeBefore);
    assert.equal(c.tyreWear, 0.5);
  }
  s.fit(c, T.optionRecord(TYRES.find((o) => o.id === "soft")));
  assert.equal(s.info(c).lapsOn, 0);
  c.lap++; c.prog += 5386;
  assert.equal(s.info(c).lapsOn, 1);
  const grid = { lap: 0, prog: -14 };
  s.fit(grid, T.optionRecord(TYRES.find((o) => o.id === "soft")));
  grid.lap = 1; grid.prog = 0;
  assert.equal(s.info(grid).lapsOn, 0);
});


test("physical tyre clock preserves public historical/network age baseline overrides", () => {
  const s = ctxFor();
  const c = { lap: 6, prog: 5 * 5386 + 200 };
  s.fit(c, T.optionRecord(TYRES.find((o) => o.id === "soft")));
  assert.equal(s.lapsOn(c), 0);
  c.tyreLap0 = 2; // RealRace.place / STRATEGY snapshot restores an older set.
  assert.equal(s.lapsOn(c), 4);
  c.prog -= 5386; c._progGift = -5386; c.lap--;
  assert.equal(s.lapsOn(c), 4);
  s.fit(c, c.tyre);
  assert.equal(s.lapsOn(c), 0);
  c.tyreLap0--;
  assert.equal(s.lapsOn(c), 1, "baseline overrides also work after re-grid fitting");
});

// ── R1: a local shower's end must not step the temperatures ─────────────────
// weather-arc.js ends a cell arc (arc = null, raceWeather = from) once the road is within SETTLE (0.005) of the
// start wetness, ~7 TAU_DRY after cell.life. The temperatures held tAmb(to) all that time, then stepped
// 13 -> 30 C air and 14 -> 48 C asphalt in one tick (tempInto / grain / blister all read it).
test("R1: ambient and track temperature are continuous across a local shower's end", () => {
  const cell = { c0: 0.3, h: 0.15, v: 8, life: 400, total: 5386 };
  const arcAt = (t) => ({ from: "dry", to: "rain", t, dur: 100, cell });
  const mk = (arc, raceWeather) => T.create({ lapsTarget: 25, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather, weatherArc: arc });
  const temps = (t, ended) => { const m = ended ? mk(null, "dry") : mk(arcAt(t), "dry"); return [m.ambient(), m.trackTemp()]; };
  // The tick the arc lets go: SETTLE 0.005 of a 0..1 wetness swing = 36 * ln(200) s past cell.life.
  const tEnd = cell.life + 36 * Math.log(200);
  const [aBefore, tBefore] = temps(tEnd, false), [aAfter, tAfter] = temps(tEnd + 1 / 60, true);
  assert.ok(Math.abs(aAfter - aBefore) < 1, `ambient steps ${aBefore} -> ${aAfter} at the arc end`);
  assert.ok(Math.abs(tAfter - tBefore) < 1, `track temp steps ${tBefore} -> ${tAfter} at the arc end`);
  // And it never moves faster than the road dries along the whole arc (1 s steps, < 2 C).
  let prev = temps(0, false)[1];
  for (let t = 1; t <= tEnd; t++) {
    const now = temps(t, false)[1];
    assert.ok(Math.abs(now - prev) < 2, `track temp jumps ${prev} -> ${now} at t=${t}`);
    prev = now;
  }
  // The ramp itself is unchanged: at cell.life the temperature is still the rain end's.
  assert.equal(temps(cell.life - 1, false)[1], temps(cell.life, false)[1] + 0, "held at `to` until the shower passes");
});

// #12621: the dry-back lag is WeatherArc's one TAU_DRY, read at call time — not a private copy that drifts on a retune.
test("arcFrac's dry-back tau follows WeatherArc.TAU_DRY (no private copy)", () => {
  // weather-arc.js binds a frozen script-level const, so this VM loads the tyre model alone and supplies
  // the WeatherArc global itself: whatever TAU_DRY it holds is the lag arcFrac must use.
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/physics/tyre-model.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const Tm = vm.runInContext("TyreModel", ctx);
  const waCtx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  vm.runInContext(readFileSync(join(ROOT, "js/race/weather-arc.js"), "utf8"), waCtx, { filename: absSrc("js/race/weather-arc.js") });
  const TAU = vm.runInContext("WeatherArc.TAU_DRY", waCtx);
  const life = 400, arc = { from: "dry", to: "rain", t: life + TAU, dur: 100, cell: { life } };
  const amb = () => Tm.create({ lapsTarget: 25, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60,
    raceWeather: "dry", weatherArc: arc }).ambient();
  const dry = Tm._t.T_AMBIENT.dry, rain = Tm._t.T_AMBIENT.rain;
  // One tau past cell.life: f = e^-1 at the shipped tau, e^-0.5 once the tau doubles.
  ctx.WeatherArc = { TAU_DRY: TAU };
  assert.ok(Math.abs(amb() - (dry + (rain - dry) * Math.exp(-1))) < 1e-9, `shipped tau: ${amb()}`);
  ctx.WeatherArc = { TAU_DRY: TAU * 2 };
  assert.ok(Math.abs(amb() - (dry + (rain - dry) * Math.exp(-0.5))) < 1e-9, `retuned tau reaches arcFrac: ${amb()}`);
  // The arc's own drying lag (a long race's, #15545) wins over the constant.
  arc.tauD = TAU * 3;
  assert.ok(Math.abs(amb() - (dry + (rain - dry) * Math.exp(-1 / 3))) < 1e-9, `the arc's own tau: ${amb()}`);
});

test("lapsOn: a stop in a box BEFORE the line is not a lap old at the next crossing", () => {
  const s = ctxFor({ laps: 10 });
  const rec = T.classRecord("hard");
  // Box after the line: fitted early in lap 4, a whole lap later (lap 5) it has run one lap.
  const after = { lap: 4, s: 40 };
  s.fit(after, rec);
  after.lap = 5;
  assert.equal(s.lapsOn(after), 1, "post-line box: the next crossing closes a full lap");
  // Box before the line: fitted at the end of lap 4, the crossing into lap 5 is a partial lap.
  const before = { lap: 4, s: 5386 - 100 };
  s.fit(before, rec);
  before.lap = 5;
  assert.equal(s.lapsOn(before), 0, "pre-line box: the crossing is not a completed lap on this set");
  before.lap = 6;
  assert.equal(s.lapsOn(before), 1, "…the following crossing is the first full lap");
  // The grid set (lap 0, on the grid before the line) is unchanged.
  const grid = { lap: 0, s: 5386 - 14 };
  s.fit(grid, rec);
  grid.lap = 1;
  assert.equal(s.lapsOn(grid), 0, "a grid set is not a lap old at the start crossing");
  grid.lap = 2;
  assert.equal(s.lapsOn(grid), 1);
});

test("physical set age keeps pre-line pit adjustment across a red-flag scoring rewind", () => {
  const total = 5386, s = ctxFor({ laps: 10, total });
  s.setLevel("real");
  const c = { lap: 4, s: total - 100, prog: 4 * total - 100, _progGift: 0 };
  s.fit(c, T.classRecord("hard"));
  assert.equal(s.lapsOn(c), 0, "a real-progress car leaves the pre-line box on a fresh set");
  c.lap = 5; c.s = 0; c.prog = 4 * total;
  assert.equal(s.lapsOn(c), 0, "the first crossing closes only the pit out-lap fragment");
  c.lap = 6; c.prog = 5 * total; c.tyreWear = 0.4;
  assert.equal(s.lapsOn(c), 1, "one full driven lap after that crossing ages the set once");
  const remaining = s.lapsLeft(c);
  c.lap--; c.prog -= total; c._progGift -= total;
  assert.equal(s.lapsOn(c), 1, "rewinding the public classification cannot rewind physical set age");
  assert.equal(s.lapsLeft(c), remaining, "the restart cannot restore estimated tyre life");
  assert.equal(c.tyreWear, 0.4);
  c.lap++; c.prog += total;
  assert.equal(s.lapsOn(c), 2, "the next physically driven lap still ages the adjusted set normally");
});

test("lapsLeft measures the wear rate over the laps AND the part-lap driven on the set", () => {
  // n / w with whole-lap n and continuous w read (n + 1) / n high late in a lap: at 2.95 laps
  // and wear 0.54 the set has 2.5 laps left, not 1.7 (VM: every AI boxed wet-for-wet on that).
  const env = { lapsTarget: 5, track: { total: 1000, def: {} }, LAT_REF: 22, raceTyreWear: "real" };
  const s = T.create(env); s.setLevel("real");
  const c = { human: false, lap: 0, prog: 0, tread: null };
  s.fit(c, T.classRecord("wet"));
  c.lap = 3; c.prog = 2950; c.tyreWear = 0.54;
  const left = s.lapsLeft(c);
  assert.ok(Math.abs(left - (2.95 / 0.54) * 0.46) < 1e-9, `2.95 laps for 0.54 of the set: ${left}`);
  c.prog = 2000;   // at the line the whole-lap count is exact, as before
  assert.ok(Math.abs(s.lapsLeft(c) - (2 / 0.54) * 0.46) < 1e-9);
});

// #6611 RW7: fit() rounds the part lap before the line into tyreLapAdj (0 or 1), so a set fitted at 0.3 of
// a lap had 2 whole laps on it after 1.7 driven; one fitted at 0.45 read 1.8x its life at the first line.
test("lapsLeft counts the exact distance from the fit point, not the rounded part lap (#6611 RW7)", () => {
  const len = 1000;
  for (const [fitAt, drive] of [[0.3, 1.7], [0.45, 0.55], [0.7, 1.7], [0.6, 2.25]]) {
    const env = { lapsTarget: 10, track: { total: len, def: {} }, LAT_REF: 22, raceTyreWear: "real" };
    const s = T.create(env); s.setLevel("real");
    const c = { human: false, lap: 5, s: fitAt * len, prog: (4 + fitAt) * len, _progGift: 0, tread: null };
    s.fit(c, T.classRecord("medium"));
    c.prog = (4 + fitAt + drive) * len; c.lap = 5 + Math.floor(fitAt + drive); c.s = c.prog % len; c.tyreWear = 0.4;
    assert.ok(s.lapsOn(c) >= 1, `fit at ${fitAt}: a lap is on the set, so the measured rate is used`);
    const left = s.lapsLeft(c);
    assert.ok(Math.abs(left - (drive / 0.4) * 0.6) < 1e-9, `fit at ${fitAt}, ${drive} laps driven: ${left} vs ${(drive / 0.4) * 0.6}`);
    // A drop-in that re-ages the set by hand (real-race.js sets tyreLap0 without a fit): the stale fit point is
    // not used; the whole-lap read plus this lap's part, as before.
    c.tyreLap0 -= 3; const n = s.lapsOn(c), part = (c.prog / len) % 1;
    assert.ok(Math.abs(s.lapsLeft(c) - ((n + part) / 0.4) * 0.6) < 1e-9, `fit at ${fitAt}: a hand-set age falls back: n ${n}, left ${s.lapsLeft(c)}`);
  }
});

test("tyre care (#1566): an AI's style scales its tyre load symmetrically; the human load ignores it", () => {
  const base = { consistency: 0.75, accSm: 2 };
  const mid = T._t.aiLoad(base, 7), kind = T._t.aiLoad({ ...base, tyreCare: 1 }, 7), hard = T._t.aiLoad({ ...base, tyreCare: -1 }, 7);
  assert.ok(kind < mid && mid < hard, `${kind} < ${mid} < ${hard}`);
  assert.ok(Math.abs((mid - kind) - (hard - mid)) < 1e-9, "zero-mean column, zero-mean wear");
  assert.equal(T._t.aiLoad({ ...base, tyreCare: NaN }, 7), mid, "a bad value is neutral");
  const h = { human: true, speed: 50, yawRateCur: 0.3, axFrac: 0.2 };
  assert.equal(T._t.humanLoad({ ...h, tyreCare: 1 }, 40), T._t.humanLoad(h, 40), "never the player");
});

// #7434 (#7147 row 8): one home for the wet ladder. The values are the hand-typed copies' on the base.
test("wet ladder: TyreModel exports WET_ROAD 0.25 and RAIN 0.72; treadFor and AQUA_WET read them", () => {
  assert.equal(T._t.WET_ROAD, 0.25);
  assert.equal(T.RAIN, 0.72);
  assert.equal(T._t.AQUA_WET, T.RAIN, "standing water starts on the full-wet line");
  const cases = [[0, 0], [0.2499, 0], [0.25, 1], [0.5, 1], [0.7199, 1], [0.72, 2], [1, 2]];
  for (const [w, tread] of cases) assert.equal(T.treadFor(null, w), tread, `treadFor(${w})`);
  assert.equal(T.treadFor("rain"), 2); assert.equal(T.treadFor("wet"), 1); assert.equal(T.treadFor("dry"), 0);
});

test("wet ladder: js/game.js types no 0.25 / 0.72 threshold by hand", () => {
  const all = gameSource(), src = all.slice(0, all.indexOf("\n// ==== ", 1));   // game.js's own section, not the carves
  assert.equal((src.match(/>=\s*0\.72\b/g) || []).length, 0, ">= 0.72 in game.js: read TyreModel.RAIN");
  assert.equal((src.match(/>=\s*0\.25\b/g) || []).length, 0, ">= 0.25 in game.js: read TyreModel.WET_ROAD");
  assert.equal((src.match(/TyreModel\.(WET_ROAD|RAIN)\b/g) || []).length, 2, "isRaining / isRainingView read the exports");
  // #9198 row 5: the road gates (isWetRoad / isWetAt / the drizzle seed) moved to WeatherArc's treadOf ladder;
  // tests/unit/wet-predicates-pin.test.mjs pins their behaviour.
});

// #7741 (#7613 row 6 = A): per-compound thermal equilibrium. A clean 900 s run at the coolFor reference load
// (1.10, vFrac 0.95) from 70 C; `amb`/`track` as the live model reads them (T_AMBIENT + T_TRACK_DELTA).
const WX = Object.fromEntries(["dry", "wet", "rain"].map((w) => [w, [T._t.T_AMBIENT[w], T._t.T_AMBIENT[w] + T._t.T_TRACK_DELTA[w]]]));
const COMPOUND = { soft: [0.48, 0], medium: [0.74, 0], hard: [1.05, 0], inter: [1.00, 1], wet: [1.10, 2] };
function settle(compound, wx) {
  const [life, tread] = COMPOUND[compound], [amb, track] = WX[wx];
  let ts = 70, tb = 70;
  for (let i = 0; i < 900 * 60; i++) [ts, tb] = stepTemp(ts, tb, { load: 1.10, vFrac: 0.95, amb, track, life, tread, slide: 0, dt: 1 / 60 });
  return { ts, tb, grip: T._t.tempGrip(ts, life, tread), opt: T.optTemp(life, tread) };
}

test("dry slick equilibria are pinned: 2-5 C under the optimum (the coolFor solve omits EXCH), full temp-grip", () => {
  // Measured on the base before #7741; the fix must not move a dry slick.
  const pins = { soft: [89.06, 72.19], medium: [97.22, 78.01], hard: [106.47, 84.62] };
  for (const [k, [ts, tb]] of Object.entries(pins)) {
    const r = settle(k, "dry");
    assert.ok(Math.abs(r.ts - ts) < 0.01 && Math.abs(r.tb - tb) < 0.01, `${k}: ${r.ts.toFixed(2)}/${r.tb.toFixed(2)} vs ${ts}/${tb}`);
    assert.ok(r.ts < r.opt && r.opt - r.ts < 5, `${k} sits just under its optimum (${r.ts.toFixed(1)} vs ${r.opt.toFixed(1)})`);
    assert.equal(r.grip, 1, `${k}: dry grip stays inside T_WINDOW`);
  }
});

test("in rain the full wet and the inter out-grip a soft slick on temperature (#7741)", () => {
  const soft = settle("soft", "rain"), wet = settle("wet", "rain"), inter = settle("inter", "rain");
  assert.ok(wet.grip >= soft.grip, `tempGrip(wet) ${wet.grip} >= tempGrip(soft) ${soft.grip}`);
  assert.ok(inter.grip >= soft.grip, `tempGrip(inter) ${inter.grip} >= tempGrip(soft) ${soft.grip}`);
  assert.ok(Math.abs(wet.ts - wet.opt) < T.T_WINDOW, `the wet settles inside its own window in rain (${wet.ts.toFixed(1)} vs ${wet.opt})`);
  assert.ok(Math.abs(settle("inter", "wet").ts - inter.opt) < T.T_WINDOW, "the inter settles inside its window on a wet track");
});

test("treaded tyres have their own optimum, cooler than any slick; tread 0 is the slick line", () => {
  assert.ok(T.optTemp(1.00, 1) < T.optTemp(0.48), "inter works cooler than a soft");
  assert.ok(T.optTemp(1.10, 2) < T.optTemp(1.00, 1), "full wet works coolest");
  assert.equal(T.optTemp(1.05, 0), T.optTemp(1.05), "tread 0 / omitted reads the life line");
  const dryWet = settle("wet", "dry");
  assert.ok(dryWet.ts > dryWet.opt, `a full wet on a dry track runs over its optimum (${dryWet.ts.toFixed(1)} vs ${dryWet.opt})`);
});

// ── The env contract (#7896): the stateful half reads ONLY the narrow env ─────
test("create(env) reads only the TyreEnv list game.js builds — no G façade member beyond it", () => {
  const dts = readFileSync(join(ROOT, "types/game-ctx.d.ts"), "utf8");
  const pick = dts.slice(dts.indexOf("type TyreEnv = Pick<GameCtx,"), dts.indexOf("\n};", dts.indexOf("type TyreEnv")));
  const allowed = new Set([...pick.matchAll(/"(\w+)"|readonly (\w+):/g)].map((m) => m[1] || m[2]));
  assert.equal(allowed.size, 12, "TyreEnv names twelve members: " + [...allowed]);
  const base = {
    raceTyreWear: "real", lapsTarget: 10, session: "race", track: { total: 5386, def: {} }, LAT_REF: 22,
    aTop: () => 7, vTop: () => 60, raceWeather: "dry", weatherArc: null, trackWetness: () => 0, carWet: () => 0, night: false,
  };
  const read = new Set();
  const env = new Proxy(base, { get(t, k) { if (typeof k === "string") read.add(k); return t[k]; } });
  const s = T.create(env);
  const ai = freshCar(s, 0.74), me = freshCar(s, 0.74, { human: true, utilLat: 0.8, utilLong: 0.3 });
  run(s, ai, 3); run(s, me, 3);
  const wetSet = { human: false, speed: 60, lap: 0, tread: null }; s.fit(wetSet, T.classRecord("wet")); run(s, wetSet, 1);
  for (const c of [ai, me, wetSet]) {
    s.gripMul(c); s.tractionMul(c); s.fuelAccelMul(c); s.fuelVmaxMul(c);
    s.lapsLeft(c); s.lapsOn(c); s.spent(c); s.info(c); s.temperatureInfo(c); s.belowWindow(c); s.axleSplit(c);
  }
  s.severity(); s.ambient(); s.trackTemp(); s.planLaps(0.74, 10);
  const stray = [...read].filter((k) => !allowed.has(k));
  assert.deepEqual(stray, [], "TyreModel read env members outside TyreEnv: " + stray);
  for (const k of ["raceTyreWear", "track", "lapsTarget", "aTop", "vTop", "LAT_REF", "session", "carWet", "night"]) assert.ok(read.has(k), "the exercise reached " + k);
});

// ── 3c. Counterfactual freezes (the LEARN Stint drill, #6559 step 16) ──────────
// DrillFork.freeze is the only writer, inside a what-if branch. Pinned here: a held tank holds the PACE only (the
// wear still reads the real tank, so the held branch's set wears like the real one), a frozen set stops the wear
// integral only (temperature runs on), and a thawed car reads exactly what a never-frozen twin reads.
test("freeze: a held tank holds the pace, a frozen set stops the wear, and thaw is exact", () => {
  const s = ctxFor({ laps: 10 }); s.setLevel("real");
  const a = freshCar(s, 0.74, { lap: 1, fuelLap: 1 }), b = freshCar(s, 0.74, { lap: 1, fuelLap: 1 });
  const full = s.fuelAccelMul(a);
  assert.equal(T._t.frozen(a), null, "nothing is frozen until a branch says so");
  assert.equal(T.freeze(a, { fuel: true }), true);
  a.lap = b.lap = a.fuelLap = b.fuelLap = 6;
  assert.equal(s.fuelAccelMul(a), full, "the held tank's pace stays at the start load");
  assert.equal(s.fuelVmaxMul(a) < s.fuelVmaxMul(b), true, "the real car is lighter by lap 6");
  for (let i = 0; i < 30; i++) { s.update(a, 1); s.update(b, 1); }
  assert.equal(a.tyreWear, b.tyreWear, "the held tank's wear reads the real tank (wear only)");
  assert.equal(info(s, a).fuel, info(s, b).fuel, "info() shows the real tank");
  T.thaw(a);
  assert.equal(T._t.frozen(a), null);
  assert.equal(s.fuelAccelMul(a), s.fuelAccelMul(b), "thawed: bit-identical to the never-frozen twin");
  T.freeze(a, { wear: true });
  const w = a.tyreWear, ts = a.tyreTs;
  for (let i = 0; i < 30; i++) { s.update(a, 1); s.update(b, 1); }
  assert.equal(a.tyreWear, w, "a frozen set does not wear (fuel only)");
  assert.ok(b.tyreWear > w, "its twin does");
  assert.notEqual(a.tyreTs, ts, "temperature still runs on a frozen set");
  assert.equal(T.freeze(a, {}), false, "an empty spec thaws");
  assert.equal(T._t.frozen(a), null);
  T.thaw(a); T.thaw(b);   // idempotent
  assert.equal(T._t.frozen(b), null);
});
function info(s, c) { return s.info(c); }

/* §CARVE PIN — the TyreThermal and wet/aquaplane
 * halves of TyreModel, pinned bit-for-bit. A carve of them into a sibling file
 * was tried and declined (#7151, PR #9299: a new eager file trips the
 * shrink-only p0-census guard), so tyre-model.js stays whole; this pin guards
 * any later split. The loader reads every js/physics/tyre-*.js from the
 * manifest's FULL order, so a future split passes it unchanged.
 *
 * What it pins: the TyreModel export keys; a 600-tick stepTemp trajectory per
 * compound and tread; tempGrip, stepGrain and stepBlister over a grid; the arc
 * temperatures; and the wet ladder (wetness, weatherGrip, treadFor, treadOf,
 * carGrip, aquaplane, aquaplaneSafeV, aquaInto). Every number goes through
 * Object.is-exact JSON (17 significant digits) into one SHA-256.
 *
 */
{
  const { FULL } = createRequire(import.meta.url)(join(ROOT, "tools/manifest.cjs"));
  const TYRE_FILES = FULL.filter((f) => /^js\/physics\/tyre-[a-z]+\.js$/.test(f));

  function load() {
    const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
    seedLog(ctx);
    ctx.window = ctx;
    // arcFrac reads WeatherArc.TAU_DRY at call time (#12621).
    for (const f of ["js/core/mat4.js", "js/physics/consts.js", ...TYRE_FILES, "js/race/weather-arc.js"])
      vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
    return vm.runInContext("TyreModel", ctx);
  }
  const T = load();
  const { stepTemp, stepGrain, stepBlister } = fronts(T);

  // Exact: 17 significant digits round-trip every double; -0, NaN and ±Infinity spelled out.
  const num = (v) => (typeof v !== "number" ? v : Object.is(v, -0) ? "-0" : Number.isFinite(v) ? v.toPrecision(17) : String(v));
  const enc = (v) => JSON.stringify(v, (_k, x) => num(x));
  const sha = (v) => createHash("sha256").update(enc(v)).digest("hex");

  const LIVES = [null, 0.30, 0.48, 0.74, 0.88, 1.05, 1.20];
  const TREADS = [0, 1, 2, undefined];

  function thermal() {
    const out = [];
    for (const life of LIVES) for (const tread of TREADS) {
      let ts = T._t.T_BLANKET, tb = T._t.T_BLANKET, grain = 0, blister = 0;
      const trace = [];
      for (let i = 0; i < 600; i++) {
        const ph = i / 600;
        const p = { load: 0.4 + 0.9 * Math.abs(Math.sin(i * 0.05)), vFrac: 0.3 + 0.7 * ph, amb: 13 + 17 * ph,
          track: i % 97 === 0 ? NaN : 20 + 30 * ph, life, slide: (i % 41) / 40, dt: 1 / 60, tread };
        [ts, tb] = stepTemp(ts, tb, p);
        grain = stepGrain(grain, { ts, life, slide: p.slide, dt: 0.25, tread });
        blister = stepBlister(blister, { tb: tb + 60, life, dt: 0.25, tread });
        if (i % 25 === 0 || i === 599) trace.push([ts, tb, grain, blister, T._t.tempGrip(ts, life, tread)]);
      }
      out.push([life, tread, T.optTemp(life, tread), T._t.warmRate(life), trace]);
    }
    // Pathological ticks: NaN heat and a huge dt fall closed.
    out.push(stepTemp(90, 90, { load: NaN, vFrac: 1, amb: 20, track: 30, life: 0.88, slide: 0, dt: 1 / 60, tread: 0 }));
    out.push(stepTemp(90, 90, { load: 1, vFrac: 1, amb: 20, track: 30, life: 0.88, slide: 1, dt: 1e6, tread: 0 }));
    const grip = [];
    for (let t = -20; t <= 220; t += 7.5) for (const life of LIVES) for (const tread of TREADS) grip.push(T._t.tempGrip(t, life, tread));
    grip.push(T._t.tempGrip(null, 0.88, 0), T._t.tempGrip(undefined, 0.88, 0));
    return { out, grip };
  }

  function arcs() {
    const ws = ["dry", "overcast", "fog", "wet", "rain", "storm", "bogus"];
    const rows = [];
    for (const from of ws) for (const to of ws) for (const t of [0, 10, 30, 60, 120]) {
      const arc = { from, to, t, dur: 60 };
      rows.push([T.arcTemps(arc), T.wetness(from, arc)]);
      const cell = { from, to, t, dur: 60, cell: { life: 40 } };
      rows.push(T.arcTemps(cell));
      rows.push(T.arcTemps({ from, to, t, dur: 60, amb0: 25, trk0: 41 }, 25));
    }
    for (const w of ws) rows.push([T._t.asRain(w), T.wetness(w), T.treadFor(w), T.treadFor(w, NaN), T._t.T_AMBIENT[w], T._t.T_TRACK_DELTA[w]]);
    return rows;
  }

  function wet() {
    const rows = [];
    const ws = [-0.5, 0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.72, 0.8, 0.9, 1, 1.5, NaN];
    for (const w of ws) {
      rows.push([w, T.treadFor("dry", w), T.treadFor("rain", w)]);
      for (const tread of [0, 1, 2, 3, -1, 1.5, undefined]) {
        rows.push(T.weatherGrip(tread, w));
        for (const v of [0, 30, 40, 55, 60, 70, 80, 95, 110, -70, NaN]) rows.push(T._t.aquaplane(v, w, tread));
        rows.push(T._t.aquaplaneSafeV(w, tread));
      }
    }
    const cars = [null, {}, { tread: 1 }, { tread: 0 }, { wxFollow: true, tyre: { tread: 2 } },
      { wxFollow: true, tyre: { tread: 0 }, wxMix: 0.3, wxPrev: 2 }, { wxFollow: true, tyre: { tread: 1 }, wxMix: 1, wxPrev: 0 },
      { wxFollow: true, tyre: {}, wxMix: 0.5, wxPrev: 1 }];
    for (const c of cars) for (const weather of ["dry", "wet", "rain", "storm"]) for (const m of [undefined, 0, 0.3, 0.8]) {
      rows.push(T.treadOf(c, weather, m));
      for (const s of [0, 0.5, 0.9]) {
        rows.push(T.carGrip(c, weather, m, s));
        const a = T.aquaInto(c, 75, weather, s, m);
        rows.push([a.mul, a.safeV]);
      }
    }
    for (const t of [0, 1, 2, 3]) rows.push(T.classForTread(t));
    return rows;
  }

  // Top level: each name has a js/ reader. `_t`: test-only (#10142).
  const KEYS = ["isLevel", "lateralCurve", "CURVE_PEAK_X", "CURVE_PEAK_X_F", "CURVE_FLOOR_R", "CURVE_FALL_W_R", "CURVE_HOLD_R",
    "MIN_LIFE_LAPS", "freeze", "thaw", "optTemp", "brakeBeta", "brakeFront", "arcTemps", "T_WINDOW", "BLIST_OVER", "classRecord",
    "optionRecord", "startRecord", "AI_CLASS", "treadFor", "treadOf", "carGrip", "classForTread", "wetness", "weatherGrip", "tractionMul", "RAIN", "CAUTION_WEAR", "aquaInto",
    "DROP_LIN", "DROP_CLIFF", "LONG_SHARE", "FUEL_LOAD", "create", "_t"];
  const T_KEYS = ["LEVELS", "CURVE_FLOOR", "CURVE_FALL_W", "gripFor", "humanLoad", "aiLoad", "fuelFrac", "frozen",
    "warmRate", "coolFor", "tempInto", "tempGrip", "grainStep", "blisterStep", "axleTilt", "AXLE_LONG", "AXLE_REST", "BB_REF", "T_AMBIENT",
    "T_TRACK_DELTA", "T_BLANKET", "T_INTER_BLANKET", "T_OPT_MID", "HEAT_K", "HEAT_ROLL", "HEAT_SLIP", "SINK_TRACK", "SEVERITY_DEFAULT", "LIFE_SCALE", "GRAIN_GRIP",
    "BLIST_GRIP", "applyCompound", "codeForLife", "WET_ROAD",
    "dryWear", "DRY_WEAR", "hotWear", "HOT_WEAR", "T_NIGHT_AIR", "NIGHT_TRACK_K", "aquaplane", "aquaplaneSafeV", "AQUA_WET", "AQUA_ONSET",
    "AQUA_RAMP", "asRain", "GRIP_FLOOR", "LIFE_MIN", "LIFE_MAX"];

  test("TyreModel keeps every export name, in order", () => {
    assert.deepEqual(Object.keys(T), KEYS);
    assert.deepEqual(Object.keys(T._t), T_KEYS);
    assert.ok(Object.isFrozen(T) && Object.isFrozen(T._t));
  });

  test("the thermal constants keep their values", () => {
    assert.equal(enc([T._t.T_AMBIENT, T._t.T_TRACK_DELTA, T._t.T_BLANKET, T._t.T_OPT_MID, T.T_WINDOW, T._t.HEAT_K, T._t.HEAT_ROLL, T._t.HEAT_SLIP,
      T._t.SINK_TRACK, T._t.GRAIN_GRIP, T._t.BLIST_GRIP, T.BLIST_OVER]),
    enc([{ dry: 30, overcast: 22, fog: 18, wet: 16, rain: 13, snow: -2 }, { dry: 18, overcast: 10, fog: 5, wet: 3, rain: 1, snow: 0 }, 70, 105, 18,
      7.8, 1.0, 0.55, 0.45, 0.05, 0.14, 35]));
  });

  test("the wet ladder constants keep their values", () => {
    assert.equal(enc([T._t.WET_ROAD, T.RAIN, T._t.AQUA_WET, [...T._t.AQUA_ONSET], T._t.AQUA_RAMP, Object.isFrozen(T._t.AQUA_ONSET)]),
      enc([0.25, 0.72, 0.72, [140 / 3.6, 215 / 3.6, 290 / 3.6], 70 / 3.6, true]));
  });

  // Recorded on the pre-carve tree (tyre-model.js alone). A change here is a behaviour change, not a carve.
  test("stepTemp / tempGrip / grain / blister trajectories are bit-identical", () => {
    assert.equal(sha(thermal()), "51c86d49313f2cf81ce2298b6af37f4817f8f3d83f8cd36946f876e48ae2d8b8");
  });

  test("arc temperatures and weather tables are bit-identical", () => {
    assert.equal(sha(arcs()), "9c14f0a8d901c8a91a1119837f60d00cc5b816f4ef1fb50e77470eb015b7e4cc");
  });

  // Re-recorded for #11221 H7: only the 7 weatherGrip(tread, NaN) rows moved, NaN -> the dry value (diffed row by row).
  // Re-recorded for #15216: the wet and rain rows of WET_GRIP moved; treadFor and the aquaplane curve did not.
  test("wet grip, tread choice and aquaplaning are bit-identical", () => {
    assert.equal(sha(wet()), "0b589d97d9ed907872922e7e4eb1303807ad1e73606f27c04a3e790c4a0ec74b");
  });
}

test("brakeFront stays finite at zero axle load and brakeBeta holds on a non-positive step (#10995 G231)", () => {
  const { T } = load();
  for (const [beta, f, r] of [[0, 0, 0], [1, 0, 0], [0.5, 0, 0], [NaN, 0.5, 0.5], [0.8, -1, 0]]) {
    const v = T.brakeFront(beta, f, r);
    assert.ok(Number.isFinite(v), `brakeFront(${beta}, ${f}, ${r}) = ${v}`);
    assert.equal(v, 1, "no load is the neutral scale");
  }
  assert.equal(T.brakeFront(1, 0.5, 0.5), 1, "a straight-line stop is unchanged");
  const prev = 0.9;
  for (const dt of [-1, 0, NaN]) assert.equal(T.brakeBeta(prev, 1, dt), prev, `dt ${dt} holds prev`);
  const step = T.brakeBeta(prev, 1, 1 / 60);
  assert.ok(Number.isFinite(step) && step <= prev, "a positive step still eases toward the target");
});

test("weatherGrip skips the wet row on a dry surface, including invalid tread fallback", () => {
  const { T, grip } = load();
  const wet = grip.wet;
  let reads = 0;
  Object.defineProperty(grip, "wet", { get() { reads++; return wet; } });
  for (const t of [0, 1, 2, -1, 3, 0.5, NaN]) {
    assert.equal(T.weatherGrip(t, 0), grip.dry[t] ?? grip.dry[0]);
  }
  assert.equal(reads, 0);
  assert.equal(T.weatherGrip(1, 0.25), grip.dry[1] + (wet[1] - grip.dry[1]) * 0.5);
  assert.ok(reads > 0);
});

// Hunt 2026-12-12 H7 (#11221): clamp passes NaN, so weatherGrip returned NaN for NaN wetness. It reads as dry now.
test("weatherGrip: NaN wetness reads as dry for each tread", () => {
  const { T } = load();
  for (const t of [0, 1, 2]) {
    assert.equal(T.weatherGrip(t, NaN), T.weatherGrip(t, 0), `tread ${t}`);
    assert.ok(Number.isFinite(T.weatherGrip(t, NaN)));
  }
});

// Hunt 2026-12-12 H5: optTemp / coolFor read module-level tread tables instead
// of building an array literal per call (per car per tick). The outputs are the
// literal-array values, captured on 6bbc7ef1 before the change, bit for bit.
const TEMP_PIN = [   // [life, tread, optTemp, coolFor]
  [0.3, 0, 84.69999999999999, 0.12061488002341014],
  [0.3, 1, 75, 0.0974961562721754],
  [0.3, 2, 60, 0.12074443413729133],
  [0.3, undefined, 84.69999999999999, 0.12061488002341014],
  [0.48, 0, 91, 0.09908757948101049],
  [0.48, 1, 75, 0.09092338169202871],
  [0.48, 2, 60, 0.1126043599257885],
  [0.48, undefined, 91, 0.09908757948101049],
  [0.6, 0, 95.2, 0.08737511940773762],
  [0.6, 1, 75, 0.08654153197193094],
  [0.6, 2, 60, 0.10717764378478666],
  [0.6, undefined, 95.2, 0.08737511940773762],
  [0.74, 0, 100.1, 0.07571618401759532],
  [0.74, 1, 75, 0.08142937396515021],
  [0.74, 2, 60, 0.10084647495361782],
  [0.74, undefined, 100.1, 0.07571618401759532],
  [0.88, 0, 105, 0.06576513452914798],
  [0.88, 1, 75, 0.07631721595836949],
  [0.88, 2, 60, 0.09451530612244899],
  [0.88, undefined, 105, 0.06576513452914798],
  [1.05, 0, 110.95, 0.055481375179384805],
  [1.05, 1, 75, 0.0701095955215643],
  [1.05, 2, 60, 0.0868274582560297],
  [1.05, undefined, 110.95, 0.055481375179384805],
  [1.2, 0, 116.2, 0.047708721336282164],
  [1.2, 1, 75, 0.0646322833714421],
  [1.2, 2, 60, 0.08004406307977738],
  [1.2, undefined, 116.2, 0.047708721336282164],
];
test("optTemp / coolFor outputs are pinned over life 0.3..1.2 x tread 0..2", () => {
  for (const [life, tread, opt, cool] of TEMP_PIN) {
    assert.equal(T.optTemp(life, tread), opt, `optTemp(${life}, ${tread})`);
    assert.equal(T._t.coolFor(life, tread), cool, `coolFor(${life}, ${tread})`);
  }
});
test("optTemp / coolFor build no array literal per call", () => {
  const src = readFileSync(join(ROOT, "js/physics/tyre-model.js"), "utf8");
  for (const name of ["optTemp", "coolFor"]) {
    const at = src.indexOf(`function ${name}(`);
    assert.ok(at > 0, name + " found");
    const body = src.slice(at, src.indexOf("\n\n", at));   // each helper ends at a blank line
    assert.ok(body.length > 0, name + " body sliced");
    assert.doesNotMatch(body.replace(/\/\/.*$/gm, ""), /(?:[(=,|:?]|\breturn)\s*\[/, `${name} builds an array literal`);
  }
});

// ── #15546: treaded tyres on a dry road, wear from heat, cooler nights ───────────────────────────────────────────
const CLS = ["wet", "inter", "soft"];
function wearEnv(over = {}) {
  const env = { lapsTarget: 25, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceTyreWear: "real",
    session: "race", raceWeather: "dry", weatherArc: null, night: false, wet: 0, trackWetness: () => env.wet, carWet: () => env.wet, ...over };
  return env;
}
/** One step's wear at a held surface temperature (default: the optimum), per lap of a class set. */
function rate(env, cls, ts) {
  const s = T.create(env), c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null };
  s.fit(c, T.classRecord(cls)); c.tyreTs = c.tyreTb = ts ?? T.optTemp(c.tyre.life, c.tyre.tread);
  s.update(c, 1 / 60);
  return c.tyreWear * 5386 / (60 / 60);
}

test("#15546 W17: on a dry road the full wet goes first, then the inter, then a soft", () => {
  const laps = CLS.map((cls) => 1 / rate(wearEnv(), cls));
  assert.ok(laps[0] < laps[1] && laps[1] < laps[2], `laps wet < inter < soft: ${laps.map((n) => n.toFixed(1))}`);
});

test("#15546 W17: from WET_ROAD up a treaded set wears by its life alone; below it the rate rises to the dry factor", () => {
  const { dryWear, DRY_WEAR, WET_ROAD } = T._t;
  for (const w of [WET_ROAD, 0.5, 0.72, 1]) for (const t of [0, 1, 2]) assert.equal(dryWear(t, w), 1, `tread ${t} at ${w}`);
  assert.equal(dryWear(0, 0), 1, "a slick is never charged");
  for (const t of [1, 2]) {
    assert.equal(dryWear(t, 0), DRY_WEAR[t]);
    let last = 1;
    for (let w = WET_ROAD - 0.05; w >= 0; w -= 0.05) { assert.ok(dryWear(t, w) > last, `tread ${t} rises as the road dries, at ${w}`); last = dryWear(t, w); }
  }
  // Through update(): two wet roads wear alike, and the wet's order against the inter is its life (1.10 / 1.00).
  const r = (cls, wet) => rate(wearEnv({ wet }), cls);
  for (const cls of ["inter", "wet"]) assert.equal(r(cls, WET_ROAD), r(cls, 1), `${cls}: no extra wear on a wet road`);
  assert.ok(Math.abs(r("inter", 1) / r("wet", 1) - 1.1) < 1e-9, "wet-road wear is distance x load / life");
});

test("#15546 W17: the wear reads the road under the car, not the lap mean", () => {
  const env = wearEnv({ wet: 1 }); env.carWet = () => 0;
  assert.ok(Math.abs(rate(env, "inter") / rate(wearEnv({ wet: 1 }), "inter") - T._t.DRY_WEAR[1]) < 1e-9);
});

test("#15546 W17: lapsLeft follows the road: a set driven in the rain reads the dry rate once the road dries, and back", () => {
  const env = wearEnv({ wet: 1 }), s = T.create(env);
  const c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null, prog: 0 };
  s.fit(c, T.classRecord("inter"));
  const drive = (laps) => { for (let i = 0, n = Math.round(laps * 5386); i < n; i++) { c.prog += 1; c.lap = 1 + Math.floor(c.prog / 5386); s.update(c, 1 / 60); } };
  const fresh = s.lapsLeft(c);
  env.wet = 0;
  assert.ok(Math.abs(fresh / s.lapsLeft(c) - T._t.DRY_WEAR[1]) < 1e-9, "a fresh set plans the dry road's laps");
  assert.ok(Math.abs(s.info(c).lifeLaps - 25 / T._t.DRY_WEAR[1]) < 0.01, "and so does its life in laps");
  env.wet = 1;
  drive(3); const wetLeft = s.lapsLeft(c);
  env.wet = 0; const dryLeft = s.lapsLeft(c);
  assert.ok(Math.abs(wetLeft / dryLeft - T._t.DRY_WEAR[1]) < 1e-9, `${wetLeft} -> ${dryLeft}`);
  // The promise holds: the rate over the next laps, on a hand-held load, is the one lapsLeft gave (fuel burn aside).
  const w0 = c.tyreWear; drive(2);
  const real = (1 - w0) / ((c.tyreWear - w0) / 2);
  assert.ok(Math.abs(real / dryLeft - 1) < 0.1, `promised ${dryLeft.toFixed(2)}, driven rate gives ${real.toFixed(2)}`);
  env.wet = 1;
  assert.ok(s.lapsLeft(c) > s.lapsOn(c) * (1 - c.tyreWear) / c.tyreWear * 1.2, "back in the rain the dry laps no longer set the rate");
  assert.ok(!Object.keys(c).some((key) => /dry/i.test(key)), "no field is added to the car");
  // A refit starts the share again: the new set reads its own rate.
  s.fit(c, T.classRecord("inter")); drive(1.5);
  const own = 1.5 / c.tyreWear * (1 - c.tyreWear);
  assert.ok(Math.abs(s.lapsLeft(c) / own - 1) < 0.02, `a refit in the rain: ${s.lapsLeft(c)} against ${own}`);
});

test("#15546 W17: wear written from outside is priced once, not twice", () => {
  const env = wearEnv(), s = T.create(env);
  const c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null, prog: 0 };
  s.fit(c, T.classRecord("inter"));
  c.prog = 4 * 5386; c.lap = 5; c.tyreWear = 0.5;   // a drop-in or the host's row: wear, and no share
  assert.ok(Math.abs(s.lapsLeft(c) - 4) < 1e-9, `4 laps took half the set, so 4 are left: ${s.lapsLeft(c)}`);
  s.update(c, 1 / 60);
  assert.ok(Math.abs(s.lapsLeft(c) - 4) < 0.02, `and a tick later: ${s.lapsLeft(c)}`);
  c.tyreWear = 0.25; c.prog = 2 * 5386; c.lap = 3;   // a rewind
  assert.ok(Math.abs(s.lapsLeft(c) - 6) < 0.02, `after a rewind: ${s.lapsLeft(c)}`);
  s.setLevel("off"); assert.equal(s.info(c).lifeLaps, 25, "wear off: the whole race, whatever the road");
});

test("#15546 W17: a dry line under the car reaches the laps-left figure while the lap mean is still wet", () => {
  const env = wearEnv({ wet: 0.3, weatherArc: { from: "wet", to: "dry", t: 1, dur: 1e9 } }), s = T.create(env);
  env.carWet = () => 0.12;
  const c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null, prog: 0 };
  s.fit(c, T.classRecord("inter"));
  for (let i = 0; i < 4 * 5386; i++) { c.prog += 1; c.lap = 1 + Math.floor(c.prog / 5386); s.update(c, 1 / 60); }
  const own = 4 / c.tyreWear * (1 - c.tyreWear);
  assert.ok(Math.abs(s.lapsLeft(c) / own - 1) < 0.03, `${s.lapsLeft(c)} against the driven rate's ${own}`);
});

test("#15546 W17: under a local shower the lap mean cannot hide the dry half of the lap", () => {
  const env = wearEnv({ wet: 0.5, weatherArc: { cell: { life: 1e9 }, from: "dry", to: "rain", t: 0, dur: 1e9 } }), s = T.create(env);
  let k = 0; env.carWet = () => (k++ % 2 ? 1 : 0);
  const c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null, prog: 0 };
  s.fit(c, T.classRecord("inter"));
  for (let i = 0; i < 4 * 5386; i++) { c.prog += 1; c.lap = 1 + Math.floor(c.prog / 5386); s.update(c, 1 / 60); }
  const own = 4 / c.tyreWear * (1 - c.tyreWear);
  assert.ok(Math.abs(s.lapsLeft(c) / own - 1) < 0.03, `the driven rate, dry half included: ${s.lapsLeft(c)} against ${own}`);
});

test("#15546 W16: heat wears a set only above its window, and no more than HOT_WEAR", () => {
  const { hotWear, HOT_WEAR } = T._t;
  for (const cls of ["soft", "medium", "hard", "inter", "wet"]) {
    const { life, tread } = T.classRecord(cls), opt = T.optTemp(life, tread), edge = opt + T.T_WINDOW;
    for (const ts of [-40, opt - 60, opt, edge]) assert.equal(hotWear(ts, life, tread), 1, `${cls} at ${ts}`);
    assert.ok(hotWear(edge + 10, life, tread) > 1 && hotWear(edge + 20, life, tread) > hotWear(edge + 10, life, tread));
    assert.equal(hotWear(400, life, tread), 1 + HOT_WEAR, `${cls}: bounded`);
  }
  const opt = T.optTemp(0.74, 0), at = (ts) => rate(wearEnv(), "medium", ts);
  assert.equal(at(opt), at(opt - 30), "below the window: as before");
  assert.ok(at(opt + T.T_WINDOW + 20) / at(opt) > 1.2, `20 C over: ${at(opt + T.T_WINDOW + 20) / at(opt)}`);
});

test("#15546 W15: a night race has cooler air and asphalt near it; by day and with wear off nothing moves", () => {
  for (const raceWeather of ["dry", "overcast", "fog", "wet", "rain", "storm", "snow"]) {
    const env = wearEnv({ raceWeather }), s = T.create(env), read = () => [s.ambient(), s.trackTemp()];
    const w = T._t.asRain(raceWeather), day = [T._t.T_AMBIENT[w], T._t.T_AMBIENT[w] + T._t.T_TRACK_DELTA[w]];
    assert.deepEqual(read(), day, raceWeather);
    env.night = true;
    const [a, k] = read();
    assert.ok(a < day[0] && k < day[1], `${raceWeather}: ${a}/${k} under ${day}`);
    assert.ok(k - a <= 5, `${raceWeather}: asphalt ${k} close to the air ${a}`);
    s.setLevel("off"); assert.deepEqual(read(), day, "wear off: unchanged");
  }
});

test("#15546 W15: at racing load every slick still reaches its window on a night track", () => {
  const { T_AMBIENT, T_TRACK_DELTA, T_NIGHT_AIR, NIGHT_TRACK_K, tempGrip } = T._t;
  const amb = T_AMBIENT.dry - T_NIGHT_AIR, track = amb + T_TRACK_DELTA.dry * NIGHT_TRACK_K;
  for (const life of [T._t.LIFE_MIN, 0.48, 0.74, 1.05, T._t.LIFE_MAX]) {
    let ts = 70, tb = 70;
    for (let i = 0; i < 900 * 60; i++) [ts, tb] = stepTemp(ts, tb, { load: 1.10, vFrac: 0.95, amb, track, life, tread: 0, slide: 0, dt: 1 / 60 });
    const opt = T.optTemp(life, 0);
    assert.ok(ts > opt - T.T_WINDOW && ts < opt, `life ${life}: ${ts.toFixed(1)} in the window under ${opt.toFixed(1)}`);
    assert.equal(tempGrip(ts, life, 0), 1);
  }
});

test("#15546 W15: the same laps leave a set cooler at night, and wear it no differently", () => {
  const after = (night) => {
    const s = T.create(wearEnv({ night })), c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null };
    s.fit(c, T.classRecord("medium"));
    for (let i = 0; i < 60 * 60; i++) s.update(c, 1 / 60);
    return c;
  };
  const day = after(false), night = after(true);
  assert.ok(night.tyreTs < day.tyreTs - 5, `surface ${night.tyreTs.toFixed(1)} against ${day.tyreTs.toFixed(1)} by day`);
  assert.equal(night.tyreWear, day.tyreWear);
});

test("#15546 W17: a fresh set does not inherit the old set's last-lap rate", () => {
  const env = wearEnv({ weatherArc: { from: "dry", to: "rain", t: 1, dur: 1e9 } }), s = T.create(env);
  const c = { human: false, speed: 60, consistency: 0.75, accSm: 0, lap: 1, tread: null, prog: 0 };
  s.fit(c, T.classRecord("inter"));
  for (let i = 0; i < 5386; i++) { c.prog += 1; s.update(c, 1 / 60); }
  env.wet = 1; s.fit(c, T.classRecord("inter"));
  assert.ok(Math.abs(s.lapsLeft(c) - s.planLaps(1, 25)) < 1e-9, `a new inter on a wet road plans its whole life: ${s.lapsLeft(c)}`);
});

// #16674 m1: wear is distance × load, so a slow lap currently spends the set
// like a racing lap. Race control stamps `_scCaution` at VSC and above; the
// wear step reads that mark and nothing about curvature or the racing line.
test("#16674: two laps under the caution mark wear clearly less than two racing laps, for the player and the AI", () => {
  const wear = (extra, speed) => {
    const s = ctxFor({ laps: 20 }); s.setLevel("real");
    const c = freshCar(s, 0.74, Object.assign({ speed }, extra));
    run(s, c, 2, { speed });
    return c.tyreWear;
  };
  const green = wear({}, 60);
  const greenAgain = wear({}, 60);
  assert.equal(greenAgain, green, "green-flag wear is unchanged");
  const slowUnmarked = wear({}, 27);
  assert.ok(Math.abs(slowUnmarked - green) / green < 0.2,
    `a slow lap without the caution mark still wears like racing (${slowUnmarked} vs ${green})`);
  const sc = wear({ _scCaution: 1 }, 27);
  const vsc = wear({ _scCaution: 1 }, 36);
  assert.ok(sc < green * 0.6, `two safety-car laps wear clearly less: ${sc} vs racing ${green}`);
  assert.ok(vsc < green * 0.6, `two VSC laps wear clearly less: ${vsc} vs racing ${green}`);
  const playerGreen = wear({ human: true, yawRateCur: 0, axFrac: 0, skidIntensity: 0 }, 60);
  const playerSc = wear({ human: true, yawRateCur: 0, axFrac: 0, skidIntensity: 0, _scCaution: 1 }, 27);
  assert.ok(playerSc < playerGreen * 0.6, `the player also saves the set under the mark: ${playerSc} vs ${playerGreen}`);
  const marked = ctxFor({ laps: 20 }); marked.setLevel("real");
  const onMark = freshCar(marked, 0.74, { _scCaution: 1, speed: 27 });
  run(marked, onMark, 2, { speed: 27 });
  assert.ok(Math.abs(marked.cautionLaps(onMark) - 2) < 0.05, `two caution laps are counted: ${marked.cautionLaps(onMark)}`);
  const open = ctxFor({ laps: 20 }); open.setLevel("real");
  const racingCar = freshCar(open, 0.74);
  run(open, racingCar, 2);
  assert.equal(open.cautionLaps(racingCar), 0, "a racing lap adds no caution distance");
  marked.fit(onMark, { id: "t", code: "M", life: 0.74, off: 0, tread: 0, colour: [1, 1, 1] });
  assert.equal(marked.cautionLaps(onMark), 0, "a fitted set starts with no caution distance");
});
