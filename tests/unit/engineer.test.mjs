/* engineer.test.mjs — the race engineer's ladder, in a VM.
 *
 * The module exists so the tyre model is LEGIBLE: a player who feels the car go
 * away needs to know which of five different things happened, because the
 * answer changes what they do next. So what this file pins is not "a message
 * appeared" but the ORDER and the WORDS — specifically:
 *
 *  1. ADVICE, NEVER A DECISION. Nothing here arms a stop. The AI has a plan and
 *     PitLane.think executes it; the player has an engineer and decides for
 *     themselves, which is §11 decision 1 ("live, not pre-planned") made good.
 *  2. GRAINING AND BLISTERING SAY DIFFERENT THINGS, because one of them heals
 *     if you ease off and the other does not. That distinction is the entire
 *     reason the thermal layer has two states, and this is where a driver
 *     finally sees it.
 *  3. EVERY LINE NAMES SOMETHING TO DO. "Tyres at 40%" is a status bar read
 *     aloud; "fronts going — brake earlier" is a lap you can drive differently.
 *
 * Run: node --test tests/unit/engineer.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";


function load({ appearance = false, extra = [] } = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx);
  ctx.window = ctx;
  if (appearance) {
    const preferences = new Map();
    ctx.GameStore = { store: { get: (key, fallback) => preferences.has(key) ? preferences.get(key) : fallback,
      set: (key, value) => preferences.set(key, value) } };
    seedDom(ctx);   // appearance-opts reads speed units through Dom.oneOf at eval
  }
  for (const f of ["js/core/mat4.js", ...(appearance ? ["js/ui/appearance-opts.js"] : []), "js/physics/consts.js", "js/data/teams.js",
                   "js/car/parts.js", "js/physics/tyre-model.js", "js/physics/ai-pitwall.js", "js/race/race-control.js",
                   "js/ui/hud-strategy.js", "js/race/engineer.js", ...extra]) {   // HudStrategy: the shared threat predicate (#14135 P6)
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { E: vm.runInContext("RaceEngineer", ctx), T: vm.runInContext("TyreModel", ctx), HS: vm.runInContext("HudStrategy", ctx), ctx };
}
const { E, T, HS } = load();

// A G stand-in with the tyre model armed. The engineer reads it and nothing else.
// `heard` is the banner's verdict: real announce() returns false when the line
// never reaches the screen (a cinematic camera drops "info", or the single
// queue slot is already held by something higher — js/game.js announce()).
function sessionFor({ weather = "dry", cautionLevel = 0, arc = null, laps = 25, heard = true } = {}) {
  const said = [], kinds = [];
  let hear = heard;
  const setHeard = (v) => { hear = v; };
  const tyres = T.create({
    lapsTarget: laps, track: { total: 5386, def: {} }, LAT_REF: 22,
    aTop: () => 7, vTop: () => 60, raceWeather: weather,
  });
  tyres.setLevel("real");
  const G = {
    tyres, raceWeather: weather, weatherArc: arc, lapsTarget: laps,
    cautionInfo: () => ({ level: cautionLevel }),
    cautionLevel: () => cautionLevel,
    announce: (msg, dur, kind) => { said.push(msg); kinds.push(kind); return hear; },
  };
  return { eng: E.create(G), tyres, said, kinds, G, setHeard };
}
// A car three laps INTO its stint, and up to temperature. Both matter: a car
// still on its out-lap is legitimately told its tyres are cold, and that call
// outranks the wear ladder — so a fixture that never left the pit exit would
// test the cold line over and over while claiming to test everything else.
function carOn(tyres, { life = 0.88, wear = 0, ...rest } = {}) {
  const c = Object.assign({ human: true, local: true, speed: 60, lap: 5, consistency: 0.75,
                            accSm: 0, lastLap: 90 }, rest);
  tyres.fit(c, { id: "t", code: "M", life, off: 0, tread: 0, colour: [1, 1, 1] });
  c.lap = (c.lap || 0) + 3;
  c.tyreTs = T.optTemp(life); c.tyreTb = T.optTemp(life);
  c.tyreWear = wear; c.tyreWearF = wear; c.tyreWearR = wear;
  return c;
}
// Drive the engineer past its own quiet timers so the NEXT call can land.
function quiet(eng, c) { eng.update(c, E.QUIET_S + 1); }

// ── 1. It advises; it never decides ─────────────────────────────────────────

test("nothing the engineer says arms a stop or touches the car's pit state", () => {
  const { eng, tyres, said } = sessionFor({ cautionLevel: 3 });
  const c = carOn(tyres, { wear: 0.9 });
  for (let i = 0; i < 40; i++) eng.update(c, 1);
  assert.ok(said.length > 0, "the engineer said nothing at all on a worn set under a caution");
  assert.equal(c.pitArmed, undefined, "the engineer armed a stop — that is the player's call");
  assert.equal(c.pitState, undefined);
  assert.equal(c.pitNext, undefined);
});

test("it speaks to the LOCAL player and to nobody else", () => {
  const { eng, tyres, said } = sessionFor();
  const ai = carOn(tyres, { wear: 0.95, human: false, local: false });
  for (let i = 0; i < 40; i++) eng.update(ai, 1);
  assert.equal(said.length, 0, "an AI car got a radio message");
});

test("one voice: while the pit cue gives a DIRECTION the engineer waits, and the line it owes is not spent", () => {
  // Both write to the same driver; an engineer that talks over KEEP LEFT at
  // the pit limit is worse than one that says nothing.
  const { eng, tyres, said, G } = sessionFor();
  const c = carOn(tyres, { wear: 0.8 });     // past the 0.75 step: a line is owed
  let phase = "keep";
  G.pits = { lastCue: () => ({ phase }), estimate: () => null };
  for (let i = 0; i < 20; i++) eng.update(c, 1);
  assert.equal(said.length, 0, "the engineer talked over the cue");
  phase = "near";                             // a countdown is information, not a direction
  eng.update(c, 1);
  assert.equal(said.length, 1, "the owed line was not said once the cue let go");
  assert.match(said[0], /TYRES AT/);
  // SQUARE IT UP is a direction too — it is the cue telling a driver stopped on
  // the right arc that the car is not in its bay, and the one moment a stop
  // still depends on what they do next.
  for (const p of E.DIRECTIONAL) assert.ok(["enter", "keep", "square", "stop", "merge"].includes(p), p);
  assert.ok(E.DIRECTIONAL.includes("square"), "the engineer must not talk over SQUARE IT UP");
});

test("OFF: the engineer is silent, because there is nothing to be legible about", () => {
  const { eng, tyres, said } = sessionFor();
  tyres.setLevel("off");
  const c = carOn(tyres, { wear: 1.5 });
  for (let i = 0; i < 60; i++) eng.update(c, 1);
  assert.equal(said.length, 0);
});

// ── 2. The ladder is ordered by what a driver needs first ───────────────────

const sense = (over) => Object.assign({
  wear: 0, step: -1, axle: 0, front: true, graining: 0, blistering: 0,
  belowWindow: 0, outLap: false, wrongTread: false, cheapStop: false,
  wet: false, rainInLaps: null,
  lap: 5, lapsToStop: null, nextCode: null, rivalBoxed: null, marginS: null,
}, over);
const line = (over) => (E.create({}).callFor(sense(over)) || ["", ""])[0];

test("the wrong tread outranks everything — it is the one that costs whole seconds", () => {
  assert.match(line({ wrongTread: true, wet: true, blistering: 1, wear: 1.5, graining: 1 }), /BOX FOR WETS/);
  assert.match(line({ wrongTread: true, wet: false }), /BOX FOR SLICKS/);
});

test("a LOCAL SHOWER names its sector, and says whether the lap as a whole wants rubber for it (js/race/rain-cells.js)", () => {
  assert.equal(line({ rainWhere: "2", wantTread: 0 }), "RAIN IN SECTOR 2 — STAY OUT");
  assert.equal(line({ rainWhere: "2", noStop: true, wantTread: 0 }), "RAIN IN SECTOR 2");
  assert.match(line({ rainWhere: "2", lapsToStop: 0, nextCode: "M" }), /^BOX BOX BOX/);
  assert.equal(line({ rainWhere: "2 & 3", wantTread: 1 }), "RAIN IN SECTOR 2 & 3 — INTERS FOR THE LAP");
  assert.equal(E.create({}).callFor(sense({ rainWhere: "1", rainInLaps: 2 }))[1], "where", "before the lap-count forecast");
  assert.match(line({ rainWhere: "1", wrongTread: true, wet: true, wantTread: 1 }), /BOX FOR INTERS/, "the box call still comes first");
});

test("a strong GUST is a word below every pit line, said once per gusty spell", () => {
  assert.equal(line({ gust: 7, gustKmh: 46 }), "GUSTY OUT THERE — 46 KM/H, MAY PUSH YOU WIDE");
  assert.equal(E.create({}).callFor(sense({ gust: 7, gustKmh: 46 }))[1], "gust");
  assert.equal(line({ gust: 7, gustKmh: 46, wrongTread: true, wet: true }), "RAIN — BOX FOR WETS", "the tread still comes first");
  assert.equal(line({ gust: null }), "", "no gust, no line");
});

test("gust advice follows real speed preferences while retaining canonical wind and once-per-gust ownership", () => {
  const { E: Engineer, ctx } = load({ appearance: true });
  const preferences = vm.runInContext("AppearanceOpts", ctx);
  const rawSpeed = 160.9344;
  const advice = Engineer.create({});
  for (const [units, value, label] of [["kmh", 161, "KM/H"], ["mph", 100, "MPH"], ["kmh", 161, "KM/H"]]) {
    preferences.setUnits(units);
    const snapshot = sense({ gust: 7, gustKmh: rawSpeed });
    const [message, key] = advice.callFor(snapshot);
    assert.equal(message, `GUSTY OUT THERE — ${value} ${label}, MAY PUSH YOU WIDE`);
    assert.equal(key, "gust"); assert.equal(snapshot.gustKmh, rawSpeed);
    assert.equal(advice.callFor(sense({ gust: 7, gustKmh: rawSpeed, wrongTread: true, wet: true }))[0], "RAIN — BOX FOR WETS");
  }
  const session = sessionFor(), car = carOn(session.tyres), eng = Engineer.create(session.G);
  let bucket = 7;
  ctx.Wind = { gustCall: () => bucket, state: () => ({ kmh: rawSpeed }) };
  preferences.setUnits("kmh");
  eng.update(car, Engineer.QUIET_S + 1);
  assert.equal(session.said.at(-1), "GUSTY OUT THERE — 161 KM/H, MAY PUSH YOU WIDE");
  const initialCalls = session.said.length;
  preferences.setUnits("mph");
  eng.update(car, Engineer.QUIET_S + 1);
  assert.equal(session.said.length, initialCalls, "changing units never repeats the same gust bucket");
  bucket++;
  eng.update(car, Engineer.QUIET_S + 1);
  assert.equal(session.said.at(-1), "GUSTY OUT THERE — 100 MPH, MAY PUSH YOU WIDE");
  preferences.setUnits("kmh"); bucket++;
  eng.update(car, Engineer.QUIET_S + 1);
  assert.equal(session.said.at(-1), "GUSTY OUT THERE — 161 KM/H, MAY PUSH YOU WIDE");
  assert.equal(eng.senseOf(car).gustKmh, rawSpeed, "only the announcement converts wind units");
});

test("ONE COMPOUND with five laps left is called after the tread and before everything else (FIA 2026 SR B6.3.6)", () => {
  assert.match(line({ oneCompound: true, cheapStop: true, wear: 1.5, lapsToStop: 0 }), /ONE COMPOUND ONLY .* DISQUALIFIED/);
  assert.match(line({ oneCompound: true, wrongTread: true, wet: true }), /BOX FOR WETS/, "the weather still comes first");
  assert.equal(E.create({}).callFor(sense({ oneCompound: true }))[1], "compound");
});

test("a reduced-cost stop under caution outranks tyre complaints without promising a free stop", () => {
  assert.match(line({ cheapStop: true, wear: 0.9, graining: 1, axle: 1 }), /CHEAPER STOP/);
});

test("graining and blistering say DIFFERENT things, and that is the point", () => {
  // The whole justification for two temperature states, finally visible.
  const grain = line({ graining: 1 });
  const blister = line({ blistering: 1 });
  assert.match(grain, /EASE OFF/, "graining must tell the driver it is recoverable");
  assert.match(blister, /DONE/, "blistering must tell the driver it is not");
  assert.notEqual(grain, blister);
  // …and blistering outranks graining, because a set that is finished is more
  // urgent news than one that can be cleaned up.
  assert.match(line({ graining: 1, blistering: 1 }), /DONE/);
});

test("the axle call names an END of the car and what to do about it", () => {
  assert.match(line({ axle: 0.5, front: true }), /FRONTS.*BRAKE EARLIER/);
  assert.match(line({ axle: 0.5, front: false }), /REARS.*THROTTLE/);
  // Below the threshold the split is noise, and naming an end would be a lie.
  assert.equal(line({ axle: E.AXLE_SPLIT - 0.01, step: -1 }), "");
});

test("the axle call is reachable on a real stint: it reads the WEAR split, not the grip ratio", () => {
  // It measured |gripF/grip - gripR/grip|, and grip falls only 5 % across a
  // whole stint before the cliff: the gap peaked near 0.016 against a 0.18
  // threshold, and past the cliff "GONE" outranks it. It never fired.
  const { eng, tyres } = sessionFor();
  const c = carOn(tyres, { wear: 0.7 });
  c.tyreWearF = 0.84; c.tyreWearR = 0.56;             // a stint that leaned on the fronts
  let s = eng.senseOf(c);
  assert.ok(s.axle >= E.AXLE_SPLIT, `a 0.4 wear split must reach the call: ${s.axle}`);
  assert.equal(s.front, true);
  c.tyreWearF = 0.742; c.tyreWearR = 0.658;           // the neutral tilt (AXLE_REST 0.06): nothing to say
  s = eng.senseOf(c);
  assert.ok(s.axle < E.AXLE_SPLIT, `a neutral lap's split is not a call: ${s.axle}`);
  const early = carOn(tyres, { wear: 0.3 });
  early.tyreWearF = 0.4; early.tyreWearR = 0.2;
  assert.equal(eng.senseOf(early).axle, 0, "too early in the stint to name an end");
});

test("a defect outranks the axle call — 'brake earlier' is the wrong answer to graining", () => {
  assert.match(line({ graining: 1, axle: 1, front: true }), /GRAINING/);
});

test("cold tyres are called on the out-lap and never after it", () => {
  assert.match(line({ outLap: true, belowWindow: E.COLD_CALL + 5 }), /COLD/);
  assert.equal(line({ outLap: false, belowWindow: 40 }), "", "the driver knows by lap three");
});

test("cold advice keeps rounded thresholds without constructing tyre telemetry", () => {
  const { eng, tyres } = sessionFor();
  const c = carOn(tyres);
  c.tyreLap0 = c.lap;
  Object.defineProperty(tyres, "info", { get() { throw new Error("engineer requested full tyre telemetry"); } });
  const edge = T.optTemp(c.tyre.life) - T.T_WINDOW - E.COLD_CALL;
  for (const [delta, cold] of [[-0.051, true], [-0.049, true], [0.049, true], [0.051, false]]) {
    c.tyreTs = edge + delta;
    const state = eng.senseOf(c);
    assert.equal(state.belowWindow >= E.COLD_CALL, cold, `temperature offset ${delta}`);
    const call = eng.callFor(state);
    assert.equal(call ? call[1] : "", cold ? "cold" : "");
  }
  c.tyreTs = null;
  assert.equal(eng.senseOf(c).belowWindow, 0, "missing temperature must not trigger cold advice");
});

test("rain is called in LAPS, singular and plural, because a driver counts laps", () => {
  assert.match(line({ rainInLaps: 1 }), /RAIN IN 1 LAP —/);
  assert.match(line({ rainInLaps: 4 }), /RAIN IN 4 LAPS/);
});

test("the wear ladder counts DOWN — a driver wants life left, not life spent", () => {
  assert.match(line({ step: 0 }), /TYRES AT 50%/);
  assert.match(line({ step: 1 }), /TYRES AT 25%/);
  assert.match(line({ step: 2 }), /TYRES AT 10%/);
  assert.match(line({ wear: 1 }), /GONE/);
});

test("a clean, fresh set gets no radio at all", () => {
  assert.equal(line({}), "");
});

// ── 3. It does not nag ──────────────────────────────────────────────────────

test("one line at a time: a second call inside the quiet window is swallowed", () => {
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0.95 });
  eng.update(c, 1);
  assert.equal(said.length, 1);
  for (let i = 0; i < 5; i++) eng.update(c, 1);
  assert.equal(said.length, 1, "the engineer talked over itself");
});

test("the same line does not repeat, even long after the quiet window", () => {
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0.95 });
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  const gone = said.filter((m) => /GONE|TYRES AT/.test(m));
  assert.equal(new Set(gone).size, gone.length, `a line repeated: ${said.join(" | ")}`);
});

test("a wear step is only SPENT when it is actually said", () => {
  // A threshold crossed while the banner was busy must still be waiting, not
  // silently consumed — otherwise the one warning that mattered is the one lost.
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0 });
  c.tyreWear = 0.55;
  eng.update(c, 1);                       // says "TYRES AT 50%"
  c.tyreWear = 0.95;                      // two steps crossed while quiet
  for (let i = 0; i < 3; i++) eng.update(c, 1);   // still inside QUIET_S
  assert.equal(said.length, 1);
  quiet(eng, c);
  eng.update(c, 1);
  assert.ok(said.length >= 2, "the step crossed during the quiet window was lost");
});

test("a practice REWIND to before a wear step makes it news again (#11572 H1)", () => {
  // SimState.restore puts G.raceT back; the engineer's memory lives on the car, outside the snapshot.
  const { eng, tyres, said, G } = sessionFor();
  G.raceT = 100;
  const c = carOn(tyres, { wear: 0 });
  c.tyreWear = 0.55;
  eng.update(c, 1);
  assert.equal(said.length, 1, "TYRES AT 50% said once");
  G.raceT = 120; quiet(eng, c); eng.update(c, 1);
  assert.equal(said.length, 1, "and not again while the clock runs forward");
  G.raceT = 90; c.tyreWear = 0.2;               // the rewind: back before the step
  eng.update(c, 1);
  G.raceT = 95; c.tyreWear = 0.55;              // the step is crossed again in this world
  quiet(eng, c); eng.update(c, 1);
  assert.equal(said.length, 2, `the rewound step was not said again: ${said.join(" | ")}`);
  assert.equal(said[1], said[0]);
});

test("a line the BANNER drops is not spent either — a cinematic camera must not end the radio", () => {
  // The camera modes silence "info" and "coach" so a film shot is not captioned
  // (js/game.js announce()). Every engineer line is "info", so if the engineer
  // spent its state on the call anyway, one press of the camera button ended
  // the radio for the session: the wear step advanced unseen and a step, once
  // advanced, never re-crosses. announce() returns the verdict; the engineer
  // only pays on true.
  const { eng, tyres, said, setHeard } = sessionFor({ heard: false });
  const c = carOn(tyres, { wear: 0 });
  c.tyreWear = 0.55;
  for (let i = 0; i < 20; i++) eng.update(c, 1);
  assert.ok(said.length > 1, "the engineer stopped OFFERING the line, not just saying it");
  setHeard(true);                                  // camera back to a driving view
  const before = said.length;
  eng.update(c, 1);
  assert.equal(said.length, before + 1, "the line did not come back once the banner was free");
  const after = said.length;
  for (let i = 0; i < 5; i++) eng.update(c, 1);
  assert.equal(said.length, after, "…and now that it WAS heard, it is spent and quiet");
});

test("a wear card the banner accepts and later prunes as stale is offered again on the next tick (#11846 R1)", () => {
  // announce() said true (queued), then the drain dropped the card unread after its 8 s: the banner hands
  // the slot back through still.onDrop, and the same wear step must come up again rather than be spent.
  const { eng, tyres, said, G } = sessionFor();
  const stills = [];
  G.announce = (msg, dur, kind, still) => { said.push(msg); stills.push(still); return true; };
  const c = carOn(tyres, { wear: 0 });
  c.tyreWear = 0.55;
  eng.update(c, 1);
  assert.equal(said.length, 1, "the wear step was not offered");
  assert.match(said[0], /TYRES AT/);
  assert.equal(typeof stills[0]?.onDrop, "function", "the queued report carries no onDrop");
  eng.update(c, 1);
  assert.equal(said.length, 1, "accepted: spent while it waits in the queue");
  stills[0].onDrop("stale");                       // the banner prunes it unread
  eng.update(c, 1);
  assert.equal(said.length, 2, "the dropped wear step was not offered again on the next tick");
  assert.equal(said[1], said[0], "the same wear step");
  for (let i = 0; i < 5; i++) eng.update(c, 1);
  assert.equal(said.length, 2, "…and once heard, spent and quiet");
});

test("a stale-dropped undercut call is re-offered: the latch comes back with it (#11846 R1)", () => {
  const { eng, tyres, said, G } = sessionFor();
  const stills = [];
  G.announce = (msg, dur, kind, still) => { said.push(msg); stills.push(still); return true; };
  const c = carOn(tyres, { wear: 0.2, lap: 6, prog: 5000 });
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] };
  c.pitStops = 0;
  const rival = { code: "VER", prog: 4900, speed: 50, pitStops: 0, human: false };
  G.cars = [c, rival];
  G.pits = { estimate: () => ({ lossS: 22, gapS: 2, marginS: -20, caution: false }), lastCue: () => null };
  eng.senseOf(c);
  rival.pitStops = 1;
  eng.update(c, 0.05);
  const n = said.length;
  assert.match(said[n - 1], /^VER HAS BOXED/);
  stills[n - 1].onDrop("stale");
  eng.update(c, 0.05);
  assert.equal(said.length, n + 1, "the dropped undercut call was lost");
  assert.match(said[n], /^VER HAS BOXED/);
});

test("a NEW SET restarts the ladder, worked out from the stint counter alone", () => {
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0.95 });
  for (let i = 0; i < 40; i++) eng.update(c, 1);
  const before = said.length;
  assert.ok(before > 0);
  // A stop. The engineer is never told; it reads c.tyreStints.
  tyres.fit(c, { id: "t", code: "S", life: 0.5, off: 0, tread: 0, colour: [1, 1, 1] });
  c.lap += 3; c.tyreTs = T.optTemp(0.5); c.tyreTb = T.optTemp(0.5);
  c.tyreWear = 0.95; c.tyreWearF = 0.95; c.tyreWearR = 0.95;
  for (let i = 0; i < 40; i++) eng.update(c, 1);
  assert.ok(said.length > before, "the new set inherited the old set's spent ladder");
});

// ── 5. The plan-aware lines (the player's reference plan) ────────────────────

test("the plan lines sit between the tread and the tyre complaints, and each names a lap or a compound", () => {
  // A tread call still beats BOX NEXT LAP; BOX BOX BOX beats the wear ladder.
  assert.match(line({ wrongTread: true, wet: true, lapsToStop: 1, nextCode: "H" }), /BOX FOR WETS/);
  assert.match(line({ lapsToStop: 0, nextCode: "H", step: 1, wear: 0.8 }), /^BOX BOX BOX — H$/);
  assert.match(line({ lapsToStop: 1, nextCode: "S", step: 1, wear: 0.8 }), /^BOX NEXT LAP — S$/);
  assert.match(line({ lapsToStop: 2, step: 1, wear: 0.8 }), /TYRES AT/, "two laps out the wear ladder speaks");
  // The undercut: a rival behind, inside the pit loss, has boxed.
  assert.match(line({ rivalBoxed: "VER", lapsToStop: 3 }), /^VER HAS BOXED — UNDERCUT ON, BOX NOW OR PUSH 2 LAPS$/);
  // Rain before the planned stop names the lap; rain after it is the old line.
  assert.match(line({ rainInLaps: 2, lapsToStop: 4, lap: 10 }), /^RAIN BEFORE THE STOP — BOX LAP 12 FOR WETS$/);
  assert.match(line({ rainInLaps: 5, lapsToStop: 4, lap: 10 }), /^RAIN IN 5 LAPS — BE READY$/);
  // A caution that fits the plan with margin says so; without margin, the cost.
  assert.match(line({ cheapStop: true, marginS: 3, pitLoss: 20 }), /CHEAPER STOP, ABOUT 20s LOST/);
  assert.match(line({ cheapStop: true, marginS: -3, pitLoss: 20 }), /CHEAPER STOP, ABOUT 20s LOST/);
  assert.match(line({ cheapStop: true }), /CHEAPER STOP — CONSIDER BOXING/);
  assert.equal(/FREE STOP|LOSES NOTHING/.test(line({ cheapStop: true, marginS: 3, pitLoss: 20 })), false);
  // …and a stop already called silences all of it (senseOf nulls lapsToStop).
  assert.equal(line({ lapsToStop: null, rivalBoxed: null }), "");
});

test("senseOf reads the plan and the field: the next stop lap, its compound, and a rival's undercut", () => {
  const { eng, tyres, said, G } = sessionFor();
  const c = carOn(tyres, { wear: 0.2, lap: 6, prog: 5000 });   // carOn adds the three laps of the stint: lap 9
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] };
  c.pitStops = 0;
  const rival = { code: "VER", prog: 4900, speed: 50, pitStops: 0, human: false };
  G.cars = [c, rival];
  G.pits = { estimate: () => ({ lossS: 22, gapS: 2, marginS: -20, caution: false }), lastCue: () => null };
  let s = eng.senseOf(c);
  assert.equal(s.lapsToStop, 3, "12 - 9");
  assert.equal(s.nextCode, null, "three laps out, no call names a set: it is resolved only for one");
  c.pitPlan.lapsAt = [10];
  assert.equal(eng.senseOf(c).nextCode, "H", "the lap before the stop, the call names it");
  c.pitPlan.lapsAt = [12];
  assert.equal(s.rivalBoxed, null, "nobody has boxed yet");
  rival.pitStops = 1;                          // VER boxed this tick, 2 s behind: the undercut is on
  s = eng.senseOf(c);
  assert.equal(s.rivalBoxed, "VER");
  s = eng.senseOf(c);
  assert.equal(s.rivalBoxed, "VER", "the rise is one tick; the call is LATCHED until it is said");
  eng.update(c, 0.05);
  assert.ok(said.some((m) => /^VER HAS BOXED/.test(m)), `the undercut is called: ${said.join(" | ")}`);
  assert.equal(eng.senseOf(c).rivalBoxed, null, "…said once: the latch is consumed");
  quiet(eng, c);
  c.lap = 12;
  assert.equal(eng.senseOf(c).lapsToStop, 0);
  eng.update(c, 1);
  assert.ok(said.some((m) => /^BOX BOX BOX — H$/.test(m)), `the stop lap is called: ${said.join(" | ")}`);
  c.pitArmed = true;
  assert.equal(eng.senseOf(c).lapsToStop, null, "a called stop needs no calling");
});

test("rival stop tracking records arrivals and counter changes without rewriting a steady field", (t) => {
  const { eng, tyres, G } = sessionFor();
  const player = carOn(tyres, { prog: 5000 });
  G.cars = [player];
  G.pits = { estimate: () => ({ lossS: 22 }) };
  eng.senseOf(player);
  const writes = t.mock.method(player._eng.stops, "set");
  const rival = { code: "VER", prog: 4900, pitStops: 3 };
  G.cars.push(rival);
  assert.equal(eng.senseOf(player).rivalBoxed, null, "an arriving rival establishes a baseline");
  assert.equal(writes.mock.callCount(), 1);
  for (let i = 0; i < 60; i++) eng.update(player, 1 / 60);
  assert.equal(writes.mock.callCount(), 1, "an unchanged stop count needs no writes");
  rival.pitStops = 0;
  assert.equal(eng.senseOf(player).rivalBoxed, null, "a counter reset is quiet");
  rival.pitStops = 1;
  assert.equal(eng.senseOf(player).rivalBoxed, "VER", "the first stop after the reset counts");
  assert.equal(writes.mock.callCount(), 3);
});

test("the PIT CALL rides its own priority; every other line still yields", () => {
  // Every engineer line was "info" (js/game.js ANN_PRI rank 2), which put the
  // instruction to pit BELOW the pit lane's own "PIT ENTRY — LIMITER ON"
  // (rank 4): the confirmation that you had pitted outranked the call telling
  // you to. The three lines that name THIS lap or the next — box now, box next
  // lap, and the wrong tyre for the weather — ride "box" (rank 4) instead.
  // Rank is all that changes: the words, the ladder and the quiet timers are
  // untouched, and a report is still a report.
  // join, not deepEqual: the array is built in the module's VM realm, so its
  // prototype is not the host's and strict deepEqual refuses it.
  assert.equal(Array.prototype.join.call(E.BOX_CALLS, ","), "plan0,plan1,tread,compound");
  const kindOf = (car, over = {}) => {
    const { eng, tyres, kinds } = sessionFor(over.session || {});
    const c = carOn(tyres, car);
    Object.assign(c, over.car || {});
    if (over.plan) { c.pitPlan = over.plan; c.pitStops = 0; }
    eng.update(c, 1);
    return kinds[0];
  };
  // BOX BOX BOX: the plan's stop lap is this lap.
  assert.equal(kindOf({ wear: 0.8, lap: 9 }, { plan: { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] } }), "box");
  // The wrong tread — slicks in the rain — is the same answer, box now.
  assert.equal(kindOf({ wear: 0.2 }, { session: { weather: "rain" } }), "box");
  // The wear ladder is a REPORT and keeps yielding to flags and penalties.
  assert.equal(kindOf({ wear: 0.55 }), "info");
});

test("the last lap (and a one-lap qualifying run) gets no call to stop: the flag is closer than the box", () => {
  const { eng, tyres, said, G } = sessionFor({ weather: "rain", cautionLevel: 3, laps: 10 });
  const c = carOn(tyres, { wear: 1.2, lap: 7 });   // carOn adds the stint's three laps: lap 10 of 10
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [5, 5], lapsAt: [10] };
  c.pitStops = 0;
  G.cars = [c];
  G.pits = { estimate: () => ({ lossS: 22, gapS: 2, marginS: 5, caution: true }), cheapStop: () => true, lastCue: () => null };
  const s = eng.senseOf(c);
  assert.equal(s.wrongTread, false, "BOX FOR WETS on the last lap");
  assert.equal(s.cheapStop, false, "a cheaper stop on the last lap");
  assert.equal(s.lapsToStop, null, "BOX BOX BOX on the last lap");
  eng.update(c, 1);
  assert.ok(!said.some((m) => /BOX|STOP|GONE/.test(m)), said.join(" | "));
  c.lap = 9;                                       // a lap earlier every one of them is live again
  assert.equal(eng.senseOf(c).wrongTread, true);
});

test("paused (a VS FRIEND race keeps running under the menu), the engineer holds its lines", () => {
  const { eng, tyres, said, G } = sessionFor();
  const c = carOn(tyres, { wear: 1.2 });
  G.paused = true;
  eng.update(c, 1);
  assert.deepEqual(said, [], "spoke over the pause menu");
  G.paused = false;
  eng.update(c, 1);
  assert.ok(said.some((m) => /GONE/.test(m)), "the line it owed is still owed: " + said.join(" | "));
});

test("a lapped car's last lap starts when the leader takes the flag: no stop calls from then on", () => {
  const { eng, tyres, G } = sessionFor({ laps: 10 });
  const c = carOn(tyres, { wear: 1.2, lap: 5 });   // lap 8 of 10: a lap down
  G.cars = [c, { code: "LDR", finished: false, retired: false }];
  assert.equal(eng.callFor(eng.senseOf(c))[1], "gone");
  G.cars[1].finished = true;
  const s = eng.senseOf(c);
  assert.equal(s.finalLap, true);
  assert.equal(eng.callFor(s)[1] === "gone", false, "TYRES ARE GONE — BOX with the flag already out");
});

test("no 'take a lap' for cold tyres on the only lap there is (qualifying, a one-lap race)", () => {
  const { eng, tyres } = sessionFor({ laps: 1 });
  const c = carOn(tyres, { lap: -2 });            // carOn adds three: lap 1 of 1, fresh set
  c.tyreLap0 = 1; c.tyreTs = 70; c.tyreTb = 70;
  const s = eng.senseOf(c);
  assert.equal(s.outLap, true, "precondition: an out-lap by the stint count");
  assert.notEqual((eng.callFor(s) || [])[1], "cold", eng.callFor(s));
});

test("our own stop answers a rival's latched undercut: no BOX NOW on the out-lap", () => {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(ctx); ctx.window = ctx;
  for (const f of ["js/core/mat4.js","js/physics/consts.js","js/data/teams.js","js/car/parts.js","js/physics/tyre-model.js","js/physics/ai-pitwall.js","js/race/race-control.js","js/ui/hud-strategy.js","js/race/engineer.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const E = vm.runInContext("RaceEngineer", ctx), T = vm.runInContext("TyreModel", ctx);
  const said = [];
  const tyres = T.create({ lapsTarget: 25, track: { total: 5386, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather: "dry" });
  tyres.setLevel("real");
  let hear = false; // the card queue is full / quiet gap on the tick VER boxes
  const G = { tyres, raceWeather: "dry", lapsTarget: 25, cautionLevel: () => 0,
    announce: (m) => { if (hear) said.push(m); return hear; } };
  const eng = E.create(G);
  const c = Object.assign({ human: true, local: true, speed: 60, lap: 8, consistency: 0.75, accSm: 0, lastLap: 90, prog: 5000 });
  tyres.fit(c, { id: "t", code: "M", life: 0.88, off: 0, tread: 0, colour: [1,1,1] });
  c.tyreTs = T.optTemp(0.88); c.tyreTb = T.optTemp(0.88); c.tyreWear = c.tyreWearF = c.tyreWearR = 0.2;
  c.pitStops = 0;
  const rival = { code: "VER", prog: 4900, speed: 50, pitStops: 0 };
  G.cars = [c, rival];
  G.pits = { estimate: () => ({ lossS: 22, gapS: 2, marginS: -20 }), lastCue: () => null };
  eng.update(c, 0.05);
  rival.pitStops = 1; eng.update(c, 0.05);   // VER boxes, call refused
  c.pitArmed = true; eng.update(c, 1);        // player presses BOX
  c.pitState = "entry"; for (let i = 0; i < 25; i++) eng.update(c, 1);  // 25 s in the lane
  c.pitArmed = false; c.pitState = "none"; c.pitStops = 1;
  tyres.fit(c, { id: "t2", code: "H", life: 0.88, off: 0, tread: 0, colour: [1,1,1] }); c.tyreStints = 1;
  c.tyreTs = T.optTemp(0.88); c.tyreTb = T.optTemp(0.88); c.tyreWear = c.tyreWearF = c.tyreWearR = 0;
  hear = true;
  for (let i = 0; i < 20; i++) eng.update(c, 1);
  assert.deepEqual(said, [], "no BOX NOW for a rival's undercut once we have stopped ourselves");
});

test("no engineer call under the pause menu (VS FRIEND keeps ticking)", () => {
  const src = readFileSync(join(ROOT, "js/race/engineer.js"), "utf8");
  assert.match(src, /if \(!c \|\| !c\.local \|\| !\(dt > 0\) \|\| G\.paused\) return "";/);
});

// ── 6. The adaptive lines: threat, rejoin, pace ────────────────────────────

test("the undercut THREAT comes before the rival boxes, and the stop call says where it rejoins", () => {
  assert.match(line({ threat: "LEC", lapsToStop: 2, wear: 0.6 }), /^LEC CAN UNDERCUT — BOX NEXT LAP TO COVER$/);
  // A rival that HAS boxed is the stronger call.
  assert.match(line({ threat: "LEC", rivalBoxed: "LEC", lapsToStop: 2 }), /HAS BOXED/);
  assert.match(line({ lapsToStop: 1, nextCode: "H", rejoin: "NOR" }), /^BOX NEXT LAP — H — REJOIN BEHIND NOR$/);
  assert.match(line({ lapsToStop: 1, nextCode: "H", rejoin: "" }), /^BOX NEXT LAP — H — CLEAR AIR$/);
});

test("pace calls: manage a set short of the flag, push one with laps to spare and a car to catch", () => {
  const planned = { planned: true };
  assert.match(line({ ...planned, setLaps: 4, stintLeft: 7, lapsToStop: null }), /^MANAGE THE TYRES — 7 LAPS TO THE FLAG/);
  assert.equal(line({ ...planned, setLaps: 7, stintLeft: 7, lapsToStop: null }), "", "a set that reaches the flag needs no managing");
  assert.match(line({ ...planned, setLaps: 12, stintLeft: 6, lapsToStop: 5, ahead: "PIA", aheadGap: 0.8 }), /^TYRES ARE GOOD — PUSH, PIA IS 0\.8s AHEAD$/);
  assert.equal(line({ ...planned, setLaps: 12, stintLeft: 6, lapsToStop: 5 }), "", "nobody to push for: silence");
  assert.equal(line({ ...planned, setLaps: 6, stintLeft: 6, lapsToStop: 5, ahead: "PIA", aheadGap: 0.8 }), "", "not enough spare to push");
  // No plan, no pace call: the plan is what says a stop is still coming.
  assert.equal(line({ setLaps: 4, stintLeft: 7, lapsToStop: null }), "");
});

// #16150 E1: past the box lap stintLeft is lapsToStop + 1 <= 0, which any set "outlasts".
test("an overdue stop never reads as a push call", () => {
  const near = { planned: true, setLaps: 3, ahead: "PIA", aheadGap: 0.8 };
  for (const lapsToStop of [-1, -5]) {
    assert.equal(line({ ...near, lapsToStop, stintLeft: lapsToStop + 1 }), "", `lapsToStop ${lapsToStop}`);
  }
  assert.match(line({ ...near, setLaps: 12, lapsToStop: 2, stintLeft: 3 }), /PUSH/, "a stop still ahead keeps the call");
});

test("senseOf reads the cars around the player: the threat, the car ahead, and the rejoin", () => {
  const { eng, tyres, G } = sessionFor();
  const c = carOn(tyres, { wear: 0.6, prog: 100000, speed: 70, lastLap: 90 });
  c.lap = 5;   // carOn runs the car three laps into its stint
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], lapsAt: [7], stints: [7, 18] };   // lap 5: two to go
  const behind = { code: "LEC", prog: 100000 - 70 * 4, lap: 5, pitState: "none" };
  const ahead = { code: "PIA", prog: 100000 + 70 * 0.9, lap: 5, pitState: "none" };
  G.cars = [c, behind, ahead];
  G.track = { total: 5386 };
  G.pits = { estimate: () => ({ lossS: 20, marginS: 0 }), windowOf: (o) => (o === behind ? "P6" : "") };
  let s = eng.senseOf(c);
  assert.equal(s.threat, "LEC");
  assert.equal(s.ahead, "PIA");
  assert.ok(Math.abs(s.aheadGap - 0.9) < 1e-6);
  // The lap before the stop: a stop's loss (20 s at the lap's pace) behind us is LEC.
  c.pitPlan.lapsAt = [6];
  s = eng.senseOf(c);
  assert.equal(s.rejoin, "LEC");
  behind.prog = 0;   // nobody inside the loss window: clear air
  assert.equal(eng.senseOf(c).rejoin, "");
});

// update() fills one scratch per instance (senseInto) instead of a ~30-field
// literal per step; senseOf, the public read, still hands out a fresh object
// with the same fields, so the two cannot disagree on what callFor sees.
test("senseOf stays a fresh snapshot; update's scratch sense is the same state", () => {
  const { eng, tyres } = sessionFor();
  const c = carOn(tyres, { wear: 0.8 });
  const a = eng.senseOf(c), b = eng.senseOf(c);
  assert.notEqual(a, b, "a fresh object per call");
  assert.deepEqual(a, b);
  // 28 + the forecast's six (fc, wantTread, heavyInLaps, easeInLaps, dryInLaps, hereAt — js/race/forecast.js)
  // + rainWhere (a local shower's sectors — js/race/rain-cells.js) and the wind's two (gust, gustKmh — js/race/wind.js),
  // + rainTread (the advance rain line's priced tread, #14849).
  assert.equal(Object.keys(a).length, 38, "every field the literal had");
  c.local = true;
  assert.equal(eng.update(c, 1 / 60), eng.callFor(a)[0], "update says what callFor reads off the snapshot");
});

// review-race-career-data #13: every line was re-said each REPEAT_S (45 s)
// while its condition held — "CAUTION — CHEAPER STOP" for a whole safety car,
// "MANAGE THE TYRES" twice a lap — and the cheap stop was offered with no stop
// left to make.
test("a steady state is said once; the same line returns only when what it reports changed", () => {
  const { eng, tyres, said, G } = sessionFor({ cautionLevel: 3 });
  const c = carOn(tyres, { wear: 0.4 });
  c.pitPlan = { lapsAt: [c.lap + 6], seq: ["M", "H"] };
  G.pits = { estimate: () => ({ lossS: 18, marginS: 2 }), cheapStop: () => G.cautionLevel() === 3, lastCue: () => null };
  for (let i = 0; i < 300; i++) eng.update(c, 1);      // five minutes of one caution
  const cheap = () => said.filter((m) => /CHEAPER STOP/.test(m)).length;
  assert.equal(cheap(), 1, `one caution, one cheap-stop call: ${said.join(" | ")}`);
  let lvl = 0;
  G.cautionLevel = () => lvl;                           // green…
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  lvl = 3;                                              // …and a NEW caution is news again
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  assert.equal(cheap(), 2, "a second caution earns the call again");

  // A line keyed on a lap count: same lap, said once; next lap, said again.
  const s = sessionFor({ arc: { to: "rain", dur: 600, t: 300 } });
  const r = carOn(s.tyres, { wear: 0 });
  for (let i = 0; i < 120; i++) s.eng.update(r, 1);
  const rain = () => s.said.filter((m) => /^RAIN IN/.test(m));
  assert.equal(rain().length, 1, `the same rain call twice: ${s.said.join(" | ")}`);
  s.G.weatherArc.t += 90;                               // a lap later: one lap closer
  for (let i = 0; i < 20; i++) s.eng.update(r, 1);
  assert.equal(rain().length, 2);
  assert.notEqual(rain()[0], rain()[1], "the repeat carries the new count");
});

test("the cheap stop under caution is offered only when a stop is still due", () => {
  // No plan and a set that reaches the flag: nothing to box for.
  const short = sessionFor({ cautionLevel: 3, laps: 9 });
  const a = carOn(short.tyres, { wear: 0.4 });
  short.G.pits = { estimate: () => ({ lossS: 18, marginS: 2 }), cheapStop: () => true, lastCue: () => null };
  const sa = short.eng.senseOf(a);
  assert.ok(sa.setLaps != null && sa.setLaps + 0.5 >= 9 - a.lap + 1, `the set reaches the flag (setLaps ${sa.setLaps}, lap ${a.lap})`);
  assert.equal(sa.cheapStop, false);
  // A planned stop still to make (end of this lap, 8 of 9; one on lap 9 would be at the flag): offered.
  a.pitPlan = { lapsAt: [a.lap], seq: ["M", "H"] };
  assert.equal(short.eng.senseOf(a).cheapStop, true);
  // No plan, but a set that cannot reach the flag: offered.
  const long = sessionFor({ cautionLevel: 3, laps: 80 });
  const b = carOn(long.tyres, { wear: 0.4 });
  long.G.pits = { estimate: () => ({ lossS: 18, marginS: 2 }), cheapStop: () => true, lastCue: () => null };
  assert.equal(long.eng.senseOf(b).cheapStop, true);
});

test("#14993: the cheaper-stop call is the pit wall's own answer, on the estimate just read", () => {
  const { eng, tyres, G } = sessionFor({ cautionLevel: 3 });
  const c = carOn(tyres, { wear: 0.9 }), est = { lossS: 11, gapS: null, marginS: null }, asked = [];
  c.pitPlan = { lapsAt: [c.lap + 1], seq: ["medium", "hard"] };
  let cheap = false;
  G.pits = { estimate: () => est, cheapStop: (car, e) => { asked.push([car, e]); return cheap; }, lastCue: () => null };
  assert.equal(eng.senseOf(c).cheapStop, false, "the panel says wait, so the radio does not say cheaper");
  assert.ok(asked[0][0] === c && asked[0][1] === est, "no second scan of the field");
  cheap = true;
  assert.equal(eng.senseOf(c).cheapStop, true);
});

test("pits.estimate() is re-read on a 0.25 s clock, not every physics step (bug-hunt 7.11)", () => {
  const { eng, tyres, G } = sessionFor();
  let calls = 0;
  G.pits = { estimate: () => { calls++; return { lossS: 22, gapS: 2, marginS: -20 }; }, lastCue: () => null };
  const c = carOn(tyres, { wear: 0.1 });
  for (let i = 0; i < 120; i++) eng.update(c, 1 / 60);       // 2 s of steps
  assert.ok(calls <= 10, `estimate ran ${calls} times in 120 steps — it should follow the 0.25 s clock`);
  assert.ok(calls >= 2, "…but it is still refreshed");
  const n = calls;
  eng.senseOf(c); eng.senseOf(c);
  assert.equal(calls, n + 2, "a one-off sense (no dt) is always fresh");
});

// ── round-2 hunt (audio F1/F6/F7/F9) ────────────────────────────────────────

// F1: callFor returned ONE line, the top rung, and update() dropped it when it
// was already said — so a condition that stays true (a blister never heals; a
// rain forecast holds) silenced every rung below it, BOX BOX BOX included.
test("a said top rung does not shadow the pit call below it (blisters, then BOX BOX BOX)", () => {
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0.3 });
  c.pitPlan = { lapsAt: [c.lap + 2], seq: ["M", "H"] };
  c.tyreBlister = 0.5;                               // BLISTER_CALL 0.20: persistent for the set
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  assert.deepEqual(said.filter((m) => /BLISTERS/.test(m)).length, 1, said.join(" | "));
  c.lap += 2;                                        // the planned stop lap
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  assert.ok(said.some((m) => /^BOX BOX BOX/.test(m)), `BOX BOX BOX never said: ${said.join(" | ")}`);
  assert.equal(said.filter((m) => /BLISTERS/.test(m)).length, 1, "the blister line is not repeated");
});

test("a rain forecast already given does not block BOX BOX BOX on the stop lap", () => {
  const { eng, tyres, said } = sessionFor({ arc: { to: "rain", dur: 900, t: 0 } });
  const c = carOn(tyres, { wear: 0.3 });
  c.pitPlan = { lapsAt: [c.lap], seq: ["M", "H"] };
  for (let i = 0; i < 30; i++) eng.update(c, 1);
  assert.ok(said.some((m) => /^RAIN /.test(m)), said.join(" | "));
  assert.ok(said.some((m) => /^BOX BOX BOX/.test(m)), `BOX BOX BOX shadowed by the rain line: ${said.join(" | ")}`);
});

test("callFor still returns the single top line for a state", () => {
  const eng = E.create({});
  const top = eng.callFor(sense({ blistering: 1, lapsToStop: 0 }));
  assert.equal(top[1], "blister");
  assert.equal(eng.callFor(sense({})), "");
});

// F9: the 9 s quiet timer held a pit call behind any report that came first.
test("a BOX call is not held by the quiet timer; a report still is", () => {
  const { eng, tyres, said } = sessionFor();
  const c = carOn(tyres, { wear: 0.8 });             // owes "TYRES AT 25%"
  c.pitPlan = { lapsAt: [c.lap + 1], seq: ["M", "H"] };
  eng.update(c, 1 / 60);
  assert.match(said.at(-1), /TYRES AT|BOX NEXT LAP/);
  const n = said.length;
  c.lap += 1;                                        // lapsToStop 0 a second after a line
  eng.update(c, 1);
  assert.equal(said.length, n + 1, "BOX BOX BOX waited out the quiet window");
  assert.match(said.at(-1), /^BOX BOX BOX/);
  c.tyreWear = 0.95; c.tyreWearF = 0.95; c.tyreWearR = 0.95;
  eng.update(c, 1);
  assert.equal(said.length, n + 1, "a report is still held by QUIET_S");
});

// F6: a queued line carries a `still`, and it goes false once the car has pitted.
test("queued BOX and rain calls carry a still() that goes false once the stop is armed", () => {
  const stills = {};
  const { eng, tyres, G } = sessionFor({ arc: { to: "rain", dur: 900, t: 0 } });
  G.announce = (msg, dur, kind, still) => { stills[msg.split(" ")[0] + kind] = still; return true; };
  const c = carOn(tyres, { wear: 0.3 });
  c.pitPlan = { lapsAt: [c.lap], seq: ["M", "H"] };
  for (let i = 0; i < 40; i++) eng.update(c, 1);
  const box = stills.BOXbox, rain = stills.RAINinfo;
  assert.equal(typeof box, "function", "BOX call has no still");
  assert.equal(typeof rain, "function", "rain call has no still");
  assert.equal(box(), true);
  c.pitArmed = true;
  assert.equal(box(), false, "BOX BOX BOX is stale once the stop is armed");
  assert.equal(rain(), false);
  c.pitArmed = false; c.pitState = "entry";
  assert.equal(box(), false, "…and while in the lane");
});

test("BOX NEXT LAP is stale a lap later", () => {
  let still;
  const { eng, tyres, G } = sessionFor();
  G.announce = (msg, dur, kind, s) => { if (/BOX NEXT LAP/.test(msg)) still = s; return true; };
  const c = carOn(tyres, { wear: 0.3 });
  c.pitPlan = { lapsAt: [c.lap + 1], seq: ["M", "H"] };
  eng.update(c, 1);
  assert.equal(still(), true);
  c.lap += 1;
  assert.equal(still(), false);
});

// F7: "RAIN IN N LAPS" counted to the end of the arc; the road is wet at the
// first wet STAGE (dry→rain = [dry, wet, rain] → a third of the way in).
test("RAIN IN N LAPS counts to the first wet stage of the arc, not its end", () => {
  const seq = ["dry", "wet", "rain"];
  const s = sessionFor({ arc: { from: "dry", to: "rain", dur: 540, t: 0, seq } });
  const c = carOn(s.tyres, { wear: 0 });             // lastLap 90 s
  s.eng.update(c, 1);
  // 540 s * 1/3 = 180 s to the wet stage = 2 laps (the old end-of-arc count said 6)
  assert.match(s.said[0], /^RAIN IN 2 LAPS/, s.said.join(" | "));
  // Already wet (past the first wet stage): no forecast to give.
  const w = sessionFor({ arc: { from: "dry", to: "rain", dur: 540, t: 200, seq } });
  const d = carOn(w.tyres, { wear: 0 });
  assert.equal(w.eng.senseOf(d).rainInLaps, null);
});

// Clean-room audit fix 57: before the first line crossing the car's lap is 0
// (game.js grid build), and it is already racing lap 1, so a 5-lap race has
// 5 laps to the flag, not 6.
test("laps to the flag on the grid side of the line count the race, not one more", () => {
  for (const lap of [0, 1]) {
    const { eng, tyres } = sessionFor({ laps: 5 });
    const c = carOn(tyres, { life: 0.7 });
    c.lap = lap;
    assert.equal(eng.senseOf(c).stintLeft, 5, "lap " + lap + " of a 5-lap race");
  }
});

// #10306 S2: the stop is at the END of lap nextAt (BOX BOX BOX at lapsToStop 0), so the laps still to run on
// the set count this lap too, exactly as the no-plan branch's lapsTarget - lap + 1 does.
test("stintLeft with a plan counts the stop lap: a stop at the end of lap 10, on lap 8, is 3 laps", () => {
  const P = sessionFor({ laps: 25 });
  const c = carOn(P.tyres, { life: 0.7, lap: 5 });   // carOn: lap 8
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [10, 15], lapsAt: [10] };
  c.pitStops = 0;
  P.G.cars = [c];
  const sp = P.eng.senseOf(c);
  assert.equal(sp.lapsToStop, 2, "10 - 8");
  assert.equal(sp.stintLeft, 3, "laps 8, 9 and 10 are still run on this set");
  const N = sessionFor({ laps: 10 });
  const d = carOn(N.tyres, { life: 0.7, lap: 5 });
  N.G.cars = [d];
  const sn = N.eng.senseOf(d);
  assert.equal(sn.stintLeft, 3, "no plan: lapsTarget 10 - lap 8 + 1");
  // Equal laps left, equal pace calls: PUSH fires at the same set life on both branches.
  for (let setLaps = 0; setLaps <= 10; setLaps++) {
    const push = (st) => /PUSH/.test(line({ planned: true, setLaps, stintLeft: st, lapsToStop: 2, ahead: "PIA", aheadGap: 0.8 }));
    assert.equal(push(sp.stintLeft), push(sn.stintLeft), "push at setLaps " + setLaps);
  }
  assert.equal(line({ planned: true, setLaps: 1, stintLeft: sn.stintLeft, lapsToStop: null }).startsWith("MANAGE THE TYRES — 3 LAPS"), true);
});

test("the threat gap floors our speed at 0.26 x vTop, not 1 m/s (#6611 RW5)", () => {
  const { eng, tyres, G } = sessionFor();
  G.vTop = () => 100;
  const c = carOn(tyres, { wear: 0.6, prog: 100000, speed: 0, lastLap: 90 });
  c.lap = 5;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], lapsAt: [7], stints: [7, 18] };
  const behind = { code: "LEC", prog: 100000 - 52, lap: 5, pitState: "none" };   // 52 m back
  G.cars = [c, behind];
  G.track = { total: 5386 };
  G.pits = { estimate: () => ({ lossS: 20, marginS: 0 }), windowOf: (o) => (o === behind ? "P6" : "") };
  // 52 m / max(0, 26) = 2 s, inside lossS + 2. The raw divisor of 1 read 52 s and dropped the threat.
  assert.equal(eng.senseOf(c).threat, "LEC");
});

test("the radio THREAT and the STRATEGY panel's COVER row are one predicate (#14135 P6)", () => {
  const { eng, tyres, G } = sessionFor();
  const c = carOn(tyres, { wear: 0.6, prog: 100000, speed: 70, lastLap: 90 });
  c.lap = 5;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], lapsAt: [7], stints: [7, 18] };
  const behind = { code: "LEC", prog: 100000 - 70 * 4, lap: 5, pitState: "none" };
  G.cars = [c, behind];
  G.track = { total: 5386 };
  G.pits = { estimate: () => ({ lossS: 20, marginS: 0 }), windowOf: (o) => (o === behind ? "P6" : "") };
  // The panel's view of the same scene (js/ui/hud-strategy.js tick builds exactly this).
  const hud = () => HS.behindThreat({ hasBehind: true, behindInPit: !!(behind.pitState && behind.pitState !== "none"), stopLeft: true,
    gapS: 4, lossS: 20, myWear: tyres.spent(c), behindWear: tyres.spent(behind), lapsToStop: c.pitPlan.lapsAt[0] - c.lap,
    behindWindow: G.pits.windowOf(behind), behindLap: behind.lap });
  const agree = (why) => assert.equal(!!eng.senseOf(c).threat, hud(), why);
  agree("due in next lap: both call it");
  assert.equal(hud(), true);
  behind.pitState = "lane"; agree("already in the lane: neither (it was the HUD's early return)");
  assert.equal(hud(), false);
  behind.pitState = "none";
  c.pitPlan.lapsAt = [9]; agree("our stop four laps out, past THREAT_REACH: neither");
  assert.equal(hud(), false);
  c.pitPlan.lapsAt = [7];
  G.pits.windowOf = () => "P9"; agree("their window three laps out: neither");
  G.pits.windowOf = (o) => (o === behind ? "P6" : "");
  behind.tyreWear = c.tyreWear;   // as worn as ours
  agree("the rival is not on fresher rubber: neither");
  assert.equal(hud(), false);
});

// ── #14849: the advance rain line and the box call name one tread ───────────
// The real pit wall (PitLane, AiPitWall), weather model and forecast, one local car lapping at 90 s with a stop planned
// late. Returns the advance lines ("RAIN BEFORE THE STOP") and the first live box call for the weather.
const treadIn = (m) => / FOR (WETS|INTERS)\b/.exec(m ?? "")?.[1];
function rainScene({ to, dur, seed = 3, laps = 25, t0 = 0 }) {
  const { ctx } = load({ extra: ["js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js",
                   "js/physics/ai-pitwall.js", "js/race/pit-geom.js", "js/race/session-kind.js", "js/race/pit-strategy.js",
                   "js/race/pit-lane.js", "js/race/rain-cells.js", "js/race/weather-arc.js", "js/race/forecast.js"] });
  const [PL, WA, F, TM, RE] = vm.runInContext("[PitLane, WeatherArc, Forecast, TyreModel, RaceEngineer]", ctx);
  const arc = { from: "dry", to, dur, t: t0, w0: 0, seq: WA.arcSeq("dry", to) };
  arc.wetIn = F.timeline(arc)[0].T;
  const said = [], LAP_S = 90, LEN = 5386;
  const G = { raceWeather: "dry", weatherArc: arc, lapsTarget: laps, track: { total: LEN, n: 1346, def: {} }, cars: [], ranked: [],
    vTop: () => 60, aTop: () => 7, cautionLevel: () => 0, simSeed: () => seed, raceT: 0,
    trackWetness: () => WA.wetAt(arc, arc.t), announce: (m) => { said.push(m); return true; } };
  G.tyres = TM.create({ ...G, LAT_REF: 22 }); G.tyres.setLevel("real");
  G.pits = PL.create(G);
  const c = { human: true, local: true, speed: LEN / LAP_S, lap: 3, s: 0, prog: 0, lastLap: LAP_S, pitState: "none", pitStops: 0,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [20], pitLossLaps: 0.2 } };
  G.cars.push(c);
  G.tyres.fit(c, TM.classRecord("medium"));
  c.tyreLap0 = 0;
  return { G, c, arc, said, TM, F, LAP_S, LEN, eng: RE.create(G) };
}
function rainRace(opts) {
  const { G, c, arc, said, TM, LAP_S, LEN, eng } = rainScene(opts);
  let box = null;
  while (box === null && c.lap < 20) {
    arc.t += 1; G.raceT += 1; c.prog += LEN / LAP_S;
    c.lap = 3 + Math.floor(c.prog / LEN); c.s = c.prog % LEN;
    c.tyreWear = c.tyreWearF = c.tyreWearR = 0; c.tyreTs = c.tyreTb = TM.optTemp(0.88);
    eng.update(c, 1);
    box = said.find((m) => /^RAIN.* — BOX FOR /.test(m)) ?? null;
  }
  return { advance: said.filter((m) => /^RAIN BEFORE THE STOP/.test(m)).map(treadIn), box: treadIn(box), said };
}

test("#14849: a ramp to a flood says WETS before the rain and WETS at the box call", () => {
  for (const [to, dur] of [["rain", 200], ["storm", 200], ["rain", 300]]) for (const seed of [1, 2, 3, 4]) {
    const r = rainRace({ to, dur, seed }), at = `${to} ${dur} s seed ${seed}: ${r.said.join(" | ")}`;
    assert.equal(r.box, "WETS", at);
    assert.deepEqual([...new Set(r.advance)], ["WETS"], at);
  }
});

test("#14849: rain that stays light, or turns heavy far too late to wait for, still says INTERS both times", () => {
  for (const [to, dur, t0] of [["wet", 300, 0], ["wet", 900, 0], ["rain", 9000, 2000]]) {
    const r = rainRace({ to, dur, t0, laps: 60 }), at = `${to} ${dur} s: ${r.said.join(" | ")}`;
    assert.equal(r.box, "INTERS", at);
    assert.deepEqual([...new Set(r.advance)], ["INTERS"], at);
  }
});

// ── #14876: what the advance price reads ────────────────────────────────────
// A stated ramp of `dur` seconds whose rain is `lead` seconds away, in the shape RaceEngineer.statedArc returns.
function statedIn(F, dur, lead) {
  const arc = { from: "dry", to: "rain", w0: 0, dur }, onset = F.timeline(arc)[0].T;
  return { arc, onset, now: onset - lead };
}

test("#14876: the advance tread is priced on the stated arc, never the true one", () => {
  for (const [dur, trueDur, tread] of [[200, 9000, 2], [9000, 200, 1]]) {
    const { G, c, F } = rainScene({ to: "rain", dur: trueDur, laps: 60 });
    assert.equal(G.pits.recommendedTread(c, statedIn(F, dur, 120)), tread, `stated ${dur} s, true ${trueDur} s`);
  }
  // …and the engineer hands the pit wall that arc, not the one the weather runs on.
  const { G, c, F, eng } = rainScene({ to: "rain", dur: 600 }), seen = [], real = G.pits.recommendedTread;
  G.pits = { ...G.pits, recommendedTread: (car, stated) => { if (stated) seen.push(stated); return real(car, stated); } };
  const s = eng.senseOf(c);
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0].arc, G.weatherArc);
  const [rain, heavy] = F.timeline(seen[0].arc);
  assert.ok(Math.abs(seen[0].onset - seen[0].now - s.fc.rain.in) < 1e-6, "the onset is the stated lead away");
  assert.ok(Math.abs(heavy.T - rain.T - (s.fc.heavy.in - s.fc.rain.in)) < 3.5, "its crossings lie the stated gap apart");
});

test("#14876: each forecast read prices the advance tread again", () => {
  const { G, c, eng } = rainScene({ to: "rain", dur: 600 });
  c.pitPlan.lapsAt = [6];
  assert.equal(eng.senseOf(c).rainTread, 2, "25 laps: the flood is worth wets");
  G.lapsTarget = 7;   // the race now ends before the wets pay
  assert.equal(eng.senseOf(c).rainTread, 1, "the first read's tread must not stick");
});

test("#14876: the advance tread is for the first pit entry after the rain starts", () => {
  // The next entry is laps before the rain: wets fitted there would lose more on the dry road than a second stop costs.
  for (const [dur, lead] of [[1200, 400], [1800, 200]]) {
    const { G, c, F } = rainScene({ to: "rain", dur, laps: 60 });
    assert.equal(G.pits.recommendedTread(c, statedIn(F, dur, lead)), 2, `${dur} s ramp, rain in ${lead} s`);
  }
});

// #16150 E2: a lapped car takes the flag at its first crossing after the leader's, so its stint and its stop
// are counted to THAT line (AiPitWall.lapsRemaining, #16068), not to lap 50 of its own.
test("a car two laps down on lap 48 of 50 counts the laps it will really run", () => {
  const T0 = 5386;
  const read = (down, over = {}) => {
    const s = sessionFor({ cautionLevel: 3, laps: 50 });
    const c = carOn(s.tyres, { life: 0.7, lap: 45, prog: 47.2 * T0, ...over });   // carOn: lap 48
    const leader = { code: "VER", lap: 48 + down, prog: (47.5 + down) * T0, lastLap: 90, speed: 60 };
    s.G.track = { total: T0, def: {} };
    s.G.cars = s.G.ranked = [leader, c];
    s.G.pits = { estimate: () => ({ lossS: 18, marginS: 2 }), cheapStop: () => true, lastCue: () => null };
    s.G.tyres = Object.assign({}, s.tyres, { lapsLeft: () => 2 });   // two laps in the set: enough for one, not for three
    return s.eng.senseOf(c);
  };
  assert.equal(read(0).stintLeft, 3, "on the lead lap: 48, 49 and 50");
  assert.equal(read(0).cheapStop, true, "the set is a lap short: a stop is due");
  assert.equal(read(2).stintLeft, 1, "the leader finishes on this lap");
  assert.equal(read(2).cheapStop, false, "the set reaches the car's own flag: nothing to box for");
  // A plan's stop past that flag is never made.
  const pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [49, 1], lapsAt: [49] };
  assert.equal(read(0, { pitPlan }).stintLeft, 2);
  assert.equal(read(0, { pitPlan }).cheapStop, true);
  assert.equal(read(2, { pitPlan }).stintLeft, 1);
  assert.equal(read(2, { pitPlan }).cheapStop, false);
});

// #16161: a stop planned on or past a lapped car's real last lap is never made, so it is never called.
test("#16161: no box call for a stop on or past a lapped car's own last lap", () => {
  const T0 = 5386;
  const { E: E2, T: T2 } = load({ extra: ["js/race/sporting-regs.js"] });
  const calls = ({ lap, stop, down = 2, rule = false }) => {
    const said = [];
    const tyres = T2.create({ lapsTarget: 50, track: { total: T0, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather: "dry" });
    tyres.setLevel("real");
    const c = carOn(tyres, { life: 0.7, lap: lap - 3, prog: (lap - 0.8) * T0, pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [stop] } });
    const leader = { code: "VER", lap: lap + down, prog: (lap - 0.5 + down) * T0, lastLap: 90, speed: 60 };
    const G = { tyres, raceWeather: "dry", lapsTarget: 50, track: { total: T0, def: {} }, cars: [leader, c], ranked: [leader, c],
      cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0, announce: (msg) => { said.push(msg); return true; },
      pits: { estimate: () => null, lastCue: () => null, twoCompoundApplies: () => rule } };
    const eng = E2.create(G);
    for (let i = 0; i < 40; i++) eng.update(c, 1);
    return said.filter((m) => /^BOX/.test(m)).map((m) => m.split(" — ")[0]);
  };
  // Two laps down: the leader's lap 50 is this car's lap 48.
  for (const [lap, stop] of [[47, 48], [48, 48], [48, 49]]) assert.deepEqual(calls({ lap, stop }), [], `lap ${lap}, stop ${stop}`);
  // A stop before that lap keeps both calls, and so does the lead lap.
  assert.deepEqual(calls({ lap: 46, stop: 47 }), ["BOX NEXT LAP"]);
  assert.deepEqual(calls({ lap: 47, stop: 47 }), ["BOX BOX BOX"]);
  assert.deepEqual(calls({ lap: 47, stop: 48, down: 0 }), ["BOX NEXT LAP"]);
  assert.deepEqual(calls({ lap: 48, stop: 48, down: 0 }), ["BOX BOX BOX"]);
  // On the grid (lap 0) the race is all still to run: a stop on its last lap but one stands.
  const grid = sessionFor({ laps: 2 });
  const g = Object.assign(carOn(grid.tyres), { lap: 0, pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [1] } });
  assert.equal(grid.eng.senseOf(g).lapsToStop, 1);
  // One dry compound run and the rule on: the stop is still owed, and still called.
  assert.deepEqual(calls({ lap: 47, stop: 48, rule: true }), ["BOX NEXT LAP"]);
  assert.deepEqual(calls({ lap: 48, stop: 48, rule: true }), ["BOX BOX BOX"]);
  // #16243 m3: planned past that last lap, the owed stop is called for it: the race has no later one.
  assert.deepEqual(calls({ lap: 46, stop: 49, rule: true }), []);
  assert.deepEqual(calls({ lap: 47, stop: 49, rule: true }), ["BOX NEXT LAP"]);
  assert.deepEqual(calls({ lap: 48, stop: 49, rule: true }), ["BOX BOX BOX"]);
});

// #16243 m4: before the leader's flag only the count knows this is the last lap.
test("#16243: no undercut or tread call on a lapped car's own last lap", () => {
  const T0 = 5386;
  const { E: E2, T: T2 } = load({ extra: ["js/race/sporting-regs.js"] });
  const said = ({ down, rule = false, weather = "dry" }) => {
    const out = [];
    const tyres = T2.create({ lapsTarget: 50, track: { total: T0, def: {} }, LAT_REF: 22, aTop: () => 7, vTop: () => 60, raceWeather: weather });
    tyres.setLevel("real");
    const c = carOn(tyres, { life: 0.7, lap: 45, prog: 47.2 * T0 });   // carOn: lap 48
    const leader = { code: "VER", lap: 48 + down, prog: (47.5 + down) * T0, lastLap: 90, speed: 60 };
    const rival = { code: "LEC", lap: 48, prog: c.prog - 120, lastLap: 90, speed: 60, pitStops: 0, pitState: "none" };
    const G = { tyres, raceWeather: weather, lapsTarget: 50, track: { total: T0, def: {} }, cars: [leader, c, rival], ranked: [leader, c, rival],
      cautionInfo: () => ({ level: 0 }), cautionLevel: () => 0, announce: (msg) => { out.push(msg); return true; },
      pits: { estimate: () => ({ lossS: 18, marginS: null }), lastCue: () => null, twoCompoundApplies: () => rule } };
    const eng = E2.create(G);
    eng.update(c, 0.1);
    rival.pitStops = 1; rival.pitState = "box";
    for (let i = 0; i < 20; i++) eng.update(c, 1);
    return out.filter((m) => /UNDERCUT|BOX FOR/.test(m)).map((m) => m.split(" — ")[0]).slice(0, 1);
  };
  assert.deepEqual(said({ down: 0 }), ["LEC HAS BOXED"], "two laps to run: the call stands");
  assert.deepEqual(said({ down: 2 }), [], "the leader finishes on this lap");
  assert.deepEqual(said({ down: 2, rule: true }), ["LEC HAS BOXED"], "a stop still owed may as well answer it");
  assert.deepEqual(said({ down: 0, weather: "rain" }), ["RAIN"]);
  assert.deepEqual(said({ down: 2, weather: "rain" }), [], "no tyre change with the flag in sight");
});

// ── #16645: with rain coming, the tyre panel and the radio name one stop ────
// A scene whose ramp makes the STATED rain start on the lap after this one, so "BOX LAP 4" has a lap to run to.
function rainOnLap4(stop, opts = {}) {
  const s = rainScene({ to: "rain", dur: 600, ...opts });
  s.c.pitPlan.lapsAt = [stop];
  const lead = () => s.eng.senseOf(s.c).fc.rain;
  while (lead().lap > 4) { s.arc.t += 5; s.G.raceT += 5; }
  assert.equal(lead().lap, 4, "precondition: the rain is stated for lap 4");
  s.step = () => { s.said.length = 0; s.eng.update(s.c, 1); return s.said[0]; };
  return s;
}

test("#16645: rain on or before the planned stop gives the panel the radio's lap and tyre", () => {
  for (const stop of [4, 5, 20]) {
    const s = rainOnLap4(stop), msg = s.step(), pl = s.G.pits.planInfo(s.c);
    assert.equal(msg.split(" (")[0], "RAIN BEFORE THE STOP — BOX LAP 4 FOR WETS", `stop ${stop}`);
    assert.deepEqual([pl.next, pl.code, pl.lapsToStop, pl.text], [4, "W", 1, "BOX NEXT LAP · W"], `stop ${stop}`);
    assert.ok(!s.c.pitArmed && !s.c.pitNext && s.c.pitPlan.lapsAt[0] === stop, "advice only: no stop armed, no tyre picked, the plan kept");
  }
  // The planned lap is the rain's: the call the lap before names the rain tyre too.
  const s = rainOnLap4(4);
  s.step();
  assert.equal(s.step().split(" — ").slice(0, 2).join(" — "), "BOX NEXT LAP — W");
});

test("#16645: rain after the planned stop, and a dry race, keep the plan's own stop", () => {
  const late = rainOnLap4(3), pl = (late.step(), late.G.pits.planInfo(late.c));
  assert.deepEqual([pl.next, pl.code], [3, "H"]);
  assert.ok(!late.said.some((m) => /BEFORE THE STOP/.test(m)));
  const dry = rainOnLap4(20);
  dry.step();
  assert.equal(dry.G.pits.planInfo(dry.c).next, 4, "anti-vacuity: the rain moves it");
  dry.G.weatherArc = null;
  dry.step();
  assert.equal(dry.G.pits.planInfo(dry.c).text, "BOX L20 · H · 1-STOP");
});

test("#16645: a tyre picked by hand keeps its letter, even one picked while the engineer is paused", () => {
  const s = rainOnLap4(20);
  s.step();
  s.c.pitNext = s.TM.classRecord("inter");
  const pl = s.G.pits.planInfo(s.c);
  assert.deepEqual([pl.next, pl.code], [4, "I"]);
});

test("#16645: the radio judges an undercut threat on the stop the panel names", () => {
  const s = rainOnLap4(20), rival = { code: "VER", lap: 3, s: 0, prog: s.c.prog - 60, speed: s.c.speed, pitState: "none", pitStops: 0,
    pitPlan: { stops: 1, seq: ["medium", "hard"], lapsAt: [4] } };
  s.G.tyres.fit(rival, s.TM.classRecord("medium"));
  s.c.tyreWear = s.c.tyreWearF = s.c.tyreWearR = 0.5;
  s.G.cars.push(rival);
  assert.equal(s.eng.senseOf(s.c).threat, "VER", "the rain brings our stop to lap 4, within reach");
  s.G.weatherArc = null;
  assert.equal(s.eng.senseOf(s.c).threat, null, "dry: our stop is 17 laps out");
});

test("#16645: the pit cue is up on the lap the panel calls the stop", () => {
  for (const seed of [1, 2, 3, 4]) {
    const { G, c, arc, TM, LAP_S, LEN, eng, said } = rainScene({ to: "rain", dur: 600, seed });
    const named = [], heard = () => said.map((m) => /BEFORE THE STOP — BOX LAP (\d+)/.exec(m)).filter(Boolean).map((m) => +m[1]).at(-1);
    let now = null, apart = 0;
    while (!now && c.lap < 20) {
      arc.t += 1; G.raceT += 1; c.prog += LEN / LAP_S;
      c.lap = 3 + Math.floor(c.prog / LEN); c.s = c.prog % LEN;
      c.tyreWear = c.tyreWearF = c.tyreWearR = 0; c.tyreTs = c.tyreTb = TM.optTemp(0.88);
      eng.update(c, 1);
      const pl = G.pits.planInfo(c);
      if (pl.lapsToStop === 0) now = pl; else { named.push(pl.next); if (arc.t > 30 && heard() !== pl.next) apart++; }
    }
    assert.ok(now, `seed ${seed}: the stop came`);
    assert.ok(apart <= 20, `seed ${seed}: ${apart} s with another lap on the radio (one quiet gap per move): ${said.join(" | ")}`);
    assert.equal(G.pits.worthStopping(c), true, `seed ${seed}: PIT shows with "${now.text}"`);
    assert.ok(Math.abs(named.at(-1) - c.lap) <= 1, `seed ${seed}: last named L${named.at(-1)}, called on L${c.lap}`);
  }
});

test("#16645: on the wrong tyres no later lap is named once the box call is spent; on the right ones it is", () => {
  const radio = (weather) => {
    const { eng, tyres, said } = sessionFor({ weather });
    const c = carOn(tyres, { wear: 0.3 });
    c.pitPlan = { lapsAt: [c.lap + 1], seq: ["M", "H"] };
    for (let i = 0; i < 60; i++) eng.update(c, 1);
    return said;
  };
  const wrong = radio("rain");
  assert.ok(wrong.some((m) => /^RAIN — BOX FOR/.test(m)), wrong.join(" | "));
  assert.ok(!wrong.some((m) => /BOX NEXT LAP/.test(m)), wrong.join(" | "));
  assert.ok(radio("dry").some((m) => /^BOX NEXT LAP/.test(m)));
});

test("#16645: a rival's undercut threat and the coming rain name no later lap on the wrong tyres", () => {
  const scene = (weather, arc) => {
    const { eng, tyres, said, G } = sessionFor({ weather, arc });
    const c = carOn(tyres, { wear: 0.5, lastLap: 90 });
    c.pitPlan = { lapsAt: [c.lap + 2], seq: ["M", "H"] };
    const rival = { code: "VER", speed: c.speed, prog: (c.prog || 0) - c.speed, lap: c.lap, pitStops: 0 };
    tyres.fit(rival, T.classRecord("hard"));
    G.cars = [c, rival];
    G.pits = { estimate: () => ({ lossS: 18, marginS: -17 }), windowOf: () => "P" + (c.lap + 1), lastCue: () => null };
    for (let i = 0; i < 60; i++) eng.update(c, 1);
    return ["VER CAN UNDERCUT — BOX NEXT LAP", "RAIN BEFORE THE STOP — BOX LAP", "RAIN — BOX FOR WETS"].map((l) => said.some((m) => m.startsWith(l)));
  };
  const arc = () => ({ from: "dry", to: "rain", dur: 90, t: 0 });
  assert.deepEqual(scene("dry", null), [true, false, false], "anti-vacuity: on slicks in the dry, the threat is called");
  assert.deepEqual(scene("dry", arc()), [true, true, false], "anti-vacuity: and the coming rain");
  assert.deepEqual(scene("rain", arc()), [false, false, true], "on slicks in the rain: box now, and nothing later");
});
