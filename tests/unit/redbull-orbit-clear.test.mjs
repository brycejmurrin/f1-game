// #3364 — Red Bull scenery-orbit eye must not sit inside climb/stadium props.
//
// Scenery survey preset: orbit az 45 / el 22 / dist 45 at 12 lap stations.
// Tip 17a7d1be0 put the eye inside a +1 climb grandstand at f17 and blocked
// the f92 sightline through a bowl shell. This suite rebuilds redbull and
// asserts the four named stations stay clear (insideProp null, transmit T
// above half).
//
// Run: node --test tests/unit/redbull-orbit-clear.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

/** Scenery survey stations named in #3364 (linspace count=12). */
const HOT = [2 / 12, 3 / 12, 9 / 12, 11 / 12]; // ~0.167, 0.25, 0.75, 0.917
const AZ = 45, EL = 22, DIST = 45, H = 1.5;
const T_MIN = 0.5;

let game;

before(async () => {
  game = await createGame({ track: "redbull" });
});
after(() => { if (game) game.close(); });

test("redbull scenery-orbit: eye clear of solids at #3364 hot fracs", () => {
  const a = game.apex, T = game.G.track, sb = game.sandbox;
  const bad = [];
  for (const f of HOT) {
    const r = a.orbit(f, AZ, EL, DIST, H);
    assert.ok(r && r.eye, `orbit(${f}) returned an eye`);
    const hit = sb.FlybyClear.insideProp(T, r.eye, 0);
    if (hit) bad.push(`f${f.toFixed(3)} inside ${hit.kind} ${hit.w}×${hit.h}×${hit.d}`);
  }
  assert.deepEqual(bad, [], bad.join("; "));
});

test("redbull scenery-orbit: sightline open at #3364 hot fracs", () => {
  const a = game.apex, T = game.G.track, sb = game.sandbox;
  const bad = [];
  for (const f of HOT) {
    const r = a.orbit(f, AZ, EL, DIST, H);
    const tx = sb.FlybySight.transmit(T, r.eye, r.target);
    if (!(tx.T >= T_MIN)) bad.push(`f${f.toFixed(3)} T=${tx.T}`);
  }
  assert.deepEqual(bad, [], bad.join("; "));
});

// ── Trackside pin (trackside accuracy pass, 2026-11-30) ──
// The real ring's run-off is paved asphalt with the barrier at the back of it,
// painted red/white at T1/T3/T4/T9-T10, a gravel strip behind the exit kerbs
// (FIA 2024 circuit update), and tyre walls in FRONT of the Armco. Before this
// pass a full-lap Armco ran 3.2 m off the edge with the tyre walls behind it and
// green meadow pans for run-off. Sources: the block header in scenery/redbull.js.
const RB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RB_SRC = fs.readFileSync(path.join(RB_ROOT, "js/circuits/scenery/redbull.js"), "utf8");

test("redbull: run-off is asphalt + gravel, not green meadow pans", () => {
  assert.doesNotMatch(RB_SRC, /GRN_APRON|meadow pans/);
  assert.match(RB_SRC, /RB_ASPHALT/);
  assert.match(RB_SRC, /RB_GRAVEL/);
  assert.match(RB_SRC, /RB_CANDY/); // red/white candy-striped run-off (T1, T3, T4, T9-T10)
});

test("redbull: run-off windows push the left barrier back; straights stay tight", () => {
  const { buildContext } = require(path.join(RB_ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext();
  let track;
  try {
    track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === "redbull"));
    const over = (f) => { const k = Math.round(f * track.n) % track.n; return track.barL[k] - track.hw[k]; };
    // T1 exit, T4 exit, T8, T9 exit, T10 exit: drivable asphalt run-off on the outside.
    for (const f of [0.105, 0.50, 0.7323, 0.87, 0.92]) {
      assert.ok(over(f) > 6, `barL clearance at ${f} = ${over(f).toFixed(2)} m, want > 6 (asphalt run-off)`);
    }
    // Back straight, off any run-off window: Armco stays close to the road.
    assert.ok(over(0.20) < 3, `barL clearance at 0.20 = ${over(0.20).toFixed(2)} m, want < 3`);
  } finally {
    env.trim(0);
    env.release(track);
  }
});
