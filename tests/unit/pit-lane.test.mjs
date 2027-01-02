/* pit-lane.test.mjs — the pit lane's pure geometry, in a VM.
 *
 * The state machine and the measured pit loss are a browser concern
 * (tests/specs/pit-lane.spec.js). What is checkable here is the part that has to
 * be right on every circuit in the roster (Tracks.LIST) before anything is driven:
 *
 *  - the window WRAPS the start/finish line, because that is where every
 *    circuit's pit straight is. A naive `s >= a && s <= b` is wrong for every
 *    lane in the game, and would silently put the entry three quarters of a lap
 *    from the exit;
 *  - the lane is measured in METRES, not as a fraction of the lap, so Spa's
 *    7 km lap does not get a pit lane twice Monaco's;
 *  - a short circuit cannot be swallowed by its own pit lane;
 *  - the lane touches NO geometry. `hw`, both boundaries and the road mesh come
 *    out of `zoneOf` untouched, and the zone carries no WIDTH and no ROOM.
 *    Two earlier cuts did: one forced the pit-side boundary open and put it
 *    through Monaco's buildings (lap distance jumped 250 m when a car ran wide),
 *    the other fitted the lane to existing room and found 2.4 m at Monza — the
 *    scenery's pit WALL — i.e. no lane anywhere. The lane is a state now.
 *
 *    The zone DOES carry a `side` since the pit button was removed, and that is
 *    deliberate rather than a relapse. A side used only to read the DRIVER'S
 *    STEERING at the entry is not a lane in space: it moves no boundary, places
 *    nothing, and `inLane` is still a state and not a half-plane — which is the
 *    invariant that actually killed the first attempt, and the one asserted
 *    below. A `laneW` or a `room` would still be the relapse.
 *
 * Run: node --test tests/unit/pit-lane.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { createRequire } from "node:module";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  // Tracks is only reached at call time (hwAt), and none of the pure geometry
  // below touches it — a stub keeps the VM honest about that.
  ctx.Tracks = { sample: () => { throw new Error("pure geometry must not sample the track"); } };
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  // The pit complex model (TrackPit) is what PitLane reads its pitch and, on
  // a built track, its window and row from — loaded beside it, as the game does.
  vm.runInContext(readFileSync(join(ROOT, "js/track/core/pit.js"), "utf8"), ctx, { filename: absSrc("js/track/core/pit.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-geom.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8").replace(/^const RaceControl\b/m, "var RaceControl"), ctx, { filename: absSrc("js/race/race-control.js") });   // RaceControl.isOut (#7883 R2)
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), ctx, { filename: absSrc("js/race/session-kind.js") });   // SessionKind (#7930)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-lane.js") });
  return vm.runInContext("PitLane", ctx);
}
const P = load();
const TP = (() => {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  vm.runInContext(readFileSync(join(ROOT, "js/track/core/pit.js"), "utf8"), ctx, { filename: absSrc("js/track/core/pit.js") });
  return vm.runInContext("TrackPit", ctx);
})();

/** A built-track stand-in: n nodes, a constant half-width, a chosen length. */
function fakeTrack({ total = 5386, n = 1346, hw = 7, runoff = 9, def = {} } = {}) {
  const t = { total, n, def, hw: new Float32Array(n), barL: new Float32Array(n), barR: new Float32Array(n) };
  for (let k = 0; k < n; k++) { t.hw[k] = hw; t.barL[k] = hw + runoff; t.barR[k] = hw + runoff; }
  return t;
}

test("PitGeom.EXIT_WALL_W is TrackPit.EXIT_WALL_W, and its bare-VM fallback agrees (#12507 R7)", () => {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/track/core/pit.js"), "utf8"), ctx, { filename: absSrc("js/track/core/pit.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-geom.js") });
  const [geomW, pitW] = vm.runInContext("[PitGeom.EXIT_WALL_W, TrackPit.EXIT_WALL_W]", ctx);
  assert.equal(geomW, pitW);
  // A bare VM (no TrackPit) must not see a different exit wall.
  const bare = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(bare);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), bare, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), bare, { filename: absSrc("js/race/pit-geom.js") });
  assert.equal(vm.runInContext("PitGeom.EXIT_WALL_W", bare), pitW, "fallback = TrackPit's value");
});

test("pit wall limits retain the strict threshold and cap a taper across the lap seam on either side", () => {
  for (const side of [-1, 1]) {
    const reads = [];
    const watchWidths = (name, widths) => new Proxy(widths, {
      get(values, key) {
        assert.notEqual(key, "2", `${name} read outside the keep window`);
        reads.push(`${name}:${key}`);
        return values[key];
      },
    });
    const track = {
      n: 6,
      hw: watchWidths("road", [7, 7, 0, 20, 7, 7]),
      barL: Array(6).fill(30),
      barR: Array(6).fill(30),
      pit: { side, keep: [1, 1, 0, 1, 1, 1], w: watchWidths("pit", [2.1, 5, 0, 2.1, 4, 2]), off: { fastOut: 1, workOut: 1 } },
    };
    TP.openBoundary(track);
    const [pitSide, otherSide] = side > 0 ? [track.barR, track.barL] : [track.barL, track.barR];
    // A 2.1 m lane meets the threshold at node 0 and just exceeds it at node
    // 3 in the original arithmetic. Nodes 5 and 0 share a taper cap.
    assert.deepEqual(pitSide, [11.1, 11.1, 30, 21.200000000000003, 10.1, 11.1]);
    assert.deepEqual(otherSide, Array(6).fill(30));
    assert.deepEqual(reads.slice(0, 3), ["road:0", "pit:0", "road:0"]);
  }
});

test("the window wraps the start/finish line", () => {
  const t = fakeTrack({ total: 5386 });
  const z = P.zoneOf(t);
  assert.ok(z.sIn > z.sOut, "entry must be BEFORE the line (a high s) and exit after it (a low one)");
  assert.equal(z.sIn, 5386 - P.ENTRY_M, "the entry sits ENTRY_M before the line");
  assert.equal(z.sOut, P.EXIT_M, "the exit sits EXIT_M after it");
  // Inside: just before the line, on the line, just after it.
  for (const s of [5386 - 10, 0, 5, P.EXIT_M - 1]) {
    assert.ok(P.inWindow(z, s, t.total), `s=${s} should be inside the wrapped window`);
  }
  // Outside: the whole rest of the lap.
  for (const s of [P.EXIT_M + 1, 1000, 2700, 5386 - P.ENTRY_M - 1]) {
    assert.ok(!P.inWindow(z, s, t.total), `s=${s} should be outside the window`);
  }
});

test("throughM runs 0 at the entry to lenM at the exit, across the wrap", () => {
  const t = fakeTrack({ total: 5386 });
  const z = P.zoneOf(t);
  assert.equal(P.throughM(z, z.sIn, t.total), 0);
  assert.ok(Math.abs(P.throughM(z, 0, t.total) - P.ENTRY_M) < 1e-6, "the line itself is ENTRY_M into the lane");
  assert.ok(Math.abs(P.throughM(z, z.sOut, t.total) - z.lenM) < 1e-6, "the exit is the full lane length in");
  // The box is between the two, and before the line (real boxes are).
  const box = P.throughM(z, z.sBox, t.total);
  assert.ok(box > 0 && box < z.lenM, "the box must be inside the lane");
  assert.ok(box < P.ENTRY_M, "the box sits before the start/finish line");
});

test("the lane is the same LENGTH on a long circuit and a short one", () => {
  // The whole reason it is measured in metres. As a fraction of the lap, Spa's
  // lane would be twice Monaco's — a pit lane is a building, not a share of a
  // circuit.
  const spa = P.zoneOf(fakeTrack({ total: 7004 }));
  const monaco = P.zoneOf(fakeTrack({ total: 3337 }));
  assert.equal(spa.lenM, monaco.lenM, "lane length must not scale with lap length");
  assert.equal(spa.lenM, P.ENTRY_M + P.EXIT_M);
});

test("a short circuit is not swallowed by its own pit lane", () => {
  // A 900 m test oval would otherwise get a 450 m lane — half the lap spent
  // under the limiter, which is not a pit stop, it is a different game.
  const z = P.zoneOf(fakeTrack({ total: 900 }));
  assert.ok(z.lenM <= 900 / 3 + 1e-6, `the window must stay inside a third of the lap, got ${z.lenM}`);
  assert.ok(z.lenM > 0);
});

test("a street circuit gets the lower speed limit", () => {
  const open = P.zoneOf(fakeTrack({ def: {} }));
  const street = P.zoneOf(fakeTrack({ def: { street: true } }));
  assert.equal(open.limitFrac, P.LIMIT_FRAC, "80 km/h of the envelope on a permanent circuit");
  assert.equal(street.limitFrac, P.LIMIT_FRAC_STREET, "60 km/h on a street circuit — Monaco, Singapore, Melbourne, Zandvoort");
  assert.ok(street.limitFrac < open.limitFrac);
});

test("a circuit def can override every field, and none does yet", () => {
  const z = P.zoneOf(fakeTrack({ total: 5000, def: { pitZone: { entryM: 200, exitM: 50, boxM: 60, boxS: 3, limitFrac: 0.2 } } }));
  assert.equal(z.lenM, 250);
  assert.equal(z.boxS, 3);
  assert.equal(z.limitFrac, 0.2);
  assert.equal(P.throughM(z, z.sBox, 5000), 200 - 60, "boxM is measured back from the line");
});

test("a built pit model owns the window and the side; the def wins only boxM, limitFrac, boxS (#11383 P1)", () => {
  // The model branch of zoneOf honours a documented SUBSET of def.pitZone: the
  // window and the side are road geometry the model already laid down, so a
  // def asking for the other side (or another window) does not move the lane.
  const t = fakeTrack({ total: 5000, def: { pitZone: { side: -1, entryM: 200, exitM: 50, boxM: 60, boxS: 3, limitFrac: 0.2 } } });
  t.pit = { sIn: 4600, sOut: 120, lenM: 520, limitKph: 80, side: 1 };
  const z = P.zoneOf(t);
  assert.equal(z.side, 1, "the model's side wins over def.pitZone.side");
  assert.equal(z.sIn, 4600, "the model's entry wins over def.pitZone.entryM");
  assert.equal(z.sOut, 120, "the model's exit wins over def.pitZone.exitM");
  assert.equal(z.lenM, 520);
  assert.equal(z.boxS, 3, "boxS is not geometry: the def wins");
  assert.equal(z.limitFrac, 0.2, "limitFrac is not geometry: the def wins");
  assert.equal(z.sBox, 5000 - 60, "boxM is not geometry: the def wins");
});

test("zoneOf reads the track but never writes it", () => {
  // The lane is a STATE, not a place (js/race/pit-lane.js explains what that
  // cost and why). Nothing here may touch geometry: an earlier cut forced the
  // pit-side boundary open and put it through Monaco's buildings, jumping lap
  // distance 250 m when a car ran wide.
  const t = fakeTrack({ hw: 7, runoff: 9 });
  const hwBefore = Float32Array.from(t.hw);
  const rBefore = Float32Array.from(t.barR);
  const lBefore = Float32Array.from(t.barL);
  P.zoneOf(t);
  assert.deepEqual([...t.hw], [...hwBefore], "`hw` must not move — the racing line, the road mesh and the AI all read it");
  assert.deepEqual([...t.barR], [...rBefore], "no boundary may move");
  assert.deepEqual([...t.barL], [...lBefore]);
});

test("the zone carries no lane WIDTH and no ROOM — the two that killed cut one", () => {
  // The guard against quietly re-growing a lane in space. A width or a room
  // measurement is the relapse: the first needs the barrier story (it put
  // Monaco's boundary through the buildings), the second found 2.4 m at Monza
  // and therefore no lane anywhere.
  const z = P.zoneOf(fakeTrack({}));
  for (const k of ["laneW", "room", "ok"]) {
    assert.equal(k in z, false, `zone.${k} is lateral geometry and must not exist`);
  }
});

test("…but it DOES carry a side, and the side reads the driver rather than the road", () => {
  // Since the pit button was removed, a stop is called by steering in — so the
  // module has to know which way "in" is. That is not a lane in space, and this
  // is the pair of assertions that keeps the difference honest.
  const z = P.zoneOf(fakeTrack({}));
  assert.equal(z.side, P.PIT_SIDE, "+1 is where js/track/tracks.js puts the pit building");
  assert.equal(P.zoneOf(fakeTrack({ def: { pitZone: { side: -1 } } })).side, -1, "a circuit may say otherwise");
  assert.equal(P.zoneOf(fakeTrack({ def: { pitZone: { side: 7 } } })).side, P.PIT_SIDE, "and nonsense falls back");
  // The invariant that actually matters: inLane is a STATE. A half-plane test
  // is what made a beached car read as pitting and broke the auto-rescue.
  const src = readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8");
  const inLane = src.slice(src.indexOf("function inLane(c)"));
  assert.ok(/pitState === "lane"/.test(inLane.slice(0, 200)), "inLane stopped being a state");
  assert.ok(!/\.hw|_smp/.test(inLane.slice(0, 200)), "inLane grew a lateral test again");
});

test("the box is a LENGTH of lane, not a point", () => {
  // Without a tolerance the latch is a knife edge on `at >= boxAt`: a driver
  // braking onto the mark stops centimetres short, the stop never fires, and the
  // car sits stationary in the pits forever. Measured exactly that way.
  assert.ok(P.BOX_TOL >= 4, "a box shorter than a car is a trap, not a box");
  const z = P.zoneOf(fakeTrack({}));
  assert.ok(P.BOX_TOL < P.throughM(z, z.sBox, 5386),
    "the tolerance must not reach back past the lane entry");
});

test("the stop needs the car to be genuinely stopped, not merely slow", () => {
  // Blowing through the box at the pit limit must MISS the stop, exactly as it
  // would in the real thing. The threshold is a fraction of the envelope so it
  // rides OVERALL SPEED like the limiter.
  assert.ok(P.BOX_SPEED_FRAC > 0 && P.BOX_SPEED_FRAC < P.LIMIT_FRAC,
    "the box threshold must be well under the pit limit, or a car at the limit would 'stop'");
});

// ── Committing to the stop, without a button ────────────────────────────────
// There is no pit control: you call a stop by holding the car on the pit side
// at the entry. The whole difficulty is telling that apart from a car that
// merely ran wide there — the exact failure the half-plane `inLane` had — so
// most of what follows is a way of NOT meaning it.

test("there is no pit control anywhere — the stop is a line you take", () => {
  const input = readFileSync(join(ROOT, "js/input/input.js"), "utf8");
  assert.ok(!/pitToggle|consumePitToggle|btn-pit/.test(input),
    "a pit control came back in the input layer");
  assert.ok(!/btn-pit/.test(readFileSync(join(ROOT, "index.html"), "utf8")),
    "the on-screen PIT button came back");
  assert.ok(!/"pit"|'pit'/.test(input), "a PIT keybind or gamepad bind came back");
});

test("the commitment gesture is deliberate to make and still possible to make", () => {
  assert.ok(P.COMMIT_S >= 0.3, "a shorter hold than this is a wobble, not a decision");
  assert.ok(P.COMMIT_S <= 1.2, "a longer one and the entry is gone before you have committed");
  assert.ok(P.LANE_W >= 2.5, "a lane narrower than a car is not a lane");
  assert.ok(P.LANE_W < 7, "the lane must not swallow the racing surface it sits beside");
  const z = P.zoneOf(fakeTrack({}));
  assert.ok(P.COMMIT_M < z.lenM, "the entry road must be shorter than the whole window");
  assert.ok(P.COMMIT_M < P.throughM(z, z.sBox, 5386),
    "committing AT the box is too late to have driven in");
});

// A live session whose track samples a constant half-width. `committing` is the
// ONE place this module samples the track, so a counting stub proves that too.
function commitSession({ hw = 7, vTop = 60, total = 5386, weather = "dry", real = null } = {}) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  let samples = 0;
  // `real` = { Tracks, track }: a circuit built by the engine, for tests that
  // need the true pit ribbon (the stub above has none).
  ctx.Tracks = real ? real.Tracks : { sample: (t, s2, out) => { samples++; out.hw = hw; return out; } };
  // Committing picks the set the crew will fit, which reaches both of these at
  // call time. Minimal stubs: the choice itself is tyre-model.test.mjs's job.
  ctx.TyreModel = {
    treadFor: (w) => w === "rain" ? 2 : 0,
    classForTread: (t) => t === 2 ? "wet" : "medium",
    lifeLaps: () => 30,
    AI_CLASS: { medium: { life: 0.74 }, wet: { life: 0.72 } },
  };
  ctx.Parts = { CATALOG: [{ id: "tyres", options: [
    { id: "medium", cost: 0 }, { id: "soft", cost: 0 }, { id: "wet", cost: 0 },
  ] }] };
  // The AI's planner, for think(): the plan fires on its lap and not before.
  ctx.AiStrategy = { pitNow: (x) => (x.wrongTread ? "weather" : x.wear >= 1 ? "worn" : x.lapsToStop <= 0 && x.stopsLeft > 0 ? "plan" : ""),
                  compoundFor: () => "medium", STRAT: { CAUTION_REACH: 6, FUEL_WEAR: 0.22, get TEMPER() { return realStrategy().STRAT.TEMPER; } }, wornPays: realWornPays,
                  // The reach gates are the REAL ones: pitNow's own rule, which think() asks first (#7896).
                  cautionWindow: (l) => realStrategy().cautionWindow(l),
                  cautionReach: (l, n, k) => realStrategy().cautionReach(l, n, k),
                  rivalReach: (n, k, w) => realStrategy().rivalReach(n, k, w),
                  strategyTemper: (c) => realStrategy().strategyTemper(c) };
  // The garage row order. Real Teams.LIST is 12 entries; the count is what sets
  // how wide the row is, so the stub carries the same number rather than a
  // convenient few — a row that fits at 4 teams and not at 12 is the bug.
  ctx.Teams = { LIST: ["mercedes", "ferrari", "mclaren", "redbull", "alpine",
                       "racingbulls", "haas", "williams", "audi", "astonmartin",
                       "cadillac", "custom"].map((id) => ({ id })) };
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  if (real) vm.runInContext(readFileSync(join(ROOT, "js/track/core/pit.js"), "utf8"), ctx, { filename: absSrc("js/track/core/pit.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-geom.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8").replace(/^const RaceControl\b/m, "var RaceControl"), ctx, { filename: absSrc("js/race/race-control.js") });   // RaceControl.isOut (#7883 R2)
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), ctx, { filename: absSrc("js/race/session-kind.js") });   // SessionKind (#7930)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-lane.js") });
  const Pl = vm.runInContext("PitLane", ctx);
  const track = real ? real.track : { total, n: 1346, def: {} };
  const said = [];
  const fitted = [];
  const records = {
    medium: { id: "medium", code: "M", life: 0.74, tread: 0 },
    soft: { id: "soft", code: "S", life: 0.55, tread: 0 },
    wet: { id: "wet", code: "W", life: 0.72, tread: 2 },
  };
  const G = {
    track, vTop: () => vTop, lapsTarget: 25, raceWeather: weather,
    // The speedo's scale (vStd · 3.6, VMAX 72): PACE cancels, so a limit of
    // 22.2 m/s at this stub's vTop 60 still reads the painted 80 km/h. The cue
    // prints this, not raw m/s — see limitKphShown.
    dashKph: (v) => (v * 72 / vTop) * 3.6,
    announce: (m) => said.push(m),
    // spent() reads the CAR, not a constant: the cue's whole job is to stay
    // quiet on a fresh set and speak on a used one, and a stub that always
    // says 0 would let a broken cue pass every test below.
    tyres: { on: () => true, spent: (car) => (car && car.tyreWear) || 0, fit: (_car, record) => fitted.push(record),
             classRecord: (id) => records[id] || records.medium,
             optionRecord: (o) => records[o.id] || records.medium,
             // How long a set lasts AT THE SETTING IN FORCE — what a strategy
             // plans against. The stub stands in for TyreModel's own, which
             // divides the nominal life by LEVELS[level]; this fixture runs at
             // `real` (1.0), so nominal is the right answer here.
             planLaps: (life, lapsTarget) => Math.max(4, (life || 0.88) * Math.max(1, lapsTarget || 1)) },
    cautionInfo: () => ({ level: 0 }),
    cars: [], ranked: [],
  };
  const pits = Pl.create(G);
  const zone = Pl.zoneOf(track);
  // A car in the entry, on the pit side, at racing speed — i.e. committing.
  const car = (over) => ({
    local: true, human: true, speed: 40, lap: 3, s: zone.sIn + 20,
    x: hw * over * zone.side, offroad: false, wrongWay: false, rescueT: 0,
    tyre: { code: "M", tread: 0 }, pitState: "none",
  });
  return { Pl, pits, zone, car, said, fitted, records, hw, G, ctx, samples: () => samples };
}

