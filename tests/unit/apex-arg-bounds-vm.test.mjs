/* apex-arg-bounds-vm.test.mjs — hunt #7490 rows 11, 12, 14, 15 (issue #7511): pair/jam refuse a
 * non-finite argument BEFORE the state flip, race({laps}) and step(dt, n) are bounded, renderClock
 * refuses a non-finite t. Each refusal assertion fails on the base. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

test("pair()/jam() refuse a non-finite argument and leave state and progress alone", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    A.headless(true);
    G.cmd.setState("menu", "test");
    const menu = G.state;
    for (const [call, args] of [["pair", ["x"]], ["pair", [0.3, "fast"]], ["pair", [NaN]], ["jam", ["x"]], ["jam", [Infinity]]]) {
      const r = A[call](...args);
      assert.equal(r && r.ok, false, `${call}(${args}) did not refuse`);
      assert.equal(r.error, "bad_argument");
      assert.equal(G.state, menu, `${call}(${args}) flipped state`);
      assert.ok(G.cars.every((c) => Number.isFinite(c.prog)), `${call}(${args}) wrote a NaN prog`);
    }
    const p = A.pair(0.3);
    assert.equal(typeof p.a, "number", "a valid pair() no longer places the pair");
    assert.equal(G.state, "race");
    assert.ok(A.jam(3).length === 3, "a valid jam(3) no longer stacks three cars");
  } finally { g.close(); }
});

test("race({laps}) is rounded and bounded; step(dt, n) is capped and says so", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex, G = g.G;
    A.race("monza", "day", "dry", { laps: 3e9 });
    assert.ok(G.raceLaps > 0 && G.raceLaps <= 200, "raceLaps " + G.raceLaps);
    A.race("monza", "day", "dry", { laps: 2 ** 32 + 5 });
    assert.equal(G.raceLaps, 200, "2**32+5 laps wrapped");
    A.race("monza", "day", "dry", { laps: 4.6 });
    assert.equal(G.raceLaps, 5);
    A.race("monza", "day", "dry", { laps: 7 });
    assert.equal(G.raceLaps, 7, "a valid lap count changed");
    await g.race("monza");
    A.headless(true);
    // Count ticks without running physics: tick() reads G.update each call.
    const real = G.update;
    let ticks = 0;
    const MAX_STEPS = vm.runInContext("ApexLobby.MAX_STEPS", g.ctx);   // the real cap, never a hand copy (#12599)
    assert.ok(Number.isInteger(MAX_STEPS) && MAX_STEPS > 3, "ApexLobby.MAX_STEPS " + MAX_STEPS);
    G.update = () => { ticks++; };
    try {
      const r = A.step(1 / 60, 1e9);
      assert.deepEqual({ ...r }, { capped: true, steps: MAX_STEPS });   // spread: the VM realm's Object
      assert.equal(ticks, MAX_STEPS);
      ticks = 0;
      assert.equal(A.step(1 / 60, 3), undefined, "an uncapped step() now returns a value");
      assert.equal(ticks, 3);
    } finally { G.update = real; }
  } finally { g.close(); }
});

test("hunt #7490 row 16: bad arguments refuse instead of coercing", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G, P = G.player;
    P.energy = 0.5; P.lap = 3;
    assert.equal(A.setSpeed(NaN), false);
    assert.equal(A.setEnergy(NaN), false);
    assert.equal(P.energy, 0.5);
    assert.equal(A.setLap("abc"), false);
    assert.equal(P.lap, 3);
    const badScan = A.scan("5");
    assert.equal(badScan && badScan.ok, false);
    assert.equal(badScan.error, "bad_argument");
    assert.equal(A.trackShape("x").error, "bad_argument");
    assert.equal(A.trackProfile("x").error, "bad_argument");
    const su0 = A.spatialUpscale().on;
    assert.equal(A.spatialUpscale("true").error, "bad_argument");
    assert.equal(A.spatialUpscale().on, su0);
    assert.equal(A.thermalDrift("0").error, "bad_argument");
    assert.equal(A.envProbe("false").error, "bad_argument");
  } finally { g.close(); }
});

test("hunt #7490 row 17: assetLoad returns failure state when Assets.load rejects", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex;
    const load = g.sandbox.Assets.load;
    g.sandbox.Assets.load = () => Promise.reject(new Error("tier_broken"));
  try {
    const r = await A.assetLoad("low");
    assert.equal(r.ok, false);
    assert.equal(r.error, "tier_broken");
    assert.equal(typeof r.pack, "boolean");
  } finally {
    g.sandbox.Assets.load = load;
  }
  } finally { g.close(); }
});

test("renderClock refuses a non-finite t and keeps G.skyT", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex, G = g.G;
    assert.equal(A.renderClock(42, true), 42);
    for (const bad of [NaN, "noon", Infinity]) {
      const r = A.renderClock(bad);
      assert.equal(r && r.ok, false, `renderClock(${bad}) did not refuse`);
      assert.equal(G.skyT, 42, `renderClock(${bad}) changed skyT`);
    }
    assert.equal(A.renderClock(), 42);
    assert.equal(A.renderClock(null, false), 42, "null should release the pin, not clear the clock");
    assert.equal(G.skyHold, false);
  } finally { g.close(); }
});

// #13022 m1: a non-numeric view() radius/zoom/fov (and dolly fov, roadside lookAhead) wrote a NaN G.dbgCam.
test("view()/dolly()/roadside() refuse a non-numeric camera argument and leave G.dbgCam alone", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex, G = g.G;
    const ok = A.view({ s: 0.5, radius: 120 });
    assert.ok(ok && Array.isArray(ok.eye) && ok.eye.every(Number.isFinite), "a valid view() no longer places the camera");
    const before = JSON.stringify(G.dbgCam);
    for (const [call, args] of [
      ["view", [{ s: 0.5, radius: "x" }]], ["view", [{ s: 0.5, zoom: "far" }]], ["view", [{ zoom: NaN }]],
      ["view", [{ s: 0.5, side: 1, dist: "x" }]], ["view", [{ s: 0.5, side: "x" }]], ["view", [{ eye: [0, 20, 0], target: [0, 0, 0], fov: "wide" }]],
      ["dolly", [0.5, 0, 0, 5, { fov: "x" }]], ["roadside", [0.5, 1, 10, 2.5, { lookAhead: "x" }]],
    ]) {
      const r = A[call](...args);
      assert.equal(r && r.ok, false, `${call}(${JSON.stringify(args)}) did not refuse`);
      assert.equal(r.error, "bad_argument");
      assert.equal(JSON.stringify(G.dbgCam), before, `${call}(${JSON.stringify(args)}) changed G.dbgCam`);
    }
  } finally { g.close(); }
});

// #13022 m2: +"" is 0, so projTest("") sampled lap 0 and groundY(f, "") read the centreline.
test("projTest(\"\") and groundY(f, \"\") refuse an empty-string argument", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex;
    for (const r of [A.projTest(""), A.projTest(0.5, ""), A.groundY(0.5, ""), A.groundY("", 0), A.groundY(0.5, null)]) {
      assert.equal(r && r.ok, false, "an empty / null argument did not refuse");
      assert.equal(r.error, "bad_argument");
    }
    assert.ok(Number.isFinite(A.projTest(0.5, 2).s), "a valid projTest() no longer samples");
    assert.ok(Number.isFinite(A.projTest().s), "projTest() with no frac must keep its lap-0 default");
    assert.notEqual(A.groundY(0.5, 0).ok, false, "a valid groundY() refused");
  } finally { g.close(); }
});
