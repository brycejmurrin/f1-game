/* real-race.test.mjs — the REAL RACE director, in a VM.
 *
 * js/race/real-race.js lays a real Grand Prix's timing script over a live
 * field: the real grid, each AI car's lap-by-lap pace steered to its real gap,
 * its real stops, its retirement lap and the race's safety-car windows. The
 * script is the 2026 Azerbaijan GP built from the OpenF1 fixture by
 * js/data/real-race-tab.js, so every number below is a real one.
 *
 *  1. THE PLAN IS THE REAL STRATEGY, mapped onto the sim distance (a condensed
 *     race keeps the stops in proportion, never two in one lap, never on the last).
 *  2. THE CLOSED LOOP PULLS TOWARD THE REAL GAP: a field that runs the real
 *     timeline exactly gets the open-loop pace only; a car dropped behind its
 *     real gap is told to go faster next lap, one ahead to ease off — clamped.
 *  3. THE FLAGS FLY ON THE LEADER'S LAP and hand back at the window's end.
 *  4. stage() takes the seat and restores every setting it touched on stop().
 *  5. A DRIVEN race (#10268): the seat's reliability draw is its own and re-based at a JUMP IN; a
 *     script DSQ never lands on the player; the two-compound rule still judges the human car.
 *
 * Run: node --test tests/unit/real-race.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { evalRealRace } from "../helpers/eval-real-race.mjs";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
const { createGame, loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/openf1-baku-2026-race.json"), "utf8"));
const host = (v) => JSON.parse(JSON.stringify(v));
const TRACKS = [
  { id: "monza", name: "MONZA", country: "Italy" },
  { id: "baku", name: "BAKU", country: "Azerbaijan" },
  { id: "singapore", name: "SINGAPORE", country: "Singapore", night: true },
];

function load({ realTyres = false } = {}) {
  const sb = { Math, Array, Object, Number, String, Boolean, Date, isFinite, isNaN, console, JSON, Set, Map, RegExp, Infinity };
  const ctx = vm.createContext(sb);
  seedLog(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });   // M4.clamp, bound at eval
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/teams.js"), "utf8"), ctx, { filename: absSrc("js/data/teams.js") });
  // Tracks: the list, plus the two geometry reads a mid-race drop-in makes (a straight 6 km ring, 7 m half-width).
  if (!realTyres) vm.runInContext("var TyreModel = { AI_CLASS: { soft: { code: 'S', life: 0.48 }, medium: { code: 'M', life: 0.74 }, hard: { code: 'H', life: 1.05 }, inter: { code: 'I', life: 1 }, wet: { code: 'W', life: 1 } } };", ctx);   // the compound lives place() reads
  vm.runInContext("var Tracks = " + JSON.stringify({ LIST: TRACKS }) + "; Tracks.sample = function (t, s, o) { o.p[0] = s; o.p[1] = 0; o.p[2] = 0; o.t[0] = 1; o.t[1] = 0; o.t[2] = 0; o.r[0] = 0; o.r[1] = 0; o.r[2] = 1; o.hw = 7; }; Tracks.wallAt = function () { return 9; }; Tracks.curvature = function (t, s) { return Tracks.kAt ? Tracks.kAt(s) : 0; };", ctx);
  // The drop-in speed is the AI's read of the road: the real corner model and the real constants.
  vm.runInContext("var window = globalThis;", ctx);   // consts.js publishes on window
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/ai-start.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-start.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/ai-band.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-band.js") });   // AiDrive binds AiBand at eval (#9279)
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/ai-drive.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-drive.js") });
  evalRealRace(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/car-fields.js"), "utf8"), ctx, { filename: absSrc("js/race/car-fields.js") });   // parkCar → CarFields.retire (#7930 m8)
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-pace.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-pace.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race-boot.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race-boot.js") });   // the FULL stub the body reads
  loadJs(ctx, "js/race/announce-banner.js");   // AnnounceBanner.nums: the radio card's real numbers
  ensureGameModes(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-race.js"), "utf8"), ctx, { filename: absSrc("js/race/real-race.js") });
  if (realTyres) vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/tyre-model.js"), "utf8"), ctx, { filename: absSrc("js/physics/tyre-model.js") });
  const Teams = vm.runInContext("Teams", ctx);
  const KEYS = [["racing bulls", "RB"], ["red bull", "RBR"], ["mercedes", "MER"], ["ferrari", "FER"], ["mclaren", "MCL"], ["alpine", "ALP"],
    ["haas", "HAA"], ["williams", "WIL"], ["audi", "AUD"], ["aston", "AMR"], ["cadillac", "CAD"]];
  const findTeam = (name) => { const n = String(name || "").toLowerCase(); const k = KEYS.find((p) => n.indexOf(p[0]) !== -1); return k ? Teams.LIST.find((t) => t.short === k[1]) || null : null; };
  const raw = host(FIXTURE); raw.session.meeting_name = FIXTURE.meeting_name;
  const script = vm.runInContext("DataRealRaceScript", ctx).build(raw, findTeam, TRACKS);
  return { R: vm.runInContext("RealRace", ctx), Teams, script, ctx };
}

/** A fake field in Teams.LIST order (makeCars' order), the player in one seat. */
function makeCars(Teams, playerSeat = "mercedes:0") {
  const cars = [];
  for (const t of Teams.LIST) {
    if (t.custom || t.legends) continue;
    t.drivers.forEach((d, di) => {
      const id = t.id + ":" + di;
      cars.push({ team: t, code: d.code, name: d.name, driverId: id, human: id === playerSeat, isPlayer: id === playerSeat,
        tierV: Teams.TIER_V[t.tier], skill: 0.95 + di * 0.01, lap: 0, totalT: 0, lastLap: 0, retired: false, finished: false,
        pitPlan: { pitLossLaps: 0.2, lapsAt: [2], seq: ["soft", "hard"], start: "soft", stops: 1 }, tyreClass: "soft", gridPos: 0, dnfAt: null, dnfWhy: null,
        s: 0, x: 0, prog: -20, speed: 0, tyreWear: 0, tyreLap0: 0, pitStops: 0, tyreStints: 0 });
    });
  }
  return cars;
}

function makeG(Teams, cars) {
  const calls = [];
  const G = {
    state: "menu", cars, ranked: cars, teamIdx: 2, driverIdx: 1, raceLaps: 3, raceWeather: "wet", raceTimeOfDay: "night", duel: true,
    raceTyreWear: "off", raceChangeable: true, flow: "career", session: "tt", timeTrial: true, trackIdx: 0,
    track: { total: 6000 }, raceT: 0,
    wrapS: (v) => ((v % 6000) + 6000) % 6000, vTop: () => 80, referencePole: () => 140, refreshHud: () => calls.push(["refreshHud"]),
    startWeatherArc: (from, to, dur) => calls.push(["arc", from, to, dur]),
    resetRaceDraft: () => calls.push(["resetRaceDraft"]),
    startRace: () => calls.push(["startRace"]),
    gridUp: (order) => { calls.push(["gridUp", order.map((c) => c.code)]); order.forEach((c, i) => { c.gridPos = i + 1; }); },
    snapGameCam: () => calls.push(["snapGameCam"]),
    goRolling: () => { if (G.state !== "count") return false; G.state = "race"; calls.push(["goRolling"]); return true; },
    handoverCount: (v) => calls.push(["count", v]),
    setCarRole: (c, human, local) => { c.human = !!human; c.local = !!local; c.isPlayer = !!local; calls.push(["setCarRole", c.code, !!human, !!local]); },
    tyres: { on: () => true, classRecord: (cls) => ({ cls }), fit: (c, rec) => { c.tyre = rec; c.tyreWear = 0; c.tyreLap0 = c.lap || 0; c.tyreStints = (c.tyreStints || 0) + 1; },
             planLaps: (life, n) => life * n },
    announce: (m) => calls.push(["announce", m]),
    holdCaution: (level, cause) => calls.push(["hold", level, cause]),
    applyCaution: (d) => calls.push(["apply", d.level]),
  };
  return { G, calls };
}

test("lap mapping: identity at full distance, proportional and in range when condensed", () => {
  const { R } = load();
  assert.equal(R.realLapFor(17, 51, 51), 17);
  assert.equal(R.simLapFor(17, 51, 51), 17);
  assert.equal(R.realLapFor(1, 10, 51), 5);
  assert.equal(R.realLapFor(10, 10, 51), 51);
  assert.equal(R.simLapFor(31, 10, 51), 6);
  assert.equal(R.simLapFor(1, 10, 51), 1, "never below lap 1");
  assert.equal(R.simLapFor(51, 10, 51), 10);
  for (let n = 2; n <= 10; n++) assert.ok(R.realLapFor(n, 10, 51) > R.realLapFor(n - 1, 10, 51), "monotonic");
});

test("the pace table: a field median per lap, each driver relative to it, pit and missing laps neutral", () => {
  const { R, script } = load();
  const { ref, rel } = R.paceTable(script);
  // 31-38 crawl behind the safety car (lap 36 is 251 s); lap 37 has NO clean lap — the whole field stopped under the SC — and reads neutral.
  const blank = [];
  for (let lap = 1; lap <= 51; lap++) { if (ref[lap] == null) blank.push(lap); else assert.ok(ref[lap] > 90, "lap " + lap + " median " + ref[lap]); }
  assert.deepEqual(blank, [37]);
  const rus = rel[63];
  assert.ok(Math.abs(rus[2] - 109.535 / ref[2]) < 1e-9);
  assert.equal(rus[31], null, "the in-lap");
  assert.equal(rus[32], null, "the out-lap");
  assert.equal(rus[37], null, "the second out-lap");
  assert.equal(rel[18][8], null, "the retirement lap has no time");
  const cum = R.cumTable(script);
  assert.equal(cum[63].length, 52);
  assert.ok(Math.abs(cum[63][51] - script.drivers.find((d) => d.num === 63).laps.reduce((a, b) => a + b, 0)) < 1e-6);
  assert.equal(cum[18].length, 8, "seven laps, then the row ends at the missing time");
});

test("the real strategy becomes the pit plan the pit lane executes, at full and condensed distance", () => {
  const { R, script } = load();
  const rus = script.drivers.find((d) => d.num === 63);
  const full = R.planFor(rus, 51, 51, 0.2);
  assert.deepEqual(host(full), { start: "medium", seq: ["medium", "soft", "soft"], stints: [31, 5, 15], stops: 2, lapsAt: [31, 36], realFrom: [32, 37], cost: 0, pitLossLaps: 0.2, scripted: true });
  const short = R.planFor(rus, 10, 51, 0);
  assert.deepEqual(host(short.lapsAt), [6, 7]);
  assert.equal(short.stints.reduce((a, b) => a + b, 0), 10, "the stints cover the distance exactly");
  assert.equal(short.pitLossLaps, 0.18, "the planner's fallback when no plan priced a stop");
  const tiny = R.planFor(rus, 3, 51, 0.2);
  assert.deepEqual(host(tiny.lapsAt), [2], "one stop fits in three laps; the second would be on the last lap or double up");
  assert.deepEqual(host(tiny.seq), ["medium", "soft"]);
  assert.equal(R.planFor({ stints: [] }, 51, 51, 0.2), null);
  // Stops that collapse onto one sim lap, or onto the last, are SLID rather
  // than dropped: dropping one lost the compound it fitted, and a car that
  // really ran M→M→H (or stopped on lap 55 of 57) was replayed on one dry
  // compound and disqualified at the flag.
  const mmh = R.planFor({ stints: [{ c: "MEDIUM", from: 1 }, { c: "MEDIUM", from: 21 }, { c: "HARD", from: 24 }] }, 10, 57, 0.2);
  assert.equal(host(mmh.seq).at(-1), "hard", `the car finishes on its real last compound: ${host(mmh.seq)}`);
  assert.equal(mmh.stints.reduce((a, b) => a + b, 0), 10);
  const late = R.planFor({ stints: [{ c: "MEDIUM", from: 1 }, { c: "HARD", from: 56 }] }, 20, 57, 0.2);
  assert.deepEqual(host(late.seq), ["medium", "hard"], "a stop on the real last laps still happens");
  assert.ok(late.lapsAt[0] < 20);
  const str = script.drivers.find((d) => d.num === 18);
  assert.ok(Math.abs(R.dnfAtFor(str, 51) - 7.5 / 51) < 1e-9);
  assert.equal(R.dnfAtFor(rus, 51), null, "a finisher never retires");
  assert.deepEqual(host(R.cautionsFor(script, 51)), [{ level: 3, from: 31, to: 35, realFrom: 31, realTo: 35, cause: "SAFETY CAR", done: false }, { level: 3, from: 36, to: 38, realFrom: 36, realTo: 38, cause: "SAFETY CAR", done: false }]);
  assert.deepEqual(host(R.cautionsFor(script, 10)), [{ level: 3, from: 6, to: 7, realFrom: 31, realTo: 35, cause: "SAFETY CAR", done: false }, { level: 3, from: 7, to: 7, realFrom: 36, realTo: 38, cause: "SAFETY CAR", done: false }]);
});

test("every 2026 driver takes their own seat; a stranger takes a free seat of their team, else any free seat", () => {
  const { R, script, Teams } = load();
  const seats = R.mapField(script, Teams.LIST);
  assert.equal(seats.length, 22);
  assert.equal(new Set(seats.map((s) => s.driverId)).size, 22);
  assert.equal(seats.find((s) => s.num === 63).driverId, "mercedes:0");
  assert.equal(seats.find((s) => s.num === 3).driverId, "redbull:0");
  // Nobody in the 2026 race changed team: each of the 22 sits in the seat that carries their own code.
  const codeAt = new Map(host(Teams.LIST).flatMap((t) => (t.drivers || []).map((d, di) => [t.id + ":" + di, d.code])));
  for (const d of script.drivers) assert.equal(codeAt.get(seats.find((s) => s.num === d.num).driverId), d.code);
  // A reserve driver the roster has never heard of, entered for Mercedes.
  const odd = host(script);
  odd.drivers.find((d) => d.num === 12).code = "XYZ";
  const seats2 = R.mapField(odd, Teams.LIST);
  assert.equal(seats2.find((s) => s.num === 12).driverId, "mercedes:1", "the seat Antonelli left free");
  // The same stranger with no team match takes the seat still free. It used to go unseated (21 of 22), and that
  // rule left real drivers out of every 2023-2025 replay while 2026 seats sat empty (#15340).
  odd.drivers.find((d) => d.num === 12).teamId = null;
  const seats3 = R.mapField(odd, Teams.LIST);
  assert.equal(seats3.length, 22);
  assert.equal(seats3.find((s) => s.num === 12).driverId, "mercedes:1", "the one seat nobody else took");
});

// The season-opening grids as OpenF1 names them: [team_name, [code, number], [code, number]].
const PAST_FIELDS = {
  2023: [["Red Bull Racing", ["VER", 1], ["PER", 11]], ["Ferrari", ["LEC", 16], ["SAI", 55]], ["Mercedes", ["HAM", 44], ["RUS", 63]],
    ["Alpine", ["OCO", 31], ["GAS", 10]], ["McLaren", ["NOR", 4], ["PIA", 81]], ["Alfa Romeo", ["BOT", 77], ["ZHO", 24]],
    ["Aston Martin", ["ALO", 14], ["STR", 18]], ["Haas F1 Team", ["MAG", 20], ["HUL", 27]], ["AlphaTauri", ["DEV", 21], ["TSU", 22]],
    ["Williams", ["ALB", 23], ["SAR", 2]]],
  2024: [["Red Bull Racing", ["VER", 1], ["PER", 11]], ["Ferrari", ["LEC", 16], ["SAI", 55]], ["Mercedes", ["HAM", 44], ["RUS", 63]],
    ["Alpine", ["OCO", 31], ["GAS", 10]], ["McLaren", ["NOR", 4], ["PIA", 81]], ["Kick Sauber", ["BOT", 77], ["ZHO", 24]],
    ["Aston Martin", ["ALO", 14], ["STR", 18]], ["Haas F1 Team", ["MAG", 20], ["HUL", 27]], ["RB", ["RIC", 3], ["TSU", 22]],
    ["Williams", ["ALB", 23], ["SAR", 2]]],
  2025: [["Red Bull Racing", ["VER", 1], ["LAW", 30]], ["Ferrari", ["LEC", 16], ["HAM", 44]], ["Mercedes", ["RUS", 63], ["ANT", 12]],
    ["Alpine", ["GAS", 10], ["DOO", 7]], ["McLaren", ["NOR", 4], ["PIA", 81]], ["Kick Sauber", ["HUL", 27], ["BOR", 5]],
    ["Aston Martin", ["ALO", 14], ["STR", 18]], ["Haas F1 Team", ["OCO", 31], ["BEA", 87]], ["Racing Bulls", ["HAD", 6], ["TSU", 22]],
    ["Williams", ["ALB", 23], ["SAI", 55]]],
};
/** A past season's drivers, their teams resolved by the Data Hub's own findTeam. */
function pastDrivers(ctx, year) {
  const findTeam = vm.runInContext("DataTabUtils", ctx).findTeam;
  return PAST_FIELDS[year].flatMap(([team, ...two]) => two.map(([code, num]) => ({ code, num, team, teamId: findTeam(team)?.id ?? null })));
}

for (const year of [2023, 2024, 2025]) test(`a ${year} field: all 20 drivers take a seat, once each (#15340)`, () => {
  const { R, Teams, ctx } = load();
  const drivers = pastDrivers(ctx, year);
  assert.deepEqual(drivers.filter((d) => !d.teamId).map((d) => d.team), [], "every team name resolves");
  const seats = R.mapField({ drivers }, Teams.LIST);
  assert.deepEqual(host(seats.map((s) => s.num)).sort((a, b) => a - b), drivers.map((d) => d.num).sort((a, b) => a - b), "every driver, once");
  assert.equal(new Set(seats.map((s) => s.driverId)).size, 20, "no seat twice");
  assert.equal(seats.find((s) => s.num === 16).driverId, "ferrari:0", "a driver still racing keeps the seat with their own code");
  assert.deepEqual(host(R.mapField({ drivers }, Teams.LIST)), host(seats), "the same seats every time");
});

test("a driver who has changed team since sits in the car they really drove (#16394)", () => {
  const { R, Teams, ctx } = load();
  for (const year of [2023, 2024, 2025]) {
    const drivers = pastDrivers(ctx, year);
    const seats = R.mapField({ drivers }, Teams.LIST);
    for (const d of drivers) assert.equal(seats.find((s) => s.num === d.num).teamId, d.teamId, `${year} ${d.code}`);
  }
  const seats = R.mapField({ drivers: pastDrivers(ctx, 2023) }, Teams.LIST);
  assert.equal(seats.find((s) => s.num === 44).driverId, "mercedes:1", "Hamilton beside Russell, who keeps his own seat");
  assert.equal(seats.find((s) => s.num === 63).driverId, "mercedes:0");
  // A team the game does not have: the seat with the driver's own code still comes before any free seat.
  const lost = R.mapField({ drivers: [{ code: "HAM", num: 44, teamId: null }] }, Teams.LIST);
  assert.equal(lost[0].driverId, "ferrari:1");
});

test("the pace multiplier: behind means faster, ahead means slower, a slow real lap means slower, all clamped", () => {
  const { R } = load();
  assert.equal(R.paceMul(0, 110, 1), 1);
  assert.ok(R.paceMul(5, 110, 1) > 1);
  assert.ok(R.paceMul(-5, 110, 1) < 1);
  assert.ok(R.paceMul(0, 110, 1.02) < 1 && R.paceMul(0, 110, 0.98) > 1);
  assert.equal(R.paceMul(1000, 110, 1), R.MUL_MAX);
  assert.equal(R.paceMul(-1000, 110, 1), R.MUL_MIN);
  assert.equal(R.paceMul(NaN, 110, 1), 1, "no reference yet: open loop only");
  assert.ok(Math.abs(R.paceMul(11, 110, 1) - (1 + R.KP * 0.1)) < 1e-9);
});