test("holding the line into the pits calls the stop", () => {
  const { pits, car, said } = commitSession();
  const c = car(0.9);
  // One tick short of the dwell: not yet committed. A pit stop must not be
  // something you fall into halfway through a corner-exit drift.
  pits.update(c, P.COMMIT_S * 0.8);
  assert.equal(!!c.pitArmed, false, "committed before the dwell elapsed");
  pits.update(c, P.COMMIT_S * 0.4);
  assert.equal(c.pitArmed, true, "holding the line did not call the stop");
  assert.equal(c.pitState, "lane", "the limiter must come on the same tick");
  assert.ok(said.some((m) => /LIMITER ON/.test(m)),
    `with no button to press, the limiter needs saying: ${said.join(" | ")}`);
});

test("turning tyre wear off releases every pit-owned state", () => {
  const { pits, G } = commitSession();
  G.tyres.on = () => false;
  for (const state of ["lane", "box", "out"]) {
    const c = {
      pitState: state, pitArmed: true, pitCommitted: true, pitT: 2,
      pitOutT: 1, pitNext: { id: "soft" }, pitPos0: 4, pitWorked: 15,
    };
    pits.update(c, 1 / 60);
    assert.equal(c.pitState, "none", `${state} survived after the feature was disabled`);
    assert.equal(c.pitArmed, false);
    assert.equal(c.pitT, 0);
    assert.equal(c.pitNext, null);
    assert.equal(pits.inLane(c), false);
    assert.equal(pits.held(c), false);
  }
});

test("a car that merely RUNS WIDE at the entry does not get pitted", () => {
  // The failure that killed the half-plane test, refused three ways over.
  const { pits, car, hw } = commitSession();
  // 1. Not far enough over — a drift, not a line. The threshold on a painted
  // lane is the lane's inner edge, so straddle it by a centimetre each way.
  const edgeAt = (hw - P.laneWidth(hw)) / hw;
  const drift = car(edgeAt - 0.01 / hw);
  for (let i = 0; i < 20; i++) pits.update(drift, 0.1);
  assert.equal(!!drift.pitArmed, false, "a drift toward the pit wall called a stop");
  const over = car(edgeAt + 0.01 / hw);
  for (let i = 0; i < 20; i++) pits.update(over, 0.1);
  assert.equal(!!over.pitArmed, true, "a car held just inside the painted lane called no stop");
  // 2. Far enough, but not HELD — the dwell resets the moment the car comes back.
  const wobble = car(0.9);
  pits.update(wobble, P.COMMIT_S * 0.8);
  wobble.x = 0;
  pits.update(wobble, P.COMMIT_S * 0.8);
  assert.equal(!!wobble.pitArmed, false, "a transient run-wide called a stop");
  wobble.x = 0.9 * 7;
  pits.update(wobble, P.COMMIT_S * 0.8);
  assert.equal(!!wobble.pitArmed, false, "the dwell did not restart after the car came back");
  // 3. On the WRONG side. Running wide left is not a pit entry.
  const other = car(0.9); other.x = -other.x;
  for (let i = 0; i < 20; i++) pits.update(other, 0.1);
  assert.equal(!!other.pitArmed, false, "running wide away from the pits called a stop");
});

test("a spun, beached, reversing or parked car commits to nothing", () => {
  // The beached-car case from the module header, refused by construction: it is
  // what broke the auto-rescue when `inLane` was a half-plane.
  const { pits, car } = commitSession();
  for (const [name, over] of [["offroad", { offroad: true }], ["wrongWay", { wrongWay: true }],
                              ["rescuing", { rescueT: 2 }], ["parked", { speed: 0 }],
                              ["crawling", { speed: 3 }]]) {
    const c = Object.assign(car(0.95), over);
    for (let i = 0; i < 20; i++) pits.update(c, 0.1);
    assert.equal(!!c.pitArmed, false, `a ${name} car called a pit stop`);
  }
});

test("you can commit anywhere UP TO YOUR OWN BOX — the grid included", () => {
  // The rule used to be "the first COMMIT_M metres only": past the entry road
  // you were deemed to be racing the straight. That made a stop from a STANDING
  // START impossible, because the grid sits inside the window — TrackMesh puts
  // pole GRID_POLE_M before the line, so on any circuit whose entry runs longer
  // than that every car begins past the entry road. The bound is now your own
  // box, which is the only place the commitment has anything to mean.
  const { pits, zone, car } = commitSession();
  const L = 5386;
  const wrap = (v) => ((v % L) + L) % L;
  const boxAt = pits.boxThroughFor(car(0.95));

  // 1. Mid-window, well past the old entry road, with lane left in front.
  const mid = car(0.95);
  mid.s = wrap(zone.sIn + P.COMMIT_M + 30);
  for (let i = 0; i < 20; i++) pits.update(mid, 0.1);
  assert.equal(mid.pitArmed, true, "holding the line mid-window did not call the stop");

  // 2. From POLE. This is the case the old rule refused outright, and the one
  //    the anchoring in boxThroughFor exists to make reachable.
  const pole = car(0.95);
  pole.s = wrap(-P.GRID_POLE_M);
  const poleAt = P.throughM(zone, pole.s, L);
  assert.ok(poleAt > P.COMMIT_M,
    `the fixture must put the grid past the OLD entry road or this proves nothing (${poleAt})`);
  assert.ok(boxAt - poleAt >= P.COMMIT_CLEAR,
    `pole must have a commitment's run-up to its box: box ${boxAt}, pole ${poleAt}`);
  for (let i = 0; i < 20; i++) pits.update(pole, 0.1);
  assert.equal(pole.pitArmed, true, "a car on pole could not call a stop on lap 1");

  // 3. Past your own box there is nothing left to commit TO, so it is refused —
  //    and that refusal is what still keeps a car racing the straight out of the
  //    lane, together with the three guards above (far over the line, HELD, and
  //    moving forwards on the road), which this change did not touch.
  const late = car(0.95);
  late.s = wrap(zone.sIn + boxAt + 5);
  for (let i = 0; i < 20; i++) pits.update(late, 0.1);
  assert.equal(!!late.pitArmed, false, "a car already past its own box called a stop");
});

test("the box row sits as far forward as the window can hold it", () => {
  // What the user-visible ask reduces to: start further BACK on the grid and you
  // must still be able to call a stop on lap 1. The back of a 22-car grid is
  // GRID_POLE_M + 21 * 8 m before the line, which is the deepest any car starts
  // inside the window; every team's box has to be reachable from there.
  const { pits, zone, car } = commitSession();
  const L = 5386;
  const wrap = (v) => ((v % L) + L) % L;
  const backAt = P.throughM(zone, wrap(-(P.GRID_POLE_M + 21 * 8)), L);
  for (const t of ["mercedes", "haas", "custom"]) {
    const c = car(0.95); c.team = t;
    const boxAt = pits.boxThroughFor(c);
    assert.ok(boxAt - backAt >= P.COMMIT_CLEAR,
      `${t}'s box is unreachable from the back of the grid: box ${boxAt}, car ${backAt}`);
    assert.ok(boxAt <= zone.lenM - 20, `${t}'s box spilled out of the window: ${boxAt}`);
  }
});

test("only the LOCAL player steers itself in — the AI has a plan, a rival has an owner", () => {
  const { pits, car } = commitSession();
  for (const who of [{ local: false, human: false }, { local: false, human: true }]) {
    const c = Object.assign(car(0.95), who);
    for (let i = 0; i < 20; i++) pits.update(c, 0.1);
    assert.equal(!!c.pitArmed, false, "a non-local car steered itself into a stop");
  }
});

test("the spline is sampled only where a lateral answer is needed, and reads only hw", () => {
  // TWO places now ask where the car is across the road — the commitment test
  // and the box — and both are behind cheap rejections, so a car that is merely
  // in the window pays nothing. `hw` is still the only field read: the moment
  // this needs a boundary or a runoff it has become the lane in space that
  // killed cut one.
  const { pits, car, samples } = commitSession();
  const parked = Object.assign(car(0.95), { speed: 0 });
  for (let i = 0; i < 10; i++) pits.update(parked, 0.1);
  assert.equal(samples(), 0, "the cheap rejections must come before the spline sample");
  const c = car(0.95);
  pits.update(c, 0.1);
  assert.ok(samples() > 0, "a committing car must actually measure the road width");
});

test("info() reports the dwell, so a HUD can show the commitment filling", () => {
  // With no button there is no pressed state to draw; this is what replaces it.
  const { pits, car } = commitSession();
  const c = car(0.95);
  assert.equal(pits.info(c).commit, 0);
  pits.update(c, P.COMMIT_S * 0.5);
  const half = pits.info(c).commit;
  assert.ok(half > 0.3 && half < 0.8, `the dwell should read about half way, got ${half}`);
  assert.equal(pits.info(c).side, P.PIT_SIDE);
});

// ── The cue ─────────────────────────────────────────────────────────────────
// Removing the button made a stop a GESTURE, and a gesture nobody can see is
// not a control: the lane it asks you to aim at is 450 m of arc with nothing
// drawn on it. So the cue is load-bearing, and the thing it must get right is
// not "appear" but WHEN NOT TO — a PIT prompt on every lap is wallpaper, and a
// driver stops reading wallpaper.

test("the cue stays QUIET on a fresh set — it is not a permanent PIT sign", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);                       // on the racing line, not committing
  c.s = zone.sIn - 300;                   // approaching the window
  c.pitState = "none";
  assert.equal(pits.cue(c), null, "a car on a fresh set was told to box");
});

test("…and speaks once the set is used, counting the entry down in metres", () => {
  const { pits, zone, car, Pl } = commitSession();
  const c = car(0);
  c.s = zone.sIn - 300;
  c.tyreWear = 0.9;
  const cue = pits.cue(c);
  assert.ok(cue, "a used set got no cue at all");
  assert.equal(cue.phase, "near");
  assert.match(cue.text, /^PIT \d+m$/, `expected a metre countdown, got ${cue.text}`);
  assert.ok(cue.dist > 250 && cue.dist < 350, `countdown should be ~300 m, got ${cue.dist}`);
});

test("it says what to DO at the entry, and only while the entry road lasts", () => {
  // It used to read "PIT ENTRY", which names a place and assumes you already
  // know the gesture — and the gesture is the one thing nobody can guess,
  // because removing the button left nothing to find. The cue has to carry the
  // instruction instead.
  const { pits, zone, car, Pl } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9;
  c.s = zone.sIn + 20;                    // inside the entry road
  assert.equal(pits.cue(c).phase, "enter");
  assert.match(pits.cue(c).text, /LANE/, "the entry cue must say what to do, not just where you are");
  c.s = zone.sIn + Pl.COMMIT_M + 60;      // past it, racing the straight
  assert.equal(pits.cue(c), null, "the cue outlived the entry road it points at");
});

// UI-03 (hunt2): the lane cue is "the one number the driver compares against
// the speedo", and the speedo reads AppearanceOpts.speed(dashKph). Under MPH the
// cue still said "80 LIMIT" against a speedo reading 50 on the limiter.
test("the lane cue's limit follows SPEED UNITS, like the speedo it is read against", () => {
  const { pits, zone, car, ctx } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9; c.s = zone.sIn + 20; c.pitState = "lane";
  assert.equal(pits.cue(c).text, "STAY IN LANE · 80 LIMIT", "no AppearanceOpts (or km/h): the board's bare number");
  let units = "kmh";
  ctx.AppearanceOpts = {
    speed: (kph) => Math.round(units === "mph" ? kph / 1.609344 : kph),
    unitLabel: () => (units === "mph" ? "MPH" : "KM/H"),
  };
  assert.equal(pits.cue(c).text, "STAY IN LANE · 80 LIMIT", "km/h: unchanged");
  units = "mph";
  assert.equal(pits.cue(c).text, "STAY IN LANE · 50 MPH LIMIT", "mph: the number the speedo shows, with its unit");
});

test("it follows the car through the stop: armed, lane, box, then silence", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9; c.s = zone.sIn + 20;
  c.pitArmed = true;
  assert.equal(pits.cue(c).phase, "armed");
  c.pitArmed = false; c.pitState = "lane";
  const lane = pits.cue(c);
  assert.equal(lane.phase, "lane");
  assert.match(lane.text, /LIMIT/, "the lane phase must show the limit the driver is being held to");
  c.pitState = "box";
  assert.equal(pits.cue(c).phase, "box");
  c.pitState = "out";
  assert.match(pits.cue(c).text, /^EXIT \d+m$/, "the exit road used to be silence");
  c.pitState = "none"; c.tyreWear = 0;
  assert.equal(pits.cue(c), null, "the cue kept talking after the stop was served");
});

test("the exit road speaks: GO after the release, MERGE while a car is closing, else the metres to the end", () => {
  // The exit is where a serviced car rejoins at the limit into traffic at
  // racing speed, and the cue returned null for the whole of it.
  const { pits, zone, car, G } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9; c.s = zone.sIn + 60; c.prog = 3000; c.speed = 20;
  c.pitState = "box"; c.pitT = 0.01;
  pits.update(c, 0.02);
  assert.equal(c.pitState, "out", "the hold did not release");
  assert.equal(pits.cue(c).phase, "served");
  assert.equal(pits.cue(c).text, "GO GO GO");
  pits.update(c, pits.servedS + 0.1);
  assert.notEqual(pits.cue(c).phase, "served", "GO GO GO must not outlive the release");
  const L = G.track.total;
  const rival = { code: "VER", prog: c.prog - 60 * 2, s: (c.s - 60 * 2 + L) % L, speed: 60, pitState: "none" };   // 2 s back, closing
  G.cars = [c, rival];
  assert.equal(pits.cue(c).phase, "merge");
  assert.match(pits.cue(c).text, /MERGE — VER/, "the closing car must be NAMED");
  rival.prog = c.prog - 60 * 4; rival.s = (c.s - 60 * 4 + L) % L;                     // 4 s back: not yet
  const out = pits.cue(c);
  assert.equal(out.phase, "out");
  assert.match(out.text, /^EXIT \d+m$/);
  assert.ok(out.dist > 0 && out.dist < zone.lenM, `the exit metres must be inside the lane: ${out.dist}`);
  assert.ok(out.frac >= 0 && out.frac <= 1, `the bar fill must be a fraction: ${out.frac}`);
  rival.prog = c.prog - 60 * 2; rival.s = (c.s - 60 * 2 + L) % L; rival.pitState = "lane";   // a car in the lane is no threat
  assert.equal(pits.cue(c).phase, "out");
  // The leader about to LAP you is behind on the track but AHEAD in race
  // distance: a prog test never named it (bug hunt 2026-09-22).
  rival.pitState = "none"; rival.prog = c.prog + L - 60 * 2;
  assert.equal(pits.cue(c).phase, "merge", "a lapping leader closing on the exit is named too");
});

test("the release says what the stop cost: the time held, the place you come out in, the places it cost", () => {
  const { pits, zone, car, G, said } = commitSession();
  const c = car(0), a = { prog: 1 }, b = { prog: 2 };
  c.tyreWear = 0.9; c.s = zone.sIn + 60;
  G.ranked = [c, a, b];
  pits.arm(c, true);                          // called from P1
  G.ranked = [a, b, c];                       // two cars went by while it was held
  c.pitState = "box"; c.pitT = 0.01;
  pits.update(c, 0.02);
  const line = said.find((m) => /^STOP /.test(m));
  assert.ok(line, `no stop summary in: ${said.join(" | ")}`);
  assert.match(line, /^STOP \d+\.\ds — P3, -2 PLACES$/);
  assert.ok(!said.some((m) => /TYRES ON/.test(m)), "GO GO GO at the START of the hold was a lie for the whole of it");
});

test("the armed cue names the compound the crew will fit", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9; c.s = zone.sIn + 20; c.pitArmed = true;
  c.pitNext = { code: "S" };
  assert.equal(pits.cue(c).text, "STAY IN LANE · BOX BOX — S");
  c.pitNext = null;
  assert.match(pits.cue(c).text, /^STAY IN LANE · BOX BOX — [A-Z]+$/, "with no choice made, the crew's own pick is named");
  // …and a stop that IS called is shown, whatever the wear gate thinks.
  c.tyreWear = 0;
  assert.equal(pits.cue(c).phase, "armed");
});

test("a weather change replaces a stale selected tread and every announcement names the fitted set", () => {
  const { pits, car, said, fitted, records } = commitSession({ weather: "rain" });
  const c = car(0.95);
  c.pitNext = records.soft;                 // selected while the race was dry
  pits.update(c, P.COMMIT_S + 0.1);
  assert.match(said.at(-1), / — W$/, `entry radio must name the weather set: ${said.join(" | ")}`);
  pits.serviceCar(c);
  assert.equal(fitted.at(-1).code, "W", "a stale slick selection must not be fitted in rain");

  const chosenWet = { id: "wet_alt", code: "WX", life: 0.6, tread: 2 };
  c.pitNext = chosenWet;
  pits.serviceCar(c);
  assert.equal(fitted.at(-1), chosenWet, "a same-tread player selection remains authoritative");
});

// An AI's stop is armed with a CLASS record (setNext(classRecord(want))). When
// the tread the road wants changes before the box (routine in a mixed arc, whose
// ramp is 1-3 laps), nextFor used to fall through to pickFor — the PLAYER's
// catalogue / owned rows (wet_full, p_zero_red: no pace offset, catalogue life).
const AI_IDS = ["soft", "medium", "hard", "inter", "wet"];
function aiWeatherSession(weather) {
  const s = commitSession({ weather });
  const { ctx, G, records, car } = s;
  // The player's garage: rows that must never reach an AI car.
  ctx.Parts.CATALOG[0].options.push({ id: "wet_full", cost: 0 }, { id: "p_zero_red", cost: 0 });
  G.tyres.optionRecord = (o) => ({ id: o.id, code: "X", life: 1.1, off: 0, tread: o.id === "wet_full" ? 2 : 0 });
  G.tyres.classRecord = (id) => records[id] || records.medium;
  ctx.TyreModel.classForTread = (t) => (t === 2 ? "wet" : null);
  const ai = (tread, next) => Object.assign(car(0.95), {
    human: false, local: false, pitArmed: true, tyre: { code: "?", tread },
    pitNext: next, pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] },
  });
  return { ...s, ai };
}

