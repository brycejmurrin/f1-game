/* FLYBY SHOT SEQUENCER — js/camera/flyby-seq.js
 *
 * The bug this file exists to stop coming back: the menu camera flew THROUGH a
 * building. The old rig clamped its lateral offset only on street circuits
 * (`corr` is Infinity elsewhere, js/camera/vantage.js) and had no idea what was
 * standing beside the track, so nobody could have caught it except by looking.
 *
 * Every circuit carries its scenery as world-space boxes, so "is the camera
 * inside a building" is answerable without a browser. These tests walk the
 * shipped sequence across real circuits and assert it stays outside them, plus
 * the framing invariants a shot list has to hold to read as one move.
 */
import { test, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";

import { fleetFindings, variedAudit } from "../helpers/flyby-audit-rules.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require(path.join(ROOT, "tools/lib/game-vm.cjs"));
const execFileP = promisify(execFile);

// The circuits worth paying for here: an open park circuit, a street circuit
// (where the buildings press right up to the barriers), and a desert night
// circuit whose grandstands are the tallest things in the game.
const CIRCUITS = ["monza", "monaco", "bahrain"];
const SAMPLES = 120;          // across the whole sequence — ~40 per shot

// ONE BUILD PER CIRCUIT, shared by every test that only READS it. Each
// withTrack() used to boot a fresh VM and race (~3.5 s), and monza alone was
// built fourteen times. What a test here does to a build is read-only on the
// track's geometry and props: FlybySeq only adds MEMO caches to the track
// (`_fbCorners`, `_fbFilmable`, `_fbSolidGrid`, `_fbPlan`, `_fbBind`, …), each a
// pure function of the build and its key, so a warm cache returns exactly what
// a cold one computes. The module-scope state a test CAN change — the player's
// grid slot and the cut tracker — is put back to its boot values before every
// borrow (setPlayerSlot(11, 22) is the initial `_playerSlot` / `_slotKnown` /
// `_gridSize`; apex.race() never sets it, only raceIntro's menuGridCars does).
// A test that measures a COLD cache (warm()) or pumps the VM's timers asks for
// `{ fresh: true }` and gets its own boot, as before.
const VMS = new Map();                 // circuit id -> Promise<game handle>, raced once
let roam = null;                       // one VM re-raced over the circuits nobody pins
let roamId = null;
// Every circuit more than one test reads (~100 MB of VM each); the rest roam.
const PINNED = new Set(["monza", "monaco", "bahrain", "mont_tremblant", "jeddah", "buenos_aires"]);
after(async () => {
  for (const p of VMS.values()) (await p).close();
  if (roam) (await roam).close();
});

function borrowed(g) {
  const F = g.sandbox.FlybySeq;
  F.setPlayerSlot(11, 22);
  F.reset();
  return g;
}

async function vmFor(id) {
  // createGame({ track }) has already raced it — race(id, "day", "dry") is the
  // harness default — so a pinned VM is one boot and one build.
  if (PINNED.has(id)) {
    if (!VMS.has(id)) VMS.set(id, createGame({ track: id }));
    return borrowed(await VMS.get(id));
  }
  if (!roam) { roam = createGame({ track: id }); roamId = id; }
  const g = await roam;
  if (roamId !== id) { roamId = null; await g.race(id, "day", "dry"); roamId = id; }
  return borrowed(g);
}

async function withTrack(id, fn, opts) {
  if (opts && opts.fresh) {
    const g = await createGame({ track: id });
    try {
      await g.race(id, "day", "dry");
      return await fn(g.G.track, g);
    } finally { g.close(); }
  }
  const g = await vmFor(id);
  return await fn(g.G.track, g);
}

async function flybyCli(...args) {
  return execFileP(process.execPath, [path.join(ROOT, "tools/shot/flyby.mjs"), ...args],
    { cwd: ROOT, timeout: 30000 });
}

test("flyby CLI advertises and validates condition and variation flags before browser boot", async () => {
  const { stdout } = await flybyCli("--help");
  for (const flag of ["--tod", "--weather", "--seed"]) assert.ok(stdout.includes(flag), `${flag} is documented`);
  const source = fs.readFileSync(path.join(ROOT, "tools/shot/flyby.mjs"), "utf8");
  assert.doesNotMatch(source, /FlybyOverrides|setSession/, "the removed overrides catalog is not read (#5995)");
  assert.match(source, /FlybySeq\.select\(FlybySeq\.DEFAULT, info\)/,
    "the sheet path selects for --tod/--weather");

  for (const [flag, value, message] of [
    ["--tod", "noon", /--tod must be one of/],
    ["--weather", "snow", /--weather must be one of/],
    ["--seed", "-1", /--seed must be a uint32/],
  ]) {
    await assert.rejects(flybyCli(flag, value), (error) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, message);
      return true;
    });
  }
});

// An authored catalog: DEFAULT plus when: variants (the FlybyOverrides file that
// shipped them never reached a session and was removed: #5995).
function whenCatalog(F) {
  const shot = (id, when, y) => Object.assign(JSON.parse(JSON.stringify(F.DEFAULT.find((s) => s.id === id))), { when },
    { eye: F.DEFAULT.find((s) => s.id === id).eye.map((p) => Object.assign({}, p, { y })) });
  return F.DEFAULT.concat([shot("turn-mid", { night: true }, 1.5), shot("turn-mid", { wet: true }, 2.5),
    shot("turn-mid", { night: true, wet: true }, 1.2), shot("wide", { night: true }, 1.4)]);
}

test("select honours when:{night,wet} and prefers the most specific match", async () => {
  await withTrack("bahrain", (_track, g) => {
    const F = g.sandbox.FlybySeq;
    const catalog = whenCatalog(F);
    const day = F.select(catalog, { tod: "day", weather: "dry" });
    const night = F.select(catalog, { tod: "night", weather: "dry" });
    const wet = F.select(catalog, { tod: "day", weather: "wet" });
    const nightWet = F.select(catalog, { tod: "night", weather: "wet" });
    const defNight = F.select(catalog, { tod: "default", weather: "dry", track: { night: true } });

    assert.deepEqual(day.map((s) => s.id), F.DEFAULT.map((s) => s.id), "day keeps the base sequence");
    assert.equal(day.find((s) => s.id === "turn-mid").when, undefined, "day turn-mid is unconditional");
    assert.deepEqual(night.find((s) => s.id === "turn-mid").when, { night: true }, "night picks the night variant");
    assert.deepEqual(wet.find((s) => s.id === "turn-mid").when, { wet: true }, "wet picks the wet variant");
    assert.deepEqual(nightWet.find((s) => s.id === "turn-mid").when, { night: true, wet: true },
      "night+wet prefers the two-key variant");
    assert.deepEqual(defNight.find((s) => s.id === "wide").when, { night: true },
      "default tod on a night circuit counts as night");
    assert.ok(F.whenMatch({ night: true, wet: true }, { tod: "night", weather: "rain" }));
    assert.ok(F.whenMatch({ night: true }, { tod: "night", weather: "dry" }));
    assert.ok(!F.whenMatch({ wet: true }, { tod: "night", weather: "dry" }));
    // An authored signature (non-stock, no when) outranks a generic session variant for the same id.
    const sig = Object.assign({}, F.DEFAULT.find((s) => s.id === "turn-mid"), { fov: [33, 35] });
    const signed = catalog.map((s) => (s.id === "turn-mid" && !s.when ? sig : s));
    assert.strictEqual(F.select(signed, { tod: "night", weather: "dry" }).find((s) => s.id === "turn-mid"), sig,
      "the signature turn-mid is kept on a night session");
    // vary() has no session: when: variants never displace the base shot.
    const varied = F.vary(catalog, 3, false);
    assert.ok(varied.every((s) => !s.when), "vary picks only unconditional shots");
    assert.equal(typeof F.setSession, "undefined", "the uncalled session setter is gone (#5995)");
    return null;
  });
});

test("shotErrors accepts when:{night,wet} and names bad when values", async () => {
  const { shotErrors } = await import("../../tools/gen/bake-flyby.mjs");
  await withTrack("monza", (_track, g) => {
    const F = g.sandbox.FlybySeq;
    const base = JSON.parse(JSON.stringify(F.DEFAULT[0]));
    assert.deepEqual(shotErrors(JSON.parse(JSON.stringify(whenCatalog(F).filter((s) => s.when)))), [],
      "every when-variant is structurally playable");
    assert.deepEqual(shotErrors([Object.assign({}, base, { when: { night: true } })]), [],
      "when.night boolean is accepted");
    assert.deepEqual(shotErrors([Object.assign({}, base, { when: { wet: true, night: false } })]), [],
      "when.wet + when.night booleans are accepted");
    const badKey = shotErrors([Object.assign({}, base, { when: { fog: true } })]);
    assert.ok(badKey.some((m) => /when\.fog/.test(m)), "unknown when key is named");
    const badType = shotErrors([Object.assign({}, base, { when: { night: 1 } })]);
    assert.ok(badType.some((m) => /when\.night must be a boolean/.test(m)), "non-boolean when is named");
    const badShape = shotErrors([Object.assign({}, base, { when: ["night"] })]);
    assert.ok(badShape.some((m) => /when must be an object/.test(m)), "array when is named");
    return null;
  });
});

function loadFlybyRuntime(extra = {}) {
  const sb = Object.assign({
    Math, JSON, Object, Array, Number, String, Map, Set, WeakMap,
    Float32Array, Uint32Array, isFinite, setTimeout: () => 0,
  }, extra);
  vm.createContext(sb);
  withM4(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/track/core/space.js"), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/track/core/space.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/flyby-clear.js"), "utf8"), sb, { filename: absSrc("js/camera/flyby-clear.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/flyby-shots-data.js"), "utf8"), sb, { filename: absSrc("js/camera/flyby-shots-data.js") });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/flyby-marks.js"), "utf8"), sb, { filename: absSrc("js/camera/flyby-marks.js") });
  return vm.runInContext(fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8") + ";FlybySeq", sb, { filename: absSrc("js/camera/flyby-seq.js") });
}

test("#1571: the flyby hero reaches the apex at mid-shot on the racing line", () => {
  const timers = [];
  const Tracks = {
    sample(_track, s, out) {
      out.p[0] = 0; out.p[1] = 3; out.p[2] = s;
      out.t[0] = 0; out.t[1] = 0; out.t[2] = 1;
      out.r[0] = 1; out.r[1] = 0; out.r[2] = 0;
      out.hw = 10;
      return out;
    },
  };
  const TrackLine = { at: (_track, s) => ({ x: 2 + s / 1000 }) };
  const cache = { id: "monza", v: "the last race's line" }, builds = [];
  const DrivingLine = { _cache: () => cache, speedAt() { throw new Error("the hero read the last race's line"); },
    build(api) { builds.push(api); return Object.assign(cache, { id: api.id, v: Float32Array.from({ length: 10 }, (_, i) => 40 + i), n: 10, step: 100 }); } };
  const PhysicsConsts = { LAT_MAX: 10, DOWNFORCE: 2, BRAKE: 20 };
  const F = loadFlybyRuntime({ Tracks, TrackLine, DrivingLine, PhysicsConsts, setTimeout: (fn) => timers.push(fn) });
  const cars = [
    { isPlayer: true, s: 10, x: 0, px: 0, pz: 10, tyreBaseMods: { drive: { cornering: 0.8, aero: 0.5, braking: 0.6 } } },
    { isPlayer: false, s: 20, x: 0, px: 0, pz: 20 },
  ];
  const track = { total: 1000 };
  F.setHeroCars(cars, { vTop: () => 60, aTop: () => 7 });
  assert.equal(F.driveHero(track, 300, 0.5, 3), null, "no line yet: the car waits on its grid box");
  assert.equal(cars[0].s, 10);
  F.driveHero(track, 300, 0.5, 3);
  assert.equal(timers.length, 1, "one build, off the frame");
  timers[0]();
  const { latMax, downforce, brake, vTop } = builds[0];
  assert.deepEqual([latMax, downforce, brake, vTop], [8, 1, 12, 60], "the class on screen's grip, wing and brakes");
  assert.deepEqual([cache.id, cache.v], ["monza", "the last race's line"], "the race's own line is put back");
  const hero = F.driveHero(track, 300, 0.5, 3);
  assert.strictEqual(hero, cars[0], "the player's menu model stays inside the renderer's player-relative car cull");
  assert.equal(hero.s, 300, "the car apexes at the exact middle of the shot");
  assert.equal(hero.x, 2.3, "the car sits on TrackLine.at");
  assert.equal(hero.speed, 43, "its displayed speed is its own line's");
  assert.equal(F.driveHero(track, 300, 1, 2).s, 343, "and so is its travel");
  F.driveHero(track, 300, 0.5, 3);
  assert.equal(hero.px, 2.3);
  assert.equal(hero.pz, 300);
});

test("#1572: lights 1-3 select grid shots and light 4 restores the player camera", () => {
  const calls = [];
  let hero = null;
  const FlybySeqStub = {
    GRID_SHOTS: [{ id: "grid-a", dur: 1 }, { id: "grid-b", dur: 1 }, { id: "grid-c", dur: 1 }],
    countdownCue: (lit, list) => ({ u: (lit - 0.5) / 3, shots: list || FlybySeqStub.GRID_SHOTS }),
    solve: (track, u, shots) => {
      calls.push({ track, u, shots });
      return { eye: [u, 2, 3], tgt: [4, 5, 6], fov: 40 + u };
    },
    FAR: 6000, FOG: 0.15,
    setHeroCars: (...args) => { hero = args; },
  };
  const sb = { Math, WeakMap, FlybySeq: FlybySeqStub };
  vm.createContext(sb);
  const SL = vm.runInContext(fs.readFileSync(path.join(ROOT, "js/race/start-lights.js"), "utf8") + ";StartLights", sb, { filename: absSrc("js/race/start-lights.js") });
  const track = { id: "grid" };
  const flybyShots = [{ id: "wide", dur: 1 }].concat(FlybySeqStub.GRID_SHOTS);
  const G = { state: "count", lightsLit: 1, track, dbgCam: null, flybyShots };
  const runtime = SL.create(G, { Particles: null });
  runtime.update();
  assert.equal(calls.length, 1);
  assert.strictEqual(calls[0].shots, flybyShots, "the countdown films the flyby's own list (#7612 D1 + D2)");
  assert.equal(calls[0].u, 1 / 6, "light 1 keys the first grid shot");
  assert.equal(G.dbgCam.cine, true);
  G.lightsLit = 3;
  runtime.update();
  assert.equal(calls[1].u, 5 / 6, "light 3 keys the final grid shot");
  G.lightsLit = 4;
  runtime.update();
  assert.equal(G.dbgCam, null, "light 4 hands back to the player's selected camera");
  assert.equal(hero[0], null, "no hero car once the countdown runs");
  Object.assign(G, { state: "menu", cars: [{ isPlayer: true }], loadingScreen: { active: () => true } });
  runtime.update();
  assert.ok(hero[0] === G.cars && hero[1] === G, "the loading flyby gets the cars and the façade its hero's line reads (#14550)");
});