test("stage() seats the player, sets the session, and stop() restores every setting it touched", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams);
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  assert.equal(rr.isActive(), false);
  const p = rr.stage(script, { seat: "LEC", laps: 10 });
  assert.deepEqual(host(p), { trackId: "baku", laps: 10, seat: "LEC", startLap: 1 });
  assert.equal(G.trackIdx, 1);
  assert.equal(G.teamIdx, Teams.LIST.findIndex((t) => t.id === "ferrari"));
  assert.equal(G.driverIdx, 0);
  assert.equal(G.raceLaps, 10);
  assert.equal(G.raceWeather, "dry");
  assert.equal(G.raceTimeOfDay, "dawn", "a JUMP IN into a day race runs at dawn");
  assert.equal(G.flow, "gp"); assert.equal(G.session, "race"); assert.equal(G.timeTrial, false); assert.equal(G.duel, false);
  assert.equal(G.raceTyreWear, "real", "wear OFF would mean no stops — the stops are the story");
  assert.equal(G.raceChangeable, false);
  assert.ok(calls.some((c) => c[0] === "resetRaceDraft"));
  assert.equal(rr.isActive(), true);
  assert.equal(rr.current(), script);
  // An unknown seat is REFUSED (never someone else's car); no seat asked for takes the first seated driver; an unknown circuit refuses.
  assert.equal(rr.stage(script, { seat: "ZZZ" }), null);
  assert.equal(rr.stage(script, {}).seat, "RUS");
  assert.equal(rr.stage({ ...script, trackId: "spa" }), null);
  // A night race keeps its night; an unknown hour is dawn too.
  rr.stage({ ...script, tod: "night" }, { seat: "RUS" }); assert.equal(G.raceTimeOfDay, "night");
  rr.stage({ ...script, tod: "default" }, { seat: "RUS" }); assert.equal(G.raceTimeOfDay, "dawn");
  rr.stage({ ...script, tod: "dusk" }, { seat: "RUS" }); assert.equal(G.raceTimeOfDay, "dusk");
  // A night circuit's unknown hour stays default (the game resolves that to night).
  rr.stage({ ...script, trackId: "singapore", tod: "default" }, { seat: "RUS" });
  assert.equal(G.raceTimeOfDay, "default");
  rr.stage({ ...script, trackId: "singapore", tod: "day" }, { seat: "RUS" });
  assert.equal(G.raceTimeOfDay, "dawn", "an explicit day race is still dawn on a night circuit");
  // A start lap is kept inside the race.
  assert.equal(rr.stage(script, { seat: "RUS", startLap: 31 }).startLap, 31);
  assert.equal(rr.stage(script, { seat: "RUS", startLap: 99 }).startLap, 51);
  assert.equal(rr.launch(script, { seat: "RUS" }).seat, "RUS");
  assert.ok(calls.some((c) => c[0] === "startRace"));
  rr.stop();
  assert.equal(rr.isActive(), false);
  assert.deepEqual([G.teamIdx, G.driverIdx, G.raceLaps, G.raceWeather, G.raceTimeOfDay, G.duel, G.raceTyreWear, G.raceChangeable, G.trackIdx, G.flow],
    [2, 1, 3, "wet", "night", true, "off", true, 0, "career"], "the circuit and the flow the player had are back too");
});

test("WATCH predicates follow the live director without constructing diagnostic snapshots", () => {
  const { R, script, Teams, ctx } = load();
  assert.equal(R.isWatch(), false, "no director has been created");
  vm.runInContext("var RealReplay = { create: () => ({ stop() {} }) };", ctx);
  const { G } = makeG(Teams, makeCars(Teams, "ferrari:0"));
  const rr = R.create(G);
  rr.status = () => { throw new Error("predicate must not build a status snapshot"); };
  assert.equal(rr.isActive(), false);
  assert.equal(rr.isWatch(), false);
  assert.equal(R.isWatch(), false);
  rr.stage(script, { seat: "LEC" });
  assert.equal(rr.isActive(), true, "JUMP IN has an active director");
  assert.equal(rr.isWatch(), false, "JUMP IN is driven");
  assert.equal(R.isWatch(), false);
  rr.stage(script, { seat: "LEC", watch: true, traces: {} });
  assert.equal(rr.isWatch(), true);
  assert.equal(R.isWatch(), true);
  rr.stop();
  assert.equal(rr.isActive(), false);
  assert.equal(rr.isWatch(), false);
  assert.equal(R.isWatch(), false);
  const next = R.create(G);
  assert.equal(R.isWatch(), false, "a replacement director starts inactive");
  next.stage(script, { seat: "LEC", watch: true, traces: {} });
  assert.equal(R.isWatch(), true, "the static predicate follows the replacement director");
  next.stop();
});

test("arming lays the real grid, plans, compounds and retirements over the field on the first countdown frame", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");   // the player is LEC
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC" });
  rr.update(1 / 60);   // still in the menu: nothing happens
  assert.ok(!calls.some((c) => c[0] === "gridUp"));
  G.state = "count";
  rr.update(1 / 60);
  const grid = calls.find((c) => c[0] === "gridUp");
  assert.ok(grid, "one re-grid");
  assert.deepEqual(grid[1].slice(0, 4), ["RUS", "LEC", "PIA", "HAD"]);
  assert.equal(grid[1][21], "STR");
  assert.ok(calls.some((c) => c[0] === "snapGameCam"));
  const by = (code) => cars.find((c) => c.code === code);
  assert.equal(by("LEC").gridPos, 2, "the player starts from the real slot");
  assert.deepEqual(host(by("RUS").pitPlan.lapsAt), [31, 36]);
  assert.equal(by("RUS").tyreClass, "medium");
  assert.deepEqual(host(by("RUS").tyre), { cls: "medium" });
  assert.deepEqual(host(by("LEC").tyre), { cls: "soft" }, "the player is fitted with the real start compound too (Leclerc started on softs)");
  assert.ok(Math.abs(by("STR").dnfAt - 7.5 / 51) < 1e-9);
  assert.equal(by("RUS").dnfAt, null, "a finisher: no random reliability failure either");
  assert.equal(by("LEC").dnfAt, null, "never the human");
  // One base pace for the whole field: the differences are the data's — lap 1 already at each
  // car's real pace relative to the field (the run to turn 1 is the data's, not the launch draw's).
  const ai = cars.filter((c) => !c.human);
  const st0 = rr.status();
  const base = new Set(ai.map((c) => { const f = st0.cars.find((x) => x.code === c.code); return (c.tierV * c.skill / f.mul).toFixed(3); }));   // status rounds mul to 4 places
  assert.equal(base.size, 1, "one base");
  const mulOf = (code) => st0.cars.find((x) => x.code === code).mul;
  assert.ok(mulOf("PIA") > mulOf("HAM"), "Piastri's lap 1 (P3 -> P2) was quicker than Hamilton's (P6 -> P8): " + mulOf("PIA") + " vs " + mulOf("HAM"));
  assert.ok(ai.every((c) => { const m = mulOf(c.code); return m >= 0.9 && m <= 1.1; }), "clamped");
  assert.ok(calls.some((c) => c[0] === "announce" && /REAL RACE/.test(c[1])));
  const st = rr.status();
  assert.equal(st.armed, true); assert.equal(st.laps, 51); assert.equal(st.seat, "LEC");
  assert.equal(st.cars.length, 22);
  // Second frame: no second re-grid.
  rr.update(1 / 60);
  assert.equal(calls.filter((c) => c[0] === "gridUp").length, 1);
  // Back in the menu the field is released; the next countdown arms again (pm-restart).
  G.state = "menu"; rr.update(1 / 60);
  assert.equal(rr.status().armed, false);
  G.state = "count"; rr.update(1 / 60);
  assert.equal(calls.filter((c) => c[0] === "gridUp").length, 2);
});

test("a seat with no real driver did not start", () => {
  const { R, script, Teams } = load();
  const odd = host(script);
  odd.drivers = odd.drivers.filter((d) => d.num !== 77);   // Bottas withdrawn: the Cadillac seat has no data
  const cars = makeCars(Teams);
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(odd, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60);
  const bot = cars.find((c) => c.code === "BOT");
  assert.equal(bot.dnfAt, 0.002); assert.equal(bot.dnfWhy, "dns");
  assert.equal(bot.gridPos, 22, "an empty seat starts from the back");
});

// 2026's Baku with two seats' drivers swapped for past ones, as a 2023 script would hold them.
function relabelled(script) {
  const past = host(script);
  Object.assign(past.drivers.find((d) => d.num === 63), { code: "ZHO", name: "ZHOU Guanyu" });       // the player's seat
  Object.assign(past.drivers.find((d) => d.num === 12), { code: "SAR", name: "Logan SARGEANT" });     // an AI seat
  return past;
}
const names = (cars) => host(cars.map((c) => [c.driverId, c.code, c.name]));

test("an armed field wears the real drivers' codes and names; quit and restart give the 2026 ones back (#15340)", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams), roster = names(cars);
  const { G } = makeG(Teams, cars);
  const rr = R.create(G), past = relabelled(script);
  rr.stage(past, { seat: "ZHO" });
  assert.deepEqual([Teams.LIST[G.teamIdx].id, G.driverIdx], ["mercedes", 0]);
  assert.deepEqual(names(cars), roster, "staging alone changes no car");
  G.state = "count"; rr.update(1 / 60);
  const seat = (field, id) => field.find((c) => c.driverId === id);
  assert.deepEqual([seat(cars, "mercedes:0").code, seat(cars, "mercedes:0").name, seat(cars, "mercedes:0").human], ["ZHO", "Zhou Guanyu", true], "the player's car, still the player's");
  assert.deepEqual([seat(cars, "mercedes:1").code, seat(cars, "mercedes:1").name], ["SAR", "Logan Sargeant"]);
  assert.equal(rr.status().cars.find((c) => c.num === 12).code, "SAR");
  // RESTART: a new field with no menu frame between.
  const again = makeCars(Teams);
  G.cars = again; rr.update(1 / 60);
  assert.deepEqual(names(cars), roster, "the replaced field has its own names back");
  assert.equal(seat(again, "mercedes:1").code, "SAR", "the new field wears the real ones");
  rr.stop();
  assert.deepEqual(names(again), roster, "quit");
});

test("a past season's empty seats read NO ENTRY; a 2026 one keeps its driver, and the names come back (#16394)", () => {
  const { R, script, Teams, ctx } = load();
  const { laps, stints } = script.drivers[0];
  for (const year of [2023, 2024, 2025]) {
    const cars = makeCars(Teams), roster = names(cars);
    const { G } = makeG(Teams, cars);
    const rr = R.create(G);
    const drivers = pastDrivers(ctx, year).map((d, i) => ({ ...d, name: "Real " + d.code, grid: i + 1, pos: i + 1, lapsDone: laps.length, dnf: false, laps, stints, pits: [] }));
    const past = { ...host(script), year, drivers };
    rr.stage(past, { seat: "ALO" });
    G.state = "count"; rr.update(1 / 60);
    const empty = cars.filter((c) => c.name === "NO ENTRY");
    assert.deepEqual(host(empty.map((c) => [c.code, c.dnfWhy])), [["\u2014", "dns"], ["\u2014", "dns"]], `${year}: the two seats nobody took`);
    const worn = cars.filter((c) => !empty.includes(c)).map((c) => c.code).sort();
    assert.deepEqual(worn, drivers.map((d) => d.code).sort(), `${year}: every real driver once, nobody else`);
    const real = names(cars);
    G.state = "results"; rr.update(1 / 60);
    assert.deepEqual(names(cars), real, "the results sheet reads the same names");
    const again = makeCars(Teams);
    G.cars = again; G.state = "count"; rr.update(1 / 60);   // RACE AGAIN
    assert.deepEqual(names(cars), roster, "the replaced field has its own names back");
    assert.deepEqual(names(again), real);
    G.state = "results"; rr.update(1 / 60);
    G.state = "menu"; rr.update(1 / 60);
    assert.deepEqual(names(again), roster, "the menu, and so the next normal race, has the 2026 names");
  }
  const cars = makeCars(Teams), { G } = makeG(Teams, cars), rr = R.create(G), now = host(script);
  now.drivers = now.drivers.filter((d) => d.num !== 77);
  rr.stage(now, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60);
  assert.deepEqual([cars.find((c) => c.driverId === "cadillac:1").code, cars.filter((c) => c.name === "NO ENTRY").length], ["BOT", 0]);
});

/** The number js/race/announce-banner.js prints on the radio card for `player`. */
function cardNumber(ctx, player) {
  Object.assign(ctx, { RadioVoice: { SPEAKERS: {} }, GameAudio: { radioLeadS: () => 0, radioSting() {} } });
  const el = () => ({ textContent: "", className: "", dataset: {}, hidden: true });
  const els = { announce: el(), announceText: el(), announceWho: el(), announceNum: el(), announceLive: el() };
  vm.runInContext("AnnounceBanner", ctx).create({ els: () => els, player: () => player, history: () => null, state: () => "menu",
    hudProfile: () => "broadcast", camModes: () => [{ id: "chase" }], camMode: () => 0, radioVoice: () => ({ say() {} }) }).announce("BOX BOX", 2, "box");
  return els.announceNum.textContent;
}

test("JUMP IN as 2023 Hamilton: the radio card prints 44, the painted number stays the seat's, and it comes back (#16425)", () => {
  const { R, script, Teams, ctx } = load();
  const { laps, stints } = script.drivers[0];
  const drivers = pastDrivers(ctx, 2023).map((d, i) => ({ ...d, name: "Real " + d.code, grid: i + 1, pos: i + 1, lapsDone: laps.length, dnf: false, laps, stints, pits: [] }));
  const seat = R.mapField({ drivers }, Teams.LIST).find((s) => s.num === 44);
  const cars = makeCars(Teams, seat.driverId);
  for (const c of cars) c.num = c.team.drivers[+c.driverId.split(":")[1]].num;
  const me = cars.find((c) => c.human), painted = cars.map((c) => c.num);
  assert.notEqual(me.num, 44, "the seat is another driver's today, or this test proves nothing");
  const { G } = makeG(Teams, cars), rr = R.create(G);
  rr.stage({ ...host(script), year: 2023, drivers }, { seat: "HAM" });
  assert.equal(cardNumber(ctx, me), String(me.num), "staged, not armed yet");
  G.state = "count"; rr.update(1 / 60);
  assert.equal(me.code, "HAM");
  assert.equal(cardNumber(ctx, me), "44");
  assert.deepEqual(cars.map((c) => c.num), painted, "the body and helmet numbers never move");
  rr.stop();
  assert.equal(cardNumber(ctx, me), String(me.num), "the next ordinary race has the seat's number");
});

test("the roster's year is the team list's own: move it on and last season's empty seats read NO ENTRY (#16425)", () => {
  const empties = (moved) => {
    const { script, Teams, ctx } = load();
    const Body = moved   // the teams move to the next season; Teams is frozen, so the director reads a copy
      ? loadJs(vm.createContext(Object.assign(vm.runInContext("({ M4, Log, RealRacePace, RealRace, GameModes, Tracks, TyreModel, AnnounceBanner })", ctx), { Teams: { ...Teams, YEAR: Teams.YEAR + 1 } })),
        "js/race/real-race.js", { tail: "\nRealRaceBody" })
      : vm.runInContext("RealRaceBody", ctx);
    const cars = makeCars(Teams), { G } = makeG(Teams, cars), rr = Body.create(G), now = { ...host(script), year: Teams.YEAR };
    now.drivers = now.drivers.filter((d) => d.num !== 77);
    rr.stage(now, { seat: "RUS" });
    G.state = "count"; rr.update(1 / 60);
    return cars.filter((c) => c.name === "NO ENTRY").map((c) => c.driverId);
  };
  assert.deepEqual(empties(false), [], "this season's empty seat keeps its driver");
  assert.deepEqual(empties(true), ["cadillac:1"]);
});

test("a driver the feed left without a code or a name keeps the readable roster one (#15340)", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams);
  const { G } = makeG(Teams, cars);
  const rr = R.create(G), past = host(script);
  Object.assign(past.drivers.find((d) => d.num === 12), { code: " ", name: null });
  rr.stage(past, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60);
  const ant = cars.find((c) => c.driverId === "mercedes:1");
  assert.deepEqual([ant.code, ant.name], ["ANT", "Kimi Antonelli"]);
});

test("the results keep the real names; leaving them, by the menu or RACE AGAIN on the same cars, restores (#15340)", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams), roster = names(cars);
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(relabelled(script), { seat: "ZHO" });
  G.state = "count"; rr.update(1 / 60);
  const real = names(cars);
  assert.notDeepEqual(real, roster);
  G.state = "results"; rr.update(1 / 60); rr.update(1 / 60);
  assert.equal(rr.status().armed, false, "the director stood down at the flag");
  assert.deepEqual(names(cars), real, "the results sheet reads the real drivers");
  G.state = "count"; rr.update(1 / 60);
  assert.deepEqual(names(cars), real, "armed again");
  G.state = "results"; rr.update(1 / 60);
  G.state = "menu"; rr.update(1 / 60);
  assert.deepEqual(names(cars), roster, "the menu gives the 2026 names back, not the real ones a second arm saw");
  G.state = "count"; rr.update(1 / 60);
  G.state = "results"; rr.update(1 / 60);
  rr.stop();
  assert.deepEqual(names(cars), roster, "stop() from the results");
});

test("the closed loop: the field on its real timeline gets open-loop pace; a car dropped behind is told to push", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC" });
  G.state = "count"; rr.update(1 / 60);
  G.state = "race";
  const cum = R.cumTable(script), pace = R.paceTable(script);
  const K0 = 1.4;   // the sim runs 40 % slower than reality — any scale must do
  const numOf = (c) => script.drivers.find((d) => d.code === c.code).num;
  // Drive every AI car across the line on the real timeline, lap by lap, in real order.
  const cross = (lap, tweak = {}) => {
    const order = cars.filter((c) => !c.human && cum[numOf(c)].length > lap).sort((a, b) => cum[numOf(a)][lap] - cum[numOf(b)][lap]);
    for (const c of order) { c.lap = lap + 1; c.totalT = K0 * cum[numOf(c)][lap] + (tweak[c.code] || 0); c.lastLap = K0 * script.drivers.find((d) => d.num === numOf(c)).laps[lap - 1]; rr.update(1 / 60); }
  };
  cross(1); cross(2); cross(3);
  const st = rr.status();
  assert.ok(Math.abs(st.K - K0) < 1e-6, "the scale is read off the reference car (Russell, the best-classified AI seat): " + st.K);
  const ver = st.cars.find((c) => c.code === "VER");
  assert.ok(Math.abs(ver.err) < 1e-6, "on the real timeline the gap error is zero");
  assert.ok(Math.abs(ver.mul - 1 / pace.rel[3][4]) < 1e-4, "open loop only: the real lap-4 pace relative to the field (status rounds to 4 places)");
  const base = cars.find((c) => c.code === "VER").skill / ver.mul;
  // Lap 4: Verstappen crosses 6 s later than his real gap says; Antonelli 4 s earlier.
  cross(4, { VER: 6, ANT: -4 });
  const st2 = rr.status();
  const ver2 = st2.cars.find((c) => c.code === "VER"), ant2 = st2.cars.find((c) => c.code === "ANT");
  assert.ok(Math.abs(ver2.err - 6) < 1e-6, "err is the seconds behind the real gap: " + ver2.err);
  assert.ok(Math.abs(ant2.err + 4) < 1e-6);
  assert.ok(ver2.mul > 1 / pace.rel[3][5] + 0.01, "behind: faster than the open loop");
  assert.ok(ant2.mul < 1 / pace.rel[12][5] - 0.005, "ahead: slower than the open loop");
  assert.ok(Math.abs(cars.find((c) => c.code === "VER").skill - base * ver2.mul) < 1e-3, "skill is base x multiplier (status rounds mul)");
  assert.ok(cars.find((c) => c.code === "LEC").skill === 0.95, "the player's skill is never touched");
  assert.ok(!calls.some((c) => c[0] === "hold"), "no flag before lap 31");
});