test("an AI armed on a slick that meets rain fits the AI wet class, never the player's catalogue wet", () => {
  const { pits, G, ai, fitted, records } = aiWeatherSession("dry");
  const c = ai(0, records.soft);
  G.raceWeather = "rain";                       // the road turned between the arm and the box
  pits.think(c);                                // armed: refreshes the choice, arms nothing new
  assert.equal(c.pitNext.id, "wet", "think refreshes the armed choice from the AI class ladder");
  c.pitNext = records.soft;                     // …and serviceCar alone is safe too
  pits.serviceCar(c);
  assert.ok(AI_IDS.includes(fitted.at(-1).id), `fitted ${fitted.at(-1).id}, not an AI class`);
  assert.equal(fitted.at(-1).id, "wet");
});

test("an AI armed on a wet that meets a drying road fits an AI dry class, never the player's slick", () => {
  const { pits, G, ai, fitted, records } = aiWeatherSession("rain");
  const c = ai(2, records.wet);
  G.raceWeather = "dry";
  pits.think(c);
  assert.ok(AI_IDS.includes(c.pitNext.id) && (c.pitNext.tread || 0) === 0, `armed ${c.pitNext.id}`);
  c.pitNext = records.wet;
  pits.serviceCar(c);
  assert.ok(AI_IDS.includes(fitted.at(-1).id) && (fitted.at(-1).tread || 0) === 0, `fitted ${fitted.at(-1).id}`);
});

test("an AI choice whose tread still matches the road is left alone, and a player's is untouched", () => {
  const { pits, ai, fitted, records, car } = aiWeatherSession("dry");
  const c = ai(0, records.soft);
  pits.think(c);
  assert.equal(c.pitNext, records.soft, "no weather change: the plan's compound stands");
  pits.serviceCar(c);
  assert.equal(fitted.at(-1), records.soft);
  const p = car(0.95);                          // the local human keeps the catalogue path
  p.pitNext = { id: "p_zero_red", code: "X", life: 1.1, tread: 0 };
  pits.serviceCar(p);
  assert.equal(fitted.at(-1).id, "p_zero_red", "a same-tread player selection remains authoritative");
});

test("the first stop is taught in three lines — the road, the line, the gate — each once", () => {
  const { pits, zone, car, said, hw } = commitSession();
  const c = car(0);
  c.tyreWear = 0.9; c.s = zone.sIn + 20;
  pits.cue(c); pits.cue(c);
  assert.equal(said.filter((m) => /TAKE THE PIT ROAD/.test(m)).length, 1);
  c.pitState = "lane";                        // far from the box: the lane phase
  pits.cue(c); pits.cue(c);
  assert.equal(said.filter((m) => /STOP AT YOUR CREST/.test(m)).length, 1);
  const boxAt = pits.boxThroughFor(c);
  // Inside MOVE_M, which is where the gate line belongs: further out the cue is
  // still counting the box down and the driver is right to hold the fast lane.
  c.s = ((zone.sIn + boxAt - 20) % 5386 + 5386) % 5386;
  c.x = pits.laneCentre(hw, zone.side, c.s); c.speed = 6;
  assert.equal(pits.cue(c).phase, "near-box");
  pits.cue(c);
  assert.equal(said.filter((m) => /GLOWING GATE/.test(m)).length, 1);
});

test("worthStopping IS the cue's gate: the minimap's marker and the HUD's words read one function", () => {
  // The map paints its "P" in --you from PitLane.worthStopping and the HUD
  // paints the cue from PitLane.cue; if the two gates ever drifted, the map
  // would say "box" while the cue stayed quiet (or the reverse). So: for every
  // (wear, tread, caution) triple a car inside CUE_M can be in, one speaks
  // exactly when the other does — and the map's reach is the cue's.
  const { pits, zone, car, G } = commitSession();
  assert.equal(pits.cueM, 550, "the map's arc must start where the cue's countdown does");
  const c = car(0);
  c.pitState = "none"; c.s = zone.sIn - 300; c.lap = 8;   // the next medium reaches the flag from here (#14993)
  let cases = 0, worth = 0;
  for (const wear of [0, 0.2, 0.35, 0.55, 0.9]) {
    for (const tread of [0, 1]) {
      for (const level of [0, 1, 2, 3, 4]) {
        c.tyreWear = wear; c.tyre = { code: "M", tread };
        G.cautionInfo = () => ({ level });
        const w = pits.worthStopping(c), q = pits.cue(c) != null;
        assert.equal(q, w, `wear ${wear}, tread ${tread}, caution ${level}: cue ${q} but worthStopping ${w}`);
        cases++; if (w) worth++;
      }
    }
  }
  assert.ok(worth > 0 && worth < cases, `the gate must open for some triples and not others (${worth}/${cases})`);
  // Each fact opens it alone: a used set, the wrong tread, a cheap stop under caution.
  G.cautionInfo = () => ({ level: 0 });
  c.tyreWear = 0.55; c.tyre = { code: "M", tread: 0 };
  assert.ok(pits.worthStopping(c), "a set at the wear threshold is worth a stop");
  c.tyreWear = 0; c.tyre = { code: "I", tread: 1 };
  assert.ok(pits.worthStopping(c), "an intermediate in the dry is worth a stop at any wear");
  c.tyre = { code: "M", tread: 0 }; c.tyreWear = 0.35; G.cautionInfo = () => ({ level: 2 });
  assert.ok(pits.worthStopping(c), "a part-used set under a safety car is a cheap stop");
  c.tyreWear = 0.2;
  assert.equal(pits.worthStopping(c), false, "…but not a nearly fresh one");
});

test("#14993: the pit cue and the panel agree on a cheaper stop, whoever is behind", () => {
  const { pits, zone, car, G } = commitSession();
  const c = Object.assign(car(0), { pitState: "none", s: zone.sIn - 300, prog: 50000, lap: 8, pitStops: 0, tyre: { code: "M", tread: 0 },
    pitPlan: { stops: 1, seq: ["medium", "medium"], stints: [10, 15], lapsAt: [10] } });
  G.cautionLevel = () => 3;
  const inLane = { prog: 49990, speed: 20, pitState: "lane" };
  const fields = { last: [c], "only a car in the lane behind": [c, inLane], far: [c, { prog: 10000, speed: 40 }], close: [c, { prog: 49980, speed: 40 }] };
  for (const [who, cars] of Object.entries(fields)) for (const wear of [0.05, 0.34, 0.35, 0.5]) {
    G.cars = cars; c.tyreWear = wear;
    const cheap = wear >= 0.35 && who !== "close";
    assert.equal(pits.planInfo(c).state, cheap ? "cheap" : "", `${who}, wear ${wear}: panel`);
    assert.equal(pits.worthStopping(c), cheap, `${who}, wear ${wear}: cue`);
  }
});

test("#11847 P1: worthStopping and cue read cautionLevel, never the allocating cautionInfo", () => {
  const { pits, zone, car, G } = commitSession();
  G.cautionInfo = () => { throw new Error("cautionInfo allocates every HUD frame; read cautionLevel"); };
  G.cautionLevel = () => 2;
  const c = car(0);
  c.pitState = "none"; c.s = zone.sIn - 300; c.lap = 8;
  c.tyre = { code: "M", tread: 0 }; c.tyreWear = 0.35;
  assert.equal(pits.worthStopping(c), true, "a part-used set under a VSC is a cheap stop");
  assert.notEqual(pits.cue(c), null, "…and the cue speaks with it");
  c.tyreWear = 0.2;
  assert.equal(pits.worthStopping(c), false, "a nearly fresh set is not");
  assert.equal(pits.cue(c), null);
});

// #16303: the cue told a driver to come in on the last lap and laps before the plan's stop, while the panel said not to.
/** A car on a worn set 300 m before the entry of a 25-lap race; `down` whole laps behind the leader. */
function planned({ lap, down = 0, lapsAt = [20], codes = ["M", "H"], wear = 0.9, pitStops = 0, over = {} }) {
  const s = commitSession(), { G, ctx, zone, car } = s, T = G.track.total;
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8"), ctx, { filename: absSrc("js/race/sporting-regs.js") });
  G.trackWetness = () => 0; G.session = "race";
  const c = Object.assign(car(0), { s: zone.sIn - 300, lap, prog: (lap - 0.8) * T, lastLap: 90, tyreWear: wear, pitStops,
    tyreLog: codes.map((code) => ({ code, lap0: 0, lap1: null })),
    pitPlan: { stops: lapsAt.length, seq: ["medium", "medium", "medium"], stints: [], lapsAt } }, over);
  const leader = { lap: lap + down, prog: (lap - 0.5 + down) * T, lastLap: 90 };
  G.cars = G.ranked = down ? [leader, c] : [c];
  return { ...s, c, leader };
}

test("#16303 m1: a worn set gets no cue on the car's own last lap, unless it owes its second compound", () => {
  for (const [lap, down] of [[25, 0], [23, 2]]) {
    const who = `lap ${lap}, ${down} down`, met = planned({ lap, down, lapsAt: [lap] }), owed = planned({ lap, down, lapsAt: [lap], codes: ["M"] });
    assert.equal(met.pits.cue(met.c), null, `${who}: no stop is worth making`);
    assert.equal(met.pits.planInfo(met.c).next, null, `${who}: and the panel agrees`);
    assert.equal(owed.pits.cue(owed.c)?.phase, "near", `${who}: the owed compound still cues`);
    const before = planned({ lap: lap - 1, down, lapsAt: [lap - 1] });
    assert.equal(before.pits.cue(before.c)?.phase, "near", `${who}: a stop due the lap before still cues`);
    const wet = planned({ lap, down, over: { tyre: { code: "I", tread: 1 } } });
    assert.equal(wet.pits.cue(wet.c), null, `${who}: nor the wrong tread, as the panel`);
  }
  const flagged = planned({ lap: 20, down: 2, lapsAt: [20] });
  flagged.leader.finished = true;
  assert.equal(flagged.pits.cue(flagged.c), null, "the leader has the flag: this lap is the last");
});

test("#16303 m2: a worn set of the right tyres waits for the plan's stop, and a finished plan asks for none", () => {
  const cue = (o) => { const p = planned(o); return p.pits.cue(p.c)?.phase ?? null; };
  assert.equal(cue({ lap: 19 }), null, "one lap before the planned stop");
  assert.equal(cue({ lap: 20 }), "near", "the planned lap");
  assert.equal(cue({ lap: 21 }), "near", "a late stop is still due");
  assert.equal(cue({ lap: 15, pitStops: 1, lapsAt: [10] }), null, "DONE");
  assert.equal(cue({ lap: 15, lapsAt: [] }), null, "NO STOP");
  assert.equal(cue({ lap: 15, pitStops: 1, lapsAt: [10, 15] }), "near", "the second stop, on its lap");
  assert.equal(cue({ lap: 15, wear: 1 }), "near", "worn out: at once");
  assert.equal(cue({ lap: 15, wear: 0, over: { tyre: { code: "I", tread: 1 } } }), "near", "the wrong tread: at once");
  assert.equal(cue({ lap: 22, wear: 0, codes: ["M"], lapsAt: [24] }), "near", "an owed compound near the flag: at once");
  assert.equal(cue({ lap: 15, over: { pitPlan: null } }), "near", "no plan: wear alone");
  // On the entry road the early instruction was worse: HOLD THE LANE, and the engineer's line with it.
  const road = planned({ lap: 19 });
  road.c.s = road.zone.sIn + 10;
  assert.equal(road.pits.cue(road.c), null); assert.deepEqual(road.said, []);
  road.c.lap = 20;
  assert.equal(road.pits.cue(road.c).phase, "enter", "anti-vacuity: on its lap that place does instruct");
});

test("#16303 m4: a lapped AI's booked stop is cleared on its real last lap, unless it is owed or recorded", () => {
  const armed = (o, scripted) => {
    const { pits, c } = planned(o);
    Object.assign(c, { human: false, local: false, pitArmed: true }); c.pitPlan.scripted = !!scripted;
    pits.update(c, 1 / 60);
    return c.pitArmed;
  };
  assert.equal(armed({ lap: 23, down: 2 }), false, "two laps down: the leader's lap 25 is its lap 23");
  assert.equal(armed({ lap: 22, down: 2 }), true, "the lap before keeps it");
  assert.equal(armed({ lap: 23, down: 2, codes: ["M"] }), true, "the second compound is owed");
  assert.equal(armed({ lap: 23, down: 2 }, true), true, "a recorded stop is the record");
  assert.equal(armed({ lap: 25 }, true), false, "…up to the race's own last lap");
});

test("a fresh slick in the dry has nothing to say, used or not", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);
  c.s = zone.sIn - 200; c.tyreWear = 0;
  assert.equal(pits.cue(c), null, "dry weather, fresh slick: nothing to say");
  // …and the threshold is a real one, not "anything above zero".
  c.tyreWear = 0.2;
  assert.equal(pits.cue(c), null, "a barely-used set is not a reason to box");
});

test("only the LOCAL player gets a cue — nobody else has a HUD", () => {
  const { pits, zone, car } = commitSession();
  for (const who of [{ local: false, human: false }, { local: false, human: true }]) {
    const c = Object.assign(car(0), who);
    c.tyreWear = 0.9; c.s = zone.sIn - 200;
    assert.equal(pits.cue(c), null, "a non-local car was given a pit cue");
  }
});

test("the arrow has a side to point at, and it is the side you must steer to", () => {
  // The arrow IS the instruction — it is the only thing telling a driver which
  // way the lane they cannot see is.
  const { pits, zone, car, Pl } = commitSession();
  const c = car(0);
  assert.equal(pits.info(c).side, Pl.PIT_SIDE);
  assert.ok(Pl.PIT_SIDE === 1 || Pl.PIT_SIDE === -1, "the side must be a direction, not a magnitude");
});

// ── WGX's painted lane and the model's strip are the SAME line ───────────────

test("LANE_W agrees across the model and the WGX lit shader", () => {
  // GLX and TLX no longer paint a lane (#15586). WGX is frozen (D-049) and keeps its
  // copy of these numbers; there is no shared constant to import across JS and WGSL.
  const FILES = [
    "js/render/webgpu/wgsl-chunks.js",
  ];
  // All THREE numbers, not just the width: the lane narrows on a tight circuit
  // (PitLane.laneWidth), so a backend that kept the flat width would paint the
  // stripe somewhere the model does not think the lane is.
  const WANT = { PIT_LANE_W: P.LANE_W, PIT_LANE_MIN: P.LANE_MIN, PIT_MIN_RACING: P.MIN_RACING };
  for (const file of FILES) {
    const src = readFileSync(join(ROOT, file), "utf8");
    for (const [name, want] of Object.entries(WANT)) {
      const m = src.match(new RegExp(`${name}\\s*[:=]\\s*(?:f32\\s*\\(\\s*)?([0-9.]+)`));
      assert.ok(m, `${file} has no ${name} — the lane is mis-painted on this backend`);
      assert.equal(Number(m[1]), want,
        `${file} has ${name} = ${m[1]} but PitLane says ${want} — a driver steering at the `
        + "stripe would miss the lane the model checks");
    }
  }
});

test("the lane yields to the racing surface, and only where it has to", () => {
  // Measured across all 51 built circuits: pit-window half-width runs 4.93 m
  // (Monaco) to 8.0 m. A flat 3.2 m lane leaves Monaco 6.7 m to race on — on
  // the one circuit where overtaking is already impossible.
  const road = (hw) => 2 * hw;
  const left = (hw) => road(hw) - P.laneWidth(hw);
  assert.ok(left(4.93) >= P.MIN_RACING - 1e-9, `Monaco keeps only ${left(4.93).toFixed(1)} m to race on`);
  assert.ok(P.laneWidth(4.93) < P.LANE_W, "Monaco's lane must narrow");
  // …and nowhere else. The next-narrowest circuits measured 6.0 m half-width.
  for (const hw of [6.0, 6.1, 7.0, 8.0]) {
    assert.equal(P.laneWidth(hw), P.LANE_W, `hw ${hw} should keep the full lane`);
    assert.ok(left(hw) > P.MIN_RACING, `hw ${hw} must keep more than the floor`);
  }
  // A pathologically narrow road still gets a lane a car can fit in.
  assert.equal(P.laneWidth(3), P.LANE_MIN);
  assert.ok(P.LANE_MIN > 2.0, "an F1 car is 2.0 m wide — the lane must exceed it");
});

test("the lane sits INSIDE the road, and the box sits inside the lane", () => {
  const hw = 7, side = P.PIT_SIDE;
  const edge = P.zoneOf(fakeTrack({})) && null;   // zone not needed; geometry is pure
  const S = commitSession({ hw });
  const e = S.pits.laneEdge(hw, side), c = S.pits.laneCentre(hw, side);
  assert.ok(Math.abs(e) < hw, "the painted line must be ON the road, not past its edge");
  assert.ok(Math.abs(c) < hw, "the lane centre must be on tarmac — that is what keeps the car off the grass");
  assert.ok(Math.abs(c) > Math.abs(e), "the lane centre is further out than its inner edge");
  assert.ok(Math.abs(hw - Math.abs(c)) > 1, "the lane centre must not sit on the outside edge line");
  assert.equal(Math.sign(e), side, "the lane is on the pit side");
});

// ── The lane is a PLACE to stop, not only a state ───────────────────────────
// The module header's KNOWN GAP, closed: a car held in the box used to sit on
// the racing line, because there was nowhere to put it. Painting the lane made
// somewhere. These pin the two halves of that — the AI is steered into it, and
// the box will not latch outside it — and, just as importantly, that neither
// half reached back into the geometry the two earlier cuts died on.

test("a car serving a stop is steered to the lane, and nobody else is", () => {
  const { pits, hw } = commitSession();
  const side = P.PIT_SIDE;
  const racing = { pitState: "none", x: 0 };
  assert.equal(pits.laneX(racing, hw, 1.5), 1.5, "a racing car's line was overridden");
  assert.equal(pits.laneX({ pitState: "out", x: 0 }, hw, -2), -2,
    "a serviced car must rejoin the racing line, not hold the lane to the exit");
  for (const st of ["lane", "box"]) {
    const c = { pitState: st, x: 0 };
    assert.equal(pits.laneX(c, hw, 1.5), pits.laneCentre(hw, side),
      `a car in state ${st} was not put in the lane`);
  }
  // The override is total, and that is the point: no bias, defence or
  // hold-line may pull a limited car back across the painted line.
  assert.equal(pits.laneX({ pitState: "lane", x: 0 }, hw, -(hw - 0.5)),
    pits.laneCentre(hw, side), "a bias toward the far side survived the override");
});

