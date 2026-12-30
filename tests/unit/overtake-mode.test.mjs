/* overtake-mode.test.mjs — the 2026 OVERTAKE rule (js/race/overtake-mode.js)
 * and the two race-control rules that landed with it, in a VM.
 *
 * FIA 2026 F1 Sporting Regulations Section B, Iss. 07:
 *   B7.2.3(c)  under 1 s behind the car ahead at the Detection Line earns
 *              Overtake at the Activation Line (the timing line): an extra
 *              0.5 MJ, deployable at will over that following lap.
 *   B7.2.2(d)  low grip conditions disable Overtake (B7.1.2(b): partial aero).
 *   B5.13      under the Safety Car the field queues up behind it.
 *
 * Pure module rules — no game.js. The game-vm half (the detection line on a
 * real Monza lap) is Row 4 of tests/unit/physics-rows-vm.test.mjs.
 *
 * Run: node --test tests/unit/overtake-mode.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require("../../tools/track/verify-track.cjs");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

function load(extra = {}) {
  const ctx = vm.createContext({ Math, JSON, Object, Array, String, Number, isNaN, isFinite, console, window: {}, ...extra });
  ctx.window = ctx;
  seedLog(ctx);
  for (const f of ["js/physics/consts.js", "js/track/core/space.js", "js/race/overtake-mode.js", "js/race/race-control.js"])
    vm.runInContext(src(f), ctx, { filename: absSrc(f) });
  return { OM: vm.runInContext("OvertakeMode", ctx), RC: vm.runInContext("RaceControl", ctx), P: vm.runInContext("PhysicsConsts", ctx), ctx };
}

const L = 5000;
const track = (def = {}) => ({ total: L, def });
const car = (over = {}) => ({ s: 0, lap: 1, human: false, ...over });

test("0.5 MJ maps onto the battery unit: 1/8 of the 4 MJ Energy Store window", () => {
  const { OM, P } = load();
  assert.equal(P.OT_MJ, 0.5);
  assert.equal(P.ES_MJ, 4);
  assert.equal(OM.energy(), 0.125);
  assert.equal(OM.mj({ otE: 0.125 }), 0.5);
  assert.equal(OM.mj({ otE: 0 }), 0);
  assert.equal(P.OT_COOL_LO, undefined, "the timed lockout is gone");
});

test("crossed() is a wrap-safe forward crossing and ignores teleports and reverses", () => {
  const { OM } = load();
  assert.equal(OM.crossed(4490, 4510, 4500, L), true);
  assert.equal(OM.crossed(4500, 4510, 4500, L), false, "starting ON the line is not crossing it");
  assert.equal(OM.crossed(4490, 4500, 4500, L), true, "landing on it is");
  assert.equal(OM.crossed(4510, 4490, 4500, L), false, "backwards");
  assert.equal(OM.crossed(4990, 20, 10, L), true, "across the start line");
  assert.equal(OM.crossed(100, 4600, 4500, L), false, "a jump of more than half a lap is a teleport");
  assert.equal(OM.crossed(NaN, 10, 5, L), false);
});

test("the detection line defaults to 90 % of the lap and a circuit's otDetectFrac goes through TrackSpace", () => {
  const { OM } = load();
  assert.equal(OM.DETECT_FRAC, 0.9);
  assert.equal(OM.detectS(track()), 0.9 * L);
  // Authored in the same frame as every frac-keyed table: _sceneryShift applies.
  const def = { otDetectFrac: 0.8, _sceneryShift: 0.1 };
  assert.ok(Math.abs(OM.detectFrac(def) - 0.9) < 1e-12, "0.8 authored + 0.1 scenery shift");
  assert.ok(Math.abs(OM.detectFrac({ otDetectFrac: 0.95, _sceneryShift: 0.1 }) - 0.05) < 1e-12, "and wraps");
});

test("authored detection fraction survives circuit normalization and keeps its frame", () => {
  const tracks = buildContext();
  const ctx = tracks._vmContext;
  const factory = vm.runInContext("TrackDef", ctx);
  const file = "js/race/overtake-mode.js";
  const mode = vm.runInContext(src(file) + "\n;OvertakeMode", ctx, { filename: absSrc(file) });
  const build = (id, override = {}) => {
    const raw = ctx.TrackDefs.find((def) => def.id === id);
    return tracks.buildCenterline(factory.fromRaw({ ...raw, ...override }), { line: false });
  };
  const fractionAt = (built) => mode.detectS(built) / built.total;
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

  const silverstone = build("silverstone", { otDetectFrac: 0.42 });
  const shift = silverstone.def._sceneryShift;
  assert.ok(shift > 0 && shift < 1, "Silverstone has a shifted authoring origin");
  assert.equal(silverstone.def.otDetectFrac, 0.42, "normalization keeps the raw fraction");
  close(fractionAt(silverstone), (0.42 + shift) % 1);
  close(fractionAt(build("silverstone", { otDetectFrac: 1 - shift / 2 })), shift / 2);

  close(fractionAt(build("monza", { otDetectFrac: 0.42 })), 0.42);
  assert.equal(fractionAt(build("monza", { otDetectFrac: 0 })), 0, "zero is a valid station");
  for (const override of [{}, { otDetectFrac: NaN }, { otDetectFrac: Infinity }, { otDetectFrac: "0.42" }]) {
    const built = build("silverstone", override);
    assert.equal(Object.hasOwn(built.def, "otDetectFrac"), false);
    close(fractionAt(built), 0.9);
  }
});

// #14782: the FIA 2026 event maps' Detection Lines as RACING-lap fractions. The
// defs author them in the scenery frame, so this checks the built position.
test("detection lines sit where the FIA event maps put them", () => {
  const tracks = buildContext();
  const ctx = tracks._vmContext;
  const file = "js/race/overtake-mode.js";
  const mode = vm.runInContext(src(file) + "\n;OvertakeMode", ctx, { filename: absSrc(file) });
  const at = (id) => {
    const built = tracks.buildCenterline(tracks.LIST.find((def) => def.id === id), { line: false });
    return mode.detectS(built) / built.total;
  };
  const FIA = {
    baku: 0.678, interlagos: 0.746, monza: 0.828, catalunya: 0.858, singapore: 0.861,
    monaco: 0.847, hungaroring: 0.870, shanghai: 0.881, spa: 0.944, suzuka: 0.943,
  };
  const bad = [];
  for (const [id, f] of Object.entries(FIA)) {
    const got = at(id);
    if (!(Math.abs(got - f) <= 0.005)) bad.push(`${id}: ${got.toFixed(4)}, FIA ${f}`);
  }
  assert.deepEqual(bad, []);
  assert.equal(at("silverstone"), 0.9, "a circuit with no override keeps the default");
});

test("the traffic search and the allowance share one detection-line lookup", () => {
  let lookups = 0;
  class CountedWeakMap extends WeakMap {
    get(key) { lookups++; return super.get(key); }
  }
  const { OM } = load({ WeakMap: CountedWeakMap });
  const t = track(), c = car({ s: 4510, _otS: 4490 });
  assert.equal(OM.detectionCrossed(c, t), false, "a missing lap marker must seed both trackers");
  OM.lines(c, t, 0.5, true);
  assert.equal(c._otS, c.s);
  c._otS = 4490;
  for (const [s, expected] of [[4510, true], [4490, false]]) {
    c.s = s;
    lookups = 0;
    const detected = OM.detectionCrossed(c, t);
    assert.equal(detected, expected);
    OM.lines(c, t, 0.5, true, detected);
    assert.equal(lookups, 1);
    assert.equal(c.otEarned, true, "the backwards recross preserves the existing grant");
  }
});

test("under 1 s at the detection line EARNS it; the timing line GRANTS it for one lap; unused, it expires", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4400 });
  OM.reset(c);
  OM.lines(c, t, 0.6, true);                  // seeds the trackers
  c.s = 4460; OM.lines(c, t, 0.6, true);
  assert.equal(c.otEarned, false, "not at the line yet");
  c.s = 4520; OM.lines(c, t, 0.6, true);
  assert.equal(c.otEarned, true, "0.6 s behind at the line");
  assert.equal(c.otE, 0, "nothing to spend before the timing line");
  assert.equal(OM.arm(c, true, true), false);

  c.s = 10; c.lap = 2; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0.125, "granted at the Activation Line");
  assert.equal(c.otEarned, false);
  assert.equal(OM.arm(c, true, true), true);

  // The next detection line with no car within a second: nothing earned, and
  // the unspent allowance lapses at the following timing line.
  c.s = 4400; OM.lines(c, t, 5, true); c.s = 4520; OM.lines(c, t, 5, true);
  assert.equal(c.otEarned, false);
  c.s = 5; c.lap = 3; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0, "a lap's allowance does not carry over");
});

test("opening-lap grant survives the gate-closed Activation so it is usable on lap 2", () => {
  // RaceControl.otEnabled is false until the leader starts lap 2. Earn on lap 0,
  // grant at lap → 1 (gate still closed); without a hold the next Activation
  // would lapse it unused exactly when the gate opens.
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 0, human: true });
  OM.reset(c);
  OM.lines(c, t, 0.5, true);
  c.s = 4520; OM.lines(c, t, 0.5, true);
  assert.equal(c.otEarned, true);
  c.s = 10; c.lap = 1; OM.lines(c, t, 0.5, true);
  assert.equal(c.otE, 0.125, "granted at the first S/F");
  assert.equal(OM.arm(c, false, true), false, "race-wide gate still closed on lap 1");
  // Next Activation with nothing re-earned: hold keeps the opening grant.
  c.s = 4400; OM.lines(c, t, 5, true); c.s = 4520; OM.lines(c, t, 5, true);
  c.s = 5; c.lap = 2; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0.125, "still armed when the gate opens");
  assert.equal(OM.arm(c, true, true), true);
  // A further unused lap still lapses (one-lap rule after the hold).
  c.s = 4400; OM.lines(c, t, 5, true); c.s = 4520; OM.lines(c, t, 5, true);
  c.s = 5; c.lap = 3; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0, "lapses after the held lap");
});

test("a grant made under the Safety Car is held until Overtake is enabled again (#6546 P9)", () => {
  // Earn at Detection on green, the SC comes out before the timing line: the
  // grant lands while otEnabled is false. It must survive every gate-shut
  // Activation and be usable on the first lap with the gate back on.
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 4 });
  OM.reset(c);
  OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  assert.equal(c.otEarned, true, "earned on green");
  OM.arm(c, false, true);                                    // SC deployed
  c.s = 10; c.lap = 5; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
  assert.equal(c.otE, 0.125, "granted at the line under the SC");
  for (const lap of [6, 7]) {                                // SC laps, then its one-lap hold
    c.s = 4400; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
    c.s = 4520; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
    c.s = 10; c.lap = lap; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
    assert.equal(c.otE, 0.125, "held through gate-shut Activation " + lap);
  }
  c.s = 4400; OM.lines(c, t, 5, true); OM.arm(c, true, true);   // SC ended: the leader re-opened the gate mid-lap
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 8; OM.lines(c, t, 5, true);
  assert.ok(c.otE > 0, "allowance > 0 on the first lap with Overtake back on");
  assert.equal(OM.arm(c, true, true), true, "and it can be deployed");
  c.s = 4400; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 9; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0, "one unused lap with the gate open still lapses");
});

test("the leader's own crossing that re-opens the gate starts the held lap (no extra lap)", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 4 });
  OM.reset(c);
  OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 0.5, true); OM.arm(c, false, true);
  c.s = 10; c.lap = 5; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
  c.s = 4400; OM.lines(c, t, 5, false); OM.arm(c, false, true);
  c.s = 4520; OM.lines(c, t, 5, false); OM.arm(c, false, true);
  c.s = 10; c.lap = 6; OM.lines(c, t, 5, false);
  assert.equal(c.otE, 0.125, "kept: the gate was shut before this crossing");
  assert.equal(OM.arm(c, true, true), true, "the same tick's otEnabled opens it");
  c.s = 4400; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 7; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0, "lapses after the one open lap");
});

test("a grant with the gate open still lapses after one unused lap", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 4 });
  OM.reset(c);
  OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 5; OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  assert.equal(c.otE, 0.125);
  assert.equal(c._otHold, false, "no hold on a green grant");
  c.s = 4400; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 6; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0);
});

test("1.0 s is not 'less than one second', and a closed detection (SC, low grip) earns nothing", () => {
  const { OM } = load();
  const t = track();
  for (const [gap, open, want] of [[0.99, true, true], [1.0, true, false], [0.3, false, false], [Infinity, true, false]]) {
    const c = car({ s: 4490 }); OM.reset(c); OM.lines(c, t, gap, open);
    c.s = 4510; OM.lines(c, t, gap, open);
    assert.equal(c.otEarned, want, `gap ${gap} open ${open}`);
  }
});

test("a missing gap (null/NaN) does not earn — null < 1 is true in JS", () => {
  const { OM } = load();
  const t = track();
  for (const gap of [null, undefined, NaN]) {
    const c = car({ s: 4490 }); OM.reset(c); OM.lines(c, t, gap, true);
    c.s = 4510; OM.lines(c, t, gap, true);
    assert.equal(c.otEarned, false, `gap ${gap} must not earn`);
  }
});

test("a car shoved back over the line and re-crossing is neither re-granted nor stripped", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4490, lap: 4 });
  OM.reset(c); OM.lines(c, t, 0.5, true);
  c.s = 4510; OM.lines(c, t, 0.5, true);
  c.s = 10; c.lap = 5; OM.lines(c, t, 0.5, true);
  assert.equal(c.otE, 0.125);
  c.s = 4995; c.lap = 4; OM.lines(c, t, 0.5, true);   // RaceControl.lineTransition's reverse
  c.s = 12; c.lap = 5; OM.lines(c, t, 0.5, true);     // …and the recross
  assert.equal(c.otE, 0.125, "still the one allowance");
});

// One tick as game.js runs it (#11264 C2: the legacy spend() adapter is gone): OvertakeMode.prepare decides the
// toggle and the gates before braking/aero, OvertakeMode.consume pays only for this tick's actual thrust — true in
// the throttle branch with deploy > 0, false in the braking branch.
function tick(OM, c, dt, fire, gate, speedOK, push, thrust = true) {
  const started = OM.prepare(c, fire, gate, speedOK, push);
  OM.consume(c, dt, thrust, push);
  return started;
}

test("spending: a full allowance lasts exactly otTimeFor(c) seconds; the human's button toggles, the AI's fire runs it out", () => {
  const { OM } = load();
  const dt = 1 / 60, push = 4.2;
  const h = car({ human: true, otE: 0.125 });
  assert.equal(OM.arm(h, true, true), true);
  assert.equal(tick(OM, h, dt, true, true, true, push), true, "the press starts it");
  assert.equal(h.otArmed, true, "armed was read before the press");
  assert.ok(h.otT > 0 && h.otE < 0.125);
  OM.arm(h, true, true);
  assert.equal(h.otArmed, false, "not 'ready' while deploying");
  let ticks = 1;
  for (; ticks < 60; ticks++) { OM.arm(h, true, true); tick(OM, h, dt, false, true, true, push); }
  const left = h.otE;
  OM.arm(h, true, true);
  tick(OM, h, dt, true, true, true, push);   // second press: stop, keep the rest
  assert.equal(h.otOn, false);
  assert.equal(h.otT, 0);
  assert.ok(Math.abs(h.otE - left) < 1e-12, "stopping costs nothing");
  assert.ok(Math.abs(OM.mj(h) - 0.5 * (1 - 1 / push)) < 1e-3, `one second spent of a ${push} s allowance (${OM.mj(h)} MJ left)`);

  // AI: one fire, then it runs to empty in otTimeFor seconds.
  const a = car({ otE: 0.125 });
  OM.arm(a, true, true);
  tick(OM, a, dt, true, true, true, push);
  let n = 1;
  while (a.otOn && n < 10000) { OM.arm(a, true, true); tick(OM, a, dt, false, true, true, push); n++; }
  assert.ok(Math.abs(n * dt - push) <= dt + 1e-9, `emptied in ${(n * dt).toFixed(3)} s`);
  assert.equal(a.otE, 0);
  assert.equal(OM.arm(a, true, true), false, "nothing left to arm");
});

test("below the speed floor the push pauses (not cancelled); a closed gate cancels it", () => {
  const { OM } = load();
  const c = car({ human: true, otE: 0.125 });
  OM.arm(c, true, true); tick(OM, c, 1 / 60, true, true, true, 4);
  const e = c.otE;
  OM.arm(c, true, false); tick(OM, c, 1 / 60, false, true, false, 4);
  assert.equal(c.otOn, true, "still switched on");
  assert.equal(c.otT, 0, "but not deploying — deployTaper sees no push");
  assert.equal(c.otE, e, "and not spending");
  OM.arm(c, false, true); tick(OM, c, 1 / 60, false, false, true, 4);
  assert.equal(c.otOn, false, "the Safety Car / low grip / the pit limiter switch it off");
});

test("braking pauses the push (not cancelled): the allowance survives a braking zone, then spends again", () => {
  // The thrust only enters the acceleration in the throttle branch and braking
  // wins there, so burning MJ through a braking zone bought nothing. The braking
  // branch calls consume() with no thrust; the throttle branch with thrust.
  const { OM } = load();
  const dt = 1 / 60, push = 4;
  for (const human of [true, false]) {
    const c = car({ human, otE: 0.125 });
    OM.arm(c, true, true); tick(OM, c, dt, true, true, true, push);
    assert.equal(c.otOn, true);
    for (let i = 0; i < 30; i++) { OM.arm(c, true, true); tick(OM, c, dt, false, true, true, push); }
    const e = c.otE;
    assert.ok(e < 0.125, "it was spending before the brake");
    for (let i = 0; i < 120; i++) { OM.arm(c, true, true); tick(OM, c, dt, false, true, true, push, false); }   // 2 s on the brakes with OT armed
    assert.equal(c.otE, e, `${human ? "human" : "AI"}: allowance unchanged across 2 s of braking`);
    assert.equal(c.otOn, true, "still switched on, not cancelled");
    assert.equal(c.otT, 0, "but no push for deployTaper to see while braking");
    OM.arm(c, true, true); tick(OM, c, dt, false, true, true, push);
    assert.ok(c.otE < e && c.otT > 0, "off the brake it spends again");
  }
});

// ── RaceControl: low grip and the Safety Car queue ──────────────────────────

function rcWith(weather, wetness) {
  const TyreModel = { treadFor: (w, x) => (Number.isFinite(x) ? (x >= 0.72 ? 2 : x >= 0.25 ? 1 : 0) : w === "rain" ? 2 : w === "wet" ? 1 : 0) };
  const { RC } = load({ TyreModel, DebrisWorld: { active: () => false, hazards: () => null } });
  const saved = new Map([["caution", true]]);
  const notes = [];
  const G = {
    state: "race", ranked: [{ lap: 3 }], raceWeather: weather, trackWetness: () => wetness,
    netPlay: { ownsRaceControl: () => true, active: false },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
    announce: (m) => { notes.push(m); return true; },
  };
  return { rc: RC.create(G), G, notes };
}

test("#10588 TR3: qualifying grants the pot with nobody ahead; the race rule does not", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 100, lap: 1 });
  OM.reset(c);
  OM.lines(c, t, Infinity, true, false, true);
  assert.equal(c.otE, OM.energy(), "LTCS: a full pot with no car ahead");
  assert.equal(OM.arm(c, true, true), true);
  c.otE = 0; c.otOn = false;
  OM.lines(c, t, Infinity, true, false, true);
  assert.equal(c.otE, 0, "the same lap does not refill a spent pot");
  c.lap = 2; c.s = 10;
  OM.lines(c, t, Infinity, true, false, true);
  assert.equal(c.otE, OM.energy(), "the next lap grants it again");
  const race = car({ s: 100, lap: 3 });
  OM.reset(race);
  OM.lines(race, t, Infinity, true, false, false);
  assert.equal(race.otE, 0, "a race still needs a car within a second");
  // Review nit 4: a push across the line. The guard on otOn defers the grant to the
  // crossing, which ends the push (as the race's Activation does) and refills: one outcome.
  c.otOn = true; c.otE = 0.01; c.lap = 3; c.s = 10;
  OM.lines(c, t, Infinity, true, false, true);
  assert.deepEqual([c.otE, c.otOn], [OM.energy(), false], "the crossing ends the push and grants a fresh pot");
});

test("LOW GRIP (B7.2.2(d)): treaded-tyre conditions switch Overtake off and say so once", () => {
  const dry = rcWith("dry", 0);
  assert.equal(dry.rc.lowGrip(), false);
  assert.equal(dry.rc.otEnabled(), true);
  assert.equal(dry.rc.otDetectOpen(), true);
  dry.rc.update(0.1);
  assert.deepEqual(dry.notes, []);

  const wet = rcWith("wet", 0.5);
  assert.equal(wet.rc.lowGrip(), true);
  assert.equal(wet.rc.otEnabled(), false);
  assert.equal(wet.rc.otDetectOpen(), false);
  assert.equal(wet.rc.info().lowGrip, true, "the HUD reads the reason off info()");
  for (let i = 0; i < 5; i++) wet.rc.update(0.1);
  assert.deepEqual(wet.notes, ["LOW GRIP — OVERTAKE OFF"], "once, not every tick");
  wet.G.state = "results"; wet.rc.update(0.1); wet.G.state = "race"; wet.rc.update(0.1);
  assert.equal(wet.notes.length, 2, "and once again next race");
  // …the way the GAME starts the next race: reset(), never an update() outside
  // a race (updateCaution only runs in one). reset() did not clear the flag,
  // so RACE AGAIN in the wet lost the note (bug hunt 2026-09-29).
  wet.rc.reset(); wet.rc.update(0.1);
  assert.equal(wet.notes.length, 3, "reset() re-arms the note for the next race");

  // A weather arc drying the track below the intermediate threshold hands it back.
  wet.G.trackWetness = () => 0.2;
  assert.equal(wet.rc.otEnabled(), true);
});

test("NO PASSING UNDER A CAUTION, AI TOO: the car ahead in the running order is a speed ceiling once close", () => {
  const { RC } = load();
  // HOLD_M is module-local on RaceControl; pin the documented metres threshold here.
  const H = 12;
  const lead = { prog: 1000, speed: 40 }, mid = { prog: 1000 - H * 0.75, speed: 50 }, tail = { prog: 1000 - H * 0.75 - H * 1.5, speed: 60 };
  const ranked = [lead, mid, tail];
  assert.equal(RC.holdCap(lead, ranked), Infinity, "the leader holds behind nobody");
  assert.equal(RC.holdCap(mid, ranked), 40, "inside HOLD_M: never faster than the car ahead");
  const near = { prog: 1000 - H * 0.25, speed: 50 };
  assert.equal(RC.holdCap(near, [lead, near]), 36, "inside half of it: eases off (0.9)");
  assert.ok(RC.holdCap(tail, ranked) > mid.speed, "further back than HOLD_M: free to close up");
  // …at a speed it can still shed (#15518): behind a crawler the ceiling comes down with the gap.
  const crawl = { prog: 1000, speed: 6 }, back = (m) => { const c = { prog: 1000 - m, speed: 54 }; return RC.holdCap(c, [crawl, c]); };
  assert.ok(back(36) < 12 && back(20) < back(36), `closing on a crawler: ${back(36)} at 36 m, ${back(20)} at 20 m`);
  // …but a car with room to spare keeps the VSC cap (0.6 vTop): 200 m behind one in a slow corner, 300 m behind a crawler.
  const corner = { prog: 1000, speed: 18 }, far = { prog: 800, speed: 54 };
  assert.ok(RC.holdCap(far, [corner, far]) >= 54 && back(300) >= 54, `${RC.holdCap(far, [corner, far])} / ${back(300)}: slowed too early`);
  // …while a car catching a train at the SC pace (0.45 vTop) keeps scQueueFrac's catch-up cap (0.6 vTop, 2 s back).
  const train = { prog: 1000, speed: 40.5 }, late = { prog: 1000 - 81, speed: 54 };
  assert.ok(RC.holdCap(late, [train, late]) >= 54, "the SC train's catch-up is not slowed");
  // A car the regs let you pass is looked past to the next one.
  const pitting = { prog: 1000 - H * 0.1, speed: 10 };
  const r2 = [lead, pitting, mid];
  assert.equal(RC.holdCap(mid, r2, (o) => o === pitting), 40, "a fair car is skipped: hold behind the one beyond it");
  assert.equal(RC.holdCap(mid, r2), 10, "unskipped, it is the car to hold behind");
  const gone = { prog: 1000 - H * 0.1, speed: 0, retired: true };
  assert.equal(RC.holdCap(mid, [lead, gone, mid]), 40, "a retired car is never the car ahead");
});

test("SAFETY CAR QUEUE (B5.13): the leader runs SC pace, a car > 1 s adrift closes up faster, a queued car holds", () => {
  const { RC } = load();
  // SC_* stay module-local on RaceControl; pin the documented pace thresholds here.
  const SC_PACE = 0.45, SC_CATCH = 0.6;
  const vTop = 90, q = SC_PACE * vTop;   // metres per second of SC-pace gap
  const leader = { prog: 10000 };
  const mk = (gapS, ahead) => ({ prog: ahead.prog - gapS * q });
  const p2 = mk(0.8, leader), p3 = mk(3, p2), p4 = mk(1.5, p3);
  const cars = [leader, p2, p3, p4];
  assert.equal(RC.scQueueFrac(leader, cars, 5000, leader, vTop), SC_PACE, "the leader follows the SC");
  assert.equal(RC.scQueueFrac(p2, cars, 5000, leader, vTop), SC_PACE, "inside 1 s: hold the queue");
  assert.equal(RC.scQueueFrac(p3, cars, 5000, leader, vTop), SC_CATCH, "3 s adrift: the catch-up cap");
  const mid = RC.scQueueFrac(p4, cars, 5000, leader, vTop);
  assert.ok(Math.abs(mid - (SC_PACE + SC_CATCH) / 2) < 1e-9, `1.5 s: blended, no step to chatter on (${mid})`);
  assert.ok(SC_CATCH > SC_PACE);
  // Retired, finished and skipped (pit lane) cars are not the car you queue behind.
  const gone = { prog: p3.prog + 0.5 * q, retired: true };
  assert.equal(RC.scQueueFrac(p3, [...cars, gone], 5000, leader, vTop), SC_CATCH);
  const lane = { prog: p3.prog + 0.5 * q };
  assert.equal(RC.scQueueFrac(p3, [...cars, lane], 5000, leader, vTop, (o) => o === lane), SC_CATCH);
  assert.equal(RC.scQueueFrac(p3, [...cars, lane], 5000, leader, vTop), SC_PACE, "unskipped, it is the car ahead");
  // Pace-free: the same field at half the OVERALL SPEED gives the same fractions.
  const half = cars.map((c) => ({ prog: leader.prog - (leader.prog - c.prog) / 2 }));
  assert.equal(RC.scQueueFrac(half[2], half, 5000, half[0], vTop / 2), SC_CATCH);
  const bumper = { prog: p3.prog + 0.4 };
  const far = { prog: p3.prog + 3 * q };
  assert.equal(RC.scQueueFrac(p3, [p3, bumper, far], 5000, leader, vTop), SC_PACE, "0.4 m ahead: already queued");
  // The LEADER pits: the first car on track is the front of the queue, not a
  // car chasing the tail of the field a lap away.
  const inLane = (o) => o === leader;
  assert.equal(RC.scQueueFrac(p2, cars, 5000, leader, vTop, inLane), SC_PACE, "P2 leads the queue while P1 pits");
  assert.equal(RC.scQueueFrac(p3, cars, 5000, leader, vTop, inLane), SC_CATCH, "the rest still close up");
});

test("two-phase OT charges this tick's actual thrust and pauses coast/brake immediately", () => {
  const { OM } = load();
  const c = car({ human: true, otE: OM.energy(), otArmed: true, brakeDemand: 1 });
  assert.equal(OM.prepare(c, true, true, true, 4), true);
  const before = c.otE;
  assert.equal(OM.consume(c, 1 / 60, true, 4), 1, "previous brake flag cannot suppress current thrust");
  assert.ok(c.otE < before);
  for (const thrust of [false, false]) {
    OM.prepare(c, false, true, true, 4); const held = c.otE;
    assert.equal(OM.consume(c, 1 / 60, thrust, 4), 0); assert.equal(c.otE, held); assert.equal(c.otT, 0);
  }
  OM.prepare(c, true, true, true, 4);
  assert.equal(c.otOn, false, "second press toggles off on this tick");
  assert.equal(OM.consume(c, 1 / 60, true, 4), 0);
  c.otE = OM.energy() / 1000; c.otArmed = true;
  OM.prepare(c, true, true, true, 4);
  const fraction = OM.consume(c, 1 / 60, true, 4);
  assert.ok(fraction > 0 && fraction < 1); assert.equal(c.otE, 0);
});

// #11033 G472 (orchestrator decision B): the gate reopens on the LEADER's crossing, so for
// every other car it reopens mid-lap. The held allowance is not deployable before that car's
// own first Activation with the gate open, gets exactly one lap from there, then lapses.
test("G472: a mid-lap gate reopen keeps the hold until the next Activation, then exactly one lap", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 4 });
  OM.reset(c);
  OM.lines(c, t, 0.5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 0.5, true); OM.arm(c, false, true);      // earned, then the SC
  c.s = 10; c.lap = 5; OM.lines(c, t, 0.5, false); OM.arm(c, false, true);
  assert.equal(c.otE, 0.125, "granted under the SC");
  assert.equal(c._otHold, true);
  c.s = 2500; OM.lines(c, t, 5, false);
  assert.equal(OM.arm(c, true, true), false, "mid-lap reopen: the held allowance is not deployable yet");
  assert.equal(c._otHold, true, "and the hold survives the reopen");
  assert.equal(OM.prepare(c, true, true, true, 4), false, "a fire press cannot start it");
  assert.equal(c.otE, 0.125, "nothing spent");
  c.s = 4400; OM.lines(c, t, 5, true); assert.equal(OM.arm(c, true, true), false);
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 6; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0.125, "kept through the first open Activation");
  assert.equal(OM.arm(c, true, true), true, "its one lap starts here");
  assert.equal(c._otHold, false);
  c.s = 4400; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 4520; OM.lines(c, t, 5, true); OM.arm(c, true, true);
  c.s = 10; c.lap = 7; OM.lines(c, t, 5, true);
  assert.equal(c.otE, 0, "lapses after that one lap");
});

// #14970 R11: arm() records the race-wide gate separately from the car gate
// (pit limiter), so a grant at the timing line in the lane is not held until
// a later lap.
test("R11: a pit-lane timing grant arms on the out-lap when the race gate stayed open", () => {
  const { OM } = load();
  const t = track(), c = car({ s: 4400, lap: 4 });
  OM.reset(c);
  c.s = 4450;
  OM.lines(c, t, 0.5, true, true);
  assert.equal(c.otEarned, true);
  c.s = 4480;
  OM.lines(c, t, 0.5, false, false, false, true);
  OM.arm(c, false, true);
  c.s = 10;
  c.lap = 5;
  OM.lines(c, t, 0.5, true, false, false, true);
  OM.arm(c, false, true);
  assert.equal(c.otE, 0.125, "granted at the timing line");
  assert.equal(c._otHold, false, "not held like an SC grant");
  c.s = 2600;
  assert.equal(OM.arm(c, true, true), true, "armed after pit exit");
});