test("safety-car windows fly on the leader's lap and hand back at the window's end", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams);
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60);
  G.state = "race";
  const leader = cars.find((c) => c.code === "LEC");
  G.ranked = [leader].concat(cars.filter((c) => c !== leader));
  const holds = () => calls.filter((c) => c[0] === "hold").map((c) => [c[1], c[2] || ""]);
  leader.lap = 30; rr.update(1 / 60);
  assert.deepEqual(holds(), []);
  leader.lap = 31; rr.update(1 / 60);
  assert.deepEqual(holds(), [[3, "SAFETY CAR"]]);
  leader.lap = 33; rr.update(1 / 60); rr.update(1 / 60);
  assert.equal(holds().length, 1, "held, not re-raised every frame");
  leader.lap = 36; rr.update(1 / 60);
  assert.equal(holds().length, 1, "the second window starts as the first ends: one continuous hold");
  leader.lap = 39; rr.update(1 / 60);
  assert.deepEqual(holds(), [[3, "SAFETY CAR"], [0, ""]]);
  // A condensed race keeps the windows in proportion.
  rr.stop();
  rr.stage(script, { seat: "RUS", laps: 10 });
  G.state = "count"; rr.update(1 / 60); G.state = "race";
  calls.length = 0;
  leader.lap = 5; rr.update(1 / 60); assert.deepEqual(holds(), []);
  leader.lap = 6; rr.update(1 / 60); assert.deepEqual(holds(), [[3, "SAFETY CAR"]]);
  leader.lap = 8; rr.update(1 / 60); assert.deepEqual(holds(), [[3, "SAFETY CAR"], [0, ""]]);
  // Leaving the race releases a flag still held.
  leader.lap = 6; rr.update(1 / 60);
  G.state = "results"; rr.update(1 / 60);
  assert.deepEqual(holds().slice(-1), [[0, ""]]);
  // A red flag fires once, through the one-shot path.
  const red = { ...script, cautions: [{ level: 4, from: 3, to: 3, cause: "RED FLAG" }] };
  rr.stop(); rr.stage(red, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60); G.state = "race"; calls.length = 0;
  leader.lap = 3; rr.update(1 / 60); rr.update(1 / 60);
  assert.deepEqual(host(calls.filter((c) => c[0] === "apply")), [["apply", 4]]);
});

test("a JUMP IN never flies a caution that ended before the joining lap, and flies the one it lands in, at every distance", () => {
  const { R, script, Teams } = load();
  const red = { ...script, cautions: [{ level: 4, from: 34, to: 34, cause: "RED FLAG" }] };
  const flags = (src, startLap, laps) => {
    const { G, calls } = makeG(Teams, makeCars(Teams, "ferrari:0"));
    const rr = R.create(G);
    rr.stage(src, { seat: "LEC", startLap, laps });
    G.state = "count"; rr.update(1 / 60); G.state = "race"; rr.update(1 / 60); rr.update(1 / 60);
    return host(calls.filter((c) => c[0] === "hold" || c[0] === "apply").map((c) => [c[0], c[1]]));
  };
  for (const laps of [5, 10, 25, 51]) {
    assert.deepEqual(flags(script, 40, laps), [], "the safety car came in on lap 38: joining lap 40 over " + laps);
    assert.deepEqual(flags(red, 36, laps), [], "the red flag was on lap 34: joining lap 36 over " + laps);
    for (const lap of [31, 35, 38]) assert.deepEqual(flags(script, lap, laps), [["hold", 3]], "joining lap " + lap + " over " + laps);
    assert.deepEqual(flags(red, 34, laps), [["apply", 4]], "joining on the red-flag lap over " + laps);
  }
});

test("a JUMP IN holds a later caution that shares the join sim lap until the next sim lap", () => {
  const { R, script, Teams, ctx } = load();
  vm.runInContext("var RealReplay = { create: () => null, fmtLap: (t) => String(t) };", ctx);   // tickFeed reads RealReplay.fmtLap when the leader reaches the fastest-lap window
  const red = { ...script, cautions: [{ level: 4, from: 42, to: 42, cause: "RED FLAG" }] };
  const flags = (src, startLap, laps) => {
    const cars = makeCars(Teams, "ferrari:0");
    const { G, calls } = makeG(Teams, cars);
    const rr = R.create(G);
    rr.stage(src, { seat: "LEC", startLap, laps });
    G.state = "count"; rr.update(1 / 60); G.state = "race"; rr.update(1 / 60); rr.update(1 / 60);
    return { G, rr, cars, calls, atJoin: host(calls.filter((c) => c[0] === "hold" || c[0] === "apply").map((c) => [c[0], c[1]])) };
  };
  const held = flags(red, 40, 5);
  assert.deepEqual(held.atJoin, [], "join lap 40 of 51 over 5 laps: the red flag on lap 42 does not fly at the join");
  for (const c of held.cars) if (!c.retired) c.lap = 5;
  held.rr.update(1 / 60);
  assert.deepEqual(host(held.calls.filter((c) => c[0] === "hold" || c[0] === "apply").map((c) => [c[0], c[1]])), [["apply", 4]], "the delayed red flag flies on the next sim lap");
  const running = { ...script, cautions: [{ level: 4, from: 40, to: 42, cause: "RED FLAG" }] };
  assert.deepEqual(flags(running, 40, 5).atJoin, [["apply", 4]], "a red already running at the join still applies at once");
  const last = { ...script, cautions: [{ level: 4, from: 48, to: 48, cause: "RED FLAG" }] };
  const onLast = flags(last, 46, 5);
  assert.deepEqual(onLast.atJoin, [], "joining the last sim lap: a later red on that sim lap does not fly");
  onLast.rr.update(1 / 60);
  assert.deepEqual(host(onLast.calls.filter((c) => c[0] === "hold" || c[0] === "apply").map((c) => [c[0], c[1]])), [], "on the last sim lap the delayed caution never flies");
  assert.deepEqual(flags(red, 40, 51).atJoin, [], "at 51 laps, join 40 with a red on 42 still flies no caution at the join");
  assert.deepEqual(flags(red, 42, 51).atJoin, [["apply", 4]], "at 51 laps, joining on the red-flag lap still flies it");
});

test("joining the last lap, a finisher two laps down shows the whole laps down at the join", () => {
  const { R, script } = load();
  const s = host(script), per = s.drivers.find((d) => d.code === "PER");
  per.dnf = per.dsq = per.dns = false; per.lapsDone = 48; for (let i = 48; i < 51; i++) per.laps[i] = null;
  const read = R.situation(s, 51, "PER");
  assert.equal(read.you.running, true, "two laps down is still running on the last lap");
  assert.equal(read.you.gap.lapsDown, 2, "leader has completed 50, the car 48: two whole laps down at the join");
  assert.ok(read.you.pos > 1, "two laps down is not the leader");
});

test("a lapped finisher's row ends at its own last lap for the board, and runs on for the sim", () => {
  const { R, script } = load();
  const s = host(script), per = s.drivers.find((d) => d.code === "PER");
  per.dnf = per.dsq = per.dns = false; per.lapsDone = 48; for (let i = 48; i < 51; i++) per.laps[i] = null;
  assert.equal(R.cumTable(s)[per.num].length, 49);
  assert.equal(R.cumTable(s, true)[per.num].length, 52);
  assert.equal(R.fieldAt(s, 51).by[per.num].retired, false);
  const read = R.situation(s, 51, "PER");
  assert.equal(read.you.running, true, "three laps down is still running on the last lap");
  assert.ok(!read.out.some((d) => d.code === "PER"), "and is not listed as out");
});

test("fieldAt(): the race as it stood at the start of a lap — who was where, on what, and who was already out", () => {
  const { R, script } = load();
  assert.equal(R.fieldAt(script, 1), null, "lap 1 is the grid");
  const at = R.fieldAt(script, 31);
  const cum = R.cumTable(script);
  assert.equal(at.lap, 31);
  assert.ok(Math.abs(at.t0 - Math.min(...script.drivers.filter((d) => cum[d.num].length > 30).map((d) => cum[d.num][30]))) < 1e-9, "t0 is the leader's crossing that completes lap 30");
  const rus = at.by[63];
  assert.equal(rus.lap, 31); assert.equal(rus.frac, 0, "the leader is on the line"); assert.equal(rus.retired, false);
  assert.equal(rus.compound, "medium"); assert.equal(rus.age, 30 + script.drivers.find((d) => d.num === 63).stints[0].age, "30 laps run plus the set's age when it was fitted"); assert.equal(rus.stint, 0);
  const str = at.by[18];
  assert.equal(str.retired, true, "Stroll stopped on lap 8");
  const alo = at.by[14];
  assert.equal(alo.retired, true, "Alonso stopped on lap 21");
  // Everyone still running is somewhere inside the lap they were on, by TIME.
  for (const d of script.drivers) {
    const a = at.by[d.num];
    if (a.retired) continue;
    assert.ok(a.lap >= 1 && a.lap <= 31, d.code + " lap " + a.lap);
    assert.ok(a.frac >= 0 && a.frac <= 0.98, d.code + " frac " + a.frac);
    if (a.frac < 0.98) assert.ok(Math.abs(a.into - a.frac * d.laps[a.lap - 1]) < 1e-6, d.code + " time into the lap");
    else assert.ok(a.into >= 0.98 * d.laps[a.lap - 1], d.code + " is clamped at 0.98 only when it is at least that far in");
  }
  // A lapped car is a lap down at t0.
  // (the leader starts lap 31; everyone else is still finishing 30, which is not lapped)
  const lapsDown = script.drivers.filter((d) => !at.by[d.num].retired && at.by[d.num].lap < 30).map((d) => d.code);
  assert.deepEqual(lapsDown, ["BOT"], "Bottas is the one car a lap down when the leader starts lap 31");
  assert.equal(at.by[77].lap, 29);
  assert.ok(script.drivers.every((d) => at.by[d.num].retired || at.by[d.num].lap <= 31), "nobody is ahead of the leader");
  // A set that came into the race used carries its quali age.
  const aged = { ...script, drivers: [{ ...script.drivers[0], stints: [{ c: "SOFT", from: 1, to: 51, age: 3 }] }] };
  assert.equal(R.fieldAt(aged, 5).by[63].age, 7, "4 laps run plus 3 laps old at the start");
});

test("fieldAt keeps published trace time separate from the filled pace clock", () => {
  const { R } = load();
  const driver = { num: 1, laps: [null, 100, 100], lapStart: [0, 120, 220], lapsDone: 3, stints: [] };
  const script = { laps: 3, drivers: [driver] };
  const at = R.fieldAt(script, 3);
  assert.equal(at.t0, 200, "the untimed opening lap still uses the pace fallback");
  assert.equal(at.traceT0, 220, "positions use the published start of lap 3");
  const later = { ...driver, num: 2, lapStart: [0, 125, 225] };
  const retired = { ...driver, num: 3, dnf: true, lapsDone: 1, laps: [100], lapStart: [0, 100, 1] };
  const dns = { ...driver, num: 4, dns: true, lapStart: [0, 0, 0] };
  assert.equal(R.fieldAt({ laps: 3, drivers: [later, retired, dns, driver] }, 3).traceT0, 220,
    "the earliest running driver's published start wins, independent of roster order");
  for (const published of [null, undefined, -1, NaN, Infinity, "220"]) {
    assert.equal(R.fieldAt({ ...script, drivers: [{ ...driver, lapStart: [0, 120, published] }] }, 3).traceT0, 200,
      "missing or malformed published starts fall back to the synthetic clock: " + published);
  }
  for (const lapStart of [undefined, null, { 2: 220 }]) {
    assert.equal(R.fieldAt({ ...script, drivers: [{ ...driver, lapStart }] }, 3).traceT0, 200);
  }
  assert.equal(R.fieldAt({ ...script, drivers: [{ ...driver, lapStart: [null, null, 0] }] }, 3).traceT0, 0,
    "a published zero is a valid lights-out timestamp");
});

test("a mid-race jump-in drops every car where it was, on its set, with the clock and the reference seeded", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", startLap: 31 });
  assert.equal(G.raceWeather, "dry", "no rain flags: the race's one weather");
  G.state = "count"; rr.update(1 / 60);
  // A ROLLING start: the field is dropped in on the countdown frame and the race goes green at once.
  assert.equal(rr.status().placed, true, "the drop happens on the countdown frame");
  assert.equal(G.state, "race", "green at once: no gantry over a standing grid");
  assert.ok(calls.some((c) => c[0] === "goRolling"));
  const st = rr.status();
  assert.equal(st.startLap, 31);
  const at = R.fieldAt(script, 31);
  const K0 = 140 / R.paceTable(script).best;
  assert.ok(Math.abs(st.K - K0) < 1e-4, "K seeded from the model's reference lap over the race's best clean lap");
  assert.ok(Math.abs(G.raceT - K0 * at.t0) < 1e-6, "the race clock stands at the jump instant");
  const by = (code) => cars.find((c) => c.code === code);
  assert.equal(by("RUS").lap, 31); assert.equal(by("RUS").s, 0);
  assert.ok(Math.abs(by("RUS").prog - 30 * 6000) < 1e-6);
  assert.ok(Math.abs(by("RUS").totalT - K0 * at.t0) < 1e-6);
  assert.equal(by("RUS").speed, 80, "FULL speed: a straight ring ahead, so the AI's drop-in speed is vTop itself");
  assert.equal(by("RUS").tyre.cls, "medium");
  assert.ok(by("RUS").tyreWear > 0.5, "a 30-lap-old medium is well worn: " + by("RUS").tyreWear);
  assert.ok(by("RUS").tyreWear <= 0.9);
  assert.equal(by("RUS").pitStops, 0);
  assert.equal(by("LEC").lap, at.by[16].lap, "the player is dropped in too, on the lap he was really on (30: Russell had just lapped him onto it)");
  assert.equal(at.by[16].lap, 30);
  assert.ok(by("LEC").tyre.cls === "soft");
  // Stroll (out on lap 8) and Alonso (out on lap 21) are parked at the wall, quietly.
  assert.equal(by("STR").retired, true); assert.equal(by("STR").speed, 0); assert.equal(by("STR").dnf, "mechanical", "the script's neutral cause (#10507)");
  assert.equal(by("ALO").retired, true);
  assert.ok(!calls.some((c) => c[0] === "announce" && /RETIREMENT/.test(c[1])), "no retirement broadcast for cars that were already out");
  assert.ok(calls.some((c) => c[0] === "announce" && /LAP 31/.test(c[1])), "the banner names the lap");
  assert.ok(calls.some((c) => c[0] === "refreshHud"));
  // A car running at t0 sits inside the lap it was on, by time.
  const sai = by("SAI"); const a = at.by[55];
  assert.equal(sai.lap, a.lap);
  assert.ok(Math.abs(sai.s - a.frac * 6000) < 1e-6);
  // The safety car deployed on lap 31 is held from the first race frame.
  rr.update(1 / 60);
  assert.deepEqual(calls.filter((c) => c[0] === "hold").map((c) => [c[1], c[2]]), [[3, "SAFETY CAR"]]);
  // Condensed: the same jump lands on the proportional sim lap.
  rr.stop();
  rr.stage(script, { seat: "LEC", startLap: 31, laps: 10 });
  G.state = "count"; rr.update(1 / 60); G.state = "race"; rr.update(1 / 60);
  assert.equal(by("RUS").lap, 6);
  assert.ok(Math.abs(by("RUS").prog - 5 * 6000) < 1e-6);
});

test("the gain is per sim lap at a condensed distance, and a red-flag lap rewind is followed, not measured", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", laps: 10 });
  G.state = "count"; rr.update(1 / 60); G.state = "race";
  const cum = R.cumTable(script), pace = R.paceTable(script);
  const numOf = (c) => script.drivers.find((d) => d.code === c.code).num;
  const K0 = 1.4 / 5.1;   // a tenth-distance race: sim time per real time is compressed by the lap ratio
  const cross = (lap, tweak = {}) => {
    const order = cars.filter((c) => !c.human && cum[numOf(c)].length > R.realLapFor(lap, 10, 51)).sort((a, b) => cum[numOf(a)][R.realLapFor(lap, 10, 51)] - cum[numOf(b)][R.realLapFor(lap, 10, 51)]);
    for (const c of order) { const rl = R.realLapFor(lap, 10, 51); c.lap = lap + 1; c.totalT = K0 * cum[numOf(c)][rl] + (tweak[c.code] || 0); rr.update(1 / 60); }
  };
  cross(1); cross(2); cross(3, { VER: 3 });
  const ver = rr.status().cars.find((c) => c.code === "VER");
  assert.ok(Math.abs(ver.err - 3) < 1e-6);
  // Three seconds behind on a ~140 s sim lap is a ~1.3 % push, not the 13 % a compressed-time lap would give.
  const rl = R.realLapFor(3, 10, 51);
  const lapS = K0 * pace.ref[rl] * 51 / 10;
  const expected = R.paceMul(3, lapS, pace.rel[3][R.realLapFor(4, 10, 51)] || 1);
  assert.ok(Math.abs(ver.mul - expected) < 1e-4, ver.mul + " vs " + expected);
  assert.ok(ver.mul < 1.03, "a small correction: " + ver.mul);
  // Red flag: the lap counters go back one; the director follows without re-measuring.
  const before = rr.status().K;
  for (const c of cars) if (!c.human) c.lap -= 1;
  rr.update(1 / 60);
  assert.equal(rr.status().K, before, "K is not re-pinned on a rewound lap");
  assert.equal(rr.status().cars.find((c) => c.code === "VER").lap, 3);
});

test("rain in the real race turns the sky here: the start lap's weather, then an arc when it starts or stops", () => {
  const { R, script, Teams } = load();
  const wet = { ...script, rain: new Array(52).fill(false) };
  for (let n = 20; n <= 30; n++) wet.rain[n] = true;
  const cars = makeCars(Teams);
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(wet, { seat: "RUS" });
  assert.equal(G.raceWeather, "dry", "dry at the start");
  rr.stop();
  rr.stage(wet, { seat: "RUS", startLap: 25 });
  assert.equal(G.raceWeather, "rain", "raining at lap 25");
  rr.stop();
  rr.stage(wet, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60); G.state = "race";
  const leader = cars.find((c) => c.code === "RUS");
  const arcs = () => calls.filter((c) => c[0] === "arc").map((c) => c.slice(1, 3));
  leader.lap = 10; rr.update(1 / 60);
  assert.deepEqual(arcs(), []);
  leader.lap = 20; G.raceWeather = "dry"; rr.update(1 / 60);
  assert.deepEqual(arcs(), [["dry", "rain"]]);
  leader.lap = 25; rr.update(1 / 60);
  assert.equal(arcs().length, 1, "one arc per change");
  leader.lap = 31; G.raceWeather = "rain"; rr.update(1 / 60);
  assert.deepEqual(arcs(), [["dry", "rain"], ["rain", "dry"]]);
});