test("the box will not latch on the racing line", () => {
  // The visible half of the old gap. A car stopped on the line has not reached
  // its box — the crew is not standing there — so the stop does not happen.
  const mk = (place) => {
    const { pits, zone, hw } = commitSession();
    // AT ITS OWN BOX. zone.sBox is only the row's anchor INPUT now — the row is
    // positioned past the grid, so a car sitting on sBox is not at any box.
    const c = { local: true, human: true, pitArmed: true, pitState: "lane", speed: 0,
                x: 0, lap: 3, tyre: { code: "M", tread: 0 } };
    c.s = ((zone.sIn + pits.boxThroughFor(c)) % 5386 + 5386) % 5386;
    c.x = place === "line" ? 0 : pits.laneCentre(hw, zone.side, c.s) + (place === "off" ? 2.4 * zone.side : 0);
    pits.update(c, 0.1);
    return c;
  };
  assert.equal(mk("line").pitState, "lane", "a car stopped on the racing line served a stop");
  assert.equal(mk("box").pitState, "box", "a car stopped IN its box did not serve its stop");
  assert.equal(mk("box").pitStops, 1);
  // SQUARE IN IT, and this is the half the latch used to miss: `inBoxLat` only
  // asked that the car had REACHED the working lane, so a stop happened
  // anywhere from the corridor edge to the garage wall. A car 2.4 m off its own
  // box's centre is not parked in the bay and gets no crew.
  assert.equal(mk("off").pitState, "lane", "a car parked wide of its box still served a stop");
});

test("the lane's lateral tolerance is a car's worth, not a lane's", () => {
  // BOX_LAT exists because the painted line is the lane's INNER EDGE: a 2.0 m
  // car parked with its centre on it is half in, and asking for the centre
  // would be asking for precision the camera cannot show. It must not grow
  // into "anywhere on the road" — at Monaco's narrowed lane that is the whole
  // difference between a pit box and a free stop wherever you like.
  assert.ok(P.BOX_LAT > 0, "zero tolerance puts the box on a knife edge again");
  assert.ok(P.BOX_LAT <= P.LANE_MIN / 2,
    "a tolerance past the lane's half-width lets a car stop outside its own lane");
});

test("a narrow road cannot make the whole track a pit box", () => {
  // The lane plus its tolerance must never span the road: on a hw where it
  // would, the threshold goes negative and a car stopped on the racing line
  // serves a free stop. Monaco (the narrowest built circuit, hw 4.93) is well
  // clear; this pins the behaviour for a circuit authored tighter later.
  const { pits } = commitSession();
  const side = P.PIT_SIDE;
  for (const hw of [2.5, 3, 3.5, 4, 4.93, 7, 8]) {
    assert.equal(pits.inLaneLat({ x: 0 }, hw, side), false,
      `at hw ${hw} a car on the racing line read as being in the pit lane`);
    assert.equal(pits.inLaneLat({ x: (hw - 0.2) * side }, hw, side), true,
      `at hw ${hw} a car at the pit-side edge read as being outside the lane`);
  }
});

test("the lateral test is separate from inLane, which is still a state", () => {
  // The invariant that killed cut one: `inLane` must never become a half-plane,
  // or a car beached far off the road reads as pitting and the auto-rescue
  // breaks. The lateral question is a DIFFERENT function with a different name,
  // and that separation is the guard.
  const src = readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8");
  const inLane = src.slice(src.indexOf("function inLane(c)"));
  assert.ok(!/\.hw|_smp/.test(inLane.slice(0, 200)), "inLane grew a lateral test again");
  const { pits, hw } = commitSession();
  const side = P.PIT_SIDE;
  // Far off the road on the pit side: laterally past the lane, and still not
  // in it — because the state says no.
  assert.equal(pits.inLane({ pitState: "none", x: hw * 3 * side }), false);
  assert.equal(pits.inLaneLat({ x: hw * 3 * side }, hw, side), true,
    "the lateral test answers about position only — the state is inLane's job");
});

test("info() reports the lateral half, so a stop that will not latch is visible", () => {
  const { pits, zone, hw } = commitSession();
  const onLine = { local: true, s: zone.sBox, x: 0, pitState: "lane" };
  const inIt = { local: true, s: zone.sBox, x: hw * 0.95 * zone.side, pitState: "lane" };
  assert.equal(pits.info(onLine).inLaneLat, false);
  assert.equal(pits.info(inIt).inLaneLat, true);
  assert.equal(pits.info(inIt).inLane, true, "the state half must still read separately");
  // Outside the window there is no lateral answer to give, and no sample to pay
  // for: every car on the circuit would otherwise cost a spline read per frame.
  const away = pits.info({ local: true, s: zone.sIn - 400, x: 0 });
  assert.equal(away.inLaneLat, false);
  assert.equal(away.laneX, null, "a lane position outside the window is a number with no meaning");
});

test("info().laneX is the real lane centre here, not a nominal one", () => {
  // The number a driver, a spec or an agent aims the car at. A constant taken
  // at a nominal 7 m half-width would be wrong on most of the calendar: the
  // pit-window half-width runs 4.93 m at Monaco to 8.0 m at Spa, so the lane
  // centre moves over three metres across the 51 built circuits.
  for (const hw of [5, 7, 8]) {
    const { pits, zone } = commitSession({ hw });
    const at = pits.info({ local: true, s: zone.sBox, x: 0 });
    assert.equal(at.laneX, +pits.laneCentre(hw, zone.side).toFixed(2),
      `at hw ${hw} info() handed back a lane centre for a different road`);
    // …and it is a position a car can actually be put at and be in the lane.
    assert.equal(pits.inLaneLat({ x: at.laneX }, hw, zone.side), true,
      `aiming at laneX did not land in the lane at hw ${hw}`);
  }
});

test("the cue says which way when the box is coming and the car is not in the lane", () => {
  // A stop that silently does not happen is the cruellest thing this module
  // could ship: the driver did everything else right and gets no reason.
  const { pits, zone, hw } = commitSession();
  // 40 m short of THIS CAR'S box, not of zone.sBox. The nominal box is one
  // number for the whole field; where a car actually stops is its team's place
  // in the row, and the cue fires off that. Pinning the fixture to the nominal
  // one made this test a hostage of wherever the row happened to be anchored.
  const L = 5386;
  const boxAt = pits.boxThroughFor({ s: 0, x: 0 });
  const sFor = (d) => (((zone.sIn + boxAt - d) % L) + L) % L;
  const at = (over, d) => pits.cue({
    local: true, s: sFor(d == null ? 20 : d), x: hw * over * zone.side, speed: 20,
    pitState: "lane", tyre: { code: "M", tread: 0 }, tyreWear: 0.8, lap: 3,
  });
  assert.equal(at(0).text, zone.side > 0 ? "KEEP RIGHT" : "KEEP LEFT");
  assert.equal(at(0).phase, "keep");
  // …BUT NOT BEFORE IT IS TIME TO TAKE IT. Reported, with a screenshot of the
  // cue reading KEEP RIGHT at the top of the lane: "it's wrongly telling me to
  // stay right before it's my time to pull over." A driver running down the
  // fast lane with the box still 60 m away is doing the right thing, and the
  // ask rode the whole 90 m countdown. Now it waits for MOVE_M.
  const far = at(0, 60);
  assert.equal(far.phase, "lane", `60 m out is not the moment to move over: ${far.text}`);
  assert.ok(!/KEEP/.test(far.text), `no KEEP sign at 60 m: ${far.text}`);
  assert.match(far.text, /BOX \d+m/, `…but the metres are still counted: ${far.text}`);
  // IN the lane and closing: the one number a driver cannot work out is where
  // their own box is — there is no mark on the road, and each team's box sits
  // at its own place in the row, so it is not even a fixed distance from the
  // line. The speed limit is the thing they can already read off the HUD.
  assert.match(at(0.95).text, /PULL IN · \d+m/, `a car in the lane must be told where its box is: ${at(0.95).text}`);
  assert.equal(at(0.95).phase, "near-box");
  // Far from the box it is the limit that matters, not the line — a KEEP sign
  // for 300 m is the wallpaper the cue exists to avoid.
  const early = pits.cue({
    local: true, s: zone.sIn + 10, x: 0, speed: 20, pitState: "lane",
    tyre: { code: "M", tread: 0 }, tyreWear: 0.8, lap: 3,
  });
  assert.ok(/LIMIT/.test(early.text), `an early KEEP sign is wallpaper: ${early.text}`);
});

// ── A row of boxes, not one point ───────────────────────────────────────────
// Every car used to stop at the same arc position — and since the lane became a
// place, the same lateral one — so two cars pitting on the same lap shared a
// patch of tarmac.

test("each team has its own box, and teammates share one", () => {
  const { pits } = commitSession();
  const car = (team) => ({ team, s: 0, x: 0 });
  const mer = pits.boxThroughFor(car("mercedes"));
  const fer = pits.boxThroughFor(car("ferrari"));
  const mer2 = pits.boxThroughFor(car({ id: "mercedes" }));   // object form too
  assert.notEqual(mer, fer, "two teams were given the same box");
  assert.equal(Math.round(Math.abs(fer - mer)), P.BOX_PITCH, "boxes are one garage pitch apart");
  assert.equal(mer2, mer, "a team object and a team id must resolve to the same box");
  // A REAL TEAM HAS ONE BOX. Teammates sharing it is the thing that makes
  // stacking two cars in one window expensive, not a limitation to fix.
  assert.equal(pits.boxThroughFor(car("ferrari")), fer);
});

test("a car with no team still gets a reachable box, not row 0's", () => {
  // Synthetic and stubbed cars are everywhere (these tests, a net rival before
  // its team arrives). They must land somewhere driveable rather than in the
  // first garage on the list. "Equals the old anchor" used to be the assertion;
  // since the row moved past the grid, REACHABLE is the property that matters.
  const { pits, zone } = commitSession();
  const none = pits.boxThroughFor({ s: 0, x: 0 });
  const unknown = pits.boxThroughFor({ team: "nosuchteam", s: 0, x: 0 });
  assert.equal(none, unknown, "an unknown team and no team must agree");
  assert.notEqual(none, pits.boxThroughFor({ team: "mercedes", s: 0, x: 0 }),
    "a teamless car must not be parked in row 0's garage");
  assert.ok(none > P.COMMIT_M && none < zone.lenM - P.BOX_TOL,
    `a teamless box at ${none} is outside the window`);
  assert.equal(P.teamRow({ team: "nosuchteam" }), -1);
});

test("the whole row fits inside the window, at both ends", () => {
  // The earliest box must be past the entry road or it could never be committed
  // to; the latest must be short of the exit or it could never be reached. With
  // 12 teams at a 14 m pitch that is 154 m of boxes to fit.
  const { pits, zone } = commitSession();
  const ids = ["mercedes", "ferrari", "mclaren", "redbull", "alpine", "racingbulls",
               "haas", "williams", "audi", "astonmartin", "cadillac", "custom"];
  const at = ids.map((id) => pits.boxThroughFor({ team: id, s: 0, x: 0 }));
  for (const a of at) {
    assert.ok(a > P.COMMIT_M, `a box at ${a} m sits inside the entry road`);
    assert.ok(a < zone.lenM - P.BOX_TOL, `a box at ${a} m sits past the window exit`);
  }
  // …and it starts PAST THE GRID rather than straddling the old anchor, which
  // is the whole change: the grid sits inside the window (pole 14 m before the
  // line), so a row centred on the anchor left pole starting beyond most of it.
  const first = Math.min(...at);
  const poleThrough = P.throughM(zone, ((-14 % 5386) + 5386) % 5386, 5386);
  assert.ok(first > P.COMMIT_M + 20 - 1, `the row starts inside the entry road: ${first}`);
  // It cannot always clear pole — the window is only so long — but it must get
  // as close as the clamp allows rather than sitting centred on the anchor.
  const anchor = P.throughM(zone, zone.sBox, 5386);
  assert.ok(first > anchor - (at.length - 1) * P.BOX_PITCH / 2,
    `the row did not move forward at all: first ${first}, old first ${anchor - (at.length - 1) * P.BOX_PITCH / 2}`);
  assert.ok(poleThrough > 0, "pole must sit inside the window for this to be the right fix");
});

test("a short circuit cannot have its row spill out of its own window", () => {
  // The window is capped at a third of the lap, so on a short track the row has
  // to compress into whatever is left rather than run past the exit.
  const { pits, zone } = commitSession({ total: 900 });
  const ids = ["mercedes", "cadillac", "custom"];
  for (const id of ids) {
    const a = pits.boxThroughFor({ team: id, s: 0, x: 0 });
    assert.ok(a > 0 && a < zone.lenM, `box at ${a} m is outside a ${zone.lenM} m window`);
  }
});

test("moving a team's garage does not move its pit loss", () => {
  // The box position changes where you STOP. The distance through the window at
  // the limiter is unchanged, so what the stop costs is unchanged — which is
  // what keeps this a fidelity fix rather than a balance change.
  const { pits, zone } = commitSession();
  const a = pits.boxThroughFor({ team: "mercedes", s: 0, x: 0 });
  const b = pits.boxThroughFor({ team: "custom", s: 0, x: 0 });
  assert.notEqual(a, b, "the two ends of the row must actually differ");
  assert.equal(zone.lenM, P.zoneOf(fakeTrack({})).lenM, "the window length must not depend on a car");
});

// ── Where the lane opens is a property of the circuit ────────────────────────
// A flat 320 m was circuit-blind and measurably wrong: at Monza it put the
// entry inside Parabolica, where the commit gesture asks a driver to hold a
// lateral line mid-corner. entryRunM walks back from the line to where the last
// corner lets go. Curvature channel: surface (docs/PHYSICS.md).

/** A track whose curvature is 0 on the last `straightM` before the line and
 *  hard cornering before that — i.e. a pit straight of a known length. */
function trackWithStraight(straightM, total = 5386) {
  return { total, n: 1346, def: {},
           _straightM: straightM,
           hw: new Float32Array(1346).fill(7) };
}
function curvatureStub(track) {
  return (t, s) => {
    const L = t.total, v = ((s % L) + L) % L;
    const before = L - v;                       // metres back from the line
    return before <= t._straightM ? 0 : 0.02;   // straight, then a real corner
  };
}
/** PitLane in a VM whose Tracks.curvature describes one straight before the line. */
function laneOn(straightM, total = 5386) {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  const track = trackWithStraight(straightM, total);
  ctx.Tracks = { sample: () => { throw new Error("entry geometry must not sample"); },
                 curvature: curvatureStub(track) };
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-geom.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8").replace(/^const RaceControl\b/m, "var RaceControl"), ctx, { filename: absSrc("js/race/race-control.js") });   // RaceControl.isOut (#7883 R2)
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), ctx, { filename: absSrc("js/race/session-kind.js") });   // SessionKind (#7930)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-lane.js") });
  const Pl = vm.runInContext("PitLane", ctx);
  return { Pl, track, entry: Pl.entryRunM(track), zone: Pl.zoneOf(track) };
}

test("the lane opens where the last corner lets go, not at a fixed distance", () => {
  // The whole point: two circuits with different run-ins get different lanes.
  const short = laneOn(200), long = laneOn(600);
  assert.notEqual(short.entry, long.entry, "every circuit still gets the same entry");
  assert.ok(Math.abs(short.entry - 200) <= 8 + 1, `a 200 m straight gave a ${short.entry} m entry`);
  assert.equal(long.entry, P.ENTRY_M, "a long straight must cap at the longest a lane may be");
});

test("…and it never opens inside a corner, which is what this replaced", () => {
  // Sampled back from the line, every metre of the entry run must be road the
  // arc calls quiet. This is the assertion that would have caught Parabolica.
  const { track, entry } = laneOn(300);
  const k = curvatureStub(track);
  for (let d = 0; d < entry; d += 8) {
    assert.ok(Math.abs(k(track, ((-(d + 4)) % track.total + track.total) % track.total)) <= P.PIT_K,
      `the window opens ${d} m back, which is inside a corner`);
  }
});

test("a circuit with no straight still gets a lane, floored not vanished", () => {
  // Monaco's problem. A 40 m run-in must not give a 40 m pit lane — below a
  // floor it stops being a lane at all and the stop stops costing anything.
  const { entry, zone } = laneOn(40);
  assert.equal(entry, P.ENTRY_MIN, "a cornering run-in must floor at the shortest real lane");
  assert.ok(zone.lenM > P.ENTRY_MIN, "the window is the entry plus the exit");
});

test("pit loss now VARIES by circuit, which is the reason the lane is driven", () => {
  // The design's whole justification over a hardcoded penalty: real pit loss
  // runs 18-30 s and that spread decides one stop against two. With a flat
  // 320 m entry every circuit had the SAME lane and the spread did not exist.
  const lens = [120, 250, 400, 600].map((m) => laneOn(m).zone.lenM);
  assert.equal(new Set(lens).size > 1, true, `every circuit still has the same lane: ${lens}`);
  assert.ok(Math.max(...lens) - Math.min(...lens) > 100,
    `the spread is too small to change a strategy: ${lens}`);
  // …and it is monotone: a longer run-in is never a shorter lane.
  for (let i = 1; i < lens.length; i++) assert.ok(lens[i] >= lens[i - 1], `not monotone: ${lens}`);
});

test("a circuit may still override the entry by hand", () => {
  // The derived value is a DEFAULT. Authored per-circuit geometry (real lane
  // lengths) must still win, because the arc cannot know where a real pit lane
  // diverges — only where the road stops turning.
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  seedLog(ctx);
  ctx.window = ctx;
  const track = trackWithStraight(600);
  track.def = { pitZone: { entryM: 275 } };
  ctx.Tracks = { sample: () => { throw new Error("no"); }, curvature: curvatureStub(track) };
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-geom.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8").replace(/^const RaceControl\b/m, "var RaceControl"), ctx, { filename: absSrc("js/race/race-control.js") });   // RaceControl.isOut (#7883 R2)
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-kind.js"), "utf8"), ctx, { filename: absSrc("js/race/session-kind.js") });   // SessionKind (#7930)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-pitwall.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-pitwall.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-strategy.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8"), ctx, { filename: absSrc("js/race/pit-lane.js") });
  const Pl = vm.runInContext("PitLane", ctx);
  assert.equal(Pl.zoneOf(track).lenM, 275 + P.EXIT_M, "an authored entryM was ignored");
});