// #7612 D1: the countdown passed the bare GRID_SHOTS, so each grid shot got a
// bigger screen share than the flyby gave it: planShot's cache missed, it
// re-planned synchronously as each light came on, and the countdown's plan
// evicted the flyby's. It now films the flyby's list at the flyby's share.
function countdownOn(g, track, flybyShots) {
  // start-lights as shipped, in the game's VM, over the real FlybySeq (frozen)
  // with solve() read back: the shot it put on air at `lit`.
  const F = g.sandbox.FlybySeq, G = { state: "count", lightsLit: 1, track, dbgCam: null, flybyShots };
  let call = null;
  const spy = { ...F, solve(t, u, shots) { call = { u, shots }; return F.solve(t, u, shots); } };
  const src = fs.readFileSync(path.join(ROOT, "js/race/start-lights.js"), "utf8");
  const SL = vm.runInContext("(function (FlybySeq) {" + src + "\n;return StartLights; })", g.sandbox, { filename: absSrc("js/race/start-lights.js") })(spy);
  const runtime = SL.create(G, { Particles: null });
  return {
    G,
    at(lit) {
      call = null;
      G.lightsLit = lit; runtime.update();
      if (!call) return null;
      return F.bindCorners(track, call.shots)[F.shotAt(call.u, call.shots).index];
    },
  };
}

test("#7612 D1: lights 1-3 reuse the flyby's grid plans — no re-plan, the flyby's plan kept", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    F.setDuration(20000); F.setPlayerSlot(11, 22);
    const shots = F.withoutSlot(F.vary(F.DEFAULT, 7641));
    const list = F.bindCorners(track, shots), total = list.reduce((a, s) => a + (s.dur || 0), 0);
    const grid = list.filter((s) => /^grid/.test(s.id));
    assert.ok(grid.length >= 3, "the varied flyby keeps its grid finale");
    const planned = grid.map((s) => F.planShot(track, s, s.dur / total));   // what the flyby played
    const cd = countdownOn(g, track, shots), seen = [];
    for (const lit of [1, 1, 2, 2, 3, 3]) {
      const shot = cd.at(lit);
      assert.ok(shot && cd.G.dbgCam && cd.G.dbgCam.startLights, "light " + lit + " is on the grid camera");
      seen.push(shot.id);
    }
    assert.equal(new Set(seen).size, 3, "three lights, three grid shots: " + seen.join(","));
    grid.forEach((s, i) => assert.strictEqual(F.planShot(track, s, s.dur / total), planned[i],
      s.id + ": the countdown re-planned it and evicted the flyby's plan"));
    cd.at(4);
    assert.equal(cd.G.dbgCam, null, "light 4 hands back");
  });
});

// #7612 D2: the countdown's grid shots were unfiltered, so a grid whose slot
// is not known (a random grid, a real race) filmed slot 11 — a stranger — as
// YOUR CAR, and a two-car grid filmed grid-walk's numbered slots, empty boxes.
test("#7612 D2: on a random grid, a real race or a duel the countdown frames only cars that are there", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    F.setDuration(20000);
    try {
      for (const [slot, n, why] of [[null, 22, "random grid"], [null, 20, "real race"], [0, 2, "duel"]]) {
        F.setPlayerSlot(slot, n);
        const shots = F.withoutSlot(F.vary(F.DEFAULT, 7641));   // what raceIntro plays
        // the flyby's list; none (a headless start); a mid-race join's withoutGrid
        // list; and a skipped flyby's stale, unfiltered one (game.js skipFly)
        for (const flyby of [shots, null, F.withoutGrid(shots), F.vary(F.DEFAULT, 7641, false)]) {
          const cd = countdownOn(g, track, flyby);
          for (const lit of [1, 2, 3]) {
            const shot = cd.at(lit);
            assert.ok(shot && /^grid/.test(shot.id), why + ": light " + lit + " films the grid");
            for (const p of [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]].filter((q) => q.at === "slot")) {
              if (p.n === "player" || p.n === undefined) assert.ok(F.slotKnown(), why + ": light " + lit + ", " + shot.id + " frames slot 11 as YOUR CAR");
              else assert.ok((p.n | 0) < n, why + ": light " + lit + ", " + shot.id + " frames slot " + p.n + " of a " + n + "-car grid");
            }
          }
        }
      }
      F.setPlayerSlot(5, 22);
      const mine = countdownOn(g, track, F.withoutSlot(F.vary(F.DEFAULT, 7641))).at(3);
      assert.equal(mine.id, "grid-mine", "a known slot keeps YOUR CAR on light 3");
      assert.equal(F.slotIndex(mine.eye[0]), 5, "…aimed at the player's slot");
    } finally { F.setPlayerSlot(11, 22); }
  });
});

test("#1575: boundaries drive a 150 ms dip, slower under reduced motion, and expose wide-sector progress", () => {
  const F = loadFlybyRuntime();
  const shots = [
    { id: "wide", dur: 0.25 },
    { id: "turn", dur: 0.25 },
    { id: "wide2", dur: 0.5 },
  ];
  assert.deepEqual([...F.boundaries(shots)], [0.25, 0.5]);
  F.setDuration(20000);
  // presentation() returns one pooled object (#11403 F2): copy before the next call.
  const normal = { ...F.presentation(0.25, shots, false) };
  const reduced = { ...F.presentation(0.25, shots, true) };
  assert.equal(normal.dipMs, 150);
  assert.equal(reduced.dipMs, 300);
  assert.equal(normal.dip, 1, "the dip peaks exactly at the cut");
  assert.equal(F.presentation(0.1, shots, false).dip, 0, "ordinary frames are not dimmed");
  assert.equal(F.presentation(0.125, shots, false).sectors, 0.5, "the first wide reveals sectors progressively");
  assert.equal(F.presentation(0.375, shots, false).sectors, 0, "corner shots leave sectors hidden");
  assert.equal(F.presentation(0.75, shots, false).sectors, 1, "the second wide completes the reveal");
});

test("#1575: a per-shot sway is optional and disabled under reduced motion", () => {
  const F = loadFlybyRuntime();
  assert.equal(F.swayAt({ sway: 0.4 }, 0.25, false), 0.4);
  assert.equal(F.swayAt({}, 0.25, false), 0);
  assert.equal(F.swayAt({ sway: 0.4 }, 0.25, true), 0, "reduced motion holds the authored pose");
});

test("perf P6: presentation() given solve()'s shotAt result is identical to computing its own", () => {
  const F = loadFlybyRuntime();
  F.setDuration(20000);
  const shots = [{ id: "wide", dur: 0.25 }, { id: "turn", dur: 0.25 }, { id: "wide2", dur: 0.5 }];
  for (const list of [shots, F.DEFAULT, null]) for (let i = 0; i <= 64; i++) for (const r of [false, true]) {
    const u = i / 64;
    assert.deepEqual({ ...F.presentation(u, list, r, F.shotAt(u, list)) }, { ...F.presentation(u, list, r) }, `u=${u} reduced=${r}`);
  }
});

test("#11403 F2: presentation() reuses one pooled object across solves", () => {
  const F = loadFlybyRuntime();
  F.setDuration(20000);
  const shots = [{ id: "wide", dur: 0.25 }, { id: "turn", dur: 0.25 }, { id: "wide2", dur: 0.5 }];
  const a = F.presentation(0.1, shots, false), b = F.presentation(0.25, shots, true);
  assert.strictEqual(a, b, "no per-frame allocation");
  assert.equal(b.dipMs, 300, "the pooled object carries the latest solve");
  assert.equal(b.dip, 1);
  assert.equal(F.cornerTurn, undefined, "the test-only cornerTurn re-export is gone; read FlybyMarks.cornerTurn");
});

test("#11830 A3: solve() reads the on-air shot into one pooled bag; public shotAt() still hands out its own", async () => {
  // The pin: solve()'s per-frame read goes through the pooled writer (fails before: `shotAt(u, list)`).
  const src = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
  const body = src.slice(src.indexOf("function solve("), src.indexOf("function solve(") + 400);
  assert.match(body, /shotInto\(u, list, _on\)/, "solve() reads the shot into the pooled _on");
  assert.doesNotMatch(body, /shotAt\(/, "solve() allocates no shotAt() result per frame");
  const F = loadFlybyRuntime();
  const a = F.shotAt(0.1), b = F.shotAt(0.9);
  assert.notStrictEqual(a, b, "loading-screen.js may hold a shotAt() result: each call is its own object");
  assert.notEqual(a.id, b.id, "the earlier result is not overwritten by a later call");
  await withTrack("monza", (track, g) => {
    const S = g.sandbox.FlybySeq;
    for (let i = 0; i <= 40; i++) {
      const u = i / 40, v = S.solve(track, u), on = S.shotAt(u);
      assert.equal(v.index, on.index, `u=${u}: the pooled read picks the same shot as shotAt()`);
    }
  });
});

test("perf P6: solve() resolves the reduce-motion media query once, not every frame", async () => {
  await withTrack("monza", (track, g) => {
    const sb = g.sandbox, F = sb.FlybySeq, orig = sb.matchMedia;
    let calls = 0;
    sb.matchMedia = (q) => { calls++; return orig(q); };
    try {
      for (let i = 0; i < 60; i++) F.solve(track, i / 60);
    } finally { sb.matchMedia = orig; }
    // At most one: zero when an earlier solve() in this VM already cached the list (fails before: 60).
    assert.ok(calls <= 1, `60 solve() frames called matchMedia ${calls}x`);
  });
});

test("the shipped flyby never puts the eye inside a building", async () => {
  for (const id of CIRCUITS) {
    const bad = await withTrack(id, (track, g) => {
      const FlybySeq = g.sandbox.FlybySeq, FlybyClear = g.sandbox.FlybyClear, Tracks = g.sandbox.Tracks;
      const hits = [];
      const shots = FlybySeq.DEFAULT;
      FlybySeq.reset();
      for (let i = 0; i <= SAMPLES; i++) {
        const u = i / SAMPLES;
        const v = FlybySeq.solve(track, u);
        const shot = shots[v.index];
        // A SHOT THAT RUNS DOWN THE ROAD IS EXEMPT FROM CONTAINMENT, and has to
        // earn it: props are stored as AXIS-ALIGNED boxes, so a long structure at
        // an angle (Bahrain's 143 m grandstand) gets a box that reaches across
        // the start straight, and the closing low shot was "inside" it. The
        // claim being made is that the camera is over the ROAD, so test THAT —
        // the track's own half-width — instead of exempting it silently.
        if (FlybyClear.onRoadPose(shot.eye[0]) && FlybyClear.onRoadPose(shot.eye[1])) {
          const pr = Tracks.project(track, v.eye[0], v.eye[2], null, v.eye[1]);
          if (!pr || Math.abs(pr.lat) > 12) {
            hits.push(`u=${u.toFixed(2)} shot=${v.id} claims to be on the road but sits ` +
              `${pr ? pr.lat.toFixed(1) : "?"} m off the centreline`);
          }
          continue;
        }
        // Everywhere else, a margin of 0: clearEye() already lifted with its own
        // margin, so any containment here means the lift found no way out.
        const hit = FlybyClear.insideProp(track, v.eye, 0);
        if (hit) hits.push(`u=${u.toFixed(2)} shot=${v.id} inside ${hit.kind} ` +
          `(${hit.w}x${hit.h}x${hit.d} at ${hit.x},${hit.y},${hit.z})`);
      }
      return hits;
    });
    assert.deepEqual(bad, [], `${id}: the flyby camera is inside solid scenery:\n  ` + bad.join("\n  "));
  }
});

test("clearance lifts a shot, it does not relocate one", async () => {
  for (const id of CIRCUITS) {
    const worst = await withTrack(id, (track, g) => {
      const FlybySeq = g.sandbox.FlybySeq;
      let max = 0, where = "";
      FlybySeq.reset();
      for (let i = 0; i <= SAMPLES; i++) {
        const v = FlybySeq.solve(track, i / SAMPLES);
        if (v.lift > max) { max = v.lift; where = v.id; }
      }
      return { max, where };
    });
    // The authored height is not the test — an establishing shot is 300 m up on
    // purpose. What must not happen is the clearance doing the authoring: a shot
    // placed INSIDE a grandstand still passes the containment test above,
    // because the lift rescued it, while framing something nobody chose.
    assert.ok(worst.max < 25,
      `${id}: clearance lifted shot "${worst.where}" by ${worst.max.toFixed(1)} m — ` +
      "that shot is authored inside scenery and is being rescued, not framed");
  }
});

test("hidden picker warm sits on turn-first, not the horizon-levelled wide shot", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const u = F.warmProgress();
    assert.ok(u > 0 && u < 1, "warmProgress is inside the sequence");
    assert.equal(F.shotAt(u).id, "turn-first");
    assert.equal(F.shotAt(0).id, "pit-exit", "the flyby opens on the car leaving the pits (#4745 slice C)");
    assert.equal(F.warmProgress([{ id: "wide", dur: 1 }]), 0, "an edited list without turn-first keeps shot 0");
  });
});