// The script turns back BEFORE the sky does: early in a dry→rain arc
// raceWeather still reads "dry", so comparing against it ignored the switch
// back and the storm arrived anyway. The arc's destination is what counts.
test("rain that stops before the arc has turned the sky re-targets the arc back to dry", () => {
  const { R, script, Teams } = load();
  const wet = { ...script, rain: new Array(52).fill(false) };
  wet.rain[20] = true;   // one wet lap
  const cars = makeCars(Teams);
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(wet, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60); G.state = "race";
  const leader = cars.find((c) => c.code === "RUS");
  const arcs = () => calls.filter((c) => c[0] === "arc").map((c) => c.slice(1, 3));
  leader.lap = 20; G.raceWeather = "dry"; rr.update(1 / 60);
  assert.deepEqual(arcs(), [["dry", "rain"]]);
  G.weatherArc = { from: "dry", to: "rain", t: 5, dur: 60 };   // the arc is live, the sky still "dry"
  leader.lap = 21; rr.update(1 / 60);
  assert.deepEqual(arcs(), [["dry", "rain"], ["dry", "dry"]], "the switch back reaches WeatherArc as a re-target");
});

test("a JUMP IN keeps the join lap's weather until the sim lap advances", () => {
  const { R, script, Teams, ctx } = load();
  vm.runInContext("var RealReplay = { create: () => null, fmtLap: (t) => String(t) };", ctx);   // tickFeed reads RealReplay.fmtLap when the leader reaches the fastest-lap window
  const join = (src, startLap, laps) => {
    const cars = makeCars(Teams);
    const { G, calls } = makeG(Teams, cars);
    const rr = R.create(G);
    rr.stage(src, { seat: "RUS", startLap, laps });
    G.state = "count"; rr.update(1 / 60); G.state = "race"; rr.update(1 / 60); rr.update(1 / 60);
    return { G, rr, cars, calls, arcs: () => calls.filter((c) => c[0] === "arc").map((c) => c.slice(1, 3)) };
  };
  const rainFrom41 = { ...script, rain: new Array(52).fill(false) };
  for (let n = 41; n <= 51; n++) rainFrom41.rain[n] = true;
  const dryJoin = join(rainFrom41, 40, 5);
  assert.equal(dryJoin.G.raceWeather, "dry", "join lap 40 is still dry");
  assert.deepEqual(dryJoin.arcs(), [], "5 laps, join 40, rain from 41: dry at the join");
  for (const c of dryJoin.cars) if (!c.retired) c.lap = 5;
  dryJoin.rr.update(1 / 60);
  assert.deepEqual(dryJoin.arcs(), [["dry", "rain"]], "once the sim lap advances, the rain that started after the join turns the sky");
  const rainUntil43 = { ...script, rain: new Array(52).fill(false) };
  for (let n = 1; n <= 43; n++) rainUntil43.rain[n] = true;
  const afterRain = join(rainUntil43, 44, 5);
  assert.equal(afterRain.G.raceWeather, "dry", "join lap 44 is dry after the rain ended on 43");
  assert.deepEqual(afterRain.arcs(), [], "join 44, rain over on 43: stays dry");
});

test("the review's fixes: a filled cum row, a DSQ that saw the flag, the kept stops, the fuel lap, a done window, one stint log", () => {
  const { R, script, Teams } = load();
  // cumTable fills an untimed mid-race lap of a finisher with the field median and runs to the flag.
  const odd = host(script);
  const rus = odd.drivers.find((d) => d.num === 63);
  rus.laps[19] = null;   // lap 20 untimed (a red-flag lap, say)
  const cum = R.cumTable(odd), ref = R.paceTable(odd).ref;
  assert.equal(cum[63].length, 52, "the row still reaches the flag");
  assert.ok(Math.abs((cum[63][20] - cum[63][19]) - ref[20]) < 1e-9, "the gap is the field's lap-20 median");
  assert.equal(R.fieldAt(odd, 31).by[63].retired, false, "an untimed lap is not a retirement");
  // A driver classified with every lap but disqualified never retires by distance; Stroll still does on lap 8.
  const dsq = { ...rus, dnf: true, dsq: true, pos: null, lapsDone: 51 };
  assert.equal(R.dnfAtFor(dsq, 51), null);
  assert.ok(Math.abs(R.dnfAtFor(odd.drivers.find((d) => d.num === 18), 51) - 7.5 / 51) < 1e-9);
  // Kept stops, the fuel lap and the stint log at a condensed mid-race drop-in.
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  // A fit that keeps the stint log, as TyreModel.fit does: the log is what
  // SportingRegs judges at the flag.
  const fit0 = G.tyres.fit;
  G.tyres.fit = (c, rec) => { fit0(c, rec); (c.tyreLog || (c.tyreLog = [])).push({ code: rec.cls[0].toUpperCase(), id: rec.cls, lap0: c.lap || 0, lap1: null }); c.tyreWearF = 0; c.tyreWearR = 0; };
  rr.stage(script, { seat: "LEC", startLap: 40, laps: 10 });   // Russell's stops at real 31 and 36 both land on sim lap 6..7 -> one kept
  G.state = "count"; rr.update(1 / 60); G.state = "race"; rr.update(1 / 60);
  const by = (code) => cars.find((c) => c.code === code);
  // THE SETS ALREADY RUN survive the drop: the log was trimmed to the current
  // set, and a car that had really run two dry compounds was disqualified.
  const russell = by("RUS");
  assert.deepEqual(host(russell.tyreLog.map((e) => e.code)), ["M", "S", "S"], JSON.stringify(host(russell.tyreLog)));
  assert.equal(russell.tyreLog.at(-1).lap1, null, "the set on the car is the open stint");
  // …and a worn set is worn on BOTH axles: zeroed per-axle wear cancelled the
  // whole grip loss through axleSplit.
  assert.ok(russell.tyreWear > 0 && russell.tyreWearF === russell.tyreWear && russell.tyreWearR === russell.tyreWear,
    `axles ${russell.tyreWearF}/${russell.tyreWearR} vs ${russell.tyreWear}`);
  const plan = by("RUS").pitPlan;
  assert.equal(plan.lapsAt.length, 2, JSON.stringify(host(plan.lapsAt)));
  assert.equal(by("RUS").lap, 8);
  assert.equal(by("RUS").pitStops, plan.lapsAt.filter((l) => l < 8).length, "the stops made are the KEPT stops before this lap, not the real stint index");
  assert.equal(by("RUS").fuelLap, 8, "eight crossings driven: the tank is seven laps down (fuelFrac reads crossings)");
  assert.equal(by("RUS").tyreStints, by("RUS").pitStops + 1);
  // A retiree parked at the jump sits on the lap it stopped on, so retirements classify in order.
  assert.equal(by("STR").retired, true); assert.equal(by("STR").lap, R.simLapFor(8, 10, 51));
  assert.ok(by("STR").prog > 0);
  assert.ok(by("ALO").prog > by("STR").prog, "Alonso (lap 21) stopped after Stroll (lap 8)");
  // A window the race has left is done: a red-flag rewind of the lap counter never re-raises it.
  const wins = R.cautionsFor(script, 51);
  assert.equal(wins[0].done, false);
});

test("a condensed jump-in credits the last available stop when its retained compound was fitted", () => {
  const { R, script, Teams } = load();
  const driver = script.drivers.find(d => d.code === "LAW");
  // Both late stops map to the last possible in-lap (4 of 5).
  const jump = (startLap, final) => {
    driver.stints = [{ c: "SOFT", from: 1, to: 40, age: 0 }, { c: "MEDIUM", from: 41, to: 46, age: 0 },
      { c: final, from: 47, to: 51, age: 0 }];
    const cars = makeCars(Teams, "ferrari:0");
    const { G } = makeG(Teams, cars);
    const rr = R.create(G);
    rr.stage(script, { seat: "LEC", startLap, laps: 5 });
    G.state = "count"; rr.update(1 / 60);
    return cars.find(c => c.code === "LAW");
  };
  const before = jump(43, "HARD");
  assert.equal(before.tyre.cls, "medium");
  assert.deepEqual(host(before.pitPlan.lapsAt), [4]);
  assert.equal(before.pitStops, 0, "the hard tyre is still owed");
  assert.equal(before.pitPlan.seq[before.pitStops + 1], "hard");
  const after = jump(49, "HARD");
  assert.equal(after.tyre.cls, "hard");
  assert.equal(after.pitStops, 1);
  assert.equal(jump(43, "MEDIUM").pitStops, 1, "a later identical compound does not reopen the stop");
});

// #10849: a condensed jump-in whose real stop was made before the jump lap but
// mapped (rounded, slid to prev+1) onto the jump lap or later. The refit put the
// car on its post-stop set while pitStops still owed that stop, so it boxed on
// lap one for the same compound. Baku, 10 laps, jump at 22: Sainz's real stop
// lands on sim lap 4, the lap he is dropped onto.
test("a condensed jump-in never owes a stop the car's set says it made (#10849)", () => {
  const { R, script, Teams } = load();
  // Owed in error: the car wears the NEXT stop's set (where it differs from the current one) with
  // that stop due, or the next stop it owes is one whose real stint had already begun at the jump.
  // A same-compound pair (RUS M→S→S) due this lap is a real stop still ahead, not a repeat.
  const owed = (cars, startLap) => cars.filter((c) => {
    const p = c.pitPlan, k = c.pitStops;
    if (c.human || c.retired || !c.tyre || !p || !p.seq || !(p.lapsAt[k] <= c.lap)) return false;
    const twin = c.tyre.cls === p.seq[k + 1] && p.seq[k + 1] !== p.seq[k];
    const begun = Array.isArray(p.realFrom) && p.realFrom[k] <= R.fieldAt(script, startLap).by[script.drivers.find((d) => d.code === c.code).num].lap;
    return twin || begun;
  }).map((c) => `${c.code} lap ${c.lap} stops ${c.pitStops} lapsAt ${JSON.stringify(host(c.pitPlan.lapsAt))} ${c.tyre.cls}`);
  const jump = (startLap, laps) => {
    const cars = makeCars(Teams, "ferrari:0");
    const { G } = makeG(Teams, cars);
    const rr = R.create(G);
    rr.stage(script, { seat: "LEC", startLap, laps });
    G.state = "count"; rr.update(1 / 60);
    return cars;
  };
  const cars = jump(22, 10);
  const sai = cars.find((c) => c.code === "SAI");
  assert.equal(sai.lap, 4);
  assert.deepEqual(host(sai.pitPlan.lapsAt), [4, 6, 7]);
  assert.equal(sai.tyre.cls, "soft", "on the set of his first real stop");
  assert.equal(sai.pitStops, 1, "that stop is made: the next one he owes is lap 6");
  assert.equal(sai.tyreStints, sai.pitStops + 1);
  assert.deepEqual(owed(cars, 22), []);
  // The issue's sweep: every jump lap at every condensed distance it named, 0 cases.
  const bad = [];
  for (const laps of [5, 8, 10, 15, 20, 25]) for (let at = 2; at <= 50; at++) for (const row of owed(jump(at, laps), at)) bad.push(`laps ${laps} at ${at}: ${row}`);
  assert.deepEqual(bad, []);
});

// #10507: the script carries no retirement cause, so one scripted DNF gets ONE cause whether it is
// driven (arm's dnfWhy → retireCar, parkCar on a jump) or WATCHED (real-replay retires it as "dnf"
// with no dnfWhy; race-radio's "out" line reads RaceRadio.outWhy). Both read "mechanical".
function loadRadio() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Map, Set, String, RegExp, Float64Array, Int32Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/race/sporting-regs.js", "js/audio/radio-voice.js", "js/race/radio-lines.js", "js/race/race-facts.js", "js/race/race-control.js", "js/race/race-radio.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { RL: vm.runInContext("RadioLines", ctx), RR: vm.runInContext("RaceRadio", ctx) };
}
test("#10507: a scripted DNF has the same cause driven and in WATCH", () => {
  const { R, script, Teams } = load();
  const odd = host(script);
  const rus = odd.drivers.find((d) => d.num === 63);
  rus.dnf = true; rus.dsq = false; rus.dns = false; rus.pos = null; rus.lapsDone = Math.floor(odd.laps / 2);
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(odd, { seat: "LEC" });
  G.state = "count"; rr.update(1 / 60);
  const driven = cars.find((c) => c.code === "RUS");
  assert.ok(driven.dnfAt > 0 && driven.dnfAt < 1, "a mid-race retirement is planned: " + driven.dnfAt);
  assert.equal(driven.dnfWhy, "mechanical");
  const { RL, RR } = loadRadio();
  const watched = { code: "RUS", retired: true, dnf: "dnf", dnfWhy: null };   // real-replay.js: CarFields.retire(c, "dnf")
  assert.equal(RR.outWhy(driven), RR.outWhy(watched), "one cause in both modes");
  assert.equal(RL.why(RR.outWhy(driven)), RL.why(driven.dnfWhy), "the WATCH line says what the driven race said");
});

// #3287: a script DSQ that saw the flag must get c.dsq (like watch mode), and
// driven endRace must take the published-classification path (status().watch)
// so SportingRegs.applyCompoundRule cannot wipe those markers. This unit half
// pins the director's side (arm's marker, the status flip for the wrapped call);
// the classification itself is game.js's, run for real in the VM tests below.
test("arm marks a DSQ finisher with c.dsq; the wrapped endRace call reads published classification", () => {
  const { R, script, Teams } = load();
  const odd = host(script);
  const rus = odd.drivers.find((d) => d.num === 63);
  rus.dnf = true; rus.dsq = true; rus.dns = false; rus.pos = null; rus.lapsDone = odd.laps;
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  let during = null, car = null, rr = null;
  G.endRace = function () { const st = rr.status(); during = { watch: !!st.watch, isWatch: rr.isWatch() }; };   // a spy: reads, decides nothing
  rr = R.create(G);
  rr.stage(odd, { seat: "LEC" });
  G.state = "count"; rr.update(1 / 60);
  car = cars.find((c) => c.code === "RUS");
  assert.ok(car, "Russell is on the field");
  assert.equal(car.dsq, "real race classification", "arm sets the watch-mode DSQ reason");
  assert.equal(car.dnfAt, null, "a flag-to-flag DSQ never retires by distance");
  assert.equal(car.dnfWhy, null, "not an accident retirement");
  assert.equal(rr.status().watch, false, "driven race is not WATCH while racing");
  assert.equal(rr.isWatch(), false);
  G.endRace();
  assert.equal(during.watch, true, "endRace sees published classification");
  assert.equal(during.isWatch, false, "isWatch() stays false (audio/camera gates)");
  assert.ok(!cars.find((c) => c.code === "LEC").dsq, "the seat car is not a script DSQ");
  rr.stop();
  during = null;
  G.endRace();
  assert.equal(during.watch, false, "after stop the wrap is gone: endRace no longer forces the watch path");
});

const winnerStarts = (script) => script.drivers.find((d) => d.pos === 1).lapStart;   // RealReplay.lapStarts with no gaps to fill

test("a replay that does not start exits a staged highlights reel to the menu", () => {
  const { R, script, Teams, ctx } = load();
  ctx.RealReplay = { lapStarts: winnerStarts, create: () => ({ start: () => false, stop() {}, tick() {}, status: () => null, owns: () => false }) };
  const { G, calls } = makeG(Teams, makeCars(Teams, "ferrari:0"));
  const rr = R.create(G);
  G.quitToMenu = (then) => { G.state = "menu"; rr.stop(); then(); };
  assert.equal(rr.stage(script, { seat: "LEC", watch: true }), null, "missing positions refuse WATCH at staging");
  assert.equal(rr.status().active, false);
  assert.ok(rr.stage(script, { seat: "LEC", watch: true, reel: true, traces: {} }), "staged as a WATCH");
  G.state = "count"; rr.update(1 / 60);
  assert.equal(G.state, "menu");
  assert.equal(rr.status().active, false);
  assert.ok(calls.some(([kind, message]) => kind === "announce" && /REPLAY UNAVAILABLE/.test(message)));
});

// THE REAL endRace (js/game.js) in a DRIVEN (non-watch) real race on the real
// Baku build: the script's DSQ survives classification and is placed last.
async function drivenDsqRace() {
  const g = await createGame({ track: "baku", carMeshes: false });
  const { G } = g;
  G.daily.stop(); G.timeTrial = false; G.practice = false;
  evalRealRace(g.ctx);
  const Script = vm.runInContext("DataRealRaceScript", g.ctx), Teams = vm.runInContext("Teams", g.ctx);
  const Tracks = vm.runInContext("Tracks", g.ctx), Real = vm.runInContext("RealRace", g.ctx);
  const script = Script.build(host(FIXTURE), (name) => Teams.LIST.find((t) => t.name === name) || null, Tracks.LIST);
  const rus = script.drivers.find((d) => d.num === 63);
  rus.dnf = true; rus.dsq = true; rus.dns = false; rus.pos = null; rus.lapsDone = script.laps;
  Real.launch(script, { seat: "LEC", laps: 3 });
  await g.settle(() => G.track?.def?.id === "baku" && ["count", "race"].includes(G.state), 8000);
  g.step(2);   // the countdown frame arms the director
  const car = G.cars.find((c) => c.code === "RUS");
  assert.ok(car, "Russell is on the field");
  assert.equal(car.dsq, "real race classification", "arm set the script DSQ");
  assert.equal(Real.status().watch, false, "a driven race, not WATCH");
  assert.equal(Real.isWatch(), false);
  g.apex.go(); g.step(60);
  return { g, G, car };
}
function assertDsqKept(g, G, car) {
  assert.equal(G.state, "results");
  assert.equal(car.dsq, "real race classification", "the published DSQ survives game.js endRace");
  assert.equal(car.finPos, G.cars.length, "the DSQ is classified last");
  assert.ok(g.sandbox.Log.records({ ns: "game" }).some((r) => r.msg === "DSQ car=RUS why=real race classification"), "endRace logged the DSQ");
}

test("a driven real race: game.js endRace (the façade call) keeps the script DSQ, classified last", async () => {
  const { g, G, car } = await drivenDsqRace();
  try {
    G.endRace();
    assertDsqKept(g, G, car);
  } finally { g.close(); }
});

// REAL BUG (W29 audit, 2026-11-10): RealRace's #3287 preserve wraps G.endRace,
// but game.js ends a driven race through its LOCAL endRace() (the natural flag
// at the results countdown, skipToResults), never through the façade — so
// status().watch reads false, SportingRegs.applyCompoundRule deletes every
// c.dsq, and the script DSQ is classified as a runner. Fixed in #5268 (both call G.endRace()).
test("a driven real race: SKIP after the player retires (game.js's own endRace, not the façade) keeps the script DSQ too", async () => {
  const { g, G, car } = await drivenDsqRace();
  try {
    g.apex.retire(null);   // the only human retires: the post-finish wait opens SKIP
    g.step(2);
    G.els.pausebtn.onclick();
    const skip = g.sandbox.document.getElementById("pm-skip-results");
    assert.equal(skip.hidden, false, "a retired solo driver can settle the remaining field");
    skip.onclick();   // skipToResults() → endRace(): the local call, not G.endRace
    assertDsqKept(g, G, car);
  } finally { g.close(); }
});