test("the entry read is the ONLY curvature this module does", () => {
  // Curvature channel: surface. It may decide WHERE the lane is, once per
  // circuit, and must never reach a driving car — so it belongs in zone
  // resolution and nowhere near update(), committing() or the box.
  const lane = readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8");
  const src = readFileSync(join(ROOT, "js/race/pit-geom.js"), "utf8");
  // CALLS, not mentions: the availability guard (`!Tracks.curvature`) names it
  // without reading it, and counting that as a read would make this assertion
  // about spelling rather than about the contract.
  const laneReads = lane.split("\n").filter((l) => /Tracks\.curvature\s*\(/.test(l) && !/^\s*(\/\/|\*)/.test(l));
  assert.equal(laneReads.length, 0, `the state machine calls curvature: ${laneReads.join(" | ")}`);
  const reads = src.split("\n").filter((l) => /Tracks\.curvature\s*\(/.test(l) && !/^\s*(\/\/|\*)/.test(l));
  assert.equal(reads.length, 1, `curvature is CALLED ${reads.length} times, not once: ${reads.join(" | ")}`);
  const fn = src.slice(src.indexOf("function entryRunM"), src.indexOf("function zoneOf"));
  assert.ok(/Tracks\.curvature/.test(fn), "the one read must be the entry scan");
});

test("the cue counts the box down and then says STOP HERE on it", () => {
  // The last instruction of the sequence, and the only one with no second
  // chance: miss the box and the stop does not happen at all.
  const { pits, zone, hw } = commitSession();
  const boxAt = pits.boxThroughFor({ local: true });
  // ON THE BOX'S OWN CENTRE, because STOP HERE now means the car is SQUARE in
  // the bay, not merely somewhere past the working lane's line.
  const at = (m) => {
    const s = ((zone.sIn + boxAt - m) % 5386 + 5386) % 5386;
    return pits.cue({
      local: true, s, x: pits.laneCentre(hw, zone.side, s), speed: 6,
      pitState: "lane", tyre: { code: "M", tread: 0 }, tyreWear: 0.8, lap: 3,
    });
  };
  const far = at(34), near = at(14), on = at(0);
  assert.match(far.text, /PULL IN · 3\dm/, `expected a countdown, got ${far.text}`);
  assert.match(near.text, /PULL IN · 1\dm/, `expected a countdown, got ${near.text}`);
  assert.equal(on.text, "STOP HERE");
  assert.equal(on.phase, "stop");
  // Further out than MOVE_M the metres are still counted, but the instruction
  // is the lane the car is already in — not PULL IN, and not KEEP.
  const early = at(70);
  assert.equal(early.phase, "lane", `70 m out is not PULL IN: ${early.text}`);
  assert.match(early.text, /BOX 7\dm/, `…and still a countdown: ${early.text}`);
  // CROOKED IN THE BAY is not a stop, and it says which problem it is: on the
  // right arc, inside the working lane, but not centred on the box.
  const off = pits.cue({
    local: true, s: ((zone.sIn + boxAt) % 5386 + 5386) % 5386,
    x: pits.laneCentre(hw, zone.side, (zone.sIn + boxAt) % 5386) + 2.4 * zone.side, speed: 6,
    pitState: "lane", tyre: { code: "M", tread: 0 }, tyreWear: 0.8, lap: 3,
  });
  assert.ok(off.phase === "square" || off.phase === "keep",
            `a car off its box centre is not told it has arrived: ${off.phase} "${off.text}"`);
  // …and it counts DOWN: a number that grows as you approach is worse than none.
  assert.ok(far.dist > near.dist, `the countdown ran backwards: ${far.dist} -> ${near.dist}`);
});

// ── The player's reference plan ─────────────────────────────────────────────
// planFor gives the PLAYER a plan too — the one the pit wall would run — and
// nothing executes it: think() keeps its human guard. The HUD reads it
// (planInfo), the gap chips read the rivals' (windowOf), and it is re-cut once
// a lap on the set that is on the car (replan).

test("a human's plan never arms a stop: think() is the AI's, whatever the plan says", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);
  c.s = zone.sIn - 300; c.lap = 12; c.pitStops = 0; c.tyreWear = 0.3;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] };
  assert.equal(pits.think(c), "", "a human car through think() must say nothing");
  assert.equal(!!c.pitArmed, false, "…and must not be armed");
  c.human = false; c.local = false;
  assert.notEqual(pits.think(c), "", "the same car as an AI does fire its plan");
});

test("a red flag arms no AI stop: think() stands down while the field is held", () => {
  // Race control keeps state "race" under a red, so think() ran and every AI
  // inside the caution reach armed a "caution" stop for ~14 s of it.
  const { pits, zone, car, G } = commitSession();
  const c = car(0);
  c.human = false; c.local = false;
  c.s = zone.sIn - 300; c.lap = 12; c.pitStops = 0; c.tyreWear = 0.3;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] };
  G.cautionLevel = () => 4;
  assert.equal(pits.think(c), "", "a red flag: no stop");
  assert.equal(!!c.pitArmed, false, "…and nothing armed");
  G.cautionLevel = () => 3;
  assert.notEqual(pits.think(c), "", "the same plan under a safety car still fires");
});

test("planInfo reads the plan for the HUD: the stops, the next box lap, and the lap's state", () => {
  const { pits, zone, car } = commitSession();
  const c = car(0);
  c.s = zone.sIn - 300; c.pitStops = 0;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] };
  c.lap = 5;
  let i = pits.planInfo(c);
  assert.equal(i.state, "");
  assert.match(i.text, /^BOX L12 · [A-Z] · 1-STOP$/, "lap and tyre first: a narrow chip cuts the tail (#15752)");
  c.lap = 11; i = pits.planInfo(c);
  assert.equal(i.state, "soon"); assert.match(i.text, /^BOX NEXT LAP/);
  c.lap = 12; i = pits.planInfo(c);
  assert.equal(i.state, "now"); assert.match(i.text, /^BOX BOX BOX/);
  c.pitArmed = true; i = pits.planInfo(c);
  assert.equal(i.state, "", "a called stop carries no urgency of its own");
  assert.equal(i.text, "BOX THIS LAP · " + i.code, "a called stop names this lap");
  c.lap = 11; i = pits.planInfo(c);
  assert.deepEqual([i.text, i.next, i.lapsToStop], ["BOX THIS LAP · " + i.code, 11, 0], "…also when the plan said the next one (#16039)");
  c.lap = 12; c.pitArmed = false; c.pitStops = 1; i = pits.planInfo(c);
  assert.match(i.text, /DONE/, "the plan is served");
  c.pitPlan = { stops: 0, seq: ["hard"], stints: [25], lapsAt: [] }; c.pitStops = 0;
  assert.match(pits.planInfo(c).text, /NO STOP/);
  assert.equal(pits.planInfo({ local: true }), null, "no plan, nothing to paint");
});

test("planInfo paints a cheaper estimated stop, never FREE STOP", () => {
  // A caution with margin used to say FREE STOP — that oversold a point
  // estimate. The HUD must name the measured loss with a tilde.
  // planInfo moved to js/race/pit-strategy.js (#7883 R10); neither half may say FREE STOP.
  assert.equal(/FREE STOP/.test(readFileSync(join(ROOT, "js/race/pit-lane.js"), "utf8")), false, "FREE STOP must not remain in pit-lane.js");
  const src = readFileSync(join(ROOT, "js/race/pit-strategy.js"), "utf8");
  assert.equal(/FREE STOP/.test(src), false, "FREE STOP must not remain in pit-strategy.js");
  assert.match(src, /state = "cheap"/);
  assert.match(src, /CHEAPER STOP/);
  assert.match(src, /~.*s/);
  const eng = readFileSync(join(ROOT, "js/race/engineer.js"), "utf8");
  assert.equal(/FREE STOP|LOSES NOTHING/.test(eng), false,
    "engineer must not promise a free / zero-cost stop");
  assert.match(eng, /cheapStop/);
});

// FIA 2026 SR Section B Iss. 07, Art. B6.3.6: "each driver must use at least
// two (2) different specifications of dry-weather tyres during the Race" — the
// Race, not the Sprint. The planner forced the rule onto a season's sprint leg.
test("the two-compound rule binds a dry Race, never a Sprint (B6.3.6)", () => {
  const { pits, G, ctx } = commitSession();
  const asked = [];
  ctx.AiStrategy.stintPlan = (o) => { asked.push(o.twoCompound); return { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] }; };
  let stage = "sprint";
  ctx.SeasonCal = { stage: () => stage };
  pits.planFor(0.5, false, 25);                     // not a championship: a plain race
  G.seasonMode = true; G.season = { round: 0 };
  pits.planFor(0.5, false, 25);                     // the sprint leg of a weekend
  stage = "race";
  pits.planFor(0.5, false, 25);                     // the Grand Prix of the same weekend
  G.raceWeather = "rain";
  pits.planFor(0.5, false, 25);                     // a wet race is exempt anyway
  assert.deepEqual(asked, [true, false, true, false]);
});

test("windowOf names a rival's window for the gap chips: P<lap> within three laps, IN while stopping", () => {
  const { pits } = commitSession();
  const o = { pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [12, 13], lapsAt: [12] }, pitStops: 0, lap: 8, pitState: "none" };
  assert.equal(pits.windowOf(o), "", "four laps out is not a window");
  o.lap = 9; assert.equal(pits.windowOf(o), "P12");
  o.lap = 12; assert.equal(pits.windowOf(o), "P12");
  o.lap = 13; assert.equal(pits.windowOf(o), "", "a missed window is not advertised");
  o.pitState = "lane"; assert.equal(pits.windowOf(o), "IN");
  assert.equal(pits.windowOf({ lap: 3 }), "", "no plan, no window");
});

// ── The plan against the tyres actually worn ─────────────────────────────────
// The REAL worn-tyre payback (wetLapsToStop prices a short wet set with it, #5783 F2), from its
// own context: strategySession loads ai-strategy.js into the session context, and a second
// top-level `const AiStrategy` there would not parse.
// The real TyreModel, alone in a context: AiStrategy reads its tyre numbers from it at eval (#7896).
function realTyreContext() {
  const c = vm.createContext({});
  c.window = c;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), c, { filename: absSrc(f) });
  }
  return c;
}
// …and the four numbers a stubbed TyreModel must carry for the real planner to load beside it.
function realTyreNums() {
  if (!realTyreNums.v) {
    const T = vm.runInContext("TyreModel", realTyreContext());
    realTyreNums.v = { FUEL_LOAD: T.FUEL_LOAD, DROP_LIN: T.DROP_LIN, DROP_CLIFF: T.DROP_CLIFF, MIN_LIFE_LAPS: T.MIN_LIFE_LAPS };
  }
  return realTyreNums.v;
}
function realStrategy() {
  if (!realStrategy.v) {
    const c = realTyreContext();
    vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-strategy.js"), "utf8") + "\n;globalThis.AiStrategy = AiStrategy;", c, { filename: absSrc("js/physics/ai-strategy.js") });
    // The planner reads SportingRegs.compoundRuleMet and DriverRatings.toTraits at call time (#7506 phases 11, 12).
    for (const f of ["js/race/sporting-regs.js", "js/core/hash32.js", "js/data/driver-ratings.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), c, { filename: absSrc(f) });
    // cautionWindow reads RaceControl.pitWindowOpen at call time (#7930 m5): the real flag vocabulary beside it.
    vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), c, { filename: absSrc("js/race/race-control.js") });
    realStrategy.v = c.AiStrategy;
  }
  return realStrategy.v;
}
function realWornPays(q) { return realStrategy().wornPays(q); }
// A session with the REAL planner (AiStrategy.stintPlan) and the REAL rule
// (SportingRegs), because every bug below lived in the seam between them and
// this module — a stubbed planner would agree with anything.
function strategySession(laps) {
  const s = commitSession();
  const { ctx, G } = s;
  Object.assign(ctx.TyreModel, realTyreNums());   // the planner's tyre numbers, read at eval (#7896)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-strategy.js"), "utf8") + "\n;globalThis.AiStrategy = AiStrategy;", ctx, { filename: absSrc("js/physics/ai-strategy.js") });
  for (const f of ["js/core/hash32.js", "js/data/driver-ratings.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });   // toTraits (#7506 phase 12)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/consts.js"), "utf8"), ctx, { filename: absSrc("js/physics/consts.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-start.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-start.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-band.js"), "utf8"), ctx, { filename: absSrc("js/physics/ai-band.js") });   // AiDrive binds AiBand at eval (#9279)
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-drive.js"), "utf8") + "\n;globalThis.AiDrive = AiDrive;", ctx, { filename: absSrc("js/physics/ai-drive.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/race/sporting-regs.js"), "utf8") + "\n;globalThis.SportingRegs = SportingRegs;", ctx, { filename: absSrc("js/race/sporting-regs.js") });
  ctx.TyreModel.AI_CLASS = {
    soft: { code: "S", life: 0.48 }, medium: { code: "M", life: 0.74 }, hard: { code: "H", life: 1.05 }, wet: { code: "W", life: 0.72 },
  };
  ctx.TyreModel.startRecord = (car) => car.rec;
  G.lapsTarget = laps;
  G.tyres.lapsOn = (car) => car.lapsOnSet || 0;
  return s;
}

test("a NO STOP plan is re-cut when the set is wearing faster than planned", () => {
  // THE REPORTED BUG: the replan returned early when the plan had no next stop,
  // so "PLAN NO STOP" stood while the set was gone in three laps.
  const { pits, car } = strategySession(10);
  const c = car(0);
  c.lap = 4; c.lapsOnSet = 3; c.tyreWear = 0.9;          // 90 % gone after 3 of 10 laps
  c.tyre = { code: "M", life: 0.74, tread: 0 };
  c.tyreLog = [{ code: "M", lap0: 0, lap1: null }];
  c.pitPlan = { stops: 0, seq: ["medium"], stints: [10], lapsAt: [], pitLossLaps: 0.2 };
  assert.equal(pits.replan(c), true, "a set that will not reach the flag must change the plan");
  assert.ok(c.pitPlan.stops >= 1, `the new plan must stop: ${JSON.stringify(c.pitPlan)}`);
  assert.ok(c.pitPlan.lapsAt[0] >= 4 && c.pitPlan.lapsAt[0] <= 6, `…soon, not at the flag: BOX L${c.pitPlan.lapsAt[0]}`);
  assert.notEqual(c.pitPlan.seq[1], "medium", "…and onto a second dry compound, which a 10-lap Race owes");
});

// #14706: the player drives a Real Race past a recorded stop. One update a lap out on the road, as the game does.
test("a skipped recorded stop leaves the HUD, green or under a safety car", () => {
  for (const level of [0, 3]) {
    const { pits, car, G } = strategySession(25);
    const c = Object.assign(car(0), { human: true, local: true, prog: 50000, speed: 40, s: 2500, pitStops: 0, pitArmed: false, tyreWear: 0.4,
      tyre: { code: "M", life: 0.74, tread: 0 }, tyreLog: [{ code: "M", lap0: 0, lap1: null }],
      pitPlan: { scripted: true, stops: 2, seq: ["medium", "soft", "medium"], stints: [6, 12, 7], lapsAt: [6, 18], pitLossLaps: 0.2 } });
    G.cars = [c, { prog: 10000, speed: 40 }];   // a stop's worth of road behind: a caution stop is cheap
    G.cautionLevel = () => level;
    const on = (lap) => { c.lap = lap; pits.update(c, 0.1); return pits.planInfo(c); };
    const due = level ? "cheap" : "now";
    assert.equal(on(6).state, due, `caution ${level}: due on its lap`);
    assert.equal(on(7).state, due, "still offered a lap late");
    c.pitArmed = true;
    assert.deepEqual([on(8).text.slice(0, 12), on(8).next], ["BOX THIS LAP", 8], "a stop already called is this lap's");
    assert.equal(c.pitPlan.lapsAt[0], 6, "and holds its slot");
    c.pitArmed = false;   // aborted, or the entry was missed: read again on the same lap
    const i = on(8);
    assert.equal(i.state, "", `caution ${level}: missed, so the call is gone: ${i.text}`);
    assert.equal(i.next, 18, "the next recorded stop, on its own lap");
    assert.equal(on(18).state, due);
    const end = on(20);
    assert.equal(end.next, null, "none is due after the last one is skipped");
    assert.equal(end.state, "");
  }
});

test("the re-cut counts the compounds the car RAN, not the ones the plan named", () => {
  // Stopped once already from S onto S: the rule is still owed, whatever the
  // plan thought it had done. The old re-cut passed the plan's history and
  // announced NO MORE STOPS into a disqualification.
  const { pits, car } = strategySession(20);
  const c = car(0);
  c.lap = 12; c.pitStops = 1; c.lapsOnSet = 1; c.tyreWear = 0.05;
  c.tyre = { code: "S", life: 0.5, tread: 0 };
  c.tyreLog = [{ code: "S", lap0: 0, lap1: 11 }, { code: "S", lap0: 11, lap1: null }];
  c.pitPlan = { stops: 1, seq: ["hard", "medium"], stints: [10, 10], lapsAt: [11], pitLossLaps: 0.2 };
  pits.replan(c);
  assert.ok(c.pitPlan.stops >= 2, `one dry compound run, so another stop is owed: ${JSON.stringify(c.pitPlan)}`);
  assert.ok(new Set(c.pitPlan.seq.slice(2).concat("soft")).size >= 2, `…onto a different letter: ${c.pitPlan.seq}`);
});

test("AUTO never refits the letter a car that owes its second compound has run", () => {
  const { pits, car } = strategySession(25);
  const c = car(0);
  c.lap = 13; c.pitStops = 0; c.pitPlan = null;
  c.tyreLog = [{ code: "S", lap0: 0, lap1: null }];
  // Both sets reach the flag; the fastest is the soft — which is the DSQ.
  assert.equal(pits.pickFor(c).code, "M", "AUTO must fit the second compound the Race requires");
  c.tyreLog = [{ code: "M", lap0: 0, lap1: 6 }, { code: "S", lap0: 6, lap1: null }];
  assert.equal(pits.pickFor(c).code, "S", "with the rule met, the fastest set that lasts is fine");
});

// c.lap is the lap the car is ON (line crossings; grid 0). Remaining racing
// laps INCLUDING the current one are lapsTarget - lap + 1. pickFor / think
// used lapsTarget - lap, so AUTO fitted a set one lap short of the flag and
// wornPays refused a stop that would still pay back over the current lap.
test("AUTO remaining-laps count includes the lap the car is ON", () => {
  const { pits, car, G } = strategySession(5);   // under TWO_COMPOUND_MIN_LAPS
  // Soft lasts 1.5 racing laps; medium lasts 3. The default stub floors at 4,
  // which hid the off-by-one (both sets "reach" a bogus lapsLeft of 1).
  G.tyres.planLaps = (life) => (life < 0.6 ? 1.5 : 3);
  const c = car(0);
  c.lap = 4; c.pitStops = 0; c.pitPlan = null;
  c.tyreLog = [{ code: "H", lap0: 0, lap1: null }];
  // On lap 4 of 5 → 2 laps to the flag. Soft covers 1.5, medium covers 3.
  assert.equal(pits.pickFor(c).code, "M",
    "a soft that lasts 1.5 must not be chosen when 2 laps remain incl. the current");
});

test("a worn AI stop counts the current lap toward payback", () => {
  // wornPays: gainPerLap≈0.0825 at wear 1.2; pitLossLaps 0.12 → payback ≈1.45.
  // Bug lapsLeft=1 refuses; correct lapsLeft=2 (lap 4 of 5) accepts.
  const { pits, car } = strategySession(5);
  const c = car(0);
  c.human = false; c.local = false;
  c.lap = 4; c.pitStops = 0;
  c.tyreWear = 1.2; c.tyreWearF = 1.2; c.tyreWearR = 1.2;
  c.tyre = { code: "M", tread: 0, life: 0.74 };
  c.pitPlan = { stops: 0, seq: ["medium"], stints: [5], lapsAt: [], pitLossLaps: 0.12 };
  assert.equal(pits.think(c), "worn",
    "a cliff set with ~1.5-lap payback must still box when 2 laps remain incl. current");
});

test("a caution pull counts the lap the car is on before calling the next set long enough", () => {
  // lapsToFlag is lapsTarget - lap + 1. fits asked whether the NEXT set reaches
  // the flag with lapsTarget - lap, so a free stop was allowed onto a set one
  // lap short — the second stop the guard was written to prevent (Bahrain,
  // 12 laps, SC on lap 2). A planned later stop is already a c.lap index
  // (arms when the counter reaches it); only the flag fallback was short.
  const { pits, car, G } = strategySession(12);
  G.cautionLevel = () => 3;
  const c = car(0);
  c.human = false; c.local = false;
  c.lap = 2; c.pitStops = 0; c.tyreWear = 0.5;
  c.tyre = { code: "S", tread: 0, life: 0.48 };
  // Hard is the set a stop NOW would fit. 9.5 × 1.1 = 10.45, which covers
  // lapsTarget - lap (10) and not the 11 laps still owed, including this one.
  c.pitPlan = { stops: 1, seq: ["soft", "hard"], stints: [6, 6], lapsAt: [6], pitLossLaps: 0.2 };
  G.tyres.planLaps = (life) => (life >= 1 ? 9.5 : 40);
  assert.equal(pits.think(c), "",
    "9.5 laps must not be called enough for 11 laps to the flag");
  assert.equal(!!c.pitArmed, false, "the refused pull must not arm");
  // 10 × 1.1 = 11: the same car, a set that does reach, still takes the free stop.
  G.tyres.planLaps = (life) => (life >= 1 ? 10 : 40);
  assert.equal(pits.think(c), "caution",
    "a set that covers the lap the car is on still takes the safety-car stop");
});