test("pit-exit shot: the player's menu car rolls out of the lane, then goes home", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, out = track.pit.sOut;
    const hero = { isPlayer: true, s: 123, x: 0, xVis: 0, px: 1, pz: 2, speed: 0, rPrevS: 123, rPrevX: 0, rPrevPx: 1, rPrevPz: 2 };
    F.setHeroCars([hero]); F.reset();
    const near = (s) => { const d = Math.abs(s - out); return Math.min(d, track.total - d); };
    F.solve(track, 0.0, undefined);
    assert.equal(F.solve(track, 0.01).id, "pit-exit");
    assert.ok(near(hero.s) <= 31, "the car starts on the exit road, within 30 m of the line: " + hero.s);
    F.solve(track, 0.06);
    assert.ok(hero.speed > 0, "it is rolling");
    F.solve(track, 0.95);   // grid-mine: no roll, no corner
    assert.equal(hero.s, 123, "a later shot puts the car back");
    F.setHeroCars(null);
  });
});

// #12557 F1: finish() re-ran planLook on the ladder's planned look, so a shot
// whose first pass bottomed out at SIGHT_MIN (0.3) kept ~0.09 of its lead.
test("planLook runs once per look: a bottomed-out sightline keeps ≥ SIGHT_MIN of the authored lead", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, L = track.total, cs = F.cornerS(track, 1), lead = 160;
    const arc = (a, b) => { let d = F.anchorS(track, b) - F.anchorS(track, a); while (d > L / 2) d -= L; while (d < -L / 2) d += L; return d; };
    // On the road before turn 1, looking 160 m on: the chord cuts the corner.
    const shot = { id: "t-cut-12557", dur: 0.08, ease: "inOut",
      eye: [{ at: "start", off: cs - 60, x: 0, y: 1.2 }, { at: "start", off: cs - 40, x: 0, y: 1.2 }],
      look: [{ at: "start", off: cs - 60 + lead, x: 0, y: 0.8 }, { at: "start", off: cs - 40 + lead, x: 0, y: 0.8 }] };
    const once = F.planLook(track, shot.eye, shot.look);
    assert.ok(Math.abs(arc(shot.eye[0], once[0]) / lead - 0.3) < 1e-6, "the probe shot bottoms out at SIGHT_MIN");
    const s0 = F.lookStats();
    const plan = F.planShot(track, shot, shot.dur);
    const s1 = F.lookStats();
    assert.equal(s1.replans - s0.replans, 0, "no planLook call is handed a look planLook already planned");
    // The authored look at the plan's squeeze, measured from the eye the plan films from.
    const d = arc(shot.look[0], shot.look[1]) * (1 - plan.squeeze) / 2;
    const sq = [Object.assign({}, shot.look[0], { off: shot.look[0].off + d }), Object.assign({}, shot.look[1], { off: shot.look[1].off - d })];
    for (const i of [0, 1]) {
      const r = arc(plan.eye[i], plan.look[i]) / arc(plan.eye[i], sq[i]);
      assert.ok(r >= 0.3 - 1e-6, `end ${i}: the planned look keeps ${r.toFixed(3)} of the authored lead (floor 0.3)`);
    }
    for (const s of F.DEFAULT) F.planShot(track, s, s.dur);
    assert.equal(F.lookStats().replans, s0.replans, "the shipped shots plan each look once");
  });
});

// #12557 F2: the pit-exit shot was judged against the standing grid, not the car leaving the lane.
test("subjectOf: the pit-exit shot's subject is the road at the pit exit", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, L = track.total, out = track.pit.sOut;
    const shot = F.DEFAULT.find((s) => s.id === "pit-exit");
    const subj = F.subjectOf(track, shot);
    assert.ok(subj && subj.pts.length > 0 && !subj.field, "a road strip, not the grid field");
    for (const p of subj.pts) {
      const pr = g.sandbox.Tracks.project(track, p[0], p[2], out);
      const d = Math.min(Math.abs(pr.s - out), L - Math.abs(pr.s - out));
      assert.ok(d <= 60, `subject point ${d.toFixed(1)} m from pit.sOut (≤ 60)`);
    }
  });
});

test("each shot is continuous, and only a shot BOUNDARY is a cut", async () => {
  await withTrack("monza", (track, g) => {
    const FlybySeq = g.sandbox.FlybySeq;
    FlybySeq.reset();
    let prev = null, prevIdx = -1;
    const jumps = [];
    // Per shot, because a fixed metre budget is the wrong test once the sequence
    // has establishing shots: "wide" crosses a whole circuit radius while
    // "turn-first" moves 90 m, and both are correct. What is never correct is
    // one step inside a shot dwarfing that shot's own others — the signature of
    // an anchor resolving somewhere unrelated.
    const steps = {};
    for (let i = 0; i <= SAMPLES; i++) {
      const v = FlybySeq.solve(track, i / SAMPLES);
      const eye = [v.eye[0], v.eye[1], v.eye[2]];
      if (prev && v.index === prevIdx) {
        const d = Math.hypot(eye[0] - prev[0], eye[1] - prev[1], eye[2] - prev[2]);
        (steps[v.id] || (steps[v.id] = [])).push(d);
        assert.equal(v.cut, false, `no cut inside shot ${v.id}`);
      }
      prev = eye; prevIdx = v.index;
    }
    for (const id of Object.keys(steps)) {
      const d = steps[id];
      const avg = d.reduce((a, b) => a + b, 0) / d.length;
      const max = Math.max.apply(null, d);
      if (avg > 0 && max > avg * 4) jumps.push(`shot ${id}: one step ${max.toFixed(1)} m against a ${avg.toFixed(1)} m average`);
    }
    assert.deepEqual(jumps, [], "the eye teleports inside a shot:\n  " + jumps.join("\n  "));
    return null;
  });
});

test("airCorner names the turn a corner shot films, and 0 for every other shot", async () => {
  await withTrack("monza", (track, g) => {
    const FlybySeq = g.sandbox.FlybySeq;
    FlybySeq.reset();
    const turns = g.sandbox.TrackMaps.corners(track.def).length;
    const seen = {};
    for (let i = 0; i <= SAMPLES; i++) {
      const v = FlybySeq.solve(track, i / SAMPLES);
      assert.equal(FlybySeq.airCorner(), v.corner, "the accessor reports what solve() returned");
      const films = /^turn-/.test(v.id);
      if (!films) assert.equal(v.corner, 0, `shot ${v.id} films no corner`);
      else assert.ok(v.corner >= 1 && v.corner <= turns, `shot ${v.id}: turn ${v.corner} of ${turns}`);
      seen[v.id] = v.corner;
    }
    assert.ok(Object.values(seen).some((k) => k > 0), "the shipped flyby films at least one corner");
    FlybySeq.reset();
    assert.equal(FlybySeq.airCorner(), 0, "reset() clears it for the next run");
    return null;
  });
});

test("the grid anchor matches the grid the race actually forms on", () => {
  // gridSlot() in js/track/core/mesh.js is the ONE definition of where the grid
  // is; flyby-seq.js restates its numbers so the sequencer can resolve anchors
  // without loading the mesh builder. Restated numbers drift, so pin them.
  const mesh = fs.readFileSync(path.join(ROOT, "js/track/core/mesh.js"), "utf8");
  const seq = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
  const slot = /function gridSlot\(track, i\) \{\s*let s = track\.total - (\d+) - i \* (\d+);/.exec(mesh);
  assert.ok(slot, "gridSlot still lays the grid out as `total - <back> - i * <spacing>`");
  const back = +slot[1], spacing = +slot[2];
  const seqBack = /POLE_BACK = (\d+)/.exec(seq), seqSpace = /GRID_SPACING = (\d+)/.exec(seq);
  assert.ok(seqBack && seqSpace, "flyby-seq.js names POLE_BACK and GRID_SPACING");
  assert.equal(+seqBack[1], back, "POLE_BACK matches gridSlot's offset from the line");
  assert.equal(+seqSpace[1], spacing, "GRID_SPACING matches gridSlot's row spacing");
});

test("sparse scenery hulls are not treated as solid", async () => {
  // The props registry rolls loose primitives into `structure` records whose
  // `fill` says how much of the hull is actually matter. A 56 x 1.3 m hull at
  // 5 % fill is a run of kerbing; counting it solid would lift every shot into
  // the sky and the flyby would show nothing but rooftops.
  await withTrack("monza", (track, g) => {
    const FlybyClear = g.sandbox.FlybyClear;
    assert.equal(FlybyClear.isSolid({ kind: "structure", fill: 0.05, h: 1.3 }), false);
    assert.equal(FlybyClear.isSolid({ kind: "structure", fill: 0.6, h: 12 }), true);
    assert.equal(FlybyClear.isSolid({ kind: "building", h: 14 }), true);
    assert.equal(FlybyClear.isSolid({ kind: "bush", h: 1.2 }), false);
    const solid = FlybyClear.blockers(track);
    assert.ok(solid.length > 0, "monza has some solid scenery to avoid");
    assert.ok(solid.length < track.props.list.length,
      "not every prop counts as solid, or the lift has nothing to aim for");
    return null;
  });
});

test("seating the menu grid costs the sim stream nothing", () => {
  // menuGridCars() puts the field on the grid for the flyby's closing shot, and
  // it calls makeCars(), which spends one simRnd() per car. The seeded stream's
  // DRAW COUNT is a contract the whole race reproduces from — gridUp and
  // armReliability both go out of their way to keep it — so a menu flourish that
  // quietly advanced it would change every race that followed a flyby, with
  // nothing to show which change did it. Source-level, because the function is
  // module-scope inside the game.js IIFE and has no seam to call.
  const game = gameSource();
  const i = game.indexOf("function menuGridCars()");
  assert.ok(i > 0, "menuGridCars still exists — the flyby's last shot needs a field");
  const body = game.slice(i, game.indexOf("\nfunction ", i + 10));
  assert.match(body, /const rng = _simRngState;/, "it snapshots the RNG state");
  assert.match(body, /_simRngState = rng;/, "…and restores it");
  assert.ok(body.indexOf("const rng = _simRngState;") < body.indexOf("makeCars()"),
    "the snapshot is taken BEFORE makeCars spends its draws");
  assert.ok(body.lastIndexOf("_simRngState = rng;") > body.indexOf("makeCars()"),
    "and the restore comes after");
  assert.doesNotMatch(body, /gridUp\(/,
    "it seats cars on TrackMesh slots directly: gridUp draws a simRnd() per car for grid jitter");
});

test("the flyby editor keeps the world rendering while it is open", () => {
  // Physics pauses on the pause menu, and so does the render loop — the last
  // race frame simply stays on screen. The lighting and camera tuners carve an
  // exception for themselves so their live preview has something to preview;
  // the flyby editor shipped without one, so parking dbgCam through
  // __apex.flybyCam() changed a camera that nothing was redrawing and the
  // player kept looking at the race they paused out of. Source-level: the gate
  // is inside tickBody's paused branch, module-scope in the game.js IIFE.
  const game = gameSource();
  const i = game.indexOf("if ((paused || UiExperience.resumeHolding(dt)) && !netPlay.active())");
  assert.ok(i > 0, "tickBody still parks on a paused frame");
  const end = game.indexOf('\n    GameAudio.feedReplayScrub', i);
  assert.ok(end > i, "the paused branch still ends with its audio feed and return");
  const branch = game.slice(i, end);
  const gate = branch.match(/if \((?:XrBoot\.comfort\(\) \|\| )?setupPreviewOn \|\| (?:replayBuf\.isScrubbing\(\) \|\| )?\(\(state === "race" \|\| state === "count"\) &&[\s\S]{0,200}?\) \{/);
  assert.ok(gate, "the paused branch still gates its preview render");
  assert.match(gate[0], /replayBuf\.isScrubbing\(\)/, "instant-replay scrub keeps rendering while scrubbing");
  for (const panel of ["lighting", "camtune", "flyby"]) {
    assert.match(gate[0], new RegExp("!els\\." + panel + "\\.hidden"),
      "#" + panel + " keeps rendering while it is open");
  }
  assert.ok(branch.indexOf("render(") > 0, "…and that gate still calls render()");
});

test("resuming releases the flyby editor's parked camera", () => {
  // closeFlyby() hands the camera back with __apex.view("chase"). Resume and
  // quit have to call it, or a player who resumed with the panel open drives
  // the race from a parked flyby vantage.
  const game = gameSource();
  for (const fn of ["function setPaused(p, why)", "function quitToMenu()"]) {
    const i = game.indexOf(fn);
    assert.ok(i > 0, fn + " still exists");
    const body = game.slice(i, game.indexOf("\nfunction ", i + 10));
    assert.match(body, /flybyPanel\.closeFlyby\(false\)/, fn + " closes the flyby editor");
  }
  const panel = fs.readFileSync(path.join(ROOT, "js/camera/flyby-editor.js"), "utf8");
  const j = panel.indexOf("function closeFlyby(");
  const body = panel.slice(j, panel.indexOf("\n}", j));
  assert.match(body, /if \(!isOpen\(\)\) return;/,
    "…and a blind close on a shut panel touches no camera");
});

test("a corner's +x is its OUTSIDE, whichever way it turns", async () => {
  // One shot list is written for every circuit, so "+x" at a corner cannot mean
  // "right": that put two of the three corner shots on the INSIDE somewhere,
  // peering through trunks and lamp posts. Checked against the curvature sign
  // (+k = LEFT turn, measured) on every corner tight enough to have a side.
  for (const id of ["monza", "monaco"]) {
    const wrong = await withTrack(id, (track, g) => {
      const FlybySeq = g.sandbox.FlybySeq, Tracks = g.sandbox.Tracks;
      const bad = [];
      const n = track._fbCorners ? track._fbCorners.length : (FlybySeq.cornerS(track, 1), track._fbCorners.length);
      for (let i = 1; i <= n; i++) {
        const s = FlybySeq.cornerS(track, i);
        const k = Tracks.curvature(track, s);
        if (!(Math.abs(k) > 0.004)) continue;      // a kink, not a corner with an outside
        const want = k > 0 ? 1 : -1;                // left turn → outside is +right
        if (FlybySeq.cornerSide(track, i) !== want) bad.push(`T${i} k=${k.toFixed(4)}`);
      }
      return bad;
    });
    assert.deepEqual(wrong, [], `${id}: corner side disagrees with the turn direction`);
  }
});

test("a landmark bearing of 0 is the TRACK side of it", async () => {
  // Shot from that side, the circuit is IN FRONT of the landmark: either the
  // sightline to it crosses the track, or the eye stands between the two. A
  // world bearing named a different picture at every circuit.
  for (const id of CIRCUITS) {
    const bad = await withTrack(id, (track, g) => {
      const FlybySeq = g.sandbox.FlybySeq, Tracks = g.sandbox.Tracks;
      const pts = FlybySeq.bounds(track).pts, out = [];
      const nearest = (x, z) => Math.min(...pts.map((p) => Math.hypot(p[0] - x, p[2] - z)));
      FlybySeq.landmarks(track).forEach((r, rank) => {
        const eye = FlybySeq.posePoint(track, { at: "landmark", rank, bear: 0, distK: 1.5, yK: 0 }, [0, 0, 0]);
        let crosses = false;
        for (let i = 0; i <= 40 && !crosses; i++) {
          const x = eye[0] + (r.x - eye[0]) * i / 40, z = eye[2] + (r.z - eye[2]) * i / 40;
          const pr = Tracks.project(track, x, z);
          if (pr && Math.abs(pr.lat) < 15) crosses = true;
        }
        if (!crosses && !(nearest(eye[0], eye[2]) < nearest(r.x, r.z))) out.push(`rank ${rank} (${r.kind})`);
      });
      return out;
    });
    assert.deepEqual(bad, [], `${id}: a bearing-0 landmark shot does not have the track in front of it`);
  }
});

test("on a street circuit a corner camera stands at the fence, not in a building", async () => {
  await withTrack("monaco", (track, g) => {
    const FlybySeq = g.sandbox.FlybySeq, Tracks = g.sandbox.Tracks;
    for (const shot of FlybySeq.DEFAULT) {
      for (const pose of shot.eye) {
        if (pose.at !== "corner") continue;
        const s = FlybySeq.anchorS(track, pose);
        const eye = FlybySeq.posePoint(track, pose, [0, 0, 0]);
        const pr = Tracks.project(track, eye[0], eye[2], s, eye[1]);
        const wall = Tracks.wallAt(track, s, pr.lat > 0 ? 1 : -1);
        assert.ok(Math.abs(pr.lat) <= wall + FlybySeq.FENCE + 0.5,
          `${shot.id}: eye ${pr.lat.toFixed(1)} m off the centreline, barrier at ${wall.toFixed(1)} m`);
      }
    }
    return null;
  });
});

test("the clearance lift is PLANNED: no pop inside a shot, and corners step in before they lift", async () => {
  // clearEye() on its own ran per frame, so the eye jumped straight up the
  // frame it touched a box: 17 m on Monza's turn-late, 54 m on Shanghai's
  // turn-mid (fleet audit, 400 samples — 120 hid it). Shanghai and Mexico are
  // OPEN circuits whose corner eyes grazed trackside structures; they must now
  // step towards the road instead of craning over a roof.
  const N = 400;
  for (const id of ["monza", "monaco", "shanghai", "mexico"]) {
    const bad = await withTrack(id, (track, g) => {
      const FlybySeq = g.sandbox.FlybySeq, out = [];
      FlybySeq.reset();
      let prevY = null, prevIdx = -1;
      for (let i = 0; i <= N; i++) {
        const v = FlybySeq.solve(track, i / N);
        if (v.index === prevIdx && Math.abs(v.eye[1] - prevY) > 4) {
          out.push(`${v.id} jumps ${Math.abs(v.eye[1] - prevY).toFixed(1)} m in one step at u=${(i / N).toFixed(3)}`);
        }
        if (/^turn-/.test(v.id) && v.lift > 15) out.push(`${v.id} lifted ${v.lift.toFixed(1)} m`);
        prevY = v.eye[1]; prevIdx = v.index;
      }
      return [...new Set(out)].slice(0, 6);
    });
    assert.deepEqual(bad, [], `${id}: ` + bad.join("; "));
  }
});

// ---- the fleet audit (tools/lib/flyby-audit.cjs) ---------------------------
//
// The two FLEET-WIDE sweeps — twelve circuits at 400 samples, and seeds 0-5 of
// vary() on three — live in tests/unit/flyby-fleet.test.mjs (test:node-slow):
// they build a dozen circuits. Here, in the edit loop, both run on monza with
// the SAME rule functions (tests/helpers/flyby-audit-rules.mjs), so an edit to
// the sequencer meets every rule at once and the fleet file adds only circuits.
const { auditTrack } = require(path.join(ROOT, "tools/lib/flyby-audit.cjs"));

// Same builds as withTrack(): a pinned circuit's shared VM, the rest re-raced
// on the one roaming VM (~1 s each) — what this helper always did.
async function withFleet(ids, fn) {
  const out = [];
  for (const id of ids) {
    const g = await vmFor(id);
    out.push(...(await fn(id, g.G.track, g)));
  }
  return out;
}

test("fleet rules on monza: no pop, no crane, no eye underground, grid sightline on the road, no whip pan", async () => {
  const bad = await withFleet(["monza"], (id, track, g) => fleetFindings(id, auditTrack(g.sandbox, track, { samples: 400 })));
  assert.deepEqual(bad, [], "flyby fleet audit:\n  " + bad.join("\n  "));
});

test("the pan budget's clock is the loading screen's", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/loading-card.js"), "utf8");
  const m = /const FLY_MS = (\d+);/.exec(src);
  assert.ok(m, "FLY_MS not found in js/ui/loading-card.js");
  const seq = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
  const r = /REF_S = (\d+(?:\.\d+)?)/.exec(seq);
  assert.ok(r, "REF_S not found in js/camera/flyby-seq.js");
  assert.equal(+r[1] * 1000, +m[1], "FlybySeq.REF_S must equal FLY_MS / 1000, or the pan budget is in the wrong seconds");
});

test("a centre pose of distR 0 / yR 0 is the centroid, not the clamp", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, b = F.bounds(track);
    const p = F.posePoint(track, { at: "centre", distR: 0, yR: 0 }, [0, 0, 0]);
    assert.ok(Math.hypot(p[0] - b.x, p[2] - b.z) < 1e-6, "distR 0 must be the centroid in plan");
    assert.ok(Math.abs(p[1] - b.y) < 1e-6, "yR 0 must be the centroid's height");
    // ... while a camera's pose still lives inside the helicopter clamps.
    const e = F.posePoint(track, { at: "centre", distR: 0.01, yR: 0.01 }, [0, 0, 0]);
    assert.ok(Math.abs(Math.hypot(e[0] - b.x, e[2] - b.z) - 200) < 1e-6, "a tiny distR clamps to 200 m out");
    assert.ok(Math.abs(e[1] - b.y - 55) < 1e-6, "a tiny yR clamps to 55 m up");
    return null;
  });
});

