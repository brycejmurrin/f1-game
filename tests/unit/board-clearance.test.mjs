// Trackside boards (sponsorHoarding) must stand where a car cannot reach them (#15315).
//
// Boards are drawn only: nothing stops a car at one. A car's centre is held at track.barL/barR (9 m past
// the road edge where no barrier is recorded) and its side reaches 1 m further, so:
//   * a free-standing board keeps its whole near face past that reach. Boards at gap 9.4 did not;
//   * a board bolted to a rail (style "barrierTop") stays within 0.3 m of the rail. A 12 m board is one
//     straight piece, so on the inside of a tight bend its ends stuck out up to 3.6 m past the 4 m rail pieces.
//
// Run: node --test tests/unit/board-clearance.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

const CAR_SIDE = 1.0;      // a car's side past its centre
const BOARD_HALF = 0.08;   // half a board's 0.16 m depth
const RAIL_PROUD = 0.3;    // how far a bolted board may stick out past its rail
const MIN_LEN = 3;         // shorter boxes are posts

// Every board of one circuit: how far its near face clears a car's reach, and its distance past the road edge.
function boardsOf(id) {
  const env = buildContext();
  const def = env.Tracks.LIST.find((d) => d.id === id);
  const orig = env.sandbox.TrackScenery[id];
  const runs = [];
  env.sandbox.TrackScenery[id] = function (api) {
    const real = api.sponsorHoarding;
    api.sponsorHoarding = function (s0, s1, side, gap, opts) {
      const from = env.mark();
      real.apply(this, arguments);
      const boxes = env.prims.slice(from).map(({ minX, maxX, minZ, maxZ }) => ({ minX, maxX, minZ, maxZ }));
      runs.push({ s0, gap, rail: opts?.style === "barrierTop", boxes });
    };
    return orig(api);
  };
  const t = env.Tracks.build(def, {});
  const boards = [];
  for (const { s0, gap, rail, boxes } of runs) for (const b of boxes) {
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    let own = 0, best = Infinity;
    for (let k = 0; k < t.n; k++) {
      const d = (t.px[k] - cx) ** 2 + (t.pz[k] - cz) ** 2;
      if (d < best) { best = d; own = k; }
    }
    // The box's length along the road, back out of its axis-aligned bounds.
    const len = (b.maxX - b.minX - 2 * BOARD_HALF * Math.abs(t.rx[own])) * Math.abs(t.tx[own])
      + (b.maxZ - b.minZ - 2 * BOARD_HALF * Math.abs(t.rz[own])) * Math.abs(t.tz[own]);
    if (len < MIN_LEN) continue;
    let clear = Infinity, past = Infinity;
    // Both ends and the middle, against every piece of road beside them (another leg of the lap counts too).
    for (const e of [-0.5, 0, 0.5]) for (let k = 0; k < t.n; k++) {
      const dx = cx + t.tx[own] * len * e - t.px[k], dz = cz + t.tz[own] * len * e - t.pz[k];
      if (Math.abs(dx * t.tx[k] + dz * t.tz[k]) > 0.6 * t.total / t.n) continue;
      const lat = dx * t.rx[k] + dz * t.rz[k], face = Math.abs(lat) - BOARD_HALF;
      clear = Math.min(clear, face - (lat > 0 ? t.barR : t.barL)[k] - CAR_SIDE);
      past = Math.min(past, face - t.hw[k]);
    }
    boards.push({ at: `${s0} gap ${gap} node ${own}/${t.n}`, gap, rail, clear, past });
  }
  env.release(t);
  return boards;
}

const proudOf = (b) => b.gap - BOARD_HALF - b.past;
const bolted = (id, boards, atLeast) => {
  const rail = boards.filter((b) => b.rail);
  assert.ok(rail.length >= atLeast, `${id}: measured ${rail.length} bolted boards`);
  assert.deepEqual(rail.filter((b) => proudOf(b) > RAIL_PROUD).map((b) => `${b.at}: ${proudOf(b).toFixed(2)} m proud`), [],
    "bolted boards sticking out past their rail");
};

// Four circuits whose free-standing boards all clear a car's reach. Older free-standing boards on other circuits do not: #15350.
for (const [id, free, rail] of [["bahrain", 50, 30], ["cota", 80, 100], ["donington", 60, 50], ["interlagos", 40, 60]]) {
  test(`${id}: no board stands where a car can reach it`, () => {
    const boards = boardsOf(id), loose = boards.filter((b) => !b.rail);
    assert.ok(loose.length >= free, `${id}: measured ${loose.length} free-standing boards`);
    assert.deepEqual(loose.filter((b) => b.clear < 0).map((b) => `${b.at}: ${(-b.clear).toFixed(2)} m inside`), [],
      "free-standing boards within a car's reach");
    bolted(id, boards, rail);
  });
}

for (const id of ["abudhabi", "brands_hatch", "buddh", "buenos_aires", "catalunya", "dijon", "estoril", "fuji", "hockenheim", "hungaroring",
  "imola", "indianapolis", "istanbul", "jacarepagua", "jerez", "korea"]) {
  test(`${id}: boards bolted to a rail stay on it`, () => bolted(id, boardsOf(id), 20));
}