// #5775 R1: worthStopping never read compoundDue, so a player who still owes
// the second dry compound (wear under CUE_WEAR) got no PIT cue / minimap "P"
// and then a one-compound DSQ. Lights only in the last COMPOUND_WARN_LAPS.
test("R1 (#5775): a one-compound set owed in the last 5 laps is worthStopping and cues even when fresh", () => {
  const { pits, car, zone } = strategySession(8);
  const c = car(0);
  c.tyreWear = 0; c.tyre = { code: "M", tread: 0 };
  c.tyreLog = [{ code: "M", lap0: 0, lap1: null }];
  c.pitState = "none"; c.s = zone.sIn - 200;
  c.lap = 4;                                          // lapsToFlag = 8 - 4 + 1 = 5 → due
  assert.equal(pits.compoundDue(c), true, "anti-vacuity: compound is due");
  assert.equal(pits.worthStopping(c), true, "owed compound must open the cue gate");
  assert.ok(pits.cue(c) != null, "the HUD cue must speak when the compound is owed");
  c.lap = 2;                                          // lapsToFlag = 7 → not yet
  assert.equal(pits.compoundDue(c), false);
  assert.equal(pits.worthStopping(c), false, "six or more laps to go: no PIT cue yet");
  assert.equal(pits.cue(c), null);
});

// #5775 R2: endRace exempts DUEL and armed practice from the two-compound DSQ
// (game.js cmpOn), but twoCompoundRule still drove the AI planner, the arm hold
// and compoundDue — rival stops the player does not need, and a false warning.
test("R2 (#5775): duel and armed practice do not apply the two-compound rule", () => {
  const { pits, G } = strategySession(10);
  G.session = "race"; G.seasonMode = false; G.duel = false; G.practice = false;
  assert.equal(pits.twoCompoundApplies(), true, "a 10-lap dry Race still binds");
  G.duel = true;
  assert.equal(pits.twoCompoundApplies(), false, "duel: same exemption endRace uses");
  G.duel = false; G.practice = true;
  assert.equal(pits.twoCompoundApplies(), false, "armed practice: same exemption");
  G.practice = false; G.duel = true; G.seasonMode = true;   // championship sticky duel setting
  assert.equal(pits.twoCompoundApplies(), true, "a championship race keeps the rule even if duel is sticky");
});

test("AUTO fits the plan's letter, and the HUD names the set the crew will fit", () => {
  const { pits, car } = strategySession(5);                // under the rule's minimum: no rule
  const c = car(0);
  c.lap = 2; c.pitStops = 0;
  c.tyreLog = [{ code: "S", lap0: 0, lap1: null }];
  c.pitPlan = { stops: 1, seq: ["soft", "medium"], stints: [2, 3], lapsAt: [2], pitLossLaps: 0.2 };
  assert.equal(pits.pickFor(c).code, "M", "the plan says M; the soft would also last, but the plan is what the HUD promised");
  assert.match(pits.planInfo(c).text, / M$/, "the HUD's letter is the one fitted");
  c.pitNext = { id: "soft", code: "S", life: 0.55, tread: 0 };
  assert.match(pits.planInfo(c).text, / S$/, "…and a selected set overrides it on the HUD too");
});

test("AUTO keeps the announced stint through box latch and the actual tyre fit", () => {
  for (const seq of [["soft", "medium"], ["soft", "medium", "soft"]]) {
    const { pits, car, G, zone, hw, fitted } = strategySession(5);
    const c = car(0);
    c.lap = 2; c._planLap = 2; c.pitStops = 0; c.pitArmed = true;
    c.tyreLog = [{ code: "S", lap0: 0, lap1: null }];
    c.pitPlan = { stops: seq.length - 1, seq, stints: [2, 3], lapsAt: [2, 4], pitLossLaps: 0.2 };
    c.s = (zone.sIn + pits.boxThroughFor(c)) % G.track.total;
    c.x = pits.laneCentre(hw, zone.side, c.s); c.speed = 0;
    assert.equal(pits.nextCode(c), "M", "the approach promises medium");
    pits.update(c, 0.1);
    assert.equal(c.pitState, "box");
    assert.equal(c.pitStops, 1);
    assert.equal(pits.nextCode(c), "M", "latching must not skip to the next stint");
    for (let i = 0; i < 30; i++) pits.update(c, 0.1);
    assert.equal(c.pitState, "out");
    assert.deepEqual(fitted.map((r) => r.code), ["M"], "the crew fits exactly the announced set once");
  }
});

test("the player's plan starts on the set the player is on", () => {
  // No `start` was passed: every player got the planner's own choice — "hard,
  // BOX L11" for a hypersoft gone by lap 4.
  const { pits } = strategySession(20);
  const hyper = pits.planFor(0.5, true, 20, { human: true, rec: { code: "S", life: 0.30, tread: 0 } });
  const hard = pits.planFor(0.5, true, 20, { human: true, rec: { code: "H", life: 1.05, tread: 0 } });
  assert.equal(hyper.seq[0], "soft");
  assert.equal(hard.seq[0], "hard");
  assert.ok(hyper.lapsAt[0] < hard.lapsAt[0], `a hypersoft stops before a hard: L${hyper.lapsAt[0]} vs L${hard.lapsAt[0]}`);
  assert.ok(hyper.lapsAt[0] <= 7, `a 6-lap set cannot be planned to lap ${hyper.lapsAt[0]}`);
});

test("an early stop re-cuts the plan instead of calling it DONE, and the strip still sums to the race", () => {
  // A 1-stop plan boxing on lap 15; the player stops on lap 3 (damage). The
  // stop index moved past the plan, the HUD read "1-STOP · DONE" with 17
  // laps left on a set that cannot do them, and replan bailed on it.
  const { pits, car } = strategySession(20);
  const c = car(0);
  c.lap = 4; c.pitStops = 1; c.lapsOnSet = 1; c.tyreWear = 0.12;     // wearing fast: ~8 laps in it, 17 to go
  c.tyre = { code: "M", life: 0.74, tread: 0 };
  c.tyreLog = [{ code: "S", lap0: 0, lap1: 3 }, { code: "M", lap0: 3, lap1: null }];
  c.pitPlan = { stops: 1, seq: ["soft", "medium"], stints: [15, 5], lapsAt: [15], pitLossLaps: 0.2 };
  assert.match(pits.planInfo(c).text, /DONE/, "the precondition: the served slot reads as done");
  assert.equal(pits.replan(c), true);
  assert.equal(c.pitPlan.lapsAt[0], 3, `the stop made is where it was made: ${c.pitPlan.lapsAt}`);
  assert.ok(c.pitPlan.lapsAt[1] > 4 && c.pitPlan.lapsAt[1] < 20, `…and one more to come: ${c.pitPlan.lapsAt}`);
  assert.doesNotMatch(pits.planInfo(c).text, /DONE/);
  assert.equal(c.pitPlan.stints.reduce((a, v) => a + v, 0), 20, `the stints cover the race: ${c.pitPlan.stints}`);
  assert.equal(c.pitPlan.stints.length, c.pitPlan.stops + 1);
});

test("in a wet race an AI's planned stop fits the wet tread, not the plan's slick", () => {
  // The plan's classes are dry. On inters, a planned stop fitted a medium —
  // the wrong tread — and the car was back in a lap later for the weather.
  const { pits, car } = commitSession({ weather: "rain" });
  const c = car(0);
  c.human = false; c.local = false; c.lap = 8; c.pitStops = 0; c.tyreWear = 0.4;
  c.s = 0;   // AT THE LINE: the numbers below are whole laps (the part of a lap already driven comes off `left`)
  c.tyre = { code: "W", tread: 2 };
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [8, 17], lapsAt: [8] };
  // On the RIGHT wet tyre the dry plan's lap is not a stop: the wet stint is
  // re-cut on the wet's own life (this stub measures none, so it runs on).
  assert.equal(pits.think(c), "", "a wet set at 40 % does not stop on the dry plan's lap");
  c.tyreWear = 1.3; c.tyreWearF = 1.3; c.tyreWearR = 1.3;
  assert.notEqual(pits.think(c), "", "a wet set past its life does");
  assert.equal(c.pitNext && c.pitNext.tread, 2, `…onto wets: ${JSON.stringify(c.pitNext)}`);
});

// wetLapsToStop, pinned by its numbers: think() hands its answer to AiStrategy.pitNow as q.lapsToStop / q.stopsLeft.
// Fixture: 25 laps, car on lap 8 (18 to the flag), wet life 0.72 → a fresh wet runs planLaps = 18 laps.
test("wetLapsToStop: the wet stint is cut midway between a fresh set reaching the flag and this one gone", () => {
  const s = commitSession({ weather: "rain" });
  const seen = [];
  s.ctx.AiStrategy.pitNow = (q) => { seen.push([q.lapsToStop, q.stopsLeft]); return ""; };
  const c = s.car(0);
  c.human = false; c.local = false; c.lap = 8; c.pitStops = 0; c.tyreWear = 0.4;
  c.s = 0;   // AT THE LINE: the numbers below are whole laps (the part of a lap already driven comes off `left`)
  c.tyre = { code: "W", tread: 2 };
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [8, 17], lapsAt: [8] };
  const run = (lapsOn, lapsLeft) => {
    s.G.tyres.lapsOn = () => lapsOn; s.G.tyres.lapsLeft = () => lapsLeft;
    seen.length = 0; s.pits.think(c); return seen[0];
  };
  // One lap on the set: the measured rate is ignored (2 left would stop now); 18 × (1 − 0.4) = 10.8 laps left on it.
  // round(((25 − 18) + (8 + 10.8)) / 2) − 8 = 5.
  assert.deepEqual(run(1, 2), [5, 1], "one lap on the set plans on the fresh life, not the measured rate");
  // Two laps on: the measured 5 laps. round((7 + 13) / 2) − 8 = 2.
  assert.deepEqual(run(2, 5), [2, 1], "two laps on, the measured rate cuts the stint");
  // Three laps on, the measured laps are de-fuelled (#5252): mean fuel over laps 5-7 is 0.80, over
  // 8-25 0.38, so × (1 + 0.22·0.80) / (1 + 0.22·0.38) = 1.085. 17 → 18.45 ≥ 18: no stop is left.
  assert.deepEqual(run(3, 17), [99, 0], "a set that reaches the flag with the 1.1 margin stops no more");
  // 15 → 16.28, × 1.1 < 18: round((7 + 8 + 16.28) / 2) − 8 = 8.
  assert.deepEqual(run(3, 15), [8, 1], "15 laps left is short of the flag, so it still stops");
  // No measured tyre hooks: no wet re-cut, no stop.
  delete s.G.tyres.lapsLeft;
  seen.length = 0; s.pits.think(c);
  assert.deepEqual(seen[0], [99, 0]);
});

test("wetLapsToStop counts what is LEFT of the lap the car is on, not the whole lap", () => {
  // VM, monaco rain seed 7, 5 laps, wear real: every AI boxed wet-for-wet at wear ~0.38-0.54 with
  // a set that would have reached the flag at ~0.95. Late in lap 2 of 5: 3.05 laps to run, 3.13 on the set.
  const s = commitSession({ weather: "rain" });
  const seen = [];
  s.ctx.AiStrategy.pitNow = (q) => { seen.push([q.lapsToStop, q.stopsLeft]); return ""; };
  const c = s.car(0);
  s.G.lapsTarget = 5;
  c.human = false; c.local = false; c.lap = 2; c.pitStops = 0; c.tyreWear = 0.384;
  c.tyre = { code: "W", tread: 2 };
  c.pitPlan = { stops: 0, seq: ["soft"], stints: [5], lapsAt: [] };
  s.G.tyres.lapsOn = () => 2; s.G.tyres.lapsLeft = () => 3.13;
  c.s = s.G.track.total * 0.95;
  s.pits.think(c);
  assert.deepEqual(seen[0], [99, 0], "0.05 + 3 laps to run on a set with 3.13: it reaches the flag");
  c.s = 0; seen.length = 0;
  s.pits.think(c);
  assert.equal(seen[0][1], 1, "at the START of that lap the same set is a lap short, and still stops");
});

test("wetLapsToStop de-fuels the measured rate: a set that reaches the flag on a lighter tank stays out (#5252)", () => {
  // VM, singapore rain seed 5, 5 laps, wear real: 8 of 21 AI boxed wet-for-wet at the start of lap 3,
  // wear 0.43, lapsLeft 2.65 — the straight line through two full-tank laps — and the 13 that stayed
  // out reached the flag at wear 0.92-0.95, because wear runs (1 + 0.22·fuel) and the tank empties.
  const s = commitSession({ weather: "rain" });
  const seen = [];
  s.ctx.AiStrategy.pitNow = (q) => { seen.push([q.lapsToStop, q.stopsLeft]); return ""; };
  const c = s.car(0);
  c.human = false; c.local = false; c.lap = 3; c.pitStops = 0; c.tyreWear = 0.431;
  c.tyre = { code: "W", tread: 2 };
  c.pitPlan = { stops: 0, seq: ["soft"], stints: [5], lapsAt: [] };
  s.G.tyres.lapsOn = () => 2; s.G.tyres.lapsLeft = () => 2.646;
  c.s = s.G.track.total * 0.004;
  const run = (laps) => { s.G.lapsTarget = laps; seen.length = 0; s.pits.think(c); return seen[0]; };
  // 2.996 to run; 2.646 × 1.1 = 2.91 read short. De-fuelled: mean fuel 0.90 over laps run, 0.40 to run,
  // × 1.198 / 1.088 = 1.101 → 2.91 laps, × 1.1 = 3.21: it reaches the flag.
  assert.deepEqual(run(5), [99, 0], "the marginal wet set in a 5-lap race goes to the flag");
  // The same set in an 8-lap race really runs out (2.91 laps for 6 to run) and still stops once.
  assert.equal(run(8)[1], 1, "a wet set that cannot reach the flag still stops");
});

test("wetLapsToStop: a wet set a little short of the flag with two laps left runs on; the stop must pay (#5783 F2)", () => {
  // VM, Bahrain dry->rain, 6 laps, seed 1: 6 of 21 AI made a second wet-for-wet stop at wear 0.45-0.81
  // with two laps left and lost 12-20 s; the car that stayed out won at wear 0.88 with no cliff.
  const s = commitSession({ weather: "rain" });
  const seen = [];
  s.ctx.AiStrategy.pitNow = (q) => { seen.push([q.lapsToStop, q.stopsLeft]); return ""; };
  const c = s.car(0);
  c.human = false; c.local = false; c.pitStops = 1; c.tyreWear = 0.6; c.s = 0;
  c.tyre = { code: "W", tread: 2 };
  c.pitPlan = { stops: 1, seq: ["soft", "medium"], stints: [3, 3], lapsAt: [3], pitLossLaps: 0.2 };
  s.G.tyres.lapsOn = () => 2; s.G.tyres.lapsLeft = () => 1.5;
  const run = (laps, lap) => { s.G.lapsTarget = laps; c.lap = lap; seen.length = 0; s.pits.think(c); return seen[0]; };
  // 2 laps to run on 1.5 (de-fuelled ~1.55): short, but it ends near wear 1.12; a fresh set wins back
  // ~0.06 of a lap a lap, against a lane of 0.2 laps: no stop.
  assert.deepEqual(run(6, 5), [99, 0], "two laps left on a set that is a little short: no wet-for-wet stop");
  // The same set with 5 laps to run would end near wear 1.9: the cliff pays for the lane.
  assert.equal(run(9, 5)[1], 1, "a wet set far short of the flag still stops");
});

test("lossS is the lane's net cost in seconds, and estimate agrees with it off a caution", () => {
  const { pits, car } = commitSession();
  const s = pits.lossS();
  assert.ok(s > 5 && s < 60, `a plausible pit loss: ${s}`);
  const est = pits.estimate(car(0));
  assert.ok(Math.abs(est.lossS - s) < 1e-9, `estimate's lossS is the same number off a caution (${est.lossS} vs ${s})`);
});

// THE PIT LOSS IS ONE NUMBER. There were THREE formulas for it — the planner's
// (0.55·vTop over the lane), the STRATEGY row's (0.75·vTop over the lane) and
// the caution estimate's (a third) — so the planner priced a stop at 7.3 s, the
// player was told 9.0, and a measured stop on Bahrain cost 15.0. Buying stops
// at half price is what put two of them in a 20-lap race.
test("the pit loss counts the WHOLE complex, not just the lane", () => {
  const { pits, G } = commitSession();
  const lane = pits.zoneOf().lenM;
  // No pit model on the stub track: the loss falls back to the lane alone.
  const bare = pits.lossS();
  // …and with one, the entry and exit roads count too, because the limiter
  // holds the car over all three (PitLane.held).
  G.track.pit = { lenM: lane, entryRoadM: 70, exitRoadM: 80 };
  const whole = pits.lossS();
  assert.ok(whole > bare, `the roads cost something (${whole.toFixed(2)} vs ${bare.toFixed(2)})`);
  // 150 m more at the limit, minus what it would have taken on the straight.
  const atLimit = 150 / (G.vTop() * pits.zoneOf().limitFrac);
  assert.ok(whole - bare > atLimit * 0.5 && whole - bare < atLimit,
    `and it costs about the extra span at the limit (+${(whole - bare).toFixed(2)} s vs ${atLimit.toFixed(2)} s gross)`);
  delete G.track.pit;
});

test("#14895 R1: the climb back to speed is priced only as far as the next corner", () => {
  const at = (cornerM) => {   // a corner `cornerM` past the painted lane's exit line, on a fresh track object
    const { pits, G, ctx } = commitSession(), out = pits.zoneOf().sOut, L = G.track.total, vTop = G.vTop();
    ctx.Tracks.curvature = (t, s) => { const d = ((s - out) % L + L) % L; return d >= cornerM && d < cornerM + 100 ? 0.02 : 0; };
    ctx.AiDrive = { cornerSpeed: (k) => (k > 0 ? 25 : 1e3) }; ctx.PhysicsConsts = { VMAX: vTop }; G.LAT_MAX = 30; G.pace = { k: 1 };
    return pits.lossS();
  };
  const whole = at(Infinity), none = at(0), some = at(160);
  assert.ok(none < some && some < whole, `0 m ${none.toFixed(2)} < 160 m ${some.toFixed(2)} < open road ${whole.toFixed(2)}`);
});

test("#15851: the road a wet stop is priced against brakes at the wet rate; dry is unchanged", () => {
  const loss = (weather, wetness) => {
    const { pits, G, ctx } = commitSession(), out = pits.zoneOf().sOut, L = G.track.total;
    ctx.Tracks.curvature = (t, s) => { const d = ((s - out) % L + L) % L; return d >= 500 && d < 600 ? 0.02 : 0; };
    ctx.AiDrive = { cornerSpeed: (k) => (k > 0 ? 25 : 1e3) }; ctx.PhysicsConsts = { ...ctx.PhysicsConsts, VMAX: G.vTop() };
    G.LAT_MAX = 30; G.pace = { k: 1 }; G.BRAKE = 22;
    ctx.TyreModel = vm.runInContext("TyreModel", realTyreContext());   // the real wet-grip rows
    if (weather) { G.raceWeather = weather; G.trackWetness = () => wetness; }
    return pits.lossS();
  };
  const bare = loss(), dry = loss("dry", 0), rain = loss("rain", 1), snow = loss("snow", 1);
  assert.equal(dry, bare, "dry: the same number to the bit");
  assert.ok(rain < dry && snow < rain, `earlier braking on the road costs the stop less: dry ${dry.toFixed(3)}, rain ${rain.toFixed(3)}, snow ${snow.toFixed(3)}`);
});