test("landmarks: no gantries, nothing on the road, heights above ground; missing ranks become centre shots", async () => {
  const bad = await withFleet(["buenos_aires", "hockenheim", "kyalami", "monza"], (id, track, g) => {
    const F = g.sandbox.FlybySeq, Tracks = g.sandbox.Tracks, out = [];
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
    const lm = F.landmarks(track);
    for (const r of lm) {
      if (r.kind === "gantry") out.push(`${id}: a gantry is a landmark`);
      const pr = Tracks.project(track, r.x, r.z);
      Tracks.sample(track, pr.s, smp);
      if (Math.abs(pr.lat) - smp.hw < 5) out.push(`${id}: ${r.kind} ${(Math.abs(pr.lat) - smp.hw).toFixed(1)} m from the road edge`);
      const base = F.lmBase(track, r);
      if (base < r.y - r.h / 2 - 1e-6 || base > r.y + r.h / 2) out.push(`${id}: ${r.kind} base ${base} outside its hull`);
    }
    // A landmark shot whose rank this circuit lacks is a whole-circuit shot,
    // never the previous landmark again (Kyalami has one).
    for (const shot of F.DEFAULT) {
      const ranks = shot.eye.concat(shot.look).filter((p) => p.at === "landmark").map((p) => p.rank || 0);
      if (!ranks.length) continue;
      const fb = F.landmarkFallback(track, shot);
      const need = Math.max(...ranks) >= lm.length;
      if (need !== (fb !== shot)) out.push(`${id}: ${shot.id} fallback ${fb !== shot} with ${lm.length} landmarks`);
      if (need && !(fb.eye[0].at === "centre" && fb.look[0].at === "centre")) out.push(`${id}: ${shot.id} fell back to ${fb.eye[0].at}`);
    }
    // One pose, no landmarks at all: an eye stays an eye and a look a look —
    // the old start+20 m look sat 8 m straight over its own eye.
    const bare = Object.create(track);
    bare._fbLandmarks = [];
    const eye = F.posePoint(bare, { at: "landmark", rank: 0, distK: 1.7, yK: 0, y: 12 }, [0, 0, 0]);
    const look = F.posePoint(bare, { at: "landmark", rank: 0, distK: 0, yK: 0.2 }, [0, 0, 0]);
    const flat = Math.hypot(look[0] - eye[0], look[2] - eye[2]);
    if (!(flat > Math.abs(look[1] - eye[1]))) out.push(`${id}: no-landmark fallback looks ${flat.toFixed(1)} m across, ${(look[1] - eye[1]).toFixed(1)} m up`);
    return out;
  });
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("a corner ROLE lands on a real corner, not a kink or a chicane flick", async () => {
  // The five the fleet audit found, each measured on its old role corner:
  // mont_tremblant first 0 deg, sochi first 20, jeddah late 17, buenos_aires
  // mid 21, montreal late 42 of 75 swept (a chicane).
  const cases = { mont_tremblant: "first", sochi: "first", jeddah: "late", buenos_aires: "mid", montreal: "late" };
  const bad = await withFleet(Object.keys(cases), (id, track, g) => {
    const F = g.sandbox.FlybySeq, M = g.sandbox.FlybyMarks, out = [];
    for (const role of ["first", "mid", "late"]) {
      const t = M.cornerTurn(track, F.cornerS(track, role));
      const deg = (a) => (a * 180 / Math.PI).toFixed(0);
      if (t.net < 35 * Math.PI / 180) out.push(`${id} ${role}: turns ${deg(t.net)} deg net`);
      else if (t.swept > 1.5 * t.net && t.net < 45 * Math.PI / 180) out.push(`${id} ${role}: a chicane, ${deg(t.net)} of ${deg(t.swept)} deg`);
    }
    return out;
  });
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("a planned eye is not inside a tree canopy (Monza turn-first, the frame report's find)", async () => {
  await withTrack("monza", (track, g) => {
    const rows = auditTrack(g.sandbox, track, { samples: 400 });
    const trees = rows.filter((r) => r.tree > 0).map((r) => `${r.id} on ${r.tree} samples from u=${r.treeU.toFixed(3)}`);
    assert.deepEqual(trees, [], "eye inside a tree: " + trees.join("; "));
    return null;
  });
});

test("the player's slot anchor is gridSlot()'s own slot: same arc, same stagger", async () => {
  // grid-mine ends the loading flyby on YOUR car; an anchor a slot off films
  // someone else's. Held to the mesh's gridSlot(), not to restated numbers.
  await withTrack("bahrain", (track, g) => {
    const F = g.sandbox.FlybySeq, M = g.sandbox.TrackMesh, T = g.sandbox.Tracks;
    for (const k of [0, 1, 11, 19]) {
      F.setPlayerSlot(k);
      assert.equal(F.slotIndex({ at: "slot", n: "player" }), k);
      const want = M.gridSlot(track, k);
      assert.ok(Math.abs(F.anchorS(track, { at: "slot", n: "player" }) - want.s) < 1e-6, `slot ${k}: arc`);
      const p = F.posePoint(track, { at: "slot", n: "player", off: 0, x: 0, y: 0 }, [0, 0, 0]);
      const pr = T.project(track, p[0], p[2], null, p[1]);
      assert.ok(Math.abs(pr.lat - want.x) < 0.1, `slot ${k}: lateral ${pr.lat.toFixed(2)} vs gridSlot ${want.x.toFixed(2)}`);
    }
    F.setPlayerSlot(-1);
    assert.equal(F.slotIndex({ at: "slot", n: "player" }), 11, "an unknown seat falls back to the pace-order P12");
    return null;
  });
});

test("corners by character: slowest / fastest / lore resolve to filmable corners", async () => {
  const bad = await withFleet(["monaco", "monza", "bahrain", "spa"], (id, track, g) => {
    const F = g.sandbox.FlybySeq, out = [];
    F.cornerS(track, 1);
    const cs = track._fbCorners, s = (n) => F.cornerS(track, n);
    const at = (n) => cs.findIndex((c) => Math.abs(F.cornerS(track, cs.indexOf(c) + 1) - s(n)) < 1e-6);
    const slow = at("slowest"), fast = at("fastest"), lore = at("lore");
    if (slow < 0 || fast < 0 || lore < 0) out.push(`${id}: a role missed every corner (${slow} ${fast} ${lore})`);
    else {
      if (!track._fbFilmable[slow] || !track._fbFilmable[fast] || !track._fbFilmable[lore]) out.push(`${id}: a role landed on an unfilmable corner`);
      if (!(cs[slow].r <= cs[fast].r)) out.push(`${id}: slowest (r ${cs[slow].r}) is wider than fastest (r ${cs[fast].r})`);
    }
    return out;
  });
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("vary: one seed, one sequence; every variant is a valid list that keeps the grid close", async () => {
  const { shotErrors } = await import("../../tools/gen/bake-flyby.mjs");
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, D = JSON.parse(JSON.stringify(F.DEFAULT));
    assert.deepEqual(JSON.parse(JSON.stringify(F.vary(F.DEFAULT, 7))), JSON.parse(JSON.stringify(F.vary(F.DEFAULT, 7))), "deterministic per seed");
    let differs = 0;
    for (let seed = 0; seed < 16; seed++) {
      const v = JSON.parse(JSON.stringify(F.vary(F.DEFAULT, seed)));
      assert.deepEqual(shotErrors(v), [], `seed ${seed}: ${shotErrors(v).join("; ")}`);
      assert.deepEqual(v.map((s) => s.id), D.map((s) => s.id), "same shots, same order");
      assert.deepEqual(v.filter((s) => /^grid/.test(s.id)), D.filter((s) => /^grid/.test(s.id)), "the grid close is untouched");
      const roles = v.filter((s) => s.eye[0].at === "corner").map((s) => s.eye[0].n);
      assert.equal(new Set(roles).size, roles.length, `seed ${seed}: a corner role repeats: ${roles}`);
      if (JSON.stringify(v) !== JSON.stringify(D)) differs++;
    }
    assert.ok(differs >= 12, `vary changed only ${differs} of 16 loads`);
    assert.deepEqual(JSON.parse(JSON.stringify(F.DEFAULT)), D, "vary never mutates DEFAULT");
    return null;
  });
});

test("varied flybys hold the fleet audit too (seeds 0-5 on monza)", async () => {
  const bad = await withFleet(["monza"], (id, track, g) => variedAudit(auditTrack, g.sandbox, id, track));
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("a corner eye in canopy falls back to the road edge (Mont-Tremblant turn-late)", async () => {
  await withTrack("mont_tremblant", (track, g) => {
    const rows = auditTrack(g.sandbox, track, { samples: 400 });
    const trees = rows.filter((r) => r.tree > 0).map((r) => `${r.id} on ${r.tree} samples from u=${r.treeU.toFixed(3)}`);
    assert.deepEqual(trees, [], "eye inside a tree: " + trees.join("; "));
    return null;
  });
});

test("no racing line in a flyby frame", () => {
  // The green driving-line chevrons are a driving aid, not scenery: every
  // cinematic frame (editor preview, __apex.flybyCam, free-cam's flyby lens)
  // skips them. The live loading flyby runs in state "menu", which already does.
  const game = gameSource();
  const call = game.split("\n").find((l) => /DrivingLine\.draw\(/.test(l));
  assert.ok(call, "game.js still draws the driving line");
  assert.match(call, /!cine\b/, "the driving line is gated off in cinematic frames: " + call.trim());
  assert.match(call, /state !== "menu"/, "and off under the loading-screen flyby");
});

test("one corner, one shot: no flyby films the same corner twice", async () => {
  // Roles resolve independently, and did collide: Monza's first and fastest
  // were both T1, and 14 of 52 circuits filmed one corner twice (a third of
  // varied loads). bindCorners() moves a clash to that role's next choice.
  const bad = await withFleet(["monza", "bahrain", "mont_tremblant", "qatar", "jeddah", "nurburgring"], (id, track, g) => {
    const F = g.sandbox.FlybySeq, out = [];
    for (let seed = -1; seed < 12; seed++) {
      const list = F.bindCorners(track, seed < 0 ? F.DEFAULT : F.vary(F.DEFAULT, seed));
      const s = list.filter((sh) => sh.eye[0].at === "corner").map((sh) => F.cornerS(track, sh.eye[0].n));
      for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
        const d = Math.abs(s[i] - s[j]), gap = Math.min(d, track.total - d);
        if (gap < 120) out.push(`${id} ${seed < 0 ? "DEFAULT" : "seed " + seed}: corner shots ${i} and ${j} are ${gap.toFixed(0)} m apart`);
      }
    }
    return out;
  });
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("a NUMBERED corner is the author's: bindCorners never moves it, roles steer around it", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const c = (n) => ({ at: "corner", n, off: -30, x: 15, y: 8 });
    const sh = (id, n) => ({ id, dur: 0.25, ease: "inOut", eye: [c(n), c(n)], look: [c(n), c(n)], fov: [40, 40] });
    // Monza's T1 and T2 share s = 592 (the Rettifilo's two halves), and a list may name one corner twice.
    const list = [sh("a", 3), sh("b", 3), sh("c", 1), sh("d", 2), sh("e", "first")];
    const b = F.bindCorners(track, list);
    assert.deepEqual(b.slice(0, 4).map((s) => s.eye[0].n), [3, 3, 1, 2], "numbered corners play as authored");
    const sFirst = F.cornerS(track, b[4].eye[0].n), s1 = F.cornerS(track, 1), s3 = F.cornerS(track, 3);
    assert.ok(Math.abs(sFirst - s1) >= 120 && Math.abs(sFirst - s3) >= 120, "the role moved off the corners the author claimed");
    return null;
  });
});

test("a digit-string corner (\"3\", as CORNER_NS writes it) is numbered: never moved, claimed first (#10662 C3)", async () => {
  await withTrack("monaco", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const c = (n) => ({ at: "corner", n, off: -30, x: 15, y: 8 });
    const sh = (id, n) => ({ id, dur: 0.25, ease: "inOut", eye: [c(n), c(n)], look: [c(n), c(n)], fov: [40, 40] });
    // Monaco's "fastest" resolves to T3 (Massenet). Listed FIRST, it took T3 and the "3" shot, read as a role, moved.
    const s3 = F.cornerS(track, 3), gap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, track.total - d); };
    assert.ok(gap(F.cornerS(track, "fastest"), s3) < 120, "precondition: the role clashes with corner 3");
    const b = F.bindCorners(track, [sh("r", "fastest"), sh("n", "3")]);
    assert.strictEqual(b[1].eye[0].n - 1, 2, "the \"3\" shot keeps corner index 2, bound as the NUMBER 3 (flyby-seq's airCorner reads a number)");
    assert.ok(gap(F.cornerS(track, b[0].eye[0].n), s3) >= 120, "the clashing role steered around corner 3");
    return null;
  });
});

test("a shot whose poses name DIFFERENT corner roles binds every one (#10662 C1)", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const c = (n) => ({ at: "corner", n, off: -30, x: 15, y: 8 });
    const mixed = { id: "m", dur: 0.25, ease: "inOut", eye: [c("first"), c("first")], look: [c("mid"), c("mid")], fov: [40, 40] };
    const solo = (id, n) => ({ id, dur: 0.25, ease: "inOut", eye: [c(n), c(n)], look: [c(n), c(n)], fov: [40, 40] });
    const list = [mixed, solo("x", "mid"), solo("y", "first")];
    const b = F.bindCorners(track, list);
    const poses = b.flatMap((s) => [...s.eye, ...s.look]);
    assert.deepEqual(poses.filter((p) => typeof p.n === "string"), [], "no pose keeps a role string");
    // Monza has 11 corners: free ones remain, so no two shots share a bound corner (by place).
    const per = b.map((s) => [...new Set([...s.eye, ...s.look].map((p) => F.cornerS(track, p.n)))]);
    for (let i = 0; i < per.length; i++) for (let j = i + 1; j < per.length; j++) for (const a of per[i]) for (const z of per[j]) {
      const d = Math.abs(a - z);
      assert.ok(Math.min(d, track.total - d) >= 120, `shots ${i} and ${j} share a corner at s=${a.toFixed(0)}`);
    }
    assert.strictEqual(F.bindCorners(track, list.slice())[0], b[0], "the bound copy is memoised per (shot, corners)");
    return null;
  });
});