test("a JUMP IN records the clock it seeded, so the race's hard cap counts from the join (RaceControl.finishDelay)", () => {
  // PR #402 audit: place() seeds raceT to the real race's time at the join
  // lap; the 360 s/lap cap read that as time raced and ended a short race at once.
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  assert.equal(rr.raceT0(), 0, "no jump-in: the clock starts at zero");
  rr.stage(script, { seat: "LEC", startLap: 40, laps: 3 });
  G.state = "count"; rr.update(1 / 60);
  const K0 = 140 / R.paceTable(script).best, at = R.fieldAt(script, 40);
  assert.ok(Math.abs(rr.raceT0() - K0 * at.t0) < 1e-6, "the origin is the seeded jump instant");
  assert.ok(rr.raceT0() > 360 * 3, "…which alone is past a 3-lap race's hard cap: " + rr.raceT0().toFixed(0));
  rr.stop();
  assert.equal(rr.raceT0(), 0, "stop() clears it for the next race");
  rr.stage(script, { seat: "LEC" });
  G.state = "count"; rr.update(1 / 60);
  assert.equal(rr.raceT0(), 0, "a race from the grid has no origin to subtract");
});

test("a RESTART from the results puts the start lap's weather back before the grid", () => {
  const { R, script, Teams } = load();
  const wet = { ...script, rain: new Array(52).fill(false) };
  for (let n = 20; n <= 51; n++) wet.rain[n] = true;
  const cars = makeCars(Teams);
  const { G, calls } = makeG(Teams, cars);
  G.setWeatherLive = (w) => { G.raceWeather = w; calls.push(["live", w]); };
  const rr = R.create(G);
  rr.stage(wet, { seat: "RUS" });
  G.state = "count"; rr.update(1 / 60); G.state = "race";
  const leader = cars.find((c) => c.code === "RUS");
  leader.lap = 25; G.raceWeather = "rain"; rr.update(1 / 60);   // the arc has turned the sky
  G.state = "results"; rr.update(1 / 60);
  G.state = "count"; rr.update(1 / 60);   // RESTART: startRace again, no stage()
  assert.equal(G.raceWeather, "dry", "lap 1 is dry in this race");
  assert.deepEqual(calls.filter((c) => c[0] === "live").map((c) => c[1]), ["dry"]);
});

test("a mid-race jump-in is a ROLLING start: the seat car is driven for four seconds at speed, counted down ON SCREEN, then control passes", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", startLap: 31 });
  const me = cars.find((c) => c.code === "LEC");
  me.local = true; me.isPlayer = true;
  G.state = "count"; rr.update(1 / 60);
  assert.equal(G.state, "race");
  assert.equal(me.human, false, "the AI has the wheel"); assert.equal(me.local, true, "the camera, HUD and audio stay on the seat");
  assert.ok(me.speed > 0, "at speed, not on the grid: " + me.speed);
  assert.deepEqual(calls.filter((c) => c[0] === "count").map((c) => c[1]), [4], "the count is up from the drop-in frame");
  assert.ok(rr.status().handover > 3.9);
  const names = calls.map((c) => c[0]);
  assert.ok(names.indexOf("setCarRole") < names.lastIndexOf("snapGameCam"), "the seat is the AI's before the drop, and the camera is re-framed on the dropped-in car after it");
  for (let i = 0; i < 60 * 3.5; i++) rr.update(1 / 60);
  assert.equal(me.human, false, "still the AI's inside the hand-over");
  assert.deepEqual(calls.filter((c) => c[0] === "count").map((c) => c[1]), [4, 3, 2, 1], "one number a second, no repeats");
  assert.ok(!calls.some((c) => c[0] === "announce" && /CONTROL IN/.test(c[1])), "the count is not queued as radio cards (they ran late behind the REAL RACE banner)");
  for (let i = 0; i < 60 * 0.6; i++) rr.update(1 / 60);
  assert.equal(me.human, true, "the wheel is the player's"); assert.equal(me.local, true);
  assert.ok(calls.some((c) => c[0] === "announce" && c[1] === "YOU HAVE CONTROL"));
  assert.equal(rr.status().handover, 0);
  assert.deepEqual(calls.filter((c) => c[0] === "count").map((c) => c[1]), [4, 3, 2, 1, "GO"], "GO when the wheel passes");
  for (let i = 0; i < 60 * 1.1; i++) rr.update(1 / 60);
  assert.deepEqual(calls.filter((c) => c[0] === "count").slice(-1)[0], ["count", null], "…and the plate clears a beat later");
  assert.equal(calls.filter((c) => c[0] === "setCarRole").length, 2, "one hand-over: AI, then the player");
  // From the grid (lap 1) the start is the real standing start: no hand-over, no rolling green.
  const cars2 = makeCars(Teams, "ferrari:0");
  const g2 = makeG(Teams, cars2);
  const rr2 = R.create(g2.G);
  rr2.stage(script, { seat: "LEC", startLap: 1 });
  g2.G.state = "count"; rr2.update(1 / 60);
  assert.equal(g2.G.state, "count", "the lights run");
  assert.equal(rr2.status().handover, 0);
  assert.ok(!g2.calls.some((c) => c[0] === "goRolling"));
  assert.ok(!g2.calls.some((c) => c[0] === "count"), "a standing start runs the gantry, not the hand-over count");
});

test("the rolling hand-over re-zeroes the input (Input.calibrate) once, when the wheel passes — as FlyingStart's does", () => {
  // R3-ARCHITECTURE-8 (2026-10-10): tickHandover was FlyingStart.tick's hand-over minus this call, and a mid-race
  // jump-in never reaches the gantry's first lamp, so a tilt player kept the zero captured at the race's start.
  const { R, script, Teams, ctx } = load();
  vm.runInContext("var Input = { n: 0, calibrate: function () { this.n++; } };", ctx);
  const Input = vm.runInContext("Input", ctx);
  const cars = makeCars(Teams, "ferrari:0");
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", startLap: 31 });
  const me = cars.find((c) => c.code === "LEC");
  me.local = true; me.isPlayer = true;
  G.state = "count"; rr.update(1 / 60);
  for (let i = 0; i < 60 * 3.5; i++) rr.update(1 / 60);
  assert.equal(Input.n, 0, "not while the AI still has the wheel");
  for (let i = 0; i < 60 * 2; i++) rr.update(1 / 60);
  assert.equal(me.human, true);
  assert.equal(Input.n, 1, "once, at the hand-over");
});

test("dropSpeed: FULL speed for the road ahead — vTop on a straight, the AI's entry budget before a hairpin, never below the floor", () => {
  const { R, ctx } = load();
  const Tracks = vm.runInContext("Tracks", ctx), AD = vm.runInContext("AiDrive", ctx), PC = vm.runInContext("PhysicsConsts", ctx);
  const track = { total: 6000 }, wrap = (v) => ((v % 6000) + 6000) % 6000;
  assert.equal(R.dropSpeed(track, 0, 80, wrap), 80, "a straight: vTop");
  // A 20 m radius hairpin 100 m ahead: the drop is what AiDrive.brakeTarget would allow at that distance.
  Tracks.kAt = (s) => s >= 100 && s < 300 ? 0.05 : 0;
  const vC = AD.cornerSpeed(0.05, PC.LAT_MAX, 1, 80);
  const want = Math.sqrt(vC * vC + 2 * PC.BRAKE * 0.85 * 100);
  const v = R.dropSpeed(track, 0, 80, wrap);
  assert.ok(Math.abs(v - want) < 1e-9, "the entry budget 100 m out: " + v + " vs " + want);
  assert.ok(v < 80 && v > vC, "between the corner's speed and the straight's");
  // Dropped INSIDE the hairpin: the corner speed itself, held at the floor if the corner is slower than that.
  const inside = R.dropSpeed(track, 150, 80, wrap);
  assert.ok(Math.abs(inside - Math.max(vC, 0.3 * 80)) < 1e-9, "inside the corner: " + inside);
  assert.ok(R.dropSpeed(track, 5990, 80, wrap) > 0.3 * 80, "the look-ahead wraps the lap");
  Tracks.kAt = null;
});

test("launch({intro}) goes through the pre-race screen; intro() describes the event and the seat until the lights", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");   // the player is LEC
  const { G, calls } = makeG(Teams, cars);
  // The Data Hub's JUMP IN: raceIntro runs the card, the flyby and the announcer, then startRace itself.
  G.raceIntro = (go) => calls.push(["raceIntro", go === G.startRace]);
  const rr = R.create(G);
  assert.equal(rr.intro(), null, "nothing staged, nothing to describe");
  assert.equal(rr.launch(script, { seat: "LEC", startLap: 12, intro: true }).seat, "LEC");
  assert.deepEqual(calls.filter((c) => c[0] === "raceIntro" || c[0] === "startRace"), [["raceIntro", true]],
    "the screen, handed startRace — never a second, synchronous start");
  const { story, ...intro } = rr.intro();
  assert.deepEqual({ ...intro }, { title: ((script.year ? script.year + " " : "") + script.name).trim(), driver: "Charles Leclerc",
    startLap: 12, realLaps: script.laps | 0, watch: false, reel: false });
  assert.equal(R.create(G).intro(), null);
  const sprint = R.create(G); sprint.stage({ ...script, session: "Sprint" }, { seat: "LEC" });
  assert.equal(sprint.intro().title, intro.title + " Sprint", "a Sprint is named (#14471)");
  assert.equal(story.lap, 12, "the race so far, read at the lap joined (situation(), tested below)");
  assert.equal(story.you.code, "LEC");
  G.state = "count"; rr.update(1 / 60);   // the lights: armed, so the card's description is done
  assert.equal(rr.intro(), null);
  // A page probe or a spec calling launch() plainly keeps the synchronous start.
  calls.length = 0; rr.stop();
  rr.launch(script, { seat: "LEC" });
  assert.deepEqual(calls.filter((c) => c[0] === "raceIntro" || c[0] === "startRace"), [["startRace"]]);
  // A screen that throws still starts the race.
  calls.length = 0; rr.stop(); G.state = "menu";
  G.raceIntro = () => { throw new Error("no screen"); };
  rr.launch(script, { seat: "LEC", intro: true });
  assert.ok(calls.some((c) => c[0] === "startRace"), "the fallback is a plain start");
  // The tab's two buttons opt in.
  const tab = fs.readFileSync(path.join(ROOT, "js/data/real-race-tab.js"), "utf8");
  assert.equal(tab.split("\n").filter((l) => l.includes("launchRace(") && l.includes("intro: true")).length, 2, "JUMP IN and WATCH both request the screen through launch recovery");
  assert.match(tab, /RealRace\.launch\(script, options\)/, "launch recovery forwards the intro option to RealRace");
});

// ── THE RACE SO FAR (RealRace.situation) — the pre-race screen's read of a JUMP IN ──
test("situation(): Leclerc at lap 40 of Baku — place, gaps, tyres, stops, flags, retirements, the lead, the fastest lap", () => {
  const { R, script } = load();
  const S = host(R.situation(script, 40, "LEC", 51));
  assert.equal(S.lap, 40); assert.equal(S.realLaps, 51); assert.equal(S.toGo, 12); assert.equal(S.condensed, false); assert.equal(S.grid, false);
  assert.deepEqual(S.top.map((d) => d.code), ["RUS", "VER", "PIA"], "the order after lap 39, as the tab's lap board has it");
  assert.equal(S.leader.name, "George Russell", "names title-cased from OpenF1's family-name caps");
  const y = S.you;
  assert.equal(y.name, "Charles Leclerc"); assert.equal(y.surname, "Leclerc");
  assert.equal(y.running, true); assert.equal(y.pos, 5); assert.equal(y.gridPos, 2);
  assert.ok(y.gap.s > 0 && y.gap.lapsDown === 0, "seconds off the lead, not laps");
  assert.equal(y.ahead.code, "HAD"); assert.equal(y.behind.code, "HAM");
  assert.deepEqual(y.stops, [31, 36], "the stops already made (in-laps before 40)");
  assert.deepEqual(y.tyre, { compound: "medium", age: 8, used: false }, "the lap-37 set fitted with 5 laps on it, 3 laps later");
  assert.deepEqual(S.cautions.map((c) => [c.kind, c.from, c.to, c.now]), [["safety car", 31, 35, false], ["safety car", 36, 38, false]]);
  assert.deepEqual(S.out.map((d) => [d.code, d.lap]), [["STR", 8], ["ALO", 21], ["ALB", 30], ["NOR", 36], ["GAS", 36], ["COL", 37]]);
  assert.equal(S.lead.allTheWay, true); assert.equal(S.lead.from.code, "RUS");
  assert.equal(S.fastest.code, "RUS"); assert.equal(S.fastest.lap, 39);
  assert.equal(S.running, 22 - 6);
  // Condensed: the laps left are the distance you drive, not the real race's.
  assert.equal(R.situation(script, 40, "LEC", 10).toGo, 3);
  assert.equal(R.situation(script, 40, "LEC", 10).condensed, true);
});

test("situation() is strictly causal: nothing from the lap you join onward changes the read", () => {
  const { R, script } = load();
  const L = 33;   // under the first safety car
  const before = JSON.stringify(R.situation(script, L, "LEC", 51));
  const spoiled = host(script);
  for (const d of spoiled.drivers) {
    for (let i = L - 1; i < d.laps.length; i++) if (d.laps[i] > 0) d.laps[i] += 7.7;   // every lap from L on, slower
    d.pits = d.pits.filter((p) => p < L).concat([L, L + 5]);                        // stops that have not happened yet
    d.stints = d.stints.filter((st) => st.from <= L).concat([{ c: "HARD", from: L + 6, to: 51, age: 0 }]);
  }
  spoiled.cautions = spoiled.cautions.concat([{ level: 4, from: L + 2, to: L + 2, cause: "RED FLAG" }]);
  spoiled.passes = spoiled.passes.concat([{ lap: L, by: 16, over: 63, pos: 1 }]);
  spoiled.incidents = spoiled.incidents.concat([{ lap: L + 1, text: "5 SECOND TIME PENALTY FOR CAR 16 (LEC)" }]);
  const after = JSON.stringify(R.situation(spoiled, L, "LEC", 51));
  assert.equal(after, before, "the screen never spoils the race it hands you");
  const S = R.situation(script, L, "LEC", 51);
  assert.deepEqual(host(S.cautions.map((c) => [c.from, c.to, c.now])), [[31, 32, true]], "joined under the safety car: out since 31, still out");
});

test("situation() from lap 1 is the real grid: pole, the front row, your slot and your tyres", () => {
  const { R, script } = load();
  const S = host(R.situation(script, 1, "LEC", 51));
  assert.equal(S.grid, true);
  assert.equal(S.pole.code, "RUS"); assert.equal(S.front.code, "LEC");
  assert.equal(S.you.pos, 2); assert.equal(S.you.ahead.code, "RUS"); assert.equal(S.you.behind.code, "PIA");
  assert.deepEqual(S.you.tyre, { compound: "soft", age: 0, used: false });
  assert.equal(S.starters, 22);
  const rus = host(R.situation(script, 1, "RUS", 51));
  assert.equal(rus.you.tyre.age, 2, "Russell starts on a used set of mediums");
  assert.equal(R.properName("Charles LECLERC"), "Charles Leclerc");
});

test("RESTART / RACE AGAIN (a new field with no menu frame between) re-arms the real race: grid, hand-over and plate afresh", () => {
  const { R, script, Teams } = load();
  const cars = makeCars(Teams, "ferrari:0");
  const { G, calls } = makeG(Teams, cars);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", startLap: 31 });
  cars.find((c) => c.code === "LEC").local = true;
  G.state = "count"; rr.update(1 / 60);
  for (let i = 0; i < 60 * 6; i++) rr.update(1 / 60);   // past the hand-over
  assert.equal(rr.status().handover, 0);
  // RESTART: startRace builds a NEW field and goes straight to "count" (update() never sees "menu" or "results").
  const cars2 = makeCars(Teams, "ferrari:0");
  cars2.find((c) => c.code === "LEC").local = true;
  G.cars = cars2; G.state = "count";
  const grids = calls.filter((c) => c[0] === "gridUp").length;
  rr.update(1 / 60);
  assert.equal(calls.filter((c) => c[0] === "gridUp").length, grids + 1, "the new field is gridded from the script again");
  assert.ok(rr.status().handover > 3.9, "the rolling hand-over runs again for the new seat car");
  assert.equal(cars2.find((c) => c.code === "LEC").human, false, "…with the AI on the new car's wheel");
});

test("JUMP IN never lands past the seat's own retirement, and the seat's reliability counts only the laps it drives", () => {
  const { R, script, Teams } = load();
  const out = script.drivers.find((d) => d.dnf && !d.dns && (d.lapsDone | 0) > 2 && (d.lapsDone | 0) < script.laps - 3);
  assert.ok(out, "the fixture has a mid-race retirement");
  const team = Teams.LIST.find((t) => t.drivers.some((dr) => dr.code === out.code));
  assert.ok(team, `the fixture retiree ${out.code} is seated by the 2026 roster`);
  const di = team.drivers.findIndex((dr) => dr.code === out.code);
  const cars = makeCars(Teams, team.id + ":" + di);
  const { G } = makeG(Teams, cars);
  const rr = R.create(G);
  const p = rr.stage(script, { seat: out.code, startLap: script.laps - 1 });
  assert.equal(p.startLap, out.lapsDone | 0, "clamped to the last lap the seat started running");
  const cars2 = makeCars(Teams, "ferrari:0");
  const g2 = makeG(Teams, cars2);
  const rr2 = R.create(g2.G);
  rr2.stage(script, { seat: "LEC", startLap: 31 });
  const me = cars2.find((c) => c.code === "LEC"); me.local = true;
  g2.G.state = "count"; rr2.update(1 / 60);
  assert.ok(me.prog > 0 && Math.abs((me._progGift || 0) - (me.prog + 20)) < 1e-6, "the whole dropped-in distance is a gift for the seat's reliability draw");
  assert.ok(cars2.filter((c) => !c.local && !c.retired).every((c) => !(c._progGift > 0)), "…and for no other car");
});

test("fetchTraces never caches a set with a failed request (a hub closed mid-load, a dropped connection)", async () => {
  const { script, ctx } = load();
  const idb = traceIdb();
  ctx.indexedDB = idb;
  const puts = idb.stats.puts;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  const s = { ...script, t0: Date.UTC(2026, 8, 20, 11), drivers: script.drivers.slice(0, 3).map((d) => ({ ...d, lapStart: [0], laps: [90] })) };
  ctx.F1API = { locationData: () => Promise.reject(new Error("cancelled")) };
  await assert.rejects(Fetch.fetchTraces(s), /did not load/, "every request failed: an error, not an empty replay");
  const dense = Array.from({ length: 181 }, (_, i) => ({ date: s.t0 + i * 500, x: i * 10, y: i * 5 }));
  let n = 0;
  ctx.F1API = { locationData: () => (n++ === 0 ? Promise.reject(new Error("cancelled")) : Promise.resolve(dense)) };
  const part = await Fetch.fetchTraces(s);
  assert.equal(Object.keys(part.cars).length, 3, "a partial set is still handed back for this session");
  assert.deepEqual(puts, [], "…but never cached");
  assert.equal(part.complete, false);
  assert.equal(part.failed.length, 1, "only the rejected driver's timing is unavailable");
  ctx.F1API = { locationData: () => Promise.resolve(dense) };
  const full = await Fetch.fetchTraces(s, null, part);
  assert.equal(full.complete, true);
  assert.equal(full.cars[s.drivers[1].num], part.cars[s.drivers[1].num], "retry retains successful peers");
  assert.equal(puts.filter((k) => k !== "__lru").length, 1, "a complete set is cached");
});

