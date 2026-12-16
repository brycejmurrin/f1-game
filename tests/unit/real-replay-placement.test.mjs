// #12754: WATCH cars stay on the game's road, out of the walls and out of each other.
// The replay poses every car from its own OpenF1 recording (js/race/real-replay.js pose()), so two
// root causes are pinned here: (1) the raw lateral offset was only clamped to road edge + 3 m, which
// put a sixth of Baku 2024's field inside the barriers (fitLateral + widthMap now map the field's
// real spread into the game's band); (2) nothing kept two recordings apart (separate()).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
import { scriptIn, line } from "../helpers/real-replay-fixtures.mjs";

test("the field's real spread lands inside Baku's walls, the pit lane never widens it", async () => {
  const g = await createGame({ track: "baku", carMeshes: false });
  try {
    const R = vm.runInContext("RealReplay", g.ctx), Tracks = vm.runInContext("Tracks", g.ctx), CG = vm.runInContext("ContactGeometry", g.ctx);
    const track = g.G.track;
    // 24 cars a lap apart across a real road 18 m wide (±9 m: past Baku's ±6 m street), plus one in a "pit lane" at -16 m.
    const cars = [];
    for (let k = 0; k < 24; k++) cars.push(line(0, 60, -9 + 18 * k / 23, 0, 200));
    cars.push(line(0, 60, -16, 0, 200));
    const map = R.widthMap(track.total, cars.map((c) => ({ t: c.t, prog: c.prog, x: c.x, n: c.t.length })));
    assert.ok(map, "a width map");
    const smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 }, band = {}, lim = { r: 0, l: 0, laneMin: 0, side: 0 }, post = { r: 0, l: 0, minOut: 0, side: 0 };
    let worst = -Infinity;
    for (let s = 100; s < 5000; s += 97) {
      Tracks.sample(track, s, smp);
      for (const raw of [-9, -4, 0, 4, 9]) {
        const x = R.fitLateral(map, track, s, raw, smp, band);
        CG.wallLimits(track, s, x, lim, post);
        worst = Math.max(worst, x - lim.r, -lim.l - x, Math.abs(x) - smp.hw);
      }
      const a = R.fitLateral(map, track, s, -9, smp, band), b = R.fitLateral(map, track, s, 9, smp, band);
      assert.ok(b - a > smp.hw, "the spread keeps its width (squeezed, not collapsed) at s=" + s + ": " + (b - a).toFixed(2));
    }
    assert.ok(worst < 0, "every car centre inside the road and the walls: worst " + worst.toFixed(2) + " m");
    // No map (thin data): still clamped inside the band.
    Tracks.sample(track, 1300, smp);
    const x = R.fitLateral(null, track, 1300, 20, smp, band);
    assert.ok(x <= band.r && band.r < smp.hw, "clamped to the band without a map: " + x);
  } finally { g.close(); }
});

test("two recordings in one place are held a car's width apart, keep their sides, and let go gently", async () => {
  const g = await createGame({ track: "baku", carMeshes: false });
  try {
    const R = vm.runInContext("RealReplay", g.ctx);
    const car = (prog, x, prev = NaN, sep = NaN) => ({ prog, x, l: 5.7, r: 5.7, pit: false, prev, sep });
    let a = car(100, 0), b = car(101, 0.4);
    R.separate([a, b], 2, 6000, 0);
    assert.ok(b.x - a.x >= 2.05 - 1e-6, "a car's width apart: " + (b.x - a.x));
    // Lines that cross in the data keep last frame's sides: no swap through each other.
    a = car(100, 0.5, -1, -1); b = car(100.5, -0.5, 1, 1);
    R.separate([a, b], 2, 6000, 1 / 60);
    assert.ok(a.x < b.x, "a stays left of b: " + a.x.toFixed(2) + " " + b.x.toFixed(2));
    // Against the wall the other car takes the whole move.
    a = car(100, 5.6); b = car(100, 5.6);
    R.separate([a, b], 2, 6000, 0);
    assert.ok(Math.abs(b.x - a.x) >= 2.05 - 1e-6 && Math.max(a.x, b.x) <= 5.7, "apart inside the band: " + a.x + " " + b.x);
    // A partner gone: the push releases at most 4 m per replay second.
    const solo = car(100, 0, 2, 2);
    R.separate([solo], 1, 6000, 0.25);
    assert.ok(Math.abs(solo.x - 1) < 1e-6, "released 1 m in a quarter second, not 2: " + solo.x);
  } finally { g.close(); }
});

test("WATCH poses two cars recorded in one spot past Baku's wall apart and inside it", async () => {
  const g = await createGame({ track: "baku", carMeshes: false });
  try {
    const { G } = g, race = vm.runInContext("RealRace", g.ctx), CG = vm.runInContext("ContactGeometry", g.ctx);
    const { script } = scriptIn(g);
    const previousField = G.cars;
    race.launch(script, { seat: "RUS", watch: true, camera: "heli",
      traces: { frame: "track", cars: { 63: line(-14, 50, 9, -5, 35), 16: line(-14, 50, 9, -5, 35) } } });
    await g.settle(() => G.cars !== previousField && G.state === "count", 8000);
    g.step(2);
    g.apex.go();
    race.replay().seek(10);
    g.step(2);
    const posed = G.cars.filter((c) => race.replay().owns(c) && Number.isFinite(c.x) && !c.retired);
    assert.equal(posed.length, 2, "both recorded cars posed");
    const [a, b] = posed, lim = { r: 0, l: 0, laneMin: 0, side: 0 }, post = { r: 0, l: 0, minOut: 0, side: 0 };
    for (const c of posed) {
      CG.wallLimits(G.track, c.s, c.x, lim, post);
      assert.ok(c.x <= lim.r && c.x >= -lim.l, c.code + " inside the walls: x " + c.x.toFixed(2) + " limit " + lim.r.toFixed(2));
    }
    assert.ok(Math.abs(a.x - b.x) >= 2 || Math.abs(a.prog - b.prog) >= 4.8, "bodies apart: dx " + (a.x - b.x).toFixed(2));
  } finally { g.close(); }
});