test("the clearance grid index finds exactly what a full scan finds", async () => {
  // insideProp/clearTrees query a grid instead of scanning every box (Monza's
  // turn-first took 1.35 s to plan). Same answer, same first hit, everywhere.
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, C = g.sandbox.FlybyClear, b = C.blockers(track), B = F.bounds(track);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const scan = (p, m) => { for (const r of b) if (Math.abs(p[0] - r.x) < r.w / 2 + m && Math.abs(p[2] - r.z) < r.d / 2 + m && p[1] > r.y - r.h / 2 - m && p[1] < r.y + r.h / 2 + m) return r; return null; };
    let hits = 0;
    for (let i = 0; i < 4000; i++) {
      const pick = b[(rnd() * b.length) | 0];
      const p = i % 2 ? [pick.x + (rnd() - 0.5) * pick.w * 1.4, pick.y + (rnd() - 0.5) * pick.h, pick.z + (rnd() - 0.5) * pick.d * 1.4]
                      : [B.x + (rnd() - 0.5) * B.rad * 2, rnd() * 40, B.z + (rnd() - 0.5) * B.rad * 2];
      const m = [0, 2.5, 7][i % 3];
      const want = scan(p, m), got = C.insideProp(track, p, m);
      assert.equal(got, want, `point ${p.map((v) => v.toFixed(1))} margin ${m}`);
      if (want) hits++;
    }
    assert.ok(hits > 500, `the probe points hit boxes (${hits})`);
    return null;
  });
});

test("the flyby's plans are made before it plays, not at each cut", () => {
  const game = gameSource();
  const warm = game.indexOf("FlybySeq.warm(track, flybyShots)"), run = game.indexOf("loadingScreen.run(info,");   // info: built once, before the duration (a real race's read stretches it)
  assert.ok(warm > 0 && run > warm, "raceIntro warms the flyby's plans before the loading screen runs it");
});

test("the menu grid seats YOUR car where the race will start it, in every mode", async () => {
  // grid-mine frames the player's slot. menuGridCars used to seat P12 always, so
  // a time trial (you, alone, slot 0), a duel (P2 behind the rival), a
  // qualifying/sprint/rev10 grid all filmed somebody else's car. flybyGridOrder
  // is game.js module scope: evaluate the REAL function (with the real gridRule
  // and gridOrderFor) against stubbed modes.
  const vm = await import("node:vm");
  const game = gameSource();
  const fn = (name) => { const i = game.indexOf("function " + name + "("); assert.ok(i > 0, name); return game.slice(i, game.indexOf("\n}\n", i) + 3); };
  const src = fn("gridRule") + fn("gridOrderFor") + fn("flybyGridOrder") + "flybyGridOrder();";
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i, driverId: "d" + i, skill: i, isPlayer: i === 3 }));
  const run = (o) => {
    const cars = mk(o.n || 22), player = cars[3];
    let draws = 0;
    const ctx = {
      runBackOrder: () => null, soloOneOff: () => true, oneOff: { engine: o.engine || "" },
      cars, player, season: {}, raceGrid: o.rule || "tier", duelOn: () => !!o.duel,
      isQuali: () => !!o.quali, isTimeTrial: () => !!o.tt, isChampionship: () => !!o.champ, gridFromQuali: () => !!o.qorder,
      quali: { order: (live) => (o.qorder ? live.slice().sort((a, b) => b.id - a.id) : null) }, SeasonCal: { grid: () => null, quali: () => false, rank: (a, b) => (a < b ? -1 : 1) },
      Duel: { pick: (cs) => cs.filter((c) => !c.isPlayer).sort((a, b) => b.skill - a.skill)[0],
              asLegend: (c, lg) => { c.code = lg.code; } },
      duelLegend: o.legend || "", DriverRatings: {},
      Legends: { byId: (id) => ({ id, name: "Legend", code: "LEG" }), ratings: () => ({}), raceTeam: () => null },
      netPlay: { active: () => false }, simRnd: () => { draws++; return 0.5; },
      lastOutRace: () => !!o.lastOut, LastOut: { trim: (cs, p) => [p].concat(cs.filter((c) => c !== p).slice(0, 9)) },
    };
    if (o.tiers) for (const c of cars) c.tier = o.tiers(c);
    const order = vm.runInNewContext(src, ctx);
    return { order, slot: order ? order.indexOf(player) : null, n: order ? order.length : 0 };
  };
  assert.deepEqual([run({}).slot, run({}).n], [11, 22], "a Grand Prix on pace order: P12");
  assert.deepEqual([run({ tt: true }).slot, run({ tt: true }).n], [0, 1], "time trial: you, alone, on slot 0");
  assert.deepEqual([run({ quali: true }).slot, run({ quali: true }).n], [0, 1], "qualifying lap: you alone");
  const d = run({ duel: true });
  assert.deepEqual([d.slot, d.n, d.order[0].id], [1, 2, 21], "duel: the rival on pole, you P2 — as gridUp lays [player, rival]");
  assert.equal(run({ qorder: true }).slot, 18, "a qualifying order seats you where you qualified (reversed stub: 22-1-3)");
  assert.equal(run({ qorder: true, rule: "quali", engine: "d21" }).slot, 17, "the pole car's new engine puts it last: one place up for you");
  assert.equal(run({ qorder: true, rule: "rev10" }).slot, 18, "rev10 flips only the top ten");
  assert.equal(run({ rule: "random" }).order, null, "a random grid is the race's draw: not knowable, so no grid-mine");
  assert.equal(run({ duel: true, legend: "senna" }).order[0].code, "LEG", "a legend duel shows the legend the race grids, not the real driver it replaces");
  // #14175 m2: LAST OUT trims the QUALIFYING order (startRaceBody), not the unsorted field. Reversed
  // stub: the player qualifies P19, races in the top-nine-plus-you field from the back (P10).
  const lo = run({ qorder: true, lastOut: true });
  assert.deepEqual([lo.slot, lo.n, lo.order[0].id], [9, 10, 21], "LAST OUT + quali grid: P10 of the ten the race grids");
  assert.deepEqual([run({ qorder: true, lastOut: true, rule: "rev10" }).slot], [0], "LAST OUT + rev10: P10 reversed to pole");
  assert.equal(run({ lastOut: true }).n, 10, "LAST OUT on pace order: ten cars");
  const t = run({ tiers: (c) => (c.id >= 18 ? 1 : 3) });   // gridUp sorts by tier: the fast cars go to the front
  assert.deepEqual([t.slot, t.order.slice(0, 4).map((c) => c.id)], [11, [18, 19, 20, 21]], "pace order is gridUp's tier order, you at P12");
  // #14175 m1: the quali sheet's P-x is the box the race grids you in. startRaceBody trims the
  // QUALIFYING order to you + the first nine (LastOut.start), then grids that field; the sheet
  // used to index the full order. The sheet runs in session "quali", where LastOut.on is false.
  const one = (name) => { const i = game.indexOf("function " + name + "("); assert.ok(i > 0, name); return game.slice(i, game.indexOf("\n", i) + 1); };
  const qsrc = fn("qualifyingStartPosition") + one("lastOutRace") + fn("gridRule") + fn("gridOrderFor");
  const trim = (cs, p) => [p].concat(cs.filter((c) => c !== p).slice(0, 9));
  for (const [rule, pIdx] of [["quali", 3], ["quali", 15], ["rev10", 15], ["rev10", 4]]) {
    const all = Array.from({ length: 22 }, (_, i) => ({ driverId: "d" + i, q: (i * 7) % 22 })), player = all[pIdx];
    const ctx = vm.createContext({
      cars: all, player, session: "quali", season: null, raceGrid: rule,
      runBackOrder: () => null, soloOneOff: () => false, oneOff: {},
      gridFromQuali: () => true, duelSetting: () => false, isChampionship: () => false, isTimeTrial: () => false,
      netPlay: { active: () => false }, simRnd: () => 0.5, SeasonCal: { quali: () => false },
      quali: { order: (live) => live.slice().sort((a, b) => a.q - b.q) },
    });
    ctx.G = { get session() { return ctx.session; } };
    ctx.LastOut = { on: (G) => G.session === "race", trim };
    vm.runInContext(qsrc, ctx, { filename: absSrc(GAME_REL) });
    const sheet = vm.runInContext("qualifyingStartPosition()", ctx);
    assert.deepEqual([ctx.session, ctx.cars], ["quali", all], "the sheet leaves the session and the field as they were");
    ctx.session = "race";   // startRaceBody: LastOut.start(quali.order(cars)), then gridUp(gridOrderFor(quali.order(cars)))
    ctx.cars = trim(ctx.quali.order(all), player);
    const race = vm.runInContext("gridOrderFor(quali.order(cars)).indexOf(player) + 1", ctx);
    assert.equal(sheet, race, `${rule}, qualified P${ctx.quali.order(all).indexOf(player) + 1}: sheet P${sheet} = race P${race}`);
  }
});

