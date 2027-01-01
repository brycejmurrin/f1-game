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

// ── The bull can be seen from the car (#16577) ──
// It stood on the lap's low ground 20 m under the road: no sightline from the pit straight
// reached it. Rays run from a driver's eye to every dark face of the bull as shipped, against
// every triangle of the props, terrain and road meshes.
const arr = (a) => a._data || a;

function bullAndRest(track) {
  const g = track.propsGeo, pos = arr(g.pos), col = arr(g.col), idx = arr(g.idx);
  const block = g.__blocks.find((b) => b.id === "redbull-bull-plaza");
  assert.ok(block, "the bull reached the props mesh");
  const lo = block.base, hi = lo + block.from.pos.length / 3;
  const faces = [], rest = [], model = [];
  const tri = (p, a, b, c) => [a, b, c].flatMap((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
  for (let i = 0; i < g.idx.length; i += 3) {
    const a = idx[i], q = tri(pos, a, idx[i + 1], idx[i + 2]);
    if (a < lo || a >= hi) { rest.push(q); continue; }
    model.push(q);
    if (col[a * 3] < 0.15 && col[a * 3 + 2] < 0.15)
      faces.push([0, 1, 2].map((j) => (q[j] + q[j + 3] + q[j + 6]) / 3));
  }
  for (const m of [track.terrainGeo, track.roadGeo]) {
    const p = arr(m.pos), ix = arr(m.idx);
    for (let i = 0; i < m.idx.length; i += 3) rest.push(tri(p, ix[i], ix[i + 1], ix[i + 2]));
  }
  return { faces, rest, model };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function blocks(q, eye, ray) {
  const v0 = q.slice(0, 3), e1 = sub(q.slice(3, 6), v0), e2 = sub(q.slice(6, 9), v0);
  const h = cross(ray, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-9) return false;
  const s = sub(eye, v0), u = dot(s, h) / det, c = cross(s, e1), v = dot(ray, c) / det;
  const w = dot(e2, c) / det;
  return u >= 0 && v >= 0 && u + v <= 1 && w > 1e-4 && w < 1;
}

test("redbull: the bull shows from the car up the pit straight, clear of the barrier (#16577)", () => {
  const { buildContext } = require(path.join(RB_ROOT, "tools/lib/track-build-vm.cjs"));
  const env = buildContext({ instrument: false });
  let track;
  try {
    track = env.Tracks.build(env.Tracks.LIST.find((d) => d.id === "redbull"));
    const { faces, rest, model } = bullAndRest(track);
    assert.ok(faces.length >= 30, `${faces.length} dark bull faces to aim at`);
    const mid = [0, 1, 2].map((j) => faces.reduce((a, p) => a + p[j], 0) / faces.length);
    for (const f of [0.03, 0.04, 0.05, 0.06, 0.07, 0.08]) {
      const k = Math.round(f * track.n), eye = [track.px[k], track.py[k] + 1.6, track.pz[k]];
      const dx = mid[0] - eye[0], dz = mid[2] - eye[2], L = Math.hypot(dx, dz);
      // Only a triangle that reaches the 12 m corridor round the sightline can block a ray.
      const near = rest.filter((q) => {
        let lo = Infinity, hi = -Infinity, ahead = Infinity;
        for (let j = 0; j < 9; j += 3) {
          const x = q[j] - eye[0], z = q[j + 2] - eye[2], side = (x * dz - z * dx) / L;
          lo = Math.min(lo, side); hi = Math.max(hi, side);
          ahead = Math.min(ahead, (x * dx + z * dz) / L);
        }
        return lo < 12 && hi > -12 && ahead < L + 12;
      });
      const seen = faces.filter((p) => { const ray = sub(p, eye); return !near.some((q) => blocks(q, eye, ray)); });
      assert.ok(seen.length * 2 >= faces.length, `from ${f}: ${seen.length} of ${faces.length} bull faces in sight, want half`);
    }
    // The rise is solid under it: ground right below the plinth's corners and both arch feet.
    const foot = Math.min(...model.flatMap((q) => [q[1], q[4], q[7]]));
    const kb = Math.round(0.09 * track.n), r = [track.rx[kb], track.rz[kb]], t = [track.tx[kb], track.tz[kb]];
    const low = model.flatMap((q) => [q.slice(0, 3), q.slice(3, 6), q.slice(6, 9)]).filter((p) => p[1] < foot + 0.75);
    const span = (ax) => low.map((p) => p[0] * ax[0] + p[2] * ax[1]);
    assert.ok(Math.max(...span(r)) - Math.min(...span(r)) > 25, "both arch feet are among the low points");
    assert.ok(Math.max(...span(t)) - Math.min(...span(t)) > 11, "the plinth is among the low points");
    for (const p of low) {
      const eye = [p[0] + 0.01, p[1] + 1.5, p[2] + 0.01];
      assert.ok(rest.some((q) => blocks(q, eye, [0, -2.5, 0])), `no ground under the bull plaza at ${p.map((v) => v.toFixed(1))}`);
    }
    // Arch, horns and plinth all stand well behind the barrier and its run-off.
    let gap = Infinity;
    for (const q of model) for (let j = 0; j < 9; j += 3) for (let k = 0; k < track.n; k++) {
      const d = Math.hypot(q[j] - track.px[k], q[j + 2] - track.pz[k]);
      gap = Math.min(gap, d - Math.max(track.barL[k], track.barR[k]));
    }
    assert.ok(gap > 10, `bull plaza stands ${gap.toFixed(1)} m behind the barrier, want > 10`);
  } finally {
    env.trim(0);
    env.release(track);
  }
});