test("a caution makes the same stop cheaper, by the same formula", () => {
  const { pits, car, G } = commitSession();
  const green = pits.lossS();
  let level = 0;
  G.cautionInfo = () => ({ level });
  level = 2; const vsc = pits.estimate(car(0)).lossS;
  level = 3; const sc = pits.estimate(car(0)).lossS;
  assert.ok(vsc < green, `a VSC stop costs less than a green one (${vsc.toFixed(2)} vs ${green.toFixed(2)})`);
  assert.ok(sc < vsc, `and a safety car less still (${sc.toFixed(2)})`);
  assert.ok(sc >= pits.zoneOf().boxS, "never less than the time on the jacks");
});

test("estimate gapS is at OUR pace — a crawling car behind cannot invent a free stop", () => {
  // 40 m behind at 80 m/s is 0.5 s. At the behind car's crawl of 2 m/s the same
  // metres read as 20 s and marginS went positive against a ~15 s pit loss.
  const { pits, car, G } = commitSession();
  G.cautionInfo = () => ({ level: 2 });
  const me = car(0); me.prog = 1000; me.speed = 80;
  const behind = { prog: 960, speed: 2, retired: false, finished: false };
  G.cars = [me, behind];
  const est = pits.estimate(me);
  assert.ok(est && est.gapS != null, "a car behind yields a gap");
  assert.ok(Math.abs(est.gapS - 0.5) < 1e-9, `gapS at our 80 m/s is 0.5 s, got ${est.gapS}`);
  assert.ok(est.marginS < 0, `a half-second gap is not a free stop (margin ${est.marginS})`);
  // Same metres, same crawl behind — still our pace if we are the ones boxing.
  me.speed = 40;
  const slow = pits.estimate(me);
  assert.ok(Math.abs(slow.gapS - 1) < 1e-9, `at our 40 m/s the gap is 1 s, got ${slow.gapS}`);
});

test("estimate gapS floors our pace at 0.26 x vTop and skips a car in the lane (#14137)", () => {
  // The engineer and the HUD divide by max(speed, 0.26 vTop); estimate divided
  // by our raw 5 m/s hairpin speed, so 100 m read as 20 s and BOX NOW flickered.
  const { pits, car, G } = commitSession();
  const me = car(0); me.prog = 1000; me.speed = 5;
  const inLane = { prog: 990, speed: 20, pitState: "lane", retired: false, finished: false };
  const behind = { prog: 900, speed: 70, pitState: "none", retired: false, finished: false };
  G.cars = [me, inLane, behind];
  const est = pits.estimate(me);
  const floor = G.vTop() * 0.26;
  assert.ok(floor > 5, `the floor is above the crawl (${floor})`);
  assert.ok(Math.abs(est.gapS - 100 / floor) < 1e-9, `100 m at the vTop floor, not the lane car's 10 m: ${est.gapS}`);
  inLane.pitState = "none";
  assert.ok(Math.abs(pits.estimate(me).gapS - 10 / floor) < 1e-9, "once out of the lane it is the car behind again");
});

// ── `held`: how long the lane's rules apply ──────────────────────────────────
// One predicate for everything the lane forbids — the speed cap, and now
// overtake and X-mode, which are not a driver's to use between the lines. It is
// a STATE plus the exit road, never a half-plane: a car running wide on the pit
// straight must not read as held, which is the same invariant `inLane` carries.
test("held is the lane's own states, and never a position on the road", () => {
  const { pits, zone } = commitSession();
  const at = (pitState, s) => ({ local: true, pitState, s: s == null ? zone.sIn + 20 : s });
  assert.equal(pits.held(at("lane")), true, "rolling down the lane");
  assert.equal(pits.held(at("box")), true, "on the jacks");
  assert.equal(pits.held(at("none")), false, "a car on the racing line is never held");
  assert.equal(pits.held(at("armed")), false, "armed is the approach, before the line");
  assert.equal(pits.held(null), false, "no car, nothing held");
  // A served car is held until the exit — but only while it is still in the
  // complex. Past the window with no exit road under it, the rules are off.
  assert.equal(pits.held(at("out", zone.sIn + 20)), true, "served, still inside the window");
  const half = ((zone.sIn + 5386 / 2) % 5386 + 5386) % 5386;
  assert.equal(pits.held(at("out", half)), false, "half a lap away, the stop is over");
});

test("stuck is the nearest car ahead, not any car inside the window", () => {
  // think() runs the real rivalsOf (the real AiStrategy.STRAT: STUCK_GAP_S 1.0 s)
  // and latches c._stuckFrom on the progress where it first read STUCK.
  const { pits, G } = strategySession(20);
  const ai = (prog, pitStops) => ({ human: false, local: false, speed: 40, lap: 8, prog, pitStops,
    pitState: "none", tyre: { code: "M", tread: 0 }, tyreWear: 0.5, lapsOnSet: 8 });
  const c = ai(1000, 0);
  c.craft = 0.9;   // a driver who may undercut: the wall reads the field, and latches, for no other (#15005 R1-7)
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [10, 10], lapsAt: [10], pitLossLaps: 0.2 };
  const near = ai(1020, 0);    // 0.5 s up the road
  const far = ai(1036, 0);     // 0.9 s: still inside the window, but not the car in front
  G.cars = [c, near, far];   // the window's LAST car is the far one (the old latch)
  const stuck = () => { c._stuckFrom = null; pits.think(c); return c._stuckFrom != null; };
  assert.equal(stuck(), true, "behind an unstopped car on the same stops, inside 1 s: stuck");
  assert.equal(c._stuckFrom, 1000, "latched on the progress it started at");
  // The car directly ahead has already stopped (fresher rubber): not stuck,
  // whatever the backmarker further up the window is doing.
  near.pitStops = 1;
  assert.equal(stuck(), false, "the nearest car ahead is on fresher rubber, so the undercut is not ours");
  // We have stopped and it has not: we are stuck behind it on our fresher set.
  near.pitStops = 0; far.pitStops = 0; c.pitStops = 1;
  c.pitPlan = { stops: 2, seq: ["medium", "hard", "soft"], stints: [5, 5, 10], lapsAt: [5, 10], pitLossLaps: 0.2 };
  assert.equal(stuck(), true, "a car on older rubber than ours, directly ahead, holds us up");
  // Nearest in the lane: not a car we are stuck behind, even with one behind it in the window.
  c.pitStops = 0;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], stints: [10, 10], lapsAt: [10], pitLossLaps: 0.2 };
  near.pitState = "lane";
  assert.equal(stuck(), false, "the car ahead is already in the lane");
  // Outside the window: 1.5 s up the road is not stuck.
  near.pitState = "none"; near.prog = 1060; far.prog = 1080;
  assert.equal(stuck(), false, "1.5 s ahead is free air");
});

// #7247 member 1: the verdict `why` think() hands back (and stores on c.pitWhy), pinned for five constructed
// cases with the REAL planner. It must read the same before and after AiDrive's strategy forwarders go.
test("think(): the pit-call why, one case each (cover, undercut, stuck, caution, worn) and no-pit", () => {
  const { pits, G, ctx } = strategySession(20);
  const ai = (prog, over = {}) => Object.assign({ human: false, local: false, speed: 40, lap: 8, prog, pitStops: 0,
    pitState: "none", tyre: { code: "M", tread: 0 }, tyreWear: 0.5, lapsOnSet: 8,
    pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [10, 10], lapsAt: [10], pitLossLaps: 0.2 } }, over);
  const run = (c, others, caution = 0) => {
    G.cars = [c, ...others]; G.cautionInfo = () => ({ level: caution });
    const why = pits.think(c);
    return { why, latched: c._stuckFrom != null, pitWhy: c.pitWhy || null };
  };
  const pitted = { pitState: "lane" };
  // no pit: a plan two laps off, no rival, no caution
  assert.equal(run(ai(1000), []).why, "", "no call");
  // cover: a rival right behind is already in the lane, the driver reacts (temper) and the set is worn enough
  const cover = run(ai(1000, { id: "v", lapsOnSet: 8 }), [ai(980, pitted)]);
  // stuck: the _stuckFrom latch sets on the first tick behind a car on the same stops; a lap later (STUCK_LAPS) the
  // same car, still stuck, calls the undercut (its attack temper allowing)
  const sc = ai(1000, { craft: 0.9, pitPlan: { stops: 1, seq: ["medium", "hard"], stints: [9, 11], lapsAt: [9], pitLossLaps: 0.2 } }), ahead = ai(1020);
  const stuck = run(sc, [ahead]);
  const lap = G.track.total * vm.runInContext("AiStrategy.STRAT.STUCK_LAPS", ctx);
  sc.prog += lap; ahead.prog += lap;
  const undercut = run(sc, [ahead]);
  const caution = run(ai(1000), [], 2);
  const worn = run(ai(1000, { tyreWear: 1.1, pitPlan: { stops: 0, seq: ["medium"], stints: [20], lapsAt: [], pitLossLaps: 0.2 } }), []);
  const table = { cover: cover.why, undercut: undercut.why, stuck: stuck.latched, caution: caution.why, worn: worn.why };
  assert.deepEqual(table, { cover: "cover", undercut: "undercut", stuck: true, caution: "caution", worn: "worn" }, JSON.stringify([cover, undercut, stuck, caution, worn]));
  assert.equal(caution.pitWhy, "caution", "think() records the why on the car");
});

// ── A box with no garage behind it is a place in the FAST lane (L16) ─────────
// jeddah, jerez and mont_tremblant have no bays. TrackPit.at() collapsed the
// working lane onto the fast lane's OUTER edge there, 0.9 m beyond where the
// driving boundary lets a car's centre go, so the latch (inBoxLat + boxSquare)
// accepted a human's stop only in a ~10 cm band against the pit wall: "SQUARE IT
// UP", and no crew. These build the real circuits and stop a real car on them.
const require = createRequire(import.meta.url);
const { buildContext } = require(join(ROOT, "tools/lib/track-build-vm.cjs"));
const BUILT = (() => {
  const { Tracks } = buildContext(), memo = {};
  const def = (id) => Tracks.LIST.find((d) => d.id === id);
  // The pit model alone: Tracks.buildSteps sets track.pit (TrackPit.build, which alone writes hasBays)
  // right after the centreline and before terrain, scenery and props, so stopping the generator there reads the
  // same model as the full build at a fraction of its cost (#6569 rank 2: the 52-circuit roster test was 69-96 s).
  const pitOnly = (id) => {
    if (memo[id]) return memo[id].pit;
    const it = Tracks.buildSteps(def(id));
    try {
      for (;;) { const r = it.next(); if (r.done) return r.value.pit; if (r.value && r.value.pit) return r.value.pit; }
    } finally { it.return(); }
  };
  return { Tracks, pitOnly, build: (id) => memo[id] || (memo[id] = Tracks.build(def(id))) };
})();

test("#14932: a VSC estimate on the corner-model walk is not priced at green-flag road speed", () => {
  // walkRoad must slow the virtual road (VSC roadFrac 0.6) AND use
  // AiDrive.cornerSpeed over Tracks.curvature — not a flat vTop price.
  const track = BUILT.build("monza");
  const s = commitSession({ real: { Tracks: BUILT.Tracks, track }, vTop: 72 });
  const { ctx, G, pits, car } = s;
  Object.assign(ctx.TyreModel, realTyreNums());
  vm.runInContext(readFileSync(join(ROOT, "js/physics/ai-strategy.js"), "utf8") + "\n;globalThis.AiStrategy = AiStrategy;", ctx, { filename: absSrc("js/physics/ai-strategy.js") });
  for (const f of ["js/core/hash32.js", "js/data/driver-ratings.js", "js/physics/consts.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  G.LAT_MAX = 22;
  G.pace = { k: 0.84 };
  G.BRAKE = 35;
  G.aTop = () => 12;
  const green = pits.lossS();
  assert.ok(green > 25, `Monza green loss uses the built complex (${green.toFixed(2)} s)`);
  G.cautionInfo = () => ({ level: 0 });
  const estGreen = pits.estimate(car(0)).lossS;
  assert.ok(Math.abs(estGreen - green) < 1e-6, "green estimate matches lossS before any caution");
  G.cautionInfo = () => ({ level: 2 });
  const vsc = pits.estimate(car(0)).lossS;
  assert.ok(vsc < green - 1, `VSC walkRoad must not price at green-flag road speed (${vsc.toFixed(2)} vs ${green.toFixed(2)})`);
  G.cautionInfo = () => ({ level: 3 });
  const sc = pits.estimate(car(0)).lossS;
  assert.ok(sc < vsc, `safety-car fraction is slower still (${sc.toFixed(2)} vs ${vsc.toFixed(2)})`);
});

/** A human at the box of the last row (MY TEAM's bay) of circuit `id`, stationary at lateral `x`. */
function stoppedAtBox(id, x) {
  const track = BUILT.build(id);
  const S = commitSession({ real: { Tracks: BUILT.Tracks, track } });
  const c = { local: true, human: true, pitArmed: true, pitState: "lane", speed: 0, lap: 3,
              tyre: { code: "M", tread: 0 }, x: 0, head: undefined };
  c.s = ((S.zone.sIn + S.pits.boxThroughFor(c)) % track.total + track.total) % track.total;
  c.x = typeof x === "function" ? x(Tracks_at(track, c.s)) : x;
  return { S, track, c };
}
const Tracks_at = (track, s) => BUILT.Tracks.pitLaneAt(track, s);

/** The lateral band over which a stationary human at the box serves its stop, and the wall limit. */
function acceptBand(id) {
  const { S, track, c } = stoppedAtBox(id, 0);
  const side = track.pit.side, rib = Tracks_at(track, c.s);
  let lo = Infinity, hi = -Infinity;
  const k = Math.round(c.s / track.total * track.n) % track.n;
  const reach = (side > 0 ? track.barR : track.barL)[k] - track.hw[k];   // the wall clamp: how far out the car's CENTRE can get
  for (let d = 0; d <= reach + 1e-6; d += 0.01) {
    c.x = side * (track.hw[k] + d);
    if (S.pits.inBoxLat(c, 0, side) && S.pits.boxSquare(c)) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
  }
  return { lo, hi, width: hi - lo, rib, S, track, c };
}

for (const id of ["jeddah", "jerez", "mont_tremblant"]) {
  test(`${id}: no bays, so the box is the fast lane's own centre`, () => {
    const { track } = stoppedAtBox(id, 0);
    assert.equal(track.pit.hasBays, false, `${id} grew garage bays — pick another bay-less circuit`);
    const b = track.pit.row.boxes[0], rib = BUILT.Tracks.pitLaneAt(track, b.s);
    assert.ok(Math.abs(rib.workCentre - rib.centre) < 1e-6, `workCentre ${rib.workCentre} != fast-lane centre ${rib.centre}`);
    assert.ok(Math.abs(rib.workIn - rib.inner) < 1e-6, `workIn ${rib.workIn} != lane inner edge ${rib.inner}`);
    assert.ok(Math.abs(rib.workCentre) < Math.abs(rib.fastOut) - 1, "the box centre sat on the pit wall again");
  });

  test(`${id}: a stop at the lane centre latches; the accepted band is a car's worth, not 10 cm`, () => {
    const { S, track, c } = stoppedAtBox(id, (rib) => rib.workCentre);
    assert.ok(S.pits.inBoxLat(c, 0, track.pit.side), "the lane centre is not 'in the box'");
    assert.ok(S.pits.boxSquare(c), "the lane centre is not 'square' — the player is told SQUARE IT UP");
    S.pits.update(c, 0.1);
    assert.equal(c.pitState, "box", "a car stopped at the lane centre did not get its crew");
    assert.equal(c.pitStops, 1);
    const band = acceptBand(id);
    assert.ok(band.width >= 1.8, `${id} accept band ${band.width.toFixed(2)} m wide (was 0.10 m)`);
    // …and it is still a box, not "anywhere": the racing line is outside it.
    c.x = 0;
    assert.ok(!S.pits.inBoxLat(c, 0, track.pit.side) || !S.pits.boxSquare(c), "the racing line latched a stop");
  });
}

test("bay circuits' working lane keeps its band ordering and stays inside the corridor", () => {
  // Relational (RC1-14): the old golden numbers were measured on one base commit, so a legitimate lane
  // change failed them and a base bug was baked in. These are the invariants the no-bay fix must not break.
  for (const id of ["bahrain", "monaco"]) {
    const track = BUILT.build(id);
    assert.equal(track.pit.hasBays, true, id);
    const a = JSON.parse(JSON.stringify(BUILT.Tracks.pitLaneAt(track, track.pit.row.boxes[5].s)));
    assert.ok(a.inner < a.centre && a.centre < a.fastOut && a.fastOut < a.workIn && a.workIn < a.workCentre && a.workCentre < a.outer,
      `${id}: lane bands out of order ${JSON.stringify(a)}`);
    assert.ok(Math.abs(a.width - (a.outer - a.inner)) < 1e-9, `${id}: width is outer - inner`);
    assert.equal(a.w, 1); assert.equal(a.v, 1);
  }
});

// 10-F1: the painted box lines/team bars sat 1.3 m BEYOND the outer wall on the bay-less
// complexes (they used the static corridor/working-lane bands that collapse there). The
// paint must lie across the fast lane — where TrackPit.at().workCentre now stops the car.
{
  const { Tracks, TrackMesh, sandbox } = buildContext();
  const paint = (id) => {
    const track = Tracks.build(Tracks.LIST.find((d) => d.id === id));
    const out = { pos: [], nrm: [], col: [], idx: [] };
    TrackMesh.buildPitBoxes(track, out);
    return { track, out };
  };
  const hashOf = (pos) => { let h = 2166136261; for (const v of pos) { h ^= Math.round(v * 1000) | 0; h = Math.imul(h, 16777619) >>> 0; } return h; };

  for (const id of ["jeddah", "jerez", "mont_tremblant"]) {
    test(`${id}: pit-box paint lies inside the fast lane, not past the outer wall`, () => {
      const { track, out } = paint(id);
      const p = track.pit, sd = p.side, box = p.row.boxes[0];
      assert.equal(p.hasBays, false, `${id} grew bays`);
      assert.ok(out.pos.length > 0, "no box paint at all");
      const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
      sandbox.TrackSpline.sample(track, box.s, smp);
      const rib = Tracks.pitLaneAt(track, box.s);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < out.pos.length; i += 3) {
        // only the first box: stay within its own footprint along the lane
        const d = [out.pos[i] - smp.p[0], out.pos[i + 1] - smp.p[1], out.pos[i + 2] - smp.p[2]];
        if (Math.abs(d[0] * smp.t[0] + d[1] * smp.t[1] + d[2] * smp.t[2]) > p.row.boxLen) continue;
        const lat = sd * (d[0] * smp.r[0] + d[1] * smp.r[1] + d[2] * smp.r[2]) - smp.hw;
        lo = Math.min(lo, lat); hi = Math.max(hi, lat);
      }
      const inner = Math.abs(rib.inner) - smp.hw, outer = Math.abs(rib.fastOut) - smp.hw;
      assert.ok(lo >= inner - 0.05, `paint starts ${lo.toFixed(2)} m out, lane starts ${inner.toFixed(2)}`);
      assert.ok(hi <= outer + 0.05, `paint reaches ${hi.toFixed(2)} m out, past the lane's outer edge ${outer.toFixed(2)} (the wall)`);
      const mid = Math.abs(rib.workCentre) - smp.hw;
      assert.ok(lo < mid && mid < hi, "the stop position is not inside the painted box");
    });
  }

    test("bay circuits' pit-box paint is quads for every box, inside the pit corridor", () => {
    // Relational, not a golden hash pinned to a base commit: any legitimate geometry change used to fail
    // the hash and a base bug was baked in (RC1-14). What matters for a bay circuit is that the lane
    // branch did not touch it: the paint is quads, at least one per box, and stays inside the lane.
    for (const id of ["silverstone", "monaco"]) {
      const { track, out } = paint(id);
      const p = track.pit, boxes = p.row.boxes;
      assert.equal(p.hasBays, true, id);
      assert.ok(out.pos.length > 0 && out.idx.length > 0, `${id}: no box paint at all`);
      const verts = out.pos.length / 3;
      assert.equal(out.idx.length * 2, verts * 3, `${id}: the paint is quads (6 indices per 4 vertices)`);
      assert.ok(verts >= boxes.length * 4, `${id}: at least one quad per box (${verts} vertices, ${boxes.length} boxes)`);
      const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
      const box = boxes[0];
      sandbox.TrackSpline.sample(track, box.s, smp);
      const rib = Tracks.pitLaneAt(track, box.s);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < out.pos.length; i += 3) {
        const d = [out.pos[i] - smp.p[0], out.pos[i + 1] - smp.p[1], out.pos[i + 2] - smp.p[2]];
        if (Math.abs(d[0] * smp.t[0] + d[1] * smp.t[1] + d[2] * smp.t[2]) > p.row.boxLen) continue;
        const lat = p.side * (d[0] * smp.r[0] + d[1] * smp.r[1] + d[2] * smp.r[2]) - smp.hw;
        lo = Math.min(lo, lat); hi = Math.max(hi, lat);
      }
      const inner = Math.abs(rib.inner) - smp.hw, outer = Math.abs(rib.outer) - smp.hw;
      assert.ok(lo >= inner - 0.05 && hi <= outer + 0.05, `${id}: paint ${lo.toFixed(2)}..${hi.toFixed(2)} m outside the corridor ${inner.toFixed(2)}..${outer.toFixed(2)}`);
    }
  });
}