test("a random grid's flyby leaves out the shot of your car", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const has = (l) => l.some((s) => [s.eye[0], s.eye[1], s.look[0], s.look[1]].some((p) => p.at === "slot"));
    const mine = (l) => l.some((s) => s.id === "grid-mine");
    F.setPlayerSlot(11, 22);
    assert.ok(mine(F.vary(F.DEFAULT, 5)), "known slot: grid-mine plays");
    F.setPlayerSlot(null, 22); assert.equal(F.slotKnown(), false);
    const v = F.vary(F.DEFAULT, 5);
    assert.ok(!mine(v) && v.length === F.DEFAULT.length - 1, "unknown slot: grid-mine is dropped, the rest stays");
    assert.ok(has(v), "the numbered-slot grid walk still plays on a full random grid");
    F.setPlayerSlot(11, 22); assert.equal(F.slotKnown(), true);
    return null;
  });
});

test("a duel never leaks into a championship round, a time trial or a quali lap", () => {
  // duelMode is a sticky SETTING; startRaceBody checked it before isTimeTrial()
  // with no championship guard, so after one duel a time trial ran with an AI
  // rival and a season round scored a 2-car race. Every consumer goes through duelOn().
  const game = gameSource();
  assert.match(game, /const duelOn = \(\) => duelMode && !isChampionship\(\) && !isTimeTrial\(\) && !isQuali\(\);/);
  const uses = game.split("\n").filter((l) => /\bduelMode\b/.test(l) && !/^\s*\/\//.test(l));
  const bad = uses.filter((l) => !/let duelMode|const duelOn|const duelSetting|set duel\(v\)|get duel\(\)/.test(l));
  assert.deepEqual(bad, [], "duelMode is read only through duelOn(): " + bad.join(" | "));
  const lobby = fs.readFileSync(path.join(ROOT, "js/net/lobby.js"), "utf8");
  assert.match(lobby, /G\.duel = false;/, "a friend race clears duel: the room's grid is every peer's");
});

test("the loading screen flies only the world built for THIS selection", () => {
  // A fast tap to RACE! before the menu's idle build ran left the previous
  // circuit in `track`: the flyby filmed it under the new circuit's card, and a
  // dark session baked its lamps twice. menuWorld() also checks the build's key, and that it is not a
  // bare world whose scenery closure has since landed (#3570).
  const game = gameSource();
  assert.match(game, /const menuWorld = \(\) => !!track && _menuGate\.track === track && _menuGate\.ready === menuKey\(trackIdx\) && !bareStale\(\);/);
  assert.match(game, /hasWorld: menuWorld\(\),/);
  const i = game.indexOf("function raceIntro(go)"), body = game.slice(i, game.indexOf("\n}\n", i));
  for (const call of ["menuGridCars()", "applyRaceSettings()", "FlybySeq.warm(track, flybyShots)"])
    assert.match(body, new RegExp("if \\(world\\) " + call.replace(/[()|]/g, "\\$&")), call + " waits for the right world");
});

// CPU TIME, NOT WALL TIME (2026-10-04). The two "every shot was pre-planned"
// legs below tell a cache hit (well under a millisecond) from a cold plan
// (150-380 ms on a built-up circuit) by timing one solve. Wall time measured
// the box too: tooling-fast runs files in parallel next to other agents' work,
// and a descheduled cache hit read as a cold plan. process.cpuUsage() counts
// only the time this process actually ran, so the same 20/25 ms bounds now
// measure the work.
const cpuMs = (since) => { const d = process.cpuUsage(since); return (d.user + d.system) / 1000; };

test("warm() plans the opening shots at once and the rest in slices, never through solve()", async () => {
  await withTrack("monza", async (track, g) => {
    const F = g.sandbox.FlybySeq, list = F.vary(F.DEFAULT, 11);
    F.reset(); F.solve(track, 0.5, list); const idxBefore = F.solve(track, 0.5, list).index;
    F.warm(track, list);
    // No solve() side effect: the cut tracker still sees the same shot.
    assert.equal(F.solve(track, 0.5, list).cut, false, "warm() did not disturb solve()'s cut tracking");
    assert.equal(F.solve(track, 0.5, list).index, idxBefore);
    for (let k = 0; k < 20; k++) g.flushTimers();   // the VM queues timers; fire the slices by hand
    // Everything is planned: a solve at each shot's middle is a cache hit (fast).
    let total = 0; for (const s of list) total += s.dur;
    let acc = 0, worst = 0;
    for (const s of list) { const t0 = process.cpuUsage(); F.solve(track, (acc + s.dur / 2) / total, list); worst = Math.max(worst, cpuMs(t0)); acc += s.dur; }
    assert.ok(worst < 20, `every shot was pre-planned (worst solve ${worst.toFixed(1)} ms)`);
    return null;
  }, { fresh: true });   // a COLD plan cache, and its own timer queue to flush
});

test("a grid too small to fill a numbered slot leaves that shot out (time trial, duel)", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, ids = (l) => l.map((s) => s.id);
    F.setPlayerSlot(11, 22); assert.ok(ids(F.vary(F.DEFAULT, 3)).includes("grid-walk"), "a full grid walks");
    F.setPlayerSlot(0, 1);
    const tt = ids(F.vary(F.DEFAULT, 3));
    assert.ok(!tt.includes("grid-walk") && tt.includes("grid-mine"), "a time trial: no walk past empty boxes, your car still closes");
    F.setPlayerSlot(1, 2); assert.ok(!ids(F.withoutSlot(F.DEFAULT)).includes("grid-walk"), "a duel: saved lists are fitted too");
    F.setPlayerSlot(11, 22);
    return null;
  });
});

test("the menu plans the flyby; the loading screen reuses every plan (no planning mid-flyby)", async () => {
  // Corner plans on a built-up circuit cost 150-380 ms each on a desktop (Singapore);
  // made in timer slices DURING the flyby they were visible hitches, ~1-2 s on a
  // phone. menuFinish plans the load's list with planSteps; the flyby then only
  // reads plans — which needs the SAME bound shot objects (bindCorners' memo) and
  // the SAME list when nothing is filtered (withoutSlot).
  await withTrack("singapore", (track, g) => {
    const F = g.sandbox.FlybySeq;
    F.setPlayerSlot(11, 22);
    const list = F.vary(F.DEFAULT, 9, false), step = F.planSteps(track, list);
    let n = 0; while (!step()) n++;
    assert.ok(n >= list.length - 2, "planSteps plans at most one shot per call (a slice of one, #6489)");
    assert.equal(F.withoutSlot(list), list, "nothing filtered: the same array, so the bound shots and plans are reused");
    const b1 = F.bindCorners(track, list), b2 = F.bindCorners(track, list.slice());
    assert.ok(b1.every((s, i) => s === b2[i]), "a re-made list binds to the SAME shot objects");
    let total = 0; for (const s of list) total += s.dur;
    let acc = 0, worst = 0; F.reset();
    for (const s of list) { const t0 = process.cpuUsage(); F.solve(track, (acc + s.dur / 2) / total, list); worst = Math.max(worst, cpuMs(t0)); acc += s.dur; }
    assert.ok(worst < 25, `every shot was planned in the menu (worst solve ${worst.toFixed(1)} ms)`);
    return null;
  });
});

test("a solve during a yielded landmark plan does not take that solve's ground (#7965)", async () => {
  // menuFinish steps planSteps, then a warm frame calls solve(turn-first) in the
  // gap. frameAt writes the shared _fe/_ft scratch. The landmark's ground has to
  // be the mix judgeMoveG stored before that yield, not whatever solve left there.
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, real = g.sandbox.FlybySight;
    F.setPlayerSlot(11, 22);
    const shots = F.bindCorners(track, F.DEFAULT);
    const lm = shots.find((s) => s.id === "landmark2");
    const pose = (p) => JSON.stringify(p, (k, v) => (v instanceof Float32Array ? Array.from(v) : v));
    const sig = (p) => pose({
      framing: p.framing, fovK: p.fovK, eye: p.eye, look: p.look,
      sight: (p.tried || []).map((j) => (j.sight ? [j.sight.ground, j.sight.sky] : null)),
    });
    delete track._fbPlan; delete track._fsScene;
    const whole = F.planShot(track, lm, 1);
    assert.ok((whole.tried || []).some((j) => j.sight), "a landmark judgement keeps its sight mix");
    const want = sig(whole);
    delete track._fbPlan; delete track._fsScene;
    let scratchEye = null, scratchTgt = null, poisoned = 0;
    // game-vm rewrites top-level const to var, so replacing the global is what the planner reads.
    // FlybySight is frozen: copy its methods onto a plain object, then wrap frame and mix.
    const sight = {};
    for (const k of Object.keys(real)) {
      const v = real[k];
      sight[k] = typeof v === "function" ? v.bind(real) : v;
    }
    sight.frame = (...a) => { scratchEye = a[1]; scratchTgt = a[2]; return real.frame.apply(real, a); };
    sight.mix = (trk, cam, coarse) => {
      if (cam && cam.eye && cam.eye[0] === 9e6) { poisoned++; return { sky: 0, ground: 1, prop: 0 }; }
      return real.mix.apply(real, [trk, cam, coarse]);
    };
    g.sandbox.FlybySight = sight;
    try {
      const step = F.planSteps(track, [lm]);
      let n = 0;
      while (!step()) {
        n++;
        F.solve(track, F.warmProgress(shots), shots);
        if (scratchEye) {
          scratchEye[0] = 9e6; scratchEye[1] = 400; scratchEye[2] = -9e6;
          if (scratchTgt) { scratchTgt[0] = 0; scratchTgt[1] = 0; scratchTgt[2] = 1; }
        }
        if (n > 100000) throw new Error("plan did not finish");
      }
      assert.ok(n > 3, "planSteps yielded with solve running in the gap");
      assert.equal(poisoned, 0, "landmark ground was mixed from the camera solve left in the scratch");
      assert.equal(sig(F.planShot(track, lm, 1)), want);
    } finally {
      g.sandbox.FlybySight = real;
      delete track._fbPlan; delete track._fsScene;
    }
    return null;
  }, { fresh: true });
});

test("planSteps slices inside a shot and plans exactly what planShot plans whole (#6489)", async () => {
  // One whole shot per step was a 104-200 ms main-thread task at the picker:
  // menuFinish checks its 3 ms budget only between steps. planShot is a
  // generator underneath (planShotG) that yields after each judged frame and
  // each planned eye, and the cold scene build (FlybySight.sceneSteps) yields
  // too. Sliced or drained, the plans must be the same bytes.
  await withTrack("monaco", (track, g) => {
    const F = g.sandbox.FlybySeq;
    F.setPlayerSlot(11, 22); F.setDuration(20000);
    const shots = F.vary(F.DEFAULT, 12345, false), list = F.bindCorners(track, shots);
    let total = 0; for (const s of list) total += s.dur || 0;
    const ser = () => JSON.stringify(list.map((s) => { const sh = F.landmarkFallback(track, s); return F.planShot(track, sh, (sh.dur || 1) / total); }),
      (k, v) => (v instanceof Float32Array ? Array.from(v) : v));
    delete track._fbPlan; delete track._fsScene;
    const step = F.planSteps(track, shots);
    let n = 1; while (!step()) n++;
    assert.ok(n > list.length * 3, `a shot is many steps, not one (${n} steps for ${list.length} shots)`);
    const sliced = ser();
    delete track._fbPlan; delete track._fsScene;
    assert.equal(ser(), sliced, "the sliced plans are byte-for-byte the whole ones");
    // The duration moves mid-plan (a sliced shot is open across it): that shot is
    // re-planned whole for the new duration, never cached half one, half the other.
    delete track._fbPlan; delete track._fsScene;
    const step2 = F.planSteps(track, shots);
    for (let k = 0; k < 40; k++) step2();
    F.setDuration(10000);
    while (!step2());
    const moved = ser();
    delete track._fbPlan; delete track._fsScene;
    assert.equal(ser(), moved, "a duration set mid-slice leaves the plans a whole plan at that duration makes");
    F.setDuration(20000);
    return null;
  }, { fresh: true });
});

