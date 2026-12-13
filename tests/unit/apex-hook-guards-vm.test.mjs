/* apex-hook-guards-vm.test.mjs — hunt #7225 rows 1-2 (issue #7226): pair/jam guard before flipping state,
 * argument hardening for careerMoney / tourShots / cinematic. Each assertion fails on the base. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

test("pair()/jam() with no grid refuse and leave the state alone", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    A.headless(true);
    const cars = G.cars.splice(0);   // no grid
    G.cmd.setState("menu", "test");
    const menu = G.state;
    assert.equal(A.pair(), false);
    assert.equal(G.state, menu, "pair() flipped state with no grid");
    assert.equal(A.jam(3), false);
    assert.equal(G.state, menu, "jam() flipped state with no grid");
    G.cars.push(...cars);
  } finally { g.close(); }
});

test("careerMoney: no int32 wrap, NaN refused", async () => {
  const g = await createGame({ track: "monza" });
  try {
    const A = g.apex;
    A.career({ team: "ferrari" });
    assert.notEqual(A.careerMoney(), null, "career save did not open");
    assert.equal(A.careerMoney(3e9), 3e9);
    A.careerMoney(100);
    assert.equal(A.careerMoney(NaN), 100);
  } finally { g.close(); }
});

test("tourShots is capped at 500; cinematic/tourShots accept null opts", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex;
    assert.ok(A.tourShots(1e7).length <= 500);
    assert.doesNotThrow(() => A.tourShots(3, null));
    assert.doesNotThrow(() => A.cinematic(0, null));
  } finally { g.close(); }
});

test("tyres({fit}) / pit({car}) / reliability / drivingLine refuse bad arguments (#10524)", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    const id0 = G.player.tyre && G.player.tyre.id;
    assert.equal(A.tyres({ fit: "banana" }).error, "bad_mode");
    assert.equal(G.player.tyre && G.player.tyre.id, id0, "bogus compound fitted");
    assert.equal(A.pit({ car: 99 }), null);
    let armed = 0; const arm = G.pits.arm;
    G.pits.arm = (...a) => { armed++; return arm.apply(G.pits, a); };
    assert.equal(A.pit({ car: 99, arm: true }), null);
    G.pits.arm = arm;
    assert.equal(armed, 0, "pit({car:99,arm}) armed something");
    const rel = A.reliability();
    assert.equal(A.reliability("bogus").ok, false);
    assert.equal(A.reliability(), rel);
    const mode = A.drivingLine().mode;
    assert.equal(A.drivingLine("bogus").ok, false);
    assert.equal(A.drivingLine().mode, mode);
    // valid calls keep working
    assert.ok(A.pit({ car: 0 }), "pit({car:0}) lost its record");
    assert.notEqual(A.tyres({ fit: "hard" }).ok, false);
    assert.equal(A.reliability("low"), "low");
    assert.equal(A.drivingLine("corner").mode, "corner");
  } finally { g.close(); }
});

// #11738 (hunt #11736 A1): every free-cam hook validated only `f`; one NaN in any other numeric
// argument wrote a NaN G.dbgCam (black frame). Each call must refuse and leave G.dbgCam alone.
test("free-cam hooks refuse one non-finite numeric argument and leave G.dbgCam unchanged (#11738)", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    const calls = {
      eyeAt: [[0.3, NaN], [0.3, 0, NaN], [0.3, 0, 2.5, NaN], [0.3, 0, 2.5, 0.31, NaN], [0.3, 0, 2.5, 0.31, 0, NaN]],
      orbit: [[0.3, NaN], [0.3, 35, NaN], [0.3, 35, 18, NaN], [0.3, 35, 18, 30, NaN], [0.3, 35, 18, 30, 1.5, { fov: NaN }], [0.3, Infinity], [0.3, "35"]],
      carOrbit: [[0, NaN], [0, 180, NaN], [0, 180, 14, NaN], [0, 180, 14, 25, NaN], [0, 180, 14, 25, 1, { fov: NaN }]],
      dolly: [[0.3, NaN], [0.3, 0, NaN], [0.3, 0, 0, NaN], [0.3, 0, 0, 5, { lookF: NaN }], [0.3, 0, 0, 5, { lookLat: NaN }], [0.3, 0, 0, 5, { lookH: NaN }]],
      roadside: [[0.3, NaN], [0.3, 1, NaN], [0.3, 1, 10, NaN], [0.3, 1, -Infinity]],
    };
    for (const [hook, list] of Object.entries(calls)) {
      for (const args of list) {
        const kept = { eye: [1, 2, 3], target: [4, 5, 6], fov: 60, far: 6000 };
        G.dbgCam = kept;
        const r = A[hook](...args);
        const label = `${hook}(${args.map((a) => (typeof a === "object" ? JSON.stringify(a, (_k, v) => (Number.isNaN(v) ? "NaN" : v)) : String(a))).join(", ")})`;
        assert.equal(r && r.ok, false, label + " did not refuse");
        assert.equal(r.error, "bad_argument", label);
        assert.equal(G.dbgCam, kept, label + " touched G.dbgCam");
      }
      G.dbgCam = null;
      const ok = A[hook](...list[0].map((a, i) => (i === 0 ? 0.3 : undefined)));
      assert.ok(ok && ok.eye && ok.eye.every(Number.isFinite), hook + " with defaults no longer frames");
    }
  } finally { g.close(); }
});

// #11738 (hunt #11736 A2): `G.cars[idx | 0]` turned NaN, "x" and {} into car 0 — the pole car.
test("retire() refuses a non-integer idx and retires no car (#11738)", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    for (const idx of [NaN, "x", {}, 1.5, Infinity]) {
      const r = A.retire(idx);
      assert.equal(r && r.ok, false, `retire(${String(idx)}) did not refuse`);
      assert.equal(r.error, "bad_argument");
      assert.ok(G.cars.every((c) => !c.retired), `retire(${String(idx)}) retired a car`);
    }
    assert.equal(A.retire(2).idx, 2, "a valid retire(2) no longer retires car 2");
  } finally { g.close(); }
});

// #11738 (hunt #11736 A3): jam(-2) gave m = -2, so ai.slice(0, -2) stacked all but the last two.
test("jam() refuses n < 1 and fractions before any state flip (#11738)", async () => {
  const g = await createGame({ track: "monza" });
  try {
    await g.race("monza");
    const A = g.apex, G = g.G;
    A.headless(true);
    G.cmd.setState("menu", "test");
    const menu = G.state;
    for (const n of [-2, 0, 2.5]) {
      const r = A.jam(n);
      assert.equal(r && r.ok, false, `jam(${n}) did not refuse`);
      assert.equal(r.error, "bad_argument");
      assert.equal(G.state, menu, `jam(${n}) flipped state`);
    }
    assert.equal(A.jam().length, 5, "jam() lost its default of 5");
  } finally { g.close(); }
});