// ~1.5 MB per watched race with no eviction, and every get/put opened its own
// IDBDatabase that nothing closed. One memoised connection (closed on
// versionchange, reopened after), and only the newest TRACE_MAX races kept.
function traceIdb(seed = []) {
  const rows = new Map(seed), stats = { opens: 0, closes: 0, puts: [], modes: [] }, dbs = [];
  const later = (fn) => setTimeout(fn, 0);
  const req = (fn) => { const r = {}; later(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); }); return r; };
  const idb = { stats, rows, dbs, open() {
    stats.opens++;
    const db = { objectStoreNames: { contains: () => true }, close() { stats.closes++; db.closed = true; }, transaction(_store, mode) {
      if (db.closed) throw Object.assign(new Error("the connection is closing"), { name: "InvalidStateError" });
      if (idb.abortWrites && mode === "readwrite") {
        const t = { error: Object.assign(new Error("full"), { name: "QuotaExceededError" }), objectStore: () => ({ get: () => ({}) }) };
        later(() => t.onabort && t.onabort());
        return t;
      }
      stats.modes.push(mode || "readonly");
      let pending = 0;
      const t = {};
      const done = () => { if (--pending === 0) later(() => t.oncomplete && t.oncomplete()); };
      const op = (fn) => { pending++; const r = req(fn); later(() => later(done)); return r; };
      t.objectStore = () => ({ get: (k) => op(() => rows.get(k)), put: (v, k) => op(() => { stats.puts.push(k); rows.set(k, v); return k; }),
        delete: (k) => op(() => { rows.delete(k); }), getAllKeys: () => op(() => [...rows.keys()]) });
      return t;
    } };
    dbs.push(db);
    const r = { result: db }; later(() => r.onsuccess && r.onsuccess()); return r;
  } };
  return idb;
}

test("race traces share one IndexedDB connection and keep only the newest TRACE_MAX races", async () => {
  const { ctx } = load();
  const legacy = { v: 1, sessionKey: "legacy", cars: {} };
  const idb = traceIdb([["legacy", legacy]]);   // a race stored before the order existed
  ctx.indexedDB = idb;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  const N = Fetch.TRACE_MAX + 3;
  for (let i = 0; i < N; i++) {
    assert.equal(await Fetch.tracePut({ v: Fetch.TRACE_V, sessionKey: 500 + i, t0: 1, hz: 2, complete: true, cars: { 1: Float32Array.from(Array.from({ length: 306 }, (_, n) => n)) }, failed: [] }), true);
    assert.ok(await Fetch.traceGet(500 + i), "the race just stored reads back");
  }
  const races = [...idb.rows.keys()].filter((k) => k !== "__lru");
  assert.equal(races.length, Fetch.TRACE_MAX, "at most TRACE_MAX races are kept");
  assert.ok(!idb.rows.has("legacy") && !idb.rows.has("500") && idb.rows.has(String(500 + N - 1)), "the oldest go first");
  assert.equal(idb.stats.opens, 1, N * 2 + " reads and writes share one connection");
  assert.equal(idb.stats.closes, 0);
  idb.dbs[0].onversionchange();   // another tab upgrades the DB: let go, and reopen on the next use
  assert.equal(idb.stats.closes, 1);
  assert.ok(await Fetch.traceGet(500 + N - 1));
  assert.equal(idb.stats.opens, 2);
});

// #14978: iOS drops the connection behind a suspended page with no close event; the stored
// race read as missing, so LOAD POSITIONS downloaded ~60 MB again and could not store it.
test("a positions connection dropped without a close event is reopened: the stored race reads back and saves", async () => {
  const { ctx } = load();
  const idb = traceIdb();
  ctx.indexedDB = idb;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  const race = (k) => ({ v: Fetch.TRACE_V, sessionKey: k, t0: 1, hz: 2, complete: true, cars: { 1: Float32Array.from([0, 1, 2]) }, failed: [] });
  assert.equal(await Fetch.tracePut(race(720)), true);
  idb.dbs[0].closed = true;   // silently: neither onclose nor onversionchange fires
  const hit = await Fetch.traceGet(720);
  assert.ok(hit && hit.sessionKey === 720, "the stored race is served through a second connection");
  assert.equal(idb.stats.opens, 2);
  idb.dbs[1].closed = true;
  assert.equal(await Fetch.tracePut(race(721)), true, "a save reopens too");
  assert.equal(idb.stats.opens, 3);
});

test("a complete set whose save failed is handed back marked unsaved; a saved one is not", async () => {
  const { script, ctx } = load();
  const idb = traceIdb();
  ctx.indexedDB = idb;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  const s = { ...script, complete: true, t0: Date.UTC(2026, 8, 20, 11), drivers: script.drivers.slice(0, 3).map((d) => ({ ...d, lapStart: [0], laps: [90] })) };
  const dense = Array.from({ length: 181 }, (_, i) => ({ date: s.t0 + i * 500, x: i * 10, y: i * 5 }));
  ctx.F1API = { locationData: () => Promise.resolve(dense) };
  idb.abortWrites = true;   // storage full: the put's transaction aborts
  const lost = await Fetch.fetchTraces(s);
  assert.equal(lost.complete, true);
  assert.equal(lost.unsaved, true, "the caller is told nothing was stored");
  assert.equal(idb.rows.size, 0);
  idb.abortWrites = false;
  const kept = await Fetch.fetchTraces(s, null, lost);
  assert.equal(kept.unsaved, undefined);
  assert.ok(idb.rows.has(String(s.sessionKey)), "the retry stored it");
  assert.equal(idb.rows.get(String(s.sessionKey)).unsaved, undefined, "the mark is never stored");
});

// #13110 m3: a miss opened a readwrite transaction (an exclusive lock) only to read nothing.
test("a trace miss opens a readonly transaction only; a hit adds one readwrite LRU bump", async () => {
  const { ctx } = load();
  const idb = traceIdb();
  ctx.indexedDB = idb;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  assert.equal(await Fetch.traceGet(700), null, "a miss");
  assert.deepEqual(idb.stats.modes, ["readonly"], "a miss opens readonly only");
  assert.equal(await Fetch.tracePut({ v: Fetch.TRACE_V, sessionKey: 700, t0: 1, hz: 2, complete: true, cars: { 1: Float32Array.from([0, 1, 2]) }, failed: [] }), true);
  assert.equal(await Fetch.tracePut({ v: Fetch.TRACE_V, sessionKey: 701, t0: 1, hz: 2, complete: true, cars: { 1: Float32Array.from([0, 1, 2]) }, failed: [] }), true);
  idb.stats.modes.length = 0;
  assert.ok(await Fetch.traceGet(700), "a hit");
  assert.deepEqual(idb.stats.modes, ["readonly", "readwrite"], "a hit reads readonly, then bumps the LRU");
  assert.deepEqual([...idb.rows.get("__lru")], ["700", "701"], "the hit moved to the front");
});

test("a trace hit still reads back when the LRU bump transaction fails", async () => {
  const { ctx } = load();
  const idb = traceIdb();
  ctx.indexedDB = idb;
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  assert.equal(await Fetch.tracePut({ v: Fetch.TRACE_V, sessionKey: 710, t0: 1, hz: 2, complete: true, cars: { 1: Float32Array.from([0, 1, 2]) }, failed: [] }), true);
  const db = idb.dbs[0], open = db.transaction;
  db.transaction = function (store, mode) {
    if (mode === "readwrite") throw new Error("the connection closed");
    return open.call(this, store, mode);
  };
  assert.ok(await Fetch.traceGet(710), "the bump is advisory: the hit is still served");
});

test("leaving the tab mid-download drops the queued position requests; a pick here re-renders the sibling tabs", async () => {
  // cancel() left ~20 /location requests in the transport's FIFO, so every
  // other tab queued behind a download nobody would watch; and the picker
  // changed the shared `sel` without telling LIVE / TELEMETRY / RESULTS.
  const { script, ctx } = load();
  let cancels = 0;
  const invalidated = [];
  ctx.F1API = { locationData: () => new Promise(() => {}), cancelAll() { cancels++; } };
  const D = vm.runInContext("DataRealRace", ctx);
  const node = () => ({ appendChild() {}, isConnected: true });
  let onPick = null;
  const tab = D.create({ el: node, clear() {}, emptyMsg: node, spinner: node, sel: { meta: null, meetingKey: null },
    ensureSession: () => Promise.resolve(null), buildPicker: (fn) => { onPick = fn; return node(); },
    invalidateOther: (except) => invalidated.push(except), teamChip: node, fmtDateTime: String, findTeam: () => null,
    close() {}, isOpen: () => true });
  tab.cancel();
  assert.equal(cancels, 0, "nothing in flight: other tabs' requests are left alone");
  const s = { ...script, t0: Date.UTC(2026, 8, 20, 11), drivers: script.drivers.slice(0, 3).map((d) => ({ ...d, lapStart: [0], laps: [90] })) };
  assert.equal(tab.loadTraces(s, null, null), true, "the download started");
  tab.cancel();
  assert.equal(cancels, 1, "a download in flight is cancelled with the tab");
  await tab.loadRealRace();
  onPick({ sessionKey: null });
  assert.deepEqual(invalidated, ["race"], "a WATCH & DRIVE pick invalidates the other session tabs");
});

test("leaving mid script-body fetch also cancels the OpenF1 queue (WATCH & DRIVE spinner)", async () => {
  // cancel() only aborted while loadTraces set `loading`. The first paint's
  // ~11 OpenF1 bodies (raceSession/scriptFor) left the FIFO busy, so STANDINGS
  // / LIVE spun behind work nobody would render after switching tabs.
  const { ctx } = load();
  let cancels = 0;
  let resolveSessions;
  ctx.F1API = {
    sessionsForMeeting: () => new Promise((resolve) => { resolveSessions = resolve; }),
    cancelAll() { cancels++; },
  };
  const D = vm.runInContext("DataRealRace", ctx);
  const node = () => ({ appendChild() { return this; }, append() {}, isConnected: true,
    setAttribute() {}, addEventListener() {}, children: [] });
  // Practice meta forces raceSession → sessionsForMeeting (not a direct Race hit).
  const practice = { sessionKey: 99, meetingKey: 9, name: "Practice 1", type: "Practice" };
  const tab = D.create({
    el: node, clear() {}, emptyMsg: node, spinner: node,
    sel: { meta: practice, meetingKey: 9 },
    ensureSession: () => Promise.resolve(practice),
    buildPicker: () => node(),
    invalidateOther() {}, teamChip: node, fmtDateTime: String, findTeam: () => null,
    close() {}, isOpen: () => true,
  });
  await tab.loadRealRace();
  assert.equal(typeof resolveSessions, "function", "script-body fetch is waiting on sessionsForMeeting");
  assert.equal(cancels, 0, "in-flight body fetch has not been cancelled yet");
  tab.cancel();
  assert.equal(cancels, 1, "leaving mid script-body fetch must cancelAll like a traces download");
  if (resolveSessions) resolveSessions([]);
});

test("JUMP IN preserves historical set age with the production tyre clock", () => {
  const { R, script, Teams, ctx } = load({ realTyres: true });
  const cars = makeCars(Teams, "ferrari:0"), { G } = makeG(Teams, cars);
  ctx.G = G;
  G.raceTyreWear = "real";
  G.tyres = vm.runInContext("TyreModel.create(G)", ctx);
  const rr = R.create(G);
  rr.stage(script, { seat: "LEC", startLap: 31 });
  G.tyres.setLevel("real");
  G.state = "count"; rr.update(1 / 60);
  assert.equal(rr.status().placed, true);
  const running = cars.filter(c => !c.retired && c.tyre);
  assert.ok(running.some(c => G.tyres.lapsOn(c) > 0));
  for (const c of running) {
    const historical = Math.max(0, Math.max(0, c.lap - 1) - Math.max(0, c.tyreLap0 - 1));
    assert.equal(G.tyres.lapsOn(c), historical, c.code + " historical tyre age");
  }
});

test("cancelled WATCH does not create position requests after a delayed IndexedDB cache miss", async () => {
  const { ctx } = load();
  let openRequest, getRequest, transaction, calls = 0;
  ctx.indexedDB = { open() { openRequest = {}; return openRequest; } };
  ctx.F1API = { cancelAll() {}, locationData() { calls++; return Promise.reject(new Error("unexpected download")); } };
  const D = vm.runInContext("DataRealRace", ctx), tab = D.create({ isOpen: () => true });
  const script = { sessionKey: 42, t0: Date.UTC(2026, 8, 20), complete: true,
    drivers: [1, 2, 3].map((num) => ({ num, lapStart: [0], laps: [90] })) };
  assert.equal(tab.loadTraces(script, null, null), true);
  tab.cancel();
  openRequest.result = { close() {}, transaction() {
    transaction = { objectStore: () => ({ get() { getRequest = {}; return getRequest; } }) };
    return transaction;
  } };
  openRequest.onsuccess();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  getRequest.result = null; getRequest.onsuccess(); transaction.oncomplete();
  await tab.positionsSettled();
  assert.equal(calls, 0, "the abandoned operation cannot enter the transport's new generation");
});

test("cancelling a fulfilled WATCH request before packing rejects without caching partial work", async () => {
  const { ctx } = load();
  let current = true, resolveRows, opens = 0, progress = 0;
  ctx.indexedDB = { open() { opens++; throw new Error("cancelled work must not write"); } };
  ctx.F1API = { locationData: () => new Promise((resolve) => { resolveRows = resolve; }) };
  const Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  const work = Fetch.fetchTraces({ sessionKey: 42, t0: 1e12, complete: true,
    drivers: [{ num: 1, lapStart: [0], laps: [90] }] }, () => { progress++; }, null, { refresh: true, current: () => current });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  current = false; resolveRows([]);
  await assert.rejects(work, { name: "AbortError" });
  assert.equal(progress, 0); assert.equal(opens, 0);
});

test("fetchTraces preserves its rejected-promise contract when already cancelled", async () => {
  const { ctx } = load(), Fetch = vm.runInContext("DataRealRaceFetch", ctx);
  await assert.rejects(Fetch.fetchTraces({ t0: 1, drivers: [] }, null, null, { current: () => false }), { name: "AbortError" });
});

// #10268: a DRIVEN real race (JUMP IN) in the real game — the seat keeps its own reliability draw, re-based onto the
// race still to run; a driver the script disqualified never disqualifies the player; the two-compound rule judges the
// human car while the AI puppets keep the published classification.
/** Boots Baku, builds the real script (edit: a hook on it), launches a driven race; stops before the director arms. */
async function drivenRace(opts, edit) {
  const g = await createGame({ track: "baku", carMeshes: false, storage: { tyreWear: "real" } });
  const { G } = g;
  G.daily.stop(); G.timeTrial = false; G.practice = false;
  evalRealRace(g.ctx);
  const Script = vm.runInContext("DataRealRaceScript", g.ctx), Teams = vm.runInContext("Teams", g.ctx);
  const Tracks = vm.runInContext("Tracks", g.ctx), Real = vm.runInContext("RealRace", g.ctx);
  const script = Script.build(host(FIXTURE), (name) => Teams.LIST.find((t) => t.name === name) || null, Tracks.LIST);
  if (edit) edit(script);
  assert.ok(Real.launch(script, opts), "staged");
  // startRace is async: the boot race (another seat) is still on until the launched grid is up.
  await g.settle(() => G.player?.code === opts.seat && G.state === "count", 20000);
  return { g, G, Real };
}
const seatOf = (G) => G.cars.find((c) => c.code === "LEC");
const leadFrac = (G) => Math.max(...G.cars.map((c) => c.prog - (c._progGift || 0))) / (G.lapsTarget * G.track.total);
/** The player across the line with the given stint log; the rest still running. */
function finishPlayer(G, P, codes) {
  P.lap = G.lapsTarget; P.tyreLog = codes.map((code, i) => ({ code, colour: [1, 1, 1], lap0: i, lap1: null }));
  P.finished = true; P.finishT = 100; P.compoundShortAtFinish = new Set(codes).size < 2;
}

test("JUMP IN at lap 40 with reliability on: a seat draw short of the join is re-based, not a first-frame retirement", async () => {
  const { g, G, Real } = await drivenRace({ seat: "LEC", startLap: 40 });
  try {
    const P = seatOf(G);
    assert.equal(Real.status().armed, false, "the director has not armed yet");
    P.dnfAt = 0.2; P.dnfWhy = "engine";   // a 'real' reliability draw at 20 % of the race
    g.step(2);   // the countdown frame arms and drops the field in; the race goes green at once
    assert.equal(G.state, "race");
    const lead = leadFrac(G);
    assert.ok(lead > 0.7, `the dropped-in leader is near lap 40 of ${G.lapsTarget}: ${lead.toFixed(3)}`);
    assert.ok(P.dnfAt > lead && P.dnfAt < 1, `the draw is re-based past the join: dnfAt ${P.dnfAt.toFixed(3)} vs lead ${lead.toFixed(3)}`);
    assert.ok(Math.abs(P.dnfAt - (lead + 0.2 * (1 - lead))) < 0.01, "…keeping its 20 % share of the race still to run");
    g.step(1);
    assert.equal(P.retired, false, "the first green frame does not retire the player");
    // Past the re-based point the draw still bites.
    const leader = G.cars.reduce((a, c) => (c.prog - (c._progGift || 0) > a.prog - (a._progGift || 0) ? c : a));
    leader.prog += (P.dnfAt - leadFrac(G)) * G.lapsTarget * G.track.total + 5;
    g.step(1);
    assert.equal(P.retired, true, "the leader passing the re-based point retires the player");
  } finally { g.close(); }
});

test("JUMP IN as a driver the script disqualified: the player is not DSQ at the flag and is classified", async () => {
  const { g, G } = await drivenRace({ seat: "LEC", laps: 10 }, (script) => {
    const lec = script.drivers.find((d) => d.code === "LEC");
    lec.dnf = true; lec.dsq = true; lec.dns = false; lec.pos = null; lec.lapsDone = script.laps;
  });
  try {
    g.step(2); g.apex.go(); g.step(30);
    const P = seatOf(G);
    assert.ok(P.human, "LEC is the player's car");
    assert.equal(P.dsq ?? null, null, "arm gave the seat no scripted DSQ");
    finishPlayer(G, P, ["M", "H"]);
    G.endRace();
    assert.equal(G.state, "results");
    assert.equal(P.dsq ?? null, null, "not disqualified at the flag");
    assert.equal(P.finPos, 1, "classified: the only finisher wins");
  } finally { g.close(); }
});

test("a driven real race judges the human car on the two-compound rule; an AI car keeps its scripted result", async () => {
  const { g, G } = await drivenRace({ seat: "LEC", laps: 10 }, (script) => {
    const rus = script.drivers.find((d) => d.num === 63);
    rus.dnf = true; rus.dsq = true; rus.dns = false; rus.pos = null; rus.lapsDone = script.laps;
  });
  try {
    g.step(2); g.apex.go(); g.step(30);
    const P = seatOf(G), rus = G.cars.find((c) => c.code === "RUS");
    assert.equal(G.raceWeather, "dry", "a dry real race");
    assert.equal(G.pits.twoCompoundApplies(), true, "the rule covers this race");
    const aiClean = G.cars.filter((c) => !c.human && !c.dsq && !c.retired).map((c) => c.code);
    finishPlayer(G, P, ["M"]);
    G.endRace();
    assert.equal(P.dsq, "one dry compound", "the no-stop drive is a DSQ, as in a normal Grand Prix");
    assert.equal(rus.dsq, "real race classification", "the AI's scripted DSQ is kept");
    assert.equal(rus.finPos, G.cars.length - 1, "classified behind every runner, ahead of the player's DSQ");
    assert.ok(aiClean.every((code) => !G.cars.find((c) => c.code === code).dsq), "no AI puppet is judged on its simulated tyre log");
  } finally { g.close(); }
});