test("plans are reused when they still hold, and re-planned when they do not", async () => {
  await withTrack("monaco", (track, g) => {
    const F = g.sandbox.FlybySeq;
    F.setDuration(20000); F.setPlayerSlot(11, 22);
    const list = F.bindCorners(track, F.DEFAULT), total = list.reduce((a, s) => a + s.dur, 0);
    const plain = list.find((s) => !JSON.stringify(s).includes('"slot"') && !JSON.stringify(s).includes('"grid"'));
    const slotShot = list.find((s) => JSON.stringify(s).includes('"slot"'));
    const a = F.planShot(track, plain, plain.dur / total);
    F.setPlayerSlot(3, 22);
    assert.equal(F.planShot(track, plain, plain.dur / total), a, "a shot aimed at no slot keeps its plan when the player's slot moves");
    assert.equal(F.planShot(track, plain, plain.dur / (total * 0.9)), a, "more screen time (a dropped shot) keeps a plan squeezed for less");
    F.setDuration(10000);
    assert.notEqual(F.planShot(track, plain, plain.dur / total), a, "the 10 s cut re-plans: half the seconds, the pans are held to PAN_MAX again");
    F.setDuration(20000);
    if (slotShot) {
      const b = F.planShot(track, slotShot, slotShot.dur / total);
      F.setPlayerSlot(7, 22);
      assert.notEqual(F.planShot(track, slotShot, slotShot.dur / total), b, "a slot shot follows the player's slot");
    }
    F.setPlayerSlot(11, 22);
  });
});

test("the grid's back is the grid that is there: a time trial is not filmed from 19 empty rows", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq;
    const pose = { at: "grid" };
    F.setPlayerSlot(0, 22); const full = F.anchorS ? F.anchorS(track, pose) : null;
    F.setPlayerSlot(0, 1); const solo = F.anchorS ? F.anchorS(track, pose) : null;
    F.setPlayerSlot(11, 22);
    if (full === null) {
      const src = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
      assert.match(src, /case "grid": return wrapS\(track, total - POLE_BACK - \(Math\.min\(GRID_ROWS, _gridSize\) - 1\) \* GRID_SPACING \+ off\);/);
      return;
    }
    const d = ((full - solo) % track.total + track.total) % track.total;
    assert.ok(d > track.total / 2, `a one-car grid's back sits ahead of a 22-car one (Δs ${d.toFixed(0)} of ${track.total.toFixed(0)})`);
  });
});

test("warm() can be retired, and the race start retires it", () => {
  const seq = fs.readFileSync(path.join(ROOT, "js/camera/flyby-seq.js"), "utf8");
  assert.match(seq, /function cancelWarm\(\) \{ _warmGen\+\+; \}/);
  const game = gameSource();
  assert.match(game, /function clearMenuScreens\(\) \{[\s\S]{0,300}FlybySeq\.cancelWarm\(\);/, "clearMenuScreens stops the leftover plans before the countdown");
  const i = game.indexOf("function raceIntro(go)"), body = game.slice(i, game.indexOf("\n}\n", i));
  assert.ok(body.indexOf("FlybySeq.setDuration(loadingScreen.nextFlyMs())") < body.indexOf("FlybySeq.warm("), "the run's real length is set before its shots are planned");
});

test("withoutGrid: a real race joined mid-race or watched back films no standing grid", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, ids = (l) => l.map((s) => s.id);
    const out = ids(F.withoutGrid(F.DEFAULT));
    assert.ok(out.length > 0 && out.length < F.DEFAULT.length);
    assert.ok(!out.some((id) => id.indexOf("grid") === 0), `no grid shot survives: ${out.join(",")}`);
    assert.ok(out.includes("wide") && out.includes("turn-first"), "the circuit shots stay");
    // raceIntro wires it: the slot is forgotten for any real race, the grid shots go for a join or a replay.
    const game = gameSource();
    const body = game.slice(game.indexOf("function raceIntro(go)"), game.indexOf("function loadingInfo(q)"));
    assert.match(body, /const real = realRace\.intro\(\);\s*if \(real\) FlybySeq\.setPlayerSlot\(null, \(cars \|\| \[\]\)\.length\);/);
    assert.match(body, /if \(flybyShots && real && \(real\.watch \|\| real\.startLap > 1\)\) flybyShots = FlybySeq\.withoutGrid\(flybyShots\);/);
    assert.ok(body.indexOf("FlybySeq.withoutGrid(") > body.indexOf("FlybySeq.withoutSlot("), "after the slot fit, so a saved list is trimmed too");
    const li = game.slice(game.indexOf("function loadingInfo(q)"), game.indexOf("function loadingInfo(q)") + 1400);
    assert.match(li, /\breal = realRace\.intro\(\);/);
    assert.match(li, /gp: real \? real\.title :/, "the card names the real event");
    assert.match(li, /\n\s*real,/, "and the announcer is handed the descriptor");
    return null;
  });
});

test("flyby-seq centre clamps match inlined Math.max/min", () => {
  const ctx = withM4(vm.createContext({ Math }));
  const clamp = vm.runInContext("M4.clamp", ctx);
  const nest = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const C_DMIN = 200, C_DMAX = 850, C_HMIN = 55, C_HMAX = 190;
  for (const v of [NaN, Infinity, -Infinity, 0, 100, 500, 900]) {
    assert.equal(clamp(v, C_DMIN, C_DMAX), nest(v, C_DMIN, C_DMAX), `dist v=${v}`);
    assert.equal(clamp(v, C_HMIN, C_HMAX), nest(v, C_HMIN, C_HMAX), `height v=${v}`);
  }
});

// ---- the FRAMING judge (js/camera/flyby-sight.js) ---------------------------
//
// The planner kept the eye OUT of scenery but never asked what stood between
// the eye and the subject: the node frame report (tools/shot/frame-report.mjs,
// 2026-10-04) found Monza's turn-first framing a grandstand across the whole
// left third at 7 m (score 9), the grid walk keeping 20-26 % of the field in
// frame, and corner shots panning 34-40 deg/s. FlybySight is the one box model
// the report and the planner share; these pin it and what the planner does with it.


test("FlybySight: a box between the eye and a point hides it; a box the point sits in hides only the DRAWN share", async () => {
  await withTrack("monza", (track, g) => {
    const S = g.sandbox.FlybySight;
    const fake = { total: 100, props: { list: [
      { kind: "building", x: 0, y: 5, z: 20, w: 10, h: 10, d: 2 },
      { kind: "bush", x: 50, y: 1, z: 0, w: 4, h: 2, d: 4 },
    ], spans: [] } };
    const hidden = S.transmit(fake, [0, 5, 0], [0, 5, 40]);
    assert.equal(hidden.T, 0, "an opaque building between eye and point leaves nothing");
    assert.ok(hidden.near > 0.99, "and it stands within NEAR_M of the eye, so the loss is a NEAR one");
    assert.equal(S.transmit(fake, [0, 5, 0], [30, 5, 0]).T, 1, "a clear sightline keeps everything");
    const inBush = S.transmit(fake, [0, 1, 0], [50, 1, 0]);
    assert.equal(inBush.T, 1, "a point inside a box is not hidden by it (a car on a kerb box)…");
    assert.ok(Math.abs(inBush.Tdrawn - 0.4) < 1e-9, "…but a frame draws the 60 %-opaque bush over it");
    // The near-thirds raster: a wall filling the left of the frame at 5 m.
    const cam = S.camera([0, 5, 0], [0, 5, 100], 40, 16 / 9);
    const th = S.nearThirds(fake, cam, null);
    assert.ok(th[1] > 0.3 && th[0] < th[1], `the building ahead fills the centre third (${th.map((v) => v.toFixed(2))})`);
    return null;
  });
});

test("#15232: transmit() fills a pooled result with the values a fresh one gets, and keeps nothing after a throw", async () => {
  await withTrack("monza", (track, g) => {
    const S = g.sandbox.FlybySight;
    const box = (kind, z, x = 0) => ({ kind, x, y: 5, z, w: 10, h: 10, d: 2 });
    const scene = (list) => ({ total: 100, props: { list, spans: [] } });
    const ray = [[0, 5, 0], [0, 5, 90]];
    const nums = (r) => [r.T, r.near, r.Tdrawn];
    // The product rule, nearest first, over the scene's own op values: what transmit() must return.
    const expected = (fake, skip) => {
      const hits = fake._fsScene.boxes.filter((b) => Math.abs(b.x) < 5 && !(skip && skip(b))).map((b) => [b.z - b.d / 2, b.op]);
      hits.sort((a, b) => a[0] - b[0]);
      let T = 1, near = 0;
      for (const [t, op] of hits) { const take = T * op; if (t < 30) near += take; T -= take; }
      return [T, near, T];
    };
    const cases = {
      clear: scene([box("building", 40, 50)]),
      blocked: scene([box("building", 40)]),
      several: scene([box("bush", 70), box("bush", 20), box("bush", 45), box("bush", 28)]),
      unsorted: scene([box("bush", 31), box("bush", 20)]),   // one cell, farthest first; only the 20 m one is NEAR
      equal: scene([box("bush", 40), box("building", 25), box("bush", 25), box("bush", 40)]),
    };
    const out = { T: 7, near: 7, Tdrawn: 7 };
    for (const [name, fake] of Object.entries(cases)) {
      const fresh = S.transmit(fake, ...ray);
      assert.deepEqual(nums(fresh), expected(fake), name);
      assert.equal(S.transmit(fake, ...ray, null, out), out, `${name}: the bag is returned`);
      assert.deepEqual(nums(out), nums(fresh), `${name}: pooled equals fresh`);
    }
    assert.ok(cases.several._fsScene.boxes.some((b) => b.op > 0 && b.op < 1), "part-opaque boxes, or the order proves nothing");
    assert.equal(S.transmit(cases.blocked, ray[0], ray[0], null, out), out, "a zero-length ray fills the bag too");
    assert.deepEqual(nums(out), [1, 0, 1]);
    const a = S.transmit(cases.blocked, ...ray), before = nums(a), b = S.transmit(cases.clear, ...ray);
    assert.notEqual(a, b);
    assert.deepEqual(nums(a), before, "a result without out is the caller's own");
    let seen = 0;
    assert.throws(() => S.transmit(cases.several, ...ray, () => { if (++seen === 3) throw new Error("skip"); return false; }), /skip/);
    assert.deepEqual(nums(S.transmit(cases.clear, ...ray)), [1, 0, 1], "no hit left over from the ray that threw");
    const skip = (x) => x.z === 20;
    assert.deepEqual(nums(S.transmit(cases.several, ...ray, skip)), expected(cases.several, skip));
    return null;
  });
});

test("frame-report casts the planner's own box model (FlybySight), not a copy", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/shot/frame-report.mjs"), "utf8");
  assert.ok(/FlybySight\.propBoxes\(T\)/.test(src) && /FlybySight\.spanBoxes\(T\)/.test(src), "frame-report builds its boxes through FlybySight");
  assert.ok(/FlybySight\.offRoad\(/.test(src), "frame-report clears the road through FlybySight.offRoad, as the planner's sceneOf does");
  assert.ok(!/function offRoad/.test(src), "no second copy of the road-clear filter in frame-report");
  assert.ok(!/function propBoxes|function spanBoxes/.test(src), "no second copy of the box model in frame-report");
});

test("FlybySight.offRoad: a box across the road at running height is dropped, a bridge-height one and a tree part kept; the planner's scene applies it", async () => {
  await withTrack("monza", (track, g) => {
    const S = g.sandbox.FlybySight, Tr = g.sandbox.Tracks;
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
    Tr.sample(track, track.total * 0.3, smp);
    const [x, y, z] = smp.p;
    const low = { kind: "building", x, y: y + 2, z, w: 10, h: 4, d: 10, op: 1 };
    const high = { kind: "building", x, y: y + 10, z, w: 10, h: 4, d: 10, op: 1 };
    const trunk = { kind: "tree", x, y: y + 2, z, w: 10, h: 4, d: 10, op: 1, part: "trunk" };
    const kept = S.offRoad([low, high, trunk], track);
    assert.deepEqual(kept.map((b) => b === low ? "low" : b === high ? "high" : "trunk"), ["high", "trunk"],
      "the road-level box goes, the one floating 8 m over the road and the tree part stay");
    assert.equal(kept.droppedOverRoad, 1);
    const props = S.propBoxes(track), clear = S.offRoad(props, track);
    assert.ok(clear.droppedOverRoad > 0, "Monza's registry has boxes over the road to drop");
    assert.equal(S.sceneOf(track).boxes.length, clear.length + S.spanBoxes(track).length,
      "sceneOf (the planner) holds exactly the report's boxes: offRoad(propBoxes) + spanBoxes");
    return null;
  });
});

test("the planner frames its subject: Monza's turn-first clears the grandstand, the grid walk holds the field", async () => {
  await withTrack("monza", (track, g) => {
    const F = g.sandbox.FlybySeq, S = g.sandbox.FlybySight, Tr = g.sandbox.Tracks;
    const list = F.bindCorners(track, F.DEFAULT);
    let total = 0; for (const s of list) total += s.dur;
    F.reset();
    const at = (id, t) => {
      let acc = 0;
      for (const s of list) { if (s.id === id) return F.solve(track, (acc + s.dur * t) / total); acc += s.dur; }
      throw new Error(id);
    };
    for (const t of [0.03, 0.5, 0.97]) {
      const v = at("turn-first", t);
      const th = S.nearThirds(track, S.camera(v.eye.slice(), v.tgt.slice(), v.fov, 16 / 9), null);
      assert.ok(Math.max(...th) <= 0.4, `turn-first t=${t}: nearest 30 m fills ${(Math.max(...th) * 100).toFixed(0)} % of a third (was 100 %)`);
    }
    // Every slot's car centre: >= 60 % of the 22 in frame through the walk.
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
    for (const t of [0.03, 0.5, 0.97]) {
      const v = at("grid-walk", t), cam = S.camera(v.eye.slice(), v.tgt.slice(), v.fov, 16 / 9);
      let inF = 0;
      for (let k = 0; k < 22; k++) {
        const s = F.anchorS(track, { at: "slot", n: k, off: 0 });
        Tr.sample(track, s, smp);
        const p = F.posePoint(track, { at: "slot", n: k, off: 0, x: 0, y: 0.8 }, [0, 0, 0]);
        const q = S.project(cam, p);
        if (q && Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1) inF++;
      }
      assert.ok(inF / 22 >= 0.6, `grid-walk t=${t}: ${inF} of 22 cars in frame (was 5-6)`);
    }
    assert.ok(Math.abs(F.PAN_MAX * 180 / Math.PI - 25) < 1e-9 && Math.abs(F.PARA_MAX * 180 / Math.PI - 30) < 1e-9,
      "pan and parallax budgets are the frame report's FAST_PAN 25 / FAST_MOVE 30 deg/s");
    return null;
  });
});