test("release GO retains qualifying closing traffic without changing pit state", () => {
  const { pits, G, zone, car } = commitSession();
  const c = car(0); c.s = zone.sOut - 20; c.pitState = "out"; c.pitOutT = 1; c.speed = 10;
  const o = { s: c.s - 30, speed: 60, code: "RIV", pitState: "none" };
  G.cars = [c, o]; const before = JSON.stringify(c);
  assert.equal(pits.cue(c).text, "GO — RIV CLOSING");
  assert.equal(pits.cue(c).phase, "served"); assert.equal(JSON.stringify(c), before);
  for (const bad of [{ retired: true }, { finished: true }, { pitState: "lane" }, { s: c.s + 10 }]) {
    G.cars = [c, { ...o, ...bad }]; assert.equal(pits.cue(c).text, "GO GO GO");
  }
  G.cars = [c, o]; c.pitOutT = 0;
  assert.equal(pits.cue(c).text, "MERGE — RIV CLOSING");
});

// Perf plan C-2: think() asked RaceControl.flagOut(G.cars) once per AI, a scan
// of the whole field each time (21 a step). game.js brackets its car loop with
// stepBegin/stepEnd, inside which the answer is read once; outside the bracket
// (this file's direct calls, dev hooks) every think() still scans live.
test("think() scans for the chequered flag once per step inside the car-loop bracket", () => {
  const { pits, ctx, ai, records } = aiWeatherSession("dry");
  let scans = 0, out = false;
  ctx.RaceControl = { ...ctx.RaceControl, flagOut: () => { scans++; return out; } };
  const field = Array.from({ length: 6 }, () => Object.assign(ai(0, null), { pitArmed: false, pitState: "none", pitNext: null }));
  pits.stepBegin();
  for (const c of field) pits.think(c);
  pits.stepEnd();
  assert.equal(scans, 1, "one flagOut scan for the whole step");
  for (const c of field) pits.think(c);
  assert.equal(scans, 7, "outside the bracket every think() scans live");
  // The memo never outlives its step: the flag coming out is seen on the next one.
  out = true;
  pits.stepBegin();
  for (const c of field) assert.equal(pits.think(c), "", "a flagged leader means no stop pays");
  pits.stepEnd();
  assert.equal(scans, 8);
  assert.ok(records.soft, "fixture sanity");
});

test("planInfo shares only this player's synchronous estimate and preserves computed-null", () => {
  const { pits, car, G } = commitSession();
  const c = car(0); c.prog = 10000; c.pitStops = 0; c.lap = 8; c.tyreWear = 0.4;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], lapsAt: [10] };
  let level = 2, scanned = 0;
  G.cautionInfo = () => ({ level });
  const behind = { prog: 0, speed: 50 };
  G.cars = { *[Symbol.iterator]() { scanned++; yield c; yield behind; } };
  const reads = { player: c };
  const first = pits.planInfo(c, reads);
  assert.equal(scanned, 1); assert.ok(reads.estimate); assert.equal(first.state, "cheap");
  assert.deepEqual(pits.planInfo(c, reads), first); assert.equal(scanned, 1);
  const suppressed = pits.planInfo(c, { player: c, estimate: null });
  assert.equal(scanned, 1); assert.notEqual(suppressed.state, "cheap");
  pits.planInfo(c, { player: {}, estimate: null }); assert.equal(scanned, 2, "wrong-player values cannot suppress current reads");
  assert.deepEqual(pits.planInfo(c), first); assert.equal(scanned, 3, "legacy one-argument call still derives normally");
  behind.prog = 9999; level = 3;
  const next = { player: c };
  const changed = pits.planInfo(c, next);
  assert.equal(scanned, 4); assert.notEqual(changed.state, "cheap", "a fresh tick observes changed field and caution");
  assert.notEqual(next.estimate, reads.estimate);
  level = 0; const green = { player: c };
  pits.planInfo(c, green); assert.equal(scanned, 4); assert.equal(green.estimate, undefined, "green plan doesn't request an estimate");
});

test("HUD plan and actual Strategy share one caution field scan and preserve visible/ARIA outputs", () => {
  const { pits, car, G, ctx } = commitSession();
  const c = car(0); c.prog = 10000; c.rank = 1; c.tyreWear = .4;
  c.pitPlan = { stops: 1, seq: ["medium", "hard"], lapsAt: [5] };
  let scans = 0;
  G.cautionInfo = () => ({ level: 2 });
  G.cars = { *[Symbol.iterator]() { scans++; yield c; yield { prog: 0, speed: 50 }; } };
  G.state = "race"; G.session = "race"; G.ranked = [c]; G.pits = pits;
  G.tyres.lapsLeft = () => 10;
  const mk = () => ({ hidden: false, style: {}, attrs: {}, children: [], textContent: "",
    setAttribute(k, v) { this.attrs[k] = String(v); }, appendChild(el) { this.children.push(el); return el; } });
  const root = mk(); root.hidden = true;
  ctx.document = { body: { classList: { contains: () => false } }, getElementById: id => id === "hud-strat" ? root : null, createElement: mk };
  ctx.HudElements = { isOn: () => true };
  ctx.Dom = { writer: () => ({ hText: (el, v) => { el.textContent = v; } }) };
  withI18n(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/ui/hud-strategy.js"), "utf8"), ctx, { filename: absSrc("js/ui/hud-strategy.js") });
  const S = vm.runInContext("HudStrategy", ctx);
  const view = () => JSON.stringify([root.children, root.attrs]);
  const legacyPlan = pits.planInfo(c);
  S.tick(G, c);
  const expected = view();
  assert.equal(scans, 2, "separate calls each compute their own estimate");
  scans = 0;
  const reads = { player: c, spent: G.tyres.spent(c), left: G.tyres.lapsLeft(c) };
  reads.plan = pits.planInfo(c, reads);
  S.tick(G, c, reads);
  assert.equal(scans, 1, "HUD and Strategy inspect the field only once together");
  assert.deepEqual(reads.plan, legacyPlan);
  assert.equal(view(), expected, "visible rows and ARIA stay equal");
});

// #5699 row 20: window()'s bay budget floored the entry road at ROAD_MIN (30 m) while build() floors it at
// ENTRY_ROAD_MIN (60 m), so the "no circuit can lose a bay by construction" pullback could over-state the room by
// ~15 m. Both now share the floor; on the shipped calendar the window moved nowhere (52 of 52 identical, measured
// 2026-11-18). The guarantee itself, on every circuit: only a def's own `bays: false` takes the bays away, plus
// mont_tremblant, whose window is shorter than a twelve-bay row (pinned as bay-less above).
test("every circuit without pit.bays === false keeps its garage bays (#5699 row 20)", () => {
  const SHORT_WINDOW = new Set(["mont_tremblant"]);
  const lost = [];
  for (const d of BUILT.Tracks.LIST) {
    const p = BUILT.pitOnly(d.id);
    const wantBays = !(d.pit && d.pit.bays === false) && !SHORT_WINDOW.has(d.id);
    if (wantBays !== p.hasBays) lost.push(`${d.id}: hasBays ${p.hasBays}`);
  }
  assert.deepEqual(lost, []);
});

test("the exit budget counts the row build() places, not a fixed twelve (#9058 row 3)", () => {
  // Fourteen teams: a row two bays longer than today's grid. A short entry
  // (a bend 200 m before the line) and a bend 180 m after it make window()
  // pull the exit back inside its budget; a budget sized for twelve pulled it
  // far enough that fourteen no longer fit, and build() dropped EVERY bay.
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite, Float32Array });
  ctx.Teams = { LIST: Array.from({ length: 14 }, (_, i) => ({ id: i === 13 ? "custom" : "team" + i })) };
  vm.runInContext(readFileSync(join(ROOT, "js/track/core/pit.js"), "utf8"), ctx, { filename: absSrc("js/track/core/pit.js") });
  const T = vm.runInContext("TrackPit", ctx);
  assert.equal(T.row().length, 14);
  const L = 5000, track = { total: L, n: 1250, def: {} };
  const curv = (_t, s) => ((s > 180 && s < 240) || (s > L - 260 && s < L - 200) ? 0.02 : 0);
  const m = T.build(track, {}, curv);
  assert.ok(m.hasBays, "every bay is kept");
});

// ribbonAt fills ONE scratch (#12403): every read of the lane ribbon hands back the same record, and a
// reading interleaved with another (laneDrive, then laneCentre at another s, then inBoxLat) is exactly
// the value a fresh record per call gives. FRESH is the old behaviour: pitLaneAt with `out` dropped.
test("ribbonAt reuses one record, and interleaved lane reads match a fresh record per call", () => {
  const track = BUILT.build("bahrain"), L = track.total, p = track.pit;
  const seen = new Set();
  const SPY = Object.assign(Object.create(BUILT.Tracks), {
    pitLaneAt: (t, s, out) => { const r = BUILT.Tracks.pitLaneAt(t, s, out); if (r) seen.add(r); return r; },
  });
  const FRESH = Object.assign(Object.create(BUILT.Tracks), { pitLaneAt: (t, s) => BUILT.Tracks.pitLaneAt(t, s) });
  const A = commitSession({ real: { Tracks: SPY, track } }), B = commitSession({ real: { Tracks: FRESH, track } });
  const side = p.side, hw = 7, reads = [];
  let onRibbon = 0;
  for (let d = -40; d <= p.lenM + 60; d += 7) {
    const s = ((p.sIn + d) % L + L) % L, s2 = ((s + 23) % L + L) % L;
    if (BUILT.Tracks.pitLaneAt(track, s)) onRibbon++;
    const c = { s: s2, x: side * (hw + 4) };
    for (const S of [A, B]) {
      reads.push([S.pits.laneDrive(hw, side, s, true), S.pits.laneDrive(hw, side, s, false),
        S.pits.laneCentre(hw, side, s2), S.pits.laneDrive(hw, side, s2, d % 2 === 0),
        S.pits.inBoxLat(c, hw, side), S.pits.inLaneLat(c, hw, side)]);
    }
  }
  assert.ok(onRibbon > 20, `the sweep crossed the ribbon (${onRibbon} stations)`);
  for (let i = 0; i < reads.length; i += 2) assert.deepEqual(reads[i], reads[i + 1], `station ${i / 2}`);
  assert.equal(seen.size, 1, `ribbonAt handed out ${seen.size} records, not one scratch`);
});

test("aiClassFor enforces the two-compound rule even when nextSlot is undefined (#16250)", () => {
  const { pits, G, ctx, records } = strategySession(10);
  ctx.TyreModel.classForTread = (t) => (t === 2 ? "wet" : t === 1 ? "inter" : null);
  records.hard = { id: "hard", code: "H", life: 1.05, tread: 0 };
  // 0-stop plan on the last lap: owesCompound arms a stop, nextSlot is undefined,
  // and AiStrategy.compoundFor(1 lap left) picks "soft" — matching the only used dry compound.
  const zeroStop = {
    human: false, local: false, speed: 50, lap: 10, s: 1000, prog: 51000, pitStops: 0,
    pitState: "none", pitArmed: false, tyreWear: 0.4, lapsOnSet: 9,
    tyre: { code: "S", tread: 0 }, tyreLog: [{ code: "S", lap0: 0, lap1: null }],
    pitPlan: { stops: 0, seq: ["soft"], stints: [10], lapsAt: [], pitLossLaps: 0.2 },
  };
  G.cars = [zeroStop];
  assert.equal(pits.think(zeroStop), "plan");
  assert.equal(zeroStop.pitNext.code, "M", "0-stop fallback off soft switches to medium instead of refitting soft");

  // Past the end of plan.seq on worn mediums with 6 laps left: compoundFor picks "medium"
  // (soft lasts 4.8 < 6, medium lasts 7.4 >= 6), so the guard must switch to "hard".
  const pastPlan = {
    human: false, local: false, speed: 50, lap: 5, s: 1000, prog: 26000, pitStops: 1,
    pitState: "none", pitArmed: false, tyreWear: 1.1, lapsOnSet: 5,
    tyre: { code: "M", tread: 0 }, tyreLog: [{ code: "M", lap0: 0, lap1: 2 }, { code: "M", lap0: 2, lap1: null }],
    pitPlan: { stops: 1, seq: ["medium", "medium"], stints: [2, 8], lapsAt: [2], pitLossLaps: 0.2 },
  };
  G.cars = [pastPlan];
  assert.equal(pits.think(pastPlan), "worn");
  assert.equal(pastPlan.pitNext.code, "H", "past-plan fallback off medium switches to hard instead of refitting medium");

  // Control: when the car already ran two dry compounds, no override fires and compoundFor wins.
  const satisfied = {
    human: false, local: false, speed: 50, lap: 7, s: 1000, prog: 36000, pitStops: 1,
    pitState: "none", pitArmed: false, tyreWear: 1.1, lapsOnSet: 5,
    tyre: { code: "S", tread: 0 }, tyreLog: [{ code: "M", lap0: 0, lap1: 2 }, { code: "S", lap0: 2, lap1: null }],
    pitPlan: { stops: 1, seq: ["medium", "soft"], stints: [2, 8], lapsAt: [2], pitLossLaps: 0.2 },
  };
  G.cars = [satisfied];
  assert.equal(pits.think(satisfied), "worn");
  assert.equal(satisfied.pitNext.code, "S", "satisfied two-compound rule keeps compoundFor's soft pick");
});

// #16362 m1: the plan and the box call must hand AiPitWall the leader, or a lapped car plans for laps it never drives.
/** An AI in a 25-lap race through the real PitStrategy; `down` whole laps behind the leader, so flagged on lap 25 - down. */
function lappedAi({ down, lap, wear, lapsOnSet, tyre = { code: "M", life: 0.74, tread: 0 }, plan, level = 0, weather = "dry", lapsLeft }) {
  const { pits, G } = strategySession(25), T = G.track.total;
  const c = { human: false, local: false, speed: 40, lap, s: 0, prog: (lap - 1) * T, lastLap: 90, pitStops: 0, pitState: "none",
    pitArmed: false, tyre, tyreWear: wear, lapsOnSet, tyreLog: [{ code: "S", lap0: 0, lap1: 2 }, { code: "M", lap0: 2, lap1: null }],
    pitPlan: { stints: [], pitLossLaps: 0.2, ...plan } };
  const leader = { lap: lap + down, prog: c.prog + (down + 0.3) * T, lastLap: 90 };
  G.cars = G.ranked = [leader, c];
  G.raceWeather = weather; G.cautionInfo = () => ({ level });
  if (lapsLeft) G.tyres.lapsLeft = () => lapsLeft;
  return { pits, c };
}

test("#16362 m1: a lapped AI's plan is re-cut for the laps it will really drive", () => {
  const recut = (down) => {
    const { pits, c } = lappedAi({ down, lap: 12, wear: 0.45, lapsOnSet: 9, plan: { stops: 1, seq: ["medium", "hard"], lapsAt: [18] } });
    pits.replan(c);
    return c.pitPlan.stops;
  };
  assert.equal(recut(0), 1, "control: on the lead lap the set does not reach lap 25, so the stop stays");
  assert.equal(recut(4), 0, "four laps down the car is flagged on lap 21, which the set reaches: no stop");
});

test("#16362 m1: a lapped AI takes a caution stop onto a set that reaches its own flag", () => {
  const call = (down) => {
    const { pits, c } = lappedAi({ down, lap: 11, wear: 0.5, lapsOnSet: 8, level: 2, plan: { stops: 1, seq: ["medium", "soft"], lapsAt: [14] } });
    return pits.think(c);
  };
  assert.equal(call(0), "", "control: a soft does not last to lap 25");
  assert.equal(call(4), "caution", "but it lasts to lap 21");
});

test("#16362 m1: a lapped AI's wet stop is placed and priced for its own flag", () => {
  const wet = (o) => {
    const { pits, c } = lappedAi({ lap: 8, lapsOnSet: 3, weather: "rain", tyre: { code: "W", life: 0.72, tread: 2 }, plan: { stops: 0, seq: ["wet"], lapsAt: [] }, ...o });
    return pits.think(c);
  };
  // Mid-stint: the stop sits midway between a fresh set reaching the flag and this one gone.
  assert.equal(wet({ down: 0, wear: 0.5, lapsLeft: 4 }), "", "control: flagged on lap 25, the stop is two laps off");
  assert.equal(wet({ down: 3, wear: 0.5, lapsLeft: 4 }), "plan", "flagged on lap 22, it is due now");
  // Fuel: the tank this car carries to lap 19 is heavier, on average, than one that runs to lap 25, so the set is just short.
  assert.equal(wet({ down: 6, wear: 0.5, lapsLeft: 10.17, level: 2 }), "caution", "the set falls short of lap 19, so a caution stop is taken");
  assert.equal(wet({ down: 6, wear: 0.5, lapsLeft: 10.5, level: 2 }), "", "control: a little more life reaches it");
});