test("a driven 19-lap real Sprint on one dry compound is not disqualified (#14471)", async () => {
  const { g, G } = await drivenRace({ seat: "LEC", laps: 19 }, (script) => { script.session = "Sprint"; });
  try {
    g.step(2); g.apex.go(); g.step(30);
    const P = seatOf(G);
    assert.equal(G.lapsTarget, 19); assert.equal(G.raceWeather, "dry");
    assert.equal(G.tyres.on(), true, "wear is on, so only the session exempts it");
    assert.equal(G.pits.twoCompoundApplies(), false, "the rule names the Race only");
    finishPlayer(G, P, ["M"]);
    G.endRace();
    assert.equal(P.dsq ?? null, null, "no stop, no DSQ");
    assert.equal(P.finPos, 1, "classified: the only finisher wins");
  } finally { g.close(); }
});

// #16438: endRace builds the sheet while status().watch is true for a DRIVEN race too, so the sheet asks isWatch().
// startLap counts the REAL race's laps and `laps` is the condensed distance driven here: the badge rule reads realLaps.
for (const [what, opts, place] of [["from the grid", { laps: 10 }, 1], ["from before half distance, condensed", { laps: 10, startLap: 20 }, 1],
  ["on the last lap", { laps: 10, startLap: 51 }, Infinity]]) {
  test(`a real race driven ${what} ends on a driver's sheet; its place ${place === 1 ? "counts" : "does not count"} for a badge (#16438)`, async () => {
    const { g, G } = await drivenRace({ seat: "LEC", ...opts });
    try {
      g.step(2); g.apex.go(); g.step(30);
      const P = seatOf(G), seen = [];
      finishPlayer(G, P, ["M", "H"]);
      P.lap = G.lapsTarget + 1;   // over the line, as the leader: the rest are still on their last lap
      await endOnSheet(g, G, seen);
      assert.equal(P.finPos, 1, "the finishing order is as it was");
      assert.equal(G.els.resNext.textContent, "RACE AGAIN");
      assert.equal(G.els.resultsTable.children.find((c) => c.className === "res-personal").children[0].textContent, "YOUR RACE · P1");
      assert.deepEqual(seen.filter((x) => typeof x === "string"), ["res-race-card"], "SHARE CARD is offered");
      assert.deepEqual(seen.filter((x) => typeof x === "object").map((r) => r.pos), [place]);
    } finally { g.close(); }
  });
}

test("a WATCH still ends on a viewer's sheet: WATCH AGAIN, no YOUR RACE, no SHARE CARD, no badge (#16438)", async () => {
  const run = (prog0) => { const t = Array.from({ length: 41 }, (_, i) => i - 5); return { t, prog: t.map((x) => prog0 + 50 * Math.max(0, x)), x: t.map(() => 0) }; };
  const { g, G } = await drivenRace({ seat: "LEC", watch: true, camera: "heli", traces: { frame: "track", cars: { 63: run(-14), 16: run(-24) } } });
  try {
    g.step(2); g.apex.go(); g.step(2);
    const seen = [];
    await endOnSheet(g, G, seen);
    assert.equal(G.els.resNext.textContent, "WATCH AGAIN");
    assert.equal(G.els.resultsTable.children.some((c) => c.className === "res-personal"), false);
    assert.deepEqual(seen, [], "no share card and no badge call");
    assert.equal(G.cars.find((c) => c.code === "RUS").finPos, 1, "the published winner is still first");
  } finally { g.close(); }
});

/** G.endRace() with the sheet's two outside doors spied on: `seen` gets each share-card id and each Badges.onRace result. */
async function endOnSheet(g, G, seen) {
  Object.assign(g.ctx, { __seen: seen });
  vm.runInContext(`ShareCardChips = { ...ShareCardChips, available: () => true, append: (_, id) => { __seen.push(id); return null; } };
    Badges = { ...Badges, onRace: (r) => { __seen.push(r); return []; } };`, g.ctx);
  G.endRace();
  assert.equal(G.state, "results");
}

for (const [name, sprint] of [["Sprint", true], ["Race", false]]) {
  test(`after the flag a driven real ${name} is ${sprint ? "a Sprint" : "a Grand Prix"} to the sheet, ceremony, garage and wrap-up (#14511)`, async () => {
    const { g, G } = await drivenRace({ seat: "LEC", laps: 19 }, (script) => { script.session = name; });
    try {
      g.step(2); g.apex.go(); g.step(30);
      finishPlayer(G, seatOf(G), ["M", "H"]);
      const seen = {};
      const Ceremony = vm.runInContext("RaceCeremony", g.ctx), api = Ceremony.get(), start = api.start;
      api.start = (order, meta) => { seen.ceremony = meta.sprint; return false; };
      G.announcer.wrapUp = (order, meta) => { seen.wrapUp = meta.sprint; return true; };
      const note = G.setupCam.noteResult;
      G.setupCam.noteResult = (order, meta) => { seen.garage = meta.sprint; return note(order, meta); };
      Ceremony.want(true);
      try { G.endRace(); } finally { api.start = start; G.setupCam.noteResult = note; }
      assert.deepEqual(seen, { ceremony: sprint, garage: sprint, wrapUp: sprint });
      const track = G.track.def.name;
      assert.equal(G.els.resultsTitle.textContent, sprint ? `SPRINT — ${track}` : `${track} RESULT`);
      const texts = [];
      (function walk(n) { if (n.className === "res-pts") texts.push(n.textContent); for (const c of n.children || []) walk(c); })(G.els.resultsTable);
      assert.equal(parseInt(texts[0], 10), sprint ? 8 : 25, "the winner's points on the sheet");
    } finally { g.close(); }
  });
}

test("TYRE WEAR off: the staged race runs REAL live, the stored option never changes (#14471)", async () => {
  const g = await createGame({ track: "baku", carMeshes: false, storage: { tyreWear: "off" } });
  const { G } = g;
  try {
    G.daily.stop(); G.timeTrial = false; G.practice = false;
    evalRealRace(g.ctx);
    const Teams = vm.runInContext("Teams", g.ctx), Tracks = vm.runInContext("Tracks", g.ctx), Real = vm.runInContext("RealRace", g.ctx);
    const script = vm.runInContext("DataRealRaceScript", g.ctx).build(host(FIXTURE), (name) => Teams.LIST.find((t) => t.name === name) || null, Tracks.LIST);
    assert.equal(G.raceTyreWear, "off");
    assert.ok(G.realRace.stage(script, { seat: "LEC" }), "staged");
    assert.equal(G.raceTyreWear, "real", "live");
    assert.equal(G.store.get("tyreWear", "real"), "off", "a page closed here keeps the player's setting");
    G.realRace.stop();
    assert.equal(G.raceTyreWear, "off", "the live level is handed back");
    assert.equal(G.store.get("tyreWear", "real"), "off");
    G.store.rawDel("tyreWear"); G.raceTyreWear = "off"; G.store.rawDel("tyreWear");
    G.realRace.stage(script, { seat: "LEC" });
    assert.equal(G.store.getStored("tyreWear"), undefined, "an unset option stays unset");
    assert.ok(Real.status().active);
  } finally { g.close(); }
});

// #11263 D2: WATCH's onTimeline runs every frame. Its scans read recorded times only,
// so a frame inside the same span between breakpoints reuses the last scan; leaving it rescans.
test("WATCH timeline: 60 frames at 1/60 s inside one span scan the field once; a seek out rescans", () => {
  const { R, script, Teams, ctx } = load();
  let onTimeline = null;
  ctx.RealReplay = { lapStarts: winnerStarts, create: () => ({ start: (o) => { onTimeline = o.onTimeline; return true; }, stop() {}, tick() {}, status: () => null, owns: () => false }) };
  const { G, calls } = makeG(Teams, makeCars(Teams, "ferrari:0"));
  const rr = R.create(G);
  assert.ok(rr.stage(script, { seat: "LEC", watch: true, traces: {} }), "staged as a WATCH");
  G.state = "count"; rr.update(1 / 60);
  assert.equal(typeof onTimeline, "function", "the replay got the timeline hook");
  // Every recorded time the scan compares T with: lap starts and caution bounds.
  const edges = [];
  for (const d of script.drivers) for (const v of d.lapStart || []) if (v != null) edges.push(v);
  for (const w of script.cautions || []) for (const v of [w.tFrom, w.tTo]) if (v != null) edges.push(v);
  edges.sort((a, b) => a - b);
  let T0 = null;
  for (let i = 1; i < edges.length && T0 == null; i++) if (edges[i] - edges[i - 1] > 2 && edges[i - 1] > 0) T0 = edges[i - 1] + 0.5;
  assert.ok(T0 != null, "the fixture has a 2 s span with no breakpoint");
  const scans = () => rr.status().watchScans;
  const n0 = scans();
  onTimeline(T0);
  assert.equal(scans(), n0 + 1, "the first frame scans");
  for (let k = 1; k <= 60; k++) onTimeline(T0 + k / 60);
  assert.equal(scans(), n0 + 1, "inside one span: no rescan across 60 frames");
  const applies = calls.filter((c) => c[0] === "apply").length;
  onTimeline(edges[0] - 1);   // a seek back before the first recorded time
  assert.equal(scans(), n0 + 2, "a seek out of the span rescans");
  onTimeline(T0);
  assert.equal(scans(), n0 + 3, "and back");
  assert.ok(calls.filter((c) => c[0] === "apply").length >= applies, "caution writes stay change-guarded");
  // The cache changes no answer: a frame-by-frame walk matches a cold scan at each sampled T.
  const pick = () => { const st = rr.status(); return JSON.stringify([st.caution, st.weather, st.cars.map((c) => c.tyre + ":" + c.pitStops)]); };
  const last = edges[edges.length - 1], walk = [];
  const step = (last - edges[0]) / 3000;
  for (let T = edges[0] - 1; T < last + 5; T += step) { onTimeline(T); walk.push([T, pick()]); }
  for (let i = 0; i < walk.length; i += 97) { onTimeline(-1e9); onTimeline(walk[i][0]); assert.equal(pick(), walk[i][1], "T=" + walk[i][0]); }
  rr.stop();
});

/* 6. THIS WEEKEND (#13594): js/race/real-weekend.js turns a real GP weekend from the Jolpica schedule into a
 *    Friday hotlap, a Saturday "beat the pole" and a Sunday 3-5 lap sprint. The pole target stays on a
 *    LABELLED fallback until the real qualifying session has finished. Pure module, its own VM. */
const W = (() => {
  const wctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/real-weekend.js"), "utf8") + ";globalThis.RealWeekend = RealWeekend;",
    wctx, { filename: absSrc("js/race/real-weekend.js") });
  return wctx.RealWeekend;
})();

const WK_TRACKS = [{ id: "monza" }, { id: "abudhabi" }, { id: "vegas" }, { id: "spa" }];
const wkAt = (iso) => Date.parse(iso);

// Italian GP: FP1 Fri 11:30Z, Q Sat 14:00Z, race Sun 13:00Z.
const WK_MONZA = {
  season: 2026, round: 16, circuitId: "monza", name: "Italian Grand Prix", date: "2026-09-06", time: "13:00:00Z",
  sessions: {
    fp1: { date: "2026-09-04", time: "11:30:00Z" }, fp2: { date: "2026-09-04", time: "15:00:00Z" },
    fp3: { date: "2026-09-05", time: "10:30:00Z" }, q: { date: "2026-09-05", time: "14:00:00Z" },
    r: { date: "2026-09-06", time: "13:00:00Z" },
  },
};
// Las Vegas runs Thursday-Saturday (race 04:00Z Sunday = Saturday night local).
const WK_VEGAS = {
  season: 2026, round: 22, circuitId: "vegas", name: "Las Vegas Grand Prix", date: "2026-11-22", time: "04:00:00Z",
  sessions: {
    fp1: { date: "2026-11-20", time: "00:30:00Z" }, q: { date: "2026-11-21", time: "04:00:00Z" },
    r: { date: "2026-11-22", time: "04:00:00Z" },
  },
};
const WK_ABU = { season: 2026, round: 24, circuitId: "yas_marina", name: "Abu Dhabi Grand Prix", date: "2026-12-06" };
const WK_CAL = [WK_MONZA, WK_VEGAS, WK_ABU];

test("THIS WEEKEND: weekend detection: inside the window, null on a midweek day and after the race", () => {
  assert.equal(W.current(WK_CAL, wkAt("2026-09-04T12:00:00Z")).name, "Italian Grand Prix");
  assert.equal(W.current(WK_CAL, wkAt("2026-09-03T20:00:00Z")).name, "Italian Grand Prix", "the evening before FP1 counts");
  assert.equal(W.current(WK_CAL, wkAt("2026-09-02T12:00:00Z")), null, "Wednesday is not the weekend");
  assert.equal(W.current(WK_CAL, wkAt("2026-09-06T18:00:00Z")), null, "gone 4 h after lights out");
  assert.equal(W.current(WK_CAL, wkAt("2026-09-06T16:30:00Z")).round, 16, "still the weekend while the race runs");
});

test("THIS WEEKEND: a date-only row is the UTC Friday..Sunday of its race date", () => {
  assert.equal(W.current(WK_CAL, wkAt("2026-12-04T09:00:00Z")).round, 24);
  assert.equal(W.current(WK_CAL, wkAt("2026-12-03T23:00:00Z")), null);
  assert.equal(W.dayOf(WK_ABU, wkAt("2026-12-04T09:00:00Z")), "fri");
  assert.equal(W.dayOf(WK_ABU, wkAt("2026-12-05T09:00:00Z")), "sat");
  assert.equal(W.dayOf(WK_ABU, wkAt("2026-12-06T09:00:00Z")), "sun");
});

test("THIS WEEKEND: per-day selection follows the sessions, not the weekday (Las Vegas)", () => {
  assert.equal(W.dayOf(WK_MONZA, wkAt("2026-09-04T12:00:00Z")), "fri");
  assert.equal(W.dayOf(WK_MONZA, wkAt("2026-09-05T09:00:00Z")), "sat", "Saturday morning (FP3) is already pole day");
  assert.equal(W.dayOf(WK_MONZA, wkAt("2026-09-05T15:30:00Z")), "sat");
  assert.equal(W.dayOf(WK_MONZA, wkAt("2026-09-06T13:30:00Z")), "sun");
  assert.equal(W.dayOf(WK_VEGAS, wkAt("2026-11-20T06:00:00Z")), "fri", "Thursday night practice is the hotlap day");
  assert.equal(W.dayOf(WK_VEGAS, wkAt("2026-11-21T08:00:00Z")), "sat");
  assert.equal(W.dayOf(WK_VEGAS, wkAt("2026-11-22T05:00:00Z")), "sun");
});

test("THIS WEEKEND: challenge kinds per day, with the circuit resolved through the alias table", () => {
  const fri = W.challenge(WK_CAL, wkAt("2026-09-04T12:00:00Z"), { tracks: WK_TRACKS, referencePoleMs: 79800 });
  assert.equal(fri.kind, "hotlap"); assert.equal(fri.trackId, "monza"); assert.equal(fri.laps, 1);
  const sat = W.challenge(WK_CAL, wkAt("2026-09-05T11:00:00Z"), { tracks: WK_TRACKS, referencePoleMs: 79800 });
  assert.equal(sat.kind, "pole"); assert.equal(sat.title, "BEAT THE POLE");
  const sun = W.challenge(WK_CAL, wkAt("2026-09-06T14:00:00Z"), { tracks: WK_TRACKS });
  assert.equal(sun.kind, "sprint");
  assert.ok(sun.laps >= 3 && sun.laps <= 5, "a 3-5 lap sprint, got " + sun.laps);
  assert.equal(sun.laps, W.challenge(WK_CAL, wkAt("2026-09-06T15:00:00Z"), { tracks: WK_TRACKS }).laps, "stable all Sunday");
  assert.equal(sun.weather, "dry"); assert.equal(sun.weatherSource, "default");
  const wet = W.challenge(WK_CAL, wkAt("2026-09-06T14:00:00Z"), { tracks: WK_TRACKS, raceWeather: "rain" });
  assert.equal(wet.weather, "rain"); assert.equal(wet.weatherSource, "real");
  assert.equal(W.challenge(WK_CAL, wkAt("2026-12-04T09:00:00Z"), { tracks: WK_TRACKS }).trackId, "abudhabi");
  assert.equal(W.challenge(WK_CAL, wkAt("2026-12-04T09:00:00Z"), { tracks: [{ id: "monza" }] }), null, "unplayable circuit: no card");
  assert.equal(W.challenge(WK_CAL, wkAt("2026-09-02T12:00:00Z"), { tracks: WK_TRACKS }), null, "no weekend: no card");
});

test("THIS WEEKEND: the pole target is locked and labelled until real qualifying has finished", () => {
  const opts = { tracks: WK_TRACKS, realPoleMs: 78792, lastYearPoleMs: 79012, referencePoleMs: 79800 };
  const before = W.challenge(WK_CAL, wkAt("2026-09-05T14:30:00Z"), opts).target;   // Q running
  assert.equal(before.source, "last-year"); assert.equal(before.label, "LAST YEAR'S POLE");
  assert.equal(before.ms, 79012); assert.equal(before.locked, true);
  const after = W.challenge(WK_CAL, wkAt("2026-09-05T15:10:00Z"), opts).target;
  assert.equal(after.source, "real"); assert.equal(after.label, "REAL POLE"); assert.equal(after.locked, false);
  const ref = W.poleTarget(WK_MONZA, wkAt("2026-09-05T11:00:00Z"), { referencePoleMs: 79800 });
  assert.equal(ref.source, "reference"); assert.equal(ref.label, "GAME REFERENCE POLE");
});

test("THIS WEEKEND: OpenF1 unavailable: no real pole falls back, never a blank or NaN target", () => {
  const t = wkAt("2026-09-05T16:00:00Z");   // after Q, but the fetch failed
  for (const realPoleMs of [undefined, null, NaN, 0, -1]) {
    const tgt = W.poleTarget(WK_MONZA, t, { realPoleMs, referencePoleMs: 79800 });
    assert.equal(tgt.source, "reference", "realPoleMs=" + realPoleMs);
  }
  assert.equal(W.poleTarget(WK_MONZA, t, {}), null, "no time at all: null, the card shows no target");
});

test("THIS WEEKEND: a timed race with no qualifying row yet still splits the days", () => {
  const row = { ...WK_MONZA, sessions: { fp1: WK_MONZA.sessions.fp1, r: WK_MONZA.sessions.r } };
  assert.equal(W.dayOf(row, wkAt("2026-09-04T12:00:00Z")), "fri");
  assert.equal(W.dayOf(row, wkAt("2026-09-05T09:00:00Z")), "sat");
  assert.equal(W.dayOf(row, wkAt("2026-09-06T02:00:00Z")), "sun");
});

test("THIS WEEKEND: every alias lands on a circuit file", () => {
  const ids = new Set(fs.readdirSync(path.join(ROOT, "js/circuits")).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)));
  for (const [jolpica, id] of Object.entries(W.ALIAS)) assert.ok(ids.has(id), jolpica + " -> " + id + " has no js/circuits file");
});