test("FlybySight.mix: the frame's sky / ground / prop shares and their cost", async () => {
  await withTrack("monza", (track, g) => {
    const S = g.sandbox.FlybySight, F = g.sandbox.FlybySeq, b = F.bounds(track);
    const up = S.mix(track, S.camera([b.x, b.y + 400, b.z], [b.x + 100, b.y + 500, b.z], 40, 16 / 9));
    assert.ok(up.sky > 0.99, `looking up from 400 m is sky (${up.sky})`);
    const down = S.mix(track, S.camera([b.x, b.y + 300, b.z], [b.x + 300, b.y, b.z], 40, 16 / 9));
    assert.ok(down.ground + down.prop > 0.6 && Math.abs(down.sky + down.ground + down.prop - 1) < 1e-6, `looking down 45 degrees is mostly world (${JSON.stringify(down)})`);
    assert.ok(S.GROUND_OK < 0.7, "the planner's ground limit sits under the report's groundMaxPct 70");
    assert.equal(S.mixCost({ ground: 0.5, sky: 0.2 }), 0, "a frame well inside both limits costs nothing");
    assert.ok(S.mixCost({ ground: 0.8, sky: 0 }) >= 15, "a lawn frame pays the report's rate and the flag");
    return null;
  });
});

// Hunt #7348 F4: solve() runs these every flyby frame; both are cached now.
test("F4: boundaries() is memoised per shot list, and an in-place retime recomputes", () => {
  const F = loadFlybyRuntime();
  const shots = [{ id: "wide", dur: 0.25 }, { id: "turn", dur: 0.25 }, { id: "wide2", dur: 0.5 }];
  const a = F.boundaries(shots);
  assert.equal(F.boundaries(shots), a, "a second frame on the same list allocates nothing (fails before: a new array each call)");
  assert.deepEqual([...a], [0.25, 0.5]);
  shots[2].dur = 0.75;  // the editor retimes a shot in place
  assert.deepEqual([...F.boundaries(shots)].map((x) => +x.toFixed(6)), [0.2, 0.4]);
  shots.reverse();      // and reorders it (same length, same total)
  assert.deepEqual([...F.boundaries(shots)].map((x) => +x.toFixed(6)), [0.6, 0.8]);
  shots[0].dur += 0.25; shots[1].dur += 0.25; shots[2].dur -= 0.25;   // the weighted sum holds (+1 +2 -3 quarters); the total moves
  assert.deepEqual([...F.boundaries(shots)].map((x) => +x.toFixed(6)), [0.666667, 1]);
  assert.deepEqual([...F.boundaries([{ dur: 0 }, { dur: 0 }])], [], "a zero-length list still has no cuts");
});

test("F4: syncPresentation() looks #loading up once, not every frame", () => {
  let lookups = 0;
  const el = { isConnected: true, dataset: { phase: "run" } };
  const F = loadFlybyRuntime({ clearTimeout: () => {}, document: { getElementById: (id) => { lookups++; return id === "loading" ? el : null; } } });
  for (let i = 0; i < 60; i++) F.syncPresentation({ sectors: i / 60, dip: 0, dipMs: 150 }, false);
  assert.equal(lookups, 1, `60 frames looked #loading up ${lookups}x (fails before: 60)`);
  assert.equal(el.dataset.sectors, (59 / 60).toFixed(3), "the cached element still receives the frame's sectors");
  el.isConnected = false;   // a rebuilt shell: the stale node is dropped
  F.syncPresentation({ sectors: 0, dip: 0, dipMs: 150 }, false);
  assert.equal(lookups, 2);
});

// #8343 row 6: reset() owns the dip timer syncPresentation armed; a stale timer must not
// clear the next run's dip.
test("#8343: reset() clears the loading dip timer and its dip mark", () => {
  const timers = new Map(); let next = 1;
  const el = { isConnected: true, dataset: { phase: "run" } };
  const F = loadFlybyRuntime({
    setTimeout: (fn) => { timers.set(next, fn); return next++; },
    clearTimeout: (id) => { timers.delete(id); },
    document: { getElementById: (id) => (id === "loading" ? el : null) },
  });
  F.syncPresentation({ sectors: 0, dip: 1, dipMs: 150 }, true);
  assert.equal(el.dataset.dip, "", "a cut marks the dip");
  assert.equal(timers.size, 1, "and arms one timer");
  F.reset();
  assert.equal(timers.size, 0, "reset() cancels the armed timer (fails before: it survived)");
  assert.ok(!("dip" in el.dataset), "and does the timer's job: the dip mark goes with it");
  F.syncPresentation({ sectors: 0, dip: 1, dipMs: 150 }, true);   // the new run's first cut
  assert.equal(timers.size, 1);
  F.reset(); F.reset();   // idempotent with nothing armed
  assert.equal(timers.size, 0);
});

// #9278 m1 characterization pin: the landmarks / corners region of flyby-seq.js (LM_* consts, landmarks, lmBase,
// bounds, cornerS, cornerTurn, anchorS, cornerSide, landmarkFallback) and what planShot / select build from it,
// recorded on tip 912d964f over the three CIRCUITS. A carve that moves the region out of the file must leave
// every digest unchanged; a digest that moves is a behaviour change, not a re-pin.
function pinDigest(v) {
  const seen = new WeakSet();
  const walk = (x, d) => {
    if (x === null || typeof x === "number" || typeof x === "string" || typeof x === "boolean") return x;
    if (x === undefined) return "<u>";
    if (typeof x === "function") return "<fn>";
    if (typeof x !== "object" || d > 5 || seen.has(x)) return "<ref>";
    seen.add(x);
    const out = ArrayBuffer.isView(x) || Array.isArray(x) ? Array.from(x, (e) => walk(e, d + 1))
      : Object.fromEntries(Object.keys(x).sort().map((k) => [k, walk(x[k], d + 1)]));
    seen.delete(x);
    return out;
  };
  return createHash("sha256").update(JSON.stringify(walk(v, 0))).digest("hex").slice(0, 16);
}
const LANDMARK_PIN = {
  // #12557 F2: pit-exit is judged against the road at the pit exit, not the
  // standing grid; its framing moves on all three (no other shot's plan does).
  // #12815: monza plans re-pinned: the hedge fold skip and MIN_SEP height lattice (nature.js) move the hedge
  // boxes a flyby plan's occlusion samples read.
  // #14130: Lesmo 2 widened to R=65 m (path vertices 59-64) shortens the lap 4.3 m, so every
  // lap-fraction anchor slides along the unchanged road (T7 +12 m, others <=5 m); select unchanged.
  // #15322 (PR #15324): barrier panels grow to meet their neighbours, so the `near` score of two tried candidates of shot 0
  // moves 0.0655 -> 0.0625; every chosen eye, look and framing is identical, and the old structures.js restores b6351001a90b7abc.
  // 2026-12-30 #15323 (PR #15335): the start-straight catch fence stands at 10.3 m, not 8: only the scores of two tried
  // candidates of shot 4 move; every chosen eye, look and framing is identical. The old scenery/monza.js restores 7913eb8f22377220.
  monza: {"lm":"cad1f2866c66941f","base":"9968ad516a7908ee","bounds":"9ea2ef5913bad641","corners":"a5d1f05c69cf022b","anchors":"113d9f0b0f19f406","fallback":"42ffc4ae25143c4e","plans":"1a7ae7fcb9f77003","select":"9381a1e2d9b08f2b"},
  // #15314: the quay wall stands behind the sponsor wall and the hidden pit wall is gone, so the scores of rejected plan candidates
  // move (shots 1, 6, 7); every chosen eye and look is unchanged, and the old monaco.js restores 2f85e653a9a594b6.
  monaco: {"lm":"c701561676065700","base":"b3740991fffe1ea8","bounds":"f8f8fe58725939aa","corners":"724e744544b67c67","anchors":"b3577f9272e8f0d8","fallback":"e2fa1b64b3bfa086","plans":"602a8fbd54346845","select":"9381a1e2d9b08f2b"},
  // #9719: Resited banks move two grandstand bases and one wide2 candidate's
  // visibility score. Landmark order and selected framing stay the same.
  // #15322 (PR #15324): the same panels move the `near` score of one tried candidate of shot 5, 0 -> 0.03125; every chosen
  // eye, look and framing is identical, and the old structures.js restores 3e50c6b068e99e52.
  // 2026-12-29 (#15315, #15311, PR #15336): plans re-pinned. The generic pit-straight stand is gone (ownPitStraight)
  // and the two main tribunas have a stepped seat rake, so the auto-aim of `wide` (up 0.3 m) and `wide2` (down
  // about 21 m, ground 60 -> 67 % of the frame) moves. No camera moves; every other digest is unchanged.
  // Re-pinned again on the merge with PR #15324: against this PR's own plans only that `near` score differs (0 -> 0.03125).
  // 2026-12-30 #15323 (PR #15335): the catch fences stand at 10.3 m, so the auto-aim tilts in two shots (shot 1 look y
  // +1.3 / +1.2 m, shot 2 -0.7 / -0.7 m); no eye moves, the rest is candidate scores. The old scenery/bahrain.js restores 691a2a710b6a795f.
  bahrain: {"lm":"7f9fa96c7eceb49a","base":"3173d36f5e11a43a","bounds":"c21403eeecd59721","corners":"9be83a10ec93c26f","anchors":"869dabfb085827cc","fallback":"3681930354ba90dd","plans":"44d3e8ddc1a0a814","select":"9381a1e2d9b08f2b"},
};
for (const id of CIRCUITS) {
  test(`#9278 m1: ${id} landmarks/corners region and planShot are pinned`, async () => {
    await withTrack(id, (track, g) => {
      const F = g.sandbox.FlybySeq;
      const lm = F.landmarks(track);
      const shots = F.bindCorners(track, F.DEFAULT);
      const total = shots.reduce((a, s) => a + (s.dur || 0), 0);
      const corners = [];
      for (let n = 1; n <= 12; n++) {
        const s = F.cornerS(track, n);
        corners.push([s, g.sandbox.FlybyMarks.cornerTurn(track, s), F.cornerSide(track, n)]);
      }
      const snap = {
        lm, base: lm.map((r) => F.lmBase(track, r)), bounds: F.bounds(track), corners,
        anchors: shots.flatMap((s) => [...(s.eye || []), ...(s.look || [])].map((p) => F.anchorS(track, p))),
        fallback: shots.map((s) => F.landmarkFallback(track, s)),
        plans: shots.map((s) => F.planShot(track, s, (s.dur || 0) / (total || 1))),
        select: ["day", "night"].flatMap((tod) => ["dry", "wet"].map((weather) => F.select(F.DEFAULT, { tod, weather }).map((s) => s.id))),
      };
      const got = Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, pinDigest(v)]));
      if (process.env.PIN_PRINT) console.log(id, JSON.stringify(got));
      assert.deepStrictEqual(got, LANDMARK_PIN[id], `${id}: the flyby landmark/corner snapshot moved`);
    });
  });
}

// #14550: the hero drove whatever line the last race left in DrivingLine's cache: another class's, or another circuit's.
test("#14550: the flyby hero drives its own class's line after a race in another class, and is in frame at mid-shot (Miami)", async () => {
  const { handling } = await import("../../car-studio/handling.mjs");
  const g = await createGame({ track: "miami", carMeshes: false });
  try {
    const S = g.sandbox, F = S.FlybySeq, DL = S.DrivingLine, G = g.G, T = G.track, PC = S.PhysicsConsts;
    const list = F.bindCorners(T, F.DEFAULT), total = list.reduce((a, s) => a + s.dur, 0);
    const lineOf = (drive) => DL.build({ id: "miami", total: T.total, sample: (s, o) => S.Tracks.sample(T, s, o),
      curvature: (s) => S.Tracks.curvature(T, s), lineAt: () => null, latMax: PC.LAT_MAX * (drive?.cornering ?? 1),
      downforce: PC.DOWNFORCE * (drive?.aero ?? 1), brake: PC.BRAKE * (drive?.braking ?? 1), accel: G.aTop(), vTop: G.vTop() });
    F.setDuration(12000);
    for (const [id, raced] of [["F1", "GT"], ["F2", "F1"], ["F3", "F1"], ["GT", "F1"]]) {
      const drive = handling[id] || null;
      lineOf(drive);
      const want = new Map(list.filter((s) => /^turn/.test(s.id)).map((s) => [s.id, DL.speedAt(F.cornerS(T, s.eye[0].n))]));
      assert.equal(want.size, 3, "Miami ships three corner shots");
      lineOf(handling[raced]);   // the last race's line
      const left = DL._cache().v, s0 = 10;
      const hero = { isPlayer: true, s: s0, x: 0, px: 0, pz: 0, speed: 0, tyreBaseMods: { drive } };
      F.setHeroCars([hero], G); F.reset();
      F.solve(T, 0);
      g.flushTimers();   // the line's own timer slice
      assert.equal(DL._cache().v, left, "the race's cached line is put back");
      let acc = 0;
      for (const sh of list) {
        if (want.has(sh.id)) {
          const cam = F.solve(T, (acc + sh.dur / 2) / total);
          assert.ok(Math.abs(hero.speed - want.get(sh.id)) < 1e-3, `${id} ${sh.id}: ${hero.speed} is not ${want.get(sh.id)}`);
          const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
          S.Tracks.sample(T, hero.s, smp);
          for (const aspect of [852 / 393, 16 / 9]) {
            const q = S.FlybySight.project(S.FlybySight.camera(cam.eye, cam.tgt, cam.fov, aspect), [hero.px, smp.p[1] + 0.6, hero.pz]);
            assert.ok(q && Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1, `${id} ${sh.id} at ${aspect.toFixed(2)}: hero off frame ${JSON.stringify(q)}`);
          }
        }
        acc += sh.dur;
      }
      F.setHeroCars(null);
      assert.equal(hero.s, s0, "the car goes back to its grid box");
    }
  } finally { g.close(); }
});