test("THIS WEEKEND: nextChange names every instant the card changes, and nothing after the last weekend", () => {
  const cal = [WK_MONZA], tracks = WK_TRACKS, seen = [];
  const label = (t) => W.challenge(cal, t, { tracks })?.kind || null;
  let t = wkAt("2026-09-01T00:00:00Z");
  for (let i = 0; i < 10 && Number.isFinite(t); i++) {
    const next = W.nextChange(cal, t);
    if (Number.isFinite(next)) { assert.notEqual(label(next), label(next - 1), new Date(next).toISOString()); seen.push(label(next)); }
    t = next;
  }
  assert.deepEqual(seen, ["hotlap", "pole", "sprint", null]);
  assert.equal(W.nextChange(cal, wkAt("2026-09-10T00:00:00Z")), Infinity);
});

/** The Schedule tab over the real RealWeekend, with the clock at `iso`; `launch` stands in for RealRace.launch. */
async function weekendTab(iso, { items = WK_CAL, launch = () => ({}) } = {}) {
  const now = wkAt(iso);
  class ClockDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const el = (tag, cls, text) => ({ tag, cls, textContent: text || "", attrs: {}, children: [], on: {}, classList: { add() {} },
    addEventListener(type, fn) { this.on[type] = fn; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; } });
  const launched = [], closed = [];
  const ctx = vm.createContext({ Date: ClockDate, RealWeekend: W, Log: { warn() {}, info() {} }, queueMicrotask() {},
    I18n: { t: (_k, _v, d) => d, date: (d) => d.toISOString() }, DataTabUtils: { RACE_MS: 4 * 3600e3 },
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] }, F1API: { schedule: async () => items },
    RealRace: { launch: (...a) => { launched.push(a); return launch(); } } });
  loadJs(ctx, "js/data/schedule.js", { tail: ";globalThis.S = DataSchedule;" });
  const wrap = await ctx.S.create({ el, emptyMsg: (t) => el("div", "empty", t), close: () => closed.push(1) }).loadSchedule();
  const card = wrap.children.find((n) => n.attrs["data-weekend"] === "card");
  if (!card) return { wrap, card: null };
  const [text, button] = card.children;
  return { wrap, card, text: text.children.map((n) => n.textContent), line: text.children[2], button, launched, closed };
}

test("THIS WEEKEND card: one event a day during the weekend, first on the tab, and no card outside it", async () => {
  const fri = await weekendTab("2026-09-04T12:00:00Z"), sat = await weekendTab("2026-09-05T12:00:00Z"), sun = await weekendTab("2026-09-06T12:00:00Z");
  assert.equal(fri.wrap.children[0], fri.card);
  assert.deepEqual(fri.text, ["THIS WEEKEND · Italian Grand Prix", "PRACTICE DAY HOTLAP", "One flying lap at MONZA. Your saved records do not change."]);
  assert.deepEqual(sat.text.slice(1), ["BEAT THE POLE", "One flying lap at MONZA. Beat the game's own pole time. Your saved records do not change."]);
  assert.equal(sun.text[1], "RACE DAY SPRINT");
  assert.equal(sun.text[2], "A " + W.challenge(WK_CAL, wkAt("2026-09-06T12:00:00Z"), { tracks: WK_TRACKS }).laps + "-lap race at MONZA.");
  assert.equal(fri.wrap.nextFlipAt, wkAt("2026-09-05T02:00:00Z"), "a cached tab turns with the day");
  for (const iso of ["2026-09-02T12:00:00Z", "2026-09-06T17:30:00Z"]) assert.equal((await weekendTab(iso)).card, null, iso);
  assert.equal((await weekendTab("2026-11-20T06:00:00Z")).card, null, "a circuit the game does not have: no card");
});

test("THIS WEEKEND card: START launches the day's event and closes the hub; a refused launch keeps it open and says so", async () => {
  const ok = await weekendTab("2026-09-05T12:00:00Z");
  ok.button.on.click();
  assert.equal(ok.launched.length, 1);
  assert.equal(ok.launched[0][1].weekend.kind, "pole");
  assert.equal(ok.launched[0][1].weekend.trackId, "monza");
  assert.equal(ok.closed.length, 1);
  for (const launch of [() => null, () => { throw new Error("no bundle"); }]) {
    const bad = await weekendTab("2026-09-05T12:00:00Z", { launch });
    bad.button.on.click();
    assert.equal(bad.closed.length, 0);
    assert.equal(bad.line.textContent, "Could not start. Please try again.");
  }
});

/** The real game at the title with the player's own race settings, then one weekend event launched the way the card does. */
async function weekendGame(kind, { opts, beforeLaunch, grid = "quali" } = {}) {
  // raceGrid: the shipped default. createGame pins "random", which never opens qualifying. The garage drive-out
  // moves on rendered frames, and a VM has none: its own setting turns it off.
  const g = await createGame({ track: "monza", carMeshes: false, storage: { raceGrid: grid, garageArrival: { enabled: false } } });
  const { G } = g;
  G.daily.stop(); G.quitToMenu();
  await g.settle(() => G.state === "menu", 2000);
  const Tracks = vm.runInContext("Tracks", g.ctx);
  G.trackIdx = Tracks.LIST.findIndex((t) => t.id === "spa");
  G.raceLaps = 7; G.raceWeather = "rain"; G.raceTimeOfDay = "night"; G.raceChangeable = true; G.duel = true; G.lastOut = true;
  G.simSeed(4321, 987654);
  const mine = () => ({ flow: G.flow, session: G.session, trackIdx: G.trackIdx, raceLaps: G.raceLaps, raceWeather: G.raceWeather, raceTimeOfDay: G.raceTimeOfDay,
    raceChangeable: G.raceChangeable, duel: G.duel, lastOut: G.lastOut, raceGrid: G.raceGrid, teamIdx: G.teamIdx, driverIdx: G.driverIdx, seed: G.seed, stream: G.simSeed(undefined, true) });
  const disk = () => { const s = g.ctx.localStorage, out = {}; for (let i = 0; i < s.length; i++) out[s.key(i)] = s.getItem(s.key(i)); return out; };
  const ghosts = vm.runInContext("[Ghost, InputGhost]", g.ctx);
  const before = { mine: mine(), disk: disk() };
  const at = { hotlap: "2026-09-04T12:00:00Z", pole: "2026-09-05T12:00:00Z", sprint: "2026-09-06T12:00:00Z" }[kind];
  const Weekend = vm.runInContext("RealWeekend", g.ctx);
  const ch = Weekend.challenge([WK_MONZA], wkAt(at), { tracks: Tracks.LIST });
  assert.equal(ch.kind, kind);
  beforeLaunch?.(g);
  assert.ok(vm.runInContext("RealRace", g.ctx).launch(null, { weekend: ch, ...opts }), "launched");
  if (!opts?.intro) assert.ok(await g.settle(() => G.state === "count" && G.track?.def?.id === "monza", 20000), "on the grid");
  const changed = () => { for (const t of ghosts) t.flush(); const now = disk(); return [...new Set([...Object.keys(now), ...Object.keys(before.disk)])].filter((k) => now[k] !== before.disk[k]).sort(); };
  return { g, G, Weekend, ch, before, mine, changed };
}
/** The VM pumps no frames or timers of its own. This runs them, so the real pre-race screen's own waits go on. */
function weekendPump() {
  let on = true;
  const pump = (fn) => { if (on) setImmediate(fn); return 0; };
  return { opts: { intro: true }, beforeLaunch: (g) => { g.ctx.requestAnimationFrame = g.ctx.setTimeout = pump; }, stop: () => { on = false; } };
}
/** Put the player just before the line with a lap on the clock, and drive over it. */
function weekendLap(g, seconds) {
  const { G } = g, p = G.player;
  g.apex.jump(0.02, 60, 0, { keepLap: true });
  g.apex.setInput({ throttle: true, steer: 0 });
  for (let i = 0; i < 90; i++) g.apex.step(1 / 60, 1);   // a tape long enough to save, if anything would save it
  g.apex.jump((G.track.total - 8) / G.track.total, 60, 0, { keepLap: true });
  p.lap = Math.max(p.lap, 1); p.lapTime = seconds; p.offT = 0;
  const from = p.lap;
  for (let i = 0; i < 600 && p.lap === from; i++) g.apex.step(1 / 60, 1);
  assert.equal(p.lap, from + 1, "the player crossed the line");
}

test("THIS WEEKEND: a finished pole lap writes no time-trial, medal, ghost, Daily or career record", async () => {
  const { g, G, Weekend, changed } = await weekendGame("pole");
  try {
    assert.equal(G.session, "tt"); assert.equal(G.flow, "gp"); assert.equal(G.raceLaps, 1);
    g.apex.go();
    weekendLap(g, 42);
    assert.ok(G.records.acceptedBest() < 43, "the lap counts for the event's own sheet");
    assert.equal(G.records.acceptedNewRecord(), false);
    const rows = Weekend.resultRows(G, { best: G.records.acceptedBest() }).map((r) => r.join(" "));
    assert.equal(rows[0], "GAME REFERENCE POLE " + G.fmtTime(G.referencePole("medal")));
    assert.ok(rows[1].startsWith("BEAT THE POLE BEATEN BY "), rows[1]);
    G.endRace();
    assert.deepEqual(changed().filter((k) => k !== "apex26.lastSession"), []);
  } finally { g.close(); }
});

test("THIS WEEKEND: pole day says the time to beat once per start", async () => {
  const { g, G } = await weekendGame("pole");
  try {
    const said = [], announce = G.announce;
    G.announce = (m, ...rest) => { said.push(m); return announce(m, ...rest); };
    const line = "GAME REFERENCE POLE " + G.fmtTime(G.referencePole("medal"));
    const times = () => said.filter((m) => m === line).length;
    g.apex.go(); g.step(120);
    assert.equal(times(), 1, "once, however many frames run");
    await G.startRace();
    await g.settle(() => G.state === "count", 20000);
    g.step(1); g.apex.go(); g.step(120);
    assert.equal(times(), 2, "and again after a restart");
  } finally { g.close(); }
});

test("THIS WEEKEND: a finished sprint writes no Daily, career, badge or time-trial record", async () => {
  const { g, G, Weekend, ch, changed } = await weekendGame("sprint");
  try {
    assert.equal(G.session, "race"); assert.equal(G.flow, "gp"); assert.equal(G.duel, false); assert.equal(G.lastOut, false);
    assert.equal(G.lapsTarget, ch.laps); assert.ok(G.cars.length > 2, "the full field");
    g.apex.go(); g.step(30);
    const P = G.player;
    P.lap = G.lapsTarget; P.finished = true; P.finishT = 100;
    G.endRace();
    assert.equal(Weekend.resultRows(G, { place: P.finPos, of: G.cars.length })[0].join(" "), "RACE DAY SPRINT P1 OF " + G.cars.length);
    assert.deepEqual(changed().filter((k) => k !== "apex26.lastSession"), []);
  } finally { g.close(); }
});

for (const grid of ["quali", "rev10"]) {
  test(`THIS WEEKEND: the card's sprint goes to the grid, not to qualifying, with the player's grid rule at ${grid}`, async () => {
    const pump = weekendPump();
    const { g, G, Weekend, before, mine, changed } = await weekendGame("sprint", { ...pump, grid });
    try {
      const sheet = g.ctx.document.getElementById("quali");
      let qualified = false;
      await g.settle(() => (qualified ||= G.session === "quali" || !sheet.hidden) || G.state === "count", 20000);
      assert.equal(qualified, false, "no qualifying sheet"); assert.equal(G.state, "count"); assert.equal(G.session, "race");
      assert.equal(G.track.def.id, "monza");
      G.quitToMenu();
      await g.settle(() => G.state === "menu", 2000);
      assert.equal(G.raceGrid, grid); assert.equal(Weekend.running(), null);
      assert.deepEqual(mine(), before.mine);
      assert.deepEqual(changed().filter((k) => k !== "apex26.lastSession"), ["apex26.flySkips"], "only the flyby's own skip count, as before any race");
    } finally { pump.stop(); g.close(); }
  });
}

for (const [when, act] of [["mid-lap", (g) => { g.apex.go(); g.step(60); }], ["in the countdown", () => {}]]) {
  test(`THIS WEEKEND: quitting ${when} gives the player's own race settings back`, async () => {
    const { g, G, Weekend, before, mine } = await weekendGame("sprint");
    try {
      assert.notEqual(mine().raceLaps, before.mine.raceLaps, "the event runs its own distance");
      act(g);
      G.quitToMenu();
      await g.settle(() => G.state === "menu", 2000);
      assert.equal(Weekend.running(), null);
      assert.deepEqual(mine(), before.mine);
    } finally { g.close(); }
  });
}

test("THIS WEEKEND: an abandoned pre-race screen ends the event, and the next time-trial lap is saved", async () => {
  const pump = weekendPump();
  const { g, G, Weekend, before, mine, changed } = await weekendGame("pole", pump);
  try {
    const overlay = g.ctx.document.getElementById("overlay");
    assert.equal(Weekend.running()?.kind, "pole"); assert.equal(G.state, "menu"); assert.equal(overlay.hidden, true, "the real pre-race screen is up");
    G.difficulty = G.difficulty === "hard" ? "easy" : "hard";   // a setting moving under the intro makes it stale
    await g.settle(() => !overlay.hidden, 20000);
    assert.equal(overlay.hidden, false, "the title is back"); assert.equal(G.state, "menu");
    assert.equal(Weekend.running(), null);
    assert.deepEqual(mine(), before.mine);
    vm.runInContext("GameModes", g.ctx).enter(G, "tt");
    await G.startRace();
    await g.settle(() => G.state === "count", 20000);
    g.apex.go();
    weekendLap(g, 42);
    assert.equal(G.records.acceptedNewRecord(), true);
    assert.deepEqual(changed(), ["apex26.ghost.v1", "apex26.inputGhost.v1", "apex26.ttMedals.v1", "apex26.ttlb.spa"], "an ordinary lap is a record again");
  } finally { pump.stop(); g.close(); }
});

test("THIS WEEKEND: a launch that throws puts the settings back and reports nothing started", async () => {
  const { g, G, Weekend, ch, before, mine } = await weekendGame("hotlap");
  try {
    G.quitToMenu();
    const ev = Weekend.createEvent(G), own = mine();
    assert.equal(ev.launch(ch, () => { throw new Error("boom"); }), null);
    assert.deepEqual(mine(), own); assert.equal(own.raceLaps, before.mine.raceLaps);
    assert.equal(ev.launch({ ...ch, trackId: "nowhere" }, () => {}), null);
    assert.equal(Weekend.running(), null);
  } finally { g.close(); }
});

// #16308: OpenF1 writes "ZHOU Guanyu" and "Nyck DE VRIES"; the row's own last_name says which words are the surname.
for (const [how, strip] of [["from last_name", false], ["from a saved script without one", true]]) test(`Zhou and De Vries keep their surnames in every line, ${how} (#16308)`, () => {
  const { R, Teams, ctx } = load();
  const raw = host(FIXTURE); raw.session.meeting_name = FIXTURE.meeting_name;
  const rename = (num, full_name, last_name, name_acronym) => Object.assign(raw.drivers.find((d) => d.driver_number === num), { full_name, last_name, name_acronym });
  rename(63, "ZHOU Guanyu", "Zhou", "ZHO"); rename(12, "Nyck DE VRIES", "De Vries", "DEV");
  const script = vm.runInContext("DataRealRaceScript", ctx).build(raw, (name) => Teams.LIST.find((t) => String(name).toLowerCase().includes(t.name.toLowerCase().split(" ")[0])) || null, TRACKS);
  if (strip) for (const d of script.drivers) delete d.surname;
  const of = (code) => script.drivers.find((d) => d.code === code);
  assert.deepEqual(["ZHO", "DEV"].map((c) => R.situation(script, 20, c, 51).you.surname), ["Zhou", "De Vries"]);
  const cars = makeCars(Teams), { G } = makeG(Teams, cars), rr = R.create(G);
  const before = host(cars.map((c) => [c.code, c.name, c.surname ?? null]));
  rr.stage(script, { seat: "ZHO" }); G.state = "count"; rr.update(1 / 60);
  const zho = cars.find((c) => c.code === "ZHO"), dev = cars.find((c) => c.code === "DEV");
  for (const f of ["js/audio/radio-voice.js", "js/race/radio-lines.js", "js/audio/announcer-script.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const RL = vm.runInContext("RadioLines", ctx), AS = vm.runInContext("AnnouncerScript", ctx);
  const PaceArmed = vm.runInContext("RealRacePace", ctx);
  assert.equal(zho.surname, undefined); assert.equal(dev.surname, undefined);
  assert.deepEqual([zho, dev].map((c) => PaceArmed.carSurname(c)), ["Zhou", "De Vries"]);
  assert.deepEqual([zho, dev].map((c) => RL.surname(c)), ["ZHOU", "DE VRIES"]);
  assert.equal(AS.surnameOf(zho) + "/" + AS.surnameOf(dev), "Zhou/De Vries");
  const wrap = [...AS.wrapRows({ event: "", n: 20, winner: { name: dev.name, surname: PaceArmed.carSurname(dev) }, second: { name: zho.name, surname: PaceArmed.carSurname(zho) }, margin: 2, fastest: { name: zho.name, surname: PaceArmed.carSurname(zho), time: 92.4 } }, false),
    ...AS.wrapRows({ event: "", n: 20, winner: { name: dev.name, surname: PaceArmed.carSurname(dev) }, margin: 2, fastest: { name: zho.name, surname: PaceArmed.carSurname(zho), time: 92.4 } }, true)].join(" ");
  const has = (bit) => wrap.split(bit).length > 1;
  assert.equal(has("ahead of Zhou."), true);
  assert.equal(has("Fastest lap to Zhou,"), true);
  assert.equal(has("De Vries wins it by 2.0 seconds."), true);
  assert.equal(has("Fastest lap for Zhou."), true);
  // The two readers outside the voice files: the results card's closest-gap line, and the radio card with no Captions.
  const SHEET = "js/ui/results-sheet.js", BANNER = "js/race/announce-banner.js", src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const margin = vm.runInContext("((correctedFinish, tr) => " + fnSource(src(SHEET), "function finishMargin(") + ")", ctx, { filename: absSrc(SHEET) })(
    (d) => d.finishT, (_key, vars, text) => text.replace(/\{(\w+)\}/g, (_m, k) => vars[k]));
  const gapTo = (rival) => margin([{ name: "Test Driver", lap: 51, finishT: 100 }, rival], 0, () => null, (c) => c === rival ? { lap: 51, finishT: 102 } : c);
  assert.deepEqual([zho, dev].map(gapTo), ["BEAT ZHOU BY 2.0 s", "BEAT DE VRIES BY 2.0 s"]);
  assert.equal(gapTo({ name: "Lewis Hamilton" }), "BEAT HAMILTON BY 2.0 s", "a car no script names keeps its last word");
  assert.equal(vm.runInContext("typeof Captions", ctx), "undefined");
  const radioWho = vm.runInContext("((deps) => " + fnSource(src(BANNER), "function radioWho(kind)") + ")", ctx, { filename: absSrc(BANNER) });
  assert.deepEqual([zho, dev, { name: "Lewis Hamilton" }, { code: "TST" }, {}, null].map((c) => radioWho({ player: () => c })("race")),
    ["ZHOU · RADIO", "DE VRIES · RADIO", "HAMILTON · RADIO", "TST · RADIO", "RADIO", "RADIO"]);
  const Pace = vm.runInContext("RealRacePace", ctx);
  assert.deepEqual([of("ZHO"), of("DEV")].map((d) => Pace.surnameOf(d)), ["Zhou", "De Vries"]);
  rr.stop();
  assert.deepEqual([zho, dev].map((c) => PaceArmed.carSurname(c)), ["", ""]);
  assert.deepEqual(host(cars.map((c) => [c.code, c.name, c.surname ?? null])), before, "the roster comes back whole");
});
